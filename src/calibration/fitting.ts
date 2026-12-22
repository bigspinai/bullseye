import type { CalibrationObservation, RejectedObservation } from './types.js';
import type { Coefficients } from './profile.js';
import type { ScreenPoint, TargetPoint } from '../gaze.js';
import { recipe } from '../inference/assets.js';
import type { PhysicalScreen, Vision as Runtime } from '../inference/runtime.js';
import { toViewport, type ScreenView } from '../geometry/viewport.js';
import { byDeadline, calibrationBudgets, constantOffset, type Budget } from '../validation/budgets.js';

export interface Ray { py: Float32Array; rotation: Float32Array; center: Float32Array }
export interface TrainingFrame { capturedAtMs: number; availableAtMs: number; usable: boolean }
export interface Group {
  id: string; point: TargetPoint; times: number[]; elapsedMs: number;
  /** Times below are relative to game start. times[] itself is the absolute capture clock. */
  labelMs: number; readyMs: number[];
}
export interface Checkpoint {
  readonly targets: number;
  readonly frames: number;
  /** Time by which this prefix was observed AND delivered, relative to game start. */
  readonly elapsedMs: number;
  readonly fitDurationMs: number;
}
export type Scope = { runId: string; mode: 'collect' | 'live' | 'compare' | 'record' };
export type FitRequest =
  | { kind: 'clear' }
  | { kind: 'collect'; runId: string; view: ScreenView }
  | { kind: 'fit'; runId: string; groups: Group[]; benchmarkMs: number | null; exportable: boolean }
  | { kind: 'restore'; runId: string; view: ScreenView; coefficients: Coefficients };
export type FitReply = { kind: 'fitted'; runId: string; checkpoints: Checkpoint[]; budgets: Budget[]; coefficients?: Coefficients };

export function checkPoint(p: TargetPoint): void {
  if (![p.xNorm, p.yNorm].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) throw new RangeError('Target outside viewport');
}

/** Camera above the full display, not above the content rectangle. Invert the
 * exact same axis-specific mapping as toViewport, including window chrome. */
export function targetMm(point: TargetPoint, view: ScreenView) {
  checkPoint(point);
  return [
    ((point.xNorm * view.widthCssPx + view.displayOffsetCssPx.x) / view.screenWidth - 0.5) * view.display.widthMm,
    ((point.yNorm * view.heightCssPx + view.displayOffsetCssPx.y) / view.screenHeight - 0.5) * view.display.heightMm,
  ];
}

export function validateObservation(event: CalibrationObservation | RejectedObservation, geometry: string,
  earliest: number, now: number) {
  const { target, evidence, fromMs, untilMs } = event;
  if (event.purpose !== 'calibration' || target.kind !== 'stationary' || typeof event.targetId !== 'string' || !event.targetId || event.geometryId !== geometry ||
      !Number.isFinite(fromMs) || !Number.isFinite(untilMs) || fromMs < earliest || untilMs <= fromMs || untilMs > now) {
    throw new TypeError('Expected ordered, non-overlapping stationary targets from this calibration');
  }
  checkPoint(target.point);
  if (evidence.kind === 'rejected' || evidence.kind === 'scheduled') return;
  if ((evidence.kind !== 'click' && evidence.kind !== 'correct-response') || !Number.isFinite(evidence.responseAtMs) ||
      evidence.responseAtMs < fromMs || evidence.responseAtMs > untilMs) throw new TypeError('Invalid confirmation');
}

/** Only the timestamp belongs to both the worker's private ray store and the
 * host's ledger. A late delivery cannot move a capture into the next target. */
