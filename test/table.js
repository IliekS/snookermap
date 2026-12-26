// Run with: node test/table.js
// The table must be found in the same place when a still is made small or dark, or when
// someone stands in front of part of it. Compares with the untouched still.
const { readPng, dir } = require('./real.js'), fs = require('fs'), S = globalThis.Snooker;

// Paints a polygon given in fractions of the picture.
function cover(img, shape) {
  const { width: w, height: h } = img, data = img.data.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let inside = false;
    for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
      const [a, b] = shape[i], [c, d] = shape[j], Y = y / h;
      if ((b > Y) !== (d > Y) && x / w < (c - a) * (Y - b) / (d - b) + a) inside = !inside;
    }
    if (inside) { const k = 4 * (y * w + x); data[k] = data[k + 1] = 25; data[k + 2] = 30; }
  }
  return { ...img, data };
}
function shrink(img, w) {
  const f = img.width / w, h = Math.round(img.height / f), data = new Uint8ClampedArray(4 * w * h).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let sum = 0, n = 0;
    for (let j = Math.floor(y * f); j < Math.min(img.height, (y + 1) * f); j++) for (let i = Math.floor(x * f); i < Math.min(img.width, (x + 1) * f); i++) { sum += img.data[4 * (j * img.width + i) + c]; n++; }
    data[4 * (y * w + x) + c] = sum / n;
  }
  return { data, width: w, height: h };
}
// Just below the far cushion, as a fraction of the picture height.
const below = (img, c) => (c[0][1] + 0.035 * (c[3][1] - c[0][1])) / img.height;
const CHANGES = {
  'small picture': [2, img => shrink(img, 480)],
  'dark picture': [2.5, img => ({ ...img, data: img.data.map((v, i) => i % 4 === 3 ? v : v * 0.55) })],
  'caption over the near end': [2.5, img => cover(img, [[0.25, 0.86], [0.75, 0.86], [0.75, 0.97], [0.25, 0.97]])],
  'player at the near end': [2.5, img => cover(img, [[0.35, 1], [0.36, 0.7], [0.5, 0.62], [0.62, 0.7], [0.64, 1]])],
  'player at the far end': [2, img => cover(img, [[0.4, 0], [0.38, 0.35], [0.5, 0.42], [0.6, 0.33], [0.62, 0]])],
  // The far cushion then has to be worked out from the baulk line and the other cushions.
  'far cushion covered completely': [2, (img, c) => { const y = below(img, c); return cover(img, [[0, 0], [1, 0], [1, y], [0, y]]); }],
  'far cushion in deep shade': [2.5, (img, c) => { const end = 4 * img.width * Math.round(1.02 * below(img, c) * img.height); return { ...img, data: img.data.map((v, i) => i % 4 === 3 || i >= end ? v : v * 0.3) }; }],
  'player over the left cushion': [6, img => cover(img, [[0.12, 1], [0.2, 0.45], [0.3, 0.4], [0.36, 0.6], [0.4, 1]])],
};
// One still per broadcast. In coc2022-a a real player already hides much of the table.
const stills = Object.values(Object.fromEntries(fs.readdirSync(dir).filter(f => f.endsWith('.png') && !f.startsWith('coc2022')).map(f => [f.replace(/-.*/, ''), f])));
const clean = stills.map(f => { const img = readPng(`${dir}/${f}`); return { f, img, corners: S.findTable(img) }; });
let failed = 0;
for (const [name, [limit, change]] of Object.entries(CHANGES)) {
  const off = clean.map(({ f, img, corners }) => {
    const seen = change(img, corners), k = img.width / seen.width, found = S.findTable(seen);
    return { f, d: found ? Math.max(...found.map((p, i) => Math.hypot(p[0] * k - corners[i][0], p[1] * k - corners[i][1]))) : Infinity };
  }).sort((a, b) => a.d - b.d), worst = off[off.length - 1], ok = worst.d <= limit;
  if (!ok) failed++;
  console.log(`${ok ? 'ok     ' : 'FAILED '} ${name}: typically ${off[off.length >> 1].d.toFixed(1)} px off, worst ${worst.d.toFixed(1)} px (${worst.f}), limit ${limit}`);
}
process.exit(failed ? 1 : 0);
