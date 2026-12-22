// What the viewer's film says about where their attention went: a filmstrip with one band per shot
// and a tick on every blink, whose film it turned out to be, and the numbers. The last card
// (screening.ts) shows the heart of it; the "Your cut" screen here has all of it, and why each cut
// went where it did.
import { h } from '../_demo-app/shared/dom';
import { FAMILIES, FAMILY, SHOT_IDS, segments, summarise, type BlinkRecord, type CutRecord, type Family, type ShotId } from './cuts';
import type { Film } from './film';
import { otherWayLabel } from './other-way';
import type { Stage } from './stage';

/** One colour per kind of shot: both of them, Pell, Ombo, the table, the visitor. */
export const FAMILY_COLOURS: Record<Family, string> = { wide: '#d9cdb6', a: '#86b6b8', b: '#eda98f', prop: '#e3b44f', thing: '#b7a2d6' };
export const shotColour = (shot: ShotId) => FAMILY_COLOURS[FAMILY[shot]];

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const oneDecimal = (value: number) => (Math.round(value * 10) / 10).toFixed(1);

/** Where across the frame to look when a clip is too narrow for the whole of it. The middle, except in a shot of two eyes, where that is the blank between them: there, the nearer eye. */
const MIDDLE: Partial<Record<ShotId, number>> = { eyesA: 0.3, eyesB: 0.68 };
/** How far in from the left a picture `tile` wide starts showing, in a clip `clip` wide. */
export const cropLeft = (shot: ShotId, tile: number, clip: number): number => Math.max(0, Math.min(tile - clip, (MIDDLE[shot] ?? 0.5) * tile - clip / 2));

export interface Timeline {
  el: HTMLElement;
  /** Draw (or redraw after a resize). Call once the element is in the page. */
  render(): void;
  /** Film time of the playhead, or null to hide it. */
  setPlayhead(t: number | null): void;
}

