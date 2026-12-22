/** All timestamps use one monotonic session clock, in milliseconds. */
export interface Clock {
  readonly nowMs: () => number;
}

export type Source = 'camera' | 'simulator';
export type Unsubscribe = () => void;
export type Subscribe<T> = (receive: (value: T) => void) => Unsubscribe;
export type NonEmpty<T> = readonly [T, ...T[]];

export interface Versioned {
  readonly id: string;
  readonly version: string;
}

/** Snapshot at capture, not the viewport at delivery. Changes affecting the fit invalidate its geometryId. */
export interface Viewport {
  readonly geometryId: string;
  readonly display: DisplayGeometry | null;
  readonly widthCssPx: number;
  readonly heightCssPx: number;
  readonly devicePixelRatio: number;
  /** Viewport origin on this display. Null when the host cannot determine it. */
  readonly displayOffsetCssPx: ScreenPoint | null;
  readonly scrollXCssPx: number;
  readonly scrollYCssPx: number;
}

/** A display's physical size is distinct from CSS dimensions and camera resolution. */
export interface DisplayGeometry {
  readonly source: 'measured' | 'estimated';
  readonly widthMm: number;
  readonly heightMm: number;
  readonly cameraPosition: 'top-center' | 'below' | 'side' | 'unknown';
}

/** Viewport fractions: top left (0,0), bottom right (1,1). Never device pixels. */
export interface TargetPoint {
  readonly xNorm: number;
  readonly yNorm: number;
}

/** Unclipped CSS pixels relative to the top-left of the captured viewport. */
export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

/** Positive yaw toward screen right, pitch up, roll clockwise as seen by the participant. */
export interface HeadPose {
  readonly yawDeg: number;
  readonly pitchDeg: number;
  readonly rollDeg: number;
  readonly distanceMm: number;
  readonly lateralMm?: number;
}

/** Screen-aligned changes from a stable reference, not an estimate of a point. */
export interface RelativeDirection {
  readonly referenceId: string;
  readonly rightDeg: number;
  readonly downDeg: number;
}

export type MissingReason =
  | 'no-face'
  | 'blink'
  | 'occluded'
  | 'stale'
  | 'dropped'
  | 'low-quality'
  | 'invalid-geometry';

/** Hindsight can use future frames and is therefore impossible on a live stream. */
export type Delivery =
  | { readonly processing: 'live'; readonly filter: 'raw' | 'causal' }
  | { readonly processing: 'deferred'; readonly filter: 'raw' | 'causal' | 'hindsight' };

export interface FrameInfo<S extends Source> {
  readonly source: S;
  readonly sessionId: string;
  readonly frameId: number;
  readonly capturedAtMs: number;
  readonly availableAtMs: number;
  readonly viewport: Viewport;
  readonly pose: HeadPose | null;
  readonly face: 'present' | 'absent' | 'unknown';
  readonly eyes: 'open' | 'closed' | 'unknown';
}

/** Immutable identity, never the fitted weights. A new fit or adapter gets a new revision. */
export interface FitRevision<S extends Source = 'camera'> {
  readonly kind: 'personal-fit';
  readonly source: S;
  readonly sessionId: string;
  readonly runId: string;
  readonly geometryId: string;
  readonly manifestSha256: string;
  readonly revision: number;
  readonly origin: 'calibration' | 'reanchor' | 'lora' | 'restored-profile';
  readonly activatedAtMs: number;
}

export interface UncalibratedGaze {
  readonly state: 'uncalibrated';
  readonly direction: RelativeDirection | null;
}

export interface ProvisionalGaze extends ScreenPoint {
  readonly state: 'provisional';
  readonly basis: 'population' | 'partial-fit';
}

/** A personal fit is active. This does NOT assert that it passed a validation exam. */
export interface CalibratedGaze<S extends Source = 'camera'> extends ScreenPoint {
  readonly state: 'calibrated';
  readonly fit: FitRevision<S>;
}

export interface MissingGaze {
  readonly state: 'missing';
  readonly reason: MissingReason;
}

export type Gaze<S extends Source = 'camera'> =
  | UncalibratedGaze
  | ProvisionalGaze
  | CalibratedGaze<S>
  | MissingGaze;

/** Feedback and diagnostics include failures; never fill gaps with a center point. */
export type TrackingFrame<S extends Source = 'camera'> = FrameInfo<S> & Delivery & Gaze<S>;
export type LiveFrame<S extends Source = 'camera'> = Extract<TrackingFrame<S>, { processing: 'live' }>;
export type GazeSample<S extends Source = 'camera'> = Extract<LiveFrame<S>, { state: 'calibrated' }>;
export type RecordedFrame<S extends Source = 'camera'> = FrameInfo<S> &
  Delivery &
  (CalibratedGaze<S> | MissingGaze);

/** Gate onGaze against the session's active revision. Not an accuracy threshold or a substitute for validation. */
export function isLiveSampleFor<S extends Source>(
  active: FitRevision<S>,
  frame: TrackingFrame<Source>,
): frame is GazeSample<S> {
  if (frame.state !== 'calibrated' || frame.processing !== 'live') return false;
  const { fit } = frame;
  return (
    active.kind === 'personal-fit' &&
    fit?.kind === 'personal-fit' &&
    (frame.filter === 'raw' || frame.filter === 'causal') &&
    frame.source === active.source &&
    fit.source === active.source &&
    frame.sessionId === active.sessionId &&
    fit.sessionId === active.sessionId &&
    frame.viewport.geometryId === active.geometryId &&
    fit.geometryId === active.geometryId &&
    fit.runId === active.runId &&
    fit.manifestSha256 === active.manifestSha256 &&
    fit.revision === active.revision &&
    fit.origin === active.origin &&
    fit.activatedAtMs === active.activatedAtMs &&
    Number.isFinite(frame.capturedAtMs) &&
    frame.capturedAtMs >= active.activatedAtMs &&
    Number.isFinite(frame.availableAtMs) &&
    frame.availableAtMs >= frame.capturedAtMs &&
    frame.face !== 'absent' &&
    frame.eyes !== 'closed' &&
    Number.isFinite(frame.x) &&
    Number.isFinite(frame.y)
  );
}
