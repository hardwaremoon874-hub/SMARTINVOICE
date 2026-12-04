'use strict';
// Turns OCR words (with positions) into a "frame": which Tally screen is showing and what it says.
// It only READS. Nothing here talks to Tally.
const U = require('./util');

const RE = {
  party: /party\s*a\W{0,2}c\s*name/i,
  supinv: /supplier\s*invoice\s*no/i,
  salesLedger: /sales\s*ledger/i,
  purLedger: /purchase\s*ledger/i,
  nameItem: /name\s*of\s*item/i,
  narr: /^narration/i,
  order: /order\s*no/i,
  buyer: /buyer/i,
  terms: /terms\s*of\s*payment/i,
  popup: /list\s*of\s*(ledger|stock|tracking|types|voucher|groups|cost|godown|units)/i,
  ledgerLine: /^(VAT|NBT|SVAT|SSCL|DISCOUNT|ROUND|ROUNDING|FREIGHT|CESS|TAX|GST|TRANSPORT)\b/i
};

function letters(s) { return String(s || '').toLowerCase().replace(/[^a-z]/g, ''); }

/* ---------- words -> rows ---------- */

function buildRows(words) {
  const ws = words
    .filter(w => w && w.text && String(w.text).trim() && (w.conf == null || w.conf >= 20))
    .map(w => ({ text: String(w.text).trim(), x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, cy: (w.y0 + w.y1) / 2, h: w.y1 - w.y0 }));
  if (!ws.length) return { rows: [], mh: 12 };
  const hs = ws.map(w => w.h).sort((a, b) => a - b);
  const mh = Math.max(8, hs[Math.floor(hs.length / 2)]);
  ws.sort((a, b) => a.cy - b.cy);
  const rows = [];
  ws.forEach(w => {
    const r = rows[rows.length - 1];
    if (r && Math.abs(w.cy - r.cy) <= mh * 0.6) {
      r.words.push(w);
      r.cy = (r.cy * (r.words.length - 1) + w.cy) / r.words.length;
    } else rows.push({ cy: w.cy, words: [w] });
  });
  rows.forEach(r => {
    r.words.sort((a, b) => a.x0 - b.x0);
    r.x0 = r.words[0].x0;
    r.x1 = r.words[r.words.length - 1].x1;
    r.y0 = Math.min.apply(null, r.words.map(w => w.y0));
    r.y1 = Math.max.apply(null, r.words.map(w => w.y1));
    r.text = r.words.map(w => w.text).join(' ');
    const chars = r.words.reduce((t, w) => t + w.text.length, 0) || 1;
    const width = r.words.reduce((t, w) => t + (w.x1 - w.x0), 0) || 1;
    r.cw = Math.max(4, width / chars);
  });
  return { rows, mh };
}

// Text that follows a label on the same row, stopping at a big gap (the next column).
function valueAfter(row, re) {
  const w = row.words;
  let acc = '';
  for (let k = 0; k < w.length; k++) {
    acc += (k ? ' ' : '') + w[k].text;
    if (re.test(acc)) {
      const out = [];
      let prevX = w[k].x1;
      for (let j = k + 1; j < w.length; j++) {
        const gap = w[j].x0 - prevX;
        if (out.length && gap > row.cw * 4) break;
        out.push(w[j].text);
        prevX = w[j].x1;
      }
      return out.join(' ').replace(/^[\s:.\-=]+/, '').trim();
    }
  }
  return null;
}

function limitRow(row, maxX) {
  const words = row.words.filter(w => w.x0 < maxX);
  return Object.assign({}, row, { words });
}

/* ---------- which screen? ---------- */

