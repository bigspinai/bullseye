// The reveal after each photo: your gaze path, the places your eyes rested, the
// turkey's box, the crowd's pooled heatmap and where your time sits among theirs.
// Pure drawing and arithmetic; it never touches BullsEye.

const BUCKETS = 12;            // colours the path runs through, start to end
const OFF_PICTURE = 0.1;       // estimates this far past an edge are dropped, nearer ones pinned
const SMOOTH = 5;              // median window, in samples
const GAP_MS = 250;            // a longer pause starts a new stretch of the line
const REST_RADIUS = 0.05;      // share of the diagonal that counts as one resting place
const REST_MIN_MS = 300;
const REST_BREAK_MS = 150;
// The time between samples depends on the computer, so slow recordings ease the limits above.
const USUAL_SPACING = 0.75;    // the upper quartile, so uneven sampling counts as slow
const GAP_SPACINGS = 1.5;      // a pause this many times the usual spacing is a gap
const MAX_GAP_MS = 500;        // a longer pause always means tracking was lost
const SLOW_SMOOTH = 3;         // five slow samples would reach across several looks
const HEAT = [                 // cool to hot, as shares of the busiest cell
  [0.08, 0.22, '#4fa3d1', 0.4], [0.22, 0.4, '#5cad70', 0.5], [0.4, 0.6, '#f2c94c', 0.6],
  [0.6, 0.8, '#f2994a', 0.7], [0.8, 1.01, '#da3724', 0.8],
];
export const PATH_START = '#2f9e57', PATH_END = '#874fff';

const median = values => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** Your gaze on one photo, from samples in the photo's own pixels and ms since it appeared. */
export function gazePath(samples, size, untilMs = Infinity) {
  const shares = samples.flatMap(({ x, y, t }) => {
    const sx = x / size.w, sy = y / size.h;
    const on = v => v >= -OFF_PICTURE && v <= 1 + OFF_PICTURE;
    if (![sx, sy, t].every(Number.isFinite) || t < 0 || t > untilMs || !on(sx) || !on(sy)) return [];
    return [{ x: Math.min(1, Math.max(0, sx)), y: Math.min(1, Math.max(0, sy)), t }];
  }).sort((a, b) => a.t - b.t);
  const timing = timingOf(shares);
  const frames = smooth(shares, timing);
  const found = rests(frames, size, timing.restBreakMs);
  return { frames: frames.length, pieces: pieces(frames), rests: timing.slow ? withSampleNearby(found, shares, size) : found };
}

/** The usual smoothing and gap limits, eased when samples come too slowly for them. */
function timingOf(samples) {
  const spacings = samples.slice(1).map((s, i) => s.t - samples[i].t).sort((a, b) => a - b);
  const at = Math.max(0, spacings.length - 1) * USUAL_SPACING, lower = spacings[Math.floor(at)] ?? 0, upper = spacings[Math.ceil(at)] ?? 0;
  const gapMs = Math.min(MAX_GAP_MS, (lower + (upper - lower) * (at % 1)) * GAP_SPACINGS);
  const slow = gapMs > REST_BREAK_MS;
  return { slow, window: slow ? SLOW_SMOOTH : SMOOTH, gapMs: Math.max(GAP_MS, gapMs), restBreakMs: Math.max(REST_BREAK_MS, gapMs) };
}

function smooth(samples, { window, gapMs }) {
  const stretches = [];
  for (const s of samples) {
    const last = stretches.at(-1);
    if (last && s.t - last.at(-1).t <= gapMs) last.push(s); else stretches.push([s]);
  }
  const half = window >> 1;
  return stretches.flatMap((stretch, segment) => stretch.map((s, i) => {
    const near = stretch.slice(Math.max(0, i - half), i + half + 1);
    return { x: median(near.map(p => p.x)), y: median(near.map(p => p.y)), t: s.t, segment };
  }));
}

