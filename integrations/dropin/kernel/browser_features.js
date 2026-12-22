/**
 * Understudy All-In-Browser Geometry, Feature Extraction & Cubic13 Calibration (`browser_features.js`).
 *
 * Pure zero-dependency ES module matching Python `gaze/geometry.py`, `exp67` / `exp67b`, and
 * `gaze/understudy_system.py` (`fit_geometry_13`, `_target_mm_to_rn_py_locked_torch`, `_invert_cubic_py`):
 *   1. Exact 6-pt PnP (`FACE_MODEL_6`) via weak-perspective init + damped Levenberg-Marquardt -> `(rvec, tvec, R_h, cen, RN)`.
 *   2. Exact 3D virtual-camera `RN` head-frontalized `36x144` CLAHE binocular eye strip warper.
 *   3. Exact 56-D rigid-skull + 3D Z lever-arm + iris-in-canthus vector (`geom56`) & 7-D `cues7`.
 *   4. Exact `Cubic13` odd-cubic eyeball optics IRLS Gauss-Newton/LM fitter (`fitCubic13Browser`) -> `phys` & `py_star`.
 *
 * Runs 100% inside the participant's browser tab — ZERO video, images, or landmarks ever leave the device.
 */

import { rodrigues, geoPredict13One } from "./hindsight_tracker.js";

export const EYE_H = 36;
export const EYE_W = 144;

// Exact 6-point canonical face model (mm) from gaze/geometry.py
export const FACE_MODEL_6 = [
  [-46.50949859619140625, -38.32709503173828125, 36.41600418090820312],
  [-17.76072120666503906, -32.58519744873046875, 29.07615661621093750],
  [ 18.04391098022460938, -30.95682334899902344, 29.06296730041503906],
  [ 44.73758697509765625, -34.10787200927734375, 36.73243713378906250],
  [-10.61166477203369141,  12.95834922790527344, 21.62276458740234375],
  [ 11.28962993621826172,  13.86424446105957031, 21.83790016174316406],
];
export const MEDIAPIPE_6 = [33, 133, 362, 263, 98, 327];

const GEOM_IDXS = [
  33, 133, 159, 145, 468, 362, 263, 386, 374, 473,
  1, 4, 6, 168, 10, 152, 98, 327, 127, 356, 234, 454, 151,
];
const BOX_IDXS = [226, 446, 27, 257, 23, 253, 33, 263];

export function defaultWebcamCamera(width, height, k1 = 0.0, f = null) {
  const w = Number(width) || 1280;
  const h = Number(height) || 720;
  return {
    width: w,
    height: h,
    f: f != null ? Number(f) : 0.88 * Math.max(w, h),
    cx: w * 0.5,
    cy: h * 0.5,
    k1: Number(k1) || 0.0,
  };
}

// Convert MediaPipe normalized landmarks [{x, y, z}, ...] -> flat Float64Array(478*3) in isotropic pixel units (x*W, y*H, z*W)
export function mpLandmarksToPx3d(lm, imgW, imgH) {
  const out = new Float64Array(478 * 3);
  const n = Math.min(478, lm.length);
  for (let i = 0; i < n; i++) {
    const p = lm[i];
    out[i * 3 + 0] = p.x * imgW;
    out[i * 3 + 1] = p.y * imgH;
    out[i * 3 + 2] = (p.z || 0) * imgW;
  }
  return out;
}

// Exact match to gaze/geometry.py Camera.undistort_points (division model: u_ideal = u_dist / (1 + k1*r2))
export function undistortPointPx(ux, uy, cam) {
  const xd = (ux - cam.cx) / cam.f;
  const yd = (uy - cam.cy) / cam.f;
  if (Math.abs(cam.k1) < 1e-8) return [ux, uy];
  const r2 = xd * xd + yd * yd;
  const inv = 1.0 / (1.0 + cam.k1 * r2);
  return [xd * inv * cam.f + cam.cx, yd * inv * cam.f + cam.cy];
}

// Exact match to exp67._undistort_rays_np (3 fixed-point iterations -> unit viewing ray)
export function undistortRayCam(ux, uy, cam) {
  const xd = (ux - cam.cx) / cam.f;
  const yd = (uy - cam.cy) / cam.f;
  let xu = xd, yu = yd;
  if (Math.abs(cam.k1) >= 1e-5) {
    for (let it = 0; it < 3; it++) {
      const df = 1.0 + cam.k1 * (xu * xu + yu * yu);
      xu = xd / df;
      yu = yd / df;
    }
  }
  const nrm = Math.hypot(xu, yu, 1.0);
  return [xu / nrm, yu / nrm, 1.0 / nrm];
}

// Dense Gaussian elimination with partial pivoting for small N x N linear system A x = b
function solveLinearSystem(A, b, n) {
  const M = new Float64Array(n * (n + 1));
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) M[r * (n + 1) + c] = A[r * n + c];
    M[r * (n + 1) + n] = b[r];
  }
  for (let col = 0; col < n; col++) {
    let piv = col, best = Math.abs(M[col * (n + 1) + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r * (n + 1) + col]);
      if (v > best) { best = v; piv = r; }
    }
    if (best < 1e-14) return null;
    if (piv !== col) {
      for (let c = col; c <= n; c++) {
        const tmp = M[col * (n + 1) + c];
        M[col * (n + 1) + c] = M[piv * (n + 1) + c];
        M[piv * (n + 1) + c] = tmp;
      }
    }
    const diag = M[col * (n + 1) + col];
    for (let r = col + 1; r < n; r++) {
      const fac = M[r * (n + 1) + col] / diag;
      if (fac === 0) continue;
      for (let c = col; c <= n; c++) M[r * (n + 1) + c] -= fac * M[col * (n + 1) + c];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r * (n + 1) + n];
    for (let c = r + 1; c < n; c++) s -= M[r * (n + 1) + c] * x[c];
    x[r] = s / M[r * (n + 1) + r];
  }
  return x;
}

