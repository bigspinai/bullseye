# Runnable examples

Everything runs in the browser; no video is recorded or uploaded. There are two kinds:

- **Plain pages**: HTML and JavaScript with no build step, to copy into a study or a site.
- **Demos**: four TypeScript demos on one page that share one calibration, so a visitor sets up once and can try them all.

The source lives in the repository only.

New to BullsEye? Start with the [quickstart](../docs/quickstart.md). The guides explain the examples step by step: [live gaze](../docs/guides/live-gaze.md) for games, [record a study](../docs/guides/record-a-study.md) for jsPsych studies like the template.

## Run them

From a source checkout, with Node 22 or 24:

```sh
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm examples   # the plain pages
corepack pnpm demos      # the demos
```

For the demos, open `http://localhost:5173/`. For the plain pages, open the printed `http://localhost:8017/examples/<name>/` link in a current desktop browser (the smoke test uses Chromium) and allow the camera. Set `PORT` to use another port. On localhost, add `?show=try-again` to a page's URL to see the Try again screen, or `?show=give-up` to see what happens when every attempt fails.

### Plain pages

| Example | What it shows | Status |
| --- | --- | --- |
| [Template](_template/) | Intro, setup, one picture, gaze overlay and CSV. Copy this to start a new example. | Ready |
| [Find the Turkey](find-the-turkey/) | The site demo's visual search: calibrate on dots, check accuracy head straight and tilted, then compare your gaze with a crowd's. No jsPsych. | Ready |
| pick-a-video | To be added | Planned |
| fine-print | To be added | Planned |

### Demos

| Demo | What it shows |
| --- | --- |
| [Look Where You're Going](look-where-youre-going/) | Live gaze as a game controller: a skate game you steer with your eyes. |
| [The Shy Thing](shy-thing/) | A creature that hides when you look at it and comes out when you look away. |
| [Director's Cut](directors-cut/) | A short film you direct while it plays: each time you blink, the camera cuts to whatever you were looking at. |
| [Two Ways In](two-ways-in/) | A 45-second horror game: telling which of two areas you are looking at, and asking for a steady look before anything happens. |

Their shared page, calibration and tests are in [`_demo-app/`](_demo-app/), which also explains how to add a demo or host them.

## Change a plain page

Open the example's `experiment.js`. The `SETTINGS` block at the top holds what a study usually changes: calibration length, the acceptance rule, the number of attempts and the regions (areas of interest) to record. The acceptance rule in every example is a **placeholder** that accepts every complete check, so it says nothing about accuracy. Replace it with your own limit once BullsEye publishes accuracy numbers.

## Use a plain page on your own site

1. Copy the example folder and `shared/` next to each other.
2. Run `pnpm exec bullseye web public/bullseye` (or `corepack pnpm exec bullseye web <dir>` here) so the SDK is at `/bullseye/sdk/` and the model at `/bullseye/model/`. The import map in `index.html` points there.
3. Serve the site over HTTPS. See [hosting and browser settings](../docs/assets.md).

## For contributors

Shared helpers, the CSS theme and the smoke-test contract are documented in [shared/README.md](shared/README.md). `corepack pnpm run test:examples` opens every example in Chromium with a fake camera showing a public still photo and follows each example's `smoke.mjs`. `corepack pnpm run test:demos` checks the demos.
