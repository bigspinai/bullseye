import { createJsPsych } from '@bigspinai/bullseye/jspsych';
import type { ValidationEvidence } from '@bigspinai/bullseye';

/** Create once per study, after informed consent. Wire an always-visible
 * Stop action to the controller and call dispose in the experiment's finally. */
export function studyKit(controller: AbortController, accept: (result: ValidationEvidence) => boolean): ReturnType<typeof createJsPsych> {
  return createJsPsych({
    camera: { assets: '/bullseye/model/', signal: controller.signal },
    calibration: { game: 'dots', preset: 'standard' },
    accept,
    columns: 'saccade',
  });
}
