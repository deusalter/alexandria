#!/usr/bin/env node
// Verifies:
// 1. Resizing the window with Ask open (bar docked or folded, scrolled and turned pages) keeps the reader on the same words.
// 2. Unsent words typed in Ask survive reloads and a full server restart, scoped per book and per place, until sent or emptied.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setConversationRunner, resetConversationRunner } from '../server/agents/cli.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ask-resize-draft-'));
let srv = null;
let browser = null;

setConversationRunner(async ({ prompt, onDelta }) => {
  onDelta('Answer to: ' + String(prompt || '').slice(0, 60));
});

const startApp = async () => {
  const s = await startServer({ archiveDir, port: 0 });
  return { raw: s, baseUrl: `http://${s.host}:${s.port}`, token: s.token, headers: { 'X-Alexandria-Token': s.token } };
};

const longBody = (tag) => Array.from({ length: 48 }, (_, i) =>
  `${tag} paragraph ${i + 1}: along the northern headland the tide fell back from the basalt ledges, leaving clear salt pools beneath ribbons of bladderwrack where the surveyor set his brass tripod before dusk and watched the barometer fall steadily through the evening mist.`);

try {
  srv = await startApp();
  const { work: work1 } = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'Harbour Soundings', author: 'Clara Fenwick', chapters: [{ title: 'Chapter 1', body: longBody('Harbour') }] }),
    'harbour.epub',
    srv.token,
  );
  const { work: work2 } = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'Meridian Notes', author: 'Arthur Finch', chapters: [{ title: 'Chapter 1', body: longBody('Meridian') }] }),
    'meridian.epub',
    srv.token,
  );
  const text1 = JSON.parse(fs.readFileSync(path.join(srv.archiveDir || archiveDir, 'books', work1.id, 'meta.json'), 'utf8')).toc[0].textId;
  const text2 = JSON.parse(fs.readFileSync(path.join(srv.archiveDir || archiveDir, 'books', work2.id, 'meta.json'), 'utf8')).toc[0].textId;

  browser = await launchBrowser();
  const makePage = async (s, vp = { width: 1920, height: 1080 }) => {
    const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
    await authenticateContext(ctx, s);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    return { ctx, page };
  };

  await runner.check('Resizing the window with Ask open keeps the reader on the same words (scrolled and turned, bar docked)', async () => {
    const { ctx, page } = await makePage(srv, { width: 1920, height: 1080 });
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${text1}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      await page.evaluate(async () => {
        const { store } = await import('/ui/js/store.js');
        store.set('type', { ...store.get('type', {}), turned: false }, { immediate: true });
        store.set('nav.keep.reader', true, { immediate: true });
        await store.settled();
      });
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book.scrolled .blk');

      // Scroll mid-chapter on one scrolled page with the left bar docked.
      await page.evaluate(() => { document.querySelector('.page-run').scrollTop = 2400; });
      await page.waitForTimeout(200);
      const visibleBlock = () => page.evaluate(() => {
        const run = document.querySelector('.page-run');
        const sr = run.getBoundingClientRect();
        const col = document.querySelector('.book .column');
        const cr = col.getBoundingClientRect();
        const turned = document.querySelector('.book')?.classList.contains('turned');
        const hit = [...col.querySelectorAll('[data-block]')].find((b) =>
          [...b.getClientRects()].some((r) =>
            r.width > 1 && r.height > 1
            && (turned ? r.right > cr.left + 2 && r.left < cr.right - 2 : true)
            && r.bottom > sr.top + 2 && r.top < sr.bottom - 2));
        return {
          block: hit?.dataset.block || null,
          num: Number(hit?.dataset.block?.split(':').at(-1) || 0),
          scrollTop: Math.round(run.scrollTop),
        };
      });

      const before = await visibleBlock();
      assert.ok(before.num >= 8, `Expected mid-chapter paragraph before resize, got ${JSON.stringify(before)}`);

      await page.keyboard.press('a');
      await page.waitForSelector('.dlg .dl-line:focus');
      await page.locator('.dlg .dl-line').fill('Keeping my place while resizing');

      // Narrow 1920x1080 -> 1280x800 -> widen back to 1920x1080 -> narrow 960x720 -> widen back to 1920x1080.
      for (const vp of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }, { width: 960, height: 720 }, { width: 1920, height: 1080 }]) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(260);
        const cur = await visibleBlock();
        assert.ok(
          Math.abs(cur.num - before.num) <= 3 && cur.num > 2,
          `Scrolled reader must keep reading place at ${vp.width}x${vp.height}: before=${JSON.stringify(before)}, now=${JSON.stringify(cur)}`,
        );
      }
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), 'Keeping my place while resizing', 'Ask draft stays intact through window resizes');
      await page.locator('.dlg .dl-line').fill('');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });

      // Turned pages with bar docked: turn 4 pages forward, open Ask, resize 1920 -> 1280 -> 1920.
      await page.evaluate(async () => {
        const { store } = await import('/ui/js/store.js');
        store.set('type', { ...store.get('type', {}), turned: true }, { immediate: true });
        await store.settled();
      });
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book.turned .blk');
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(100);
      }
      const beforeTurned = await visibleBlock();
      assert.ok(beforeTurned.num >= 8, `Expected later turned page before resize, got ${JSON.stringify(beforeTurned)}`);
      await page.keyboard.press('a');
      await page.waitForSelector('.dlg .dl-line');
      for (const vp of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(260);
        const cur = await visibleBlock();
        assert.ok(
          Math.abs(cur.num - beforeTurned.num) <= 4 && cur.num > 2,
          `Turned reader must keep reading place at ${vp.width}x${vp.height}: before=${JSON.stringify(beforeTurned)}, now=${JSON.stringify(cur)}`,
        );
      }
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });
    } finally {
      await ctx.close();
    }
  });

  await runner.check('Unsent Ask words survive reload and a full server restart, scoped per book and place, until sent or emptied', async () => {
    const { ctx, page } = await makePage(srv, { width: 1280, height: 800 });
    const settleStore = (p) => p.evaluate(async () => (await import('/ui/js/store.js')).store.settled());
    try {
      // 1. Type in Book 1 and reload WITHOUT closing Ask -> draft survives.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${text1}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      await page.keyboard.press('a');
      await page.waitForSelector('.dlg .dl-line:focus');
      await page.locator('.dlg .dl-line').fill('Why does the harbour fog lift at noon?');
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      await page.keyboard.press('a');
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), 'Why does the harbour fog lift at noon?', 'Draft survives reload while Ask was open');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });

      // 2. Book 2 has its own separate draft (Book 1's draft does not leak into Book 2).
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${text2}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      await page.keyboard.press('a');
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), '', 'Book 1 draft must not leak into Book 2');
      await page.locator('.dlg .dl-line').fill('What is the meridian line?');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });

      // 3. Library has its own separate draft.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
      await page.waitForSelector('.page.library');
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), '', 'Book drafts must not leak into Library');
      await page.locator('.dlg .dl-line').fill('Which books mention fog?');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });
      await settleStore(page);
    } finally {
      await ctx.close();
    }

    // 4. Full app/server restart on a new port + brand-new browser context (empty localStorage).
    await srv.raw.close();
    srv = await startApp();
    const { ctx: ctx2, page: page2 } = await makePage(srv, { width: 1280, height: 800 });
    try {
      // Book 1 draft survived restart.
      await page2.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${text1}`, { waitUntil: 'load' });
      await page2.waitForSelector('.book .blk');
      await page2.keyboard.press('a');
      await page2.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page2.locator('.dlg .dl-line').inputValue(), 'Why does the harbour fog lift at noon?', 'Book 1 draft must survive full restart');

      // Sending Book 1 draft clears it across reloads.
      await page2.locator('.dlg .dl-line').press('Enter');
      await page2.waitForFunction(() => (document.querySelector('.dlg .ans-body')?.textContent || '').includes('Answer to:') && document.querySelector('.dl-form') && !document.querySelector('.dl-form').hidden);
      await page2.keyboard.press('Escape');
      await page2.waitForSelector('.dlg', { state: 'detached' });
      await settleStore(page2);
      await page2.reload({ waitUntil: 'load' });
      await page2.waitForSelector('.book .blk');
      await page2.keyboard.press('a');
      await page2.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page2.locator('.dlg .dl-line').inputValue(), '', 'Sent draft must not return after reload');
      await page2.keyboard.press('Escape');
      await page2.waitForSelector('.dlg', { state: 'detached' });

      // Book 2 draft survived restart; emptying it clears it across reloads.
      await page2.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${text2}`, { waitUntil: 'load' });
      await page2.waitForSelector('.book .blk');
      await page2.keyboard.press('a');
      await page2.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page2.locator('.dlg .dl-line').inputValue(), 'What is the meridian line?', 'Book 2 draft must survive full restart');
      await page2.locator('.dlg .dl-line').fill('');
      await page2.keyboard.press('Escape');
      await page2.waitForSelector('.dlg', { state: 'detached' });
      await settleStore(page2);
      await page2.reload({ waitUntil: 'load' });
      await page2.waitForSelector('.book .blk');
      await page2.keyboard.press('a');
      await page2.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page2.locator('.dlg .dl-line').inputValue(), '', 'Emptied draft must stay empty after reload');
      await page2.keyboard.press('Escape');
      await page2.waitForSelector('.dlg', { state: 'detached' });

      // Library draft survived restart too.
      await page2.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
      await page2.waitForSelector('.page.library');
      await page2.locator('#ask').click();
      await page2.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page2.locator('.dlg .dl-line').inputValue(), 'Which books mention fog?', 'Library draft must survive full restart');
    } finally {
      await ctx2.close();
    }
  });

  await runner.check('No page errors', async () => {
    assert.deepEqual(errors, []);
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  resetConversationRunner();
  if (srv?.raw) await srv.raw.close().catch(() => {});
  fs.rmSync(archiveDir, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
