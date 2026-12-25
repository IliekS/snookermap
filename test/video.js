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
  // One look every 60 ms from here.
  const live = S.createTracker(), at = (x, y) => [all[1], { colour: 'blue', x, y }];
  let now = 0, r;
  const look = (balls, clear = always) => r = live.update(balls, clear, now += 60);
  for (let i = 0; i < 8; i++) look(at(889, 1784));
  const id = has(r, 'blue').id;
  let worst = 0, always1 = true;
  for (let i = 1; i <= 20; i++) { look(at(889, 1784 - 70 * i)); const b = has(r, 'blue'); always1 = always1 && !!b && b.id === id && b.moving && r.balls.length === 2; worst = Math.max(worst, b ? Math.abs(b.y - 1784 + 70 * i) : 999); }
  check(always1 && worst < 1, 'a rolling ball is followed on every look');
  look([all[1]]); look([all[1]]);
  check(!!has(r, 'blue'), 'a look or two without it does not make it vanish');
  look(at(889, 150)); look(at(889, 150));
  check(has(r, 'blue').y === 150 && r.balls.length === 2, 'and it is picked up again');
  for (let i = 0; i < 6; i++) look(at(889, 150));
  check(!has(r, 'blue').moving && !r.moving, 'it is at rest once it stops');
  for (let i = 1; i <= 30; i++) look(at(889 + 3 * i, 150));
  check(Math.abs(has(r, 'blue').x - 979) < 13, `slow rolling is followed too (${Math.abs(has(r, 'blue').x - 979).toFixed(0)} mm behind)`);
  for (let i = 0; i < 8; i++) look([all[1]]);
  check(!has(r, 'blue'), 'a ball rolling into a pocket goes');
  look([...at(300, 3000)]);
  check(!has(r, 'blue'), 'one stray sighting elsewhere is not enough');
  // A red passing close to another must not swap or duplicate it.
  const two = S.createTracker(); let n = 0, counts = [];
  for (let i = 0; i < 40; i++) { const q = two.update([{ colour: 'red', x: 900, y: 1000 }, { colour: 'red', x: 960, y: i < 8 ? 400 : 400 + 45 * (i - 8) }], always, n += 60); if (i > 6) counts.push(q.balls.length); }
  check(counts.every(c => c === 2), 'a red rolling past another leaves two reds');
}
{
  // The cue covers the place the white was struck from, so nothing there looks clear.
  const t = S.createTracker(), at = (colour, x, y) => ({ colour, x, y }), has = r => r.balls.find(b => b.colour === 'white');
  let now = 0, r;
  const see = (balls, dt = 60) => r = t.update(balls, () => false, now += dt);
  for (let i = 0; i < 6; i++) see([at('white', 900, 2800)]);
  see([at('white', 910, 2500)]); see([at('white', 920, 2200)]);
  check(has(r).y === 2200 && has(r).moving, 'a struck white is followed though the cue covers its old place');
  // Behind a hand, with something pale jumping about nearby, the white stays put.
  const u = S.createTracker(); now = 0;
  for (let i = 0; i < 6; i++) u.update([at('white', 900, 2800)], () => false, now += 60);
  for (const [x, y] of [[1000, 2900], [930, 2990], [1020, 2920]]) r = u.update([at('white', x, y)], () => false, now += 60);
  check(has(r).x === 900, 'something pale beside it is not taken for the white');
  // After a cut every red may lie elsewhere; with 15 in view none is hidden.
  const v = S.createTracker(), reds = d => Array.from({ length: 15 }, (_, i) => at('red', 200 + (i % 5) * 200 + d * (i % 3), 600 + Math.floor(i / 5) * 300 + d));
  now = 0;
  for (let i = 0; i < 6; i++) v.update(reds(0), () => false, now += 60);
  r = v.update(reds(120), () => false, now += 1500);
  check(r.balls.length === 15 && reds(120).every(b => r.balls.some(q => q.x === b.x && q.y === b.y)), 'after a cut all 15 reds take their new places');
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

// Quick looks, which only follow what changed, must agree with looking at everything.
{
  const pic = still('wuhanfinal-a'), { width, height } = pic, cam = S.calibrate(S.findTable(pic), width, height), memory = {};
  const first = S.detect(pic, cam, memory), blue = first.balls.find(b => b.colour === 'blue');
  let r = S.detect(pic, cam, memory);
  check(!r.full && r.changed === 0 && r.balls.length === first.balls.length, 'an unchanged picture needs no work');
  // Slide the blue 300 mm towards baulk, and paint cloth where it was.
  const [u, v] = cam.project(blue.x, blue.y, R), [u2, v2] = cam.project(blue.x, blue.y + 300, R), q = Math.ceil(cam.ballRadius(blue.x, blue.y) * 1.6), next = { width, height, data: pic.data.slice() };
  const at = (x, y) => 4 * (Math.round(y) * width + Math.round(x));
  for (let y = -q; y <= q; y++) for (let x = -q; x <= q; x++) for (let c = 0; c < 3; c++) {
    next.data[at(u2 + x, v2 + y) + c] = pic.data[at(u + x, v + y) + c];
    next.data[at(u + x, v + y) + c] = pic.data[at(u + x + 3 * q, v + y) + c];
  }
  const t = performance.now(); r = S.detect(next, cam, memory); const ms = performance.now() - t, all = S.detect(next, cam);
  const b1 = r.balls.find(b => b.colour === 'blue'), b2 = all.balls.find(b => b.colour === 'blue');
  check(!r.full && b1 && b2 && Math.hypot(b1.x - b2.x, b1.y - b2.y) < 5 && b1.y > blue.y + 200, `a moved ball is followed by a quick look (${ms.toFixed(0)} ms)`);
  check(r.balls.length === first.balls.length, 'and the other balls stay as they were');
  const dim = { width, height, data: pic.data.map((x, i) => i % 4 === 3 ? x : x * 0.8) };
  check(S.detect(dim, cam, memory).full, 'a change of lighting makes it look at everything again');
}
process.exitCode = failed ? 1 : 0;
