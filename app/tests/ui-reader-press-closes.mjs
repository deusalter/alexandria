// A press that finishes or closes something (a margin note being written, an open card,
// a menu, the dictionary, Go to page, or a selection) does only that: it neither turns
// the page in Pages/Facing pages nor starts a new margin note in Scrolled reading.
// The next press acts normally. Also verifies that leaving a spread with a noted
// paragraph and coming back leaves no stray focus dash above the paragraph.
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;
const CH = 't-moby-dick-1';

const still = (p) => p.evaluate(async () => {
  const deadline = performance.now() + 1200;
  while (AX.state.page?.flow?.leafBusy && performance.now() < deadline) {
    await new Promise((r) => requestAnimationFrame(r));
  }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 40))));
});

async function selectIn(p, side = 'any') {
  const block = await p.evaluate((wantSide) => {
    const P = AX.state.page.flow.active;
    const c = P.col.getBoundingClientRect();
    const mid = c.left + c.width / 2;
    const turned = AX.state.page.flow.type.turned;
    const inSide = (q) => {
      if (q.width < 10 || q.height < 4) return false;
      if (!turned) return q.top >= 80 && q.bottom <= innerHeight - 80;
      if (q.top < c.top - 2 || q.bottom > c.bottom + 2) return false;
      if (wantSide === 'left') return q.left >= c.left - 2 && q.right <= mid;
      if (wantSide === 'right') return q.left >= mid && q.right <= c.right + 2;
      return q.left >= c.left - 2 && q.right <= c.right + 2;
    };
    const pick = (allowMarked) => {
      for (const { el } of P.blocks.values()) {
        if (!el._text || el._text.length < 40) continue;
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walk.nextNode())) {
          if (node.parentElement.closest('.pn')) continue;
          if (!allowMarked && node.parentElement.closest('mark')) continue;
          const len = node.data.length;
          if (len < 22) continue;
          for (let off = 4; off + 16 <= len; off += 24) {
            if (node.data.slice(off, off + 16).trim().length < 10) continue;
            const r = document.createRange();
            r.setStart(node, off);
            r.setEnd(node, off + 16);
            const rs = [...r.getClientRects()].filter((q) => q.width > 0 && q.height > 0);
            if (!rs.length || !rs.every(inSide)) continue;
            const s = getSelection();
            s.removeAllRanges();
            s.addRange(r);
            document.dispatchEvent(new Event('selectionchange'));
            return el.dataset.block;
          }
        }
      }
      return null;
    };
    return pick(false) || pick(true);
  }, side);
  ok(block, `found selectable paragraph (${side})`);
  await p.waitForSelector('.selbar:not([hidden])');
  return block;
}

