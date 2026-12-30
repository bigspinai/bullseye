// Every picture in the scene, painted in code on plain canvases and meant to be read as light and
// silhouette. Colours are how things look in even light; the light shader in view.ts does the rest.
import { gaussian, seededRandom } from '../_demo-app/shared/filters';
import { BLEED, DOOR, FAR, FLOOR_Y, H, W, WINDOW } from './layout';
import { facePlace, leaning, LEANING, stance, standing, type FacePlace, type Standing } from './steps';

type G = CanvasRenderingContext2D;
/** A painting and where its top left corner goes in the drawing. */
export interface Painting { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number }

export function paint(x: number, y: number, w: number, h: number, q: number, draw: (g: G) => void): Painting {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * q);
  canvas.height = Math.ceil(h * q);
  const g = canvas.getContext('2d')!;
  g.scale(q, q);
  g.translate(-x, -y);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  draw(g);
  return { canvas, x, y, w, h };
}

const blur = (g: G, px: number, draw: () => void) => {
  g.save();
  // The canvas filter works in device pixels.
  g.filter = `blur(${px * g.getTransform().a}px)`;
  draw();
  g.restore();
};
const linear = (g: G, x0: number, y0: number, x1: number, y1: number, stops: [number, string][]) => {
  const fill = g.createLinearGradient(x0, y0, x1, y1);
  for (const [at, colour] of stops) fill.addColorStop(at, colour);
  return fill;
};
const radial = (g: G, x: number, y: number, r: number, stops: [number, string][]) => {
  const fill = g.createRadialGradient(x, y, 0, x, y, r);
  for (const [at, colour] of stops) fill.addColorStop(at, colour);
  return fill;
};
const poly = (g: G, points: [number, number][]) => {
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
};

// ---- the room -------------------------------------------------------------------------------------------

/** The back wall with holes for the two ways in, their frames, and the floor. */
export function wall(q: number): Painting {
  return paint(-BLEED.x, -BLEED.y, W + BLEED.x * 2, H + BLEED.y * 2, q, g => {
    const random = seededRandom(11);
    const left = -BLEED.x, right = W + BLEED.x, top = -BLEED.y, bottom = H + BLEED.y;
    g.fillStyle = '#6d7480';
    g.fillRect(left, top, right - left, FLOOR_Y - top);
    // A tired striped wallpaper, a shade apart.
    g.globalAlpha = 0.16;
    for (let x = left; x < right; x += 46) {
      g.fillStyle = '#3c4454';
      g.fillRect(x, top, 21, FLOOR_Y - top);
    }
    g.globalAlpha = 1;
    blur(g, 40, () => {
      for (let i = 0; i < 26; i++) {
        g.fillStyle = `rgba(${random() < 0.5 ? '34,38,50' : '150,150,150'}, ${0.05 + random() * 0.09})`;
        g.beginPath();
        g.ellipse(left + random() * (right - left), top + random() * (FLOOR_Y - top), 60 + random() * 190, 40 + random() * 130, random() * 3, 0, 7);
        g.fill();
      }
      g.fillStyle = 'rgba(12,14,22,.6)';
      g.fillRect(left, top - 60, right - left, 130);
    });
    // Skirting board.
    g.fillStyle = '#4c515c';
    g.fillRect(left, FLOOR_Y - 34, right - left, 34);
    g.fillStyle = '#7d828b';
    g.fillRect(left, FLOOR_Y - 34, right - left, 3);
    // Floorboards, running away from the bed.
    g.fillStyle = '#5c5047';
    g.fillRect(left, FLOOR_Y, right - left, bottom - FLOOR_Y);
    const vx = W / 2;
    for (let i = -34; i <= 34; i++) {
      const x0 = vx + i * 56;
      const x1 = vx + i * 116;
      poly(g, [[x0, FLOOR_Y], [x0 + 56, FLOOR_Y], [x1 + 116, bottom], [x1, bottom]]);
      g.fillStyle = `rgba(${i % 2 ? '28,22,20' : '140,118,98'}, ${0.08 + random() * 0.14})`;
      g.fill();
      g.strokeStyle = 'rgba(16,12,12,.75)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x0, FLOOR_Y);
      g.lineTo(x1, bottom);
      g.stroke();
    }
    blur(g, 14, () => {
      g.fillStyle = 'rgba(8,8,14,.65)';
      g.fillRect(left, FLOOR_Y - 6, right - left, 22);
    });

    // A small dark picture between the lamp and the window, hung a little crooked.
    g.save();
    g.translate(955, 300);
    g.rotate(0.022);
    g.fillStyle = 'rgba(0,0,0,.35)';
    g.fillRect(-46, -54, 100, 122);
    g.fillStyle = '#3a302a';
    g.fillRect(-50, -62, 100, 122);
    g.fillStyle = '#8a8674';
    g.fillRect(-41, -53, 82, 104);
    g.fillStyle = '#4b5650';
    g.fillRect(-32, -42, 64, 80);
    g.fillStyle = '#2b3230';
    g.beginPath();
    g.moveTo(-32, 38);
    g.quadraticCurveTo(-6, -4, 32, 18);
    g.lineTo(32, 38);
    g.fill();
    g.restore();

    frame(g, DOOR.x, DOOR.y, DOOR.w, DOOR.h, 26, false);
    frame(g, WINDOW.x, WINDOW.y, WINDOW.w, WINDOW.h, 24, true);
    // The two holes.
    g.clearRect(DOOR.x, DOOR.y, DOOR.w, DOOR.h);
    g.clearRect(WINDOW.x, WINDOW.y, WINDOW.w, WINDOW.h);
  });
}