function classify(lt) {
  if (/partydetails/.test(lt)) return { screen: 'party' };
  if (/stockitemalloc/.test(lt)) return { screen: 'alloc' };
  if (/billwise/.test(lt)) return { screen: 'bill' };
  if (/changevouchertype/.test(lt)) return { screen: 'chgtype' };
  if (/gatewayoftally/.test(lt)) return { screen: 'gateway' };
  if (/voucher/.test(lt)) {
    if (/lter/.test(lt)) return { screen: 'voucher', mode: 'alteration' };
    if (/display|isplay/.test(lt)) return { screen: 'voucher', mode: 'display' };
    return { screen: 'voucher', mode: 'creation' };
  }
  return null;
}

function detectScreen(rows, W, H) {
  const crumbRow = rows.filter(r => r.cy > H * 0.9 && />/.test(r.text)).pop();
  if (crumbRow) {
    const last = crumbRow.text.split(/-{1,2}\s*>|=>|—>/).pop();
    const c = classify(letters(last));
    if (c) return c;
  }
  const top = rows.filter(r => r.cy < H * 0.24);
  for (const r of top) {
    const c = classify(letters(r.text));
    if (c) return c;
  }
  return { screen: 'unknown' };
}

/* ---------- voucher screen ---------- */

function parseQtyRow(rightWords) {
  const str = rightWords.map(w => w.text).join(' ');
  const q = str.match(/(\d[\d,]*\.?\d*|\.\d+)\s*([A-Za-z]{1,6})\b/);
  if (!q) return null;
  const qty = U.parseNum(q[1]);
  if (qty == null) return null;
  const rest = str.slice(q.index + q[0].length);
  const nums = (rest.match(/\d[\d,]*\.\d+|\d[\d,]*/g) || []).map(U.parseNum).filter(n => n != null);
  let rate = null, amount = null;
  if (nums.length >= 2) { rate = nums[0]; amount = nums[nums.length - 1]; }
  else if (nums.length === 1) amount = nums[0];
  return { qty, unit: q[2].toUpperCase(), rate, amount };
}

function parseItems(rows, W, mh, hdr, end) {
  const items = [];
  const cand = rows.filter(r => r.cy > hdr.cy + mh * 0.4 && (!end || r.cy < end.cy - mh * 0.3));
  let pending = null;
  for (const r of cand) {
    const left = r.words.filter(w => w.x0 < W * 0.52);
    const right = r.words.filter(w => w.x0 >= W * 0.52);
    const name = left.map(w => w.text).join(' ').replace(/[|_~]+/g, ' ').replace(/\s+/g, ' ').trim();
    const letterCount = (name.match(/[A-Za-z]/g) || []).length;
    if (/^(total|narration)/i.test(name)) break;
    if (letterCount >= 3 && RE.ledgerLine.test(name)) break;       // VAT etc. = end of the items
    const qa = parseQtyRow(right);
    if (letterCount >= 3) {
      if (qa) { items.push({ name, qty: qa.qty, unit: qa.unit, rate: qa.rate, amount: qa.amount }); pending = null; }
      else pending = { name };
    } else if (qa && pending) {
      items.push({ name: pending.name, qty: qa.qty, unit: qa.unit, rate: qa.rate, amount: qa.amount });
      pending = null;
    }
  }
  return items;
}

function parseVoucher(rows, W, H, mh, base) {
  const f = base;
  const topRows = rows.filter(r => r.cy < H * 0.36);
  const noRow = topRows.find(r => /\bno\b\.?\s*\S/i.test(r.text) && !/reference|supplier|order|invoice\s*no/i.test(r.text.replace(/tax\s*invoice/ig, '')));
  if (noRow) {
    let v = valueAfter(limitRow(noRow, W * 0.7), /\bno\.?$/i);
    if (v) {
      v = v.replace(/\s+/g, '_').replace(/^_+|_+$/g, '');
      if (/\d/.test(v)) f.voucherNo = v;
    }
    if (/tax\s*invoice|sales/i.test(noRow.text)) f.type = 'sale';
    else if (/purchase/i.test(noRow.text)) f.type = 'purchase';
  }
  const supRow = rows.find(r => RE.supinv.test(r.text));
  const salesL = rows.find(r => RE.salesLedger.test(r.text));
  const purL = rows.find(r => RE.purLedger.test(r.text));
  if (supRow || purL) f.type = 'purchase';
  else if (salesL) f.type = f.type || 'sale';
  if (supRow) {
    const v = valueAfter(limitRow(supRow, W * 0.6), RE.supinv);
    f.invRaw = (v || '').replace(/\s+/g, '_').replace(/^_+|_+$/g, '');
  }
  const partyRow = rows.find(r => RE.party.test(r.text));
  if (partyRow) {
    const v = valueAfter(limitRow(partyRow, W * 0.62), RE.party);
    if (v && /[A-Za-z]{3}/.test(v)) f.party = v.replace(/\s+/g, ' ').trim();
  }
  const hdr = rows.find(r => RE.nameItem.test(r.text));
  const narr = rows.filter(r => r.cy > H * 0.6 && RE.narr.test(r.text)).pop();
  if (hdr) f.items = parseItems(rows, W, mh, hdr, narr);
  return f;
}

