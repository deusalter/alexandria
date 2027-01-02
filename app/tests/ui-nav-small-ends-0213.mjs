#!/usr/bin/env node
// Reproduction & regression checks for 0.2.13 navigation small ends:
// 1. Notes: Find limited to a folder ("In Alpha") comes back as "In Alpha" (folder, words, place) on Back.
// 2. Graph: Ctrl+\ while typing in Find (or on a Find result) keeps focus in Find (folding and unfolding), so typed letters never trigger shortcuts.
// 3. From Obsidian (#human-memory/movein): Tab then Escape keeps visible focus (not document.body); leaving a typed path via a number key does not make the next Escape a silent no-op.
// 4. Graph chooseStrait under prefers-reduced-motion: reduce snaps camera without gliding (and resize + Esc restores via snapNow).
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

  // Alpha: 25 notes with "lantern", several linking to Beta so Atlas builds an Alpha—Beta strait
  for (let i = 1; i <= 25; i++) {
    const n = String(i).padStart(2, '0');
    const link = i <= 8 ? ` See also [[Beta Lantern ${String(i).padStart(2, '0')}]].` : '';
    await writeNote('Alpha', `Alpha Lantern ${n}`, `Harbor lantern entry ${n} recorded on the north pier.${link}`);
  }
  // Beta: 8 notes with "lantern", linking back to Alpha
  for (let i = 1; i <= 8; i++) {
    const n = String(i).padStart(2, '0');
    await writeNote('Beta', `Beta Lantern ${n}`, `Outer beacon lantern log ${n} paired with [[Alpha Lantern ${n}]].`);
  }
  // Gamma: 6 notes in a third folder so choosing the Alpha—Beta strait moves the camera and hides Gamma
  for (let i = 1; i <= 6; i++) {
    const n = String(i).padStart(2, '0');
    await writeNote('Gamma', `Orchard Note ${n}`, `South wall harvest entry ${n}.`);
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

      // (a) Click a hit in Alpha, then go Back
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
      await page.waitForSelector('.nc-list a.nc-hit');
      await page.waitForTimeout(150);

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
      await page.waitForSelector('.nc-list a.nc-hit');
      await page.waitForTimeout(150);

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

  // 2. Graph: Ctrl+\ while typing in Find keeps focus in Find (folding and unfolding)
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

      // Fold the left bar with Ctrl+\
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
    } finally {
      await ctx.close();
    }
  });

  // 3. From Obsidian: Tab+Escape keeps visible focus (not body); leaving a typed path via a number key clears unsent so next Escape does not no-op
  await runner.check('From Obsidian: Tab then Escape keeps visible focus, and leaving via a number key never makes the next Escape a no-op', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
    page.on('pageerror', e => errors.push(`movein: ${e.message}`));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nav=left&nohint&theme=mordant&light=day#human-memory`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.nts');

      // 3a: Tab then Escape keeps focus on a real control (not document.body) and next Escape leaves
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

      // 3b: Type a path, leave by a number key (1 -> Library), return via Back, focus #main, press Escape -> must act (leave) on first press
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
      await page.waitForTimeout(120);
      const afterNumBackEsc = await page.evaluate(() => ({
        hash: location.hash,
        tag: document.activeElement?.tagName || '',
        id: document.activeElement?.id || '',
      }));
      assert.notEqual(afterNumBackEsc.hash, '#human-memory/movein', `first Escape after leaving by number key did nothing: ${JSON.stringify(afterNumBackEsc)}`);
    } finally {
      await ctx.close();
    }
  });

  // 4. Probe chooseStrait under prefers-reduced-motion: reduce (camera snap + before snapNow)
  await runner.check('Graph: chooseStrait under reduced motion snaps without gliding', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
    page.on('pageerror', e => errors.push(`strait: ${e.message}`));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nav=left&nohint&theme=mordant&light=day#graph`, { waitUntil: 'domcontentloaded' });
      const { f, fh } = await waitAtlasReady(page);
      const target = await f.evaluate(() => {
        const a = window.graph.atlas;
        const st = a.straits.find(s => {
          const na = a.lands[s.a]?.name, nb = a.lands[s.b]?.name;
          return (na === 'Alpha' && nb === 'Beta') || (na === 'Beta' && nb === 'Alpha');
        });
        if (!st) return null;
        const mid = a.straitMidpoint(st);
        return mid ? { id: st.id, mid, cam0: { x: a.cam.x, y: a.cam.y, k: a.cam.k } } : null;
      });
      assert.ok(target, 'expected Alpha—Beta strait in Atlas');

      // Record per-rAF camera positions after choosing strait
      await f.evaluate(() => {
        window.__straitFrames = [];
        let left = 20;
        const step = () => {
          const a = window.graph.atlas;
          window.__straitFrames.push({
            chosen: Boolean(a.chosenStrait),
            travels: a.travels,
            cam: { x: Math.round(a.cam.x * 10) / 10, y: Math.round(a.cam.y * 10) / 10, k: Math.round(a.cam.k * 1000) / 1000 },
            to: { x: Math.round(a.to.x * 10) / 10, y: Math.round(a.to.y * 10) / 10, k: Math.round(a.to.k * 1000) / 1000 },
            resting: Boolean(window.graph.resting?.()),
          });
          if (--left > 0) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });

      const box = await fh.boundingBox();
      await page.mouse.click(box.x + target.mid[0], box.y + target.mid[1]);
      await page.waitForSelector('.gc:not([hidden]) .gc-head h2');
      await f.waitForFunction(() => window.__straitFrames.length >= 12);

      const frames = await f.evaluate(() => window.__straitFrames);
      const chosenFrames = frames.filter(x => x.chosen);
      const glidingFrames = chosenFrames.filter(x => x.travels);
      console.log('STRAIT_PROBE', JSON.stringify({ cam0: target.cam0, chosenCount: chosenFrames.length, glidingCount: glidingFrames.length, sample: chosenFrames.slice(0, 6) }));
      // Under reduced motion, camera should snap in at most 1 frame (zero multi-frame glide)
      assert.ok(glidingFrames.length <= 1, `chooseStrait glided across ${glidingFrames.length} frames under reduced motion: ${JSON.stringify(chosenFrames.slice(0, 8))}`);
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
