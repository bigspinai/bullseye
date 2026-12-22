/**
 * Understudy v2 Forward-Only Browser Gaze Worker for `/store-glance`.
 *
 * Runs strictly inside the participant's browser tab (ZERO video, crops, or landmarks leave):
 *   1. Loads the Understudy weights the app serves from its own origin, with frozen Early CNN FP16
 *      + WASM SIMD128.
 *   2. Fits Block-Diagonal Student-t (nu_ext=2.0) Hierarchical Bayes Cubic13 (`fitHierBayesCubic13Browser`)
 *      with our 98-person Prolific Wave 1+2 Empirical-Bayes population hyper-prior (`hyper_prior_13.json`)
 *      and Exp 101 act-balanced weighting (`70%` discrete clicks / `25%` pursuit / `5%` pose moves).
 *   3. Scores & folds pre-trial fixation anchor dots (including posture-triggered 2-dot re-anchors) online.
 *   4. Projects storefront/browsing gaze traces through `predictWithCov13Browser` (calibrated 90% radius `r90Cm`)
 *      directly as raw unfiltered per-frame coordinates into native screenshot pixels (no temporal smoothing,
 *      so short fixations, 2–6 deg UI/reading saccades, and smooth pursuit are preserved verbatim).
 *   5. Evaluates held-out end-of-session dots (`relaxed` vs `shifted`) cleanly before updating final stats.
 */

import {
  computeActBalancedWeightsBrowser,
  defaultParams13,
  defaultPhysicalHyperPrior13,
  evalDotErrorCm,
  fitHierBayesCubic13Browser,
  predictWithCov13Browser,
} from '/look-lab-fl/fl/browser_features.js';
import { BrowserSharedLoRATrainer } from '/look-lab-fl/fl/lora_trainer.js';

const EYE_H = 36;
const EYE_W = 144;
const EARLY_FEAT_LEN = 128 * 9 * 36;
const DEFAULT_WAVE = 'wave6';
const DEFAULT_BUNDLE_BASE = `/look-lab-fl/bundle/${DEFAULT_WAVE}`;
const HYPER_PRIOR_URL = '/store-glance/hyper_prior_13.json';
const WASM_SGEMM_URL = '/look-lab-fl/fl/sgemm_simd.wasm';
const SAFE_SAME_ORIGIN_ORT_RE = /^\/(?:first-glance\/gaze|fl\/ort)\/[\w.@/-]+$/;
const SAFE_STATIC_BUNDLE_RE = /^\/look-lab-fl\/bundle\/[a-z0-9_-]{1,32}$/;

const ACT_RATIOS = {
  stamp: 0.70,
  pursuit: 0.25,
  pose: 0.05,
};

function normalizeAct(act) {
  return act === 'pose' || act === 'pursuit' ? act : 'stamp';
}

let _ort = null;
let _ortSession = null;
let _ortModuleUrl = null;
let _ortWasmUrl = null;
let _manifest = null;
let _weightsBuf = null;
let _wasmBytes = null;
let _trainer = null;
let _hyperPrior = null;
let _activeWave = DEFAULT_WAVE;
let _activeBundleBase = null;

// Session state held strictly in local worker memory
let _screen = { width_mm: 344, height_mm: 194, radius_mm: 0, viewW: 1280, viewH: 800, ppm: 4.0 };
let _camPos = 'top_center';
let _calPoints = []; // { py, RN, cen, T_mm, group, act, weight, yawDeg, rollDeg }
let _fit = null;
const _activeViews = new Map(); // viewId -> { pyArr, RNArr, cenArr, tRelMs }
const MAX_ACTIVE_VIEWS = 4;

function createEmptyViewAcc() {
  return { pyArr: [], RNArr: [], cenArr: [], tRelMs: [] };
}

function appendEmbeddedSamples(acc, samples, pyArr) {
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    acc.pyArr.push(pyArr[i]);
    acc.RNArr.push(s.RN);
    acc.cenArr.push(s.cen);
    acc.tRelMs.push(s.tRelMs);
  }
}

