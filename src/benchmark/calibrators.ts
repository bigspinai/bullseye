/** Diagnostic benchmark calibrators matching the study paper's evaluation suite.
 * Used exclusively by `@bigspinai/bullseye/benchmark`, never by live tracking. */
import type { Features, PhysicalScreen } from '../inference/runtime.js';

export type BenchmarkCalibrator =
  | 'hierbayes'
  | 'zero-cal'
  | 'cubic13'
  | 'hierbayes-ridge'
  | 'hierbayes-ridge-ungated';

export interface BenchmarkRidgeInfo {
  readonly gateFired: boolean;
  readonly alpha: number;
  readonly baseErrMm: number;
  readonly cvErrMm: number;
}

export interface ResidualRidgeModel extends BenchmarkRidgeInfo {
  predict(feat: Float32Array): [number, number];
}

const RIDGE_ALPHAS = [0.03, 0.1, 0.3, 1.0, 3.0, 10.0, 30.0, 100.0] as const;

function medianOf(arr: Float64Array): number {
  if (!arr.length) return 0.0;
  const s = Float64Array.from(arr).sort();
  const m = s.length >> 1;
  return (s.length & 1) ? s[m]! : 0.5 * (s[m - 1]! + s[m]!);
}

function l2Normalize(src: Float32Array): Float32Array {
  let sum = 0.0;
  for (let i = 0; i < src.length; i++) sum += src[i]! * src[i]!;
  const inv = 1.0 / Math.max(Math.sqrt(sum), 1e-6);
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = src[i]! * inv;
  return out;
}

/** Exact 207-d feature vector used by Stage-2 residual ridge (matching exp123):
 * l2([l2(eb_128), l2(hr_64)]) || py_2 || d_cam_3 || center_mm_3/100 || rvec_3 || zeros_4. */
export function buildMapperFeature(
  eb: Float32Array,
  hr: Float32Array,
  py: Float32Array,
  rotation: Float32Array,
  center: Float32Array,
  rvec: readonly number[],
): Float32Array {
  const ebN = l2Normalize(eb);
  const hrN = l2Normalize(hr);
  const cat = new Float32Array(ebN.length + hrN.length);
  cat.set(ebN, 0);
  cat.set(hrN, ebN.length);
  const emb = l2Normalize(cat);

  const p = py[0]!;
  const y = py[1]!;
  const cp = Math.cos(p);
  const dr0 = -cp * Math.sin(y);
  const dr1 = -Math.sin(p);
  const dr2 = -cp * Math.cos(y);
  const dc0 = rotation[0]! * dr0 + rotation[3]! * dr1 + rotation[6]! * dr2;
  const dc1 = rotation[1]! * dr0 + rotation[4]! * dr1 + rotation[7]! * dr2;
  const dc2 = rotation[2]! * dr0 + rotation[5]! * dr1 + rotation[8]! * dr2;

  const out = new Float32Array(emb.length + 2 + 3 + 3 + 3 + 4);
  let off = 0;
  out.set(emb, off); off += emb.length;
  out[off++] = p;
  out[off++] = y;
  out[off++] = dc0;
  out[off++] = dc1;
  out[off++] = dc2;
  out[off++] = center[0]! / 100.0;
  out[off++] = center[1]! / 100.0;
  out[off++] = center[2]! / 100.0;
  out[off++] = rvec[0] ?? 0.0;
  out[off++] = rvec[1] ?? 0.0;
  out[off++] = rvec[2] ?? 0.0;
  // Final 4 slots stay 0 (unused blendshape padding matching the offline reference).
  return out;
}

