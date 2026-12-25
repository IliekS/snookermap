// Run with: node test/calibration.js
// Calibrates on one still, then measures how far colours sit from their spots in
// other stills from the same broadcast. Colours further than 32 mm off before
// calibration are taken to have been moved by play and are not counted.
require('../src/camera.js'); require('../src/detect.js');
const path = require('path'), S = globalThis.Snooker, { W, L, R } = S.TABLE;
const { readPng, dir } = require('./real.js');
const SETS = [
  // Full racks, taken just before the break.
  ['saudi2025-rack', 'saudi2025-a', 'saudi2025-b', 'saudi2025-c', 'saudi2025-d', 'saudi2025-e'],
  ['wuhanfinal-rack', 'wuhanfinal-a', 'wuhanfinal-b'],
  // Colours only.
  ['saudi2025-start', 'saudi2025-a', 'saudi2025-b', 'saudi2025-c'],
  ['coc2014-b', 'coc2014-a', 'coc2014-c'], ['masters-a', 'masters-b'],
  ['wuhan2026-a', 'wuhan2026-b'], ['wuhan2026-b', 'wuhan2026-a'],
];
const SPOT = S.spots('far'), far = (b, c) => Math.hypot(b[0] - SPOT[c][0], b[1] - SPOT[c][1]);
const summary = a => { const s = a.slice().sort((x, y) => x - y); return `median ${s[s.length >> 1].toFixed(1)}mm, 90% under ${s[Math.floor(s.length * 0.9)].toFixed(1)}mm, worst ${s[s.length - 1].toFixed(1)}mm`; };
const look = (name, saved) => {
  const img = readPng(path.join(dir, name + '.png')), seen = S.findTable(img), corners = S.repairCorners(seen, saved, img.width) || seen, cam = S.calibrate(corners, img.width, img.height);
  return { corners, cam, balls: S.detect(img, cam).balls };
};
const before = [], after = [], green = [];
let failed = false;
const check = (ok, text) => { if (!ok) { failed = true; console.log('FAILED: ' + text); } };

for (const [first, ...rest] of SETS) {
  const a = look(first), k = S.calibrateFromSpots(a.corners, a.cam, a.balls, 'far');
  check(!k.error, `${first} should calibrate (${k.error})`);
  if (k.error) continue;
  // The table edges alone should already put the colours close to their spots.
  const plain = a.balls.filter(b => SPOT[b.colour]).map(b => far([b.x, b.y], b.colour)).sort((x, y) => x - y);
  if (first.endsWith('-rack')) check(plain[plain.length - 1] < 16, `${first}: uncalibrated colours are up to ${plain[plain.length - 1].toFixed(1)}mm off, so an edge of the table is wrong`);
  if (first.endsWith('-rack')) check(k.reds === 15 && a.balls.length === 22, `${first}: all 22 balls should be found and the 15 reds used (${a.balls.length}, ${k.reds})`);
  for (const name of rest) {
    const t = look(name, { corners: a.corners, width: a.cam.width }), cam = S.calibrate(t.corners, t.cam.width, t.cam.height, { shift: k.shift }), b0 = [], b1 = [];
    for (const b of t.balls) {
      if (!SPOT[b.colour] || far([b.x, b.y], b.colour) > 32) continue;
      b0.push(far([b.x, b.y], b.colour)); if (b.colour === 'green') green.push([b0[b0.length - 1], far(cam.unproject(...t.cam.project(b.x, b.y, R), R), b.colour)]); b1.push(far(cam.unproject(...t.cam.project(b.x, b.y, R), R), b.colour));
    }
    before.push(...b0); after.push(...b1);
    console.log(`${first} -> ${name}: ${b0.length} colours, ${summary(b0)} -> ${summary(b1)}`);
  }
}

// Known truth: edges found up to 30 mm out, the most seen in the real stills, colours on their spots.
{
  const w = 1280, h = 720, base = S.calibrate([[430, 60], [850, 60], [1010, 600], [270, 600]], w, h);
  const wrong = [[-8, L - 6], [W + 6, L + 30], [W, 20], [5, -13]].map(([x, y]) => base.project(x, y, S.TABLE.NOSE)), bad = S.calibrate(wrong, w, h);
  const see = (x, y) => { const [bx, by] = bad.unproject(...base.project(x, y, R), R); return { x: bx, y: by }; };
  for (const end of ['far', 'near']) {
    const spots = Object.entries(S.spots(end)), balls = spots.map(([colour, p]) => ({ colour, ...see(...p) }));
    const worst = shift => { const cam = S.calibrate(wrong, w, h, { shift }); let m = 0; for (let x = 100; x < W; x += 300) for (let y = 100; y < L; y += 300) { const p = cam.unproject(...base.project(x, y, R), R); m = Math.max(m, Math.hypot(p[0] - x, p[1] - y)); } return m; };
    const k = S.calibrateFromSpots(wrong, bad, balls, end);
    check(!k.error && worst(k.shift) < 5, `synthetic ${end}: ${k.error || worst(k.shift).toFixed(1) + 'mm left'}`);
    if (!k.error) console.log(`known truth, baulk ${end}: worst error anywhere ${worst().toFixed(1)}mm -> ${worst(k.shift).toFixed(1)}mm`);
    // One colour knocked 60 mm away is left out.
    const moved = balls.map(b => b.colour === 'pink' ? { colour: 'pink', ...see(S.spots(end).pink[0] + 60, S.spots(end).pink[1]) } : b), m = S.calibrateFromSpots(wrong, bad, moved, end);
    check(!m.error && m.left.join() === 'pink' && worst(m.shift) < 8, `synthetic ${end}: a moved pink should be left out (${m.error || m.left})`);
    check(S.calibrateFromSpots(wrong, bad, balls.slice(2), end).error === 'missing', `synthetic ${end}: four colours should be refused`);
  }
}
console.log(`TOTAL ${before.length} colours: ${summary(before)} -> ${summary(after)}`);
console.log(`green alone (${green.length}): ${summary(green.map(g => g[0]))} -> ${summary(green.map(g => g[1]))}`);
const mid = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
check(mid(after) < 6 && mid(after) < mid(before), 'calibration should bring the typical error under 6 mm');
process.exitCode = failed ? 1 : 0;
