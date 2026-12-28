/*
 * kicking-foot.js: works out which foot took a soccer shot, from video frames.
 *
 * Runs entirely in the browser. It finds the shooter's joints with MoveNet Thunder
 * (TensorFlow.js), then uses two separate clues:
 *   1. pose:  which ankle, by the pose model's own left/right label, stays planted
 *             beside the ball while the other one swings;
 *   2. plant: which side of the ball the planted foot is on. Seen from behind the ball,
 *             a foot planted left of the ball means a right-footed shot.
 * When the clues are weak or disagree it says so (needsConfirm), so the app can ask.
 *
 * Usage: see README.md.
 */

const KP = ['nose', 'leftEye', 'rightEye', 'leftEar', 'rightEar', 'leftShoulder', 'rightShoulder',
  'leftElbow', 'rightElbow', 'leftWrist', 'rightWrist', 'leftHip', 'rightHip',
  'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle'];

const MIN_JOINT = 0.2;          // joints scored below this are ignored
const BEFORE_S = 0.27;          // time read before the last frame at rest
const AFTER_S = 0.17;           // and after it
const MAX_FRAMES = 22;
const CONFIDENT = 0.9;          // below this the app should ask
const MIN_SWING = 0.12;         // side view: least foot travel, in body sizes, to trust the pose clue
const INPUT = 256;              // MoveNet Thunder input size
const MODEL_BYTES = 12477112;

const MESSAGES = {
  ok: 'Kicking foot detected.',
  weak: 'Not sure which foot this was. Please check.',
  clues_disagree: 'The clues for this shot do not agree. Please choose the foot.',
  no_player: 'Could not see the shooter clearly. Please choose the foot.',
  feet_hidden: 'Could not see both feet at the kick. Please choose the foot.',
  bad_input: 'The kick could not be located in this clip. Please choose the foot.',
};

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const median = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };

/** Frames to read around the kick: every frame if few enough, otherwise evenly thinned. */
export function pickFrames({ frameCount, fps, times, contactFrame }) {
  const t = (i) => (times ? times[i] : i / fps);
  const t0 = t(contactFrame);
  const all = [];
  for (let i = 0; i < frameCount; i++) {
    const dt = t(i) - t0;
    if (dt >= -BEFORE_S && dt <= AFTER_S) all.push({ i, dt });
  }
  const step = Math.max(1, Math.ceil(all.length / MAX_FRAMES));
  const at = all.findIndex((f) => f.i === contactFrame);
  return all.filter((_, k) => (k - at) % step === 0);
}

/** Player height in pixels, from the torso and legs; robust to a hidden joint. */
function bodySize(p) {
  const hip = mid(p.leftHip, p.rightHip);
  const torso = dist(mid(p.leftShoulder, p.rightShoulder), hip);
  const leg = Math.max(
    dist(p.leftHip, p.leftKnee) + dist(p.leftKnee, p.leftAnkle),
    dist(p.rightHip, p.rightKnee) + dist(p.rightKnee, p.rightAnkle));
  return torso + leg;
}

const usable = (p) => p && ['leftHip', 'rightHip'].some((k) => p[k].s >= MIN_JOINT)
  && ['leftAnkle', 'rightAnkle', 'leftKnee', 'rightKnee'].some((k) => p[k].s >= MIN_JOINT);

/**
 * The decision itself, free of any browser API.
 * poses: [{ dt, pose }] with dt in seconds from the last frame at rest, and pose joints in frame pixels.
 */
