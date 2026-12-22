# Comparing trackers on the same camera frames

**One capture, several calibrations, one independent test.** The study takes a snapshot once and gives it to both trackers. Each uses its own detector, eye crop, model, frame weighting and calibration. The study, not either tracker, keeps the test answers and scores both predictions. Sharing a webcam stream alone would not guarantee the same images.

`@bigspinai/bullseye/benchmark` is for **on-device accuracy experiments**, not live tracking. No camera permission prompt, recording loop, gaze cursor, profile, upload or automatic study decision. Ordinary [tracking and validation](personal.md) are unchanged.

## What a curve means

For example, a study can compare the first five upright targets with five targets at the **same locations** where two were collected with a head tilt. It can also measure what happens when it adds the two tilted presentations instead. That separates the benefit of changing posture from the benefit of collecting more data. Reuse the exact same held-out snapshots for every fit. Record performance by evaluation posture, keeping sustained tilt separate from movement.

A point on the curve counts a **presentation**, not a video frame. Five presentations with six frames each are five targets, not thirty. Repeated locations count as distinct presentations but not as new screen locations. Keep all three counts. A fit with one or three targets is diagnostic, not a usable live calibration.

## Browser API

Open after consent, fullscreen entry and camera setup. Provide an AbortSignal wired to a visible stop control. The host owns the camera and snapshots. `capture` below represents the host's existing, time-stamped capture and game logic. It supplies one chronological pass, calibration first, then test. It does not need a BullsEye-specific game.

```ts
import { openBenchmark } from '@bigspinai/bullseye/benchmark';

const bench = await openBenchmark({
  assets: '/bullseye/model/', source: 'camera', replay: 'session-memory', signal,
});
try {
  const targets = [];
  for await (const burst of capture.calibration()) {
    const frames = [];
    for (const snapshot of burst.snapshots) {
      const frame = await bench.observe({ ...snapshot, purpose: 'calibration' });
      frames.push(frame);
    }
    // Only use complete, independently confirmed bursts usable by BOTH methods.
    // This example stops on failure, rather than silently dropping a frame.
    if (!burst.confirmed || frames.some(f => f.state === 'missing')) {
      throw new Error('Incomplete calibration burst');
    }
    targets.push(bench.target({ id: burst.id, point: burst.point, frames }));
  }
  if (targets.length < 20) throw new Error('Did not reach 20 presentations');
  const five = await bench.fit(targets.slice(0, 5));
  const twenty = await bench.fit(targets.slice(0, 20));
  const exam = [];
  for await (const snapshot of capture.exam()) {
    exam.push(await bench.observe({ ...snapshot, purpose: 'held-out' }));
  }
  const afterFive = await bench.predict(exam, five);
  const afterTwenty = await bench.predict(exam, twenty);
  // Join to the independent answers by frameId. Count missing predictions too.
} finally {
  await bench.dispose();
}
```

- A snapshot has just `{ image, frameId, capturedAtMs }`. Use an unmirrored, unscaled `ImageBitmap` or 8-bit `ImageData` from the original camera. Pass the **same frozen pixels** to the other method before releasing them. BullsEye clones the snapshot into a worker without transferring ownership. The host must close its bitmaps, clear its own buffers and stop its own camera, including on error. Do not retain full video to make a curve.
- IDs are nonnegative safe integers. Both IDs and capture times must strictly increase. Use one monotonic clock in milliseconds, not the time inference finishes. For a generated stream declare `source: 'simulator'`. The library cannot detect a host that assigns new IDs to duplicated images or misstates the source.
- `observe` returns a session-bound frame with ID, time, purpose, pose when available, and `usable` or `missing` with a reason. No gaze answer. It runs the real detector and network **once per input**, in capture order. Retain only the handles needed for the comparison. A missing test frame is still a test frame.
- `target` binds a unique, nonempty presentation ID, a fixed `{ xNorm, yNorm }` in viewport fractions from 0 to 1, and at least two usable ordered calibration frames. Bursts cannot overlap. Use independent game evidence to assign frames to targets. A keypress alone is not proof of fixation; a model's own predicted position must never decide admission.
- `fit` accepts any nonempty subset of the original target handles. Each fit starts from the packaged Wave 6 prior, never a previous fit. The receipt includes `targetIds`, `distinctLocations`, `frameIds`, `coversScreen` and `fitDurationMs` (solver only). `coversScreen` checks spatial coverage, **not accuracy**. The receipt cannot be used with `start`, `record` or profile export.
- `predict` accepts a nonempty array of distinct held-out frame handles and a fit from this session. The first call permanently locks capture and fitting. Retain a separate answer key; **no test coordinates are inputs**. Each row preserves order, frame ID, capture time, source and fit ID. `measured` means raw, unclipped viewport CSS pixels. `missing` has a reason and no coordinates. Never substitute the screen center.

