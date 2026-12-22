// How it ends: with the film they made. A title card, then their cut plays
// from the top in a player they can stop, scrub and run again, with each cut explained as it
// goes by. Most people want to see that it is theirs, not all of it again, so the last card, where
// the thing lands, is always one plain button away on the picture itself. That card says whose film it
// turned out to be, with a few numbers; the rest is a button away, on the "Your cut" screen.
import { h } from '../_demo-app/shared/dom';
import { movesIn, summarise, type BlinkRecord, type CutRecord } from './cuts';
import type { Film } from './film';
import { otherWayLabel } from './other-way';
import type { Stage } from './stage';
import { buildLegend, buildTimeline, verdict, type Timeline } from './your-cut';

interface Rect { x: number; y: number; w: number; h: number }

/** Room under the picture for the controls, the timeline and the camera badge, CSS px. */
export const SCREENING_BAR = 306;
/** How long the title card stays up before the film starts by itself. */
const TITLE_MS = 5500;

export const SCREENING_STYLE = `
.bc-card { position: absolute; display: flex; align-items: center; justify-content: center; text-align: center; color: #fbf6ea; background: rgba(20,19,17,.74); padding: 1rem; }
.bc-card h1 { font-size: clamp(1.9rem, 4.6vw, 3.4rem); line-height: 1.15; margin: .15em 0 .3em; font-weight: 650; }
.bc-card p { margin: .3rem 0; }
.bc-card .bc-idea { font-size: 1.15rem; line-height: 1.5; margin-top: .9rem; }
.bc-card .bc-whose { font-size: clamp(1.15rem, 2vw, 1.5rem); line-height: 1.4; font-weight: 600; color: #ffd692; }
.bc-stats { display: flex; justify-content: center; flex-wrap: wrap; gap: .1rem 1.8rem; margin-top: .8rem; color: #d9cdb6; font-size: .95rem; }
.bc-stats b { font-size: 1.35rem; font-weight: 650; color: #fbf6ea; font-variant-numeric: tabular-nums; margin-right: .25em; }
.bc-card .row { justify-content: center; margin-top: 1.3rem; }
/* A short window leaves the picture, and the card on it, little height. */
@media (max-height: 720px) { .bc-card { padding: .5rem; } .bc-card h1 { font-size: 1.9rem; margin: 0 0 .1em; } .bc-card p { margin: .15rem 0; } .bc-card .bc-idea { font-size: 1rem; line-height: 1.4; margin-top: .4rem; } .bc-stats { margin-top: .3rem; } .bc-card .row { margin-top: .6rem; } }
.bc-to-end { position: absolute; transform: translate(-100%, -100%); font: inherit; font-size: 1rem; font-weight: 600; white-space: nowrap; padding: .6em 1.2em; border-radius: 10px; cursor: pointer;
  color: #141311; background: rgba(251,246,234,.94); border: 0; box-shadow: 0 4px 18px rgba(0,0,0,.4); }
.bc-to-end:hover { background: #fff; }
.bc-to-end:focus-visible { outline: 3px solid #ffd692; outline-offset: 3px; }
.bc-player { position: absolute; left: 0; right: 0; bottom: 0; height: ${SCREENING_BAR}px; padding: .7rem 1.2rem 0; color: #fbf6ea; background: #141311; }
.bc-player .row { min-height: 2.4rem; margin-bottom: .5rem; flex-wrap: nowrap; }
.bc-now { font-size: .95rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bc-now b { font-weight: 650; }
.bc-now span { color: #d9cdb6; }
.bc-player .bc-strip { margin-top: 0; }
.bc-scrub { -webkit-appearance: none; appearance: none; position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; z-index: 2; }
.bc-scrub::-webkit-slider-thumb { -webkit-appearance: none; width: 2px; height: 100%; }
.bc-scrub::-moz-range-thumb { width: 2px; border: 0; }
.bc-strip:has(.bc-scrub:focus-visible) { outline: 3px solid #ffd692; outline-offset: 3px; border-radius: 4px; }
.bc-player .bc-more { margin-top: .5rem; margin-bottom: 0; }
.bc-player .bc-legend { margin-top: .4rem; flex-wrap: nowrap; white-space: nowrap; overflow: hidden; }
`;

