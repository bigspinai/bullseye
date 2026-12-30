// How the story begins: you wake in your bed, there are two ways into the room, and then someone is there.
// It also brings in the display, a part at a time, each as it first means something: a bar with each way in, the
// ring with the first stare, and the clock with the night. It takes 6 to 8 seconds, moves on as soon as it can,
// and never waits long for anything. Nobody can get in yet.
//
// It runs the night's own rules on a night whose clock stands still. When it is over, `handover` says where
// everyone stands, and the real night starts from exactly there. No DOM, no clock of its own.
import { Night, type NightOptions, type Start } from './night';
import type { Side } from './zones';

/** Where each stands when it is first seen here. */
const COMES_AT: Record<Side, number> = { door: 6, window: 4 };
/** What has happened since the current line came up. */
interface Since {
  /** Seconds each way in has been looked at. */
  looked: Record<Side, number>;
  /** Places the one in the corridor has come nearer while nobody was looking at it. */
  nearer: number;
  /** Seconds since a ring last closed and drove one back, or Infinity. */
  driven: number;
  here: Record<Side, boolean>;
}
type Name = 'door' | 'window' | 'stare' | 'another';
interface Moment {
  name: Name;
  line: string;
  /** Shown at least this long, and at most this long, seconds. */
  least: number;
  most: number;
  done(since: Since): boolean;
  /** Who this is about. Passed over if they have not come: a line never speaks of someone who is not there. */
  needs?: Side;
  /** Who comes, once this has lasted a moment and nobody is looking there. */
  brings?: Side;
  /** Only a blink moves anyone: neither neglect nor a long look does yet. */
  calm?: boolean;
  /** While this is up, readings show how far off the tracker is on that side. */
  asks?: Side;
}

export const MOMENTS: readonly Moment[] = [
  { name: 'door', line: 'You wake in your bed. The door is open.', least: 1.3, most: 4, asks: 'door', done: s => s.looked.door >= 0.4 },
  { name: 'window', line: 'And there is the window. Two ways in.', least: 1.2, most: 4, asks: 'window', brings: 'door', calm: true, done: s => s.looked.window >= 0.4 && s.here.door },
  { name: 'stare', line: 'Someone is in the corridor. Stare until the light closes round the door.', least: 1.6, most: 5.5, needs: 'door', brings: 'window', done: s => s.driven >= 0.5 && s.driven < 60 },
  // The door's bar runs down while this is being read and looked at.
  { name: 'another', line: 'Now one at the window. If a bar runs out, it gets in.', least: 1.8, most: 4, needs: 'window', done: s => s.looked.window >= 0.5 && s.nearer >= 1 },
];

export class Opening {
  readonly night: Night;
  private at = 0;
  private startedT = 0;
  private lastT = 0;
  private drivenT = -Infinity;
  private wasDriven = false;
  private place = COMES_AT.door;
  private nearer = 0;
  private looked: Record<Side, number> = { door: 0, window: 0 };
  private text = '';

  constructor(options: Omit<NightOptions, 'opening' | 'tuning' | 'start'>) {
    this.night = new Night({ ...options, opening: true });
    this.begin(0);
  }

  get line(): string { return this.text; }
  get moment(): Name | null { return MOMENTS[this.at]?.name ?? null; }
  /** Which parts of the display have been brought in. */
  get shows(): { door: boolean; window: boolean; clock: boolean } { return { door: true, window: this.at >= 1, clock: false }; }
  /** Over, and the eyes are open: the night never starts half way through a blink. */
  get done(): boolean { return this.at >= MOMENTS.length && !this.night.snapshot().shut; }
  /** Where everyone stands, for the night to go on from. */
  get handover(): Start { return this.night.handover(); }

  private since(): Since {
    const { door, window } = this.night.snapshot();
    return { looked: this.looked, here: { door: door.here, window: window.here }, nearer: this.nearer, driven: this.night.t - this.drivenT };
  }

  private begin(at: number, before: Since = this.since()): void {
    for (; at < MOMENTS.length; at++) {
      const { needs } = MOMENTS[at]!;
      if (!needs || before.here[needs]) break;
      this.night.bring(needs, COMES_AT[needs]);
      if (this.night.snapshot()[needs].here) break;
    }
    this.at = at;
    const next = MOMENTS[at];
    this.night.calm = next?.calm ?? false;
    this.night.asking = next?.asks ?? null;
    if (!next) return;
    this.text = next.line;
    this.startedT = this.night.t;
    this.looked = { door: 0, window: 0 };
    this.nearer = 0;
  }

  update(now: number): void {
    const { night } = this;
    night.update(now);
    // Seconds that stand still while the viewer's face is lost.
    const dt = night.t - this.lastT;
    this.lastT = night.t;
    const { door, window, watching, lost } = night.snapshot();
    if (watching && !lost) this.looked[watching] += dt;
    if (door.here) {
      if (door.place > this.place && watching !== 'door') this.nearer += door.place - this.place;
      this.place = door.place;
    }
    const driven = door.driven || window.driven;
    if (driven && !this.wasDriven) this.drivenT = night.t;
    this.wasDriven = driven;

    const moment = MOMENTS[this.at];
    if (!moment) return;
    // Whoever should be here by now, comes as soon as nobody is looking there.
    const shown = night.t - this.startedT;
    MOMENTS.slice(0, this.at + 1).forEach(({ brings }, i) => {
      if (brings && !(brings === 'door' ? door : window).here && (i < this.at || shown > 0.5)) night.bring(brings, COMES_AT[brings]);
    });
    const since = this.since();
    if (shown < moment.least || (shown < moment.most && !moment.done(since))) return;
    this.begin(this.at + 1, since);
  }
}
