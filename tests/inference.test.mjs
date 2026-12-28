import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { Worker as Thread } from 'node:worker_threads';

// No camera or browser needed, only the bundled model files. Also run against the tarball.
const entry = import.meta.resolve('@bigspinai/bullseye');
const { attentionRows, finishConv, applyGelu } = await import(new URL('./inference/operators.js', entry));
const { rowRunner, sharedLayer, nextRow } = await import(new URL('./inference/rows.js', entry));
const { frozenHeads } = await import(new URL('./inference/parallel.js', entry));
const { avoidSignedSeedLoads } = await import(new URL('./inference/ort.js', entry));
const { files, sha256 } = await import(new URL('./inference/assets.js', entry));

test('each attention tile sees the complete sequence and matches the scalar reference exactly', () => {
  const input = Float32Array.from({ length: 72 * 768 }, (_, i) => (i % 197 - 98) / 53);
  const full = attentionRows(input, 0, 72);
  const partitioned = new Float32Array(full.length);
  for (let from = 66; from >= 0; from -= 6) partitioned.set(attentionRows(input, from, from + 6), from * 256);
  assert.deepEqual(partitioned, full);
  // The scalar reference accumulates in key order and rounds on every
  // value write. Check the unrolled lanes independently of the cached path.
  for (const h of [0, 7]) for (const i of [0, 71]) {
    const scores = new Float32Array(72);
    let maximum = -Infinity;
    for (let j = 0; j < 72; j++) {
      let dot = 0;
      for (let d = 0; d < 32; d++) {
        dot += input[i * 768 + h * 32 + d] * input[j * 768 + 256 + h * 32 + d];
      }
      dot *= 1 / Math.sqrt(32);
      scores[j] = dot;
      maximum = Math.max(maximum, dot);
    }
    let total = 0;
    const exp = scores.map(s => { const e = Math.exp(s - maximum); total += e; return e; });
    const probs = exp.map(e => e * (1 / total));
    assert.ok(Math.abs(probs.reduce((a, b) => a + b, 0) - 1) < 1e-6);
    const out = new Float32Array(32);
    for (let j = 0; j < 72; j++) for (let d = 0; d < 32; d++) {
      out[d] += probs[j] * input[j * 768 + 512 + h * 32 + d];
    }
    const start = i * 256 + h * 32;
    assert.deepEqual(full.subarray(start, start + 32), out);
  }
  // Changing just the last value vector must influence even the first tile.
  input[71 * 768 + 512] += 1000;
  assert.notEqual(attentionRows(input, 0, 6)[0], full[0]);
});

test('tiled activation preserves the original float32 boundaries before residuals and rectification', () => {
  const w = Float32Array.of(.45, 1.3, -.91, .71);
  const b = Float32Array.of(.1, -.28, .07, -.12);
  const input = Float32Array.from({ length: 48 }, (_, i) => ((i * 47) % 71 - 23) / 13);
  const residual = Float32Array.from(input, v => -.19 * v);
  const expected = new Float32Array(input.length);
  for (let start = 0; start < input.length; start += 4) {
    const row = input.subarray(start, start + 4);
    const mean = row.reduce((a, v) => a + v, 0) / 4;
    const inv = 1 / Math.sqrt(row.reduce((a, v) => a + (v - mean) ** 2, 0) / 4 + 1e-6);
    const norm = row.map((v, i) => (v - mean) * inv * w[i] + b[i]);
    const sum = norm.map((v, i) => v + residual[start + i]);
    expected.set(sum.map(v => v > 0 ? v : 0), start);
  }
  const values = input.slice();
  finishConv(values, w, b, 1e-6, true, residual);
  assert.deepEqual(values, expected);
  const skip = Float32Array.of(3, 3, 3, 3);
  finishConv(skip, w, b, 1e-6, false);
  assert.deepEqual(skip, b);
  assert.deepEqual(applyGelu(input.slice()), applyGelu(input, new Float32Array(input.length)));
});

test('SIMD row scheduler respects offsets, partial work already claimed and the bias flag', t => {
  // Stand in for the external SIMD module, not the model. Check the same ABI
  // (pointers in bytes) with exactly representable integer inputs.
  const memory = new WebAssembly.Memory({ initial: 64 });
  const heap = new Float32Array(memory.buffer);
  t.mock.method(WebAssembly, 'Instance', function () {
    return { exports: { memory, linear_fwd(x, w, b, y, n, inputs, outputs, bias) {
      for (let r = 0; r < n; r++) for (let j = 0; j < outputs; j++) {
        let sum = bias ? heap[b / 4 + j] : 0;
        for (let k = 0; k < inputs; k++) sum += heap[x / 4 + r * inputs + k] * heap[w / 4 + j * inputs + k];
        heap[y / 4 + r * outputs + j] = sum;
      }
    } } };
  });
  const emptyModule = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0).buffer;
  const state = sharedLayer(emptyModule, Float32Array.of(99, 1, 2, 3, 4, 13, 15).buffer);
  const run = rowRunner(state);
  for (const rows of [72, 288, 324]) for (const biasAt of [5, -1]) {
    state.output.fill(-1);
    for (let i = 0; i < rows; i++) state.input.set([i, 1], i * 2);
    Atomics.store(state.control, nextRow, 12);
    run({ kind: 'linear', rows, inputs: 2, outputs: 2, weightsAt: 1, biasAt });
    assert.ok(state.output.subarray(0, 24).every(v => v === -1));
    for (let i = 12; i < rows; i++) {
      assert.equal(state.output[i * 2], i + 2 + (biasAt < 0 ? 0 : 13));
      assert.equal(state.output[i * 2 + 1], 3 * i + 4 + (biasAt < 0 ? 0 : 15));
    }
    assert.equal(state.output[rows * 2], -1);
  }
  // Neither the weight offsets nor the residual slice start at zero for later tiles.
  const linear = { kind: 'linear', rows: 288, inputs: 2, outputs: 2, weightsAt: 1, biasAt: -1 };
  const expected = Float32Array.from({ length: 288 * 2 }, (_, i) => i % 2 ? 3 * (i >> 1) + 4 : (i >> 1) + 2);
  for (let i = 0; i < expected.length; i++) state.residual[i] = i / 3;
  finishConv(expected, state.weights.subarray(1, 3), state.weights.subarray(3, 5), 1e-6, true, state.residual);
  Atomics.store(state.control, nextRow, 0);
  run({ ...linear, activation: { kind: 'conv', w: 1, b: 3, eps: 1e-6, activate: true, residual: true } });
  assert.deepEqual(state.output.slice(0, expected.length), expected);
});

