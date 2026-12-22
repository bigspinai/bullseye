import { targetSequence } from './sdk/index.js';
import { reportPanels } from './field.mjs';

const $ = id => document.getElementById(id);
const dialog = $('journey');
const text = (id, value) => { $(id).textContent = value; };
const preset = () => document.querySelector('input[name=preset]:checked').value;
const seconds = ms => `${(ms / 1000).toFixed(1)} s`;
const median = step => step.exam.accuracy.cssPx?.median;
const pixels = value => Number.isFinite(value) ? `${Math.round(value)} px` : '—';
let saved = null;

function scene(name, night = false) {
  dialog.dataset.scene = name;
  dialog.toggleAttribute('data-night', night);
  for (const id of ['choose', 'story', 'transition', 'receipt']) $(id).hidden = name !== id;
  dialog.scrollTop = 0;
}
function cue(title, heading, instructions, night) {
  text('act', title); text('cue', heading); text('instructionText', instructions);
  scene('transition', night);
}
function wait(signal, choices, timeout) {
  return new Promise((resolve, reject) => {
    const handlers = new AbortController();
    const finish = id => {
      handlers.abort(); clearTimeout(timer);
      if (signal.aborted) reject(signal.reason); else resolve(id);
    };
    const timer = timeout ? setTimeout(() => finish(null), timeout) : 0;
    for (const id of choices) $(id).addEventListener('click', () => finish(id), { signal: handlers.signal });
    signal.addEventListener('abort', () => finish(null), { signal: handlers.signal });
    if (signal.aborted) finish(null);
  });
}

function chart(rows, reference) {
  const chart = $('plot'); chart.replaceChildren();
  const values = rows.map(median);
  if (values.some(n => !Number.isFinite(n))) return;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 500 120');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', rows.map(row => `${row.targets} targets: ${pixels(median(row))}`).join('. '));
  const draw = (name, attrs) => {
    const el = document.createElementNS(svg.namespaceURI, name);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    svg.append(el);
    return el;
  };
  const maximum = Math.max(1, ...values, reference), end = Math.max(1, rows.at(-1).elapsedMs);
  const points = rows.map(row => [53 + 434 * row.elapsedMs / end, 108 - 94 * median(row) / maximum]);
  for (const y of [14, 61, 108]) {
    draw('line', { x1: 53, x2: 488, y1: y, y2: y, stroke: 'var(--line)' });
    draw('text', { x: 44, y: y + 4, 'text-anchor': 'end', fill: 'var(--muted)', 'font-size': '13' }).textContent = Math.round(maximum * (108 - y) / 94);
  }
  const control = 108 - 94 * reference / maximum;
  draw('line', { x1: 53, x2: 488, y1: control, y2: control, stroke: 'var(--muted)', 'stroke-dasharray': '6 5', 'stroke-width': 1.4 });
  draw('polyline', { points: points.map(p => p.join(',')).join(' '), stroke: 'var(--action)', 'stroke-width': 2.6, fill: 'none' });
  points.forEach(([cx, cy], i) => {
    const circle = draw('circle', { cx, cy, r: 5, fill: i === points.length - 1 ? 'var(--accent)' : 'var(--action)', stroke: 'var(--surface)', 'stroke-width': 1.5 });
    const title = document.createElementNS(svg.namespaceURI, 'title');
    title.textContent = `${rows[i].targets} targets · ${seconds(rows[i].elapsedMs)} · ${pixels(values[i])}`;
    circle.append(title);
  });
  chart.append(svg);
}

