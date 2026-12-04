'use strict';
const $ = id => document.getElementById(id);
let records = [], status = {}, filter = 'all', typing = false, dirty = false;

const poList = s => String(s || '').split(/[,;\n]+/).map(x => x.trim()).filter(Boolean);
const needsFill = r => (r.type === 'sale' && !poList(r.po).length) || (r.type === 'purchase' && !r.invRaw);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === b.dataset.t));
  if (b.dataset.t === 't2') loadDiag();
});
document.querySelectorAll('.pill').forEach(b => b.onclick = () => {
  filter = b.dataset.f;
  document.querySelectorAll('.pill').forEach(x => x.classList.toggle('on', x === b));
  render();
});
$('q').oninput = render;
$('banner').onclick = () => { filter = 'nopo'; document.querySelectorAll('.pill').forEach(x => x.classList.toggle('on', x.dataset.f === 'nopo')); render(); };

function render() {
  if (typing) { dirty = true; return; }
  const q = $('q').value.trim().toLowerCase();
  const need = records.filter(needsFill);
  const needPO = need.filter(r => r.type === 'sale').length, needInv = need.filter(r => r.type === 'purchase').length;
  const ban = $('banner');
  const msg = [];
  if (needPO) msg.push(needPO + ' sales ' + (needPO === 1 ? 'entry needs' : 'entries need') + ' a PO number');
  if (needInv) msg.push(needInv + ' purchase ' + (needInv === 1 ? 'memo needs' : 'memos need') + ' a supplier invoice number');
  ban.hidden = !msg.length; ban.textContent = msg.join('   |   ') + '   (click to show)';
  let list = records.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
  if (filter === 'nopo') list = list.filter(needsFill);
  if (filter === 'flag') list = list.filter(r => (r.flags || []).length);
  if (filter === 'sale' || filter === 'purchase') list = list.filter(r => r.type === filter);
  if (q) list = list.filter(r => JSON.stringify([r.party, r.voucherNo, r.invRaw, r.po, (r.items || []).map(i => i.name), r.computer]).toLowerCase().includes(q));
  $('count').textContent = list.length + ' of ' + records.length;
  $('empty').hidden = records.length > 0;
  $('tb').innerHTML = list.map(r => {
    const inv = r.type === 'purchase' ? r.invRaw : r.voucherNo;
    const noPo = r.type === 'sale' && !poList(r.po).length;
    const noInv = r.type === 'purchase' && !r.invRaw;
    const cell = (kind, ph) => '<input data-id="' + esc(r.id) + '" data-k="' + kind + '" placeholder="' + ph + '"><button data-save="' + esc(r.id) + '" data-k="' + kind + '">Save</button>';
    const poCell = r.type === 'sale' ? (noPo ? '<span class="nop">No PO</span><br>' + cell('po', 'type PO') : esc(r.po)) : '';
    const invCell = noInv ? '<span class="nop">No invoice no.</span><br>' + cell('invRaw', 'type invoice no.') : esc(inv);
    const items = (r.items || []).map(i => esc(i.name) + (i.status === 'zeroed' ? ' (zeroed)' : '')).join('\n');
    const qty = (r.items || []).map(i => i.qty != null ? esc(i.qty) + ' ' + esc(i.unit || '') : '').join('\n');
    const flags = (r.flags || []).map(f => '<div class="flag">' + esc(f) + '</div>').join('');
    return '<tr class="' + (noPo || noInv ? 'nopo' : '') + ((r.flags || []).length ? ' dup' : '') + '">' +
      '<td>' + esc(r.date) + '</td><td>' + esc(String(r.time || '').slice(0, 5)) + '</td><td>' + esc(r.computer) + '</td>' +
      '<td><span class="tag ' + r.type + '">' + (r.type === 'sale' ? 'Sale' : 'Purchase') + '</span></td>' +
      '<td>' + esc(r.party) + '</td><td>' + invCell + '</td><td>' + poCell + '</td>' +
      '<td class="it">' + items + '</td><td class="it">' + qty + '</td><td>' + (r.amount != null ? Number(r.amount).toLocaleString(undefined, { minimumFractionDigits: 2 }) : '') + '</td>' +
      '<td>' + flags + '</td><td>' + (status.role === 'main' ? '<button class="x" data-del="' + esc(r.id) + '">Delete</button>' : '') + '</td></tr>';
  }).join('');
}

