import { openTracker, type ValidationEvidence, type TrialData } from '@bigspinai/bullseye';

/** Only for a task which does NOT depend on live gaze. Call after consent to
 * in-memory eye processing. Wire a visible camera-off action to signal. */
export async function measureTask(
  signal: AbortSignal,
  accept: (check: ValidationEvidence) => boolean,
  showStimulus: (signal: AbortSignal) => Promise<void>,
): Promise<TrialData | null> {
  const tracker = await openTracker({ signal, accept, processing: 'auto',
    devicePolicy: { minLiveHz: 4, maxLiveDelayMs: 250, deferredHz: 4 } });
  try {
    // The host can inspect tracker.device here and decline the chosen mode.
    const result = await tracker.calibrate();
    if (result.status !== 'calibrated') return null;
    const report = await tracker.validate(result.fit);
    if (!report.accepted) return null;
    const trial = tracker.record(result.fit, { signal });
    try {
      await showStimulus(signal);
      // End the stimulus first. Show a waiting screen while pending work drains.
      const data = await trial.finish();
      return data.status === 'complete' && data.samples.length ? data : null;
    } finally { trial.abort(); }
  } finally { await tracker.dispose(); }
}
