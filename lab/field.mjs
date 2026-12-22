import { summarizeSignal } from './sdk/index.js';

const $ = id => document.getElementById(id);
const text = (id, value) => { $(id).textContent = value; };
const n = value => Number.isFinite(value) ? Math.round(value) : '—';
const px = value => Number.isFinite(value) ? `${Math.round(value)} px` : '—';
const percent = value => Number.isFinite(value) ? `${Math.round(value * 100)}%` : '—';
const wait = value => Number.isFinite(value) ? `${(value / 1000).toFixed(1)} s` : '—';
const median = score => score?.cssPx?.median;
const labels = { 'no-face': 'no face', blink: 'eyes closed', 'low-quality': 'weak signal', stale: 'late', 'invalid-geometry': 'display changed' };

/** Only a bounded rolling window of timings and quality counters, never gaze. */
export function signalStrip() {
  const history = [];
  const segments = Array.from({ length: 20 }, () => document.createElement('span'));
  $('signalStrip').replaceChildren(...segments);
  text('signalCount', 'Waiting…'); $('signalTip').hidden = true;
  return {
    add(frame) {
      history.push({ capturedAtMs: frame.capturedAtMs, availableAtMs: frame.availableAtMs, exposure: frame.exposure,
        reason: frame.state === 'missing' ? frame.reason : null, timing: frame.timing });
      while (history.length > 600 || history[0]?.availableAtMs < frame.availableAtMs - 5000) history.shift();
    },
    draw() {
      const now = performance.now(), recent = history.filter(f => f.availableAtMs > now - 5000);
      const q = summarizeSignal(recent);
      text('signalCount', q.processed ? `${q.usable} / ${q.processed} readings` : 'Waiting…');
      for (const [i, bar] of segments.entries()) {
        const bucket = recent.filter(f => Math.floor((now - f.availableAtMs) / 250) === 19 - i);
        bar.className = !bucket.length ? '' : bucket.some(f => f.reason) ? 'lost' : 'usable';
      }
      const [reason] = Object.entries(q.missing).sort((a, b) => b[1] - a[1])[0] ?? [];
      let tip = '';
      if (q.missing.stale >= 2 && q.missing.stale > q.processed / 2) {
        tip = 'Most frames took over 500 ms. Try leaving power saver or closing other apps before calibrating.';
      } else if (q.exposure?.readings >= 3 && q.exposure.bright > .1) tip = 'Bright patches near your eyes. Try even shade and check again.';
      else if (q.exposure?.readings >= 3 && q.exposure.dark > .25) tip = 'Dark patches near your eyes. Try softer light from in front.';
      else if (q.processed >= 4 && q.lossFraction > .25) {
        tip = reason === 'stale' ? 'Readings are arriving late. Close other apps or try another processing mode.'
          : reason === 'no-face' ? 'Face the camera and hold the screen steady.' : 'Frequent gaps. Check the camera angle and try even lighting.';
      }
      text('signalTip', tip); $('signalTip').hidden = !tip;
    },
  };
}

function table(id, headings, rows) {
  const t = document.createElement('table');
  for (const [i, values] of [headings, ...rows].entries()) {
    const row = t.insertRow();
    for (const value of values) {
      const cell = document.createElement(i ? 'td' : 'th'); cell.textContent = value; row.append(cell);
    }
  }
  $(id).replaceChildren(t);
}

function budgetPlot(bench) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 444 152');
  svg.setAttribute('aria-label', 'Median error against seconds of calibration. Exact values in the table below.');
  const draw = (tag, attrs, content) => {
    const node = document.createElementNS(svg.namespaceURI, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (content !== undefined) node.textContent = content;
    svg.append(node);
  };
  const rows = [{ cutoffMs: 0, geometry: bench.population, offset: bench.population },
    ...bench.rows.filter(r => r.cutoffMs !== 'final' && r.status !== 'not-reached')];
  const top = Math.max(1, ...rows.flatMap(r => [median(r.geometry), median(r.offset)]).filter(Number.isFinite));
  const x = ms => 48 + 372 * ms / Math.max(1, rows.at(-1).cutoffMs);
  const y = error => 116 - 100 * error / top;
  for (const t of [0, top / 2, top]) {
    draw('text', { x: 39, y: y(t) + 4, 'text-anchor': 'end', fill: 'currentColor', 'font-size': 13 }, n(t));
    draw('line', { x1: 48, x2: 420, y1: y(t), y2: y(t), stroke: 'var(--line)' });
  }
  let last = -100;
  for (const row of rows) {
    const at = x(row.cutoffMs);
    if (at - last < 36 && row !== rows.at(-1)) continue;
    draw('text', { x: at, y: 140, 'text-anchor': 'middle', fill: 'currentColor', 'font-size': 13 }, `${row.cutoffMs / 1000}s`);
    last = at;
  }
  for (const key of ['geometry', 'offset']) {
    const color = key === 'geometry' ? 'var(--action)' : 'var(--accent)';
    let previous;
    for (const row of rows) {
      const error = median(row[key]);
      if (!Number.isFinite(error)) { previous = null; continue; }
      const cx = x(row.cutoffMs), cy = y(error);
      if (previous) draw('line', { x1: previous.cx, x2: cx, y1: previous.cy, y2: cy, stroke: color, 'stroke-width': 2.4 });
      if (key === 'geometry') draw('circle', { cx, cy, r: 5, fill: color });
      else draw('rect', { x: cx - 3, y: cy - 3, width: 6, height: 6, fill: color });
      previous = { cx, cy };
    }
  }
  if (bench.pairedTargets) $('timePlot').replaceChildren(svg);
  else text('timePlot', 'No paired measurements. Error is unknown.');
  const cost = ms => `${ms.toFixed(1)} ms`;
  const describe = { 'no-evidence': 'No complete target', 'not-reached': 'Not reached', 'fit-failed': 'No fit' };
  table('timeTable', ['Budget', 'Dots', 'Model', 'Offset', 'Fit costs¹'], [
    ['0 s', 0, px(median(bench.population)), '—', '—'], ...bench.rows.map(row => [
      row.cutoffMs === 'final' ? 'Full' : wait(row.cutoffMs), row.status === 'not-reached' ? '—' : row.targets,
      row.geometry ? px(median(row.geometry)) : describe[row.status], px(median(row.offset)),
      row.geometry ? `${cost(row.geometryFitMs)} / ${cost(row.offsetFitMs)}` : '—',
    ]),
  ]);
  text('timeNote', `${bench.pairedTargets}/6 dots compared. Offset only shifts the original estimate. The chart stops at the last observed budget. ¹ Fitting time (model / offset) is extra. Early fits are diagnostic only.`);
}

