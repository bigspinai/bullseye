// Scripted paths for tools/check-examples.mjs: Try again then results, running
// out of attempts, and Stop during the recorded trial.
export const timeoutMs = 600000;

async function consent(t, query) {
  await t.open(query);
  await t.stage('intro');
  await t.click('I agree, start');
  await t.stage('setup');
}

// A slow runner can miss a check window for real; press Try again until the trial shows.
async function untilTrial(t) {
  const scene = t.page.locator('#scene'), retry = t.page.locator('.bullseye-retry-button:focus');
  for (;;) {
    await scene.or(retry).first().waitFor({ timeout: 240000 });
    if (await scene.isVisible()) return;
    await t.page.keyboard.press('Enter');
    await retry.waitFor({ state: 'detached', timeout: 10000 });
  }
}

export default async function smoke(t) {
  // 1. `?show=try-again` rejects the first check, so this covers Try again, a trial and results.
  await t.open('?show=try-again');
  await t.stage('intro');
  await t.screenshot('intro');
  await t.click('I agree, start');
  await t.stage('setup');
  await t.page.waitForTimeout(8000);
  await t.screenshot('calibration');
  await t.page.locator('.bullseye-retry-button:focus').waitFor({ timeout: 240000 });
  await t.screenshot('try-again');
  await t.page.keyboard.press('Enter');
  await untilTrial(t);
  await t.screenshot('trial');
  await t.stage('results', 30000);
  await t.page.waitForTimeout(500);
  await t.screenshot('results');

  const { columns, rows } = await t.csv();
  for (const column of ['trial_type', 'task', 'gaze_x', 'gaze_y', 'gaze_t', 'scene_left', 'scene_width', 'bullseye_attempts']) {
    t.assert.ok(columns.includes(column), `CSV is missing ${column}`);
  }
  const gaze = rows.filter(row => row.task === 'look' && row.gaze_x !== '');
  t.assert.ok(gaze.length > 5, `Expected gaze samples in the CSV, got ${gaze.length}`);
  const setup = rows.find(row => row.bullseye_setup === 'accepted');
  const outcomes = JSON.parse(setup?.bullseye_attempt_outcomes ?? '[]');
  t.assert.ok(outcomes[0] === 'validation-rejected' && outcomes.at(-1) === 'accepted' && String(outcomes.length) === setup.bullseye_attempts, JSON.stringify(outcomes));

  // 2. `?show=give-up` rejects every check: after the last attempt the experiment ends.
  await consent(t, '?show=give-up');
  for (let round = 1; round < 3; round++) {
    await t.page.locator('.bullseye-retry-button:focus').waitFor({ timeout: 240000 });
    await t.page.keyboard.press('Enter');
  }
  await t.page.getByText('Eye tracking could not continue').waitFor({ timeout: 240000 });
  await t.screenshot('attempts-used-up');
  t.assert.equal(await t.page.locator('.example-stop, .bullseye-stop, .gaze-figure').count(), 0);

  // 3. Stop camera during the recorded trial ends the experiment without results.
  await consent(t);
  await untilTrial(t);
  await t.click('Stop camera');
  await t.page.getByText('The camera is off').waitFor({ timeout: 30000 });
  await t.page.waitForTimeout(500);
  await t.screenshot('stopped');
  t.assert.notEqual(await t.page.evaluate(() => document.body.dataset.stage), 'results');
  t.assert.equal(await t.page.locator('.example-stop, .gaze-figure').count(), 0);
}
