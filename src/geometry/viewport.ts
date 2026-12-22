import type { DisplayGeometry, ScreenPoint, Viewport } from '../gaze.js';

export type ScreenView = Viewport & {
  readonly display: DisplayGeometry;
  readonly displayOffsetCssPx: ScreenPoint;
  readonly screenWidth: number;
  readonly screenHeight: number;
};

export function checkDisplay(display: DisplayGeometry): void {
  if (display.cameraPosition !== 'top-center' || ![display.widthMm, display.heightMm].every(n => Number.isFinite(n) && n > 0)) {
    throw new TypeError('Preview requires a flat display with positive dimensions and a top-center camera');
  }
}

/** Pinch-zoom and visual panning need a different transform from desktop page
 * zoom. Reject them rather than score against the underlying layout viewport. */
export function requireUnzoomedView(): void {
  const visual = window.visualViewport;
  if (visual && (visual.scale !== 1 || visual.offsetLeft !== 0 || visual.offsetTop !== 0)) {
    throw new Error('The visible page is zoomed or panned. Reset zoom and start a new preview.');
  }
}

/** Work in full-display coordinates, then translate into the viewport. Window
 * decorations are only an estimate; fullscreen at 100% zoom is preferable. */
export function screenView(display?: DisplayGeometry): ScreenView {
  requireUnzoomedView();
  const { innerWidth: w, innerHeight: h, outerWidth, outerHeight, screenX, screenY, devicePixelRatio, scrollX, scrollY } = window;
  const { width, height } = screen;
  if (![w, h, width, height, devicePixelRatio].every(n => Number.isFinite(n) && n > 0)) {
    throw new Error('Display size unavailable');
  }
  const scale = 14 * 25.4 / Math.hypot(width, height);
  const physical: DisplayGeometry = display ?? {
    source: 'estimated', widthMm: width * scale, heightMm: height * scale, cameraPosition: 'top-center',
  };
  checkDisplay(physical);
  const border = Math.max(0, (outerWidth - w) / 2);
  const x = document.fullscreenElement ? 0 : screenX + border;
  const y = document.fullscreenElement ? 0 : screenY + Math.max(0, outerHeight - h - border);
  return {
    geometryId: [width, height, w, h, x, y, devicePixelRatio, physical.widthMm, physical.heightMm, !!document.fullscreenElement].join(':'),
    display: physical, widthCssPx: w, heightCssPx: h, devicePixelRatio,
    screenWidth: width, screenHeight: height, displayOffsetCssPx: { x, y }, scrollXCssPx: scrollX, scrollYCssPx: scrollY,
  };
}

/** No clipping. An off-screen estimate is still a measurement. */
export function toViewport([x, y]: readonly [number, number], view: ScreenView): ScreenPoint {
  return {
    x: (0.5 + x / view.display.widthMm) * view.screenWidth - view.displayOffsetCssPx.x,
    y: (0.5 + y / view.display.heightMm) * view.screenHeight - view.displayOffsetCssPx.y,
  };
}
