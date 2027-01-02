// Where each visitor stands at each of its places, and how big it looks. The paintings are made from this and
// nothing else, so what the tests measure here is what is on screen.
//
// Size is the size of the head, because that is what stays in view all the way: the body is cut off by the
// door frame and the sill. Far off the steps are small and there are many of them; close to, each is bigger.
// The share grows evenly, so no step stands out from its neighbours. The size at the edge (fingers, palms) is
// fixed; the rest follows from it.
import { DOOR } from './layout';
import { AT_THE_EDGE, NEAREST } from './tuning';

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** Straight lines between keys, by `at`. */
function between<T extends Record<string, number>>(keys: readonly (T & { at: number })[], v: number): T {
  let i = 1;
  while (i < keys.length - 1 && v > keys[i]!.at) i++;
  const a = keys[i - 1]!, b = keys[i]!;
  const k = clamp((v - a.at) / (b.at - a.at));
  return Object.fromEntries(Object.keys(a).map(key => [key, lerp(a[key as keyof T] as number, b[key as keyof T] as number, k)])) as unknown as T;
}

/** A standing figure's head is this share of its height across. */
export const HEAD = 0.068;
const TALL_EDGE = 92;
/** From this place on it is too tall for the doorway: it stoops and comes round the frame. */
export const LEANING = 12;
/** How much bigger each place looks than the one before: from this share at the first step to the next at LEANING, and on. */
const FAR_STEP = 1.08;
function sizes(atEdge: number, nearStep: number): (place: number) => number {
  const step = (p: number) => lerp(FAR_STEP, nearStep, clamp((p - 1) / (LEANING - 1)));
  const table = [1];
  for (let p = 1; p <= NEAREST; p++) table.push(table[p - 1]! * step(p));
  return place => (table[place]! / table[AT_THE_EDGE]!) * atEdge;
}
export const tallHead = sizes(TALL_EDGE, 1.135);

export interface Standing {
  /** Feet, and height in drawing units. */
  x: number; y: number; h: number;
  /** How far the neck leans out to the side, and how far the head has tipped, in radians. */
  neck: number; tip: number;
  /** Where each hand is, relative to the feet, in heights. */
  hands: [[number, number], [number, number]];
}
/** Down the corridor, by height. */
const WALK = [
  { at: 118, x: 299, y: 508, neck: 0.05, tip: 0.05, lx: -0.15, ly: -0.16, rx: 0.15, ry: -0.16 },
  { at: 212, x: 303, y: 548, neck: 0.45, tip: 0.3, lx: -0.17, ly: -0.1, rx: 0.16, ry: -0.1 },
  { at: 378, x: 294, y: 622, neck: 0.8, tip: 0.62, lx: -0.33, ly: -0.52, rx: 0.19, ry: -0.05 },
  { at: 574, x: 296, y: 742, neck: 1.05, tip: 0.95, lx: -0.23, ly: -0.05, rx: 0.24, ry: -0.4 },
] as const;
export function standing(place: number): Standing {
  const h = tallHead(place) / HEAD;
  const { x, y, neck, tip, lx, ly, rx, ry } = between(WALK, h);
  return { x, y, h, neck, tip, hands: [[lx, ly], [rx, ry]] };
}

export interface Leaning {
  /** The head: its middle, and its size against the painting's own (92 across). */
  x: number; y: number; scale: number;
  /** Where the near side of its coat hangs, against where it does at the edge. It starts across
   *  the doorway, draws aside to let the head down, and fills it again at the last. */
  coat: number;
  /** Where its far side is, from the left of the doorway. Past the frame, it is hidden by the wall. */
  far: number;
}
export function leaning(place: number): Leaning {
  const k = (place - LEANING) / (AT_THE_EDGE - LEANING);
  return {
    x: DOOR.x + lerp(96, 126, Math.min(1, k)) + Math.max(0, k - 1) * 40,
    y: DOOR.y + lerp(78, 178, Math.min(1, k)) + Math.max(0, k - 1) * 30,
    scale: tallHead(place) / TALL_EDGE,
    // Past the edge there is nowhere left to go but in: it looms.
    coat: k <= 1 ? lerp(-68, 0, k) : -26 * (place - AT_THE_EDGE),
    far: lerp(232, 345, Math.min(1, k)),
  };
}

/** Half the width of the Face, more or less. */
export const faceSize = sizes(148, 1.128);
export interface FacePlace { x: number; y: number; r: number; turn: number; detail: number }
/** It wanders a little on the way, always in the glass. */
const APPROACH = [
  { at: 0, x: 1166, y: 402, turn: 0, detail: 0.1 },
  { at: 5, x: 1236, y: 416, turn: 0.08, detail: 0.4 },
  { at: 11, x: 1208, y: 428, turn: -0.05, detail: 0.75 },
  { at: 15, x: 1238, y: 408, turn: 0.12, detail: 0.95 },
  { at: 18, x: 1252, y: 382, turn: -0.1, detail: 1 },
  { at: 20, x: 1254, y: 372, turn: -0.1, detail: 1 },
] as const;
export function facePlace(place: number): FacePlace {
  const { x, y, turn, detail } = between(APPROACH, place);
  return { x, y, turn, detail, r: faceSize(place) };
}

/** Its stance shifts from side to side with every place, never without one. */
export const stance = (place: number): 1 | -1 => (place % 2 ? 1 : -1);
export const PLACES = Array.from({ length: NEAREST + 1 }, (_, i) => i);
