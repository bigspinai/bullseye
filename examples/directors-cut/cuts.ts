// The editor: decides, at each blink, whether to cut and what to cut to. Pure logic,
// no DOM and no clock of its own, so it runs the same in the browser and in fake time.
//
// How a cut at blink onset lives with "eyes held shut are not a blink":
// the picture has to change at the onset, or it would not land before the eyes reopen,
// and at the onset nobody knows yet how long the eyes will stay shut. So the editor cuts
// at once, and if the eyes are still shut 900 ms later it quietly cuts back and strikes
// the cut from the list. The eyes are closed for both changes, so the viewer never sees
// either: they open their eyes on the shot they left, which is what "no cut" means.

// The rule, which is the whole of what eye tracking does here: THE CAMERA GOES WHERE YOU
// LOOK. The blink decides when; what the eyes were on decides who the next shot is of.
//   looking at a subject        -> a shot of that subject
//   still looking at it         -> closer on the same subject, then closer still, then a new angle
//   looking past the frame edge -> a shot of what lies beyond that edge
//   looking at none of them     -> a shot of everyone
//   blinking twice, quickly     -> the wide shot the film opened on, always the same one,
//                                  wherever the eyes are. From the director's chair, looking up
//                                  above the film does it too, with no blink (goHome)
// Which of a subject's shots is the editor's business (closer, or the one not seen for longest); who
// it is of is the viewer's, every time, with no exceptions for them to trip over.

// The camera set-ups. A is the character on the left of the screen, B the one on the
// right; every camera stays on one side of the line between them, so they never swap
// sides in a cut.
export const SHOT_IDS = [
  'master', 'two', 'low', 'top', 'high', //                  everyone: the room, the two-shot, from table height, overhead, from high in a corner
  'medA', 'otsA', 'closeA', 'lowA', 'eyesA', //              A: from the front, over B's shoulder, close, from below, the eyes
  'medB', 'otsB', 'closeB', 'lowB', 'eyesB', //              B, the same five
  'plate', 'skyline', 'plateTop', //                         what is on the table: from above the rim, from table height, straight down
  'thing', 'thingHigh', 'thingLow', //                       the small visitor: at its level, from above, from the tablecloth looking up
] as const;
export type ShotId = (typeof SHOT_IDS)[number];

/** What a viewer can be looking at: either character, the thing on the table they both want, or the visitor. */
export type Target = 'a' | 'b' | 'prop' | 'thing';
/**
 * 'none' = a real reading that was on none of them. 'reset' = on the dot above the film that
 * asks for the wide shot back, or anywhere above the film beside it. No reading at all is null, elsewhere.
 */
export type Looking = Target | 'none' | 'reset';
/** The shot the film opens on, and the one a reset goes back to. */
export const HOME: ShotId = 'master';
/** Who a shot is of: everyone, or one of the things a viewer can look at. It gives the shot its colour on the timeline. */
export type Family = 'wide' | Target;
export const FAMILIES: readonly Family[] = ['wide', 'a', 'b', 'prop', 'thing'];
export const FAMILY: Readonly<Record<ShotId, Family>> = {
  master: 'wide', two: 'wide', low: 'wide', top: 'wide', high: 'wide',
  medA: 'a', otsA: 'a', closeA: 'a', lowA: 'a', eyesA: 'a',
  medB: 'b', otsB: 'b', closeB: 'b', lowB: 'b', eyesB: 'b',
  plate: 'prop', skyline: 'prop', plateTop: 'prop',
  thing: 'thing', thingHigh: 'thing', thingLow: 'thing',
};
/** Each subject's shots, the plainest first. */
const SHOTS_OF: Readonly<Record<Family, readonly ShotId[]>> = {
  wide: SHOT_IDS.filter(shot => FAMILY[shot] === 'wide'),
  a: SHOT_IDS.filter(shot => FAMILY[shot] === 'a'),
  b: SHOT_IDS.filter(shot => FAMILY[shot] === 'b'),
  prop: SHOT_IDS.filter(shot => FAMILY[shot] === 'prop'),
  thing: SHOT_IDS.filter(shot => FAMILY[shot] === 'thing'),
};
/**
 * Staying on a character moves in: from any of the looser shots to the close-up, from there to the
 * eyes, and from the eyes to a looser shot from another side, to start again. So each blink is a
 * change anyone can see. (The table's shots and the visitor's are all close, and only change angle.)
 */