/** Standard weakly-regularized Cubic13 fit (no empirical-Bayes prior). */
export function fitCubic13(
  features: Pick<Features, 'defaultParams13' | 'geoPredict13One' | 'solveLinearSystem'>,
  screen: PhysicalScreen,
  pyArr: Float32Array[],
  RNArr: Float32Array[],
  cenArr: Float32Array[],
  TmmArr: number[][],
  groupArr: string[],
  camPos: 'top_center' = 'top_center',
): { params13: Float64Array; nTargets: number } | null {
  const N = pyArr.length;
  const prior = features.defaultParams13(screen, camPos);
  if (N === 0) return { params13: prior, nTargets: 0 };

  const SIGMA_DATA = 20.0;
  const PRIOR_SIGMA = [0.35, 0.35, 0.35, 300.0, 300.0, 300.0, 0.17, 0.17, 0.25, 0.15, 0.15, 0.60, 0.60];
  const FD_STEP = [1e-4, 1e-4, 1e-4, 1e-1, 1e-1, 1e-1, 1e-4, 1e-4, 1e-4, 1e-4, 1e-4, 1e-4, 1e-4];

  const counts = new Map<string, number>();
  for (let i = 0; i < N; i++) {
    const g = groupArr[i]!;
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  const nTargets = counts.size;
  const freeIdx: number[] = [];
  for (let k = 0; k < 13; k++) {
    if (nTargets < 15 && k >= 8) continue;
    if (nTargets < 4 && k < 6) continue;
    freeIdx.push(k);
  }
  const P = freeIdx.length;

  const baseW = new Float64Array(N);
  let wSum = 0.0;
  for (let i = 0; i < N; i++) {
    const w = 1.0 / counts.get(groupArr[i]!)!;
    baseW[i] = w;
    wSum += w;
  }
  const wNorm = nTargets / Math.max(wSum, 1e-12);
  for (let i = 0; i < N; i++) baseW[i] = baseW[i]! * wNorm;

  const params = Float64Array.from(prior);
  const robust = new Float64Array(N).fill(1.0);
  const M = 2 * N + P;
  const res = new Float64Array(M);
  const resTmp = new Float64Array(M);
  const J = new Float64Array(M * P);

  const evalResid = (pFull: Float64Array, out: Float64Array): number => {
    let cost = 0.0;
    for (let i = 0; i < N; i++) {
      const pred = features.geoPredict13One(pFull, screen, pyArr[i]!, RNArr[i]!, cenArr[i]!);
      const sw = Math.sqrt(baseW[i]! * robust[i]!) / SIGMA_DATA;
      const ex = (pred[0] - TmmArr[i]![0]!) * sw;
      const ey = (pred[1] - TmmArr[i]![1]!) * sw;
      out[2 * i] = ex;
      out[2 * i + 1] = ey;
      cost += ex * ex + ey * ey;
    }
    for (let j = 0; j < P; j++) {
      const k = freeIdx[j]!;
      const pr = (pFull[k]! - prior[k]!) / PRIOR_SIGMA[k]!;
      out[2 * N + j] = pr;
      cost += pr * pr;
    }
    return cost;
  };

  const pTry = new Float64Array(13);
  for (let outer = 0; outer < 4; outer++) {
    let cost = evalResid(params, res);
    let lam = 1e-2;
    for (let it = 0; it < 24; it++) {
      for (let j = 0; j < P; j++) {
        const k = freeIdx[j]!;
        pTry.set(params);
        pTry[k] = pTry[k]! + FD_STEP[k]!;
        evalResid(pTry, resTmp);
        const inv = 1.0 / FD_STEP[k]!;
        for (let i = 0; i < M; i++) J[i * P + j] = (resTmp[i]! - res[i]!) * inv;
      }
      const H = new Float64Array(P * P);
      const g = new Float64Array(P);
      for (let a = 0; a < P; a++) {
        let ga = 0.0;
        for (let i = 0; i < M; i++) ga += J[i * P + a]! * res[i]!;
        g[a] = -ga;
        for (let b = a; b < P; b++) {
          let hab = 0.0;
          for (let i = 0; i < M; i++) hab += J[i * P + a]! * J[i * P + b]!;
          H[a * P + b] = hab;
          H[b * P + a] = hab;
        }
      }
      let accepted = false;
      for (let tr = 0; tr < 6; tr++) {
        const Hd = Float64Array.from(H);
        for (let a = 0; a < P; a++) Hd[a * P + a] = Hd[a * P + a]! + lam * (Hd[a * P + a]! + 1e-4);
        const step = features.solveLinearSystem(Hd, g, P);
        if (!step) { lam *= 10.0; continue; }
        pTry.set(params);
        for (let j = 0; j < P; j++) {
          const k = freeIdx[j]!;
          pTry[k] = pTry[k]! + step[j]!;
        }
        const cNew = evalResid(pTry, resTmp);
        if (Number.isFinite(cNew) && cNew < cost) {
          params.set(pTry);
          res.set(resTmp);
          cost = cNew;
          lam = Math.max(lam * 0.3, 1e-8);
          accepted = true;
          break;
        }
        lam *= 5.0;
      }
      if (!accepted) break;
    }

    const errs = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const pred = features.geoPredict13One(params, screen, pyArr[i]!, RNArr[i]!, cenArr[i]!);
      errs[i] = Math.hypot(pred[0] - TmmArr[i]![0]!, pred[1] - TmmArr[i]![1]!);
    }
    const c = Math.max(30.0, 2.0 * medianOf(errs));
    for (let i = 0; i < N; i++) {
      const q = errs[i]! / c;
      robust[i] = 1.0 / Math.sqrt(1.0 + q * q);
    }
  }
  return params.every(Number.isFinite) ? { params13: params, nTargets } : null;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function solveSpdCholesky2(
  K: Float64Array,
  n: number,
  lam: number,
  B0: Float64Array,
  B1: Float64Array,
): [Float64Array, Float64Array] | null {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    const rowI = i * n;
    for (let j = 0; j <= i; j++) {
      let sum = K[rowI + j]! + (i === j ? lam : 0.0);
      const rowJ = j * n;
      for (let k = 0; k < j; k++) sum -= L[rowI + k]! * L[rowJ + k]!;
      if (i === j) {
        if (!Number.isFinite(sum) || sum <= 1e-18) return null;
        L[rowI + j] = Math.sqrt(sum);
      } else {
        L[rowI + j] = sum / L[rowJ + j]!;
      }
    }
  }
  const y0 = new Float64Array(n);
  const y1 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const rowI = i * n;
    let s0 = B0[i]!;
    let s1 = B1[i]!;
    for (let k = 0; k < i; k++) {
      const lik = L[rowI + k]!;
      s0 -= lik * y0[k]!;
      s1 -= lik * y1[k]!;
    }
    const diag = L[rowI + i]!;
    y0[i] = s0 / diag;
    y1[i] = s1 / diag;
  }
  const c0 = new Float64Array(n);
  const c1 = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s0 = y0[i]!;
    let s1 = y1[i]!;
    for (let k = i + 1; k < n; k++) {
      const lki = L[k * n + i]!;
      s0 -= lki * c0[k]!;
      s1 -= lki * c1[k]!;
    }
    const diag = L[i * n + i]!;
    c0[i] = s0 / diag;
    c1[i] = s1 / diag;
  }
  return [c0, c1];
}

