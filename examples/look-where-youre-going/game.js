// The skate game: canvas, obstacles, collisions and the replay. It knows nothing
// about eye tracking; index.ts feeds it gaze through steerTo(x, y), the same way keys do.

// Pixel art copied from Bigspin's 404 page (same company; see ../_demo-app/CREDITS.md). '_' is transparent.
const SKATER = ['___33______', '__3A33_____', '__3FF3_____', '__3FF3_____', '___55______', '__5555_____',
  '_55AA55____', '___55______', '__5__5_____', '__5__5_____', '_33__33____'];
const BOARD = ['_DDDDDDD_', 'D33333333D', '_7_____7__'];
const SPRITES = {
  cone: ['___E___', '__EEE__', '__EWE__', '_EEEEE_', '_EWEWE_', 'EEEEEEE'],
  box: ['8888888888', '7788888877', '7777777777', '7777777777', '7788888877'],
  hydrant: ['__RR__', '_RRRR_', 'RRRRRR', '_RRRR_', '_RRRR_', '_RRRR_', '_R__R_'],
  rail: ['8888888888', '__7____7__', '__7____7__', '__7____7__', '__7____7__', '__7____7__', '__7____7__'],
};
const COLORS = { F: '#F5C6A0', 5: '#5CAD70', A: '#874FFF', 3: '#2A4A30', D: '#8B6B4A', 7: '#6B7280', 8: '#9CA3AF',
  R: '#DA3724', E: '#FA7E1E', W: '#F5F5F0' };
const BG = '#0A1F12', GREEN = '#5CAD70', PURPLE = '#874FFF', RED = '#DA3724', LINE = '#2A4A30';
const FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';
const KEYS = { ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1] };
export const KEYS_HINT = 'Arrow keys to skate';

/**
 * `follow`: how fast the skater catches up with its target, per second.
 * `onOver(result)` runs after a wipeout with the score and the log for the replay.
 * `signal` removes the game's key and resize listeners when the page that holds it goes away.
 * `top`: px to keep clear above the mode label, for a button the host page puts in that corner.
 * The canvas covers the viewport, so viewport gaze coordinates are canvas coordinates.
 */
