// Joins the viewer to the editor: turns the adapter's blink events and gaze readings into
// calls on the Editor, in film terms. No DOM, so it runs in tests in fake time exactly as
// it runs in the page.
import type { BlinkEvent, GazeSample } from '../_demo-app/shared/tracker-adapter';
import { EDGE, Editor, HOME, classify, type Choice, type EditorOptions, type Look, type Looking, type Point, type Seen, type ShotId, type Steer, type Target } from './cuts';
import type { Film } from './film';

export interface Viewport {
  /** Where the film is drawn on the page, CSS px. */
  rect: { x: number; y: number; w: number; h: number };
  /** The tracker's median error from its last check, CSS px. Null before any check. */
  accuracyPx: number | null;
  /** Middle of the reset dot on the page, CSS px. Looking anywhere above the film counts as looking at it. Left out or null when the page shows none. */
  resetAt?: Point | null;
  /** True when the edit desk is on screen under the film. */
  desk?: boolean;
}

// Looking up to go wide. With four readings a second, "looked up for a moment" is two of them in
// a row, and a flick of the eyes straight up is one, a long way above the reading before it. All
// in units of the tracker's own error. Measured on the slow simulator: the picture is wide a bit
// under half a second after the eyes go up (most of it the tracker's delay), against about one
// wrong reset a minute for a viewer whose eyes never rest.
/** How far into the top of the picture still counts as above it. */
const UP_ZONE = 0.4;
/** And how far in a reading may stray without starting the count again. */
const UP_NEAR = 1;
/** How far up the eyes must jump, between two readings, for one to be enough. */
const FLICK = 2;
// Holding still. The eyes rest on things; the readings scatter around them. So a reading near
// the last few is averaged with them, one far from them is the eyes having moved and counts at
// once, and a thing is not left for nothing until the eyes are well clear of it. (Between two
// things the nearer wins, with no favour to the one they were on: the visitor stands 40 px from
// the biscuit, and would never be found.) On the simulator with the eyes at rest on the biscuit or
// a face, what the film thinks they are on went from 26 changes a minute to 8, and from 70 to 18
// with noise half as bad again.
/** How many readings are averaged. */
const REST_READINGS = 4;
/** How far from their middle a reading must be to be a move, in units of the tracker's error. */
const MOVED = 2.2;
/** The tracker's error is allowed for this many times over before the eyes have left a thing. */
const LEAVE = 1.7;
/** Readings this soon after the eyes reopen can be thrown by the lids, so one alone is not enough, ms. */
const AFTER_BLINK_MS = 250;

/** What a blink right now would do. */
export interface NextCut extends Choice {
  looking: Looking | null;
  /** False just after a cut, when a blink would not make another. */
  ready: boolean;
}

/** What the film takes the viewer to be looking at, and where that is in the frame (px of the film as drawn). */
export interface Attention {
  target: Target;
  x: number;
  y: number;
  r: number;
  /** False when it lies beyond an edge of this shot: x and y are then just outside that edge. */
  inFrame: boolean;
}

export interface DirectorOptions {
  /** Film time at a page-clock time, when it is not simply running from the start (the practice holds one moment). */
  clock?: (ms: number) => number;
  /** Changes or refuses the cut a single blink would make. */
  steer?: Steer;
  editor?: EditorOptions;
}

export class Director {
  readonly editor: Editor;
  /** Page-clock time at which film time is zero. */
  startMs = 0;
  /** What the newest gaze reading was on, for the debug line. Null when there is none. */
  lastLook: Looking | null = null;
  /** True once a calibrated reading has arrived during this showing. */
  sawGaze = false;
  /** The last thing looked at in the film itself, kept while the eyes are down on the edit desk. */
  private held: Looking = 'none';
  private previous: Looking | null = null;
  private atDesk = false;
  /** Readings in a row above the film, and the height of the last reading of any kind. */
  private up = 0;
  private lastY: number | null = null;
  private reopenedMs = -Infinity;
  /** The readings of the eyes at rest, the shot they are of, and what they are on. */
  private rest: { points: Point[]; shot: ShotId | null; on: Looking | null } = { points: [], shot: null, on: null };

  constructor(readonly film: Film, private readonly viewport: () => Viewport, private readonly options: DirectorOptions = {}) {
    this.editor = new Editor(options.editor);
  }

