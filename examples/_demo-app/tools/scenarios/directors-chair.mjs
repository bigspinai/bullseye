// Director’s Cut from the director's chair, on the slow simulator: the brackets, tag and monitor
// must promise the shot the next blink takes, a look down at the desk must not change it, the
// a look up must lead back to the wide shot with no blink, and the film they made must screen itself at the end.
//
//   pnpm drive directors-chair            the whole of it (about a minute)
//   INVISIBLE=1 pnpm drive directors-chair   only the double blink, without the controls
//   NOCAL=1 pnpm drive directors-chair    the chair with blinks only
//   PACE=1 ...                                  only how many frames a second it draws, then stop
//   SIZE=1100x640 ...                               at another window size
//
// Screenshots go to artifacts/drive/directors-chair-*.png.

export default async function directorsChair({ page, base, shot, sleep, fail }) {
  const invisible = !!process.env.INVISIBLE;
  const blinkOnly = !!process.env.NOCAL;
  const tag = name => shot(`${invisible ? 'invisible-' : blinkOnly ? 'blinks-' : ''}${process.env.SIZE ? `${process.env.SIZE}-` : ''}${name}`);
  if (process.env.SIZE) {
    const [width, height] = process.env.SIZE.split('x').map(Number);
    await page.setViewportSize({ width, height });
  }
  await page.goto(`${base}/?sim=1&debug=1${blinkOnly ? '&nocal=1' : ''}${invisible ? '' : '&chair=1'}#/directors-cut`);
  await page.waitForFunction(() => window.__cuts, null, { timeout: 15000 });
  await page.addStyleTag({ content: '.debug-panel, .debug-canvas { display: none !important; }' });
  const read = () => page.evaluate(() => ({ ...window.__cuts.state(), chair: window.__cuts.chair(), reset: window.__cuts.reset(), light: window.__cuts.light(),
    tag: document.querySelector('.bc-tag.on')?.textContent ?? null, clips: document.querySelectorAll('.bc-clip').length }));

  // By its address; anyone else is offered it once they have made a film (the directors-cut scenario does that).
  await tag('intro');
  if (invisible) {
    await page.getByRole('button', { name: 'Start with a quick practice' }).click();
    await page.getByRole('button', { name: 'Skip the practice' }).click();
  } else await page.getByRole('button', { name: 'Continue' }).click();
  await sleep(400);
  await tag('briefing');
  await page.getByRole('button', { name: 'Start the film' }).click();
  await sleep(200);
  if ((await page.locator('.bc-desk').count() > 0) === invisible) fail('the desk belongs to the director’s chair and to nothing else');

  const lookAt = async target => {
    const point = await page.evaluate(who => window.__cuts.lookPoint(who), target);
    if (point) await page.mouse.move(point.x, point.y);
    return !!point;
  };
  /** Keep the eyes on something, wherever it moves, until the test holds. */
  const hold = async (target, test, limitMs = 4000) => {
    const until = Date.now() + limitMs;
    let s = await read();
    while (Date.now() < until && s.phase === 'playing') {
      await lookAt(target);
      await sleep(30);
      s = await read();
      if (test(s)) return s;
    }
    return null;
  };
  /**
   * Blink, and say what was promised and what was shown. With a target, blink only at a moment the
   * eyes read as being on it, as someone watching the brackets (or the dot) would: the simulator's
   * noise knocks a reading off a small thing now and then. Checked and blinked in one go, so
   * nothing can change between the promise and the blink.
   */
  const blink = async (target = null) => {
    const until = Date.now() + 3000;
    let promised;
    do {
      if (target) await lookAt(target);
      promised = await page.evaluate(want => {
        const { editor, chair } = window.__cuts;
        if (want && (editor.lookingAt(performance.now()) !== want || !editor.canCut(performance.now()))) return undefined;
        const promise = chair()?.promised ?? null;
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB' }));
        return promise;
      }, target);
      if (promised === undefined) await sleep(20);
    } while (promised === undefined && Date.now() < until);
    if (promised === undefined) fail(`the eyes were never read as being on ${target}`);
    await sleep(260);
    return { promised, ...(await read()) };
  };
  const families = await page.evaluate(() => window.__cuts.families);
  let promises = 0;
  const took = [];
  let twice = 0;
  // Browser frames a second, over a second and a bit.
  const pace = () => page.evaluate(() => new Promise(done => { let n = 0; const from = performance.now(); const f = () => (performance.now() - from > 1200 ? done(Math.round(n / 1.2)) : (n++, requestAnimationFrame(f))); requestAnimationFrame(f); }));
  if (process.env.PACE) return void console.log(`${invisible ? 'invisible cuts' : 'director’s chair'}: ${await pace()} frames a second`);

  if (blinkOnly) {
    for (let i = 0; i < 4; i++) {
      await sleep(1300);
      const after = await blink();
      if (!after.promised || after.promised !== after.shot) fail(`with blinks only the monitor promised ${after.promised} and the blink took ${after.shot}`);
      else promises++;
      if (after.reset.shown) fail('the dot was offered with no eyes to aim at it');
    }
    await tag('playing');
  } else {
    // ---- in to someone, and back out by the dot, three times over
    for (const target of ['a', 'b', 'prop']) {
      const ready = await hold(target, s => (invisible ? s.t > 1.2 : s.chair.next.ready) && (invisible || (s.chair.next.looking === target && s.light.strength > 0.9 && s.tag?.includes('Blink for'))));
      if (!ready) { fail(`never lined up a shot of ${target}, with its tag`); continue; }
      if (invisible) await hold(target, () => false, 900);
      else {
        await tag(`aim-${target}`);
        if (target === 'a') {
          // Down to the monitor to check it: what is lined up must stay.
          const desk = await page.locator('.bc-monitor-screen').boundingBox();
          await page.mouse.move(desk.x + desk.width / 2, desk.y + desk.height / 2);
          await sleep(1100);
          const s = await read();
          if (s.chair.promised !== ready.chair.next.shot) fail(`looking at the monitor changed it from ${ready.chair.next.shot} to ${s.chair.promised}`);
          await tag('desk');
        }
      }
      const cut = await blink(target);
      if (families[cut.shot] !== target) fail(`looking at ${target} and blinking gave ${cut.shot}`);
      if (!invisible) {
        if (cut.promised !== cut.shot) fail(`the monitor promised ${cut.promised} and the blink took ${cut.shot}`);
        else promises++;
        if (cut.clips !== cut.cuts + 1) fail(`${cut.cuts} cuts but ${cut.clips} clips on the timeline`);
      }
      if (cut.reset.shown === invisible) fail(invisible ? 'the strip above the film belongs to the chair' : `no way back to the wide shot was shown from ${cut.shot}`);
      await tag(`shot-${target}`);
      if (invisible) {
        // Two quick blinks, eyes staying where they are.
        await sleep(900);
        await page.keyboard.press('KeyB');
        await sleep(330);
        await page.keyboard.press('KeyB');
        await sleep(60);
        const wide = await read();
        if (wide.shot !== 'master') fail(`two quick blinks led to ${wide.shot}, not the wide shot`);
        else twice++;
        if (wide.cuts !== cut.cuts + 1) fail(`${wide.cuts - cut.cuts} cuts were left by a double blink`);
        continue;
      }
      // Eyes up, and nothing else: no blink.
      const blinks = cut.blinks;
      const from = Date.now();
      const back = await hold('reset', s => s.shot === 'master', 3000);
      if (!back) { fail(`looked up from ${cut.shot} for three seconds and the film did not go wide`); continue; }
      took.push(Date.now() - from);
      if (back.blinks !== blinks) fail('going wide took a blink');
      if (back.reset.shown) fail('the dot is still there in the wide shot');
      if (!invisible && back.clips !== back.cuts + 1) fail(`${back.cuts} cuts but ${back.clips} clips after looking up`);
    }
    if (invisible) return void console.log(`two quick blinks went wide ${twice} times of 3`);
    console.log(`looking up went wide after ${took.join(', ')} ms; ${promises} blinks took the shot the desk had promised`);
    // Eyes on nobody: everybody.
    if (await hold('none', s => s.chair.next.ready && s.chair.next.looking === 'none')) {
      await sleep(250);
      await tag('aim-none');
    }
    // And a few more, from close in, so the film has something in it.
    for (const target of ['b', 'b', 'a', 'thing', 'thing']) {
      if (await hold(target, s => s.chair.next.ready && s.chair.next.looking === target, 3500)) {
        await tag(`late-${target}`);
        const cut = await blink(target);
        if (cut.promised !== cut.shot) fail(`the monitor promised ${cut.promised} and the blink took ${cut.shot}`);
      }
    }
    // Eyes shut too long to be a blink: the clip goes when the cut does.
    await hold('b', s => s.chair.next.ready && s.chair.next.looking === 'b', 2500);
    const before = await read();
    if (before.t < 28) {
      await page.keyboard.down('Space');
      await sleep(1200);
      await page.keyboard.up('Space');
      const after = await read();
      if (after.phase === 'playing' && (after.shot !== before.shot || after.clips !== before.clips)) fail('a long closure left a cut or a clip behind');
    }
  }

  // ---- the screening
  if ((await read()).phase === 'playing' && blinkOnly) await page.getByRole('button', { name: 'End the film here' }).click();
  await page.waitForFunction(() => window.__cuts.screening() === 'title', null, { timeout: 32000 });
  await sleep(400);
  await tag('title');
  const card = await page.locator('.bc-card').textContent();
  if (!card.includes('Here’s your director’s cut')) fail(`the title card says "${card}"`);
  await page.waitForFunction(() => window.__cuts.screening() === 'playing', null, { timeout: 6000 }).catch(() => fail('the film did not start by itself'));
  await sleep(blinkOnly ? 2500 : 5000);
  await tag('screening');
  // Scrub: the picture, the caption and the cut list agree.
  await page.getByRole('button', { name: 'Pause' }).click();
  const box = await page.locator('.bc-scrub').boundingBox();
  const cuts = await page.evaluate(() => window.__cuts.editor.cuts.map(c => ({ t: c.t, shot: c.shot })));
  const played = (await read()).played;
  const last = cuts[cuts.length - 1];
  await page.mouse.click(box.x + ((last.t + (played - last.t) / 2) / played) * box.width, box.y + box.height / 2);
  await sleep(200);
  const said = await page.locator('.bc-now').textContent();
  if (!said.includes(`Cut ${cuts.length} of ${cuts.length}`)) fail(`scrubbed into the last shot, the caption says "${said}"`);
  console.log(`scrubbed to the last shot: "${said}"`);
  await tag('scrubbed');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => window.__cuts.screening() === 'over', null, { timeout: 32000 });
  await sleep(200);
  await tag('over');
  await page.getByRole('button', { name: 'Why it cut where it did' }).click();
  await page.locator('.bc-end h1').waitFor();
  await page.getByRole('button', { name: 'Replay your cut' }).click();
  await page.waitForFunction(() => window.__cuts.screening() !== null, null, { timeout: 3000 }).catch(() => fail('Replay from the notes should go back to the screening'));
  await page.getByRole('button', { name: 'Why it cut where it did' }).click();
  await page.getByRole('button', { name: 'Direct another cut' }).click();
  if (!(await page.locator('.bc-panel').textContent()).includes('see each shot before you take it') && !blinkOnly) fail('another cut should be made the same way, with the controls');
}
