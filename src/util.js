'use strict';
// Small helpers used everywhere (no Electron here, so they can be tested with plain Node).

function normText(s) {
  return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[n];
}

function ratio(a, b) {
  const m = Math.max(a.length, b.length);
  return m ? 1 - lev(a, b) / m : 1;
}

// "26NOV_HO01_3060" -> "3060", "3060" -> "3060", "" -> ""
function lastNumber(s) {
  // OCR often swaps O/0 and I/1 next to digits ("3O60"): fix those before reading the digits
  const t = String(s == null ? '' : s).replace(/(?<=\d)[Oo]|[Oo](?=\d)/g, '0').replace(/(?<=\d)[Il]|[Il](?=\d)/g, '1');
  const m = t.match(/\d+/g);
  if (!m) return '';
  return m[m.length - 1].replace(/^0+(?=\d)/, '');
}

function parseNum(s) {
  if (s == null) return null;
  const t = String(s).replace(/[,\s]/g, '');
  if (!/^-?\d*\.?\d+$/.test(t)) return null;
  const n = parseFloat(t);
  return isFinite(n) ? n : null;
}

function pad(n) { return String(n).padStart(2, '0'); }

function nowParts(d) {
  d = d || new Date();
  return {
    date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
    time: pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
  };
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

module.exports = { normText, lev, ratio, lastNumber, parseNum, pad, nowParts, uid };
