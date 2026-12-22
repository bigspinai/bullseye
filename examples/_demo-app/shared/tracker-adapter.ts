// The one door between the demos and eye tracking. Demos import from here, never from
// the package, so a package update is a change to this folder and nothing else.
//
//   ?sim=1        simulator, as slow, late and noisy as the real tracker (the default simulator)
//   ?sim=ideal    simulator with perfect, instant gaze. For debugging only; never tune against it.
//   ?replay=<url> play back a recorded session from this site
//
// There is no fallback between modes: if the camera is refused the visitor is offered the
// simulator, and has to choose it.
import { createCameraTracker } from './camera-tracker';
export { openCamera } from './camera-tracker';
import { createReplay, loadRecording } from './recorder';
import { createSimulator } from './simulator';
import type { Tracker } from './types';

export type * from './types';
export { startRecording, saveRecording, createReplay, type Recording } from './recorder';

export type TrackerChoice = 'camera' | 'simulator' | 'simulator-ideal';

export function choiceFromUrl(search = location.search): TrackerChoice | { replay: string } | null {
  const params = new URLSearchParams(search);
  const replay = params.get('replay');
  if (replay) return { replay };
  const sim = params.get('sim');
  if (sim === 'ideal') return 'simulator-ideal';
  if (sim !== null && sim !== '0') return 'simulator';
  return null;
}

export async function createTracker(choice: TrackerChoice | { replay: string }): Promise<Tracker> {
  if (typeof choice === 'object') return createReplay(await loadRecording(choice.replay));
  if (choice === 'camera') return createCameraTracker();
  return createSimulator(choice === 'simulator-ideal' ? 'ideal' : 'realistic');
}
