// The dev server with reloading switched off, for long headless runs (tools/drive.mjs) while
// files are being edited: a page that reloads halfway through a one-minute scenario proves nothing.
//   pnpm dev:frozen        then        BASE_URL=http://localhost:5180 pnpm drive <scenario>
// Restart it to pick up changes.
import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config';

export default defineConfig(env => mergeConfig(base(env), { server: { hmr: false, watch: null, port: 5180, strictPort: true }, cacheDir: '../node_modules/.vite-frozen' }));
