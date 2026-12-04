'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, desktopCapturer, screen, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const U = require('./src/util');
const rules = require('./src/rules');
const core = require('./src/core');
const net = require('./src/net');
const ocr = require('./src/ocr');
const parser = require('./src/tallyParser');
const { Store } = require('./src/store');
const { DraftEngine, toRecord } = require('./src/draft');

const PORT = 4545;
const ICON = path.join(__dirname, 'assets', 'icon.png');
const MISS_LIMIT = 8;            // ~15 seconds without the Tally window = "Not watching Tally"

let cfg = null, store = null, server = null, tray = null, mainWin = null, setupWin = null, quitting = false;
let cache = [], outbox = [], connOk = true;
let ticking = false, missCount = 0, emptyShots = 0, nowatchOn = false, ocrReady = false, ocrError = '';
const engine = new DraftEngine();
const shown = new Map();                 // alert keys already on screen (so one duplicate = one popup)
const popups = new Map();                // popup id -> {data, win}
let diag = { ts: 0, ms: 0, tally: false, screen: '-', lines: [], frame: null, shot: '', error: '' };

const userDir = () => app.getPath('userData');
const cfgFile = () => path.join(userDir(), 'config.json');
const outboxFile = () => path.join(userDir(), 'outbox.json');
const langDir = () => app.isPackaged ? path.join(process.resourcesPath, 'ocr-data') : path.join(__dirname, 'ocr-data');

/* ---------------- config ---------------- */

function loadCfg() { try { cfg = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch (e) { cfg = null; } }
function saveCfg(c) { fs.mkdirSync(userDir(), { recursive: true }); fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2)); cfg = c; }
const isMain = () => cfg && cfg.role === 'main';

/* ---------------- records (main keeps the list, others keep a copy) ---------------- */

function viewRecords() { return isMain() ? store.records : cache.concat(outbox); }
function pushRecords() { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('records', viewRecords()); }
function pushStatus() { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('status', statusObj()); }
function statusObj() {
  return { role: cfg && cfg.role, name: cfg && cfg.computerName, ip: cfg && cfg.mainIp, tally: diag.tally, nowatch: nowatchOn,
    ocrReady, ocrError, conn: isMain() ? true : connOk, queued: outbox.length };
}
function loadOutbox() { try { outbox = JSON.parse(fs.readFileSync(outboxFile(), 'utf8')); } catch (e) { outbox = []; } }
function saveOutbox() { try { fs.writeFileSync(outboxFile(), JSON.stringify(outbox)); } catch (e) { /* ignore */ } }

async function syncCache() {
  if (isMain()) return;
  try {
    const r = await net.request(cfg.mainIp, PORT, 'GET', '/records');
    cache = r.records || [];
    connOk = true;
  } catch (e) { connOk = false; }
  pushRecords(); pushStatus();
}

async function flushOutbox() {
  if (isMain() || !outbox.length) return;
  for (const rec of outbox.slice()) {
    try {
      const res = await net.request(cfg.mainIp, PORT, 'POST', '/entry', { record: rec, from: cfg.computerName });
      outbox = outbox.filter(r => r.id !== rec.id);
      saveOutbox();
      (res.alerts || []).forEach(a => { a.title = '(found later) ' + a.title; });
      connOk = true;
      handleResult(res);
    } catch (e) { connOk = false; break; }
  }
  await syncCache();
}

/* ---------------- saving an entry / editing / answering ---------------- */

async function submit(rec) {
  if (isMain()) {
    const res = core.mainAdd(store, rec, cfg.computerName);
    pushRecords(); handleResult(res); return;
  }
  try {
    const res = await net.request(cfg.mainIp, PORT, 'POST', '/entry', { record: rec, from: cfg.computerName });
    connOk = true;
    await syncCache();
    handleResult(res);
  } catch (e) {
    connOk = false;
    outbox.push(rec); saveOutbox();
    pushRecords(); pushStatus();
  }
}

async function remote(path_, body) {
  if (isMain()) return null;
  const r = await net.request(cfg.mainIp, PORT, 'POST', path_, Object.assign({ from: cfg.computerName }, body));
  await syncCache();
  return r;
}

async function patchRecord(id, patch) {
  let res;
  if (isMain()) { res = core.mainPatch(store, id, patch); pushRecords(); }
  else {
    if (outbox.find(r => r.id === id)) return { error: 'This entry is still waiting to be sent to the main computer.' };
    try { res = await remote('/patch', { id, patch }); } catch (e) { return { error: 'The main computer is not reachable.' }; }
  }
  handleResult(res);
  return { ok: true };
}