function renderReport(result, report, elapsed, stats, handheld) {
  const rows = report.comparison;
  const initial = median(rows[0]), final = median(rows.at(-1));
  const measured = report.outcomes.filter(o => o.status === 'measured').length;
  const total = report.protocol.targets.length;
  const all = report.field?.blocks.flatMap(block => block.exam.outcomes) ?? report.outcomes;
  const coverage = `${all.filter(outcome => outcome.status === 'measured').length}/${all.length}`;
  const delta = Math.abs(Math.round(initial) - Math.round(final));
  const { game, preset } = result.run.calibration;
  text('runTitle', `${game.id === 'dots' ? 'Plain dots' : 'Glint · Star Chart'} / ${rows.at(-1).targets} targets / ${report.run.pipeline.processing}`);
  text('reportTitle', report.interrupted ? 'Interrupted check' : report.field ? 'Field report' : 'Calibration report');
  reportPanels(report, result);
  text('change', report.interrupted ? 'The fit was cleared. These partial results do not count as a completed check.'
    : !measured ? 'No usable readings on the new dots. Accuracy is unknown.'
    : measured < total ? 'Some targets were missed. Errors below cover measured targets only.'
      : !delta ? 'The median error barely changed on this check.'
        : `Median error was ${delta} px ${final < initial ? 'lower' : 'higher'} after calibration on the first six dots.`);
  text('before', pixels(initial)); text('after', pixels(final)); text('centerScore', pixels(report.centerErrorCssPx));
  text('coverage', `${coverage} check targets measured · ${result.admittedFrames} calibration frames · ${seconds(elapsed)} including check`);
  text('timeLabel', `${seconds(rows.at(-1).elapsedMs)} of calibration data`);
  text('fitInfo', `Time shows when each prefix of data was available. All fits were computed afterwards (${Math.round(result.fitDurationMs)} ms of fitting). The last fit is used, not the one that scored best.`);
  $('plot').hidden = !measured;
  $('plot').nextElementSibling.hidden = !measured;
  const control = report.centerErrorCssPx;
  const movement = rows.at(-1).movement;
  const distance = movement ? ` Median jump: dots ${pixels(movement.targetCssPx)}, estimate ${pixels(movement.estimateCssPx)}.` : '';
  if (!report.interrupted && measured === total && control !== null && Math.round(final) >= Math.round(control)) {
    text('change', 'The personal fit did not beat always guessing the center on these six dots.');
  }
  text('control', control === null ? '' : `Dashed line: always guessing the center.${distance}`);
  chart(rows, control);
  $('stages').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    for (const label of [row.targets, seconds(row.elapsedMs), pixels(median(row)), pixels(row.exam.accuracy.cssPx?.p90)]) {
      const cell = document.createElement('td'); cell.textContent = label; tr.append(cell);
    }
    return tr;
  }));
  // No raw positions, biometric features, session IDs, URLs or per-frame history.
  saved = {
    format: 'bullseye-lab/2', status: report.interrupted ? 'interrupted' : 'complete',
    accepted: report.accepted, quality: report.quality, benchmark: report.benchmark, field: report.field, readyMs: result.readyMs,
    sdkVersion: report.run.sdkVersion, model: report.run.model, backend: report.run.backend, pipeline: report.run.pipeline,
    game, preset, handheld, revision: report.fit.revision, protocol: report.protocol, interrupted: report.interrupted,
    geometry: { width: report.run.viewport.widthCssPx, height: report.run.viewport.heightCssPx, display: report.run.viewport.display },
    calibrationMs: result.elapsedMs, fittingMs: result.fitDurationMs, checkMs: report.elapsedMs, totalMs: elapsed,
    rejectedFrames: result.rejectedFrames, measured, scheduled: total, session: stats, centerErrorCssPx: control,
    checkpoints: rows.map(({ exam, ...step }) => ({ ...step, accuracy: exam.accuracy,
      targetsChecked: exam.outcomes.map(o => ({ id: o.targetId, status: o.status, frames: o.frameCount, errorCssPx: o.errorCssPx, reason: o.reason })) })),
  };
  text('inspect', report.interrupted ? `Interrupted check · ${coverage} measured · View report →` : 'View calibration report →');
  $('inspect').hidden = false;
}

export function forgetReport() {
  saved = null; $('inspect').hidden = true;
}
export function inActivity() { return dialog.open; }

