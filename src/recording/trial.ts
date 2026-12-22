import type { MissingReason, ScreenPoint, Subscribe } from '../gaze.js';

/** Internal, coordinate-only boundary. Camera frames and features never enter a trial. */
export type Reading = {
  readonly capturedAtMs: number;
  readonly availableAtMs: number;
  readonly clock: 'capture' | 'presentation' | 'receive' | 'callback';
  readonly skipped: number;
  readonly frameId?: number;
} & ({ readonly state: 'measured' } & ScreenPoint | { readonly state: 'missing'; readonly reason: MissingReason });

export interface TrialSource {
  readonly engine: 'bullseye' | 'saccade';
  readonly model: string;
  readonly smoothingFrames: number;
  readonly active: () => boolean;
  readonly subscribe: Subscribe<Reading>;
}
export type TrialSample = ScreenPoint & { readonly t: number };
export interface TrialData {
  readonly processing: 'live' | 'deferred';
  readonly delaysMs: readonly number[];
  readonly catchUpMs: number;
  /** Snapshot at the stimulus boundary, not after processing catches up. */
  readonly capture?: { sampledOut: number; busy: number; presentationGaps: number };
  readonly engine: TrialSource['engine'];
  readonly model: string;
  readonly status: 'complete' | 'interrupted';
  readonly startMs: number;
  readonly durationMs: number;
  readonly samples: readonly TrialSample[];
  readonly lost: readonly { readonly t: number; readonly reason: MissingReason }[];
  /** Missed frames only. Intentional exclusions and explicit lost rows are separate. */
  readonly skipped: number;
  readonly clock: Reading['clock'] | 'mixed' | null;
  readonly smoothingFrames: number;
}
export interface TrialOptions {
  /** Freeze the stimulus transform at trial start. Not for scrolling elements. */
  readonly element?: Element;
  readonly targetWidth?: number;
  readonly drainMs?: number;
  readonly signal?: AbortSignal;
}
export interface TrialRecording {
  readonly finish: () => Promise<TrialData>;
  readonly abort: () => void;
}

function transform({ element, targetWidth }: TrialOptions) {
  const rect = element?.getBoundingClientRect();
  if (rect && (![rect.left, rect.top, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0)) {
    throw new RangeError('Stimulus must have a visible layout box');
  }
  if (targetWidth !== undefined && (!rect || !Number.isFinite(targetWidth) || targetWidth <= 0)) {
    throw new RangeError('A positive target width requires a measured stimulus');
  }
  const left = rect?.left ?? 0, top = rect?.top ?? 0;
  const scale = rect && targetWidth ? targetWidth / rect.width : 1;
  return (t: number, x: number, y: number) => ({ t, x: (x - left) * scale, y: (y - top) * scale });
}

interface Boundary {
  readonly signal: AbortSignal;
  readonly source?: TrialSource;
  /** Only deferred batches need an explicit worker barrier. */
  drain?(): Promise<boolean>;
  counters?(): NonNullable<TrialData['capture']>;
  cancel(): void;
  end(): void;
}

/** One clock, half-open interval and loss ledger for every recording mode. */
export function bufferedTrial(model: string, options: TrialOptions, boundary: Boundary) {
  boundary.signal.throwIfAborted();
  const deferred = !!boundary.drain;
  const drainMs = options.drainMs ?? 500;
  if (!Number.isFinite(drainMs) || drainMs < 0 || (!deferred && drainMs > 5000)) throw new RangeError('Invalid drain duration');
  const project = transform(options);
  const rows: Reading[] = [];
  const startMs = performance.now();
  let end = Infinity, settled = false, last = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let capture: TrialData['capture'];
  function seal() {
    if (end !== Infinity) return;
    end = performance.now(); capture = boundary.counters?.();
  }
  let resolve!: (result: TrialData) => void;
  const promise = new Promise<TrialData>(done => { resolve = done; });
  function receive(row: Reading) {
    if (settled) return;
    const at = row.capturedAtMs;
    if (!Number.isFinite(at) || !Number.isFinite(row.availableAtMs) || row.availableAtMs < at || at < startMs) return;
    if (!deferred && at <= last) return;
    if (at >= end) { if (!deferred) close(true); return; }
    last = at;
    rows.push(row);
  }
  function close(complete: boolean) {
    if (settled) return;
    settled = true; clearTimeout(timer);
    boundary.signal.removeEventListener('abort', abort);
    if (boundary.source && !boundary.source.active()) complete = false;
    boundary.end();
    const samples: TrialSample[] = [], delaysMs: number[] = [], lost: { t: number; reason: MissingReason }[] = [];
    let clock: TrialData['clock'] = null, previous: Reading | undefined, observedGaps = 0;
    // Missing signals can be known before an earlier prediction arrives.
    if (deferred) rows.sort((a, b) => a.capturedAtMs - b.capturedAtMs);
    for (const row of rows) {
      if (row.capturedAtMs >= end) continue;
      const t = row.capturedAtMs - startMs;
      if (previous) observedGaps += row.frameId !== undefined && previous.frameId !== undefined
        ? Math.max(0, row.frameId - previous.frameId - 1) : row.skipped;
      previous = row;
      clock = !clock || clock === row.clock ? row.clock : 'mixed';
      if (row.state === 'missing') {
        lost.push({ t, reason: row.reason });
        if (row.reason === 'dropped') complete = false;
      } else if (Number.isFinite(row.x) && Number.isFinite(row.y)) {
        samples.push(project(t, row.x, row.y));
        delaysMs.push(row.availableAtMs - row.capturedAtMs);
      } else lost.push({ t, reason: 'low-quality' });
    }
    rows.length = 0;
    // An ID gap can include planned sampling. The camera counters partition
    // these events directly, including exclusions at the edges of the trial.
    const skipped = capture ? capture.busy + capture.presentationGaps : observedGaps;
    resolve({ processing: deferred ? 'deferred' : 'live', engine: boundary.source?.engine ?? 'bullseye', model,
      smoothingFrames: boundary.source?.smoothingFrames ?? 1, clock, skipped, delaysMs, ...(capture && { capture }),
      status: complete ? 'complete' : 'interrupted', samples, lost, startMs, durationMs: end - startMs,
      catchUpMs: Math.max(0, performance.now() - end) });
  }
  function abort() {
    if (settled) return;
    seal(); boundary.cancel(); close(false);
  }
  boundary.signal.addEventListener('abort', abort, { once: true });
  const recording: TrialRecording = {
    abort,
    finish() {
      if (end === Infinity) {
        seal();
        if (boundary.drain) boundary.drain().then(close, abort);
        else if (!drainMs || (boundary.source && !boundary.source.active())) close(true);
        else timer = setTimeout(() => close(true), drainMs);
      }
      return promise;
    },
  };
  return { recording, receive };
}

/** Adapter for an already running third-party source. BullsEye uses the same
 * ledger directly and never needs to subscribe to its own public events. */
export function recordTrial(source: TrialSource, options: TrialOptions = {}): TrialRecording {
  if (!source.active()) throw new Error('No active live fit');
  let off: (() => void) | undefined, closed = false;
  const trial = bufferedTrial(source.model, options, {
    signal: options.signal ?? new AbortController().signal, source,
    cancel() {}, end() { closed = true; off?.(); },
  });
  try {
    off = source.subscribe(row => { if (!source.active()) trial.recording.abort(); else trial.receive(row); });
    if (closed) off();
  } catch (error) { trial.recording.abort(); throw error; }
  return trial.recording;
}
