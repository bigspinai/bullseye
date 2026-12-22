// Compile against the installed surface as well as the local declarations.
import { openPreview, openTracker, type CalibrationObservation, type CalibrationResult, type Delivery,
  type DisplayGeometry, type FitRevision, type GameContext, type GazeSample, type LiveFrame, type MissingGaze,
  type PhysicalError, type PrivacyPolicy, type ProvisionalGaze, type RecordedFrame, type RejectedObservation,
  type TrialData, type UncalibratedGaze, type ValidationTarget } from '@bigspinai/bullseye';
import { openBenchmark, type BenchmarkFit, type BenchmarkFrame } from '@bigspinai/bullseye/benchmark';
// @ts-expect-error The old design-only factory is not an SDK entry point.
import type { Bullseye } from '@bigspinai/bullseye/experimental';
// @ts-expect-error Recording belongs to the tracker.
import { recordTrial } from '@bigspinai/bullseye';

declare const fit: FitRevision;
declare const sample: GazeSample;
declare const provisional: Extract<LiveFrame, ProvisionalGaze>;
declare const missing: MissingGaze;
declare const uncalibrated: UncalibratedGaze;
declare const practice: GazeSample<'simulator'>;
declare const deferred: Extract<RecordedFrame, { processing: 'deferred'; state: 'calibrated' }>;
declare const result: CalibrationResult;
declare const studySink: (sample: GazeSample) => void;

const tracker = await openTracker({ processing: 'auto', devicePolicy: { minLiveHz: 6 },
  accept: check => check.accuracy.status === 'measured' && check.accuracy.cssPx.p90 < 80 });
