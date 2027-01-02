// Six small Reader fixes from a walk through the app:
// 1. Listen on a chapter's first page (facing pages): drop capital is never drawn twice.
// 2. The short paragraph focus dash does not linger after a keyboard margin note, and does not show after mouse marking.
// 3. The Type sheet's close button sits in the line of the "Reading" heading, not floating above it.
// 4. Looking elsewhere via Contents, Search, or a link does not overwrite your reading place until you move on; Back never overwrites it either.
// 5. Dictionary lookup filters out unrelated synonym examples ("cheerless") and places the card beside or under its word.
// 6. While Explain (scrolled) or Ask (wide margin) is open beside the page, the first press on a mark, a note, or a drag over text works directly.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';
import { voices } from './helpers/voices.mjs';
import { lookup } from '../server/dictionary/english.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;
const C = 't-moby-dick-';

// Seed a small book whose first chapter opens with "E" and includes "cheerless" near the right edge of a line.
{
  const id = 'w-walk-small', textId = 't-walk-small-1', at = path.join(t.dir, 'books', id);
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id, title: 'Harbour Walk', author: 'Clara Fenwick', language: 'English' }));
  const paras = [
    'Endurance begins in the quiet hour before dawn when the lanterns along the outer quay still shine over the cold water and the watchman walks past the moorings.',
    'Along the wide stone terrace the sea air felt damp and strangely cheerless as the wind turned eastward toward the breakwater and the harbour bell rang twice.',
    'Every timber along the old slipway carried salt crust from the winter gales, and the boatbuilder laid his oak ribs beside the shed where the apprentices measured planks.',
    'Far out past the channel buoy a coastal brig tacked against the ebb while gulls wheeled above the shingle bank and settled near the dry nets.',
    'By noon the mist lifted from the headland, showing the white chalk cliff and the narrow footpath winding up to the signal station.',
    'In the afternoon the harbourmaster entered the tonnage in his ledger, checked the barometer glass, and walked back down the steps toward the cheerless jetty.',
  ];
  fs.writeFileSync(path.join(at, 'text', '001.json'), JSON.stringify({
    id: textId,
    workId: id,
    title: 'Chapter 1. The Quay',
    blocks: paras.map((text, i) => ({ id: `${textId}:${i + 1}`, kind: 'p', text })),
    footnotes: [],
  }));
}

const active = (p, id) => p.waitForFunction((id) => AX.state.page?.id === id && AX.state.page.flow?.place(), id);
const go = (p, hash) => p.evaluate((h) => { location.hash = h; }, hash);
const kept = (p) => p.evaluate(() => ({
  place: AX.store.get('place.w-moby-dick', null)?.textId ?? null,
  block: AX.store.get('place.w-moby-dick', null)?.block ?? null,
  last: AX.store.get('last.w-moby-dick', null),
  visit: AX.store.get('visiting', null)?.textId ?? null,
}));