/** The strip: blink ticks on top, the film's frames in the middle, a colour band per shot below. */
export function buildTimeline(film: Film, still: Stage['still'], cuts: readonly CutRecord[], blinks: readonly BlinkRecord[], duration: number): Timeline {
  const canvas = h('canvas', { class: 'bc-strip-canvas', role: 'img',
    'aria-label': `Timeline of your cut: ${cuts.length} cuts across ${Math.round(duration)} seconds, with a mark at each blink.` });
  const playhead = h('div', { class: 'bc-playhead', hidden: true });
  const el = h('div', { class: 'bc-strip' }, canvas, playhead);
  const TICKS = 26;
  const FRAMES = 96;
  const BAND = 14;
  const AXIS = 18;
  const height = TICKS + FRAMES + BAND + AXIS;
  // Where a reader (or a test) finds each kind of mark, in CSS px from the top.
  canvas.dataset.bandY = String(TICKS + FRAMES + 9);
  canvas.dataset.cutMarkY = '6';
  canvas.dataset.otherMarkY = '11';

  function render() {
    const width = Math.max(200, Math.round(el.clientWidth));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const xAt = (t: number) => (t / duration) * width;
    const frameW = FRAMES * film.aspect;

    for (const part of segments(cuts, duration)) {
      const x0 = xAt(part.from) + (part.from > 0 ? 1.5 : 0);
      const x1 = xAt(part.to) - (part.to < duration ? 1.5 : 0);
      if (x1 <= x0) continue;
      // Frames of the film as this shot showed them, tiled like a strip of film.
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, TICKS, x1 - x0, FRAMES);
      ctx.clip();
      const tiles = Math.max(1, Math.round((x1 - x0) / frameW));
      const tileW = Math.max(frameW, (x1 - x0) / tiles);
      const slot = (x1 - x0) / tiles;
      for (let i = 0; i < tiles; i++) {
        const left = x0 + slot * i - cropLeft(part.shot, tileW, slot);
        const t = Math.min(part.to - 0.05, Math.max(part.from + 0.05, ((x0 + slot * (i + 0.5)) / width) * duration));
        still(ctx, t, part.shot, left, TICKS - (tileW / film.aspect - FRAMES) / 2, tileW, tileW / film.aspect);
      }
      ctx.restore();
      ctx.fillStyle = shotColour(part.shot);
      ctx.fillRect(x0, TICKS + FRAMES + 2, x1 - x0, BAND - 2);
    }

    // One mark per blink. The ones that cut reach down to the film; the others stop short.
    for (const blink of blinks) {
      if (blink.t > duration) continue;
      const x = Math.round(xAt(blink.t)) + 0.5;
      const cut = blink.outcome === 'cut';
      ctx.strokeStyle = cut ? '#fbf6ea' : 'rgba(251,246,234,0.42)';
      ctx.lineWidth = cut ? 2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(x, cut ? 9 : 13);
      ctx.lineTo(x, cut ? TICKS + FRAMES + BAND : TICKS - 3);
      ctx.stroke();
      ctx.fillStyle = cut ? '#fbf6ea' : 'rgba(251,246,234,0.42)';
      ctx.beginPath();
      ctx.arc(x, cut ? 6 : 11, cut ? 4 : 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(251,246,234,0.6)';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    const step = duration > 50 ? 15 : duration > 20 ? 5 : 2;
    for (let t = 0; t <= duration + 0.01; t += step) {
      ctx.textAlign = t === 0 ? 'left' : t + step > duration && xAt(t) > width - 30 ? 'right' : 'center';
      ctx.fillText(clock(t), xAt(t), TICKS + FRAMES + BAND + 5);
    }
  }

  return {
    el,
    render,
    setPlayhead(t) {
      playhead.hidden = t === null;
      if (t !== null) playhead.style.left = `${(Math.min(duration, t) / duration) * 100}%`;
    },
  };
}

/** How much of the cut was shots of each subject, as shares of its running time, largest first. */
export function shares(cuts: readonly CutRecord[], duration: number): { family: Family; share: number }[] {
  const seconds: Record<Family, number> = { wide: 0, a: 0, b: 0, prop: 0, thing: 0 };
  for (const part of segments(cuts, duration)) seconds[FAMILY[part.shot]] += part.to - part.from;
  return FAMILIES.map(family => ({ family, share: seconds[family] / duration })).filter(s => s.share >= 0.005).sort((a, b) => b.share - a.share);
}

const percent = (share: number) => `${Math.round(share * 100)}%`;
/** Each subject in the middle of a sentence, and how the sentence goes on to say what it got. */
const TOLD: Readonly<Record<Exclude<Family, 'wide'>, { name: string; got: string }>> = {
  a: { name: 'Pell', got: '. He got' }, b: { name: 'Ombo', got: ', who got' }, prop: { name: 'the table', got: ', which got' }, thing: { name: 'the little visitor', got: ', who got' },
};
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Whose film it turned out to be, told to the person who made it. Nobody sets out to give anyone 45%
 * of a film, so this is what they did without noticing. Null when their eyes chose nothing.
 */
export function verdict(cuts: readonly CutRecord[], duration: number): string | null {
  if (!cuts.some(cut => cut.looking !== null && cut.why !== 'reset')) return null;
  const split = shares(cuts, duration);
  const wide = split.find(s => s.family === 'wide')?.share ?? 0;
  const subjects = split.flatMap(({ family, share }) => (family === 'wide' ? [] : [{ family, share, ...TOLD[family] }]));
  const [top, next] = subjects;
  if (!top || wide >= 0.5 || top.share < 0.2) return `You kept the whole room in view. ${percent(wide)} of your film shows everyone.`;
  if (next && top.share - next.share < 0.05) return `You couldn’t pick a favorite. ${capital(top.name)} got ${percent(top.share)} of your film, and ${next.name} got ${percent(next.share)}.`;
  const visits = cuts.filter(cut => cut.why === 'toward' && cut.looking === top.family).length;
  const how = visits >= 2 ? `You kept coming back to ${top.name}` : top.share >= 0.4 ? `You couldn’t look away from ${top.name}` : `You looked most at ${top.name}`;
  return `${how}${top.got} ${percent(top.share)} of your film.`;
}

/** What the colours under the strip are, and how much of the film each one got. */
export function buildLegend(film: Film, cuts: readonly CutRecord[], duration: number): HTMLElement {
  return h('div', { class: 'bc-legend' },
    ...shares(cuts, duration).map(({ family, share }) =>
      h('span', {}, h('i', { style: `background:${FAMILY_COLOURS[family]}` }), `${film.families[family]} ${percent(share)}`)),
    h('span', {}, h('i', { class: 'bc-tick' }), 'a blink'));
}

/** A shot's name in the middle of a sentence. Only the characters keep their capital. */
const inSentence = (name: string) => (/^(Pell|Ombo)/.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1));