// Rotation matrix -> Rodrigues vector
function rotMatToRodrigues(R) {
  const tr = R[0] + R[4] + R[8];
  const cosT = Math.max(-1.0, Math.min(1.0, 0.5 * (tr - 1.0)));
  const th = Math.acos(cosT);
  if (th < 1e-7) {
    return [0.5 * (R[7] - R[5]), 0.5 * (R[2] - R[6]), 0.5 * (R[3] - R[1])];
  }
  const s = 2.0 * Math.sin(th);
  if (Math.abs(s) > 1e-6) {
    const k = th / s;
    return [k * (R[7] - R[5]), k * (R[2] - R[6]), k * (R[3] - R[1])];
  }
  // Near pi fallback
  const ax = Math.sqrt(Math.max(0, 0.5 * (R[0] + 1)));
  const ay = Math.sqrt(Math.max(0, 0.5 * (R[4] + 1))) * (R[1] >= 0 ? 1 : -1);
  const az = Math.sqrt(Math.max(0, 0.5 * (R[8] + 1))) * (R[2] >= 0 ? 1 : -1);
  const n = Math.max(Math.hypot(ax, ay, az), 1e-12);
  return [(th * ax) / n, (th * ay) / n, (th * az) / n];
}

// Weak-perspective initial guess for 6-pt PnP (converges reliably across +-60 deg yaw/pitch/roll!)
function weakPerspectiveInit6(ptsUndist, cam) {
  const dx = ptsUndist[3][0] - ptsUndist[0][0];
  const dy = ptsUndist[3][1] - ptsUndist[0][1];
  const spanPx = Math.max(Math.hypot(dx, dy), 20.0);
  const modelSpan = Math.hypot(
    FACE_MODEL_6[3][0] - FACE_MODEL_6[0][0],
    FACE_MODEL_6[3][1] - FACE_MODEL_6[0][1]
  );
  const tz = Math.max(200.0, Math.min(1600.0, (cam.f * modelSpan) / spanPx));

  // Roll from outer eye line
  const roll = Math.atan2(dy, dx);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  // Weak-perspective R0 = Rz(roll)
  const R0 = [cr, -sr, 0, sr, cr, 0, 0, 0, 1];
  const rv = rotMatToRodrigues(R0);

  // Centroid alignment
  let mx = 0, my = 0, mz = 0, px = 0, py = 0;
  for (let i = 0; i < 6; i++) {
    mx += FACE_MODEL_6[i][0]; my += FACE_MODEL_6[i][1]; mz += FACE_MODEL_6[i][2];
    px += ptsUndist[i][0]; py += ptsUndist[i][1];
  }
  mx /= 6; my /= 6; mz /= 6; px /= 6; py /= 6;
  const rx0 = R0[0] * mx + R0[1] * my + R0[2] * mz;
  const ry0 = R0[3] * mx + R0[4] * my + R0[5] * mz;
  const rz0 = R0[6] * mx + R0[7] * my + R0[8] * mz;
  const tz0 = tz - rz0;
  const tx0 = ((px - cam.cx) / cam.f) * tz - rx0;
  const ty0 = ((py - cam.cy) / cam.f) * tz - ry0;
  return [rv[0], rv[1], rv[2], tx0, ty0, tz0];
}

// Exact 6-pt PnP via damped Levenberg-Marquardt matching cv2.solvePnP(FACE_MODEL_6, pts_undist, K, 0)
export function solveHeadPose6(lm3dPx, cam, prevGuess = null) {
  const pts = new Array(6);
  for (let k = 0; k < 6; k++) {
    const idx = MEDIAPIPE_6[k];
    pts[k] = undistortPointPx(lm3dPx[idx * 3], lm3dPx[idx * 3 + 1], cam);
  }

  const runLM = (pInit) => {
    const p = Float64Array.from(pInit);
    const r = new Float64Array(12);
    const J = new Float64Array(12 * 6);
    const eps = [1e-6, 1e-6, 1e-6, 1e-3, 1e-3, 1e-3];

    const evalRes = (pv, out) => {
      const R = rodrigues(pv);
      let cost = 0.0;
      for (let i = 0; i < 6; i++) {
        const X = FACE_MODEL_6[i];
        const xc = R[0] * X[0] + R[1] * X[1] + R[2] * X[2] + pv[3];
        const yc = R[3] * X[0] + R[4] * X[1] + R[5] * X[2] + pv[4];
        const zc = Math.max(R[6] * X[0] + R[7] * X[1] + R[8] * X[2] + pv[5], 20.0);
        const u = (cam.f * xc) / zc + cam.cx;
        const v = (cam.f * yc) / zc + cam.cy;
        const du = u - pts[i][0];
        const dv = v - pts[i][1];
        out[i * 2] = du;
        out[i * 2 + 1] = dv;
        cost += du * du + dv * dv;
      }
      return cost;
    };

    let cost = evalRes(p, r);
    let lam = 1e-3;
    const rTmp = new Float64Array(12);
    const pTmp = new Float64Array(6);

    for (let it = 0; it < 20; it++) {
      // Finite-difference Jacobian (fast: 6 x 6 = 36 trig-cached ops)
      for (let j = 0; j < 6; j++) {
        pTmp.set(p);
        pTmp[j] += eps[j];
        evalRes(pTmp, rTmp);
        const inv = 1.0 / eps[j];
        for (let i = 0; i < 12; i++) J[i * 6 + j] = (rTmp[i] - r[i]) * inv;
      }
      const H = new Float64Array(36);
      const g = new Float64Array(6);
      for (let a = 0; a < 6; a++) {
        let ga = 0;
        for (let i = 0; i < 12; i++) ga += J[i * 6 + a] * r[i];
        g[a] = -ga;
        for (let b = a; b < 6; b++) {
          let hab = 0;
          for (let i = 0; i < 12; i++) hab += J[i * 6 + a] * J[i * 6 + b];
          H[a * 6 + b] = hab;
          H[b * 6 + a] = hab;
        }
      }
      let accepted = false;
      for (let tr = 0; tr < 6; tr++) {
        const Hd = Float64Array.from(H);
        for (let a = 0; a < 6; a++) Hd[a * 6 + a] += lam * (Hd[a * 6 + a] + 1e-4);
        const step = solveLinearSystem(Hd, g, 6);
        if (!step) { lam *= 10.0; continue; }
        for (let a = 0; a < 6; a++) pTmp[a] = p[a] + step[a];
        if (pTmp[5] < 50.0) { lam *= 10.0; continue; }
        const cNew = evalRes(pTmp, rTmp);
        if (cNew < cost) {
          p.set(pTmp);
          r.set(rTmp);
          const diff = cost - cNew;
          cost = cNew;
          lam = Math.max(lam * 0.3, 1e-9);
          accepted = true;
          if (diff < 1e-10) return { p, cost };
          break;
        }
        lam *= 5.0;
      }
      if (!accepted) break;
    }
    return { p, cost };
  };

  let best = prevGuess ? runLM(prevGuess) : null;
  if (!best || best.cost > 25.0 || best.p[5] < 80.0) {
    const wp = runLM(weakPerspectiveInit6(pts, cam));
    if (!best || wp.cost < best.cost) best = wp;
  }

  const p = best.p;
  const rvec = [p[0], p[1], p[2]];
  const tvec = [p[3], p[4], p[5]];
  const R_h = rodrigues(rvec);

  // Face center: exact match to gaze/geometry.py face_center(rvec, tvec)
  let ex = 0, ey = 0, ez = 0, nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < 6; i++) {
    const X = FACE_MODEL_6[i];
    const fx = R_h[0] * X[0] + R_h[1] * X[1] + R_h[2] * X[2] + tvec[0];
    const fy = R_h[3] * X[0] + R_h[4] * X[1] + R_h[5] * X[2] + tvec[1];
    const fz = R_h[6] * X[0] + R_h[7] * X[1] + R_h[8] * X[2] + tvec[2];
    if (i < 4) { ex += fx; ey += fy; ez += fz; }
    else { nx += fx; ny += fy; nz += fz; }
  }
  const cen = [0.5 * (ex * 0.25 + nx * 0.5), 0.5 * (ey * 0.25 + ny * 0.5), 0.5 * (ez * 0.25 + nz * 0.5)];

  // Normalization rotation RN: exact match to gaze/geometry.py normalization_rotation(cen, R_h)
  const cn = Math.max(Math.hypot(cen[0], cen[1], cen[2]), 1e-12);
  const fwd = [cen[0] / cn, cen[1] / cn, cen[2] / cn];
  const hx = [R_h[0], R_h[3], R_h[6]]; // first column of R_h
  let dx = fwd[1] * hx[2] - fwd[2] * hx[1];
  let dy = fwd[2] * hx[0] - fwd[0] * hx[2];
  let dz = fwd[0] * hx[1] - fwd[1] * hx[0];
  const dn = Math.max(Math.hypot(dx, dy, dz), 1e-12);
  dx /= dn; dy /= dn; dz /= dn;
  let rx = dy * fwd[2] - dz * fwd[1];
  let ry = dz * fwd[0] - dx * fwd[2];
  let rz = dx * fwd[1] - dy * fwd[0];
  const rn = Math.max(Math.hypot(rx, ry, rz), 1e-12);
  rx /= rn; ry /= rn; rz /= rn;
  const RN = [rx, ry, rz, dx, dy, dz, fwd[0], fwd[1], fwd[2]];

  const rad2deg = 180.0 / Math.PI;
  const yawDeg = Math.atan2(R_h[2], R_h[8]) * rad2deg;
  const pitchDeg = Math.asin(Math.max(-1, Math.min(1, -R_h[5]))) * rad2deg;
  const rollDeg = Math.atan2(R_h[3], R_h[4]) * rad2deg;

  return { rvec, tvec, R_h, cen, RN, yawDeg, pitchDeg, rollDeg, reprojRms: Math.sqrt(best.cost / 6.0) };
}

