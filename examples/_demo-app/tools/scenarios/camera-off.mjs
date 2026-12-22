// The camera is on from the setup card. Every way out has to turn it off, and only a click may
// turn it on again. A blank picture stands in for the camera and the model never finishes loading.
//   pnpm drive camera-off
const BLANK = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='36'/%3E";

export default async function cameraOff({ page, base, sleep, fail }) {
  await page.addInitScript(() => {
    window.__streams = [];
    const real = HTMLCanvasElement.prototype.captureStream;
    HTMLCanvasElement.prototype.captureStream = function (...args) {
      const stream = real.apply(this, args);
      window.__streams.push(stream);
      return stream;
    };
    let hidden = false;
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    window.__hide = value => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); };
    // The model's download hangs until the page gives up on it.
    const fetch = window.fetch;
    window.fetch = (url, init) => (String(url).includes('/model/')
      ? new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal.reason)))
      : fetch(url, init));
  });
  const cameras = () => page.evaluate(() => ({
    opened: window.__streams.length, live: window.__streams.filter(s => s.getTracks().some(t => t.readyState === 'live')).length }));
  const expect = async (what, opened, live) => {
    await sleep(700);
    const now = await cameras();
    console.log(`${what}: ${now.live} camera on, opened ${now.opened} time(s)`);
    if (now.live !== live || now.opened !== opened) fail(`${what}: expected ${live} on, opened ${opened}`);
  };
  const play = page.getByRole('button', { name: 'Play', exact: true });
  const again = page.getByRole('button', { name: 'Try again' });
  const open = async () => {
    await page.goto('about:blank');
    await page.goto(`${base}/?nofullscreen=1&fakecam=${encodeURIComponent(BLANK)}#/shy-thing`);
    await play.and(page.locator(':enabled')).waitFor({ timeout: 15000 });
  };
  const loading = async () => {
    await play.click();
    await page.getByText('Loading the eye tracker').waitFor({ timeout: 5000 });
  };

  await open();
  await expect('setup card', 1, 1);
  await loading();
  await expect('while loading', 1, 1);
  await page.getByRole('button', { name: 'Stop camera' }).click();
  await again.waitFor({ timeout: 5000 });
  await expect('Stop while loading', 1, 0);
  await again.click();
  await play.and(page.locator(':enabled')).waitFor({ timeout: 5000 });
  await expect('Try again', 2, 1);

  await open();
  await loading();
  await page.evaluate(() => window.__hide(true));
  await expect('tab hidden while loading', 1, 0);

  await open();
  await page.evaluate(() => window.__hide(true));
  await expect('tab hidden on the setup card', 1, 0);
  await page.evaluate(() => window.__hide(false));
  await expect('tab shown again', 1, 0);

  await open();
  await page.evaluate(() => { location.hash = '#/'; });
  await expect('left for the list', 1, 0);

  await open();
  await page.getByRole('button', { name: 'Use the simulator instead' }).click();
  await expect('simulator chosen', 1, 0);
}
