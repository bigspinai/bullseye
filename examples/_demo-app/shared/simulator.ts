// Simulator mode: the visitor chose it, and the badge says so for as long as it runs.
// Desktop: mouse = gaze, Space held = eyes closed, B = a 150 ms blink,
// Shift + mouse = head position, scroll wheel = head distance (Shift + scroll where the page itself scrolls).
// Touch: one finger = gaze, two-finger drag = head, double tap = blink.
import { IDEAL, REALISTIC, SimCore, type SimProfile } from './sim-core';
import { clamp } from './filters';
import type { CalibrationOutcome, Tracker, TrackerState, TrackerStats } from './types';

/** Whether a wheel event on this target would scroll the page or a scrolling box around the target. */
function scrollsSomething(target: EventTarget | null): boolean {
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight + 1) continue;
    if (el === document.scrollingElement) return true;
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return true;
  }
  return false;
}

export function createSimulator(mode: 'realistic' | 'ideal' = 'realistic'): Tracker {
  const profile: SimProfile = mode === 'ideal' ? IDEAL : REALISTIC;
  const core = new SimCore(profile, (Math.random() * 2 ** 31) | 0);
  const { streams } = core;
  let state: TrackerState = 'idle';
  let life: AbortController | null = null;
  let raf = 0;
  let accuracy: number | null = null;
  let lastTap = 0;

  const setState = (next: TrackerState) => {
    if (next === state) return;
    state = next;
    streams.state.emit(next);
  };

  function listen(signal: AbortSignal) {
    const now = () => performance.now();
    const opts = { signal, passive: true } as const;
    window.addEventListener('mousemove', e => {
      if (e.shiftKey) {
        // Head: the pointer's offset from the window centre, in mm, at a rough laptop scale.
        core.setHead({
          x: ((e.clientX - innerWidth / 2) / innerWidth) * 300,
          y: (-(e.clientY - innerHeight / 2) / innerHeight) * 200,
        });
      } else {
        core.setPointer({ x: e.clientX, y: e.clientY }, now());
      }
    }, opts);
    document.addEventListener('mouseleave', () => core.setPointer(null, now()), opts);
    window.addEventListener('blur', () => core.setEyesClosed(false, now()), opts);
    window.addEventListener('wheel', e => {
      // Where the wheel scrolls the page it must not also lean the head: the page would swell and
      // shrink with every scroll. There, leaning is Shift + scroll (which arrives as sideways scroll on a Mac).
      if (!e.shiftKey && scrollsSomething(e.target)) return;
      const delta = e.shiftKey ? e.deltaY || e.deltaX : e.deltaY;
      core.setHead({ z: clamp(core.headPosition.z + delta * 0.5, 200, 1000) });
    }, opts);
    window.addEventListener('keydown', e => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) core.setEyesClosed(true, now());
      } else if (e.code === 'KeyB' && !e.repeat) {
        core.blink(150, now());
      }
    }, { signal });
    window.addEventListener('keyup', e => {
      if (e.code === 'Space') core.setEyesClosed(false, now());
    }, opts);

    let twoFinger: { x: number; y: number } | null = null;
    window.addEventListener('touchstart', e => {
      if (e.touches.length === 1) {
        const t = e.touches[0]!;
        if (now() - lastTap < 300) core.blink(150, now());
        lastTap = now();
        core.setPointer({ x: t.clientX, y: t.clientY }, now());
      } else if (e.touches.length === 2) {
        twoFinger = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
      }
    }, opts);
    window.addEventListener('touchmove', e => {
      const t = e.touches[0]!;
      if (e.touches.length === 1) {
        core.setPointer({ x: t.clientX, y: t.clientY }, now());
      } else if (e.touches.length === 2 && twoFinger) {
        core.setHead({
          x: core.headPosition.x + (t.clientX - twoFinger.x) * 0.5,
          y: core.headPosition.y - (t.clientY - twoFinger.y) * 0.5,
        });
        twoFinger = { x: t.clientX, y: t.clientY };
      }
    }, opts);
    window.addEventListener('touchend', e => {
      if (e.touches.length === 0) core.setPointer(null, now());
      twoFinger = null;
    }, opts);
  }

  const stats = (): TrackerStats => ({
    isolated: globalThis.crossOriginIsolated === true,
    cpuThreads: null, processed: null, points: null, busyDrops: null,
    faceFrames: null, faceInferMs: null, faceClock: null, video: null, packageVersion: null, lids: null, blinkSource: 'simulator',
  });

  return {
    kind: 'simulator',
    label: mode === 'ideal'
      ? 'Simulator (ideal, for debugging): the mouse stands in for your eyes'
      : 'Simulator: the mouse stands in for your eyes',
    state: () => state,
    endedBecause: () => (state === 'ended' ? 'The simulator was stopped.' : null),
    async start() {
      if (life) return;
      life = new AbortController();
      listen(life.signal);
      const loop = () => {
        core.tick(performance.now());
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
      setState('ready');
    },
    stop() {
      life?.abort();
      life = null;
      cancelAnimationFrame(raf);
      core.setCalibrated(false);
      accuracy = null;
      setState('ended');
    },
    async calibrate(): Promise<CalibrationOutcome> {
      if (!life) return { ok: false, step: 'calibrate', reason: 'The simulator is not running.' };
      setState('calibrating');
      await new Promise(resolve => setTimeout(resolve, 400));
      core.setCalibrated(true);
      accuracy = core.medianErrorPx;
      setState('tracking');
      return { ok: true, medianPx: core.medianErrorPx, worstPx: core.worstErrorPx };
    },
    ...streams.api,
    accuracyPx: () => accuracy,
    worstPx: () => (accuracy === null ? null : core.worstErrorPx),
    // No physical screen in the simulator: assume a typical laptop panel (about 5 px per mm).
    pxPerMm: () => 5,
    stats,
  };
}
