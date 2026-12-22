// The setup card's camera check: the visitor's own picture with an oval to sit in, and the light.
// The picture is shown and dropped. Play hands the open stream to the tracker.
import { h } from '../dom';
import { openCamera } from '../tracker-adapter';

const HIDDEN = 'The tab was hidden, so the camera was turned off.';
const LIGHT_CHECK_MS = 450;
const TOO_DARK = 45;
const TOO_BRIGHT = 225;

export interface CameraPreview {
  element: HTMLElement;
  /** Hands over the open stream, which the caller then has to stop. Null when there is none. */
  take(): MediaStream | null;
  stop(): void;
}

export interface PreviewEvents {
  onReady(): void;
  /** The camera was refused, was not found, or went away. */
  onLost(reason: string): void;
}

function check(text: string) {
  const label = h('span', {}, text);
  const element = h('div', { class: 'chk' }, h('span', { class: 'dot' }), label);
  return { element, set(state: 'ok' | 'warn' | 'bad', next: string) { element.className = `chk ${state}`; label.textContent = next; } };
}

/** With `open` false the camera stays off: after a stop or a failure, only a click turns it on again. */
export function cameraPreview(open: boolean, { onReady, onLost }: PreviewEvents): CameraPreview {
  const video = h('video', { muted: true, playsinline: true });
  video.muted = true;
  const camera = check('Starting the camera');
  const light = check('Checking the light');
  const local = check('Runs on this device. No video is sent.');
  local.element.className = 'chk ok';
  const element = h('div', { class: 'preview-row' },
    h('div', { class: 'preview-box' }, video, h('div', { class: 'preview-oval' })),
    h('div', { class: 'checks' }, camera.element, light.element, local.element));

  const probe = h('canvas', { width: 64, height: 48 }).getContext('2d', { willReadFrequently: true });
  let stream: MediaStream | null = null;
  let timer = 0;
  let over = false;

  function release(): MediaStream | null {
    over = true;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onHidden);
    video.srcObject = null;
    const held = stream;
    stream = null;
    return held;
  }
  const stop = () => release()?.getTracks().forEach(track => track.stop());

  function showOff() {
    camera.set('bad', 'Camera off');
    light.set('bad', 'Light not checked');
  }
  function lose(reason: string) {
    if (over) return;
    stop();
    showOff();
    onLost(reason);
  }
  function onHidden() {
    if (document.hidden) lose(HIDDEN);
  }

  function checkLight() {
    // The visitor can leave by the address alone, which takes the card off the page.
    if (!element.isConnected) return stop();
    if (!probe || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    probe.drawImage(video, 0, 0, 64, 48);
    const { data } = probe.getImageData(16, 10, 32, 28);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
    const level = sum / (data.length / 4);
    if (level < TOO_DARK) light.set('warn', 'A bit dim. More light helps.');
    else if (level > TOO_BRIGHT) light.set('warn', 'Too bright. Turn away from the light.');
    else light.set('ok', 'Good light');
  }

  if (!open) {
    showOff();
    return { element, take: release, stop };
  }
  document.addEventListener('visibilitychange', onHidden);
  openCamera().then(async opened => {
    if (over || !element.isConnected) {
      opened.getTracks().forEach(track => track.stop());
      stop();
      return;
    }
    stream = opened;
    if (document.hidden) return lose(HIDDEN);
    opened.getVideoTracks()[0]?.addEventListener('ended', () => lose('The camera stopped.'));
    video.srcObject = opened;
    await video.play().catch(() => undefined);
    if (over) return;
    camera.set('ok', 'Camera ready');
    timer = window.setInterval(checkLight, LIGHT_CHECK_MS);
    checkLight();
    onReady();
  }, () => lose('This page could not use the camera. Allow it in the address bar, or connect a webcam.'));

  return { element, take: release, stop };
}