try {
  await check('1. Listen on a chapter first page in facing pages never double-draws the drop capital', async () => {
    // Proof night uses a theme-drawn initial (.own-letter) with transparent ::first-letter.
    const p = await t.page('#reader/' + C + '1', { w: 1920, h: 1080, query: '?theme=proof&light=night', init: voices({ pace: 90 }) });
    if (!(await p.locator('.book.turned.spread').count())) await p.click('.read-foot button:text-is("Pages")');
    await p.waitForSelector('.book.turned.spread .blk.drop.own-letter');

    // Start Listen from the chapter opening (begins on chapter title, then moves to first sentence of paragraph 1).
    await p.keyboard.press('l');
    await p.waitForFunction(() => document.querySelector('.reading-host')?.classList.contains('lamp'));

    // While reading the title (before .said-first is set), ::first-letter on .own-letter must remain transparent.
    const onTitle = await p.evaluate(() => {
      const drop = document.querySelector('.book .blk.drop.own-letter');
      return {
        hasOwn: Boolean(drop),
        saidFirst: drop?.classList.contains('said-first'),
        firstLetterColor: drop ? getComputedStyle(drop, '::first-letter').color : '',
        firstChar: drop?._text?.[0] || '',
      };
    });
    ok(onTitle.hasOwn, 'Proof drew an own-letter drop capital');
    equal(onTitle.firstLetterColor, 'rgba(0, 0, 0, 0)', '::first-letter stays transparent while reading chapter title under .lamp: ' + JSON.stringify(onTitle));

    // Wait until Listen enters sentence 1 of paragraph 1 (.said-first on .drop.own-letter).
    await p.waitForSelector('.book .blk.drop.own-letter.said-first');
    const onFirst = await p.evaluate(() => {
      const drop = document.querySelector('.book .blk.drop.own-letter');
      const aloud = [...(CSS.highlights.get('aloud') || [])].map((r) => r.toString());
      const word = [...(CSS.highlights.get('aloud-word') || [])].map((r) => r.toString());
      return {
        firstLetterColor: getComputedStyle(drop, '::first-letter').color,
        aloud,
        word,
        firstChar: drop._text[0],
        fullText: drop._text.slice(0, 12),
      };
    });
    equal(onFirst.firstLetterColor, 'rgba(0, 0, 0, 0)', '::first-letter stays transparent during sentence 1');
    ok(onFirst.aloud.length > 0 && !onFirst.aloud[0].startsWith(onFirst.firstChar), 'aloud highlight skips the drawn initial: ' + JSON.stringify(onFirst));
    if (onFirst.word.length) {
      ok(!onFirst.word[0].startsWith(onFirst.firstChar), 'aloud-word highlight skips the drawn initial: ' + JSON.stringify(onFirst));
    }
    await p.keyboard.press('Escape');
    await p.close();
  });

  await check('2. Short blue focus dash does not appear after mouse marking and clears after a keyboard margin note', async () => {
    const p = await t.page('#reader/t-walk-small-1', { w: 1920, h: 1080, query: '?theme=proof&light=night' });
    await p.evaluate(() => AX.state.page.flow.setType({ turned: false }));
    await p.waitForSelector('.book.scrolled [data-block="t-walk-small-1:2"]');

    const dashOn = (id) => p.evaluate((bid) => {
      const el = document.querySelector(`[data-block="${bid}"]`);
      const mark = el?.querySelector('mark[data-a]') || null;
      const cs = el ? getComputedStyle(el) : null;
      const mcs = mark ? getComputedStyle(mark) : null;
      return {
        active: document.activeElement === el,
        markActive: Boolean(mark && document.activeElement === mark),
        quiet: Boolean((mark || el)?.hasAttribute('data-quiet-focus')),
        bg: cs?.backgroundImage || 'none',
        markOutline: mcs?.outlineStyle || 'none',
        markShadow: mcs?.boxShadow || 'none',
      };
    }, id);

    // 2a. Mouse mark leaves no blue dash above the paragraph.
    await select(p, 't-walk-small-1:2', 'stone terrace');
    await p.waitForSelector('.selbar:not([hidden])');
    await p.locator('.selbar button', { hasText: 'Mark' }).click();
    await p.waitForSelector('[data-block="t-walk-small-1:2"] mark.hl');
    const afterMouseMark = await dashOn('t-walk-small-1:2');
    equal(afterMouseMark.bg, 'none', 'mouse marking shows no blue focus dash: ' + JSON.stringify(afterMouseMark));

    // 2b. Keyboard margin note shows the brief landmark on the marked sentence right on Escape, then clears on its own (~1.4 s) while keeping focus.
    await select(p, 't-walk-small-1:3', 'timber along');
    await p.keyboard.press('n');
    await p.waitForSelector('.note .nt:focus');
    await p.keyboard.type('Check the oak ribs');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.activeElement?.matches?.('mark[data-a]') && document.activeElement.closest('[data-block]')?.dataset.block === 't-walk-small-1:3');
    const rightAfterEsc = await dashOn('t-walk-small-1:3');
    equal(rightAfterEsc.markOutline, 'solid', 'marked sentence shows visible focus right on Escape: ' + JSON.stringify(rightAfterEsc));
    await p.waitForFunction(() => {
      const m = document.querySelector('[data-block="t-walk-small-1:3"] mark[data-a]');
      return m && getComputedStyle(m).outlineStyle === 'none' && getComputedStyle(m).boxShadow === 'none';
    }, { timeout: 3500 });
    const afterSettle = await dashOn('t-walk-small-1:3');
    equal(afterSettle.markActive, true, 'marked sentence keeps DOM focus for keyboard/screen reader after landmark clears');
    equal(afterSettle.bg, 'none', 'blue dash does not linger after writing a note by keyboard');
    equal(afterSettle.markOutline, 'none', 'mark focus outline does not linger after writing a note by keyboard');

    // 2c. Keyboard note followed by a second Escape clears the focus landmark immediately.
    await select(p, 't-walk-small-1:4', 'coastal brig');
    await p.keyboard.press('n');
    await p.waitForSelector('.note .nt:focus');
    await p.keyboard.type('Ebb tide');
    await p.keyboard.press('Control+Enter');
    await p.waitForFunction(() => document.activeElement?.matches?.('mark[data-a]') && document.activeElement.closest('[data-block]')?.dataset.block === 't-walk-small-1:4');
    await p.keyboard.press('Escape');
    const afterEsc = await dashOn('t-walk-small-1:4');
    equal(afterEsc.bg, 'none', 'second Escape clears paragraph dash: ' + JSON.stringify(afterEsc));
    equal(afterEsc.markOutline, 'none', 'second Escape clears mark focus outline immediately: ' + JSON.stringify(afterEsc));
    equal(afterEsc.markShadow, 'none', 'second Escape clears mark focus halo immediately: ' + JSON.stringify(afterEsc));
    equal(afterEsc.markActive, true, 'second Escape keeps DOM focus on the marked sentence');
    await p.close();
  });

  await check('3. Type sheet close button stands in the line of the Reading heading, not above it', async () => {
    for (const [theme, light, turned, w, h] of [
      ['proof', 'night', true, 1920, 1080],
      ['mordant', 'day', false, 1280, 800],
    ]) {
      const p = await t.page('#reader/t-walk-small-1', { w, h, query: `?theme=${theme}&light=${light}` });
      await p.evaluate((on) => AX.state.page.flow.setType({ turned: on }), turned);
      await p.waitForSelector(turned ? '.book.turned .blk' : '.book.scrolled .blk');
      await p.keyboard.press('y');
      await p.waitForSelector('.type-sheet:not([hidden]) .type-top .ov-close');
      const layout = await p.evaluate(() => {
        const sheet = document.querySelector('.type-sheet');
        const head = sheet.querySelector('.faces-head');
        const title = sheet.querySelector('.type-title');
        const close = sheet.querySelector('.type-top .ov-close');
        const inLetters = Boolean(head.querySelector('.ov-close'));
        const dials = sheet.querySelector('.type-dials').getBoundingClientRect();
        const faces = sheet.querySelector('.faces').getBoundingClientRect();
        const choices = sheet.querySelector('.type-choices').getBoundingClientRect();
        const tr = title.getBoundingClientRect();
        const cr = close.getBoundingClientRect();
        const tMid = tr.top + tr.height / 2;
        const cMid = cr.top + cr.height / 2;
        return {
          inLetters,
          heading: title.textContent.trim(),
          alignedY: Math.abs(cMid - tMid) <= Math.max(tr.height, cr.height) / 2,
          rightOfHeading: cr.left >= tr.right - 1,
          dialsAboveFaces: dials.bottom <= faces.top + 1,
          facesAboveChoices: faces.bottom <= choices.top + 1,
          tMid: Math.round(tMid), cMid: Math.round(cMid),
        };
      });
      equal(layout.inLetters, false, `${theme}/${light}: close button is not among the letters`);
      equal(layout.heading, 'Reading', `${theme}/${light}: heading is Reading`);
      ok(layout.alignedY, `${theme}/${light}: close button is vertically aligned with Reading (${JSON.stringify(layout)})`);
      ok(layout.rightOfHeading, `${theme}/${light}: close button sits right of Reading`);
      ok(layout.dialsAboveFaces && layout.facesAboveChoices, `${theme}/${light}: Type sheet section order preserved`);
      await p.locator('.type-sheet .type-top .ov-close').click();
      await p.waitForSelector('.type-sheet', { state: 'hidden' });
      await p.close();
    }
  });

  await check('4. Contents, Search, links, and the Back arrow never overwrite your reading place until you move on', async () => {
    const p = await t.page('#reader/' + C + '1', { w: 1920, h: 1080, query: '?theme=proof&light=night' });
    await active(p, C + '1');
    // Go to Chapter 42 and read into it so Chapter 42 at `spot` is our saved reading place.
    await go(p, '#reader/' + C + '42');
    await active(p, C + '42');
    const wasBook = await p.evaluate(() => AX.state.page.flow.place().book);
    await p.mouse.move(960, 400);
    await p.mouse.wheel(0, 900);
    await p.waitForFunction((b) => AX.state.page.flow.place().book !== b, wasBook);
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 80))));
    const spot = await p.evaluate(() => AX.state.page.flow.place().block);
    equal((await kept(p)).place, C + '42', 'reading place starts in Chapter 42');
    equal((await kept(p)).block, spot, 'reading place block saved');

    // Open Contents and look at Chapter 100: reading place stays at Chapter 42.
    await p.keyboard.press('c');
    await p.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter');
    await p.locator('.page-panel .pp-row.chapter', { hasText: 'Leg and Arm' }).click();
    await active(p, C + '100');
    const afterContents = await kept(p);
    equal(afterContents.place, C + '42', 'Contents jump keeps reading place at Chapter 42: ' + JSON.stringify(afterContents));
    equal(afterContents.last, C + '42', 'Contents jump keeps last chapter at Chapter 42');
    equal(afterContents.visit, C + '100', 'Contents jump records visit at Chapter 100');

    // Press the app's Back arrow -> returns to Chapter 42 at `spot`.
    await p.evaluate(() => history.back());
    await active(p, C + '42');
    await p.waitForFunction((b) => AX.state.page.flow.place().block === b, spot);
    equal((await kept(p)).place, C + '42', 'Back to Chapter 42 keeps reading place');

    // Press Back AGAIN so history lands on Chapter 1 (page 1): reading place must STILL be Chapter 42!
    await p.evaluate(() => history.back());
    await active(p, C + '1');
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 120))));
    const afterBackToCh1 = await kept(p);
    equal(afterBackToCh1.place, C + '42', 'Back landing on Chapter 1 does not overwrite reading place: ' + JSON.stringify(afterBackToCh1));
    equal(afterBackToCh1.last, C + '42', 'Back landing on Chapter 1 does not overwrite last chapter');

    // Leave to Library and come back to the book: opens at Chapter 42 (where you last read), NOT Chapter 1!
    await go(p, '#library/w-moby-dick');
    await p.waitForSelector('#book-w-moby-dick[aria-selected=true]');
    await p.click('#book-w-moby-dick');
    await active(p, C + '42');
    await p.waitForFunction((b) => AX.state.page.flow.place().block === b, spot);
    equal(await p.evaluate(() => AX.state.page.flow.place().block), spot, 'returning to the book opens where you last read');

    // Search to another chapter also keeps reading place until you move on from there.
    await p.keyboard.press('f');
    await p.waitForSelector('.page-panel:not([hidden]) .pp-find');
    await p.locator('.page-panel .pp-find').fill('The Dart');
    await p.waitForSelector('.page-panel .pp-row');
    await p.locator('.page-panel .pp-row').first().click();
    await p.waitForFunction((was) => AX.state.page.id !== was, C + '42');
    equal((await kept(p)).place, C + '42', 'Search jump keeps reading place at Chapter 42 until you move on');
    await p.close();
  });

  await check('5. Dictionary examples only appear when they contain the word or a form of it, and the card sits beside or under the word', async () => {
    // 5a. Dictionary engine check for "cheerless" and inflected / phrasal words.
    const cheer = lookup('cheerless')[0]?.groups?.[0]?.senses?.[0]?.examples || [];
    equal(cheer, ['something cheerless about the room'], 'cheerless drops unrelated synonym examples: ' + JSON.stringify(cheer));
    const goEx = lookup('go')[0]?.groups?.[0]?.senses?.[0]?.examples || [];
    ok(goEx.some((x) => /\bwent\b/i.test(x)), 'irregular past tense ("went") still counts as a form of "go"');
    const takeOffEx = lookup('take off')[0]?.groups?.[0]?.senses?.[0]?.examples || [];
    ok(takeOffEx.some((x) => /\btook off\b/i.test(x)), 'inflected phrasal verb ("took off") still matches "take off"');

    // 5b. UI check in scrolled reading (1920x1080): "cheerless" shows the filtered example and stands on its own side;
    // a word on the right half of the column stands in the right margin beside it (never flung to the far left margin).
    const p = await t.page('#reader/t-walk-small-1', { w: 1920, h: 1080, query: '?theme=proof&light=night' });
    await p.evaluate(() => AX.state.page.flow.setType({ turned: false }));
    await p.waitForSelector('.book.scrolled [data-block="t-walk-small-1:6"]');
    await select(p, 't-walk-small-1:6', 'cheerless');
    await p.waitForSelector('.selbar:not([hidden])');
    await p.locator('.selbar button:text-is("Look up")').click();
    await p.waitForSelector('.word-leaf:not([hidden]) .lw-entry');

    const measureCard = (block, word) => p.evaluate(async ([bid, w]) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blk = document.querySelector(`[data-block="${bid}"]`);
      const s = blk._text.indexOf(w);
      const wr = rangeOf(blk, s, s + w.length).getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const el = document.querySelector('.word-leaf:not([hidden])');
      const lr = el.getBoundingClientRect();
      const ex = el.querySelector('.lw-ex')?.textContent || '';
      const overlaps = !(lr.bottom <= wr.top || lr.top >= wr.bottom || lr.right <= wr.left || lr.left >= wr.right);
      const wordRightHalf = (wr.left + wr.right) / 2 >= (col.left + col.right) / 2;
      const onOwnSide = wordRightHalf ? lr.left >= col.right - 2 : lr.right <= col.left + 2;
      return {
        side: el.dataset.side,
        ex,
        overlaps,
        wordRightHalf,
        onOwnSide,
        horizDist: Math.max(0, lr.left - wr.right, wr.left - lr.right),
        vertDist: Math.max(0, lr.top - wr.bottom, wr.top - lr.bottom),
      };
    }, [block, word]);

    const cheerCard = await measureCard('t-walk-small-1:6', 'cheerless');
    ok(/cheerless/i.test(cheerCard.ex), 'displayed example contains "cheerless": ' + JSON.stringify(cheerCard));
    equal(cheerCard.overlaps, false, 'card never covers "cheerless"');
    ok(cheerCard.side !== 'margin' || cheerCard.onOwnSide, '"cheerless" card stands on its own side: ' + JSON.stringify(cheerCard));
    ok(cheerCard.horizDist < 360 && cheerCard.vertDist < 120, '"cheerless" card stands near its word: ' + JSON.stringify(cheerCard));
    await p.keyboard.press('Escape');

    // Find a word strictly in the right half of the column and verify its card opens on the right (never flung left).
    const rightWord = await p.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = (col.left + col.right) / 2;
      for (const blk of document.querySelectorAll('.book [data-block]')) {
        const text = blk._text || '';
        for (const m of text.matchAll(/\b([a-z]{5,})\b/g)) {
          if (text.indexOf(m[1]) !== m.index) continue;
          const r = rangeOf(blk, m.index, m.index + m[1].length).getBoundingClientRect();
          if (r.width && (r.left + r.right) / 2 > mid + 80 && r.top > 120 && r.bottom < innerHeight - 120) {
            return { block: blk.dataset.block, word: m[1] };
          }
        }
      }
      return null;
    });
    ok(rightWord, 'found a word on the right half of the column');
    await select(p, rightWord.block, rightWord.word);
    await p.waitForSelector('.selbar:not([hidden])');
    await p.locator('.selbar button:text-is("Look up")').click();
    await p.waitForSelector('.word-leaf:not([hidden]) .lw-entry');
    const rightCard = await measureCard(rightWord.block, rightWord.word);
    equal(rightCard.overlaps, false, 'right-half word card never covers the word');
    ok(rightCard.side !== 'margin' || rightCard.onOwnSide, 'right-half word opens in the right margin, not left: ' + JSON.stringify(rightCard));
    await p.close();

    // 5c. In 1280x800 facing pages (outer margin < 340px), the card stands on the facing page off the word's own page;
    // in single-page scrolled reading without a wide margin, an upper-page word with room beneath opens directly under it.
    const pf = await t.page('#reader/' + C + '1', { w: 1280, h: 800, query: '?theme=mordant&light=day' });
    if (!(await pf.locator('.book.turned.spread').count())) await pf.click('.read-foot button:text-is("Pages")');
    await pf.waitForSelector('.book.turned.spread');
    const highWord = await pf.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const col = document.querySelector('.book.turned .column').getBoundingClientRect();
      for (const blk of document.querySelectorAll('.book.turned [data-block]')) {
        const text = blk._text || '';
        for (const m of text.matchAll(/\b([a-z]{5,})\b/g)) {
          if (text.indexOf(m[1]) !== m.index) continue;
          const r = rangeOf(blk, m.index, m.index + m[1].length).getBoundingClientRect();
          if (r.width && r.left >= col.left && r.right <= col.right && r.top >= 120 && r.bottom <= 360) {
            return { block: blk.dataset.block, word: m[1] };
          }
        }
      }
      return null;
    });
    ok(highWord, 'found an upper-page word at 1280x800 facing pages');
    await select(pf, highWord.block, highWord.word);
    await pf.waitForSelector('.selbar:not([hidden])');
    await pf.locator('.selbar button:text-is("Look up")').click();
    await pf.waitForSelector('.word-leaf:not([hidden]) .lw-entry');
    const facingInfo = await pf.evaluate(async ({ block, word }) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blk = document.querySelector(`[data-block="${block}"]`);
      const s = blk._text.indexOf(word);
      const wr = rangeOf(blk, s, s + word.length).getBoundingClientRect();
      const el = document.querySelector('.word-leaf:not([hidden])');
      const lr = el.getBoundingClientRect();
      const host = document.querySelector('.reading-host.turning').getBoundingClientRect();
      const col = document.querySelector('.book.turned.spread:not(.off) .column').getBoundingClientRect();
      const mid = host.left + host.width / 2;
      const wordOnRight = (wr.left + wr.right) / 2 > mid;
      const ownProse = [...document.querySelectorAll('.book.turned.spread:not(.off) .column [data-block]')]
        .flatMap((b) => [...b.getClientRects()])
        .filter((r) => r.width > 4 && r.height > 4 && r.right > col.left + 1 && r.left < col.right - 1 && r.top >= col.top && r.bottom <= col.bottom && (((r.left + r.right) / 2 > mid) === wordOnRight));
      const coversOwnProse = ownProse.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
      const coversWord = lr.left < wr.right - 1 && lr.right > wr.left + 1 && lr.top < wr.bottom - 1 && lr.bottom > wr.top + 1;
      return { side: el.dataset.side, width: Math.round(lr.width), coversOwnProse, coversWord };
    }, highWord);
    ok(['facing', 'clear'].includes(facingInfo.side), '1280x800 facing-page word opens on the facing page or free space, off the prose being read: ' + JSON.stringify(facingInfo));
    equal(facingInfo.coversWord, false, '1280x800 facing-page word card never covers the word: ' + JSON.stringify(facingInfo));
    equal(facingInfo.coversOwnProse, false, '1280x800 facing-page word card covers zero prose on the word page: ' + JSON.stringify(facingInfo));
    await pf.close();

    // 5d. On a narrow single-column scrolled page (no wide margin and no facing page), an upper-page word opens directly beneath it.
    const pn = await t.page('#reader/' + C + '1', { w: 960, h: 800, query: '?theme=mordant&light=day' });
    await pn.evaluate(() => AX.state.page.flow.setType({ turned: false }));
    await pn.waitForSelector('.book.scrolled [data-block]');
    await pn.evaluate(() => {
      const sc = document.querySelector('.reading-host > .page-run');
      if (sc) sc.scrollTop = 320;
    });
    const narrowHigh = await pn.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const col = document.querySelector('.book.scrolled .column').getBoundingClientRect();
      for (const blk of document.querySelectorAll('.book.scrolled [data-block]')) {
        const text = blk._text || '';
        for (const m of text.matchAll(/\b([a-z]{5,})\b/g)) {
          if (text.indexOf(m[1]) !== m.index) continue;
          const r = rangeOf(blk, m.index, m.index + m[1].length).getBoundingClientRect();
          if (r.width && r.left >= col.left && r.right <= col.right && r.top >= 80 && r.bottom <= 360) {
            return { block: blk.dataset.block, word: m[1] };
          }
        }
      }
      return null;
    });
    ok(narrowHigh, 'found an upper-page word in narrow scrolled reading');
    await select(pn, narrowHigh.block, narrowHigh.word);
    await pn.waitForSelector('.selbar:not([hidden])');
    await pn.locator('.selbar button:text-is("Look up")').click();
    await pn.waitForSelector('.word-leaf:not([hidden]) .lw-entry');
    const underInfo = await pn.evaluate(() => ({ side: document.querySelector('.word-leaf:not([hidden])')?.dataset.side }));
    equal(underInfo.side, 'below', 'narrow scrolled upper-page word with room beneath opens directly under the word: ' + JSON.stringify(underInfo));
    await pn.close();
  });

  await check('6. First press on a mark, a note, or a drag over text works directly while Explain (scrolled) or Ask (wide margin) is open', async () => {
    const p = await t.page('#reader/t-walk-small-1', { w: 1920, h: 1080, query: '?theme=proof&light=night' });
    await p.evaluate(() => AX.state.page.flow.setType({ turned: false }));
    await p.waitForSelector('.book.scrolled [data-block="t-walk-small-1:6"]');

    // Create a fresh highlight in paragraph 5 and a fresh margin note in paragraph 6.
    await select(p, 't-walk-small-1:5', 'signal station');
    await p.waitForSelector('.selbar:not([hidden])');
    await p.locator('.selbar button:text-is("Mark")').click();
    await p.waitForSelector('[data-block="t-walk-small-1:5"] mark.hl');

    await select(p, 't-walk-small-1:6', 'barometer glass');
    await p.waitForSelector('.selbar:not([hidden])');
    await p.locator('.selbar button:text-is("Note")').click();
    await p.waitForSelector('.note .nt:focus');
    await p.keyboard.type('Barometer note');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.activeElement?.matches?.('.nt'));

    const openExplain = async () => {
      await select(p, 't-walk-small-1:1', 'quiet hour');
      await p.waitForSelector('.selbar:not([hidden])');
      await p.locator('.selbar button:text-is("Explain")').click();
      await p.waitForSelector('.margin.left .ex-card');
    };
    const openAsk = async () => {
      await select(p, 't-walk-small-1:1', 'outer quay');
      await p.waitForSelector('.selbar:not([hidden])');
      await p.locator('.selbar button:text-is("Ask")').click();
      await p.waitForSelector('.margin.left .dlg');
    };

    const rectOf = (sel) => p.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }, sel);

    for (const [name, open, sel] of [
      ['Explain (scrolled margin)', openExplain, '.margin.left .ex-card'],
      ['Ask (wide margin)', openAsk, '.margin.left .dlg'],
    ]) {
      // 6a. First press on highlight opens its bar AND closes Explain/Ask.
      await open();
      const markPt = await rectOf('[data-block="t-walk-small-1:5"] mark.hl');
      ok(markPt, `${name}: highlight has box`);
      await p.evaluate(() => {
        window.__d6a = [];
        const rec = (ev) => window.__d6a.push({ t: ev.type, tag: ev.target?.tagName, cls: ev.target?.className, x: Math.round(ev.clientX), y: Math.round(ev.clientY), def: ev.defaultPrevented });
        window.__d6aOff?.();
        addEventListener('pointerdown', rec, true);
        addEventListener('click', rec, true);
        window.__d6aOff = () => { removeEventListener('pointerdown', rec, true); removeEventListener('click', rec, true); };
      });
      await p.mouse.click(markPt.x, markPt.y);
      try {
        await p.waitForFunction(() => {
          const b = document.querySelector('.selbar');
          return b && !b.hidden && b.textContent.includes('Remove');
        });
      } catch {
        const diag = await p.evaluate(([s, pt]) => ({
          step: '6a',
          pt,
          atPt: document.elementFromPoint(pt.x, pt.y)?.tagName + '.' + document.elementFromPoint(pt.x, pt.y)?.className,
          markRects: [...(document.querySelector('[data-block="t-walk-small-1:5"] mark.hl')?.getClientRects() || [])].map((r) => [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]),
          events: window.__d6a || [],
          selbar: { hidden: document.querySelector('.selbar')?.hidden, text: document.querySelector('.selbar')?.textContent },
          openCount: document.querySelectorAll(s).length,
          leaves: [...document.querySelectorAll('.at-leaf')].map((x) => ({ cls: x.className, side: x.dataset.side, hidden: x.hidden })),
          active: document.activeElement?.tagName + '.' + document.activeElement?.className,
          sel: getSelection().toString(),
        }), [sel, markPt]);
        throw new Error(`${name} 6a timeout: ${JSON.stringify(diag)}`);
      } finally {
        await p.evaluate(() => window.__d6aOff?.());
      }
      equal(await p.locator(sel).count(), 0, `${name}: closed by first press on highlight`);
      await p.keyboard.press('Escape');

      // 6b. First press on margin note focuses it AND closes Explain/Ask.
      await open();
      const notePt = await rectOf('.margin.right .note .nt');
      ok(notePt, `${name}: margin note has box`);
      await p.mouse.click(notePt.x, notePt.y);
      await p.waitForSelector('.note .nt:focus');
      equal(await p.locator(sel).count(), 0, `${name}: closed by first press on margin note`);
      await p.keyboard.press('Escape');

      // 6c. First press + drag over plain text selects words AND closes Explain/Ask.
      await open();
      const dragPts = await p.evaluate(async () => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const blk = document.querySelector('[data-block="t-walk-small-1:4"]');
        const r = rangeOf(blk, 0, 22).getClientRects()[0];
        return { x1: Math.round(r.left + 4), x2: Math.round(r.right - 4), y: Math.round(r.top + r.height / 2) };
      });
      await p.mouse.move(dragPts.x1, dragPts.y);
      await p.mouse.down();
      await p.mouse.move((dragPts.x1 + dragPts.x2) / 2, dragPts.y, { steps: 3 });
      await p.mouse.move(dragPts.x2, dragPts.y, { steps: 3 });
      await p.mouse.up();
      try {
        await p.waitForFunction(() => getSelection().toString().trim().length > 5 && !document.querySelector('.selbar').hidden);
      } catch {
        const diag = await p.evaluate((s) => ({
          step: '6c',
          selbar: { hidden: document.querySelector('.selbar')?.hidden, text: document.querySelector('.selbar')?.textContent },
          openCount: document.querySelectorAll(s).length,
          leaves: [...document.querySelectorAll('.at-leaf')].map((x) => ({ cls: x.className, side: x.dataset.side, hidden: x.hidden })),
          active: document.activeElement?.tagName + '.' + document.activeElement?.className,
          sel: getSelection().toString(),
        }), sel);
        throw new Error(`${name} 6c timeout: ${JSON.stringify(diag)}`);
      }
      equal(await p.locator(sel).count(), 0, `${name}: closed by first drag over text`);
      await p.keyboard.press('Escape');
      await p.evaluate(() => getSelection().removeAllRanges());
    }
    await p.close();
  });

  await check('7. A recount brings the page number of the saved place up to date and moves nothing', async () => {
    // A book small enough for its pages to be counted to the end at once.
    const id = 'w-walk-count', at = path.join(t.dir, 'books', id);
    fs.mkdirSync(path.join(at, 'text'), { recursive: true });
    fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id, title: 'Tide Tables', author: 'Clara Fenwick', language: 'English' }));
    for (const n of [1, 2]) {
      const textId = 't-walk-count-' + n;
      fs.writeFileSync(path.join(at, 'text', '00' + n + '.json'), JSON.stringify({
        id: textId, workId: id, title: 'Chapter ' + n, footnotes: [],
        blocks: Array.from({ length: 60 }, (_, i) => ({ id: textId + ':' + (i + 1), kind: 'p', text: 'Entry ' + (i + 1) + ': the keeper wrote down the height of the water, the set of the wind and the hour at which the last boat came in past the bar.' })),
      }));
    }
    const p = await t.page('#reader/t-walk-count-1', { w: 1920, h: 1080, query: '?theme=mordant&light=day' });
    await active(p, 't-walk-count-1');
    const saved = () => p.evaluate(() => AX.store.get('place.w-walk-count', null));
    const shown = () => p.evaluate(() => { const P = AX.state.page.flow.active; return P.bookPages.position(P); });
    await p.waitForFunction(() => { const P = AX.state.page.flow.active; return P.bookPages?.position(P).certain; });
    // Turn on a few pages, so that the words on screen are your place.
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight');
    await p.waitForFunction(() => { const it = AX.store.get('place.w-walk-count', null), P = AX.state.page.flow.active; return it?.certain && it.page > 1 && it.page === P.bookPages.position(P).page; });
    const before = await saved();
    await p.setViewportSize({ width: 1024, height: 700 });
    await p.waitForFunction((old) => { const it = AX.store.get('place.w-walk-count', null), P = AX.state.page.flow.active; return it?.layout && JSON.stringify(it.layout) !== old && it.page === P.bookPages.position(P).page; }, JSON.stringify(before.layout));
    const after = await saved();
    for (const k of ['textId', 'block', 'at', 'book']) equal(after[k], before[k], 'the recount keeps the saved ' + k + ': ' + JSON.stringify({ before, after }));
    equal(after.page, (await shown()).page, 'the saved page is the one shown');
    ok(after.page !== before.page, 'a smaller window numbers the page anew: ' + JSON.stringify({ before, after }));
  });
} finally {
  await t.finish();
}
