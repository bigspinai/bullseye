import assert from 'node:assert/strict';

// The integration server supplies only the approved public still and pinned local runtimes.
// Run the normal tracker worker alongside the public benchmark on the SAME snapshots.
export async function checkMatched(page, referenceWorker = './sdk/tracker/worker.js') {
  const extended = process.env.BULLSEYE_LONG_CURVE === '1';
  const budgets = extended ? [1, 3, 5, 9, 13, 15, 20, 30, 50, 100] : [1, 3, 5, 9, 13, 15];
  const result = await page.evaluate(async ({ reference, budgets }) => {
    const { openBenchmark } = await import('./sdk/benchmark/index.js');
    const { compareSubsets } = await import('./benchmark.js');
    const { targetSequence } = await import('./sdk/index.js');
    const core = await import('./core.js');
    const ort = await import('./ort.js');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = await (await fetch('./model/ortWasm')).arrayBuffer();
    core.presetModules(ort, await import('./mp.js'));
    navigator.mediaDevices.getUserMedia = async () => { throw new Error('Unexpected camera request'); };
    const assets = { modelUrl: new URL('eye_embedding.onnx', location.href).href,
      mediapipeWasmUrl: location.href.replace(/\/$/, ''), faceLandmarkerUrl: new URL('model/landmarker', location.href).href };
    const base = new URL('model/', location.href).href;
    const still = await createImageBitmap(await (await fetch('./fixture')).blob());
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const lens = new core.OrtEmbeddingModel({ assets, executionProviders: ['wasm'] });
    const calibration = new core.SaccadeTracker({ smoothingFrames: 1 });
    const worker = new Worker(reference, { type: 'module' });
    const runId = 'normal-path';
    const ordinary = message => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Reference worker timeout')), 60000);
      worker.onerror = event => { clearTimeout(timeout); reject(new Error(event.message)); };
      worker.onmessage = ({ data }) => {
        if (['progress', 'boot'].includes(data.kind)) return;
        clearTimeout(timeout);
        if (data.kind === 'error') reject(new Error(data.message)); else resolve(data);
      };
      worker.postMessage(message);
    });
    let bench, detector;
    try {
      detector = await core.createLandmarker({ assets });
      await lens.init();
      if (lens.identity().sha256 !== '5a1a111e37f97bd50fcffccbf6498bf377700d27cd4e3ea5bc5d237541a3c73a') throw new Error('Wrong Saccade.js model');
      bench = await openBenchmark({ source: 'simulator', replay: 'session-memory', assets: base });
      const ready = await ordinary({ kind: 'load', base, accelerator: 'wasm', cpuThreads: 1, split: false, maxPending: 1 });
      if (ready.model.calibrationSha256 !== bench.model.calibrationSha256) throw new Error('Incompatible reference');
      const view = bench.viewport;
      worker.postMessage({ kind: 'collect', runId, view });
      const peer = new Map();
      let id = 0;
      async function snapshot(purpose, angle, blank = false) {
        const frameId = ++id, time = id * 80;
        ctx.fillStyle = '#888'; ctx.fillRect(0, 0, 640, 480);
        if (!blank) {
          // Roll about the face, not the middle of the photograph: the latter also
          // teleports the eyes horizontally between consecutive VIDEO-mode frames.
          ctx.save(); ctx.translate(320 + (id % 4) * 2, 190); ctx.rotate(angle);
          ctx.drawImage(still, -210, -105, 480, 480); ctx.restore();
        }
        const pixels = ctx.getImageData(0, 0, 640, 480);
        const image = id % 2 ? await createImageBitmap(canvas) : pixels;
        try {
          const record = await bench.observe({ purpose, frameId, capturedAtMs: time, image });
          if (record.frameId !== frameId || record.capturedAtMs !== time || 'x' in record || 'image' in record) throw new Error('Capture mismatch');
          if (image.width !== 640 || !pixels.data[3]) throw new Error('Caller lost its snapshot');
          const comparison = await ordinary({ kind: 'frame', image, time, view,
            scope: { runId, mode: purpose === 'calibration' ? 'collect' : 'compare' } });
          if ((comparison.estimate.state === 'missing') !== (record.state === 'missing')) throw new Error('Lost native missing state');
          // Saccade.js uses its own VIDEO detector, crop, embeddings and model weights.
          const points = detector.detect(image instanceof ImageBitmap ? image : canvas, time);
          const crop = points && core.extractEyeCrop(pixels.data, 640, 480, points);
          peer.set(record, crop ? await lens.embed(crop.data) : null);
          if (!blank && (!crop || record.state !== 'usable')) throw new Error(`Unusable fixture ${id}: ${record.reason || 'peer'}`);
          return { record, comparison };
        } finally { if (image instanceof ImageBitmap) image.close(); }
      }
      const locations = targetSequence('thorough');
      const n = budgets.at(-1);
      // Keep the first 15 identical to the short check. Add distinct synthetic
      // locations on a grid, then repeat the first five with a rotated face.
      for (let i = 0; locations.length < n; i++) {
        locations.push({ xNorm: (i % 10 + .5) / 10, yNorm: (Math.floor(i / 10) + .5) / 10 });
      }
      const observations = [];
      for (let i = 0; i < n + 5; i++) {
        const angle = i < n ? 0 : (i % 2 ? -.22 : .22);
        const frames = [];
        for (let k = 0; k < 2; k++) frames.push((await snapshot('calibration', angle)).record);
        observations.push(bench.target({ id: `target-${i}`, point: locations[i % n], frames }));
      }
      const groups = observations.map(({ id, point, frames }) => ({ id, point, times: frames.map(f => f.capturedAtMs) }));
      const normal = await ordinary({ kind: 'fit', runId, groups, benchmarkMs: null, exportable: false });
      const sets = budgets.map(k => observations.slice(0, k));
      sets.push(observations, [...observations.slice(0, 3), ...observations.slice(-2)], observations.slice(0, 5));
      const exams = [];
      for (const angle of [0, 0, .23, .23, -.23, -.23]) exams.push(await snapshot('held-out', angle));
      exams.push(await snapshot('held-out', 0, true));
      let paired = 0, compared = 0, missing = 0, maxDelta = 0;
      const outputs = [];
      const results = await compareSubsets(bench, calibration, core.predict, peer, sets, exams.map(e => e.record));
      for (const { fit, predictions } of results) {
        const index = normal.checkpoints.findIndex(step => step.targets === fit.targetIds.length);
        outputs.push(predictions.map(({ bullseye: r, saccade }) => [r.x, r.y, saccade?.x, saccade?.y]));
        for (const [i, { bullseye: row, saccade: other }] of predictions.entries()) {
          const { record, comparison } = exams[i];
          if (record.frameId !== row.frameId || row.source !== 'simulator' || row.fitId !== fit.fitId || row.filter !== 'raw') throw new Error('Wrong row');
          if (row.state === 'missing') {
            if (row.reason !== record.reason || 'x' in row) throw new Error('Imputed missing frame');
            missing++; continue;
          }
          if (!other || ![other.x, other.y, row.x, row.y].every(Number.isFinite)) throw new Error('Nonfinite comparison');
          paired++;
          if (index >= 0 && fit.targetIds.every((key, j) => key === observations[j].id)) {
            const actual = comparison.projections[index];
            maxDelta = Math.max(maxDelta, Math.hypot(actual.x - row.x, actual.y - row.y)); compared++;
          }
        }
      }
      return { paired, compared, maxDelta, missing, locations: results.slice(0, budgets.length).map(r => r.fit.distinctLocations),
        counts: normal.checkpoints.map(c => c.targets),
        repeated: JSON.stringify(outputs[2]) === JSON.stringify(outputs.at(-1)),
        subsetChanged: JSON.stringify(outputs[2]) !== JSON.stringify(outputs.at(-2)) };
    } finally {
      worker.terminate(); still.close(); await bench?.dispose(); detector?.close(); lens.dispose(); calibration.dispose();
    }
  }, { reference: referenceWorker, budgets });
  assert.deepEqual(result.locations, budgets);
  assert.deepEqual(result.counts, [1, 3, 5, 9, 15, budgets.at(-1) + 5]);
  assert.equal(result.paired, 6 * (budgets.length + 3)); assert.equal(result.compared, 42); assert.equal(result.missing, budgets.length + 3);
  assert.ok(result.maxDelta < 0.001 && result.repeated && result.subsetChanged, JSON.stringify(result));
  console.log(`Matched snapshots (${budgets.join('/')} locations): ${result.paired} paired raw predictions; ${result.compared} standard-path comparisons, max delta ${result.maxDelta} CSS px; missing inputs preserved.`);
}
