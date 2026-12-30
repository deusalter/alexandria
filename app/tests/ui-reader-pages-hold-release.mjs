#!/usr/bin/env node
// Held scrolled chapter page count must be released whenever the reader cannot see it jump
// (switching Pages/Scrolled via Alt+P, stepping to another chapter, jumping, closing),
// facing-page folios never skip or repeat, and every number matches a fresh opening.
import { openReader, equal, ok, keepsNothing } from './helpers/reader.mjs';
import { createPageModel } from '../ui/reader/book-pages.js';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;
const M = '#reader/t-moby-dick-';
const settle = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))));
const keepsNoStateOrCounts = () => {
  const real = window.fetch;
  window.fetch = (u, o) => {
    const url = String(u?.url ?? u);
    const method = o?.method ?? u?.method;
    if (method === 'PUT' && (url.includes('/api/state') || url.includes('/api/book-pages'))) {
      return Promise.resolve(Response.json({ ok: true }));
    }
    return real.call(window, u, o);
  };
};

await check('createPageModel releases held scrolled count on step-forward, step-back, jump, goto, and releaseHold', () => {
  const chs = Array.from({ length: 6 }, (_, i) => ({ id: `c-${i}`, chars: 6000 }));
  const m = createPageModel(chs, { geoCpp: 1000 }); // initial estimate: 6 pages each (total 36)
  m.recordEstimate(2, 6, 'jump');
  // Idle measures c-2 as 4 pages while held, and rest as 5 pages each.
  m.record(2, 4, 'idle-hold');
  equal([m.chapterPages(2), m.heldIdx], [6, 2], 'held while staying in scrolled chapter');
  equal(m.record(2, 4, 'active'), false, 'repeated settle keeps held count steady');
  for (const i of [0, 1, 3, 4, 5]) m.record(i, 5, 'idle');
  equal(m.chapterPages(2), 6, 'still held after rest of book finishes');

  // Stepping forward to c-3 releases c-2's held count (6 -> 4) so total is no longer 2 too high.
  m.record(3, 5, 'step-forward');
  equal([m.heldIdx, m.chapterPages(2), m.chapterPages(3)], [-1, 4, 5], 'step-forward releases held count');

  // Hold again on c-3, then step-back to c-2 releases c-3's held count too.
  m.reset({ cpp: 1000 });
  m.recordEstimate(3, 6, 'jump');
  m.record(3, 4, 'idle-hold');
  equal([m.chapterPages(3), m.heldIdx], [6, 3], 'held on c-3');
  m.record(2, 5, 'step-back');
  equal([m.heldIdx, m.chapterPages(3)], [-1, 4], 'step-back releases held count on chapter left behind');

  // Hold again, then releaseHold() (used on close) puts exact count back.
  m.reset({ cpp: 1000 });
  m.recordEstimate(2, 6, 'jump');
  m.record(2, 4, 'idle-hold');
  equal(m.releaseHold(), true, 'releaseHold updates held chapter');
  equal([m.heldIdx, m.chapterPages(2)], [-1, 4], 'releaseHold clears heldIdx and restores measured count');
});

