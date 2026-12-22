// Head Pilot Hoops: steer a biplane through each hoop with your head while
// looking at the star in its centre. Each hoop records the star's position for
// the whole time it is on screen, so the fit sees the eyes at several head poses.
import { clamp, clearOfCheck, createStage, PAL, rr, shuffle, sounds, spawnBadge, spawnRipple } from './stage.js';

const CHOREOS = {
  roll: [{ move: 'roll_left', sim: { rollDeg: -22 } }, { move: 'roll_right', sim: { rollDeg: 22 } }],
  lr: [{ move: 'left', sim: { hx: -0.9 } }, { move: 'right', sim: { hx: 0.9 } }],
  io: [{ move: 'in', sim: { hz: 0.9 } }, { move: 'out', sim: { hz: -0.9 } }],
  ud: [{ move: 'up', sim: { hy: -0.85 } }, { move: 'down', sim: { hy: 0.85 } }],
};
const CUES = {
  roll_left: ['Tilt HEAD left (ear to shoulder)', 'Tilt head LEFT (ear to shoulder) + look at star'],
  roll_right: ['Tilt HEAD right (ear to shoulder)', 'Tilt head RIGHT (ear to shoulder) + look at star'],
  left: ['Shift HEAD left', 'Shift head LEFT + look at star'],
  right: ['Shift HEAD right', 'Shift head RIGHT + look at star'],
  in: ['Lean CLOSER to screen', 'Lean CLOSER to the screen + look at star'],
  out: ['Pull BACK slightly', 'Pull BACK slightly + look at star'],
  up: ['Lift CHIN up', 'Lift your CHIN up + look at star'],
  down: ['Dip CHIN down', 'Dip your CHIN down + look at star'],
};
const STAR_OFFSET = { left: [-42, 0], right: [42, 0], up: [0, -36], down: [0, 36] };
const SKIES = {
  TL: ['#423047', '#1d1824', 'rgba(242, 204, 143, 0.28)'], TR: ['#2b3e52', '#161f2b', 'rgba(244, 239, 230, 0.26)'],
  BL: ['#4a2c31', '#1e1720', 'rgba(224, 122, 95, 0.30)'], BR: ['#242c47', '#131622', 'rgba(180, 212, 240, 0.30)'],
  C: ['#313347', '#191922', 'rgba(242, 204, 143, 0.25)'],
};
const BEAT_MS = 310, ROLL_NEEDED_DEG = 14, SETTLE_MS = 320, TIMEOUT_MS = 9000;

/** `count` hoop pairs, each a two-move choreography; the site demo's quick preset is 2: roll, then in/out. */
export function headPilotHoops({ count = 2, choreos = ['roll', 'io'] } = {}) {
  return {
    id: 'head-pilot-hoops', version: '1', requirements: { feedback: 'none', headPose: true },
    async run(context) {
      const stage = createStage(context);
      const head = headTracker(context);
      try {
        await play(context, stage, head, count, choreos);
        return 'completed';
      } catch (error) {
        if (context.signal.aborted) return 'cancelled';
        throw error;
      } finally { head.stop(); stage.destroy(); }
    },
  };
}

/**
 * The package reports head pose in millimetres and degrees. This converts it to
 * the engine's units (about one unit per full move), relative to the pose at the start.
 */
function headTracker(context) {
  let target = null, base = null, lastSeen = -Infinity;
  const state = { hx: 0, hy: 0, hz: 0, rollDeg: 0, yawDeg: 0, pitchDeg: 0 };
  const stop = context.onFrame(frame => {
    const pose = frame.pose;
    if (!pose || frame.face !== 'present') return;
    lastSeen = context.clock.nowMs();
    base ??= { ...pose, lateralMm: pose.lateralMm ?? 0 };
    target = {
      hx: clamp(((pose.lateralMm ?? 0) - base.lateralMm) / 45, -1.45, 1.45),
      hy: clamp(-(pose.pitchDeg - base.pitchDeg) / 15, -1.45, 1.45),
      hz: clamp((base.distanceMm / pose.distanceMm - 1) / 0.25, -1.45, 1.45),
      rollDeg: clamp(pose.rollDeg - base.rollDeg, -42, 42),
      yawDeg: clamp(pose.yawDeg - base.yawDeg, -38, 38),
      pitchDeg: clamp(pose.pitchDeg - base.pitchDeg, -30, 30),
    };
  });
  return {
    state, stop,
    neutral() { base = null; target = null; Object.keys(state).forEach(k => { state[k] = 0; }); },
    seen: () => context.clock.nowMs() - lastSeen < 900,
    update() {
      if (target) for (const k of Object.keys(state)) state[k] += (target[k] - state[k]) * 0.22;
      return state;
    },
  };
}

