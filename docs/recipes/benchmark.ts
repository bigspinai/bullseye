import type { Benchmark, BenchmarkFrame, BenchmarkTarget } from '@bigspinai/bullseye/benchmark';

// The matching study, not either tracker, owns the snapshots and exam answers.
// Supply a fresh @saccadejs/core 1.0 SaccadeTracker for calibration only (no
// init/start), and its exported predict function. The SDK has no dependency on it.
type Point = { x: number; y: number };
type Sample = { embedding: Float32Array; weight: number | null };
interface SaccadeCalibration {
  clearCalibration(): void;
  addCalibrationPoint(point: Point, embeddings: Float32Array[], weights: number[]): void;
  fitCalibration(): { fit: string; weighting: string; nPoints: number } | null;
  getKernel(): Float32Array | null;
  getCenter(): number;
}
type Predict = (embedding: Float32Array, kernel: Float32Array, center: number) => Point;

/** Keep the peer's native samples in memory keyed by the actual returned frame
 * (not by array index). A null is an observed failure; an absent row is a bug.
 * Supply predeclared subsets, e.g. [upright.slice(0, 5), mixed.slice(0, 5)]. */
export async function compareSubsets(bench: Benchmark, tracker: SaccadeCalibration, predict: Predict,
  samples: ReadonlyMap<BenchmarkFrame, Sample | null>, subsets: readonly (readonly BenchmarkTarget[])[],
  tests: readonly BenchmarkFrame<'held-out'>[]) {
  const fits = [];
  try {
    for (const targets of subsets) {
      tracker.clearCalibration();
      const ids: number[] = [];
      for (const { point, frames } of targets) {
        const embeddings: Float32Array[] = [], weights: number[] = [];
        for (const frame of frames) {
          const sample = samples.get(frame);
          if (!sample || sample.weight === null || !Number.isFinite(sample.weight)) throw new Error('Unpaired calibration frame');
          ids.push(frame.frameId); embeddings.push(sample.embedding); weights.push(sample.weight);
        }
        tracker.addCalibrationPoint({ x: point.xNorm, y: point.yNorm }, embeddings, weights);
      }
      const fit = await bench.fit(targets);
      const info = tracker.fitCalibration();
      const kernel = tracker.getKernel();
      if (!kernel || !kernel.every(Number.isFinite) || info?.fit !== 'frames' || info.weighting !== 'model' ||
          info.nPoints !== fit.distinctLocations || ids.length !== fit.frameIds.length || ids.some((id, i) => id !== fit.frameIds[i])) {
        throw new Error('Different calibration evidence or unexpected Saccade.js configuration');
      }
      fits.push({ fit, kernel: kernel.slice(), center: tracker.getCenter() });
    }
    // Fit everything before seeing any test answer. No test target coordinates are passed here.
    const curves = [];
    for (const { fit, kernel, center } of fits) {
      const rows = await bench.predict(tests, fit);
      const predictions = rows.map((bullseye, i) => {
        const sample = samples.get(tests[i]!);
        if (sample === undefined) throw new Error('No peer receipt for held-out frame');
        const p = sample && predict(sample.embedding, kernel, center);
        // Saccade.js uses fractions, BullsEye uses CSS pixels. Do not clip either.
        const saccade = p && Number.isFinite(p.x) && Number.isFinite(p.y)
          ? { x: p.x * bench.viewport.widthCssPx, y: p.y * bench.viewport.heightCssPx } : null;
        return { bullseye, saccade };
      });
      curves.push({ fit, predictions });
    }
    return curves;
  } finally { tracker.clearCalibration(); }
}