  begin(nowMs: number): void {
    this.startMs = nowMs;
    this.editor.begin(nowMs);
    this.lastLook = null;
    this.sawGaze = false;
    this.held = 'none';
    this.previous = null;
    this.atDesk = false;
    this.up = 0;
    this.lastY = null;
    this.reopenedMs = -Infinity;
    this.rest = { points: [], shot: null, on: null };
  }

  filmTime(ms: number): number {
    return this.options.clock?.(ms) ?? (ms - this.startMs) / 1000;
  }

  /** The tracker's measured error, in px of the film as it is on screen. */
  tolerance(): number {
    return Math.min(160, Math.max(40, this.viewport().accuracyPx ?? 80));
  }

  /** What a viewport point is on, in one shot at one film time. */
  read(x: number, y: number, shot: ShotId, t: number): Look {
    const { rect } = this.viewport();
    const seen = this.film.seen(shot, t, rect.w, rect.h);
    if (this.onReset(x, y, shot, seen)) return { looking: 'reset', near: null };
    const look = classify({ x: x - rect.x, y: y - rect.y }, seen, rect, this.tolerance(), this.film.eyeline(shot, t));
    return this.onReset(x, y, shot, seen, UP_NEAR) ? { ...look, nearReset: true } : look;
  }

  /**
   * Whether a point is above the film, where the dot is: anywhere along the top, and a little way
   * into the picture. Where it could be a look at somebody instead, only clear of the
   * picture. No dot in the wide shot, which is where it leads.
   */
  private onReset(x: number, y: number, shot: ShotId, seen: readonly Seen[], allowance = UP_ZONE): boolean {
    const { rect, resetAt } = this.viewport();
    if (!resetAt || shot === HOME) return false;
    const rival = this.rival(x, y, seen);
    return y <= rect.y + this.tolerance() * (rival === 'beside' ? -UP_ZONE : rival === 'near' ? 0 : allowance);
  }

  /**
   * What a look up at this point could be a look at instead: a thing at the very top of the shot,
   * or somebody above it ('near'), or somebody out of frame on that side ('beside'). The dot is in the middle,
   * so the corners belong to them. Such a look goes wide only when it is right out of the picture,
   * and lasts.
   */
  private rival(x: number, y: number, all: readonly Seen[]): 'near' | 'beside' | null {
    const { rect } = this.viewport();
    const at = { x: x - rect.x, y: y - rect.y };
    const side = at.x < rect.w * EDGE ? -1 : at.x > rect.w * (1 - EDGE) ? 1 : 0;
    const seen = all.filter(s => !s.weak);
    if (seen.some(s => !s.inFrame && ((side < 0 && s.x < 0) || (side > 0 && s.x > rect.w)))) return 'beside';
    // Somebody above the frame, as both of them are in the visitor's shots: a look up may be at them.
    if (seen.some(s => !s.inFrame && s.y < 0 && s.x >= 0 && s.x <= rect.w)) return 'near';
    return seen.some(s => s.inFrame && s.y < rect.h * 0.2 && Math.hypot(at.x - s.x, at.y - s.y) < s.r + this.tolerance()) ? 'near' : null;
  }

  /** What the eyes are on, from this reading and the ones around it. */
  private steady(sample: Point, shot: ShotId, t: number): Look {
    const { rest } = this;
    if (rest.shot !== shot) { rest.points = []; rest.shot = shot; rest.on = null; }
    const middle = (points: readonly Point[]): Point => ({
      x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
      y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
    });
    const point = { x: sample.x, y: sample.y };
    const last = rest.points.length ? middle(rest.points) : point;
    const moved = Math.hypot(point.x - last.x, point.y - last.y) > MOVED * this.tolerance();
    rest.points = moved ? [point] : [...rest.points, point].slice(-REST_READINGS);
    const at = middle(rest.points);
    let look = this.read(at.x, at.y, shot, t);
    if (look.looking === 'reset') look = { looking: 'none', near: null }; // Only a reading that is up there itself says so.
    // The visitor has come out beside what they were on: nothing holds them back from it.
    if (rest.on !== null && look.looking !== rest.on && !(rest.on === 'prop' && look.looking === 'thing')) {
      const { rect } = this.viewport();
      const seen = this.film.seen(shot, t, rect.w, rect.h).filter(s => s.inFrame && !s.weak);
      const off = (target: Looking, allowance: number): number => {
        const s = seen.find(s => s.target === target);
        return s ? Math.hypot(at.x - rect.x - s.x, at.y - rect.y - s.y) / (s.r + this.tolerance() * allowance) : 1;
      };
      if (off(rest.on, LEAVE) < 1 && (look.looking === 'none' || off(rest.on, 1) < off(look.looking, 1))) look = { looking: rest.on, near: null };
    }
    rest.on = look.looking;
    return look;
  }

