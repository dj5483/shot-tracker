// Numerical accuracy test: random shots, simulated by a separate RK4 flight model with
// velocity-dependent drag and spin decay, projected through a camera with slight lens
// distortion, then measured by the app's engine from noisy points and noisy taps.
const E = require('../engine.js');
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const gs = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()), U = (a, b) => a + (b - a) * rnd();
function truthFlight(p, v, wz, wb, T) { // independent of engine.fly
  const dt = 1e-3, K = 0.5 * 1.2 * Math.PI * 0.11 ** 2 / 0.43, out = []; let s = [...p, ...v];
  const h0 = Math.hypot(v[0], v[1]), hx = v[1] / h0, hy = -v[0] / h0;
  const d = (s, t) => { const [vx, vy, vz] = s.slice(3), n = Math.hypot(vx, vy, vz), Cd = 0.21 + 0.25 / (1 + Math.exp((n - 12) / 1.5)), dec = Math.exp(-t / 6);
    const w = [hx * wb * dec, hy * wb * dec, wz * dec], W = Math.hypot(...w) || 1e-9, S = W * 0.11 / n, Cl = Math.min(0.3, 1.0 * S) ;
    const c = [w[1] * vz - w[2] * vy, w[2] * vx - w[0] * vz, w[0] * vy - w[1] * vx].map(x => x / W);
    return [vx, vy, vz, ...[vx, vy, vz].map((q, i) => K * n * (-Cd * q + Cl * c[i]) - (i === 2 ? 9.81 : 0))]; };
  for (let t = 0; t < T; t += dt) { out.push(s); const a = d(s, t), b = d(s.map((x, i) => x + a[i] * dt / 2), t), c = d(s.map((x, i) => x + b[i] * dt / 2), t), e = d(s.map((x, i) => x + c[i] * dt), t);
    s = s.map((x, i) => x + dt / 6 * (a[i] + 2 * b[i] + 2 * c[i] + e[i])); }
  return t => out[Math.max(0, Math.min(out.length - 1, Math.round(t / dt)))];
}
function trial(o) {
  const W = 1920, H = 1080, GW = o.goal ? o.goal.w : 7.32, GH = o.goal ? o.goal.h : 2.44, D = o.D ?? U(11, 23), bx = U(-.4, 1.4) * GW, tx = U(0.05, .95) * GW;
  let sp, el, wz, wb, f, tc, c;
  for (;;) { sp = U(...(o.v || [16, 32])); el = U(...(o.el || [4, 26])) * Math.PI / 180; wz = U(-55, 55); wb = U(-15, 30);
    const L = Math.hypot(tx - bx, D), a = Math.atan2(tx - bx, D) + wz * 0.0025; f = truthFlight([bx, -D, 0.11], [sp * Math.cos(el) * Math.sin(a), sp * Math.cos(el) * Math.cos(a), sp * Math.sin(el)], wz, wb, 3);
    tc = 0; while (tc < 2.9 && f(tc)[1] < 0) tc += 0.001; c = f(tc); let low = false; for (let t = 0.05; t < tc; t += 0.02) if (f(t)[2] < 0.12) low = true;
    if (!low && tc < 2.5 && c[2] > 0.15 && c[2] < GH && c[0] > 0.1 && c[0] < GW - .1) break; }
  // camera behind the ball, on the line from goal centre through the ball, moved sideways by o.side
  const gx = GW / 2, ux = (bx - gx), uy = -D, n = Math.hypot(ux, uy), nx = ux / n, ny = uy / n, side = o.side ?? U(-2, 2);
  const pos = [bx + nx * o.back - ny * side, -D + ny * o.back + nx * side, o.h];
  const aim = [(gx + bx) / 2, -D / 2, 0.5], dx = aim[0] - pos[0], dy = aim[1] - pos[1], yaw = Math.atan2(dx, dy), pitch = Math.atan2(aim[2] - pos[2], Math.hypot(dx, dy));
  const k = E.makeCam([Math.log(o.f ?? 0.72), yaw, pitch, U(-.02, .02), ...pos], W, H);
  const lens = q => { const x = (q[0] - W / 2) / k.f, y = (q[1] - H / 2) / k.f, m = 1 + (o.k1 ?? 0.01) * (x * x + y * y); return [W / 2 + k.f * x * m, H / 2 + k.f * y * m, q[2]]; };
  const P = X => lens(E.project(k, X));
  const cor = [[0, 0, 0], [GW, 0, 0], [GW, 0, GH], [0, 0, GH]].map(X => { const q = P(X); return [q[0] + gs() * o.tap, q[1] + gs() * o.tap]; });
  if (cor.some(q => q[0] < 0 || q[0] > W || q[1] < 0 || q[1] > H)) return trial(o);
  const b = P([bx, -D, 0.11]); if (b[1] > H || b[0] < 0 || b[0] > W) return trial(o);
  const sizeOff = 1 + gs() * 0.03; // blur and light change all measured sizes alike
  const fps = o.fps, t0 = 0.2 + U(0, 1 / fps), pts = [];
  for (let i = 0; i < 400; i++) { const t = i / fps; if (t < t0 + 0.02) continue; if (t > t0 + tc * (o.seen ?? 1) + (o.seen ? 0 : 0.1)) break; const X = f(Math.min(tc, t - t0)), q = P(X); pts.push({ t, x: q[0] + gs() * o.noise, y: q[1] + gs() * o.noise, wide: k.f * .22 / q[2] * sizeOff * (1 + gs() * 0.04) + gs() * o.noise }); }
  const inp = { view: 'goal', ball: E.BALLS[5], W, H, goal: { w: GW, h: GH }, corners: { bl: cor[0], br: cor[1], tr: cor[2], tl: cor[3] },
    rest: { x: b[0] + gs() * .7, y: b[1] + gs() * .7, d: k.f * .22 / b[2] * (o.ring ?? 1) * (1 + gs() * .025) }, dist: D + gs() * o.dErr, distSd: Math.max(.25, o.dErr), tKick: t0 + gs() * .7 / fps, frame: 1 / fps, pts, roll: 'auto' };
  if (o.player) { // stands within about a metre of the ball; true height differs a little from the one typed in, plus a slight stoop
    const h = U(1.35, 1.9), q = [bx + U(-1, 1), -D + U(-1, .3)], a = P([q[0], q[1], 0]), z = P([q[0], q[1], h * (1 - Math.abs(gs()) * .015)]);
    inp.player = { feet: [a[0] + gs() * 3, a[1] + gs() * 3], head: [z[0] + gs() * 3, z[1] + gs() * 3], h: h * (1 + gs() * .008) }; inp.dist = null; }
  if (o.raw) return { inp, D, tr: [sp, el * 180 / Math.PI, c[0] - (bx + D * f(0)[3] / f(0)[4]), c[0], c[2]] };
  const r = E.measure(inp); if (r.error) return { err: r.error };
  const v = f(0), hv = Math.hypot(v[3], v[4]), tr = [sp, el * 180 / Math.PI, c[0] - (bx + D * v[3] / v[4]), c[0], c[2]];
  return { e: tr.map((x, i) => r.val[i] - x), z: tr.map((x, i) => (r.val[i] - x) / r.sd[i]), sd: r.sd, ground: r.ground, bounced: r.bounced, tr, chi: r.chi };
}
module.exports = { trial, truthFlight };
if (require.main === module) {
  const N = +process.argv[2] || 60, q = (a, p) => a.map(Math.abs).sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))];
  const base = { back: 5, h: 1.6, fps: 60, noise: 0.8, tap: 2, dErr: 0.25 };
  const cases = { 'tripod 5 m behind, 60 fps': {}, 'same, 30 fps': { fps: 30 }, 'same, 120 fps': { fps: 120 }, 'phone at 1 m': { h: 1 }, 'raised to 2.5 m': { h: 2.5 }, '3 m to the side': { side: 3 }, '9 m behind': { back: 9 }, 'distance off by 1 m': { dErr: 1 }, 'ultra-wide, more distortion': { f: .5, k1: .03 } };
  console.log('case | n | median and 90% error: speed mph | lift deg | curve ft | across ft | height ft | within 2 sd');
  for (const [n, o] of Object.entries(cases).filter((_, i) => !process.argv[3] || process.argv[3].split(",").includes(String(i)))) {
    const R = []; let bad = 0; for (let i = 0; i < N; i++) { const r = trial({ ...base, ...o }); r.err || r.ground || r.bounced ? bad++ : R.push(r); }
    const u = [E.MPH, 1, E.FT, E.FT, E.FT];
    console.log(n, '|', R.length, `(${bad} refused)`, '|', u.map((m, i) => { const e = R.map(r => r.e[i] * m); return q(e, .5).toFixed(2) + ' / ' + q(e, .9).toFixed(2); }).join(' | '), '|', u.map((_, i) => Math.round(100 * R.filter(r => Math.abs(r.z[i]) < 2).length / R.length)).join(' '));
  }
}
