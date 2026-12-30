// The replay strip: one row for each way in, on the same clock. The line is how close its visitor was; the bar
// under it is filled while you were watching. Blinks are ticks along the bottom.
import { h } from '../_demo-app/shared/dom';
import type { NightLog, Outcome } from './night';
import { awayStretches, clock, PLACE, threatAt, watched } from './replay';
import { BEATS, NIGHT_S } from './tuning';
import { SIDES, type Side } from './zones';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag: string, attrs: Record<string, string | number>, text?: string) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
};
// Checked for contrast and for colour-blind separation against the card. Each row is also named.
const COLOUR: Record<Side, string> = { door: '#c98500', window: '#3987e5' };

export function replayStrip(log: NightLog, outcome: Outcome): HTMLElement {
  const width = 860, left = 74, right = 14, plotW = width - left - right;
  const rowH = 74, barH = 9, gap = 30, top = 24;
  const x = (t: number) => left + (t / NIGHT_S) * plotW;
  const rowTop = (i: number) => top + i * (rowH + barH + gap);
  const bottom = rowTop(1) + rowH + barH + 12;
  const height = bottom + 40;
  const end = outcome.t;
  const svg = s('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', tabindex: 0, class: 'twi-strip' });
  svg.append(s('title', {}, 'How close each visitor came, and when you were watching'));

  for (const b of BEATS) {
    if (b.from > 0) svg.append(s('line', { x1: x(b.from), x2: x(b.from), y1: top - 6, y2: bottom, stroke: '#2b303b', 'stroke-width': 1 }));
    svg.append(s('text', { x: x(b.from) + 4, y: 12, class: 'soft' }, b.name));
  }
  SIDES.forEach((side, i) => {
    const y0 = rowTop(i);
    const y = (v: number) => y0 + rowH - v * rowH;
    svg.append(
      s('text', { x: left - 10, y: y0 + rowH / 2 + 4, 'text-anchor': 'end' }, side === 'door' ? 'Doorway' : 'Window'),
      s('line', { x1: left, x2: width - right, y1: y(1), y2: y(1), stroke: '#4a505d', 'stroke-width': 1, 'stroke-dasharray': '2 4' }),
      s('text', { x: left - 10, y: y(1) + 4, 'text-anchor': 'end', class: 'soft' }, 'in'),
      s('line', { x1: left, x2: width - right, y1: y(0), y2: y(0), stroke: '#2b303b', 'stroke-width': 1 }));
    const points = log.threats.filter(p => p.t <= end && p[side] > 0).map(p => `${x(p.t).toFixed(1)},${y(p[side]).toFixed(1)}`);
    if (points.length) {
      const first = points[0]!.split(',')[0]!;
      const lastX = points[points.length - 1]!.split(',')[0]!;
      svg.append(
        s('polygon', { points: `${first},${y(0)} ${points.join(' ')} ${lastX},${y(0)}`, fill: COLOUR[side], opacity: 0.16 }),
        s('polyline', { points: points.join(' '), fill: 'none', stroke: COLOUR[side], 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    }
    const by = y0 + rowH + 5;
    svg.append(s('rect', { x: left, y: by, width: plotW, height: barH, rx: 2, fill: '#1d212a' }));
    for (const w of watched(log, end, side)) svg.append(s('rect', { x: x(w.from), y: by, width: Math.max(1, x(w.to) - x(w.from)), height: barH, rx: 1.5, fill: COLOUR[side] }));
  });
  for (const b of log.blinks) svg.append(s('line', { x1: x(b.t), x2: x(b.t), y1: bottom + 2, y2: bottom + 9, stroke: '#8f97a3', 'stroke-width': 1.5 }));
  svg.append(s('text', { x: left - 10, y: bottom + 10, 'text-anchor': 'end', class: 'soft' }, 'Blinks'));
  for (let t = 0; t <= NIGHT_S; t += 15) svg.append(s('text', { x: x(t), y: bottom + 28, 'text-anchor': t === 0 ? 'start' : t === NIGHT_S ? 'end' : 'middle', class: 'soft' }, clock(t)));

  if (outcome.kind === 'lost') {
    const i = SIDES.indexOf(outcome.side);
    const y = rowTop(i);
    const from = Math.max(0, end - outcome.awayFor);
    svg.append(
      s('rect', { x: x(from), y, width: Math.max(2, x(end) - x(from)), height: rowH + barH + 5, fill: '#ffffff', opacity: 0.13 }),
      s('circle', { cx: x(end), cy: y, r: 5, fill: '#f3f1ea', stroke: '#12141b', 'stroke-width': 2 }));
  }

  // Point anywhere, or use the arrow keys: what was happening then.
  const hair = s('line', { y1: top - 6, y2: bottom + 9, stroke: '#cfd4dc', 'stroke-width': 1, visibility: 'hidden' });
  svg.append(hair);
  const tip = h('div', { class: 'twi-tip', role: 'status' }, 'Point at the strip to see any moment of the night.');
  let at = end;
  const show = (t: number) => {
    at = Math.min(end, Math.max(0, t));
    hair.setAttribute('x1', String(x(at)));
    hair.setAttribute('x2', String(x(at)));
    hair.setAttribute('visibility', 'visible');
    const look = [...log.looks].reverse().find(l => l.t <= at)?.at ?? null;
    const shut = log.blinks.some(b => at >= b.t && at <= b.t + Math.max(0.12, b.s));
    const close = SIDES.map(side => `${PLACE[side]} ${Math.round(threatAt(log, side, at) * 100)}%`).join(', ');
    tip.textContent = `${clock(at)}: ${shut ? 'eyes shut' : look ? `watching the ${PLACE[look]}` : 'watching neither'}. How close: ${close}.`;
  };
  svg.addEventListener('pointermove', event => {
    const box = svg.getBoundingClientRect();
    show(((((event as PointerEvent).clientX - box.left) / box.width) * width - left) / plotW * NIGHT_S);
  });
  svg.addEventListener('focus', () => show(at));
  svg.addEventListener('keydown', event => {
    const key = (event as KeyboardEvent).key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
    event.preventDefault();
    show(at + (key === 'ArrowLeft' ? -1 : 1));
  });

  const longest = awayStretches(log, end).slice(0, 3);
  return h('div', {},
    h('div', { class: 'twi-key' },
      h('span', {}, 'Line: how close it was'), h('span', {}, 'Bar: when you were watching')),
    svg as unknown as HTMLElement, tip,
    longest.length ? h('table', { class: 'twi-away' },
      h('caption', {}, 'The longest you left each alone'),
      h('tbody', {}, ...longest.map(a => h('tr', {},
        h('td', {}, clock(a.from)), h('td', {}, `away from the ${PLACE[a.side]} for ${a.seconds.toFixed(1)} s`),
        h('td', {}, a.gained > 0.01 ? `it came ${Math.round(a.gained * 100)}% closer` : 'it came no closer'))))) : null);
}
