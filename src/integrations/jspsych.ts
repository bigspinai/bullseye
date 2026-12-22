import { openTracker, type Tracker, type PersonalOptions, type ValidationEvidence, type TrackerOptions } from '../tracker/open.js';
import type { TrialData, TrialRecording, TrialOptions } from '../recording/trial.js';
import { sdkVersion } from '../version.js';

/** jsPsych 8's public surface used here. No runtime dependency on jsPsych in
 * the main SDK, no camera on module import or extension initialization. */
export interface Host {
  getDisplayElement(): HTMLElement;
  abortExperiment(message?: string, data?: object): void;
}
export interface Rect { x: number; y: number; left: number; top: number; width: number; height: number; right: number; bottom: number }
export interface TrialColumns {
  /** Opt in to the common Saccade.js data/target column names, not a claim of identical predictions. */
  readonly columns?: 'bullseye' | 'saccade';
  readonly round_predictions?: boolean;
  readonly drainMs?: number;
}

function columns(result: TrialData, targets: Record<string, Rect>, options: TrialColumns) {
  const meta = { engine: result.engine, model: result.model, status: result.status,
    clock: result.clock, skipped: result.skipped, missing: result.lost, durationMs: result.durationMs,
    processing: result.processing, capture: result.capture, catchUpMs: result.catchUpMs, delaysMs: result.delaysMs };
  if (options.columns !== 'saccade') return { bullseye_data: result.samples, bullseye_targets: targets, bullseye: meta };
  const round = options.round_predictions !== false;
  return {
    saccade_data: result.samples.map(({ x, y, t }) => ({ x: round ? Math.round(x) : x, y: round ? Math.round(y) : y, t: Math.round(t) })),
    saccade_targets: targets, saccade_mode: result.processing, saccade_model: result.model,
    saccade_timing: { offset_ms: null, corrected: false, trial_start: result.startMs,
      clock: result.clock === 'capture' ? 'captureTime' : result.clock === 'receive' ? 'receiveTime' : result.clock === 'callback' ? 'callback' : null,
      fps: null, dropped_frames: result.skipped + result.lost.filter(row => row.reason === 'dropped').length,
      smoothing_frames: result.smoothingFrames },
    bullseye: meta,
  };
}

/** Bind an already approved recorder or a borrowed live Saccade source to a timeline.
 * Trial params use the existing `targets: ['#selector']` convention. */
type Recorder = { record(options?: TrialOptions): TrialRecording };
export function trialExtension(source: () => Recorder, options: TrialColumns = {}) {
  const settings = { ...options };
  if (settings.round_predictions !== undefined && typeof settings.round_predictions !== 'boolean') throw new TypeError('Expected boolean round_predictions');
  if (settings.columns !== undefined && !['bullseye', 'saccade'].includes(settings.columns)) throw new TypeError('Invalid trial columns');
  return class BullsEyeExtension {
    static readonly info = { name: 'bullseye', version: sdkVersion, data: {} };
    shortTrial: TrialRecording | null = null;
    selectors: string[] = [];
    targets: Record<string, Rect> = Object.create(null);
    animation: number | null = null;
    constructor(readonly jsPsych: Pick<Host, 'getDisplayElement'>) {}
    initialize(params: Record<string, unknown> = {}) {
      // Validate synchronously: jsPsych 8 does not await extension initialization.
      if (Object.keys(params).length) throw new TypeError('Configure the extension factory, not jsPsych initialization params');
      return Promise.resolve();
    }
    on_start(params: Record<string, unknown> = {}) {
      if (this.shortTrial) throw new Error('Overlapping gaze trials');
      const selectors = params.targets ?? [];
      if (!Array.isArray(selectors) || selectors.some(s => typeof s !== 'string' || !s)) throw new TypeError('Expected CSS selectors');
      this.selectors = [...selectors];
      this.targets = Object.create(null);
    }
    on_load() {
      if (this.shortTrial) throw new Error('Gaze trial already started');
      const root = this.jsPsych.getDisplayElement();
      const readTargets = () => {
        for (const selector of this.selectors) {
          if (this.targets[selector]) continue;
          const box = root.querySelector(selector)?.getBoundingClientRect();
          if (!box || !(box.width || box.height)) continue;
          const { x, y, left, top, width, height, right, bottom } = box;
          this.targets[selector] = { x, y, left, top, width, height, right, bottom };
        }
      };
      // Also catches images whose layout box appears without a DOM mutation.
      const measure = () => {
        readTargets();
        if (this.selectors.some(s => !this.targets[s])) this.animation = requestAnimationFrame(measure);
      };
      try {
        this.shortTrial = source().record(settings.drainMs === undefined ? {} : { drainMs: settings.drainMs });
        measure();
      } catch (error) { this.shortTrial?.abort(); this.shortTrial = null; throw error; }
    }
    async on_finish() {
      if (this.animation !== null) cancelAnimationFrame(this.animation);
      this.animation = null;
      const recording = this.shortTrial, targets = this.targets;
      this.shortTrial = null;
      if (!recording) throw new Error('No loaded gaze trial');
      return columns(await recording.finish(), targets, settings);
    }
  };
}

