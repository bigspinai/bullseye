# Concepts

This page explains the ideas behind BullsEye in plain language: what happens in a session, which choices you make, and what the numbers mean. Read it after the [quickstart](quickstart.md), or before it if you like to know how things work first. The reference pages linked at the end hold the full details.

## Three layers

BullsEye estimates where a person looks on the screen, using an ordinary webcam, entirely inside the browser. It has three layers:

1. **The model.** A trained neural network that turns each camera frame into a rough gaze direction. It ships inside the package and runs on the person's own computer. It works for anyone, but it does not know this person's eyes, camera or screen.
2. **Calibration.** The person looks at a series of dots. BullsEye pairs what the model saw with where each dot was and learns a personal correction, called a **fit**. A fit belongs to one person, one camera and one window: its size, position and zoom.
3. **Your experience.** Your game, study or page. It asks the tracker for gaze positions and decides what to do with them. BullsEye never decides that for you.

## The session lifecycle

Every BullsEye session follows the same path. Each box is one method on the tracker.

```mermaid
flowchart TD
  open["openTracker()<br/>camera on, model loaded"] --> calibrate["calibrate()<br/>look at dots, get a fit"]
  calibrate -- "status: 'calibrated'" --> validate["validate(fit)<br/>six new dots: how accurate?"]
  calibrate -- "failed" --> retry["Show tips, try again"]
  validate -- "accepted" --> use{"What does your task need?"}
  validate -- "not accepted" --> retry
  retry --> calibrate
  use -- "gaze right now<br/>(games, gaze-contingent tasks)" --> live["start(fit) + onGaze(callback)"]
  use -- "a record of one trial<br/>(studies)" --> record["record(fit) … finish()"]
  live --> stop["stop()<br/>pause, keep the fit"]
  stop --> dispose["dispose()<br/>camera off"]
  record --> dispose
```

