/* Ball tracker: finds small moving blobs against a still background, then picks the chain of
   blobs that moves like a kicked ball. Works on grayscale frames in plain arrays, so it runs
   the same in the page and in Node. */
(function (root) {
  'use strict';
  function background(frames, w, h, key = 'g') { // per-pixel median of up to 11 frames spread over the clip
    const n = Math.min(11, frames.length), pick = [], out = new Uint8Array(w * h), a = new Uint8Array(n);
    for (let i = 0; i < n; i++) pick.push(frames[Math.round(i * (frames.length - 1) / Math.max(1, n - 1))][key]);
    const m = n >> 1;
    for (let p = 0; p < out.length; p++) {
      for (let i = 0; i < n; i++) { const v = pick[i][p]; let j = i; while (j > 0 && a[j - 1] > v) { a[j] = a[j - 1]; j--; } a[j] = v; }
      out[p] = a[m];
    }
    return out;
  }

  // Blobs that differ from the background, no larger than the ball can look (dMax). A strong
  // difference starts a blob and a weaker one extends it, so the shaded side of the ball counts.
  // tint, if given, holds the colour difference at half size (see tints).
  function blobs(g, bg, w, h, thr, low, dMin, dMax, buf, tint) {
    const mask = buf.mask, stack = buf.stack, L = buf.left, R = buf.right, out = [];
    let on = 0;
    if (tint) { const W = w >> 1, H = h >> 1; for (let y = 0, p = 0; y < h; y++) for (let x = 0, r = Math.min(H - 1, y >> 1) * W; x < w; x++, p++) { const d = Math.max(Math.abs(g[p] - bg[p]), tint[r + Math.min(W - 1, x >> 1)]); buf.diff[p] = d; mask[p] = d > thr ? 2 : d > low ? 1 : 0; on += d > thr; } }
    else for (let p = 0; p < mask.length; p++) { const d = Math.abs(g[p] - bg[p]); buf.diff[p] = d; mask[p] = d > thr ? 2 : d > low ? 1 : 0; on += d > thr; }
    if (on > mask.length * 0.5) return null; // the whole picture changed: the camera moved
    const cap = Math.ceil(dMax * dMax * 7);
    for (let y = 1; y < h - 1; y++) for (let x = 1, p = y * w + 1; x < w - 1; x++, p++) {
      if (mask[p] !== 2) continue;
      let sp = 0, n = 0, sw = 0, x0 = x, x1 = x, y0 = y, y1 = y, dark = 0, many = false;
      stack[sp++] = p; mask[p] = 3;
      while (sp) {
        const q = stack[--sp], qx = q % w, qy = (q - qx) / w, dv = g[q] - bg[q];
        if (n++ === 0) { L[qy] = R[qy] = qx; }
        const tq = tint ? tint[Math.min((h >> 1) - 1, qy >> 1) * (w >> 1) + Math.min((w >> 1) - 1, qx >> 1)] : 0; sw += Math.max(tq, Math.abs(dv)); if (dv < 0 && tq < thr) dark++;
        if (qx < x0) x0 = qx; if (qx > x1) x1 = qx;
        if (qy < y0) { for (let r = qy; r < y0; r++) { L[r] = 1e6; R[r] = -1; } y0 = qy; } if (qy > y1) { for (let r = y1 + 1; r <= qy; r++) { L[r] = 1e6; R[r] = -1; } y1 = qy; }
        if (qx < L[qy]) L[qy] = qx; if (qx > R[qy]) R[qy] = qx;
        if (n > cap) many = true;
        if (qx < 1 || qy < 1 || qx > w - 2 || qy > h - 2) continue;
        for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) { const r = q + k * w + j; if (mask[r] === 1 || mask[r] === 2) { mask[r] = 3; stack[sp++] = r; } }
      }
      if (many) continue;
      let a = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0; // area, centre and spread of the filled outline
      for (let r = y0; r <= y1; r++) if (R[r] >= 0) { const c = R[r] - L[r] + 1; const m = (R[r] + L[r]) / 2 - x; a += c; sx += c * m; sy += c * (r - y); xx += c * (m * m + c * c / 12); yy += c * ((r - y) ** 2 + 1 / 12); xy += c * m * (r - y); }
      if (a < Math.max(3, 0.18 * dMin * dMin) || a > cap) continue;
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1, lo = Math.min(bw, bh), hi = Math.max(bw, bh);
      if (lo > dMax * 1.7 || hi > dMax * 4.5) continue;
      sx /= a; sy /= a; const A = xx / a - sx * sx, B = xy / a - sx * sy, C = yy / a - sy * sy, m = (A + C) / 2, e = Math.hypot((A - C) / 2, B), long = Math.sqrt((m + e) / Math.max(0.05, m - e));
      // across the direction of travel, motion blur leaves the ball's width as it is
      const wide = Math.sqrt(Math.max(0.05, m - e)) * (4 - 0.54 * Math.min(1, (long - 1) / 1.5));
      out.push({ x: x + sx + 0.5, y: y + sy + 0.5, wide, long, d: Math.sqrt(4 * a / Math.PI), n, fill: a / (bw * bh), c: sw / n, dark: dark / n, flat: bw / bh });
    }
    return out;
  }
  /* The width of a blob where it stands out half as much as its middle does. That edge stays put however
     strong the contrast is and however soft the picture, so a near ball and a far one are measured alike. */
  function girth(D, w, h, c) {
    const r = 0.75 * c.d + 1.5, x0 = Math.max(0, Math.floor(c.x - r)), x1 = Math.min(w - 1, Math.ceil(c.x + r)), y0 = Math.max(0, Math.floor(c.y - r)), y1 = Math.min(h - 1, Math.ceil(c.y + r)), inn = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (Math.hypot(x + 0.5 - c.x, y + 0.5 - c.y) < 0.35 * c.d) inn.push(D[y * w + x]);
    if (inn.length < 4) return c.wide; inn.sort((a, b) => a - b); const lev = 0.5 * inn[Math.floor(0.7 * inn.length)]; if (lev < 6) return c.wide;
    let a = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    for (let y = y0; y <= y1; y++) { // from the middle outward, each row's last step across the half level
      const half = Math.sqrt(Math.max(0, r * r - (y + 0.5 - c.y) ** 2)), l0 = Math.max(x0, Math.ceil(c.x - half)), r0 = Math.min(x1, Math.floor(c.x + half)); let l = null, m = null; const v = x => D[y * w + x];
      for (let x = l0 + 1; x <= r0; x++) if (v(x) >= lev && v(x - 1) < lev) { l = x + 0.5 - (v(x) - lev) / (v(x) - v(x - 1)); break; } for (let x = r0 - 1; x >= l0; x--) if (v(x) >= lev && v(x + 1) < lev) { m = x + 0.5 + (v(x) - lev) / (v(x) - v(x + 1)); break; }
      if (l == null || m == null || m <= l) continue; const n = m - l, X = (l + m) / 2 - c.x, Y = y + 0.5 - c.y; a += n; sx += n * X; sy += n * Y; xx += n * (X * X + n * n / 12); yy += n * (Y * Y + 1 / 12); xy += n * X * Y;
    }
    if (a < 3) return c.wide; sx /= a; sy /= a; const A = xx / a - sx * sx, B = xy / a - sx * sy, C = yy / a - sy * sy, m = (A + C) / 2, e = Math.hypot((A - C) / 2, B), long = Math.sqrt((m + e) / Math.max(0.05, m - e));
    const g = Math.sqrt(Math.max(0.05, m - e)) * (4 - 0.54 * Math.min(1, (long - 1) / 1.5)); return g > 0.6 * c.wide && g < 1.4 * c.wide ? g : c.wide;
  }
  /* How much the colour of each spot changed, at half size. A shadow turns colours down along with the
     light, so that much change is expected and does not count. */
  function tints(f, B, w, h) {
    const W = w >> 1, H = h >> 1, out = new Uint8Array(W * H);
    for (let y = 0, r = 0; y < H; y++) for (let x = 0; x < W; x++, r++) {
      const p = 2 * y * w + 2 * x, k = Math.min(1, (f.g[p] + f.g[p + 1] + f.g[p + w] + f.g[p + w + 1] + 8) / (B.g[p] + B.g[p + 1] + B.g[p + w] + B.g[p + w + 1] + 8));
      const near = (v, b) => { const a = b * k; return b > 0 ? Math.max(0, v - b, a - v) : Math.max(0, b - v, v - a); };
      out[r] = Math.min(255, 2 * Math.max(near(f.u[r] - 128, B.u[r] - 128), near(f.v[r] - 128, B.v[r] - 128)));
    }
    return out;
  }
  // A shadow only darkens what is under it, and lies flat on the ground
  const shadowy = c => c.dark > 0.93 ? (c.flat > 1.35 ? 1 : 0.5) : 0;

  /* o: frames [{t,g}], w, h, rest {x,y,d}, kick (time), dEnd smallest expected size, metresPerPx at rest,
     grows (side view: size stays level). Returns {pts, cands, bg, moved} */
  function track(o) {
    const { frames, w, h, rest } = o, bg = background(frames, w, h);
    const buf = { mask: new Uint8Array(w * h), stack: new Int32Array(w * h), left: new Int32Array(h), right: new Int32Array(h), diff: new Uint8Array(w * h) };
    // noise level from a sparse sample of differences
    const mid = frames[frames.length >> 1].g, ds = []; for (let p = 0; p < w * h; p += 97) ds.push(Math.abs(mid[p] - bg[p]));
    ds.sort((a, b) => a - b); const nz = ds[ds.length >> 1], thr = Math.max(16, 5 * nz + 8), low = Math.max(9, 3 * nz + 4);
    const dMin = Math.min(o.dEnd, rest.d), dMax = rest.d * 1.15;
    const colour = frames[0].u && { g: bg, u: background(frames, w >> 1, h >> 1, 'u'), v: background(frames, w >> 1, h >> 1, 'v') };
    // Grass, leaves and netting shimmer from frame to frame, which can join the ball to things around it. So look
    // twice, the second time only at strong differences, and keep what either look finds.
    const cands = frames.map(f => { const tint = colour && tints(f, colour, w, h), a = blobs(f.g, bg, w, h, thr, low, dMin, dMax, buf, tint); if (!a) return a; for (const c of a) c.wide = girth(buf.diff, w, h, c); if (!colour) return a;
      const b = blobs(f.g, bg, w, h, Math.max(40, 1.6 * thr), Math.max(24, 1.6 * low), dMin, dMax, buf, tint) || []; for (const c of b) c.wide = girth(buf.diff, w, h, c);
      return a.concat(b.filter(q => !a.some(c => Math.hypot(c.x - q.x, c.y - q.y) < 0.25 * q.d && c.d < 1.25 * q.d))); }), moved = cands.filter(c => !c).length;
    if (o.free) cands.forEach((c, i) => c && (cands[i] = c.filter(b => b.wide > 0.5 * dMin && b.long < 6)));
    // Even the hardest shot takes a while to get far away, so right after the kick nothing much smaller than the
    // resting ball can be the ball. A usual phone lens tells how far off it starts.
    const Z = 0.75 * Math.max(w, h) * 2 * o.ballR / rest.d, least = t => 0.65 * rest.d / (1 + 38 * Math.max(0, t - o.kick + 1.5 * o.frameDt) / Z);
    const L = frames.map((f, i) => ({ t: f.t, c: (cands[i] || []).filter(c => Math.hypot(c.x - rest.x, c.y - rest.y) > 0.6 * rest.d && c.wide > least(f.t)) }));
    // The resting ball is measured the same way, and its known size shows how far off such widths are here
    const still = frames.map((f, i) => f.t < o.kick - 0.5 * o.frameDt && cands[i] ? cands[i].filter(c => Math.hypot(c.x - rest.x, c.y - rest.y) < 0.2 * rest.d && c.long < 1.45 && c.fill > 0.62).map(c => c.wide / rest.d) : []).flat().filter(q => q > 0.78 && q < 1.2).sort((a, b) => a - b);
    const gauge = still.length ? still[still.length >> 1] : 0.9; for (const f of cands) for (const c of f || []) c.wide /= gauge;
    /* Where the ball touches a leg, a post or netting it has no outline of its own. Knowing about where it
       should be and how big, find the round spot there that differs most from its surroundings. */
    const look = (i, X, Y, d) => {
      const f = frames[i], tint = colour && tints(f, colour, w, h), r = d / 2, s = Math.ceil(0.35 * d + 2), at = (x, y) => { const p = y * w + x, e = Math.abs(f.g[p] - bg[p]); return Math.min(90, tint ? Math.max(e, tint[Math.min((h >> 1) - 1, y >> 1) * (w >> 1) + Math.min((w >> 1) - 1, x >> 1)]) : e); };
      if (X < 2 * d || Y < 2 * d || X > w - 2 * d || Y > h - 2 * d) return null; const inn = [], out = [], R = Math.ceil(1.45 * r), st = Math.max(1, Math.round(r / 7)); for (let v = -R; v <= R; v += st) for (let u = -R; u <= R; u += st) { const e = Math.hypot(u, v) / r; if (e < 0.92) inn.push([u, v]); else if (e > 1.12 && e < 1.45) out.push([u, v]); }
      X = Math.round(X); Y = Math.round(Y); let best = 0, bx = 0, by = 0; const M = new Map();
      for (let v = -s; v <= s; v++) for (let u = -s; u <= s; u++) { let a = 0, b = 0; for (const [p, q] of inn) a += at(X + u + p, Y + v + q); for (const [p, q] of out) b += at(X + u + p, Y + v + q); const e = a / inn.length - b / out.length; M.set(u + ',' + v, e); if (e > best) { best = e; bx = u; by = v; } }
      if (best < 14 || Math.abs(bx) === s || Math.abs(by) === s) return null;
      const sub = (a, b, c) => { const q = a - 2 * b + c; return q < 0 ? 0.5 * (a - c) / q : 0; }, g = (u, v) => M.get(u + ',' + v);
      return { t: f.t, x: X + bx + sub(g(bx - 1, by), best, g(bx + 1, by)) + 0.5, y: Y + by + sub(g(bx, by - 1), best, g(bx, by + 1)) + 0.5, d, i };
    };
    let link = chain(L, o, dMin);
    // A ball in the air and its shadow both move like a kick. Look for a second chain, and if one
    // runs above the other, the upper one is the ball.
    if (link.length && !o.free) {
      const mine = new Set(link.map(q => q.c)), two = chain(L.map(f => ({ t: f.t, c: f.c.filter(c => !mine.has(c) && shadowy(c) < 1) })), o, dMin);
      const at = new Map(link.map(q => [q.i, q])), both = two.filter(q => at.has(q.i)), dark = l => l.reduce((s, q) => s + shadowy(q.c), 0) / l.length;
      if (two.length >= 6 && both.length >= Math.max(5, link.length * 0.4) && both.filter(q => q.y < at.get(q.i).y - 0.3 * q.d).length > both.length * 0.8 && dark(link) > 0.4 && dark(two) < dark(link) - 0.2) link = two;
    }
    if (o.both && link.length) { const plain = chain(L, { ...o, free: false }, dMin); if (plain.length) (link.alts ||= []).push(plain); }
    return { gauge: still.length ? gauge : null, look, pts: link, alts: link.alts, cands: L, bg, moved: moved > frames.length * 0.3, thr, shadow: link.length ? link.reduce((s, q) => s + shadowy(q.c), 0) / link.length : 0 };
  }

  function chain(L, o, dMin) {
    const { rest, kick } = o, D = rest.d, perM = D / (2 * o.ballR), start = L.findIndex(f => f.t > kick - 0.04);
    if (start < 0) return [];
    const fd = o.frameDt, VMAX = 42; // m/s, a little above the hardest recorded shots
    let live = [], done = [];
    const maxMiss = Math.max(4, Math.round(0.09 / fd));
    // the kicker can hide the ball for a while, so a chain may begin late
    const lateFrames = Math.round(0.3 / fd);
    for (let i = start; i < L.length; i++) {
      const f = L[i], next = [];
      for (const s of live) {
        const dt = f.t - s.t, px = s.x + s.vx * dt, py = s.y + s.vy * dt + 0.5 * s.ay * dt * dt, sp = Math.hypot(s.vx, s.vy);
        const gate = s.len < 3 ? 0.55 * sp * dt + 0.6 * s.d + 2 : 0.22 * sp * dt + 0.35 * s.d + 2.5;
        for (const c of f.c) {
          const e = Math.hypot(c.x - px, c.y - py) / gate; if (e > 1) continue;
          const g = Math.abs(Math.log(c.d / s.d)); if (g > 0.75) continue;
          if (c.d > s.d * 1.35 + 3) continue;
          const nvx = (c.x - s.x) / dt, nvy = (c.y - s.y) / dt, a = s.len < 3 ? 0.8 : 0.45;
          const pts = { prev: s.pts, i, c };
          next.push({ x: c.x, y: c.y, t: f.t, d: s.d + (c.d - s.d) * 0.4, vx: s.vx + (nvx - s.vx) * a, vy: s.vy + (nvy - s.vy) * a, ay: 0, len: s.len + 1, miss: 0, pts,
            score: s.score + 1 - 0.55 * shadowy(c) - 0.45 * e * e - 0.5 * g * g + 0.15 * Math.min(1, c.fill) });
        }
        if (s.miss < maxMiss) next.push({ ...s, miss: s.miss + 1, score: s.score - 0.35 }); else done.push(s);
      }
      if (i - start < lateFrames) for (const c of f.c) {
        const dt = Math.max(fd * 0.5, f.t - kick + fd), dist = Math.hypot(c.x - rest.x, c.y - rest.y);
        if (dist > VMAX * dt * perM + D || c.d > D * 1.5) continue;
        // a chain starts at the resting ball: its first speed comes from the time since the kick
        next.push({ x: c.x, y: c.y, t: f.t, d: c.d, vx: (c.x - rest.x) / dt, vy: (c.y - rest.y) / dt, ay: 0, len: 1, miss: 0, pts: { prev: null, i, c }, score: 0.6 - 0.5 * shadowy(c) - 0.05 * (i - start) });
      }
      // keep the best few chains ending at each blob, then the best overall
      next.sort((a, b) => b.score - a.score);
      const per = new Map(); live = [];
      for (const s of next) { const k = Math.round(s.x) + ':' + Math.round(s.y) + ':' + s.miss, n = per.get(k) || 0; if (n < 4) { per.set(k, n + 1); live.push(s); } if (live.length >= 400) break; }
    }
    done.push(...live);
    let best = null; const many = [];
    for (const s of done) {
      const first = (() => { let p = s.pts; while (p.prev) p = p.prev; return p; })();
      const go = Math.hypot(s.pts.c.x - first.c.x, s.pts.c.y - first.c.y) / D; // a ball travels; a twitching leg does not
      let v = s.score + Math.min(6, go * 1.2);
      if (o.free) { // with no goal the flight may last a few frames only, so what counts is how fast the thing flies off, in its own widths, early on
        v = 0; for (let p = s.pts; p.prev; p = p.prev) { const q = p.prev, dt = L[p.i].t - L[q.i].t, sp = Math.hypot(p.c.x - q.c.x, p.c.y - q.c.y) / dt / Math.max(4, Math.min(p.c.wide, q.c.wide)); v += Math.min(1, Math.max(-0.5, (sp - 9) / 14)) * Math.min(dt, 0.06) / fd * Math.max(0, 1 - (L[p.i].t - kick) / 0.5); }
        v = Math.min(v, 0.2 / fd) - 1.2 * Math.hypot(first.c.x - rest.x, first.c.y - rest.y) / D / Math.max(1, 40 * (L[first.i].t - kick)) - 0.3 * shadowy(first.c);
        { let p = s.pts; while (p.prev && p.prev.prev) p = p.prev; const a = [first.c.x - rest.x, first.c.y - rest.y], b = [p.c.x - first.c.x, p.c.y - first.c.y]; v -= 2 * (1 - (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b) + 1e-6)); } // it keeps going the way it left its spot
        v += 1.5 * s.score / (s.len + s.miss);
      }
      if (s.len >= (o.free ? 4 : 5) && (!best || v > best.v)) best = { v, s };
      if (o.free && s.len >= 4) many.push({ v, s });
    }
    if (!best) return [];
    const list = b => { const out = []; for (let p = b.s.pts; p; p = p.prev) out.push({ t: L[p.i].t, x: p.c.x, y: p.c.y, d: p.c.d, wide: p.c.wide, i: p.i, c: p.c }); out.score = b.v; out.dark = out.reduce((s, q) => s + shadowy(q.c), 0) / out.length; return out.reverse(); };
    const out = list(best);
    if (o.free) { // hand back the best few different paths, for the flight fit to judge
      many.sort((a, b) => b.v - a.v); const alts = [], sets = [];
      for (const b of many) { const l = list(b), S = new Set(l.map(q => q.c)); if (sets.every(T => l.filter(q => T.has(q.c)).length < 0.6 * Math.min(l.length, T.size))) { alts.push(l); sets.push(S); } if (alts.length === 8) break; }
      out.alts = alts;
    }
    return out;
  }

  /* Second pass: given where the fitted flight says the ball should be, take the nearest blob in
     each frame. Fills gaps and drops blobs that were not the ball. */
  function refine(cands, predict, t0, t1, tol) {
    const out = [];
    cands.forEach((f, i) => {
      if (f.t < t0 || f.t > t1) return;
      const p = predict(f.t); if (!p) return;
      let b = null, bd = tol(p);
      for (const c of f.c) { const e = Math.hypot(c.x - p.x, c.y - p.y); const round = c.flat > 0.75 && c.flat < 1.33, big = p.d > 12; // a clipped or merged ball has its centre in the wrong place
        if (e < bd && c.d < p.d * (big && round ? 1.4 : 2) + 3 && c.d > p.d * (big ? 0.8 : 0.4)) { bd = e; b = c; } }
      if (b) out.push({ t: f.t, x: b.x, y: b.y, d: b.d, wide: b.wide, i });
    });
    return out;
  }

  /* How far the picture shifted between two frames near a point: block matching, in pixels */
  function shift(a, b, w, h, x, y, r = 14, s = 10) {
    x = Math.round(Math.max(r + s, Math.min(w - r - s - 1, x))); y = Math.round(Math.max(r + s, Math.min(h - r - s - 1, y)));
    let best = Infinity, bx = 0, by = 0, zero = 0;
    for (let dy = -s; dy <= s; dy++) for (let dx = -s; dx <= s; dx++) {
      let e = 0; for (let j = -r; j <= r; j += 2) for (let i = -r; i <= r; i += 2) e += Math.abs(a[(y + j) * w + x + i] - b[(y + j + dy) * w + x + i + dx]);
      if (!dx && !dy) zero = e; if (e < best) { best = e; bx = dx; by = dy; }
    }
    return best < zero * 0.7 ? [bx, by] : [0, 0];
  }

  /* Undo the drift of a hand-held phone. Well-marked patches of the frame at the kick are found again
     in every other frame, and the turn of the phone (with a little zoom, for a small step toward or away
     from the scene) that best explains them is undone. Players and the ball move their patches
     differently from the rest, and such patches are dropped.
     Returns one 3 by 3 matrix per frame, or null when the phone was still: it takes a point of the kick
     frame to its place in that frame. */
  const move = (M, x, y) => { const z = M[6] * x + M[7] * y + M[8]; return [(M[0] * x + M[1] * y + M[2]) / z, (M[3] * x + M[4] * y + M[5]) / z]; };
  function turned(q, w, h) { // q = yaw, pitch, roll, log zoom; the lens is taken as a usual phone lens
    const f = 0.75 * Math.max(w, h), g = f * Math.exp(q[3]), X = w / 2, Y = h / 2, [ca, sa, cb, sb, cc, sc] = [Math.cos(q[0]), Math.sin(q[0]), Math.cos(q[1]), Math.sin(q[1]), Math.cos(q[2]), Math.sin(q[2])];
    const A = [ca, 0, sa, sa * sb, cb, -ca * sb, -sa * cb, sb, ca * cb], R = [cc * A[0] - sc * A[3], cc * A[1] - sc * A[4], cc * A[2] - sc * A[5], sc * A[0] + cc * A[3], sc * A[1] + cc * A[4], sc * A[2] + cc * A[5], A[6], A[7], A[8]];
    const L = [0, 1, 2].map(k => g * R[k] + X * R[6 + k]).concat([0, 1, 2].map(k => g * R[3 + k] + Y * R[6 + k]), R.slice(6)), M = []; // K R, then times the inverse of the first K
    for (let r = 0; r < 3; r++) { const a = L[3 * r] / f, b = L[3 * r + 1] / f; M.push(a, b, L[3 * r + 2] - a * X - b * Y); }
    return M;
  }
  function solve4(A, b) { const M = A.map((r, i) => [...r, b[i]]), n = b.length; for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]]; if (Math.abs(M[c][c]) < 1e-12) return null; for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; } } return M.map((r, i) => r[n] / r[i]); }
  function steady(frames, w, h, k0, from) { // from: a first guess of the turn, for pictures far apart
    const ref = frames[k0].g, S = spotsOf(ref, w, h, 14, 9, 48); if (S.length < 8) return null;
    const r = 12, Q = frames.map(() => [0, 0, 0, 0]);
    const find = (g, p, X, Y, s) => { // block match around the expected place, then a fraction of a pixel by least squares
      X = Math.round(X); Y = Math.round(Y); if (X < r + s + 2 || Y < r + s + 2 || X > w - r - s - 3 || Y > h - r - s - 3) return null;
      let best = Infinity, bx = 0, by = 0; for (let v = -s; v <= s; v++) for (let u = -s; u <= s; u++) { let e = 0; for (let j = -r; j <= r && e < best; j += 3) for (let i = -r; i <= r; i += 3) e += Math.abs(ref[(p.y + j) * w + p.x + i] - g[(Y + v + j) * w + X + u + i]); if (e < best) { best = e; bx = u; by = v; } }
      let A = 0, B = 0, C = 0, P = 0, R = 0; X += bx; Y += by; for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const q = (Y + j) * w + X + i, gx = (g[q + 1] - g[q - 1]) / 2, gy = (g[q + w] - g[q - w]) / 2, d = ref[(p.y + j) * w + p.x + i] - g[q]; A += gx * gx; B += gx * gy; C += gy * gy; P += gx * d; R += gy * d; }
      const D = A * C - B * B; if (D < 1) return null; const c = v => Math.max(-0.7, Math.min(0.7, v)); return [X + c((C * P - B * R) / D), Y + c((A * R - B * P) / D)];
    };
    const step = [1e-5, 1e-5, 1e-5, 1e-5], hold = [0, 0, 400, 2500]; // turns about the lens and zoom are small
    const fit = (q0, L) => { let q = q0.slice(), U = L;
      const off = q => { const M = turned(q, w, h); return ([p, z]) => { const a = move(M, p.x, p.y); return [a[0] - z[0], a[1] - z[1]]; }; };
      for (let n = 0; n < 8; n++) {
        const A = step.map((_, i) => step.map((_, j) => i === j ? hold[i] : 0)), b = q.map((v, i) => -hold[i] * v), f0 = off(q), F = step.map((d, i) => { const p = q.slice(); p[i] += d; return off(p); });
        for (const e of U) { const o = f0(e), J = F.map((f, i) => { const v = f(e); return [(v[0] - o[0]) / step[i], (v[1] - o[1]) / step[i]]; }); for (let i = 0; i < 4; i++) { b[i] -= J[i][0] * o[0] + J[i][1] * o[1]; for (let j = 0; j < 4; j++) A[i][j] += J[i][0] * J[j][0] + J[i][1] * J[j][1]; } }
        const d = solve4(A, b); if (!d) break; q = q.map((v, i) => v + d[i]);
        const f = off(q), E = L.map(e => Math.hypot(...f(e))), mid = E.slice().sort((x, y) => x - y)[L.length >> 1], K = L.filter((_, i) => E[i] <= Math.max(0.5, 2.2 * mid)); q.off = mid; if (K.length >= 6) U = K;
      }
      return q; };
    for (const dir of [1, -1]) { let q = from || Q[k0], was = q; for (let i = k0 + dir; i >= 0 && i < frames.length; i += dir) {
      const g = frames[i].g, M = turned(q.map((v, k) => k < 2 ? 2 * v - was[k] : v), w, h), L = [], s = i === k0 + dir ? 8 : 5; for (const p of S) { const e = move(M, p.x, p.y), z = find(g, p, e[0], e[1], s); if (z) L.push([p, z]); }
      let n = q; if (L.length >= 6) { const f = fit(q, L); if (f.off < 3 && Math.abs(f[2]) < 0.2 && Math.abs(f[3]) < 0.15) n = f; } was = n === q ? q : was === q && i === k0 + dir ? n : q; q = n; Q[i] = q; } }
    const out = Q.map(q => turned(q, w, h)); out.off = Q.map(q => q.off || 0);
    if (from) { out.off = Q.map(q => q.off ?? 99); return out; }
    out.far = Math.max(...out.map(M => Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => { const z = move(M, x, y); return Math.hypot(z[0] - x, z[1] - y); }))));
    return out.far < 1.2 ? null : out;
  }
  /* Two clips filmed from the same place: finds where the points of one frame lie in the other, though the
     phone turned a little in between. Returns a matrix, or null when the views don't match. */
  function align(a, b, w, h) {
    const n = 8, W = Math.floor(w / n), H = Math.floor(h / n), small = g => { const o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let e = 0; for (let v = 0; v < n; v += 2) for (let u = 0; u < n; u += 2) e += g[(y * n + v) * w + x * n + u]; o[y * W + x] = e / 16; } return o; };
    const like = (A, B, W, H, dx, dy, st) => { let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0; for (let y = Math.max(0, -dy); y < Math.min(H, H - dy); y += st) for (let x = Math.max(0, -dx); x < Math.min(W, W - dx); x += st) { const p = A[y * W + x], q = B[(y + dy) * W + x + dx]; n++; sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q; } return (ab - sa * sb / n) / Math.sqrt(Math.max(1e-6, (aa - sa * sa / n) * (bb - sb * sb / n))); };
    const A = small(a), B = small(b); let best = -1, X = 0, Y = 0; for (let dy = -Math.floor(H * 0.25); dy <= H * 0.25; dy++) for (let dx = -Math.floor(W * 0.35); dx <= W * 0.35; dx++) { const v = like(A, B, W, H, dx, dy, 1); if (v > best) { best = v; X = dx; Y = dy; } }
    if (best < 0.6) return null;
    const f = 0.75 * Math.max(w, h), sgn = i => { const q = [0, 0, 0, 0]; q[i] = 1e-3; const m = move(turned(q, w, h), w / 2, h / 2); return Math.sign(i ? m[1] - h / 2 : m[0] - w / 2); };
    const o = steady([{ g: a }, { g: b }], w, h, 0, [sgn(0) * Math.atan(X * n / f), sgn(1) * Math.atan(Y * n / f), 0, 0]); if (!o || !(o.off[1] < 1.5)) return null;
    return like(a, warp(b, o[1], w, h, a), w, h, 0, 0, 3) > 0.75 ? o[1] : null;
  }
  function spotsOf(g, w, h, nx, ny, most) { // patches with detail in both directions, spread over the picture
    const r = 12, L = []; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = Math.round((i + 0.5) * w / nx), y = Math.round((j + 0.5) * h / ny); if (x < r + 2 || y < r + 2 || x > w - r - 3 || y > h - r - 3) continue;
      let A = 0, B = 0, C = 0; for (let v = -r; v <= r; v += 2) for (let u = -r; u <= r; u += 2) { const p = (y + v) * w + x + u, gx = g[p + 1] - g[p - 1], gy = g[p + w] - g[p - w]; A += gx * gx; B += gx * gy; C += gy * gy; } L.push({ x, y, q: (A + C) / 2 - Math.hypot((A - C) / 2, B) }); }
    return L.sort((p, q) => q.q - p.q).slice(0, most).filter(p => p.q > 169 * 4);
  }
  function warp(g, M, w, h, ref) { // the frame as it would look from where the phone was at the kick
    const o = new Uint8Array(w * h); for (let y = 0, p = 0; y < h; y++) { let a = M[1] * y + M[2], b = M[4] * y + M[5], z = M[7] * y + M[8]; for (let x = 0; x < w; x++, p++, a += M[0], b += M[3], z += M[6]) { const X = a / z, Y = b / z, i = Math.floor(X), j = Math.floor(Y); if (i < 0 || j < 0 || i >= w - 1 || j >= h - 1) { o[p] = ref[p]; continue; } const u = X - i, v = Y - j, q = j * w + i; o[p] = (g[q] * (1 - u) + g[q + 1] * u) * (1 - v) + (g[q + w] * (1 - u) + g[q + w + 1] * u) * v + 0.5; } }
    return o;
  }

  /* How far the picture wanders over the clip, in pixels: the largest total shift from the first
     frame, taken from the well-marked patches of the picture so that a moving player can't sway it. */
  function wander(frames, w, h) {
    const a = frames[0].g, spots = [], nx = 10, ny = 6, r = 14;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = Math.round((i + 0.5) * w / nx), y = Math.round((j + 0.5) * h / ny); if (x < r + 12 || y < r + 12 || x > w - r - 13 || y > h - r - 13) continue;
      let A = 0, B = 0, C = 0; for (let v = -r; v <= r; v += 2) for (let u = -r; u <= r; u += 2) { const p = (y + v) * w + x + u, gx = a[p + 1] - a[p - 1], gy = a[p + w] - a[p - w]; A += gx * gx; B += gx * gy; C += gy * gy; }
      spots.push({ x, y, q: (A + C) / 2 - Math.hypot((A - C) / 2, B) }); // detail in both directions
    }
    spots.sort((p, q) => q.q - p.q); const use = spots.slice(0, 15), mid = v => v.sort((p, q) => p - q)[v.length >> 1]; if (use.length < 5) return 0;
    const steps = Math.min(8, frames.length - 1); let X = 0, Y = 0, far = 0, last = a;
    for (let k = 1; k <= steps; k++) { const g = frames[Math.round(k * (frames.length - 1) / steps)].g, sh = use.map(p => shift(last, g, w, h, p.x, p.y)); X += mid(sh.map(v => v[0])); Y += mid(sh.map(v => v[1])); far = Math.max(far, Math.hypot(X, Y)); last = g; }
    return far;
  }

  /* One brightness plane per frame. min(R,G,B) makes a white ball stand out from grass, sky and
     its own shadow; a coloured ball may show better in red or in plain brightness. */
  function plane(px, n, stride, mode) {
    const g = new Uint8Array(n);
    if (mode === 'red') for (let i = 0, j = 0; i < n; i++, j += stride) g[i] = px[j];
    else if (mode === 'luma') for (let i = 0, j = 0; i < n; i++, j += stride) g[i] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
    else for (let i = 0, j = 0; i < n; i++, j += stride) { const a = px[j], b = px[j + 1], c = px[j + 2]; g[i] = a < b ? (a < c ? a : c) : b < c ? b : c; }
    return g;
  }
  /* The colour of a frame at half size: red against green, and blue against green */
  function hues(px, w, h, stride) {
    const W = w >> 1, H = h >> 1, u = new Uint8Array(W * H), v = new Uint8Array(W * H);
    for (let y = 0, r = 0; y < H; y++) for (let x = 0; x < W; x++, r++) { const a = (2 * y * w + 2 * x) * stride, b = a + stride, c = a + w * stride, d = c + stride, G = px[a + 1] + px[b + 1] + px[c + 1] + px[d + 1];
      u[r] = 128 + (px[a] + px[b] + px[c] + px[d] - G) / 8; v[r] = 128 + (px[a + 2] + px[b + 2] + px[c + 2] + px[d + 2] - G) / 8; }
    return { u, v };
  }
  function pickPlane(px, w, h, stride, rest) { // the plane in which the resting ball differs most from its surroundings
    let best = ['min', 0];
    for (const mode of ['min', 'red', 'luma']) {
      const g = plane(px, w * h, stride, mode), a = [], b = [], r = rest.d / 2;
      for (let y = Math.max(0, Math.floor(rest.y - 2 * r)); y < Math.min(h, rest.y + 2 * r); y++) for (let x = Math.max(0, Math.floor(rest.x - 2 * r)); x < Math.min(w, rest.x + 2 * r); x++) { const e = Math.hypot(x - rest.x, y - rest.y); if (e < r * 0.8) a.push(g[y * w + x]); else if (e > r * 1.3) b.push(g[y * w + x]); }
      if (!a.length || !b.length) continue; b.sort((p, q) => p - q); const m = b[b.length >> 1], v = a.reduce((s, x) => s + Math.abs(x - m), 0) / a.length;
      if (v > best[1] * 1.15) best = [mode, v];
    }
    return best[0];
  }

  /* The resting ball's outline, measured near where it was tapped. Returns null if nothing round
     of about that size is there (a foot in the way, or no contrast). */
  function outline(g, w, h, rest) {
    const r = rest.d / 2, x0 = Math.max(0, Math.floor(rest.x - 2.1 * r)), x1 = Math.min(w - 1, Math.ceil(rest.x + 2.1 * r)), y0 = Math.max(0, Math.floor(rest.y - 2.1 * r)), y1 = Math.min(h - 1, Math.ceil(rest.y + 2.1 * r)), ring = [], inn = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const e = Math.hypot(x + .5 - rest.x, y + .5 - rest.y) / r; if (e > 1.5 && e < 2.1) ring.push(g[y * w + x]); else if (e < 0.7) inn.push(g[y * w + x]); }
    if (ring.length < 20 || inn.length < 8) return null;
    ring.sort((a, b) => a - b); inn.sort((a, b) => a - b); const bg = ring[ring.length >> 1], hi = inn[Math.floor(inn.length * 0.8)], c = hi - bg; if (Math.abs(c) < 35) return null;
    let a = 0, sx = 0, sy = 0, lo = 1e9, up = -1;
    for (let y = y0; y <= y1; y++) { let l = null, m = null; // each row's outer edges, to a fraction of a pixel
      const v = x => (g[y * w + x] - bg) / c, in_ = x => Math.hypot(x + .5 - rest.x, y + .5 - rest.y) < 1.4 * r;
      for (let x = x0 + 1; x <= x1; x++) if (in_(x) && v(x) >= 0.5 && v(x - 1) < 0.5) { l = x + .5 - (v(x) - 0.5) / (v(x) - v(x - 1)); break; }
      for (let x = x1 - 1; x >= x0; x--) if (in_(x) && v(x) >= 0.5 && v(x + 1) < 0.5) { m = x + .5 + (v(x) - 0.5) / (v(x) - v(x + 1)); break; }
      if (l == null || m == null || m <= l) continue; a += m - l; sx += (m - l) * (l + m) / 2; sy += (m - l) * (y + .5); lo = Math.min(lo, y); up = Math.max(up, y); }
    if (!a) return null; const d = Math.sqrt(4 * a / Math.PI), x = sx / a, y = sy / a, tall = up - lo + 1;
    return Math.abs(d / rest.d - 1) < 0.2 && Math.hypot(x - rest.x, y - rest.y) < 0.2 * rest.d && Math.abs(tall / d - 1) < 0.15 ? { x, y, d } : null;
  }

  const api = { outline, plane, hues, pickPlane, background, blobs, track, refine, shift, wander, steady, align, warp, move };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Tracker = api;
})(typeof self !== 'undefined' ? self : this);
