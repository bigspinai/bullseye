// Real, pinned Wave 6 in separate browser contexts. No camera permissions,
// private recordings, external requests, simulated predictions or model swaps.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { sha256 } from '../dist/inference/assets.js';
import { labFiles, serve } from './lab-files.mjs';

const files = await labFiles();
const photo = await readFile(process.env.BULLSEYE_ASTRONAUT);
assert.equal(await sha256(photo), '88431cd9653ccd539741b555fb0a46b61558b301d4110412b5bc28b5e3ea6cb5');
files.set('fixture', photo);
const server = await serve(files);
const errors = [];
let browser;
async function scenario(name, fn) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, permissions: [] });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    if (!request.url().startsWith(server.url) || request.method() !== 'GET' || request.postData() !== null) {
      errors.push('Unexpected network request'); await route.abort(); return;
    }
    // A module worker gets its own script response's policy. Restricting
    // only the HTML would not exercise the policy on nested ONNX workers.
    if (['restricted', 'serial'].includes(name) && (request.url() === server.url || request.url().endsWith('/tracker/worker.js'))) {
      const response = await route.fetch();
      const headers = response.headers();
      headers['content-security-policy'] = headers['content-security-policy'].replace(/worker-src [^;]+/,
        name === 'restricted' ? "worker-src 'none'" : "worker-src 'self'");
      await route.fulfill({ response, headers }); return;
    }
    await route.continue();
  });
  try {
    await page.goto(server.url);
    await page.evaluate(async scenario => {
      const photo = await createImageBitmap(await (await fetch('./fixture')).blob());
      const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 400;
      const ctx = canvas.getContext('2d');
      window.blank = false;
      window.pump = setInterval(() => {
        ctx.fillRect(0, 0, 640, 400);
        if (!window.blank) ctx.drawImage(photo, 108, 0, 424, 424);
      }, 40);
      window.stream = canvas.captureStream(25);
      window.camera = { ownership: 'host', stream };
      window.requests = 0;
      navigator.mediaDevices.getUserMedia = async options => {
        if (options.audio !== false) throw new Error('Microphone requested');
        window.requests++; return stream;
      };
      const disable = (obj, key) => Object.defineProperty(obj, key, { configurable: true, value: undefined });
      if (scenario === 'restricted' || scenario === 'polling') {
        disable(HTMLVideoElement.prototype, 'requestVideoFrameCallback');
        disable(window, 'createImageBitmap');
      }
      if (scenario === 'restricted') disable(window, 'OffscreenCanvas');
      if (scenario === 'stalled') {
        const native = HTMLVideoElement.prototype.requestVideoFrameCallback;
        window.stalled = true;
        HTMLVideoElement.prototype.requestVideoFrameCallback = function(cb) {
          const fire = (t, meta) => window.stalled ? native.call(this, fire) : cb(t, meta);
          return native.call(this, fire);
        };
      }
      window.sdk = await import('./sdk/index.js');
      window.until = async predicate => {
        const start = performance.now();
        while (!predicate()) {
          if (performance.now() - start > 13000) throw new Error('Timed out waiting for a real prediction');
          await new Promise(r => setTimeout(r, 40));
        }
      };
    }, name);
    await fn(page);
    console.log(`Passed: ${name}`);
  } finally { await page.close(); }
}

