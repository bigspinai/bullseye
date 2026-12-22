// The cameras: twenty-one set-ups, grouped by who they are of (everyone, Pell, Ombo, what
// is on the table, the visitor). Each is a real position in the room with its own lens,
// and each is a pure function of film time: an operator who follows the action a little,
// and a slow push in as the stand-off tightens. All of them stay on the near side of the
// line between the two characters (the overheads look straight down with the same side
// up), so Pell is always on the left of the screen and Ombo on the right, whatever the cut.
import type { ShotId } from './cuts';
import { AT, CAST, DURATION, T, add, browOf, headOf, mixV, storyTime, v3, whenIs, worldAt, type V3, type Who } from './story';

export interface CameraPose {
  pos: V3;
  target: V3;
  up: V3;
  /** Vertical field of view, degrees. */
  fov: number;
}

/** The film is in scope: wide enough for two faces and the table between them. */
export const ASPECT = 2.39;

const UP = v3(0, 1, 0);
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ease = (u: number) => { const x = clamp01(u); return x * x * (3 - 2 * x); };
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));

/** Where an operator holds a face: most of the way to where the head has gone, never jerked by a bob. */
function face(who: Who, t: number): V3 {
  const rest = v3(CAST[who].seat, CAST[who].headY, 0);
  const now = headOf(who, worldAt(t)[who]);
  const before = headOf(who, worldAt(Math.max(0, t - 0.12))[who]);
  return mixV(rest, mixV(now, before, 0.5), 0.9);
}

/** The point between the eyes. A lens this long has to stay on it exactly, so there is almost no lag. */
function brow(who: Who, t: number): V3 {
  return mixV(browOf(who, worldAt(t)[who]), browOf(who, worldAt(Math.max(0, t - 0.05))[who]), 0.4);
}

/** A hand-held breath: a few millimetres, slowly, so no frame is ever quite still. */
function breathe(t: number, seed: number, amount: number): V3 {
  return v3(Math.sin(t * 0.37 + seed) * amount, Math.sin(t * 0.29 + seed * 2.3) * amount * 0.7, 0);
}

const VISITOR_UP = whenIs(27.6);
/** The small visitor, followed smoothly: a hop every half second would shake a camera that tracked it exactly. */
function visitor(t: number): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const back of [0, 0.06, 0.12, 0.18]) {
    const thing = worldAt(Math.max(VISITOR_UP, t - back)).thing;
    x += thing.p.x / 4;
    y += Math.max(T, thing.p.y) / 4;
    z += thing.p.z / 4;
  }
  return v3(x, y, z);
}

/**
 * What the table cameras follow: the last biscuit on its plate, then through the air and
 * off on the visitor's head, then the empty middle of the table, then Ombo's tin.
 */
function prize(t: number): V3 {
  const s = storyTime(t);
  const w = worldAt(t);
  if (s < AT.hit) return v3(w.plate.p.x, T + 0.03, 0);
  if (s < AT.gone) return mixV(w.biscuit.p, worldAt(Math.max(0, t - 0.06)).biscuit.p, 0.5);
  const hidden = v3(0.035, T + 0.113, -0.455);
  // With the biscuit gone, what is left to film on the table is the plate it was on, knocked aside in the grab.
  const middle = v3(w.plate.p.x, T + 0.03, w.plate.p.z);
  const empty = mixV(hidden, middle, ease(span(s, AT.gone, AT.gone + 1.5)));
  return mixV(empty, add(w.tin.p, v3(0, 0.04, 0)), ease(span(s, AT.tin - 0.6, AT.tin + 0.4)));
}

