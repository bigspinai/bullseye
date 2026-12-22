import { processor } from './processor.js';
import type { Request } from './protocol.js';

function canvasAvailable() {
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return !!new OffscreenCanvas(1, 1).getContext('2d');
  } catch { return false; }
}

// Some isolated hosts allow a same-origin worker but block the nested blob
// workers used by ONNX. Detect this *before* downloading the model and before
// building a thread pool which could otherwise hang waiting for a reply.
async function canThread() {
  if (!self.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') return false;
  const url = URL.createObjectURL(new Blob(['self.postMessage(true)'], { type: 'text/javascript' }));
  let child: Worker | undefined;
  try {
    return await new Promise<boolean>(resolve => {
      const probe = new Worker(url, { type: 'module', name: 'BullsEye capability check' });
      child = probe;
      const timer = setTimeout(() => resolve(false), 3000);
      probe.onmessage = e => { clearTimeout(timer); resolve(e.data === true); };
      probe.onerror = e => { e.preventDefault(); clearTimeout(timer); resolve(false); };
    });
  } catch { return false; }
  finally { child?.terminate(); URL.revokeObjectURL(url); }
}

if (!canvasAvailable()) self.postMessage({ kind: 'unsupported' });
else {
  const session = processor(message => self.postMessage(message));
  self.onmessage = async ({ data }: MessageEvent<Request>) => {
    if (data.kind === 'load' && data.cpuThreads > 1 && data.accelerator === 'wasm' && !await canThread()) {
      self.postMessage({ kind: 'serial-only' }); return;
    }
    void session.receive(data);
  };
  self.postMessage({ kind: 'boot' });
}
