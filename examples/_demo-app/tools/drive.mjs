// Drives a running demo server in headless Chromium with real mouse and keyboard input.
//
//   pnpm drive demos          one calibration, then every demo in turn (the quick check CI runs)
//   pnpm drive camera-off     every way out of setup turns the camera off, and it stays off
//   pnpm drive host-home      with bullseye-home set, the host's page is the only list of demos
//   pnpm drive shy            play the Shy Thing start to finish on the slow simulator
//   pnpm drive shy-eep        look straight at it: it must squeak and hide
//   pnpm drive shy-moments    close-ups of each behaviour, laid out on one sheet
//   pnpm drive directors-cut  watch the whole film, check the cut list and the end screen
//   pnpm drive directors-chair  the same film with the controls showing, looking up for the wide shot, and the screening
//   pnpm drive two-ways-in    the opening, the display, both endings, the sound and a whole night (TWI_PART=opening,hud runs some parts)
//   pnpm drive skate          the speed check, gaze and keyboard play, a wipeout and its replay
//   pnpm drive camera-still   the real model and camera path on a still photo (needs FACE_STILL)
//
// Any other name runs scenarios/<name>.mjs, which exports
//   default async ({ page, browser, base, out, shot, sleep, dist, fail }) => { ... }
//
// BASE_URL is the demos' page to drive (default http://localhost:5173, where `pnpm dev` listens).
// It can be a page on another host that serves the built demos, such as http://localhost:3000/gallery.
// BULLSEYE_CHROME is the browser to use, as in the repository's other browser checks; without it
// Playwright's own Chromium runs (`pnpm exec playwright-core install chromium`).
// DRIVE_BROWSER_ARGS adds browser flags, for example --disable-gpu to see what a machine without a
// graphics card does.
// FACE_STILL (or BULLSEYE_ASTRONAUT) is a face photo for the camera path, for example scikit-image's
// public astronaut.png. A still photo exercises the code path and nothing more: it says nothing
// about speed on a real camera or about accuracy.
// Screenshots go to _demo-app/artifacts/drive/ (gitignored).
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const scenario = process.argv[2] ?? 'shy';
const base = process.env.BASE_URL ?? 'http://localhost:5173';
const out = fileURLToPath(new URL('../artifacts/drive', import.meta.url));
mkdirSync(out, { recursive: true });

// The film is drawn with WebGL; a machine with no graphics card needs to be told that software drawing is fine.
const browser = await chromium.launch({ executablePath: process.env.BULLSEYE_CHROME || undefined, headless: true,
  args: ['--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', ...(process.env.DRIVE_BROWSER_ARGS?.split(' ').filter(Boolean) ?? [])] });
// SCALE=2 renders at twice the pixel density, for sharper close-ups.
const page = await browser.newPage({ viewport: { width: 1440, height: 800 }, deviceScaleFactor: Number(process.env.SCALE ?? 1) });
const problems = [];
page.on('console', message => {
  // MediaPipe prints this one harmless notice through console.error.
  if (message.type() === 'error' && !message.text().includes('Created TensorFlow Lite XNNPACK delegate')) problems.push(`console.error: ${message.text()}`);
});
page.on('pageerror', error => problems.push(`page error: ${error.message}`));
page.on('requestfailed', request => {
  // A seek in a video abandons the download it had in flight. That is the player working, not a failed request.
  if (request.resourceType() === 'media' && request.failure()?.errorText === 'net::ERR_ABORTED') return;
  problems.push(`request failed: ${request.url()} ${request.failure()?.errorText}`);
});
const outside = new Set();
page.on('request', request => {
  const url = request.url();
  if (!url.startsWith(`${new URL(base).origin}/`) && !url.startsWith('blob:') && !url.startsWith('data:')) outside.add(url);
});
const still = process.env.FACE_STILL ?? process.env.BULLSEYE_ASTRONAUT;
if (still) {
  await page.route('**/__face-still.png', route => route.fulfill({ path: still, contentType: 'image/png' }));
}
const shot = name => page.screenshot({ path: `${out}/${scenario}-${name}.png` });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
let failed = false;
const fail = message => {
  failed = true;
  console.error(`FAIL: ${message}`);
};

