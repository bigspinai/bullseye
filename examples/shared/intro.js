import { setStage } from './bullseye.js';

const PRIVACY = `<p class="example-note">This page uses your webcam to estimate where you are looking.
The video stays in this browser and is never recorded or sent anywhere. The gaze estimates stay
in this tab until you close it, unless you download them yourself at the end.</p>`;

/**
 * An intro and consent screen. Choosing the second button ends the
 * experiment before the camera is ever turned on.
 * @param {object} jsPsych the instance from initJsPsych
 * @param {{ title: string, html: string, agree?: string, decline?: string }} text your own HTML, shown above the privacy note
 */
export function introTrial(jsPsych, { title, html, agree = 'I agree, start', decline = 'No thanks' }) {
  return {
    type: jsPsychHtmlButtonResponse,
    stimulus: `<div class="example-page"><h1>${title}</h1>${html}${PRIVACY}</div>`,
    choices: [agree, decline],
    button_html: (choice, index) => `<button class="jspsych-btn${index === 0 ? ' example-primary' : ''}">${choice}</button>`,
    data: { example_screen: 'intro' },
    on_load: () => setStage('intro'),
    on_finish(data) {
      data.consented = data.response === 0;
      if (!data.consented) jsPsych.abortExperiment('<p>No problem. The camera was never turned on. You can close this tab.</p>');
    },
  };
}
