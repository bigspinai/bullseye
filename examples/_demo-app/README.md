# The demos' page

The page behind four of the [examples](../README.md). On its own, it lists them and they share one camera session, so a visitor calibrates once and can then try every demo.

The source is in the repository only. The built site ships in the npm package, so a site that installs BullsEye can host the demos too: see [Host it](#host-it). For a standalone page to copy into a study, start from the [template](../_template/).

| Demo | What it is | Uses |
| --- | --- | --- |
| [Look Where You're Going](../look-where-youre-going/) (`#/skate`) | A skate game. The skater goes where you look, so staring at a cone steers you into it. | Gaze, or the arrow keys |
| [The Shy Thing](../shy-thing/) (`#/shy-thing`) | A small creature that hides when you look at it and comes out when you look away. It can be fed, and it remembers you. | Gaze, blinks |
| [Director's Cut](../directors-cut/) (`#/directors-cut`) | A short film, "The Last One", that you direct while it plays. Each time you blink, the camera cuts to whatever you were looking at. At the end it plays your film back. | Gaze, blinks |
| [Two Ways In](../two-ways-in/) (`#/two-ways-in`) | A 45-second horror game. Two figures come for you, one through the door and one at the window. Whatever you watch can't come closer, a steady look drives it back, and every blink brings both a step nearer. | Gaze, blinks |

Everything runs in the browser. The video is never recorded or sent anywhere, and the page makes no network requests beyond its own files. Two things are kept in the browser's storage: the skate game's best score and how much the Shy Thing trusts you.

## Run it

From a source checkout, with Node 22 or 24:

```sh
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm demos
```

Open `http://localhost:5173/` in a current desktop browser. `pnpm demos` builds the SDK, copies it and the model into `examples/_demo-app/public/bullseye/` (the layout `bullseye web` writes, gitignored), and starts the dev server.

| Add to the address | What it does |
| --- | --- |
| `?sim=1` | The simulator: the mouse stands in for your eyes, B blinks, Space shuts them. It is as slow, late and noisy as the tracker is on a slower laptop, on purpose, so a demo that works here works there. The page says so for as long as it runs. |
| `?sim=1&nocal=1` | The simulator without calibration, to see what a demo does without gaze. |
| `?gaze=1` | Shows, in any demo, where the tracker reads your eyes. Off by default. |
| `?debug=1` | An overlay with the tracker's numbers, the eyelid readings, and one line from the demo. |
| `?chair=1` | Director's Cut opens with its controls showing. |

## How the demos share one calibration

A calibration does not survive leaving the page: the camera closes and the fit is gone. So this is one page, and demos mount and unmount inside it.

This holds for the page on its own. A host that lists the demos on a page of its own ([Host it](#host-it), step 3) replaces this page's list, so each demo is opened from the host's page and does its own setup, about 20 seconds.

- [`main.ts`](main.ts) is the page. It lists the demos, runs setup before the first one and keeps one session for all of them.
- [`shared/session.ts`](shared/session.ts) holds that session: one tracker, started once.
- [`shared/calibration/flow.ts`](shared/calibration/flow.ts) is the setup every demo gets: the camera check, camera or simulator, the dots, the six-dot check, and what to do when it fails. A demo opened on a session that is already calibrated starts at once.
- [`shared/tracker-adapter.ts`](shared/tracker-adapter.ts) is the only door to eye tracking. Demos import from it and never from `@bigspinai/bullseye`.
- [`shared/camera-tracker.ts`](shared/camera-tracker.ts) makes every BullsEye call: `openTracker`, `calibrate`, `validate`, `start`, `onFrame`.

BullsEye gives calibrated gaze a few times a second. Blinks and head position have to be faster than that for the film and the creature, so the camera feeds two loops: BullsEye for gaze, and a MediaPipe face loop ([`face-loop.ts`](shared/face-loop.ts)) for blink starts and ends, head position and a "the eyes just moved" cue. Both read one camera stream that the page owns, and the face loop runs on the MediaPipe files in the tracker's own model folder, so a host serves them once.

A missing reading is never replaced by a guess: no mouse position, last position or screen centre stands in for it.

## Add a demo

A demo is a folder in `examples/` that exports one object:

```ts
import type { Demo } from '../_demo-app/shared/demo';

export const myDemo: Demo = {
  id: 'my-demo',
  title: 'My Demo',
  blurb: 'One line for its card.',
  needGaze: true,
  mount(stage, { tracker }) {
    const off = tracker.onGaze(sample => { /* sample.x, sample.y: CSS pixels in the window */ });
    return { unmount: off };
  },
};
```

Add it to the list in `main.ts`, and its folder to `include` in `tsconfig.json`. `stage` fills the window, so window coordinates are stage coordinates. `needGaze: true` means setup must end with calibrated gaze. A demo that still works without gaze sets `needGaze: false` and `gazeFirst: { fallback: 'Label for the way on' }`: setup calibrates, and only when that fails is the visitor offered the demo without it. `unmount` must remove everything the demo added, including listeners.

Design for the tracker's error and delay, and try the demo with `?sim=1` first: large targets, smoothed motion, and nothing that needs a reading in the instant it happens.

## Check it

```sh
corepack pnpm run test:demos
```

This type-checks, runs the unit tests, builds the site and drives it in headless Chromium on the simulator (`tools/scenarios/demos.mjs`): one setup, then each demo starts with gaze and without asking again. Two more runs check that every way out of setup turns the camera off (`camera-off.mjs`), and that with `bullseye-home` set the host's page is the only list and leaving for it turns the camera off (`host-home.mjs`). With `BULLSEYE_ASTRONAUT` set to the astronaut still (see [the controlled browser checks](../../docs/release.md#controlled-browser-checks)) it also runs the real model and camera path on that photo.

Longer runs, one per demo, are in [`tools/drive.mjs`](tools/drive.mjs). From `examples/`, `node _demo-app/tools/check.mjs skate directors-cut shy two-ways-in` serves the built site and runs them.

The simulator and a still photo show that the code runs. Neither shows how a demo feels to a person in front of a camera. Try each one on a webcam before changing a radius or a timing.

## Host it

The built site is `gallery/dist/` at the repository root: `index.html` and `assets/`, about 1.5 MB, with relative addresses so it works from any folder. A visitor downloads a demo's code only when they open it. It holds none of the tracker's files. `corepack pnpm --dir examples run build` writes it, and every release of the npm package ships it at `node_modules/@bigspinai/bullseye/gallery/dist/`.

To host it:

1. Serve `gallery/dist/` at an address that ends in `/`, so the page's relative addresses resolve. A host that serves the page at an address without the slash rewrites `./assets/` in `index.html` to the folder's full path.
2. Give it the tracker's files, the folder `bullseye web` writes. Either put that folder beside `index.html` as `bullseye/`, or, when the host already serves it somewhere, add `<meta name="bullseye-files" content="/that/folder/">` to the page's head.
3. If your site lists the demos on a page of its own, add `<meta name="bullseye-home" content="/demos">` with that page's address, and link each demo from there (`#/skate`, `#/shy-thing`, `#/directors-cut`, `#/two-ways-in`). Your page is then the only list a visitor sees: "Back to demos" always goes to it, which ends the session and turns the camera off, and so does opening this page without a demo in the address. Each demo then does its own setup. Without the tag, the page shows its own list and keeps one calibration for all four demos.

The page also needs:

- HTTPS, and `Permissions-Policy: camera=(self)`.
- A content security policy that allows what the tracker needs. [`vite.config.ts`](vite.config.ts) has the one the dev server uses: scripts and connections from `blob:`, and `'wasm-unsafe-eval'`.
- `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, to let the tracker use four threads. Without them it still runs, at about half the speed. Send the embedder policy with the tracker's scripts (the `sdk/` folder) as well: a page with these headers will not start a worker whose script lacks it, so sending them on the page alone leaves the tracker without its worker.

Artwork and its provenance are listed in [CREDITS.md](CREDITS.md).
