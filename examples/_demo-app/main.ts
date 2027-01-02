// The demos' page. One page, one tracker session; demos mount and unmount inside it, so a
// visitor calibrates once and can then try every demo. A host that lists the demos on a page
// of its own (bullseye-home) replaces this page's list: each demo is then opened from there.
import { runSetup } from './shared/calibration/flow';
import { mountDebugOverlay } from './shared/debug-overlay';
import { mountGazeView } from './shared/gaze-view';
import type { Demo, MountedDemo } from './shared/demo';
import { h, urlFlag } from './shared/dom';
import { homeLink } from './shared/paths';
import { mountPrivacyBadge } from './shared/privacy-badge';
import { Session } from './shared/session';

const app = document.getElementById('app')!;
const session = new Session();
const debug = urlFlag('debug') !== null && urlFlag('debug') !== '0';
const showGaze = urlFlag('gaze') !== null && urlFlag('gaze') !== '0';
const home = homeLink();

// Each demo loads only when it is opened, so the page stays small and one demo's code never runs in another.
interface Entry { id: string; title: string; blurb: string; needs: string; load(): Promise<Demo> }
const demos: Entry[] = [
  { id: 'skate', title: 'Look Where You’re Going', blurb: 'A skate game you steer with your eyes. Look at the gap, not the cone.',
    needs: 'Eyes, or the arrow keys', load: () => import('../look-where-youre-going').then(m => m.skate) },
  { id: 'shy-thing', title: 'The Shy Thing', blurb: 'A small creature that hides when you look at it. Make friends from the corner of your eye.',
    needs: 'Eyes', load: () => import('../shy-thing').then(m => m.shyThing) },
  { id: 'directors-cut', title: 'Director’s Cut', blurb: 'A short film that you direct while it plays. Each time you blink, the camera cuts to whatever you were looking at.',
    needs: 'Eyes and blinks', load: () => import('../directors-cut').then(m => m.directorsCut) },
  { id: 'two-ways-in', title: 'Two Ways In', blurb: 'A 45-second horror game. Whatever you watch can’t come closer. Whatever you don’t, does.',
    needs: 'Eyes and blinks', load: () => import('../two-ways-in').then(m => m.twoWaysIn) },
];

let mounted: MountedDemo | null = null;
let routeToken = 0;

mountPrivacyBadge(session);
// In the same corner on every screen of a demo, from its setup card to its end screen.
// Leaving for the host's page ends the session, and the camera goes off as this page is hidden.
const back = h('a', { class: 'btn small stage-back', href: home ?? '#/' }, '← Back to demos');
document.body.append(back);
if (debug) mountDebugOverlay(session, () => mounted?.debugLine?.() ?? '');
if (showGaze) mountGazeView(session);

function unmountDemo() {
  mounted?.unmount();
  mounted = null;
}

function demoList() {
  const status = h('div', { class: 'status note' });
  const renderStatus = () => {
    const tracker = session.tracker;
    if (!tracker || !session.running) {
      status.textContent = 'Nothing is running. The first demo you open asks for your camera. The calibration you do there carries over to the others.';
    } else if (tracker.state() === 'tracking') {
      status.textContent = `${tracker.label}. Calibrated: about ${Math.round(tracker.accuracyPx() ?? 0)} px off on the check dots. Every demo here now starts without asking again.`;
    } else {
      status.textContent = `${tracker.label}. Not calibrated yet.`;
    }
  };
  const off = session.changed.on(renderStatus);
  renderStatus();

  const query = location.search;
  app.replaceChildren(h('main', { class: 'page' },
    h('h1', {}, 'BullsEye demos'),
    h('p', { class: 'lede' }, 'Things a webcam eye tracker makes possible. Calibrate once and try them all. Everything runs in this browser: the video is never recorded or sent anywhere.'),
    status,
    h('div', { class: 'grid' },
      ...demos.map(demo => h('a', { class: 'demo-card', href: `${query}#/${demo.id}` },
        h('span', { class: 'tag' }, demo.needs), h('h2', {}, demo.title), h('p', {}, demo.blurb))),
    ),
    h('p', { class: 'note', style: 'margin-top:2rem' },
      'For developers: add ', h('code', {}, '?sim=1'), ' to try everything with the mouse and no camera, ',
      h('code', {}, '?gaze=1'), ' to see, in any demo, where the tracker reads your eyes, and ', h('code', {}, '?debug=1'), ' for an overlay with numbers. The code is in the ',
      h('a', { href: 'https://github.com/bigspinai/bullseye/tree/main/examples' }, 'examples folder of the BullsEye repository'), '.'),
  ));
  return off;
}

async function playDemo(demo: Demo, token: number, withGaze = false) {
  // A gaze-first demo is set up like one that needs gaze, with a way on when calibration fails.
  const needGaze = demo.needGaze || withGaze || !!demo.gazeFirst;
  const fallback = demo.needGaze ? undefined : demo.gazeFirst?.fallback;
  const ok = await runSetup(app, session, { needGaze, title: demo.title, ...(fallback && { fallback }) });
  if (token !== routeToken) return;
  const tracker = session.tracker;
  if (!ok || !tracker) {
    location.hash = '#/';
    return;
  }
  const stage = h('div', { class: 'stage' });
  app.replaceChildren(stage);
  const requestGaze = () => {
    if (token !== routeToken || tracker.state() === 'tracking') return;
    off();
    unmountDemo();
    void playDemo(demo, token, true);
  };
  const setUpAgain = () => {
    if (token !== routeToken) return;
    off();
    unmountDemo();
    session.clear();
    void playDemo(demo, token, withGaze);
  };
  // False when the visitor took a gaze-first demo's fallback: there is then no fit to lose.
  const hadGaze = tracker.state() === 'tracking';
  mounted = demo.mount(stage, { tracker, session, debug, showGaze, requestGaze, setUpAgain });

  // The camera can go away (tab hidden, Stop pressed) and a fit can be lost (window resized).
  const off = tracker.onState(state => {
    if (token !== routeToken) return off();
    const lostFit = needGaze && hadGaze && state === 'ready';
    if (state !== 'ended' && !lostFit) return;
    off();
    unmountDemo();
    if (lostFit) return void playDemo(demo, token, withGaze);
    const reason = tracker.endedBecause() ?? 'The camera is off. Nothing was saved or sent.';
    app.replaceChildren(h('div', { class: 'card narrow' },
      h('h1', {}, demo.title),
      h('p', {}, reason),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => { session.clear(); void playDemo(demo, token, withGaze); } }, 'Start again'))));
  });
}

let leaveList: (() => void) | null = null;

function route() {
  const token = ++routeToken;
  unmountDemo();
  leaveList?.();
  leaveList = null;
  const id = location.hash.replace(/^#\/?/, '');
  const entry = demos.find(d => d.id === id);
  // The host's page is the list. Replaced, so the browser's Back button does not land here again.
  if (!entry && home) return location.replace(home);
  back.hidden = !entry;
  if (entry) {
    app.replaceChildren(h('div', { class: 'card narrow' }, h('h1', {}, entry.title), h('p', { class: 'note' }, 'Loading')));
    void entry.load().then(demo => { if (token === routeToken) void playDemo(demo, token); });
  } else leaveList = demoList();
}

window.addEventListener('hashchange', route);
route();
