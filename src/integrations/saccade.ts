import { recordTrial, type Reading, type TrialSource, type TrialOptions, type TrialRecording } from '../recording/trial.js';

/** Structural subset of @saccadejs/core 1.0.0. The caller supplies the real
 * running tracker; no implicit CDN, model download or second camera. */
export interface SaccadeLive {
  readonly mode: 'live' | 'deferred';
  readonly running: boolean;
  getKernel(): Float32Array | null;
  getModelIdentity(): { sha256: string | null } | null;
  getSmoothingFrames(): number;
  onFrame(listener: (frame: {
    faceFound: boolean; gaze: { x: number; y: number } | null;
    time: { capture: number; meanCapture: number | null; emit: number; dropped: number | null;
      source: 'captureTime' | 'receiveTime' | 'callback' };
  }) => void): () => void;
}

/** Adapt live trial output only, never reinterpret a Saccade embedding or
 * calibration as a BullsEye fit. The host retains ownership and disposal. */
export function saccadeSource(tracker: SaccadeLive): { record(options?: TrialOptions): TrialRecording } {
  const fit = tracker.getKernel();
  const smoothingFrames = tracker.getSmoothingFrames();
  const { innerWidth: width, innerHeight: height, devicePixelRatio: dpr } = window;
  const active = () => tracker.running && tracker.mode === 'live' && fit !== null && tracker.getKernel() === fit &&
    tracker.getSmoothingFrames() === smoothingFrames && window.innerWidth === width && window.innerHeight === height && window.devicePixelRatio === dpr;
  if (!active()) throw new Error('Supply an already calibrated, running Saccade.js tracker in live mode');
  const sha = tracker.getModelIdentity()?.sha256;
  const model = `saccade:${sha && /^[a-f0-9]{64}$/.test(sha) ? sha : 'unverified'}`;
  const source: TrialSource = {
    engine: 'saccade', model, smoothingFrames, active,
    subscribe(receive) {
      if (!active()) throw new Error('Saccade.js fit, mode or viewport changed');
      return tracker.onFrame(({ faceFound, gaze, time }) => {
        const clock: Reading['clock'] = time.source === 'captureTime' ? 'capture' : time.source === 'receiveTime' ? 'receive' : 'callback';
        const timing = { capturedAtMs: time.meanCapture ?? time.capture, availableAtMs: time.emit, clock, skipped: time.dropped ?? 0 };
        if (!faceFound || !gaze || !Number.isFinite(gaze.x) || !Number.isFinite(gaze.y)) {
          receive({ ...timing, state: 'missing', reason: faceFound ? 'low-quality' : 'no-face' });
        } else {
          receive({ ...timing, state: 'measured', x: gaze.x * width, y: gaze.y * height });
        }
      });
    },
  };
  return { record: options => recordTrial(source, options) };
}
