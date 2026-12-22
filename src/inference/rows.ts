import { applyGelu, attentionRows, finishConv } from './operators.js';

// A single layer at a time. Only independent output rows can move between
// lanes; never split the inner product, reorder a sum or truncate attention.
export interface SharedLayer {
  /** Verified kernel bytes, never a compiled module. See rowRunner. */
  sgemm: ArrayBuffer;
  weights: Float32Array;
  input: Float32Array;
  output: Float32Array;
  residual: Float32Array;
  control: Int32Array;
}
export type Layer = { kind: 'attention' } | {
  kind: 'linear'; rows: number; inputs: number; outputs: number;
  weightsAt: number; biasAt: number;
  activation?: { kind: 'gelu' } | { kind: 'conv'; w: number; b: number; eps: number; activate: boolean; residual: boolean };
};
export const pending = 0, nextRow = 1, failed = 2;
const maxTile = 12;

export function sharedLayer(sgemm: ArrayBuffer, heads: ArrayBuffer): SharedLayer {
  const weights = new Float32Array(new SharedArrayBuffer(heads.byteLength));
  weights.set(new Float32Array(heads));
  // Largest column matrix: 9×36 spatial positions, 3×3 filter, 256 channels.
  return { sgemm, weights, input: new Float32Array(new SharedArrayBuffer(324 * 2304 * 4)),
    output: new Float32Array(new SharedArrayBuffer(324 * 256 * 4)),
    residual: new Float32Array(new SharedArrayBuffer(324 * 256 * 4)), control: new Int32Array(new SharedArrayBuffer(12)) };
}

/** Use the same pinned SIMD binary as the serial path. Its memory is private,
 * so each lane stages one layer, not an entire extra copy of the model.
 * Each lane compiles the bytes itself: Safari 17.1 crashes the page when a SIMD
 * module compiled in one thread runs in another (https://webkit.org/b/255461). */
export function rowRunner({ sgemm, weights, input, output, residual, control }: SharedLayer) {
  const { memory, linear_fwd } = new WebAssembly.Instance(new WebAssembly.Module(sgemm)).exports;
  if (!(memory instanceof WebAssembly.Memory) || typeof linear_fwd !== 'function') throw new Error('Invalid SIMD module');
  const heap = new Float32Array(memory.buffer);
  // As in attachWasmSgemm, leave the first 128 KiB to the module. Offsets are
  // in float32 elements here and bytes at the WASM boundary.
  const w = 131072 / 4, b = w + 256 * 2304, x = b + 768, y = x + maxTile * 2304;
  if (y + maxTile * 768 > heap.length) throw new Error('Insufficient SIMD scratch memory');

  return (layer: Layer) => {
    const rows = layer.kind === 'attention' ? 72 : layer.rows;
    const batch = rows === 72 ? 6 : maxTile;
    let start = Atomics.add(control, nextRow, batch);
    if (start >= rows) return;
    if (layer.kind === 'linear') {
      const { inputs, outputs, weightsAt, biasAt } = layer;
      heap.set(weights.subarray(weightsAt, weightsAt + inputs * outputs), w);
      if (biasAt >= 0) heap.set(weights.subarray(biasAt, biasAt + outputs), b);
    }
    while (start < rows) {
      const end = Math.min(rows, start + batch);
      if (layer.kind === 'attention') {
        output.set(attentionRows(input, start, end), start * 256);
      } else {
        const { inputs, outputs, biasAt } = layer;
        heap.set(input.subarray(start * inputs, end * inputs), x);
        linear_fwd(x * 4, w * 4, b * 4, y * 4, end - start, inputs, outputs, biasAt >= 0 ? 1 : 0);
        const tile = heap.subarray(y, y + (end - start) * outputs);
        // Complete all row-local operations while the result is still in scratch.
        // A convolution tile contains every channel of each pixel it owns.
        const a = layer.activation;
        if (a?.kind === 'gelu') applyGelu(tile);
        if (a?.kind === 'conv') {
          finishConv(tile, weights.subarray(a.w, a.w + outputs), weights.subarray(a.b, a.b + outputs), a.eps,
            a.activate, a.residual ? residual.subarray(start * outputs, end * outputs) : undefined);
        }
        output.set(tile, start * outputs);
      }
      start = Atomics.add(control, nextRow, batch);
    }
  };
}