// Exact match to exp67b Eye Aspect Ratio (EAR) blink detector
export function computeEar(lm3dPx) {
  const dist2 = (a, b) => Math.hypot(lm3dPx[a * 3] - lm3dPx[b * 3], lm3dPx[a * 3 + 1] - lm3dPx[b * 3 + 1]);
  const earR = (0.5 * (dist2(159, 145) + dist2(158, 153))) / (dist2(33, 133) + 1e-6);
  const earL = (0.5 * (dist2(386, 374) + dist2(385, 380))) / (dist2(362, 263) + 1e-6);
  return Math.min(earR, earL);
}

// OpenCV-compatible 8x8-tile CLAHE (clipLimit=2.0) on a grayscale Uint8Array(H * W)
export function applyClaheU8(src, H, W, clipLimit = 2.0, tilesX = 8, tilesY = 8) {
  // Pad to exact multiple of tilesX, tilesY using border replication (matching cv2.CLAHE)
  const padW = Math.ceil(W / tilesX) * tilesX;
  const padH = Math.ceil(H / tilesY) * tilesY;
  const tw = padW / tilesX;
  const th = padH / tilesY;
  const tilePixels = tw * th;
  const clipCount = Math.max(1, Math.round((clipLimit * tilePixels) / 256.0));
  const luts = new Array(tilesY * tilesX);

  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const hist = new Int32Array(256);
      const y0 = ty * th, x0 = tx * tw;
      for (let dy = 0; dy < th; dy++) {
        const sy = Math.min(H - 1, y0 + dy);
        const rowOff = sy * W;
        for (let dx = 0; dx < tw; dx++) {
          const sx = Math.min(W - 1, x0 + dx);
          hist[src[rowOff + sx]]++;
        }
      }
      // Clip & redistribute excess uniformly
      let excess = 0;
      for (let i = 0; i < 256; i++) {
        if (hist[i] > clipCount) {
          excess += hist[i] - clipCount;
          hist[i] = clipCount;
        }
      }
      const addEach = Math.floor(excess / 256);
      const rem = excess - addEach * 256;
      for (let i = 0; i < 256; i++) hist[i] += addEach;
      if (rem > 0) {
        const step = Math.max(1, Math.floor(256 / rem));
        let left = rem;
        for (let i = 0; i < 256 && left > 0; i += step) { hist[i]++; left--; }
      }
      const lut = new Uint8Array(256);
      let cdf = 0;
      const scale = 255.0 / tilePixels;
      for (let i = 0; i < 256; i++) {
        cdf += hist[i];
        lut[i] = Math.min(255, Math.max(0, Math.round(cdf * scale)));
      }
      luts[ty * tilesX + tx] = lut;
    }
  }

  const out = new Uint8Array(H * W);
  for (let y = 0; y < H; y++) {
    const fy = (y + 0.5) / th - 0.5;
    const ty0 = Math.max(0, Math.min(tilesY - 1, Math.floor(fy)));
    const ty1 = Math.min(tilesY - 1, ty0 + 1);
    const wy = ty0 === ty1 ? 0.0 : Math.max(0.0, Math.min(1.0, fy - ty0));
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / tw - 0.5;
      const tx0 = Math.max(0, Math.min(tilesX - 1, Math.floor(fx)));
      const tx1 = Math.min(tilesX - 1, tx0 + 1);
      const wx = tx0 === tx1 ? 0.0 : Math.max(0.0, Math.min(1.0, fx - tx0));
      const v = src[rowOff + x];
      const v00 = luts[ty0 * tilesX + tx0][v];
      const v10 = luts[ty0 * tilesX + tx1][v];
      const v01 = luts[ty1 * tilesX + tx0][v];
      const v11 = luts[ty1 * tilesX + tx1][v];
      const top = v00 + wx * (v10 - v00);
      const bot = v01 + wx * (v11 - v01);
      out[rowOff + x] = Math.min(255, Math.max(0, Math.round(top + wy * (bot - top))));
    }
  }
  return out;
}

