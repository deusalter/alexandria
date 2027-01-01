// A press that finishes or closes something (a margin note being written, an open card,
// a menu, the dictionary, Go to page, or a selection) does only that: it neither turns
// the page in Pages/Facing pages nor starts a new margin note in Scrolled reading.
// The next press acts normally. Also verifies that leaving a spread with a noted
// paragraph and coming back leaves no stray focus dash above the paragraph.
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;
const CH = 't-moby-dick-1';

const still = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 40)))));

async function selectIn(p, side = 'any') {
  const block = await p.evaluate((wantSide) => {
    const P = AX.state.page.flow.active;
    const c = P.col.getBoundingClientRect();
    const mid = c.left + c.width / 2;
    const turned = AX.state.page.flow.type.turned;
    for (const { el } of P.blocks.values()) {
      if (!el._text || el._text.length < 60) continue;
      const rs = [...el.getClientRects()].filter((q) => q.width > 40 && q.top >= c.top && q.bottom <= c.bottom);
      const hit = rs.find((q) => {
        if (!turned) return q.top >= 80 && q.bottom <= innerHeight - 80;
        if (wantSide === 'left') return q.left >= c.left - 2 && q.right <= mid;
        if (wantSide === 'right') return q.left >= mid && q.right <= c.right + 2;
        return q.left >= c.left - 2 && q.right <= c.right + 2;
      });
      if (!hit) continue;
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walk.nextNode())) {
        if (node.parentElement.closest('.pn')) continue;
        if (node.data.trim().length > 25) break;
      }
      if (!node) continue;
      const r = document.createRange();
      r.setStart(node, 4);
      r.setEnd(node, 20);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      return el.dataset.block;
    }
    return null;
  }, side);
  ok(block, `found selectable paragraph (${side})`);
  await p.waitForSelector('.selbar:not([hidden])');
  return block;
}

async function turnerPoint(p, dir) {
  return p.evaluate((d) => {
    const el = document.querySelector(`.turner.${d > 0 ? 'next' : 'prev'}`);
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(d > 0 ? r.right - Math.min(24, r.width / 3) : r.left + Math.min(24, r.width / 3)),
      y: Math.round(r.top + r.height * 0.55),
    };
  }, dir);
}

const sheetOf = (p) => p.evaluate(() => AX.state.page.flow.place().sheet);

