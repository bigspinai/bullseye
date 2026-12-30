// The night itself: two visitors, one viewer, 45 seconds. No drawing, no sound, no clock of its own.
// Feed it what the tracker says and when it arrived; it moves in fixed 10 ms steps, so the same seed and
// the same inputs give the same night at any frame rate. Bots, tests and the scene all run this code.
//
// The promises it keeps, each with a test:
//  - What you watch comes no nearer: only while it is unwatched or your eyes are shut.
//  - Hold your eyes on one until its ring closes, and it falls back at once. A ring closes only on a reading that
//    says you were still looking when it did.
//  - Every blink brings everyone one place nearer. What is drawn is what is counted: there is nothing in between.
//  - Nothing you are watching can get in. A blink never lets in the one you were watching.
//  - Nobody gets in without 2.5 s at the edge first (fingers round the frame, palms on the glass).
//  - A reading still on its way can save you: an entry waits for one taken after the moment it happened.
//  - When your face is lost, the night stops and goes back to the moment it was last seen.
import { median, seededRandom } from '../_demo-app/shared/filters';
import type { BlinkEvent, EyesMoved, GazeGap, GazeSample, HeadPose } from '../_demo-app/shared/tracker-adapter';
import { Presence, type Lost } from './presence';
import {
  along, AT_THE_EDGE, BACK_GAP_MS, beatAt, BLINK_MAX_MS, BLINK_RATE, BLINK_SCALE, BOLD_S, CONFIRM_MS, DRAIN, FIRST_PLACE, LAST_WARNING_S,
  MOVE_GAP_MS, NEAREST, NIGHT_S, OPENING, OPENING_NEAREST, RECOVER, RETURN_GRACE_S, SECOND_AT, THROUGH, TUNING, USUAL_BLINKS, type Beat, type Level, type Tuning,
} from './tuning';
import { middle, padsFor, sideAt, SIDES, type Pads, type Side, type Vec, type Zones } from './zones';

export const STEP_MS = 10;
/** A longer gap between updates than this is the page standing still, not the night. */
const STALL_MS = 250;

export type Tell =
  /** It came one place nearer: `place` is where it is now. */
  | { kind: 'advance'; side: Side; place: number; blink: boolean }
  /** The ring closed: it falls back this many places, one after another. */
  | { kind: 'driven'; side: Side; place: number; by: number }
  /** It gave up a place, because it had been watched for long enough. */
  | { kind: 'back'; side: Side; place: number }
  /** A blink with it already as near as it can be while you watch it. */
  | { kind: 'stir'; side: Side; place: number }
  /** It has stopped being careful: it keeps coming until it is looked at. */
  | { kind: 'bold'; side: Side; place: number }
  /** First seen. */
  | { kind: 'arrive'; side: Side }
  /** Reached the edge: it could come in next. */
  | { kind: 'signature'; side: Side }
  | { kind: 'beat'; beat: Beat }
  | { kind: 'lost-eyes' } | { kind: 'eyes-back' }
  | { kind: 'entered'; side: Side } | { kind: 'morning' };
export type Told = Tell & { t: number };

export interface Visitor {
  here: boolean;
  /** 0 (far off) to NEAREST, or THROUGH once it is in. What is drawn, and all there is. */
  place: number;
  /** The same as a share of the way in, 0..1. */
  threat: number;
  /** How far it is toward its next place, 0..1. At the nearest place, toward the room. */
  creep: number;
  /** How much is left between it and the room, 1..0, with `creep` counted. The bar on screen. */
  left: number;
  /** How far the ring round its way in has closed, 0..1. */
  charge: number;
  /** Falling back now. */
  driven: boolean;
  /** As far off as it will go for now: there is no ring to close. */
  furthest: boolean;
  /** Coming on faster than usual until it is looked at. */
  bold: boolean;
}

export type Outcome =
  | { kind: 'survived'; t: number }
  | {
      kind: 'lost'; t: number; side: Side;
      /** Seconds since that way in was last watched. */
      awayFor: number;
      /** What the viewer was doing instead. */
      watching: Side | 'shut' | null;
    };

export interface Snapshot {
  t: number;
  beat: Beat;
  door: Visitor;
  window: Visitor;
  watching: Side | null;
  shut: boolean;
  lost: Lost;
  outcome: Outcome | null;
  /** The greater of the two threats. */
  threat: number;
}