  /** Whether this reading completes a look up: the eyes have been up there for a moment, or have just jumped there. */
  private lookedUp(sample: GazeSample, look: Look, shot: ShotId, t: number): boolean {
    const jumped = this.lastY !== null && this.lastY - sample.y >= FLICK * this.tolerance();
    this.lastY = sample.y;
    if (look.looking !== 'reset') {
      if (!look.nearReset) this.up = 0;
      return false;
    }
    this.up++;
    const { rect } = this.viewport();
    if (this.rival(sample.x, sample.y, this.film.seen(shot, t, rect.w, rect.h))) return this.up >= 3;
    return this.up >= 2 || (jumped && sample.t - this.reopenedMs > AFTER_BLINK_MS);
  }

  /** Whether a point is down on the edit desk: clear of the bottom of the film to arrive there, clearly back in it to leave. */
  private onDesk(y: number): boolean {
    const { rect, desk } = this.viewport();
    return !!desk && y > rect.y + rect.h + this.tolerance() * (this.atDesk ? -0.7 : 0.3);
  }

  /**
   * Where on the page to look, in one shot at one film time, to be looking at `want`
   * ('none': at none of them). For something out of frame that is a place near the edge it
   * lies beyond. Null when it is out of the frame and nowhere in the shot reads as it. For scripted viewers and tests.
   */
  whereToLook(want: Looking, shot: ShotId, t: number): Point | null {
    const { rect, resetAt } = this.viewport();
    if (want === 'reset') return resetAt && shot !== HOME ? resetAt : null;
    const all = this.film.seen(shot, t, rect.w, rect.h);
    const seen = all.filter(s => s.inFrame && !s.weak);
    const eyeline = this.film.eyeline(shot, t);
    const reads = (x: number, y: number) => !this.onReset(rect.x + x, rect.y + y, shot, all) && classify({ x, y }, all, rect, this.tolerance(), eyeline).looking === want;
    if (want !== 'none') {
      const direct = seen.find(s => s.target === want);
      // With the visitor out beside it, a look at the biscuit reads as one at the visitor. People still look at the biscuit, not for a corner of it that would not.
      const drawnOver = want === 'prop' && all.some(s => s.draws);
      if (direct && (drawnOver || reads(direct.x, direct.y))) return { x: rect.x + direct.x, y: rect.y + direct.y };
    }
    // Otherwise the place that reads as it and is furthest from everything else. Of several as
    // good, the one nearest to it: people look at an edge at the height of what is beyond it.
    const it = all.find(s => s.target === want && !s.weak && Number.isFinite(s.x));
    const near = { x: Math.max(0, Math.min(rect.w, it?.x ?? rect.w / 2)), y: Math.max(0, Math.min(rect.h, it?.y ?? rect.h / 2)) };
    const tolerance = this.tolerance();
    let best: Point | null = null;
    let bestClear = -1;
    let bestAway = Infinity;
    for (let i = 1; i < 32; i++) {
      for (let j = 1; j < 14; j++) {
        const x = (i / 32) * rect.w;
        const y = (j / 14) * rect.h;
        if (!reads(x, y)) continue;
        const clear = Math.min(4, ...seen.filter(s => s.target !== want).map(s => Math.hypot(x - s.x, y - s.y) / (s.r + tolerance)));
        const away = Math.hypot(x - near.x, y - near.y);
        if (clear > bestClear || (clear === bestClear && away < bestAway)) { best = { x: rect.x + x, y: rect.y + y }; bestClear = clear; bestAway = away; }
      }
    }
    return best;
  }

