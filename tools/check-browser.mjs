// Mandatory, asset-free browser gate. The fixture is restricted to this test
// server. It exercises the protocol, not inference speed or gaze accuracy.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { browserFiles, serve } from './lab-files.mjs';
import { files as pack } from '../dist/inference/assets.js';

const modules = await browserFiles(true);
modules.set('index.html', Buffer.from('<!doctype html><html><head><link rel="icon" href="data:,"><script src="./jspsych.js"></script></head><body></body></html>'));
modules.set('jspsych.js', await readFile('node_modules/jspsych/dist/index.browser.js'));
for (const file of Object.keys(pack)) modules.set(`model/${file}`, Buffer.from('intentionally invalid input'));
const server = await serve(modules);
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.BULLSEYE_CHROME || undefined,
    args: ['--use-fake-device-for-media-stream', ...(process.env.BULLSEYE_ANGLE_GL ? ['--use-gl=angle', '--use-angle=gl'] : [])] });
  const page = await browser.newPage({ permissions: [] });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    if (request.url().startsWith(server.url) && request.method() === 'GET' && !request.postData()) return route.continue();
    errors.push('Unexpected external request'); return route.abort();
  });
  await page.goto(server.url);
  // Test the actual module graph and fail-closed integrity rule first.
  const intact = await page.evaluate(async () => {
    let requests = 0;
    navigator.mediaDevices.getUserMedia = async () => { requests++; throw Error('Unexpected camera acquisition'); };
    const api = await import('./sdk/index.js');
    await Promise.all(['filters/index', 'integrations/jspsych', 'integrations/saccade'].map(p => import(`./sdk/${p}.js`)));
    const { openBenchmark } = await import('./sdk/benchmark/index.js');
    try {
      await openBenchmark({ assets: './model/', source: 'simulator', replay: 'session-memory' });
      return false;
    } catch (error) {
      // GPU-less CI fails closed before downloading anything. A broken worker
      // import, a silent fallback, or an unexpected failure must not pass.
      const unavailable = error.message.includes('Worker canvas requires') &&
        (typeof OffscreenCanvas === 'undefined' || !new OffscreenCanvas(1, 1).getContext('webgl2'));
      if (!unavailable && !error.message.includes('Integrity check failed')) throw error;
    }
    try { await api.openTracker({ assets: './model/', cpuThreads: 1 }); }
    catch (error) { return requests === 0 && error.message.includes('Integrity check failed'); }
    return false;
  });
  assert.ok(intact, 'The real SDK must reject corrupt inputs before permission');

  // Replace only the inference boundary, in memory. No fixture pathway in the package.
  modules.set('sdk/tracker/worker.js', await readFile(new URL('./fixtures/protocol-worker.mjs', import.meta.url)));
  const check = await page.evaluate(async () => {
    const { openBenchmark } = await import('./sdk/benchmark/index.js');
    const bench = await openBenchmark({ source: 'simulator', replay: 'session-memory' });
    try {
      async function observe(frameId, purpose) {
        const image = await createImageBitmap(new ImageData(16, 16));
        try {
          const frame = await bench.observe({ frameId, capturedAtMs: frameId * 50, purpose, image });
          if (image.width !== 16) throw new Error('Snapshot ownership changed');
          return frame;
        } finally { image.close(); }
      }
      const frames = [await observe(1, 'calibration'), await observe(2, 'calibration')];
      const target = bench.target({ id: 'demo', point: { xNorm: .5, yNorm: .5 }, frames });
      const fit = await bench.fit([target]);
      const [answer] = await bench.predict([await observe(3, 'held-out')], fit);
      return [answer.source, answer.frameId, answer.x, answer.y, fit.frameIds];
    } finally { await bench.dispose(); }
  });
  assert.deepEqual(check, ['simulator', 3, 150, -10, [1, 2]]);
  for (const mode of ['live', 'deferred']) {
    const result = await page.evaluate(async mode => {
      const { createJsPsych } = await import('./sdk/integrations/jspsych.js');
      const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 120;
      const ctx = canvas.getContext('2d');
      const timer = setInterval(() => { ctx.fillStyle = 'gray'; ctx.fillRect(0, 0, 160, 120); }, 40);
      const stream = canvas.captureStream(25);
      const kit = createJsPsych({ camera: { processing: mode, cpuThreads: 1, camera: { ownership: 'host', stream } },
        accept: evidence => evidence.outcomes.length === 6, columns: 'saccade', calibration: { preset: 'quick' } });
      try {
        const js = window.initJsPsych({ extensions: [{ type: kit.extension }] });
        class Task {
          static info = { name: 'synthetic-test', version: '1', parameters: {}, data: {} };
          async trial(display, _trial, loaded) {
            display.innerHTML = '<button id="mark">Test</button>'; loaded();
            await new Promise(done => setTimeout(done, 1100)); return { fixture: true };
          }
        }
        await js.run([{ type: kit.setup }, { type: Task, extensions: [{ type: kit.extension, params: { targets: ['#mark'] } }] }]);
        const row = js.data.get().values().at(-1);
        await kit.dispose();
        return { mode: row.saccade_mode, status: row.bullseye?.status, samples: row.saccade_data?.length,
          width: row.saccade_targets?.['#mark']?.width, captured: row.bullseye?.capture, dropped: row.saccade_timing?.dropped_frames,
          borrowed: stream.getVideoTracks()[0].readyState };
      } finally { await kit.dispose(); clearInterval(timer); stream.getTracks().forEach(track => track.stop()); }
    }, mode);
    assert.equal(result.status, 'complete'); assert.equal(result.mode, mode); assert.equal(result.borrowed, 'live');
    assert.ok(result.samples >= 2 && result.width > 0);
    if (mode === 'deferred') assert.ok(result.captured.sampledOut > 0);
    assert.equal(result.dropped, result.captured.busy + result.captured.presentationGaps);
  }

  // Try again: each scenario runs setup plus one measurement trial. The test
  // presses Try again with the keyboard, or Stop, when the tips screen appears.
  async function retry(name, attempts, acceptAfter, action) {
    await page.evaluate(async ({ attempts, acceptAfter }) => {
      const { createJsPsych } = await import('./sdk/integrations/jspsych.js');
      const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 120;
      const ctx = canvas.getContext('2d');
      const timer = setInterval(() => { ctx.fillStyle = 'gray'; ctx.fillRect(0, 0, 160, 120); }, 40);
      const stream = canvas.captureStream(25);
      let checks = 0;
      const kit = createJsPsych({ attempts, camera: { cpuThreads: 1, camera: { ownership: 'host', stream } },
        accept: () => ++checks >= acceptAfter, calibration: { preset: 'quick' } });
      class Task {
        static info = { name: 'synthetic-test', version: '1', parameters: {}, data: {} };
        async trial(display, _trial, loaded) {
          display.innerHTML = '<p id="mark">Test</p>'; loaded();
          await new Promise(done => setTimeout(done, 600)); return { fixture: true };
        }
      }
      window.retryRun = (async () => {
        const js = window.initJsPsych({ extensions: [{ type: kit.extension }] });
        try {
          await js.run([{ type: kit.setup }, { type: Task, extensions: [{ type: kit.extension, params: { targets: ['#mark'] } }] }]);
          let reused = false;
          try { await new kit.setup(js).trial(document.createElement('div')); } catch (error) { reused = error.message === 'Setup is single-use'; }
          const rows = js.data.get().values();
          return { rows: rows.length, setup: rows[0].bullseye_setup, attempts: rows[0].bullseye_attempts,
            outcomes: rows[0].bullseye_attempt_outcomes, status: rows[1]?.bullseye?.status, reused,
            borrowed: stream.getVideoTracks()[0].readyState };
        } finally { await kit.dispose(); clearInterval(timer); stream.getTracks().forEach(track => track.stop()); }
      })();
    }, { attempts, acceptAfter });
    for (const step of action) {
      if (step === 'stop-mid-round') {
        // Calibration and check screens both show their own Cancel button.
        await page.getByRole('button', { name: 'Cancel', exact: true }).waitFor({ timeout: 60000 });
        await page.click('.bullseye-stop');
        continue;
      }
      await page.locator('.bullseye-retry-button:focus').waitFor({ timeout: 60000 });
      if (step === 'stop') await page.click('.bullseye-stop');
      else await page.keyboard.press('Enter');
    }
    const outcome = await page.evaluate(() => window.retryRun);
    console.log(`Try again (${name}):`, JSON.stringify(outcome));
    return outcome;
  }
  const accepted = await retry('fail, retry, accept', 3, 2, ['enter']);
  assert.deepEqual(accepted, { rows: 2, setup: 'accepted', attempts: 2, outcomes: ['validation-rejected', 'accepted'],
    status: 'complete', reused: true, borrowed: 'live' });
  const exhausted = await retry('fail twice, abort', 2, Infinity, ['enter']);
  assert.deepEqual(exhausted, { rows: 1, setup: 'failed', attempts: 2, outcomes: ['validation-rejected', 'validation-rejected'],
    status: undefined, reused: true, borrowed: 'live' });
  const stopped = await retry('stop on the tips screen', 3, Infinity, ['stop']);
  assert.deepEqual(stopped, { rows: 1, setup: 'cancelled', attempts: 1, outcomes: ['validation-rejected'],
    status: undefined, reused: true, borrowed: 'live' });
  // A round cut short by Stop is not a failed round.
  const midRound = await retry('stop during the second round', 3, Infinity, ['enter', 'stop-mid-round']);
  assert.deepEqual(midRound, { rows: 1, setup: 'cancelled', attempts: 1, outcomes: ['validation-rejected'],
    status: undefined, reused: true, borrowed: 'live' });
  assert.deepEqual(errors, []);
  console.log(`Chromium ${browser.version()}: real integrity refusal, synthetic matched-frame, live and deferred jsPsych trials and setup Try again passed. Not model validation.`);
} finally { await browser?.close(); server.close(); }
