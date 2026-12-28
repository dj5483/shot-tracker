// Finds the goal with no taps on every clip in a folder, and compares with the corners in its setups: node test/net.js folder [auto]
// auto: the goal size is not given either
const fs = require('fs'), path = require('path'), { execFileSync, execFile } = require('child_process'), N = require('../net.js'), E = require('../engine.js'), P = require('../pipeline.js'), T = require('../tracker.js');
const [, , dir, how = 'known', id] = process.argv;
if (id) (async () => {
  const file = path.join(dir, id + '.mp4'), S = JSON.parse(fs.readFileSync(path.join(dir, 'setups', id + '.exact.json'))), dur = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]), K = S.kickT, names = ['bl', 'br', 'tr', 'tl'];
  const grab = async t => { const p = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=1920:1080', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1e9 }); return p.length === 1920 * 1080 * 4 ? { p, W: 1920, H: 1080 } : null; };
  const r = await N.locate(grab, [K, K - 0.5, K + 0.6, K - 1.2, K + 1.2].filter(t => t >= 0 && t < dur - 0.1), { ...S.rest, r: (S.ball || E.BALLS[S.ballSize || 5]).r }, how === 'auto' ? P.GOALS : [S.goal], T), c = S.corners;
  if (!r) return console.log(id.padEnd(28) + 'NOT FOUND'); const off = Math.max(...names.map(n => Math.hypot(r.corners[n][0] - c[n][0], r.corners[n][1] - c[n][1])));
  console.log(`${id.padEnd(28)}${r.sure ? 'sure ' : 'guess'} worst corner off ${off.toFixed(0)} px, ${(100 * off / (c.br[0] - c.bl[0])).toFixed(1)}% of the goal's width`);
})(); else { const L = fs.readdirSync(dir).filter(f => f.endsWith('.mp4')).map(f => f.slice(0, -4)); let n = 0; const go = () => { const c = L[n++]; if (c) execFile('node', [__filename, dir, how, c], (e, o, x) => { process.stdout.write(o || c + ' ERROR ' + x.slice(0, 300) + '\n'); go(); }); }; for (let i = 0; i < 3; i++) go(); }
