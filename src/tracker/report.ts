import type { DeviceCheck, Execution, Processing } from './device.js';
import type { CalibrationPlan } from '../calibration/types.js';
import type { ModelIdentity } from '../inference/model.js';
import type { Accelerator } from '../inference/runtime.js';
import type { FitRevision, Versioned, Viewport } from '../gaze.js';
import type { Failure } from '../lifecycle.js';
import type { ExamResult } from '../validation/types.js';

/** Reproducibility metadata only. Never include device labels, URLs or participant identifiers. */
export interface RunInfo {
  readonly source: 'camera';
  readonly sessionId: string;
  readonly runId: string;
  readonly sdkVersion: string;
  readonly backend: Versioned;
  readonly model: ModelIdentity;
  readonly pipeline: {
    readonly processing: Processing;
    readonly accelerator: Accelerator;
    readonly cpuThreads: number;
    readonly execution: Execution;
    readonly device: DeviceCheck | null;
    readonly deferredHz?: number;
    readonly filter: 'raw';
    readonly method: 'hierbayes';
    readonly personalization: 'none';
    readonly startup: 'position';
    readonly headPose: true;
    readonly replay: false;
  };
  readonly calibration: CalibrationPlan;
  readonly viewport: Viewport;
  readonly restoredFrom?: string;
}

export type CalibrationResult = {
  readonly run: RunInfo;
  readonly admittedFrames: number;
  readonly rejectedFrames: number;
  readonly elapsedMs: number;
  readonly fitDurationMs: number;
} & (
  | { readonly status: 'calibrated'; readonly fit: FitRevision }
  | { readonly status: 'failed'; readonly reason: Failure }
);

export interface ValidationReport extends ExamResult {
  readonly run: RunInfo;
  readonly fit: FitRevision;
}
