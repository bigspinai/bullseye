import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { files, identity, sha256 } from '../dist/inference/assets.js';
import { art } from '../lab/art.mjs';

const bundled = name => fileURLToPath(new URL(`../models/${name}`, import.meta.url));

// Not every browser file is an exported path, so start from the resolved entry.
function sources() {
  const { resolve } = createRequire(import.meta.url);
  const ort = dirname(resolve('onnxruntime-web'));
  const vision = dirname(resolve('@mediapipe/tasks-vision'));
  return {
    layout: bundled('layout'),
    cnn: bundled('cnn'),
    heads: bundled('heads'),
    prior: bundled('prior'),
    sgemm: bundled('sgemm'),
    landmarker: bundled('landmarker'),
    ort: join(ort, 'ort.bundle.min.mjs'),
    ortWasm: join(ort, 'ort-wasm-simd-threaded.jsep.wasm'),
    vision: join(vision, 'vision_bundle.mjs'),
    loader: join(vision, 'wasm/vision_wasm_internal.js'),
    visionWasm: join(vision, 'wasm/vision_wasm_internal.wasm'),
  };
}

async function checked(name, path, expected) {
  const data = await readFile(path);
  if (await sha256(data) !== expected) throw new Error(`Integrity check failed: ${name}`);
  return data;
}

export async function readModel() {
  const paths = sources();
  const entries = Object.entries(files).map(async ([name, hash]) => [name, await checked(name, paths[name], hash)]);
  return new Map(await Promise.all(entries));
}

/** The Star Chart illustrations are not part of the package. */
export async function readArt(directory = process.env.BULLSEYE_ART) {
  const result = new Map();
  if (!directory) return result;
  for (const [name, hash] of Object.entries(art)) result.set(name, await checked(name, join(directory, name), hash));
  return result;
}

/** License notices that must accompany every exported copy of the model. */
export async function readNotices() {
  const name = 'THIRD_PARTY_LICENSES.md';
  return [name, await readFile(new URL(`../${name}`, import.meta.url))];
}

export async function verifyModel() {
  const { size } = await readModel();
  const model = await identity();
  console.log(`${model.id} · ${model.manifestSha256}\n${size} verified model and runtime files`);
}
