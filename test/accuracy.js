// Run with: node test/accuracy.js [folder to write .bmp frames to]
// Scores detection on rendered frames, where the true positions are known.
// Frames are slow to render, so cases are shared between worker threads.
require('../src/camera.js'); require('../src/detect.js'); require('../src/demo.js');
const fs = require('fs'), path = require('path'), assert = require('assert');
const os = require('os'), { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const S = globalThis.Snooker, D = globalThis.SnookerDemo, { W, L, R } = S.TABLE;
const outDir = isMainThread ? process.argv[2] : workerData.outDir;

// Geometry: a table point survives a trip through the image, with ball height handled.
if (isMainThread) {
  const cam = D.broadcastCamera(1920, 1080), fit = S.calibrate(D.noseCorners(cam), 1920, 1080);
  assert(fit.error < 0.01, `calibration error ${fit.error}`);
  for (const [x, y] of [[100, 100], [889, 1784], [1700, 3500]]) {
    const back = fit.unproject(...cam.project(x, y, R), R);
    assert(Math.hypot(back[0] - x, back[1] - y) < 0.1, `round trip off: ${back}`);
  }
}

function writeBmp(file, img) {
  const row = Math.ceil(img.width * 3 / 4) * 4, b = Buffer.alloc(54 + row * img.height);
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(img.width, 18); b.writeInt32LE(-img.height, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const i = 4 * (y * img.width + x), o = 54 + y * row + 3 * x;
    b[o] = img.data[i + 2]; b[o + 1] = img.data[i + 1]; b[o + 2] = img.data[i];
  }
  fs.writeFileSync(file, b);
}

const cases = [];
for (const [w, h] of [[1920, 1080], [1280, 720]]) {
  cases.push({ name: 'opening', w, h, balls: D.opening() });
  cases.push({ name: 'opening+player', w, h, balls: D.opening(), player: true });
  for (let s = 0; s < 4; s++) cases.push({
    name: `cushions${s + 1}`, w, h, balls: D.cushions(s * 3), camera: { side: (s - 1.5) * 80, up: 2500 + s * 500 }, cloth: s % 2 ? [24, 128, 66] : [30, 110, 40],
  });
  for (let s = 1; s <= 8; s++) cases.push({
    name: `scatter${s}`, w, h, balls: D.scatter(D.random(s), 15 - s), player: s % 3 === 0,
    camera: { side: (s - 4) * 60, up: 2700 + s * 180 }, cloth: s % 2 ? [24, 128, 66] : [30, 110, 40],
  });
}

// Frames are cached in the system temp folder, keyed by the code that draws them.
const drawCode = ['camera', 'demo'].map(f => fs.readFileSync(path.join(__dirname, `../src/${f}.js`))).join('');
function frame(cam, balls, opts, c) {
  const key = require('crypto').createHash('sha1').update(drawCode + JSON.stringify([c.w, c.h, c.camera, balls, opts])).digest('hex');
  const dir = path.join(os.tmpdir(), 'snookermap-frames'), file = path.join(dir, key);
  const size = c.w * c.h * 4;
  if (fs.existsSync(file) && fs.statSync(file).size === size) return { data: new Uint8ClampedArray(fs.readFileSync(file)), width: c.w, height: c.h };
  const img = D.render(cam, balls, opts);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, img.data);
  return img;
}