// Exact match to exp67.extract_rn_frontal_strips_and_embeddings (warps RGBA ImageData -> 36x144 CLAHE Uint8Array)
export function warpFrontalEyeStrip36x144(rgba, imgW, imgH, lm3dPx, RN, cam, roi = null) {
  const bt = new Array(BOX_IDXS.length);
  for (let k = 0; k < BOX_IDXS.length; k++) {
    const idx = BOX_IDXS[k];
    const r = undistortRayCam(lm3dPx[idx * 3], lm3dPx[idx * 3 + 1], cam);
    const rx = RN[0] * r[0] + RN[1] * r[1] + RN[2] * r[2];
    const ry = RN[3] * r[0] + RN[4] * r[1] + RN[5] * r[2];
    const rz = Math.max(RN[6] * r[0] + RN[7] * r[1] + RN[8] * r[2], 0.1);
    bt[k] = [rx / rz, ry / rz];
  }

  const xL = bt[0][0], xR = bt[1][0];
  const yT = Math.min(bt[2][1], bt[3][1]);
  const yB = Math.max(bt[4][1], bt[5][1]);
  const spanX = Math.max(xR - xL, 0.05);
  const spanY = Math.max(yB - yT, 0.20 * spanX);
  const padX = 0.065 * spanX;
  const padY = 0.14 * spanY;
  const x0 = xL - padX, x1 = xR + padX;
  const yMid = 0.5 * (yT + yB);
  const y0 = yMid - 0.5 * spanY - padY;
  const y1 = yMid + 0.5 * spanY + padY;

  const raw = new Uint8Array(EYE_H * EYE_W);
  const f = cam.f, cx = cam.cx, cy = cam.cy, k1 = cam.k1;
  const useDist = Math.abs(k1) >= 1e-5;
  const rx0 = roi ? roi.x : 0;
  const ry0 = roi ? roi.y : 0;
  const rw = roi ? roi.w : imgW;
  const rh = roi ? roi.h : imgH;

  const grayAt = (ix, iy) => {
    const lx = ix - rx0;
    const ly = iy - ry0;
    const cx0 = lx < 0 ? 0 : lx >= rw ? rw - 1 : lx;
    const cy0 = ly < 0 ? 0 : ly >= rh ? rh - 1 : ly;
    const off = (cy0 * rw + cx0) * 4;
    return 0.299 * rgba[off] + 0.587 * rgba[off + 1] + 0.114 * rgba[off + 2];
  };

  for (let v = 0; v < EYE_H; v++) {
    const ty = y0 + ((v + 0.5) / EYE_H) * (y1 - y0);
    const rowOff = v * EYE_W;
    for (let u = 0; u < EYE_W; u++) {
      const tx = x0 + ((u + 0.5) / EYE_W) * (x1 - x0);
      const rnN = Math.hypot(tx, ty, 1.0);
      const r0 = tx / rnN, r1 = ty / rnN, r2 = 1.0 / rnN;
      // ray_cam = RN^T @ ray_rn
      const rc0 = RN[0] * r0 + RN[3] * r1 + RN[6] * r2;
      const rc1 = RN[1] * r0 + RN[4] * r1 + RN[7] * r2;
      const rc2 = Math.max(RN[2] * r0 + RN[5] * r1 + RN[8] * r2, 0.05);
      const xn = rc0 / rc2, yn = rc1 / rc2;
      let fac = 1.0;
      if (useDist) {
        const r2d = Math.max(xn * xn + yn * yn, 1e-12);
        fac = 2.0 / (1.0 + Math.sqrt(Math.max(1.0 - 4.0 * k1 * r2d, 1e-6)));
      }
      const upx = cx + f * xn * fac;
      const vpx = cy + f * yn * fac;
      const xFloor = Math.floor(upx);
      const yFloor = Math.floor(vpx);
      const fx = upx - xFloor;
      const fy = vpx - yFloor;
      const g00 = grayAt(xFloor, yFloor);
      const g10 = grayAt(xFloor + 1, yFloor);
      const g01 = grayAt(xFloor, yFloor + 1);
      const g11 = grayAt(xFloor + 1, yFloor + 1);
      const val = (g00 + fx * (g10 - g00)) * (1.0 - fy) + (g01 + fx * (g11 - g01)) * fy;
      raw[rowOff + u] = Math.min(255, Math.max(0, Math.round(val)));
    }
  }
  return applyClaheU8(raw, EYE_H, EYE_W, 2.0, 8, 8);
}

