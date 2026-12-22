// Director's Cut: a film the viewer directs while it plays. It cuts each time they blink, to
// whatever they were looking at.
// The film is one scene covered by twenty-one cameras, all running; a cut is the next frame
// drawn from another of them.
// Gaze-first: setup calibrates, and there is one rule, said to the viewer before the film
// starts: the camera goes where you look. With ?gaze=1 a soft light rests on whatever the film
// takes them to be looking at, and the next blink cuts to exactly that, so the link can be
// seen before the cut as well as after it.
// The way through it: an opening card that says what this is; a few seconds of practice (practice.ts);
// a card that hands the film over, with the three things to do; the film; and then the film the
// viewer made, played back to them (screening.ts), with the notes on it a button away (your-cut.ts).
// Nothing is over the film while it plays: the camera follows the eyes and the cuts go unseen.
// Whoever wants more control is offered it once they have made a film, not before, when the choice
// would mean nothing to them: the director's chair (chair.ts; also ?chair=1), which shows each shot
// before it is taken. On screen neither way has a name. The rule, the cameras and the timing are the same.
// In both, two quick blinks lead back to the wide shot. From the chair so does looking up, with no
// blink (reset-dot.ts).
// Without gaze (calibration failed and the viewer chose to carry on) it still plays: blinks
// decide when it cuts, and the shots come in the film's own order.
//
// Cut timing comes from the adapter's blink events (the fast face loop); shot choice from
// its gaze readings. The picture is swapped inside the blink-start handler itself, so it is
// on the canvas before the next display frame, and every blink's timings are kept.
import type { Demo, DemoContext, MountedDemo } from '../_demo-app/shared/demo';
import { h, urlFlag } from '../_demo-app/shared/dom';
import { CHAIR_STYLE, DESK, buildChair, type Chair } from './chair';
import { FAMILY, HOME, SHOT_IDS, shotAt, summarise, type CutRecord, type Looking, type Point, type ShotId } from './cuts';
import { Director } from './director';
import { theLastOne } from './film';
import { HELD_AT, PRACTICE_STYLE, Practice, buildPractice, type PracticeView } from './practice';
import { RESET_DOT_Y, RESET_STRIP, RESET_STYLE, buildResetDot, type ResetDot } from './reset-dot';
import { SCREENING_BAR, SCREENING_STYLE, buildScreening, type Screening } from './screening';
import { createStage } from './stage';
import { STORY_BEATS } from './story';
import { buildYourCut, type Timeline } from './your-cut';

interface Rect { x: number; y: number; w: number; h: number }