function progressFor(move, h) {
  if (move === 'left') return clamp(-h.hx / 0.50, 0, 1);
  if (move === 'right') return clamp(h.hx / 0.50, 0, 1);
  if (move === 'in') return clamp(h.hz / 0.45, 0, 1);
  if (move === 'out') return clamp(-h.hz / 0.40, 0, 1);
  if (move === 'up') return clamp(-h.hy / 0.42, 0, 1);
  if (move === 'down') return clamp(h.hy / 0.42, 0, 1);
  if (move === 'roll_left') return clamp(-h.rollDeg / ROLL_NEEDED_DEG, 0, 1);
  if (move === 'roll_right') return clamp(h.rollDeg / ROLL_NEEDED_DEG, 0, 1);
  return 0;
}

async function play(context, stage, head, count, choreoNames) {
  const { A, sleep } = stage;
  const step = context.step ?? { index: 0, total: 1 };
  await stage.card({
    eyebrow: `Calibration ${step.index + 1} of ${step.total} · Head Pilot Hoops`,
    title: 'Hands off your mouse — steer with your HEAD!',
    body: 'Move your real head to fly the plane through each hoop while looking at the spinning star: shift left/right, lean closer/back, lift/dip your chin, and tilt your ear toward your shoulder for angled hoops.',
    pill: 'NO MOUSE NEEDED · Move & tilt your HEAD to match the outline',
    head: true,
    cta: `Start Game ${step.index + 1}`,
  });
  head.neutral();
  const label = `Game ${step.index + 1} of ${step.total} · HEAD ONLY (no mouse)`;
  let streak = 0, best = 0;
  const log = [];

  await hoop({ x: A.cx, y: A.cy, q: 'C' }, CHOREOS.lr[0], { warmup: true });
  await sleep(240);

  // Hoops sit in the four quadrants, kept clear of the accuracy check's own dots.
  const padX = Math.min(130, A.w * 0.15), padY = Math.min(115, A.h * 0.17);
  const sample = (q, steps) => {
    const left = q[1] === 'L', top = q[0] === 'T';
    for (let tries = 0; ; tries++) {
      const x = left ? rr(A.x0 + padX, A.cx - A.w * 0.12) : rr(A.cx + A.w * 0.12, A.x1 - padX);
      const y = top ? rr(A.y0 + padY, A.cy - A.h * 0.08) : rr(A.cy + A.h * 0.08, A.y1 - padY);
      const stars = steps.map(({ move }) => stage.point(x + (STAR_OFFSET[move]?.[0] ?? 0), y + (STAR_OFFSET[move]?.[1] ?? 0)));
      if (tries > 200) return null;
      if (stars.every(p => clearOfCheck(p.xNorm, p.yNorm, tries > 60 ? 0.04 : 0.06))) return { q, x, y };
    }
  };
  const quads = shuffle(['TL', 'TR', 'BL', 'BR']);
  const plan = Array.from({ length: count }, (_, id) => {
    const steps = CHOREOS[choreoNames[id % choreoNames.length]];
    return { spot: sample(quads[id % 4], steps), steps };
  }).filter(round => round.spot);
  const gilded = plan.length >= 2 ? Math.floor(Math.random() * plan.length) : -1;
  for (const [id, { spot, steps }] of plan.entries()) {
    for (const [si, move] of steps.entries()) {
      await hoop(spot, move, { id: `hoop-${id + 1}-${move.move}`, gilded: id === gilded && si === 1 });
      await sleep(220);
    }
  }
  await flightLog();

  async function hoop(spot, { move, sim }, { warmup = false, id = null, gilded: isGilded = false }) {
    const [cue, bar] = CUES[move];
    stage.tag(`${label}: ${bar}`, true);
    const [ox, oy] = STAR_OFFSET[move] ?? [0, 0];
    const starX = spot.x + ox, starY = spot.y + oy;
    const minMoveMs = warmup ? 4800 : 2700, assistMs = warmup ? 6800 : 5100;
    const tStep = stage.now();
    let lockedMs = 0, beats = 0, lastT = tStep, clearedAt = null, hint = 0, liveLocks = 0, locks = 0;

    const outcome = await new Promise((resolve, reject) => {
      const finish = kind => {
        if (clearedAt != null) return;
        clearedAt = stage.now();
        cleanup();
        resolve({ kind, pureHead: kind !== 'timeout' && locks > 0 && liveLocks / locks >= 0.5 });
      };
      // Space, Enter or a click can finish only after two beats, so the held pose is always recorded.
      const onKey = event => {
        if (!event.repeat && (event.key === ' ' || event.key === 'Enter') && beats >= 2) { event.preventDefault(); finish('key'); }
      };
      const onDown = event => { if (!event.target.closest('button') && beats >= 2) finish('click'); };
      const onAbort = () => { cleanup(); reject(context.signal.reason); };
      const timer = setTimeout(() => finish('timeout'), TIMEOUT_MS);
      const cleanup = () => {
        clearTimeout(timer); removeEventListener('keydown', onKey); stage.root.removeEventListener('pointerdown', onDown);
        context.signal.removeEventListener('abort', onAbort);
      };
      addEventListener('keydown', onKey);
      stage.root.addEventListener('pointerdown', onDown);
      context.signal.addEventListener('abort', onAbort, { once: true });

      stage.canvas.dataset.star = JSON.stringify([starX, starY]);
      stage.scene = t => {
        const ms = t - tStep, dt = clamp(t - lastT, 0, 80);
        lastT = t;
        const h = head.update();
        const live = progressFor(move, h);
        // As in the demo, progress fills on its own after a while so nobody gets stuck.
        const assist = clamp((ms - minMoveMs) / Math.max(400, assistMs - minMoveMs), 0, 1);
        const prog = clearedAt != null ? 1 : Math.max(live, assist);
        if (clearedAt == null) {
          if (prog >= 0.72 && ms >= 420) {
            lockedMs += dt; locks++;
            if (live >= 0.68) liveLocks++;
            const next = Math.min(3, Math.floor(lockedMs / BEAT_MS) + 1);
            if (next > beats) {
              beats = next;
              if (beats < 3) { sounds.drum(beats - 1); spawnRipple(stage.fx, starX, starY, PAL.ochre, 6); } else finish('hoop');
            }
          } else lockedMs = Math.max(0, lockedMs - dt * 0.45);
        }
        const beatFrac = clearedAt != null ? 1 : (lockedMs % BEAT_MS) / BEAT_MS;
        const whooshU = clearedAt != null ? clamp((t - clearedAt) / 300, 0, 1) : 0;
        const wantHint = !warmup && clearedAt == null && ms > 1700 && live < 0.42;
        hint = clamp(hint + (wantHint ? dt / 360 : -dt / 220), 0, 1);
        drawArena(stage.ctx, spot.x, spot.y, move, h, prog, beats, beatFrac, ms, {
          q: spot.q, streakGold: streak >= 3 || isGilded, whooshU, warmup, hint, sim, gilded: isGilded,
          cue: head.seen() ? cue : 'We can’t see your face. Move back into view.',
        });
      };
    });

    delete stage.canvas.dataset.star;
    if (warmup) {
      sounds.whoosh(2, true); spawnRipple(stage.fx, starX, starY, PAL.ochre, 14);
      await sleep(320);
    } else {
      context.submit({
        purpose: 'calibration', targetId: id, geometryId: context.viewport.geometryId,
        target: { kind: 'stationary', point: stage.point(starX, starY) },
        fromMs: tStep + SETTLE_MS, untilMs: clearedAt, evidence: { kind: 'scheduled' },
      });
      const cleared = outcome.kind !== 'timeout', ace = cleared && outcome.pureHead;
      streak = ace ? streak + 1 : 0;
      best = Math.max(best, streak);
      log.push({ ace, cleared });
      if (cleared) {
        sounds.whoosh(isGilded ? Math.max(streak, 4) : ace ? streak : 1, ace || isGilded);
        flythrough(stage.fx, starX, starY, ace, streak);
        await sleep(320);
      } else {
        sounds.bonk();
        await sleep(220);
      }
    }
    stage.scene = null;
  }

  async function flightLog() {
    const t0 = stage.now(), dur = 1200, gap = 34, startX = A.cx - ((log.length - 1) * gap) / 2;
    const aces = log.filter(m => m.ace).length;
    sounds.fanfare();
    stage.scene = t => {
      const g = stage.ctx, ms = t - t0, alpha = 1 - clamp((ms - (dur - 240)) / 240, 0, 1);
      g.save(); g.globalAlpha = alpha;
      drawBiplane(g, A.cx, A.cy - 58, Math.sin(ms / 240) * 14, 1.15, true, ms, aces >= 3);
      log.forEach((m, k) => {
        const inU = clamp((ms - k * 36) / 140, 0, 1);
        if (inU <= 0) return;
        const sc = 0.5 + 0.5 * Math.sin(inU * Math.PI / 2);
        g.save(); g.translate(startX + k * gap, A.cy + 4); g.scale(sc, sc);
        g.fillStyle = m.ace ? PAL.ochre : m.cleared ? PAL.sage : 'rgba(244,239,230,0.16)';
        g.strokeStyle = PAL.ink; g.lineWidth = 1.6;
        g.beginPath(); g.arc(0, 0, m.ace ? 12.5 : 10.5, 0, 7); g.fill(); g.stroke();
        g.fillStyle = PAL.ink; g.font = '700 12px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(m.ace ? '★' : m.cleared ? '✓' : '·', 0, 0.5);
        g.restore();
      });
      const txt = clamp((ms - 180) / 220, 0, 1) * alpha;
      if (txt > 0.02) {
        g.globalAlpha = txt; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = PAL.inkSoft; g.font = '500 13.5px system-ui, -apple-system, sans-serif';
        g.fillText(`${aces}/${log.length} Ace hoops  ·  best streak ×${best}`, A.cx, A.cy + 44);
      }
      g.restore();
    };
    await sleep(dur);
    stage.scene = null;
  }
}

