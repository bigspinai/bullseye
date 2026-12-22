import { openTracker, type ValidationEvidence } from '@bigspinai/bullseye';

/** The host owns consent, the visible Stop button, criteria and data handling. */
export async function recordOneTrial(signal: AbortSignal, accept: (report: ValidationEvidence) => boolean,
  stimulus: HTMLElement, task: (signal: AbortSignal) => Promise<void>) {
  const tracker = await openTracker({ signal, accept });
  try {
    const result = await tracker.calibrate();
    if (result.status !== 'calibrated') return result;
    const check = await tracker.validate(result.fit);
    if (!check.accepted) return check;
    const recording = tracker.record(result.fit, { element: stimulus, signal });
    try {
      await task(signal);
      return await recording.finish();
    } finally { recording.abort(); }
  } finally { await tracker.dispose(); }
}
