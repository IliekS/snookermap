// Camera geometry: turns four clicked table corners into a full camera model.
//
// Table coordinates are in millimetres as seen from the camera:
//   x: left to right across the table (0..W)
//   y: away from the camera          (0..L)
//   z: up from the cloth
(function (root) {
  'use strict';

  const TABLE = {
    W: 1778,          // playing width, cushion nose to cushion nose
    L: 3569,          // playing length
    R: 26.25,         // ball radius
    NOSE: 36,         // approximate height of the cushion nose above the cloth
    CUSHION: 50,      // approximate width of the cloth-covered cushion top
    BAULK: 737,       // baulk line from the baulk cushion
    D: 292,           // radius of the D
    BLACK: 324,       // black spot from the top cushion
  };

  // Gaussian elimination with partial pivoting. Returns null if singular.
  function solve(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-14) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const k = M[r][c] / M[c][c];
        if (k) for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
      }
    }
    return M.map((row, i) => row[n] / row[i]);
  }

  // Homography (9 numbers, row major) taking 4 src points to 4 dst points.
  function homography(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = solve(A, b);
    return h && [...h, 1];
  }

  function applyH(h, x, y) {
    const w = h[6] * x + h[7] * y + h[8];
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  }

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const scale = (a, k) => a.map(v => v * k);
  const norm = a => Math.sqrt(dot(a, a));

  // Rodrigues: rotation vector to row-major 3x3.
  function rotation(r) {
    const t = norm(r);
    if (t < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const [x, y, z] = scale(r, 1 / t), c = Math.cos(t), s = Math.sin(t), k = 1 - c;
    return [
      c + x * x * k, x * y * k - z * s, x * z * k + y * s,
      y * x * k + z * s, c + y * y * k, y * z * k - x * s,
      z * x * k - y * s, z * y * k + x * s, c + z * z * k,
    ];
  }

  function multiply(a, b) {
    const o = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
      o.push(a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j]);
    return o;
  }

  function makeCamera(f, R, t, width, height) {
    const cx = width / 2, cy = height / 2;
    const depth = (x, y, z) => R[6] * x + R[7] * y + R[8] * z + t[2];
    return {
      f, R, t, width, height, depth,
      project(x, y, z) {
        const d = depth(x, y, z);
        return [
          cx + f * (R[0] * x + R[1] * y + R[2] * z + t[0]) / d,
          cy + f * (R[3] * x + R[4] * y + R[5] * z + t[1]) / d,
        ];
      },
      // Where the ray through a pixel meets the horizontal plane at height z.
      unproject(u, v, z) {
        const d = [(u - cx) / f, (v - cy) / f, 1];
        const dir = [0, 1, 2].map(i => R[i] * d[0] + R[3 + i] * d[1] + R[6 + i] * d[2]);
        const o = [0, 1, 2].map(i => -(R[i] * t[0] + R[3 + i] * t[1] + R[6 + i] * t[2]));
        const k = (z - o[2]) / dir[2];
        return [o[0] + k * dir[0], o[1] + k * dir[1]];
      },
      ballRadius(x, y) { return f * TABLE.R / depth(x, y, TABLE.R); },
    };
  }

  // corners: image points [farLeft, farRight, nearRight, nearLeft] of the
  // rectangle formed by the cushion noses. Assumes an uncropped video frame,
  // so the optical centre is the middle of the image.
  //
  // options.shift: where the four clicked points really are, in mm from the ideal
  //   corners (from calibrateFromSpots).
  // options.pins: extra known points { x, y, z, u, v }. The camera then follows the
  //   pins, and the corners only count for options.cornerWeight.
  function calibrate(corners, width, height, options = {}) {
    const { W, L, NOSE } = TABLE;
    const { shift, pins = [], cornerWeight = 1 } = options;
    const world = [[0, L], [W, L], [W, 0], [0, 0]].map(([x, y], i) => shift ? [x + shift[i][0], y + shift[i][1]] : [x, y]);
    const S = Math.max(width, height);
    const img = corners.map(([u, v]) => [(u - width / 2) / S, (v - height / 2) / S]);
    const h = homography(world.map(([x, y]) => [x / 1000, y / 1000]), img);
    if (!h) return null;

    // Two constraints on 1/f^2: the table axes are perpendicular and equally scaled.
    const a1 = h[0] * h[1] + h[3] * h[4], b1 = h[6] * h[7];
    const a2 = h[0] ** 2 + h[3] ** 2 - h[1] ** 2 - h[4] ** 2, b2 = h[6] ** 2 - h[7] ** 2;
    const w = -(a1 * b1 + a2 * b2) / (a1 * a1 + a2 * a2);
    let best = null;
    const starts = [w > 0.004 && w < 6 ? 1 / Math.sqrt(w) : 2, 1, 2, 4];
    for (const f0 of starts) {
      const fit = refine(f0);
      if (fit && (!best || fit.err < best.err)) best = fit;
      if (best && best.err * S < 0.5) break;
    }
    if (!best) return null;
    const cam = makeCamera(best.f * S, best.R, scale(best.t, 1000), width, height);
    // Root-mean-square distance between clicked and modelled corners, in pixels.
    cam.error = best.err * S;
    return cam;

    function refine(f0) {
      let c1 = [h[0] / f0, h[3] / f0, h[6]], c2 = [h[1] / f0, h[4] / f0, h[7]], c3 = [h[2] / f0, h[5] / f0, h[8]];
      const k = 1 / Math.sqrt(norm(c1) * norm(c2));
      c1 = scale(c1, k); c2 = scale(c2, k); c3 = scale(c3, k);
      if (c3[2] < 0) { c1 = scale(c1, -1); c2 = scale(c2, -1); c3 = scale(c3, -1); }
      const r1 = scale(c1, 1 / norm(c1));
      let r2 = c2.map((v, i) => v - dot(r1, c2) * r1[i]);
      r2 = scale(r2, 1 / norm(r2));
      const r3 = cross(r1, r2);
      const z = NOSE / 1000;
      const R0 = [r1[0], r2[0], r3[0], r1[1], r2[1], r3[1], r1[2], r2[2], r3[2]];
      const t0 = c3.map((v, i) => v - z * r3[i]);

      const unpack = p => ({
        f: f0 * Math.exp(p[0]),
        R: multiply(rotation([p[1], p[2], p[3]]), R0),
        t: [t0[0] + p[4], t0[1] + p[5], t0[2] + p[6]],
      });
      const residuals = p => {
        const { f, R, t } = unpack(p), out = [];
        const add = (x, y, z, [u, v], k) => {
          const d = R[6] * x + R[7] * y + R[8] * z + t[2];
          out.push(k * (f * (R[0] * x + R[1] * y + R[2] * z + t[0]) / d - u));
          out.push(k * (f * (R[3] * x + R[4] * y + R[5] * z + t[1]) / d - v));
        };
        world.forEach(([X, Y], i) => add(X / 1000, Y / 1000, z, img[i], cornerWeight));
        for (const p of pins) add(p.x / 1000, p.y / 1000, p.z / 1000, [(p.u - width / 2) / S, (p.v - height / 2) / S], p.weight || 1);
        return out;
      };
      const { p, e } = minimise(residuals, 7);
      const o = unpack(p);
      const ok = Number.isFinite(e) && world.every(([x, y]) =>
        o.R[6] * x / 1000 + o.R[7] * y / 1000 + o.t[2] > 0);
      return ok ? { ...o, err: Math.sqrt(e / 4) } : null;
    }
  }

  // Improves a camera using straight lines whose place on the table is known, such as
  // the cushions and the baulk line. Each entry: { from, to } in table mm (x, y, z),
  // { m, c, flat } the line seen in the picture (v = m*u + c when flat, else u = m*v + c)
  // and an optional weight.
  function fitLines(cam, lines) {
    const S = Math.max(cam.width, cam.height), t0 = scale(cam.t, 1 / 1000);
    const obs = lines.flatMap(({ from, to, m, c, flat, weight = 1 }) => [0, 0.5, 1].map(k => ({
      p: from.map((v, i) => (v + (to[i] - v) * k) / 1000), m, c, flat, w: weight / Math.hypot(1, m) / Math.sqrt(3) })));
    const unpack = p => ({ f: cam.f * Math.exp(p[0]), R: multiply(rotation([p[1], p[2], p[3]]), cam.R), t: [t0[0] + p[4], t0[1] + p[5], t0[2] + p[6]] });
    const residuals = p => {
      const { f, R, t } = unpack(p);
      return obs.map(({ p: [x, y, z], m, c, flat, w }) => {
        const d = R[6] * x + R[7] * y + R[8] * z + t[2];
        const u = cam.width / 2 + f * (R[0] * x + R[1] * y + R[2] * z + t[0]) / d, v = cam.height / 2 + f * (R[3] * x + R[4] * y + R[5] * z + t[1]) / d;
        return w * (flat ? v - m * u - c : u - m * v - c) / S;
      });
    };
    const { p, e } = minimise(residuals, 7);
    if (!Number.isFinite(e)) return null;
    const o = unpack(p), out = makeCamera(o.f, o.R, scale(o.t, 1000), cam.width, cam.height);
    out.error = Math.sqrt(e / lines.length) * S;
    return out;
  }

  // Levenberg-Marquardt from zero, with numeric derivatives.
  function minimise(residuals, n) {
    const sum = r => r.reduce((a, v) => a + v * v, 0);
    let p = new Array(n).fill(0), r = residuals(p), e = sum(r), lambda = 1e-3;
    for (let it = 0; it < 80 && lambda < 1e9; it++) {
      const J = p.map((_, j) => {
        const q = p.slice(); q[j] += 1e-6;
        return residuals(q).map((v, i) => (v - r[i]) / 1e-6);
      });
      const A = J.map((a, i) => J.map((c, j) =>
        a.reduce((s, v, k2) => s + v * c[k2], 0) * (i === j ? 1 + lambda : 1) + (i === j ? 1e-12 : 0)));
      const step = solve(A, J.map(a => -a.reduce((s, v, i) => s + v * r[i], 0)));
      if (!step) break;
      const q = p.map((v, i) => v + step[i]), rq = residuals(q), eq = sum(rq);
      if (eq < e) {
        const done = e - eq < 1e-16;
        p = q; r = rq; e = eq; lambda /= 5;
        if (done) break;
      } else lambda *= 5;
    }
    return { p, e };
  }

  // Where the colours sit at the start of a frame, in camera table coordinates.
  function spots(baulk) {
    const { W, L, BAULK, D, BLACK } = TABLE;
    const at = (x, y) => baulk === 'near' ? [x, y] : [W - x, L - y];
    return {
      yellow: at(W / 2 + D, BAULK), brown: at(W / 2, BAULK), green: at(W / 2 - D, BAULK),
      blue: at(W / 2, L / 2), pink: at(W / 2, L * 0.75), black: at(W / 2, L - BLACK),
    };
  }

  // Where the 15 reds sit in a standard rack: a tight triangle pointing at the pink,
  // as close to it as possible without touching.
  function rack(baulk) {
    const { W, L, R } = TABLE, GAP = 1.5, out = [];
    for (let row = 0; row < 5; row++) for (let i = 0; i <= row; i++) {
      const x = W / 2 + (i - row / 2) * 2 * R, y = L * 0.75 + 2 * R + GAP + row * R * Math.sqrt(3);
      out.push(baulk === 'near' ? [x, y] : [W - x, L - y]);
    }
    return out;
  }

  // Pairs detected reds with their places in the rack. Null unless it is still intact.
  function matchRack(cam, seen, baulk) {
    const { R } = TABLE, places = rack(baulk), pairs = [];
    const reds = seen.map(p => { const [x, y] = cam.unproject(p.u, p.v, R); return { ...p, x, y }; });
    reds.forEach((b, i) => places.forEach(([x, y], j) => { const d = Math.hypot(b.x - x, b.y - y); if (d < 0.8 * R) pairs.push({ i, j, d }); }));
    pairs.sort((a, b) => a.d - b.d);
    const usedI = new Set(), usedJ = new Set(), out = [];
    for (const { i, j } of pairs) {
      if (usedI.has(i) || usedJ.has(j)) continue;
      usedI.add(i); usedJ.add(j);
      out.push({ colour: 'red', x: places[j][0], y: places[j][1], z: R, u: reds[i].u, v: reds[i].v });
    }
    // A red elsewhere means the break has been played.
    return out.length >= 13 && reds.length - out.length <= 1 ? out : null;
  }

  // Corrects the camera from a picture taken at the start of a frame. The detected
  // cushion edges are a few centimetres off, differently in each broadcast; the
  // colours on their spots show by how much. Returns the corner shift to use for
  // every picture from the same broadcast, or { error }.
  // Colours that are not exactly on their spots are left out; at least five must be.
  // Before the break the racked reds are known positions too, and are used as well.
  function calibrateFromSpots(corners, cam, balls, baulk) {
    const { W, L, R, NOSE } = TABLE, SPOT = spots(baulk), NEAR = 120, TIGHT = 15, ROUNDS = 3;
    const pins = balls.filter(b => SPOT[b.colour]).map(b => {
      const [u, v] = cam.project(b.x, b.y, R), [x, y] = SPOT[b.colour];
      return { colour: b.colour, x, y, z: R, u, v, away: Math.hypot(b.x - x, b.y - y) };
    }).filter(p => p.away < NEAR);
    const missing = Object.keys(SPOT).filter(c => !pins.some(p => p.colour === c));
    const ideal = [[0, L], [W, L], [W, 0], [0, 0]];
    const shiftOf = fit => corners.map(([u, v], i) => { const [x, y] = fit.unproject(u, v, NOSE); return [x - ideal[i][0], y - ideal[i][1]]; });
    const attempt = (use, reds = []) => {
      // The corners steady the fit but start out wrong, so refit with them corrected.
      let fit = null;
      for (let round = 0; round < ROUNDS; round++) {
        fit = calibrate(corners, cam.width, cam.height, { pins: [...use, ...reds], cornerWeight: 0.2, shift: fit && shiftOf(fit) });
        if (!fit) return null;
      }
      const off = use.map(p => { const [x, y] = fit.unproject(p.u, p.v, R); return Math.hypot(x - p.x, y - p.y); });
      return { fit, use, worst: Math.max(...off), mean: off.reduce((a, v) => a + v, 0) / off.length };
    };
    let best = null;
    if (pins.length >= 5) {
      const all = attempt(pins);
      if (all && all.worst <= TIGHT) best = all;
      else if (pins.length === 6) {
        for (const p of pins) {
          const t = attempt(pins.filter(q => q !== p));
          if (t && t.worst <= TIGHT && (!best || t.worst < best.worst)) best = t;
        }
      }
    }
    if (!best) return { error: pins.length < 5 ? 'missing' : 'uneven', missing };
    // Each red in the pack is partly hidden by others, so it counts for less than a colour.
    const RED = 0.35, seen = balls.filter(b => b.colour === 'red').map(b => { const [u, v] = cam.project(b.x, b.y, R); return { u, v }; });
    const pack = matchRack(best.fit, seen, baulk);
    if (pack) {
      const all = attempt(best.use, pack.map(p => ({ ...p, weight: RED })));
      if (all && all.worst <= TIGHT) best = { ...all, reds: pack.length };
    }
    return { shift: shiftOf(best.fit), reds: best.reds || 0, mean: best.mean, worst: best.worst, used: best.use.map(p => p.colour), left: Object.keys(SPOT).filter(c => !best.use.some(p => p.colour === c)) };
  }

  // The main broadcast camera barely moves, so a calibrated picture shows where the
  // corners belong in later ones. When a player hides an edge of the table, some of the
  // corners found are wrong: replace them with the calibrated ones, moved by the small
  // drift seen at the corners that still agree. Null if nothing needs replacing, or if
  // this is another view.
  function repairCorners(corners, saved, width) {
    if (!saved || saved.width !== width) return null;
    const off = corners.map(([u, v], i) => [u - saved.corners[i][0], v - saved.corners[i][1]]);
    const good = off.filter(([u, v]) => Math.hypot(u, v) < width / 400);
    if (good.length < 2 || good.length === 4 || !off.some(([u, v]) => Math.hypot(u, v) > width / 200)) return null;
    const drift = [0, 1].map(k => good.reduce((a, o) => a + o[k], 0) / good.length);
    return saved.corners.map(([u, v]) => [u + drift[0], v + drift[1]]);
  }

  root.Snooker = Object.assign(root.Snooker || {}, { TABLE, homography, applyH, makeCamera, calibrate, calibrateFromSpots, fitLines, repairCorners, spots, rack, solve });
})(globalThis);
