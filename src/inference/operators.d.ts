export function applyGelu(input: Float32Array, output?: Float32Array): Float32Array;
export function siluVal(x: number): number;
export function normalize(input: Float32Array, width: number, scale: Float32Array, bias: Float32Array, eps: number): Float32Array;
export function finishConv(tile: Float32Array, scale: Float32Array, bias: Float32Array, eps: number,
  activate: boolean, residual?: Float32Array): void;
export function addArrays(a: Float32Array, b: Float32Array): Float32Array;
export function attentionRows(qkv: Float32Array, from: number, until: number): Float32Array;
export function poolEyes(query: Float32Array, keys: Float32Array): [Float32Array, Float32Array, Float32Array];
export function maxPool(x: Float32Array, height: number, width: number, channels: number): Float32Array;
