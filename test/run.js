'use strict';
// Plain Node tests (no Electron needed). Run: npm test
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rules = require('../src/rules');
const parser = require('../src/tallyParser');
const { DraftEngine, toRecord } = require('../src/draft');
const { Store } = require('../src/store');
const core = require('../src/core');
const net = require('../src/net');
const U = require('../src/util');

let passed = 0, failed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try { await fn(); passed++; console.log('  ok   ' + name); }
    catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
  });
}

let n = 0;
function sale(party, po, voucherNo, items) {
  return { id: 's' + (++n), ts: Date.now() + n, date: '2026-11-30', time: '09:5' + (n % 10) + ':00', computer: 'PC1', type: 'sale',
    party, voucherNo, invRaw: '', invLast: U.lastNumber(voucherNo), po, items: items.map(x => ({ name: x, qty: 1, amount: 300 })), flags: [] };
}
function memo(party, invRaw, items) {
  return { id: 'm' + (++n), ts: Date.now() + n, date: '2026-11-30', time: '10:0' + (n % 10) + ':00', computer: 'PC2', type: 'purchase',
    party, voucherNo: '46' + n + '-26/27', invRaw, invLast: U.lastNumber(invRaw),
    items: items.map(x => (typeof x === 'string' ? { name: x, qty: 1, amount: 300 } : x)), flags: [] };
}

/* ---------- sales rule ---------- */
test('sales: same customer + same PO = red', () => {
  const a = sale('HARBOUR VILLAGE (PVT) LTD', 'PO-5521', '26NOV_HO01_3001', ['CEMENT']);
  const b = sale('HARBOUR VILLAGE (PVT) LTD', 'PO-5521', '26NOV_HO01_3060', ['PAINT']);
  const r = rules.evaluate(b, [a, b]);
  assert.strictEqual(r.alerts.length, 1);
  assert.strictEqual(r.alerts[0].level, 'red');
});
test('sales: same PO and a matching item = BIG red', () => {
  const a = sale('HARBOUR VILLAGE (PVT) LTD', 'PO-5521', '26NOV_HO01_3001', ['TILE GROUT']);
  const b = sale('HARBOUR VILLAGE (PVT) LTD', 'PO-5521', '26NOV_HO01_3060', ['TILE GROUT - BLACK COLOUR']);
  const r = rules.evaluate(b, [a, b]);
  assert.strictEqual(r.alerts[0].level, 'bigred');
});
test('sales: same customer, different PO = no alert', () => {
  const a = sale('HARBOUR VILLAGE (PVT) LTD', 'PO-5521', '26NOV_HO01_3001', ['CEMENT']);
  const b = sale('HARBOUR VILLAGE (PVT) LTD', 'PO-5522', '26NOV_HO01_3060', ['CEMENT']);
  assert.strictEqual(rules.evaluate(b, [a, b]).alerts.length, 0);
});
test('sales: different customer, same PO = no alert', () => {
  const a = sale('ACCESS AGRO (PVT) LTD', 'PO-5521', '26NOV_HO01_3001', ['CEMENT']);
  const b = sale('HARBOUR VILLAGE (PVT) LTD', 'PO-5521', '26NOV_HO01_3060', ['CEMENT']);
  assert.strictEqual(rules.evaluate(b, [a, b]).alerts.length, 0);
});
test('sales: empty PO = no alert and marked noPO', () => {
  const a = sale('HARBOUR VILLAGE (PVT) LTD', '', '26NOV_HO01_3001', ['CEMENT']);
  const b = sale('HARBOUR VILLAGE (PVT) LTD', '', '26NOV_HO01_3060', ['CEMENT']);
  const r = rules.evaluate(b, [a, b]);
  assert.strictEqual(r.alerts.length, 0);
  assert.ok(r.info.includes('noPO'));
});
test('sales: small OCR slips in name and PO (O/0, I/1) still match', () => {
  const a = sale('HARBOUR VILLAGE (PVT) LTD', 'PO-0123', '26NOV_HO01_3001', ['CEMENT']);
  const b = sale('HARBOUR VILLAGE (PVT) LTO', 'P0-O123', '26NOV_HO01_3060', ['CEMENT']);
  assert.strictEqual(rules.evaluate(b, [a, b]).alerts.length, 1);
});
test('sales: PO typed in later is rechecked (core.mainPatch)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-'));
  const st = new Store(dir);
  core.mainAdd(st, sale('HARBOUR VILLAGE (PVT) LTD', 'PO-77', '26NOV_HO01_3001', ['CEMENT']), 'PC1');
  const r2 = core.mainAdd(st, sale('HARBOUR VILLAGE (PVT) LTD', '', '26NOV_HO01_3060', ['CEMENT']), 'PC2');
  assert.strictEqual(r2.alerts.length, 0);
  const p = core.mainPatch(st, r2.id, { po: 'po 77' });
  assert.strictEqual(p.alerts.length, 1);
  assert.strictEqual(p.alerts[0].level, 'bigred');
  assert.ok(st.get(r2.id).flags.length === 1);
});

