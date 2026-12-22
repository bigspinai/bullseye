// The Shy Thing's behaviour, with no drawing and no clock of its own: feed it gaze, blinks
// and time, read back where it is and what it is doing. Everything here is tuned for gaze
// that arrives a few times a second, a quarter of a second late and tens of pixels off.
//
// Two rules it never breaks:
//  - It reacts to being looked at only when a real gaze reading lands on it.
//  - It does not creep while it might be watched. When the eyes jump it stiffens until
//    the next reading says where they landed.
import type { BlinkEvent, EyesMoved, GazeSample } from '../_demo-app/shared/tracker-adapter';

export interface Vec {
  x: number;
  y: number;
}

export interface Spot {
  id: string;
  /** Creature centre when fully hidden behind the object. */
  hide: Vec;
  /** Creature centre when peeking out beside it. */
  peek: Vec;
}

export interface World {
  width: number;
  height: number;
  /** Creature height in px. */
  unit: number;
  spots: Spot[];
  /** Where the creature can stand and berries can lie (centre positions). */
  table: { x0: number; y0: number; x1: number; y1: number };
  /** Gaze at or below this y counts as "on the table" for leaving a berry. */
  tableTop: number;
}

export type ShyState =
  | 'hidden' | 'peeking' | 'noticing' | 'approach' | 'eating' | 'out' | 'retreat' | 'caught' | 'cower'
  | 'trusting' | 'slowblink' | 'await' | 'celebrate';

export interface Berry {
  id: number;
  x: number;
  y: number;
  born: number;
}

export interface Effect {
  kind: 'eep' | 'notice' | 'berry' | 'munch' | 'heart' | 'trill' | 'rustle' | 'puff';
  x: number;
  y: number;
  t: number;
  spot?: number;
}

export type Hint = '' | 'remember' | 'rustle' | 'peek' | 'caught' | 'berry' | 'lookaway' | 'trust' | 'await' | 'hello';

export interface Snapshot {
  state: ShyState;
  trust: number;
  pos: Vec;
  visible: boolean;
  layer: 'behind' | 'front';
  /** -1 when standing; 0..1 through a hop. */
  hopPhase: number;
  facing: 1 | -1;
  /** 0 = eyes open, 1 = closed. Only the slow blink; ordinary blinks are the view's business. */
  lid: number;
  stiff: boolean;
  squash: number;
  wiggle: number;
  mouth: 'none' | 'eep' | 'chew';
  /** Where its pupils point: at a berry it is after, or at the latest real gaze reading. Null when neither. */
  lookAt: Vec | null;
  /** 1 fading to 0 just after it relaxes from a freeze. */
  relief: number;
  /** Head tilt, -1..1: it cocks its head while it waits for your blink. */
  tilt: number;
  /** Eyes squeezed shut in fright, as opposed to closed in contentment. */
  scrunch: boolean;
  /** The berry being eaten and how far through it is, 0..1. */
  eating: { id: number; progress: number } | null;
  berries: readonly Berry[];
  hint: Hint;
}

export const TRUST_MAX = 10;
export const TRUST_FRIEND = 8;

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Hop {
  from: Vec;
  to: Vec;
  t0: number;
  dur: number;
}

export interface BrainOptions {
  accuracyPx: number;
  trust?: number;
  random?: () => number;
  /** True when it starts with trust kept from an earlier visit. */
  remembered?: boolean;
  now: number;
}

export class ShyBrain {
  state: ShyState = 'hidden';
  trust: number;
  pos: Vec;
  berries: Berry[] = [];
  effects: Effect[] = [];
  // History, for hints, tests and the debug line.
  catches = 0;
  eaten = 0;
  exchanges = 0;
  berriesDropped = 0;
  firstPeekAt: number | null = null;
  firstExchangeAt: number | null = null;