function flythrough(fx, x, y, ace, streak) {
  const t0 = performance.now(), gold = ace && streak >= 2, col = gold ? PAL.ochre : ace ? PAL.sage : '#9ab8a9';
  fx.push({ kind: 'ring', x, y, color: col, t0, dur: 380, r0: 22, r1: gold ? 86 : 68 });
  const n = ace ? 16 : 10;
  for (let i = 0; i < n; i++) {
    const a = (6.2832 * i) / n + rr(-0.18, 0.18), speed = rr(75, ace ? 195 : 135);
    fx.push({ kind: 'confetti', x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, color: ace && i % 2 === 0 ? PAL.ochre : PAL.card, t0, dur: rr(280, 440), r: rr(2.4, ace ? 4.6 : 3.5) });
  }
  spawnBadge(fx, x, y - 34, ace ? (streak >= 2 ? `ACE! ×${streak} ★` : 'ACE!') : 'CLEAR', col, gold);
}

function drawStar(g, x, y, r, locked, ms) {
  g.save(); g.translate(x, y); g.rotate(ms * (locked ? 0.0036 : 0.0014));
  const sc = locked ? 1.08 + 0.14 * Math.sin(ms / 75) : 1;
  g.scale(sc, sc);
  g.fillStyle = locked ? '#fff3cf' : PAL.ochre; g.strokeStyle = PAL.ink; g.lineWidth = 1.4; g.lineJoin = 'round';
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4, rad = k % 2 === 0 ? r : r * 0.38;
    g[k ? 'lineTo' : 'moveTo'](Math.cos(a) * rad, Math.sin(a) * rad);
  }
  g.closePath(); g.fill(); g.stroke();
  g.fillStyle = locked ? PAL.sage : PAL.terra;
  g.beginPath(); g.arc(0, 0, r * 0.24, 0, 7); g.fill();
  g.restore();
}

