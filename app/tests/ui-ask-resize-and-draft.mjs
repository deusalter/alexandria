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

let nextReply = null;
setConversationRunner(async ({ prompt, onDelta }) => {
  const plan = nextReply;
  nextReply = null;
  if (plan?.fail) throw new Error(plan.fail);
  if (plan?.delay) await new Promise((r) => setTimeout(r, plan.delay));
  onDelta(plan?.text || ('Answer to: ' + String(prompt || '').slice(0, 60)));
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
      await page2.locator('.dlg .dl-line').fill('');
      await page2.keyboard.press('Escape');
      await page2.waitForSelector('.dlg', { state: 'detached' });
      await settleStore(page2);
    } finally {
      await ctx2.close();
    }
  });

  await runner.check('Notes and folders each keep their own draft, unkeyed places stay in memory only, and renames keep drafts while trash prunes them', async () => {
    const notesRoot = path.join(archiveDir, 'memory', 'notes');
    fs.mkdirSync(path.join(notesRoot, 'Harbours'), { recursive: true });
    fs.writeFileSync(path.join(notesRoot, 'Alpha.md'), '# Alpha\n\nFirst note.\n');
    fs.writeFileSync(path.join(notesRoot, 'Beta.md'), '# Beta\n\nSecond note.\n');
    fs.writeFileSync(path.join(notesRoot, 'External.md'), '# External\n\nRenamed outside.\n');
    fs.writeFileSync(path.join(notesRoot, 'Harbours', 'Pier.md'), '# Pier\n\nHarbour note.\n');
    assert.ok((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok);

    const { ctx, page } = await makePage(srv, { width: 1280, height: 800 });
    const settleStore = (p) => p.evaluate(async () => (await import('/ui/js/store.js')).store.settled());
    const readStateDrafts = () => {
      try {
        return JSON.parse(fs.readFileSync(path.join(archiveDir, 'state.json'), 'utf8'))['ask.drafts'] || null;
      } catch {
        return null;
      }
    };
    try {
      // Note Alpha gets its own draft key.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory/n/Alpha.md`, { waitUntil: 'load' });
      await page.waitForSelector('.sheet, .ns-title, .nt-leaf');
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg .dl-line:focus');
      await page.locator('.dlg .dl-line').fill('about alpha');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });

      // Note Beta starts empty (Alpha's draft never leaks into Beta) and gets its own key.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory/n/Beta.md`, { waitUntil: 'load' });
      await page.waitForSelector('.sheet, .ns-title, .nt-leaf');
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), '', 'Alpha draft must not appear on Beta');
      await page.locator('.dlg .dl-line').fill('about beta');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });

      // Note External gets its own key too.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory/n/External.md`, { waitUntil: 'load' });
      await page.waitForSelector('.sheet, .ns-title, .nt-leaf');
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg .dl-line:focus');
      await page.locator('.dlg .dl-line').fill('about external');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });

      // Folder Harbours gets its own draft key.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory/f/Harbours`, { waitUntil: 'load' });
      await page.waitForSelector('.fp, .nc-here');
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), '', 'Note drafts must not appear on a folder');
      await page.locator('.dlg .dl-line').fill('about harbours folder');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });

      // Generic notes root (no specific note or folder): stays in memory across close/reopen, never persisted to state.json or shared.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory/notes`, { waitUntil: 'load' });
      await page.waitForSelector('.page.mind');
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), '', 'No draft should leak into generic notes root');
      await page.locator('.dlg .dl-line').fill('in memory on notes root');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), 'in memory on notes root', 'Unkeyed notes root keeps unsent words in memory across Esc');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });

      // Morning (another unkeyed place): does not share notes root's words, keeps its own in memory across Ask and Quick Ask.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#morning`, { waitUntil: 'load' });
      await page.waitForSelector('#ask');
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), '', 'Unkeyed places must not share each other’s in-memory words');
      await page.locator('.dlg .dl-line').fill('morning thought');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });
      await page.keyboard.press('Alt+Shift+A');
      await page.waitForSelector('.qk-leaf .qk-line:focus');
      assert.equal(await page.locator('.qk-leaf .qk-line').inputValue(), 'morning thought', 'Quick Ask on unkeyed place shares its own in-memory words');
      await page.locator('.qk-leaf .qk-line').fill('morning quick thought');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.qk-leaf', { state: 'detached' });
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), 'morning quick thought', 'Unkeyed Quick Ask words stay in memory for Ask there');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });
      await settleStore(page);

      const drafts = readStateDrafts() || {};
      assert.equal(drafts['human-memory:note:Alpha.md'], 'about alpha', `Expected Alpha draft: ${JSON.stringify(drafts)}`);
      assert.equal(drafts['human-memory:note:Beta.md'], 'about beta', `Expected Beta draft: ${JSON.stringify(drafts)}`);
      assert.equal(drafts['human-memory:note:External.md'], 'about external', `Expected External draft: ${JSON.stringify(drafts)}`);
      assert.equal(drafts['human-memory:note-folder:Harbours'], 'about harbours folder', `Expected folder draft: ${JSON.stringify(drafts)}`);
      assert.equal('human-memory' in drafts, false, `Must never store a bare shared human-memory key: ${JSON.stringify(drafts)}`);
      assert.equal('morning' in drafts, false, `Must never persist an unkeyed morning draft: ${JSON.stringify(drafts)}`);

      // Reload clears in-memory unkeyed drafts (they were never persisted).
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('#ask');
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), '', 'In-memory unkeyed draft must not persist across reload');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });

      // Moving Beta.md via API (as another window would, without local notes:renamed) moves its draft along and never drops it.
      const mv = await fetch(`${srv.baseUrl}/api/notes/move`, {
        method: 'POST',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'Beta.md', to: 'BetaRenamed.md' }),
      });
      assert.ok(mv.ok, 'move Beta.md should succeed');
      await page.waitForFunction(() => {
        const map = window.AX.store.get('ask.drafts', {}) || {};
        return map['human-memory:note:BetaRenamed.md'] === 'about beta';
      });

      // Renaming External.md directly on disk (another program outside Alexandria) + notes:changed never drops its draft.
      fs.renameSync(path.join(notesRoot, 'External.md'), path.join(notesRoot, 'ExternalMoved.md'));
      assert.ok((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok);

      // Deleting Alpha.md (to trash) prunes Alpha's draft, while keeping BetaRenamed and External intact.
      const del = await fetch(`${srv.baseUrl}/api/notes/file?path=Alpha.md`, { method: 'DELETE', headers: srv.headers });
      assert.ok(del.ok, 'delete Alpha.md should succeed');
      await page.evaluate(async () => {
        const { emit } = await import('/ui/js/bus.js');
        emit('notes:changed');
      });
      await page.waitForFunction(() => {
        const map = window.AX.store.get('ask.drafts', {}) || {};
        return !('human-memory:note:Alpha.md' in map);
      });
      await settleStore(page);
      const afterDel = readStateDrafts() || {};
      assert.equal('human-memory:note:Alpha.md' in afterDel, false, `Deleted note draft must be pruned: ${JSON.stringify(afterDel)}`);
      assert.equal(afterDel['human-memory:note:BetaRenamed.md'], 'about beta', `Moved note draft must move along: ${JSON.stringify(afterDel)}`);
      assert.equal(afterDel['human-memory:note:External.md'], 'about external', `Note renamed outside must never have its draft dropped: ${JSON.stringify(afterDel)}`);
    } finally {
      await ctx.close();
    }
  });

  await runner.check('Empty Ask box in a second window never erases a saved draft, and a quietly opened answer fills and keeps the draft', async () => {
    const { ctx: ctxA, page: pageA } = await makePage(srv, { width: 1280, height: 800 });
    const { ctx: ctxB, page: pageB } = await makePage(srv, { width: 1280, height: 800 });
    const settleStore = (p) => p.evaluate(async () => (await import('/ui/js/store.js')).store.settled());
    const readStateDrafts = () => {
      try {
        return JSON.parse(fs.readFileSync(path.join(archiveDir, 'state.json'), 'utf8'))['ask.drafts'] || {};
      } catch {
        return {};
      }
    };
    try {
      // Open the same book in B (empty Ask open) and A (types draft).
      await pageB.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${text1}`, { waitUntil: 'load' });
      await pageB.waitForSelector('.book .blk');
      await pageB.keyboard.press('a');
      await pageB.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await pageB.locator('.dlg .dl-line').inputValue(), '', 'Window B Ask starts empty');

      await pageA.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${text1}`, { waitUntil: 'load' });
      await pageA.waitForSelector('.book .blk');
      await pageA.keyboard.press('a');
      await pageA.waitForSelector('.dlg .dl-line:focus');
      await pageA.locator('.dlg .dl-line').fill('written in window A');
      await pageA.keyboard.press('Escape');
      await pageA.waitForSelector('.dlg', { state: 'detached' });
      await settleStore(pageA);
      assert.equal(readStateDrafts()[`reader:${work1.id}`], 'written in window A', 'Window A draft is on disk');

      // Closing empty Ask in B must NOT erase Window A's draft on disk.
      await pageB.keyboard.press('Escape');
      await pageB.waitForSelector('.dlg', { state: 'detached' });
      await settleStore(pageB);
      assert.equal(readStateDrafts()[`reader:${work1.id}`], 'written in window A', 'Closing empty Ask in window B must not erase window A draft');

      // Quietly opened answer at start (via /api/answers/left) fills the line with the saved draft and closing outside keeps it.
      const summonsList = (await (await fetch(`${srv.baseUrl}/api/conversations`, { headers: srv.headers })).json()).conversations || [];
      const convId = summonsList.find((c) => c?.anchor?.textId === text1)?.id;
      assert.ok(convId, 'Expected an existing conversation on book 1 from earlier check');

      const { ctx: ctxC, page: pageC } = await makePage(srv, { width: 1280, height: 800 });
      try {
        await pageC.route('**/api/answers/left', (r) => r.fulfill({ json: { conversations: [convId] } }));
        await pageC.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${text1}`, { waitUntil: 'load' });
        await pageC.waitForSelector('.dlg .dl-line');
        assert.equal(await pageC.locator('.dlg .dl-line').inputValue(), 'written in window A', 'Quietly opened Ask box must load the saved draft into its line');
        await pageC.mouse.click(640, 200);
        await pageC.waitForSelector('.dlg', { state: 'detached' });
        await settleStore(pageC);
        assert.equal(readStateDrafts()[`reader:${work1.id}`], 'written in window A', 'Closing quietly opened Ask must keep the saved draft');
      } finally {
        await ctxC.close();
      }
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  await runner.check('Refused Ask question stays as draft on reload, and sent Quick Ask reloaded mid-stream does not return as unsent', async () => {
    const { ctx, page } = await makePage(srv, { width: 1280, height: 800 });
    const settleStore = (p) => p.evaluate(async () => (await import('/ui/js/store.js')).store.settled());
    const readStateDrafts = () => { try { return JSON.parse(fs.readFileSync(path.join(archiveDir, 'state.json'), 'utf8'))['ask.drafts'] || {}; } catch { return {}; } };
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${text2}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      await page.keyboard.press('a');
      await page.waitForSelector('.dlg .dl-line:focus');

      // Refused Ask question persists immediately so reload recovers it.
      nextReply = { fail: 'Agent unavailable.' };
      await page.locator('.dlg .dl-line').fill('Refused question that must survive reload');
      await page.locator('.dlg .dl-line').press('Enter');
      await page.waitForSelector('.dl-failed');
      await settleStore(page);

      // Closed and opened again, its words are in the field once. Asked again from there, they leave it.
      const again = page.locator('.dlg .dl-line');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });
      await page.locator('.margin .gloss', { hasText: 'must survive reload' }).locator('button').first().click();
      await page.waitForSelector('.dlg .dl-again button');
      await page.waitForFunction(() => document.querySelector('.dlg .dl-line').value);
      assert.equal(await again.inputValue(), 'Refused question that must survive reload', 'The refused words must come back once');
      nextReply = { text: 'Now it came.' };
      await page.locator('.dlg .dl-again button').first().click();
      await page.waitForFunction(() => /Now it came/.test(document.querySelector('.dlg')?.innerText || ''));
      await page.waitForFunction(() => !/Stop/.test(document.querySelector('.dlg .dl-foot')?.innerText || '')); // while it comes, Escape only stops it
      assert.equal(await again.inputValue(), '', 'An answered question must not stay in the field');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });
      await settleStore(page);
      assert.deepEqual(Object.values(readStateDrafts()).filter((d) => /must survive reload/.test(d)), [], 'An answered question must not be kept as unsent');

      nextReply = { fail: 'Agent unavailable.' };
      await page.keyboard.press('a');
      await page.waitForSelector('.dlg .dl-line:focus');
      await page.locator('.dlg .dl-line').fill('Refused question that must survive reload');
      await page.locator('.dlg .dl-line').press('Enter');
      await page.waitForSelector('.dl-failed');
      await settleStore(page);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      await page.keyboard.press('a');
      await page.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await page.locator('.dlg .dl-line').inputValue(), 'Refused question that must survive reload', 'Refused question must stay as draft across reload');
      await page.locator('.dlg .dl-line').fill('');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });
      await settleStore(page);

      // Quick Ask: send, then reload BEFORE the answer arrives -> sent question must NOT return as unsent.
      await page.evaluate(() => {
        const b = document.querySelector('.book .column [data-block]');
        const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        let n = null;
        while (w.nextNode()) {
          if (!w.currentNode.parentElement?.closest('.pn') && w.currentNode.nodeValue.trim().length > 10) { n = w.currentNode; break; }
        }
        const r = document.createRange();
        r.setStart(n, 0);
        r.setEnd(n, Math.min(20, n.length));
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
      });
      nextReply = { delay: 3000, text: 'Slow quick answer.' };
      await page.keyboard.press('Shift+A');
      await page.waitForSelector('.qk-leaf .qk-line:focus');
      await page.locator('.qk-leaf .qk-line').fill('Sent quick question before reload');
      await page.locator('.qk-leaf .qk-line').press('Enter');
      await page.waitForSelector('.qk-leaf .qk-q:not([hidden])');
      await settleStore(page);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      await page.keyboard.press('Shift+A');
      await page.waitForSelector('.qk-leaf .qk-line:focus');
      assert.equal(await page.locator('.qk-leaf .qk-line').inputValue(), '', 'Sent Quick Ask reloaded mid-stream must not return as unsent');
    } finally {
      await ctx.close();
    }
  });

  await runner.check('Asked again, only the question leaves what is unsent: your other words stay, closed, reopened or reloaded meanwhile', async () => {
    const { ctx, page } = await makePage(srv, { width: 1280, height: 800 });
    const kept = () => { try { return JSON.parse(fs.readFileSync(path.join(archiveDir, 'state.json'), 'utf8'))['ask.drafts']['reader:' + work2.id]; } catch { return undefined; } };
    const settleStore = () => page.evaluate(async () => (await import('/ui/js/store.js')).store.settled());
    const fresh = async () => { await page.waitForTimeout(700); await page.keyboard.press('a'); await page.waitForSelector('.dlg .dl-line:focus'); }; // a letter pressed at once after others is taken for typing
    const line = page.locator('.dlg .dl-line'), gone = () => page.waitForSelector('.dlg', { state: 'detached' });
    const close = async () => { await page.mouse.click(1150, 420); await gone(); await settleStore(); };
    const answered = async (words) => {
      for (const end = Date.now() + 15000; ;) {
        const all = (await (await fetch(srv.baseUrl + '/api/conversations', { headers: srv.headers })).json()).conversations || [];
        if (JSON.stringify(all).includes(words)) return;
        assert.ok(Date.now() < end, 'no answer: ' + words);
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const refuse = async (question) => {
      nextReply = { fail: 'Agent unavailable.' };
      await fresh();
      await line.fill(question);
      await line.press('Enter');
      await page.waitForSelector('.dl-failed');
    };
    const reopen = async (question) => {
      await page.locator('.margin .gloss', { hasText: question }).locator('button').first().evaluate((b) => b.click()); // among several, it may be folded
      await page.waitForSelector('.dlg .dl-again button');
      await page.waitForFunction((q) => document.querySelector('.dlg .dl-line').value.includes(q), question);
    };
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${text2}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');

      // The server never had it; your own words stand in the field; closed before it is taken.
      let first = true;
      const slow = async (r) => {
        if (first) { first = false; return r.fulfill({ status: 500, json: { error: 'No.' } }); }
        await new Promise((done) => setTimeout(done, 500));
        return r.continue();
      };
      await page.route('**/api/summon', slow);
      await fresh();
      await line.fill('First question again');
      await line.press('Enter');
      await page.waitForSelector('.dl-failed');
      await line.fill('My own words');
      nextReply = { text: 'Answered the first.' };
      await page.locator('.dlg .dl-again button').first().click();
      await close();
      await answered('Answered the first.');
      await page.waitForFunction(() => !JSON.stringify(window.AX.store.get('ask.drafts', {})).includes('First question again'));
      await settleStore();
      assert.equal(kept(), 'My own words', 'closed meanwhile, your own words must stay, and only they');
      await page.unroute('**/api/summon', slow);
      await fresh();
      assert.equal(await line.inputValue(), 'My own words');
      await line.fill('');
      await close();

      // The question and your own words came back together.
      await refuse('Second question again');
      await line.fill('My other words');
      await close();
      await reopen('Second question again');
      assert.equal(await line.inputValue(), 'Second question again\nMy other words');
      nextReply = { text: 'Answered the second.' };
      await page.locator('.dlg .dl-again button').first().click();
      await page.waitForFunction(() => /Answered the second/.test(document.querySelector('.dlg')?.innerText || ''));
      assert.equal(await line.inputValue(), 'My other words', 'only the question leaves the field');
      await settleStore();
      assert.equal(kept(), 'My other words');
      await line.fill('');
      await close();

      // Loaded again before the first word came.
      await refuse('Third question again');
      await close();
      await reopen('Third question again');
      nextReply = { delay: 1500, text: 'Answered the third.' };
      await page.locator('.dlg .dl-again button').first().click();
      await page.waitForSelector('.dl-foot >> text=Stop');
      await settleStore();
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      await answered('Answered the third.');
      await settleStore();
      assert.equal(kept(), undefined, 'an answered question must not be unsent after loading again');
    } finally {
      await ctx.close();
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
