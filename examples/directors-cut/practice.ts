// The practice before the film: look at Pell and blink, then blink twice. It
// is where a viewer finds out that the camera is theirs, so that the film itself can go on saying
// nothing at all.
//
// It is the film's own machinery on a held moment of the film, not a mock-up: the same Director
// reads the eyes and makes the cuts. Three things are gentler than in the film. A blink cuts only
// when it is the one asked for, because people blink while they read. Pell glows once the eyes are
// read there, which teaches the half second the tracker runs behind them; and for as long as Pell
// glows a blink works, any blink: one made on purpose is slow, so it is never too long to count.
// It ends in the wide shot, which is the shot the film opens on.
import type { BlinkEvent, GazeSample } from '../_demo-app/shared/tracker-adapter';
import { h } from '../_demo-app/shared/dom';
import { HOME, type Chosen, type ShotId } from './cuts';
import { Director, type Attention, type Viewport } from './director';
import type { Film } from './film';

/** The moment of the film it is held at: before anything happens. The first screen shows it too. */
export const HELD_AT = 1.25;
/** They sway a little either side of it, so that the set is alive. Film seconds, and ms there and back. */
const SWAY = 0.12;
const SWAY_MS = 5200;
/** How long the last words stay up before the card that hands the film over, ms. */
const LAST_WORDS_MS = 1500;
/** Eyes that have not been read on Pell for this long are not going to be: something is wrong with the fit. */
const LOST_MS = 14_000;
/** The glow, and the blink with it, outlasts the last reading on Pell by this much: one stray reading, or lids on their way down, is not looking away. */
const GLOW_MS = 800;
/** This long with a blink wanted and none heard, and something is wrong with how the blinks are read. */
const UNHEARD_MS = 7000;
/** Two blinks further apart than a double blink, but no further than this, were meant as one. */
const SLOW_DOUBLE_MS = 1600;
/** One closure at least this long, when two blinks were asked for, may be two that ran together. */
const RAN_TOGETHER_MS = 320;

/** 'look': look at Pell and blink. 'back': blink twice. 'done': the last words. */
export type PracticeStep = 'look' | 'back' | 'done';
/** What went wrong, when something did. 'rest': blinked before the eyes were read on Pell. 'twice': two blinks not taken for a double. 'lost': never read there. 'unheard': no blink has come through. */
export type PracticeHint = 'rest' | 'twice' | 'lost' | 'unheard';

export class Practice {
  readonly director: Director;
  step: PracticeStep = 'look';
  hint: PracticeHint | null = null;
  private startedMs = 0;
  private doneMs = Infinity;
  private seenMs = 0;
  private refused = 0;
  /** The last reading on Pell, and where the light goes with it. */
  private on: { at: number; attention: Attention } | null = null;
  /** How long a blink has been wanted with none heard, and when that was last looked at. */
  private quietMs = 0;
  private lastMs = 0;
  private lastOnset = -Infinity;

  /** `gaze` false: with blinks alone there is nothing to aim, so any blink cuts to Pell. */
  constructor(film: Film, viewport: () => Viewport, readonly gaze: boolean) {
    // With no eyes to follow it goes by the director's order, and here that is Pell and back.
    const held: Film = { ...film, coverage: t => ({ shots: film.coverage(t).shots, order: ['medA', HOME] }) };
    this.director = new Director(held, viewport, {
      clock: ms => HELD_AT + SWAY * Math.sin(((ms - this.startedMs) / SWAY_MS) * Math.PI * 2),
      steer: (choice, nowMs) => this.asked(choice, nowMs),
      editor: { longClosureMs: Infinity },
    });
  }

  begin(nowMs: number): void {
    this.startedMs = this.seenMs = this.lastMs = nowMs;
    this.director.begin(nowMs);
  }

  /** The one blink that cuts is the one that was asked for. (Two quick ones always go wide.) */
  private asked(choice: Chosen, nowMs: number): Chosen | null {
    if (this.step !== 'look') return null;
    if (!this.gaze) return choice;
    return this.glow(nowMs) ? { shot: 'medA', why: 'toward', looking: 'a' } : null;
  }

  /** The light on Pell: there when the eyes are read on them, or were a moment ago. While it is, a blink cuts to them. */
  glow(nowMs: number): Attention | null {
    if (!this.gaze || this.step !== 'look') return null;
    const attention = this.director.attention(nowMs);
    if (attention?.target === 'a') this.on = { at: nowMs, attention };
    return this.on && nowMs - this.on.at <= GLOW_MS ? this.on.attention : null;
  }

  found(nowMs: number): boolean {
    return this.glow(nowMs) !== null;
  }

  gazed(sample: GazeSample, nowMs: number): void {
    this.director.gaze(sample, nowMs);
  }

  /** A blink event. Returns the shot to paint at once when the picture has to change. */
  blink(event: BlinkEvent, nowMs: number): ShotId | null {
    if (this.step === 'done') return null;
    const { editor } = this.director;
    const before = editor.shot;
    const change = this.director.blink(event, nowMs);
    if (event.phase === 'start') {
      const gap = event.t - this.lastOnset;
      this.lastOnset = event.t;
      this.quietMs = 0;
      if (this.hint === 'unheard') this.hint = null;
      if (this.step === 'look' && before === HOME && !change && ++this.refused >= 2 && this.gaze) this.hint = 'rest';
      if (this.step === 'back' && !change && gap > editor.doubleMs && gap <= SLOW_DOUBLE_MS) this.hint = 'twice';
    } else if (this.step === 'back' && editor.shot !== HOME && (event.durationMs ?? 0) >= RAN_TOGETHER_MS) this.hint = 'twice';
    return change?.shot ?? null;
  }

