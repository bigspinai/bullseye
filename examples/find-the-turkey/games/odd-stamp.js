// Odd Stamp: four stamps, one different at its centre. Click the odd one.
// A clean click labels the 420 ms before it with the odd stamp's position,
// the window the site demo's calibration used for this game.
import { drawStampIcon, STAMP_TIERS, WARMUP_KIND } from './stamp-art.js';
import { clamp, clearOfCheck, createStage, PAL, pick, rr, shuffle, sounds, spawnBadge, spawnRipple } from './stage.js';

const STAMP = 82, HIT = 50, LIMIT_MS = 9500, SETTLE_MS = 260, LABEL_MS = 420, CLEAN_MS = 550;

/** `count` rounds; the site demo's quick preset uses 4, one per corner. */
export function oddStamp({ count = 4 } = {}) {
  return {
    id: 'odd-stamp', version: '1', requirements: { feedback: 'none', headPose: false },
    async run(context) {
      const stage = createStage(context);
      try {
        await play(context, stage, count);
        return 'completed';
      } catch (error) {
        if (context.signal.aborted) return 'cancelled';
        throw error;
      } finally { stage.destroy(); }
    },
  };
}

async function play(context, stage, count) {
  const { A, fx, mouse, sleep } = stage;
  const step = context.step ?? { index: 0, total: 1 };
  await stage.card({
    eyebrow: `Calibration ${step.index + 1} of ${step.total} · Odd Stamp`,
    title: 'Spot & click the odd stamp',
    body: 'Four stamps appear each round. Look closely at all four and click the ONE stamp that is different from the other three.',
    pill: 'Mouse · Click the 1 odd stamp',
    cta: `Start Game ${step.index + 1}`,
  });
  stage.tag(`Game ${step.index + 1} of ${step.total} · Odd Stamp: Click the 1 stamp that's different`);
  const clicks = clickQueue(stage, context.signal);
  try {
    const gapX = clamp(A.w * 0.25, 220, 420), gapY = clamp(A.h * 0.32, 180, 300);
    await warmup(stage, clicks, Math.min(gapX, 320), Math.min(gapY, 220));

    // Corners first, then edges and centre, as the engine's anchors.
    const padX = STAMP * 0.58 + gapX / 2, padY = STAMP * 0.58 + gapY / 2;
    const minX = Math.min(A.cx, A.x0 + padX), maxX = Math.max(A.cx, A.x1 - padX);
    const minY = Math.min(A.cy, A.y0 + padY), maxY = Math.max(A.cy, A.y1 - padY);
    const anchors = [
      { x: minX, y: minY, odd: [0] }, { x: maxX, y: minY, odd: [1] }, { x: minX, y: maxY, odd: [2] }, { x: maxX, y: maxY, odd: [3] },
      { x: A.cx, y: minY, odd: [0, 1] }, { x: A.cx, y: maxY, odd: [2, 3] }, { x: minX, y: A.cy, odd: [0, 2] }, { x: maxX, y: A.cy, odd: [1, 3] },
      { x: A.cx, y: A.cy, odd: [0, 1, 2, 3] },
    ].slice(0, count);
    while (anchors.length < count) anchors.push({ x: rr(minX, maxX), y: rr(minY, maxY), odd: [0, 1, 2, 3] });
    const [t1, t2, t3] = STAMP_TIERS.map(tier => shuffle(tier));
    const deck = [...t1.slice(0, 3), ...t2.slice(0, 4), ...t3.slice(0, 4), ...shuffle([...t1.slice(3), ...t2.slice(4), ...t3.slice(4)])];
    const gilded = count >= 4 ? Math.floor(rr(Math.floor(count * 0.4), count)) : -1;
    const caught = [];
    let streak = 0, firstTries = 0, best = 0, earliest = 0;

    for (const [id, spot] of shuffle(anchors).entries()) {
      const gx = gapX * rr(0.92, 1.04), gy = gapY * rr(0.92, 1.04);
      const cards = around(spot.x, spot.y, gx, gy).map(([x, y]) => [
        clamp(x, A.x0 + STAMP * 0.55, A.x1 - STAMP * 0.55), clamp(y, A.y0 + STAMP * 0.55, A.y1 - STAMP * 0.55)]);
      const pool = spot.odd.filter(i => clearOfCheck(...Object.values(stage.point(...cards[i]))));
      if (!pool.length) continue; // BullsEye rejects a calibration target near a check dot
      const oddIdx = pick(pool);
      const [ox, oy] = cards[oddIdx];
      const kind = deck[id % deck.length], isGilded = id === gilded;
      const tilts = cards.map(() => rr(-0.042, 0.042));
      const wrongAt = [null, null, null, null];
      let stampedAt = null, sealCol = PAL.sage, resolved = false;
      const t0 = stage.now();
      stage.canvas.dataset.odd = JSON.stringify([ox, oy]);
      stage.scene = t => {
        const ms = t - t0, hov = resolved ? oddIdx : hit(cards, mouse.x, mouse.y);
        cards.forEach(([sx, sy], k) => {
          dealIn(stage.ctx, sx, sy, (ms - k * 24) / 135, () => drawStamp(stage.ctx, sx, sy, STAMP, kind, k === oddIdx, hov === k && wrongAt[k] == null, {
            progress: clamp(ms / LIMIT_MS, 0, 1), dimmed: wrongAt[k] != null, tilt: tilts[k], sealCol,
            stampedAge: stampedAt != null && k === oddIdx ? t - stampedAt : null,
            wrongAge: wrongAt[k] != null ? t - wrongAt[k] : null, streakGold: streak >= 3, gilded: isGilded,
            fadeOut: stampedAt != null && k !== oddIdx ? clamp((t - stampedAt) / 170, 0, 1) : 0,
          }));
        });
      };

      let found = null, wrong = 0, lastWrong = -Infinity;
      for (;;) {
        const click = await clicks.next(Math.max(50, LIMIT_MS - (stage.now() - t0)));
        if (!click) break;
        const idx = hit(cards, click.x, click.y);
        if (idx === oddIdx) { found = click; break; }
        if (idx !== -1 && wrongAt[idx] == null) {
          wrongAt[idx] = click.t; wrong++; lastWrong = click.t; streak = 0; sounds.bonk();
        }
      }
      resolved = true;
      delete stage.canvas.dataset.odd;
      const firstTry = found && wrong === 0;
      const clean = found && (firstTry || found.t - lastWrong >= CLEAN_MS);
      const from = Math.max(t0 + SETTLE_MS, earliest);
      const until = found ? found.t : stage.now();
      const window = { purpose: 'calibration', targetId: `stamp-${id + 1}`, geometryId: context.viewport.geometryId,
        target: { kind: 'stationary', point: stage.point(ox, oy) } };
      // A click before the stamps settle leaves no window worth fitting.
      const fromMs = Math.max(from, until - LABEL_MS);
      if (clean && until - fromMs >= 150) {
        context.submit({ ...window, fromMs, untilMs: until, evidence: { kind: 'click', responseAtMs: until } });
      } else if (until > from) {
        context.submit({ ...window, fromMs: from, untilMs: until, evidence: { kind: 'rejected', reason: found ? 'ambiguous' : 'timeout' } });
      }
      earliest = until;
      if (firstTry) { streak++; firstTries++; best = Math.max(best, streak); }
      sealCol = isGilded || (firstTry && streak >= 3) ? PAL.ochre : found ? PAL.sage : PAL.terra;
      stampedAt = performance.now();
      if (found) {
        caught.push({ kind, sealCol });
        spawnSlam(fx, ox, oy, firstTry ? streak : 1, firstTry);
        sounds.stamp(isGilded ? Math.max(streak, 4) : firstTry ? streak : 1);
        await sleep(340);
      } else {
        spawnRipple(fx, ox, oy, PAL.terra, 7); sounds.bonk();
        await sleep(360);
      }
    }
    delete stage.canvas.dataset.odd;
    await album(stage, caught, `${firstTries}/${count} first try  ·  best streak ×${best}`);
  } finally { clicks.close(); stage.scene = null; }
}