## Optional settings

- **Calibrator.** `bench.fit(targets, { calibrator })` compares calibration methods on the same frames. These are diagnostic; live tracking always uses the default.

  | `calibrator` | Method |
  |---|---|
  | `'hierbayes'` (default) | The calibration live tracking uses |
  | `'zero-cal'` | The packaged prior alone. Pass an empty target list |
  | `'cubic13'` | The same 13-parameter optics, weakly regularized, without the prior |
  | `'hierbayes-ridge'` | The default plus a residual ridge correction, kept only if cross-validation improves by at least 5% |
  | `'hierbayes-ridge-ungated'` | The same correction, always applied |

  The ridge methods need at least 30 targets. With fewer, the fit is the same as the default and has no `ridge` field. Otherwise it reports `ridge: { gateFired, alpha, baseErrMm, cvErrMm }`. Where the method supports it, measured predictions include `r90CssPx`, the model's own 90% radius. It is not a measured error.
- **Offline replay.** `openBenchmark({ allowBackground: true })` keeps the session open when the tab is hidden or the window is resized, for frames that were already captured. To reopen one later, pass the saved `bench.viewport` as `viewport` as well, without `display`.

## Pairing with Saccade.js 1.0

The [typed comparison example](recipes/benchmark.ts) fits a fresh native Saccade.js calibration on exactly each subset, checks the frame list and unique-location count, and returns aligned raw predictions in the same units. It requires the upstream `SaccadeTracker` and `predict` function; neither library is reimplemented. Use a dedicated calibration instance without starting a second camera loop. The [live Saccade.js adapter](integrations.md) is not a frame synchronizer.

Use the upstream `Landmarker`, `extractEyeCrop` and `OrtEmbeddingModel` on the shared snapshot. Map each actual BullsEye frame handle to the corresponding native `{ embedding, weight }` or explicit `null` for a missed frame. Run `compareSubsets(bench, tracker, predict, samples, subsets, exam)` **instead of** calling `fit` and `predict` manually above. Clear the map, dispose the peer and release host-owned inputs in `finally`. The real-browser check runs this example against the pinned upstream package. Record both model identities, SDK versions, frame counts and missing rates. Compute paired errors only where both produced a value; separately report each method's coverage and all failed attempts.

## Boundaries

- Requires a secure visible browser tab with a module worker, OffscreenCanvas and WebGL 2. Uses single-thread WASM in the worker so the other library can own its own runtime. No silent execution fallback. See [model hosting](assets.md). Supply measured `display` dimensions if known; otherwise the usual estimated display applies.
- Await each operation before the next. The SDK does not queue camera images. Use a bounded capture buffer if inference is slower than the desired cadence. Track dropped frames explicitly and never replace a missed snapshot with a later one carrying the earlier timestamp. This is not a live speed comparison.
- One session supports up to 8,192 observations including misses, and 512 fits. Worker memory holds derived eye directions, geometry and fits, not a replayable recording. Closing, aborting, hiding the tab or changing camera dimensions or display geometry ends the session. Handles are identity-checked; copies, old handles, training frames in a test, and test frames in a fit are refused. Disposal cannot erase data separately copied by the host.
- The curve is retrospective: every fit sees the same test later in one session. Smaller fits do not recreate a shorter participant experience. Detector history is chronological, including unselected frames. Predeclare subsets and scoring, keep test locations separate, and use a new sample to confirm a choice. Software checks on a public photograph are not measurements of human accuracy.
