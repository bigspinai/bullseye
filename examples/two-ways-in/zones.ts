// Which of the two ways in the viewer is watching. Each is a polygon on screen, padded by how far
// off the tracker is, with a wider edge for leaving than for arriving so a wobbling reading does
// not flicker between "watched" and "not". The padding never eats the space between the two:
// looking at the middle of the room is always looking at neither.

export interface Vec { x: number; y: number }
export type Side = 'door' | 'window';
export const SIDES: readonly Side[] = ['door', 'window'];
export type Zones = Record<Side, Vec[]>;

/** Distance from a point to a polygon: 0 inside it. */
export function distanceTo(p: Vec, polygon: readonly Vec[]): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j]!;
    const b = polygon[i]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((a.x - b.x) * (p.y - b.y)) / (a.y - b.y) + b.x) inside = !inside;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p.x - a.x - k * dx, p.y - a.y - k * dy));
  }
  return inside ? 0 : best;
}

export interface Pads { enter: number; leave: number }

export function padsFor(zones: Zones, accuracyPx: number): Pads {
  const gap = Math.max(0, Math.min(...zones.window.map(p => p.x)) - Math.max(...zones.door.map(p => p.x)));
  // Even with a poor calibration, at least a third of the space between them belongs to neither.
  const most = gap / 3;
  // A quarter of that is kept for the edge for leaving, or a poor calibration would bring the flicker back.
  const enter = Math.min(most * 0.75, Math.max(30, accuracyPx));
  return { enter, leave: Math.min(most, enter + Math.max(24, accuracyPx * 0.6)) };
}

export function sideAt(p: Vec, zones: Zones, pads: Pads, now: Side | null): Side | null {
  if (now && distanceTo(p, zones[now]) <= pads.leave) return now;
  for (const side of SIDES) if (distanceTo(p, zones[side]) <= pads.enter) return side;
  return null;
}

export function middle(polygon: readonly Vec[]): Vec {
  const xs = polygon.map(p => p.x);
  const ys = polygon.map(p => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}
