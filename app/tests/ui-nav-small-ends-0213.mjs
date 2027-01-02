#!/usr/bin/env node
// Regression checks for 0.2.13 navigation small ends:
// 1. Notes: Find limited to a folder ("In Alpha") comes back as "In Alpha" (folder, words, scroll place) on Back.
// 2. Graph: Ctrl+\ while typing in Find (or on a Find result) keeps focus in Find across fold & unfold (and starting folded -> unfold), so typed letters never trigger shortcuts.
// 3. From Obsidian (#human-memory/movein): Tab then Escape keeps visible focus (not document.body); leaving a typed path via a number key does not make the next Escape a silent no-op.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null;
let browser = null;

async function waitAtlasReady(page, timeout = 30000) {
  await page.waitForFunction(
    () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
    null,
    { timeout },
  );
  const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
  const f = await fh.contentFrame();
  await f.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels, null, { timeout });
  return { f, fh };
}

try {
  srv = await startRealServer();
  const notesRoot = path.join(srv.archiveDir, 'memory', 'notes');

  const writeNote = async (folder, name, body) => {
    const dir = path.join(notesRoot, folder);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, `${name}.md`), `# ${name}\n\n${body}\n`, 'utf8');
  };

  // Alpha: 25 notes with "lantern"; Beta: 8 notes with "lantern"
  for (let i = 1; i <= 25; i++) {
    const n = String(i).padStart(2, '0');
    const link = i <= 8 ? ` See also [[Beta Lantern ${String(i).padStart(2, '0')}]].` : '';
    await writeNote('Alpha', `Alpha Lantern ${n}`, `Harbor lantern entry ${n} recorded on the north pier.${link}`);
  }
  for (let i = 1; i <= 8; i++) {
    const n = String(i).padStart(2, '0');
    await writeNote('Beta', `Beta Lantern ${n}`, `Outer beacon lantern log ${n} paired with [[Alpha Lantern ${n}]].`);
  }

  browser = await launchBrowser();

  // 1. Notes: Find limited to "In Alpha" comes back with folder, words, and scroll place on Back
  await runner.check('Notes: Find limited to "In Alpha" restores folder, words, and scroll place on Back', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
    page.on('pageerror', e => errors.push(`notes: ${e.message}`));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nav=left&nohint&theme=mordant&light=day#human-memory/f/Alpha`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.nc-find');
      await page.waitForSelector('.nc-tree a[role="treeitem"]');

      await page.fill('.nc-find', 'lantern');
      await page.waitForSelector('.nc-scope-btn');
      await page.locator('.nc-scope-btn', { hasText: 'In Alpha' }).click();
      await page.waitForFunction(() => {
        const s = document.querySelector('.nc-scope > span');
        const hits = [...document.querySelectorAll('.nc-list a.nc-hit')];
        return s?.classList.contains('nc-scope-in') && s.textContent.trim() === 'In Alpha' && hits.length >= 20 && hits.every(a => a.getAttribute('href')?.includes('/Alpha/'));
      });

      const scrollBefore = await page.evaluate(() => {
        const list = document.querySelector('.nc-list');
        list.scrollTop = Math.min(320, Math.max(120, list.scrollHeight - list.clientHeight));
        return list.scrollTop;
      });
      assert.ok(scrollBefore >= 80, `expected scrollable Alpha Find list, got scrollTop=${scrollBefore}`);

      // (a) Open a hit in Alpha, then go Back
      const clickedHref = await page.evaluate(() => {
        const list = document.querySelector('.nc-list');
        const lr = list.getBoundingClientRect();
        const hit = [...list.querySelectorAll('a.nc-hit')].find(a => {
          const r = a.getBoundingClientRect();
          return r.top >= lr.top + 8 && r.bottom <= lr.bottom - 8;
        });
        if (!hit) return null;
        hit.click();
        return hit.getAttribute('href');
      });
      assert.ok(clickedHref && clickedHref.includes('/Alpha/'), `expected visible Alpha hit, got ${clickedHref}`);
      await page.waitForFunction(h => location.hash === h, clickedHref);

      await page.keyboard.press('Alt+ArrowLeft');
      await page.waitForFunction(() => location.hash === '#human-memory/f/Alpha');
      await page.waitForFunction(() => {
        const s = document.querySelector('.nc-scope > span');
        const hits = document.querySelectorAll('.nc-list a.nc-hit');
        return Boolean(s) && hits.length > 0;
      });

      const afterNoteBack = await page.evaluate(() => ({
        val: document.querySelector('.nc-find')?.value || '',
        scopeCls: document.querySelector('.nc-scope > span')?.className || '',
        scopeText: document.querySelector('.nc-scope > span')?.textContent?.trim() || '',
        btnText: document.querySelector('.nc-scope-btn')?.textContent?.trim() || '',
        hasBeta: [...document.querySelectorAll('.nc-list a.nc-hit')].some(a => a.getAttribute('href')?.includes('/Beta/')),
        scrollTop: document.querySelector('.nc-list')?.scrollTop ?? -1,
      }));
      assert.equal(afterNoteBack.val, 'lantern', `Back from hit lost words: ${JSON.stringify(afterNoteBack)}`);
      assert.equal(afterNoteBack.scopeText, 'In Alpha', `Back from hit reset scope: ${JSON.stringify(afterNoteBack)}`);
      assert.equal(afterNoteBack.btnText, 'All notes', `Back from hit scope button wrong: ${JSON.stringify(afterNoteBack)}`);
      assert.equal(afterNoteBack.hasBeta, false, `Back from hit leaked Beta results: ${JSON.stringify(afterNoteBack)}`);
      assert.ok(Math.abs(afterNoteBack.scrollTop - scrollBefore) <= 40, `Back from hit lost scroll place: before=${scrollBefore}, after=${afterNoteBack.scrollTop}`);

      // (b) Leave Notes for Library, then go Back
      await page.locator('#places a[href="#library"]').click();
      await page.waitForSelector('.page.library');
      await page.keyboard.press('Alt+ArrowLeft');
      await page.waitForFunction(() => location.hash === '#human-memory/f/Alpha');
      await page.waitForFunction(() => {
        const s = document.querySelector('.nc-scope > span');
        const hits = document.querySelectorAll('.nc-list a.nc-hit');
        return Boolean(s) && hits.length > 0;
      });

      const afterLibBack = await page.evaluate(() => ({
        val: document.querySelector('.nc-find')?.value || '',
        scopeCls: document.querySelector('.nc-scope > span')?.className || '',
        scopeText: document.querySelector('.nc-scope > span')?.textContent?.trim() || '',
        btnText: document.querySelector('.nc-scope-btn')?.textContent?.trim() || '',
        hasBeta: [...document.querySelectorAll('.nc-list a.nc-hit')].some(a => a.getAttribute('href')?.includes('/Beta/')),
        scrollTop: document.querySelector('.nc-list')?.scrollTop ?? -1,
      }));
      assert.equal(afterLibBack.val, 'lantern', `Back from Library lost words: ${JSON.stringify(afterLibBack)}`);
      assert.equal(afterLibBack.scopeText, 'In Alpha', `Back from Library reset scope: ${JSON.stringify(afterLibBack)}`);
      assert.equal(afterLibBack.btnText, 'All notes', `Back from Library scope button wrong: ${JSON.stringify(afterLibBack)}`);
      assert.equal(afterLibBack.hasBeta, false, `Back from Library leaked Beta results: ${JSON.stringify(afterLibBack)}`);
      assert.ok(Math.abs(afterLibBack.scrollTop - scrollBefore) <= 40, `Back from Library lost scroll place: before=${scrollBefore}, after=${afterLibBack.scrollTop}`);
    } finally {
      await ctx.close();
    }
  });

  // 2. Graph: Ctrl+\ while typing in Find (or on a Find result) keeps focus across fold and unfold
  await runner.check('Graph: Ctrl+\\ while typing in Find keeps focus in the field when folding and unfolding', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
    page.on('pageerror', e => errors.push(`graph-find: ${e.message}`));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nav=left&nohint&theme=mordant&light=day#graph`, { waitUntil: 'domcontentloaded' });
      await waitAtlasReady(page);
      await page.waitForSelector('#rail-here .gfoot-find');

      await page.click('#rail-here .gfoot-find');
      await page.keyboard.type('Lan');
      await page.waitForSelector('.gfoot-hits:not([hidden]) button');

      // Fold the left bar with Ctrl+\ while typing in Find
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      const afterFold = await page.evaluate(() => ({
        folded: document.documentElement.dataset.railFolded || '',
        peek: document.documentElement.dataset.railPeek || '',
        activeCls: document.activeElement?.className || '',
        activeId: document.activeElement?.id || '',
        inStage: Boolean(document.querySelector('.graph-stage .gfoot-find')),
      }));
      assert.equal(afterFold.peek, '', `folding bar while in Find must not leave bar peeking: ${JSON.stringify(afterFold)}`);
      assert.equal(afterFold.inStage, true, `foot must move to .graph-stage when folded: ${JSON.stringify(afterFold)}`);
      assert.ok(afterFold.activeCls.includes('gfoot-find'), `focus must stay in .gfoot-find on fold, got ${JSON.stringify(afterFold)}`);

      // Type letters that would otherwise fire shortcuts (t=theme, d=light, 1=Library)
      await page.keyboard.type('t1');
      const afterTypeFolded = await page.evaluate(() => ({
        hash: location.hash,
        theme: document.documentElement.dataset.theme,
        light: document.documentElement.dataset.light,
        val: document.querySelector('.gfoot-find')?.value || '',
      }));
      assert.equal(afterTypeFolded.hash, '#graph', `typing after Ctrl+\\ fold left Graph: ${JSON.stringify(afterTypeFolded)}`);
      assert.equal(afterTypeFolded.theme, 'mordant', `typing 't' switched theme: ${JSON.stringify(afterTypeFolded)}`);
      assert.equal(afterTypeFolded.val, 'Lant1', `typed characters must go into Find: ${JSON.stringify(afterTypeFolded)}`);

      // Unfold the left bar again with Ctrl+\
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => !document.documentElement.hasAttribute('data-rail-folded') && Boolean(document.querySelector('#rail-here .gfoot-find')));
      const afterUnfold = await page.evaluate(() => ({
        activeCls: document.activeElement?.className || '',
        activeId: document.activeElement?.id || '',
        inRail: Boolean(document.querySelector('#rail-here .gfoot-find')),
      }));
      assert.ok(afterUnfold.activeCls.includes('gfoot-find'), `focus must stay in .gfoot-find on unfold, got ${JSON.stringify(afterUnfold)}`);

      await page.keyboard.type('d');
      const afterTypeUnfolded = await page.evaluate(() => ({
        hash: location.hash,
        light: document.documentElement.dataset.light,
        val: document.querySelector('.gfoot-find')?.value || '',
      }));
      assert.equal(afterTypeUnfolded.light, 'day', `typing 'd' after unfold toggled light: ${JSON.stringify(afterTypeUnfolded)}`);
      assert.equal(afterTypeUnfolded.val, 'Lant1d', `typed characters after unfold must go into Find: ${JSON.stringify(afterTypeUnfolded)}`);

      // Also verify focus on a Find result button stays inside .gfoot across fold & unfold
      await page.fill('.gfoot-find', 'Alpha');
      await page.waitForSelector('.gfoot-hits:not([hidden]) button');
      await page.keyboard.press('ArrowDown');
      assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest?.('.gfoot-hits'))), true, 'ArrowDown moved focus into Find hits');
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest?.('.gfoot-hits'))), true, 'fold kept focus on Find hit button');
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => !document.documentElement.hasAttribute('data-rail-folded') && Boolean(document.querySelector('#rail-here .gfoot-find')));
      assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest?.('.gfoot-hits'))), true, 'unfold kept focus on Find hit button');

      // Reload while folded (without ?fresh so folded state persists and no .rh-graph-foot slot exists yet), focus stage Find, unfold with Ctrl+\ -> focus stays in Find
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&nohint&theme=mordant&light=day#graph`, { waitUntil: 'domcontentloaded' });
      await waitAtlasReady(page);
      await page.waitForSelector('.graph-stage .gfoot-find');
      await page.click('.graph-stage .gfoot-find');
      await page.keyboard.type('Beta');
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => !document.documentElement.hasAttribute('data-rail-folded') && Boolean(document.querySelector('#rail-here .gfoot-find')));
      assert.equal(await page.evaluate(() => Boolean(document.activeElement?.classList?.contains('gfoot-find'))), true, 'fresh unfold kept focus in .gfoot-find');
      await page.keyboard.type('2');
      assert.equal(await page.evaluate(() => location.hash), '#graph', 'typing 2 after fresh unfold did not leave Graph');
      assert.equal(await page.inputValue('.gfoot-find'), 'Beta2', 'typing after fresh unfold went into Find');
    } finally {
      await ctx.close();
    }
  });

  // 3a. From Obsidian: Tab then Escape keeps visible focus (not document.body) and next Escape leaves
  await runner.check('From Obsidian: Tab then Escape keeps visible focus on the control and next Escape leaves', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
    page.on('pageerror', e => errors.push(`movein-a: ${e.message}`));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nav=left&nohint&theme=mordant&light=day#human-memory`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.nts');

      await page.evaluate(() => { location.hash = '#human-memory/movein'; });
      await page.waitForSelector('.mv-where');
      await page.fill('.mv-where', 'vault-tab-escape');
      await page.keyboard.press('Tab');
      const beforeEsc = await page.evaluate(() => ({ tag: document.activeElement?.tagName, cls: document.activeElement?.className || '' }));
      assert.ok(beforeEsc.cls.includes('mv-go'), `expected Tab to move focus to .mv-go, got ${JSON.stringify(beforeEsc)}`);

      await page.keyboard.press('Escape');
      const afterEsc1 = await page.evaluate(() => ({
        hash: location.hash,
        val: document.querySelector('.mv-where')?.value || '',
        tag: document.activeElement?.tagName || '',
        id: document.activeElement?.id || '',
        cls: document.activeElement?.className || '',
        inMovein: Boolean(document.activeElement?.closest?.('#main .mv')),
      }));
      assert.equal(afterEsc1.hash, '#human-memory/movein', `first Escape left movein: ${JSON.stringify(afterEsc1)}`);
      assert.equal(afterEsc1.val, 'vault-tab-escape', `first Escape cleared path: ${JSON.stringify(afterEsc1)}`);
      assert.notEqual(afterEsc1.tag, 'BODY', `Tab then Escape dropped focus to document.body: ${JSON.stringify(afterEsc1)}`);
      assert.equal(afterEsc1.inMovein, true, `Tab then Escape should keep focus inside From Obsidian: ${JSON.stringify(afterEsc1)}`);

      await page.keyboard.press('Escape');
      await page.waitForFunction(() => location.hash !== '#human-memory/movein');
    } finally {
      await ctx.close();
    }
  });

  // 3b. From Obsidian: leaving a typed path via a number key clears unsent so returning + Escape never no-ops
  await runner.check('From Obsidian: leaving a typed path via a number key never makes the next Escape do nothing', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
    page.on('pageerror', e => errors.push(`movein-b: ${e.message}`));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nav=left&nohint&theme=mordant&light=day#human-memory`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.nts');

      await page.evaluate(() => { location.hash = '#human-memory/movein'; });
      await page.waitForSelector('.mv-where');
      await page.fill('.mv-where', 'vault-left-by-num');
      await page.keyboard.press('Tab');
      await page.keyboard.press('1');
      await page.waitForFunction(() => location.hash === '#library');

      await page.keyboard.press('Alt+ArrowLeft');
      await page.waitForFunction(() => location.hash === '#human-memory/movein');
      await page.waitForSelector('.mv-where');
      await page.evaluate(() => document.getElementById('main')?.focus());
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => location.hash !== '#human-memory/movein', null, { timeout: 6000 });
    } finally {
      await ctx.close();
    }
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
}
process.exit(runner.finish() ? 1 : 0);