function frame(g: G, x: number, y: number, w: number, h: number, m: number, sill: boolean) {
  blur(g, 12, () => {
    g.fillStyle = 'rgba(6,8,14,.6)';
    g.fillRect(x - m + 6, y - m + 8, w + m * 2, h + m + (sill ? m : 0));
  });
  g.fillStyle = '#8b8d8f';
  g.fillRect(x - m, y - m, w + m * 2, h + m + (sill ? m : 0));
  g.fillStyle = 'rgba(255,255,255,.18)';
  g.fillRect(x - m, y - m, w + m * 2, 3);
  g.fillRect(x - m, y - m, 3, h + m);
  g.fillStyle = 'rgba(10,12,20,.45)';
  g.fillRect(x - 7, y - 7, w + 14, h + 7 + (sill ? 7 : 0));
  if (sill) {
    g.fillStyle = '#a2a4a4';
    g.fillRect(x - m - 14, y + h + 8, w + m * 2 + 28, 20);
    g.fillStyle = 'rgba(8,10,16,.55)';
    g.fillRect(x - m - 8, y + h + 28, w + m * 2 + 16, 8);
  }
}

/** The bars of the window, in front of whatever is outside it. */
export function windowBars(q: number): Painting {
  return paint(WINDOW.x - 4, WINDOW.y - 4, WINDOW.w + 8, WINDOW.h + 8, q, g => {
    const cx = WINDOW.x + WINDOW.w / 2;
    const cy = WINDOW.y + WINDOW.h * 0.36;
    g.fillStyle = '#7c7f83';
    g.fillRect(cx - 7, WINDOW.y, 14, WINDOW.h);
    g.fillRect(WINDOW.x, cy - 6, WINDOW.w, 12);
    g.fillStyle = 'rgba(8,10,16,.5)';
    g.fillRect(cx + 3, WINDOW.y, 4, WINDOW.h);
    g.fillRect(WINDOW.x, cy + 3, WINDOW.w, 3);
  });
}

/** Curtains, tied back. Drawn over the wall on both sides of the window. */
export function curtain(q: number, side: -1 | 1): Painting {
  const x0 = side < 0 ? WINDOW.x - 92 : WINDOW.x + WINDOW.w - 34;
  return paint(x0, WINDOW.y - 62, 126, 640, q, g => {
    const cx = side < 0 ? WINDOW.x - 92 : WINDOW.x + WINDOW.w + 92;
    const reach = (k: number) => 118 - 62 * Math.sin(Math.min(1, k * 1.45) * Math.PI) ** 2 * (k < 0.69 ? 1 : 0);
    for (let i = 0; i < 9; i++) {
      const a = i / 9;
      const b = (i + 1) / 9;
      g.beginPath();
      for (let k = 0; k <= 1.001; k += 0.04) g.lineTo(cx - side * reach(k) * a, WINDOW.y - 60 + k * 630);
      for (let k = 1; k >= -0.001; k -= 0.04) g.lineTo(cx - side * reach(k) * b, WINDOW.y - 60 + k * 630);
      g.fillStyle = i % 2 ? '#3f3540' : '#5a4a56';
      g.fill();
    }
  });
}

/** The corridor beyond the door: a tunnel to a small far window. */
export function corridor(q: number): Painting {
  const m = 46;
  return paint(DOOR.x - m, DOOR.y - m, DOOR.w + m * 2, DOOR.h + m * 2, q, g => {
    const l = DOOR.x - m, r = DOOR.x + DOOR.w + m, t = DOOR.y - m, b = DOOR.y + DOOR.h + m;
    const fl = FAR.x - FAR.w / 2, fr = FAR.x + FAR.w / 2, ft = FAR.y - FAR.h / 2, fb = FAR.y + FAR.h / 2;
    const deep = (x0: number, y0: number, x1: number, y1: number, near: string, far: string) => linear(g, x0, y0, x1, y1, [[0, near], [1, far]]);
    g.fillStyle = deep(l, 0, fl, 0, '#343b49', '#59667a');
    poly(g, [[l, t], [fl, ft], [fl, fb], [l, b]]);
    g.fill();
    g.fillStyle = deep(r, 0, fr, 0, '#2c3340', '#526074');
    poly(g, [[r, t], [fr, ft], [fr, fb], [r, b]]);
    g.fill();
    g.fillStyle = deep(0, t, 0, ft, '#1c212c', '#465266');
    poly(g, [[l, t], [r, t], [fr, ft], [fl, ft]]);
    g.fill();
    g.fillStyle = deep(0, b, 0, fb, '#2f2a2a', '#66707e');
    poly(g, [[l, b], [r, b], [fr, fb], [fl, fb]]);
    g.fill();
    // Boards, skirting, and closed doors along the walls.
    g.strokeStyle = 'rgba(8,8,14,.6)';
    g.lineWidth = 1.6;
    for (let i = 1; i < 7; i++) {
      g.beginPath();
      g.moveTo(l + ((r - l) * i) / 7, b);
      g.lineTo(fl + ((fr - fl) * i) / 7, fb);
      g.stroke();
    }
    const along = (k: number, side: 'l' | 'r', v: number): [number, number] => {
      const x = side === 'l' ? l + (fl - l) * k : r + (fr - r) * k;
      const y0 = t + (ft - t) * k;
      const y1 = b + (fb - b) * k;
      return [x, y0 + (y1 - y0) * v];
    };
    for (const [side, k0, k1] of [['l', 0.42, 0.6], ['r', 0.3, 0.52], ['r', 0.72, 0.82], ['l', 0.78, 0.86]] as const) {
      poly(g, [along(k0, side, 0.22), along(k1, side, 0.22), along(k1, side, 1), along(k0, side, 1)]);
      g.fillStyle = 'rgba(12,14,22,.55)';
      g.fill();
      g.strokeStyle = 'rgba(150,165,190,.18)';
      g.lineWidth = 2;
      g.stroke();
    }
    // The far window: the only light down there, and what everything in the corridor is seen against.
    g.fillStyle = '#4b586c';
    g.fillRect(fl, ft, FAR.w, FAR.h);
    blur(g, 9, () => {
      g.fillStyle = 'rgba(190,212,240,.75)';
      g.fillRect(fl + 12, ft + 16, FAR.w - 24, FAR.h - 52);
    });
    g.fillStyle = '#d5e2f4';
    g.fillRect(fl + 15, ft + 20, FAR.w - 30, FAR.h - 60);
    g.fillStyle = '#3a4558';
    g.fillRect(FAR.x - 1.5, ft + 20, 3, FAR.h - 60);
    g.fillRect(fl + 15, FAR.y - 12, FAR.w - 30, 3);
    // Its light lying along the floor.
    blur(g, 10, () => {
      g.fillStyle = 'rgba(170,196,230,.32)';
      poly(g, [[fl + 16, fb], [fr - 16, fb], [FAR.x + 72, b], [FAR.x - 72, b]]);
      g.fill();
    });
  });
}