// Exact match to exp67b.compute_full_skull3d_iris_geom (first 56 dims of geom + all 7 dims of cues!)
export function computeSkull3dGeom56AndCues7(lm3dPx, RN, cam) {
  const nPts = GEOM_IDXS.length; // 23
  const tanX = new Float64Array(nPts);
  const tanY = new Float64Array(nPts);
  const ptsX = new Float64Array(nPts);
  const ptsY = new Float64Array(nPts);
  const ptsZ = new Float64Array(nPts);

  for (let k = 0; k < nPts; k++) {
    const idx = GEOM_IDXS[k];
    const px = lm3dPx[idx * 3 + 0];
    const py = lm3dPx[idx * 3 + 1];
    const pz = lm3dPx[idx * 3 + 2];
    ptsX[k] = px; ptsY[k] = py; ptsZ[k] = pz;
    const r = undistortRayCam(px, py, cam);
    const rx = RN[0] * r[0] + RN[1] * r[1] + RN[2] * r[2];
    const ry = RN[3] * r[0] + RN[4] * r[1] + RN[5] * r[2];
    const rz = Math.max(RN[6] * r[0] + RN[7] * r[1] + RN[8] * r[2], 0.1);
    tanX[k] = rx / rz;
    tanY[k] = ry / rz;
  }

  const ipdPx = Math.max(
    10.0,
    Math.hypot(
      0.5 * (ptsX[5] + ptsX[6]) - 0.5 * (ptsX[0] + ptsX[1]),
      0.5 * (ptsY[5] + ptsY[6]) - 0.5 * (ptsY[0] + ptsY[1])
    )
  );
  const zn = new Float64Array(nPts);
  for (let k = 0; k < nPts; k++) zn[k] = ptsZ[k] / ipdPx;

  const midRx = 0.5 * (tanX[0] + tanX[1]), midRy = 0.5 * (tanY[0] + tanY[1]);
  const midLx = 0.5 * (tanX[5] + tanX[6]), midLy = 0.5 * (tanY[5] + tanY[6]);
  const eyeCx = 0.5 * (midRx + midLx), eyeCy = 0.5 * (midRy + midLy);
  const ipd = Math.max(0.04, Math.hypot(midLx - midRx, midLy - midRy));
  const wR = Math.max(0.01, Math.hypot(tanX[1] - tanX[0], tanY[1] - tanY[0]));
  const wL = Math.max(0.01, Math.hypot(tanX[6] - tanX[5], tanY[6] - tanY[5]));

  const irRxIpd = (tanX[4] - midRx) / ipd, irRyIpd = (tanY[4] - midRy) / ipd;
  const irLxIpd = (tanX[9] - midLx) / ipd, irLyIpd = (tanY[9] - midLy) / ipd;
  const irRxW = (tanX[4] - midRx) / wR, irRyW = (tanY[4] - midRy) / wR;
  const irLxW = (tanX[9] - midLx) / wL, irLyW = (tanY[9] - midLy) / wL;

  const lidRx = 0.5 * (tanX[2] + tanX[3]), lidRy = 0.5 * (tanY[2] + tanY[3]);
  const lidLx = 0.5 * (tanX[7] + tanX[8]), lidLy = 0.5 * (tanY[7] + tanY[8]);
  const irRxLid = (tanX[4] - lidRx) / ipd, irRyLid = (tanY[4] - lidRy) / ipd;
  const irLxLid = (tanX[9] - lidLx) / ipd, irLyLid = (tanY[9] - lidLy) / ipd;

  const earR = Math.hypot(tanX[2] - tanX[3], tanY[2] - tanY[3]) / ipd;
  const earL = Math.hypot(tanX[7] - tanX[8], tanY[7] - tanY[8]) / ipd;
  const wtR = wR / (wR + wL), wtL = wL / (wR + wL);
  const irAvgX = wtR * irRxIpd + wtL * irLxIpd;
  const irAvgY = wtR * irRyIpd + wtL * irLyIpd;
  const irLidAvgX = wtR * irRxLid + wtL * irLxLid;
  const irLidAvgY = wtR * irRyLid + wtL * irLyLid;

  const fs0 = wR / ipd, fs1 = wL / ipd, fs2 = (wL - wR) / ipd;

  const geom56 = new Float32Array(56);
  let p = 0;
  geom56[p++] = irAvgX; geom56[p++] = irAvgY;
  geom56[p++] = irLidAvgX; geom56[p++] = irLidAvgY;
  geom56[p++] = irRxIpd; geom56[p++] = irRyIpd;
  geom56[p++] = irLxIpd; geom56[p++] = irLyIpd;
  geom56[p++] = irRxW; geom56[p++] = irRyW;
  geom56[p++] = irLxW; geom56[p++] = irLyW;
  geom56[p++] = irRxLid; geom56[p++] = irRyLid;
  geom56[p++] = irLxLid; geom56[p++] = irLyLid;
  geom56[p++] = earR; geom56[p++] = earL;
  geom56[p++] = fs0; geom56[p++] = fs1; geom56[p++] = fs2;

  // 2D RN rigid-skull positions relative to eye_cen (13 landmarks * 2 = 26D -> indices 21..46)
  for (let k = 10; k < 23; k++) {
    geom56[p++] = (tanX[k] - eyeCx) / ipd;
    geom56[p++] = (tanY[k] - eyeCy) / ipd;
  }

  // Ear-to-Nose lever (2D -> 47..48) + Forehead/Chin ratio (1D -> 49)
  const earMidX = 0.5 * (tanX[20] + tanX[21]);
  const earMidY = 0.5 * (tanY[20] + tanY[21]);
  geom56[p++] = (tanX[11] - earMidX) / ipd;
  geom56[p++] = (tanY[11] - earMidY) / ipd;
  geom56[p++] = (tanY[14] - eyeCy) / (tanY[15] - eyeCy + 1e-4);

  // 3D MediaPipe Z lever arms (6D -> 50..55)
  const zEye = 0.5 * (zn[0] + zn[5]);
  geom56[p++] = zn[14] - zn[15];
  geom56[p++] = zn[11] - 0.5 * (zn[20] + zn[21]);
  geom56[p++] = zn[21] - zn[20];
  geom56[p++] = zn[19] - zn[18];
  geom56[p++] = zn[22] - zn[11];
  geom56[p++] = zn[11] - zEye;

  const ang = Math.atan2(RN[1], RN[0]);
  const cues7 = new Float32Array([earR, earL, fs0, fs1, fs2, Math.sin(ang), Math.cos(ang)]);
  return { geom56, cues7 };
}

// Exact match to gaze/understudy_system.py _target_mm_to_rn_py_locked_torch + _invert_cubic_py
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

function percentileOf(arr, pct) {
  if (!arr.length) return 0.0;
  const s = Float64Array.from(arr).sort();
  const pos = (pct / 100.0) * (s.length - 1);
  const lo = Math.floor(pos), hi = Math.min(lo + 1, s.length - 1);
  return s[lo] + (pos - lo) * (s[hi] - s[lo]);
}

