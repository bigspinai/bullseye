// Starting point for a new example: intro, BullsEye setup (with Try again),
// one gaze-recorded trial, then a results page with a CSV download.
import { createKit, addStopButton } from '../shared/bullseye.js';
import { introTrial } from '../shared/intro.js';
import { showResults, gazeFigure, summarize } from '../shared/results.js';

// ---------------------------------------------------------------------------
// SETTINGS: everything a study usually changes lives here.
// ---------------------------------------------------------------------------
const SETTINGS = {
  // Calibration length: 'quick', 'standard' or 'thorough'. Longer is usually more accurate.
  calibration: 'standard',

  // PLACEHOLDER: accepts every complete check, so it says nothing about accuracy (BullsEye
  // already requires all six targets measured). Once accuracy numbers are published, use a
  // limit such as: check => check.accuracy.cssPx.p90 <= yourLimitPx
  accept: () => true,

  // How many calibrate-and-check rounds a participant gets before the experiment ends.
  attempts: 3,

  // Areas of interest: a short name for each CSS selector to record. Names become CSV column prefixes.
  regions: { scene: '#scene' },
};

// An original drawing, so the template ships without third-party images.
const SCENE = `<svg id="scene" viewBox="0 0 800 450" width="800" height="450" role="img" aria-label="A sun over green hills with a tree">
  <rect width="800" height="450" fill="#dcefff"/>
  <circle cx="650" cy="110" r="60" fill="#f6c945"/>
  <path d="M0 330 Q200 230 420 320 T800 300 V450 H0Z" fill="#8fcf9c"/>
  <path d="M0 380 Q260 320 520 390 T800 370 V450 H0Z" fill="#5cad70"/>
  <rect x="180" y="250" width="22" height="90" fill="#7a5a3a"/>
  <circle cx="191" cy="230" r="55" fill="#3f8a53"/>
</svg>`;

const kit = createKit(SETTINGS);
const jsPsych = initJsPsych({ extensions: [{ type: kit.extension }] });
addStopButton(jsPsych, kit);

const timeline = [
  introTrial(jsPsych, {
    title: 'Where do you look?',
    html: '<p>We will calibrate the webcam eye tracker, then show you one picture for a few seconds.</p>',
  }),
  kit.setupTrial,
  {
    type: jsPsychHtmlButtonResponse,
    stimulus: SCENE,
    prompt: '<p>Look around the picture.</p>',
    choices: ['Done'],
    trial_duration: 6000,
    data: { task: 'look' },
    extensions: [{ type: kit.extension, params: { targets: kit.targets } }],
  },
];

try {
  await jsPsych.run(timeline);
} finally {
  await kit.dispose();
}

const look = jsPsych.data.get().filter({ task: 'look' }).values()[0];
if (look) {
  const { samples, inside, seconds } = summarize(look, SETTINGS.regions.scene);
  showResults(jsPsych, {
    title: 'Thanks! Here is where you looked',
    paragraphs: [`In ${seconds.toFixed(1)} seconds the tracker made ${samples} gaze estimates; ${inside} of them were on the picture.`,
      'Each green dot is one estimate. Webcam eye tracking is approximate, so expect some scatter.'],
    figures: [gazeFigure(look, SETTINGS.regions.scene, SCENE, 'Your gaze on the picture')],
    filename: 'bullseye-template.csv',
    regions: SETTINGS.regions,
  });
}