/** What the replay strip draws. All in seconds of night. */
export interface NightLog {
  /** What was being watched from each moment on. Taken from when a reading was captured, not when it arrived. */
  looks: { t: number; at: Side | null }[];
  blinks: { t: number; s: number }[];
  threats: { t: number; door: number; window: number }[];
  moves: { t: number; side: Side; place: number }[];
  pauses: { t: number; why: 'face' | 'gaze' }[];
}

type Input =
  | ({ k: 'gaze' } & Pick<GazeSample, 'x' | 'y' | 't' | 'state'>)
  | ({ k: 'gap' } & GazeGap) | ({ k: 'blink' } & BlinkEvent) | { k: 'head'; t: number } | ({ k: 'moved' } & EyesMoved)
  | { k: 'zones'; zones: Zones; accuracyPx: number } | { k: 'stall'; ms: number } | { k: 'frame'; ms: number };
export type LoggedInput = Input & { at: number };

/** Where everyone stands as the night begins, what is being watched, and how far each ring has closed. */
export interface Start {
  look: Side | null;
  beings: Record<Side, { here: boolean; place: number; creep: number; charge: number; back: number }>;
}

export interface NightOptions {
  level: Level;
  seed: number;
  zones: Zones;
  accuracyPx: number;
  now: number;
  /** True on a camera: head positions stop while the eyes are shut. */
  headNeedsOpenEyes?: boolean;
  /** The story's opening: nobody comes unless brought, nobody gets in, and it never ends by itself. */
  opening?: boolean;
  /** Go on from where the opening left everyone. Without it, they come at the start of the night. */
  start?: Start;
  /** For tests and tuning. */
  tuning?: Tuning;
}

interface Being {
  side: Side;
  here: boolean;
  place: number;
  bold: boolean;
  boldFrom: number;
  /** How far it is toward its next place, 0..1. Undone bit by bit while it is looked at. */
  creep: number;
  /** The same, gained while the eyes had jumped and nothing said where to. */
  unseen: number;
  /** How far the ring round its way in has closed, 0..1, and the wall time at which it did. */
  charge: number;
  closedAt: number;
  /** Places it still has to fall back. */
  back: number;
  /** Seconds since it was last watched. */
  aloneS: number;
  /** Wall time of its last change of place. */
  movedAt: number;
  /** Night time at which it reached the edge. */
  edgeT: number;
  /** Set when it is about to come in: the wall time of that moment. */
  enteringAt: number | null;
  lastWatchedT: number;
}

interface Moment { wall: number; t: number; beings: Record<Side, Being>; look: Side | null }

export class Night {
  t = 0;
  outcome: Outcome | null = null;
  readonly log: NightLog = { looks: [{ t: 0, at: null }], blinks: [], threats: [], moves: [], pauses: [] };
  readonly inputs: LoggedInput[] = [];
  readonly tuning: Tuning;
  pads: Pads;
  private zones: Zones;
  private readonly random: () => number;
  private readonly presence: Presence;
  private readonly beings: Record<Side, Being>;
  private clock: number;
  /** The latest waits between two updates, ms. */
  private readonly frames: number[] = [];
  private queue: LoggedInput[] = [];
  private told: Told[] = [];
  private look: Side | null = null;
  /** Capture time of the latest gaze reading, whatever it said. */
  private readingT = -Infinity;
  /** The eyes have jumped and no reading has said where to. */
  private unsure: { since: number; cueT: number } | null = null;
  /** Capture time of the first jump of the eyes since the last reading. */
  private jumpT: number | null = null;
  private blinkOpenedAt = -Infinity;
  private backScale = 1;
  private shutLogged = false;
  private holdUntilT = 0;
  private history: Moment[] = [];
  private beat: Beat = 'both';
  /** How near anyone can come. */
  private readonly nearest: number;
  /** Nobody comes on by themselves and nobody can be driven back: only blinks move anyone. For the opening. */
  calm = false;
  /** Set while the viewer has been asked to look at one of them. */
  asking: Side | null = null;
  /** Readings taken while asked to look at each way in: how far from its middle they fell. For the camera report. */
  readonly checks: Record<Side, Vec[]> = { door: [], window: [] };

