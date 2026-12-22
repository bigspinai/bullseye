# Field check and calibration guide

**Experimental, opt-in.** In [Lab](live.md) choose **Start camera → Calibrate**. Leave **Field check** off for the usual six dots, or turn it on for about 45 extra seconds. Both paths include the **Signal** and **Time** views. No device permission is requested until you start. Try it in even light before comparing other conditions. Keep the screen still; on a foldable, stay on one display for a whole run.

## What to look at first

- **Signal:** how often did the tracker return a usable position? The live strip shows the last five seconds in 250 ms bins. A colored gap means at least one processed reading was missing. A blank bin means there was no delivery. The counts concern processed frames, not all camera exposures. Busy skips and browser presentation gaps are separate in Session details.
- **Accuracy:** how far did the estimated locations miss the targets? Check coverage before reading the median. Compare the final fit with both the population prediction and always guessing the center. A lower median can coexist with little useful eye movement.
- **Time:** did the more complex fit beat a simple offset? The offset just moves the whole map. Compare the same six targets at the same budget. A smaller number of dots is not necessarily a shorter setup.
- **Field check:** how did the results change under different posture instructions and when you returned from a task? A prompt is not proof of movement. Check the estimated roll and lateral changes. The values come from the face model, not from an independent instrument.

## How the check works

The live SDK has two independent switches. `calibrate({ benchmark: true })` asks the worker to compute diagnostic time budgets. `validate(fit, { protocol: 'field' })` runs the longer check. By default the SDK does neither; Lab requests time budgets for both modes. See the [typed example](recipes/field.ts).

The model and the last personal revision are fixed before the first target. The field schedule reuses the six **held-out** locations across four blocks, never for training. First sit normally, then tilt slightly, then lean to one side, then return to the initial posture for a two-round ticket-matching task and a final check. Follow the movement prompts only if comfortable. The tilt and lean blocks have different orders, but cover exactly the same sites. The last block uses the original order. Each target has 450 ms to settle, then at least 850 ms of observation. The two matches last five seconds each whether answered or not. The response and correctness do not go to the tracker.

The **first six** determine the main comparisons in either mode. `report.elapsedMs` and exported `checkMs` cover the whole validation, including prompts, the short task and the final frame drain. `report.field.blocks` holds the four separate ledgers in field mode; each block's clock starts at its first dot and includes time spent on a partially shown dot, but not instruction screens. Each retains all six scheduled outcomes. Interrupted runs preserve partial and never-presented dots. The estimate of recheck shift is the median distance between the two estimates for each matched location. Error change in the export is the median of the paired error differences, not the difference between two medians. Compare only locations measured twice. No pairs means unknown, not zero. This short fixed-order test confounds time, task, posture and noise. It cannot isolate a cause or establish long-term drift.

### Timing and missing data

The quality measurements use only completed scoring windows. Loss is the fraction of processed readings marked missing, including blink, no face, weak signal, changed geometry and stale delivery. A window with no frames still counts as a missing target. When there are no processed frames, loss is unknown. Jitter is the root mean square displacement in CSS pixels between consecutive usable readings on the same dot. Never join across a missing frame, a target change or a gap above 500 ms. Report the pair count and median interval alongside jitter; different sampling rates are not interchangeable. Delay is measured from the best browser timestamp available to delivery. Capture, presentation and callback counts are recorded. These are **not** sensor-to-photon measurements.

For valid eye crops the worker sparsely samples raw brightness **before** contrast normalization. The numeric summaries are the median fractions near white (luma ≥250/255) and black (≤5/255). At least three recent readings and a median above 10% bright or 25% dark trigger a setup suggestion. These unvalidated heuristics include nearby skin and background. They cannot diagnose glare, distinguish sunlight from a white surface or evaluate light when no eyes were located. They never reject, weight, correct or train on a frame. The preview shows suggestions, never during the scored dots. No crop is exported.

### What an extra second buys

The baseline at 0 seconds is the population projection. The worker evaluates 3, 5, 10, 15, 30, 60 and 120 seconds **only when reached**, plus the complete admitted training set. A target must have ended and its label must have been submitted. At least two frames must have been captured **and delivered** by the deadline. Later frames from the same target are excluded without throwing away earlier ones. The final fit may include a late frame drained after the game. No extrapolation when the game ended early. Fewer than five locations are diagnostic only.

At each budget the same observations train (a) the personal geometry model and (b) a constant correction: median residual within each target, then median across targets, separately on each axis. Predictions use the same paired check frames across budgets, methods and the starting model. The report includes the paired denominator. A failed model has no score. Fitting costs are measured separately from data collection. These are retrospective fixed-prefix fits, **not** a timed intervention on a person. The diagnostic models cannot be activated. The live fit always uses all eligible training data; the check does not pick a winner. No images, gaze trace, replay handle or learned coefficients are saved in the report.

## A pilot with two tasks

Write down the required screen regions, acceptable error, setup time and fraction of starts that must be usable **before** collecting reports. Example only: for a 1,400 × 1,000 CSS-pixel viewport, two large pictures with 400 px between their centers suggest a 200 px error radius. For two nearby controls 60 px apart, that radius is 30 px. This is a geometric screening rule, not proof someone read a word or chose the correct picture.

The [local pilot tool](../tools/pilot.mjs) uses those two illustrative radii (20% and 3% of the shorter viewport axis). It requires all six measured dots, median error better than the center guess, and the 90th percentile within the radius. At six dots this is the largest error. Require `readyMs` within the chosen budget: game start to fit activation including the final drain and computation, **excluding** permission, model loading, game selection and the exam. These costs are separate from the collection-only time plot.

```sh
# One prespecified arm; 8 starts and a 15 s game-to-fit limit in this example.
node tools/pilot.mjs 8 15000 reports/arm-a/*.json
```

Use one v2 export per planned start, not a selection of successful retries. Count permission refusals, unsupported devices and people without an export in the first argument. Keep the enrollment ledger separately: this tool cannot identify people, deduplicate a person's different attempts or discover missing starts. Do not enter recordings or participant reports in Git. Use separate invocations for different arms. The tool rejects mixed handheld and desktop modes even with the same accelerator. It cannot distinguish hardware models within one mode; separate those yourself when the study requires it.

In the repository's synthetic test, eight starts include two with no report, a failed calibration, an interruption and four completed runs. One was too slow. **Two of eight** meet the wide criterion and **one of eight** meets the fine criterion. Another fixture has zero usable starts. These are software examples, not human yields. If neither setup meets your requirements, say so. Select a candidate in a pilot, then lock the entire protocol and confirm it on new people and targets.

## Verification and limits

`pnpm test` exercises deadline leakage, light summaries, jitter gaps, timing, missing pairs, interrupted ledgers and all-start denominators. `pnpm run test:live` with the [controlled inputs](live.md#evidence) exercises both modes on controlled input, including intentional face loss during the tilt block, both ticket outcomes, export after cancellation and the same-camera handover. Phone-sized Chromium emulation also exercised the private HTTPS flow. No new human or hardware accuracy result follows from these tests. The historical calibration curve with disputed physical units is excluded from all decisions.
