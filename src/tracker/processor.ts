import { identity, loadAssets } from '../inference/assets.js';
import { Backlog } from '../recording/backlog.js';
import { createExtractor, populationProjection, type Prepared } from '../inference/engine.js';
import { PersonalModel } from '../calibration/fitting.js';
import { BenchmarkBank } from '../benchmark/bank.js';
import { buildMapperFeature } from '../benchmark/calibrators.js';
import { openNetwork, type Predictor } from '../inference/network.js';
import type { Capture, Load, Request, Response } from './protocol.js';
import { loadDetector, localCanvas, type Vision } from '../inference/runtime.js';
import type { ScreenView } from '../geometry/viewport.js';

function wipe(frame: Prepared) {
  // Transferred buffers are detached here and erased by the receiving worker.
  for (const a of [frame.strip, frame.geom56, frame.cues7]) if (a.byteLength) a.fill(0);
}

/** Same processor in both environments. One detector in capture order and
 * one neural pipeline. A queued job deliberately does not close over image. */
export function processor(send: (response: Response) => void, inline = false) {
  const life = new AbortController();
  let vision: Vision, network: Predictor, backlog: Backlog;
  let extract: ReturnType<typeof createExtractor>;
  let personal: { runId: string; geometry: string; model: PersonalModel } | null = null;
  let benchmark: BenchmarkBank | undefined;
  let geometry: string | undefined, project: ReturnType<typeof populationProjection>;
  let active: Promise<unknown> | undefined, starting: Promise<void> | undefined;
  let canvas: ReturnType<typeof localCanvas> | undefined;
  function fail(error: unknown) {
    if (!life.signal.aborted) send({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  }
  async function load(options: Load) {
    if (options.accelerator === 'webgpu' && !('gpu' in navigator)) throw new Error('WebGPU unavailable. Select WASM.');
    const assets = await loadAssets(options.base, options.assetOrigin, (verified, total) => send({ kind: 'progress', verified, total }), life.signal);
    life.signal.throwIfAborted();
    const camera = loadDetector(assets).then(value => { vision = value; });
    const model = openNetwork(assets, options, life.signal).then(value => { network = value; });
    // An inline page must release the successful half even if its peer fails.
    const outcomes = await Promise.allSettled([camera, model]);
    for (const result of outcomes) if (result.status === 'rejected') throw result.reason;
    life.signal.throwIfAborted();
    extract = createExtractor(vision);
    backlog = new Backlog(!inline, options.maxPending, fail);
    send({ kind: 'ready', model: await identity() });
  }
  async function infer(frame: Prepared, time: number, view: ScreenView, scope: Capture['scope'], current: () => boolean) {
    let py: Float32Array;
    let feat: Float32Array | undefined;
    if (scope?.mode === 'benchmark' && network.predictWithFeature) {
      const call = network.predictWithFeature(frame);
      active = call;
      const out = await call;
      py = out.py;
      feat = buildMapperFeature(out.eb, out.hr, py, frame.rotation, frame.center, frame.nextGuess);
    } else {
      const call = network.predict(frame);
      active = call;
      py = await call;
    }
    active = undefined;
    if (!current() || life.signal.aborted) return;
    if (geometry !== view.geometryId) { geometry = view.geometryId; project = populationProjection(vision, view); }
    const { x, y } = project(frame, py);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      send({ kind: 'estimate', time, estimate: { state: 'missing', reason: 'low-quality', pose: frame.pose } });
      return;
    }
    const ray = { py, rotation: frame.rotation, center: frame.center };
    if (scope?.mode === 'benchmark') {
      benchmark ??= new BenchmarkBank(vision, view);
      benchmark.capture(scope, time, view, feat ? { ...ray, feat } : ray);
      send({ kind: 'prepared', time, pose: frame.pose, reason: null });
      return;
    }
    const fit = scope && scope.runId === personal?.runId && view.geometryId === personal.geometry ? personal.model : null;
    if (scope?.mode === 'collect') fit?.capture(time, ray);
    const compare = scope?.mode === 'compare';
    send({ kind: 'estimate', time, estimate: { state: 'provisional', basis: 'population', x, y, pose: frame.pose, exposure: frame.exposure },
      projections: fit && scope?.mode !== 'collect' ? fit.project(ray, compare) : [],
      timed: fit && compare ? fit.projectTimed(ray, { x, y }) : [] });
  }
  function enqueue(frame: Prepared, time: number, view: ScreenView, scope: Capture['scope'], batch: number) {
    backlog.offer({ batch, erase: () => wipe(frame), run: current => infer(frame, time, view, scope, current) });
  }
  function prepareImage({ image, time, view }: Capture) {
    if (typeof ImageData === 'undefined' || !(image instanceof ImageData)) {
      try { return extract(image as Exclude<Capture['image'], ImageData>, time, view); }
      finally { if ('close' in image) image.close(); }
    }
    canvas ??= localCanvas();
    if (canvas.width !== image.width || canvas.height !== image.height) {
      canvas.width = image.width; canvas.height = image.height;
    }
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context || !('putImageData' in context)) throw new Error('Cannot prepare video canvas');
    try { context.putImageData(image, 0, 0); return extract(canvas, time, view); }
    finally { context.clearRect(0, 0, image.width, image.height); image.data.fill(0); }
  }
  async function receive(data: Request) {
    if (life.signal.aborted) return;
    try {
      if (data.kind === 'load') { await (starting = load(data)); return; }
      if (data.kind === 'flush') { backlog.flush(data.batch); return; }
      if (data.kind === 'cancel') { backlog.cancel(data.batch); return; }
      if (data.kind === 'benchmark-fit' || data.kind === 'benchmark-predict') {
        if (!benchmark) throw new Error('No usable benchmark frames');
        send(benchmark.run(data)); return;
      }
      if (data.kind === 'clear') { personal = null; return; }
      if (data.kind === 'collect' || data.kind === 'restore') {
        const model = new PersonalModel(vision, data.view);
        if (data.kind === 'restore') model.restore(data.coefficients);
        personal = { runId: data.runId, geometry: data.view.geometryId, model };
      } else if (data.kind === 'fit') {
        if (personal?.runId !== data.runId) return;
        const model = personal.model;
        const checkpoints = model.finish(data.groups, data.benchmarkMs);
        send({ kind: 'fitted', runId: data.runId, checkpoints, budgets: model.budgets,
          ...(data.exportable && checkpoints.length ? { coefficients: model.coefficients() } : {}) });
      } else if (data.kind === 'frame') {
        const { time, view, scope, batch } = data;
        const frame = prepareImage(data);
        if (batch !== undefined) {
          send({ kind: 'prepared', time, pose: frame.pose, reason: frame.state === 'missing' ? frame.reason : null,
            ...(frame.state === 'ready' && { exposure: frame.exposure }) });
          if (frame.state === 'ready') {
            if (batch) enqueue(frame, time, view, scope, batch); else wipe(frame);
          }
        } else if (frame.state === 'missing') send({ kind: 'estimate', time, estimate: frame });
        else {
          try { await infer(frame, time, view, scope, () => true); } finally { wipe(frame); }
        }
      }
    } catch (error) { fail(error); }
  }
  async function dispose() {
    life.abort(); backlog?.dispose(); personal = null; benchmark = undefined;
    await Promise.allSettled([starting, active]);
    try { vision?.detector.close(); } finally { await network?.dispose(); }
  }
  return { receive, dispose };
}