  constructor(readonly options: NightOptions) {
    this.tuning = options.tuning ?? (options.opening ? OPENING : TUNING[options.level]);
    this.nearest = options.opening ? OPENING_NEAREST : NEAREST;
    this.random = seededRandom(options.seed);
    this.clock = options.now;
    this.zones = options.zones;
    this.pads = padsFor(options.zones, options.accuracyPx);
    this.presence = new Presence(options.now, options.headNeedsOpenEyes);
    const being = (side: Side): Being => ({
      side, here: false, place: 0, bold: false, boldFrom: 0, creep: 0, unseen: 0, charge: 0, closedAt: Infinity, back: 0, aloneS: 0, movedAt: -Infinity, edgeT: Infinity,
      enteringAt: null, lastWatchedT: 0,
    });
    this.beings = { door: being('door'), window: being('window') };
    const { start } = options;
    if (start) {
      this.look = start.look;
      this.log.looks[0]!.at = start.look;
      for (const side of SIDES) {
        const from = start.beings[side];
        if (!from.here) continue;
        Object.assign(this.beings[side], from);
        this.log.moves.push({ t: 0, side, place: from.place });
      }
    }
  }

  // ---- inputs: everything is queued with its arrival time and handled in the step it belongs to --------

  private push(input: Input, at: number): void {
    const entry = { ...input, at };
    this.queue.push(entry);
    this.inputs.push(entry);
  }
  onGaze(s: Pick<GazeSample, 'x' | 'y' | 't' | 'state'>, at: number): void {
    this.push({ k: 'gaze', x: s.x, y: s.y, t: s.t, state: s.state }, at);
  }
  onGap(g: GazeGap, at: number): void { this.push({ k: 'gap', t: g.t, reason: g.reason }, at); }
  onBlink(e: BlinkEvent, at: number): void { this.push({ k: 'blink', ...e }, at); }
  onHead(e: Pick<HeadPose, 't'>, at: number): void { this.push({ k: 'head', t: e.t }, at); }
  onEyesMoved(e: EyesMoved, at: number): void { this.push({ k: 'moved', t: e.t }, at); }
  setZones(zones: Zones, accuracyPx: number, at: number): void { this.push({ k: 'zones', zones, accuracyPx }, at); }

  /** Play a night's inputs again, exactly. */
  static replay(options: NightOptions, inputs: readonly LoggedInput[], until: number): Night {
    const night = new Night(options);
    night.queue = [...inputs];
    night.advanceTo(until);
    return night;
  }

  update(now: number): void {
    const wait = now - this.clock;
    this.frames.push(wait);
    if (this.frames.length > 9) this.frames.shift();
    const usual = this.frames.length < 5 ? 0 : median(this.frames);
    // To the nearest 50 ms, so that it is noted once and not at every frame.
    const slow = usual > 100 ? Math.round(usual / 50) * 50 : 0;
    if (slow !== this.presence.frameMs) this.ahead({ k: 'frame', ms: slow });
    // Only a wait far longer than usual is a gap. On a computer where every frame is slow, the night still has to run.
    if (wait > Math.max(STALL_MS, 3 * usual)) {
      this.ahead({ k: 'stall', ms: Math.floor((wait - STEP_MS * 2) / STEP_MS) * STEP_MS });
    }
    this.advanceTo(now);
  }

  /** Taken before the readings that came in since the last update: after them, the clock would play through a gap to reach them. */
  private ahead(input: Input): void {
    const entry = { ...input, at: this.clock + STEP_MS / 2 };
    this.inputs.splice(this.inputs.length - this.queue.length, 0, entry);
    this.queue.unshift(entry);
  }

  private advanceTo(now: number): void {
    while (this.clock + STEP_MS <= now) {
      this.clock += STEP_MS;
      let taken = 0;
      while (taken < this.queue.length && this.queue[taken]!.at <= this.clock) this.take(this.queue[taken++]!);
      if (taken) this.queue.splice(0, taken);
      this.step();
    }
  }

