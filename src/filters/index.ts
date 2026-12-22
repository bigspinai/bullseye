import type { FitRevision, GazeSample, RecordedFrame, ScreenPoint } from '../gaze.js';
import { isLiveSampleFor } from '../gaze.js';
import { IMMKalmanFilter, IMMRTSSmoother } from './temporal.js';
import type { LiveReading } from '../tracker/open.js';
import { toViewport, type ScreenView } from '../geometry/viewport.js';

// Both filters operate on millimetres in the original screen coordinate
// system. The older one-scale centered-viewport convention is not assumed.
function physical(point: ScreenPoint, view: ScreenView): [number, number] {
  return [
    ((point.x + view.displayOffsetCssPx.x) / view.screenWidth - .5) * view.display.widthMm,
    ((point.y + view.displayOffsetCssPx.y) / view.screenHeight - .5) * view.display.heightMm,
  ];
}
function assertInput(fit: FitRevision, frame: LiveReading, previous: number) {
  if (frame.sessionId !== fit.sessionId || frame.source !== 'camera' || frame.processing !== 'live' || frame.filter !== 'raw' ||
      frame.viewport.geometryId !== fit.geometryId || !Number.isFinite(frame.capturedAtMs) || frame.capturedAtMs <= previous ||
      frame.capturedAtMs < fit.activatedAtMs || frame.state === 'provisional' ||
      (frame.state === 'calibrated' && (!isLiveSampleFor(fit, frame) || !(frame.pose && Number.isFinite(frame.pose.distanceMm) && frame.pose.distanceMm > 0)))) {
    throw new TypeError('Expected ordered, raw readings from one active fit and viewport');
  }
}

/** Opt-in prototype IMM filtering. Pass missing readings too, so a blink or
 * lost face resets the state. Processing does not mutate the raw reading. */
export function causalFilter(fit: FitRevision) {
  const filter = new IMMKalmanFilter({ sigmaMeasDeg: 1.5 });
  let previous = -Infinity;
  return (frame: LiveReading): (GazeSample & { fixationProbability: number }) | null => {
    assertInput(fit, frame, previous);
    previous = frame.capturedAtMs;
    if (frame.state !== 'calibrated' || !frame.pose) { filter.reset(); return null; }
    const out = filter.stepDetailed(physical(frame, frame.viewport), frame.capturedAtMs / 1000, frame.pose.distanceMm);
    const point = toViewport([out.x, out.y], frame.viewport);
    if (![point.x, point.y, out.tr.mu0].every(Number.isFinite)) { filter.reset(); throw new Error('Invalid causal estimate'); }
    return { ...frame, ...point, filter: 'causal', fixationProbability: out.tr.mu0 };
  };
}

/** Replay only. Never return a hindsight sample as live and never interpolate
 * through loss of signal, a change of fit or a long capture gap. */
export function smoothRecording(fit: FitRevision, frames: readonly LiveReading[]): RecordedFrame[] {
  const rows: RecordedFrame[] = [];
  let previous = -Infinity;
  const segment: Extract<LiveReading, { state: 'calibrated' }>[] = [];
  function flush() {
    if (!segment.length) return;
    const smoothed = new IMMRTSSmoother({ sigmaMeasDeg: 1.5, horizonS: 1 }).smoothSequence(
      segment.map(f => physical(f, f.viewport)), segment.map(f => f.capturedAtMs / 1000),
      segment.map(f => f.pose!.distanceMm));
    const availableAtMs = Math.max(performance.now(), segment.at(-1)!.availableAtMs);
    for (const [index, frame] of segment.entries()) {
      const point = toViewport(smoothed[index]!, frame.viewport);
      if (![point.x, point.y].every(Number.isFinite)) throw new Error('Invalid hindsight estimate');
      rows.push({ ...frame, ...point, processing: 'deferred', filter: 'hindsight', availableAtMs });
    }
    segment.length = 0;
  }
  for (const frame of frames) {
    assertInput(fit, frame, previous);
    if (frame.capturedAtMs - previous > 500 || frame.state === 'missing') flush();
    previous = frame.capturedAtMs;
    if (frame.state === 'calibrated') segment.push(frame);
    else if (frame.state === 'missing') rows.push({ ...frame, processing: 'deferred', filter: 'hindsight' });
  }
  flush();
  return rows;
}