export function selectGroups(events: readonly ((CalibrationObservation | RejectedObservation) & { submittedAtMs?: number })[],
  frames: readonly TrainingFrame[], start: number): Group[] {
  const groups: Group[] = [];
  let available = start;
  for (const event of events) {
    if (event.evidence.kind === 'rejected' || event.target.kind !== 'stationary') continue;
    const rows = frames.filter(f => f.usable && f.capturedAtMs >= event.fromMs && f.capturedAtMs < event.untilMs);
    if (rows.length < 2) continue;
    const label = Math.max(event.untilMs, event.submittedAtMs ?? event.untilMs);
    available = Math.max(available, label, ...rows.map(f => f.availableAtMs));
    groups.push({ id: event.targetId, point: event.target.point, times: rows.map(f => f.capturedAtMs), elapsedMs: available - start,
      labelMs: label - start, readyMs: rows.map(f => Math.max(f.capturedAtMs, f.availableAtMs) - start) });
  }
  return groups;
}

/** Conservative preview policy: five distinct locations spanning both axes,
 * including a triangle with real area. Not an accuracy threshold. */
export function enoughCoverage(groups: readonly Pick<Group, 'point'>[]): boolean {
  const points = groups.map(g => g.point);
  if (new Set(points.map(p => `${p.xNorm}:${p.yNorm}`)).size < 5) return false;
  const xs = points.map(p => p.xNorm), ys = points.map(p => p.yNorm);
  if (Math.max(...xs) - Math.min(...xs) < 0.4 || Math.max(...ys) - Math.min(...ys) < 0.4) return false;
  return points.some(a => points.some(b => points.some(c => Math.abs(
    (b.xNorm - a.xNorm) * (c.yNorm - a.yNorm) - (b.yNorm - a.yNorm) * (c.xNorm - a.xNorm)) > 0.08)));
}

type Projection = Pick<ReturnType<Runtime['features']['fitHierBayesCubic13Browser']>, 'params13' | 'covPost' | 'sigmaObsMm' | 'zCalMm'>;

/** Worker-local only. Each progressive fit starts from the original prior,
 * not from a previous fit which would count the same observations twice. */
