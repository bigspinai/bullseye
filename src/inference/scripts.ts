import { sha256 } from './assets.js';

export type Script = 'vision' | 'loader' | 'ort';

/** Where verified runtime code is executed from.
 *
 * A web page runs a blob made of the verified bytes. Extension pages may only run
 * files packaged with the extension: Manifest V3 forbids blob scripts, and its
 * policy cannot be relaxed. There, `bullseye web` has written the same code to
 * `sdk/runtime/`, and a file runs only if it matches the verified bytes. */
export async function scriptUrl(name: Script, parts: BlobPart[], location: string = self.location.href): Promise<string> {
  const code = new Blob(parts, { type: 'text/javascript' });
  if (new URL(location).protocol !== 'chrome-extension:') return URL.createObjectURL(code);
  const url = new URL(`../runtime/${name}.js`, import.meta.url).href;
  const response = await fetch(url).catch(() => null);
  if (!response?.ok) throw new Error(`Cannot load sdk/runtime/${name}.js. Export the extension's copy with: bullseye web NEW_DIR`);
  const [packaged, verified] = await Promise.all([response.arrayBuffer(), code.arrayBuffer()].map(async bytes => sha256(await bytes)));
  if (packaged !== verified) throw new Error(`Integrity check failed for sdk/runtime/${name}.js`);
  return url;
}

/** MediaPipe's loader expects two names in its scope. Keep them off the page. */
export const wrapLoader = <T>(loader: T): [string, T, string] =>
  ['(function(){const custom_dbg = console.warn.bind(console);\n', loader, '\nself.ModuleFactory = ModuleFactory;})();'];