async function answerQuestion(q, key) {
  if (q.recId === 'draft') {
    engine.answer(q.itemName, key);
    if (engine.draft) evaluateDraft(engine.draft);
    return;
  }
  let res;
  if (isMain()) { res = core.mainAnswer(store, q.recId, q.itemIdx, key); pushRecords(); }
  else { try { res = await remote('/answer', { recId: q.recId, itemIdx: q.itemIdx, key }); } catch (e) { return; } }
  handleResult(res);
}

function evaluateDraft(d) {
  const rec = toRecord(d, cfg.computerName);
  rec.id = 'draft';
  const res = rules.evaluate(rec, viewRecords());
  handleResult(res);
}

/* ---------------- popups ---------------- */

function handleResult(res) {
  if (!res) return;
  (res.alerts || []).forEach(a => { if (!shown.has(a.key)) { shown.set(a.key, Date.now()); showPopup(a, a.level); } });
  (res.questions || []).forEach(q => { if (!shown.has(q.key)) { shown.set(q.key, Date.now()); showPopup(q, 'green'); } });
  const cutoff = Date.now() - 12 * 3600 * 1000;
  shown.forEach((t, k) => { if (t < cutoff) shown.delete(k); });
}

function showPopup(data, level) {
  const id = data.id || U.uid();
  const wa = screen.getPrimaryDisplay().workArea;
  const w = level === 'bigred' ? 640 : 540;
  const h = level === 'green' ? 380 : 330;
  const off = (popups.size % 6) * 36;
  const win = new BrowserWindow({
    width: w, height: h, x: wa.x + wa.width - w - 24 - off, y: wa.y + 70 + off,
    frame: false, resizable: false, alwaysOnTop: true, focusable: false, show: false, icon: ICON,
    backgroundColor: level === 'green' ? '#14532d' : '#7f1d1d',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  popups.set(id, { data: Object.assign({}, data, { level }), win });
  win.loadFile(path.join(__dirname, 'ui', 'alert.html'), { query: { id } });
  win.once('ready-to-show', () => { win.showInactive(); win.flashFrame(true); });
  win.on('closed', () => popups.delete(id));
  return id;
}

function showNoWatch(msg) {
  if (nowatchOn) return;
  nowatchOn = true;
  showPopup({ id: 'nowatch', title: 'NOT WATCHING TALLY', lines: [msg, 'Duplicate warnings are OFF until Tally is open again.'], key: 'nowatch' }, 'red');
  pushStatus();
}
function closeNoWatch() {
  nowatchOn = false;
  const p = popups.get('nowatch');
  if (p && !p.win.isDestroyed()) p.win.close();
  pushStatus();
}

/* ---------------- watching Tally ---------------- */

function invert(img) {
  const { width, height } = img.getSize();
  const b = Buffer.from(img.toBitmap());
  for (let i = 0; i < b.length; i += 4) { b[i] = 255 - b[i]; b[i + 1] = 255 - b[i + 1]; b[i + 2] = 255 - b[i + 2]; }
  return nativeImage.createFromBitmap(b, { width, height });
}

async function findTally() {
  const displays = screen.getAllDisplays();
  const width = Math.max.apply(null, displays.map(d => Math.round(d.size.width * d.scaleFactor)));
  const height = Math.max.apply(null, displays.map(d => Math.round(d.size.height * d.scaleFactor)));
  const srcs = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width, height }, fetchWindowIcons: false });
  return srcs.find(s => /tally\.?\s*erp|^tally/i.test(s.name) && !/invoiceguard/i.test(s.name)) || null;
}

async function screenFallback() {
  const d = screen.getPrimaryDisplay();
  const srcs = await desktopCapturer.getSources({ types: ['screen'],
    thumbnailSize: { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) } });
  return srcs[0] ? srcs[0].thumbnail : null;
}

async function readPoBox(img, region) {
  const sz = img.getSize();
  const x = Math.max(0, Math.floor(region.x0 - 4)), y = Math.max(0, Math.floor(region.y0 - 2));
  const wdt = Math.min(sz.width - x, Math.ceil(region.x1 - region.x0 + 10)), hgt = Math.min(sz.height - y, Math.ceil(region.y1 - region.y0 + 4));
  if (wdt < 20 || hgt < 8) return [];
  let crop = img.crop({ x, y, width: wdt, height: hgt }).resize({ width: wdt * 3, height: hgt * 3, quality: 'best' });
  const out = [];
  for (const im of [crop, invert(crop)]) {
    const r = await ocr.recognize(im.toPNG(), 3, '6');
    parser.linesFromWords(r.words).forEach(t => { if (!out.some(o => U.normText(o) === U.normText(t))) out.push(t); });
  }
  return out;
}