const validation = await tracker.validate(fit);
if (validation.accepted) {
  const trial: TrialData = await tracker.record(fit).finish();
  trial.processing satisfies 'live' | 'deferred';
}
tracker.onSignal(frame => {
  // @ts-expect-error A visible eye is not a screen coordinate.
  frame.x;
});
if (tracker.mode === 'live') {
  tracker.onGaze(studySink);
  await tracker.start(fit);
  // @ts-expect-error Not every frame has a calibrated position.
  tracker.onFrame(studySink);
  // @ts-expect-error A provisional point is not an active fit.
  await tracker.start(provisional);
  // @ts-expect-error Simulator fits cannot activate the camera stream.
  await tracker.start(practice.fit);
} else {
  // @ts-expect-error Delayed coordinates cannot drive a live cursor.
  tracker.onGaze(studySink);
  // @ts-expect-error Deferred recording does not start a live subscription.
  await tracker.start(fit);
}
// @ts-expect-error An async or truthy non-boolean is not a synchronous decision.
void openTracker({ accept: async () => true });
// @ts-expect-error Failed calibrations have no fit.
tracker.validate(result.fit);
// @ts-expect-error No arbitrary replay session.
tracker.benchmark({});
// @ts-expect-error A study must explicitly allow memory-only replay.
void openBenchmark({ source: 'camera' });
const benchmark = await openBenchmark({ source: 'simulator', replay: 'session-memory' });
declare const diagnostic: BenchmarkFit;
declare const training: BenchmarkFrame<'calibration'>;
declare const exam: BenchmarkFrame<'held-out'>;
// @ts-expect-error Diagnostic fits cannot be used for ordinary personal tracking.
tracker.record(diagnostic);
// @ts-expect-error The test partition is never used for calibration.
benchmark.target({ id: 'bad', point: { xNorm: .5, yNorm: .5 }, frames: [exam] });
// @ts-expect-error No test scores from training frames.
void benchmark.predict([training], diagnostic);
// @ts-expect-error No exposure of personal coordinates during observation.
training.x;
void benchmark.predict([exam], diagnostic);
// @ts-expect-error No backend injection into a study.
void openTracker({ backend: 'test' });
// @ts-expect-error The benchmark switch is a boolean.
void tracker.calibrate({ benchmark: 'auto' });
// @ts-expect-error Only the named validation schedules are supported.
void tracker.validate(fit, { exam: {} });
// @ts-expect-error The SDK cannot train LoRA.
void tracker.calibrate({ personalization: 'lora' });
// @ts-expect-error No uninstalled built-in activities.
void tracker.calibrate({ game: 'arcade' });
// @ts-expect-error A borrowed stream is required.
void openTracker({ camera: { ownership: 'host' } });
// @ts-expect-error An SDK-owned request cannot take ownership of a borrowed track.
void openTracker({ camera: { ownership: 'sdk', stream: new MediaStream() } });
// @ts-expect-error No raw recording option.
void openTracker({ privacy: { cameraFrames: 'save' } });
// @ts-expect-error Unknown execution mode.
void openTracker({ execution: 'cloud' });
// @ts-expect-error Unsupported delivery mode.
void openTracker({ processing: 'replay' });
// @ts-expect-error Use at most four CPU lanes.
void openTracker({ cpuThreads: 5 });
// @ts-expect-error Live feedback cannot consume future observations.
const hindsight: Delivery = { processing: 'live', filter: 'hindsight' };
void hindsight;
const preview = await openPreview({ assets: './model/', accelerator: 'wasm', cpuThreads: 4 });
preview.stats().cpuThreads satisfies number;
// @ts-expect-error A preview has no calibrated subscription.
preview.onGaze(studySink);
// @ts-expect-error A preview has no personal output.
preview.onFrame(studySink);
// @ts-expect-error A preview cannot retain inputs for deferred processing.
void openPreview({ processing: 'deferred' });
// @ts-expect-error Never select an untested fallback accelerator.
void openPreview({ accelerator: 'auto' });
preview.onFrame(frame => {
  frame satisfies LiveFrame<'camera'>;
  if (frame.state === 'provisional') frame.basis satisfies 'population';
  // @ts-expect-error Missing frames have no invented point.
  frame.x;
});
studySink(sample);
// @ts-expect-error No provisional readings in a study sink.
studySink(provisional);
// @ts-expect-error A simulator cannot supply camera study data.
studySink(practice);
// @ts-expect-error Deferred data is not a live sample.
studySink(deferred);
// @ts-expect-error A direction is not a viewport point.
uncalibrated.x;
// @ts-expect-error Missing data has no coordinate.
missing.y;
// @ts-expect-error A population prior is not a fit.
provisional.fit;

declare const display: DisplayGeometry;
const base = { ...display, geometryId: 'capture-1', distanceMm: 550 };
const scale: PhysicalError['geometry'] = { ...base, mmPerCssPxX: 0.25, mmPerCssPxY: 0.26 };
void scale;
// @ts-expect-error Both physical scales are required.
const missingY: PhysicalError['geometry'] = { ...base, mmPerCssPxX: 0.25 };
void missingY;
declare const game: GameContext;
declare const candidate: CalibrationObservation;
declare const rejected: RejectedObservation;
declare const heldOut: ValidationTarget;
game.submit(candidate);
game.submit(rejected);
// @ts-expect-error A validation target is not a calibration event.
game.submit(heldOut);
// @ts-expect-error Gaze cannot serve as its own answer.
game.submit({ ...candidate, evidence: { kind: 'gaze-guess' } });
// @ts-expect-error Do not mix CSS and relative coordinates.
game.submit({ ...candidate, target: { kind: 'stationary', point: sample } });
// @ts-expect-error Only stationary targets are implemented.
game.submit({ ...candidate, target: { kind: 'moving', path: [] } });
// @ts-expect-error A game never receives the camera.
game.stream;
// @ts-expect-error Games do not control fitting.
game.fit();
// @ts-expect-error A study sample has no eye pixels.
sample.stripU8;
declare const hostPolicy: PrivacyPolicy;
// @ts-expect-error The effective privacy policy is immutable.
hostPolicy.replay = 'session-memory';
