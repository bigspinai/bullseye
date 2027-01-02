// The real model and the real camera path, with a still photo in place of the camera:
//   FACE_STILL=/path/to/face.png pnpm drive camera-still
// It proves the wiring (load, calibrate, check, one session shared by every demo) and nothing
// more: a photo cannot blink or move its eyes, and its numbers say nothing about a real camera.
export default async function cameraStill({ page, base, out, sleep, fail }) {
  if (!process.env.FACE_STILL && !process.env.BULLSEYE_ASTRONAUT) throw new Error('Set FACE_STILL to a face photo.');
  const shot = name => page.screenshot({ path: `${out}/camera-still-${name}.png` });
  const panel = () => page.locator('.debug-panel').textContent();

  await page.goto(`${base}/?fakecam=/__face-still.png&debug=1&nofullscreen=1#/shy-thing`);
  console.log(`crossOriginIsolated: ${await page.evaluate(() => crossOriginIsolated)}`);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  // A slow runner can miss a calibration window for real; press Try again, as a person would.
  const done = page.getByRole('button', { name: 'Continue' });
  const again = page.getByRole('button', { name: 'Try again' });
  let calibrated = false;
  for (let attempt = 1; attempt <= 3 && !calibrated; attempt++) {
    const t0 = Date.now();
    await done.or(again).first().waitFor({ timeout: 240000 }).catch(() => undefined);
    calibrated = await done.isVisible();
    console.log(`attempt ${attempt}, setup card after ${((Date.now() - t0) / 1000).toFixed(0)} s: "${(await page.locator('.card').textContent()).slice(0, 150)}"`);
    if (!calibrated && attempt < 3 && await again.isVisible()) await again.click();
  }
  await shot('calibrated');
  if (!calibrated) return fail('calibration on the still photo did not pass in three attempts');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForFunction(() => window.__shy, null, { timeout: 15000 }).catch(() => fail('the Shy Thing did not mount'));
  await sleep(5000);
  const text = await panel();
  console.log(text.split('\n').filter(line => /^(tracker|gaze|accuracy|head|page)/.test(line)).join('\n'));
  if (!/^tracker\s+camera · tracking/m.test(text)) fail('the tracker should be the camera, tracking');
  if (!/head\s+-?\d/.test(text)) fail('no head position arrived from the face loop');
  // Calibrated gaze must arrive. A slow runner can take a while over the first reading.
  const gazeRate = async () => Number(/^gaze\s+([\d.]+)\/s/m.exec(await panel())?.[1] ?? 0);
  const waited = Date.now();
  while (!(await gazeRate() > 0) && Date.now() - waited < 60000) await sleep(1000);
  if (!(await gazeRate() > 0)) fail('no calibrated gaze reading arrived within a minute of calibrating');
  console.log(`badge: ${await page.locator('.badge').textContent()}`);
  await shot('shy-thing');

  for (const [id, handle] of [['directors-cut', '__cuts'], ['skate', '__skate']]) {
    await page.evaluate(hash => { location.hash = hash; }, `#/${id}`);
    await page.waitForFunction(name => window[name], handle, { timeout: 20000 }).catch(() => fail(`${id} did not mount on the running camera session`));
    if (await page.getByRole('button', { name: 'Play', exact: true }).count()) fail(`${id} asked for the camera again`);
    const gaze = await page.evaluate(name => window[name]?.state().gaze, handle);
    console.log(`${id}: mounted without asking again · gaze ${gaze ? 'on' : 'OFF'}`);
    if (!gaze) fail(`${id} should start with gaze on the calibrated session`);
    await sleep(1500);
    await shot(id);
  }

  // Two Ways In: the night has to run on real readings, with none of the simulator's own controls showing.
  await page.evaluate(() => { location.hash = '#/two-ways-in'; });
  await page.waitForFunction(() => window.__twi?.view(), null, { timeout: 30000 }).catch(() => fail('two-ways-in did not mount on the running camera session'));
  if (await page.getByRole('button', { name: 'Play', exact: true }).count()) fail('two-ways-in asked for the camera again');
  await page.getByRole('button', { name: 'Skip the opening' }).click();
  await page.waitForFunction(() => window.__twi.mode() !== 'title' && window.__twi.night().snapshot().t > 2, null, { timeout: 60000 }).catch(() => fail('the night did not run on the camera session'));
  if (await page.locator('.twi-strain').isVisible()) fail('two-ways-in shows the simulator controls on a camera');
  console.log('two-ways-in: mounted without asking again · the night runs');
  await shot('two-ways-in');

  // The skate game's speed check, on real tracker readings.
  await page.evaluate(() => { location.hash = '#/skate'; });
  await page.waitForFunction(() => window.__skate, null, { timeout: 20000 });
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('heading', { name: /Ready to skate|Live tracking is slow/ }).waitFor({ timeout: 15000 });
  const speed = (await page.evaluate(() => window.__skate.state())).speed;
  console.log(`skate speed check on the still: ${speed.gazeHz.toFixed(1)} gaze readings a second, ${Number.isFinite(speed.delayMs) ? Math.round(speed.delayMs) : '–'} ms late (${speed.slow ? 'slow' : 'fast enough'})`);
  // Three seconds can pass without a reading on a slow runner; then "slow" is the right verdict.
  if (!(speed.gazeHz > 0) && !speed.slow) fail('the speed check saw no gaze readings and still called tracking fast enough');
  await shot('skate-speed');
}
