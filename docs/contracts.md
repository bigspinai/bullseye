# Supported contracts

The package has one tracker API. The [compiled examples](recipes/) describe what runs. The earlier proposed `Bullseye.create()` and `simulate()` factories were never implementations. [Provider and replay invariants](../spec/README.md) are tested outside the distribution and are not features available to a study.

| Import | Use |
| --- | --- |
| `@bigspinai/bullseye` | `openTracker`, `openPreview`, stationary target helpers, diagnostics and public types |
| `@bigspinai/bullseye/benchmark` | [Diagnostic calibration subsets](benchmark.md) on host-supplied snapshots; no live fit, provider injection or stored replay |
| `@bigspinai/bullseye/jspsych` | `createJsPsych` for setup and measurement, `trialExtension` for a preconfigured recorder |
| `@bigspinai/bullseye/saccade` | `saccadeSource` to borrow an already running, calibrated upstream live tracker |
| `@bigspinai/bullseye/filters` | `causalFilter` for live readings and `smoothRecording` for offline analysis |
| `@bigspinai/bullseye/dropin` | Helpers for the [frozen study scripts](../integrations/dropin/README.md); new integrations use `openTracker` |

## Lifecycle

1. Obtain consent and provide a lifetime `AbortSignal`. A borrowed video stream stays with the host. A denied request is not permission to simulate. Imports and CLI diagnostics never ask for a camera.
2. Open a tracker with the intended [device policy](adaptive.md) and optional synchronous `accept` rule. The SDK defaults to live; Lab explicitly asks for Auto. For a task that responds to gaze, require live.
3. `calibrate()` yields a candidate on success. `restoreProfile()` also creates an unaccepted revision. `validate(fit)` clears any previous decision, measures the frozen revision on the scheduled dots, and returns `accepted`. The host can veto a complete check; it cannot make missing data pass. No accepted fit survives a relevant geometry change, interruption during revalidation, reset or replacement.
4. `tracker.record(fit, options)` starts one trial in either mode. `finish()` seals the interval at the call, waits for earlier captures and returns the same promise on repeat calls. `abort()` marks the trial interrupted. Do not start a second trial until the first is closed. Live `start(fit)` is optional and only enables `onGaze`.
5. `stop()` pauses live subscription and interrupts any recording. `reset()` also forgets the fit. `dispose()` is terminal. Wire the visible camera-off control to `dispose()` or the lifetime signal. Dispose in a `finally` block.

## Readings and time

`onSignal` reports readiness or loss without positions. Live `onFrame` distinguishes population estimates, missing readings and accepted personal estimates. `onGaze` is restricted to matching live fit revisions after `start`. Deferred coordinates are returned by a finished recording only. A completed trial is not necessarily usable; inspect coverage, missing reasons and timing.

Timestamps use one monotonic page clock. Public positions are viewport CSS pixels. Capture first, then match timestamps to half-open intervals, without relabelling a late frame. No clipping or imputation. Track planned exclusions, busy skips, gaps and recorded losses separately. Read the [measurement guide](field.md) before turning pixel errors into study decisions.

## Calibration games

A stationary game receives readiness, not coordinates. A displayed target or a correct response is evidence of intent, not proof of fixation. Never use predicted gaze as a training label. `completed` means the game ended; only `validate(...).accepted` authorizes personal use. See [calibration](personal.md) and the [renderer example](recipes/games.ts).
