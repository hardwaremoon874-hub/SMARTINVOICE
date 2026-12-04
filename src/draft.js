'use strict';
// Follows ONE voucher while a person is typing it in Tally, frame by frame.
// A value is only believed after it is seen in two frames in a row (OCR can flicker).
const U = require('./util');
const { sameParty } = require('./rules');

function foldNo(s) { return U.normText(s).replace(/ /g, '').replace(/O/g, '0').replace(/[IL]/g, '1'); }
function sameNo(a, b) { return foldNo(a) === foldNo(b); }
function itemsKey(items) { return JSON.stringify((items || []).map(i => [U.normText(i.name), i.qty, i.amount])); }

class DraftEngine {
  constructor() { this.draft = null; this.seen = {}; }

  count(k, v) {
    const s = JSON.stringify(v);
    const e = this.seen[k];
    if (e && e.v === s) e.n++; else this.seen[k] = { v: s, n: 1 };
    return this.seen[k].n;
  }

  isComplete(d) { return !!(d && d.type && d.voucherNo && d.party && d.items && d.items.length); }

  newDraft(type, vno) {
    return { type: type || null, voucherNo: vno, party: '', po: '', invRaw: '', items: [], answers: {} };
  }

  commit() {
    const d = this.draft;
    this.draft = null;
    return this.isComplete(d) ? { kind: 'commit', draft: d } : null;
  }

  applyAnswers(d) {
    (d.items || []).forEach(it => {
      const a = d.answers[U.normText(it.name)];
      if (a === 'later') { it.later = true; it.status = 'unresolved'; }
      else if (a) { it.key = a; it.status = 'ok'; }
    });
  }

  answer(itemName, keyOrNull) {
    if (!this.draft) return;
    this.draft.answers[U.normText(itemName)] = keyOrNull || 'later';
    this.applyAnswers(this.draft);
  }

  feed(f) {
    const ev = [];
    if (!f || f.popup) return ev;                                   // a pick-list is open: wait
    if (f.screen === 'gateway') {
      const c = this.commit(); if (c) ev.push(c);
      return ev;
    }
    if (f.screen === 'voucher') {
      if (f.mode && f.mode !== 'creation') return ev;                // alterations / display are not new entries
      let changed = false;
      const vno = f.voucherNo || '';
      // count every field on every frame, so the entry is trusted as soon as the voucher number is
      const cV = vno ? this.count('vno', vno) : 0;
      const cT = f.type ? this.count('type', f.type) : 0;
      const cP = f.party ? this.count('party', f.party) : 0;
      const cI = f.invRaw ? this.count('inv', f.invRaw) : 0;
      const cL = f.items && f.items.length ? this.count('items', itemsKey(f.items)) : 0;
      const vStable = cV >= 2;
      if (vStable && this.draft && this.draft.voucherNo && !sameNo(this.draft.voucherNo, vno)) {
        // A different number only means a NEW voucher if the form was cleared too.
        // (If the party and items are still the same, the number was just misread by OCR.)
        const d0 = this.draft;
        const cleared = !f.party || !sameParty(f.party, d0.party) || !f.items || !f.items.length || itemsKey(f.items) !== itemsKey(d0.items);
        if (cleared) { const c = this.commit(); if (c) ev.push(c); }
        else return ev;
      }
      if (vStable && !this.draft) { this.draft = this.newDraft(f.type, vno); changed = true; }
      const d = this.draft;
      if (!d) return ev;
      if (cT >= 2 && d.type !== f.type) { d.type = f.type; changed = true; }
      if (cP >= 2 && d.party !== f.party) { d.party = f.party; changed = true; }
      if (cI >= 2 && d.invRaw !== f.invRaw) { d.invRaw = f.invRaw; changed = true; }
      if (cL >= 2 && itemsKey(d.items) !== itemsKey(f.items)) {
        d.items = f.items.map(i => Object.assign({}, i));
        this.applyAnswers(d);
        changed = true;
      }
      if (changed && d.type && d.party) ev.push({ kind: 'evaluate', draft: d });
      return ev;
    }
    if (f.screen === 'party') {
      if (!this.draft || f.tracking || !f.pos) return ev;
      const po = f.pos.join(', ');
      if (po && this.count('po', po) >= 2 && this.draft.po !== po) {
        this.draft.po = po;
        if (this.draft.type && this.draft.party) ev.push({ kind: 'evaluate', draft: this.draft });
      }
      return ev;
    }
    return ev;
  }

  // Tally disappeared: save what we have.
  flush() { const c = this.commit(); return c ? [c] : []; }
}

function toRecord(d, computer) {
  const parts = U.nowParts();
  const items = (d.items || []).map(i => Object.assign({}, i));
  const amounts = items.map(i => i.amount).filter(a => a != null);
  const inv = d.type === 'purchase' ? (d.invRaw || '') : d.voucherNo;
  return {
    id: U.uid(), ts: Date.now(), date: parts.date, time: parts.time, computer,
    type: d.type, party: d.party, voucherNo: d.voucherNo,
    invRaw: d.type === 'purchase' ? (d.invRaw || '') : '',
    invLast: U.lastNumber(inv),
    po: d.type === 'sale' ? (d.po || '') : '',
    items,
    amount: amounts.length ? amounts.reduce((t, a) => t + a, 0) : null,
    flags: []
  };
}

module.exports = { DraftEngine, toRecord, sameNo, itemsKey };
