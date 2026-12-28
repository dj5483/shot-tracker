/* From frames and the user's setup to tracked points and stats. Shared by the page and the command line.
   setup: {view, ball:{r,m}, goal, dist, distSd, corners, rest, tKick, roll, ref} in video pixels and seconds.
   frames: [{t, g}] grayscale at w x h, which may be smaller than the video by `scale`. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const E = node ? require('./engine.js') : root.Engine, T = node ? require('./tracker.js') : root.Tracker;
  const LIMIT = { mph: 0.25, lift: 5, curve: 0.3, across: 0.35, height: 0.35, free: { mph: 0.25, lift: 6, curve: 0.2 } }; // one-sigma limits; speed is a share, the rest degrees or metres

  function input(set, pts, W, H, frame) {
    return { view: set.view, ball: set.ball, W, H, goal: set.goal, corners: set.corners, rest: set.rest, dist: set.dist ?? null, phone: set.phone, distSd: set.distSd || 0.3, player: set.player,
      tKick: set.tKick, roll: set.roll || 'auto', ref: set.ref, sizeSd: set.sizeSd, pts, frame };
  }
  // the page lists these same sizes, so a size a person can pick is also one the app can work out
  const FT = 0.3048, SIZES = [['Full size, 24 × 8 ft', 24, 8], ['Youth 11 v 11, 21 × 7 ft', 21, 7], ['Youth 9 v 9, 18.5 × 6.5 ft', 18.5, 6.5], ['Small, 12 × 6 ft', 12, 6], ['Futsal, 9.8 × 6.6 ft', 9.84, 6.56], ['Training net, 7 × 7 ft', 7, 7]], GOALS = SIZES.map(([, w, h]) => ({ w: w * FT, h: h * FT }));
  const likeliest = (set, W, H, frame) => GOALS.map(goal => [E.fitCamera(input({ ...set, goal }, [], W, H, frame)).cost, goal]).sort((a, b) => a[0] - b[0])[0][1]; // from the marks alone, before the ball is tracked
  /* Measures with the goal size given, or tries the standard sizes when set.goal is empty. */
  function measure(set, pts, W, H, frame) { const r = weigh(set, pts, W, H, frame); r.kicked = set.tKick + 2 * frame; r.slack = Math.max(0, 1.5 * frame - 0.025); return r; }
  function weigh(set, pts, W, H, frame) {
    if (set.view !== 'goal' || set.goal) return E.measure(input(set, pts, W, H, frame));
    if (pts.length < 6) return { error: 'few' };
    const L = E.chooseGoal(input(set, pts, W, H, frame), GOALS), b = L[0]; if (!b.res.error) { b.res.goal = b.goal; b.res.goals = L.map(c => ({ w: c.goal.w, h: c.goal.h, p: c.p })); } return b.res;
  }
  function trackClip(frames, w, h, scale, set, W, H, frame) {
    const k0 = Math.max(0, frames.findIndex(f => f.t > set.tKick - 0.5 * frame)), still = T.steady(frames, w, h, k0);
    if (still) { const ref = frames[k0].g; const half = M => [M[0], M[1], M[2] / 2, M[3], M[4], M[5] / 2, M[6] * 2, M[7] * 2, M[8]], K = frames[k0]; 
      frames = frames.map((f, i) => i === k0 ? f : { t: f.t, g: T.warp(f.g, still[i], w, h, ref), ...(f.u ? { u: T.warp(f.u, half(still[i]), w >> 1, h >> 1, K.u), v: T.warp(f.v, half(still[i]), w >> 1, h >> 1, K.v) } : {}) }); }
    const s = scale, rest = { x: set.rest.x * s, y: set.rest.y * s, d: set.rest.d * s };
    // measure the resting ball's outline: a tapped size that is 3% off can move the speed by several mph
    const seen = frames.filter(f => f.t < set.tKick - 0.5 * frame).map(f => T.outline(f.g, w, h, rest)).filter(Boolean).sort((a, b) => a.d - b.d);
    if (seen.length) { const m = seen[seen.length >> 1];
      // the outline can miss a shaded side, so it only corrects a tap that it nearly agrees with
      const near = Math.abs(m.d / rest.d - 1) < 0.06 && Math.hypot(m.x - rest.x, m.y - rest.y) < 0.06 * rest.d; if (near) for (const k of ['x', 'y', 'd']) m[k] = (m[k] + rest[k]) / 2; else Object.assign(m, rest);
      Object.assign(rest, m); set = { ...set, rest: { x: m.x / s, y: m.y / s, d: m.d / s } }; }
    const first = set.view === 'goal' && (set.goal || likeliest(set, W, H, frame));
    let dEnd = rest.d * (set.view === 'free' ? 0.3 : 0.8);
    if (set.view === 'goal') {
      const c = set.corners, gw = Math.hypot(c.br[0] - c.bl[0], c.br[1] - c.bl[1]) * s, gh = (Math.hypot(c.tl[0] - c.bl[0], c.tl[1] - c.bl[1]) + Math.hypot(c.tr[0] - c.br[0], c.tr[1] - c.br[1])) / 2 * s;
      const G = first; dEnd = Math.min(rest.d, 0.8 * 2 * set.ball.r * Math.max(gw / G.w, gh / G.h));
    }
    const o = T.track({ frames, w, h, rest, kick: set.tKick, dEnd, ballR: set.ball.r, frameDt: frame, free: set.view !== 'side', both: set.view === 'goal' }); // a steadied picture leaves specks behind, so there too the flight fit picks among several paths
    set = { ...set, sizeSd: o.gauge ? 0.05 : 0.12 }; // with the ball hidden before the kick, its size could not be checked against the ring
    const FEW = set.view === 'free' ? 4 : 6, up = q => ({ t: q.t, x: q.x / s, y: q.y / s, d: (set.view === 'free' ? q.wide : q.d) / s, wide: q.wide / s, flat: q.flat });
    let pts = o.pts.map(up), res = pts.length >= FEW ? measure(set, pts, W, H, frame) : { error: 'few' };
    if (o.alts) { // fit a flight to each likely path and keep the one that flies most like a ball kicked from its spot
      let top = -Infinity; for (const l of o.alts) { const q = l.map(up), r = measure(set.view === 'goal' && !set.goal ? { ...set, goal: first, roll: 'air' } : set, q, W, H, frame); if (r.error || r.val[0] > 45) continue; // nobody kicks a ball at 100 mph
        const late = r.used[0].t - r.t0, a = r.used[0], b = r.used[r.used.length - 1], gone = Math.hypot(b.x - a.x, b.y - a.y) / set.rest.d;
        if (gone < 1) continue; // something that stays put is not the ball
        const holes = (b.t - a.t) / frame + 1 - r.used.length, v = 0.5 * Math.min(12, r.used.length) - 2.5 * (r.chi - 1) - 2 * l.dark - 12 * Math.max(0, late - 0.07) - 0.4 * holes; if (v > top) { top = v; pts = q; res = r; } }
      if (set.view === 'goal' && !set.goal && !res.error) res = measure(set, pts, W, H, frame); }
    // second pass: look again along the fitted flight
    if (!res.error && res.used.length >= FEW && res.chi < (set.view === 'free' ? 2.5 : 6)) for (let k = 0; k < 2; k++) {
      const fixed = k ? set : { ...set, goal: set.goal || res.goal }; // settle the goal size again on the last pass
      const P = predictor(res, set.rest.d), cand = o.cands.map(f => ({ t: f.t, c: f.c.map(up) }));
      const end = Math.max(res.lastT + 6 * frame, res.view === 'goal' && res.reaches ? res.t0 + res.val[6] : 0);
      const next = T.refine(cand, P, res.t0, end, p => 0.4 * p.d + 4 / s + 2);
      if (set.view !== 'side') { const have = new Set(next.map(q => q.i)), stop = Math.min(end, (res.view === 'goal' && res.end || end)); let add = 0;
        frames.forEach((f, i) => { if (have.has(i) || f.t <= res.t0 + 0.3 * frame || f.t > stop) return; const p = P(f.t); if (!(p.d * s > 6)) return; const q = o.look(i, p.x * s, p.y * s, p.d * s); if (q) { next.push({ t: q.t, x: q.x / s, y: q.y / s, d: p.d, i, guess: true }); add++; } });
        if (add) next.sort((a, b) => a.t - b.t); }
      if (next.length < Math.max(FEW, res.used.length * 0.8)) break;
      const r2 = measure(fixed, next, W, H, frame);
      if (r2.error || r2.chi > res.chi * 1.5) break;
      if (!set.goal && !r2.goal) { r2.goal = res.goal; r2.goals = res.goals; }
      pts = next; res = r2;
    }
    let moved = o.moved;
    const a = frames[0].g, z = frames[frames.length - 1].g, sh = [];
    if (set.view === 'goal') for (const k of ['bl', 'br', 'tr', 'tl']) sh.push(T.shift(a, z, w, h, set.corners[k][0] * s, set.corners[k][1] * s));
    const drift = Math.max(T.wander(frames, w, h), sh.length ? sh.map(v => Math.hypot(...v)).sort((p, q) => p - q)[1] : 0) / s; // most corners must agree
    if (drift > 3 / s) moved = true;
    res.shadow = o.shadow; return { pts, res, moved, drift, shadow: o.shadow, sizeSd: set.sizeSd, rest: set.rest, still: still && still.map((M, i) => ({ t: frames[i].t, m: [M[0], M[1], M[2] / s, M[3], M[4], M[5] / s, M[6] * s, M[7] * s, M[8]] })), far: still ? still.far / s : 0 };
  }
  function predictor(res, d) { // where the fitted flight puts the ball in the picture at time t
    if (res.view === 'side') return t => { const a = res.path.at(t - res.t0); return { x: a[0], y: a[1], d }; };
    const F = E.fly(E.shotOf(res.p, res.ground, res.R), 3.5);
    return t => { const P = F.at(t - res.t0), a = E.project(res.cam, P); return { x: a[0], y: a[1], d: res.cam.f * 2 * res.R / a[2], P }; };
  }
  /* Turns a fit into the numbers to show. A stat the clip can't support has value null and a reason. */
  function summary(res, goalW) {
    if (res.error) { const n = { value: null, why: res.error }; return { speed: n, lift: n, curve: n, across: n, height: n }; }
    const no = why => ({ value: null, why }), all = why => { const n = no(why); return { speed: n, lift: n, curve: n, across: n, height: n }; };
    // the ball must be seen leaving its spot; a path that starts late may belong to something else
    if (res.used.length && (res.used[0].t - res.t0 > 0.12 + (res.slack || 0) || res.used[0].t - (res.kicked ?? Infinity) > 0.14 + (res.slack || 0))) return all('hidden');
    if (res.ground && !res.asked && res.shadow > 0.5) return all('shadow');
    if (res.ground && !res.asked && !res.reaches) return all('fit');
    const [v, sd] = [res.val, res.sd], ok = (x, s, lim, k, why) => s <= lim ? { value: x * k, sd: s * k } : no(why);
    const bad = res.chi > 5 || res.used.length < (res.view === 'free' ? 4 : 6);
    if (bad || res.val[0] > 45) return all('fit');
    const speed = ok(v[0], sd[0], LIMIT.mph * v[0], E.MPH, 'loose');
    if (res.view === 'free') { const F = LIMIT.free, g = why => no(why), q = ok(v[0], sd[0], F.mph * v[0], E.MPH, 'loose');
      return { speed: q, lift: q.value === null ? g(q.why) : res.ground ? { value: 0, sd: null, ground: true } : ok(v[1], sd[1], F.lift, 1, 'loose'), curve: q.value === null ? g(q.why) : v[3] < 6 || res.lastT - res.t0 < 0.4 ? g('brief') : ok(v[2], sd[2], F.curve, E.FT, 'loose'), across: g('nogoal'), height: g('nogoal'), seenFt: v[3] * E.FT, seenFor: res.lastT - res.t0 }; }
    if (res.view === 'side') return { speed, lift: ok(v[1], sd[1], LIMIT.lift, 1, 'loose'), curve: no('side'), across: no('side'), height: no('side') };
    if (speed.value === null) return all(speed.why); // lift and curve rest on the same launch
    const far = res.bounced ? 'bounce' : !res.reaches ? 'short' : null;
    // which goal it is decides where the ball went, so an unsure guess waits for the person to confirm it
    const unsure = res.goals && res.goals[0].p < 0.9 ? 'goalsize' : null;
    // a path seen only near the start says little about its end
    const seen = (res.lastT - res.t0) / v[6], early = seen < 0.45 ? 'early' : null, block = far || early || unsure;
    return { speed, lift: res.ground ? { value: 0, sd: null, ground: true } : ok(v[1], sd[1], LIMIT.lift, 1, 'loose'),
      curve: block ? no(block) : ok(v[2], sd[2], LIMIT.curve, E.FT, 'loose'), across: block ? no(block) : ok(v[3] - goalW / 2, sd[3], LIMIT.across, E.FT, 'loose'),
      height: block ? no(block) : res.ground ? { value: v[4] * E.FT, sd: null, ground: true } : ok(v[4], sd[4], LIMIT.height, E.FT, 'loose'), dist: { value: v[8], sd: sd[8] }, atGoal: block ? null : v[5] * E.MPH, time: block ? null : v[6], seen };
  }
  const api = { SIZES, GOALS, measure, input, trackClip, predictor, summary, LIMIT };
  if (node) module.exports = api; else root.Pipeline = api;
})(typeof self !== 'undefined' ? self : this);
