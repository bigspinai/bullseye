// Small numeric helpers shared by the adapter, the debug overlay and the demos.
// Blink timing is never filtered; these are for head pose and for display only.

/** One Euro filter (Casiez, Roussel, Vogel 2012): smooth when still, quick when moving. */
export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private lastT = 0;
  constructor(private minCutoff = 1.0, private beta = 0.02, private dCutoff = 1.0) {}

  private static alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  /** t in milliseconds. */
  filter(value: number, t: number): number {
    if (this.x === null) {
      this.x = value;
      this.lastT = t;
      return value;
    }
    const dt = Math.max(1e-3, (t - this.lastT) / 1000);
    this.lastT = t;
    const rawDx = (value - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }

  reset(): void {
    this.x = null;
    this.dx = 0;
  }
}

export function median(values: readonly number[]): number {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function quantile(values: readonly number[], q: number): number {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;
}

export function stdev(values: readonly number[]): number {
  if (values.length < 2) return NaN;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1));
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

/** Small seeded generator so simulator runs and tests can be repeated exactly. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(random: () => number): number {
  const u = Math.max(1e-12, random());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

/** Counts events in a sliding window, for "readings a second" style numbers. */
export class RateMeter {
  private times: number[] = [];
  constructor(private windowMs = 5000) {}
  mark(t: number): void {
    this.times.push(t);
    this.trim(t);
  }
  perSecond(now: number): number {
    this.trim(now);
    if (!this.times.length) return 0;
    const span = Math.min(this.windowMs, now - this.times[0]! + 1);
    return span < 500 ? 0 : (this.times.length / span) * 1000;
  }
  private trim(now: number): void {
    while (this.times.length && this.times[0]! < now - this.windowMs) this.times.shift();
  }
}

/**
 * Holds a head position still against the wobble in its measurement.
 *
 * A head that is sitting still is never measured as still, and anything drawn from it trembles.
 * So on each axis a movement smaller than the wobble moves next to nothing: the steady position
 * only drifts toward the measurements, slowly enough to average the wobble away (a couple of
 * seconds), which keeps it centred and lets it settle after a move. Beyond the wobble it follows
 * at once, trailing by the width of the wobble.
 *
 * The defaults come from a real camera (MacBook Pro 16, Dec 18 2026, sitting still for 10 s):
 * standard deviation 0.2 mm sideways, 1.1 mm up and down, 2.0 mm toward and away. Each limit is
 * about 3.5 of those. Distance is the noisiest axis and leaning is slow, so it follows more gently.
 */
/** Share of the remaining distance taken up on each reading while inside the wobble (30 readings a second). */
const SETTLE = 0.015;

export class SteadyHead {
  private at: { x: number; y: number; z: number } | null = null;
  constructor(
    readonly still = { x: 1, y: 4, z: 7 },
    private readonly follow = { x: 0.6, y: 0.6, z: 0.25 },
  ) {}

  push(measured: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const at = (this.at ??= { x: measured.x, y: measured.y, z: measured.z });
    for (const axis of ['x', 'y', 'z'] as const) {
      const d = measured[axis] - at[axis];
      const beyond = Math.abs(d) - this.still[axis];
      if (beyond > 0) at[axis] += Math.sign(d) * beyond * this.follow[axis];
      else at[axis] += d * SETTLE;
    }
    return { ...at };
  }

  /** Whether two steady positions are within a share of one wobble of each other. */
  near(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, share = 1): boolean {
    const { x, y, z } = this.still;
    return Math.abs(a.x - b.x) < x * share && Math.abs(a.y - b.y) < y * share && Math.abs(a.z - b.z) < z * share;
  }

  reset(): void {
    this.at = null;
  }
}
