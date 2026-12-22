import type { CalibrationResult, RunInfo, ValidationReport } from './report.js';
import type { CalibrationGame, CalibrationObservation, CalibrationPlan, CalibrationPreset, GameEnd, RejectedObservation } from '../calibration/types.js';
import type { FitRevision, GazeSample, LiveFrame, ScreenPoint, Subscribe, TargetPoint } from '../gaze.js';
import type { CaptureSignal, Preview, PreviewFrame, RawFrame } from './open.js';
import type { DevicePolicy, Processing } from './device.js';
import { bufferedTrial, type TrialOptions, type TrialRecording } from '../recording/trial.js';
import { sdkVersion } from '../version.js';
import { dots, targetSequence } from '../calibration/activities.js';
import { centerError, compareExam, independentProtocol, presentExam, type Comparison } from '../validation/exam.js';
import { compareTime, fieldBreaks, fieldProtocol, fieldResults, type CheckFrame, type TimeComparison, type FieldResult } from '../validation/field.js';
import { blockQuality, type BlockQuality, type Exposure } from '../validation/quality.js';
import type { Budget } from '../validation/budgets.js';
import { checkProfile, type PersonalProfile, type ProfileInput, type Coefficients } from '../calibration/profile.js';
import { enoughCoverage, selectGroups, validateObservation, type Checkpoint, type FitReply, type FitRequest, type Scope, type TrainingFrame } from '../calibration/fitting.js';
import type { ScreenView } from '../geometry/viewport.js';

type Sample = GazeSample & { readonly timing: PreviewFrame['timing']; readonly viewport: ScreenView; readonly exposure?: Exposure };
export type LiveReading = PreviewFrame | Sample;
type Processed = RawFrame | (Omit<Sample, 'processing'> & { processing: Processing });
export interface ActivityOptions { readonly mount?: HTMLElement; readonly signal?: AbortSignal }
export interface ExamOptions extends ActivityOptions { readonly protocol?: 'quick' | 'field' }
export interface PersonalOptions extends ActivityOptions {
  /** Compute extra time-budget models inside the worker before clearing training data. */
  readonly benchmark?: boolean;
  readonly game?: 'dots' | CalibrationGame;
  readonly preset?: CalibrationPreset;
  readonly budgetMs?: number;
}
export type PersonalResult = CalibrationResult & { readonly checkpoints: readonly Checkpoint[]; readonly readyMs: number | null };
export interface PersonalReport extends ValidationEvidence {
  /** All required dots were measured and the optional study rule passed. */
  readonly accepted: boolean;
}
export interface ValidationEvidence extends ValidationReport {
  readonly comparison: readonly Comparison[];
  readonly centerErrorCssPx: number | null;
  readonly interrupted: boolean;
  readonly quality: BlockQuality;
  readonly benchmark: TimeComparison | null;
  readonly field: FieldResult | null;
}

/** Session mode is fixed before calibration. Deferred coordinates are only
 * available through a finished recording, never through a subscription. */
export interface LiveTracker extends Omit<Preview, 'onFrame'> {
  readonly fit: FitRevision | null;
  readonly tracking: boolean;
  /** Cleared by a new check, calibration, restore or geometry change. */
  readonly accepted: boolean;
  readonly onFrame: Subscribe<LiveReading>;
  readonly onSignal: Subscribe<CaptureSignal>;
  readonly record: (fit: FitRevision, options?: TrialOptions) => TrialRecording;
  readonly onGaze: Subscribe<Sample>;
  readonly calibrate: (options?: PersonalOptions) => Promise<PersonalResult>;
  readonly validate: (fit: FitRevision, options?: ExamOptions) => Promise<PersonalReport>;
  /** Optional live subscription. Recording does not require start(). */
  readonly start: (fit: FitRevision, signal?: AbortSignal) => Promise<void>;
  /** Pause onGaze. The preview stays open until disposal. */
  readonly stop: () => Promise<void>;
  readonly reset: () => void;
  /** Explicit opt-in, no automatic storage. A restored fit needs a fresh check. */
  readonly exportProfile: (fit: FitRevision) => PersonalProfile;
  readonly restoreProfile: (profile: ProfileInput, confirmation: { sameCamera: true }) => FitRevision;
}