/** The door itself. Open against the wall at night; pulled almost shut by the morning. */
export function doorOpen(q: number): Painting {
  return paint(DOOR.x - 118, DOOR.y - 34, 100, DOOR.h + 80, q, g => {
    poly(g, [[DOOR.x - 24, DOOR.y], [DOOR.x - 104, DOOR.y - 28], [DOOR.x - 104, FLOOR_Y + 40], [DOOR.x - 24, FLOOR_Y]]);
    g.fillStyle = linear(g, DOOR.x - 104, 0, DOOR.x - 24, 0, [[0, '#878a8c'], [1, '#565b64']]);
    g.fill();
    g.strokeStyle = 'rgba(12,14,20,.5)';
    g.lineWidth = 3;
    poly(g, [[DOOR.x - 38, DOOR.y + 50], [DOOR.x - 88, DOOR.y + 34], [DOOR.x - 88, DOOR.y + 280], [DOOR.x - 38, DOOR.y + 280]]);
    g.stroke();
    poly(g, [[DOOR.x - 38, DOOR.y + 330], [DOOR.x - 88, DOOR.y + 336], [DOOR.x - 88, DOOR.y + 590], [DOOR.x - 38, DOOR.y + 568]]);
    g.stroke();
  });
}
export function doorAjar(q: number): Painting {
  return paint(DOOR.x, DOOR.y, DOOR.w, DOOR.h + 4, q, g => {
    // Hinged on the left; a crack of dark on the right.
    const edge = DOOR.x + DOOR.w - 34;
    poly(g, [[DOOR.x, DOOR.y], [edge, DOOR.y + 5], [edge, FLOOR_Y + 2], [DOOR.x, FLOOR_Y]]);
    g.fillStyle = linear(g, DOOR.x, 0, edge, 0, [[0, '#7c8084'], [1, '#989a9a']]);
    g.fill();
    g.fillStyle = '#5a5e64';
    g.fillRect(edge - 3, DOOR.y + 5, 5, DOOR.h);
    for (const [y, h] of [[48, 230], [320, 250]] as const) for (const x of [32, 146]) {
      g.strokeStyle = 'rgba(20,22,30,.45)';
      g.lineWidth = 3;
      g.strokeRect(DOOR.x + x, DOOR.y + y, 86, h);
      g.strokeStyle = 'rgba(255,255,255,.2)';
      g.lineWidth = 1.5;
      g.strokeRect(DOOR.x + x + 4, DOOR.y + y + 4, 78, h - 8);
    }
    g.fillStyle = radial(g, edge - 24, DOOR.y + 318, 12, [[0, '#e9d9a8'], [0.6, '#a08a54'], [1, '#4a3f28']]);
    g.beginPath();
    g.arc(edge - 22, DOOR.y + 320, 10, 0, 7);
    g.fill();
  });
}

/** A chest of drawers with the lamp on it. */
export function chest(q: number): Painting {
  return paint(600, 380, 330, 440, q, g => {
    blur(g, 18, () => { g.fillStyle = 'rgba(4,4,10,.7)'; g.fillRect(630, 780, 270, 22); });
    g.fillStyle = linear(g, 630, 0, 895, 0, [[0, '#5d4a3f'], [0.5, '#6f594a'], [1, '#4a3b34']]);
    g.fillRect(630, 572, 265, 214);
    g.fillStyle = '#836a57';
    g.fillRect(620, 560, 285, 15);
    for (let i = 0; i < 3; i++) {
      g.strokeStyle = 'rgba(18,12,10,.8)';
      g.lineWidth = 3;
      g.strokeRect(644, 586 + i * 66, 237, 56);
      g.fillStyle = '#b9a078';
      for (const x of [700, 825]) { g.beginPath(); g.arc(x, 614 + i * 66, 5, 0, 7); g.fill(); }
    }
    // A stopped clock and a glass of water.
    g.fillStyle = '#3d3a3c';
    g.beginPath(); g.arc(680, 540, 21, 0, 7); g.fill();
    g.fillStyle = '#cfcab8';
    g.beginPath(); g.arc(680, 540, 16, 0, 7); g.fill();
    g.strokeStyle = '#26262a'; g.lineWidth = 2.4;
    g.beginPath(); g.moveTo(680, 540); g.lineTo(680, 529); g.moveTo(680, 540); g.lineTo(688, 545); g.stroke();
    g.fillStyle = 'rgba(190,210,220,.4)';
    g.fillRect(840, 528, 22, 32);
    g.fillStyle = 'rgba(225,240,250,.55)';
    g.fillRect(840, 540, 22, 3);
    // Lamp: foot, stem, shade.
    g.fillStyle = '#7b6a52';
    g.beginPath(); g.ellipse(760, 558, 30, 7, 0, 0, 7); g.fill();
    g.fillRect(756, 500, 8, 58);
    poly(g, [[732, 424], [788, 424], [812, 502], [708, 502]]);
    g.fillStyle = linear(g, 708, 0, 812, 0, [[0, '#b39a72'], [0.5, '#f1dfb6'], [1, '#a48b66']]);
    g.fill();
  });
}

