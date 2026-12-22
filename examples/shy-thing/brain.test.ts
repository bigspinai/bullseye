// Behaviour tests against the realistic simulator (4 readings a second, 250 ms late, noisy),
// in fake time. A scripted viewer plays the way a person would: leave a berry, look away,
// repeat, then trade slow blinks. Never tuned against ideal input.
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../_demo-app/shared/filters';
import { REALISTIC, SimCore } from '../_demo-app/shared/sim-core';
import { ReplayCore, type Recording } from '../_demo-app/shared/recorder';
import { ShyBrain, TRUST_FRIEND, type Vec, type World } from './brain';
import { buildScene } from './scene';

const WIDTH = 1440;
const HEIGHT = 800;

function rig(seed: number, trust = 0) {
  const sim = new SimCore(REALISTIC, seed);
  sim.setCalibrated(true);
  const scene = buildScene(WIDTH, HEIGHT, sim.medianErrorPx);
  const brain = new ShyBrain(scene.world, { accuracyPx: sim.medianErrorPx, trust, random: seededRandom(seed + 1), now: 0 });
  let now = 0;
  sim.streams.gaze.on(s => brain.onGaze(s, now));
  sim.streams.blink.on(e => brain.onBlink(e, now));
  sim.streams.eyesMoved.on(e => brain.onEyesMoved(e, now));
  const step = (look: Vec | null) => {
    now += 1000 / 60;
    sim.setPointer(look, now);
    sim.tick(now);
    brain.update(now);
  };
  return { sim, brain, scene, world: scene.world, step, now: () => now };
}

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where a person would rest their eyes to leave a berry: on the table, well away from the creature. */
function berryPatch(world: World, creature: Vec): Vec {
  const y = (world.table.y0 + world.table.y1) / 2;
  const candidates = [0.25, 0.5, 0.75].map(k => ({ x: world.table.x0 + (world.table.x1 - world.table.x0) * k, y }));
  return candidates.sort((a, b) => dist(b, creature) - dist(a, creature))[0]!;
}

/** Somewhere off to the side, far from both the creature and the berry. */
function farAway(world: World, ...avoid: Vec[]): Vec {
  const corners = [{ x: 80, y: 60 }, { x: world.width - 80, y: 60 }, { x: world.width / 2, y: 40 }];
  return corners.sort((a, b) => Math.min(...avoid.map(p => dist(b, p))) - Math.min(...avoid.map(p => dist(a, p))))[0]!;
}

function playArc(seed: number) {
  const r = rig(seed);
  const { brain, world } = r;
  let closeEyesUntil = 0;
  while (r.now() < 240_000 && brain.exchanges === 0) {
    const snap = brain.snapshot(r.now());
    let look: Vec;
    if (brain.trust >= TRUST_FRIEND && brain.berries.length === 0) {
      // Friends now: look at it, and answer its slow blink with one of ours.
      look = snap.pos;
      if (brain.state === 'await' && r.now() > closeEyesUntil + 600) {
        r.sim.blink(400, r.now());
        closeEyesUntil = r.now() + 400;
      }
    } else if (brain.berries.length === 0) {
      look = berryPatch(world, snap.pos);
    } else {
      look = farAway(world, snap.pos, ...brain.berries);
    }
    r.step(look);
  }
  return { seconds: r.now() / 1000, brain };
}

