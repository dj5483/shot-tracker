/* Finds the goal in a picture without any taps.
   Three clues are weighed together: the mesh (a small pattern that repeats both across and down), the frame
   (thin lines of one colour, darker or lighter than both sides), and the ball. The ball's size in the picture
   says how far the phone was, and both stand on the same ground, so only some places and sizes make sense.
   The frame may bow or sag a little: training nets do. */
(function (root) {
  'use strict';
  function integral(a, w, h, S) { S = S || new Float64Array((w + 1) * (h + 1)); for (let y = 0; y < h; y++) { let r = 0; for (let x = 0; x < w; x++) { r += a[y * w + x]; S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + r; } } return S; }
  const clip = (v, a, b) => v < a ? a : v > b ? b : v;

  /* How mesh-like each 8 px cell is: 0 for plain or random texture, near 1 for a net. */
  function mesh(g, W, H) {
    const HP = 7, WIN = 28, step = 8, I = integral(g, W, H), n = W * H, hi = new Float32Array(n), box = (S, x0, y0, x1, y1) => S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0];
    for (let y = 0; y < H; y++) { const y0 = Math.max(0, y - HP), y1 = Math.min(H, y + HP + 1); for (let x = 0; x < W; x++) { const x0 = Math.max(0, x - HP), x1 = Math.min(W, x + HP + 1); hi[y * W + x] = clip(g[y * W + x] - box(I, x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0)), -40, 40); } }
    const w = Math.floor(W / step), h = Math.floor(H / step), P = new Float32Array(n), S = I, E = new Float32Array(w * h), out = new Float32Array(w * h).fill(1);
    const at = (i, j, dx, dy) => { const cx = i * step + 4, cy = j * step + 4, x0 = Math.max(0, cx - WIN), y0 = Math.max(0, cy - WIN), x1 = Math.min(W - dx, cx + WIN), y1 = Math.min(H - dy, cy + WIN); return box(S, x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0)); };
    for (let i = 0; i < n; i++) P[i] = hi[i] * hi[i]; integral(P, W, H, S); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) E[j * w + i] = at(i, j, 0, 0);
    for (const down of [0, 1]) { // the pattern compared with itself moved by L: it falls apart, then matches again one mesh further on
      const low = new Float32Array(w * h).fill(1), rise = new Float32Array(w * h);
      for (let L = 2; L <= 28; L++) { const dx = down ? 0 : L, dy = down ? L : 0, o = dy * W + dx; P.fill(0); for (let y = 0; y < H - dy; y++) for (let x = y * W, e = x + W - dx; x < e; x++) P[x] = hi[x] * hi[x + o]; integral(P, W, H, S);
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { if (i * step + 4 > W - dx - 14 || j * step + 4 > H - dy - 14) continue; const k = j * w + i, r = at(i, j, dx, dy) / (E[k] + 4); if (L > 3 && r > 0 && r - low[k] > rise[k]) rise[k] = r - low[k]; if (r < low[k]) low[k] = r; } }
      for (let k = 0; k < out.length; k++) out[k] = Math.min(out[k], rise[k]);
    }
    return { m: out, w, h, step };
  }

  /* Thin lines, upright (v) and level (h), as [dark, light] maps from 0 to 1 */
  function lines(a, w, h) {
    const I = integral(a, w, h), box = (x0, y0, x1, y1) => I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0], out = {}, L = 5;
    for (const dir of ['v', 'h']) { const D = new Float32Array(w * h), B = new Float32Array(w * h);
      for (const c of [1, 2, 4, 8]) { const s = Math.max(2, c); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let C, P, Q;
        if (dir === 'v') { const x0 = x - (c >> 1), y0 = Math.max(0, y - L), y1 = Math.min(h, y + L + 1), n = y1 - y0; if (x0 - s - 1 < 0 || x0 + c + s + 1 > w) continue; C = box(x0, y0, x0 + c, y1) / (n * c); P = box(x0 - s - 1, y0, x0 - 1, y1) / (n * s); Q = box(x0 + c + 1, y0, x0 + c + s + 1, y1) / (n * s); }
        else { const y0 = y - (c >> 1), x0 = Math.max(0, x - L), x1 = Math.min(w, x + L + 1), n = x1 - x0; if (y0 - s - 1 < 0 || y0 + c + s + 1 > h) continue; C = box(x0, y0, x1, y0 + c) / (n * c); P = box(x0, y0 - s - 1, x1, y0 - 1) / (n * s); Q = box(x0, y0 + c + 1, x1, y0 + c + s + 1) / (n * s); }
        const d = Math.min(P, Q) - C, b = C - Math.max(P, Q), i = y * w + x; if (d > D[i]) D[i] = d; if (b > B[i]) B[i] = b; } }
      for (const m of [D, B]) for (let i = 0; i < m.length; i++) m[i] = m[i] / (m[i] + 15); // a post stands out more than the strings do
      out[dir] = [D, B]; }
    return out;
  }
  function spread(M, w, h, r, dir) { // lets a line be up to r px away from where it is looked for, at a small price
    const o = new Float32Array(w * h), k1 = dir === 'v' ? 1 : w;
    for (let k = -r; k <= r; k++) { const f = 1 - 0.35 * Math.abs(k) / r, x0 = dir === 'v' ? Math.max(0, -k) : 0, x1 = dir === 'v' ? Math.min(w, w - k) : w, y0 = dir === 'v' ? 0 : Math.max(0, -k), y1 = dir === 'v' ? h : Math.min(h, h - k);
      for (let y = y0; y < y1; y++) for (let x = y * w + x0, e = y * w + x1; x < e; x++) { const v = M[x + k * k1] * f; if (v > o[x]) o[x] = v; } }
    return o;
  }
  function along(M, w, h, ax, ay, bx, by, n) { let s = 0; const dx = (bx - ax) / n, dy = (by - ay) / n; for (let i = 0; i <= n; i++) { const x = (ax + dx * i + 0.5) | 0, y = (ay + dy * i + 0.5) | 0; if (x >= 0 && y >= 0 && x < w && y < h) s += M[y * w + x]; } return s / (n + 1); }

  /* p: colour bytes (stride 4) of a W x H picture. ball: {x, y, d} in the same pixels and r in metres.
     sizes: likely goals [{w, h}] in metres. Returns {corners, goal, score} or null. */
  function find(p, W, H, ball, sizes, dbg) {
    const w = W >> 1, h = H >> 1, g = new Float32Array(W * H); for (let i = 0; i < g.length; i++) g[i] = 0.299 * p[4 * i] + 0.587 * p[4 * i + 1] + 0.114 * p[4 * i + 2];
    const a = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = 2 * y * W + 2 * x; a[y * w + x] = (g[q] + g[q + 1] + g[q + W] + g[q + W + 1]) / 4; }
    const R = lines(a, w, h), M = mesh(g, W, H), MI = integral(M.m, M.w, M.h), wide = [4, 8, 14].map(r => ({ v: R.v.map(m => spread(m, w, h, r, 'v')), h: R.h.map(m => spread(m, w, h, r, 'h')) }));
    const part = (x0, y0, x1, y1) => { x0 = clip(Math.round(x0 / 4), 0, M.w); x1 = clip(Math.round(x1 / 4), 0, M.w); y0 = clip(Math.round(y0 / 4), 0, M.h); y1 = clip(Math.round(y1 / 4), 0, M.h); const n = Math.max(0, x1 - x0) * Math.max(0, y1 - y0), k = M.w + 1; return n ? [MI[y1 * k + x1] - MI[y0 * k + x1] - MI[y1 * k + x0] + MI[y0 * k + x0], n] : [0, 0]; };
    const f = 0.77 * Math.max(w, h), by = ball.y / 2, bx = ball.x / 2, Db = f * 4 * ball.r / ball.d;
    // the corners of a goal of size G, hp px tall, foot at yb, middle at xc, turned by yaw; null if it can't be there
    function place(G, hp, yb, xc, yaw, roll = 0) {
      const Z = f * G.h / hp, eye = (by - yb) / f / (1 / Db - 1 / Z); if (Z < Db * 1.1 || !(eye > 0.2 && eye < 3.2)) return null;
      const hy = yb - f * eye / Z, c = G.w / 2 * Math.cos(yaw), s = G.w / 2 * Math.sin(yaw), z1 = Z - s, z2 = Z + s; if (z1 < Db * 0.9 || z2 < Db * 0.9) return null;
      const X = (xc - w / 2) * Z / f, x1 = w / 2 + f * (X - c) / z1, x2 = w / 2 + f * (X + c) / z2, y1 = hy + f * eye / z1, y2 = hy + f * eye / z2, t1 = y1 - f * G.h / z1, t2 = y2 - f * G.h / z2;
      if (x1 < 2 || x2 > w - 2 || x2 - x1 < 0.05 * w || t1 < 1 || t2 < 1 || y1 > h || y2 > h) return null;
      const away = Math.hypot(X - (bx - w / 2) * Db / f, Z - Db) / G.w; // people shoot from a few goal widths out
      const q = [x1, y1, x2, y2, x2, t2, x1, t1]; if (roll) { const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, C = Math.cos(roll), S = Math.sin(roll); for (let i = 0; i < 8; i += 2) { const u = q[i] - cx, v = q[i + 1] - cy; q[i] = cx + C * u - S * v; q[i + 1] = cy + S * u + C * v; } }
      return { q, prior: 0.5 * (roll / 0.05) ** 2 + 0.25 * ((eye - 1.4) / 0.7) ** 2 + 0.15 * (yaw / 0.4) ** 2 + 0.3 * (Math.log(away / 2.2) / 0.6) ** 2 };
    }
    function rate(c, hp, n, floor) {
      const q = c.q, D = wide[hp < 70 ? 0 : hp < 140 ? 1 : 2]; let best = -1;
      for (const k of [0, 1]) { const l = along(D.v[k], w, h, q[6], q[7], q[0], q[1], n); if (l < floor) continue; const r = along(D.v[k], w, h, q[4], q[5], q[2], q[3], n); if (r < floor) continue;
        const t = along(D.h[k], w, h, q[6], q[7], q[4], q[5], n), b = along(D.h[k], w, h, q[0], q[1], q[2], q[3], n), s = 1.2 * Math.min(l, r) + 0.4 * (l + r) + 0.9 * t + 0.25 * b; if (s > best) { best = s; c.k = k; c.parts = [l, r, t, b]; } }
      if (best < 0) return -9;
      const x1 = q[0], x2 = q[2], top = (q[5] + q[7]) / 2, foot = (q[1] + q[3]) / 2, u = x2 - x1, v = foot - top, i = part(x1 + 0.08 * u, top + 0.12 * v, x2 - 0.08 * u, foot - 0.08 * v), o = part(x1 - 0.35 * u, top - 0.25 * v, x2 + 0.35 * u, foot + 0.15 * v), e = part(x1 - 0.05 * u, top - 0.05 * v, x2 + 0.05 * u, foot + 0.05 * v);
      const strips = [0, 1, 2, 3].map(k => part(x1 + (0.06 + 0.22 * k) * u, top + 0.12 * v, x1 + (0.28 + 0.22 * k) * u, foot - 0.08 * v)).map(z => z[1] ? z[0] / z[1] : 0).sort((x, y) => x - y);
      const m = Math.min(i[0] / Math.max(1, i[1]), (strips[0] + strips[1] + strips[2]) / 3 + 0.02), out = [part(x1 - 0.3 * v, top + 0.1 * v, x1 - 0.08 * v, foot - 0.1 * v), part(x2 + 0.08 * v, top + 0.1 * v, x2 + 0.3 * v, foot - 0.1 * v)].map(z => z[1] ? z[0] / z[1] : 0);
      c.mesh = m - (o[0] - e[0]) / Math.max(1, o[1] - e[1]); c.stops = m - Math.max(...out); // the mesh ends at both posts
      return best + 2.2 * Math.max(-0.1, c.mesh) + 2 * clip(c.stops, -0.15, 0.3) - c.prior;
    }
    // is the frame one colour all the way round? Follows the line itself, and returns 0 (patchy) to 1 (even)
    function even(c, hp) {
      const q = c.q, r = hp < 70 ? 4 : hp < 140 ? 8 : 14, L = [];
      for (const [dir, ax, ay, ex, ey] of [['v', q[6], q[7], q[0], q[1]], ['v', q[4], q[5], q[2], q[3]], ['h', q[6], q[7], q[4], q[5]]]) for (let i = 1; i < 16; i++) { const x = Math.round(ax + (ex - ax) * i / 16), y = Math.round(ay + (ey - ay) * i / 16), m = R[dir][c.k]; let b = 0.15, at = -1;
        for (let k = -r; k <= r; k++) { const X = dir === 'v' ? x + k : x, Y = dir === 'v' ? y : y + k; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const s = m[Y * w + X] * (1 - 0.35 * Math.abs(k) / r); if (s > b) { b = s; at = Y * w + X; } }
        if (at >= 0) { const X = at % w, Y = (at - X) / w, o = 4 * (2 * Y * W + 2 * X); L.push([p[o], p[o + 1], p[o + 2]]); } }
      if (L.length < 20) return 0; const mid = [0, 1, 2].map(j => L.map(v => v[j]).sort((x, y) => x - y)[L.length >> 1]), far = L.map(v => Math.hypot(v[0] - mid[0], v[1] - mid[1], v[2] - mid[2])).sort((x, y) => x - y);
      return Math.exp(-far[Math.floor(far.length * 0.6)] / 40) * L.length / 45;
    }
    // The top bar of a pop-up net sags, so follow its curve to find how high its two ends really are
    function bent(q0, hp) {
      const M = wide[0].h[0], worth = (l, r, sag) => { let s = 0; for (let i = 0; i <= 30; i++) { const e = i / 30, x = Math.round(q0[6] + (q0[4] - q0[6]) * e), y = Math.round(l + (r - l) * e + sag * 4 * e * (1 - e)); if (x >= 0 && y >= 0 && x < w && y < h) s += M[y * w + x]; } return s / 31 - 0.02 * sag / (0.03 * hp); };
      const start = worth(q0[7], q0[5], 0); let top = start, best = [q0[7], q0[5]];
      for (let l = -0.12 * hp; l <= 0.04 * hp; l++) for (let r = -0.12 * hp; r <= 0.04 * hp; r++) for (let sag = 0; sag <= 0.14 * hp; sag += 1.5) { const s = worth(q0[7] + l, q0[5] + r, sag); if (s > top) { top = s; best = [q0[7] + l, q0[5] + r]; } }
      if (top < start + 0.08) return q0; const q = q0.slice(); q[7] = best[0]; q[5] = best[1]; return q;
    }
    // White goals are measured between the inner edges of the posts, so move in by half a post. Pop-up nets go by their whole frame.
    function inner(q, hp) {
      const half = (ax, ay, bx, by, ux, uy) => { const L = [], r = Math.max(3, Math.round(0.05 * hp)), at = (x, y) => g[clip(Math.round(2 * y), 0, H - 1) * W + clip(Math.round(2 * x), 0, W - 1)];
        for (let i = 2; i < 23; i++) { const x = ax + (bx - ax) * i / 24, y = ay + (by - ay) * i / 24; let top = -1, m = 0; for (let k = -r; k <= r; k += 0.5) { const v = (at(x + k * ux, y + k * uy) + at(x + k * ux + uy, y + k * uy + ux) + at(x + k * ux - uy, y + k * uy - ux)) / 3 - 2 * Math.abs(k); if (v > top) { top = v; m = k; } }
          const far = at(x + (m + 0.09 * hp) * ux, y + (m + 0.09 * hp) * uy), peak = at(x + m * ux, y + m * uy), mid = (far + peak) / 2; if (peak - far < 25) continue; let k = m; while (k < m + 0.09 * hp && at(x + k * ux, y + k * uy) > mid) k += 0.25; L.push(k); }
        return L.length < 8 ? 0 : clip(L.sort((x, y) => x - y)[L.length >> 1], -0.04 * hp, 0.05 * hp); };
      const l = half(q[6], q[7], q[0], q[1], 1, 0), r = half(q[4], q[5], q[2], q[3], -1, 0), t = half(q[6], q[7], q[4], q[5], 0, 1); return [q[0] + l, q[1], q[2] - r, q[3], q[4] - r, q[5] + t, q[6] + l, q[7] + t];
    }
    sizes = sizes.filter((G, i) => !sizes.some((o, j) => j > i && Math.abs(o.w / o.h / (G.w / G.h) - 1) < 0.08 && Math.abs(Math.log(o.w / G.w)) < 0.3)); // goals of one shape look alike: one of them will do
    const all = [];
    for (const G of sizes) for (let hp = h * 0.09; hp < h * 0.65; hp *= 1.1) for (let yb = hp * 0.9; yb < h * 0.97; yb += Math.max(3, hp * 0.07)) for (const yaw of [-0.45, -0.22, 0, 0.22, 0.45]) for (let xc = w * 0.08; xc < w * 0.92; xc += Math.max(3, hp * 0.07)) {
      const c = place(G, hp, yb, xc, yaw); if (!c || c.prior > 1.6) continue; const s = rate(c, hp, 10, 0.3); if (s > 0.6) all.push({ s, at: [hp, yb, xc, yaw], G, q: c.q }); }
    all.sort((x, y) => y.s - x.s); const gap = (x, y) => { let s = 0; for (let i = 0; i < 8; i += 2) s = Math.max(s, Math.hypot(x[i] - y[i], x[i + 1] - y[i + 1])); return s / (x[2] - x[0]); }, top = [];
    for (const c of all) { if (top.every(t => t.G !== c.G || gap(t.q, c.q) > 0.12)) top.push(c); if (top.length >= 40) break; }
    for (const c of top) { // settle each one, then judge the colour of its frame
      let at = [...c.at, 0], s = -9, step = [0.05, 0.05 * at[0], 0.05 * at[0], 0.12, 0.02]; const go = v => { const q = place(c.G, ...v); return q ? [rate(q, v[0], 24, 0), q] : [-9]; }; let cur = go(at); s = cur[0];
      for (let k = 0; k < 4; k++) { for (let again = 0; again < 4; again++) { let moved = false; for (let i = 0; i < 5; i++) for (const e of [-1, 1]) { const v = at.slice(); v[i] = i ? v[i] + e * step[i] : v[0] * (1 + e * step[0]); const r = go(v); if (r[0] > s + 1e-4) { s = r[0]; at = v; cur = r; moved = true; } } if (!moved) break; } step = step.map(v => v / 2); }
      if (!cur[1]) { c.s = -9; continue; } Object.assign(c, cur[1], { at }); c.even = even(c, at[0]); c.s = s + 1.2 * c.even; }
    top.sort((x, y) => y.s - x.s); const b = top[0]; if (!b || b.s < 0) return null;
    const next = top.find(t => gap(b.q, t.q) > 0.2), lead = b.s - (next ? next.s : 0);
    const c = (b.k ? inner(b.q, b.at[0]) : bent(b.q, b.at[0])).map(v => v * 2); return { q: c, corners: { bl: [c[0], c[1]], br: [c[2], c[3]], tr: [c[4], c[5]], tl: [c[6], c[7]] }, goal: b.G, score: b.s, lead, even: b.even, mesh: b.mesh, parts: b.parts, ...(dbg ? { top, n: all.length } : {}) };
  }
  /* Looks at a few moments, since the kicker may stand in front of a post in one of them, until two agree.
     grab(t) gives {p, W, H}, times starts with the kick. Returns corners as they are at the kick, and whether two agreed. */
  async function locate(grab, times, ball, sizes, T) {
    const K = 3, small = ({ p, W, H }) => { const w = Math.floor(W / K), h = Math.floor(H / K), o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let v = 0; v < K; v++) for (let u = 0; u < K; u++) { const q = 4 * ((y * K + v) * W + x * K + u); s += 0.299 * p[q] + 0.587 * p[q + 1] + 0.114 * p[q + 2]; } o[y * w + x] = s / (K * K); } return [o, w, h]; };
    const move = (M, c) => { const q = T.move(M, c[0] / K, c[1] / K); return [q[0] * K, q[1] * K]; }, names = ['bl', 'br', 'tr', 'tl'], seen = []; let first = null;
    for (const t of times) {
      const F = await grab(t); if (!F) continue; let there = null, back = null, b = ball;
      if (!first) first = small(F); else { const s = small(F); there = T.align(first[0], s[0], s[1], s[2]); back = T.align(s[0], first[0], s[1], s[2]); if (!there || !back) continue; const q = move(there, [ball.x, ball.y]); b = { ...ball, x: q[0], y: q[1] }; }
      const r = find(F.p, F.W, F.H, b, sizes); if (!r) continue; r.t = t; if (back) for (const n of names) r.corners[n] = move(back, r.corners[n]);
      const C = r.corners, near = o => Math.max(...names.map(n => Math.hypot(o.corners[n][0] - C[n][0], o.corners[n][1] - C[n][1]))) < 0.05 * Math.abs(C.br[0] - C.bl[0]);
      const same = seen.find(near); if (same) { const b = r.score > same.score ? r : same; return { ...b, sure: sizes.length < 2 || b.lead > 0.1 }; } seen.push(r);
    }
    return seen.length ? { ...seen.sort((x, y) => y.score - x.score)[0], sure: false } : null;
  }
  const api = { find, locate, mesh, lines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Net = api;
})(typeof self !== 'undefined' ? self : this);
