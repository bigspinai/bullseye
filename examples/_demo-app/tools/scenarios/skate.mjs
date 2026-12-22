// The skate game on the slow simulator, with real mouse and keyboard input.
//
//   pnpm drive skate
//
// The simulator is as slow as the tracker is on a slower laptop, so the speed check calls it
// slow and offers the keyboard first; this run steers with the eyes anyway, then with the keys.

export default async function skate({ page, base, shot, sleep, fail }) {
  const state = () => page.evaluate(() => window.__skate.state());
  const x = () => page.evaluate(() => Number(document.querySelector('.sk-track').dataset.x));

  // ---- with gaze
  await page.goto(`${base}/?sim=1&debug=1#/skate`);
  await page.waitForFunction(() => window.__skate, null, { timeout: 15000 });
  await page.evaluate(() => localStorage.removeItem('bullseye-gallery-skate-best'));
  const intro = await page.locator('.sk-cards').textContent();
  if (!intro.includes('Look where you want to go')) fail('the intro should state the rule');
  if (!intro.includes('best score')) fail('the intro should say what is stored');
  await shot('intro');
  await page.mouse.move(720, 400);
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('heading', { name: /Ready to skate|Live tracking is slow/ }).waitFor({ timeout: 15000 });
  const speed = (await state()).speed;
  console.log(`speed check: ${speed.gazeHz.toFixed(1)} gaze readings a second, ${Math.round(speed.delayMs)} ms late: ${speed.slow ? 'slow' : 'fast enough'}`);
  if (!speed.slow) fail('the default simulator is slow on purpose; the speed check should say so');
  if (!(await page.locator('.sk-cards').textContent()).includes('simulator is as slow')) fail('the slow screen should explain the simulator');
  await shot('speed');
  await page.getByRole('button', { name: 'Steer with my eyes anyway' }).click();
  await page.waitForFunction(() => window.__skate.state().phase === 'play', null, { timeout: 5000 });
  if ((await state()).mode !== 'gaze') fail('play should be in gaze mode');

  // Look left: the skater follows the eyes there.
  for (let i = 0; i < 60 && !((await x()) < 0.3); i++) {
    await page.mouse.move(200 + Math.random() * 6, 560);
    await sleep(50);
  }
  const left = await x();
  console.log(`looking left moved the skater to ${left.toFixed(2)} of the width`);
  if (!(left < 0.3)) fail(`the skater did not follow the eyes to the left (x ${left})`);
  await shot('gaze-play');
  // The arrow keys work during gaze play too, and take priority while they are held.
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(from => Number(document.querySelector('.sk-track').dataset.x) > from + 0.15, left, { timeout: 5000 })
    .catch(() => fail('the arrow keys did not steer during gaze play'));
  await page.keyboard.up('ArrowRight');

  // Stand still and something arrives.
  await page.waitForFunction(() => window.__skate.state().phase === 'gameover', null, { timeout: 150000 }).catch(() => fail('no wipeout in 150 s of standing still'));
  const over = await page.locator('.sk-over').textContent();
  console.log(`game over: "${over.slice(0, 90)}"`);
  if (!over.includes('WIPEOUT!')) fail('no wipeout screen');
  const readings = Number(/(\d+) gaze readings/.exec(over)?.[1]);
  if (!(readings > 5)) fail(`expected gaze readings in the replay, got: ${over}`);
  if (await page.evaluate(() => localStorage.getItem('bullseye-gallery-skate-best')) === null) fail('the best score was not stored');
  const drawn = await page.evaluate(() => {
    const c = document.querySelector('.sk-over canvas');
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let purple = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 110 && data[i + 1] < 110 && data[i + 2] > 200) purple++;
    return purple;
  });
  if (drawn < 50) fail('the replay does not show the line where the skater rode');
  await shot('wipeout');

  // ---- without gaze: ?nocal=1 is the way in a failed calibration leaves open
  await page.goto('about:blank');
  await page.goto(`${base}/?sim=1&nocal=1&debug=1#/skate`);
  await page.waitForFunction(() => window.__skate, null, { timeout: 15000 });
  const keysIntro = await page.locator('.sk-cards').textContent();
  if (!keysIntro.includes('Eye tracking is off')) fail('without gaze the intro should say so');
  if (!keysIntro.includes('Steer with your eyes')) fail('without gaze the intro should offer eye tracking');
  await page.getByRole('button', { name: 'Play with the keyboard' }).click();
  await page.waitForFunction(() => window.__skate.state().phase === 'play', null, { timeout: 5000 });
  if ((await state()).mode !== 'keyboard') fail('play should be in keyboard mode');
  await page.keyboard.down('ArrowLeft');
  await page.waitForFunction(() => Number(document.querySelector('.sk-track').dataset.x) < 0.4, null, { timeout: 5000 }).catch(() => fail('the arrow keys did not steer'));
  await page.keyboard.up('ArrowLeft');
  await shot('keyboard-play');
  // Leaving mid-run takes the game's key and resize listeners with it.
  await page.getByRole('link', { name: 'Back to demos' }).click();
  await page.locator('.demo-card').first().waitFor();
  if (await page.locator('.sk-track').count()) fail('the track should be gone after leaving');
  console.log('keyboard play works without gaze, and leaving mid-run cleans up');
}