function drawBiplane(g, x, y, rollDeg, scale, locked, ms, gold = false) {
  const skin = { wingTop: '#f4efe6', wingBot: '#dfd5c3', hull: '#e07a5f', lockHull: '#81b29a' };
  const wing = locked ? (gold ? PAL.ochre : skin.lockHull) : skin.hull;
  g.save(); g.translate(x, y); g.rotate((rollDeg * Math.PI) / 180); g.scale(scale, scale);
  if (locked) {
    g.strokeStyle = gold ? 'rgba(242, 204, 143, 0.72)' : 'rgba(129, 178, 154, 0.65)'; g.lineWidth = 2.2; g.lineCap = 'round';
    for (const s of [-1, 1]) {
      g.beginPath(); g.moveTo(s * 31, -4); g.quadraticCurveTo(s * 38, 6 + Math.sin(ms / 70 + s) * 3.5, s * 34, 18); g.stroke();
    }
  }
  g.strokeStyle = PAL.ink; g.lineWidth = 1.6; g.lineJoin = 'round';
  g.fillStyle = skin.wingBot; g.beginPath(); g.roundRect(-27, 2, 54, 6.5, 3); g.fill(); g.stroke();
  g.fillStyle = gold && locked ? '#faf0d4' : skin.wingTop; g.beginPath(); g.roundRect(-32, -8, 64, 7.5, 3.5); g.fill(); g.stroke();
  g.fillStyle = wing; g.beginPath(); g.arc(-28.5, -4.2, 2.2, 0, 7); g.arc(28.5, -4.2, 2.2, 0, 7); g.fill();
  g.strokeStyle = PAL.brass; g.lineWidth = 2;
  g.beginPath(); g.moveTo(-17, -1); g.lineTo(-17, 3); g.moveTo(17, -1); g.lineTo(17, 3); g.stroke();
  g.strokeStyle = PAL.ink; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(-7, 8); g.lineTo(-9, 13); g.moveTo(7, 8); g.lineTo(9, 13); g.stroke();
  g.fillStyle = '#2b2a33'; g.beginPath(); g.arc(-9.5, 13.5, 2.6, 0, 7); g.arc(9.5, 13.5, 2.6, 0, 7); g.fill();
  g.fillStyle = wing; g.strokeStyle = PAL.ink; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(-4, -8); g.lineTo(0, -17.5); g.lineTo(4, -8); g.closePath(); g.fill(); g.stroke();
  g.beginPath(); g.arc(0, 0, 7.6, 0, 7); g.fill(); g.stroke();
  g.fillStyle = 'rgba(244, 239, 230, 0.16)'; g.beginPath(); g.arc(0, 0, 11.5, 0, 7); g.fill();
  const prop = (ms * (locked ? 0.055 : 0.035)) % Math.PI;
  g.strokeStyle = 'rgba(244, 239, 230, 0.82)'; g.lineWidth = 2; g.lineCap = 'round';
  g.beginPath(); g.moveTo(-Math.cos(prop) * 11.5, -Math.sin(prop) * 11.5); g.lineTo(Math.cos(prop) * 11.5, Math.sin(prop) * 11.5); g.stroke();
  g.fillStyle = PAL.ochre; g.beginPath(); g.arc(0, 0, 2.8, 0, 7); g.fill();
  g.restore();
}