  /** Looked-at radius: max(60 px, 1.5 x accuracy). */
  readonly radius: number;
  private readonly accuracy: number;
  private readonly random: () => number;
  private since: number;
  private last: number;
  private spot = 0;
  private hop: Hop | null = null;
  private nextHopAt = 0;
  private facing: 1 | -1 = 1;
  private gaze: (Vec & { t: number; at: number }) | null = null;
  private looked = false;
  private insideCount = 0;
  private stiff: { since: number; cueT: number } | null = null;
  private awayMs = 0;
  private staredMs = 0;
  private peekDelay = 0;
  private stayUntil = 0;
  private visibleMs = 0;
  private target: Vec | null = null;
  private targetBerry: number | null = null;
  private lastBerryAt = -Infinity;
  private lastCatchAt = -Infinity;
  private blinkCooldownUntil = 0;
  private replyDeadline = 0;
  private replySeen = false;
  private celebrateTarget: Vec | null = null;
  private berryId = 0;
  private lookawaySince: number | null = null;
  private readonly startedAt: number;
  private readonly remembered: boolean;
  private peekFullAt = 0;
  private relaxedAt = -Infinity;
  private idleHopAt = 0;
  private glanceUntil = 0;
  private nextGlanceAt = 0;
  private munches = 0;
  private lastCowerAt = -Infinity;
  private cowerHopped = false;

  constructor(private world: World, options: BrainOptions) {
    this.accuracy = options.accuracyPx;
    this.radius = Math.max(60, 1.5 * options.accuracyPx);
    this.trust = clamp(options.trust ?? 0, 0, TRUST_MAX);
    this.random = options.random ?? Math.random;
    this.since = this.last = this.startedAt = options.now;
    this.remembered = options.remembered === true && this.trust >= 1;
    this.spot = Math.floor(this.random() * world.spots.length);
    this.pos = { ...world.spots[this.spot]!.hide };
    this.peekDelay = this.newPeekDelay() * 0.7;
  }

  setWorld(world: World, now: number): void {
    this.world = world;
    this.spot = Math.min(this.spot, world.spots.length - 1);
    this.berries = [];
    this.hop = null;
    this.enter('hidden', now);
    this.pos = { ...world.spots[this.spot]!.hide };
  }

  // ---- inputs ---------------------------------------------------------------------------

  onGaze(sample: GazeSample, now: number): void {
    if (sample.state !== 'calibrated') return;
    const previous = this.gaze;
    this.gaze = { x: sample.x, y: sample.y, t: sample.t, at: now };
    // The reading that follows an eye jump tells us where the eyes landed.
    const wasStiff = this.stiff !== null;
    if (this.stiff && sample.t >= this.stiff.cueT - 30) this.stiff = null;

    if (this.catchable()) {
      const d = dist(this.gaze, this.pos);
      if (d <= this.radius || (this.looked && d <= this.radius * 1.3)) {
        this.looked = true;
        this.insideCount++;
      } else {
        this.looked = false;
        this.insideCount = 0;
      }
      if (this.looked && this.trust < TRUST_FRIEND) {
        // Below trust 6 one reading is enough: a reading is already 200 ms or more of looking.
        const needed = this.trust >= 6 ? 2 : 1;
        if (this.insideCount >= needed) this.getCaught(now);
      }
    } else {
      this.looked = false;
      this.insideCount = 0;
    }
    // The eyes landed somewhere else: it lets its breath out.
    if (wasStiff && !this.stiff && !this.looked && this.state !== 'caught') this.relaxedAt = now;
    if (previous) this.maybeDropBerry(previous, this.gaze, now);
  }

  onEyesMoved(event: EyesMoved, now: number): void {
    if (!this.visible()) return;
    this.stiff = { since: now, cueT: event.t };
  }

  onBlink(event: BlinkEvent, _now: number): void {
    if (event.phase !== 'end' || event.durationMs === undefined) return;
    if (this.state !== 'slowblink' && this.state !== 'await') return;
    // With poor accuracy any blink counts; otherwise it has to be a slow one.
    const needed = this.accuracy > 150 ? 60 : 250;
    const began = event.t - event.durationMs;
    if (event.durationMs >= needed && began >= this.since - 200) this.replySeen = true;
  }

  // ---- time -----------------------------------------------------------------------------

