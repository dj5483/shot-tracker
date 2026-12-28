{
const E = Engine, P = Pipeline, $ = id => document.getElementById(id), css = (n, el = document.body) => getComputedStyle(el).getPropertyValue(n).trim();
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const video = $('video'), over = $('over'), HOT = '#ff5a1f', FT = 3.28084;
const STEPS = [['clip', 'Clip'], ['ball', 'Ball'], ['player', 'Player'], ['goal', 'Goal'], ['track', 'Path'], ['result', 'Result']];
const GOALS = Pipeline.SIZES;
const CIRC = { 5: '27 to 28 in around', 4: '25 to 26 in around', 3: '23 to 24 in around', 2: '20 to 22 in around', 1: '17 to 19 in around' };
const HINT = { clip: '', ball: 'Tap the ball while it is still. Drag the ring edge to resize it.', player: 'Drag the markers to the top of the head and the ground under the feet.', goal: 'Drag the four markers to the inside corners of the goal.', ref: 'Drag the two ends onto a length you know.', free: '', track: 'Tap the ball to set its place in this frame.', result: '' };
const batch = { on: false, items: [], open: null, busy: false, stop: false, refs: [] };
const st = { step: 'clip', view: 'goal', W: 1920, H: 1080, dt: 1 / 60, now: 0, dur: 1, corners: null, player: null, autoGoal: null, rest: null, tKick: null, ref: null, pts: [], res: null, sum: null, undo: [], foot: null, footBy: null, sample: null, name: '', ready: false, drag: null, playing: false, moved: false, slowHint: null };

/* ---------- settings kept in this browser ---------- */
const PREF = ['ball-size', 'ball-circ', 'tall-ft', 'tall-in', 'goal-size', 'goal-w', 'goal-h', 'dist-unit'];
const savePrefs = () => { if (st.sample) return; try { localStorage.setItem('shot-prefs', JSON.stringify(Object.fromEntries(PREF.map(i => [i, $(i).value])))); } catch {} };
const loadPrefs = () => { try { const p = JSON.parse(localStorage.getItem('shot-prefs') || '{}'); PREF.forEach(i => { if (p[i] != null) $(i).value = p[i]; }); } catch {} syncForms(); };
$('goal-size').innerHTML = '<option value="auto">Work it out for me</option>' + GOALS.map((g, i) => `<option value="${i}">${g[0]}</option>`).join('') + '<option value="custom">Other, enter it</option>';

function ball() {
  const s = $('ball-size').value;
  if (s !== 'custom') return E.BALLS[s];
  const r = clamp(+$('ball-circ').value || 27.5, 12, 40) * 0.0254 / (2 * Math.PI);
  return { r, m: 0.43 * (r / E.BALLS[5].r) ** 2 }; // mass follows the surface, as it does across the standard sizes
}
function typedGoal() { const i = $('goal-size').value; if (i === 'auto') return null; const g = i === 'custom' ? [0, clamp(+$('goal-w').value || 24, 3, 30), clamp(+$('goal-h').value || 8, 2, 10)] : GOALS[i]; return { w: g[1] / FT, h: g[2] / FT }; }
const goal = () => typedGoal() || st.autoGoal || { w: 24 / FT, h: 8 / FT }; // the size in use
const dist = () => +$('dist').value > 0 ? clamp(+$('dist').value, 0.5, 70) * +$('dist-unit').value : null;
const tall = () => { const f = +$('tall-ft').value, i = +$('tall-in').value || 0, m = (f * 12 + i) * 0.0254; return $('tall-ft').value !== '' && m >= 0.8 && m <= 2.3 ? m : null; };
const cutOff = () => st.view === 'free' && $('cut-off').checked; // head or feet out of the picture: only the height is known
const marked = () => st.player && st.player.moved.head && st.player.moved.feet;
const playerSet = () => tall() && (marked() || cutOff() || batch.on); // in a batch the goal size is given, so nobody has to be marked
function syncForms() {
  const s = $('ball-size').value; $('circ-wrap').hidden = s !== 'custom';
  $('ball-note').textContent = s === 'custom' ? 'Wrap a tape around the widest part. Air drag is estimated from the size.' : `A size ${s} ball is ${CIRC[s]}. The size sets the scale and how much the air slows the ball.`;
  $('goal-custom').hidden = $('goal-size').value !== 'custom';
  $('tall-note').textContent = !tall() ? 'Enter the height to go on.' : !playerSet() ? 'Place both markers to go on.' : '';
  $('goal-form').hidden = st.view !== 'goal'; $('ref-form').hidden = st.view !== 'side'; $('free-form').hidden = st.view !== 'free'; $('cut-wrap').hidden = st.view !== 'free'; $('mark-help').hidden = cutOff();
  $('player-why').textContent = st.view === 'goal' ? 'The app uses it to work out the size of the goal, so you don’t have to measure one.' : st.view === 'side' ? 'The app uses it as the scale.' : 'The app uses it with the ball size to work out how the phone was held.';
  $('steps').querySelectorAll('button')[3].textContent = { side: 'Scale', free: 'Track' }[st.view] || 'Goal';
}

/* ---------- video ---------- */
const hasVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
let chain = Promise.resolve();
function seek(t, grab) { // shows the frame at time t and resolves with that frame's own timestamp
  return chain = chain.then(() => new Promise(done => {
    t = clamp(t, 0, Math.max(0, st.dur - 0.001));
    let media = null, seeked = false, over = false, timer;
    const end = () => { if (over) return; over = true; clearTimeout(timer); video.removeEventListener('seeked', onS); st.now = media ?? (hasVFC && Math.abs(t - st.now) < st.dt ? st.now : t); st.exact = media != null || st.exact; done(grab ? grab() : st.now); };
    const onS = () => { seeked = true; if (media != null || !hasVFC) end(); else timer = setTimeout(end, 160); };
    video.addEventListener('seeked', onS);
    if (hasVFC) video.requestVideoFrameCallback((_, m) => { media = m.mediaTime; if (seeked) end(); });
    timer = setTimeout(end, 2500); video.currentTime = t;
  })).then(m => { showClock(); draw(); return m; });
}
function showClock() { $('clock').textContent = st.now.toFixed(3) + ' s'; $('scrub').value = 1000 * st.now / st.dur; }
const stepFrame = n => seek(st.now + (n + 0.5) * st.dt);

async function frameSpacing() { // plays a moment of the clip to read the real gap between frames
  if (!hasVFC) return null;
  const T = []; let go = true;
  const cb = (_, m) => { T.push(m.mediaTime); if (go) video.requestVideoFrameCallback(cb); };
  video.requestVideoFrameCallback(cb); video.playbackRate = 0.5;
  try { await video.play(); } catch { go = false; return null; }
  await new Promise(r => { const t0 = performance.now(), i = setInterval(() => { if (T.length > 14 || video.ended || performance.now() - t0 > 2200) { clearInterval(i); r(); } }, 30); });
  go = false; video.pause(); video.playbackRate = 1;
  const g = T.slice(1).map((t, i) => t - T[i]).filter(x => x > 0.002).sort((a, b) => a - b);
  return g.length >= 3 ? g[Math.floor(g.length * 0.2)] : null;
}
let url = null;
async function openVideo(blob, name, sample) {
  busy('Opening the clip'); stopPlay();
  Object.assign(st, { corners: null, player: null, autoGoal: null, goalOk: false, rest: null, tKick: null, ref: null, pts: [], still: null, res: null, sum: null, undo: [], foot: null, footBy: null, footMsg: '', footInfo: null, sample, name, ready: false, moved: false, sizeSd: null, slowHint: null, exact: false, netBy: null, netFor: '' });
  if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(blob); video.src = url;
  try { await new Promise((ok, no) => { video.onloadeddata = ok; video.onerror = no; setTimeout(no, 20000); video.load(); }); }
  catch { busy(); hint('This browser can’t play that clip. Try an MP4, or on iPhone set Camera formats to Most Compatible.'); return false; }
  st.W = video.videoWidth; st.H = video.videoHeight; st.dur = video.duration || 1; layout();
  const gap = sample ? 1 / 60 : await frameSpacing(); st.dt = gap || 1 / 30; st.gapKnown = !!gap; st.ready = true;
  await seek(0); busy();
  const low = Math.min(st.W, st.H) < 700, slow = st.dt > 0.028;
  hint(sample ? '' : `${st.W} × ${st.H}, ${gap ? 'about ' + Math.round(1 / st.dt) + ' frames a second' : 'frame rate not readable, so speed is less sure'}.` + (low ? ' The picture is small, so expect wider ranges.' : slow ? ' 60 frames a second would give better numbers.' : ''));
  return true;
}
function layout() { const f = $('frame'); f.style.aspectRatio = `${st.W}/${st.H}`; f.style.maxWidth = `calc(72vh * ${st.W / st.H})`; const r = f.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1); over.width = Math.round(r.width * k); over.height = Math.round(r.height * k); draw(); }
const busy = t => { $('busy').hidden = !t; $('busy').textContent = t || ''; }, hint = t => { $('hint').textContent = t; };
function stopPlay() { video.pause(); st.playing = false; $('play').textContent = 'Play'; }
$('play').onclick = async () => {
  if (!st.ready) return; if (st.playing) return stopPlay();
  if (st.now > st.dur - 0.1) await seek(0);
  st.playing = true; $('play').textContent = 'Pause'; video.playbackRate = st.res ? 0.5 : 1;
  try { await video.play(); } catch { return stopPlay(); }
  const tick = (_, m) => { if (!st.playing) return; st.now = m ? m.mediaTime : video.currentTime; showClock(); draw(); if (video.ended || (st.res && !st.res.error && st.now > st.dur - 0.05)) return stopPlay(); hasVFC ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(() => tick()); };
  hasVFC ? video.requestVideoFrameCallback(tick) : tick();
};
video.onended = stopPlay;
let want = null; $('scrub').oninput = async e => { if (!st.ready) return; stopPlay(); const idle = want === null; want = e.target.value / 1000 * st.dur; if (idle) while (want !== null) { const w = want; await seek(w); if (want === w) want = null; } };
$('back1').onclick = () => { stopPlay(); if (st.ready) stepFrame(-1); }; $('fwd1').onclick = () => { stopPlay(); if (st.ready) stepFrame(1); };