export function createGame({ canvas, hint, live, follow, showGaze, onOver, signal, top = 0 }) {
  const ctx = canvas.getContext('2d');
  const held = new Set();
  let game = null;

  function start(mode, opening) {
    resize();
    held.clear();
    const now = performance.now(), W = canvas.width, H = canvas.height;
    game = { mode, start: now, last: now, score: 0, x: W / 2, y: H * 0.78, target: { x: W / 2, y: H * 0.78 }, keyAt: -Infinity,
      obstacles: [], nextSpawn: now + 1200, crashed: null, raf: 0, gaze: null,
      log: { gaze: [], path: [{ t: now, x: 0.5 }], passed: [] } };
    canvas.dataset.x = '0.50';
    opening ??= mode === 'gaze' ? 'Look where you want to go. The skater follows your eyes.' : `Keyboard play: ${KEYS_HINT}.`;
    hint.textContent = opening;
    setTimeout(() => { if (game?.start === now && hint.textContent === opening) hint.textContent = ''; }, 3500);
    announce('Go!');
    game.raf = requestAnimationFrame(frame);
  }

  // The gaze point becomes the skater's target; frame() eases toward it, which
  // also smooths webcam jitter. Recent arrow-key use takes priority over gaze.
  function steerTo(x, y, capturedAtMs = performance.now()) {
    if (!game || game.crashed) return;
    const now = performance.now();
    game.gaze = { x, y, at: now };
    game.log.gaze.push({ t: capturedAtMs, x: x / canvas.width });
    if (now - game.keyAt > 800) game.target = { x, y };
  }

  /** Ends the run without a game-over screen. */
  function stop() {
    if (!game) return;
    cancelAnimationFrame(game.raf);
    game = null;
  }

  function fallBackToKeys(message) {
    if (!game) return;
    game.mode = 'keyboard';
    hint.textContent = message;
  }

  addEventListener('keydown', event => {
    if (!game || game.crashed || !(event.code in KEYS)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return; // macOS sends no keyup while Cmd is held
    event.preventDefault();
    if (!held.size) game.target = { x: game.x, y: game.y };
    held.add(event.code);
  }, { signal });
  addEventListener('keyup', event => held.delete(event.code), { signal });
  addEventListener('blur', () => held.clear(), { signal });
  addEventListener('resize', () => resize(), { signal });

  function resize() {
    canvas.width = innerWidth; canvas.height = innerHeight;
    ctx.imageSmoothingEnabled = false;
  }

  function pixel() { return Math.max(3, Math.round(canvas.height / 150)); }

  /** Hit boxes, smaller than the sprites so a near miss counts as a miss. The skater's covers legs and board, not the head. */
  function skaterBox(P) { return { l: game.x - 2.5 * P, r: game.x + 2.5 * P, t: game.y - 4 * P, b: game.y + 4 * P }; }
  function obstacleBox(o, P) {
    const s = SPRITES[o.type], w = s[0].length * P;
    return { l: o.x - w / 2 + P, r: o.x + w / 2 - P, t: o.y + P, b: o.y + s.length * P - P };
  }

  function spawn(elapsed, W, P) {
    // Hydrants and rails join after the first 10 seconds. Obstacles spawned close
    // together leave gaps of at least GAP, wider than the skater's hit box.
    const pool = elapsed < 10 ? ['cone', 'box'] : ['cone', 'box', 'hydrant', 'rail'];
    const type = pool[Math.floor(Math.random() * pool.length)];
    const w = SPRITES[type][0].length * P, GAP = 9 * P;
    for (let tries = 0; tries < 12; tries++) {
      const x = w / 2 + Math.random() * (W - w);
      const near = game.obstacles.filter(o => o.y < 30 * P);
      if (near.every(o => Math.abs(o.x - x) >= (SPRITES[o.type][0].length * P + w) / 2 + GAP)) {
        game.obstacles.push({ x, type, y: -SPRITES[type].length * P, done: false });
        return;
      }
    }
  }

  function frame(now) {
    if (!game) return;
    const dt = Math.min(0.05, (now - game.last) / 1000);
    game.last = now;
    const W = canvas.width, H = canvas.height, P = pixel(), laneW = W / 3;
    const elapsed = (now - game.start) / 1000;
    const speed = H / Math.max(1.6, 3.2 - elapsed * 0.03);
    const clampX = x => Math.max(6 * P, Math.min(W - 6 * P, x));
    const clampY = y => Math.max(H * 0.3, Math.min(H - 8 * P, y));

    if (!game.crashed) {
      if (held.size) {
        let dx = 0, dy = 0;
        for (const code of held) { dx += KEYS[code][0]; dy += KEYS[code][1]; }
        dx = Math.sign(dx); dy = Math.sign(dy);
        const step = Math.min(W, H) * 0.8 * dt;
        game.target = { x: clampX(game.target.x + dx * step), y: clampY(game.target.y + dy * step) };
        game.keyAt = now;
      }
      const k = 1 - Math.exp(-follow * dt);
      game.x = clampX(game.x + (clampX(game.target.x) - game.x) * k);
      game.y = clampY(game.y + (clampY(game.target.y) - game.y) * k);
      canvas.dataset.x = (game.x / W).toFixed(2);
      if (now - game.log.path.at(-1).t > 50) game.log.path.push({ t: now, x: game.x / W });

      if (now >= game.nextSpawn) { spawn(elapsed, W, P); game.nextSpawn = now + 1000 * Math.max(0.3, 0.7 - elapsed * 0.008); }
      const me = skaterBox(P);
      for (const o of game.obstacles) {
        o.y += speed * dt;
        const b = obstacleBox(o, P);
        if (b.l < me.r && b.r > me.l && b.t < me.b && b.b > me.t) { crash(o, now); break; }
        if (!o.done && o.y > H) {
          o.done = true; game.score++;
          if (game.score % 5 === 0) announce(`Score ${game.score}`);
          game.log.passed.push({ t: now, x: o.x / W, type: o.type });
        }
      }
      game.obstacles = game.obstacles.filter(o => !o.done);
    }

    // Street
    ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
    const offset = (elapsed * speed) % 40;
    ctx.strokeStyle = LINE; ctx.lineWidth = 2; ctx.setLineDash([24, 16]); ctx.lineDashOffset = -offset;
    for (const x of [laneW, laneW * 2]) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    ctx.setLineDash([]);
    ctx.fillStyle = '#1A3520';
    for (let y = -40 + offset; y < H; y += 40) for (const x of [laneW * 0.12, laneW * 2.88]) ctx.fillRect(x, y, 3, 3);

    for (const o of game.obstacles) {
      const sprite = SPRITES[o.type];
      drawSprite(ctx, sprite, o.x - sprite[0].length * P / 2, o.y, P);
    }

    // (game.x, game.y) is the middle of the skater's legs and board.
    const sx = game.x - 5 * P, sy = game.y - 9 * P;
    drawSprite(ctx, SKATER, sx, sy, P);
    drawSprite(ctx, BOARD, sx, sy + SKATER.length * P, P);

    if (showGaze && game.gaze && now - game.gaze.at < 500) {
      ctx.strokeStyle = PURPLE; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(game.gaze.x, game.gaze.y, 18, 0, Math.PI * 2); ctx.stroke();
    }

    ctx.font = `600 ${Math.round(P * 4)}px ${FONT}`; ctx.textAlign = 'right'; ctx.fillStyle = GREEN;
    ctx.fillText(`SCORE: ${game.score}`, W - 4 * P, 7 * P);
    ctx.textAlign = 'left'; ctx.fillStyle = '#9CA3AF';
    ctx.fillText(game.mode === 'gaze' ? 'GAZE' : 'KEYS', 4 * P, 7 * P + top);

    if (game.crashed) {
      ctx.fillStyle = 'rgba(10, 31, 18, 0.7)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = RED; ctx.font = `700 ${P * 10}px ${FONT}`; ctx.textAlign = 'center';
      ctx.fillText('WIPEOUT!', W / 2, H / 2);
      return; // the game-over panel takes over
    }
    game.raf = requestAnimationFrame(frame);
  }

  /** Canvas-only state for screen readers. */
  function announce(text) { live.textContent = text; }

  function crash(obstacle, now) {
    announce(`Wipeout! Score ${game.score}`);
    game.crashed = { t: now, x: obstacle.x / canvas.width, type: obstacle.type };
    canvas.dataset.score = String(game.score);
    const run = game;
    setTimeout(() => {
      if (game !== run) return; // stopped meanwhile
      game = null;
      onOver({ mode: run.mode, score: run.score, start: run.start, crashed: run.crashed, log: run.log });
    }, 900);
  }

  return {
    start, steerTo, stop, fallBackToKeys,
    setHint: text => { hint.textContent = text; },
    get mode() { return game?.mode ?? null; },
    get running() { return Boolean(game && !game.crashed); },
  };
}

function drawSprite(c, sprite, x, y, p) {
  for (let row = 0; row < sprite.length; row++) {
    for (let col = 0; col < sprite[row].length; col++) {
      const k = sprite[row][col];
      if (k === '_') continue;
      c.fillStyle = COLORS[k] ?? '#fff';
      c.fillRect(Math.round(x + col * p), Math.round(y + row * p), p, p);
    }
  }
}

// Time runs up the track, like the street ahead: start at the bottom, the wipeout at the top.
export function drawReplay(target, { start, crashed, log }) {
  const c = target.getContext('2d');
  const W = target.width, H = target.height, laneW = W / 3, top = 40, bottom = H - 20;
  const end = crashed?.t ?? performance.now();
  const y = t => bottom - (Math.max(start, Math.min(end, t)) - start) / Math.max(1, end - start) * (bottom - top);
  c.imageSmoothingEnabled = false;
  c.fillStyle = BG; c.fillRect(0, 0, W, H);
  c.strokeStyle = LINE; c.lineWidth = 2; c.setLineDash([10, 8]);
  for (const x of [laneW, laneW * 2]) { c.beginPath(); c.moveTo(x, top - 20); c.lineTo(x, H); c.stroke(); }
  c.setLineDash([]);
  for (const o of log.passed) {
    const s = SPRITES[o.type];
    drawSprite(c, s, o.x * W - s[0].length, y(o.t) - s.length, 2);
  }
  c.strokeStyle = PURPLE; c.lineWidth = 3; c.beginPath();
  log.path.forEach((p, i) => { if (i === 0) c.moveTo(p.x * W, y(p.t)); else c.lineTo(p.x * W, y(p.t)); });
  c.stroke();
  c.fillStyle = 'rgba(92, 173, 112, .8)';
  for (const g of log.gaze) if (g.t >= start && g.t <= end) c.fillRect(Math.max(0, Math.min(W - 4, g.x * W - 2)), y(g.t) - 2, 4, 4);
  if (crashed) {
    const s = SPRITES[crashed.type];
    drawSprite(c, s, crashed.x * W - s[0].length, top - s.length, 2);
    c.fillStyle = RED; c.font = `700 16px ${FONT}`; c.textAlign = 'center';
    c.fillText('WIPEOUT', Math.max(40, Math.min(W - 40, crashed.x * W)), top - 18);
  }
  c.fillStyle = '#9CA3AF'; c.font = `12px ${FONT}`; c.textAlign = 'left';
  c.fillText(`${((end - start) / 1000).toFixed(1)} s`, 6, 14);
  c.fillText('start', 6, H - 6);
}
