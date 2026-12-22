/** Compatibility boundary for existing study protocols. Preserve
 * their units, sign convention and sampling cadence; the general SDK uses
 * captured viewport transforms and does not inherit these study defaults. */
export type PostureThresholds = { deltaZMm: number; deltaYawDeg: number; deltaRollDeg: number };
export type PostureBaseline = { zMm: number; yawDeg: number; rollDeg: number };
export const POSTURE_REANCHOR_THRESHOLDS: Readonly<PostureThresholds> = Object.freeze({
  deltaZMm: 110, deltaYawDeg: 15, deltaRollDeg: 12,
});
export function needsPostureReanchor(current: (PostureBaseline & { faceFound: boolean }) | null,
  baseline: PostureBaseline | null, thresholds: Partial<PostureThresholds> = {}): boolean {
  if (!current?.faceFound || !baseline) return false;
  const defaults = POSTURE_REANCHOR_THRESHOLDS;
  return Math.abs(current.zMm - baseline.zMm) >= (thresholds.deltaZMm ?? defaults.deltaZMm)
    || Math.abs(current.yawDeg - baseline.yawDeg) >= (thresholds.deltaYawDeg ?? defaults.deltaYawDeg)
    || Math.abs(current.rollDeg - baseline.rollDeg) >= (thresholds.deltaRollDeg ?? defaults.deltaRollDeg);
}

/** Legacy DropIn uses a centered viewport with a single measured scale. */
export function normToTargetMm(xNorm: number, yNorm: number, screen: { viewW: number; viewH: number; ppm: number }): Float32Array {
  return Float32Array.from([
    (xNorm * screen.viewW - screen.viewW * .5) / screen.ppm,
    (yNorm * screen.viewH - screen.viewH * .5) / screen.ppm,
  ]);
}

export const STREAM_VIEW_CONFIG = Object.freeze({
  chunkSize: 4, highRateWindowMs: 5000, sustainedMinIntervalMs: 165,
  maxInFlightHighRate: 6, maxInFlightSustained: 3, maxFrames: 450,
} as const);
export function shouldAcceptStreamFrame(params: {
  tRelMs: number; acceptedCount: number; lastAcceptedRelMs: number | null; inFlightChunks: number;
  highRateWindowMs?: number; sustainedMinIntervalMs?: number;
}): boolean {
  const config = STREAM_VIEW_CONFIG;
  if (params.acceptedCount >= config.maxFrames) return false;
  const highRateWindowMs = params.highRateWindowMs ?? config.highRateWindowMs;
  if (highRateWindowMs > 0 && params.tRelMs <= highRateWindowMs) return params.inFlightChunks < config.maxInFlightHighRate;
  if (params.inFlightChunks >= config.maxInFlightSustained) return false;
  const interval = params.sustainedMinIntervalMs ?? config.sustainedMinIntervalMs;
  return params.lastAcceptedRelMs === null || params.tRelMs - params.lastAcceptedRelMs >= interval;
}
