import type { Session } from './session';
import type { Tracker } from './tracker-adapter';

export interface DemoContext {
  tracker: Tracker;
  session: Session;
  debug: boolean;
  /** ?gaze=1: the visitor asked to see where the tracker reads their eyes. The shell draws the readings; a demo may add its own. */
  showGaze: boolean;
  /**
   * For demos that start without calibration (needGaze false) and get better with gaze:
   * the shell unmounts the demo, runs the dots, and mounts it again with gaze running.
   * Check `tracker.state() === 'tracking'` to know whether gaze is available.
   */
  requestGaze(): void;
  /** Gaze is running but reads wrong: the shell unmounts the demo, sets the tracker up again from the beginning, and mounts it again. */
  setUpAgain(): void;
}

export interface MountedDemo {
  unmount(): void;
  /** One line for the debug overlay. */
  debugLine?(): string;
}

export interface Demo {
  id: string;
  title: string;
  blurb: string;
  /** True when the demo needs calibrated gaze; false when head and blink are enough. */
  needGaze: boolean;
  /**
   * For a demo made for gaze that still works without it (needGaze false). Setup calibrates
   * first; only when that fails is the visitor offered the demo without gaze, on a button
   * with this label.
   */
  gazeFirst?: { fallback: string };
  /** `stage` fills the viewport, so viewport gaze coordinates are stage coordinates. */
  mount(stage: HTMLElement, ctx: DemoContext): MountedDemo;
}
