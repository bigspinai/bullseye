import type { Scope } from '../calibration/fitting.js';

/** End-to-end bound, including bitmap preparation, worker messages and the
 * currently running prediction. Each activity owns a fresh numbered batch. */
export class Credits<T extends { time: number }> {
  private frames = new Map<number, T>();
  private current: Scope | null = null;
  private serial = 0;
  private sealed = false;
  private settle?: (complete: boolean) => void;
  constructor(private limit: number, private control: (kind: 'flush' | 'cancel', batch: number) => void,
    private discarded: (frame: T) => void) {}
  get size() { return this.frames.size; }
  get batch() { return this.serial; }
  get full() { return this.size >= this.limit; }
  get draining() { return this.sealed; }
  select(scope: Scope | null) {
    if (scope === this.current) return;
    this.cancel(); this.current = scope; this.serial++; this.sealed = false;
  }
  admit(frame: T) {
    if (this.sealed || this.full || this.frames.has(frame.time)) throw new Error('Invalid deferred admission');
    this.frames.set(frame.time, frame);
  }
  find(time: number) { return this.frames.get(time); }
  complete(time: number) {
    if (!this.frames.delete(time)) throw new Error('Duplicate deferred response');
    if (!this.size) this.settle?.(true);
  }
  /** Flush is ordered after any bitmap still being prepared. */
  submitted(batch: number) {
    if (this.sealed && batch === this.serial && this.size) this.control('flush', batch);
  }
  cancel() {
    this.sealed = true;
    if (this.size) {
      const abandoned = [...this.frames.values()]; this.frames.clear();
      this.control('cancel', this.serial);
      for (const frame of abandoned) this.discarded(frame);
    }
    this.settle?.(false);
  }
  drain(scope: Scope, signal: AbortSignal, timeoutMs: number, preparing: boolean) {
    if (scope !== this.current || this.sealed) return Promise.resolve(false);
    this.sealed = true;
    if (!this.size) return Promise.resolve(!signal.aborted);
    return new Promise<boolean>(resolve => {
      const cancel = () => this.cancel();
      const deadline = performance.now() + timeoutMs;
      const timer = setTimeout(cancel, timeoutMs);
      this.settle = complete => {
        clearTimeout(timer); signal.removeEventListener('abort', cancel); delete this.settle;
        // A serial call may finish after the deadline before its timer can fire.
        resolve(complete && performance.now() <= deadline);
      };
      if (signal.aborted || !timeoutMs) { cancel(); return; }
      signal.addEventListener('abort', cancel, { once: true });
      if (!preparing) this.control('flush', this.serial);
    });
  }
}