/** Why one cut went where it did, in the viewer's terms. One rule, so one sentence shape. */
export function reason(cut: CutRecord, film: Film): string {
  const shot = inSentence(film.names[cut.shot]);
  const on = cut.looking === null || cut.looking === 'none' || cut.looking === 'reset' ? '' : film.targets[cut.looking];
  // The plainest shot of someone has their name and nothing to add.
  const which = shot === on ? '' : ` (${shot})`;
  switch (cut.why) {
    case 'order': return `No reading of your eyes, so it took the film’s own next shot: ${shot}.`;
    case 'wide': return `You were looking at none of them, so it showed you everyone (${shot}).`;
    case 'reset': return `You ${cut.blink === null ? 'looked up above the film' : 'blinked twice'}, so it went back to the wide shot (${shot}).`;
    case 'stay': return `You stayed on ${on}, so it stayed on ${on}${which}.`;
    case 'toward': return `You were looking at ${on}, so the camera went to ${on}${which}.`;
  }
}

/**
 * Every blink's timings as plain text, for reporting from a real camera. The number that
 * matters is the last column: was the new shot drawn before the eyes reopened.
 */
export function timingReport(cuts: readonly CutRecord[], blinks: readonly BlinkRecord[], duration: number, source: string): string {
  const sum = summarise(cuts, blinks, duration);
  const ms = (value: number | null) => (value === null ? '   -' : value.toFixed(value < 10 ? 1 : 0).padStart(4));
  const spread = (values: number[]) => {
    if (!values.length) return 'no data';
    const sorted = [...values].sort((a, b) => a - b);
    return `median ${sorted[sorted.length >> 1]!.toFixed(1)} ms, worst ${sorted[sorted.length - 1]!.toFixed(1)} ms`;
  };
  const made = blinks.filter(b => b.outcome === 'cut' && b.swapMs !== null);
  const lines = [
    `Director’s Cut timings · ${source}`,
    `${sum.blinks} blinks · ${sum.cuts} cuts · ${sum.tooSoon} too soon after a cut · ${sum.long} ${sum.long === 1 ? "closure" : "closures"} longer than a blink`,
    `eyes closed (camera frame) to the page hearing of it: ${spread(blinks.map(b => b.heardMs - b.onsetMs))}`,
    `hearing of it to the new shot drawn: ${spread(made.map(b => b.swapMs! - b.heardMs))}`,
    `eyes closed to the new shot drawn: ${spread(made.map(b => b.swapMs! - b.onsetMs))}`,
    `new shot drawn before the eyes reopened: ${sum.swappedInTime} of ${sum.timed} cuts`,
    '',
    '  #  film s  outcome   closed>heard  heard>drawn  heard>frame  shut for  drawn before reopening',
    ...blinks.map((b, i) => [
      String(i + 1).padStart(3), b.t.toFixed(1).padStart(7), ` ${b.outcome.padEnd(9)}`, ms(b.heardMs - b.onsetMs).padStart(12),
      ms(b.swapMs === null ? null : b.swapMs - b.heardMs).padStart(12), ms(b.frameMs === null ? null : b.frameMs - b.heardMs).padStart(12),
      ms(b.durationMs).padStart(9), `  ${b.swapMs === null || b.endMs === null ? '-' : b.swapMs < b.endMs ? 'yes' : 'NO'}`,
    ].join(' ')),
  ];
  return lines.join('\n');
}

export interface YourCutOptions {
  film: Film;
  /** Paints one frame of the film, for the strip. */
  still: Stage['still'];
  cuts: readonly CutRecord[];
  blinks: readonly BlinkRecord[];
  /** Seconds of film that played (the whole film unless it was ended early). */
  duration: number;
  /** Whether calibrated gaze was running while the film played. */
  gaze: boolean;
  simulator: boolean;
  /** What produced the blinks, for the timing report: the tracker's own label. */
  source: string;
  onReplay(): void;
  onAgain(): void;
  /** Whether the controls were showing, and another go the other way. */
  controls: boolean;
  onOtherWay(): void;
  /** Null when gaze is already running. */
  onAddGaze: (() => void) | null;
}

