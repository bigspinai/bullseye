// Where everything is, in the drawing's own units (1600 x 900), and how that lands on a screen.
// The whole of both ways in is always on screen; the wall carries on past the edges of the drawing.
import { type Vec, type Zones } from './zones';

export const W = 1600;
export const H = 900;
/** How far the painted wall and floor carry on beyond the drawing on each side. */
export const BLEED = { x: 420, y: 260 } as const;

export const DOOR = { x: 150, y: 150, w: 300, h: 620 } as const;
export const WINDOW = { x: 1070, y: 140, w: 380, h: 420 } as const;
export const FLOOR_Y = 770;
export const LAMP = { x: 760, y: 470 } as const;
/** The corridor's vanishing point and its far end. */
export const FAR = { x: 300, y: 425, w: 74, h: 142 } as const;

export interface Layout { scale: number; x: number; y: number; width: number; height: number; zones: Zones }

export function layoutFor(width: number, height: number): Layout {
  const scale = Math.min(width / W, height / H);
  const x = (width - W * scale) / 2;
  const y = (height - H * scale) / 2;
  const at = (dx: number, dy: number): Vec => ({ x: x + dx * scale, y: y + dy * scale });
  const box = (b: { x: number; y: number; w: number; h: number }, m: number) =>
    [at(b.x - m, b.y - m), at(b.x + b.w + m, b.y - m), at(b.x + b.w + m, b.y + b.h + m), at(b.x - m, b.y + b.h + m)];
  return { scale, x, y, width, height, zones: { door: box(DOOR, 22), window: box(WINDOW, 24) } };
}