const CLOSER: Readonly<Partial<Record<ShotId, readonly ShotId[]>>> = {
  medA: ['closeA', 'eyesA'], otsA: ['closeA', 'eyesA'], lowA: ['closeA', 'eyesA'], closeA: ['eyesA'], eyesA: ['otsA', 'lowA', 'medA'],
  medB: ['closeB', 'eyesB'], otsB: ['closeB', 'eyesB'], lowB: ['closeB', 'eyesB'], closeB: ['eyesB'], eyesB: ['otsB', 'lowB', 'medB'],
};
/** Whether a cut moves in on the character it was already on. */
export const movesIn = (from: ShotId, to: ShotId): boolean => /^(close|eyes)/.test(to) && !!CLOSER[from]?.includes(to);
/** Arriving at a subject from somewhere else, the cut goes to one of its plainer shots: the first few of its list. */
const ARRIVALS = 3;

export interface Point { x: number; y: number }

/**
 * What can be cut to at one moment (every camera whose subject is there to film), and
 * `order`: the cut the director would make with no viewer's eyes to follow.
 */
export interface Coverage {
  shots: ReadonlySet<ShotId>;
  order: readonly ShotId[];
}

/** Why a cut went where it did. */
export type Why =
  | 'order' //    no reading of the eyes: the director's own order
  | 'toward' //   to the subject the viewer was looking at
  | 'stay' //     still looking at the subject of this shot: closer on them, or another side of them
  | 'wide' //     looking at none of them: a shot of everyone
  | 'reset'; //   blinked twice, or looked up above the film (then `blink` is null): back to the wide shot the film opened on

export interface Choice { shot: ShotId; why: Why }

/** What a choice came from. */
export type Chosen = Choice & { looking: Looking | null };
/** The cut a single blink is to make instead of this one, or null for none. The film takes every choice as it is; the practice before it makes only the cut it asked for. */
export type Steer = (choice: Chosen, nowMs: number) => Chosen | null;

/**
 * The cut table. `looking` null means no valid gaze: follow the director's order.
 * Never returns the current shot, and never a shot outside the coverage.
 * `recent` is the shots already shown, newest last; of a subject's shots, the one seen longest ago wins.
 */
export function nextShot(current: ShotId, looking: Looking | null, coverage: Coverage, recent: readonly ShotId[] = []): Choice {
  const usable = (shot: ShotId) => shot !== current && coverage.shots.has(shot);
  const inOrder = (): ShotId => {
    const order = coverage.order.filter(shot => coverage.shots.has(shot));
    const from = order.indexOf(current);
    for (let step = 1; step <= order.length; step++) {
      const candidate = order[(from + step) % order.length]!;
      if (candidate !== current) return candidate;
    }
    return current === 'master' ? 'two' : 'master';
  };
  /** Of several shots, the one not seen for longest; among those never seen, the first listed. */
  const freshest = (shots: readonly ShotId[]): ShotId | null => {
    let best: ShotId | null = null;
    let bestAge = -1;
    for (const shot of shots) {
      if (!usable(shot)) continue;
      const last = recent.lastIndexOf(shot);
      const age = last < 0 ? Infinity : recent.length - last;
      if (age > bestAge) { best = shot; bestAge = age; }
    }
    return best;
  };

  if (looking === null) return { shot: inOrder(), why: 'order' };

  if (looking === 'reset') {
    if (usable(HOME)) return { shot: HOME, why: 'reset' };
  } else if (looking !== 'none') {
    const theirs = SHOTS_OF[looking];
    const staying = FAMILY[current] === looking;
    const shot = staying ? freshest(CLOSER[current] ?? theirs) ?? freshest(theirs) : freshest(theirs.slice(0, ARRIVALS)) ?? freshest(theirs);
    if (shot) return { shot, why: staying ? 'stay' : 'toward' };
  }

  // Looking at none of them (or at something there is no shot of just now): everyone.
  return { shot: freshest(SHOTS_OF.wide) ?? inOrder(), why: 'wide' };
}

