/* Shot engine: camera geometry, ball flight physics and least-squares fitting.
   Plain script: window.Engine in the page, module.exports in Node.
   World axes (metres): x runs right along the goal line from the left post, y runs from
   the shooter toward the goal (the goal line is y = 0), z is up. */
(function (root) {
  'use strict';
  const G = 9.81, MPH = 2.236936, FT = 3.28084;
  // Balls by size: radius from the middle of the legal circumference range, and mass, in metres and kg.
  const BALLS = { 5: { r: 0.1098, m: 0.43 }, 4: { r: 0.1031, m: 0.37 }, 3: { r: 0.0947, m: 0.32 }, 2: { r: 0.0849, m: 0.26 }, 1: { r: 0.0728, m: 0.2 } };
  // Air drag per metre: 0.5 * rho * Cd * A / m, with Cd about 0.25 for a fast size 5 ball.
  // The engine scales it for the ball in use.
  const LENS_SD = 0.09; // spread of phone main cameras at 1x in video, as a share
  const DRAG = 0.0133, SIDE_SD = 0.012, BACK_SD = 0.005;

  const dragOf = b => DRAG * (b.r * b.r / b.m) / (BALLS[5].r ** 2 / BALLS[5].m);

  /* ---------- linear algebra ---------- */
  function solveSym(A, b) { // Gaussian elimination with pivoting; b is a matrix of columns
    const n = A.length, m = b[0].length, M = A.map((r, i) => [...r, ...b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-14) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) {
        const f = M[r][c] / M[c][c];
        if (f) for (let k = c; k < n + m; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((r, i) => r.slice(n).map(v => v / r[i]));
  }

  function jacobian(fn, p, r0, steps) {
    return p.map((v, j) => {
      const q = p.slice(); q[j] = v + steps[j];
      const r = fn(q);
      return r.map((x, i) => (x - r0[i]) / steps[j]);
    });
  }

  function leastSquares(fn, p0, steps, iters = 60) {
    let p = p0.slice(), r = fn(p), cost = r.reduce((s, x) => s + x * x, 0), lam = 1e-2;
    const n = p.length;
    for (let it = 0; it < iters; it++) {
      const J = jacobian(fn, p, r, steps);
      const A = J.map(a => J.map(b => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }));
      const g = J.map(a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * r[i]; return [-s]; });
      let ok = false, gain = 0;
      for (let k = 0; k < 9; k++) {
        const D = A.map((row, i) => row.map((v, j) => i === j ? v * (1 + lam) + 1e-12 : v));
        const d = solveSym(D, g);
        if (d) {
          const q = p.map((v, i) => v + d[i][0]), rq = fn(q), c = rq.reduce((s, x) => s + x * x, 0);
          if (c < cost) { gain = (cost - c) / cost; p = q; r = rq; cost = c; lam = Math.max(lam / 6, 1e-9); ok = true; break; }
        }
        lam *= 5;
      }
      if (!ok || gain < 1e-7) break;
    }
    const J = jacobian(fn, p, r, steps);
    const A = J.map((a, i) => J.map((b, j) => { let s = i === j ? 1e-12 : 0; for (let k = 0; k < a.length; k++) s += a[k] * b[k]; return s; }));
    const I = A.map((_, i) => A.map((_, j) => i === j ? 1 : 0));
    return { p, r, cost, cov: solveSym(A, I) };
  }

  function spread(fn, p, cov, steps) { // standard error of each entry of fn(p)
    const s0 = fn(p);
    const J = p.map((v, j) => { const q = p.slice(); q[j] += steps[j]; const s = fn(q); return s.map((x, i) => (x - s0[i]) / steps[j]); });
    return s0.map((_, i) => {
      let v = 0;
      for (let a = 0; a < p.length; a++) for (let b = 0; b < p.length; b++) v += J[a][i] * cov[a][b] * J[b][i];
      return Math.sqrt(Math.max(0, v));
    });
  }

  /* ---------- camera ---------- */
  // cam = [log(f / long side), yaw, pitch, roll, X, Y, Z]
  function makeCam(c, W, H) {
    const f = Math.exp(c[0]) * Math.max(W, H);
    const cy = Math.cos(c[1]), sy = Math.sin(c[1]), cp = Math.cos(c[2]), sp = Math.sin(c[2]), cr = Math.cos(c[3]), sr = Math.sin(c[3]);
    const fw = [sy * cp, cy * cp, sp], rt0 = [cy, -sy, 0];
    const dn0 = [sy * sp, cy * sp, -cp];
    const rt = rt0.map((v, i) => cr * v + sr * dn0[i]), dn = dn0.map((v, i) => cr * v - sr * rt0[i]);
    return { f, rt, dn, fw, pos: [c[4], c[5], c[6]], cx: W / 2, cy: H / 2 };
  }
  function project(k, P) {
    const d = [P[0] - k.pos[0], P[1] - k.pos[1], P[2] - k.pos[2]];
    const z = Math.max(0.05, d[0] * k.fw[0] + d[1] * k.fw[1] + d[2] * k.fw[2]);
    return [k.cx + k.f * (d[0] * k.rt[0] + d[1] * k.rt[1] + d[2] * k.rt[2]) / z,
      k.cy + k.f * (d[0] * k.dn[0] + d[1] * k.dn[1] + d[2] * k.dn[2]) / z, z];
  }
  function ray(k, u, v) {
    const a = (u - k.cx) / k.f, b = (v - k.cy) / k.f;
    return [0, 1, 2].map(i => a * k.rt[i] + b * k.dn[i] + k.fw[i]);
  }
  function onGoalPlane(k, u, v) {
    const d = ray(k, u, v), s = -k.pos[1] / d[1];
    return s > 0 ? [k.pos[0] + s * d[0], k.pos[2] + s * d[2]] : null;
  }

  /* ---------- flight ---------- */
  // s = {p:[x,y,z], v:[x,y,z], drag, side, back, ground}
  function fly(s, tEnd, dt = 0.008) {
    const hl = Math.hypot(s.v[0], s.v[1]) || 1, h = [s.v[1] / hl, -s.v[0] / hl, 0];
    const acc = v => {
      const n = Math.hypot(v[0], v[1], v[2]);
      if (s.ground) { // rolling or skidding: drag plus friction, no vertical motion
        const q = s.drag * n + (n > 0.1 ? s.back * 10 * G / n : 0);
        return [-q * v[0] - n * s.side * v[1], -q * v[1] + n * s.side * v[0], 0];
      }
      return [n * (-s.drag * v[0] - s.side * v[1] + s.back * (h[1] * v[2])),
        n * (-s.drag * v[1] + s.side * v[0] - s.back * (h[0] * v[2])),
        n * (-s.drag * v[2] + s.back * (h[0] * v[1] - h[1] * v[0])) - G];
    };
    const n = Math.min(900, Math.max(2, Math.ceil(tEnd / dt) + 1 || 2)), out = [];
    let p = s.p.slice(), v = s.v.slice();
    for (let i = 0; i < n; i++) {
      out.push([p[0], p[1], p[2], v[0], v[1], v[2]]);
      const a1 = acc(v), v2 = v.map((x, j) => x + a1[j] * dt / 2), a2 = acc(v2);
      p = p.map((x, j) => x + v2[j] * dt); v = v.map((x, j) => x + a2[j] * dt);
    }
    return { dt, n, at(t) {
      if (!(t > 0)) return out[0];
      const f = Math.min(t / dt, n - 1.0001), i = Math.floor(f), u = f - i, a = out[i], b = out[i + 1];
      const h00 = (1 + 2 * u) * (1 - u) * (1 - u), h10 = u * (1 - u) * (1 - u), h01 = u * u * (3 - 2 * u), h11 = u * u * (u - 1);
      return [0, 1, 2].map(j => h00 * a[j] + h10 * dt * a[j + 3] + h01 * b[j] + h11 * dt * b[j + 3]).concat([3, 4, 5].map(j => a[j] + (b[j] - a[j]) * u));
    }, first(test) { // first time the test turns true, linearly refined
      for (let i = 1; i < n; i++) { const b = test(out[i]); if (b > 0) { const a = test(out[i - 1]); return (i - 1 + (a >= 0 ? 0 : -a / (b - a))) * dt; } }
      return null;
    } };
  }

  /* ---------- fit with the goal in view ---------- */
  /* inp: W,H frame size; goal {w,h}; corners {bl,br,tr,tl} pixels; rest {x,y,d} ball before the kick;
     dist metres to goal line, distSd; tKick seconds; pts [{t,x,y,manual}] ; frame seconds between frames;
     ground true|false */
  const CAMSTEP = [1e-5, 1e-6, 1e-6, 1e-6, 1e-4, 1e-4, 1e-4];
  const GSTEPS = [...CAMSTEP, 1e-4, 1e-4, 1e-4, 1e-4, 1e-4, 1e-6, 1e-6, 1e-6, 1e-5];
  const FSTEPS = [...GSTEPS, 1e-4], SIZE_SD = 0.06, SIZE_BIAS = 0.05; // spread of one measured ball size, and of the error they share
  function shotOf(p, ground, R) {
    return { p: [p[7], p[8], R], v: [p[9], p[10], ground ? 0 : p[11]], drag: p[12], side: p[13], back: p[14], ground };
  }
  function cameraResiduals(c, inp) {
    const k = makeCam(c, inp.W, inp.H), u = Math.max(inp.W, inp.H) / 1920, g = inp.goal, C = inp.corners, r = [];
    [[C.bl, 0, 0], [C.br, g.w, 0], [C.tr, g.w, g.h], [C.tl, 0, g.h]].forEach(([q, x, z]) => {
      const a = project(k, [x, 0, z]); const e = 1.5 * u * (inp._loose || 1); r.push((a[0] - q[0]) / e, (a[1] - q[1]) / e);
    });
    // usual phone lens; eye height; roughly level. With no measured distance the lens matters more, so it is held closer.
    r.push((c[0] - Math.log(0.77)) / (inp.dist == null ? LENS_SD : 0.22), (c[6] - 1.8) / 4, c[3] / 0.2);
    if (inp.player) { // a person of known height: the feet fix where they stand, the head then fixes the scale
      const { feet, head, h } = inp.player, px = Math.hypot(head[0] - feet[0], head[1] - feet[1]), d = ray(k, feet[0], feet[1]), s = d[2] < -1e-4 ? -c[6] / d[2] : 200;
      const a = project(k, [k.pos[0] + s * d[0], k.pos[1] + s * d[1], h]);
      r.push(Math.max(-60, Math.min(60, (a[1] - head[1]) / (0.02 * px + 2 * u))));
    }
    return r;
  }
  function restResiduals(c, x, y, inp) {
    const k = makeCam(c, inp.W, inp.H), u = Math.max(inp.W, inp.H) / 1920, R = inp.ball.r, a = project(k, [x, y, R]);
    const D = k.f * 2 * R / a[2];
    return [(a[0] - inp.rest.x) / (1.2 * u), (a[1] - inp.rest.y) / (1.2 * u), (D - inp.rest.d) / (1.2 * u + 0.025 * inp.rest.d), ...(inp.dist == null ? [] : [(-y - inp.dist) / inp.distSd])];
  }
  function fitCamera(inp) {
    const C = inp.corners, w = Math.hypot(C.br[0] - C.bl[0], C.br[1] - C.bl[1]), long = Math.max(inp.W, inp.H);
    const mx = (C.bl[0] + C.br[0] + C.tl[0] + C.tr[0]) / 4, my = (C.bl[1] + C.br[1] + C.tl[1] + C.tr[1]) / 4;
    let best = null;
    for (const lf of [Math.log(0.6), Math.log(0.76), Math.log(1.3)]) for (const ang of [-0.9, -0.35, 0, 0.35, 0.9]) {
      const f = Math.exp(lf) * long, R = f * inp.goal.w * Math.cos(ang) / w;
      const cam = [inp.goal.w / 2 + R * Math.sin(ang), -R * Math.cos(ang), 1.6];
      const yaw = -ang - Math.atan((mx - inp.W / 2) / f), pitch = Math.atan2(inp.goal.h / 2 - 1.6, R) + Math.atan((my - inp.H / 2) / f);
      const c0 = [lf, yaw, pitch, 0, ...cam];
      const fn = p => cameraResiduals(p, inp).concat(restResiduals(p, p[7], p[8], inp));
      const s = leastSquares(fn, [...c0, inp.goal.w / 2, -(inp.dist ?? Math.max(4, R - f * 2 * inp.ball.r / inp.rest.d))], [...CAMSTEP, 1e-4, 1e-4], 40);
      if (!best || s.cost < best.cost) best = s;
    }
    // Training nets lean and bow, so their corners don't form a true upright rectangle. Trust them only as far as
    // they agree with each other, or that misfit would be taken for doubt about the ball's flight.
    if (!inp._loose && best.cost > 12 && best.cost <= 400) { const e = best.r.slice(0, 8).reduce((s, v) => s + v * v, 0); inp._loose = Math.min(6, Math.max(1, Math.sqrt(e / 3))); if (inp._loose > 1) { const c = best.cost; best = fitCamera(inp); best.raw = c; } }
    return best;
  }

  /* The first points after the kick are the least reliable: the foot, the leg or the ball's own
     shadow can be taken for the ball. If the plain fit leaves many points off the path, try again
     without the first few and keep the version that explains the most points. */
  function robust(fit, inp) {
    const count = r => { // points before the end of the flight that lie on the fitted path
      if (r.error) return [0, 1]; const L = r.all.filter(q => q.t > r.t0 + 0.2 * inp.frame && q.t <= r.end);
      return [L.filter(q => r.off(q) < 4).length, L.length]; };
    let best = fit(inp), [n, m] = count(best);
    const all = inp.pts.slice().sort((a, b) => a.t - b.t);
    if (best.error === 'corners' || !best.error && n > 0.93 * m && n > 0.75 * all.length) return best;
    for (const skip of [3, 6, 10, 15]) {
      if (all.length - skip < 8) break;
      const r = fit({ ...inp, pts: all.slice(skip) }); if (r.error) continue;
      r.all = all; const c = count(r); if (c[0] > n * 1.05 + 0.5) { best = r; [n, m] = c; }
    }
    if (best.error) return best;
    const keep = all.filter(q => q.t > best.t0 && (q.t > best.end || best.off(q) < 5));
    if (keep.length >= 6 && keep.length < all.length) { const r = fit({ ...inp, pts: keep }); if (!r.error && count(r)[0] >= n * 0.95) return r; }
    return best;
  }

  function fitGoalView(inp, useGround) {
    const cam = inp._cam || (inp._cam = fitCamera(inp));
    if (cam.cost > 400) return { error: 'corners' };
    const u = Math.max(inp.W, inp.H) / 1920, frame = inp.frame, ground = !!useGround, R = inp.ball.r, DR = dragOf(inp.ball);
    const all = inp.pts.filter(q => q.t > inp.tKick - 2.5 * frame).sort((a, b) => a.t - b.t);
    if (all.length < 6) return { error: 'few' };
    const sig = (q) => ((q.manual ? 1.5 : 1.2) * u + 0.35), big = q => Math.hypot(0.045, 1.2 * u / q.wide), size = all.some(q => q.wide), STEPS = size ? FSTEPS : GSTEPS;
    let use = all.slice(0, Math.max(6, Math.ceil(all.length * 0.45)));
    const k0 = makeCam(cam.p, inp.W, inp.H);
    // starting guesses: several speeds and lifts aimed at the last early point
    const resid = (p, list) => {
      const k = makeCam(p, inp.W, inp.H), s = shotOf(p, ground, R), t0 = p[15], F = fly(s, list[list.length - 1].t - t0 + 0.02);
      const r = cameraResiduals(p, inp).concat(restResiduals(p, p[7], p[8], inp));
      for (const q of list) {
        const a = project(k, F.at(q.t - t0)), sd = sig(q);
        let dx = (a[0] - q.x) / sd, dy = (a[1] - q.y) / sd; const m = Math.hypot(dx, dy);
        if (m > 3) { const w = Math.sqrt(6 * m - 9) / m; dx *= w; dy *= w; } // Huber: one bad point cannot steer the fit
        r.push(dx, dy);
        // the ball looks smaller as it flies off, which tells how far it has gone
        if (size && q.wide && !q.manual) { let e = (Math.log(k.f * 2 * R / a[2] / q.wide) - p[16]) / big(q); if (Math.abs(e) > 2) e = Math.sign(e) * Math.sqrt(4 * Math.abs(e) - 4); r.push(e); }
      }
      if (size) r.push(p[16] / (inp.sizeSd || SIZE_BIAS));
      const bs = ground ? 0.005 : 0; // friction term is centred on a light roll
      r.push((p[12] - DR) / (DR * 0.3), p[13] / SIDE_SD, (p[14] - bs) / BACK_SD, (t0 - inp.tKick - 0.4 * frame) / Math.max(1.2 * frame, 0.02), (ground ? p[11] : 0) / 1);
      return r;
    };
    let best = null;
    const e = use[use.length - 1], D = ray(k0, e.x, e.y);
    for (const sp of [10, 18, 28]) for (const el of ground ? [0] : [0.05, 0.3]) {
      const p0 = [cam.p[7], cam.p[8], R], s = (p0[1] + sp * (e.t - inp.tKick) - k0.pos[1]) / D[1], X = k0.pos[0] + s * D[0];
      const vx = (X - p0[0]) / Math.max(0.05, e.t - inp.tKick);
      const st = [...cam.p.slice(0, 9), Math.max(-20, Math.min(20, vx)), sp, sp * Math.tan(el), DR, 0, ground ? 0.005 : 0, inp.tKick, ...(size ? [0] : [])];
      const f = leastSquares(p => resid(p, use), st, STEPS, 25);
      if (!best || f.cost < best.cost) best = f;
    }
    let cross = null, land = null;
    for (let it = 0; it < 7; it++) {
      const F = fly(shotOf(best.p, ground, R), 3.5), t0 = best.p[15];
      cross = F.first(a => a[1]); land = ground ? null : F.first(a => a[3 + 2] < 0 ? R - a[2] : -1);
      const stop = Math.min(cross ?? 9, land ?? 9) + t0 - 0.2 * frame;
      // grow the window slowly, so that points after the net or a bounce never lead the fit
      const lim = Math.min(stop, use[use.length - 1].t + Math.max(4 * frame, 0.25 * (use[use.length - 1].t - t0)));
      const next = all.filter(q => q.t <= lim);
      if (next.length < 5) break;
      const same = next.length === use.length && next[next.length - 1] === use[use.length - 1];
      if (same && it > 0) break;
      use = next; best = leastSquares(p => resid(p, use), best.p, STEPS, 40);
    }
    // a second pass from other speeds, in case the short window led the fit to a wrong valley
    for (const m of [0.7, 1.4]) {
      const q = best.p.slice(); q[9] *= m; q[10] *= m;
      const f = leastSquares(p => resid(p, use), q, STEPS, 40);
      if (f.cost < best.cost - 0.01) best = f;
    }
    // set aside single points far off the path (a wrong blob or a slip of the finger), if they are few
    { const k = makeCam(best.p, inp.W, inp.H), F = fly(shotOf(best.p, ground, R), use[use.length - 1].t - best.p[15] + 0.05);
      const keep = use.filter(q => { const a = project(k, F.at(q.t - best.p[15])); return Math.hypot(a[0] - q.x, a[1] - q.y) < 5 * sig(q); });
      if (keep.length < use.length && keep.length >= Math.max(6, use.length * 0.75)) { use = keep; best = leastSquares(p => resid(p, use), best.p, STEPS, 40); } }
    // The last points may show the ball already held up by the net. Drop up to four if the rest then fit clearly better.
    for (let k = 0; k < 4 && use.length > 6 && best.cost > 1.5 * (best.r.length - best.p.length); k++) {
      const f = leastSquares(p => resid(p, use.slice(0, -1)), best.p, STEPS, 30), g = use.length > 7 ? leastSquares(p => resid(p, use.slice(0, -2)), f.p, STEPS, 30) : null;
      if (f.cost < best.cost - 8) { best = f; use = use.slice(0, -1); } else if (g && g.cost < best.cost - 16) { best = g; use = use.slice(0, -2); } else break;
    }
    const stats = p => {
      const s = shotOf(p, ground, R), F = fly(s, 3.5), v = s.v, hv = Math.hypot(v[0], v[1]);
      const tc = F.first(a => a[1]), tl = ground ? null : F.first(a => a[5] < 0 ? R - a[2] : -1);
      const te = tc ?? 3.4, a = F.at(te);
      const off = a[0] - (s.p[0] + (a[1] - s.p[1]) * v[0] / v[1]); // along the goal line, + is right
      return [Math.hypot(...v), Math.atan2(v[2], hv) * 180 / Math.PI, off, a[0], a[2], Math.hypot(a[3], a[4], a[5]), te, tl ?? 9, -s.p[1]];
    };
    const val = stats(best.p);
    const pr = [];
    { const k = makeCam(best.p, inp.W, inp.H), F = fly(shotOf(best.p, ground, R), use[use.length - 1].t - best.p[15] + 0.05);
      use.forEach(q => { const a = project(k, F.at(q.t - best.p[15])); pr.push(((a[0] - q.x) / sig(q)) ** 2 + ((a[1] - q.y) / sig(q)) ** 2); }); }
    const srt = pr.slice().sort((a, b) => a - b), med = Math.sqrt(srt[srt.length >> 1] / 1.386);
    const chi = Math.max(1, Math.sqrt(best.cost / Math.max(1, best.r.length - best.p.length)), med);
    const sd = best.cov ? spread(stats, best.p, best.cov, STEPS).map(x => x * chi) : val.map(() => Infinity);
    const bounced = !ground && val[7] < val[6] - 0.005;
    // The first points are the ones a foot or leg can spoil. If leaving them out changes the answer, the range must cover that.
    if (use.length > 9) { const f = leastSquares(p => resid(p, use.slice(3)), best.p, STEPS, 30); stats(f.p).forEach((v, i) => { const d = Math.abs(v - val[i]); if (d > sd[i]) sd[i] = Math.hypot(sd[i], d); }); }
    const Kc = makeCam(best.p, inp.W, inp.H), Fc = fly(shotOf(best.p, ground, R), 3.5), t0c = best.p[15];
    return { all, end: Math.min(val[6], val[7]) + t0c, off: q => { const a = project(Kc, Fc.at(q.t - t0c)); return Math.hypot(a[0] - q.x, a[1] - q.y) / sig(q); },
      view: 'goal', ground, R, p: best.p, cost: best.cost, chi, used: use, val, sd, bounced, cam: makeCam(best.p, inp.W, inp.H),
      reaches: !bounced && val[6] < 3.39, medPx: med * (1.2 * u + 0.35), t0: best.p[15], lastT: use[use.length - 1].t };
  }

  /* ---------- fit with a side view ---------- */
  // inp: W,H; ref {px, m, sd} known length in pixels and metres; rest; tKick; pts; frame
  function fitSide(inp) {
    const DR = dragOf(inp.ball), u = Math.max(inp.W, inp.H) / 1920, all = inp.pts.filter(q => q.t > inp.tKick - 2.5 * inp.frame).sort((a, b) => a.t - b.t);
    if (all.length < 6) return { error: 'few' };
    const S0 = inp.ref.px / inp.ref.m, dir = Math.sign(all[all.length - 1].x - inp.rest.x) || 1;
    // p = [x0, y0, along, up, drag, back, t0, log scale, tilt]
    const steps = [1e-3, 1e-3, 1e-4, 1e-4, 1e-6, 1e-6, 1e-5, 1e-6, 1e-6];
    const path = (p, T) => {
      const F = fly({ p: [0, 0, 0], v: [0, p[2], p[3]], drag: p[4], side: 0, back: p[5] }, T), S = S0 * Math.exp(p[7]), c = Math.cos(p[8]), s = Math.sin(p[8]);
      return { F, at(t) { const a = F.at(t), X = a[1] * S * dir, Y = -a[2] * S; return [p[0] + c * X - s * Y, p[1] + s * X + c * Y]; } };
    };
    const sig = 1.2 * u + 0.35;
    const resid = (p, list) => {
      const P = path(p, list[list.length - 1].t - p[6] + 0.02), r = [(p[0] - inp.rest.x) / (1.2 * u), (p[1] - inp.rest.y) / (1.2 * u)];
      for (const q of list) { const a = P.at(q.t - p[6]); let dx = (a[0] - q.x) / sig, dy = (a[1] - q.y) / sig; const m = Math.hypot(dx, dy); if (m > 3) { const w = Math.sqrt(6 * m - 9) / m; dx *= w; dy *= w; } r.push(dx, dy); }
      r.push((p[4] - DR) / (DR * 0.3), p[5] / BACK_SD, (p[6] - inp.tKick) / Math.max(2 * inp.frame, 0.03), p[7] / inp.ref.sd, p[8] / 0.02);
      return r;
    };
    let use = all.slice(0, Math.max(6, Math.ceil(all.length * 0.6))), best = null;
    for (const sp of [10, 18, 28]) for (const el of [0.05, 0.35]) {
      const f = leastSquares(p => resid(p, use), [inp.rest.x, inp.rest.y, sp, sp * el, DR, 0, inp.tKick, 0, 0], steps, 40);
      if (!best || f.cost < best.cost) best = f;
    }
    let land = null;
    for (let it = 0; it < 5; it++) {
      land = path(best.p, 3).F.first(a => a[5] < 0 ? -a[2] : -1);
      const next = all.filter(q => q.t - best.p[6] < (land ?? 9));
      if (next.length < 5 || next.length === use.length) break;
      use = next; best = leastSquares(p => resid(p, use), best.p, steps, 40);
    }
    { const P = path(best.p, use[use.length - 1].t - best.p[6] + 0.05), keep = use.filter(q => { const a = P.at(q.t - best.p[6]); return Math.hypot(a[0] - q.x, a[1] - q.y) < 5 * sig; });
      if (keep.length < use.length && keep.length >= Math.max(6, use.length * 0.75)) { use = keep; best = leastSquares(p => resid(p, use), best.p, steps, 40); } }
    const stats = p => [Math.hypot(p[2], p[3]), Math.atan2(p[3], p[2]) * 180 / Math.PI];
    const chi = Math.max(1, Math.sqrt(best.cost / Math.max(1, best.r.length - 9)));
    const sd = best.cov ? spread(stats, best.p, best.cov, steps).map(x => x * chi) : [Infinity, Infinity];
    const end = use[use.length - 1].t;
    const Pc = path(best.p, 3), down = Pc.F.first(a => a[5] < 0 ? -a[2] : -1);
    return { all, end: best.p[6] + (down ?? 3), off: q => { const a = Pc.at(q.t - best.p[6]); return Math.hypot(a[0] - q.x, a[1] - q.y) / sig; },
      view: 'side', p: best.p, cost: best.cost, chi, used: use, val: stats(best.p), sd, t0: best.p[6], lastT: end, medPx: chi * sig, path: path(best.p, end - best.p[6] + 0.1) };
  }

  /* ---------- fit with no goal in view ---------- */
  /* The ball gives the scale: its resting size sets how far away it is, and it shrinks as it flies
     off. The player's height and gravity help to find which way is up. The camera stands at x = y = 0
     and faces along y, so yaw and position are pinned. Parameters are those of the goal view plus a
     shared error of the measured sizes, since blur and light change them all in the same way. */
  function freeCamResiduals(p, inp) {
    const u = Math.max(inp.W, inp.H) / 1920, r = [(p[0] - Math.log(0.75)) / LENS_SD, p[1] / 1e-3, p[4] / 1e-3, p[5] / 1e-3, p[3] / 0.06, inp.phone ? (p[6] - inp.phone) / 0.12 : (p[6] - 1.4) / 0.6, (p[2] + 0.12) / 0.35];
    const k = makeCam(p, inp.W, inp.H);
    if (inp.player) {
      const { feet, head, h } = inp.player, px = Math.hypot(head[0] - feet[0], head[1] - feet[1]), d = ray(k, feet[0], feet[1]), s = d[2] < -1e-4 ? Math.min(200, -p[6] / d[2]) : 200;
      const a = project(k, [s * d[0], s * d[1], h]), c = x => Math.max(-60, Math.min(60, x)); r.push(c((a[1] - head[1]) / (0.025 * px + 2 * u)), c((a[0] - head[0]) / (0.08 * px + 2 * u)));
    }
    return r.concat(restResiduals(p, p[7], p[8], { ...inp, dist: null }));
  }
  function fitFree(inp, ground) {
    const u = Math.max(inp.W, inp.H) / 1920, L = Math.max(inp.W, inp.H), frame = inp.frame, R = inp.ball.r, DR = dragOf(inp.ball), MIN = 4;
    const all = inp.pts.filter(q => q.t > inp.tKick + 0.1 * frame).sort((a, b) => a.t - b.t); if (all.length < MIN) return { error: 'few' };
    let cam = null;
    for (const pitch of [0, -0.2, -0.45]) for (const lf of [Math.log(0.7), Math.log(0.85)]) {
      const y = Math.exp(lf) * L * 2 * R / inp.rest.d, f = leastSquares(p => freeCamResiduals(p, inp), [lf, 0, pitch, 0, 0, 0, inp.phone || 1.3, (inp.rest.x - inp.W / 2) / (Math.exp(lf) * L) * y, y], GSTEPS.slice(0, 9), 50);
      if (!cam || f.cost < cam.cost) cam = f;
    }
    if (cam.cost > 60) return { error: 'player' };
    const k0 = makeCam(cam.p, inp.W, inp.H), sig = q => Math.hypot((q.manual ? 1.5 : 1.2) * u + 0.35, 0.03 * (q.d || 0)), big = q => Math.hypot(SIZE_SD, 1.2 * u / q.d);
    const resid = (p, list) => {
      const k = makeCam(p, inp.W, inp.H), F = fly(shotOf(p, ground, R), list[list.length - 1].t - p[15] + 0.02), r = freeCamResiduals(p, inp);
      for (const q of list) {
        const a = project(k, F.at(q.t - p[15])), sd = sig(q); let dx = (a[0] - q.x) / sd, dy = (a[1] - q.y) / sd; const m = Math.hypot(dx, dy);
        if (m > 3) { const w = Math.sqrt(6 * m - 9) / m; dx *= w; dy *= w; } r.push(dx, dy);
        if (q.d && !q.manual && !q.guess) { let e = (Math.log(k.f * 2 * R / a[2] / q.d) - p[16]) / big(q); if (Math.abs(e) > 2) e = Math.sign(e) * Math.sqrt(4 * Math.abs(e) - 4); r.push(e); }
      }
      r.push((p[12] - DR) / (DR * 0.4), p[13] / SIDE_SD, (p[14] - (ground ? 0.005 : 0)) / BACK_SD, (p[15] - inp.tKick - 0.3 * frame) / Math.max(0.8 * frame, 0.015), ground ? p[11] : 0, p[16] / (inp.sizeSd || SIZE_BIAS));
      return r;
    };
    const solve = (p, list, n = 40) => leastSquares(q => resid(q, list), p, FSTEPS, n);
    const miss = (f, q) => { const k = makeCam(f.p, inp.W, inp.H), a = project(k, fly(shotOf(f.p, ground, R), Math.max(0.02, q.t - f.p[15] + 0.02)).at(q.t - f.p[15])); return Math.hypot(a[0] - q.x, a[1] - q.y) / sig(q); };
    let use = all.slice(0, Math.max(MIN, Math.min(6, Math.round(0.1 / frame)))), best = null;
    const P0 = [cam.p[7], cam.p[8], R], e = use[use.length - 1], dt = Math.max(frame, e.t - inp.tKick - 0.4 * frame), D = ray(k0, e.x, e.y);
    for (const g of [0.85, 1.05, 1.3, 1.7]) {
      const y = ground && D[2] < -1e-3 ? (R - cam.p[6]) / D[2] : k0.f * 2 * R / inp.rest.d * g, P = [y * D[0], y * D[1], cam.p[6] + y * D[2]], v = P.map((x, i) => (x - P0[i]) / dt); v[2] += G * dt / 2;
      const f = solve([...cam.p, ...v.map(x => Math.max(-40, Math.min(40, x))), DR, 0, ground ? 0.005 : 0, inp.tKick + 0.4 * frame, 0], use, 30); if (!best || f.cost < best.cost) best = f;
    }
    // Take in the later points step by step, and stop where the ball meets the ground, a wall or a person
    const landing = p => ground ? null : fly(shotOf(p, ground, R), 3.5).first(a => a[5] < 0 ? R - a[2] : -1);
    let i = all.indexOf(e) + 1, bad = 0;
    // the starting points may already hold a bounce off something close
    while (use.length > MIN && Math.max(...use.map(q => miss(best, q))) > 4) { use = use.slice(0, -1); best = solve(best.p, use); i--; }
    while (i < all.length) {
      const step = Math.max(1, Math.round(use.length * 0.12)), add = all.slice(i, i + step), land = landing(best.p);
      if (use.length > 5 && land != null && add[0].t > best.p[15] + land - 0.2 * frame || add[0].t - use[use.length - 1].t > Math.max(0.12, 3.5 * frame)) break;
      const f = solve(best.p, use.concat(add), 15), m = add.map(q => miss(f, q)), worst = Math.max(...m), rest = f.cost - best.cost;
      if (worst < 3.5 && rest < 9 * add.length + 6) { use = use.concat(add); best = f; bad = 0; i += step; }
      else if (add.length > 1) { let n = 0; while (n < add.length) { const f1 = solve(best.p, use.concat(add[n]), 15); if (miss(f1, add[n]) < 3.5 && f1.cost - best.cost < 12) { use = use.concat(add[n]); best = f1; bad = 0; } else if (++bad >= 2) break; n++; } if (bad >= 2) break; i += step; }
      else if (++bad >= 2) break; else i++;
    }
    best = solve(best.p, use, 60);
    for (const m of [0.75, 1.3]) { const q = best.p.slice(); q[10] *= m; const f = solve(q, use); if (f.cost < best.cost - 0.01) best = f; }
    // The last point of a short path may lie after a hit on a wall. Measure without it too: if that changes the
    // answer, drop it when there are points to spare, and widen the range by the change either way.
    let less = null; if (use.length > MIN && use.length < 16) { less = solve(best.p, use.slice(0, -1)); if (use.length > 5 && less.cost < best.cost - 5) { const b = best; best = less; less = b; use = use.slice(0, -1); } }
    const t1 = use[use.length - 1].t;
    const stats = p => { const s = shotOf(p, ground, R), v = s.v, a = fly(s, t1 - p[15] + 0.02).at(t1 - p[15]), hv = Math.hypot(v[0], v[1]) || 1e-6, X = a[0] - s.p[0], Y = a[1] - s.p[1];
      return [Math.hypot(...v), Math.atan2(v[2], hv) * 180 / Math.PI, (X * v[1] - Y * v[0]) / hv, Math.hypot(X, Y), a[2]]; };
    const val = stats(best.p), chi = Math.max(1, Math.sqrt(best.cost / Math.max(1, best.r.length - best.p.length)));
    const sd = best.cov ? spread(stats, best.p, best.cov, FSTEPS).map(x => x * chi) : val.map(() => Infinity), land = landing(best.p);
    if (less) stats(less.p).forEach((v, i) => { sd[i] = Math.hypot(sd[i], v - val[i]); });
    return { all, end: t1, off: q => miss(best, q), view: 'free', ground, R, p: best.p, cost: best.cost, chi, used: use, val, sd, cam: makeCam(best.p, inp.W, inp.H), t0: best.p[15], lastT: t1, medPx: chi * (1.2 * u + 0.35), bounced: false, reaches: false,
      stopped: all.some(q => q.t > t1) || land == null || t1 < best.p[15] + land - 2 * frame };
  }

  /* ---------- top level ---------- */
  function measure(inp) {
    if (inp.view === 'side') return robust(fitSide, inp);
    if (inp.view === 'free') {
      const air = fitFree(inp, false); if (air.error || inp.roll === 'air') return air;
      const grd = fitFree(inp, true); if (inp.roll === 'ground') { grd.asked = true; return grd; }
      return !grd.error && grd.chi < 1.4 && grd.used.length >= air.used.length && grd.cost < air.cost + 6 && air.val[1] < 4 ? grd : air;
    }
    inp._cam = inp._cam || fitCamera(inp);
    const air = robust(q => fitGoalView(q, false), inp);
    if (air.error) return air;
    if (inp.roll === 'air') return air;
    const grd = robust(q => fitGoalView(q, true), inp);
    if (inp.roll === 'ground') { grd.asked = true; return grd; }
    // choose "along the ground" only when the flat model covers the shot at least as well
    if (!grd.error && grd.chi < Math.max(1.3, air.chi * 1.05) && (air.val[1] < 2.5 || air.bounced) && grd.used.length >= air.used.length
      && grd.cost < air.cost + 6 + 2.5 * (grd.used.length - air.used.length)) return grd;
    return air;
  }
  /* Goal size not known: measure with each standard size and compare how well each explains the
     clip. Returns the candidates, best first, with a probability for each. */
  function chooseGoal(inp, goals) {
    const all = goals.map(g => { const q = { ...inp, goal: g }; q._cam = fitCamera(q); return q; }), top = Math.min(...all.map(q => q._cam.cost));
    const L = all.filter(q => q._cam.cost < top + 30).map(q => { const g = q.goal, res = measure(q); return { goal: g, res, cost: res.error ? Infinity : res.cost + 2 * (q.pts.length - res.used.length) }; }).sort((a, b) => a.cost - b.cost);
    const w = L.map(c => Math.exp(-(c.cost - L[0].cost) / 5) || 0), T = w.reduce((s, x) => s + x, 0);
    L.forEach((c, i) => c.p = w[i] / T); return L;
  }
  /* A clip saved in slow motion plays longer than real life. Gravity gives it away:
     refit with other factors and report one that explains the path far better. */
  function checkTiming(inp, res, factors = [1, 2, 4, 8]) {
    if (res.error || res.ground) return null;
    let best = { f: 1, cost: res.cost / res.used.length };
    for (const f of factors) {
      if (f === 1) continue;
      const q = { ...inp, roll: 'air', _cam: undefined, tKick: inp.tKick / f, frame: inp.frame / f, pts: inp.pts.map(a => ({ ...a, t: a.t / f })) };
      const r = measure(q);
      if (r.error || r.used.length < Math.min(res.used.length, 8)) continue;
      const mph = r.val[0] * MPH, c = r.cost / r.used.length;
      if (mph < 90 && mph > 10 && c < best.cost * 0.45 && best.cost > 1.5) best = { f, cost: c };
    }
    return best.f === 1 ? null : best.f;
  }

  const api = { G, BALLS, MPH, FT, leastSquares, makeCam, project, onGoalPlane, fly, fitCamera, measure, chooseGoal, checkTiming, shotOf, fitFree };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);
