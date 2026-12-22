# Calibration and validation

[Run Lab](live.md#run-locally) → **Start camera → Calibrate**. Five, nine and fifteen targets are effort choices, not promises of accuracy. Plain dots move on their own. Star Chart asks you to tap or press Space after the ring fills. Neither uses estimated gaze to award a hit. A button press is evidence of intended attention, not proof of fixation.

## A single acceptance rule

`calibrate()` produces a candidate, not permission to collect personal readings. Call `validate(fit)`. The returned `accepted` is true only after an uninterrupted check with all six measured targets **and** a positive decision from your optional `accept` function. A callback must return the boolean `true`, not a promise. It receives an isolated copy of the evidence and cannot edit the receipt. No incomplete check is offered to the callback. Without one, acceptance only establishes coverage.

Set your rule before `openTracker`, based on the task. For example, if a pilot establishes a maximum usable error of `limitPx`:

```ts
const tracker = await openTracker({
  signal,
  accept: check => check.accuracy.status === 'measured' &&
    check.accuracy.cssPx.p90 <= limitPx && check.centerErrorCssPx !== null &&
    check.accuracy.cssPx.median < check.centerErrorCssPx,
});
```

The same gate applies to fresh and restored fits, live and deferred recording, personal output and profile export. A new check clears the previous decision immediately. A failure cannot be combined with an earlier success. A change of display or video geometry invalidates the fit. Cancelled and interrupted checks preserve the original target schedule. `stop()` is not camera-off; dispose in a `finally` block. See the [live example](recipes/personal.ts) and [recording example](recipes/study.ts).

## Reading the report

The population estimate and personal fit see the **same frames** on six new targets. The baseline is always guessing the center. A model stuck near the center may look better than a large bias without following the eyes. Compare movement and signal coverage as well as error. A median jump is not directional accuracy.

The error for each target is the Euclidean distance in viewport CSS pixels between the target and the median x and median y of eligible frames. The median and nearest-rank 90th percentile use measured targets only. With six, the latter is the largest error. Off-screen positions are not clipped. No paired observations means unknown, not zero error. All validation positions are held out. The check never picks a different checkpoint or changes the active fit.

The checkpoints show what fitting on the first 1, 3, 5, 9 or 15 usable locations would have done, starting from the same prior. One and three locations are diagnostic only. At least five distinct locations spanning both axes with non-collinear support are required. The full fit stays active even if an earlier one scores better. Use new cohorts and targets to confirm a decision. [Field checks and timing](field.md).

## Timing and custom games

The target runner uses at least 1,250 ms per training target, skips the first 400 ms, and admits at most the last 1,500 ms before advancement. It requires at least two usable captures and recent delivery. A missing observation resets readiness. Each validation dot has 450 ms to settle and at least 850 ms of observation. These are scheduling choices, not measured physiological constants.

For a [stationary renderer](recipes/games.ts), declare `feedback: 'none'`. Use `playTargets` and a full-viewport mount if supplying your own Cancel button. The game gets signal readiness, never a predicted coordinate to reuse as an answer. Capture times, not delivery times, determine target membership. The fit bank stores numerical rays only. Deferred processing can temporarily hold eye strips in memory [under the stated limits](adaptive.md). Lab does not persist profiles.