/** One thing a viewer could be looking at, as the camera on screen sees it. Frame px. */
export interface Seen {
  target: Target;
  x: number;
  y: number;
  /** How big it is on screen. */
  r: number;
  /** False when it is outside the frame (x and y then say which way) or behind the camera. */
  inFrame: boolean;
  /** A place rather than a thing (the table top): counts only when the point is on it and on nothing else. */
  weak?: boolean;
  /**
   * Small, and what everyone looks at while it is there (the visitor). From most shots it is nearer to
   * its neighbours than the tracker can tell apart, so a look at the table around it is a look at it.
   */
  draws?: boolean;
}

export interface Look {
  looking: Looking;
  /** The target the point was loosely near, used to steady a reading that just missed. */
  near: Target | null;
  /** The point just missed the reset dot. */
  nearReset?: boolean;
}

export const EDGE = 0.2; //      share of the frame, on each side, that counts as "looking off that way"
const BEYOND = 0.3; //    and how far outside the frame a reading may still be
/** How far from a thing that draws the eye a look still counts as at it, in units of the tracker's error: against a character, and against the table or nothing. */
const DRAW = 1.3;
const DRAW_TABLE = 2.5;
/** Something on the table at least this big, in units of the tracker's error, can be told from what is beside it. */
const TOLD_APART = 1.25;

/**
 * Which target a gaze point is on. `point`, `seen` and `tolerance` are in px of the film
 * frame, top left origin (the caller projects through the camera that was on screen when
 * the reading was captured). Only "which of a few things, or none" is asked of the tracker,
 * which is why this survives an error of a hundred pixels.
 *
 * In a shot that leaves a target out of frame, looking toward the edge it lies beyond is
 * looking at it. `eyeline` is what the character on screen is looking at: when several
 * targets lie that way, the viewer following the character's eyes gets that one.
 */
