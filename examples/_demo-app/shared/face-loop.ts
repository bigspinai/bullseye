// The demos' own fast face loop: MediaPipe FaceLandmarker on every camera frame.
// It supplies what the tracker package does not: blink start and end, head position in mm,
// and the "eyes just moved" cue. It runs beside the package on the same camera stream.
import { FaceLandmarker } from '@mediapipe/tasks-vision';
import { BlinkDetector, EyesMovedDetector } from './blink-detector';
import { DEFAULT_HEAD_SETUP, eulerFromMatrix, headFromIrises, LM, type HeadSetup } from './head-geometry';
import { OneEuro } from './filters';
import type { Streams } from './emitter';
import { trackerFile } from './paths';

/** One camera frame at 30 a second: a landmarker that takes longer than this cannot keep up. */
const SLOW_FRAME_MS = 33;

/**
 * MediaPipe's runtime, from the tracker's own model folder: the same two files the package loads,
 * so a host serves them once. They have no file extension there, so they are handed to MediaPipe
 * as blobs with the types a browser insists on.
 */
async function runtimeFile(name: string, type: string): Promise<string> {
  const response = await fetch(trackerFile(`model/${name}`), { credentials: 'same-origin', redirect: 'error' });
  if (!response.ok) throw new Error(`Tracker file "${name}" is missing (${response.status}).`);
  return URL.createObjectURL(new Blob([await response.arrayBuffer()], { type }));
}

export interface FaceLoop {
  stop(): void;
  /**
   * Rest while the tracker calibrates: nothing reads blinks or the head then, and on a slower
   * computer the two loops compete for the time the calibration needs.
   */
  rest(resting: boolean): void;
  frames(): number;
  /** Mean time spent inside the landmarker per frame, ms. */
  inferMs(): number;
  /** 'captureTime' when the browser reports real capture times, else what it fell back to. */
  clock(): string;
  setup: HeadSetup;
  eyesMoved: EyesMovedDetector;
  /** Latest raw values, for the lab readout. */
  latest(): { blinkLeft: number; blinkRight: number; lookH: number; lookV: number; face: boolean } | null;
  /** The same lids beside the levels they are judged by, for the debug overlay. */
  lids(): { left: number; right: number; open: number; start: number; end: number; closed: boolean } | null;
}

