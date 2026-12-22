// Optional integration suite. Only Chromium fake media and a pinned public still
// are permitted. This does not request a physical device or measure gaze accuracy.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { sha256 } from '../dist/inference/assets.js';
import { labFiles, serve } from './lab-files.mjs';
import { checkPersonal } from './check-personal.mjs';
import { pilot } from './pilot.mjs';

const files = await labFiles();
checkPersonal(files.get('model/prior'));
const baseline = process.env.BULLSEYE_BASELINE;
if (!process.env.BULLSEYE_ASTRONAUT) throw new Error('Set BULLSEYE_ASTRONAUT to scikit-image data/astronaut.png');
const data = await readFile(process.env.BULLSEYE_ASTRONAUT);
assert.equal(await sha256(data), '88431cd9653ccd539741b555fb0a46b61558b301d4110412b5bc28b5e3ea6cb5', 'Unexpected test photograph');
files.set('fixture', data);
files.set('compare.mjs', await readFile(new URL('compare-wave.mjs', import.meta.url)));
files.set('reference/ort.mjs', files.get('model/ort'));
const inferenceOnly = process.argv.includes('--inference-only');
const known = {
  prototype: {
    'browser_features.js': 'ff9076a45cdf58153701d5bfea44c6d64cbcee887e0e144684fa0881f5ea99cd',
    'hindsight_tracker.js': 'c117c18cefc0b348a05e83f3f038566f7ef0f06a59f64a94cad5aa3b251d5543',
    'lora_trainer.js': '74fc914d7f6a52718409d52bfca7a21685e27d84aee05efc18034cd91738cc71',
  },
  fb5a149: {
    'browser_features.js': '9666c356d0b4b4b1c0a456b56dfa8cf5d558a07f238135d547c4b5bf5c46b3b5',
    'hindsight_tracker.js': 'c117c18cefc0b348a05e83f3f038566f7ef0f06a59f64a94cad5aa3b251d5543',
    'lora_trainer.js': 'a95357c5ace0cdf8dde0c9af923f57c4e3f00cc0554258d4464966483e47d387',
  },
};
known['4daf62e'] = { ...known.fb5a149, 'lora_trainer.js': '14968ed8ea6c07b055bb7c12df4deae8b500422e4d9bae40c5db7d941951fddf' };
const digests = {};
for (const name of Object.keys(known.fb5a149)) {
  const pinned = await readFile(new URL(`../integrations/dropin/kernel/${name}`, import.meta.url));
  assert.equal(await sha256(pinned), known['4daf62e'][name]);
  const bytes = baseline ? await readFile(resolve(baseline, name)) : pinned;
  digests[name] = await sha256(bytes);
  files.set(`reference/${name}`, bytes);
  if (name === 'lora_trainer.js') files.set(`compat/${name}`, pinned);
}
const reference = Object.keys(known).find(key => Object.entries(known[key]).every(([name, sha]) => digests[name] === sha));
assert.ok(reference, 'Expected one complete pinned reference, not a mix of revisions');
const server = await serve(files);
let browser;
async function check() {
  browser = await chromium.launch({
    executablePath: process.env.BULLSEYE_CHROME || undefined,
    args: ['--use-fake-device-for-media-stream', ...(process.env.BULLSEYE_ANGLE_GL ? ['--use-gl=angle', '--use-angle=gl'] : [])],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['camera'] });
  const network = new Set(), errors = [];
  context.on('request', req => {
    const url = req.url();
    if (url.startsWith('blob:') || url.startsWith('data:')) return;
    if (!url.startsWith(server.url) || req.method() !== 'GET' || req.postData() !== null) errors.push(`Unexpected request: ${req.method()} ${url}`);
    else network.add(url.slice(server.url.length));
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url);
  console.log(`Chrome ${browser.version()} · fake camera only`);
  assert.equal(await page.evaluate(() => crossOriginIsolated), true);
  const probes = inferenceOnly ? 16 : 4;
  let result;
  for (const cpuThreads of inferenceOnly ? [1, 2, 3, 4] : [4]) {
    result = await page.evaluate(params => new Promise((resolve, reject) => {
      const worker = new Worker('./compare.mjs', { type: 'module' });
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('Comparison timed out')); }, 120000);
      worker.onerror = e => reject(new Error(e.message));
      worker.onmessage = ({ data }) => {
        worker.terminate(); clearTimeout(timer);
        if (data.error) reject(new Error(data.error)); else resolve(data.result);
      };
      worker.postMessage(params);
    }), { cpuThreads, probes, training: inferenceOnly && cpuThreads === 1 && reference === 'fb5a149' });
    if (inferenceOnly && cpuThreads === 1 && reference === 'fb5a149') assert.equal(result.identicalGradients, 84);
    console.log(`Single-thread ${reference} vs frozen inference:`, result);
    assert.equal(result.presented, 5);
    assert.equal(result.checked + result.missing.length, result.presented);
    assert.ok(result.checked >= 3);
    assert.equal(result.identical, result.checked + probes);
  }
  if (inferenceOnly) { assert.deepEqual(errors, []); return; }
  // This suite explicitly requests live output, including a face-free camera.
  // check-adaptive.mjs exercises the automatic and deferred choices.
  await page.click('input[name=processing][value=live]+span');
  await page.evaluate(() => {
    const devices = navigator.mediaDevices;
    window.openFake = devices.getUserMedia.bind(devices);
    window.tracks = [];
    devices.getUserMedia = async constraints => {
      if (constraints.audio !== false) throw new Error('Audio requested');
      const stream = await window.openFake(constraints);
      window.tracks.push(...stream.getTracks());
      return stream;
    };
  });
  const click = id => page.click('#' + id, { timeout: 10000 });
  const wait = (fn, timeout = 20000) => page.waitForFunction(fn, undefined, { timeout });
  const ended = () => wait(() => tracks.every(t => t.readyState === 'ended'));
  // Tampering is fatal before permission. Then exercise cancellation and retry.
  const heads = files.get('model/heads');
  files.set('model/heads', Buffer.from('not the weights'));
  await click('start');
  await wait(() => document.querySelector('#notice').textContent.includes('Integrity check failed for heads'));
  files.set('model/heads', heads);
  await click('start'); await click('stop');
  assert.equal(await page.evaluate(() => tracks.length), 0);
  await context.clearPermissions();
  await context.grantPermissions([]);
  await click('start');
  await wait(() => document.querySelector('#notice').textContent.includes('permission denied'));
  await context.grantPermissions(['camera']);
  await click('start');
  await wait(() => document.querySelector('#signal').textContent === 'No face detected');
  assert.equal(await page.evaluate(() => tracks.length), 1);
  await click('stop'); await ended();
  console.log('Tamper refusal, cancellation, denied permission, retry, no-face and camera release passed');

  // An explicitly borrowed stream must survive teardown. Abort during the
  // permission prompt and release a late owned stream as well.
  await page.evaluate(async () => {
    const { openPreview } = await import('./sdk/index.js');
    const stream = await openFake({ video: true });
    const track = stream.getVideoTracks()[0];
    const preview = await openPreview({ assets: './model/', camera: { ownership: 'host', stream } });
    await Promise.all([preview.dispose(), preview.dispose()]);
    if (track.readyState !== 'live') throw new Error('Borrowed track stopped');
    const original = navigator.mediaDevices.getUserMedia;
    const controller = new AbortController();
    let grant;
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => { grant = resolve; controller.abort(); });
    try {
      await openPreview({ assets: './model/', signal: controller.signal });
      throw new Error('Unexpected late permission');
    } catch (e) { if (e.name !== 'AbortError') throw e; }
    grant(stream);
    await new Promise(resolve => setTimeout(resolve, 1));
    if (track.readyState !== 'ended') throw new Error('Late camera grant leaked');
    navigator.mediaDevices.getUserMedia = original;
  });
  console.log('Host ownership, repeat disposal and late permission cleanup passed');
  await page.evaluate(async () => {
    const image = await createImageBitmap(await (await fetch('./fixture')).blob());
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext('2d');
    window.blank = false;
    window.pump = setInterval(() => {
      ctx.fillRect(0, 0, 640, 480);
      if (!window.blank) ctx.drawImage(image, 64, 0, 480, 480);
    }, 50);
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = canvas.captureStream(20);
      tracks.push(...stream.getTracks());
      return stream;
    };
  });
  const live = () => wait(() => document.querySelector('#signal').textContent === 'Provisional');
  await click('start'); await live();
  await page.evaluate(() => { window.blank = true; });
  await wait(() => document.querySelector('#signal').textContent === 'No face detected');
  await page.evaluate(() => { window.blank = false; }); await live();
  await click('probe'); await wait(() => !document.querySelector('#target').hidden);
  assert.equal(await page.isVisible('#cursor'), false);
  assert.equal(await page.isVisible('#point'), false);
  await wait(() => !document.querySelector('#results').hidden, 45000);
  const download = page.waitForEvent('download');
  await click('save');
  const report = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  assert.equal(report.interrupted, false);
  assert.equal(report.scheduledTargets, 32);
  assert.ok(report.measuredTargets > 0 && report.session.points > 0);
  assert.equal(report.model.manifestSha256, result.model.manifestSha256);
  assert.equal(report.groups.reduce((n, g) => n + g.scheduled, 0), 16);
  console.log('Still image → blank → still recovered; check + export passed. Not a human result.', {
    ...report.session, medianRecentDelayMs: report.medianRecentDelayMs, timing: report.timingSources,
  });
  assert.equal(Object.values(report.timingSources).reduce((sum, n) => sum + n, 0), report.session.processed);
  await ended();

  // The image is a transport fixture, not a participant. Test both experiences
  // on one camera lease, check the untouched schedule and never assert a gain.
  await click('start'); await live();
  const leaseCount = await page.evaluate(() => tracks.length);
  const games = files.has('model/astral') ? ['dots', 'stars'] : ['dots'];
  if (games.length === 1) {
    console.log('Star Chart skipped: BULLSEYE_ART is not set.');
    assert.equal(await page.locator('#stars').getAttribute('hidden'), '');
  }
  for (const game of games) {
    await click('calibrate'); await page.click('input[value=quick]+span');
    const extended = game === 'dots';
    await page.locator('#fieldTest').setChecked(extended);
    await click(game);
    if (game === 'stars') {
      await click('beginStars');
      for (let i = 1; i <= 5; i++) {
        await page.waitForFunction(n => document.querySelector('.skyCount')?.textContent.includes(` ${n} /`) &&
          document.querySelector('#star.ready'), i, { timeout: 12000 });
        await click('star');
      }
    }
    await page.waitForSelector('#journey[data-scene=exam]', { timeout: 25000 });
    assert.equal(await page.isVisible('#cursor'), false);
    if (extended) {
      // Drop the fixture during the 3.2 s instruction, before the first tilt dot.
      // Polling for the dot to appear can leave a real point in its 850 ms
      // measurement window on a fast tracker. Never alter the exam clock.
      await page.getByText('Tilt your head slightly', { exact: true }).waitFor({ timeout: 16000 });
      await page.evaluate(() => { window.blank = true; });
      await wait(() => document.querySelector('#signal').textContent === 'No face detected', 3000);
      await page.waitForSelector('[data-target-id="tilted-3"]');
      await page.waitForSelector('[data-target-id="tilted-5"]');
      await page.evaluate(() => { window.blank = false; });
      await page.getByRole('button', { name: 'GL 274' }).click({ timeout: 29000 });
      await page.getByRole('button', { name: 'BE 560' }).click({ timeout: 9000 });
    }
    await page.waitForSelector('#journey[data-scene=receipt]', { timeout: 22000 });
    await page.locator('[data-panel="quality"]').click();
    assert.match(await page.textContent('#qualityGrid'), /Jitter/);
    await page.locator('[data-panel="budgets"]').click();
    await page.waitForSelector('#timePlot svg');
    const file = page.waitForEvent('download');
    await click('saveFit');
    const receipt = JSON.parse(await readFile(await (await file).path(), 'utf8'));
    assert.equal(receipt.interrupted, false);
    assert.equal(receipt.format, 'bullseye-lab/2');
    assert.equal(receipt.session.cpuThreads, await page.evaluate(() => Math.min(4, navigator.hardwareConcurrency)));
    assert.equal(receipt.pipeline.cpuThreads, receipt.session.cpuThreads);
    assert.equal(pilot(2, 15000, [receipt]).noExport, 1);
    assert.ok(receipt.readyMs >= receipt.calibrationMs);
    assert.equal(receipt.quality.usable + Object.values(receipt.quality.missing).reduce((a, b) => a + b, 0), receipt.quality.processed);
    assert.equal(receipt.benchmark.rows.at(-1).targets, 5);
    assert.equal(receipt.benchmark.rows.at(-1).status, 'fitted');
    assert.equal(receipt.benchmark.rows.find(row => row.cutoffMs === 120000).status, 'not-reached');
    if (extended) {
      const { blocks, task, recheck } = receipt.field;
      assert.deepEqual(blocks.map(b => b.stage), ['neutral', 'tilted', 'shifted', 'return']);
      assert.ok(blocks.every(b => b.exam.outcomes.length === 6));
      assert.ok(blocks[1].quality.missing['no-face'] > 0);
      assert.equal(blocks[1].exam.outcomes[0].status, 'missing');
      assert.ok(recheck.pairs > 0 && recheck.pairs <= 6);
      assert.deepEqual(task.map(t => t.status), ['correct', 'incorrect']);
      assert.equal(receipt.field.protocol, 'field-v1');
      assert.equal(receipt.checkMs, receipt.field.elapsedMs);
      assert.ok(receipt.checkMs >= 52000);
    } else assert.equal(receipt.field, null);
    assert.equal(receipt.scheduled, 6);
    assert.ok(receipt.measured > 0);
    assert.ok(Number.isFinite(receipt.centerErrorCssPx));
    assert.equal(receipt.game.id, game === 'stars' ? 'glint-star-chart' : 'dots');
    assert.deepEqual(receipt.checkpoints.map(step => step.targets), [0, 1, 3, 5]);
    for (const step of receipt.checkpoints) {
      assert.equal(step.targetsChecked.length, 6);
      assert.deepEqual(step.targetsChecked.map(t => t.frames), receipt.checkpoints[0].targetsChecked.map(t => t.frames));
    }
    if (game === 'dots') assert.equal(network.has('model/astral'), false);
    await click('return');
    await wait(() => document.querySelector('#signal').textContent === 'Personal fit');
    assert.equal(await page.evaluate(() => tracks.length), leaseCount);
  }
  await click('raw'); await live();
  await click('calibrate'); await click('dots');
  await page.waitForSelector('#work [data-target]');
  await click('endCamera'); await ended();
  await wait(() => document.querySelector('#inspect').textContent.includes('incomplete'));
  const failedFile = page.waitForEvent('download'); await click('inspect');
  const incomplete = JSON.parse(await readFile(await (await failedFile).path(), 'utf8'));
  assert.equal(incomplete.status, 'incomplete');
  assert.equal(pilot(1, 15000, [incomplete]).incomplete, 1);
  // Stop during the third dot: keep the two completed windows, the partial
  // target and all three never shown. This exercises the actual Lab export.
  await click('start'); await live(); await click('calibrate'); await page.check('#fieldTest'); await click('dots');
  await page.waitForSelector('[data-target-id="exam-3"]', { timeout: 28000 });
  await click('endCamera'); await ended();
  await wait(() => !document.querySelector('#journey').open && !document.querySelector('#inspect').hidden);
  await click('inspect');
  assert.match(await page.textContent('#reportTitle'), /Interrupted/);
  const exportFile = page.waitForEvent('download'); await click('saveFit');
  const partial = JSON.parse(await readFile(await (await exportFile).path(), 'utf8'));
  assert.equal(partial.interrupted, true);
  assert.equal(partial.checkMs, partial.field.elapsedMs);
  assert.ok(partial.field.blocks[0].exam.elapsedMs > 2600);
  assert.equal(partial.field.blocks.flatMap(b => b.exam.outcomes).length, 24);
  assert.match(await page.textContent('#inspect'), /\/24 measured/);
  assert.ok(partial.field.blocks.slice(1).every(b => b.exam.outcomes.every(o => o.status === 'not-presented')));
  assert.equal(partial.field.recheck, null);
  for (const row of partial.checkpoints) {
    const status = row.targetsChecked.map(t => t.status);
    assert.ok(status.slice(0, 2).every(s => s === 'measured' || s === 'missing'));
    assert.deepEqual(status.slice(2), ['missing', 'not-presented', 'not-presented', 'not-presented']);
  }
  await click('return');
  console.log(`${games.join(' and ')}, paired comparison, full and interrupted receipts, retry, reset and cancellation passed.`);
  await click('start'); await live();
  await wait(() => document.querySelector('#signalStrip .usable'));
  await click('probe'); await click('cancel'); await ended();
  assert.match(await page.textContent('#resultHeading'), /interrupted/);
  // The layout viewport stays the same during a pinch. The diagnostic must
  // interrupt rather than silently score against that stale geometry.
  const cdp = await context.newCDPSession(page);
  await click('start'); await live(); await click('probe');
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1.25 });
  await ended();
  await wait(() => document.querySelector('#notice').textContent.includes('zoomed or panned'));
  assert.match(await page.textContent('#resultHeading'), /interrupted/);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await wait(() => visualViewport.scale === 1);
  await cdp.detach();
  await click('start'); await live();
  await page.evaluate(() => tracks.at(-1).dispatchEvent(new Event('ended')));
  await ended();
  await wait(() => document.querySelector('#notice').textContent.includes('disconnected'));
  await click('start'); await live();
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await ended();
  // Probe the requested provider, never call an automatic WASM fallback a GPU run.
  const gpu = await page.evaluate(async () => {
    const { openPreview } = await import('./sdk/index.js');
    const adapter = await navigator.gpu?.requestAdapter();
    const supportsF16 = adapter?.features.has('shader-f16') ?? false;
    const previous = tracks.length;
    let preview;
    try {
      preview = await openPreview({ assets: './model/', accelerator: 'webgpu' });
      const delays = [];
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('No WebGPU points')), 12000);
        preview.onFrame(frame => {
          if (frame.state === 'provisional') delays.push(frame.availableAtMs - frame.capturedAtMs);
          if (delays.length === 10) { clearTimeout(timeout); resolve(); }
        });
        preview.closed.then(({ error }) => { clearTimeout(timeout); reject(error); });
      });
      return { ...preview.stats(), meanDelayMs: delays.reduce((sum, d) => sum + d, 0) / delays.length };
    } catch (error) {
      if (supportsF16 || tracks.length !== previous || !/webgpu|adapter|gpu device|provider/i.test(error.message)) throw error;
      return { unavailable: error.message };
    } finally { await preview?.dispose(); clearInterval(window.pump); }
  });
  console.log('WebGPU:', gpu);
  await ended();
  // Cover and inner display, still using only Chromium's fake media device.
  const mobile = await browser.newContext({
    permissions: ['camera'], isMobile: true, hasTouch: true,
    viewport: { width: 390, height: 815 }, screen: { width: 390, height: 855 },
  });
  const phone = await mobile.newPage();
  phone.on('pageerror', error => errors.push(error.message));
  await phone.goto(server.url);
  await phone.click('input[name=processing][value=live]+span');
  assert.equal(await phone.inputValue('#diagonal'), '6.5');
  await phone.evaluate(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async request => {
      window.requestedCamera = request;
      const stream = await original(request);
      window.phoneTrack = stream.getVideoTracks()[0];
      return stream;
    };
  });
  await phone.click('#start');
  await phone.waitForFunction(() => !document.querySelector('#check').hidden);
  assert.deepEqual(await phone.evaluate(() => requestedCamera.video.facingMode), { ideal: 'user' });
  await phone.setViewportSize({ width: 931, height: 695 });
  await phone.waitForFunction(() => phoneTrack.readyState === 'ended');
  assert.equal(await phone.inputValue('#diagonal'), '8');
  assert.match(await phone.textContent('#notice'), /Screen changed/);
  await mobile.close();
  console.log('Emulated phone: front-camera preference, cover size, fold interruption and inner size passed.');
  assert.deepEqual(errors, []);
  assert.ok([...network].every(path => !path || files.has(path)));
  console.log(`Reopen, interruption, pinch zoom, disconnect and pagehide cleanup passed. Only local GET requests (${network.size} paths).`);
}
try { await check(); } finally {
  await browser?.close(); server.close();
}
