// A host that lists the demos on a page of its own names it in bullseye-home. Its visitors then
// see one list: "Back to demos" and this page's own list both go there, and leaving turns the
// camera off. A blank picture stands in for the camera and the model never finishes loading.
//   pnpm drive host-home
const BLANK = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='36'/%3E";

export default async function hostHome({ page, base, fail }) {
  const host = `${base}/host-demos`;
  let home = '/host-demos';
  // As a host does: the built page with the meta tag added, and a page of the host's own.
  await page.route(url => url.href.startsWith(`${base}/`) && url.pathname === '/', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace('</head>', `<meta name="bullseye-home" content="${home}"></head>`) });
  });
  await page.route(host, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Host</title><h1>The host’s demos</h1>' }));
  await page.addInitScript(() => {
    // How many cameras are on, kept where the next page can read it.
    const tracks = [];
    const note = () => sessionStorage.setItem('camerasOn', String(tracks.filter(track => track.readyState === 'live').length));
    const capture = HTMLCanvasElement.prototype.captureStream;
    HTMLCanvasElement.prototype.captureStream = function (...args) {
      const stream = capture.apply(this, args);
      tracks.push(...stream.getTracks());
      note();
      return stream;
    };
    const stop = MediaStreamTrack.prototype.stop;
    MediaStreamTrack.prototype.stop = function () {
      stop.call(this);
      note();
    };
    const fetch = window.fetch;
    window.fetch = (url, init) => (String(url).includes('/model/')
      ? new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal.reason)))
      : fetch(url, init));
  });
  const camerasOn = () => page.evaluate(() => Number(sessionStorage.getItem('camerasOn')));
  const back = page.getByRole('link', { name: 'Back to demos' });
  const play = page.getByRole('button', { name: 'Play', exact: true });
  const atHost = async what => {
    await page.waitForURL(host, { timeout: 5000 }).catch(() => fail(`${what}: expected the host's page, got ${page.url()}`));
    console.log(`${what}: ${page.url() === host ? 'the host’s page' : page.url()}`);
  };

  // This page's own list is never shown: its address goes to the host's page.
  for (const address of ['/', '/#/', '/?sim=1#/nothing-here']) {
    await page.goto('about:blank');
    await page.goto(`${base}${address}`, { waitUntil: 'commit' });
    await atHost(`opened ${address}`);
  }

  // During a session, "Back to demos" leaves for the host's page.
  await page.goto(`${base}/?sim=1&debug=1#/shy-thing`);
  await page.waitForFunction(() => window.__shy, null, { timeout: 15000 }).catch(() => fail('the Shy Thing did not mount'));
  if (!(await page.locator('.badge').textContent()).includes('Simulator')) fail('the simulator session should be running');
  await back.click();
  await atHost('Back to demos during a session');
  await page.goBack();
  await page.waitForFunction(() => location.hash === '#/shy-thing' && document.querySelector('.card, .stage'), null, { timeout: 5000 })
    .catch(() => fail(`the browser's Back button should return to the demo, got ${page.url()}`));

  // Leaving turns the camera off: from the setup card, and while the tracker holds it.
  const open = async () => {
    await page.goto(`${base}/?nofullscreen=1&fakecam=${encodeURIComponent(BLANK)}#/shy-thing`);
    await play.and(page.locator(':enabled')).waitFor({ timeout: 15000 });
  };
  const leave = async (what, go) => {
    if (await camerasOn() !== 1) fail(`${what}: the camera should be on before leaving`);
    await go();
    await atHost(what);
    const on = await camerasOn();
    console.log(`${what}: ${on} camera on`);
    if (on !== 0) fail(`${what}: the camera was left on`);
  };
  await open();
  await leave('Back to demos from the setup card', () => back.click());
  await open();
  await play.click();
  await page.getByText('Loading the eye tracker').waitFor({ timeout: 5000 });
  await leave('Back to demos while the tracker starts', () => back.click());
  await open();
  await leave('left by the list’s address', () => page.evaluate(() => { location.hash = '#/'; }));

  // A host cannot name this page as its own list: the page then keeps its list.
  home = '/';
  await page.goto(`${base}/?sim=1#/`);
  const cards = await page.locator('.demo-card').count();
  if (cards !== 3) fail(`bullseye-home naming this page: expected its list of three demos, found ${cards}`);
  if ((await page.locator('.stage-back').getAttribute('href')) !== '#/') fail('bullseye-home naming this page: "Back to demos" should go to its list');
  console.log('bullseye-home naming this page itself: the page keeps its own list');
}