/** `emitBlinks` false: blink events come from the tracker package instead, and this loop only supplies head and eyes-moved. */
export async function startFaceLoop(stream: MediaStream, streams: Streams, setup: Partial<HeadSetup> = {}, emitBlinks = true): Promise<FaceLoop> {
  const [wasmLoaderPath, wasmBinaryPath] = await Promise.all([runtimeFile('loader', 'text/javascript'), runtimeFile('visionWasm', 'application/wasm')]);
  const landmarker = await FaceLandmarker.createFromOptions(
    { wasmLoaderPath, wasmBinaryPath },
    {
      baseOptions: { modelAssetPath: trackerFile('model/landmarker'), delegate: 'GPU' },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    },
  );
  URL.revokeObjectURL(wasmLoaderPath);
  URL.revokeObjectURL(wasmBinaryPath);

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  // Kept in the page at 2 px so the browser keeps decoding frames; never shown.
  Object.assign(video.style, { position: 'fixed', left: '0', top: '0', width: '2px', height: '2px', opacity: '0', pointerEvents: 'none' });
  video.setAttribute('aria-hidden', 'true');
  document.body.append(video);
  await video.play();

  const headSetup: HeadSetup = { ...DEFAULT_HEAD_SETUP, ...setup };
  const blink = new BlinkDetector();
  const eyesMoved = new EyesMovedDetector();
  const fx = new OneEuro(1.2, 0.03);
  const fy = new OneEuro(1.2, 0.03);
  const fz = new OneEuro(0.8, 0.01);
  let stopped = false;
  let resting = false;
  let notBefore = 0;
  let frames = 0;
  let inferTotal = 0;
  let clock = 'unknown';
  let lastStamp = 0;
  let latest: ReturnType<FaceLoop['latest']> = null;

  const scores = new Map<string, number>();

  function onFrame(now: number, meta: VideoFrameCallbackMetadata) {
    if (stopped) return;
    video.requestVideoFrameCallback(onFrame);
    if (resting || performance.now() < notBefore) return;
    // Time of capture, not of this callback, so blink timing is not blurred by a busy page.
    const captured = meta.captureTime ?? meta.presentationTime ?? now;
    clock = meta.captureTime !== undefined ? 'captureTime' : 'presentationTime';
    const stamp = Math.max(lastStamp + 0.001, captured);
    lastStamp = stamp;
    const before = performance.now();
    const result = landmarker.detectForVideo(video, stamp);
    const took = performance.now() - before;
    // A landmarker slower than the camera would take every frame's time and starve the tracker,
    // which shares this thread. Then it gets half. A computer that keeps up is never held back.
    notBefore = took > SLOW_FRAME_MS ? before + took * 2 : 0;
    inferTotal += took;
    frames++;

    const points = result.faceLandmarks[0];
    const shapes = result.faceBlendshapes?.[0]?.categories;
    if (!points || !shapes) {
      blink.reset();
      latest = { blinkLeft: 0, blinkRight: 0, lookH: 0, lookV: 0, face: false };
      return;
    }
    scores.clear();
    for (const c of shapes) scores.set(c.categoryName, c.score);
    const s = (name: string) => scores.get(name) ?? 0;

    const blinkLeft = s('eyeBlinkLeft');
    const blinkRight = s('eyeBlinkRight');
    const event = blink.push(captured, blinkLeft, blinkRight);
    if (event && emitBlinks) streams.blink.emit(event);

    // Positive lookH = the person looks toward their own left; positive lookV = up.
    const lookH = (s('eyeLookOutLeft') + s('eyeLookInRight') - s('eyeLookInLeft') - s('eyeLookOutRight')) / 2;
    const lookV = (s('eyeLookUpLeft') + s('eyeLookUpRight') - s('eyeLookDownLeft') - s('eyeLookDownRight')) / 2;
    if (eyesMoved.push(captured, lookH, lookV, blink.closed)) streams.eyesMoved.emit({ t: captured });
    latest = { blinkLeft, blinkRight, lookH, lookV, face: true };

    if (streams.head.size && !blink.closed) {
      const w = video.videoWidth;
      const h = video.videoHeight;
      const px = (i: number) => ({ x: (points[i]?.x ?? 0) * w, y: (points[i]?.y ?? 0) * h });
      const iris = (ix: { centre: number; left: number; right: number }) => {
        const a = px(ix.left);
        const b = px(ix.right);
        return { centre: px(ix.centre), diameterPx: Math.hypot(a.x - b.x, a.y - b.y) };
      };
      const position = headFromIrises(iris(LM.irisA), iris(LM.irisB), w, h, headSetup);
      const matrix = result.facialTransformationMatrixes?.[0]?.data;
      if (position) {
        const angles = matrix ? eulerFromMatrix(matrix) : { yaw: 0, pitch: 0, roll: 0 };
        streams.head.emit({
          x: fx.filter(position.x, captured),
          y: fy.filter(position.y, captured),
          z: fz.filter(position.z, captured),
          ...angles,
          t: captured,
        });
      }
    }
  }
  video.requestVideoFrameCallback(onFrame);

  return {
    stop() {
      stopped = true;
      video.srcObject = null;
      video.remove();
      landmarker.close();
    },
    rest(on) {
      // A blink that was under way when the rest began is not one that ends when it is over.
      if (resting && !on) blink.reset();
      resting = on;
    },
    frames: () => frames,
    inferMs: () => (frames ? inferTotal / frames : 0),
    clock: () => clock,
    setup: headSetup,
    eyesMoved,
    latest: () => latest,
    lids() {
      if (!latest?.face) return null;
      const { baseline, start, end } = blink.thresholds();
      return { left: latest.blinkLeft, right: latest.blinkRight, open: baseline, start, end, closed: blink.closed };
    },
  };
}
