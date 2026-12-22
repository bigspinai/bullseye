import type { CaptureWindow } from '../calibration/types.js';
import type { Accuracy, ExamResult, ValidationProtocol, ValidationTarget } from './types.js';
import type { ScreenView } from '../geometry/viewport.js';
import { compareExam, type ExamFrame } from './exam.js';
import { blockQuality, type BlockQuality, type ExamObservation } from './quality.js';
import { median, type Budget } from './budgets.js';

export interface TimedResult extends Budget {
  readonly pairedTargets: number;
  readonly geometry: Accuracy | null;
  readonly offset: Accuracy | null;
}
export interface TimeComparison {
  readonly population: Accuracy;
  readonly pairedTargets: number;
  readonly rows: readonly TimedResult[];
}
export interface FieldBlock {
  readonly stage: 'neutral' | 'tilted' | 'shifted' | 'return';
  readonly quality: BlockQuality;
  readonly exam: ExamResult;
}
export interface FieldResult {
  readonly protocol: 'field-v1';
  readonly blocks: readonly FieldBlock[];
  readonly task: readonly TaskTrial[];
  readonly elapsedMs: number;
  readonly recheck: null | {
    readonly pairs: number;
    readonly medianDisplacementCssPx: number;
    readonly medianErrorChangeCssPx: number;
  };
}
export interface TaskTrial {
  readonly status: 'not-presented' | 'interrupted' | 'missed' | 'correct' | 'incorrect';
  readonly responseMs: number | null;
}
export type CheckFrame = ExamFrame & ExamObservation & { readonly timed: readonly { x: number; y: number }[] };

function schedule(id: string, items: readonly ValidationTarget[]): ValidationProtocol {
  if (!items.length) throw new RangeError('Empty schedule');
  return { id, version: '1', targets: [items[0]!, ...items.slice(1)] };
}

/** Only the initial six determine the time curves. Movement blocks repeat
 * held-out sites intentionally so the recheck has matched locations. */
export function fieldProtocol(base: ValidationProtocol) {
  if (base.targets.length !== 6) throw new RangeError('Expected six independent target locations');
  const neutral = base.targets.map(t => ({ ...t, posture: 'neutral' as const }));
  const posture = (name: 'tilted' | 'shifted', order: number[]) => order.map(i => ({ ...neutral[i]!,
    targetId: `${name}-${i + 1}`, posture: name }));
  return schedule('field', [...neutral, ...posture('tilted', [2, 4, 0, 5, 1, 3]), ...posture('shifted', [5, 3, 1, 0, 2, 4]),
    ...neutral.map((t, i) => ({ ...t, targetId: `return-${i + 1}` }))]);
}

/** Each pair of columns is a model and a constant correction trained on the
 * exact same captures. Invalid projections are excluded from ALL columns of
 * this comparison. They never change the active model or primary report. */
export function compareTime(protocol: ValidationProtocol, view: ScreenView, windows: CaptureWindow[],
  frames: CheckFrame[], budgets: readonly Budget[], elapsedMs: number): TimeComparison | null {
  if (!budgets.length) return null;
  const stamps = budgets.filter(b => b.status === 'fitted').flatMap(b => {
    const stamp = { frames: b.frames, targets: b.targets, fitDurationMs: 0, elapsedMs: 0 };
    return [stamp, stamp];
  });
  const paired = frames.filter(f => f.positions.length && !f.reason).map(f => ({
    capturedAtMs: f.capturedAtMs, positions: [f.positions[0]!, ...f.timed],
  }));
  const scores = compareExam(protocol, view, windows, paired, stamps, elapsedMs);
  const first = scores[0]!.exam;
  const pairedTargets = first.outcomes.filter(o => o.status === 'measured').length;
  let index = 1;
  const rows = budgets.map(b => {
    if (b.status !== 'fitted') return { ...b, pairedTargets: 0, geometry: null, offset: null };
    const geometry = scores[index++]!.exam.accuracy;
    const offset = scores[index++]!.exam.accuracy;
    return { ...b, pairedTargets, geometry, offset };
  });
  return { population: first.accuracy, pairedTargets, rows };
}

