// The story of the film, as numbers: where everyone and everything is at each moment.
// No drawing here and no cameras; `stage.ts` builds the set from this and `cameras.ts`
// films it. Everything is a pure function of film time, so a cut list replays exactly.
//
// Two clocks. The acting below is written in story seconds, at the unhurried pace it was
// first blocked out at. The film runs about three times faster: `PACE` says which story
// second each film second shows, quick through the waiting and nearer real time where
// something is in the air. Everything exported here takes film seconds.
//
// "The Last One". Tea for two, and one biscuit left on the plate. Pell (tall, a leaf on
// their head) and Ombo (short, wide, a knitted hat) are far too polite to take it, then
// not polite at all, then locked in a stand-off across the table. Neither of them notices
// the small visitor who has climbed up behind the teapot and wants it more than they do.
//
// Units are metres. x runs from Pell (left of screen) to Ombo, y is up, z is toward the
// cameras. The table top is at y = T, its centre at x = z = 0.
import { FAMILY, SHOT_IDS, type Coverage, type ShotId, type Target } from './cuts';

export interface V3 { x: number; y: number; z: number }
export const v3 = (x: number, y: number, z: number): V3 => ({ x, y, z });
export const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const mixV = (a: V3, b: V3, u: number): V3 => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u });
export const distance = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export const T = 0.74;
export const TABLE_R = 0.52;
export const HIP_Y = 0.46;
export const TEAPOT = v3(0.03, T, -0.33);

export type Who = 'a' | 'b';
/** The build of each character. `dir` is the way they face along x. */
export const CAST = {
  a: { name: 'Pell', seat: -0.86, dir: 1, headY: 1.4, headR: 0.19, shoulder: v3(0.04, 1.12, 0.165) },
  b: { name: 'Ombo', seat: 0.86, dir: -1, headY: 1.12, headR: 0.25, shoulder: v3(0.06, 0.88, 0.255) },
} as const;

export type Mouth = 'flat' | 'smile' | 'grin' | 'o' | 'wobble' | 'pressed' | 'tongue' | 'laugh' | 'chew';

export interface Pose {
  /** Radians the body tips toward the table. */
  lean: number;
  /** Metres up. */
  bob: number;
  /** Vertical scale of the body. */
  squash: number;
  /** Radians the head turns toward the cameras (negative: toward the window behind). */
  headYaw: number;
  /** Radians the head tips down (negative: up). */
  headPitch: number;
  /** Radians the head tilts to the side. */
  headTilt: number;
  /** What the pupils point at. */
  look: V3;
  /** Lids: 0 shut, 1 normal, 1.35 wide. */
  eye: number;
  /** 0..1: both lids closing in on the pupil. */
  squint: number;
  /** Above 0.5 the eyes are shut in happy arcs. */
  happy: number;
  /** -1 knitted, +1 raised. */
  brow: number;
  mouth: Mouth;
  /** 0..1 for the mouths that open. */
  open: number;
  /** The hand on the camera side and the one on the far side. */
  hands: { near: V3; far: V3 };
  sweat: number;
  /** 0..1: how hard they are holding still. The leaf and the bobble quiver with it. */
  tense: number;
}

export interface Biscuit { p: V3; spin: number; turn: number; bitten: boolean; visible: boolean }
export interface Cup { p: V3; tilt: number }

export interface Thing {
  /** False before it has climbed onto the table. */
  here: boolean;
  /** True when a viewer could be looking at it: out from behind the teapot. */
  out: boolean;
  p: V3;
  /** Radians it has turned from facing the cameras, toward Ombo. */
  yaw: number;
  squash: number;
  look: V3;
  eye: number;
  happy: number;
  chew: number;
  eep: number;
}

export interface World {
  t: number;
  a: Pose;
  b: Pose;
  plate: { p: V3; tiltX: number; tiltZ: number };
  /** The last one. */
  biscuit: Biscuit;
  /** The half Pell is finishing as the film opens, and the ones from the tin. */
  bites: { a: Biscuit; b: Biscuit; thing: Biscuit };
  cupA: Cup;
  cupB: Cup;
  tin: { here: boolean; p: V3; lid: V3; lidTilt: number };
  thing: Thing;
  /** How hard the table has just been knocked, 0..1. */
  rattle: number;
  /** 0 clear, 1 black. */
  fade: number;
}

// ---------------------------------------------------------------- timing helpers

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ease = (u: number) => { const x = clamp01(u); return x * x * (3 - 2 * x); };
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
/** 1 between a and b: easing in over `rise` seconds after a, and out over `fall` seconds before b. */
const during = (t: number, a: number, b: number, rise = 0.25, fall = rise) => ease(span(t, a, a + rise)) * (1 - ease(span(t, b - fall, b)));

type Ease = 's' | 'l' | 'i' | 'o';
type Key = readonly [t: number, value: number, ease?: Ease];
const shaped = (u: number, kind: Ease | undefined) => (kind === 'l' ? u : kind === 'i' ? u * u : kind === 'o' ? 1 - (1 - u) * (1 - u) : u * u * (3 - 2 * u));
/** A value keyed over time. Each key says how to arrive at it: smooth (default), linear, ease in, ease out. */
function K(t: number, keys: readonly Key[]): number {
  if (t <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const k = keys[i]!;
    if (t < k[0]) {
      const p = keys[i - 1]!;
      return lerp(p[1], k[1], shaped((t - p[0]) / (k[0] - p[0]), k[2]));
    }
  }
  return keys[keys.length - 1]![1];
}
type VKey = readonly [t: number, value: V3, ease?: Ease];
function KV(t: number, keys: readonly VKey[]): V3 {
  if (t <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const k = keys[i]!;
    if (t < k[0]) {
      const p = keys[i - 1]!;
      return mixV(p[1], k[1], shaped((t - p[0]) / (k[0] - p[0]), k[2]));
    }
  }
  return keys[keys.length - 1]![1];
}

// ---------------------------------------------------------------- the beats

/** The moments the story turns on, in seconds. */
export const AT = {
  touch: 5.6, //      both hands land on the last biscuit
  afterYou: 9.3,
  sneak: 21,
  slam: 26.6, //      Ombo puts the cup down, hard
  standOff: 37,
  lunge: 53.6,
  hit: 53.95, //      their hands meet and the biscuit goes up
  caught: 56.2,
  land: 56.45,
  eep: 58,
  gone: 59.6, //      behind the teapot with it
  laugh: 64.5,
  tin: 71.85, //      Ombo's tin lands on the table
} as const;