  private take(e: LoggedInput): void {
    switch (e.k) {
      case 'zones':
        this.zones = e.zones;
        this.pads = padsFor(e.zones, e.accuracyPx);
        break;
      case 'stall':
        this.clock += e.ms;
        this.presence.shift(e.ms);
        if (this.unsure) this.unsure.since += e.ms;
        for (const m of this.history) m.wall += e.ms;
        for (const b of Object.values(this.beings)) {
          if (b.enteringAt !== null) b.enteringAt += e.ms;
          b.closedAt += e.ms;
        }
        break;
      case 'frame': this.presence.frameMs = e.ms; break;
      case 'head': this.presence.onHead(e); break;
      case 'gap': this.presence.onGap(e); break;
      case 'moved':
        this.presence.onEyesMoved(e);
        if (!this.presence.shut) {
          this.unsure = { since: this.clock, cueT: e.t };
          this.jumpT ??= e.t;
        }
        break;
      case 'blink': this.takeBlink(e); break;
      case 'gaze': this.takeGaze(e); break;
    }
  }

  private takeGaze(e: Extract<Input, { k: 'gaze' }>): void {
    if (e.state !== 'calibrated') return;
    this.presence.onGaze(e);
    // Half-shut eyes read as looking down: a reading taken just around a blink says nothing about where.
    const shutSince = this.presence.shutSince;
    if ((shutSince !== null && e.t > shutSince - 40) || Math.abs(e.t - this.blinkOpenedAt) < 50) return;
    if (e.t <= this.readingT) return;
    // If this reading says something new, the eyes moved somewhere between the last one and this: when they
    // were seen to jump, if they were, or else half way.
    const jumped = this.jumpT !== null && this.jumpT > this.readingT && this.jumpT <= e.t;
    const leftT = jumped ? this.jumpT! : Math.max(e.t - 150, (this.readingT + e.t) / 2);
    if (this.jumpT !== null && this.jumpT <= e.t) this.jumpT = null;
    this.readingT = e.t;
    if (this.unsure && e.t >= this.unsure.cueT - 30) this.unsure = null;
    const at = sideAt(e, this.zones, this.pads, this.look);
    if (at && this.asking === at) {
      const m = middle(this.zones[at]);
      this.checks[at].push({ x: e.x - m.x, y: e.y - m.y });
    }
    if (at !== this.look) {
      this.settleLag(at, this.since(leftT), this.since((leftT + e.t) / 2));
      this.look = at;
      const last = this.log.looks[this.log.looks.length - 1]!;
      if (!this.presence.lost) this.log.looks.push({ t: Math.max(last.t, this.nightTime(e.t)), at });
    }
  }

  /**
   * This reading is old: the eyes had already moved when it was taken. What was counted since then is put
   * right, so a slow tracker neither gives watching away nor takes it.
   */
  private settleLag(to: Side | null, late: number, here: number): void {
    const { hold } = this.tuning;
    const left = this.look && this.beings[this.look];
    if (left && left.here) {
      left.charge = Math.max(0, left.charge - (late * (1 + DRAIN)) / hold);
      left.closedAt = Infinity;
      left.aloneS = late;
      // It has been coming on since then. It takes no step before the next moment, so none is seen.
      if (!left.back && !this.calm) left.creep = Math.min(0.99, left.creep + late * this.pace(left, this.furthest()));
    }
    const seen = to && this.beings[to];
    if (seen && seen.here && !seen.back && !this.calm && !this.atFurthest(seen)) seen.charge = Math.min(1, seen.charge + here / hold);
  }

  /** Seconds from a capture time to now, within reason. */
  private since(t: number): number {
    return Math.min(0.7, Math.max(0, (this.clock - t) / 1000));
  }

  private takeBlink(e: BlinkEvent): void {
    this.presence.onBlink(e);
    if (e.phase === 'end') {
      this.blinkOpenedAt = e.t;
      const last = this.log.blinks[this.log.blinks.length - 1];
      if (this.shutLogged && last) last.s = (e.durationMs ?? 0) / 1000;
      this.shutLogged = false;
      return;
    }
    if (this.outcome || this.presence.lost) return;
    this.shutLogged = true;
    this.log.blinks.push({ t: this.t, s: 0 });
    // At the raw onset, so it happens behind shut lids. One place each, whoever is being watched.
    for (const being of Object.values(this.beings)) {
      if (!being.here) continue;
      if (being.place < this.nearest) this.nearer(being, true);
      else {
        this.tell({ kind: 'stir', side: being.side, place: being.place });
        // As near as it can be, and nobody looking: the next place is in the room.
        if (being.side !== this.look) being.creep = 1;
      }
    }
  }

