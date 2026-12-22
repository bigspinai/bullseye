/**
 * Understudy All-In-Browser Cached-Token Rank-4 LoRA Trainer (`109.0 KB` FP16 Upload, ZERO Dependencies).
 *
 * Implements the EXACT PyTorch `LoRASaccadeNet.forward_from_tokens_tri_pool` + Frozen `Landmark3StripRayHead`
 * + Frozen `FiLM3StripRayHead` + Differentiable Locked-Screen Physics Smooth-L1 Loss + Analytical Backward
 * + AdamW + Canonical IEEE-754 Float16 Binary Serialization (`111,616` bytes = `109.0 KB`).
 *
 * ZERO video, ZERO eye crops, and ZERO face landmarks ever leave the browser!
 */

const INV_SQRT2 = 1.0 / Math.sqrt(2.0);
const SQRT_2_OVER_PI = Math.sqrt(2.0 / Math.PI);
const ATTN_SCALE = 1.0 / Math.sqrt(32.0);

// Exact erf (Abramowitz & Stegun 7.1.26, max err < 1.5e-7) so GELU matches PyTorch F.gelu() exactly!
function erf(x) {
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1.0 / (1.0 + 0.3275911 * a);
  const y = 1.0 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-a * a);
  return s * y;
}

function geluVal(x) {
  return 0.5 * x * (1.0 + erf(x * INV_SQRT2));
}

// Inference consumes tiles in place. Training keeps the pre-activation.
export function applyGelu(input, output = input) {
  for (let i = 0; i < input.length; i++) output[i] = geluVal(input[i]);
  return output;
}

function geluDeriv(x) {
  return 0.5 * (1.0 + erf(x * INV_SQRT2)) + x * Math.exp(-0.5 * x * x) * (1.0 / Math.sqrt(2.0 * Math.PI));
}

function siluVal(x) {
  return x / (1.0 + Math.exp(-x));
}

function siluDeriv(x) {
  const s = 1.0 / (1.0 + Math.exp(-x));
  return s * (1.0 + x * (1.0 - s));
}

// IEEE-754 float32 -> float16 (round-to-nearest-even) for canonical 109.0 KB wire format
const _f32View = new Float32Array(1);
const _u32View = new Uint32Array(_f32View.buffer);

export function float32ToFloat16(val) {
  _f32View[0] = val;
  const x = _u32View[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let frac = x & 0x007fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    frac |= 0x00800000;
    const shift = 14 - exp;
    const half = (frac >>> shift) + ((frac >>> (shift - 1)) & 1);
    return sign | half;
  }
  if (exp >= 31) return sign | 0x7c00;
  const roundBit = (frac >>> 12) & 1;
  const sticky = (frac & 0xfff) !== 0 ? 1 : 0;
  let mant = frac >>> 13;
  if (roundBit && (sticky || (mant & 1))) {
    mant += 1;
    if (mant === 0x400) { mant = 0; exp += 1; if (exp >= 31) return sign | 0x7c00; }
  }
  return sign | (exp << 10) | mant;
}

// Optional zero-copy WASM SIMD128 SGEMM + im2col/col2im accelerator (`sgemm_simd.wasm`!)
let _wasmInst = null;
let _wasmMemF32 = null;
let _wasmWBase = 0;
let _wasmScratchX = 0;
let _wasmScratchY = 0;
const _SCRATCH_BYTES = 4 * 1024 * 1024; // 4 MB each (fits 324 * 2304 * 4 = 2.99 MB Stage-3 im2col!)

export function attachWasmSgemm(wasmBytes, weightsBuffer) {
  const mod = new WebAssembly.Module(wasmBytes);
  const inst = new WebAssembly.Instance(mod, {});
  const mem = inst.exports.memory;
  const wBytes = weightsBuffer.byteLength;
  const needBytes = 131072 + wBytes + 2 * _SCRATCH_BYTES + 262144;
  if (mem.buffer.byteLength < needBytes) {
    mem.grow(Math.ceil((needBytes - mem.buffer.byteLength) / 65536));
  }
  const u8 = new Uint8Array(mem.buffer);
  _wasmWBase = 131072; // 128 KB aligned base for static weights
  u8.set(new Uint8Array(weightsBuffer), _wasmWBase);
  _wasmScratchX = (_wasmWBase + wBytes + 63) & ~63;
  _wasmScratchY = _wasmScratchX + _SCRATCH_BYTES;
  _wasmMemF32 = new Float32Array(mem.buffer);
  _wasmInst = inst.exports;
}

// The page fallback outlives a session, unlike a terminated module worker.
export function releaseWasmSgemm() {
  _wasmMemF32?.fill(0);
  _wasmMemF32 = _wasmInst = null;
  _wasmWBase = _wasmScratchX = _wasmScratchY = 0;
}

function im2col3x3Nhwc(X, H, W, C, borrow = false) {
  const colLen = H * W * C * 9;
  if (_wasmInst && _wasmInst.im2col_3x3_nhwc && X.length * 4 <= _SCRATCH_BYTES && colLen * 4 <= _SCRATCH_BYTES) {
    _wasmMemF32.set(X, _wasmScratchX >>> 2);
    _wasmInst.im2col_3x3_nhwc(_wasmScratchX, _wasmScratchY, H, W, C);
    const yOff = _wasmScratchY >>> 2;
    // Frozen inference consumes the columns synchronously before reusing scratch.
    // Training still needs an independent copy for the backward pass.
    return borrow ? _wasmMemF32.subarray(yOff, yOff + colLen) : _wasmMemF32.slice(yOff, yOff + colLen);
  }
  const Col = new Float32Array(colLen);
  const cs = C * 9;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dst = (y * W + x) * cs;
      for (let ky = 0; ky < 3; ky++) {
        const iy = y + ky - 1;
        if (iy < 0 || iy >= H) continue;
        for (let kx = 0; kx < 3; kx++) {
          const ix = x + kx - 1;
          if (ix < 0 || ix >= W) continue;
          const src = (iy * W + ix) * C;
          const kp = ky * 3 + kx;
          for (let c = 0; c < C; c++) Col[dst + c * 9 + kp] = X[src + c];
        }
      }
    }
  }
  return Col;
}

function col2im3x3Nhwc(dCol, H, W, C) {
  const xLen = H * W * C;
  if (_wasmInst && _wasmInst.col2im_3x3_nhwc && dCol.length * 4 <= _SCRATCH_BYTES && xLen * 4 <= _SCRATCH_BYTES) {
    _wasmMemF32.set(dCol, _wasmScratchX >>> 2);
    _wasmInst.col2im_3x3_nhwc(_wasmScratchX, _wasmScratchY, H, W, C);
    const yOff = _wasmScratchY >>> 2;
    return _wasmMemF32.slice(yOff, yOff + xLen);
  }
  const dX = new Float32Array(xLen);
  const cs = C * 9;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const src = (y * W + x) * cs;
      for (let ky = 0; ky < 3; ky++) {
        const iy = y + ky - 1;
        if (iy < 0 || iy >= H) continue;
        for (let kx = 0; kx < 3; kx++) {
          const ix = x + kx - 1;
          if (ix < 0 || ix >= W) continue;
          const dst = (iy * W + ix) * C;
          const kp = ky * 3 + kx;
          for (let c = 0; c < C; c++) dX[dst + c] += dCol[src + c * 9 + kp];
        }
      }
    }
  }
  return dX;
}

// Fast Row-Major Linear Forward: Y[M, O] = X[M, I] @ W[O, I]^T + b[O]
export function linearFwd(X, M, I, W, b, O) {
  if (_wasmInst && W._wasmPtr !== undefined && X.length * 4 <= _SCRATCH_BYTES && M * O * 4 <= _SCRATCH_BYTES) {
    _wasmMemF32.set(X, _wasmScratchX >>> 2);
    const bPtr = b && b._wasmPtr !== undefined ? b._wasmPtr : 0;
    _wasmInst.linear_fwd(_wasmScratchX, W._wasmPtr, bPtr, _wasmScratchY, M, I, O, bPtr ? 1 : 0);
    const yOff = _wasmScratchY >>> 2;
    return _wasmMemF32.slice(yOff, yOff + M * O);
  }
  const Y = new Float32Array(M * O);
  for (let m = 0; m < M; m++) {
    const xOff = m * I, yOff = m * O;
    for (let o = 0; o < O; o++) {
      const wOff = o * I;
      let acc = b ? b[o] : 0.0;
      let k = 0;
      for (; k + 3 < I; k += 4) {
        acc += X[xOff + k] * W[wOff + k] + X[xOff + k + 1] * W[wOff + k + 1] + X[xOff + k + 2] * W[wOff + k + 2] + X[xOff + k + 3] * W[wOff + k + 3];
      }
      for (; k < I; k++) acc += X[xOff + k] * W[wOff + k];
      Y[yOff + o] = acc;
    }
  }
  return Y;
}