async function readFrame(img) {
  const sz = img.getSize();
  const cropW = Math.floor(sz.width * 0.90);                 // leave out Tally's right-hand button column
  let c = img.crop({ x: 0, y: 0, width: cropW, height: sz.height });
  const scale = Math.max(1, Math.min(2.5, 2200 / cropW));
  if (scale > 1.05) c = c.resize({ width: Math.round(cropW * scale), height: Math.round(sz.height * scale), quality: 'best' });
  const r = await ocr.recognize(c.toPNG(), scale);
  const frame = parser.parseFrame(r.words, cropW, sz.height);
  if (frame.screen === 'party' && frame.poRegion && !frame.tracking) {
    try {
      const extra = await readPoBox(img, frame.poRegion);
      if (extra.length) frame.pos = (frame.pos || []).concat(extra.filter(t => !(frame.pos || []).some(p => U.normText(p) === U.normText(t))));
    } catch (e) { /* the normal pass is enough */ }
  }
  return frame;
}

function handleEvents(events) {
  events.forEach(ev => {
    if (ev.kind === 'evaluate') evaluateDraft(ev.draft);
    else if (ev.kind === 'commit') submit(toRecord(ev.draft, cfg.computerName));
  });
}

async function tick() {
  if (ticking) return;
  ticking = true;
  const t0 = Date.now();
  try {
    if (!ocrReady) {
      try {
        await ocr.start({ langDir: langDir(), cacheDir: path.join(userDir(), 'ocr-cache') });
        ocrReady = true; ocrError = ''; pushStatus();
      } catch (e) {
        ocrError = String(e && e.message || e);
        diag.error = 'OCR engine did not start: ' + ocrError;
        showNoWatch('The text-reading engine did not start: ' + ocrError);
        return;
      }
    }
    const src = await findTally();
    if (!src) {
      diag.tally = false; diag.screen = 'Tally window not found';
      missCount++;
      if (missCount >= MISS_LIMIT) {
        handleEvents(engine.flush());
        showNoWatch('The Tally ERP 9 window was not found on this computer.');
      }
      pushStatus();
      return;
    }
    missCount = 0;
    diag.tally = true;
    if (nowatchOn && ocrReady) closeNoWatch();
    let img = src.thumbnail;
    if (!img || img.isEmpty()) {
      emptyShots++;
      if (emptyShots > 5) img = await screenFallback();        // some old PCs give a blank window picture
      if (!img || img.isEmpty()) { diag.screen = 'Tally is open but cannot be seen (minimised?)'; return; }
    } else emptyShots = 0;
    const frame = await readFrame(img);
    diag.ts = Date.now(); diag.ms = Date.now() - t0; diag.screen = frame.screen + (frame.mode ? ' (' + frame.mode + ')' : '');
    diag.lines = frame.lines.slice(0, 120); diag.frame = Object.assign({}, frame, { lines: undefined, poRegion: undefined });
    diag.shot = img.resize({ width: 900 }).toDataURL(); diag.error = '';
    handleEvents(engine.feed(frame));
  } catch (e) {
    diag.error = String(e && e.message || e);
  } finally {
    ticking = false;
    pushStatus();
    setTimeout(tick, 1200);
  }
}

/* ---------------- windows ---------------- */