export interface ScreeningOptions {
  film: Film;
  still: Stage['still'];
  cuts: readonly CutRecord[];
  blinks: readonly BlinkRecord[];
  /** Seconds of film that played. */
  duration: number;
  /** Whether it was made from the director's chair, with the controls showing. */
  controls: boolean;
  /** Whether their eyes chose the shots, and not only their blinks. */
  gaze: boolean;
  onAgain(): void;
  /** Another go the other way: with the controls, or without. */
  onOtherWay(): void;
  onNotes(): void;
}

export interface Screening {
  el: HTMLElement;
  timeline: Timeline;
  layout(rect: Rect): void;
  /** Every frame. Returns the film time to show. */
  frame(now: number): number;
  /** Time passed that nobody saw (a hidden page): carry on from where it was. */
  skip(ms: number): void;
  /** The film time last shown. */
  time(): number;
  mode(): 'title' | 'playing' | 'paused' | 'over';
}

/** One cut as the caption under the picture tells it: what was done, then why. */
export function caption(cuts: readonly CutRecord[], index: number, film: Film): { what: string; why: string } {
  const cut = cuts[index];
  if (!cut) return { what: 'Opening shot', why: 'Your first blink ends it.' };
  const what = `Cut ${index + 1} of ${cuts.length}: ${film.names[cut.shot]}`;
  switch (cut.why) {
    case 'order': return { what, why: 'You blinked, and it took the film’s own next shot.' };
    case 'wide': return { what, why: 'You blinked while looking at nobody, so you got everybody.' };
    case 'reset': return { what, why: cut.blink === null ? 'You looked up to go wide.' : 'You blinked twice to go wide.' };
    case 'stay': return { what, why: `You stayed on ${film.targets[cut.looking as keyof Film['targets']]} and blinked ${movesIn(cut.from, cut.shot) ? 'to get closer' : 'for another angle'}.` };
    case 'toward': return { what, why: `You looked at ${film.targets[cut.looking as keyof Film['targets']]} and blinked.` };
  }
}