type Knot = readonly [film: number, story: number];
/** A smooth curve through the knots that never runs backwards (monotone cubic). */
function curve(knots: readonly Knot[]): (x: number) => number {
  const n = knots.length;
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) slope.push((knots[i + 1]![1] - knots[i]![1]) / (knots[i + 1]![0] - knots[i]![0]));
  const tangent = knots.map((_, i) => {
    if (i === 0) return slope[0]!;
    if (i === n - 1) return slope[n - 2]!;
    const before = slope[i - 1]!;
    const after = slope[i]!;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  return x => {
    if (x <= knots[0]![0]) return knots[0]![1];
    if (x >= knots[n - 1]![0]) return knots[n - 1]![1];
    let i = 0;
    while (x > knots[i + 1]![0]) i++;
    const [x0, y0] = knots[i]!;
    const [x1, y1] = knots[i + 1]!;
    const h = x1 - x0;
    const u = (x - x0) / h;
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * h * tangent[i]! + (-2 * u3 + 3 * u2) * y1 + (u3 - u2) * h * tangent[i + 1]!;
  };
}

/**
 * The pace: [film second, story second]. Between the two halves the story skips from 30.1
 * to 37, a stretch in which nobody moves, so nothing jumps on screen.
 */
const SKIP = { film: 10.7, from: 30.1, to: 37 } as const;
const PACE_BEFORE: readonly Knot[] = [[0, 0], [2.0, AT.touch], [3.4, AT.afterYou], [7.4, AT.sneak], [9.3, AT.slam], [SKIP.film, SKIP.from]];
const PACE_AFTER: readonly Knot[] = [[SKIP.film, SKIP.to], [15.4, 53.2], [15.9, AT.hit], [17.3, AT.caught], [19.3, AT.gone], [20.6, AT.laugh], [22.4, 69.2],
  [25.4, 76.4], [28.6, 83.4], [30, 86]];
const before = curve(PACE_BEFORE);
const after = curve(PACE_AFTER);
const STORY_END = 86;
/** Seconds the film runs. */
export const DURATION = 30;

/** The story second a film second shows. */
export function storyTime(film: number): number {
  const t = Math.max(0, Math.min(DURATION, film));
  return t < SKIP.film ? before(t) : after(t);
}
/** The film second at which a story second is on screen (the skipped stretch all lands on the skip). */
export function whenIs(story: number): number {
  if (story >= SKIP.from && story <= SKIP.to) return SKIP.film;
  const [fn, lo0, hi0] = story < SKIP.from ? [before, 0, SKIP.film] as const : [after, SKIP.film, DURATION] as const;
  let lo: number = lo0;
  let hi: number = hi0;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (fn(mid) < story) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * The order the director would cut each stretch in with nobody's eyes to follow, by story
 * second. Every camera runs for the whole film; this is only which of them to go to next.
 */
const ORDERS: readonly { from: number; order: readonly ShotId[] }[] = [
  { from: 0, order: ['two', 'medA', 'medB', 'plate', 'master'] },
  { from: AT.touch, order: ['plate', 'closeA', 'closeB', 'two', 'top'] },
  { from: AT.afterYou, order: ['medA', 'otsB', 'two', 'closeB', 'closeA', 'plateTop', 'master'] },
  { from: AT.sneak, order: ['closeA', 'skyline', 'medB', 'two', 'closeB', 'plate'] },
  { from: 27.9, order: ['medA', 'thing', 'closeB', 'two', 'otsA'] },
  { from: AT.standOff, order: ['low', 'eyesA', 'eyesB', 'skyline', 'thingLow', 'lowA', 'lowB', 'plateTop', 'closeA', 'closeB', 'master'] },
  { from: AT.lunge, order: ['low', 'top', 'plate', 'master', 'two'] },
  { from: AT.caught, order: ['thing', 'two', 'thingHigh', 'closeA', 'closeB'] },
  { from: AT.gone, order: ['two', 'closeB', 'closeA', 'master', 'medA', 'high'] },
  { from: AT.tin - 0.4, order: ['otsB', 'closeA', 'plate', 'two', 'medB', 'thing', 'high'] },
];

/**
 * What can be cut to at a film second: every camera whose subject is there to be filmed
 * (no shot of the table while there is nothing on it, none of the visitor before it has
 * climbed up), and the director's order through them.
 */
export function coverageAt(film: number): Coverage {
  const s = storyTime(film);
  let order = ORDERS[0]!.order;
  for (const stretch of ORDERS) if (s >= stretch.from) order = stretch.order;
// Everything but the visitor can be filmed from the first frame; the visitor once it has come up.
  const visitor = s >= 27.9;
  const shots = new Set(SHOT_IDS.filter(shot => FAMILY[shot] !== 'thing' || visitor));
  return { shots, order: order.filter(shot => shots.has(shot)) };
}

// ---------------------------------------------------------------- where things are

const A_NEAR = v3(-0.4, T + 0.04, 0.15);
const A_FAR = v3(-0.4, T + 0.04, -0.15);
const B_NEAR = v3(0.4, T + 0.04, 0.15);
const B_FAR = v3(0.4, T + 0.04, -0.15);
const CUP_A = v3(-0.3, T, 0.17);
const CUP_B = v3(0.3, T, 0.17);
const WINDOW = v3(-2.2, 1.6, -2.2); //   what Pell pretends to look at, and what Ombo points at
const CEILING = v3(-0.2, 2.6, 0.6);
const TIN_SIDE = v3(0.25, T, -0.03);
const TIN_MIDDLE = v3(0.03, T, -0.02);
const LID_REST = v3(0.37, T + 0.012, -0.2);
const HIDE = v3(0.035, T, -0.455); //    behind the teapot, as the cameras see it

/** The head's centre for a pose: the body pivots at the hips. */
export function headOf(who: Who, pose: Pick<Pose, 'lean' | 'bob' | 'squash'>): V3 {
  const me = CAST[who];
  const h = (me.headY - HIP_Y) * pose.squash;
  return v3(me.seat + me.dir * Math.sin(pose.lean) * h, HIP_Y + Math.cos(pose.lean) * h + pose.bob, 0);
}
/** How far each head is turned out toward the cameras, as actors at a table are. Radians. */
export const CHEAT = 0.44;
/** The point between the eyes, on the skin: where an extreme close-up has to be aimed. */
export function browOf(who: Who, pose: Pick<Pose, 'lean' | 'bob' | 'squash' | 'headYaw' | 'headPitch'>): V3 {
  const me = CAST[who];
  const up = 0.1;
  // On the head, in the head's own terms: straight out of the face, a little above the middle.
  let x = 0;
  let y = Math.sin(up);
  let z = Math.cos(up);
  // Nod, then turn, then tip with the body: the order the stage applies them in.
  [y, z] = [y * Math.cos(pose.headPitch) - z * Math.sin(pose.headPitch), y * Math.sin(pose.headPitch) + z * Math.cos(pose.headPitch)];
  const turn = me.dir * (Math.PI / 2 - CHEAT - pose.headYaw);
  [x, z] = [x * Math.cos(turn) + z * Math.sin(turn), -x * Math.sin(turn) + z * Math.cos(turn)];
  const tip = -me.dir * pose.lean;
  [x, y] = [x * Math.cos(tip) - y * Math.sin(tip), x * Math.sin(tip) + y * Math.cos(tip)];
  const head = headOf(who, pose);
  return v3(head.x + x * me.headR, head.y + y * me.headR, head.z + z * me.headR);
}
const REST_HEAD = { a: v3(CAST.a.seat, CAST.a.headY, 0), b: v3(CAST.b.seat, CAST.b.headY, 0) };

function plateAt(t: number): World['plate'] {
  if (t < AT.hit) {
    // Pushed back and forth, and put back in the exact middle.
    const x = K(t, [[12.9, 0], [13.8, -0.2], [15.95, -0.2], [16.95, 0.2], [17.35, 0.2], [17.95, -0.025, 'o'], [18.25, 0]]);
    return { p: v3(x, T, 0), tiltX: 0, tiltZ: 0 };
  }
  // Knocked: it skids toward the cameras and rings like a coin as it settles.
  const u = span(t, AT.hit, AT.hit + 0.9);
  const skid = 1 - (1 - u) * (1 - u);
  const ring = Math.exp(-(t - AT.hit) * 2.4) * 0.34;
  const phase = (t - AT.hit) * 15;
  return {
    p: v3(0.1 * skid, T + 0.07 * Math.sin(Math.PI * span(t, AT.hit, AT.hit + 0.4)), 0.3 * skid),
    tiltX: ring * Math.cos(phase), tiltZ: ring * Math.sin(phase),
  };
}

/** Where the small visitor goes: [leaves at, arrives at, x, z, height of the hop]. It keeps still between moves. */
const MOVES: readonly (readonly [number, number, number, number, number])[] = [
  [27.0, 27.5, HIDE.x, HIDE.z, 0.1], //         up over the far edge, behind the teapot
  [27.9, 28.3, 0.17, -0.41, 0.02], //           peeks out on Ombo's side
  [39.5, 39.75, 0.15, -0.35, 0.035], //         and now across the open table, a hop at a time
  [41.6, 41.85, 0.12, -0.3, 0.035],
  [43.2, 43.45, 0.09, -0.26, 0.035],
  [45.2, 45.45, 0.06, -0.225, 0.035],
  [47.2, 47.45, 0.03, -0.2, 0.035],
  [48.6, 48.85, 0, -0.185, 0.03], //            right behind the plate
  [55.7, 56.05, 0, 0, 0.05], //                 under it as it comes down
  [58.3, 58.55, 0.035, -0.13, 0.04], //         and away with it
  [58.6, 58.85, 0.06, -0.25, 0.04],
  [58.9, 59.15, 0.08, -0.37, 0.04],
  [59.2, 59.5, HIDE.x, HIDE.z, 0.03],
  [60.9, 61.2, -0.11, -0.41, 0.02], //          a look at them, mouth full
  [62.3, 62.55, HIDE.x, HIDE.z, 0.02],
  [66.0, 66.3, 0.17, -0.41, 0.02],
  [68.3, 68.55, HIDE.x, HIDE.z, 0.02],
  [78.9, 79.3, 0.17, -0.41, 0.02],
  [82.1, 82.4, 0.2, -0.32, 0.04], //            out into the open, to join them
];

function thingPlace(t: number): { p: V3; air: number; moving: number; heading: number | null } {
  let from = v3(0.06, T - 0.16, -0.6); // below the far edge of the table
  for (const [leave, arrive, x, z, hop] of MOVES) {
    const to = v3(x, T, z);
    if (t < leave) break;
    if (t < arrive) {
      const u = (t - leave) / (arrive - leave);
      const along = ease(u);
      const air = Math.sin(Math.PI * u);
      const p = mixV(from, to, along);
      return { p: v3(p.x, p.y + hop * air, p.z), air, moving: 1, heading: Math.atan2(to.x - from.x, to.z - from.z) };
    }
    from = to;
  }
  return { p: from, air: 0, moving: 0, heading: null };
}

function biscuitAt(t: number, plate: World['plate'], thing: Thing): Biscuit {
  if (t < AT.hit) return { p: v3(plate.p.x, T + 0.026, plate.p.z), spin: 0, turn: 0, bitten: false, visible: true };
  // It comes down flat on the visitor's head, and stays there like a hat.
  const carried = add(thing.p, v3(0, 0.113 * thing.squash, 0));
  if (t < AT.caught + 0.06) {
    // Up toward the lamp, slowly over the top, and down.
    const tau = t - AT.hit;
    const up = tau < 1.1 ? 1 - ((tau - 1.1) / 1.1) ** 2 : 1 - ((tau - 1.1) / 1.2) ** 2;
    const flying = v3(0.012 * tau, T + 0.03 + 1.1 * up, -0.012 * tau);
    const catching = ease(span(t, AT.caught - 0.12, AT.caught + 0.06));
    return { p: mixV(flying, carried, catching), spin: tau * 6.5 * (1 - catching), turn: 0, bitten: false, visible: true };
  }
  return { p: carried, spin: 0, turn: thing.yaw, bitten: false, visible: t < AT.gone - 0.05 };
}

function thingAt(t: number, a: Pose, b: Pose, plate: World['plate']): Thing {
  const place = thingPlace(t);
  const here = t >= 27;
  const out = here && t >= 28 && (Math.abs(place.p.x - TEAPOT.x) > 0.08 || place.p.z > -0.4);
  const prize = t < AT.hit ? v3(plate.p.x, T + 0.03, plate.p.z) : v3(0, T + 0.03 + 1.1, 0);
  const headA = headOf('a', a);
  const headB = headOf('b', b);
  let look = prize;
  let eye = 1;
  let squash = 1 + Math.sin(t * 2.6) * 0.015;
  let happy = 0;
  let chew = 0;
  let eep = 0;
  // Crossing the table: after each hop, a look at each of them to be sure.
  if (t > 39.5 && t < 50) {
    const sinceHop = MOVES.reduce((since, [, arrive]) => (t >= arrive ? t - arrive : since), 9);
    if (sinceHop > 0.15 && sinceHop < 0.75) look = headA;
    else if (sinceHop >= 0.75 && sinceHop < 1.3) look = headB;
  }
  // Up on its toes behind the plate.
  squash += 0.16 * during(t, 50, AT.hit, 0.5, 0.05);
  if (t >= AT.hit && t < AT.caught) {
    const tau = t - AT.hit;
    look = v3(0, T + 0.03 + 1.1 * (1 - ((tau - 1.1) / 1.2) ** 2), 0);
    eye = 1.3;
    squash -= 0.2 * during(t, AT.hit, AT.hit + 0.35, 0.06, 0.25);
  }
  if (t >= AT.caught && t < AT.gone) {
    // Caught in the open with it. A look at one, a look at the other, and "eep".
    eye = 1.35;
    look = t < 56.75 ? v3(0, T + 0.5, 0.4) : t < 57.15 ? v3(0, T + 0.1, 3) : t < 57.6 ? headA : headB;
    squash -= 0.22 * during(t, AT.caught, AT.caught + 0.32, 0.05, 0.22);
    eep = during(t, AT.eep, AT.eep + 0.32, 0.05, 0.12);
    squash -= 0.3 * eep;
  }
  if (t >= AT.gone) {
    chew = t < 84 ? 1 : 0;
    look = t < 70 ? (place.p.x < 0 ? headA : headB) : v3(0.2, T + 0.3, 3);
    // Seen: it stops chewing. Then nobody minds, and it carries on.
    const seen = during(t, 80.3, 81.5, 0.15, 0.3);
    if (seen > 0.5) { chew = 0; eye = 1.35; look = headA; }
    happy = ease(span(t, 82.5, 83));
  }
  // Squash and stretch on every hop.
  squash += 0.14 * place.air * place.moving;
  let yaw = Math.atan2(look.x - place.p.x, look.z - place.p.z);
  // Scurrying: it faces where it is going.
  if (place.heading !== null && t > AT.eep && t < AT.gone) yaw = place.heading;
  return { here, out, p: place.p, yaw, squash, look, eye, happy, chew, eep };
}

/** How hard the table has just been knocked. */
function rattleAt(t: number): number {
  let rattle = 0;
  for (const [at, how] of [[AT.slam, 0.6], [AT.hit, 1], [65.2, 0.3], [65.9, 0.3], [66.6, 0.3], [67.3, 0.25]] as const) {
    if (t >= at) rattle += how * Math.exp(-(t - at) * 7);
  }
  return Math.min(1, rattle);
}

// ---------------------------------------------------------------- the acting

/** `f` is film seconds: breathing and blinking keep their own pace however fast the story is told. */
function idle(who: Who, f: number): Pose {
  const other = who === 'a' ? 'b' : 'a';
  const phase = who === 'a' ? 0 : 1.9;
  return {
    lean: 0, bob: 0, squash: 1 + Math.sin(f * 1.7 + phase) * 0.006,
    headYaw: 0, headPitch: 0, headTilt: 0,
    look: REST_HEAD[other], eye: 1, squint: 0, happy: 0, brow: 0, mouth: 'smile', open: 0,
    hands: who === 'a' ? { near: A_NEAR, far: A_FAR } : { near: B_NEAR, far: B_FAR },
    sweat: 0, tense: 0,
  };
}

/** Their own blinks. Nobody blinks in the stand-off: the first to blink loses. */
function blinking(who: Who, t: number, f: number): boolean {
  if (t > AT.standOff && t < AT.land) return false;
  const period = who === 'a' ? 3.1 : 3.7;
  return (f + (who === 'a' ? 0.4 : 1.9)) % period < 0.13;
}

/** A short burst of the shakes, for a hand that wants to move and must not. */
const twitch = (t: number, bursts: readonly (readonly [number, number])[]) => bursts.reduce((sum, [from, to]) => sum + during(t, from, to, 0.08, 0.15), 0);

let memo: World | null = null;

/** Everything, at a film second. */
export function worldAt(film: number): World {
  const f = Math.max(0, Math.min(DURATION, film));
  return sceneAt(storyTime(f), f);
}

/** `t` is the story second, `f` the film second it is shown at (for cycles that keep real time). */
function sceneAt(t: number, f: number): World {
  if (memo && memo.t === t) return memo;
  const plate = plateAt(t);
  const onPlate = v3(plate.p.x, T + 0.03, plate.p.z);
  const a = idle('a', f);
  const b = idle('b', f);
  const faceA = REST_HEAD.a;
  const faceB = REST_HEAD.b;
  const hideout = v3(TEAPOT.x, T + 0.08, TEAPOT.z);
  const bites = {
    a: { p: v3(0, -1, 0), spin: 0, turn: 0, bitten: true, visible: false } as Biscuit,
    b: { p: v3(0, -1, 0), spin: 0, turn: 0, bitten: true, visible: false } as Biscuit,
    thing: { p: v3(0, -1, 0), spin: 0, turn: 0, bitten: true, visible: false } as Biscuit,
  };
  let cupB: Cup = { p: CUP_B, tilt: 0 };
  let tinP = TIN_SIDE;

  // ================= tea, and the last of their own biscuits (0 to 5.6)
  {
    // Pell pops in the last bite and chews; Ombo has a long sip.
    const holding = 1 - ease(span(t, 1.9, 2.8));
    a.hands.near = mixV(a.hands.near, v3(-0.6 + 0.05 * ease(span(t, 0, 0.9)) - 0.05 * ease(span(t, 0.9, 1.2)), 1.3, 0.09), holding);
    bites.a = { p: add(a.hands.near, v3(0.045, 0.02, 0)), spin: 1.2, turn: 0, bitten: true, visible: t < 1.2 };
    const chewA = during(t, 1.15, 4.1, 0.15, 0.5);
    if (chewA > 0.3) a.mouth = 'chew';
    a.happy = during(t, 1.3, 3.5, 0.2, 0.3);
    a.bob += Math.abs(Math.sin(f * 9)) * 0.006 * chewA;

    const sip = during(t, 0.2, 3.3, 1.1, 0.9);
    cupB = { p: mixV(CUP_B, v3(0.6, 1.0, 0.07), sip), tilt: -0.55 * during(t, 1.1, 2.6, 0.4, 0.4) };
    b.hands.near = mixV(b.hands.near, add(cupB.p, v3(0.065, 0.035, 0.01)), during(t, 0, 3.7, 0.2, 0.4));
    b.happy = during(t, 1.2, 2.5, 0.2, 0.3);
    b.headPitch -= 0.12 * during(t, 1.2, 2.5, 0.3, 0.3);
    if (t > 2.8 && t < 4.2) b.mouth = 'grin';
  }

  // ================= one left (5.6 to 9.3)
  {
    // Both reach for the plate without looking, and find each other's hand there.
    const reach = during(t, 4.4, 9.1, 1.2, 1.3);
    a.hands.near = mixV(a.hands.near, v3(-0.072, T + 0.062, 0.022), reach);
    b.hands.near = mixV(b.hands.near, v3(0.072, T + 0.062, 0.022), ease(span(t, 4.5, 5.6)) * (1 - ease(span(t, 7.6, 9.0))));
    a.lean += 0.17 * reach;
    b.lean += 0.2 * reach;
    const frozen = during(t, AT.touch, 7.7, 0.1, 0.4);
    const down = during(t, 6.15, 7.05, 0.12, 0.15);
    for (const p of [a, b]) {
      p.look = mixV(p.look, onPlate, down);
      p.headPitch += 0.24 * down;
      p.eye += 0.3 * frozen;
      p.brow += 0.8 * frozen;
      if (t >= AT.touch && t < 6.15) p.mouth = 'flat';
      else if (t >= 6.15 && t < 7.2) { p.mouth = 'o'; p.open = 0.25; }
      else if (t >= 7.2 && t < 8.5) p.mouth = 'wobble';
    }
  }

  // ================= after you (9.3 to 21)
  {
    // Pell: after you. A sweep of the hand and a small bow.
    const offer = during(t, 9.6, 12.1, 0.7, 0.8);
    a.hands.near = mixV(a.hands.near, mixV(v3(-0.34, T + 0.24, 0.22), v3(-0.16, T + 0.17, 0.25), ease(span(t, 10.2, 11))), offer);
    a.headPitch += 0.16 * during(t, 10, 11.4, 0.4, 0.4);
    a.lean += 0.07 * offer;
    a.happy = Math.max(a.happy, during(t, 10.1, 11.2, 0.15, 0.15));
    // Ombo: no, no. A shake of the head, a wave, and the plate comes across the table.
    const refuse = during(t, 11.2, 12.6, 0.3, 0.3);
    b.headYaw += Math.sin((t - 11.2) * 9) * 0.22 * refuse;
    b.hands.far = mixV(b.hands.far, v3(0.46 + Math.sin((t - 11.2) * 11) * 0.05, 1.0, -0.06), refuse);
    b.happy = Math.max(b.happy, during(t, 11.3, 12.5, 0.15, 0.15));
    const pushB = during(t, 12.5, 14.7, 0.4, 0.7);
    b.hands.near = mixV(b.hands.near, v3(plate.p.x + 0.135, T + 0.05, 0.03), pushB);
    b.lean += 0.3 * pushB;
    if (t > 12.6 && t < 15) b.mouth = 'grin';
    // Pell: me? I could not. And back it goes.
    const me = during(t, 14.0, 15.5, 0.35, 0.4);
    a.hands.far = mixV(a.hands.far, v3(-0.69, 1.1, -0.04), me);
    a.headYaw += Math.sin((t - 14.1) * 9) * 0.16 * during(t, 14.2, 15.3, 0.3, 0.3);
    a.happy = Math.max(a.happy, during(t, 14.3, 15.2, 0.15, 0.15));
    a.look = mixV(a.look, onPlate, during(t, 12.9, 14.0, 0.2, 0.2));
    a.brow += 0.7 * during(t, 12.9, 14.2, 0.2, 0.3);
    const pushA = during(t, 15.4, 17.9, 0.5, 0.8);
    a.hands.near = mixV(a.hands.near, v3(plate.p.x - 0.135, T + 0.05, 0.03), pushA);
    a.lean += 0.34 * pushA * (0.55 + 0.45 * ease(span(t, 15.9, 16.95)));
    // Ombo, a little firmer: to the exact middle.
    b.look = mixV(b.look, onPlate, during(t, 15.9, 17.2, 0.2, 0.2));
    b.brow -= 0.5 * during(t, 16.4, 18.3, 0.3, 0.3);
    const pushBack = during(t, 17.0, 18.9, 0.35, 0.6);
    b.hands.near = mixV(b.hands.near, v3(plate.p.x + 0.135, T + 0.05, 0.03), pushBack);
    b.lean += 0.3 * pushBack * (1 - 0.5 * ease(span(t, 17.35, 17.95)));
    // Two fixed smiles. Then two pairs of eyes slide down to the plate, and the smiles go.
    const fixed = during(t, 18.6, 19.9, 0.2, 0.2);
    a.happy = Math.max(a.happy, fixed);
    b.happy = Math.max(b.happy, fixed);
    if (t > 18.5 && t < 20.5) { a.mouth = 'grin'; b.mouth = 'grin'; }
    const slide = during(t, 20.05, 21.6, 0.5, 0.3);
    a.look = mixV(a.look, onPlate, slide);
    b.look = mixV(b.look, onPlate, slide);
    if (t >= 20.5 && t < 21.3) { a.mouth = 'flat'; b.mouth = 'flat'; }
  }

  // ================= pretending not to care (21 to 37)
  {
    // Ombo sips, eyes over the rim on the biscuit, then on the hand coming across the table.
    const sip = during(t, 21.4, AT.slam, 1.5, 0.3);
    cupB = { p: mixV(cupB.p, v3(0.6, 1.02, 0.07), sip), tilt: cupB.tilt - 0.45 * during(t, 22.6, AT.slam, 0.5, 0.2) };
    b.hands.near = mixV(b.hands.near, add(cupB.p, v3(0.065, 0.035, 0.01)), during(t, 21.2, 27.3, 0.3, 0.5));
    b.look = mixV(b.look, onPlate, during(t, 22, 26, 0.3, 0.12));
    b.look = mixV(b.look, faceA, during(t, 24.1, 24.9, 0.12, 0.12));
    const caughtYou = during(t, 26, 29.4, 0.1, 0.5);
    // Pell looks out of the window, whistling, while a hand walks toward the plate.
    const away = during(t, 21.2, 26.75, 0.9, 0.2);
    a.headYaw -= 0.95 * away;
    a.headPitch -= 0.12 * away;
    a.look = mixV(a.look, WINDOW, away);
    a.look = mixV(a.look, onPlate, during(t, 24.4, 25.1, 0.12, 0.12));
    if (away > 0.5) { a.mouth = 'o'; a.open = 0.15; a.bob += Math.sin(t * 5) * 0.006; }
    const walk = ease(span(t, 22.5, 26.4));
    const creep = during(t, 22.5, 30.1, 0.3, 1.2);
    const startle = during(t, AT.slam, 27.2, 0.05, 0.4);
    const dusting = during(t, 27.2, 29, 0.25, 0.3);
    a.hands.near = mixV(a.hands.near, v3(lerp(-0.4, -0.17, walk) + Math.sin(f * 30) * 0.045 * dusting,
      T + 0.04 + 0.035 * Math.abs(Math.sin(walk * Math.PI * 6)) * (1 - startle) * (1 - dusting) + 0.07 * startle, 0.12 - 0.06 * walk), creep);
    b.look = mixV(b.look, v3(-0.2, T + 0.04, 0.08), during(t, 26, 26.9, 0.08, 0.2));
    b.brow -= 0.85 * caughtYou;
    b.squint += 0.5 * caughtYou;
    if (caughtYou > 0.4) b.mouth = 'flat';
    a.eye += 0.35 * startle;
    a.bob += 0.035 * startle;
    // Nothing to see here. Eyes on the ceiling.
    const innocent = during(t, 27.6, 29.4, 0.25, 0.3);
    a.look = mixV(a.look, CEILING, innocent);
    if (innocent > 0.4) { a.mouth = 'o'; a.open = 0.15; }
  }

  // ================= the stand-off (37 to 53.6)
  {
    const duel = during(t, AT.standOff, AT.lunge, 1.4, 0.05);
    b.brow -= 0.7 * during(t, AT.standOff, 37.7, 0.3, 0.2);
    const closing = ease(span(t, 38.5, 52.5));
    const twitchA = twitch(t, [[41.2, 41.7], [46, 46.45], [49.5, 50], [51.6, 52.1]]);
    const twitchB = twitch(t, [[43.5, 44], [47.6, 48.05], [49.6, 50.1], [51.9, 52.3]]);
    a.hands.near = mixV(a.hands.near, v3(-0.43 + 0.05 * closing + Math.sin(f * 47) * 0.011 * twitchA, T + 0.1 + Math.sin(f * 53) * 0.008 * twitchA, 0.16), duel);
    a.hands.far = mixV(a.hands.far, v3(-0.43 + 0.05 * closing, T + 0.1, -0.16), duel);
    b.hands.near = mixV(b.hands.near, v3(0.43 - 0.05 * closing + Math.sin(f * 43) * 0.011 * twitchB, T + 0.1 + Math.sin(f * 59) * 0.008 * twitchB, 0.16), duel);
    b.hands.far = mixV(b.hands.far, v3(0.43 - 0.05 * closing, T + 0.1, -0.16), duel);
    for (const p of [a, b]) {
      p.bob += 0.03 * duel;
      p.lean += (-0.05 + 0.15 * closing) * duel;
      p.squint += 0.7 * duel * (1 - ease(span(t, 53.1, 53.5)));
      p.brow -= 0.85 * duel;
      p.tense = duel * (0.35 + 0.65 * closing);
      if (duel > 0.4) p.mouth = 'flat';
    }
    if (duel > 0.4) b.mouth = 'pressed';
    // Eyes go to the biscuit and come back.
    for (const [from, to] of [[40.2, 40.8], [44.6, 45.1], [49, 49.4]] as const) a.look = mixV(a.look, onPlate, during(t, from, to, 0.07, 0.07));
    for (const [from, to] of [[41.8, 42.3], [46.8, 47.2], [50.4, 50.8]] as const) b.look = mixV(b.look, onPlate, during(t, from, to, 0.07, 0.07));
    b.sweat = Math.max(b.sweat, during(t, 44, AT.lunge, 0.5, 0.1));
    a.sweat = Math.max(a.sweat, during(t, 48.5, AT.lunge, 0.5, 0.1) * 0.8);
    // Ombo swallows. Pell's eye twitches.
    b.squash -= 0.035 * during(t, 46.3, 46.75, 0.12, 0.25);
    a.squint += 0.3 * Math.max(0, Math.sin(f * 38)) * during(t, 48.1, 48.7, 0.05, 0.1);
    // The last second: nothing moves at all, and then the eyes go wide.
    const now = during(t, 53.2, AT.hit, 0.2, 0.05);
    a.eye += 0.3 * now;
    b.eye += 0.3 * now;
  }

  // ================= the draw (53.6 to 59.6)
  const thingSoon = thingPlace(t);
  {
    const lunge = ease(span(t, AT.lunge, AT.hit));
    const held = lunge * (1 - ease(span(t, 60.4, 62.6)));
    const flying = t >= AT.hit && t < AT.caught;
    const tau = t - AT.hit;
    const sky = v3(0, T + 0.03 + 1.1 * (1 - ((tau - 1.1) / 1.2) ** 2), 0);
    const up = during(t, AT.hit, AT.caught, 0.2, 0.25);
    // Both hands arrive at once; then they hang in the air, palms up, waiting for it to come down.
    a.hands.near = mixV(a.hands.near, mixV(v3(-0.05, T + 0.07, 0.02), v3(-0.14, T + 0.2, 0.05), ease(span(t, AT.hit, 54.5))), held);
    a.hands.far = mixV(a.hands.far, v3(-0.24, T + 0.16, -0.1), held);
    b.hands.near = mixV(b.hands.near, mixV(v3(0.05, T + 0.07, 0.02), v3(0.14, T + 0.2, 0.05), ease(span(t, AT.hit, 54.5))), held);
    b.hands.far = mixV(b.hands.far, v3(0.24, T + 0.16, -0.1), held);
    a.lean += 0.3 * held;
    b.lean += 0.32 * held;
    const stunned = during(t, AT.hit, 62.6, 0.1, 0.6);
    for (const p of [a, b]) {
      p.headPitch -= 0.5 * up * Math.sin(Math.PI * clamp01(tau / 2.25)) ** 0.5;
      if (flying) p.look = sky;
      p.eye += 0.35 * stunned;
      p.brow += stunned;
      if (t >= AT.lunge && t < AT.hit) p.mouth = 'pressed';
      else if (t >= AT.hit && t < 59) { p.mouth = 'o'; p.open = t < AT.caught ? 0.8 : 0.45; }
      else if (t >= 59 && t < 63.4) p.mouth = 'flat';
    }
    // It lands in the middle of the table, in somebody's mouth. They watch it all the way home.
    if (t >= AT.caught && t < 61.9) {
      const where = t < AT.gone ? add(thingSoon.p, v3(0, 0.06, 0)) : hideout;
      a.look = where;
      b.look = where;
    }
  }

  // ================= what just happened (59.6 to 69)
  {
    // A long look at the teapot. A long look at each other. Then it is too funny.
    const shudder = during(t, 63.3, AT.laugh, 0.3, 0.1);
    const laugh = during(t, AT.laugh, 72.4, 0.25, 1.6);
    const calm = ease(span(t, 68.6, 72));
    for (const [p, phase] of [[a, 0], [b, 0.9]] as const) {
      p.bob += Math.sin(f * 40 + phase) * 0.004 * shudder;
      if (shudder > 0.4 && t < AT.laugh) p.mouth = 'wobble';
      if (laugh > 0.25) {
        const ha = Math.abs(Math.sin(f * 11 + phase));
        p.happy = Math.max(p.happy, laugh > 0.5 ? 1 : 0);
        p.mouth = 'laugh';
        p.open = lerp(0.55 + 0.45 * ha, 0.3, calm);
        p.bob += ha * lerp(0.022, 0.006, calm) * laugh;
        p.lean += (Math.sin(t * 1.9 + phase * 2) * 0.07 + 0.05) * laugh;
        p.headPitch -= 0.14 * laugh * (1 - calm);
        p.brow += 0.5 * laugh;
      }
    }
    // Ombo thumps the table. Pell wipes an eye.
    const thump = during(t, 65, 67.8, 0.2, 0.3);
    b.hands.near = mixV(b.hands.near, v3(0.36, T + 0.04 + 0.11 * Math.abs(Math.cos((t - 65.2) * Math.PI / 0.7)), 0.14), thump);
    const wipe = during(t, 66.4, 68.4, 0.4, 0.4);
    const head = headOf('a', a);
    a.hands.near = mixV(a.hands.near, v3(head.x + 0.15, head.y + 0.04 + Math.sin(t * 9) * 0.012, 0.13), wipe);
  }

  // ================= the tin (69 to the end)
  {
    // Ombo, still laughing, reaches down beside the stool and comes up with a full tin.
    const fetch = during(t, 69.2, 72.6, 1.2, 0.6);
    tinP = KV(t, [[70.7, v3(1.02, 0.3, -0.3)], [71.3, v3(0.72, 1.02, -0.22)], [AT.tin, TIN_SIDE, 'i'], [75.6, TIN_SIDE], [76.4, TIN_MIDDLE]]);
    b.hands.far = mixV(b.hands.far, t < 70.7 ? v3(1.1, 0.34, -0.3) : add(tinP, v3(0.1, 0.04, -0.01)), fetch);
    b.lean -= 0.16 * during(t, 69.4, 71.3, 0.8, 0.5);
    b.headYaw -= 0.5 * during(t, 69.5, 71, 0.6, 0.5);
    // Pell stops laughing. Looks at the tin. Looks at Ombo.
    const stare = during(t, 72.2, 74.7, 0.25, 0.3);
    if (stare > 0.3) { a.happy = 0; a.mouth = 'flat'; a.open = 0; }
    a.look = mixV(a.look, add(tinP, v3(0, 0.06, 0)), during(t, 71.9, 73.2, 0.15, 0.15));
    a.brow -= 0.55 * stare;
    a.squint += 0.35 * stare;
    a.eye = t > 73.75 && t < 73.95 ? 0 : a.eye;
    // The lid comes off. Ombo sees the look, and has the grace to sweat.
    const sheepish = during(t, 73.2, 75, 0.25, 0.4);
    if (sheepish > 0.3) { b.happy = 0; b.mouth = 'grin'; b.open = 0; }
    b.brow += 0.7 * sheepish;
    b.sweat = Math.max(b.sweat, sheepish);
    b.bob += 0.02 * during(t, 73.8, 74.5, 0.2, 0.3);
    b.look = mixV(b.look, CEILING, during(t, 73.9, 74.4, 0.1, 0.1));
    // And Pell cannot keep it up.
    const giveIn = during(t, 74.8, 76, 0.2, 0.3);
    a.headYaw += Math.sin((t - 74.9) * 8.5) * 0.15 * during(t, 74.9, 75.8, 0.2, 0.2);
    a.happy = Math.max(a.happy, giveIn);
    if (giveIn > 0.3) a.mouth = 'grin';
    a.bob += Math.abs(Math.sin(f * 10)) * 0.012 * giveIn;
    // Ombo pushes the tin to the middle. One each.
    const share = during(t, 75.4, 76.9, 0.35, 0.4);
    b.hands.far = mixV(b.hands.far, add(tinP, v3(0.11, 0.045, -0.01)), share);
    b.lean += 0.2 * share;
    const eat = (p: Pose, who: Who, start: number, mouthAt: V3, restAt: V3, hand: 'near' | 'far') => {
      const dip = add(tinP, v3(who === 'a' ? -0.035 : 0.035, 0.115, 0.02));
      const at = KV(t, [[start, p.hands[hand]], [start + 0.75, dip], [start + 0.95, dip], [start + 1.9, mouthAt], [start + 2.4, mouthAt], [start + 3.1, restAt]]);
      const using = ease(span(t, start, start + 0.3));
      p.hands[hand] = mixV(p.hands[hand], at, using);
      p.lean += 0.22 * during(t, start + 0.1, start + 1.5, 0.5, 0.5);
      const bite = start + 2.05;
      const mine = bites[who];
      mine.visible = t >= start + 0.85;
      mine.bitten = t >= bite;
      mine.p = add(p.hands[hand], v3(CAST[who].dir * 0.045, 0.025, 0));
      mine.spin = 1.25;
      if (t >= bite && t < 84.3 && p.mouth !== 'laugh') p.mouth = 'chew';
      if (t >= bite) p.bob += Math.abs(Math.sin(f * 9 + (who === 'a' ? 0 : 1))) * 0.006;
      return bite;
    };
    if (t >= 76.5) eat(a, 'a', 76.5, v3(-0.6, 1.3, 0.09), v3(-0.5, 1.08, 0.14), 'near');
    if (t >= 77.3) eat(b, 'b', 77.3, v3(0.57, 1.03, 0.09), v3(0.5, 0.96, 0.17), 'near');
    // Somebody else is chewing. Pell sees it first.
    const spotted = add(v3(0.17, T, -0.41), v3(0, 0.06, 0));
    a.look = mixV(a.look, spotted, during(t, 79.8, 82.6, 0.12, 0.4));
    b.look = mixV(b.look, spotted, during(t, 80.4, 82.6, 0.12, 0.4));
    a.brow += 0.7 * during(t, 79.8, 81, 0.15, 0.3);
    b.brow += 0.7 * during(t, 80.4, 81.2, 0.15, 0.3);
    if (t > 79.9 && t < 81.2) a.mouth = 'flat';
    if (t > 80.5 && t < 81.2) b.mouth = 'flat';
    // Well, why not. Biscuits up.
    const cheers = during(t, 81.3, 82.7, 0.35, 0.5);
    a.hands.near = mixV(a.hands.near, v3(-0.46, 1.3, 0.2), cheers);
    b.hands.near = mixV(b.hands.near, v3(0.46, 1.14, 0.2), cheers);
    bites.a.p = add(a.hands.near, v3(0.045, 0.025, 0));
    bites.b.p = add(b.hands.near, v3(-0.045, 0.025, 0));
    if (cheers > 0.3) { a.mouth = 'smile'; b.mouth = 'grin'; }
    const content = ease(span(t, 82.7, 83.2));
    a.happy = Math.max(a.happy, content);
    b.happy = Math.max(b.happy, content);
  }

  for (const [who, p] of [['a', a], ['b', b]] as const) {
    if (blinking(who, t, f) && p.happy < 0.5 && p.eye < 1.15) p.eye = 0;
  }

  const thing = thingAt(t, a, b, plate);
  const biscuit = biscuitAt(t, plate, thing);
  // What is left of it, once the visitor comes back out.
  if (thing.here && t >= AT.gone && t < 82) {
    bites.thing = { p: add(thing.p, v3(Math.sin(thing.yaw) * 0.085, 0.009, Math.cos(thing.yaw) * 0.085)), spin: 0, turn: thing.yaw + 2.2, bitten: true, visible: true };
  }
  const lidUp = during(t, 72.1, 73.1, 0.3, 0.45);
  const lidAcross = ease(span(t, 72.3, 73.05));
  const tin = {
    here: t >= 70.7,
    p: tinP,
    lid: add(mixV(add(tinP, v3(0, 0.075, 0)), LID_REST, lidAcross), v3(0, 0.16 * lidUp, 0)),
    lidTilt: 0.5 * lidUp,
  };
  // Ombo's other hand takes the lid off.
  if (t > 71.7 && t < 73.6) b.hands.near = mixV(b.hands.near, add(tin.lid, v3(0.02, 0.035, 0.05)), during(t, 71.7, 73.6, 0.35, 0.45));

  const fade = Math.max(1 - ease(span(f, 0, 0.6)), ease(span(f, DURATION - 1, DURATION - 0.1)));
  memo = { t, a, b, plate, biscuit, bites, cupA: { p: CUP_A, tilt: 0 }, cupB, tin, thing, rattle: rattleAt(t), fade };
  return memo;
}

// ---------------------------------------------------------------- for the editor

export interface Interest {
  target: Target;
  p: V3;
  r: number;
  /** A place rather than a thing: counts only when the eyes are on nothing else. */
  weak?: boolean;
  /** Small, and what everyone looks at while it is there: a look near it is a look at it. */
  draws?: boolean;
}

/** What a viewer could be looking at, and where it is. */
export function interestsAt(film: number): Interest[] {
  const w = worldAt(film);
  const t = storyTime(film);
  const out: Interest[] = [];
  for (const who of ['a', 'b'] as const) {
    const head = headOf(who, w[who]);
    out.push({ target: who, p: head, r: CAST[who].headR * 1.1 });
    out.push({ target: who, p: v3(CAST[who].seat + CAST[who].dir * 0.04, (head.y + T) / 2 - 0.02, 0), r: who === 'a' ? 0.2 : 0.26 });
  }
  // The last biscuit, on its plate and in the air. Once it lands on the visitor, looking at it is looking at the visitor.
// The table is always something to look at: the biscuit, then the plate it left, then the tin.
  if (t < AT.caught) out.push({ target: 'prop', p: w.biscuit.p, r: t < AT.hit ? 0.13 : 0.09 });
  else if (w.tin.here && t >= AT.tin - 0.3) out.push({ target: 'prop', p: add(w.tin.p, v3(0, 0.05, 0)), r: 0.12 });
  else out.push({ target: 'prop', p: add(w.plate.p, v3(0, 0.01, 0)), r: 0.13 });
  if (w.thing.out) out.push({ target: 'thing', p: add(w.thing.p, v3(0, 0.055, 0)), r: 0.075, draws: true });
  // And the table top with the tea things on it: eyes resting on bare table are on the table, not on nobody.
  out.push({ target: 'prop', p: v3(0, T + 0.05, 0), r: TABLE_TOP, weak: true });
  return out;
}

const TABLE_TOP = 0.32;

/** What a character is looking at: where the viewer's eyes go if they follow that look. */
export function eyelineOf(who: Who, t: number): Target | null {
  const w = worldAt(t);
  const look = w[who].look;
  let best: Target | null = null;
  let bestD = 0.28;
  for (const interest of interestsAt(t)) {
    if (interest.target === who || interest.weak) continue;
    const d = distance(look, interest.p) - interest.r;
    if (d < bestD) { best = interest.target; bestD = d; }
  }
  return best;
}

/** Moments worth a still, for checking the look of the film by eye. Film seconds. */
export const STORY_BEATS: readonly { t: number; label: string }[] = ([
  [2, 'tea'], [5.9, 'one left'], [10.8, 'after you'], [16.6, 'no, you'], [19.3, 'fixed smiles'], [25, 'the hand'], [26.7, 'the cup'],
  [28.6, 'nothing to see'], [38.6, 'stand-off'], [44, 'the visitor'], [49.8, 'closer'], [53.9, 'the draw'], [55, 'up it goes'], [57, 'caught'],
  [58.8, 'away with it'], [62.4, 'well'], [66.2, 'laughing'], [73.5, 'the tin'], [78.6, 'one each'], [80.9, 'seen'], [83.4, 'three of them'],
] as const).map(([story, label]) => ({ t: Math.round(whenIs(story) * 100) / 100, label }));