/* ---------- purchase memo rules ---------- */
const INV = () => sale('HARBOUR VILLAGE (PVT) LTD', 'PO-1', '26NOV_HO01_3060', ['TILE GROUT - BLACK COLOUR', 'TILE GROUT - LIGHT COLOUR', 'SCREW NAIL 2 INCH', 'SCREW NAIL 3 INCH']);

test('memo: last number of "26NOV_HO01_3060" and "3060" both find the invoice', () => {
  const inv = INV();
  const m1 = memo('BZR-COLOMBO TRADERS', '3060', ['TILE GROUT - BLACK COLOUR']);
  const m2 = memo('BZR-COLOMBO TRADERS', '26NOV_HO01_3060', ['TILE GROUT - BLACK COLOUR']);
  assert.strictEqual(rules.evaluate(m1, [inv, m1]).alerts.length, 0);
  assert.strictEqual(m1.items[0].status, 'ok');
  assert.strictEqual(rules.evaluate(m2, [inv, m1, m2]).alerts.length, 1);
});
test('memo: second memo for same invoice + item (not zeroed) = red', () => {
  const inv = INV();
  const m1 = memo('BZR', '3060', ['TILE GROUT - BLACK COLOUR']);
  rules.evaluate(m1, [inv, m1]);
  const m2 = memo('BZR', '3060', [{ name: 'TILE GROUT - BLACK COLOUR  ', qty: 5, amount: 1500 }]);
  const r = rules.evaluate(m2, [inv, m1, m2]);
  assert.strictEqual(r.alerts.length, 1);
  assert.strictEqual(r.alerts[0].level, 'red');
});
test('memo: earlier memo zeroed (qty kept, amount 0) = no alert', () => {
  const inv = INV();
  const m1 = memo('BZR', '3060', [{ name: 'TILE GROUT - BLACK COLOUR', qty: 1, amount: 0 }]);
  rules.evaluate(m1, [inv, m1]);
  const m2 = memo('BZR', '3060', ['TILE GROUT - BLACK COLOUR']);
  assert.strictEqual(rules.evaluate(m2, [inv, m1, m2]).alerts.length, 0);
});
test('memo: blank amount also counts as zeroed', () => {
  const inv = INV();
  const m1 = memo('BZR', '3060', [{ name: 'TILE GROUT - BLACK COLOUR', qty: 1, amount: null }]);
  rules.evaluate(m1, [inv, m1]);
  const m2 = memo('BZR', '3060', ['TILE GROUT - BLACK COLOUR']);
  assert.strictEqual(rules.evaluate(m2, [inv, m1, m2]).alerts.length, 0);
});
test('memo: quantity is ignored when comparing', () => {
  const inv = INV();
  const m1 = memo('BZR', '3060', [{ name: 'SCREW NAIL 2 INCH', qty: 100, amount: 900 }]);
  rules.evaluate(m1, [inv, m1]);
  const m2 = memo('BZR', '3060', [{ name: 'SCREW NAIL 2 INCH', qty: 7, amount: 63 }]);
  assert.strictEqual(rules.evaluate(m2, [inv, m1, m2]).alerts.length, 1);
});
test('memo: no matching sales invoice = no alert (just stored)', () => {
  const m1 = memo('BZR', '9999', ['CEMENT']);
  const r = rules.evaluate(m1, [m1]);
  assert.strictEqual(r.alerts.length, 0);
  assert.ok(r.info.includes('noInvoice'));
});
test('memo: empty supplier invoice no = stored, filled later, then checked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-'));
  const st = new Store(dir);
  core.mainAdd(st, INV(), 'PC1');
  core.mainAdd(st, memo('BZR', '3060', ['SCREW NAIL 2 INCH']), 'PC2');
  const r = core.mainAdd(st, memo('BZR', '', ['SCREW NAIL 2 INCH']), 'PC2');
  assert.strictEqual(r.alerts.length, 0);
  const p = core.mainPatch(st, r.id, { invRaw: '3060' });
  assert.strictEqual(p.alerts.length, 1);
});

