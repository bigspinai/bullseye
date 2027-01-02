// Simulated players. Each decides where to look and when to blink; its eyes go through the demos'
// simulator (so gaze arrives as slow, late and noisy as the profile says) into the same Night the scene runs.
import { gaussian, seededRandom } from '../_demo-app/shared/filters';
import { IDEAL, REALISTIC, SimCore, type SimProfile } from '../_demo-app/shared/sim-core';
import { layoutFor } from './layout';
import { Night, STEP_MS, type Outcome, type Snapshot, type Start } from './night';
import type { Level, Tuning } from './tuning';
import { middle, type Side, type Vec, type Zones } from './zones';

/** The scene's own layout at 1440 x 800, so accuracy means the same here as on screen. */
export const BOT_ZONES: Zones = layoutFor(1440, 800).zones;
const MIDDLE: Vec = { x: 675, y: 420 };

/** Gaze as measured on a recent laptop: 12.7 readings a second, 58 ms old. */
export const CAMERA: SimProfile = { name: 'realistic', gazeHz: 12.7, delayMs: 58, biasPx: 25, jitterPx: 25 };
export const GAZE = { instant: IDEAL, camera: CAMERA, simulator: REALISTIC } as const;
export type Gaze = keyof typeof GAZE;

type Look = Side | 'away';
export interface Bot {
  name: string;
  /** Seconds between decisions. */
  every: number;
  /** Seconds in transit between two places, looking at neither. */
  transit: number;
  decide(seen: Snapshot, at: Look, random: () => number, stayedS: number): Look;
  /** Seconds to the next blink, and how long it lasts. */
  blink(random: () => number): { inS: number; forMs: number } | null;
}

/** About 16 blinks a minute, unevenly spaced, each 130 to 250 ms. */
const humanBlink = (random: () => number) => ({ inS: Math.max(0.7, 3.4 * Math.exp(0.45 * gaussian(random))), forMs: 130 + random() * 120 });

/** How close a visitor looks, 0 to 1, from what is on screen: its bar. */
const seenCloseness = (v: { here: boolean; left: number }) => (v.here ? 1 - v.left + 0.05 : 0);
/** How badly a person judges that: for the one they are looking at, and for the one in the corner of the eye. */
const WITH_BARS = { at: 0.04, other: 0.09 };
const WITHOUT_BARS = { at: 0.05, other: 0.13 };

/**
 * Plays like a person who has understood the rule: watches whichever is closer, and stays until its ring has
 * closed. It misjudges the one in the corner of its eye, notices late, and now and then looks somewhere else altogether.
 */
const person = (name: string, hears: number, judges = WITH_BARS): Bot => ({
  name,
  every: 0.7,
  transit: 0.3,
  decide(seen, at, random, stayedS) {
    if (random() < 0.04) return 'away';
    const door = seenCloseness(seen.door) + gaussian(random) * (at === 'door' ? judges.at : judges.other);
    const window = seenCloseness(seen.window) + gaussian(random) * (at === 'window' ? judges.at : judges.other);
    if (!seen.window.here && !seen.door.here) return random() < 0.5 ? 'door' : 'window';
    if (at === 'away') return door > window ? 'door' : 'window';
    const other: Side = at === 'door' ? 'window' : 'door';
    // A bold one is heard as well as seen, most of the time.
    // Nobody lets go of a ring that has nearly closed.
    if (seen[other].bold && seen[at].charge < 0.5 && random() < hears) return other;
    // It holds on for the ring, unless the other is much closer.
    const pull = at === 'door' ? window - door : door - window;
    return pull > (stayedS < 0.6 || seen[at].charge > 0.05 ? 0.3 : 0.02) ? other : at;
  },
  blink: humanBlink,
});
export const human = person('human-like', 0.6);
/** The same person with the sound off: a bold one is only noticed if it happens to catch the eye. */
export const soundOff = person('human-like, sound off', 0.25);
/** The same person paying no attention to the bars, only to the figures. */
export const noBars = person('human-like, ignores the bars', 0.6, WITHOUT_BARS);
/** The same person noticing nothing but how near each looks. */
export const oblivious = person('human-like, never notices a bold one', 0);

const steady = (every: number, forMs = 170) => () => ({ inS: every, forMs });

