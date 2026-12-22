// Browser compatibility checks, not model evaluation. No physical camera,
// external asset hosts, uploads, real study data or participant input.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import ts from 'typescript';
import { sha256 } from '../dist/inference/assets.js';
import { browserFiles, labFiles, serve } from './lab-files.mjs';
import { checkMatched } from './check-matched.mjs';

const files = await labFiles();
const photo = await readFile(process.env.BULLSEYE_ASTRONAUT);
assert.equal(await sha256(photo), '88431cd9653ccd539741b555fb0a46b61558b301d4110412b5bc28b5e3ea6cb5');
files.set('fixture', photo);
files.set('index.html', Buffer.from('<!doctype html><html><head><title>Local integration</title><link rel="icon" href="data:,"></head><body><script src="./jspsych.js"></script></body></html>'));
files.set('jspsych.js', await readFile('node_modules/jspsych/dist/index.browser.js'));
files.set('core.js', await readFile('node_modules/@saccadejs/core/dist/index.js'));
const example = await readFile(new URL('../docs/recipes/benchmark.ts', import.meta.url), 'utf8');
files.set('benchmark.js', Buffer.from(ts.transpileModule(example, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText));
const embedding = await readFile('node_modules/@saccadejs/core/models/eye_embedding.onnx');
assert.equal(await sha256(embedding), '5a1a111e37f97bd50fcffccbf6498bf377700d27cd4e3ea5bc5d237541a3c73a');
files.set('eye_embedding.onnx', embedding);
files.set('ort.js', files.get('model/ort'));
files.set('mp.js', files.get('model/vision'));
files.set('vision_wasm_internal.js', files.get('model/loader'));
files.set('vision_wasm_internal.wasm', files.get('model/visionWasm'));
for (const [name, data] of await browserFiles(true)) files.set(name, data);
// Exercise an ordinary host without isolation in addition to the parallel Lab suite.
const server = await serve(files, { isolated: false });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.BULLSEYE_CHROME || undefined,
    args: ['--use-fake-device-for-media-stream', ...(process.env.BULLSEYE_ANGLE_GL ? ['--use-gl=angle', '--use-angle=gl'] : [])] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', entry => { if (entry.text().startsWith('Trial:')) console.log(entry.text()); });
  await page.route('**/*', route => {
    const req = route.request();
    if (req.method() === 'GET' && (req.url().startsWith(server.url) || req.url().startsWith('blob:'))) return route.continue();
    errors.push('Unexpected network call'); return route.abort();
  });
  await page.goto(server.url);
  await checkMatched(page);
  await page.reload();
  const result = await page.evaluate(async () => {
    const { openTracker } = await import('./sdk/index.js');
    const { createJsPsych, trialExtension } = await import('./sdk/integrations/jspsych.js');
    const { causalFilter, smoothRecording } = await import('./sdk/filters/index.js');
    const { saccadeSource } = await import('./sdk/integrations/saccade.js');
    const still = await createImageBitmap(await (await fetch('./fixture')).blob());
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext('2d');
    const pump = setInterval(() => ctx.drawImage(still, 64, 0, 480, 480), 50);
    const stream = canvas.captureStream(20);
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const camera = { assets: './model/', camera: { ownership: 'host', stream } };
    class Task {
      static info = { name: 'fixture', version: '1', parameters: {}, data: {} };
      async trial(display, _params, onLoad) {
        display.innerHTML = '<button id="target">Test target</button>';
        onLoad(); await sleep(1600); return { task: 'unchanged' };
      }
    }
    const run = async (extension, setup) => {
      const js = window.initJsPsych({ extensions: [{ type: extension }] });
      const task = { type: Task, extensions: [{ type: extension, params: { targets: ['#target'] } }] };
      await js.run(setup ? [{ type: setup }, task] : [task]);
      const row = js.data.get().values().at(-1);
      console.log('Trial:', JSON.stringify({ columns: Object.keys(row), setup: row.bullseye_setup, status: row.bullseye?.status, count: row.saccade_data?.length }));
      return { engine: row.bullseye?.engine, task: row.task, status: row.bullseye?.status,
        mode: row.saccade_mode, metaMode: row.bullseye?.processing, delays: row.bullseye?.delaysMs?.length,
        target: row.saccade_targets?.['#target']?.width, count: row.saccade_data?.length,
        times: row.saccade_data?.every(p => p.t >= 0 && p.t <= row.bullseye.durationMs + .5) };
    };
    const kit = createJsPsych({ camera, calibration: { preset: 'quick' }, columns: 'saccade',
      accept: check => check.outcomes.every(o => o.status === 'measured') });
    let bullsEye, baseline, filters, restored, delayed;
    try {
      bullsEye = await run(kit.extension, kit.setup);
      await kit.dispose();
      // Provoke a deferred choice with an explicit 1 ms live deadline. The
      // underlying model, media and measurement plugin are unchanged.
      const adaptive = createJsPsych({ camera: { ...camera, processing: 'auto', devicePolicy: { maxLiveDelayMs: 1 } },
        calibration: { preset: 'quick' }, columns: 'saccade',
        accept: check => check.run.pipeline.device?.mode === 'deferred' && check.outcomes.every(o => o.status === 'measured') });
      try { delayed = await run(adaptive.extension, adaptive.setup); }
      finally { await adaptive.dispose(); }
      const core = await import('./core.js');
      // Both trackers use their published or pinned model with a synthetic
      // source. No claim of accuracy follows from an output-format check.
      const ort = await import('./ort.js');
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmBinary = await (await fetch('./model/ortWasm')).arrayBuffer();
      core.presetModules(ort, await import('./mp.js'));
      const old = new core.SaccadeTracker({ stream, executionProviders: ['wasm'],
        assets: { modelUrl: new URL('eye_embedding.onnx', location.href).href,
          mediapipeWasmUrl: location.href.replace(/\/$/, ''), faceLandmarkerUrl: new URL('model/landmarker', location.href).href } });
      try {
        await old.init(); old.start();
        if (!old.getModelIdentity()?.sha256) throw new Error('No upstream model identity');
        const sample = await old.nextEmbedding();
        if (!sample) throw new Error('No fixture embedding');
        for (const point of core.defaultGrid13()) old.addCalibrationPoint(point, [sample]);
        old.fitCalibration(); old.start();
        const source = saccadeSource(old);
        baseline = await run(trialExtension(() => source, { columns: 'saccade' }));
      } finally { old.dispose(); }
      const tracker = await openTracker({ ...camera, profiles: 'local-opt-in' });
      try {
        if (crossOriginIsolated || tracker.stats().cpuThreads !== 1) throw new Error('Expected serial host');
        const fit = await tracker.calibrate({ preset: 'quick' });
        if (fit.status !== 'calibrated') throw new Error('Fixture calibration failed');
        let blockedExport = false;
        try { tracker.exportProfile(fit.fit); } catch { blockedExport = true; }
        if (!blockedExport) throw new Error('Unvalidated fit was exported');
        const verified = await tracker.validate(fit.fit);
        if (!verified.accepted) throw new Error('Initial profile check incomplete');
        const profile = JSON.parse(JSON.stringify(tracker.exportProfile(fit.fit)));
        tracker.reset();
        for (const wrong of [{ ...profile, geometryId: 'stale' }, { ...profile, manifestSha256: '0'.repeat(64) },
          { ...profile, coefficients: { ...profile.coefficients, params13: [NaN] } }]) {
          let refused = false;
          try { tracker.restoreProfile(wrong, { sameCamera: true }); } catch { refused = true; }
          if (!refused || tracker.fit) throw new Error('Invalid profile activated');
        }
        const revision = tracker.restoreProfile(profile, { sameCamera: true });
        let blocked = false;
        try { await tracker.start(revision); } catch { blocked = true; }
        if (!blocked) throw new Error('Restored fit started without validation');
        // A busy machine can miss a complete 850 ms window. Exercise the
        // refusal path explicitly; a second fresh check must still measure
        // every target. Never pool targets or lower the startup guard.
        for (let attempt = 1; attempt <= 2; attempt++) {
          const report = await tracker.validate(revision);
          const count = report.outcomes.filter(o => o.status === 'measured').length;
          console.log(`Trial: restored check ${attempt}: ${count}/6, interrupted=${report.interrupted}`);
          if (report.interrupted) throw new Error('Interrupted fixture');
          if (count === 6) break;
          let rejected = false;
          try { await tracker.start(revision); } catch { rejected = true; }
          if (!rejected || attempt === 2) throw new Error('Restored fit requires one complete independent check');
        }
        await tracker.start(revision);
        const rows = [];
        const unsubscribe = tracker.onGaze(row => rows.push(row));
        const recording = tracker.record(revision);
        await sleep(1800);
        const receipt = await recording.finish(); unsubscribe();
        const filter = causalFilter(revision);
        const live = rows.map(filter);
        const deferred = smoothRecording(revision, rows);
        filters = rows.length >= 2 && live.every(p => p.filter === 'causal') && deferred.every(p => p.processing === 'deferred' && p.filter === 'hindsight');
        restored = receipt.samples.length > 0 && revision.origin === 'restored-profile' && revision.revision === 2;
      } finally { await tracker.dispose(); }
      return { bullsEye, baseline, delayed, filters, restored, borrowed: stream.getVideoTracks()[0].readyState };
    } finally {
      await kit.dispose(); clearInterval(pump); still.close(); stream.getTracks().forEach(t => t.stop());
    }
  });
  assert.deepEqual(errors, []);
  for (const [key, engine] of [['bullsEye', 'bullseye'], ['baseline', 'saccade'], ['delayed', 'bullseye']]) {
    const row = result[key];
    assert.equal(row.engine, engine); assert.equal(row.task, 'unchanged'); assert.equal(row.status, 'complete');
    assert.ok(row.target > 0 && row.count > 0 && row.times);
    assert.equal(row.mode, key === 'delayed' ? 'deferred' : 'live');
    assert.equal(row.metaMode, row.mode);
    if (key === 'delayed') assert.equal(row.delays, row.count);
  }
  assert.equal(result.borrowed, 'live'); assert.equal(result.filters, true); assert.equal(result.restored, true);
  console.log('jsPsych 8 / Saccade.js 1 / BullsEye live trial, restored profile and filter boundaries passed on controlled media.');
} finally { await browser?.close(); server.close(); }