  update(now: number): void {
    const dt = Math.min(100, now - this.last);
    this.last = now;
    if (this.hop && now >= this.hop.t0 + this.hop.dur) {
      this.pos = { ...this.hop.to };
      this.hop = null;
    }
    if (this.stiff && now - this.stiff.since > 700) {
      // No reading came to say where the eyes landed. The last one is from before the jump, so forget it.
      this.stiff = null;
      this.gaze = null;
    }
    if (this.effects.length > 40) this.effects.splice(0, this.effects.length - 40);

    if (this.visible() && this.state !== 'caught' && this.state !== 'cower') {
      this.visibleMs += dt;
      if (this.visibleMs >= 10000) {
        this.visibleMs -= 10000;
        this.gainTrust(0.5, now);
      }
    }
    const sinceState = now - this.since;
    const spot = this.world.spots[this.spot]!;

    switch (this.state) {
      case 'hidden': {
        if (this.hop) break;
        if (this.gazeFresh(now)) {
          if (dist(this.gaze!, spot.peek) >= this.radius * 2) this.awayMs += dt;
          else this.staredMs += dt;
        }
        // Stared at while hidden: slip behind something else and wait there.
        if (this.staredMs > 2500 && this.world.spots.length > 1) {
          this.spot = this.farthestSpotFrom(this.gaze!);
          this.pos = { ...this.world.spots[this.spot]!.hide };
          this.staredMs = 0;
          this.awayMs = 0;
        }
        if (this.awayMs >= this.peekDelay) {
          this.firstPeekAt ??= now;
          this.effects.push({ kind: 'rustle', ...spot.hide, t: now, spot: this.spot });
          const friend = this.trust >= TRUST_FRIEND;
          // A shy thing shows one eye first, and only then the rest of itself.
          this.startHop(friend ? spot.peek : this.oneEyePoint(spot), now, 260);
          this.peekFullAt = friend ? 0 : now + 700 + this.random() * 500 + (now - this.lastCatchAt < 8000 ? 700 : 0);
          this.stayUntil = now + 5000 + this.trust * 700;
          this.enter(friend ? 'trusting' : 'peeking', now);
        }
        break;
      }
      case 'peeking': {
        if (this.hop) break;
        if (this.peekFullAt) {
          // Leans further out only once nothing seems to be looking.
          if (now >= this.peekFullAt && !this.stiff && !this.looked) {
            this.startHop(spot.peek, now, 200);
            this.peekFullAt = 0;
          }
          break;
        }
        if (this.berries.length && sinceState > 500) this.notice(now);
        else if (this.trust >= 3 && sinceState > 2500 && this.unobserved(now)) {
          // Bolder: comes out and settles on the table.
          this.target = this.settlePoint();
          this.targetBerry = null;
          this.enter('approach', now);
        } else if (now > this.stayUntil && !this.looked && !this.stiff) this.duck(now);
        break;
      }
      case 'noticing': {
        if (sinceState > 600) this.enter('approach', now);
        break;
      }
      case 'approach': {
        const berry = this.targetBerry === null ? null : this.berries.find(b => b.id === this.targetBerry);
        if (this.targetBerry !== null && !berry) {
          this.enter(this.trust >= TRUST_FRIEND ? 'trusting' : 'out', now);
          this.stayUntil = now + 3000;
          break;
        }
        const target = berry ?? this.target!;
        if (!this.hop && dist(this.pos, target) < this.world.unit * 0.4) {
          if (berry) this.enter('eating', now);
          else {
            this.stayUntil = now + 4000 + this.trust * 1000;
            this.enter('out', now);
          }
          break;
        }
        // A friend walks over while you watch; a shy thing only moves when you look elsewhere.
        const free = this.trust >= TRUST_FRIEND ? !this.stiff : this.unobserved(now, target);
        this.lookawaySince = free ? null : this.lookawaySince ?? now;
        // Every so often it stops to check on you before going on.
        if (free && !this.hop && now >= this.nextGlanceAt && this.trust < TRUST_FRIEND) {
          this.glanceUntil = now + 420;
          this.nextGlanceAt = now + 1500 + this.random() * 1300;
        }
        if (free && now >= this.glanceUntil) this.stepToward(target, now);
        break;
      }
      case 'eating': {
        // Three bites.
        const bite = Math.min(3, Math.floor(sinceState / 370) + 1);
        if (bite > this.munches) {
          this.munches = bite;
          this.effects.push({ kind: 'munch', x: this.pos.x + (bite % 2 ? 1 : -1) * this.world.unit * 0.55, y: this.pos.y - this.world.unit * 0.35, t: now });
        }
        if (sinceState > 1100) {
          this.munches = 0;
          this.berries = this.berries.filter(b => b.id !== this.targetBerry);
          this.targetBerry = null;
          this.eaten++;
          this.gainTrust(1, now);
          this.stayUntil = now + 4000 + this.trust * 1000;
          this.enter(this.trust >= TRUST_FRIEND ? 'trusting' : 'out', now);
        }
        break;
      }
      case 'out': {
        if (this.berries.length && sinceState > 400) this.notice(now);
        else if (now > this.stayUntil) {
          this.spot = this.nearestSpotTo(this.pos);
          this.enter('retreat', now);
        } else this.fidget(now, this.unobserved(now));
        break;
      }
      case 'retreat': {
        if (this.berries.length) {
          this.notice(now);
          break;
        }
        const home = this.world.spots[this.spot]!;
        if (!this.hop && dist(this.pos, home.peek) < this.world.unit * 0.4) {
          this.duck(now);
          break;
        }
        if (this.unobserved(now, home.peek)) this.stepToward(home.peek, now);
        break;
      }
      case 'caught': {
        // 150 ms frozen, a squash and an "eep", then gone behind the nearest thing.
        if (sinceState < 420) break;
        const home = this.world.spots[this.spot]!;
        if (!this.hop && dist(this.pos, home.hide) < 2) {
          this.effects.push({ kind: 'rustle', ...home.hide, t: now, spot: this.spot });
          this.enterHidden(now, true);
          break;
        }
        if (!this.hop) {
          const d = dist(this.pos, home.hide);
          const step = Math.min(d, this.world.unit * 1.3);
          this.startHop(this.toward(home.hide, step), now, 95);
        }
        break;
      }
      case 'cower': {
        // Braver now: it squeaks, scoots back a little and squeezes its eyes shut. If I can't see you...
        if (sinceState < 420 || this.hop) break;
        if (!this.cowerHopped) {
          this.cowerHopped = true;
          const from = this.gaze ?? { x: this.pos.x - this.facing, y: this.pos.y };
          const d = dist(from, this.pos) || 1;
          const back = this.world.unit * 1.3;
          this.startHop(this.clampToTable({ x: this.pos.x + ((this.pos.x - from.x) / d) * back, y: this.pos.y + ((this.pos.y - from.y) / d) * back }), now, 150);
          break;
        }
        if (sinceState < 1900) break;
        // ...opens them again. Still being stared at? Then it really does run.
        if (this.gazeFresh(now) && dist(this.gaze!, this.pos) <= this.radius) {
          this.spot = this.nearestSpotTo(this.pos);
          this.effects.push({ kind: 'puff', x: this.pos.x, y: this.pos.y + this.world.unit * 0.35, t: now });
          this.trust = Math.max(0, this.trust - 0.5);
          this.lastCatchAt = now;
          this.enter('caught', now);
          this.since = now - 420;
        } else {
          this.relaxedAt = now;
          this.stayUntil = now + 2500;
          this.enter('out', now);
        }
        break;
      }
      case 'trusting': {
        if (this.hop) break;
        if (this.berries.length && sinceState > 400) {
          this.notice(now);
          break;
        }
        // Still tucked beside its hiding place: come out onto the table.
        if (this.pos.y < this.world.table.y0 - 1) {
          if (!this.stiff) this.stepToward(this.settlePoint(), now);
          break;
        }
        if (this.looked && this.insideCount >= 2 && now >= this.blinkCooldownUntil && !this.stiff) {
          this.replySeen = false;
          this.enter('slowblink', now);
          break;
        }
        this.fidget(now, !this.looked && !this.stiff);
        break;
      }
      case 'slowblink': {
        // Lids close 400 ms, hold 300 ms, open 400 ms.
        if (sinceState >= 1100) {
          this.replyDeadline = now + 2500;
          const replied = this.replySeen;
          this.enter('await', now);
          if (replied) this.celebrate(now);
        }
        break;
      }
      case 'await': {
        if (this.replySeen) this.celebrate(now);
        else if (now > this.replyDeadline) {
          this.blinkCooldownUntil = now + 3000;
          this.enter('trusting', now);
        }
        break;
      }
      case 'celebrate': {
        // A quick answering blink and a wiggle, then a hop to sit beside where you look.
        if (sinceState < 1200) break;
        if (!this.celebrateTarget) {
          const g = this.gazeFresh(now) ? this.gaze! : this.pos;
          const side = g.x > this.world.width / 2 ? -1 : 1;
          this.celebrateTarget = this.clampToTable({ x: g.x + side * this.radius * 1.2, y: g.y });
        }
        if (!this.hop && (dist(this.pos, this.celebrateTarget) < this.world.unit * 0.4 || sinceState > 4500)) {
          this.celebrateTarget = null;
          this.blinkCooldownUntil = now + 3500;
          this.insideCount = 0;
          this.enter('trusting', now);
          break;
        }
        this.stepToward(this.celebrateTarget, now);
        break;
      }
    }
  }

