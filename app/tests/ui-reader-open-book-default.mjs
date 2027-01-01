#!/usr/bin/env node
// A new library opens its first book as an open book (Pages + full-book facing pages on wide windows,
// one page on small windows), while any library with a saved reading place, reading record, or explicit
// Scroll/Pages choice keeps exactly what it has.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { hasReadingHistory } from '../server/reading/sessions.mjs';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  waitInPage,
} from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const temps = [];
const servers = [];
let browser = null;

const makeEpub = () => {
  const paras = Array.from({ length: 28 }, (_, i) =>
    `Paragraph ${i + 1}: Along the outer harbour wall the tide moved quietly past the granite steps, while lamps lit one by one in the upper rooms overlooking the bay and its narrow soundings.`);
  return createSampleEpub({
    title: 'Harbour Soundings',
    author: 'E. Vance',
    chapters: [
      { title: 'Chapter 1. The Wall', body: paras },
      { title: 'Chapter 2. The Tide', body: paras.slice(0, 16) },
    ],
  });
};

async function startArchive(label, setupFn = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `alex-open-book-${label}-`));
  temps.push(dir);
  await ensureArchiveLayout(dir);
  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.push(srv);
  const baseUrl = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };
  const { work, texts } = await importEpubApi(baseUrl, makeEpub(), 'harbour.epub', srv.token);
  const textId = texts[0];
  if (setupFn) await setupFn({ dir, srv, baseUrl, headers, work, texts, textId });
  return { dir, srv, baseUrl, headers, work, texts, textId };
}