export interface StudyOptions extends TrialColumns {
  readonly camera?: Omit<TrackerOptions, 'accept'>;
  readonly calibration?: Pick<PersonalOptions, 'preset' | 'game' | 'budgetMs'>;
  /** Set the study acceptance rule before starting. A failed or empty check
   * never passes implicitly. No per-frame data is written during setup. */
  readonly accept: (report: ValidationEvidence) => boolean;
  /** Calibrate-and-check rounds before setup gives up (default 3). Between
   * rounds the person sees short tips and a Try again button. */
  readonly attempts?: number;
}

/** Why one setup round ended, in order, in `bullseye_attempt_outcomes`. */
export type AttemptOutcome = 'accepted' | 'no-face' | 'calibration-failed' | 'validation-interrupted' | 'validation-rejected';

const tipsText = {
  title: 'Let’s try that again',
  intro: 'The camera needs a clearer view of your eyes. Before you try again:',
  tips: ['Add light in front of you, so your face is evenly lit.', 'Sit about an arm’s length from the screen.',
    'If you wear glasses, tilt the screen slightly to avoid glare on the lenses.', 'Keep your head still and follow the dots with your eyes.'],
  button: 'Try again',
};

// Resolves on Try again; rejects if the experiment stops or the camera closes first.
function showTips(display: HTMLElement, attempt: number, attempts: number, signal: AbortSignal, closed: Promise<unknown>) {
  const panel = document.createElement('section');
  panel.className = 'bullseye-retry';
  panel.setAttribute('aria-labelledby', 'bullseye-retry-title');
  const title = Object.assign(document.createElement('h2'), { id: 'bullseye-retry-title', textContent: tipsText.title });
  const list = document.createElement('ul');
  list.append(...tipsText.tips.map(tip => Object.assign(document.createElement('li'), { textContent: tip })));
  const count = Object.assign(document.createElement('p'), { className: 'bullseye-retry-count', textContent: `Attempt ${attempt + 1} of ${attempts}` });
  const button = Object.assign(document.createElement('button'), { type: 'button', className: 'jspsych-btn bullseye-retry-button', textContent: tipsText.button });
  panel.append(title, Object.assign(document.createElement('p'), { textContent: tipsText.intro }), list, count, button);
  display.append(panel);
  button.focus();
  const done = new AbortController();
  return new Promise<void>((resolve, reject) => {
    const stopped = () => reject(signal.reason ?? new Error('Stopped'));
    if (signal.aborted) return stopped();
    signal.addEventListener('abort', stopped, { once: true, signal: done.signal });
    void closed.then(() => reject(new Error('Camera closed during setup')));
    button.addEventListener('click', () => resolve(), { once: true, signal: done.signal });
  }).finally(() => { done.abort(); panel.remove(); });
}

/** One kit per experiment. Use setup after your consent trial, attach the
 * extension only to measurement trials, and dispose in a finally block. */