/** Private handoff between the one capture loop and the optional personal session. */
export class PersonalPort {
  private current: Scope | null = null;
  get scope() { return this.current; }
  set scope(value: Scope | null) { this.change(value); this.current = value; }
  change!: (scope: Scope | null) => void;
  policy!: Required<DevicePolicy>;
  drain!: (scope: Scope, signal: AbortSignal, ms?: number) => Promise<boolean>;
  cancel!: () => void;
  signal?: (frame: CaptureSignal, scope: Scope | null) => void;
  discard?: (time: number, frameId: number, timing: PreviewFrame['timing']) => void;
  send!: (message: FitRequest) => void;
  view!: () => ScreenView;
  life!: AbortSignal;
  receive?: (frame: RawFrame, scope: Scope | null, points: ScreenPoint[], timed: ScreenPoint[]) => void;
  reply: ((message: FitReply) => void) | null = null;
}

// Check JavaScript callers too. A silently ignored model, game, calibration
// method or exam option would change the research protocol.
export function checkOptions<T extends object>(options: T, allowed: readonly (keyof T)[]) {
  for (const name of Object.keys(options)) {
    if (!allowed.includes(name as keyof T)) throw new TypeError(`Unsupported live tracker option: ${name}`);
  }
}

type Event = CalibrationObservation | RejectedObservation;
type Active = {
  fit: FitRevision; run: RunInfo; view: ScreenView; points: TargetPoint[]; checkpoints: Checkpoint[]; budgets: Budget[];
  coefficients?: Coefficients; checked: boolean;
};

function subscribe<T>(listeners: Set<(frame: T) => void>, life: AbortSignal): Subscribe<T> {
  return receive => {
    life.throwIfAborted();
    listeners.add(receive);
    return () => { listeners.delete(receive); };
  };
}

// Some browsers with usable webcam and WebGL support predate AbortSignal.any.
function tie(cancel: AbortController, life: AbortSignal, outer?: AbortSignal) {
  const links = new AbortController();
  for (const source of [life, outer]) {
    if (source?.aborted) cancel.abort(source.reason);
    else source?.addEventListener('abort', () => cancel.abort(source.reason), { once: true, signal: links.signal });
  }
  return { signal: cancel.signal, unlink: () => links.abort() };
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
}

/** A host mount is a full viewport overlay. Always remove only our own subtree. */
function surface(mount: HTMLElement | undefined, cancel: () => void) {
  const root = document.createElement('div');
  Object.assign(root.style, {
    position: 'fixed', inset: '0', overflow: 'hidden', zIndex: '1',
    background: 'var(--color-background-primary, Canvas)', color: 'var(--color-text-primary, CanvasText)',
  });
  if (!mount) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = 'Cancel';
    Object.assign(button.style, { position: 'absolute', right: '12px', top: '12px', zIndex: '10' });
    button.addEventListener('click', cancel); root.append(button);
    root.style.zIndex = '2147483646';
  }
  (mount ?? document.body).append(root);
  return root;
}

