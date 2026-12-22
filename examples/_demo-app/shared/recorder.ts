// Record a tracker's streams to JSON, and play a recording back as a tracker.
// A recording holds positions and timings only: no pixels. It is saved only when the
// visitor presses Save, as a file on their own machine.
import { Streams } from './emitter';
import type {
  BlinkEvent, CalibrationOutcome, EyesMoved, GazeGap, GazeSample, HeadPose, Tracker, TrackerState, TrackerStats,
} from './types';

export type RecordedEvent =
  | ({ k: 'gaze' } & GazeSample)
  | ({ k: 'gap' } & GazeGap)
  | ({ k: 'blink' } & BlinkEvent)
  | ({ k: 'head' } & HeadPose)
  | ({ k: 'moved' } & EyesMoved);

export interface Recording {
  format: 'bullseye-gallery-recording-v1';
  source: Tracker['kind'];
  viewport: { width: number; height: number };
  accuracyPx: number | null;
  worstPx: number | null;
  pxPerMm: number;
  /** Events in arrival order; `at` is the arrival time in ms from the start of the recording. */
  events: (RecordedEvent & { at: number })[];
}

export interface Recorder {
  stop(): Recording;
  count(): number;
}

export function startRecording(tracker: Tracker): Recorder {
  const began = performance.now();
  const events: Recording['events'] = [];
  const at = () => performance.now() - began;
  // Capture times are stored relative to the start too, so a replay can rebase them.
  const offs = [
    tracker.onGaze(e => events.push({ k: 'gaze', ...e, t: e.t - began, at: at() })),
    tracker.onGazeGap(e => events.push({ k: 'gap', ...e, t: e.t - began, at: at() })),
    tracker.onBlink(e => events.push({ k: 'blink', ...e, t: e.t - began, at: at() })),
    tracker.onHead(e => events.push({ k: 'head', ...e, t: e.t - began, at: at() })),
    tracker.onEyesMoved(e => events.push({ k: 'moved', ...e, t: e.t - began, at: at() })),
  ];
  return {
    count: () => events.length,
    stop() {
      offs.forEach(off => off());
      return {
        format: 'bullseye-gallery-recording-v1',
        source: tracker.kind,
        viewport: { width: innerWidth, height: innerHeight },
        accuracyPx: tracker.accuracyPx(),
        worstPx: tracker.worstPx(),
        pxPerMm: tracker.pxPerMm(),
        events,
      };
    },
  };
}

export function saveRecording(recording: Recording, name = 'session'): void {
  const blob = new Blob([JSON.stringify(recording)], { type: 'application/json' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${name}.json` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** Deliver a recording's events through `streams`, given a clock. Used by the replay tracker and by tests. */
export class ReplayCore {
  readonly streams = new Streams();
  private index = 0;
  private origin: number | null = null;
  constructor(readonly recording: Recording) {}

  get done(): boolean {
    return this.index >= this.recording.events.length;
  }

  tick(now: number): void {
    this.origin ??= now;
    const elapsed = now - this.origin;
    const events = this.recording.events;
    while (this.index < events.length && events[this.index]!.at <= elapsed) {
      const { k, at: _at, ...rest } = events[this.index++]!;
      const event = { ...rest, t: rest.t + this.origin };
      if (k === 'gaze') this.streams.gaze.emit(event as GazeSample);
      else if (k === 'gap') this.streams.gap.emit(event as GazeGap);
      else if (k === 'blink') this.streams.blink.emit(event as BlinkEvent);
      else if (k === 'head') this.streams.head.emit(event as HeadPose);
      else this.streams.eyesMoved.emit(event as EyesMoved);
    }
  }
}

export async function loadRecording(url: string): Promise<Recording> {
  const target = new URL(url, location.href);
  if (target.origin !== location.origin) throw new Error('Recordings are loaded from this site only.');
  const data = (await (await fetch(target)).json()) as Recording;
  if (data.format !== 'bullseye-gallery-recording-v1') throw new Error('Not a recording from these demos.');
  return data;
}

export function createReplay(recording: Recording): Tracker {
  const core = new ReplayCore(recording);
  let state: TrackerState = 'idle';
  let raf = 0;
  const setState = (next: TrackerState) => {
    if (next === state) return;
    state = next;
    core.streams.state.emit(next);
  };
  const stats = (): TrackerStats => ({
    isolated: globalThis.crossOriginIsolated === true, cpuThreads: null, processed: null, points: null,
    busyDrops: null, faceFrames: null, faceInferMs: null, faceClock: null, video: null, packageVersion: null, lids: null, blinkSource: 'recording',
  });
  return {
    kind: 'replay',
    label: `Replay of a recorded ${recording.source} session`,
    state: () => state,
    endedBecause: () => (state === 'ended' ? 'The recording finished.' : null),
    async start() {
      const loop = () => {
        core.tick(performance.now());
        if (core.done) return setState('ended');
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
      setState(recording.accuracyPx === null ? 'ready' : 'tracking');
    },
    stop() {
      cancelAnimationFrame(raf);
      setState('ended');
    },
    async calibrate(): Promise<CalibrationOutcome> {
      return recording.accuracyPx === null
        ? { ok: false, step: 'calibrate', reason: 'This recording was made without calibration.' }
        : { ok: true, medianPx: recording.accuracyPx, worstPx: recording.worstPx ?? recording.accuracyPx };
    },
    ...core.streams.api,
    accuracyPx: () => recording.accuracyPx,
    worstPx: () => recording.worstPx,
    pxPerMm: () => recording.pxPerMm,
    stats,
  };
}
