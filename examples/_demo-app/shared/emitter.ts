import type {
  BlinkEvent, EyesMoved, GazeGap, GazeSample, HeadPose, PackageReading, TrackerState, Unsubscribe,
} from './types';

export class Emitter<T> {
  private listeners = new Set<(value: T) => void>();
  on = (cb: (value: T) => void): Unsubscribe => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  emit(value: T): void {
    for (const cb of [...this.listeners]) cb(value);
  }
  get size(): number {
    return this.listeners.size;
  }
}

/** The streams every tracker implementation exposes, in one place. */
export class Streams {
  readonly state = new Emitter<TrackerState>();
  readonly gaze = new Emitter<GazeSample>();
  readonly gap = new Emitter<GazeGap>();
  readonly blink = new Emitter<BlinkEvent>();
  readonly head = new Emitter<HeadPose>();
  readonly eyesMoved = new Emitter<EyesMoved>();
  readonly reading = new Emitter<PackageReading>();
  readonly api = {
    onState: this.state.on,
    onGaze: this.gaze.on,
    onGazeGap: this.gap.on,
    onBlink: this.blink.on,
    onHead: this.head.on,
    onEyesMoved: this.eyesMoved.on,
    onPackageReading: this.reading.on,
  };
}
