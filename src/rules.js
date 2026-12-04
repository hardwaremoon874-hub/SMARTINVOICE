'use strict';
// The duplicate rules. Pure functions: records in, alerts out. Nothing here touches Tally or the screen.
const { normText, lev, ratio, lastNumber } = require('./util');

/* ---------- names, PO numbers, items ---------- */

function sameParty(a, b) {
  const x = normText(a).replace(/ /g, ''), y = normText(b).replace(/ /g, '');
  if (!x || !y) return false;
  if (x === y) return true;
  return Math.min(x.length, y.length) >= 6 && ratio(x, y) >= 0.9;   // small OCR slips are forgiven
}

function foldPO(s) {
  return normText(s).replace(/ /g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}
function poList(po) {
  return String(po || '').split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
}
function samePO(a, b) {
  const A = poList(a).map(foldPO).filter(x => x.length >= 2);
  const B = poList(b).map(foldPO).filter(x => x.length >= 2);
  return A.some(x => B.includes(x));
}

const STOP = new Set(['THE', 'AND', 'OF', 'WITH', 'FOR', 'TO']);
function tokens(s) { return normText(s).split(' ').filter(t => t && !STOP.has(t)); }
function tokEq(a, b) {
  if (a === b) return true;
  return a.length >= 5 && b.length >= 5 && lev(a, b) <= 1;
}
function subset(A, B) { return A.length > 0 && A.every(a => B.some(b => tokEq(a, b))); }

// How do two item names relate? 'exact' | 'sub' (a is shorter) | 'sup' (a is longer) | 'none'
function relation(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.length || !B.length) return 'none';
  const ab = subset(A, B), ba = subset(B, A);
  if (ab && ba) return 'exact';
  if (ab) return 'sub';
  if (ba) return 'sup';
  return 'none';
}
function looseMatch(a, b) { return relation(a, b) !== 'none'; }

function itemKey(name) { return normText(name); }

// memo item name -> which invoice item is it?
function resolveItem(name, invItems) {
  const rel = invItems.map(it => ({ it, r: relation(name, it.name) })).filter(x => x.r !== 'none');
  const exact = rel.filter(x => x.r === 'exact');
  if (exact.length === 1) return { type: 'one', key: exact[0].it.key };
  if (rel.length === 0) return { type: 'none' };
  if (rel.length === 1) return { type: 'one', key: rel[0].it.key };
  return { type: 'many', choices: rel.map(x => ({ key: x.it.key, name: x.it.name })) };
}

function isZeroed(it) {
  const hasQty = it.qty != null && String(it.qty).trim() !== '';
  const noAmount = it.amount == null || Number(it.amount) === 0 || isNaN(Number(it.amount));
  return hasQty && noAmount;
}

function uniqueItems(sales) {
  const map = new Map();
  sales.forEach(r => (r.items || []).forEach(it => {
    const k = itemKey(it.name);
    if (k && !map.has(k)) map.set(k, { key: k, name: it.name });
  }));
  return Array.from(map.values());
}

function describe(r) {
  return (r.voucherNo || r.invRaw || '?') + ' (' + (r.date || '') + ' ' + String(r.time || '').slice(0, 5) + ', ' + (r.computer || '?') + ')';
}

/* ---------- Rule 1: sales ---------- */

function evalSale(rec, all) {
  const out = { alerts: [], questions: [], info: [] };
  if (!poList(rec.po).length) { out.info.push('noPO'); return out; }       // empty PO = no alert
  const others = all.filter(r => r.type === 'sale' && r.id !== rec.id &&
    sameParty(r.party, rec.party) && samePO(r.po, rec.po));
  if (!others.length) return out;
  const itemHit = others.filter(o => (rec.items || []).some(a => (o.items || []).some(b => looseMatch(a.name, b.name))));
  const big = itemHit.length > 0;
  const use = big ? itemHit : others;
  out.alerts.push({
    key: 'S|' + (big ? 'big' : 'red') + '|' + use.map(o => o.id).sort().join(','),
    level: big ? 'bigred' : 'red',
    title: big ? 'DUPLICATE SALES INVOICE - SAME ITEM TOO!' : 'DUPLICATE: same customer and same PO',
    lines: [
      'Customer: ' + rec.party,
      'PO number: ' + rec.po,
      'Already entered as: ' + use.map(describe).join(' | ')
    ]
  });
  return out;
}