// Warm-up: three sleeping cats dimmed, the awake one pulses with a click cue. Not used as calibration.
async function warmup(stage, clicks, gx, gy) {
  const cards = around(stage.A.cx, stage.A.cy, gx, gy), oddIdx = 1, [ox, oy] = cards[oddIdx];
  const tilts = [-0.035, 0.028, 0.032, -0.025];
  const t0 = performance.now();
  let stampedAt = null;
  stage.canvas.dataset.odd = JSON.stringify([ox, oy]);
  stage.scene = t => {
    const ms = t - t0, hov = stampedAt != null ? oddIdx : hit(cards, stage.mouse.x, stage.mouse.y);
    cards.forEach(([sx, sy], k) => dealIn(stage.ctx, sx, sy, (ms - k * 28) / 150, () => drawStamp(stage.ctx, sx, sy, STAMP, WARMUP_KIND, k === oddIdx, hov === k, {
      dimmed: k !== oddIdx, showClick: k === oddIdx && stampedAt == null, ms, tilt: tilts[k], sealCol: PAL.sage,
      stampedAge: stampedAt != null && k === oddIdx ? t - stampedAt : null,
      fadeOut: stampedAt != null && k !== oddIdx ? clamp((t - stampedAt) / 180, 0, 1) : 0,
    })));
  };
  for (;;) {
    const click = await clicks.next(Infinity);
    if (hit(cards, click.x, click.y) === oddIdx) break;
    sounds.bonk();
  }
  delete stage.canvas.dataset.odd;
  stampedAt = performance.now();
  spawnSlam(stage.fx, ox, oy, 1, true);
  sounds.stamp(1);
  await stage.sleep(380);
  stage.scene = null;
  await stage.sleep(220);
}