const STYLE = `
.bc-canvas { position: absolute; display: block; }
.bc-light { position: absolute; pointer-events: none; opacity: 0; overflow: hidden; }
.bc-light i { position: absolute; inset: 0; mix-blend-mode: screen; }
.bc-nogl { position: absolute; inset: 0; display: grid; place-items: center; color: #d9cdb6; padding: 2rem; text-align: center; }
.bc-layer { position: absolute; inset: 0; display: flex; color: #fbf6ea; }
.bc-intro { background: rgba(20,19,17,.45); padding: 1.5rem; }
/* A solid card, so that no words sit on the picture, and three sizes: the title, what to do, small notes. */
.bc-panel { margin: auto; width: 100%; max-width: 35rem; max-height: 100%; overflow: auto; box-sizing: border-box; padding: 2rem 2.4rem; text-align: center;
  background: rgba(26,24,21,.96); border: 1px solid rgba(251,246,234,.08); border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,.45); animation: bc-rise .35s ease-out; }
@keyframes bc-rise { from { opacity: 0; transform: translateY(10px); } }
@media (prefers-reduced-motion: reduce) { .bc-panel { animation: none; } }
.bc-panel h1 { font-size: clamp(2rem, 4.5vw, 3rem); margin: .15em 0 .25em; letter-spacing: .01em; font-weight: 650; line-height: 1.1; }
.bc-panel p { margin: .6rem 0; }
.bc-panel .bc-lead { font-size: 1.15rem; line-height: 1.45; text-wrap: balance; }
.bc-steps { list-style: none; padding: 1.3rem 0 0; margin: 1.3rem 0 1.2rem; display: grid; gap: .8rem; counter-reset: bc-step; text-align: left; border-top: 1px solid rgba(251,246,234,.12); }
.bc-steps li { counter-increment: bc-step; display: grid; grid-template-columns: 1.75rem 1fr; gap: .8rem; font-size: 1.1rem; line-height: 1.55; }
.bc-steps li::before { content: counter(bc-step); width: 1.75rem; height: 1.75rem; border-radius: 50%; display: grid; place-items: center;
  background: #fbf6ea; color: #141311; font-size: .85rem; font-weight: 650; }
.bc-panel .row { justify-content: center; margin-top: 1.5rem; }
.bc-panel .bc-small { margin-top: .9rem; }
@media (max-width: 560px) { .bc-intro { padding: 3.75rem .75rem .75rem; } .bc-panel { padding: 1.4rem 1.3rem; } }
.bc-eyebrow { text-transform: uppercase; letter-spacing: .14em; font-size: .78rem; color: #d9cdb6; margin: 0; }
.bc-intro .row { justify-content: center; margin-top: 1.4rem; }
.bc-small { font-size: .82rem; color: #b9ae9a; }
.bc-caption { position: absolute; left: 14px; bottom: 12px; font-size: .78rem; color: rgba(251,246,234,.5); transition: opacity 1.2s; pointer-events: none; }
.bc-skip { position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%); font: inherit; font-size: .78rem; color: rgba(251,246,234,.45);
  background: none; border: 1px solid rgba(251,246,234,.2); border-radius: 8px; padding: .25em .8em; cursor: pointer; }
.bc-skip:hover, .bc-skip:focus-visible { color: #fbf6ea; border-color: rgba(251,246,234,.6); }
.bc-end { position: absolute; inset: 0; overflow: auto; background: #141311; color: #fbf6ea; }
.bc-end-inner { max-width: 68rem; margin: 0 auto; padding: 3.6rem 1.6rem 5rem; }
.bc-end h1 { font-size: clamp(2rem, 4.6vw, 3.4rem); margin: .15em 0 .3em; font-weight: 650; }
.bc-lede { font-size: 1.12rem; max-width: 46rem; margin: .3rem 0; }
.bc-second { color: #d9cdb6; }
.bc-strip { position: relative; margin-top: 1.6rem; }
.bc-strip-canvas { width: 100%; display: block; border-radius: 4px; }
.bc-playhead { position: absolute; top: 0; bottom: 18px; z-index: 1; width: 2px; margin-left: -1px; background: #ff6b5e; box-shadow: 0 0 0 1px rgba(20,19,17,.5); }
.bc-legend { display: flex; flex-wrap: wrap; gap: .3rem 1.2rem; font-size: .82rem; color: #d9cdb6; margin-top: .5rem; }
.bc-legend i { display: inline-block; width: 12px; height: 12px; border-radius: 3px; margin-right: .45em; vertical-align: -1px; }
.bc-legend i.bc-tick { width: 2px; border-radius: 0; background: #fbf6ea; margin: 0 .7em 0 5px; }
.bc-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr)); gap: .8rem; margin: 1.5rem 0 .8rem; }
.bc-tile { background: #23211d; border-radius: 12px; padding: .8rem 1rem; display: flex; flex-direction: column; }
.bc-tile strong { font-size: 2rem; font-weight: 650; line-height: 1.15; }
.bc-tile span { font-size: .82rem; color: #b9ae9a; }
.bc-why { margin-top: 1rem; font-size: .92rem; }
.bc-why summary { cursor: pointer; color: #d9cdb6; }
.bc-why ol { list-style: none; padding: 0; margin: .6rem 0 0; display: grid; gap: .35rem; max-height: 10.5rem; overflow: auto; }
.bc-why b { display: inline-block; min-width: 2.6em; font-weight: 600; font-variant-numeric: tabular-nums; border-left: 4px solid; padding-left: .5em; margin-right: .3em; }
.bc-actions { margin-top: 1.6rem; }
.bc-timings { margin-top: 1.4rem; font-size: .85rem; color: #b9ae9a; }
.bc-timings summary { cursor: pointer; }
.bc-timings pre { font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; color: #d9cdb6; background: #1d1b18; border-radius: 8px; padding: .8rem 1rem; overflow: auto; max-height: 16rem; }
.bc-standin { margin-top: 1.6rem; }
${PRACTICE_STYLE}${RESET_STYLE}${CHAIR_STYLE}${SCREENING_STYLE}`;