// A generic face outline in 3D; the demo used the participant's own landmarks, which the package keeps private.
const FACE = {
  oval: [[-0.007, -0.625, 0.114], [0.202, -0.612, 0.125], [0.38, -0.562, 0.192], [0.537, -0.478, 0.308], [0.641, -0.363, 0.443], [0.703, -0.223, 0.575], [0.747, -0.07, 0.708], [0.757, 0.108, 0.818], [0.756, 0.264, 0.865], [0.752, 0.411, 0.865], [0.733, 0.561, 0.83], [0.692, 0.724, 0.759], [0.631, 0.853, 0.628], [0.563, 0.943, 0.491], [0.48, 1.027, 0.374], [0.41, 1.085, 0.282], [0.33, 1.139, 0.197], [0.232, 1.185, 0.136], [0.1, 1.21, 0.114], [-0.051, 1.221, 0.135], [-0.173, 1.201, 0.188], [-0.277, 1.162, 0.275], [-0.375, 1.107, 0.365], [-0.489, 1.023, 0.489], [-0.582, 0.921, 0.622], [-0.662, 0.778, 0.754], [-0.724, 0.593, 0.836], [-0.762, 0.416, 0.878], [-0.79, 0.247, 0.879], [-0.819, 0.08, 0.848], [-0.835, -0.101, 0.754], [-0.827, -0.258, 0.627], [-0.762, -0.399, 0.501], [-0.642, -0.511, 0.37], [-0.456, -0.588, 0.239], [-0.248, -0.622, 0.16], [-0.007, -0.625, 0.114]],
  nose_bridge: [[0, -0.08, 0], [0, 0, -0.056], [0, 0.076, -0.118], [0, 0.147, -0.177], [0, 0.222, -0.243], [0, 0.313, -0.283], [0, 0.386, -0.269]],
  nose_base: [[-0.2, 0.471, 0.035], [-0.095, 0.487, -0.056], [0, 0.491, -0.091], [0.095, 0.487, -0.056], [0.2, 0.471, 0.035]],
  brow_r: [[-0.66, -0.14, 0.29], [-0.6, -0.2, 0.19], [-0.49, -0.24, 0.11], [-0.34, -0.25, 0.05], [-0.17, -0.24, 0.01]],
  brow_l: [[0.17, -0.24, 0.01], [0.34, -0.25, 0.05], [0.49, -0.24, 0.11], [0.6, -0.2, 0.19], [0.66, -0.14, 0.29]],
  eye_r: [[-0.5, 0, 0.275], [-0.437, -0.041, 0.204], [-0.384, -0.054, 0.189], [-0.319, -0.061, 0.183], [-0.2, -0.01, 0.2], [-0.29, 0.002, 0.19], [-0.35, 0.01, 0.192], [-0.436, 0.013, 0.23], [-0.5, 0, 0.275]],
  eye_l: [[0.2, -0.01, 0.2], [0.319, -0.061, 0.183], [0.384, -0.054, 0.189], [0.437, -0.041, 0.204], [0.5, 0, 0.275], [0.436, 0.013, 0.23], [0.35, 0.01, 0.192], [0.29, 0.002, 0.19], [0.2, -0.01, 0.2]],
  mouth: [[-0.28, 0.744, 0.135], [-0.21, 0.658, 0.04], [-0.09, 0.594, -0.048], [0, 0.597, -0.058], [0.09, 0.594, -0.048], [0.21, 0.658, 0.04], [0.28, 0.744, 0.135], [0.21, 0.785, 0.05], [0.09, 0.82, -0.024], [0, 0.828, -0.03], [-0.09, 0.82, -0.024], [-0.21, 0.785, 0.05], [-0.28, 0.744, 0.135]],
};