export class PersonalModel {
  private readonly runtime: Runtime;
  private readonly view: ScreenView;
  private readonly screen: PhysicalScreen;
  private rays = new Map<number, Ray>();
  private fits: Projection[] = [];
  private collecting = true;
  private timed: { geometry: unknown; offset: ScreenPoint }[] = [];
  readonly budgets: Budget[] = [];
  constructor(runtime: Runtime, view: ScreenView) {
    this.runtime = runtime;
    this.view = view;
    this.screen = { width_mm: view.display.widthMm, height_mm: view.display.heightMm, radius_mm: 0 };
  }
  capture(time: number, ray: Ray) {
    if (this.collecting && this.rays.size < 8192) this.rays.set(time, ray);
  }
  private fit(groups: readonly Pick<Group, 'id' | 'point' | 'times'>[]) {
    const inputs: Ray[] = [], targets: number[][] = [], ids: string[] = [];
    for (const group of groups) {
      const target = targetMm(group.point, this.view);
      for (const time of group.times) {
        inputs.push(this.rays.get(time)!); targets.push(target); ids.push(group.id);
      }
    }
    const fit = this.runtime.features.fitHierBayesCubic13Browser(this.screen, inputs.map(r => r.py),
      inputs.map(r => r.rotation), inputs.map(r => r.center), targets, ids, null, recipe.camera, this.runtime.prior);
    const { params13, covPost, sigmaObsMm, zCalMm } = fit;
    if (fit.nTargets !== groups.length || params13.length !== 13 || !params13.every(Number.isFinite) ||
        !covPost.every(Number.isFinite) || !Number.isFinite(sigmaObsMm) || !Number.isFinite(zCalMm)) return null;
    return { params13, covPost, sigmaObsMm, zCalMm };
  }
  private projectOne(ray: Ray, fit: unknown): ScreenPoint {
    const { predMmArr } = this.runtime.features.predictWithCov13Browser(fit, this.screen, [ray.py], [ray.rotation], [ray.center]);
    return toViewport(predMmArr[0], this.view);
  }
  /** Standalone diagnostic, never appended to the live fits or exported as a profile. */
  diagnostic(groups: readonly Pick<Group, 'id' | 'point' | 'times'>[]) {
    const fit = this.fit(groups);
    return fit && ((ray: Ray) => this.projectOne(ray, fit));
  }
  private fitBudgets(groups: Group[], duration: number) {
    const pop = this.runtime.features.fitHierBayesCubic13Browser(this.screen, [], [], [], [], null, null, recipe.camera, this.runtime.prior);
    for (const cutoffMs of [...calibrationBudgets.slice(1), 'final'] as const) {
      const reached = cutoffMs === 'final' || cutoffMs <= duration;
      const subset = cutoffMs === 'final' ? groups : reached ? byDeadline(groups, cutoffMs) : [];
      const counts = { cutoffMs, targets: subset.length, frames: subset.reduce((sum, g) => sum + g.times.length, 0) };
      if (!subset.length) {
        this.budgets.push({ ...counts, status: reached ? 'no-evidence' : 'not-reached', geometryFitMs: null, offsetFitMs: null });
        continue;
      }
      // These diagnostic projections never enter this.fits or become live.
      const begin = performance.now();
      const geometry = this.fit(subset);
      const split = performance.now();
      const offset = constantOffset(subset, time => this.projectOne(this.rays.get(time)!, pop), this.view.widthCssPx, this.view.heightCssPx);
      const offsetFitMs = performance.now() - split;
      const ok = geometry !== null && [offset.x, offset.y].every(Number.isFinite);
      if (ok) this.timed.push({ geometry, offset });
      this.budgets.push({ ...counts, status: ok ? 'fitted' : 'fit-failed', geometryFitMs: split - begin, offsetFitMs });
    }
  }
  projectTimed(ray: Ray, raw: ScreenPoint): ScreenPoint[] {
    return this.timed.flatMap(({ geometry, offset }) => [this.projectOne(ray, geometry), { x: raw.x + offset.x, y: raw.y + offset.y }]);
  }
  finish(groups: Group[], benchmarkMs: number | null = null): Checkpoint[] {
    if (!this.collecting) throw new Error('Training already sealed');
    this.collecting = false;
    const checkpoints: Checkpoint[] = [];
    const fits: Projection[] = [];
    const used = new Set<number>();
    try {
      if (!enoughCoverage(groups)) return [];
      for (const [index, group] of groups.entries()) {
        for (const time of group.times) {
          if (used.has(time) || !this.rays.has(time)) return [];
          used.add(time);
        }
        const count = index + 1;
        if (![1, 3, 5, 9, 15, groups.length].includes(count)) continue;
        const start = performance.now();
        const fit = this.fit(groups.slice(0, count));
        if (!fit) return [];
        fits.push(fit);
        checkpoints.push({ targets: count, frames: used.size, elapsedMs: group.elapsedMs, fitDurationMs: performance.now() - start });
      }
      if (benchmarkMs !== null) this.fitBudgets(groups, benchmarkMs);
      this.fits = fits;
      return checkpoints;
    } finally { this.rays.clear(); }
  }
  coefficients(): Coefficients {
    const fit = this.fits.at(-1);
    if (!fit) throw new Error('No projection to export');
    return { params13: Array.from(fit.params13), covPost: Array.from(fit.covPost), sigmaObsMm: fit.sigmaObsMm, zCalMm: fit.zCalMm };
  }
  restore(data: Coefficients) {
    if (!this.collecting || this.rays.size) throw new Error('Restore requires an empty model');
    this.collecting = false;
    this.fits = [{ ...data, params13: Float64Array.from(data.params13), covPost: Float64Array.from(data.covPost) }];
  }
  project(ray: Ray, compare: boolean): ScreenPoint[] {
    const selected = compare ? this.fits : this.fits.slice(-1);
    return selected.map(fit => this.projectOne(ray, fit));
  }
}