/* ---------- question popup (green) ---------- */
test('question: "TILE GROUT" is unclear when the invoice has black and light', () => {
  const inv = INV();
  const m = memo('BZR', '3060', ['TILE GROUT']);
  const r = rules.evaluate(m, [inv, m]);
  assert.strictEqual(r.alerts.length, 0);
  assert.strictEqual(r.questions.length, 1);
  assert.deepStrictEqual(r.questions[0].choices.map(c => c.name).sort(), ['TILE GROUT - BLACK COLOUR', 'TILE GROUT - LIGHT COLOUR']);
});
test('question: "screw nail" with different sizes asks', () => {
  const inv = INV();
  const m = memo('BZR', '3060', ['screw nail']);
  const r = rules.evaluate(m, [inv, m]);
  assert.strictEqual(r.questions.length, 1);
  assert.strictEqual(r.questions[0].choices.length, 2);
});
test('question: chosen item already entered = red, otherwise no alert', () => {
  const inv = INV();
  const m1 = memo('BZR', '3060', ['TILE GROUT - BLACK COLOUR']);
  rules.evaluate(m1, [inv, m1]);
  const m2 = memo('BZR', '3060', ['TILE GROUT']);
  const q = rules.evaluate(m2, [inv, m1, m2]).questions[0];
  const black = q.choices.find(c => /BLACK/.test(c.name)).key;
  const light = q.choices.find(c => /LIGHT/.test(c.name)).key;
  rules.applyAnswer(m2, 0, black);
  assert.strictEqual(rules.evaluate(m2, [inv, m1, m2]).alerts.length, 1);
  rules.applyAnswer(m2, 0, light);
  assert.strictEqual(rules.evaluate(m2, [inv, m1, m2]).alerts.length, 0);
});
test('question: "Later" = asked again the next time that invoice number appears', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-'));
  const st = new Store(dir);
  core.mainAdd(st, INV(), 'PC1');
  const r1 = core.mainAdd(st, memo('BZR', '3060', ['TILE GROUT']), 'PC2');
  assert.strictEqual(r1.questions.length, 1);
  const a = core.mainAnswer(st, r1.id, 0, null);                   // Later
  assert.strictEqual(a.alerts.length, 0);
  const r2 = core.mainAdd(st, memo('BZR', '3060', ['SCREW NAIL 2 INCH']), 'PC2');   // same invoice appears again
  assert.strictEqual(r2.questions.length, 1);
  assert.strictEqual(r2.questions[0].forOld, true);
  assert.strictEqual(r2.questions[0].recId, r1.id);
  const black = r2.questions[0].choices.find(c => /BLACK/.test(c.name)).key;
  const done = core.mainAnswer(st, r1.id, 0, black);
  assert.strictEqual(done.alerts.length, 0);
  assert.strictEqual(st.get(r1.id).items[0].status, 'ok');
});

