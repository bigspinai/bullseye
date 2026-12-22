// Builds the demos' page into gallery/dist/ at the repository root: index.html and assets/. The
// repository's `prepack` runs this, so the npm package ships the built site.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
await build({ configFile: join(app, 'vite.config.ts'), logLevel: 'warn' });
