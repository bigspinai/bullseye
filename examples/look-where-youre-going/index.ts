// Look Where You're Going: a skate game steered by live gaze. The skater goes where the
// player looks, so staring at a cone steers into it.
//
// game.js is the game and knows nothing about eye tracking. This file is everything around it:
// the screens, a speed check, and the one line that hands gaze to the game (`steerTo`).
// Calibration is the page's, shared with the other demos. When it fails, or live tracking
// is too slow on this computer, the arrow keys steer instead.
import type { Demo, DemoContext, MountedDemo } from '../_demo-app/shared/demo';
import { h } from '../_demo-app/shared/dom';
import { createGame, drawReplay, KEYS_HINT } from './game.js';

// ---------------------------------------------------------------------------
// SETTINGS: what you would usually tune.
// ---------------------------------------------------------------------------
const SETTINGS = {
  // How fast the skater catches up with where you look. Higher feels snappier;
  // lower smooths out webcam jitter and forgives quick glances.
  follow: 6,

  // Draw the live gaze point on the street.
  showGaze: true,

  // Below these, live play feels laggy and the game offers keyboard play first.
  speed: { seconds: 3, minGazeHz: 8, maxDelayMs: 200 },
};

// The only thing this demo stores: the best score, in this browser.
const BEST_KEY = 'bullseye-gallery-skate-best';
/** Kept clear above the game's mode label, for the page's back button. */
const BACK_BUTTON_PX = 44;

