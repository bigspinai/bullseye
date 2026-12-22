import { describe, expect, it } from 'vitest';
import { BlinkDetector, PackageBlinkDetector } from './blink-detector';

const open = (t: number) => ({ t, state: 'calibrated', reason: null, eyes: 'open' });
const blink = (t: number) => ({ t, state: 'missing', reason: 'blink', eyes: 'closed' });
const missing = (t: number, reason: string) => ({ t, state: 'missing', reason, eyes: 'unknown' });

describe('blink events from the face loop', () => {
  /** Eyelids over time: open, then closed around each centre, the way a lid goes down and up. Blendshape values, 30 frames a second. */
  const watch = (centres: number[], phase: number, width = 45, open = 0.12, shut = 0.8) => {
    const d = new BlinkDetector();
    const starts: number[] = [];
    for (let i = 0; i < 90; i++) {
      const t = phase + (i * 1000) / 30;
      const lid = open + (shut - open) * Math.max(0, ...centres.map(c => Math.exp(-(((t - c) / width) ** 2) / 2)));
      if (d.push(t, lid, lid)?.phase === 'start') starts.push(t);
    }
    return starts.length;
  };

  it('tells two quick blinks apart, wherever the frames fall, when the eyes open in between', () => {
    for (let phase = 0; phase < 33; phase += 3) {
      expect(watch([1500], phase)).toBe(1);
      for (const apart of [260, 300, 400, 500]) expect(watch([1500, 1500 + apart], phase), `${apart} ms apart`).toBe(2);
    }
  });
});

describe('the open-eye level', () => {
  /** Five blinks, a second and a half apart, by somebody whose open eyes read `open`. */
  const blinks = (open: number, shut: number, before = 3000) => {
    const d = new BlinkDetector();
    const seen = { start: 0, end: 0 };
    for (let i = 0; i < 360; i++) {
      const t = (i * 1000) / 30;
      const lid = open + (shut - open) * Math.max(0, ...[0, 1, 2, 3, 4].map(n => Math.exp(-(((t - before - n * 1500) / 70) ** 2) / 2)));
      const event = d.push(t, lid, lid);
      if (event) seen[event.phase]++;
    }
    return seen;
  };

  it('does not have to be low: lids half down over a laptop still blink, every time', () => {
    for (const open of [0.05, 0.1, 0.2, 0.3, 0.34, 0.4, 0.45]) expect(blinks(open, 0.85), `open eyes at ${open}`).toEqual({ start: 5, end: 5 });
  });

  it('nor known before the first blink', () => {
    for (const open of [0.1, 0.3, 0.36]) expect(blinks(open, 0.85, 300), `open eyes at ${open}`).toEqual({ start: 5, end: 5 });
  });

  it('eyes held shut are one closure, however long', () => {
    const d = new BlinkDetector();
    const events = [];
    for (let i = 0; i < 300; i++) {
      const lid = i > 60 && i < 240 ? 0.8 + 0.06 * Math.sin(i) : 0.15;
      const event = d.push((i * 1000) / 30, lid, lid);
      if (event) events.push(event.phase);
    }
    expect(events).toEqual(['start', 'end']);
  });
});

describe('blink events from the tracker package readings', () => {
  it('starts on the first blink reading and ends on the next reading with open eyes', () => {
    const d = new PackageBlinkDetector();
    expect(d.push(open(0))).toBeNull();
    expect(d.push(blink(66))).toEqual({ phase: 'start', t: 66 });
    expect(d.push(blink(100))).toBeNull();
    expect(d.push(blink(133))).toBeNull();
    expect(d.push(open(200))).toEqual({ phase: 'end', t: 200, durationMs: 134 });
    expect(d.push(open(266))).toBeNull();
  });

  it('counts a reading that reports closed eyes, even when it carries a position', () => {
    const d = new PackageBlinkDetector();
    d.push(open(0));
    expect(d.push({ t: 50, state: 'calibrated', reason: null, eyes: 'closed' })?.phase).toBe('start');
    expect(d.push(open(300))?.durationMs).toBe(250);
  });

  it('does not end a blink on a reading that says nothing about the eyes, and drops it when the face is lost', () => {
    const d = new PackageBlinkDetector();
    d.push(open(0));
    d.push(blink(50));
    expect(d.push(missing(90, 'stale'))).toBeNull();
    expect(d.closed).toBe(true);
    expect(d.push(missing(120, 'no-face'))).toBeNull();
    expect(d.closed).toBe(false);
    // No end event was invented for the blink that was cut off.
    expect(d.push(open(400))).toBeNull();
  });
});