  // ---- output ---------------------------------------------------------------------------

  snapshot(now: number): Snapshot {
    const sinceState = now - this.since;
    let pos = this.pos;
    let hopPhase = -1;
    if (this.hop) {
      hopPhase = clamp((now - this.hop.t0) / this.hop.dur, 0, 1);
      const k = hopPhase * hopPhase * (3 - 2 * hopPhase);
      pos = { x: this.hop.from.x + (this.hop.to.x - this.hop.from.x) * k, y: this.hop.from.y + (this.hop.to.y - this.hop.from.y) * k };
    }
    let lid = 0;
    if (this.state === 'slowblink') {
      lid = sinceState < 400 ? sinceState / 400 : sinceState < 700 ? 1 : Math.max(0, 1 - (sinceState - 700) / 400);
    } else if (this.state === 'celebrate' && sinceState < 700) {
      lid = sinceState < 250 ? sinceState / 250 : sinceState < 450 ? 1 : Math.max(0, 1 - (sinceState - 450) / 250);
    }
const startled = this.state === 'caught' || this.state === 'cower';
    const caughtSquash = startled && sinceState >= 150 && sinceState < 420 ? 1 : 0;
    const scrunch = this.state === 'cower' && sinceState >= 420;
    if (scrunch) lid = sinceState < 1750 ? 1 : Math.max(0, 1 - (sinceState - 1750) / 150);
    const visible = this.visible();
    const onTable = pos.y >= this.world.table.y0 - this.world.unit * 0.25;
    return {
      state: this.state,
      trust: this.trust,
      pos,
      visible,
      layer: onTable && this.state !== 'hidden' ? 'front' : 'behind',
      hopPhase,
      facing: this.facing,
      lid,
      stiff: this.stiff !== null || (startled && sinceState < 150),
      squash: caughtSquash,
      // A happy wiggle after a hello; a tremble while it cowers.
      wiggle: this.state === 'celebrate' && sinceState > 300 && sinceState < 1200 ? Math.sin((sinceState - 300) / 55)
        : scrunch && lid === 1 ? Math.sin(sinceState / 22) * 0.2 : 0,
      mouth: (this.state === 'caught' && sinceState >= 150) || caughtSquash ? 'eep' : this.state === 'eating' ? 'chew' : 'none',
      scrunch,
      lookAt: this.pupilTarget(now),
      relief: Math.max(0, 1 - (now - this.relaxedAt) / 350),
      tilt: this.state === 'await' ? Math.min(1, sinceState / 300) : 0,
      eating: this.state === 'eating' && this.targetBerry !== null ? { id: this.targetBerry, progress: Math.min(1, sinceState / 1100) } : null,
      berries: this.berries,
      hint: this.hint(now),
    };
  }

