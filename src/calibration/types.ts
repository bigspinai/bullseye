import type { Clock, LiveFrame, NonEmpty, Source, Subscribe, TargetPoint, Versioned, Viewport } from '../gaze.js';

export type CalibrationPreset = 'quick' | 'standard' | 'thorough';

/** Half-open display interval [fromMs, untilMs). Align on capture, not delivery. */
export interface CaptureWindow {
  readonly geometryId: string;
  readonly fromMs: number;
  readonly untilMs: number;
}

export type Target = { readonly kind: 'stationary'; readonly point: TargetPoint };

interface DisplayedTarget extends CaptureWindow {
  readonly purpose: 'calibration';
  readonly targetId: string;
  readonly target: Target;
}

/** A candidate for fitting, never proof of fixation. A gaze-selected object alone is not evidence. */
export type CalibrationObservation = DisplayedTarget &
  (
    | { readonly evidence: { readonly kind: 'scheduled' } }
    | { readonly evidence: { readonly kind: 'click' | 'correct-response'; readonly responseAtMs: number } }
  );

export type RejectedObservation = DisplayedTarget & {
  readonly evidence: {
    readonly kind: 'rejected';
    readonly reason: 'ambiguous' | 'incorrect' | 'signal-lost' | 'timeout' | 'skipped';
  };
};

/** Calibration games see readiness, never a prediction to use as a label. */
export interface GameRequirements {
  readonly feedback: 'none';
  readonly headPose: boolean;
}

export interface GameSpec extends Versioned {
  readonly requirements: GameRequirements;
}

/** The game gets no camera, model, features, fit command, stored profile or validation labels. */
export interface GameContext {
  readonly mount: HTMLElement;
  readonly clock: Clock;
  readonly viewport: Viewport;
  readonly signal: AbortSignal;
  readonly preset: CalibrationPreset;
  readonly budgetMs: number;
  readonly onFrame: Subscribe<LiveFrame<Source>>;
  readonly submit: (event: CalibrationObservation | RejectedObservation) => void;
  readonly requestStop: () => void;
}

export type GameEnd = 'completed' | 'cancelled' | 'budget-exhausted' | 'needs-assistance';
export type GameRunner = (context: GameContext) => Promise<GameEnd>;

export interface CalibrationGame extends GameSpec {
  /** Resolve only after unmounting and unsubscribing, including on abort. */
  readonly run: GameRunner;
}

/** Effective settings are recorded, not just a preset whose meaning can change. */
export interface CalibrationPlan {
  readonly method: 'hierbayes';
  readonly personalization: 'none';
  readonly game: GameSpec;
  readonly preset: CalibrationPreset;
  readonly budgetMs: number;
  readonly activities: NonEmpty<{ readonly id: string; readonly targetCount: number }>;
}