await check('scroll, hold, Alt+P, turn forward over two chapters, back to scrolled, forward again: no skipped/repeated folios and every number matches a fresh opening', async () => {
  const readFacing = (p) => p.evaluate(() => {
    const P = AX.state.page;
    const bp = P.bookPages;
    const pos = bp.position(P);
    const fl = document.querySelector('.leaf-folio.left .folio-num')?.textContent?.trim() || '';
    const fr = document.querySelector('.leaf-folio.right .folio-num')?.textContent?.trim() || '';
    const n = (s) => (s ? Number(s.replace(/,/g, '')) : 0);
    return {
      id: P.id,
      sheet: P.flow.sheetIndex,
      sheets: P.sheets,
      left: n(fl),
      right: n(fr),
      page: pos.page,
      total: pos.total,
      chPages: pos.chapterPages,
      certain: pos.certain,
    };
  });

  const readScrolled = (p) => p.evaluate(() => {
    const P = AX.state.page;
    const bp = P.bookPages;
    const pos = bp.position(P);
    const num = (s) => Number(String(s || '0').replace(/,/g, ''));
    return {
      id: P.id,
      page: pos.page,
      total: pos.total,
      chStart: num(bp.chapterLabel(P.id)),
      chPages: pos.chapterPages,
      certain: pos.certain,
      rawFoot: document.querySelector('.read-place .read-n')?.textContent?.trim() || '',
    };
  });

  const walkFacingFrom42Through44 = async (p) => {
    await p.waitForFunction(() => AX.state.page.id === 't-moby-dick-42' && !AX.state.page.flow.leafBusy);
    await settle(p);

    const openings = [];
    const seenFolios = [];
    const chaptersSeen = new Set();
    let guard = 80;
    while (guard-- > 0) {
      await p.waitForFunction(() => !AX.state.page.flow.leafBusy);
      const st = await readFacing(p);
      chaptersSeen.add(st.id);
      openings.push({ id: st.id, sheet: st.sheet, left: st.left, right: st.right, total: st.total, chPages: st.chPages, certain: st.certain });
      if (st.left) seenFolios.push(st.left);
      if (st.right) seenFolios.push(st.right);
      // Stop once we have turned forward over two chapter borders (42 -> 43 -> 44).
      if (st.id === 't-moby-dick-44') break;
      const prevId = st.id, prevSheet = st.sheet;
      await p.keyboard.press('ArrowRight');
      await p.waitForFunction(
        ([id, sh]) => !AX.state.page.flow.leafBusy && (AX.state.page.id !== id || AX.state.page.flow.sheetIndex !== sh),
        [prevId, prevSheet],
      );
      if (await p.evaluate((id) => AX.state.page.id !== id, prevId)) await settle(p);
    }
    ok(chaptersSeen.has('t-moby-dick-42') && chaptersSeen.has('t-moby-dick-43') && chaptersSeen.has('t-moby-dick-44'),
      `walk did not cover chapters 42..44: ${JSON.stringify([...chaptersSeen])}`);
    // Printed folio numbers on facing pages must never skip and never repeat!
    for (let i = 1; i < seenFolios.length; i++) {
      equal(seenFolios[i], seenFolios[i - 1] + 1,
        `facing folios must advance by +1 without skip or repeat at index ${i}: ${seenFolios.slice(Math.max(0, i - 3), i + 2).join(', ')}`);
    }
    return { openings, seenFolios };
  };

  // --- Walk 1: Cold scrolled open -> scroll -> hold during idle -> Alt+P -> turn forward over two chapters -> Alt+P back to scrolled -> step forward ---
  const p = await t.page(M + '42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNoStateOrCounts });
  await p.evaluate(() => document.fonts.ready);
  await settle(p);

  // Scroll down a little (still on the first opening of ch 42, past 1% progress so idle holds it).
  await p.evaluate(() => { document.querySelector('.page-run').scrollBy(0, 220); });
  await settle(p);
  const beforeIdle = await readScrolled(p);
  ok(beforeIdle.page >= 1 && beforeIdle.chPages >= 1, `scrolled before idle: ${JSON.stringify(beforeIdle)}`);

  await p.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 25000 });
  await settle(p);
  const afterIdle = await readScrolled(p);
  // While still in scrolled chapter 42, the page number and chapter count stay steady under the reader's eyes.
  equal([afterIdle.page, afterIdle.chPages], [beforeIdle.page, beforeIdle.chPages],
    `scrolled count must stay steady during idle hold (${JSON.stringify([beforeIdle, afterIdle])})`);

  // Switch to Pages via Alt+P (no jump!) -> releases the held count immediately!
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.book.turned.spread');
  await settle(p);
  const rightAfterAltP = await readFacing(p);
  equal(rightAfterAltP.certain, true, `after Alt+P the count should be certain: ${JSON.stringify(rightAfterAltP)}`);
  ok(afterIdle.chPages !== rightAfterAltP.chPages,
    `test precondition: idle should have held a different estimated count before Alt+P released it (${afterIdle.chPages} vs ${rightAfterAltP.chPages})`);

  // Turn forward over two chapters (42 -> 43 -> 44) and check consecutive folios with zero skips/repeats.
  const walked = await walkFacingFrom42Through44(p);

  // Switch back to scrolled via Alt+P while in chapter 44.
  await p.keyboard.press('Alt+p');
  await p.waitForFunction(() => !AX.state.page.flow.type.turned);
  await settle(p);
  const walkedScrolled44 = await readScrolled(p);
  equal(walkedScrolled44.id, 't-moby-dick-44', 'back to scrolled in chapter 44');
  equal(walkedScrolled44.certain, true, `scrolled ch 44 should remain certain: ${JSON.stringify(walkedScrolled44)}`);

  // Step forward again into chapter 45.
  await p.keyboard.press('Alt+]');
  await p.waitForFunction(() => AX.state.page.id === 't-moby-dick-45');
  await settle(p);
  const walkedScrolled45 = await readScrolled(p);
  equal(walkedScrolled45.certain, true, `scrolled ch 45 should remain certain: ${JSON.stringify(walkedScrolled45)}`);
  await p.close();

  // --- Walk 2: Fresh opening of the same book (compare EVERY number against Walk 1!) ---
  const fresh = await t.page(M + '42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNoStateOrCounts });
  await fresh.evaluate(() => document.fonts.ready);
  await fresh.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 25000 });
  await settle(fresh);

  // Switch fresh opening to Pages and walk the exact same chapters 42 -> 43 -> 44.
  await fresh.keyboard.press('Alt+p');
  await fresh.waitForSelector('.book.turned.spread');
  await settle(fresh);
  const freshWalk = await walkFacingFrom42Through44(fresh);

  await fresh.keyboard.press('Alt+p');
  await fresh.waitForFunction(() => !AX.state.page.flow.type.turned);
  await settle(fresh);
  const freshScrolled44 = await readScrolled(fresh);

  await fresh.keyboard.press('Alt+]');
  await fresh.waitForFunction(() => AX.state.page.id === 't-moby-dick-45');
  await settle(fresh);
  const freshScrolled45 = await readScrolled(fresh);
  await fresh.close();

  equal(walked.seenFolios, freshWalk.seenFolios, 'every facing folio (42 -> 43 -> 44) must match a fresh opening');
  equal(
    walked.openings.filter((o) => o.id !== 't-moby-dick-44'),
    freshWalk.openings.filter((o) => o.id !== 't-moby-dick-44'),
    'every facing opening of chapters 42 and 43 (including total and certainty) must match a fresh opening',
  );
  equal(walkedScrolled44.chStart, freshScrolled44.chStart, 'back to scrolled in ch 44 starts on the same page as a fresh opening');
  equal(
    walkedScrolled45.chStart - walkedScrolled44.chStart,
    walkedScrolled44.chPages,
    'forward again in ch 45 opens right after ch 44 without any skip or hold offset',
  );
  ok(
    Math.abs(walkedScrolled45.total - freshScrolled45.total) <= Math.abs(walkedScrolled44.chPages - freshScrolled44.chPages)
      && walkedScrolled45.certain && freshScrolled45.certain,
    `ch 45 totals agree with live ch 44 count (${JSON.stringify([walkedScrolled44, freshScrolled44, walkedScrolled45, freshScrolled45])})`,
  );
});

