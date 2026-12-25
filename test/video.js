// Run with: node test/video.js
// Checks how frames in a row are turned into one steady table.
require('../src/camera.js'); require('../src/detect.js'); require('../src/tracker.js');
const fs = require('fs'), path = require('path'), S = globalThis.Snooker, { W, L, R } = S.TABLE;
let failed = 0;
const check = (ok, text) => { console.log((ok ? 'ok      ' : 'FAILED  ') + text); if (!ok) failed++; };
const reds = t => t.balls.filter(b => b.colour === 'red').length, has = (t, c) => t.balls.find(b => b.colour === c);

// Tracker alone, on made-up balls.
{
  const all = [{ colour: 'red', x: 500, y: 500 }, { colour: 'red', x: 900, y: 900 }, { colour: 'blue', x: 889, y: 1784 }], t = S.createTracker(), never = () => false, always = () => true;
  check(t.update(all, never).balls.length === 0, 'a ball seen once is not trusted yet');
  check(t.update(all, never).balls.length === 3, 'balls seen twice are shown');
  check(t.update(all.slice(1), never).balls.some(b => b.hidden && b.x === 500), 'a ball behind a player stays, marked hidden');
  check(!t.update(all, never).balls.some(b => b.hidden), 'it is normal again once seen');
  t.update(all.slice(1), always);
  check(t.update(all.slice(1), always).balls.length === 2, 'a potted ball goes when its place is empty cloth');
  for (let i = 0; i < 4; i++) t.update([all[1], { colour: 'blue', x: 889, y: 1500 - 100 * i }], always);
  check(!t.update([all[1], { colour: 'blue', x: 889, y: 1000 }], always).balls.some(b => b.colour === 'blue'), 'a rolling ball is not placed until it stops');
  const end = t.update([all[1], { colour: 'blue', x: 889, y: 1000 }], always);
  check(end.balls.filter(b => b.colour === 'blue').length === 1 && has(end, 'blue').y === 1000, 'it is placed once it stops');
}

const { readPng, dir } = require('./real.js'), still = n => readPng(path.join(dir, n + '.png'));
const names = fs.readdirSync(dir).filter(f => f.endsWith('.png')).map(f => f.slice(0, -4));
const corners = names.map(n => { const g = still(n), c = S.findTable(g); return [n, !!c && S.isMainView(c, g.width, g.height)]; });
check(corners.every(c => c[1]), `all ${names.length} main camera stills are accepted ${corners.filter(c => !c[1]).map(c => c[0])}`);

// The Wuhan final: end of one frame, a full rack, then the break.
{
  const w = S.createWatcher(), look = n => w.look(still(n));
  look('wuhanfinal-b');
  let r = look('wuhanfinal-b');
  check(r.main && r.table.balls.length === 8 && !r.table.shift, `end of the frame: ${r.table.balls.length} balls`);
  look('wuhanfinal-rack'); r = look('wuhanfinal-rack');
  check(reds(r.table) === 15 && r.table.balls.length === 22, `new frame: ${reds(r.table)} reds, ${r.table.balls.length} balls`);
  check(!!r.table.shift, 'the full rack calibrated it');
  const g = has(r.table, 'green'), s = S.spots('far').green;
  check(Math.hypot(g.x - s[0], g.y - s[1]) < 8, `the green is ${Math.hypot(g.x - s[0], g.y - s[1]).toFixed(1)} mm from its spot`);
  look('wuhanfinal-a'); look('wuhanfinal-a'); r = look('wuhanfinal-a');
  check(reds(r.table) === 15 && r.table.balls.length === 22, `after the break: ${reds(r.table)} reds, ${r.table.balls.length} balls`);
}

// One table position for the whole video.
{
  const w = S.createWatcher(), rackPic = still('wuhanfinal-rack'), b = still('wuhanfinal-b'), a = still('wuhanfinal-a');
  const far = (p, q) => Math.max(...p.map((c, i) => Math.hypot(c[0] - q[i][0], c[1] - q[i][1])));
  let r = w.look(rackPic); const fixed = r.table.corners;
  check(r.locked, 'a full rack fixes the table position at once');
  r = w.look(b);
  check(r.main && far(r.table.corners, fixed) === 0, 'later pictures do not move it');
  r = w.look(still('saudi2025-a'));
  check(!r.main && far(r.table.corners, fixed) === 0, 'a different camera view is ignored');
  w.look(rackPic); w.look(rackPic);
  const { width, height } = rackPic, moved = fixed.map(([x, y], i) => [(x + (i ? 0 : 6)) / width, y / height]);
  w.setCorners(moved); r = w.look(rackPic);
  check(r.main && r.byHand && Math.abs(r.table.corners[0][0] - fixed[0][0] - 6) < 0.01, 'a corner moved by hand is used');
  const g = has(r.table, 'green'), s = S.spots('far').green, off = g ? Math.hypot(g.x - s[0], g.y - s[1]) : 999;
  check(r.table.balls.length === 22 && off < 10, `the balls are kept and the rack still corrects them (green ${off.toFixed(1)} mm off)`);
  r = w.look(a);
  check(r.main && Math.abs(r.table.corners[0][0] - fixed[0][0] - 6) < 0.01, 'it stays where it was put');
  w.setCorners(null); r = w.look(a);
  check(r.main && !r.byHand && far(r.table.corners, fixed) < width * 0.005, 'finding the table again starts afresh');
  // Set by hand before anything was found, in a picture of another size.
  const h = S.createWatcher(moved); h.look(b); r = h.look(b);
  check(r.main && r.byHand && r.table.balls.length === 8, `corners set by hand from the start: ${r.table.balls.length} balls`);
}
process.exitCode = failed ? 1 : 0;
