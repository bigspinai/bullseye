// Find the Turkey: calibrate on dots, check accuracy head straight and tilted,
// then find a hidden turkey in old photos and compare with other people.
// This file runs the screens; every BullsEye call is in eye-tracking.js.
import * as eyes from './eye-tracking.js';
import { drawHead } from './face-outline.js';
import { gazePath, heatSvg, pathSvg, secondsLabel, slowerThan, stripHtml } from './reveal.js';

/** Marks the visible screen on <body data-stage>, for styling and the smoke test. */
const setStage = name => { document.body.dataset.stage = name; };

// ---------------------------------------------------------------------------
// SETTINGS: what a study would usually change.
// ---------------------------------------------------------------------------
const SETTINGS = {
  // Calibration length: 'quick' (5 dots), 'standard' (9) or 'thorough' (15).
  preset: 'quick',

  // PLACEHOLDER: accepts every complete check, so it says nothing about accuracy (BullsEye
  // already requires all six dots measured). A study should set a limit, such as:
  // check => check.accuracy.cssPx.p90 <= yourLimitPx
  accept: () => true,

  // Which photos, in order, by id from crowd-summary.json.
  rounds: ['kansas-city-market', 'state-street', 'belle-isle'],

  // How long a waiting screen may sit untouched before the camera turns off.
  idleMinutes: 3,
};

const KNOWN = ['preset', 'accept', 'rounds', 'idleMinutes'];
for (const key of Object.keys(SETTINGS)) {
  if (!KNOWN.includes(key)) throw new TypeError(`Unknown setting: ${key}. Expected one of ${KNOWN.join(', ')}.`);
}

const FIND_PAD = 0.02; // a click this near the turkey (share of the diagonal) counts, as it did for the crowd
const MISS_CUE_MS = 1200;
const WAITING = ['face', 'retry', 'check-intro', 'tilt-intro', 'accuracy', 'instructions', 'ready', 'reveal', 'window-changed'];
const TIPS = `<ul><li>Add light in front of you, so your face is evenly lit.</li><li>Sit about an arm’s length from the screen.</li>
  <li>If you wear glasses, tilt the screen slightly to avoid glare on the lenses.</li></ul>`;

const app = document.getElementById('app');
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const show = local ? new URLSearchParams(location.search).get('show') : null;
const crowd = await fetch('./crowd-summary.json').then(r => (r.ok ? r.json() : fail(`HTTP ${r.status}`)))
  .catch(error => { app.innerHTML = '<p role="alert">The photo list (crowd-summary.json) did not load. Reload the page.</p>'; throw error; });
const rounds = SETTINGS.rounds.map(id => crowd.rounds.find(r => r.id === id) ?? fail(`No photo "${id}" in crowd-summary.json`));
const limitSeconds = Math.max(...rounds.map(r => r.timeoutSeconds));
const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
const photos = words[rounds.length] ?? String(rounds.length);

/** The camera session. `token` changes whenever it closes, so late callbacks can tell they are stale. */
const session = { tracker: null, fit: null, stop: null, button: null, token: 0, accuracy: null, results: [], lastInput: performance.now() };

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------
function card(html, buttons = [], { wide = false } = {}) {
  app.innerHTML = `<div class="example-page${wide ? ' wide' : ''}">${html}<div class="actions"></div></div>`;
  const row = app.querySelector('.actions');
  for (const [label, action, primary] of buttons) {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: label, className: primary ? 'example-primary' : '' });
    button.addEventListener('click', action, { once: true });
    row.append(button);
  }
  (app.querySelector('[autofocus]') ?? row.querySelector('button'))?.focus();
}