// The engine's end-of-act album: the caught stamps fanned out, without points or medals.
async function album(stage, caught, line) {
  if (!caught.length) return;
  const { A, ctx } = stage, t0 = performance.now(), dur = 1250;
  const shown = caught.slice(0, 12);
  const size = clamp(Math.min(58, (A.w * 0.78) / Math.max(shown.length, 4) - 10), 40, 58), stepX = size + 10;
  const startX = A.cx - ((shown.length - 1) * stepX) / 2;
  sounds.fanfare();
  stage.scene = t => {
    const ms = t - t0, out = clamp((ms - (dur - 240)) / 240, 0, 1);
    shown.forEach((item, k) => {
      const inU = clamp((ms - k * 32) / 160, 0, 1);
      if (inU <= 0) return;
      const sc = (0.55 + 0.45 * Math.sin(inU * Math.PI / 2)) * (1 - out * 0.15), sx = startX + k * stepX, sy = A.cy - 18;
      ctx.save(); ctx.globalAlpha = 1 - out; ctx.translate(sx, sy); ctx.scale(sc, sc); ctx.translate(-sx, -sy);
      drawStamp(ctx, sx, sy, size, item.kind, true, false, { tilt: (k % 2 ? 1 : -1) * 0.045, stampedAge: 260, sealCol: item.sealCol });
      ctx.restore();
    });
    const txt = clamp((ms - 180) / 220, 0, 1) * (1 - out);
    if (txt > 0.02) {
      ctx.save(); ctx.globalAlpha = txt; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = PAL.inkSoft; ctx.font = '500 13.5px system-ui, -apple-system, sans-serif';
      ctx.fillText(line, A.cx, A.cy + size * 0.5 + 30);
      ctx.restore();
    }
  };
  await stage.sleep(dur);
}

const around = (cx, cy, gx, gy) => [[cx - gx / 2, cy - gy / 2], [cx + gx / 2, cy - gy / 2], [cx - gx / 2, cy + gy / 2], [cx + gx / 2, cy + gy / 2]];
function hit(cards, x, y) {
  return cards.findIndex(([cx, cy]) => Math.abs(x - cx) <= HIT && Math.abs(y - cy) <= HIT);
}
function dealIn(g, x, y, u, draw) {
  const s = 0.72 + 0.28 * Math.sin(clamp(u, 0, 1) * Math.PI / 2);
  g.save(); g.translate(x, y); g.scale(s, s); g.translate(-x, -y); draw(); g.restore();
}

