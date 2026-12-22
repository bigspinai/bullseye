// The way back to the wide shot, in both ways of playing: look up, out of the film. The strip
// above the picture says so whenever the film is on any other shot, and lights up along its whole
// width as soon as the eyes are read there. What counts as looking up is in director.ts.
import { h } from '../_demo-app/shared/dom';

/** Room kept clear above the film, CSS px. Taller is easier to hit and leaves less room for the film. */
export const RESET_STRIP = 84;

/** Middle of the dot, from the top of the page. As high as it goes: the higher the eyes go, the surer the reading. */
export const RESET_DOT_Y = 17;

export const RESET_STYLE = `
.bc-reset { position: absolute; left: 0; right: 0; top: 0; display: flex; flex-direction: column; align-items: center; gap: 9px; padding-top: ${RESET_DOT_Y - 9}px; box-sizing: border-box;
  font-size: .85rem; line-height: 1.2; color: rgba(251,246,234,.72); pointer-events: none; transition: opacity .3s, color .1s; }
.bc-reset::before { content: ''; position: absolute; inset: 0; opacity: 0; transition: opacity .1s; background: linear-gradient(rgba(255,214,146,.42), rgba(255,214,146,.06)); }
.bc-reset i { position: relative; width: 14px; height: 14px; border-radius: 50%; border: 2px solid currentColor; box-shadow: 0 0 0 4px rgba(251,246,234,.1); transition: transform .1s, background .1s; }
.bc-reset span { position: relative; }
.bc-reset.off { opacity: 0; }
.bc-reset.lit { color: #ffd692; font-weight: 600; }
.bc-reset.lit::before { opacity: 1; }
.bc-reset.lit i { background: #ffd692; transform: scale(1.3); }
`;

export interface ResetDot {
  el: HTMLElement;
  /** Fills the page above the film. */
  place(film: { y: number }): void;
  /** `shown`: the film is off its wide shot. `lit`: the eyes are up there. */
  update(shown: boolean, lit: boolean): void;
}

export function buildResetDot(): ResetDot {
  const el = h('div', { class: 'bc-reset off' }, h('i', {}), h('span', {}, 'Look up here for the wide shot'));
  let was = '';
  return {
    el,
    place(film) { el.style.height = `${film.y}px`; },
    update(shown, lit) {
      const now = !shown ? 'off' : lit ? 'lit' : '';
      if (now === was) return;
      was = now;
      el.className = `bc-reset ${now}`;
    },
  };
}
