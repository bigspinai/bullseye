import type { Execution } from './device.js';
import type { Load, Request, Response } from './protocol.js';

// MediaPipe's classic page loader and SIMD scratch are realm-local. Never
// let overlapping inline sessions overwrite each other's state.
let inlineBusy = false;
export type TransportReason = 'requested' | 'no-worker' | 'worker-unavailable' | 'no-worker-canvas' | 'thread-policy';
export function connect(options: Load, requested: Execution | 'auto', pinnedThreads: boolean,
  receive: (message: Response) => void, fail: (error: unknown) => void) {
  let worker: Worker | undefined;
  let session: ReturnType<typeof import('./processor.js').processor> | undefined;
  let booted = false, stopped = false;
  let execution: Execution = 'worker', reason: TransportReason | null = null;
  let cpuThreads = options.cpuThreads;
  let releasing: Promise<void> | undefined;
  async function inline(why: TransportReason) {
    worker?.terminate(); worker = undefined;
    if (requested === 'worker' && why === 'no-worker-canvas') throw new Error('Worker canvas requires OffscreenCanvas with WebGL 2 and 2D support');
    if (requested === 'worker') throw new Error('A module worker was required but could not start');
    if (pinnedThreads && options.cpuThreads > 1) throw new Error('The page fallback requires one CPU thread');
    execution = 'main'; reason = why; cpuThreads = 1;
    const { processor } = await import('./processor.js');
    if (stopped) return;
    if (inlineBusy) throw new Error('Dispose the current main-thread tracker before opening another');
    inlineBusy = true;
    session = processor(message => queueMicrotask(() => { if (!stopped) receive(message); }), true);
    void session.receive({ ...options, cpuThreads, split: false });
  }
  function fallback(why: TransportReason) {
    if (!stopped && execution !== 'main') void inline(why).catch(fail);
  }
  function start() {
    if (requested === 'main') { fallback('requested'); return; }
    if (typeof Worker === 'undefined') { fallback('no-worker'); return; }
    try {
      const instance = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'BullsEye capture' });
      worker = instance;
      instance.onerror = event => {
        if (stopped || instance !== worker) return;
        if (booted) fail(new Error(event.message || 'BullsEye worker failed'));
        else { event.preventDefault?.(); fallback('worker-unavailable'); }
      };
      instance.onmessageerror = () => fail(new Error('Unreadable worker response'));
      instance.onmessage = ({ data }: MessageEvent<Response>) => {
        if (stopped || instance !== worker) return;
        if (!booted && data.kind === 'unsupported') { fallback('no-worker-canvas'); return; }
        booted = true;
        if (data.kind === 'serial-only') {
          if (pinnedThreads || cpuThreads === 1) { fail(new Error('The requested CPU threads are blocked by this browser')); return; }
          cpuThreads = 1; reason = 'thread-policy';
          instance.postMessage({ ...options, cpuThreads }); return;
        }
        if (data.kind !== 'boot') receive(data);
      };
      instance.postMessage(options);
    } catch { fallback('worker-unavailable'); }
  }
  function post(message: Request, transfer: Transferable[] = []) {
    if (stopped) return;
    if (worker) worker.postMessage(message, transfer);
    else if (session) void session.receive(message);
    else throw new Error('BullsEye is not initialized');
  }
  function dispose() {
    if (!stopped) {
      stopped = true;
      worker?.terminate(); worker = undefined;
      if (session) releasing = session.dispose().finally(() => { inlineBusy = false; });
      session = undefined;
    }
    return releasing ?? Promise.resolve();
  }
  return { get execution() { return execution; }, get reason() { return reason; }, get cpuThreads() { return cpuThreads; }, start, post, dispose };
}