export function cameraAt(shot: ShotId, t: number): CameraPose {
  const s = storyTime(t);
  // How far into the stand-off we are: the lenses tighten with it.
  const tension = ease(span(s, AT.standOff, AT.lunge - 0.6)) * (1 - ease(span(s, AT.hit, AT.hit + 0.4)));
  switch (shot) {
    // ---- everyone
    case 'master': {
      // The whole room. It creeps in over the length of the film.
      const push = 0.5 * span(t, 0, DURATION * 0.93) + 0.25 * tension;
      return { pos: add(v3(0, 1.3, 4.5 - push), breathe(t, 0, 0.004)), target: v3(0, 1.08, 0), up: UP, fov: 24 };
    }
    case 'two':
      // Lower and nearer, a little to Pell's side: the table between them like a horizon.
      return { pos: add(v3(-0.45, 1.0, 3.05 - 0.2 * tension), breathe(t, 1, 0.004)), target: v3(0.03, 1.2, 0), up: UP, fov: 24 };
    case 'low': {
      // On the table's own level, looking up: the biscuit on the skyline and the two of them looming.
      // When it flies, the camera tips up after it.
      const biscuit = worldAt(t).biscuit;
      const flight = biscuit.visible && s >= AT.hit ? clamp01((biscuit.p.y - T) / 1.1) : 0;
      const follow = ease(span(s, AT.hit, AT.hit + 0.3)) * (1 - ease(span(s, AT.land, AT.land + 0.8)));
      return { pos: add(v3(0, 0.82, 2.55 - 0.2 * tension), breathe(t, 2, 0.003)), target: v3(0, 1.24 + 0.3 * flight * follow, 0), up: UP, fov: 30 - 2 * tension };
    }
    case 'top':
      // Straight down from where the lamp hangs: the table as a clock face, hands coming in from both sides.
      return { pos: v3(0, 3.35, 0.02), target: v3(0, T, 0.02), up: v3(0, 0, -1), fov: 29.5 - tension };
    case 'high':
      // From high in the corner behind Pell's shoulder: two small people and a very small problem.
      return { pos: add(v3(-1.9, 2.45, 3.0), breathe(t, 11, 0.004)), target: v3(0.05, 0.9, 0), up: UP, fov: 25 - tension };

    // ---- Pell
    case 'medA': {
      // From the front: Pell and Pell's side of the table, hands and all.
      const at = face('a', t);
      return { pos: add(v3(-0.25, 1.28, 2.6), breathe(t, 12, 0.004)), target: add(at, v3(0.2, -0.22, 0)), up: UP, fov: 22 - tension };
    }
    case 'otsA':
      // Pell, over Ombo's shoulder.
      return { pos: add(v3(1.78, 1.3, 0.74), breathe(t, 3, 0.004)), target: mixV(face('a', t), v3(0.2, 1.05, 0), 0.34), up: UP, fov: 19 };
    case 'closeA': {
      const at = face('a', t);
      return { pos: add(v3(0.1, at.y - 0.03, 1.3), breathe(t, 5, 0.003)), target: add(at, v3(0.13, -0.015, 0)), up: UP, fov: 16 - 1.5 * tension };
    }
    case 'lowA': {
      // From the table's edge, looking up: Pell as the biscuit sees Pell.
      const at = face('a', t);
      return { pos: add(v3(-0.1, 0.95, 1.1), breathe(t, 13, 0.003)), target: add(at, v3(0.04, -0.03, 0)), up: UP, fov: 29 - 1.5 * tension };
    }
    case 'eyesA': {
      // Just the eyes, the width of the screen.
      const at = brow('a', t);
      return { pos: add(add(at, v3(1.0, 0.02, 1.12)), breathe(t, 7, 0.002)), target: add(at, v3(0, -0.012, 0)), up: UP, fov: 6.2 - 0.9 * tension };
    }

    // ---- Ombo
    case 'medB': {
      const at = face('b', t);
      return { pos: add(v3(0.25, 1.1, 2.6), breathe(t, 14, 0.004)), target: add(at, v3(-0.1, -0.13, 0)), up: UP, fov: 22 - tension };
    }
    case 'otsB':
      // Ombo, over Pell's shoulder: from higher, since Pell is the tall one.
      return { pos: add(v3(-1.8, 1.52, 0.74), breathe(t, 4, 0.004)), target: mixV(face('b', t), v3(-0.2, 1.05, 0), 0.34), up: UP, fov: 19 };
    case 'closeB': {
      const at = face('b', t);
      return { pos: add(v3(-0.1, at.y + 0.02, 1.3), breathe(t, 6, 0.003)), target: add(at, v3(-0.13, -0.01, 0)), up: UP, fov: 19 - 1.5 * tension };
    }
    case 'lowB': {
      const at = face('b', t);
      return { pos: add(v3(0.1, 0.84, 1.1), breathe(t, 15, 0.003)), target: add(at, v3(-0.04, 0, 0)), up: UP, fov: 35 - 1.5 * tension };
    }
    case 'eyesB': {
      const at = brow('b', t);
      return { pos: add(add(at, v3(-1.0, 0.02, 1.12)), breathe(t, 8, 0.002)), target: add(at, v3(0, 0, 0)), up: UP, fov: 7.6 - 1.1 * tension };
    }

    // ---- what is on the table
    case 'plate': {
      // From above the rim. It follows the plate when the plate is pushed about, the biscuit when it flies, and the tin.
      const at = prize(t);
      return { pos: add(v3(at.x * 0.4, 1.5, 1.2), breathe(t, 9, 0.003)), target: v3(at.x * 0.8, at.y, at.z * 0.8 - 0.03), up: UP, fov: 19 - 2 * tension };
    }
    case 'skyline': {
      // At the table's own height: the biscuit as a monument, hands on either horizon.
      const at = prize(t);
      return { pos: add(v3(at.x * 0.3, T + 0.06, 0.95), breathe(t, 16, 0.002)), target: v3(at.x * 0.7, at.y + 0.04, at.z * 0.5), up: UP, fov: 24 - 2 * tension };
    }
    case 'plateTop': {
      // Straight down, close: the plate as a target. It slides over to the empty plate while that is all there is.
      const w = worldAt(t);
      const empty = ease(span(s, AT.gone, AT.gone + 1.5)) * (1 - ease(span(s, AT.tin - 0.6, AT.tin + 0.4)));
      const x = w.plate.p.x * 0.7 * empty;
      const z = 0.02 + w.plate.p.z * 0.75 * empty;
      return { pos: v3(x, 2.3, z), target: v3(x, T, z), up: v3(0, 0, -1), fov: 14 - tension + 2 * empty };
    }

    // ---- the visitor
    case 'thing': {
      // Down at the visitor's level, among the tea things.
      const at = visitor(t);
      return { pos: add(v3(at.x * 0.55 + 0.1, T + 0.105, at.z + 0.8), breathe(t, 10, 0.002)), target: v3(at.x, at.y + 0.058, at.z), up: UP, fov: 13 };
    }
    case 'thingHigh': {
      // From above: how small it is, out there between the hands.
      const at = visitor(t);
      return { pos: add(v3(at.x * 0.5, T + 0.62, at.z + 0.75), breathe(t, 17, 0.002)), target: v3(at.x, at.y + 0.04, at.z), up: UP, fov: 17 };
    }
    case 'thingLow': {
      // From the tablecloth, looking up past it: the world as the visitor has it.
      const at = visitor(t);
      return { pos: add(v3(at.x + 0.17, T + 0.05, at.z + 0.4), breathe(t, 18, 0.001)), target: v3(at.x - 0.01, at.y + 0.14, at.z - 0.1), up: UP, fov: 36 };
    }
  }
}

