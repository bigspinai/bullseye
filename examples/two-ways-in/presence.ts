// Can we see the viewer's eyes? Tells three things apart that all look like "no gaze right now":
// a blink, eyes kept shut, and a face that has gone. No DOM and no clock of its own.
//
// What the adapter gives us, on a camera:
//  - head positions about 25 times a second, but none while the eyes are shut and none without a face.
//    On a slow computer only two or three times a second
//  - a blink start when the eyes shut and an end when they open. If the face goes in between, the end never comes
//  - from the tracker package, a gap for every frame with no gaze, with a reason: 'blink' or 'no-face'
//  - gaze readings, which can be up to 400 ms old on arrival: one can land well after the face has gone
//
// So everything is judged by capture time, never by arrival, and:
//  - eyes open, and nothing seen for LOST_MS, or for 2.5 times the usual wait where that is longer: the face has gone
//  - eyes shut: silence is normal, because head positions stop. Only a 'no-face' gap, or a silence
//    far longer than the gap between two readings, says the face has gone
//  - a closure whose end never came is over once readings that need open eyes keep arriving: the face
//    went mid-blink and came back, and the blink detector drops the end when that happens
//  - a run of 'no-face' gaps counts even while head positions keep coming (the simulator does that when
//    the pointer leaves the page): without gaze there is nothing to play with
import { median } from '../_demo-app/shared/filters';
import type { BlinkEvent, EyesMoved, GazeGap, GazeSample, HeadPose } from '../_demo-app/shared/tracker-adapter';

/** The night should pause within 300 ms of the face going. One frame of that is kept back for drawing it. */
export const LOST_MS = 280;
/** Eyes shut and complete silence: no reading of any kind for this long means the face has gone. */
export const SILENT_SHUT_MS = 1200;
/** The face is there but no gaze has come for this long: also "I can't see your eyes". */
export const NO_GAZE_MS = 1800;
/** How long the eyes must be back, with a fresh gaze reading, before the night goes on. */
export const BACK_MS = 350;

export type Lost = 'face' | 'gaze' | null;

export class Presence {
  /** Capture time of the last thing that proves a face was there. */
  private seen: number;
  private headAt = -Infinity;
  /** The latest waits between two head positions, ms. A blink or a lost face adds one long one, which the median ignores. */
  private readonly headWaits: number[] = [];
  private gazeAt: number;
  private shutAt: number | null = null;
  /** Capture times of the first and latest gap in an unbroken run of 'no-face' gaps. */
  private noFace: { first: number; last: number; count: number } | null = null;
  private backSince: number | null = null;
  lost: Lost = null;
  /** When the eyes were last known to be there, set at the moment they are called lost. */
  lostFrom = 0;

  /** The usual wait between two updates where that is long, ms: what was captured since the last one has not been seen yet. */
  frameMs = 0;
  /** Readings since the closure began that need open eyes. */
  private openSigns = 0;

  /** headNeedsOpenEyes: true on a camera, whose head positions stop during a blink. The simulator's do not. */
  constructor(now: number, private readonly headNeedsOpenEyes = false) {
    this.seen = this.gazeAt = now;
  }

  /** Capture time of the last proof that a face was there. */
  get lastSeen(): number {
    return this.seen;
  }

  get shut(): boolean {
    return this.shutAt !== null;
  }

  /** When the present closure began, or null with the eyes open. */
  get shutSince(): number | null {
    return this.shutAt;
  }

  onHead(e: Pick<HeadPose, 't'>): void {
    if (this.headAt > -Infinity && e.t > this.headAt) {
      this.headWaits.push(e.t - this.headAt);
      if (this.headWaits.length > 9) this.headWaits.shift();
    }
    this.headAt = Math.max(this.headAt, e.t);
    this.see(e.t);
    if (this.headNeedsOpenEyes) this.openSign(e.t, 1);
  }

  onGaze(e: Pick<GazeSample, 't'>): void {
    this.gazeAt = Math.max(this.gazeAt, e.t);
    this.see(e.t);
    // Only a reading captured after the gaps ends the run: a late one from before proves nothing.
    if (this.noFace && e.t > this.noFace.last) this.noFace = null;
    this.openSign(e.t, 2);
  }

