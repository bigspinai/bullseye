import type { Assets } from './assets.js';
import { features } from '../geometry/index.js';
import { avoidSignedSeedLoads } from './ort.js';
import { frozenHeads } from './parallel.js';

// Small, private boundary to the exact browser runtimes in the recipe. Do not
// expose vendor types, model inputs or the training API through the SDK.
export type Accelerator = 'wasm' | 'webgpu';
export type Landmark = { x: number; y: number; z: number };
export type Region = { x: number; y: number; w: number; h: number };
export type PhysicalScreen = { width_mm: number; height_mm: number; radius_mm: 0 };
type Camera = { width: number; height: number; f: number; k1: number };
type Pose = {
  RN: number[]; cen: [number, number, number]; rvec: number[]; tvec: number[];
  yawDeg: number; pitchDeg: number; rollDeg: number;
};
export interface Features {
  mpLandmarksToPx3d(points: Landmark[], w: number, h: number): Float64Array;
  defaultWebcamCamera(w: number, h: number): Camera;
  computeEar(points: Float64Array): number;
  solveHeadPose6(points: Float64Array, camera: Camera, guess: number[] | null): Pose;
  warpFrontalEyeStrip36x144(pixels: Uint8ClampedArray, w: number, h: number, points: Float64Array,
    rotation: number[], camera: Camera, roi: Region): Uint8Array;
  computeSkull3dGeom56AndCues7(points: Float64Array, rotation: number[], camera: Camera): {
    geom56: Float32Array; cues7: Float32Array;
  };
  defaultParams13(display: PhysicalScreen, position?: 'top_center'): Float64Array;
  geoPredict13One(params: Float64Array, display: PhysicalScreen, py: Float32Array,
    rotation: Float32Array, center: Float32Array): [number, number];
  solveLinearSystem(A: Float64Array, b: Float64Array, n: number): Float64Array | null;
  fitHierBayesCubic13Browser(display: PhysicalScreen, angles: Float32Array[], rotations: Float32Array[],
    centers: Float32Array[], targets: number[][], groups: string[] | null, weights: null,
    position: 'top_center', prior: unknown): {
      params13: Float64Array; nTargets: number; covPost: Float64Array; sigmaObsMm: number; zCalMm: number;
    };
  predictWithCov13Browser(fit: unknown, display: PhysicalScreen, angles: Float32Array[],
    rotations: Float32Array[], centers: Float32Array[]): { predMmArr: [[number, number]]; r90CmArr?: Float64Array };
}
interface Tensor { data: Float32Array; dispose(): void }
interface Ort {
  env: { wasm: { numThreads: number; initTimeout: number; wasmBinary: ArrayBuffer }; webgpu: { device?: {
    features: { has(feature: string): boolean };
    pushErrorScope(filter: string): void;
    popErrorScope(): Promise<{ message: string } | null>;
  } } };
  Tensor: new (type: 'float32', data: Float32Array, shape: number[]) => Tensor;
  InferenceSession: { create(model: Uint8Array, settings: object): Promise<{
    run(inputs: { strips: Tensor }): Promise<{ early_feat: Tensor }>;
    release(): Promise<void>;
  }> };
}
export type CameraImage = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;
interface Landmarker {
  detectForVideo(frame: CameraImage, timestamp: number): { faceLandmarks: Landmark[][] };
  close(): void;
}
export function localCanvas(): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document === 'undefined') return new OffscreenCanvas(1, 1);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  return canvas;
}

/** Execute only verified bytes, including in a browser that forbids workers. */
export async function loadDetector(bytes: Assets) {
  const urls: string[] = [];
  function blob(parts: BlobPart[], type = 'text/javascript') {
    const url = URL.createObjectURL(new Blob(parts, { type }));
    urls.push(url);
    return url;
  }
  const canvas = localCanvas();
  const gl = canvas.getContext('webgl2');
  if (!gl || !('getExtension' in gl)) throw new Error('MediaPipe needs WebGL 2. Enable graphics acceleration in your browser.');
  const inline = typeof document !== 'undefined';
  // MediaPipe expects globals even when loaded as an ES module. Do not
  // overwrite another application’s active Emscripten loader on the page.
  const globals = self as typeof self & { Module?: unknown; ModuleFactory?: unknown };
  if (inline && (globals.Module || globals.ModuleFactory)) throw new Error('Another runtime owns the page loader. Use an isolated BullsEye page.');
  const loader = blob(['(function(){const custom_dbg = console.warn.bind(console);\n', bytes.loader, '\nself.ModuleFactory = ModuleFactory;})();']);
  try {
    const vision = await import(/* @vite-ignore */ blob([bytes.vision])) as {
      FaceLandmarker: { createFromOptions(files: object, config: object): Promise<Landmarker> };
    };
    const detector = await vision.FaceLandmarker.createFromOptions({
      wasmLoaderPath: loader, wasmBinaryPath: blob([bytes.visionWasm], 'application/wasm'),
    }, {
      baseOptions: { modelAssetBuffer: new Uint8Array(bytes.landmarker), delegate: 'CPU' },
      canvas, runningMode: 'VIDEO', numFaces: 1,
    });
    return { detector, features, prior: JSON.parse(new TextDecoder().decode(bytes.prior)) as unknown };
  } catch (error) {
    gl.getExtension('WEBGL_lose_context')?.loseContext(); throw error;
  } finally {
    if (inline) for (const script of Array.from(document.scripts)) if (script.src === loader) script.remove();
    for (const url of urls) URL.revokeObjectURL(url);
  }
}

