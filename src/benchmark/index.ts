/** Explicit, session-only comparisons on snapshots owned by the study. Never opens a camera. */
import { checkPoint, enoughCoverage } from '../calibration/fitting.js';
import type { HeadPose, MissingGaze, ScreenPoint, Source, TargetPoint } from '../gaze.js';
import { checkDisplay, screenView, type ScreenView } from '../geometry/viewport.js';
import { assetRoot } from '../inference/assets.js';
import type { ModelIdentity } from '../inference/model.js';
import type { Disposable } from '../lifecycle.js';
import type { PreviewOptions } from '../tracker/open.js';
import type { Capture, Response } from '../tracker/protocol.js';
import { connect } from '../tracker/transport.js';
import type { BenchmarkCalibrator, BenchmarkJob, BenchmarkRidgeInfo, BenchmarkScope } from './bank.js';

export type { ScreenView } from '../geometry/viewport.js';
export type { BenchmarkCalibrator, BenchmarkRidgeInfo } from './bank.js';

const CALIBRATORS: readonly BenchmarkCalibrator[] = [
  'hierbayes', 'zero-cal', 'cubic13', 'hierbayes-ridge', 'hierbayes-ridge-ungated',
];

export interface BenchmarkFitOptions {
  readonly calibrator?: BenchmarkCalibrator;
}

export type BenchmarkOptions = Pick<PreviewOptions, 'assets' | 'assetOrigin' | 'display' | 'signal' | 'onAssetProgress'> & {
  readonly source: Source;
  readonly replay: 'session-memory';
  /** Keep the benchmark open when the tab is hidden or the window resizes/exits fullscreen,
   * using the frozen capture-time viewport. Intended for offline replay of already-captured frames. */
  readonly allowBackground?: boolean;
  /** Fixed capture-time viewport (e.g. from an earlier `bench.viewport`) used when reopening an
   * offline benchmark after resize or fullscreen exit. Requires `allowBackground: true`. */
  readonly viewport?: ScreenView;
};
type Purpose = BenchmarkScope['purpose'];
type Stamp = { readonly frameId: number; readonly capturedAtMs: number };
type Origin = { readonly sessionId: string; readonly source: Source };
export type BenchmarkInput<P extends Purpose = Purpose> = Stamp & {
  readonly purpose: P;
  /** Borrowed snapshot. The caller retains ownership, including responsibility for close(). */
  readonly image: ImageBitmap | ImageData;
};
export type BenchmarkFrame<P extends Purpose = Purpose> = Stamp & Origin & {
  readonly purpose: P;
  readonly pose: HeadPose | null;
} & (MissingGaze | { readonly state: 'usable' });
export interface BenchmarkTarget {
  /** Unique presentation, not necessarily a unique screen location. */
  readonly id: string;
  readonly point: TargetPoint;
  readonly frames: readonly BenchmarkFrame<'calibration'>[];
}
export interface BenchmarkFit extends Origin {
  readonly kind: 'benchmark-fit';
  readonly fitId: number;
  readonly calibrator: BenchmarkCalibrator;
  readonly targetIds: readonly string[];
  readonly distinctLocations: number;
  readonly frameIds: readonly number[];
  /** The normal calibration's spatial coverage check, not a validation decision. */
  readonly coversScreen: boolean;
  readonly fitDurationMs: number;
  /** Present when a Stage-2 residual ridge fit was evaluated (K >= 30). */
  readonly ridge?: BenchmarkRidgeInfo;
}
export type BenchmarkPrediction = Stamp & Origin & { readonly fitId: number; readonly filter: 'raw' } &
  (MissingGaze | ({ readonly state: 'measured'; readonly r90CssPx?: number } & ScreenPoint));
export interface Benchmark extends Disposable, Origin {
  readonly model: ModelIdentity;
  readonly viewport: ScreenView;
  /** Aborted on disposal, lifetime cancellation, invalid geometry or worker failure. */
  readonly signal: AbortSignal;
  observe<P extends Purpose>(input: BenchmarkInput<P>): Promise<BenchmarkFrame<P>>;
  /** Bind one accepted burst once. Use the returned object across as many fits as needed. */
  target(input: BenchmarkTarget): BenchmarkTarget;
  fit(targets: readonly BenchmarkTarget[], options?: BenchmarkFitOptions): Promise<BenchmarkFit>;
  /** First call seals capture and fitting. Every requested frame has exactly one result. */
  predict(frames: readonly BenchmarkFrame<'held-out'>[], fit: BenchmarkFit): Promise<readonly BenchmarkPrediction[]>;
}