export function classify(point: Point, seen: readonly Seen[], frame: { w: number; h: number }, tolerance: number, eyeline: Target | null = null): Look {
  const hit = (by: number): Target | null => {
    let best: Target | null = null;
    let bestScore = 1;
    for (const s of seen) {
      if (!s.inFrame || s.weak) continue;
      const score = Math.hypot(point.x - s.x, point.y - s.y) / (s.r + by * (s.draws ? DRAW : 1));
      if (score <= bestScore) { best = s.target; bestScore = score; }
    }
    return best;
  };
  const exact = hit(tolerance);
  const off = (s: Seen) => Math.hypot(point.x - s.x, point.y - s.y);
  const places = seen.filter(s => s.weak && s.inFrame && off(s) <= s.r);
  // A place that fills the frame is behind everything in it, so a look off past the edge comes before it.
  const place = places.find(s => s.r < frame.h / 2);
  const drawn = seen.find(s => s.draws && s.inFrame);
  if (drawn && (exact === 'prop' || (exact === null && place))) {
    // On the table, with the visitor out on it: it is the visitor they are after, unless they are
    // squarely on something else in a shot close enough to tell the two apart.
    const onIt = seen.some(s => s.target === 'prop' && !s.weak && s.inFrame && s.r > tolerance * TOLD_APART && off(s) <= s.r);
    if (!onIt && (place || off(drawn) <= drawn.r + tolerance * DRAW_TABLE)) return { looking: drawn.target, near: drawn.target };
  }
  if (exact) return { looking: exact, near: exact };
  // On none of the things, but on a place: no allowance for error here, or the place would swallow the room.
  if (place) return { looking: place.target, near: place.target };

  const u = point.x / frame.w;
  const v = point.y / frame.h;
  if (u > -BEYOND && u < 1 + BEYOND && v > -BEYOND && v < 1 + BEYOND) {
    const visible = new Set(seen.filter(s => s.inFrame && !s.weak).map(s => s.target));
    const beyond = seen.filter(s => !s.inFrame && !s.weak && !visible.has(s.target) && Number.isFinite(s.x));
    let best: Target | null = null;
    let bestOver = Infinity;
    for (const s of beyond) {
      const su = s.x / frame.w;
      const sv = s.y / frame.h;
      // How far outside the frame it is, and on which side.
      const over = Math.max(-su, su - 1, -sv, sv - 1);
      const side = over === -su ? u < EDGE : over === su - 1 ? u > 1 - EDGE : over === -sv ? v < EDGE : v > 1 - EDGE;
      if (!side) continue;
      if (s.target === eyeline) { best = s.target; break; }
      if (over < bestOver) { best = s.target; bestOver = over; }
    }
    // Off toward the table, with the visitor out there on it: the same as on it.
    if (best === 'prop') best = beyond.find(s => s.draws)?.target ?? best;
    if (best) return { looking: best, near: best };
  }
  if (drawn && off(drawn) <= drawn.r + tolerance * DRAW_TABLE) return { looking: drawn.target, near: drawn.target };
  if (places[0]) return { looking: places[0].target, near: places[0].target };
  return { looking: 'none', near: hit(tolerance * 1.6) };
}

export interface CutRecord {
  /** Film time of the cut, seconds. */
  t: number;
  shot: ShotId;
  from: ShotId;
  /** What the viewer was looking at; null when the cut followed the director's order. */
  looking: Looking | null;
  why: Why;
  /** Index into `blinks` of the blink that made it. Null when looking up made it, with no blink. */
  blink: number | null;
}

export interface BlinkRecord {
  /** Film time of the onset, seconds. */
  t: number;
  /** 'long' = the eyes stayed shut past the limit, so it was not a blink. 'double' = half of a double blink, and not the half that cut. */
  outcome: 'cut' | 'too-soon' | 'long' | 'double';
  /** Capture time of the frame where the eyes closed, page clock ms. */
  onsetMs: number;
  /** When the page heard about it. */
  heardMs: number;
  /** When the new shot had been drawn. Null when this blink made no cut. */
  swapMs: number | null;
  /** Start of the first display frame after the draw. */
  frameMs: number | null;
  /** Capture time of the frame where the eyes reopened. Null until they do. */
  endMs: number | null;
  durationMs: number | null;
}

export interface EditorOptions {
  /** No cut within this long of the previous one. Just past a double blink, so a quick second blink is never lost; by then the eyes have been read on the new shot. */
  minGapMs?: number;
  /** A closure longer than this is "eyes closed", not a blink. A blink made on purpose can take well over half a second. */
  longClosureMs?: number;
  /** A gaze reading older than this at the blink is too old to choose a shot. */
  gazeWindowMs?: number;
  /** Two blinks whose onsets are this close together are one double blink. */
  doubleMs?: number;
}

export class Editor {
  shot: ShotId = 'master';
  readonly cuts: CutRecord[] = [];
  readonly blinks: BlinkRecord[] = [];
  readonly minGapMs: number;
  readonly longClosureMs: number;
  readonly gazeWindowMs: number;
  readonly doubleMs: number;
  private looks: { look: Look; t: number }[] = [];
  private lastCutMs = -Infinity;
  /** Which shot was on screen from when, so a late gaze reading is read against the right one. */
  private shown: { ms: number; shot: ShotId }[] = [];
  private open: { index: number; cut: CutRecord | null; previousShot: ShotId; previousCutMs: number } | null = null;
  /** The newest blink, as the possible first half of a double one. */
  private first: { index: number; cut: CutRecord | null; previousShot: ShotId; previousCutMs: number } | null = null;

