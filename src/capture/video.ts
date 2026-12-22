/** A new callback isn't necessarily a new exposure. Keep one clock and one
 * monotonically increasing frame counter across stalls and recovery. */
export type FrameTiming = 'capture' | 'presentation' | 'callback';
export interface Tick { frameId: number; time: number; timing: FrameTiming; fallback: boolean; gaps: number }

export function watchVideo(video: HTMLVideoElement, receive: (tick: Tick) => void, fail: (error: unknown) => void) {
  let stopped = false, id = 0, last = -Infinity, lastMedia = -Infinity, lastCount = 0;
  let native: number | undefined, raf: number | undefined, watchdog: number | undefined;
  let polling = false, previousFallback = false;
  const hasNative = typeof video.requestVideoFrameCallback === 'function';
  function emit(meta?: VideoFrameCallbackMetadata) {
    if (stopped) return;
    const now = performance.now();
    const valid = (ms?: number): ms is number => ms !== undefined && Number.isFinite(ms) && ms > 0 && ms <= now;
    const time = valid(meta?.captureTime) ? meta.captureTime : valid(meta?.presentationTime) ? meta.presentationTime : now;
    const timing = valid(meta?.captureTime) ? 'capture' : valid(meta?.presentationTime) ? 'presentation' : 'callback';
    const media = meta?.mediaTime ?? video.currentTime;
    let count = meta?.presentedFrames ?? 0;
    if (!meta) {
      try { count = video.getVideoPlaybackQuality?.().totalVideoFrames ?? 0; }
      catch { /* Some engines expose but do not implement playback counters. */ }
    }
    if (!meta && (video.readyState < 2 || video.paused || !video.videoWidth || !video.videoHeight ||
      (!(count > 0) && !Number.isFinite(media)))) return;
    if (time <= last) return;
    // Playback-quality and presentedFrames counters can have different
    // origins. Compare media timestamps across a switch instead of mixing them.
    const sameClock = previousFallback === !meta;
    const comparable = sameClock && count > 0 && lastCount > 0;
    if (comparable ? count <= lastCount : Number.isFinite(media) && media <= lastMedia) return;
    const gaps = comparable ? count - lastCount - 1 : 0;
    previousFallback = !meta;
    lastCount = count;
    if (Number.isFinite(media)) lastMedia = media;
    last = time; id += gaps + 1;
    receive({ frameId: id, time, timing, fallback: !meta, gaps });
  }
  function poll() {
    if (stopped || !polling) return;
    try { emit(); } catch (error) { fail(error); return; }
    if (!stopped) raf = requestAnimationFrame(poll);
  }
  function fallback() {
    if (stopped || polling) return;
    polling = true;
    raf = requestAnimationFrame(poll);
  }
  function schedule() {
    if (stopped) return;
    try {
      native = video.requestVideoFrameCallback((_at, meta) => {
        if (stopped) return;
        clearTimeout(watchdog);
        if (polling && raf !== undefined) cancelAnimationFrame(raf);
        polling = false;
        schedule();
        try { emit(meta); } catch (error) { fail(error); }
      });
      // Keep the native request alive while polling so it can recover.
      if ('currentTime' in video) watchdog = window.setTimeout(fallback, 300);
    } catch { fallback(); }
  }
  if (hasNative) schedule(); else fallback();
  return () => {
    stopped = true;
    clearTimeout(watchdog);
    if (native !== undefined) video.cancelVideoFrameCallback?.(native);
    if (raf !== undefined) cancelAnimationFrame(raf);
  };
}