  /** Four points' worth of open-eye readings, captured well after the eyes shut, end a closure that never ended. */
  private openSign(t: number, weight: number): void {
    if (this.shutAt === null || t < this.shutAt + 150) return;
    this.openSigns += weight;
    if (this.openSigns >= 4) this.shutAt = null;
  }

  onEyesMoved(e: EyesMoved): void {
    this.see(e.t);
  }

  onGap(e: GazeGap): void {
    if (e.reason === 'no-face') {
      if (this.noFace) {
        this.noFace.last = Math.max(this.noFace.last, e.t);
        this.noFace.count++;
      } else this.noFace = { first: e.t, last: e.t, count: 1 };
      return;
    }
    if (e.reason === 'blink') {
      // Shut eyes in a face we can see. Gaze is not expected, so its clock waits too.
      this.see(e.t);
      this.gazeAt = Math.max(this.gazeAt, e.t);
      this.noFace = null;
    }
    // 'stale', 'low-quality' and 'other' say nothing about whether a face was there.
  }

  onBlink(e: BlinkEvent): void {
    this.see(e.t);
    if (e.phase === 'start') {
      this.shutAt = e.t;
      this.openSigns = 0;
    }
    else {
      this.shutAt = null;
      this.gazeAt = Math.max(this.gazeAt, e.t);
    }
  }

  private see(t: number): void {
    this.seen = Math.max(this.seen, t);
  }

  update(now: number): Lost {
    const verdict = this.judge(now);
    if (this.lost === null) {
      if (verdict) {
        this.lost = verdict;
        this.lostFrom = verdict === 'gaze' ? now : Math.min(now, this.noFace ? Math.min(this.seen, this.noFace.first) : this.seen);
        this.backSince = null;
        // Whatever closure was open belongs to the lost face, not to a blink.
        if (verdict === 'face') this.shutAt = null;
      }
      return this.lost;
    }
    // Lost. Back only when nothing is wrong, the eyes are open, and a gaze reading taken since proves it.
    const well = verdict === null && !this.shut && this.gazeAt > this.lostFrom;
    if (!well) this.backSince = null;
    else {
      this.backSince ??= now;
      if (now - this.backSince >= BACK_MS) {
        this.lost = null;
        this.backSince = null;
      }
    }
    return this.lost;
  }

  /** How long silence is normal with the eyes open: a fixed time would call every wait on a slow computer a lost face. */
  private patience(): number {
    if (this.headWaits.length < 3) return SILENT_SHUT_MS;
    return Math.min(SILENT_SHUT_MS, Math.max(LOST_MS, 2.5 * median(this.headWaits)) + this.frameMs);
  }

  private judge(now: number): Lost {
    const silent = now - this.seen;
    const patience = this.patience();
    const headSilent = now - this.headAt >= patience;
    if (this.noFace) {
      const run = now - this.noFace.first;
      // One stray gap is not enough while head positions keep coming; two in a row are.
      if (run >= LOST_MS && (this.noFace.count >= 2 || headSilent)) return 'face';
      // The package says no face and nothing at all has been seen since: no need to wait for more.
      if (silent >= LOST_MS && this.noFace.last > this.seen) return 'face';
    }
    if (this.shutAt !== null) return silent >= SILENT_SHUT_MS ? 'face' : null;
    // Head positions are the fast signal. Where they have never come, only gaps and gaze can tell.
    if (this.headAt > -Infinity && silent >= patience) return 'face';
    if (now - this.gazeAt >= NO_GAZE_MS) return 'gaze';
    return null;
  }

  /** The page itself stood still for a while (a long frame): nothing was missed, nothing was seen. */
  shift(ms: number): void {
    this.seen += ms;
    this.gazeAt += ms;
    if (this.headAt > -Infinity) this.headAt += ms;
    if (this.shutAt !== null) this.shutAt += ms;
    if (this.noFace) {
      this.noFace.first += ms;
      this.noFace.last += ms;
    }
  }
}
