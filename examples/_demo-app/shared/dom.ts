/** Tiny element builder: h('button', { class: 'btn', onclick }, 'Label'). Text is never parsed as HTML. */
type Attrs = Record<string, string | number | boolean | EventListener | undefined>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (typeof value === 'function') el.addEventListener(key.replace(/^on/, ''), value);
    else if (key === 'class') el.className = String(value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

export const urlFlag = (name: string): string | null => new URLSearchParams(location.search).get(name);

const ZOOM_STEPS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

/**
 * The browser's page zoom (0.8 for 80%), or 1 when it cannot be told.
 * At 80% a CSS pixel is 0.8 of its usual size, so anything turning millimetres into pixels must know.
 * In full screen the page is as wide as the screen, which gives it exactly; in a window the browser's
 * outer width stands in for that, and the answer is trusted only if it lands on one of Chrome's zoom steps.
 */
export function pageZoom(): number {
  if (!(innerWidth > 0)) return 1;
  if (document.fullscreenElement) {
    const exact = screen.width / innerWidth;
    return Number.isFinite(exact) && exact > 0.2 && exact < 6 ? exact : 1;
  }
  const ratio = outerWidth / innerWidth;
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  const step = ZOOM_STEPS.find(z => Math.abs(ratio / z - 1) < 0.02);
  return step ?? 1;
}

/** A note that appears while the page is zoomed, and keeps itself up to date. */
export function zoomNote(): HTMLParagraphElement {
  const note = document.createElement('p');
  note.className = 'zoom-note';
  const render = () => {
    const zoom = pageZoom();
    note.hidden = Math.abs(zoom - 1) < 0.02;
    note.textContent = `This page is zoomed to ${Math.round(zoom * 100)}%. Press ${isMac() ? '⌘0' : 'Ctrl+0'} to set it back to 100% before you start: the tracker is most accurate, and sizes are right, at 100%.`;
  };
  const onResize = () => { if (note.isConnected) render(); else removeEventListener('resize', onResize); };
  addEventListener('resize', onResize);
  render();
  return note;
}

/** Whether this is a Mac, as far as the browser says. */
export function isMac(): boolean {
  return /Mac/.test(navigator.platform);
}
