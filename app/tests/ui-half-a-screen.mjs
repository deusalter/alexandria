#!/usr/bin/env node
// Half-a-screen & narrow-window geometry, plus small left-bar/Reader mends:
// 1. Narrow windows (1024x768, 960x1040, 720x900 — including small text size and pharos-rail-in) keep the left bar folded
//    unasked; #rail-corner clears top-left page titles and hides over panels.
// 2. Studio writing at 960x1040 with Find open shifts .writing-page beside the panel (0px manuscript overlap).
// 3. Reader foot keeps the book title legible beside a long "Back to …" jump label at 960x1040.
// 4. Bar over a book at 1920x1080 keeps Contents / Notes / Marks tabs on a single line.
// 5. Explain and Ask cards stay above .read-foot ("Back to …") even when body.book-away is set.
// 6. Resizing 1920x1080 -> 960x1040 -> 1920x1080 keeps hand-folded Library folded and Studio writing caret intact.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-half-screen-'));
await generateSyntheticArchive({ archiveDir: archive, books: 3, chapters: 4, notes: 6, manuscripts: 1, memories: 2, seed: 61, force: true });

const msId = 'ms-half-ledger';
const msDir = path.join(archive, 'manuscripts', msId);
fs.mkdirSync(msDir, { recursive: true });
fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
  id: msId,
  title: 'The Saltings Ledger',
  kind: 'novel',
  chapters: [
    { n: 1, title: 'Low Water at the Mole', file: '01.md' },
    { n: 2, title: 'The Soundings', file: '02.md' },
  ],
}, null, 2));
fs.writeFileSync(path.join(msDir, '01.md'), '# Low Water at the Mole\n\n' + Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1}: The tide ebbed along the old sea wall while lantern light crossed the wet stone.`).join('\n\n') + '\n');
fs.writeFileSync(path.join(msDir, '02.md'), '# The Soundings\n\nMorning fog stood along the channel buoys.\n');

const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();
const errors = [];

try {
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
  const work = corpus.works[0];
  const texts = (await (await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work.id)}/texts`, { headers: srv.headers })).json()).texts;
  const ch1 = texts[0].id;
  const ch2 = (texts[1] || texts[0]).id;

  // Seed one highlight & one note on ch1 so the Reader bar shows Contents, Notes, and Marks tabs together.
  await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ textId: ch1, block: 'p-1', start: 0, end: 12, quote: 'The morning', kind: 'highlight', color: 'amber' }),
  });
  await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ textId: ch1, block: 'p-2', start: 0, end: 10, quote: 'Second', kind: 'note', note: 'A margin note' }),
  });

  const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));

  await runner.check('1. Narrow windows (1024, 960, 720) keep left bar folded unasked and #rail-corner clears titles, panels, and Notes .nt-col', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });

    // Even at small root font size (14px) and with pharos-rail-in class, bar stays folded off-screen and never covers Library
    const narrowCheck = await page.evaluate(() => {
      document.documentElement.style.fontSize = '14px';
      document.body.classList.add('pharos-rail-in');
      dispatchEvent(new Event('resize'));
      const hr = document.getElementById('head').getBoundingClientRect();
      const firstBook = document.querySelector('.page.library .shelf [id^="book-"]');
      const br = firstBook?.getBoundingClientRect();
      const hit = br ? document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2) : null;
      const res = {
        folded: document.documentElement.dataset.railFolded === 'true',
        peek: Boolean(document.documentElement.dataset.railPeek),
        headRight: Math.round(hr.right),
        bookReachable: Boolean(hit && !document.getElementById('head').contains(hit)),
      };
      document.body.classList.remove('pharos-rail-in');
      document.documentElement.style.fontSize = '';
      dispatchEvent(new Event('resize'));
      return res;
    });
    assert.deepEqual(narrowCheck, { folded: true, peek: false, headRight: narrowCheck.headRight, bookReachable: true });
    assert.ok(narrowCheck.headRight <= 0, `folded bar at 1024px must stay off-screen, got headRight=${narrowCheck.headRight}`);

    // At 1024x768, 960x1040, and 720x900, #rail-corner is visible and clears top-left page titles
    for (const [w, h] of [[1024, 768], [960, 1040], [720, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const [hash, sel] of [
        ['#library', '.page.library .lib-lead h1'],
        [`#studio/${msId}/home`, '.page.studio-table .tb-title-text'],
        ['#settings/look', '.page.settings .set-nav a'],
      ]) {
        await page.evaluate(x => window.AX.go(x), hash);
        await page.waitForSelector(sel, { timeout: 10000 });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        const geo = await page.evaluate((s) => {
          const corner = document.getElementById('rail-corner');
          const el = document.querySelector(s);
          const sr = corner && !corner.hidden && getComputedStyle(corner).display !== 'none' ? corner.getBoundingClientRect() : null;
          const er = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          const textLeft = er.left + parseFloat(cs.paddingLeft || '0');
          return {
            cornerW: sr ? Math.round(sr.width) : 0,
            cornerH: sr ? Math.round(sr.height) : 0,
            cornerRight: sr ? Math.round(sr.right) : 0,
            cornerBottom: sr ? Math.round(sr.bottom) : 0,
            textLeft: Math.round(textLeft),
            textTop: Math.round(er.top),
          };
        }, sel);
        assert.ok(geo.cornerW > 0 && geo.cornerH > 0, `${w}x${h} ${hash}: #rail-corner must be visible: ${JSON.stringify(geo)}`);
        assert.ok(geo.textLeft >= geo.cornerRight + 2 || geo.textTop >= geo.cornerBottom, `${w}x${h} ${hash}: #rail-corner overlapped ${sel}: ${JSON.stringify(geo)}`);
      }
    }

    // Notes folded at 960x1040: #rail-corner stays visible and sits cleanly above .nt-col controls
    await page.setViewportSize({ width: 960, height: 1040 });
    await page.evaluate(() => window.AX.go('#human-memory'));
    await page.waitForSelector('#main .nts > .nt-col', { timeout: 10000 });
    const notesCorner = await page.evaluate(() => {
      const corner = document.getElementById('rail-corner');
      const visible = Boolean(corner && !corner.hidden && getComputedStyle(corner).display !== 'none');
      const cr = visible ? corner.getBoundingClientRect() : null;
      const first = document.querySelector('#main .nts > .nt-col :is(input, button, a)');
      const fr = first ? first.getBoundingClientRect() : null;
      return {
        visible,
        cornerW: cr ? Math.round(cr.width) : 0,
        cornerBottom: cr ? Math.round(cr.bottom) : 0,
        cornerRight: cr ? Math.round(cr.right) : 0,
        firstTop: fr ? Math.round(fr.top) : null,
        firstLeft: fr ? Math.round(fr.left) : null,
      };
    });
    assert.ok(notesCorner.visible && notesCorner.cornerW > 0, `folded Notes must keep #rail-corner visible: ${JSON.stringify(notesCorner)}`);
    if (notesCorner.firstTop !== null) {
      assert.ok(notesCorner.firstTop >= notesCorner.cornerBottom - 1 || notesCorner.firstLeft >= notesCorner.cornerRight + 1, `folded Notes #rail-corner overlapped .nt-col: ${JSON.stringify(notesCorner)}`);
    }

    // Choosing a place from the overlaid bar at 960x1040 dismisses the overlay
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 3000 });
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 10000 });
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 3000 });
  });

  await runner.check('2. Studio Find panel at 960x1040 clears manuscript prose and hides #rail-corner', async () => {
    await page.setViewportSize({ width: 960, height: 1040 });
    await page.evaluate(id => window.AX.go(`#studio/${id}/01`), msId);
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    const cornerBefore = await page.evaluate(() => {
      const corner = document.getElementById('rail-corner');
      if (!corner || corner.hidden || getComputedStyle(corner).display === 'none') return { visible: false, w: 0, h: 0 };
      const r = corner.getBoundingClientRect();
      return { visible: true, w: Math.round(r.width), h: Math.round(r.height) };
    });
    assert.ok(cornerBefore.visible && cornerBefore.w > 0 && cornerBefore.h > 0, `Studio writing must show #rail-corner before Find opens: ${JSON.stringify(cornerBefore)}`);
    await page.keyboard.press('Control+f');
    await page.waitForSelector('.desk-panel:not([hidden])', { timeout: 8000 });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const desk = await page.evaluate(() => {
      const panel = document.querySelector('.desk-panel:not([hidden])').getBoundingClientRect();
      const line = document.querySelector('.writing-page .cm-content .cm-line').getBoundingClientRect();
      const corner = document.getElementById('rail-corner');
      const cornerDisp = corner ? getComputedStyle(corner).display : 'none';
      return { panelRight: Math.round(panel.right), lineLeft: Math.round(line.left), cornerDisp };
    });
    assert.ok(desk.lineLeft >= desk.panelRight - 1, `Studio Find must not cover manuscript at 960x1040: ${JSON.stringify(desk)}`);
    assert.equal(desk.cornerDisp, 'none', '#rail-corner must hide while Studio panel is open');
    await page.keyboard.press('Escape');
  });

  await runner.check('3. Reader foot keeps book title legible beside a long "Back to …" jump label at 960x1040', async () => {
    await page.setViewportSize({ width: 960, height: 1040 });
    await page.evaluate(id => window.AX.go(`#reader/${id}`), ch1);
    await page.waitForSelector('.reading-host > .read-foot', { timeout: 15000 });
    const footGeo = await page.evaluate(() => {
      const place = document.querySelector('.reading-host > .read-foot .read-place');
      const book = place?.querySelector('.read-book');
      if (!place || !book) return null;
      let wb = place.querySelector('.way-back');
      if (!wb) {
        wb = document.createElement('button');
        wb.className = 'way-back';
        wb.type = 'button';
        book.after(wb);
      }
      wb.hidden = false;
      wb.textContent = 'Back to EXTRACTS. (Supplied by a Sub-Sub-Librarian)';
      const br = book.getBoundingClientRect();
      const wr = wb.getBoundingClientRect();
      return { bookW: Math.round(br.width), wayW: Math.round(wr.width) };
    });
    assert.ok(footGeo && footGeo.bookW >= 65, `Book title in Reader foot was crushed beside Back to: ${JSON.stringify(footGeo)}`);
    assert.ok(footGeo.wayW <= 260, `Back to label should stay capped in Reader foot: ${JSON.stringify(footGeo)}`);
  });

  await runner.check('4. Bar over a book at 1920x1080 keeps Contents, Notes, and Marks tabs on one line', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(id => window.AX.go(`#reader/${id}`), ch1);
    await page.waitForSelector('.book .blk', { timeout: 15000 });
    // Ensure facing pages so the narrowest peeking bar width (~220-240px) is tested
    if (!(await page.locator('.book.turned').count())) {
      await page.locator('.read-foot button', { hasText: 'Pages' }).click();
      await page.waitForSelector('.book.turned', { timeout: 10000 });
    }
    await page.locator('#rail-edge').click({ force: true });
    await page.waitForSelector('#rail-here .rh-tabs button', { timeout: 6000 });
    const tabs = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('#rail-here .rh-tabs button')];
      return btns.map(b => ({ text: b.textContent.trim(), top: Math.round(b.getBoundingClientRect().top) }));
    });
    assert.ok(tabs.length >= 3, `expected Contents/Notes/Marks tabs, got ${JSON.stringify(tabs)}`);
    const tops = tabs.map(t => t.top);
    assert.ok(Math.max(...tops) - Math.min(...tops) <= 2, `Reader bar tabs wrapped onto two lines: ${JSON.stringify(tabs)}`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 3000 });
  });

  await runner.check('5. Explain and Ask cards stay above .read-foot ("Back to …") even when body.book-away is set', async () => {
    await page.setViewportSize({ width: 960, height: 1040 });
    await page.evaluate(id => window.AX.go(`#reader/${id}`), ch1);
    await page.waitForSelector('.book .blk', { timeout: 15000 });
    await page.evaluate(() => { document.body.classList.add('book-away'); });
    // Select a word near the bottom of the visible viewport and open Explain (e)
    await page.evaluate(() => {
      const footTop = document.querySelector('.reading-host > .read-foot')?.getBoundingClientRect().top || window.innerHeight - 48;
      const blks = [...document.querySelectorAll('.book .column .blk')].filter(b => {
        const r = b.getBoundingClientRect();
        return r.top > 120 && r.bottom < footTop - 8;
      });
      const target = blks[blks.length - 1] || document.querySelector('.book .column .blk');
      const w = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
      const n = w.nextNode();
      if (n && n.nodeValue.length >= 6) {
        const rg = document.createRange();
        rg.setStart(n, 0);
        rg.setEnd(n, Math.min(18, n.nodeValue.length));
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(rg);
      }
    });
    await page.keyboard.press('e');
    await page.waitForSelector('.ex-leaf:not([hidden]), .ex-card:not([hidden])', { timeout: 8000 });
    const exGeo = await page.evaluate(() => {
      const card = document.querySelector('.ex-leaf:not([hidden]), .ex-card:not([hidden])').getBoundingClientRect();
      const foot = document.querySelector('.reading-host > .read-foot').getBoundingClientRect();
      return { cardBottom: Math.round(card.bottom), footTop: Math.round(foot.top) };
    });
    assert.ok(exGeo.cardBottom <= exGeo.footTop + 1, `Explain card covered Reader foot: ${JSON.stringify(exGeo)}`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.ex-leaf:not([hidden]), .ex-card:not([hidden])'), null, { timeout: 4000 });

    // Open Ask (@) with body.book-away set -> must also stay clear of .read-foot
    await page.evaluate(() => { document.body.classList.add('book-away'); });
    await page.keyboard.press('@');
    await page.waitForSelector('.dl-leaf:not([hidden]), .dlg:not([hidden])', { timeout: 8000 });
    const askGeo = await page.evaluate(() => {
      const card = document.querySelector('.dl-leaf:not([hidden]), .dlg:not([hidden])').getBoundingClientRect();
      const foot = document.querySelector('.reading-host > .read-foot').getBoundingClientRect();
      return { cardBottom: Math.round(card.bottom), footTop: Math.round(foot.top) };
    });
    assert.ok(askGeo.cardBottom <= askGeo.footTop + 1, `Ask card covered Reader foot: ${JSON.stringify(askGeo)}`);
    await page.keyboard.press('Escape');
  });

  await runner.check('6. Resizing 1920 -> 960 -> 1920 preserves hand-folded Library and Studio writing caret', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => window.AX.go('#library'));
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    await page.setViewportSize({ width: 960, height: 1040 });
    await page.waitForTimeout(100);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.railFolded === 'true'), true, 'hand-folded Library bar must stay folded after full->half->full resize');
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);

    // Studio writing caret survives full -> half -> full resize
    await page.evaluate(id => window.AX.go(`#studio/${id}/01`), msId);
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await page.locator('.writing-page .cm-content').click();
    await page.keyboard.press('End');
    await page.keyboard.type('X');
    const before = await page.evaluate(() => {
      const sel = getSelection();
      return { inEd: Boolean(document.querySelector('.cm-content')?.contains(document.activeElement)), off: sel?.anchorOffset ?? -1 };
    });
    await page.setViewportSize({ width: 960, height: 1040 });
    await page.waitForTimeout(120);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(120);
    const after = await page.evaluate(() => {
      const sel = getSelection();
      return { inEd: Boolean(document.querySelector('.cm-content')?.contains(document.activeElement)), off: sel?.anchorOffset ?? -1 };
    });
    assert.deepEqual(after, before, 'Studio writing focus and caret must survive full->half->full resize');
  });

  await ctx.close();
  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
  fs.rmSync(archive, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