  // ---- one step ---------------------------------------------------------------------------------------

  private step(): void {
    if (this.outcome) return;
    const before = this.presence.lost;
    const lost = this.presence.update(this.clock);
    if (lost && !before) this.rewindTo(this.presence.lostFrom, lost);
    if (lost) return;
    if (before) {
      this.holdUntilT = this.t + RETURN_GRACE_S;
      this.unsure = null;
      // Where the eyes came back to was read during the pause, when nothing is logged.
      if (this.log.looks[this.log.looks.length - 1]!.at !== this.look) this.log.looks.push({ t: this.t, at: this.look });
      this.tell({ kind: 'eyes-back' });
    }

    const dt = STEP_MS / 1000;
    this.t += dt;
    if (this.unsure && this.clock - this.unsure.since > 700) this.unsure = null;
    this.beats();
    // Measured at the start, then left alone.
    if (this.t <= BLINK_RATE.until) {
      const w = BLINK_RATE.priorSeconds;
      const perMinute = ((this.log.blinks.length + (USUAL_BLINKS / 60) * w) / (this.t + w)) * 60;
      this.backScale = Math.min(BLINK_SCALE.max, Math.max(BLINK_SCALE.min, 1 + BLINK_SCALE.slope * (perMinute / USUAL_BLINKS - 1)));
    }

    const shutSince = this.presence.shutSince;
    const shut = shutSince !== null;
    const longShut = shut && this.clock - shutSince > BLINK_MAX_MS;
    const held = this.t < this.holdUntilT;
    for (const being of Object.values(this.beings)) {
      const watched = being.side === this.look && !longShut;
      if (watched && !shut) being.lastWatchedT = this.t;
      if (!being.here) continue;
      // Falling back, watched or not, until it has gone as far as it was driven.
      if (longShut) being.back = 0;
      if (being.back > 0) {
        if (watched) this.hush(being, dt);
        if (this.atFurthest(being)) being.back = 0;
        else if (!shut && this.clock - being.movedAt >= BACK_GAP_MS) this.further(being);
        continue;
      }
      if (watched) {
        this.hush(being, dt);
        // An ordinary blink neither empties the ring nor fills it.
        if (shut || this.calm) continue;
        if (this.atFurthest(being)) {
          being.charge = 0;
          being.closedAt = Infinity;
          continue;
        }
        being.charge = Math.min(1, being.charge + dt / this.tuning.hold);
        if (being.charge < 1) continue;
        if (being.closedAt === Infinity) being.closedAt = this.clock;
        // The look has to have been held: only a reading taken since the ring closed can say so.
        if (this.readingT >= being.closedAt) this.drive(being);
        continue;
      }
      being.closedAt = Infinity;
      // While nothing says where the eyes went, the ring waits.
      if (!this.unsure && !(shut && !longShut)) being.charge = Math.max(0, being.charge - (DRAIN * dt) / this.tuning.hold);
      if (held || this.calm || (shut && !longShut)) continue;
      being.aloneS += dt;
      const floor = this.furthest();
      const rate = this.pace(being, floor);
      // The eyes have jumped and nothing says where to: nobody moves until that is known.
      if (this.unsure) {
        being.unseen += rate * dt;
        continue;
      }
      being.creep += being.unseen;
      being.unseen = 0;
      if (!being.bold && this.random() < along(this.tuning.boldness, this.t) * dt) {
        being.bold = true;
        being.boldFrom = this.t;
        this.tell({ kind: 'bold', side: being.side, place: being.place });
      }
      if (this.t - being.boldFrom > BOLD_S) being.bold = false;
      being.creep = Math.min(2.5, being.creep + rate * dt);
      if (being.creep >= 1) {
        if (being.place < this.nearest) {
          if (this.clock - being.movedAt >= MOVE_GAP_MS) this.nearer(being, false);
        } else if (!this.options.opening && this.t - being.edgeT >= LAST_WARNING_S) this.maybeEnter(being);
      }
      if (this.outcome) return;
    }

    if (Math.round(this.t * 100) % 25 === 0) {
      this.log.threats.push({ t: this.t, door: this.beings.door.here ? this.beings.door.place / NEAREST : 0, window: this.beings.window.here ? this.beings.window.place / NEAREST : 0 });
    }
    if (Math.round(this.t * 100) % 5 === 0) this.remember();
    if (this.t >= NIGHT_S && !this.options.opening) {
      this.outcome = { kind: 'survived', t: NIGHT_S };
      this.tell({ kind: 'morning' });
    }
  }

