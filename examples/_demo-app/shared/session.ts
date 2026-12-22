// One tracker session for all the demos. Demos mount and unmount inside a single page,
// because navigating away or opening a second page would close the camera and lose the fit.
import { Emitter } from './emitter';
import { createTracker, type Tracker, type TrackerChoice } from './tracker-adapter';

export class Session {
  tracker: Tracker | null = null;
  /** Fires whenever the tracker is replaced or its state changes. */
  readonly changed = new Emitter<void>();
  private offState: (() => void) | null = null;

  async choose(choice: TrackerChoice | { replay: string }): Promise<Tracker> {
    this.end();
    const tracker = await createTracker(choice);
    this.tracker = tracker;
    this.offState = tracker.onState(() => this.changed.emit());
    this.changed.emit();
    return tracker;
  }

  /** Stop everything. For the camera this turns the camera off. */
  end(): void {
    const tracker = this.tracker;
    if (!tracker) return;
    if (tracker.state() !== 'ended' && tracker.state() !== 'idle') tracker.stop();
  }

  /** Forget a finished tracker so the visitor can start again. */
  clear(): void {
    this.end();
    this.offState?.();
    this.offState = null;
    this.tracker = null;
    this.changed.emit();
  }

  get running(): boolean {
    const s = this.tracker?.state();
    return s === 'starting' || s === 'ready' || s === 'calibrating' || s === 'tracking';
  }
}
