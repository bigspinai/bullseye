// Blink start and end from the two eyeBlink blendshapes, one value pair per camera frame.
// Pure logic, no smoothing: timing comes straight from frame capture times.
import type { BlinkEvent } from './types';

export interface BlinkThresholds {
  start: number;
  end: number;
  baseline: number;
}

/** The lids have reopened once they are this far back down toward the open level from the most shut they were. */
const REOPENED = 0.4;
/** Reopening is always at least this far under closing, so lids that hover between the two are not a string of blinks. */
const APART = 0.08;

export class BlinkDetector {
  private closedSince: number | null = null;
  /** The most shut the lids have been in the blink under way. */
  private peak = 0;
  private openValues: number[] = [];
  private baseline = 0.1;

  /** Thresholds follow the person's own open-eye level once a second or so of frames has been seen. */
  thresholds(): BlinkThresholds {
    const headroom = 1 - this.baseline;
    const start = Math.min(0.65, Math.max(0.3, this.baseline + 0.45 * headroom));
    return { baseline: this.baseline, start, end: Math.min(start - APART, Math.max(0.2, this.baseline + 0.25 * headroom)) };
  }

  get closed(): boolean {
    return this.closedSince !== null;
  }

  /** Feed every frame. Returns an event when the eyes close or reopen. */
  push(t: number, left: number, right: number): BlinkEvent | null {
    const th = this.thresholds();
    const lower = Math.min(left, right);
    const upper = Math.max(left, right);
    if (this.closedSince === null) {
      if (lower > th.start) {
        this.closedSince = t;
        this.peak = upper;
        return { phase: 'start', t };
      }
      // Learn the open-eye level from every frame outside a blink, high or not: with the eyes on the
      // lower half of a laptop the lids are well down, and an open eye can read 0.4. The middle of
      // the last three seconds is not moved by the few frames of a lid on its way.
      this.openValues.push((left + right) / 2);
      if (this.openValues.length > 90) this.openValues.shift();
      if (this.openValues.length >= 20) {
        const sorted = [...this.openValues].sort((a, b) => a - b);
        this.baseline = sorted[sorted.length >> 1]!;
      }
      return null;
    }
    // Open again: down to the open level, or most of the way there from where the lids were. Without
    // the second, eyes that rest above the first would stay "shut" and every later blink be lost.
    this.peak = Math.max(this.peak, upper);
    const reopened = Math.min(th.start - APART, Math.max(th.end, th.baseline + REOPENED * (this.peak - th.baseline)));
    if (upper < reopened) {
      const durationMs = t - this.closedSince;
      this.closedSince = null;
      return { phase: 'end', t, durationMs };
    }
    return null;
  }

  /** The face was lost: close any open blink without inventing an end time. */
  reset(): void {
    this.closedSince = null;
  }
}

/**
 * Blink start and end from the tracker package's own readings: a reading that is missing with
 * reason 'blink', or one that reports the eyes as closed. The package produces these without
 * running its gaze network, so on a fast machine they arrive within a frame or two.
 * Times are the readings' capture times.
 */
export class PackageBlinkDetector {
  private closedSince: number | null = null;
  /** Capture time of the last reading that showed open eyes, for measuring onset delay. */
  lastOpenT: number | null = null;

  get closed(): boolean {
    return this.closedSince !== null;
  }

  push(reading: { t: number; state: string; reason: string | null; eyes: string }): BlinkEvent | null {
    const closed = (reading.state === 'missing' && reading.reason === 'blink') || reading.eyes === 'closed';
    if (closed) {
      if (this.closedSince !== null) return null;
      this.closedSince = reading.t;
      return { phase: 'start', t: reading.t };
    }
    // A reading that says nothing about the eyes (no face, stale, too poor to use) neither starts nor ends a blink.
    if (reading.state === 'missing') {
      if (reading.reason === 'no-face') this.closedSince = null;
      return null;
    }
    this.lastOpenT = reading.t;
    if (this.closedSince === null) return null;
    const durationMs = reading.t - this.closedSince;
    this.closedSince = null;
    return { phase: 'end', t: reading.t, durationMs };
  }
}

/** A jump in eye direction between frames, from the eyeLook blendshapes. Thresholds need tuning on a camera. */
export class EyesMovedDetector {
  private history: { t: number; h: number; v: number }[] = [];
  private lastFired = -Infinity;
  constructor(public threshold = 0.14, private windowMs = 110, private refractoryMs = 250) {}

  /** h and v are signed eye-direction values in roughly -1..1. Returns true on a jump. */
  push(t: number, h: number, v: number, blinking: boolean): boolean {
    if (blinking) {
      this.history.length = 0;
      return false;
    }
    this.history.push({ t, h, v });
    while (this.history.length && this.history[0]!.t < t - this.windowMs) this.history.shift();
    const oldest = this.history[0]!;
    const jump = Math.hypot(h - oldest.h, v - oldest.v);
    if (jump > this.threshold && t - this.lastFired > this.refractoryMs) {
      this.lastFired = t;
      this.history = [{ t, h, v }];
      return true;
    }
    return false;
  }
}