// Exact match to gaze/understudy_system.py fit_geometry_13 (IRLS Cauchy + damped LM!)
export function fitCubic13Browser(screen, pyArr, RNArr, cenArr, TmmArr, groupArr = null, weightArr = null, camPos = "top_center") {
  const N = pyArr.length;
  const prior = defaultParams13(screen, camPos);
  if (N === 0) {
    const phys = params13ToPhys(prior, screen);
    return { params13: prior, phys, pyStarArr: [], predMmArr: [], medErrMm: 0.0 };
  }

  const SIGMA_DATA = 20.0;
  const PRIOR_SIGMA = [0.35, 0.35, 0.35, 300.0, 300.0, 300.0, 0.17, 0.17, 0.25, 0.15, 0.15, 0.60, 0.60];
  const FD_STEP = [1e-4, 1e-4, 1e-4, 1e-1, 1e-1, 1e-1, 1e-4, 1e-4, 1e-4, 1e-4, 1e-4, 1e-4, 1e-4];

  // Group-balanced weights (exact match to fit_geometry_13)
  const counts = new Map();
  const gIds = new Array(N);
  for (let i = 0; i < N; i++) {
    const g = groupArr ? groupArr[i] : i;
    gIds[i] = g;
    counts.set(g, (counts.get(g) || 0) + 1);
  }
  const nTargets = counts.size;
  const freeIdx = [];
  for (let k = 0; k < 13; k++) {
    if (nTargets < 15 && k >= 8) continue;
    if (nTargets < 4 && k < 6) continue;
    freeIdx.push(k);
  }
  const P = freeIdx.length;

  const baseW = new Float64Array(N);
  let wSum = 0;
  for (let i = 0; i < N; i++) {
    const w = (weightArr ? weightArr[i] : 1.0) / counts.get(gIds[i]);
    baseW[i] = w;
    wSum += w;
  }
  const wNorm = nTargets / Math.max(wSum, 1e-12);
  for (let i = 0; i < N; i++) baseW[i] *= wNorm;

  const params = Float64Array.from(prior);
  const robust = new Float64Array(N).fill(1.0);
  const M = 2 * N + P;
  const res = new Float64Array(M);
  const resTmp = new Float64Array(M);
  const J = new Float64Array(M * P);

  const evalResid = (pFull, out) => {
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
    for (let j = 0; j < P; j++) {
      const k = freeIdx[j];
      const pr = (pFull[k] - prior[k]) / PRIOR_SIGMA[k];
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
        const k = freeIdx[j];
        pTry.set(params);
        pTry[k] += FD_STEP[k];
        evalResid(pTry, resTmp);
        const inv = 1.0 / FD_STEP[k];
        for (let i = 0; i < M; i++) J[i * P + j] = (resTmp[i] - res[i]) * inv;
      }
      const H = new Float64Array(P * P);
      const g = new Float64Array(P);
      for (let a = 0; a < P; a++) {
        let ga = 0;
        for (let i = 0; i < M; i++) ga += J[i * P + a] * res[i];
        g[a] = -ga;
        for (let b = a; b < P; b++) {
          let hab = 0;
          for (let i = 0; i < M; i++) hab += J[i * P + a] * J[i * P + b];
          H[a * P + b] = hab;
          H[b * P + a] = hab;
        }
      }
      let accepted = false;
      for (let tr = 0; tr < 6; tr++) {
        const Hd = Float64Array.from(H);
        for (let a = 0; a < P; a++) Hd[a * P + a] += lam * (Hd[a * P + a] + 1e-4);
        const step = solveLinearSystem(Hd, g, P);
        if (!step) { lam *= 10.0; continue; }
        pTry.set(params);
        for (let j = 0; j < P; j++) pTry[freeIdx[j]] += step[j];
        const cNew = evalResid(pTry, resTmp);
        if (Number.isFinite(cNew) && cNew < cost) {
          params.set(pTry);
          res.set(resTmp);
          const diff = cost - cNew;
          cost = cNew;
          lam = Math.max(lam * 0.3, 1e-8);
          accepted = true;
          if (diff < 1e-7 * Math.max(cost, 1.0)) break;
          break;
        }
        lam *= 5.0;
      }
      if (!accepted) break;
    }

    // IRLS Cauchy robust weights
    const errs = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const pred = geoPredict13One(params, screen, pyArr[i], RNArr[i], cenArr[i]);
      errs[i] = Math.hypot(pred[0] - TmmArr[i][0], pred[1] - TmmArr[i][1]);
    }
    const c = Math.max(30.0, 2.0 * medianOf(errs));
    for (let i = 0; i < N; i++) {
      const q = errs[i] / c;
      robust[i] = 1.0 / Math.sqrt(1.0 + q * q);
    }
  }

  const phys = params13ToPhys(params, screen);
  const pyStarArr = new Array(N);
  const predMmArr = new Array(N);
  const finalErrs = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    pyStarArr[i] = targetMmToPyStar(TmmArr[i], RNArr[i], cenArr[i], phys);
    predMmArr[i] = geoPredict13One(params, screen, pyArr[i], RNArr[i], cenArr[i]);
    finalErrs[i] = Math.hypot(predMmArr[i][0] - TmmArr[i][0], predMmArr[i][1] - TmmArr[i][1]);
  }
  return { params13: params, phys, pyStarArr, predMmArr, medErrMm: medianOf(finalErrs) };
}

const CHI2_2_90 = 4.605170185988092;
const X_SCALE_13 = [0.1, 0.1, 0.1, 50.0, 50.0, 50.0, 0.05, 0.05, 0.1, 0.05, 0.05, 0.15, 0.15];
export const DEFAULT_BASE_SIGMA_13 = [0.15, 0.12, 0.08, 55.0, 60.0, 60.0, 0.12, 0.12, 0.14, 0.10, 0.10, 0.25, 0.25];
export const DEFAULT_ACT_RATIOS = {
  pops: 0.70, odd_stamp: 0.70, act1: 0.70,
  ff: 0.25, hurdle_hop: 0.25, act2: 0.25,
  st: 0.05, head_pilot_hoops: 0.05, act3: 0.05,
};