function exact(value: object, keys: string[]) {
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw new TypeError(`Unexpected benchmark field: ${key}`);
}

function freezeView(input: ScreenView): ScreenView {
  if (!input || typeof input !== 'object' || typeof input.geometryId !== 'string' || !input.geometryId) {
    throw new TypeError('Invalid benchmark viewport');
  }
  const { widthCssPx, heightCssPx, devicePixelRatio, screenWidth, screenHeight, displayOffsetCssPx, scrollXCssPx, scrollYCssPx, display } = input;
  if (![widthCssPx, heightCssPx, devicePixelRatio, screenWidth, screenHeight].every(n => typeof n === 'number' && Number.isFinite(n) && n > 0)) {
    throw new TypeError('Invalid benchmark viewport dimensions');
  }
  if (!displayOffsetCssPx || ![displayOffsetCssPx.x, displayOffsetCssPx.y, scrollXCssPx, scrollYCssPx].every(n => typeof n === 'number' && Number.isFinite(n))) {
    throw new TypeError('Invalid benchmark viewport offsets');
  }
  const copiedDisplay = Object.freeze({ ...display });
  checkDisplay(copiedDisplay);
  return {
    geometryId: input.geometryId,
    display: copiedDisplay,
    widthCssPx,
    heightCssPx,
    devicePixelRatio,
    screenWidth,
    screenHeight,
    displayOffsetCssPx: Object.freeze({ x: displayOffsetCssPx.x, y: displayOffsetCssPx.y }),
    scrollXCssPx,
    scrollYCssPx,
  };
}

/** One isolated worker, one outstanding operation. No implicit queue of face images,
 * no fallback into a page that may be running a different tracker's runtime. */