$('tb').addEventListener('focusin', e => { if (e.target.tagName === 'INPUT') typing = true; });
$('tb').addEventListener('focusout', e => { if (e.target.tagName === 'INPUT') setTimeout(() => { typing = !!document.activeElement && document.activeElement.tagName === 'INPUT' && $('tb').contains(document.activeElement); if (!typing && dirty) { dirty = false; render(); } }, 150); });
$('tb').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { const b = e.target.nextElementSibling; if (b) b.click(); } });
$('tb').addEventListener('click', async e => {
  const t = e.target;
  if (t.dataset.save) {
    const inp = t.previousElementSibling, v = inp.value.trim();
    if (!v) return;
    const patch = {}; patch[t.dataset.k] = v;
    t.disabled = true;
    const r = await ig.invoke('rec:patch', t.dataset.save, patch);
    t.disabled = false;
    if (r && r.error) alert(r.error);
  }
  if (t.dataset.del && confirm('Delete this entry from the list?')) await ig.invoke('rec:delete', t.dataset.del);
});

function setStatus(s) {
  status = s || {};
  const t = $('cTally');
  t.textContent = status.nowatch ? 'NOT watching Tally' : (status.tally ? 'Watching Tally' : 'Looking for Tally...');
  t.className = 'chip ' + (status.nowatch ? 'bad' : (status.tally ? 'ok' : ''));
  const n = $('cNet');
  if (status.role === 'other') { n.textContent = status.conn ? 'Main computer: connected' : 'Main computer: NOT reachable' + (status.queued ? ' (' + status.queued + ' waiting)' : ''); n.className = 'chip ' + (status.conn ? 'ok' : 'bad'); }
  else { n.textContent = 'Main computer (port 4545)'; n.className = 'chip ok'; }
  $('cWho').textContent = (status.name || '') + (status.ocrError ? '  -  ' + status.ocrError : '');
  $('dataCard').style.display = status.role === 'main' ? '' : 'none';
}

async function loadDiag() {
  const d = await ig.invoke('diag:get');
  $('dScreen').textContent = d.tally ? 'Screen: ' + d.screen : (d.screen || 'Tally not found');
  $('dInfo').textContent = d.ts ? ('Last read ' + new Date(d.ts).toLocaleTimeString() + ' (' + d.ms + ' ms)') + (d.error ? ' - ' + d.error : '') : (d.error || '');
  if (d.shot) $('dShot').src = d.shot;
  $('dFrame').textContent = d.frame ? JSON.stringify(d.frame, null, 1) : '-';
  $('dLines').textContent = (d.lines || []).join('\n') || '-';
}
setInterval(() => { if ($('t2').classList.contains('on')) loadDiag(); }, 2500);

/* settings */
async function loadCfg() {
  const c = await ig.invoke('cfg:get');
  $('sRole').value = c.role; $('sIp').value = c.mainIp || ''; $('sName').value = c.computerName || '';
  $('sIpBox').style.display = c.role === 'other' ? '' : 'none';
}
$('sRole').onchange = () => { $('sIpBox').style.display = $('sRole').value === 'other' ? '' : 'none'; };
$('sSave').onclick = () => {
  if ($('sRole').value === 'other' && !/^\d{1,3}(\.\d{1,3}){3}$/.test($('sIp').value.trim())) { $('sMsg').textContent = 'Type the main computer IP like 192.168.1.20'; return; }
  ig.invoke('cfg:save', { role: $('sRole').value, mainIp: $('sIp').value, computerName: $('sName').value });
};
$('sTest').onclick = async () => { $('sMsg').textContent = 'Testing...'; const r = await ig.invoke('net:test'); $('sMsg').textContent = r.text; };
$('bExp').onclick = async () => { const r = await ig.invoke('data:export'); $('dMsg').textContent = r.error || (r.ok ? 'Saved to ' + r.path : ''); };
$('bImp').onclick = async () => {
  if (!confirm('Importing REPLACES the current list with the file. Continue?')) return;
  const r = await ig.invoke('data:import'); $('dMsg').textContent = r.error || (r.ok ? 'Imported ' + r.count + ' entries.' : '');
};
$('bFolder').onclick = () => ig.invoke('app:openfolder');

ig.on('records', r => { records = r; render(); });
ig.on('status', setStatus);
ig.invoke('state:get').then(s => { records = s.records; setStatus(s.status); render(); loadCfg(); });