/** The end of the bed and the shape of your own feet. */
export function bed(q: number): Painting {
  return paint(300, 640, 1000, H + BLEED.y - 640, q, g => {
    const bottom = H + BLEED.y;
    blur(g, 22, () => { g.fillStyle = 'rgba(2,2,8,.7)'; g.fillRect(420, 760, 760, 60); });
    g.beginPath();
    g.moveTo(360, bottom);
    g.bezierCurveTo(390, 900, 420, 800, 470, 772);
    g.bezierCurveTo(540, 750, 610, 758, 660, 742);
    g.bezierCurveTo(700, 690, 760, 690, 786, 738);
    g.bezierCurveTo(800, 750, 822, 748, 836, 734);
    g.bezierCurveTo(866, 684, 930, 694, 962, 746);
    g.bezierCurveTo(1020, 760, 1080, 752, 1130, 776);
    g.bezierCurveTo(1180, 806, 1210, 900, 1245, bottom);
    g.closePath();
    g.fillStyle = linear(g, 0, 690, 0, 1000, [[0, '#8d8890'], [0.35, '#5f5b69'], [1, '#2e2d3a']]);
    g.fill();
    g.save();
    g.clip();
    blur(g, 7, () => {
      const random = seededRandom(4);
      for (let i = 0; i < 26; i++) {
        const x = 420 + random() * 780;
        g.strokeStyle = random() < 0.6 ? 'rgba(14,14,26,.4)' : 'rgba(210,205,215,.18)';
        g.lineWidth = 5 + random() * 13;
        g.beginPath();
        g.moveTo(x, 740 + random() * 40);
        g.bezierCurveTo(x + gaussian(random) * 30, 820, x + gaussian(random) * 60, 880, x + (x - 800) * 0.35, bottom);
        g.stroke();
      }
    });
    g.restore();
  });
}

// ---- outside ----------------------------------------------------------------------------------------------

const OUT = { x: WINDOW.x - 60, y: WINDOW.y - 50, w: WINDOW.w + 120, h: WINDOW.h + 100 };

export function sky(q: number, dawn: boolean): Painting {
  return paint(OUT.x, OUT.y, OUT.w, OUT.h, q, g => {
    const b = OUT.y + OUT.h;
    g.fillStyle = dawn
      ? linear(g, 0, OUT.y, 0, b, [[0, '#9fb4cf'], [0.45, '#f0c9a4'], [0.72, '#ffdca6'], [1, '#e8b48a']])
      : linear(g, 0, OUT.y, 0, b, [[0, '#33425e'], [0.6, '#6a7f9f'], [1, '#54667f']]);
    g.fillRect(OUT.x, OUT.y, OUT.w, OUT.h);
    const random = seededRandom(dawn ? 8 : 7);
    blur(g, 22, () => {
      for (let i = 0; i < 11; i++) {
        g.fillStyle = dawn ? `rgba(255,236,214,${0.1 + random() * 0.16})` : `rgba(${random() < 0.6 ? '24,32,50' : '160,180,210'},${0.12 + random() * 0.18})`;
        g.beginPath();
        g.ellipse(OUT.x + random() * OUT.w, OUT.y + random() * OUT.h * 0.6, 60 + random() * 90, 12 + random() * 20, 0, 0, 7);
        g.fill();
      }
      if (!dawn) {
        g.fillStyle = 'rgba(214,228,248,.85)';
        g.beginPath(); g.arc(1392, 205, 34, 0, 7); g.fill();
      }
    });
    if (!dawn) {
      blur(g, 2, () => { g.fillStyle = '#e4ecf8'; g.beginPath(); g.arc(1392, 205, 19, 0, 7); g.fill(); });
    }
    // A low hill and mist at its foot.
    blur(g, 3, () => {
      g.fillStyle = dawn ? '#8f8a8c' : '#2c3850';
      g.beginPath();
      g.moveTo(OUT.x, 440);
      g.bezierCurveTo(1130, 400, 1260, 452, 1390, 418);
      g.lineTo(OUT.x + OUT.w, 430);
      g.lineTo(OUT.x + OUT.w, b);
      g.lineTo(OUT.x, b);
      g.fill();
    });
  });
}

function tree(g: G, random: () => number, x: number, y: number, length: number, angle: number, width: number, depth: number) {
  const x1 = x + Math.cos(angle) * length;
  const y1 = y + Math.sin(angle) * length;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(x, y);
  g.quadraticCurveTo((x + x1) / 2 + gaussian(random) * length * 0.08, (y + y1) / 2, x1, y1);
  g.stroke();
  if (depth === 0) return;
  const n = 2 + (random() < 0.45 ? 1 : 0);
  for (let i = 0; i < n; i++) tree(g, random, x1, y1, length * (0.62 + random() * 0.2), angle + (i - (n - 1) / 2) * (0.55 + random() * 0.35) + gaussian(random) * 0.1, width * 0.62, depth - 1);
}

