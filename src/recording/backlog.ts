/** Session-private FIFO. Captures are admitted by the page's bounded credit
 * ledger. Never keep a full video frame or infer two frames concurrently. */
export interface Work {
  readonly batch: number;
  readonly erase: () => void;
  readonly run: (current: () => boolean) => Promise<void>;
}
export class Backlog {
  private waiting: Work[] = [];
  private running = false;
  private cancelled = 0;
  private through = 0;
  private closed = false;
  constructor(private background: boolean, private limit: number, private fail: (error: unknown) => void) {}
  offer(job: Work) {
    if (this.closed || job.batch <= this.cancelled) { job.erase(); return; }
    if (this.waiting.length >= this.limit) { job.erase(); throw new Error('Capture credit limit exceeded'); }
    this.waiting.push(job);
    void this.pump();
  }
  flush(batch: number) { this.through = Math.max(this.through, batch); void this.pump(); }
  cancel(batch: number) {
    this.cancelled = Math.max(this.cancelled, batch);
    this.waiting = this.waiting.filter(job => {
      if (job.batch > this.cancelled) return true;
      job.erase(); return false;
    });
  }
  dispose() { this.closed = true; this.cancel(Infinity); }
  private async pump() {
    if (this.running || this.closed) return;
    this.running = true;
    try {
      while (this.waiting.length && !this.closed) {
        if (!this.background && this.waiting[0]!.batch > this.through) break;
        const job = this.waiting.shift()!;
        const current = () => !this.closed && job.batch > this.cancelled;
        try {
          // Without workers, give paint and cancellation a turn between calls.
          if (!this.background) await new Promise(resolve => setTimeout(resolve, 0));
          if (current()) await job.run(current);
        } finally { job.erase(); }
      }
    } catch (error) { this.dispose(); this.fail(error); }
    finally { this.running = false; }
  }
}