// Fast Linear Backward w.r.t. input ONLY (frozen W): dX[M, I] = dY[M, O] @ W[O, I]
function linearBwdX(dY, M, O, W, I) {
  if (_wasmInst && W._wasmPtr !== undefined && dY.length * 4 <= _SCRATCH_BYTES && M * I * 4 <= _SCRATCH_BYTES) {
    _wasmMemF32.set(dY, _wasmScratchX >>> 2);
    _wasmInst.linear_bwd_x(_wasmScratchX, W._wasmPtr, _wasmScratchY, M, O, I);
    const yOff = _wasmScratchY >>> 2;
    return _wasmMemF32.slice(yOff, yOff + M * I);
  }
  const dX = new Float32Array(M * I);
  for (let m = 0; m < M; m++) {
    const dyOff = m * O, dxOff = m * I;
    for (let o = 0; o < O; o++) {
      const g = dY[dyOff + o];
      if (g === 0) continue;
      const wOff = o * I;
      let k = 0;
      for (; k + 3 < I; k += 4) {
        dX[dxOff + k] += g * W[wOff + k];
        dX[dxOff + k + 1] += g * W[wOff + k + 1];
        dX[dxOff + k + 2] += g * W[wOff + k + 2];
        dX[dxOff + k + 3] += g * W[wOff + k + 3];
      }
      for (; k < I; k++) dX[dxOff + k] += g * W[wOff + k];
    }
  }
  return dX;
}

// LoRA-only param backward when input X is FROZEN (skips linearBwdX -> saves ~106M MACs on Stage3 b0_sk & b0_c1!)
function loraLinearBwdParamsOnly(dY, X, Z, M, I, O, B, gA, gB, R, scale) {
  const dZ = new Float32Array(M * R);
  for (let m = 0; m < M; m++) {
    const dyOff = m * O, zOff = m * R, dzOff = m * R;
    for (let o = 0; o < O; o++) {
      const g = dY[dyOff + o] * scale;
      if (g === 0) continue;
      const bOff = o * R;
      for (let r = 0; r < R; r++) {
        gB[bOff + r] += g * Z[zOff + r];
        dZ[dzOff + r] += g * B[bOff + r];
      }
    }
  }
  for (let m = 0; m < M; m++) {
    const dzOff = m * R, xOff = m * I;
    for (let r = 0; r < R; r++) {
      const g = dZ[dzOff + r];
      if (g === 0) continue;
      const aOff = r * I;
      for (let k = 0; k < I; k++) gA[aOff + k] += g * X[xOff + k];
    }
  }
}

function maxPool2x2NhwcFwd(X, H, W, C) {
  const oH = H >> 1, oW = W >> 1;
  const out = new Float32Array(oH * oW * C);
  const argIdx = new Int32Array(oH * oW * C);
  for (let y = 0; y < oH; y++) {
    for (let x = 0; x < oW; x++) {
      const oBase = (y * oW + x) * C;
      const i00 = ((2 * y) * W + (2 * x)) * C;
      const i01 = ((2 * y) * W + (2 * x + 1)) * C;
      const i10 = ((2 * y + 1) * W + (2 * x)) * C;
      const i11 = ((2 * y + 1) * W + (2 * x + 1)) * C;
      for (let c = 0; c < C; c++) {
        let bestV = X[i00 + c], bestI = i00 + c;
        if (X[i01 + c] > bestV) { bestV = X[i01 + c]; bestI = i01 + c; }
        if (X[i10 + c] > bestV) { bestV = X[i10 + c]; bestI = i10 + c; }
        if (X[i11 + c] > bestV) { bestV = X[i11 + c]; bestI = i11 + c; }
        out[oBase + c] = bestV;
        argIdx[oBase + c] = bestI;
      }
    }
  }
  return { out, argIdx };
}

function maxPool2x2NhwcBwd(dOut, argIdx, H, W, C) {
  const dX = new Float32Array(H * W * C);
  for (let i = 0; i < dOut.length; i++) dX[argIdx[i]] += dOut[i];
  return dX;
}

// Linear + LoRA Forward: Y = X @ W^T + b + scale * ((X @ A^T) @ B^T)
function loraLinearFwd(X, M, I, W, b, O, A, B, R, scale) {
  const Y = linearFwd(X, M, I, W, b, O);
  const Z = linearFwd(X, M, I, A, null, R); // [M, R]
  for (let m = 0; m < M; m++) {
    const zOff = m * R, yOff = m * O;
    for (let o = 0; o < O; o++) {
      const bOff = o * R;
      let acc = 0.0;
      for (let r = 0; r < R; r++) acc += Z[zOff + r] * B[bOff + r];
      Y[yOff + o] += scale * acc;
    }
  }
  return { Y, Z };
}

// Linear + LoRA Backward: accumulates into gA[R, I] & gB[O, R], returns dX[M, I]
function loraLinearBwd(dY, X, Z, M, I, W, O, A, B, gA, gB, R, scale) {
  const dX = linearBwdX(dY, M, O, W, I);
  const dZ = new Float32Array(M * R);
  for (let m = 0; m < M; m++) {
    const dyOff = m * O, zOff = m * R, dzOff = m * R;
    for (let o = 0; o < O; o++) {
      const g = dY[dyOff + o] * scale;
      if (g === 0) continue;
      const bOff = o * R;
      for (let r = 0; r < R; r++) {
        gB[bOff + r] += g * Z[zOff + r];
        dZ[dzOff + r] += g * B[bOff + r];
      }
    }
  }
  // dX += dZ @ A ; gA += dZ^T @ X
  for (let m = 0; m < M; m++) {
    const dzOff = m * R, xOff = m * I, dxOff = m * I;
    for (let r = 0; r < R; r++) {
      const g = dZ[dzOff + r];
      if (g === 0) continue;
      const aOff = r * I;
      for (let k = 0; k < I; k++) {
        dX[dxOff + k] += g * A[aOff + k];
        gA[aOff + k] += g * X[xOff + k];
      }
    }
  }
  return dX;
}

function layerNormFwd(X, M, D, w, b, eps) {
  const Y = new Float32Array(M * D);
  const xHat = new Float32Array(M * D);
  const rstd = new Float32Array(M);
  normalizeRows(X, M, D, w, b, eps, Y, xHat, rstd);
  return { Y, xHat, rstd };
}

// An output row depends only on its own channels. The statistics must be
// complete before writing the first value, since Y can alias X in inference.
function normalizeRows(X, M, D, w, b, eps, Y, xHat, rstd) {
  for (let m = 0; m < M; m++) {
    const off = m * D;
    let mean = 0.0;
    for (let d = 0; d < D; d++) mean += X[off + d];
    mean /= D;
    let v = 0.0;
    for (let d = 0; d < D; d++) { const t = X[off + d] - mean; v += t * t; }
    const rs = 1.0 / Math.sqrt(v / D + eps);
    if (rstd) rstd[m] = rs;
    for (let d = 0; d < D; d++) {
      const xh = (X[off + d] - mean) * rs;
      if (xHat) xHat[off + d] = xh;
      Y[off + d] = xh * w[d] + b[d];
    }
  }
}

function relu(input, output) {
  for (let i = 0; i < input.length; i++) output[i] = input[i] > 0 ? input[i] : 0;
  return output;
}

export function finishConv(tile, w, b, eps, activate, residual) {
  normalizeRows(tile, tile.length / w.length, w.length, w, b, eps, tile, null, null);
  // Keep the two Float32 rounding boundaries before the rectifier.
  if (residual) addInplace(tile, residual);
  if (activate) relu(tile, tile);
}

function layerNormBwdX(dY, xHat, rstd, M, D, w) {
  const dX = new Float32Array(M * D);
  for (let m = 0; m < M; m++) {
    const off = m * D;
    const rs = rstd[m];
    let s1 = 0.0, s2 = 0.0;
    for (let d = 0; d < D; d++) {
      const dyw = dY[off + d] * w[d];
      s1 += dyw;
      s2 += dyw * xHat[off + d];
    }
    const invD = 1.0 / D;
    for (let d = 0; d < D; d++) {
      dX[off + d] = rs * (dY[off + d] * w[d] - invD * (s1 + xHat[off + d] * s2));
    }
  }
  return dX;
}

function addInplace(a, b) {
  for (let i = 0; i < a.length; i++) a[i] += b[i];
  return a;
}

function addArrays(a, b) {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] + b[i];
  return out;
}

// Self-Attention Forward & Backward on single sample: qkv[72, 768] -> out[72, 256]
function mhsaFwd(qkv) {
  const probs = new Float32Array(8 * 72 * 72);
  return { out: attentionRows(qkv, 0, 72, probs), probs };
}