export function trees(q: number, near: boolean): Painting {
  return paint(OUT.x, OUT.y, OUT.w, OUT.h, q, g => {
    const random = seededRandom(near ? 21 : 34);
    g.strokeStyle = near ? '#0e131d' : '#222c3e';
    g.fillStyle = g.strokeStyle;
    const b = OUT.y + OUT.h;
    const draw = () => {
      for (const [x, size, width] of near ? [[1082, 150, 21], [1452, 170, 26]] as const : [[1125, 95, 9], [1168, 80, 7], [1236, 104, 10], [1297, 78, 7], [1352, 92, 9], [1420, 88, 8]] as const) {
        tree(g, random, x, near ? b : 470, size, -Math.PI / 2 + gaussian(random) * 0.05, width, near ? 5 : 5);
      }
      // Grass and hedge.
      g.beginPath();
      g.moveTo(OUT.x, b);
      const base = near ? 556 : 462;
      for (let x = OUT.x; x <= OUT.x + OUT.w; x += 7) g.lineTo(x, base - random() * (near ? 22 : 14) - Math.sin(x / 40) * 6);
      g.lineTo(OUT.x + OUT.w, b);
      g.fill();
    };
    if (near) draw();
    else blur(g, 1.2, draw);
  });
}

// ---- the Tall One -----------------------------------------------------------------------------------------
// Far off, it could be a person in a long coat. High shoulders, arms with one joint too many, and a head that
// has tipped further over every time you see it, until it is lying on its side.

const TALL_DARK = '#05070c';

function tallFigure(g: G, p: Standing, alt: number, gentle: boolean) {
  const u = p.h;
  const X = (x: number) => p.x + x * u;
  const Y = (y: number) => p.y + y * u;
  const draw = () => {
    g.fillStyle = g.strokeStyle = TALL_DARK;
    g.beginPath();
    g.moveTo(X(-0.1), Y(0));
    g.bezierCurveTo(X(-0.055), Y(-0.25), X(-0.06), Y(-0.5), X(-0.125), Y(-0.76));
    g.bezierCurveTo(X(-0.15), Y(-0.87), X(-0.11), Y(-0.905), X(-0.03), Y(-0.925));
    g.bezierCurveTo(X(0.05), Y(-0.925), X(0.145), Y(-0.89), X(0.125), Y(-0.76));
    g.bezierCurveTo(X(0.06), Y(-0.5), X(0.05), Y(-0.25), X(0.09), Y(0));
    // An uneven hem.
    const hem = seededRandom(17);
    for (let i = 0; i <= 11; i++) g.lineTo(X(0.09 - (i * 0.19) / 11), Y(-0.012 * hem() + 0.003));
    g.fill();
    // Arms: shoulder, elbow, a second elbow, a long hand.
    p.hands.forEach(([hx, hy], i) => {
      const s = i ? 1 : -1;
      const sway = alt * 0.012 * s;
      const sx = 0.105 * s, sy = -0.85;
      const ex = hx * 0.62 + s * 0.075 + sway, ey = sy + (hy - sy) * 0.42;
      const fx = hx + s * 0.035, fy = sy + (hy - sy) * 0.78;
      g.lineWidth = u * 0.03;
      g.beginPath(); g.moveTo(X(sx), Y(sy)); g.lineTo(X(ex), Y(ey)); g.stroke();
      g.lineWidth = u * 0.021;
      g.beginPath(); g.moveTo(X(ex), Y(ey)); g.lineTo(X(fx), Y(fy)); g.lineTo(X(hx + sway), Y(hy)); g.stroke();
      g.lineWidth = Math.max(0.7, u * 0.0075);
      for (let f = -2; f <= 2; f++) {
        g.beginPath();
        g.moveTo(X(hx + sway), Y(hy));
        g.quadraticCurveTo(X(hx + sway + f * 0.012), Y(hy + 0.045), X(hx + sway + f * 0.02 + s * 0.004), Y(hy + 0.1 - Math.abs(f) * 0.012));
        g.stroke();
      }
    });
    // Neck and head.
    const n = p.neck;
    const hx = 0.002 + n * 0.062;
    const hy = -0.99 + n * 0.022;
    g.lineWidth = u * 0.036;
    g.beginPath();
    g.moveTo(X(-0.004), Y(-0.89));
    g.quadraticCurveTo(X(-0.006), Y(-0.94), X(hx - n * 0.024), Y(hy + 0.03));
    g.stroke();
    g.save();
    g.translate(X(hx), Y(hy));
    g.rotate(p.tip + alt * 0.09);
    g.beginPath();
    // Long and narrow, heavier at the crown than at the jaw.
    g.moveTo(-0.034 * u, -0.02 * u);
    g.bezierCurveTo(-0.04 * u, -0.078 * u, 0.04 * u, -0.078 * u, 0.034 * u, -0.02 * u);
    g.bezierCurveTo(0.031 * u, 0.012 * u, 0.026 * u, 0.034 * u, 0.018 * u, 0.056 * u);
    g.bezierCurveTo(0.01 * u, 0.066 * u, -0.01 * u, 0.066 * u, -0.018 * u, 0.056 * u);
    g.bezierCurveTo(-0.026 * u, 0.034 * u, -0.031 * u, 0.012 * u, -0.034 * u, -0.02 * u);
    g.fill();
    g.restore();
  };
  // Far away it is a little lost in the air of the corridor.
  if (p.h < 300) blur(g, p.h < 150 ? 0.9 : 0.7, draw);
  else draw();
  // A cold rim from the far window along its shoulders.
  if (p.h > 150 && !gentle) {
    g.save();
    g.strokeStyle = 'rgba(150,180,220,.22)';
    g.lineWidth = Math.max(1, u * 0.004);
    g.beginPath();
    g.moveTo(X(-0.125), Y(-0.76));
    g.bezierCurveTo(X(-0.15), Y(-0.87), X(-0.11), Y(-0.905), X(-0.03), Y(-0.925));
    g.stroke();
    g.restore();
  }
}

