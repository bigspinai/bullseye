import { targetMm, type Group, type Ray } from '../calibration/fitting.js';
import type { ScreenPoint } from '../gaze.js';
import { toViewport, type ScreenView } from '../geometry/viewport.js';
import { recipe } from '../inference/assets.js';
import type { PhysicalScreen, Vision } from '../inference/runtime.js';
import {
  fitCubic13,
  fitResidualRidge,
  type BenchmarkCalibrator,
  type BenchmarkRidgeInfo,
  type ResidualRidgeModel,
} from './calibrators.js';

export type { BenchmarkCalibrator, BenchmarkRidgeInfo } from './calibrators.js';

export type BenchmarkRay = Ray & { feat?: Float32Array };
export type BenchmarkScope = { mode: 'benchmark'; purpose: 'calibration' | 'held-out' };
export type BenchmarkGroup = Pick<Group, 'id' | 'point' | 'times'>;
export type BenchmarkJob =
  | { kind: 'benchmark-fit'; groups: BenchmarkGroup[]; calibrator?: BenchmarkCalibrator }
  | { kind: 'benchmark-predict'; fitId: number; times: number[] };
export type BenchmarkReply =
  | { kind: 'benchmark-fitted'; fitId: number | null; fitDurationMs: number; ridge?: BenchmarkRidgeInfo }
  | { kind: 'benchmark-predictions'; points: (ScreenPoint | null)[]; r90CssPx?: (number | null)[] };

type HierBayesProjection = Pick<
  ReturnType<Vision['features']['fitHierBayesCubic13Browser']>,
  'params13' | 'covPost' | 'sigmaObsMm' | 'zCalMm'
>;
type FittedPredictor = (ray: BenchmarkRay) => { point: ScreenPoint; r90CssPx: number | null };

function subsetKey(groups: readonly BenchmarkGroup[]): string {
  return groups.map(g => `${g.id}@${g.point.xNorm},${g.point.yNorm}:${g.times.join(',')}`).join('|');
}

/** One worker per benchmark. No pixels, labels for test frames, or externally supplied rays.
 * The training store can never look up a held-out capture, even by its exact timestamp. */
export class BenchmarkBank {
  private readonly screen: PhysicalScreen;
  private readonly mmToCssPx: number;
  private readonly calRays = new Map<number, BenchmarkRay>();
  private readonly tests = new Map<number, BenchmarkRay>();
  private readonly fits: FittedPredictor[] = [];
  private readonly hbCache = new Map<string, HierBayesProjection | null>();
  private readonly ridgeCache = new Map<string, ResidualRidgeModel | null>();
  private sealed = false;

  constructor(private readonly vision: Vision, private readonly view: ScreenView) {
    this.screen = { width_mm: view.display.widthMm, height_mm: view.display.heightMm, radius_mm: 0 };
    this.mmToCssPx = Math.hypot(view.screenWidth, view.screenHeight) /
      Math.hypot(view.display.widthMm, view.display.heightMm);
  }

  capture(scope: BenchmarkScope, time: number, view: ScreenView, ray: BenchmarkRay) {
    if (this.sealed || view.geometryId !== this.view.geometryId) throw new Error('Invalid benchmark capture');
    if (scope.purpose === 'held-out') this.tests.set(time, ray);
    else if (scope.purpose === 'calibration' && !this.tests.size) this.calRays.set(time, ray);
    else throw new Error('Calibration must precede held-out frames');
  }

  private gather(groups: readonly BenchmarkGroup[]) {
    const inputs: BenchmarkRay[] = [];
    const targets: number[][] = [];
    const ids: string[] = [];
    for (const group of groups) {
      const target = targetMm(group.point, this.view);
      for (const time of group.times) {
        const ray = this.calRays.get(time);
        if (!ray) throw new Error('Unknown calibration frame');
        inputs.push(ray);
        targets.push(target);
        ids.push(group.id);
      }
    }
    return { inputs, targets, ids };
  }

  private fitHierBayes(groups: readonly BenchmarkGroup[]): HierBayesProjection | null {
    const key = subsetKey(groups);
    if (this.hbCache.has(key)) return this.hbCache.get(key)!;
    const { inputs, targets, ids } = this.gather(groups);
    const fit = this.vision.features.fitHierBayesCubic13Browser(
      this.screen,
      inputs.map(r => r.py),
      inputs.map(r => r.rotation),
      inputs.map(r => r.center),
      targets,
      groups.length ? ids : null,
      null,
      recipe.camera,
      this.vision.prior,
    );
    const { params13, covPost, sigmaObsMm, zCalMm } = fit;
    const valid = fit.nTargets === groups.length && params13.length === 13 &&
      params13.every(Number.isFinite) && covPost.every(Number.isFinite) &&
      Number.isFinite(sigmaObsMm) && Number.isFinite(zCalMm);
    const result = valid ? { params13, covPost, sigmaObsMm, zCalMm } : null;
    if (result) this.hbCache.set(key, result);
    return result;
  }

