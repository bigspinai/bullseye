import type { BenchmarkJob, BenchmarkReply, BenchmarkScope } from '../benchmark/bank.js';
import type { ModelIdentity } from '../inference/model.js';
import type { HeadPose, MissingGaze, ScreenPoint } from '../gaze.js';
import type { Estimate } from '../inference/engine.js';
import type { FitReply, FitRequest, Scope } from '../calibration/fitting.js';
import type { Exposure } from '../validation/quality.js';
import type { Accelerator } from '../inference/runtime.js';
import type { ScreenView } from '../geometry/viewport.js';

export type Load = { kind: 'load'; base: string; accelerator: Accelerator; cpuThreads: number;
  assetOrigin: string | undefined; split: boolean; maxPending: number };
// No batch: synchronous live prediction. Batch zero: readiness only, no inference.
export type Capture = { kind: 'frame'; image: ImageBitmap | HTMLCanvasElement | ImageData;
  time: number; view: ScreenView; scope: Scope | BenchmarkScope | null; batch?: number };
export type Request = FitRequest | Load | Capture | BenchmarkJob | { kind: 'flush' | 'cancel'; batch: number };
export type Prediction = { kind: 'estimate'; time: number; estimate: Estimate; projections?: ScreenPoint[]; timed?: ScreenPoint[] };
export type Signal = { kind: 'prepared'; time: number; pose: HeadPose | null; exposure?: Exposure;
  reason: MissingGaze['reason'] | null };
export type Response = FitReply | Prediction | Signal | BenchmarkReply
  | { kind: 'boot' | 'unsupported' | 'serial-only' }
  | { kind: 'ready'; model: ModelIdentity }
  | { kind: 'progress'; verified: number; total: number }
  | { kind: 'error'; message: string };
