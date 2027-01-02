// Two Ways In: one night in a dark bedroom. Whatever you watch can't come closer, whatever you don't does, and every
// blink brings both a step nearer. Stare until the light closes round its frame, and it falls back. The rules are in night.ts; this
// file joins them to the tracker, the picture, the sound, the display (hud.ts) and the few words on screen.
import type { Demo, DemoContext, MountedDemo } from '../_demo-app/shared/demo';
import { h, urlFlag } from '../_demo-app/shared/dom';
import { median, SteadyHead } from '../_demo-app/shared/filters';
import type { GazeSample } from '../_demo-app/shared/tracker-adapter';
import { createHud } from './hud';
import { layoutFor } from './layout';
import { Night } from './night';
import { Opening } from './opening';
import { tellOutcome } from './replay';
import { measureLoudest, measureSides, Sound } from './sound';
import { FORCED_BLINK_MS, Strain } from './strain';
import { replayStrip } from './strip';
import { STYLE } from './style';
import type { Level } from './tuning';
import { createView, type Mode, type View } from './view';

const LEVELS: { level: Level; name: string; says: string }[] = [
  { level: 'gentle', name: 'Gentle', says: 'No faces or eyes, softer sounds, and they come more slowly.' },
  { level: 'standard', name: 'Standard', says: 'The night as intended.' },
  { level: 'dread', name: 'Dread', says: 'They are faster, and harder to drive back.' },
];
/** How long each ending plays before the replay, seconds. */
const ENDING = { lost: 7.2, lostGentle: 3.4, survived: 16.5 } as const;
let lastLevel: Level = 'standard';
/** Once the opening has been seen or skipped, the title offers the night first. */
let seen = false;
/** Said over the first seconds of the night, when it follows the opening. */
const GOAL = { line: 'Keep them both out until sunrise.', from: 0.1, to: 2.4 } as const;
/** The first blink of the night after the opening: said once, for this long, seconds. */
const BLINKED = { line: 'You blinked. They both came closer.', s: 2.2, before: 14 } as const;