// Exact match to gaze/understudy_system.py compute_act_balanced_weights (Exp 101)
export function computeActBalancedWeightsBrowser(groupArr, actArr, confWArr = null, actRatios = DEFAULT_ACT_RATIOS) {
  const N = groupArr.length;
  const wGeo = new Float64Array(N);
  if (N === 0) return wGeo;
  const counts = new Map();
  for (let i = 0; i < N; i++) counts.set(groupArr[i], (counts.get(groupArr[i]) || 0) + 1);
  const rawK = new Float64Array(N);
  const actSums = new Map();
  for (let i = 0; i < N; i++) {
    const cw = confWArr ? confWArr[i] : 1.0;
    const rk = cw / counts.get(groupArr[i]);
    rawK[i] = rk;
    const a = String(actArr[i]);
    actSums.set(a, (actSums.get(a) || 0.0) + rk);
  }
  let anyMatched = false;
  let wSum = 0.0;
  for (let i = 0; i < N; i++) {
    const cw = confWArr ? confWArr[i] : 1.0;
    const a = String(actArr[i]);
    const r = Number(actRatios[a] || 0.0);
    const sA = actSums.get(a) || 0.0;
    if (r > 0.0 && sA > 1e-12) {
      wGeo[i] = (r / sA) * cw;
      anyMatched = true;
    } else {
      wGeo[i] = 0.0;
    }
    wSum += wGeo[i];
  }
  if (!anyMatched || wSum <= 1e-12) {
    wSum = 0.0;
    for (let i = 0; i < N; i++) {
      wGeo[i] = confWArr ? confWArr[i] : 1.0;
      wSum += wGeo[i];
    }
  }
  const meanW = Math.max(wSum / N, 1e-8);
  for (let i = 0; i < N; i++) wGeo[i] /= meanW;
  return wGeo;
}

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

// Exact match to gaze/understudy_system.py fit_geometry_13_hier_bayes (Student-t IRLS MAP + Laplace covariance!)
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

export function evalDotErrorCm(params13, screen, pyArr, RNArr, cenArr, TmmArr, blockArr = null) {
  const N = pyArr.length;
  if (N === 0) return { medianCm: null, p90Cm: null, meanCm: null, relaxedCm: null, shiftedCm: null, n: 0 };
  const errs = new Float64Array(N);
  const relaxed = [];
  const shifted = [];
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const pred = geoPredict13One(params13, screen, pyArr[i], RNArr[i], cenArr[i]);
    const e = Math.hypot(pred[0] - TmmArr[i][0], pred[1] - TmmArr[i][1]) / 10.0;
    errs[i] = e;
    sum += e;
    if (blockArr) {
      if (blockArr[i] === 1) shifted.push(e);
      else relaxed.push(e);
    }
  }
  return {
    medianCm: Number(medianOf(errs).toFixed(2)),
    p90Cm: Number(percentileOf(errs, 90).toFixed(2)),
    meanCm: Number((sum / N).toFixed(2)),
    relaxedCm: relaxed.length ? Number(medianOf(Float64Array.from(relaxed)).toFixed(2)) : null,
    shiftedCm: shifted.length ? Number(medianOf(Float64Array.from(shifted)).toFixed(2)) : null,
    n: N,
  };
}

// ---------------------------------------------------------------------------
// Exact UniGaze face normalization (gaze/geometry.py normalize_face, 224x224)
// ---------------------------------------------------------------------------
export const UNIGAZE_ROI = 224;
const UNIGAZE_FOCAL_NORM = 960.0;
const UNIGAZE_DIST_NORM = 600.0;

function distortNormalizedRay(xn, yn, cam) {
  if (!cam.k1 || Math.abs(cam.k1) < 1e-12) {
    return [xn * cam.f + cam.cx, yn * cam.f + cam.cy];
  }
  const r2 = Math.max(xn * xn + yn * yn, 1e-12);
  const disc = Math.max(1.0 - 4.0 * cam.k1 * r2, 0.0);
  const factor = (1.0 - Math.sqrt(disc)) / (2.0 * cam.k1 * r2);
  return [xn * factor * cam.f + cam.cx, yn * factor * cam.f + cam.cy];
}

function unigazeRayMatrix(cen, RN) {
  // Output pixel (u, v, 1) -> camera ray: M = RN^T @ diag(1, 1, d / 600) @ inv(cam_norm)
  const dist = Math.max(Math.hypot(cen[0], cen[1], cen[2]), 1e-6);
  const invF = 1.0 / UNIGAZE_FOCAL_NORM;
  const half = UNIGAZE_ROI * 0.5;
  const sz = dist / UNIGAZE_DIST_NORM;
  // inv(S) @ inv(cam_norm) maps (u, v, 1) -> ((u - half)/960, (v - half)/960, sz)
  // Multiply by RN^T (columns of RN^T are rows of RN):
  const r00 = RN[0], r01 = RN[1], r02 = RN[2];
  const r10 = RN[3], r11 = RN[4], r12 = RN[5];
  const r20 = RN[6], r21 = RN[7], r22 = RN[8];
  return [
    r00 * invF, r10 * invF, r20 * sz - (r00 + r10) * half * invF,
    r01 * invF, r11 * invF, r21 * sz - (r01 + r11) * half * invF,
    r02 * invF, r12 * invF, r22 * sz - (r02 + r12) * half * invF,
  ];
}

/** Tight camera-pixel bounding box needed to warp a normalized 224x224 UniGaze face crop. */
export function computeNormalizedFace224Roi(vw, vh, cam, cen, RN) {
  const M = unigazeRayMatrix(cen, RN);
  let minX = vw, minY = vh, maxX = 0, maxY = 0;
  const pts = [
    [0, 0], [UNIGAZE_ROI - 1, 0], [0, UNIGAZE_ROI - 1], [UNIGAZE_ROI - 1, UNIGAZE_ROI - 1],
    [UNIGAZE_ROI * 0.5, 0], [UNIGAZE_ROI * 0.5, UNIGAZE_ROI - 1],
    [0, UNIGAZE_ROI * 0.5], [UNIGAZE_ROI - 1, UNIGAZE_ROI * 0.5],
  ];
  for (let i = 0; i < pts.length; i++) {
    const u = pts[i][0], v = pts[i][1];
    const rx = M[0] * u + M[1] * v + M[2];
    const ry = M[3] * u + M[4] * v + M[5];
    const rz = Math.max(M[6] * u + M[7] * v + M[8], 1e-6);
    const [sx, sy] = distortNormalizedRay(rx / rz, ry / rz, cam);
    if (sx < minX) minX = sx;
    if (sx > maxX) maxX = sx;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  }
  const x = Math.max(0, Math.floor(minX - 4));
  const y = Math.max(0, Math.floor(minY - 4));
  const w = Math.min(vw - x, Math.ceil(maxX + 4) - x);
  const h = Math.min(vh - y, Math.ceil(maxY + 4) - y);
  if (w < 16 || h < 16) return null;
  return { x, y, w, h };
}

/**
 * Exact browser port of gaze/geometry.py `normalize_face` returning planar RGB CHW uint8 (3*224*224).
 */
