// Director’s Cut, driven in headless Chrome on the slow simulator with real mouse and keyboard input.
//
//   pnpm drive directors-cut            watch the whole film as a person would, check the
//                                              cut list and the end screen, replay the cut
//   NOCAL=1 pnpm drive directors-cut    the same with no gaze at all (blinks only)
//   FALLBACK=1 FACE_STILL=<a picture with no face> pnpm drive directors-cut
//                                              the camera path with a calibration that fails, and
//                                              the way on to the film with blinks only
//   PRACTICE=1 pnpm drive directors-cut   only the practice before the film
//   LOST=1 pnpm drive directors-cut      a tracker that never finds Pell: the way out, and skipping
//   SIZE=1100x640 ...                          at another window size
//   STILLS=12.5,16.5 pnpm drive directors-cut  no viewer: those moments through every camera
//   STILLS=strip:two:15:19:0.2 pnpm drive directors-cut   one camera, a frame every 0.2 s
//   STILLS=story:two pnpm drive directors-cut  every story beat through one camera
//   STILLS=closeA@42 pnpm drive directors-cut  single frames at full size
//
// Screenshots go to artifacts/drive/directors-cut-*.png.

const mulberry = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** The end screen colours its timeline by who each shot is of. */
const FAMILY_COLOURS = { wide: '#d9cdb6', a: '#86b6b8', b: '#eda98f', prop: '#e3b44f', thing: '#b7a2d6' };
const median = values => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