export type NetworkBytes = Pick<Assets, 'ort' | 'ortWasm' | 'cnn' | 'layout' | 'heads' | 'sgemm'>;
export async function loadNetwork(bytes: NetworkBytes, accelerator: Accelerator, cpuThreads: number) {
  const url = URL.createObjectURL(new Blob([bytes.ort], { type: 'text/javascript' }));
  let session: Awaited<ReturnType<Ort['InferenceSession']['create']>> | undefined;
  let projections: Awaited<ReturnType<typeof frozenHeads>> | undefined;
  try {
    const ort = await import(/* @vite-ignore */ url) as Ort;
    const earlyThreads = accelerator === 'wasm' ? cpuThreads : 1;
    ort.env.wasm.numThreads = earlyThreads;
    if (earlyThreads > 1) ort.env.wasm.initTimeout = 15000;
    avoidSignedSeedLoads(bytes.ortWasm);
    ort.env.wasm.wasmBinary = bytes.ortWasm;
    const cnnReady = ort.InferenceSession.create(new Uint8Array(bytes.cnn), {
      executionProviders: [accelerator], graphOptimizationLevel: 'all',
    }).catch(error => {
      // Do not relay runtime suggestions to enable unsafe browser flags.
      if (accelerator === 'webgpu') throw new Error('WebGPU could not start on this device. Select WASM.', { cause: error });
      if (earlyThreads > 1) throw new Error('Parallel WASM setup failed. Check worker policy or request one CPU thread.', { cause: error });
      throw error;
    });
    const [early, late] = await Promise.allSettled([cnnReady, frozenHeads(bytes, cpuThreads)]);
    if (early.status === 'fulfilled') session = early.value;
    if (late.status === 'fulfilled') projections = late.value;
    if (early.status === 'rejected') throw early.reason;
    if (late.status === 'rejected') throw late.reason;
    const cnn = early.value, heads = late.value;
    if (ort.env.wasm.numThreads !== earlyThreads) throw new Error('ONNX Runtime did not honor the requested thread count');
    const device = accelerator === 'webgpu' ? ort.env.webgpu.device : undefined;
    if (accelerator === 'webgpu' && !device?.features.has('shader-f16')) {
      throw new Error('This WebGPU device does not support 16-bit shaders. Select WASM.');
    }
    async function embed(strip: Uint8Array): Promise<Float32Array> {
      const input = new ort.Tensor('float32', Float32Array.from(strip), [1, 36, 144]);
      device?.pushErrorScope('validation');
      try {
        const { early_feat } = await cnn.run({ strips: input });
        try {
          if (early_feat.data.length !== 128 * 9 * 36) throw new Error('Unexpected CNN output shape');
          return early_feat.data.slice();
        } finally { early_feat.dispose(); }
      } finally {
        input.dispose();
        const error = await device?.popErrorScope();
        if (error) throw new Error(`WebGPU could not run Wave 6: ${error.message}`);
      }
    }
    // Exercise both stages before permission. No camera frames, face tracking
    // history or calibration samples are used for worker / shader warm-up.
    const start = performance.now();
    const blank = new Uint8Array(36 * 144);
    for (let i = 0; i < 6; i++) {
      const begin = performance.now();
      const warm = await embed(blank);
      if (!warm.every(Number.isFinite) || !warm.some(value => value !== 0)) throw new Error('CNN startup check failed');
      const { eb, el, er } = heads.encode(warm);
      if (![eb, el, er].every(v => v.every(Number.isFinite))) throw new Error('Transformer startup check failed');
      const now = performance.now();
      if (cpuThreads === 1 || now - begin < 250 || now - start >= 2000) break;
    }
    return { heads, embed, async release() { heads.dispose(); await cnn.release(); } };
  } catch (error) {
    projections?.dispose(); await session?.release(); throw error;
  } finally { URL.revokeObjectURL(url); }
}

export async function loadRuntime(bytes: Assets, accelerator: Accelerator, cpuThreads = 1) {
  const [camera, network] = await Promise.all([loadDetector(bytes), loadNetwork(bytes, accelerator, cpuThreads)]);
  return { ...camera, ...network };
}
export type Vision = Awaited<ReturnType<typeof loadDetector>>;
export type Network = Awaited<ReturnType<typeof loadNetwork>>;
export type Runtime = Awaited<ReturnType<typeof loadRuntime>>;