/** A face outline turned to `pose`; also used by the example's camera check. */
export function drawHead(g, cx, cy, baseR, pose, stroke, fill, dashed = false) {
  const dx = clamp(pose.hx || 0, -1.35, 1.35) * baseR * 0.85, dy = clamp(pose.hy || 0, -1.35, 1.35) * baseR * 0.62;
  const sc = baseR * clamp(1 + (pose.hz || 0) * 0.3, 0.64, 1.44);
  const [r, y, p] = [pose.rollDeg || 0, clamp(pose.yawDeg || 0, -38, 38), clamp(pose.pitchDeg || 0, -30, 30)].map(d => (d * Math.PI) / 180);
  const proj = ([x0, yy, z0]) => {
    const y0 = yy - 0.16;
    const y1 = Math.cos(p) * y0 - Math.sin(p) * z0, z1 = Math.sin(p) * y0 + Math.cos(p) * z0;
    const x2 = Math.cos(y) * x0 + Math.sin(y) * z1, z2 = -Math.sin(y) * x0 + Math.cos(y) * z1;
    const persp = 3.2 / Math.max(1.4, 3.2 + z2);
    return [(Math.cos(r) * x2 - Math.sin(r) * y1) * sc * persp, (Math.sin(r) * x2 + Math.cos(r) * y1) * sc * persp];
  };
  const line = pts => { g.beginPath(); pts.forEach((pt, i) => g[i ? 'lineTo' : 'moveTo'](...proj(pt))); };
  g.save(); g.translate(cx + dx, cy + dy); g.lineCap = 'round'; g.lineJoin = 'round';
  if (dashed) g.setLineDash([4.5, 3.5]);
  g.strokeStyle = stroke; g.lineWidth = dashed ? 1.9 : 2.2;
  line(FACE.oval);
  if (fill) { g.fillStyle = fill; g.fill(); }
  g.stroke();
  g.lineWidth = dashed ? 1.35 : 1.65;
  for (const key of ['brow_r', 'brow_l', 'eye_r', 'eye_l', 'nose_bridge', 'nose_base', 'mouth']) { line(FACE[key]); g.stroke(); }
  g.restore();
}

