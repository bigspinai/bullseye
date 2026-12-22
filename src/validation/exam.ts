import type { CaptureWindow } from '../calibration/types.js';
import type { NonEmpty, ScreenPoint, TargetPoint } from '../gaze.js';
import { assertExamCoverage, type ExamResult, type TargetOutcome, type ValidationProtocol, type ValidationTarget } from './types.js';
import { dot, position } from '../calibration/activities.js';
import type { Checkpoint } from '../calibration/fitting.js';
import type { ScreenView } from '../geometry/viewport.js';

export interface ExamFrame {
  readonly capturedAtMs: number;
  /** Population first, then all training prefixes in chronological order. */
  readonly positions: readonly ScreenPoint[];
}
export interface Comparison extends Checkpoint {
  readonly exam: ExamResult;
  /** Movement between consecutive measured target medians, not a raw scanpath. */
  readonly movement: { readonly pairs: number; readonly targetCssPx: number; readonly estimateCssPx: number } | null;
}

/** Kept on the host. The worker sees only a request to project each frame
 * under the frozen fits, never the answers or the timing of individual dots. */
export function independentProtocol(training: readonly TargetPoint[]): ValidationProtocol {
  const targets = [[.24, .27], [.78, .68], [.56, .35], [.22, .69], [.77, .28], [.43, .71]]
    .map(([x, y], i): ValidationTarget => ({
      purpose: 'validation', targetId: `exam-${i + 1}`, point: { xNorm: x!, yNorm: y! },
      posture: 'natural', settleMs: 450, captureMs: 850,
    }));
  if (training.some(p => targets.some(({ point }) => Math.hypot(p.xNorm - point.xNorm, p.yNorm - point.yNorm) < .035))) {
    throw new Error('Training overlaps the reserved check. Choose different calibration points.');
  }
  return { id: 'six-unseen', version: '1', targets: [targets[0]!, ...targets.slice(1)] };
}

function median(values: number[]) {
  const sorted = values.sort((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1]! + sorted[sorted.length >> 1]!) / 2;
}

/** A no-signal control. Score the center only on the paired target subset. */
export function centerError(exam: ExamResult, view: ScreenView): number | null {
  const errors = exam.protocol.targets.flatMap(({ point }, i) => exam.outcomes[i]?.status === 'measured'
    ? [Math.hypot((point.xNorm - .5) * view.widthCssPx, (point.yNorm - .5) * view.heightCssPx)] : []);
  return errors.length ? median(errors) : null;
}

/** Every comparison uses exactly the same frames and the same denominator. */
export function compareExam(protocol: ValidationProtocol, view: ScreenView, windows: readonly CaptureWindow[],
  frames: readonly ExamFrame[], checkpoints: readonly Checkpoint[], elapsedMs: number, partial?: CaptureWindow): Comparison[] {
  const stages = [{ targets: 0, frames: 0, elapsedMs: 0, fitDurationMs: 0 }, ...checkpoints];
  const complete = frames.filter(f => f.positions.length === stages.length && f.positions.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
  return stages.map((checkpoint, j) => {
    const errors: number[] = [], targetSteps: number[] = [], estimatedSteps: number[] = [];
    let previous: { index: number; x: number; y: number; targetX: number; targetY: number } | undefined;
    const outcomes = protocol.targets.map(({ targetId, point }, i): TargetOutcome => {
      const window = windows[i];
      if (!window && partial && i === windows.length) return { targetId, status: 'missing', window: partial, reason: 'no-samples' };
      if (!window) return { targetId, status: 'not-presented', reason: { code: 'aborted' } };
      const samples = complete.filter(f => f.capturedAtMs >= window.fromMs && f.capturedAtMs < window.untilMs);
      if (!samples.length) return { targetId, window, status: 'missing', reason: 'no-samples' };
      const x = median(samples.map(f => f.positions[j]!.x)), y = median(samples.map(f => f.positions[j]!.y));
      const targetX = point.xNorm * view.widthCssPx, targetY = point.yNorm * view.heightCssPx;
      if (previous && previous.index === i - 1) {
        targetSteps.push(Math.hypot(targetX - previous.targetX, targetY - previous.targetY));
        estimatedSteps.push(Math.hypot(x - previous.x, y - previous.y));
      }
      previous = { index: i, x, y, targetX, targetY };
      const errorCssPx = Math.hypot(x - targetX, y - targetY);
      errors.push(errorCssPx);
      return { targetId, window, status: 'measured', errorCssPx, frameCount: samples.length };
    });
    assertExamCoverage(protocol, outcomes);
    const middle = errors.length ? median(errors) : null; // median sorts the array for the nearest-rank p90
    const accuracy: ExamResult['accuracy'] = middle !== null ? {
      status: 'measured', cssPx: { median: middle, p90: errors[Math.ceil(.9 * errors.length) - 1]! },
    } : { status: 'no-measurements' };
    const ordered: NonEmpty<TargetOutcome> = [outcomes[0]!, ...outcomes.slice(1)];
    const movement = targetSteps.length ? { pairs: targetSteps.length, targetCssPx: median(targetSteps), estimateCssPx: median(estimatedSteps) } : null;
    return { ...checkpoint, movement, exam: { protocol, outcomes: ordered, accuracy, elapsedMs } };
  });
}

/** Fixed exposure. Never move on because the model guessed correctly. */
export async function presentExam(protocol: ValidationProtocol, view: ScreenView, mount: HTMLElement, signal: AbortSignal,
  pause?: (index: number, now: number) => boolean, drainMs = 520) {
  const marker = dot(mount);
  marker.hidden = true;
  const windows: CaptureWindow[] = [];
  const begin = performance.now();
  let partial: CaptureWindow | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      let index = 0, start = 0, raf = 0, timer = 0;
      const clean = () => {
        cancelAnimationFrame(raf); clearTimeout(timer); signal.removeEventListener('abort', abort);
      };
      const abort = () => {
        const now = performance.now();
        if (start && now > start && index < protocol.targets.length) {
          partial = { fromMs: start, untilMs: now, geometryId: view.geometryId };
        }
        clean(); resolve();
      };
      function tick() {
        try { advance(); } catch (error) { clean(); reject(error); }
      }
      function advance() {
        const now = performance.now();
        const target = protocol.targets[index]!;
        if (start && now >= start + target.settleMs + target.captureMs) {
          windows.push({ fromMs: start + target.settleMs, untilMs: now, geometryId: view.geometryId });
          index++;
          if (index === protocol.targets.length) {
            marker.remove();
            // Drain any eligible final capture before scoring.
            if (drainMs === 0) { clean(); resolve(); }
            else timer = window.setTimeout(() => { clean(); resolve(); }, drainMs);
            return;
          }
          start = 0;
        }
        if (!start) {
          if (pause?.(index, now)) { marker.hidden = true; raf = requestAnimationFrame(tick); return; }
          marker.hidden = false;
          const next = protocol.targets[index]!;
          marker.dataset.targetId = next.targetId;
          position(marker, next.point); start = now;
        }
        raf = requestAnimationFrame(tick);
      }
      signal.throwIfAborted();
      signal.addEventListener('abort', abort, { once: true });
      raf = requestAnimationFrame(tick);
    });
  } finally { marker.remove(); }
  return { windows, partial, elapsedMs: performance.now() - begin };
}
