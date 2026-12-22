// ?gaze=1: shows, in any demo, where the tracker reads the visitor's eyes. Each calibrated
// reading is drawn where it was measured, as a soft ring the size of the tracker's measured
// error, and fades out in under a second. Nothing is moved, joined up or kept alive: when
// readings stop, the screen shows nothing. The debug overlay (?debug=1) is the version with numbers.
import { h } from './dom';
import type { Session } from './session';
import type { GazeSample, Tracker } from './tracker-adapter';

const FADE_MS = 700;

export function mountGazeView(session: Session): void {
  const canvas = h('canvas', { class: 'gaze-view', 'aria-hidden': 'true' });
  const note = h('div', { class: 'gaze-note' });
  document.body.append(canvas, note);
  const g = canvas.getContext('2d')!;

  let tracker: Tracker | null = null;
  let off: (() => void) | null = null;
  let readings: GazeSample[] = [];

  function attach() {
    if (session.tracker === tracker) return;
    off?.();
    off = null;
    tracker = session.tracker;
    readings = [];
    if (!tracker) return;
    off = tracker.onGaze(sample => {
      // Only calibrated readings: a provisional one is not where the eyes are.
      if (sample.state !== 'calibrated') return;
      readings.push(sample);
      if (readings.length > 6) readings.shift();
    });
  }
  session.changed.on(attach);
  attach();

  let said = '';
  function frame(now: number) {
    requestAnimationFrame(frame);
    const dpr = devicePixelRatio;
    if (canvas.width !== Math.round(innerWidth * dpr) || canvas.height !== Math.round(innerHeight * dpr)) {
      canvas.width = Math.round(innerWidth * dpr);
      canvas.height = Math.round(innerHeight * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, innerWidth, innerHeight);
    const tracking = tracker?.state() === 'tracking';
    const accuracy = tracker?.accuracyPx() ?? null;
    const text = !tracker || !session.running ? 'Gaze view: nothing is running'
      : !tracking ? 'Gaze view: shows once your eyes are calibrated'
      : `Gaze view: the ring is where the tracker reads your eyes${accuracy === null ? '' : `, give or take ${Math.round(accuracy)} px`}`;
    if (text !== said) note.textContent = said = text;
    if (!tracking) return;
    const r = Math.min(160, Math.max(36, accuracy ?? 70));
    for (const reading of readings) {
      const alpha = 1 - (now - (reading.t + reading.ageMs)) / FADE_MS;
      if (alpha <= 0) continue;
      const { x, y } = reading;
      const glow = g.createRadialGradient(x, y, 0, x, y, r * 1.25);
      glow.addColorStop(0, `rgba(255, 226, 170, ${0.3 * alpha})`);
      glow.addColorStop(0.7, `rgba(255, 226, 170, ${0.12 * alpha})`);
      glow.addColorStop(1, 'rgba(255, 226, 170, 0)');
      g.fillStyle = glow;
      g.beginPath();
      g.arc(x, y, r * 1.25, 0, Math.PI * 2);
      g.fill();
      // A light ring inside a dark one, so it shows on a light page and on a dark film alike.
      g.lineWidth = 3.5;
      g.strokeStyle = `rgba(30, 24, 40, ${0.5 * alpha})`;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = 1.5;
      g.strokeStyle = `rgba(255, 255, 255, ${0.85 * alpha})`;
      g.stroke();
    }
  }
  requestAnimationFrame(frame);
}
