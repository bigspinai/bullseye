import { rodrigues, solveLinearSystem } from './math.js';

export function geoPredict13One(params, screen, py, RN9, cen3) {
  const p = py[0] * params[9] + params[6] + params[11] * py[0] * py[0] * py[0];
  const y = py[1] * params[10] + params[7] + params[12] * py[1] * py[1] * py[1];
  const cp = Math.cos(p);
  const dr0 = -cp * Math.sin(y), dr1 = -Math.sin(p), dr2 = -cp * Math.cos(y);
  // d_cam = RN^T @ d_rn
  const dc0 = RN9[0] * dr0 + RN9[3] * dr1 + RN9[6] * dr2;
  const dc1 = RN9[1] * dr0 + RN9[4] * dr1 + RN9[7] * dr2;
  const dc2 = RN9[2] * dr0 + RN9[5] * dr1 + RN9[8] * dr2;

  const sc = Math.exp(params[8]);
  const ox = sc * cen3[0] - params[3], oy = sc * cen3[1] - params[4], oz0 = sc * cen3[2] - params[5];
  const Rs = rodrigues(params);
  // o_scr = (o_cam - t) @ Rs ; d_scr = d_cam @ Rs
  const o0 = ox * Rs[0] + oy * Rs[3] + oz0 * Rs[6];
  const o1 = ox * Rs[1] + oy * Rs[4] + oz0 * Rs[7];
  const o2 = ox * Rs[2] + oy * Rs[5] + oz0 * Rs[8];
  const d0 = dc0 * Rs[0] + dc1 * Rs[3] + dc2 * Rs[6];
  const d1 = dc0 * Rs[1] + dc1 * Rs[4] + dc2 * Rs[7];
  const d2 = dc0 * Rs[2] + dc1 * Rs[5] + dc2 * Rs[8];

  const rad = screen.radius_mm || 0.0;
  if (rad <= 0.0) {
    const dz = Math.abs(d2) < 1e-6 ? 1e-6 : d2;
    const t = -o2 / dz;
    return [o0 + t * d0, o1 + t * d1];
  }
  const oz = o2 + rad;
  const a = Math.max(d0 * d0 + d2 * d2, 1e-12);
  const b = 2.0 * (o0 * d0 + oz * d2);
  const c = o0 * o0 + oz * oz - rad * rad;
  const disc = Math.max(b * b - 4.0 * a * c, 0.0);
  const t = (-b + Math.sqrt(disc)) / (2.0 * a);
  const hx = o0 + t * d0, hy = o1 + t * d1, hz = o2 + t * d2;
  return [rad * Math.atan2(hx, hz + rad), hy];
}

// Invert the locked cubic projection for a target in millimetres.
export function targetMmToPyStar(T2, RN9, cen3, phys) {
  const rad = phys.radMm || 0.0;
  let sx, sy, sz;
  if (rad <= 0.0) {
    sx = T2[0]; sy = T2[1]; sz = 0.0;
  } else {
    const th = T2[0] / rad;
    sx = rad * Math.sin(th);
    sy = T2[1];
    sz = -rad * (1.0 - Math.cos(th));
  }
  const Rs = phys.Rs9;
  // p_cam = p_scr @ Rs^T + t_scr
  const pc0 = Rs[0] * sx + Rs[1] * sy + Rs[2] * sz + phys.tScr3[0];
  const pc1 = Rs[3] * sx + Rs[4] * sy + Rs[5] * sz + phys.tScr3[1];
  const pc2 = Rs[6] * sx + Rs[7] * sy + Rs[8] * sz + phys.tScr3[2];
  let dx = pc0 - phys.sc * cen3[0];
  let dy = pc1 - phys.sc * cen3[1];
  let dz = pc2 - phys.sc * cen3[2];
  const dn = Math.max(Math.hypot(dx, dy, dz), 1e-12);
  dx /= dn; dy /= dn; dz /= dn;
  // d_rn = -RN @ d_cam
  const dr0 = -(RN9[0] * dx + RN9[1] * dy + RN9[2] * dz);
  const dr1 = -(RN9[3] * dx + RN9[4] * dy + RN9[5] * dz);
  const dr2 = -(RN9[6] * dx + RN9[7] * dy + RN9[8] * dz);
  const pyStar = [Math.asin(Math.max(-0.999, Math.min(0.999, dr1))), Math.atan2(dr0, dr2)];

  // Invert cubic: g_lin * py + off + c3 * py^3 = py_star (2 Newton iterations)
  const out = new Float32Array(2);
  for (let k = 0; k < 2; k++) {
    const gl = Math.max(phys.gl2[k], 0.4);
    const off = phys.off2[k];
    const c3 = phys.c3_2[k];
    let r = (pyStar[k] - off) / gl;
    for (let it = 0; it < 2; it++) {
      const fv = r * gl + off + c3 * r * r * r - pyStar[k];
      const dfv = Math.max(gl + 3.0 * c3 * r * r, 0.3);
      r -= fv / dfv;
    }
    out[k] = r;
  }
  return out;
}

