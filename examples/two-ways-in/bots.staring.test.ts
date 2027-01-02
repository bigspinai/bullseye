// Ways to play that must never work.
// Seeds are fixed, so these are repeatable. The target is that no way of playing without paying attention wins half its nights.
// The bots.*.test.ts files are split so they run side by side.
import { describe, expect, it } from 'vitest';
import { metronome, middleOfRoom, stare, tally } from './bots';

describe('on Standard', () => {
  it.each(['instant', 'simulator'] as const)('watching one way in only, or neither, always loses with %s gaze', gaze => {
    for (const bot of [stare('door'), stare('window'), middleOfRoom]) expect(tally(bot, 60, { gaze }).survived).toBe(0);
  }, 60_000);

  // Two to three seconds is one closed ring each, turn and turn about: that is playing well, and it wins.
  it.each([1, 1.5, 4, 5, 6])('swapping every %s s by the clock, without paying attention, wins less often than playing', every => {
    const { survived } = tally(metronome(every), 100, { gaze: 'camera' });
    expect(survived / 100).toBeLessThan(0.5);
  }, 60_000);

  // Late readings make a quick glance look like a long one. What it was paid has to be taken back.
  it.each([1, 1.5])('darting to and fro every %s s does not pay on the slow simulator either, where playing wins 85% of nights', every => {
    expect(tally(metronome(every), 100, { gaze: 'simulator' }).survived / 100).toBeLessThan(0.5);
  }, 60_000);
});