await check('facing pages (1920x1080): finishing a margin note, selection, dictionary, Go to page, Type, or menu does not turn on either side; the next press turns', async () => {
  const p = await t.page('#reader/' + CH, { w: 1920, h: 1080, query: '?theme=proof&light=day' });
  await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => AX.state.page.flow.turn(1));
  await p.waitForFunction(() => AX.state.page.flow.place().sheet === 2);
  await still(p);

  const rightPt = await turnerPoint(p, 1);
  const leftPt = await turnerPoint(p, -1);

  // 1a. Margin note on right page -> press empty space right of right page
  await selectIn(p, 'right');
  await p.click('.selbar button:text-is("Note")');
  await p.waitForSelector('.note .nt:focus');
  await p.keyboard.type('Keep this right note');
  const s1 = await sheetOf(p);
  await p.mouse.click(rightPt.x, rightPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing right while finishing a note stays on the same spread');
  await p.waitForFunction(() => !document.activeElement?.matches?.('.nt'));
  ok(await p.evaluate(() => [...document.querySelectorAll('.note .nt')].some((el) => el.textContent.includes('Keep this right note'))), 'right note kept');
  // Next press turns forward
  await p.mouse.click(rightPt.x, rightPt.y);
  await p.waitForFunction((was) => AX.state.page.flow.place().sheet === was + 1, s1);
  // Turn back to spread 2
  await p.mouse.click(leftPt.x, leftPt.y);
  await p.waitForFunction((was) => AX.state.page.flow.place().sheet === was, s1);
  await still(p);

  // 1b. Margin note on left page -> press empty space left of left page
  await selectIn(p, 'left');
  await p.click('.selbar button:text-is("Note")');
  await p.waitForSelector('.note .nt:focus');
  await p.keyboard.type('Keep this left note');
  await p.mouse.click(leftPt.x, leftPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing left while finishing a note stays on the same spread');
  ok(await p.evaluate(() => [...document.querySelectorAll('.note .nt')].some((el) => el.textContent.includes('Keep this left note'))), 'left note kept');
  // Next press turns back
  await p.mouse.click(leftPt.x, leftPt.y);
  await p.waitForFunction((was) => AX.state.page.flow.place().sheet === was - 1, s1);
  await p.mouse.click(rightPt.x, rightPt.y);
  await p.waitForFunction((was) => AX.state.page.flow.place().sheet === was, s1);
  await still(p);

  // 2. Selection + selection bar -> both right and left
  for (const [label, pt, d] of [['right', rightPt, 1], ['left', leftPt, -1]]) {
    await selectIn(p, label);
    await p.mouse.click(pt.x, pt.y);
    await still(p);
    equal(await sheetOf(p), s1, `pressing ${label} with selection open stays on the same spread`);
    ok(await p.evaluate(() => getSelection().isCollapsed && document.querySelector('.selbar').hidden), `selection cleared (${label})`);
    await p.mouse.click(pt.x, pt.y);
    await p.waitForFunction(([was, step]) => AX.state.page.flow.place().sheet === was + step, [s1, d]);
    const back = d > 0 ? leftPt : rightPt;
    await p.mouse.click(back.x, back.y);
    await p.waitForFunction((was) => AX.state.page.flow.place().sheet === was, s1);
    await still(p);
  }

  // 3. Dictionary leaf -> both right and left
  for (const [label, pt, d] of [['right', rightPt, 1], ['left', leftPt, -1]]) {
    await p.keyboard.press('w');
    await p.waitForSelector('.word-leaf:not([hidden])');
    await p.mouse.click(pt.x, pt.y);
    await still(p);
    equal(await sheetOf(p), s1, `pressing ${label} with dictionary open stays on the same spread`);
    equal(await p.locator('.word-leaf:not([hidden])').count(), 0, `dictionary closed (${label})`);
    await p.mouse.click(pt.x, pt.y);
    await p.waitForFunction(([was, step]) => AX.state.page.flow.place().sheet === was + step, [s1, d]);
    const back = d > 0 ? leftPt : rightPt;
    await p.mouse.click(back.x, back.y);
    await p.waitForFunction((was) => AX.state.page.flow.place().sheet === was, s1);
    await still(p);
  }

  // 4. Go to page (G) -> right side
  await p.keyboard.press('g');
  await p.waitForSelector('.goto-line:not([hidden])');
  await p.mouse.click(rightPt.x, rightPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing right with Go to page open stays on the same spread');
  equal(await p.locator('.goto-line:not([hidden])').count(), 0, 'Go to page closed');

  // 5. Type sheet (Y) -> left side
  await p.keyboard.press('y');
  await p.waitForSelector('.type-line:not([hidden])');
  await p.mouse.click(leftPt.x, leftPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing left with Type open stays on the same spread');
  equal(await p.locator('.type-line:not([hidden])').count(), 0, 'Type closed');

  // 6. Open menu -> right side
  const openedMenu = await p.evaluate(() => {
    const btn = document.querySelector('#head button[aria-haspopup="menu"], .read-foot button[aria-haspopup="menu"]');
    if (!btn) return false;
    btn.click();
    return true;
  });
  ok(openedMenu, 'found menu trigger button');
  await p.waitForSelector('.menu-list[role="menu"]');
  await p.mouse.click(rightPt.x, rightPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing right with a menu open stays on the same spread');
  equal(await p.locator('.menu-list[role="menu"]').count(), 0, 'menu closed');

  // 7. Real foot control still acts on the first press while dictionary is open
  await p.keyboard.press('w');
  await p.waitForSelector('.word-leaf:not([hidden])');
  await p.click('.read-foot button:text-is("Type")');
  await p.waitForSelector('.type-line:not([hidden])');
  equal(await p.locator('.word-leaf:not([hidden])').count(), 0, 'dictionary closed when pressing Type');
  await p.keyboard.press('Escape');

  await p.close();
});

await check('single-page Pages mode (960x800): closing a narrow note card, dictionary, or selection does not turn; next press turns', async () => {
  const p = await t.page('#reader/' + CH, { w: 960, h: 800, query: '?theme=proof&light=day' });
  await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
  await p.waitForSelector('.book.turned:not(.spread)');
  await p.evaluate(() => AX.state.page.flow.turn(1));
  await p.waitForFunction(() => AX.state.page.flow.place().sheet === 2);
  await still(p);

  const rightPt = await turnerPoint(p, 1);
  const leftPt = await turnerPoint(p, -1);
  const s1 = await sheetOf(p);

  // Narrow note in leaf
  await selectIn(p, 'any');
  await p.click('.selbar button:text-is("Note")');
  await p.waitForSelector('.reference-leaf .nt:focus, .note .nt:focus');
  await p.keyboard.type('Narrow page note');
  await p.mouse.click(rightPt.x, rightPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing right closes narrow note without turning');
  equal(await p.locator('.reference-leaf:not([hidden])').count(), 0, 'narrow note leaf closed');
  await p.mouse.click(rightPt.x, rightPt.y);
  await p.waitForFunction((was) => AX.state.page.flow.place().sheet === was + 1, s1);
  await p.mouse.click(leftPt.x, leftPt.y);
  await p.waitForFunction((was) => AX.state.page.flow.place().sheet === was, s1);
  await still(p);

  // Dictionary on single page
  await p.keyboard.press('w');
  await p.waitForSelector('.word-leaf:not([hidden])');
  await p.mouse.click(leftPt.x, leftPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing left closes dictionary on single page without turning');
  equal(await p.locator('.word-leaf:not([hidden])').count(), 0, 'dictionary closed on single page');

  // Selection on single page
  await selectIn(p, 'any');
  await p.mouse.click(rightPt.x, rightPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing right clears selection on single page without turning');
  ok(await p.evaluate(() => getSelection().isCollapsed), 'selection cleared on single page');

  await p.close();
});

await check('scrolled reading: pressing empty margin while finishing a note, dictionary, or selection does not start a new margin note; next press does', async () => {
  const p = await t.page('#reader/t-moby-dick-2', { w: 1920, h: 1080, query: '?theme=proof&light=day' });
  await p.waitForSelector('.book.scrolled');
  await still(p);

  const emptyMarginPt = await p.evaluate(() => {
    const P = AX.state.page.flow.active;
    const mr = P.right.getBoundingClientRect();
    const blks = [...P.col.querySelectorAll('p.blk')].filter((b) => b._text?.length > 80);
    const target = blks[2] || blks[1] || blks[0];
    const br = target.getBoundingClientRect();
    return { x: Math.round(mr.left + Math.min(40, mr.width / 3)), y: Math.round(br.top + 16) };
  });

  // Start a note on paragraph 1, type, then click empty right margin beside paragraph 3
  await selectIn(p, 'any');
  await p.click('.selbar button:text-is("Note")');
  await p.waitForSelector('.note .nt:focus');
  await p.keyboard.type('First scrolled note');
  const countBefore = await p.locator('.book .note').count();
  await p.mouse.click(emptyMarginPt.x, emptyMarginPt.y);
  await still(p);
  await p.waitForFunction(() => !document.activeElement?.matches?.('.nt'));
  equal(await p.locator('.book .note').count(), countBefore, 'pressing empty right margin finishes the note without starting a second note');

  // Next press in empty right margin starts a new note
  await p.mouse.click(emptyMarginPt.x, emptyMarginPt.y);
  await p.waitForSelector('.note .nt:focus');
  await p.keyboard.press('Escape');
  await still(p);

  // Dictionary open in scrolled reading -> clicking empty right margin only closes it
  await p.keyboard.press('w');
  await p.waitForSelector('.word-leaf:not([hidden])');
  const countBeforeDict = await p.locator('.book .note').count();
  await p.mouse.click(emptyMarginPt.x, emptyMarginPt.y);
  await still(p);
  equal(await p.locator('.word-leaf:not([hidden])').count(), 0, 'dictionary closed in scrolled reading');
  equal(await p.locator('.book .note').count(), countBeforeDict, 'closing dictionary by pressing empty margin does not create a note');

  await p.close();
});

await check('leaving a spread with a noted paragraph and returning leaves no stray focus dash above the paragraph', async () => {
  const p = await t.page('#reader/t-moby-dick-3', { w: 1920, h: 1080, query: '?theme=proof&light=night' });
  await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
  await p.waitForSelector('.book.turned.spread');
  await still(p);

  const blkId = await selectIn(p, 'right');
  await p.click('.selbar button:text-is("Note")');
  await p.waitForSelector('.note .nt:focus');
  await p.keyboard.type('Note on spread one');
  await p.keyboard.press('Escape');
  await still(p);

  // Leave the spread via keyboard and come back
  const s1 = await sheetOf(p);
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction((was) => AX.state.page.flow.place().sheet === was + 1, s1);
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction((was) => AX.state.page.flow.place().sheet === was, s1);
  await still(p);

  const dash = await p.evaluate((id) => {
    const el = document.querySelector(`[data-block="${id}"]`);
    const cs = el ? getComputedStyle(el) : null;
    return {
      isActive: document.activeElement === el,
      focusVisible: Boolean(el?.matches(':focus-visible')),
      bgImage: cs?.backgroundImage || 'none',
    };
  }, blkId);
  equal(dash.isActive, false, 'leaving spread releases focus from the noted paragraph');
  equal(dash.bgImage, 'none', `no focus dash above noted paragraph on return (${JSON.stringify(dash)})`);
  await p.close();
});

await t.finish();
