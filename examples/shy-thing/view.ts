// Draws the Shy Thing and its scene from the brain's snapshot. Procedural SVG, no sprites,
// so the eyes and lids can be aimed and animated freely.
//
// The creature is an original design: a lopsided cream puff with an off-centre tuft,
// lilac freckles, two stubby feet and wide-set eyes low on its body.
import type { Effect, Snapshot } from './brain';
import { drawBackdrop, drawProps, svg, type Scene } from './scene';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface CreatureParts {
  root: SVGGElement;
  body: SVGGElement;
  eyes: { socket: SVGGElement; pupil: SVGGElement; lid: SVGRectElement; smile: SVGPathElement; wince: SVGPathElement; cx: number; cy: number }[];
  mouthEep: SVGElement;
  mouthChew: SVGElement;
  cheeks: SVGGElement;
}

let clipSeq = 0;

function buildCreature(): CreatureParts {
  // Local box is 100 x 100 with the feet at (50, 96).
  const eye = (cx: number, cy: number) => {
    const id = `shy-eye-${++clipSeq}`;
    const clip = svg('clipPath', { id }, svg('circle', { cx, cy, r: 14 }));
    const pupil = svg('g', {},
      svg('circle', { cx, cy, r: 10.5, fill: '#2f2236' }),
      svg('circle', { cx: cx - 3.6, cy: cy - 4, r: 3.3, fill: '#ffffff' }),
      svg('circle', { cx: cx + 3.4, cy: cy + 3.6, r: 1.5, fill: '#ffffff', opacity: 0.85 }));
    const lid = svg('rect', { x: cx - 16, y: cy - 16, width: 32, height: 0, fill: '#f0deb9' });
    // Shown when the eye is fully shut: a contented curve instead of a blank lid.
    const smile = svg('path', { d: `M${cx - 9} ${cy + 1} Q${cx} ${cy + 9} ${cx + 9} ${cy + 1}`, fill: 'none', stroke: '#8a6a55', 'stroke-width': 2.6, 'stroke-linecap': 'round' });
    // Shown when the eye is squeezed shut in fright: > and <.
    const dir = cx < 50 ? 1 : -1;
    const wince = svg('path', { d: `M${cx - 7 * dir} ${cy - 7} L${cx + 6 * dir} ${cy} L${cx - 7 * dir} ${cy + 7}`, fill: 'none', stroke: '#8a6a55', 'stroke-width': 2.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    const socket = svg('g', {},
      clip,
      svg('circle', { cx, cy, r: 14, fill: '#fffdf7', stroke: '#d9c8a4', 'stroke-width': 1.2 }),
      svg('g', { 'clip-path': `url(#${id})` }, pupil, lid),
      smile, wince);
    return { socket, pupil, lid, smile, wince, cx, cy };
  };
  const eyes = [eye(32, 61), eye(68, 60)];
  const bodyPath = 'M52 8 C76 7 95 28 93 57 C91 81 75 94 51 94 C25 94 8 82 8 55 C8 27 26 9 52 8 Z';
  const mouthEep = svg('ellipse', { cx: 50, cy: 80, rx: 3.6, ry: 4.4, fill: '#7a4a55' });
  const mouthChew = svg('path', { d: 'M44 80 Q47 83 50 80 Q53 77 56 80', fill: 'none', stroke: '#7a4a55', 'stroke-width': 1.8, 'stroke-linecap': 'round' });
  const cheeks = svg('g', { opacity: 0.55 },
    svg('ellipse', { cx: 17, cy: 74, rx: 6.5, ry: 4, fill: '#f3b9a6' }),
    svg('ellipse', { cx: 84, cy: 73, rx: 6.5, ry: 4, fill: '#f3b9a6' }));
  const body = svg('g', {},
    svg('ellipse', { cx: 34, cy: 96, rx: 11.5, ry: 5.5, fill: '#b7a2d6' }),
    svg('ellipse', { cx: 65, cy: 97, rx: 11.5, ry: 5.5, fill: '#b7a2d6' }),
    // Fuzz: a dotted outline in the body colour under the body itself.
    svg('path', { d: bodyPath, fill: 'none', stroke: '#fbf2de', 'stroke-width': 5, 'stroke-dasharray': '0.5 6', 'stroke-linecap': 'round' }),
    svg('path', { d: bodyPath, fill: '#fbf2de', stroke: '#e8d8b6', 'stroke-width': 1.4 }),
    // Off-centre tuft.
    svg('path', { d: 'M58 10 C57 3 61 0 64 -2 M62 11 C64 5 68 4 71 3 M54 10 C52 5 53 2 54 0', fill: 'none', stroke: '#e8d8b6', 'stroke-width': 2.2, 'stroke-linecap': 'round' }),
    // Freckles.
    svg('circle', { cx: 40, cy: 30, r: 2.2, fill: '#cdbbe6' }),
    svg('circle', { cx: 49, cy: 24, r: 1.6, fill: '#cdbbe6' }),
    svg('circle', { cx: 58, cy: 31, r: 2.0, fill: '#cdbbe6' }),
    svg('circle', { cx: 47, cy: 36, r: 1.3, fill: '#cdbbe6' }),
    cheeks, eyes[0]!.socket, eyes[1]!.socket, mouthEep, mouthChew);
  const root = svg('g', { class: 'shy-creature' }, body);
  return { root, body, eyes, mouthEep, mouthChew, cheeks };
}

const HINTS: Record<string, string> = {
  rustle: 'Something is rustling. Look somewhere else for a moment.',
  peek: 'There it is. Try not to look straight at it.',
  caught: 'Eep! It hides when you look at it. Watch it from the corner of your eye.',
  berry: 'Rest your eyes on an empty patch of table to leave a berry there. Then look away.',
  lookaway: 'It only comes closer while you look somewhere else.',
  trust: 'It trusts you now. Look at it, and wait.',
  await: 'It is blinking slowly at you. Blink slowly back.',
  hello: 'That was a slow-blink hello.',
  remember: 'It remembers you.',
};

export interface View {
  render(snap: Snapshot, effects: readonly Effect[], now: number): void;
  resize(scene: Scene): void;
  destroy(): void;
}

export function createView(stage: HTMLElement, initial: Scene, simulated: boolean, onForget: () => void): View {
  let scene = initial;
  const root = svg('svg', { class: 'shy-svg' });
  const backdrop = svg('g');
  const behind = svg('g');
  const propsLayer = svg('g');
  const shadow = svg('ellipse', { fill: '#5a3d1e', opacity: 0.16 });
  const berryLayer = svg('g');
  const front = svg('g');
  const fxLayer = svg('g');
  root.append(backdrop, behind, propsLayer, shadow, berryLayer, front, fxLayer);
  Object.assign(root.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block' });

  const creature = buildCreature();
  behind.append(creature.root);

  const hint = document.createElement('div');
  hint.className = 'shy-hint';
  Object.assign(hint.style, {
    position: 'absolute', left: '50%', bottom: '3.2%', transform: 'translateX(-50%)', maxWidth: '80%', textAlign: 'center',
    font: '500 17px/1.4 system-ui, sans-serif', color: '#3d2f22', background: 'rgb(255 252 244 / .86)', padding: '.35em 1em',
    borderRadius: '999px', transition: 'opacity .4s', pointerEvents: 'none',
  });
  const hud = document.createElement('div');
  Object.assign(hud.style, {
    position: 'absolute', right: '12px', top: '12px', display: 'flex', alignItems: 'center', gap: '.7rem',
    font: '13px/1.3 system-ui, sans-serif', color: '#56605a',
  });
  const dots = document.createElement('span');
  dots.setAttribute('aria-label', 'Trust');
  const forget = document.createElement('button');
  forget.type = 'button';
  forget.className = 'btn small';
  forget.textContent = 'Forget me';
  forget.title = 'Its trust in you is the only thing this demo keeps, in this browser. This erases it.';
  forget.addEventListener('click', onForget);
  hud.append(dots, forget);
  const simNote = document.createElement('div');
  if (simulated) {
    simNote.textContent = 'Simulator: move the mouse to look around. Hold Space to close your eyes.';
    Object.assign(simNote.style, {
      position: 'absolute', left: '50%', top: '12px', transform: 'translateX(-50%)', font: '13px/1.3 system-ui, sans-serif',
      color: '#56605a', background: 'rgb(255 255 255 / .7)', padding: '.3em .9em', borderRadius: '999px', pointerEvents: 'none',
    });
  }
  stage.append(root, hint, hud, simNote);

  let propNodes: SVGGElement[] = [];
  const berryNodes = new Map<number, SVGGElement>();
  const fxNodes = new Map<Effect, SVGElement>();
  const rustles = new Map<number, number>();
  let seenEffects = new WeakSet<Effect>();
  let pupil = { x: 0, y: 0 };
  let nextBlinkAt = performance.now() + 2500;
  let blinkUntil = 0;
  let lastHint = '';
  let lastTrust = -1;
  let lastNow = performance.now();

  function layout() {
    const { width, height } = scene.world;
    root.setAttribute('viewBox', `0 0 ${width} ${height}`);
    backdrop.replaceChildren(...drawBackdrop(scene));
    propNodes = drawProps(scene);
    propsLayer.replaceChildren(...propNodes);
    berryLayer.replaceChildren();
    berryNodes.clear();
  }
  layout();

  function berryNode(u: number): SVGGElement {
    return svg('g', {},
      svg('ellipse', { cx: 0, cy: u * 0.13, rx: u * 0.16, ry: u * 0.04, fill: '#00000022' }),
      svg('circle', { cx: 0, cy: 0, r: u * 0.14, fill: '#b8405e' }),
      svg('circle', { cx: -u * 0.045, cy: -u * 0.05, r: u * 0.04, fill: '#e58aa0' }),
      svg('path', { d: `M0 ${-u * 0.13} q ${u * 0.1} ${-u * 0.12} ${u * 0.17} ${-u * 0.05} q ${-u * 0.1} ${u * 0.07} ${-u * 0.17} ${u * 0.05}`, fill: '#5e9c6b' }));
  }

  function fxNode(effect: Effect, u: number): SVGElement | null {
    const text = (content: string, fill: string, size: number) => {
      const node = svg('text', { x: effect.x, y: effect.y, 'text-anchor': 'middle', 'font-size': size, 'font-weight': 700, fill, 'font-family': 'system-ui, sans-serif' });
      node.textContent = content;
      return node;
    };
    switch (effect.kind) {
      case 'eep': return text('eep!', '#7a4a55', u * 0.36);
      case 'notice': return text('!', '#b8405e', u * 0.5);
      case 'trill': return text('♪', '#8d5a7a', u * 0.45);
      case 'heart': return text('♥', '#d9708a', u * 0.4);
      case 'munch': return text('nom', '#8a6a55', u * 0.24);
      case 'puff': return svg('g', { transform: `translate(${effect.x} ${effect.y})` },
        svg('circle', { cx: -u * 0.28, cy: 0, r: u * 0.13, fill: '#f4ead8' }),
        svg('circle', { cx: 0, cy: -u * 0.08, r: u * 0.17, fill: '#f4ead8' }),
        svg('circle', { cx: u * 0.3, cy: u * 0.02, r: u * 0.11, fill: '#f4ead8' }));
      default: return null;
    }
  }

  function render(snap: Snapshot, effects: readonly Effect[], now: number) {
    const dt = Math.min(100, now - lastNow);
    lastNow = now;
    const u = scene.world.unit;

    // --- creature ---
    const layer = snap.layer === 'front' ? front : behind;
    if (creature.root.parentNode !== layer) layer.append(creature.root);
    creature.root.style.display = snap.visible || snap.hopPhase >= 0 ? '' : 'none';

    // Squash and stretch: breathing at rest, stretch through a hop, a flat squash for the eep.
    let sx = 1;
    let sy = 1 + 0.015 * (1 + Math.sin((now / 2500) * Math.PI * 2));
    let lift = 0;
    if (snap.hopPhase >= 0) {
      const arc = Math.sin(snap.hopPhase * Math.PI);
      lift = arc * u * 0.22;
      sy = 1 + 0.16 * arc - 0.12 * (1 - arc);
      sx = 1 / sy;
    }
    if (snap.squash) {
      sy = 0.68;
      sx = 1.3;
    } else if (snap.stiff) {
      sy = 1.08;
      sx = 0.95;
    } else if (snap.relief > 0 && snap.hopPhase < 0) {
      // Letting its breath out after a freeze: a quick sag, then back.
      const sag = Math.sin(snap.relief * Math.PI) * 0.08;
      sy -= sag;
      sx += sag * 0.8;
    }
    if (snap.mouth === 'chew') sy *= 1 + 0.045 * Math.sin(now / 55);
    const feetY = snap.pos.y + u * 0.44 - lift;
    const tilt = snap.wiggle * 9 + snap.tilt * 8 * snap.facing;
    const grounded = snap.layer === 'front' && (snap.visible || snap.hopPhase >= 0);
    shadow.style.display = grounded ? '' : 'none';
    if (grounded) {
      const spread = 1 - (lift / (u * 0.22 || 1)) * 0.3;
      shadow.setAttribute('cx', snap.pos.x.toFixed(1));
      shadow.setAttribute('cy', (snap.pos.y + u * 0.46).toFixed(1));
      shadow.setAttribute('rx', (u * 0.4 * spread).toFixed(1));
      shadow.setAttribute('ry', (u * 0.085 * spread).toFixed(1));
    }
    creature.root.setAttribute('transform',
      `translate(${snap.pos.x.toFixed(1)} ${feetY.toFixed(1)}) rotate(${tilt.toFixed(1)}) scale(${((u / 100) * sx * snap.facing).toFixed(4)} ${((u / 100) * sy).toFixed(4)}) translate(-50 -96)`);

    // Pupils ease toward the last real gaze reading, so the lag reads as curiosity.
    let targetX = 0;
    let targetY = 0;
    if (snap.lookAt) {
      const dx = snap.lookAt.x - snap.pos.x;
      const dy = snap.lookAt.y - snap.pos.y;
      const d = Math.hypot(dx, dy) || 1;
      const reach = Math.min(1, d / (u * 2.5)) * 3.4;
      targetX = (dx / d) * reach * snap.facing;
      targetY = (dy / d) * reach;
    }
    const ease = 1 - Math.exp(-dt / 160);
    pupil.x += (targetX - pupil.x) * ease;
    pupil.y += (targetY - pupil.y) * ease;

    // Its own blinks every 3 to 6 s, unless the brain is driving the lids.
    if (now >= nextBlinkAt) {
      blinkUntil = now + 130;
      nextBlinkAt = now + 3000 + Math.random() * 3000;
    }
    const ownBlink = now < blinkUntil && !snap.stiff ? 1 : 0;
    const lid = clamp(Math.max(snap.lid, ownBlink), 0, 1);
    const eyeScale = snap.stiff || snap.squash ? 1.12 : 1;
    for (const eye of creature.eyes) {
      eye.pupil.setAttribute('transform', `translate(${pupil.x.toFixed(2)} ${pupil.y.toFixed(2)})`);
      eye.lid.setAttribute('height', (32 * lid).toFixed(1));
      eye.smile.style.display = lid > 0.9 && !snap.scrunch ? '' : 'none';
      eye.wince.style.display = lid > 0.9 && snap.scrunch ? '' : 'none';
      eye.socket.setAttribute('transform', `translate(${eye.cx} ${eye.cy}) scale(${eyeScale}) translate(${-eye.cx} ${-eye.cy})`);
    }
    creature.mouthEep.style.display = snap.mouth === 'eep' ? '' : 'none';
    creature.mouthChew.style.display = snap.mouth === 'chew' ? '' : 'none';
    if (snap.mouth === 'chew') creature.mouthChew.setAttribute('transform', `translate(0 ${(Math.sin(now / 60) * 1.2).toFixed(2)})`);
    creature.cheeks.setAttribute('opacity', snap.state === 'celebrate' || snap.state === 'await' || snap.state === 'slowblink' ? '0.95' : '0.55');

    // --- berries ---
    const alive = new Set(snap.berries.map(b => b.id));
    for (const [id, node] of berryNodes) {
      if (!alive.has(id)) {
        node.remove();
        berryNodes.delete(id);
      }
    }
    for (const berry of snap.berries) {
      let node = berryNodes.get(berry.id);
      if (!node) {
        node = berryNode(u);
        berryNodes.set(berry.id, node);
        berryLayer.append(node);
      }
      // Drops in with one small bounce.
      const age = (now - berry.born) / 1000;
      const drop = age < 0.25 ? (1 - age / 0.25) * u * 0.9 : age < 0.45 ? Math.sin(((age - 0.25) / 0.2) * Math.PI) * u * 0.12 : 0;
// Eaten in three bites.
      const left = snap.eating?.id === berry.id ? [1, 0.72, 0.45, 0.2][Math.min(3, Math.floor(snap.eating.progress * 3) + 1)]! : 1;
      node.setAttribute('transform', `translate(${berry.x.toFixed(1)} ${(berry.y + u * 0.3 - drop).toFixed(1)}) scale(${left})`);
    }

    // --- effects ---
    for (const effect of effects) {
      if (seenEffects.has(effect)) continue;
      seenEffects.add(effect);
      if (effect.kind === 'rustle' && effect.spot !== undefined) rustles.set(effect.spot, effect.t);
      const node = fxNode(effect, u);
      if (node) {
        fxNodes.set(effect, node);
        fxLayer.append(node);
      }
    }
    for (const [effect, node] of fxNodes) {
      const age = (now - effect.t) / 1000;
      if (age > 1.3) {
        node.remove();
        fxNodes.delete(effect);
        continue;
      }
      node.style.display = age < 0 ? 'none' : '';
      node.setAttribute('opacity', clamp(1.3 - age, 0, 1).toFixed(2));
const rise = `translate(0 ${(-age * u * 0.5).toFixed(1)})`;
      node.setAttribute('transform', effect.kind === 'puff' ? `translate(${effect.x} ${(effect.y - age * u * 0.3).toFixed(1)}) scale(${(1 + age * 0.9).toFixed(2)})` : rise);
      if (effect.kind === 'puff') node.setAttribute('opacity', clamp(0.8 - age * 1.1, 0, 1).toFixed(2));
    }
    propNodes.forEach((node, i) => {
      const started = rustles.get(i);
      const inner = node.firstElementChild!;
      if (started === undefined || now - started > 450) {
        inner.removeAttribute('transform');
        return;
      }
      const k = (now - started) / 450;
      inner.setAttribute('transform', `rotate(${(Math.sin(k * Math.PI * 4) * (1 - k) * 2.2).toFixed(2)})`);
    });

    // --- words ---
    if (snap.hint !== lastHint) {
      lastHint = snap.hint;
      hint.textContent = HINTS[snap.hint] ?? '';
      hint.style.opacity = snap.hint ? '1' : '0';
    }
    const shown = Math.floor(snap.trust);
    if (shown !== lastTrust) {
      lastTrust = shown;
      dots.textContent = `Trust ${'●'.repeat(Math.min(8, shown))}${'○'.repeat(Math.max(0, 8 - shown))}`;
    }
  }

  return {
    render,
    resize(next: Scene) {
      scene = next;
      seenEffects = new WeakSet();
      layout();
    },
    destroy() {
      root.remove();
      hint.remove();
      hud.remove();
      simNote.remove();
    },
  };
}
