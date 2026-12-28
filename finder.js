/* Finds the resting ball and the moment of the kick without any taps.
   A ball about to be kicked is a small round thing that sits still and is then gone for good, leaving
   the ground behind it in view. Comparing the picture just before and well after a moment shows it
   cleanly, whatever the ground looks like. Works on small colour frames. */
(function (root) {
  'use strict';
  const T = typeof module !== 'undefined' && module.exports ? require('./tracker.js') : root.Tracker;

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
  const api = { findBalls, leaves, differs, rounds };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Finder = api;
})(typeof self !== 'undefined' ? self : this);
