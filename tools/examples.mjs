// Serves examples/ plus the built SDK and model at /bullseye/sdk/ and
// /bullseye/model/, the layout `bullseye web` writes and the SDK's default asset path.
import { createServer } from 'node:http';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserFiles } from './lab-files.mjs';
import { readModel } from './model-files.mjs';

export const examplesDir = fileURLToPath(new URL('../examples/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.md': 'text/markdown; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.wasm': 'application/wasm' };

/** Plain-HTML examples: folders with an index.html, except shared/ and the demos' page, which needs a build. */
export async function listExamples() {
  const entries = await readdir(examplesDir, { withFileTypes: true });
  const names = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || ['shared', '_demo-app'].includes(entry.name)) continue;
    if (await stat(resolve(examplesDir, entry.name, 'index.html')).catch(() => null)) names.push(entry.name);
  }
  return names.sort();
}

// Example files are read per request so edits show on reload; the SDK and
// model are verified once at start, like Lab.
export async function startExamples({ port = 0, host = '127.0.0.1' } = {}) {
  const bundled = new Map();
  for (const [name, data] of await browserFiles(true)) bundled.set(`/bullseye/${name}`, data);
  for (const [name, data] of await readModel()) bundled.set(`/bullseye/model/${name}`, data);
  const server = createServer(async (req, res) => {
    // Refuse other host names, so a web page cannot rebind DNS to read this server.
    const { port: own } = server.address();
    if (req.method !== 'GET' || ![`localhost:${own}`, `127.0.0.1:${own}`].includes(req.headers.host)) return res.writeHead(404).end();
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { return res.writeHead(400).end(); }
    if (path === '/') return res.writeHead(302, { Location: '/examples/' }).end();
    let data = bundled.get(path), type = /\.js$/.test(path) ? types['.js'] : 'application/octet-stream';
    if (path === '/examples/') [data, type] = [Buffer.from(await indexPage()), types['.html']];
    else if (!data && path.startsWith('/examples/')) {
      let file = resolve(examplesDir, `.${path.slice('/examples'.length)}`);
      if (!file.startsWith(examplesDir)) return res.writeHead(404).end();
      if ((await stat(file).catch(() => null))?.isDirectory()) {
        if (!path.endsWith('/')) return res.writeHead(301, { Location: `${path}/` }).end();
        file = resolve(file, 'index.html');
      }
      data = await readFile(file).catch(() => null);
      type = types[extname(file)] ?? 'application/octet-stream';
    }
    if (!data) return res.writeHead(404).end();
    // Isolation enables multi-threaded inference; credentialless keeps CDN scripts loading.
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'no-store',
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless',
      'Permissions-Policy': 'camera=(self), microphone=()', 'X-Content-Type-Options': 'nosniff' }).end(data);
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(port, host, ok));
  const url = `http://${host === '127.0.0.1' ? 'localhost' : host}:${server.address().port}`;
  return { url, close: () => new Promise(done => server.close(done)) };
}

async function indexPage() {
  const links = (await listExamples()).map(name => `<li><a href="${name}/">${name}</a></li>`).join('');
  return `<!doctype html><meta charset="utf-8"><title>BullsEye examples</title><link rel="stylesheet" href="shared/theme.css">
<div class="example-page"><h1>BullsEye examples</h1><ul>${links}</ul><p>The demos that share one calibration have their own server: <code>pnpm demos</code>.</p></div>`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8017);
  const { url } = await startExamples({ port });
  console.log(`BullsEye examples · local only · Ctrl+C to stop\n${url}/examples/`);
  for (const name of await listExamples()) console.log(`  ${url}/examples/${name}/`);
}