function prepareWeightedDual(
  X: Float32Array[],
  Y: [number, number][],
  w: Float64Array,
  indices: number[],
) {
  const n = indices.length;
  const d = X[indices[0]!]!.length;
  let wSum = 0.0;
  for (let i = 0; i < n; i++) wSum += w[indices[i]!]!;
  if (wSum <= 1e-12) return null;
  const wn = new Float64Array(n);
  for (let i = 0; i < n; i++) wn[i] = w[indices[i]!]! / wSum;

  const mean = new Float64Array(d);
  let ym0 = 0.0;
  let ym1 = 0.0;
  for (let i = 0; i < n; i++) {
    const wi = wn[i]!;
    const xi = X[indices[i]!]!;
    const yi = Y[indices[i]!]!;
    ym0 += wi * yi[0];
    ym1 += wi * yi[1];
    for (let j = 0; j < d; j++) mean[j] = mean[j]! + wi * xi[j]!;
  }
  const std = new Float64Array(d);
  for (let i = 0; i < n; i++) {
    const wi = wn[i]!;
    const xi = X[indices[i]!]!;
    for (let j = 0; j < d; j++) {
      const diff = xi[j]! - mean[j]!;
      std[j] = std[j]! + wi * diff * diff;
    }
  }
  for (let j = 0; j < d; j++) {
    const s = Math.sqrt(std[j]!);
    std[j] = s < 1e-6 ? 1.0 : s;
  }

  const Zw = new Float64Array(n * d);
  const Yw0 = new Float64Array(n);
  const Yw1 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const sw = Math.sqrt(wn[i]!);
    const xi = X[indices[i]!]!;
    const yi = Y[indices[i]!]!;
    Yw0[i] = (yi[0] - ym0) * sw;
    Yw1[i] = (yi[1] - ym1) * sw;
    const rowOff = i * d;
    for (let j = 0; j < d; j++) {
      Zw[rowOff + j] = ((xi[j]! - mean[j]!) / std[j]!) * sw;
    }
  }

  const K = new Float64Array(n * n);
  let trace = 0.0;
  for (let a = 0; a < n; a++) {
    const offA = a * d;
    for (let b = a; b < n; b++) {
      const offB = b * d;
      let dot = 0.0;
      for (let j = 0; j < d; j++) dot += Zw[offA + j]! * Zw[offB + j]!;
      K[a * n + b] = dot;
      K[b * n + a] = dot;
    }
    trace += K[a * n + a]!;
  }
  const scale = Math.max(trace / d, 1e-12);
  return { n, d, mean, std, ymean: [ym0, ym1] as [number, number], Zw, Yw0, Yw1, K, scale };
}

