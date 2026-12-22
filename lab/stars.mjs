// A small stationary game, not the full Glint Labyrinth. Its two optional
// images are supplied with BULLSEYE_ART, never shipped in the SDK.
import { playTargets, targetSequence } from './sdk/index.js';
import { sha256 } from './sdk/inference/assets.js';

import { art } from './art.mjs';

export async function loadSky(config, signal) {
  const root = new URL(config.assets, location.href);
  if (root.origin !== (config.assetOrigin ?? location.origin)) throw new Error('Unexpected artwork origin');
  const images = {};
  const release = () => Object.values(images).forEach(url => URL.revokeObjectURL(url));
  try {
    for (const [name, digest] of Object.entries(art)) {
      const response = await fetch(new URL(name, root), { signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
      if (!response.ok) throw new Error('Star Chart is unavailable. Choose plain dots.');
      const bytes = await response.arrayBuffer();
      if (await sha256(bytes) !== digest) throw new Error('Artwork verification failed.');
      const image = new Image();
      images[name] = image.src = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
      await image.decode();
      signal.throwIfAborted();
    }
    return { images, release };
  } catch (error) { release(); throw error; }
}

// Paint a static sky once per checkpoint. No continuous pixel processing
// competes with the webcam. Only the small timer ring changes while waiting.
function paint(canvas, points, count) {
  const ratio = Math.min(2, devicePixelRatio, Math.sqrt(1800000 / (innerWidth * innerHeight)));
  const w = canvas.width = Math.round(innerWidth * ratio);
  const h = canvas.height = Math.round(innerHeight * ratio);
  const g = canvas.getContext('2d');
  const unit = Math.min(w, h);
  const tint = name => {
    canvas.style.color = `var(--${name})`;
    return getComputedStyle(canvas).color;
  };
  const gold = tint('gold'), frost = tint('frost');
  let seed = 17;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  g.fillStyle = frost;
  for (let i = 0; i < 360; i++) {
    const x = w * rand(), y = h * rand(), r = (.3 + rand() ** 4 * 1.4) * ratio;
    g.globalAlpha = .22 + rand() * .6;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    if (r > 1.4 * ratio) { g.fillRect(x - r * 3, y, 6 * r, .4 * ratio); g.fillRect(x, y - r * 3, .4 * ratio, r * 6); }
  }
  g.save(); g.translate(w / 2, h / 2); g.globalAlpha = .28; g.strokeStyle = gold;
  for (const radius of [.285, .35, .364, .41]) { g.beginPath(); g.arc(0, 0, radius * unit, 0, 2 * Math.PI); g.stroke(); }
  for (let i = 0; i < 144; i++) {
    g.rotate(Math.PI / 72); g.beginPath(); g.moveTo(.364 * unit, 0); g.lineTo((i % 12 ? .372 : .39) * unit, 0); g.stroke();
  }
  g.restore();
  g.strokeStyle = gold; g.fillStyle = gold; g.lineWidth = 1.4 * ratio;
  g.shadowColor = gold; g.shadowBlur = 7 * ratio;
  g.beginPath();
  for (const p of points.slice(0, count)) g.lineTo(p.xNorm * w, p.yNorm * h);
  if (count === points.length) {
    // Complete the compass, including the spokes and the outer circuit.
    for (const idx of [1, 3, 2, 4, 1]) g.lineTo(points[idx].xNorm * w, points[idx].yNorm * h);
    for (const p of points.slice(5)) { g.moveTo(w / 2, h / 2); g.lineTo(p.xNorm * w, p.yNorm * h); }
  }
  g.globalAlpha = .62; g.stroke(); g.globalAlpha = 1;
  for (const p of points.slice(0, count)) {
    g.save(); g.translate(p.xNorm * w, p.yNorm * h); g.rotate(Math.PI / 4);
    g.fillRect(-3 * ratio, -3 * ratio, 6 * ratio, 6 * ratio); g.restore();
  }
}

function chime(audio, index, final) {
  if (!audio) return;
  const tune = [0, 4, 7, 11, 12, 7, 9, 14, 16, 12, 7, 4, 9, 11, 12];
  for (const [i, note] of (final ? [0, 4, 7, 12] : [tune[index]]).entries()) {
    const oscillator = audio.createOscillator(), volume = audio.createGain();
    const t = audio.currentTime + i * .12;
    oscillator.frequency.value = 329.63 * 2 ** (note / 12);
    volume.gain.setValueAtTime(.0001, t); volume.gain.exponentialRampToValueAtTime(.065, t + .02);
    volume.gain.exponentialRampToValueAtTime(.0001, t + .72);
    oscillator.connect(volume).connect(audio.destination); oscillator.start(t); oscillator.stop(t + .75);
  }
}

export function starChart(audio) {
  return {
    id: 'glint-star-chart', version: '1', requirements: { feedback: 'none', headPose: false },
    async run(context) {
      const points = targetSequence(context.preset);
      const scene = document.createElement('div');
      scene.className = 'night atlas';
      scene.innerHTML = `<canvas aria-hidden="true"></canvas><div class="skyCount"></div>
        <button type="button" id="star" aria-label="Light this star"><svg viewBox="0 0 104 104" aria-hidden="true">
        <circle cx="52" cy="52" r="46" stroke="currentColor" opacity=".22"/><circle class="charge" pathLength="1" cx="52" cy="52" r="46" stroke="currentColor" stroke-width="2.5" transform="rotate(-90 52 52)"/>
        <path d="M52 11 60 44 93 52 60 60 52 93 44 60 11 52 44 44Z" fill="currentColor"/>
        <path d="M28 28 52 41 76 28 63 52 76 76 52 63 28 76 41 52Z" stroke="currentColor"/>
        <circle cx="52" cy="52" r="6" class="gem"/></svg></button>
        <div class="skyHint" role="status"></div>`;
      context.mount.append(scene);
      const button = scene.querySelector('button'), ring = scene.querySelector('.charge');
      const count = scene.querySelector('.skyCount'), hint = scene.querySelector('.skyHint');
      const canvas = scene.querySelector('canvas');
      paint(canvas, points, 0);
      try {
        const result = await playTargets(context, {
          show(index, p) {
            count.textContent = `✦  ${index + 1} / ${points.length}`;
            button.style.left = `${p.xNorm * 100}%`; button.style.top = `${p.yNorm * 100}%`;
            button.classList.remove('ready'); button.focus({ preventScroll: true });
          },
          update(progress, ready, lost) {
            button.classList.toggle('ready', ready);
            ring.style.strokeDashoffset = String(1 - progress);
            const label = lost ? 'Face the camera to continue' : ready ? 'Tap the star  ·  or press Space' : 'Watch the star';
            if (hint.textContent !== label) hint.textContent = label;
          },
          collect(index) {
            paint(canvas, points, index + 1);
            chime(audio, index, index + 1 === points.length);
          },
        }, { button, confirmation: 'press', points });
        if (result === 'completed' && !context.signal.aborted) {
          button.remove(); hint.textContent = '✦  The sky is alight  ✦';
          if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
            canvas.animate([{ filter: 'brightness(2)' }, { filter: 'brightness(1)' }], { duration: 900 });
          }
          await new Promise(resolve => {
            const finish = () => { clearTimeout(timer); context.signal.removeEventListener('abort', finish); resolve(); };
            const timer = setTimeout(finish, 1000);
            context.signal.addEventListener('abort', finish, { once: true });
          });
        }
        return result;
      } finally { scene.remove(); }
    },
  };
}