export function fieldResults(protocol: ValidationProtocol, view: ScreenView, windows: CaptureWindow[],
  frames: CheckFrame[], task: readonly TaskTrial[], elapsedMs: number, partial?: CaptureWindow): FieldResult {
  const ranges = [['neutral', 0, 6], ['tilted', 6, 12], ['shifted', 12, 18], ['return', 18, 24]] as const;
  const valid = frames.filter(f => f.point && !f.reason).map(f => ({ capturedAtMs: f.capturedAtMs, positions: [f.point!] }));
  const blocks = ranges.map(([stage, from, to]) => {
    const local = schedule(`field-${stage}`, protocol.targets.slice(from, to));
    const times = windows.slice(from, to);
    const cut = windows.length >= from && windows.length < to ? partial : undefined;
    // Completed windows begin after settling. A partial interval already
    // starts at the actual display time, even during the first dot's settle.
    const start = times.length ? times[0]!.fromMs - local.targets[0].settleMs : cut?.fromMs;
    const end = cut?.untilMs ?? times.at(-1)?.untilMs;
    const duration = start !== undefined && end !== undefined ? end - start : 0;
    const exam = compareExam(local, view, times, valid, [], duration, cut)[0]!.exam;
    return { stage, quality: blockQuality(times, frames), exam };
  });
  function location(i: number) {
    const w = windows[i];
    if (!w) return null;
    const points = valid.filter(f => f.capturedAtMs >= w.fromMs && f.capturedAtMs < w.untilMs).map(f => f.positions[0]!);
    return points.length ? { x: median(points.map(p => p.x)), y: median(points.map(p => p.y)) } : null;
  }
  const moves: number[] = [], changes: number[] = [];
  for (let i = 0; i < 6; i++) {
    const before = blocks[0]!.exam.outcomes[i], after = blocks[3]!.exam.outcomes[i];
    if (before?.status !== 'measured' || after?.status !== 'measured') continue;
    const p = location(i)!, q = location(i + 18)!;
    moves.push(Math.hypot(p.x - q.x, p.y - q.y));
    changes.push(after.errorCssPx - before.errorCssPx);
  }
  return { protocol: 'field-v1', blocks, task, elapsedMs, recheck: moves.length ? {
    pairs: moves.length, medianDisplacementCssPx: median(moves), medianErrorChangeCssPx: median(changes),
  } : null };
}

// A short visual comparison task, not a source of labels. Schedule, answers
// and timeouts live on the host only. Responses never advance the clock.
const tickets = [
  { prompt: 'GL 274', options: ['GL 247', 'GL 274', 'GL 724'] },
  { prompt: 'BE 506', options: ['BE 560', 'BE 650', 'BE 506'] },
];
export function fieldBreaks(root: HTMLElement) {
  const task: TaskTrial[] = tickets.map(() => ({ status: 'not-presented', responseMs: null }));
  const panel = document.createElement('div');
  panel.dataset.role = 'field-instruction';
  Object.assign(panel.style, { position: 'absolute', inset: '0', display: 'none', alignItems: 'center',
    justifyContent: 'center', flexDirection: 'column', gap: '18px', textAlign: 'center', padding: '14px' });
  root.append(panel);
  let previous = -1, started = 0, current = '';
  function show(key: string, heading: string, hint: string) {
    if (key === current) return false;
    current = key;
    panel.style.display = 'flex';
    const title = document.createElement('strong'); title.textContent = heading;
    title.style.fontSize = 'clamp(24px, 4vw, 40px)';
    const help = document.createElement('span'); help.textContent = hint;
    panel.replaceChildren(title, help);
    return true;
  }
  function ticket(index: number) {
    const item = tickets[index]!;
    if (!show(`ticket-${index}`, item.prompt, `Match this ticket · ${index + 1} of 2`)) return;
    task[index] = { status: 'interrupted', responseMs: null };
    const row = document.createElement('div');
    Object.assign(row.style, { display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'center' });
    for (const value of item.options) {
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = value;
      Object.assign(button.style, { border: '1px solid currentColor', padding: '14px 12px', borderRadius: '9px', font: '600 16px monospace' });
      button.onclick = () => {
        const delay = performance.now() - started - (index * 5000 + 2500);
        if (delay < 0 || delay >= 5000 || task[index]!.responseMs !== null || !button.isConnected) return;
        task[index] = { status: value === item.prompt ? 'correct' : 'incorrect', responseMs: delay };
        button.setAttribute('aria-pressed', 'true'); button.style.outline = '3px solid currentColor';
        for (const option of row.querySelectorAll('button')) option.disabled = true;
      };
      row.append(button);
    }
    panel.append(row);
  }
  function pause(index: number, now: number): boolean {
    if (previous !== index) { previous = index; started = now; }
    const elapsed = now - started;
    if (index === 6 && elapsed < 3200) {
      show('tilt', 'Tilt your head slightly', 'If comfortable, stay tilted for six dots. Keep the screen still.'); return true;
    }
    if (index === 12 && elapsed < 3200) {
      show('shift', 'Lean a little to one side', 'Level your head and keep the screen still for six dots.'); return true;
    }
    if (index === 18) {
      if (elapsed < 2500) { show('match', 'Sit normally again', 'Choose the matching ticket. Two rounds, five seconds each.'); return true; }
      for (let i = 0; i < 2; i++) {
        if (elapsed < 7500 + i * 5000) { ticket(i); return true; }
        if (task[i]!.status === 'interrupted') task[i] = { status: 'missed', responseMs: null };
      }
      if (elapsed < 15000) { show('return', 'Six dots again', 'Stay in your normal position. Just look, no tapping.'); return true; }
    }
    panel.style.display = 'none'; panel.replaceChildren(); current = '';
    return false;
  }
  return { pause, task };
}
