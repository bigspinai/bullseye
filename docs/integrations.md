# Integrations

All examples use one clock (`performance.now()` in the page), viewport CSS pixels from the top left and an explicit owner for the camera. Start only after consent. Keep a Stop action visible and dispose in `finally`.

## jsPsych 8

The optional `/jspsych` entry is tested against jsPsych 8.4. The SDK does not install a second jsPsych or open a camera while registering an extension. Use a separate kit per experiment. The setup plugin combines camera startup, the existing dot or custom calibration and an independent check. Failed setup aborts the experiment rather than writing empty trials as successes. For runnable pages, see the [examples on GitHub](https://github.com/bigspinai/bullseye/tree/main/examples).

```ts
import { initJsPsych } from 'jspsych';
import { createJsPsych } from '@bigspinai/bullseye/jspsych';

const kit = createJsPsych({
  camera: { assets: '/bullseye/model/', signal: stopController.signal },
  calibration: { preset: 'standard' },
  accept: report => report.outcomes.every(o => o.status === 'measured') &&
    report.accuracy.status === 'measured' && report.accuracy.cssPx.p90 <= studyLimitPx,
  attempts: 3, // the default
});
const js = initJsPsych({ extensions: [{ type: kit.extension }] });
try {
  await js.run([
    consentTrial, // only continue on consent
    { type: kit.setup },
    { ...myTrial, extensions: [{ type: kit.extension, params: { targets: ['#photo'] } }] },
  ]);
} finally { await kit.dispose(); }
```

The host supplies the trials, `stopController` and an appropriate `studyLimitPx`.

### Try again

Setup makes up to `attempts` rounds (a whole number, default 3) on the same camera. A round fails when no face appears within 15 seconds, calibration fails, runs out of time or is cancelled with its own Cancel button, the check is interrupted (for example by resizing the window) or the check is not accepted. Any other error ends setup. Between rounds the trial shows short tips (more light on the face, about an arm's length away, no glare on glasses, head still) and a focused **Try again** button that works with Enter or Space. A failed check is never pooled with a later one. Setup aborts the experiment, as before, when the last round fails, permission is denied, the camera closes or the person presses **Stop camera**, including on the tips screen. Running the setup trial a second time still throws.

The setup row keeps its existing fields and adds `bullseye_attempts` (rounds used) and `bullseye_attempt_outcomes`, for example `['validation-rejected', 'accepted']`. Each entry is `accepted`, `no-face`, `calibration-failed`, `validation-interrupted` (for example the window moved) or `validation-rejected`. A round ended by Stop or a closed camera is not recorded. An aborted row has the same two fields with `bullseye_setup` set to `failed`, `cancelled` or `permission-denied`. Style the tips with the `.bullseye-retry`, `.bullseye-retry-button` and `.bullseye-stop` classes; the button also has jsPsych's `jspsych-btn`.

### Recorded trials

Attach the extension only to the trials to record. Each row contains `bullseye_data` (`x`, `y`, `t`), `bullseye_targets` and `bullseye` diagnostics. `t` is the capture time relative to trial load, not prediction arrival. The first nonempty rectangle of each selector wins. A missing selector has no rectangle. The live recorder drains pending pre-end captures for at most 500 ms; set `drainMs: 0` for immediate teardown at the cost of possible missing tail samples. For non-interactive measurement with consent, add `processing: 'auto'` inside `camera` to enable the [device check and bounded deferred mode](adaptive.md). Deferred trials wait for admitted work after the stimulus; a drain timeout is an interruption. Never run a gaze-contingent task with delayed positions.

## From Saccade.js 1.0

**Keep the measurement trial and its `targets` selectors.** Replace the old initialization, preview/calibration/validation plugins and teardown with the kit above. Choose `columns: 'saccade'` for `saccade_data`, `saccade_targets`, `saccade_mode`, `saccade_model` and `saccade_timing`. This is not an import-only replacement for Saccade's setup plugins. Old ridge fits and embeddings cannot be reused as BullsEye fits.

To use the same measurement extension with either already-calibrated tracker:

```ts
import { saccadeSource } from '@bigspinai/bullseye/saccade';
import { trialExtension } from '@bigspinai/bullseye/jspsych';

// Pick one after the host accepts the fit. Do not open two cameras.
const source = baseline ? saccadeSource(existingSaccadeTracker)
                        : { record: (options?: import('@bigspinai/bullseye').TrialOptions) => tracker.record(acceptedFit, options) };
const Eye = trialExtension(() => source, { columns: 'saccade' });
// Register { type: Eye } in initJsPsych and in the unchanged measurement trial.
```

- The adapter **borrows** a running `@saccadejs/core` live tracker. BullsEye needs a successful `validate` result first; it does not need `start()` for recording. The caller owns both calibration and disposal. No pointer or simulated fallback. No embedding, crop or source URL is copied to trials.
- Saccade's viewport fractions become pixels. `meanCapture ?? capture` is used, with integer milliseconds and rounded coordinates by default (`round_predictions: false` keeps subpixels). BullsEye uses its own camera timing. No fabricated offset correction, FPS or timing source. A native presentation clock that Saccade cannot express is reported as `null` there and named in `bullseye.clock`.
- Samples before load or at/after finish are excluded. Missing readings and known skips are distinct. Viewport, mode, smoothing or kernel replacement invalidates a borrowed Saccade source. Stopping or resetting BullsEye interrupts its active trial. `dropped_frames` counts observed busy skips, presentation gaps and explicitly dropped readings; it never includes `bullseye.capture.sampledOut`, blinks or no-face rows. Inspect `bullseye.status`; an interrupted row is not a completed observation.
- BullsEye has its own deferred recorder, not a Saccade.js embedding adapter. Saccade-specific deferred embedding, catch-up plugins, prediction overlays, saved crops and timing loopback remain upstream features. Keep the original pipeline for studies that need those. See [verification](release.md).

For a shared-input accuracy comparison use [matched camera snapshots](benchmark.md), not two live trackers on the same stream. Independent live loops can skip different frames.

## Plain browser recording

[`tracker.record(fit, options)`](recipes/study.ts) uses the same trial ledger as the extension. No calls to `start()` or `onGaze()` are necessary. With `element`, the bounding box is frozen at trial start. Supply `targetWidth` to scale both axes into a fixed stimulus. This is not scroll tracking. Fit replacement, stopping, or an abort marks the result interrupted. Results never clip off-screen coordinates.

## Temporal filters

`@bigspinai/bullseye/filters` exposes the original `causalFilter(fit)` for ordered raw live frames and `smoothRecording(fit, frames)` for the original one-second hindsight smoother. Feed missing frames as well; they break the segment. A new fit needs a new filter. Both preserve the raw input, use the captured full-display geometry and never fill a missing position. The causal filter returns a separate sample with `fixationProbability`; hindsight rows are labelled `processing: 'deferred', filter: 'hindsight'` and cannot drive live play. Neither modifies the validation scores or the default raw stream.

## Opt-in local profiles

Use `openTracker({ profiles: 'local-opt-in' })` only with explicit permission. `exportProfile(fit)` returns a JSON-compatible, sensitive model fit. Export requires an accepted fit. `restoreProfile(profile, { sameCamera: true })` checks display geometry, the mathematical compatibility key and the provider. A successful restore creates a **new**, unaccepted revision. Always call `validate` again. The current run records both the new recipe identity and `restoredFrom`, the profile's original producer. The SDK never writes to storage. If your host stores a profile, protect it, give the person a deletion control and remove it on withdrawal. `reset()` clears in-memory state, not the host's copy.

Profile v2 separates the implementation digest (`manifestSha256`) from a key covering model inputs, preprocessing, projection and parameter semantics (`calibrationSha256`). A code-only change can keep that key after numerical review. Old v1 files have no such key: only the two explicitly pinned Wave 6 recipes 3 and 4 may be rechecked on WASM. No automatic imports. Profiles are not signed: use only the owner's trusted local copy, never an uploaded file from another person. Old Wave 5 and arbitrary-LoRA profiles are not compatible. [Typed example](recipes/profiles.ts).
