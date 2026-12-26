// Finds the table and the balls using colour, known sizes and the rules of
// snooker (one of each colour, at most 15 reds). No trained model involved.
(function (root) {
  'use strict';
  const S = root.Snooker, { TABLE } = S;
  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
  // 0 below a, 1 above b, linear between (a > b gives a falling ramp).
  const ramp = (v, a, b) => clamp01((v - a) / (b - a));

  function hsv(r, g, b) {
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    if (!d) return [0, 0, max];
    let h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d;
    h *= 60;
    return [h < 0 ? h + 360 : h, d / max, max];
  }

  // Most common hue among saturated green/blue-green pixels.
  function clothHue(img, inside) {
    const hist = new Float64Array(360), { data, width, height } = img;
    const step = Math.max(1, Math.round(width / 480));
    for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
      if (inside && !inside(x, y)) continue;
      const i = 4 * (y * width + x), [h, s, v] = hsv(data[i], data[i + 1], data[i + 2]);
      if (s > 0.25 && v > 35 && h > 75 && h < 200) hist[h | 0]++;
    }
    let best = -1, hue = 140;
    for (let h = 75; h < 200; h++) {
      let sum = 0;
      for (let k = -6; k <= 6; k++) sum += hist[h + k];
      if (sum > best) { best = sum; hue = h; }
    }
    return best > 0 ? hue : null;
  }

  // Robust line through points [a, b] as b = m*a + c, keeping the largest consensus.
  function robustLine(pts, tol) {
    if (pts.length < 8) return null;
    let best = null;
    // Try lines through pairs taken evenly from the two halves of the edge.
    const half = pts.length >> 1, G = 20;
    for (let it = 0; it < G * G; it++) {
      const p = pts[Math.floor(half * (it % G) / G)], q = pts[half + Math.floor(half * Math.floor(it / G) / G)];
      if (Math.abs(p[0] - q[0]) < 8) continue;
      const m = (q[1] - p[1]) / (q[0] - p[0]), c = p[1] - m * p[0];
      let n = 0;
      for (const t of pts) if (Math.abs(t[1] - m * t[0] - c) < tol) n++;
      if (!best || n > best.n) best = { m, c, n };
    }
    if (!best) return null;
    let sa = 0, sb = 0, saa = 0, sab = 0, n = 0;
    for (const [a, b] of pts) if (Math.abs(b - best.m * a - best.c) < tol) { sa += a; sb += b; saa += a * a; sab += a * b; n++; }
    const den = n * saa - sa * sa;
    if (!den) return null;
    const m = (n * sab - sa * sb) / den;
    return { m, c: (sb - m * sa) / n, support: n / pts.length };
  }

  // Up to `most` different lines through points [a, b], as b = m*a + c. An edge that a
  // player partly covers may only be the second or third best supported line.
  function lineChoices(pts, tol, most) {
    const out = [], enough = Math.max(8, pts.length * 0.12);
    for (let left = pts; out.length < most && left.length >= enough;) {
      const n = left.length;
      let best = null;
      for (const part of [0.15, 0.3, 0.5, 0.8]) for (let k = 0; k < 60; k++) {
        const i = Math.floor((n - 1) * (1 - part) * k / 59), p = left[i], q = left[Math.min(n - 1, i + Math.floor(n * part))];
        if (Math.abs(p[0] - q[0]) < 8) continue;
        const m = (q[1] - p[1]) / (q[0] - p[0]), c = p[1] - m * p[0];
        let hits = 0;
        for (const t of left) if (Math.abs(t[1] - m * t[0] - c) < tol) hits++;
        if (!best || hits > best.hits) best = { m, c, hits };
      }
      if (!best || best.hits < enough) break;
      let use = left;
      for (let round = 0; round < 2; round++) {
        let sa = 0, sb = 0, saa = 0, sab = 0, k = 0;
        for (const [a, b] of left) if (Math.abs(b - best.m * a - best.c) < tol) { sa += a; sb += b; saa += a * a; sab += a * b; k++; }
        const den = k * saa - sa * sa;
        if (!den || k < 8) break;
        const m = (k * sab - sa * sb) / den;
        best = { m, c: (sb - m * sa) / k };
      }
      out.push(best);
      use = left.filter(([a, b]) => Math.abs(b - best.m * a - best.c) >= tol);
      if (use.length === left.length) break;
      left = use;
    }
    return out;
  }

  // The four cushion-nose corners, for an end-on camera view.
  function findTable(img) {
    const { data, width, height } = img, hue = clothHue(img);
    if (hue === null) return null;
    const step = Math.max(1, Math.round(width / 960));
    const w = Math.floor(width / step), h = Math.floor(height / step);
    const mask = new Uint8Array(w * h), bright = new Uint8Array(w * h), hist = new Float64Array(256);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = 4 * (y * step * width + x * step), [ph, s, v] = hsv(data[i], data[i + 1], data[i + 2]);
      if (Math.abs(ph - hue) < 20 && s > 0.25) { bright[y * w + x] = v; if (v > 20) hist[v | 0]++; }
    }
    // Dark pictures have dark cloth, so judge brightness by what this cloth is like.
    let half = hist.reduce((a, n) => a + n, 0) / 2, typical = 0;
    while (typical < 255 && (half -= hist[typical]) > 0) typical++;
    const dim = Math.min(30, 0.27 * typical);
    for (let i = 0; i < w * h; i++) mask[i] = bright[i] > dim ? 1 : 0;
    const isCloth = (u, v) => { const x = Math.floor(u / step), y = Math.floor(v / step); return x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : null; };
    // Largest connected region of cloth.
    const label = new Int32Array(w * h), stack = [];
    let bestId = 0, bestN = 0, id = 0;
    for (let i = 0; i < w * h; i++) {
      if (!mask[i] || label[i]) continue;
      let n = 0; id++; label[i] = id; stack.push(i);
      while (stack.length) {
        const p = stack.pop(), x = p % w; n++;
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w])
          if (q >= 0 && q < w * h && mask[q] && !label[q]) { label[q] = id; stack.push(q); }
      }
      if (n > bestN) { bestN = n; bestId = id; }
    }
    if (bestN < w * h * 0.05) return null;

    const left = [], right = [], top = [], bottom = [];
    for (let y = 0; y < h; y++) {
      let a = -1, b = -1;
      for (let x = 0; x < w; x++) if (label[y * w + x] === bestId) { if (a < 0) a = x; b = x; }
      if (a >= 0 && b - a > w * 0.1) { left.push([y, a]); right.push([y, b + 1]); }
    }
    for (let x = 0; x < w; x++) {
      let a = -1, b = -1;
      for (let y = 0; y < h; y++) if (label[y * w + x] === bestId) { if (a < 0) a = y; b = y; }
      if (a >= 0) { top.push([x, a]); bottom.push([x, b + 1]); }
    }
    // Side lines are x = m*y + c, end lines are y = m*x + c.
    const meet = (side, end) => {
      const y = (end.m * side.c + end.c) / (1 - end.m * side.m);
      return [(side.m * y + side.c) * step, y * step];
    };
    // How well an edge separates cloth from the rest. A player may cover cloth inside it,
    // but cloth outside it means it is not the edge.
    const support = (p, q, middle) => {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, off = 2.5 * step;
      let nx = -(q[1] - p[1]) / len, ny = (q[0] - p[0]) / len, sum = 0, n = 0;
      if ((middle[0] - p[0]) * nx + (middle[1] - p[1]) * ny < 0) { nx = -nx; ny = -ny; }
      for (let k = 2; k <= 48; k++) {
        const f = k / 50, u = p[0] + (q[0] - p[0]) * f, v = p[1] + (q[1] - p[1]) * f;
        const inside = isCloth(u + nx * off, v + ny * off), outside = isCloth(u - nx * off, v - ny * off);
        if (inside === null) { sum -= 0.5; n++; continue; }
        n++; sum += outside ? -2 : inside ? 1 : 0;
      }
      return sum / n;
    };
    // Of all combinations, the one that looks most like a table seen from the main camera.
    const [ls, rs, ts, bs] = [left, right, top, bottom].map(p => lineChoices(p, 2, 4)), tries = [];
    // From behind the table the side cushions mirror each other, so one that is mostly
    // hidden can be placed with the slope of the other and the little of it that shows.
    const mirrored = (pts, m) => {
      const at = new Map(), out = [];
      for (const [a, b] of pts) { const k = Math.round((b - m * a) / 2); at.set(k, (at.get(k) || 0) + 1); }
      const hits = k => (at.get(k - 1) || 0) + (at.get(k) || 0) + (at.get(k + 1) || 0);
      for (const k of [...at.keys()].sort((p, q) => hits(q) - hits(p))) {
        if (hits(k) < pts.length * 0.08 || out.length > 1) break;
        if (!out.every(o => Math.abs(o.k - k) > 3)) continue;
        // Where enough of it shows, follow what is there instead.
        let q = { m, c: 2 * k, k };
        for (const tol of [4, 2.5, 1.5]) {
          const on = pts.filter(([a, b]) => Math.abs(b - q.m * a - q.c) < tol), n = on.length;
          if (n < pts.length * 0.15 || on[n - 1][0] - on[0][0] < pts.length * 0.2) break;
          const ma = on.reduce((t, p) => t + p[0], 0) / n, mb = on.reduce((t, p) => t + p[1], 0) / n;
          const slope = on.reduce((t, p) => t + (p[0] - ma) * (p[1] - mb), 0) / on.reduce((t, p) => t + (p[0] - ma) ** 2, 0);
          if (Math.abs(slope - m) > 0.06) break;
          q = { m: slope, c: mb - slope * ma, k };
        }
        out.push(q);
      }
      return out;
    };
    const extraL = rs.slice(0, 2).flatMap(q => mirrored(left, -q.m)), extraR = ls.slice(0, 2).flatMap(q => mirrored(right, -q.m));
    ls.push(...extraL); rs.push(...extraR);
    for (const l of ls) for (const r of rs) for (const t of ts) for (const b of bs) {
      const q = [meet(l, t), meet(r, t), meet(r, b), meet(l, b)];
      if (!q.every(p => Number.isFinite(p[0] + p[1])) || q[1][0] - q[0][0] < width * 0.1 || q[2][0] - q[3][0] < width * 0.1 || q[3][1] - q[0][1] < height * 0.1) continue;
      const mid = [0, 1].map(k => (q[0][k] + q[1][k] + q[2][k] + q[3][k]) / 4);
      const edges = q.map((p, i) => support(p, q[(i + 1) % 4], mid));
      // The side cushions lean inwards about equally.
      tries.push({ q, score: edges.reduce((a, v) => a + v, 0) - 8 * Math.max(0, Math.abs(l.m + r.m) - 0.06) - 8 * Math.max(0, Math.abs(t.m) - 0.02) });
    }
    if (!tries.length) return null;
    tries.sort((a, b) => b.score - a.score);
    for (const t of tries.slice(0, 8)) { const cam = S.calibrate(t.q, width, height); t.score -= cam ? Math.min(2, 60 * cam.error / width) : 2; }
    const outer = tries.slice(0, 8).sort((a, b) => b.score - a.score)[0].q;
    // The cloth also covers the cushion tops, so step in to the noses.
    const { W, L } = TABLE, SIDE = 62, FAR = 75, NEAR = 59;   // cushion widths as they appear, measured on real footage
    const H = S.homography([[-SIDE, L + FAR], [W + SIDE, L + FAR], [W + SIDE, -NEAR], [-SIDE, -NEAR]], outer);
    if (!H) return null;
    const corners = [[0, L], [W, L], [W, 0], [0, 0]].map(([x, y]) => S.applyH(H, x, y));
    const sane = corners.every(([x, y]) => x > -width * 0.2 && x < width * 1.2 && y > -height * 0.2 && y < height * 1.2)
      && corners[1][0] - corners[0][0] > width * 0.1 && corners[3][1] - corners[0][1] > height * 0.1;
    return sane ? useBaulkLine(img, snapToNoses(img, corners, isCloth), isCloth) : null;
  }

  // Brightness at a point of the picture, between pixels.
  function lumaOf({ data, width, height }) {
    const at = (a, b) => { const k = 4 * (b * width + a); return 0.3 * data[k] + 0.6 * data[k + 1] + 0.1 * data[k + 2]; };
    return (u, v) => {
      const X = Math.min(width - 2, Math.max(0, u - 0.5)), Y = Math.min(height - 2, Math.max(0, v - 0.5));
      const i = Math.floor(X), j = Math.floor(Y), fx = X - i, fy = Y - j;
      return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy;
    };
  }

  // Lines across the table that could be the baulk line (a thin bright line) or a cushion
  // nose (where the picture turns brighter going outwards, with cloth on both sides).
  // Looks up to `reach` pixels either side of base(t), t = 0..1 from left to right.
  function crossLines(luma, isCloth, base, reach, k, kind) {
    const N = 60, at = [], rows = [], out = [];
    for (let n = 0; n < N; n++) at.push(base(0.08 + 0.84 * n / (N - 1)));
    const side = 2.2 * k, up = kind === 'far' ? -1 : 1;
    const strength = kind === 'baulk'
      ? (u, v) => luma(u, v) - Math.max(luma(u, v - side), luma(u, v + side))
      : (u, v) => luma(u, v + up * 0.8 * k) - luma(u, v - up * 0.8 * k);
    for (let d = -reach; d <= reach; d += 0.5 * k) {
      const g = [];
      for (const [u, v] of at) if (isCloth(u, v + d - 2.5 * k) && isCloth(u, v + d + 2.5 * k)) g.push(strength(u, v + d));
      g.sort((a, b) => a - b);
      rows.push({ d, g: g.length < N * 0.2 ? 0 : g[g.length >> 1] * Math.min(1, g.length / N * 2) });
    }
    const peaks = rows.filter((r, i) => r.g > 1.2 && r.g >= (rows[i - 1]?.g ?? 0) && r.g > (rows[i + 1]?.g ?? 0)).sort((a, b) => b.g - a.g);
    for (const p of peaks.slice(0, 6)) {
      const pts = [];
      for (const [u, v] of at) {
        let best = 0, top = 0;
        for (let d = -3 * k; d <= 3 * k; d += 0.25 * k) { const g = strength(u, v + p.d + d); if (g > best) { best = g; top = d; } }
        if (best < 1) continue;
        let a = 0, b = 0;                                          // middle of the line or step
        for (let d = top - 1.5 * k; d <= top + 1.5 * k; d += 0.25 * k) { const g = Math.max(0, strength(u, v + p.d + d)); a += g * d; b += g; }
        const y = v + p.d + a / b;
        if (isCloth(u, y - 2.5 * k) && isCloth(u, y + 2.5 * k)) pts.push([u, y]);
      }
      const line = robustLine(pts, 0.7 * k);
      if (line && line.support * pts.length >= N * 0.15 && Math.abs(line.m) < 0.05 && !out.some(o => Math.abs(o.m * at[30][0] + o.c - line.m * at[30][0] - line.c) < 1.5 * k)) out.push({ ...line, g: p.g * Math.min(1, line.support * pts.length / N * 2) });
      if (out.length > 3) break;
    }
    return out;
  }

  // The baulk line, the side cushions and the cushion at the bottom of the picture are
  // the clearest lines on the table. Together they fix the camera, and so the place of
  // the far cushion, which is small and often shaded or hidden. An end cushion is only
  // used if it lies where the other lines say it should; otherwise it is worked out.
  function useBaulkLine(img, corners, isCloth) {
    const { W, L, NOSE, BAULK } = TABLE, luma = lumaOf(img), cam = S.calibrate(corners, img.width, img.height), k = img.width / 1157;
    if (!cam) return corners;
    const [fl, fr, nr, nl] = corners;
    const through = (p, q) => { const m = (q[0] - p[0]) / (q[1] - p[1]); return { m, c: p[0] - m * p[1], flat: false }; };
    const left = { from: [0, 0, NOSE], to: [0, L, NOSE], ...through(nl, fl) }, right = { from: [W, 0, NOSE], to: [W, L, NOSE], ...through(nr, fr) };
    const cross = (y, z) => ({ from: [0, y, z], to: [W, y, z], flat: true });
    const baulks = [L - BAULK, BAULK].flatMap(y => crossLines(luma, isCloth, t => cam.project(t * W, y, 0), Math.abs(cam.project(W / 2, y + 420, 0)[1] - cam.project(W / 2, y, 0)[1]), k, 'baulk').map(l => ({ ...cross(y, 0), ...l })));
    if (!baulks.length) return corners;
    const ends = [['far', L], ['near', 0]].map(([kind, y]) => [...crossLines(luma, isCloth, t => cam.project(t * W, y, NOSE), 45 * k, k, kind).map(l => ({ ...cross(y, NOSE), ...l })), null]);
    const clearest = ends.map(list => Math.max(8, ...list.map(l => l ? l.g : 0))), bold = Math.max(...baulks.map(b => b.g));
    let best = null;
    for (const b of baulks) for (const f of ends[0]) for (const n of ends[1]) {
      if (!f && !n) continue;
      const lines = [left, right, b, f, n].filter(Boolean), fit = S.fitLines(cam, lines);
      if (!fit) continue;
      const cost = fit.error / k + (f ? 0.3 * (1 - f.g / clearest[0]) : 0.8) + (n ? 0.6 * (1 - n.g / clearest[1]) : 0.8) + 0.5 * (1 - b.g / bold);
      if (!best || cost < best.cost) best = { cost, fit };
    }
    return best && best.fit.error < 3 * k ? [[0, L], [W, L], [W, 0], [0, 0]].map(([x, y]) => best.fit.project(x, y, NOSE)) : corners;
  }

  // Moves each side of the outline onto the cushion nose. Going outwards, the nose is
  // where the picture turns brighter: dark cushion face or plain cloth, then lit top.
  function snapToNoses(img, corners, isCloth) {
    const { width, height } = img, { W, L, NOSE } = TABLE, luma = lumaOf(img);
    for (let round = 0; round < 2; round++) {
      const cam = S.calibrate(corners, width, height);
      if (!cam) return corners;
      const sides = [
        { at: (t, o) => [t * W, L + o], flat: true }, { at: (t, o) => [W + o, t * L], flat: false },
        { at: (t, o) => [t * W, -o], flat: true }, { at: (t, o) => [-o, t * L], flat: false },
      ].map(({ at, flat }) => {
        const pts = [], base = [];
        for (let n = 0; n < 90; n++) {
          const t = 0.08 + 0.84 * n / 89;
          const p = cam.project(...at(t, 0), NOSE), q = cam.project(...at(t, 30), NOSE);
          base.push(flat ? [p[0], p[1]] : [p[1], p[0]]);
          if (!flat && Math.abs(t - 0.5) < 0.06) continue;             // middle pocket
          const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, dx = (q[0] - p[0]) / len, dy = (q[1] - p[1]) / len;
          const reach = Math.max(4 * width / 1157, len * 1.5), prof = [];
          for (let d = -reach; d <= reach; d += 0.25) prof.push(luma(p[0] + dx * (d + 0.6), p[1] + dy * (d + 0.6)) - luma(p[0] + dx * (d - 0.6), p[1] + dy * (d - 0.6)));
          let k = 0;
          prof.forEach((g, i) => { if (g > prof[k]) k = i; });
          if (prof[k] < 5) continue;
          // Middle of the step, not just its steepest sample.
          let a = 0, b = 0;
          for (let i = Math.max(0, k - 5); i <= Math.min(prof.length - 1, k + 5); i++) { const g = Math.max(0, prof[i]); a += g * i; b += g; }
          const d = -reach + 0.25 * a / b, u = p[0] + dx * d, v = p[1] + dy * d;
          // The cushion top is cloth; the wood, the crowd or a player is not.
          const on = Math.max(1, len * 0.5);
          if (!isCloth(u + dx * on, v + dy * on)) continue;
          pts.push(flat ? [u, v] : [v, u]);
        }
        const old = robustLine(base, 1), line = pts.length >= 20 && robustLine(pts, 1);
        // Keep the old line unless most of the edge agrees on the new one.
        const agree = line ? pts.filter(([x, y]) => Math.abs(line.m * x + line.c - y) < 1).length : 0;
        return agree >= 20 && agree > pts.length * 0.5 ? line : old;
      });
      if (sides.some(l => !l)) return corners;
      const [far, right, near, left] = sides;
      const meet = (side, end) => { const y = (end.m * side.c + end.c) / (1 - end.m * side.m); return [side.m * y + side.c, y]; };
      corners = [meet(left, far), meet(right, far), meet(right, near), meet(left, near)];
    }
    return corners;
  }

  // Smooth model of the empty cloth colour, so uneven lighting is not mistaken for balls.
  // Returns { hue, coef }: coef[c] holds six weights for 1, x, y, xx, xy, yy.
  const GRID = 60 * 110;
  function fitCloth(img, cam) {
    const { data, width, height } = img, { W, L } = TABLE;
    const px = new Float64Array(GRID), py = new Float64Array(GRID), pr = new Float64Array(GRID), pg = new Float64Array(GRID), pb = new Float64Array(GRID), ph = new Float64Array(GRID), res = new Float64Array(GRID);
    const hist = new Float64Array(400);
    let n = 0;
    for (let j = 0; j < 110; j++) for (let i = 0; i < 60; i++) {
      const x = W * (i + 0.5) / 60, y = L * (j + 0.5) / 110, at = cam.project(x, y, 0), u = Math.round(at[0]), v = Math.round(at[1]);
      if (u < 0 || v < 0 || u >= width || v >= height) continue;
      const k = 4 * (v * width + u), q = hsv(data[k], data[k + 1], data[k + 2]);
      px[n] = x / W - 0.5; py[n] = y / L - 0.5; pr[n] = data[k]; pg[n] = data[k + 1]; pb[n] = data[k + 2]; ph[n] = q[0]; n++;
      if (q[1] > 0.2 && q[0] > 70 && q[0] < 205) hist[q[0] | 0]++;
    }
    let hue = 140, top = 0;
    for (let h = 70; h < 205; h++) { let sum = 0; for (let k = -5; k <= 5; k++) sum += hist[h + k]; if (sum > top) { top = sum; hue = h; } }
    if (top < n * 0.15) return null;
    const use = new Uint8Array(n);
    let used = 0, coef = null;
    for (let i = 0; i < n; i++) if (Math.abs(ph[i] - hue) < 14) { use[i] = 1; used++; }
    for (let it = 0; it < 6; it++) {
      if (used < 60) return coef && { hue, coef };
      // Sums of x^a y^b are all the normal equations need.
      const m = new Float64Array(15), t = [new Float64Array(6), new Float64Array(6), new Float64Array(6)];
      for (let i = 0; i < n; i++) {
        if (!use[i]) continue;
        const x = px[i], y = py[i], xx = x * x, xy = x * y, yy = y * y;
        m[0]++; m[1] += x; m[2] += y; m[3] += xx; m[4] += xy; m[5] += yy; m[6] += xx * x; m[7] += xx * y; m[8] += x * yy; m[9] += yy * y;
        m[10] += xx * xx; m[11] += xx * xy; m[12] += xx * yy; m[13] += xy * yy; m[14] += yy * yy;
        for (let c = 0; c < 3; c++) {
          const q = c === 0 ? pr[i] : c === 1 ? pg[i] : pb[i], o = t[c];
          o[0] += q; o[1] += x * q; o[2] += y * q; o[3] += xx * q; o[4] += xy * q; o[5] += yy * q;
        }
      }
      const A = [[0, 1, 2, 3, 4, 5], [1, 3, 4, 6, 7, 8], [2, 4, 5, 7, 8, 9], [3, 6, 7, 10, 11, 12], [4, 7, 8, 11, 12, 13], [5, 8, 9, 12, 13, 14]].map(r => r.map(k => m[k]));
      const next = t.map(b => S.solve(A, [...b]));
      if (next.some(c => !c)) return null;
      coef = next;
      const near = [];
      for (let i = 0; i < n; i++) {
        if (Math.abs(ph[i] - hue) >= 25) { res[i] = Infinity; continue; }
        const x = px[i], y = py[i];
        let sum = 0;
        for (let c = 0; c < 3; c++) {
          const k = coef[c], d = (c === 0 ? pr[i] : c === 1 ? pg[i] : pb[i]) - (k[0] + k[1] * x + k[2] * y + k[3] * x * x + k[4] * x * y + k[5] * y * y);
          sum += d * d;
        }
        near.push(res[i] = Math.sqrt(sum));
      }
      const sorted = Float64Array.from(near).sort(), cut = Math.max(6, 2.5 * sorted[sorted.length >> 1]);
      used = 0;
      for (let i = 0; i < n; i++) used += use[i] = res[i] < cut ? 1 : 0;
    }
    return { hue, coef };
  }

  // How well a pixel fits each ball colour, 0..1. v is brightness relative to the
  // cloth, shift is how much bluer than the cloth it is, and red is the typical hue
  // of the reds in this picture (it varies a lot between broadcasts). These limits
  // come from measuring real footage: see test/real.js.
  const COLOURS = ['white', 'yellow', 'green', 'brown', 'blue', 'pink', 'black'];
  const turn = h => h > 180 ? h - 360 : h;                       // hue as -180..180
  const band = (h, a, b, soft) => ramp(h, a - soft, a) * ramp(h, b + soft, b);
  const FIT = {
    white: (h, s, v) => ramp(v, 0.8, 1.1) * Math.max(ramp(s, 0.22, 0.14), band(h, 48, 100, 8) * ramp(s, 0.58, 0.48)),
    yellow: (h, s, v) => band(h, 38, 58, 5) * ramp(s, 0.45, 0.55) * ramp(v, 0.9, 1.3),
    green: (h, s, v, shift) => band(h, 120, 184, 8) * ramp(shift, 4, 11) * ramp(s, 0.3, 0.45) * ramp(v, 0.22, 0.35) * ramp(v, 1.4, 1.15),
    brown: (h, s, v, shift, red) => band(h, Math.max(16, red + 15), 56, 5) * ramp(s, 0.45, 0.58) * ramp(v, 0.25, 0.4) * ramp(v, 1.6, 1.3),
    blue: (h, s, v) => band(h, 194, 240, 8) * ramp(s, 0.4, 0.55) * ramp(v, 0.3, 0.45),
    pink: (h, s, v) => band(h, -28, 26, 8) * ramp(s, 0.16, 0.22) * ramp(s, 0.76, 0.68) * ramp(v, 0.95, 1.25),
    black: (h, s, v) => ramp(v, 0.42, 0.32),
    red: (h, s, v, shift, red) => band(h, red - 22, red + 15, 8) * ramp(s, 0.55, 0.66) * ramp(v, 0.3, 0.42),
  };
  // Pale balls are dark underneath, but some part of them must be bright.
  const EVEN = 0.07;         // brightness varies less than this over a ball-sized patch of cloth
  const FAINT = 0.75;        // how much a cloth-coloured ball must look like the others
  const PALE = new Set(['white', 'yellow', 'pink']);
  // The underside of a ball is in shadow and reflects the cloth, so its colour is
  // only judged above this line (in ball radii below the centre).
  const LIT = 0.25;

  // Points filling a unit disc, and a ring just outside it.
  const DISC = [], RING = [], FAR = [];
  for (let j = -5; j <= 5; j++) for (let i = -5; i <= 5; i++) if (i * i + j * j <= 24) DISC.push([i / 5.4, j / 5.4]);
  for (let a = 0; a < 24; a++) {
    const x = Math.cos(a * Math.PI / 12), y = Math.sin(a * Math.PI / 12);
    for (const r of [1.25, 1.45]) RING.push([r * x, r * y]);
    for (const r of [1.8, 2.1]) if (r * y < 0.4) FAR.push([r * x, r * y]);   // beyond the blurred edge
  }

  const DN = DISC.length, DX = Float64Array.from(DISC, p => p[0]), DY = Float64Array.from(DISC, p => p[1]);

  // What only depends on the camera: kept, because a match is filmed by one fixed camera.
  const views = new WeakMap();
  function viewOf(cam, width, height) {
    let g = views.get(cam);
    if (g) return g;
    const { W, L, R, NOSE } = TABLE;
    // Work only on the part of the image that can contain balls.
    const outline = [[0, 0], [W, 0], [W, L], [0, L]].flatMap(([x, y]) => [cam.project(x, y, 0), cam.project(x, y, 2 * R)]);
    const pad = 12;
    const x0 = Math.max(0, Math.floor(Math.min(...outline.map(p => p[0])) - pad)), x1 = Math.min(width, Math.ceil(Math.max(...outline.map(p => p[0])) + pad));
    const y0 = Math.max(0, Math.floor(Math.min(...outline.map(p => p[1])) - pad)), y1 = Math.min(height, Math.ceil(Math.max(...outline.map(p => p[1])) + pad));
    const w = x1 - x0, h = y1 - y0;
    g = { x0, y0, w, h };
    if (w >= 40 && h >= 40) {
      const n = w * h, lip = g.lip = new Uint8Array(n), bx = g.bx = new Float64Array(n), by = g.by = new Float64Array(n);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, [tx, ty] = cam.unproject(x + x0 + 0.5, y + y0 + 0.5, 0);
        // The near cushion stands in front of balls that touch it and hides their lower part.
        lip[i] = cam.unproject(x + x0 + 0.5, y + y0 + 0.5, NOSE)[1] < 4 ? 1 : 0;
        bx[i] = Math.min(0.55, Math.max(-0.55, tx / W - 0.5)); by[i] = Math.min(0.55, Math.max(-0.55, ty / L - 0.5));
      }
      // Working space, used again for every picture.
      g.fit = {};
      for (const c of [...COLOURS, 'red']) g.fit[c] = new Float32Array(n);
      for (const k of ['glare', 'solid', 'dark', 'bright', 'raw', 'core', 'red', 'seen', 'cover']) g[k] = new Uint8Array(n);
      for (const k of ['under', 'luma', 'shine', 'owner']) g[k] = new Float32Array(n);
      g.bulk = new Int32Array(n); g.darkBulk = new Int32Array(n); g.queue = new Int32Array(n);
    }
    views.set(cam, g);
    return g;
  }

  // What has changed since the last look: a mask of small blocks, or null if so much
  // has that everything should be looked at again.
  const BLOCK = 4, NOISE = 7;     // video compression alone changes a block by less than NOISE
  function changes(img, view, memory) {
    const { x0, y0, w, h } = view, { data, width } = img, old = memory.pixels, bw = Math.ceil(w / BLOCK), bh = Math.ceil(h / BLOCK), dirty = new Uint8Array(bw * bh);
    let count = 0, tint = 0;
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      let sum = 0, n = 0, signed = 0;
      for (let y = by * BLOCK, ye = Math.min(h, y + BLOCK); y < ye; y++) for (let x = bx * BLOCK, xe = Math.min(w, x + BLOCK); x < xe; x++) {
        const k = 4 * ((y + y0) * width + x + x0), o = 4 * (y * w + x);
        sum += Math.abs(data[k] - old[o]) + Math.abs(data[k + 1] - old[o + 1]) + Math.abs(data[k + 2] - old[o + 2]); n += 3;
        signed += data[k + 1] - old[o + 1];
      }
      if (sum > NOISE * n) { dirty[by * bw + bx] = 1; count++; }
      tint += Math.max(-20, Math.min(20, 3 * signed / n));
    }
    // The lighting as a whole changed (a fade, say), so the cloth colour must be learned again.
    if (Math.abs(tint) > 2.5 * bw * bh) return null;
    return count > 0.35 * bw * bh ? null : { dirty, bw, bh, count };
  }
  function widen({ dirty, bw, bh }, by) {
    const out = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      if (!dirty[y * bw + x]) continue;
      for (let v = Math.max(0, y - by); v <= Math.min(bh - 1, y + by); v++) for (let u = Math.max(0, x - by); u <= Math.min(bw - 1, x + by); u++) out[v * bw + u] = 1;
    }
    return out;
  }

  // memory: an object kept between looks at one video. With it, only the parts of the
  // picture that changed are looked at; set memory.pixels to null to look at everything.
  function detect(img, cam, memory) {
    const { data, width, height } = img, { W, L, R } = TABLE;
    const seenBefore = memory && memory.pixels && memory.view === viewOf(cam, width, height) ? changes(img, memory.view, memory) : null;
    if (seenBefore && !seenBefore.count) return { ...memory.result, full: false, changed: 0 };
    const quick = !!seenBefore;
    const cloth = quick ? memory.cloth : fitCloth(img, cam);
    if (!cloth) return { balls: [], error: 'Could not find green cloth inside the corners.' };

    const view = viewOf(cam, width, height), { x0, y0, w, h } = view;
    if (w < 40 || h < 40) return { balls: [], error: 'The table is too small in this image.' };

    // Typical red in this picture.
    const redHues = [];
    if (!quick) for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const k = 4 * ((y + y0) * width + x + x0), r = data[k];
      if (r < 70 || r < data[k + 1] || r < data[k + 2]) continue;
      const [ph, s] = hsv(r, data[k + 1], data[k + 2]), t = turn(ph);
      if (s < 0.72 || t < -25 || t > 24) continue;
      const [tx, ty] = cam.unproject(x + x0 + 0.5, y + y0 + 0.5, 0);
      if (tx > 0 && tx < W && ty > 0 && ty < L) redHues.push(t);
    }
    redHues.sort((a, b) => a - b);
    const redHue = quick ? memory.redHue : redHues.length > 40 ? redHues[redHues.length >> 1] : 5;

    const { fit, lip, glare, solid, under, dark, bright, luma, shine } = view, plain = quick ? memory.plain : new Uint8Array(w * h);
    const maps8 = [...COLOURS, 'red'].map(c => fit[c]);
    if (!quick) for (const a of [...maps8, glare, solid, bright]) a.fill(0);
    // redo: pixels to read again. fresh: places where a ball may have appeared.
    const bw = Math.ceil(w / BLOCK), size0 = cam.ballRadius(W / 2, 0);
    const redo = quick && widen(seenBefore, 2), fresh = quick && widen(seenBefore, Math.ceil(size0 / BLOCK) + 1);
    const isFresh = (x, y) => !quick || fresh[((y / BLOCK) | 0) * bw + ((x / BLOCK) | 0)];
    const glints = [];
    const { bx, by } = view, [cr, cg, cb] = cloth.coef;
    const [r0, r1, r2, r3, r4, r5] = cr, [g0, g1, g2, g3, g4, g5] = cg, [b0, b1, b2, b3, b4, b5] = cb;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (quick) {
        if (!redo[(y >> 2) * bw + (x >> 2)]) { x |= 3; continue; }
        plain[i] = glare[i] = solid[i] = bright[i] = 0;
        for (let c = 0; c < 8; c++) maps8[c][i] = 0;
      }
      const k = 4 * ((y + y0) * width + x + x0);
      const r = data[k], g = data[k + 1], b = data[k + 2], p = bx[i], q = by[i], pp = p * p, pq = p * q, qq = q * q;
      const cr = r0 + r1 * p + r2 * q + r3 * pp + r4 * pq + r5 * qq, cg = g0 + g1 * p + g2 * q + g3 * pp + g4 * pq + g5 * qq, cb = b0 + b1 * p + b2 * q + b3 * pp + b4 * pq + b5 * qq;
      const ref = Math.max(20, cr, cg, cb), max = Math.max(r, g, b), v = max / ref;
      luma[i] = (0.3 * r + 0.59 * g + 0.11 * b) / ref;
      // Cloth and coloured balls all have one weak channel; a reflection has none.
      shine[i] = Math.min(1.6, Math.min(r, g, b) / ref);
      // Colour difference from cloth after matching brightness, so shadows score near zero.
      const sum = Math.max(1, r + g + b), bs = Math.max(1, cr + cg + cb), dr = r / sum - cr / bs, dg = g / sum - cg / bs, db = b / sum - cb / bs;
      const diff = Math.sqrt(dr * dr + dg * dg + db * db) * 2 * ramp(max, 15, 40);
      // What may appear on a shaded underside: anything but normally lit cloth.
      under[i] = Math.max(ramp(v, 0.8, 0.55), ramp(diff, 0.06, 0.16)) * 0.9;
      dark[i] = v < 0.42 ? 1 : 0;
      if (diff < 0.04 && v > 0.42) { plain[i] = 1; continue; }
      const [ph, s] = hsv(r, g, b);
      solid[i] = diff >= 0.15 || v < 0.2 ? 1 : 0; bright[i] = v > 0.9 ? 1 : 0;
      if (s < 0.6 && v > 1 && shine[i] > 0.55) { glare[i] = 1; glints.push(i); }
      const hue = turn(ph), shift = ph - hsv(cr, cg, cb)[0];
      fit.white[i] = FIT.white(hue, s, v); fit.yellow[i] = FIT.yellow(hue, s, v); fit.green[i] = FIT.green(ph, s, v, shift); fit.brown[i] = FIT.brown(hue, s, v, shift, redHue);
      fit.blue[i] = FIT.blue(ph, s, v); fit.pink[i] = FIT.pink(hue, s, v); fit.black[i] = FIT.black(hue, s, v); fit.red[i] = FIT.red(hue, s, v, shift, redHue);
    }

    // Reflections of the lights are white on every ball; count them as the ball's
    // own colour when that colour surrounds them.
    const mid = cam.ballRadius(W / 2, L / 2), reach = Math.max(2, Math.round(mid * 0.55));
    const around = [];
    for (let a = 0; a < 12; a++) around.push(Math.round(reach * Math.cos(a * Math.PI / 6)) + w * Math.round(reach * Math.sin(a * Math.PI / 6)));
    for (const c in fit) {
      if (c === 'white') continue;
      const m = fit[c], add = [];
      for (const i of glints) {
        const x = i % w, y = (i / w) | 0;
        if (m[i] > 0.5 || x < reach || y < reach || x >= w - reach || y >= h - reach) continue;
        let n = 0;
        for (const d of around) if (m[i + d] > 0.5) n++;
        if (n >= 6) add.push(i);
      }
      for (const i of add) m[i] = 1;
    }

    // Size of the connected non-cloth, non-red object each pixel belongs to, so a
    // ball-sized patch of a sleeve, arm or glove can be told from a ball. Edges are
    // shaved off first so that lines and cues do not join separate things together.
    const measure = (member, size) => {
      const { raw, core, queue } = view, shave = Math.max(1, Math.round(mid * 0.3)), n = w * h;
      size.fill(0); core.fill(0);
      for (let i = 0; i < n; i++) raw[i] = !lip[i] && member(i) ? 1 : 0;   // or the rail joins balls on the cushion
      for (let y = shave; y < h - shave; y++) for (let x = shave, i = y * w + x; x < w - shave; x++, i++)
        if (raw[i] && raw[i - shave] && raw[i + shave] && raw[i - shave * w] && raw[i + shave * w]) core[i] = 1;
      for (let i = 0; i < n; i++) {
        if (!core[i] || size[i]) continue;
        let end = 1;
        queue[0] = i; size[i] = -1;
        for (let k = 0; k < end; k++) {
          const p = queue[k], x = p % w;
          if (x > 0 && core[p - 1] && !size[p - 1]) { size[p - 1] = -1; queue[end++] = p - 1; }
          if (x < w - 1 && core[p + 1] && !size[p + 1]) { size[p + 1] = -1; queue[end++] = p + 1; }
          if (p >= w && core[p - w] && !size[p - w]) { size[p - w] = -1; queue[end++] = p - w; }
          if (p + w < n && core[p + w] && !size[p + w]) { size[p + w] = -1; queue[end++] = p + w; }
        }
        for (let k = 0; k < end; k++) size[queue[k]] = end;
      }
      return size;
    };
    let bulkMap = null, darkMap = null;      // only worked out when something looks like a ball
    const bulk = () => bulkMap || (bulkMap = measure(i => solid[i] && !dark[i] && fit.red[i] < 0.5, view.bulk));
    const darkBulk = () => darkMap || (darkMap = measure(i => dark[i], view.darkBulk));

    const balls = [];
    // Pixels hidden by accepted balls: stores the owner's distance up the table.
    const owner = view.owner.fill(Infinity);
    const claim = b => {
      const r = b.r * 1.08;
      for (let y = Math.max(0, Math.floor(b.v - r)); y <= Math.min(h - 1, b.v + r); y++)
        for (let x = Math.max(0, Math.floor(b.u - r)); x <= Math.min(w - 1, b.u + r); x++)
          if ((x + 0.5 - b.u) ** 2 + (y + 0.5 - b.v) ** 2 <= r * r) owner[y * w + x] = Math.min(owner[y * w + x], b.y);
    };
    const place = (u, v) => {
      const [x, y] = cam.unproject(u + x0, v + y0, R);
      if (x < R - 10 || x > W - R + 10 || y < R - 10 || y > L - R + 10) return null;
      return { u, v, x, y, r: cam.ballRadius(x, y) };
    };
    const clash = (p, list, gap) => {
      for (let k = 0; k < list.length; k++) { const b = list[k], dx = b.x - p.x, dy = b.y - p.y; if (dx * dx + dy * dy < gap * gap) return true; }
      return false;
    };

    // Fraction of the visible disc that fits, less the same colour spilling outside it.
    function score(m, p, occlusion) {
      let sum = 0, n = 0, out = 0, ringN = 0;
      const { u, v, r, y: far } = p;
      for (let k = 0; k < DN; k++) {
        const x = Math.floor(u + DX[k] * r), y = Math.floor(v + DY[k] * r);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = y * w + x;
        if (lip[i] || (occlusion && owner[i] < far)) continue;
        sum += DY[k] > LIT && under[i] > m[i] ? under[i] : m[i]; n++;
      }
      const seen = n / DN;
      if (seen < 0.4) return 0;
      for (let k = 0; k < RING.length; k++) {
        const a = RING[k][0], b = RING[k][1];
        if (b > LIT) continue;                 // the ball's own shadow lies below it
        const x = Math.floor(u + a * r), y = Math.floor(v + b * r);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = y * w + x;
        if (lip[i] || (occlusion && owner[i] < far)) continue;
        out += m[i]; ringN++;
      }
      return sum / n - 0.9 * (ringN ? out / ringN : 0) - 0.15 * (1 - seen);
    }

    // Once the light pattern is known, a spot that shows it is preferred.
    const rate = (c, p, occlusion) => score(fit[c], p, occlusion) + 0.25 * ((likeness(p, balls, kind(c)) ?? 0.6) - 0.6);
    function climb(c, p, occlusion) {
      let s = rate(c, p, occlusion);
      for (let step = p.r / 4; step > 0.2; step /= 2) {
        for (let moved = true, n = 0; moved && n < 8; n++) {
          moved = false;
          for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const q = place(p.u + a * step, p.v + b * step);
            if (!q) continue;
            const t = rate(c, q, occlusion);
            if (t > s + 1e-6) { p = q; s = t; moved = true; }
          }
        }
      }
      return { ...p, score: s };
    }

    // True inside a player or other large object: little cloth visible around the disc.
    // Points on or under a cushion say nothing either way.
    function surrounded(p, countReds) {
      let n = 0, all = 0;
      for (const [a, b] of FAR) {
        const u = p.u + a * p.r, v = p.v + b * p.r, x = Math.floor(u), y = Math.floor(v);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const [tx, ty] = cam.unproject(u + x0, v + y0, 0);
        if (tx < 15 || tx > W - 15 || ty < 15 || ty > L - 70) continue;
        all++;
        if (solid[y * w + x] && owner[y * w + x] === Infinity && (countReds || fit.red[y * w + x] < 0.5)) n++;
      }
      return all > 9 && n / all > 0.55;
    }
    // True when a good part of the surroundings belongs to a player.
    function besideBody(p) {
      let n = 0;
      for (const [a, b] of FAR) {
        const x = Math.floor(p.u + a * p.r), y = Math.floor(p.v + b * p.r);
        if (x >= 0 && y >= 0 && x < w && y < h && !lip[y * w + x] && Math.max(bulk()[y * w + x], darkBulk()[y * w + x]) > 5 * Math.PI * p.r * p.r) n++;
      }
      return n / FAR.length > 0.2;
    }
    const brightPart = p => sample(p).filter(i => i >= 0 && bright[i]).length / DISC.length;
    function sample(p) {
      return DISC.map(([a, b]) => {
        const x = Math.floor(p.u + a * p.r), y = Math.floor(p.v + b * p.r);
        return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x;
      });
    }

    // The lights reflect in the same place on every ball, so balls standing alone
    // show what pattern to look for inside a cluster. Coloured balls are compared by
    // their reflections; on white and pink those barely show, so overall shading is used.
    const learned = { shine: [], luma: [], body: [] }, pattern = quick ? memory.pattern : {}, maps = { shine, luma, body: luma };
    const kind = colour => colour === 'white' || colour === 'pink' ? 'luma' : 'shine';
    function learn(p) {
      if (quick) return;                                              // already known
      if (sample(p).some(i => i >= 0 && lip[i])) return;            // partly behind the cushion
      add(p, kind(p.colour));
      if (p.colour === 'brown' || p.colour === 'blue' || p.colour === 'green' || p.colour === 'red') add(p, 'body');
    }
    function add(p, k) {
      const v = sample(p).map(i => i < 0 ? 0 : Math.min(2.5, maps[k][i]));
      const mean = v.reduce((a, b) => a + b, 0) / v.length, sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
      if (sd < 0.02) return;
      learned[k].push(v.map(q => (q - mean) / sd));
      pattern[k] = DISC.map((_, i) => learned[k].reduce((a, l) => a + l[i], 0) / learned[k].length);
    }
    // Correlation (-1..1) with that pattern over the part not hidden by `nearer` balls,
    // or null when there is nothing to compare.
    const hide = [];
    function likeness(p, nearer, k = 'shine', more) {
      const want = pattern[k];
      if (!want) return null;
      const { u: pu, v: pv, r, y: far } = p, map = maps[k];
      hide.length = 0;
      for (let list = nearer; list; list = list === nearer ? more : null) for (let j = 0; j < list.length; j++) {
        const b = list[j], du = b.u - pu, dv = b.v - pv, d = b.r + r;
        if (b.y < far && du * du + dv * dv < d * d) hide.push(b);
      }
      let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
      next: for (let i = 0; i < DN; i++) {
        const u = pu + DX[i] * r, v = pv + DY[i] * r, x = Math.floor(u), y = Math.floor(v);
        if (x < 0 || y < 0 || x >= w || y >= h || lip[y * w + x]) continue;
        for (let j = 0; j < hide.length; j++) { const b = hide[j], du = u - b.u, dv = v - b.v; if (du * du + dv * dv < b.r * b.r) continue next; }
        const a = want[i], q = map[y * w + x], b = q > 2.5 ? 2.5 : q;
        n++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
      }
      if (n < DN * 0.25) return null;
      const va = saa - sa * sa / n, vb = sbb - sb * sb / n;
      return va > 1e-6 && vb > 1e-6 ? (sab - sa * sb / n) / Math.sqrt(va * vb) : 0;
    }

    function findColours(threshold, occlusion) {
      const missing = COLOURS.filter(c => !balls.some(b => b.colour === c)), found = [];
      for (const c of missing) {
        const m = fit[c], step = Math.max(1, Math.round(mid / 4)), peaks = [];
        for (let v = 0; v < h; v += step) for (let u = 0; u < w; u += step) {
          if (m[v * w + u] < 0.4 || !isFresh(u, v)) continue;
          const p = place(u + 0.5, v + 0.5);
          if (!p) continue;
          const s = score(m, p, occlusion);
          if (s > threshold - 0.25) peaks.push({ ...p, score: s });
        }
        peaks.sort((a, b) => b.score - a.score);
        const tops = [];
        for (const p of peaks) {
          if (tops.length >= 24) break;
          if (clash(p, tops, R)) continue;
          tops.push(p);
        }
        for (const p of tops) {
          const q = climb(c, p, occlusion);
          if (q.score < threshold || surrounded(q)) continue;
          if ((likeness(q, balls, kind(c)) ?? 1) < 0.15) continue;      // flat colour: a hand or sleeve
          if (PALE.has(c) && brightPart(q) < 0.12) continue;
          const sizes = sample(q).map(i => i < 0 ? 0 : (c === 'black' ? darkBulk() : bulk())[i]).sort((a, b) => a - b);
          if (sizes[Math.floor(sizes.length * 0.75)] > 2.5 * Math.PI * q.r * q.r) q.score -= 0.25;
          if (q.score < threshold) continue;
          // Another colour (red included) that explains this spot better wins.
          const rival = Math.max(...[...missing, 'red'].filter(o => o !== c).map(o => rate(o, q, occlusion)));
          if (rival > q.score) continue;
          found.push({ ...q, colour: c });
        }
      }
      found.sort((a, b) => b.score - a.score);
      for (const b of found) {
        if (balls.some(o => o.colour === b.colour) || clash(b, balls, 2 * R - 9)) continue;
        balls.push(b); claim(b);
      }
    }

    // In some broadcasts the green ball is almost exactly the colour of the cloth. It
    // still reflects the lights and is dark underneath like the other balls, so look
    // for that pattern on something green.
    function findFaintGreen() {
      if (!pattern.shine || !pattern.body) return;
      // A weak match may only be the tinted edge of another ball, so it can be replaced.
      const weak = balls.findIndex(b => b.colour === 'green');
      if (weak >= 0 && balls[weak].score > 0.7) return;
      const peak = DISC[pattern.shine.indexOf(Math.max(...pattern.shine))], tops = [];
      const alike = p => Math.min(likeness(p, balls, 'shine') ?? 0, likeness(p, balls, 'body') ?? 0);
      if (weak >= 0 && alike(balls[weak]) > 0.5) return;
      const old = weak >= 0 ? balls.splice(weak, 1)[0] : null;
      const step = Math.max(1, Math.round(mid / 6));
      for (let v = 0; v < h; v += step) for (let u = 0; u < w; u += step) {
        if (shine[v * w + u] < 0.35 || !isFresh(u, v) || lip[v * w + u] || owner[v * w + u] < Infinity) continue;
        const p = place(u + 0.5 - peak[0] * mid, v + 0.5 - peak[1] * mid);
        if (!p || clash(p, balls, 2 * R - 9)) continue;
        const s = alike(p);
        if (s > 0.5) tops.push({ ...p, score: s });
      }
      let best = null;
      for (let p of tops.sort((a, b) => b.score - a.score).slice(0, 40)) {
        for (let d = p.r / 4; d > 0.2; d /= 2) for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const q = place(p.u + a * d, p.v + b * d), s = q ? alike(q) : 0;
          if (s > p.score) p = { ...q, score: s };
        }
        if ((best && p.score <= best.score) || clash(p, balls, 2 * R - 9) || surrounded(p, true)) continue;
        let green = 0, n = 0;
        for (const i of sample(p)) {
          if (i < 0 || lip[i] || owner[i] < p.y || shine[i] > 0.4) continue;
          const k = 4 * ((Math.floor(i / w) + y0) * width + i % w + x0), [ph, s] = hsv(data[k], data[k + 1], data[k + 2]);
          n++; if (ph > 100 && ph < 185 && s > 0.35) green++;
        }
        if (n && green / n > 0.85) best = p;
      }
      if (best && best.score > FAINT) { const b = { ...best, colour: 'green' }; balls.push(b); claim(b); }
      else if (old) balls.push(old);
    }

    // First pass only to learn the light pattern, from clear balls standing alone.
    if (quick) {
      // Balls whose surroundings look the same are still there.
      for (const b of memory.balls) {
        let n = 0;
        for (let k = 0; k < DN; k++) {
          const x = Math.floor(b.u + 1.25 * DX[k] * b.r), y = Math.floor(b.v + 1.25 * DY[k] * b.r);
          if (x >= 0 && y >= 0 && x < w && y < h && seenBefore.dirty[(y >> 2) * bw + (x >> 2)]) n++;
        }
        if (n <= 0.1 * DN) { const same = { ...b, kept: true }; balls.push(same); claim(same); }
      }
    } else {
    findColours(0.75, false);
    for (const b of balls) if (!balls.some(o => o !== b && Math.hypot(o.u - b.u, o.v - b.v) < 2.3 * b.r)) learn(b);
    balls.length = 0; owner.fill(Infinity);
    findColours(0.6, false);
    }
    findColours(0.6, true);
    const reds = findReds();
    for (const b of reds) { balls.push(b); claim(b); }
    findColours(0.6, true);
    findFaintGreen();

    const found = balls.map(b => ({ x: b.x, y: b.y, u: b.u, v: b.v, r: b.r }));
    const settled = balls.map(b => b.kept ? b : settle(b)).map(({ x, y, u, v, r }) => ({ x, y, u, v, r }));
    balls.forEach((b, i) => Object.assign(b, settled[i]));
    const drop = new Set();
    balls.forEach((a, i) => balls.forEach((b, j) => {
      if (j <= i) return;
      const d = Math.hypot(settled[i].x - settled[j].x, settled[i].y - settled[j].y);
      if (d >= 1.6 * R) return;
      // One colour slid right onto another was never a ball. Otherwise the two touch
      // and hide each other's outline, so keep the positions they were found at.
      if (a.colour !== b.colour && d < 1.2 * R) drop.add(a.score < b.score ? a : b);
      else { Object.assign(a, found[i]); Object.assign(b, found[j]); }
    }));
    for (const b of drop) balls.splice(balls.indexOf(b), 1);
    const result = {
      balls: balls.map(b => ({ colour: b.colour, x: b.x, y: b.y, score: Math.round(100 * clamp01(b.score)) / 100 })),
      error: null, hue: cloth.hue,
      full: !quick, changed: quick ? seenBefore.count : Infinity,
      // True when nothing but cloth shows where a ball at (x, y) would be.
      // A ball has a highlight and a dark underside, even one the colour of the cloth.
      clear(x, y) {
        const { even, clean } = this.look(x, y);
        return even < EVEN && clean > 0.8;
      },
      look(x, y) {
        const [u, v] = cam.project(x, y, R), at = sample({ u: u - x0, v: v - y0, r: cam.ballRadius(x, y) }).filter(i => i >= 0 && !lip[i]);
        if (at.length <= DISC.length * 0.4) return { even: 1, clean: 0 };
        const mean = at.reduce((a, i) => a + luma[i], 0) / at.length;
        return { even: Math.sqrt(at.reduce((a, i) => a + (luma[i] - mean) ** 2, 0) / at.length), clean: at.filter(i => !solid[i] && !dark[i]).length / at.length };
      },
    };
    if (memory) {
      if (!quick) memory.pixels = new Uint8ClampedArray(4 * w * h);
      // Parts that did not change keep the old picture, so slow changes are noticed too.
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x += BLOCK) {
        if (quick && !seenBefore.dirty[(y >> 2) * bw + (x >> 2)]) continue;
        const k = 4 * ((y + y0) * width + x + x0), o = 4 * (y * w + x);
        for (let c = 0, n = 4 * Math.min(BLOCK, w - x); c < n; c++) memory.pixels[o + c] = data[k + c];
      }
      Object.assign(memory, { view, cloth, redHue, plain, pattern, result, balls: balls.map(({ colour, x, y, u, v, r, score }) => ({ colour, x, y, u, v, r, score })) });
    }
    return result;

    // Final position from the ball's upper outline, which is sharp against the cloth.
    // (The underside blends into its shadow and would drag the centre down.)
    function settle(b) {
      // A first guess that sits off the ball finds little outline, so try beside it too.
      for (const k of [0, 0.3, 0.6, -0.3]) {
        const start = k ? place(b.u, b.v + k * b.r) : b, p = start && outlineFit(b, start);
        if (p) return p;
      }
      return b;
    }
    function outlineFit(b, start) {
      // Picture colour between pixels, left in q0, q1 and q2.
      let q0 = 0, q1 = 0, q2 = 0;
      const at = (x, y) => {
        const X = Math.min(width - 2, Math.max(0, x + x0 - 0.5)), Y = Math.min(height - 2, Math.max(0, y + y0 - 0.5));
        const i = Math.floor(X), j = Math.floor(Y), fx = X - i, fy = Y - j, k = 4 * (j * width + i), low = k + 4 * width;
        q0 = (data[k] * (1 - fx) + data[k + 4] * fx) * (1 - fy) + (data[low] * (1 - fx) + data[low + 4] * fx) * fy;
        q1 = (data[k + 1] * (1 - fx) + data[k + 5] * fx) * (1 - fy) + (data[low + 1] * (1 - fx) + data[low + 5] * fx) * fy;
        q2 = (data[k + 2] * (1 - fx) + data[k + 6] * fx) * (1 - fy) + (data[low + 2] * (1 - fx) + data[low + 6] * fx) * fy;
      };
      const clothAt = (x, y) => {
        const [tx, ty] = cam.unproject(x + x0, y + y0, 0), a = Math.min(0.5, Math.max(-0.5, tx / W - 0.5)), b = Math.min(0.5, Math.max(-0.5, ty / L - 0.5));
        return cloth.coef.map(k => k[0] + k[1] * a + k[2] * b + k[3] * a * a + k[4] * a * b + k[5] * b * b);
      };
      let p = start;
      for (let round = 0; round < 3; round++) {
        const edge = [], rays = [];
        for (let a = -175; a <= -5; a += 5) {
          const dx = Math.cos(a * Math.PI / 180), dy = Math.sin(a * Math.PI / 180);
          const [ox, oy] = [p.u + dx * p.r * 1.7, p.v + dy * p.r * 1.7];
          if (balls.some(o => o !== b && Math.hypot(o.u - p.u - dx * p.r, o.v - p.v - dy * p.r) < o.r * 1.35)) continue;
          const bg = clothAt(ox, oy), gap = (x, y) => { at(x, y); const a = q0 - bg[0], b = q1 - bg[1], c = q2 - bg[2]; return Math.sqrt(a * a + b * b + c * c); };
          const outside = gap(ox, oy), prof = [];
          for (let t = 0.6; t <= 1.5; t += 0.05) prof.push(gap(p.u + dx * p.r * t, p.v + dy * p.r * t));
          let white = 0;
          for (let k = 0; k < 4; k++) { const t = 0.55 + 0.1 * k; at(p.u + dx * p.r * t, p.v + dy * p.r * t); white = Math.max(white, Math.min(q0, q1, q2)); }
          white /= Math.max(20, bg[0], bg[1], bg[2]);
          rays.push({ dx, dy, prof, outside, inside: Math.max(...prof.slice(0, 5)), white });
        }
        // The reflection is far brighter than the ball itself. Measured against it, the edge
        // would be found too low, so use the contrast of the ball's own colour.
        const plain = rays.filter(q => q.white < 0.5).map(q => q.inside).sort((m, n) => m - n);
        const body = plain.length >= 6 ? plain[plain.length >> 1] : Infinity;
        for (const { dx, dy, prof, outside, inside: top } of rays) {
          const inside = Math.min(top, body);
          if (outside > 0.35 * inside || inside < 25) continue;       // something else is next to it here
          const half = (inside + outside) / 2;
          let k = prof.length - 1;
          while (k > 0 && prof[k] < half) k--;
          if (k === prof.length - 1) continue;
          const t = 0.6 + 0.05 * (k + (prof[k] - half) / Math.max(1e-6, prof[k] - prof[k + 1]));
          edge.push([p.u + dx * p.r * t, p.v + dy * p.r * t]);
        }
        if (edge.length < 10) return round ? p : null;
        // Centre of a circle of the known radius through the outline, ignoring stray points.
        let cx = p.u, cy = p.v, use = edge;
        for (let it = 0; it < 12; it++) {
          let a = 0, bb = 0, c = 0, g = 0, h2 = 0;
          for (const [x, y] of use) {
            const d = Math.hypot(x - cx, y - cy) || 1, nx = (x - cx) / d, ny = (y - cy) / d, e = d - p.r;
            a += nx * nx; bb += nx * ny; c += ny * ny; g += nx * e; h2 += ny * e;
          }
          const det = a * c - bb * bb;
          if (det < 0.05 * use.length) return round ? p : null;                        // outline too short to fix the centre
          cx += (g * c - h2 * bb) / det; cy += (h2 * a - g * bb) / det;
          if (it === 5) {
            const off = edge.map(q => [Math.abs(Math.hypot(q[0] - cx, q[1] - cy) - p.r), q]).sort((m, n) => m[0] - n[0]);
            use = off.slice(0, Math.max(8, Math.ceil(off.length * 0.75))).map(q => q[1]);
          }
        }
        if (Math.hypot(cx - start.u, cy - start.v) > 0.5 * b.r) return round ? p : null;
        const q = place(cx, cy);
        if (!q) return round ? p : null;
        p = q;
      }
      return p;
    }

    // Reds touch each other, so fit a whole set of equal-sized discs to the red
    // area at once. Discs may overlap in the image but not on the table.
    function findReds() {
      const m = fit.red, others = balls.slice();
      const red = view.red;        // 1 red, 2 don't care (hidden, glare or shaded)
      // Red showing inside the pink's disc belongs to a red in front of it (the front ball
      // of the rack), but only if that red carries on below the pink: the pink's own
      // shaded underside can look red too.
      let pink = others.find(b => b.colour === 'pink');
      if (pink) {
        let n = 0;
        for (const [a, b] of DISC) {
          const x = Math.floor(pink.u + a * pink.r), y = Math.floor(pink.v + (b + 1.1) * pink.r), i = y * w + x;
          if (x >= 0 && x < w && y >= 0 && y < h && m[i] > 0.5 && owner[i] === Infinity) n++;
        }
        if (n < 0.25 * DISC.length) pink = null;
      }
      const inFront = i => pink && m[i] > 0.5 && fit.pink[i] < 0.3 && ((i / w) | 0) > pink.v - 0.3 * pink.r && Math.hypot(i % w + 0.5 - pink.u, ((i / w) | 0) + 0.5 - pink.v) < pink.r * 1.08;
      for (let i = 0; i < w * h; i++) red[i] = lip[i] || (owner[i] < Infinity && !inFront(i)) ? 2 : m[i] > 0.5 ? 1 : glare[i] || dark[i] ? 2 : 0;

      const seen = view.seen.fill(0), out = [], groups = [];
      const smallest = Math.min(cam.ballRadius(W / 2, L), cam.ballRadius(W / 2, 0));
      for (let i = 0; i < w * h; i++) {
        if (red[i] !== 1 || seen[i] || !isFresh(i % w, (i / w) | 0)) continue;
        const px = [], stack = [i]; seen[i] = 1;
        while (stack.length) {
          const p = stack.pop(), x = p % w, y = (p / w) | 0; px.push(p);
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy, q = ny * w + nx;
            if (nx >= 0 && ny >= 0 && nx < w && ny < h && red[q] === 1 && !seen[q]) { seen[q] = 1; stack.push(q); }
          }
        }
        if (px.length < 0.2 * Math.PI * smallest ** 2) continue;
        groups.push(px);
      }
      groups.sort((a, b) => a.length - b.length);
      for (const px of groups) {
        const set = fitGroup(px);
        if (set.length === 1 && set[0].score > 0.9 && set[0].seen > 0.5) learn(set[0]);
        out.push(...set);
      }
      // If there are too many, those without the lights' reflection in the right place go first.
      out.sort((a, b) => b.score + b.like - a.score - a.like);
      const kept = [], room = 15 - others.filter(b => b.colour === 'red').length;
      for (const b of out) if (kept.length < room && !clash(b, kept, 2 * R - 12)) kept.push(b);
      return kept;

      function fitGroup(px) {
        const LIGHT = 0.7, COST = 0.3;        // weight of the light pattern; price of adding a ball
        const cover = view.cover.fill(0);
        const area = p => Math.PI * p.r * p.r;
        const each = (p, fn) => {
          const r = p.r, ya = Math.max(0, Math.floor(p.v - r)), yb = Math.min(h - 1, Math.ceil(p.v + r));
          for (let y = ya; y <= yb; y++) {
            const half = r * r - (y + 0.5 - p.v) ** 2;
            if (half <= 0) continue;
            const s = Math.sqrt(half), xa = Math.max(0, Math.ceil(p.u - s - 0.5)), xb = Math.min(w - 1, Math.floor(p.u + s - 0.5));
            for (let x = xa; x <= xb; x++) fn(y * w + x);
          }
        };
        const add = (p, d) => each(p, i => { cover[i] += d; });
        // Benefit of a disc given the others: red it newly explains, less what it wrongly covers.
        const gain = (p, set) => {
          let good = 0, bad = 0;
          const r = p.r, ya = Math.max(0, Math.floor(p.v - r)), yb = Math.min(h - 1, Math.ceil(p.v + r));
          for (let y = ya; y <= yb; y++) {
            const half = r * r - (y + 0.5 - p.v) ** 2;
            if (half <= 0) continue;
            const s = Math.sqrt(half), xa = Math.max(0, Math.ceil(p.u - s - 0.5)), xb = Math.min(w - 1, Math.floor(p.u + s - 0.5));
            for (let i = y * w + xa, end = y * w + xb; i <= end; i++) if (!cover[i]) { if (red[i] === 1) good++; else if (red[i] === 0) bad++; }
          }
          return (good - 1.2 * bad) / area(p) + LIGHT * (likeness(p, set, 'shine', others) ?? 0);
        };
        const edge = p => {
          let n = 0;
          for (const [a, b] of RING) {
            const x = Math.floor(p.u + a * p.r), y = Math.floor(p.v + b * p.r);
            if (x >= 0 && y >= 0 && x < w && y < h && red[y * w + x] === 1 && !cover[y * w + x]) n++;
          }
          return n / RING.length;
        };

        const step = Math.max(1, Math.round(smallest / 8)), cands = [];
        // A partly hidden ball can have its centre outside the visible red, so look around it too.
        const near = new Set(), reachOut = Math.ceil(smallest * 0.5);
        for (const i of px) {
          const x = i % w, y = (i / w) | 0;
          for (const dy of [-reachOut, 0, reachOut]) if (y + dy >= 0 && y + dy < h) near.add((y + dy) * w + x);
        }
        for (const i of near) {
          const x = i % w, y = (i / w) | 0;
          if (x % step || y % step) continue;
          const p = place(x + 0.5, y + 0.5);
          if (p && !clash(p, others, 2 * R - 18)) cands.push(p);
        }
        const MIN_GAP = 2 * R - 7;            // allows for a pixel of error
        const total = set => {
          let covered = 0, bad = 0, sh = 0;
          const done = new Set();
          for (const p of set) {
            each(p, i => { if (done.has(i)) return; done.add(i); if (red[i] === 1) covered++; else if (red[i] === 0) bad++; });
            sh += LIGHT * (likeness(p, [...set, ...others]) ?? 0) - COST;
          }
          return (covered - 1.2 * bad) / area(cands[0]) + sh;
        };
        // A disc only affects what is close to it, so scores further away are kept.
        const touch = (p, set) => {
          for (const c of cands) { const du = c.u - p.u, dv = c.v - p.v, d = 1.5 * c.r + p.r + 2; if (du * du + dv * dv < d * d) c.known = false; }
          for (const c of set) if (Math.hypot(c.u - p.u, c.v - p.v) < 3.2 * p.r) c.rest = false;
        };
        const relax = set => {
          for (let round = 0; round < 12; round++) {
            let moved = false;
            for (let k = 0; k < set.length; k++) {
              let p = set[k];
              if (p.rest) continue;            // nothing near it has changed since it last stayed put
              const from = p, rest = set.filter((_, j) => j !== k);
              add(p, -1);
              let g = gain(p, rest);
              for (const d of [p.r / 3, p.r / 8, 0.4]) for (let a = 0; a < 8; a++) {
                const q = place(p.u + d * Math.cos(a * Math.PI / 4), p.v + d * Math.sin(a * Math.PI / 4));
                if (!q || clash(q, rest, MIN_GAP) || clash(q, others, 2 * R - 18)) continue;
                const t = gain(q, rest);
                if (t > g + 1e-4) { g = t; p = q; moved = true; }
              }
              set[k] = p; add(p, 1);
              if (p !== from) { touch(from, rest); touch(p, rest); }
              p.rest = p === from;
            }
            if (!moved) break;
          }
        };
        const grow = (set, edgeWeight) => {
          while (set.length < 15) {
            let best = null, bs = -Infinity;
            for (const p of cands) {
              if (clash(p, set, MIN_GAP)) continue;
              if (!p.known) { p.gain = gain(p, set); p.edge = p.gain < COST ? 0 : edge(p); p.known = true; }
              if (p.gain < COST) continue;
              const s = p.gain - edgeWeight * p.edge;
              if (s > bs) { bs = s; best = p; }
            }
            if (!best) break;
            touch(best, set);
            set.push({ u: best.u, v: best.v, x: best.x, y: best.y, r: best.r, rest: false }); add(best, 1);
          }
        };
        if (!cands.length) return [];
        let best = [], bestT = -Infinity, best0 = [];   // best0: what the last try left behind
        const big = px.length > 0.8 * area(cands[0]);   // only the lit part of a ball counts as red
        for (const ew of big ? [0.6, 0.3, 1, 0.1] : [0.5]) {
          for (const p of best0) touch(p, []);
          cover.fill(0);
          const set = [];
          grow(set, ew); relax(set);
          // Remove weak discs, then see whether a better one now fits the gap.
          for (let round = 0; round < (big ? 4 : 1); round++) {
            const before = set.length;
            for (let k = set.length - 1; k >= 0; k--) {
              add(set[k], -1);
              if (gain(set[k], set.filter((_, j) => j !== k)) < COST) { const [gone] = set.splice(k, 1); touch(gone, set); } else add(set[k], 1);
            }
            grow(set, ew); relax(set);
            if (set.length === before && round) break;
          }
          best0 = set;
          const t = total(set);
          if (t > bestT) { bestT = t; best = set.slice(); }
        }
        return best.map(p => {
          let good = 0, n = 0, own = 0;
          const nearer = best.filter(b => b.y < p.y - 1);
          each(p, i => {
            if (red[i] === 2) return;
            n++; good += red[i];
            const x = i % w + 0.5, y = ((i / w) | 0) + 0.5;
            if (red[i] === 1 && !nearer.some(b => (b.u - x) ** 2 + (b.v - y) ** 2 < b.r * b.r)) own++;
          });
          return { ...p, colour: 'red', score: n ? good / n : 0, seen: n / area(p), own: own / area(p), like: likeness(p, [...best, ...others].filter(b => b !== p)) ?? 0 };
        }).filter(p => !(pink && (Math.hypot(p.x - pink.x, p.y - pink.y) < 2 * R - 12 || (p.like < 0.8 && Math.hypot(p.u - pink.u, p.v - pink.v) < 1.2 * p.r)))   // two balls cannot overlap, and a real one shows its reflection
          && p.score > 0.6 && p.seen > 0.25 && p.own > 0.15          // must explain some red itself
          && !(p.like < 0.42 && surrounded(p, true)) && !(p.like < 0.65 && besideBody(p)));                               // skin on an arm or hand
      }
    }
  }

  // Which end is baulk? Looks for the pale line across the cloth. 'near' | 'far'.
  function findBaulk(img, cam) {
    const { data, width, height } = img, { W, L, BAULK } = TABLE;
    const lum = (x, y) => {
      const [u, v] = cam.project(x, y, 0).map(Math.floor);
      if (u < 0 || v < 0 || u >= width || v >= height) return 0;
      const i = 4 * (v * width + u);
      return data[i] + data[i + 1] + data[i + 2];
    };
    const strength = y => {
      let best = 0;
      for (let d = -24; d <= 24; d += 3) {
        const diffs = [];
        for (let x = 60; x < W - 60; x += 12) diffs.push(lum(x, y + d) - (lum(x, y + d - 40) + lum(x, y + d + 40)) / 2);
        diffs.sort((a, b) => a - b);
        best = Math.max(best, diffs[diffs.length >> 1]);
      }
      return best;
    };
    const near = strength(BAULK), far = strength(L - BAULK);
    return { end: far > near ? 'far' : 'near', sure: Math.abs(far - near) > 6 };
  }

  // 0..1: how far a picture shows the table exactly where the camera says it is, with
  // cloth just inside the cushions and none just outside the rails. The weakest edge
  // counts, with some allowance because a player may cover part of one.
  function tableFit(img, cam, hue = clothHue(img)) {
    const { W, L, NOSE } = TABLE, { data, width, height } = img, IN = [40, 90], OUT = [130, 200];
    if (hue === null) return 0;
    const cloth = (x, y) => {
      const [u, v] = cam.project(x, y, NOSE).map(Math.round);
      if (u < 0 || v < 0 || u >= width || v >= height) return null;
      const i = 4 * (v * width + u), [h, s, b] = hsv(data[i], data[i + 1], data[i + 2]);
      return Math.abs(h - hue) < 20 && s > 0.25 && b > 30;
    };
    const edges = [t => d => [-d, t * L], t => d => [W + d, t * L], t => d => [t * W, L + d], t => d => [t * W, -d]];
    const part = edges.map(at => {
      let inside = 0, seenIn = 0, outside = 0, seenOut = 0;
      for (let k = 1; k < 40; k++) {
        const t = k / 40;
        if (Math.abs(t - 0.5) < 0.04) continue;   // the middle pockets
        for (const d of IN) { const c = cloth(...at(t)(-d)); if (c !== null) { seenIn++; inside += c; } }
        for (const d of OUT) { const c = cloth(...at(t)(d)); if (c !== null) { seenOut++; outside += !c; } }
      }
      return seenIn < 20 ? 0 : Math.min(inside / seenIn, seenOut ? outside / seenOut : 1);
    }).sort((a, b) => a - b);
    return Math.min(part[1], part[0] + 0.3);
  }

  Object.assign(S, { findTable, detect, findBaulk, tableFit, COLOURS });
})(globalThis);
