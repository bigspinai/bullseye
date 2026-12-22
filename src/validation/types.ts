import type { CaptureWindow } from '../calibration/types.js';
import type { DisplayGeometry, MissingReason, NonEmpty, TargetPoint, Versioned } from '../gaze.js';
import type { Failure } from '../lifecycle.js';

/** Declare order and timing before the exam. No conditional advancement on a successful hit. */
export interface ValidationTarget {
  readonly purpose: 'validation';
  readonly targetId: string;
  readonly point: TargetPoint;
  readonly posture: 'neutral' | 'tilted' | 'shifted' | 'natural';
  readonly settleMs: number;
  readonly captureMs: number;
}

export interface ValidationProtocol extends Versioned {
  readonly targets: NonEmpty<ValidationTarget>;
}

export type TargetOutcome =
  | {
      readonly status: 'measured';
      readonly targetId: string;
      readonly window: CaptureWindow;
      readonly frameCount: number;
      readonly errorCssPx: number;
    }
  | {
      readonly status: 'missing';
      readonly targetId: string;
      readonly window: CaptureWindow;
      readonly reason: MissingReason | 'no-samples';
    }
  | { readonly status: 'not-presented'; readonly targetId: string; readonly reason: Failure };

export interface ErrorDistribution {
  readonly median: number;
  readonly p90: number;
}

/** Physical error is opt-in. Do not silently assume a monitor size or viewing distance. */
export interface PhysicalError {
  /** Effective scale at capture, including zoom. A window need not span the display. */
  readonly geometry: DisplayGeometry & {
    readonly geometryId: string;
    readonly distanceMm: number;
    readonly mmPerCssPxX: number;
    readonly mmPerCssPxY: number;
  };
  readonly cm: ErrorDistribution;
  readonly degrees: ErrorDistribution;
}

export type Accuracy =
  | { readonly status: 'measured'; readonly cssPx: ErrorDistribution; readonly physical?: PhysicalError }
  | { readonly status: 'no-measurements' };

/** Keep one outcome per planned target, even after loss of tracking or early withdrawal. */
export interface ExamResult {
  readonly protocol: ValidationProtocol;
  readonly outcomes: NonEmpty<TargetOutcome>;
  readonly accuracy: Accuracy;
  readonly elapsedMs: number;
}

/** Compare against the original schedule, not one reconstructed from the successful predictions. */
export function assertExamCoverage(protocol: ValidationProtocol, outcomes: readonly TargetOutcome[]): void {
  if (!protocol.targets.length || outcomes.length !== protocol.targets.length) {
    throw new RangeError('Expected one outcome per scheduled target');
  }
  const seen = new Set<string>();
  for (const [index, target] of protocol.targets.entries()) {
    const outcome = outcomes[index];
    if (!target.targetId || seen.has(target.targetId) || outcome?.targetId !== target.targetId) {
      throw new TypeError('Expected distinct target IDs in scheduled order');
    }
    seen.add(target.targetId);
    if (outcome.status === 'not-presented') continue;
    if (outcome.status !== 'measured' && outcome.status !== 'missing') throw new TypeError('Unknown outcome');
    const { fromMs, untilMs } = outcome.window;
    if (!Number.isFinite(fromMs) || !Number.isFinite(untilMs) || fromMs >= untilMs) {
      throw new RangeError('Each presented target needs a finite, nonempty capture interval');
    }
    if (
      outcome.status === 'measured' &&
      (!Number.isSafeInteger(outcome.frameCount) ||
        outcome.frameCount < 1 ||
        !Number.isFinite(outcome.errorCssPx) ||
        outcome.errorCssPx < 0)
    ) {
      throw new RangeError('A measurement requires real samples and a finite nonnegative error');
    }
  }
}