function sanitizeSameOriginOrtUrl(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw || raw.includes('..') || !SAFE_SAME_ORIGIN_ORT_RE.test(raw)) {
    return null;
  }
  return raw;
}

function sanitizeStaticBundleBase(rawBase) {
  const clean = String(rawBase || DEFAULT_BUNDLE_BASE).trim().replace(/\/+$/, '');
  return SAFE_STATIC_BUNDLE_RE.test(clean) ? clean : DEFAULT_BUNDLE_BASE;
}

async function fetchManifestAndWeights(staticBase) {
  const [manRes, wRes] = await Promise.all([
    fetch(`${staticBase}/manifest.json`),
    fetch(`${staticBase}/understudy_shared_trans_heads.bin`),
  ]);
  if (!manRes.ok || !wRes.ok) {
    throw new Error('Failed to load Understudy bundle');
  }
  const [manifest, weightsBuf] = await Promise.all([manRes.json(), wRes.arrayBuffer()]);
  return { manifest, weightsBuf, wave: staticBase.slice(staticBase.lastIndexOf('/') + 1) };
}

async function ensureInit({ ortModuleUrl, ortWasmUrl, bundle }) {
  if (ortModuleUrl) {
    _ortModuleUrl = sanitizeSameOriginOrtUrl(ortModuleUrl);
  }
  if (ortWasmUrl) {
    _ortWasmUrl = sanitizeSameOriginOrtUrl(ortWasmUrl);
  }

  const staticBase = sanitizeStaticBundleBase(bundle?.bundleBaseUrl);

  if (!_manifest || !_weightsBuf || _activeBundleBase !== staticBase) {
    const [loaded, wasmRes, priorRes] = await Promise.all([
      fetchManifestAndWeights(staticBase),
      _wasmBytes ? Promise.resolve(null) : fetch(WASM_SGEMM_URL),
      _hyperPrior ? Promise.resolve(null) : fetch(HYPER_PRIOR_URL).catch(() => null),
    ]);
    _manifest = loaded.manifest;
    _weightsBuf = loaded.weightsBuf;
    _activeWave = loaded.wave;
    _activeBundleBase = staticBase;
    if (wasmRes && wasmRes.ok) {
      _wasmBytes = new Uint8Array(await wasmRes.arrayBuffer());
    }
    if (priorRes && priorRes.ok) {
      const parsed = await priorRes.json().catch(() => null);
      if (parsed && Array.isArray(parsed.mu_delta) && parsed.mu_delta.length === 13) {
        _hyperPrior = parsed;
      }
    }
    if (!_hyperPrior) {
      _hyperPrior = defaultPhysicalHyperPrior13({ nuExt: 2.0, nuInt: null });
    }
    _trainer = new BrowserSharedLoRATrainer(_manifest, _weightsBuf, {
      rank: 4,
      alpha: 8.0,
      seed: 92,
      wasmBytes: _wasmBytes,
    });
  }

  if (!_ortSession) {
    if (!_ortModuleUrl) {
      throw new Error('Missing same-origin ONNX Runtime module URL');
    }
    const ortMod = await import(_ortModuleUrl);
    const ort = ortMod.default && ortMod.default.InferenceSession ? ortMod.default : ortMod;
    if (_ortWasmUrl) {
      ort.env.wasm.wasmPaths = _ortWasmUrl;
    }
    ort.env.wasm.numThreads = 1;
    _ort = ort;
    _ortSession = await ort.InferenceSession.create(
      `${staticBase}/understudy_shared_early_cnn_fp16.onnx`,
      { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
    );
  }
}

/** Runs batched Early CNN FP16 + Shared Transformer/Heads forward pass; drops raw eye pixels immediately. */
async function embedSamplesToPy(samples, { retainEarlyFeat = false } = {}) {
  const N = samples.length;
  if (N === 0) {
    return retainEarlyFeat ? { pyOut: [], earlyOut: [] } : [];
  }
  const pyOut = Array.from({ length: N });
  const earlyOut = retainEarlyFeat ? Array.from({ length: N }) : null;
  const bs = 8;
  for (let i0 = 0; i0 < N; i0 += bs) {
    const m = Math.min(bs, N - i0);
    const buf = new Float32Array(m * EYE_H * EYE_W);
    for (let k = 0; k < m; k++) {
      const u8 = samples[i0 + k].stripU8;
      const off = k * EYE_H * EYE_W;
      for (let p = 0; p < EYE_H * EYE_W; p++) {
        buf[off + p] = u8[p];
      }
      samples[i0 + k].stripU8 = null;
    }
    const tensor = new _ort.Tensor('float32', buf, [m, EYE_H, EYE_W]);
    const res = await _ortSession.run({ strips: tensor });
    const featAll = res.early_feat.data;
    for (let k = 0; k < m; k++) {
      const s = samples[i0 + k];
      const off = k * EARLY_FEAT_LEN;
      const earlyFeat = new Float32Array(featAll.slice(off, off + EARLY_FEAT_LEN));
      const tri = _trainer.forwardEarlyCnnTriPool(earlyFeat);
      const hd = _trainer.lmHeadFwdBwd(tri.eb, tri.wb, tri.er, tri.wr, tri.el, tri.wl, s.geom56, s.cues7, null);
      pyOut[i0 + k] = [Number(hd.py[0]), Number(hd.py[1])];
      if (earlyOut) {
        earlyOut[i0 + k] = earlyFeat;
      }
    }
  }
  return retainEarlyFeat ? { pyOut, earlyOut } : pyOut;
}

function computeCalDelta13(params13, screen, camPos) {
  if (!params13 || params13.length !== 13) {
    return undefined;
  }
  const p0 = defaultParams13(screen, camPos);
  const delta13 = Array.from({ length: 13 });
  for (let k = 0; k < 13; k++) {
    let d = params13[k] - p0[k];
    if (!Number.isFinite(d)) {
      return undefined;
    }
    if (k === 1 && (d < -Math.PI || d > Math.PI)) {
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
    }
    const rounded = Number(d.toFixed(5));
    delta13[k] = rounded === 0 ? 0 : rounded;
  }
  return delta13;
}

function medianOf(arr) {
  if (!arr.length) {
    return 0;
  }
  const s = Float64Array.from(arr).sort();
  const m = s.length >> 1;
  return (s.length & 1) ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

function refitHierBayes() {
  const N = _calPoints.length;
  const pyArr = _calPoints.map(p => p.py);
  const RNArr = _calPoints.map(p => p.RN);
  const cenArr = _calPoints.map(p => p.cen);
  const TmmArr = _calPoints.map(p => p.T_mm);
  const groupArr = _calPoints.map(p => p.group);
  const actArr = _calPoints.map(p => p.act);
  const confWArr = _calPoints.map(p => p.weight ?? 1.0);

  // Exp 101: act-balanced weights so discrete clicks (70%) anchor optics while pose moves (5%) lock 3D extrinsics without overfitting
  const actWeights = computeActBalancedWeightsBrowser(groupArr, actArr, confWArr, ACT_RATIOS);
  _fit = fitHierBayesCubic13Browser(
    _screen,
    pyArr,
    RNArr,
    cenArr,
    TmmArr,
    groupArr,
    actWeights,
    _camPos,
    _hyperPrior,
  );

  const zVals = _calPoints.map(p => p.cen[2]);
  const yawVals = _calPoints.map(p => p.yawDeg ?? 0);
  const rollVals = _calPoints.map(p => p.rollDeg ?? 0);
  const span = arr => (arr.length ? Math.max(...arr) - Math.min(...arr) : 0);

  return {
    medErrCm: Number((_fit.medErrMm / 10.0).toFixed(2)),
    sigmaObsMm: Number(_fit.sigmaObsMm.toFixed(2)),
    zCalMm: Math.round(_fit.zCalMm),
    nCalFrames: N,
    nTargets: _fit.nTargets,
    calDelta13: computeCalDelta13(_fit.params13, _screen, _camPos),
    priorVersion: _hyperPrior?.version ?? 'default-physical-v2',
    baselinePose: {
      zMm: Math.round(medianOf(zVals) || _fit.zCalMm),
      yawDeg: Number(medianOf(yawVals).toFixed(1)),
      rollDeg: Number(medianOf(rollVals).toFixed(1)),
    },
    yawSpanDeg: Number(span(yawVals).toFixed(1)),
    rollSpanDeg: Number(span(rollVals).toFixed(1)),
    zSpanMm: Math.round(span(zVals)),
  };
}

/** Projects raw unfiltered per-frame gaze through `_fit` into native px (smoothing happens downstream). */
function projectViewSamples(viewRecord) {
  const { pyArr, RNArr, cenArr, tRelMs, frameRect, windowSize, nativeWidth, ppm } = viewRecord;
  if (!pyArr.length || !_fit) {
    return { samples: [], meanR90Cm: null };
  }
  const { predMmArr, r90CmArr } = predictWithCov13Browser(_fit, _screen, pyArr, RNArr, cenArr, null);

  const scaleToNative = nativeWidth / Math.max(frameRect.width, 1);
  const halfW = windowSize.w * 0.5;
  const halfH = windowSize.h * 0.5;
  const samples = [];
  let r90Sum = 0;

  for (let i = 0; i < predMmArr.length; i++) {
    const pt = predMmArr[i];
    if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
      continue;
    }
    const screenX = pt[0] * ppm + halfW;
    const screenY = pt[1] * ppm + halfH;
    const nativeX = Math.round((screenX - frameRect.left) * scaleToNative * 10) / 10;
    const nativeY = Math.round((screenY - frameRect.top) * scaleToNative * 10) / 10;
    const r90 = Math.round(r90CmArr[i] * 100) / 100;
    r90Sum += r90;
    samples.push({
      x: Math.max(-20_000, Math.min(20_000, nativeX)),
      y: Math.max(-20_000, Math.min(20_000, nativeY)),
      t: Math.max(0, Math.round(tRelMs[i])),
      r90Cm: r90,
    });
  }

  return {
    samples,
    meanR90Cm: samples.length ? Number((r90Sum / samples.length).toFixed(2)) : null,
  };
}

async function handleWorkerMessage(ev) {
  const msg = ev.data || {};
  const { id, type } = msg;
  try {
    if (type === 'init') {
      await ensureInit({
        ortModuleUrl: msg.ortModuleUrl,
        ortWasmUrl: msg.ortWasmUrl,
        bundle: msg.bundle,
      });
      if (msg.screen) {
        _screen = msg.screen;
      }
      if (msg.camPos) {
        _camPos = msg.camPos;
      }
      _calPoints = [];
      _fit = null;
      globalThis.postMessage({
        id,
        ok: true,
        result: {
          ready: true,
          wasmEnabled: Boolean(_wasmBytes),
          priorVersion: _hyperPrior?.version ?? 'default-physical-v2',
          wave: _activeWave,
          bundleSource: 'static',
        },
      });
      return;
    }

    if (type === 'add_cal_samples') {
      const samples = msg.samples || [];
      const retainEarlyFeat = msg.retainEarlyFeat === true;
      const embedded = await embedSamplesToPy(samples, { retainEarlyFeat });
      const pyArr = retainEarlyFeat ? embedded.pyOut : embedded;
      const earlyArr = retainEarlyFeat ? embedded.earlyOut : null;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        _calPoints.push({
          py: pyArr[i],
          RN: s.RN,
          cen: s.cen,
          T_mm: s.T_mm,
          group: s.group,
          act: normalizeAct(s.act),
          weight: s.weight ?? 1.0,
          yawDeg: s.yawDeg ?? 0,
          rollDeg: s.rollDeg ?? 0,
          ...(retainEarlyFeat && earlyArr?.[i] ? { earlyFeat: earlyArr[i], geom56: s.geom56, cues7: s.cues7 } : {}),
        });
      }
      globalThis.postMessage({ id, ok: true, result: { added: samples.length, total: _calPoints.length } });
      return;
    }

    if (type === 'fit_cal') {
      if (msg.screen) {
        _screen = msg.screen;
      }
      if (msg.camPos) {
        _camPos = msg.camPos;
      }
      const summary = refitHierBayes();
      globalThis.postMessage({ id, ok: true, result: summary });
      return;
    }

    if (type === 'train_user_lora') {
      const t0 = performance.now();
      const maxSteps = Math.max(4, Math.min(64, Number(msg.steps) || 24));
      const batchSize = Math.max(2, Math.min(16, Number(msg.batchSize) || 4));
      const lr = Number(msg.lr) > 0 ? Number(msg.lr) : 5e-4;
      const budgetMs = Math.max(3_000, Math.min(90_000, Number(msg.budgetMs) || 35_000));
      const seed = Number(msg.seed) || 92;

      const releaseCachedFeatures = () => {
        for (const p of _calPoints) {
          p.earlyFeat = undefined;
          p.geom56 = undefined;
          p.cues7 = undefined;
        }
      };

      if (!_fit || !_trainer) {
        releaseCachedFeatures();
        globalThis.postMessage({
          id,
          ok: true,
          result: { applied: false, reason: 'not_calibrated', beforeErrCm: null, afterErrCm: null, steps: 0, elapsedMs: 0 },
        });
        return;
      }

      const beforeErrCm = Number((_fit.medErrMm / 10.0).toFixed(2));
      const prevFit = _fit;
      const prevPy = _calPoints.map(p => p.py);
      const predArr = _fit.predMmArr || [];
      const pyStarArr = _fit.pyStarArr || [];
      const thrMm = Math.max(80.0, 2.5 * (_fit.medErrMm || 35.0));

      const trainable = [];
      for (let i = 0; i < _calPoints.length; i++) {
        const p = _calPoints[i];
        if (!p.earlyFeat || !p.geom56 || !p.cues7 || !pyStarArr[i]) {
          continue;
        }
        const pr = predArr[i];
        const errMm = pr ? Math.hypot(pr[0] - p.T_mm[0], pr[1] - p.T_mm[1]) : 0;
        if (Number.isFinite(errMm) && errMm <= thrMm) {
          trainable.push({ p, pyStar: pyStarArr[i] });
        }
      }

      if (trainable.length < 16) {
        releaseCachedFeatures();
        globalThis.postMessage({
          id,
          ok: true,
          result: { applied: false, reason: 'insufficient_inliers', beforeErrCm, afterErrCm: beforeErrCm, steps: 0, elapsedMs: Math.round(performance.now() - t0) },
        });
        return;
      }

      const rollbackState = () => {
        try {
          _trainer.resetToBaseWeights();
        } catch (resetErr) {
          console.warn('[DropIn worker] resetToBaseWeights failed during LoRA rollback:', resetErr);
        }
        for (let i = 0; i < prevPy.length && i < _calPoints.length; i++) {
          _calPoints[i].py = prevPy[i];
        }
        _fit = prevFit;
      };

      const emitLoraProgress = (payload) => {
        globalThis.postMessage({ id, progress: true, ...payload });
      };

      let completedSteps = 0;
      let failed = false;
      try {
        let st = (seed >>> 0) || 1;
        const nextInt = (n) => {
          st = (Math.imul(1664525, st) + 1013904223) >>> 0;
          return st % n;
        };
        const bs = Math.min(batchSize, trainable.length);
        emitLoraProgress({ phase: 'train', step: 0, maxSteps, elapsedMs: 0, budgetMs });
        for (let step = 1; step <= maxSteps; step++) {
          if (step > 4 && performance.now() - t0 >= budgetMs) {
            break;
          }
          _trainer.zeroGrad();
          let lSum = 0.0;
          for (let b = 0; b < bs; b++) {
            const item = trainable[nextInt(trainable.length)];
            const s = item.p;
            const r = _trainer.computeSampleLMEarly(s.earlyFeat, s.geom56, s.cues7, s.RN, s.cen, s.T_mm, item.pyStar, prevFit.phys, 1.0 / bs);
            lSum += r.loss / bs;
          }
          const lrNow = 4e-5 + 0.5 * (lr - 4e-5) * (1.0 + Math.cos((Math.PI * (step - 1)) / Math.max(maxSteps - 1, 1)));
          const gNorm = _trainer.adamWStep({
            lr: lrNow,
            headLrScale: 0.5,
            weightDecay: 2e-2,
            headWeightDecay: 1e-2,
            l2Reg: 0.8,
            headL2Reg: 8.0,
            clipNorm: 1.5,
          });
          if (!Number.isFinite(lSum) || !Number.isFinite(gNorm)) {
            failed = true;
            break;
          }
          completedSteps = step;
          emitLoraProgress({
            phase: 'train',
            step,
            maxSteps,
            elapsedMs: Math.round(performance.now() - t0),
            budgetMs,
          });
        }

        if (!failed && completedSteps > 0) {
          // Re-embed all calibration points with the adapted LoRA weights and re-fit HierBayes Cubic-13.
          let reembedTotal = 0;
          for (let i = 0; i < _calPoints.length; i++) {
            const p = _calPoints[i];
            if (p.earlyFeat && p.geom56 && p.cues7) {
              reembedTotal += 1;
            }
          }
          let reembedDone = 0;
          emitLoraProgress({ phase: 'reembed', done: 0, total: reembedTotal });
          for (let i = 0; i < _calPoints.length; i++) {
            const p = _calPoints[i];
            if (!p.earlyFeat || !p.geom56 || !p.cues7) {
              continue;
            }
            const tri = _trainer.forwardEarlyCnnTriPool(p.earlyFeat);
            const hd = _trainer.lmHeadFwdBwd(tri.eb, tri.wb, tri.er, tri.wr, tri.el, tri.wl, p.geom56, p.cues7, null);
            p.py = [Number(hd.py[0]), Number(hd.py[1])];
            reembedDone += 1;
            if (reembedDone % 8 === 0 || reembedDone === reembedTotal) {
              emitLoraProgress({ phase: 'reembed', done: reembedDone, total: reembedTotal });
            }
          }
          emitLoraProgress({ phase: 'refit' });
          const nextSummary = refitHierBayes();
          const afterErrCm = nextSummary.medErrCm;
          if (!Number.isFinite(afterErrCm) || afterErrCm > beforeErrCm) {
            // Roll back cleanly if per-user LoRA did not improve fit error.
            rollbackState();
            globalThis.postMessage({
              id,
              ok: true,
              result: {
                applied: false,
                reason: 'no_improvement',
                beforeErrCm,
                afterErrCm,
                steps: completedSteps,
                elapsedMs: Math.round(performance.now() - t0),
              },
            });
            return;
          }
          globalThis.postMessage({
            id,
            ok: true,
            result: {
              applied: true,
              beforeErrCm,
              afterErrCm,
              steps: completedSteps,
              elapsedMs: Math.round(performance.now() - t0),
              summary: nextSummary,
            },
          });
          return;
        }

        rollbackState();
        globalThis.postMessage({
          id,
          ok: true,
          result: {
            applied: false,
            reason: failed ? 'non_finite' : 'no_steps',
            beforeErrCm,
            afterErrCm: beforeErrCm,
            steps: completedSteps,
            elapsedMs: Math.round(performance.now() - t0),
          },
        });
        return;
      } catch (err) {
        rollbackState();
        globalThis.postMessage({
          id,
          ok: true,
          result: {
            applied: false,
            reason: 'error',
            error: String(err?.message || err),
            beforeErrCm,
            afterErrCm: beforeErrCm,
            steps: completedSteps,
            elapsedMs: Math.round(performance.now() - t0),
          },
        });
        return;
      } finally {
        releaseCachedFeatures();
      }
    }

    if (type === 'score_and_add_anchor') {
      const samples = msg.samples || [];
      const pyArr = await embedSamplesToPy(samples);
      let errorCm = null;
      let errorShare = null;
      if (_fit && pyArr.length > 0) {
        // Score strictly BEFORE adding to posterior (unbiased online drift measurement!)
        const evRes = evalDotErrorCm(
          _fit.params13,
          _screen,
          pyArr,
          samples.map(s => s.RN),
          samples.map(s => s.cen),
          samples.map(s => s.T_mm),
        );
        errorCm = evRes.medianCm;
        const diagCm = Math.hypot(_screen.width_mm, _screen.height_mm) / 10.0;
        if (errorCm !== null && diagCm > 1) {
          errorShare = Number((errorCm / diagCm).toFixed(4));
        }
      }

      let taught = false;
      let summary = null;
      let anchorPose = null;
      if (msg.teach !== false && pyArr.length > 0) {
        for (let i = 0; i < samples.length; i++) {
          const s = samples[i];
          _calPoints.push({
            py: pyArr[i],
            RN: s.RN,
            cen: s.cen,
            T_mm: s.T_mm,
            group: s.group,
            act: normalizeAct(s.act),
            weight: s.weight ?? 1.0,
            yawDeg: s.yawDeg ?? 0,
            rollDeg: s.rollDeg ?? 0,
          });
        }
        // Cap total cal points softly while keeping initial calibration + newest anchor dots
        if (_calPoints.length > 520) {
          _calPoints = [..._calPoints.slice(0, 220), ..._calPoints.slice(_calPoints.length - 300)];
        }
        summary = refitHierBayes();
        taught = true;
        // Only posture-triggered 2-dot locks replace the active posture baseline so gradual drift
        // on ordinary center dots cannot creep past the re-anchor threshold undetected.
        if (msg.updateBaseline === true) {
          anchorPose = {
            zMm: Math.round(medianOf(samples.map(s => s.cen[2])) || summary.baselinePose.zMm),
            yawDeg: Number(medianOf(samples.map(s => s.yawDeg ?? 0)).toFixed(1)),
            rollDeg: Number(medianOf(samples.map(s => s.rollDeg ?? 0)).toFixed(1)),
          };
        }
      }

      globalThis.postMessage({
        id,
        ok: true,
        result: {
          frames: pyArr.length,
          errorCm,
          errorShare,
          taught,
          medErrCm: summary?.medErrCm ?? null,
          baselinePose: anchorPose,
        },
      });
      return;
    }

    if (type === 'begin_view') {
      const viewId = String(msg.viewId || '');
      if (!viewId) {
        throw new Error('Missing viewId for begin_view');
      }
      while (_activeViews.size >= MAX_ACTIVE_VIEWS) {
        const oldestKey = _activeViews.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        console.warn(`Evicting leaked active view ${oldestKey} from Understudy worker`);
        _activeViews.delete(oldestKey);
      }
      _activeViews.set(viewId, createEmptyViewAcc());
      globalThis.postMessage({ id, ok: true, result: { viewId } });
      return;
    }

    if (type === 'push_view_chunk') {
      const viewId = String(msg.viewId || '');
      const acc = _activeViews.get(viewId);
      const samples = msg.samples || [];
      if (!acc || samples.length === 0) {
        globalThis.postMessage({ id, ok: true, result: { embedded: 0, total: acc ? acc.pyArr.length : 0 } });
        return;
      }
      const pyArr = await embedSamplesToPy(samples);
      appendEmbeddedSamples(acc, samples, pyArr);
      globalThis.postMessage({ id, ok: true, result: { embedded: pyArr.length, total: acc.pyArr.length } });
      return;
    }

    if (type === 'finish_view') {
      const viewId = String(msg.viewId || '');
      const acc = _activeViews.get(viewId) || createEmptyViewAcc();
      _activeViews.delete(viewId);
      const tailSamples = msg.tailSamples || [];
      if (tailSamples.length > 0) {
        const pyArr = await embedSamplesToPy(tailSamples);
        appendEmbeddedSamples(acc, tailSamples, pyArr);
      }
      const projected = projectViewSamples({
        storeId: msg.storeId,
        trialIndex: msg.trialIndex,
        frameRect: msg.frameRect,
        windowSize: msg.windowSize,
        nativeWidth: msg.nativeWidth,
        ppm: msg.ppm || _screen.ppm,
        pyArr: acc.pyArr,
        RNArr: acc.RNArr,
        cenArr: acc.cenArr,
        tRelMs: acc.tRelMs,
      });
      globalThis.postMessage({ id, ok: true, result: projected });
      return;
    }

    if (type === 'abort_view') {
      const viewId = String(msg.viewId || '');
      const existed = _activeViews.delete(viewId);
      globalThis.postMessage({ id, ok: true, result: { aborted: existed } });
      return;
    }

    if (type === 'process_view') {
      const samples = msg.samples || [];
      const pyArr = await embedSamplesToPy(samples);
      const viewRecord = {
        storeId: msg.storeId,
        trialIndex: msg.trialIndex,
        frameRect: msg.frameRect,
        windowSize: msg.windowSize,
        nativeWidth: msg.nativeWidth,
        ppm: msg.ppm || _screen.ppm,
        pyArr,
        RNArr: samples.map(s => s.RN),
        cenArr: samples.map(s => s.cen),
        tRelMs: samples.map(s => s.tRelMs),
      };
      const projected = projectViewSamples(viewRecord);
      globalThis.postMessage({ id, ok: true, result: projected });
      return;
    }

    if (type === 'eval_end_dots') {
      const samples = msg.samples || [];
      const pyArr = await embedSamplesToPy(samples);
      let evalStats = { medianCm: null, p90Cm: null, meanCm: null, relaxedCm: null, shiftedCm: null, n: 0 };
      if (_fit && pyArr.length > 0) {
        evalStats = evalDotErrorCm(
          _fit.params13,
          _screen,
          pyArr,
          samples.map(s => s.RN),
          samples.map(s => s.cen),
          samples.map(s => s.T_mm),
          samples.map(s => s.block ?? 0),
        );
      }
      let finalSummary = null;
      if (pyArr.length > 0) {
        for (let i = 0; i < samples.length; i++) {
          const s = samples[i];
          _calPoints.push({
            py: pyArr[i],
            RN: s.RN,
            cen: s.cen,
            T_mm: s.T_mm,
            group: s.group,
            act: s.block === 1 ? 'pose' : 'stamp',
            weight: 1.0,
            yawDeg: s.yawDeg ?? 0,
            rollDeg: s.rollDeg ?? 0,
          });
        }
        finalSummary = refitHierBayes();
      }
      globalThis.postMessage({
        id,
        ok: true,
        result: {
          evalStats,
          finalSummary,
        },
      });
      return;
    }

    throw new Error(`Unknown worker message type: ${String(type)}`);
  } catch (error) {
    globalThis.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// Serialize all async worker messages strictly FIFO so fit_cal never races pending embeddings.
let _msgQueue = Promise.resolve();
if (typeof globalThis.postMessage === 'function') {
  globalThis.onmessage = (ev) => {
    _msgQueue = _msgQueue.then(() => handleWorkerMessage(ev));
  };
}
