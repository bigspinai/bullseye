// The real tracker: one camera stream feeding two loops.
//   getUserMedia ──┬── our fast face loop  → blink, head, eyes-moved (about 30 a second)
//                  └── the BullsEye package → calibrated gaze (a few a second, each late)
// This file and face-loop.ts are the only places that know about either library.
import type { FitRevision, LiveReading, LiveTracker } from '@bigspinai/bullseye';
import { Streams } from './emitter';
import { PackageBlinkDetector } from './blink-detector';
import { startFaceLoop, type FaceLoop } from './face-loop';
import { screenMm } from './head-geometry';
import { pageZoom } from './dom';
import { modelFolder, trackerFile } from './paths';
import type { CalibrationOutcome, GazeGap, StartOptions, Tracker, TrackerState, TrackerStats } from './types';

type Sdk = typeof import('@bigspinai/bullseye');
type Filters = typeof import('@bigspinai/bullseye/filters');
type LiveSession = LiveTracker & { readonly mode: 'live' };

const MODEL_FILES = ['layout', 'cnn', 'heads', 'prior', 'sgemm', 'landmarker', 'vision', 'loader', 'visionWasm', 'ort', 'ortWasm'];

// The package's documented route: its own module tree, served from the sdk/ folder and loaded at
// run time, so its workers resolve exactly as its tests expect. Types come from the npm package.
const loadSdk = (): Promise<Sdk> => import(/* @vite-ignore */ trackerFile('sdk/index.js'));
const loadFilters = (): Promise<Filters> => import(/* @vite-ignore */ trackerFile('sdk/filters/index.js'));

/** Fetch the model once behind our own progress bar, so the camera prompt comes after the wait. */
async function warmModel(signal: AbortSignal, progress: (done: number, total: number) => void): Promise<void> {
  let done = 0;
  await Promise.all(MODEL_FILES.map(async name => {
    const response = await fetch(trackerFile(`model/${name}`), { signal, credentials: 'same-origin', redirect: 'error' });
    if (!response.ok) throw new Error(`Tracker file "${name}" is missing (${response.status}). In the examples folder run: pnpm assets`);
    await response.arrayBuffer();
    progress(++done, MODEL_FILES.length);
  }));
}

/**
 * Developer aid, localhost only: `?fakecam=<image path>` feeds a still picture in place of the
 * camera, so the whole camera path can be exercised where a real camera is blocked.
 * The badge says so. A still cannot blink or move, and nothing here invents a gaze point.
 */
async function fakeCamera(src: string): Promise<MediaStream> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const g = canvas.getContext('2d')!;
  const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
  const still = canvas.captureStream(30);
  let frame = 0;
  const draw = () => {
    if (still.getTracks().every(track => track.readyState === 'ended')) return;
    const dx = Math.sin(frame++ / 20) * 4;
    g.drawImage(image, (canvas.width - image.width * scale) / 2 + dx, (canvas.height - image.height * scale) / 2,
      image.width * scale, image.height * scale);
    setTimeout(draw, 1000 / 30);
  };
  draw();
  return still;
}

const fakeSource = (): string | null =>
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ? new URLSearchParams(location.search).get('fakecam') : null;

/** Turns the camera on. Whoever calls it has to stop the stream, or hand it to a tracker's start(). */
export async function openCamera(): Promise<MediaStream> {
  const fake = fakeSource();
  if (fake) return fakeCamera(fake);
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    // The same request the package makes when it opens the camera itself.
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
  });
}

const GAP_REASONS: Record<string, GazeGap['reason']> = {
  blink: 'blink', 'no-face': 'no-face', stale: 'stale', 'low-quality': 'low-quality',
};

