# Look Where You're Going

A skate game you steer with your eyes. The skater goes where you look, so staring at a cone steers you into it.

**How it uses BullsEye:** BullsEye turns the webcam into a stream of window positions, like a mouse's `clientX` and `clientY`. The game passes each one to a function of its own, `steerTo(x, y)`:

```js
tracker.onGaze(gaze => game.steerTo(gaze.x, gaze.y, gaze.capturedAtMs));
```

Everything else is setup: open the camera, calibrate, check accuracy. The page below does all of it. Anything a mouse position can drive, gaze can drive too.

## Build your own

You need [Node.js](https://nodejs.org/) 22 or 24, a webcam and a current desktop browser.

**1. Install BullsEye** in a new folder, and copy its browser files to where your web server can serve them:

```sh
mkdir steer-with-your-eyes && cd steer-with-your-eyes
npm init -y
npm install @bigspinai/bullseye
mkdir public
npx bullseye web public/bullseye
```

**2. Copy [`game.js`](game.js)** from this folder into `public/`, unchanged. Then save this page as `public/index.html`:

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Steer with your eyes</title>
<script type="importmap">{ "imports": { "@bigspinai/bullseye": "/bullseye/sdk/index.js" } }</script>
<style>
  body { margin: 0; color: white; background: #0a1f12; font-family: sans-serif; }
  canvas { position: fixed; inset: 0; z-index: -1; }
  #hint, #live { text-align: center; }
</style>
<canvas id="track"></canvas>
<p>This page uses your webcam to estimate where you look. Video stays on this computer.</p>
<button id="start">Start</button> <button id="stop">Stop camera</button>
<p id="status" role="status"></p>
<p id="hint"></p>
<p id="live" aria-live="polite"></p>
<script type="module">
import { openTracker } from '@bigspinai/bullseye';
import { createGame } from './game.js';
const $ = id => document.getElementById(id);

// The game knows nothing about eye tracking. It has steerTo(x, y), which a mouse could drive too.
const game = createGame({
  canvas: $('track'), hint: $('hint'), live: $('live'),
  follow: 6,        // how fast the skater catches up with your gaze; lower is smoother
  showGaze: true,
  onOver: () => setTimeout(() => { if (playing) game.start('gaze'); }, 2000), // wipeout: go again
});
let playing = false;

$('start').onclick = async () => {
  const stop = new AbortController();
  $('stop').onclick = () => stop.abort();
  $('start').disabled = true;
  $('status').textContent = '';
  let tracker, message = 'The camera is off.';
  try {
    tracker = await openTracker({ signal: stop.signal });               // camera on
    const { status, fit } = await tracker.calibrate({ preset: 'quick' }); // five dots
    if (status !== 'calibrated') throw new Error('Calibration did not finish. Try again.');
    const check = await tracker.validate(fit);                          // six new dots
    if (!check.accepted) throw new Error('The accuracy check did not finish. Try again.');

    // The handoff: each gaze point becomes the skater's target.
    tracker.onGaze(gaze => game.steerTo(gaze.x, gaze.y, gaze.capturedAtMs));
    await tracker.start(fit);
    playing = true;
    game.start('gaze');

    tracker.onSignal(frame => {
      if (!tracker.tracking) {                                          // resized, moved or zoomed
        message = 'The window changed. Press Start to calibrate again.';
        return stop.abort();
      }
      $('status').textContent = frame.face === 'absent' ? 'I cannot see your face.' : '';
    });
    await tracker.closed;                                               // Stop, or a hidden tab
  } catch (error) {
    message = error.name === 'AbortError' ? 'Stopped.' : error.message;
  } finally {
    await tracker?.dispose();                                           // camera off
    playing = false;
    game.stop();
    $('status').textContent = message;
    $('start').disabled = false;
  }
};
</script>
```

**3. Serve it** and open <http://localhost:8000/>:

```sh
python3 -m http.server 8000 --directory public
```

Any static file server works. The camera needs `localhost` or HTTPS, so opening the file from disk does not work. Press **Start** and allow the camera, then look where you want to skate. Setup takes about 20 seconds: five dots to calibrate, then six new ones to check accuracy. While the dots are showing they cover the page, so use their **Cancel** button instead of yours.

The import map is what lets a plain page import `@bigspinai/bullseye` by name. With a bundler, leave it out and see [hosting and bundlers](../../docs/assets.md#browser-and-bundler-contract).

## Put in your own game

Replace `game.js` with anything that takes a screen position. Get it working with `mousemove` first, then connect `onGaze`.

- **Smooth the motion.** Gaze is jittery, so never jump to each point. `game.js` stores the point as a target and moves part of the way there on every animation frame (`follow`).
- **Use big targets**, and keep a fallback. The arrow keys steer whenever a game is running. To play without a camera, add a button that calls `game.start('keyboard')`.
- **Match the coordinates.** Gaze is in CSS pixels from the window's top-left corner. This canvas fills the window, so they are the same. For a smaller canvas, subtract its position each time, because scrolling moves it:

  ```js
  const box = canvas.getBoundingClientRect();
  game.steerTo(gaze.x - box.left, gaze.y - box.top);
  ```

- **Check the accuracy yourself.** `check.accepted` only means that all six dots were measured. If `check.accuracy.cssPx.median` is too large for your layout, ask the person to calibrate again.
- **Gaze can go quiet without an error.** When the face is lost or the eyes are shut, `onGaze` pauses and resumes by itself. When the window is resized, moved or zoomed, the calibration no longer fits: `tracker.tracking` becomes `false` and gaze stops until you calibrate again.
- **Check the speed.** Slow gaze makes a game feel unfair. After `tracker.start(fit)`, time it for three seconds before play:

  ```js
  const delays = [];
  const stopListening = tracker.onGaze(gaze => delays.push(gaze.availableAtMs - gaze.capturedAtMs));
  await Promise.race([new Promise(done => setTimeout(done, 3000)), tracker.closed]);
  stopListening();
  delays.sort((a, b) => a - b);
  const perSecond = delays.length / 3, delayMs = delays[delays.length >> 1] ?? Infinity;
  ```

  The full demo suggests the keyboard below 8 readings a second or above 200 ms of delay, and still lets people choose their eyes.

The [live gaze guide](../../docs/guides/live-gaze.md) explains each step.

## Run the full demo

The full demo lives in the repository, not in the npm package. With Node 22 or 24:

```sh
git clone https://github.com/bigspinai/bullseye.git
cd bullseye
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm demos
```

Open `http://localhost:5173/#/skate`. To use the mouse instead of a camera, open `http://localhost:5173/?sim=1#/skate`. The simulator is part of the demos' page, not of BullsEye.

| File | What it is |
| --- | --- |
| [`game.js`](game.js) | The game. It knows nothing about eye tracking, so you can copy it as it is. |
| [`index.ts`](index.ts) | The demo's screens, the speed check and the line that hands gaze to the game. |

### Reading the demo's code

The demo shares one page and one calibration with three others, so its code does not call BullsEye directly. Its `tracker` is a wrapper from [`_demo-app/`](../_demo-app/), with different names:

| In this folder | In BullsEye |
| --- | --- |
| `tracker.onGaze(sample => …)`, with `sample.t` | `tracker.onGaze(sample => …)`, with `sample.capturedAtMs` |
| `sample.state === 'calibrated'` | Not needed: `onGaze` only sends calibrated gaze |
| `sample.ageMs` | `performance.now() - sample.capturedAtMs` |
| `tracker.state() === 'tracking'` | `tracker.tracking` |

[`camera-tracker.ts`](../_demo-app/shared/camera-tracker.ts) has every BullsEye call the page makes. To add your own demo to that page, see [Add a demo](../_demo-app/README.md#add-a-demo).
