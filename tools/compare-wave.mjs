// Test worker, never served by Lab. Use a public test photograph, not a study
// recording. Compare from identical landmarks through the whole gaze model.
import { loadAssets, identity } from './sdk/inference/assets.js';
import { loadRuntime } from './sdk/inference/runtime.js';
import { angles, prepare, populationProjection } from './sdk/inference/engine.js';
import * as reference from './reference/browser_features.js';
import { BrowserSharedLoRATrainer } from './reference/lora_trainer.js';
import { BrowserSharedLoRATrainer as PinnedTrainer } from './compat/lora_trainer.js';
import * as ort from './reference/ort.mjs';

const maxima = {};
function compare(key, a, b, tolerance = 0) {
  if (!a.length || a.length !== b.length) throw new Error(`${key}: shape mismatch`);
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
  if (!Number.isFinite(max) || max > tolerance) throw new Error(`${key}: ${max} exceeds ${tolerance}`);
  maxima[key] = Math.max(maxima[key] ?? 0, max);
}
// Check a warm network on identical inputs, not different camera frames.
// No rounding tolerance: same Float32 bits including the sign of zero.
function identical(name, current, original) {
  if (!current.length || current.length !== original.length) throw new Error(`${name} shape`);
  for (let i = 0; i < current.length; i++) {
    if (!Number.isFinite(current[i]) || !Object.is(current[i], original[i])) throw new Error(`${name} mismatch at ${i}`);
  }
}
function median(ms) {
  ms.sort((a, b) => a - b);
  return +((ms[(ms.length - 1) >> 1] + ms[ms.length >> 1]) / 2).toFixed(2);
}
// The existing study still trains nonzero adapters. Exercise that path last:
// constructing a trainer replaces its module-local SIMD scratch memory.
function compareTraining(assets, random) {
  const vector = length => Float32Array.from({ length }, () => random() - .5);
  const input = vector(128 * 9 * 36), geom = vector(56), cues = vector(7), delta = vector(2);
  const create = Trainer => new Trainer(JSON.parse(new TextDecoder().decode(assets.layout)), assets.heads.slice(0),
    { adaptHead: true, wasmBytes: new Uint8Array(assets.sgemm) });
  const before = create(BrowserSharedLoRATrainer), after = create(PinnedTrainer);
  for (const [key, values] of Object.entries(before.lora)) {
    if (!key.endsWith('__B')) continue;
    values.set(vector(values.length).map(v => v * .002));
    after.lora[key].set(values);
  }
  function run(model) {
    const { eb, wb, er, wr, el, wl, s3Cache } = model.forwardEarlyCnnTriPool(input);
    const h = model.lmHeadFwdBwd(eb, wb, er, wr, el, wl, geom, cues, delta);
    model.backwardEarlyCnnTriPool(s3Cache, h.gEb, h.gWb, h.gEr, h.gWr, h.gEl, h.gWl);
    return { py: h.py, ...model.grads, ...model.headGrads };
  }
  const a = run(before), b = run(after);
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) throw new Error('Different gradient count');
  for (const key of keys) identical(key, a[key], b[key]);
  return keys.length - 1;
}
async function compareWave({ cpuThreads, probes, training }) {
  const assets = await loadAssets(new URL('./model/', location.href).href);
  const originalOrt = assets.ortWasm.slice(0); // The runtime edits its copy. Compare with the published binary.
  const runtime = await loadRuntime(assets, 'wasm', cpuThreads);
  const photo = await createImageBitmap(await (await fetch('./fixture')).blob());
  const canvas = new OffscreenCanvas(640, 480);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const crop = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  const parsed = bytes => JSON.parse(new TextDecoder().decode(bytes));
  const trainer = new BrowserSharedLoRATrainer(parsed(assets.layout), assets.heads.slice(0), {
    rank: 4, alpha: 8, seed: 92, wasmBytes: new Uint8Array(assets.sgemm),
  });
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = originalOrt;
  const cnn = await ort.InferenceSession.create(new Uint8Array(assets.cnn), {
    executionProviders: ['wasm'], graphOptimizationLevel: 'all',
  });
  const originalMs = [], optimizedMs = [];
  async function compareNetwork(strip, geom, cues, timed) {
    const original = async () => {
      const input = new ort.Tensor('float32', Float32Array.from(strip), [1, 36, 144]);
      const { early_feat } = await cnn.run({ strips: input });
      try { return early_feat.data.slice(); } finally { input.dispose(); early_feat.dispose(); }
    };
    const run = async (embed, heads, times) => {
      const start = performance.now();
      const early = await embed();
      const tri = heads === trainer ? trainer.forwardEarlyCnnTriPool(early) : heads.encode(early);
      const { eb, wb, er, wr, el, wl } = tri;
      const py = heads === trainer ? trainer.lmHeadFwdBwd(eb, wb, er, wr, el, wl, geom, cues, null).py
        : heads.predict(tri, geom, cues);
      if (timed) times.push(performance.now() - start);
      return { early, eb, er, el, confidence: [wb, wr, wl], py };
    };
    const before = () => run(original, trainer, originalMs);
    const after = () => run(() => runtime.embed(strip), runtime.heads, optimizedMs);
    // Alternate which implementation goes first. Neither gets cached activations.
    const [a, b] = originalMs.length % 2 ? [await after(), await before()] : [await before(), await after()];
    for (const name of Object.keys(a)) identical(name, a[name], b[name]);
    return a;
  }
  const screen = { width_mm: 300, height_mm: 187.5, radius_mm: 0 };
  const fit = reference.fitHierBayesCubic13Browser(screen, [], [], [], [], null, null, 'top_center', parsed(assets.prior));
  if (fit.nTargets !== 0) throw new Error('Reference is not a cold start');
  const project = populationProjection(runtime, {
    display: { widthMm: 300, heightMm: 187.5 }, displayOffsetCssPx: { x: 16, y: 82 }, screenWidth: 1280, screenHeight: 800,
  });
  let checked = 0, presented = 0;
  const missing = [];
  // Abrupt reframing can lose the landmark track for one frame. Keep that
  // failure in the receipt and include a second view at the same position.
  for (const [left, top, size] of [[64, 0, 480], [42, 14, 460], [80, 0, 500], [80, 0, 500], [80, 0, 500]]) {
    ctx.fillStyle = 'black'; ctx.fillRect(0, 0, 640, 480);
    ctx.drawImage(photo, left, top, size, size);
    const frame = await createImageBitmap(canvas);
    const lm = runtime.detector.detectForVideo(frame, 1000 + 100 * presented++).faceLandmarks[0];
    const test = prepare(runtime, frame, lm, null, crop);
    if (test.state !== 'ready') {
      if (lm?.length) throw new Error(`Unexpected rejection at ${presented}: ${test.reason}`);
      missing.push({ frame: presented, reason: test.reason });
      frame.close(); continue;
    }
    const cam = reference.defaultWebcamCamera(640, 480);
    const xyz = reference.mpLandmarksToPx3d(lm, 640, 480);
    const pose = reference.solveHeadPose6(xyz, cam, null);
    const rn = Float32Array.from(pose.RN), cen = Float32Array.from(pose.cen);
    compare('rotation', test.rotation, rn); compare('center', test.center, cen);
    // Independent full-frame warp vs BullsEye's tight ROI.
    const rgba = ctx.getImageData(0, 0, 640, 480).data;
    const strip = reference.warpFrontalEyeStrip36x144(rgba, 640, 480, xyz, pose.RN, cam);
    const { geom56, cues7 } = reference.computeSkull3dGeom56AndCues7(xyz, pose.RN, cam);
    compare('eyePixels', test.strip, strip);
    compare('features', test.geom56, geom56); compare('cues', test.cues7, cues7);
    const { early, py } = await compareNetwork(strip, geom56, cues7, false);
    const testAngles = angles(runtime, test, early);
    identical('angles', testAngles, py);
    const [x, y] = reference.predictWithCov13Browser(fit, screen, [py], [rn], [cen]).predMmArr[0];
    const point = project(test, testAngles);
    compare('positionCssPx', [point.x, point.y], [x * 1280 / 300 + 624, y * 800 / 187.5 + 318], 1e-3);
    // Mechanically close the eyelid landmarks, not a test of real blink sensitivity.
    const closed = structuredClone(lm);
    for (const [a, b] of [[159, 145], [158, 153], [386, 374], [385, 380]]) closed[a] = closed[b];
    if (prepare(runtime, frame, closed, null, crop).reason !== 'blink') throw new Error('Closed landmarks accepted');
    if (prepare(runtime, frame, undefined, null, crop).reason !== 'no-face') throw new Error('Missing landmarks accepted');
    frame.close(); checked++;
  }
  photo.close();
  let seed = 17;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < probes; i++) {
    const strip = Uint8Array.from({ length: 36 * 144 }, (_, j) =>
      i === 0 ? 0 : i === 1 ? 255 : i === 2 ? (j % 2) * 255 : random() * 256);
    const vector = length => Float32Array.from({ length }, () => random() * 2 - 1);
    await compareNetwork(strip, vector(56), vector(7), true);
  }
  await cnn.release();
  return { checked, presented, missing, maxima, model: await identity(), cpuThreads, identical: checked + probes,
    ...(training && { identicalGradients: compareTraining(assets, random) }),
    networkMedianMs: { probes, reference: median(originalMs), candidate: median(optimizedMs) } };
}
self.onmessage = ({ data }) => compareWave(data).then(result => self.postMessage({ result }),
  error => self.postMessage({ error: String(error.stack || error) }));
