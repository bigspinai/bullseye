import type { HeadPose, MissingGaze, ProvisionalGaze } from '../gaze.js';
import { recipe } from './assets.js';
import { localCanvas, type CameraImage, type Landmark, type Network, type PhysicalScreen, type Region, type Vision } from './runtime.js';
import { toViewport, type ScreenView } from '../geometry/viewport.js';
import { exposure, type Exposure } from '../validation/quality.js';

export type Estimate = (MissingGaze | (ProvisionalGaze & { basis: 'population' })) & { pose: HeadPose | null; exposure?: Exposure };

/** Same padded eye crop as DropIn. Landmarks and lens coordinates are still
 * relative to the original unmirrored camera image, not the subimage. */
export function region(points: Float64Array, width: number, height: number): Region | null {
  const xs = recipe.crop.map(i => points[3 * i]!);
  const ys = recipe.crop.map(i => points[3 * i + 1]!);
  const span = Math.max(...xs) - Math.min(...xs);
  const padX = Math.max(24, 0.35 * span);
  const padY = Math.max(24, 0.65 * Math.max(Math.max(...ys) - Math.min(...ys), 0.25 * span));
  const x = Math.max(0, Math.floor(Math.min(...xs) - padX));
  const y = Math.max(0, Math.floor(Math.min(...ys) - padY));
  const w = Math.min(width, Math.ceil(Math.max(...xs) + padX)) - x;
  const h = Math.min(height, Math.ceil(Math.max(...ys) + padY)) - y;
  return w >= 16 && h >= 8 ? { x, y, w, h } : null;
}

export function prepare(runtime: Vision, image: CameraImage, landmarks: Landmark[] | undefined,
  guess: number[] | null, ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D) {
  const lost = (reason: MissingGaze['reason'], pose: HeadPose | null = null) => ({ state: 'missing' as const, reason, pose });
  if (!landmarks?.length) return lost('no-face');
  if (landmarks.length < 478 || !landmarks.every(p => [p.x, p.y, p.z].every(Number.isFinite))) return lost('low-quality');
  const { width, height } = image;
  const f = runtime.features;
  const cam = f.defaultWebcamCamera(width, height);
  const points = f.mpLandmarksToPx3d(landmarks, width, height);
  const ear = f.computeEar(points);
  const head = f.solveHeadPose6(points, cam, guess);
  const distanceMm = head.cen[2];
  if (![ear, ...head.cen, ...head.RN, head.yawDeg, head.pitchDeg, head.rollDeg].every(Number.isFinite) ||
      distanceMm < recipe.depthMm[0] || distanceMm > recipe.depthMm[1]) return lost('low-quality');
  // The camera sees a non-mirrored face. Expose the participant's axes.
  const pose = {
    yawDeg: head.yawDeg, pitchDeg: -head.pitchDeg, rollDeg: -head.rollDeg,
    distanceMm, lateralMm: -head.cen[0],
  };
  if (ear < recipe.blinkEar) return lost('blink', pose);
  const roi = region(points, width, height);
  if (!roi) return lost('low-quality', pose);
  const { x, y, w, h } = roi;
  if (ctx.canvas.width < w) ctx.canvas.width = w;
  if (ctx.canvas.height < h) ctx.canvas.height = h;
  let pixels: Uint8ClampedArray;
  try {
    ctx.drawImage(image, x, y, w, h, 0, 0, w, h);
    pixels = ctx.getImageData(0, 0, w, h).data;
  } finally { ctx.clearRect(0, 0, w, h); }
  const light = exposure(pixels);
  let strip: Uint8Array;
  try { strip = f.warpFrontalEyeStrip36x144(pixels, width, height, points, head.RN, cam, roi); }
  finally { pixels.fill(0); }
  const { geom56, cues7 } = f.computeSkull3dGeom56AndCues7(points, head.RN, cam);
  if (!geom56.every(Number.isFinite) || !cues7.every(Number.isFinite)) { strip.fill(0); return lost('low-quality', pose); }
  return {
    state: 'ready' as const, pose, exposure: light, nextGuess: [...head.rvec, ...head.tvec], strip, geom56, cues7,
    rotation: Float32Array.from(head.RN), center: Float32Array.from(head.cen),
  };
}

export type Prepared = Extract<ReturnType<typeof prepare>, { state: 'ready' }>;
export type NetworkInput = Pick<Prepared, 'strip' | 'geom56' | 'cues7'>;

export function angles(runtime: Network, frame: NetworkInput, early: Float32Array) {
  return runtime.heads.predict(runtime.heads.encode(early), frame.geom56, frame.cues7);
}

export function anglesWithFeature(runtime: Network, frame: NetworkInput, early: Float32Array) {
  const embeddings = runtime.heads.encode(early);
  const { py, hr } = runtime.heads.predictWithHidden(embeddings, frame.geom56, frame.cues7);
  return { py, eb: embeddings.eb, hr };
}

export function populationProjection(runtime: Vision, view: ScreenView) {
  const screen: PhysicalScreen = { width_mm: view.display.widthMm, height_mm: view.display.heightMm, radius_mm: 0 };
  const fit = runtime.features.fitHierBayesCubic13Browser(screen, [], [], [], [], null, null, recipe.camera, runtime.prior);
  return (frame: Prepared, py: Float32Array) => {
    const result = runtime.features.predictWithCov13Browser(fit, screen, [py], [frame.rotation], [frame.center]);
    return toViewport(result.predMmArr[0], view);
  };
}

export function createExtractor(runtime: Vision) {
  const ctx = localCanvas().getContext('2d', { willReadFrequently: true });
  if (!ctx || !('drawImage' in ctx)) throw new Error('Cannot create eye crop canvas');
  let guess: number[] | null = null;
  let geometry: string | undefined;
  return (image: CameraImage, time: number, view: ScreenView) => {
    const key = `${view.geometryId}:${image.width}:${image.height}`;
    if (geometry !== key) { geometry = key; guess = null; }
    const { faceLandmarks } = runtime.detector.detectForVideo(image, time);
    const frame = prepare(runtime, image, faceLandmarks[0], guess, ctx);
    if (frame.state === 'missing') { guess = null; return frame; }
    guess = frame.nextGuess;
    return frame;
  };
}