/** Pointer presses on the stage, delivered in order; `next(ms)` resolves null on timeout. */
function clickQueue(stage, signal) {
  const queue = [];
  let waiting = null;
  const onDown = event => {
    if (event.button !== 0 || event.target.closest('button')) return;
    const box = stage.root.getBoundingClientRect();
    const click = { x: event.clientX - box.left, y: event.clientY - box.top, t: stage.now() };
    if (waiting) { const w = waiting; waiting = null; w(click); } else queue.push(click);
  };
  stage.root.addEventListener('pointerdown', onDown);
  return {
    next(ms) {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const timer = Number.isFinite(ms) ? setTimeout(() => { waiting = null; resolve(null); }, ms) : 0;
        const onAbort = () => { clearTimeout(timer); waiting = null; reject(signal.reason); };
        signal.addEventListener('abort', onAbort, { once: true });
        waiting = click => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); resolve(click); };
      });
    },
    close() { stage.root.removeEventListener('pointerdown', onDown); },
  };
}

function spawnSlam(fx, x, y, streak, firstTry) {
  const t0 = performance.now(), gold = firstTry && streak >= 3;
  const col = gold ? PAL.ochre : firstTry ? PAL.sage : PAL.terra;
  fx.push({ kind: 'ring', x, y, color: col, t0, dur: 360, r0: 26, r1: gold ? 76 : 62 });
  if (gold) fx.push({ kind: 'ring', x, y, color: PAL.sage, t0: t0 + 45, dur: 380, r0: 18, r1: 88 });
  const drops = gold ? 16 : 11;
  for (let i = 0; i < drops; i++) {
    const a = (6.2832 * i) / drops + rr(-0.22, 0.22), speed = rr(65, gold ? 185 : 145);
    const color = gold && i % 2 === 0 ? PAL.ochre : i % 3 === 0 ? PAL.card : col;
    fx.push({ kind: 'confetti', x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, color, t0, dur: rr(280, 460), r: rr(2.4, gold ? 4.8 : 3.9) });
  }
  spawnBadge(fx, x, y - 36, firstTry ? (streak >= 2 ? `×${streak}` : '★') : '✓', col, gold);
}

function drawClickCue(g, x, y, ms) {
  const pulse = (ms % 1100) / 1100;
  g.save(); g.translate(x, y);
  g.strokeStyle = `rgba(242, 204, 143, ${(1 - pulse) * 0.85})`; g.lineWidth = 2.2;
  g.beginPath(); g.arc(0, 0, 12 + pulse * 20, 0, 7); g.stroke();
  g.translate(22, 22);
  g.fillStyle = PAL.card; g.strokeStyle = PAL.ink; g.lineWidth = 1.6;
  g.beginPath(); g.roundRect(-8, -11, 16, 22, 8); g.fill(); g.stroke();
  g.fillStyle = pulse < 0.25 ? PAL.terra : PAL.ochre;
  g.beginPath(); g.moveTo(-7.2, -2); g.lineTo(-0.5, -2); g.lineTo(-0.5, -10.2);
  g.arc(0, -3, 7.2, -Math.PI / 2, Math.PI, true); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(0, -11); g.lineTo(0, -1); g.moveTo(-8, -1); g.lineTo(8, -1); g.stroke();
  g.restore();
}

function drawPostmark(g, half, sealCol, slamU) {
  const pop = slamU < 0.22 ? 1.45 - (slamU / 0.22) * 0.55 : (slamU < 0.45 ? 0.90 + ((slamU - 0.22) / 0.23) * 0.12 : 1.0);
  g.save(); g.translate(half * 0.36, half * 0.36); g.rotate(-0.22); g.scale(pop, pop);
  g.strokeStyle = sealCol; g.globalAlpha = 0.65; g.lineWidth = 1.4;
  for (let row = -1; row <= 1; row++) {
    g.beginPath(); g.moveTo(-half * 0.88, row * 5.2);
    g.bezierCurveTo(-half * 0.65, row * 5.2 - 3, -half * 0.45, row * 5.2 + 3, -15, row * 5.2); g.stroke();
  }
  g.globalAlpha = 0.96; g.fillStyle = sealCol; g.strokeStyle = PAL.ink; g.lineWidth = 1.6;
  g.beginPath(); g.arc(0, 0, 14.5, 0, 7); g.fill(); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.58)'; g.lineWidth = 1.2;
  g.beginPath(); g.arc(0, 0, 11.2, 0, 7); g.stroke();
  g.strokeStyle = sealCol === PAL.ochre ? PAL.ink : PAL.card; g.lineWidth = 2.4; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(-5.2, 0.4); g.lineTo(-1.4, 4.4); g.lineTo(5.6, -4.0); g.stroke();
  g.restore();
}