export function createJsPsych(options: StudyOptions) {
  if (typeof options.accept !== 'function') throw new TypeError('Supply an explicit validation rule');
  for (const name of Object.keys(options)) {
    if (!['camera', 'calibration', 'accept', 'attempts', 'columns', 'round_predictions', 'drainMs'].includes(name)) {
      throw new TypeError(`Unsupported jsPsych setup option: ${name}`);
    }
  }
  if (options.camera && 'accept' in options.camera) throw new TypeError('Supply one validation rule at the top level');
  const { accept, attempts = 3 } = options;
  if (!Number.isInteger(attempts) || attempts < 1) throw new TypeError('Expected attempts to be a whole number of at least 1');
  const calibration = { ...options.calibration };
  const controller = new AbortController();
  const outer = options.camera?.signal;
  const { signal } = controller;
  if (outer?.aborted) controller.abort(outer.reason);
  else outer?.addEventListener('abort', () => controller.abort(outer.reason), { once: true, signal });
  const camera = { ...options.camera, signal, accept };
  let tracker: Tracker | null = null;
  let source: Recorder | null = null;
  let opening = false;
  const dispose = async () => {
    controller.abort(); source = null;
    await tracker?.dispose(); tracker = null;
  };
  const extension = trialExtension(() => {
    if (!source) throw new Error('Run the BullsEye setup trial first');
    return source;
  }, options);
  class Setup {
    static readonly info = { name: 'bullseye-setup', version: sdkVersion, parameters: {}, data: {} };
    constructor(readonly jsPsych: Host) {}
    async trial(display: HTMLElement, _params: unknown, onLoad?: () => void) {
      if (opening || tracker || signal.aborted) throw new Error('Setup is single-use');
      opening = true;
      const stop = document.createElement('button');
      stop.type = 'button'; stop.textContent = 'Stop camera'; stop.className = 'bullseye-stop';
      Object.assign(stop.style, { position: 'fixed', right: '12px', bottom: '12px', zIndex: '2147483647' });
      stop.onclick = () => controller.abort();
      display.append(stop);
      const outcomes: AttemptOutcome[] = [];
      const tally = () => ({ bullseye_attempts: outcomes.length, bullseye_attempt_outcomes: [...outcomes] });
      try {
        onLoad?.();
        tracker = await openTracker(camera);
        const live = tracker;
        let closed = false;
        void live.closed.then(() => { closed = true; });
        // A browser can resolve video.play() before its first inference. Do
        // not start a target window while the camera is still warming up.
        const faceSeen = () => new Promise<boolean>((resolve, reject) => {
          const timer = setTimeout(() => finish(false), 15000);
          const off = live.onSignal(frame => { if (frame.state === 'uncalibrated') finish(true); });
          function finish(seen: boolean, error?: Error) {
            off(); clearTimeout(timer);
            if (error) reject(error); else resolve(seen);
          }
          void live.closed.then(() => finish(false, new Error('Camera closed during setup')));
        });
        // Retry only what a person can fix: their own Cancel, the time budget or a
        // moved window. Anything else is a bug or a dead camera and must surface.
        const environmental = /^(Display or camera changed|Personal fit timed out|Expected the current personal fit)/;
        const retryable = (error: unknown) => !signal.aborted && !closed &&
          (error instanceof DOMException ? ['AbortError', 'TimeoutError'].includes(error.name) : error instanceof Error && environmental.test(error.message));
        // Interrupted rounds return normally; a Stop must not be recorded as a failed round.
        const halted = () => {
          if (signal.aborted || closed) throw signal.reason ?? new Error('Camera closed during setup');
        };
        for (;;) {
          const seen = await faceSeen();
          halted();
          if (!seen) outcomes.push('no-face');
          else {
            const result = await live.calibrate({ ...calibration, signal }).catch(error => {
              if (retryable(error)) return null;
              throw error;
            });
            halted();
            if (result?.status !== 'calibrated') outcomes.push('calibration-failed');
            else {
              const check = await live.validate(result.fit, { signal }).catch(error => {
                if (retryable(error)) return null;
                throw error;
              });
              halted();
              if (!check || check.interrupted) outcomes.push('validation-interrupted');
              else if (check.accepted && check.accuracy.status === 'measured') {
                outcomes.push('accepted');
                source = { record: options => live.record(result.fit, options) };
                return { bullseye_setup: 'accepted', bullseye_validation_px: check.accuracy.cssPx,
                  bullseye_measured: check.outcomes.filter(o => o.status === 'measured').length,
                  bullseye_mode: live.mode, bullseye_device: live.device, bullseye_execution: live.stats().execution,
                  bullseye_model: `${live.model.id}:${live.model.manifestSha256}`, ...tally() };
              } else outcomes.push('validation-rejected');
            }
          }
          if (outcomes.length >= attempts) throw new Error('Setup attempts used up');
          await showTips(display, outcomes.length, attempts, signal, live.closed);
        }
      } catch (error) {
        const reason = signal.aborted ? 'cancelled' : error instanceof DOMException && error.name === 'NotAllowedError' ? 'permission-denied' : 'failed';
        await dispose();
        const result = { bullseye_setup: reason, ...tally() };
        this.jsPsych.abortExperiment('Eye tracking could not continue. The camera has stopped.', result);
        return result;
      } finally { stop.remove(); opening = false; }
    }
  }
  return { extension, setup: Setup, dispose };
}