  debugLine(): string {
    return `shy       ${this.state} · trust ${this.trust.toFixed(1)} · R ${Math.round(this.radius)} px` +
      `${this.looked ? ' · looked-at' : ''}${this.stiff ? ' · stiff' : ''} · caught ${this.catches} · eaten ${this.eaten} · hellos ${this.exchanges}`;
  }

  // ---- helpers --------------------------------------------------------------------------

  private hint(now: number): Hint {
    if (this.remembered && now - this.startedAt < 7000 && this.exchanges === 0) return 'remember';
    if (this.exchanges > 0 && this.firstExchangeAt !== null && now - this.firstExchangeAt < 8000) return 'hello';
    if (this.state === 'await' || this.state === 'slowblink') return 'await';
    if (this.trust >= TRUST_FRIEND) return this.exchanges === 0 ? 'trust' : '';
    if (now - this.lastCatchAt < 4500 && this.catches <= 3) return 'caught';
    if (this.state === 'approach' && this.lookawaySince !== null && now - this.lookawaySince > 1500) return 'lookaway';
    if (this.firstPeekAt === null) return 'rustle';
    if (this.berriesDropped === 0) return now - this.firstPeekAt > 4000 ? 'berry' : 'peek';
    if (this.berries.length && this.eaten === 0) return 'lookaway';
    return '';
  }

  private visible(): boolean {
    return this.state !== 'hidden';
  }

  private catchable(): boolean {
    return this.state !== 'hidden' && this.state !== 'caught' && this.state !== 'cower';
  }

