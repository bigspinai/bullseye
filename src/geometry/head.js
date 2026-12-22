import { rodrigues, solveLinearSystem } from './math.js';

// Six-point canonical face model (mm).
export const FACE_MODEL_6 = [
  [-46.50949859619140625, -38.32709503173828125, 36.41600418090820312],
  [-17.76072120666503906, -32.58519744873046875, 29.07615661621093750],
  [ 18.04391098022460938, -30.95682334899902344, 29.06296730041503906],
  [ 44.73758697509765625, -34.10787200927734375, 36.73243713378906250],
  [-10.61166477203369141,  12.95834922790527344, 21.62276458740234375],
  [ 11.28962993621826172,  13.86424446105957031, 21.83790016174316406],
];
export const MEDIAPIPE_6 = [33, 133, 362, 263, 98, 327];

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

// Camera distortion (division model: u_ideal = u_dist / (1 + k1*r2))
export function undistortPointPx(ux, uy, cam) {
  const xd = (ux - cam.cx) / cam.f;
  const yd = (uy - cam.cy) / cam.f;
  if (Math.abs(cam.k1) < 1e-8) return [ux, uy];
  const r2 = xd * xd + yd * yd;
  const inv = 1.0 / (1.0 + cam.k1 * r2);
  return [xd * inv * cam.f + cam.cx, yd * inv * cam.f + cam.cy];
}

// Undistort rays (3 fixed-point iterations -> unit viewing ray)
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

// Weak-perspective initial guess for 6-pt PnP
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
