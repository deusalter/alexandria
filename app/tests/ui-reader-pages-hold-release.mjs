#!/usr/bin/env node
// Held scrolled chapter page count stays steady while reading on (forward or back, scrolled or facing),
// so the shown page number never moves against the reading direction across chapter boundaries;
// it is released only where the reader cannot see a jump (mode switch, jump, layout change, or closing).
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

await check('createPageModel keeps held count across step-forward so numbers never go backwards, and releases on jump/releaseHold', () => {
  const chs = Array.from({ length: 6 }, (_, i) => ({ id: `c-${i}`, chars: 6000 }));
  const m = createPageModel(chs, { geoCpp: 1000 }); // initial estimate: 6 pages each (total 36)
  m.recordEstimate(2, 6, 'jump');
  // Idle measures c-2 as 4 pages while held, and rest as 5 pages each.
  m.record(2, 4, 'idle-hold');
  equal([m.chapterPages(2), m.heldIdx], [6, 2], 'held while staying in scrolled chapter');
  equal(m.record(2, 4, 'active'), false, 'repeated settle keeps held count steady');
  for (const i of [0, 1, 3, 4, 5]) m.record(i, 5, 'idle');
  equal(m.chapterPages(2), 6, 'still held after rest of book finishes');
  const ch2End = m.chapterStart(2) + m.chapterPages(2) - 1;

  // Stepping forward to c-3 keeps c-2's held count so c-3 opens at ch2End + 1 (never backwards).
  m.record(3, 5, 'step-forward');
  equal(m.chapterStart(3), ch2End + 1, 'step-forward opens next chapter at previous last page + 1');
  equal([m.heldIdx, m.chapterPages(2), m.dirtyBefore], [2, 6, true], 'held count stays behind currentIdx until mode/jump/close');

  // Stepping back from c-3 to c-2 ends c-2 at c-3's start - 1 (never forwards when moving back).
  const ch3Start = m.chapterStart(3);
  m.record(2, 4, 'step-back');
  equal(m.chapterStart(2) + m.chapterPages(2) - 1, ch3Start - 1, 'step-back lands strictly one page before c-3');

  // Hold again on c-3, then step-back to c-2 keeps c-2 ending one page before c-3 and releases ahead c-3.
  m.reset({ cpp: 1000 });
  m.recordEstimate(3, 6, 'jump');
  m.record(3, 4, 'idle-hold');
  const s3 = m.chapterStart(3);
  m.record(2, 5, 'step-back');
  equal(m.chapterStart(2) + m.chapterPages(2) - 1, s3 - 1, 'step-back from held c-3 lands one page before s3');
  equal([m.heldIdx, m.chapterPages(3)], [-1, 4], 'ahead chapter c-3 released cleanly on step-back');

  // Hold again, then jump and releaseHold() (used on mode switch / close) restore the measured count.
  m.reset({ cpp: 1000 });
  m.recordEstimate(2, 6, 'jump');
  m.record(2, 4, 'idle-hold');
  equal(m.heldDirty, true, 'idle-hold marks heldDirty until released');
  m.record(3, 5, 'step-forward');
  m.record(2, 4, 'step-back');
  equal([m.heldIdx, m.heldDirty], [-1, true], 'stepping back onto a held chapter keeps heldDirty so a later mode switch can release the hold');
  m.record(2, 4, 'jump');
  equal(m.heldDirty, false, 'jump clears heldDirty');

  // Ordinary idle refinement before the current chapter (no scrolled hold) never sets heldDirty.
  m.reset({ cpp: 1000 });
  m.record(3, 6, 'jump');
  m.record(0, 9, 'idle');
  m.record(1, 9, 'idle');
  equal([m.dirtyBefore, m.heldIdx, m.heldDirty], [true, -1, false], 'unheld idle refinement sets dirtyBefore without setting heldDirty');

  // Hold again, then releaseHold() (used on close) restores the measured count.
  m.reset({ cpp: 1000 });
  m.recordEstimate(2, 6, 'jump');
  m.record(2, 4, 'idle-hold');
  equal(m.releaseHold(), true, 'releaseHold updates held chapter');
  equal([m.heldIdx, m.chapterPages(2)], [-1, 4], 'releaseHold clears heldIdx and restores measured count');
});

