/** Opt-in integration boundary. This module contains no Glint implementation or art. */
import type { GameRunner } from '../src/calibration/types.js';
import type { GameRequirements } from './config.js';

export const glintRequirements = Object.freeze({
  // Classic can use scheduled targets without a live estimate.
  classic: Object.freeze({ feedback: 'none', headPose: false }),
  // Current Labyrinth uses distance gates as well as motion correlation.
  labyrinth: Object.freeze({ feedback: 'position', headPose: true }),
} as const satisfies Record<string, GameRequirements>);

export type GlintMode = keyof typeof glintRequirements;

/** Bind a separately loaded runner; the version must identify the actual game build. */
export function defineGlintGame(mode: GlintMode, version: string, run: GameRunner) {
  if (!Object.hasOwn(glintRequirements, mode)) throw new TypeError('Unknown Glint mode');
  return Object.freeze({ id: `glint/${mode}`, version, requirements: glintRequirements[mode], run });
}
