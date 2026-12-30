// What a game tells its player: how much is left between each of them and the room, how long until sunrise, and how
// much longer to stare. Drawn over the light, so it shows in the dark too.
//
// Each bar lies on the frame of its own way in, inside the area that counts as watching it: reading a bar never
// costs the look it is about. The ring is a light that closes round the frame, from the floor up both sides to the bar:
// large enough to be seen without looking at it, and never over whoever stands there.
// Everything here comes straight from the night's snapshot. Nothing is smoothed into saying something else.
import { h } from '../_demo-app/shared/dom';
import { DOOR, H, W, WINDOW, type Layout } from './layout';
import type { Snapshot, Told } from './night';
import { NIGHT_S, THROUGH } from './tuning';
import { SIDES, type Side } from './zones';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag: string, attrs: Record<string, string | number>, ...children: Node[]) => {
  const el = document.createElementNS(NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
};

const BAR = { w: 300, h: 13, y: 110 } as const;
/** Each bar is anchored at the outer side and runs out toward the middle of the room, like two players' health. */
const LEFT: Record<Side, number> = { door: DOOR.x, window: WINDOW.x + (WINDOW.w - BAR.w) / 2 };
const CLOCK = { x: (LEFT.door + BAR.w + LEFT.window) / 2, half: 190, y: BAR.y + BAR.h / 2 } as const;
const CIRCLE = 2 * Math.PI;
/** How far outside the opening the ring runs: on the frame, and inside the area that counts as watching. */
const ON_FRAME = 9;
/** Shares of the bar at which it changes colour. */
export const LOW = 0.45;
export const LAST = 0.2;
export const colourOf = (left: number) => (left <= LAST ? '#ef5350' : left <= LOW ? '#eda23f' : '#e6dfcd');

/** One half of the way round a frame: from the middle of its foot, up one side, to the middle of its top. */
function halfway(side: Side, to: 1 | -1, out: number): string {
  const { x, y, w, h: tall } = side === 'door' ? DOOR : WINDOW;
  const middle = x + w / 2, edge = middle + to * (w / 2 + out), top = y - out, foot = y + tall + out, r = 7;
  return `M${middle} ${foot}H${edge - to * r}Q${edge} ${foot} ${edge} ${foot - r}V${top + r}Q${edge} ${top} ${edge - to * r} ${top}H${middle}`;
}

export interface HudFrame {
  night: Snapshot;
  /** What there is to see yet. The opening brings the parts in one at a time. */
  shows: { door: boolean; window: boolean; clock: boolean };
  /** The way in a reading says is being looked at. Null without a reading. */
  lookedAt: Side | null;
  dt: number;
  /** Seconds, for the slow pulse. */
  sec: number;
}
export interface Hud {
  el: HTMLElement;
  place(layout: Layout): void;
  update(frame: HudFrame): void;
  tell(e: Told): void;
  /** Everything as at the start. */
  reset(): void;
  /** What is on screen now, for tests. */
  shown(): Record<Side, { bar: number; ring: number; alarm: number }> & { clock: string };
}

export function createHud(): Hud {
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'twi-hud' });
  const alarms = Object.fromEntries(SIDES.map(side => [side, h('div', { class: `twi-alarm ${side}` })])) as unknown as Record<Side, HTMLElement>;
  const el = h('div', { class: 'twi-over', 'aria-hidden': 'true' }, alarms.door, alarms.window, svg as unknown as HTMLElement);

  const parts = Object.fromEntries(SIDES.map(side => {
    const x = LEFT[side];
    const inner = side === 'door' ? x + BAR.w : x;
    const rect = (cls: string) => s('rect', { x, y: BAR.y, width: BAR.w, height: BAR.h, class: cls });
    const ghost = rect('ghost'), fill = rect('fill'), heal = rect('heal');
    const track = s('rect', { x: x - 3, y: BAR.y - 3, width: BAR.w + 6, height: BAR.h + 6, rx: 3, class: 'track' });
    const notches = s('path', { class: 'notches', d: Array.from({ length: THROUGH - 1 }, (_, i) => `M${(x + ((i + 1) * BAR.w) / THROUGH).toFixed(1)} ${BAR.y}v${BAR.h}`).join('') });
    // A shut eye, beside the end of the bar a blink has just bitten into.
    const ex = inner + (side === 'door' ? 24 : -24);
    const lid = s('path', { class: 'lid', d: `M${ex - 11} ${BAR.y + 3}q11 10 22 0M${ex - 7} ${BAR.y + 8}l-3 5M${ex} ${BAR.y + 10}v6M${ex + 7} ${BAR.y + 8}l3 5` });
    const bar = s('g', { class: 'bar' }, track, ghost, fill, heal, notches, lid);
    const round = halfway(side, -1, ON_FRAME) + halfway(side, 1, ON_FRAME);
    // Lengths count from 0 to 1 along each half, whatever its size.
    const arcs = ([-1, 1] as const).flatMap(to => ['ring-glow', 'ring-arc'].map(cls => s('path', { class: cls, d: halfway(side, to, ON_FRAME), pathLength: 1 })));
    const ring = s('g', { class: 'ring' }, s('path', { class: 'ring-track', d: round }), ...arcs);
    const burst = s('g', { class: 'burst' }, s('path', { class: 'ring-glow', d: round }), s('path', { class: 'ring-arc', d: round }));
    svg.append(bar, ring, burst);
    return [side, { bar, track, ghost, fill, heal, lid, ring, arcs, burst, ghostAt: 1, healFrom: 1, healS: 9, barOn: 0, ringOn: 0, lidS: 9, burstS: 9, shown: { bar: 1, ring: 0, alarm: 0 } }];
  })) as unknown as Record<Side, {
    bar: SVGElement; track: SVGElement; ghost: SVGElement; fill: SVGElement; heal: SVGElement; lid: SVGElement; ring: SVGElement; arcs: SVGElement[]; burst: SVGElement;
    ghostAt: number; healFrom: number; healS: number; barOn: number; ringOn: number; lidS: number; burstS: number;
    shown: { bar: number; ring: number; alarm: number };
  }>;

  // The night as a line, with the sun coming along it toward the window it will rise in.
  const seconds = s('text', { x: CLOCK.x, y: BAR.y - 8, class: 'seconds' });
  const from = CLOCK.x - CLOCK.half;
  const gone = s('rect', { x: from, y: CLOCK.y - 1.5, width: 0, height: 3, class: 'gone' });
  const sun = s('circle', { cx: from, cy: CLOCK.y, r: 7, class: 'sun' });
  const until = s('text', { x: CLOCK.x, y: CLOCK.y + 27, class: 'until' });
  until.textContent = 'until sunrise';
  const clock = s('g', { class: 'clock' }, s('rect', { x: from, y: CLOCK.y - 1.5, width: CLOCK.half * 2, height: 3, class: 'night' }), gone, sun, seconds, until);
  svg.append(clock);
  let clockOn = 0;
  let clockText = '';

  const toward = (v: number, to: number, dt: number, tau: number) => v + (to - v) * (1 - Math.exp(-dt / tau));
  /** A stretch of a bar between two shares of it, from the outer end. */
  const span = (bar: SVGElement, side: Side, a: number, b: number) => {
    const w = Math.max(0, b - a) * BAR.w;
    bar.setAttribute('x', (side === 'door' ? LEFT.door + a * BAR.w : LEFT.window + BAR.w - b * BAR.w).toFixed(2));
    bar.setAttribute('width', w.toFixed(2));
  };

  return {
    el,
    place({ x, y, scale }) {
      Object.assign((svg as unknown as SVGSVGElement).style, { left: `${x}px`, top: `${y}px`, width: `${W * scale}px`, height: `${H * scale}px` });
    },
    reset() {
      clockOn = 0;
      for (const side of SIDES) Object.assign(parts[side], { ghostAt: 1, healFrom: 1, healS: 9, barOn: 0, ringOn: 0, lidS: 9, burstS: 9 });
    },
    tell(e) {
      if (e.kind === 'advance' && e.blink) parts[e.side].lidS = 0;
      if (e.kind === 'driven') Object.assign(parts[e.side], { burstS: 0, healS: 0, healFrom: parts[e.side].shown.bar });
    },
    update({ night, shows, lookedAt, dt, sec }) {
      const away = night.lost !== null;
      for (const side of SIDES) {
        const p = parts[side];
        const v = night[side];
        const watched = lookedAt === side;
        const { left } = v;
        const colour = colourOf(left);
        p.barOn = toward(p.barOn, shows[side] ? (away ? 0.35 : 1) : 0, dt, 0.16);
        p.bar.style.opacity = p.barOn.toFixed(3);
        span(p.fill, side, 0, left);
        p.fill.style.fill = colour;
        // What was just lost stays a moment in red, then goes: the size of the bite can be seen.
        p.ghostAt = left >= p.ghostAt ? left : Math.max(left, p.ghostAt - dt * (0.05 + (p.ghostAt - left) * 2.6));
        span(p.ghost, side, left, p.ghostAt);
        // What was just won back is bright.
        p.healS += dt;
        span(p.heal, side, p.healFrom, Math.max(p.healFrom, left));
        p.heal.style.opacity = Math.max(0, 1 - p.healS / 1.1).toFixed(3);
        p.track.classList.toggle('held', watched);
        p.lidS += dt;
        p.lid.style.opacity = Math.max(0, Math.min(1, 1.5 - p.lidS * 1.6)).toFixed(3);

        // The ring: only while someone is there and being watched, or while it is still emptying.
        const ringing = v.here && shows[side] && !away && !v.driven && !v.furthest && (watched || v.charge > 0.02);
        p.ringOn = toward(p.ringOn, ringing ? (watched ? 1 : 0.55) : 0, dt, 0.09);
        p.ring.style.opacity = p.ringOn.toFixed(3);
        for (const arc of p.arcs) arc.setAttribute('stroke-dasharray', `${v.charge.toFixed(4)} 2`);
        // It closes, shines and is gone, as whoever is there falls back.
        p.burstS += dt;
        p.burst.style.opacity = (shows[side] ? Math.max(0, 1 - p.burstS / 0.6) : 0).toFixed(3);

        // Nearly in, and nobody looking: that side of the picture reddens, once a second, slowly.
        const danger = v.here && shows[side] && !away && !watched ? Math.min(1, Math.max(0, (LAST + 0.04 - left) / 0.12)) : 0;
        const alarm = danger * (0.72 + 0.28 * Math.sin(sec * CIRCLE));
        p.shown = { bar: left, ring: ringing ? v.charge : 0, alarm: toward(p.shown.alarm, alarm, dt, 0.12) };
        alarms[side].style.opacity = p.shown.alarm.toFixed(3);
      }
      clockOn = toward(clockOn, shows.clock ? (away ? 0.35 : 1) : 0, dt, 0.25);
      clock.style.opacity = clockOn.toFixed(3);
      const share = Math.min(1, night.t / NIGHT_S);
      const x = CLOCK.half * 2 * share;
      gone.setAttribute('width', x.toFixed(1));
      sun.setAttribute('cx', (from + x).toFixed(1));
      const text = String(Math.max(0, Math.ceil(NIGHT_S - night.t)));
      if (text !== clockText) seconds.textContent = clockText = text;
    },
    shown: () => ({ door: parts.door.shown, window: parts.window.shown, clock: clockText }),
  };
}