/* ---------- reading Tally screens (synthetic OCR words) ---------- */
function W(spec) {   // spec: [[y, [[x, text], ...]], ...]  -> words
  const out = [];
  spec.forEach(([y, parts]) => parts.forEach(([x, text]) => {
    let cx = x;
    text.split(' ').forEach(tok => { out.push({ text: tok, conf: 90, x0: cx, y0: y - 6, x1: cx + tok.length * 7, y1: y + 7 }); cx += tok.length * 7 + 7; });
  }));
  return out;
}
const CRUMB = t => [755, [[10, 'Tally MAIN --> Gateway of Tally --> ' + t]]];
const SALES_SCREEN = W([
  [30, [[10, 'Accounting Voucher Creation']]],
  [70, [[10, 'Tax Invoice'], [100, 'No.'], [130, '26NOV_HO01_3060']]],
  [84, [[10, 'Reference no.']]],
  [110, [[10, 'Party A/c name'], [170, 'HARBOUR VILLAGE (PVT) LTD']]],
  [124, [[10, 'Current balance'], [170, '559,455.50 Dr']]],
  [138, [[10, 'Sales ledger'], [170, 'SALES']]],
  [160, [[10, 'Name of Item'], [720, 'Quantity'], [790, 'Rate'], [830, 'per'], [880, 'Amount']]],
  [190, [[10, 'TILE GROUT - BLACK COLOUR'], [700, '1.0000 KGS'], [790, '300.00 KGS'], [880, '300.00']]],
  [215, [[10, 'VAT'], [780, '18 %'], [880, '54.00']]],
  [690, [[10, 'Narration:']]],
  CRUMB('Accounting Voucher Creation')
]);
const PURCHASE_SCREEN = W([
  [30, [[10, 'Accounting Voucher Creation']]],
  [70, [[10, 'Purchase'], [100, 'No.'], [130, '4687-26/27']]],
  [84, [[10, 'Supplier invoice no.'], [170, ':'], [180, '3060'], [330, 'Date'], [370, ':'], [380, '30-Nov-2026']]],
  [110, [[10, 'Party A/c name'], [170, 'BZR-COLOMBO TRADERS']]],
  [138, [[10, 'Purchase ledger'], [170, 'Non Vat Purchases']]],
  [160, [[10, 'Name of Item'], [720, 'Quantity'], [790, 'Rate'], [830, 'per'], [880, 'Amount']]],
  [190, [[10, 'TILE GROUT - BLACK COLOUR'], [700, '1.0000 KGS']]],
  [690, [[10, 'Narration:']]],
  CRUMB('Accounting Voucher Creation')
]);
const PARTY_SCREEN = W([
  [14, [[10, 'Party Details']]],
  [200, [[10, 'Delivery Note No(s)'], [330, 'Despatch Details']]],
  [225, [[10, 'End of List'], [330, 'Despatch Doc. No.']]],
  [300, [[10, 'Order No(s)'], [330, 'Order Details']]],
  [318, [[10, 'PO-5521'], [330, 'Terms of Payment']]],
  [336, [[10, 'End of List'], [330, 'Other Reference(s)']]],
  [400, [[330, "Buyer's Details"]]],
  [430, [[10, 'Buyers'], [150, 'HARBOUR VILLAGE (PVT) LTD']]],
  CRUMB('Accounting Voucher Creation --> Party Details')
]);

