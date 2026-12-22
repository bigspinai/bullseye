/** One camera lease and one capture clock for preview, live and deferred studies. */
import { acquireCamera } from '../capture/camera.js';
import type { ModelIdentity } from '../inference/model.js';
import type { DisplayGeometry, FrameInfo, MissingGaze, ProvisionalGaze, Subscribe, UncalibratedGaze } from '../gaze.js';
import type { CameraInput, Disposable } from '../lifecycle.js';
import { assetRoot } from '../inference/assets.js';
import { watchVideo, type FrameTiming, type Tick } from '../capture/video.js';
import { Credits } from '../recording/credits.js';
import { devicePolicy, liveDeadlineMs, Probe, type DeviceCheck, type DevicePolicy, type Execution, type Processing } from './device.js';
import type { Accelerator } from '../inference/runtime.js';
import type { Exposure } from '../validation/quality.js';
import { connect, type TransportReason } from './transport.js';
import { requireUnzoomedView, screenView, type ScreenView } from '../geometry/viewport.js';
import type { Capture, Prediction, Response, Signal } from './protocol.js';
import { checkOptions, PersonalPort, personalTracker, type LiveTracker, type ValidationEvidence } from './session.js';
export { summarizeSignal, type SignalSummary, type BlockQuality } from '../validation/quality.js';
export { calibrationBudgets } from '../validation/budgets.js';
export type { DeviceCheck, DevicePolicy, Processing, Execution } from './device.js';
export type { LiveTracker, LiveReading, PersonalOptions, PersonalResult, PersonalReport, ValidationEvidence, ExamOptions } from './session.js';
export type { PersonalProfile, ProfileInput } from '../calibration/profile.js';
export type { FieldResult, FieldBlock, TimeComparison, TimedResult } from '../validation/field.js';
export { playTargets, targetSequence, type TargetScene } from '../calibration/activities.js';

type Frame = FrameInfo<'camera'> & {
  readonly filter: 'raw';
  readonly timing: FrameTiming;
  readonly exposure?: Exposure;
  readonly viewport: ScreenView;
};
export type RawFrame = Frame & { readonly processing: Processing } &
  (MissingGaze | (ProvisionalGaze & { readonly basis: 'population' }));
export type PreviewFrame = RawFrame & { readonly processing: 'live' };
/** Prompt signal only. Never contains a gaze coordinate or the camera input. */
export type CaptureSignal = Frame & { readonly processing: 'live' } & (MissingGaze | UncalibratedGaze);

export interface PreviewOptions {
  readonly assets?: string | URL;
  readonly assetOrigin?: string;
  readonly accelerator?: Accelerator;
  readonly cpuThreads?: 1 | 2 | 3 | 4;
  /** Require a worker, require the serial page path, or allow capability fallback. */
  readonly execution?: Execution | 'auto';
  readonly display?: DisplayGeometry;
  readonly camera?: CameraInput;
  readonly signal?: AbortSignal;
  readonly onStage?: (stage: 'loading' | 'permission' | 'starting' | 'measuring') => void;
  readonly onAssetProgress?: (verified: number, total: number) => void;
}
export type TrackerOptions = PreviewOptions & {
  readonly profiles?: 'off' | 'local-opt-in';
  /** Optional stricter study rule, fixed at opening. Incomplete checks always fail. */
  readonly accept?: (report: ValidationEvidence) => boolean;
  /** Default live. Auto and deferred authorize bounded, memory-only processing of eye strips. */
  readonly processing?: Processing | 'auto';
  readonly devicePolicy?: DevicePolicy;
};
export interface PreviewStats {
  readonly cpuThreads: number;
  readonly execution: Execution;
  readonly fallback: TransportReason | null;
  readonly mode: Processing;
  readonly capture: 'bitmap' | 'canvas';
  readonly requested: Processing | 'auto';
  readonly deferredHz: number | null;
  readonly callbackFrames: number;
  readonly sampledOut: number;
  readonly pending: number;
  readonly draining: boolean;
  readonly peakPending: number;
  readonly dropped: number;
  readonly elapsedMs: number;
  readonly startupMs: number;
  readonly firstPointMs: number | null;
  readonly processed: number;
  readonly points: number;
  readonly busyDrops: number;
  readonly missedCallbacks: number;
  readonly width: number;
  readonly height: number;
}
export interface Preview extends Disposable {
  readonly sessionId: string;
  readonly model: ModelIdentity;
  readonly accelerator: Accelerator;
  readonly mode: Processing;
  readonly device: DeviceCheck | null;
  readonly onFrame: Subscribe<PreviewFrame>;
  readonly stats: () => PreviewStats;
  readonly closed: Promise<{ reason: 'disposed' | 'aborted' | 'hidden' | 'camera-ended' | 'failed'; error?: Error }>;
}
type End = Awaited<Preview['closed']>;
type Pending = Tick & { view: ScreenView; scope: PersonalPort['scope']; batch?: number };
const common = ['assets', 'assetOrigin', 'accelerator', 'cpuThreads', 'execution', 'display', 'camera', 'signal', 'onStage', 'onAssetProgress'] as const;

