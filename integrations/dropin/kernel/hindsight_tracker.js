/**
 * Understudy Browser Inference Post-Processing (v2 — Exp 91 + Exp 98, Zero Dependencies):
 *   1. `IMMKalmanFilter` (Exp 98): Strictly causal (`0.0` future leak) 2-mode Interacting Multiple Model
 *      Kalman filter (Fixation vs. Saccade/Smooth Pursuit) with CalConf `R_t` & Mahalanobis gating.
 *   2. `IMMRTSSmoother` (Exp 98): Strictly horizon-bounded (`H = 1.0 s`, `0.0` leak beyond `H`) fixed-lag
 *      IMM-RTS smoother (`8.3x` faster than Exp 91, zero per-screen saccade thresholds).
 *   3. `HindsightCalConfSmoother` (Exp 91 legacy): Retained for backwards compatibility & parity tests.
 *   4. `RetroactiveClickBuffer`: `10.0 s` raw-feature ring buffer that re-projects the buffered window
 *      in < 2 ms whenever a new careful click refits `Cubic13` (defaults to `IMMRTSSmoother`).
 *   5. `geoPredict13One`: Exact odd-cubic eyeball optics + 3D ray-screen intersection (flat & curved).
 */

export function rodrigues(rvec) {
  const rx = rvec[0], ry = rvec[1], rz = rvec[2];
  const th = Math.hypot(rx, ry, rz);
  if (th < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const kx = rx / th, ky = ry / th, kz = rz / th;
  const c = Math.cos(th), s = Math.sin(th), v = 1 - c;
  return [
    c + kx * kx * v,      kx * ky * v - kz * s, kx * kz * v + ky * s,
    ky * kx * v + kz * s, c + ky * ky * v,      ky * kz * v - kx * s,
    kz * kx * v - ky * s, kz * ky * v + kx * s, c + kz * kz * v,
  ];
}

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

const DEG_TO_RAD = Math.PI / 180.0;

export class IMMKalmanFilter {
  constructor({
    sigmaMeasDeg = 1.25,
    qFixDeg = 0.65,
    qSacPosDeg = 22.0,
    qSacAccDeg = 180.0,
    gammaSac = 0.80,
    pFixStay = 0.95,
    pSacToFix = 0.35,
    uncScaleDeg = 6.0,
    mahaGate = 3.0,
    maxDtS = 0.35,
  } = {}) {
    this.sigmaMeasDeg = sigmaMeasDeg;
    this.qFixDeg = qFixDeg;
    this.qSacPosDeg = qSacPosDeg;
    this.qSacAccDeg = qSacAccDeg;
    this.gammaSac = gammaSac;
    this.pi00 = pFixStay;
    this.pi01 = 1.0 - pFixStay;
    this.pi10 = pSacToFix;
    this.pi11 = 1.0 - pSacToFix;
    this.uncScaleDeg = uncScaleDeg;
    this.mahaGate = mahaGate;
    this.maxDtS = maxDtS;
    this.reset();
  }

  reset() {
    this._init = false;
    this._lastT = 0.0;
    this._lastRawX = 0.0;
    this._lastRawY = 0.0;
    this._pendingSpike = false;
    this._mu0 = 0.85;
    this._mu1 = 0.15;
    this._x0 = [0.0, 0.0, 0.0, 0.0];
    this._x1 = [0.0, 0.0, 0.0, 0.0];
    this._P0x = [1.0, 0.0, 1.0];
    this._P0y = [1.0, 0.0, 1.0];
    this._P1x = [1.0, 0.0, 1.0];
    this._P1y = [1.0, 0.0, 1.0];
  }

  _initState(rx, ry, t, sMmDeg) {
    const r0 = (this.sigmaMeasDeg * sMmDeg) ** 2;
    const v0 = (15.0 * sMmDeg) ** 2;
    this._x0 = [rx, 0.0, ry, 0.0];
    this._x1 = [rx, 0.0, ry, 0.0];
    this._P0x = [r0, 0.0, 1e-4];
    this._P0y = [r0, 0.0, 1e-4];
    this._P1x = [r0, 0.0, v0];
    this._P1y = [r0, 0.0, v0];
    this._mu0 = 0.85;
    this._mu1 = 0.15;
    this._lastT = t;
    this._lastRawX = rx;
    this._lastRawY = ry;
    this._pendingSpike = false;
    this._init = true;
  }

  _snapshot(reset, dt, sMmDeg, rEff, wConf, rx, ry) {
    return {
      reset,
      dt,
      sMmDeg,
      rEff,
      wConf,
      rx,
      ry,
      mu0: this._mu0,
      mu1: this._mu1,
      x0Px: this._x0[0],
      x0Py: this._x0[2],
      x1Px: this._x1[0],
      x1Py: this._x1[2],
      P0xPp: this._P0x[0],
      P0yPp: this._P0y[0],
      P1xPp: this._P1x[0],
      P1yPp: this._P1y[0],
    };
  }

  stepDetailed(predMm, unixS, cenZMm, uncDeg = null) {
    const rx = Number(predMm[0]);
    const ry = Number(predMm[1]);
    const t = Number(unixS);
    const zT = Math.max(Number(cenZMm), 200.0);
    const sMmDeg = zT * DEG_TO_RAD;

    if (!Number.isFinite(rx) || !Number.isFinite(ry)) {
      return { x: rx, y: ry, tr: { reset: true, rx, ry, mu0: this._mu0, mu1: this._mu1 } };
    }

    if (!this._init) {
      this._initState(rx, ry, t, sMmDeg);
      return { x: rx, y: ry, tr: this._snapshot(true, 0.0, sMmDeg, (this.sigmaMeasDeg * sMmDeg) ** 2, 1.0, rx, ry) };
    }

    const dt = t - this._lastT;
    if (dt <= 0.0 || dt > this.maxDtS) {
      this._initState(rx, ry, t, sMmDeg);
      return { x: rx, y: ry, tr: this._snapshot(true, 0.0, sMmDeg, (this.sigmaMeasDeg * sMmDeg) ** 2, 1.0, rx, ry) };
    }

    // 1. IMM Interaction / Mixing
    const c0 = Math.max(this.pi00 * this._mu0 + this.pi10 * this._mu1, 1e-12);
    const c1 = Math.max(this.pi01 * this._mu0 + this.pi11 * this._mu1, 1e-12);
    const w00 = (this.pi00 * this._mu0) / c0;
    const w10 = (this.pi10 * this._mu1) / c0;
    const w01 = (this.pi01 * this._mu0) / c1;
    const w11 = (this.pi11 * this._mu1) / c1;

    const x0 = this._x0, x1 = this._x1;
    const P0x = this._P0x, P0y = this._P0y;
    const P1x = this._P1x, P1y = this._P1y;

    const mx0 = [
      w00 * x0[0] + w10 * x1[0], w00 * x0[1] + w10 * x1[1],
      w00 * x0[2] + w10 * x1[2], w00 * x0[3] + w10 * x1[3],
    ];
    const mx1 = [
      w01 * x0[0] + w11 * x1[0], w01 * x0[1] + w11 * x1[1],
      w01 * x0[2] + w11 * x1[2], w01 * x0[3] + w11 * x1[3],
    ];

    const mixCov = (wa, wb, Pa, Pb, xap, xav, xbp, xbv, mp, mv) => {
      const dap = xap - mp, dav = xav - mv;
      const dbp = xbp - mp, dbv = xbv - mv;
      return [
        wa * (Pa[0] + dap * dap) + wb * (Pb[0] + dbp * dbp),
        wa * (Pa[1] + dap * dav) + wb * (Pb[1] + dbp * dbv),
        wa * (Pa[2] + dav * dav) + wb * (Pb[2] + dbv * dbv),
      ];
    };

    const mP0x = mixCov(w00, w10, P0x, P1x, x0[0], x0[1], x1[0], x1[1], mx0[0], mx0[1]);
    const mP0y = mixCov(w00, w10, P0y, P1y, x0[2], x0[3], x1[2], x1[3], mx0[2], mx0[3]);
    const mP1x = mixCov(w01, w11, P0x, P1x, x0[0], x0[1], x1[0], x1[1], mx1[0], mx1[1]);
    const mP1y = mixCov(w01, w11, P0y, P1y, x0[2], x0[3], x1[2], x1[3], mx1[2], mx1[3]);

    // 2. Mode-Conditioned Prediction
    const q0Pp = (this.qFixDeg * sMmDeg) ** 2 * dt;
    const p0Px = mx0[0], p0Py = mx0[2];
    const P0xPred = [mP0x[0] + q0Pp, 0.0, 1e-4];
    const P0yPred = [mP0y[0] + q0Pp, 0.0, 1e-4];

    const g = this.gammaSac;
    const p1Px = mx1[0] + dt * mx1[1];
    const p1Vx = g * mx1[1];
    const p1Py = mx1[2] + dt * mx1[3];
    const p1Vy = g * mx1[3];

    const qa2 = (this.qSacAccDeg * sMmDeg) ** 2;
    const qp2 = (this.qSacPosDeg * sMmDeg) ** 2;
    const dt2 = dt * dt;
    const q1Pp = qp2 * dt + 0.25 * qa2 * dt2 * dt2;
    const q1Pv = 0.5 * qa2 * dt2 * dt;
    const q1Vv = qa2 * dt2;

    const predCv = (mP) => [
      mP[0] + 2.0 * dt * mP[1] + dt2 * mP[2] + q1Pp,
      g * (mP[1] + dt * mP[2]) + q1Pv,
      g * g * mP[2] + q1Vv,
    ];
    const P1xPred = predCv(mP1x);
    const P1yPred = predCv(mP1y);

    // 3. Measurement Variance R_t (CalConf + Mahalanobis Innovation Gating)
    let wConf = 1.0;
    if (uncDeg != null && Number.isFinite(Number(uncDeg))) {
      const u = Number(uncDeg) / this.uncScaleDeg;
      wConf = Math.exp(-(u * u));
    }
    const rBase = ((this.sigmaMeasDeg * sMmDeg) ** 2) / Math.max(wConf, 0.02);

    const e0x = rx - p0Px;
    const e0y = ry - p0Py;
    const S0xRaw = P0xPred[0] + rBase;
    const S0yRaw = P0yPred[0] + rBase;
    const maha0 = Math.sqrt((e0x * e0x) / S0xRaw + (e0y * e0y) / S0yRaw);

    let rEff = rBase;
    const stepPrevDeg = Math.hypot(rx - this._lastRawX, ry - this._lastRawY) / sMmDeg;
    if (wConf < 0.45 && maha0 > this.mahaGate) {
      if (this._pendingSpike && stepPrevDeg < 4.5) {
        this._pendingSpike = false;
      } else {
        const excess = maha0 - this.mahaGate;
        rEff = rBase * (1.0 + 1.5 * excess * excess);
        this._pendingSpike = true;
      }
    } else {
      this._pendingSpike = false;
    }

    // 4. Mode-Conditioned Kalman Update & Likelihood
    const S0x = P0xPred[0] + rEff;
    const S0y = P0yPred[0] + rEff;
    const K0xP = P0xPred[0] / S0x;
    const K0yP = P0yPred[0] / S0y;
    const u0Px = p0Px + K0xP * e0x;
    const u0Py = p0Py + K0yP * e0y;
    const P0xUpd = [(1.0 - K0xP) * P0xPred[0], 0.0, 1e-4];
    const P0yUpd = [(1.0 - K0yP) * P0yPred[0], 0.0, 1e-4];
    const logL0 = -0.5 * (Math.log(S0x * S0y) + (e0x * e0x) / S0x + (e0y * e0y) / S0y);

    const e1x = rx - p1Px;
    const e1y = ry - p1Py;
    const S1x = P1xPred[0] + rEff;
    const S1y = P1yPred[0] + rEff;
    const logL1 = -0.5 * (Math.log(S1x * S1y) + (e1x * e1x) / S1x + (e1y * e1y) / S1y);

    const e1Sq = e1x * e1x + e1y * e1y;
    const P1xEff = (this._pendingSpike || e1Sq <= P1xPred[0]) ? P1xPred[0] : e1Sq;
    const P1yEff = (this._pendingSpike || e1Sq <= P1yPred[0]) ? P1yPred[0] : e1Sq;
    const S1xK = P1xEff + rEff;
    const S1yK = P1yEff + rEff;
    const K1xP = P1xEff / S1xK;
    const K1xV = P1xPred[1] / S1x;
    const K1yP = P1yEff / S1yK;
    const K1yV = P1yPred[1] / S1y;
    const u1Px = p1Px + K1xP * e1x;
    const u1Vx = p1Vx + K1xV * e1x;
    const u1Py = p1Py + K1yP * e1y;
    const u1Vy = p1Vy + K1yV * e1y;
    const P1xUpd = [
      (1.0 - K1xP) * P1xEff,
      (1.0 - K1xP) * P1xPred[1],
      Math.max(P1xPred[2] - K1xV * P1xPred[1], 1e-4),
    ];
    const P1yUpd = [
      (1.0 - K1yP) * P1yEff,
      (1.0 - K1yP) * P1yPred[1],
      Math.max(P1yPred[2] - K1yV * P1yPred[1], 1e-4),
    ];

    // 5. Mode Probability Update
    const a0 = Math.log(c0) + logL0;
    const a1 = Math.log(c1) + logL1;
    const amax = a0 > a1 ? a0 : a1;
    const p0U = Math.exp(a0 - amax);
    const p1U = Math.exp(a1 - amax);
    const norm = p0U + p1U;
    const mu0 = p0U / norm;
    const mu1 = p1U / norm;

    // 6. State Fusion & Save
    this._x0 = [u0Px, 0.0, u0Py, 0.0];
    this._x1 = [u1Px, u1Vx, u1Py, u1Vy];
    this._P0x = P0xUpd;
    this._P0y = P0yUpd;
    this._P1x = P1xUpd;
    this._P1y = P1yUpd;
    this._mu0 = mu0;
    this._mu1 = mu1;
    this._lastT = t;
    this._lastRawX = rx;
    this._lastRawY = ry;

    const outX = mu0 * u0Px + mu1 * u1Px;
    const outY = mu0 * u0Py + mu1 * u1Py;
    const tr = this._snapshot(false, dt, sMmDeg, rEff, wConf, rx, ry);
    tr.P0xPredPp = P0xPred[0];
    tr.P0yPredPp = P0yPred[0];
    tr.p0Px = p0Px;
    tr.p0Py = p0Py;
    tr.mP0xPp = mP0x[0];
    tr.mP0yPp = mP0y[0];
    return { x: outX, y: outY, tr };
  }

  step(predMm, unixS, cenZMm, uncDeg = null) {
    const r = this.stepDetailed(predMm, unixS, cenZMm, uncDeg);
    return [r.x, r.y];
  }

  filterSequence(predMm, unixS, cenZMm, uncDeg = null) {
    this.reset();
    const N = predMm.length;
    const out = new Array(N);
    for (let i = 0; i < N; i++) {
      const uI = uncDeg == null ? null : uncDeg[i];
      const r = this.stepDetailed(predMm[i], unixS[i], cenZMm[i], uI);
      out[i] = [r.x, r.y];
    }
    return out;
  }
}

export class IMMRTSSmoother {
  constructor({ horizonS = 1.0, ...immOpts } = {}) {
    this.horizonS = horizonS;
    this.imm = new IMMKalmanFilter(immOpts);
  }

  smoothSequence(predMm, unixS, cenZMm, uncDeg = null) {
    const N = predMm.length;
    if (N === 0) return [];
    this.imm.reset();
    const traces = new Array(N);
    for (let k = 0; k < N; k++) {
      const uk = uncDeg == null ? null : uncDeg[k];
      const r = this.imm.stepDetailed(predMm[k], unixS[k], cenZMm[k], uk);
      traces[k] = r.tr;
    }

    const pi00 = this.imm.pi00, pi01 = this.imm.pi01;
    const pi10 = this.imm.pi10, pi11 = this.imm.pi11;
    const qFixDeg = this.imm.qFixDeg;
    const maxDtS = this.imm.maxDtS;
    const H = this.horizonS;
    const out = new Array(N);

    for (let i = 0; i < N; i++) {
      const ti = Number(unixS[i]);
      const pi = predMm[i];
      if (!Number.isFinite(pi[0]) || !Number.isFinite(pi[1])) {
        out[i] = [pi[0], pi[1]];
        continue;
      }
      let hi = i;
      while (
        hi + 1 < N &&
        unixS[hi + 1] - ti <= H &&
        unixS[hi + 1] - unixS[hi] <= maxDtS &&
        !traces[hi + 1].reset
      ) {
        hi++;
      }

      const trHi = traces[hi];
      let s0X = trHi.x0Px, s0Y = trHi.x0Py;
      let s1X = trHi.x1Px, s1Y = trHi.x1Py;
      let smu0 = trHi.mu0, smu1 = trHi.mu1;

      for (let k = hi - 1; k >= i; k--) {
        const tk = traces[k];
        const tn = traces[k + 1];
        const mu0F = tk.mu0, mu1F = tk.mu1;

        const c0 = Math.max(pi00 * mu0F + pi10 * mu1F, 1e-12);
        const c1 = Math.max(pi01 * mu0F + pi11 * mu1F, 1e-12);
        const b00 = (pi00 * mu0F) / c0;
        const b10 = (pi10 * mu1F) / c0;
        const b01 = (pi01 * mu0F) / c1;
        const b11 = (pi11 * mu1F) / c1;

        let smu0New = b00 * smu0 + b01 * smu1;
        let smu1New = b10 * smu0 + b11 * smu1;
        const snorm = Math.max(smu0New + smu1New, 1e-12);
        smu0New /= snorm;
        smu1New /= snorm;

        const q0Pp = (qFixDeg * tn.sMmDeg) ** 2 * tn.dt;
        const G0x = tk.P0xPp / Math.max(tk.P0xPp + q0Pp, 1e-9);
        const G0y = tk.P0yPp / Math.max(tk.P0yPp + q0Pp, 1e-9);
        const x00X = tk.x0Px + G0x * (s0X - tk.x0Px);
        const x00Y = tk.x0Py + G0y * (s0Y - tk.x0Py);
        const x01X = tk.x0Px;
        const x01Y = tk.x0Py;

        const w0From0 = (b00 * smu0) / Math.max(smu0New * snorm, 1e-12);
        const w0From1 = 1.0 - w0From0;
        const s0XNew = w0From0 * x00X + w0From1 * x01X;
        const s0YNew = w0From0 * x00Y + w0From1 * x01Y;

        const G10x = tk.P1xPp / Math.max(tk.P1xPp + q0Pp, 1e-9);
        const G10y = tk.P1yPp / Math.max(tk.P1yPp + q0Pp, 1e-9);
        const x10X = tk.x1Px + G10x * (s0X - tk.x1Px);
        const x10Y = tk.x1Py + G10y * (s0Y - tk.x1Py);
        const x11X = tk.x1Px;
        const x11Y = tk.x1Py;

        const w1From0 = (b10 * smu0) / Math.max(smu1New * snorm, 1e-12);
        const w1From1 = 1.0 - w1From0;
        const s1XNew = w1From0 * x10X + w1From1 * x11X;
        const s1YNew = w1From0 * x10Y + w1From1 * x11Y;

        s0X = s0XNew; s0Y = s0YNew;
        s1X = s1XNew; s1Y = s1YNew;
        smu0 = smu0New; smu1 = smu1New;
      }

      out[i] = [smu0 * s0X + smu1 * s1X, smu0 * s0Y + smu1 * s1Y];
    }
    return out;
  }
}

export class HindsightCalConfSmoother {
  constructor({
    horizonS = 1.0,
    tauS = 0.35,
    saccadeDeg = 3.5,
    maxDtS = 0.35,
    uncScaleDeg = 6.0,
    huberDeg = 3.0,
    maxSpikeRun = 2,
  } = {}) {
    this.horizonS = horizonS;
    this.tauS = tauS;
    this.saccadeDeg = saccadeDeg;
    this.maxDtS = maxDtS;
    this.uncScaleDeg = uncScaleDeg;
    this.huberDeg = huberDeg;
    this.maxSpikeRun = maxSpikeRun;
  }

  smoothSequence(predMm, unixS, cenZMm, uncDeg = null) {
    const N = predMm.length;
    if (N === 0) return [];
    const out = new Array(N);
    const zSafe = new Float64Array(N);
    const uArr = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      zSafe[i] = Math.max(cenZMm[i], 200.0);
      uArr[i] = uncDeg == null ? 0.0 : uncDeg[i];
    }

    const angDeg = (pa, pb, z) => (Math.atan2(Math.hypot(pa[0] - pb[0], pa[1] - pb[1]), z) * 180.0) / Math.PI;
    const confW = (idx) => {
      const u = uArr[idx];
      if (!Number.isFinite(u)) return 0.1;
      const r = u / this.uncScaleDeg;
      return Math.exp(-(r * r));
    };
    const isFin = (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]);

    for (let i = 0; i < N; i++) {
      const ti = unixS[i], pi = predMm[i], zi = zSafe[i];
      if (!isFin(pi)) {
        out[i] = [pi[0], pi[1]];
        continue;
      }
      let lo = i;
      while (lo > 0 && ti - unixS[lo - 1] <= this.horizonS && unixS[lo] - unixS[lo - 1] <= this.maxDtS) lo--;
      let hi = i;
      while (hi + 1 < N && unixS[hi + 1] - ti <= this.horizonS && unixS[hi + 1] - unixS[hi] <= this.maxDtS) hi++;

      let anchor = [pi[0], pi[1]];
      let includeSelf = true;
      let prevC = -1;
      const bMin = Math.max(lo, i - this.maxSpikeRun - 1);
      for (let b = i - 1; b >= bMin; b--) {
        if (isFin(predMm[b]) && angDeg(predMm[b], pi, zi) >= this.saccadeDeg) {
          prevC = b;
          break;
        }
      }
      if (prevC >= 0) {
        const fMax = Math.min(hi, i + this.maxSpikeRun + 1);
        for (let f = i + 1; f <= fMax; f++) {
          if (isFin(predMm[f]) && angDeg(predMm[f], predMm[prevC], zi) < this.saccadeDeg) {
            const wp = confW(prevC), wf = confW(f), ws = Math.max(wp + wf, 1e-8);
            anchor = [(wp * predMm[prevC][0] + wf * predMm[f][0]) / ws, (wp * predMm[prevC][1] + wf * predMm[f][1]) / ws];
            includeSelf = false;
            break;
          }
        }
      }

      const segIdx = includeSelf ? [i] : [];
      for (const dir of [-1, 1]) {
        let ax = anchor[0], ay = anchor[1];
        let j = i + dir;
        while (dir < 0 ? j >= lo : j <= hi) {
          if (!isFin(predMm[j])) { j += dir; continue; }
          if (angDeg(predMm[j], [ax, ay], zSafe[j]) < this.saccadeDeg) {
            segIdx.push(j);
            const wu = 0.25 * confW(j);
            ax = (1.0 - wu) * ax + wu * predMm[j][0];
            ay = (1.0 - wu) * ay + wu * predMm[j][1];
            j += dir;
          } else {
            let bridged = false;
            for (let step = 1; step <= this.maxSpikeRun; step++) {
              const jn = j + dir * step;
              if (dir < 0 ? jn < lo : jn > hi) break;
              if (isFin(predMm[jn]) && angDeg(predMm[jn], [ax, ay], zSafe[jn]) < this.saccadeDeg) {
                j = jn;
                bridged = true;
                break;
              }
            }
            if (!bridged) break;
          }
        }
      }

      if (segIdx.length === 0) {
        out[i] = [pi[0], pi[1]];
        continue;
      }

      const M = segIdx.length;
      const wBase = new Float64Array(M);
      let wSum = 0, ex = 0, ey = 0;
      const invTau = 1.0 / Math.max(this.tauS, 1e-4);
      for (let k = 0; k < M; k++) {
        const idx = segIdx[k];
        const wb = Math.max(Math.exp(-Math.abs(unixS[idx] - ti) * invTau) * confW(idx), 1e-6);
        wBase[k] = wb;
        wSum += wb;
        ex += wb * predMm[idx][0];
        ey += wb * predMm[idx][1];
      }
      ex /= wSum; ey /= wSum;

      const huberMm = zi * Math.tan((this.huberDeg * Math.PI) / 180.0);
      for (let it = 0; it < 2; it++) {
        let ws = 0, nx = 0, ny = 0;
        for (let k = 0; k < M; k++) {
          const p = predMm[segIdx[k]];
          const res = Math.hypot(p[0] - ex, p[1] - ey);
          const wt = wBase[k] * (res <= huberMm ? 1.0 : huberMm / Math.max(res, 1e-6));
          ws += wt; nx += wt * p[0]; ny += wt * p[1];
        }
        ws = Math.max(ws, 1e-8);
        ex = nx / ws; ey = ny / ws;
      }
      out[i] = [ex, ey];
    }
    return out;
  }
}

export class RetroactiveClickBuffer {
  constructor({ bufferS = 10.0, smoother = null } = {}) {
    this.bufferS = bufferS;
    this.smoother = smoother || new IMMRTSSmoother({ horizonS: 1.0 });
    this.items = [];
  }

  push(item) {
    this.items.push(item);
    const cutoff = item.t - this.bufferS;
    while (this.items.length > 0 && this.items[0].t < cutoff) this.items.shift();
  }

  reproject(predictFn) {
    const N = this.items.length;
    if (N === 0) return { ts: [], rawMm: [], smoothMm: [] };
    const ts = new Float64Array(N);
    const zMm = new Float64Array(N);
    const rawMm = new Array(N);
    const hasUnc = this.items[0].unc != null;
    const unc = hasUnc ? new Float64Array(N) : null;
    for (let i = 0; i < N; i++) {
      const it = this.items[i];
      ts[i] = it.t;
      zMm[i] = it.cen[2];
      rawMm[i] = predictFn(it);
      if (hasUnc) unc[i] = it.unc;
    }
    const smoothMm = this.smoother.smoothSequence(rawMm, ts, zMm, unc);
    return { ts, rawMm, smoothMm };
  }
}