  constructor(options: EditorOptions = {}) {
    this.minGapMs = options.minGapMs ?? 700;
    this.longClosureMs = options.longClosureMs ?? 900;
    this.gazeWindowMs = options.gazeWindowMs ?? 1000;
    this.doubleMs = options.doubleMs ?? 650;
  }

  /** The film starts: its first frame counts as a cut for the minimum gap. */
  begin(nowMs: number, shot: ShotId = 'master'): void {
    this.shot = shot;
    this.cuts.length = 0;
    this.blinks.length = 0;
    this.looks = [];
    this.open = null;
    this.first = null;
    this.lastCutMs = nowMs;
    this.shown = [{ ms: nowMs, shot }];
  }

  /** The shot that was on screen at a past moment (for a gaze reading captured then). */
  shotShownAt(ms: number): ShotId {
    for (let i = this.shown.length - 1; i >= 0; i--) if (this.shown[i]!.ms <= ms) return this.shown[i]!.shot;
    return this.shown[0]?.shot ?? this.shot;
  }

  /** A calibrated gaze reading, already classified against the shot it was captured on. */
  noteGaze(look: Look, captureMs: number): void {
    this.looks.push({ look, t: captureMs });
    if (this.looks.length > 8) this.looks.shift();
  }

  /**
   * What the viewer was looking at just before `nowMs`, from the last reading or two.
   * Readings from before the last cut were of another shot and do not count.
   * Null when there is no recent reading: the caller falls back to the director's order.
   */
  lookingAt(nowMs: number): Looking | null {
    const recent = this.looks.filter(l => l.t >= nowMs - this.gazeWindowMs && l.t >= this.lastCutMs && l.t <= nowMs);
    const last = recent[recent.length - 1];
    if (!last) return null;
    const before = recent[recent.length - 2];
    // One reading that just missed something the one before it was on: still on it.
    if (last.look.looking === 'none' && last.look.near && before?.look.looking === last.look.near) return last.look.near;
    // Nor does one reading that just missed the strip above the film bring the eyes back down from it.
    if (last.look.nearReset && before?.look.looking === 'reset') return 'reset';
    return last.look.looking;
  }

  /** False for a moment after each cut (and after the film starts): a blink then does not cut. */
  canCut(nowMs: number): boolean {
    return nowMs - this.lastCutMs >= this.minGapMs;
  }

  /** What a blink at `nowMs` would cut to. `blinkStart` asks this too, so what is shown as next is what comes next. */
  choose(nowMs: number, coverage: Coverage): Choice & { looking: Looking | null } {
    const looking = this.lookingAt(nowMs);
    return { ...nextShot(this.shot, looking, coverage, this.shown.map(s => s.shot)), looking };
  }

  /**
   * The eyes closed. Returns the new shot when this blink cuts, null when it does not.
   * The caller draws the new shot at once and then calls `noteSwap`.
   */
  blinkStart(nowMs: number, filmT: number, coverage: Coverage, onsetMs = nowMs, steer: Steer = choice => choice): ShotId | null {
    // A second "start" with no "end" between them: treat the first as over.
    if (this.open) this.open = null;
    const record: BlinkRecord = { t: filmT, outcome: 'too-soon', onsetMs, heardMs: nowMs, swapMs: null, frameMs: null, endMs: null, durationMs: null };
    const index = this.blinks.push(record) - 1;
    if (this.isSecond(onsetMs)) return this.doubleBlink(record, index, nowMs, coverage);
    const choice = this.canCut(nowMs) ? steer(this.choose(nowMs, coverage), nowMs) : null;
    if (!choice) {
      this.first = this.open = { index, cut: null, previousShot: this.shot, previousCutMs: this.lastCutMs };
      return null;
    }
    const from = this.shot;
    const { shot, why, looking } = choice;
    const cut: CutRecord = { t: filmT, shot, from, looking, why, blink: index };
    this.first = this.open = { index, cut, previousShot: from, previousCutMs: this.lastCutMs };
    this.cuts.push(cut);
    record.outcome = 'cut';
    this.shot = shot;
    this.lastCutMs = nowMs;
    this.shown.push({ ms: nowMs, shot });
    if (this.shown.length > 12) this.shown.shift();
    return shot;
  }