export function createCameraTracker(): Tracker {
  const streams = new Streams();
  let state: TrackerState = 'idle';
  let endedBecause: string | null = null;
  let life: AbortController | null = null;
  let stream: MediaStream | null = null;
  let faceLoop: FaceLoop | null = null;
  let session: LiveSession | null = null;
  let sessionReady: Promise<LiveSession> | null = null;
  let filters: Filters | null = null;
  let fit: FitRevision | null = null;
  let smooth: ReturnType<Filters['causalFilter']> | null = null;
  let blinkSource: 'face' | 'package' | null = null;
  const packageBlinks = new PackageBlinkDetector();
  let accuracy: { median: number; worst: number } | null = null;
  let screen_ = screenMm(14, screen.width, screen.height);
  let calibrating: Promise<CalibrationOutcome> | null = null;
  let sdkVersion: string | null = null;
  const fake = fakeSource();

  const setState = (next: TrackerState) => {
    if (next === state) return;
    state = next;
    streams.state.emit(next);
  };

  function end(reason: string) {
    if (state === 'ended' || state === 'idle') return;
    endedBecause = reason;
    life?.abort();
    life = null;
    faceLoop?.stop();
    faceLoop = null;
    void session?.dispose().catch(() => undefined);
    session = null;
    sessionReady = null;
    // The stream is ours (host-owned), so turning the camera off is our job.
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    fit = null;
    smooth = null;
    accuracy = null;
    setState('ended');
  }

  /** The package discards a fit when the window is resized, moved, zoomed or changes fullscreen. */
  function checkFitStillValid() {
    if (fit && session && session.fit !== fit) {
      fit = null;
      smooth = null;
      accuracy = null;
      if (state === 'tracking') setState('ready');
    }
  }

  function onReading(reading: LiveReading) {
    const now = performance.now();
    streams.reading.emit({
      t: reading.capturedAtMs,
      availableAt: reading.availableAtMs,
      state: reading.state,
      reason: reading.state === 'missing' ? reading.reason : null,
      eyes: reading.eyes,
      distanceMm: reading.pose?.distanceMm ?? null,
      lateralMm: reading.pose?.lateralMm ?? null,
    });
    if (blinkSource === 'package') {
      const event = packageBlinks.push({ t: reading.capturedAtMs, state: reading.state, reason: reading.state === 'missing' ? reading.reason : null, eyes: reading.eyes });
      if (event) streams.blink.emit(event);
    }
    let fixation: number | undefined;
    if (fit && smooth && reading.state !== 'provisional') {
      try {
        fixation = smooth(reading)?.fixationProbability;
      } catch {
        // The filter insists on ordered readings from one fit; start it again rather than guess.
        smooth = filters?.causalFilter(fit) ?? null;
      }
    }
    if (reading.state === 'missing') {
      streams.gap.emit({ t: reading.capturedAtMs, reason: GAP_REASONS[reading.reason] ?? 'other' });
    } else {
      // Positions are passed on exactly as measured: unclipped, and never filled in when missing.
      streams.gaze.emit({
        x: reading.x, y: reading.y, t: reading.capturedAtMs, ageMs: now - reading.capturedAtMs,
        state: reading.state, ...(fixation !== undefined && { fixation }),
      });
    }
  }

  async function openPackage(signal: AbortSignal, media: MediaStream, options: StartOptions): Promise<LiveSession> {
    const [sdk, f] = await Promise.all([loadSdk(), loadFilters()]);
    filters = f;
    sdkVersion = sdk.sdkVersion;
    const opened = await sdk.openTracker({
      camera: { ownership: 'host', stream: media },
      display: {
        source: options.diagonalInches ? 'measured' : 'estimated',
        widthMm: screen_.widthMm, heightMm: screen_.heightMm, cameraPosition: 'top-center',
      },
      signal,
      assets: modelFolder(),
      onStage: stage => options.onProgress?.(stage === 'loading' ? 'Checking the tracker files' : 'Starting the tracker'),
      onAssetProgress: (done, total) => options.onProgress?.('Checking the tracker files', done, total),
    });
    opened.onFrame(onReading);
    void opened.closed.then(({ reason, error }) => {
      if (session !== opened) return;
      end(reason === 'hidden' ? 'The tab was hidden, so the camera was turned off.'
        : reason === 'camera-ended' ? 'The camera stopped.'
        : reason === 'failed' ? `The tracker stopped: ${error?.message ?? 'unknown error'}`
        : 'The camera is off.');
    });
    session = opened;
    return opened;
  }

  const stats = (): TrackerStats => {
    const s = session?.stats();
    const settings = stream?.getVideoTracks()[0]?.getSettings();
    return {
      isolated: globalThis.crossOriginIsolated === true,
      cpuThreads: s?.cpuThreads ?? null,
      processed: s?.processed ?? null,
      points: s?.points ?? null,
      busyDrops: s?.busyDrops ?? null,
      faceFrames: faceLoop?.frames() ?? null,
      faceInferMs: faceLoop ? faceLoop.inferMs() : null,
      faceClock: faceLoop?.clock() ?? null,
      video: settings ? { width: settings.width ?? 0, height: settings.height ?? 0, frameRate: settings.frameRate ?? null } : null,
      packageVersion: sdkVersion,
      lids: faceLoop?.lids() ?? null,
      blinkSource: life ? blinkSource : null,
    };
  };

  return {
    kind: 'camera',
    label: fake ? 'Test picture in place of the camera (developer mode)' : 'Camera on, processed on this device',
    state: () => state,
    endedBecause: () => endedBecause,

    async start(options: StartOptions = {}) {
      if (life) return;
      const loops = options.loops ?? 'both';
      // Blinks: the face loop unless told otherwise; with no face loop, or no tracker, there is only one choice.
      const asked = options.blinks ?? (new URLSearchParams(location.search).get('blinks') === 'package' ? 'package' : 'face');
      blinkSource = loops === 'gaze' ? 'package' : loops === 'face' ? 'face' : asked;
      const controller = (life = new AbortController());
      const { signal } = controller;
      // Held from here, so a failed load or Stop also turns off a camera that came with the call.
      stream = options.stream ?? null;
      endedBecause = null;
      setState('starting');
      const watch = (media: MediaStream) => {
        stream = media;
        media.getVideoTracks()[0]?.addEventListener('ended', () => end('The camera stopped.'), { signal });
        if (media.getVideoTracks()[0]?.readyState === 'ended') end('The camera stopped.');
      };
      const endIfHidden = () => {
        if (document.hidden) end('The tab was hidden, so the camera was turned off.');
      };
      try {
        if (options.stream) {
          // The camera is already on, so it is watched through the model's download too.
          watch(options.stream);
          document.addEventListener('visibilitychange', endIfHidden, { signal });
          endIfHidden();
          signal.throwIfAborted();
        }
        if (options.diagonalInches) screen_ = screenMm(options.diagonalInches, screen.width, screen.height);
        if (loops !== 'face') {
          options.onProgress?.('Loading the eye tracker (about 61 MB, once)', 0, MODEL_FILES.length);
          await warmModel(signal, (done, total) => options.onProgress?.('Loading the eye tracker (about 61 MB, once)', done, total));
        }
        if (!stream) options.onProgress?.('Waiting for the camera');
        const media = stream ?? await openCamera();
        if (signal.aborted) {
          media.getTracks().forEach(track => track.stop());
          return;
        }
        if (media !== options.stream) watch(media);
        window.addEventListener('resize', () => setTimeout(checkFitStillValid, 50), { signal });
        document.addEventListener('fullscreenchange', () => setTimeout(checkFitStillValid, 50), { signal });
        // The package closes itself when the tab is hidden; without it, we do the same.
        // Registering the same listener twice changes nothing.
        document.addEventListener('visibilitychange', endIfHidden, { signal });

        if (loops !== 'gaze') {
          options.onProgress?.('Starting the face loop');
          faceLoop = await startFaceLoop(media, streams, { screenHeightMm: screen_.heightMm }, blinkSource === 'face');
          if (signal.aborted) return;
          setState('ready');
        }
        if (loops !== 'face') {
          sessionReady = openPackage(signal, media, options);
          await sessionReady;
          if (signal.aborted) return;
          setState('ready');
        }
      } catch (error) {
        if (life === controller) {
          const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'NotFoundError');
          end(denied ? 'The camera is not available here. Nothing was turned on.' : `Could not start: ${(error as Error).message}`);
        }
        throw error;
      }
    },

    stop() {
      end('The camera is off. Nothing was saved or sent.');
    },

    calibrate(): Promise<CalibrationOutcome> {
      // A second call while the dots are up joins the first. Started again, the package refuses
      // ("Finish the current activity…") and the failure would be reported as if the run had failed.
      return (calibrating ??= (async (): Promise<CalibrationOutcome> => {
      if (!sessionReady || !life) return { ok: false, step: 'calibrate', reason: 'The eye tracker is not running.' };
      const tracker = await sessionReady;
      const before = state;
      setState('calibrating');
      faceLoop?.rest(true);
      try {
        if (tracker.tracking) await tracker.stop();
        const result = await tracker.calibrate({ preset: 'quick', signal: life.signal });
        if (result.status !== 'calibrated') {
          setState(before === 'tracking' ? 'ready' : before);
          return { ok: false, step: 'calibrate', reason: result.reason.code === 'aborted' ? 'Calibration was cancelled.' : 'Not enough clear readings. Check the light and try again.' };
        }
        const check = await tracker.validate(result.fit, { signal: life.signal });
        if (!check.accepted || check.accuracy.status !== 'measured') {
          setState('ready');
          return { ok: false, step: 'check', reason: check.interrupted ? 'The check was interrupted.' : 'Some dots could not be measured. Try again.' };
        }
        fit = result.fit;
        smooth = filters?.causalFilter(fit) ?? null;
        accuracy = { median: check.accuracy.cssPx.median, worst: check.accuracy.cssPx.p90 };
        await tracker.start(fit);
        setState('tracking');
        return { ok: true, medianPx: accuracy.median, worstPx: accuracy.worst };
      } catch (error) {
        if (state === 'calibrating') setState('ready');
        return { ok: false, step: 'calibrate', reason: (error as Error).message };
      }
      })().finally(() => { calibrating = null; faceLoop?.rest(false); }));
    },

    ...streams.api,
    accuracyPx: () => accuracy?.median ?? null,
    worstPx: () => accuracy?.worst ?? null,
    // screen.width is in pixels at 100% zoom; a zoomed page has more (or fewer) CSS pixels to the millimetre.
    pxPerMm: () => screen.width / pageZoom() / screen_.widthMm,
    stats,
  };
}