await check('scroll, hold, Alt+P, turn forward and back over five chapters: facing folios never skip, repeat, or move backwards and match a fresh opening', async () => {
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
      left: n(fl),
      right: n(fr),
      page: pos.page,
      total: pos.total,
      chPages: pos.chapterPages,
      certain: pos.certain,
    };
  });

  const walkFacingChapters = async (p, startId, endId) => {
    await p.waitForFunction((id) => AX.state.page.id === id && !AX.state.page.flow.leafBusy, startId);
    await settle(p);

    const openings = [];
    const seenFolios = [];
    const chaptersSeen = new Set();
    let guard = 180;
    while (guard-- > 0) {
      await p.waitForFunction(() => !AX.state.page.flow.leafBusy);
      const st = await readFacing(p);
      chaptersSeen.add(st.id);
      openings.push({ id: st.id, sheet: st.sheet, left: st.left, right: st.right, total: st.total, chPages: st.chPages, certain: st.certain });
      if (st.left) seenFolios.push(st.left);
      if (st.right) seenFolios.push(st.right);
      if (st.id === endId) break;
      const prevId = st.id, prevSheet = st.sheet;
      await p.keyboard.press('ArrowRight');
      await p.waitForFunction(
        ([id, sh]) => !AX.state.page.flow.leafBusy && (AX.state.page.id !== id || AX.state.page.flow.sheetIndex !== sh),
        [prevId, prevSheet],
      );
      if (await p.evaluate((id) => AX.state.page.id !== id, prevId)) await settle(p);
    }
    for (const id of ['t-moby-dick-42', 't-moby-dick-43', 't-moby-dick-44', 't-moby-dick-45', 't-moby-dick-46', 't-moby-dick-47']) {
      ok(chaptersSeen.has(id), `facing forward walk must cover ${id}: ${JSON.stringify([...chaptersSeen])}`);
    }
    for (let i = 1; i < seenFolios.length; i++) {
      equal(seenFolios[i], seenFolios[i - 1] + 1,
        `facing forward folios must advance by +1 at index ${i}: ${seenFolios.slice(Math.max(0, i - 3), i + 2).join(', ')}`);
    }

    // Now turn BACKWARD through all five chapter boundaries back to startId: folios must step strictly -1!
    const backFolios = [];
    const curEnd = await readFacing(p);
    if (curEnd.right) backFolios.push(curEnd.right);
    if (curEnd.left) backFolios.push(curEnd.left);
    guard = 180;
    while (guard-- > 0) {
      await p.waitForFunction(() => !AX.state.page.flow.leafBusy);
      const cur = await readFacing(p);
      if (cur.id === startId && cur.sheet === 0) break;
      const prevId = cur.id, prevSheet = cur.sheet;
      await p.keyboard.press('ArrowLeft');
      await p.waitForFunction(
        ([id, sh]) => !AX.state.page.flow.leafBusy && (AX.state.page.id !== id || AX.state.page.flow.sheetIndex !== sh),
        [prevId, prevSheet],
      );
      if (await p.evaluate((id) => AX.state.page.id !== id, prevId)) await settle(p);
      const next = await readFacing(p);
      if (next.right) backFolios.push(next.right);
      if (next.left) backFolios.push(next.left);
    }
    for (let i = 1; i < backFolios.length; i++) {
      equal(backFolios[i], backFolios[i - 1] - 1,
        `facing backward folios must step by -1 at index ${i}: ${backFolios.slice(Math.max(0, i - 3), i + 2).join(', ')}`);
    }
    equal(backFolios.slice().reverse(), seenFolios, 'backward facing walk visits the exact same folios in reverse');
    return { openings, seenFolios };
  };

  // --- Walk 1: Cold scrolled open -> scroll -> hold during idle -> Alt+P -> turn forward & back across 5 chapters ---
  const p = await t.page(M + '42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNoStateOrCounts, scroll: true });
  await p.evaluate(() => document.fonts.ready);
  await settle(p);

  await p.evaluate(() => { document.querySelector('.page-run').scrollBy(0, 220); });
  await settle(p);
  const beforeIdle = await p.evaluate(() => AX.state.page.bookPages.position(AX.state.page));
  await p.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 25000 });
  await settle(p);
  const afterIdle = await p.evaluate(() => AX.state.page.bookPages.position(AX.state.page));
  equal([afterIdle.page, afterIdle.chapterPages], [beforeIdle.page, beforeIdle.chapterPages],
    `scrolled count must stay steady during idle hold (${JSON.stringify([beforeIdle, afterIdle])})`);

  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.book.turned.spread');
  await settle(p);
  const rightAfterAltP = await readFacing(p);
  equal(rightAfterAltP.certain, true, `after Alt+P the count should be certain: ${JSON.stringify(rightAfterAltP)}`);
  ok(afterIdle.chapterPages !== rightAfterAltP.chPages,
    `test precondition: idle should have held a different count before Alt+P (${afterIdle.chapterPages} vs ${rightAfterAltP.chPages})`);

  const walked = await walkFacingChapters(p, 't-moby-dick-42', 't-moby-dick-47');
  await p.close();

  // --- Walk 2: Fresh opening of the same book (compare every number against Walk 1) ---
  const fresh = await t.page(M + '42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNoStateOrCounts, scroll: true });
  await fresh.evaluate(() => document.fonts.ready);
  await fresh.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 25000 });
  await settle(fresh);
  await fresh.keyboard.press('Alt+p');
  await fresh.waitForSelector('.book.turned.spread');
  await settle(fresh);
  const freshWalk = await walkFacingChapters(fresh, 't-moby-dick-42', 't-moby-dick-47');
  await fresh.close();

  equal(walked.seenFolios, freshWalk.seenFolios, 'every facing folio across 5 chapters matches a fresh opening');
  equal(walked.openings, freshWalk.openings, 'every facing opening across 5 chapters (including total & certainty) matches a fresh opening');
});

