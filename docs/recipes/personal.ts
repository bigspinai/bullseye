import { openTracker, type GazeSample, type ValidationEvidence } from '@bigspinai/bullseye';

/** Call after consent. Decide the acceptance rule before seeing anyone's result.
 * Keep a visible stop button wired to the supplied signal for the entire task. */
export async function withPersonalGaze(
  signal: AbortSignal,
  accept: (report: ValidationEvidence) => boolean,
  record: (sample: GazeSample) => void,
  task: (signal: AbortSignal) => Promise<void>,
) {
  const tracker = await openTracker({ assets: './model/', signal, accept });
  try {
    const trained = await tracker.calibrate({ game: 'dots', preset: 'standard' });
    if (trained.status !== 'calibrated') return trained;
    const report = await tracker.validate(trained.fit);
    if (!report.accepted) return report;
    tracker.onGaze(record);
    await tracker.start(trained.fit, signal);
    await task(signal);
    await tracker.stop();
    return report;
  } finally {
    await tracker.dispose();
  }
}
