/* Finds the resting ball and the moment of the kick without any taps.
   A ball about to be kicked is a small round thing that sits still and is then gone for good, leaving
   the ground behind it in view. Comparing the picture just before and well after a moment shows it
   cleanly, whatever the ground looks like. Works on small colour frames. */
(function (root) {
  'use strict';
  const T = typeof module !== 'undefined' && module.exports ? require('./tracker.js') : root.Tracker;

  const SURE = 1.05; // score of a find that needs no second opinion
  function middle(frames, idx, N, spread) { // per-value median of a few frames, and how much each value moved
    const n = idx.length, F = idx.map(i => frames[i].p), out = new Uint8Array(N), a = new Uint8Array(n);
    for (let p = 0; p < N; p++) { for (let i = 0; i < n; i++) { const v = F[i][p]; let j = i; while (j > 0 && a[j - 1] > v) { a[j] = a[j - 1]; j--; } a[j] = v; } out[p] = a[n >> 1]; if (spread) spread[p] = a[n - 1 - (n > 4 ? 1 : 0)] - a[n > 4 ? 1 : 0]; }
    return out;
  }
  // Which pixels are the ball: they differ from the bare ground, and are not just the ground in shadow
  function differs(A, B, i, thr) {
    const r = A[i], g = A[i + 1], b = A[i + 2], R = B[i], G = B[i + 1], Q = B[i + 2], e = Math.abs(r - R) + Math.abs(g - G) + Math.abs(b - Q); if (e < thr) return 0;
    const k = (r * R + g * G + b * Q) / (R * R + G * G + Q * Q + 1); if (k > 0.35 && k < 1 && Math.hypot(r - k * R, g - k * G, b - k * Q) < 7 + 0.03 * (R + G + Q)) return 0;
    return e;
  }
  function rounds(on, w, h, dMin, dMax) { // round patches of the mask
    const seen = new Uint8Array(w * h), stack = new Int32Array(w * h), L = new Int32Array(h), R = new Int32Array(h), out = [];
    for (let p0 = 0; p0 < on.length; p0++) {
      if (!on[p0] || seen[p0]) continue; let sp = 0, n = 0, sum = 0, x0 = w, x1 = 0, y0 = h, y1 = 0; const rows = new Map(); stack[sp++] = p0; seen[p0] = 1;
      while (sp) { const p = stack[--sp], x = p % w, y = (p - x) / w; n++; sum += on[p]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; const r = rows.get(y); if (r) { if (x < r[0]) r[0] = x; if (x > r[1]) r[1] = x; } else rows.set(y, [x, x]);
        for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const X = x + u, Y = y + v; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = Y * w + X; if (on[q] && !seen[q]) { seen[q] = 1; stack[sp++] = q; } } }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1; if (bw < dMin * 0.7 || bh < dMin * 0.7 || bw > dMax * 1.3 || bh > dMax * 1.3) continue;
      let a = 0, sx = 0, sy = 0; for (const [y, [l, r]] of rows) { const c = r - l + 1; a += c; sx += c * (l + r) / 2; sy += c * y; }
      const d = Math.sqrt(4 * a / Math.PI), fill = a / (bw * bh), flat = bw / bh; if (d < dMin || d > dMax || flat < 0.7 || flat > 1.4 || fill < 0.62 || n < 0.45 * a) continue;
      const box = Math.sqrt(bw * bh); out.push({ x: sx / a + 0.5, y: sy / a + 0.5, d: (d + box) / 2, round: 1 - Math.min(1, 2.5 * Math.abs(fill - 0.785) + 0.9 * Math.abs(Math.log(flat)) + 0.4 * (1 - n / a)), c: sum / n });
    }
    return out;
  }
  /* frames: [{t, p}] with p = colour bytes (stride 3 or 4), evenly spaced at about 15 a second.
     Returns likely balls, best first: {x, y, d, t} with t about when it left. */
  function findBalls(frames, w, h, stride) {
    const n = frames.length, dt = n > 1 ? (frames[n - 1].t - frames[0].t) / (n - 1) : 1, N = w * h, all = []; if (n < 8) return [];
    const k = s => Math.max(1, Math.round(s / dt)), long = Math.max(w, h), dMin = Math.max(5, 0.008 * long), dMax = 0.12 * long;
    const pick = (a, b) => { a = Math.max(0, a); b = Math.min(n - 1, b); const L = []; for (let j = 0; j < 7 && b >= a; j++) { const i = Math.round(a + (b - a) * j / 6); if (L[L.length - 1] !== i) L.push(i); } return L; };
    for (let i = k(0.2); i < n - k(0.35); i += k(0.13)) {
      const A = pick(i - k(0.7), i - k(0.13)), B = pick(i + k(0.35), i + k(1.5)); if (A.length < 2 || B.length < 3) continue;
      const sA = new Uint8Array(N * stride), a = middle(frames, A, N * stride, sA), b = middle(frames, B, N * stride), on = new Float32Array(N);
      for (let p = 0, q = 0; p < N; p++, q += stride) if (sA[q] + sA[q + 1] + sA[q + 2] < 90) on[p] = differs(a, b, q, 48);
      for (const c of rounds(on, w, h, dMin, dMax)) all.push({ ...c, t: (frames[i].t + frames[i - 1].t) / 2, i, s: c.round * Math.min(1, c.c / 150) });
    }
    const groups = [];
    for (const c of all) { const g = groups.find(g => Math.hypot(g.x - c.x, g.y - c.y) < 0.35 * g.d && Math.abs(Math.log(g.d / c.d)) < 0.4); if (g) { g.L.push(c); if (c.s > g.s) Object.assign(g, { x: c.x, y: c.y, d: c.d, s: c.s }); } else groups.push({ x: c.x, y: c.y, d: c.d, s: c.s, L: [c] }); }
    // something that is also seen moving in the same spot over a long stretch is less like a ball that left once
    return groups.map(g => { // only the run of moments around the clearest one: a phone that pans can leave stray matches elsewhere
      g.L.sort((p, q) => p.t - q.t); let m = g.L.reduce((b, c, i) => c.s > g.L[b].s ? i : b, 0), l = m, r = m; while (l > 0 && g.L[l].t - g.L[l - 1].t < 0.3) l--; while (r < g.L.length - 1 && g.L[r + 1].t - g.L[r].t < 0.3) r++; g.L = g.L.slice(l, r + 1);
      const ts = g.L.map(c => c.t), good = g.L.slice().sort((p, q) => q.s - p.s).slice(0, 3); return { x: g.x, y: g.y, d: good.reduce((s, c) => s + c.d, 0) / good.length, t: Math.max(...ts), t0: Math.min(...ts), score: g.s + 0.12 * Math.min(3, g.L.length - 1) }; }).filter(g => g.score > 0.3).sort((p, q) => q.score - p.score).slice(0, 5);
  }

  /* Round things whose colour differs from the ground all the way round, in one picture: a ball by its looks alone */
  function rounded(p, w, h, stride) {
    const long = Math.max(w, h), all = [], ways = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15].map(i => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]);
    for (let d = Math.max(6, 0.01 * long); d < 0.09 * long; d *= 1.15) {
      const r = d / 2, st = Math.max(1, Math.round(d / 8)), a = 0.78 * r, b = 1.3 * r + 0.6, off = q => ways.map(([c, s]) => (Math.round(q * s) * w + Math.round(q * c)) * stride), In = off(a), Out = off(b), m = Math.ceil(b + 1);
      for (let y = Math.max(m, Math.ceil(0.3 * h)); y < h - m; y += st) for (let x = m; x < w - m; x += st) {
        const o = (y * w + x) * stride; let bad = 0; for (let i = 0; i < 4; i++) { const u = o + In[i], v = o + Out[i]; if (Math.abs(p[u] - p[v]) + Math.abs(p[u + 1] - p[v + 1]) + Math.abs(p[u + 2] - p[v + 2]) < 20) bad++; } if (bad > 1) continue;
        let R = 0, G = 0, B = 0, RR = 0; for (let i = 0; i < 16; i++) { const v = o + Out[i], r = p[v], g = p[v + 1], c = p[v + 2]; R += r; G += g; B += c; RR += r * r + g * g + c * c; } R /= 16; G /= 16; B /= 16; const sd = Math.sqrt(Math.max(0, RR / 16 - R * R - G * G - B * B)); if (sd > 45) continue; // plain ground around it
        let n = 0, sum = 0; const T = Math.max(26, 1.5 * sd); for (let i = 0; i < 16; i++) { const u = o + In[i], e = Math.hypot(p[u] - R, p[u + 1] - G, p[u + 2] - B); if (e > T) n++; sum += Math.min(e, 120); if (i - n > 2) break; }
        if (n >= 13) all.push({ x: x + 0.5, y: y + 0.5, d, s: (n / 16) ** 3 * Math.min(1, sum / 16 / 90) * (1 - sd / 90) }); } }
    all.sort((u, v) => v.s - u.s); const out = []; for (const c of all) { const o = out.find(o => c.d > 1.5 * o.d && Math.hypot(o.x - c.x, o.y - c.y) + o.d / 2 < 0.62 * c.d); if (o && c.s > 0.55 * (o.s0 || o.s)) { Object.assign(o, { x: c.x, y: c.y, d: c.d, s0: o.s0 || o.s }); continue; } // a patch on the ball, and then the ball
      if (out.every(o => Math.hypot(o.x - c.x, o.y - c.y) > 0.6 * Math.max(o.d, c.d))) out.push(c); if (out.length >= 12) break; } return out;
  }
  /* The same answer as findBalls, by shape and colour: round things that sit still for a while and then leave.
     Slower to be sure, but it copes with a phone that moves and a kicker who stays in the way. */
  function byLooks(frames, w, h, stride) {
    const n = frames.length, out = []; if (n < 8) return out; const dt = (frames[n - 1].t - frames[0].t) / (n - 1), k = Math.max(1, Math.round(0.35 / dt));
    for (let i = 0; i < n - k; i += k) for (const c of rounded(frames[i].p, w, h, stride)) {
      const l = leaves(frames, w, h, stride, { ...c, t0: frames[i].t + 0.25 + dt / 2 }), t = frames[l.i].t; if (t - frames[i].t < 0.15 || frames[n - 1].t - t < 0.3) continue; // never moved, or never left
      const x = c.x + l.dx, y = c.y + l.dy, g = out.find(g => Math.abs(g.t - t) < 0.2 && Math.hypot(g.x - x, g.y - y) < 0.5 * g.d); if (g) { g.n++; g.first ||= i === 0; if (c.s > g.s) Object.assign(g, { s: c.s, d: c.d }); } else out.push({ x, y, d: c.d, s: c.s, n: 1, t, t0: t, first: i === 0 }); }
    // a foot can stand still and leave too, but the ball is mostly there from the start
    return out.map(g => ({ x: g.x, y: g.y, d: g.d, t: g.t, t0: g.t0, score: 0.25 + 0.6 * g.s + 0.05 * Math.min(4, g.n) + (g.first ? 0.12 : 0), looks: true })).filter(g => g.score > 0.5).sort((a, b) => b.score - a.score).slice(0, 5);
  }

  /* Both ways together. The slower one is only asked when the first is not sure. */
  function search(frames, w, h, stride) {
    const A = findBalls(frames, w, h, stride); if (A.length && A[0].score > SURE && (A.length < 2 || A[0].score - A[1].score > 0.1)) return A;
    const L = byLooks(frames, w, h, stride); for (const b of L) { const a = A.find(a => Math.abs(a.t - b.t) < 0.45 && Math.hypot(a.x - b.x, a.y - b.y) < 0.6 * Math.max(a.d, b.d)); if (a) { if (b.d > 1.4 * a.d && a.score < 0.7) a.d = b.d; a.score += 0.4 * b.score + 0.05; a.both = true; // a weak find may have been only a patch of the ball
      } else A.push(b); }
    for (const a of A) if (!a.both && !a.looks) a.score *= 0.85; // seen by one way only
    return A.sort((a, b) => b.score - a.score).slice(0, 5);
  }

  /* Last frame in which the ball still sits at c, from all frames near the time it left. The place is
     followed as the phone drifts. Returns {i, x, y}: the frame's index and where the ball is then. */
  function leaves(frames, w, h, stride, c) {
    const r = Math.max(3, Math.round(0.45 * c.d)), st = Math.max(1, Math.round(r / 7)), at = (f, x, y, ref) => { let e = 0, n = 0, m = 0; for (let v = -r; v <= r; v += st) for (let u = -r; u <= r; u += st) { if (u * u + v * v > r * r) continue; const o = ref[m++], X = x + u, Y = y + v; if (!o || X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = (Y * w + X) * stride; e += Math.abs(f.p[q] - o[0]) + Math.abs(f.p[q + 1] - o[1]) + Math.abs(f.p[q + 2] - o[2]); n++; } return n ? e / n : 999; };
    let k = frames.findIndex(f => f.t > c.t0 - 0.25); if (k < 0) k = 0; let x = Math.round(c.x), y = Math.round(c.y); const ref = [], f0 = frames[k];
    for (let v = -r; v <= r; v += st) for (let u = -r; u <= r; u += st) { if (u * u + v * v > r * r) continue; const X = x + u, Y = y + v; if (X < 0 || Y < 0 || X >= w || Y >= h) { ref.push(null); continue; } const q = (Y * w + X) * stride; ref.push([f0.p[q], f0.p[q + 1], f0.p[q + 2]]); }
    let last = { i: k, x, y }, gone = 0;
    for (let i = k + 1; i < frames.length; i++) { let b = 1e9, bx = 0, by = 0; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const e = at(frames[i], last.x + u, last.y + v, ref) + 0.5 * (Math.abs(u) + Math.abs(v)); if (e < b) { b = e; bx = u; by = v; } }
      if (b < 42) { last = { i, x: last.x + bx, y: last.y + by }; gone = 0; } else if (frames[i].t - frames[last.i].t > 0.45) break; }
    return { ...last, dx: last.x - x, dy: last.y - y };
  }
  const api = { search, findBalls, byLooks, rounded, leaves, differs, rounds };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Finder = api;
})(typeof self !== 'undefined' ? self : this);
