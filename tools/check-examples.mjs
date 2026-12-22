// Opens every runnable example in Chromium with the real model and a fake
// camera showing the public astronaut still, then runs the example's own
// smoke.mjs. It proves the page runs end to end, not that gaze is accurate.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { sha256 } from '../dist/inference/assets.js';
import { examplesDir, listExamples, startExamples } from './examples.mjs';

const only = process.argv.slice(2);
const names = (await listExamples()).filter(name => !only.length || only.includes(name));
if (!names.length) {
  console.log(only.length ? `No example named ${only.join(', ')}.` : '0 examples found. Nothing to run.');
  process.exit(only.length ? 1 : 0);
}
if (!process.env.BULLSEYE_ASTRONAUT) throw new Error('Set BULLSEYE_ASTRONAUT to scikit-image data/astronaut.png (see docs/release.md)');
const photo = await readFile(process.env.BULLSEYE_ASTRONAUT);
assert.equal(await sha256(photo), '88431cd9653ccd539741b555fb0a46b61558b301d4110412b5bc28b5e3ea6cb5', 'Unexpected astronaut file');
const launch = { executablePath: process.env.BULLSEYE_CHROME || undefined };
const cdn = ['https://cdn.jsdelivr.net/'];

// Chromium's fake camera loops a .y4m file. Decode the PNG in the browser and
// lay it out like the other controlled suites: 480x480 at x=64 on a 640x480 frame.
async function cameraFile(directory) {
  const browser = await chromium.launch(launch);
  try {
    const page = await browser.newPage();
    const rgba = await page.evaluate(async base64 => {
      const still = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const ctx = new OffscreenCanvas(640, 480).getContext('2d');
      ctx.fillStyle = 'black'; ctx.fillRect(0, 0, 640, 480);
      ctx.drawImage(still, 64, 0, 480, 480);
      return Array.from(ctx.getImageData(0, 0, 640, 480).data);
    }, photo.toString('base64'));
    const [w, h] = [640, 480];
    const y = Buffer.alloc(w * h), u = Buffer.alloc(w * h / 4), v = Buffer.alloc(w * h / 4);
    for (let i = 0; i < w * h; i++) {
      const [r, g, b] = rgba.slice(i * 4, i * 4 + 3);
      y[i] = Math.round(16 + (65.738 * r + 129.057 * g + 25.064 * b) / 256);
    }
    for (let row = 0; row < h / 2; row++) for (let col = 0; col < w / 2; col++) {
      let r = 0, g = 0, b = 0;
      for (const [dy, dx] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
        const i = ((row * 2 + dy) * w + col * 2 + dx) * 4;
        r += rgba[i] / 4; g += rgba[i + 1] / 4; b += rgba[i + 2] / 4;
      }
      u[row * w / 2 + col] = Math.round(128 + (-37.945 * r - 74.494 * g + 112.439 * b) / 256);
      v[row * w / 2 + col] = Math.round(128 + (112.439 * r - 94.154 * g - 18.285 * b) / 256);
    }
    const file = join(directory, 'astronaut.y4m');
    await writeFile(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F20:1 Ip A1:1 C420jpeg\nFRAME\n`), y, u, v]));
    return file;
  } finally { await browser.close(); }
}

function parseCsv(text) {
  const records = [];
  let record = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { record.push(cell); cell = ''; }
    else if (c === '\n') { record.push(cell); records.push(record); record = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  const [columns = [], ...lines] = records;
  return { columns, rows: lines.map(line => Object.fromEntries(columns.map((name, i) => [name, line[i] ?? '']))) };
}

const scratch = await mkdtemp(join(tmpdir(), 'bullseye-examples-'));
const server = await startExamples();
const shots = process.env.BULLSEYE_SHOTS;
let browser, failed = 0;
try {
  const camera = await cameraFile(scratch);
  browser = await chromium.launch({ ...launch, args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${camera}`,
    '--use-fake-ui-for-media-stream', ...(process.env.BULLSEYE_ANGLE_GL ? ['--use-gl=angle', '--use-angle=gl'] : [])] });
  for (const name of names) {
    const started = Date.now();
    const smoke = await import(pathToFileURL(join(examplesDir, name, 'smoke.mjs')).href).catch(error => ({ error }));
    if (typeof smoke?.default !== 'function') {
      console.log(`FAIL ${name}: examples/${name}/smoke.mjs must export a default async function${smoke.error ? ` (${smoke.error.message})` : ''}`);
      failed++; continue;
    }
    const context = await browser.newContext({ permissions: ['camera'], viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    const page = await context.newPage();
    const problems = [];
    page.on('pageerror', error => problems.push(`page error: ${error.message}`));
    // MediaPipe reports its CPU delegate through console.error with an INFO: prefix.
    page.on('console', entry => { if (entry.type() === 'error' && !entry.text().startsWith('INFO:')) problems.push(`console error: ${entry.text()}`); });
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(server.url) || url.startsWith('blob:') || url.startsWith('data:') || cdn.some(host => url.startsWith(host))) return route.continue();
      problems.push(`blocked request: ${url}`); return route.abort();
    });
    let shot = 0;
    const t = {
      page,
      url: `${server.url}/examples/${name}/`,
      /** Open the example; `query` like '?show=try-again'. */
      open: (query = '') => page.goto(`${server.url}/examples/${name}/${query}`),
      /** Wait for <body data-stage="...">: intro, setup, results. */
      stage: (stage, timeout = 240000) => page.waitForSelector(`body[data-stage="${stage}"]`, { timeout }),
      /** Click a visible button by its label. */
      click: label => page.getByRole('button', { name: label, exact: true }).click(),
      /** Save a numbered screenshot when BULLSEYE_SHOTS names a folder. */
      async screenshot(label) {
        if (!shots) return;
        await mkdir(join(shots, name), { recursive: true });
        await page.screenshot({ path: join(shots, name, `${String(++shot).padStart(2, '0')}-${label}.png`) });
      },
      /** Press Download CSV; returns { columns, rows } with each row an object of strings. */
      async csv() {
        const [download] = await Promise.all([page.waitForEvent('download'), t.click('Download CSV')]);
        return parseCsv(await readFile(await download.path(), 'utf8'));
      },
      assert,
    };
    try {
      await Promise.race([smoke.default(t), new Promise((_, reject) =>
        setTimeout(() => reject(new Error('timed out')), smoke.timeoutMs ?? 300000).unref())]);
      assert.deepEqual(problems, []);
      console.log(`ok   ${name} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
    } catch (error) {
      failed++;
      console.log(`FAIL ${name}: ${error.message}${problems.length ? `\n  ${problems.join('\n  ')}` : ''}`);
      if (shots) await t.screenshot('failure').catch(() => {});
    } finally { await context.close(); }
  }
} finally {
  await browser?.close(); await server.close(); await rm(scratch, { recursive: true, force: true });
}
console.log(`${names.length - failed} of ${names.length} examples passed on a fake camera. Not an accuracy check.`);
if (failed) process.exitCode = 1;