await check('stepping to the next chapter in scrolled mode releases the held chapter count from the total', async () => {
  // Cold scrolled open with no cached counts: scroll, hold during idle, then step forward into ch 43.
  const p = await t.page(M + '42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNoStateOrCounts });
  await p.evaluate(() => document.fonts.ready);
  await settle(p);
  await p.evaluate(() => { document.querySelector('.page-run').scrollBy(0, 420); });
  await settle(p);
  await p.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 25000 });
  await settle(p);
  const heldBeforeStep = await p.evaluate(() => AX.state.page.bookPages.position(AX.state.page).chapterPages);

  // Step forward to ch 43 while still in scrolled mode: ch 42's held count must be released immediately.
  await p.keyboard.press('Alt+]');
  await p.waitForFunction(() => AX.state.page.id === 't-moby-dick-43');
  await settle(p);
  const afterStep = await p.evaluate(() => {
    const bp = AX.state.page.bookPages;
    const num = (id) => Number(bp.chapterLabel(id).replace(/,/g, ''));
    return {
      ch42Start: num('t-moby-dick-42'),
      ch43Start: num('t-moby-dick-43'),
      ch42Span: num('t-moby-dick-43') - num('t-moby-dick-42'),
    };
  });
  // Switch to Pages to verify ch 42's exact measured page span matches what step-forward already released.
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.book.turned.spread');
  await settle(p);
  const exact42 = await p.evaluate(() => {
    const bp = AX.state.page.bookPages;
    const num = (id) => Number(bp.chapterLabel(id).replace(/,/g, ''));
    return num('t-moby-dick-43') - num('t-moby-dick-42');
  });
  ok(heldBeforeStep !== exact42, `test precondition: ch 42 held count should differ from measured (${heldBeforeStep} vs ${exact42})`);
  equal(afterStep.ch42Span, exact42, `stepping forward in scrolled mode must release ch 42 held count (${afterStep.ch42Span} vs ${exact42})`);
  await p.close();
});

await check('closing while a scrolled chapter count is held caches and reopens with the measured count, never the held one', async () => {
  const p = await t.page(M + '42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNothing });
  await p.evaluate(() => document.fonts.ready);
  await settle(p);
  await p.evaluate(() => { document.querySelector('.page-run').scrollBy(0, 420); });
  await settle(p);
  await p.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 25000 });
  await settle(p);
  const heldCh42 = await p.evaluate(() => AX.state.page.bookPages.position(AX.state.page).chapterPages);
  // Leave the reader (calls bookPages.destroy() -> releaseHold() -> writeCache).
  await p.evaluate(() => { location.hash = '#library'; });
  await p.waitForFunction(() => !document.querySelector('.page-run'));
  await settle(p);
  await p.close();

  // Reopen ch 42 using the cached counts saved on close.
  const reopened = await t.page(M + '42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNothing });
  await reopened.evaluate(() => document.fonts.ready);
  await settle(reopened);
  const reopenedPos = await reopened.evaluate(() => {
    const P = AX.state.page;
    const pos = P.bookPages.position(P);
    return { chPages: pos.chapterPages, certain: pos.certain };
  });
  ok(reopenedPos.chPages !== heldCh42, `reopened ch 42 must not keep the held count (${reopenedPos.chPages} vs held ${heldCh42})`);
  equal(reopenedPos.certain, true, `reopened ch 42 from saved cache should be certain: ${JSON.stringify(reopenedPos)}`);
  await reopened.close();
});

await t.finish();
