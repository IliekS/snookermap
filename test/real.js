// Run with: node test/real.js [tune|check|fresh|cushion] [folder to write results to]
// Scores detection on real stills in screenshots/, against labels.json.
// "tune" stills were used to adjust the detector, "check" stills guided later fixes,
// "fresh" stills were scored once after it was frozen, and "cushion" stills were used
// to fix balls partly hidden by the near cushion.
require('../src/camera.js'); require('../src/detect.js');
const fs = require('fs'), path = require('path'), zlib = require('zlib'), S = globalThis.Snooker, { R } = S.TABLE;
const dir = path.join(__dirname, '../screenshots'), labels = JSON.parse(fs.readFileSync(path.join(dir, 'labels.json'), 'utf8'));
const only = process.argv[2], outDir = process.argv[3];

if (require.main !== module) { module.exports = { readPng, dir }; return; }

// Minimal PNG reader: 8-bit RGB or RGBA, not interlaced.
function readPng(file) {
  const b = fs.readFileSync(file), idat = []; let w, h, n;
  for (let p = 8; p < b.length;) {
    const len = b.readUInt32BE(p), type = b.toString('latin1', p + 4, p + 8), d = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); n = { 2: 3, 6: 4 }[d[9]]; if (d[8] !== 8 || !n || d[12]) throw new Error(`${file}: unsupported PNG`); }
    if (type === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), row = w * n, px = new Uint8Array(row * h), data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const a = x >= n ? px[y * row + x - n] : 0, u = y ? px[(y - 1) * row + x] : 0, c = x >= n && y ? px[(y - 1) * row + x - n] : 0, q = a + u - c;
      const pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - c);
      px[y * row + x] = raw[y * (row + 1) + 1 + x] + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
    }
  }
  for (let i = 0; i < w * h; i++) { for (let k = 0; k < 3; k++) data[4 * i + k] = px[n * i + k]; data[4 * i + 3] = 255; }
  return { data, width: w, height: h };
}

const totals = {};
for (const [name, { use, balls, hidden }] of Object.entries(labels)) {
  if (only && only !== 'all' && only !== use) continue;
  const t = totals[use] ||= { truth: 0, right: 0, wrong: 0, missed: 0, extra: 0, off: [] };
  const img = readPng(path.join(dir, name + '.png')), corners = S.findTable(img);
  if (!corners) { console.log(`${name}: table not found`); t.truth += balls.length; t.missed += balls.length; continue; }
  const cam = S.calibrate(corners, img.width, img.height), t0 = Date.now(), res = S.detect(img, cam), ms = Date.now() - t0;
  const seen = res.balls.map(b => { const [u, v] = cam.project(b.x, b.y, R); return { ...b, u, v, r: cam.ballRadius(b.x, b.y) }; });
  const pairs = balls.flatMap((b, i) => seen.map((s, j) => ({ i, j, same: b[0] === s.colour, d: Math.hypot(b[1] - s.u, b[2] - s.v) / s.r })))
    .filter(p => p.d < 0.75).sort((a, b) => b.same - a.same || a.d - b.d);
  const ui = new Set(), uj = new Set(), wrong = [];
  for (const p of pairs) {
    if (ui.has(p.i) || uj.has(p.j)) continue;
    ui.add(p.i); uj.add(p.j); t.off.push(p.d);
    if (p.same) t.right++; else wrong.push(`${balls[p.i][0]}->${seen[p.j].colour}`);
  }
  const at = (c, u, v) => `${c}(${Math.round(u)},${Math.round(v)})`;
  const missed = balls.filter((_, i) => !ui.has(i)).map(b => at(...b));
  // Finding a mostly hidden ball is a bonus, not an error.
  const extra = seen.filter((s, j) => !uj.has(j) && !(hidden || []).some(h => Math.hypot(h[1] - s.u, h[2] - s.v) < s.r * 1.2)).map(s => at(s.colour, s.u, s.v));
  t.truth += balls.length; t.wrong += wrong.length; t.missed += missed.length; t.extra += extra.length;
  console.log(`${use.padEnd(5)} ${name.padEnd(13)} ${balls.length - missed.length - wrong.length}/${balls.length} ${ms}ms` +
    (wrong.length ? ` WRONG ${wrong.join(' ')}` : '') + (missed.length ? ` MISSED ${missed.join(' ')}` : '') + (extra.length ? ` EXTRA ${extra.join(' ')}` : ''));
  if (outDir) fs.writeFileSync(path.join(outDir, name + '.json'), JSON.stringify({ corners, balls: seen }));
}
for (const [use, t] of Object.entries(totals)) {
  t.off.sort((a, b) => a - b);
  console.log(`${use.toUpperCase()}: ${t.right}/${t.truth} right, ${t.wrong} wrong colour, ${t.missed} missed, ${t.extra} extra, typical offset ${(t.off[t.off.length >> 1] || 0).toFixed(2)} ball radii`);
}
