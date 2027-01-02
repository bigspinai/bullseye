# BullsEye

Webcam eye tracking that runs entirely in the browser. BullsEye estimates where a person looks on the screen, using an ordinary webcam. Calibrate with a short dot game, check the accuracy on six new targets, then use gaze live in a game or record it in a study. Video never leaves the person's computer.

Built for behavioral scientists: it works with plain web pages and with jsPsych 8.

**[Read the paper](https://arxiv.org/abs/2612.35215)** for the design, accuracy and comparisons with other trackers. [Cite it](#citation) if BullsEye helps your research.

The package includes the Wave 6 model, so there is nothing else to download or configure. The model is fine-tuned from [Saccade.js](https://github.com/jspsych/saccadejs), by Josh de Leeuw and contributors. BullsEye is released under the [MIT license](LICENSE); see also [third-party licenses](THIRD_PARTY_LICENSES.md).

## See it work

- **[Try the demo](https://bullseye.bigspin.ai/demo)** in your browser.
- Or run **Lab** on your own computer: calibrate, see the accuracy report and watch live gaze, with no code. Install (below), then run `npx bullseye lab` and open the printed address. [Lab walkthrough](docs/live.md).

## Install

You need Node 22 or 24.

```sh
npm install @bigspinai/bullseye
mkdir public
npx bullseye web public/bullseye
```

The last command copies the SDK (the JavaScript library) and the model into `public/bullseye/` so your web server can serve them. `public/` must exist and `public/bullseye/` must not. [Hosting and browser settings](docs/assets.md).

## Quickstart

Open the camera, calibrate, check accuracy, then follow the gaze. In a plain page, first tell the browser where the files you copied are. A bundler does not need this line:

```html
<script type="importmap">{ "imports": { "@bigspinai/bullseye": "/bullseye/sdk/index.js" } }</script>
```

```js
import { openTracker } from '@bigspinai/bullseye';

const stop = new AbortController();                          // call stop.abort() from a Stop button
const tracker = await openTracker({ signal: stop.signal });
try {
  const result = await tracker.calibrate();                  // look at the dots
  if (result.status !== 'calibrated') throw new Error('Calibration did not finish');
  const check = await tracker.validate(result.fit);          // six new dots: how accurate?
  if (!check.accepted) throw new Error('The accuracy check did not pass');
  tracker.onGaze(sample => console.log(sample.x, sample.y)); // CSS pixels in the window
  await tracker.start(result.fit);
  await tracker.closed;                                      // until Stop or a hidden tab
} finally {
  await tracker.dispose();                                   // camera off
}
```

Call it only after informed consent, with a visible Stop button. Without an `accept` rule, `accepted` means all six check dots were measured, **not** that accuracy is adequate. Resizing, moving or zooming the window clears the calibration, and gaze stops without an error: `tracker.tracking` becomes `false`. Calibrate again to go on.

Serve the page from `localhost` or over HTTPS. The **[quickstart](docs/quickstart.md)** builds this into a complete page, explained line by line.

## Learn by example

Each README below starts with a complete page you can copy into your own project, then explains the full demo.

| Build this | With | Example |
| --- | --- | --- |
| Record where someone looks on a picture, and draw the path | `record()` | [Find the Turkey](https://github.com/bigspinai/bullseye/tree/main/examples/find-the-turkey) |
| Steer a game with gaze | `onGaze()` | [Look Where You're Going](https://github.com/bigspinai/bullseye/tree/main/examples/look-where-youre-going) |
| React when something is looked at, or not | `onGaze()` and the measured accuracy | [The Shy Thing](https://github.com/bigspinai/bullseye/tree/main/examples/shy-thing) |
| Tell which of two areas someone is looking at, and wait for a steady look | `onGaze()` and the measured accuracy | [Two Ways In](https://github.com/bigspinai/bullseye/tree/main/examples/two-ways-in) |
| React to blinks | `onSignal()` | [Director's Cut](https://github.com/bigspinai/bullseye/tree/main/examples/directors-cut) |
| Run a jsPsych study with a CSV download | the jsPsych kit | [Template](https://github.com/bigspinai/bullseye/tree/main/examples/_template) |

From a source checkout, `corepack pnpm examples` serves Find the Turkey and the template, which are plain HTML and JavaScript. `corepack pnpm demos` serves the other four, which are TypeScript and share one page and one calibration.

The npm package includes the built demos at `gallery/dist/`, so your site can [host them](https://github.com/bigspinai/bullseye/tree/main/examples/_demo-app#host-it).

## Guides

Start at the top if you are new.

| Guide | You will learn |
| --- | --- |
| [Quickstart](docs/quickstart.md) | Build a first page that follows your eyes, in about fifteen minutes. |
| [Concepts](docs/concepts.md) | The session lifecycle, live and deferred processing, the accuracy check, coordinates and privacy. |
| [Live gaze in your own game](docs/guides/live-gaze.md) | Steer a game with gaze: smoothing, speed checks, resizes and camera loss. |
| [Record a study](docs/guides/record-a-study.md) | Record trials with `record()` or the jsPsych kit, with Try again. |
| [Custom calibration games](docs/guides/custom-calibration.md) | Coming soon. |

## Reference

Detailed reference pages and typed recipes. The recipes are type-checked against the SDK on every change.

| Task | Recipe | Details |
| --- | --- | --- |
| Inspect the signal before a fit | [Preview](docs/recipes/preview.ts) | [Lab](docs/live.md) |
| Record a stimulus | [Study](docs/recipes/study.ts) | [Trials and filters](docs/integrations.md#plain-browser-recording) |
| Support slow devices | [Adaptive](docs/recipes/adaptive.ts) | [Device check, buffering and fallbacks](docs/adaptive.md) |
| Draw a live cursor | [Personal gaze](docs/recipes/personal.ts) | [Calibration and acceptance](docs/personal.md) |
| Run jsPsych 8 | [Experiment](docs/recipes/jspsych.ts) | [jsPsych and Saccade.js](docs/integrations.md) |
| Supply a stationary game | [Game](docs/recipes/games.ts) | [Target rules](docs/personal.md#timing-and-custom-games) |
| Reuse an authorized fit | [Profiles](docs/recipes/profiles.ts) | [Compatibility](docs/integrations.md#opt-in-local-profiles) |
| Check posture, signal and setup time | [Field check](docs/recipes/field.ts) | [Field protocol](docs/field.md) |
| Compare trackers on identical frames | [Native Saccade.js comparison](docs/recipes/benchmark.ts) | [Calibration curves and held-out frames](docs/benchmark.md) |
| Host the SDK and model | | [Installation and hosting](docs/assets.md) |

## Command line

| Command | What it does |
| --- | --- |
| `bullseye lab` | Start Lab on a local-only address. |
| `bullseye doctor` | Check the SDK and model files, without a camera. |
| `bullseye web NEW_DIR` | Copy the SDK and model for your own site. |
| `bullseye lab NEW_DIR` | Build a standalone Lab. |
| `bullseye assets NEW_DIR` | Copy just the model and runtime files, for an existing bundler setup. |

Run them with `npx bullseye …` or `pnpm exec bullseye …`. From a source checkout: `corepack pnpm install --frozen-lockfile --ignore-scripts`, then `corepack pnpm lab`.

## Privacy

Everything runs on the device. BullsEye has no telemetry, uploads nothing and saves nothing automatically. Gaze data goes only where your code sends it. Deferred processing holds small eye images briefly in memory, never on disk, and only when you opt in. [Concepts: privacy](docs/concepts.md#privacy).

## Citation

```bibtex
@misc{rivest2026bullseye,
  title         = {{BullsEye}: Webcam Eye-Tracking in the Browser with a Hybrid Geometric-Neural Design},
  author        = {Rivest, Maxime and Potts, Christopher and Sudhof, Moritz},
  year          = {2026},
  eprint        = {2612.35215},
  archivePrefix = {arXiv},
  url           = {https://arxiv.org/abs/2612.35215}
}
```

[What's changed](CHANGELOG.md) · [Performance evidence](docs/inference.md) · [Verification](docs/release.md)
