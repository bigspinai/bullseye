// Two Ways In, driven in headless Chrome on the default (slow, noisy) simulator.
//
//   pnpm drive two-ways-in
//   TWI_PART=beats,sound pnpm drive two-ways-in     only some parts
//
// opening  The story from its beginning, played with the real mouse and keyboard, on into the night; then skipping it. About 35 s.
// keys    Enter held on Begin skips nothing, Enter in an ending stops at the replay, and without WebGL a note says so. About 25 s.
// glow    Each way in looked at and not, with a picture of both, and with the reading missing: then nothing may glow. About 30 s.
// hud     The bars, the ring and the clock against what the night says: staring closes the ring and drives one back in view,
//         the other bar runs down, nothing rings with the eyes on neither, and the side in danger reddens. About 25 s.
// beats   A picture of the title and every beat, and whether both are there at once. About 30 s.
// steps   Every place of both visitors on one sheet, and how much of the picture each step changes. About 20 s.
// ends    A picture of the morning, both losses, the replay strip and the Gentle setting. About 45 s.
// sound   The loudest moment rendered offline: its peak must stay under -6 dBFS; each tell on its own side.
// pause   The pointer leaves the page: the night must stop, and go on when it returns.
// night   A whole night in real time (0:45), played by a scripted viewer with the real mouse and keyboard.
//         Checks the beats, the frame rate, and that the picture never flashes more than 3 times a second.
// lose    A real-time night lost by staring at the door: about 0:12.
// camera  Only when named: setup, calibration, the opening and the first 10 s of the night on a still photo of a face, with the real
//         model. It needs FACE_STILL=/path/to/photo.png. It proves the wiring, and nothing about how it plays.
// The game runs in real time, so a slow machine fails parts for being slow: below about 40 frames a second the scene lowers its
// own resolution, and "steps" then sees the whole picture change. If the frame rate printed by "night" is low, the browser may be
// drawing in software: on a Mac, DRIVE_BROWSER_ARGS=--use-angle=metal uses the graphics chip. Parts can then run at the same time
// in separate processes. Screenshots go to artifacts/drive/two-ways-in-*.png.
export default async function twoWaysIn({ page, base, out, shot, sleep, fail }) {
  const parts = (process.env.TWI_PART ?? 'opening,keys,glow,hud,beats,steps,ends,sound,pause,night,lose').split(',');
  const open = async (level = 'standard', seed = 7) => {
    await page.goto('about:blank');
    await page.goto(`${base}/?sim=1&debug=1#/two-ways-in`);
    await page.waitForFunction(() => window.__twi?.view(), null, { timeout: 30000 });
    // The debug overlay and the raw gaze dots are not part of the picture.
    await page.addStyleTag({ content: '.debug-canvas,.debug-panel{display:none!important}' });
    await page.mouse.move(720, 400);
    if (level) await page.evaluate(([l, s]) => window.__twi.start(l, s), [level, seed]);
  };
  const read = () => page.evaluate(() => {
    const s = window.__twi.night().snapshot();
    return { ...s, mode: window.__twi.mode(), hud: window.__twi.hud(), lights: window.__twi.view().lights(), away: window.__twi.night().log.looks.length };
  });
  const layout = () => page.evaluate(() => { const { scale, x, y } = window.__twi.view().layout(); return { scale, x, y }; });
  let place;
  const at = async (dx, dy) => { place ??= await layout(); return [place.x + dx * place.scale, place.y + dy * place.scale]; };
  const DOOR = [300, 440];
  const WINDOW = [1260, 350];
  const look = async ([x, y]) => page.mouse.move(...(await at(x, y)));

  // The simulated eyes shut by themselves now and then: a picture of the lids shows nothing.
  const eyesOpen = () => page.waitForFunction(() => Number(document.querySelector('.twi-lids').style.getPropertyValue('--shut')) < 0.03, null, { timeout: 5000 });
  /** A picture with the eyes open: taken again if a blink began meanwhile. */
  const shotOpen = async name => {
    const shut = () => page.evaluate(() => window.__twi.night().log.blinks.length + (window.__twi.night().snapshot().shut ? 0.5 : 0));
    for (let i = 0; i < 4; i++) {
      await eyesOpen();
      const before = await shut();
      await shot(name);
      if (before === (await shut())) return;
    }
  };
  const still = async (name, t, door, window, where, wait = 900) => {
    await look(where);
    await sleep(500);
    await page.evaluate(a => window.__twi.stage(...a), [t, door, window]);
    await sleep(wait);
    await eyesOpen();
    await shot(name);
  };

  /** Notes the brightness of the picture about 20 times a second, for the flash check. */
  const brightness = () => page.evaluateHandle(() => {
    const out = [];
    const small = document.createElement('canvas');
    small.width = 24;
    small.height = 14;
    const g = small.getContext('2d', { willReadFrequently: true });
    const read = () => {
      const canvas = document.querySelector('.twi-canvas');
      if (canvas) {
        g.drawImage(canvas, 0, 0, 24, 14);
        const d = g.getImageData(0, 0, 24, 14).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
        out.push([performance.now(), sum / (24 * 14)]);
      }
      requestAnimationFrame(() => setTimeout(read, 40));
    };
    requestAnimationFrame(read);
    return out;
  });
  const flashes = lum => {
    // A flash is a pair of opposite changes of a tenth of full brightness or more. The worst second counts.
    const swings = [];
    let anchor = lum[0]?.[1] ?? 0, direction = 0;
    for (const [t, v] of lum) {
      if (direction >= 0 && v > anchor) anchor = v;
      else if (direction <= 0 && v < anchor) anchor = v;
      if (Math.abs(v - anchor) >= 0.1) { direction = Math.sign(v - anchor); anchor = v; swings.push(t); }
    }
    let worst = 0;
    for (const t of swings) worst = Math.max(worst, swings.filter(u => u >= t && u < t + 1000).length / 2);
    return worst;
  };
  const beginStory = async () => {
    await open(null);
    await page.getByRole('button', { name: 'Begin' }).click();
    await page.waitForFunction(() => window.__twi.mode() === 'opening', null, { timeout: 15000 });
  };
  const MIDDLE = [800, 500];

  if (parts.includes('opening')) {
    await beginStory();
    const lum = await brightness();
    // Every frame, across the change from the opening to the night: nobody may jump and the light may not dip.
    await page.evaluate(() => {
      const seam = (window.__seam = { last: null, first: null, fade: 1, words: [] });
      const each = () => {
        const mode = window.__twi.mode();
        const s = window.__twi.night().snapshot();
        const now = [s.door.place, s.window.place];
        if (mode === 'opening') seam.last = now;
        if (mode === 'night') { seam.first ??= now; seam.fade = Math.min(seam.fade, window.__twi.view().lights().fade); }
        const line = window.__twi.words();
        if (line && line !== seam.words[seam.words.length - 1]) seam.words.push(line);
        requestAnimationFrame(each);
      };
      each();
    });
    const from = Date.now();
    const where = { door: DOOR, window: WINDOW, stare: DOOR, another: WINDOW };
    let name = '';
    for (;;) {
      const p = await page.evaluate(() => ({ name: window.__twi.moment(), line: window.__twi.words(), mode: window.__twi.mode(), places: [window.__twi.night().snapshot().door.place, window.__twi.night().snapshot().window.place] }));
      if (p.mode !== 'opening') break;
      if (p.name && p.name !== name) {
        name = p.name;
        console.log(`${((Date.now() - from) / 1000).toFixed(1).padStart(5)} s  door ${p.places[0]} window ${p.places[1]}  ${p.line}`);
        // Reading the line, then looking.
        await sleep(name === 'door' ? 900 : 500);
        await look(where[name]);
        await sleep(name === 'stare' ? 900 : 450);
        await shotOpen(`opening-${Object.keys(where).indexOf(name) + 1}-${name}`);
      }
      await sleep(40);
    }
    const seconds = (Date.now() - from) / 1000;
    console.log(`the night begins after ${seconds.toFixed(1)} s`);
    if (seconds > 15) fail('the opening took too long');
    await sleep(700);
    await shotOpen('opening-5-goal');
    await look(DOOR);
    await sleep(1900);
    await page.keyboard.press('Space', { delay: 150 });
    await sleep(450);
    await shotOpen('opening-6-blinked');
    await sleep(1500);
    const seam = await page.evaluate(() => window.__seam);
    console.log(`from the opening to the night: places ${seam.last} then ${seam.first}, darkest ${seam.fade.toFixed(2)} of full light`);
    console.log(`all that was said: ${seam.words.join(' | ')}`);
    if (Math.abs(seam.last[0] - seam.first[0]) > 1 || Math.abs(seam.last[1] - seam.first[1]) > 1) fail('someone jumped between the opening and the night');
    if (seam.fade < 0.95) fail('the light went down between the opening and the night');
    const worst = flashes(await lum.jsonValue());
    console.log(`flashes in the worst second of the opening: ${worst}`);
    if (worst > 3) fail('more than 3 flashes in a second');
    await page.keyboard.press('Escape');
    await sleep(300);
    await shot('opening-title-after');
    // Three ways past it: the button, Enter, and the title itself.
    for (const how of ['button', 'Enter', 'title']) {
      if (how === 'title') await page.getByRole('button', { name: 'Start the night' }).click();
      else {
        await page.getByRole('button', { name: 'From the beginning' }).click();
        await page.waitForFunction(() => window.__twi.mode() === 'opening', null, { timeout: 5000 });
        await sleep(400);
        if (how === 'button') await page.getByRole('button', { name: 'Skip to the night' }).click();
        else await page.keyboard.press('Enter');
      }
      await page.waitForFunction(() => window.__twi.mode() === 'night', null, { timeout: 5000 }).catch(() => fail(`${how} did not start the night`));
      await page.keyboard.press('Escape');
      await sleep(200);
    }
  }

  if (parts.includes('keys')) {
    const mode = () => page.evaluate(() => window.__twi.mode());
    await open(null);
    await page.getByRole('button', { name: 'Begin', exact: true }).focus();
    // A second press without a release arrives as a repeat, as a held key does.
    for (let i = 0; i < 25; i++) {
      await page.keyboard.down('Enter');
      await sleep(60);
    }
    await page.waitForFunction(() => window.__twi.mode() !== 'title', null, { timeout: 10000 });
    for (let i = 0; i < 8; i++) {
      await page.keyboard.down('Enter');
      await sleep(60);
    }
    if ((await mode()) !== 'opening') fail(`Enter held on Begin went on to "${await mode()}"`);
    await page.keyboard.up('Enter');

    await open('standard', 8);
    await sleep(800);
    await look([800, 420]);
    await page.evaluate(() => window.__twi.stage(30, 20, 5));
    await page.waitForFunction(() => window.__twi.mode() === 'lost', null, { timeout: 15000 });
    await sleep(2400);
    await page.keyboard.press('Enter');
    await sleep(1200);
    if ((await mode()) !== 'replay') fail(`Enter in the ending went on to "${await mode()}"`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__twi.mode() === 'night', null, { timeout: 5000 }).catch(() => fail('Enter on "Another night" did not start one'));

    const without = await page.context().browser().newPage();
    await without.addInitScript(() => {
      for (const canvas of [HTMLCanvasElement, OffscreenCanvas]) {
        const real = canvas.prototype.getContext;
        canvas.prototype.getContext = function (kind, ...rest) { return /webgl/.test(kind) ? null : real.call(this, kind, ...rest); };
      }
    });
    await without.goto(`${base}/?sim=1#/two-ways-in`);
    await without.getByText('It is drawn with WebGL').waitFor({ timeout: 15000 }).catch(() => fail('nothing says that WebGL is missing'));
    await without.close();
  }

  if (parts.includes('glow')) {
    const lights = () => page.evaluate(() => { const { door, window: pane } = window.__twi.view().lights(); return { door, window: pane }; });
    const lit = (side, on) => page.waitForFunction(([side, on]) => { const v = window.__twi.view().lights()[side]; return on ? v > 0.9 : v < 0.03; }, [side, on], { timeout: 4000 }).then(() => true, () => false);
    /** Mean brightness of a box of the picture as it is on screen, 0 to 255. */
    const bright = async ([dx, dy, w, h]) => {
      const { scale, x, y } = await layout();
      const png = (await page.screenshot({ clip: { x: x + dx * scale, y: y + dy * scale, width: w * scale, height: h * scale } })).toString('base64');
      return page.evaluate(async src => {
        const i = new Image();
        i.src = src;
        await i.decode();
        const c = document.createElement('canvas');
        c.width = i.width; c.height = i.height;
        const g = c.getContext('2d');
        g.drawImage(i, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let sum = 0;
        for (let k = 0; k < d.length; k += 4) sum += 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];
        return sum / (d.length / 4);
      }, `data:image/png;base64,${png}`);
    };
    const BOX = { door: [130, 130, 340, 640], window: [1050, 120, 420, 460] };
    for (const [side, spot] of [['door', DOOR], ['window', WINDOW]]) {
      await beginStory();
      await look(MIDDLE);
      await page.waitForFunction(() => window.__twi.view().lights().fade > 0.99, null, { timeout: 5000 });
      await sleep(500);
      const none = await lights();
      if (none.door > 0.03 || none.window > 0.03) fail(`something glows while the eyes are on neither: ${JSON.stringify(none)}`);
      await eyesOpen();
      const off = await bright(BOX[side]);
      await shot(`glow-${side}-off`);
      await look(spot);
      if (!await lit(side, true)) fail(`the ${side} does not glow while it is looked at`);
      await eyesOpen();
      const on = await bright(BOX[side]);
      await shot(`glow-${side}-on`);
      const other = side === 'door' ? 'window' : 'door';
      if ((await lights())[other] > 0.03) fail(`the ${other} glows too`);
      console.log(`${side.padEnd(7)} brightness of the way in: ${off.toFixed(1)} not looked at, ${on.toFixed(1)} looked at`);
      if (on < off * 1.25) fail(`the glow of the ${side} can hardly be seen`);
      // No reading, no glow: the eyes shut, and then the viewer gone.
      await look(spot);
      await lit(side, true);
      await page.keyboard.down('Space');
      if (!await lit(side, false)) fail(`the ${side} glows on while the eyes are shut`);
      await page.keyboard.up('Space');
      await look(spot.map(v => v + 4));
      if (!await lit(side, true)) fail(`the ${side} does not glow again after a blink`);
      await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseleave')));
      const gone = Date.now();
      if (!await lit(side, false)) fail(`the ${side} glows on with nobody there`);
      else console.log(`${side.padEnd(7)} dark ${Date.now() - gone} ms after the readings stopped`);
      await shot(`glow-${side}-no-reading`);
    }
    // The night keeps to the same rule.
    await open('standard', 7);
    await look(DOOR);
    if (!await lit('door', true)) fail('the door does not glow while it is looked at in the night');
  }

  if (parts.includes('hud')) {
    await open('standard', 7);
    await look(MIDDLE);
    await sleep(1800);
    const neither = await read();
    if (neither.hud.door.ring || neither.hud.window.ring) fail('a ring shows while the eyes are on neither');
    await page.evaluate(() => window.__twi.stage(6, 13, 9));
    await look(DOOR);
    // Every frame: what the bars say must be what the night says, and nobody watched may come nearer.
    await page.evaluate(() => {
      const seen = (window.__seen = { off: 0, ring: 0, driven: 0, nearer: 0, low: 1, blinks: 0 });
      let last = null;
      const each = () => {
        const n = window.__twi.night(), s = n.snapshot(), hud = window.__twi.hud();
        if (window.__twi.mode() !== 'night') return;
        for (const side of ['door', 'window']) seen.off = Math.max(seen.off, Math.abs(hud[side].bar - s[side].left));
        seen.ring = Math.max(seen.ring, hud.door.ring);
        seen.low = Math.min(seen.low, hud.window.bar);
        if (last && s.watching === 'door' && last.watching === 'door') {
          if (s.door.place < last.door.place) seen.driven++;
          if (s.door.place > last.door.place && n.log.blinks.length === last.blinks) seen.nearer++;
        }
        last = { ...s, blinks: n.log.blinks.length };
        requestAnimationFrame(each);
      };
      each();
    });
    const began = Date.now();
    await page.waitForFunction(() => window.__twi.night().snapshot().door.charge > 0.55, null, { timeout: 6000 }).catch(() => fail('the ring does not fill'));
    await shotOpen('hud-ring');
    await page.waitForFunction(() => window.__twi.night().snapshot().door.driven, null, { timeout: 6000 }).catch(() => fail('nobody was driven back'));
    console.log(`stared until the ring closed: ${Date.now() - began} ms from the mouse moving`);
    await sleep(160);
    await shot('hud-driven');
    await sleep(900);
    const seen = await page.evaluate(() => window.__seen);
    console.log(`while staring at the door: ${JSON.stringify(seen)}`);
    if (seen.off > 0.06) fail('a bar does not show what the night says');
    if (seen.ring < 0.9) fail('the ring never nearly closed on screen');
    if (seen.driven < 2) fail('it did not fall back in view');
    if (seen.nearer) fail('someone being watched came nearer without a blink');
    // The window has been left alone, and nearly runs out.
    await page.evaluate(() => window.__twi.stage(9, 6, 18));
    await look(DOOR);
    await page.waitForFunction(() => window.__twi.hud().window.alarm > 0.5, null, { timeout: 5000 }).catch(() => fail('the side in danger does not redden'));
    await shotOpen('hud-alarm');
    if ((await read()).hud.door.alarm > 0.05) fail('the safe side reddens too');
    await page.evaluate(() => window.__twi.stage(20, 12, 18));
    await sleep(1600);
    await shotOpen('hud-dark');
    const clock = await read();
    if (Math.abs(Number(clock.hud.clock) - (45 - clock.t)) > 1.2) fail(`the clock says ${clock.hud.clock} at ${clock.t.toFixed(1)} s`);
  }

  if (parts.includes('beats')) {
    await open(null);
    await shot('0-title');
    // Bringing something into view must never shift the scene itself.
    const shifted = await page.evaluate(() => {
      const root = document.querySelector('.twi');
      root.scrollTop = 200;
      document.querySelector('.twi-lids i:last-child').scrollIntoView();
      return root.scrollTop || document.scrollingElement.scrollTop || document.querySelector('.twi-canvas').getBoundingClientRect().top;
    });
    if (shifted) fail(`the scene can be scrolled out of place by ${shifted} px`);
    await page.evaluate(() => window.__twi.start('standard', 7));
    await sleep(1500);
    const first = await read();
    if (!first.door.here || first.lights.fade < 0.8) fail('nobody to be seen in the corridor after 1.5 s');
    await shot('1-after-1.5-s');
    await look(DOOR);
    await sleep(1500);
    if (!(await read()).window.here) fail('nobody at the window after 3 s');
    await shot('1-after-3-s');
    await still('2-both-far', 8, 6, 5, [800, 300]);
    await still('3-both-half', 11, 9, 9, [800, 300]);
    await still('3-both-near', 13, 13, 14, [800, 300]);
    await still('3-both-edge', 14, 18, 18, [780, 300]);
    await still('4-dark-door', 18, 14, 12, DOOR, 1300);
    await still('4-dark-window', 21, 18, 18, WINDOW, 1300);
    await still('4-dark-both-edge', 24, 19, 19, DOOR, 1300);
    await still('4-dark-middle', 27, 13, 13, [800, 500], 1300);
    await still('5-dawn-early', 35, 18, 18, DOOR);
    await still('5-dawn-late', 42, 18, 18, WINDOW);
  }

  if (parts.includes('ends')) {
    await open('standard', 7);
    await sleep(800);
    await page.evaluate(() => window.__twi.stage(44.3, 10, 10));
    await page.waitForFunction(() => window.__twi.mode() === 'survived', null, { timeout: 5000 });
    await sleep(9200);
    await shot('6-morning');
    await sleep(3500);
    await shot('6-morning-door');
    for (const [side, door, window] of [['door', 20, 5], ['window', 5, 20]]) {
      await open('standard', 8);
      await sleep(800);
      await look([800, 420]);
      await page.evaluate(a => window.__twi.stage(...a), [30, door, window]);
      await page.waitForFunction(() => window.__twi.mode() === 'lost', null, { timeout: 15000 });
      await sleep(330);
      await shot(`7-lost-${side}-in`);
      await sleep(3500);
      await shot(`7-lost-${side}-eyes`);
    }
    await page.waitForFunction(() => window.__twi.mode() === 'replay', null, { timeout: 15000 });
    await sleep(500);
    await shot('8-replay-short');
    await open('gentle', 9);
    await sleep(500);
    await still('9-gentle', 8, 18, 18, [780, 300]);
  }

  if (parts.includes('steps')) {
    // Every place side by side, as drawn: the doorway in the top rows, the window below.
    await open('standard', 7);
    await look([800, 300]);
    await page.waitForFunction(() => window.__twi.view().lights().fade > 0.99, null, { timeout: 20000 });
    const { scale, x, y } = await layout();
    const clips = [];
    await page.evaluate(([x, y, scale]) => {
      // The share of a way in that looks different, by more than a twentieth of full brightness, from one place to the next.
      const c = document.createElement('canvas');
      const g = c.getContext('2d', { willReadFrequently: true });
      window.__cut = ([dx, dy, w, h]) => {
        const from = document.querySelector('.twi-canvas');
        const k = from.width / from.getBoundingClientRect().width;
        c.width = w / 2; c.height = h / 2;
        g.drawImage(from, (x + dx * scale) * k, (y + dy * scale) * k, w * scale * k, h * scale * k, 0, 0, w / 2, h / 2);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        return Array.from({ length: d.length / 4 }, (_, i) => 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]);
      };
    }, [x, y, scale]);
    const grab = rect => page.evaluate(r => new Promise(done => requestAnimationFrame(() => done(window.__cut(r)))), rect);
    const differ = (a, b) => (100 * a.filter((v, i) => Math.abs(v - b[i]) > 13).length) / a.length;
    const seen = { door: [], window: [], rain: [] };
    let before = null;
    for (let place = 0; place <= 20; place++) {
      // Nobody is being watched, so they move by themselves, and the eyes may shut: try again until neither happened.
      let now;
      for (;;) {
        await eyesOpen();
        await page.evaluate(p => window.__twi.stage(5, p, p), place);
        await sleep(60);
        now = { door: await grab([150, 150, 300, 620]), window: await grab([1070, 140, 380, 420]) };
        const s = await read();
        if (s.door.place === place && s.window.place === place && !s.shut) break;
      }
      if (before) for (const side of ['door', 'window']) seen[side].push(differ(before[side], now[side]));
      if (place === 0) seen.rain.push(differ(now.window, await grab([1070, 140, 380, 420])));
      before = now;
      await page.evaluate(p => window.__twi.stage(5, p, p), place);
      await eyesOpen();
      const cut = async ([dx, dy, w, h]) => (await page.screenshot({ clip: { x: x + dx * scale, y: y + dy * scale, width: w * scale, height: h * scale } })).toString('base64');
      clips.push([place, await cut([110, 110, 420, 690]), await cut([1040, 110, 440, 500])]);
    }
    for (const side of ['door', 'window']) console.log(`${side.padEnd(7)} share of the picture changed by each step: ${seen[side].map(v => `${v.toFixed(1)}%`).join(' ')}`);
    for (const side of ['door', 'window']) {
      const v = seen[side];
      v.forEach((x, i) => {
        if (x < 1) fail(`${side}: the step to place ${i + 1} can hardly be seen`);
        const near = Math.max(v[i - 1] ?? 0, v[i + 1] ?? 0);
        if (x > 2.6 * near) fail(`${side}: the step to place ${i + 1} changes ${x.toFixed(0)}% of the picture, its neighbours ${near.toFixed(0)}%`);
      });
    }
    console.log(`rain alone changes ${seen.rain[0].toFixed(1)}% of the window`);
    await page.setContent(`<body style="margin:0;background:#333;color:#fff;font:12px sans-serif">${[1, 2].map(i => `<div style="display:grid;grid-template-columns:repeat(11,1fr);gap:3px">${clips.map(c => `<div>${c[0]}<img style="width:100%;display:block" src="data:image/png;base64,${c[i]}"></div>`).join('')}</div>`).join('')}</body>`);
    await page.screenshot({ path: `${out}/two-ways-in-steps.png`, fullPage: true });
  }

  if (parts.includes('sound')) {
    await open(null);
    const loud = await page.evaluate(async () => ({
      standard: await window.__twi.measureLoudest('standard'), dread: await window.__twi.measureLoudest('dread'),
      gentle: await window.__twi.measureLoudest('gentle'), sides: await window.__twi.measureSides(),
    }));
    for (const level of ['standard', 'dread', 'gentle']) {
      const l = loud[level];
      console.log(`${level.padEnd(8)} loudest moment: peak ${l.peakDb.toFixed(2)} dBFS, loudest tenth of a second ${l.rmsDb.toFixed(1)} dBFS`);
      if (l.peakDb > -6) fail(`${level} peaks above -6 dBFS`);
      if (l.peakDb < -40) fail(`${level} is as good as silent`);
    }
    for (const side of ['door', 'window']) console.log(`${side.padEnd(8)} left ${loud.sides[side].left.toFixed(1)} dB, right ${loud.sides[side].right.toFixed(1)} dB`);
    if (loud.sides.door.left <= loud.sides.door.right + 2) fail('the doorway does not sound from the left');
    if (Math.abs(Math.max(loud.sides.door.left, loud.sides.door.right) - Math.max(loud.sides.window.left, loud.sides.window.right)) > 6) fail('one side is much louder than the other');
    if (loud.sides.window.right <= loud.sides.window.left + 2) fail('the window does not sound from the right');
  }

  if (parts.includes('pause')) {
    await open('standard', 11);
    await sleep(1200);
    await page.evaluate(() => window.__twi.stage(8, 9, 9));
    await look(DOOR);
    await sleep(1500);
    const before = await read();
    // Playwright cannot move the mouse off the page, so say what the browser would say.
    await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseleave')));
    const from = Date.now();
    await page.waitForFunction(() => window.__twi.night().snapshot().lost, null, { timeout: 5000 }).catch(() => fail('it did not pause'));
    console.log(`paused ${Date.now() - from} ms after the pointer left (4 readings a second here; the 300 ms promise is for a camera, and tested there)`);
    await sleep(700);
    const paused = await read();
    await shot('pause');
    await sleep(2500);
    const still = await read();
    if (still.t !== paused.t || still.window.place !== paused.window.place) fail('the night went on while paused');
    if (paused.window.place > before.window.place + 1) fail(`it gained ${paused.window.place - before.window.place} places on the way out`);
    await look(DOOR);
    await page.waitForFunction(() => !window.__twi.night().snapshot().lost, null, { timeout: 5000 }).catch(() => fail('it did not go on'));
    console.log(`paused at ${paused.t.toFixed(1)} s, went on after the pointer came back`);
  }

  /** Plays in real time until the night ends. `decide` returns where to look. */
  const play = async (decide, onSecond) => {
    let where = null;
    let lastSecond = -1;
    const samples = [];
    const lum = await brightness();
    for (;;) {
      const s = await read();
      if (s.mode !== 'night') break;
      const next = decide(s, where);
      if (next !== where) {
        where = next;
        await look(where === 'door' ? DOOR : WINDOW);
      } else await look((where === 'door' ? DOOR : WINDOW).map(v => v + (Math.random() - 0.5) * 8));
      samples.push(s.lights.fps);
      if (Math.floor(s.t) !== lastSecond) {
        lastSecond = Math.floor(s.t);
        await onSecond?.(lastSecond, s);
      }
      await sleep(60);
    }
    return { fps: samples.slice(20), lum: await lum.jsonValue() };
  };
  const report = (name, { fps, lum }) => {
    const sorted = [...fps].sort((a, b) => a - b);
    console.log(`${name}: frames a second, middle ${sorted[sorted.length >> 1]?.toFixed(0)}, worst ${sorted[0]?.toFixed(0)}; brightness read ${lum.length} times, flashes in the worst second: ${flashes(lum)}`);
    if (!lum.some(([, v]) => v > 0.01)) fail('the brightness check read a black picture throughout: it proves nothing');
    if (flashes(lum) > 3) fail('more than 3 flashes in a second');
  };

  if (parts.includes('night')) {
    await open('standard', 21);
    const closeness = v => (v.here ? v.place + 1 : 0);
    let changed = 0;
    // Holds each look until its ring has closed, goes to whichever is nearer, and answers one that turns bold.
    const result = await play((s, where) => {
      if (s.t < 1) return 'door';
      if (!s.window.here) return 'door';
      if (!where) return 'door';
      const other = where === 'door' ? 'window' : 'door';
      const stayed = Date.now() - changed;
      const go = (s[other].bold && stayed > 500 && s[where].charge < 0.5) || (stayed > 900 && s[where].charge < 0.1 && !s[where].driven && closeness(s[other]) > closeness(s[where]));
      if (go) changed = Date.now();
      return go ? other : where;
    }, async (second, s) => {
      if ([1, 3, 7, 11, 14, 20, 27, 35, 43].includes(second)) await shot(`night-${String(second).padStart(3, '0')}`);
      if (second % 10 === 0) console.log(`${String(second).padStart(4)} s  ${s.beat.padEnd(9)} door ${String(s.door.place).padStart(2)} window ${String(s.window.place).padStart(2)}  blinks so far ${await page.evaluate(() => window.__twi.night().log.blinks.length)}`);
    });
    const end = await read();
    console.log(`ended: ${JSON.stringify(end.outcome)}`);
    report('a whole night', result);
    await page.waitForFunction(() => window.__twi.mode() === 'replay', null, { timeout: 25000 });
    await sleep(500);
    await page.locator('.twi-strip').hover();
    await shot('night-replay');
    console.log((await page.locator('.twi-card').innerText()).split('\n').filter(Boolean).slice(0, 2).join(' | '));
    if (end.t < 15) fail('the night was over almost at once');
  }

  if (parts.includes('lose')) {
    await open('standard', 5);
    const result = await play(() => 'door');
    const end = await read();
    console.log(`staring at the door: ${JSON.stringify(end.outcome)}`);
    report('staring', result);
    if (end.outcome?.kind !== 'lost' || end.outcome.side !== 'window') fail('staring at the door should lose to the window');
    await page.waitForFunction(() => window.__twi.mode() === 'replay', null, { timeout: 15000 });
    await sleep(500);
    await shot('lose-replay');
    await page.getByRole('button', { name: 'Another night' }).click();
    await page.waitForFunction(() => window.__twi.mode() === 'night', null, { timeout: 15000 });
    await page.keyboard.press('Escape');
    await sleep(300);
    if ((await read()).mode !== 'title') fail('Esc did not stop the night');
  }

  if (parts.includes('camera')) {
    if (!process.env.FACE_STILL && !process.env.BULLSEYE_ASTRONAUT) return fail('Set FACE_STILL to a face photo.');
    await page.goto(`${base}/?fakecam=/__face-still.png&debug=1&nofullscreen=1#/two-ways-in`);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).waitFor({ timeout: 180000 });
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.waitForFunction(() => window.__twi?.view(), null, { timeout: 30000 });
    await sleep(500);
    await shot('camera-title');
    await page.getByRole('button', { name: 'Begin' }).click();
    await page.waitForFunction(() => window.__twi.mode() === 'opening', null, { timeout: 15000 });
    await sleep(3000);
    await shot('camera-opening');
    await page.waitForFunction(() => window.__twi.mode() === 'night', null, { timeout: 45000 });
    await sleep(10000);
    await shot('camera-night');
    const s = await read();
    if (await page.locator('.twi-strain').isVisible()) fail('the simulator pill shows on the camera path');
    console.log(`after the opening and 10 s: night at ${s.t.toFixed(1)} s, lost ${s.lost}, watching ${s.watching}, ${s.lights.fps.toFixed(0)} frames a second`);
    console.log(await page.locator('.debug-panel').innerText());
    if (s.t < 5) fail('the night did not run');
  }
}