/** The Tall One at one of its places: walking up the corridor, then coming round the frame. */
export function tall(q: number, place: number, gentle: boolean): Painting {
  const alt = stance(place);
  if (place >= LEANING) return tallLeaning(q, place, alt, gentle);
  const p = standing(place);
  const reach = p.h * 0.45;
  return paint(p.x - reach, p.y - p.h * 1.1, reach * 2, p.h * 1.12 + 12, q, g => tallFigure(g, p, alt, gentle));
}

/** Too tall to stand in the doorway: it comes round the frame from the side, its head let down under the lintel. */
function tallLeaning(q: number, place: number, alt: number, gentle: boolean): Painting {
  const at = leaning(place);
  return paint(DOOR.x - 60, DOOR.y - 60, DOOR.w + 120, DOOR.h + 90, q, g => {
    g.fillStyle = g.strokeStyle = TALL_DARK;
    const right = DOOR.x + at.far;
    const left = DOOR.x + at.coat;
    // Shoulder and coat, coming round the right-hand side.
    g.beginPath();
    g.moveTo(right - 34, DOOR.y - 60);
    g.lineTo(left + 130, DOOR.y - 60);
    g.bezierCurveTo(left + 120, DOOR.y + 40, left + 186, DOOR.y + 110, left + 178, DOOR.y + 250);
    g.bezierCurveTo(left + 172, DOOR.y + 420, left + 200, DOOR.y + 520, left + 182, FLOOR_Y + 20);
    g.lineTo(right - 14, FLOOR_Y + 20);
    g.bezierCurveTo(right - 34, DOOR.y + 480, right - 30, DOOR.y + 320, right, DOOR.y + 150);
    g.bezierCurveTo(right + 8, DOOR.y + 60, right - 10, DOOR.y, right - 34, DOOR.y - 60);
    g.fill();
    // It leans in from the right. Only the upper half of the head comes clear of the dark.
    const hx = at.x + alt * 4;
    const hy = at.y + alt * 6;
    const k = at.scale;
    g.beginPath();
    g.moveTo(Math.max(left + 150, hx + 40), DOOR.y + 60);
    g.bezierCurveTo(left + 150, DOOR.y + 110, hx + 30 * k, hy - 50 * k, hx + 12 * k, hy - 34 * k);
    g.lineTo(hx + 36 * k, hy + 40 * k);
    g.lineTo(left + 220, DOOR.y + 330);
    g.lineTo(left + 220, DOOR.y + 60);
    g.fill();
    g.save();
    g.translate(hx, hy);
    g.rotate(-1.18 + alt * 0.07);
    g.scale(k, k);
    g.beginPath();
    g.moveTo(-46, -20);
    g.bezierCurveTo(-54, -104, 54, -104, 46, -20);
    g.bezierCurveTo(42, 20, 34, 52, 24, 78);
    g.lineTo(-24, 78);
    g.bezierCurveTo(-34, 52, -42, 20, -46, -20);
    g.fill();
    if (!gentle) {
      g.strokeStyle = 'rgba(150,180,220,.3)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(-46, -20);
      g.bezierCurveTo(-54, -104, 54, -104, 46, -20);
      g.stroke();
    }
    g.restore();
  });
}
/** Its eyes, one above the other because the head is on its side. */
export function tallEyes(place: number): [{ x: number; y: number }, { x: number; y: number }] {
  const { x, y, scale } = leaning(place);
  const alt = stance(place);
  return [{ x: x + alt * 4 - 14 * scale, y: y + alt * 6 - 28 * scale }, { x: x + alt * 4 - 11 * scale, y: y + alt * 6 + 16 * scale }];
}

/** Fingers round the frame: they lie on the wall, in the room. */
export function fingers(q: number): Painting {
  const r = DOOR.x + DOOR.w;
  return paint(r - 40, DOOR.y + 190, 130, 260, q, g => {
    const finger = (y: number, length: number, bend: number) => {
      g.strokeStyle = 'rgba(0,0,0,.4)';
      for (const [dx, dy, colour, w] of [[5, 9, 'rgba(0,0,0,.45)', 13], [0, 0, '#0b0e15', 13]] as const) {
        g.strokeStyle = colour;
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(r - 24 + dx, y + dy);
        g.lineTo(r + 14 + dx, y - 10 + dy);
        g.lineTo(r + 14 + length * 0.55 + dx, y - 4 + bend * 0.4 + dy);
        g.lineTo(r + 14 + length + dx, y + bend + dy);
        g.stroke();
      }
      g.strokeStyle = 'rgba(140,165,200,.3)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(r + 12, y - 15);
      g.lineTo(r + 14 + length * 0.55, y - 9 + bend * 0.4);
      g.stroke();
    };
    finger(DOOR.y + 236, 40, 16);
    finger(DOOR.y + 272, 52, 20);
    finger(DOOR.y + 310, 56, 22);
    finger(DOOR.y + 350, 47, 24);
    finger(DOOR.y + 392, 30, 26);
  });
}

// ---- the Face -----------------------------------------------------------------------------------------------
// Easy to take for the moon in the glass. Too long, the eyes too low and too far apart, hair like wet roots,
// and a mouth that is only a shadow, so there is no expression to read.

