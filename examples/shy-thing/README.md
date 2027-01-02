# The Shy Thing

A small creature that hides when you look at it and comes out when you look away.

**How it uses BullsEye:** BullsEye reports where you look several times a second. When that point lands near the creature, it hides. When your gaze has been elsewhere for a while, it comes out:

```js
tracker.onGaze(gaze => {
  const lookedAt = Math.hypot(gaze.x - creature.x, gaze.y - creature.y) < radius;
  if (lookedAt) creature.hide(); else creature.maybeComeOut();
});
```

The same test works for anything that should react to being looked at: a character, a button, an advert. The page below is a complete, smaller version of the demo.

## Build your own

You need [Node.js](https://nodejs.org/) 22 or 24, a webcam and a current desktop browser.

**1. Install BullsEye** in a new folder, and copy its browser files to where your web server can serve them:

```sh
mkdir shy-creature && cd shy-creature
npm init -y
npm install @bigspinai/bullseye
mkdir public
npx bullseye web public/bullseye
```

**2. Save this page** as `public/index.html`:

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>A shy creature</title>
<script type="importmap">{ "imports": { "@bigspinai/bullseye": "/bullseye/sdk/index.js" } }</script>
<style>
  #creature { position: fixed; font-size: 80px; translate: -50% -50%; transition: scale .2s; }
  #creature.hidden { scale: 0; }
  #creature.blink { scale: 1 .1; }
</style>
<p>This page uses your webcam to estimate where you look. Video stays on this computer.</p>
<button id="start">Start</button> <button id="stop">Stop camera</button>
<p id="status" role="status"></p>
<div id="creature" class="hidden">🐹</div>
<script type="module">
import { openTracker } from '@bigspinai/bullseye';
const $ = id => document.getElementById(id);
const creature = $('creature');

// Where it can come out, as shares of the window. Far apart, because gaze is approximate.
const spots = [[.15, .3], [.85, .3], [.15, .8], [.85, .8]];
let spot = spots[0], hiddenAt = 0;

const distance = ([x, y], gaze) => Math.hypot(x * innerWidth - gaze.x, y * innerHeight - gaze.y);

function onLook(gaze, radius) {
  const hidden = creature.classList.contains('hidden');
  if (!hidden && distance(spot, gaze) < radius) {                       // looked at: hide
    creature.classList.add('hidden');
    hiddenAt = gaze.capturedAtMs;
  } else if (hidden && gaze.capturedAtMs - hiddenAt > 2000) {           // come out far from your gaze
    spot = spots.reduce((best, next) => distance(next, gaze) > distance(best, gaze) ? next : best);
    creature.style.left = `${spot[0] * 100}%`;
    creature.style.top = `${spot[1] * 100}%`;
    creature.classList.remove('hidden');
  }
}

function onBlink() {                                                    // it blinks back
  creature.classList.add('blink');
  setTimeout(() => creature.classList.remove('blink'), 200);
}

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

    // "Looked at" is a circle sized from this person's measured error.
    const radius = Math.min(250, Math.max(60, 1.5 * check.accuracy.cssPx.median));
    tracker.onGaze(gaze => onLook(gaze, radius));
    await tracker.start(fit);

    let eyes = 'open';
    tracker.onSignal(frame => {
      if (!tracker.tracking) {                                          // resized, moved or zoomed
        message = 'The window changed. Press Start to calibrate again.';
        return stop.abort();
      }
      if (frame.eyes === 'open' && eyes === 'closed') onBlink();        // closed, then open again
      if (frame.eyes !== 'unknown') eyes = frame.eyes;
    });
    await tracker.closed;                                               // Stop, or a hidden tab
  } catch (error) {
    message = error.name === 'AbortError' ? 'Stopped.' : error.message;
  } finally {
    await tracker?.dispose();                                           // camera off
    creature.classList.add('hidden');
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

Any static file server works. The camera needs `localhost` or HTTPS, so opening the file from disk does not work. Press **Start** and allow the camera, then try to catch it. Setup takes about 20 seconds: five dots to calibrate, then six new ones to check accuracy. While the dots are showing they cover the page, so use their **Cancel** button instead of yours.

The import map is what lets a plain page import `@bigspinai/bullseye` by name. With a bundler, leave it out and see [hosting and bundlers](../../docs/assets.md#browser-and-bundler-contract).

## Make it feel right

- **Size "looked at" from the measured error.** `check.accuracy.cssPx.median` is this person's typical miss in pixels. The demo uses a circle of 1.5 times that, and at least 60 px. The page above also stops at 250 px: with a larger circle, nowhere is far enough away to come out.
- **Keep hiding places far apart**, ideally four times the typical miss, so it is clear which one someone is looking at.
- **For a card or a button**, measure from the gaze point to the nearest edge of its `getBoundingClientRect()`, choose the nearest one, and keep the margin under half the gap between them. If something stays highlighted while it is looked at, clear it when no gaze has arrived for about a second.
- **Hide at once, come back slowly.** One reading near the creature is enough to scare it. Coming out takes a few seconds of looking elsewhere.
- **Check the accuracy yourself.** `check.accepted` only means that all six dots were measured. If `check.accuracy.cssPx.median` is too large for your layout, ask the person to calibrate again.
- **Gaze can go quiet without an error.** When the face is lost or the eyes are shut, `onGaze` pauses and resumes by itself. When the window is resized, moved or zoomed, the calibration no longer fits: `tracker.tracking` becomes `false` and gaze stops until you calibrate again.

**Need every blink?** BullsEye has no blink event. It reads the eyes several times a second, so it can miss a very short blink. The full demo also runs MediaPipe's face model on the same camera, about 30 times a second: see [`face-loop.ts`](../_demo-app/shared/face-loop.ts) and [`blink-detector.ts`](../_demo-app/shared/blink-detector.ts).

## Run the full demo

The full demo lives in the repository, not in the npm package. With Node 22 or 24:

```sh
git clone https://github.com/bigspinai/bullseye.git
cd bullseye
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm demos
```

Open `http://localhost:5173/#/shy-thing`. To use the mouse instead of a camera, open `http://localhost:5173/?sim=1#/shy-thing`, where B blinks. The simulator is part of the demos' page, not of BullsEye.

In the full demo it can also be fed, answers a slow blink, and remembers how much it trusts you.

| File | What it is |
| --- | --- |
| [`brain.ts`](brain.ts) | How it decides what to do. No drawing and no BullsEye calls, so it is the file to reuse. Replace its one type import from `_demo-app`. |
| [`index.ts`](index.ts) | Connects gaze and blinks to the creature. |
| [`scene.ts`](scene.ts) | Lays out and draws the room and its hiding places. |
| [`view.ts`](view.ts) | Draws the creature. |

### Reading the demo's code

The demo shares one page and one calibration with three others, so its code does not call BullsEye directly. Its `tracker` is a wrapper from [`_demo-app/`](../_demo-app/), with different names:

| In this folder | In BullsEye |
| --- | --- |
| `tracker.onGaze(sample => …)`, with `sample.t` | `tracker.onGaze(sample => …)`, with `sample.capturedAtMs` |
| `tracker.onBlink(event => …)` | No equivalent. Watch `eyes` in `tracker.onSignal`, as above. |
| `tracker.accuracyPx()` | `check.accuracy.cssPx.median`, from `tracker.validate(fit)` |
| `tracker.onEyesMoved(event => …)` | No equivalent. It comes from the MediaPipe face model. |

[`camera-tracker.ts`](../_demo-app/shared/camera-tracker.ts) has every BullsEye call the page makes. To add your own demo to that page, see [Add a demo](../_demo-app/README.md#add-a-demo).
