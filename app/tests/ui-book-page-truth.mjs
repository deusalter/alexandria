#!/usr/bin/env node
// Book page truth:
// 1. Calendar dates without an hour (notes, marks, acquired, looked-up words) never shift across timezones
//    (checked in America/Los_Angeles, Asia/Kolkata, and Pacific/Auckland).
// 2. Note/mark page numbers on the book's page match the exact individual page shown by the Reader
//    (never the spread, never off by pages), using the shared count of #1589, before and after a restart.
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  authenticateContext,
  startRealServer,
  launchBrowser,
  createRunner,
  createSampleEpub,
  importEpubApi,
  waitForCondition,
} from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const equal = (a, b, msg) => {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg}: expected ${sb}, got ${sa}`);
};

const srv = await startRealServer();
const browser = await launchBrowser();

const para = (ch, p) =>
  `Chapter ${ch}, paragraph ${p}. ` +
  'In the long quiet hours before dawn, the tide turned slowly along the harbour wall, carrying the smell of wet timber, salt weed, and distant rain across the flagstones while the watchman trimmed the wick of his lantern and wrote down the hour in a narrow ledger bound in linen.';

// Four multi-page chapters (~8-10 pages each at 1920x1080 facing pages) so Chapter 1 has clear pages 1..8+
const chapters = Array.from({ length: 4 }, (_, c) => ({
  title: `Chapter ${c + 1}. The Watch by the Harbour`,
  body: Array.from({ length: 34 }, (_, p) => para(c + 1, p + 1)),
}));

const { work } = await importEpubApi(
  srv.baseUrl,
  createSampleEpub({ title: 'Harbour Ledger', author: 'Thomas Aldridge', year: '1896', chapters }),
  'harbour-ledger.epub',
);

const patchMeta = async (id, patch) => {
  const file = path.join(srv.archiveDir, 'books', id, 'meta.json');
  const m = JSON.parse(await fs.readFile(file, 'utf8'));
  Object.assign(m, patch);
  await fs.writeFile(file, JSON.stringify(m, null, 2));
  return m;
};

const meta = await patchMeta(work.id, { acquired: '2026-12-28' });
const ch1Id = meta.toc[0].textId;
const ch2Id = meta.toc[1].textId;

// Seed one date-only annotation (2026-12-28) and one looked-up word (2026-12-01) for timezone verification.
const seedNote = await fetch(`${srv.baseUrl}/api/annotations`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-alexandria-token': srv.token },
  body: JSON.stringify({
    workId: work.id,
    textId: ch2Id,
    block: `${ch2Id}:12`,
    start: 0,
    end: 28,
    quote: 'Chapter 2, paragraph 12. In the long quiet hours',
    kind: 'note',
    note: 'Written on 28 December.',
  }),
}).then(r => r.json());
ok(seedNote?.annotation?.id, 'seeded note created');

// Overwrite the seeded annotation's date on disk to the exact calendar day '2026-12-28' (day without an hour).
const annFile = path.join(srv.archiveDir, 'notes', `${work.id}.jsonl`);
const annLines = (await fs.readFile(annFile, 'utf8')).trim().split('\n').map(l => {
  const a = JSON.parse(l);
  if (a.id === seedNote.annotation.id) a.date = '2026-12-28';
  return JSON.stringify(a);
});
await fs.writeFile(annFile, annLines.join('\n') + '\n');

// Seed a looked-up word on the first of the month ('2026-12-01'), which shifts to November 2026 under UTC-midnight parsing in LA.
const wordsFile = path.join(srv.archiveDir, 'memory', 'yours', 'words.jsonl');
await fs.mkdir(path.dirname(wordsFile), { recursive: true });
await fs.writeFile(wordsFile, JSON.stringify({
  id: 'w-tz-1',
  word: 'flagstones',
  met: 'flagstones',
  quote: 'carrying the smell of wet timber across the flagstones',
  workId: work.id,
  textId: ch2Id,
  target: `${ch2Id}:12`,
  start: 0,
  end: 10,
  date: '2026-12-01',
}) + '\n');

// Reload index after direct fixture edits
await srv.stop(false);
let activeSrv = await startRealServer({ archiveDir: srv.archiveDir, keepArchive: true });

async function openInZone(timezoneId, hash, readySel) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, timezoneId });
  await authenticateContext(ctx, activeSrv);
  const page = await ctx.newPage();
  await page.goto(`${activeSrv.baseUrl}/?theme=proof&light=night${hash}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector(readySel, { timeout: 15000 });
  return { ctx, page };
}

