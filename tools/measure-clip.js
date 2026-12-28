#!/usr/bin/env node
/* Runs the app's measuring code without the page.
   node measure-clip.js clip.mp4 setup.json [--points points.json] [--width 1920] [--out-points file] [--view goal|side|free] [--phone metres off the ground]
   Needs ffmpeg and ffprobe. Times come from the file's own frame timestamps. */
const fs = require('fs'), { execFileSync } = require('child_process'), path = require('path');
const E = require('../engine.js'), P = require('../pipeline.js');
const a = process.argv.slice(2), opt = n => { const i = a.indexOf('--' + n); return i < 0 ? null : a.splice(i, 2)[1]; };
const ptsFile = opt('points'), maxW = +(opt('width') || 1920), outP = opt('out-points'), asView = opt('view'), phone = +opt('phone') || undefined, [clip, setupFile] = a, s = JSON.parse(fs.readFileSync(setupFile));
const pr = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:frame=pts_time,best_effort_timestamp_time', '-of', 'json', clip], { maxBuffer: 1e9 }));
const { width: W, height: H } = pr.streams[0], times = pr.frames.map(f => +(f.pts_time ?? f.best_effort_timestamp_time));
const gaps = times.slice(1).map((t, i) => t - times[i]).sort((x, y) => x - y), frame = gaps[gaps.length >> 1];
const set = { view: asView || s.view || 'goal', ball: s.ball || E.BALLS[s.ballSize || 5], goal: s.goal, dist: s.distM, phone: phone || s.phoneM, player: s.player && { feet: s.player.feet, head: s.player.head, h: s.player.heightM }, distSd: s.distSd, corners: s.corners, rest: s.rest, tKick: s.kickT, roll: s.roll, ref: s.ref };
let res, pts, extra = {};
if (ptsFile) { pts = JSON.parse(fs.readFileSync(ptsFile)); res = P.measure(set, pts, W, H, frame); }
else {
  const scale = Math.min(1, maxW / Math.max(W, H)), w = Math.round(W * scale), h = Math.round(H * scale), i0 = Math.max(0, times.findIndex(t => t > set.tKick - 0.2)), i1 = times.filter(t => t < set.tKick + 2.2).length;
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', clip, '-frames:v', String(i1), '-vf', `scale=${w}:${h}`, '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 4e9 });
  const T = require('../tracker.js'), N = w * h, px = i => raw.subarray(i * N * 3, (i + 1) * N * 3), mode = T.pickPlane(px(i0), w, h, 3, { x: set.rest.x * scale, y: set.rest.y * scale, d: set.rest.d * scale });
  const frames = []; for (let i = i0; i < i1; i++) frames.push({ t: times[i], g: T.plane(px(i), N, 3, mode), ...T.hues(px(i), w, h, 3) });
  const o = P.trackClip(frames, w, h, scale, set, W, H, frame); res = o.res; pts = o.pts; extra = { cameraMoved: o.moved, driftPx: o.drift, steadiedPx: +o.far.toFixed(1), plane: mode, shadowLike: +(o.shadow || 0).toFixed(2) };
  if (outP) fs.writeFileSync(outP, JSON.stringify(pts.map(q => ({ t: +q.t.toFixed(5), x: +q.x.toFixed(2), y: +q.y.toFixed(2), d: +(q.d || 0).toFixed(1) }))));
}
const G = set.goal || res.goal, m = P.summary(res, G ? G.w : 0), r = q => q.value === null ? { shown: false, why: q.why } : { shown: true, value: +q.value.toFixed(2), sd: q.sd === null ? null : +q.sd.toFixed(2) };
console.log(JSON.stringify({ speedMph: r(m.speed), liftDeg: r(m.lift), curveFt: r(m.curve), rightOfCentreFt: r(m.across), heightFt: r(m.height), ground: !!res.ground, bounced: !!res.bounced, points: pts.length, used: res.used ? res.used.length : 0, fitQuality: res.chi && +res.chi.toFixed(2),
  goalFt: G && [G.w, G.h].map(v => +(v * 3.28084).toFixed(1)), goalOdds: res.goals && res.goals.map(g => [+(g.w * 3.28084).toFixed(1), +g.p.toFixed(2)]), distYd: m.dist && { value: +(m.dist.value / .9144).toFixed(2), sd: +(m.dist.sd / .9144).toFixed(2) },
  slowMotionFactor: res.error || res.view === 'free' ? null : E.checkTiming(P.input({ ...set, goal: G }, pts, W, H, frame), res), ...extra }, null, 1));