// ---------------------------------------------------------------- projection

const sub = (a: V3, b: V3): V3 => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: V3, b: V3): V3 => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const unit = (a: V3): V3 => { const n = Math.hypot(a.x, a.y, a.z) || 1; return v3(a.x / n, a.y / n, a.z / n); };

export interface Projected {
  /** 0..1 across the frame from the left, and down it from the top. Outside that range: out of frame. */
  u: number;
  v: number;
  /** Metres in front of the camera. Zero or less: behind it. */
  depth: number;
  /** Frame heights per metre at that depth: how big things there look. */
  scale: number;
}

/** Where a point in the room lands in a camera's frame. The same sum three.js does, without three.js. */
export function project(camera: CameraPose, p: V3, aspect = ASPECT): Projected {
  const forward = unit(sub(camera.target, camera.pos));
  const right = unit(cross(forward, camera.up));
  const upward = cross(right, forward);
  const d = sub(p, camera.pos);
  const depth = dot(d, forward);
  const half = Math.tan((camera.fov * Math.PI) / 360);
  if (depth <= 1e-6) return { u: NaN, v: NaN, depth, scale: 0 };
  return { u: 0.5 + dot(d, right) / (2 * depth * half * aspect), v: 0.5 - dot(d, upward) / (2 * depth * half), depth, scale: 1 / (2 * depth * half) };
}
