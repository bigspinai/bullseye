// Scripted path for tools/check-examples.mjs on a fake camera showing a still photo.
// It cannot move its eyes or head, so this proves the flow runs end to end, not accuracy.
export const timeoutMs = 900000;

/** Calibrate until the check screen; a still photo can fail for real, so allow two retries. */
async function calibrate(t, label) {
  for (let round = 1; ; round++) {
    await t.stage('calibrate', 20000);
    if (round === 1 && label) {
      await t.page.locator('[data-target="dot"]').waitFor();
      await t.screenshot(label);
    }
    await t.page.waitForSelector('body[data-stage="check-intro"], body[data-stage="retry"]', { timeout: 120000 });
    if (await t.page.evaluate(() => document.body.dataset.stage) === 'check-intro') return;
    t.assert.ok(round < 3, 'Calibration failed three times on the still photo');
    await t.click('Try again');
  }
}

async function toFace(t) {
  await t.stage('intro');
  await t.click('Start');
  await t.stage('face', 60000);
  await t.page.waitForFunction(() => !document.querySelector('.actions button')?.disabled, null, { timeout: 30000 });
}

async function clickPicture(t, share) {
  const box = await t.page.locator('.search-photo img').boundingBox();
  await t.page.mouse.click(box.x + share[0] * box.width, box.y + share[1] * box.height);
}

export default async function smoke(t) {
  const { page, assert } = t;

  // 1. Full run with ?show=try-again: the first check fails, Try again recalibrates.
  await t.open('?show=try-again');
  await t.stage('intro');
  await t.screenshot('intro');
  await toFace(t);
  await t.screenshot('face');
  await t.click('Start calibration');
  await calibrate(t, 'calibration');
  await t.screenshot('check-intro');
  await t.click('Start the check');
  await t.stage('check', 10000);
  await t.stage('retry', 60000);
  await t.screenshot('check-failed');
  await t.click('Try again');
  await calibrate(t, null);
  await t.click('Start the check');
  await t.stage('tilt-intro', 60000);
  await t.screenshot('tilt-intro');
  await t.click('Start');
  await t.stage('accuracy', 60000);
  await t.screenshot('accuracy');
  assert.match(await page.locator('.accuracy').textContent(), /Head straight.*cm.*Head tilted/s);
  await t.click('Continue to the photos');
  await t.stage('instructions', 5000);
  await t.screenshot('instructions');
  await t.click('Start');

  for (let photo = 0; photo < 3; photo++) {
    await t.stage('ready', 10000);
    if (photo === 0) await t.screenshot('ready');
    await t.click('Show the photo');
    await t.stage('search', 10000);
    await page.locator('.search-photo img[data-target]').waitFor();
    const target = JSON.parse(await page.locator('.search-photo img').getAttribute('data-target'));
    await page.waitForTimeout(1500);
    if (photo === 1) {
      // A miss, then let the time run out.
      await clickPicture(t, [target[0] > 0.5 ? 0.1 : 0.9, 0.1]);
      await page.waitForFunction(() => document.querySelector('.search-miss')?.textContent === 'Not there. Keep looking.');
      await t.screenshot('search-miss');
      await t.stage('reveal', 40000);
      assert.match(await page.locator('.outcome h2').textContent(), /You did not find it in 25 s/);
      assert.match(await page.locator('.outcome').textContent(), /Clicks that missed: 1\./);
    } else {
      await clickPicture(t, [target[0] + target[2] / 2, target[1] + target[3] / 2]);
      await t.stage('reveal', 20000);
      assert.match(await page.locator('.outcome h2').textContent(), /You found it in \d+\.\d s/);
      assert.match(await page.locator('.outcome').textContent(), /faster than about \d+ of the \d+ people/);
    }
    assert.ok(await page.locator('.reveal-path .turkey-box').count() === 1, 'The turkey is not outlined');
    if (photo === 0) {
      assert.ok(await page.locator('.reveal-path path').count() > 0, 'No gaze path was drawn');
      assert.equal(/Numbered dots/.test(await page.locator('.reveal').textContent()), await page.locator('.rest-label').count() > 0,
        'The note and the picture disagree about numbered dots');
      await t.screenshot('reveal');
      await page.getByRole('switch', { name: 'Crowd heatmap' }).check();
      assert.equal(await page.locator('.heat').isHidden(), false);
      await t.screenshot('reveal-heatmap');
    }
    await t.click(photo < 2 ? 'Next photo' : 'See your results');
  }
  await t.stage('summary', 20000);
  assert.equal(await page.locator('tbody tr').count(), 3);
  assert.match(await page.locator('[role="status"]').first().textContent(), /camera is off/);
  await t.screenshot('summary');

  // 2. Leaving full screen (Esc) during a photo drops the fit: that photo has no gaze,
  //    and the next one offers to calibrate again.
  await t.open();
  await toFace(t);
  await t.click('Start calibration');
  await calibrate(t, null);
  // Leaving full screen between calibration and the check also asks to calibrate again.
  await page.evaluate(() => document.exitFullscreen());
  await t.stage('window-changed', 10000);
  await t.click('Calibrate again');
  await calibrate(t, null);
  await t.click('Start the check');
  await t.stage('tilt-intro', 60000);
  await t.click('Start');
  await t.stage('accuracy', 60000);
  await t.click('Continue to the photos');
  await t.click('Start');
  await t.click('Show the photo');
  await page.locator('.search-photo img[data-target]').waitFor();
  assert.ok(await page.evaluate(() => Boolean(document.fullscreenElement)), 'Expected full screen during the search');
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForTimeout(1000);
  const turkey = JSON.parse(await page.locator('.search-photo img').getAttribute('data-target'));
  await clickPicture(t, [turkey[0] + turkey[2] / 2, turkey[1] + turkey[3] / 2]);
  await t.stage('reveal', 20000);
  assert.match(await page.locator('.reveal').textContent(), /Tracking was interrupted during this photo/);
  await t.screenshot('reveal-after-esc');
  await t.click('Next photo');
  await t.stage('window-changed', 10000);
  await t.screenshot('window-changed');
  await t.click('Calibrate again');
  await t.stage('calibrate', 10000);
  await t.click('Cancel');
  await t.stage('retry', 20000);

  // Hiding the tab during a photo turns the camera off, and the photo's timer must not cover that screen.
  await t.click('Try again');
  await calibrate(t, null);
  await t.click('Start the check');
  await t.stage('tilt-intro', 60000);
  await t.click('Start');
  await t.stage('accuracy', 60000);
  await t.click('Continue to the photos');
  await t.click('Start');
  await t.click('Show the photo');
  await page.locator('.search-photo img[data-target]').waitFor();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await t.stage('released', 10000);
  await page.waitForTimeout(27000);
  assert.equal(await page.evaluate(() => document.body.dataset.stage), 'released', 'The photo timer replaced the camera-off screen');
  await page.evaluate(() => { delete document.hidden; });
  await t.click('Start again');
  await t.stage('intro');

  // 3. Camera denied: the browser refuses, and the page says what to do.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await t.open();
  await t.stage('intro');
  await t.click('Start');
  await t.stage('problem', 30000);
  assert.match(await page.locator('.example-page').textContent(), /did not give this page the camera/);
  await t.screenshot('camera-denied');
}
