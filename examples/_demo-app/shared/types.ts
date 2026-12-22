// The adapter's public shape. Demos use these types and nothing from the package.
// All times are milliseconds on the page's performance.now() clock.

/** One gaze reading. Unclipped viewport CSS px; it can be off screen. Never clamp it. */
export interface GazeSample {
  x: number;
  y: number;
  /** When the camera frame behind this reading was captured. */
  t: number;
  /** How old the reading was on delivery (delivery time minus t). */
  ageMs: number;
  /** 'provisional' = before calibration, from a population average. Demos normally ignore it. */
  state: 'calibrated' | 'provisional';
  /** 0..1 from the package's live filter, when a fit is active. */
  fixation?: number;
}

/** A camera frame that produced no gaze. There is no position, on purpose. */
export interface GazeGap {
  t: number;
  reason: 'blink' | 'no-face' | 'stale' | 'low-quality' | 'other';
}

export interface BlinkEvent {
  phase: 'start' | 'end';
  /** Capture time of the frame where the eyes closed or reopened. */
  t: number;
  durationMs?: number;
}

/** Eye midpoint relative to the screen centre, in mm: x toward the viewer's right, y up, z = distance from the screen. */
export interface HeadPose {
  x: number;
  y: number;
  z: number;
  /** Radians. Positive yaw toward screen right, pitch up, roll clockwise as the viewer sees it. */
  yaw: number;
  pitch: number;
  roll: number;
  t: number;
}

/** The eyes just jumped. Arrives well before the gaze reading that says where they landed. */
export interface EyesMoved {
  t: number;
}

export type TrackerState =
  | 'idle' //        nothing running
  | 'starting' //    loading files, asking for the camera
  | 'ready' //       head and blink flowing; gaze not calibrated
  | 'calibrating' // dots on screen
  | 'tracking' //    calibrated gaze flowing
  | 'ended'; //      stopped, tab hidden, camera lost or failed

export type CalibrationOutcome =
  | { ok: true; medianPx: number; worstPx: number }
  | { ok: false; step: 'calibrate' | 'check'; reason: string };

export interface StartOptions {
  /** Which loops to run. 'face' is the fallback for machines that cannot afford both. */
  loops?: 'both' | 'face' | 'gaze';
  /**
   * Where blink events come from: our face loop, or the tracker package's own blink readings.
   * Default: the face loop when it runs (or `?blinks=package` in the address to try the other), the package when it does not.
   */
  blinks?: 'face' | 'package';
  /** Screen diagonal in inches, if the visitor gave one. Otherwise a 14-inch estimate. */
  diagonalInches?: number;
  /** A camera that is already open, from the setup card. The tracker takes it over and stops it. */
  stream?: MediaStream;
  onProgress?: (stage: string, done?: number, total?: number) => void;
}

/** Numbers for the debug overlay. Fields are null when a loop is not running. */
export interface TrackerStats {
  isolated: boolean;
  cpuThreads: number | null;
  /** Tracker frames processed and points produced since start, from the package itself. */
  processed: number | null;
  points: number | null;
  busyDrops: number | null;
  faceFrames: number | null;
  faceInferMs: number | null;
  /** Where face-loop frame times come from: 'captureTime' is the real thing. */
  faceClock: string | null;
  video: { width: number; height: number; frameRate: number | null } | null;
  packageVersion: string | null;
  /** How shut each eye reads (0 open, 1 shut), and the levels a blink starts and ends at. Null without the face loop. */
  lids: { left: number; right: number; open: number; start: number; end: number; closed: boolean } | null;
  /** What feeds onBlink right now. */
  blinkSource: 'face' | 'package' | 'simulator' | 'recording' | null;
}

/** A raw reading from the package, for measuring the tracker itself. No coordinates. */
export interface PackageReading {
  t: number;
  availableAt: number;
  state: string;
  reason: string | null;
  eyes: string;
  distanceMm: number | null;
  lateralMm: number | null;
}

export type Unsubscribe = () => void;

export interface Tracker {
  readonly kind: 'camera' | 'simulator' | 'replay';
  /** What the privacy badge says while this tracker runs. */
  readonly label: string;
  state(): TrackerState;
  /** Why the session ended, in plain words, when state is 'ended'. */
  endedBecause(): string | null;
  start(options?: StartOptions): Promise<void>;
  stop(): void;
  /** Calibration, then the mandatory six-dot check. Either can fail. */
  calibrate(): Promise<CalibrationOutcome>;
  onState(cb: (s: TrackerState) => void): Unsubscribe;
  onGaze(cb: (s: GazeSample) => void): Unsubscribe;
  onGazeGap(cb: (g: GazeGap) => void): Unsubscribe;
  onBlink(cb: (e: BlinkEvent) => void): Unsubscribe;
  onHead(cb: (p: HeadPose) => void): Unsubscribe;
  onEyesMoved(cb: (e: EyesMoved) => void): Unsubscribe;
  /** Lab only. */
  onPackageReading(cb: (r: PackageReading) => void): Unsubscribe;
  /** Median error from the last six-dot check, CSS px. Null until one has passed. */
  accuracyPx(): number | null;
  /** Worst dot of the last check. */
  worstPx(): number | null;
  /** Physical screen scale, from the screen size the host supplied. */
  pxPerMm(): number;
  stats(): TrackerStats;
}
