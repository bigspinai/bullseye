// Every BullsEye call in this example lives in this file, in the order a session
// uses them. main.js runs the screens; reveal.js never imports BullsEye.
import { openTracker } from '@bigspinai/bullseye';

// 1. Open the camera and load the model. Video never leaves the browser.
//    `accept` decides whether an accuracy check in step 4 passes.
export function openCamera({ accept, signal }) {
  return openTracker({ processing: 'live', accept, signal });
}

// 2. Watch the head while the participant gets ready. `pose` has yaw, pitch and
//    roll in degrees, and distance and sideways shift in millimetres.
export function watchFace(tracker, onPose) {
  return tracker.onSignal(frame => {
    if (frame.state === 'uncalibrated' && frame.pose) onPose(frame.pose);
  });
}

// 3. Calibrate with BullsEye's default calibration: five dots with the 'quick' preset.
export async function calibrate(tracker, { preset, signal }) {
  try {
    const result = await tracker.calibrate({ preset, signal });
    if (result.status === 'calibrated') return { ok: true, fit: result.fit };
    return { ok: false, why: result.reason?.code === 'aborted' ? 'cancelled' : 'failed' };
  } catch (error) {
    return { ok: false, why: whyStopped(error) };
  }
}

// 4. Check accuracy on six dots the calibration never used. Called twice: head straight,
//    then tilted. Only a passed check lets step 5 record gaze.
export async function checkAccuracy(tracker, fit, { signal }) {
  try {
    const check = await tracker.validate(fit, { signal });
    const medianPx = !check.interrupted && check.accuracy.status === 'measured' ? check.accuracy.cssPx.median : null;
    return { ok: check.accepted, why: check.interrupted ? 'interrupted' : 'failed', medianPx };
  } catch (error) {
    return { ok: false, why: whyStopped(error), medianPx: null };
  }
}

// 5. Record gaze while a photo is on screen. Samples come back in the photo's own
//    pixels (`targetWidth`), with `t` in ms since recording began. An interrupted
//    recording keeps the samples from before the interruption.
export function recordPhoto(tracker, fit, { img, widthPx, signal }) {
  const recording = tracker.record(fit, { element: img, targetWidth: widthPx, signal });
  return {
    async finish() {
      const data = await recording.finish();
      return { complete: data.status === 'complete', samples: data.samples };
    },
  };
}

// Leaving full screen, resizing or zooming invalidates the calibration; BullsEye then clears `tracker.fit`.
export function stillCalibrated(tracker, fit) {
  return Boolean(tracker && fit && tracker.fit === fit);
}

// The camera can stop on its own: a hidden tab always stops it.
export function onCameraStopped(tracker, callback) {
  void tracker.closed.then(({ reason }) => callback(reason));
}

// 6. Turn the camera off and free the model.
export async function closeCamera(tracker) {
  await tracker.dispose();
}

// Every failure becomes a reason the page can show, so no error leaves a blank screen.
function whyStopped(error) {
  if (/^(Display or camera changed|Personal fit timed out|Expected the current personal fit)/.test(error?.message ?? '')) return 'window-changed';
  if (error?.name === 'AbortError') return 'cancelled';
  if (error?.name === 'TimeoutError') return 'timeout';
  console.warn(error);
  return 'error';
}
