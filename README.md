# Shot Tracker

A web app that measures soccer shots from one still phone: speed in mph, lift angle, curve, and where the ball crossed the goal. It also works out the kicking foot and keeps stats for each foot.

## Run it

It is plain HTML and JavaScript with no build step. Serve the folder and open it:

```
npx http-server -c-1 .
```

Saved shots go to the browser's local storage, or to the viewer's private storage when it runs as a claude.ai page.

## How it measures

1. The person enters the player's height and the ball size, and marks the ball, the player's head and feet, and the goal's four inside corners.
2. `tracker.js` finds the ball in each frame against a still background.
3. `engine.js` solves the camera position and a ball flight (gravity, drag, spin) that best match the marks and the tracked path. It tries the standard goal sizes and works out the distance.
4. `pipeline.js` joins the two and hides any stat the clip can't support.
5. `kicking-foot/` reads the player's pose to tell left from right.

A clip filmed from the side gives speed and lift only.

With no goal in view, the ball is the scale. Its size at rest and how fast it shrinks give the speed. The phone's height off the ground makes the lift angle surer, and curve shows only when the ball is seen for long enough. There is no placement. `tracker.js` also steadies clips from a hand-held phone before tracking.

If the goal size is worked out and not certain, curve and placement stay hidden until the person confirms the size.

## Tests

- `node test/montecarlo.js 25`: simulated shots with the goal size and distance known.
- `node test/height.js 20 1`: simulated shots with only the player's height and ball size known.
- `node test/free.js 40`: simulated shots with no goal in view.
- `node test/clips.js FOLDER tapped`: drawn clips with known values (needs ffmpeg). `VIEW=free PHONE=1` measures them as if there were no goal.
- `node tools/measure-clip.js clip.mp4 setup.json`: measures one clip without the page.

All accuracy tests of speed, lift, curve and placement so far use simulated or computer-drawn shots, not real footage.

## Third-party parts

MoveNet and TensorFlow.js are Apache 2.0. The converted MoveNet model comes from the npm package `@vladmandic/human-models` (MIT).