export async function calibrateInLab(current, config, handheld, stop, inspect = false) {
  if (dialog.open) return;
  if (inspect && saved?.status === 'incomplete') { download(); return; }
  const tracker = current?.preview;
  if (!inspect && !tracker) return;
  const controller = new AbortController();
  const { signal } = controller;
  const abort = () => controller.abort();
  const close = () => { abort(); stop(); };
  const listen = (id, fn) => $(id).addEventListener('click', fn, { signal });
  listen('leave', abort); listen('endCamera', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, { signal });
  current?.controller.signal.addEventListener('abort', abort, { signal });
  $('endCamera').hidden = !tracker;
  text('return', tracker && tracker.mode === 'live' && (!inspect || tracker.fit) ? 'See live gaze →' : 'Return to Lab');
  $('cursor').hidden = true;
  let artwork, audio, attempt, completed = false;
  try {
    scene(inspect ? 'receipt' : 'choose');
    dialog.showModal();
    if (!inspect) {
      $('replaceNote').hidden = !tracker.fit;
      const choice = await wait(signal, ['dots', 'stars']);
      const level = preset();
      const protocol = $('fieldTest').checked ? 'field' : 'quick';
      const count = targetSequence(level).length;
      let game = 'dots';
      if (choice === 'stars') {
        cue('Glint', 'Opening the atlas…', 'Loading the two illustrations.', true);
        const { loadSky, starChart } = await import('./stars.mjs');
        artwork = await loadSky(config, signal);
        signal.throwIfAborted();
        dialog.style.setProperty('--backdrop', `url("${artwork.images.sky}")`);
        $('astral').src = artwork.images.astral;
        text('beginStars', `Light ${count} stars`);
        scene('story', true);
        $('beginStars').focus({ preventScroll: true });
        await wait(signal, ['beginStars']);
        if ($('music').checked && window.AudioContext) {
          audio = new AudioContext();
          await audio.resume().catch(() => {});
        }
        game = starChart(audio);
      } else {
        cue('Plain dots', 'Follow the dots', 'Look at each dot until it moves. No tapping.', false);
        await wait(signal, [], 1750);
      }
      signal.throwIfAborted();
      scene('work', choice === 'stars');
      forgetReport();
      const start = performance.now();
      attempt = { start, preset: level, protocol, accelerator: tracker.accelerator,
        game: game === 'dots' ? { id: 'dots', version: '1' } : { id: game.id, version: game.version } };
      current.checkedFit = null;
      const result = await tracker.calibrate({ game, preset: level, signal, mount: $('work'), benchmark: true });
      if (result.status !== 'calibrated') throw new Error('Not enough clear readings. Face the camera and try again in good light.');
      cue(choice === 'stars' ? '✦  Chart complete  ✦' : 'Calibration complete', 'Six new dots',
        protocol === 'field' ? 'Sit normally and follow the dots. Keep the screen still throughout.' : 'Just look. No tapping this time.', choice === 'stars');
      await wait(signal, [], 2400);
      scene('exam');
      const report = await tracker.validate(result.fit, { mount: $('work'), signal, protocol });
      // Even when stopping, preserve the aggregate ledger for inspection.
      // Never retain a personal fit or a success label for an interrupted run.
      const interrupted = report.interrupted || signal.aborted;
      renderReport(result, { ...report, interrupted }, performance.now() - start, tracker.stats(), handheld);
      if (interrupted) {
        if (!signal.aborted) throw new Error('The check was interrupted. Keep the same screen and try again.');
        return;
      }
      if (report.accepted) current.checkedFit = result.fit;
      else {
        tracker.reset();
        text('return', 'Return to Lab');
        text('change', 'The fit was cleared. Measure all six targets in one check to use it.');
      }
      completed = true;
      scene('receipt');
    }
    $('receipt').focus({ preventScroll: true });
    await wait(signal, ['return']);
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    if (attempt && !completed) {
      if (!saved) {
        const { start, ...settings } = attempt;
        saved = { format: 'bullseye-lab/2', status: 'incomplete', interrupted: true, ...settings,
          reason: signal.aborted ? 'cancelled' : 'setup-or-calibration-failed', totalMs: performance.now() - start,
          model: tracker.model, session: tracker.stats(), handheld };
        text('inspect', 'Save incomplete attempt ↓'); $('inspect').hidden = false;
      }
      tracker.reset();
    }
    abort();
    $('astral').removeAttribute('src'); dialog.style.removeProperty('--backdrop');
    artwork?.release(); void audio?.close();
    dialog.close();
  }
}
$('saveFit').onclick = download;
function download() {
  if (!saved) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(saved, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'bullseye-calibration.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
