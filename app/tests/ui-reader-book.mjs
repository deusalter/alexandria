// Open book mode in the Reader: discoverable Pages toggle (scrolling stays default), classical book
// proportions, unified paper ground in every theme, progress-reflecting page stacks, and focus visibility.
import { openReader, equal, ok, keepsNothing } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await check('scrolling stays the default; Pages button and P key open and close the open book', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, init: keepsNothing });
  ok(await p.locator('.book.scrolled').count() >= 1 && await p.locator('.book.turned').count() === 0, 'starts in scrolled mode by default');
  const btn = p.locator('.read-foot button', { hasText: 'Pages' });
  equal(await btn.count(), 1, 'Pages button is visible in the Reader footer');
  equal(await btn.getAttribute('aria-pressed'), 'false', 'Pages starts unpressed');
  ok(await p.locator('.leaf-bed:not([hidden])').count() === 0, 'open book bed is hidden while scrolling');

  await btn.click();
  await p.waitForSelector('.book.turned.spread');
  equal(await btn.getAttribute('aria-pressed'), 'true', 'Pages button shows pressed state');
  ok(await p.locator('.leaf-bed.spread:not([hidden])').count() === 1, 'open book bed appears for facing pages');

  // Keyboard P toggles back to scrolling without leaving the chapter.
  await p.keyboard.press('p');
  await p.waitForSelector('.book.scrolled');
  equal(await btn.getAttribute('aria-pressed'), 'false', 'P returns to scrolling');
  ok(await p.locator('.leaf-bed:not([hidden])').count() === 0, 'open book bed hides when scrolling resumes');
});

await check('classical book margins: more outside than inside the fold, more below than above, and one ground', async () => {
  for (const [theme, light] of [['mordant', 'day'], ['legenda', 'night']]) {
    const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: `?theme=${theme}&light=${light}`, init: keepsNothing });
    await p.click('.read-foot button:text-is("Pages")');
    await p.waitForSelector('.book.turned.spread');
    await p.waitForSelector('.leaf-bed.spread:not([hidden])');
    const m = await p.evaluate(() => {
      const f = AX.state.page.flow, g = f.geo;
      const bed = document.querySelector('.leaf-bed').getBoundingClientRect();
      const col = f.active.col.getBoundingClientRect();
      const rightMargin = f.active.right.getBoundingClientRect();
      const colBg = getComputedStyle(f.active.col).backgroundColor;
      return {
        outerLeft: col.left - bed.left,
        outerRight: bed.right - col.right,
        innerHalf: g.fold / 2,
        head: col.top - bed.top,
        foot: bed.bottom - col.bottom,
        marginClear: rightMargin.left - bed.right,
        colBg,
      };
    });
    ok(m.outerLeft > m.innerHalf + 10, `${theme}/${light}: outer left (${m.outerLeft}) wider than inside fold (${m.innerHalf})`);
    ok(m.outerRight > m.innerHalf + 10, `${theme}/${light}: outer right (${m.outerRight}) wider than inside fold (${m.innerHalf})`);
    ok(m.foot > m.head + 8, `${theme}/${light}: foot margin (${m.foot}) deeper than head (${m.head})`);
    ok(m.marginClear >= 10, `${theme}/${light}: right margin sits outside the book sheet (${m.marginClear}px)`);
    equal(m.colBg, 'rgba(0, 0, 0, 0)', `${theme}/${light}: column is transparent over the single sheet ground`);
  }
});

await check('fore-edge page stacks reflect book progress: thin left at start, thin right at end', async () => {
  const p = await t.page('#reader/t-moby-dick-1', { w: 1920, h: 1080, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  const stacks = () => p.evaluate(() => {
    const l = document.querySelector('.leaf-stack.left');
    const r = document.querySelector('.leaf-stack.right');
    return { l: l.hidden ? 0 : l.getBoundingClientRect().width, r: r.hidden ? 0 : r.getBoundingClientRect().width };
  });
  const start = await stacks();
  ok(start.l <= 2 && start.r >= 10, `at book start: left stack thin (${start.l}), right stack thick (${start.r})`);

  // Jump to the last chapter and its last sheet.
  const lastId = await p.evaluate(() => AX.state.page.flow.order.at(-1));
  await p.evaluate((id) => AX.state.page.flow.go(id), lastId);
  await p.waitForFunction((id) => AX.state.page.flow.active?.id === id, lastId);
  await p.keyboard.press('End');
  await p.waitForTimeout(100);
  const end = await stacks();
  ok(end.l >= 10 && end.r <= 2, `at book end: left stack thick (${end.l}), right stack thin (${end.r})`);
});

await check('narrow window shows a single page with spine fold and only the trailing stack', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1280, h: 800, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned:not(.spread)');
  const single = await p.evaluate(() => {
    const bed = document.querySelector('.leaf-bed');
    const l = bed.querySelector('.leaf-stack.left');
    const r = bed.querySelector('.leaf-stack.right');
    return { cls: bed.classList.contains('single'), lHidden: l.hidden, rHidden: r.hidden };
  });
  ok(single.cls, 'single-page bed class is active at 1280x800');
  ok(single.lHidden, 'left stack is hidden in single-page LTR mode');
  ok(!single.rHidden, 'right stack is visible in single-page LTR mode');
});

await check('onFocus brings an off-sheet focused element into sight even when scrollLeft did not move', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  const moved = await p.evaluate(async () => {
    const f = AX.state.page.flow, P = f.active;
    const far = [...P.col.querySelectorAll('.blk')].find((el) => !P.seen(el));
    if (!far) return false;
    far.tabIndex = -1;
    far.focus({ preventScroll: true });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return P.seen(far);
  });
  ok(moved, 'focusing an out-of-sight block opens its sheet');
});

await t.finish();
