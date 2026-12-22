// A cold-start direction check, not calibration. Pairs are independent trials:
// never compare across a pair boundary or feed the targets to the tracker.
export const dwellMs = 900;
export const settleMs = 400;
export const protocol = 'direction-pairs-v1';

export function schedule() {
  const steps = [];
  for (const size of ['card', 'near']) {
    for (const [axis, sign] of [['x', 1], ['y', -1], ['x', -1], ['y', 1], ['y', -1], ['x', -1], ['y', 1], ['x', 1]]) {
      const gap = size === 'near' ? 0.08 : axis === 'x' ? 0.34 : 0.47;
      const target = offset => ({ x: 0.5, y: 0.5, [axis]: 0.5 + offset });
      const pair = { size, axis, sign, gap };
      steps.push({ ...pair, ...target(-sign * gap / 2) }, { ...pair, ...target(sign * gap / 2) });
    }
  }
  return steps;
}

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return (sorted[mid] + sorted[(sorted.length - 1) >> 1]) / 2;
}

/** Time bounds are actual render callbacks in the same time domain as captures.
 * No exclusion of large errors, unpresented targets or failed pairs. */
export function score(windows, frames, width, height) {
  const steps = schedule();
  const errors = [];
  let missingFrames = 0;
  let validFrames = 0;
  const points = steps.map((target, i) => {
    const win = windows[i];
    if (!win || !Number.isFinite(win.end)) return null;
    const samples = frames.filter(f => f.capturedAtMs >= win.start + settleMs && f.capturedAtMs < win.end);
    const usable = samples.filter(f => f.state === 'provisional' && f.basis === 'population' && Number.isFinite(f.x) && Number.isFinite(f.y));
    missingFrames += samples.length - usable.length;
    validFrames += usable.length;
    if (!usable.length) return null;
    const x = median(usable.map(f => f.x));
    const y = median(usable.map(f => f.y));
    errors.push(Math.hypot(x - target.x * width, y - target.y * height));
    return { x, y };
  });
  const groups = [];
  for (const size of ['card', 'near']) {
    for (const axis of ['x', 'y']) {
      const row = { size, axis, correct: 0, missing: 0, scheduled: 0 };
      for (let i = 0; i < steps.length; i += 2) {
        const first = steps[i];
        if (first.size !== size || first.axis !== axis) continue;
        row.scheduled++;
        if (!points[i] || !points[i + 1]) row.missing++;
        else if ((points[i + 1][axis] - points[i][axis]) * first.sign > 0) row.correct++;
      }
      groups.push(row);
    }
  }
  return {
    protocol, dwellMs, settleMs, groups, medianErrorCssPx: median(errors), measuredTargets: errors.length,
    scheduledTargets: steps.length, missingFrames, validFrames, width, height,
  };
}
