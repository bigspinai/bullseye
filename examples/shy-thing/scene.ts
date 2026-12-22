// Scene layout and the still life, drawn as SVG. Everything is laid out from the measured
// gaze accuracy: a worse tracker gets a bigger creature and hiding places further apart.
// All artwork here is original and drawn in code; see ../_demo-app/CREDITS.md.
import type { Spot, World } from './brain';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export type PropKind = 'lamp' | 'mug' | 'books' | 'plant';

export interface Prop {
  kind: PropKind;
  /** Bottom centre of the object, on the back edge of the table. */
  x: number;
  y: number;
  /** Width of the part that hides the creature, px. */
  width: number;
  /** Mirrored, so the mug handle points away from the side the creature peeks from. */
  flip: boolean;
}

export interface Scene {
  world: World;
  props: Prop[];
  /** Back edge of the table top. */
  tableBack: number;
  /** Front edge of the table top. */
  tableFront: number;
  /** Spots closer together than 4 x accuracy: too tight for this tracker. */
  cramped: boolean;
}

const PROP_WIDTH: Record<PropKind, number> = { lamp: 1.8, mug: 1.5, books: 2.1, plant: 1.5 };
const ORDER: Record<number, PropKind[]> = {
  2: ['mug', 'plant'],
  3: ['lamp', 'mug', 'plant'],
  4: ['lamp', 'mug', 'books', 'plant'],
};

export function buildScene(width: number, height: number, accuracyPx: number): Scene {
  const unit = clamp(0.8 * accuracyPx, 44, 96);
  const spacing = 4 * Math.max(accuracyPx, 40);
  const margin = Math.max(unit * 1.6, width * 0.09);
  const usable = Math.max(1, width - 2 * margin);
  const count = clamp(Math.floor(usable / spacing) + 1, 2, 4);
  const kinds = ORDER[count]!;
  const tableBack = Math.round(height * 0.5);
  const tableFront = Math.round(height * 0.9);

  const props: Prop[] = kinds.map((kind, i) => ({
    kind,
    x: margin + (usable * i) / (count - 1),
    y: tableBack + unit * 0.12,
    width: PROP_WIDTH[kind] * unit,
    flip: false,
  }));
  const spots: Spot[] = props.map(prop => {
    const side = prop.x < width / 2 ? 1 : -1;
    prop.flip = side > 0;
    const hide = { x: prop.x, y: prop.y - unit * 0.5 };
    return { id: prop.kind, hide, peek: { x: prop.x + side * (prop.width / 2 + unit * 0.1), y: hide.y } };
  });

  return {
    props,
    tableBack,
    tableFront,
    cramped: usable / (count - 1) < spacing,
    world: {
      width,
      height,
      unit,
      spots,
      tableTop: tableBack,
      table: {
        x0: margin * 0.6,
        x1: width - margin * 0.6,
        y0: tableBack + unit * 0.55,
        y1: tableFront - unit * 0.55,
      },
    },
  };
}

const NS = 'http://www.w3.org/2000/svg';

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...children: SVGElement[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  el.append(...children);
  return el;
}