/* ---------- Rules 2 and 3: purchase memos ---------- */

function evalPurchase(rec, all) {
  const out = { alerts: [], questions: [], info: [], changed: false };
  if (!rec.invLast) { out.info.push('needInv'); return out; }          // empty = store and fill later

  let sales = all.filter(r => r.type === 'sale' && r.invLast === rec.invLast);
  const full = normText(rec.invRaw).replace(/ /g, '');
  if (sales.length > 1 && /[A-Z]/.test(full)) {
    const ex = sales.filter(r => normText(r.voucherNo).replace(/ /g, '') === full);
    if (ex.length) sales = ex;
  }
  if (!sales.length) { out.info.push('noInvoice'); return out; }      // no matching sales invoice: nothing to compare

  const invItems = uniqueItems(sales);
  const sameInv = all.filter(r => r.type === 'purchase' && r.id !== rec.id && r.invLast === rec.invLast);

  (rec.items || []).forEach((it, idx) => {
    if (isZeroed(it)) { if (it.status !== 'zeroed') { it.status = 'zeroed'; out.changed = true; } return; }
    if (!it.key) {
      const res = resolveItem(it.name, invItems);
      if (res.type === 'one') { it.key = res.key; it.status = 'ok'; out.changed = true; }
      else if (res.type === 'many') {
        if (it.status !== 'unresolved') { it.status = 'unresolved'; out.changed = true; }
        if (!it.later) {
          out.questions.push({
            key: 'Q|' + rec.invLast + '|' + itemKey(it.name),
            recId: rec.id || 'draft', itemIdx: idx, itemName: it.name, invLast: rec.invLast,
            party: rec.party, choices: res.choices, forOld: false
          });
        }
        return;
      } else { if (it.status !== 'none') { it.status = 'none'; out.changed = true; } return; }
    } else if (it.status !== 'ok') { it.status = 'ok'; out.changed = true; }

    const dup = sameInv.filter(r => (r.items || []).some(x => x.key === it.key && !isZeroed(x)));
    if (dup.length) {
      out.alerts.push({
        key: 'P|' + rec.invLast + '|' + it.key + '|' + dup.map(d => d.id).sort().join(','),
        level: 'red',
        title: 'DUPLICATE PURCHASE MEMO',
        lines: [
          'Supplier invoice no: ' + (rec.invRaw || rec.invLast),
          'Item: ' + (invItems.find(x => x.key === it.key) || { name: it.name }).name,
          'Already entered in: ' + dup.map(describe).join(' | ')
        ]
      });
    }
  });

  // Earlier memos for the same invoice that were left as "Later": ask again now.
  sameInv.forEach(r => (r.items || []).forEach((x, i) => {
    if (isZeroed(x) || x.key || x.status !== 'unresolved') return;
    const res = resolveItem(x.name, invItems);
    if (res.type === 'one') { x.key = res.key; x.status = 'ok'; x.later = false; out.changed = true; return; }
    if (res.type === 'many') {
      out.questions.push({
        key: 'Q|' + rec.invLast + '|' + itemKey(x.name) + '|' + r.id,
        recId: r.id, itemIdx: i, itemName: x.name, invLast: rec.invLast, party: r.party,
        choices: res.choices, forOld: true, oldWhen: describe(r)
      });
    }
  }));
  return out;
}

function evaluate(rec, all) {
  if (!rec) return { alerts: [], questions: [], info: [] };
  return rec.type === 'purchase' ? evalPurchase(rec, all) : evalSale(rec, all);
}

// The user picked an item for a question (key) or pressed Later (key === null).
function applyAnswer(rec, itemIdx, key) {
  const it = rec && rec.items && rec.items[itemIdx];
  if (!it) return false;
  if (key) { it.key = key; it.status = 'ok'; it.later = false; }
  else { it.later = true; it.status = 'unresolved'; }
  return true;
}

module.exports = {
  sameParty, samePO, poList, foldPO, tokens, relation, looseMatch, resolveItem, isZeroed,
  uniqueItems, evaluate, evalSale, evalPurchase, applyAnswer, itemKey, lastNumber, describe
};
