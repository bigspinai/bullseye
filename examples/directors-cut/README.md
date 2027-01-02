# Director's Cut

A short film, "The Last One", that you direct while it plays. Each time you blink, the camera cuts to whatever you were looking at. Two quick blinks go back to the wide shot. It opens with a few seconds of practice and ends by playing back the film you made; after that you can try it again with controls that show each shot before you take it.

**How it uses BullsEye:** two signals. `onGaze` says where you are looking, and `onSignal` says whether your eyes are open. No gaze arrives while they are shut, so when they close, the last gaze point is what you were looking at:

```js
let look = null, eyes = 'open';
tracker.onGaze(gaze => { look = subjectAt(gaze.x, gaze.y); });
tracker.onSignal(frame => {
  if (frame.eyes === 'closed' && eyes === 'open') cutTo(look);   // the blink hides the cut
  if (frame.eyes !== 'unknown') eyes = frame.eyes;
});
```

The page below is a complete, smaller version: three shapes instead of a film.

## Build your own

You need [Node.js](https://nodejs.org/) 22 or 24, a webcam and a current desktop browser.

**1. Install BullsEye** in a new folder, and copy its browser files to where your web server can serve them:

```sh
mkdir cut-when-i-blink && cd cut-when-i-blink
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
<title>Cut when I blink</title>
<script type="importmap">{ "imports": { "@bigspinai/bullseye": "/bullseye/sdk/index.js" } }</script>
<style>
  body { margin: 0; }
  svg { position: fixed; inset: 0; width: 100%; height: 100%; background: #cfe3ea; z-index: -1; }
</style>
<p>This page uses your webcam to estimate where you look. Video stays on this computer.</p>
<button id="start">Start</button> <button id="stop">Stop camera</button>
<p id="status" role="status"></p>
<svg id="film" viewBox="0 0 1600 900">
  <circle id="sun" cx="300" cy="300" r="110" fill="#f2b134" />
  <rect id="house" x="700" y="450" width="220" height="220" fill="#b5533c" />
  <ellipse id="tree" cx="1300" cy="520" rx="110" ry="180" fill="#3f7d4e" />
</svg>
<script type="module">
import { openTracker } from '@bigspinai/bullseye';
const $ = id => document.getElementById(id);

// Each shot is a crop of the same scene: x, y, width, height.
const shots = { wide: '0 0 1600 900', sun: '20 142 560 315', house: '530 402 560 315', tree: '900 295 800 450' };
const subjects = ['sun', 'house', 'tree'];
let lastCut = 0, look = null;

/** The subject at a window position in the shot on screen, or 'wide' when there is none. */
function subjectAt({ x, y }, tolerance) {
  let best = 'wide', nearest = tolerance;
  for (const id of subjects) {
    const box = $(id).getBoundingClientRect();
    const away = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
    if (away < nearest) { best = id; nearest = away; }
  }
  return best;
}

function onEyesClosed(at) {
  if (at - lastCut < 1000) return;                                      // at most one cut a second
  const fresh = look && at - look.at < 1000;
  $('film').setAttribute('viewBox', shots[fresh ? look.on : 'wide']);
  lastCut = performance.now();
  look = null;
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

    // A near miss still counts: the margin comes from this person's measured error.
    const tolerance = Math.min(160, Math.max(40, check.accuracy.cssPx.median));
    tracker.onGaze(gaze => {
      if (gaze.capturedAtMs < lastCut) return;                          // they were looking at the last shot
      look = { on: subjectAt(gaze, tolerance), at: gaze.capturedAtMs };
    });
    await tracker.start(fit);

    let eyes = 'open';
    tracker.onSignal(frame => {
      if (!tracker.tracking) {                                          // resized, moved or zoomed
        message = 'The window changed. Press Start to calibrate again.';
        return stop.abort();
      }
      if (frame.eyes === 'closed' && eyes === 'open') onEyesClosed(frame.capturedAtMs);
      if (frame.eyes !== 'unknown') eyes = frame.eyes;
    });
    await tracker.closed;                                               // Stop, or a hidden tab
  } catch (error) {
    message = error.name === 'AbortError' ? 'Stopped.' : error.message;
  } finally {
    await tracker?.dispose();                                           // camera off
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

Any static file server works. The camera needs `localhost` or HTTPS, so opening the file from disk does not work. Press **Start** and allow the camera. Setup takes about 20 seconds: five dots to calibrate, then six new ones to check accuracy. While the dots are showing they cover the page, so use their **Cancel** button instead of yours.

Then look at a shape for a moment and blink. To get back to the wide shot, look at the empty space beside it and blink.

The import map is what lets a plain page import `@bigspinai/bullseye` by name. With a bundler, leave it out and see [hosting and bundlers](../../docs/assets.md#browser-and-bundler-contract).

## Make it feel right

These are the rules the film uses, in [`director.ts`](director.ts) and [`cuts.ts`](cuts.ts):

- **Cut as the eyes close**, not when they reopen, so the change is hidden by the blink.
- **Gaze arrives late.** Compare each point with the shot that was on screen at `capturedAtMs`, not the one showing now. `capturedAtMs` uses the same clock as `performance.now()`. The page above drops points from before the last cut. If your subjects move, also use where they were at that time.
- **Leave time between cuts.** The film waits 0.7 s: just past a double blink, and long enough for a new gaze point to arrive. The page above waits a second.
- **Make every repeat worth it.** Still looking at the same character? The next blink moves in: close-up, then the eyes, then a new angle.
- **When two things are too close to tell apart, choose the one people look at.** The small visitor stands 40 px from the biscuit, less than a typical miss. While it is out, a look at the table counts as a look at the visitor, except in shots close enough to tell them apart.
- **Allow for a near miss.** The margin comes from `check.accuracy.cssPx.median`, this person's typical miss in pixels, kept between 40 and 160 px.
- **Undo the cut if the eyes stay shut for 900 ms.** That was not a blink. A blink made on purpose can last well over half a second, so a shorter limit takes back cuts people meant. The page above leaves this out. To add it, save the shot and the time as you cut, then check on every signal:

  ```js
  let undo = null;
  // in onEyesClosed(at), before cutting:
  undo = { shot: $('film').getAttribute('viewBox'), lastCut, at };
  // in tracker.onSignal(frame => …), after `eyes` is updated:
  if (eyes === 'open') undo = null;
  else if (undo && frame.capturedAtMs - undo.at > 900) {
    $('film').setAttribute('viewBox', undo.shot);
    lastCut = undo.lastCut;
    undo = null;
  }
  ```

- **Offer a way back that needs no aim.** Two blinks that start within 650 ms of each other return to the wide shot, wherever the eyes are. The shot in between is left out of the finished film.
- **Let people try it first.** In the practice only the blink that was asked for cuts, and a glow shows when the tracker has caught up with the eyes.
- **Decide what no subject means.** Here, looking at nothing in particular cuts to the wide shot.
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

Open `http://localhost:5173/#/directors-cut`. To use the mouse instead of a camera, open `http://localhost:5173/?sim=1#/directors-cut`, where B blinks. The simulator is part of the demos' page, not of BullsEye.

| File | What it is |
| --- | --- |
| [`director.ts`](director.ts) | Turns blinks and gaze into cuts. Start here. |
| [`cuts.ts`](cuts.ts) | The rules for a cut. |
| [`index.ts`](index.ts) | Plays the film, and passes it gaze and blinks. |
| [`film.ts`](film.ts) | Describes the film: its length, its shots and what each camera can see. |
| [`story.ts`](story.ts), [`stage.ts`](stage.ts), [`cameras.ts`](cameras.ts) | The film itself: the story and its timing, the set and characters (three.js), and the camera set-ups. |
| [`practice.ts`](practice.ts) | The practice before the film. |
| [`screening.ts`](screening.ts) | Plays your film back, with each cut explained. |
| [`your-cut.ts`](your-cut.ts) | The timeline and the notes on your cut. |
| [`chair.ts`](chair.ts), [`reset-dot.ts`](reset-dot.ts) | The optional controls: what the next blink will take, and the strip to look up at for the wide shot. |

### Reading the demo's code

The demo shares one page and one calibration with three others, so its code does not call BullsEye directly. Its `tracker` is a wrapper from [`_demo-app/`](../_demo-app/), with different names:

| In this folder | In BullsEye |
| --- | --- |
| `tracker.onGaze(sample => …)`, with `sample.t` | `tracker.onGaze(sample => …)`, with `sample.capturedAtMs` |
| `tracker.onBlink(event => …)` | No equivalent. Watch `eyes` in `tracker.onSignal`, as above. |
| `tracker.accuracyPx()` | `check.accuracy.cssPx.median`, from `tracker.validate(fit)` |
| `tracker.onGazeGap(gap => …)` | `tracker.onFrame(frame => …)`, when `frame.state` is `'missing'` |

[`camera-tracker.ts`](../_demo-app/shared/camera-tracker.ts) has every BullsEye call the page makes. To add your own demo to that page, see [Add a demo](../_demo-app/README.md#add-a-demo).
