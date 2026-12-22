// The one setup flow every demo shares: choose camera or simulator, load, calibrate, check.
// With the camera it takes about 20 seconds after the model has loaded (5 dots, then a
// mandatory six-dot check). Privacy and camera-off wording follows the study examples.
import { h, isMac, urlFlag, zoomNote } from '../dom';
import { guessDiagonalInches } from '../head-geometry';
import type { Session } from '../session';
import { choiceFromUrl, type CalibrationOutcome, type Tracker } from '../tracker-adapter';
import { cameraPreview } from './camera-preview';

const PRIVACY = 'The video stays in this browser and is never recorded or sent anywhere.';

export interface SetupOptions {
  /** False for demos that only need head and blink: no dots to follow. */
  needGaze: boolean;
  title: string;
  /**
   * Set with needGaze true for a demo that still works without gaze: when calibration fails,
   * a button with this label lets the visitor carry on without it.
   */
  fallback?: string;
}

/**
 * Shows the setup card inside `host` and resolves true once the tracker is in the state
 * the demo needs, or false if the visitor backed out.
 */
export function runSetup(host: HTMLElement, session: Session, options: SetupOptions): Promise<boolean> {
  return new Promise(resolve => {
    const card = h('div', { class: 'card narrow' });
    host.replaceChildren(card);
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    const ready = (tracker: Tracker) =>
      options.needGaze ? tracker.state() === 'tracking' : tracker.state() === 'ready' || tracker.state() === 'tracking';

    function show(title: string, ...body: (Node | string | null)[]) {
      card.replaceChildren(
        h('p', { class: 'card-eyebrow' }, 'BullsEye demo'),
        h('h1', {}, title), ...body.filter(part => part !== null));
    }
    /** ?nocal=1, for trying a demo without gaze in the simulator. It never skips calibration a demo cannot do without. */
    const gazeSkipped = () => urlFlag('nocal') !== null && (!options.needGaze || options.fallback !== undefined);

    /** With a message, the camera has just stopped or failed: it stays off until the visitor asks for it. */
    function chooseScreen(message?: string) {
      // The screen's size is guessed, not asked for: a Mac's resolution gives its model away, and for
      // the rest the default is what the tracker would assume anyway. The field is one click away.
      const guess = guessDiagonalInches(screen.width, screen.height, isMac());
      const diagonal = h('input', { class: 'field', type: 'number', min: 10, max: 40, step: 0.1, value: guess.inches, id: 'diagonal' });
      const sizeField = h('span', {}, h('label', { for: 'diagonal' }, 'Screen size, corner to corner, in inches: '), diagonal);
      sizeField.hidden = true;
      const sizeGuess = h('span', {},
        guess.known ? `Screen: ${guess.inches} inches, going by its resolution. ` : `Screen size taken as ${guess.inches} inches. `,
        h('button', { class: 'linklike', type: 'button', onclick: () => { sizeGuess.hidden = true; sizeField.hidden = false; diagonal.focus(); diagonal.select(); } }, 'Not right?'));
      // A recognised screen or a typed size is passed on as known; the bare default is left for the tracker to assume.
      const chosenInches = () => (sizeField.hidden ? (guess.known ? guess.inches : undefined) : Number(diagonal.value) || undefined);
      const problem = h('p', { role: 'alert' }, message);
      problem.hidden = !message;
      const hint = h('span', { class: 'note', role: 'status' }, 'Waiting for the camera');
      const play = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Play');
      const offerRetry = () => {
        play.disabled = false;
        play.textContent = 'Try again';
        hint.textContent = '';
        play.onclick = () => chooseScreen();
      };
      if (message) offerRetry();
      const preview = cameraPreview(!message, {
        onReady() {
          play.disabled = false;
          hint.textContent = 'Center your face in the oval, then click Play';
          play.onclick = () => void startCamera(chosenInches(), preview.take());
        },
        onLost(reason) {
          problem.hidden = false;
          problem.textContent = reason;
          offerRetry();
        },
      });
      show(
        options.title,
        problem,
        h('p', {}, options.needGaze
          ? 'Center your face in the oval below. This demo follows your eyes, so you first look at 5 dots, then at 6 more to check the result. It takes about 20 seconds. '
          : 'Center your face in the oval below. This demo follows your head and starts in a few seconds. ', h('b', {}, PRIVACY)),
        preview.element,
        zoomNote(),
        h('div', { class: 'row' }, play, hint),
        h('p', { class: 'note screen-size' }, options.needGaze ? 'The page goes full screen while you set up. ' : null, sizeGuess, sizeField),
        h('p', { class: 'note' },
          h('button', { class: 'linklike', type: 'button', title: 'Your mouse stands in for your eyes', onclick: () => { preview.stop(); void startSimulator(); } }, 'Use the simulator instead')),
      );
    }

    function progressScreen() {
      const label = h('p', {}, 'Starting');
      const bar = h('div');
      show(options.title, label, h('div', { class: 'progress' }, bar),
        h('p', { class: 'note' }, 'Nothing is sent anywhere.'));
      return (stage: string, done?: number, total?: number) => {
        label.textContent = total ? `${stage}: ${done} of ${total}` : stage;
        bar.style.width = total ? `${Math.round(((done ?? 0) / total) * 100)}%` : '100%';
      };
    }

    // Full screen comes first: entering or leaving it later would discard the fit.
    async function goFullScreen() {
      if (!options.needGaze || document.fullscreenElement || urlFlag('nofullscreen') !== null) return;
      try {
        await document.documentElement.requestFullscreen();
        await new Promise(r => setTimeout(r, 400));
      } catch { /* Not allowed here; carry on in the window and say so in the result. */ }
    }

    /** The camera is already on (a head-only demo was running) and this part needs the eyes too. */
    function addGazeScreen(tracker: Tracker) {
      show(
        options.title,
        h('p', {}, 'This part follows your eyes. It takes about 20 seconds: you look at 5 dots, then at 6 more to check the result.'),
        h('p', { class: 'note' }, 'The page goes full screen first, because resizing the window afterwards undoes the calibration.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', type: 'button', onclick: () => void goFullScreen().then(() => calibrateOrFinish(tracker)) }, 'Show the dots')),
      );
    }

    async function startCamera(diagonalInches: number | undefined, stream: MediaStream | null) {
      await goFullScreen();
      // The visitor can leave while the window changes size.
      if (!card.isConnected) return stream?.getTracks().forEach(track => track.stop());
      const onProgress = progressScreen();
      try {
        const tracker = await session.choose('camera');
        await tracker.start({ onProgress, ...(diagonalInches && { diagonalInches }), ...(stream && { stream }) });
        if (settled) return;
        if (tracker.state() === 'ended') throw new Error('The camera stopped while the tracker was starting.');
        await calibrateOrFinish(tracker);
      } catch {
        if (settled || !card.isConnected) return;
        const reason = session.tracker?.endedBecause() ?? 'The camera could not be started.';
        session.clear();
        chooseScreen(`${reason} You can try again, or use the simulator.`);
      }
    }

    async function startSimulator() {
      const tracker = await session.choose(choiceFromUrl() === 'simulator-ideal' ? 'simulator-ideal' : 'simulator');
      await tracker.start();
      // ?nocal=1 leaves the simulator uncalibrated where a demo can run without gaze, to try that path.
      if (!gazeSkipped()) await tracker.calibrate();
      finish(true);
    }

    async function calibrateOrFinish(tracker: Tracker) {
      if (ready(tracker)) return finish(true);
      if (!options.needGaze) return finish(true);
      show(options.title, h('p', {}, 'Follow each dot with your eyes and keep your head still.'));
      const outcome = await tracker.calibrate();
      if (settled) return;
      resultScreen(tracker, outcome);
    }

    function resultScreen(tracker: Tracker, outcome: CalibrationOutcome) {
      if (outcome.ok) {
        show(
          'Calibrated',
          h('p', {}, `On the six check dots the tracker was off by ${Math.round(outcome.medianPx)} px in the middle case and ${Math.round(outcome.worstPx)} px on the worst dot.`),
          h('p', { class: 'note' }, document.fullscreenElement
            ? 'Stay in full screen: leaving it, or switching tabs, means calibrating again.'
            : 'Keep this window as it is: resizing it, or switching tabs, means calibrating again.'),
          h('div', { class: 'row' },
            h('button', { class: 'btn primary', type: 'button', onclick: () => finish(true) }, 'Continue'),
            h('button', { class: 'btn', type: 'button', onclick: () => void calibrateOrFinish(tracker) }, 'Calibrate again')),
        );
      } else {
        show(
          'That did not work',
          h('p', {}, outcome.reason),
          h('p', { class: 'note' }, 'Even light on your face, the camera above the screen, and a still head all help.'),
          h('div', { class: 'row' },
            h('button', { class: 'btn primary', type: 'button', onclick: () => void calibrateOrFinish(tracker) }, 'Try again'),
            options.fallback ? h('button', { class: 'btn', type: 'button', onclick: () => finish(true) }, options.fallback) : null,
            h('button', { class: 'btn', type: 'button', onclick: () => void startSimulator() }, 'Use the simulator instead')),
        );
      }
    }

    // Entry: reuse a running session, honour ?sim=, otherwise ask.
    const existing = session.tracker;
    const fromUrl = choiceFromUrl();
    if (existing && session.running) {
      if (ready(existing)) finish(true);
      else if (existing.kind === 'simulator') void (gazeSkipped() ? Promise.resolve() : existing.calibrate()).then(() => finish(true));
      else if (existing.kind === 'camera' && !document.fullscreenElement && urlFlag('nofullscreen') === null) addGazeScreen(existing);
      else void calibrateOrFinish(existing);
    } else if (fromUrl && typeof fromUrl === 'string' && fromUrl !== 'camera') {
      void startSimulator();
    } else if (fromUrl && typeof fromUrl === 'object') {
      void session.choose(fromUrl).then(async tracker => {
        await tracker.start();
        finish(true);
      });
    } else {
      chooseScreen();
    }
  });
}