  private gazeFresh(now: number): boolean {
    return this.gaze !== null && now - this.gaze.at < 1200;
  }

  /** True when a fresh reading puts the eyes well away from the creature and from where it is going. */
  private unobserved(now: number, ...targets: Vec[]): boolean {
    if (this.stiff || !this.gazeFresh(now)) return false;
    const far = this.radius * 2;
    return dist(this.gaze!, this.pos) >= far && targets.every(t => dist(this.gaze!, t) >= far);
  }

  private enter(state: ShyState, now: number): void {
    this.state = state;
    this.since = now;
    this.lookawaySince = null;
  }

  private enterHidden(now: number, afterCatch = false): void {
    this.enter('hidden', now);
    this.awayMs = 0;
    this.staredMs = 0;
    // After a fright it cannot resist checking whether you are still there. Bolder ones check sooner.
    this.peekDelay = afterCatch ? (1300 + this.random() * 1200) * (this.trust >= 3 ? 0.7 : 1) : this.newPeekDelay();
    this.peekFullAt = 0;
    this.looked = false;
    this.insideCount = 0;
    this.stiff = null;
  }

  private newPeekDelay(): number {
    return (2000 + this.random() * 3000) * (1 - 0.05 * Math.min(this.trust, 8));
  }

  private gainTrust(amount: number, now: number): void {
    const before = this.trust;
    this.trust = clamp(this.trust + amount, 0, TRUST_MAX);
    if (before < TRUST_FRIEND && this.trust >= TRUST_FRIEND) {
      this.effects.push({ kind: 'heart', x: this.pos.x, y: this.pos.y - this.world.unit * 0.7, t: now });
    }
  }

  private notice(now: number): void {
    const berry = [...this.berries].sort((a, b) => dist(a, this.pos) - dist(b, this.pos))[0]!;
    this.targetBerry = berry.id;
    this.target = null;
    this.effects.push({ kind: 'notice', x: this.pos.x, y: this.pos.y - this.world.unit * 0.75, t: now });
    this.enter('noticing', now);
  }

  private duck(now: number): void {
    const spot = this.world.spots[this.spot]!;
    this.startHop(spot.hide, now, 220);
    this.enterHidden(now);
  }

  private getCaught(now: number): void {
    this.catches++;
    this.lastCatchAt = now;
    this.visibleMs = 0;
    // Freeze where it stands, even mid-hop.
    if (this.hop) {
      const k = clamp((now - this.hop.t0) / this.hop.dur, 0, 1);
      this.pos = { x: this.hop.from.x + (this.hop.to.x - this.hop.from.x) * k, y: this.hop.from.y + (this.hop.to.y - this.hop.from.y) * k };
      this.hop = null;
    }
    this.spot = this.nearestSpotTo(this.pos);
    this.effects.push({ kind: 'eep', x: this.pos.x, y: this.pos.y - this.world.unit * 0.8, t: now + 150 });
    this.munches = 0;
    // From trust 3 it no longer bolts at the first look, as long as it is out on the table
    // and has not just been frightened: it flees a much shorter distance.
    const brave = this.trust >= 3 && this.pos.y >= this.world.table.y0 - 1 && now - this.lastCowerAt > 6000;
    // A flinch costs nothing; being made to run does.
    if (!brave) this.trust = Math.max(0, this.trust - 0.5);
    if (brave) {
      this.lastCowerAt = now;
      this.cowerHopped = false;
      this.enter('cower', now);
    } else {
      this.effects.push({ kind: 'puff', x: this.pos.x, y: this.pos.y + this.world.unit * 0.35, t: now + 420 });
      this.enter('caught', now);
    }
    this.stiff = null;
    this.looked = false;
    this.insideCount = 0;
  }

  private celebrate(now: number): void {
    this.exchanges++;
    this.firstExchangeAt ??= now;
    this.replySeen = false;
    this.celebrateTarget = null;
    this.trust = clamp(this.trust + 0.5, 0, TRUST_MAX);
    this.effects.push({ kind: 'trill', x: this.pos.x + this.world.unit * 0.5, y: this.pos.y - this.world.unit * 0.8, t: now + 300 });
    this.effects.push({ kind: 'heart', x: this.pos.x - this.world.unit * 0.3, y: this.pos.y - this.world.unit * 0.9, t: now + 500 });
    this.enter('celebrate', now);
  }

