// An external file viewer may deliberately give HTML an opaque origin: it
// cannot run a worker or obtain camera permission. A private deployment can
// pair that viewer with a *different*, dedicated HTTPS site serving only Lab.
// Both ends are configured at deployment, never by arbitrary URL parameters.
const meta = name => document.querySelector(`meta[name="${name}"]`)?.content;
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));

// The host's private-link gate uses the fragment itself. Seal the short-lived
// asset path so the intermediate request and its logs contain no bearer URL.
export async function seal(path, secret) {
  const key = await crypto.subtle.importKey('raw', decode(secret), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(path));
  return encode(new Uint8Array([...iv, ...new Uint8Array(bytes)]));
}

export async function unseal(ticket, secret, allowedOrigin) {
  if (!ticket || ticket.length > 8192) throw new Error('Missing launch ticket');
  const data = decode(ticket);
  const key = await crypto.subtle.importKey('raw', decode(secret), 'AES-GCM', false, ['decrypt']);
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, key, data.slice(12));
  const root = new URL(new TextDecoder().decode(bytes), allowedOrigin);
  if (root.origin !== allowedOrigin || root.protocol !== 'https:' || root.username || root.password ||
      !root.pathname.endsWith('/model/') || root.search || root.hash) throw new Error('Invalid model address');
  return root.href;
}

export async function launch() {
  const secret = meta('lab-pair');
  const site = meta('lab-camera-site');
  const assetOrigin = meta('lab-model-origin');
  const message = 'Open BullsEye Lab from the conversation again using the ↗ browser button.';
  if (window.origin === 'null') {
    if (window.top !== window || !secret || !site || location.origin !== assetOrigin || location.protocol !== 'https:') {
      return { blocked: 'This viewer cannot use your camera. Open a standalone HTTPS copy of Lab.' };
    }
    const dest = new URL(site);
    if (dest.protocol !== 'https:' || dest.username || dest.password || dest.origin === location.origin) throw new Error('Invalid Lab site');
    dest.searchParams.set('launch', await seal(new URL('./model/', location.href).pathname, secret));
    location.replace(dest.href);
    return { blocked: 'Opening the private camera page…' };
  }
  if (secret && assetOrigin && !site) {
    if (window.top !== window) return { blocked: message };
    try {
      const ticket = new URL(location.href).searchParams.get('launch') || history.state?.ticket;
      history.replaceState({ ticket }, '', location.pathname);
      return { assets: await unseal(ticket, secret, assetOrigin), assetOrigin };
    } catch { return { blocked: message }; }
  }
  return { assets: './model/' };
}

export function suggestedDiagonal(width, height, mobile) {
  if (!mobile) return 14;
  // Only a starting point: neither resolution nor DPR measures physical size.
  return Math.max(width, height) / Math.min(width, height) < 1.6 ? 8 : 6.5;
}
