import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const app = dirname(fileURLToPath(import.meta.url));
const examples = join(app, '..');

// Four CPU threads for the tracker need a cross-origin isolated page.
// NO_ISOLATION=1 drops the two headers, to see the difference.
const isolation: Record<string, string> = process.env.NO_ISOLATION
  ? {}
  : { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

// Everything is same-origin. blob: and wasm-unsafe-eval are what the tracker's verified runtime needs.
const csp = (dev: boolean) =>
  [
    "default-src 'self'",
    "script-src 'self' blob: 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob: mediastream:",
    // blob: because the tracker fetches its hash-checked runtime from blob URLs (as Lab's own server allows).
    `connect-src 'self' blob:${dev ? ' ws://localhost:* ws://127.0.0.1:*' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ');
const headers = (dev: boolean) => ({ ...isolation, 'Content-Security-Policy': csp(dev), 'Permissions-Policy': 'camera=(self), microphone=()' });

/**
 * `vite preview` serves the built site, which has none of the tracker's files in it. This adds
 * them at bullseye/ from public/, where tools/prepare-assets.mjs wrote them, as a host would.
 */
const trackerFilesInPreview = (): Plugin => ({
  name: 'tracker-files-in-preview',
  configurePreviewServer(server) {
    const folder = join(app, 'public', 'bullseye');
    server.middlewares.use('/bullseye', (request, response, next) => {
      const file = join(folder, decodeURIComponent((request.url ?? '/').split('?')[0]!));
      if (!file.startsWith(folder + sep) || !existsSync(file) || !statSync(file).isFile()) return next();
      for (const [name, value] of Object.entries(headers(false))) response.setHeader(name, value);
      response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
      createReadStream(file).pipe(response);
    });
  },
});

/**
 * The built code carries other people's libraries, minified. Their licences ask that the notice
 * travels with every copy, so the build writes one for each package that has code in it, including
 * those a library brings along. A package that ships no licence file of its own (MediaPipe's) gets
 * the standard text for the licence it names, from tools/licenses/.
 */
const packageFolder = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//;
const thirdPartyLicences = (): Plugin => ({
  name: 'third-party-licences',
  generateBundle(_options, bundle) {
    const folders = new Set<string>();
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk') continue;
      for (const [id, { renderedLength }] of Object.entries(chunk.modules)) {
        const folder = packageFolder.exec(id)?.[1];
        if (folder && renderedLength > 0) folders.add(folder);
      }
    }
    const packages = [...folders].map(folder => ({ folder, ...JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { name: string; version: string; license: string } }));
    const source = packages.sort((a, b) => (a.name < b.name ? -1 : 1)).map(({ folder, name, version, license }) => {
      const text = [...['LICENSE', 'LICENSE.md', 'LICENSE.txt'].map(file => join(folder, file)), join(app, 'tools', 'licenses', `${license}.txt`)].find(existsSync);
      if (!text) throw new Error(`No licence text to ship with the demos for ${name} (${license}).`);
      return `${name} ${version} (${license})\n\n${readFileSync(text, 'utf8').trim()}\n`;
    }).join(`\n${'-'.repeat(72)}\n\n`);
    this.emitFile({ type: 'asset', fileName: 'assets/third-party-licenses.txt', source: `The BullsEye demos' code includes these libraries.\n\n${source}` });
  },
});

export default defineConfig(({ command }) => ({
  root: app,
  // Relative addresses, so the built site works from any folder of a host.
  base: './',
  // The build is the site alone: index.html and assets/. The tracker's files are not copied into
  // it, because the built site ships in the npm package, which already holds the model once.
  publicDir: command === 'build' ? false : 'public',
  // The film's chunk carries three.js, about 630 kB, and Two Ways In's carries PixiJS; each loads only when its demo is opened.
  // The package ships the built site at gallery/dist/; hosts read it from there.
  build: { outDir: join(examples, '..', 'gallery', 'dist'), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 700 },
  plugins: [trackerFilesInPreview(), thirdPartyLicences()],
  server: { headers: headers(true) },
  preview: { headers: headers(false) },
  test: { root: examples, include: ['**/*.test.ts'], environment: 'node' },
}));
