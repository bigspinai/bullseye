/** Trusted adapter surface. Do not pass these values to a game or a validator. */
import type { ReplayRef } from './replay.js';
import type { CalibrationObservation, CalibrationPlan, CaptureWindow } from '../src/calibration/types.js';
import type { Accelerator, BackendDescriptor, ModelIdentity, Pipeline, FitStrategy } from './config.js';
import type {
  Clock,
  FitRevision,
  LiveFrame,
  MissingGaze,
  NonEmpty,
  ScreenPoint,
  Source,
  Subscribe,
  Versioned,
  Viewport,
  RecordedFrame,
} from '../src/gaze.js';
import type { Disposable, PrivacyPolicy } from '../src/lifecycle.js';

interface Recording<S extends Source> {
  readonly fit: FitRevision<S>;
  finish(): Promise<{ window: CaptureWindow; frames: readonly RecordedFrame<S>[] }>;
  abort(): void;
}
export interface FrozenReader<S extends Source = 'camera'> {
  readonly fit: FitRevision<S>;
  read(fromMs: number, untilMs: number, signal: AbortSignal): Promise<readonly RecordedFrame<S>[]>;
}

export interface ModelLoadContext {
  readonly signal: AbortSignal;
  readonly accelerator: Accelerator;
  readonly assets: PrivacyPolicy['assets'];
}

/** The engine interface is chosen by the backend, not forced into a common image/tensor format. */
export interface ModelProvider<Engine extends Disposable> {
  readonly identity: ModelIdentity;
  /** Verify the pinned manifest and its assets before use. The backend disposes the loaded engine. */
  readonly load: (context: ModelLoadContext) => Promise<Engine>;
}

export type BackendContext<S extends Source> = {
  readonly sessionId: string;
  readonly clock: Clock;
  readonly viewport: Viewport;
  readonly privacy: PrivacyPolicy;
  readonly pipeline: Pipeline;
  readonly signal: AbortSignal;
} & (S extends 'camera'
  ? { readonly source: 'camera'; readonly video: MediaStreamTrack }
  : { readonly source: 'simulator'; readonly video?: never });

export interface Admission {
  readonly admittedFrames: number;
  readonly rejectedFrames: number;
}

/** The session decides when to activate a new revision, including any background adaptation. */
export interface FitCandidate<S extends Source> extends Disposable {
  readonly source: S;
  readonly sessionId: string;
  readonly runId: string;
  readonly geometryId: string;
  readonly strategy: FitStrategy;
  readonly fitDurationMs: number;
  readonly activate: (signal: AbortSignal) => Promise<FitRevision<S>>;
}

/** Not a live sample: a replay has no activation or authority over the study fit. */
export type ReplayProjection = { readonly capturedAtMs: number } & (
  | { readonly state: 'projected'; readonly point: ScreenPoint }
  | MissingGaze
);

export interface ReplayFit<S extends Source> extends Disposable {
  readonly estimate: 'provisional' | 'calibrated';
  readonly admittedFrames: number;
  readonly fitDurationMs: number;
  readonly project: (exam: ReplayRef<'held-out', S>, signal: AbortSignal) => Promise<readonly ReplayProjection[]>;
}

/** Keep the answer key with the evaluator. The backend stores windows, never validation targets. */
export interface ReplayStore<S extends Source> extends Disposable {
  readonly sealTraining: (runId: string) => Promise<ReplayRef<'training', S>>;
  readonly sealExam: (fit: FitRevision<S>, windows: readonly CaptureWindow[]) => Promise<ReplayRef<'held-out', S>>;
  readonly fitPrefix: (
    training: ReplayRef<'training', S>,
    checkpointMs: number,
    strategy: FitStrategy,
    signal: AbortSignal,
  ) => Promise<ReplayFit<S>>;
}

export interface BackendSession<S extends Source> extends Disposable {
  /** The session owns the camera. Stop processing on stop; do not stop its video track. */
  readonly start: (signal: AbortSignal) => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly onFrame: Subscribe<LiveFrame<S>>;
  readonly record: (fit: FitRevision<S>, signal: AbortSignal) => Promise<Recording<S>>;
  /** A retry begins a fresh partition. An aborted run must not contaminate the next one. */
  readonly beginCalibration: (runId: string, plan: CalibrationPlan, signal: AbortSignal) => Promise<void>;
  /** Select eligible frames from the private capture buffer using the display interval. */
  readonly admit: (observation: CalibrationObservation, signal: AbortSignal) => Promise<Admission>;
  readonly fit: (strategy: FitStrategy, signal: AbortSignal) => Promise<FitCandidate<S>>;
  /** Pin the projection, personal adapter and filter state until the reader is released. */
  readonly freeze: (fit: FitRevision<S>, signal: AbortSignal) => Promise<FrozenReader<S> & Disposable>;
  /** Null unless replay is supported AND the host opted in before capture. */
  readonly replayStore: ReplayStore<S> | null;
}