  /** The furthest off anyone can be driven at this time of night. */
  private furthest(): number { return Math.round(along(this.tuning.floor, this.t)); }
  private atFurthest(being: Being): boolean { return being.place <= this.furthest(); }

  /** What being looked at does at once: it is no longer coming. */
  private hush(being: Being, dt: number): void {
    being.aloneS = being.unseen = 0;
    being.bold = false;
    being.enteringAt = null;
    // At the edge, a look in time is a full reprieve.
    being.creep = being.place >= AT_THE_EDGE ? 0 : Math.max(0, Math.min(0.99, being.creep) - RECOVER * dt);
  }

  /** The ring has closed. */
  private drive(being: Being): void {
    being.back = this.drivenBy;
    being.charge = 0;
    being.closedAt = Infinity;
    this.tell({ kind: 'driven', side: being.side, place: being.place, by: Math.min(being.back, being.place - this.furthest()) });
  }

  /** Places a second for one that is coming on unwatched. */
  private pace(being: Being, floor: number): number {
    const rate = along(this.tuning.advance, this.t) * along(this.tuning.alone, being.aloneS);
    return Math.max(rate, being.bold ? this.tuning.boldRate : 0, being.place < floor ? 1.2 : 0);
  }

  private beats(): void {
    if (this.options.opening) return;
    const { beat } = beatAt(this.t);
    if (beat !== this.beat) {
      this.beat = beat;
      this.tell({ kind: 'beat', beat });
    }
    // Someone is standing in the corridor when the light comes up, and the other is moments behind.
    this.bring('door', FIRST_PLACE.door);
    if (this.t >= SECOND_AT) this.bring('window', FIRST_PLACE.window);
  }

  /** Someone comes: only while you are not looking there, or behind a blink. Never out of thin air. */
  bring(side: Side, place: number): void {
    const being = this.beings[side];
    if (being.here) return;
    const seen = this.t > 1 && side === this.look && !this.presence.shut;
    if (seen || (this.unsure && !this.presence.shut)) return;
    being.here = true;
    being.place = place;
    being.movedAt = this.clock;
    this.tell({ kind: 'arrive', side });
    this.log.moves.push({ t: this.t, side, place });
  }

  /** One place nearer. Only ever called while it is unwatched or the eyes are shut. */
  private nearer(being: Being, blink: boolean): void {
    being.place++;
    // A blink takes exactly one place. A step of its own uses up what it had gained, and no more.
    if (!blink) being.creep = Math.max(0, being.creep - 1);
    being.movedAt = this.clock;
    this.log.moves.push({ t: this.t, side: being.side, place: being.place });
    this.tell({ kind: 'advance', side: being.side, place: being.place, blink });
    if (being.place === AT_THE_EDGE) {
      being.edgeT = this.t;
      this.tell({ kind: 'signature', side: being.side });
    }
  }

  /** One place further off, paid for by a closed ring. */
  private further(being: Being): void {
    being.place--;
    being.back--;
    being.movedAt = this.clock;
    if (being.place < AT_THE_EDGE) being.edgeT = Infinity;
    this.log.moves.push({ t: this.t, side: being.side, place: being.place });
    this.tell({ kind: 'back', side: being.side, place: being.place });
  }

  private maybeEnter(being: Being): void {
    being.enteringAt ??= this.clock;
    // The face has to have been there at that moment, and either a reading taken since says you were
    // looking elsewhere, or none has come for long enough. A reading that says you were watching saves you.
    if (this.presence.lastSeen < being.enteringAt) return;
    if (this.readingT < being.enteringAt && this.clock - being.enteringAt < CONFIRM_MS) return;
    being.place = THROUGH;
    this.log.moves.push({ t: this.t, side: being.side, place: THROUGH });
    this.outcome = {
      kind: 'lost', t: this.t, side: being.side, awayFor: this.t - this.lastWatched(being.side),
      watching: this.presence.shut ? 'shut' : this.look,
    };
    this.tell({ kind: 'entered', side: being.side });
  }

