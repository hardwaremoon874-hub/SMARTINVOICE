'use strict';
// Copies the English OCR language file into ./ocr-data so the installer can carry it (works offline).
const fs = require('fs');
const path = require('path');

function find(dir, out) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const st = fs.statSync(p);
    if (st.isDirectory()) find(p, out);
    else if (n === 'eng.traineddata.gz') out.push(p);
  }
  return out;
}

const root = path.join(__dirname, '..', 'node_modules', '@tesseract.js-data', 'eng');
if (!fs.existsSync(root)) { console.error('Language package not found. Run "npm install" first.'); process.exit(1); }
const all = find(root, []);
if (!all.length) { console.error('eng.traineddata.gz not found inside the language package.'); process.exit(1); }
const pick = all.find(p => /best_int/.test(p)) || all.find(p => /4\.0\.0[\\/]/.test(p)) || all[0];
const dest = path.join(__dirname, '..', 'ocr-data');
fs.mkdirSync(dest, { recursive: true });
fs.copyFileSync(pick, path.join(dest, 'eng.traineddata.gz'));
console.log('OCR language data ready:', pick, '->', dest);
