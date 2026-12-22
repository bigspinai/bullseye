# Find the Turkey

Search an old photo for a hidden turkey, then see the path your eyes took. This is the task from the [BullsEye site demo](https://bullseye.bigspin.ai/demo).

**How it uses BullsEye:** `tracker.record()` records where someone looks on a picture. The samples come back in the picture's own pixels, so you can draw them straight over it:

```js
const recording = tracker.record(fit, { element: photo, targetWidth: photo.naturalWidth });
// ...the person searches...
const { samples } = await recording.finish();   // [{ x, y, t }, ...]
```

Use the same calls to record gaze on any image: an advert, a chart, a page design. The page below is a complete, smaller version of the demo with one photo. Everything runs in the browser; nothing is uploaded or saved.

## Build your own

You need [Node.js](https://nodejs.org/) 22 or 24, a webcam and a current desktop browser.

**1. Install BullsEye** in a new folder, and copy its browser files to where your web server can serve them:

```sh
mkdir find-the-turkey && cd find-the-turkey
npm init -y
npm install @bigspinai/bullseye
mkdir public
npx bullseye web public/bullseye
```

**2. Copy a photo.** Save [`stimuli/state-street-turkey.jpg`](stimuli/state-street-turkey.jpg) from this folder as `public/photo.jpg`. Then save this page as `public/index.html`:

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Find the turkey</title>
<script type="importmap">{ "imports": { "@bigspinai/bullseye": "/bullseye/sdk/index.js" } }</script>
<style>
  #stage { position: relative; display: inline-block; }
  #stage[hidden] { display: none; }
  #photo { display: block; max-width: 95vw; max-height: 75vh; }
  #path { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; fill: none; stroke-width: 6; }
</style>
<p>This page uses your webcam to estimate where you look. Video stays on this computer.</p>
<button id="start">Start</button> <button id="stop">Stop camera</button>
<p id="status" role="status"></p>
<div id="stage" hidden>
  <img id="photo" src="photo.jpg" alt="A busy street, about 1910">
  <svg id="path"></svg>
</div>
<script type="module">
import { openTracker } from '@bigspinai/bullseye';
const $ = id => document.getElementById(id);
const photo = $('photo');

const target = { x: .8083, y: .6767, w: .0333, h: .0433 };              // the turkey, as shares of the photo
const seconds = 25;

/** Resolves true when the target is clicked, false when time runs out or Stop is pressed. */
const search = signal => new Promise(done => {
  photo.onclick = event => {
    const x = event.offsetX / photo.clientWidth, y = event.offsetY / photo.clientHeight;
    if (x > target.x && x < target.x + target.w && y > target.y && y < target.y + target.h) done(true);
  };
  setTimeout(() => done(false), seconds * 1000);
  signal.addEventListener('abort', () => done(false));
});

/** Draws the gaze path and the target. Samples are in the photo's own pixels, so the SVG uses the same size. */
function reveal(samples) {
  const w = photo.naturalWidth, h = photo.naturalHeight;
  $('path').setAttribute('viewBox', `0 0 ${w} ${h}`);
  $('path').innerHTML = `
    <polyline stroke="#874fff" points="${samples.map(s => `${s.x},${s.y}`).join(' ')}" />
    <rect stroke="#2f9e57" x="${target.x * w}" y="${target.y * h}" width="${target.w * w}" height="${target.h * h}" />`;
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

    $('path').innerHTML = '';
    $('stage').hidden = false;
    await photo.decode();                                               // it must be on screen before recording
    const recording = tracker.record(fit, { element: photo, targetWidth: photo.naturalWidth, signal: stop.signal });
    const found = await search(stop.signal);
    const { status: ended, samples } = await recording.finish();        // samples: [{ x, y, t }, ...]

    reveal(samples);
    message = ended !== 'complete' ? 'Recording was interrupted, so the path is incomplete.'
      : `${found ? 'Found it!' : 'Time is up.'} Typical miss in the accuracy check: ${Math.round(check.accuracy.cssPx.median)} px.`;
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

Any static file server works. The camera needs `localhost` or HTTPS, so opening the file from disk does not work. Press **Start** and allow the camera, then find the turkey and click it. Setup takes about 20 seconds: five dots to calibrate, then six new ones to check accuracy. While the dots are showing they cover the page, so use their **Cancel** button instead of yours.

The import map is what lets a plain page import `@bigspinai/bullseye` by name. With a bundler, leave it out and see [hosting and bundlers](../../docs/assets.md#browser-and-bundler-contract).

## Make it yours

- **Use your own picture.** Replace `photo.jpg` and set `target` to the box to find, as shares of the picture: left, top, width, height.
- **Set an accuracy rule before you collect data.** Without one, `accepted` only means that all six dots were measured. For example: `openTracker({ signal, accept: check => check.accuracy.status === 'measured' && check.accuracy.cssPx.p90 <= yourLimitPx })`.
- **Measure time on a region.** Add up the time between samples that fall inside your box:

  ```js
  let ms = 0;
  samples.forEach((s, i) => {
    const gap = (samples[i + 1]?.t ?? s.t) - s.t;
    if (gap < 500 && s.x > box.x && s.x < box.x + box.w && s.y > box.y && s.y < box.y + box.h) ms += gap;
  });
  ```

  Samples are often more than 100 ms apart, depending on the computer. A gap over half a second means gaze was lost for a while, so this skips it. `finish()` also returns `lost`, which lists every frame without gaze. Samples can also fall outside the picture.
- **Show several pictures** with one `record()` call each and the same `fit`. Before each one, check that `tracker.fit === fit`; if not, the window changed, so calibrate again.
- **Keep the samples.** `samples` is a plain array, so you can save it however you like. For a jsPsych study with a CSV download, start from the [template](../_template/).
- **Don't resize the window.** Resizing, moving or zooming it ends the recording and clears the calibration. The page above only says so when the search ends. To record again, calibrate again.

## Run the full demo

The full demo lives in the repository, not in the npm package. With Node 22 or 24:

```sh
git clone https://github.com/bigspinai/bullseye.git
cd bullseye
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm examples
```

Open `http://localhost:8017/examples/find-the-turkey/` in a current desktop browser and allow the camera. Sit in even light, facing the screen. The page goes full screen when you press **Start**.

1. **Intro**: what happens, what you need, and privacy. Phones and browsers without a camera are told why it cannot run.
2. **Camera**: a face outline follows your head.
3. **Calibration**, about 10 seconds: look at each of five dots until it moves.
4. **Accuracy check**: six dots head straight, then six tilted.
5. **Find the turkey**: three photos, up to 25 seconds each. Click the turkey when you see it.
6. **Reveal** after each photo, then **Results** with your accuracy and the photo credits. The camera is off by then.

A hidden tab turns the camera off, and so do three idle minutes on a waiting screen. On localhost, `?show=try-again` fails the first accuracy check, to show that screen.

## The files

| File | What it is | Uses BullsEye? |
| --- | --- | --- |
| [`eye-tracking.js`](eye-tracking.js) | **Every BullsEye call**, as six numbered steps in the order a session uses them. Start reading here. | Yes: the only file that imports it |
| [`main.js`](main.js) | The screens, the `SETTINGS` block, and the handoff of gaze samples to the reveal. | No: it calls `eye-tracking.js` |
| [`face-outline.js`](face-outline.js) | The face outline on the camera screen, drawn from the head pose. | No |
| [`games/`](games/) | Two custom calibration games, kept as reference. This page does not use them. | Each is a `CalibrationGame` |
| [`reveal.js`](reveal.js) | The reveal: gaze path, resting places, heatmap, find-time strip. | No |
| [`crowd-summary.json`](crowd-summary.json), [`build-crowd-summary.mjs`](build-crowd-summary.mjs) | The photos' turkeys and the crowd's pooled results, and the script that builds them. | No |
| [`stimuli/`](stimuli/) | The three photos and [their sources](stimuli/SOURCES.md). | No |
| [`index.html`](index.html), [`smoke.mjs`](smoke.mjs), [`reveal.test.mjs`](reveal.test.mjs) | The page with its import map, the automated browser test, and the tests of the gaze path. | |

## How the full demo uses BullsEye

The page above makes four calls. The full demo makes the same ones, plus a face check before calibration and a second accuracy check with the head tilted. All of them live in [`eye-tracking.js`](eye-tracking.js) and are called from [`main.js`](main.js).

**1. Open the camera and load the model** ([`openCamera`](eye-tracking.js#L7)). `accept` is your pass rule for the accuracy check in step 4. `processing: 'live'` is the default: gaze is worked out as frames arrive.

```js
const tracker = await openTracker({ processing: 'live', accept, signal });
```

**2. Optional: watch the head while the participant gets ready** ([`watchFace`](eye-tracking.js#L13)). BullsEye never shows the video, so the page draws a face outline from the head pose.

```js
tracker.onSignal(frame => {
  if (frame.state === 'uncalibrated' && frame.pose) drawFace(frame.pose);  // yaw, pitch, roll, distance
});
```

**3. Calibrate** ([`calibrate`](eye-tracking.js#L20)). This uses BullsEye's default calibration, shown over the page: five dots with the `'quick'` preset.

```js
const result = await tracker.calibrate({ preset: 'quick', signal });
if (result.status === 'calibrated') fit = result.fit;
```

**4. Check accuracy** ([`checkAccuracy`](eye-tracking.js#L32)). Six dots the calibration never used. The page runs it twice: head straight, then tilted. A failed head-straight check offers **Try again**, which calibrates again. A failed tilted round is followed by one more head-straight round, because only a passed check lets step 5 record.

```js
const check = await tracker.validate(fit, { signal });
check.accepted;                  // your `accept` rule passed, and every dot was measured
check.accuracy.cssPx.median;     // typical miss, in CSS pixels; read it only after an accepted check
```

**5. Record gaze on each photo** ([`recordPhoto`](eye-tracking.js#L45)). Wait for `img.decode()` first. `targetWidth` sets the scale of the samples: with the photo's own width, they come back in the photo's pixels. `t` is milliseconds since recording began.

```js
const recording = tracker.record(fit, { element: img, targetWidth: 1920, signal });
// ...the participant searches...
const { status, samples } = await recording.finish();    // samples: [{ x, y, t }, ...]
```

**6. Turn the camera off** ([`closeCamera`](eye-tracking.js#L66)): `await tracker.dispose()`.

Two events to handle, both in `eye-tracking.js`:

- **The window changed.** Leaving full screen, resizing or zooming means the calibration no longer matches the screen, so BullsEye clears `tracker.fit` ([`stillCalibrated`](eye-tracking.js#L56)). This page then offers **Calibrate again**.
- **The camera stopped on its own**, for example because the tab was hidden ([`onCameraStopped`](eye-tracking.js#L61)).

**Draw the path** ([`reveal.js`](reveal.js)). `gazePath(samples, size)` turns samples into a smoothed path with resting places, and `pathSvg(path, size, target)` draws it. Neither knows about BullsEye, so you can copy the file. The page above draws the raw samples with one `<polyline>`.

## Adapt the full demo to your own study

1. Install BullsEye as in [Build your own](#build-your-own), then copy this folder and [`shared/theme.css`](../shared/theme.css) into `public/`, keeping `shared/` beside it. The import map is already in `index.html`.
2. Use your own pictures (below).
3. Replace the reveal with what your study needs. Your code receives each photo's `samples`, whether the recording was complete, and the typical miss from the accuracy check.
4. Set a real `accept` rule if accuracy matters to you. The default accepts every complete check.
5. Remove the crowd comparison if you have no earlier data; the reveal still shows the participant's own gaze.
6. To save results, add your own upload or download step. This example deliberately keeps everything in the browser.

### Use your own pictures

Add one entry per picture to `rounds` in `crowd-summary.json`, and its id to `rounds` in `SETTINGS`:

```json
{
  "id": "my-picture", "title": "My picture", "file": "stimuli/my-picture.jpg",
  "size": { "w": 1920, "h": 1200 }, "alt": "What the picture shows, for screen readers.",
  "source": "Who made it and where it is from.", "license": "Its licence.",
  "target": [0.40, 0.55, 0.05, 0.06], "timeoutSeconds": 25,
  "crowd": { "people": 0, "found": 0, "usable": 0,
    "seconds": { "median": null, "quartiles": [null, null], "binSeconds": 1, "counts": [] }, "grid": null }
}
```

`size` is the image's size in pixels. `target` is the box to find, as shares of the picture: left, top, width, height. To read it off, open the image in any editor, note the box's pixel position, and divide by the image's width or height. With no crowd data the crowd lines read 0 and the heatmap switch is hidden.

## Settings

At the top of `main.js`:

| Setting | Default | Effect |
| --- | --- | --- |
| `preset` | `'quick'` | Calibration length: `'quick'` (5 dots), `'standard'` (9) or `'thorough'` (15). |
| `accept` | `() => true` | **Placeholder**: it accepts every complete check, so it says nothing about accuracy. A study should set a limit, such as `check => check.accuracy.cssPx.p90 <= yourLimitPx`. |
| `rounds` | all three photo ids | Which photos, in which order. |
| `idleMinutes` | `3` | How long a waiting screen may sit untouched before the camera turns off. |

## Where the crowd data comes from

`crowd-summary.json` is built by `build-crowd-summary.mjs` from the site demo's export of a Bigspin study (262 people, November 2026), whose gaze was recorded with SaccadeJS, an earlier tracker. It holds only pooled figures: how many people found each turkey, their median and quartile times, how many found it in each one-second bin, and a 48 × 30 grid of everyone's looking time pooled. No one person's times or path are in this repository. Because times are kept by the second, "faster than about N people" is an estimate.

## Testing

`corepack pnpm run test:examples find-the-turkey` runs `smoke.mjs` on a fake camera showing a still photo. It calibrates on the dots, fails the first check with `?show=try-again`, retries, finds two turkeys and lets one time out after a miss, opens the heatmap and checks the results page. It then leaves full screen during a photo, checks that the reveal says tracking was interrupted and that the next photo offers **Calibrate again**, presses Cancel in calibration, and finally refuses the camera and checks the message.

`corepack pnpm test` includes `reveal.test.mjs`, which checks the numbered dots at several sample rates.

A still photo cannot move its eyes or head, so the test shows the flow works, not that the tracker is accurate for a real person.

### Try it on a webcam

- On the camera screen, tilt your head and lean in and out. The face outline should follow.
- Look at a corner of a photo for a few seconds; the reveal should put a numbered dot there.
- Press Esc during a photo. The reveal should say tracking was interrupted, and the next photo should offer to calibrate again.
