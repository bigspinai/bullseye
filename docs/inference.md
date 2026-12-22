# Faster Wave 6 inference

**Same weights, same input resolution, same scoring.** Recipe 6 exposes the same calibration solver to [matched benchmarks](benchmark.md). Like recipe 5, it is inference-only. It keeps the [adaptive recording](adaptive.md) introduced in recipe 4. The 500 ms rule below applies to live positions only. Recipes 2 and 3 make the existing computation faster, not the validity window longer. A result older than 500 ms is still missing. Only one frame is in flight. Older personal profiles must be recalibrated: the implementation fingerprint changed.

## Using it

Run `corepack pnpm lab` ([setup](assets.md)). Choose **Live** for the live speed check. Use **CPU · WASM** and check **Session details → CPU threads**. Wait for provisional points before starting calibration. On a slow start the first few frames can arrive too late. The Lab now distinguishes repeated late deliveries from a camera with no frames.

- An isolated page defaults to `min(4, navigator.hardwareConcurrency)` where shared memory is available. The loopback Lab sets the isolation headers. On an ordinary non-isolated page the same model uses one CPU thread. `openTracker({ cpuThreads: 1 })` explicitly limits CPU work. `openPreview` accepts the same 1–4 setting. Requesting multiple threads without isolation fails before camera acquisition.
- For other hosts see [hosting requirements](assets.md#browser-and-bundler-contract). Isolation can affect iframes and popups. An isolated host whose policy disallows worker scripts from verified blobs should request one thread. Do not loosen an unrelated application's sandbox.
- The number is a **per-stage** limit, not the total number of browser workers. ONNX Runtime has a pool for the early network. The later layers use their own pool with the session worker participating. Each lane compiles the verified SIMD kernel itself, because sharing one compiled module between threads crashes Safari 17.1 ([WebKit bug 255461](https://bugs.webkit.org/show_bug.cgi?id=255461)). The stages run in sequence. WebGPU, if explicitly selected, still applies to the first network only.
- More cores can use more battery and memory. The later stage adds about 3.5 MiB of shared scratch (including 324 KiB for skip connections in recipe 3) plus a 4 MiB SIMD instance per lane, excluding worker overhead, temporary copies and the separate ONNX pool. The session owns all helpers. They idle between layers and terminate with the session. Warm-up before permission trades some startup time for fewer cold computations on camera frames.
- Compare like with like: the actual CPU count is in `stats().cpuThreads`, the calibration run's pipeline and Lab reports. The pilot tool refuses to combine different counts. No installed study or hosted site is updated by building this package.

## Safari and ONNX Runtime

Safari 17.1 miscompiles 8- and 16-bit sign-extending loads at a nonzero offset once it optimizes a WebAssembly function: the upper 32 bits stay set after the value is masked to 32 bits. ONNX Runtime's hash tables read their random seed this way. When a table draws an affected seed, every run fails after a few hundred frames with `Could not find OrtValue`. This happens with one CPU thread too.

`src/inference/ort.ts` replaces the 86 affected sequences with equivalent instructions of the same length, in memory, after the digest check. It does so in every browser, so one binary is tested everywhere. A test pins the digest of the result. When you update `onnxruntime-web`, review the new sites and update that test. The MediaPipe and SIMD kernel binaries do not contain the pattern.

## What changed

The CPU implementation was spending most of each frame on the early convolutional network, later convolutions and transformer. The SDK never trains a neural adapter. Its low-rank update is identically zero, so the frozen path skips that work and does not keep a backward pass through the convolutional blocks. The trainable constructor is no longer in the SDK. The separate, pinned study bridge keeps its original training behavior.

The pinned ONNX runtime parallelizes the first network. For later layers, the worker pool hands out independent row ranges. An entire dot product stays on one lane, with the original SIMD order. Every attention query still sees all 72 keys. No change to face detection, eye normalization, the model files, personal calibration, validation, trial recording or freshness policy. A failed worker or timeout is an error, never a partial prediction.

Recipe 3 performs normalization, residual addition and activation on each completed tile, before copying results back to the session worker. The last 2×2 pooling step cannot read the ninth **output** row, so frozen inference no longer computes that row. It still reads the ninth **input** row when computing the eighth. Attention processes four independent keys or values together, preserving the original addition order and Float32 writes. Training still computes the full grid and retains all backward caches.

## Reproduction

Set the [controlled browser test variables](release.md#controlled-browser-checks). Then run:

```sh
corepack pnpm run test:inference
corepack pnpm run test:live
corepack pnpm run test:integrations
```

The comparison uses the pinned pre-0.2 implementation in `integrations/dropin/kernel/`, labeled `4daf62e`. Results below labeled `fb5a149` used an earlier build. Both labels name development versions that are not in this repository's history. `test:inference` runs the original single-thread network and the candidate on the same inputs, alternating which runs first. It rejects any non-finite or non-identical network output, including the sign of zero. The timings measure the two network stages and final head only, not camera capture, detection or rendering. The longer suites test the isolated Lab and a non-isolated jsPsych host using fake media.

## Recipe 3 vs the previous four-thread build · 2026-12-14

**Dell XPS 13, same machine and simulated input as below.** Chromium 155, four CPU threads in both builds. Each run used a new page and tracker. We ran previous/new/new/previous in Power Saver (15 seconds each), then new/previous/previous/new in Performance (12 seconds each). Measurements start after model setup, include late frames from startup and use the browser presentation clock. The median is pooled over all processed frames, rounded to whole milliseconds before pooling. Usable/s counts only provisional estimates inside the original deadline.

| Mode | Build | Usable / processed | Usable/s | Median delay | First point from opening, mean |
|---|---|---:|---:|---:|---:|
| Power Saver | `03e1fda` | 40/58 | 1.33 | 442.5 ms | 11.11 s |
| Power Saver | Recipe 3 | 58/67 | 1.93 | 397 ms | 8.76 s |
| Performance | `03e1fda` | 110/110 | 4.58 | 191.5 ms | 2.70 s |
| Performance | Recipe 3 | 122/122 | 5.08 | 172.5 ms | 2.76 s |

Two short runs per setting do not establish sustained speed. Power Saver still missed nine frames. In a separate Power Saver run, nine-dot calibration and the independent check completed in 24.6 s, with 6/6 check targets measured. This was a simulated stream, not a physical webcam or an accuracy test.

**Isolated computation:** On the XPS, the later network alone took 133.2 vs 163.0 ms median on 36 paired synthetic inputs, winning 34 pairs. Six initial warm-up pairs were excluded, and the order alternated. The three embeddings, confidence values and angles matched exactly. On the server, `test:inference` against `fb5a149` matched all 20 inputs at each of four thread settings and all 84 training gradients. Four-thread median network time was 70.71 ms vs 211.74 ms for that original single-thread reference; this excludes face detection and browser delivery.

## Recipe 2 vs the original serial build · 2026-12-14

**Numerical check:** Linux Chromium 156.0.8078.4, `fb5a149` reference. At each of 1, 2, 3 and 4 CPU threads, all 20 inputs matched exactly for the early features, three embeddings, their confidence values and gaze angles. These are **20 distinct cases reused at each setting**, not 80 independent cases. Four came from the public test image; one additional presentation had no face and was counted separately. Sixteen deterministic test strips included black, white, alternating and seeded noise. The four-thread median network time on these 16 strips was 81.70 ms vs 212.61 ms for the serial reference on the same machine. A repeat gave 78.49 vs 209.03 ms. With the pinned `fb5a149` baseline, the suite also checks one nonzero-adapter training example: the head output and all 84 gradient tensors matched exactly.

**Dell XPS 13 7390 2-in-1:** Core i7-1065G7 on battery, Power Saver, Chromium 155.0.8059.84. A 640 × 400 canvas presented the same public still with small horizontal shifts at a requested 25 fps. The old and new trials were separate runs of different lengths, using the browser presentation clock. All processed frames, including startup misses, count below.

| Build | After startup | Median delay | Processed/s | Under the limit |
| --- | ---: | ---: | ---: | ---: |
| `fb5a149` | 10.0 s | 997 ms | 0.90 | 0/9 |
| Recipe 2, four threads | 15.5 s | 426 ms | 2.13 | 29/33 |

The new run took 5.99 s to start and 9.26 s from opening to the first usable point. The first four readings were late. A separate simulated nine-dot calibration measured 6/6 check targets in Power Saver. A six-lane prototype was slower than four on this laptop. These are short diagnostics, not sustained device benchmarks, actual camera latency, human accuracy results or evidence that a participant looked at the targets. A working calibration flow is not evidence of an accurate fit.
