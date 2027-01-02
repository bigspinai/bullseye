// The story's beginning: short, never stuck, never lost, never says a thing that has not happened, and runs on
// into the night without anyone moving.
import { describe, expect, it } from 'vitest';
import { BOT_ZONES } from './bots';
import { Night } from './night';
import { MOMENTS, Opening } from './opening';
import { OPENING_NEAREST } from './tuning';
import { middle, type Side } from './zones';

type Look = Side | 'away' | 'gone';
interface Said { name: string; line: string; at: number; door: number; window: number; doorHere: boolean; windowHere: boolean }
/**
 * Plays an opening at camera speed. `where` says where to look at each moment, half a second after its line
 * comes up; `blinkAt` when to blink, in seconds.
 */
function run(where: (name: string, shownS: number) => Look, blinkAt: readonly number[] = [], from = { slow: 0.5 }) {
  const options = { level: 'standard', seed: 3, zones: BOT_ZONES, accuracyPx: 40, now: 0 } as const;
  const opening = new Opening(options);
  const { night } = opening;
  const said: Said[] = [];
  let now = 0;
  let shutAt: number | null = null;
  let since = 0;
  let look: Look = 'away';
  const waiting = [...blinkAt];
  for (let i = 0; !opening.done && now < 120_000; i++) {
    now += 1000 / 60;
    const name = opening.moment ?? 'over';
    if (said[said.length - 1]?.name !== name) {
      const { door, window } = night.snapshot();
      said.push({ name, line: opening.line, at: now / 1000, door: door.place, window: window.place, doorHere: door.here, windowHere: window.here });
      since = now;
    }
    if ((now - since) / 1000 > from.slow) look = where(name, (now - since) / 1000);
    if (look === 'gone') {
      if (i % 4 === 0) night.onGap({ t: now, reason: 'no-face' }, now);
    } else {
      night.onHead({ t: now }, now);
      const p = look === 'away' ? { x: 675, y: 420 } : middle(BOT_ZONES[look]);
      if (i % 5 === 0) {
        if (shutAt === null) night.onGaze({ ...p, t: now, state: 'calibrated' }, now);
        else night.onGap({ t: now, reason: 'blink' }, now);
      }
    }
    if (shutAt === null && waiting[0] !== undefined && now / 1000 >= waiting[0]) {
      waiting.shift();
      night.onBlink({ phase: 'start', t: (shutAt = now) }, now);
    } else if (shutAt !== null && now - shutAt > 150) {
      night.onBlink({ phase: 'end', t: now, durationMs: 150 }, now);
      shutAt = null;
    }
    opening.update(now);
    const s = night.snapshot();
    expect(Math.max(s.door.place, s.window.place)).toBeLessThanOrEqual(OPENING_NEAREST);
    expect(night.outcome).toBeNull();
  }
  return { opening, night, said, options, now, seconds: now / 1000, at: (name: string) => said.find(s => s.name === name) };
}
/** Looks where the story points. */
const follows = (name: string): Look => (({ door: 'door', window: 'window', stare: 'door', another: 'window' }) as Record<string, Look>)[name] ?? 'window';
const usual = [4, 8, 12, 16];

describe('the opening', () => {
  it('takes under ten seconds', () => {
    const { opening, seconds } = run(follows, usual);
    expect(opening.done).toBe(true);
    expect(seconds).toBeGreaterThan(5);
    expect(seconds).toBeLessThan(10);
  });
  it('shows both ways in empty, then someone in the corridor, then someone at the window', () => {
    const { at, night } = run(follows, usual);
    expect(at('window')).toMatchObject({ doorHere: false, windowHere: false });
    expect(at('stare')).toMatchObject({ doorHere: true, windowHere: false });
    expect(at('another')).toMatchObject({ doorHere: true, windowHere: true });
    expect(night.log.moves[0]!.side).toBe('door');
  });
  it('brings in the display as it first means something: each bar with its way in, and the clock with the night', () => {
    const { opening } = run(follows, usual);
    expect(new Opening({ level: 'standard', seed: 3, zones: BOT_ZONES, accuracyPx: 40, now: 0 }).shows).toEqual({ door: true, window: false, clock: false });
    expect(opening.shows).toEqual({ door: true, window: true, clock: false });
  });
  it('shows what each part does by its doing it: the ring closes and one falls back, then a bar runs down while you look elsewhere', () => {
    const { night, at } = run(follows);
    const told = night.drain();
    const driven = told.find(e => e.kind === 'driven');
    expect(driven).toMatchObject({ side: 'door' });
    expect(told.filter(e => e.kind === 'back' && e.side === 'door').length).toBeGreaterThanOrEqual(2);
    expect(told.some(e => e.kind === 'advance' && e.side === 'door' && !e.blink && e.t > at('another')!.at - 0.1)).toBe(true);
  });
  it('never speaks of someone who is not there', () => {
    const about: Record<string, 'doorHere' | 'windowHere'> = { stare: 'doorHere', another: 'windowHere' };
    for (const look of ['door', 'window', 'away', 'follow'] as const) for (const blinks of [[], usual, [2, 5, 6.1, 9.3]]) for (const slow of [0, 0.5, 1.2]) {
      for (const s of run(look === 'follow' ? follows : () => look, blinks, { slow }).said) if (about[s.name]) expect(s[about[s.name]!]).toBe(true);
    }
  });
  it('never gets stuck, whatever the viewer does', () => {
    for (const look of ['door', 'window', 'away'] as const) for (const blinks of [[], usual]) {
      const { opening, seconds } = run(() => look, blinks);
      expect(opening.done).toBe(true);
      expect(seconds).toBeLessThan(MOMENTS.reduce((s, m) => s + m.most, 0) + 1);
    }
  });
  it('waits while the face is lost', () => {
    let gone = 0;
    expect(run(name => (name === 'stare' && gone++ < 600 ? 'gone' : follows(name)), usual).seconds).toBeGreaterThan(14);
  });
  it('measures how far off the tracker is on both ways in', () => {
    const { night } = run(follows, usual);
    expect(night.checks.door.length).toBeGreaterThan(5);
    expect(night.checks.window.length).toBeGreaterThan(5);
  });
});

describe('from the opening to the night', () => {
  it('leaves everyone exactly where they stand, with their bars and rings as they were', () => {
    const { opening, night, options, now } = run(follows, usual);
    const before = night.snapshot();
    expect(before).toMatchObject({ door: { here: true }, window: { here: true } });
    const next = new Night({ ...options, now, start: opening.handover });
    const after = next.snapshot();
    expect(after).toMatchObject({ t: 0, watching: before.watching });
    for (const side of ['door', 'window'] as const) {
      expect(after[side].place).toBe(before[side].place);
      expect(after[side].left).toBeCloseTo(before[side].left, 5);
      expect(after[side].charge).toBeCloseTo(before[side].charge, 5);
    }
    next.update(now + 200);
    expect(next.drain().filter(e => e.kind === 'arrive')).toEqual([]);
  });
});
