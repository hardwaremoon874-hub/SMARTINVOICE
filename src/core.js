'use strict';
// The "main computer" logic: add an entry, change a PO / invoice number, answer a question.
// No Electron in here, so it can be tested with plain Node.
const rules = require('./rules');
const U = require('./util');

function flagText(a) { return a.title + ' - ' + (a.lines[a.lines.length - 1] || ''); }
function addFlags(rec, alerts) {
  rec.flags = rec.flags || [];
  alerts.forEach(a => { const t = flagText(a); if (rec.flags.indexOf(t) < 0) rec.flags.push(t); });
}

function mainAdd(store, rec, from) {
  if (!rec.id || rec.id === 'draft') rec.id = U.uid();
  const existing = store.get(rec.id);
  if (existing) {                                   // same entry sent twice (network retry): do not add twice
    const r = rules.evaluate(existing, store.records);
    return { id: rec.id, alerts: r.alerts, questions: r.questions, again: true };
  }
  rec.computer = rec.computer || from;
  rec.ts = rec.ts || Date.now();
  rec.flags = rec.flags || [];
  store.records.push(rec);
  const res = rules.evaluate(rec, store.records);
  addFlags(rec, res.alerts);
  store.save();
  return { id: rec.id, alerts: res.alerts, questions: res.questions };
}

function mainPatch(store, id, patch) {
  const rec = store.get(id);
  if (!rec) return { alerts: [], questions: [], missing: true };
  if (patch && patch.po !== undefined && rec.type === 'sale') rec.po = String(patch.po).trim();
  if (patch && patch.invRaw !== undefined && rec.type === 'purchase') {
    rec.invRaw = String(patch.invRaw).trim().replace(/\s+/g, '_');
    rec.invLast = U.lastNumber(rec.invRaw);
    (rec.items || []).forEach(it => { delete it.key; delete it.later; if (it.status !== 'zeroed') delete it.status; });
  }
  const res = rules.evaluate(rec, store.records);
  addFlags(rec, res.alerts);
  store.save();
  return { alerts: res.alerts, questions: res.questions };
}

function mainAnswer(store, recId, itemIdx, key) {
  const rec = store.get(recId);
  if (!rec) return { alerts: [], questions: [], missing: true };
  rules.applyAnswer(rec, itemIdx, key);
  let res = { alerts: [], questions: [] };
  if (key) res = rules.evaluate(rec, store.records);             // "Later" does not ask again right now
  addFlags(rec, res.alerts);
  store.save();
  return { alerts: res.alerts, questions: [] };
}

module.exports = { mainAdd, mainPatch, mainAnswer, flagText };
