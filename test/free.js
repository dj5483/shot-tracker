// Accuracy with no goal in view: random shots flown by the separate model in montecarlo.js, seen by a phone
// that stands behind the ball or off to one side, and measured from noisy points and ball sizes.
// node test/free.js [shots per case]
const E = require('../engine.js'), { truthFlight } = require('./montecarlo.js');
let seed = 11; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const gs = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()), U = (a, b) => a + (b - a) * rnd();
function trial(o) {
  const W = 1920, H = 1080, fps = o.fps || 60;
  for (let n = 0; n < 400; n++) {
    const sp = U(...(o.speed || [6, 24])), el = U(...(o.lift || [6, 40])) * Math.PI / 180, az = U(-0.35, 0.35) + (o.turn || 0), wz = U(-40, 40), wb = U(-10, 25), R = 0.11;
    const f = truthFlight([0, 0, R], [sp * Math.cos(el) * Math.sin(az), sp * Math.cos(el) * Math.cos(az), sp * Math.sin(el)], wz, wb, 3);
    const h = U(...(o.h || [0.8, 1.7])), back = U(...(o.back || [3, 7])), pos = [U(-1, 1), -back, h], pitch = o.pitch ?? U(-0.2, 0.0);
    const k = E.makeCam([Math.log(0.75) + gs() * 0.05, Math.atan2(-pos[0], back) + U(-.1, .1), pitch, gs() * .03, ...pos], W, H), P = X => E.project(k, X), b = P([0, 0, R]);
    if (b[1] > H - 20 || b[1] < 0) continue;
    const tall = U(1.2, 1.85), q = [U(-1, -.2), U(-.6, .2)], a = P([...q, 0]), z = P([...q, tall * (1 - Math.abs(gs()) * .015)]); if (!o.nohead && (z[1] < 0 || a[1] > H)) continue;
    const t0 = 0.3 + U(0, 1 / fps), pts = [], bias = gs() * .04;
    for (let i = 0; i < 400; i++) { const t = i / fps; if (t < t0 + .4 / fps) continue; const X = f(t - t0); if (X[2] < R && t > t0 + .05 || (o.wall && X[1] > o.wall)) break; const c = P(X); if (c[0] < 5 || c[1] < 5 || c[0] > W - 5 || c[1] > H - 5) break; if (t - t0 > 1.2) break;
      pts.push({ t, x: c[0] + gs() * .9, y: c[1] + gs() * .9, d: k.f * 2 * R / c[2] * Math.exp(bias + gs() * .05) }); }
    if (pts.length < 4) continue;
    if (o.wall) { const l = pts[pts.length - 1], m = pts[pts.length - 2]; for (let i = 1; i < 12; i++) pts.push({ t: l.t + i / fps, x: l.x - (l.x - m.x) * i * .2, y: l.y + i * i * 0.6 * (60 / fps) ** 2 * 1, d: l.d }); }
    const inp = { view: 'free', ball: { r: R * (1 + gs() * .01), m: .43 }, W, H, rest: { x: b[0] + gs(), y: b[1] + gs(), d: k.f * 2 * R / b[2] * (1 + gs() * .025) }, player: o.nohead ? undefined : { feet: [a[0] + gs() * 4, a[1] + gs() * 4], head: [z[0] + gs() * 4, z[1] + gs() * 4], h: tall * (1 + gs() * .01) }, phone: o.phone ? h + gs() * .1 : undefined, tKick: Math.floor(t0 * fps) / fps, frame: 1 / fps, pts, roll: 'auto' };
    const r = E.measure(inp); if (r.error) return { err: r.error }; const X = f(r.lastT - t0), hv = Math.hypot(f(0)[3], f(0)[4]), tr = [sp, el * 180 / Math.PI, (X[0] * f(0)[4] - X[1] * f(0)[3]) / hv];
    return { e: tr.map((x, i) => r.val[i] - x), z: tr.map((x, i) => (r.val[i] - x) / r.sd[i]), sd: r.sd, val: r.val, time: r.lastT - r.t0, ground: r.ground, n: r.used.length };
  }
  return { err: 'none' };
}
module.exports = { trial };
if (require.main === module) {
  const N = +process.argv[2] || 40, q = (a, p) => a.length ? a.map(Math.abs).sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN;
  const cases = { 'open space, 60 fps': {}, '30 fps': { fps: 30 }, '120 fps': { fps: 120 }, 'phone height given': { phone: 1 }, 'wall 3 m, phone height given': { wall: 3, phone: 1 }, 'looking down, height given': { pitch: -.33, h: [1.3, 1.9], back: [2.5, 4], nohead: 1, phone: 1 }, 'wall 3 m away': { wall: 3 }, 'wall 3 m away, 30 fps, slow': { wall: 3, fps: 30, speed: [6, 13] }, 'head out of picture': { nohead: 1 }, 'phone looking down': { pitch: -.33, h: [1.3, 1.9], back: [2.5, 4], nohead: 1, wall: 3 }, 'seen from the side at 50 deg': { turn: .87 } };
  const lim = require('../pipeline.js').LIMIT.free;
  console.log('case | refused | speed error mph, median and 90%, within 2 sd, shown | lift error deg, same | curve error ft, same');
  for (const [n, o] of Object.entries(cases).filter((_, i) => !process.argv[3] || process.argv[3].split(",").includes(String(i)))) { const T = Array.from({ length: N }, () => trial(o)), A = T.filter(r => !r.err), ok = [A.filter(r => r.sd[0] <= lim.mph * r.val[0]), A.filter(r => r.sd[1] <= lim.lift), A.filter(r => r.val[3] >= 6 && r.time >= 0.4 && r.sd[2] <= lim.curve)];
    console.log(n, '|', N - A.length, '|', [E.MPH, 1, E.FT].map((m, i) => { const S = ok[i], e = S.map(r => r.e[i] * m); return `${q(e, .5).toFixed(1)} / ${q(e, .9).toFixed(1)}, ${Math.round(100 * S.filter(r => Math.abs(r.z[i]) < 2).length / S.length)}%, ${S.length}/${N}`; }).join(' | ')); }
}