  private fitRidge(groups: readonly BenchmarkGroup[], hb: HierBayesProjection): ResidualRidgeModel | null {
    const key = subsetKey(groups);
    if (this.ridgeCache.has(key)) return this.ridgeCache.get(key)!;
    if (groups.length < 30) {
      this.ridgeCache.set(key, null);
      return null;
    }
    const { inputs, targets, ids } = this.gather(groups);
    const featCal: Float32Array[] = [];
    const residCal: [number, number][] = [];
    for (let i = 0; i < inputs.length; i++) {
      const ray = inputs[i]!;
      if (!ray.feat) {
        this.ridgeCache.set(key, null);
        return null;
      }
      const { predMmArr } = this.vision.features.predictWithCov13Browser(
        hb, this.screen, [ray.py], [ray.rotation], [ray.center],
      );
      const pred = predMmArr[0];
      featCal.push(ray.feat);
      residCal.push([targets[i]![0]! - pred[0], targets[i]![1]! - pred[1]]);
    }
    const model = fitResidualRidge({ featCal, residCal, groupCal: ids });
    this.ridgeCache.set(key, model);
    return model;
  }

  private projectHierBayes(fit: HierBayesProjection, ray: BenchmarkRay, offsetMm?: [number, number]) {
    const res = this.vision.features.predictWithCov13Browser(
      fit, this.screen, [ray.py], [ray.rotation], [ray.center],
    );
    const mm = res.predMmArr[0];
    const point = toViewport(offsetMm ? [mm[0] + offsetMm[0], mm[1] + offsetMm[1]] : mm, this.view);
    const r90Cm = res.r90CmArr?.[0];
    const r90CssPx = typeof r90Cm === 'number' && Number.isFinite(r90Cm) ? r90Cm * 10 * this.mmToCssPx : null;
    return { point, r90CssPx };
  }

  run(job: BenchmarkJob): BenchmarkReply {
    if (job.kind === 'benchmark-fit') {
      const calibrator = job.calibrator ?? 'hierbayes';
      if (this.sealed || (calibrator === 'zero-cal' ? job.groups.length !== 0 : !job.groups.length)) {
        throw new Error('Invalid benchmark fit');
      }
      const start = performance.now();
      let predictor: FittedPredictor | null = null;
      let ridgeInfo: BenchmarkRidgeInfo | undefined;
      if (calibrator === 'cubic13') {
        const { inputs, targets, ids } = this.gather(job.groups);
        const fit = fitCubic13(
          this.vision.features,
          this.screen,
          inputs.map(r => r.py),
          inputs.map(r => r.rotation),
          inputs.map(r => r.center),
          targets,
          ids,
          recipe.camera,
        );
        if (fit) {
          predictor = ray => ({
            point: toViewport(
              this.vision.features.geoPredict13One(fit.params13, this.screen, ray.py, ray.rotation, ray.center),
              this.view,
            ),
            r90CssPx: null,
          });
        }
      } else {
        const hb = this.fitHierBayes(job.groups);
        if (hb) {
          if (calibrator === 'hierbayes-ridge' || calibrator === 'hierbayes-ridge-ungated') {
            const ridge = this.fitRidge(job.groups, hb);
            if (ridge) {
              ridgeInfo = {
                gateFired: ridge.gateFired,
                alpha: ridge.alpha,
                baseErrMm: ridge.baseErrMm,
                cvErrMm: ridge.cvErrMm,
              };
            }
            const apply = ridge && (calibrator === 'hierbayes-ridge-ungated' || ridge.gateFired) ? ridge : null;
            predictor = ray => this.projectHierBayes(hb, ray, apply && ray.feat ? apply.predict(ray.feat) : undefined);
          } else {
            predictor = ray => this.projectHierBayes(hb, ray);
          }
        }
      }
      const fitDurationMs = performance.now() - start;
      return {
        kind: 'benchmark-fitted',
        fitId: predictor ? this.fits.push(predictor) : null,
        fitDurationMs,
        ...(ridgeInfo && { ridge: ridgeInfo }),
      };
    }
    this.sealed = true;
    const project = this.fits[job.fitId - 1];
    if (!project) throw new Error('Unknown benchmark fit');
    const points: (ScreenPoint | null)[] = [];
    const r90CssPx: (number | null)[] = [];
    let hasR90 = false;
    for (const time of job.times) {
      const ray = this.tests.get(time);
      if (!ray) throw new Error('Unknown held-out frame');
      const { point, r90CssPx: r90 } = project(ray);
      const ok = Number.isFinite(point.x) && Number.isFinite(point.y);
      points.push(ok ? point : null);
      if (ok && r90 !== null) {
        r90CssPx.push(r90);
        hasR90 = true;
      } else {
        r90CssPx.push(null);
      }
    }
    return { kind: 'benchmark-predictions', points, ...(hasR90 && { r90CssPx }) };
  }
}
