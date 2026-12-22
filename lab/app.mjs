import { openTracker } from './sdk/index.js';
import { calibrateInLab, inActivity, forgetReport } from './calibrate.mjs';
import { drawIris } from './iris.mjs';
import { signalStrip } from './field.mjs';
import { launch, suggestedDiagonal } from './launch.mjs';
import { dwellMs, median, schedule, score } from './probe.mjs';

const $ = id => document.getElementById(id);
const text = (id, value) => { $(id).textContent = value; };
const show = (id, visible) => { $(id).hidden = !visible; };
const round = n => Number.isFinite(n) ? Math.round(n) : '—';
const place = (element, x, y, unit) => {
  element.style.left = `${x}${unit}`;
  element.style.top = `${y}${unit}`;
};
const embedded = window.self !== window.top;
const mobile = /Android|iPhone|iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches);
const displayKey = () => `${screen.width}:${screen.height}:${screen.orientation?.angle ?? 0}`;
let run, experiment, report, sizeEdited = false;
$('start').disabled = true;
const config = await launch().catch(() => ({ blocked: 'Could not open this preview. Use the ↗ browser button in the conversation again.' }));
$('start').disabled = !!config.blocked;
if (mobile) {
  document.body.classList.add('handheld');
  text('setupHelp', 'Keep the selfie camera at the top. Stay on one screen throughout the check.');
  text('privacy', 'About 61 MiB per start. Video stays on this device.');
}
$('diagonal').oninput = () => { sizeEdited = true; };

