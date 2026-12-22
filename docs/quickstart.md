# Quickstart: a dot that follows your eyes

New to BullsEye? Start here. In about fifteen minutes you will build one web page that turns on the webcam, calibrates the eye tracker to your eyes, checks how well that worked, and then moves a red dot to wherever you look.

You do not need a build tool or a framework. You need two small files and one command to copy the model.

**You will need**

- [Node.js](https://nodejs.org/) 22 or 24. It comes with `npm`, the tool used below.
- A computer with a webcam and a current desktop browser (Chrome, Edge, Firefox or Safari).
- Python 3 for the one-line local web server in step 4. Any other static file server works too.

## 1. Install BullsEye

Open a terminal in the folder where you keep your projects. These commands make a new project folder, `my-first-gaze`, move into it and install the package. Run every later command from inside `my-first-gaze` too.

```sh
mkdir my-first-gaze
cd my-first-gaze
npm init -y
npm install @bigspinai/bullseye
```

The package contains everything: the JavaScript library (the **SDK**), the eye tracking **model** (the trained network that turns camera frames into gaze estimates) and a command-line tool called `bullseye`. Nothing is downloaded later from anywhere else.

## 2. Copy the SDK and the model into your site

A browser can only load files that your web server serves. This command copies the SDK and the model into a folder your server will publish:

```sh
mkdir public
npx bullseye web public/bullseye
```

It prints `Prepared sdk/ and model/ in public/bullseye.` You now have:

```text
public/
  bullseye/
    sdk/      the library, as browser modules
    model/    the model and runtime files (about 61 MiB)
```

The destination folder (`public/bullseye`) must not exist yet; the command refuses to overwrite anything. If you see `EEXIST: file already exists`, that folder is already there. To update later, delete that folder and run the command again. The SDK looks for the model at `/bullseye/model/` by default, so keep this layout.

## 3. Write the page

Create `public/index.html`:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>My first BullsEye page</title>
  <script type="importmap">
    { "imports": { "@bigspinai/bullseye": "/bullseye/sdk/index.js" } }
  </script>
  <style>
    #dot { position: fixed; left: -12px; top: -12px; width: 24px; height: 24px;
           border-radius: 50%; background: red; pointer-events: none; }
  </style>
</head>
<body>
  <p>This page uses your webcam to estimate where you look. Video stays on this computer.</p>
  <button id="start">Start eye tracking</button>
  <button id="stop">Stop camera</button>
  <p id="status"></p>
  <div id="dot" hidden></div>
  <script type="module" src="main.js"></script>
</body>
</html>
```

Then create `public/main.js`:

```js
import { openTracker } from '@bigspinai/bullseye';

async function followMyEyes(dot, stop) {
  const tracker = await openTracker({ signal: stop });
  try {
    const result = await tracker.calibrate();
    if (result.status !== 'calibrated') return 'Calibration did not finish. Try again.';
    const check = await tracker.validate(result.fit);
    if (!check.accepted) return 'The accuracy check did not pass. Try again.';
    tracker.onGaze(sample => {
      dot.hidden = false;
      dot.style.transform = `translate(${sample.x}px, ${sample.y}px)`;
    });
    await tracker.start(result.fit);
    const { reason } = await tracker.closed;
    return `The camera is off (${reason}).`;
  } finally {
    await tracker.dispose();
  }
}

const status = document.querySelector('#status');
const dot = document.querySelector('#dot');
const start = document.querySelector('#start');
let stopController = null;

document.querySelector('#stop').onclick = () => stopController?.abort();
start.onclick = async () => {
  start.disabled = true;
  stopController = new AbortController();
  status.textContent = 'Running: follow the dots, then look around. Press Stop camera to finish.';
  try {
    status.textContent = await followMyEyes(dot, stopController.signal);
  } catch (error) {
    status.textContent = error.name === 'AbortError' ? 'Stopped before tracking began.' : `Stopped: ${error.message}`;
  }
  dot.hidden = true;
  start.disabled = false;
};
```

## 4. Serve it and try it

Start a local web server from the project folder:

```sh
python3 -m http.server 8000 --directory public
```

On Windows, type `py` instead of `python3` (install Python from python.org if neither works). Open <http://localhost:8000/> in your browser. Opening `index.html` straight from disk (a `file://` address) does not work: browsers only allow the camera on `https://` pages and on `localhost`.

1. Press **Start eye tracking** and allow camera access. Loading takes a few seconds.
2. **Calibration.** BullsEye's own screen covers the page, with a moving target and a Cancel button but no written instructions. Follow the target with your eyes and keep your head still. Sit about an arm's length away in even light.
3. **Accuracy check.** Six new dots appear. Look at each one.
4. **Tracking.** A red dot now follows your gaze. Look around the page.
5. Press **Stop camera**. The camera light turns off and the status reads `The camera is off (aborted).`

Expect the red dot to wobble and to sit a little off where you look. Webcam eye tracking is approximate. [The guide to live gaze](guides/live-gaze.md) shows how a game smooths it.

## 5. What each line does