  /** The newest blink no longer counts as the possible first half of a double one. */
  forgetBlink(): void {
    this.first = null;
  }

  /** Whether a blink starting now is the second half of a double blink. */
  private isSecond(onsetMs: number): boolean {
    const { first } = this;
    if (!first) return false;
    const record = this.blinks[first.index]!;
    return onsetMs - record.onsetMs <= this.doubleMs && record.outcome !== 'long' &&
      // Nothing else may have cut in between (looking up can).
      (first.cut === null || this.cuts[this.cuts.length - 1] === first.cut);
  }

  /**
   * Two quick blinks: the wide shot. The first one has already cut, because nobody could know a
   * second was coming; that shot was up for a few tenths of a second and is taken out of the
   * film, which goes straight from the shot before it to the wide one.
   */
  private doubleBlink(record: BlinkRecord, index: number, nowMs: number, coverage: Coverage): ShotId | null {
    const first = this.first!;
    this.first = null;
    this.blinks[first.index]!.outcome = 'double';
    record.outcome = 'double';
    if (first.cut) this.cuts.pop();
    const from = first.cut ? first.previousShot : this.shot;
    let cut: CutRecord | null = null;
    if (from !== HOME && coverage.shots.has(HOME)) {
      cut = { t: record.t, shot: HOME, from, looking: 'reset', why: 'reset', blink: index };
      this.cuts.push(cut);
      record.outcome = 'cut';
    }
    // Shut for too long after all, and the film goes back to the shot before both blinks.
    this.open = { index, cut, previousShot: from, previousCutMs: first.previousCutMs };
    const to = cut ? HOME : from;
    if (to === this.shot) return null;
    this.shot = to;
    this.lastCutMs = nowMs;
    this.shown.push({ ms: nowMs, shot: to });
    if (this.shown.length > 12) this.shown.shift();
    return to;
  }

  /**
   * The viewer looked up out of the film: back to the wide shot, with no blink. It does not wait
   * out the gap after the last cut, because it is how to get out of a shot nobody wanted. While
   * the eyes are shut it does nothing: that cut may yet be taken back. Returns the shot, or null.
   */
  goHome(nowMs: number, filmT: number, coverage: Coverage): ShotId | null {
    if (this.open || this.shot === HOME || !coverage.shots.has(HOME)) return null;
    this.cuts.push({ t: filmT, shot: HOME, from: this.shot, looking: 'reset', why: 'reset', blink: null });
    this.shot = HOME;
    this.lastCutMs = nowMs;
    this.shown.push({ ms: nowMs, shot: HOME });
    if (this.shown.length > 12) this.shown.shift();
    return HOME;
  }

  /** The new shot is on the canvas (`drawnMs`), and later the display frame that shows it began (`frameMs`). */
  noteSwap(blinkIndex: number, drawnMs: number | null, frameMs: number | null = null): void {
    const record = this.blinks[blinkIndex];
    if (!record) return;
    if (drawnMs !== null) record.swapMs = drawnMs;
    if (frameMs !== null) record.frameMs = frameMs;
  }

  /**
   * Call every frame. When the eyes have stayed shut past the limit, the cut their closing
   * made is undone while they are still shut. Returns the shot to go back to, or null.
   */
  update(nowMs: number): ShotId | null {
    const open = this.open;
    if (!open) return null;
    const record = this.blinks[open.index]!;
    // From when the page heard of it: the reopening will be heard of just as late.
    if (nowMs - record.heardMs < this.longClosureMs) return null;
    return this.strike(nowMs);
  }

