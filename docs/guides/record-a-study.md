# Guide: record a study

This guide shows how to record where people look during a trial: a picture, a video, a page of text. You get a list of gaze samples per trial, with times, to analyse afterwards.

There are two routes:

- **[Plain browser](#route-1-plain-browser-with-record):** call `tracker.record()` around your own stimulus. Use it if you write your own page or use a framework other than jsPsych.
- **[jsPsych 8](#route-2-jspsych-8):** add a setup trial and an extension to your timeline. Use it if your study is already a jsPsych experiment.

Both use the same recorder, so the samples mean the same thing. If you have not built the [quickstart](../quickstart.md) page yet, do that first. [Concepts](../concepts.md) explains the terms.

## Before either route

Three things are your responsibility, whichever route you take. (New to terms like `AbortController` or `finally`? See the [short glossary](../concepts.md#words-used-in-these-docs).)

1. **Consent first.** Turn the camera on only after informed consent.
2. **A visible Stop.** Keep a Stop button on screen and wire it to an `AbortController`. Aborting it turns the camera off.
3. **An accuracy rule, chosen in advance.** Pass `accept` with a limit that suits your stimuli. Without it, a check is accepted whenever all six dots were measured, which says nothing about accuracy. See [the accuracy check](../concepts.md#the-accuracy-check).

## Route 1: plain browser, with `record()`

```js
import { openTracker } from '@bigspinai/bullseye';

// PLACEHOLDER limit: choose yours for your task before collecting data.
const maxErrorPx = 200;

async function lookAtPicture(picture, stop) {
  const tracker = await openTracker({
    signal: stop,
    processing: 'auto',
    accept: check => check.accuracy.status === 'measured' && check.accuracy.cssPx.p90 <= maxErrorPx,
  });
  try {
    const result = await tracker.calibrate();
    if (result.status !== 'calibrated') return null;
    const check = await tracker.validate(result.fit);
    if (!check.accepted) return null;

    picture.hidden = false;
    await picture.decode(); // wait until the image has loaded and has a size
    const trial = tracker.record(result.fit, { element: picture, signal: stop });
    try {
      await new Promise(resolve => setTimeout(resolve, 5000)); // show the picture for 5 seconds
      return await trial.finish();
    } finally {
      trial.abort();
      picture.hidden = true;
    }
  } finally {
    await tracker.dispose();
  }
}
```

Step by step:

- **`processing: 'auto'`** runs a short speed check and picks live or deferred processing. A recording does not need gaze during the trial, so a slow computer can finish processing afterwards. Only use `'auto'` or `'deferred'` if your consent covers small eye images being held in memory for a few seconds. Leave it out for live only. See [live or deferred](../concepts.md#live-or-deferred-processing).
- **`calibrate()` and `validate()`** work as in the quickstart. Return early (or offer a retry) when either fails.
- **`tracker.record(fit, options)`** starts recording at once. Show the stimulus first: with `element`, BullsEye measures the element's box at the start of the trial, and positions are given relative to its top-left corner. Without `element`, positions are relative to the window.
- **`trial.finish()`** ends the trial and resolves with the data. It does not wait for or extend your stimulus; call it when the stimulus ends. In deferred mode it waits for the device to finish processing.
- **`trial.abort()`** in `finally` cleans up if anything threw before `finish()`. After `finish()` it does nothing.
- You do not need `start()` or `onGaze()` to record. Those are for live gaze.

### What `finish()` gives you

| Field | Meaning |
| --- | --- |
| `status` | `'complete'`, or `'interrupted'` if Stop was pressed, the window was resized or frames were dropped. Treat an interrupted trial as incomplete data. |
| `samples` | The gaze samples: `{ x, y, t }`. `x` and `y` are CSS pixels (relative to `element` if you passed one); `t` is milliseconds from the start of the trial, by camera capture time. |
| `lost` | Frames with no gaze estimate (blinks, no face, poor quality): `{ t, reason }`. |
| `skipped` | Frames the computer missed or was too busy to process. |
| `processing` | `'live'` or `'deferred'`. |
| `durationMs` | How long the trial ran. |
| `catchUpMs` | How long `finish()` waited for processing after the trial ended. |
| `delaysMs` | For each sample, the processing delay in milliseconds. |

Positions are not clipped, so a glance outside the picture gives coordinates outside its box. To scale positions to the picture's own size (for example, a 1920-pixel-wide image shown smaller), pass `targetWidth: 1920` as well as `element`.

### Several trials

Calibrate once, then record one trial after another with the same fit: call `record()` again after the previous `finish()` resolves. One trial at a time. If the window is resized, the fit is cleared and `record()` throws; calibrate again. A typed version of the single-trial flow is in [`recipes/study.ts`](../recipes/study.ts).

## Route 2: jsPsych 8

The `@bigspinai/bullseye/jspsych` entry gives you a **kit** with three parts:

- `kit.setup`: a trial plugin that starts the camera, calibrates, checks accuracy and offers **Try again**.
- `kit.extension`: a jsPsych extension that records gaze on the trials you attach it to.
- `kit.dispose()`: turns the camera off at the end.

```js
import { initJsPsych } from 'jspsych';
import imageKeyboardResponse from '@jspsych/plugin-image-keyboard-response';
import { createJsPsych } from '@bigspinai/bullseye/jspsych';

// PLACEHOLDER limit: choose yours for your task before collecting data.
const maxErrorPx = 200;
const stopController = new AbortController(); // wire to an always-visible Stop button

const kit = createJsPsych({
  camera: { signal: stopController.signal },
  calibration: { preset: 'standard' },
  accept: check => check.accuracy.status === 'measured' && check.accuracy.cssPx.p90 <= maxErrorPx,
  attempts: 3,
});
const jsPsych = initJsPsych({ extensions: [{ type: kit.extension }] });

try {
  await jsPsych.run([
    consentTrial, // your consent trial: only continue on consent
    { type: kit.setup },
    {
      type: imageKeyboardResponse,
      stimulus: 'picture.jpg',
      trial_duration: 5000,
      extensions: [{ type: kit.extension, params: { targets: ['#jspsych-image-keyboard-response-stimulus'] } }],
    },
  ]);
} finally {
  await kit.dispose();
}
```

The imports assume a bundler (a build tool such as Vite that packages imports for the browser). Without a build step, load jsPsych and its plugins from a CDN, and BullsEye through an import map (see the [quickstart](../quickstart.md#5-what-each-line-does)), as the [template example](#a-runnable-jspsych-example) does.

- **`camera`** takes the same options as `openTracker` (except `accept`). Add `processing: 'auto'` here for the [device check and deferred mode](../adaptive.md).
- **`calibration.preset`** is `'quick'`, `'standard'` or `'thorough'`.
- **`accept`** is required: the kit will not run without an explicit rule.
- **`attempts`** is how many calibrate-and-check rounds a person gets (default 3).
- **`targets`** on a trial lists CSS selectors for the areas you want to analyse (areas of interest). The kit saves each one's position on screen with the trial.

### The setup trial and Try again

The setup trial shows a **Stop camera** button, waits up to 15 seconds for a face, calibrates, then runs the accuracy check. If a round fails (no face, failed calibration, an interrupted check or a check your rule rejects), it shows short tips (more light, an arm's length away, no glare, head still) and a **Try again** button. After the last failed attempt, or if the person presses Stop or denies the camera, it ends the experiment with a message rather than recording empty trials. Style the tips with the `.bullseye-retry`, `.bullseye-retry-button` and `.bullseye-stop` classes.

### What gets saved

The **setup row** records how setup went:

| Column | Meaning |
| --- | --- |
| `bullseye_setup` | `'accepted'`, or `'failed'`, `'cancelled'` or `'permission-denied'`. |
| `bullseye_validation_px` | The accepted check's `median` and `p90` error in CSS pixels. |
| `bullseye_attempts` | How many rounds were used. |
| `bullseye_attempt_outcomes` | Why each round ended, for example `['validation-rejected', 'accepted']`. |

Each **recorded trial** gets:

| Column | Meaning |
| --- | --- |
| `bullseye_data` | The samples: `{ x, y, t }`, in window CSS pixels, `t` in milliseconds from trial load. |
| `bullseye_targets` | For each selector in `targets`, its box on screen: `left`, `top`, `width`, `height` and more. |
| `bullseye` | Diagnostics: `status`, `missing`, `skipped`, `processing`, timing. Check `status` before analysing a row. |

Because `bullseye_data` and `bullseye_targets` use the same window coordinates, a sample is on a target when `left <= x <= right` and `top <= y <= bottom`.

Coming from Saccade.js? Set `columns: 'saccade'` to get `saccade_data` and `saccade_targets` instead. See [From Saccade.js 1.0](../integrations.md#from-saccadejs-10).

### A runnable jsPsych example

The [template example](https://github.com/bigspinai/bullseye/tree/main/examples/_template) is a complete jsPsych study: consent, setup with Try again, one recorded picture, and a results page with a CSV download. It is the best starting point for a new study. [The examples README](https://github.com/bigspinai/bullseye/blob/main/examples/README.md) explains how to run it, change its `SETTINGS` and put it on your own site.

## Before you collect data

- Your `accept` limit is chosen from what the task needs and a pilot, and written down before data collection.
- Consent comes before the camera, and Stop is always visible.
- You have tried the whole study on the computers and in the rooms you will use, with glasses and in dimmer light.
- Your analysis drops or flags rows whose `status` is `'interrupted'`.
- You know where the data goes. BullsEye saves and uploads nothing; your code does.

## Reference

- [jsPsych and plain browser recording](../integrations.md): every option, the Try again rules, filters and local profiles.
- [Device check, buffering and fallbacks](../adaptive.md).
- [Calibration and validation](../personal.md).
- Recipes: [study](../recipes/study.ts), [jsPsych](../recipes/jspsych.ts), [adaptive](../recipes/adaptive.ts).