const HOLLOW = { x: 0.43, y: 0.12 } as const;

export function face(q: number, place: number, gentle: boolean): Painting {
  return paint(OUT.x, OUT.y, OUT.w, OUT.h, q, g => faceFigure(g, facePlace(place), stance(place), gentle));
}

function faceFigure(g: G, p: FacePlace, alt: number, gentle: boolean) {
    const { r } = p;
    const random = seededRandom(94);
    g.save();
    g.translate(p.x + alt * r * 0.05, p.y + alt * r * 0.03);
    // Something dark holding it up.
    blur(g, Math.max(1, r * 0.03), () => {
      g.fillStyle = '#080b12';
      g.beginPath();
      g.moveTo(-r * 0.34, r * 0.6);
      g.bezierCurveTo(-r * 0.4, r * 1.2, -r * 1.25, r * 1.2, -r * 1.35, r * 2.1);
      g.lineTo(-r * 1.2, r * 4.6);
      g.lineTo(r * 1.2, r * 4.6);
      g.lineTo(r * 1.35, r * 2.1);
      g.bezierCurveTo(r * 1.25, r * 1.2, r * 0.4, r * 1.2, r * 0.34, r * 0.6);
      g.fill();
    });
    g.rotate(p.turn + alt * 0.06);
    const outline = () => {
      g.beginPath();
      g.moveTo(-r * 0.86, -r * 0.28);
      g.bezierCurveTo(-r * 0.88, -r * 0.92, -r * 0.42, -r * 1.12, 0, -r * 1.12);
      g.bezierCurveTo(r * 0.42, -r * 1.12, r * 0.88, -r * 0.92, r * 0.86, -r * 0.28);
      g.bezierCurveTo(r * 0.85, r * 0.3, r * 0.5, r * 0.62, r * 0.4, r * 0.86);
      g.bezierCurveTo(r * 0.28, r * 1.1, -r * 0.28, r * 1.1, -r * 0.4, r * 0.86);
      g.bezierCurveTo(-r * 0.5, r * 0.62, -r * 0.85, r * 0.3, -r * 0.86, -r * 0.28);
    };
    const soft = gentle ? r * 0.16 + 2 : 0.6 + 1.2 * (1 - p.detail) ** 2;
    blur(g, soft, () => {
      outline();
      g.fillStyle = radial(g, -r * 0.22, -r * 0.5, r * 1.75, [[0, '#dadfd8'], [0.32, '#a9b3b1'], [0.62, '#5f6b72'], [0.9, '#26303a'], [1, '#1a222b']]);
      g.fill();
    });
    if (!gentle) {
      g.save();
      outline();
      g.clip();
      const d = p.detail;
      // Blotches, as if it had been under water.
      blur(g, r * 0.07, () => {
        for (let i = 0; i < 16 * d; i++) {
          g.fillStyle = `rgba(${random() < 0.6 ? '70,86,92' : '225,228,218'},${0.1 + random() * 0.16})`;
          g.beginPath();
          g.ellipse((random() * 2 - 1) * r, (random() * 1.8 - 0.9) * r, r * (0.1 + random() * 0.22), r * (0.06 + random() * 0.15), random() * 3, 0, 7);
          g.fill();
        }
      });
      // Sockets, cheeks and mouth: all of it soft shadow.
      blur(g, r * 0.075, () => {
        g.fillStyle = `rgba(6,8,14,${0.35 + 0.5 * d})`;
        for (const t of [-1, 1]) {
          g.beginPath();
          g.ellipse(t * r * HOLLOW.x, r * HOLLOW.y, r * 0.2, r * 0.19, t * 0.3, 0, 7);
          g.fill();
        }
        if (d > 0.5) {
          g.fillStyle = 'rgba(14,18,26,.5)';
          for (const t of [-1, 1]) {
            g.beginPath();
            g.ellipse(t * r * 0.5, r * 0.56, r * 0.13, r * 0.36, t * 0.35, 0, 7);
            g.fill();
          }
          g.fillStyle = 'rgba(8,9,15,.8)';
          g.beginPath();
          g.ellipse(0, r * 0.76, r * 0.17, r * 0.07, 0, 0, 7);
          g.fill();
          g.fillStyle = 'rgba(12,15,22,.5)';
          g.beginPath();
          g.ellipse(r * 0.05, r * 0.42, r * 0.08, r * 0.15, 0.1, 0, 7);
          g.fill();
        }
      });
      blur(g, r * 0.03, () => {
        g.fillStyle = `rgba(1,2,4,${0.9 * d})`;
        for (const t of [-1, 1]) {
          g.beginPath();
          g.ellipse(t * r * HOLLOW.x, r * (HOLLOW.y + 0.02), r * 0.115, r * 0.1, t * 0.3, 0, 7);
          g.fill();
        }
      });
      g.restore();
      // Hair.
      if (d > 0.3) {
        g.strokeStyle = 'rgba(8,11,17,.92)';
        // Many thin wet strands, parted, lying close to the skull and running past the jaw.
        for (let i = 0; i < 74; i++) {
          const side = i % 2 ? 1 : -1;
          const k = random() ** 0.8;
          const reach = r * (0.5 + 0.42 * k);
          const x0 = r * (0.06 + side * 0.03 + gaussian(random) * 0.03);
          g.globalAlpha = 0.55 + random() * 0.45;
          g.lineWidth = Math.max(0.6, r * (0.008 + random() * 0.022));
          g.beginPath();
          g.moveTo(x0, -r * 1.13);
          g.bezierCurveTo(side * reach * 0.7, -r * (1.12 - 0.1 * k), side * reach * (1.02 + random() * 0.06), -r * (0.7 - 0.2 * random()), side * reach * (1.0 + random() * 0.05), -r * 0.1);
          g.quadraticCurveTo(side * reach * (0.98 + random() * 0.1), r * 0.5, side * reach * (0.8 + random() * 0.35), r * (0.55 + random() * 1.1) * (0.35 + 0.65 * k));
          g.stroke();
        }
        g.globalAlpha = 1;
      }
    }
    g.restore();
}

