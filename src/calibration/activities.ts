import type { CalibrationGame, CalibrationPreset, GameContext, GameEnd } from './types.js';
import type { TargetPoint } from '../gaze.js';
import { checkPoint } from './fitting.js';

const layout = [
  [.5, .5], [.12, .19], [.88, .81], [.88, .19], [.12, .81],
  [.5, .19], [.88, .5], [.5, .81], [.12, .5],
  [.31, .35], [.69, .65], [.69, .35], [.31, .65], [.31, .5], [.69, .5],
] as const;
export function targetSequence(preset: CalibrationPreset): TargetPoint[] {
  return layout.slice(0, { quick: 5, standard: 9, thorough: 15 }[preset]).map(([xNorm, yNorm]) => ({ xNorm, yNorm }));
}

export interface TargetScene {
  /** Synchronous rendering: the timestamp belongs to this animation frame. */
  show(index: number, point: TargetPoint): void;
  update(progress: number, ready: boolean, signalLost: boolean): void;
  collect(index: number): void;
}

/** Shared stationary-target clock for dots and custom experiences. Feedback
 * about signal availability is permitted; the guessed position never confirms
 * its own label. A click or key confirmation must be independent of gaze. */
export function playTargets(context: GameContext, scene: TargetScene, options: {
  readonly points?: readonly TargetPoint[];
  readonly confirmation?: 'timed' | 'press';
  /** On a press game, only this control (or Enter / Space on it) confirms. */
  readonly button?: HTMLButtonElement;
} = {}): Promise<GameEnd> {
  const points = (options.points ?? targetSequence(context.preset)).map(p => Object.freeze({ ...p }));
  if (!points.length || points.length > 64) throw new RangeError('Expected 1–64 targets');
  points.forEach(checkPoint);
  const { signal, clock, viewport } = context;
  const press = options.confirmation === 'press';
  if (press && !options.button) throw new TypeError('Press targets need a button');
  signal.throwIfAborted();
  return new Promise<GameEnd>((resolve, reject) => {
    let index = 0, start = 0, raf = 0;
    let captures: number[] = [];
    let lastDelivery = -Infinity;
    let done = false;
    const off = context.onFrame(frame => {
      if (frame.state === 'missing') captures = [];
      else if (frame.capturedAtMs >= start + 400) {
        captures.push(frame.capturedAtMs);
        lastDelivery = frame.availableAtMs;
      }
    });
    const cancel = () => end('cancelled');
    function end(reason: GameEnd, error?: unknown) {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      signal.removeEventListener('abort', cancel);
      options.button?.removeEventListener('click', confirm);
      off();
      if (error) reject(error); else resolve(reason);
    }
    function ready(now: number) {
      // The capture loop already rejects delivery delays over 500 ms. Check
      // continuity since *delivery* here: adding inference delay a second time
      // makes an otherwise steady 4 fps target flicker between ready and idle.
      captures = captures.filter(t => t >= now - 1500);
      return now - start >= 1250 && captures.length >= 2 && now - lastDelivery <= 600;
    }
    function advance(now: number) {
      const window = { purpose: 'calibration', targetId: `point-${index + 1}`,
        target: { kind: 'stationary', point: points[index]! }, geometryId: viewport.geometryId,
        fromMs: Math.max(start + 400, now - 1500), untilMs: now } as const;
      context.submit(press ? { ...window, evidence: { kind: 'click', responseAtMs: now } }
        : { ...window, evidence: { kind: 'scheduled' } });
      scene.collect(index);
      index++;
      if (index === points.length) { end('completed'); return; }
      start = 0;
      captures = [];
    }
    function confirm() {
      const now = clock.nowMs();
      try { if (!done && press && start && ready(now)) advance(now); }
      catch (error) { end('cancelled', error); }
    }
    function tick() {
      try {
        const now = clock.nowMs();
        if (!start) { start = now; captures = []; scene.show(index, points[index]!); }
        const armed = ready(now);
        const elapsed = now - start;
        scene.update(Math.min(1, elapsed / 1250), armed, elapsed > 1600 && !armed);
        if (armed && !press) advance(now);
        else if (elapsed > (press ? 15000 : 7000)) end('needs-assistance');
        if (!done) raf = requestAnimationFrame(tick);
      } catch (error) { end('cancelled', error); }
    }
    signal.addEventListener('abort', cancel, { once: true });
    options.button?.addEventListener('click', confirm);
    raf = requestAnimationFrame(tick);
  });
}

export function dot(mount: HTMLElement) {
  const marker = document.createElement('div');
  Object.assign(marker.style, {
    position: 'absolute', transform: 'translate(-50%, -50%)', borderRadius: '50%', width: '11px', height: '11px',
    background: 'currentColor', outline: '2px solid currentColor', outlineOffset: '6px',
  });
  marker.dataset.target = 'dot';
  mount.append(marker);
  return marker;
}
export function position(marker: HTMLElement, point: TargetPoint) {
  marker.style.left = `${point.xNorm * 100}%`;
  marker.style.top = `${point.yNorm * 100}%`;
}

export const dots: CalibrationGame = {
  id: 'dots', version: '1', requirements: { feedback: 'none', headPose: false },
  async run(context) {
    const marker = dot(context.mount);
    const progress = document.createElement('div');
    progress.dataset.role = 'progress';
    Object.assign(progress.style, { position: 'absolute', bottom: '4%', width: '100%', textAlign: 'center', font: '14px system-ui' });
    context.mount.append(progress);
    const count = targetSequence(context.preset).length;
    let label = '';
    try {
      return await playTargets(context, {
        show(i, p) { position(marker, p); label = `Look at the dot · ${i + 1} / ${count}`; },
        update(ratio, _ready, lost) {
          marker.style.outlineOffset = `${6 + 14 * (1 - ratio)}px`;
          const next = lost ? 'Face the camera to continue' : label;
          if (progress.textContent !== next) progress.textContent = next;
        },
        collect() {},
      });
    } finally { marker.remove(); progress.remove(); }
  },
};
