/** Host policy, not a claim about fixation accuracy or a hardware class. */
export type Processing = 'live' | 'deferred';
export type Execution = 'worker' | 'main';
export interface DevicePolicy {
  /** Minimum sustained delivery rate and maximum p90 delay for auto to select live. */
  readonly minLiveHz?: number;
  readonly maxLiveDelayMs?: number;
  /** Upper bound on admitted captures per second in deferred mode. */
  readonly deferredHz?: number;
  /** Includes the running prediction. No eviction of older samples. */
  readonly maxPending?: number;
  /** Maximum time spent catching up at any one phase boundary. */
  readonly maxDrainMs?: number;
}
export const liveDeadlineMs = 500;
export function devicePolicy(input: DevicePolicy = {}): Required<DevicePolicy> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Expected a device policy object');
  const policy = { minLiveHz: 4, maxLiveDelayMs: 250, deferredHz: 4, maxPending: 256, maxDrainMs: 120000 };
  for (const k of Object.keys(input)) if (!Object.hasOwn(policy, k)) throw new TypeError(`Unknown device policy: ${k}`);
  const result = Object.freeze({ ...policy, ...input });
  const between = (v: number, low: number, high: number) => Number.isFinite(v) && v >= low && v <= high;
  if (!between(result.minLiveHz, 1, 120) || !between(result.maxLiveDelayMs, 1, liveDeadlineMs) ||
      !between(result.deferredHz, 3, 120) || !Number.isInteger(result.maxPending) || !between(result.maxPending, 1, 512) ||
      !between(result.maxDrainMs, 1, 180000)) throw new RangeError('Invalid device policy');
  return result;
}

export interface DeviceCheck {
  readonly mode: Processing;
  readonly reason: 'within-budget' | 'latency' | 'rate';
  readonly execution: Execution;
  readonly cpuThreads: number;
  readonly observedHz: number;
  readonly usableHz: number;
  readonly p90Ms: number;
  readonly medianMs: number;
  readonly networkFrames: number;
  readonly missing: number;
  readonly late: number;
  readonly elapsedMs: number;
  readonly policy: Required<DevicePolicy>;
}

/** Start the clock after the first real prediction. No-face shortcuts do not
 * count as fast model calls. Include contention and loss in the delivered Hz. */
export class Probe {
  private first?: { at: number; frame: number; geometry: string };
  private delays: number[] = [];
  private missing = 0;
  constructor(private policy: Required<DevicePolicy>) {}
  observe(at: number, frame: number, geometry: string, delay: number, predicted: boolean,
    execution: Execution, cpuThreads: number): DeviceCheck | null {
    if (!this.first) {
      if (predicted) this.first = { at, frame, geometry };
      return null;
    }
    if (this.first.geometry !== geometry) throw new Error('Display changed during the device check. Start again.');
    if (predicted) this.delays.push(delay); else this.missing++;
    const elapsedMs = at - this.first.at;
    if (this.delays.length < 6 || elapsedMs < 1200) return null;
    const sorted = [...this.delays].sort((a, b) => a - b);
    const n = sorted.length;
    const late = sorted.filter(v => v > liveDeadlineMs).length;
    const p90Ms = sorted[Math.ceil(.9 * n) - 1]!;
    const usableHz = (n - late) * 1000 / elapsedMs;
    const reason = p90Ms > this.policy.maxLiveDelayMs ? 'latency' : usableHz < this.policy.minLiveHz ? 'rate' : 'within-budget';
    return Object.freeze({ mode: reason === 'within-budget' ? 'live' : 'deferred', reason, execution, cpuThreads,
      observedHz: (frame - this.first.frame) * 1000 / elapsedMs, usableHz, p90Ms, late,
      medianMs: (sorted[(n - 1) >> 1]! + sorted[n >> 1]!) / 2, networkFrames: n, missing: this.missing,
      elapsedMs, policy: this.policy });
  }
}