function drawStamp(g, cx, cy, size, kind, isOdd, hovered, opts = {}) {
  const { progress = 0, dimmed = false, showClick = false, ms = 0, tilt = 0, stampedAge = null, sealCol = PAL.sage,
    wrongAge = null, streakGold = false, gilded = false, fadeOut = 0 } = opts;
  const half = size / 2;
  let sx = 1, sy = 1, dx = 0, dy = 0;
  const lift = hovered && !dimmed && stampedAge == null;
  if (stampedAge != null) {
    const u = clamp(stampedAge / 260, 0, 1);
    if (u < 0.22) { const p = u / 0.22; sx = 1 + 0.14 * p; sy = 1 - 0.14 * p; }
    else if (u < 0.58) { const p = (u - 0.22) / 0.36; sx = 1.14 - 0.17 * p; sy = 0.86 + 0.21 * p; }
    else { const p = (u - 0.58) / 0.42; sx = 0.97 + 0.05 * p; sy = 1.07 - 0.05 * p; }
  } else if (lift) { sx = sy = 1.045; dy = -2.5; }
  if (wrongAge != null && wrongAge < 260) { const wu = wrongAge / 260; dx = Math.sin(wu * Math.PI * 4) * (1 - wu) * 7.5; }

  g.save(); g.translate(cx + dx, cy + dy); g.rotate(tilt); g.scale(sx, sy);
  const alpha = (dimmed ? 0.26 : 1) * (fadeOut > 0 ? clamp(1 - fadeOut, 0, 1) : 1);
  if (alpha < 1) g.globalAlpha = alpha;
  g.fillStyle = lift ? 'rgba(0,0,0,0.44)' : 'rgba(0,0,0,0.34)';
  g.beginPath(); g.roundRect(-half + (lift ? 4 : 3), -half + (lift ? 8 : 5), size, size, 6); g.fill();
  g.fillStyle = gilded ? (lift ? '#fce8b8' : '#f7de9e') : (showClick ? '#faf3e3' : (lift ? '#fbf3e4' : PAL.card));
  g.strokeStyle = stampedAge != null ? sealCol : (gilded ? PAL.brass : (showClick ? PAL.ochre : (lift ? (streakGold ? PAL.ochre : PAL.terra) : PAL.cardEdge)));
  g.lineWidth = stampedAge != null || showClick || lift || gilded ? 2.8 : 2.0;
  g.beginPath(); g.roundRect(-half, -half, size, size, 6); g.fill(); g.stroke();
  g.fillStyle = PAL.bg;
  const holes = 6, gap = size / holes;
  for (let i = 1; i < holes; i++) {
    const p = -half + i * gap;
    for (const [hx, hy] of [[p, -half], [p, half], [-half, p], [half, p]]) { g.beginPath(); g.arc(hx, hy, 2.9, 0, 7); g.fill(); }
  }
  g.strokeStyle = gilded || streakGold ? 'rgba(184, 134, 58, 0.72)' : 'rgba(180, 168, 148, 0.42)';
  g.lineWidth = gilded ? 1.5 : 1.1;
  g.beginPath(); g.roundRect(-half + 7.5, -half + 7.5, size - 15, size - 15, 3); g.stroke();
  if (lift) {
    const br = half + 5.5, arm = 9;
    g.strokeStyle = streakGold ? PAL.ochre : PAL.terra; g.lineWidth = 2.0; g.lineCap = 'round';
    for (const [bx, by] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      g.beginPath(); g.moveTo(bx * br, by * (br - arm)); g.lineTo(bx * br, by * br); g.lineTo(bx * (br - arm), by * br); g.stroke();
    }
  }
  drawStampIcon(g, kind, isOdd, 0, 0, size * 0.268);
  if (progress > 0.65 && !showClick && !dimmed && stampedAge == null) {
    g.fillStyle = 'rgba(224, 122, 95, 0.65)';
    g.fillRect(-half + 10, half - 5.5, (size - 20) * clamp((1 - progress) / 0.35, 0, 1), 2.4);
  }
  if (stampedAge != null) drawPostmark(g, half, sealCol, clamp(stampedAge / 260, 0, 1));
  g.restore();
  if (showClick) drawClickCue(g, cx, cy, ms);
}