export function decideFoot(poses, ball, view = 'behind') {
  const E = { view, frames: poses.length, poseScore: 0, plantScore: 0 };
  const good = poses.filter((f) => usable(f.pose));
  E.framesWithPlayer = good.length;
  if (good.length < 3) return verdict(null, 0, 'no_player', E);

  const size = median(good.map((f) => bodySize(f.pose)));
  E.playerPx = size;
  // A player is roughly 8 to 16 ball radii from shoulder to ankle. Far outside that, this is not the shooter.
  if (size < 5 * ball.r || size > 32 * ball.r) return verdict(null, 0, 'no_player', E);

  // Where is the planted foot? The spot an ankle keeps returning to around the kick.
  const near = good.filter((f) => f.dt >= -0.1 && f.dt <= 0.14)
    .map((f) => ({ ...f, L: f.pose.leftAnkle, R: f.pose.rightAnkle }))
    .filter((f) => f.L.s >= MIN_JOINT && f.R.s >= MIN_JOINT);
  E.framesWithFeet = near.length;
  if (near.length < 3) return verdict(null, 0, 'feet_hidden', E);
  const cap = 0.25 * size;
  let plant = null;
  let best = Infinity;
  for (const f of near) for (const c of [f.L, f.R]) {
    let cost = 0;
    for (const g of near) cost += Math.min(cap, dist(g.L, c), dist(g.R, c));
    // The planted foot is on the ground beside the ball, not up in the air or a stride away.
    cost += near.length * 0.15 * dist(c, { x: ball.x, y: ball.y + ball.r });
    if (cost < best) { best = cost; plant = c; }
  }
  E.plant = { x: plant.x, y: plant.y };
  E.plantToBall = dist(plant, ball) / size;
  if (E.plantToBall > 0.9) return verdict(null, 0, 'no_player', E);

  // Clue 1: in each frame, which labelled ankle is the planted one?
  let sum = 0;
  let weight = 0;
  for (const f of near) {
    const l = dist(f.L, plant);
    const r = dist(f.R, plant);
    const w = clamp((Math.abs(l - r) / size - 0.04) / 0.16, 0, 1) * Math.min(f.L.s, f.R.s);
    sum += w * (l < r ? 1 : -1);          // left planted: right foot kicked
    weight += w;
  }
  E.poseWeight = weight;
  E.poseScore = weight > 0 ? sum / weight : 0;

  // The kicking foot must really swing. In slow motion or a mistimed clip both feet can look planted.
  const other = near.map((f) => (dist(f.L, plant) < dist(f.R, plant) ? f.R : f.L));
  const centre = { x: median(other.map((q) => q.x)), y: median(other.map((q) => q.y)) };
  E.swing = other.reduce((a, q) => a + dist(q, centre), 0) / other.length / size;

  // Clue 2: planted foot left of the ball, seen from behind: right foot kicked.
  E.plantOffset = (ball.x - plant.x) / size;
  E.plantScore = view === 'behind' ? clamp(E.plantOffset / 0.15, -1, 1) : 0;

  // Weighing: on real clips filmed from behind, the planted foot's side was the steadier clue, because the
  // pose model sometimes swaps left and right on a player's back. From the side only the pose clue applies.
  const pose = E.poseScore * Math.min(1, weight / 1.5);
  const z = view === 'behind' ? 3.2 * E.plantScore + 1.6 * pose : 3.5 * pose * clamp(E.swing / MIN_SWING, 0, 1);
  const confidence = Math.min(0.98, 1 / (1 + Math.exp(-Math.abs(z))));
  const foot = Math.abs(z) < 0.2 ? null : z > 0 ? 'right' : 'left';
  if (foot && confidence >= CONFIDENT) return verdict(foot, confidence, 'ok', E);
  const clash = E.plantScore * pose < 0 && Math.min(Math.abs(E.plantScore), Math.abs(pose)) > 0.3;
  return verdict(foot, confidence, clash ? 'clues_disagree' : 'weak', E);
}

function verdict(foot, confidence, reason, evidence) {
  return { foot, confidence, needsConfirm: reason !== 'ok', reason, message: MESSAGES[reason], evidence };
}

/* ---------- pose model ---------- */

const loadScript = (src) => new Promise((resolve, reject) => {
  const s = document.createElement('script');
  s.src = src; s.crossOrigin = 'anonymous';
  s.onload = resolve;
  s.onerror = () => reject(new Error('Could not load ' + src));
  document.head.appendChild(s);
});

