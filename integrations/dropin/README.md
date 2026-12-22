# Frozen study scripts

The worker, calibration sink and numerical modules used by studies that predate the SDK. They are kept unchanged so those studies stay reproducible. No SDK module imports them, and new integrations should use `openTracker` instead.

The scripts load each other from fixed paths, so a host must serve them there:

| Package path | Served at |
| --- | --- |
| `@bigspinai/bullseye/dropin/worker.js` | `/store-glance/understudy_glance_worker.js` |
| `@bigspinai/bullseye/dropin/calibration.js` | `/store-glance/glance_cal_sink.js` |
| `@bigspinai/bullseye/dropin/kernel/*.js` | `/look-lab-fl/fl/*.js` |
| `@bigspinai/bullseye/models/layout` | `/look-lab-fl/bundle/wave6/manifest.json` |
| `@bigspinai/bullseye/models/cnn` | `/look-lab-fl/bundle/wave6/understudy_shared_early_cnn_fp16.onnx` |
| `@bigspinai/bullseye/models/heads` | `/look-lab-fl/bundle/wave6/understudy_shared_trans_heads.bin` |
| `@bigspinai/bullseye/models/prior` | `/store-glance/hyper_prior_13.json` |
| `@bigspinai/bullseye/models/sgemm` | `/look-lab-fl/fl/sgemm_simd.wasm` |

The files in `kernel/` are also the frozen reference for the SDK's numerical tests. `pnpm test` checks the hash of every script here. Do not sync SDK edits into them. The worker loads its weights from `/look-lab-fl/bundle/wave6/` on the app's own origin by default. It ignores the old `source: 's3'` bundle fields, so an app must remove its S3 bundle route in the same change that adopts this worker.
