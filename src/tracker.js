// Follows the balls through a broadcast. Each look at the table may have balls moving,
// or hidden by a player; the tracker only changes the table when it is sure.
(function (root) {
  'use strict';
  const S = root.Snooker, { W, L, R } = S.TABLE;
  const SAME = 24;      // mm: closer than this is the same ball at rest
  const JITTER = 12;    // mm: a ball seen further than this from where it lay is rolling
  const SPEED = 8;      // mm per ms: faster than any shot, even a break
  const FADE = 900;     // ms: a ball out of sight this long is drawn faded; quick looks miss one now and then
  const LOST = 3000;    // ms: a ball that vanished in motion is picked up again this quickly
  const SURE = 250;     // ms: a ball is accepted or removed once at least two looks this far apart agree
  const FORGET = 12000; // ms: a ball may stay hidden this long before it is dropped

  // True for the main camera behind the table. Close-ups and side views are lopsided.
  function isMainView(corners, width, height) {
    const [fl, fr, nr, nl] = corners, tall = nl[1] - fl[1], far = fr[0] - fl[0], near = nr[0] - nl[0];
    if (tall < height * 0.4 || far < width * 0.2 || far > width * 0.65 || near < far * 1.08 || near > width * 0.85) return false;
    if (Math.abs(fl[1] - fr[1]) > width * 0.015 || Math.abs(nl[1] - nr[1]) > width * 0.02) return false;
    const left = (fl[0] - nl[0]) / tall, right = (nr[0] - fr[0]) / tall;
    return left > 0.03 && right > 0.03 && Math.abs(left - right) < 0.12;
  }

  function createTracker() {
    let known = [], fresh = [], lost = [], clock = 0, ids = 0;
    const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    // Furthest a ball can have rolled since it was last seen.
    const reach = since => SAME + Math.min(1500, SPEED * Math.max(0, clock - since));

    function follow(k, b) {
      const dt = clock - k.seen;
      if (gap(k.rest, b) > JITTER) {
        if (dt > 0) { k.vx = (b.x - k.x) / dt; k.vy = (b.y - k.y) / dt; }
        k.rest = { x: b.x, y: b.y }; k.moved = clock; k.moving = true; k.looks = 1;
      } else if (k.moving && clock - k.moved >= SURE) { k.moving = false; k.vx = k.vy = 0; k.looks = 1; }
      // Follow a rolling ball closely; average the looks at one that lies still.
      const w = k.moving ? 1 : 1 / Math.min(6, ++k.looks);
      k.x += (b.x - k.x) * w; k.y += (b.y - k.y) * w;
      k.seen = clock; k.gone = k.hidden = null;
    }
    const start = (b, moving) => ({ id: ++ids, colour: b.colour, x: b.x, y: b.y, rest: { x: b.x, y: b.y }, vx: 0, vy: 0, looks: 1, seen: clock, moved: clock, moving, gone: null, hidden: null });

    // Three places in a line, well apart: a ball rolling on, not a hand or a cue.
    function straight(a, b, c) {
      const p = gap(a, b), q = gap(b, c);
      return p > R && q > R && ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) / (p * q) > 0.97;
    }

    // balls: what was seen. clear(x, y): true if there is plainly nothing but cloth there.
    // now: time of the picture in ms.
    function update(balls, clear, now = clock + 1000) {
      clock = now;
      const seen = new Set(), used = new Set();
      const match = pairs => {
        for (const { b, k } of pairs.sort((p, q) => p.d - q.d)) if (!seen.has(k) && !used.has(b)) { seen.add(k); used.add(b); follow(k, b); }
      };
      // Balls that lie where they were come first, so that a passing ball cannot take their place.
      const pair = (list, far) => list.flatMap(b => known.filter(k => k.colour === b.colour && !seen.has(k)).map(k => ({ b, k, d: far(k, b) }))).filter(p => p.d < Infinity);
      match(pair(balls, (k, b) => gap(k, b) < SAME ? gap(k, b) : Infinity));
      // Then balls that left their place, nearest to where they were heading.
      const left = new Map(known.filter(k => !seen.has(k)).map(k => [k, clear(k.x, k.y)]));
      // With all 15 reds in view none can be hidden, so their old places need not be clear.
      const all = balls.filter(b => b.colour === 'red').length >= 15;
      match(pair(balls.filter(b => !used.has(b)), (k, b) => {
        const d = gap(k, b), dt = now - k.seen;
        if (d > reach(k.seen) || (!left.get(k) && d > 4 * R && !(all && k.colour === 'red'))) return Infinity;
        return Math.hypot(k.x + k.vx * dt - b.x, k.y + k.vy * dt - b.y);
      }));

      lost = lost.filter(k => now - k.seen < LOST);
      const next = [];
      for (const b of balls) {
        if (used.has(b)) continue;
        // One that vanished for a moment, too blurred to see, needs only two looks.
        const back = lost.filter(k => k.colour === b.colour).sort((p, q) => gap(p, b) - gap(q, b))[0];
        const was = fresh.filter(f => f.colour === b.colour && gap(f, b) < (back || b.colour !== 'red' ? reach(f.seen) : SAME / 2)).sort((p, q) => gap(p, b) - gap(q, b))[0];
        const f = { colour: b.colour, x: b.x, y: b.y, looks: was ? was.looks + 1 : 1, since: was ? was.since : now, first: was ? was.first : now, last: was, from: was ? was.from : b, seen: now };
        // Without that, it must first lie still, or for a colour be followed for as long.
        if (gap(f.from, b) > SAME / 2) { f.from = b; f.since = now; }
        // A struck white is followed at once, though the cue now covers the place it left.
        const old = b.colour === 'red' ? null : known.find(k => k.colour === b.colour);
        const shot = was && old && straight(was.last || old, was, b);
        if (was) was.last = null;
        if (now - f.since < SURE && !shot && !(back && f.looks > 1) && !(b.colour !== 'red' && f.looks > 3 && now - f.first >= SURE)) { next.push(f); continue; }
        // There is only one of each colour.
        if (b.colour !== 'red') known = known.filter(k => k.colour !== b.colour);
        const k = start(b, now - f.since < SURE);
        if (old) k.id = old.id;
        if (back) { lost.splice(lost.indexOf(back), 1); k.id = back.id; }
        if (k.moving && was && now > was.seen) { k.vx = (b.x - was.x) / (now - was.seen); k.vy = (b.y - was.y) / (now - was.seen); }
        known.push(k); seen.add(k);
      }
      fresh = next;
      known = known.filter(k => {
        if (seen.has(k)) return true;
        const drop = () => { lost.push(k); return false; };
        if (known.some(o => seen.has(o) && gap(o, k) < 1.4 * R)) return drop();   // another ball is there now
        if (left.has(k) ? left.get(k) : clear(k.x, k.y)) { k.gone ??= now; return now - k.gone < SURE || drop(); }
        k.gone = null; k.hidden ??= now;
        return now - k.hidden < FORGET;
      });
      const reds = known.filter(k => k.colour === 'red').sort((a, b) => (a.hidden !== null) - (b.hidden !== null) || b.looks - a.looks);
      if (reds.length > 15) { const drop = new Set(reds.slice(15)); known = known.filter(k => !drop.has(k)); }
      return {
        balls: known.map(k => ({ id: k.id, colour: k.colour, x: k.x, y: k.y, moving: k.moving, hidden: k.hidden !== null && now - k.seen >= FADE })),
        moving: fresh.length > 0 || known.some(k => k.moving || k.gone !== null),
      };
    }
    // to(x, y): where a ball belongs after the table position has been corrected.
    function move(to) { for (const b of [...known, ...known.map(k => k.rest), ...fresh, ...lost]) [b.x, b.y] = to(b.x, b.y); }
    return { update, move, reset() { known = []; fresh = []; lost = []; } };
  }

  const AGREE = 0.01;   // sightings of the table this close (in picture widths) are the same view
  const LOCK = 5, SPAN = 3000;   // sightings that must agree, over this many ms, before the table position is fixed
  const QUIET = 400;    // ms without changes before the whole table is checked carefully
  const CHECK = 10000;  // ms: longest time between such checks while things keep changing
  const middle = a => { a = a.slice().sort((p, q) => p - q); const h = a.length >> 1; return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2; };

  // Everything needed to turn a series of video frames into a table. The main camera does
  // not move during a match, so the table position is settled once and then kept. Corners
  // are held as fractions of the picture, because the player can change size.
  function createWatcher(hand) {
    const tracker = createTracker();
    let ends = { near: 0, far: 0 }, sightings = [], corners = null, locked = false, byHand = false, best = 0;
    let rack = null, shift = null, last = null, hue, clock = 0;
    // What the last look saw, so that the next one can stick to what changed.
    let memory = null, checked = 0, changed = 0, unchecked = false, rolling = false;
    const cams = new Map();
    const drift = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
    const inPixels = (c, w, h) => c.map(([x, y]) => [x * w, y * h]);
    function camera(w, h, s) {
      const key = JSON.stringify([corners, w, h, s]);
      if (!cams.has(key)) { if (cams.size > 5) cams.clear(); cams.set(key, S.calibrate(inPixels(corners, w, h), w, h, { shift: s })); }
      return cams.get(key);
    }

    // The rack shows exactly where things are, whatever the corners are.
    function useRack(w, h) {
      shift = null;
      const plain = rack && camera(w, h);
      if (!plain) return;
      const balls = rack.balls.map(b => { const [x, y] = plain.unproject(b.u * w, b.v * h, R); return { colour: b.colour, x, y }; });
      const k = S.calibrateFromSpots(inPixels(corners, w, h), plain, balls, rack.baulk);
      if (!k.error && k.reds >= 13) shift = k.shift;
    }

    // Changes the table position, keeping every ball at the same place in the picture.
    function place(next, w, h) {
      const old = corners && camera(w, h, shift);
      corners = next; best = 0; memory = null;
      useRack(w, h);
      const cam = camera(w, h, shift);
      if (old && cam) tracker.move((x, y) => cam.unproject(...old.project(x, y, R), R));
    }

    // Corners set by hand win over everything; null looks for the table afresh.
    function setCorners(next) {
      if (next) { place(next, 1280, 720); locked = byHand = true; return; }
      tracker.reset();
      ends = { near: 0, far: 0 }; sightings = []; corners = rack = shift = last = memory = null; locked = byHand = false; best = 0;
    }

    // Until it is locked: the middle of the largest group of sightings that agree.
    function sight(img, now) {
      const { width, height } = img, seen = S.findTable(img);
      if (!seen || !isMainView(seen, width, height)) return false;
      const at = seen.map(([u, v]) => [u / width, v / height]);
      sightings.push(at); at.time = now;
      if (sightings.length > 40) sightings.shift();
      let group = [];
      for (const s of sightings) { const g = sightings.filter(o => drift(o, s) < AGREE); if (g.length >= group.length) group = g; }
      const next = at.map((_, i) => [0, 1].map(k => middle(group.map(g => g[i][k]))));
      if (corners && drift(corners, next) > AGREE) { tracker.reset(); rack = null; }
      place(next, width, height);
      locked = group.length >= LOCK && now - group[0].time >= SPAN;
      return group.includes(at);
    }

    // Once it is locked: does this picture show the table in that place?
    function matches(img) {
      const cam = camera(img.width, img.height), fit = cam ? S.tableFit(img, cam, hue) : 0;
      if (fit < Math.max(0.45, 0.8 * best)) return false;
      best = Math.max(best, fit);
      return true;
    }

    // now: time of the picture in ms.
    function look(img, now = clock + 1000) {
      clock = now;
      const { width, height } = img, other = () => ({ main: false, locked, byHand, table: last });
      const settled = locked;
      if (!(locked ? matches(img) : sight(img, now))) return other();
      const plain = camera(width, height);
      if (!plain) return other();
      if (Math.max(ends.near, ends.far) < 12) { const b = S.findBaulk(img, plain); if (b.sure) ends[b.end]++; }
      if (!memory) memory = {};
      // Quick looks only follow what changes. Check everything once the table is quiet.
      if ((unchecked && now - changed > QUIET) || (now - checked > CHECK && !rolling)) memory.pixels = null;
      const baulk = ends.far >= ends.near ? 'far' : 'near', found = S.detect(img, plain, memory);
      if (found.error) return other();
      hue = found.hue;
      if (found.full) { checked = now; unchecked = false; } else if (found.changed) { changed = now; unchecked = true; }
      // A full rack shows exactly where things are, so use every one that appears.
      if (found.full && found.balls.filter(q => q.colour === 'red').length >= 13) {
        const was = shift, k = S.calibrateFromSpots(inPixels(corners, width, height), plain, found.balls, baulk);
        if (!k.error && k.reds >= 13) {
          rack = { baulk, balls: found.balls.map(q => { const [u, v] = plain.project(q.x, q.y, R); return { colour: q.colour, u: u / width, v: v / height }; }) };
          shift = k.shift; locked = true;   // everything fits, so the corners are right
          if (!was) tracker.reset();
        }
      }
      if (locked && !settled) best = S.tableFit(img, plain);   // what a good match looks like from now on
      const cam = shift ? camera(width, height, shift) : plain;
      const move = (x, y) => cam.unproject(...plain.project(x, y, R), R);
      const { balls, moving } = tracker.update(found.balls.map(q => { const [x, y] = move(q.x, q.y); return { ...q, x, y }; }),
        (x, y) => found.clear(...plain.unproject(...cam.project(x, y, R), R)), now);
      rolling = moving;
      last = { balls, baulk, corners: inPixels(corners, width, height), shift, width, height };
      return { main: true, full: found.full, moving, locked, byHand, table: last };
    }
    if (hand) setCorners(hand);
    return { look, setCorners };
  }

  Object.assign(S, { isMainView, createTracker, createWatcher });
})(globalThis);