/* ---------- reading frames ---------- */
const work = document.createElement('canvas'), wx = work.getContext('2d', { willReadFrequently: true });
function pixels(w, h) { if (work.width !== w || work.height !== h) { work.width = w; work.height = h; } wx.drawImage(video, 0, 0, w, h); return wx.getImageData(0, 0, w, h).data; }
const slow = () => +$('slow').value;
function setup() {
  const k = slow(), r = st.ref;
  return { view: st.view, ball: ball(), goal: typedGoal() || st.autoGoal, dist: dist(), phone: st.view === 'free' && $('phone-ft').value !== '' ? clamp(+$('phone-ft').value, 0.1, 12) / FT : undefined, player: marked() && tall() && !cutOff() ? { feet: st.player.feet, head: st.player.head, h: tall() } : undefined, distSd: 0.3, corners: st.corners, rest: st.rest, tKick: st.tKick / k, sizeSd: st.sizeSd, roll: document.querySelector('[name=roll]:checked').value,
    ref: r && { px: Math.hypot(r.a[0] - r.b[0], r.a[1] - r.b[1]), m: Math.max(0.05, +$('ref-len').value / FT), sd: 0.02 + 2 * st.W / 1920 / Math.max(8, Math.hypot(r.a[0] - r.b[0], r.a[1] - r.b[1])) } };
}
async function runTrack() {
  const k = slow(), t0 = Math.max(0, st.tKick - 0.2 * k), t1 = Math.min(st.dur, st.tKick + (batch.on ? 1.5 : 2.2) * k), stride = Math.max(1, Math.round(1 / (st.dt / k) / 125));
  const n = Math.ceil((t1 - t0) / (st.dt * stride)), room = matchMedia('(pointer:coarse)').matches ? 1.6e8 : 3.2e8, scale = Math.min(1, 1920 / Math.max(st.W, st.H), Math.sqrt(room / (n * st.W * st.H)));
  const w = Math.round(st.W * scale), h = Math.round(st.H * scale), frames = []; let mode = null, last = -1, target = t0 + st.dt / 2;
  stopPlay();
  while (target < t1 + st.dt) {
    const m = await seek(target);
    if (m > last + 1e-4) { const d = pixels(w, h); mode ||= Tracker.pickPlane(d, w, h, 4, { x: st.rest.x * scale, y: st.rest.y * scale, d: st.rest.d * scale }); frames.push({ t: m / k, g: Tracker.plane(d, w * h, 4, mode), ...Tracker.hues(d, w, h, 4) }); last = m; target = m + (stride + 0.5) * st.dt; }
    else { if (target >= st.dur - st.dt) break; target += st.dt / 2; }
    busy(`Reading frames, ${Math.min(100, Math.round(100 * (target - t0) / (t1 - t0)))}%`);
  }
  busy('Finding the ball'); await new Promise(r => setTimeout(r, 40));
  if (frames.length < 8) return { pts: [], res: { error: 'few' } };
  const o = P.trackClip(frames, w, h, scale, setup(), st.W, st.H, st.dt * stride / k);
  o.pts.forEach(q => q.t *= k); return o;
}
function remeasure() {
  const k = slow(), pts = st.pts.map(q => ({ ...q, t: q.t / k }));
  try { st.res = pts.length < (st.view === 'free' ? 4 : 6) ? { error: 'few' } : P.measure(setup(), pts, st.W, st.H, st.dt / k); } catch (e) { console.error(e); st.res = { error: 'fit' }; }
  if (st.res.goal) { st.autoGoal = st.res.goal; st.odds = st.res.goals; }
  st.res.shadow = st.pts.some(q => q.manual) ? 0 : st.shadow;
  st.sum = P.summary(st.res, goal().w); st.slowHint = null;
  if (!st.res.error && k === 1 && st.view !== 'free') { try { st.slowHint = E.checkTiming(P.input({ ...setup(), goal: goal() }, pts, st.W, st.H, st.dt / k), st.res); } catch {} }
  st.pred = st.res.error ? null : P.predictor(st.res); showResult(); draw();
}
let later; const remeasureSoon = () => { clearTimeout(later); later = setTimeout(remeasure, 250); };

/* ---------- finding the ball and the kick without a tap ---------- */
async function readSmall(t0, t1, gap, w, h) { // small pictures of a stretch of the clip, taken while it plays, which is much faster than stepping
  const L = [], add = m => { if (!L.length || m > L[L.length - 1].t + Math.max(1e-4, gap)) L.push({ t: m, p: pixels(w, h).slice() }); }; stopPlay();
  await seek(t0 + st.dt / 2); if (hasVFC) {
    let on = true; const cb = (_, m) => { if (!on) return; if (m.mediaTime <= t1) add(m.mediaTime); video.requestVideoFrameCallback(cb); }; video.requestVideoFrameCallback(cb); video.playbackRate = 1;
    try { await video.play(); const start = performance.now(); let was = -1, stuck = 0; while (video.currentTime < t1 && !video.ended && performance.now() - start < 4000 * (t1 - t0) + 3000 && stuck < 40) { await new Promise(r => setTimeout(r, 50)); stuck = video.currentTime === was ? stuck + 1 : 0; was = video.currentTime; busy(`Looking for the ball, ${clamp(Math.round(100 * (was - t0) / (t1 - t0)), 0, 100)}%`); } } catch {}
    on = false; video.pause();
  }
  // step through whatever playing missed
  const want = Math.max(gap, 1.5 * st.dt) * 1.7, holes = []; let last = t0; for (const f of L) { if (f.t - last > want) holes.push([last, f.t]); last = f.t; } if (t1 - last > want) holes.push([last, Math.min(t1, st.dur)]);
  for (const [a, b] of holes) for (let t = a + Math.max(gap, st.dt) + st.dt / 2; t < b; t += Math.max(gap, st.dt)) { const m = await seek(t); if (!L.some(f => Math.abs(f.t - m) < 1e-4)) L.push({ t: m, p: pixels(w, h).slice() }); }
  return L.sort((a, b) => a.t - b.t);
}
async function autoFind(near) { // likely balls in video pixels, best first. near: where it was in clips like this one
  const span = Math.min(st.dur, 20), k = Math.min(1, (span > 8 ? 480 : 640) / Math.max(st.W, st.H)), w = Math.round(st.W * k), h = Math.round(st.H * k), F = await readSmall(0, span, Math.max(0.6 * st.dt, 1 / 15 - 0.4 * st.dt), w, h);
  busy('Looking for the ball'); await new Promise(r => setTimeout(r, 20));
  return Finder.search(F, w, h, 4).map(b => { const o = { x: b.x / k, y: b.y / k, d: b.d / k, t: b.t, t0: b.t0, rough: b.looks || b.score < 0.95, score: b.score + (b.y > 0.45 * h ? 0.25 : 0), small: b, k, w, h };
    if (near) { const e = Math.min(...near.map(n => Math.hypot(o.x - n.x, o.y - n.y) / n.d / 4 + Math.abs(Math.log(o.d / n.d)) * 2)); o.score += Math.max(0, 1 - e); } return o; }).sort((a, b) => b.score - a.score);
}
async function useBallAt(c) { // sets the resting ball and the kick from one of those
  if (c.rough) for (const t of [c.t0 - 0.3, c.t0 - 0.05, c.t0 - 0.6]) { if (t < 0) continue; // a less certain find is only roughly sized: measure it as a tap would
    await seek(t); const g = guessBall(c.x, c.y); if (g.d === st.W / 32 || Math.hypot(g.x - c.x, g.y - c.y) > 0.35 * Math.max(c.d, g.d) || g.d < 0.65 * c.d || g.d > 3.5 * c.d) continue;
    c = { ...c, x: g.x, y: g.y, d: g.d, small: { ...c.small, x: g.x * c.k, y: g.y * c.k, d: g.d * c.k } }; break; }
  const F = await readSmall(Math.max(0, c.t0 - 0.3), Math.min(st.dur, c.t + 0.5), 0, c.w, c.h); if (F.length < 3) return false;
  const l = Finder.leaves(F, c.w, c.h, 4, c.small); st.tKick = F[l.i].t; st.restT = st.tKick; st.rest = { x: c.x + l.dx / c.k, y: c.y + l.dy / c.k, d: c.d }; $('ring').value = c.d; return true;
}

/* ---------- finding the goal without a tap ---------- */
const netFor = () => JSON.stringify([st.rest && [Math.round(st.rest.x), Math.round(st.rest.y), Math.round(st.rest.d)], st.tKick, ball().r, typedGoal()]);
async function findNet() { // sets the corners at the kick. st.netBy: 'sure', 'guess', null when nothing was found, 'you' once a corner is moved by hand
  const k = Math.min(1, 1920 / Math.max(st.W, st.H)), w = Math.round(st.W * k), h = Math.round(st.H * k), T = st.tKick, file = video.src; st.netFor = netFor();
  const grab = async t => { busy('Looking for the net'); await seek(t + st.dt / 2); await new Promise(r => setTimeout(r, 20)); return video.src === file ? { p: pixels(w, h).slice(), W: w, H: h } : null; };
  const times = [T, T - 0.5, T + 0.6, T - 1.2, T + 1.2].filter(t => t >= 0 && t < st.dur - 0.1), r = await Net.locate(grab, times, { x: st.rest.x * k, y: st.rest.y * k, d: st.rest.d * k, r: ball().r }, typedGoal() ? [typedGoal()] : P.GOALS, Tracker);
  if (video.src !== file) return null; await seek(T + st.dt / 2); busy(); if (!r) { st.netBy = null; return null; }
  st.netBy = r.sure ? 'sure' : 'guess'; return Object.fromEntries(Object.entries(r.corners).map(([n, p]) => [n, [clamp(p[0] / k, 0, st.W), clamp(p[1] / k, 0, st.H)]]));
}
const NET = { sure: 'This looks like your net. Drag any corner that’s off, then press the button below.', guess: 'This may be the net. Check all four corners and drag them into place.', none: 'The net could not be found. Drag the four markers to its corners.', you: 'Drag the four markers to the corners of the goal.' };
const middle = () => { const w = st.W, h = st.H; return { bl: [w * .35, h * .5], br: [w * .65, h * .5], tr: [w * .65, h * .32], tl: [w * .35, h * .32] }; };
async function seekNet(again) { // on the goal step: look, unless the corners were set by hand
  if (st.view !== 'goal' || !st.rest || st.tKick == null) return; if (!again && (st.netBy === 'you' || st.corners && st.netFor === netFor())) return;
  const wait = on => { $('go-track').disabled = $('find-net').disabled = $('goal-size').disabled = on; $('measure').classList.toggle('locked', on); }; wait(true); stopPlay(); let c = null; try { c = await findNet(); } catch (e) { console.warn('Net finder', e); st.netBy = null; busy(); } wait(false);
  if (c && st.res) stale(); st.corners = c || st.corners || middle(); showNet(); draw();
}
function showNet() { if (st.step === 'goal' && st.view === 'goal') hint(NET[st.netBy || 'none'] + (st.netBy !== 'you' && st.netBy !== 'sure' && $('goal-size').value === 'auto' ? ' Choosing the goal size helps to find it.' : '')); }
$('find-net').onclick = () => seekNet(true);

