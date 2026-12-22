// ?debug=1: each gaze reading drawn where and when it was measured, with its accuracy circle,
// plus a blink log, head pose, rates and fps. A reading fades out over a second and is never
// moved, extended or replaced by a guess; when readings stop, the screen shows nothing.
import { h } from './dom';
import { median, RateMeter } from './filters';
import type { Session } from './session';
import { saveRecording, startRecording, type GazeSample, type HeadPose, type Tracker } from './tracker-adapter';
import type { Recorder } from './recorder';

export function mountDebugOverlay(session: Session, extra: () => string = () => ''): void {
  const canvas = h('canvas', { class: 'debug-canvas' });
  const text = h('div');
  const recordButton = h('button', { type: 'button' }, 'Record');
  const panel = h('div', { class: 'debug-panel' }, text, h('div', { class: 'row' }, recordButton));
  document.body.append(canvas, panel);
  const g = canvas.getContext('2d')!;

  let tracker: Tracker | null = null;
  let offs: (() => void)[] = [];
  let readings: GazeSample[] = [];
  let ages: number[] = [];
  let gaps = 0;
  let lastGap = '';
  let blinks: string[] = [];
  let head: HeadPose | null = null;
  let stiffUntil = 0;
  const gazeRate = new RateMeter();
  const headRate = new RateMeter();
  let recorder: Recorder | null = null;
  let frames = 0;
  let fps = 0;
  let fpsSince = performance.now();

  function attach() {
    if (session.tracker === tracker) return;
    offs.forEach(off => off());
    offs = [];
    tracker = session.tracker;
    readings = [];
    ages = [];
    blinks = [];
    head = null;
    if (!tracker) return;
    offs.push(
      tracker.onGaze(s => {
        readings.push(s);
        if (readings.length > 8) readings.shift();
        ages.push(s.ageMs);
        if (ages.length > 40) ages.shift();
        gazeRate.mark(performance.now());
      }),
      tracker.onGazeGap(gap => {
        gaps++;
        lastGap = gap.reason;
      }),
      tracker.onBlink(e => {
        if (e.phase === 'end') {
          blinks.push(`${Math.round(e.durationMs ?? 0)} ms`);
          if (blinks.length > 5) blinks.shift();
        }
      }),
      tracker.onHead(p => {
        head = p;
        headRate.mark(performance.now());
      }),
      tracker.onEyesMoved(() => {
        stiffUntil = performance.now() + 300;
      }),
    );
  }
  session.changed.on(attach);
  attach();

  recordButton.addEventListener('click', () => {
    if (!tracker) return;
    if (recorder) {
      saveRecording(recorder.stop(), `session-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}`);
      recorder = null;
      recordButton.textContent = 'Record';
    } else {
      recorder = startRecording(tracker);
      recordButton.textContent = 'Stop and save';
    }
  });

  function frame(now: number) {
    requestAnimationFrame(frame);
    frames++;
    if (now - fpsSince >= 500) {
      fps = (frames * 1000) / (now - fpsSince);
      frames = 0;
      fpsSince = now;
    }
    const dpr = devicePixelRatio;
    if (canvas.width !== Math.round(innerWidth * dpr) || canvas.height !== Math.round(innerHeight * dpr)) {
      canvas.width = Math.round(innerWidth * dpr);
      canvas.height = Math.round(innerHeight * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, innerWidth, innerHeight);
    const accuracy = tracker?.accuracyPx() ?? null;
    for (const r of readings) {
      const sinceDelivery = now - (r.t + r.ageMs);
      const alpha = Math.max(0, 1 - sinceDelivery / 1000);
      if (alpha <= 0) continue;
      const colour = r.state === 'calibrated' ? '122, 70, 200' : '120, 120, 120';
      g.fillStyle = `rgba(${colour}, ${alpha * 0.9})`;
      g.beginPath();
      g.arc(r.x, r.y, 5, 0, Math.PI * 2);
      g.fill();
      if (accuracy !== null && r.state === 'calibrated') {
        g.strokeStyle = `rgba(${colour}, ${alpha * 0.55})`;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(r.x, r.y, accuracy, 0, Math.PI * 2);
        g.stroke();
      }
    }
    const s = tracker?.stats();
    text.textContent = [
      `tracker   ${tracker ? `${tracker.kind} · ${tracker.state()}` : 'none'}`,
      `gaze      ${gazeRate.perSecond(now).toFixed(1)}/s · age ${ages.length ? Math.round(median(ages)) : '–'} ms · gaps ${gaps}${lastGap ? ` (${lastGap})` : ''}`,
      `accuracy  ${accuracy === null ? 'not calibrated' : `${Math.round(accuracy)} px median · ${Math.round(tracker?.worstPx() ?? 0)} px worst`}`,
      `eyes      ${now < stiffUntil ? 'MOVED' : '·'}   blinks ${blinks.join(', ') || '–'}`,
      s?.lids ? `lids      ${s.lids.left.toFixed(2)} ${s.lids.right.toFixed(2)} · open ${s.lids.open.toFixed(2)} · shut above ${s.lids.start.toFixed(2)} · ${s.lids.closed ? 'SHUT' : 'open'}` : '',
      `head      ${head ? `${head.x.toFixed(0)}, ${head.y.toFixed(0)}, ${head.z.toFixed(0)} mm · ${headRate.perSecond(now).toFixed(0)}/s` : '–'}`,
      `page      ${fps.toFixed(0)} fps · isolated ${globalThis.crossOriginIsolated ? 'yes' : 'no'}${s?.cpuThreads ? ` · ${s.cpuThreads} threads` : ''}`,
      recorder ? `recording ${recorder.count()} events` : '',
      extra(),
    ].filter(Boolean).join('\n');
  }
  requestAnimationFrame(frame);
}