  /** Every frame. Returns the shot to show. A step is passed as the eyes close: its words are there when they open, and nothing waits on hearing that they have. */
  update(nowMs: number): ShotId {
    const { director } = this;
    const { editor } = director;
    const shot = director.update(nowMs);
    if (this.step === 'back' || (this.step === 'look' && (!this.gaze || this.found(nowMs)))) this.quietMs += Math.min(100, nowMs - this.lastMs);
    this.lastMs = nowMs;
    if (this.step === 'look') {
      if (shot !== HOME) {
        this.step = 'back';
        this.hint = null;
        this.quietMs = 0;
        // The blink that cut is not the first half of the two they are about to be asked for.
        editor.forgetBlink();
        this.lastOnset = -Infinity;
      } else if (this.found(nowMs)) {
        this.seenMs = nowMs;
        if (this.hint === 'lost') this.hint = null;
      } else if (this.gaze && nowMs - this.seenMs > LOST_MS) this.hint = 'lost';
    } else if (this.step === 'back' && shot === HOME) {
      this.step = 'done';
      this.hint = null;
      this.doneMs = nowMs;
    }
    if (this.step !== 'done' && this.quietMs > UNHEARD_MS) this.hint = 'unheard';
    return shot;
  }

  over(nowMs: number): boolean {
    return nowMs - this.doneMs >= LAST_WORDS_MS;
  }

  /** The page was hidden for this long. */
  skip(ms: number): void {
    this.startedMs += ms;
    this.seenMs += ms;
    this.lastMs += ms;
    this.doneMs += ms;
  }
}

// ---------------------------------------------------------------- what it says

export const PRACTICE_STYLE = `
.bc-practice { position: absolute; left: 0; right: 0; bottom: 0; padding: 5rem 1.2rem 1.1rem; text-align: center; pointer-events: none; color: #fbf6ea;
  background: linear-gradient(rgba(20,19,17,0), rgba(20,19,17,.8) 45%, rgba(20,19,17,.94)); }
.bc-practice h2 { font-size: clamp(1.5rem, 2.8vw, 2.1rem); font-weight: 650; margin: .1em 0 .15em; }
.bc-practice p { margin: 0 auto; max-width: 40rem; min-height: 1.5em; font-size: 1.08rem; }
.bc-practice .bc-eyebrow { min-height: 0; font-size: .78rem; }
.bc-practice .bc-now-do { font-size: 1.3rem; font-weight: 650; margin-top: .25rem; }
.bc-practice .bc-hint { color: #ffd692; margin-top: .3rem; font-size: 1rem; }
.bc-practice button { pointer-events: auto; }
.bc-practice .btn { margin-top: .5rem; }
/* In the corner: the camera badge owns the other one, and in a small window it reaches the middle. */
.bc-practice .bc-skip { left: 14px; bottom: 14px; transform: none; color: rgba(251,246,234,.7); }
`;

const HINTS: Readonly<Record<PracticeHint, string>> = {
  rest: 'Keep your eyes on Pell until he starts to glow, then blink.',
  twice: 'Nearly. Two blinks close together, with your eyes open in between.',
  unheard: 'No blink has come through yet. Try closing your eyes all the way, then opening them.',
  lost: 'The tracker is not finding your eyes on Pell. Setting it up again may help.',
};

export interface PracticeView {
  el: HTMLElement;
  update(step: PracticeStep, hint: PracticeHint | null): void;
}

export function buildPractice(gaze: boolean, onSkip: () => void, onSetUp: () => void): PracticeView {
  const words: Readonly<Record<PracticeStep, readonly [step: string, title: string, line: string, act: string]>> = {
    look: gaze
      ? ['Practice · 1 of 2', 'Look at Pell, the blue character on the left.', '', 'When he starts to glow, blink.']
      : ['Practice · 1 of 2', 'Blink.', '', 'Just once.'],
    back: ['Practice · 2 of 2', 'You just made a cut.', gaze ? 'You looked at Pell, and the camera went to him while your eyes were shut.' : 'The camera moved while your eyes were shut.', 'Now blink twice, quickly, to go back.'],
    done: ['Practice', 'Back to the wide shot.', 'You’ve got it.', ''],
  };
  const eyebrow = h('p', { class: 'bc-eyebrow' });
  const title = h('h2', {});
  const line = h('p', {});
  const act = h('p', { class: 'bc-now-do' });
  const hintLine = h('p', { class: 'bc-hint' });
  const setUp = h('button', { class: 'btn small', type: 'button', onclick: onSetUp }, 'Set up again');
  const skip = h('button', { class: 'bc-skip', type: 'button', onclick: onSkip }, 'Skip the practice');
  const el = h('div', { class: 'bc-practice' }, h('div', { 'aria-live': 'polite' }, eyebrow, title, line, act, hintLine), setUp, skip);
  let was = '';
  return {
    el,
    update(step, hint) {
      const now = `${step} ${hint}`;
      if (now === was) return;
      was = now;
      [eyebrow.textContent, title.textContent, line.textContent, act.textContent] = words[step];
      line.hidden = !line.textContent;
      act.hidden = !act.textContent;
      hintLine.textContent = hint ? HINTS[hint] : '';
      setUp.hidden = hint !== 'lost';
      skip.style.visibility = step === 'done' ? 'hidden' : '';
    },
  };
}
