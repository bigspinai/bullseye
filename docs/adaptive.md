# Adaptive and deferred eye tracking

**If the task reacts to a person's gaze, use live mode.** Delayed samples describe the past. They are useful for measuring an independent stimulus, not for steering a game. The model, eye resolution, capture geometry and six-dot check are the same in both modes. No device decision is an accuracy guarantee.

## Try it in Lab

Run `corepack pnpm lab` ([setup](assets.md)). Lab defaults to **Auto**. After **Start camera**, face the camera in good light. Lab measures this session's predictions before showing its decision. **Live** keeps the gaze map, overlay and direction check. **Deferred** shows eye visibility only. Calibrate, complete all six independent targets, return to Lab and choose **Collect 5 seconds** to see a map of *past* positions. The demo does not save this trace. Stop the camera to change modes. The SDK never requests permission on import.

## Host API

- `openPreview()` is live only. `openTracker()` still defaults to live to avoid changing existing study protocols or silently enabling buffering. Explicitly choose `processing: 'auto'` or `'deferred'` **after consent**. [Complete typed example](recipes/adaptive.ts).
- `tracker.mode` is fixed for the session. `tracker.device` contains the decision and measurements for Auto, otherwise `null`. The host can inspect them before calibration and stop rather than accept the decision. Session `stats()` reports the requested mode, selected mode, thread count, worker/page execution, fallback reason, frame source, queue depth, peak, dropped captures, rate exclusions and timing fallbacks. The check and mode follow the calibration report.
- `tracker.onSignal` reports face/eye readiness or a missing reason, never coordinates. A good signal does not prove a fixation. `onFrame`, `onGaze` and `start` are for live output only. On a deferred session `start` rejects and no predictions reach either subscription. Never use a prior preview or substitute a mouse position when a reading is missing.
- Always run `calibrate()` and `validate(fit)`, inspect coverage and apply a predeclared accuracy rule. In both modes a complete, uninterrupted six-target check and your optional rule must pass. Pass `accept` to `openTracker` and inspect `check.accepted`. `start()` is only for an optional live subscription, never required to record. In either mode use `const trial = tracker.record(fit, { signal })`, present the task and `await trial.finish()` at its end. `finish()` seals the capture interval immediately and is idempotent. Do not launch another activity until it resolves. Use `trial.abort()` to interrupt. `tracker.stop()` is not camera-off; abort the lifetime signal or `await tracker.dispose()` in `finally`.
- Trial times `t` are milliseconds from trial start, based on the best available camera clock, **not** the time the prediction arrived. Positions are unclipped viewport CSS pixels unless an element transform was requested. `processing` labels the result. `delaysMs` parallels the samples in both modes; `catchUpMs` is outside `durationMs`. Missing readings, skipped presentation counters, and rate and busy exclusions are not interchangeable. A `complete` row still needs coverage checks. `interrupted` is not a successful measurement. On withdrawal discard the result according to the study's policy.
- In jsPsych 8, set `camera: { processing: 'auto', signal }` in `createJsPsych`, after the consent trial. The setup row includes `bullseye_mode`, `bullseye_execution` and `bullseye_device`. The extension waits at the trial boundary; results describe the original task duration. With `columns: 'saccade'`, `saccade_mode` is set truthfully. This is BullsEye's own deferred pipeline, not support for importing Saccade.js crops, deferred embeddings, fits or timing-loopback plugins.

## Decision rule and limits

Auto uses the selected provider and **real camera frames**, not user-agent strings, nominal CPU speed, empty images, synthetic positions or scores on validation targets. The first full prediction warms the path. The check then waits for at least six more predictions and at least 1.2 seconds. It counts missed signal, measures callback throughput, usable predictions per second, median and nearest-rank p90 delay, and counts predictions over 500 ms. No-face shortcuts do not count toward the six. No probe coordinate goes into calibration, validation or recording. After 20 seconds without enough evidence the tracker closes, rather than guessing. A geometry change invalidates the check. `onStage('measuring')` is emitted during this interval.

`devicePolicy` defaults and accepted ranges:

