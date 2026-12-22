import { createJsPsych } from '@bigspinai/bullseye/jspsych';

/** Marks the visible screen on <body data-stage>, for styling and the smoke tests. */
export function setStage(name) {
  document.body.dataset.stage = name;
}

const KNOWN = ['calibration', 'accept', 'attempts', 'regions'];

/**
 * Builds the BullsEye jsPsych kit from an example's SETTINGS block.
 * On localhost only, `?show=try-again` rejects the first check and `?show=give-up`
 * rejects every check, to preview those screens; a deployed study ignores both.
 */
export function createKit(settings) {
  for (const key of Object.keys(settings)) {
    if (!KNOWN.includes(key)) throw new TypeError(`Unknown setting: ${key}. Expected one of ${KNOWN.join(', ')}.`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const show = local ? new URLSearchParams(location.search).get('show') : null;
  const rejectFirst = show === 'try-again' ? 1 : show === 'give-up' ? Infinity : 0;
  let checks = 0;
  const stop = new AbortController();
  const kit = createJsPsych({
    camera: { signal: stop.signal },
    calibration: { preset: settings.calibration ?? 'standard' },
    accept: check => ++checks > rejectFirst && settings.accept(check),
    attempts: settings.attempts ?? 3,
  });
  return {
    ...kit,
    stop,
    /** Put this in the timeline after the intro. */
    setupTrial: {
      type: kit.setup,
      on_load: () => setStage('setup'),
      on_finish: data => { if (data.bullseye_setup !== 'accepted') document.querySelector('.example-stop')?.remove(); },
    },
    /** CSS selectors for the extension's `targets` param. */
    targets: Object.values(settings.regions ?? {}),
  };
}

/**
 * A Stop camera button that stays visible from setup to the end. It turns the
 * camera off and ends the experiment. Hidden while setup shows its own.
 */
export function addStopButton(jsPsych, kit) {
  const button = Object.assign(document.createElement('button'), { type: 'button', className: 'example-stop', textContent: 'Stop camera' });
  button.addEventListener('click', async () => {
    button.remove();
    kit.stop.abort();
    try { await kit.dispose(); } finally {
      jsPsych.abortExperiment('<p>The camera is off. Nothing was saved or sent. You can close this tab.</p>', { stopped_by_participant: true });
    }
  });
  document.body.append(button);
  return () => button.remove();
}