async function fetchBytes(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  if (!res.body || !onBytes) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.length; onBytes(n);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const TF_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.es2017.min.js';
const TF_WASM_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/tf-backend-wasm.es2017.min.js';

async function loadPoseModel({ modelBase, tfUrl = TF_URL, tfWasmUrl = TF_WASM_URL, backend, onBytes }) {
  if (!globalThis.tf) await loadScript(tfUrl);
  const tf = globalThis.tf;
  const [json, weights] = await Promise.all([
    fetch(modelBase + 'movenet-thunder.json').then((r) => {
      if (!r.ok) throw new Error('Could not load the pose model');
      return r.json();
    }),
    fetchBytes(modelBase + 'movenet-thunder.bin', onBytes),
  ]);
  const make = () => tf.loadGraphModel(tf.io.fromMemory({
    modelTopology: json.modelTopology,
    weightSpecs: json.weightsManifest.flatMap((g) => g.weights),
    weightData: weights.buffer,
  }));

  // WebGL first; then WebAssembly; plain JavaScript as the last resort.
  const order = backend ? [backend] : ['webgl', 'wasm', 'cpu'];
  let last;
  for (const name of order) {
    try {
      if (name === 'wasm' && !tf.wasm) {
        await loadScript(tfWasmUrl);
        // One thread, SIMD: needs a single file and no cross-origin isolation.
        tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT', false);
        const file = modelBase + 'tfjs-wasm-simd.bin';
        tf.wasm.setWasmPaths({
          'tfjs-backend-wasm.wasm': file, 'tfjs-backend-wasm-simd.wasm': file, 'tfjs-backend-wasm-threaded-simd.wasm': file,
        });
      }
      if (!(await tf.setBackend(name))) throw new Error(name + ' is not available');
      await tf.ready();
      const model = await make();
      const run = async (canvas) => {
        const out = tf.tidy(() => model.execute(tf.expandDims(tf.browser.fromPixels(canvas), 0).toInt()));
        const v = await out.data();
        out.dispose();
        return v;
      };
      const blank = makeCanvas(INPUT, INPUT);
      blank.getContext('2d', { willReadFrequently: true }).fillRect(0, 0, INPUT, INPUT);
      const v = await run(blank);           // warms up, and proves the backend really works
      if (v.length !== 51 || !Number.isFinite(v[0])) throw new Error(name + ' gave no result');
      return { run, backend: name, dispose: () => model.dispose() };
    } catch (e) { last = e; }
  }
  throw last;
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/** Runs the model on a square of the frame; returns joints in frame pixels. */
async function poseInSquare(model, scratch, src, sq) {
  const g = scratch.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000';
  g.fillRect(0, 0, INPUT, INPUT);
  const W = src.videoWidth || src.width;
  const H = src.videoHeight || src.height;
  // Clip to the frame by hand: Safari draws nothing when the source rectangle leaves the image.
  const x0 = Math.max(0, sq.x), y0 = Math.max(0, sq.y);
  const x1 = Math.min(W, sq.x + sq.side), y1 = Math.min(H, sq.y + sq.side);
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  const k = INPUT / sq.side;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, x0, y0, x1 - x0, y1 - y0, (x0 - sq.x) * k, (y0 - sq.y) * k, (x1 - x0) * k, (y1 - y0) * k);
  const v = await model.run(scratch);
  const p = {};
  KP.forEach((n, j) => {
    p[n] = { y: sq.y + v[3 * j] * sq.side, x: sq.x + v[3 * j + 1] * sq.side, s: v[3 * j + 2] };
  });
  return p;
}

/** First look: the ball low in the square, with room for a player about 16 ball radii tall. */
const wideSquare = (ball) => {
  const side = 30 * ball.r;
  return { x: ball.x - side / 2, y: ball.y - 0.72 * side, side };
};

/** A square around the player just found, always reaching the ball side of the feet. */
function squareAround(p) {
  if (!usable(p)) return null;
  const pts = KP.map((k) => p[k]).filter((q) => q.s >= MIN_JOINT);
  if (pts.length < 5) return null;
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const side = 1.45 * Math.max(x1 - x0, y1 - y0, 0.8 * bodySize(p));
  return { x: (x0 + x1) / 2 - side / 2, y: (y0 + y1) / 2 - side / 2, side };
}

/** Follows the shooter outward from the kick, forward and then back. */
export async function trackShooter(model, { frames, getFrame, ball, onStep, signal }) {
  const scratch = makeCanvas(INPUT, INPUT);
  const stop = () => { if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError'); };
  const first = frames.reduce((a, f, k) => (Math.abs(f.dt) < Math.abs(frames[a].dt) ? k : a), 0);
  const out = new Array(frames.length);
  let start = null;
  let done = 0;
  const wide = wideSquare(ball);
  const plausible = (p, sq) => usable(p) && bodySize(p) > 7 * ball.r * 0.6
    && Math.min(dist(p.leftAnkle, ball), dist(p.rightAnkle, ball)) < sq.side;
  const one = async (k, sq) => {
    stop();
    const src = await getFrame(frames[k].i);
    let pose = null;
    if (sq) pose = await poseInSquare(model, scratch, src, sq);
    if (!plausible(pose, sq ?? wide)) {
      const rough = await poseInSquare(model, scratch, src, wide);
      const tight = rough && squareAround(rough);
      pose = tight ? await poseInSquare(model, scratch, src, tight) : rough;
    }
    out[k] = { dt: frames[k].dt, pose };
    onStep?.(++done / frames.length);
    return (pose && squareAround(pose)) || sq;
  };
  start = await one(first, null);
  let sq = start;
  for (let k = first + 1; k < frames.length; k++) sq = await one(k, sq);
  sq = start;
  for (let k = first - 1; k >= 0; k--) sq = await one(k, sq);
  return out;
}

/* ---------- public API ---------- */

/**
 * createFootDetector({ modelBase }) returns at once; nothing downloads until load() or the first detect().
 * modelBase: folder holding movenet-thunder.json, movenet-thunder.bin and tfjs-wasm-simd.bin.
 */
export function createFootDetector(options = {}) {
  const base = options.modelBase ?? './';
  const opts = { ...options, modelBase: base.endsWith('/') ? base : base + '/' };
  let loading = null;
  const load = (onBytes) => {
    loading ??= loadPoseModel({ ...opts, onBytes }).catch((e) => { loading = null; throw e; });
    return loading;
  };
  return {
    load,
    /**
     * getFrame(i) returns (or resolves to) a canvas, ImageBitmap or video showing frame i, not mirrored.
     * ball {x, y, r} is the resting ball in those pixels; contactFrame is the last frame with it at rest.
     * view: 'behind' (camera behind the ball, facing the goal) or 'side'.
     * onProgress(fraction 0..1, stage) with stage 'model' or 'frames'.
     */
    async detect({ getFrame, frameCount, fps, times, contactFrame, ball, view = 'behind', onProgress, signal }) {
      const ok = [ball?.x, ball?.y, ball?.r, contactFrame].every(Number.isFinite) && ball.r > 0
        && contactFrame >= 0 && contactFrame < frameCount && (times || fps > 0);
      if (!ok) return { ...verdict(null, 0, 'bad_input', {}), contactFrame };
      const model = await load((n) => onProgress?.(Math.min(1, n / MODEL_BYTES), 'model'));
      signal?.throwIfAborted?.();
      const frames = pickFrames({ frameCount, fps, times, contactFrame });
      const poses = await trackShooter(model, {
        frames, getFrame, ball, signal, onStep: (f) => onProgress?.(f, 'frames'),
      });
      const result = decideFoot(poses, ball, view);
      result.evidence.backend = model.backend;
      return { ...result, contactFrame };
    },
    async dispose() {
      const m = await loading?.catch(() => null);
      loading = null;
      m?.dispose();
    },
  };
}