export async function openBenchmark(options: BenchmarkOptions): Promise<Benchmark> {
  exact(options, ['source', 'replay', 'assets', 'assetOrigin', 'display', 'viewport', 'allowBackground', 'signal', 'onAssetProgress']);
  const { source, signal, onAssetProgress, assetOrigin } = options;
  const allowBackground = options.allowBackground === true;
  if (options.allowBackground !== undefined && typeof options.allowBackground !== 'boolean') {
    throw new TypeError('allowBackground must be a boolean');
  }
  if (options.viewport !== undefined && !allowBackground) {
    throw new TypeError('Supplying a fixed viewport requires allowBackground: true');
  }
  if (options.viewport !== undefined && options.display !== undefined) {
    throw new TypeError('Pass either viewport or display, not both');
  }
  if (options.replay !== 'session-memory' || (source !== 'camera' && source !== 'simulator')) {
    throw new TypeError('Declare source and opt in to session-memory replay');
  }
  signal?.throwIfAborted();
  if (!window.isSecureContext || (!allowBackground && document.hidden) || globalThis.origin === 'null') throw new Error('Use a secure visible tab');
  const base = assetRoot(options.assets ?? '/bullseye/model/', location.href, assetOrigin);
  const display = options.display && Object.freeze({ ...options.display });
  const view = options.viewport ? freezeView(options.viewport) : screenView(display);
  Object.freeze(view.display); Object.freeze(view.displayOffsetCssPx);
  const viewport = Object.freeze(view);
  const orientation = screen.orientation?.angle ?? 0;
  const origin = { sessionId: crypto.randomUUID(), source };
  const frames = new Set<BenchmarkFrame>();
  const targets = new Map<string, BenchmarkTarget>();
  const fits = new Set<BenchmarkFit>();
  const life = new AbortController();
  const lifetime = life.signal;
  let pending: { resolve(result: Response): void; reject(reason: unknown): void; timer: number } | undefined;
  let lastId = -1, lastTime = -1, width = 0, height = 0, testing = false, sealed = false;
  const transport = connect({ kind: 'load', base, assetOrigin, accelerator: 'wasm', cpuThreads: 1, split: false, maxPending: 1 },
    'worker', true, receive, close);
  function close(reason: unknown = new DOMException('Benchmark closed', 'AbortError')) {
    if (lifetime.aborted) return;
    signal?.removeEventListener('abort', cancel);
    clearTimeout(pending?.timer); pending?.reject(reason); pending = undefined;
    targets.clear(); fits.clear(); frames.clear();
    void transport.dispose(); life.abort(reason);
  }
  function cancel() { close(signal?.reason); }
  function geometry() {
    lifetime.throwIfAborted();
    if (allowBackground) return;
    try {
      if (document.hidden || (screen.orientation?.angle ?? 0) !== orientation || screenView(display).geometryId !== view.geometryId) {
        throw new Error('Benchmark display changed or hidden');
      }
    } catch (error) { close(error); throw error; }
  }
  function guard() {
    geometry();
    if (pending) throw new Error('Await the previous benchmark operation');
  }
  function receive(message: Response) {
    if (lifetime.aborted) return;
    try {
      if (message.kind === 'progress') { onAssetProgress?.(message.verified, message.total); return; }
      if (message.kind === 'error') throw new Error(message.message);
      if (!pending) throw new Error('Unexpected benchmark response');
      geometry();
      clearTimeout(pending.timer); pending.resolve(message); pending = undefined;
    } catch (error) { close(error); }
  }
  function request(job?: Capture | BenchmarkJob) {
    return new Promise<Response>((resolve, reject) => {
      const timer = window.setTimeout(() => close(new Error('Benchmark worker timed out')), job ? (allowBackground ? 120000 : 30000) : 240000);
      pending = { resolve, reject, timer };
      try { if (job) transport.post(job); else transport.start(); }
      catch (error) { close(error); }
    });
  }
  function invalid(): never {
    const error = new Error('Mismatched benchmark result'); close(error); throw error;
  }
  signal?.addEventListener('abort', cancel, { once: true });
  window.addEventListener('pagehide', () => close(), { signal: lifetime });
  if (!allowBackground) {
    const check = () => { try { geometry(); } catch { /* already closed */ } };
    document.addEventListener('visibilitychange', check, { signal: lifetime });
    window.addEventListener('resize', check, { signal: lifetime });
    window.visualViewport?.addEventListener('resize', check, { signal: lifetime });
    window.visualViewport?.addEventListener('scroll', check, { signal: lifetime });
  }
  const loaded = await request();
  lifetime.throwIfAborted();
  if (loaded.kind !== 'ready') invalid();

  async function observe<P extends Purpose>(input: BenchmarkInput<P>): Promise<BenchmarkFrame<P>> {
    guard(); exact(input, ['image', 'frameId', 'capturedAtMs', 'purpose']);
    const { image, frameId, capturedAtMs, purpose } = input;
    if (sealed || (purpose !== 'held-out' && (testing || purpose !== 'calibration'))) {
      throw new Error('Observe calibration first, then held-out frames, then predict');
    }
    if (frames.size >= 8192) throw new RangeError('Benchmark limit: 8192 captures');
    if (!Number.isSafeInteger(frameId) || frameId <= lastId || !Number.isFinite(capturedAtMs) || capturedAtMs < 0 || capturedAtMs <= lastTime) {
      throw new RangeError('Expected increasing nonnegative frame IDs and capture times');
    }
    if (!((typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) ||
        (typeof ImageData !== 'undefined' && image instanceof ImageData && image.data instanceof Uint8ClampedArray && image.data.byteLength)) ||
        !image.width || !image.height) throw new TypeError('Supply an open ImageBitmap or 8-bit ImageData snapshot');
    if (width && (width !== image.width || height !== image.height)) {
      const error = new Error('Benchmark camera dimensions changed'); close(error); throw error;
    }
    width = image.width; height = image.height;
    lastId = frameId; lastTime = capturedAtMs; testing = purpose === 'held-out';
    // Structured clone without transfer: the same snapshot is still usable by a peer.
    const reply = await request({ kind: 'frame', image, time: capturedAtMs, view, scope: { mode: 'benchmark', purpose } });
    lifetime.throwIfAborted();
    const result = reply.kind === 'prepared' && reply.time === capturedAtMs ? reply :
      reply.kind === 'estimate' && reply.time === capturedAtMs && reply.estimate.state === 'missing' ? reply.estimate : invalid();
    const pose = result.pose && Object.freeze({ ...result.pose });
    const outcome = result.reason ? { state: 'missing' as const, reason: result.reason } : { state: 'usable' as const };
    const frame = Object.freeze({ ...origin, purpose, frameId, capturedAtMs, pose, ...outcome });
    frames.add(frame);
    return frame;
  }
  function target(input: BenchmarkTarget): BenchmarkTarget {
    guard(); exact(input, ['id', 'point', 'frames']);
    const { id, point } = input;
    if (sealed || typeof id !== 'string' || !id.trim() || targets.has(id)) throw new TypeError('Expected a new calibration target before prediction');
    exact(point, ['xNorm', 'yNorm']); checkPoint(point);
    const group = Array.from(input.frames);
    if (group.length < 2 || group.some((frame, i) => !frames.has(frame) || frame.purpose !== 'calibration' ||
        frame.state !== 'usable' || (i > 0 && frame.frameId <= group[i - 1]!.frameId))) {
      throw new TypeError('Expected two or more ordered usable calibration frames from this benchmark');
    }
    for (const other of targets.values()) {
      if (group[0]!.frameId <= other.frames.at(-1)!.frameId && other.frames[0]!.frameId <= group.at(-1)!.frameId) {
        throw new Error('Calibration bursts must not overlap');
      }
    }
    const bound = Object.freeze({ id, point: Object.freeze({ ...point }), frames: Object.freeze(group) });
    targets.set(id, bound);
    return bound;
  }
  async function fit(input: readonly BenchmarkTarget[], fitOptions?: BenchmarkFitOptions): Promise<BenchmarkFit> {
    guard();
    if (fitOptions !== undefined) exact(fitOptions, ['calibrator']);
    const calibrator: BenchmarkCalibrator = fitOptions?.calibrator ?? 'hierbayes';
    if (!CALIBRATORS.includes(calibrator)) throw new TypeError(`Unknown benchmark calibrator: ${String(calibrator)}`);
    if (sealed) throw new Error('Cannot fit after prediction');
    if (fits.size >= 512) throw new RangeError('Benchmark limit: 512 fits');
    const selected = Array.from(input);
    if (calibrator === 'zero-cal') {
      if (selected.length !== 0) throw new TypeError('zero-cal requires an empty target list');
    } else if (!selected.length || new Set(selected).size !== selected.length || selected.some(t => targets.get(t.id) !== t)) {
      throw new TypeError('Expected distinct target handles from this benchmark');
    }
    const groups = selected.map(({ id, point, frames }) => ({ id, point, times: frames.map(f => f.capturedAtMs) }));
    const reply = await request({ kind: 'benchmark-fit', groups, ...(calibrator !== 'hierbayes' && { calibrator }) });
    lifetime.throwIfAborted();
    if (reply.kind !== 'benchmark-fitted') invalid();
    if (reply.fitId === null) throw new Error('Native calibration failed for this subset');
    const record: BenchmarkFit = Object.freeze({ ...origin, kind: 'benchmark-fit', fitId: reply.fitId, calibrator,
      targetIds: Object.freeze(groups.map(g => g.id)), frameIds: Object.freeze(selected.flatMap(g => g.frames.map(f => f.frameId))),
      distinctLocations: new Set(groups.map(g => `${g.point.xNorm}:${g.point.yNorm}`)).size,
      coversScreen: enoughCoverage(groups), fitDurationMs: reply.fitDurationMs,
      ...(reply.ridge && { ridge: Object.freeze({ ...reply.ridge }) }) });
    fits.add(record);
    return record;
  }
  async function predict(input: readonly BenchmarkFrame<'held-out'>[], model: BenchmarkFit): Promise<readonly BenchmarkPrediction[]> {
    guard();
    if (!fits.has(model)) throw new TypeError('Expected a fit from this benchmark');
    const tests = Array.from(input);
    if (!tests.length || new Set(tests).size !== tests.length || tests.some(f => !frames.has(f) || f.purpose !== 'held-out')) {
      throw new TypeError('Expected distinct held-out frames from this benchmark');
    }
    sealed = true;
    const times = tests.filter(f => f.state === 'usable').map(f => f.capturedAtMs);
    const reply = await request({ kind: 'benchmark-predict', fitId: model.fitId, times });
    lifetime.throwIfAborted();
    if (reply.kind !== 'benchmark-predictions' || reply.points.length !== times.length) invalid();
    let i = 0;
    return tests.map((frame): BenchmarkPrediction => {
      const stamp = { ...origin, frameId: frame.frameId, capturedAtMs: frame.capturedAtMs, fitId: model.fitId, filter: 'raw' as const };
      if (frame.state === 'missing') return { ...stamp, state: 'missing', reason: frame.reason };
      const idx = i++;
      const point = reply.points[idx];
      if (!point) return { ...stamp, state: 'missing', reason: 'low-quality' };
      const r90 = reply.r90CssPx?.[idx];
      return typeof r90 === 'number' && Number.isFinite(r90)
        ? { ...stamp, state: 'measured', x: point.x, y: point.y, r90CssPx: r90 }
        : { ...stamp, state: 'measured', x: point.x, y: point.y };
    });
  }
  return Object.freeze({ ...origin, model: Object.freeze(loaded.model), viewport, signal: lifetime,
    observe, target, fit, predict, async dispose() { close(); await transport.dispose(); } });
}
