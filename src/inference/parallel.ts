import { createArena, type Operators } from './simd.js';
import { wave6 } from './wave6.js';
import { failed, nextRow, pending, rowRunner, sharedLayer, type Layer, type SharedLayer } from './rows.js';
import type { NetworkBytes } from './runtime.js';

async function parallel(shared: SharedLayer, threads: number, serial: Operators): Promise<Operators & { dispose(): void }> {
  const { input, output, control } = shared;
  const run = rowRunner(shared);
  const workers: Worker[] = [];
  try {
    await Promise.all(Array.from({ length: threads - 1 }, () => new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL('./row-worker.js', import.meta.url), { type: 'module', name: 'BullsEye rows' });
      workers.push(worker);
      worker.onerror = worker.onmessageerror = () => {
        Atomics.store(control, failed, 1);
        reject(new Error('Cannot start BullsEye row worker'));
      };
      worker.onmessage = ({ data }) => data === 'ready' ? resolve() : reject(new Error('Unexpected row worker reply'));
      worker.postMessage(shared);
    })));
  } catch (error) {
    for (const worker of workers) worker.terminate();
    throw error;
  }

  function dispatch(values: Float32Array, layer: Layer, size: number) {
    if (Atomics.load(control, failed)) throw new Error('BullsEye row worker failed');
    input.set(values);
    Atomics.store(control, nextRow, 0);
    Atomics.store(control, pending, workers.length);
    for (const worker of workers) worker.postMessage(layer);
    run(layer); // The session worker participates too. Never wait on the UI thread.
    for (let left; (left = Atomics.load(control, pending)) > 0;) {
      if (Atomics.wait(control, pending, left, 3000) === 'timed-out') throw new Error('Inference layer timed out');
    }
    if (Atomics.load(control, failed)) throw new Error('BullsEye row worker failed');
    return new Float32Array(output.subarray(0, size));
  }

  return {
    dispose() {
      for (const worker of workers) worker.terminate();
      input.fill(0); output.fill(0); shared.residual.fill(0);
    },
    linear(values, rows, inputs, weights, bias, outputs, activation) {
      if (rows === 1) return serial.linear(values, rows, inputs, weights, bias, outputs, activation);
      if ((rows !== 72 && rows !== 324 && rows !== 288) || inputs > 2304 || outputs > 768 || rows * outputs > output.length ||
          inputs * outputs > 256 * 2304 || values.length !== rows * inputs || weights.length !== inputs * outputs ||
          weights.buffer !== shared.weights.buffer || (bias && (bias.buffer !== shared.weights.buffer || bias.length !== outputs))) {
        throw new Error('Unexpected Wave 6 matrix');
      }
      const layer: Layer = { kind: 'linear', rows, inputs, outputs,
        weightsAt: weights.byteOffset / 4, biasAt: bias ? bias.byteOffset / 4 : -1 };
      if (activation?.kind === 'conv') {
        const { w, b, eps, activate, residual } = activation;
        if (w.buffer !== shared.weights.buffer || b.buffer !== shared.weights.buffer || w.length !== outputs ||
            b.length !== outputs || (residual && residual.length !== rows * outputs)) throw new Error('Invalid convolution shape');
        if (residual) shared.residual.set(residual);
        // Send offsets, not the parameters or the skip connection, to every lane.
        layer.activation = { kind: 'conv', w: w.byteOffset / 4, b: b.byteOffset / 4, eps, activate, residual: !!residual };
      } else if (activation) layer.activation = activation;
      return dispatch(values, layer, rows * outputs);
    },
    attention(qkv) {
      if (qkv.length !== 72 * 768) throw new Error('Unexpected Wave 6 attention shape');
      return dispatch(qkv, { kind: 'attention' }, 72 * 256);
    },
  };
}

export async function frozenHeads(bytes: NetworkBytes, threads: number) {
  const layout = JSON.parse(new TextDecoder().decode(bytes.layout));
  // Digest-checked in loadAssets. This module stays in this thread; row lanes get the bytes.
  const module = await WebAssembly.compile(bytes.sgemm);
  const shared = threads > 1 ? sharedLayer(bytes.sgemm, bytes.heads) : null;
  const weights = shared?.weights.buffer ?? bytes.heads;
  const arena = createArena(module, weights);
  let pool: Awaited<ReturnType<typeof parallel>> | undefined;
  try {
    if (shared) pool = await parallel(shared, threads, arena.serial);
    const model = wave6(layout, weights, arena, pool ?? arena.serial);
    return { ...model, dispose() { pool?.dispose(); model.dispose(); } };
  } catch (error) { pool?.dispose(); arena.dispose(); throw error; }
}
