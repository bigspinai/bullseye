/** Private compute lane. It receives a normalized strip and numerical cues,
 * never the camera frame, target schedule, personal fit or validation answers. */
import { angles, type NetworkInput } from './engine.js';
import { loadNetwork, type Accelerator, type Network, type NetworkBytes } from './runtime.js';

export type NeuralRequest = { kind: 'load'; bytes: NetworkBytes; accelerator: Accelerator; cpuThreads: number }
  | { kind: 'predict'; input: NetworkInput };
export type NeuralReply = { kind: 'ready' } | { kind: 'prediction'; py: Float32Array } | { kind: 'error'; message: string };
let network: Network;
self.onmessage = async ({ data }: MessageEvent<NeuralRequest>) => {
  try {
    if (data.kind === 'load') {
      network = await loadNetwork(data.bytes, data.accelerator, data.cpuThreads);
      self.postMessage({ kind: 'ready' });
    } else {
      const py = angles(network, data.input, await network.embed(data.input.strip));
      self.postMessage({ kind: 'prediction', py });
    }
  } catch (error) {
    self.postMessage({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  } finally {
    if (data.kind === 'predict') {
      data.input.strip.fill(0); data.input.geom56.fill(0); data.input.cues7.fill(0);
    }
  }
};