/* ---------- party details screen (where the customer PO is typed) ---------- */

function parseParty(rows, W, H, mh, base) {
  const f = base;
  f.pos = [];
  const orderRow = rows.find(r => r.cy > H * 0.2 && RE.order.test(r.text));
  if (!orderRow) return f;
  const buyer = rows.find(r => r.cy > orderRow.cy && RE.buyer.test(r.text));
  const termsRow = rows.find(r => r.cy > orderRow.cy - mh && RE.terms.test(r.text));
  const labelWord = orderRow.words.find(w => /^order$/i.test(w.text)) || orderRow.words[0];
  let limitX = labelWord.x0 + W * 0.17;
  if (termsRow) {
    const tw = termsRow.words.find(w => /^terms$/i.test(w.text));
    if (tw) limitX = Math.min(limitX, tw.x0 - 4);
  }
  const y0 = orderRow.cy + mh * 0.5;
  const y1 = buyer ? buyer.cy - mh * 0.3 : orderRow.cy + mh * 7;
  f.poRegion = { x0: Math.max(0, labelWord.x0 - 6), y0: orderRow.y1, x1: limitX, y1 };
  rows.filter(r => r.cy > y0 && r.cy < y1).forEach(r => {
    const t = r.words.filter(w => w.x0 < limitX).map(w => w.text).join(' ').replace(/^[\W_]+/, '').trim();
    if (!t) return;
    if (/end\s*of\s*list|new\s*number|not\s*applicable|^\W*$/i.test(t)) return;
    if (/^AD[\s\-]?\d/i.test(t)) return;                     // delivery advice numbers are ignored completely
    f.pos.push(t);
  });
  return f;
}

// Words from a small crop (used for the dark "typing" box) -> plain value lines.
function linesFromWords(words) {
  const { rows } = buildRows(words);
  return rows.map(r => r.text.replace(/^[\W_]+/, '').trim()).filter(t => t &&
    !/end\s*of\s*list|new\s*number|not\s*applicable/i.test(t) && !/^AD[\s\-]?\d/i.test(t));
}

/* ---------- main entry ---------- */

function parseFrame(words, W, H) {
  const { rows, mh } = buildRows(words);
  const f = {
    screen: 'unknown', mode: null, type: null, voucherNo: '', invRaw: null, party: '',
    items: null, pos: null, popup: false, tracking: false, lines: rows.map(r => r.text)
  };
  if (!rows.length) return f;
  f.popup = rows.some(r => RE.popup.test(r.text));
  f.tracking = rows.some(r => /list\s*of\s*tracking/i.test(r.text));
  const sc = detectScreen(rows, W, H);
  f.screen = sc.screen; f.mode = sc.mode || null;
  if (f.screen === 'voucher') parseVoucher(rows, W, H, mh, f);
  else if (f.screen === 'party') parseParty(rows, W, H, mh, f);
  return f;
}

module.exports = { parseFrame, buildRows, valueAfter, linesFromWords, classify, detectScreen };