function drawArena(g, cx, cy, move, h, prog, beats, beatFrac, ms, o) {
  const R = 98, locked = prog >= 0.72 || o.whooshU > 0, [c0, c1, streakCol] = SKIES[o.q] ?? SKIES.C;
  const lockCol = o.streakGold ? PAL.ochre : PAL.sage;
  g.save(); g.translate(cx, cy);
  if (locked) {
    const pulse = (0.55 + 0.45 * Math.sin(ms / 100)) * (1 - o.whooshU);
    g.strokeStyle = o.streakGold ? `rgba(242, 204, 143, ${pulse.toFixed(2)})` : `rgba(129, 178, 154, ${pulse.toFixed(2)})`;
    g.lineWidth = 4.6; g.beginPath(); g.arc(0, 0, R + 9 + beatFrac * 5 + o.whooshU * 14, 0, 7); g.stroke();
  }
  g.save(); g.beginPath(); g.arc(0, 0, R, 0, 7); g.clip();
  const sky = g.createRadialGradient(0, 0, 8, 0, 0, R);
  sky.addColorStop(0, c0); sky.addColorStop(1, c1);
  g.fillStyle = sky; g.fillRect(-R, -R, R * 2, R * 2);
  const [tx, ty] = STAR_OFFSET[move] ?? [0, 0];
  const tRoll = move === 'roll_left' ? -24 : move === 'roll_right' ? 24 : 0;
  const tScale = move === 'in' ? 1.34 : move === 'out' ? 0.72 : 1;
  const speed = o.whooshU > 0 ? 0.0024 : locked ? 0.00105 : 0.00055;
  g.strokeStyle = streakCol; g.lineCap = 'round';
  for (let k = 0; k < 8; k++) {
    const z = (ms * speed + k / 8) % 1, ang = k * 0.7854 + 0.35, r0 = 14 + z * z * R * 0.75, r1 = r0 + (locked ? 16 : 9) * z + o.whooshU * 18;
    g.lineWidth = 1.1 + z * 1.4; g.globalAlpha = (1 - z) * 0.75;
    g.beginPath(); g.moveTo(tx + Math.cos(ang) * r0, ty + Math.sin(ang) * r0); g.lineTo(tx + Math.cos(ang) * r1, ty + Math.sin(ang) * r1); g.stroke();
  }
  g.globalAlpha = 1;
  for (let k = 0; k < 3; k++) {
    const z = (ms * speed + k / 3) % 1;
    g.strokeStyle = `rgba(244, 239, 230, ${(0.14 * (1 - z)).toFixed(3)})`; g.lineWidth = 1.2;
    g.beginPath(); g.arc(tx * (1 - z * 0.5), ty * (1 - z * 0.5), 18 + z * z * (R + 14), 0, 7); g.stroke();
  }
  const px = clamp(h.hx * 54, -52, 52), py = clamp(h.hy * 46, -44, 44);
  if ((o.warmup || o.hint > 0.02) && o.whooshU < 0.2) {
    const ga = o.warmup ? 1 : o.hint;
    const osc = o.warmup ? 0.45 + 0.55 * Math.sin(((ms % 1800) / 1800) * Math.PI) : 1;
    const k = o.warmup ? osc * 0.95 : 0.9, sim = o.sim;
    g.save();
    g.globalAlpha = ga * (o.warmup ? 0.68 : 0.46);
    drawHead(g, 0, 0, 34, { hx: (sim.hx ?? 0) * k, hy: (sim.hy ?? 0) * k, hz: (sim.hz ?? 0) * k, rollDeg: (sim.rollDeg ?? 0) * (o.warmup ? osc : 1) }, PAL.ochre, 'rgba(242, 204, 143, 0.08)', true);
    g.globalAlpha = ga * (o.warmup ? 0.8 : 0.44);
    drawHead(g, 0, 0, 34, h, locked ? PAL.sage : '#f4efe6', locked ? 'rgba(129, 178, 154, 0.14)' : 'rgba(244, 239, 230, 0.08)');
    g.restore();
  }
  const zoom = (1 + beats * 0.065 + (locked ? beatFrac * 0.04 : 0)) * (o.whooshU > 0 ? 1 + Math.pow(o.whooshU, 1.4) * 1.55 : 1);
  g.save(); g.translate(tx, ty); g.scale(zoom, zoom); g.rotate((tRoll * Math.PI) / 180);
  if (o.whooshU > 0) g.globalAlpha = clamp(1 - o.whooshU * 1.15, 0, 1);
  const hoopR = 36 * tScale;
  g.strokeStyle = locked ? lockCol : PAL.ochre; g.lineWidth = locked ? 5.2 : 4;
  g.beginPath(); g.arc(0, 0, hoopR, 0, 7); g.stroke();
  g.strokeStyle = locked ? '#fff5d6' : PAL.card; g.lineWidth = 3.2; g.lineCap = 'round';
  g.beginPath(); g.moveTo(-hoopR - 9, 0); g.lineTo(-hoopR + 7, 0); g.moveTo(hoopR - 7, 0); g.lineTo(hoopR + 9, 0); g.stroke();
  if (!locked && (move === 'in' || move === 'out')) {
    const pulse = (ms % 900) / 900, inward = move === 'in', dir = inward ? 1 : -1;
    g.strokeStyle = `rgba(242, 204, 143, ${(0.85 * (1 - pulse * 0.45)).toFixed(2)})`; g.lineWidth = 2.2;
    for (let k = 0; k < 4; k++) {
      g.save(); g.rotate((k * Math.PI) / 2 + Math.PI / 4); g.translate(hoopR + (inward ? 4 + pulse * 10 : 12 - pulse * 9), 0);
      g.beginPath(); g.moveTo(-dir * 4, -4); g.lineTo(dir * 2, 0); g.lineTo(-dir * 4, 4); g.stroke(); g.restore();
    }
  }
  g.restore();
  if (o.whooshU < 0.35) {
    if (o.gilded) drawStar(g, tx, ty, locked ? 13.5 : 12.2, true, -ms * 0.7);
    drawStar(g, tx, ty, locked ? 9.5 : 8.5, locked, ms);
  }
  if (!locked && (Math.abs(tx - px) > 16 || Math.abs(ty - py) > 16) && STAR_OFFSET[move]) {
    const pulse = (ms % 700) / 700;
    g.fillStyle = `rgba(242, 204, 143, ${(0.75 * (1 - pulse)).toFixed(2)})`;
    g.beginPath(); g.arc(px + (tx - px) * (0.28 + pulse * 0.45), py + (ty - py) * (0.28 + pulse * 0.45), 3.6, 0, 7); g.fill();
  }
  drawBiplane(g, px, py, clamp(h.rollDeg * 1.15, -36, 36), clamp(1 + h.hz * 0.42, 0.64, 1.45) * (1 + Math.sin(o.whooshU * Math.PI) * 0.16), locked, ms, o.streakGold);
  for (let b = 0; b < 3; b++) {
    const lit = b < beats;
    g.fillStyle = lit ? lockCol : 'rgba(244, 239, 230, 0.22)'; g.strokeStyle = lit ? '#fff5d6' : 'rgba(244, 239, 230, 0.38)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc((b - 1) * 18, R - 18, lit ? 5.6 : 4.2, 0, 7); g.fill(); g.stroke();
  }
  g.restore();
  g.strokeStyle = PAL.brass; g.lineWidth = 4.2; g.beginPath(); g.arc(0, 0, R, 0, 7); g.stroke();
  g.fillStyle = '#5c4a32';
  for (let k = 0; k < 8; k++) { g.beginPath(); g.arc(Math.cos((k * Math.PI) / 4) * R, Math.sin((k * Math.PI) / 4) * R, 1.7, 0, 7); g.fill(); }
  g.strokeStyle = locked ? lockCol : PAL.ochre; g.lineWidth = 3.5; g.lineCap = 'round';
  g.beginPath(); g.arc(0, 0, R + 6, -Math.PI / 2, -Math.PI / 2 + 6.2832 * clamp(prog, 0.04, 1)); g.stroke();
  if (move === 'roll_left' || move === 'roll_right') {
    const toR = move === 'roll_right', a0 = toR ? -Math.PI * 0.72 : -Math.PI * 0.28, a1 = toR ? -Math.PI * 0.28 : -Math.PI * 0.72;
    g.strokeStyle = locked ? lockCol : PAL.ochre; g.lineWidth = 3;
    g.beginPath(); g.arc(0, 0, R + 18, a0, a1, !toR); g.stroke();
    g.save(); g.translate(Math.cos(a1) * (R + 18), Math.sin(a1) * (R + 18)); g.rotate(a1 + (toR ? Math.PI / 2 : -Math.PI / 2));
    g.beginPath(); g.moveTo(-6, -6); g.lineTo(4, 0); g.lineTo(-6, 6); g.stroke(); g.restore();
  }
  g.textAlign = 'center'; g.textBaseline = 'top'; g.fillStyle = locked ? PAL.sage : PAL.card;
  g.font = '600 14px system-ui, -apple-system, sans-serif';
  g.fillText(locked ? 'Locked! Look at the star…' : o.cue, 0, R + 16);
  g.restore();
}