export function warpNormalizedFace224(rgba, roi, cam, cen, RN) {
  const M = unigazeRayMatrix(cen, RN);
  const N = UNIGAZE_ROI;
  const plane = N * N;
  const out = new Uint8Array(3 * plane);
  const ox = roi.x, oy = roi.y, rw = roi.w, rh = roi.h;
  const maxX = rw - 1, maxY = rh - 1;
  for (let v = 0; v < N; v++) {
    const m0v = M[1] * v + M[2];
    const m1v = M[4] * v + M[5];
    const m2v = M[7] * v + M[8];
    const rowOff = v * N;
    for (let u = 0; u < N; u++) {
      const rx = M[0] * u + m0v;
      const ry = M[3] * u + m1v;
      const rz = Math.max(M[6] * u + m2v, 1e-6);
      const [sxAbs, syAbs] = distortNormalizedRay(rx / rz, ry / rz, cam);
      const sx = sxAbs - ox;
      const sy = syAbs - oy;
      if (sx < 0 || sy < 0 || sx > maxX || sy > maxY) continue;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const x1 = x0 < maxX ? x0 + 1 : x0;
      const y1 = y0 < maxY ? y0 + 1 : y0;
      const fx = sx - x0, fy = sy - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const i00 = (y0 * rw + x0) * 4;
      const i10 = (y0 * rw + x1) * 4;
      const i01 = (y1 * rw + x0) * 4;
      const i11 = (y1 * rw + x1) * 4;
      const idx = rowOff + u;
      out[idx] = Math.round(rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11);
      out[plane + idx] = Math.round(rgba[i00 + 1] * w00 + rgba[i10 + 1] * w10 + rgba[i01 + 1] * w01 + rgba[i11 + 1] * w11);
      out[2 * plane + idx] = Math.round(rgba[i00 + 2] * w00 + rgba[i10 + 2] * w10 + rgba[i01 + 2] * w01 + rgba[i11 + 2] * w11);
    }
  }
  return out;
}

/** Post-saccade Act 1 Odd Stamp fixation window (ms) shared across FL and calibration sinks. */
export const POP_FIXATION_WINDOW_MS = 420;

/** Returns true when a calibration frame falls within [popEv.key_t - windowMs, popEv.key_t]. */
export function isPopFrameInFixationWindow(frameUnix, popEv, windowMs = POP_FIXATION_WINDOW_MS) {
  if (!popEv || !popEv.ok || !Number.isFinite(popEv.key_t) || !Number.isFinite(frameUnix) || !Number.isFinite(windowMs) || windowMs < 0) {
    return false;
  }
  return frameUnix >= popEv.key_t - windowMs && frameUnix <= popEv.key_t;
}

const BUILTIN_CAM_RE = /\b(built-in|facetime|integrated|internal|macbook|surface)\b/i;
const EXTERNAL_CAM_RE = /\b(logitech|brio|c920|c922|c925|c930|streamcam|elgato|insta360|obsbot|razer|anker|usb)\b/i;

/** Auto-infers monitor diagonal inches from screen CSS pixels, aspect ratio, DPR, and optional camera label. */
export function inferScreenDiagIn(opts = {}) {
  const explicit = Number(opts.diagIn);
  if (Number.isFinite(explicit) && explicit >= 10 && explicit <= 80) {
    return explicit;
  }
  const viewW = Math.max(Number(opts.viewW) || (typeof window !== "undefined" ? window.innerWidth : 1440) || 1440, 320);
  const viewH = Math.max(Number(opts.viewH) || (typeof window !== "undefined" ? window.innerHeight : 900) || 900, 240);
  const scrW = Math.max(Number(opts.scrW) || (typeof screen !== "undefined" ? screen.width : viewW) || viewW, viewW);
  const scrH = Math.max(Number(opts.scrH) || (typeof screen !== "undefined" ? screen.height : viewH) || viewH, viewH);
  const dpr = Math.max(Number(opts.dpr) || (typeof devicePixelRatio === "number" ? devicePixelRatio : 1) || 1, 0.5);
  const camLabel = typeof opts.cameraLabel === "string" ? opts.cameraLabel : "";
  const scrAspect = scrW / Math.max(scrH, 1);

  if (scrAspect >= 3.0) return (scrW >= 3600 && dpr >= 1.8) ? 57 : 49;
  if (scrAspect >= 2.2) return 34;
  if (scrW >= 1900 && dpr <= 1.35) return scrW >= 2400 ? 27 : 24;
  if (EXTERNAL_CAM_RE.test(camLabel) && (scrW >= 1800 || dpr >= 1.5)) return scrW >= 2200 ? 27 : 24;
  if (BUILTIN_CAM_RE.test(camLabel) && scrW < 2200) return scrW >= 1650 ? 16 : 14.5;
  if (dpr >= 1.75 && scrW <= 1850) return scrW >= 1680 ? 16 : 14.5;
  return scrW <= 1600 ? 14.5 : 24;
}

/** Builds Cubic-13 3D physical screen geometry (mm + curved ultrawide radius) without user input. */
export function buildAutoScreenSpec(opts = {}) {
  const viewW = Math.max(Number(opts.viewW) || (typeof window !== "undefined" ? window.innerWidth : 1280) || 1280, 320);
  const viewH = Math.max(Number(opts.viewH) || (typeof window !== "undefined" ? window.innerHeight : 800) || 800, 240);
  const scrW = Math.max(Number(opts.scrW) || (typeof screen !== "undefined" ? screen.width : viewW) || viewW, viewW);
  const scrH = Math.max(Number(opts.scrH) || (typeof screen !== "undefined" ? screen.height : viewH) || viewH, viewH);
  const diagIn = inferScreenDiagIn({ ...opts, viewW, viewH, scrW, scrH });
  const explicitPpm = Number(opts.pxPerMm);
  const ppm = (Number.isFinite(explicitPpm) && explicitPpm > 0.5 && explicitPpm < 50)
    ? explicitPpm
    : Math.hypot(scrW, scrH) / (diagIn * 25.4);
  const width_mm = viewW / ppm;
  const height_mm = viewH / ppm;
  const isCurvedUltrawide = (scrW / Math.max(scrH, 1) >= 2.2 && viewW / Math.max(viewH, 1) >= 2.0 && diagIn >= 32);
  const radius_mm = isCurvedUltrawide ? 1000.0 : 0.0;
  return { viewW, viewH, ppm, width_mm, height_mm, radius_mm, diagIn };
}