// Split queries only. Every row still attends to all 72 keys in the same order.
export function attentionRows(qkv, from, until, cache = null) {
  const T = 72, H = 8, Dh = 32;
  const out = new Float32Array((until - from) * 256);
  const probs = cache ?? new Float32Array(T);
  for (let h = 0; h < H; h++) {
    const qBase = h * Dh, kBase = 256 + h * Dh, vBase = 512 + h * Dh;
    const pHead = h * T * T;
    for (let i = from; i < until; i++) {
      const qiOff = i * 768 + qBase;
      const pRow = cache ? pHead + i * T : 0;
      let mx = -1e30;
      // Four independent keys share each query load. Do not regroup the
      // 32 additions within any one dot product, or round before the max.
      for (let j = 0; j < T; j += 4) {
        const key = j * 768 + kBase;
        let a = 0, b = 0, c = 0, d = 0;
        for (let f = 0; f < Dh; f++) {
          const q = qkv[qiOff + f];
          a += q * qkv[key + f];
          b += q * qkv[key + f + 768];
          c += q * qkv[key + f + 2 * 768];
          d += q * qkv[key + f + 3 * 768];
        }
        a *= ATTN_SCALE; b *= ATTN_SCALE; c *= ATTN_SCALE; d *= ATTN_SCALE;
        probs[pRow + j] = a; probs[pRow + j + 1] = b;
        probs[pRow + j + 2] = c; probs[pRow + j + 3] = d;
        mx = Math.max(mx, a, b, c, d);
      }
      let sum = 0.0;
      for (let j = 0; j < T; j++) { const e = Math.exp(probs[pRow + j] - mx); probs[pRow + j] = e; sum += e; }
      const invS = 1.0 / sum;
      for (let j = 0; j < T; j++) probs[pRow + j] *= invS;

      const oOff = (i - from) * 256 + h * Dh;
      // Retain four outputs in registers. fround matches the old Float32
      // array write after *each* value, not just at the end of the sum.
      for (let f = 0; f < Dh; f += 4) {
        let a = 0, b = 0, c = 0, d = 0;
        for (let j = 0; j < T; j++) {
          const p = probs[pRow + j], v = j * 768 + vBase + f;
          a = Math.fround(a + p * qkv[v]);
          b = Math.fround(b + p * qkv[v + 1]);
          c = Math.fround(c + p * qkv[v + 2]);
          d = Math.fround(d + p * qkv[v + 3]);
        }
        out[oOff + f] = a; out[oOff + f + 1] = b;
        out[oOff + f + 2] = c; out[oOff + f + 3] = d;
      }
    }
  }
  return out;
}

function mhsaBwd(dOut, qkv, probs) {
  const T = 72, H = 8, Dh = 32;
  const dQkv = new Float32Array(T * 768);
  const dP = new Float32Array(T);
  for (let h = 0; h < H; h++) {
    const qBase = h * Dh, kBase = 256 + h * Dh, vBase = 512 + h * Dh;
    const pHead = h * T * T;
    for (let i = 0; i < T; i++) {
      const doOff = i * 256 + h * Dh;
      const qiOff = i * 768 + qBase;
      const pRow = pHead + i * T;
      let dotP = 0.0;
      for (let j = 0; j < T; j++) {
        const p = probs[pRow + j];
        const vjOff = j * 768 + vBase;
        let s = 0.0;
        for (let d = 0; d < Dh; d++) {
          s += dOut[doOff + d] * qkv[vjOff + d];
          dQkv[vjOff + d] += p * dOut[doOff + d];
        }
        dP[j] = s;
        dotP += p * s;
      }
      for (let j = 0; j < T; j++) {
        const dS = probs[pRow + j] * (dP[j] - dotP) * ATTN_SCALE;
        const kjOff = j * 768 + kBase;
        for (let d = 0; d < Dh; d++) {
          dQkv[qiOff + d] += dS * qkv[kjOff + d];
          dQkv[kjOff + d] += dS * qkv[qiOff + d];
        }
      }
    }
  }
  return dQkv;
}

// Single-Query Cross-Attention on subset of token indices `tokIdx` (72 Both, 36 R, 36 L)
const IDX_BOTH = Array.from({ length: 72 }, (_, i) => i);
const IDX_R = [];
const IDX_L = [];
for (let r = 0; r < 4; r++) {
  for (let c = 0; c < 9; c++) IDX_R.push(r * 18 + c);
  for (let c = 9; c < 18; c++) IDX_L.push(r * 18 + c);
}

function poolAttnFwd(poolQ, kv, tokIdx) {
  const H = 8, Dh = 32, K = tokIdx.length;
  const out = new Float32Array(256);
  const probs = new Float32Array(H * K);
  for (let h = 0; h < H; h++) {
    const qOff = h * Dh, kBase = h * Dh, vBase = 256 + h * Dh;
    const pOff = h * K;
    let mx = -1e30;
    for (let j = 0; j < K; j++) {
      const kOff = tokIdx[j] * 512 + kBase;
      let dot = 0.0;
      for (let d = 0; d < Dh; d++) dot += poolQ[qOff + d] * kv[kOff + d];
      dot *= ATTN_SCALE;
      probs[pOff + j] = dot;
      if (dot > mx) mx = dot;
    }
    let sum = 0.0;
    for (let j = 0; j < K; j++) { const e = Math.exp(probs[pOff + j] - mx); probs[pOff + j] = e; sum += e; }
    const invS = 1.0 / sum;
    for (let j = 0; j < K; j++) probs[pOff + j] *= invS;
    for (let j = 0; j < K; j++) {
      const p = probs[pOff + j];
      const vOff = tokIdx[j] * 512 + vBase;
      for (let d = 0; d < Dh; d++) out[h * Dh + d] += p * kv[vOff + d];
    }
  }
  return { out, probs };
}

function poolAttnBwd(dOut, poolQ, kv, probs, tokIdx, dKv) {
  const H = 8, Dh = 32, K = tokIdx.length;
  const dP = new Float32Array(K);
  for (let h = 0; h < H; h++) {
    const qOff = h * Dh, kBase = h * Dh, vBase = 256 + h * Dh;
    const pOff = h * K;
    let dotP = 0.0;
    for (let j = 0; j < K; j++) {
      const p = probs[pOff + j];
      const vOff = tokIdx[j] * 512 + vBase;
      let s = 0.0;
      for (let d = 0; d < Dh; d++) {
        s += dOut[h * Dh + d] * kv[vOff + d];
        dKv[vOff + d] += p * dOut[h * Dh + d];
      }
      dP[j] = s;
      dotP += p * s;
    }
    for (let j = 0; j < K; j++) {
      const dS = probs[pOff + j] * (dP[j] - dotP) * ATTN_SCALE;
      const kOff = tokIdx[j] * 512 + kBase;
      for (let d = 0; d < Dh; d++) dKv[kOff + d] += dS * poolQ[qOff + d];
    }
  }
}

// Smooth-L1 Loss + Gradient matching PyTorch F.smooth_l1_loss(x, y, beta=beta, reduction='mean')
function smoothL1Mean(pred, target, beta) {
  const n = pred.length;
  const grad = new Float32Array(n);
  let loss = 0.0;
  for (let i = 0; i < n; i++) {
    const d = pred[i] - target[i];
    const ad = Math.abs(d);
    if (ad < beta) {
      loss += 0.5 * d * d / beta;
      grad[i] = (d / beta) / n;
    } else {
      loss += ad - 0.5 * beta;
      grad[i] = (d > 0 ? 1.0 : -1.0) / n;
    }
  }
  return { loss: loss / n, grad };
}