try {
  await runner.check('calendar dates without an hour stay exact in Los Angeles, Kolkata, and Auckland', async () => {
    for (const tz of ['America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Auckland']) {
      const { ctx, page } = await openInZone(tz, `#library/${work.id}/details`, '.bs-focus-where');
      const seen = await page.evaluate(async () => {
        const { localDate, dayOf, longDate } = await import('/ui/js/mind/dates.js');
        const { shift } = await import('/ui/reading/days.js');
        const where = document.querySelector('.bs-focus-where')?.innerText || '';
        const facts = document.querySelector('.bs-facts')?.innerText || '';
        const d28 = localDate('2026-12-28');
        const d01 = localDate('2026-12-01');
        return {
          where,
          facts,
          day28: d28.getDate(),
          day01: d01.getDate(),
          month01: d01.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
          long28: longDate('2026-12-28'),
          dayOf28: dayOf('2026-12-28').getDate(),
          shifted: shift('2026-12-28', 1),
        };
      });
      ok(seen.where.includes('28 Dec'), `${tz}: book page note date must say "28 Dec" (got "${seen.where}")`);
      ok(!seen.where.includes('27 Dec') && !seen.where.includes('29 Dec'), `${tz}: note date must not shift ("${seen.where}")`);
      ok(seen.facts.includes('Added 28 Dec') || seen.facts.includes('Added today'), `${tz}: acquired date must not shift ("${seen.facts}")`);
      ok(!seen.facts.includes('27 Dec') && !seen.facts.includes('29 Dec'), `${tz}: acquired date must not shift ("${seen.facts}")`);
      equal([seen.day28, seen.day01, seen.month01, seen.long28, seen.dayOf28, seen.shifted], [28, 1, 'December 2026', '28 December 2026', 28, '2026-12-29'], `${tz}: date helpers preserve calendar day`);

      // Words view groups 2026-12-01 under December 2026, never November 2026.
      await page.evaluate(() => { location.hash = '#human-memory/words'; });
      await page.waitForSelector('.wd-run h2', { timeout: 10000 });
      const wordMonth = await page.locator('.wd-run h2').first().innerText();
      equal(wordMonth.trim(), 'December 2026', `${tz}: looked-up word on 2026-12-01 stays in December 2026`);
      await ctx.close();
    }
  });

  await runner.check('notes written on individual facing pages (pp. 3, 4, 5, 6) show the exact Reader page on the book page before and after restart', async () => {
    const { ctx, page } = await openInZone('America/Los_Angeles', `#reader/${ch1Id}`, '.book .blk');
    if (!(await page.locator('.book.turned.spread').count())) await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.turned.spread');
    await page.waitForFunction(() => AX.state.page.bookPages?.complete && AX.state.page.bookPages?.certain, null, { timeout: 20000 });

    const created = []; // { noteText, readerPage }

    // Helper: select a slice on a specific half ('left' or 'right') of the current spread and write a note.
    async function writeNoteOnHalf(half, offsetShift, noteText) {
      const picked = await page.evaluate(async ({ half, offsetShift }) => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const P = AX.state.page;
        const c = P.col.getBoundingClientRect();
        const midX = c.left + c.width / 2;
        const blks = [...P.col.querySelectorAll('.blk')].filter(el => el._text && el._text.length >= 60);
        for (const el of blks) {
          const maxOff = Math.max(0, el._text.length - 18);
          for (const base of [offsetShift, 0, 25, 55, 90, 130, 170]) {
            const start = Math.min(maxOff, base);
            const r = rangeOf(el, start, Math.min(el._text.length, start + 14));
            const rect = r?.getClientRects()[0];
            if (!rect || rect.width < 4) continue;
            const onHalf = half === 'left'
              ? (rect.left >= c.left - 4 && rect.right <= midX + 4)
              : (rect.left >= midX - 4 && rect.right <= c.right + 4);
            if (onHalf) {
              const s = getSelection();
              s.removeAllRanges();
              s.addRange(r);
              return { block: el.dataset.block, start, quote: r.toString() };
            }
          }
        }
        return null;
      }, { half, offsetShift });
      ok(picked, `found selectable text on ${half} page for "${noteText}"`);
      await page.keyboard.press('n');
      await page.waitForFunction(() => document.activeElement?.classList.contains('nt'));
      await page.keyboard.type(noteText);
      await page.keyboard.press('Escape');
      await page.waitForFunction(
        (txt) => (AX.state.page.chapter.marks || []).some(m => !m.draft && m.note === txt),
        noteText,
        { timeout: 10000 },
      );
      const readerPage = await page.evaluate(({ textId, block, start }) =>
        Number(AX.state.page.bookPages.placeLabel({ textId, block, start }).replace(/,/g, '')),
      { textId: ch1Id, block: picked.block, start: picked.start });
      created.push({ noteText, readerPage, block: picked.block, start: picked.start });
      return readerPage;
    }

    // Turn to sheet 1 -> spread pp. 3-4
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => AX.state.page.flow.sheetIndex === 1 && !AX.state.page.flow.leafBusy);
    const folios1 = await page.evaluate(() => [
      Number((document.querySelector('.leaf-folio.left .folio-num')?.textContent || '').replace(/,/g, '')),
      Number((document.querySelector('.leaf-folio.right .folio-num')?.textContent || '').replace(/,/g, '')),
    ]);
    equal(folios1, [3, 4], `sheet 1 folios are pp. 3-4 (got ${JSON.stringify(folios1)})`);

    // Three notes on page 3 (left page) + one note on page 4 (right page)
    equal(await writeNoteOnHalf('left', 0, 'Page 3 note A'), 3, 'Reader places note A on page 3');
    equal(await writeNoteOnHalf('left', 32, 'Page 3 note B'), 3, 'Reader places note B on page 3');
    equal(await writeNoteOnHalf('left', 68, 'Page 3 note C'), 3, 'Reader places note C on page 3');
    equal(await writeNoteOnHalf('right', 0, 'Page 4 note D'), 4, 'Reader places note D on page 4');

    // Turn to sheet 2 -> spread pp. 5-6
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => AX.state.page.flow.sheetIndex === 2 && !AX.state.page.flow.leafBusy);
    const folios2 = await page.evaluate(() => [
      Number((document.querySelector('.leaf-folio.left .folio-num')?.textContent || '').replace(/,/g, '')),
      Number((document.querySelector('.leaf-folio.right .folio-num')?.textContent || '').replace(/,/g, '')),
    ]);
    equal(folios2, [5, 6], `sheet 2 folios are pp. 5-6 (got ${JSON.stringify(folios2)})`);

    // Notes on page 5 (left page) and page 6 (right page)
    equal(await writeNoteOnHalf('left', 0, 'Page 5 note E'), 5, 'Reader places note E on page 5');
    equal(await writeNoteOnHalf('right', 0, 'Page 6 note F'), 6, 'Reader places note F on page 6');

    // Wait for persisted breaks on disk
    const cacheFile = path.join(activeSrv.archiveDir, '.alexandria', 'book-pages.json');
    await waitForCondition(async () => {
      try {
        const rows = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
        return rows.some(r => r.id === work.id && Array.isArray(r.breaks?.[ch1Id]));
      } catch { return false; }
    }, 'exact chapter breaks persisted in book-pages.json');

    async function assertBookPageMatches(pg, phase) {
      await pg.waitForSelector('.bs-item .bs-pg');
      await pg.waitForTimeout(200);
      const rows = await pg.evaluate(() =>
        [...document.querySelectorAll('.bs-item')].map(el => ({
          pg: el.querySelector('.bs-pg')?.textContent?.trim() || '',
          note: el.querySelector('.bs-snip-n')?.textContent?.trim() || '',
        })),
      );
      for (const item of created) {
        const found = rows.find(r => r.note === item.noteText);
        ok(found, `${phase}: found "${item.noteText}" on book page (${JSON.stringify(rows)})`);
        equal(found.pg.replace(/\u00a0/g, ' '), `p. ${item.readerPage}`, `${phase}: "${item.noteText}" lists exact Reader page p. ${item.readerPage} (got ${found.pg})`);
      }
      // Also verify the unvisited Chapter 2 seeded note uses offscreen measurement (not stuck at p. 1)
      const ch2Row = rows.find(r => r.note === 'Written on 28 December.');
      ok(ch2Row, `${phase}: found seeded Chapter 2 note`);
      const ch2PageNum = Number(ch2Row.pg.replace(/^p\.\s*/, '').replace(/,/g, ''));
      const ch2Start = await pg.evaluate(async ({ id, ch2 }) => {
        const { createBookPageModel } = await import('/ui/js/places/book-pages-count.js');
        return createBookPageModel(window.ALEXANDRIA.get(id)).chapterStart(ch2);
      }, { id: work.id, ch2: ch2Id });
      ok(ch2PageNum > ch2Start, `${phase}: unvisited Chapter 2 block 12 is past chapter start (${ch2PageNum} > ${ch2Start})`);
    }

    // Check book page immediately
    await page.evaluate((id) => { location.hash = `#library/${id}/details`; }, work.id);
    await assertBookPageMatches(page, 'before restart');
    await ctx.close();

    // Restart server on a new port and open book page directly (without opening Reader first)
    const prevBase = activeSrv.baseUrl;
    await activeSrv.stop(false);
    activeSrv = await startRealServer({ archiveDir: srv.archiveDir, keepArchive: true });
    ok(activeSrv.baseUrl !== prevBase, 'restarted on a new port');

    const after = await openInZone('America/Los_Angeles', `#library/${work.id}/details`, '.bs-item .bs-pg');
    await assertBookPageMatches(after.page, 'after restart');
    await after.ctx.close();
  });

  await runner.check('whole-book walk: leaf, Reader notes list (non-active chapters too), and book page agree for every mark in Proof 1920 facing, Mordant 1280 facing, and Scrolled', async () => {
    const ch3Id = meta.toc[2].textId;
    const ch4Id = meta.toc[3].textId;
    for (const [tid, blk, label] of [
      [ch3Id, `${ch3Id}:18`, 'Ch 3 mid mark'],
      [ch4Id, `${ch4Id}:25`, 'Ch 4 late mark'],
    ]) {
      const r = await fetch(`${activeSrv.baseUrl}/api/annotations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-alexandria-token': activeSrv.token },
        body: JSON.stringify({
          workId: work.id,
          textId: tid,
          block: blk,
          start: 0,
          end: 26,
          quote: `Chapter ${tid === ch3Id ? 3 : 4}, paragraph ${tid === ch3Id ? 18 : 25}.`,
          kind: 'note',
          note: label,
        }),
      }).then(x => x.json());
      ok(r?.annotation?.id, `created ${label}`);
    }

    const scenarios = [
      { label: 'Proof 1920 facing', theme: 'proof', light: 'night', w: 1920, h: 1080, turned: true },
      { label: 'Mordant 1280 facing', theme: 'mordant', light: 'day', w: 1280, h: 800, turned: true },
      { label: 'Proof 1920 scrolled', theme: 'proof', light: 'night', w: 1920, h: 1080, turned: false },
    ];

    for (const sc of scenarios) {
      const ctx = await browser.newContext({ viewport: { width: sc.w, height: sc.h }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, activeSrv);
      const page = await ctx.newPage();
      await page.goto(`${activeSrv.baseUrl}/?fresh&theme=${sc.theme}&light=${sc.light}#reader/${ch1Id}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.book .blk', { timeout: 15000 });
      const isTurned = await page.locator('.book.turned').count();
      if (sc.turned && !isTurned) {
        await page.click('.read-foot button:text-is("Pages")');
        await page.waitForSelector('.book.turned .blk', { timeout: 10000 });
      } else if (!sc.turned && isTurned) {
        await page.click('.read-foot button:text-is("Pages")');
        await page.waitForSelector('.book.scrolled .blk', { timeout: 10000 });
      }
      await page.waitForFunction(() => AX.state.page.bookPages?.complete && AX.state.page.bookPages?.certain, null, { timeout: 25000 });

      // Walk every chapter with marks so each chapter is laid out live and its leaf page is read directly.
      const leafByNote = new Map();
      for (const tid of [ch1Id, ch2Id, ch3Id, ch4Id]) {
        await page.evaluate((id) => { location.hash = `#reader/${id}`; }, tid);
        await page.waitForSelector(`.book[data-text="${tid}"] .blk`, { timeout: 10000 });
        await page.waitForFunction((id) => AX.state.page?.id === id && AX.state.page.bookPages?.certain, tid, { timeout: 10000 });
        const chMarks = await page.evaluate(async (id) => {
          const { rangeOf } = await import('/ui/reader/offsets.js');
          const P = AX.state.page;
          const out = [];
          for (const m of (P.chapter.marks || []).filter(x => !x.draft && x.note)) {
            const entry = P.blocks.get(m.block);
            if (!entry?.el) continue;
            let leafPage;
            if (P.flow.type.turned) {
              const at = m.start || 0;
              const r = entry.el._text ? rangeOf(entry.el, at, Math.min(entry.el._text.length, at + 1))?.getClientRects()[0] || entry.el.getClientRects()[0] : entry.el.getClientRects()[0];
              const cRect = P.col.getBoundingClientRect();
              const from = r.left - cRect.left + P.col.scrollLeft;
              const colIdx = Math.max(0, Math.floor((from + 2) / (P.flow.geo.measure + P.flow.geo.fold)));
              const sheetIdx = P.flow.geo.spread ? Math.floor(colIdx / 2) : colIdx;
              const [fl, fr] = P.bookPages.folioPair(P, sheetIdx, P.flow.geo.spread, false);
              leafPage = Number((P.flow.geo.spread ? (colIdx % 2 === 0 ? fl : fr) : fr || fl).replace(/,/g, ''));
            } else {
              leafPage = Number(P.bookPages.placeLabel({ textId: id, block: m.block, start: m.start || 0 }).replace(/,/g, ''));
            }
            out.push({ note: m.note, leafPage });
          }
          return out;
        }, tid);
        for (const item of chMarks) leafByNote.set(item.note, item.leafPage);
      }
      ok(leafByNote.size >= 9, `${sc.label}: expected >=9 marks across 4 chapters, got ${leafByNote.size}`);

      // While on Chapter 4, open Reader's Contents -> Notes panel so Chapters 1, 2, 3 are non-active chapters.
      await page.keyboard.press('c');
      await page.waitForSelector('.page-panel:not([hidden])', { timeout: 6000 });
      await page.click('.page-panel button:text-is("Notes")');
      await page.waitForSelector('.page-panel .pp-row .pp-p', { timeout: 6000 });
      const panelByNote = await page.evaluate(() => {
        const out = {};
        for (const el of document.querySelectorAll('.page-panel .pp-row')) {
          const note = el.querySelector('.pp-note')?.textContent?.trim() || '';
          const pg = Number((el.querySelector('.pp-p')?.textContent || '').replace(/,/g, ''));
          if (note && pg) out[note] = pg;
        }
        return out;
      });
      await page.keyboard.press('Escape');

      // Open the Book Page and compare every single mark across all three surfaces.
      await page.evaluate((id) => { location.hash = `#library/${id}/details`; }, work.id);
      await page.waitForSelector('.bs-item .bs-pg', { timeout: 10000 });
      await page.waitForTimeout(200);
      const bookByNote = await page.evaluate(() => {
        const out = {};
        for (const el of document.querySelectorAll('.bs-item')) {
          const note = el.querySelector('.bs-snip-n')?.textContent?.trim() || '';
          const pg = Number((el.querySelector('.bs-pg')?.textContent || '').replace(/^p\.\s*/, '').replace(/,/g, ''));
          if (note && pg) out[note] = pg;
        }
        return out;
      });

      for (const [note, leafPage] of leafByNote) {
        const panelPage = panelByNote[note];
        const bookPage = bookByNote[note];
        equal(panelPage, leafPage, `${sc.label}: Reader Notes list matches leaf for "${note}"`);
        equal(bookPage, leafPage, `${sc.label}: Book Page matches leaf for "${note}"`);
      }
      await ctx.close();
    }
  });
} finally {
  await browser.close();
  await activeSrv.stop(false);
  await fs.rm(srv.archiveDir, { recursive: true, force: true }).catch(() => {});
  runner.finish();
}
