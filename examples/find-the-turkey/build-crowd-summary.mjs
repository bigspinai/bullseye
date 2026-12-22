// Usage: node build-crowd-summary.mjs path/to/crowd.json (the site demo's export, which
// holds each finder's time). Writes only pooled figures to crowd-summary.json, so no one
// person's result is in this repo.
import { readFileSync, writeFileSync } from 'node:fs';

const BIN_SECONDS = 1;

const input = process.argv[2];
if (!input) {
  console.error('Usage: node build-crowd-summary.mjs path/to/crowd.json');
  process.exit(1);
}
const source = JSON.parse(readFileSync(input, 'utf8'));

const tenth = n => Math.round(n * 10) / 10;
function quantile(sorted, q) {
  if (!sorted.length) return null;
  const at = (sorted.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at);
  return tenth(sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo));
}

// Field by field, so nothing else in the source can ride along.
const rounds = source.rounds.map(round => {
  const times = round.crowd.seconds.values.filter(Number.isFinite).sort((a, b) => a - b);
  if (times.length !== round.crowd.found) throw new Error(`${round.id}: ${times.length} times for ${round.crowd.found} finders`);
  const counts = Array.from({ length: Math.ceil(round.timeoutSeconds / BIN_SECONDS) }, () => 0);
  for (const t of times) counts[Math.min(counts.length - 1, Math.floor(t / BIN_SECONDS))]++;
  const grid = round.crowd.grid && {
    cols: round.crowd.grid.cols, rows: round.crowd.grid.rows,
    cells: round.crowd.grid.cells.map(v => Math.round(v * 1000) / 1000),
  };
  return {
    id: round.id, title: round.title, file: `stimuli/${round.file}`, size: { w: round.size.w, h: round.size.h },
    alt: round.alt, source: round.source, license: round.license, target: round.target.map(v => Number(v)),
    timeoutSeconds: round.timeoutSeconds,
    crowd: {
      people: round.crowd.people, found: round.crowd.found, usable: round.crowd.usable,
      seconds: { median: round.crowd.seconds.median, quartiles: [quantile(times, 0.25), quantile(times, 0.75)],
        binSeconds: BIN_SECONDS, counts },
      grid,
    },
  };
});

const out = {
  about: 'Pooled results from a Bigspin study of this task. Find times are binned by second; the grid is everyone\'s looking time pooled. No per-person data.',
  study: `${source.bundleId}@${source.bundleVersion}`, exportedAt: source.exportedAt, people: source.people, rounds,
};
const target = new URL('./crowd-summary.json', import.meta.url);
writeFileSync(target, `${JSON.stringify(out, null, 2)}\n`);
console.log(`Wrote ${target.pathname}: ${rounds.length} pictures.`);
