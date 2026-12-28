# BullsEye changes

## Unreleased

- Fixed the tracker stopping partway through a session in Safari 17.1 with `Could not find OrtValue with name 'strips'`. Once Safari optimizes ONNX Runtime's hash tables, it miscompiles a sign-extending load in them and lookups fail. BullsEye now replaces those 86 instruction sequences with equivalent ones after checking the file's digest. The files you host do not change. Wave 6 recipe 9: the implementation digest changed, not the weights, numerical results or calibration key. Existing fits stay compatible.
- BullsEye now runs on the pages of Chrome extensions. `bullseye web` also writes the runtime scripts to `sdk/runtime/`, because Manifest V3 forbids running them from `blob:` addresses. They are checked against the same digests before they run. See [Chrome extensions](docs/assets.md#chrome-extensions).

## 0.4.1

First public release.
