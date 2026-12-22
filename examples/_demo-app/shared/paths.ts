// Where the page finds the tracker's files, and where it sends visitors who want to leave.
//
// The tracker's files are the folder `bullseye web` writes: sdk/ and model/. By default that is
// bullseye/ beside the page. A host that already serves them somewhere else says where:
//   <meta name="bullseye-files" content="/some/folder/">
// A host that lists the demos on a page of its own names it. "Back to demos" goes there, and so
// does anyone who opens this page without a demo, so its visitors see one list:
//   <meta name="bullseye-home" content="/demos">
const meta = (name: string): string | null =>
  document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content.trim() || null;

/** The folder with sdk/ and model/ in it, as an absolute address ending in a slash. */
function trackerFolder(): URL {
  const folder = meta('bullseye-files') ?? `${import.meta.env.BASE_URL}bullseye/`;
  return new URL(folder.endsWith('/') ? folder : `${folder}/`, location.href);
}

/** The address of one of the tracker's files, for example `sdk/index.js` or `model/landmarker`. */
export const trackerFile = (path: string): string => new URL(path, trackerFolder()).href;

/** The model folder, for the tracker's own `assets` option. */
export const modelFolder = (): URL => new URL('model/', trackerFolder());

/** The host's own list of the demos, when it named one. Only a web address other than this page counts. */
export function homeLink(): string | null {
  const home = meta('bullseye-home');
  if (!home) return null;
  const url = new URL(home, location.href);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  // This page sends its own list there, so it cannot be this page: that would reload it for ever.
  return url.origin === location.origin && url.pathname === location.pathname ? null : url.href;
}
