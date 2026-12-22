// Repository-only provider and replay invariants. There is no second SDK factory.
import { bindModel, type BackendSession, type FrozenReader, type ModelProvider, type ReplayFit, type ReplayStore, type TrackingBackend } from './backend.js';
import type { CalibrationObservation, RejectedObservation, ValidationTarget, Disposable } from '@bigspinai/bullseye';
import type { ReplayRef } from './replay.js';

interface RayEngine extends Disposable { infer(eyes: Uint8Array): Promise<Float32Array> }
declare const rays: TrackingBackend<RayEngine>;
declare const correct: ModelProvider<RayEngine>;
declare const embeddings: ModelProvider<{ embed: () => Promise<Float32Array>; dispose: () => Promise<void> }>;
bindModel(rays, correct);
// @ts-expect-error Embeddings are not a ray engine.
bindModel(rays, embeddings);

declare const backend: BackendSession<'camera'>;
declare const signal: AbortSignal;
declare const candidate: CalibrationObservation;
declare const rejected: RejectedObservation;
declare const heldOut: ValidationTarget;
backend.admit(candidate, signal);
// @ts-expect-error Rejected observations cannot be admitted.
backend.admit(rejected, signal);
// @ts-expect-error A validation label is never a training observation.
backend.admit({ ...candidate, purpose: 'validation' }, signal);
declare const reader: FrozenReader;
// @ts-expect-error The frozen reader has no training operation.
reader.admit(candidate, signal);
// @ts-expect-error The reader cannot replace the fit.
reader.fit.revision++;
// @ts-expect-error The predictor never receives the answer key.
reader.read(heldOut, signal);

declare const training: ReplayRef<'training'>;
declare const exam: ReplayRef<'held-out'>;
declare const store: ReplayStore<'camera'>;
declare const fit: ReplayFit<'camera'>;
const strategy = { method: 'ridge', personalization: 'none' } as const;
store.fitPrefix(training, 5000, strategy, signal);
fit.project(exam, signal);
// @ts-expect-error Never train on the exam partition.
store.fitPrefix(exam, 5000, strategy, signal);
// @ts-expect-error Do not score training windows.
fit.project(training, signal);
// @ts-expect-error Replay fits cannot become live fits.
fit.activate(signal);
// @ts-expect-error Keep validation answers out of the store.
store.sealExam(reader.fit, [heldOut]);
