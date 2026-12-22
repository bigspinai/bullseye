// Test-only transport for camera and study orchestration. No model data.
self.postMessage({ kind: 'boot' });
self.onmessage = ({ data }) => {
  if (data.kind === 'load') {
    self.postMessage({ kind: 'ready', model: { id: 'synthetic-test', version: '1', format: 'test',
      manifestSha256: '1'.repeat(64), calibrationSha256: '2'.repeat(64) } });
  } else if (data.kind === 'frame') {
    data.image.close();
    const time = data.time;
    if (data.scope?.mode === 'benchmark') {
      self.postMessage({ kind: 'prepared', time, reason: null, pose: null }); return;
    }
    if (data.batch !== undefined) self.postMessage({ kind: 'prepared', time, reason: null, pose: null });
    if (data.batch === 0) return;
    self.postMessage({ kind: 'estimate', time,
      estimate: { state: 'provisional', basis: 'population', x: 100, y: 200, pose: null },
      projections: data.scope ? [{ x: 120, y: 180 }] : [] });
  } else if (data.kind === 'benchmark-fit') {
    self.postMessage({ kind: 'benchmark-fitted', fitId: 1, fitDurationMs: 1 });
  } else if (data.kind === 'benchmark-predict') {
    self.postMessage({ kind: 'benchmark-predictions', points: data.times.map(x => ({ x, y: -10 })) });
  } else if (data.kind === 'fit') {
    self.postMessage({ kind: 'fitted', runId: data.runId,
      checkpoints: [{ targets: data.groups.length, frames: data.groups.flatMap(group => group.times).length, elapsedMs: 1, fitDurationMs: 1 }] });
  }
};