// A web Worker on a real thread, recording everything it is sent.
function threadWorkers() {
  const sent = [];
  class ThreadWorker {
    constructor(url) {
      this.thread = new Thread(`
        const { parentPort, workerData } = require('node:worker_threads');
        globalThis.self = globalThis;
        self.postMessage = message => parentPort.postMessage(message);
        import(workerData).then(() => parentPort.on('message', data => self.onmessage({ data })));
      `, { eval: true, workerData: String(url) });
      this.thread.on('message', data => this.onmessage({ data }));
      this.thread.on('error', error => this.onerror(error));
    }
    postMessage(message) { sent.push(message); this.thread.postMessage(message); }
    terminate() { void this.thread.terminate(); }
  }
  return { sent, ThreadWorker };
}
function holdsModule(value) {
  if (value instanceof WebAssembly.Module) return true;
  if (!value || typeof value !== 'object' || ArrayBuffer.isView(value)) return false;
  return Object.values(value).some(holdsModule);
}

test('row workers get verified kernel bytes, never a compiled module, and match one thread exactly', async t => {
  // Safari 17.1 crashes when a SIMD module compiled in one thread runs in another.
  const { sent, ThreadWorker } = threadWorkers();
  const original = globalThis.Worker;
  globalThis.Worker = ThreadWorker;
  t.after(() => { globalThis.Worker = original; });
  const load = async name => new Uint8Array(await readFile(new URL(`../models/${name}`, entry))).buffer;
  const [layout, heads, sgemm] = await Promise.all(['layout', 'heads', 'sgemm'].map(load));
  const early = Float32Array.from({ length: 128 * 9 * 36 }, (_, i) => ((i * 47) % 71 - 23) / 31);
  const serial = await frozenHeads({ layout, heads, sgemm }, 1);
  const expected = serial.encode(early);
  serial.dispose();
  assert.equal(sent.length, 0);

  const threaded = await frozenHeads({ layout, heads, sgemm }, 4);
  t.after(() => threaded.dispose());
  assert.equal(sent.length, 3);
  const setup = sent.slice();
  assert.deepEqual(threaded.encode(early), expected);
  assert.ok(sent.length > 3, 'Expected layers to run on the row workers');
  assert.ok(!sent.some(holdsModule), 'A compiled module was posted to a row worker');
  for (const { sgemm: bytes } of setup) assert.equal(await sha256(bytes), files.sgemm);
});

test('the Safari workaround keeps every seed value and the module layout', () => {
  // (func (param i32) (result i64) i64.load16_s offset=N, i64.const 0xffffffff, i64.and)
  const module = offset => {
    const code = [0, 0x20, 0, 0x32, 1, ...offset, 0x42, 0xff, 0xff, 0xff, 0xff, 0x0f, 0x83, 0x0b];
    return Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 6, 1, 0x60, 1, 0x7f, 1, 0x7e, 3, 2, 1, 0, 5, 3, 1, 0, 1,
      7, 9, 2, 1, 0x66, 0, 0, 1, 0x6d, 2, 0, 10, code.length + 2, 1, code.length, ...code).buffer;
  };
  for (const [encoded, offset] of [[[8], 8], [[0x88, 2], 264]]) {
    const bytes = module(encoded), { byteLength } = bytes;
    assert.equal(avoidSignedSeedLoads(bytes), 1);
    assert.equal(avoidSignedSeedLoads(bytes), 0);
    assert.equal(bytes.byteLength, byteLength);
    const { f, m } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
    for (const seed of [0, 1, 0x7fff, -0x8000, -2]) {
      new DataView(m.buffer).setInt16(offset, seed, true);
      assert.equal(f(0), BigInt.asUintN(32, BigInt(seed)));
    }
  }
});

test('the workaround changes exactly the reviewed sites in the pinned ONNX Runtime binary', async () => {
  const path = createRequire(entry).resolve('onnxruntime-web');
  const { buffer } = new Uint8Array(await readFile(new URL('ort-wasm-simd-threaded.jsep.wasm', pathToFileURL(path))));
  assert.equal(await sha256(buffer), files.ortWasm);
  assert.equal(avoidSignedSeedLoads(buffer), 86);
  assert.equal(await sha256(buffer), 'a449010e2b1f4adf67e3f81771a35596e2052e37a2e4fac0a3c926cf2af8bfcb');
  assert.ok(WebAssembly.validate(buffer));
});
