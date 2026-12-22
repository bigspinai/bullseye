import { undistortRayCam } from './head.js';

export const EYE_H = 36;
export const EYE_W = 144;

const GEOM_IDXS = [
  33, 133, 159, 145, 468, 362, 263, 386, 374, 473,
  1, 4, 6, 168, 10, 152, 98, 327, 127, 356, 234, 454, 151,
];
const BOX_IDXS = [226, 446, 27, 257, 23, 253, 33, 263];

// Eye aspect ratio for blink detection.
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

// Warp an unmirrored eye region to a 36 × 144 grayscale strip.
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

// Skull and iris geometry: 56 features and seven cues.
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