try {
  browser = await chromium.launch({ executablePath: process.env.BULLSEYE_CHROME || undefined,
    args: ['--use-fake-device-for-media-stream', ...(process.env.BULLSEYE_ANGLE_GL ? ['--use-gl=angle', '--use-angle=gl'] : [])] });
  console.log(`Chromium ${browser.version()} · local public still, synthetic stream only`);
  await scenario('same-frame live and deferred predictions', async page => {
    const proof = await page.evaluate(async () => {
      const { screenView } = await import('./sdk/geometry/viewport.js');
      const view = screenView();
      const image = await createImageBitmap(await (await fetch('./fixture')).blob());
      const source = document.createElement('canvas'); source.width = 640; source.height = 400;
      const ctx = source.getContext('2d');
      async function collect(split) {
        const worker = new Worker('./sdk/tracker/worker.js', { type: 'module' });
        const results = new Map();
        const pending = new Map();
        let resolve, reject;
        const done = new Promise((ok, fail) => { resolve = ok; reject = fail; });
        const timer = setTimeout(() => reject(Error('Timed out comparing predictions')), 45000);
        const total = 10;
        let sent = 0;
        async function next() {
          if (sent === total) return;
          const index = sent++, time = 1000 + index * 100;
          ctx.fillStyle = 'black'; ctx.fillRect(0, 0, 640, 400);
          if (index !== 5) ctx.drawImage(image, 108 + index % 3, 0, 424, 424);
          const bitmap = await createImageBitmap(source);
          pending.set(time, true);
          worker.postMessage({ kind: 'frame', time, view, scope: null, image: bitmap, ...(split && { batch: 1 }) }, [bitmap]);
        }
        worker.onerror = e => reject(Error(e.message));
        worker.onmessage = ({ data }) => {
          if (data.kind === 'ready') { next().catch(reject); return; }
          if (data.kind === 'error') { reject(Error(data.message)); return; }
          if (data.kind === 'prepared') {
            if (data.reason) results.set(data.time, [data.reason]);
            next().catch(reject);
          } else if (data.kind === 'estimate') {
            if (!pending.has(data.time) || results.has(data.time)) { reject(Error('Misaligned capture')); return; }
            const p = data.estimate;
            results.set(data.time, p.state === 'missing' ? [p.reason] : [p.x, p.y]);
            if (!split) next().catch(reject);
          }
          if (results.size === total) resolve([...results].sort(([a], [b]) => a - b));
        };
        worker.postMessage({ kind: 'load', base: new URL('model/', location.href).href, accelerator: 'wasm', cpuThreads: 1,
          maxPending: 16, split });
        try { return await done; } finally { clearTimeout(timer); worker.terminate(); }
      }
      try { return [await collect(false), await collect(true)]; } finally { image.close(); }
    });
    assert.deepEqual(proof[1], proof[0]);
    assert.ok(proof[0].filter(([, values]) => values.length === 2 && values.every(Number.isFinite)).length >= 6);
    assert.deepEqual(proof[0][5], [1500, ['no-face']]);
  });
  await scenario('polling', async page => {
    const info = await page.evaluate(async () => {
      const tracker = await sdk.openTracker({ assets: './model/', camera, processing: 'auto',
        devicePolicy: { minLiveHz: 1, maxLiveDelayMs: 500 } });
      try {
        const points = [];
        tracker.onFrame(frame => { if (frame.state === 'provisional') points.push(frame); });
        await until(() => points.length >= 3);
        return { stats: tracker.stats(), device: tracker.device, unique: new Set(points.map(p => p.capturedAtMs)).size,
          clocks: points.every(p => p.timing === 'callback') };
      } finally { await tracker.dispose(); }
    });
    assert.equal(info.device.mode, 'live'); assert.ok(info.device.networkFrames >= 6);
    assert.equal(info.stats.capture, 'canvas'); assert.ok(info.clocks && info.unique >= 3 && info.stats.callbackFrames >= 3);
  });
  await scenario('stalled', async page => {
    const ok = await page.evaluate(async () => {
      const t = await sdk.openPreview({ assets: './model/', camera });
      try {
        const frames = [];
        t.onFrame(f => frames.push(f));
        await until(() => frames.some(f => f.timing === 'callback' && f.state === 'provisional'));
        window.stalled = false;
        await until(() => frames.some(f => f.timing !== 'callback' && f.state === 'provisional'));
        return frames.every((v, i) => !i || v.capturedAtMs > frames[i - 1].capturedAtMs && v.frameId > frames[i - 1].frameId);
      } finally { await t.dispose(); }
    });
    assert.equal(ok, true);
  });
  await scenario('serial', async page => {
    const stats = await page.evaluate(async () => {
      let refused = false;
      try { await (await sdk.openPreview({ assets: './model/', camera, cpuThreads: 2 })).dispose(); }
      catch (error) { if (!/CPU threads/.test(error.message)) throw error; refused = true; }
      if (!refused) throw new Error('Explicit CPU thread count not enforced');
      const t = await sdk.openTracker({ assets: './model/', camera });
      try { await until(() => t.stats().points > 0); return t.stats(); }
      finally { await t.dispose(); }
    });
    assert.equal(stats.execution, 'worker'); assert.equal(stats.cpuThreads, 1);
    assert.equal(stats.fallback, 'thread-policy');
  });
  await scenario('restricted', async page => {
    const result = await page.evaluate(async () => {
      const options = { assets: './model/', camera };
      let refused = false;
      try { await sdk.openPreview({ ...options, execution: 'worker' }); }
      catch (e) { refused = /worker/.test(e.message); }
      if (!refused) throw new Error('Required worker silently substituted');
      const preview = await sdk.openPreview(options);
      try {
        await until(() => preview.stats().points > 0);
        if (preview.stats().execution !== 'main' || preview.stats().cpuThreads !== 1) throw new Error('Not the page fallback');
      } finally { await preview.dispose(); }
      const t = await sdk.openTracker({ ...options, processing: 'auto', devicePolicy: { maxLiveDelayMs: 1 } });
      let frames = 0, signals = 0;
      try {
        t.onFrame(() => frames++); t.onGaze(() => frames++);
        t.onSignal(f => { if ('x' in f || 'y' in f || 'strip' in f) throw Error('Signal leaked data'); signals++; });
        const c = await t.calibrate({ preset: 'quick' });
        if (!c.fit) throw Error('Deferred calibration failed');
        let blocked = false;
        try { t.record(c.fit); } catch { blocked = true; }
        if (!blocked) throw Error('Recording started without an exam');
        const report = await t.validate(c.fit);
        if (report.interrupted || !report.outcomes.every(o => o.status === 'measured')) throw Error('Incomplete check');
        blocked = false;
        try { await t.start(c.fit); } catch { blocked = true; }
        if (!blocked) throw Error('Deferred fit started live');
        const abandoned = t.record(c.fit);
        await until(() => t.stats().pending >= 2);
        abandoned.abort();
        const partial = await abandoned.finish();
        if (partial.status !== 'interrupted' || !partial.lost.length || t.stats().pending) throw Error('Cancellation did not purge');
        const recording = t.record(c.fit);
        await until(() => t.stats().pending >= 6);
        const promise = recording.finish();
        if (promise !== recording.finish()) throw Error('Multiple finish barriers');
        const trial = await promise;
        return { trial, frames, signals, mode: t.mode, decision: t.device.reason, execution: t.stats().execution,
          pending: t.stats().pending, statuses: report.outcomes.map(o => o.status) };
      } finally { await t.dispose(); }
    });
    assert.equal(result.execution, 'main'); assert.equal(result.mode, 'deferred'); assert.equal(result.decision, 'latency');
    assert.equal(result.frames, 0); assert.ok(result.signals > 0); assert.equal(result.pending, 0);
    const { trial } = result;
    assert.equal(trial.status, 'complete'); assert.equal(trial.processing, 'deferred');
    assert.equal(trial.clock, 'callback'); assert.ok(trial.samples.length >= 6 && trial.delaysMs.some(t => t > 500));
    assert.ok(trial.samples.every(({ t }, i) => t >= 0 && t < trial.durationMs && (!i || trial.samples[i - 1].t < t)));
    assert.doesNotMatch(JSON.stringify(trial), /strip|embedding|headPose|landmark|blob:|https?:/i);
    assert.equal(await page.evaluate(() => stream.getVideoTracks()[0].readyState), 'live');
    assert.equal(await page.locator('video').count(), 0);
  });
  // Reproduce a CPU slower than the live cutoff without changing any pixels,
  // weights, predictions or session clocks. Delay only the test transport.
  const path = 'sdk/inference/network-worker.js';
  const original = files.get(path);
  files.set(path, Buffer.concat([Buffer.from(`
    const post = self.postMessage.bind(self);
    self.postMessage = message => message.kind === 'prediction'
      ? setTimeout(() => post(message), 550) : post(message);
  `), original]));
  try {
    await scenario('550 ms injected network delay', async page => {
      const result = await page.evaluate(async () => {
        const t = await sdk.openTracker({ assets: './model/', camera, processing: 'auto' });
        let live = 0;
        t.onFrame(() => live++); t.onGaze(() => live++);
        try {
          if (t.mode !== 'deferred' || t.device.usableHz !== 0 || t.device.late !== t.device.networkFrames) {
            throw Error('The device check accepted stale frames');
          }
          const c = await t.calibrate({ preset: 'quick' });
          if (!c.fit) throw Error('No fit on slow worker');
          const check = await t.validate(c.fit);
          if (check.interrupted || check.outcomes.some(o => o.status !== 'measured')) throw Error('Lost a scheduled target');
          const trial = t.record(c.fit);
          await new Promise(r => setTimeout(r, 2200));
          const before = t.stats();
          const data = await trial.finish();
          return { live, checked: check.outcomes.length, samples: data.samples.length, state: data.status,
            pendingAtFinish: before.pending, pendingAfter: t.stats().pending, minDelay: Math.min(...data.delaysMs),
            durationMs: data.durationMs, catchUpMs: data.catchUpMs, mode: t.mode, late: t.device.late };
        } finally { await t.dispose(); }
      });
      assert.equal(result.live, 0); assert.equal(result.state, 'complete'); assert.equal(result.pendingAfter, 0);
      assert.ok(result.minDelay >= 550 && result.pendingAtFinish > 0 && result.catchUpMs > 0 && result.samples >= 6);
      console.log('Real predictions, deliberately delayed replies:', result);
    });
  } finally { files.set(path, original); }
  await scenario('lab', async page => {
    assert.equal(await page.locator('[name=processing]:checked').inputValue(), 'auto');
    await page.click('#start');
    await page.waitForSelector('#decision', { timeout: 28000 });
    assert.match(await page.textContent('#decision'), /usable\/s/);
    await page.click('#stop');
    // Recreate a moving public test source after the SDK stopped its own track.
    await page.evaluate(async () => {
      clearInterval(pump);
      if (stream.getVideoTracks()[0].readyState !== 'ended') throw Error('First track still running');
      const image = await createImageBitmap(await (await fetch('./fixture')).blob());
      const c = document.createElement('canvas'); c.width = 640; c.height = 400;
      const context = c.getContext('2d');
      window.pump = setInterval(() => context.drawImage(image, 108, 0, 424, 424), 40);
      window.stream = c.captureStream(25);
    });
    await page.click('[name=processing][value=deferred]+span'); await page.click('#start');
    await page.waitForFunction(() => document.querySelector('#signal').textContent === 'Eyes visible');
    assert.equal(await page.isVisible('#overlayOption'), false);
    await page.click('#calibrate'); await page.click('input[value=quick]+span'); await page.click('#dots');
    await page.waitForSelector('#journey[data-scene=receipt]', { timeout: 60000 });
    assert.match(await page.textContent('#coverage'), /6\/6/);
    await page.click('#return'); await page.click('#trial');
    await page.waitForSelector('#history', { timeout: 18000 });
    assert.match(await page.textContent('#trialNote'), /measurements/);
    assert.equal(await page.isVisible('#cursor'), false);
    await page.click('#stop');
    assert.equal(await page.evaluate(() => stream.getVideoTracks()[0].readyState), 'ended');
  });
  assert.deepEqual(errors, []);
} finally { await browser?.close(); server.close(); }