async function turnerPoint(p, dir) {
  return p.evaluate((d) => {
    const el = document.querySelector(`.turner.${d > 0 ? 'next' : 'prev'}`);
    const r = el.getBoundingClientRect();
    const x = d > 0
      ? Math.round(r.right - Math.min(28, r.width * 0.35))
      : Math.round(Math.min(r.right - 6, Math.max(r.left + 28, r.left + r.width * 0.55)));
    return { x, y: Math.round(r.top + r.height * 0.3) };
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

  // 6. Contents panel (C) -> right side
  await p.keyboard.press('c');
  await p.waitForSelector('.page-panel:not([hidden])');
  await p.mouse.click(rightPt.x, rightPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing right with Contents open stays on the same spread');
  equal(await p.locator('.page-panel:not([hidden])').count(), 0, 'Contents closed');

  // 7. Open menu (.menu-list) -> left side
  await p.evaluate(async () => {
    const { openMenu } = await import('/ui/js/menu.js');
    const btn = document.querySelector('.read-foot button');
    openMenu(btn, [{ label: 'First choice', act() {} }, { label: 'Second choice', act() {} }], { label: 'Sample menu' });
  });
  await p.waitForSelector('.menu-list[role="menu"]');
  await p.mouse.click(leftPt.x, leftPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing left with a menu open stays on the same spread');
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

await check('single-page Pages mode (820x800): closing a narrow note card, dictionary, or selection does not turn; next press turns', async () => {
  const p = await t.page('#reader/t-moby-dick-4', { w: 820, h: 800, query: '?theme=proof&light=day' });
  await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
  await p.waitForSelector('.book.turned.narrow:not(.spread)');
  await p.evaluate(() => AX.state.page.flow.turn(1));
  await p.waitForFunction(() => AX.state.page.flow.place().sheet === 2);
  await still(p);

  const rightPt = await turnerPoint(p, 1);
  const leftPt = await turnerPoint(p, -1);
  const s1 = await sheetOf(p);

  // Narrow note in leaf -> right side
  const narrowBlk = await selectIn(p, 'any');
  await p.click('.selbar button:text-is("Note")');
  await p.waitForSelector('.reference-leaf .nt:focus');
  await p.keyboard.type('Narrow page note');
  await p.mouse.click(rightPt.x, rightPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing right closes narrow note without turning');
  equal(await p.locator('.reference-leaf:not([hidden])').count(), 0, 'narrow note leaf closed');
  await p.mouse.click(rightPt.x, rightPt.y);
  await still(p);
  equal(await sheetOf(p), s1 + 1, 'second right press turns forward on single page');
  await p.mouse.click(leftPt.x, leftPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'left press turns back on single page');

  // Narrow note reopened -> left side closes without turning, next press turns back
  const markPt = await p.evaluate((blk) => {
    const P = AX.state.page.flow.active;
    const c = P.col.getBoundingClientRect();
    const el = P.blocks.get(blk)?.el?.querySelector('mark.hl');
    const r = el && [...el.getClientRects()].find((q) => q.width > 4 && q.height > 4 && q.left >= c.left && q.right <= c.right);
    return r ? { x: Math.round((r.left + r.right) / 2), y: Math.round((r.top + r.bottom) / 2) } : null;
  }, narrowBlk);
  ok(markPt, 'found visible mark on current single page');
  await p.mouse.click(markPt.x, markPt.y);
  await p.waitForSelector('.reference-leaf:not([hidden])');
  await p.mouse.click(leftPt.x, leftPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'pressing left closes narrow note without turning');
  equal(await p.locator('.reference-leaf:not([hidden])').count(), 0, 'narrow note leaf closed on left press');
  await p.mouse.click(leftPt.x, leftPt.y);
  await still(p);
  equal(await sheetOf(p), s1 - 1, 'second left press turns back on single page');
  await p.mouse.click(rightPt.x, rightPt.y);
  await still(p);
  equal(await sheetOf(p), s1, 'right press returns to sheet on single page');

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

  // Start a note on a visible paragraph, then find an empty spot in the right margin beside a visible line
  await selectIn(p, 'any');
  await p.click('.selbar button:text-is("Note")');
  await p.waitForSelector('.note .nt:focus');
  await p.keyboard.type('First scrolled note');
  const emptyMarginPt = await p.evaluate(() => {
    const P = AX.state.page.flow.active;
    const mr = P.right.getBoundingClientRect();
    const x = Math.round(mr.left + Math.min(48, mr.width / 3));
    const blks = [...P.col.querySelectorAll('p.blk')].filter((b) => b._text?.length > 80);
    for (const b of blks) {
      const br = b.getBoundingClientRect();
      for (const y of [Math.round(br.top + 18), Math.round(br.top + br.height * 0.5), Math.round(br.bottom - 18)]) {
        if (y < 140 || y > innerHeight - 100) continue;
        const hit = document.elementFromPoint(x, y);
        if (hit && hit.classList.contains('margin') && hit.classList.contains('right')) return { x, y };
      }
    }
    return null;
  });
  ok(emptyMarginPt, 'found visible empty spot in scrolled right margin');
  const chNotes = p.locator('.book[data-text="t-moby-dick-2"] .note');
  const noEmptyNotes = async (label) => {
    const empties = await p.evaluate(() => [...document.querySelectorAll('.book .note .nt')].filter((el) => !el.textContent.trim()).length);
    equal(empties, 0, `${label}: no empty notes left behind`);
  };
  const countBefore = await chNotes.count();
  await p.mouse.click(emptyMarginPt.x, emptyMarginPt.y);
  await still(p);
  await p.waitForFunction(() => !document.activeElement?.matches?.('.nt'));
  equal(await chNotes.count(), countBefore, 'pressing empty right margin finishes the note without starting a second note');
  await noEmptyNotes('after finishing note');

  // Next press in empty right margin starts a new note
  await p.mouse.click(emptyMarginPt.x, emptyMarginPt.y);
  await p.waitForSelector('.note .nt:focus');
  await p.keyboard.press('Escape');
  await still(p);
  await noEmptyNotes('after Escape on empty margin note');

  // Dictionary open in scrolled reading -> clicking empty right margin only closes it
  await p.keyboard.press('w');
  await p.waitForSelector('.word-leaf:not([hidden])');
  const countBeforeDict = await chNotes.count();
  await p.mouse.click(emptyMarginPt.x, emptyMarginPt.y);
  await still(p);
  equal(await p.locator('.word-leaf:not([hidden])').count(), 0, 'dictionary closed in scrolled reading');
  equal(await chNotes.count(), countBeforeDict, 'closing dictionary by pressing empty margin does not create a note');
  await noEmptyNotes('after closing dictionary');

  // Selection open in scrolled reading -> clicking empty right margin only clears it
  await selectIn(p, 'any');
  const countBeforeSel = await chNotes.count();
  await p.mouse.click(emptyMarginPt.x, emptyMarginPt.y);
  await still(p);
  ok(await p.evaluate(() => getSelection().isCollapsed), 'selection cleared in scrolled reading');
  equal(await chNotes.count(), countBeforeSel, 'clearing selection by pressing empty margin does not create a note');
  await noEmptyNotes('after clearing selection');

  await p.close();
});

// What stands on the page itself answers the first press, whatever is open beside it.
const agents = (p) => p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', name: 'Claude', installed: true, ok: true, models: [] }] }));
const openAsk = async (p, side) => { await selectIn(p, side); await p.click('.selbar button:text-is("Ask")'); await p.waitForSelector('.dl-leaf .dl-line:focus'); await still(p); };
const openGoto = async (p) => { await p.keyboard.press('g'); await p.waitForSelector('.goto-line:not([hidden])'); await still(p); };
const shut = (p) => p.evaluate(() => !document.querySelector('.dl-leaf .dl-line:focus') && !document.querySelector('.goto-line:not([hidden])'));
// The middle of an element that the pointer really reaches, whatever lies over the page now.
const middle = (p, css) => p.evaluate((q) => {
  for (const el of document.querySelectorAll(q)) for (const r of el.getClientRects()) {
    const x = Math.round((r.left + r.right) / 2), y = Math.round((r.top + r.bottom) / 2);
    if (r.width > 8 && r.height > 4 && x > 0 && y > 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)?.closest(q) === el) return { x, y };
  }
  return null;
}, css);
// A line of plain text that nothing lies over: from and to for the pointer.
const plainLine = (p) => p.evaluate(() => {
  const P = AX.state.page.flow.active, c = P.col.getBoundingClientRect();
  for (const { el } of P.blocks.values()) {
    if (!el._text || el._text.length < 120 || el.querySelector('mark')) continue;
    const r = document.createRange(); r.selectNodeContents(el);
    for (const q of r.getClientRects()) {
      if (q.width < 240 || q.height < 8 || q.left < c.left - 2 || q.right > c.right + 2 || q.top < 90 || q.bottom > innerHeight - 90) continue;
      const y = Math.round((q.top + q.bottom) / 2), a = Math.round(q.left + 30), z = Math.round(q.left + 190);
      if ([a, z].every((x) => document.elementFromPoint(x, y)?.closest('[data-block]') === el)) return { a, z, y };
    }
  }
  return null;
});
const barsAway = (p) => p.evaluate(() => document.body.classList.contains('book-away'));

for (const [label, w, h, spread] of [['facing pages (1920x1080)', 1920, 1080, true], ['a single page (820x800)', 820, 800, false]]) {
  await check(`${label}: with Ask or Go to page open, the first press on a mark, a note or the text does what it always does`, async () => {
    const p = await t.page('#reader/t-moby-dick-' + (spread ? 5 : 6), { w, h, query: '?theme=proof&light=day' });
    await agents(p);
    await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
    await p.waitForSelector(spread ? '.book.turned.spread' : '.book.turned.narrow:not(.spread)');
    await p.evaluate(() => AX.state.page.flow.turn(1));
    await p.waitForFunction(() => AX.state.page.flow.place().sheet === 2);
    await still(p);
    if (spread) { // a note of their own on the right page
      await selectIn(p, 'right');
      await p.click('.selbar button:text-is("Note")');
      await p.waitForSelector('.note .nt:focus');
      await p.keyboard.type('Written before.');
      await p.keyboard.press('Escape');
      await still(p);
    }
    await selectIn(p, spread ? 'right' : 'any');
    await p.click('.selbar button:text-is("Mark")');
    await p.waitForSelector('mark.hl:not(.noted)');
    await p.evaluate(() => getSelection().removeAllRanges());
    await still(p);
    const sheet = await sheetOf(p);

    for (const [what, open] of [['Ask', () => openAsk(p, spread ? 'right' : 'any')], ['Go to page', () => openGoto(p)]]) {
      // 1. a mark
      await open();
      let pt = await middle(p, '.book mark.hl' + (spread ? ':not(.noted)' : ''));
      ok(pt, `${what}: a mark is in reach`);
      await p.mouse.click(pt.x, pt.y);
      try {
        await p.waitForFunction(() => { const b = document.querySelector('.selbar'); return b && !b.hidden && b.textContent.includes('Remove'); }, null, { timeout: 10000 });
      } catch (e) {
        const dbg = await p.evaluate(() => ({ selbar: document.querySelector('.selbar')?.outerHTML?.slice(0, 180), leaf: Boolean(document.querySelector('.dl-leaf')), goto: Boolean(document.querySelector('.goto-line:not([hidden])')), active: document.activeElement?.className }));
        throw new Error(`${what} step 1 (mark) timed out: ${JSON.stringify(dbg)}`);
      }
      ok(await shut(p), `${what} closed by the press on a mark`);
      await p.keyboard.press('Escape');
      await still(p);

      // 2. a note: the letters go into it
      if (spread) {
        await open();
        pt = await middle(p, '.note .nt');
        ok(pt, `${what}: the note is in reach`);
        await p.mouse.click(pt.x, pt.y);
        await p.waitForSelector('.note .nt:focus');
        await p.keyboard.type(what === 'Ask' ? 'one' : 'two');
        ok(await p.evaluate((word) => document.activeElement.textContent.includes(word), what === 'Ask' ? 'one' : 'two'), `${what}: what is typed goes into the note`);
        ok(await shut(p), `${what} closed by the press on a note`);
        await p.keyboard.press('Escape');
        await still(p);
      }

      // 3. the text: one press only closes, a drag selects
      await open();
      let line = await plainLine(p);
      ok(line, `${what}: a line of text is in reach`);
      const bars = await barsAway(p);
      await p.mouse.click(line.a, line.y);
      try {
        await p.waitForFunction(() => !document.querySelector('.goto-line:not([hidden]), .dl-leaf'), null, { timeout: 10000 });
      } catch (e) {
        const dbg = await p.evaluate(() => ({ leaf: document.querySelector('.dl-leaf')?.outerHTML?.slice(0, 180), goto: !document.querySelector('.goto-line')?.hidden }));
        throw new Error(`${what} step 3a (text click close) timed out: ${JSON.stringify(dbg)}`);
      }
      await p.waitForTimeout(260); // a tap on the text waits 180 ms for a second one
      equal(await barsAway(p), bars, `${what}: a press on the text that closes it leaves the bars as they are`);
      equal(await sheetOf(p), sheet, `${what}: and the page too`);
      await open();
      line = await plainLine(p);
      await p.mouse.move(line.a, line.y); await p.mouse.down(); await p.mouse.move(line.a + 80, line.y, { steps: 3 }); await p.mouse.move(line.z, line.y, { steps: 3 }); await p.mouse.up();
      try {
        await p.waitForFunction(() => getSelection().toString().trim().length > 5 && !document.querySelector('.selbar').hidden, null, { timeout: 10000 });
      } catch (e) {
        const dbg = await p.evaluate(() => ({ sel: getSelection().toString(), selbarHidden: document.querySelector('.selbar')?.hidden, leaf: Boolean(document.querySelector('.dl-leaf')), active: document.activeElement?.className }));
        throw new Error(`${what} step 3b (text drag) timed out: ${JSON.stringify(dbg)}`);
      }
      ok(await shut(p), `${what} closed by the drag`);
      await p.keyboard.press('Escape');
      await p.evaluate(() => getSelection().removeAllRanges());
      await still(p);
    }

    // 4. while a note is being written, a drag over the text finishes it and selects
    if (spread) {
      const pt = await middle(p, '.note .nt');
      await p.mouse.click(pt.x, pt.y);
      await p.waitForSelector('.note .nt:focus');
      const line = await plainLine(p);
      await p.mouse.move(line.a, line.y); await p.mouse.down(); await p.mouse.move(line.z, line.y, { steps: 5 }); await p.mouse.up();
      try {
        await p.waitForFunction(() => getSelection().toString().trim().length > 5 && !document.activeElement?.matches?.('.nt'), null, { timeout: 10000 });
      } catch (e) {
        const dbg = await p.evaluate(() => ({ sel: getSelection().toString(), active: document.activeElement?.className }));
        throw new Error(`step 4 (note drag) timed out: ${JSON.stringify(dbg)}`);
      }
    }
    equal(await sheetOf(p), sheet, 'nothing of this turned the page');
    await p.close();
  });
}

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
