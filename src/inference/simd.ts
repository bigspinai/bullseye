import { applyGelu, attentionRows, finishConv } from './operators.js';

export type Activation = { kind: 'gelu' } | { kind: 'conv'; w: Float32Array; b: Float32Array;
  eps: number; activate: boolean; residual?: Float32Array };
export interface Operators {
  linear(x: Float32Array, rows: number, inputs: number, weights: Float32Array, bias: Float32Array | null,
    outputs: number, activation?: Activation): Float32Array;
  attention(qkv: Float32Array): Float32Array;
}

/** One immutable model and one private WASM memory per network. No page globals.
 * The first 128 KiB belong to the pinned module, followed by weights and two
 * aligned 4 MiB workspaces. Only columns() returns a borrowed view. */
export function createArena(module: WebAssembly.Module, weights: ArrayBufferLike) {
  const { memory, linear_fwd, im2col_3x3_nhwc } = new WebAssembly.Instance(module).exports;
  if (!(memory instanceof WebAssembly.Memory) || typeof linear_fwd !== 'function' || typeof im2col_3x3_nhwc !== 'function') {
    throw new Error('Expected the Wave 6 SIMD operators');
  }
  const base = 128 * 1024, capacity = 4 * 1024 * 1024;
  const input = Math.ceil((base + weights.byteLength) / 64) * 64, output = input + capacity;
  const required = output + capacity;
  if (required > memory.buffer.byteLength) memory.grow(Math.ceil((required - memory.buffer.byteLength) / 65536));
  const heap = new Float32Array(memory.buffer);
  new Uint8Array(memory.buffer, base, weights.byteLength).set(new Uint8Array(weights));
  let disposed = false;
  function stage(values: Float32Array, length: number) {
    if (disposed) throw new Error('Inference memory was released');
    if (values.byteLength > capacity || length * 4 > capacity) throw new RangeError('Unexpected Wave 6 tensor size');
    heap.set(values, input / 4);
  }
  const serial: Operators = {
    linear(values, rows, inputs, matrix, bias, outputs, activation) {
      if (matrix.buffer !== weights || matrix.length !== inputs * outputs || values.length !== inputs * rows ||
          (bias && (bias.buffer !== weights || bias.length !== outputs))) throw new Error('Invalid Wave 6 projection');
      const length = rows * outputs;
      stage(values, length);
      linear_fwd(input, base + matrix.byteOffset, bias ? base + bias.byteOffset : 0, output, rows, inputs, outputs, bias ? 1 : 0);
      const result = heap.slice(output / 4, output / 4 + length);
      if (activation?.kind === 'gelu') applyGelu(result);
      if (activation?.kind === 'conv') {
        const { w, b, eps, activate, residual } = activation;
        finishConv(result, w, b, eps, activate, residual);
      }
      return result;
    },
    attention: qkv => attentionRows(qkv, 0, 72),
  };
  return {
    serial,
    columns(values: Float32Array, height: number, width: number, channels: number) {
      const length = height * width * channels * 9;
      if (values.length * 9 !== length) throw new Error('Unexpected convolution input');
      stage(values, length);
      im2col_3x3_nhwc(input, output, height, width, channels);
      return heap.subarray(output / 4, output / 4 + length);
    },
    dispose() { if (!disposed) heap.fill(0); disposed = true; },
  };
}
export type Arena = ReturnType<typeof createArena>;
