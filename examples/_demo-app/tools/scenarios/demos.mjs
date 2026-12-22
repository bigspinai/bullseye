// The page's own promise, on the simulator: calibrate once, and every demo then starts
// without asking again. Quick enough for CI (about half a minute).
//
//   pnpm drive demos

export default async function demos({ page, base, shot, sleep, fail }) {
  await page.goto(`${base}/?debug=1#/`);
  const cards = await page.locator('.demo-card h2').allTextContents();
  console.log(`page lists: ${cards.join(' · ')}`);
  if (cards.length !== 3) fail(`expected three demos, found ${cards.length}`);
  const status = () => page.locator('.status').textContent();
  if (!(await status()).includes('Nothing is running')) fail('the page should start with nothing running');
  await shot('home');

  // The first demo shows its setup card. The tracker does not start before the visitor chooses.
  await page.locator('.demo-card', { hasText: 'The Shy Thing' }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 15000 });
  const setup = await page.locator('.card').textContent();
  if (!setup.includes('never recorded or sent anywhere')) fail('setup should say that the video stays in the browser');
  await shot('setup');
  await page.getByRole('button', { name: 'Use the simulator instead' }).click();
  await page.waitForFunction(() => window.__shy, null, { timeout: 15000 }).catch(() => fail('the Shy Thing did not mount'));
  const badge = await page.locator('.badge').textContent();
  if (!badge.includes('Simulator')) fail(`the badge should say this is the simulator; it says "${badge}"`);
  await sleep(600);
  await shot('shy-thing');

  // Back on the list the session is still running, and calibrated.
  await page.getByRole('link', { name: 'Back to demos' }).click();
  await page.locator('.demo-card').first().waitFor();
  if (!(await status()).includes('Calibrated')) fail(`the page should say the session is calibrated; it says "${await status()}"`);

  // The film: straight in, with gaze, no second setup.
  await page.locator('.demo-card', { hasText: 'Director’s Cut' }).click();
  await page.waitForFunction(() => window.__cuts, null, { timeout: 15000 }).catch(() => fail('Director’s Cut did not mount on the running session'));
  if (await page.getByRole('button', { name: 'Play', exact: true }).count()) fail('Director’s Cut asked to set up again');
  const film = await page.evaluate(() => window.__cuts?.state());
  if (!film?.gaze) fail('Director’s Cut should start with gaze on a calibrated session');
  const intro = await page.locator('.bc-intro').textContent().catch(() => '');
  if (!intro.includes('You direct this film with your eyes')) fail('the film intro should say what the eyes do');
  await sleep(600);
  await shot('directors-cut');

  // The skate game: the same.
  await page.getByRole('link', { name: 'Back to demos' }).click();
  await page.locator('.demo-card', { hasText: 'Look Where You’re Going' }).click();
  await page.waitForFunction(() => window.__skate, null, { timeout: 15000 }).catch(() => fail('the skate game did not mount on the running session'));
  if (await page.getByRole('button', { name: 'Play', exact: true }).count()) fail('the skate game asked to set up again');
  const skate = await page.evaluate(() => window.__skate?.state());
  if (!skate?.gaze) fail('the skate game should start with gaze on a calibrated session');
  await shot('skate');
  console.log('one setup, then The Shy Thing, Director’s Cut and the skate game each started with gaze and without asking again');

  // Stop ends the session for the whole page.
  await page.getByRole('button', { name: /^Stop/ }).click();
  await page.getByRole('button', { name: 'Start again' }).waitFor({ timeout: 5000 }).catch(() => fail('Stop should end the demo and offer to start again'));
  await page.getByRole('link', { name: 'Back to demos' }).click();
  await page.locator('.demo-card').first().waitFor();
  if ((await status()).includes('Calibrated')) fail('after Stop the page should no longer say it is calibrated');
  console.log(`after Stop: "${(await status()).slice(0, 60)}…"`);
}