function intro() {
  setStage('intro');
  const blocker = innerWidth < 768 || matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches ? 'phone'
    : !navigator.mediaDevices?.getUserMedia ? 'no-camera' : null;
  const steps = [
    ['Calibrate', 'About 10 seconds', 'You will look at a few dots, one at a time.'],
    ['Check your accuracy', 'About 20 seconds', 'You will look at a few dots with your head straight and then tilted to check your accuracy.'],
    ['Find the turkey', `Up to ${limitSeconds} seconds a photo`, `You will look for a hidden turkey in ${photos} photos. After each photo, you will see where you looked compared to other people.`],
  ];
  card(`<h1>Find the Turkey</h1>
    <p>Calibrate the tracker on your own webcam to see BullsEye in action. Then look for a hidden turkey in ${photos} photos to compare where you looked against other people.</p>
    <h2>How it works</h2><ol class="steps">${steps.map(([t, d, x]) => `<li><strong>${t}</strong> <span class="example-note">${d}</span><br>${x}</li>`).join('')}</ol>
    <h2>What you need</h2><ul><li>A laptop or desktop with a webcam.</li><li>Permission for this page to use the camera. The browser asks when you start.</li>
    <li>The page goes full screen while the tracker runs.</li></ul>
    <p class="example-note"><strong>Privacy.</strong> Everything runs in this browser tab. No video, images or gaze data are uploaded, and nothing is saved.</p>
    ${blocker ? `<p class="blocked" role="alert">${blocker === 'phone' ? 'This needs a laptop or desktop with a webcam. Open this page on one to try it.'
    : 'This browser does not give pages access to a camera, so it cannot run here.'}</p>` : ''}`,
  blocker ? [] : [['Start', () => start(), true]]);
  if (blocker) setStage('blocked');
}

function problem(kind, again, title = 'The tracker did not start') {
  setStage('problem');
  const body = {
    denied: 'The browser did not give this page the camera. Allow camera access for this site in the address bar, then try again.',
    unavailable: 'No camera was found. Connect a webcam, then try again.',
    failed: 'The eye tracker could not start. Try again. If it keeps failing, reload the page.',
    stopped: 'Something went wrong, so the camera was turned off. Start again. If it keeps failing, reload the page.',
  }[kind];
  card(`<h1>${title}</h1><p>${body}</p>`, [['Try again', again, true], ['Back to the start', async () => { await closeSession(); intro(); }]]);
}

/** Anything unexpected: close the camera and offer a fresh start, never a blank page. */
async function crashed(error) {
  if (error) console.warn(error);
  await closeSession();
  problem('stopped', () => start(), 'The tracker stopped');
}
addEventListener('unhandledrejection', event => { event.preventDefault(); void crashed(event.reason); });

function retry(message) {
  setStage('retry');
  card(`<h1>Let’s try that again</h1><p>${message}</p>${TIPS}`, [['Try again', () => calibrateRound(), true], ['Back to the start', async () => { await closeSession(); intro(); }]]);
}

function released(why) {
  setStage('released');
  card(`<h1>The camera was turned off</h1><p>${why} Starting again begins with calibration.</p>`, [['Start again', () => intro(), true]]);
}

function windowChanged() {
  setStage('window-changed');
  card(`<h1>The window changed</h1><p>The tracker was calibrated for the window as it was. Calibrate again to carry on;
    the photos you have done are kept.</p>`, [['Calibrate again', async () => { await enterFullscreen(); calibrateRound(); }, true],
    ['Back to the start', async () => { await closeSession(); intro(); }]]);
}

// ---------------------------------------------------------------------------
// 1. Camera: open the tracker, then wait for a face
// ---------------------------------------------------------------------------
async function start() {
  session.results = []; session.accuracy = null;
  await enterFullscreen();
  setStage('camera');
  card('<h1>Starting the camera</h1><p>Allow camera access if your browser asks. Loading the eye tracker takes a few seconds.</p>');
  session.stop = new AbortController();
  let checks = 0;
  try {
    // ?show=try-again fails the first check, to preview that screen (localhost only).
    session.tracker = await eyes.openCamera({ signal: session.stop.signal,
      accept: check => (show !== 'try-again' || ++checks > 1) && SETTINGS.accept(check) });
  } catch (error) {
    await closeSession();
    const kind = error?.name === 'NotAllowedError' || error?.name === 'SecurityError' ? 'denied'
      : error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError' ? 'unavailable' : 'failed';
    if (kind === 'failed') console.warn(error);
    return problem(kind, start);
  }
  const { tracker, token } = session;
  eyes.onCameraStopped(tracker, reason => {
    if (session.token !== token) return; // closed by us
    void closeSession();
    released(reason === 'hidden' ? 'The tab was hidden, which always turns the camera off.' : 'The camera stopped.');
  });
  stopButton();
  faceCheck();
}