/* ---------- which foot ---------- */
let footer = null;
async function findFoot() {
  if (!st.ready || st.tKick == null || !st.rest) return;
  const here = st.now, clip = video.src; stopPlay(); $('find-foot').disabled = true; $('measure').classList.add('locked');
  try {
    busy('Working out the kicking foot');
    footer ||= (await import('./kicking-foot/kicking-foot.js')).createFootDetector({ modelBase: './kicking-foot/' });
    const k = slow(), n = Math.floor(st.dur / st.dt), s = Math.min(1, 1280 / Math.max(st.W, st.H)), pic = () => { const c = document.createElement('canvas'); c.width = Math.round(st.W * s); c.height = Math.round(st.H * s); c.getContext('2d').drawImage(video, 0, 0, c.width, c.height); return c; };
    const r = await footer.detect({ getFrame: i => seek((i + 0.5) * st.dt, pic), frameCount: n, fps: k / st.dt, contactFrame: Math.round(st.tKick / st.dt), ball: { x: st.rest.x * s, y: st.rest.y * s, r: st.rest.d * s / 2 }, view: st.view === 'side' ? 'side' : 'behind',
      onProgress: (f, stage) => busy(stage === 'model' ? `Getting the foot detector, ${Math.round(f * 100)}% (first time only)` : 'Working out the kicking foot') });
    st.footInfo = r; if (video.src !== clip) return;
    if (st.footBy !== 'you') { st.foot = r.foot === 'left' ? 'L' : r.foot === 'right' ? 'R' : null; st.footBy = r.foot ? (r.needsConfirm ? 'guess' : 'video') : null; }
    st.footMsg = r.needsConfirm || !r.foot ? r.message : '';
  } catch (e) { console.warn('Foot detection failed', e); st.footMsg = 'The foot could not be worked out here. Pick it yourself.'; }
  finally { busy(); $('find-foot').disabled = false; $('measure').classList.remove('locked'); await seek(here + st.dt / 2); showFoot(); }
}
$('find-foot').onclick = () => { st.footBy = null; findFoot(); };

/* ---------- drawing over the video ---------- */
function draw() {
  const c = over.getContext('2d'), k = over.width / st.W, r = over.width / over.getBoundingClientRect().width || 1; c.clearRect(0, 0, over.width, over.height); if (!st.ready) return;
  const X = p => { p = here(p); return [p[0] * k, p[1] * k]; }, ring = (x, y, R, col, w = 2) => { [x, y] = here([x, y]); c.beginPath(); c.arc(x * k, y * k, R, 0, 7); c.lineWidth = (w + 2) * r; c.strokeStyle = '#0009'; c.stroke(); c.lineWidth = w * r; c.strokeStyle = col; c.stroke(); };
  const line = (P, col, w, dash) => { if (P.length < 2) return; c.beginPath(); P.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](...X(p))); c.lineJoin = c.lineCap = 'round'; c.setLineDash([]); c.lineWidth = (w + 2.5) * r; c.strokeStyle = '#0007'; c.stroke(); c.setLineDash((dash || []).map(v => v * r)); c.lineWidth = w * r; c.strokeStyle = col; c.stroke(); c.setLineDash([]); };
  const s = st.step, K = slow(), M = s === 'track' || s === 'result' ? sway() : null, here = p => M ? Tracker.move(M, p[0], p[1]) : p; // marks are kept as in the kick frame, and move with the picture
  if (st.corners && st.view === 'goal' && s !== 'clip') { const q = st.corners; line([q.bl, q.tl, q.tr, q.br, q.bl], s === 'goal' ? '#fff' : '#ffffffb0', s === 'goal' ? 2 : 1.2);
    if (s === 'goal') Object.values(q).forEach(p => { ring(...p, 11 * r, HOT, 3); c.fillStyle = '#fff'; c.beginPath(); c.arc(p[0] * k, p[1] * k, 2 * r, 0, 7); c.fill(); }); }
  if (s === 'player' && st.player && !cutOff()) { const { head, feet } = st.player; line([head, feet], HOT, 3); ring(...head, 10 * r, '#fff'); ring(...feet, 10 * r, '#fff'); }
  if (s === 'goal' && st.view === 'side' && st.ref) { line([st.ref.a, st.ref.b], HOT, 3); ring(...st.ref.a, 9 * r, '#fff'); ring(...st.ref.b, 9 * r, '#fff'); }
  if (st.rest && s === 'ball') { ring(st.rest.x, st.rest.y, st.rest.d / 2 * k, HOT, 2.5); c.fillStyle = HOT; c.beginPath(); c.arc(st.rest.x * k, st.rest.y * k, 2 * r, 0, 7); c.fill(); }
  if (s === 'track' || s === 'result') {
    if (st.pred) { const t0 = st.res.t0, t1 = st.res.view === 'goal' && st.res.reaches ? t0 + st.res.val[6] : st.res.lastT, L = [], upto = st.playing ? Math.min(t1, st.now / K) : t1; for (let i = 0; i <= 60; i++) { const q = st.pred(t0 + (t1 - t0) * i / 60); if (t0 + (t1 - t0) * i / 60 <= upto + 1e-6) L.push([q.x, q.y]); } line(L, HOT, 4); if (L.length === 61 && st.res.reaches) ring(...L[60], 7 * r, '#fff', 2.5); }
    if (s === 'track') st.pts.forEach(q => { c.fillStyle = q.manual ? '#7fd0ff' : '#fff'; c.beginPath(); c.arc(...X([q.x, q.y]), 2.6 * r, 0, 7); c.fill(); });
    const q = ptNow(); if (q && !st.playing) ring(q.x, q.y, Math.max(9 * r, (q.d || 0) * 0.75 * k), q.manual ? '#7fd0ff' : '#fff', 2);
  }
  if (st.drag && st.drag.at) loupe(c, here(st.drag.at), r, k);
}
function loupe(c, p, r, k) { // enlarged view beside the finger
  const R = Math.min(over.width * 0.17, 95 * r), z = Math.max(4 * r, k * 3.5), left = p[0] * k > over.width / 2, cx = left ? R + 8 * r : over.width - R - 8 * r, cy = R + 8 * r, n = R / z;
  c.save(); c.beginPath(); c.arc(cx, cy, R, 0, 7); c.fillStyle = '#000'; c.fill(); c.clip(); try { c.drawImage(video, p[0] - n, p[1] - n, 2 * n, 2 * n, cx - R, cy - R, 2 * R, 2 * R); } catch {}
  c.strokeStyle = HOT; c.lineWidth = 1.5 * r; c.beginPath(); if (st.step === 'ball') c.arc(cx + (st.rest.x - p[0]) * z, cy + (st.rest.y - p[1]) * z, st.rest.d / 2 * z, 0, 7); else { c.moveTo(cx - R, cy); c.lineTo(cx - 5 * r, cy); c.moveTo(cx + 5 * r, cy); c.lineTo(cx + R, cy); c.moveTo(cx, cy - R); c.lineTo(cx, cy - 5 * r); c.moveTo(cx, cy + 5 * r); c.lineTo(cx, cy + R); } c.stroke();
  c.restore(); c.beginPath(); c.arc(cx, cy, R, 0, 7); c.strokeStyle = '#fff'; c.lineWidth = 3 * r; c.stroke();
}
const sway = () => { if (!st.still) return null; const t = st.now / slow(); let b = st.still[0]; for (const q of st.still) if (Math.abs(q.t - t) < Math.abs(b.t - t)) b = q; return b.m; };
const ptNow = () => st.pts.find(q => Math.abs(q.t - st.now) < st.dt * 0.45);
const at = e => { const b = over.getBoundingClientRect(), x = clamp((e.clientX - b.left) / b.width, 0, 1) * st.W, y = clamp((e.clientY - b.top) / b.height, 0, 1) * st.H, u = st.W / b.width, M = st.step === 'track' ? sway() : null;
  if (!M) return [x, y, u]; let p = [x, y]; for (let i = 0; i < 6; i++) { const q = Tracker.move(M, p[0], p[1]); p = [p[0] + x - q[0], p[1] + y - q[1]]; } return [...p, u]; }; // back to the kick frame
