// Renders the synthetic sample clips and writes samples/<id>.mp4 and samples/<id>.truth.json
const { chromium } = require('playwright'), { spawn } = require('child_process'), fs = require('fs'), path = require('path');
const E = require('../engine.js'), { truthFlight } = require('../test/montecarlo.js');
const rad = d => d * Math.PI / 180, YD = 0.9144;
const defs = {
  curl: { size: 5, goal: { w: 7.32, h: 2.44 }, D: 22 * YD, bx: 5.2, mph: 62, el: 13.6, az: 4.4, wz: 44, wb: 8, foot: 'R', back: 5, side: 0.9, h: 1.7, f: .74, shirt: ['#c9302c', '#7d1714'], sky: ['#6fa3cf', '#d5e4ea'], grass: ['#5f9048', '#3c7431'], trees: 60, seed: 11, dur: 2.1, t0: .6133 },
  low: { size: 4, goal: { w: 21 * .3048, h: 7 * .3048 }, D: 12 * YD, bx: 3.2, mph: 54, el: 6.5, az: -13.5, wz: -16, wb: 6, foot: 'L', back: 4.2, side: -.8, h: 1.5, f: .72, shirt: ['#2a5fc4', '#16336e'], sky: ['#b9c3c9', '#e6e8e6'], grass: ['#6b8f4d', '#4a7638'], trees: 40, seed: 23, dur: 1.7, t0: .6071 },
  side: { size: 5, goal: { w: 7.32, h: 2.44 }, D: 16 * YD, bx: 3.66, mph: 48, el: 21, az: 0, wz: 0, wb: 10, foot: 'R', sideCam: true, h: 1.4, f: .74, shirt: ['#e0b020', '#8d6b0c'], sky: ['#6fa3cf', '#d5e4ea'], grass: ['#5f9048', '#3c7431'], trees: 60, seed: 31, dur: 1.5, t0: .5512 },
};
(async () => {
  const b = await chromium.launch(), only = process.argv.slice(2);
  await Promise.all(Object.entries(defs).filter(([k]) => !only.length || only.includes(k)).map(async ([id, d]) => {
    const R = E.BALLS[d.size].r, sp = d.mph / E.MPH, a = rad(d.az), e = rad(d.el), v = [sp * Math.cos(e) * Math.sin(a), sp * Math.cos(e) * Math.cos(a), sp * Math.sin(e)];
    const f = truthFlight([d.bx, -d.D, R], v, d.wz, d.wb, 3); let tc = 0; while (tc < 2.9 && f(tc)[1] < 0) tc += 1e-3; const c = f(tc);
    const p = []; let net = null; for (let t = 0; t < 3; t += 1e-3) { let q = f(t).slice(0, 3); if (t > tc) { const u = t - tc, s = f(tc), y = Math.min(1.1, s[4] * u * .5); q = [s[0] + s[3] * Math.min(u, .06), y, Math.max(R, s[2] - 4.9 * u * u)]; } p.push(q.map(x => +x.toFixed(4))); }
    let cam;
    if (d.sideCam) { const pos = [d.bx + 9.5, -d.D + 4.6, d.h]; cam = [Math.log(d.f), -Math.PI / 2, 0.02, 0, ...pos]; }
    else { const n = Math.hypot(d.bx - d.goal.w / 2, d.D), nx = (d.bx - d.goal.w / 2) / n, ny = -d.D / n, pos = [d.bx + nx * d.back - ny * d.side, -d.D + ny * d.back + nx * d.side, d.h], aim = [(d.goal.w / 2 + d.bx) / 2, -d.D / 2, .35];
      const dx = aim[0] - pos[0], dy = aim[1] - pos[1]; cam = [Math.log(d.f), Math.atan2(dx, dy), Math.atan2(aim[2] - pos[2], Math.hypot(dx, dy)), .008, ...pos]; }
    const S = { cam, goal: d.goal, ballR: R, ball0: [d.bx, -d.D, R], dir: a, t0: d.t0, path: p, shutter: 1 / 240, spin: 25, seed: d.seed, sky: d.sky, grass: d.grass, trees: d.trees, kicker: { foot: d.foot, shirt: d.shirt[0], shirt2: d.shirt[1] } };
    const pg = await b.newPage(); await pg.goto('file://' + path.resolve(__dirname, 'scene.html')); await pg.evaluate(s => init(s), S);
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '60', '-c:v', 'mjpeg', '-i', '-', '-vf', 'noise=alls=5:allf=t', '-c:v', 'libx264', '-crf', '24', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-g', '30', '-movflags', '+faststart', `samples/${id}.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] });
    for (let i = 0; i < d.dur * 60; i++) ff.stdin.write(Buffer.from((await pg.evaluate(t => frame(t), i / 60)).split(',')[1], 'base64'));
    ff.stdin.end(); await new Promise(r => ff.on('close', r));
    const K = E.makeCam(cam, 1920, 1080), pr = X => E.project(K, X).slice(0, 2).map(x => +x.toFixed(1)), r = E.project(K, S.ball0), hv = Math.hypot(v[0], v[1]);
    const W = d.goal.w, H = d.goal.h;
    fs.writeFileSync(`samples/${id}.truth.json`, JSON.stringify({ id, view: d.sideCam ? 'side' : 'goal', foot: d.foot, size: d.size, goal: d.goal, dist: d.D, t0: d.t0, mph: d.mph, lift: d.el,
      curveFt: (c[0] - (d.bx + d.D * v[0] / v[1])) * E.FT, acrossFt: c[0] * E.FT, heightFt: c[2] * E.FT, corners: { bl: pr([0, 0, 0]), br: pr([W, 0, 0]), tr: pr([W, 0, H]), tl: pr([0, 0, H]) },
      rest: { x: r[0], y: r[1], d: K.f * 2 * R / r[2] }, balls: Array.from({ length: Math.floor(d.dur * 60) }, (_, i) => { const t = i / 60; if (t < d.t0) return null; const q = E.project(K, p[Math.min(p.length - 1, Math.round((t - d.t0) * 1000))]); return [+q[0].toFixed(1), +q[1].toFixed(1)]; }), cross: d.t0 + tc, player: (() => { const tau = .35 - d.t0, q = d.foot === 'R' ? 1 : -1, F = [Math.sin(a), Math.cos(a)], R2 = [F[1], -F[0]], hf = -.22 + tau * 3.6, hr = (-.2 + tau * 1.9) * q, X = d.bx + F[0] * hf + R2[0] * hr, Y = -d.D + F[1] * hf + R2[1] * hr, top = 1.85 - .03 * Math.cos(tau * 18); return { feet: pr([X, Y, 0]), head: pr([X - R2[0] * q * .08, Y - R2[1] * q * .08, top]), heightM: 1.85, t: .35 }; })() }));
    console.log(id, 'cross', tc.toFixed(3), 'at', c.slice(0, 3).map(x => x.toFixed(2)).join(','), 'frame corners', JSON.stringify([pr([0, 0, 0]), pr([W, 0, H])]), 'ball', r.map(x => x.toFixed(0)).join(','));
  })); await b.close();
})();