function runCase(c) {
  const cam = D.broadcastCamera(c.w, c.h, c.camera), rand = D.random(99);
  const img = frame(cam, c.balls, { player: c.player, cloth: c.cloth, seed: 5 }, c);
  const auto = S.findTable(img), truth = D.noseCorners(cam);
  const autoErr = auto ? Math.max(...auto.map((p, i) => Math.hypot(p[0] - truth[i][0], p[1] - truth[i][1]))) : NaN;
  // Corners as a person would place them: up to 1.5 px off in each direction.
  const clicked = truth.map(p => p.map(v => v + (rand() - 0.5) * 3));
  const fit = S.calibrate(clicked, c.w, c.h), t0 = Date.now(), res = S.detect(img, fit), ms = Date.now() - t0;
  // A ball behind the player cannot be found, so it does not count.
  if (c.player) {
    const clear = frame(cam, c.balls, { cloth: c.cloth, seed: 5 }, c);
    c.balls = c.balls.filter(b => {
      const [u, v] = cam.project(b.x, b.y, R).map(Math.floor), i = 4 * (v * c.w + u);
      return Math.abs(img.data[i] - clear.data[i]) + Math.abs(img.data[i + 1] - clear.data[i + 1]) + Math.abs(img.data[i + 2] - clear.data[i + 2]) < 12;
    });
  }
  const left = res.balls.slice(), errs = [], missed = [], wrong = [];
  const pairs = c.balls.flatMap(b => left.map(d => ({ b, d, e: Math.hypot(b.x - d.x, b.y - d.y) }))).filter(p => p.e < 40)
    .sort((a, b) => (a.b.colour !== a.d.colour) - (b.b.colour !== b.d.colour) || a.e - b.e);
  const usedB = new Set(), usedD = new Set();
  for (const p of pairs) {
    if (usedB.has(p.b) || usedD.has(p.d)) continue;
    usedB.add(p.b); usedD.add(p.d); errs.push(p.e);
    if (p.b.colour !== p.d.colour) wrong.push(`${p.b.colour}->${p.d.colour}`);
  }
  for (const b of c.balls) if (!usedB.has(b)) missed.push(`${b.colour}(${Math.round(b.x)},${Math.round(b.y)})`);
  const extra = left.filter(d => !usedD.has(d)).map(d => d.colour);
  errs.sort((a, b) => a - b);
  const line = `${c.w} ${c.name.padEnd(15)} balls ${c.balls.length} found ${errs.length} median ${errs[errs.length >> 1]?.toFixed(1)}mm max ${errs.at(-1)?.toFixed(1)}mm auto-corners ${autoErr.toFixed(1)}px baulk ${S.findBaulk(img, fit).end} ${ms}ms` +
    (missed.length ? ` MISSED ${missed}` : '') + (extra.length ? ` EXTRA ${extra}` : '') + (wrong.length ? ` WRONG ${wrong}` : '');
  if (outDir) writeBmp(path.join(outDir, `${c.name}-${c.w}.bmp`), img);
  return { line, truth: c.balls.length, found: errs.length, extra: extra.length, wrong: wrong.length, errs };
}

if (!isMainThread) {
  parentPort.on('message', i => parentPort.postMessage({ i, result: runCase(cases[i]) }));
} else {
  // Leave half the processor free for everything else.
  const count = Math.min(cases.length, 8, Math.max(1, os.cpus().length >> 1)), results = [];
  let next = 0, done = 0;
  for (let n = 0; n < count; n++) {
    const worker = new Worker(__filename, { workerData: { outDir } });
    const feed = () => next < cases.length ? worker.postMessage(next++) : worker.terminate();
    worker.on('error', e => { throw e; });
    worker.on('message', ({ i, result }) => {
      results[i] = result;
      if (++done === cases.length) report(results);
      feed();
    });
    feed();
  }
}

function report(results) {
  for (const r of results) console.log(r.line);
  const sum = k => results.reduce((n, r) => n + r[k], 0), err = results.flatMap(r => r.errs).sort((a, b) => a - b);
  const truth = sum('truth'), found = sum('found'), extra = sum('extra'), wrong = sum('wrong');
  console.log(`\nTOTAL ${found}/${truth} found, ${extra} extra, ${wrong} wrong colour, median ${err[err.length >> 1].toFixed(1)}mm, 95% under ${err[Math.floor(err.length * 0.95)].toFixed(1)}mm`);
  assert(found / truth > 0.95 && extra <= 0.03 * truth && wrong <= 0.02 * truth, 'accuracy regressed');
}
