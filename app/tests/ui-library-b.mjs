#!/usr/bin/env node
// The Library with 500 books: the keys, the wheel and the letters beside the shelf go through all of them, on whole rows.
import { nav, waitForCondition } from './ui-harness.mjs';
import { runner, ok, open, wrong, title, onTheShelf } from './helpers/library.mjs';

await onTheShelf(async () => {
  const page = await open(500, [1280, 800], { libSort: 'author' });
  await page.locator('.shelf').focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.lib-flap:not([hidden]) .lib-title');
  await runner.check('End, Home and the arrows go through all 500, and the shelf follows', async () => {
    await page.locator('.shelf').focus(); await page.keyboard.press('End'); const last = await title(page); ok(/Zola/.test(await page.locator('.lib-by').innerText()), last);
    await waitForCondition(async () => !(await wrong(page)).length, 'the last book is not brought into sight');
    await page.keyboard.press('ArrowLeft'); ok(await title(page) !== last, 'the arrow did nothing'); await page.keyboard.press('Home');
    await waitForCondition(async () => !(await wrong(page)).length, 'the first book is not brought into sight');
    const at = () => page.locator('.shelf [aria-selected=true]').evaluate((e) => e.getBoundingClientRect().top), before = await at();
    await page.keyboard.press('ArrowDown'); await waitForCondition(async () => await at() > before + 60, 'down did not go down a row');
  });
  await runner.check('at the end of the shelf a smaller window keeps the book you chose in sight, after a letter whose books cannot come to the top', async () => {
    const lost = [];
    for (const [theme, up, tall, less] of [['mordant', 2, 800, 700], ['tacet', 1, 1600, 1150]]) {
      const at = await open(500, [1280, tall], { libSort: 'author' }, '', {}, theme), shelf = at.locator('.shelf');
      const now = () => shelf.evaluate((e) => { const S = e.getBoundingClientRect(), it = e.querySelector('[aria-selected=true]') || e.querySelector('[data-cursor=true]'), r = it && it.getBoundingClientRect(); return { inSight: !!r && r.top > S.top - 2 && r.bottom < S.bottom + 2, atEnd: e.scrollHeight - e.clientHeight - e.scrollTop < 2, top: r && Math.round(r.top - S.top), row: r && Math.round(r.height), shelf: e.clientHeight }; });
      const there = async (what) => { let got; await waitForCondition(async () => { got = await now(); return got.inSight && got.atEnd; }, '').catch(() => { throw new Error(`${theme}, ${what}: ${JSON.stringify(got)}`); }); };
      await shelf.focus(); await at.keyboard.press('End'); await there('the end');
      await at.locator('.lib-index button').last().click(); await there('the last letter');
      await shelf.focus(); for (let i = 0, s; i < up && (s = await now()).top > s.row * 1.4; i++) { await at.keyboard.press('ArrowUp'); await there(`${i + 1} up`); } // as far up as the shelf need not move
      await at.evaluate(() => { window.before = document.querySelector('.shelf')._rows().p; }); await at.setViewportSize({ width: 1280, height: less }); await at.waitForFunction(() => { const r = document.querySelector('.shelf')._rows(); return r && r.p !== window.before; }, null, { timeout: 5000 });
      if (!(await now()).inSight) lost.push(theme); await at.close();
    }
    ok(!lost.length, 'the book you chose is out of sight in ' + lost.join(' and '));
  });
  await runner.check('at the end of the shelf a larger window keeps the book you chose in sight, and a jump leaves no empty shelf', async () => {
    const at = await open(500, [1920, 980], { libSort: 'author' }), set = (height, width = 1920) => at.setViewportSize({ width, height });
    await at.locator('.shelf').focus(); await at.keyboard.press('Enter'); await at.waitForSelector('.lib-flap:not([hidden]) .lib-title');
    const larger = async (height, width) => { await at.evaluate(() => { window.before = document.querySelector('.shelf')._rows().p; }); await set(height, width); await at.waitForFunction(() => { const r = document.querySelector('.shelf')._rows(); return r && r.p !== window.before; }, null, { timeout: 5000 }); };
    const end = async () => { await at.locator('.shelf').focus(); await at.keyboard.press('End'); await waitForCondition(async () => !(await wrong(at)).length, 'the end'); return title(at); };
    let last = await end(); await larger(1080); let bad = await wrong(at); ok(!bad.length && await title(at) === last, 'a hundred higher: ' + bad.join('; '));
    // By its corner: a step, and the next before you have done anything.
    await larger(800, 1280); last = await end(); for (const [h, w] of [[856, 1408], [912, 1536], [968, 1664], [1024, 1792], [1080, 1920]]) await larger(h, w);
    bad = await wrong(at); ok(!bad.length && await title(at) === last, 'larger by its corner: ' + bad.join('; '));
    await at.keyboard.press('Home'); await waitForCondition(async () => !(await wrong(at)).length, 'the beginning');
    const seen = await at.evaluate(() => { const shelf = document.querySelector('.shelf'); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })); const S = shelf.getBoundingClientRect(); return [shelf.scrollTop, [...shelf.querySelectorAll('[role=option]')].filter((b) => { const B = b.getBoundingClientRect(); return B.top > S.top - 3 && B.bottom < S.bottom + 3; }).length]; });
    ok(seen[0] > 1000 && seen[1] > 20, `right after a jump to ${seen[0]} the shelf shows ${seen[1]} books`); await at.close();
  });
  await runner.check('no notch of the wheel is lost, also one that comes while the shelf still glides, and it rests on whole rows', async () => {
    const moving = await open(500, [1280, 800], { libSort: 'author' }); await moving.emulateMedia({ reducedMotion: 'no-preference' }); await moving.locator('.shelf').focus(); await moving.keyboard.press('Home'); await moving.waitForFunction(() => document.querySelector('.shelf').scrollTop < 1);
    const at = () => moving.locator('.shelf').evaluate((e) => [e.scrollTop, e.querySelector('.m-row').getBoundingClientRect().height]); await moving.mouse.move(640, 420);
    for (let i = 0; i < 6; i++) { await moving.mouse.wheel(0, 100); await moving.waitForTimeout(40); }
    // A notch is 100 px. When they come quickly their ways are added up; when there is time to rest between two, each is a row.
    let s = 0, h = 1; await waitForCondition(async () => { [s, h] = await at(); return s > 598 && s < h * 6.02 && Math.abs(s / h - Math.round(s / h)) < .02; }, 'six notches', 15000).catch(() => { throw new Error(`six notches went ${s.toFixed(0)} px, ${(s / h).toFixed(2)} rows`); });
    // Pressed while it glides, it goes on once you let go; and in a window of another size it stands on whole rows again.
    const whole = async () => { [s, h] = await at(); return Math.abs(s / h - Math.round(s / h)) < .02; }, from = s; await moving.mouse.wheel(0, 100); await waitForCondition(async () => (await at())[0] > from + 60, 'a seventh notch');
    await moving.keyboard.down('Control'); await moving.mouse.down(); await moving.mouse.up(); await moving.keyboard.up('Control'); await waitForCondition(async () => await whole() && s > from + 60, 'whole rows after a press');
    for (const height of [720, 1000, 800]) {
      await moving.evaluate(() => { window.before = document.querySelector('.shelf')._rows().p; }); await moving.setViewportSize({ width: 1280, height }); await moving.waitForFunction(() => { const r = document.querySelector('.shelf')._rows(); return r && r.p !== window.before; }, null, { timeout: 5000 });
      await waitForCondition(async () => await whole() && s > h * .5, 'whole rows').catch(() => { throw new Error(`at ${height} it stands ${(s / h).toFixed(2)} rows down`); }); // on a slow machine the last notch still glides
    }
    await moving.close();
  });
  await runner.check('a notch of the wheel that comes while the shelf glides to the next row goes a row further', async () => {
    // Rows of this window are more than two notches tall, so a second, small notch does not pass the first row by itself.
    const moving = await open(500, [1000, 700], { libSort: 'author' }); await moving.emulateMedia({ reducedMotion: 'no-preference' }); await moving.locator('.shelf').focus(); await moving.keyboard.press('Home'); await moving.waitForFunction(() => document.querySelector('.shelf').scrollTop < 1);
    const at = () => moving.locator('.shelf').evaluate((e) => e.scrollTop / e.querySelector('.m-row').getBoundingClientRect().height); await moving.mouse.move(500, 380);
    ok(await moving.locator('.shelf').evaluate((e) => e.querySelector('.m-row').getBoundingClientRect().height > 215), 'the rows are not tall enough to tell');
    await moving.evaluate(() => { const now = performance.now.bind(performance), start = now(); performance.now = () => start + (now() - start) / 8; }); // a glide lasts two seconds, so that the second notch comes early in it
    await moving.mouse.wheel(0, 100); await moving.waitForFunction(() => document.querySelector('.shelf').scrollTop > 104, null, { polling: 'raf' }); // on its way to the next row
    await moving.mouse.wheel(0, 60); // a small notch, as some mice send: alone it does not reach past where the glide was going
    let n = 0; await waitForCondition(async () => { n = await at(); return Math.abs(n - 2) < .05; }, 'two rows', 10000).catch(() => { throw new Error(`two notches went ${n.toFixed(2)} rows`); });
    await moving.close();
  });
  // The page hears of a notch before the shelf has moved by it, and where it is busy by a good while before.
  for (const theme of ['mordant', 'engine']) await runner.check('a notch that comes just as the shelf goes on to a whole row counts too: ' + theme, async () => {
    const p = await open(500, [1280, 800], { libSort: 'author' }, '', {}, theme); await p.emulateMedia({ reducedMotion: 'no-preference' }); await p.waitForFunction(() => document.querySelector('.shelf')._rows?.());
    await p.evaluate(async () => { await document.fonts.ready; const laid = () => document.querySelector('.shelf')._rows()?.p; for (let p = laid(), n = 0; n < 30; n++) { await new Promise((r) => requestAnimationFrame(r)); if (laid() !== p) { p = laid(); n = 0; } } }); // a letter that comes late lays the shelf anew, which ends every way it is on
    const least = await p.evaluate(async () => {
      const now = performance.now.bind(performance), start = now(); performance.now = () => start + (now() - start) / 8; // a glide lasts two seconds, so that a slow machine too has more than one step of it
      const el = document.querySelector('.shelf'), { over, rowH } = el._rows(), goesOn = async () => { const from = el.scrollTop, end = now() + 5000; for (let last = from; now() < end; last = el.scrollTop) { await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); if (el.scrollTop > from + 1 && el.scrollTop > last) return; } }; // until a step has moved it, and before the page is told of that
      el.scrollTop = over + 2.7 * rowH; await goesOn(); // to the third row, which is less than a notch away
      const to = el.scrollTop + 100; el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 })); await goesOn(); el.scrollTop += 100; return to; // heard of; it goes on; and only now has it moved the shelf
    }), at = () => p.evaluate(() => { const el = document.querySelector('.shelf'), { over, rowH } = el._rows(); return [el.scrollTop, (el.scrollTop - over) / rowH]; });
    let s, row; await waitForCondition(async () => { [s, row] = await at(); return s > least - 2 && Math.abs(row - Math.round(row)) < .02; }, 'the notch', 10000).catch(() => { throw new Error(`it stands at ${s.toFixed()} px, ${row.toFixed(2)} rows, and the notch went to ${least.toFixed()}`); });
    await p.close();
  });
  await runner.check('a notch right after the shelf has jumped counts from where it jumped to, and a last word of the browser does not leave it between two rows', async () => {
    const p = await open(500, [1280, 800], { libSort: 'author' }), row = () => p.evaluate(() => { const el = document.querySelector('.shelf'), { over, rowH } = el._rows(); return (el.scrollTop - over) / rowH; }), rests = async (want, why) => { let r; await waitForCondition(async () => Math.abs((r = await row()) - want) < .02, why).catch(() => { throw new Error(`${why}: ${r.toFixed(2)} rows down, not ${want}`); }); };
    await p.locator('.shelf').focus(); await p.keyboard.press('End'); await p.waitForFunction(() => document.querySelector('.shelf').scrollTop > 1500); await p.waitForTimeout(300);
    await p.evaluate(() => { const el = document.querySelector('.shelf'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 })); }); await rests(1, 'a notch after Home');
    await p.evaluate(async () => { const el = document.querySelector('.shelf'), { over, rowH } = el._rows(), end = new Promise((r) => el.addEventListener('scrollend', r, { once: true })); el.scrollTop = over + 2.5 * rowH; await end; el.dispatchEvent(new Event('scroll')); }); await rests(3, 'one more scroll after it stood');
    await p.close();
  });
  await runner.check('a letter beside the shelf goes to its first author, and Page Down to the next', async () => {
    await page.locator('.lib-index button', { hasText: /^M$/ }).click(); ok(/Melville/.test(await page.locator('.lib-by').innerText()), 'not Melville');
    await waitForCondition(async () => !(await wrong(page)).length, 'Melville is not in sight'); ok(await page.locator('.lib-index .on').innerText() === 'M', 'M is not marked');
    await page.keyboard.press('PageDown'); ok(/Nabokov/.test(await page.locator('.lib-by').innerText()), 'not the next letter'); await page.keyboard.press('PageUp'); ok(/Melville/.test(await page.locator('.lib-by').innerText()), 'not back');
  });
  await runner.check('the shelf stands as you left it when you come back, in another theme too, and not in another order', async () => {
    const at = () => page.locator('.shelf').evaluate((e) => Math.round(e.scrollTop)), chosen = () => page.locator('.shelf [aria-selected=true]').getAttribute('id');
    for (const theme of ['mordant', 'another theme']) {
      if (theme !== 'mordant') { await page.waitForTimeout(800); await page.keyboard.press('t'); await page.waitForFunction(() => document.documentElement.dataset.theme !== 'mordant' && document.querySelector('.shelf')?._rows?.()); }
      await page.locator('.lib-index button', { hasText: /^M$/ }).click(); await waitForCondition(async () => !(await wrong(page)).length, theme + ': Melville is not in sight'); const stood = await at(), book = await chosen(); ok(stood > 100, 'M is at the top');
      await page.keyboard.press('Control+,'); await page.waitForSelector('.page.settings'); await page.goBack(); await page.waitForSelector('.shelf [aria-selected=true]'); await page.waitForFunction(() => document.querySelector('.shelf')._rows?.());
      ok(await chosen() === book, 'another book is chosen'); ok(Math.abs(await at() - stood) < 3, `${theme}: it stood at ${stood} and stands at ${await at()}`);
    }
    await nav.libraryOrder(page, 'by title'); await page.waitForFunction(() => document.querySelector('.shelf')?._rows?.()); await waitForCondition(async () => !(await wrong(page)).length, 'in another order the chosen book is out of sight');
  });
  await runner.check('with details open on a large shelf, the wheel scrolls sideways in both directions and vertically without overflowing the shelf', async () => {
    for (const theme of ['mordant', 'proof']) {
      const p = await open(500, [1280, 800], { libSort: 'author' }, '', {}, theme);
      // Click a book near the right edge of the first visible row so details open with horizontal panning.
      const rightId = await p.evaluate(() => {
        const shelf = document.querySelector('.shelf'), S = shelf.getBoundingClientRect();
        const visible = [...shelf.querySelectorAll('[role=option]')].filter(b => {
          const r = b.getBoundingClientRect();
          return r.top >= S.top - 2 && r.bottom <= S.bottom + 2 && r.width > 0 && r.height > 0;
        });
        visible.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
        return visible[0]?.id || '';
      });
      ok(rightId, `${theme}: expected a right-edge book`);
      await p.locator('#' + rightId).click();
      await p.waitForSelector('.lib-flap:not([hidden]) .lib-title');
      await waitForCondition(async () => p.evaluate(() => {
        const shelf = document.querySelector('.shelf'), pan = shelf?.querySelector('.shelf-pan');
        return shelf?.dataset.pan === 'true' && shelf?.dataset.scrolls === 'true' && pan && pan.scrollWidth > pan.clientWidth + 50;
      }), `${theme}: expected horizontal pan on large shelf with details open`);

      const stateOf = () => p.evaluate(() => {
        const shelf = document.querySelector('.shelf'), pan = shelf.querySelector('.shelf-pan');
        const r = shelf.getBoundingClientRect();
        return {
          shelfOverflow: shelf.scrollWidth - shelf.clientWidth,
          scrollTop: shelf.scrollTop,
          scrollLeft: pan.scrollLeft,
          maxLeft: pan.scrollWidth - pan.clientWidth,
          cx: Math.round(r.left + r.width / 2),
          cy: Math.round(r.top + r.height / 2),
        };
      });
      const init = await stateOf();
      ok(init.shelfOverflow <= 1, `${theme}: .shelf itself overflowed horizontally by ${init.shelfOverflow}px`);
      ok(!(await wrong(p)).length, `${theme}: wrong() failed after opening details: ${(await wrong(p)).join('; ')}`);

      // Move pointer over the shelf and scroll sideways left then right by wheel.
      await p.mouse.move(init.cx, init.cy);
      if (init.scrollLeft < 20) {
        await p.mouse.wheel(300, 0);
        await waitForCondition(async () => (await stateOf()).scrollLeft > 20, `${theme}: wheel right did not scroll .shelf-pan`);
      }
      const afterRightStart = await stateOf();
      await p.mouse.wheel(-600, 0);
      await waitForCondition(async () => (await stateOf()).scrollLeft < Math.max(2, afterRightStart.scrollLeft - 40), `${theme}: wheel left did not scroll .shelf-pan back`);
      const atLeft = await stateOf();
      await p.mouse.wheel(600, 0);
      await waitForCondition(async () => (await stateOf()).scrollLeft > atLeft.scrollLeft + 40, `${theme}: wheel right did not scroll .shelf-pan forward`);

      // Vertical wheel must still scroll .shelf while .shelf-pan scrolls sideways.
      const beforeY = (await stateOf()).scrollTop;
      await p.mouse.wheel(0, 240);
      await waitForCondition(async () => (await stateOf()).scrollTop > beforeY + 40, `${theme}: vertical wheel did not scroll .shelf`);
      ok((await stateOf()).shelfOverflow <= 1, `${theme}: .shelf overflowed after wheel scrolling`);
      await p.close();
    }
  });
  await page.close();
});
