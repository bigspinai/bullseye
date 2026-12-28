# Installation and hosting

The package contains the SDK, the Wave 6 model and a local Lab. ONNX Runtime Web and MediaPipe install with it as ordinary dependencies. Nothing is downloaded at run time from anywhere but your own site. BullsEye is [MIT licensed](../LICENSE). Third-party parts keep [their own licenses](../THIRD_PARTY_LICENSES.md): the model builds on Saccade.js, which is MIT; ONNX Runtime Web is MIT; MediaPipe Tasks Vision and its bundled face landmarker are Apache-2.0.

## Local setup

```sh
pnpm add @bigspinai/bullseye
pnpm exec bullseye doctor
pnpm exec bullseye lab
```

Only the last command starts the loopback server. It opens neither the camera nor a public listener. Node 22 or 24 is needed for the CLI, not on a participant's machine. From a source checkout, use `corepack pnpm lab` and `corepack pnpm run assets doctor`.

## Prepare a site

Run **one** command. The destination must be new and its parent must exist.

| Command | Output |
| --- | --- |
| `bullseye web NEW_DIR` | `sdk/` with the browser modules and integrations, plus `model/` with the model and runtime files |
| `bullseye lab NEW_DIR` | Standalone Lab, SDK and model |
| `bullseye assets NEW_DIR` | Model and runtime files only, for an existing bundler setup |

Each command also copies `THIRD_PARTY_LICENSES.md` next to the model files. Keep it with them. If you copy the model files yourself, copy it too.

Serve the contents of the `web` export under `/bullseye/` on a secure origin. Import `/bullseye/sdk/index.js` as a JavaScript module. The default model directory is `/bullseye/model/`. A different `assets` directory must end in `/`. Anyone who can open the page can download these files. To host just the model on a separate server set `assetOrigin` to one specific trusted HTTPS origin. Allow credentialless CORS. No redirects, cookies or URL query tokens.

## Browser and bundler contract

Use HTTPS or localhost, a visible tab, camera access, WebGL 2 and WebAssembly SIMD. All SDK modules and workers are same-origin and need JavaScript MIME types. Keep the complete `dist/` tree or use a bundler that preserves the worker URLs in `tracker/transport.js`, `inference/network.js` and `inference/parallel.js`, and the dynamic page processor import. Do not serve a lone `index.js`.

For [parallel CPU processing](inference.md), use `Cross-Origin-Opener-Policy: same-origin` on the page and `Cross-Origin-Embedder-Policy: require-corp` on the page and workers. Permit `worker-src 'self' blob:` for the verified runtime. Every worker compiles WebAssembly, so a Content Security Policy on the worker scripts, including `inference/row-worker.js`, must allow `'wasm-unsafe-eval'`. Check other embeds and popup flows before isolating a shared app. Non-isolated pages use one CPU thread. Even [page mode](adaptive.md#browser-paths) needs permission to execute the verified blob scripts and WASM. Never weaken another application's sandbox. The [loopback server](../tools/lab-files.mjs) is a reference for headers. Static exports cannot set headers themselves.

## Chrome extensions

Export with `bullseye web` into the extension's folder and pass `assets: '/bullseye/model/'` to `openTracker` on one of the extension's own pages. Manifest V3 does not run scripts from `blob:` addresses, so extension pages use the copies in `sdk/runtime/`. Each must match the verified bytes or it does not run. In the manifest:

```json
"cross_origin_embedder_policy": { "value": "require-corp" },
"cross_origin_opener_policy": { "value": "same-origin" },
"content_security_policy": { "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; object-src 'none'" }
```

The two cross-origin entries allow parallel CPU processing. The page must stay visible, as anywhere else. Content scripts are not supported: they run under the web page's rules.

## Model files and failure checks

The flat filenames are part of the hosting contract:

- `layout`, `cnn`, `heads`, `prior`, `sgemm`: Wave 6 tensor layout, network, projection prior and SIMD operators. In the package under `models/`.
- `landmarker`: MediaPipe face task, also under `models/`.
- `vision`, `loader`, `visionWasm`: MediaPipe runtime, copied from `@mediapipe/tasks-vision`.
- `ort`, `ortWasm`: ONNX Runtime Web, copied from `onnxruntime-web`.

`doctor` checks the SDK file list and every file's SHA-256 without using a camera. If a check fails, reinstall the package at its exact version. Do not override the two runtime versions: the hashes are pinned to them. Browser startup verifies the downloaded bytes again before execution. Having the files does not establish device compatibility. If checks pass but capture fails, check browser permissions and graphics support, then try [Lab](live.md).

Lab's optional Star Chart illustrations are not distributed. The button appears only when `BULLSEYE_ART` names a directory containing the two verified images, `astral` and `sky`.