export default async function directorsCut({ page, browser, base, out, shot, sleep, fail }) {
  if (process.env.FALLBACK) return fallback({ page, base, shot, fail });
  const blinkOnly = !!process.env.NOCAL;
  // GAZE=1: with the gaze view (?gaze=1), which in this demo is the light on what the film takes the viewer to be looking at.
  const gazeView = !!process.env.GAZE;
  if (process.env.SIZE) {
    const [width, height] = process.env.SIZE.split('x').map(Number);
    await page.setViewportSize({ width, height });
  }
  await page.goto(`${base}/?sim=1&debug=1${blinkOnly ? '&nocal=1' : ''}${gazeView ? '&gaze=1' : ''}#/directors-cut`);
  await page.waitForFunction(() => window.__cuts, null, { timeout: 15000 });
  const state = () => page.evaluate(() => window.__cuts.state());

  // CLEAN=1: without the numbers over the top, to look at the screens as a viewer sees them.
  if (process.env.CLEAN) await page.addStyleTag({ content: '.debug-panel, .debug-canvas { display: none !important; }' });
  if (process.env.STILLS) return stills({ page, browser, out, sleep });

  const intro = await page.locator('.bc-intro').textContent();
  if (!intro.includes('Director’s Cut') || !intro.includes('The Last One')) fail('the intro does not name the film');
  if (!intro.includes('Made in code')) fail('the intro does not say how the film was made');
  if (blinkOnly !== intro.includes('Turn on eye tracking and you also')) fail(`"Turn on eye tracking" should be offered exactly when gaze is off (gaze off: ${blinkOnly})`);
  if (blinkOnly === intro.includes('You direct this film with your eyes.')) fail('the opening should be about the eyes exactly when gaze is on');
  if (/invisible|chair|controls/i.test(intro)) fail('the opening should not offer a choice nobody can make yet');
  if (gazeView !== (await page.locator('.gaze-note').count() > 0)) fail('the gaze view should be on the page exactly when ?gaze=1 is');
  const FAMILY = await page.evaluate(() => window.__cuts.families);
  await sleep(450);
  await shot('intro');
  await page.getByRole('button', { name: 'Start with a quick practice' }).click();
  if (process.env.LOST) {
    // Eyes that are never read on Pell: it says so, and setting up again comes back to the start.
    const words = await page.locator('.bc-practice h2').boundingBox();
    await page.mouse.move(words.x + 40, words.y + 60);
    await page.waitForFunction(() => window.__cuts.practice()?.hint === 'lost', null, { timeout: 20000 }).catch(() => fail('it never owned up to not finding the eyes'));
    await sleep(100);
    await shot('practice-lost');
    await page.getByRole('button', { name: 'Set up again' }).click();
    await page.waitForFunction(() => !window.__cuts, null, { timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => window.__cuts?.state().phase === 'intro' && window.__cuts.state().gaze, null, { timeout: 30000 }).catch(async () => fail(`setting up again did not come back to the film: "${(await page.locator('body').textContent()).slice(0, 200)}"`));
    await page.getByRole('button', { name: 'Start with a quick practice' }).click();
    await sleep(200);
    if ((await page.evaluate(() => window.__cuts.practice()?.step)) !== 'look') fail('the practice should start over after setting up again');
    // Skipped, it leads to the same card, with what they missed on it, and the film a button away.
    await page.getByRole('button', { name: 'Skip the practice' }).click();
    await page.getByRole('button', { name: 'Do the practice first' }).waitFor({ timeout: 3000 }).catch(() => fail('the practice is not offered to somebody who skipped it'));
    await page.getByRole('button', { name: 'Start the film' }).click();
    await sleep(200);
    if ((await state()).phase !== 'playing') fail('the film should start from the card');
    return void console.log('never found: it said so, set up again, and came back; skipped, the practice is offered and the film starts');
  }
  await practise({ page, shot, sleep, fail, blinkOnly });
  // ---- the card that hands the film over
  const card = await page.locator('.bc-panel').textContent();
  for (const words of ['Now direct the film', '30 seconds', 'Blink twice, quickly', 'your own director’s cut']) if (!card.includes(words)) fail(`the card before the film does not say "${words}"`);
  if (blinkOnly === card.includes('Look at whatever you want to see')) fail('looking should be one of the steps exactly when gaze is on');
  if ((gazeView && !blinkOnly) !== card.includes('Gaze view is on')) fail('the card should mention the light exactly when the gaze view is on and gaze is running');
  await sleep(500);
  await shot('briefing');
  await page.keyboard.press('KeyB'); // A blink while reading it does nothing.
  await sleep(300);
  if ((await state()).phase !== 'briefing') fail('the card should wait for the viewer');
  if (process.env.PRACTICE) return;
  await page.getByRole('button', { name: 'Start the film' }).click();
  await page.waitForFunction(() => window.__cuts.state().phase === 'playing');
  const fresh = await state();
  if (fresh.cuts || fresh.blinks) fail('the practice left cuts or blinks in the film');

  // ---- a viewer: follows the action with their eyes, and blinks when people blink
  const random = mulberry(7);
  const pressed = []; // { t, kind, shotBefore, target }
  const seenShots = new Set();
  const moments = [2.3, 5.2, 9.3, 12.5, 16.4, 17.6, 24.6, 28];
  let nextBlink = 1.6;
  let longDone = false;
  let doubleDone = false;
  const lightOn = gazeView && !blinkOnly;
  let litShot = false;
  let edgeShot = false;
  let strayLight = 0;
  let s = await state();
  // Where this viewer's eyes are, second by second: on whoever is acting, on the biscuit when it
  // matters, and (they are observant) on the small visitor nobody at the table has noticed.
  // With eye tracking they have read the intro: they look at something until the light finds it,
  // then blink. One blink (the double) comes with no such care, as blinks do.
  const SETTLED = 0.8;
  const round = (t, every, list) => list[Math.floor(t / every) % list.length];
  const targetAt = t => {
    if (t < 2) return t < 1.1 ? 'a' : 'b';
    if (t < 3.4) return 'prop';
    if (t < 7.4) return round(t - 3.4, 2, ['a', 'b']);
    if (t < 10.7) return t < 9.1 ? 'a' : 'b';
    if (t < 15.4) return round(t - 10.7, 2.35, ['a', 'thing']);
    if (t < 19.3) return t < 17.2 ? 'prop' : 'thing';
    if (t < 22.6) return round(t - 19.3, 1.65, ['b', 'none']);
    return t < 24.4 ? 'prop' : t < 26 ? 'a' : t < 27.4 ? 'b' : 'thing';
  };
  let heldSince = 0;
  let heldTarget = null;
  while (s.phase === 'playing') {
    const target = targetAt(s.t);
    if (target !== heldTarget) { heldTarget = target; heldSince = s.t; }
    // Null when that is nowhere to be seen in this shot: the eyes stay where they were.
    const point = await page.evaluate(who => window.__cuts.lookPoint(who), target);
    if (point) await page.mouse.move(point.x + (random() - 0.5) * 8, point.y + (random() - 0.5) * 8);
    if (!seenShots.has(s.shot) && s.t > 1.5) {
      seenShots.add(s.shot);
      await sleep(350);
      await shot(`shot-${s.shot}`);
    }
    if (moments.length && s.t >= moments[0]) {
      await shot(`moment-${String(moments.shift()).replace('.', '_')}`);
    }
    // The light: on only with eye tracking. Catch it once for the record.
    const light = await page.evaluate(() => window.__cuts.light());
    if (!lightOn && light.strength > 0.01) strayLight++;
    if (lightOn && !litShot && light.strength > 0.9 && light.inFrame && s.t > 3) {
      litShot = true;
      await shot('light');
    }
    if (lightOn && !edgeShot && light.strength > 0.9 && !light.inFrame) {
      edgeShot = true;
      await shot('light-edge');
    }
    if (s.t >= nextBlink && (blinkOnly || s.t - heldSince >= SETTLED)) {
      if (!longDone && s.t > 12) {
        // Eyes shut for a second: longer than a blink, so it must not leave a cut behind.
        longDone = true;
        pressed.push({ t: s.t, kind: 'long', shotBefore: s.shot, target });
        await page.keyboard.down('Space');
        await sleep(300);
        const during = await state();
        await sleep(800);
        const stillShut = await state();
        await page.keyboard.up('Space');
        console.log(`  long closure at ${s.t.toFixed(1)} s: ${s.shot} -> ${during.shot} at once -> ${stillShut.shot} while still shut`);
        if (stillShut.shot !== s.shot) fail('a closure longer than 900 ms left the film on a different shot');
      } else {
        pressed.push({ t: s.t, kind: 'blink', shotBefore: s.shot, target, held: s.t - heldSince, lit: light.strength > 0.3 ? light.target : null });
        await page.keyboard.press('KeyB');
        if (!doubleDone && s.t > 6) {
          // A double blink: back to the wide shot, and the shot in between leaves the film.
          doubleDone = true;
          await sleep(380);
          const again = await state();
          pressed.push({ t: again.t, kind: 'blink', shotBefore: again.shot, target, held: 0 });
          await page.keyboard.press('KeyB');
          await sleep(60);
          const wide = await state();
          if (wide.shot !== 'master') fail(`two quick blinks led to ${wide.shot}, not the wide shot`);
        }
      }
      // People blink every 2 to 7 seconds, unevenly.
      nextBlink = (await state()).t + 1.5 + random() * random() * 4.5;
    }
    await sleep(25);
    s = await state();
  }

  // ---- what the editor recorded
  const result = await page.evaluate(() => {
    const { editor, summary } = window.__cuts;
    return { cuts: editor.cuts, blinks: editor.blinks, summary: summary() };
  });
  const { cuts, blinks, summary } = result;
  if (strayLight) fail(`the light was on for ${strayLight} frames ${blinkOnly ? 'with no eye tracking' : 'without ?gaze=1'}`);
  const uncovered = await page.evaluate(list => list.filter(c => !window.__cuts.film.coverage(c.t).shots.has(c.shot)).map(c => `${c.shot} at ${c.t.toFixed(1)} s`), cuts);
  if (uncovered.length) fail(`cut to a camera that was not covering that part of the film: ${uncovered.join(', ')}`);
  console.log(`film over: ${pressed.length} closures by the viewer, ${blinks.length} heard, ${cuts.length} cuts, average shot ${summary.averageShotS.toFixed(1)} s`);
  console.log(`  shots: master ${cuts.reduce((line, cut) => `${line} > ${cut.shot}`, '')}`);
  if (blinks.length !== pressed.length) fail(`${pressed.length} closures were made but ${blinks.length} were recorded`);
  if (cuts.length < 4) fail(`only ${cuts.length} cuts in the whole film`);
  for (const [i, cut] of cuts.entries()) {
    const before = i === 0 ? 'master' : cuts[i - 1].shot;
    if (cut.from !== before) fail(`cut ${i} says it came from ${cut.from} but ${before} was showing`);
    if (cut.shot === cut.from) fail(`cut ${i} cut to the shot already showing (${cut.shot})`);
    if (i > 0 && cut.t - cuts[i - 1].t < 0.999) fail(`cuts ${i - 1} and ${i} are ${(cut.t - cuts[i - 1].t).toFixed(2)} s apart`);
    if (Math.abs(blinks[cut.blink].t - cut.t) > 0.001) fail(`cut ${i} is not at the time of its blink`);
  }
  const outcomes = blinks.reduce((tally, b) => ({ ...tally, [b.outcome]: (tally[b.outcome] ?? 0) + 1 }), {});
  console.log(`  blink outcomes: ${JSON.stringify(outcomes)}`);
  if (outcomes.long !== 1) fail(`expected exactly one long closure, got ${outcomes.long ?? 0}`);
  if (!outcomes.double) fail('the first half of the double blink should not have left a cut');
  if ((outcomes.cut ?? 0) !== cuts.length) fail('the number of cutting blinks and the number of cuts differ');

  // Shot choice.
  // (The double blink asked for the wide shot by itself, wherever the eyes were.)
  const single = cuts.filter(cut => cut.why !== 'reset');
  const chosen = single.filter(cut => cut.looking !== null);
  if (blinkOnly) {
    if (chosen.length) fail('with no gaze, no cut may claim to follow the eyes');
    const strays = await page.evaluate(list => list.filter(c => c.why !== 'order' || !window.__cuts.film.coverage(c.t).order.includes(c.shot)).length, single);
    if (strays) fail(`${strays} blink-only cuts left the director's order`);
    const used = new Set(cuts.map(c => c.shot));
    if (used.size < 4) fail(`the director's order only reached ${used.size} cameras`);
    console.log(`  no gaze: every cut followed the director's order for its part of the film, through ${used.size} cameras`);
  } else {
    // Did the cuts go where this viewer was looking? Gaze is noisy and 250 ms late, so not always.
    let agreed = 0;
    let settled = 0;
    let settledAgreed = 0;
    let table = 0;
    let rule = 0;
    let lit = 0;
    let kept = 0;
    for (const cut of single) {
      const press = pressed.find(p => Math.abs(p.t - cut.t) < 0.25);
      if (press?.held >= SETTLED) { settled++; if (press.target === cut.looking) settledAgreed++; }
      if (press?.target === cut.looking) agreed++;
      // The visitor stands on the table, a few dozen pixels from the plate: either is "the table".
      else if (['prop', 'thing'].includes(press?.target) && ['prop', 'thing'].includes(cut.looking)) table++;
      // The rule itself: a cut that followed the eyes is a shot of what they were on; eyes on none of them, a shot of everyone.
      if (cut.looking !== null && FAMILY[cut.shot] === (cut.looking === 'none' || cut.why === 'wide' ? 'wide' : cut.looking)) rule++;
      // And the light, a frame or two before the blink, was on what the cut then went to.
      if (press?.lit) { lit++; if (FAMILY[cut.shot] === press.lit) kept++; }
    }
    if (process.env.VERBOSE) for (const cut of cuts) {
      const press = pressed.find(p => Math.abs(p.t - cut.t) < 0.25);
      console.log(`    ${cut.t.toFixed(1)} s: meant ${press?.target}, held for ${press?.held?.toFixed(2)} s; read ${cut.looking}; lit ${press?.lit}; ${cut.from} > ${cut.shot}`);
    }
    const used = new Set(cuts.map(c => c.shot));
    console.log(`  gaze chose ${chosen.length} of ${cuts.length} cuts; ${rule} of those were a shot of what the eyes were on (or of everyone, for none); ${agreed} matched what this viewer meant to look at (${table} more took the plate for the visitor beside it or the other way round); ${used.size} of ${Object.keys(FAMILY).length} cameras used`);
    console.log(`  of the ${settled} cuts made after ${SETTLED} s or more on one thing, ${settledAgreed} went to that thing`);
    if (lightOn) console.log(`  the light was on something before ${lit} of the cuts, and ${kept} of those cuts went to it`);
    else console.log('  no gaze view asked for: the light stayed off for the whole film');
    console.log(`  why: ${JSON.stringify(cuts.reduce((tally, c) => ({ ...tally, [c.why]: (tally[c.why] ?? 0) + 1 }), {}))}`);
    if (chosen.length < single.length * 0.8) fail('gaze was running but chose fewer than 80% of the cuts');
    if (rule !== chosen.length) fail('a cut that followed the eyes went to a shot of something else');
    if (settledAgreed + table < settled * 0.75) fail('fewer than three in four of the settled looks got their shot');
    if (lightOn && lit < chosen.length * 0.5) fail('the light was hardly ever on before a cut');
    if (lightOn && kept < lit * 0.8) fail('the light promised one thing and the cut went to another');
    if (lightOn && !litShot) fail('the light never came fully on');
    if (used.size < 4) fail(`only ${used.size} cameras were ever cut to`);
  }

  // Timing: the acceptance number is "swapped before the eyes reopen".
  const made = blinks.filter(b => b.outcome === 'cut');
  const drawn = made.map(b => b.swapMs - b.heardMs);
  const shown = made.filter(b => b.frameMs !== null).map(b => b.frameMs - b.heardMs);
  console.log(`  blink-start event to new shot drawn: median ${median(drawn).toFixed(2)} ms, worst ${Math.max(...drawn).toFixed(2)} ms`);
  console.log(`  blink-start event to the start of the display frame that shows it: median ${median(shown).toFixed(1)} ms, worst ${Math.max(...shown).toFixed(1)} ms`);
  console.log(`  swapped before the eyes reopened: ${summary.swappedInTime} of ${summary.timed} (simulated blinks last 150 ms)`);
  if (summary.swappedInTime !== summary.timed) fail('a swap landed after the eyes reopened');
  if (Math.max(...shown) > 40) fail('a swap took more than two display frames');

  // ---- their film, played back: the same cut list, with nobody blinking
  await page.waitForFunction(() => window.__cuts.screening() === 'title', null, { timeout: 5000 }).catch(() => fail('the film did not end with its screening'));
  await sleep(300);
  if (!(await page.locator('.bc-card').textContent()).includes('Here’s your director’s cut')) fail('the title card does not say whose cut it is');
  if (!(await page.getByText('this cut of it is uniquely yours').isVisible())) fail('the title card does not say whose film it is');
  await shot('screening-title');
  let mismatches = 0;
  let samples = 0;
  const replayShots = [];
  await page.getByRole('button', { name: 'Watch it now' }).click();
  for (let r = await state(); r.phase === 'screening' && r.t < 14; r = await state()) {
    const expected = cuts.filter(cut => cut.t <= r.t).pop()?.shot ?? 'master';
    // A sample taken within a frame of a cut can fall either side of it.
    if (!cuts.some(cut => Math.abs(cut.t - r.t) < 0.05)) {
      samples++;
      if (r.shot !== expected) mismatches++;
    }
    if (replayShots[replayShots.length - 1] !== r.shot) replayShots.push(r.shot);
    if (samples === 120) await shot('screening');
    await sleep(40);
  }
  console.log(`screening: ${samples} samples over the first 14 s, ${mismatches} off the cut list; shots ${replayShots.join(' > ')}`);
  if (mismatches) fail('the screening did not show the recorded shots');
  if (samples < 100) fail('the screening did not run');
  // Nobody has to sit through it: one button on the picture leads to the last card, and only there is the offer of more controls.
  if (await page.getByRole('button', { name: 'Try again with more controls' }).isVisible()) fail('more controls are offered before they have seen their film');
  await page.getByRole('button', { name: 'Skip to the end' }).click();
  await page.waitForFunction(() => window.__cuts.screening() === 'over', null, { timeout: 1000 }).catch(() => fail('skipping did not lead to the last card'));
  if (await page.getByRole('button', { name: 'Skip to the end' }).isVisible()) fail('there is nothing left to skip on the last card');
  await sleep(200);
  if (!(await page.getByRole('button', { name: 'Try again with more controls' }).isVisible())) fail('more controls are not offered at the end');
  if (!(await page.getByText('this film of it is uniquely yours').isVisible())) fail('the end does not say what they have made');
  // Whose film it was: the same share as the legend under the strip gives them. With no gaze it may not say.
  const whose = await page.locator('.bc-card .bc-whose').allTextContents();
  const under = await page.locator('.bc-player .bc-legend').textContent();
  console.log(`  last card: ${whose[0] ?? '(says nothing of where they looked)'} · ${await page.locator('.bc-stats').textContent()} · ${under}`);
  if (blinkOnly ? whose.length : !whose.length) fail(blinkOnly ? 'with no gaze, the last card may not say where they looked' : 'the last card does not say whose film it was');
  for (const share of whose[0]?.match(/\d+%/g) ?? []) if (!under.includes(share)) fail(`the last card says ${share}, and the legend does not`);
  if (!(await page.locator('.bc-stats').textContent()).startsWith(`${cuts.length}cut`)) fail('the last card counts the cuts wrongly');
  await shot('screening-over');
  await page.getByRole('button', { name: 'Why it cut where it did' }).click();

  // ---- the notes on it
  await page.waitForSelector('.bc-end h1');
  await sleep(300);
  const heading = await page.locator('.bc-end h1').textContent();
  const tiles = await page.locator('.bc-tile strong').allTextContents();
  console.log(`end screen: "${heading}" · tiles ${tiles.join(' | ')}`);
  if (heading !== 'You directed this film.') fail(`unexpected end-screen heading: ${heading}`);
  if (Number(tiles[0]) !== cuts.length) fail(`the end screen says ${tiles[0]} cuts, the editor made ${cuts.length}`);
  if (Number(tiles[2]) !== blinks.length - 1) fail(`the end screen says ${tiles[2]} blinks; ${blinks.length - 1} were blinks (one closure was long)`);
  // The timeline is a canvas: read it back. Each blink must have its mark at the blink's time,
  // and the colour band under each shot must be that shot's colour.
  const strip = await page.evaluate(({ blinks, cuts }) => {
    const canvas = document.querySelector('.bc-end .bc-strip-canvas');
    const ctx = canvas.getContext('2d');
    const scale = canvas.width / canvas.clientWidth;
    const duration = window.__cuts.state().played;
    const at = (t, y) => [...ctx.getImageData(Math.round((t / duration) * canvas.clientWidth * scale), Math.round(y * scale), 1, 1).data];
    const band = t => at(t, Number(canvas.dataset.bandY));
    const markY = outcome => Number(outcome === 'cut' ? canvas.dataset.cutMarkY : canvas.dataset.otherMarkY);
    const hex = ([r, g, b]) => `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
    // A shot only a few pixels wide on the strip has blink marks over most of it: leave those out.
    const mids = [{ shot: 'master', from: 0, to: cuts[0]?.t ?? duration }, ...cuts.map((cut, i) => ({ shot: cut.shot, from: cut.t, to: cuts[i + 1]?.t ?? duration }))]
      .filter(part => ((part.to - part.from) / duration) * canvas.clientWidth > 10)
      .map(part => ({ shot: part.shot, t: (part.from + part.to) / 2 }));
    return {
      ticks: blinks.map(b => ({ outcome: b.outcome, alpha: at(b.t, markY(b.outcome))[3], light: at(b.t, markY(b.outcome))[0] })),
      bands: mids.map(m => ({ shot: m.shot, t: m.t, colour: hex(band(m.t)) })),
      between: at(mids[0].t, 6)[3],
    };
  }, { blinks, cuts });
  const colours = Object.fromEntries(Object.entries(FAMILY).map(([shot, family]) => [shot, FAMILY_COLOURS[family]]));
  const legend = await page.locator('.bc-legend').textContent();
  if (!/\d+%/.test(legend)) fail('the end screen does not say how much of the cut was of each subject');
  console.log(`  whose film: ${legend.replace(/\s+/g, ' ').trim()}`);
  const missing = strip.ticks.filter(tick => tick.alpha < 90 || tick.light < 200).length;
  const wrong = strip.bands.filter(band => band.colour !== colours[band.shot]).length;
  console.log(`  timeline: ${strip.ticks.length - missing} of ${strip.ticks.length} blink marks found at their times; ${strip.bands.length - wrong} of ${strip.bands.length} shot bands the right colour`);
  if (missing) fail(`${missing} blinks have no mark on the timeline`);
  if (wrong) fail(`${wrong} timeline bands are the wrong colour: ${JSON.stringify(strip.bands.filter(band => band.colour !== colours[band.shot]).slice(0, 3))}; blinks ${JSON.stringify(blinks.map(b => [Number(b.t.toFixed(2)), b.outcome]))}; cuts ${JSON.stringify(cuts.map(c => Number(c.t.toFixed(2))))}`);
  if (strip.between > 40) fail('the timeline has a mark where there was no blink');
  if (!blinkOnly && !(await page.locator('.bc-why li').count())) fail('the end screen does not say why it cut where it did');
  const report = await page.locator('.bc-timings pre').textContent();
  console.log(report.split('\n').slice(0, 6).map(line => `  | ${line}`).join('\n'));
  if (report.split('\n').length !== 8 + blinks.length) fail('the timing report does not have one line per blink');
  await shot('end');
  await page.locator('.bc-end').evaluate(el => el.scrollTo(0, el.scrollHeight));
  await sleep(200);
  await shot('end-lower');

  const notes = await page.locator('.bc-end').textContent();
  if (blinkOnly && /Your eyes chose|You kept coming back|You looked most|look away from/.test(notes)) fail('with no gaze, the notes may not claim that the camera followed the eyes');

  // ---- another go, with more controls, and back again
  await page.getByRole('button', { name: 'Try again with more controls' }).click();
  if (!(await page.locator('.bc-panel').textContent()).includes('see each shot before you take it')) fail('the card does not say what the controls add');
  await sleep(500);
  await shot('briefing-controls');
  await page.getByRole('button', { name: 'Start the film' }).click();
  await sleep(300);
  if (!(await page.locator('.bc-desk').count())) fail('more controls should show the controls');
  await page.getByRole('button', { name: 'End the film here' }).click();
  await page.locator('.bc-end h1').waitFor();
  await page.getByRole('button', { name: 'Try again without the controls' }).click();
  if (!(await page.getByRole('button', { name: 'Repeat the practice' }).count())) fail('the practice should be there to do again');
  await page.getByRole('button', { name: 'Start the film' }).click();
  await sleep(300);
  if (await page.locator('.bc-desk').count()) fail('the controls are still there');
  console.log(await page.locator('.debug-panel').textContent().then(text => text.split('\n').find(line => line.startsWith('cuts')) ?? '(no debug line)'));
}

/** The practice, as a viewer does it: read, look at Pell, blink when the light is on them, read, blink twice. It leads to the card before the film. */
async function practise({ page, shot, sleep, fail, blinkOnly }) {
  const read = () => page.evaluate(() => ({ ...window.__cuts.state(), practice: window.__cuts.practice(), light: window.__cuts.light(), says: document.querySelector('.bc-practice')?.textContent ?? '' }));
  const words = async () => { const box = await page.locator('.bc-practice h2').boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); };
  const began = Date.now();
  await words();
  await sleep(1300);
  // A blink while reading: nothing may happen.
  if (!blinkOnly) {
    await page.keyboard.press('KeyB');
    await sleep(700);
    const s = await read();
    if (s.practice?.step !== 'look' || s.shot !== 'master') fail(`a blink while reading moved the practice to ${s.practice?.step}, on ${s.shot}`);
  }
  // Light words on a dark ground: the page's own text colour is dark, and headings take it unless told otherwise.
  const dark = await page.evaluate(() => [...document.querySelectorAll('.bc-practice h2, .bc-practice p')].filter(el => Math.max(...getComputedStyle(el).color.match(/\d+/g).slice(0, 3).map(Number)) < 180).map(el => el.textContent));
  if (dark.length) fail(`dark words on the dark ground: ${dark.join(' | ')}`);
  await shot('practice-1');
  let took = null;
  if (!blinkOnly) {
    const from = Date.now();
    while (Date.now() - from < 6000) {
      const at = await page.evaluate(() => window.__cuts.lookPoint('a'));
      await page.mouse.move(at.x, at.y);
      await sleep(30);
      const s = await read();
      if (s.practice.found && s.light.strength > 0.6) { took = Date.now() - from; break; }
    }
    if (took === null) fail('the light never came up on Pell');
    await sleep(250);
    await shot('practice-1-lit');
  }
  // Slowly, as people blink on purpose: a natural one is 150 ms, this one is 700.
  await page.keyboard.down('Space');
  await sleep(700);
  await page.keyboard.up('Space');
  await sleep(250);
  let s = await read();
  if (s.shot !== 'medA' || s.practice?.step !== 'back') fail(`the first blink of the practice led to ${s.shot}, step ${s.practice?.step}`);
  if (!s.says.includes('You just made a cut')) fail('the practice does not say that a cut was made');
  await shot('practice-2');
  await words();
  await sleep(1500);
  // Too slow first, as people are, and then a good pair.
  await page.keyboard.press('KeyB');
  await sleep(1000);
  await page.keyboard.press('KeyB');
  await sleep(300);
  s = await read();
  if (s.practice?.hint !== 'twice' || s.shot !== 'medA') fail(`two slow blinks gave the hint ${s.practice?.hint}, on ${s.shot}`);
  await shot('practice-2-hint');
  await sleep(1000);
  await page.keyboard.press('KeyB');
  await sleep(330);
  await page.keyboard.press('KeyB');
  await sleep(350);
  s = await read();
  if (s.shot !== 'master' || s.practice?.step !== 'done') fail(`two quick blinks in the practice led to ${s.shot}, step ${s.practice?.step}`);
  await shot('practice-3');
  await page.waitForFunction(() => window.__cuts.state().phase === 'briefing', null, { timeout: 5000 }).catch(() => fail('the practice did not lead on to the card before the film'));
  if (await page.locator('.bc-practice').count()) fail('the words of the practice are still up');
  console.log(`practice: ${((Date.now() - began) / 1000).toFixed(1)} s with a slow double blink in it${took === null ? '' : `; the light was on Pell ${took} ms after the eyes`}`);
}

async function stills({ page, browser, out, sleep }) {
  // Nothing but the film in the stills.
  await page.addStyleTag({ content: '.debug-panel, .debug-canvas, .badge, .stage-back { display: none !important; }' });
  const { beats, shots } = await page.evaluate(() => ({ beats: window.__cuts.beats, shots: window.__cuts.shots }));
  const rect = (await page.evaluate(() => window.__cuts.state())).rect;
  const clip = { x: rect.x, y: rect.y, width: rect.w, height: rect.h };
  const frame = async (t, name) => {
    await page.evaluate(({ t, name }) => window.__cuts.freeze(t, name), { t, name });
    await sleep(50);
    return (await page.screenshot({ clip })).toString('base64');
  };
  const sheet = async (name, frames, columns, width) => {
    const tab = await browser.newPage({ viewport: { width: columns * (width + 8) + 20, height: 900 } });
    await tab.setContent(`<body style="margin:0;padding:10px;background:#222;display:grid;grid-template-columns:repeat(${columns},${width}px);gap:8px;font:13px system-ui;color:#eee">${
      frames.map(f => `<figure style="margin:0"><img src="data:image/png;base64,${f.data}" width="${width}"><figcaption style="padding:3px 2px">${f.label}</figcaption></figure>`).join('')}</body>`);
    await tab.screenshot({ path: `${out}/directors-cut-${name}.png`, fullPage: true });
    await tab.close();
    console.log(`  ${out}/directors-cut-${name}.png`);
  };
  const spec = process.env.STILLS;
  if (spec.includes('@')) {
    // STILLS=closeA@42,low@55 writes those frames at full size.
    for (const one of spec.split(',')) {
      const [name, t] = one.split('@');
      await page.evaluate(({ t, name }) => window.__cuts.freeze(t, name), { t: Number(t), name });
      await sleep(50);
      await page.screenshot({ path: `${out}/directors-cut-still-${name}-${t.replace('.', '_')}.png`, clip });
      console.log(`  ${out}/directors-cut-still-${name}-${t.replace('.', '_')}.png`);
    }
    return;
  }
  if (spec.startsWith('story')) {
    // STILLS=story or STILLS=story:two: the whole story through one camera, a still per beat.
    const name = spec.split(':')[1] ?? 'master';
    const frames = [];
    for (const beat of beats) frames.push({ label: `${beat.t} s · ${beat.label}`, data: await frame(beat.t, name) });
    for (let i = 0; i * 12 < frames.length; i++) await sheet(`story-${name}-${i + 1}`, frames.slice(i * 12, i * 12 + 12), 3, 620);
    return;
  }
  if (spec.startsWith('strip')) {
    // STILLS=strip:two:15:19:0.2: one camera, a frame every 0.2 s from 15 s to 19 s, to judge movement.
    const [, name = 'two', from = '0', to = '30', step = '0.5'] = spec.split(':');
    const frames = [];
    for (let t = Number(from); t <= Number(to) + 1e-6; t += Number(step)) frames.push({ label: `${t.toFixed(2)} s`, data: await frame(t, name) });
    await sheet(`strip-${name}-${from}`, frames, 5, 372);
    return;
  }
  // STILLS=1, or STILLS=12.5,16.5: one moment through every camera.
  const times = spec === '1' ? [2.2, 5, 8.5, 12.5, 16.5, 18, 24, 28] : spec.split(',').map(Number);
  for (const t of times) {
    const frames = [];
    for (const name of shots) frames.push({ label: `${name} · ${t} s`, data: await frame(t, name) });
    await sheet(`coverage-${String(t).replace('.', '_')}`, frames, 5, 372);
  }
}

/** The camera path with nobody in the picture: calibration fails, and the film is offered with blinks only. */
async function fallback({ page, base, shot, fail }) {
  if (!process.env.FACE_STILL) throw new Error('Set FACE_STILL to a picture with no face in it.');
  await page.goto(`${base}/?fakecam=/__face-still.png&debug=1&nofullscreen=1#/directors-cut`);
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 15000 });
  const setup = await page.locator('.card').textContent();
  if (!setup.includes('follows your eyes')) fail('setup should offer eye tracking first');
  if (setup.includes('Watch with blinks only')) fail('blinks only should not be offered before calibration has been tried');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const wayOn = page.getByRole('button', { name: 'Watch with blinks only' });
  const offered = await wayOn.waitFor({ timeout: 240000 }).then(() => true, () => false);
  console.log(`after calibrating on a picture with no face: "${(await page.locator('.card').textContent()).slice(0, 220)}"`);
  await shot('fallback-offer');
  if (!offered) return fail('a failed calibration did not offer "Watch with blinks only"');
  await wayOn.click();
  await page.waitForFunction(() => window.__cuts, null, { timeout: 15000 }).catch(() => fail('the film did not mount after the fallback'));
  const intro = await page.locator('.bc-intro').textContent();
  console.log(`film intro: "${intro.slice(0, 260)}"`);
  if (!intro.includes('You direct this film by blinking')) fail('the intro should be about blinking alone');
  if (intro.includes('with your eyes.')) fail('the gaze rule should not be stated without gaze');
  if (!intro.includes('Turn on eye tracking')) fail('the intro should offer to try eye tracking again');
  if ((await page.evaluate(() => window.__cuts.state())).gaze) fail('gaze should be off after the fallback');
  await shot('fallback-intro');
}