  /** The eyes reopened. Returns a shot only if a long closure had not been undone yet. */
  blinkEnd(nowMs: number, durationMs?: number, endMs = nowMs): ShotId | null {
    const open = this.open;
    if (!open) return null;
    const record = this.blinks[open.index]!;
    record.endMs = endMs;
    record.durationMs = durationMs ?? endMs - record.onsetMs;
    const restored = record.durationMs >= this.longClosureMs ? this.strike(nowMs) : null;
    this.open = null;
    return restored;
  }

  /** The newest blink still waiting for its eyes to open, if any. */
  get openBlink(): number | null {
    return this.open?.index ?? null;
  }

  private strike(nowMs: number): ShotId | null {
    const open = this.open;
    if (!open) return null;
    const record = this.blinks[open.index]!;
    if (record.outcome === 'long') return null;
    record.outcome = 'long';
    if (!open.cut) return null;
    const at = this.cuts.indexOf(open.cut);
    if (at >= 0) this.cuts.splice(at, 1);
    open.cut = null;
    this.shot = open.previousShot;
    this.lastCutMs = open.previousCutMs;
    this.shown.push({ ms: nowMs, shot: this.shot });
    return this.shot;
  }
}

/** The shot a cut list shows at film time `t`. This is all a replay needs. */
export function shotAt(cuts: readonly CutRecord[], t: number, first: ShotId = 'master'): ShotId {
  let shot = first;
  for (const cut of cuts) {
    if (cut.t > t) break;
    shot = cut.shot;
  }
  return shot;
}

export interface Segment { shot: ShotId; from: number; to: number }

export function segments(cuts: readonly CutRecord[], duration: number, first: ShotId = 'master'): Segment[] {
  const out: Segment[] = [];
  let shot = first;
  let from = 0;
  for (const cut of cuts) {
    if (cut.t >= duration) break;
    out.push({ shot, from, to: cut.t });
    shot = cut.shot;
    from = cut.t;
  }
  out.push({ shot, from, to: duration });
  return out;
}

export interface CutSummary {
  cuts: number;
  blinks: number;
  /** Blinks that came too soon after a cut to make another. */
  tooSoon: number;
  /** Closures that were too long to be blinks. */
  long: number;
  averageShotS: number;
  longest: Segment;
  /** Cuts whose shot came from where the viewer was looking, not from the director's order. */
  gazeChosen: number;
  /** Of the cuts whose blink has ended: how many were on the canvas before the eyes reopened. */
  swappedInTime: number;
  timed: number;
  /** Median ms from hearing of the blink to the new shot being drawn. */
  medianSwapMs: number | null;
  /** Median ms from the blink's camera frame to the new shot being drawn. */
  medianFromCaptureMs: number | null;
}

const middle = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

export function summarise(cuts: readonly CutRecord[], blinks: readonly BlinkRecord[], duration: number): CutSummary {
  const parts = segments(cuts, duration);
  const longest = parts.reduce((best, part) => (part.to - part.from > best.to - best.from ? part : best), parts[0]!);
  const made = blinks.filter(b => b.outcome === 'cut' && b.swapMs !== null);
  const timed = made.filter(b => b.endMs !== null);
  return {
    cuts: cuts.length,
    blinks: blinks.filter(b => b.outcome !== 'long').length,
    tooSoon: blinks.filter(b => b.outcome === 'too-soon').length,
    long: blinks.filter(b => b.outcome === 'long').length,
    averageShotS: duration / parts.length,
    longest,
    gazeChosen: cuts.filter(c => c.looking !== null && c.why !== 'reset').length,
    swappedInTime: timed.filter(b => b.swapMs! < b.endMs!).length,
    timed: timed.length,
    medianSwapMs: middle(made.map(b => b.swapMs! - b.heardMs)),
    medianFromCaptureMs: middle(made.map(b => b.swapMs! - b.onsetMs)),
  };
}