export function params13ToPhys(params13, screen) {
  const Rs9 = rodrigues(params13);
  return {
    Rs9,
    tScr3: [params13[3], params13[4], params13[5]],
    sc: Math.exp(params13[8]),
    off2: [params13[6], params13[7]],
    gl2: [params13[9], params13[10]],
    c3_2: [params13[11], params13[12]],
    radMm: screen.radius_mm || 0.0,
    scaleMm: Math.hypot(screen.width_mm, screen.height_mm),
  };
}

export function defaultParams13(screen, camPos = "top_center") {
  const p = new Float64Array(13);
  p[1] = Math.PI;
  p[4] = camPos === "below" ? -(screen.height_mm * 0.5 + 10.0) : camPos === "side" ? 0.0 : (screen.height_mm * 0.5 + 10.0);
  p[9] = 1.0;
  p[10] = 1.0;
  return p;
}

function medianOf(arr) {
  if (!arr.length) return 0.0;
  const s = Float64Array.from(arr).sort();
  const m = s.length >> 1;
  return (s.length & 1) ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

const CHI2_2_90 = 4.605170185988092;
const X_SCALE_13 = [0.1, 0.1, 0.1, 50.0, 50.0, 50.0, 0.05, 0.05, 0.1, 0.05, 0.05, 0.15, 0.15];
export const DEFAULT_BASE_SIGMA_13 = [0.15, 0.12, 0.08, 55.0, 60.0, 60.0, 0.12, 0.12, 0.14, 0.10, 0.10, 0.25, 0.25];

export function defaultPhysicalHyperPrior13({ nuExt = 2.0, nuInt = null } = {}) {
  const mu_delta = new Array(13).fill(0.0);
  const cov_delta = Array.from({ length: 13 }, (_, r) => {
    const row = new Array(13).fill(0.0);
    row[r] = DEFAULT_BASE_SIGMA_13[r] * DEFAULT_BASE_SIGMA_13[r];
    return row;
  });
  const chol_prec = Array.from({ length: 13 }, (_, r) => {
    const row = new Array(13).fill(0.0);
    row[r] = 1.0 / DEFAULT_BASE_SIGMA_13[r];
    return row;
  });
  return { mu_delta, cov_delta, chol_prec, nu_ext: nuExt, nu_int: nuInt, block_diag: true };
}

function invertMatrixN(H, n) {
  const inv = new Float64Array(n * n);
  const e = new Float64Array(n);
  for (let col = 0; col < n; col++) {
    e.fill(0.0);
    e[col] = 1.0;
    const x = solveLinearSystem(H, e, n);
    if (!x) return null;
    for (let r = 0; r < n; r++) inv[r * n + col] = x[r];
  }
  // Symmetrize
  for (let r = 0; r < n; r++) {
    for (let c = r + 1; c < n; c++) {
      const avg = 0.5 * (inv[r * n + c] + inv[c * n + r]);
      inv[r * n + c] = avg;
      inv[c * n + r] = avg;
    }
  }
  return inv;
}

// Hierarchical Bayesian cubic fit, with Student-t weights and Laplace covariance.
export function fitHierBayesCubic13Browser(
  screen,
  pyArr,
  RNArr,
  cenArr,
  TmmArr,
  groupArr = null,
  weightArr = null,
  camPos = "top_center",
  prior = null
) {
  const prObj = prior || defaultPhysicalHyperPrior13();
  const muD = Float64Array.from(prObj.mu_delta);
  const Lprec = new Float64Array(13 * 13);
  for (let r = 0; r < 13; r++) {
    for (let c = 0; c < 13; c++) Lprec[r * 13 + c] = prObj.chol_prec[r][c];
  }
  const nuExt = prObj.nu_ext !== undefined ? prObj.nu_ext : 2.0;
  const nuInt = prObj.nu_int !== undefined ? prObj.nu_int : null;

  const N = pyArr.length;
  const p0 = defaultParams13(screen, camPos);
  if (N === 0) {
    const params = Float64Array.from(p0, (v, k) => v + muD[k]);
    const covPost = new Float64Array(13 * 13);
    for (let r = 0; r < 13; r++) for (let c = 0; c < 13; c++) covPost[r * 13 + c] = prObj.cov_delta[r][c];
    return {
      params13: params,
      covPost,
      sigmaObsMm: 20.0,
      zCalMm: 550.0,
      nTargets: 0,
      phys: params13ToPhys(params, screen),
      pyStarArr: [],
      predMmArr: [],
      medErrMm: 0.0,
    };
  }

  const SIGMA_DATA = 20.0;
  const FD_STEP = X_SCALE_13.map((s) => 1e-4 * s);

  const counts = new Map();
  const gIds = new Array(N);
  for (let i = 0; i < N; i++) {
    const g = groupArr ? groupArr[i] : i;
    gIds[i] = g;
    counts.set(g, (counts.get(g) || 0) + 1);
  }
  const nTargets = counts.size;
  const baseW = new Float64Array(N);
  let wSum = 0;
  for (let i = 0; i < N; i++) {
    const w = (weightArr ? weightArr[i] : 1.0) / counts.get(gIds[i]);
    baseW[i] = w;
    wSum += w;
  }
  const wNorm = nTargets / Math.max(wSum, 1e-12);
  for (let i = 0; i < N; i++) baseW[i] *= wNorm;

  const delta = Float64Array.from(muD);
  const robust = new Float64Array(N).fill(1.0);
  const wPrior = new Float64Array(13).fill(1.0);
  const M = 2 * N + 13;
  const res = new Float64Array(M);
  const resTmp = new Float64Array(M);
  const J = new Float64Array(M * 13);
  const pFull = new Float64Array(13);
  const dTry = new Float64Array(13);

  const computeU = (dVec, outU) => {
    for (let r = 0; r < 13; r++) {
      let s = 0.0;
      const off = r * 13;
      for (let c = 0; c < 13; c++) s += Lprec[off + c] * (dVec[c] - muD[c]);
      outU[r] = s;
    }
  };
  const uTmp = new Float64Array(13);

  const evalResid = (dVec, out) => {
    for (let k = 0; k < 13; k++) pFull[k] = p0[k] + dVec[k];
    let cost = 0.0;
    for (let i = 0; i < N; i++) {
      const pred = geoPredict13One(pFull, screen, pyArr[i], RNArr[i], cenArr[i]);
      const sw = Math.sqrt(baseW[i] * robust[i]) / SIGMA_DATA;
      const ex = (pred[0] - TmmArr[i][0]) * sw;
      const ey = (pred[1] - TmmArr[i][1]) * sw;
      out[2 * i] = ex;
      out[2 * i + 1] = ey;
      cost += ex * ex + ey * ey;
    }
    computeU(dVec, uTmp);
    for (let k = 0; k < 13; k++) {
      const pr = Math.sqrt(wPrior[k]) * uTmp[k];
      out[2 * N + k] = pr;
      cost += pr * pr;
    }
    return cost;
  };

  const nOuter = (nuExt == null && nuInt == null) ? 4 : 5;
  let HFinal = new Float64Array(13 * 13);

  for (let outer = 0; outer < nOuter; outer++) {
    let cost = evalResid(delta, res);
    let lam = 1e-2;
    for (let it = 0; it < 28; it++) {
      for (let j = 0; j < 13; j++) {
        dTry.set(delta);
        dTry[j] += FD_STEP[j];
        evalResid(dTry, resTmp);
        const inv = 1.0 / FD_STEP[j];
        for (let i = 0; i < M; i++) J[i * 13 + j] = (resTmp[i] - res[i]) * inv;
      }
      const H = new Float64Array(13 * 13);
      const g = new Float64Array(13);
      for (let a = 0; a < 13; a++) {
        let ga = 0;
        for (let i = 0; i < M; i++) ga += J[i * 13 + a] * res[i];
        g[a] = -ga;
        for (let b = a; b < 13; b++) {
          let hab = 0;
          for (let i = 0; i < M; i++) hab += J[i * 13 + a] * J[i * 13 + b];
          H[a * 13 + b] = hab;
          H[b * 13 + a] = hab;
        }
      }
      HFinal = H;
      let accepted = false;
      for (let tr = 0; tr < 7; tr++) {
        const Hd = Float64Array.from(H);
        for (let a = 0; a < 13; a++) Hd[a * 13 + a] += lam * (Hd[a * 13 + a] + 1e-4);
        const step = solveLinearSystem(Hd, g, 13);
        if (!step) { lam *= 10.0; continue; }
        for (let k = 0; k < 13; k++) dTry[k] = delta[k] + step[k];
        const cNew = evalResid(dTry, resTmp);
        if (Number.isFinite(cNew) && cNew < cost) {
          delta.set(dTry);
          res.set(resTmp);
          const diff = cost - cNew;
          cost = cNew;
          lam = Math.max(lam * 0.3, 1e-8);
          accepted = true;
          if (diff < 1e-8 * Math.max(cost, 1.0)) break;
          break;
        }
        lam *= 5.0;
      }
      if (!accepted) break;
    }

    // Recompute final Jacobian at converged delta on last outer iter for exact Laplace Hessian
    if (outer === nOuter - 1) {
      evalResid(delta, res);
      for (let j = 0; j < 13; j++) {
        dTry.set(delta);
        dTry[j] += FD_STEP[j];
        evalResid(dTry, resTmp);
        const inv = 1.0 / FD_STEP[j];
        for (let i = 0; i < M; i++) J[i * 13 + j] = (resTmp[i] - res[i]) * inv;
      }
      HFinal = new Float64Array(13 * 13);
      for (let a = 0; a < 13; a++) {
        for (let b = a; b < 13; b++) {
          let hab = 0;
          for (let i = 0; i < M; i++) hab += J[i * 13 + a] * J[i * 13 + b];
          HFinal[a * 13 + b] = hab;
          HFinal[b * 13 + a] = hab;
        }
      }
    }

    // Update Cauchy data weights + Student-t prior IRLS weights
    for (let k = 0; k < 13; k++) pFull[k] = p0[k] + delta[k];
    const errs = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const pred = geoPredict13One(pFull, screen, pyArr[i], RNArr[i], cenArr[i]);
      errs[i] = Math.hypot(pred[0] - TmmArr[i][0], pred[1] - TmmArr[i][1]);
    }
    const c = Math.max(30.0, 2.0 * medianOf(errs));
    for (let i = 0; i < N; i++) {
      const q = errs[i] / c;
      robust[i] = 1.0 / Math.sqrt(1.0 + q * q);
    }
    computeU(delta, uTmp);
    wPrior.fill(1.0);
    if (nuExt != null) {
      for (let k = 0; k < 6; k++) wPrior[k] = (nuExt + 1.0) / (nuExt + uTmp[k] * uTmp[k]);
    }
    if (nuInt != null) {
      for (let k = 6; k < 13; k++) wPrior[k] = (nuInt + 1.0) / (nuInt + uTmp[k] * uTmp[k]);
    }
  }

  const params = Float64Array.from(p0, (v, k) => v + delta[k]);
  for (let a = 0; a < 13; a++) HFinal[a * 13 + a] += 1e-10;
  let covPost = invertMatrixN(HFinal, 13);
  if (!covPost) {
    covPost = new Float64Array(13 * 13);
    for (let r = 0; r < 13; r++) for (let c = 0; c < 13; c++) covPost[r * 13 + c] = prObj.cov_delta[r][c];
  }

  // Empirical Bayes sigmaObsMm using effective DoF
  const phys = params13ToPhys(params, screen);
  const pyStarArr = new Array(N);
  const predMmArr = new Array(N);
  const finalErrs = new Float64Array(N);
  const zVals = new Float64Array(N);
  let errSqSum = 0.0;
  for (let i = 0; i < N; i++) {
    pyStarArr[i] = targetMmToPyStar(TmmArr[i], RNArr[i], cenArr[i], phys);
    predMmArr[i] = geoPredict13One(params, screen, pyArr[i], RNArr[i], cenArr[i]);
    const dx = TmmArr[i][0] - predMmArr[i][0];
    const dy = TmmArr[i][1] - predMmArr[i][1];
    finalErrs[i] = Math.hypot(dx, dy);
    errSqSum += baseW[i] * robust[i] * (dx * dx + dy * dy);
    zVals[i] = cenArr[i][2];
  }
  // tr(covPost @ effPrec) where effPrec = Lprec^T @ diag(wPrior) @ Lprec
  let trCP = 0.0;
  for (let a = 0; a < 13; a++) {
    for (let b = 0; b < 13; b++) {
      let epAB = 0.0;
      for (let k = 0; k < 13; k++) epAB += Lprec[k * 13 + a] * wPrior[k] * Lprec[k * 13 + b];
      trCP += covPost[a * 13 + b] * epAB;
    }
  }
  const pEff = Math.max(0.0, Math.min(13.0, 13.0 - trCP));
  const nuObs = 4.0;
  const sig0Sq = 22.0 * 22.0;
  const dofData = Math.max(0.5, nTargets - 0.5 * pEff);
  const sigmaObsMm = Math.sqrt((nuObs * sig0Sq + 0.5 * errSqSum) / (nuObs + dofData));
  const zCalMm = medianOf(zVals);

  return {
    params13: params,
    covPost,
    sigmaObsMm,
    zCalMm,
    nTargets,
    phys,
    pyStarArr,
    predMmArr,
    medErrMm: medianOf(finalErrs),
  };
}

