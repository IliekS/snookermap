// Renders a synthetic broadcast-style frame with known ball positions. Used by
// the "Try an example" button and by the accuracy test.
(function (root) {
  'use strict';
  const S = root.Snooker, { TABLE } = S, { W, L, R } = TABLE;

  const RGB = {
    white: [238, 234, 218], yellow: [226, 190, 28], green: [8, 92, 72], brown: [122, 66, 28],
    blue: [22, 72, 178], pink: [232, 128, 148], black: [22, 22, 26], red: [186, 18, 24],
  };

  function random(seed) {
    return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }

  // Camera centred on the table, looking at it from one end.
  function lookAt(eye, target, f, width, height) {
    const unit = a => { const n = Math.hypot(...a); return a.map(v => v / n); };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const fwd = unit(target.map((v, i) => v - eye[i])), right = unit(cross(fwd, [0, 0, 1])), down = cross(fwd, right);
    const M = [...right, ...down, ...fwd];
    const t = [0, 1, 2].map(i => -(M[3 * i] * eye[0] + M[3 * i + 1] * eye[1] + M[3 * i + 2] * eye[2]));
    return S.makeCamera(f, M, t, width, height);
  }

  // Standard positions with baulk at the near end.
  function opening() {
    const m = W / 2, balls = [
      { colour: 'white', x: m + 130, y: 640 }, { colour: 'yellow', x: m + 292, y: 737 }, { colour: 'brown', x: m, y: 737 },
      { colour: 'green', x: m - 292, y: 737 }, { colour: 'blue', x: m, y: L / 2 }, { colour: 'pink', x: m, y: L * 0.75 }, { colour: 'black', x: m, y: L - 324 },
    ];
    const y0 = L * 0.75 + 2 * R + 2;
    for (let row = 0; row < 5; row++) for (let i = 0; i <= row; i++)
      balls.push({ colour: 'red', x: m + (i - row / 2) * (2 * R + 0.4), y: y0 + row * (2 * R + 0.4) * Math.sqrt(3) / 2 });
    return balls;
  }

  function scatter(rand, reds) {
    const balls = [], names = ['white', 'yellow', 'green', 'brown', 'blue', 'pink', 'black', ...new Array(reds).fill('red')];
    for (const colour of names) for (let k = 0; k < 500; k++) {
      let x = R + rand() * (W - 2 * R), y = R + rand() * (L - 2 * R);
      const buddy = colour === 'red' && balls.length > 8 && rand() < 0.5 ? balls[7 + ((rand() * (balls.length - 7)) | 0)] : null;
      if (buddy) { const a = rand() * 6.283, d = 2 * R + 1 + rand() * 25; x = buddy.x + d * Math.cos(a); y = buddy.y + d * Math.sin(a); }
      if (x < R || y < R || x > W - R || y > L - R || balls.some(b => Math.hypot(b.x - x, b.y - y) < 2 * R + 0.5)) continue;
      balls.push({ colour, x, y }); break;
    }
    return balls;
  }

  // Every colour touching a cushion: `turn` changes which ones are on which side.
  function cushions(turn) {
    const names = ['red', 'white', 'yellow', 'green', 'brown', 'blue', 'pink', 'black', 'red', 'red', 'red', 'red'], balls = [];
    names.forEach((_, i) => {
      const k = (i % 6 + 1) / 7, colour = names[(i + turn) % names.length], off = R + (i * 7 + turn * 3) % 12;
      if (i < 6) balls.push({ colour, x: k * W, y: off });
      else if (i < 8) balls.push({ colour, x: k * W, y: L - off });
      else balls.push({ colour, x: i % 2 ? off : W - off, y: (i - 7) / 5 * L * 0.8 });
    });
    return balls;
  }

  function render(cam, balls, opts = {}) {
    const { width, height } = cam, rand = random(opts.seed || 1), noise = opts.noise ?? 4;
    const cloth = opts.cloth || [24, 128, 66], { BAULK, D, BLACK, NOSE } = TABLE;
    const eye = [0, 1, 2].map(i => -(cam.R[i] * cam.t[0] + cam.R[3 + i] * cam.t[1] + cam.R[6 + i] * cam.t[2]));
    const lamps = [0.2, 0.5, 0.8].map(k => [W / 2, L * k, 1700]);
    const hits = balls.map(b => { const [u, v] = cam.project(b.x, b.y, R); return { ...b, u, v, r: cam.ballRadius(b.x, b.y) * 1.15 + 2 }; });
    const buf = new Float32Array(width * height * 3);
    const spots = [[W / 2, BAULK], [W / 2 - D, BAULK], [W / 2 + D, BAULK], [W / 2, L / 2], [W / 2, L * 0.75], [W / 2, L - BLACK]];
    const pockets = [[-25, -25], [W + 25, -25], [-45, L / 2], [W + 45, L / 2], [-25, L + 25], [W + 25, L + 25]];

    function tableColour(u, v) {
      // Cushion tops first, since they stand above the cloth.
      const [cx, cy] = cam.unproject(u, v, NOSE), out = Math.max(-cx, cx - W, -cy, cy - L);
      if (out > 0) {
        if (pockets.some(p => Math.hypot(p[0] - cx, p[1] - cy) < 52)) return [8, 8, 8];
        if (out < 50) return cloth.map(c => c * 0.86);
        if (out < 170) return [74, 36, 18];
        return [26, 22, 30];
      }
      const [x, y] = cam.unproject(u, v, 0);
      if (x < 0 || x > W || y < 0 || y > L) return cloth.map(c => c * 0.45);
      const light = (0.82 + 0.25 * Math.exp(-(((x - W / 2) / 900) ** 2)) * (0.8 + 0.2 * Math.cos((y / L) * 18))) * (0.92 + 0.12 * y / L);
      const inD = y < BAULK && Math.abs(Math.hypot(x - W / 2, y - BAULK) - D) < 3;
      if (Math.abs(y - BAULK) < 3 || inD) return [190, 200, 180].map(c => c * light);
      if (spots.some(s => Math.hypot(s[0] - x, s[1] - y) < 7)) return [40, 60, 40];
      let shadow = 1;
      for (const b of balls) for (const l of lamps) {
        // Blob where the lamp-to-cloth ray passes close to the ball.
        const k = R / l[2], sx = b.x + (b.x - l[0]) * k, sy = b.y + (b.y - l[1]) * k, d = Math.hypot(x - sx, y - sy);
        if (d < 34) shadow *= 1 - 0.24 * Math.min(1, (34 - d) / 14);
      }
      return cloth.map(c => c * light * shadow);
    }

    function ballColour(u, v) {
      if (cam.unproject(u, v, NOSE)[1] < 0) return null;      // behind the near cushion
      let best = null, bt = Infinity;
      for (const b of hits) {
        if (Math.abs(u - b.u) > b.r || Math.abs(v - b.v) > b.r) continue;
        const [px, py] = cam.unproject(u, v, 0), dir = [px - eye[0], py - eye[1], -eye[2]], n = Math.hypot(...dir);
        const d = dir.map(q => q / n), o = [eye[0] - b.x, eye[1] - b.y, eye[2] - R];
        const p = o[0] * d[0] + o[1] * d[1] + o[2] * d[2], q = p * p - (o[0] ** 2 + o[1] ** 2 + o[2] ** 2 - R * R);
        if (q < 0) continue;
        const t = -p - Math.sqrt(q);
        if (t < bt) { bt = t; best = { b, d, n: o.map((c, i) => (c + t * d[i]) / R) }; }
      }
      if (!best) return null;
      const { b, d, n } = best, base = RGB[b.colour];
      let diffuse = 0.3, spec = 0;
      const dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2], refl = d.map((c, i) => c - 2 * dn * n[i]);
      for (const l of lamps) {
        const v3 = [l[0] - b.x, l[1] - b.y, l[2] - R], m = Math.hypot(...v3);
        const k = Math.max(0, (v3[0] * n[0] + v3[1] * n[1] + v3[2] * n[2]) / m) * Math.min(1, (1700 / m) ** 2);
        diffuse += 0.45 * k;
        const s = (refl[0] * v3[0] + refl[1] * v3[1] + refl[2] * v3[2]) / m;
        if (s > 0.96) spec += 210 * Math.min(1, (s - 0.96) / 0.015);
      }
      return base.map(c => c * Math.min(1.1, diffuse) + spec);
    }

    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = 3 * (y * width + x);
      for (const [a, b] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const c = ballColour(x + a, y + b) || tableColour(x + a, y + b);
        for (let k = 0; k < 3; k++) buf[i + k] += Math.min(255, c[k]) / 4;
      }
    }
    if (opts.player) drawPlayer();

    // Video-like damage: slight blur, half-resolution colour, noise.
    const data = new Uint8ClampedArray(width * height * 4);
    const at = (x, y, k) => buf[3 * (Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) + k];
    const soft = (x, y, k) => (4 * at(x, y, k) + at(x - 1, y, k) + at(x + 1, y, k) + at(x, y - 1, k) + at(x, y + 1, k)) / 8;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = [soft(x, y, 0), soft(x, y, 1), soft(x, y, 2)], cx = x & ~1, cy = y & ~1, q = [0, 1, 2].map(k => (at(cx, cy, k) + at(cx + 1, cy, k) + at(cx, cy + 1, k) + at(cx + 1, cy + 1, k)) / 4);
      const lum = c => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2], shift = lum(p) - lum(q), n = (rand() + rand() - 1) * noise * 1.7;
      const i = 4 * (y * width + x);
      for (let k = 0; k < 3; k++) data[i + k] = q[k] + shift + n + (rand() - 0.5) * noise;
      data[i + 3] = 255;
    }
    return { data, width, height };

    // Someone leaning over the near left cushion: waistcoat, sleeve, hand and cue.
    function drawPlayer() {
      const [ax, ay] = cam.project(120, 60, 200), [hx, hy] = cam.project(560, 900, 60), [tx, ty] = cam.project(800, 1500, 60);
      const s = cam.ballRadius(W / 2, 0);
      const paint = (x1, y1, x2, y2, r, c) => {
        for (let y = Math.max(0, Math.floor(Math.min(y1, y2) - r)); y < Math.min(height, Math.max(y1, y2) + r); y++)
          for (let x = Math.max(0, Math.floor(Math.min(x1, x2) - r)); x < Math.min(width, Math.max(x1, x2) + r); x++) {
            const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
            if (Math.hypot(x - x1 - t * dx, y - y1 - t * dy) < r) for (let k = 0; k < 3; k++) buf[3 * (y * width + x) + k] = c[k];
          }
      };
      paint(hx, hy, tx, ty, s * 0.22, [196, 158, 96]);
      paint(ax - 3 * s, ay + 3 * s, ax, ay, s * 4, [20, 20, 24]);
      paint(ax, ay, hx, hy, s * 1.5, [232, 232, 236]);
      paint(hx, hy, hx + s * 0.4, hy - s * 0.4, s * 1.4, [205, 150, 122]);
    }
  }

  function broadcastCamera(width, height, o = {}) {
    return lookAt([W / 2 + (o.side || 0), -(o.back ?? 3300), o.up ?? 3300], [W / 2 + (o.side || 0) * 0.3, L * 0.4, 0], width * (o.zoom ?? 1.3), width, height);
  }

  const noseCorners = cam => [[0, L], [W, L], [W, 0], [0, 0]].map(([x, y]) => cam.project(x, y, TABLE.NOSE));

  root.SnookerDemo = { RGB, random, opening, scatter, cushions, render, broadcastCamera, noseCorners };
})(globalThis);
