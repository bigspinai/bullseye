import type { Demo, DemoContext, MountedDemo } from '../_demo-app/shared/demo';
import { urlFlag } from '../_demo-app/shared/dom';
import { ShyBrain, TRUST_MAX } from './brain';
import { buildScene } from './scene';
import { createView } from './view';

// The only thing any demo stores: how much the creature trusts you, in this browser.
const STORE_KEY = 'shy-thing.trust';
let trustThisVisit: number | null = null;

function loadTrust(): number {
  if (trustThisVisit !== null) return trustThisVisit;
  let stored = 0;
  try {
    stored = Number(JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}').trust) || 0;
  } catch { /* nothing stored, or storage is off */ }
  // It remembers you, but only 70% as well as when you left.
  trustThisVisit = Math.min(TRUST_MAX, Math.max(0, stored * 0.7));
  return trustThisVisit;
}

function saveTrust(trust: number): void {
  trustThisVisit = trust;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ trust: Math.round(trust * 10) / 10 }));
  } catch { /* storage is off: it simply will not remember */ }
}

function mount(stage: HTMLElement, ctx: DemoContext): MountedDemo {
  const { tracker } = ctx;
  // Radii and layout come from the measured accuracy. No check yet means no gaze yet either.
  const accuracy = tracker.accuracyPx() ?? 80;
  let scene = buildScene(innerWidth, innerHeight, accuracy);
  const override = ctx.debug ? urlFlag('trust') : null;
  const brain = new ShyBrain(scene.world, {
    accuracyPx: accuracy,
    trust: override !== null ? Number(override) : loadTrust(),
    remembered: override === null && loadTrust() >= 1,
    now: performance.now(),
  });

  const view = createView(stage, scene, tracker.kind === 'simulator', () => {
    try {
      localStorage.removeItem(STORE_KEY);
    } catch { /* nothing to remove */ }
    trustThisVisit = 0;
    brain.trust = 0;
    savedTrust = 0;
  });

  const offs = [
    tracker.onGaze(sample => brain.onGaze(sample, performance.now())),
    tracker.onBlink(event => brain.onBlink(event, performance.now())),
    tracker.onEyesMoved(event => brain.onEyesMoved(event, performance.now())),
  ];

  const onResize = () => {
    scene = buildScene(innerWidth, innerHeight, accuracy);
    brain.setWorld(scene.world, performance.now());
    view.resize(scene);
  };
  window.addEventListener('resize', onResize);

  let savedTrust = brain.trust;
  let raf = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    brain.update(now);
    view.render(brain.snapshot(now), brain.effects, now);
    // A trust level forced from the URL while debugging is never written to storage.
    if (override === null && Math.abs(brain.trust - savedTrust) >= 0.5) {
      savedTrust = brain.trust;
      saveTrust(brain.trust);
    }
  };
  raf = requestAnimationFrame(frame);

  // For driving the demo from the console while developing. Only with ?debug=1.
  if (ctx.debug) (window as unknown as Record<string, unknown>).__shy = { brain, scene: () => scene };

  return {
    unmount() {
      cancelAnimationFrame(raf);
      offs.forEach(off => off());
      window.removeEventListener('resize', onResize);
      if (override === null) saveTrust(brain.trust);
      view.destroy();
      delete (window as unknown as Record<string, unknown>).__shy;
    },
    debugLine: () => `${brain.debugLine()}${scene.cramped ? '\nlayout    hiding spots are closer than 4 x accuracy' : ''}`,
  };
}

export const shyThing: Demo = {
  id: 'shy-thing',
  title: 'The Shy Thing',
  blurb: 'A small creature that hides when you look at it. Make friends from the corner of your eye.',
  needGaze: true,
  mount,
};
