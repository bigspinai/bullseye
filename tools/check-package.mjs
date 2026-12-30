import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = await realpath(process.argv[2]);
const pkg = JSON.parse(await readFile(resolve(root, 'package.json')));
assert.equal(pkg.publishConfig.access, 'public');
assert.equal(pkg.license, 'MIT');
assert.deepEqual(Object.keys(pkg.exports).sort(), ['.', './benchmark', './dropin', './dropin/*.js', './filters', './gallery/*', './jspsych', './models/*', './saccade']);
const load = name => import(pathToFileURL(resolve(root, name)).href);
const { files: locked } = await load('dist/inference/assets.js');
const models = ['cnn', 'heads', 'landmarker', 'layout', 'prior', 'sgemm'];
assert.deepEqual((await readdir(resolve(root, 'models'))).sort(), models);
for (const name of models) {
  const digest = createHash('sha256').update(await readFile(resolve(root, 'models', name))).digest('hex');
  assert.equal(digest, locked[name], `Model file does not match the lock: ${name}`);
}
const contents = new Map();
for (const name of await readdir(root, { recursive: true })) {
  const info = await lstat(resolve(root, name));
  if (info.isDirectory() || name.startsWith('models/')) continue;
  assert.ok(info.isFile(), `Unexpected link or special file: ${name}`);
  assert.ok(/^(?:dist\/[\w/-]+(?:\.d\.ts|\.js)|integrations\/dropin\/[\w/-]+\.js|lab\/[\w-]+\.(?:css|html|mjs)|tools\/(?:lab|model-files|lab-files|pilot)\.mjs|docs\/(?:guides\/)?[\w-]+\.md|docs\/recipes\/[\w-]+\.ts|gallery\/dist\/index\.html|gallery\/dist\/assets\/[\w-]+\.(?:js|css)|gallery\/dist\/assets\/third-party-licenses\.txt|package\.json|README\.md|CHANGELOG\.md|THIRD_PARTY_LICENSES\.md|LICENSE)$/.test(name), `Unexpected file in package: ${name}`);
  // The built gallery is the one bundled thing here: its chunks carry three.js and PixiJS.
  assert.ok(info.size < (name.startsWith('gallery/dist/assets/') ? 1_000_000 : 250_000), `Unexpected large file: ${name}`);
  const source = await readFile(resolve(root, name), 'utf8');
  assert.doesNotMatch(source, /\/mnt\/(?:fast|bulk)\/|\/(?:home|Users)\/[\w-]+\/|#k=[A-Za-z0-9_-]{22}|BULLSEYE_REFERENCE/);
  if (name.startsWith('dist/')) {
    assert.doesNotMatch(name, /(?:trainer|experimental|backend|fixtures|spec\/|test\.)/);
    assert.doesNotMatch(source, /BrowserSharedLoRA|adamWStep|backwardTokens|exportFp16Bytes|lora_trainer|learnedAdapter/);
  }
  contents.set(name, source);
}
for (const name of ['README.md', 'LICENSE', 'CHANGELOG.md', 'docs/inference.md', 'docs/adaptive.md',
  'lab/index.html', 'tools/lab.mjs', 'docs/recipes/adaptive.ts', 'docs/recipes/study.ts', 'docs/recipes/benchmark.ts', 'docs/benchmark.md',
  'docs/quickstart.md', 'docs/concepts.md', 'docs/guides/live-gaze.md', 'docs/guides/record-a-study.md', 'docs/guides/custom-calibration.md',
  'docs/recipes/quickstart.ts']) assert.ok(contents.has(name), `Missing ${name}`);
// The package includes Saccade.js weights and MediaPipe's face model; their licenses require these notices in every copy.
assert.match(contents.get('THIRD_PARTY_LICENSES.md') ?? '', /Copyright \(c\) 2026 Josh de Leeuw and saccade\.js contributors\n\nPermission is hereby granted/);
for (const text of ['Apache License\n                           Version 2.0', 'END OF TERMS AND CONDITIONS', 'Copyright (c) Microsoft Corporation']) assert.ok(contents.get('THIRD_PARTY_LICENSES.md').includes(text), `Missing license text: ${text}`);
let links = 0;
for (const [name, source] of contents) {
  if (!name.endsWith('.md')) continue;
  for (const [, link] of source.matchAll(/\[[^\]]*\]\(([^\s)]+)\)/g)) {
    if (/^https?:\/\//.test(link)) continue;
    const [file, anchor] = link.split('#');
    const target = file ? posix.join(posix.dirname(name), file) : name;
    assert.ok(contents.has(target), `${name}: missing link target ${target}`);
    if (anchor) {
      const headings = [...contents.get(target).matchAll(/^#+\s+(.+)$/gm)].map(([, heading]) =>
        heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replaceAll(' ', '-'));
      assert.ok(headings.includes(anchor), `${name}: missing heading in ${link}`);
    }
    links++;
  }
}
// The built gallery: the page and its own code. It finds the tracker's files on the host, so none are in it.
const galleryPage = contents.get('gallery/dist/index.html');
assert.ok(galleryPage, 'Missing the built gallery: gallery/dist/index.html');
const galleryFiles = [...galleryPage.matchAll(/(?:src|href)="([^"]+)"/g)].map(([, address]) => address).filter(address => !address.startsWith('data:'));
assert.ok(galleryFiles.length >= 2, 'The built gallery page names no script or stylesheet');
// Its minified code carries three.js, PixiJS with the packages it uses, and MediaPipe's JavaScript; their notices must travel with it.
for (const notice of ['three.js authors', 'pixi.js 8', 'earcut 3', 'Apache License']) assert.ok(contents.get('gallery/dist/assets/third-party-licenses.txt')?.includes(notice), `The built gallery is missing a licence notice: ${notice}`);
for (const address of galleryFiles) {
  assert.match(address, /^\.\/assets\//, `The built gallery must use relative addresses: ${address}`);
  assert.ok(contents.has(posix.join('gallery/dist', address)), `The built gallery page names a missing file: ${address}`);
}
for (const name of ['worker', 'calibration', 'kernel/browser_features', 'kernel/hindsight_tracker', 'kernel/lora_trainer']) {
  assert.ok(contents.has(`integrations/dropin/${name}.js`), `Missing DropIn script: ${name}`);
}
for (const entry of Object.values(pkg.exports)) {
  if (typeof entry === 'string') continue;
  assert.ok(contents.has(entry.types.slice(2)));
  await load(entry.import);
}
const { browserFiles } = await load('tools/lab-files.mjs');
const files = await browserFiles(true);
for (const [name, code] of files) {
  for (const [, path] of code.toString().matchAll(/(?:from |import\(|new URL\()['"](\.[^'"]+\.js)['"]/g)) {
    const needed = posix.join(posix.dirname(name), path);
    assert.ok(files.has(needed), `Incomplete browser export: ${name} needs ${needed}`);
  }
}
for (const path of contents.keys()) if (path.startsWith('dist/') && path.endsWith('.js')) {
  assert.ok(files.has(`sdk/${path.slice(5)}`), `Unexpected JS outside the SDK allowlist: ${path}`);
}
for (const [arg, expected] of [['--help', 'bullseye doctor'], ['--version', pkg.version]]) {
  const command = spawnSync(process.execPath, [resolve(root, pkg.bin.bullseye), arg], { encoding: 'utf8' });
  assert.equal(command.status, 0, command.stderr);
  assert.ok(command.stdout.includes(expected));
}
console.log(`Verified ${links} local documentation links, ${files.size} browser modules, CLI and public imports. ${models.length} locked model files.`);