export async function openPreview(options: PreviewOptions = {}): Promise<Preview> {
  checkOptions(options, common);
  return openFeed(options);
}
export type DeferredTracker = Omit<LiveTracker, 'onFrame' | 'onGaze' | 'start' | 'mode'> & { readonly mode: 'deferred' };
export type Tracker = (LiveTracker & { readonly mode: 'live' }) | DeferredTracker;
export function openTracker(options?: TrackerOptions & { processing?: 'live' }): Promise<LiveTracker & { readonly mode: 'live' }>;
export function openTracker(options: TrackerOptions & { processing: 'deferred' }): Promise<DeferredTracker>;
export function openTracker(options: TrackerOptions): Promise<Tracker>;
export async function openTracker(options: TrackerOptions = {}): Promise<LiveTracker | DeferredTracker> {
  checkOptions(options, [...common, 'profiles', 'processing', 'devicePolicy', 'accept']);
  const { profiles = 'off', accept } = options;
  if (accept !== undefined && typeof accept !== 'function') throw new TypeError('Expected a validation rule');
  if (profiles !== 'off' && profiles !== 'local-opt-in') throw new TypeError('Expected an explicit local profile policy');
  const port = new PersonalPort();
  const camera = await openFeed(options, port);
  port.life.throwIfAborted();
  return personalTracker(camera, port, profiles === 'local-opt-in', accept);
}

