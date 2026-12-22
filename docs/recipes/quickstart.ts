import { openTracker } from '@bigspinai/bullseye';

/** The script from docs/quickstart.md, line for line, with types. `tools/check-docs.mjs`
 * fails if the two drift apart. Call after consent, with `stop` wired to a Stop button. */
export async function followMyEyes(dot: HTMLElement, stop: AbortSignal) {
  const tracker = await openTracker({ signal: stop });
  try {
    const result = await tracker.calibrate();
    if (result.status !== 'calibrated') return 'Calibration did not finish. Try again.';
    const check = await tracker.validate(result.fit);
    if (!check.accepted) return 'The accuracy check did not pass. Try again.';
    tracker.onGaze(sample => {
      dot.hidden = false;
      dot.style.transform = `translate(${sample.x}px, ${sample.y}px)`;
    });
    await tracker.start(result.fit);
    const { reason } = await tracker.closed;
    return `The camera is off (${reason}).`;
  } finally {
    await tracker.dispose();
  }
}
