import type { MissingReason, ScreenPoint } from '../gaze.js';
import type { CaptureWindow } from '../calibration/types.js';
import type { ErrorDistribution } from './types.js';
import { median } from './budgets.js';

/** Fractions of a sparse sample of the padded eye crop, before equalization.
 * The crop includes skin and sometimes background. This is not a glare detector. */
export interface Exposure { readonly bright: number; readonly dark: number }
export function exposure(pixels: Uint8ClampedArray): Exposure {
  let bright = 0, dark = 0, n = 0;
  for (let i = 0; i + 2 < pixels.length; i += 16) {
    const y = (54 * pixels[i]! + 183 * pixels[i + 1]! + 19 * pixels[i + 2]!) / 256;
    if (y >= 250) bright++;
    if (y <= 5) dark++;
    n++;
  }
  if (!n) throw new RangeError('Empty eye region');
  return { bright: bright / n, dark: dark / n };
}

export interface ObservedFrame {
  readonly capturedAtMs: number;
  readonly availableAtMs: number;
  readonly timing: 'capture' | 'presentation' | 'callback';
  readonly reason: MissingReason | null;
  readonly exposure?: Exposure;
}
export interface SignalSummary {
  readonly processed: number;
  readonly usable: number;
  readonly lossFraction: number | null;
  readonly missing: Partial<Record<MissingReason, number>>;
  readonly latencyMs: ErrorDistribution | null;
  readonly clocks: Record<ObservedFrame['timing'], number>;
  readonly exposure: (Exposure & { readonly readings: number }) | null;
}
export function distribution(samples: number[]): ErrorDistribution | null {
  if (!samples.length) return null;
  const sorted = samples.slice().sort((a, b) => a - b);
  return { median: median(sorted), p90: sorted[Math.ceil(.9 * sorted.length) - 1]! };
}

export function summarizeSignal(frames: readonly ObservedFrame[]): SignalSummary {
  const missing: Partial<Record<MissingReason, number>> = {};
  const clocks = { capture: 0, presentation: 0, callback: 0 };
  const bright: number[] = [], dark: number[] = [], latency: number[] = [];
  let usable = 0;
  for (const f of frames) {
    clocks[f.timing]++;
    if (f.reason) missing[f.reason] = (missing[f.reason] ?? 0) + 1;
    else usable++;
    if (f.exposure) { bright.push(f.exposure.bright); dark.push(f.exposure.dark); }
    latency.push(f.availableAtMs - f.capturedAtMs);
  }
  return { processed: frames.length, usable, missing, clocks, latencyMs: distribution(latency),
    lossFraction: frames.length ? (frames.length - usable) / frames.length : null,
    exposure: bright.length ? { readings: bright.length, bright: median(bright), dark: median(dark) } : null };
}

export interface ExamObservation extends ObservedFrame {
  readonly point: ScreenPoint | null;
  readonly rollDeg?: number;
  readonly lateralMm?: number;
}
export interface BlockQuality extends SignalSummary {
  readonly jitterRmsCssPx: number | null;
  readonly jitterPairs: number;
  readonly intervalMs: number | null;
  readonly rollDeg: number | null;
  readonly lateralMm: number | null;
}

/** RMS displacement of adjacent processed estimates on one stationary target.
 * Never join across missing readings, long stalls or different targets. */
export function blockQuality(windows: readonly CaptureWindow[], frames: readonly ExamObservation[]): BlockQuality {
  const inside: ExamObservation[] = [];
  const gaps: number[] = [], roll: number[] = [], lateral: number[] = [];
  let squares = 0;
  for (const window of windows) {
    let previous: ExamObservation | null = null;
    for (const f of frames) {
      if (f.capturedAtMs < window.fromMs || f.capturedAtMs >= window.untilMs) continue;
      inside.push(f);
      if (!f.point || f.reason) { previous = null; continue; }
      if (Number.isFinite(f.rollDeg)) roll.push(f.rollDeg!);
      if (Number.isFinite(f.lateralMm)) lateral.push(f.lateralMm!);
      if (previous?.point) {
        const gap = f.capturedAtMs - previous.capturedAtMs;
        if (gap > 0 && gap <= 500) {
          squares += (f.point.x - previous.point.x) ** 2 + (f.point.y - previous.point.y) ** 2;
          gaps.push(gap);
        }
      }
      previous = f;
    }
  }
  return { ...summarizeSignal(inside), jitterPairs: gaps.length,
    jitterRmsCssPx: gaps.length ? Math.sqrt(squares / gaps.length) : null,
    intervalMs: gaps.length ? median(gaps) : null, rollDeg: roll.length ? median(roll) : null,
    lateralMm: lateral.length ? median(lateral) : null };
}