| Option | Default | Range | Meaning |
| --- | ---: | ---: | --- |
| `minLiveHz` | 4 | 1–120 | Minimum usable live predictions per second |
| `maxLiveDelayMs` | 250 | 1–500 | Maximum p90 prediction delay for live selection |
| `deferredHz` | 4 | 3–120 | Target admission cadence for deferred captures, not a promised rate |
| `maxPending` | 256 | 1–512 integer | Outstanding inputs including work in flight |
| `maxDrainMs` | 120000 | 1–180000 | Catch-up budget per phase in ms; a trial may request a shorter `drainMs` |

Both live conditions must pass. Changing the policy does not change the hard 500 ms live freshness limit. These are engineering defaults, not empirically validated thresholds. For a study that needs 10 samples/s, set its intended cadence and test the resulting backlog, not just `minLiveHz`. The probe does not select a different network or guess GPU compatibility; explicitly requested WebGPU or thread settings are not silently weakened. Changing the task, thermal load or display may invalidate earlier speed observations. There is no mid-study mode switch.

## Privacy, overload and time

The worker path detects and prepares frames in order while a separate network worker processes a bounded FIFO. Only normalized 36 × 144 grayscale strips and associated numerical cues are queued. Full video frames are released after preparation. At the default bound, the pixel payload is at most about 1.27 MiB plus numerical state, metadata and runtime memory. It is **sensitive data**, local to this session. There is no disk spill, upload, profile persistence or telemetry. Processed and cancelled jobs release their inputs. One already executing computation may finish internally after cancellation; its result cannot enter another activity. Buffer wiping is best effort, not a guarantee about copies made by the JS engine, camera driver or GPU.

The queue only runs for calibration, validation and explicitly recorded tasks. Deferred calibration games use current visibility signals, never the delayed guesses. Training groups and validation windows are joined by capture time. Late evidence cannot enter earlier time-budget comparisons. The model is fitted only after the training queue drains; validation answers remain on the host. A full queue rejects **new** captures and counts them as dropped. Overflow or drain timeout fails calibration, interrupts validation or marks the recording interrupted. A reset, replaced scope, camera loss, page hide, relevant display change or cancellation invalidates outstanding work. Never pool targets across interrupted checks.

## Browser paths

Native video callbacks are preferred. A small, transparent, rendered video keeps delivery alive. If callbacks are absent, throw, or stall for 300 ms, polling uses the playback counter or advancing media time and labels timestamps `callback`. Native callbacks resume when available. Fallback time is observation time, **not sensor capture time**. If bitmap capture is absent or fails, subsequent frames use the canvas path. A failed capture is not relabelled with a later snapshot.

A worker is preferred. If workers are absent, cannot start, or lack the necessary canvas, the SDK can run serially on the page. In this case deferred neural work waits until the timed activity finishes. A long call may briefly block input, including cancellation; the page yields between jobs. Only one page-mode session may own MediaPipe and the numerical scratch area at a time. At 4 Hz, 256 slots cover about 64 seconds without concurrent processing. Split long studies into shorter blocks. A policy allowing same-origin workers but not ONNX blob workers uses one CPU thread when no count was pinned. `execution: 'worker'` forbids the page fallback, `'main'` requests it, and `'auto'` is the default. Fallback never bypasses permissions, the origin allowlist or byte verification. A secure visible page, a video source, WebGL 2, compatible WebAssembly and permission to execute the verified runtime scripts are still required. See [hosting](assets.md).

## Verification

Use the local variables in [release.md](release.md) and run `corepack pnpm run test:adaptive`, `test:live`, `test:integrations` and `test:inference`. The controlled browser cases run the pinned model on a public still in a synthetic camera stream. They exercise restricted workers, native callback loss and recovery, missing bitmap capture, automatic choices, cancellation, a deliberately slow compute channel, calibration, held-out checks and the Lab's short trial. The numerical and protocol tests do not establish human accuracy or universal browser support.

**Controlled check, 2026-12-15, Linux Chromium 156.** In a test that delayed each model reply by 550 ms, all six timed predictions exceeded 500 ms. Auto selected Deferred. All six validation targets were measured. A 2.20 s trial returned nine samples after 3.46 s of catch-up. No coordinates reached the live listeners. This is a deliberately imposed delay, not a speed benchmark. The restricted-page trial also completed with `worker-src 'none'`, no native video callbacks, no `createImageBitmap` and no `OffscreenCanvas`. The separate same-frame check compares the two execution paths on ten presentations, including a blank, before testing camera and application behavior.
