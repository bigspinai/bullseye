// The whole bot table, made only when asked for. From examples/, in ten processes, it takes about 25 s:
//   for i in {1..10}; do BOTS=1000 BOTS_PART=$i/10 pnpm run test bots.table & done; wait
//   sort -n _demo-app/artifacts/two-ways-in-bots-*.txt
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import { median } from '../_demo-app/shared/filters';
import {
  afterOpening, careful, heavyBlinker, human, lateShare, metronome, middleOfRoom, noBars, oblivious, rareBlinker, soundOff, stare, tally, unblinking, type Bot, type Gaze,
} from './bots';
import { LAMP_AT, type Level } from './tuning';

const full = Number(process.env.BOTS ?? 0);
/** "2/4": the second of four parts, so the table can be made in four processes at once. */
const [part, parts] = (process.env.BOTS_PART ?? '1/1').split('/').map(Number) as [number, number];

describe.skipIf(!full)('the full table', () => {
  it('writes every bot on every kind of gaze to _demo-app/artifacts/', () => {
    const jobs: { bot: Bot; gaze: Gaze; level: Level; runs: number; skipped?: boolean }[] = [];
    for (const gaze of ['instant', 'camera', 'simulator'] as const) {
      for (const level of ['standard', 'gentle', 'dread'] as const) jobs.push({ bot: human, gaze, level, runs: full });
    }
    for (const gaze of ['instant', 'camera', 'simulator'] as const) jobs.push({ bot: { ...human, name: 'human-like, opening skipped' }, gaze, level: 'standard', runs: full, skipped: true });
    const few = Math.max(50, Math.round(full / 5));
    for (const bot of [stare('door'), stare('window'), middleOfRoom, metronome(1), metronome(1.5), metronome(2), metronome(3), metronome(4), metronome(5), metronome(6),
      careful(2.5), careful(4), careful(5.5), unblinking, rareBlinker, heavyBlinker, soundOff, oblivious, noBars]) {
      for (const gaze of ['instant', 'camera', 'simulator'] as const) jobs.push({ bot, gaze, level: 'standard', runs: few });
    }
    const rows = jobs.flatMap(({ bot, gaze, level, runs, skipped }, i) => {
      if (i % parts !== part - 1) return [];
      const t = tally(bot, runs, { gaze, level, ...(!skipped && { start: afterOpening() }) });
      const loss = t.lossTimes.length ? median(t.lossTimes) : NaN;
      return [`${String(i).padStart(2)} | ${[bot.name, gaze, level, runs, `${((100 * t.survived) / runs).toFixed(1)}%`,
        t.lossTimes.length ? `${(100 * lateShare(t, LAMP_AT)).toFixed(0)}%` : '-',
        t.lossTimes.length ? `${Math.floor(loss / 60)}:${String(Math.floor(loss % 60)).padStart(2, '0')}` : '-',
        `${t.lostToDoor}/${t.lostToWindow}`, t.blinksPerMinute.toFixed(1)].join(' | ')}`];
    });
    const folder = fileURLToPath(new URL('../_demo-app/artifacts/', import.meta.url));
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${folder}two-ways-in-bots-${part}.txt`, `${rows.join('\n')}\n`);
  }, 3_600_000);
});
