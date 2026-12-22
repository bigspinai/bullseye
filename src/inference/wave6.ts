import { addArrays, maxPool, normalize, poolEyes, siluVal } from './operators.js';
import type { Activation, Arena, Operators } from './simd.js';

export interface Embeddings {
  eb: Float32Array; wb: number;
  er: Float32Array; wr: number;
  el: Float32Array; wl: number;
}
interface Layout {
  ln_eps?: number;
  tensors: { name: string; byteOffset: number; length: number }[];
}

/** Forward-only Wave 6. The numerical checks cover intermediates, not just
 * the final point. Float32 assignments and reduction order are deliberate. */
export function wave6(layout: Layout, weights: ArrayBufferLike, arena: Arena, ops: Operators) {
  const tensors = new Map<string, Float32Array>();
  for (const { name, byteOffset, length } of layout.tensors) {
    if (tensors.has(name)) throw new Error(`Repeated Wave 6 tensor: ${name}`);
    tensors.set(name, new Float32Array(weights, byteOffset, length));
  }
  function tensor(name: string) {
    const value = tensors.get(name);
    if (!value) throw new Error(`Missing Wave 6 tensor: ${name}`);
    return value;
  }
  const eps = layout.ln_eps || 1e-6;
  const norm = (input: Float32Array, name: string) => {
    const w = tensor(`sac.${name}_w`);
    return normalize(input, w.length, w, tensor(`sac.${name}_b`), eps);
  };
  function project(input: Float32Array, rows: number, name: string, activation?: Activation) {
    const bias = tensor(`sac.${name}_b`);
    return ops.linear(input, rows, input.length / rows, tensor(`sac.${name}_w`), bias, bias.length, activation);
  }

  function encode(early: Float32Array): Embeddings {
    const height = 9, width = 36, pixels = height * width;
    if (early.length !== pixels * 128) throw new Error('Unexpected early CNN features');
    const input = new Float32Array(early.length);
    for (let c = 0; c < 128; c++) for (let p = 0; p < pixels; p++) input[p * 128 + c] = early[c * pixels + p]!;

    // Both convolutions read all nine input rows. Only the final output can
    // omit row nine, because it never enters the 2×2 pooling grid.
    function conv(columns: Float32Array, name: string, layer: number, activate: boolean,
      residual?: Float32Array, rows = pixels) {
      const matrix = tensor(`sac.stage3_${name}_w`), channels = matrix.length / 256;
      return ops.linear(columns.subarray(0, rows * channels), rows, channels, matrix, null, 256, {
        kind: 'conv', w: tensor(`sac.ln_${layer}_w`), b: tensor(`sac.ln_${layer}_b`), eps, activate,
        ...(residual && { residual: residual.subarray(0, rows * 256) }),
      });
    }
    const columns = (x: Float32Array) => arena.columns(x, height, width, x.length / pixels);
    const skip = conv(input, 'b0_sk', 62, false);
    const first = conv(columns(input), 'b0_c1', 59, true);
    const block = conv(columns(first), 'b0_c2', 66, true, skip);
    const second = conv(columns(block), 'b1_c1', 72, true);
    const last = conv(columns(second), 'b1_c2', 77, true, block, 8 * width);
    let x = addArrays(maxPool(last, 8, width, 256), tensor('sac.pos_emb'));
    for (let i = 0; i < 4; i++) {
      const prefix = `t${i}_`;
      const qkv = project(norm(x, prefix + 'ln1'), 72, prefix + 'qkv');
      const residual = addArrays(x, project(ops.attention(qkv), 72, prefix + 'out'));
      const hidden = project(norm(residual, prefix + 'ln2'), 72, prefix + 'fc1', { kind: 'gelu' });
      x = addArrays(residual, project(hidden, 72, prefix + 'fc2'));
    }
    const keys = project(norm(x, 'final_ln'), 72, 'pool_kv');
    function branch(pooled: Float32Array) {
      const dense = project(norm(project(pooled, 1, 'pool_out'), 'pool_ln'), 1, 'dense');
      const embedding = dense.map(value => Math.tanh(value));
      const confidence = 1 / (1 + Math.exp(-project(embedding, 1, 'cal_w')[0]!));
      return { embedding, confidence };
    }
    const [both, right, left] = poolEyes(tensor('sac.pool_q'), keys);
    const b = branch(both), r = branch(right), l = branch(left);
    return { eb: b.embedding, wb: b.confidence, er: r.embedding, wr: r.confidence, el: l.embedding, wl: l.confidence };
  }

  function predictWithHidden({ eb, wb, er, wr, el, wl }: Embeddings, geometry: Float32Array, cues: Float32Array) {
    const weight = (name: string) => tensor(`h_lm.${name}.weight`);
    const bias = (name: string) => tensor(`h_lm.${name}.bias`);
    const layer = (input: Float32Array, name: string) => normalize(input, input.length, weight(name), bias(name), 1e-5);
    const linear = (input: Float32Array, name: string) => arena.serial.linear(input, 1, input.length, weight(name), bias(name), bias(name).length);
    const hidden = (input: Float32Array, name: string, normalizer: string) => layer(linear(input, name), normalizer).map(siluVal);
    const both = layer(eb, 'ln_both'), right = layer(er, 'ln_R'), left = layer(el, 'ln_L'), geom = layer(geometry, 'ln_g');
    const confidence = Float32Array.from([wb, wr, wl], v => Math.log(Math.max(v, 1e-4)));
    const gate = new Float32Array(10); gate.set(confidence); gate.set(cues, 3);
    const scores = linear(linear(gate, 'gate.0').map(siluVal), 'gate.2');
    const largest = Math.max(...scores);
    const exp = Array.from(scores, v => Math.exp(v - largest));
    const total = exp[0]! + exp[1]! + exp[2]!;
    const alpha = exp.map(v => v / total);
    const pb = hidden(both, 'p_both.0', 'p_both.1');
    const pr = hidden(right, 'p_R.0', 'p_R.1');
    const pl = hidden(left, 'p_L.0', 'p_L.1');
    const fused = new Float32Array(146);
    for (let i = 0; i < 80; i++) fused[i] = alpha[0]! * pb[i]! + alpha[1]! * pr[i]! + alpha[2]! * pl[i]!;
    fused.set(geom, 80); fused.set(confidence, 136); fused.set(cues, 139);
    const h0 = hidden(fused, 'res_mlp.0', 'res_mlp.1');
    const hr = hidden(h0, 'res_mlp.4', 'res_mlp.5');
    const residual = linear(hr, 'head_res');
    const direct = new Float32Array(184); direct.set(both); direct.set(geom, 128);
    const skip = linear(direct, 'lin_skip');
    return { py: skip.map((v, i) => v + 0.45 * Math.tanh(residual[i]!)), hr };
  }
  function predict(embeddings: Embeddings, geometry: Float32Array, cues: Float32Array) {
    return predictWithHidden(embeddings, geometry, cues).py;
  }
  return { encode, predict, predictWithHidden, dispose() { tensors.clear(); arena.dispose(); } };
}
