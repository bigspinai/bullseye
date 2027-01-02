// Every number that shapes the night, in one place. Times are seconds of night; distances are in places.
//
// Each visitor stands in one of 21 places, 0 (far off) to 20 (as near as it can be without being in the
// room). Each place looks a little bigger than the one before, 8% far off and 13% close to (see steps.ts), and there is no hidden
// progress between what is counted and what is drawn:
//  - a blink moves everyone one place nearer, watched or not
//  - one nobody is watching also comes on by itself, a place at a time
//  - holding your eyes on one fills its ring. When the ring closes, it falls back some places, there and then
// The bots in bots.*.test.ts say what these numbers do to a run.

export type Level = 'gentle' | 'standard' | 'dread';
export type Beat = 'both' | 'lamp' | 'dawn';

/** Without the opening, the Tall One is there from the start and the Face comes this soon after. */
export const SECOND_AT = 1.5;
/** Where each stands when a night starts without the opening: near enough for every step to show. */
export const FIRST_PLACE = { door: 5, window: 4 } as const;
export const LAMP_AT = 15;
export const DAWN_AT = 33;
/** Sunrise. The title promises 45 seconds. */
export const NIGHT_S = 45;
export const BEATS: readonly { beat: Beat; from: number; to: number; name: string }[] = [
  { beat: 'both', from: 0, to: LAMP_AT, name: 'Two ways in' },
  { beat: 'lamp', from: LAMP_AT, to: DAWN_AT, name: 'The lamp dies' },
  { beat: 'dawn', from: DAWN_AT, to: NIGHT_S, name: 'Dawn' },
];
export const beatAt = (t: number) => BEATS.find(b => t < b.to) ?? BEATS[BEATS.length - 1]!;

/** The nearest place short of being in the room. */
export const NEAREST = 20;
/** Fingers round the frame, palms on the glass: from here on it could be next. */
export const AT_THE_EDGE = 18;
/** In the room: the night is lost. */
export const THROUGH = NEAREST + 1;

/** Straight lines between [time, value] points. */
export type Curve = readonly (readonly [number, number])[];
export function along(curve: Curve, t: number): number {
  const first = curve[0]!;
  if (t <= first[0]) return first[1];
  for (let i = 1; i < curve.length; i++) {
    const [t1, v1] = curve[i]!;
    const [t0, v0] = curve[i - 1]!;
    if (t <= t1) return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0 || 1);
  }
  return curve[curve.length - 1]![1];
}

export interface Tuning {
  /** Places a second gained by a visitor nobody is watching, on top of blinks. */
  advance: Curve;
  /** The longer it is left alone, the faster it comes: seconds unwatched against a multiple of `advance`. */
  alone: Curve;
  /** Neither can be pushed back past this place, and one that is behind it catches up while unwatched. */
  floor: Curve;
  /** Seconds of watching that close the ring, and how many places it then falls back. */
  hold: number;
  back: number;
  /** How often an unwatched one turns bold, times a second, and how fast it then comes, places a second. */
  boldness: Curve;
  boldRate: number;
}

const STANDARD: Tuning = {
  // Steady when left alone, with sudden rushes on top: the bars show which one to answer, and a rhythm does not.
  advance: [[0, 0.7]],
  alone: [[1.5, 1], [6, 1.8]],
  floor: [[0, 2], [LAMP_AT, 4], [DAWN_AT, 6], [NIGHT_S, 10]],
  hold: 1.7,
  back: 4,
  boldness: [[1.5, 0], [4, 0.5], [NIGHT_S, 0.6]],
  boldRate: 2.7,
};
/** The opening: brisk, and quick to give way, so each thing shows within seconds. */
export const OPENING: Tuning = {
  advance: [[0, 1.5]], alone: [[0, 1]], floor: [[0, 0]], hold: 1, back: 3, boldness: [[0, 0]], boldRate: 0,
};
/** In the opening they come no nearer than this. */
export const OPENING_NEAREST = 8;

const scaled = (t: Tuning, rate: number, hold: number): Tuning =>
  ({ ...t, advance: t.advance.map(([at, v]) => [at, v * rate] as const), hold: t.hold * hold });

export const TUNING: Record<Level, Tuning> = {
  gentle: scaled(STANDARD, 0.66, 0.9),
  standard: STANDARD,
  dread: scaled(STANDARD, 1.18, 1.05),
};

/**
 * Every blink costs everyone the same one place, so that it can be seen. What evens out people who blink
 * a lot and people who seldom do is how far a closed ring drives them back: further for those who blink more.
 * The lower limit is high on purpose: a camera that misses blinks must not make the night harder.
 */
export const USUAL_BLINKS = 15;
/** `back` is multiplied by 1 + slope x (blinks a minute / usual - 1), within these limits. */
export const BLINK_SCALE = { slope: 0.9, min: 0.88, max: 1.9 } as const;
/** The rate is measured over the first 25 seconds, starting from the usual rate with this many seconds' weight. */
export const BLINK_RATE = { until: 25, priorSeconds: 10 } as const;

/** A bold one keeps coming until it is looked at, or for this long. */
export const BOLD_S = 6;
/** Looking at one undoes what it had gained toward its next place, this many places a second. A glance does not undo it all. */
export const RECOVER = 0.6;
/** How much faster the ring empties than it fills once you look away: a wobbling reading costs little, a look elsewhere all of it. */
export const DRAIN = 3;

/** A closure up to this long is a blink and costs only the blink. Past it, both move as if unwatched. */
export const BLINK_MAX_MS = 450;
/** Shortest time between two places when coming on unwatched, ms. */
export const MOVE_GAP_MS = 380;
/** Time between two places when falling back, ms. */
export const BACK_GAP_MS = 130;
/** Shortest warning: seconds from the edge (fingers, palms) to coming in. */
export const LAST_WARNING_S = 2.5;
/** How long an entry waits for a reading taken since, so a late reading can still save you, ms. */
export const CONFIRM_MS = 900;
/** After a pause, nobody comes on by themselves for this long. */
export const RETURN_GRACE_S = 1.2;
