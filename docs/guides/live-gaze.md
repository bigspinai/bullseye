# Guide: live gaze in your own game

This guide shows how to steer a game, or any interactive page, with live gaze. It walks through a complete, runnable example: **Look Where You're Going**, a [skate game](https://github.com/bigspinai/bullseye/tree/main/examples/look-where-youre-going) where the skater rides wherever you look. By the end you will know which BullsEye calls a game needs, in which order, and what to change to plug in your own game.

If you have not built the [quickstart](../quickstart.md) page yet, do that first. The terms used here (tracker, fit, accuracy check) are explained in [Concepts](../concepts.md).

## Run the example

The example lives in the BullsEye repository, not in the npm package. Clone the repository (a **checkout**: your own copy of its files), then run these from its folder with Node 22 or 24. `corepack` ships with Node and runs the repository's own package manager, pnpm:

```sh
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm demos
```

Open `http://localhost:5173/#/skate`, allow the camera, calibrate, and play. It shares a page with three other demos. That page's [README](https://github.com/bigspinai/bullseye/blob/main/examples/_demo-app/README.md) describes how they share one calibration.

## How the code is split

The page keeps BullsEye in **one place**, shared by all of its demos, and the game never touches it:

| File | What it does | Calls BullsEye? |
| --- | --- | --- |
| [`_demo-app/shared/camera-tracker.ts`](https://github.com/bigspinai/bullseye/blob/main/examples/_demo-app/shared/camera-tracker.ts) | Every BullsEye call the page makes: camera, calibration, accuracy check, live gaze, camera off. | Yes, and no demo does |
| [`look-where-youre-going/index.ts`](https://github.com/bigspinai/bullseye/blob/main/examples/look-where-youre-going/index.ts) | The game's screens, its speed check, and the one line that hands gaze to the game. | No |
| [`look-where-youre-going/game.js`](https://github.com/bigspinai/bullseye/blob/main/examples/look-where-youre-going/game.js) | The skate game itself. It has a `steerTo(x, y)` function and knows nothing about eye tracking. | No |

This split is the main idea to take away. Your game should take a screen position, the same way it would take a mouse position. The eye tracking code supplies that position.

## The six steps

These are the calls a gaze-steered game needs, in the order a session uses them, each as a small function you can copy into a file of your own. The page makes the same calls in `camera-tracker.ts`, wrapped so that four demos can share one camera and one calibration.

### 1. Open the camera

```js
export function openCamera({ accept, signal }) {
  return openTracker({ processing: 'live', accept, signal });
}
```

- `processing: 'live'` delivers each gaze estimate as soon as it is ready. A game needs that. (It is also the default.)
- `accept` is the rule the accuracy check in step 3 must pass. Without one, a check passes when all six dots were measured, which says nothing about accuracy. A game can be lenient; a study should not be.
- `signal` comes from an `AbortController` wired to your Stop button. Aborting it turns the camera off.

### 2. Wait for a face

```js
export function waitForFace(tracker, timeoutMs = 15000) {
  return new Promise(resolve => {
    const timer = setTimeout(() => finish(false), timeoutMs);
    const off = tracker.onSignal(frame => { if (frame.state === 'uncalibrated') finish(true); });
    void tracker.closed.then(() => finish(false));
    function finish(seen) { off(); clearTimeout(timer); resolve(seen); }
  });
}
```

The camera can start before the model finds a face, for example while the person is still sitting down. `onSignal` reports each frame's state without any gaze position. `'uncalibrated'` means "a usable face was found" (frames carry this state whether or not a fit exists; the position itself is never shown here). When no face appears within 15 seconds, show tips (more light, sit closer) instead of starting a calibration that would fail.

### 3. Calibrate, then check accuracy

```js
export async function calibrate(tracker, { preset, signal }) {
  try {
    const result = await tracker.calibrate({ preset, signal });
    if (result.status !== 'calibrated') return { ok: false, why: 'Calibration did not finish.' };
    const check = await tracker.validate(result.fit, { signal });
    if (check.interrupted || !check.accepted) return { ok: false, why: 'The accuracy check did not pass.' };
    return { ok: true, fit: result.fit };
  } catch (error) {
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError' || /^(Display or camera changed|Personal fit timed out)/.test(error?.message)) {
      return { ok: false, why: 'Calibration was cancelled or the window changed.' };
    }
    throw error;
  }
}
```

- `preset` sets the calibration length: `'quick'` (the demos' choice, to get people to a demo fast), `'standard'` or `'thorough'`.
- Calibration and the check can fail in ways the person can fix: they pressed **Cancel**, ran out of time (`TimeoutError`), or resized the window. The `catch` turns those into a normal "not ok" so your page can show tips and a **Try again** button. Anything else is a real error and is rethrown. The demos' "That did not work" screen also offers the game with the arrow keys.

### 4. Optional: check the speed

A game reacts to gaze, so stale gaze feels broken. Before play, the skate game measures live tracking for three seconds. With the tracker itself, count the frames and their delay:

```js
const delays = [];
const off = tracker.onFrame(frame => {
  if (frame.state === 'calibrated') delays.push(frame.availableAtMs - frame.capturedAtMs);
});
```

Once the accuracy check has passed, `onFrame` sees every frame, including missing ones. `capturedAtMs` is when the camera captured the frame and `availableAtMs` is when the estimate arrived, so the difference is the delay. Gaze readings per second and the median delay are what matter. The skate game does the same on the page's gaze stream (`speedCheck` in `look-where-youre-going/index.ts`), compares the two numbers with `speed: { seconds: 3, minGazeHz: 8, maxDelayMs: 200 }` in its `SETTINGS`, and offers keyboard play first below 8 readings per second or above 200 ms. These thresholds are the game's choices, not BullsEye requirements; tune them for yours.

### 5. Follow the gaze

```js
export async function followGaze(tracker, fit, onLook) {
  if (!tracker.tracking) await tracker.start(fit);
  const off = tracker.onGaze(sample => onLook(sample.x, sample.y, sample.capturedAtMs));
  return () => { off(); void tracker.stop(); };
}
```

`start(fit)` turns the stream on; `onGaze` registers the function that receives each sample. `sample.x` and `sample.y` are CSS pixels from the top-left of the window, the same as a mouse's `clientX` and `clientY`. The returned function stops following between rounds. `stop()` keeps the fit, so the next round can `start` again without recalibrating.

In the skate game this one line of `look-where-youre-going/index.ts` is the **handoff**, the only place gaze enters the game. Its `tracker` is the page's shared one, which reports each reading's capture time as `t`:

```js
stopFollowing = tracker.onGaze(sample => { if (sample.state === 'calibrated') game.steerTo(sample.x, sample.y, sample.t); });
```

### 6. Turn the camera off

```js
export async function closeCamera(tracker) {
  await tracker.dispose();
}
```

`dispose()` releases the camera and the model. Call it when the player presses Stop or leaves. The page keeps the camera on between its demos, so that one calibration serves all of them, and turns it off on **Stop camera** or when the tab is hidden.

## Smooth before you act

Webcam gaze is approximate and jittery: estimates scatter around where the person looks, and blinks drop frames. Never move something straight to each raw sample. The skate game **eases** toward the gaze point instead. In `game.js`, `steerTo` only sets a target, and every animation frame moves the skater part of the way there:

```js
const k = 1 - Math.exp(-follow * dt);
game.x = clampX(game.x + (clampX(game.target.x) - game.x) * k);
game.y = clampY(game.y + (clampY(game.target.y) - game.y) * k);
```

`dt` is the time since the last frame in seconds, and `follow` (6 by default, in the `SETTINGS` of `look-where-youre-going/index.ts`) is how fast the skater catches up. Lower values smooth more and ignore quick glances; higher values feel snappier but shakier. Because missing frames never call `steerTo`, the skater simply holds its last target during a blink.

Design for the error too:

- **Use large targets.** Don't make players hit small things with their eyes.
- **Keep a fallback.** The arrow keys always work in the skate game, and take over for 0.8 s after a key press.

## Handle resizes and a stopped camera

Two things can end gaze play without the player choosing to.

**The window was resized or moved.** A fit only works for the window it was made in (size, position, zoom), so BullsEye clears it and `tracker.fit` becomes `null`:

```js
export function stillCalibrated(tracker, fit) {
  return Boolean(tracker && fit && tracker.fit === fit);
}
```

Check this before play and on every `resize` event. The page then shows its calibration again; a game on its own could fall back to the keyboard.

**The camera stopped on its own,** most often because the tab was hidden. Switching tabs always turns the camera off:

```js
export function onCameraStopped(tracker, callback) {
  void tracker.closed.then(({ reason }) => callback(reason));
}
```

`reason` is `'hidden'`, `'camera-ended'`, `'aborted'`, `'disposed'` or `'failed'`. Say what happened and offer a way to start again, as the demos do.

## Adapt it to your own game

1. **Put the six steps above in one file of your own.** They have no game code in them.
2. **Give your game one function that takes a screen point,** like `steerTo(x, y)`. Make it work with the mouse first: if `mousemove` can drive it, gaze can.
3. **Write the handoff** to call your function. Keep the screens you need: the retry tips, the keyboard fallback and the Stop button. To add a demo to that page instead, where setup is already done for you, see its [README](https://github.com/bigspinai/bullseye/blob/main/examples/_demo-app/README.md).
4. **Smooth before you act,** and size targets for the error. Start with the easing above.
5. **Set a real `accept` rule** if accuracy matters, and keep the speed check for anything time-critical.

To steer a page that is not a canvas game, the same handoff works with any element. For example, to highlight whatever the person looks at:

```js
let current = null;
const stopFollowing = await followGaze(tracker, fit, (x, y) => {
  const next = document.elementFromPoint(x, y)?.closest('.choice') ?? null;
  if (next === current) return;
  current?.classList.remove('looked-at');
  next?.classList.add('looked-at');
  current = next;
});
```

## Next

- [Record a study](record-a-study.md) if you need a record of where people looked, rather than live control.
- [Concepts](../concepts.md) for live versus deferred processing and the accuracy check.
- Reference: [calibration and validation](../personal.md), the [personal gaze recipe](../recipes/personal.ts).
