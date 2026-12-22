// Writes the tracker's files where the dev and preview servers find them, in _demo-app/public/
// (gitignored):
//   public/bullseye/sdk/ and public/bullseye/model/   this checkout's SDK and model, the same files
//                                                      and layout `bullseye web` writes
// Nothing is downloaded. Run `pnpm build` in the repository root first: the SDK comes from dist/.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserFiles, materialize } from '../../../tools/lab-files.mjs';
import { readModel } from '../../../tools/model-files.mjs';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(app, '..', '..');
if (!existsSync(join(repo, 'dist', 'index.js'))) {
  console.error('dist/ is missing. In the repository root run:  corepack pnpm build');
  process.exit(1);
}

// `materialize` only writes into a new folder, so a stale copy can never be mixed with a fresh one.
const tracker = join(app, 'public', 'bullseye');
rmSync(tracker, { recursive: true, force: true });
mkdirSync(join(app, 'public'), { recursive: true });
const files = await browserFiles(true);
for (const [name, bytes] of await readModel()) files.set(`model/${name}`, bytes);
await materialize(files, tracker);
console.log(`Demo assets ready in examples/_demo-app/public/bullseye/: ${files.size} tracker files.`);