// Differentiable Locked-Screen Physics (Exact match to `_geo_predict_locked_torch`)
function geoPredictLockedFwdBwd(py, RN9, cen3, Rs9, tScr3, sc, off2, gl2, c3_2, radMm, T2, scaleMm, beta) {
  const p = py[0], y = py[1];
  const py2_0 = p * gl2[0] + off2[0] + c3_2[0] * p * p * p;
  const py2_1 = y * gl2[1] + off2[1] + c3_2[1] * y * y * y;
  const cp = Math.cos(py2_0), sp = Math.sin(py2_0), cy = Math.cos(py2_1), sy = Math.sin(py2_1);
  const dr0 = -cp * sy, dr1 = -sp, dr2 = -cp * cy;
  const dc0 = RN9[0] * dr0 + RN9[3] * dr1 + RN9[6] * dr2;
  const dc1 = RN9[1] * dr0 + RN9[4] * dr1 + RN9[7] * dr2;
  const dc2 = RN9[2] * dr0 + RN9[5] * dr1 + RN9[8] * dr2;

  const ox = sc * cen3[0] - tScr3[0], oy = sc * cen3[1] - tScr3[1], oz0 = sc * cen3[2] - tScr3[2];
  const o0 = ox * Rs9[0] + oy * Rs9[3] + oz0 * Rs9[6];
  const o1 = ox * Rs9[1] + oy * Rs9[4] + oz0 * Rs9[7];
  const o2 = ox * Rs9[2] + oy * Rs9[5] + oz0 * Rs9[8];
  const d0 = dc0 * Rs9[0] + dc1 * Rs9[3] + dc2 * Rs9[6];
  const d1 = dc0 * Rs9[1] + dc1 * Rs9[4] + dc2 * Rs9[7];
  const d2 = dc0 * Rs9[2] + dc1 * Rs9[5] + dc2 * Rs9[8];

  let px, pyMm, dpx_dd0, dpx_dd1, dpx_dd2, dpy_dd0, dpy_dd1, dpy_dd2;
  if (radMm <= 0.0) {
    const dz = Math.abs(d2) < 1e-6 ? 1e-6 : d2;
    const t = -o2 / dz;
    px = o0 + t * d0; pyMm = o1 + t * d1;
    const dt_dd2 = Math.abs(d2) < 1e-6 ? 0.0 : o2 / (dz * dz);
    dpx_dd0 = t; dpx_dd1 = 0; dpx_dd2 = d0 * dt_dd2;
    dpy_dd0 = 0; dpy_dd1 = t; dpy_dd2 = d1 * dt_dd2;
  } else {
    const oz = o2 + radMm;
    const a = Math.max(d0 * d0 + d2 * d2, 1e-12);
    const b = 2.0 * (o0 * d0 + oz * d2);
    const c = o0 * o0 + oz * oz - radMm * radMm;
    const disc = Math.max(b * b - 4.0 * a * c, 0.0);
    const sDisc = Math.sqrt(disc);
    const t = (-b + sDisc) / (2.0 * a);
    const hx = o0 + t * d0, hy = o1 + t * d1, hz = o2 + t * d2;
    px = radMm * Math.atan2(hx, hz + radMm); pyMm = hy;

    const invS = sDisc > 1e-12 ? 1.0 / sDisc : 0.0;
    const da_dd0 = 2.0 * d0, da_dd2 = 2.0 * d2;
    const db_dd0 = 2.0 * o0, db_dd2 = 2.0 * oz;
    const dt_da = (-t * 2.0 - 2.0 * c * invS) / (2.0 * a);
    const dt_db = (-1.0 + b * invS) / (2.0 * a);
    const dt_dd0 = dt_da * da_dd0 + dt_db * db_dd0;
    const dt_dd2 = dt_da * da_dd2 + dt_db * db_dd2;
    const denom = hx * hx + (hz + radMm) * (hz + radMm);
    const dpx_dhx = (radMm * (hz + radMm)) / denom;
    const dpx_dhz = (-radMm * hx) / denom;
    dpx_dd0 = dpx_dhx * (t + d0 * dt_dd0) + dpx_dhz * (d2 * dt_dd0);
    dpx_dd1 = 0.0;
    dpx_dd2 = dpx_dhx * (d0 * dt_dd2) + dpx_dhz * (t + d2 * dt_dd2);
    dpy_dd0 = d1 * dt_dd0;
    dpy_dd1 = t;
    dpy_dd2 = d1 * dt_dd2;
  }

  const exRaw = px - T2[0], eyRaw = pyMm - T2[1];
  const ex = Math.max(-350.0, Math.min(350.0, exRaw));
  const ey = Math.max(-350.0, Math.min(350.0, eyRaw));
  const { loss, grad } = smoothL1Mean([ex / scaleMm, ey / scaleMm], [0.0, 0.0], beta);
  const gPx = Math.abs(exRaw) <= 350.0 ? grad[0] / scaleMm : 0.0;
  const gPy = Math.abs(eyRaw) <= 350.0 ? grad[1] / scaleMm : 0.0;

  const gd0 = gPx * dpx_dd0 + gPy * dpy_dd0;
  const gd1 = gPx * dpx_dd1 + gPy * dpy_dd1;
  const gd2 = gPx * dpx_dd2 + gPy * dpy_dd2;
  // g_dc = Rs @ g_d
  const gdc0 = Rs9[0] * gd0 + Rs9[1] * gd1 + Rs9[2] * gd2;
  const gdc1 = Rs9[3] * gd0 + Rs9[4] * gd1 + Rs9[5] * gd2;
  const gdc2 = Rs9[6] * gd0 + Rs9[7] * gd1 + Rs9[8] * gd2;
  // g_dr = RN @ g_dc
  const gdr0 = RN9[0] * gdc0 + RN9[1] * gdc1 + RN9[2] * gdc2;
  const gdr1 = RN9[3] * gdc0 + RN9[4] * gdc1 + RN9[5] * gdc2;
  const gdr2 = RN9[6] * gdc0 + RN9[7] * gdc1 + RN9[8] * gdc2;

  const gpy2_0 = gdr0 * (sp * sy) + gdr1 * (-cp) + gdr2 * (sp * cy);
  const gpy2_1 = gdr0 * (-cp * cy) + gdr2 * (cp * sy);
  const g_p = gpy2_0 * (gl2[0] + 3.0 * c3_2[0] * p * p);
  const g_y = gpy2_1 * (gl2[1] + 3.0 * c3_2[1] * y * y);
  return { loss, predMm: [px, pyMm], gPy: new Float32Array([g_p, g_y]) };
}

// Parameter backward for 1-sample Linear & LayerNorm in `Landmark3StripRayHead` (`h_lm`, M = 1)
function linearBwdWB1(dY, X, O, I, gW, gb) {
  for (let o = 0; o < O; o++) {
    const g = dY[o];
    gb[o] += g;
    if (g === 0) continue;
    const wOff = o * I;
    for (let i = 0; i < I; i++) gW[wOff + i] += g * X[i];
  }
}

function layerNormBwdWB1(dY, xHat, D, gw, gb) {
  for (let d = 0; d < D; d++) {
    const g = dY[d];
    gb[d] += g;
    gw[d] += g * xHat[d];
  }
}

export const HEAD_PARAM_NAMES = [
  "h_lm.ln_both.weight", "h_lm.ln_both.bias",
  "h_lm.ln_R.weight", "h_lm.ln_R.bias",
  "h_lm.ln_L.weight", "h_lm.ln_L.bias",
  "h_lm.ln_g.weight", "h_lm.ln_g.bias",
  "h_lm.p_both.0.weight", "h_lm.p_both.0.bias",
  "h_lm.p_both.1.weight", "h_lm.p_both.1.bias",
  "h_lm.p_R.0.weight", "h_lm.p_R.0.bias",
  "h_lm.p_R.1.weight", "h_lm.p_R.1.bias",
  "h_lm.p_L.0.weight", "h_lm.p_L.0.bias",
  "h_lm.p_L.1.weight", "h_lm.p_L.1.bias",
  "h_lm.gate.0.weight", "h_lm.gate.0.bias",
  "h_lm.gate.2.weight", "h_lm.gate.2.bias",
  "h_lm.lin_skip.weight", "h_lm.lin_skip.bias",
  "h_lm.res_mlp.0.weight", "h_lm.res_mlp.0.bias",
  "h_lm.res_mlp.1.weight", "h_lm.res_mlp.1.bias",
  "h_lm.res_mlp.4.weight", "h_lm.res_mlp.4.bias",
  "h_lm.res_mlp.5.weight", "h_lm.res_mlp.5.bias",
  "h_lm.head_res.weight", "h_lm.head_res.bias",
];

export class BrowserSharedLoRATrainer {
  constructor(manifest, weightsBuffer, { rank = 4, alpha = 8.0, adaptHead = false, seed = 92, wasmBytes = null, frozen = null } = {}) {
    this.manifest = manifest;
    this.rank = rank;
    this.scale = alpha / rank;
    this.adaptHead = Boolean(adaptHead);
    this.eps = manifest.ln_eps || 1e-6;
    if (wasmBytes) attachWasmSgemm(wasmBytes, weightsBuffer);
    this.W = {};
    for (const t of manifest.tensors) {
      const arr = new Float32Array(weightsBuffer, t.byteOffset, t.length);
      if (wasmBytes) arr._wasmPtr = _wasmWBase + t.byteOffset;
      this.W[t.name] = arr;
    }
    this.lora = {};
    // SDK-only forward path. The original study/training code still constructs
    // all adapters and backward caches unless explicitly given frozen operators.
    this.frozen = frozen;
    if (frozen) {
      if (adaptHead) throw new Error('A frozen model cannot adapt the head');
      return;
    }
    this.grads = {};
    this.m1 = {};
    this.m2 = {};
    this.W0 = {};
    this.headGrads = {};
    this.headM1 = {};
    this.headM2 = {};
    this.stepNum = 0;

    if (this.adaptHead) {
      for (const hk of HEAD_PARAM_NAMES) {
        const src = this.W[hk];
        if (!src) throw new Error(`Missing head tensor ${hk} in FL manifest`);
        // Clone so in-place AdamW updates neither mutate shared weightsBuffer nor read stale _wasmPtr memory!
        this.W0[hk] = new Float32Array(src);
        this.W[hk] = new Float32Array(src);
        this.headGrads[hk] = new Float32Array(src.length);
        this.headM1[hk] = new Float32Array(src.length);
        this.headM2[hk] = new Float32Array(src.length);
      }
    }

    // Deterministic Kaiming-like init for A (matching PyTorch scale) and exact zeros for B
    let st = (seed >>> 0) || 1;
    const randU = () => {
      st = (Math.imul(1664525, st) + 1013904223) >>> 0;
      return st / 4294967296.0;
    };
    for (const sp of manifest.lora_specs) {
      const nA = rank * sp.in, nB = sp.out * rank;
      const A = new Float32Array(nA), B = new Float32Array(nB);
      const bound = Math.sqrt(1.0 / sp.in);
      for (let i = 0; i < nA; i++) A[i] = (randU() * 2.0 - 1.0) * bound;
      this.lora[`${sp.name}__A`] = A;
      this.lora[`${sp.name}__B`] = B;
      this.grads[`${sp.name}__A`] = new Float32Array(nA);
      this.grads[`${sp.name}__B`] = new Float32Array(nB);
      this.m1[`${sp.name}__A`] = new Float32Array(nA);
      this.m1[`${sp.name}__B`] = new Float32Array(nB);
      this.m2[`${sp.name}__A`] = new Float32Array(nA);
      this.m2[`${sp.name}__B`] = new Float32Array(nB);
    }
  }

