# Contributing to BullsEye

Read [the architecture](docs/architecture.md) before adding a module. One import should handle common tracking. Keep optional dependencies and artwork out of that path. A renderer supplies observations, not the ground truth for its own score.

1. Use Node 22 or 24 and the pinned pnpm version: `corepack pnpm install --frozen-lockfile --ignore-scripts`.
2. Make a focused change on a branch. Use the [real examples](docs/recipes/) for public API changes; The non-shipping `spec/` tests cover provider and replay design constraints, not a working engine.
3. Run `corepack pnpm test`, `corepack pnpm run test:package` and `corepack pnpm run test:browser`, plus `corepack pnpm run test:examples` when you change a plain-HTML example or the jsPsych kit, and `corepack pnpm run test:demos` when you change `examples/_demo-app/` or a demo that uses it. Include a failing input alongside a working example. The package test installs into an isolated consumer, checks both NodeNext and bundler resolution, verifies all local documentation links and exercises every entry point.
4. For capture, model, worker or study changes, run [the controlled browser checks](docs/release.md). For a [benchmark](docs/benchmark.md) change, also run `BULLSEYE_LONG_CURVE=1 corepack pnpm run test:integrations` with the same inputs to exercise 100 distinct calibration locations and five repeated locations. Do not use a participant recording as a fixture. Report what was tested, not a claim about unrelated devices.
5. Update the relevant guide and changelog. Keep old study outputs reproducible. Never change a live study, publish a package or add restricted files as a side effect of a cleanup.

## Hard boundaries

No participant data, screenshots of participants, credentials, signed links, personal profiles, training checkpoints, model archives or proprietary art in Git. The six reviewed files in `models/` are the only weights; replacing one is a release decision. Preserve missing readings, off-screen values, capture timing, model identity and camera ownership. No unlabelled simulation or silent fallback. Do not add telemetry. A new contribution must include provenance and be suitable for the source license. Review dependencies, assets and data rights separately.
