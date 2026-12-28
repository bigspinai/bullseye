import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { wrapLoader } from '../dist/inference/scripts.js';
import { readArt, readModel } from './model-files.mjs';

// Shared allowlist for Lab, the standalone export and the installer. Do not
// crawl the working tree or follow a dynamically supplied module path.
export const sdkModules = [
  'index', 'version', 'gaze', 'lifecycle', 'capture/camera', 'capture/video',
  'tracker/open', 'tracker/session', 'tracker/protocol', 'tracker/processor', 'tracker/transport', 'tracker/worker', 'tracker/device', 'tracker/report',
  'inference/assets', 'inference/lock', 'inference/model', 'inference/runtime', 'inference/scripts', 'inference/engine', 'inference/operators', 'inference/wave6',
  'inference/simd', 'inference/network', 'inference/network-worker', 'inference/parallel', 'inference/rows', 'inference/row-worker', 'inference/ort',
  'geometry/index', 'geometry/head', 'geometry/eyes', 'geometry/math', 'geometry/projection', 'geometry/viewport',
  'calibration/types', 'calibration/activities', 'calibration/profile', 'calibration/fitting', 'benchmark/bank', 'benchmark/calibrators',
  'validation/types', 'validation/exam', 'validation/field', 'validation/budgets', 'validation/quality',
  'recording/trial', 'recording/backlog', 'recording/credits',
];
export async function browserFiles(integrations = false) {
  const result = new Map();
  const modules = integrations ? [...sdkModules, 'benchmark/index', 'filters/index', 'filters/temporal', 'integrations/jspsych', 'integrations/saccade', 'integrations/dropin'] : sdkModules;
  for (const name of modules) result.set(`sdk/${name}.js`, await readFile(new URL(`../dist/${name}.js`, import.meta.url)));
  return result;
}

/** The runtime scripts as files, for extension pages: those may not run a blob. */
export function runtimeFiles(models) {
  return new Map([
    ['sdk/runtime/vision.js', models.get('vision')],
    ['sdk/runtime/loader.js', Buffer.concat(wrapLoader(models.get('loader')).map(part => Buffer.from(part)))],
    ['sdk/runtime/ort.js', models.get('ort')],
  ]);
}

// Serve only this explicit file set. Never point a static server at a checkout,
// recovery directory or the rest of a research bundle.
export async function labFiles() {
  const [models, art] = await Promise.all([readModel(), readArt()]);
  const result = await browserFiles();
  for (const name of ['index.html', 'style.css', 'app.mjs', 'probe.mjs', 'iris.mjs', 'launch.mjs', 'calibration.css', 'calibrate.mjs', 'stars.mjs', 'art.mjs', 'field.mjs', 'field.css']) {
    result.set(name, await readFile(new URL(`../lab/${name}`, import.meta.url)));
  }
  for (const [name, data] of [...models, ...art]) result.set(`model/${name}`, data);
  if (!art.size) {
    const html = result.get('index.html').toString();
    const hidden = html.replace('id="stars"', 'id="stars" hidden');
    if (hidden === html) throw new Error('Star Chart button not found in lab/index.html');
    result.set('index.html', Buffer.from(hidden));
  }
  return result;
}

// Refuse to overwrite anything: a mixed old and new export fails its hash checks.
export async function materialize(entries, output) {
  const absolute = resolve(output);
  await mkdir(absolute);
  for (const [name, bytes] of entries) {
    const path = resolve(absolute, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes, { flag: 'wx' });
  }
}

export async function serve(entries, { isolated = true } = {}) {
  const prefix = `/${randomBytes(18).toString('hex')}/`;
  const server = createServer((req, res) => {
    const name = req.url.startsWith(prefix) && (req.url.slice(prefix.length) || 'index.html');
    const data = entries.get(name);
    if (!data || req.method !== 'GET' || req.headers.host !== `127.0.0.1:${server.address().port}`) {
      res.writeHead(404).end();
      return;
    }
    const mime = name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css'
      : /\.m?js$/.test(name) ? 'text/javascript' : name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime, 'Content-Length': data.length, 'Cache-Control': 'private, no-store',
      ...(isolated && { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }),
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'camera=(self), microphone=()',
      'Content-Security-Policy': `default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self'${isolated ? ' blob:' : ''}; connect-src 'self' blob:; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'`,
    }).end(data);
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}${prefix}`, close: () => server.close() };
}