/** A scripted viewer, playing the way a person would: berry, look away, repeat, then slow blinks. */
async function playShyThing(limitSeconds) {
  await page.waitForFunction(() => window.__shy, null, { timeout: 15000 });
  const began = Date.now();
  let lastState = '';
  let blinking = false;
  const shots = new Set();
  for (;;) {
    const s = await page.evaluate(() => {
      const { brain, scene } = window.__shy;
      const snap = brain.snapshot(performance.now());
      return { state: brain.state, trust: brain.trust, pos: snap.pos, berries: brain.berries.map(b => ({ x: b.x, y: b.y })),
        exchanges: brain.exchanges, catches: brain.catches, eaten: brain.eaten, world: scene().world, line: brain.debugLine() };
    });
    const seconds = (Date.now() - began) / 1000;
    if (s.state !== lastState) {
      lastState = s.state;
      console.log(`${seconds.toFixed(1).padStart(6)} s  ${s.state.padEnd(10)} trust ${s.trust}  caught ${s.catches}  eaten ${s.eaten}`);
      if (!shots.has(s.state) && ['peeking', 'approach', 'eating', 'caught', 'trusting', 'slowblink', 'celebrate'].includes(s.state)) {
        shots.add(s.state);
        if (s.state === 'peeking') await sleep(450);
        await shot(s.state);
      }
    }
    if (s.exchanges > 0) {
      await sleep(900);
      await shot('hello');
      return { seconds, ...s };
    }
    if (seconds > limitSeconds) return { seconds, timedOut: true, ...s };
    const w = s.world;
    let look;
    if (s.trust >= 8 && s.berries.length === 0) {
      look = s.pos;
      if (s.state === 'await' && !blinking) {
        blinking = true;
        await page.keyboard.down('Space');
        setTimeout(async () => {
          await page.keyboard.up('Space');
          setTimeout(() => (blinking = false), 800);
        }, 400);
      }
    } else if (s.berries.length === 0) {
      const y = (w.table.y0 + w.table.y1) / 2;
      look = [0.25, 0.5, 0.75].map(k => ({ x: w.table.x0 + (w.table.x1 - w.table.x0) * k, y })).sort((a, b) => dist(b, s.pos) - dist(a, s.pos))[0];
    } else {
      const avoid = [s.pos, ...s.berries];
      look = [{ x: 80, y: 60 }, { x: w.width - 80, y: 60 }, { x: w.width / 2, y: 40 }]
        .sort((a, b) => Math.min(...avoid.map(p => dist(b, p))) - Math.min(...avoid.map(p => dist(a, p))))[0];
    }
    await page.mouse.move(look.x + (Math.random() - 0.5) * 6, look.y + (Math.random() - 0.5) * 6);
    await sleep(25);
  }
}