try {
  await runner.check('hasReadingHistory detects whether reading/sessions contains any recorded session', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-reading-hist-'));
    temps.push(tmpDir);
    assert.equal(await hasReadingHistory(tmpDir), false, 'fresh directory has no reading history');
    fs.mkdirSync(path.join(tmpDir, 'reading', 'sessions'), { recursive: true });
    const row = {
      id: 'rs-1',
      book: 'w-1',
      chapter: 't-1-1',
      start: '2026-01-15T20:00:00.000Z',
      end: '2026-01-15T20:10:00.000Z',
      kind: 'read',
      from: 0,
      to: 250,
      seconds: 600,
      words: 250,
      pages: 1,
      paceWords: 250,
      paceSeconds: 600,
    };
    fs.writeFileSync(path.join(tmpDir, 'reading', 'sessions', '2026-01.jsonl'), JSON.stringify(row) + '\n', 'utf8');
    assert.equal(await hasReadingHistory(tmpDir), true, 'directory with a valid session row has reading history');
  });

  browser = await launchBrowser();

  await runner.check('brand-new library shows Pages in Settings, opens as full facing pages on wide and single page on narrow, and stays Pages after reload', async () => {
    const a = await startArchive('fresh');
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, { ...a.srv, asNew: true, baseUrl: a.baseUrl, headers: a.headers });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${a.baseUrl}/ui/index.html?nohint&theme=proof&light=night#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.choice [data-id=turn]');

    // Verify defaultTurned and readingType directly on the browser module across archive shapes.
    const unit = await page.evaluate(async () => {
      const { defaultTurned, readingType } = await import('/ui/reader/type.js');
      const mockStore = (map, { hasReading = false } = {}) => ({
        get: (k, d) => (k in map ? map[k] : d),
        hasReadingHistory: () => hasReading || Object.entries(map).some(([k, v]) => {
          if (v == null) return false;
          const pharosIds = new Set(Object.entries(map)
            .filter(([pk, pv]) => pk.startsWith('place.') && pv?.fromPharos && typeof pv.textId === 'string')
            .map(([, pv]) => pv.textId));
          if (k === 'visiting') return true;
          if (k === 'last.reader') return !(typeof v === 'string' && pharosIds.has(v));
          if (k.startsWith('place.')) return Boolean(v && typeof v === 'object' && typeof v.textId === 'string' && !v.fromPharos);
          if (k.startsWith('last.') && typeof v === 'string' && (k.startsWith('last.w-') || v.startsWith('t-'))) return !pharosIds.has(v);
          if (/^(furthest|said|leaf|original)\./.test(k)) return true;
          if (k.startsWith('bookmarks.')) return Array.isArray(v) && v.length > 0;
          return false;
        }),
      });
      return {
        brandNew: defaultTurned(mockStore({}), { works: [] }),
        brandNewType: readingType(mockStore({}), { works: [] }).turned,
        studioOnly: defaultTurned(mockStore({ 'place.ms-1': { n: 1, kind: 'chapter', at: 0 }, 'last.studio': 'ms-1/01', 'last.note': { path: 'a.md' } }), { works: [] }),
        pharosOnly: defaultTurned(mockStore({
          'place.w-moby': { textId: 't-moby-1', block: 't-moby-1:b1', at: 0, fromPharos: true },
          'last.w-moby': 't-moby-1',
          'last.reader': 't-moby-1',
        }), { works: [] }),
        savedPlace: defaultTurned(mockStore({ 'place.w-moby': { textId: 't-moby-1', block: 't-moby-1:b1', at: 0 } }), { works: [] }),
        lastReader: defaultTurned(mockStore({ 'last.reader': 't-moby-1' }), { works: [] }),
        sessionHist: defaultTurned(mockStore({}, { hasReading: true }), { works: [] }),
        workProgress: defaultTurned(mockStore({}), { works: [{ id: 'w-1', progress: 0.2 }] }),
        workOpened: defaultTurned(mockStore({}), { works: [{ id: 'w-1', lastOpened: '2026-01-01' }] }),
        workDefaultStatus: defaultTurned(mockStore({}), { works: [{ id: 'w-1', status: 'reading' }] }),
        workFinished: defaultTurned(mockStore({}), { works: [{ id: 'w-1', status: 'read' }] }),
        guideOnly: defaultTurned(mockStore({}), { works: [{ id: 'w-guide', guide: true, progress: 0.8 }] }),
        explicitScroll: defaultTurned(mockStore({ type: { turned: false } }), { works: [] }),
        explicitPages: defaultTurned(mockStore({ type: { turned: true }, 'last.reader': 't-moby-1' }, { hasReading: true }), { works: [{ id: 'w-1', progress: 0.5 }] }),
      };
    });
    assert.deepEqual(unit, {
      brandNew: true,
      brandNewType: true,
      studioOnly: true,
      pharosOnly: true,
      savedPlace: false,
      lastReader: false,
      sessionHist: false,
      workProgress: false,
      workOpened: false,
      workDefaultStatus: true,
      workFinished: false,
      guideOnly: true,
      explicitScroll: false,
      explicitPages: true,
    }, `defaultTurned/readingType unit matrix failed: ${JSON.stringify(unit)}`);
    assert.equal(
      await page.locator('.choice [data-id=turn]').getAttribute('aria-checked'),
      'true',
      'Settings -> Look -> Read defaults to Pages on a new library',
    );
    // Changing type size before opening a book must not flip a new library to Scroll.
    await page.locator('.set-look .dial[data-k=size] button', { hasText: '+' }).click();
    await waitInPage(page, () => window.AX?.store?.get('type', {})?.size === 21, null, 'type size updated');
    assert.equal(
      await page.locator('.choice [data-id=turn]').getAttribute('aria-checked'),
      'true',
      'Read stays Pages after bumping Type size',
    );

    await page.evaluate((id) => window.AX.go('#reader/' + id), a.textId);
    await page.waitForSelector('.book.turned.full-book.spread .blk');
    const wide = await page.evaluate(() => ({
      bookPages: document.documentElement.classList.contains('book-pages'),
      spread: Boolean(document.querySelector('.book.turned.full-book.spread')),
      bleed: Boolean(document.querySelector('.leaf-bed.spread.leaf-bleed:not([hidden])')),
      pressed: document.querySelector('.read-foot button.foot-pages')?.getAttribute('aria-pressed'),
      size: window.AX?.state?.page?.flow?.type?.size,
      footN: document.querySelector('.read-n')?.textContent || '',
    }));
    assert.equal(wide.bookPages, true, 'html.book-pages is set on first open');
    assert.equal(wide.spread, true, 'opens as facing spread at 1920x1080');
    assert.equal(wide.bleed, true, 'edge-to-edge open book bed is visible');
    assert.equal(wide.pressed, 'true', 'Pages button is pressed');
    assert.equal(wide.size, 21, 'chosen type size is preserved');

    // Wait for state to settle on disk (now last.reader & place.* exist), then reload: must stay Pages!
    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.turned.full-book.spread .blk');
    assert.equal(
      await page.evaluate(() => document.documentElement.classList.contains('book-pages') && window.AX.state.page.flow.type.turned),
      true,
      'stays in Pages after reload once reading place is saved',
    );

    // Book card and Your reading agree with the Reader's page model without errors.
    const readerTotal = await page.evaluate(() => {
      const m = (document.querySelector('.read-n')?.textContent || '').match(/of\s+~?([\d,]+)/);
      return m ? Number(m[1].replace(/,/g, '')) : 0;
    });
    assert.ok(readerTotal >= 2, `Reader shows whole-book page count (got ${readerTotal})`);
    await page.evaluate((id) => window.AX.go(`#library/${id}/details`), a.work.id);
    await page.waitForSelector('.page.book-sheet .bs-title');
    const cardTotal = await page.evaluate(async (id) => {
      const { createBookPageModel } = await import('/ui/js/places/book-pages-count.js');
      return createBookPageModel(window.ALEXANDRIA.get(id)).total;
    }, a.work.id);
    assert.equal(cardTotal, readerTotal, `Book card page count (${cardTotal}) matches Reader (${readerTotal})`);

    // Narrow window opens as a single full-book page, not two crammed pages.
    await page.setViewportSize({ width: 760, height: 720 });
    await page.goto(`${a.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#reader/${a.textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.turned.full-book .blk');
    const narrow = await page.evaluate(() => ({
      turned: Boolean(document.querySelector('.book.turned.full-book')),
      spread: Boolean(document.querySelector('.book.spread')),
    }));
    assert.equal(narrow.turned, true, 'narrow window still opens in full-book Pages mode');
    assert.equal(narrow.spread, false, 'narrow window shows one page instead of two');

    await ctx.close();
  });

  await runner.check('welcome Pharos mark on first book still opens in Pages and stays Pages after reload', async () => {
    const a = await startArchive('pharos', async ({ baseUrl, headers, work, textId }) => {
      await fetch(`${baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: [
            { key: 'place.' + work.id, value: { textId, block: `${textId}:b1`, at: 0, fromPharos: true } },
            { key: 'last.' + work.id, value: textId },
            { key: 'last.reader', value: textId },
          ],
        }),
      });
    });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, { ...a.srv, asNew: true, baseUrl: a.baseUrl, headers: a.headers });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${a.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#reader/${a.textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.turned.full-book.spread .blk');
    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.turned.full-book.spread .blk');
    await ctx.close();
  });

  await runner.check('used archive with a saved reading place (and no saved Read choice) stays in Scroll', async () => {
    const a = await startArchive('used-place', async ({ baseUrl, headers, work, textId }) => {
      await fetch(`${baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: [
            { key: 'place.' + work.id, value: { textId, block: `${textId}:b3`, at: 0, book: 0.1 } },
            { key: 'last.reader', value: textId },
          ],
        }),
      });
    });
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, { ...a.srv, asNew: true, baseUrl: a.baseUrl, headers: a.headers });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${a.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.choice [data-id=scroll]');
    assert.equal(
      await page.locator('.choice [data-id=scroll]').getAttribute('aria-checked'),
      'true',
      'Settings -> Look -> Read keeps Scroll for a used archive',
    );

    await page.evaluate((id) => window.AX.go('#reader/' + id), a.textId);
    await page.waitForSelector('.book.scrolled .blk');
    assert.equal(
      await page.evaluate(() => !document.documentElement.classList.contains('book-pages') && !window.AX.state.page.flow.type.turned),
      true,
      'Reader keeps Scroll for an archive with a saved reading place',
    );

    // Explicit opt-in to Pages persists across reload.
    await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.turned.full-book.spread');
    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.turned.full-book.spread .blk');

    await ctx.close();
  });

  await runner.check('used archive with a reading session record (and empty state.json) stays in Scroll', async () => {
    const a = await startArchive('used-session', async ({ dir, work, textId }) => {
      fs.mkdirSync(path.join(dir, 'reading', 'sessions'), { recursive: true });
      const row = {
        id: 'rs-upgrade',
        book: work.id,
        chapter: textId,
        start: '2026-01-12T21:00:00.000Z',
        end: '2026-01-12T21:14:00.000Z',
        kind: 'read',
        from: 0,
        to: 420,
        seconds: 840,
        words: 420,
        pages: 2,
        paceWords: 420,
        paceSeconds: 840,
      };
      fs.writeFileSync(path.join(dir, 'reading', 'sessions', '2026-01.jsonl'), JSON.stringify(row) + '\n', 'utf8');
    });
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, { ...a.srv, asNew: true, baseUrl: a.baseUrl, headers: a.headers });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${a.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.choice [data-id=scroll]');
    assert.equal(await page.evaluate(() => Boolean(window.ALEXANDRIA_STATE_META?.hasReading)), true, 'start.js reports hasReading=true');
    assert.equal(
      await page.locator('.choice [data-id=scroll]').getAttribute('aria-checked'),
      'true',
      'Settings -> Look -> Read keeps Scroll when reading sessions exist',
    );

    await page.evaluate((id) => window.AX.go('#reader/' + id), a.textId);
    await page.waitForSelector('.book.scrolled .blk');
    assert.equal(
      await page.evaluate(() => !document.documentElement.classList.contains('book-pages') && !window.AX.state.page.flow.type.turned),
      true,
      'Reader keeps Scroll when archive has a reading record',
    );
    await ctx.close();
  });

  await runner.check('explicit Scroll choice in Settings on a brand-new library opens the first book in Scroll', async () => {
    const a = await startArchive('explicit-scroll');
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, { ...a.srv, asNew: true, baseUrl: a.baseUrl, headers: a.headers });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${a.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.choice [data-id=scroll]');
    await page.click('.choice [data-id=scroll]');
    await page.waitForSelector('.choice [data-id=scroll][aria-checked=true]');
    await page.evaluate((id) => window.AX.go('#reader/' + id), a.textId);
    await page.waitForSelector('.book.scrolled .blk');
    assert.equal(
      await page.evaluate(() => !document.documentElement.classList.contains('book-pages') && !window.AX.state.page.flow.type.turned),
      true,
      'explicit Scroll choice opens first book in Scroll',
    );
    await ctx.close();
  });

  assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const s of servers) await s.stop?.().catch(() => {});
  for (const d of temps) fs.rmSync(d, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
