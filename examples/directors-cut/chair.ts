// The director's chair: the same film and the same rule, with the editing in plain sight.
//   brackets  lock on to what the eyes are on, with a tag that names the shot a blink will take
//   monitor   the camera standing by: what that shot looks like right now
//   timeline  the film being cut, a clip added at every blink
// Everything here is read from the Director's own answer to "what would a blink do now", so the
// desk never promises a shot the blink does not deliver. The desk sits below the film; eyes that
// drop to it do not change what is lined up (see Director.gaze).
import { h } from '../_demo-app/shared/dom';
import { FAMILY, type CutRecord, type ShotId } from './cuts';
import type { Attention, NextCut } from './director';
import type { Film } from './film';
import type { Stage } from './stage';
import { FAMILY_COLOURS, cropLeft, shotColour } from './your-cut';

interface Rect { x: number; y: number; w: number; h: number }

/** Height of the desk, CSS px. The bottom of it is left to the button and the camera badge. */
export const DESK = 188;
const MONITOR_H = 122;
const CLIP_H = 66;
/** How often the monitor is redrawn. It costs a second drawing of the scene, so it runs slower than the film. */
const MONITOR_EVERY_MS = 80;

export const CHAIR_STYLE = `
.bc-aim { position: absolute; pointer-events: none; overflow: hidden; }
.bc-brackets { position: absolute; left: 0; top: 0; opacity: 0; transition: opacity .18s; color: var(--of); }
.bc-brackets.on { opacity: .5; }
.bc-brackets.on.ready { opacity: 1; }
.bc-brackets i { position: absolute; width: 26px; height: 26px; border: 0 solid currentColor; filter: drop-shadow(0 0 3px rgba(20,19,17,.8)); }
.bc-brackets i:nth-child(1) { left: 0; top: 0; border-width: 4px 0 0 4px; border-top-left-radius: 6px; }
.bc-brackets i:nth-child(2) { right: 0; top: 0; border-width: 4px 4px 0 0; border-top-right-radius: 6px; }
.bc-brackets i:nth-child(3) { left: 0; bottom: 0; border-width: 0 0 4px 4px; border-bottom-left-radius: 6px; }
.bc-brackets i:nth-child(4) { right: 0; bottom: 0; border-width: 0 4px 4px 0; border-bottom-right-radius: 6px; }
.bc-tag { position: absolute; left: 0; top: 0; opacity: 0; transition: opacity .18s; white-space: nowrap; background: rgba(20,19,17,.84); color: #fbf6ea;
  border-radius: 8px; border-left: 4px solid var(--of); padding: .28em .8em .34em .65em; font-size: 1rem; line-height: 1.3; }
.bc-tag.on { opacity: 1; }
.bc-tag b { display: block; font-size: .78rem; font-weight: 600; color: var(--of); }
.bc-stamp { position: absolute; left: 16px; bottom: 14px; background: #ff6b5e; color: #1b0f0d; font-weight: 650; font-size: .95rem; border-radius: 8px; padding: .25em .8em; opacity: 0; }
.bc-stamp.on { animation: bc-stamp 1.3s ease-out; }
@keyframes bc-stamp { 0%, 65% { opacity: 1; } 100% { opacity: 0; } }
.bc-desk { position: absolute; left: 0; right: 0; bottom: 0; height: ${DESK}px; padding: 10px 14px 0; display: flex; gap: 18px; background: #1d1b18; border-top: 1px solid #35312a; color: #fbf6ea; }
.bc-monitor { flex: none; }
.bc-monitor-head { font-size: .82rem; line-height: 20px; height: 24px; color: #d9cdb6; }
.bc-monitor-screen { position: relative; height: ${MONITOR_H}px; border-radius: 6px; overflow: hidden; outline: 3px solid var(--of); background: #141311; }
.bc-monitor canvas { display: block; height: 100%; transition: opacity .15s; }
.bc-monitor.wait .bc-monitor-screen { outline-color: #4a443a; }
.bc-monitor.wait canvas { opacity: .35; }
.bc-monitor-name { margin-top: 5px; font-size: .86rem; line-height: 1.3; }
.bc-edit { flex: 1; min-width: 0; }
.bc-edit-head { display: flex; gap: 1.2rem; font-size: .82rem; line-height: 20px; height: 24px; color: #d9cdb6; font-variant-numeric: tabular-nums; }
.bc-edit-head b { font-weight: 600; color: #fbf6ea; }
.bc-track { position: relative; height: ${CLIP_H + 8}px; border-radius: 6px; background: #141311; box-shadow: inset 0 0 0 1px #35312a; }
.bc-clip { position: absolute; top: 0; height: 100%; overflow: hidden; border-radius: 5px; background: #2a2721; border-bottom: 8px solid var(--of); display: flex; }
.bc-clip canvas { flex: none; height: ${CLIP_H}px; display: block; }
.bc-clip.new { animation: bc-clip .5s ease-out; }
@keyframes bc-clip { 0% { filter: brightness(2.2); } 100% { filter: none; } }
.bc-head { position: absolute; top: -5px; bottom: -5px; width: 2px; margin-left: -1px; background: #ff6b5e; }
.bc-desk .bc-skip { position: static; transform: none; margin-top: 14px; }
@media (max-width: 860px) { .bc-monitor { display: none; } }
@media (prefers-reduced-motion: reduce) { .bc-clip.new { animation: none; } }
`;

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
/** " of Pell", and nothing for a shot of everyone. */
const of = (film: Film, shot: ShotId) => (FAMILY[shot] === 'wide' ? '' : ` of ${film.families[FAMILY[shot]].replace(/^The /, 'the ')}`);