export function buildScreening(options: ScreeningOptions): Screening {
  const { film, cuts, duration } = options;
  const timeline = buildTimeline(film, options.still, cuts, options.blinks, duration);
  let mode: ReturnType<Screening['mode']> = 'title';
  let last = performance.now();
  let titleLeft = TITLE_MS;
  let t = 0;
  let shown = -2;

  const number = cuts.length === 1 ? 'one cut' : `${cuts.length} cuts`;
  const eyebrow = h('p', { class: 'bc-eyebrow' });
  const title = h('h1', {});
  const line = h('p', {});
  const go = h('button', { class: 'btn primary', type: 'button', onclick: () => play() });
  // Only once they have made a film and seen it: before that, more control means nothing to them.
  const again = h('button', { class: 'btn primary', type: 'button', onclick: () => options.onAgain() }, 'Direct another cut');
  const otherWay = h('button', { class: 'btn', type: 'button', onclick: () => options.onOtherWay() }, otherWayLabel(options.controls));
  const offer = h('p', { class: 'bc-small' }, options.controls ? '' : 'More controls: see each camera angle before you cut to it.');
  // What the whole thing is about. On the title card, which everyone sees, in one line; and again on
  // the last card, for those who get there, when they have just seen it for themselves.
  const whose = verdict(cuts, duration);
  const sum = summarise(cuts, options.blinks, duration);
  const stat = (value: string, label: string) => h('span', {}, h('b', {}, value), label);
  const stats = h('div', { class: 'bc-stats' }, stat(String(sum.cuts), sum.cuts === 1 ? 'cut' : 'cuts'), stat(String(sum.blinks), sum.blinks === 1 ? 'blink' : 'blinks'),
    stat(`${(sum.longest.to - sum.longest.from).toFixed(1)} s`, 'longest shot'));
  const promise = h('p', { class: 'bc-idea' }, 'The scene is the same for everyone, but this cut of it is uniquely yours.');
  const idea = h('p', { class: 'bc-idea' }, options.gaze ? 'Some of those looks and blinks you meant. Others just happened.' : 'Some of those blinks you meant. Others just happened.',
    h('br', {}), 'The scene is the same for everyone, but this film of it is uniquely yours.');
  const card = h('div', { class: 'bc-card' }, h('div', {}, eyebrow, title, promise, line, idea, stats, h('div', { class: 'row' }, go, again, otherWay), offer));
  const toggle = h('button', { class: 'btn small', type: 'button', style: 'min-width:5.2rem', onclick: () => (mode === 'playing' ? pause() : play()) });
  const what = h('b', {});
  const why = h('span', {});
  const scrub = h('input', { class: 'bc-scrub', type: 'range', min: 0, max: duration.toFixed(2), step: 0.05, value: 0, 'aria-label': 'Move through your film' });
  scrub.addEventListener('input', () => {
    t = Math.min(duration - 0.05, Number(scrub.value));
    if (mode !== 'playing') set('paused');
  });
  timeline.el.append(scrub);
  const toEnd = h('button', { class: 'bc-to-end', type: 'button', onclick: () => end() }, 'Skip to the end ›');
  const el = h('div', {}, card, toEnd, h('div', { class: 'bc-player' },
    h('div', { class: 'row' }, toggle, h('div', { class: 'bc-now' }, what, ' ', why)),
    timeline.el,
    buildLegend(film, cuts, duration),
    h('div', { class: 'row bc-more' },
      h('button', { class: 'btn small', type: 'button', onclick: () => options.onNotes() }, 'Why it cut where it did'))));

  function set(next: typeof mode) {
    mode = next;
    card.hidden = mode === 'playing' || mode === 'paused';
    toEnd.hidden = !card.hidden;
    toggle.textContent = mode === 'playing' ? 'Pause' : mode === 'over' ? 'Watch again' : 'Play';
    go.hidden = promise.hidden = mode !== 'title';
    line.className = mode === 'over' && whose ? 'bc-whose' : '';
    idea.hidden = stats.hidden = again.hidden = otherWay.hidden = offer.hidden = mode !== 'over';
    if (mode === 'title') {
      eyebrow.textContent = 'That’s a wrap';
      title.textContent = 'Here’s your director’s cut';
      line.textContent = `“${film.title}”, in ${number}. ${options.controls ? 'You called every one of them.' : `You made ${cuts.length === 1 ? 'it' : 'each one'} in a blink. Now you can see ${cuts.length === 1 ? 'it' : 'them'}.`}`;
      go.textContent = 'Watch it now';
    } else if (mode === 'over') {
      eyebrow.textContent = 'The end';
      title.textContent = 'Directed by you';
      line.textContent = whose ?? `Your cut of “${film.title}”.`;
    }
  }
  function play() {
    if (mode === 'title' || mode === 'over') t = 0;
    set('playing');
  }
  function pause() { set('paused'); }
  function end() {
    t = duration;
    set('over');
  }
  set('title');

  return {
    el,
    timeline,
    layout(rect) {
      Object.assign(card.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
      Object.assign(toEnd.style, { left: `${rect.x + rect.w - 16}px`, top: `${rect.y + rect.h - 16}px` });
    },
    frame(now) {
      const dt = Math.max(0, now - last);
      last = now;
      if (mode === 'title' && (titleLeft -= dt) <= 0) play();
      else if (mode === 'playing') {
        t += dt / 1000;
        if (t >= duration) end();
      }
      let index = -1;
      while (index + 1 < cuts.length && cuts[index + 1]!.t <= t) index++;
      if (index !== shown) {
        shown = index;
        const words = caption(cuts, index, film);
        what.textContent = `${words.what}.`;
        why.textContent = words.why;
      }
      timeline.setPlayhead(t);
      scrub.value = t.toFixed(2);
      // Behind the title card, a moment the picture is up; behind the last one, the final frame before it fades.
      return mode === 'title' ? Math.min(1.25, duration) : mode === 'over' ? Math.max(0, Math.min(duration, film.duration - 1.1)) : t;
    },
    skip(ms) { last += ms; },
    time: () => t,
    mode: () => mode,
  };
}