test('parser: sales voucher screen', () => {
  const f = parser.parseFrame(SALES_SCREEN, 1228, 768);
  assert.strictEqual(f.screen, 'voucher'); assert.strictEqual(f.mode, 'creation');
  assert.strictEqual(f.type, 'sale');
  assert.strictEqual(f.voucherNo, '26NOV_HO01_3060');
  assert.strictEqual(f.party, 'HARBOUR VILLAGE (PVT) LTD');
  assert.strictEqual(f.items.length, 1);
  assert.strictEqual(f.items[0].name, 'TILE GROUT - BLACK COLOUR');
  assert.strictEqual(f.items[0].qty, 1); assert.strictEqual(f.items[0].amount, 300);
});
test('parser: purchase memo screen (qty kept, amount blank = zeroed item)', () => {
  const f = parser.parseFrame(PURCHASE_SCREEN, 1228, 768);
  assert.strictEqual(f.type, 'purchase');
  assert.strictEqual(f.invRaw, '3060');
  assert.strictEqual(f.party, 'BZR-COLOMBO TRADERS');
  assert.strictEqual(f.items[0].qty, 1);
  assert.strictEqual(f.items[0].amount, null);
  assert.ok(rules.isZeroed(f.items[0]));
});
test('parser: party details screen reads the PO, ignores AD numbers and "End of List"', () => {
  const f = parser.parseFrame(PARTY_SCREEN, 1228, 768);
  assert.strictEqual(f.screen, 'party');
  assert.deepStrictEqual(f.pos, ['PO-5521']);
});
test('parser: pick-list open is flagged as popup', () => {
  const words = PURCHASE_SCREEN.concat(W([[100, [[900, 'List of Ledger Accounts']]]]));
  assert.strictEqual(parser.parseFrame(words, 1228, 768).popup, true);
});
test('parser: Gateway of Tally and alteration screens', () => {
  const gw = W([[30, [[10, 'Gateway of Tally']]], [755, [[10, 'Tally MAIN --> Gateway of Tally']]]]);
  assert.strictEqual(parser.parseFrame(gw, 1228, 768).screen, 'gateway');
  const alt = W([[30, [[10, 'Accounting Voucher Alteration']]], [70, [[10, 'Tax Invoice'], [100, 'No.'], [130, '26NOV_HO01_3001']]]]);
  assert.strictEqual(parser.parseFrame(alt, 1228, 768).mode, 'alteration');
});

/* ---------- following a voucher while it is typed ---------- */
function feedTwice(eng, frame) { return eng.feed(frame).concat(eng.feed(frame)); }

test('draft: builds up, evaluates early, commits when the next voucher starts', () => {
  const eng = new DraftEngine();
  let ev = feedTwice(eng, parser.parseFrame(SALES_SCREEN, 1228, 768));
  assert.ok(ev.some(e => e.kind === 'evaluate'));
  ev = feedTwice(eng, parser.parseFrame(PARTY_SCREEN, 1228, 768));
  assert.strictEqual(eng.draft.po, 'PO-5521');
  const next = W([[30, [[10, 'Accounting Voucher Creation']]], [70, [[10, 'Tax Invoice'], [100, 'No.'], [130, '26NOV_HO01_3061']]], [138, [[10, 'Sales ledger']]]]);
  ev = feedTwice(eng, parser.parseFrame(next, 1228, 768));
  const commit = ev.find(e => e.kind === 'commit');
  assert.ok(commit, 'old voucher should be committed');
  const rec = toRecord(commit.draft, 'PC1');
  assert.strictEqual(rec.type, 'sale'); assert.strictEqual(rec.po, 'PO-5521');
  assert.strictEqual(rec.invLast, '3060');
});
test('draft: a single noisy frame is not believed', () => {
  const eng = new DraftEngine();
  assert.strictEqual(eng.feed(parser.parseFrame(SALES_SCREEN, 1228, 768)).length, 0);
  assert.strictEqual(eng.draft, null);
});
test('draft: alteration screens never create entries; leaving to Gateway commits', () => {
  const eng = new DraftEngine();
  const alt = W([[30, [[10, 'Accounting Voucher Alteration']]], [70, [[10, 'Tax Invoice'], [100, 'No.'], [130, '26NOV_HO01_3001']]]]);
  feedTwice(eng, parser.parseFrame(alt, 1228, 768));
  assert.strictEqual(eng.draft, null);
  feedTwice(eng, parser.parseFrame(SALES_SCREEN, 1228, 768));
  const gw = W([[30, [[10, 'Gateway of Tally']]], [755, [[10, 'Tally MAIN --> Gateway of Tally']]]]);
  assert.ok(feedTwice(eng, parser.parseFrame(gw, 1228, 768)).some(e => e.kind === 'commit'));
});
test('draft: answer from the green popup sticks to the draft item', () => {
  const eng = new DraftEngine();
  feedTwice(eng, parser.parseFrame(PURCHASE_SCREEN, 1228, 768));
  eng.answer('TILE GROUT - BLACK COLOUR', 'TILE GROUT BLACK COLOUR');
  assert.strictEqual(eng.draft.items[0].key, 'TILE GROUT BLACK COLOUR');
});


