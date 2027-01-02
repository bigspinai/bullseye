// What the viewer did, worked out from the night's log: when each way in was left alone, for how long, and
// how much closer that let its visitor come. The strip draws it; the sentences say it.
import type { NightLog, Outcome } from './night';
import { SIDES, type Side } from './zones';

export const PLACE: Record<Side, string> = { door: 'doorway', window: 'window' };
export const WHO: Record<Side, string> = { door: 'The Tall One', window: 'The Face' };

export interface Away { side: Side; from: number; to: number; seconds: number; gained: number }
export interface Told { headline: string; detail: string }

export const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/** The stretches in which a way in was being watched. */
export function watched(log: NightLog, end: number, side: Side): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  log.looks.forEach((look, i) => {
    if (look.at !== side) return;
    const to = Math.min(end, log.looks[i + 1]?.t ?? end);
    if (to > look.t) out.push({ from: look.t, to });
  });
  return out;
}

export function threatAt(log: NightLog, side: Side, t: number): number {
  let best = 0;
  for (const s of log.threats) {
    if (s.t > t + 0.01) break;
    best = s[side];
  }
  return best;
}

/** Every stretch in which a visitor was there and nobody was watching it, longest first. */
export function awayStretches(log: NightLog, end: number): Away[] {
  const out: Away[] = [];
  for (const side of SIDES) {
    const here = log.moves.find(m => m.side === side)?.t;
    if (here === undefined) continue;
    let from = here;
    for (const w of [...watched(log, end, side), { from: end, to: end }]) {
      const to = Math.max(from, w.from);
      if (to - from > 0.3) out.push({ side, from, to, seconds: to - from, gained: Math.max(0, threatAt(log, side, to) - threatAt(log, side, from)) });
      from = Math.max(from, w.to);
    }
  }
  return out.sort((a, b) => b.seconds - a.seconds);
}

export function tellOutcome(outcome: Outcome, log: NightLog): Told {
  if (outcome.kind === 'lost') {
    const { side, t, awayFor, watching } = outcome;
    const doing = watching === 'shut' ? 'Your eyes were shut.' : watching ? `You were watching the ${PLACE[watching]}.` : 'You were watching neither.';
    return {
      headline: `${WHO[side]} came in at ${clock(t)}`,
      detail: `You had looked away from the ${PLACE[side]} for ${awayFor.toFixed(1)} s. ${doing}`,
    };
  }
  let closest = { side: 'door' as Side, t: 0, v: 0 };
  for (const s of log.threats) for (const side of SIDES) if (s[side] > closest.v) closest = { side, t: s.t, v: s[side] };
  return {
    headline: 'You kept them both out until morning',
    detail: `The closest it came: the ${PLACE[closest.side]} at ${clock(closest.t)}, ${Math.min(99, Math.round(closest.v * 100))}% of the way in.`,
  };
}
