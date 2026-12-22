import type { FitStrategy } from './config.js';
import type { NonEmpty, Source } from '../src/gaze.js';
import type { PrivacyPolicy } from '../src/lifecycle.js';

/** In-memory handles, not raw data. The session checks ownership, pairing, geometry and expiry. */
export interface ReplayRef<P extends 'training' | 'held-out', S extends Source = 'camera'> {
  readonly purpose: P;
  readonly source: S;
  readonly sessionId: string;
  readonly runId: string;
  readonly recordingId: string;
}

export interface BenchmarkRequest<S extends Source = 'camera'> {
  readonly training: ReplayRef<'training', S>;
  readonly exam: ReplayRef<'held-out', S>;
  /** Increasing offsets from game start. Only use evidence available by each cutoff. */
  readonly checkpointsMs: NonEmpty<number>;
  readonly strategies: NonEmpty<FitStrategy>;
  readonly signal?: AbortSignal;
}

/** Check the public envelope only. The private store must still look up both handles and verify expiry. */
export function assertReplayRequest<S extends Source>(
  session: { readonly source: S; readonly sessionId: string; readonly privacy: PrivacyPolicy },
  request: BenchmarkRequest<NoInfer<S>>,
): void {
  request.signal?.throwIfAborted();
  if (session.privacy.replay !== 'session-memory') throw new Error('Replay was not enabled before capture');
  const { training, exam, checkpointsMs, strategies } = request;
  if (
    training.purpose !== 'training' ||
    exam.purpose !== 'held-out' ||
    !training.recordingId ||
    !exam.recordingId ||
    training.recordingId === exam.recordingId ||
    training.sessionId !== session.sessionId ||
    exam.sessionId !== session.sessionId ||
    training.source !== session.source ||
    exam.source !== session.source ||
    !training.runId ||
    training.runId !== exam.runId
  ) {
    throw new TypeError('Expected separate training and exam recordings from one run in this session');
  }
  if (!strategies.length || !checkpointsMs.length) throw new RangeError('Empty benchmark plan');
  let previous = -1;
  for (const t of checkpointsMs) {
    if (!Number.isFinite(t) || t < 0 || t <= previous) {
      throw new RangeError('Checkpoints must be finite, nonnegative and strictly increasing');
    }
    previous = t;
  }
}