The page (`index.html`) has three jobs:

- The **import map** tells the browser that `@bigspinai/bullseye` means `/bullseye/sdk/index.js`, the file you copied in step 2. This is what lets `main.js` import the package by name without a bundler.
- The two buttons give the person control: nothing starts until they press **Start**, and **Stop** is always visible.
- `#dot` is the red dot. `left: -12px; top: -12px` centres the 24-pixel circle on its position.

The function `followMyEyes` is every BullsEye call in the page, in the order a session uses them:

| Line | What it does |
| --- | --- |
| `openTracker({ signal: stop })` | Checks the model files, asks for the camera and starts the model. Returns a **tracker**, the object you call everything else on. Aborting `stop` (the Stop button) turns the camera off at any point. |
| `tracker.calibrate()` | Shows the calibration dots on top of your page. The person looks at each one, and BullsEye learns how *their* eyes map to *this* screen. The result is a **fit**: the personal calibration. `status` is `'calibrated'` when it worked. |
| `tracker.validate(result.fit)` | The **accuracy check**: six new dots the fit has never seen. BullsEye measures how far its estimates land from each dot. `check.accepted` is `true` only if all six were measured (and your own rule passed, if you set one; see below). |
| `tracker.onGaze(sample => …)` | Registers a function that runs for every new gaze estimate. `sample.x` and `sample.y` are in CSS pixels from the top-left corner of the browser window, the same units as `clientX`/`clientY` on a mouse event. |
| `tracker.start(result.fit)` | Starts sending estimates to `onGaze`. It refuses a fit that did not pass the accuracy check. |
| `await tracker.closed` | Waits until the camera stops: the Stop button, a hidden tab (switching tabs always turns the camera off) or an unplugged camera. `reason` says which. |
| `tracker.dispose()` | Turns the camera off and frees the model. It sits in `finally`, so it runs whatever happened above. |

The rest of `main.js` wires the buttons. **Start** is disabled while a session runs, so a double click cannot open the camera twice. An `AbortController` is the browser's standard off switch: calling its `abort()` cancels whatever was given its `signal`. A new one per start gives each session its own Stop. During calibration and the accuracy check, BullsEye's own screen covers the page and shows a **Cancel** button in the top-right corner instead of your Stop. Cancel makes `calibrate()` or `validate()` throw an `AbortError`, and the `catch` shows `Stopped before tracking began.` Any other error shows its own message.

## 6. Make it yours

**Set an accuracy rule before you collect data.** Without one, `accepted` means "all six check dots were measured", **not** "accurate enough". Add `accept` to `openTracker` with a limit chosen for your task, for example from a pilot:

```js
// PLACEHOLDER limit: choose yours for your task before collecting data.
const maxErrorPx = 200;
const tracker = await openTracker({
  signal: stop,
  accept: check => check.accuracy.status === 'measured' && check.accuracy.cssPx.p90 <= maxErrorPx,
});
```

`check.accuracy.cssPx.p90` is the 90th-percentile error in CSS pixels. With six check dots, that is the largest error of the six. [Concepts](concepts.md#the-accuracy-check) explains the numbers.

**Change the calibration length.** `tracker.calibrate({ preset: 'quick' })` is shorter and `'thorough'` is longer. The default is `'standard'`.

**Use the gaze for something.** Replace the two lines inside `onGaze` with your own code: move a character, highlight what the person looks at, or store the samples.

## Something went wrong?

| What you see | What to do |
| --- | --- |
| `Open in a secure tab (HTTPS or localhost) with camera access.` | Open the page through `http://localhost:8000/`, not from disk and not by your computer's network address. |
| `Integrity check failed …` or a 404 for `/bullseye/…` in the browser console | The `public/bullseye` folder is incomplete or from another version. Delete it and repeat step 2. |
| `NotAllowedError` or `Permission denied` | The browser or the operating system blocked the camera. Allow it in the browser's site settings (and, on macOS, in System Settings → Privacy & Security → Camera), then reload. |
| `Calibration did not finish.` | Add light in front of you, sit about an arm's length away, keep your head still and try again. |
| Messages such as `Created TensorFlow Lite XNNPACK delegate for CPU` or `Graph successfully started running` in the browser console | Normal. They come from the face-finding model as it starts. |
| `Display or camera changed. Calibrate again.`, or the red dot stops moving | The window was resized, moved, zoomed or went full screen. A fit only works for the window it was made in, so BullsEye clears it. Leave the window alone, press Stop camera, and start again. |

You can also check the installed files without a camera: `npx bullseye doctor`.

## Next steps

- [Concepts](concepts.md): the session lifecycle, live and deferred processing, the accuracy check, coordinates and privacy.
- [Live gaze in a game](guides/live-gaze.md): smoothing, speed checks and window resizes, built on a working skate game.
- [Record a study](guides/record-a-study.md): record trials with `record()` or with jsPsych.
- [Hosting and browser settings](assets.md): put the page on a real HTTPS site.

The same script, with TypeScript types, is in [`recipes/quickstart.ts`](recipes/quickstart.ts).