/** Stands in for the demo's video preview: BullsEye never shows the camera image, so this draws the head pose it reports. */
function faceCheck() {
  setStage('face');
  card(`<h1>Calibration (about 10 seconds)</h1>
    <p>Center your face in front of the camera. Then look at each dot until it moves, so BullsEye can calibrate in this browser tab. <b>No video or images leave your computer.</b></p>
    <canvas class="face" width="320" height="220" aria-hidden="true"></canvas><p class="face-status" role="status">Looking for your face…</p>`,
  [['Start calibration', () => calibrateRound(), true]]);
  const button = app.querySelector('.actions button'), canvas = app.querySelector('canvas.face'), status = app.querySelector('.face-status');
  button.disabled = true;
  const g = canvas.getContext('2d');
  let pose = null, seenAt = -Infinity;
  const off = eyes.watchFace(session.tracker, p => { pose = p; seenAt = performance.now(); });
  const draw = () => {
    if (!canvas.isConnected || !session.tracker) { off(); return; }
    const seen = performance.now() - seenAt < 1000;
    g.clearRect(0, 0, 320, 220);
    g.strokeStyle = '#c9cfcb'; g.lineWidth = 2; g.setLineDash([6, 6]);
    g.beginPath(); g.ellipse(160, 110, 62, 84, 0, 0, 7); g.stroke(); g.setLineDash([]);
    if (seen) {
      const near = 650 / pose.distanceMm;
      drawHead(g, 160, 100, 58, { hx: Math.max(-1.3, Math.min(1.3, (pose.lateralMm ?? 0) / 60)), hz: (near - 1) / 0.5,
        rollDeg: pose.rollDeg, yawDeg: pose.yawDeg, pitchDeg: pose.pitchDeg }, '#2f6b3f', 'rgb(92 173 112 / .12)');
    }
    button.disabled = !seen;
    status.textContent = seen ? 'Face found. Start when you are ready.' : 'Looking for your face…';
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

// ---------------------------------------------------------------------------
// 2. Calibrate on BullsEye's dots
// ---------------------------------------------------------------------------
async function calibrateRound() {
  const { tracker, token } = session;
  if (!tracker) return intro();
  setStage('calibrate');
  app.innerHTML = '';
  const result = await eyes.calibrate(tracker, { preset: SETTINGS.preset, signal: session.stop.signal });
  if (session.token !== token) return;
  if (!result.ok) {
    if (result.why === 'window-changed') return windowChanged();
    if (result.why === 'error') return crashed();
    return retry({ cancelled: 'Calibration was cancelled.', timeout: 'Calibration took too long.' }[result.why]
      ?? 'Calibration did not finish. Try again. If it keeps failing, reload the page.');
  }
  session.fit = result.fit;
  checkIntro();
}

// ---------------------------------------------------------------------------
// 3. Check accuracy: head straight decides; head tilted is measured too
// ---------------------------------------------------------------------------
function checkIntro() {
  setStage('check-intro');
  card(`<h1>Calibration done</h1><p>Next is a short accuracy check. You look at a few dots, first with your head straight and then with it
    tilted toward a shoulder. The tracker is scored on dots it has not seen.</p>`, [['Start the check', () => check(), true]]);
}

async function validate(stage) {
  const { tracker, token } = session;
  if (!stillCalibrated()) { windowChanged(); return null; }
  setStage(stage);
  app.innerHTML = '';
  const check = await eyes.checkAccuracy(tracker, session.fit, { signal: session.stop.signal });
  if (session.token !== token) return null;
  if (check.why === 'window-changed') { windowChanged(); return null; }
  if (check.why === 'cancelled' || check.why === 'timeout') { retry('The accuracy check was cancelled.'); return null; }
  if (check.why === 'error') { crashed(); return null; }
  return check;
}

async function check() {
  const straight = await validate('check');
  if (!straight) return;
  if (!straight.ok) return retry(straight.why === 'interrupted' ? 'The accuracy check was interrupted.' : 'The accuracy check did not pass.');
  setStage('tilt-intro');
  card(`<h1>Now tilt your head</h1><p>Tilt your head toward one shoulder, as if resting your ear on it, and keep it there while you look at the dots.</p>`,
    [['Start', () => tilted(straight), true]]);
}

async function tilted(straight) {
  const report = await validate('check-tilted');
  if (!report) return;
  session.accuracy = { straight: straight.medianPx, tilted: report.medianPx };
  // Each check replaces the last; gaze is only given out after a passed one, so a failed tilted round is followed by one more straight.
  if (!report.ok) {
    setStage('tilt-intro');
    return card('<h1>Head straight again</h1><p>One more quick round of dots with your head straight, so the tracker is ready for the photos.</p>',
      [['Start', async () => {
        const again = await validate('check-again');
        if (!again) return;
        if (!again.ok) return retry('The accuracy check did not pass.');
        accuracy();
      }, true]]);
  }
  accuracy();
}

function accuracyCard() {
  const mmPerPx = 14 * 25.4 / Math.hypot(screen.width, screen.height);
  const cell = px => (px === null ? 'Not measured' : `${(px * mmPerPx / 10).toFixed(2)} cm <small>${Math.round(px)} px</small>`);
  const acc = session.accuracy;
  return `<section class="accuracy"><h2>Your accuracy</h2>
    ${acc ? `<p class="example-note">Median distance on your screen between a dot and where the tracker placed your gaze.</p>
    <dl><div><dt>Head straight</dt><dd>${cell(acc.straight)}</dd></div><div><dt>Head tilted</dt><dd>${cell(acc.tilted)}</dd></div></dl>
    <p class="example-note">Centimetres assume a 14-inch screen, BullsEye’s estimate when a page does not give its display size.</p>`
    : '<p>The accuracy check did not finish, so there is no measurement.</p>'}</section>`;
}

function accuracy() {
  setStage('accuracy');
  card(accuracyCard(), [['Continue to the photos', () => instructions(), true]]);
}

function instructions() {
  setStage('instructions');
  card(`<h1>Find the turkey</h1><p>A turkey is hidden in each of ${photos} photos.<br>Click it when you see it.<br>You have ${limitSeconds} seconds per photo.</p>
    <p class="example-note">Each photo opens full screen, so the tracker stays lined up with your display.</p>`,
  [['Start', () => ready(session.results.length), true]]);
}

// ---------------------------------------------------------------------------
// 4. Find the turkey: gaze is recorded while each photo is on screen
// ---------------------------------------------------------------------------
function ready(index, loadFailed = false) {
  if (!stillCalibrated()) return windowChanged();
  setStage('ready');
  app.innerHTML = `<div class="ready"><p class="example-note">Photo ${index + 1} of ${rounds.length}</p>
    <h1 ${loadFailed ? 'role="alert"' : ''}>${loadFailed ? 'The photo did not load.' : 'The photo appears when you press the button.'}</h1>
    <button type="button" class="example-primary">${loadFailed ? 'Try again' : 'Show the photo'}</button></div>`;
  const button = app.querySelector('button');
  button.addEventListener('click', async () => { await enterFullscreen(); search(index); }, { once: true });
  button.focus();
}

async function search(index) {
  const round = rounds[index], { tracker, token } = session;
  setStage('search');
  // The photo has no alt text here: describing it would give the turkey away. The reveal describes it.
  app.innerHTML = `<div class="search"><div class="search-photo"><img alt="" draggable="false"></div>
    <div class="search-foot"><div class="search-bar" aria-hidden="true"><i></i></div><p class="search-miss" role="status"></p></div></div>`;
  const img = app.querySelector('img'), bar = app.querySelector('.search-bar i'), miss = app.querySelector('.search-miss');
  img.src = round.file;
  try { await img.decode(); } catch { return ready(index, true); }
  if (session.token !== token) return;
  if (!stillCalibrated()) return windowChanged();
  img.dataset.target = JSON.stringify(round.target);

  let recording;
  try {
    recording = eyes.recordPhoto(tracker, session.fit, { img, widthPx: round.size.w, signal: session.stop.signal });
  } catch {
    return eyes.stillCalibrated(tracker, session.fit) ? crashed() : windowChanged();
  }
  const startedAt = performance.now(), limitMs = round.timeoutSeconds * 1000;
  let misses = 0, over = false, missTimer = 0, leftFullscreen = !document.fullscreenElement, raf = 0;
  const onFs = () => { leftFullscreen ||= !document.fullscreenElement; };
  document.addEventListener('fullscreenchange', onFs);
  const done = new Promise(resolve => {
    img.addEventListener('click', event => {
      if (over) return;
      const box = img.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height;
      if (nearTurkey(x, y, round)) return resolve(true);
      misses++;
      miss.textContent = 'Not there. Keep looking.';
      clearTimeout(missTimer);
      missTimer = setTimeout(() => { miss.textContent = ''; }, MISS_CUE_MS);
    });
    const tick = () => {
      const elapsed = performance.now() - startedAt;
      bar.style.transform = `scaleX(${Math.max(0, 1 - elapsed / limitMs).toFixed(4)})`;
      if (session.token !== token) return resolve(null);
      if (elapsed >= limitMs) return resolve(false);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });
  const found = await done;
  over = true;
  const viewMs = Math.min(limitMs, performance.now() - startedAt);
  cancelAnimationFrame(raf); clearTimeout(missTimer); document.removeEventListener('fullscreenchange', onFs);
  if (session.token !== token) return;
  setStage('processing');
  app.innerHTML = '<div class="ready"><div class="spinner" aria-hidden="true"></div><h1 role="status">Working out where you looked</h1></div>';
  let gaze = { complete: false, samples: [] };
  try { gaze = await recording.finish(); } catch (error) { if (session.token === token) console.warn(error); }
  if (session.token !== token) return;
  // The handoff: the photo's gaze samples go to the reveal, which never sees BullsEye.
  const result = { found, seconds: found ? Math.round(viewMs / 100) / 10 : null, misses, viewMs, leftFullscreen,
    samples: gaze.samples, interrupted: !gaze.complete };
  session.results[index] = result;
  reveal(index);
}

function nearTurkey(x, y, round) {
  const [tx, ty, tw, th] = round.target, { w, h } = round.size;
  const dx = Math.max(tx - x, 0, x - (tx + tw)) * w, dy = Math.max(ty - y, 0, y - (ty + th)) * h;
  return Number.isFinite(dx + dy) && Math.hypot(dx, dy) / Math.hypot(w, h) <= FIND_PAD;
}

// ---------------------------------------------------------------------------
// 5. Reveal and summary: nothing here uses BullsEye
// ---------------------------------------------------------------------------
function reveal(index) {
  const round = rounds[index], result = session.results[index], c = round.crowd;
  const path = gazePath(result.samples, round.size, result.viewMs);
  const median = c.seconds.median === null ? '' : ` Median ${secondsLabel(c.seconds.median)}.`;
  const compare = result.seconds === null ? `${c.people - c.found} of ${c.people} people did not find it either.`
    : `You were faster than about ${slowerThan(c.seconds, result.seconds)} of the ${c.found} people who found it.`;
  setStage('reveal');
  app.innerHTML = `<div class="reveal"><p class="example-note">Photo ${index + 1} of ${rounds.length}</p>
    <h1 tabindex="-1">${esc(round.title)}</h1>
    <div class="reveal-grid"><div>
      <div class="reveal-picture" style="aspect-ratio:${round.size.w}/${round.size.h}">
        <img src="${round.file}" alt="${esc(round.alt)}" draggable="false">${c.grid ? `<div class="heat" hidden>${heatSvg(c.grid)}</div>` : ''}
        ${pathSvg(path, round.size, round.target)}</div>
      ${c.grid ? '<label class="switch"><input type="checkbox" role="switch"> Crowd heatmap</label>' : ''}
      <p class="example-note">${path.frames ? `The line is your gaze, from green at the start to purple at the end.${path.rests.length ? ' Numbered dots are places your eyes rested.' : ''} The turkey is outlined.`
    : result.interrupted ? 'Tracking was interrupted during this photo, so no gaze was recorded.' : 'No gaze was recorded for this photo.'}</p>
      ${result.interrupted && path.frames ? '<p class="example-note">Tracking was interrupted during this photo, so the path stops early.</p>' : ''}
      ${result.leftFullscreen && path.frames ? '<p class="example-note">You left full screen during this photo, so the gaze path may be offset.</p>' : ''}
      <p class="example-note">${c.grid ? `The crowd heatmap pools the ${c.usable} people whose tracking was usable on this photo.` : 'There is no crowd heatmap for this photo.'}</p>
    </div><aside class="outcome">
      <h2>${result.seconds === null ? `You did not find it in ${round.timeoutSeconds} s` : `You found it in ${secondsLabel(result.seconds)}`}</h2>
      ${result.misses ? `<p class="example-note">Clicks that missed: ${result.misses}.</p>` : ''}
      <p>${c.found} of ${c.people} people found it.${median}</p><p class="example-note">${compare}</p>
      ${stripHtml(c, round.timeoutSeconds, result.seconds)}
      <div class="actions"></div></aside></div></div>`;
  const toggle = app.querySelector('.switch input');
  toggle?.addEventListener('change', () => { app.querySelector('.heat').hidden = !toggle.checked; });
  const last = index + 1 >= rounds.length;
  const next = Object.assign(document.createElement('button'), { type: 'button', className: 'example-primary', textContent: last ? 'See your results' : 'Next photo' });
  next.addEventListener('click', () => (last ? summary() : ready(index + 1)), { once: true });
  app.querySelector('.outcome .actions').append(next);
  app.querySelector('h1').focus();
}

async function summary() {
  await closeSession();
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  setStage('summary');
  const rows = rounds.map((round, i) => {
    const r = session.results[i];
    return `<tr><td>${esc(round.title)}</td><td>${r?.seconds == null ? 'Not found' : secondsLabel(r.seconds)}</td>
      <td>${round.crowd.found} of ${round.crowd.people}</td><td>${round.crowd.seconds.median === null ? '' : secondsLabel(round.crowd.seconds.median)}</td></tr>`;
  }).join('');
  const month = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(crowd.exportedAt));
  card(`<h1>Your results</h1><p class="example-note" role="status">The camera is off.</p>
    <table><thead><tr><th>Photo</th><th>You</th><th>People who found it</th><th>Crowd median</th></tr></thead><tbody>${rows}</tbody></table>
    ${accuracyCard()}
    <h2>About the comparison data</h2>
    <p class="example-note">${crowd.people} people did this task in a Bigspin study in ${month}. Their gaze was recorded with SaccadeJS, an earlier tracker.
    Times run from the photo appearing to the find. The heatmap pools everyone whose tracking was usable.</p>
    <h3>Photo credits</h3><ul class="example-note">${rounds.map(r => `<li>${esc(r.source)} ${esc(r.license)}</li>`).join('')}</ul>`,
  [['Run it again', () => intro(), true]], { wide: true });
}

// ---------------------------------------------------------------------------
// Camera off, idle release, and window changes
// ---------------------------------------------------------------------------
async function closeSession() {
  const { tracker } = session;
  session.token++;
  session.button?.remove(); session.button = null;
  session.tracker = null; session.fit = null;
  if (!tracker) return;
  session.stop?.abort();
  await eyes.closeCamera(tracker);
}

function stopButton() {
  if (session.button || !session.tracker) return;
  const button = Object.assign(document.createElement('button'), { type: 'button', className: 'example-stop', textContent: 'Stop camera' });
  button.addEventListener('click', async () => {
    await closeSession();
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    setStage('stopped');
    card('<h1>The camera is off</h1><p>Nothing was saved or sent.</p>', [['Back to the start', () => intro(), true]]);
  });
  document.body.append(button);
  session.button = button;
}

async function enterFullscreen() {
  if (document.fullscreenElement || !document.documentElement.requestFullscreen) return;
  try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* allowed to fail; the window is used as it is */ }
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

const stillCalibrated = () => eyes.stillCalibrated(session.tracker, session.fit);
// The reveal is left alone; its Next button checks before the next photo.
for (const target of [window, document]) {
  target.addEventListener(target === window ? 'resize' : 'fullscreenchange', () => {
    if (session.fit && ['check-intro', 'tilt-intro', 'accuracy', 'instructions', 'ready'].includes(document.body.dataset.stage) && !stillCalibrated()) windowChanged();
  });
}

for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel']) addEventListener(type, () => { session.lastInput = performance.now(); }, { passive: true });
setInterval(() => {
  if (session.tracker && WAITING.includes(document.body.dataset.stage) && performance.now() - session.lastInput > SETTINGS.idleMinutes * 60000) {
    void closeSession();
    released('The page was left waiting, so it stopped and turned the camera off.');
  }
}, 5000);

function esc(text) {
  return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
function fail(message) { throw new Error(message); }

intro();
