# Two Ways In

A 45-second horror game. Two figures come for you, one through the door and one at the window. Whatever you watch can't come closer, a steady look drives it back, and every blink brings both a step nearer.

**Content note:** darkness, figures that creep closer, a face at the window, and a pair of eyes in the dark if you lose. No gore, no sudden loud noises, no fast flashing. The *Gentle* setting has no faces or eyes.

**How it uses BullsEye:** BullsEye reports where you look several times a second. The game asks which of two areas that point is in, and fills a ring for as long as it stays there. Only a full ring does anything:

```js
tracker.onGaze(gaze => { watching = areas.find(area => distance(area, gaze) < margin); });
// every frame: fill the ring of the area being watched, and empty the other three times as fast
```

The same test works wherever a look should count as a choice: picking an answer, opening a menu, turning a page without hands. The page below is a complete, small version of it.

## Build your own

You need [Node.js](https://nodejs.org/) 22 or 24, a webcam and a current desktop browser.

**1. Install BullsEye** in a new folder, and copy its browser files to where your web server can serve them:

```sh
mkdir steady-look && cd steady-look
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
<title>Open it with a look</title>
<script type="importmap">{ "imports": { "@bigspinai/bullseye": "/bullseye/sdk/index.js" } }</script>
<style>
  .area { position: fixed; top: 25vh; width: 26vw; height: 60vh; display: grid; place-items: center; font-size: 80px; background: #e8e8ee; }
  .area.open { background: #ffe28a; }
  #door { left: 6vw; }
  #window { right: 6vw; }
  .ring { grid-area: 1 / 1; width: 180px; height: 180px; border-radius: 50%;
    background: conic-gradient(#3355ff calc(var(--charge, 0) * 1turn), #0002 0); mask: radial-gradient(closest-side, #0000 88%, #000 90%); }
  .area span { grid-area: 1 / 1; }
</style>
<p>This page uses your webcam to estimate where you look. Video stays on this computer.</p>
<button id="start">Start</button> <button id="stop">Stop camera</button>
<p id="status" role="status"></p>
<div class="area" id="door"><div class="ring"></div><span>🚪</span></div>
<div class="area" id="window"><div class="ring"></div><span>🪟</span></div>
<script type="module">
import { openTracker } from '@bigspinai/bullseye';
const $ = id => document.getElementById(id);

const HOLD_MS = 1500;   // how long a look has to last
const DRAIN = 3;        // how much faster the ring empties than it fills
const FRESH_MS = 700;   // a reading older than this says nothing about now

const areas = [$('door'), $('window')].map(el => ({ el, charge: 0, fullAt: Infinity }));
let margin = { enter: 0, leave: 0 }, watching = null, readAt = -Infinity;

// The margins grow with this person's measured error, but a third of the space between the areas belongs to neither.
function setMargins(errorPx) {
  const gap = $('window').getBoundingClientRect().left - $('door').getBoundingClientRect().right;
  const enter = Math.min(gap / 4, Math.max(30, errorPx));
  margin = { enter, leave: Math.min(gap / 3, enter + Math.max(24, errorPx * 0.6)) };
}

function distance({ el }, { x, y }) {                                   // 0 inside the area
  const box = el.getBoundingClientRect();
  return Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
}

function onLook(gaze) {
  readAt = gaze.capturedAtMs;
  // Harder to leave than to enter, so a wobbling reading does not flicker between the two.
  if (!watching || distance(watching, gaze) > margin.leave) {
    watching = areas.find(area => distance(area, gaze) <= margin.enter) ?? null;
  }
  // The ring is full, and this reading was taken after it filled: the look really lasted that long.
  if (watching && readAt >= watching.fullAt) open(watching);
}

function open(chosen) {
  for (const area of areas) area.el.classList.toggle('open', area === chosen);
  chosen.charge = 0;
  chosen.fullAt = Infinity;
}

let last = performance.now();
requestAnimationFrame(function frame(now) {
  const step = (now - last) / HOLD_MS;
  last = now;
  for (const area of areas) {
    const watched = area === watching && now - readAt < FRESH_MS && !area.el.classList.contains('open');
    area.charge = Math.min(1, Math.max(0, area.charge + (watched ? step : -DRAIN * step)));
    area.fullAt = area.charge < 1 ? Infinity : Math.min(area.fullAt, now);
    area.el.style.setProperty('--charge', area.charge);
  }
  requestAnimationFrame(frame);
});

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

    setMargins(check.accuracy.cssPx.median);
    tracker.onGaze(onLook);
    await tracker.start(fit);
    tracker.onSignal(() => {
      if (tracker.tracking) return;                                     // resized, moved or zoomed
      message = 'The window changed. Press Start to calibrate again.';
      stop.abort();
    });
    $('status').textContent = 'Look at the door or the window until its ring closes.';
    await tracker.closed;                                               // Stop, or a hidden tab
  } catch (error) {
    message = error.name === 'AbortError' ? 'Stopped.' : error.message;
  } finally {
    await tracker?.dispose();                                           // camera off
    watching = null;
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

Any static file server works. The camera needs `localhost` or HTTPS, so opening the file from disk does not work. Press **Start** and allow the camera. Setup takes about 20 seconds: five dots to calibrate, then six new ones to check accuracy. While the dots are showing they cover the page, so use their **Cancel** button instead of yours. Then look at the door or the window until its ring closes.

The import map is what lets a plain page import `@bigspinai/bullseye` by name. With a bundler, leave it out and see [hosting and bundlers](../../docs/assets.md#browser-and-bundler-contract).

## Make it feel right

- **Size the areas from the measured error.** `check.accuracy.cssPx.median` is this person's typical miss in pixels. Each area reaches that far past its edge, and at least 30 px. However poor the calibration, a third of the space between the two belongs to neither, so looking between them is never read as looking at one.
- **Make an area harder to leave than to enter.** Readings wobble. With one margin for both, a look near the edge flickers in and out.
- **Empty the ring faster than it fills, but not at once.** Here it empties three times as fast. One stray reading costs a little, and really looking away costs all of it.
- **Wait for a reading taken after the ring was full.** Readings arrive late, by up to a few tenths of a second on a slow computer. Without this rule, a ring could close for a look that had already ended. Compare `capturedAtMs`, when the camera saw the eyes, and not when the reading arrived.
- **With no reading, let nothing happen.** `onGaze` pauses while the eyes are shut or the face is lost. The page lets the ring go on filling through an ordinary blink, but a full ring still waits for a reading, and after 0.7 seconds of silence it empties.
- **Show the ring.** People hold a look much more easily when they can see that it is working, and how much longer it takes.
- **Check the accuracy yourself.** `check.accepted` only means that all six dots were measured. If `check.accuracy.cssPx.median` is too large for your layout, ask the person to calibrate again.

**Need every blink?** BullsEye has no blink event. It reads the eyes several times a second, so it can miss a very short blink. The full game also runs MediaPipe's face model on the same camera, about 30 times a second: see [`face-loop.ts`](../_demo-app/shared/face-loop.ts) and [`blink-detector.ts`](../_demo-app/shared/blink-detector.ts).

## Run the full demo

The full demo lives in the repository, not in the npm package. With Node 22 or 24:

```sh
git clone https://github.com/bigspinai/bullseye.git
cd bullseye
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm demos
```

Open `http://localhost:5173/#/two-ways-in`. Headphones help: the sounds say which side is moving. To use the mouse instead of a camera, open `http://localhost:5173/?sim=1#/two-ways-in`, where Space blinks, and your eyes shut by themselves every few seconds if you don't blink first. The simulator is part of the demos' page, not of BullsEye, and it is easier than a camera.

Enter skips the opening and Esc stops the night. With `?debug=1` before the `#`, an overlay shows what the game reads, and `?debug=1&seed=7` uses the same random numbers every time. What happens still depends on where you look.

In the full demo, a bar over each way in shows how far its visitor still has to come. The ring is a light that closes round the frame, away from the figure itself. When it closes, that one falls back. A figure left alone comes on faster, and sometimes rushes. If the camera loses your face, the night stops and goes back to the moment you were last seen.

| File | What it is |
| --- | --- |
| [`zones.ts`](zones.ts) | Which of the two areas a reading is in, with margins from the measured error. The file to reuse first. |
| [`night.ts`](night.ts) | The rules: two visitors, the rings, blinks and late readings. No drawing and no BullsEye calls. |
| [`presence.ts`](presence.ts) | Tells a blink, eyes kept shut and a lost face apart, which all look like "no gaze right now". |
| [`tuning.ts`](tuning.ts) | Every number that shapes the difficulty. |
| [`bots.ts`](bots.ts) | Simulated players that play whole nights in the tests, to see what a change in `tuning.ts` does. |
| [`index.ts`](index.ts) | Connects gaze and blinks to the game, and holds the screens. |
| [`opening.ts`](opening.ts) | The short opening that teaches the rules. |
| [`hud.ts`](hud.ts), [`replay.ts`](replay.ts), [`strip.ts`](strip.ts), [`style.ts`](style.ts) | The bars, the ring and the clock; what you did, told at the end; and the styles. |
| [`strain.ts`](strain.ts) | When the simulator shuts your eyes for you. Not used on a camera. |
| [`view.ts`](view.ts), [`paint.ts`](paint.ts), [`layout.ts`](layout.ts), [`steps.ts`](steps.ts) | The picture. Everything is painted in code and lit by one PixiJS shader. |
| [`sound.ts`](sound.ts) | The sound, made in code and placed left and right. |

The difficulty was set with simulated players, not measured on people. On *Standard*, the one that plays most like a person survives about six nights in ten with camera-like gaze.

### Reading the demo's code

The demo shares one page and one calibration with three others, so its code does not call BullsEye directly. Its `tracker` is a wrapper from [`_demo-app/`](../_demo-app/), with different names:

| In this folder | In BullsEye |
| --- | --- |
| `tracker.onGaze(sample => …)`, with `sample.t` | `tracker.onGaze(sample => …)`, with `sample.capturedAtMs` |
| `tracker.onBlink(event => …)` | No equivalent. Watch `eyes` in `tracker.onSignal`. |
| `tracker.onGazeGap(event => …)` | `tracker.onFrame(frame => …)`, when `frame.state` is `'missing'` |
| `tracker.accuracyPx()` | `check.accuracy.cssPx.median`, from `tracker.validate(fit)` |
| `tracker.onHead(pose => …)`, `tracker.onEyesMoved(event => …)` | No equivalent. They come from the MediaPipe face model. |

[`camera-tracker.ts`](../_demo-app/shared/camera-tracker.ts) has every BullsEye call the page makes. To add your own demo to that page, see [Add a demo](../_demo-app/README.md#add-a-demo).
