# BullsEye changes

## Unreleased

- Fixed the tracker stopping partway through a session in Safari 17.1 with `Could not find OrtValue with name 'strips'`. Once Safari optimizes ONNX Runtime's hash tables, it miscompiles a sign-extending load in them and lookups fail. BullsEye now replaces those 86 instruction sequences with equivalent ones after checking the file's digest. The files you host do not change. Wave 6 recipe 9: the implementation digest changed, not the weights, numerical results or calibration key. Existing fits stay compatible.
- BullsEye now runs on the pages of Chrome extensions. `bullseye web` also writes the runtime scripts to `sdk/runtime/`, because Manifest V3 forbids running them from `blob:` addresses. They are checked against the same digests before they run. See [Chrome extensions](docs/assets.md#chrome-extensions).
- New demo: [Two Ways In](https://github.com/bigspinai/bullseye/tree/main/examples/two-ways-in), a 45-second horror game that reads which of two areas you are looking at and when you blink. It has a content note and a gentler setting. Its artwork and sound are made in code. The demos now use PixiJS; the SDK's dependencies do not change. The built demos in the package grow from under 1 MB to about 1.5 MB, and each demo's code still loads only when it is opened.

## 0.4.1

First public release.
