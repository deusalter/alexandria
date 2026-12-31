// Lazy theme slots: slot() never invokes an unloaded later() module, every drawer waits for its slot,
// and fresh loads plus live theme switches across lazy themes render full covers with zero console errors.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';
import { endsWith } from '../ui/js/how-far.js';

const SEED_BOOKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books');
const BOOKS = ['w-moby-dick', 'w-heart-of-darkness', 'w-frankenstein', 'w-phaedrus'];
const LAZY_THEMES = ['mordant', 'habitus', 'legenda'];

const runner = createRunner();
const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-lazy-slots-'));
let srv = null;
let browser = null;

async function waitIndexed(srv) {
  for (const end = Date.now() + 60000; (await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json()).indexing;) {
    assert.ok(Date.now() < end, 'archive still indexing');
    await new Promise(r => setTimeout(r, 100));
  }
}

async function openFresh(theme, hash, { ready, light = 'day' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(patient(20000));
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push('console: ' + msg.text());
  });
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&fresh=1&nohint${hash}`, { timeout: 30000 });
  if (ready) await page.waitForSelector(ready);
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page, errors };
}

async function assertFullPlates(page, scopeSel, minCount, expectedTheme, label) {
  await page.waitForFunction(
    ([sel, n, theme]) => {
      const plates = [...document.querySelectorAll(`${sel} .mn-plate.is-set`)].filter(p => !theme || p.dataset.theme === theme);
      if (plates.length < n) return false;
      return plates.every(p => {
        if (p.querySelector('.det-book')) return false;
        const book = p.querySelector('[data-picture], [role="option"]');
        if (!book) return false;
        const r = book.getBoundingClientRect();
        return r.width >= 20 && r.height >= 30;
      });
    },
    [scopeSel, minCount, expectedTheme],
    { timeout: patient(15000) },
  );
  const summary = await page.evaluate(([sel, theme]) => [...document.querySelectorAll(`${sel} .mn-plate`)].map(p => {
    const book = p.querySelector('[data-picture], [role="option"], .det-book');
    const r = book?.getBoundingClientRect() || { width: 0, height: 0 };
    return { set: p.classList.contains('is-set'), theme: p.dataset.theme || '', expected: theme, fallback: Boolean(p.querySelector('.det-book')), w: Math.round(r.width), h: Math.round(r.height) };
  }), [scopeSel, expectedTheme]);
  const settled = summary.filter(s => s.set && (!expectedTheme || s.theme === expectedTheme));
  assert.ok(settled.length >= minCount, `${label}: expected >= ${minCount} settled ${expectedTheme} plates, got ${JSON.stringify(summary)}`);
  for (const s of settled) {
    assert.equal(s.fallback, false, `${label}: fell back to plainBook (.det-book) (${JSON.stringify(s)})`);
    assert.ok(s.w >= 20 && s.h >= 30, `${label}: cover box too small (${JSON.stringify(s)})`);
  }
}

async function switchTheme(page, theme) {
  await page.evaluate(async id => {
    const { userSetTheme } = await import('/ui/js/themes.js');
    userSetTheme(id, { quiet: true });
  }, theme);
  await page.waitForFunction(id => document.documentElement.dataset.theme === id, theme, { timeout: patient(15000) });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function scrollToBookEnd(page) {
  await page.waitForFunction(() => Boolean(window.AX?.state?.page?.flow?.place?.()), null, { timeout: patient(15000) });
  await page.waitForSelector('.book-end .be-book', { timeout: patient(15000) });
  await page.evaluate(() => {
    const flow = window.AX?.state?.page?.flow;
    if (flow?.type?.turned) flow.edge(true);
    document.querySelector('.book-end')?.scrollIntoView({ block: 'center', inline: 'center' });
  });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const visible = await page.evaluate(() => {
    const el = document.querySelector('.book-end');
    const r = el?.getBoundingClientRect();
    return Boolean(r && r.left < innerWidth && r.right > 0 && r.top < innerHeight && r.bottom > 0);
  });
  if (!visible) {
    await page.evaluate(() => {
      const flow = window.AX?.state?.page?.flow;
      if (flow?.type?.turned) flow.turn(1);
      document.querySelector('.book-end')?.scrollIntoView({ block: 'center', inline: 'center' });
    });
  }
}

async function openGraphBookLeaf(page) {
  await page.waitForSelector('#graph-host[data-state=ready]', { timeout: patient(25000) });
  await page.locator('.gfoot-find').click();
  await page.locator('.gfoot-find').fill('Moby');
  await page.waitForSelector('.gfoot-hits:not([hidden]) li button', { timeout: patient(15000) });
  await page.locator('.gfoot-hits li button').first().click();
  await page.waitForSelector('.gc:not([hidden])', { timeout: patient(15000) });
}

try {
  for (const b of BOOKS) fs.cpSync(path.join(SEED_BOOKS, b), path.join(archiveDir, 'books', b), { recursive: true });
  srv = await startRealServer({ archiveDir, keepArchive: true });
  await waitIndexed(srv);

  const mobyTexts = await (await fetch(`${srv.baseUrl}/api/works/w-moby-dick/texts`, { headers: srv.headers })).json();
  const lastChapter = (mobyTexts.texts || [])[endsWith(mobyTexts.texts || [])]?.id;
  assert.ok(lastChapter, 'seeded Moby-Dick has an ending chapter');

  // Seed a reading session (for Your reading), a book source (for Sources), and a manuscript (for Studio's sources).
  const nowIso = new Date().toISOString();
  await fetch(`${srv.baseUrl}/api/reading/sessions`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ book: 'w-moby-dick', chapter: mobyTexts.texts[0].id, start: nowIso, seconds: 420, words: 850, from: 0, to: 850 }),
  });
  await fetch(`${srv.baseUrl}/api/scholar/sources`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Moby-Dick',
      author: [{ family: 'Melville', given: 'Herman' }],
      type: 'book',
      issued: { 'date-parts': [[1851]] },
      'x-alexandria': { workId: 'w-moby-dick' },
    }),
  });
  const msRes = await (await fetch(`${srv.baseUrl}/api/manuscripts`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Lazy Slot Draft' }),
  })).json();
  const msId = msRes.id || msRes.manuscript?.id;
  assert.ok(msId, 'created draft manuscript');

  browser = await launchBrowser();

  await runner.check('slot() itself waits for an unloaded later() slot instead of throwing', async () => {
    const { ctx, page, errors } = await openFresh('proof', '#your-reading', { ready: '.yr-page' });
    try {
      const drawn = await page.evaluate(async () => {
        const { currentTheme, slot, wear } = await import('/ui/js/themes.js');
        const { A } = await import('/ui/js/archive.js');
        wear('mordant', 'day', { transient: true });
        const host = document.createElement('div');
        host.className = 'shelf';
        host.style.cssText = 'position:fixed;left:0;top:0;width:240px;height:360px;';
        document.body.append(host);
        const w = A.works.find(x => x.id === 'w-moby-dick') || A.works[0];
        const ctx = { all: [w], works: [w], groups: [{ name: '', ids: [w.id] }], selected: null, matches: null, plate: true, select() {}, open() {}, room: () => ({ row: 360, case: 360 }), onMode() {}, index: () => 0 };
        const hadComing = Boolean(currentTheme().slots.shelf?.coming);
        slot('shelf', host, ctx, () => { host.dataset.fellBack = '1'; });
        for (const end = Date.now() + 8000; Date.now() < end; await new Promise(r => setTimeout(r, 40))) {
          if (host.querySelector('[role="option"], [data-picture]')) break;
        }
        const ok = Boolean(host.querySelector('[role="option"], [data-picture]')) && !host.dataset.fellBack;
        host.remove();
        return { hadComing, ok };
      });
      assert.equal(drawn.hadComing, true, 'mordant shelf should be a lazy slot');
      assert.equal(drawn.ok, true, 'slot() waited and drew mordant shelf without falling back');
      assert.deepEqual(errors, [], 'no console or page errors');
    } finally {
      await ctx.close();
    }
  });

  for (const theme of LAZY_THEMES) {
    await runner.check(`fresh window (${theme}): end of book draws full covers with no console errors`, async () => {
      const { ctx, page, errors } = await openFresh(theme, `#reader/${lastChapter}`, { ready: '.book .blk' });
      try {
        await scrollToBookEnd(page);
        await assertFullPlates(page, '.book-end', 3, theme, `fresh ${theme} end-of-book`);
        assert.deepEqual(errors, [], `${theme} end-of-book errors: ${errors.join(' | ')}`);
      } finally {
        await ctx.close();
      }
    });

    await runner.check(`fresh window (${theme}): book page & Edit details cover draw with no console errors`, async () => {
      const { ctx, page, errors } = await openFresh(theme, '#library/w-moby-dick/details', { ready: '.bs-canvas' });
      try {
        const canvasBox = await page.locator('.bs-canvas').first().boundingBox();
        assert.ok(canvasBox && canvasBox.width > 60 && canvasBox.height > 80, `${theme} book page canvas sized`);
        await page.keyboard.press('e');
        await page.waitForSelector('.det-sheet:not([hidden]) .shelf [role="option"]', { timeout: patient(15000) });
        const hasFallback = await page.locator('.det-sheet .shelf .det-book').count();
        assert.equal(hasFallback, 0, `${theme} Edit details should use theme binding, not plainBook`);
        assert.deepEqual(errors, [], `${theme} book page errors: ${errors.join(' | ')}`);
      } finally {
        await ctx.close();
      }
    });

    await runner.check(`fresh window (${theme}): Your reading draws with no console errors`, async () => {
      const { ctx, page, errors } = await openFresh(theme, '#your-reading', { ready: '.yr-page canvas' });
      try {
        const box = await page.locator('.yr-page canvas').first().boundingBox();
        assert.ok(box && box.width > 200 && box.height > 100, `${theme} Your reading canvas sized`);
        assert.deepEqual(errors, [], `${theme} Your reading errors: ${errors.join(' | ')}`);
      } finally {
        await ctx.close();
      }
    });

    await runner.check(`fresh window (${theme}): Sources & Studio sources draw full covers with no console errors`, async () => {
      const { ctx, page, errors } = await openFresh(theme, '#sources', { ready: '.page.sources .pp-row' });
      try {
        await assertFullPlates(page, '.page.sources', 1, theme, `fresh ${theme} sources`);
        assert.deepEqual(errors, [], `${theme} sources errors: ${errors.join(' | ')}`);
      } finally {
        await ctx.close();
      }
      const st = await openFresh(theme, `#studio/${msId}/01`, { ready: '.writing-page .cm-content' });
      try {
        await st.page.keyboard.press('Alt+s');
        await st.page.waitForSelector('.src-panel:not([hidden]) .pp-row', { timeout: patient(15000) });
        assert.deepEqual(st.errors, [], `${theme} Studio sources errors: ${st.errors.join(' | ')}`);
      } finally {
        await st.ctx.close();
      }
    });

    await runner.check(`fresh window (${theme}): Graph book leaf opens with no console errors`, async () => {
      const { ctx, page, errors } = await openFresh(theme, '#graph', { ready: '#graph-host' });
      try {
        await openGraphBookLeaf(page);
        assert.ok((await page.locator('.gc').innerText()).trim().length > 0, `${theme} graph book leaf has content`);
        assert.deepEqual(errors, [], `${theme} graph leaf errors: ${errors.join(' | ')}`);
      } finally {
        await ctx.close();
      }
    });
  }

  await runner.check('live theme switch to lazy themes on end of book draws full covers with no errors', async () => {
    const { ctx, page, errors } = await openFresh('proof', `#reader/${lastChapter}`, { ready: '.book .blk' });
    try {
      await scrollToBookEnd(page);
      await assertFullPlates(page, '.book-end', 3, 'proof', 'proof end-of-book');
      for (const theme of LAZY_THEMES) {
        await switchTheme(page, theme);
        await assertFullPlates(page, '.book-end', 3, theme, `switched to ${theme} end-of-book`);
      }
      assert.deepEqual(errors, [], `switch end-of-book errors: ${errors.join(' | ')}`);
    } finally {
      await ctx.close();
    }
  });

  await runner.check('live theme switch to lazy themes on book page, Your reading, Sources, Studio sources, and Graph leaf', async () => {
    // 1. Book's page
    {
      const { ctx, page, errors } = await openFresh('proof', '#library/w-moby-dick/details', { ready: '.bs-canvas' });
      try {
        for (const theme of LAZY_THEMES) {
          await switchTheme(page, theme);
          await page.waitForSelector('.bs-canvas', { timeout: patient(10000) });
        }
        assert.deepEqual(errors, [], `switch book page errors: ${errors.join(' | ')}`);
      } finally { await ctx.close(); }
    }
    // 2. Your reading
    {
      const { ctx, page, errors } = await openFresh('proof', '#your-reading', { ready: '.yr-page canvas' });
      try {
        for (const theme of LAZY_THEMES) {
          await switchTheme(page, theme);
          await page.waitForSelector('.yr-page canvas', { timeout: patient(10000) });
        }
        assert.deepEqual(errors, [], `switch Your reading errors: ${errors.join(' | ')}`);
      } finally { await ctx.close(); }
    }
    // 3. Sources page
    {
      const { ctx, page, errors } = await openFresh('proof', '#sources', { ready: '.page.sources .pp-row' });
      try {
        await assertFullPlates(page, '.page.sources', 1, 'proof', 'proof sources');
        for (const theme of LAZY_THEMES) {
          await switchTheme(page, theme);
          await assertFullPlates(page, '.page.sources', 1, theme, `switched to ${theme} sources`);
        }
        assert.deepEqual(errors, [], `switch Sources errors: ${errors.join(' | ')}`);
      } finally { await ctx.close(); }
    }
    // 4. Studio's sources drawer
    {
      const { ctx, page, errors } = await openFresh('proof', `#studio/${msId}/01`, { ready: '.writing-page .cm-content' });
      try {
        await page.keyboard.press('Alt+s');
        await page.waitForSelector('.src-panel:not([hidden]) .pp-row', { timeout: patient(15000) });
        for (const theme of LAZY_THEMES) {
          await switchTheme(page, theme);
          await page.waitForSelector('.writing-page .cm-content', { timeout: patient(10000) });
        }
        assert.deepEqual(errors, [], `switch Studio sources errors: ${errors.join(' | ')}`);
      } finally { await ctx.close(); }
    }
    // 5. Graph's book leaf
    {
      const { ctx, page, errors } = await openFresh('proof', '#graph', { ready: '#graph-host' });
      try {
        await openGraphBookLeaf(page);
        for (const theme of LAZY_THEMES) {
          await switchTheme(page, theme);
          await page.waitForSelector('#graph-host[data-state=ready]', { timeout: patient(25000) });
        }
        assert.deepEqual(errors, [], `switch Graph leaf errors: ${errors.join(' | ')}`);
      } finally { await ctx.close(); }
    }
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(archiveDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