/** Where the Face's two eyes are, in the drawing. */
export function faceEyes(place: number): [{ x: number; y: number }, { x: number; y: number }] {
  const p = facePlace(place);
  const alt = stance(place);
  const a = p.turn + alt * 0.06;
  const at = (s: number) => {
    const x = s * p.r * HOLLOW.x;
    const y = p.r * HOLLOW.y;
    return { x: p.x + alt * p.r * 0.05 + x * Math.cos(a) - y * Math.sin(a), y: p.y + alt * p.r * 0.03 + x * Math.sin(a) + y * Math.cos(a) };
  };
  return [at(-1), at(1)];
}

/** The shape of one long hand, palm at the origin. */
function hand(g: G, grow: number) {
  g.beginPath();
  g.ellipse(0, 26, 30 + grow, 37 + grow, 0.08, 0, 7);
  g.fill();
  for (const [fx, fy, bx, by, w] of [[-37, -46, -21, 10, 13], [-19, -84, -9, 2, 14], [4, -94, 4, 0, 14], [27, -76, 16, 6, 13], [51, 4, 20, 34, 14]] as const) {
    g.lineWidth = w + grow * 2;
    g.beginPath();
    g.moveTo(bx, by);
    g.quadraticCurveTo((bx + fx) / 2 + 3, (by + fy) / 2, fx, fy);
    g.stroke();
  }
}

/** One long hand flat on the glass. */
export function palm(q: number, x: number, y: number, mirror: boolean): Painting {
  return paint(x - 76, y - 112, 152, 204, q, g => {
    g.translate(x, y);
    if (mirror) g.scale(-1, 1);
    g.fillStyle = g.strokeStyle = 'rgba(8,11,17,.85)';
    blur(g, 1.5, () => hand(g, 2));
    g.fillStyle = g.strokeStyle = '#69767b';
    blur(g, 1.6, () => hand(g, -2.5));
    // Pressed flat: the pads go pale.
    g.fillStyle = 'rgba(214,220,212,.7)';
    blur(g, 4, () => {
      g.beginPath(); g.ellipse(-2, 34, 18, 20, 0, 0, 7); g.fill();
      for (const [fx, fy] of [[-37, -46], [-19, -84], [4, -94], [27, -76], [51, 4]] as const) { g.beginPath(); g.ellipse(fx, fy + 4, 5, 8, 0, 0, 7); g.fill(); }
    });
  });
}

/** The window in the morning, misted over, with two hands' worth wiped clear and running. */
export function mistedGlass(q: number): Painting {
  return paint(WINDOW.x, WINDOW.y, WINDOW.w, WINDOW.h, q, g => {
    const random = seededRandom(61);
    g.fillStyle = linear(g, 0, WINDOW.y, 0, WINDOW.y + WINDOW.h, [[0, 'rgba(236,228,220,.5)'], [0.4, 'rgba(240,232,222,.78)'], [1, 'rgba(226,218,212,.86)']]);
    g.fillRect(WINDOW.x, WINDOW.y, WINDOW.w, WINDOW.h);
    g.globalCompositeOperation = 'destination-out';
    for (const p of PALMS) {
      g.save();
      g.translate(p.x + (p.mirror ? -6 : 6), p.y);
      if (p.mirror) g.scale(-1, 1);
      g.fillStyle = g.strokeStyle = 'rgba(0,0,0,.95)';
      blur(g, 1.6, () => hand(g, -1));
      // Water runs down from the heel of the hand and the fingertips.
      for (let i = 0; i < 6; i++) {
        const x = -28 + i * 11 + random() * 5;
        g.lineWidth = 1.5 + random() * 2;
        g.beginPath();
        g.moveTo(x, 40);
        g.lineTo(x + random() * 2, 84 + random() * 95);
        g.stroke();
      }
      g.restore();
    }
  });
}
export const PALMS = [{ x: 1124, y: 418, mirror: false }, { x: 1402, y: 398, mirror: true }] as const;

/** Breath on the glass. */
export function breath(q: number): Painting {
  return paint(1130, 380, 250, 170, q, g => {
    blur(g, 20, () => {
      g.fillStyle = 'rgba(205,218,230,.6)';
      g.beginPath(); g.ellipse(1255, 470, 74, 38, 0, 0, 7); g.fill();
    });
  });
}

/** The way it stands in the room at the end: the last thing seen before the dark. */
export function through(q: number, side: 'door' | 'window', gentle: boolean): Painting {
  return paint(-60, -120, W + 120, H + 260, q, g => {
    if (side === 'door') {
      tallFigure(g, { x: 560, y: 985, h: 890, neck: 1.05, tip: 0.95, hands: [[-0.27, -0.12], [0.36, -0.36]] }, 0, gentle);
      return;
    }
    // Over the sill and at the foot of the bed, turned toward you.
    faceFigure(g, { x: 1010, y: 400, r: 225, turn: 0.16, detail: 1 }, 0, gentle);
  });
}

/** A soft round dot, for dust, eyes and drops. */
export function dot(size: number, core: string, edge: string, hard = 0.2): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.fillStyle = radial(g, size / 2, size / 2, size / 2, [[0, core], [hard, core], [1, edge]]);
  g.fillRect(0, 0, size, size);
  return canvas;
}