export function buildYourCut(options: YourCutOptions): { el: HTMLElement; timeline: Timeline } {
  const { film, cuts, blinks, duration } = options;
  const sum = summarise(cuts, blinks, duration);
  const timeline = buildTimeline(film, options.still, cuts, blinks, duration);

  let headline: string;
  let lede: string;
  if (sum.cuts === 0) {
    headline = sum.blinks === 0 ? 'No blinks, no cuts.' : 'No cuts this time.';
    lede = sum.blinks === 0
      ? `This film only cuts when you blink, and in ${Math.round(duration)} seconds no blink was seen. So you watched one long wide shot. ` +
        (options.simulator ? 'In the simulator, press B to blink.' : 'If you did blink, the camera missed it.')
      : 'This film only cuts when you blink, and none of your blinks made a cut.';
  } else {
    headline = 'You directed this film.';
    const lookedUp = cuts.filter(cut => cut.blink === null).length;
    const made = `You made ${sum.cuts === 1 ? 'one cut' : `${sum.cuts} cuts`}`;
    lede = lookedUp === 0 ? `${made}, ${sum.cuts === 1 ? '' : 'each '}in the instant you blinked, so you may not have noticed.`
      : lookedUp === sum.cuts ? `${made}, by looking up for the wide shot.`
        : `${made}: ${lookedUp} by looking up for the wide shot, and the rest in the instant you blinked.`;
  }
  const whose = verdict(cuts, duration);
  const gazeLine = sum.cuts === 0 ? null : sum.gazeChosen > 0
    ? `Your blinks chose when to cut. Your eyes chose ${sum.gazeChosen === sum.cuts ? 'every shot' : `${sum.gazeChosen} of the ${sum.cuts} shots`}.`
    : options.gaze
      ? 'Eye tracking was on, but no reading arrived in time to choose a shot, so the shots came in the film’s own order.'
      : 'Your blinks chose when to cut. Turn on eye tracking, and your eyes choose what comes next.';

  const tile = (value: string, label: string) => h('div', { class: 'bc-tile' }, h('strong', {}, value), h('span', {}, label));
  const tiles = h('div', { class: 'bc-tiles' },
    tile(String(sum.cuts), sum.cuts === 1 ? 'cut' : 'cuts'),
    tile(`${oneDecimal(sum.averageShotS)} s`, 'average shot'),
    tile(String(sum.blinks), sum.blinks === 1 ? 'blink' : 'blinks'),
    tile(`${oneDecimal(sum.longest.to - sum.longest.from)} s`, `longest shot (${inSentence(film.names[sum.longest.shot])})`),
  );

  const small: string[] = [];
  if (sum.tooSoon > 0) small.push(`${sum.tooSoon} ${sum.tooSoon === 1 ? 'blink came' : 'blinks came'} too soon after a cut and made none: the short marks.`);
  if (sum.long > 0) small.push(`${sum.long === 1 ? 'Once you' : `${sum.long} times you`} shut your eyes for longer than a blink; that does not cut.`);

  const legend = buildLegend(film, cuts, duration);

  const why = sum.gazeChosen > 0
    ? h('details', { class: 'bc-why', open: true },
      h('summary', {}, 'Why it cut where it did'),
      h('ol', {}, ...cuts.map(cut => h('li', {},
        h('b', { style: `border-color:${shotColour(cut.shot)}` }, clock(cut.t)), ' ', reason(cut, film)))))
    : null;

  const report = timingReport(cuts, blinks, duration, options.source);
  const copy = h('button', { class: 'btn small', type: 'button', onclick: () => {
    void navigator.clipboard?.writeText(report).then(() => { copy.textContent = 'Copied'; });
  } }, 'Copy');
  const timings = blinks.length
    ? h('details', { class: 'bc-timings' }, h('summary', {}, 'Blink timings, for the curious'), h('pre', {}, report), copy)
    : null;

  const el = h('div', { class: 'bc-end' },
    h('div', { class: 'bc-end-inner' },
      h('p', { class: 'bc-eyebrow' }, `Your cut of “${film.title}”`),
      h('h1', {}, headline),
      whose ? h('p', { class: 'bc-lede' }, whose) : null,
      h('p', { class: whose ? 'bc-lede bc-second' : 'bc-lede' }, lede, gazeLine ? ` ${gazeLine}` : ''),
      timeline.el,
      legend,
      tiles,
      small.length ? h('p', { class: 'bc-small' }, small.join(' ')) : null,
      why,
      h('div', { class: 'row bc-actions' },
        cuts.length ? h('button', { class: 'btn primary', type: 'button', onclick: options.onReplay }, 'Replay your cut') : null,
        h('button', { class: cuts.length ? 'btn' : 'btn primary', type: 'button', onclick: options.onAgain }, 'Direct another cut'),
        h('button', { class: 'btn', type: 'button', onclick: options.onOtherWay }, otherWayLabel(options.controls)),
        options.onAddGaze ? h('button', { class: 'btn', type: 'button', onclick: options.onAddGaze }, 'Turn on eye tracking') : null),
      timings,
      film.standIn ? h('p', { class: 'bc-small bc-standin' },
        `“${film.title}” is made in code and filmed live from ${SHOT_IDS.length} camera positions, all running for the whole film. Every cut you made was a real change of camera.`) : null,
    ));
  return { el, timeline };
}
