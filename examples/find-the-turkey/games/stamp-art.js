// Stamp art for the calibration game.
// The odd stamp differs only at its centre, so spotting it needs a direct look.
import { PAL } from './stage.js';

/** Shown in the warm-up round, then never again. */
export const WARMUP_KIND = 'cat';
/** Easier kinds first; the quick preset uses three from tier 1 and one from tier 2. */
export const STAMP_TIERS = [
  ['bigspin', 'owl', 'clock', 'frog', 'ghost'],
  ['house', 'mug', 'cactus', 'robot', 'fish', 'penguin'],
  ['key', 'mushroom', 'compass', 'sun', 'letter'],
];
export function drawStampIcon(g, kind, odd, x, y, s = 18) {
  g.save();
  g.translate(x, y);
  g.strokeStyle = PAL.ink;
  g.fillStyle = PAL.ink;
  g.lineWidth = 1.85;
  g.lineCap = 'round'; g.lineJoin = 'round';

  if (kind === 'bigspin') {
    g.save();
    if (odd) g.rotate(-0.46);
    g.fillStyle = '#142418';
    g.beginPath();
    g.roundRect(-s * 0.78, -s * 0.14, s * 1.56, s * 0.28, s * 0.14);
    g.fill(); g.stroke();
    g.fillStyle = '#93f099';
    g.beginPath();
    g.roundRect(-s * 0.44, -s * 0.06, s * 0.88, s * 0.12, s * 0.06);
    g.fill();
    g.fillStyle = '#7760fb';
    g.beginPath();
    g.arc(-s * 0.42, s * 0.26, s * 0.15, 0, 7);
    g.arc(s * 0.42, s * 0.26, s * 0.15, 0, 7);
    g.fill(); g.stroke();
    g.restore();
    if (odd) {
      g.strokeStyle = '#7760fb';
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(0, 0, s * 0.82, -Math.PI * 0.82, -Math.PI * 0.32);
      g.moveTo(Math.cos(Math.PI * 0.18) * s * 0.82, Math.sin(Math.PI * 0.18) * s * 0.82);
      g.arc(0, 0, s * 0.82, Math.PI * 0.18, Math.PI * 0.68);
      g.stroke();
    }
  } else if (kind === 'cat') {
    g.beginPath();
    g.moveTo(-s * 0.70, -s * 0.24); g.lineTo(-s * 0.64, -s * 0.90); g.lineTo(-s * 0.18, -s * 0.56);
    g.quadraticCurveTo(0, -s * 0.64, s * 0.18, -s * 0.56);
    g.lineTo(s * 0.64, -s * 0.90); g.lineTo(s * 0.70, -s * 0.24);
    g.arc(0, s * 0.08, s * 0.72, -0.35, Math.PI + 0.35);
    g.closePath();
    g.fillStyle = '#efe4cf'; g.fill(); g.stroke();
    g.lineWidth = 1.3;
    g.beginPath();
    g.moveTo(-s * 0.44, s * 0.24); g.lineTo(-s * 0.78, s * 0.20);
    g.moveTo(-s * 0.42, s * 0.34); g.lineTo(-s * 0.74, s * 0.38);
    g.moveTo(s * 0.44, s * 0.24);  g.lineTo(s * 0.78, s * 0.20);
    g.moveTo(s * 0.42, s * 0.34);  g.lineTo(s * 0.74, s * 0.38);
    g.stroke();
    g.fillStyle = PAL.terra; g.beginPath(); g.arc(0, s * 0.22, s * 0.10, 0, 7); g.fill();
    g.lineWidth = 1.85;
    if (odd) {
      g.fillStyle = PAL.ink;
      g.beginPath(); g.arc(-s * 0.27, -s * 0.04, s * 0.15, 0, 7); g.arc(s * 0.27, -s * 0.04, s * 0.15, 0, 7); g.fill();
      g.fillStyle = PAL.card;
      g.beginPath(); g.arc(-s * 0.31, -s * 0.09, s * 0.05, 0, 7); g.arc(s * 0.23, -s * 0.09, s * 0.05, 0, 7); g.fill();
    } else {
      g.beginPath();
      g.arc(-s * 0.27, -s * 0.02, s * 0.14, 0.15, Math.PI - 0.15);
      g.moveTo(s * 0.13, -s * 0.02);
      g.arc(s * 0.27, -s * 0.02, s * 0.14, 0.15, Math.PI - 0.15);
      g.stroke();
    }
  } else if (kind === 'owl') {
    g.fillStyle = '#e6cfa8';
    g.beginPath();
    g.moveTo(-s * 0.62, -s * 0.42); g.lineTo(-s * 0.72, -s * 0.86); g.lineTo(-s * 0.24, -s * 0.62);
    g.quadraticCurveTo(0, -s * 0.68, s * 0.24, -s * 0.62);
    g.lineTo(s * 0.72, -s * 0.86); g.lineTo(s * 0.62, -s * 0.42);
    g.arc(0, s * 0.06, s * 0.70, -0.52, Math.PI + 0.52);
    g.closePath();
    g.fill(); g.stroke();
    g.fillStyle = PAL.card; g.lineWidth = 1.5;
    g.beginPath(); g.arc(-s * 0.28, -s * 0.06, s * 0.25, 0, 7); g.fill(); g.stroke();
    g.beginPath(); g.arc(s * 0.28, -s * 0.06, s * 0.25, 0, 7); g.fill(); g.stroke();
    g.fillStyle = PAL.terra;
    g.beginPath(); g.moveTo(0, s * 0.06); g.lineTo(s * 0.13, s * 0.24); g.lineTo(0, s * 0.36); g.lineTo(-s * 0.13, s * 0.24); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = PAL.ink; g.lineWidth = 2.0;
    g.beginPath(); g.arc(-s * 0.28, -s * 0.06, s * 0.11, 0, 7); g.fill();
    if (odd) {
      g.beginPath(); g.moveTo(s * 0.14, -s * 0.06); g.quadraticCurveTo(s * 0.28, -s * 0.16, s * 0.42, -s * 0.06); g.stroke();
    } else {
      g.beginPath(); g.arc(s * 0.28, -s * 0.06, s * 0.11, 0, 7); g.fill();
    }
  } else if (kind === 'clock') {
    g.fillStyle = PAL.brass;
    g.beginPath(); g.arc(0, -s * 0.84, s * 0.15, 0, 7); g.fill(); g.stroke();
    g.fillStyle = '#efe6d5';
    g.beginPath(); g.arc(0, s * 0.04, s * 0.74, 0, 7); g.fill(); g.stroke();
    g.lineWidth = 1.4;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      g.beginPath(); g.moveTo(Math.cos(a) * s * 0.54, s * 0.04 + Math.sin(a) * s * 0.54);
      g.lineTo(Math.cos(a) * s * 0.65, s * 0.04 + Math.sin(a) * s * 0.65); g.stroke();
    }
    g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(0, s * 0.04); g.lineTo(0, -s * 0.44);
    g.moveTo(0, s * 0.04); g.lineTo(odd ? -s * 0.42 : s * 0.42, s * 0.04);
    g.stroke();
    g.fillStyle = PAL.terra; g.beginPath(); g.arc(0, s * 0.04, s * 0.11, 0, 7); g.fill();
  } else if (kind === 'frog') {
    g.fillStyle = PAL.sage;
    g.beginPath(); g.arc(-s * 0.42, -s * 0.42, s * 0.28, 0, 7); g.fill(); g.stroke();
    g.beginPath(); g.arc(s * 0.42, -s * 0.42, s * 0.28, 0, 7); g.fill(); g.stroke();
    g.beginPath(); g.ellipse(0, s * 0.12, s * 0.74, s * 0.56, 0, 0, 7); g.fill(); g.stroke();
    g.fillStyle = PAL.card;
    g.beginPath(); g.arc(-s * 0.42, -s * 0.42, s * 0.16, 0, 7); g.arc(s * 0.42, -s * 0.42, s * 0.16, 0, 7); g.fill();
    g.fillStyle = PAL.ink;
    g.beginPath(); g.arc(-s * 0.42, -s * 0.42, s * 0.08, 0, 7); g.arc(s * 0.42, -s * 0.42, s * 0.08, 0, 7); g.fill();
    g.fillStyle = 'rgba(224,122,95,0.55)';
    g.beginPath(); g.arc(-s * 0.46, s * 0.14, s * 0.11, 0, 7); g.arc(s * 0.46, s * 0.14, s * 0.11, 0, 7); g.fill();
    g.beginPath(); g.arc(0, s * 0.02, s * 0.34, 0.28, Math.PI - 0.28); g.stroke();
    if (odd) {
      g.fillStyle = PAL.terra; g.lineWidth = 1.65;
      g.beginPath();
      g.moveTo(-s * 0.14, s * 0.33); g.lineTo(-s * 0.14, s * 0.56);
      g.arc(0, s * 0.56, s * 0.14, Math.PI, 0, true);
      g.lineTo(s * 0.14, s * 0.33); g.closePath(); g.fill(); g.stroke();
      g.lineWidth = 1.1;
      g.beginPath(); g.moveTo(0, s * 0.37); g.lineTo(0, s * 0.56); g.stroke();
    }
  } else if (kind === 'ghost') {
    g.fillStyle = '#f2ebdc';
    g.beginPath();
    g.arc(0, -s * 0.14, s * 0.62, Math.PI, 0);
    g.lineTo(s * 0.62, s * 0.64);
    g.quadraticCurveTo(s * 0.42, s * 0.44, s * 0.22, s * 0.64);
    g.quadraticCurveTo(0, s * 0.44, -s * 0.22, s * 0.64);
    g.quadraticCurveTo(-s * 0.42, s * 0.44, -s * 0.62, s * 0.64);
    g.closePath(); g.fill(); g.stroke();
    if (odd) {
      g.beginPath();
      g.moveTo(-s * 0.36, -s * 0.08); g.quadraticCurveTo(-s * 0.24, -s * 0.24, -s * 0.12, -s * 0.08);
      g.moveTo(s * 0.12, -s * 0.08);  g.quadraticCurveTo(s * 0.24, -s * 0.24, s * 0.36, -s * 0.08);
      g.stroke();
      g.beginPath(); g.arc(0, s * 0.06, s * 0.19, 0.22, Math.PI - 0.22); g.stroke();
    } else {
      g.fillStyle = PAL.ink;
      g.beginPath(); g.ellipse(-s * 0.23, -s * 0.12, s * 0.09, s * 0.13, 0, 0, 7); g.fill();
      g.beginPath(); g.ellipse(s * 0.23, -s * 0.12, s * 0.09, s * 0.13, 0, 0, 7); g.fill();
      g.beginPath(); g.arc(0, s * 0.18, s * 0.11, 0, 7); g.stroke();
    }
  } else if (kind === 'house') {
    g.fillStyle = '#e8dcc8';
    g.beginPath(); g.rect(-s * 0.62, -s * 0.06, s * 1.24, s * 0.84); g.fill(); g.stroke();
    g.fillStyle = PAL.terra;
    g.beginPath(); g.moveTo(-s * 0.82, 0); g.lineTo(0, -s * 0.78); g.lineTo(s * 0.82, 0); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = PAL.ochre;
    g.beginPath(); g.rect(-s * 0.30, s * 0.14, s * 0.60, s * 0.50); g.fill(); g.stroke();
    if (odd) {
      g.fillStyle = PAL.ink;
      g.beginPath();
      g.moveTo(-s * 0.18, s * 0.44); g.lineTo(-s * 0.18, s * 0.24); g.lineTo(-s * 0.07, s * 0.34);
      g.lineTo(s * 0.07, s * 0.34); g.lineTo(s * 0.18, s * 0.24); g.lineTo(s * 0.18, s * 0.44);
      g.lineTo(s * 0.18, s * 0.63); g.lineTo(-s * 0.18, s * 0.63); g.closePath(); g.fill();
      g.fillStyle = PAL.ochre;
      g.beginPath(); g.arc(-s * 0.08, s * 0.44, s * 0.04, 0, 7); g.arc(s * 0.08, s * 0.44, s * 0.04, 0, 7); g.fill();
    } else {
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(0, s * 0.14); g.lineTo(0, s * 0.64);
      g.moveTo(-s * 0.30, s * 0.39); g.lineTo(s * 0.30, s * 0.39);
      g.stroke();
    }
  } else if (kind === 'mug') {
    g.fillStyle = '#efe6d5';
    g.beginPath(); g.roundRect(-s * 0.56, -s * 0.08, s * 0.90, s * 0.84, 4); g.fill(); g.stroke();
    g.fillStyle = PAL.terra; g.fillRect(-s * 0.50, s * 0.06, s * 0.78, s * 0.13);
    g.beginPath(); g.arc(s * 0.34, s * 0.32, s * 0.25, -Math.PI / 2, Math.PI / 2); g.stroke();
    g.lineWidth = 1.7;
    if (odd) {
      g.beginPath();
      g.moveTo(-s * 0.11, -s * 0.22);
      g.bezierCurveTo(-s * 0.42, -s * 0.44, -s * 0.36, -s * 0.78, -s * 0.11, -s * 0.56);
      g.bezierCurveTo(s * 0.14, -s * 0.78, s * 0.20, -s * 0.44, -s * 0.11, -s * 0.22);
      g.stroke();
    } else {
      g.beginPath();
      g.moveTo(-s * 0.26, -s * 0.24); g.quadraticCurveTo(-s * 0.36, -s * 0.48, -s * 0.22, -s * 0.70);
      g.moveTo(s * 0.04, -s * 0.24);  g.quadraticCurveTo(-s * 0.06, -s * 0.48, s * 0.08, -s * 0.70);
      g.stroke();
    }
  } else if (kind === 'cactus') {
    g.fillStyle = PAL.sage;
    g.beginPath(); g.roundRect(-s * 0.64, -s * 0.18, s * 0.24, s * 0.38, s * 0.11); g.fill(); g.stroke();
    g.beginPath(); g.roundRect(s * 0.40, -s * 0.26, s * 0.24, s * 0.42, s * 0.11); g.fill(); g.stroke();
    g.beginPath(); g.roundRect(-s * 0.48, -s * 0.02, s * 0.22, s * 0.18, 3); g.fill();
    g.beginPath(); g.roundRect(s * 0.26, -s * 0.08, s * 0.22, s * 0.18, 3); g.fill();
    g.beginPath(); g.roundRect(-s * 0.34, -s * 0.66, s * 0.68, s * 1.02, s * 0.32); g.fill(); g.stroke();
    g.fillStyle = PAL.ochre; g.beginPath(); g.arc(0, -s * 0.72, s * 0.13, 0, 7); g.fill(); g.stroke();
    g.fillStyle = PAL.terra;
    g.beginPath(); g.moveTo(-s * 0.46, s * 0.32); g.lineTo(s * 0.46, s * 0.32); g.lineTo(s * 0.34, s * 0.78); g.lineTo(-s * 0.34, s * 0.78); g.closePath(); g.fill(); g.stroke();
    if (odd) {
      g.fillStyle = PAL.ink;
      g.beginPath(); g.arc(-s * 0.13, -s * 0.26, s * 0.065, 0, 7); g.arc(s * 0.13, -s * 0.26, s * 0.065, 0, 7); g.fill();
      g.lineWidth = 2.0;
      g.beginPath();
      g.moveTo(0, -s * 0.08); g.quadraticCurveTo(-s * 0.14, -s * 0.16, -s * 0.25, -s * 0.04);
      g.moveTo(0, -s * 0.08); g.quadraticCurveTo(s * 0.14, -s * 0.16, s * 0.25, -s * 0.04);
      g.stroke();
    } else {
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(-s * 0.11, -s * 0.44); g.lineTo(-s * 0.11, s * 0.18);
      g.moveTo(s * 0.11, -s * 0.44);  g.lineTo(s * 0.11, s * 0.18);
      g.stroke();
    }
  } else if (kind === 'robot') {
    g.beginPath(); g.moveTo(0, -s * 0.56); g.lineTo(0, -s * 0.80); g.stroke();
    g.fillStyle = PAL.terra; g.beginPath(); g.arc(0, -s * 0.84, s * 0.11, 0, 7); g.fill(); g.stroke();
    g.fillStyle = '#dfd5c3';
    g.beginPath(); g.roundRect(-s * 0.68, -s * 0.56, s * 1.36, s * 1.24, 6); g.fill(); g.stroke();
    g.fillStyle = '#2f323d';
    g.beginPath(); g.roundRect(-s * 0.48, -s * 0.34, s * 0.96, s * 0.78, 4); g.fill(); g.stroke();
    g.fillStyle = PAL.ochre; g.strokeStyle = PAL.ochre; g.lineWidth = 1.9;
    g.fillRect(-s * 0.30, -s * 0.18, s * 0.16, s * 0.16);
    if (odd) {
      g.beginPath();
      g.moveTo(s * 0.14, -s * 0.18); g.lineTo(s * 0.28, -s * 0.10); g.lineTo(s * 0.14, -s * 0.02);
      g.stroke();
      g.beginPath(); g.arc(0, s * 0.08, s * 0.24, 0.25, Math.PI - 0.35); g.stroke();
    } else {
      g.fillRect(s * 0.14, -s * 0.18, s * 0.16, s * 0.16);
      g.beginPath(); g.moveTo(-s * 0.24, s * 0.24); g.lineTo(s * 0.24, s * 0.24); g.stroke();
    }
  } else if (kind === 'fish') {
    g.fillStyle = PAL.sage;
    g.beginPath(); g.moveTo(-s * 0.45, 0); g.lineTo(-s * 0.84, -s * 0.36); g.lineTo(-s * 0.84, s * 0.36); g.closePath(); g.fill(); g.stroke();
    g.beginPath(); g.ellipse(s * 0.08, 0, s * 0.68, s * 0.46, 0, 0, 7); g.fill(); g.stroke();
    g.lineWidth = 1.4;
    g.beginPath(); g.arc(-s * 0.12, 0, s * 0.22, -0.7, 0.7); g.stroke();
    g.lineWidth = 1.85;
    if (odd) {
      g.fillStyle = PAL.card;
      g.beginPath(); g.arc(s * 0.36, -s * 0.06, s * 0.16, 0, Math.PI); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = PAL.ink;
      g.beginPath(); g.arc(s * 0.39, -s * 0.01, s * 0.07, 0, 7); g.fill();
      g.lineWidth = 2.3;
      g.beginPath(); g.moveTo(s * 0.15, -s * 0.16); g.lineTo(s * 0.56, -s * 0.05); g.stroke();
      g.lineWidth = 1.85;
      g.beginPath(); g.moveTo(s * 0.44, s * 0.25); g.quadraticCurveTo(s * 0.58, s * 0.13, s * 0.70, s * 0.25); g.stroke();
    } else {
      g.fillStyle = PAL.card;
      g.beginPath(); g.arc(s * 0.36, -s * 0.08, s * 0.15, 0, 7); g.fill(); g.stroke();
      g.fillStyle = PAL.ink;
      g.beginPath(); g.arc(s * 0.40, -s * 0.08, s * 0.07, 0, 7); g.fill();
      g.beginPath(); g.moveTo(s * 0.46, s * 0.18); g.quadraticCurveTo(s * 0.58, s * 0.28, s * 0.68, s * 0.14); g.stroke();
    }
  } else if (kind === 'penguin') {
    g.fillStyle = '#363844';
    g.beginPath(); g.arc(0, -s * 0.02, s * 0.72, 0, 7); g.fill(); g.stroke();
    g.fillStyle = PAL.card;
    g.beginPath();
    g.arc(-s * 0.24, -s * 0.08, s * 0.30, Math.PI * 0.85, Math.PI * 2.05);
    g.arc(s * 0.24, -s * 0.08, s * 0.30, Math.PI * 0.95, Math.PI * 2.15);
    g.arc(0, s * 0.14, s * 0.52, -0.1, Math.PI + 0.1);
    g.closePath(); g.fill();
    g.fillStyle = PAL.ochre;
    g.beginPath(); g.moveTo(-s * 0.16, s * 0.04); g.lineTo(s * 0.16, s * 0.04); g.lineTo(0, s * 0.24); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = PAL.terra; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(0, s * 0.48); g.lineTo(-s * 0.22, s * 0.36); g.lineTo(-s * 0.22, s * 0.60); g.closePath(); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(0, s * 0.48); g.lineTo(s * 0.22, s * 0.36); g.lineTo(s * 0.22, s * 0.60); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = PAL.ink;
    g.beginPath(); g.arc(-s * 0.24, -s * 0.12, s * 0.09, 0, 7); g.arc(s * 0.24, -s * 0.12, s * 0.09, 0, 7); g.fill();
    if (odd) {
      g.strokeStyle = PAL.brass; g.lineWidth = 2.0;
      g.beginPath(); g.arc(s * 0.24, -s * 0.12, s * 0.20, 0, 7); g.stroke();
      g.lineWidth = 1.3;
      g.beginPath(); g.moveTo(s * 0.43, -s * 0.06); g.quadraticCurveTo(s * 0.52, s * 0.20, s * 0.36, s * 0.40); g.stroke();
    }
  } else if (kind === 'key') {
    g.fillStyle = PAL.brass;
    g.beginPath(); g.arc(0, -s * 0.46, s * 0.34, 0, 7); g.fill(); g.stroke();
    g.fillStyle = PAL.card;
    g.beginPath(); g.arc(0, -s * 0.46, s * 0.14, 0, 7); g.fill(); g.stroke();
    g.fillStyle = PAL.brass;
    g.beginPath(); g.roundRect(-s * 0.10, -s * 0.14, s * 0.20, s * 0.96, 3); g.fill(); g.stroke();
    const dir = odd ? -1 : 1;
    g.beginPath();
    g.rect(dir > 0 ? s * 0.08 : -s * 0.46, s * 0.26, s * 0.38, s * 0.16);
    g.rect(dir > 0 ? s * 0.08 : -s * 0.38, s * 0.54, s * 0.30, s * 0.16);
    g.fill(); g.stroke();
  } else if (kind === 'mushroom') {
    g.fillStyle = '#efe6d5';
    g.beginPath(); g.roundRect(-s * 0.34, -s * 0.02, s * 0.68, s * 0.78, 6); g.fill(); g.stroke();
    g.fillStyle = PAL.terra;
    g.beginPath(); g.arc(0, s * 0.04, s * 0.78, Math.PI, 0); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = PAL.card;
    g.beginPath();
    g.arc(-s * 0.34, -s * 0.24, s * 0.13, 0, 7);
    g.arc(s * 0.30, -s * 0.26, s * 0.14, 0, 7);
    g.arc(0, -s * 0.48, s * 0.11, 0, 7);
    g.fill();
    if (odd) {
      g.fillStyle = PAL.brass; g.lineWidth = 1.6;
      g.beginPath();
      g.arc(0, s * 0.42, s * 0.18, Math.PI, 0);
      g.lineTo(s * 0.18, s * 0.74); g.lineTo(-s * 0.18, s * 0.74); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = PAL.ink; g.beginPath(); g.arc(s * 0.08, s * 0.56, s * 0.04, 0, 7); g.fill();
    } else {
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(-s * 0.10, s * 0.22); g.lineTo(-s * 0.10, s * 0.62);
      g.moveTo(s * 0.12, s * 0.26);  g.lineTo(s * 0.12, s * 0.58);
      g.stroke();
    }
  } else if (kind === 'compass') {
    g.fillStyle = PAL.brass;
    g.beginPath(); g.arc(0, 0, s * 0.76, 0, 7); g.fill(); g.stroke();
    g.fillStyle = '#f4efe6';
    g.beginPath(); g.arc(0, 0, s * 0.60, 0, 7); g.fill(); g.stroke();
    g.lineWidth = 1.3;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      g.beginPath(); g.moveTo(Math.cos(a) * s * 0.44, Math.sin(a) * s * 0.44);
      g.lineTo(Math.cos(a) * s * 0.56, Math.sin(a) * s * 0.56); g.stroke();
    }
    const flip = odd ? -1 : 1;
    g.lineWidth = 1.5;
    g.fillStyle = PAL.terra;
    g.beginPath(); g.moveTo(0, -s * 0.48 * flip); g.lineTo(s * 0.16, 0); g.lineTo(-s * 0.16, 0); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#3c404d';
    g.beginPath(); g.moveTo(0, s * 0.48 * flip); g.lineTo(s * 0.16, 0); g.lineTo(-s * 0.16, 0); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = PAL.card; g.beginPath(); g.arc(0, 0, s * 0.08, 0, 7); g.fill();
  } else if (kind === 'sun') {
    g.fillStyle = PAL.ochre; g.lineWidth = 1.6;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      g.beginPath();
      g.moveTo(Math.cos(a - 0.18) * s * 0.52, Math.sin(a - 0.18) * s * 0.52);
      g.lineTo(Math.cos(a) * s * 0.86, Math.sin(a) * s * 0.86);
      g.lineTo(Math.cos(a + 0.18) * s * 0.52, Math.sin(a + 0.18) * s * 0.52);
      g.closePath(); g.fill(); g.stroke();
    }
    g.beginPath(); g.arc(0, 0, s * 0.56, 0, 7); g.fill(); g.stroke();
    if (odd) {
      g.fillStyle = PAL.ink;
      g.beginPath();
      g.roundRect(-s * 0.40, -s * 0.18, s * 0.34, s * 0.22, 3);
      g.roundRect(s * 0.06, -s * 0.18, s * 0.34, s * 0.22, 3);
      g.fill();
      g.lineWidth = 1.8;
      g.beginPath(); g.moveTo(-s * 0.08, -s * 0.10); g.lineTo(s * 0.08, -s * 0.10); g.stroke();
      g.beginPath(); g.moveTo(-s * 0.14, s * 0.22); g.quadraticCurveTo(s * 0.04, s * 0.30, s * 0.20, s * 0.18); g.stroke();
    } else {
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(-s * 0.20, -s * 0.06, s * 0.11, 0.2, Math.PI - 0.2);
      g.moveTo(s * 0.09, -s * 0.06);
      g.arc(s * 0.20, -s * 0.06, s * 0.11, 0.2, Math.PI - 0.2);
      g.stroke();
      g.beginPath(); g.arc(0, s * 0.06, s * 0.20, 0.25, Math.PI - 0.25); g.stroke();
    }
  } else {
    g.fillStyle = '#efe6d5';
    g.beginPath(); g.roundRect(-s * 0.76, -s * 0.52, s * 1.52, s * 1.04, 4); g.fill(); g.stroke();
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(-s * 0.74, s * 0.48); g.lineTo(-s * 0.22, s * 0.02);
    g.moveTo(s * 0.74, s * 0.48);  g.lineTo(s * 0.22, s * 0.02);
    if (odd) {
      g.moveTo(-s * 0.74, -s * 0.48); g.lineTo(-s * 0.44, -s * 0.16); g.lineTo(-s * 0.26, -s * 0.26); g.lineTo(0, s * 0.08);
      g.lineTo(s * 0.26, -s * 0.26);  g.lineTo(s * 0.44, -s * 0.16);  g.lineTo(s * 0.74, -s * 0.48);
    } else {
      g.moveTo(-s * 0.74, -s * 0.48); g.lineTo(0, s * 0.08); g.lineTo(s * 0.74, -s * 0.48);
    }
    g.stroke();
    g.fillStyle = PAL.terra; g.lineWidth = 1.6;
    g.beginPath(); g.arc(0, s * 0.08, s * 0.30, 0, 7); g.fill(); g.stroke();
    g.strokeStyle = PAL.card; g.lineWidth = 1.9;
    if (odd) {
      g.beginPath();
      g.moveTo(-s * 0.13, s * 0.08 - s * 0.13); g.lineTo(s * 0.13, s * 0.08 + s * 0.13);
      g.moveTo(s * 0.13, s * 0.08 - s * 0.13);  g.lineTo(-s * 0.13, s * 0.08 + s * 0.13);
      g.stroke();
    } else {
      g.beginPath(); g.arc(0, s * 0.08, s * 0.14, 0, 7); g.stroke();
    }
  }
  g.restore();
}