  zeroGrad() {
    for (const k in this.grads) this.grads[k].fill(0.0);
    if (this.adaptHead) {
      for (const hk of HEAD_PARAM_NAMES) this.headGrads[hk].fill(0.0);
    }
  }

  resetToBaseWeights() {
    for (const k of Object.keys(this.lora)) {
      if (k.endsWith("__B")) this.lora[k].fill(0.0);
    }
    if (this.adaptHead) {
      for (const hk of HEAD_PARAM_NAMES) this.W[hk].set(this.W0[hk]);
    }
  }

  // Forward single sample tokens[72*256] -> tri-pool embeddings + cache for backward
  forwardTokensTriPool(tokens72x256) {
    const W = this.W, R = this.rank, sc = this.scale, eps = this.eps;
    const linear = this.frozen?.linear ?? loraLinearFwd;
    let x = tokens72x256;
    const blocks = [];
    for (let bi = 0; bi < 4; bi++) {
      const p = `sac.t${bi}_`;
      const ln1 = layerNormFwd(x, 72, 256, W[p + "ln1_w"], W[p + "ln1_b"], eps);
      const qkv = linear(ln1.Y, 72, 256, W[p + "qkv_w"], W[p + "qkv_b"], 768, this.lora[`t${bi}_qkv_w__A`], this.lora[`t${bi}_qkv_w__B`], R, sc);
      const attn = this.frozen ? { out: this.frozen.attention(qkv.Y) } : mhsaFwd(qkv.Y);
      const outP = linear(attn.out, 72, 256, W[p + "out_w"], W[p + "out_b"], 256, this.lora[`t${bi}_out_w__A`], this.lora[`t${bi}_out_w__B`], R, sc);
      const x1 = addArrays(x, outP.Y);
      const ln2 = layerNormFwd(x1, 72, 256, W[p + "ln2_w"], W[p + "ln2_b"], eps);
      const fc1 = this.frozen
        ? linear(ln2.Y, 72, 256, W[p + "fc1_w"], W[p + "fc1_b"], 512, { kind: 'gelu' })
        : loraLinearFwd(ln2.Y, 72, 256, W[p + "fc1_w"], W[p + "fc1_b"], 512, this.lora[`t${bi}_fc1_w__A`], this.lora[`t${bi}_fc1_w__B`], R, sc);
      const geluOut = this.frozen ? fc1.Y : applyGelu(fc1.Y, new Float32Array(72 * 512));
      const fc2 = linear(geluOut, 72, 512, W[p + "fc2_w"], W[p + "fc2_b"], 256, this.lora[`t${bi}_fc2_w__A`], this.lora[`t${bi}_fc2_w__B`], R, sc);
      const x2 = addArrays(x1, fc2.Y);
      if (!this.frozen) blocks.push({ x, ln1, qkv, attn, outP, x1, ln2, fc1, geluOut, fc2 });
      x = x2;
    }

    const finLn = layerNormFwd(x, 72, 256, W["sac.final_ln_w"], W["sac.final_ln_b"], eps);
    const poolKv = linear(finLn.Y, 72, 256, W["sac.pool_kv_w"], W["sac.pool_kv_b"], 512, this.lora["pool_kv_w__A"], this.lora["pool_kv_w__B"], R, sc);
    const branches = [];
    for (const tokIdx of [IDX_BOTH, IDX_R, IDX_L]) {
      const pa = poolAttnFwd(W["sac.pool_q"], poolKv.Y, tokIdx);
      const po = linear(pa.out, 1, 256, W["sac.pool_out_w"], W["sac.pool_out_b"], 256, this.lora["pool_out_w__A"], this.lora["pool_out_w__B"], R, sc);
      const pln = layerNormFwd(po.Y, 1, 256, W["sac.pool_ln_w"], W["sac.pool_ln_b"], eps);
      const dn = linear(pln.Y, 1, 256, W["sac.dense_w"], W["sac.dense_b"], 128, this.lora["dense_w__A"], this.lora["dense_w__B"], R, sc);
      const emb = new Float32Array(128);
      for (let i = 0; i < 128; i++) emb[i] = Math.tanh(dn.Y[i]);
      const cwLin = linearFwd(emb, 1, 128, W["sac.cal_w_w"], W["sac.cal_w_b"], 1)[0];
      const cw = 1.0 / (1.0 + Math.exp(-cwLin));
      branches.push({ tokIdx, pa, po, pln, dn, emb, cw });
    }
    return {
      eb: branches[0].emb, wb: branches[0].cw,
      er: branches[1].emb, wr: branches[1].cw,
      el: branches[2].emb, wl: branches[2].cw,
      cache: { blocks, finLn, poolKv, branches },
    };
  }

  backwardTokensTriPool(cache, gEb, gWb, gEr, gWr, gEl, gWl) {
    const W = this.W, R = this.rank, sc = this.scale;
    const dKv = new Float32Array(72 * 512);
    const gEmbs = [gEb, gEr, gEl];
    const gWs = [gWb, gWr, gWl];

    for (let k = 0; k < 3; k++) {
      const br = cache.branches[k];
      const dEmb = new Float32Array(gEmbs[k]);
      const gCwLin = gWs[k] * br.cw * (1.0 - br.cw);
      if (gCwLin !== 0) {
        const cwW = W["sac.cal_w_w"];
        for (let i = 0; i < 128; i++) dEmb[i] += gCwLin * cwW[i];
      }
      const dDnY = new Float32Array(128);
      for (let i = 0; i < 128; i++) dDnY[i] = dEmb[i] * (1.0 - br.emb[i] * br.emb[i]);
      const dPlnY = loraLinearBwd(dDnY, br.pln.Y, br.dn.Z, 1, 256, W["sac.dense_w"], 128, this.lora["dense_w__A"], this.lora["dense_w__B"], this.grads["dense_w__A"], this.grads["dense_w__B"], R, sc);
      const dPoY = layerNormBwdX(dPlnY, br.pln.xHat, br.pln.rstd, 1, 256, W["sac.pool_ln_w"]);
      const dPaOut = loraLinearBwd(dPoY, br.pa.out, br.po.Z, 1, 256, W["sac.pool_out_w"], 256, this.lora["pool_out_w__A"], this.lora["pool_out_w__B"], this.grads["pool_out_w__A"], this.grads["pool_out_w__B"], R, sc);
      poolAttnBwd(dPaOut, W["sac.pool_q"], cache.poolKv.Y, br.pa.probs, br.tokIdx, dKv);
    }

    const dFinLnY = loraLinearBwd(dKv, cache.finLn.Y, cache.poolKv.Z, 72, 256, W["sac.pool_kv_w"], 512, this.lora["pool_kv_w__A"], this.lora["pool_kv_w__B"], this.grads["pool_kv_w__A"], this.grads["pool_kv_w__B"], R, sc);
    let dX = layerNormBwdX(dFinLnY, cache.finLn.xHat, cache.finLn.rstd, 72, 256, W["sac.final_ln_w"]);

    for (let bi = 3; bi >= 0; bi--) {
      const b = cache.blocks[bi], p = `sac.t${bi}_`;
      const dGelu = loraLinearBwd(dX, b.geluOut, b.fc2.Z, 72, 512, W[p + "fc2_w"], 256, this.lora[`t${bi}_fc2_w__A`], this.lora[`t${bi}_fc2_w__B`], this.grads[`t${bi}_fc2_w__A`], this.grads[`t${bi}_fc2_w__B`], R, sc);
      const dFc1Y = new Float32Array(72 * 512);
      for (let i = 0; i < dFc1Y.length; i++) dFc1Y[i] = dGelu[i] * geluDeriv(b.fc1.Y[i]);
      const dLn2Y = loraLinearBwd(dFc1Y, b.ln2.Y, b.fc1.Z, 72, 256, W[p + "fc1_w"], 512, this.lora[`t${bi}_fc1_w__A`], this.lora[`t${bi}_fc1_w__B`], this.grads[`t${bi}_fc1_w__A`], this.grads[`t${bi}_fc1_w__B`], R, sc);
      const dX1 = addInplace(layerNormBwdX(dLn2Y, b.ln2.xHat, b.ln2.rstd, 72, 256, W[p + "ln2_w"]), dX);

      const dAttnOut = loraLinearBwd(dX1, b.attn.out, b.outP.Z, 72, 256, W[p + "out_w"], 256, this.lora[`t${bi}_out_w__A`], this.lora[`t${bi}_out_w__B`], this.grads[`t${bi}_out_w__A`], this.grads[`t${bi}_out_w__B`], R, sc);
      const dQkv = mhsaBwd(dAttnOut, b.qkv.Y, b.attn.probs);
      const dLn1Y = loraLinearBwd(dQkv, b.ln1.Y, b.qkv.Z, 72, 256, W[p + "qkv_w"], 768, this.lora[`t${bi}_qkv_w__A`], this.lora[`t${bi}_qkv_w__B`], this.grads[`t${bi}_qkv_w__A`], this.grads[`t${bi}_qkv_w__B`], R, sc);
      dX = addInplace(layerNormBwdX(dLn1Y, b.ln1.xHat, b.ln1.rstd, 72, 256, W[p + "ln1_w"]), dX1);
    }
    return dX;
  }

