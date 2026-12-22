/** The supported SDK. No camera or runtime work happens on import. */
export { openPreview, openTracker, playTargets, targetSequence, summarizeSignal, calibrationBudgets } from './tracker/open.js';
export type { Tracker, LiveTracker, DeferredTracker, TrackerOptions, Preview, PreviewOptions, PreviewFrame, PreviewStats,
  CaptureSignal, LiveReading, Processing, Execution, DeviceCheck, DevicePolicy, PersonalOptions, ExamOptions,
  PersonalReport, PersonalResult, ValidationEvidence, PersonalProfile, ProfileInput, TargetScene, SignalSummary, BlockQuality, FieldBlock, FieldResult,
  TimeComparison, TimedResult } from './tracker/open.js';
export type { TrialData, TrialOptions, TrialRecording, TrialSample } from './recording/trial.js';
export type { ModelIdentity } from './inference/model.js';
export type { Accelerator } from './inference/runtime.js';
export type { CameraInput, Disposable, Failure, PrivacyPolicy } from './lifecycle.js';
export { defaultPrivacy } from './lifecycle.js';
export { sdkVersion } from './version.js';
export { isLiveSampleFor } from './gaze.js';
export type * from './gaze.js';
export type { CalibrationGame, CalibrationPreset, CalibrationPlan, CalibrationObservation, RejectedObservation,
  CaptureWindow, GameSpec, GameContext, GameEnd, GameRequirements, GameRunner, Target } from './calibration/types.js';
export type { Accuracy, ExamResult, ErrorDistribution, PhysicalError, TargetOutcome, ValidationProtocol, ValidationTarget } from './validation/types.js';
export { assertExamCoverage } from './validation/types.js';
export type { RunInfo, CalibrationResult, ValidationReport } from './tracker/report.js';
