// Local, aggregate-only screening of one prespecified arm. Never infer the
// start denominator from the exported files: a failed setup may have none.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function pilot(started, budgetMs, reports) {
  if (!Number.isSafeInteger(started) || started < 1 || reports.length > started || !Number.isFinite(budgetMs) || budgetMs <= 0) {
    throw new RangeError('Specify all starts and a positive game-to-fit budget in ms; at most one report per start.');
  }
  const totals = { started, budgetMs, noExport: started - reports.length, incomplete: 0, interrupted: 0,
    completed: 0, measuredAllSix: 0, withinBudget: 0, wide: 0, fine: 0 };
  const seen = new Set();
  let arm, implementation;
  for (const report of reports) {
    if (report?.format !== 'bullseye-lab/2') throw new TypeError('Expected a Lab v2 calibration report');
    const key = JSON.stringify(report);
    if (seen.has(key)) throw new Error('Duplicate report. Use one report per start.');
    seen.add(key);
    const incomplete = report.status === 'incomplete';
    const kind = incomplete ? report.protocol : report.field ? 'field' : 'quick';
    if (!['quick', 'field'].includes(kind)) throw new TypeError('Unknown validation protocol');
    if (typeof report.handheld !== 'boolean') throw new TypeError('Missing device mode');
    const threads = report.session?.cpuThreads;
    if ((threads !== undefined && ![1, 2, 3, 4].includes(threads)) ||
        (!incomplete && (report.pipeline?.cpuThreads !== threads || (['field.2', 'field.3'].includes(report.backend?.version) && !threads)))) {
      throw new TypeError('Missing or inconsistent CPU thread count');
    }
    const { mode, execution, requested, deferredHz } = report.session ?? {};
    if (mode !== undefined || report.backend?.version === 'field.3') {
      if (!['live', 'deferred'].includes(mode) || !['main', 'worker'].includes(execution) || !['auto', mode].includes(requested) ||
          (mode === 'deferred' && !(Number.isFinite(deferredHz) && deferredHz >= 3 && deferredHz <= 120)) ||
          (!incomplete && (mode !== report.pipeline?.processing || execution !== report.pipeline?.execution ||
            (mode === 'deferred' && deferredHz !== report.pipeline?.deferredHz)))) throw new TypeError('Inconsistent processing mode');
    }
    const signature = [report.model?.manifestSha256, report.game?.id, report.game?.version,
      report.preset, kind, report.handheld ? 'handheld' : 'desktop', incomplete ? report.accelerator : report.pipeline?.accelerator,
      threads === undefined ? 'legacy' : String(threads), mode ?? 'legacy', execution ?? 'legacy', requested ?? 'legacy',
      mode === 'deferred' ? String(deferredHz) : 'live'];
    if (signature.some(v => typeof v !== 'string' || !v)) throw new TypeError('Missing run configuration');
    const current = JSON.stringify(signature);
    if (arm && arm !== current) throw new Error('Compare one model, game, preset, device mode, CPU thread count, processing path and check protocol at a time.');
    arm = current;
    if (incomplete && report.interrupted === true) { totals.incomplete++; continue; }
    const version = [report.backend?.version, report.protocol?.id, report.protocol?.version];
    if (version.some(v => typeof v !== 'string' || !v)) throw new TypeError('Missing implementation or protocol');
    if (implementation && implementation !== JSON.stringify(version)) throw new Error('Mixed implementation or protocol versions');
    implementation = JSON.stringify(version);
    if (report.status === 'interrupted' && report.interrupted === true) { totals.interrupted++; continue; }
    if (report.status !== 'complete' || report.interrupted !== false) throw new TypeError('Unknown run status');
    const { width, height } = report.geometry ?? {};
    const outcomes = report.checkpoints?.at(-1)?.targetsChecked;
    if (![width, height, report.readyMs].every(v => Number.isFinite(v) && v > 0) || report.scheduled !== 6 ||
        !Array.isArray(outcomes) || outcomes.length !== 6 || report.protocol.targets?.length !== 6 ||
        !outcomes.every((o, i) => o.id === `exam-${i + 1}` && report.protocol.targets[i].targetId === o.id)) {
      throw new Error('Invalid geometry, timing or target ledger');
    }
    totals.completed++;
    if (!outcomes.every(o => o.status === 'measured')) continue;
    const errors = outcomes.map(o => o.errorCssPx).sort((a, b) => a - b);
    if (!errors.every(e => Number.isFinite(e) && e >= 0) || !Number.isFinite(report.centerErrorCssPx)) throw new Error('Missing error measurement');
    totals.measuredAllSix++;
    if (report.readyMs > budgetMs) continue;
    totals.withinBudget++;
    if ((errors[2] + errors[3]) / 2 >= report.centerErrorCssPx) continue;
    // Illustrative task tolerances, not a claim of task performance. At n=6
    // the nearest-rank 90th percentile is the largest error.
    const p90 = errors[5] / Math.min(width, height);
    if (p90 <= .20) totals.wide++;
    if (p90 <= .03) totals.fine++;
  }
  return totals;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [starts, ms, ...paths] = process.argv.slice(2);
  if (!starts || !ms) throw new Error('Usage: node tools/pilot.mjs STARTS BUDGET_MS [report.json ...]');
  const reports = [];
  for (const path of paths) reports.push(JSON.parse(await readFile(path, 'utf8')));
  console.log(JSON.stringify(pilot(Number(starts), Number(ms), reports), null, 2));
}