new ResizeObserver(() => drawIris($('iris'))).observe($('iris'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => drawIris($('iris')));
function dimensions() {
  text('dimensions', `${innerWidth} × ${innerHeight} px`);
  if (run && run.displayKey !== displayKey()) stop('Screen changed. Confirm the screen size and restart the camera.');
  else if (experiment) stop('Window size changed. Repeat the check without resizing.');
  if (!sizeEdited) $('diagonal').value = suggestedDiagonal(screen.width, screen.height, mobile);
}
addEventListener('resize', dimensions);
screen.orientation?.addEventListener('change', dimensions);
dimensions();
if (config.blocked || (embedded && mobile && document.querySelector('meta[name="lab-camera-site"]'))) {
  show('start', false);
  notice(config.blocked || 'Tap ↗ at the top of this panel to open the camera page in Chrome.');
} else if (embedded) {
  const updateLink = () => {
    const link = new URL(location.href);
    link.hash = new URLSearchParams({ mode: mode(), processing: processing(), diagonal: $('diagonal').value });
    $('external').href = link.href;
  };
  updateLink();
  $('setup').addEventListener('input', updateLink);
  $('external').onclick = event => { if (!$('diagonal').reportValidity()) event.preventDefault(); };
  show('external', true);
  show('start', false);
  text('privacy', 'Open in a tab for camera access. No recording.');
} else {
  // Carry only visible choices across tabs. Never auto-start a camera.
  const initial = new URLSearchParams(location.hash.slice(1));
  const size = Number(initial.get('diagonal'));
  if (size >= 3 && size <= 60) { $('diagonal').valueAsNumber = size; sizeEdited = true; }
  if (initial.get('mode') === 'webgpu') document.querySelector('[value=webgpu]').checked = true;
  if (['live', 'deferred'].includes(initial.get('processing'))) document.querySelector(`[name=processing][value=${initial.get('processing')}]`).checked = true;
  describeMode();
}
$('expand').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { notice('Full screen is unavailable here. Open Lab in a separate tab.'); }
};
document.addEventListener('fullscreenchange', () => {
  $('expand').querySelector('span').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
});
function notice(message) {
  text('notice', message || '');
  show('notice', !!message);
}
function mode() { return document.querySelector('input[name=mode]:checked').value; }
function processing() { return document.querySelector('input[name=processing]:checked').value; }
function describeMode() {
  text('modeHelp', processing() === 'live' ? 'Show current gaze only. Frames over 500 ms old count as missing.'
    : `${processing() === 'auto' ? 'Auto tests speed and chooses a mode. ' : ''}Deferred keeps small eye images in memory on this device until processed, with no live cursor.`);
  text('hint', mode() === 'webgpu' ? 'Requires 16-bit GPU shaders. Only the first network uses WebGPU.'
    : mobile ? 'Estimate in inches. Use the open display size, or the cover size when folded.'
      : 'Use the diagonal of the whole display, not the browser window.');
}
$('setup').addEventListener('change', describeMode);
const reasons = {
  'no-face': 'No face detected', blink: 'Eyes closed', 'low-quality': 'Unclear signal',
  'invalid-geometry': 'Display changed', stale: 'Frame arrived late',
};
function stage(title, guidance, signal) {
  text('state', title); text('guidance', guidance); text('signal', signal);
}
const stages = {
  loading: ['Checking Wave 6', 'Loading the local model and checking its files before asking for camera access.', 'Loading model'],
  permission: ['Allow camera access', 'Allow the front camera in the browser prompt. No microphone is needed.', 'Waiting for camera'],
  starting: ['Starting camera', 'Keep your face in view and look toward the screen.', 'Starting'],
  measuring: ['Checking speed', 'Face the camera in even light. We’ll time at least six predictions before choosing a mode.', 'Timing predictions'],
};
function syncFit(current) {
  const fit = current?.preview?.fit;
  const calibrated = !!fit;
  const deferred = current?.preview?.mode === 'deferred';
  $('history').replaceChildren(); show('history', false);
  show('overlayOption', !deferred); show('trial', deferred && calibrated && current.checkedFit === fit);
  show('trialNote', deferred && calibrated);
  text('trialNote', current?.checkedFit === fit ? 'Look around the page. A map of past readings will appear after processing.' : 'Repeat calibration to measure all six targets.');
  text('modeTag', !current ? 'Camera off' : deferred ? 'Deferred' : calibrated ? `Personal fit ${fit.revision}` : 'Live');
  text('state', calibrated ? 'Personal fit' : 'Live preview');
  text('guidance', calibrated ? 'The map now uses your personal fit. Recalibrate or clear it to go back.'
    : 'Look around the page. The map shows your whole window. Expect some offset without calibration.');
  text('calibrate', calibrated ? 'Calibrate again  ✦' : 'Calibrate  ✦');
  if (deferred) {
    text('state', calibrated ? 'Deferred · personal fit' : 'Deferred tracking');
    text('guidance', 'The signal shows eye visibility, not a prediction. Results appear after each activity.');
    clearMarker(); text('message', calibrated ? 'Ready for a short trial' : 'Calibrate to test your gaze');
  }
  show('raw', calibrated); show('probe', !calibrated && !deferred); show('probeNote', !calibrated && !deferred);
  show('center', mobile && !calibrated && !deferred); show('motionHint', mobile && !calibrated && !deferred);
  if (current) { current.revision = fit?.revision; setAnchor(null); }
}
function setActive(active) {
  if (!active) syncFit(null);
  show('decision', false);
  show('setup', !active); show('running', active); show('check', false);
  show('start', !active && !embedded); show('stop', active);
  show('map', active); show('iris', !active);
  $('signal').classList.toggle('live', active);
  if (!active) drawIris($('iris'));
}
function clearMarker() {
  show('point', false); show('cursor', false);
  text('xy', 'X  —    Y  —');
}
function details(rows) {
  const children = [];
  for (const [label, value] of Object.entries(rows)) {
    const name = document.createElement('dt'); name.textContent = label;
    const content = document.createElement('dd'); content.textContent = value;
    children.push(name, content);
  }
  $('details').replaceChildren(...children);
}
function updateStats(current, final = false) {
  const { preview, latest, delays } = current;
  if (!preview) return;
  const stats = preview.stats();
  if (!final && !inActivity()) current.signalStrip.draw();
  const ms = median(delays);
  const deferred = preview.mode === 'deferred';
  const count = deferred ? current.readiness : stats.processed;
  text('rateTitle', deferred ? 'Signal rate' : 'Tracking rate');
  text('fps', stats.elapsedMs && count ? (1000 * count / stats.elapsedMs).toFixed(1) : '—');
  text('delay', round(ms));
  text('delayTitle', deferred ? 'Signal delay' : current.timing.capture === stats.processed && stats.processed ? 'Capture delay' : 'Frame delay');
  if (current.trial && run === current) {
    const remaining = Math.ceil((current.trial.end - performance.now()) / 1000);
    text('message', remaining > 0 ? `Collecting · ${remaining} s` : `Processing · ${stats.pending} remaining`);
  }
  const pose = latest?.pose;
  text('distance', pose ? round(pose.distanceMm / 10) : '—');
  text('yaw', round(pose?.yawDeg));
  if (!$('diagnostics').open && !final) return;
  details({
    'Session': final ? 'Ended · last readings' : `${preview.mode} · ${current.revision ? `personal fit ${current.revision}` : 'no personal calibration'}`,
    'Execution': `${stats.execution === 'main' ? 'Page' : 'Worker'}${stats.fallback ? ` · ${stats.fallback}` : ''} · ${stats.capture}`,
    'Capture': `${stats.callbackFrames} fallback ticks · ${stats.sampledOut} excluded by rate`,
    ...(deferred && { 'Queue': `${stats.pending} pending · peak ${stats.peakPending} · ${stats.dropped} dropped` }),
    'Model': `${preview.model.id} / ${preview.model.version}`,
    'SHA-256': preview.model.manifestSha256,
    'Early network': preview.accelerator === 'wasm' ? 'CPU · WASM' : 'WebGPU',
    'CPU threads': stats.cpuThreads,
    'Camera': `${stats.width} × ${stats.height} px`,
    'First point': stats.firstPointMs === null ? 'No estimate yet' : `${round(stats.firstPointMs)} ms including setup and permission`,
    'Processed': `${stats.processed} frames · ${stats.points} points · ${stats.processed - stats.points} missing`,
    'Skipped': `${stats.busyDrops} while busy · ${stats.missedCallbacks} presentation gaps`,
    'Delay': `Median of last ${delays.length} processed frames · ${Object.entries(current.timing).filter(([, n]) => n).map(([k, n]) => `${n} from ${k}`).join(', ') || 'waiting'}`,
    'Head angle': pose ? `${round(pose.pitchDeg)}° pitch · ${round(pose.rollDeg)}° roll` : '—',
    'Page JS heap': performance.memory ? `~${round(performance.memory.usedJSHeapSize / 1048576)} MiB · excludes worker and GPU` : 'Not reported by this browser',
  });
}
function frame(current, value) {
  if (run !== current) return;
  if (current.displayKey !== displayKey()) { dimensions(); return; }
  if (current.anchor && current.anchor.viewport.geometryId !== value.viewport.geometryId) setAnchor(null);
  if (current.revision !== current.preview.fit?.revision) syncFit(current);
  current.latest = value;
  current.signalStrip.add(value);
  $('center').disabled = value.state !== 'provisional';
  current.delays.push(value.availableAtMs - value.capturedAtMs);
  if (current.delays.length > 60) current.delays.shift();
  current.timing[value.timing]++;
  if (experiment) {
    if (value.viewport.geometryId !== experiment.geometry) {
      stop('Display geometry changed during the check. Try again without moving the window.'); return;
    }
    experiment.frames.push({ state: value.state, basis: value.basis, x: value.x, y: value.y, capturedAtMs: value.capturedAtMs });
  }
  clearTimeout(current.stale);
  current.stale = setTimeout(() => {
    clearMarker();
    const late = value.state === 'missing' && value.reason === 'stale';
    text('signal', late ? 'Frames arriving late' : 'Waiting for frames');
    text('message', late ? 'Processing exceeded 500 ms' : 'No recent reading');
    current.latest = null; $('probe').disabled = true; $('center').disabled = true;
  }, 850);
  if (value.state === 'missing') {
    clearMarker();
    text('signal', reasons[value.reason] || 'Signal lost');
    text('message', value.reason === 'no-face' ? 'Face the camera in good light' : reasons[value.reason]);
    $('probe').disabled = true;
    return;
  }
  if (value.state === 'uncalibrated') {
    text('signal', 'Eyes visible');
    if (!current.trial && $('history').hidden) text('message', current.revision ? 'Ready for a short trial' : 'Calibrate to test your gaze');
    return;
  }
  $('probe').disabled = false;
  text('signal', value.state === 'calibrated' ? 'Personal fit' : current.anchor ? 'Motion only' : 'Provisional');
  const { x, y, viewport: view } = value;
  // A phone's camera may be far off center. A local display offset lets the
  // user see movement even then. Never apply it to the check, overlay or data.
  const mx = current.anchor ? view.widthCssPx / 2 + x - current.anchor.x : x;
  const my = current.anchor ? view.heightCssPx / 2 + y - current.anchor.y : y;
  const inView = (a, b) => a >= 0 && b >= 0 && a < view.widthCssPx && b < view.heightCssPx;
  text('xy', `X ${round(x)}   Y ${round(y)}`);
  text('message', inView(mx, my) ? '' : 'Estimate outside this window');
  show('point', inView(mx, my) && !experiment);
  show('cursor', inView(x, y) && !experiment && !inActivity() && $('overlay').checked);
  place($('point'), 100 * mx / view.widthCssPx, 100 * my / view.heightCssPx, '%');
  place($('cursor'), x, y, 'px');
}
function setAnchor(point) {
  run.anchor = point;
  text('center', point ? 'Return to raw map' : 'Center motion view');
  text('motionHint', point ? 'Map shows movement from your chosen center. The test still uses raw positions.' : 'Look at the middle of the screen, then tap. Only the map will shift, not the test results.');
}
$('center').onclick = () => {
  if (run?.latest?.state === 'provisional') setAnchor(run.anchor ? null : run.latest);
};
function failure(error) {
  if (error?.name === 'NotAllowedError') return 'Camera permission denied. Allow this tab to use the camera, then try again.';
  if (error?.name === 'NotFoundError') return 'No camera was found. Connect a camera and try again.';
  if (error?.name === 'NotReadableError') return 'Camera unavailable. Close other camera apps and try again.';
  if (error?.name === 'OverconstrainedError') return 'The requested camera is unavailable. Check that Chrome can use the selfie camera.';
  if (error?.name === 'AbortError') return 'Camera setup was cancelled.';
  if (config.assetOrigin && /fetch|load model file|network/i.test(error?.message)) return 'Model link expired or offline. Reopen Lab from the conversation using ↗.';
  if (/https?:|blob:|\bWorker\b/.test(error?.message)) return 'This browser blocked the tracker. Open Lab in Chrome using ↗.';
  return error?.message || 'Could not start the tracker.';
}
async function start() {
  if (run || config.blocked || embedded || !$('diagonal').reportValidity()) return;
  const scale = $('diagonal').valueAsNumber * 25.4 / Math.hypot(screen.width, screen.height);
  const display = { source: 'estimated', cameraPosition: 'top-center', widthMm: screen.width * scale, heightMm: screen.height * scale };
  const current = { controller: new AbortController(), delays: [], diagonal: $('diagonal').valueAsNumber,
    displayKey: displayKey(), signalStrip: signalStrip(), readiness: 0, timing: { capture: 0, presentation: 0, callback: 0 } };
  run = current;
  report = null; forgetReport(); show('results', false); setActive(true); notice(''); clearMarker();
  text('message', 'Preparing tracker'); $('stop').querySelector('span').textContent = 'Cancel';
  for (const id of ['fps', 'delay', 'distance', 'yaw']) text(id, '—');
  details({ Model: 'Verifying Wave 6…' });
  try {
    const preview = await openTracker({
      ...config, display, processing: processing(), accelerator: mode(), signal: current.controller.signal,
      camera: mobile ? { ownership: 'sdk', constraints: { facingMode: { ideal: 'user' }, width: { ideal: 720 }, height: { ideal: 720 } } } : undefined,
      onStage: key => stage(...stages[key]),
      onAssetProgress: (done, count) => text('message', done === count ? 'Starting model…' : `Verified ${done} / ${count} files`),
    });
    if (run !== current) { await preview.dispose(); return; }
    current.preview = preview;
    preview.closed.then(({ reason, error }) => {
      if (run === current) stop(reason === 'hidden' ? 'Camera stopped when the tab was hidden.' : failure(error));
    });
    const check = preview.device;
    if (check || preview.stats().execution === 'main') {
      const why = check ? `${check.usableHz.toFixed(1)} usable/s · 90% within ${round(check.p90Ms)} ms. ${check.reason === 'within-budget' ? 'Fast enough for live gaze.' : check.reason === 'rate' ? 'Low delivery rate: collecting for later.' : 'High delay: collecting for later.'}` : '';
      const fallback = preview.stats().execution === 'main' ? 'Using the page instead of a worker. Processing can briefly pause the page.' : '';
      text('decision', [why, fallback].filter(Boolean).join(' ')); show('decision', true);
    }
    if (preview.mode === 'deferred') preview.onSignal(value => { current.readiness++; frame(current, value); });
    else preview.onFrame(value => frame(current, value));
    current.timer = setInterval(() => updateStats(current), 400);
    $('stop').querySelector('span').textContent = 'Stop camera';
    text('message', 'Finding your eyes…');
    syncFit(current); text('signal', 'Looking for face');
    show('check', true); $('probe').disabled = true; $('center').disabled = true;
  } catch (error) {
    if (run === current) stop(failure(error));
  }
}
function stop(message = '') {
  if (!run) return;
  const current = run; run = null;
  current.trial?.finish(); current.controller.abort();
  clearInterval(current.timer); clearTimeout(current.stale);
  if (experiment) finishCheck(current, true);
  clearMarker(); setActive(false); text('signal', 'Camera off'); notice(message);
  if (current.preview) updateStats(current, true);
  else details({ Session: 'No preview started' });
}
function beginCheck() {
  if (experiment || run?.latest?.state !== 'provisional') return;
  const steps = schedule();
  const check = {
    geometry: run.latest.viewport.geometryId, frames: [], windows: [], before: run.preview.stats(),
    width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
  };
  experiment = check;
  show('results', false); clearMarker(); show('test', true); show('target', false); show('instruction', true);
  document.body.classList.add('testing');
  $('cancel').focus({ preventScroll: true });
  const readyAt = performance.now() + 1400;
  function advance(now) {
    if (experiment !== check) return;
    const last = check.windows.at(-1);
    if (now >= readyAt && (!last || now - last.start >= dwellMs)) {
      if (last) last.end = now;
      const target = steps[check.windows.length];
      if (!target) {
        show('target', false);
        // Drain the last in-flight frame. The SDK marks delays over 500 ms stale.
        check.drain = setTimeout(() => {
          if (experiment !== check) return;
          finishCheck(run, false);
          stop();
        }, 550);
        return;
      }
      check.windows.push({ start: now });
      show('instruction', false); show('target', true);
      place($('target'), 100 * target.x, 100 * target.y, '%');
    }
    check.raf = requestAnimationFrame(advance);
  }
  check.raf = requestAnimationFrame(advance);
}
function finishCheck(current, interrupted) {
  const check = experiment;
  experiment = null;
  clearTimeout(check.drain); cancelAnimationFrame(check.raf);
  document.body.classList.remove('testing'); show('test', false);
  const { preview } = current;
  const result = score(check.windows, check.frames, check.width, check.height);
  const stats = preview.stats();
  report = {
    ...result, interrupted, model: preview.model, accelerator: preview.accelerator, browser: navigator.userAgent,
    screenDiagonalIn: current.diagonal, devicePixelRatio: check.dpr, session: stats, timingSources: { ...current.timing },
    handheld: mobile, cameraAssumption: 'top-center', scoring: 'unshifted population estimate',
    checkBusyDrops: stats.busyDrops - check.before.busyDrops, checkPresentationGaps: stats.missedCallbacks - check.before.missedCallbacks,
    targetDurationsMs: check.windows.map(w => w.end ? w.end - w.start : null),
    medianRecentDelayMs: median(current.delays),
  };
  const rows = result.groups.map(row => {
    const tr = document.createElement('tr');
    for (const label of [row.size === 'card' ? 'Card' : 'Near', row.axis === 'x' ? 'Left / right' : 'Up / down', `${row.correct} / ${row.scheduled}`, row.missing]) {
      const td = document.createElement('td'); td.textContent = label; tr.append(td);
    }
    return tr;
  });
  document.querySelector('tbody').replaceChildren(...rows);
  const error = result.medianErrorCssPx;
  text('resultHeading', interrupted ? 'Check interrupted' : 'Direction check');
  text('summary', `${result.measuredTargets} of ${result.scheduledTargets} targets measured. ${error === null ? 'No position estimate.' : `Median position error: ${round(error)} px.`} ${result.missingFrames} missing readings in scoring windows.`);
  show('results', true); $('results').focus({ preventScroll: true });
  if (!interrupted) requestAnimationFrame(() => $('results').scrollIntoView({ block: 'nearest' }));
}
$('save').onclick = () => {
  if (!report) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'bullseye-direction.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
async function personal(inspect = false) {
  const current = run;
  if (experiment || inActivity()) return;
  notice('');
  try { await calibrateInLab(current, config, mobile, stop, inspect); }
  catch (error) { notice(failure(error)); }
  finally { if (current && run === current && !inspect) syncFit(current); }
}
$('trial').onclick = async () => {
  const current = run;
  if (!current || current.trial || current.checkedFit !== current.preview?.fit) return;
  const buttons = ['trial', 'calibrate', 'raw', 'inspect'];
  const fit = current.checkedFit;
  try {
    notice('');
    const { innerWidth: w, innerHeight: h } = window;
    const trial = current.preview.record(fit, { signal: current.controller.signal });
    for (const id of buttons) $(id).disabled = true;
    $('history').replaceChildren(); show('history', false);
    text('trialNote', 'Look around the screen for five seconds.');
    const result = await new Promise((resolve, reject) => {
      const finish = () => { clearTimeout(timer); trial.finish().then(resolve, reject); };
      const timer = setTimeout(finish, 5000);
      current.trial = { end: performance.now() + 5000, finish };
    });
    if (current !== run) return;
    if (result.status !== 'complete' || current.preview.fit !== fit) throw new Error('Recording interrupted. Try again with a stable display.');
    let outside = 0;
    for (const { x, y } of result.samples) {
      if (x < 0 || x >= w || y < 0 || y >= h) { outside++; continue; }
      const dot = document.createElement('i'); place(dot, x * 100 / w, y * 100 / h, '%'); $('history').append(dot);
    }
    show('history', true); text('message', 'Past positions · 5 s');
    text('trialNote', `${result.samples.length} measurements · ${outside} off-screen · ${result.lost.length} missing · ${(result.catchUpMs / 1000).toFixed(1)} s catch-up. No trace saved.`);
  } catch (error) { if (run === current) notice(failure(error)); }
  finally { current.trial = null; for (const id of buttons) $(id).disabled = false; }
};
$('calibrate').onclick = () => personal();
$('inspect').onclick = () => personal(true);
$('raw').onclick = () => { run?.preview?.reset(); clearMarker(); syncFit(run); };
$('start').onclick = start;
$('probe').onclick = beginCheck;
$('stop').onclick = $('cancel').onclick = () => stop();
addEventListener('keydown', event => { if (event.key === 'Escape') stop(); });
details({ Model: 'BullsEye Wave 6', Tracking: 'Raw positions · zero calibration targets', Camera: 'Off' });
