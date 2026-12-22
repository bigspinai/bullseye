import type { NonEmpty } from './gaze.js';

/** The host gives consent before creation. The SDK never asks for microphone access. */
export type CameraInput =
  | { readonly ownership: 'sdk'; readonly constraints?: MediaTrackConstraints; readonly stream?: never }
  | { readonly ownership: 'host'; readonly stream: MediaStream; readonly constraints?: never };

/** Applies to the SDK, not data independently recorded by the host application. */
export interface PrivacyPolicy {
  readonly inference: 'on-device';
  readonly cameraFrames: 'memory-only';
  readonly telemetry: 'off';
  readonly profiles: 'off' | 'local-opt-in';
  readonly replay: 'off' | 'session-memory';
  readonly assets: 'offline' | 'same-origin' | { readonly allowedOrigins: NonEmpty<string> };
}

export const defaultPrivacy = Object.freeze({
  inference: 'on-device',
  cameraFrames: 'memory-only',
  telemetry: 'off',
  profiles: 'off',
  replay: 'off',
  assets: 'same-origin',
} as const satisfies PrivacyPolicy);

export type Failure = { readonly code: 'aborted' | 'insufficient-evidence' };

export interface Disposable {
  /** Idempotent, terminal. Cancel pending work, detach listeners and erase transient state. */
  readonly dispose: () => Promise<void>;
}