  /** What a blink at `nowMs` would cut to, and whether it would cut at all: the editor's own answer. */
  next(nowMs: number): NextCut {
    const t = Math.max(0, Math.min(this.film.duration, this.filmTime(nowMs)));
    return { ...this.editor.choose(nowMs, this.film.coverage(t)), ready: this.editor.canCut(nowMs) };
  }

  /**
   * What the next blink would cut to, right now, and where it is on screen: the same answer
   * the editor will use, so the light the page puts on it never promises a different shot.
   * Null when there is no fresh reading of the eyes, or they are on none of the subjects.
   */
  attention(nowMs: number): Attention | null {
    const looking = this.editor.lookingAt(nowMs);
    if (looking === null || looking === 'none' || looking === 'reset') return null;
    const { rect } = this.viewport();
    const t = Math.max(0, Math.min(this.film.duration, this.filmTime(nowMs)));
    const all = this.film.seen(this.editor.shot, t, rect.w, rect.h).filter(s => s.target === looking && !s.weak);
    const seen = all.find(s => s.inFrame) ?? all[0];
    if (!seen || !Number.isFinite(seen.x)) return null;
    if (seen.inFrame) return { target: looking, x: seen.x, y: seen.y, r: seen.r, inFrame: true };
    // Out of frame: the light sits on the edge it lies beyond.
    return {
      target: looking, inFrame: false, r: rect.h * 0.1,
      x: Math.max(-0.04 * rect.w, Math.min(1.04 * rect.w, seen.x)),
      y: Math.max(0.15 * rect.h, Math.min(0.85 * rect.h, seen.y)),
    };
  }

  /**
   * A gaze reading. Only calibrated ones count; a provisional reading is not where the eyes are.
   * Returns the wide shot, to paint at once, when this one shows the viewer has looked up for it.
   */
  gaze(sample: GazeSample, nowMs: number): ShotId | null {
    if (sample.state !== 'calibrated') return null;
    // Read the point against what was on screen when the eyes were there, not what is on now.
    const t = this.filmTime(sample.t);
    if (t < 0 || t > this.film.duration) return null;
    // Eyes down on the edit desk are checking the shot they lined up, not choosing another: what
    // they were on in the film stands. Otherwise looking at the "next" monitor would change it.
    this.atDesk = this.onDesk(sample.y);
    const shot = this.editor.shotShownAt(sample.t);
    const raw: Look = this.atDesk ? { looking: this.held, near: null } : this.read(sample.x, sample.y, shot, t);
    const look = this.atDesk || raw.looking === 'reset' ? raw : { ...this.steady(sample, shot, t), nearReset: raw.nearReset };
    if (look === raw) this.rest = { points: [], shot: null, on: null };
    // Kept only once read twice running, so a reading caught on the way down is not what stays lined up.
    if (!this.atDesk && look.looking === this.previous) this.held = look.looking === 'reset' ? 'none' : look.looking;
    this.previous = this.atDesk ? null : look.looking;
    this.lastLook = look.looking;
    this.sawGaze = true;
    this.editor.noteGaze(look, sample.t);
    if (!this.lookedUp(sample, raw, shot, t)) return null;
    const filmT = Math.max(0, Math.min(this.film.duration, this.filmTime(nowMs)));
    const home = this.editor.goHome(nowMs, filmT, this.film.coverage(filmT));
    if (home) this.up = 0;
    return home;
  }

  /**
   * A blink event. Returns the shot to paint at once when the picture has to change
   * (a cut at the onset, or a long closure found out only as the eyes reopen), else null.
   * `blink` is the index of the blink record when the change is a cut.
   */
  blink(event: BlinkEvent, nowMs: number): { shot: ShotId; blink: number | null } | null {
    const t = this.filmTime(nowMs);
    if (event.phase === 'start') {
      const shot = this.editor.blinkStart(nowMs, t, this.film.coverage(Math.max(0, t)), event.t, this.options.steer);
      return shot ? { shot, blink: this.editor.blinks.length - 1 } : null;
    }
    this.reopenedMs = event.t;
    const back = this.editor.blinkEnd(nowMs, event.durationMs, event.t);
    return back ? { shot: back, blink: null } : null;
  }

  /** Every frame: takes back the cut of a closure that has outlasted a blink. Returns the shot to show. */
  update(nowMs: number): ShotId {
    this.editor.update(nowMs);
    return this.editor.shot;
  }
}