test('draft: OCR flicker HO01 -> HOO1 does NOT split one voucher into two', () => {
  const eng = new DraftEngine();
  feedTwice(eng, parser.parseFrame(SALES_SCREEN, 1228, 768));
  const flick = SALES_SCREEN.map(w => w.text === '26NOV_HO01_3060' ? Object.assign({}, w, { text: '26NOV_HOO1_3O60' }) : w);
  const ev = feedTwice(eng, parser.parseFrame(flick, 1228, 768));
  assert.ok(!ev.some(e => e.kind === 'commit'));
  assert.strictEqual(eng.draft.voucherNo, '26NOV_HO01_3060');
});
test('util: lastNumber fixes O/0 and I/1 slips', () => {
  assert.strictEqual(U.lastNumber('3O60'), '3060');
  assert.strictEqual(U.lastNumber('26NOV_HOO1_3060'), '3060');
  assert.strictEqual(U.lastNumber('26NOV_HO01_3I60'), '3160');
  assert.strictEqual(U.lastNumber('3060'), '3060');
  assert.strictEqual(U.lastNumber(''), '');
});

/* ---------- saving + backups ---------- */
test('store: saved after every entry, backup made, survives restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-'));
  const st = new Store(dir);
  core.mainAdd(st, sale('A CUSTOMER', 'PO-1', '26NOV_HO01_3001', ['CEMENT']), 'PC1');
  assert.ok(fs.existsSync(path.join(dir, 'store.json')));
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).length === 1);
  assert.strictEqual(new Store(dir).records.length, 1);
});
test('store: a broken main file falls back to the newest backup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-'));
  const st = new Store(dir);
  core.mainAdd(st, sale('A CUSTOMER', 'PO-1', '26NOV_HO01_3001', ['CEMENT']), 'PC1');
  fs.writeFileSync(path.join(dir, 'store.json'), '{broken');
  assert.strictEqual(new Store(dir).records.length, 1);
});
test('core: the same entry sent twice (network retry) is stored once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-'));
  const st = new Store(dir);
  const rec = sale('A CUSTOMER', 'PO-1', '26NOV_HO01_3001', ['CEMENT']);
  core.mainAdd(st, rec, 'PC2'); core.mainAdd(st, JSON.parse(JSON.stringify(rec)), 'PC2');
  assert.strictEqual(st.records.length, 1);
});

/* ---------- LAN ---------- */
test('LAN: other computer sends an entry, gets the alert back, queue works when main is off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-'));
  const st = new Store(dir);
  const port = 45000 + Math.floor(Math.random() * 1000);
  const server = net.startServer(port, {
    name: () => 'MAIN', records: () => st.records,
    entry: (rec, from) => core.mainAdd(st, rec, from),
    patch: (id, p) => core.mainPatch(st, id, p),
    answer: (r, i, k) => core.mainAnswer(st, r, i, k)
  });
  await new Promise(r => setTimeout(r, 150));
  try {
    assert.strictEqual((await net.request('127.0.0.1', port, 'GET', '/ping')).name, 'MAIN');
    const a = sale('HARBOUR VILLAGE (PVT) LTD', 'PO-9', '26NOV_HO01_3001', ['CEMENT']);
    const b = sale('HARBOUR VILLAGE (PVT) LTD', 'PO-9', '26NOV_HO01_3060', ['CEMENT']);
    b.computer = 'PC2';
    const r1 = await net.request('127.0.0.1', port, 'POST', '/entry', { record: a, from: 'PC1' });
    const r2 = await net.request('127.0.0.1', port, 'POST', '/entry', { record: b, from: 'PC2' });
    assert.strictEqual(r1.alerts.length, 0);
    assert.strictEqual(r2.alerts[0].level, 'bigred');
    const all = await net.request('127.0.0.1', port, 'GET', '/records');
    assert.strictEqual(all.records.length, 2);
    assert.strictEqual(all.records[1].computer, 'PC2');
  } finally { server.close(); }
  await assert.rejects(net.request('127.0.0.1', port, 'GET', '/ping', null, 800));   // main is off -> client queues
});

(async () => {
  console.log('InvoiceGuard tests');
  for (const t of pending) await t();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
