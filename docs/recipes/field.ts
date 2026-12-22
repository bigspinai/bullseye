import { openTracker } from '@bigspinai/bullseye';

/** Call after consent. Supply an always-visible stop action for the signal.
 * No uploading, automatic model selection or profile storage. */
export async function runFieldCheck(signal: AbortSignal) {
  const tracker = await openTracker({ assets: './model/', signal });
  try {
    const trained = await tracker.calibrate({ preset: 'standard', benchmark: true });
    if (trained.status !== 'calibrated') return trained;
    const check = await tracker.validate(trained.fit, { protocol: 'field' });
    return {
      interrupted: check.interrupted, readyMs: trained.readyMs,
      firstSix: check.accuracy, quality: check.quality,
      budgets: check.benchmark, field: check.field,
    };
  } finally {
    await tracker.dispose();
  }
}