  /** Two readings in a row on the same empty patch of table leave a berry there. */
  private maybeDropBerry(a: Vec & { t: number }, b: Vec & { t: number }, now: number): void {
    if (this.berries.length >= 3 || now - this.lastBerryAt < 1500) return;
    if (b.t - a.t > 800 || dist(a, b) > this.radius * 0.8) return;
    if (a.y < this.world.tableTop || b.y < this.world.tableTop) return;
    const raw = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const { table } = this.world;
    if (raw.x < table.x0 - this.radius * 0.5 || raw.x > table.x1 + this.radius * 0.5) return;
    const point = this.clampToTable(raw);
    // "Empty" means away from the creature and from other berries.
    if (this.visible() && dist(point, this.pos) < this.radius * 2) return;
    if (this.berries.some(berry => dist(berry, point) < this.radius)) return;
    this.lastBerryAt = now;
    this.berriesDropped++;
    this.berries.push({ id: ++this.berryId, ...point, born: now });
    this.effects.push({ kind: 'berry', ...point, t: now });
  }

  /** Just far enough out from behind its object that one eye shows. */
  private oneEyePoint(spot: Spot): Vec {
    const side = Math.sign(spot.peek.x - spot.hide.x) || 1;
    return { x: spot.peek.x - side * this.world.unit * 0.27, y: spot.peek.y };
  }

  private pupilTarget(now: number): Vec | null {
    const berry = this.targetBerry === null ? undefined : this.berries.find(b => b.id === this.targetBerry);
    const gaze = this.gazeFresh(now) ? { x: this.gaze!.x, y: this.gaze!.y } : null;
    if (berry && (this.state === 'noticing' || this.state === 'eating')) return { x: berry.x, y: berry.y };
    // On its way to a berry it watches the berry, with quick glances back at you.
    if (berry && this.state === 'approach' && this.trust < TRUST_FRIEND) return now < this.glanceUntil && gaze ? gaze : { x: berry.x, y: berry.y };
    return gaze;
  }

  /** A small bounce on the spot now and then, never while it might be watched. */
  private fidget(now: number, allowed: boolean): void {
    if (this.idleHopAt === 0) this.idleHopAt = now + 1800 + this.random() * 2500;
    if (!allowed || this.hop || now < this.idleHopAt) return;
    this.startHop(this.pos, now, 230);
    this.idleHopAt = now + 2500 + this.random() * 3500;
  }

  private clampToTable(p: Vec): Vec {
    const { table } = this.world;
    return { x: clamp(p.x, table.x0, table.x1), y: clamp(p.y, table.y0, table.y1) };
  }

  private settlePoint(): Vec {
    const { table } = this.world;
    const spot = this.world.spots[this.spot]!;
    const towardCentre = Math.sign(this.world.width / 2 - spot.peek.x) || 1;
    return this.clampToTable({ x: spot.peek.x + towardCentre * this.world.unit * 1.2, y: table.y0 + (table.y1 - table.y0) * 0.3 });
  }

  private nearestSpotTo(p: Vec): number {
    let best = 0;
    this.world.spots.forEach((s, i) => {
      if (dist(s.hide, p) < dist(this.world.spots[best]!.hide, p)) best = i;
    });
    return best;
  }

  private farthestSpotFrom(p: Vec): number {
    let best = 0;
    this.world.spots.forEach((s, i) => {
      if (dist(s.hide, p) > dist(this.world.spots[best]!.hide, p)) best = i;
    });
    return best;
  }

  private toward(target: Vec, step: number): Vec {
    const d = dist(this.pos, target);
    if (d <= step || d === 0) return { ...target };
    return { x: this.pos.x + ((target.x - this.pos.x) / d) * step, y: this.pos.y + ((target.y - this.pos.y) / d) * step };
  }

  /** One short hop toward the target, then a pause: 180 ms hops, about half a body long. */
  private stepToward(target: Vec, now: number): void {
    if (this.hop || now < this.nextHopAt) return;
    const step = this.world.unit * (0.55 + this.random() * 0.35);
    this.startHop(this.toward(target, step), now, 180);
    this.nextHopAt = now + 180 + 110 + this.random() * 100;
  }

  private startHop(to: Vec, now: number, dur: number): void {
    if (Math.abs(to.x - this.pos.x) > 1) this.facing = to.x > this.pos.x ? 1 : -1;
    this.hop = { from: { ...this.pos }, to: { ...to }, t0: now, dur };
  }
}
