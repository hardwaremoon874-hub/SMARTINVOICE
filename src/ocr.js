'use strict';
// Reads text from a picture of the Tally window (offline: the English language data is bundled).
const path = require('path');

let worker = null;
let starting = null;
let curPsm = '11';

async function start(opts) {
  if (worker) return worker;
  if (starting) return starting;
  starting = (async () => {
    const { createWorker } = require('tesseract.js');
    const w = await createWorker({
      langPath: opts.langDir + path.sep,
      gzip: true,
      cachePath: opts.cacheDir,
      cacheMethod: 'none',
      logger: () => {}
    });
    await w.loadLanguage('eng');
    await w.initialize('eng');
    await w.setParameters({
      tessedit_pageseg_mode: '11',          // sparse text: Tally screens have words scattered about
      preserve_interword_spaces: '1',
      user_defined_dpi: '150'
    });
    worker = w;
    curPsm = '11';
    return w;
  })();
  try { return await starting; } catch (e) { starting = null; throw e; }
}

// png: Buffer. scale: how much the picture was enlarged (coordinates are divided by it).
// psm '11' = scattered words (whole Tally screen). psm '6' = one block (small crops such as the PO box).
async function recognize(png, scale, psm) {
  if (!worker) throw new Error('OCR engine is not started');
  const want = psm || '11';
  if (want !== curPsm) { await worker.setParameters({ tessedit_pageseg_mode: want }); curPsm = want; }
  const r = await worker.recognize(png);
  const words = ((r.data && r.data.words) || []).map(w => ({
    text: w.text, conf: w.confidence,
    x0: w.bbox.x0 / scale, y0: w.bbox.y0 / scale, x1: w.bbox.x1 / scale, y1: w.bbox.y1 / scale
  }));
  return { words, text: (r.data && r.data.text) || '' };
}

async function stop() { if (worker) { try { await worker.terminate(); } catch (e) { /* ignore */ } worker = null; starting = null; } }

module.exports = { start, recognize, stop };