export function personalTracker(camera: Preview, port: PersonalPort, profiles = false,
  accept?: (report: ValidationEvidence) => boolean): LiveTracker {
  const { life } = port;
  const frames = new Set<(value: LiveReading) => void>();
  const gaze = new Set<(value: Sample) => void>();
  const onFrame = subscribe(frames, life);
  const signals = new Set<(frame: CaptureSignal) => void>();
  const onSignal = subscribe(signals, life);
  const deferred = camera.mode === 'deferred';
  let buffered: ReturnType<typeof bufferedTrial> | null = null;
  let active: Active | null = null;
  let revision = 0;
  let activity: AbortController | null = null;
  let pinned: ScreenView | null = null;
  let tracking: { since: number; signal?: AbortSignal } | null = null;
  let training: TrainingFrame[] | null = null;
  let exam: CheckFrame[] | null = null;

  async function catchUp(root: HTMLElement, scope: Scope, signal: AbortSignal) {
    if (!deferred) return true;
    const progress = document.createElement('p');
    progress.setAttribute('role', 'status');
    progress.dataset.role = 'catch-up';
    Object.assign(progress.style, { position: 'absolute', top: '45%', width: '100%', textAlign: 'center' });
    const update = () => { progress.textContent = `Processing on this device · ${camera.stats().pending} remaining`; };
    update(); root.append(progress);
    const timer = setInterval(update, 300);
    try { return await port.drain(scope, signal); }
    finally { clearInterval(timer); progress.remove(); }
  }
  function runInfo(runId: string, view: ScreenView, calibration: Pick<CalibrationPlan, 'game' | 'preset' | 'budgetMs' | 'activities'>): RunInfo {
    const method = 'hierbayes', personalization = 'none';
    return { source: 'camera', sessionId: camera.sessionId, runId, sdkVersion, model: camera.model,
      backend: { id: deferred ? 'bullseye-deferred' : 'bullseye-live', version: 'field.3' },
      pipeline: { processing: camera.mode, accelerator: camera.accelerator, cpuThreads: camera.stats().cpuThreads,
        execution: camera.stats().execution, device: camera.device, ...(deferred && { deferredHz: port.policy.deferredHz }), filter: 'raw', method,
        personalization, startup: 'position', headPose: true, replay: false },
      calibration: { ...calibration, method, personalization }, viewport: structuredClone(view) };
  }
  function revisionFor(runId: string, view: ScreenView, origin: 'calibration' | 'restored-profile'): FitRevision {
    return Object.freeze({ kind: 'personal-fit', source: 'camera', sessionId: camera.sessionId,
      runId, geometryId: view.geometryId, manifestSha256: camera.model.manifestSha256, revision: ++revision,
      origin, activatedAtMs: performance.now() });
  }
  function stopGaze() {
    tracking?.signal?.removeEventListener('abort', stopGaze);
    tracking = null;
  }
  function clear() {
    stopGaze(); buffered?.recording.abort();
    port.scope = null; port.reply = null;
    active = null; pinned = null; training = null; exam = null;
    if (!life.aborted) port.send({ kind: 'clear' });
  }
  function reset() {
    activity?.abort(); clear();
  }
  function metadataChanged() {
    if (!pinned) return;
    try { if (pinned.geometryId === port.view().geometryId) return; }
    catch { /* A temporarily unreadable or zoomed viewport is not a valid fit either. */ }
    activity?.abort(new Error('Display or camera changed. Calibrate again.'));
    clear();
  }
  function requireFit(fit: FitRevision): Active {
    life.throwIfAborted(); metadataChanged();
    if (!active || active.fit !== fit) throw new Error('Expected the current personal fit from this session');
    return active;
  }
  function requireAccepted(fit: FitRevision): Active {
    const session = requireFit(fit);
    if (!session.checked) throw new Error('Validate all six dots and pass the study rule before using this fit');
    return session;
  }
  function idle() {
    life.throwIfAborted();
    if (activity || tracking) throw new Error('Finish the current activity or stop the gaze stream first');
  }
  window.addEventListener('resize', metadataChanged, { signal: life });
  document.addEventListener('fullscreenchange', metadataChanged, { signal: life });
  life.addEventListener('abort', () => { reset(); frames.clear(); gaze.clear(); signals.clear(); }, { once: true });
  port.discard = (time, frameId, timing) => {
    const availableAtMs = performance.now();
    buffered?.receive({ capturedAtMs: time, frameId, clock: timing, availableAtMs, skipped: 0, state: 'missing', reason: 'dropped' });
    training?.push({ capturedAtMs: time, availableAtMs, usable: false });
    exam?.push({ capturedAtMs: time, availableAtMs, timing, reason: 'dropped', point: null, positions: [], timed: [] });
  };
  port.signal = (frame, scope) => {
    metadataChanged();
    if (scope !== port.scope) return;
    for (const cb of signals) cb(frame);
  };

  port.receive = (raw, scope, projections, timed) => {
    metadataChanged();
    // A request may have been captured before a retry, an activation, the
    // start/end of an exam or a reset. Never relabel its reply as current.
    if (scope !== port.scope) return;
    if (training && scope?.mode === 'collect') training.push({ capturedAtMs: raw.capturedAtMs,
      availableAtMs: raw.availableAtMs, usable: raw.state === 'provisional' });
    let frame: Processed = raw;
    if (active && raw.state === 'provisional') {
      const { fit } = active;
      if (raw.capturedAtMs < fit.activatedAtMs || raw.viewport.geometryId !== fit.geometryId) return;
      const last = projections.at(-1);
      const { basis: _basis, x, y, ...info } = raw;
      if (!last || !Number.isFinite(last.x) || !Number.isFinite(last.y)) {
        frame = { ...info, state: 'missing', reason: 'low-quality' };
      } else {
        frame = { ...info, ...last, state: 'calibrated', fit };
      }
    }
    // Keep missing frames in the ledger. Do not bridge a blink when computing
    // sample-to-sample displacement. Only aggregate statistics leave validate().
    if (exam && scope?.mode === 'compare') {
      const measured = frame.state === 'calibrated' && raw.state === 'provisional';
      exam.push({ capturedAtMs: raw.capturedAtMs, availableAtMs: raw.availableAtMs, timing: raw.timing,
        reason: frame.state === 'missing' ? frame.reason : null,
        ...(raw.exposure && { exposure: raw.exposure }),
        ...(raw.pose && { rollDeg: raw.pose.rollDeg, lateralMm: raw.pose.lateralMm }),
        point: frame.state === 'calibrated' ? { x: frame.x, y: frame.y } : null,
        positions: measured ? [{ x: raw.x, y: raw.y }, ...projections] : [], timed: measured ? timed : [] });
    }
    if (buffered && (!deferred || scope?.mode === 'record')) {
      const timing = { frameId: frame.frameId, capturedAtMs: frame.capturedAtMs, availableAtMs: frame.availableAtMs,
        clock: frame.timing, skipped: 0 };
      if (frame.state === 'calibrated' && frame.fit === active?.fit) buffered.receive({ ...timing, state: 'measured', x: frame.x, y: frame.y });
      else buffered.receive({ ...timing, state: 'missing', reason: frame.state === 'missing' ? frame.reason : 'invalid-geometry' });
    }
    if (frame.processing === 'deferred') return;
    const live = Object.freeze({ ...frame, filter: 'raw' as const, processing: 'live' as const });
    if (signals.size) {
      if (live.state === 'missing') port.signal?.(live, scope);
      else {
        const { x: _x, y: _y, ...info } = live;
        port.signal?.({ ...info, state: 'uncalibrated', direction: null }, scope);
      }
    }
    // Never let onFrame bypass the check or reveal personal predictions while scoring.
    if (live.state === 'calibrated' && (!active?.checked || live.fit !== active.fit)) return;
    for (const cb of frames) cb(live);
    if (live.state === 'calibrated' && tracking && live.capturedAtMs >= tracking.since && live.fit === active?.fit) {
      for (const cb of gaze) { if (!tracking || live.fit !== active?.fit) break; cb(live); }
    }
  };

  async function calibrate(options: PersonalOptions = {}): Promise<PersonalResult> {
    idle(); options.signal?.throwIfAborted();
    checkOptions(options, ['game', 'preset', 'budgetMs', 'signal', 'mount', 'benchmark']);
    const { preset = 'standard', budgetMs = 90000, benchmark = false } = options;
    if (typeof benchmark !== 'boolean') throw new TypeError('Expected a boolean benchmark flag');
    const game = options.game === undefined || options.game === 'dots' ? dots : options.game;
    if (!['quick', 'standard', 'thorough'].includes(preset) || !Number.isFinite(budgetMs) || budgetMs <= 0 || budgetMs > 180000 ||
        typeof game?.id !== 'string' || !game.id.trim() || typeof game.version !== 'string' || !game.version.trim() ||
        typeof game.run !== 'function' || game.requirements?.feedback !== 'none' || typeof game.requirements.headPose !== 'boolean') {
      throw new TypeError('Choose a stationary game without gaze feedback and a budget up to 180 seconds');
    }
    const view = port.view();
    const gameSpec = { id: game.id, version: game.version, requirements: { ...game.requirements } };
    const runId = crypto.randomUUID();
    const cancel = new AbortController();
    const root = surface(options.mount, () => cancel.abort());
    const { signal, unlink } = tie(cancel, life, options.signal);
    const events: (Event & { submittedAtMs: number })[] = [], ledger: TrainingFrame[] = [];
    const begin = performance.now();
    let accepting = true;
    const submit = (event: Event) => {
      if (!accepting || signal.aborted) throw new Error('Calibration is no longer accepting targets');
      const snapshot = structuredClone(event);
      validateObservation(snapshot, view.geometryId, events.at(-1)?.untilMs ?? begin, performance.now());
      if (events.length >= 64 || events.some(e => e.targetId === snapshot.targetId)) throw new Error('Too many targets or repeated ID');
      events.push({ ...snapshot, submittedAtMs: performance.now() });
    };
    const callbacks = new Set<(frame: LiveFrame) => void>();
    const unsubscribe = onSignal(frame => {
      if (accepting) for (const cb of callbacks) cb(frame);
    });
    const dropsAtStart = camera.stats().dropped;
    clear(); activity = cancel; pinned = view; training = ledger;
    port.scope = { mode: 'collect', runId };
    let timer = window.setTimeout(() => cancel.abort(new DOMException('Calibration budget reached', 'TimeoutError')), budgetMs);
    try {
      port.send({ kind: 'collect', runId, view });
      const end: GameEnd = await abortable(game.run({
        mount: root, viewport: structuredClone(view), clock: { nowMs: () => performance.now() }, signal, preset, budgetMs,
        submit, requestStop: () => cancel.abort(), onFrame: subscribe(callbacks, signal),
      }), signal);
      accepting = false;
      const elapsedMs = performance.now() - begin;
      if (elapsedMs > budgetMs) throw new DOMException('Calibration budget reached', 'TimeoutError');
      clearTimeout(timer);
      const run = runInfo(runId, view, { game: gameSpec, preset, budgetMs,
        activities: [{ id: gameSpec.id, targetCount: game === dots ? targetSequence(preset).length : events.length }] });
      // Include an in-flight capture from the final target, not a later one.
      let drained = true;
      if (end === 'completed') {
        if (deferred) drained = await catchUp(root, port.scope!, signal);
        else await abortable(new Promise<void>(resolve => setTimeout(resolve, 510)), signal);
      }
      metadataChanged(); signal.throwIfAborted();
      timer = window.setTimeout(() => cancel.abort(new Error('Personal fit timed out')), 10000);
      training = null;
      const groups = selectGroups(events, ledger, begin);
      const admittedFrames = groups.reduce((total, group) => total + group.times.length, 0);
      const inWindow = ledger.filter(f => events.some(e => f.capturedAtMs >= e.fromMs && f.capturedAtMs < e.untilMs)).length;
      const result = { run, admittedFrames, rejectedFrames: inWindow - admittedFrames, elapsedMs };
      const failed = (): PersonalResult => ({ ...result, checkpoints: [], fitDurationMs: 0, readyMs: null, status: 'failed',
        reason: { code: end === 'cancelled' || end === 'budget-exhausted' ? 'aborted' : 'insufficient-evidence' } });
      if (end !== 'completed' || !drained || (deferred && camera.stats().dropped !== dropsAtStart) || !enoughCoverage(groups)) return failed();
      const points = events.flatMap(e => e.target.kind === 'stationary' ? [e.target.point] : []);
      independentProtocol(points); // reserve unseen targets before fitting
      const response = new Promise<FitReply>(resolve => { port.reply = resolve; });
      port.send({ kind: 'fit', runId, groups, benchmarkMs: benchmark ? elapsedMs : null, exportable: profiles });
      const { checkpoints, budgets = [], coefficients } = await abortable(response, signal);
      metadataChanged(); signal.throwIfAborted();
      if (checkpoints.at(-1)?.targets !== groups.length) return failed();
      const fit = revisionFor(runId, view, 'calibration');
      active = { fit, view, points, run: structuredClone(run), checkpoints: structuredClone(checkpoints), budgets,
        checked: false, ...(profiles && coefficients ? { coefficients } : {}) };
      port.scope = { mode: 'live', runId };
      return { ...result, checkpoints, fit, readyMs: fit.activatedAtMs - begin, status: 'calibrated',
        fitDurationMs: checkpoints.reduce((total, step) => total + step.fitDurationMs, 0) };
    } finally {
      accepting = false; clearTimeout(timer); unlink(); unsubscribe(); callbacks.clear(); root.remove();
      activity = null; port.reply = null;
      if (!active) clear();
    }
  }

  async function validate(fit: FitRevision, options: ExamOptions = {}): Promise<PersonalReport> {
    idle(); options.signal?.throwIfAborted();
    checkOptions(options, ['signal', 'mount', 'protocol']);
    const { protocol: kind = 'quick' } = options;
    if (kind !== 'quick' && kind !== 'field') throw new TypeError('Expected quick or field validation');
    const session = requireFit(fit);
    const basic = independentProtocol(session.points);
    const protocol = kind === 'field' ? fieldProtocol(basic) : basic;
    const cancel = new AbortController();
    const root = surface(options.mount, () => cancel.abort());
    const { signal, unlink } = tie(cancel, life, options.signal);
    const samples: CheckFrame[] = [];
    session.checked = false;
    activity = cancel; exam = samples; port.scope = { mode: 'compare', runId: fit.runId };
    try {
      const breaks = kind === 'field' ? fieldBreaks(root) : null;
      const drops = camera.stats().dropped;
      const { windows, elapsedMs: displayMs, partial } = await presentExam(protocol, session.view, root, signal, breaks?.pause, deferred ? 0 : 520);
      const draining = performance.now();
      const drained = !deferred || (!signal.aborted && !!port.scope && await catchUp(root, port.scope, signal));
      if (deferred && !drained) port.cancel();
      const elapsedMs = displayMs + (deferred ? performance.now() - draining : 0);
      samples.sort((a, b) => a.capturedAtMs - b.capturedAtMs);
      // Moving a window may not trigger resize or a frame while draining.
      // Invalidate first and keep the original schedule even if the live fit
      // was just cleared. Do not call requireFit here: it would throw instead.
      metadataChanged();
      const interrupted = signal.aborted || active !== session || !drained || (deferred && camera.stats().dropped !== drops);
      const field = breaks ? fieldResults(protocol, session.view, windows, samples, breaks.task, elapsedMs, partial) : null;
      const initial = field?.blocks[0];
      const main = initial?.exam.protocol ?? basic;
      const first = windows.slice(0, main.targets.length);
      const primaryMs = initial?.exam.elapsedMs ?? elapsedMs;
      const comparison = compareExam(main, session.view, first, samples, session.checkpoints, primaryMs,
        first.length < main.targets.length ? partial : undefined);
      const final = comparison.at(-1)!.exam;
      const evidence: ValidationEvidence = { ...final, elapsedMs, comparison, fit, run: structuredClone(session.run),
        centerErrorCssPx: centerError(final, session.view), interrupted, field,
        quality: blockQuality(first, samples), benchmark: compareTime(main, session.view, first, samples, session.budgets, primaryMs) };
      // Never pool checks, and never pass an incomplete report to the study rule.
      const complete = !interrupted && final.accuracy.status === 'measured' && final.outcomes.every(o => o.status === 'measured');
      const passed = complete && (!accept || accept(structuredClone(evidence)) === true);
      metadataChanged();
      const invalid = interrupted || signal.aborted || active !== session;
      session.checked = !invalid && passed;
      return { ...evidence, interrupted: invalid, accepted: session.checked };
    } finally {
      unlink(); root.remove(); activity = null; exam = null;
      if (active === session) port.scope = { mode: 'live', runId: fit.runId };
    }
  }
  function record(fit: FitRevision, options: TrialOptions = {}): TrialRecording {
    if (activity) throw new Error('Finish the current activity before recording');
    checkOptions(options, ['signal', 'element', 'targetWidth', 'drainMs']);
    options.signal?.throwIfAborted();
    const session = requireAccepted(fit);
    const { drainMs = deferred ? port.policy.maxDrainMs : 500 } = options;
    if (!Number.isFinite(drainMs) || drainMs < 0 || drainMs > (deferred ? port.policy.maxDrainMs : 5000)) {
      throw new RangeError('Invalid drain duration');
    }
    const cancel = new AbortController();
    const { signal, unlink } = tie(cancel, life, options.signal);
    const scope: Scope = { mode: 'record', runId: fit.runId };
    const baseline = camera.stats();
    const setup = () => bufferedTrial(`${camera.model.id}:${camera.model.manifestSha256}`, options, {
      signal, cancel: port.cancel,
      counters() {
        const now = camera.stats();
        return { sampledOut: now.sampledOut - baseline.sampledOut, busy: now.busyDrops - baseline.busyDrops,
          presentationGaps: now.missedCallbacks - baseline.missedCallbacks };
      },
      ...(deferred && { async drain() {
        metadataChanged();
        if (signal.aborted || active !== session) return false;
        const complete = await port.drain(scope, signal, drainMs);
        metadataChanged();
        return complete && !signal.aborted && active === session;
      } }),
      end() {
        unlink(); buffered = null; activity = null;
        if (deferred && active === session) port.scope = { mode: 'live', runId: fit.runId };
      },
    });
    try { buffered = setup(); } catch (error) { unlink(); throw error; }
    activity = cancel;
    if (deferred) port.scope = scope;
    return buffered.recording;
  }
  const tracker: LiveTracker = {
    ...camera, get fit() { metadataChanged(); return active?.fit ?? null; },
    get tracking() { metadataChanged(); return tracking !== null; },
    get accepted() { metadataChanged(); return !!active?.checked; },
    onFrame, onSignal, onGaze: subscribe(gaze, life), calibrate, validate, reset, record,
    exportProfile(fit) {
      const session = requireAccepted(fit);
      if (!profiles || !session.coefficients) throw new Error('Local profile export is disabled');
      const { game, preset } = session.run.calibration;
      return checkProfile({ format: 'bullseye-geometry-v2', manifestSha256: session.run.restoredFrom ?? fit.manifestSha256,
        calibrationSha256: camera.model.calibrationSha256, accelerator: camera.accelerator,
        geometryId: fit.geometryId, game, preset, points: session.points, coefficients: session.coefficients },
        camera.model, session.view.geometryId, camera.accelerator);
    },
    restoreProfile(input, confirmation) {
      idle();
      if (!profiles || confirmation?.sameCamera !== true) throw new Error('Confirm the same camera and opt in to local profiles');
      const view = port.view();
      const profile = checkProfile(input, camera.model, view.geometryId, camera.accelerator);
      const runId = crypto.randomUUID();
      const fit = revisionFor(runId, view, 'restored-profile');
      const { game, preset, coefficients } = profile;
      const run = runInfo(runId, view, { game, preset, budgetMs: 0,
        activities: [{ id: 'restored-profile', targetCount: profile.points.length }] });
      clear();
      port.send({ kind: 'restore', runId, view, coefficients });
      pinned = view;
      active = { fit, run: { ...run, restoredFrom: profile.manifestSha256 }, view, points: [...profile.points], coefficients, checked: false, budgets: [],
        checkpoints: [{ targets: profile.points.length, frames: 0, elapsedMs: 0, fitDurationMs: 0 }] };
      port.scope = { mode: 'live', runId };
      return fit;
    },
    async start(fit, signal) {
      if (deferred) throw new Error('Deferred tracking has no live gaze. Use record(fit) and await finish().');
      idle(); signal?.throwIfAborted();
      requireAccepted(fit);
      tracking = { since: performance.now(), ...(signal ? { signal } : {}) };
      signal?.addEventListener('abort', stopGaze, { once: true });
    },
    async stop() { stopGaze(); buffered?.recording.abort(); },
  };
  return tracker;
}
