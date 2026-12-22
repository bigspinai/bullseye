# Architecture

`src/index.ts` is the SDK entry. `openTracker` owns one camera lease, one timeline and at most one active fit. Lab and jsPsych use that same implementation. `openPreview` shares acquisition and can never emit a personal position.

```text
host consent → camera → capture clock → detector → normalized eye strip
                                                        │
                     live: one in flight ───────────────┤
                     deferred: bounded private queue ───┘
                                                        ↓
                      checked model → angles → screen projection
                                                        ↓
          calibration → independent six-dot check → acceptance rule
                                                        ↓
                             tracker.record() → trial ledger
                             tracker.start()  → optional live subscription
```

| Folder | Responsibility |
| --- | --- |
| `src/tracker/` | Opening, mode choice, transport, fit revisions, cancellation, reports and session orchestration. |
| `src/capture/` | Camera ownership, native callbacks, polling and recovery. No scoring or game rules. |
| `src/inference/` | Verified files, detector and ONNX initialization, forward-only Wave 6, per-network SIMD memory and optional parallel row workers. |
| `src/geometry/` | Camera coordinates, head pose, eye normalization, shared matrix solver, screen projection and captured viewport transforms. |
| `src/calibration/` | Stationary activities, captured target groups, fitting and opt-in local profile compatibility. |
| `src/validation/` | Held-out test, quality, fixed-time comparisons and field checks. The network never receives test coordinates. |
| `src/benchmark/` | [Opt-in diagnostic bank](benchmark.md). The host supplies snapshots; the same worker, detector, neural inference, `PersonalModel` fitting and projection are reused. Held-out observations never enter the training store. No activation path. |
| `src/recording/` | Bounded work and credits, the single clock/transform/loss ledger and sealed trial boundaries. |
| `src/filters/` | Optional causal and hindsight processing. Never feed hindsight estimates into the live channel. |
| `src/integrations/` | Optional jsPsych and Saccade.js adapters. No separate tracker. |
| `lab/` | A consumer of the SDK. Star Chart appears only when its art is supplied. |
| `integrations/dropin/` | Frozen scripts for existing studies, shipped in the package. Never imported by the SDK. |
| `spec/` | Repository-only design invariants, not product APIs. |

## Change rules

1. Preserve ownership, privacy, missing measurements, off-screen values and the capture clock. No automatic persistence, telemetry or changes to provider or model. Use [the session contract](contracts.md).
2. Geometry and inference source hashes are checked at build time. Review a numerical change before running `node tools/lock.mjs --update`. Decide separately whether the mathematical mapping or parameters changed. If they did, change `calibrationContract.mapping` and reject incompatible profiles. Update the recipe identity test, compare with the frozen reference and record the evidence. A green build alone is not proof.
3. Keep the [frozen study scripts](../integrations/dropin/README.md) independent. The original numerical snapshot is a reference and a compatibility input, not a second development target. Never refresh a study or its pin as part of library work.
4. Keep common entry points dependency-free. If a browser module is added, update the `browserFiles` allowlist and verify the installed tarball, including its worker graph. Check [release requirements](release.md).