const remember = () => { st.undo.push(JSON.stringify(st.pts)); if (st.undo.length > 60) st.undo.shift(); };
over.onpointerdown = e => {
  if (!st.ready) return; const [x, y, u] = at(e), s = st.step; stopPlay();
  if (s === 'ball') { const b = st.rest, d = b ? Math.hypot(x - b.x, y - b.y) : 1e9;
    if (b && Math.abs(d - b.d / 2) < Math.min(14 * u, b.d * 0.22 + 5 * u) && d > b.d * 0.3) st.drag = { k: 'size' };
    else { if (!b || d > b.d / 2) { st.rest = guessBall(x, y); st.restT = st.now; } st.drag = { k: 'ball', dx: st.rest.x - x, dy: st.rest.y - y }; } $('ring').value = st.rest.d; st.drag.at = [st.rest.x, st.rest.y]; }
  else if (s === 'goal' || s === 'player') { const H = s === 'player' ? (cutOff() ? null : st.player) : { side: st.ref, goal: st.corners }[st.view]; let b = null, m = 48 * u; for (const k in H) if (k !== 'moved') { const d = Math.hypot(H[k][0] - x, H[k][1] - y); if (d < m) { m = d; b = k; } } if (b) st.drag = { k: 'pt', H, b, dx: H[b][0] - x, dy: H[b][1] - y, at: H[b] }; }
  else if (s === 'track') { remember(); let q = ptNow(); const near = q && Math.hypot(q.x - x, q.y - y) < 30 * u; if (!q) { q = { t: st.now, x, y, d: 0 }; st.pts.push(q); st.pts.sort((a, b) => a.t - b.t); } if (!near) { q.x = x; q.y = y; } q.manual = true; st.drag = { k: 'track', q, dx: q.x - x, dy: q.y - y, at: [q.x, q.y] }; }
  if (st.drag) { over.setPointerCapture(e.pointerId); e.preventDefault(); draw(); }
};
over.onpointermove = e => { const g = st.drag; if (!g) return; const [x, y] = at(e);
  if (g.k === 'size') { st.rest.d = clamp(2 * Math.hypot(x - st.rest.x, y - st.rest.y), 6, st.W / 3); $('ring').value = st.rest.d; }
  else if (g.k === 'ball') { st.rest.x = x + g.dx; st.rest.y = y + g.dy; g.at = [st.rest.x, st.rest.y]; }
  else if (g.k === 'pt') { g.at = g.H[g.b] = [x + g.dx, y + g.dy]; if (g.H.moved) g.H.moved[g.b] = true; }
  else { g.q.x = x + g.dx; g.q.y = y + g.dy; g.at = [g.q.x, g.q.y]; } draw(); };
over.onpointerup = over.onpointercancel = () => { const g = st.drag; st.drag = null; if (g) { if (g.k === 'track') remeasureSoon(); else { if (g.k === 'pt' && g.H === st.corners) { st.netBy = 'you'; showBar(); } stale(); syncForms(); } draw(); } };
const stale = () => { st.pts = []; st.still = null; st.res = st.sum = st.pred = st.footInfo = null; st.autoGoal = null; st.goalOk = false; steps(); };
function guessBall(x, y) { // the patch around the tap that differs from the grass: its centre and size
  const R = Math.round(st.W / 16), s = 2 * R, c = document.createElement('canvas'); c.width = c.height = s; const q = c.getContext('2d'); q.drawImage(video, x - R, y - R, s, s, 0, 0, s, s); const d = q.getImageData(0, 0, s, s).data, miss = { x, y, d: st.W / 32 };
  const edge = [[], [], []]; for (let i = 0; i < s; i += 2) for (const p of [i, (s - 1) * s + i, i * s, i * s + s - 1]) for (let j = 0; j < 3; j++) edge[j].push(d[4 * p + j]);
  const bg = edge.map(a => a.sort((m, n) => m - n)[a.length >> 1]), on = p => Math.hypot(d[4 * p] - bg[0], d[4 * p + 1] - bg[1], d[4 * p + 2] - bg[2]) > 60;
  let p0 = -1, m = 1e9; for (let p = 0; p < s * s; p++) if (on(p)) { const e = Math.hypot(p % s - R, Math.floor(p / s) - R); if (e < m) { m = e; p0 = p; } } if (p0 < 0 || m > R / 3) return miss;
  const seen = new Uint8Array(s * s), Q = [p0]; seen[p0] = 1; let n = 0, sx = 0, sy = 0, x0 = s, x1 = 0, y0 = s, y1 = 0;
  while (Q.length) { const p = Q.pop(), px = p % s, py = Math.floor(p / s); n++; sx += px; sy += py; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); if (px < 1 || py < 1 || px > s - 2 || py > s - 2) return miss; for (const r of [p - 1, p + 1, p - s, p + s]) if (!seen[r] && on(r)) { seen[r] = 1; Q.push(r); } }
  const w = x1 - x0 + 1, h = y1 - y0 + 1; if (n < 30 || w / h > 1.45 || h / w > 1.45 || n / (w * h) < 0.6) return miss;
  return { x: x - R + sx / n + .5, y: y - R + sy / n + .5, d: 2 * Math.sqrt(n / Math.PI) };
}
over.onkeydown = e => { const n = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (n && st.ready) { e.preventDefault(); stopPlay(); stepFrame(n); } };