function mount(stage: HTMLElement, ctx: DemoContext): MountedDemo {
  const { tracker } = ctx;
  const simulator = tracker.kind === 'simulator';
  const accuracy = tracker.accuracyPx() ?? 80;
  const camera = tracker.kind === 'camera' || (tracker.kind === 'replay' && tracker.label.includes('camera'));

  const root = h('div', { class: 'twi' });
  const picture = h('div', { class: 'twi-picture' });
  const lids = h('div', { class: 'twi-lids', 'aria-hidden': 'true' }, h('i'), h('i'));
  const hud = createHud();
  const words = h('p', { class: 'twi-words', role: 'status' });
  const strainFill = h('i');
  const strainBox = h('div', { class: 'twi-strain' },
    h('span', { class: 'twi-eye', 'aria-hidden': 'true' }, strainFill),
    h('span', {}, 'No camera: your pointer is where you look'),
    h('button', { class: 'twi-blink', type: 'button', tabindex: -1 }, 'Blink (Space)'));
  strainBox.hidden = true;
  const skipOpening = h('button', { class: 'twi-skip', type: 'button' }, 'Skip to the night (Enter)');
  skipOpening.hidden = true;
  const panel = h('div', { class: 'twi-panel' });
  root.append(h('style', {}, STYLE), picture, hud.el, lids, words, skipOpening, strainBox, panel);
  stage.append(root);
  document.documentElement.classList.add('twi-on');

  let view: View | null = null;
  let viewIsGentle: boolean | null = null;
  let gone = false;
  let mode: Mode = 'title';
  let since = performance.now();
  let level: Level = lastLevel;
  let night = newNight(1);
  /** While it runs, `night` is its night. */
  let opening: Opening | null = null;
  /** The night follows the opening, so its first seconds finish the story's beginning. */
  let told_: { blinkedT: number | null } | null = null;
  /** How far off the tracker was in the opening, for the camera report. */
  let checks = night.checks;
  let audio: AudioContext | null = null;
  let sound: Sound | null = null;
  let strain = new Strain(1);
  /** The simulated eyes: shut until this moment. */
  let forcedUntil: number | null = null;
  let trackerShut = false;
  let gaze: GazeSample | null = null;
  /** The tracker has said since the last reading that it has none. */
  let gap = true;
  const steady = new SteadyHead();
  const origin: { x: number; y: number }[] = [];
  const head = { x: 0, y: 0 };
  let words_ = '';
  let starting = false;
  let chosen = 1;

  function options(seed: number) {
    return { level, seed, zones: layoutFor(innerWidth, innerHeight).zones, accuracyPx: accuracy, now: performance.now(), headNeedsOpenEyes: camera };
  }
  function newNight(seed: number): Night {
    return new Night(options(seed));
  }
  function enter(next: Mode) {
    mode = next;
    since = performance.now();
    root.dataset.mode = next;
    strainBox.hidden = !(simulator && (next === 'night' || next === 'opening'));
    skipOpening.hidden = next !== 'opening';
    if (next === 'night' || next === 'opening') hud.place(layoutFor(innerWidth, innerHeight));
    if (next !== 'opening') opening = null;
    if (next === 'night' || next === 'opening' || next === 'lost' || next === 'survived') panel.replaceChildren();
  }

  /** Gentle has its own paintings, so changing to or from it paints the scene again. */
  async function ready(): Promise<void> {
    const gentle = level === 'gentle';
    if (view && viewIsGentle === gentle) return;
    const made = await createView(picture, { level });
    if (gone) return made.destroy();
    view?.destroy();
    view = made;
    viewIsGentle = gentle;
  }

  /** The room is lit by a shader, so without WebGL there is no game to show. */
  function cannotDraw(error: unknown) {
    if (gone) return;
    console.error('Two Ways In could not start its picture', error);
    enter('title');
    panel.replaceChildren(h('div', { class: 'twi-card' },
      h('h1', {}, 'Two Ways In'),
      h('p', { role: 'alert' }, 'This game could not start. It is drawn with WebGL, which this browser or graphics card may not offer.')));
  }

  // ---- the title ----------------------------------------------------------------------------------------
  function title() {
    sound?.stop();
    sound = null;
    enter('title');
    say('');
    const radios = LEVELS.map(l => {
      const input = h('input', { type: 'radio', name: 'twi-level', value: l.level, checked: l.level === level });
      input.addEventListener('change', () => { level = lastLevel = l.level; });
      return h('label', { class: 'twi-level' }, input, h('span', {}, h('b', {}, l.name), ` ${l.says}`));
    });
    // First time, the story starts at its beginning. After that, with the night. Both are always there.
    const night_ = h('button', { class: seen ? 'twi-go' : 'twi-plain', type: 'button' }, seen ? 'Start the night' : 'Skip the opening');
    night_.addEventListener('click', () => void start(night_));
    const beginning = h('button', { class: seen ? 'twi-plain' : 'twi-go', type: 'button' }, seen ? 'From the beginning' : 'Begin');
    beginning.addEventListener('click', () => void start(beginning, undefined, true));
    panel.replaceChildren(h('div', { class: 'twi-card' },
      h('h1', {}, 'Two Ways In'),
      // The opening shows the rule by what happens, so the title only sums it up for someone who has been through it.
      h('p', { class: 'twi-rule' }, !seen ? 'It is late, and you are in your bed. There are two ways into the room.' : 'Whatever you watch can’t come closer. Stare until the light closes round its frame, and it falls back. Whatever you don’t watch comes on, and every blink brings them both a step.'),
      h('p', {}, seen ? 'If a bar runs out, it is in the room. Sunrise is 45 seconds away.' : 'Keep them out until sunrise, 45 seconds away.'),
      h('fieldset', {}, h('legend', {}, 'How frightening?'), ...radios),
      h('p', { class: 'twi-soft' }, h('b', {}, 'Content note. '),
        'A horror scene: darkness, figures that creep closer, a face at the window, and a pair of eyes in the dark if you lose. No gore, no sudden loud noises, no fast flashing. Press Esc to stop at any time.'),
      h('p', { class: 'twi-soft' }, h('b', {}, 'Headphones, if you have them. '), 'The sounds tell you which side is moving. ',
        simulator
          ? 'There is no camera here: your pointer is where you look, and your eyes shut by themselves every few seconds unless you blink first with Space.'
          : 'Blink whenever you need to: you never have to hold your eyes open.'),
      h('div', { class: 'twi-row' }, ...(seen ? [night_, beginning] : [beginning, night_]))));
  }

  async function start(button?: HTMLButtonElement, seed?: number, fromTheBeginning = false): Promise<void> {
    if (starting) return;
    starting = true;
    if (button) {
      button.disabled = true;
      button.textContent = 'Turning down the light';
    }
    // The sound has to be started by the press itself.
    audio ??= new AudioContext();
    void audio.resume();
    // Let the button's new words show before the painting and the synthesis take the page for a moment.
    await new Promise(resolve => setTimeout(resolve, 30));
    try {
      await ready();
    } catch (error) {
      return cannotDraw(error);
    } finally {
      starting = false;
    }
    if (gone) return;
    sound?.stop();
    sound = new Sound(audio, level);
    chosen = seed ?? (Number(ctx.debug ? urlFlag('seed') : 0) || (Math.random() * 2 ** 31) | 0);
    strain = new Strain(chosen);
    forcedUntil = null;
    if (!fromTheBeginning) return begin();
    opening = new Opening(options(chosen));
    night = opening.night;
    checks = night.checks;
    hud.reset();
    enter('opening');
  }
  /** The night itself, straight away: from the title, the replay, or by skipping the opening. */
  function begin() {
    seen = true;
    told_ = null;
    night = newNight(chosen);
    if (mode !== 'opening') hud.reset();
    enter('night');
  }
  /** The opening runs on into the night: everyone stays exactly where they are. */
  function goOn(from: Opening) {
    seen = true;
    told_ = { blinkedT: null };
    night = new Night({ ...options(chosen), start: from.handover });
    enter('night');
  }
  /** What is said in the first seconds of a night that follows the opening. Only what has just happened. */
  function nightLine(t: number): string {
    if (!told_) return '';
    if (t < GOAL.to) return t >= GOAL.from ? GOAL.line : '';
    const blinked = told_.blinkedT;
    return blinked !== null && t >= blinked && t < blinked + BLINKED.s ? BLINKED.line : '';
  }

  // ---- the end ------------------------------------------------------------------------------------------
  function replay() {
    enter('replay');
    say('');
    const outcome = night.outcome!;
    const told = tellOutcome(outcome, night.log);
    const again = h('button', { class: 'twi-go', type: 'button' }, 'Another night');
    again.addEventListener('click', () => void start(again));
    const change = h('button', { class: 'twi-plain', type: 'button' }, 'Change how frightening');
    change.addEventListener('click', title);
    panel.replaceChildren(h('div', { class: 'twi-card wide' },
      h('h1', {}, told.headline), h('p', { class: 'twi-rule' }, told.detail),
      replayStrip(night.log, outcome),
      h('div', { class: 'twi-row' }, again, change)));
    again.focus({ preventScroll: true });
  }

  function say(text: string) {
    if (text === words_) return;
    words_ = text;
    if (text) words.textContent = text;
    words.classList.toggle('on', text !== '');
  }

  // ---- what the tracker says -----------------------------------------------------------------------------
  const at = () => performance.now();
  /** A night takes readings only while it is being played: on the other screens they would pile up. */
  const playing = () => mode === 'night' || mode === 'opening';
  const offs = [
    tracker.onGaze(sample => {
      if (sample.state === 'calibrated') { gaze = sample; gap = false; }
      if (playing()) night.onGaze(sample, at());
    }),
    tracker.onGazeGap(e => {
      gap = true;
      if (playing()) night.onGap(e, at());
    }),
    tracker.onEyesMoved(event => { if (playing()) night.onEyesMoved(event, at()); }),
    tracker.onBlink(event => {
      // In the simulator a blink of the scene's own may already be running: the two are one closure.
      trackerShut = event.phase === 'start';
      if (event.phase === 'start') strain.blinked();
      if (forcedUntil !== null || !playing()) return;
      night.onBlink(event, at());
    }),
    tracker.onHead(pose => {
      if (playing()) night.onHead(pose, at());
      const p = steady.push(pose);
      if (origin.length < 20) origin.push({ x: p.x, y: p.y });
      const x = median(origin.map(o => o.x)), y = median(origin.map(o => o.y));
      head.x = Math.min(1, Math.max(-1, (p.x - x) / 110));
      head.y = Math.min(1, Math.max(-1, (p.y - y) / 110));
    }),
  ];
  function blinkByItself(ms: number) {
    if (trackerShut || forcedUntil !== null) return;
    const now = at();
    forcedUntil = now + ms;
    strain.blinked();
    night.onBlink({ phase: 'start', t: now }, now);
  }
  strainBox.querySelector('button')!.addEventListener('click', () => blinkByItself(150));

  skipOpening.addEventListener('click', begin);
  const skip = () => {
    const s = (at() - since) / 1000;
    if ((mode === 'lost' && s > 2) || (mode === 'survived' && s > 8)) replay();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && (playing() || mode === 'lost' || mode === 'survived')) title();
    if (event.key !== 'Enter' || !(mode === 'opening' || mode === 'lost' || mode === 'survived')) return;
    // On the skip button itself, Enter is already a press of it.
    if (mode === 'opening' && event.target === skipOpening && !event.repeat) return;
    // Otherwise the same press would go on to the button that the next screen puts the focus on.
    event.preventDefault();
    // A key still held down from the last screen skips nothing.
    if (event.repeat) return;
    if (mode === 'opening') begin();
    else skip();
  };
  // On a camera, hiding the tab ends the session. The simulator goes on, so its sound has to stop.
  const onVisibility = () => { if (audio) void (document.hidden ? audio.suspend() : audio.resume()); };
  const onResize = () => {
    view?.resize();
    hud.place(layoutFor(innerWidth, innerHeight));
    if (playing()) night.setZones(layoutFor(innerWidth, innerHeight).zones, accuracy, at());
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisibility);
  picture.addEventListener('click', skip);

  // ---- every frame ---------------------------------------------------------------------------------------
  let raf = 0;
  let last = at();
  let shutDrawn = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, now - last) / 1000);
    last = now;
    if (playing()) {
      const paused = night.snapshot().lost !== null;
      if (forcedUntil !== null && now >= forcedUntil) {
        const ms = now - forcedUntil + FORCED_BLINK_MS;
        forcedUntil = null;
        if (!trackerShut) night.onBlink({ phase: 'end', t: at(), durationMs: ms }, at());
      }
      if (simulator && !paused && !trackerShut && forcedUntil === null && strain.update(dt)) blinkByItself(FORCED_BLINK_MS);
      if (opening) opening.update(at());
      else night.update(at());
      const told = night.drain();
      for (const e of told) {
        sound?.tell(e);
        hud.tell(e);
      }
      const snap = night.snapshot();
      // One line for it, once, as it happens, and not while the goal is being said.
      if (told_ && told_.blinkedT === null && snap.t >= GOAL.to && snap.t < BLINKED.before && told.some(e => e.kind === 'advance' && e.blink)) told_.blinkedT = snap.t;
      say(snap.lost ? (simulator ? 'I can’t see your eyes. Bring the pointer back.' : 'I can’t see your eyes.') : opening ? opening.line : nightLine(snap.t));
      if (snap.outcome) enter(snap.outcome.kind === 'lost' ? 'lost' : 'survived');
      strainFill.style.transform = `scaleY(${(1 - strain.level * 0.92).toFixed(3)})`;
      strainBox.classList.toggle('dry', strain.level > 0.72);
      if (opening?.done) goOn(opening);
    }
    const s = (now - since) / 1000;
    const snap = night.snapshot();
    if (mode === 'survived') say(s > 7 && s < 10.6 ? 'The handprints are on the inside.' : s > 11.6 && s < 15.6 ? 'And you left that door open.' : '');
    if (mode === 'lost' && s > 0.05) say('');
    if ((mode === 'lost' && s > (level === 'gentle' ? ENDING.lostGentle : ENDING.lost)) || (mode === 'survived' && s > ENDING.survived)) replay();
    // Without a camera the viewer's own eyes stay open, so the scene shuts them. With one, nobody needs telling.
    const shut = simulator && (mode === 'night' || mode === 'opening') && (forcedUntil !== null || trackerShut) ? 1 : 0;
    shutDrawn += (shut - shutDrawn) * Math.min(1, dt * (shut ? 60 : 26));
    lids.style.setProperty('--shut', shutDrawn.toFixed(3));
    sound?.mood({ t: snap.t, threat: snap.threat, paused: snap.lost !== null, phase: mode === 'opening' ? 'night' : mode });
    // A way in catches the light while a reading says it is being looked at. No reading, no light.
    const lookedAt = (mode === 'opening' || mode === 'night') && gaze && !gap && at() - gaze.t < 700 && !snap.shut && !snap.lost ? snap.watching : null;
    if (mode === 'opening' || mode === 'night') hud.update({ night: snap, shows: opening ? opening.shows : { door: true, window: true, clock: true }, lookedAt, dt, sec: now / 1000 });
    view?.render({ mode, s, lookedAt, continues: told_ !== null, night: snap, gaze: gaze && { x: gaze.x, y: gaze.y, ageMs: at() - gaze.t }, head, now });
  };
  raf = requestAnimationFrame(frame);

  title();
  void ready().catch(cannotDraw);

  if (ctx.debug) {
    (window as unknown as Record<string, unknown>).__twi = {
      night: () => night, view: () => view, mode: () => mode, sound: () => sound,
      start: (l: Level, seed?: number, fromTheBeginning = false) => { level = l; return start(undefined, seed, fromTheBeginning); },
      moment: () => opening?.moment ?? null, words: () => words_, hud: () => hud.shown(),
      stage: (t: number, door: number, window: number) => night.stage(t, door, window),
      measureLoudest, measureSides,
    };
  }

  return {
    unmount() {
      gone = true;
      cancelAnimationFrame(raf);
      offs.forEach(off => off());
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      sound?.stop();
      const closing = audio;
      if (closing) setTimeout(() => void closing.close(), 500);
      view?.destroy();
      root.remove();
      document.documentElement.classList.remove('twi-on');
      delete (window as unknown as Record<string, unknown>).__twi;
    },
    debugLine() {
      const s = night.snapshot();
      const v = (x: typeof s.door) => (x.here ? `place ${x.place}${x.bold ? ' bold' : ''}` : '-');
      const check = (['door', 'window'] as const).map(side => {
        const c = checks[side];
        return c.length ? `${side} ${Math.round(median(c.map(p => p.x)))}, ${Math.round(median(c.map(p => p.y)))}` : `${side} -`;
      }).join(' · ');
      return `two-ways  ${mode} ${s.t.toFixed(1)} s ${s.beat} · watching ${s.watching ?? 'neither'}${s.shut ? ' (shut)' : ''}${s.lost ? ` · LOST ${s.lost}` : ''} · ${view?.lights().fps.toFixed(0) ?? '-'} fps` +
        `\ndoor      ${v(s.door)}\nwindow    ${v(s.window)}` +
        `\nblinks    ${night.log.blinks.length} (${night.blinksPerMinute.toFixed(0)}/min), a closed ring wins ${night.drivenBy} places · pauses ${night.log.pauses.length} (${night.log.pauses.map(p => `${p.why} ${p.t.toFixed(0)}s`).join(', ')})` +
        `\nzones     pad ${Math.round(night.pads.enter)}/${Math.round(night.pads.leave)} px · off centre when asked to look: ${check}`;
    },
  };
}

export const twoWaysIn: Demo = {
  id: 'two-ways-in',
  title: 'Two Ways In',
  blurb: 'A 45-second horror game. Whatever you watch can’t come closer. Whatever you don’t, does.',
  needGaze: true,
  mount,
};