export interface ChairFrame {
  now: number;
  t: number;
  /** What a blink now would do. */
  next: NextCut;
  /** Where that is on screen; null when the eyes are on none of the subjects, or there is no reading. */
  attention: Attention | null;
  cuts: readonly CutRecord[];
}

export interface Chair {
  /** Over the film: brackets, tag and stamp. */
  aim: HTMLElement;
  /** Under it: monitor and timeline. */
  desk: HTMLElement;
  layout(rect: Rect): void;
  /** Every frame, before the film itself is drawn (it borrows the film's canvas for the monitor). */
  update(frame: ChairFrame): void;
  /** What the desk says comes next, for tests. Null while a blink would not cut. */
  promised(): ShotId | null;
}

interface Clip { cut: CutRecord | null; from: number; shot: ShotId; el: HTMLElement; tiles: number }

export function buildChair(film: Film, peek: Stage['peek'], gaze: boolean, onSkip: () => void): Chair {
  const scale = Math.min(2, window.devicePixelRatio || 1);
  const brackets = h('div', { class: 'bc-brackets' }, h('i', {}), h('i', {}), h('i', {}), h('i', {}));
  const tagWho = h('b', {});
  const tagDo = h('span', {});
  const tag = h('div', { class: 'bc-tag' }, tagWho, tagDo);
  const stamp = h('div', { class: 'bc-stamp' });
  const aim = h('div', { class: 'bc-aim', 'aria-hidden': 'true' }, brackets, tag, stamp);

  const small = (height: number) => {
    const canvas = h('canvas', {});
    canvas.height = Math.round(height * scale);
    canvas.width = Math.round(height * film.aspect * scale);
    canvas.style.width = `${height * film.aspect}px`;
    return canvas;
  };
  const screen = small(MONITOR_H);
  const name = h('div', { class: 'bc-monitor-name' });
  const monitor = h('div', { class: 'bc-monitor' },
    h('div', { class: 'bc-monitor-head' }, 'Next camera'), h('div', { class: 'bc-monitor-screen' }, screen), name);
  const time = h('b', {});
  const count = h('span', {});
  const track = h('div', { class: 'bc-track' });
  const head = h('div', { class: 'bc-head' });
  track.append(head);
  const desk = h('div', { class: 'bc-desk' }, monitor,
    h('div', { class: 'bc-edit' },
      h('div', { class: 'bc-edit-head' }, h('span', {}, 'Your edit'), time, count),
      track,
      h('button', { class: 'bc-skip', type: 'button', onclick: onSkip }, 'End the film here')));

  let rect: Rect = { x: 0, y: 0, w: film.aspect, h: 1 };
  let trackW = 1;
  const clipW = CLIP_H * film.aspect;
  const clips: Clip[] = [];
  let cutsMade = 0;
  let monitorAt = -Infinity;
  let monitorShot: ShotId | null = null;
  let promised: ShotId | null = null;
  /** The brackets as drawn: they glide between things in one shot, and start afresh after a cut. */
  const box = { x: 0, y: 0, w: 0, h: 0, on: false, at: 0 };
  let tagSize = { w: 0, h: 0 };
  const setText = (el: HTMLElement, text: string) => {
    if (el.textContent === text) return false;
    el.textContent = text;
    return true;
  };

  function aimAt(frame: ChairFrame) {
    const { next, attention, now } = frame;
    const dt = Math.min(0.1, Math.max(0, (now - box.at) / 1000));
    box.at = now;
    let want: { x: number; y: number; w: number; h: number } | null = null;
    if (attention) {
      const half = Math.min(rect.h * 0.44, Math.max(rect.h * 0.1, attention.r * 1.2));
      want = { x: attention.x - half, y: attention.y - half, w: half * 2, h: half * 2 };
      if (!attention.inFrame) {
        // Beyond the edge: brackets just inside it, on that side.
        want.x = Math.max(10, Math.min(rect.w - want.w - 10, want.x));
        want.y = Math.max(10, Math.min(rect.h - want.h - 10, want.y));
      }
    }
    // Looking at nobody in particular: no brackets. (Opening them out to the whole frame, as they
    // once did, read as wild zooming whenever a reading slipped off something.)
    brackets.classList.toggle('on', !!want);
    brackets.classList.toggle('ready', next.ready);
    if (want) {
      const k = box.on ? 1 - Math.exp(-dt / 0.09) : 1;
      for (const side of ['x', 'y', 'w', 'h'] as const) box[side] += (want[side] - box[side]) * k;
      brackets.style.width = `${box.w.toFixed(1)}px`;
      brackets.style.height = `${box.h.toFixed(1)}px`;
      brackets.style.transform = `translate(${box.x.toFixed(1)}px, ${box.y.toFixed(1)}px)`;
    }
    box.on = !!want;

    const tagged = !!want && next.ready;
    tag.classList.toggle('on', tagged);
    if (!tagged) return;
    const changed = [setText(tagWho, film.families[FAMILY[next.shot]]), setText(tagDo, `Blink for ${film.calls[next.shot]}`)];
    if (changed.includes(true) || !tagSize.w) tagSize = { w: tag.offsetWidth, h: tag.offsetHeight };
    const x = Math.max(8, Math.min(rect.w - tagSize.w - 8, box.x + box.w / 2 - tagSize.w / 2));
    // Under the brackets; when there is no room there, just inside them.
    const under = box.y + box.h + 8;
    const y = under + tagSize.h + 8 <= rect.h ? under : Math.min(rect.h, box.y + box.h) - tagSize.h - 12;
    tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  /** One clip per shot so far. A cut that was taken back (eyes shut too long) takes its clip with it. */
  function edit(frame: ChairFrame): boolean {
    const { cuts, t } = frame;
    const list: (CutRecord | null)[] = [null, ...cuts];
    const same = clips.findIndex((clip, i) => i >= list.length || clip.cut !== list[i]);
    if (same >= 0) for (const gone of clips.splice(same)) gone.el.remove();
    for (const cut of list.slice(clips.length)) {
      const shot = cut?.shot ?? 'master';
      const el = h('div', { class: cut ? 'bc-clip new' : 'bc-clip', style: `--of:${shotColour(shot)}` });
      track.insertBefore(el, head);
      clips.push({ cut, from: cut?.t ?? 0, shot, el, tiles: 0 });
    }
    if (cuts.length > cutsMade) {
      stamp.textContent = `Cut ${cuts.length}: ${film.names[cuts[cuts.length - 1]!.shot]}`;
      stamp.classList.remove('on');
      void stamp.offsetWidth;
      stamp.classList.add('on');
    } else if (cuts.length < cutsMade) stamp.classList.remove('on');
    cutsMade = cuts.length;

    const xAt = (s: number) => (Math.min(film.duration, s) / film.duration) * trackW;
    clips.forEach((clip, i) => {
      const to = clips[i + 1]?.from ?? t;
      clip.el.style.left = `${xAt(clip.from).toFixed(1)}px`;
      const width = Math.max(0, xAt(to) - xAt(clip.from) - (i < clips.length - 1 ? 2 : 0));
      clip.el.style.width = `${width.toFixed(1)}px`;
      // One picture wider than its clip shows the part with the subject in it.
      const picture = clip.tiles === 1 ? clip.el.firstElementChild as HTMLElement : null;
      if (picture) picture.style.marginLeft = `${(-cropLeft(clip.shot, clipW, width)).toFixed(1)}px`;
    });
    head.style.left = `${xAt(t).toFixed(1)}px`;
    setText(time, `${clock(t)} of ${clock(film.duration)}`);
    setText(count, cuts.length === 0 ? 'No cuts yet' : cuts.length === 1 ? '1 cut' : `${cuts.length} cuts`);

    // The newest clip fills with pictures as it grows. The film fades up from black, so its first one waits a moment.
    const last = clips[clips.length - 1]!;
    if (t > 0.7 && xAt(t) - xAt(last.from) >= last.tiles * clipW) {
      const tile = small(CLIP_H);
      peek(tile, t, last.shot);
      last.el.append(tile);
      if (last.tiles === 1) (last.el.firstElementChild as HTMLElement).style.marginLeft = '0';
      last.tiles++;
      return true;
    }
    return false;
  }

  return {
    aim,
    desk,
    layout(next) {
      rect = next;
      Object.assign(aim.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
      trackW = Math.max(1, track.clientWidth);
      box.on = false;
    },
    update(frame) {
      const { next, now, t } = frame;
      const colour = FAMILY_COLOURS[FAMILY[next.shot]];
      for (const el of [brackets, tag, monitor]) el.style.setProperty('--of', colour);
      aimAt(frame);
      const drew = edit(frame);
      // Standing by only once a blink would cut, and (with eye tracking) only once the eyes have been read in this shot.
      const known = next.ready && (!gaze || next.looking !== null);
      promised = known ? next.shot : null;
      monitor.classList.toggle('wait', !known);
      setText(name, known ? `Blink for ${film.calls[next.shot]}${of(film, next.shot)}` : gaze && next.ready ? 'Look at something in the film' : 'Standing by');
      // One extra drawing of the scene a frame at the most: a new clip's picture first, then the monitor.
      if (!drew && screen.offsetParent && (monitorShot !== next.shot || now - monitorAt >= MONITOR_EVERY_MS)) {
        monitorShot = next.shot;
        monitorAt = now;
        peek(screen, t, next.shot);
      }
    },
    promised: () => promised,
  };
}