function showQuality(q, readyMs) {
  const metrics = [['Missing', percent(q.lossFraction)], ['Jitter', px(q.jitterRmsCssPx)], ['Delay', `${n(q.latencyMs?.median)} ms`],
    ['Readings', `${q.usable}/${q.processed}`], ['Typical gap', `${n(q.intervalMs)} ms`], ['Fit ready', wait(readyMs)]];
  $('qualityGrid').replaceChildren(...metrics.map(([name, value]) => {
    const div = document.createElement('div'), title = document.createElement('small'), num = document.createElement('b');
    title.textContent = name; num.textContent = value; div.append(title, num); return div;
  }));
  const reasons = Object.entries(q.missing).map(([key, count]) => `${count} ${labels[key] || key}`).join(', ');
  text('qualityNote', `${reasons ? `Gaps: ${reasons}. ` : ''}Loss counts processed frames only. Jitter measures movement between adjacent readings on a fixed dot (${q.jitterPairs} pairs). Delay starts at ${Object.entries(q.clocks).filter(([, v]) => v).map(([k]) => k).join(' / ') || '—'}.`);
  text('qualityLight', q.exposure ? `Eye region: ${percent(q.exposure.bright)} near-white · ${percent(q.exposure.dark)} near-black. Includes skin and background; not a diagnosis of glare.` : 'No eye-region brightness readings.');
}

function showField(field) {
  const names = ['Start', 'Tilt', 'Lean', 'Return'];
  table('fieldTable', ['Prompt', 'Dots', 'Median', 'Jitter', 'Loss'], field.blocks.map(({ exam, quality }, i) => [
    names[i], `${exam.outcomes.filter(o => o.status === 'measured').length}/${exam.outcomes.length}`,
    n(median(exam.accuracy)), n(quality.jitterRmsCssPx), percent(quality.lossFraction),
  ]));
  const measured = field.blocks.flatMap(b => b.exam.outcomes).filter(o => o.status === 'measured').length;
  const recheck = field.recheck ? `After the task, estimates moved a median of ${px(field.recheck.medianDisplacementCssPx)} across ${field.recheck.pairs} matched locations.` : 'No matching start and return readings.';
  text('drift', `${measured}/24 measured. ${recheck}`);
  const [start, tilt, lean] = field.blocks.map(b => b.quality);
  const delta = (a, b) => a === null || b === null ? '—' : n(Math.abs(a - b));
  const answered = field.task.filter(t => ['correct', 'incorrect'].includes(t.status)).length;
  text('posture', `Errors and jitter in pixels. Estimated change: ${delta(tilt.rollDeg, start.rollDeg)}° roll, ${delta(lean.lateralMm, start.lateralMm)} mm sideways. Tickets answered: ${answered}/2. Prompts do not prove movement. A shift can include noise as well as drift.`);
}

function tab(name) {
  for (const button of $('reportTabs').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.panel === name));
    $(button.dataset.panel).hidden = button.dataset.panel !== name;
  }
}
for (const button of $('reportTabs').querySelectorAll('button')) button.onclick = () => tab(button.dataset.panel);

export function reportPanels(report, result) {
  document.querySelector('[data-panel="field"]').hidden = !report.field;
  document.querySelector('[data-panel="budgets"]').hidden = !report.benchmark;
  if (report.benchmark) budgetPlot(report.benchmark);
  if (report.field) showField(report.field);
  showQuality(report.quality, result.readyMs);
  tab(report.field ? 'field' : 'targets');
}
