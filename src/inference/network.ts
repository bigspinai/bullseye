import type { Assets } from './assets.js';
import { angles, anglesWithFeature, type NetworkInput } from './engine.js';
import type { NeuralReply, NeuralRequest } from './network-worker.js';
import type { Load } from '../tracker/protocol.js';
import { loadNetwork } from './runtime.js';

export interface Predictor {
  predict(input: NetworkInput): Promise<Float32Array>;
  predictWithFeature?(input: NetworkInput): Promise<{ py: Float32Array; eb: Float32Array; hr: Float32Array }>;
  dispose(): Promise<void>;
}

/** One model instance per session. Live-only uses the original single worker.
 * Adaptive sessions move computation off the extraction worker before probing,
 * so the probe measures the actual path, including the extra message hop. */
export async function openNetwork(assets: Assets, options: Load, life: AbortSignal): Promise<Predictor> {
  const { accelerator, cpuThreads } = options;
  if (!options.split) {
    const network = await loadNetwork(assets, accelerator, cpuThreads);
    return {
      async predict(frame) { return angles(network, frame, await network.embed(frame.strip)); },
      async predictWithFeature(frame) { return anglesWithFeature(network, frame, await network.embed(frame.strip)); },
      dispose: network.release,
    };
  }
  const worker = new Worker(new URL('./network-worker.js', import.meta.url), { type: 'module', name: 'BullsEye network' });
  let pending: { resolve(reply: NeuralReply): void; reject(error: Error): void } | undefined;
  let failure: Error | undefined;
  const fail = (error: Error) => {
    failure = error; pending?.reject(error); pending = undefined; worker.terminate();
  };
  const close = () => fail(new DOMException('Network closed', 'AbortError'));
  life.addEventListener('abort', close, { once: true });
  worker.onerror = worker.onmessageerror = () => fail(new Error('BullsEye network worker failed'));
  worker.onmessage = ({ data }: MessageEvent<NeuralReply>) => {
    if (data.kind === 'error') { fail(new Error(data.message)); return; }
    if (!pending) { fail(new Error('Unexpected network result')); return; }
    pending.resolve(data); pending = undefined;
  };
  const request = (message: NeuralRequest, transfer: Transferable[]) => new Promise<NeuralReply>((resolve, reject) => {
    if (failure) throw failure;
    if (pending) throw new Error('Overlapping network requests');
    pending = { resolve, reject };
    worker.postMessage(message, transfer);
  });
  const { ort, ortWasm, cnn, layout, heads, sgemm } = assets;
  const bytes = { ort, ortWasm, cnn, layout, heads, sgemm };
  const reply = await request({ kind: 'load', bytes, accelerator, cpuThreads }, Object.values(bytes));
  if (reply.kind !== 'ready') throw new Error('Network did not start');
  return {
    async predict({ strip, geom56, cues7 }) {
      const result = await request({ kind: 'predict', input: { strip, geom56, cues7 } }, [strip.buffer, geom56.buffer, cues7.buffer]);
      if (result.kind !== 'prediction') throw new Error('Unexpected network reply');
      return result.py;
    },
    async dispose() { close(); },
  };
}