  // Frozen Landmark3StripRayHead (`h_lm`) Forward + Backward (eval mode, nn.LayerNorm eps=1e-5)
  lmHeadFwdBwd(eb, wb, er, wr, el, wl, geom56, cues7, gPyOut = null) {
    const W = this.W, epsH = 1e-5;
    const lnB = layerNormFwd(eb, 1, 128, W["h_lm.ln_both.weight"], W["h_lm.ln_both.bias"], epsH);
    const lnR = layerNormFwd(er, 1, 128, W["h_lm.ln_R.weight"], W["h_lm.ln_R.bias"], epsH);
    const lnL = layerNormFwd(el, 1, 128, W["h_lm.ln_L.weight"], W["h_lm.ln_L.bias"], epsH);
    const lnG = layerNormFwd(geom56, 1, 56, W["h_lm.ln_g.weight"], W["h_lm.ln_g.bias"], epsH);

    const w3 = [wb, wr, wl];
    const logw = new Float32Array([Math.log(Math.max(wb, 1e-4)), Math.log(Math.max(wr, 1e-4)), Math.log(Math.max(wl, 1e-4))]);
    const gIn = new Float32Array(10);
    gIn.set(logw, 0); gIn.set(cues7, 3);
    const g0 = linearFwd(gIn, 1, 10, W["h_lm.gate.0.weight"], W["h_lm.gate.0.bias"], 32);
    const g0s = new Float32Array(32); for (let i = 0; i < 32; i++) g0s[i] = siluVal(g0[i]);
    const gLog = linearFwd(g0s, 1, 32, W["h_lm.gate.2.weight"], W["h_lm.gate.2.bias"], 3);
    const mx = Math.max(gLog[0], gLog[1], gLog[2]);
    const ex = [Math.exp(gLog[0] - mx), Math.exp(gLog[1] - mx), Math.exp(gLog[2] - mx)];
    const exS = ex[0] + ex[1] + ex[2];
    const alpha = [ex[0] / exS, ex[1] / exS, ex[2] / exS];

    const proj = (x, nm) => {
      const l = linearFwd(x, 1, 128, W[`h_lm.${nm}.0.weight`], W[`h_lm.${nm}.0.bias`], 80);
      const ln = layerNormFwd(l, 1, 80, W[`h_lm.${nm}.1.weight`], W[`h_lm.${nm}.1.bias`], epsH);
      const s = new Float32Array(80); for (let i = 0; i < 80; i++) s[i] = siluVal(ln.Y[i]);
      return { l, ln, s };
    };
    const pb = proj(lnB.Y, "p_both"), pr = proj(lnR.Y, "p_R"), pl = proj(lnL.Y, "p_L");
    const hFused = new Float32Array(80);
    for (let i = 0; i < 80; i++) hFused[i] = alpha[0] * pb.s[i] + alpha[1] * pr.s[i] + alpha[2] * pl.s[i];

    const mIn = new Float32Array(80 + 56 + 3 + 7);
    mIn.set(hFused, 0); mIn.set(lnG.Y, 80); mIn.set(logw, 136); mIn.set(cues7, 139);
    const m0 = linearFwd(mIn, 1, 146, W["h_lm.res_mlp.0.weight"], W["h_lm.res_mlp.0.bias"], 128);
    const m0ln = layerNormFwd(m0, 1, 128, W["h_lm.res_mlp.1.weight"], W["h_lm.res_mlp.1.bias"], epsH);
    const m0s = new Float32Array(128); for (let i = 0; i < 128; i++) m0s[i] = siluVal(m0ln.Y[i]);
    const m4 = linearFwd(m0s, 1, 128, W["h_lm.res_mlp.4.weight"], W["h_lm.res_mlp.4.bias"], 64);
    const m4ln = layerNormFwd(m4, 1, 64, W["h_lm.res_mlp.5.weight"], W["h_lm.res_mlp.5.bias"], epsH);
    const hr = new Float32Array(64); for (let i = 0; i < 64; i++) hr[i] = siluVal(m4ln.Y[i]);

    const resLin = linearFwd(hr, 1, 64, W["h_lm.head_res.weight"], W["h_lm.head_res.bias"], 2);
    const resT = [Math.tanh(resLin[0]), Math.tanh(resLin[1])];
    const skipIn = new Float32Array(184); skipIn.set(lnB.Y, 0); skipIn.set(lnG.Y, 128);
    const skip = linearFwd(skipIn, 1, 184, W["h_lm.lin_skip.weight"], W["h_lm.lin_skip.bias"], 2);
    const py = new Float32Array([skip[0] + 0.45 * resT[0], skip[1] + 0.45 * resT[1]]);
    if (!gPyOut) return { py, hr };

    // Backward through h_lm -> (gEb, gWb, gEr, gWr, gEl, gWl) + optional h_lm param grads
    const HG = this.adaptHead ? this.headGrads : null;
    const dSkipIn = linearBwdX(gPyOut, 1, 2, W["h_lm.lin_skip.weight"], 184);
    const dResLin = new Float32Array([gPyOut[0] * 0.45 * (1.0 - resT[0] * resT[0]), gPyOut[1] * 0.45 * (1.0 - resT[1] * resT[1])]);
    const dHr = linearBwdX(dResLin, 1, 2, W["h_lm.head_res.weight"], 64);
    const dM4lnY = new Float32Array(64); for (let i = 0; i < 64; i++) dM4lnY[i] = dHr[i] * siluDeriv(m4ln.Y[i]);
    const dM4 = layerNormBwdX(dM4lnY, m4ln.xHat, m4ln.rstd, 1, 64, W["h_lm.res_mlp.5.weight"]);
    const dM0s = linearBwdX(dM4, 1, 64, W["h_lm.res_mlp.4.weight"], 128);
    const dM0lnY = new Float32Array(128); for (let i = 0; i < 128; i++) dM0lnY[i] = dM0s[i] * siluDeriv(m0ln.Y[i]);
    const dM0 = layerNormBwdX(dM0lnY, m0ln.xHat, m0ln.rstd, 1, 128, W["h_lm.res_mlp.1.weight"]);
    const dMIn = linearBwdX(dM0, 1, 128, W["h_lm.res_mlp.0.weight"], 146);

    if (HG) {
      linearBwdWB1(gPyOut, skipIn, 2, 184, HG["h_lm.lin_skip.weight"], HG["h_lm.lin_skip.bias"]);
      linearBwdWB1(dResLin, hr, 2, 64, HG["h_lm.head_res.weight"], HG["h_lm.head_res.bias"]);
      layerNormBwdWB1(dM4lnY, m4ln.xHat, 64, HG["h_lm.res_mlp.5.weight"], HG["h_lm.res_mlp.5.bias"]);
      linearBwdWB1(dM4, m0s, 64, 128, HG["h_lm.res_mlp.4.weight"], HG["h_lm.res_mlp.4.bias"]);
      layerNormBwdWB1(dM0lnY, m0ln.xHat, 128, HG["h_lm.res_mlp.1.weight"], HG["h_lm.res_mlp.1.bias"]);
      linearBwdWB1(dM0, mIn, 128, 146, HG["h_lm.res_mlp.0.weight"], HG["h_lm.res_mlp.0.bias"]);
    }

    const dHF = dMIn.subarray(0, 80);
    const dLogW = new Float32Array([dMIn[136], dMIn[137], dMIn[138]]);
    const dAlpha = [0, 0, 0];
    const dPs = [new Float32Array(80), new Float32Array(80), new Float32Array(80)];
    const psArr = [pb.s, pr.s, pl.s];
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < 80; i++) {
        dAlpha[k] += dHF[i] * psArr[k][i];
        dPs[k][i] = dHF[i] * alpha[k];
      }
    }
    const dotA = alpha[0] * dAlpha[0] + alpha[1] * dAlpha[1] + alpha[2] * dAlpha[2];
    const dGLog = new Float32Array([alpha[0] * (dAlpha[0] - dotA), alpha[1] * (dAlpha[1] - dotA), alpha[2] * (dAlpha[2] - dotA)]);
    const dG0s = linearBwdX(dGLog, 1, 3, W["h_lm.gate.2.weight"], 32);
    const dG0 = new Float32Array(32); for (let i = 0; i < 32; i++) dG0[i] = dG0s[i] * siluDeriv(g0[i]);
    const dGIn = linearBwdX(dG0, 1, 32, W["h_lm.gate.0.weight"], 10);
    for (let k = 0; k < 3; k++) dLogW[k] += dGIn[k];

    if (HG) {
      linearBwdWB1(dGLog, g0s, 3, 32, HG["h_lm.gate.2.weight"], HG["h_lm.gate.2.bias"]);
      linearBwdWB1(dG0, gIn, 32, 10, HG["h_lm.gate.0.weight"], HG["h_lm.gate.0.bias"]);
    }

    const projBwd = (dS, prObj, xIn, nm) => {
      const dLnY = new Float32Array(80); for (let i = 0; i < 80; i++) dLnY[i] = dS[i] * siluDeriv(prObj.ln.Y[i]);
      const dL = layerNormBwdX(dLnY, prObj.ln.xHat, prObj.ln.rstd, 1, 80, W[`h_lm.${nm}.1.weight`]);
      if (HG) {
        layerNormBwdWB1(dLnY, prObj.ln.xHat, 80, HG[`h_lm.${nm}.1.weight`], HG[`h_lm.${nm}.1.bias`]);
        linearBwdWB1(dL, xIn, 80, 128, HG[`h_lm.${nm}.0.weight`], HG[`h_lm.${nm}.0.bias`]);
      }
      return linearBwdX(dL, 1, 80, W[`h_lm.${nm}.0.weight`], 128);
    };
    const dLnBY = addInplace(projBwd(dPs[0], pb, lnB.Y, "p_both"), dSkipIn.subarray(0, 128));
    const dLnRY = projBwd(dPs[1], pr, lnR.Y, "p_R");
    const dLnLY = projBwd(dPs[2], pl, lnL.Y, "p_L");
    if (HG) {
      layerNormBwdWB1(dLnBY, lnB.xHat, 128, HG["h_lm.ln_both.weight"], HG["h_lm.ln_both.bias"]);
      layerNormBwdWB1(dLnRY, lnR.xHat, 128, HG["h_lm.ln_R.weight"], HG["h_lm.ln_R.bias"]);
      layerNormBwdWB1(dLnLY, lnL.xHat, 128, HG["h_lm.ln_L.weight"], HG["h_lm.ln_L.bias"]);
      const dLnGY = new Float32Array(56);
      for (let i = 0; i < 56; i++) dLnGY[i] = dMIn[80 + i] + dSkipIn[128 + i];
      layerNormBwdWB1(dLnGY, lnG.xHat, 56, HG["h_lm.ln_g.weight"], HG["h_lm.ln_g.bias"]);
    }
    const gEb = layerNormBwdX(dLnBY, lnB.xHat, lnB.rstd, 1, 128, W["h_lm.ln_both.weight"]);
    const gEr = layerNormBwdX(dLnRY, lnR.xHat, lnR.rstd, 1, 128, W["h_lm.ln_R.weight"]);
    const gEl = layerNormBwdX(dLnLY, lnL.xHat, lnL.rstd, 1, 128, W["h_lm.ln_L.weight"]);
    const gWb = w3[0] > 1e-4 ? dLogW[0] / w3[0] : 0.0;
    const gWr = w3[1] > 1e-4 ? dLogW[1] / w3[1] : 0.0;
    const gWl = w3[2] > 1e-4 ? dLogW[2] / w3[2] : 0.0;
    return { py, hr, gEb, gWb, gEr, gWr, gEl, gWl };
  }

  // Forward single sample early CNN feature `earlyNchw[128*9*36]` -> Stage-3 Conv LoRA -> Transformer LoRA -> Tri-Pool!
  forwardEarlyCnnTriPool(earlyNchw) {
    const W = this.W, eps = this.eps;
    const H = 9, Wd = 36, M = H * Wd; // 324 spatial pixels
    // Convert frozen NCHW (128, 9, 36) -> NHWC (324, 128) once
    const x0 = new Float32Array(M * 128);
    for (let c = 0; c < 128; c++) {
      const cOff = c * M;
      for (let p = 0; p < M; p++) x0[p * 128 + c] = earlyNchw[cOff + p];
    }

    // One schedule for training and inference. Only training needs the
    // pre-activation, columns and normalization cache after each operation.
    const conv = (columns, name, norm, activate, residual = null, rows = M) => {
      const weights = W[`sac.${name}_w`], inputs = weights.length / 256;
      const w = W[`sac.ln_${norm}_w`], b = W[`sac.ln_${norm}_b`];
      if (this.frozen) {
        const values = columns.subarray(0, rows * inputs);
        return this.frozen.linear(values, rows, inputs, weights, null, 256,
          { kind: 'conv', w, b, eps, activate, residual: residual?.subarray(0, rows * 256) });
      }
      const projection = loraLinearFwd(columns, M, inputs, weights, null, 256,
        this.lora[`${name}_w__A`], this.lora[`${name}_w__B`], this.rank, this.scale);
      const ln = layerNormFwd(projection.Y, M, 256, w, b, eps);
      const sum = residual ? addArrays(ln.Y, residual) : ln.Y;
      return { Y: activate ? relu(sum, new Float32Array(sum.length)) : sum, projection, ln, sum };
    };
    const skip = conv(x0, 'stage3_b0_sk', 62, false);
    const col0 = im2col3x3Nhwc(x0, H, Wd, 128, !!this.frozen);
    const c1 = conv(col0, 'stage3_b0_c1', 59, true);
    const col1 = im2col3x3Nhwc(c1.Y, H, Wd, 256, !!this.frozen);
    const c2 = conv(col1, 'stage3_b0_c2', 66, true, skip.Y);
    const col2 = im2col3x3Nhwc(c2.Y, H, Wd, 256, !!this.frozen);
    const b1c1 = conv(col2, 'stage3_b1_c1', 72, true);
    // The last 2×2 pool uses only 8 output rows. Still construct the full
    // 9-row input neighborhood: the ninth input row contributes to the eighth.
    const col3 = im2col3x3Nhwc(b1c1.Y, H, Wd, 256, !!this.frozen);
    const pooledHeight = this.frozen ? H - (H % 2) : H;
    const b1c2 = conv(col3, 'stage3_b1_c2', 77, true, c2.Y, pooledHeight * Wd);
    const mp = maxPool2x2NhwcFwd(b1c2.Y, pooledHeight, Wd, 256);
    const posEmb = W["sac.pos_emb"];
    const tok = new Float32Array(72 * 256);
    for (let i = 0; i < tok.length; i++) tok[i] = mp.out[i] + posEmb[i];

    const tri = this.forwardTokensTriPool(tok);
    if (this.frozen) return tri;
    return {
      ...tri,
      s3Cache: { x0, skConv: skip.projection, skLn: skip.ln, col0, c1Conv: c1.projection, c1Ln: c1.ln,
        col1, c2Conv: c2.projection, c2Ln: c2.ln, b0Sum: c2.sum, col2, b1c1: b1c1.projection, b1c1Ln: b1c1.ln,
        col3, b1c2: b1c2.projection, b1c2Ln: b1c2.ln, b1Sum: b1c2.sum, mp, transCache: tri.cache },
    };
  }

  backwardEarlyCnnTriPool(s3c, gEb, gWb, gEr, gWr, gEl, gWl) {
    const W = this.W, R = this.rank, sc = this.scale;
    const H = 9, Wd = 36, M = H * Wd;
    const dTok = this.backwardTokensTriPool(s3c.transCache, gEb, gWb, gEr, gWr, gEl, gWl);

    const dX2 = maxPool2x2NhwcBwd(dTok, s3c.mp.argIdx, H, Wd, 256);
    const dB1Sum = new Float32Array(M * 256);
    for (let i = 0; i < dB1Sum.length; i++) dB1Sum[i] = s3c.b1Sum[i] > 0 ? dX2[i] : 0.0;

    const dB1c2Conv = layerNormBwdX(dB1Sum, s3c.b1c2Ln.xHat, s3c.b1c2Ln.rstd, M, 256, W["sac.ln_77_w"]);
    const dCol3 = loraLinearBwd(dB1c2Conv, s3c.col3, s3c.b1c2.Z, M, 2304, W["sac.stage3_b1_c2_w"], 256, this.lora["stage3_b1_c2_w__A"], this.lora["stage3_b1_c2_w__B"], this.grads["stage3_b1_c2_w__A"], this.grads["stage3_b1_c2_w__B"], R, sc);
    const dH2 = col2im3x3Nhwc(dCol3, H, Wd, 256);
    const dB1c1LnY = new Float32Array(M * 256);
    for (let i = 0; i < dB1c1LnY.length; i++) dB1c1LnY[i] = s3c.b1c1Ln.Y[i] > 0 ? dH2[i] : 0.0;
    const dB1c1Conv = layerNormBwdX(dB1c1LnY, s3c.b1c1Ln.xHat, s3c.b1c1Ln.rstd, M, 256, W["sac.ln_72_w"]);
    const dCol2 = loraLinearBwd(dB1c1Conv, s3c.col2, s3c.b1c1.Z, M, 2304, W["sac.stage3_b1_c1_w"], 256, this.lora["stage3_b1_c1_w__A"], this.lora["stage3_b1_c1_w__B"], this.grads["stage3_b1_c1_w__A"], this.grads["stage3_b1_c1_w__B"], R, sc);
    const dX1 = addInplace(col2im3x3Nhwc(dCol2, H, Wd, 256), dB1Sum);

    const dB0Sum = new Float32Array(M * 256);
    for (let i = 0; i < dB0Sum.length; i++) dB0Sum[i] = s3c.b0Sum[i] > 0 ? dX1[i] : 0.0;

    // Skip branch (frozen x0 -> only need LoRA A/B grads!)
    const dSkConv = layerNormBwdX(dB0Sum, s3c.skLn.xHat, s3c.skLn.rstd, M, 256, W["sac.ln_62_w"]);
    loraLinearBwdParamsOnly(dSkConv, s3c.x0, s3c.skConv.Z, M, 128, 256, this.lora["stage3_b0_sk_w__B"], this.grads["stage3_b0_sk_w__A"], this.grads["stage3_b0_sk_w__B"], R, sc);

    // Main branch c2 -> c1 (frozen x0 -> skip linearBwdX on c1!)
    const dC2Conv = layerNormBwdX(dB0Sum, s3c.c2Ln.xHat, s3c.c2Ln.rstd, M, 256, W["sac.ln_66_w"]);
    const dCol1 = loraLinearBwd(dC2Conv, s3c.col1, s3c.c2Conv.Z, M, 2304, W["sac.stage3_b0_c2_w"], 256, this.lora["stage3_b0_c2_w__A"], this.lora["stage3_b0_c2_w__B"], this.grads["stage3_b0_c2_w__A"], this.grads["stage3_b0_c2_w__B"], R, sc);
    const dH1 = col2im3x3Nhwc(dCol1, H, Wd, 256);
    const dC1LnY = new Float32Array(M * 256);
    for (let i = 0; i < dC1LnY.length; i++) dC1LnY[i] = s3c.c1Ln.Y[i] > 0 ? dH1[i] : 0.0;
    const dC1Conv = layerNormBwdX(dC1LnY, s3c.c1Ln.xHat, s3c.c1Ln.rstd, M, 256, W["sac.ln_59_w"]);
    loraLinearBwdParamsOnly(dC1Conv, s3c.col0, s3c.c1Conv.Z, M, 1152, 256, this.lora["stage3_b0_c1_w__B"], this.grads["stage3_b0_c1_w__A"], this.grads["stage3_b0_c1_w__B"], R, sc);
  }

  // Compute loss & accumulate gradients for ONE sample from Early CNN (`183 KB` Stage3+Trans LoRA!)
  computeSampleLMEarly(earlyNchw, geom56, cues7, RN9, cen3, T2, pyStar2, phys, weight = 1.0) {
    const tri = this.forwardEarlyCnnTriPool(earlyNchw);
    const hd0 = this.lmHeadFwdBwd(tri.eb, tri.wb, tri.er, tri.wr, tri.el, tri.wl, geom56, cues7, null);
    const geo = geoPredictLockedFwdBwd(hd0.py, RN9, cen3, phys.Rs9, phys.tScr3, phys.sc, phys.off2, phys.gl2, phys.c3_2, phys.radMm, T2, phys.scaleMm, 0.14);
    const ang = smoothL1Mean(hd0.py, pyStar2, 0.015);
    const gPy = new Float32Array([weight * (geo.gPy[0] + 0.50 * ang.grad[0]), weight * (geo.gPy[1] + 0.50 * ang.grad[1])]);
    const hd = this.lmHeadFwdBwd(tri.eb, tri.wb, tri.er, tri.wr, tri.el, tri.wl, geom56, cues7, gPy);
    this.backwardEarlyCnnTriPool(tri.s3Cache, hd.gEb, hd.gWb, hd.gEr, hd.gWr, hd.gEl, hd.gWl);
    return { loss: geo.loss + 0.50 * ang.loss, py: hd0.py, predMm: geo.predMm };
  }

  // Compute loss & accumulate gradients for ONE sample (LM-only, Trans-only `109 KB` mode)
  computeSampleLM(tokens72x256, geom56, cues7, RN9, cen3, T2, pyStar2, phys, weight = 1.0) {
    const tri = this.forwardTokensTriPool(tokens72x256);
    const hd0 = this.lmHeadFwdBwd(tri.eb, tri.wb, tri.er, tri.wr, tri.el, tri.wl, geom56, cues7, null);
    const geo = geoPredictLockedFwdBwd(hd0.py, RN9, cen3, phys.Rs9, phys.tScr3, phys.sc, phys.off2, phys.gl2, phys.c3_2, phys.radMm, T2, phys.scaleMm, 0.14);
    const ang = smoothL1Mean(hd0.py, pyStar2, 0.015);
    const gPy = new Float32Array([weight * (geo.gPy[0] + 0.50 * ang.grad[0]), weight * (geo.gPy[1] + 0.50 * ang.grad[1])]);
    const hd = this.lmHeadFwdBwd(tri.eb, tri.wb, tri.er, tri.wr, tri.el, tri.wl, geom56, cues7, gPy);
    this.backwardTokensTriPool(tri.cache, hd.gEb, hd.gWb, hd.gEr, hd.gWr, hd.gEl, hd.gWl);
    return { loss: geo.loss + 0.50 * ang.loss, py: hd0.py, predMm: geo.predMm };
  }

  // Exact PyTorch AdamW step + L2 LoRA regularization (+ optional L2-SP on `h_lm`) + global grad norm clipping
  adamWStep({
    lr = 1e-3,
    headLrScale = 0.5,
    beta1 = 0.9,
    beta2 = 0.999,
    eps = 1e-8,
    weightDecay = 2e-2,
    headWeightDecay = 1e-2,
    l2Reg = 0.8,
    headL2Reg = 8.0,
    clipNorm = 1.5,
  } = {}) {
    const keys = Object.keys(this.lora);
    const nKeys = keys.length;
    // Add l2Reg * mean_over_tensors(mean(p^2)) gradient before clipping (exact match to PyTorch!)
    let sqNorm = 0.0;
    for (const k of keys) {
      const p = this.lora[k], g = this.grads[k];
      const coef = (2.0 * l2Reg) / (nKeys * p.length);
      for (let i = 0; i < p.length; i++) {
        const gi = g[i] + coef * p[i];
        g[i] = gi;
        sqNorm += gi * gi;
      }
    }
    if (this.adaptHead) {
      const nH = HEAD_PARAM_NAMES.length;
      for (const hk of HEAD_PARAM_NAMES) {
        const p = this.W[hk], p0 = this.W0[hk], g = this.headGrads[hk];
        const coef = (2.0 * headL2Reg) / (nH * p.length);
        for (let i = 0; i < p.length; i++) {
          const gi = g[i] + coef * (p[i] - p0[i]);
          g[i] = gi;
          sqNorm += gi * gi;
        }
      }
    }
    const gNorm = Math.sqrt(sqNorm);
    const clipScale = gNorm > clipNorm ? clipNorm / (gNorm + 1e-6) : 1.0;

    this.stepNum += 1;
    const bc1 = 1.0 - Math.pow(beta1, this.stepNum);
    const bc2 = 1.0 - Math.pow(beta2, this.stepNum);
    const decay = 1.0 - lr * weightDecay;

    for (const k of keys) {
      const p = this.lora[k], g = this.grads[k], m1 = this.m1[k], m2 = this.m2[k];
      for (let i = 0; i < p.length; i++) {
        const gi = g[i] * clipScale;
        const n1 = beta1 * m1[i] + (1.0 - beta1) * gi;
        const n2 = beta2 * m2[i] + (1.0 - beta2) * gi * gi;
        m1[i] = n1; m2[i] = n2;
        p[i] = p[i] * decay - (lr * (n1 / bc1)) / (Math.sqrt(n2 / bc2) + eps);
      }
    }
    if (this.adaptHead) {
      const hLr = lr * headLrScale;
      const hDecay = 1.0 - hLr * headWeightDecay;
      for (const hk of HEAD_PARAM_NAMES) {
        const p = this.W[hk], g = this.headGrads[hk], m1 = this.headM1[hk], m2 = this.headM2[hk];
        for (let i = 0; i < p.length; i++) {
          const gi = g[i] * clipScale;
          const n1 = beta1 * m1[i] + (1.0 - beta1) * gi;
          const n2 = beta2 * m2[i] + (1.0 - beta2) * gi * gi;
          m1[i] = n1; m2[i] = n2;
          p[i] = p[i] * hDecay - (hLr * (n1 / bc1)) / (Math.sqrt(n2 / bc2) + eps);
        }
      }
    }
    return gNorm;
  }

  // Export canonical little-endian IEEE-754 FP16 binary delta (`109 KB`, `183 KB`, `366 KB`, or `484.61 KB` = 496,238 B with r=8 + h_lm)!
  exportFp16Bytes() {
    const loraParams = this.manifest.lora_specs.reduce((s, sp) => s + this.rank * sp.in + sp.out * this.rank, 0);
    const headParams = this.adaptHead ? HEAD_PARAM_NAMES.reduce((s, hk) => s + this.W[hk].length, 0) : 0;
    const buf = new ArrayBuffer((loraParams + headParams) * 2);
    const view = new DataView(buf);
    let off = 0;
    for (const sp of this.manifest.lora_specs) {
      for (const arr of [this.lora[`${sp.name}__A`], this.lora[`${sp.name}__B`]]) {
        for (let i = 0; i < arr.length; i++) {
          view.setUint16(off, float32ToFloat16(arr[i]), true);
          off += 2;
        }
      }
    }
    if (this.adaptHead) {
      for (const hk of HEAD_PARAM_NAMES) {
        const p = this.W[hk], p0 = this.W0[hk];
        for (let i = 0; i < p.length; i++) {
          view.setUint16(off, float32ToFloat16(p[i] - p0[i]), true);
          off += 2;
        }
      }
    }
    return new Uint8Array(buf);
  }
}