  /** When that side was last watched, from capture times. */
  private lastWatched(side: Side): number {
    if (this.look === side) return this.t;
    const { looks } = this.log;
    for (let i = looks.length - 1; i > 0; i--) if (looks[i - 1]!.at === side) return looks[i]!.t;
    return this.log.moves.find(m => m.side === side)?.t ?? this.t;
  }

  // ---- losing sight of the viewer ---------------------------------------------------------------------

  private remember(): void {
    this.history.push({ wall: this.clock, t: this.t, look: this.look, beings: { door: { ...this.beings.door }, window: { ...this.beings.window } } });
    if (this.history.length > 60) this.history.shift();
  }

  /** Whatever happened after the face was last seen did not happen, including a "blink" that was the face going. */
  private rewindTo(wall: number, why: 'face' | 'gaze'): void {
    const m = [...this.history].reverse().find(h => h.wall <= wall);
    if (m) {
      Object.assign(this.beings.door, m.beings.door);
      Object.assign(this.beings.window, m.beings.window);
      // The clock is not turned back: beats already begun stay begun. Only what they did is undone.
      const from = m.t;
      const { log } = this;
      log.blinks = log.blinks.filter(b => b.t <= from);
      log.moves = log.moves.filter(b => b.t <= from);
      this.shutLogged = false;
    }
    this.history = [];
    this.log.pauses.push({ t: this.t, why });
    this.tell({ kind: 'lost-eyes' });
  }

  /** Night time at a moment on the page's clock. */
  private nightTime(wall: number): number {
    return Math.max(0, this.t - Math.max(0, this.clock - wall) / 1000);
  }

  // ---- output -----------------------------------------------------------------------------------------

  private tell(tell: Tell): void {
    this.told.push({ ...tell, t: this.t });
  }

  /** Everything that happened since the last call. */
  drain(): Told[] {
    const out = this.told;
    this.told = [];
    return out;
  }

  get zonesNow(): Zones { return this.zones; }
  /** Places a closed ring drives one back: more for someone who blinks more. */
  get drivenBy(): number { return Math.max(2, Math.round(this.tuning.back * this.backScale)); }
  get blinksPerMinute(): number { return (this.log.blinks.length / Math.max(1, this.t)) * 60; }

  snapshot(): Snapshot {
    const show = (being: Being): Visitor => {
      const { here, place, bold, charge, back } = being;
      // From the nearest place it also waits out its warning, so the bar runs out only when it can come in.
      const warned = place < NEAREST ? 1 : (this.t - being.edgeT) / LAST_WARNING_S;
      const creep = Math.max(0, Math.min(1, being.creep + being.unseen, warned));
      return {
        here, place, bold, threat: Math.min(1, place / NEAREST), creep, charge, driven: back > 0, furthest: this.atFurthest(being),
        left: here ? Math.max(0, 1 - (place + creep) / THROUGH) : 1,
      };
    };
    const door = show(this.beings.door);
    const window = show(this.beings.window);
    return {
      t: this.options.opening ? 0 : this.t, beat: this.beat, door, window, watching: this.look, shut: this.presence.shut, lost: this.presence.lost,
      outcome: this.outcome, threat: Math.max(door.here ? door.threat : 0, window.here ? window.threat : 0),
    };
  }

  /** For the night that goes on from here. */
  handover(): Start {
    const from = ({ here, place, creep, charge, back }: Being) => ({ here, place, creep, charge, back });
    return { look: this.look, beings: { door: from(this.beings.door), window: from(this.beings.window) } };
  }

  /** Developer aid, for a still of any moment: put the night at a time with each visitor at a place. */
  stage(t: number, door: number, window: number): void {
    this.t = t;
    this.beat = beatAt(t).beat;
    for (const [being, place, from] of [[this.beings.door, door, 0], [this.beings.window, window, SECOND_AT]] as const) {
      being.here = t >= from;
      being.place = place;
      being.edgeT = place >= AT_THE_EDGE ? t : Infinity;
      being.creep = being.unseen = being.charge = being.back = being.aloneS = 0;
      being.closedAt = Infinity;
      being.bold = false;
      being.enteringAt = null;
    }
    this.history = [];
  }
}

export { SIDES };
export type { Side, Zones, Vec };