function createMain(show) {
  mainWin = new BrowserWindow({
    width: 1240, height: 780, show: !!show, icon: ICON, title: 'InvoiceGuard', backgroundColor: '#eef2f7',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  mainWin.setMenuBarVisibility(false);
  mainWin.loadFile(path.join(__dirname, 'ui', 'main.html'));
  mainWin.on('close', e => { if (!quitting) { e.preventDefault(); mainWin.hide(); } });
}

function showMain() { if (!mainWin) createMain(true); else { mainWin.show(); mainWin.focus(); } }

function createSetup() {
  setupWin = new BrowserWindow({
    width: 560, height: 640, resizable: false, icon: ICON, title: 'InvoiceGuard - first time setup',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  setupWin.setMenuBarVisibility(false);
  setupWin.loadFile(path.join(__dirname, 'ui', 'setup.html'));
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('InvoiceGuard');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open InvoiceGuard', click: showMain },
    { type: 'separator' },
    { label: 'Quit InvoiceGuard', click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on('double-click', showMain);
}

/* ---------------- start ---------------- */

function boot() {
  fs.mkdirSync(userDir(), { recursive: true });
  if (isMain()) {
    store = new Store(path.join(userDir(), 'data'));
    server = net.startServer(PORT, {
      name: () => cfg.computerName,
      records: () => store.records,
      entry: (rec, from) => { const r = core.mainAdd(store, rec, from); pushRecords(); return r; },
      patch: (id, p) => { const r = core.mainPatch(store, id, p); pushRecords(); return r; },
      answer: (rid, idx, key) => { const r = core.mainAnswer(store, rid, idx, key); pushRecords(); return r; }
    }, e => {
      ocrError = 'Port ' + PORT + ' problem: ' + e.message;
      showPopup({ id: 'port', title: 'LAN PROBLEM', lines: ['Other computers cannot connect to this computer.', e.message], key: 'port' }, 'red');
    });
  } else {
    loadOutbox();
    syncCache();
    setInterval(syncCache, 20000);
    setInterval(flushOutbox, 15000);
  }
  app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] });
  createTray();
  createMain(!process.argv.includes('--hidden'));
  setTimeout(tick, 1500);
}

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', () => showMain());
  app.on('window-all-closed', () => { /* stay in the tray */ });
  app.on('before-quit', () => { quitting = true; });
  app.whenReady().then(() => { loadCfg(); if (!cfg) createSetup(); else boot(); });
}

/* ---------------- messages from the windows ---------------- */

ipcMain.handle('cfg:get', () => cfg || { role: 'main', mainIp: '', computerName: require('os').hostname() });
ipcMain.handle('cfg:save', (e, c) => {
  const clean = {
    role: c.role === 'other' ? 'other' : 'main',
    mainIp: String(c.mainIp || '').trim(),
    computerName: String(c.computerName || '').trim() || require('os').hostname()
  };
  saveCfg(clean);
  quitting = true;
  app.relaunch();
  app.exit(0);
});
ipcMain.handle('state:get', () => ({ records: viewRecords(), status: statusObj() }));
ipcMain.handle('rec:patch', (e, id, patch) => patchRecord(id, patch));
ipcMain.handle('rec:delete', async (e, id) => {
  if (!isMain()) return { error: 'Only the main computer can delete entries.' };
  store.remove(id); pushRecords(); return { ok: true };
});
ipcMain.handle('diag:get', () => diag);
ipcMain.handle('net:test', async () => {
  if (isMain()) return { ok: true, text: 'This is the main computer. Listening on port ' + PORT + '.' };
  try { const r = await net.request(cfg.mainIp, PORT, 'GET', '/ping'); return { ok: true, text: 'Connected to main computer "' + r.name + '".' }; }
  catch (err) { return { ok: false, text: 'Cannot reach ' + cfg.mainIp + ' on port ' + PORT + ' (' + err.message + ').' }; }
});
ipcMain.handle('data:export', async () => {
  if (!isMain()) return { error: 'Only the main computer holds the data.' };
  const r = await dialog.showSaveDialog(mainWin, { defaultPath: 'InvoiceGuard-data.json', filters: [{ name: 'InvoiceGuard data', extensions: ['json'] }] });
  if (r.canceled) return { canceled: true };
  fs.copyFileSync(store.file, r.filePath); return { ok: true, path: r.filePath };
});
ipcMain.handle('data:import', async () => {
  if (!isMain()) return { error: 'Only the main computer holds the data.' };
  const r = await dialog.showOpenDialog(mainWin, { properties: ['openFile'], filters: [{ name: 'InvoiceGuard data', extensions: ['json'] }] });
  if (r.canceled) return { canceled: true };
  try {
    const j = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    if (!Array.isArray(j.records)) throw new Error('This is not an InvoiceGuard data file.');
    store.replaceAll(j.records); pushRecords(); return { ok: true, count: j.records.length };
  } catch (err) { return { error: err.message }; }
});
ipcMain.handle('app:openfolder', () => { require('electron').shell.openPath(userDir()); });
ipcMain.handle('app:hide', () => { if (mainWin) mainWin.hide(); });
ipcMain.handle('alert:get', (e, id) => { const p = popups.get(id); return p ? p.data : null; });
ipcMain.handle('alert:checked', (e, id) => { const p = popups.get(id); if (p && !p.win.isDestroyed()) p.win.close(); });
ipcMain.handle('q:answer', async (e, id, key) => {
  const p = popups.get(id);
  if (!p) return;
  const q = p.data;
  if (!p.win.isDestroyed()) p.win.close();
  await answerQuestion(q, key);
});
