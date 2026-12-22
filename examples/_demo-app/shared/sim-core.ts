// The simulator's behaviour without any DOM: feed it a pointer, tick it, get tracker events.
// By default it is as slow, late and noisy as the real tracker. A demo tuned against
// a perfect mouse position breaks on real gaze, so `ideal` is for debugging only.
import { Streams } from './emitter';
import { gaussian, median, seededRandom } from './filters';
import type { HeadPose } from './types';

export interface SimProfile {
  name: 'realistic' | 'ideal';
  /** Gaze readings a second. */
  gazeHz: number;
  /** How late each reading arrives, ms. */
  delayMs: number;
  /** Constant offset for the session, px. */
  biasPx: number;
  /** Per-reading scatter (standard deviation per axis), px. */
  jitterPx: number;
}

export const REALISTIC: SimProfile = { name: 'realistic', gazeHz: 4, delayMs: 250, biasPx: 45, jitterPx: 50 };
export const IDEAL: SimProfile = { name: 'ideal', gazeHz: 60, delayMs: 0, biasPx: 0, jitterPx: 0 };

interface Pending {
  x: number;
  y: number;
  t: number;
  deliverAt: number;
}

export class SimCore {
  readonly streams = new Streams();
  private random: () => number;
  private bias: { x: number; y: number };
  private pointer: { x: number; y: number } | null = null;
  private trail: { t: number; x: number; y: number }[] = [];
  private eyesClosedSince: number | null = null;
  private autoOpenAt: number | null = null;
  private pending: Pending[] = [];
  private nextCapture = 0;
  private nextHead = 0;
  private lastEyesMoved = -Infinity;
  private calibrated = false;
  private head = { x: 0, y: 0, z: 550 };
  readonly medianErrorPx: number;
  readonly worstErrorPx: number;

  constructor(readonly profile: SimProfile = REALISTIC, seed = 20261217) {
    this.random = seededRandom(seed);
    const angle = this.random() * Math.PI * 2;
    this.bias = { x: Math.cos(angle) * profile.biasPx, y: Math.sin(angle) * profile.biasPx };
    // The honest accuracy of this noise model, measured the way the six-dot check would.
    const probe = seededRandom(seed ^ 0x9e3779b9);
    const errors = Array.from({ length: 600 }, () =>
      Math.hypot(this.bias.x + gaussian(probe) * profile.jitterPx, this.bias.y + gaussian(probe) * profile.jitterPx));
    this.medianErrorPx = Math.round(median(errors));
    this.worstErrorPx = Math.round([...errors].sort((a, b) => a - b)[Math.floor(errors.length * 0.9)]!);
  }

  setCalibrated(value: boolean): void {
    this.calibrated = value;
  }

  /** null = the pointer left the page: there is no gaze to report. */
  setPointer(point: { x: number; y: number } | null, now: number): void {
    this.pointer = point;
    if (!point) {
      this.trail.length = 0;
      return;
    }
    this.trail.push({ t: now, x: point.x, y: point.y });
    // Keep one point from before the window, so a jump from a resting pointer still counts.
    while (this.trail.length > 2 && this.trail[1]!.t < now - 120) this.trail.shift();
    // The face loop is fast: a jump of the eyes is noticed long before the gaze reading lands.
    const oldest = this.trail[0]!;
    if (Math.hypot(point.x - oldest.x, point.y - oldest.y) > 110 && now - this.lastEyesMoved > 250) {
      this.lastEyesMoved = now;
      this.trail = [{ t: now, x: point.x, y: point.y }];
      this.streams.eyesMoved.emit({ t: now });
    }
  }

  setEyesClosed(closed: boolean, now: number): void {
    if (closed && this.eyesClosedSince === null) {
      this.eyesClosedSince = now;
      this.streams.blink.emit({ phase: 'start', t: now });
    } else if (!closed && this.eyesClosedSince !== null) {
      const durationMs = now - this.eyesClosedSince;
      this.eyesClosedSince = null;
      this.autoOpenAt = null;
      this.streams.blink.emit({ phase: 'end', t: now, durationMs });
    }
  }

  /** A blink of fixed length. */
  blink(durationMs: number, now: number): void {
    if (this.eyesClosedSince !== null) return;
    this.setEyesClosed(true, now);
    this.autoOpenAt = now + durationMs;
  }

  setHead(head: Partial<{ x: number; y: number; z: number }>): void {
    Object.assign(this.head, head);
  }

  get headPosition(): Readonly<{ x: number; y: number; z: number }> {
    return this.head;
  }

  tick(now: number): void {
    if (this.autoOpenAt !== null && now >= this.autoOpenAt) this.setEyesClosed(false, this.autoOpenAt);

    const p = this.profile;
    if (now >= this.nextCapture) {
      const period = 1000 / p.gazeHz;
      this.nextCapture = now + period * (p.name === 'ideal' ? 1 : 0.8 + this.random() * 0.4);
      if (this.eyesClosedSince !== null) {
        // Like the package: a closed eye skips the gaze network, so the gap arrives quickly.
        this.streams.gap.emit({ t: now, reason: 'blink' });
      } else if (!this.pointer) {
        this.streams.gap.emit({ t: now, reason: 'no-face' });
      } else {
        const spread = this.calibrated ? 1 : 1.6;
        this.pending.push({
          x: this.pointer.x + (this.bias.x + gaussian(this.random) * p.jitterPx) * spread,
          y: this.pointer.y + (this.bias.y + gaussian(this.random) * p.jitterPx) * spread,
          t: now,
          deliverAt: now + p.delayMs * (p.name === 'ideal' ? 1 : 0.8 + this.random() * 0.5),
        });
      }
    }
    while (this.pending.length && this.pending[0]!.deliverAt <= now) {
      const r = this.pending.shift()!;
      this.streams.gaze.emit({
        x: r.x, y: r.y, t: r.t, ageMs: now - r.t, state: this.calibrated ? 'calibrated' : 'provisional',
      });
    }
    if (now >= this.nextHead) {
      this.nextHead = now + 1000 / 30;
      const pose: HeadPose = {
        // As noisy as a real camera: a test page measured these standard deviations on a
        // MacBook Pro 16 with a person sitting still (Dec 18 2026).
        x: this.head.x + gaussian(this.random) * 0.2,
        y: this.head.y + gaussian(this.random) * 1.1,
        z: this.head.z + gaussian(this.random) * 2.0,
        yaw: 0, pitch: 0, roll: 0, t: now,
      };
      this.streams.head.emit(pose);
    }
  }
}
