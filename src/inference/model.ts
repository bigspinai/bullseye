import type { Versioned } from '../gaze.js';

/** Exact execution recipe and the independently versioned geometry contract. */
export interface ModelIdentity extends Versioned {
  readonly format: string;
  readonly manifestSha256: string;
  readonly calibrationSha256: string;
}
