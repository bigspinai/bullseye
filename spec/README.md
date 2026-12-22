# Design invariants (not part of the SDK)

These isolated provider-binding, evidence-partition and game-requirement checks retain useful regression cases from the original proposal. Nothing in `src/` imports them. They do not define another tracker or a supported integration. `pnpm test` runs them separately from package tests. The old `Bullseye.create` / `Session` interfaces were never implemented and have been retired. Use `openTracker` from the [SDK](../README.md).