export interface TrackingBackend<Engine extends Disposable, S extends Source = 'camera'> extends Versioned {
  readonly source: S;
  readonly modelFormat: string;
  readonly pipelinesFor: (model: ModelIdentity) => NonEmpty<Pipeline>;
  /** The adapter borrows video. It must release partially initialized resources on rejection or abort. */
  readonly open: (model: ModelProvider<Engine>, context: BackendContext<S>) => Promise<BackendSession<S>>;
}

/** The host and game do not need to know the backend's native engine or tensor types. */
export interface ConfiguredBackend<S extends Source = 'camera'> extends BackendDescriptor<S> {
  readonly open: (context: BackendContext<S>) => Promise<BackendSession<S>>;
}

/** Bind without touching the camera or loading weights. Reject an incompatible model before setup. */
export function bindModel<Engine extends Disposable, S extends Source>(
  backend: TrackingBackend<Engine, S>,
  model: ModelProvider<NoInfer<Engine>>,
): ConfiguredBackend<S> {
  // Snapshot the flat descriptors, not the caller's objects. A TypeScript readonly
  // view doesn't stop an adapter from reusing and mutating its own settings.
  const { id, version, format, manifestSha256 } = model.identity;
  const identity = Object.freeze({ id, version, format, manifestSha256 });
  if (backend.modelFormat !== format) {
    throw new TypeError(`Backend ${backend.id} expects ${backend.modelFormat}, got ${format}`);
  }
  if (!/^[0-9a-f]{64}$/i.test(manifestSha256)) {
    throw new TypeError('Expected a SHA-256 manifest fingerprint');
  }
  const [first, ...rest] = backend.pipelinesFor(identity);
  if (!first) throw new TypeError('No supported pipelines for this model');
  const snapshot = (pipeline: Pipeline): Pipeline => Object.freeze({ ...pipeline });
  const pipelines = Object.freeze([snapshot(first), ...rest.map(snapshot)] as const);
  const { source, id: backendId, version: backendVersion } = backend;
  const load = model.load.bind(model);
  const open = backend.open.bind(backend);

  function checkIdentity() {
    if (
      backend.id !== backendId ||
      backend.version !== backendVersion ||
      backend.source !== source ||
      backend.modelFormat !== format
    ) {
      throw new TypeError('Backend identity changed; create a new binding');
    }
    const current = model.identity;
    if (
      current.id !== id ||
      current.version !== version ||
      current.format !== format ||
      current.manifestSha256 !== manifestSha256
    ) {
      throw new TypeError('Model identity changed; create a new binding');
    }
  }

  const provider: ModelProvider<Engine> = Object.freeze({
    identity,
    async load(context: ModelLoadContext) {
      const { signal } = context;
      signal.throwIfAborted();
      checkIdentity();
      const engine = await load(context);
      try {
        signal.throwIfAborted();
        checkIdentity();
        return engine;
      } catch (error) {
        await engine.dispose();
        throw error;
      }
    },
  });

  const binding: ConfiguredBackend<S> = {
    id: backendId,
    version: backendVersion,
    source,
    model: identity,
    pipelines,
    open: async (input) => {
      // Keep the host's signal and video track live, but isolate the permission and geometry data.
      const context = { ...input };
      const { signal } = context;
      signal.throwIfAborted();
      checkIdentity();
      if (source !== context.source) throw new TypeError('Wrong source for this backend');
      // Use the exact entry returned by preflight, not a reconstructed mix of settings.
      if (!pipelines.includes(context.pipeline)) throw new TypeError('Expected a pipeline from this binding');
      if (context.privacy.replay === 'session-memory' && !context.pipeline.replay) {
        throw new TypeError('This pipeline cannot replay calibration');
      }
      const session = await open(provider, {
        ...context,
        privacy: structuredClone(context.privacy),
        viewport: structuredClone(context.viewport),
      });
      try {
        signal.throwIfAborted();
        checkIdentity();
        return session;
      } catch (error) {
        await session.dispose();
        throw error;
      }
    },
  };
  return Object.freeze(binding);
}
