// Head position in millimetres from face landmarks. Pure maths.
// Distance comes from iris size: the human iris is close to 11.7 mm across in everyone.
// The camera's field of view is assumed, so absolute distance is off by a constant
// factor. Parallax tolerates that; `gain` is the one knob.

export const IRIS_MM = 11.7;

export interface HeadSetup {
  /** Assumed horizontal field of view of the webcam, degrees. */
  fovDeg: number;
  /** Screen height in mm; the camera is taken to sit just above its top edge. */
  screenHeightMm: number;
  /** Gap between the camera and the top of the screen. */
  bezelMm: number;
  /** Multiplies the lateral and vertical offsets. */
  gain: number;
}

export const DEFAULT_HEAD_SETUP: HeadSetup = { fovDeg: 62, screenHeightMm: 190, bezelMm: 8, gain: 1 };

export interface Point2 {
  x: number;
  y: number;
}

/** MediaPipe face mesh indices (478-point model with irises). */
export const LM = {
  // Image-left eye (the viewer's right eye): iris centre and its horizontal edge points.
  irisA: { centre: 468, left: 471, right: 469 },
  irisB: { centre: 473, left: 476, right: 474 },
} as const;

export interface HeadPosition {
  x: number;
  y: number;
  z: number;
}

/**
 * @param irisA  centre and diameter (px) of one iris in the unmirrored camera image
 * @param irisB  same for the other
 * @param width  image width in px
 * @param height image height in px
 */
export function headFromIrises(
  irisA: { centre: Point2; diameterPx: number },
  irisB: { centre: Point2; diameterPx: number },
  width: number,
  height: number,
  setup: HeadSetup = DEFAULT_HEAD_SETUP,
): HeadPosition | null {
  const diameter = (irisA.diameterPx + irisB.diameterPx) / 2;
  if (!(diameter > 1)) return null;
  const focalPx = width / 2 / Math.tan((setup.fovDeg * Math.PI) / 360);
  const z = (focalPx * IRIS_MM) / diameter;
  const u = (irisA.centre.x + irisB.centre.x) / 2 - width / 2;
  const v = (irisA.centre.y + irisB.centre.y) / 2 - height / 2;
  // The camera faces the viewer, so the image is a mirror of the viewer's left and right.
  const x = (-u * z) / focalPx;
  const yFromCamera = (-v * z) / focalPx;
  return {
    x: x * setup.gain,
    y: (yFromCamera + setup.screenHeightMm / 2 + setup.bezelMm) * setup.gain,
    z,
  };
}

/** Yaw, pitch, roll in radians from MediaPipe's 4x4 facial transformation matrix (column-major). */
export function eulerFromMatrix(m: ArrayLike<number>): { yaw: number; pitch: number; roll: number } {
  const r = (row: number, col: number) => m[col * 4 + row] ?? 0;
  const pitch = Math.asin(Math.max(-1, Math.min(1, -r(1, 2))));
  const yaw = Math.atan2(r(0, 2), r(2, 2));
  const roll = Math.atan2(r(1, 0), r(1, 1));
  // MediaPipe's camera looks along -z with x to the image right; flip yaw so positive is toward screen right.
  return { yaw: -yaw, pitch, roll: -roll };
}

/** Screen size in mm from its diagonal and pixel shape. */
export function screenMm(diagonalInches: number, widthPx: number, heightPx: number): { widthMm: number; heightMm: number } {
  const scale = (diagonalInches * 25.4) / Math.hypot(widthPx, heightPx);
  return { widthMm: widthPx * scale, heightMm: heightPx * scale };
}

/**
 * Mac screens report a resolution that gives the model away, so their size need not be asked for.
 * Keyed by screen.width x screen.height at the default "looks like" setting. A Mac set to a
 * different scaling, and every other computer, falls through to the default.
 */
const MAC_SCREENS: Record<string, number> = {
  '1728x1117': 16.2, // MacBook Pro 16 (2021 on)
  '1512x982': 14.2, // MacBook Pro 14 (2021 on)
  '1470x956': 13.6, // MacBook Air 13 (2022 on)
  '1710x1112': 15.3, // MacBook Air 15
  '1792x1120': 16, // MacBook Pro 16 (2019)
  '1440x900': 13.3, // MacBook Air and Pro 13
  '1680x1050': 15.4, // MacBook Pro 15
  '2560x1440': 27, // iMac 27 and the Studio Display
};

/** What the tracker package itself assumes when it is told nothing. */
export const DEFAULT_DIAGONAL_INCHES = 14;

/** The screen's diagonal in inches, and whether it was recognised or is only the default. */
export function guessDiagonalInches(widthPx: number, heightPx: number, mac: boolean): { inches: number; known: boolean } {
  const inches = mac ? MAC_SCREENS[`${widthPx}x${heightPx}`] : undefined;
  return inches ? { inches, known: true } : { inches: DEFAULT_DIAGONAL_INCHES, known: false };
}
