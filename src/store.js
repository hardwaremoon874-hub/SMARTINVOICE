'use strict';
// The shared list, saved to a file after every change, plus a backup copy once a day.
const fs = require('fs');
const path = require('path');

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'store.json');
    this.backupDir = path.join(dir, 'backups');
    fs.mkdirSync(this.backupDir, { recursive: true });
    this.records = [];
    this.load();
  }

  load() {
    const tryRead = f => JSON.parse(fs.readFileSync(f, 'utf8'));
    try {
      this.records = tryRead(this.file).records || [];
    } catch (e) {
      // main file missing or broken: fall back to the newest backup
      this.records = [];
      try {
        const b = fs.readdirSync(this.backupDir).filter(n => /^store-.*\.json$/.test(n)).sort().pop();
        if (b) this.records = tryRead(path.join(this.backupDir, b)).records || [];
      } catch (e2) { /* start empty */ }
    }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, saved: Date.now(), records: this.records }));
    fs.renameSync(tmp, this.file);
    this.dailyBackup();
  }

  dailyBackup() {
    const d = new Date();
    const stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const f = path.join(this.backupDir, 'store-' + stamp + '.json');
    if (fs.existsSync(f)) {
      // keep today's backup fresh but not on every keystroke
      try { if (Date.now() - fs.statSync(f).mtimeMs < 10 * 60 * 1000) return; } catch (e) { /* ignore */ }
    }
    try { fs.copyFileSync(this.file, f); } catch (e) { return; }
    try {
      const old = fs.readdirSync(this.backupDir).filter(n => /^store-.*\.json$/.test(n)).sort();
      while (old.length > 90) fs.unlinkSync(path.join(this.backupDir, old.shift()));
    } catch (e) { /* ignore */ }
  }

  add(rec) { this.records.push(rec); this.save(); return rec; }
  get(id) { return this.records.find(r => r.id === id); }
  remove(id) { this.records = this.records.filter(r => r.id !== id); this.save(); }
  replaceAll(records) { this.records = records; this.save(); }
}

module.exports = { Store };
