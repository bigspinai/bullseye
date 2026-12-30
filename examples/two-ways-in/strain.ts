// Without a camera there are no real blinks, so the scene makes them: eyes dry out, and after 4 to 7 seconds
// they shut by themselves. Blinking by choice first starts the count again. No DOM, no clock of its own.
import { seededRandom } from '../_demo-app/shared/filters';

export const FORCED_BLINK_MS = 260;

export class Strain {
  private readonly random: () => number;
  private since = 0;
  private limit: number;
  constructor(seed: number) {
    this.random = seededRandom(seed);
    this.limit = this.draw();
  }
  private draw(): number {
    // Never longer than 6.8 s, never shorter than 4.
    return 4 + this.random() * 2.8;
  }
  /** 0 = fresh, 1 = shutting now. */
  get level(): number {
    return Math.min(1, this.since / this.limit);
  }
  /** Returns true when the eyes shut by themselves. */
  update(dtS: number): boolean {
    this.since += dtS;
    if (this.since < this.limit) return false;
    this.blinked();
    return true;
  }
  blinked(): void {
    this.since = 0;
    this.limit = this.draw();
  }
}
