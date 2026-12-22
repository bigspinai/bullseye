import type { ScreenPoint } from '../gaze.js';
import type { Group } from '../calibration/fitting.js';

/** Prespecified data budgets in ms. Zero is the untouched population model.
 * A separate final row uses the complete admitted data, including the drain. */
export const calibrationBudgets = Object.freeze([0, 3000, 5000, 10000, 15000, 30000, 60000, 120000]);
export type Budget = {
  readonly cutoffMs: number | 'final';
  readonly targets: number;
  readonly frames: number;
  readonly status: 'fitted' | 'no-evidence' | 'not-reached' | 'fit-failed';
  readonly geometryFitMs: number | null;
  readonly offsetFitMs: number | null;
};

/** The game has to have confirmed AND submitted the target by the cutoff.
 * A late frame does not remove earlier, already usable frames from that target. */
export function byDeadline(groups: readonly Group[], cutoff: number): Group[] {
  if (!(Number.isFinite(cutoff) && cutoff >= 0)) throw new RangeError('Invalid data budget');
  const eligible: Group[] = [];
  for (const group of groups) {
    if (!Number.isFinite(group.labelMs) || group.labelMs > cutoff) continue;
    const indices = group.times.map((_, i) => i).filter(i => group.readyMs[i]! <= cutoff);
    if (indices.length < 2) continue;
    const readyMs = indices.map(i => group.readyMs[i]!);
    eligible.push({ ...group, times: indices.map(i => group.times[i]!), readyMs,
      elapsedMs: Math.max(group.labelMs, ...readyMs) });
  }
  return eligible;
}

export function median(values: number[]): number {
  if (!values.length) throw new Error('Cannot take a median without measurements');
  const ordered = values.slice().sort((a, b) => a - b);
  return (ordered[(ordered.length - 1) >> 1]! + ordered[ordered.length >> 1]!) / 2;
}

/** A deliberately simple competitor: first summarize each target's residual,
 * then take the median across targets. A long dwell gets no extra votes. */
export function constantOffset(groups: readonly Group[], predict: (time: number) => ScreenPoint,
  width: number, height: number): ScreenPoint {
  const residuals = groups.map(group => {
    const points = group.times.map(predict);
    return { x: group.point.xNorm * width - median(points.map(p => p.x)),
      y: group.point.yNorm * height - median(points.map(p => p.y)) };
  });
  return { x: median(residuals.map(p => p.x)), y: median(residuals.map(p => p.y)) };
}