/** Each prop is drawn in units of the creature's height, with (0,0) at its bottom centre. */
function drawProp(kind: PropKind): SVGElement[] {
  switch (kind) {
    case 'mug':
      return [
        svg('ellipse', { cx: 0, cy: 0, rx: 0.85, ry: 0.12, fill: '#00000018' }),
        svg('path', { d: 'M0.7 -1.05 C1.25 -1.1 1.3 -0.35 0.68 -0.38', fill: 'none', stroke: '#7fa98b', 'stroke-width': 0.16, 'stroke-linecap': 'round' }),
        svg('path', { d: 'M-0.75 -1.32 L0.75 -1.32 L0.66 -0.1 Q0.64 0 0.5 0 L-0.5 0 Q-0.64 0 -0.66 -0.1 Z', fill: '#9cc3a6' }),
        svg('path', { d: 'M-0.72 -0.92 L0.72 -0.92 L0.7 -0.66 L-0.7 -0.66 Z', fill: '#f4efe2' }),
        svg('ellipse', { cx: 0, cy: -1.32, rx: 0.75, ry: 0.1, fill: '#7fa98b' }),
        svg('ellipse', { cx: 0, cy: -1.31, rx: 0.62, ry: 0.065, fill: '#5d4636' }),
      ];
    case 'books':
      return [
        svg('ellipse', { cx: 0, cy: 0, rx: 1.15, ry: 0.12, fill: '#00000018' }),
        svg('rect', { x: -1.05, y: -0.44, width: 2.1, height: 0.44, rx: 0.05, fill: '#6f86a8' }),
        svg('rect', { x: -1.05, y: -0.36, width: 0.16, height: 0.28, fill: '#f4efe2' }),
        svg('rect', { x: -0.95, y: -0.86, width: 1.95, height: 0.42, rx: 0.05, fill: '#d9a441' }),
        svg('rect', { x: 0.62, y: -0.78, width: 0.2, height: 0.26, fill: '#f4efe2' }),
        svg('rect', { x: -1.0, y: -1.26, width: 1.85, height: 0.4, rx: 0.05, fill: '#8d5a7a' }),
        svg('rect', { x: -0.6, y: -1.14, width: 0.7, height: 0.08, rx: 0.04, fill: '#f4efe2' }),
      ];
    case 'plant':
      return [
        svg('ellipse', { cx: 0, cy: 0, rx: 0.8, ry: 0.11, fill: '#00000018' }),
        svg('path', { d: 'M-0.05 -1.1 C-0.6 -1.7 -1.05 -1.6 -1.1 -2.2 C-0.5 -2.25 -0.1 -1.9 0 -1.2 Z', fill: '#5e9c6b' }),
        svg('path', { d: 'M0.05 -1.1 C0.5 -1.9 0.95 -1.9 1.1 -2.5 C0.45 -2.55 0.05 -2.1 -0.02 -1.2 Z', fill: '#6fae7b' }),
        svg('path', { d: 'M0 -1.1 C-0.3 -2.0 -0.05 -2.6 0.1 -2.95 C0.4 -2.5 0.35 -1.8 0.05 -1.1 Z', fill: '#4f8a5c' }),
        svg('path', { d: 'M-0.75 -1.18 L0.75 -1.18 L0.58 -0.08 Q0.56 0 0.45 0 L-0.45 0 Q-0.56 0 -0.58 -0.08 Z', fill: '#c9805c' }),
        svg('rect', { x: -0.82, y: -1.3, width: 1.64, height: 0.22, rx: 0.07, fill: '#b56f4d' }),
      ];
    case 'lamp':
      return [
        svg('ellipse', { cx: 0, cy: 0, rx: 0.85, ry: 0.12, fill: '#00000018' }),
        svg('ellipse', { cx: 0, cy: -2.3, rx: 1.7, ry: 1.3, fill: '#fff3c4', opacity: 0.35 }),
        svg('path', { d: 'M-0.5 0 C-0.95 -0.35 -0.9 -1.15 -0.35 -1.38 L0.35 -1.38 C0.9 -1.15 0.95 -0.35 0.5 0 Z', fill: '#d8c9b4' }),
        svg('path', { d: 'M-0.62 -0.55 C-0.2 -0.42 0.2 -0.42 0.62 -0.55', fill: 'none', stroke: '#c2b199', 'stroke-width': 0.06 }),
        svg('rect', { x: -0.09, y: -1.75, width: 0.18, height: 0.4, fill: '#8c7b68' }),
        svg('path', { d: 'M-0.62 -2.95 L0.62 -2.95 L1.02 -1.72 L-1.02 -1.72 Z', fill: '#f6e7b8' }),
        svg('path', { d: 'M-0.62 -2.95 L0.62 -2.95 L0.66 -2.84 L-0.66 -2.84 Z', fill: '#e6d39a' }),
      ];
  }
}

export function drawBackdrop(scene: Scene): SVGElement[] {
  const { width, height } = scene.world;
  const { tableBack, tableFront } = scene;
  const u = scene.world.unit;
  return [
    svg('rect', { x: 0, y: 0, width, height, fill: '#f1ece1' }),
    // A soft band of wall light and a skirting line, so the wall is not a flat fill.
    svg('rect', { x: 0, y: 0, width, height: tableBack, fill: '#ede6d8' }),
    svg('rect', { x: 0, y: tableBack - u * 0.9, width, height: u * 0.9, fill: '#e6dece' }),
    svg('rect', { x: 0, y: tableBack, width, height: tableFront - tableBack, fill: '#d9b88f' }),
    svg('rect', { x: 0, y: tableBack, width, height: u * 0.09, fill: '#c9a67b' }),
    svg('rect', { x: 0, y: tableFront, width, height: height - tableFront, fill: '#b9966b' }),
    svg('rect', { x: 0, y: tableFront, width, height: u * 0.1, fill: '#a8855c' }),
  ];
}

export function drawProps(scene: Scene): SVGGElement[] {
  const u = scene.world.unit;
  return scene.props.map(prop => {
    const inner = svg('g', { class: 'shy-prop-inner' }, ...drawProp(prop.kind));
    return svg('g', { transform: `translate(${prop.x} ${prop.y}) scale(${prop.flip ? -u : u} ${u})`, class: 'shy-prop' }, inner);
  });
}