/* ---------- steps ---------- */
$('steps').innerHTML = STEPS.map(([k, n]) => `<li><button data-go="${k}">${n}</button></li>`).join('');
const can = k => k === 'clip' || k === 'batch' && batch.on || st.ready && (k === 'ball' || k === 'player' && st.rest && st.tKick != null || k === 'goal' && st.rest && st.tKick != null && playerSet() || (k === 'track' || k === 'result') && !!st.res);
function steps() { document.querySelectorAll('[data-go]').forEach(b => { const k = b.dataset.go; b.disabled = !can(k); k === st.step ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'); }); $('steps').hidden = st.step === 'batch'; $('kick-at').textContent = st.tKick == null ? 'not set' : st.tKick.toFixed(3) + ' s'; document.querySelector('[data-step=ball] [data-next]').disabled = !can('player'); document.querySelector('[data-step=player] [data-next]').disabled = !can('goal'); }
function go(k) {
  if (!can(k)) return; st.step = k; document.querySelectorAll('[data-step]').forEach(d => d.hidden = d.dataset.step !== k); syncForms(); steps();
  if (k === 'batch') hint(''); else if (k !== 'clip') hint(HINT[k === 'goal' ? { side: 'ref', free: 'free' }[st.view] || k : k === 'player' && cutOff() ? 'free' : k]);
  if (k === 'player' && !st.player) { const b = st.rest, h = b.d * 7.5, x = clamp(b.x + (b.x > st.W / 2 ? 1 : -1) * b.d * 2.5, 30, st.W - 30), y = Math.min(st.H - 10, b.y + b.d / 2); st.player = { head: [x, Math.max(10, y - h)], feet: [x, y], moved: { head: false, feet: false } }; steps(); syncForms(); }
  if (k === 'goal') { if (st.view === 'goal' && !st.sample) { const old = st.corners; st.corners ||= middle(); (async () => { const c = !old && batch.on && batch.refs.length && await placeNet(); if (c) { st.corners = c; st.netBy = 'sure'; st.netFor = netFor(); showNet(); draw(); } else { if (!old) st.corners = null; await seekNet(); showNet(); } })(); } else st.corners ||= middle(); if (!st.ref) usePlayer(); }
  if ((k === 'ball' || k === 'goal' || k === 'player') && st.tKick != null) seek(st.tKick + st.dt / 2);
  draw();
}
document.addEventListener('click', e => { const g = e.target.closest('[data-go]'), n = e.target.closest('[data-next]'); if (g) go(g.dataset.go); if (n) go(STEPS[STEPS.findIndex(s => s[0] === st.step) + 1][0]); });
document.querySelectorAll('[name=view]').forEach(r => r.onchange = () => { st.view = r.value; syncForms(); if (st.res) stale(); draw(); });
function freshForms() { // nothing from a sample or the last clip carries over to a new one
  st.step = 'clip'; if (st.sample) { $('goal-size').value = 'auto'; $('ball-size').value = '5'; $('tall-ft').value = ''; $('tall-in').value = '0'; } loadPrefs(); $('slow').value = '1';
  $('dist').value = ''; $('roll-auto').checked = true; $('cut-off').checked = false; $('phone-ft').value = '';
}
for (const i of ['record', 'upload']) $(i).onchange = async e => {
  const L = [...e.target.files]; e.target.value = ''; if (!L.length || batch.busy) return; freshForms();
  if (L.length > 1) return newBatch(L);
  batch.on = false; batch.items = []; batch.open = null; showBar();
  if (!await openVideo(L[0], L[0].name, null)) return; st.view = document.querySelector('[name=view]:checked').value; const says = $('hint').textContent;
  let ok = false; $('measure').classList.add('locked'); try { const C = await autoFind(); ok = C.length > 0 && await useBallAt(C[0]); } catch (err) { console.warn('Ball finder', err); } $('measure').classList.remove('locked');
  if (!ok) { st.rest = null; st.tKick = null; await seek(0); } busy(); go('ball'); hint(ok ? 'Is the ring on the ball? Check the ring and the kick frame, then press Next. Tap the ball if it’s wrong.' : says && HINT.ball);
};
$('ring').oninput = e => { if (st.rest) { st.rest.d = +e.target.value; stale(); draw(); } };
$('set-kick').onclick = () => { st.tKick = st.now; stale(); };
$('find-kick').onclick = async () => {
  if (!st.rest) return hint('Tap the ball first.'); if ((st.restT ?? 0) > st.now) await seek(st.restT);
  // The kicker may hide the ball on the run-up, so the kick is the last frame in which it still looks the same.
  // A hand-held phone drifts, so the ball is followed by a few pixels a frame while it looks the same.
  const b = st.rest, s = 40, m = 2, n = s + 2 * m, cell = b.d * 1.2 / s, c = document.createElement('canvas'); c.width = c.height = n; const q = c.getContext('2d', { willReadFrequently: true });
  let ox = 0, oy = 0; const look = () => { const e = cell * n; q.drawImage(video, b.x + ox - e / 2, b.y + oy - e / 2, e, e, 0, 0, n, n); return q.getImageData(0, 0, n, n).data; };
  const ref = look().slice(), from = st.now; let last = st.now, gone = 0, prev = st.now, lx = 0, ly = 0;
  const differ = (d, sx, sy) => { let e = 0; for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const i = 4 * ((y + m) * n + x + m), k = 4 * ((y + m + sy) * n + x + m + sx); e += Math.abs(d[k] - ref[i]) + Math.abs(d[k + 1] - ref[i + 1]) + Math.abs(d[k + 2] - ref[i + 2]); } return e / (3 * s * s); };
  while (st.now < Math.min(st.dur - st.dt, from + 6)) {
    const t = await seek(st.now + 1.5 * st.dt); if (t <= prev) break; prev = t;
    const d = look(); let e = 1e9, bx = 0, by = 0; for (let y = -m; y <= m; y++) for (let x = -m; x <= m; x++) { const v = differ(d, x, y); if (v < e) { e = v; bx = x; by = y; } }
    if (e < 16) { last = t; gone = 0; lx = ox += bx * cell; ly = oy += by * cell; } else if (t - last > 0.45) { gone = 1; break; }
    busy('Looking for the kick');
  }
  busy(); if (gone) { st.tKick = last; if (Math.hypot(lx, ly) > cell) { b.x += lx; b.y += ly; st.restT = last; } stale(); await seek(last + st.dt / 2); hint('Check this is the last frame before the ball moves. Step a frame either way if not.'); } else hint('No kick found after this frame. Step to it and press Use this frame.');
};
function useBall() { const b = st.rest; if (!b) return; st.ref = { a: [b.x - b.d / 2, b.y], b: [b.x + b.d / 2, b.y] }; $('ref-len').value = (2 * ball().r * FT).toFixed(2); draw(); }
function usePlayer() { if (!playerSet() || !st.player) return useBall(); st.ref = { a: [...st.player.head], b: [...st.player.feet] }; $('ref-len').value = (tall() * FT).toFixed(2); draw(); }
$('ref-player').onclick = () => { usePlayer(); stale(); };
$('ref-ball').onclick = () => { useBall(); stale(); }; $('ref-post').onclick = () => { $('ref-len').value = (goal().h * FT).toFixed(2); const x = st.W * .7; st.ref = { a: [x, st.H * .3], b: [x, st.H * .6] }; stale(); draw(); };
async function measureClip() { // tracks the ball and works out the numbers
  st.autoGoal = null; const o = await runTrack(); st.pts = o.pts; st.still = o.still; st.shadow = o.shadow; st.sizeSd = o.sizeSd; if (o.rest) { st.rest = { ...o.rest }; $('ring').value = st.rest.d; }
  st.autoGoal = o.res.goal || null; st.odds = o.res.goals; st.moved = o.moved; st.undo = []; st.autoN = o.pts.length; remeasure(); busy();
}
async function doTrack() {
  $('go-track').disabled = $('retrack').disabled = true;
  try { await measureClip(); await seek(st.tKick + st.dt / 2); go(st.res.error || Object.values(st.sum).every(q => !q || q.value === null || typeof q === 'number') ? 'track' : 'result'); if (st.footBy !== 'you' && !st.sample && !st.footInfo) await findFoot(); }
  catch (e) { console.error(e); busy(); hint('Tracking stopped on an error. Try again, or use a shorter clip.'); }
  $('go-track').disabled = $('retrack').disabled = false;
}
$('go-track').onclick = $('retrack').onclick = () => batch.on && batch.open && (batch.open.state === 'net' || st.netBy === 'you' && batch.open.ref) ? netMarked() : doTrack();
const ptStep = n => { const L = st.pts.map(q => q.t), t = n > 0 ? L.find(t => t > st.now + st.dt * .5) : L.filter(t => t < st.now - st.dt * .5).pop(); if (t != null) seek(t + st.dt / 2); };
$('prev-pt').onclick = () => ptStep(-1); $('next-pt').onclick = () => ptStep(1);
$('del-pt').onclick = () => { const q = ptNow(); if (!q) return hint('No point in this frame.'); remember(); st.pts = st.pts.filter(a => a !== q); remeasureSoon(); draw(); };
$('undo').onclick = () => { const u = st.undo.pop(); if (u) { st.pts = JSON.parse(u); remeasureSoon(); draw(); } };
document.querySelectorAll('[name=roll]').forEach(r => r.onchange = () => st.pts.length && remeasure()); $('slow').onchange = () => { st.pts.length && remeasure(); };
for (const i of ['tall-ft', 'tall-in', 'cut-off']) $(i).addEventListener('input', () => { syncForms(); steps(); if (i === 'cut-off') { stale(); draw(); hint(cutOff() ? '' : HINT.player); } });
PREF.concat('ref-len', 'dist', 'phone-ft').forEach(i => $(i).addEventListener('change', () => { st.autoGoal = null; if (i === 'goal-size') st.goalOk = true; syncForms(); steps(); savePrefs(); if (st.step === 'goal' && i.startsWith('goal') && st.netBy !== 'you' && !st.sample) seekNet(); else if (st.pts.length) remeasureSoon(); }));

/* ---------- result ---------- */
const WHY = { few: 'Too few tracked points', fit: 'The path doesn’t look like a ball in flight', loose: 'Too uncertain to show', side: 'Can’t be seen from the side', nogoal: 'No goal in this clip', goalsize: 'Confirm the goal size first', brief: 'The ball wasn’t seen for long enough', player: 'The marks on the player don’t fit', bounce: 'The ball hit the ground first', short: 'The ball didn’t reach the goal', early: 'The ball was lost too early', hidden: 'The player hid the ball at the start', shadow: 'The tracker may have followed the shadow', corners: 'The goal corners don’t fit' };
const range = q => 1.64 * (q.sd ?? 0), sideWord = v => v < 0 ? 'left' : 'right';
const ft = v => Math.abs(v).toFixed(1);
function onTarget(m) { const G = goal(), r = ball().r * FT; return Math.abs(m.across.value) < G.w * FT / 2 - r && m.height.value < G.h * FT - r; }
function showResult() {
  const m = st.sum, R = st.res; if (!m) return; const no = q => `<dd class="no">Not shown</dd><p>${WHY[q.why] || WHY.fit}</p>`;
  const row = (n, h, c = '') => `<div class="${c}"><dt>${n}</dt>${h}</div>`, pm = (q, u, d = 1) => `<p>Give or take ${range(q).toFixed(d)}${u === '°' ? '' : ' '}${u}</p>`;
  const curve = q => q.value === null ? no(q) : Math.abs(q.value) < range(q) ? `<dd class="no">No clear curve</dd><p>Less than ${Math.max(.1, range(q)).toFixed(1)} ft</p>` : `<dd>${ft(q.value)}<small>ft ${sideWord(q.value)}</small></dd>${pm(q, 'ft')}`;
  $('stats').innerHTML = row('Speed off the foot', m.speed.value === null ? no(m.speed) : `<dd>${Math.round(m.speed.value)}<small>mph</small></dd><p>Give or take ${Math.max(1, Math.round(range(m.speed)))} mph${m.atGoal ? `. ${Math.round(m.atGoal)} mph at the goal line, after ${m.time.toFixed(2)} s` : ''}</p>`, 'lead')
    + row('Lift angle', m.lift.value === null ? no(m.lift) : m.lift.ground ? '<dd class="no">Stayed on the ground</dd>' : `<dd>${m.lift.value.toFixed(1)}<small>°</small></dd>${pm(m.lift, '°')}`) + row('Curve', curve(m.curve))
    + (st.view !== 'goal' ? '' : row('Height at the goal', m.height.value === null ? no(m.height) : m.height.ground ? '<dd class="no">On the ground</dd>' : `<dd>${ft(m.height.value)}<small>ft</small></dd>${pm(m.height, 'ft')}`) + row('From the middle', m.across.value === null ? no(m.across) : `<dd>${ft(m.across.value)}<small>ft ${sideWord(m.across.value)}</small></dd>${pm(m.across, 'ft')}`));
  $('track-note').textContent = R.error ? `${st.pts.length} points found, which is not enough to measure the shot. Tap the ball in at least ${st.view === 'free' ? 4 : 6} frames of its flight, or check the kick frame and track again.` : `${st.pts.length} points found and ${R.used.length} used. Points after the ball lands, ${st.view === 'goal' ? 'or passes the goal,' : 'or hits something,'} are left out.`;
  const A = [], add = h => A.push(`<div class="alert">${h}</div>`);
  if (st.moved) add('<p><b>The phone seems to have moved.</b> The numbers assume it was still, so they may be well off. Use a tripod and film again.</p>');
  if (st.slowHint) add(`<p><b>This clip looks slowed down about ${st.slowHint} times.</b> The ball falls too slowly for real life, so the speed above is too low.</p><p><button id="fix-slow">Treat it as slowed ${st.slowHint} times</button></p>`);
  if (R.ground && document.querySelector('[name=roll]:checked').value === 'auto') add('<p><b>Read as a shot along the ground.</b> If the ball was in the air, the tracker may have followed its shadow. Check the path.</p><p><button data-go="track">Check the path</button></p>');
  if (!st.gapKnown && !st.sample) add('<p><b>Frame timing could not be read.</b> Speed uses a guess of 30 frames a second.</p>');
  if (!R.error && st.view === 'free' && m.speed.value !== null && m.lift.value === null && $('phone-ft').value === '') add('<p><b>Want the lift angle?</b> Enter how high the phone was off the ground.</p><p><button data-go="goal">Add the phone’s height</button></p>');
  if (!R.error && st.view === 'goal' && (m.dist || m.speed.value === null)) { // with no speed, a wrong goal size is the first thing to check
    const G = goal(), auto = $('goal-size').value === 'auto', name = `${+(G.w * FT).toFixed(1)} × ${+(G.h * FT).toFixed(1)} ft`, yd = v => (v / .9144).toFixed(1), sure = st.odds?.[0]?.p > .9;
    const D = !m.dist ? '' : dist() ? `Ball to goal line: ${yd(dist())} yards, as you entered.` : `Ball to goal line: about ${yd(m.dist.value)} yards, give or take ${yd(1.64 * m.dist.sd)}.`;
    add(auto ? `<p><b>Is the goal ${name}?</b> That is the ${sure ? 'best' : 'closest'} match to the player’s height and the ball${sure ? '' : ', but it is not certain'}. ${m.dist ? 'Every number here depends on it.' : 'A wrong size can hide the speed.'}</p>${D && `<p>${D}</p>`}<p class="row"><button id="goal-yes">Yes, ${name}</button><select id="goal-pick" aria-label="Choose another goal size"><option value="">No, it’s…</option>${GOALS.map((g, i) => Math.abs(g[1] / FT - G.w) < .02 ? '' : `<option value="${i}">${g[0]}</option>`).join('')}<option value="custom">Other, enter it</option></select></p>` : `<p>Goal: ${name}. ${D}</p>`);
  }
  $('alerts').innerHTML = A.join('');
  const setGoal = v => { $('goal-size').value = v; st.goalOk = true; syncForms(); savePrefs(); if (v === 'custom') go('goal'); else { busy('Measuring'); setTimeout(() => { remeasure(); busy(); }, 30); } };
  if ($('goal-yes')) { $('goal-yes').onclick = () => setGoal(String(GOALS.findIndex(g => Math.abs(g[1] / FT - goal().w) < .02))); $('goal-pick').onchange = e => e.target.value && setGoal(e.target.value); } if ($('fix-slow')) $('fix-slow').onclick = () => { $('slow').value = st.slowHint; doTrack(); };
  pictures(m, R); known(m); showFoot();
}
const css2 = `font-family="Barlow,sans-serif" font-size="13" fill="var(--mute)"`;
function face(list, G) { // the goal seen by the shooter, in feet
  const w = G.w * FT, h = G.h * FT, sx = w * .16, top = Math.max(h * .3, ...list.map(d => Math.min(h * .9, d.y - h + 1.2))), xs = Math.max(sx, ...list.map(d => Math.min(w * .5, Math.abs(d.x) - w / 2 + 1.2))), W = w + 2 * xs, H = h + top + .5, X = x => x + w / 2 + xs, Y = y => H - .5 - y, u = W / 400; let s = `<rect x="0" y="${Y(0)}" width="${W}" height=".5" fill="var(--pitch2)"/>`;
  for (let x = 0; x <= w; x += w / 16) s += `<path d="M${X(x - w / 2)} ${Y(0)}V${Y(h)}" stroke="var(--line)" stroke-width="${.6 * u}"/>`; for (let y = 0; y <= h; y += h / 6) s += `<path d="M${X(-w / 2)} ${Y(y)}H${X(w / 2)}" stroke="var(--line)" stroke-width="${.6 * u}"/>`;
  s += `<path d="M${X(-w / 2)} ${Y(0)}V${Y(h)}H${X(w / 2)}V${Y(0)}" fill="none" stroke="var(--ink)" stroke-width="${4 * u}"/>`;
  for (const d of list) { const x = X(clamp(d.x, -W / 2 + .5, W / 2 - .5)), y = Y(clamp(d.y, .3, H - .9)); s += (d.sx ? `<ellipse cx="${x}" cy="${y}" rx="${Math.max(d.sx, d.r)}" ry="${Math.max(d.sy, d.r)}" fill="${d.c}" opacity=".22"/>` : '') + `<circle cx="${x}" cy="${y}" r="${d.r}" fill="${d.c}" stroke="var(--bg)" stroke-width="${1.2 * u}"/>` + (d.t ? `<text x="${x}" y="${y + d.r * .45}" font-size="${d.r * 1.3}" font-weight="700" font-family="Barlow,sans-serif" text-anchor="middle" fill="var(--bg)">${d.t}</text>` : ''); }
  return [`0 0 ${W} ${H}`, s];
}
function pictures(m, R) {
  const G = goal(), hit = m.across.value !== null, f = face(hit ? [{ x: m.across.value, y: m.height.value, sx: range(m.across), sy: range(m.height), r: ball().r * FT * 1.15, c: 'var(--hot)' }] : [], G); $('face').setAttribute('viewBox', f[0]); $('face').innerHTML = f[1];
  $('face-cap').textContent = hit ? `Seen by the shooter. ${onTarget(m) ? 'On target.' : 'Off target.'} The shaded area is the likely range.` : 'No placement for this clip.';
  const box = $('plan').parentElement; box.hidden = st.view !== 'goal' || m.curve.value === null; $('face').parentElement.hidden = st.view !== 'goal'; if (box.hidden) return;
  const s = E.shotOf(R.p, R.ground, R.R), F = E.fly(s, 3.5), T = R.val[6], D = -s.p[1], L = []; for (let i = 0; i <= 30; i++) { const a = F.at(T * i / 30); L.push([a[0], -a[1]]); }
  const k = s.v[0] / s.v[1], end = [s.p[0] + D * k, 0], gw = G.w, x0 = Math.min(-1, s.p[0] - .6, end[0] - .6), x1 = Math.max(gw + 1, s.p[0] + .6, end[0] + .6), W = 100, z = W / (x1 - x0), zy = 92 / D, X = p => `${((p[0] - x0) * z).toFixed(1)} ${(10 + p[1] * zy).toFixed(1)}`;
  $('plan').setAttribute('viewBox', '0 0 100 108'); $('plan').innerHTML = `<rect width="100" height="108" fill="var(--soft)"/><path d="M${X([0, 0])}H${(gw - x0) * z}" stroke="var(--ink)" stroke-width="2.4"/><path d="M${X([s.p[0], D])}L${X(end)}" stroke="var(--mute)" stroke-width="1" stroke-dasharray="3 2.5"/><path d="M${L.map(X).join('L')}" fill="none" stroke="var(--hot)" stroke-width="2"/><circle cx="${X(L[0]).split(' ')[0]}" cy="${X(L[0]).split(' ')[1]}" r="2.6" fill="var(--ink)"/>`;
}
function known(m) {
  const K = st.sample && st.sample.known; if (!K) { $('known').innerHTML = ''; return; }
  const sg = v => `${Math.abs(v).toFixed(1)} ft ${sideWord(v)}`, row = (n, q, f, v) => q.value === null ? '' : `<tr><td>${n}</td><td>${f(q.value)}</td><td>${f(v)}</td></tr>`;
  $('known').innerHTML = `<h3>Checked against the known values</h3><table><thead><tr><th>Stat</th><th>Measured</th><th>True</th></tr></thead><tbody>${row('Speed', m.speed, v => v.toFixed(1) + ' mph', K.speed)}${row('Lift', m.lift, v => v.toFixed(1) + '°', K.lift)}${row('Curve', m.curve, sg, K.curve)}${row('Height', m.height, v => v.toFixed(1) + ' ft', K.height)}${row('From the middle', m.across, sg, K.across)}${m.dist ? `<tr><td>Distance</td><td>${(m.dist.value / .9144).toFixed(1)} yd</td><td>${K.dist.toFixed(1)} yd</td></tr><tr><td>Goal width</td><td>${(goal().w * FT).toFixed(1)} ft</td><td>${K.goal[0].toFixed(1)} ft</td></tr>` : ''}</tbody></table>`;
}
function showFoot() { $('foot-L').checked = st.foot === 'L'; $('foot-R').checked = st.foot === 'R'; $('foot-note').textContent = { video: 'Worked out from the video. Change it if it’s wrong.', guess: `Best guess, please check. ${st.footMsg || ''}`, sample: 'Known for this sample. Press the button to see what the video says.', you: 'Picked by you.' }[st.footBy] || st.footMsg || 'Pick the foot so this shot counts toward its stats.'; $('save').disabled = !!st.sample || !st.foot || !st.sum || st.sum.speed.value === null; $('save-note').textContent = st.sample ? 'Sample shots aren’t saved to your stats.' : st.sum && st.sum.speed.value === null ? 'A shot needs a speed before it can be saved.' : ''; }
for (const f of ['L', 'R']) $('foot-' + f).onchange = () => { st.foot = f; st.footBy = 'you'; showFoot(); };

/* ---------- saved shots ---------- */
const store = { rows: [], db: null, col: null, ready: false };
const local = { get() { try { return JSON.parse(localStorage.getItem('shot-log') || '[]'); } catch { return []; } }, set(r) { try { localStorage.setItem('shot-log', JSON.stringify(r)); return true; } catch { return false; } } };
async function openStore() {
  store.rows = local.get(); renderShots();
  try { if (!window.claude?.use) return; const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]); const id = db && user && await user.id(); if (!id) return;
    const col = db.collection('data/users/' + id);
    col.onSnapshot(s => { store.col = col; const rows = s.docs.map(d => ({ ...d.data(), id: d.id })).filter(r => r.kind === 'shot'); if (!s.metadata?.fromCache) { const have = new Set(rows.map(r => r.id)), mine = local.get().filter(r => !have.has(r.id) && !r.synced); mine.forEach(({ id, ...r }) => col.doc(id).set(r).catch(() => {})); rows.push(...mine); local.set(rows.map(r => ({ ...r, synced: true }))); } store.rows = rows; renderShots(); }, () => {});
  } catch (e) { console.warn('Saved shots stay in this browser', e); }
}
async function saveShot(r) { const { id, ...doc } = r; store.rows = [...store.rows.filter(a => a.id !== id), r]; local.set(store.rows); renderShots(); if (store.col) { try { await store.col.doc(id).set(doc); local.set(store.rows.map(a => a.id === id ? { ...a, synced: true } : a)); return 'account'; } catch {} } return 'browser'; }
const newId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function shotDoc() { // the open clip's numbers, as they are saved
  const m = st.sum, v = q => q.value === null ? null : { v: +q.value.toFixed(2), sd: q.sd == null ? null : +q.sd.toFixed(2) }, G = goal();
  return { kind: 'shot', at: Date.now(), name: st.name.slice(0, 80), foot: st.foot, footBy: st.footBy, footConfidence: st.footInfo?.confidence ?? null, view: st.view, ballSize: $('ball-size').value, goal: st.view === 'goal' ? { w: +(G.w * FT).toFixed(2), h: +(G.h * FT).toFixed(2) } : null, distYd: m.dist ? +((dist() ?? m.dist.value) / .9144).toFixed(1) : null, heightIn: tall() ? +(tall() / .0254).toFixed(1) : null, speed: v(m.speed), lift: v(m.lift), curve: v(m.curve), across: v(m.across), height: v(m.height), onTarget: m.across.value === null ? null : onTarget(m) };
}
$('save').onclick = async () => {
  $('save').disabled = true; const it = batch.on && batch.open, id = it ? it.id ||= newId() : newId(), where = await saveShot({ id, ...shotDoc() }); if (it) it.saved = true;
  $('save-note').textContent = where === 'account' ? 'Saved. See it under My shots.' : 'Saved in this browser. See it under My shots.';
};
const avg = (L, f) => { const a = L.map(f).filter(x => x != null); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };
function renderShots() {
  const S = store.rows.slice().sort((a, b) => b.at - a.at), el = $('shots');
  if (!S.length) { el.innerHTML = `<div class="empty"><h2>No shots saved yet</h2><p>Measure a clip, pick the foot and save it. This page will then compare your left and right foot: average and top speed, lift, curve, shots on target and where they went.</p><button class="main" id="to-measure">Measure a shot</button></div>`; $('to-measure').onclick = () => view('measure'); return; }
  const col = f => { const L = S.filter(s => s.foot === f), n = f === 'L' ? 'Left foot' : 'Right foot', sp = avg(L, s => s.speed?.v), top = L.length ? Math.max(...L.map(s => s.speed?.v ?? 0)) : null, t = L.filter(s => s.onTarget != null), F = (v, d, u) => v == null ? '–' : v.toFixed(d) + u, bend = avg(L, s => s.curve && Math.abs(s.curve.v));
    return `<section class="f${f}"><h2>${n}</h2><p>${L.length} ${L.length === 1 ? 'shot' : 'shots'}</p><p class="big">${sp == null ? '–' : Math.round(sp)}<small> mph average</small></p><dl>${[['Top speed', F(top, 0, ' mph')], ['Average lift', F(avg(L, s => s.lift?.v), 1, '°')], ['Average curve', F(bend, 1, ' ft')], ['On target', t.length ? `${t.filter(s => s.onTarget).length} of ${t.length}` : '–']].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl></section>`; };
  // goals differ in size, so each shot is placed by its share of the goal
  const pts = S.filter(s => s.across && s.height).map(s => ({ x: s.across.v / s.goal.w * 24, y: s.height.v / s.goal.h * 8, r: .55, c: `var(--${s.foot === 'L' ? 'left' : 'right'})`, t: s.foot === 'L' ? 'L' : 'R' })), f = face(pts, { w: 24 / FT, h: 8 / FT });
  const c = (q, d, u, w) => !q ? 'Not measured' : (w ? Math.abs(q.v) : q.v).toFixed(d) + u + (w && Math.abs(q.v) >= .05 ? ' ' + sideWord(q.v) : '');
  el.innerHTML = `<div class="feet">${col('L')}<figure><svg viewBox="${f[0]}" role="img" aria-label="Where every saved shot crossed the goal">${f[1]}</svg><figcaption>Where each shot crossed the goal line, as the shooter sees it.</figcaption></figure>${col('R')}</div><h2>All shots</h2><div class="scroll"><table id="log"><thead><tr><th>When</th><th>Foot</th><th>Speed</th><th>Lift</th><th>Curve</th><th>At the goal</th><th></th></tr></thead><tbody>${S.slice(0, 300).map(s => `<tr data-id="${esc(s.id)}"><td data-l="When">${esc(new Date(s.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}</td><td data-l="Foot"><select aria-label="Foot"><option value="L"${s.foot === 'L' ? ' selected' : ''}>Left</option><option value="R"${s.foot === 'R' ? ' selected' : ''}>Right</option></select></td><td data-l="Speed">${c(s.speed, 0, ' mph')}</td><td data-l="Lift">${c(s.lift, 1, '°')}</td><td data-l="Curve">${c(s.curve, 1, ' ft', 1)}</td><td data-l="At the goal">${s.across && s.height ? `${s.height.v.toFixed(1)} ft up, ${c(s.across, 1, ' ft', 1)}` : 'Not measured'}</td><td data-l=""><button>Delete</button></td></tr>`).join('')}</tbody></table></div>`;
}
$('shots').addEventListener('change', e => { const r = e.target.closest('tr'); if (!r) return; const s = store.rows.find(a => a.id === r.dataset.id); if (s) saveShot({ ...s, foot: e.target.value, footBy: 'you' }); });
$('shots').addEventListener('click', e => { const r = e.target.closest('tr[data-id]'); if (!r || e.target.tagName !== 'BUTTON') return; if (e.target.dataset.sure) { const id = r.dataset.id; store.rows = store.rows.filter(a => a.id !== id); local.set(store.rows); store.col?.doc(id).delete().catch(() => {}); renderShots(); } else { e.target.dataset.sure = 1; e.target.textContent = 'Delete for good?'; } });
function view(v) { $('measure').hidden = v !== 'measure'; $('shots').hidden = v !== 'shots'; $('nav-measure').toggleAttribute('aria-current', v === 'measure'); $('nav-shots').toggleAttribute('aria-current', v === 'shots'); stopPlay(); if (v === 'measure') layout(); }
$('nav-measure').onclick = () => view('measure'); $('nav-shots').onclick = () => view('shots');

/* ---------- many clips at once ---------- */
const KEEP = ['W', 'H', 'dur', 'dt', 'gapKnown', 'view', 'corners', 'player', 'autoGoal', 'odds', 'rest', 'restT', 'tKick', 'pts', 'still', 'shadow', 'sizeSd', 'netBy', 'netFor', 'res', 'sum', 'foot', 'footBy', 'footMsg', 'footInfo', 'moved', 'slowHint'];
const B = id => $('b-' + id);
function newBatch(files) {
  stopPlay(); Object.assign(batch, { on: true, busy: false, stop: false, open: null, refs: [], items: files.map((file, i) => ({ file, i, name: file.name, state: 'wait' })) });
  B('ball').innerHTML = $('ball-size').innerHTML; B('goal').innerHTML = '<option value="" disabled>Choose one</option>' + GOALS.map((g, i) => `<option value="${i}">${g[0]}</option>`).join('') + '<option value="custom">Other, enter it</option>';
  for (const [a, b] of BOTH) B(a).value = $(b).value; if ($('goal-size').value === 'auto') B('goal').value = ''; const v = document.querySelector('[name=view]:checked').value; B('view').value = v === 'free' ? 'free' : 'goal';
  B('form').hidden = false; B('list').hidden = true; st.ready = false; over.getContext('2d').clearRect(0, 0, over.width, over.height); batchForm(); showBar(); go('batch'); hint(`${files.length} clips picked.`);
}
const BOTH = [['ball', 'ball-size'], ['circ', 'ball-circ'], ['ft', 'tall-ft'], ['in', 'tall-in'], ['goal', 'goal-size'], ['gw', 'goal-w'], ['gh', 'goal-h']];
function batchForm() {
  const g = B('view').value === 'goal'; B('goal-wrap').hidden = !g; B('custom').hidden = !g || B('goal').value !== 'custom'; B('circ-wrap').hidden = B('ball').value !== 'custom';
  const f = +B('ft').value, m = (f * 12 + (+B('in').value || 0)) * .0254, miss = B('ft').value === '' || m < .8 || m > 2.3 ? 'Enter the player’s height to go on.' : g && !B('goal').value ? 'Choose the goal size to go on.' : ''; B('note').textContent = miss; B('go').disabled = !!miss; B('go').textContent = `Measure ${batch.items.length} clips`;
}
B('form').addEventListener('input', batchForm); B('form').addEventListener('change', batchForm);
B('go').onclick = () => { for (const [a, b] of BOTH) if (B(a).value !== '') $(b).value = B(a).value; batch.view = B('view').value; st.sample = null; $('view-' + batch.view).checked = true; st.view = batch.view; savePrefs(); syncForms(); B('form').hidden = true; B('list').hidden = false; runBatch(); };
const keep = it => { it.snap = Object.fromEntries(KEEP.map(k => [k, st[k]])); it.doc = st.sum && st.sum.speed.value !== null ? shotDoc() : null; it.foot = st.foot; it.footBy = st.footBy; it.slow = st.slowHint; it.why = st.sum?.speed.why; it.state = !st.rest || st.tKick == null ? 'ball' : it.state === 'net' && !st.res ? 'net' : it.doc ? 'done' : st.res ? 'none' : it.state; };
function thumb() { const c = document.createElement('canvas'); c.width = 192; c.height = Math.round(192 * st.H / st.W); c.getContext('2d').drawImage(video, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .7); }
const greySize = () => { const k = 640 / Math.max(st.W, st.H); return [Math.round(st.W * k), Math.round(st.H * k), k]; };
async function grey() { const [w, h] = greySize(); await seek(st.tKick + st.dt / 2); return Tracker.plane(pixels(w, h), w * h, 4, 'luma'); }
async function placeNet(it) { // the goal corners, carried over from a clip filmed from the same spot
  const [w, h, k] = greySize(), g = await grey();
  for (const r of batch.refs) { if (r.w !== w || r.h !== h) continue; const M = Tracker.align(r.g, g, w, h); if (M) { if (it) it.ref = r; } if (M) return Object.fromEntries(Object.entries(r.corners).map(([n, p]) => { const q = Tracker.move(M, p[0] * k, p[1] * k); return [n, [q[0] / k, q[1] / k]]; })); }
  return null;
}
async function measureItem(it) {
  batch.open = it; it.state = 'now'; showBatch(); showBar();
  if (!await openVideo(it.file, it.name, null)) { it.state = 'bad'; return; } st.view = batch.view; $('slow').value = '1'; $('roll-auto').checked = true;
  it.pic = thumb(); showBatch(); const near = batch.items.filter(a => a.doc && a.snap.W === st.W).map(a => a.snap.rest), C = it.C ||= (await autoFind(near.length && near)).slice(0, 3); let best = null;
  for (const c of C) {
    if (batch.stop) break; Object.assign(st, { pts: [], res: null, sum: null, still: null, corners: null }); if (!await useBallAt(c)) continue;
    if (st.view === 'goal') { st.corners = await placeNet(it); if (st.corners) { st.netBy = it.ref.by; st.netFor = netFor(); } else { const g = await findNet(); st.corners = g; if (st.netBy === 'sure') { const [w, h] = greySize(); batch.refs.push(it.ref = { g: await grey(), w, h, by: 'sure', corners: JSON.parse(JSON.stringify(g)) }); } }
      if (st.netBy !== 'sure' && st.netBy !== 'you') { it.state = 'net'; keep(it); it.pic = thumb(); return; } }
    await measureClip(); keep(it); const n = it.doc ? 100 : it.why === 'loose' ? 50 - C.indexOf(c) : (it.snap.res.used || []).length; // a real flight that is only too uncertain beats a less likely ball
    if (!best || n > best.n) best = { n, snap: it.snap, doc: it.doc, why: it.why }; if (it.doc) break;
  }
  if (!best) { st.rest = null; st.tKick = null; keep(it); return; }
  Object.assign(st, best.snap); it.state = 'now'; if (it.doc || best.doc) { await seek(st.tKick + st.dt / 2); it.pic = thumb(); if (!batch.stop) await findFoot(); st.pred = null; } keep(it);
}
async function runBatch() {
  if (batch.busy) return; batch.busy = true; batch.stop = false; $('measure').classList.add('locked'); go('batch');
  for (let round = 0; round < 2; round++) { for (const it of batch.items) {
    if (it.state !== 'wait') continue; if (batch.stop) break; it.tried = batch.refs.length;
    try { await measureItem(it); } catch (e) { console.error(e); it.state = 'bad'; } busy(); $('measure').classList.add('locked');
  } // a net that was hard to see in one clip may have been found in a later one from the same spot
    if (batch.stop) break; for (const it of batch.items) if (it.state === 'net' && batch.refs.length > it.tried) it.state = 'wait'; }
  batch.busy = false; $('measure').classList.remove('locked'); showBatch(); const net = batch.items.find(i => i.state === 'net');
  if (net && !batch.stop && (!batch.refs.length || !batch.items.some(i => i.state === 'wait'))) await openItem(net); else { batch.open = null; showBar(); go('batch'); }
}
async function netMarked() { // the corners were set by hand: measure this clip, and every other one filmed from the same place
  const it = batch.open, [w, h] = greySize(), old = it.ref, r = { g: await grey(), w, h, by: 'you', corners: JSON.parse(JSON.stringify(st.corners)) }; batch.refs = [r, ...batch.refs.filter(o => o !== old)];
  for (const a of batch.items) if (a.state === 'net' || old && a.ref === old) { a.state = 'wait'; a.ref = null; } it.state = 'wait'; runBatch();
}
async function openItem(it) {
  if (batch.busy) return; batch.open = it; const s = it.snap; if (!await openVideo(it.file, it.name, null)) return; if (s) Object.assign(st, s); st.view = batch.view; showBar();
  if (it.state === 'net') { go('goal'); hint((st.netBy === 'guess' ? 'This may be the net. Check the corners and drag them into place.' : 'Drag the four markers to the corners of the goal.') + ' Clips filmed from the same spot will use them too.'); return; }
  if (it.state === 'ball' || !st.rest) { go('ball'); return; } if (st.res) { st.pred = st.res.error ? null : P.predictor(st.res); showResult(); await seek(st.tKick + .25); go(it.doc ? 'result' : 'track'); } else go('ball');
}
function closeItem() { const it = batch.open; stopPlay(); if (it && !batch.busy) { const was = JSON.stringify(it.doc && { ...it.doc, at: 0 }); keep(it); if (it.saved && was !== JSON.stringify(it.doc && { ...it.doc, at: 0 })) it.saved = false; } batch.open = null; showBar(); showBatch(); go('batch'); }
function showBar() { const it = batch.on && !batch.busy && batch.open; $('batch-bar').hidden = !it; if (it) $('batch-name').textContent = `Clip ${it.i + 1} of ${batch.items.length}: ${it.name}`; $('go-track').textContent = it && (it.state === 'net' || st.netBy === 'you' && it.ref) ? 'Use these corners' : 'Track the ball'; }
const STATE = { wait: 'Waiting', now: 'Measuring', net: 'Mark the goal in this clip', ball: 'No ball found. Open it and tap the ball', bad: 'This clip could not be read' };
function showBatch() {
  if (!batch.on) return; const L = batch.items, ok = L.filter(i => i.doc), left = L.filter(i => i.state === 'wait').length, ready = ok.filter(i => i.foot && !i.saved), noFoot = ok.filter(i => !i.foot).length;
  const top = ok.reduce((a, i) => !a || i.doc.speed.v > a.doc.speed.v ? i : a, null), done = L.length - left - (batch.busy ? 1 : 0);
  B('sum').textContent = batch.busy ? `Measuring clip ${Math.min(L.length, done + 1)} of ${L.length}. Keep this page open.` : ok.length ? `${ok.length} of ${L.length} clips have a speed. The fastest is about ${Math.round(top.doc.speed.v)} mph.` : 'No speeds yet.';
  B('rows').innerHTML = L.map(i => { const d = i.doc, pm = d && Math.max(1, Math.round(1.64 * d.speed.sd)), busyNow = batch.busy ? ' disabled' : '';
    const say = d ? `<p class="mph">${Math.round(d.speed.v)}<small> mph</small></p><p class="small">Give or take ${pm} mph${d.lift ? `. Lift ${d.lift.v.toFixed(0)}°` : ''}</p>${i.slow ? `<p class="small">Looks slowed down ${i.slow} times. Open it to fix.</p>` : ''}` : `<p class="small">${i.state === 'none' ? 'No speed. ' + (WHY[i.why] || WHY.fit) : STATE[i.state] || ''}</p>`;
    return `<li data-i="${i.i}"${i.state === 'now' ? ' class="now"' : ''}>${i.pic ? `<img src="${i.pic}" alt="">` : '<span class="nopic"></span>'}<div><p class="name">${esc(i.name)}</p>${say}</div><div class="act">${d ? `<select aria-label="Kicking foot"${busyNow}><option value="">Foot?</option><option value="L"${i.foot === 'L' ? ' selected' : ''}>Left</option><option value="R"${i.foot === 'R' ? ' selected' : ''}>Right</option></select>` : ''}<button${busyNow}>${i.state === 'net' ? 'Mark goal' : 'Open'}</button></div></li>`; }).join('');
  B('stop').hidden = !batch.busy; B('more').hidden = batch.busy || !left; B('save').hidden = batch.busy || !ok.length; B('save').disabled = !ready.length; B('save').textContent = ready.length ? `Save ${ready.length} ${ready.length === 1 ? 'shot' : 'shots'}` : 'All saved';
  if (!ready.length && noFoot) B('save').textContent = 'Pick a foot to save'; B('saved').textContent = batch.busy ? '' : noFoot && ready.length ? `${noFoot} more ${noFoot === 1 ? 'needs its' : 'need their'} foot picked first.` : '';
}
B('stop').onclick = () => { batch.stop = true; B('stop').hidden = true; hint('Stopping after this clip.'); }; B('more').onclick = runBatch; $('batch-back').onclick = closeItem;
B('rows').addEventListener('change', e => { const it = batch.items[e.target.closest('li').dataset.i]; it.foot = e.target.value || null; it.footBy = 'you'; Object.assign(it.snap, { foot: it.foot, footBy: 'you' }); it.doc.foot = it.foot; it.doc.footBy = 'you'; it.saved = false; showBatch(); });
B('rows').addEventListener('click', e => { if (e.target.tagName === 'BUTTON') openItem(batch.items[e.target.closest('li').dataset.i]); });
B('save').onclick = async () => { B('save').disabled = true; let n = 0, where; for (const it of batch.items) if (it.doc && it.foot && !it.saved) { it.id ||= newId(); where = await saveShot({ id: it.id, ...it.doc, foot: it.foot, footBy: it.footBy, at: Date.now() + n }); it.saved = true; n++; } showBatch(); B('saved').textContent = `${n} ${n === 1 ? 'shot' : 'shots'} saved${where === 'account' ? '' : ' in this browser'}. See them under My shots.`; };

/* ---------- samples ---------- */
const SAMPLES = [['curl', 'Curling free kick'], ['low', 'Low left-foot shot'], ['side', 'Side view']];
$('samples').innerHTML = SAMPLES.map(([k, n]) => `<button data-sample="${k}">${n}</button>`).join('');
$('samples').onclick = e => { const k = e.target.dataset.sample; if (k && !batch.busy) { batch.on = false; batch.open = null; showBar(); loadSample(k); } };
async function loadSample(id) {
  busy('Loading the sample');
  try {
    const [j, b] = await Promise.all([fetch(`samples/${id}.json`).then(r => r.json()), fetch(`samples/${id}.mp4`).then(r => { if (!r.ok) throw 0; return r.blob(); })]), s = j.setup;
    if (!await openVideo(new Blob([b], { type: 'video/mp4' }), j.name, j)) return;
    st.view = s.view; $('view-' + s.view).checked = true; $('ball-size').value = s.ballSize; $('dist-unit').value = '0.9144'; $('dist').value = ''; st.player = { ...JSON.parse(JSON.stringify(s.player)), moved: { head: true, feet: true } }; { const n = s.player.heightM / .0254, f = Math.floor(n / 12); $('tall-ft').value = f; $('tall-in').value = Math.round((n - f * 12) * 2) / 2; } $('slow').value = '1'; $('roll-auto').checked = true;
    const known = GOALS.findIndex(g => Math.abs(g[1] - j.known.goal?.[0]) < .1); $('goal-size').value = s.view === 'goal' && known >= 0 ? String(known) : 'auto'; st.rest = { ...s.rest }; $('ring').value = s.rest.d; st.restT = 0; st.tKick = s.kickT; st.corners = s.view === 'goal' ? JSON.parse(JSON.stringify(s.corners)) : null; if (s.view === 'side') usePlayer();
    st.pts = j.points.map(q => ({ ...q })); st.gapKnown = true; st.foot = j.known.foot; st.footBy = 'sample'; busy('Measuring'); await new Promise(r => setTimeout(r, 30)); remeasure(); go('result'); await seek(st.tKick + .25); busy(); hint('Sample: ' + j.name.toLowerCase() + '. Press Play, or open Clip to use your own.');
  } catch (e) { console.error(e); busy(); hint('The sample could not load. You can still record or upload a clip.'); go('clip'); }
}
$('goal-size').value = 'auto'; loadPrefs(); steps(); go('clip'); openStore(); addEventListener('resize', layout); loadSample('curl'); window.__st = st; window.__batch = batch;
}
