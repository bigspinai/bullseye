import type { CameraInput } from '../lifecycle.js';

/** Trusted session boundary. Backends borrow this video track, never the release operation. */
export interface CameraLease {
  readonly ownership: CameraInput['ownership'];
  readonly video: MediaStreamTrack;
  readonly release: () => void;
}

export type OpenCamera = (request: {
  readonly video: true | MediaTrackConstraints;
  readonly audio: false;
}) => Promise<MediaStream>;

/**
 * Use a session-lifetime signal, not a single game's signal. getUserMedia cannot be
 * cancelled: reject promptly on abort and still release a late camera grant.
 */
export function acquireCamera(input: CameraInput, open: OpenCamera, signal: AbortSignal): Promise<CameraLease> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    // Use the same ownership decision for acquisition, cleanup and the lease, even if
    // the host reuses its options object while the permission prompt is open.
    const { ownership } = input;
    if (
      (ownership !== 'sdk' && ownership !== 'host') ||
      (ownership === 'sdk' && 'stream' in input) ||
      (ownership === 'host' && (!input.stream || 'constraints' in input))
    ) {
      throw new TypeError('Expected either an SDK camera request or a borrowed host stream');
    }
    const owned = ownership === 'sdk';
    // Snapshot only tracks granted to us. A MediaStream is mutable: a removed
    // camera still needs stopping, and newly added host tracks do not belong to us.
    let grantedTracks: MediaStreamTrack[] = [];
    let released = false;

    function release() {
      if (released) return;
      released = true;
      signal.removeEventListener('abort', abort);
      for (const track of grantedTracks) track.stop();
      grantedTracks = [];
    }

    function abort() {
      release();
      reject(signal.reason);
    }

    signal.addEventListener('abort', abort, { once: true });
    async function attach() {
      const granted =
        ownership === 'host' ? input.stream : await open({ video: input.constraints ?? true, audio: false });
      if (released) {
        if (owned) granted.getTracks().forEach((track) => track.stop());
        return;
      }
      if (owned) grantedTracks = [...granted.getTracks()];
      const video = granted.getVideoTracks().find((track) => track.readyState === 'live');
      if (!video) throw new DOMException('No live video track', 'NotFoundError');
      resolve({ ownership, video, release });
    }
    attach().catch((error) => {
      release();
      reject(error);
    });
  });
}