const STYLE = `
.sk-stage { --sk-bg: #0A1F12; --sk-green: #5CAD70; --sk-purple: #874FFF; --sk-red: #DA3724; --sk-text: #F5F5F0; --sk-line: #2A4A30;
  --sk-font: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
.sk-stage[data-phase="play"], .sk-stage[data-phase="gameover"] { background: var(--sk-bg); color: var(--sk-text); }
.sk-track { position: absolute; inset: 0; width: 100%; height: 100%; display: none; image-rendering: pixelated; }
.sk-stage[data-phase="play"] .sk-track, .sk-stage[data-phase="gameover"] .sk-track { display: block; }
.sk-cards { position: absolute; inset: 0; overflow: auto; padding: 0 1rem; }
.sk-stage[data-phase="play"] .sk-cards, .sk-stage[data-phase="gameover"] .sk-cards { display: none; }
.sk-cards h1 { font-family: var(--sk-font); letter-spacing: -.02em; }
.sk-cards .row { margin-top: 1.25rem; }
.sk-numbers { font-family: var(--sk-font); font-size: .9rem; background: #f0f2ef; border-radius: 8px; padding: .75rem 1rem;
  display: grid; grid-template-columns: max-content 1fr; gap: .25rem 1.5rem; margin: 0 0 .8em; }
.sk-numbers dt { color: var(--example-muted); }
.sk-numbers dd { margin: 0; }
.sk-cards progress { width: 100%; height: .8rem; accent-color: var(--example-green); }
.sk-over { position: absolute; inset: 0; display: none; overflow: auto; padding: 2rem 1rem; background: rgb(10 31 18 / .92); font-family: var(--sk-font); }
.sk-stage[data-phase="gameover"] .sk-over { display: block; }
.sk-panel { max-width: 60rem; margin: 0 auto; display: flex; flex-wrap: wrap; gap: 1rem 3rem; align-items: center; justify-content: center; text-align: center; }
.sk-summary { flex: 1 1 18rem; max-width: 26rem; }
.sk-over h1 { color: var(--sk-red); font-size: 3rem; margin: 0; }
.sk-score { font-size: 1.25rem; margin: .5rem 0 0; }
.sk-best { color: var(--sk-purple); font-size: 1rem; margin: .25rem 0 1rem; }
.sk-over figure { margin: 1rem auto; }
.sk-over canvas { display: block; margin: 0 auto; max-width: 100%; max-height: calc(100vh - 8rem); width: auto; border: 2px solid var(--sk-line); border-radius: 8px; image-rendering: pixelated; }
.sk-over figcaption, .sk-stats { color: #9CA3AF; font-size: .8rem; margin-top: .5rem; }
.sk-over .btn { margin: .4rem; }
.sk-over .btn:not(.primary) { background: transparent; color: var(--sk-text); border-color: var(--sk-line); }
.sk-hint { position: absolute; left: 50%; top: 1rem; transform: translateX(-50%); display: none; max-width: 90vw; margin: 0; padding: .5rem 1rem;
  font: .85rem var(--sk-font); color: var(--sk-text); background: rgb(10 31 18 / .85); border: 1px solid var(--sk-line); border-radius: 8px; }
.sk-stage[data-phase="play"] .sk-hint:not(:empty) { display: block; }
.sk-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;

type Phase = 'intro' | 'speed' | 'ready' | 'play' | 'gameover';
type Mode = 'gaze' | 'keyboard';
interface Speed { gazeHz: number; delayMs: number; slow: boolean }
/** What game.js hands to `onOver` after a wipeout: the score, and the log its replay is drawn from. */
interface GameResult {
  mode: Mode;
  score: number;
  start: number;
  crashed: { t: number; x: number; type: string } | null;
  log: { gaze: { t: number; x: number }[]; path: { t: number; x: number }[]; passed: { t: number; x: number; type: string }[] };
}

function mount(stage: HTMLElement, ctx: DemoContext): MountedDemo {
  const { tracker } = ctx;
  const life = new AbortController();
  const gazeOn = () => tracker.state() === 'tracking';

  const style = h('style', {}, STYLE);
  const track = h('canvas', { class: 'sk-track', 'aria-label': 'The skate track. Look where you want the skater to go, or use the arrow keys.' });
  const cards = h('div', { class: 'sk-cards', 'aria-live': 'polite' });
  const hint = h('p', { class: 'sk-hint', role: 'status' });
  const live = h('p', { class: 'sk-hidden', 'aria-live': 'polite' });
  const over = h('section', { class: 'sk-over', 'aria-label': 'Wipeout' });
  stage.classList.add('sk-stage');
  stage.append(style, track, cards, hint, live, over);

  let phase: Phase = 'intro';
  let mode: Mode | null = null;
  let speed: Speed | null = null;
  let lastScore: number | null = null;
  let stopFollowing: (() => void) | null = null;
  const setPhase = (next: Phase) => { phase = next; stage.dataset.phase = next; };

  const game = createGame({
    canvas: track, hint, live, follow: SETTINGS.follow, showGaze: SETTINGS.showGaze, onOver: gameOver,
    signal: life.signal, top: BACK_BUTTON_PX,
  });

  // ---- screens

  function card(title: string, body: (Node | string | null)[], buttons: [label: string, action: () => void, primary?: boolean][] = []) {
    const row = h('div', { class: 'row' }, ...buttons.map(([label, action, primary]) =>
      h('button', { class: primary ? 'btn primary' : 'btn', type: 'button', onclick: action }, label)));
    cards.replaceChildren(h('div', { class: 'card narrow' }, h('h1', {}, title), ...body.filter(part => part !== null), row));
    row.querySelector('button')?.focus({ preventScroll: true });
  }

  function intro() {
    setPhase('intro');
    const stored = 'Only your best score is kept, in this browser’s storage.';
    if (gazeOn()) {
      card('Look where you’re going', [
        h('p', {}, 'Skate down the street. ', h('strong', {}, 'Look where you want to go'), ': the skater follows your eyes left, right, up and down. Weave around the cones, boxes, hydrants and rails.'),
        h('p', {}, 'The catch: staring at an obstacle steers you straight into it. Look at the gap, not the cone.'),
        h('p', {}, 'First a quick speed check. The arrow keys work too.'),
        h('p', { class: 'note' }, stored),
      ], [['Start', () => void speedCheck(), true], ['Play with the keyboard', () => play('keyboard')]]);
    } else {
      card('Look where you’re going', [
        h('p', {}, 'Skate down the street and weave around the cones, boxes, hydrants and rails.'),
        h('p', {}, h('strong', {}, 'Eye tracking is off, so the arrow keys steer.'), ' With it on, the skater follows your eyes, and staring at a cone steers you straight into it.'),
        h('p', { class: 'note' }, stored),
      ], [['Play with the keyboard', () => play('keyboard'), true], ['Steer with your eyes', () => ctx.requestGaze()]]);
    }
  }

  /** Live play needs fresh gaze. Count readings and their delay for a few seconds before the game relies on them. */
  async function speedCheck() {
    if (speed) return ready(speed);
    setPhase('speed');
    const bar = h('progress', { max: 1, value: 0 });
    card('Speed check', [h('p', {}, `Keep looking at the screen for ${SETTINGS.speed.seconds} seconds while we time live tracking on this computer.`), bar]);
    const delays: number[] = [];
    const off = tracker.onGaze(sample => { if (sample.state === 'calibrated') delays.push(sample.ageMs); });
    const began = performance.now();
    await new Promise<void>(done => {
      const tick = () => {
        const f = (performance.now() - began) / (SETTINGS.speed.seconds * 1000);
        bar.value = Math.min(1, f);
        if (f >= 1 || life.signal.aborted) done(); else setTimeout(tick, 100);
      };
      tick();
    });
    off();
    if (life.signal.aborted || phase !== 'speed') return;
    delays.sort((a, b) => a - b);
    const gazeHz = delays.length / ((performance.now() - began) / 1000);
    const delayMs = delays[Math.floor(delays.length / 2)] ?? Infinity;
    speed = { gazeHz, delayMs, slow: gazeHz < SETTINGS.speed.minGazeHz || delayMs > SETTINGS.speed.maxDelayMs };
    stage.dataset.speed = JSON.stringify(speed);
    ready(speed);
  }

  function ready(result: Speed) {
    setPhase('ready');
    const numbers = h('dl', { class: 'sk-numbers' },
      h('dt', {}, 'Gaze readings per second'), h('dd', {}, `${result.gazeHz.toFixed(1)} (need ${SETTINGS.speed.minGazeHz})`),
      h('dt', {}, 'Delay, capture to delivery'), h('dd', {}, `${Number.isFinite(result.delayMs) ? `${Math.round(result.delayMs)} ms` : 'no readings'} (limit ${SETTINGS.speed.maxDelayMs} ms)`));
    if (result.slow) {
      card('Live tracking is slow on this computer', [
        h('p', {}, 'Eye tracking runs a bit too slowly here for steering to feel fair: the game would react to where you looked a moment ago.'),
        numbers,
        tracker.kind === 'simulator' ? h('p', { class: 'note' }, 'The simulator is as slow as the tracker is on a slower laptop, on purpose.') : null,
        h('p', {}, 'The arrow keys move the skater. You can also steer with your eyes anyway.'),
      ], [['Play with the keyboard', () => play('keyboard'), true], ['Steer with my eyes anyway', () => play('gaze')]]);
    } else {
      card('Ready to skate', [
        h('p', {}, 'Live tracking is fast enough on this computer.'),
        numbers,
        h('p', {}, 'Look where you want to go. The arrow keys work too.'),
      ], [['Play', () => play('gaze'), true], ['Play with the keyboard', () => play('keyboard')]]);
    }
  }

  function play(wanted: Mode) {
    // Gaze can have gone since the button was drawn; the page then calibrates again, and until it does the keys steer.
    mode = wanted === 'gaze' && gazeOn() ? 'gaze' : 'keyboard';
    over.replaceChildren();
    setPhase('play');
    game.start(mode, wanted === 'gaze' && mode === 'keyboard' ? `Eye tracking is off. ${KEYS_HINT}.` : undefined);
    if (mode !== 'gaze') return;
    // The handoff: every calibrated gaze point becomes the skater's target.
    stopFollowing = tracker.onGaze(sample => { if (sample.state === 'calibrated') game.steerTo(sample.x, sample.y, sample.t); });
  }

  function gameOver(result: GameResult) {
    stopFollowing?.();
    stopFollowing = null;
    const { score } = result;
    lastScore = score;
    let best = score;
    try {
      best = Math.max(score, Number(localStorage.getItem(BEST_KEY)) || 0);
      localStorage.setItem(BEST_KEY, String(best));
    } catch { /* storage blocked: best score for this visit only */ }
    setPhase('gameover');
    const replay = h('canvas', { width: 360, height: 480, role: 'img', 'aria-label': 'Replay of where you looked and where you rode' });
    const again = h('button', { class: 'btn primary', type: 'button', onclick: () => play(result.mode) }, 'Play again');
    over.replaceChildren(h('div', { class: 'sk-panel' },
      h('div', { class: 'sk-summary' },
        h('h1', {}, 'WIPEOUT!'),
        h('p', { class: 'sk-score' }, `SCORE: ${score}`),
        h('p', { class: 'sk-best' }, `BEST: ${best}${score === best && score > 0 ? ' · new best!' : ''}`),
        h('p', { class: 'sk-stats' }, result.mode === 'gaze' ? `${result.log.gaze.length} gaze readings` : 'Keyboard play: no gaze was recorded.'),
        again,
        h('button', { class: 'btn', type: 'button', onclick: intro }, 'Back to start')),
      h('figure', {}, replay,
        h('figcaption', {}, 'Replay, bottom to top. Green dots: where you looked.', h('br'), 'Purple line: where you rode.'))));
    drawReplay(replay, result);
    again.focus({ preventScroll: true });
  }

  intro();

  // For driving the demo while developing. Only with ?debug=1.
  if (ctx.debug) {
    (window as unknown as Record<string, unknown>).__skate = {
      state: () => ({ phase, mode, gaze: gazeOn(), running: game.running, x: Number(track.dataset.x ?? NaN), score: lastScore, speed }),
    };
  }

  return {
    unmount() {
      life.abort();
      stopFollowing?.();
      game.stop();
      for (const el of [style, track, cards, hint, live, over]) el.remove();
      stage.classList.remove('sk-stage');
      delete stage.dataset.phase;
      delete stage.dataset.speed;
      delete (window as unknown as Record<string, unknown>).__skate;
    },
    debugLine: () => `skate     ${phase}${mode ? ` · ${mode}` : ''}${speed ? ` · ${speed.gazeHz.toFixed(1)} gaze/s, ${Number.isFinite(speed.delayMs) ? Math.round(speed.delayMs) : '–'} ms late` : ''}${lastScore !== null ? ` · last score ${lastScore}` : ''}`,
  };
}

export const skate: Demo = {
  id: 'skate',
  title: 'Look Where You’re Going',
  blurb: 'A skate game you steer with your eyes. Look at the gap, not the cone.',
  // The arrow keys steer too, so gaze is not required; but the game is made for it, so setup calibrates first.
  needGaze: false,
  gazeFirst: { fallback: 'Play with the keyboard' },
  mount,
};
