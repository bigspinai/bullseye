# Shared example helpers

Plain ES modules and one stylesheet used by every example. No build step and no dependencies beyond jsPsych (loaded from the CDN by each page) and BullsEye (loaded through the page's import map). Start a new example by copying [`../_template/`](../_template/).

## Page layout

Each example is a folder with:

| File | Purpose |
| --- | --- |
| `index.html` | jsPsych 8.4.0 and plugins from `cdn.jsdelivr.net` with `integrity` hashes, `../shared/theme.css`, the import map, then `experiment.js` as a module. |
| `experiment.js` | A `SETTINGS` block at the top, then the timeline. |
| `smoke.mjs` | The scripted path the CI smoke test follows (see below). |
| other files | Your own stimuli. Only add media you have the rights to, with provenance in the example's README. |

Add a jsPsych plugin with the same pinned pattern as the template. Get its hash with:

```sh
curl -sL https://cdn.jsdelivr.net/npm/@jspsych/plugin-NAME@VERSION/dist/index.browser.min.js -o plugin.js
openssl dgst -sha384 -binary plugin.js | openssl base64 -A
```

## SETTINGS

```js
const SETTINGS = {
  calibration: 'standard',   // 'quick' | 'standard' | 'thorough'
  accept: () => true,        // PLACEHOLDER until accuracy numbers are published; say so in a comment
  attempts: 3,               // calibrate-and-check rounds before the experiment ends
  regions: { scene: '#scene' }, // name -> CSS selector; names become CSV column prefixes
};
```

`createKit` rejects any other key, so a typo fails loudly.

## `bullseye.js`

- `createKit(settings)` returns the [`createJsPsych`](../../docs/integrations.md#jspsych-8) kit (`extension`, `setup`, `dispose`) plus:
  - `setupTrial`: put it in the timeline after the intro. It sets the `setup` stage.
  - `targets`: the region selectors, for `extensions: [{ type: kit.extension, params: { targets: kit.targets } }]`.
  - `stop`: the `AbortController` wired to the camera.
  - On localhost only, `?show=try-again` rejects the first check and `?show=give-up` rejects every check, to preview those screens. A deployed study ignores both.
- `addStopButton(jsPsych, kit)`: a Stop camera button from the end of setup to the results. It disposes the kit and aborts the experiment with `stopped_by_participant: true`.
- `setStage(name)`: sets `<body data-stage="...">`. The helpers use `intro`, `setup` and `results`.

## `intro.js`

- `introTrial(jsPsych, { title, html, agree?, decline? })`: an `html-button-response` consent screen with a fixed privacy note. Declining ends the experiment before the camera starts and records `consented: false`. Needs `@jspsych/plugin-html-button-response`.

## `results.js`

- `showResults(jsPsych, { title?, paragraphs?, figures?, filename?, regions? })`: call after `await jsPsych.run(...)` and `kit.dispose()`. Replaces the page with your text, figures and a **Download CSV** button. Returns `false` and shows nothing unless setup was accepted and nobody pressed Stop.
- `gazeFigure(row, selector, stimulus, caption?)`: redraws `stimulus` (HTML string or element) with the row's `bullseye_data` points, mapped through `row.bullseye_targets[selector]`. The stimulus should scale to its container (an `svg` or `img` does).
- `summarize(row, selector)`: `{ samples, inside, missing, seconds }` for plain-language text.
- `completed(rows)`: the check `showResults` uses.

## `csv.js`

- `toCsv(rows, { regions? })`: long format, one line per gaze sample (`gaze_sample`, `gaze_x`, `gaze_y`, `gaze_t`) with the trial's columns repeated; trials without gaze get one line. Targets become `<region>_left`, `_top`, `_width`, `_height`. Other objects are JSON. Also reads `saccade_data`/`saccade_targets`.
- `downloadCsv(rows, filename, { regions? })`: saves through the browser.

## `theme.css`

Light neutral background, system fonts at 20 px, Bigspin green (`#5CAD70`) for accents only (use `--example-green-dark` for green text). Classes: `example-page` (a card), `example-note` (small muted text), `example-primary` (the main button), `example-results`, `gaze-figure`. It also styles BullsEye's own `.bullseye-retry`, `.bullseye-retry-button` and `.bullseye-stop`, and sets `--color-background-primary` / `--color-text-primary` for the calibration screens.

## Smoke tests

`corepack pnpm run test:examples [name ...]` builds, serves the repository like `pnpm examples`, and opens every folder with an `index.html` (except `shared/`) in Chromium. The fake camera loops the scikit-image astronaut still ([how to get it](../../docs/release.md#controlled-browser-checks); set `BULLSEYE_ASTRONAUT`) and the real model runs. Only the local server and `cdn.jsdelivr.net` may be requested. Any page error, `console.error` or other request fails the example. Set `BULLSEYE_SHOTS=<dir>` to save screenshots.

Each example's `smoke.mjs` must export:

```js
export const timeoutMs = 300000; // optional, default 300000
export default async function smoke(t) { ... } // resolve when done; throw to fail
```

`t` has:

| Member | Meaning |
| --- | --- |
| `t.page` | The Playwright page. |
| `t.open(query = '')` | Go to the example, e.g. `t.open('?show=try-again')`. |
| `t.stage(name, timeoutMs = 240000)` | Wait for `<body data-stage="name">`. |
| `t.click(label)` | Click the button with exactly this label. |
| `t.screenshot(label)` | Numbered screenshot, only when `BULLSEYE_SHOTS` is set. |
| `t.csv()` | Press **Download CSV**; returns `{ columns, rows }`, each row an object of strings. |
| `t.assert` | `node:assert/strict`. |

Each calibrate-and-check round on the still takes about 20 seconds on a recent laptop and longer in CI. Keep paths short: the template runs three (Try again then results, attempts used up, Stop mid-trial) in about 2.5 minutes. The default `timeoutMs` is 300000; the template sets 600000.