async function openFeed(options: TrackerOptions, port?: PersonalPort): Promise<Preview> {
  const requested = performance.now();
  const { accelerator = 'wasm', signal, onStage, onAssetProgress, processing = 'live', execution = 'auto' } = options;
  signal?.throwIfAborted();
  if (accelerator !== 'wasm' && accelerator !== 'webgpu') throw new TypeError('Choose wasm or webgpu');
  if (!['live', 'auto', 'deferred'].includes(processing)) throw new TypeError('Choose live, auto or deferred');
  if (!['worker', 'main', 'auto'].includes(execution)) throw new TypeError('Choose worker, main or auto');
  const policy = devicePolicy(options.devicePolicy);
  if (globalThis.origin === 'null') throw new Error('This preview cannot use the camera. Open the standalone Lab in a secure browser tab.');
  const isolated = globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
  const { cpuThreads = isolated && execution !== 'main' ? Math.min(4, navigator.hardwareConcurrency || 1) : 1 } = options;
  if (![1, 2, 3, 4].includes(cpuThreads)) throw new TypeError('Choose 1–4 CPU threads');
  if (cpuThreads > 1 && !isolated) throw new Error('Multiple CPU threads require cross-origin isolation');
  const assetOrigin = options.assetOrigin;
  const base = assetRoot(options.assets ?? '/bullseye/model/', location.href, assetOrigin);
  const display = options.display && Object.freeze({ ...options.display });
  screenView(display);
  const camera: CameraInput = options.camera === undefined ? {
    ownership: 'sdk', constraints: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
  } : options.camera.ownership === 'host' ? { ...options.camera } : structuredClone(options.camera);
  if (!window.isSecureContext || (camera.ownership === 'sdk' && !navigator.mediaDevices?.getUserMedia)) {
    throw new Error('Open in a secure tab (HTTPS or localhost) with camera access.');
  }
  if (document.hidden) throw new Error('Preview requires a visible tab.');
  const video = document.createElement('video');
  const sessionId = crypto.randomUUID();
  const lifetime = new AbortController(), life = lifetime.signal;
  const listeners = new Set<(frame: PreviewFrame) => void>();
  let finish!: (value: End) => void;
  const closed = new Promise<End>(resolve => { finish = resolve; });
  let mode: Processing = processing === 'deferred' ? 'deferred' : 'live';
  let probe = processing === 'auto' ? new Probe(policy) : null;
  let device: DeviceCheck | null = null;
  let measured: (() => void) | undefined;
  let ready!: (model: ModelIdentity) => void;
  let stopVideo: (() => void) | undefined;
  let timeout: number | undefined, probeTimeout: number | undefined;
  let pending: Pending | undefined, nextDue = 0;
  let started = 0, ended = 0, processed = 0, points = 0, busyDrops = 0, missedCallbacks = 0;
  let callbackFrames = 0, sampledOut = 0, peakPending = 0, dropped = 0;
  let firstPointMs: number | null = null, width = 0, height = 0;
  let track: MediaStreamTrack | undefined;
  let useCanvas = typeof window.createImageBitmap !== 'function';
  let canvas: HTMLCanvasElement | undefined;
  const cancel = () => close('aborted');
  const fail = (error: unknown) => close('failed', error instanceof Error ? error : new Error(String(error)));
  const lost = () => close('camera-ended', new Error('Camera disconnected'));
  const transport = connect({ kind: 'load', base, accelerator, cpuThreads, assetOrigin, split: processing !== 'live',
    maxPending: policy.maxPending }, execution, options.cpuThreads !== undefined, message => {
    if (!life.aborted) try { receive(message); } catch (error) { fail(error); }
  }, fail);
  const credits = new Credits<Pending>(policy.maxPending, (kind, batch) => transport.post({ kind, batch }), frame => {
    dropped++; port?.discard?.(frame.time, frame.frameId, frame.timing);
  });
  function close(reason: End['reason'], error?: Error) {
    if (life.aborted) return;
    ended = performance.now();
    lifetime.abort(error); signal?.removeEventListener('abort', cancel);
    clearTimeout(timeout); clearTimeout(probeTimeout); stopVideo?.();
    video.pause(); video.srcObject = null; video.remove?.();
    if (canvas) canvas.width = canvas.height = 0;
    listeners.clear(); credits.cancel(); pending = undefined;
    void transport.dispose().catch(() => {});
    finish(error ? { reason, error } : { reason });
  }
  const watch = (ms: number, label: string) => {
    clearTimeout(timeout); timeout = window.setTimeout(() => fail(new Error(`${label} timed out`)), ms);
  };
  const currentView = () => {
    const view = screenView(display);
    return { ...view, geometryId: `${view.geometryId}:${video.videoWidth}:${video.videoHeight}:${screen.orientation?.angle ?? 0}` };
  };
  if (port) {
    port.send = transport.post; port.view = currentView; port.life = life; port.policy = policy;
    port.change = scope => { nextDue = 0; credits.select(scope); };
    port.drain = (scope, abort, ms = policy.maxDrainMs) => credits.drain(scope, abort, ms, pending?.batch === credits.batch);
    port.cancel = () => credits.cancel();
  }
  const stats = (): PreviewStats => ({
    elapsedMs: (ended || performance.now()) - started, startupMs: started - requested, firstPointMs,
    cpuThreads: transport.cpuThreads, execution: transport.execution, fallback: transport.reason, mode,
    requested: processing, deferredHz: mode === 'deferred' ? policy.deferredHz : null,
    capture: useCanvas ? 'canvas' : 'bitmap', callbackFrames, sampledOut, pending: credits.size,
    draining: credits.draining && credits.size > 0, peakPending, dropped,
    processed, points, busyDrops, missedCallbacks, width, height,
  });

  function info(frame: Pending, now: number, pose: PreviewFrame['pose'], reason: Signal['reason'], exposure?: Exposure): Frame {
    return { sessionId, frameId: frame.frameId, source: 'camera', filter: 'raw', capturedAtMs: frame.time, availableAtMs: now,
      timing: frame.timing, viewport: frame.view, pose, ...(exposure && { exposure }),
      face: reason === 'no-face' ? 'absent' : pose ? 'present' : 'unknown',
      eyes: reason === 'blink' ? 'closed' : !reason ? 'open' : 'unknown' };
  }
  function deliver(frame: Pending, data: Prediction) {
    const now = performance.now();
    let estimate = data.estimate;
    const changed = currentView().geometryId !== frame.view.geometryId;
    if (probe) {
      if (changed) throw new Error('Display changed during device check');
      device = probe.observe(now, frame.frameId, frame.view.geometryId, now - frame.time, estimate.state === 'provisional',
        transport.execution, transport.cpuThreads);
      if (device) { mode = device.mode; probe = null; clearTimeout(probeTimeout); measured?.(); }
      return; // No probe predictions, samples or timing enter the study.
    }
    if (changed) estimate = { state: 'missing', reason: 'invalid-geometry', pose: null };
    else if (mode === 'live' && now - frame.time > liveDeadlineMs) estimate = { state: 'missing', reason: 'stale', pose: null };
    processed++;
    if (estimate.state === 'provisional') { points++; firstPointMs ??= now - requested; }
    const reason = estimate.state === 'missing' ? estimate.reason : null;
    const raw = { ...info(frame, now, estimate.pose, reason, estimate.exposure), ...estimate, processing: mode };
    port?.receive?.(raw, frame.scope, data.projections ?? [], data.timed ?? []);
    if (mode === 'live') for (const cb of listeners) cb({ ...raw, processing: 'live' });
  }
  function acknowledge(frame: Pending, data: Signal) {
    if (frame.scope !== port?.scope || (frame.batch && !credits.find(frame.time))) return;
    const now = performance.now();
    const reason = currentView().geometryId === frame.view.geometryId ? data.reason : 'invalid-geometry';
    const signalFrame = info(frame, now, data.pose, reason, data.exposure);
    port?.signal?.(Object.freeze({ ...signalFrame, processing: 'live' as const, ...(reason
      ? { state: 'missing' as const, reason } : { state: 'uncalibrated' as const, direction: null }) }), frame.scope);
    if (frame.batch && credits.find(frame.time)) {
      if (data.reason) {
        credits.complete(frame.time);
        deliver(frame, { kind: 'estimate', time: frame.time, estimate: { state: 'missing', reason: data.reason, pose: data.pose } });
      }
      credits.submitted(frame.batch);
    }
  }
  function receive(data: Response) {
    if (data.kind === 'error') throw new Error(data.message);
    if (data.kind === 'progress') { onAssetProgress?.(data.verified, data.total); return; }
    if (data.kind === 'ready') { ready(data.model); return; }
    if (data.kind === 'fitted') {
      if (port?.scope?.mode === 'collect' && port.scope.runId === data.runId) port.reply?.(data);
      return;
    }
    if (!track || track.readyState !== 'live') { lost(); return; }
    if (data.kind === 'estimate' && mode === 'deferred') {
      const frame = credits.find(data.time);
      if (!frame) return; // Cancelled or replaced batch.
      credits.complete(data.time);
      deliver(frame, data); return;
    }
    if (data.kind !== 'prepared' && data.kind !== 'estimate') throw new Error('Unexpected worker response');
    if (!pending || (data.time !== undefined && data.time !== pending.time)) throw new Error('Unmatched worker response');
    const frame = pending; pending = undefined;
    watch(10000, 'Camera frames');
    if (data.kind === 'prepared') acknowledge(frame, data); else deliver(frame, data);
  }
  function submit(frame: Pending, image: Capture['image'], transfer: Transferable[]) {
    if (life.aborted || frame !== pending || (frame.batch && !credits.find(frame.time))) {
      if ('close' in image) image.close();
      if (frame === pending) pending = undefined;
      return;
    }
    const { time, view, scope, batch } = frame;
    try { transport.post({ kind: 'frame', image, time, view, scope, ...(batch !== undefined && { batch }) }, transfer); }
    catch (error) { if ('close' in image) image.close(); fail(error); }
  }
  function capture(tick: Tick) {
    if (life.aborted) return;
    if (!track || track.readyState !== 'live') { lost(); return; }
    if (tick.fallback) callbackFrames++;
    missedCallbacks += tick.gaps;
    width = video.videoWidth; height = video.videoHeight;
    const scope = port?.scope ?? null;
    const buffered = mode === 'deferred' && scope && scope.mode !== 'live';
    if (mode === 'deferred') {
      if (buffered && credits.draining) { watch(10000, 'Camera frames'); return; }
      if (tick.time < nextDue) { sampledOut++; return; }
    }
    if (pending) { busyDrops++; return; }
    const frame: Pending = { ...tick, view: currentView(), scope };
    if (mode === 'deferred') {
      const interval = 1000 / policy.deferredHz;
      // Preserve the sampling grid across normal callback jitter. After a
      // stall begin a new interval rather than admitting a catch-up burst.
      nextDue = (!nextDue || tick.time - nextDue > interval / 2 ? tick.time : nextDue) + interval;
      frame.batch = buffered ? credits.batch : 0;
      if (buffered) {
        if (credits.full) {
          dropped++; watch(10000, 'Camera frames');
          deliver(frame, { kind: 'estimate', time: frame.time, estimate: { state: 'missing', reason: 'dropped', pose: null } });
          return;
        }
        credits.admit(frame); peakPending = Math.max(peakPending, credits.size);
      }
    }
    pending = frame;
    watch(10000, 'Frame processing');
    if (useCanvas) {
      canvas ??= document.createElement('canvas');
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('No video canvas available');
      try {
        ctx.drawImage(video, 0, 0, width, height);
        if (transport.execution === 'main') submit(frame, canvas, []);
        else { const image = ctx.getImageData(0, 0, width, height); submit(frame, image, [image.data.buffer]); }
      } finally { ctx.clearRect(0, 0, width, height); }
    } else {
      const rejected = () => {
        if (life.aborted || pending !== frame) return;
        // Never label a later canvas snapshot with this failed capture's time.
        pending = undefined; useCanvas = true;
        if (mode === 'deferred' && (!frame.batch || !credits.find(frame.time))) return;
        if (frame.batch) { credits.complete(frame.time); credits.submitted(frame.batch); }
        dropped++;
        deliver(frame, { kind: 'estimate', time: frame.time, estimate: { state: 'missing', reason: 'dropped', pose: null } });
      };
      try { void createImageBitmap(video).then(image => submit(frame, image, [image]), rejected).catch(fail); }
      catch { rejected(); }
    }
  }

  const hide = () => close('hidden');
  signal?.addEventListener('abort', cancel, { once: true });
  window.addEventListener('pagehide', hide, { signal: life });
  document.addEventListener('visibilitychange', () => { if (document.hidden) hide(); }, { signal: life });
  const checkVisual = () => { try { requireUnzoomedView(); } catch (error) { fail(error); } };
  window.visualViewport?.addEventListener('resize', checkVisual, { signal: life });
  window.visualViewport?.addEventListener('scroll', checkVisual, { signal: life });
  const untilClosed = <T>(work: Promise<T>): Promise<T> => Promise.race([work, closed.then(() => { throw life.reason; })]);
  try {
    const loaded = new Promise<ModelIdentity>(resolve => { ready = resolve; });
    watch(assetOrigin ? 240000 : 90000, 'Model setup');
    transport.start(); onStage?.('loading');
    const model = await untilClosed(loaded);
    clearTimeout(timeout); life.throwIfAborted();
    onStage?.('permission');
    const lease = await acquireCamera(camera, request => navigator.mediaDevices.getUserMedia(request), life);
    life.throwIfAborted();
    track = lease.video;
    track.addEventListener('ended', lost, { signal: life });
    if (track.readyState !== 'live') lost();
    life.throwIfAborted(); onStage?.('starting'); life.throwIfAborted();
    video.muted = true; video.playsInline = true;
    // Keep the video rendered for engines which stop callbacks on detached elements.
    if (document.body) {
      const holder = document.createElement('div');
      Object.assign(holder.style, { position: 'fixed', top: '0', left: '0', width: '2px', height: '2px', overflow: 'hidden', opacity: '0', pointerEvents: 'none' });
      holder.setAttribute('aria-hidden', 'true'); video.width = video.height = 2;
      holder.attachShadow({ mode: 'closed' }).append(video); document.body.append(holder);
      life.addEventListener('abort', () => holder.remove(), { once: true });
    }
    video.srcObject = new MediaStream([lease.video]);
    watch(15000, 'Video playback'); await untilClosed(video.play()); life.throwIfAborted();
    started = performance.now(); watch(10000, 'First frame');
    stopVideo = watchVideo(video, capture, fail);
    if (probe) {
      onStage?.('measuring'); life.throwIfAborted();
      probeTimeout = window.setTimeout(() => fail(new Error('Not enough clear face readings for a device check. Try again in even light.')), 20000);
      await untilClosed(new Promise<void>(resolve => { measured = resolve; }));
      life.throwIfAborted(); started = performance.now();
      callbackFrames = missedCallbacks = busyDrops = dropped = 0;
    }
    return {
      sessionId, model: Object.freeze(model), accelerator, mode, device, closed, stats,
      onFrame(cb) { life.throwIfAborted(); listeners.add(cb); return () => { listeners.delete(cb); }; },
      async dispose() { close('disposed'); await transport.dispose(); },
    };
  } catch (error) { fail(error); throw error; }
}
