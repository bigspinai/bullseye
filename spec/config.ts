import type { Delivery, NonEmpty, Source, Versioned } from '../src/gaze.js';
export interface GameRequirements { feedback: 'none' | 'relative' | 'position' | 'live'; headPose: boolean }
export interface FitStrategy { method: 'ridge' | 'hierbayes' | 'hybrid' | `custom:${string}`; personalization: 'none' | 'lora' | 'background-lora' }

/** Hash the complete manifest, including weights, preprocessing, geometry and population prior. */
export interface ModelIdentity extends Versioned {
  readonly format: string;
  readonly manifestSha256: string;
}

export type Accelerator = 'wasm' | 'webgpu' | 'cpu';

/** Each entry is one tested combination. Never infer support from independent lists of flags. */
export type Pipeline = Delivery &
  FitStrategy & {
    readonly accelerator: Accelerator;
    readonly headPose: boolean;
    readonly startup: 'none' | 'direction' | 'position';
    readonly replay: boolean;
  };

export interface BackendDescriptor<S extends Source = 'camera'> extends Versioned {
  readonly source: S;
  readonly model: ModelIdentity;
  /** Ordered by preference. Re-check after device probing, before running a game. */
  readonly pipelines: NonEmpty<Pipeline>;
}

export type ProcessingOptions = { readonly accelerator?: Accelerator | 'auto' } & (
  | { readonly processing: 'live'; readonly filter?: 'raw' | 'causal' }
  | { readonly processing?: 'auto' | 'deferred'; readonly filter?: Delivery['filter'] }
);

export type PipelineRequest = ProcessingOptions &
  Partial<FitStrategy> & {
    readonly source: Source;
    readonly replay?: 'off' | 'session-memory';
  };

export type Incompatibility =
  | 'wrong-source'
  | 'needs-live'
  | 'needs-pose'
  | 'needs-direction'
  | 'needs-position'
  | 'unsupported-processing'
  | 'unsupported-filter'
  | 'unsupported-accelerator'
  | 'unsupported-method'
  | 'unsupported-personalization'
  | 'unsupported-replay';

export type Preflight =
  | { readonly ok: true; readonly pipeline: Pipeline }
  | { readonly ok: false; readonly reason: Incompatibility };

/** Pure: no permission prompt, model load, simulated fallback or implicit personalization. */
export function preflight(
  backend: BackendDescriptor<Source>,
  game: GameRequirements,
  request: PipelineRequest,
): Preflight {
  if (backend.source !== request.source) return { ok: false, reason: 'wrong-source' };
  const { processing = 'auto', accelerator = 'auto', filter, method, personalization = 'none' } = request;
  const checks: [Incompatibility, (p: Pipeline) => boolean][] = [
    ['unsupported-processing', (p) => (p.processing === 'live' || p.processing === 'deferred') &&
      (processing === 'auto' || processing === p.processing)],
    ['needs-live', (p) => game.feedback === 'none' || p.processing === 'live'],
    ['needs-pose', (p) => typeof p.headPose === 'boolean' && (!game.headPose || p.headPose)],
    [
      'needs-direction',
      (p) => p.startup === 'direction' || p.startup === 'position' || (p.startup === 'none' && game.feedback !== 'relative'),
    ],
    ['needs-position', (p) => game.feedback !== 'position' || p.startup === 'position'],
    // JavaScript adapters can supply combinations the type system forbids.
    ['unsupported-filter', (p) => (p.filter === 'raw' || p.filter === 'causal' ||
      (p.processing === 'deferred' && p.filter === 'hindsight')) && (filter === undefined || filter === p.filter)],
    ['unsupported-accelerator', (p) => ['cpu', 'wasm', 'webgpu'].includes(p.accelerator) && (accelerator === 'auto' || accelerator === p.accelerator)],
    ['unsupported-method', (p) => typeof p.method === 'string' && (['ridge', 'hierbayes', 'hybrid'].includes(p.method) || /^custom:.+/.test(p.method)) && (method === undefined || method === p.method)],
    ['unsupported-personalization', (p) => personalization === p.personalization],
    ['unsupported-replay', (p) => typeof p.replay === 'boolean' && (request.replay !== 'session-memory' || p.replay)],
  ];
  let candidates: readonly Pipeline[] = backend.pipelines;
  for (const [reason, matches] of checks) {
    candidates = candidates.filter(matches);
    if (candidates.length === 0) return { ok: false, reason };
  }
  const pipeline = candidates[0];
  return pipeline ? { ok: true, pipeline } : { ok: false, reason: 'unsupported-processing' };
}