/** The line in runs of one colour; a run never crosses a gap in tracking. */
function pieces(frames) {
  if (!frames.length) return [];
  const t0 = frames[0].t, span = Math.max(1, frames.at(-1).t - t0);
  const bucketOf = f => Math.min(BUCKETS - 1, Math.floor(((f.t - t0) / span) * BUCKETS));
  const out = [];
  let piece = null, prev = null;
  for (const f of frames) {
    const p = { x: f.x, y: f.y };
    if (!piece || prev.segment !== f.segment) out.push(piece = { bucket: bucketOf(f), points: [p] });
    else if (bucketOf(f) !== piece.bucket) { piece.points.push(p); out.push(piece = { bucket: bucketOf(f), points: [p] }); }
    else piece.points.push(p);
    prev = f;
  }
  return out;
}

/** Places the eyes stayed within REST_RADIUS for REST_MIN_MS, numbered in time order. A stray frame or two is passed over. */
function rests(frames, size, breakMs) {
  const radius = REST_RADIUS * Math.hypot(size.w, size.h);
  const gaps = frames.map((f, i) => (frames[i + 1] ? Math.min(frames[i + 1].t - f.t, GAP_MS) : null));
  const holds = gaps.map(g => g ?? median(gaps.filter(v => v !== null)) ?? 0);
  const found = [];
  let open = null, lastIn = -1;
  const keep = () => {
    if (open && open.ms >= REST_MIN_MS) found.push({ index: found.length + 1, x: open.sx / open.n, y: open.sy / open.n, ms: open.ms, from: open.from, to: open.last });
  };
  const start = i => { open = { sx: frames[i].x, sy: frames[i].y, n: 1, from: frames[i].t, last: frames[i].t, ms: holds[i], segment: frames[i].segment }; lastIn = i; };
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!open || f.segment !== open.segment || f.t - open.last >= breakMs) {
      keep();
      if (open) i = lastIn + 1;
      if (i >= frames.length) { open = null; break; }
      start(i);
    } else if (Math.hypot((f.x - open.sx / open.n) * size.w, (f.y - open.sy / open.n) * size.h) <= radius) {
      Object.assign(open, { sx: open.sx + f.x, sy: open.sy + f.y, n: open.n + 1, last: f.t, ms: open.ms + holds[i] });
      lastIn = i;
    }
  }
  keep();
  return found;
}

/** Smoothing two lone slow samples puts both at their midpoint, so a dot needs a sample of its own nearby. */
function withSampleNearby(found, samples, size) {
  const radius = REST_RADIUS * Math.hypot(size.w, size.h);
  const near = (r, s) => s.t >= r.from && s.t <= r.to && Math.hypot((s.x - r.x) * size.w, (s.y - r.y) * size.h) <= radius;
  return found.filter(r => samples.some(s => near(r, s))).map((r, i) => ({ ...r, index: i + 1 }));
}

const ramp = share => `color-mix(in oklab, ${PATH_END} ${Math.round(share * 100)}%, ${PATH_START})`;

