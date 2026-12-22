// Wave 6 forward math. Array writes, accumulator precision and operation order
// are part of the model: compare against the frozen reference before changing.

const INV_SQRT2 = 1.0 / Math.sqrt(2.0);
const ATTN_SCALE = 1.0 / Math.sqrt(32.0);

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

export function applyGelu(input, output = input) {
  for (let i = 0; i < input.length; i++) output[i] = geluVal(input[i]);
  return output;
}

export function siluVal(x) {
  return x / (1.0 + Math.exp(-x));
}

export function normalize(input, width, scale, bias, eps) {
  const output = new Float32Array(input.length);
  normalizeRows(input, input.length / width, width, scale, bias, eps, output);
  return output;
}

// An output row depends only on its own channels. The statistics must be
// complete before writing the first value, since Y can alias X in inference.
function normalizeRows(X, M, D, w, b, eps, Y) {
  for (let m = 0; m < M; m++) {
    const off = m * D;
    let mean = 0.0;
    for (let d = 0; d < D; d++) mean += X[off + d];
    mean /= D;
    let v = 0.0;
    for (let d = 0; d < D; d++) { const t = X[off + d] - mean; v += t * t; }
    const rs = 1.0 / Math.sqrt(v / D + eps);
    for (let d = 0; d < D; d++) {
      const xh = (X[off + d] - mean) * rs;
      Y[off + d] = xh * w[d] + b[d];
    }
  }
}

function relu(input, output) {
  for (let i = 0; i < input.length; i++) output[i] = input[i] > 0 ? input[i] : 0;
  return output;
}

export function finishConv(tile, w, b, eps, activate, residual) {
  normalizeRows(tile, tile.length / w.length, w.length, w, b, eps, tile);
  // Keep the two Float32 rounding boundaries before the rectifier.
  if (residual) addInplace(tile, residual);
  if (activate) relu(tile, tile);
}

function addInplace(a, b) {
  for (let i = 0; i < a.length; i++) a[i] += b[i];
  return a;
}

export function addArrays(a, b) {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] + b[i];
  return out;
}

// Split queries only. Every row still attends to all 72 keys in the same order.
export function attentionRows(qkv, from, until) {
  const T = 72, H = 8, Dh = 32;
  const out = new Float32Array((until - from) * 256);
  const probs = new Float32Array(T);
  for (let h = 0; h < H; h++) {
    const qBase = h * Dh, kBase = 256 + h * Dh, vBase = 512 + h * Dh;
    for (let i = from; i < until; i++) {
      const qiOff = i * 768 + qBase;
      const pRow = 0;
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

const IDX_BOTH = Array.from({ length: 72 }, (_, i) => i);
const IDX_R = [];
const IDX_L = [];
for (let r = 0; r < 4; r++) {
  for (let c = 0; c < 9; c++) IDX_R.push(r * 18 + c);
  for (let c = 9; c < 18; c++) IDX_L.push(r * 18 + c);
}

function poolAttention(poolQ, kv, tokIdx) {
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
  return out;
}

export function poolEyes(query, keys) {
  return [IDX_BOTH, IDX_R, IDX_L].map(indices => poolAttention(query, keys, indices));
}

export function maxPool(X, H, W, C) {
  const oH = H >> 1, oW = W >> 1;
  const out = new Float32Array(oH * oW * C);
  for (let y = 0; y < oH; y++) {
    for (let x = 0; x < oW; x++) {
      const oBase = (y * oW + x) * C;
      const i00 = ((2 * y) * W + (2 * x)) * C;
      const i01 = ((2 * y) * W + (2 * x + 1)) * C;
      const i10 = ((2 * y + 1) * W + (2 * x)) * C;
      const i11 = ((2 * y + 1) * W + (2 * x + 1)) * C;
      for (let c = 0; c < C; c++) {
        let bestV = X[i00 + c];
        if (X[i01 + c] > bestV) { bestV = X[i01 + c]; }
        if (X[i10 + c] > bestV) { bestV = X[i10 + c]; }
        if (X[i11 + c] > bestV) { bestV = X[i11 + c]; }
        out[oBase + c] = bestV;
      }
    }
  }
  return out;
}