/** 5-fold target-grouped CV residual ridge matching `gaze/mapping.py`.
 * Always returns the fitted best-alpha model together with `gateFired` so callers
 * can score both gated and ungated variants from the same CV evaluation. */
export function fitResidualRidge(params: {
  featCal: Float32Array[];
  residCal: [number, number][];
  groupCal: string[];
  alphas?: readonly number[];
  minGain?: number;
  minTargets?: number;
  kFolds?: number;
  seed?: number;
}): ResidualRidgeModel | null {
  const {
    featCal,
    residCal,
    groupCal,
    alphas = RIDGE_ALPHAS,
    minGain = 0.05,
    minTargets = 30,
    kFolds = 5,
    seed = 0,
  } = params;
  const N = featCal.length;
  if (N < 6 || !featCal[0]?.length) return null;
  const d0 = featCal[0].length;

  const errs = new Float64Array(N);
  for (let i = 0; i < N; i++) errs[i] = Math.hypot(residCal[i]![0], residCal[i]![1]);
  const thr = Math.max(60.0, 3.0 * medianOf(errs));

  const keepIdx: number[] = [];
  const uniqueGroups: string[] = [];
  const seenG = new Set<string>();
  const counts = new Map<string, number>();
  for (let i = 0; i < N; i++) {
    const g = groupCal[i]!;
    counts.set(g, (counts.get(g) ?? 0) + 1);
    if (errs[i]! < thr && featCal[i]?.length === d0) {
      keepIdx.push(i);
      if (!seenG.has(g)) {
        seenG.add(g);
        uniqueGroups.push(g);
      }
    }
  }
  if (uniqueGroups.length < minTargets || keepIdx.length < 6) return null;

  const rng = mulberry32(seed);
  const perm = uniqueGroups.slice();
  for (let i = perm.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = perm[i]!;
    perm[i] = perm[j]!;
    perm[j] = tmp;
  }
  const k = Math.min(kFolds, perm.length);
  if (k < 3) return null;
  const groupFold = new Map<string, number>();
  for (let i = 0; i < perm.length; i++) groupFold.set(perm[i]!, i % k);

  const nKeep = keepIdx.length;
  const wAll = new Float64Array(N);
  for (let i = 0; i < N; i++) wAll[i] = 1.0 / counts.get(groupCal[i]!)!;

  const baseErr = new Float64Array(nKeep);
  const cvErrs = alphas.map(() => new Float64Array(nKeep));
  const foldOfKeep = new Int32Array(nKeep);
  for (let pos = 0; pos < nKeep; pos++) foldOfKeep[pos] = groupFold.get(groupCal[keepIdx[pos]!]!)!;

  for (let f = 0; f < k; f++) {
    const trainIdx: number[] = [];
    const testPositions: number[] = [];
    for (let pos = 0; pos < nKeep; pos++) {
      if (foldOfKeep[pos] === f) testPositions.push(pos);
      else trainIdx.push(keepIdx[pos]!);
    }
    if (!trainIdx.length || !testPositions.length) continue;
    const dual = prepareWeightedDual(featCal, residCal, wAll, trainIdx);
    if (!dual) return null;

    const nTest = testPositions.length;
    const nTrain = dual.n;
    const d = dual.d;
    const Ktest = new Float64Array(nTest * nTrain);
    const zRow = new Float64Array(d);
    for (let t = 0; t < nTest; t++) {
      const idx = keepIdx[testPositions[t]!]!;
      const xt = featCal[idx]!;
      for (let j = 0; j < d; j++) zRow[j] = (xt[j]! - dual.mean[j]!) / dual.std[j]!;
      const tOff = t * nTrain;
      for (let i = 0; i < nTrain; i++) {
        const iOff = i * d;
        let dot = 0.0;
        for (let j = 0; j < d; j++) dot += zRow[j]! * dual.Zw[iOff + j]!;
        Ktest[tOff + i] = dot;
      }
      baseErr[testPositions[t]!] = Math.hypot(residCal[idx]![0], residCal[idx]![1]);
    }

    for (let ai = 0; ai < alphas.length; ai++) {
      const sol = solveSpdCholesky2(dual.K, nTrain, alphas[ai]! * dual.scale, dual.Yw0, dual.Yw1);
      if (!sol) return null;
      const [c0, c1] = sol;
      for (let t = 0; t < nTest; t++) {
        const pos = testPositions[t]!;
        const idx = keepIdx[pos]!;
        const tOff = t * nTrain;
        let p0 = dual.ymean[0];
        let p1 = dual.ymean[1];
        for (let i = 0; i < nTrain; i++) {
          const kv = Ktest[tOff + i]!;
          p0 += kv * c0[i]!;
          p1 += kv * c1[i]!;
        }
        cvErrs[ai]![pos] = Math.hypot(residCal[idx]![0] - p0, residCal[idx]![1] - p1);
      }
    }
  }

  let wTotal = 0.0;
  let baseAvg = 0.0;
  for (let pos = 0; pos < nKeep; pos++) {
    const wp = wAll[keepIdx[pos]!]!;
    wTotal += wp;
    baseAvg += wp * baseErr[pos]!;
  }
  if (wTotal <= 1e-12) return null;
  baseAvg /= wTotal;

  let bestIdx = 0;
  let bestAvg = Infinity;
  for (let ai = 0; ai < alphas.length; ai++) {
    let avg = 0.0;
    for (let pos = 0; pos < nKeep; pos++) avg += wAll[keepIdx[pos]!]! * cvErrs[ai]![pos]!;
    avg /= wTotal;
    if (avg < bestAvg) {
      bestAvg = avg;
      bestIdx = ai;
    }
  }
  if (!Number.isFinite(bestAvg)) return null;

  const full = prepareWeightedDual(featCal, residCal, wAll, keepIdx);
  if (!full) return null;
  const sol = solveSpdCholesky2(full.K, full.n, alphas[bestIdx]! * full.scale, full.Yw0, full.Yw1);
  if (!sol) return null;
  const [c0, c1] = sol;
  const coef0 = new Float64Array(full.d);
  const coef1 = new Float64Array(full.d);
  for (let i = 0; i < full.n; i++) {
    const off = i * full.d;
    const ci0 = c0[i]!;
    const ci1 = c1[i]!;
    for (let j = 0; j < full.d; j++) {
      const zv = full.Zw[off + j]!;
      coef0[j] = coef0[j]! + zv * ci0;
      coef1[j] = coef1[j]! + zv * ci1;
    }
  }
  const { mean, std, ymean, d } = full;
  return {
    gateFired: bestAvg <= baseAvg * (1.0 - minGain),
    alpha: alphas[bestIdx]!,
    baseErrMm: baseAvg,
    cvErrMm: bestAvg,
    predict(feat: Float32Array): [number, number] {
      if (feat.length !== d) return [0.0, 0.0];
      let p0 = ymean[0];
      let p1 = ymean[1];
      for (let j = 0; j < d; j++) {
        const z = (feat[j]! - mean[j]!) / std[j]!;
        p0 += z * coef0[j]!;
        p1 += z * coef1[j]!;
      }
      return [p0, p1];
    },
  };
}