/** SVG over the photo, in its own pixels: path, numbered rests and the turkey's box. */
export function pathSvg(path, size, target) {
  const diag = Math.hypot(size.w, size.h);
  const d = bucket => path.pieces.filter(p => p.bucket === bucket)
    .map(p => p.points.map((pt, i) => `${i ? 'L' : 'M'}${Math.round(pt.x * size.w)} ${Math.round(pt.y * size.h)}`).join('')).join('');
  const lines = Array.from({ length: BUCKETS }, (_, b) => [b, d(b)]).filter(([, v]) => v);
  const restR = ms => Math.max(diag * Math.min(0.03, 0.009 + 0.012 * Math.sqrt(Math.max(0, ms) / 2000)), 0.012 * diag);
  const [tx, ty, tw, th] = target;
  const box = `x="${tx * size.w}" y="${ty * size.h}" width="${tw * size.w}" height="${th * size.h}" rx="12" fill="none" vector-effect="non-scaling-stroke"`;
  return `<svg class="reveal-path" aria-hidden="true" viewBox="0 0 ${size.w} ${size.h}">
    ${lines.map(([, v]) => `<path d="${v}" fill="none" stroke="rgb(10 31 18 / .6)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`).join('')}
    ${lines.map(([b, v]) => `<path d="${v}" fill="none" stroke="${ramp(b / (BUCKETS - 1))}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`).join('')}
    ${path.rests.map(r => `<circle cx="${r.x * size.w}" cy="${r.y * size.h}" r="${restR(r.ms)}" fill="#fff" stroke="${PATH_END}" stroke-width="2" vector-effect="non-scaling-stroke"/>`).join('')}
    <rect ${box} stroke="rgb(10 31 18 / .6)" stroke-width="7"/><rect ${box} stroke="${PATH_START}" stroke-width="4" class="turkey-box"/>
  </svg>${path.rests.map(r => `<span class="rest-label" style="left:${inside(r.x)}%;top:${inside(r.y)}%">${r.index}</span>`).join('')}`;
}
const inside = share => Math.min(0.97, Math.max(0.03, share)) * 100;

/** The crowd's pooled looking time, in five bands from cool to hot, stretched over the photo. */
export function heatSvg(grid) {
  const runs = (from, to) => {
    let d = '';
    for (let row = 0; row < grid.rows; row++) {
      let start = -1;
      for (let col = 0; col <= grid.cols; col++) {
        const v = col < grid.cols ? grid.cells[row * grid.cols + col] ?? 0 : -1;
        const inBand = v >= from && v < to;
        if (inBand && start < 0) start = col;
        if (!inBand && start >= 0) { d += `M${start} ${row}h${col - start}v1h${start - col}Z`; start = -1; }
      }
    }
    return d;
  };
  return `<svg class="reveal-heat" aria-hidden="true" viewBox="0 0 ${grid.cols} ${grid.rows}" preserveAspectRatio="none">
    <defs><filter id="heat-soften"><feGaussianBlur stdDeviation="0.6"/></filter></defs>
    <g filter="url(#heat-soften)">${HEAT.map(([from, to, colour, opacity]) => `<path d="${runs(from, to)}" fill="${colour}" fill-opacity="${opacity}"/>`).join('')}</g>
  </svg>`;
}

/**
 * How many finders took longer than `seconds`. The crowd's times are kept only as
 * one-second counts, so a time inside a bin is placed proportionally within it.
 */
export function slowerThan({ counts, binSeconds }, seconds) {
  let slower = 0;
  counts.forEach((n, i) => {
    const from = i * binSeconds, to = from + binSeconds;
    slower += seconds < from ? n : seconds < to ? n * (to - seconds) / binSeconds : 0;
  });
  return Math.round(slower);
}

export const secondsLabel = s => `${s.toFixed(1)} s`;

/** The crowd's find times as one bar per second, with their median and your time marked. */
export function stripHtml(crowd, timeoutSeconds, yours) {
  const { counts, binSeconds, median: med } = crowd.seconds;
  const peak = Math.max(1, ...counts), place = s => Math.min(1, Math.max(0, s / timeoutSeconds)) * 100;
  const label = s => `left:${Math.min(92, Math.max(8, place(s)))}%`;
  const bars = counts.map((n, i) => n ? `<rect x="${place(i * binSeconds) + 0.15}" y="${10 - (9.5 * n) / peak}" width="${place(binSeconds) - 0.3}" height="${(9.5 * n) / peak}" fill="rgb(30 37 33 / .28)"/>` : '').join('');
  const tick = (s, colour, w) => `<path d="M${place(s).toFixed(2)} 0V10" stroke="${colour}" stroke-width="${w}" vector-effect="non-scaling-stroke"/>`;
  return `<figure class="strip">
    <figcaption>When people found it</figcaption>
    <div class="strip-row">${yours === null ? '' : `<span class="strip-you" style="${label(yours)}">You ${secondsLabel(yours)}</span>`}</div>
    <svg role="img" aria-label="Find times of ${crowd.found} people, from 0 to ${timeoutSeconds} seconds, counted by second." viewBox="0 0 100 10" preserveAspectRatio="none">
      ${bars}${med === null ? '' : tick(med, '#1e2521', 2)}${yours === null ? '' : tick(yours, PATH_END, 3)}
    </svg>
    <div class="strip-row">${med === null ? '' : `<span style="${label(med)}">Median ${secondsLabel(med)}</span>`}</div>
    <div class="strip-ends"><span>0 s</span><span>${timeoutSeconds} s</span></div>
  </figure>`;
}
