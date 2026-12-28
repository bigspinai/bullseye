import type { ModelIdentity } from './model.js';

import { kernels } from './lock.js';

/** Flat, portable file names. The Wave 5 and 6 tensor layout is identical;
 * trust the weight digests, never a name or server-provided checksum. */
export const files = {
  layout: '9044ca2b7336ecc7bae660976cc895791d56a4d164703b129537370b715221b8',
  cnn: 'f909a0144a76d3651b3e48022ac6cf31e843c5b340312b470dc9676faf9b1577',
  heads: 'd80ed64bce71a644ca819ec08ba1626ecb12d762d6d9f5717e1345e259ef98b4',
  prior: '86c2385906420ff67f21e3dc61eda198f86d018698aa560ccde12d62d90dcc89',
  sgemm: '62dbac3804a582202940f96331c9fdb2b383f8b06dea25782a2fcfc40b445761',
  ort: 'a32b8c695bfc78c1e6e5b72746364c1a7733b7b17c5759e3cffd8bc8e8158a91',
  ortWasm: 'db816fadbab47a755170c08f933961e231412ac17f5981f9a62e519708a44dea',
  landmarker: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
  vision: '55d7ab624fbb70dcc5adc4ae6d7ea9cfcb569139d3dbfbf2b1deafcb966bc0fe',
  loader: 'e7fd9858e8e8f221d9b96eddc11f8e077f263e0b7bbd79d3cbe882b134274f8c',
  visionWasm: '6a5c64584c2ab61c763b6e204afbdbc7ce1caf7f5216187322bca8df94f646bc',
} as const;

/** Change the contract for a different mapping, normalization, or fit meaning.
 * Any changed model or runtime input also changes the compatibility key. */
export const calibrationContract = {
  id: 'bullseye-wave6', mapping: 'eye36x144-geom56-cues7-cubic13-v1', format: 'shared-early-cnn-tri-pool',
  pose: 'six-point', camera: 'top_center', projection: 'cubic13-zero-target',
  blinkEar: 0.15, depthMm: [120, 2000], crop: [226, 446, 27, 257, 23, 253, 33, 263],
  files,
} as const;
export const recipe = { ...calibrationContract, version: '9', kernels } as const;

export type Assets = { [K in keyof typeof files]: ArrayBuffer };

export async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export async function identity(): Promise<ModelIdentity> {
  const { id, version, format } = recipe;
  const digest = (value: unknown) => sha256(new TextEncoder().encode(JSON.stringify(value)).buffer);
  const [manifestSha256, calibrationSha256] = await Promise.all([digest(recipe), digest(calibrationContract)]);
  return { id, version, format, manifestSha256, calibrationSha256 };
}

export function assetRoot(base: string | URL, location: string, assetOrigin?: string): string {
  const url = new URL(base, location), page = new URL(location);
  // Some URL implementations give every extension the origin 'null'. Compare the parts instead.
  const allowed = assetOrigin === undefined ? url.protocol === page.protocol && url.host === page.host
    : url.protocol === 'https:' && url.origin === assetOrigin;
  if (!allowed || !/^(https?|chrome-extension):$/.test(url.protocol) || url.username || url.password ||
      !url.pathname.endsWith('/') || url.search || url.hash) {
    throw new TypeError('Use a model directory on the expected origin ending in /');
  }
  return url.href;
}

export async function loadAssets(base: string, assetOrigin?: string, progress?: (verified: number, total: number) => void, signal?: AbortSignal): Promise<Assets> {
  const root = assetRoot(base, self.location.href, assetOrigin);
  const inputs = Object.entries(files);
  let verified = 0;
  const entries = await Promise.all(inputs.map(async ([name, expected]) => {
    const response = await fetch(new URL(name, root), {
      ...(signal && { signal }), mode: assetOrigin ? 'cors' : 'same-origin', credentials: assetOrigin ? 'omit' : 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw new Error(`Cannot load model file ${name} (${response.status})`);
    const bytes = await response.arrayBuffer();
    if (await sha256(bytes) !== expected) throw new Error(`Integrity check failed for ${name}`);
    progress?.(++verified, inputs.length);
    return [name, bytes];
  }));
  return Object.fromEntries(entries) as Assets;
}