describe('The Shy Thing on realistic gaze', () => {
  it('reaches the slow-blink hello in under 3 minutes', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { seconds, brain } = playArc(seed);
      expect(brain.exchanges, `seed ${seed}: no hello after ${seconds.toFixed(0)} s (trust ${brain.trust}, caught ${brain.catches}, eaten ${brain.eaten})`).toBeGreaterThan(0);
      expect(seconds, `seed ${seed}`).toBeLessThan(180);
    }
  });

  it('is not caught while the viewer looks far away from it', () => {
    // Acceptance: under 1 false catch a minute while fixating more than 2 x radius away.
    let catches = 0;
    const minutes = 3 * 4;
    for (const seed of [11, 12, 13, 14]) {
      const r = rig(seed);
      while (r.now() < 180_000) {
        const pos = r.brain.snapshot(r.now()).pos;
        // Hold a fixation at least 2 x radius (plus the simulator's own offset) from the creature.
        const options = [{ x: 120, y: 80 }, { x: WIDTH - 120, y: 80 }, { x: WIDTH / 2, y: 60 }];
        r.step(options.sort((a, b) => dist(b, pos) - dist(a, pos))[0]!);
      }
      catches += r.brain.catches;
    }
    expect(catches / minutes).toBeLessThan(1);
  });

  it('gets caught when looked at, and hides', () => {
    const r = rig(21);
    while (r.brain.state !== 'peeking' && r.now() < 30_000) r.step({ x: WIDTH / 2, y: 40 });
    expect(r.brain.state).toBe('peeking');
    const began = r.now();
    while (r.brain.catches === 0 && r.now() < began + 5000) r.step(r.brain.snapshot(r.now()).pos);
    expect(r.brain.catches).toBe(1);
    while (r.brain.state !== 'hidden' && r.now() < began + 8000) r.step({ x: WIDTH / 2, y: 40 });
    expect(r.brain.state).toBe('hidden');
  });

  it('never creeps while the viewer looks at it or at the berry', () => {
    const r = rig(31);
    while (r.brain.berries.length === 0 && r.now() < 60_000) r.step(berryPatch(r.world, r.brain.snapshot(r.now()).pos));
    const berry = r.brain.berries[0]!;
    // Keep staring at the berry: it may notice, but it must not walk.
    let moved = 0;
    let previous = r.brain.snapshot(r.now()).pos;
    const until = r.now() + 8000;
    while (r.now() < until) {
      r.step(berry);
      const snap = r.brain.snapshot(r.now());
      if (snap.state === 'approach') moved += dist(snap.pos, previous);
      previous = snap.pos;
    }
    expect(moved).toBeLessThan(r.world.unit);
  });

  it('still gets there with a viewer who keeps looking straight at it', () => {
    // Someone who cannot resist: stares at it the first four times it peeks, and afterwards
    // steals a half-second look at it every fifteen seconds. (At every ten seconds the spec's numbers
    // stall: each catch costs half a berry and a whole trip, so trust never passes 1.)
    for (const seed of [61, 62, 63, 64]) {
      const r = rig(seed);
      const { brain, world } = r;
      let closeEyesUntil = 0;
      while (r.now() < 240_000 && brain.exchanges === 0) {
        const snap = brain.snapshot(r.now());
        const visible = brain.state !== 'hidden' && brain.state !== 'caught' && brain.state !== 'cower';
        const stealing = brain.catches >= 4 && r.now() % 15_000 < 500;
        let look: Vec;
        if (visible && brain.trust < TRUST_FRIEND && (brain.catches < 4 || stealing)) look = snap.pos;
        else if (brain.trust >= TRUST_FRIEND && brain.berries.length === 0) {
          look = snap.pos;
          if (brain.state === 'await' && r.now() > closeEyesUntil + 600) {
            r.sim.blink(400, r.now());
            closeEyesUntil = r.now() + 400;
          }
        } else if (brain.berries.length === 0) look = berryPatch(world, snap.pos);
        else look = farAway(world, snap.pos, ...brain.berries);
        r.step(look);
      }
      expect(brain.catches, `seed ${seed}`).toBeGreaterThanOrEqual(4);
      expect(brain.exchanges, `seed ${seed}: no hello after ${(r.now() / 1000).toFixed(0)} s (trust ${brain.trust}, caught ${brain.catches}, eaten ${brain.eaten})`).toBeGreaterThan(0);
      expect(r.now() / 1000, `seed ${seed}`).toBeLessThan(180);
    }
  });

  it('freezes when the eyes jump, until a reading says where they landed', () => {
    const r = rig(71);
    while (r.brain.state !== 'approach' && r.now() < 60_000) {
      const pos = r.brain.snapshot(r.now()).pos;
      r.step(r.brain.berries.length ? farAway(r.world, pos, ...r.brain.berries) : berryPatch(r.world, pos));
    }
    expect(r.brain.state).toBe('approach');
    // Let it get going, then jump the eyes to a point near it but outside the looked-at radius.
    const away = farAway(r.world, r.brain.snapshot(r.now()).pos, ...r.brain.berries);
    for (let i = 0; i < 60; i++) r.step(away);
    // The eyes jump toward it, and then no reading arrives (the tracker lost them mid-glance).
    const here = r.brain.snapshot(r.now()).pos;
    r.step({ x: here.x, y: here.y - r.brain.radius * 3 });
    expect(r.brain.snapshot(r.now()).stiff).toBe(true);
    // Any hop already in the air lands (180 ms). After that it must not take another step:
    // not while it is stiff, and not afterwards on a reading from before the jump.
    for (let i = 0; i < 12; i++) r.step(null);
    const landed = r.brain.snapshot(r.now()).pos;
    for (let i = 0; i < 150; i++) r.step(null);
    expect(dist(r.brain.snapshot(r.now()).pos, landed)).toBeLessThan(1);
    expect(r.brain.catches).toBe(0);
    // The eyes are found again, far away: it relaxes and carries on.
    for (let i = 0; i < 240; i++) r.step(away);
    expect(dist(r.brain.snapshot(r.now()).pos, landed)).toBeGreaterThan(r.world.unit * 0.5);
  });

  it('from trust 3, cowers at a look instead of bolting, and bolts if the stare continues', () => {
    const bring = (seed: number) => {
      const r = rig(seed, 4);
      while (!(r.brain.state === 'out' && r.brain.snapshot(r.now()).layer === 'front') && r.now() < 90_000) {
        const pos = r.brain.snapshot(r.now()).pos;
        r.step(r.brain.berries.length ? farAway(r.world, pos, ...r.brain.berries) : berryPatch(r.world, pos));
      }
      expect(r.brain.state).toBe('out');
      return r;
    };
    // A glance: it cowers where it is, then carries on out in the open.
    const glance = bring(101);
    while (glance.brain.catches === 0 && glance.now() < 120_000) glance.step(glance.brain.snapshot(glance.now()).pos);
    expect(glance.brain.state).toBe('cower');
    const away = farAway(glance.world, glance.brain.snapshot(glance.now()).pos);
    for (let i = 0; i < 150; i++) glance.step(away);
    expect(glance.brain.state).not.toBe('hidden');
    expect(glance.brain.catches).toBe(1);
    // A stare: it cowers, peeks, finds you still looking, and runs for cover.
    const stare = bring(102);
    const until = stare.now() + 12_000;
    let hid = false;
    while (stare.now() < until && !hid) {
      stare.step(stare.brain.snapshot(stare.now()).pos);
      hid = stare.brain.catches > 0 && stare.brain.state === 'hidden';
    }
    expect(hid).toBe(true);
    expect(stare.brain.catches).toBe(1);
  });

  it('as a friend, comes over to a berry while you watch, then trades slow blinks', () => {
    const r = rig(81, 9);
    const { brain, world } = r;
    while ((brain.state !== 'trusting' || brain.snapshot(r.now()).layer !== 'front') && r.now() < 30_000) r.step({ x: world.width / 2, y: 40 });
    expect(brain.state).toBe('trusting');
    const start = brain.snapshot(r.now()).pos;
    const patch = { x: start.x < world.width / 2 ? world.table.x1 - 60 : world.table.x0 + 60, y: (world.table.y0 + world.table.y1) / 2 };
    // Keep looking at the patch: a berry lands, and a friend walks over without waiting for you to look away.
    const until = r.now() + 20_000;
    while (r.now() < until && brain.eaten === 0) r.step(patch);
    expect(brain.eaten).toBe(1);
    expect(brain.catches).toBe(0);
    let closeEyesUntil = 0;
    const deadline = r.now() + 20_000;
    while (brain.exchanges === 0 && r.now() < deadline) {
      if (brain.state === 'await' && r.now() > closeEyesUntil + 600) {
        r.sim.blink(400, r.now());
        closeEyesUntil = r.now() + 400;
      }
      r.step(brain.snapshot(r.now()).pos);
    }
    expect(brain.exchanges).toBe(1);
  });

  it('does not count a quick blink as a slow-blink reply', () => {
    const r = rig(91, 9);
    const { brain, world } = r;
    while ((brain.state !== 'trusting' || brain.snapshot(r.now()).layer !== 'front') && r.now() < 30_000) r.step({ x: world.width / 2, y: 40 });
    let blinked = 0;
    const deadline = r.now() + 30_000;
    while (r.now() < deadline) {
      if (brain.state === 'await' && r.now() > blinked + 900) {
        r.sim.blink(120, r.now());
        blinked = r.now();
      }
      r.step(brain.snapshot(r.now()).pos);
    }
    expect(blinked).toBeGreaterThan(0);
    expect(brain.exchanges).toBe(0);
  });

  it('ignores gaze that was not calibrated, and never reacts with no gaze at all', () => {
    const r = rig(41);
    r.sim.setCalibrated(false);
    while (r.now() < 20_000) r.step({ x: WIDTH / 2, y: HEIGHT * 0.7 });
    expect(r.brain.state).toBe('hidden');
    expect(r.brain.berries.length).toBe(0);
  });

  it('plays the same from a recorded session', () => {
    // Record a simulated session, then replay it through a fresh brain: same outcome.
    const sim = new SimCore(REALISTIC, 51);
    sim.setCalibrated(true);
    const scene = buildScene(WIDTH, HEIGHT, sim.medianErrorPx);
    const events: Recording['events'] = [];
    let now = 0;
    sim.streams.gaze.on(e => events.push({ k: 'gaze', ...e, at: now }));
    sim.streams.blink.on(e => events.push({ k: 'blink', ...e, at: now }));
    sim.streams.eyesMoved.on(e => events.push({ k: 'moved', ...e, at: now }));
    const run = (brain: ShyBrain, tick: () => void) => {
      while (now < 60_000) {
        now += 1000 / 60;
        tick();
        brain.update(now);
      }
    };
    const live = new ShyBrain(scene.world, { accuracyPx: sim.medianErrorPx, random: seededRandom(7), now: 0 });
    sim.streams.gaze.on(s => live.onGaze(s, now));
    sim.streams.eyesMoved.on(e => live.onEyesMoved(e, now));
    run(live, () => {
      const pos = live.snapshot(now).pos;
      sim.setPointer(live.berries.length ? farAway(scene.world, pos, ...live.berries) : berryPatch(scene.world, pos), now);
      sim.tick(now);
    });

    const recording: Recording = {
      format: 'bullseye-gallery-recording-v1', source: 'simulator', viewport: { width: WIDTH, height: HEIGHT },
      accuracyPx: sim.medianErrorPx, worstPx: sim.worstErrorPx, pxPerMm: 5, events,
    };
    const replay = new ReplayCore(recording);
    const again = new ShyBrain(scene.world, { accuracyPx: sim.medianErrorPx, random: seededRandom(7), now: 0 });
    replay.streams.gaze.on(s => again.onGaze(s, now));
    replay.streams.eyesMoved.on(e => again.onEyesMoved(e, now));
    now = 0;
    replay.tick(0);
    run(again, () => replay.tick(now));
    expect(again.eaten).toBe(live.eaten);
    expect(again.catches).toBe(live.catches);
    expect(live.eaten).toBeGreaterThan(0);
  });
});