- **`openTracker(options)`** checks the model files, asks for camera permission and loads the model. It returns the **tracker**. Call it only after the person has agreed to take part.
- **`calibrate()`** runs the calibration dots on top of your page and returns a result. When `result.status` is `'calibrated'`, `result.fit` is the new fit.
- **`validate(fit)`** is the accuracy check (see [below](#the-accuracy-check)). Its result has `accepted`.
- Then use the fit, in one of two ways:
  - **Live:** `onGaze(callback)` registers a function, and `start(fit)` starts calling it with each new gaze estimate. For games and anything that reacts to gaze. See [live gaze](guides/live-gaze.md).
  - **Recorded:** `record(fit)` starts recording one trial, and `finish()` returns all of its samples. For studies. See [record a study](guides/record-a-study.md).
- **`stop()`** pauses live gaze and keeps the fit, so `start(fit)` can resume it.
- **`dispose()`** ends the session, turns the camera off and frees the model. Put it in a `finally` block so it always runs.

The tracker refuses to `start` or `record` with a fit that has not passed `validate`. A new `calibrate` or `validate` clears the previous approval.

### What ends a session on its own

The camera can stop without your code asking:

- **A hidden tab.** Switching tabs or minimising the window always turns the camera off.
- **An unplugged or blocked camera.**
- **Your abort signal.** If you pass `signal` to `openTracker`, aborting it ends the session. Wire it to a Stop button that is always visible.

`tracker.closed` is a promise that resolves when the session ends, with a `reason`: `'disposed'`, `'aborted'`, `'hidden'`, `'camera-ended'` or `'failed'`. After that, open a new tracker and calibrate again.

### What invalidates a fit

A fit maps the eyes to one window: its size, its position on the screen, the page zoom and full-screen state. If the window is **resized**, **moved**, **zoomed** or goes **full screen**, BullsEye clears the fit: `tracker.fit` becomes `null` and live gaze stops. Calibrate again. Ask people to settle the window (full screen first, if you want it) *before* calibration.

## Live or deferred processing

The model has to process every camera frame. On a fast computer it keeps up in real time; on a slow one it falls behind. You choose how to handle that with the `processing` option of `openTracker`:

| `processing` | What happens | Use it for |
| --- | --- | --- |
| `'live'` (default) | Each gaze estimate is delivered as soon as it is ready. A slow computer skips frames to stay current. | Games, gaze-contingent tasks, anything that reacts to gaze. Needed for `onGaze` and `start`. |
| `'deferred'` | Small crops of the eyes (**eye strips**) wait in the computer's memory and are processed in order, finishing after the stimulus ends. Positions are only available when the trial is finished. | Recording trials on slower computers, when you do not need gaze during the trial. |
| `'auto'` | A short speed check on the device picks live or deferred. | Studies that run on unknown hardware. |

Deferred and auto mode hold eye strips temporarily in memory (never on disk, never uploaded), so only use them when your consent covers that. Never run a task that reacts to gaze with deferred positions. Details: [device check, buffering and fallbacks](adaptive.md).

## The accuracy check

Calibration produces a fit. It does not tell you whether the fit is good. **`validate(fit)`** does: it shows six new dots that calibration never used, and measures how far the gaze estimates land from each one.

- **Error** for one dot is the straight-line distance, in CSS pixels, between the dot and the middle (the median x and median y) of the gaze estimates while the person looked at it.
- `check.accuracy.cssPx.median` is the typical error across the six dots. `check.accuracy.cssPx.p90` is the 90th percentile; with six dots that is the **largest** error.
- `check.accuracy.status` is `'measured'` when there were dots to measure, and `'no-measurements'` when there were none.
- `check.centerErrorCssPx` is the error of a tracker that always guesses the centre of the screen. A useful fit should beat it.
- `check.interrupted` is `true` if the check did not run cleanly to the end, for example because the window changed size during it.

### `accepted` and your `accept` rule

`check.accepted` is `true` only when **all six dots were measured** in one uninterrupted check **and** your own rule passed, if you supplied one.

You supply the rule as the `accept` option of `openTracker`: a function that receives the check and returns `true` or `false`. (In this excerpt, `signal` is your Stop button's abort signal, as in the [quickstart](quickstart.md).)

```js
// PLACEHOLDER limit: choose yours for your task before collecting data.
const maxErrorPx = 200;
const tracker = await openTracker({
  signal,
  accept: check => check.accuracy.status === 'measured' && check.accuracy.cssPx.p90 <= maxErrorPx,
});
```

**Without a rule, `accepted` means coverage only, not adequate accuracy.** Decide the limit before you collect data, from what your task needs (how big are your targets or areas of interest?) and from a pilot. Do not tune it after seeing participants' results. The full rules, including what the report contains, are in [calibration and validation](personal.md).

## Coordinates and time

- **Positions** are in CSS pixels, measured from the top-left corner of the browser window's visible area (the viewport). These are the same units as `clientX` and `clientY` on a mouse event, so you can compare them directly with `element.getBoundingClientRect()`.
- Positions are **not clipped**: a glance off the edge of the window can give a negative number or one larger than the window.
- Live samples carry `capturedAtMs`, the moment the camera captured the frame, on the page's `performance.now()` clock. `availableAtMs` is when the estimate arrived. The difference is the processing delay.
- Recorded trials give each sample a `t`: milliseconds from the start of the trial, by capture time.
- If you pass `element` to `record()`, positions are measured from that element's top-left corner instead of the window's.

## Missing data is normal

Blinks, looking away, poor light and a busy computer all produce frames without a gaze estimate. BullsEye never invents a position to fill the gap.

- Live: `onGaze` simply is not called for those frames. Hold the last position or show that tracking is lost.
- Recorded: the trial's `lost` list records each missing frame with a `reason`, and `skipped` counts frames the computer missed or was too busy to process.

## Privacy

- **Everything runs on the device.** Camera video never leaves the browser. BullsEye has no telemetry and saves nothing automatically.
- **You own the data.** Gaze positions go only where your code sends them. Storing, uploading and deleting them is up to you and your ethics approval.
- **Consent first.** Call `openTracker` only after informed consent. Opening the page or importing the package does not touch the camera.
- **A visible way out.** Keep a Stop button on screen and wire it to the `signal`. During calibration and the check, BullsEye shows its own Cancel button over the page. Call `dispose()` when you are done.

## Words used in these docs

| Term | Meaning |
| --- | --- |
| Tracker | The object `openTracker` returns. One per session. |
| Fit | A personal calibration for one person, camera and window (size, position, zoom). |
| Calibration | Looking at dots so BullsEye can make a fit. |
| Accuracy check, validation | Six new dots that measure a fit's error. `validate(fit)`. |
| Accept rule | Your function that decides whether a check is good enough. |
| Sample | One gaze estimate: `x`, `y` and a time. |
| CSS pixels | The units of web page layout, as in `clientX`. Not physical screen pixels. |
| Live, deferred, auto | How frames are processed; see [above](#live-or-deferred-processing). |

A few JavaScript terms these pages use:

| Term | Meaning |
| --- | --- |
| Promise, `await` | A value that arrives later. `await` waits for it before the next line runs. `tracker.closed` is a promise that arrives when the camera stops. |
| `try` … `finally` | Code in `finally` always runs, even if something above it failed. Put `dispose()` there so the camera always turns off. |
| `AbortController`, `signal` | The browser's standard off switch. Give its `signal` to BullsEye; calling `abort()` (from a Stop button) cancels the session. |
| Callback | A function you hand over to be called later, like the one you pass to `onGaze`. |
| Import map | A short block in the HTML page that tells the browser where a package's files are, so you can `import` it by name without extra tools. |
| Bundler | A build tool (Vite, webpack) that packages a project's imports into files for the browser. BullsEye does not need one. |

## Reference

- [Calibration and validation](personal.md): acceptance rules, the report, timing and custom games.
- [jsPsych and plain browser recording](integrations.md): trials, filters and local profiles.
- [Device check and deferred mode](adaptive.md).
- [Hosting and browser settings](assets.md).
- [Lab walkthrough](live.md): try calibration and the check without writing code.