export function predictWithCov13Browser(fit, screen, pyArr, RNArr, cenArr, uncDegArr = null) {
  const N = pyArr.length;
  const params = fit.params13;
  const cov = fit.covPost;
  const predMmArr = new Array(N);
  const vLapArr = new Array(N);
  const vFullArr = new Array(N);
  const r90CmArr = new Float64Array(N);
  const epsVec = X_SCALE_13.map((s) => 1e-4 * s);
  const pPlus = new Float64Array(13);
  const pMinus = new Float64Array(13);
  const J = new Float64Array(2 * 13);
  const zCalSafe = Math.max(fit.zCalMm || 550.0, 250.0);

  for (let i = 0; i < N; i++) {
    const py = pyArr[i], RN = RNArr[i], cen = cenArr[i];
    const pred = geoPredict13One(params, screen, py, RN, cen);
    predMmArr[i] = pred;
    for (let j = 0; j < 13; j++) {
      pPlus.set(params); pPlus[j] += epsVec[j];
      pMinus.set(params); pMinus[j] -= epsVec[j];
      const gp = geoPredict13One(pPlus, screen, py, RN, cen);
      const gm = geoPredict13One(pMinus, screen, py, RN, cen);
      const inv2e = 0.5 / epsVec[j];
      J[j] = (gp[0] - gm[0]) * inv2e;
      J[13 + j] = (gp[1] - gm[1]) * inv2e;
    }
    let v00 = 0, v01 = 0, v11 = 0;
    for (let a = 0; a < 13; a++) {
      const ja0 = J[a], ja1 = J[13 + a];
      let c0 = 0, c1 = 0;
      const off = a * 13;
      for (let b = 0; b < 13; b++) {
        const cab = cov[off + b];
        c0 += cab * J[b];
        c1 += cab * J[13 + b];
      }
      v00 += ja0 * c0;
      v01 += ja0 * c1;
      v11 += ja1 * c1;
    }
    const zMm = Math.max(cen[2], 200.0);
    const zScale = zMm / zCalSafe;
    const varRes = (fit.sigmaObsMm * zScale) ** 2;
    const lap00 = v00 + varRes, lap11 = v11 + varRes;
    vLapArr[i] = [lap00, v01, v01, lap11];
    let varCc = 0.0;
    if (uncDegArr != null && Number.isFinite(uncDegArr[i])) {
      const t = zMm * Math.tan((0.65 * uncDegArr[i] * Math.PI) / 180.0);
      varCc = 0.5 * t * t;
    }
    const full00 = lap00 + varCc, full11 = lap11 + varCc;
    vFullArr[i] = [full00, v01, v01, full11];
    r90CmArr[i] = Math.sqrt(Math.max(CHI2_2_90 * 0.5 * (full00 + full11), 1e-6)) / 10.0;
  }
  return { predMmArr, vLapArr, vFullArr, r90CmArr };
}