export const stare = (side: Side): Bot => ({ name: `stares at the ${side}`, every: 0.7, transit: 0.3, decide: () => side, blink: humanBlink });
export const middleOfRoom: Bot = { name: 'looks at neither', every: 0.7, transit: 0.3, decide: () => 'away', blink: humanBlink };
export const metronome = (seconds: number): Bot => ({
  name: `swaps every ${seconds} s`, every: seconds, transit: 0.3, decide: (_s, at) => (at === 'door' ? 'window' : 'door'), blink: humanBlink,
});
/** Sees both clearly, holds each look long enough to win ground, answers a bold one, and still blinks every 4 s. */
export const careful = (blinkEvery = 4): Bot => ({
  name: `careful, blinks every ${blinkEvery} s`, every: 0.35, transit: 0.15,
  decide(seen, at, _random, stayedS) {
    const door = seenCloseness(seen.door);
    const window = seenCloseness(seen.window);
    if (at === 'away') return door >= window ? 'door' : 'window';
    const other: Side = at === 'door' ? 'window' : 'door';
    if (seen[other].bold && seen[at].charge < 0.5) return other;
    if (stayedS < 0.6 || seen[at].charge > 0.05) return at;
    return (at === 'door' ? window - door : door - window) > 0.001 ? (at === 'door' ? 'window' : 'door') : at;
  },
  blink: steady(blinkEvery),
});
/** Plays like the human-like bot but never blinks at all. Not possible for a person; it shows what blinking costs. */
export const unblinking: Bot = { ...human, name: 'human-like, never blinks', blink: () => null };
export const heavyBlinker: Bot = { ...human, name: 'human-like, 30 blinks a minute', blink: r => ({ inS: 1 + r() * 2, forMs: 130 + r() * 120 }) };
export const rareBlinker: Bot = { ...human, name: 'human-like, 8 blinks a minute', blink: r => ({ inS: 4 + r() * 7, forMs: 130 + r() * 120 }) };

/** As the opening usually leaves things. */
export const afterOpening = (door = 6, window = 6): Start => ({
  look: 'window', beings: { door: { here: true, place: door, creep: 0, charge: 0, back: 0 }, window: { here: true, place: window, creep: 0, charge: 0.4, back: 0 } },
});

export interface Run {
  outcome: Outcome;
  night: Night;
  /** Longest stretch between two blinks, s. */
  longestOpen: number;
}

export function play(bot: Bot, options: { seed: number; level?: Level; gaze?: Gaze; tuning?: Tuning; zones?: Zones; start?: Start }): Run {
  const zones = options.zones ?? BOT_ZONES;
  const random = seededRandom(options.seed * 7919 + 13);
  const sim = new SimCore(GAZE[options.gaze ?? 'instant'], options.seed * 104729 + 7);
  sim.setCalibrated(true);
  const night = new Night({
    level: options.level ?? 'standard', seed: options.seed, zones, accuracyPx: sim.medianErrorPx, now: 0,
    ...(options.tuning && { tuning: options.tuning }), ...(options.start && { start: options.start }),
  });
  let now = 0;
  sim.streams.gaze.on(s => night.onGaze(s, now));
  sim.streams.gap.on(g => night.onGap(g, now));
  sim.streams.blink.on(b => night.onBlink(b, now));
  sim.streams.head.on(h => night.onHead(h, now));
  sim.streams.eyesMoved.on(e => night.onEyesMoved(e, now));

  const spot = (look: Look): Vec => (look === 'away' ? MIDDLE : middle(zones[look]));
  let at: Look = 'away';
  let from = spot(at);
  let leftAt = -Infinity;
  let nextDecision = 0;
  let next = bot.blink(random);
  let nextBlink = next ? next.inS * 1000 : Infinity;
  let lastBlink = 0;
  let longestOpen = 0;
  while (!night.outcome && now < 400_000) {
    now += STEP_MS * 2;
    if (now >= nextDecision) {
      nextDecision = now + bot.every * 1000;
      const to = bot.decide(night.snapshot(), at, random, (now - leftAt) / 1000 - bot.transit);
      if (to !== at) {
        from = spot(at);
        at = to;
        leftAt = now;
        nextDecision += bot.transit * 1000;
      }
    }
    const k = Math.min(1, (now - leftAt) / (bot.transit * 1000));
    const target = spot(at);
    sim.setPointer({ x: from.x + (target.x - from.x) * k, y: from.y + (target.y - from.y) * k }, now);
    if (next && now >= nextBlink) {
      sim.blink(next.forMs, now);
      longestOpen = Math.max(longestOpen, (now - lastBlink) / 1000);
      lastBlink = now;
      next = bot.blink(random);
      nextBlink = now + (next?.inS ?? Infinity) * 1000;
    }
    sim.tick(now);
    night.update(now);
  }
  if (!night.outcome) throw new Error('the night never ended');
  return { outcome: night.outcome, night, longestOpen: Math.max(longestOpen, (now - lastBlink) / 1000) };
}

export interface Tally {
  runs: number; survived: number; lossTimes: number[]; lostToDoor: number; lostToWindow: number; blinksPerMinute: number; awayFor: number[];
}
export function tally(bot: Bot, runs: number, options: Omit<Parameters<typeof play>[1], 'seed'> = {}, firstSeed = 1): Tally {
  const out: Tally = { runs, survived: 0, lossTimes: [], lostToDoor: 0, lostToWindow: 0, blinksPerMinute: 0, awayFor: [] };
  for (let i = 0; i < runs; i++) {
    const { outcome, night } = play(bot, { ...options, seed: firstSeed + i });
    out.blinksPerMinute += night.blinksPerMinute / runs;
    if (outcome.kind === 'survived') out.survived++;
    else {
      out.lossTimes.push(outcome.t);
      out.awayFor.push(outcome.awayFor);
      if (outcome.side === 'door') out.lostToDoor++;
      else out.lostToWindow++;
    }
  }
  return out;
}
export const lateShare = (t: Tally, after = 120): number => (t.lossTimes.length ? t.lossTimes.filter(s => s >= after).length / t.lossTimes.length : NaN);
