import type { TargetPoint } from '../gaze.js';
import type { ModelIdentity } from '../inference/model.js';
import type { Accelerator } from '../inference/runtime.js';
import type { CalibrationPreset, GameSpec } from './types.js';
import { checkPoint, enoughCoverage } from './fitting.js';
import { independentProtocol } from '../validation/exam.js';

/** Sensitive local data. No images, embeddings, history, identity or profile storage. */
export interface Coefficients {
  readonly params13: readonly number[];
  readonly covPost: readonly number[];
  readonly sigmaObsMm: number;
  readonly zCalMm: number;
}
interface Geometry {
  /** Original producer, retained even when a compatible build re-exports the fit. */
  readonly manifestSha256: string;
  readonly geometryId: string;
  readonly game: GameSpec;
  readonly preset: CalibrationPreset;
  readonly points: readonly TargetPoint[];
  readonly coefficients: Coefficients;
}
export type PersonalProfile = Geometry & {
  readonly format: 'bullseye-geometry-v2';
  readonly calibrationSha256: string;
  readonly accelerator: Accelerator;
};
export type ProfileInput = PersonalProfile | (Geometry & { readonly format: 'bullseye-geometry-v1' });

// Version 1 had no mathematical compatibility key or provider tag. Only the
// two verified Wave 6 predecessors are eligible for explicit WASM rechecking.
const wave6 = 'a3600fa8390c16ed0423838a78bc6e7ec4dbf2d7f0706e550f9cf80605185f33';
const legacy = new Set([
  '24474c9ff08e67c812c8281c24553fd7a129bea226db516a3ded99e934bbb4fd',
  'e4ee602a1c1e2e3451b26e3e89c3941981b9d9733a87b3239f59edac04305bfd',
]);
const digest = (value: string) => typeof value === 'string' && /^(?!0{64}$)[0-9a-f]{64}$/.test(value);

/** Compatibility is not authentication. Only import a trusted owner-supplied
 * profile with permission. The session always checks it again on new dots. */
export function checkProfile(input: ProfileInput, model: ModelIdentity, geometryId: string, accelerator: Accelerator): PersonalProfile {
  const p = structuredClone(input);
  const compatible = p?.format === 'bullseye-geometry-v2'
    ? p.calibrationSha256 === model.calibrationSha256 && p.accelerator === accelerator
    : p?.format === 'bullseye-geometry-v1' && accelerator === 'wasm' && model.calibrationSha256 === wave6 && legacy.has(p.manifestSha256);
  if (!compatible || !digest(model.calibrationSha256) || !digest(p.manifestSha256) || p.geometryId !== geometryId ||
      !Array.isArray(p.points) || p.points.length > 64 || !['quick', 'standard', 'thorough'].includes(p.preset) ||
      typeof p.game?.id !== 'string' || !p.game.id || typeof p.game.version !== 'string' || !p.game.version ||
      p.game.requirements?.feedback !== 'none' || typeof p.game.requirements.headPose !== 'boolean') {
    throw new TypeError('Profile does not match this model, provider and display');
  }
  const { params13, covPost, sigmaObsMm, zCalMm } = p.coefficients;
  const vector = (a: readonly number[], n: number) => Array.isArray(a) && a.length === n && Array.from(a).every(Number.isFinite);
  if (!vector(params13, 13) || !vector(covPost, 169) || !Number.isFinite(sigmaObsMm) || sigmaObsMm <= 0 ||
      !Number.isFinite(zCalMm) || zCalMm <= 0) throw new TypeError('Invalid projection coefficients');
  const points = Array.from(p.points, point => { checkPoint(point); return { xNorm: point.xNorm, yNorm: point.yNorm }; });
  if (!enoughCoverage(points.map(point => ({ point })))) throw new TypeError('Insufficient profile coverage');
  independentProtocol(points);
  return { format: 'bullseye-geometry-v2', manifestSha256: p.manifestSha256, calibrationSha256: model.calibrationSha256,
    accelerator, geometryId, preset: p.preset, points,
    game: { id: p.game.id, version: p.game.version, requirements: { feedback: 'none', headPose: p.game.requirements.headPose } },
    coefficients: { params13: Array.from(params13), covPost: Array.from(covPost), sigmaObsMm, zCalMm } };
}
