import { failed, pending, rowRunner, type Layer, type SharedLayer } from './rows.js';

// A child of the session's inference worker. Sleep in the event loop between
// layers; no polling, no camera, no network and no cross-session workers.
self.onmessage = ({ data }: MessageEvent<SharedLayer>) => {
  const run = rowRunner(data);
  self.onmessage = ({ data: layer }: MessageEvent<Layer>) => {
    try { run(layer); }
    catch { Atomics.store(data.control, failed, 1); }
    finally {
      if (Atomics.sub(data.control, pending, 1) === 1) Atomics.notify(data.control, pending);
    }
  };
  self.postMessage('ready');
};
