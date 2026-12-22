// Shared pieces for the calibration games: palette, a canvas stage inside the
// calibration surface, the act cards, effects and sounds. Only the public GameContext is used.

export const PAL = {
  bg: '#0e1712', card: '#f4f2ee', cardEdge: '#d4ddd6', ink: '#070e0a', inkSoft: '#b6c5ba',
  terra: '#e86f51', sage: '#93f099', ochre: '#9888f9', slate: '#4e6257', brass: '#f2cc8f',
};

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const rr = (a, b) => a + (b - a) * Math.random();
export const pick = list => list[Math.floor(Math.random() * list.length)];
export function shuffle(list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// validate() scores six dots it keeps unseen, and calibrate() refuses training
// targets within 0.035 of them. Copied from the package's check; keep in step.
const CHECK_DOTS = [[.24, .27], [.78, .68], [.56, .35], [.22, .69], [.77, .28], [.43, .71]];
export function clearOfCheck(xNorm, yNorm, margin = 0.06) {
  return CHECK_DOTS.every(([x, y]) => Math.hypot(x - xNorm, y - yNorm) >= margin);
}

/** Runs several games as one calibration, so their targets form one fit. */
export function sequence(id, games) {
  return {
    id, version: '1',
    requirements: { feedback: 'none', headPose: games.some(game => game.requirements.headPose) },
    async run(context) {
      for (const [index, game] of games.entries()) {
        const end = await game.run({ ...context, step: { index, total: games.length } });
        if (end !== 'completed') return end;
      }
      return 'completed';
    },
  };
}

const CSS = `
.ftt-stage { position: absolute; inset: 0; background: ${PAL.bg}; color: ${PAL.card}; overflow: hidden;
  font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; user-select: none; }
.ftt-stage canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.ftt-thread { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); display: flex; gap: 10px; }
.ftt-thread i { width: 8px; height: 8px; border-radius: 999px; background: #345240; transition: all .35s ease; }
.ftt-thread i.done { background: ${PAL.sage}; }
.ftt-thread i.now { width: 26px; background: ${PAL.ochre}; }
.ftt-tag { position: absolute; top: 32px; left: 50%; transform: translateX(-50%); font-size: 13px; font-weight: 500;
  background: rgba(20, 34, 26, .9); border: 1px solid #345240; padding: 4px 14px; border-radius: 999px;
  max-width: min(760px, 90vw); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ftt-tag:empty { display: none; }
.ftt-tag.head { border-color: rgba(147, 240, 153, .65); color: ${PAL.sage}; }
.ftt-card { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(620px, 90vw);
  background: #14221a; border: 1px solid #23372b; border-radius: 18px; padding: 28px 32px; box-shadow: 0 24px 70px rgba(0, 0, 0, .52); }
.ftt-card h2 { margin: 0 0 8px; font: 600 27px/1.25 Georgia, "Iowan Old Style", Palatino, serif; letter-spacing: -.015em; }
.ftt-card p { margin: 8px 0; color: ${PAL.inkSoft}; }
.ftt-eyebrow { font-size: 11.5px; text-transform: uppercase; letter-spacing: .1em; color: ${PAL.ochre}; font-weight: 600; }
.ftt-pill { display: inline-flex; margin: 12px 0 4px; padding: 7px 14px; border-radius: 999px; font-size: 13px; font-weight: 600;
  background: rgba(152, 136, 249, .14); border: 1px solid rgba(152, 136, 249, .45); }
.ftt-pill.head { background: rgba(147, 240, 153, .14); border-color: rgba(147, 240, 153, .65); color: ${PAL.sage}; }
.ftt-row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; align-items: center; }
.ftt-row small { color: #7d9183; }
.ftt-go { font: inherit; font-size: 14.5px; font-weight: 700; padding: 10px 20px; border-radius: 999px; cursor: pointer;
  border: 1px solid ${PAL.sage}; background: ${PAL.sage}; color: ${PAL.ink}; }
.ftt-go:focus-visible { outline: 3px solid ${PAL.card}; outline-offset: 3px; }
`;

/** A dark canvas over the calibration surface, with the engine's thread dots, act tag and cards. */
export function createStage(context) {
  const { mount } = context;
  const root = document.createElement('div');
  root.className = 'ftt-stage';
  root.innerHTML = `<style>${CSS}</style><canvas></canvas><div class="ftt-thread"></div><div class="ftt-tag" role="status"></div>`;
  mount.prepend(root);
  const canvas = root.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const tag = root.querySelector('.ftt-tag');
  const thread = root.querySelector('.ftt-thread');
  const step = context.step ?? { index: 0, total: 1 };
  for (let i = 0; i < step.total; i++) {
    const dot = document.createElement('i');
    dot.className = i < step.index ? 'done' : i === step.index ? 'now' : '';
    thread.append(dot);
  }

  // The arena mirrors the engine's layout() so targets land where the demo puts them.
  const A = {};
  function layout() {
    const W = mount.clientWidth, H = mount.clientHeight;
    const m = Math.min(54, Math.round(Math.min(W, H) * 0.05));
    const w = W * (W / H > 2.2 ? 0.62 : 1);
    Object.assign(A, { W, H, x0: (W - w) / 2 + m, y0: m + 28, x1: (W + w) / 2 - m, y1: H - m });
    A.w = A.x1 - A.x0; A.h = A.y1 - A.y0; A.cx = (A.x0 + A.x1) / 2; A.cy = (A.y0 + A.y1) / 2;
    const d = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * d); canvas.height = Math.round(H * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  layout();

  const fx = [];
  let scene = null, raf = 0;
  const mouse = { x: -1e4, y: -1e4 };
  const onMove = event => {
    const box = root.getBoundingClientRect();
    mouse.x = event.clientX - box.left; mouse.y = event.clientY - box.top;
  };
  root.addEventListener('pointermove', onMove);
  function frame() {
    const t = performance.now();
    ctx.clearRect(0, 0, A.W, A.H);
    scene?.(t);
    drawFx(ctx, fx, t);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);

  /** An act card; resolves on its button or Space / Enter, rejects on abort. */
  function card({ eyebrow, title, body, pill, head = false, cta }) {
    return new Promise((resolve, reject) => {
      const box = document.createElement('div');
      box.className = 'ftt-card';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-labelledby', 'ftt-card-title');
      box.innerHTML = `<div class="ftt-eyebrow"></div><h2 id="ftt-card-title"></h2><p></p><div class="ftt-pill${head ? ' head' : ''}"></div>
        <div class="ftt-row"><button type="button" class="ftt-go"></button><small>or press Space / Enter</small></div>`;
      box.querySelector('.ftt-eyebrow').textContent = eyebrow;
      box.querySelector('h2').textContent = title;
      box.querySelector('p').textContent = body;
      box.querySelector('.ftt-pill').textContent = pill;
      const go = box.querySelector('.ftt-go');
      go.textContent = cta;
      root.append(box);
      go.focus();
      const opened = performance.now();
      const done = () => {
        box.remove(); removeEventListener('keydown', onKey); context.signal.removeEventListener('abort', onAbort);
      };
      const finish = () => { done(); setTimeout(resolve, 160); };
      const onKey = event => {
        if (event.repeat || performance.now() - opened < 250 || (event.key !== ' ' && event.key !== 'Enter')) return;
        if (event.target !== go && event.target.closest?.('button')) return;
        event.preventDefault(); finish();
      };
      const onAbort = () => { done(); reject(context.signal.reason); };
      go.addEventListener('click', finish);
      addEventListener('keydown', onKey);
      context.signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Waits `ms`, or rejects at once on abort. */
  function sleep(ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { context.signal.removeEventListener('abort', onAbort); resolve(); }, ms);
      const onAbort = () => { clearTimeout(timer); reject(context.signal.reason); };
      context.signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  return {
    root, canvas, ctx, A, mouse, fx, sleep, card,
    /** The calibration clock; it shares requestAnimationFrame's timeline. */
    now: () => context.clock.nowMs(),
    get scene() { return scene; },
    set scene(draw) { scene = draw; },
    tag(text, head = false) { tag.textContent = text; tag.classList.toggle('head', head); },
    /** Viewport-relative position of a canvas point, as the package's target. */
    point(x, y) { return { xNorm: clamp(x / A.W, 0, 1), yNorm: clamp(y / A.H, 0, 1) }; },
    destroy() { cancelAnimationFrame(raf); root.removeEventListener('pointermove', onMove); root.remove(); },
  };
}

export function spawnRipple(fx, x, y, color = PAL.ochre, count = 8) {
  const t0 = performance.now();
  fx.push({ kind: 'ring', x, y, color, t0, dur: 320, r0: 14, r1: 54 });
  for (let i = 0; i < count; i++) {
    const a = (6.2832 * i) / count + rr(-0.25, 0.25), speed = rr(55, 145);
    fx.push({ kind: 'confetti', x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, color, t0, dur: rr(280, 440), r: rr(2.4, 4.2) });
  }
}

export function spawnBadge(fx, x, y, label, color, gold = false) {
  fx.push({ kind: 'badge', x, y, label, color, gold, t0: performance.now(), dur: 640 });
}

function drawFx(g, fx, t) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i], u = (t - f.t0) / f.dur;
    if (u < 0) continue;
    if (u >= 1) { fx.splice(i, 1); continue; }
    const a = 1 - u;
    g.save();
    if (f.kind === 'ring') {
      g.strokeStyle = f.color; g.globalAlpha = a * 0.78; g.lineWidth = 2.4;
      g.beginPath(); g.arc(f.x, f.y, f.r0 + (f.r1 - f.r0) * (1 - a * a), 0, 7); g.stroke();
    } else if (f.kind === 'badge') {
      const lift = (1 - Math.pow(1 - u, 3)) * 30;
      const pop = u < 0.18 ? 0.65 + (u / 0.18) * 0.45 : (u < 0.32 ? 1.1 - ((u - 0.18) / 0.14) * 0.1 : 1.0);
      g.globalAlpha = u > 0.70 ? clamp((1 - u) / 0.30, 0, 1) : 1;
      g.translate(f.x, f.y - lift); g.scale(pop, pop);
      g.font = '700 13px system-ui, -apple-system, sans-serif';
      const bw = Math.max(28, Math.ceil(g.measureText(f.label).width + 18));
      g.fillStyle = f.gold ? PAL.ochre : f.color; g.strokeStyle = PAL.ink; g.lineWidth = 1.8;
      g.beginPath(); g.roundRect(-bw / 2, -13, bw, 26, 13); g.fill(); g.stroke();
      g.fillStyle = PAL.ink; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(f.label, 0, 0.5);
    } else {
      const s = (t - f.t0) / 1000;
      g.fillStyle = f.color; g.globalAlpha = a;
      g.beginPath(); g.arc(f.x + f.vx * s * (1 - 0.3 * u), f.y + f.vy * s * (1 - 0.3 * u), f.r * (0.4 + 0.6 * a), 0, 7); g.fill();
    }
    g.restore();
  }
}

// Short synthesized cues, as in the engine. Browsers allow audio after the first click.
let audio = null, muted = false;
export function setSound(on) { muted = !on; }
function tone({ type = 'triangle', f, f2, at = 0, peak, end, stop }) {
  audio ??= new AudioContext();
  const t0 = audio.currentTime + at, o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t0);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + end * 0.75);
  g.gain.setValueAtTime(0.001, t0); g.gain.linearRampToValueAtTime(peak, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0006, t0 + end);
  o.connect(g); g.connect(audio.destination); o.start(t0); o.stop(t0 + stop);
}
function play(fn) { if (!muted) try { fn(); } catch { /* audio is optional */ } }
const SCALE = [392.0, 440.0, 493.88, 587.33, 659.25, 783.99, 880.0, 987.77, 1174.66];
export const sounds = {
  stamp: (streak = 1) => play(() => {
    tone({ type: 'sine', f: 165, f2: 62, peak: 0.11, end: 0.085, stop: 0.095 });
    const f = SCALE[clamp(streak - 1, 0, SCALE.length - 1)];
    tone({ f, at: 0.018, peak: 0.065, end: 0.3, stop: 0.32 });
    tone({ type: 'sine', f: f * 2, at: 0.018, peak: streak >= 3 ? 0.02 : 0.012, end: 0.3, stop: 0.32 });
    if (streak >= 3) tone({ type: 'sine', f: f * 1.5, at: 0.048, peak: 0.032, end: 0.28, stop: 0.3 });
  }),
  bonk: () => play(() => [220, 175].forEach((f, k) => tone({ f, f2: f * 0.82, at: k * 0.055, peak: 0.042, end: 0.09, stop: 0.1 }))),
  fanfare: () => play(() => [523.25, 659.25, 783.99, 1046.5].forEach((f, k) => tone({ f, at: k * 0.065, peak: 0.048, end: 0.42, stop: 0.44 }))),
  drum: beat => play(() => tone({ type: 'sine', f: (beat === 0 ? 155 : 195) * 1.45, f2: (beat === 0 ? 155 : 195) * 0.65, peak: 0.095, end: 0.14, stop: 0.16 })),
  whoosh: (streak = 1, ace = true) => play(() => {
    const f = SCALE[clamp(streak - 1, 0, SCALE.length - 1)];
    (ace ? [f, f * 1.25, f * 1.5] : [f, f * 1.25]).forEach((nf, k) =>
      tone({ type: k ? 'sine' : 'triangle', f: nf, at: 0.02 + k * 0.032, peak: ace ? 0.052 : 0.038, end: 0.34, stop: 0.36 }));
  }),
};
