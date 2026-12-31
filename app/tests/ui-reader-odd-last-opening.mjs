#!/usr/bin/env node
// Regression test for facing-pages last opening on odd-length chapters (where the right page is .blank):
// - No-op Type choice (Alt+Y clicking an already-chosen option) must keep scrollLeft on the last opening (not step back one column).
// - Adding/settling a mark on the last opening must keep scrollLeft on the last opening.
// - Applying page.fold (both keeping all paragraphs and collapsing to fewer sheets) must keep scrollLeft aligned to its sheet.
// Tested at 1280x800 (Mordant day) and 1920x1080 (Proof night) with the left bar.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-odd-last-'));
let srv = null;
let browser = null;

function makeParas(n, label) {
  return Array.from({ length: n }, (_, i) =>
    `${label} paragraph ${i + 1}. The harbour bell sounded twice before the morning tide turned across the stone breakwater, and the lanterns along the western quay still burned pale against the grey salt mist while the coasters swung slowly to their anchors.`,
  );
}

try {
  await ensureArchiveLayout(root);
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  // Several chapter lengths so every viewport (1280x800 and 1920x1080) has at least one odd-page chapter (>= 3 pages, .blank right page).
  const { work } = await importEpubApi(
    base,
    createSampleEpub({
      title: 'Odd Openings',
      author: 'Ada Wick',
      chapters: [
        { title: 'Chapter One', body: makeParas(11, 'One') },
        { title: 'Chapter Two', body: makeParas(16, 'Two') },
        { title: 'Chapter Three', body: makeParas(21, 'Three') },
        { title: 'Chapter Four', body: makeParas(27, 'Four') },
        { title: 'Chapter Five', body: makeParas(33, 'Five') },
      ],
    }),
    'odd-openings.epub',
    srv.token,
  );
  const textsRes = await (await fetch(`${base}/api/works/${work.id}/texts?include=blocks`, { headers })).json();
  const chapters = textsRes.texts || textsRes;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => errors.push(e.message));

  for (const [theme, light, vp] of [
    ['mordant', 'day', { width: 1280, height: 800 }],
    ['proof', 'night', { width: 1920, height: 1080 }],
  ]) {
    await runner.check(`${vp.width}x${vp.height} (${theme} ${light}): last opening of odd-length chapter stays put on Type no-op, mark, and page.fold`, async () => {
      await page.setViewportSize(vp);
      await page.goto(`${base}/ui/index.html?fresh&nohint&nav=left&theme=${theme}&light=${light}#reader/${chapters[0].id}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      // Switch to facing pages if currently scrolling
      if (!await page.locator('.book.turned.spread').count()) {
        await page.keyboard.press('p');
        await page.waitForSelector('.book.turned.spread .blk');
      }

      // Find a chapter whose facing-pages layout has an odd page count >= 3 (so the last opening has a .blank right page).
      let oddChapter = null;
      for (const ch of chapters) {
        await page.evaluate(id => AX.go(`#reader/${id}`), ch.id);
        await page.waitForFunction(id => window.AX?.state?.page?.flow?.active?.id === id && document.querySelector('.book.turned.spread .blk'), ch.id);
        const info = await page.evaluate(() => {
          const P = window.AX.state.page.flow.active;
          return {
            pages: P.pages,
            sheets: P.sheets,
            hasBlank: Boolean(P.col.querySelector(':scope > .blank')),
          };
        });
        if (info.pages >= 3 && info.pages % 2 === 1 && info.hasBlank && info.sheets >= 2) {
          oddChapter = ch;
          break;
        }
      }
      assert.ok(oddChapter, `${vp.width}x${vp.height}: expected at least one odd-length chapter with .blank`);

      // Jump to the last opening of that chapter.
      await page.evaluate(async () => {
        const { flow } = window.AX.state.page;
        flow.edge(true);
        flow.arrive();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      });

      const snapshot = () => page.evaluate(() => {
        const { flow } = window.AX.state.page;
        const P = flow.active;
        const c = P.col.getBoundingClientRect();
        const mid = c.left + c.width / 2;
        const visibleBlocks = [...P.col.querySelectorAll('[data-block]')].filter(b => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.right > c.left + 2 && r.left < c.right - 2;
        });
        const onLeft = visibleBlocks.filter(b => b.getBoundingClientRect().left < mid);
        const onRight = visibleBlocks.filter(b => b.getBoundingClientRect().left >= mid);
        return {
          scrollLeft: Math.round(P.col.scrollLeft),
          sheet: flow.sheetIndex,
          sheets: P.sheets,
          pages: P.pages,
          hasBlank: Boolean(P.col.querySelector(':scope > .blank')),
          leftBlockIds: onLeft.map(b => b.dataset.block),
          rightBlockIds: onRight.map(b => b.dataset.block),
        };
      });

      const before = await snapshot();
      assert.equal(before.sheet, before.sheets - 1, `expected last sheet: ${JSON.stringify(before)}`);
      assert.equal(before.hasBlank, true, `expected .blank on odd-length chapter: ${JSON.stringify(before)}`);
      assert.ok(before.scrollLeft > 0, `expected positive scrollLeft on last opening: ${JSON.stringify(before)}`);
      assert.ok(before.leftBlockIds.length > 0 && before.rightBlockIds.length === 0, `expected prose on left page only with blank right page: ${JSON.stringify(before)}`);

      // 1. Alt+Y and click an already-pressed choice (triggers setType fast path with unchanged geometry).
      await page.keyboard.press('Alt+y');
      await page.waitForSelector('.type-sheet:not([hidden])');
      const pressedChoice = page.locator('.type-sheet button[aria-pressed="true"]').first();
      assert.ok(await pressedChoice.count(), 'expected an already-pressed choice in Type sheet');
      await pressedChoice.click();
      await page.waitForTimeout(80);
      const afterTypeNoop = await snapshot();
      assert.equal(afterTypeNoop.scrollLeft, before.scrollLeft, `${vp.width}x${vp.height} Alt+Y no-op shifted scrollLeft: ${before.scrollLeft} -> ${afterTypeNoop.scrollLeft}`);
      assert.equal(afterTypeNoop.sheet, before.sheet, `${vp.width}x${vp.height} Alt+Y no-op changed sheet`);
      assert.deepEqual(afterTypeNoop.rightBlockIds, [], `${vp.width}x${vp.height} Alt+Y no-op shifted left text onto right page: ${JSON.stringify(afterTypeNoop)}`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.type-sheet', { state: 'hidden' });

      // 2. Add a mark + note on the last opening and force under()/count() recount -> scrollLeft stays put.
      const targetBlockId = before.leftBlockIds[0];
      await page.evaluate(async ({ workId, textId, blockId }) => {
        const { addNote } = await import('/ui/js/notes.js');
        const P = window.AX.state.page.flow.active;
        const el = P.blocks.get(blockId)?.el;
        const quote = (el?._text || '').slice(0, 32).trim();
        await addNote({ workId, textId, target: blockId, targetType: 'block', kind: 'note', quote, start: 0, end: quote.length, note: 'Odd opening mark' });
        P.recount = true;
        window.AX.state.page.flow.settle(P);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      }, { workId: work.id, textId: oddChapter.id, blockId: targetBlockId });

      const afterMark = await snapshot();
      assert.equal(afterMark.scrollLeft, before.scrollLeft, `${vp.width}x${vp.height} mark/recount shifted scrollLeft: ${before.scrollLeft} -> ${afterMark.scrollLeft}`);
      assert.equal(afterMark.sheet, before.sheet, `${vp.width}x${vp.height} mark/recount changed sheet`);
      assert.deepEqual(afterMark.rightBlockIds, [], `${vp.width}x${vp.height} mark/recount shifted text onto right page: ${JSON.stringify(afterMark)}`);

      // 3. Apply agent page.fold keeping every paragraph (triggers setType fast path with unchanged sheet count).
      const allBlockIds = oddChapter.blocks.map(b => b.id);
      const keepAllRes = await page.evaluate(async ({ text, keep }) => {
        const { hand } = await import('/ui/js/hand.js');
        const res = await hand.direct([{ agent: 'claude', verb: 'page.fold', target: {}, params: { text, keep }, reason: 'Keep all' }]);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return res;
      }, { text: oddChapter.id, keep: allBlockIds });
      assert.equal(keepAllRes?.[0]?.status, 'applied', `page.fold (keep all) failed: ${JSON.stringify(keepAllRes)}`);

      const afterFoldAll = await snapshot();
      assert.equal(afterFoldAll.scrollLeft, before.scrollLeft, `${vp.width}x${vp.height} page.fold (keep all) shifted scrollLeft: ${before.scrollLeft} -> ${afterFoldAll.scrollLeft}`);
      assert.equal(afterFoldAll.sheet, before.sheet, `${vp.width}x${vp.height} page.fold (keep all) changed sheet`);
      assert.deepEqual(afterFoldAll.rightBlockIds, [], `${vp.width}x${vp.height} page.fold (keep all) shifted text onto right page: ${JSON.stringify(afterFoldAll)}`);

      // Step back, then fold down to the first paragraph (shrinks sheet count; sheet clamps cleanly and scrollLeft matches to(P, sheet)).
      const shrinkRes = await page.evaluate(async ({ text, first }) => {
        const { hand } = await import('/ui/js/hand.js');
        await hand.stepBack();
        const res = await hand.direct([{ agent: 'claude', verb: 'page.fold', target: {}, params: { text, keep: [first] }, reason: 'Fold rest' }]);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return res;
      }, { text: oddChapter.id, first: allBlockIds[0] });
      assert.equal(shrinkRes?.[0]?.status, 'applied', `page.fold (shrink) failed: ${JSON.stringify(shrinkRes)}`);

      const afterFoldShrink = await page.evaluate(() => {
        const { flow } = window.AX.state.page;
        const P = flow.active;
        const stride = flow.geo.spread ? (flow.geo.measure + flow.geo.fold) * 2 : (flow.geo.measure + flow.geo.fold);
        return {
          sheet: flow.sheetIndex,
          sheets: P.sheets,
          scrollLeft: Math.round(P.col.scrollLeft),
          expectedScrollLeft: Math.round(flow.sheetIndex * stride),
        };
      });
      assert.ok(afterFoldShrink.sheets < before.sheets, `${vp.width}x${vp.height} fold-shrink should reduce sheets: ${JSON.stringify(afterFoldShrink)} vs ${before.sheets}`);
      assert.ok(afterFoldShrink.sheet <= afterFoldShrink.sheets - 1, `${vp.width}x${vp.height} sheet must clamp within reduced sheets`);
      assert.ok(Math.abs(afterFoldShrink.scrollLeft - afterFoldShrink.expectedScrollLeft) <= 2, `${vp.width}x${vp.height} scrollLeft misaligned after shrink fold: ${JSON.stringify(afterFoldShrink)}`);

      // Clean up fold for the next pass.
      await page.evaluate(async () => {
        const { hand } = await import('/ui/js/hand.js');
        await hand.stepBack();
      });
    });
  }

  await runner.check('no uncaught page errors', async () => {
    assert.deepEqual(errors, []);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