try {
  if (scenario === 'shy') {
    await page.goto(`${base}/?sim=1&debug=1#/shy-thing`);
    await page.evaluate(() => localStorage.removeItem('shy-thing.trust'));
    await page.reload();
    const fps = await page.evaluate(() => new Promise(resolve => {
      let n = 0;
      const t0 = performance.now();
      const tick = () => (performance.now() - t0 > 1000 ? resolve(n) : (n++, requestAnimationFrame(tick)));
      requestAnimationFrame(tick);
    }));
    console.log(`page is rendering at about ${fps} frames a second`);
    const result = await playShyThing(200);
    console.log(result.line);
    if (result.timedOut) fail(`no slow-blink hello after ${result.seconds.toFixed(0)} s`);
    else if (result.seconds > 180) fail(`the arc took ${result.seconds.toFixed(0)} s, over the 3 minute limit`);
    else console.log(`ARC COMPLETE in ${result.seconds.toFixed(1)} s on the default (slow) simulator`);
    const stored = await page.evaluate(() => localStorage.getItem('shy-thing.trust'));
    console.log(`stored trust: ${stored}; all localStorage keys: ${await page.evaluate(() => JSON.stringify(Object.keys(localStorage)))}`);
  } else if (scenario === 'shy-eep') {
    // Look away until it peeks, then look straight at it: it must squeak and hide.
    await page.goto(`${base}/?sim=1&debug=1#/shy-thing`);
    await page.evaluate(() => localStorage.removeItem('shy-thing.trust'));
    await page.reload();
    await page.waitForFunction(() => window.__shy, null, { timeout: 15000 });
    const read = () => page.evaluate(() => ({ state: window.__shy.brain.state, catches: window.__shy.brain.catches,
      pos: window.__shy.brain.snapshot(performance.now()).pos }));
    let s = await read();
    for (let i = 0; i < 400 && s.state !== 'peeking'; i++, s = await read()) {
      await page.mouse.move(720 + Math.random() * 4, 40);
      await sleep(25);
    }
    await sleep(700);
    const lookedAt = Date.now();
    for (let i = 0; i < 200 && s.catches === 0; i++, s = await read()) {
      await page.mouse.move(s.pos.x + Math.random() * 4, s.pos.y);
      await sleep(25);
    }
    console.log(`caught ${Date.now() - lookedAt} ms after the eyes arrived`);
    await sleep(230);
    await shot('squash');
    for (let i = 0; i < 80 && s.state !== 'hidden'; i++, s = await read()) await sleep(25);
    console.log(`state after the eep: ${s.state}, catches ${s.catches}`);
    if (s.catches !== 1 || s.state !== 'hidden') fail('it did not squeak and hide');
  } else if (scenario === 'shy-moments') {
    // Close-ups of the moments that carry the character, on one sheet, for a person to judge.
    const frames = [];
    const read = () => page.evaluate(() => {
      const { brain, scene } = window.__shy;
      const now = performance.now();
      const snap = brain.snapshot(now);
      return { state: brain.state, trust: brain.trust, pos: snap.pos, layer: snap.layer, stiff: snap.stiff, hint: snap.hint, catches: brain.catches,
        eaten: brain.eaten, exchanges: brain.exchanges, glancing: brain.glanceUntil > now, berries: brain.berries.map(b => ({ x: b.x, y: b.y })), world: scene().world };
    });
    const closeUp = async label => {
      const s = await read();
      const clip = { x: Math.max(0, Math.min(1440 - 360, s.pos.x - 180)), y: Math.max(0, Math.min(800 - 300, s.pos.y - 200)), width: 360, height: 300 };
      frames.push({ label: `${label} · ${s.state}`, data: (await page.screenshot({ clip })).toString('base64') });
    };
    const look = async p => { await page.mouse.move(p.x + Math.random() * 3, p.y + Math.random() * 3); await sleep(25); };
    const away = s => [{ x: 80, y: 60 }, { x: 1360, y: 60 }, { x: 720, y: 40 }]
      .sort((a, b) => Math.min(...[s.pos, ...s.berries].map(p => dist(b, p))) - Math.min(...[s.pos, ...s.berries].map(p => dist(a, p))))[0];
    const patch = s => { const w = s.world; const y = (w.table.y0 + w.table.y1) / 2;
      return [0.25, 0.5, 0.75].map(k => ({ x: w.table.x0 + (w.table.x1 - w.table.x0) * k, y })).sort((a, b) => dist(b, s.pos) - dist(a, s.pos))[0]; };
    /** Move the eyes as chosen each tick until the test holds; gives up after the limit. */
    const until = async (test, choose, limitMs = 40000) => {
      const t0 = Date.now();
      let s = await read();
      while (!test(s)) {
        if (Date.now() - t0 > limitMs) throw new Error(`gave up waiting in state ${s.state}`);
        await look(choose(s));
        s = await read();
      }
      return s;
    };
    const open = async (query, trust) => {
      await page.goto('about:blank');
      await page.goto(`${base}/?sim=1&debug=1${query}#/shy-thing`);
      await page.evaluate(t => (t === null ? localStorage.removeItem('shy-thing.trust') : localStorage.setItem('shy-thing.trust', JSON.stringify({ trust: t }))), trust);
      await page.reload();
      await page.waitForFunction(() => window.__shy, null, { timeout: 15000 });
    };

    // 1. A stranger: one eye, then the rest; a berry; the trip; the meal.
    await open('', null);
    await until(s => s.state === 'peeking', away);
    await sleep(330);
    await closeUp('one eye first');
    for (let i = 0; i < 70; i++) await look(away(await read()));
    await closeUp('then leans out');
    await until(s => s.berries.length > 0, patch);
    await until(s => s.state === 'approach', away);
    await until(s => s.state === 'approach' && !s.glancing && s.layer === 'front', away);
    await sleep(120);
    await closeUp('eyes on the berry');
    const glanced = await until(s => s.glancing || s.state !== 'approach', away);
    if (glanced.state === 'approach') { await sleep(150); await closeUp('checks on you'); }
    // The eyes jump to a spot near it: it stops dead until a reading says where they landed.
    let s = await read();
    if (s.state === 'approach') {
      await page.mouse.move(s.pos.x, Math.max(20, s.pos.y - 330));
      await sleep(260);
      await closeUp('eyes jumped: frozen');
    }
    await until(s => s.state === 'eating', away);
    await sleep(250);
    await closeUp('first bite');
    await sleep(520);
    await closeUp('last bite');
    await until(s => s.state === 'out', away);
    await sleep(500);
    await closeUp('fed');
    // Now look straight at it.
    const before = (await read()).catches;
    await until(s => s.catches > before, s => s.pos, 8000);
    await sleep(60);
    await closeUp('seen: stiff');
    await sleep(210);
    await closeUp('eep');
    await sleep(300);
    await closeUp('gone');

    // 2. Braver (trust 4): a look makes it flinch instead of run.
    await open('&trust=4', null);
    await until(s => s.berries.length > 0, patch);
    await until(s => s.state === 'out', away, 60000);
    const c0 = (await read()).catches;
    await until(s => s.catches > c0, s => s.pos, 8000);
    await sleep(700);
    await closeUp('braver: scoots back, eyes shut');
    await sleep(500);
    await closeUp('trembling');
    for (let i = 0; i < 44; i++) await look(away(await read()));
    await closeUp('you looked away: phew');

    // 3. Friends (trust 9): the slow blink, the reply, the wiggle.
    await open('&trust=9', null);
    await until(s => s.state === 'trusting' && s.layer === 'front', () => ({ x: 720, y: 40 }));
    await sleep(600);
    await closeUp('a friend, out in the open');
    await until(s => s.state === 'slowblink', s => s.pos, 15000);
    await sleep(520);
    await closeUp('slow blink');
    await until(s => s.state === 'await', s => s.pos, 5000);
    await sleep(350);
    await closeUp('waiting for yours');
    await page.keyboard.down('Space');
    await sleep(420);
    await page.keyboard.up('Space');
    await until(s => s.exchanges > 0, s => s.pos, 5000);
    await sleep(650);
    await closeUp('hello');

    // 4. Coming back another day.
    await open('', 5);
    await sleep(1500);
    const hintOnReturn = await page.locator('.shy-hint').textContent();
    console.log(`hint on return: "${hintOnReturn}"`);
    if (!hintOnReturn.includes('remembers')) fail('no "It remembers you" on a return visit');
    await page.screenshot({ path: `${out}/shy-moments-return.png` });

    const sheet = await browser.newPage({ viewport: { width: 1500, height: 900 } });
    await sheet.setContent(`<body style="margin:0;padding:12px;background:#222;display:grid;grid-template-columns:repeat(4,360px);gap:10px;font:14px system-ui;color:#eee">${
      frames.map(f => `<figure style="margin:0"><img src="data:image/png;base64,${f.data}" width="360" height="300"><figcaption style="padding:4px 2px">${f.label}</figcaption></figure>`).join('')}</body>`);
    await sheet.screenshot({ path: `${out}/shy-moments.png`, fullPage: true });
    await sheet.close();
    console.log(`${frames.length} close-ups written to ${out}/shy-moments.png`);
  } else if (existsSync(new URL(`./scenarios/${scenario}.mjs`, import.meta.url))) {
    const module = await import(`./scenarios/${scenario}.mjs`);
    await module.default({ page, browser, base, out, shot, sleep, dist, fail });
  } else {
    throw new Error(`Unknown scenario: ${scenario}`);
  }
} catch (error) {
  fail(error.message);
  await shot('error').catch(() => undefined);
} finally {
  if (outside.size) fail(`requests left the site: ${[...outside].join(', ')}`);
  if (problems.length) fail(`${problems.length} console or network problems:\n  ${problems.slice(0, 12).join('\n  ')}`);
  else console.log('No console errors, no failed requests, nothing fetched from outside the site.');
  await browser.close();
  process.exitCode = failed ? 1 : 0;
}