await check('scrolled reading after a hold never moves the shown page number backwards going forward or forwards going back across five chapters', async () => {
  const readFoot = (p) => p.evaluate(() => {
    const raw = document.querySelector('.read-place .read-n')?.textContent?.trim() || '';
    const m = /^([\d,]+)\s+of\s+~?([\d,]+)/.exec(raw);
    return {
      id: AX.state.page.id,
      page: m ? Number(m[1].replace(/,/g, '')) : 0,
      total: m ? Number(m[2].replace(/,/g, '')) : 0,
      chPages: AX.state.page.bookPages.position(AX.state.page).chapterPages,
      certain: AX.state.page.bookPages.certain,
      raw,
      scrollTop: document.querySelector('.page-run')?.scrollTop || 0,
    };
  });

  // Cold scrolled open on ch 42 (Mordant day 1920x1080, the exact review repro), scroll a little, wait for idle hold.
  const p = await t.page(M + '42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNoStateOrCounts, scroll: true });
  await p.evaluate(() => document.fonts.ready);
  await settle(p);
  await p.evaluate(() => { document.querySelector('.page-run').scrollBy(0, 260); });
  await settle(p);
  const beforeHold = await readFoot(p);
  await p.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 25000 });
  await settle(p);
  const afterHold = await readFoot(p);
  equal([afterHold.page, afterHold.chPages], [beforeHold.page, beforeHold.chPages], 'ch 42 held steady through idle');

  // Scroll forward continuously through chapters 42 -> 43 -> 44 -> 45 -> 46 -> 47 (5 boundaries!).
  const fwdSamples = [afterHold];
  const fwdBorders = [];
  let prev = afterHold;
  let guard = 240;
  while (guard-- > 0) {
    await p.evaluate(() => { document.querySelector('.page-run').scrollBy(0, 380); });
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const cur = await readFoot(p);
    ok(cur.page >= prev.page,
      `scrolled forward page number went backwards: ${prev.id} p.${prev.page} -> ${cur.id} p.${cur.page} (${prev.raw} -> ${cur.raw})`);
    if (cur.id !== prev.id) {
      fwdBorders.push({ from: prev.id, fromPage: prev.page, to: cur.id, toPage: cur.page });
    }
    fwdSamples.push(cur);
    prev = cur;
    if (cur.id === 't-moby-dick-47' && cur.page > (fwdBorders.at(-1)?.toPage || 0)) break;
  }
  const seenFwd = new Set(fwdSamples.map((s) => s.id));
  for (const id of ['t-moby-dick-42', 't-moby-dick-43', 't-moby-dick-44', 't-moby-dick-45', 't-moby-dick-46', 't-moby-dick-47']) {
    ok(seenFwd.has(id), `scrolled forward walk must visit ${id}: ${JSON.stringify([...seenFwd])}`);
  }
  ok(fwdBorders.length >= 5, `expected at least 5 forward chapter boundaries, got ${JSON.stringify(fwdBorders)}`);

  // Now scroll BACKWARD continuously through all five chapter boundaries back to ch 42: shown page number must never increase!
  const backBorders = [];
  guard = 260;
  while (guard-- > 0) {
    await p.evaluate(() => { document.querySelector('.page-run').scrollBy(0, -380); });
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const cur = await readFoot(p);
    ok(cur.page <= prev.page,
      `scrolled backward page number went forwards: ${prev.id} p.${prev.page} -> ${cur.id} p.${cur.page} (${prev.raw} -> ${cur.raw})`);
    if (cur.id !== prev.id) {
      backBorders.push({ from: prev.id, fromPage: prev.page, to: cur.id, toPage: cur.page });
    }
    prev = cur;
    if (cur.id === 't-moby-dick-42' && cur.scrollTop <= 5) break;
  }
  ok(backBorders.length >= 5, `expected at least 5 backward chapter boundaries, got ${JSON.stringify(backBorders)}`);

  // Switching mode (Alt+P) after a held scrolled chapter still releases the hold so Pages mode is certain.
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.book.turned.spread');
  await settle(p);
  const afterMode = await p.evaluate(() => {
    const P = AX.state.page;
    return { certain: P.bookPages.certain, chPages: P.bookPages.position(P).chapterPages };
  });
  equal(afterMode.certain, true, `Alt+P releases any remaining hold so Pages mode is certain: ${JSON.stringify(afterMode)}`);
  ok(afterMode.chPages !== afterHold.chPages, `Alt+P released held ch 42 count (${afterHold.chPages} -> ${afterMode.chPages})`);
  await p.close();
});

await check('closing while a scrolled chapter count is held caches and reopens with the measured count, never the held one', async () => {
  const p = await t.page(M + '42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNothing, scroll: true });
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
  const reopened = await t.page(M + '42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNothing, scroll: true });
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