type Phase = 'intro' | 'practice' | 'briefing' | 'playing' | 'screening' | 'end';

/** From the director's chair, with the controls showing. Kept while the page is open so leaving and coming back does not lose it. */
let inTheChair = urlFlag('chair') !== null && urlFlag('chair') !== '0';
/** The practice is behind them, done or skipped. Kept the same way, so nobody is asked twice. */
let practised = false;
let practisedFully = false;

function mount(stage: HTMLElement, ctx: DemoContext): MountedDemo {
  const { tracker } = ctx;
  const film = theLastOne;
  let rect: Rect = { x: 0, y: 0, w: film.aspect, h: 1 };
  let reset: ResetDot | null = null;
  let chair: Chair | null = null;
  let screening: Screening | null = null;
  let practice: { run: Practice; view: PracticeView } | null = null;
  /** The reset dot: at the top of the page, in the middle, in the dark strip above the film. */
  const resetAt = (): Point => ({ x: rect.x + rect.w / 2, y: RESET_DOT_Y });
  const director = new Director(film, () => ({ rect, accuracyPx: tracker.accuracyPx(), resetAt: reset ? resetAt() : null, desk: chair !== null }));
  const editor = director.editor;
  const simulator = tracker.kind === 'simulator';
  const gazeOn = () => tracker.state() === 'tracking';

  const style = h('style', {}, STYLE);
  stage.style.background = '#141311';
  const set = createStage();
  if (!set) {
    const note = h('p', { class: 'bc-nogl' }, 'This film is drawn with WebGL, which this browser or graphics card does not offer.');
    stage.append(style, note);
    return { unmount: () => { note.remove(); style.remove(); stage.style.background = ''; } };
  }
  const canvas = set.canvas;
  canvas.className = 'bc-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `The film “${film.title}”: two friends at tea, one biscuit left on the plate, and neither willing to take it or to let the other have it.`);
  // The light: everything but what the viewer is looking at dims a little. Only with eye tracking,
  // and only when the visitor asked to see what the tracker reads (?gaze=1): the film is better without it.
  const warm = h('i', {});
  const light = h('div', { class: 'bc-light', 'aria-hidden': 'true' }, warm);
  const layer = h('div', {});
  stage.append(style, canvas, light, layer);

  let phase: Phase = 'intro';
  let playedS = film.duration;
  let frozen: { t: number; shot: ShotId } | null = null;
  let lastSwapMs: number | null = null;
  let gazeDuringFilm = false;
  let endTimeline: Timeline | null = null;

  /** Where the film sits in the stage: as large as fits beside what else is on screen, in the film's own shape, with black above and below. */
  function layout() {
    const width = stage.clientWidth || innerWidth;
    const below = phase === 'screening' ? SCREENING_BAR : chair ? DESK : 0;
    const above = reset ? RESET_STRIP : 0;
    const height = (stage.clientHeight || innerHeight) - below;
    const w = Math.round(Math.max(120, Math.min(width, (height - above) * film.aspect)));
    const h = Math.round(w / film.aspect);
    rect = { w, h, x: Math.round((width - w) / 2), y: Math.max(above, Math.round((height - h) / 2)) };
    canvas.style.left = `${rect.x}px`;
    canvas.style.top = `${rect.y}px`;
    canvas.style.width = `${rect.w}px`;
    canvas.style.height = `${rect.h}px`;
    Object.assign(light.style, { left: canvas.style.left, top: canvas.style.top, width: canvas.style.width, height: `${rect.h}px` });
    // Drawn at no more than about three million pixels, so the trackers keep their share of the machine.
    const dpr = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(3.2e6 / (rect.w * rect.h)));
    set!.resize(rect.w, rect.h, dpr);
    reset?.place(rect);
    chair?.layout(rect);
    screening?.layout(rect);
  }

  const paint = (t: number, shot: ShotId) => set.render(t, shot);

  // ---- the light on what the viewer is looking at
  const glow = { x: 0, y: 0, r: 0, strength: 0, target: null as Looking | null, inFrame: true, shot: null as ShotId | null, at: 0 };
  function lightOff() {
    glow.strength = 0;
    glow.target = null;
    light.style.opacity = '0';
  }
  function updateLight(now: number, who = director) {
    const dt = Math.min(0.1, Math.max(0, (now - glow.at) / 1000));
    glow.at = now;
    // A cut: the light was on something in the old shot. It goes out, and comes back with the first reading of the new one.
    const shot = who.editor.shot;
    if (glow.shot !== shot) { glow.shot = shot; glow.strength = 0; }
    // In the practice it rests on Pell and on nothing else, when a blink will cut to them.
    const on = !gazeOn() ? null : practice ? practice.run.glow(now) : ctx.showGaze || chair ? who.attention(now) : null;
    glow.target = on?.target ?? null;
    if (on) {
      glow.inFrame = on.inFrame;
      const r = Math.max(rect.h * 0.11, on.r * 1.25);
      if (glow.strength < 0.03) { glow.x = on.x; glow.y = on.y; glow.r = r; }
      const k = 1 - Math.exp(-dt / 0.11);
      glow.x += (on.x - glow.x) * k;
      glow.y += (on.y - glow.y) * k;
      glow.r += (r - glow.r) * k;
    }
    glow.strength += ((on ? 1 : 0) - glow.strength) * (1 - Math.exp(-dt / (on ? 0.16 : 0.3)));
    if (glow.strength < 0.004) { light.style.opacity = '0'; return; }
    const x = glow.x.toFixed(1);
    const y = glow.y.toFixed(1);
// Everything else falls back a little, and a warm pool rests on the subject, as if the lamp had leaned over.
    light.style.background = `radial-gradient(circle at ${x}px ${y}px, rgba(12,9,6,0) ${glow.r.toFixed(0)}px, rgba(12,9,6,${chair ? 0.24 : 0.42}) ${(glow.r + rect.w * 0.16).toFixed(0)}px, rgba(12,9,6,${chair ? 0.36 : 0.62}) ${(glow.r + rect.w * 0.6).toFixed(0)}px)`;
    warm.style.background = `radial-gradient(circle at ${x}px ${y}px, rgba(255,214,150,.2) 0, rgba(255,214,150,.13) ${(glow.r * 0.8).toFixed(0)}px, rgba(255,214,150,0) ${(glow.r * 1.7).toFixed(0)}px)`;
    light.style.opacity = glow.strength.toFixed(3);
  }

  const filmTime = (ms: number) => director.filmTime(ms);

  // ---- screens

  /** What every card is: the film's held frame behind, and one solid panel. */
  function showPanel(next: 'intro' | 'briefing', ...content: (Node | string | null)[]) {
    phase = next;
    lightOff();
    screening = null;
    endTimeline = null;
    layout();
    layer.className = 'bc-layer bc-intro';
    layer.replaceChildren(h('div', { class: 'bc-panel' }, ...content));
  }
  const turnOnGaze = () => (gazeOn() ? null : h('button', { class: 'btn', type: 'button', onclick: () => ctx.requestGaze() }, 'Turn on eye tracking'));

  /** What this is, for somebody who has never seen it. How it is done is for the practice. */
  function showIntro() {
    // The controls explain themselves as they go, so nobody who asked for them by address is made to practise.
    const straightOn = practised || inTheChair;
    const next = h('button', { class: 'btn primary', type: 'button', onclick: () => (straightOn ? showBriefing() : startPractice()) }, straightOn ? 'Continue' : 'Start with a quick practice');
    showPanel('intro',
      h('p', { class: 'bc-eyebrow' }, `A ${Math.round(film.duration)}-second film · no sound`),
      h('h1', {}, 'Director’s Cut'),
      h('p', { class: 'bc-lead' }, gazeOn()
        ? 'You direct this film with your eyes. Where you look decides what the camera shows next, and a blink makes the cut.'
        : 'You direct this film by blinking. Each blink cuts to the next camera. Turn on eye tracking and you also choose what it shows.'),
      h('p', { class: 'bc-second' }, `“${film.title}” is one small scene. ${film.synopsis} Everyone who directs it makes a different film.`),
      h('div', { class: 'row' }, next, turnOnGaze()),
      simulator ? h('p', { class: 'bc-small' }, 'Simulator: press B to blink and hold Space to shut your eyes. Your mouse stands in for your eyes.') : null,
      film.standIn ? h('p', { class: 'bc-small' }, `Made in code and filmed live from ${SHOT_IDS.length} cameras.`) : null,
    );
    next.focus({ preventScroll: true });
  }

  /** The film is handed over: what they are about to make, the three things to do, and what they get at the end. */
  function showBriefing() {
    const seconds = Math.round(film.duration);
    const steps = inTheChair
      ? gazeOn()
        ? ['Look at something. Brackets lock on, and the shot you would get shows under the film.', 'Blink to take that shot.', 'For the wide shot, blink twice quickly, or look up above the film.']
        : ['The next shot shows under the film.', 'Blink to take it.', 'Blink twice, quickly, to go back to the wide shot.']
      : gazeOn()
        ? ['Look at whatever you want to see.', 'Blink, and the camera cuts to it.', 'Blink twice, quickly, to go back to the wide shot.']
        : ['Blink, and the film cuts to a new camera angle.', 'Blink twice, quickly, to go back to the wide shot.'];
    const play = h('button', { class: 'btn primary', type: 'button', onclick: () => startFilm() }, 'Start the film');
    showPanel('briefing',
      h('p', { class: 'bc-eyebrow' }, inTheChair ? 'With the controls showing' : 'Your turn'),
      h('h1', {}, 'Now direct the film'),
      h('p', { class: 'bc-lead' }, inTheChair
        ? `The same ${seconds} seconds, but now you see each shot before you take it.`
        : gazeOn()
          ? `For the next ${seconds} seconds, your attention and your blinks choose every camera angle.`
          : `For the next ${seconds} seconds, your blinks choose when the camera cuts.`),
      h('ol', { class: 'bc-steps' }, ...steps.map(step => h('li', {}, step))),
      h('p', { class: 'bc-lead' }, 'When it ends, you’ll watch your own director’s cut.'),
      h('div', { class: 'row' },
        play,
        inTheChair ? h('button', { class: 'btn', type: 'button', onclick: () => direct(false) }, 'Hide the controls')
          : h('button', { class: 'btn', type: 'button', onclick: () => startPractice() }, practisedFully ? 'Repeat the practice' : 'Do the practice first')),
      !gazeOn() ? null : h('p', { class: 'bc-small' }, ctx.showGaze && !inTheChair
        ? 'Gaze view is on: a soft light shows what the film thinks you’re looking at. Blink to cut to it.'
        : 'Tip: hold your gaze for a moment before you blink. The tracker runs about half a second behind your eyes.'),
    );
    play.focus({ preventScroll: true });
  }

  /** Another go, with the controls showing or without. */
  function direct(withControls: boolean) {
    inTheChair = withControls;
    showBriefing();
  }

  /** Out of the practice, done or skipped: on to the film's own card. */
  function endPractice() {
    if (!practice) return;
    practisedFully ||= practice.run.step === 'done';
    practised = true;
    practice = null;
    showBriefing();
  }

  function startPractice() {
    phase = 'practice';
    screening = null;
    endTimeline = null;
    const run = new Practice(film, () => ({ rect, accuracyPx: tracker.accuracyPx() }), gazeOn());
    practice = { run, view: buildPractice(run.gaze, endPractice, () => ctx.setUpAgain()) };
    layer.className = '';
    layer.replaceChildren(practice.view.el);
    layout();
    run.begin(performance.now());
  }

  function startFilm() {
    phase = 'playing';
    screening = null;
    endTimeline = null;
    // The dot needs eyes to find it: with blinks alone there is nothing to aim.
    // And only in the chair: with nothing over the film, two quick blinks do the same.
    reset = gazeOn() && inTheChair ? buildResetDot() : null;
    chair = inTheChair ? buildChair(film, set!.peek, gazeOn(), finish) : null;
    if (chair) {
      layer.className = '';
      layer.replaceChildren(chair.aim, chair.desk, ...(reset ? [reset.el] : []));
    }
    layout();
    director.begin(performance.now());
    lastSwapMs = null;
    gazeDuringFilm = gazeOn();
    if (chair) return;
    const caption = h('div', { class: 'bc-caption' }, `“${film.title}”`);
    const skip = h('button', { class: 'bc-skip', type: 'button', onclick: () => finish() }, 'End the film here');
    layer.className = '';
    layer.replaceChildren(caption, skip, ...(reset ? [reset.el] : []));
    setTimeout(() => (caption.style.opacity = '0.35'), 6000);
  }

  function finish() {
    if (phase !== 'playing') return;
    playedS = Math.min(film.duration, Math.max(1, filmTime(performance.now())));
    wrap();
  }

  /** The film is over: straight to the screening of what they made, if they made anything. */
  function wrap() {
    reset = null;
    chair = null;
    if (editor.cuts.length > 0) startScreening();
    else showEnd();
  }

  function startScreening() {
    phase = 'screening';
    lightOff();
    endTimeline = null;
    screening = buildScreening({
      film, still: set!.still, cuts: editor.cuts.map(cut => ({ ...cut })), blinks: editor.blinks, duration: playedS,
      controls: inTheChair, gaze: gazeDuringFilm,
      onAgain: () => direct(inTheChair),
      onOtherWay: () => direct(!inTheChair),
      onNotes: () => showEnd(),
    });
    layer.className = '';
    layer.replaceChildren(screening.el);
    layout();
    screening.timeline.render();
  }

  function showEnd() {
    phase = 'end';
    lightOff();
    screening = null;
    layout();
    const view = buildYourCut({
      film, still: set!.still, cuts: editor.cuts, blinks: editor.blinks, duration: playedS, gaze: gazeDuringFilm, simulator, source: tracker.label,
      controls: inTheChair,
      onReplay: startScreening,
      onAgain: () => direct(inTheChair),
      onOtherWay: () => direct(!inTheChair),
      onAddGaze: gazeOn() ? null : () => ctx.requestGaze(),
    });
    layer.className = '';
    layer.replaceChildren(view.el);
    endTimeline = view.timeline;
    view.timeline.render();
  }

  // ---- the frame loop

  let raf = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (frozen) return paint(frozen.t, frozen.shot);
    if (phase === 'intro' || phase === 'briefing') return paint(HELD_AT, HOME);
    if (phase === 'practice' && practice) {
      const { run, view } = practice;
      const shot = run.update(now);
      if (run.over(now)) return endPractice();
      view.update(run.step, run.hint);
      updateLight(now, run.director);
      return paint(run.director.filmTime(now), shot);
    }
    if (phase === 'playing') {
      const t = filmTime(now);
      if (t >= film.duration) {
        playedS = film.duration;
        return wrap();
      }
      // Eyes shut for longer than a blink: the cut that closing them made is taken back, unseen.
      const shot = director.update(now);
      updateLight(now);
      reset?.update(shot !== HOME, editor.lookingAt(now) === 'reset');
      chair?.update({ now, t: Math.max(0, t), next: director.next(now), attention: gazeOn() ? director.attention(now) : null, cuts: editor.cuts });
      return paint(Math.max(0, t), shot);
    }
    if (phase === 'screening' && screening) {
      const t = screening.frame(now);
      return paint(t, shotAt(editor.cuts, screening.mode() === 'title' ? 0 : t));
    }
  };

  // ---- the viewer

  const offs = [
    tracker.onBlink(event => {
      if (practice) {
        const now = performance.now();
        const shot = practice.run.blink(event, now);
        if (shot) paint(practice.run.director.filmTime(now), shot);
        return;
      }
      if (phase !== 'playing' || frozen) return;
      const now = performance.now();
      const change = director.blink(event, now);
      if (!change) return;
      // Swap now, inside the handler: the new shot is what the very next display frame shows.
      paint(Math.max(0, filmTime(now)), change.shot);
      if (change.blink === null) return;
      const index = change.blink;
      const drawn = performance.now();
      editor.noteSwap(index, drawn);
      lastSwapMs = drawn - now;
      requestAnimationFrame(shownAt => editor.noteSwap(index, null, shownAt));
    }),
    tracker.onGaze(sample => {
      practice?.run.gazed(sample, performance.now());
      if (phase !== 'playing') return;
      const now = performance.now();
      const home = director.gaze(sample, now);
      if (home && !frozen) paint(Math.max(0, filmTime(now)), home);
      if (director.sawGaze) gazeDuringFilm = true;
    }),
    tracker.onGazeGap(() => { director.lastLook = null; }),
  ];

  // A hidden page draws nothing, so the film waits. (With the camera the session ends instead.)
  let hiddenAt: number | null = null;
  const onVisibility = () => {
    if (document.hidden) hiddenAt = performance.now();
    else if (hiddenAt !== null) {
      const away = performance.now() - hiddenAt;
      hiddenAt = null;
      if (phase === 'playing') director.startMs += away;
      practice?.run.skip(away);
      screening?.skip(away);
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  const onResize = () => {
    layout();
    endTimeline?.render();
    screening?.timeline.render();
  };
  window.addEventListener('resize', onResize);

  showIntro();
  raf = requestAnimationFrame(frame);

  // For driving the demo while developing. Only with ?debug=1.
  if (ctx.debug) {
    const now = () => Math.max(0, filmTime(performance.now()));
    (window as unknown as Record<string, unknown>).__cuts = {
      editor, film, beats: STORY_BEATS, shots: SHOT_IDS, families: FAMILY,
      state: () => ({ phase, t: phase === 'playing' ? filmTime(performance.now()) : screening?.time() ?? 0,
        shot: screening ? shotAt(editor.cuts, screening.time()) : (practice?.run.director ?? director).editor.shot,
        gaze: gazeOn(), cuts: editor.cuts.length, blinks: editor.blinks.length, rect, played: playedS }),
      summary: () => summarise(editor.cuts, editor.blinks, playedS),
      /** Hold one frame of the film on screen, in one shot, to look at it. */
      freeze: (t: number, shot: ShotId = 'master') => { frozen = { t, shot }; layer.style.display = 'none'; },
      unfreeze: () => { frozen = null; layer.style.display = ''; },
      /** What the set-ups that can be cut to right now are. */
      coverage: () => [...film.coverage(now()).shots],
      /** What the light is on, and how strongly: what the next blink would cut to. */
      light: () => ({ target: glow.target, strength: glow.strength, x: glow.x, y: glow.y, inFrame: glow.inFrame }),
      /** Where on the screen to look, in the shot showing now, to be looking at one target ('none': at none of them). */
      lookPoint: (want: Looking): Point | null => {
        const who = practice?.run.director ?? director;
        return who.whereToLook(want, who.editor.shot, practice ? HELD_AT : now());
      },
      /** The practice before the film, while it is on. */
      practice: () => practice && { step: practice.run.step, hint: practice.run.hint, found: practice.run.found(performance.now()) },
      finish,
      /** The director's chair: what the desk says a blink would take, and what the editor says. */
      chair: () => chair && { promised: chair.promised(), next: director.next(performance.now()) },
      reset: () => ({ at: reset ? resetAt() : null, shown: !!reset && editor.shot !== HOME, lit: editor.lookingAt(performance.now()) === 'reset' }),
      screening: () => screening?.mode() ?? null,
    };
  }

  return {
    unmount() {
      cancelAnimationFrame(raf);
      set.dispose();
      offs.forEach(off => off());
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      stage.style.background = '';
      style.remove();
      light.remove();
      layer.remove();
      delete (window as unknown as Record<string, unknown>).__cuts;
    },
    debugLine() {
      const t = phase === 'playing' ? filmTime(performance.now()) : screening?.time() ?? 0;
      if (practice) return `practice  ${practice.run.step}${practice.run.hint ? ` · ${practice.run.hint}` : ''} · ${practice.run.found(performance.now()) ? 'a blink will cut' : 'waiting'} · blinks heard ${practice.run.director.editor.blinks.length}`;
      const look = director.lastLook;
      const looking = !gazeOn() ? 'no gaze (the film’s own order)' : look === null ? 'no reading' : look === 'none' ? 'none of them' : look === 'reset' ? 'above the film' : film.targets[look];
      return `cuts      ${phase} · ${t.toFixed(1)} s · shot ${editor.shot} · ${editor.cuts.length} cuts / ${editor.blinks.length} blinks · looking at ${looking}` +
        (lastSwapMs !== null ? ` · last swap ${lastSwapMs.toFixed(1)} ms after the blink event` : '');
    },
  };
}

export const directorsCut: Demo = {
  id: 'directors-cut',
  title: 'Director’s Cut',
  blurb: 'A short film that you direct while it plays. Each time you blink, the camera cuts to whatever you were looking at.',
  // The film plays on blinks alone, so gaze is not required; but it is made for gaze, so setup calibrates first.
  needGaze: false,
  gazeFirst: { fallback: 'Watch with blinks only' },
  mount,
};
