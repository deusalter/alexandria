#!/usr/bin/env node
// Verifies three evening-reading mends in Proof by night at 1920x1080:
// 1. Cross-book pace fallback in Your reading (#1561): starting a new book uses overallPace until the new book has its own.
// 2. Today's live candle Edit popover (#1602): never opens empty when today's only row is the currently running stretch.
// 3. Range-labelled PDF sections (#1593): Reader foot suppresses synthetic chapter countdown while keeping book and page time left.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';
import { dayOf, shift } from '../ui/reading/days.js';

const runner = createRunner();
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evening-gaps-'));
const errors = [];
let srv = null;
let browser = null;

async function writeBook(id, title, chapters, extraMeta = {}) {
  const folder = path.join(dir, 'books', id);
  const textDir = path.join(folder, 'text');
  await fs.mkdir(textDir, { recursive: true });
  const textIds = chapters.map((_, i) => `t-${id}-${i + 1}`);
  const toc = chapters.map((ch, i) => ({
    textId: textIds[i],
    label: ch.label,
    chars: ch.body.join(' ').length,
  }));
  const meta = {
    id,
    title,
    short: title,
    author: 'C. Marsh',
    kind: 'novel',
    language: 'English',
    textIds,
    toc,
    ...extraMeta,
  };
  await fs.writeFile(path.join(folder, 'meta.json'), JSON.stringify(meta));
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const blocks = ch.body.map((p, idx) => ({ id: `${textIds[i]}:${idx + 1}`, kind: 'p', text: p }));
    await fs.writeFile(
      path.join(textDir, `${i}.json`),
      JSON.stringify({ id: textIds[i], workId: id, title: ch.label, blocks, form: 'prose', footnotes: [] }),
    );
  }
  return { id, textIds };
}

const filler = (seed, count = 45) =>
  Array.from({ length: count }, (_, i) =>
    `${seed} sentence ${i + 1} follows the cold sea road past the northern beacon and down to the quiet harbour wall before dusk.`
  ).join(' ');

try {
  const b1 = await writeBook('w-prior', 'Winter Harbour', [
    { label: 'Chapter 1', body: [filler('Prior chapter one', 45), filler('Prior chapter one part two', 45)] },
    { label: 'Chapter 2', body: [filler('Prior chapter two', 45)] },
  ]);
  const b2 = await writeBook('w-new', 'Northern Soundings', [
    { label: 'Chapter 1', body: [filler('New book chapter one', 60), filler('New book chapter one more', 60)] },
    { label: 'Chapter 2', body: [filler('New book chapter two', 80)] },
    { label: 'Chapter 3', body: [filler('New book chapter three', 80)] },
  ]);
  const bPdf = await writeBook('w-pdf', 'Four Voices', [
    { label: 'Pages 1-40', body: [filler('First scanned section', 35), filler('First section continuation', 35)] },
    { label: 'Pages 41\u201380', body: [filler('Second scanned section', 60), filler('Second section continuation', 60)] },
  ], { sourceFormat: 'pdf', hasTextLayer: true, pageCount: 80 });

  // Seed one established evening yesterday on w-prior (20 min, 4000 words -> 200 wpm)
  // and one brief live/new sitting today on w-new (3 min, 350 words — below w-new's own 5 min & 1000 word threshold).
  const now = new Date();
  const todayKey = dayOf(now);
  const prevKey = shift(todayKey, -1);
  const yesterday = new Date(`${prevKey}T21:00:00`);
  const yEnd = new Date(yesterday.getTime() + 1200 * 1000);
  const dayFloor = new Date(`${todayKey}T04:01:00`).getTime();
  const todayStart = new Date(Math.max(now.getTime() - 180 * 1000, dayFloor));
  const todayEnd = new Date(Math.max(now.getTime(), todayStart.getTime() + 60 * 1000));

  const monthKey = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const sessionsDir = path.join(dir, 'reading', 'sessions');
  await fs.mkdir(sessionsDir, { recursive: true });
  const rowsByMonth = new Map();
  const addRow = (row) => {
    const mk = monthKey(new Date(row.start));
    if (!rowsByMonth.has(mk)) rowsByMonth.set(mk, []);
    rowsByMonth.get(mk).push(JSON.stringify(row));
  };
  addRow({
    id: 'r-prior-1',
    book: b1.id,
    chapter: b1.textIds[0],
    start: yesterday.toISOString(),
    end: yEnd.toISOString(),
    seconds: 1200,
    words: 4000,
    pages: 14,
    from: 0,
    to: 4000,
    paceWords: 4000,
    paceSeconds: 1200,
    kind: 'read',
  });
  addRow({
    id: 'r-pdf-1',
    book: bPdf.id,
    chapter: bPdf.textIds[0],
    start: new Date(yesterday.getTime() - 3600 * 1000).toISOString(),
    end: new Date(yesterday.getTime() - 3300 * 1000).toISOString(),
    seconds: 300,
    words: 1000,
    pages: 4,
    from: 0,
    to: 1000,
    paceWords: 1000,
    paceSeconds: 300,
    kind: 'read',
  });
  addRow({
    id: 'r-new-today',
    book: b2.id,
    chapter: b2.textIds[0],
    start: todayStart.toISOString(),
    end: todayEnd.toISOString(),
    seconds: 180,
    words: 350,
    pages: 1.5,
    from: 0,
    to: 350,
    paceWords: 350,
    paceSeconds: 180,
    kind: 'read',
  });
  for (const [mk, lines] of rowsByMonth) {
    await fs.writeFile(path.join(sessionsDir, `${mk}.jsonl`), lines.join('\n') + '\n');
  }

  srv = await startRealServer({ archiveDir: dir, name: 'evening-gaps' });
  browser = await launchBrowser();

  await runner.check('Your reading: cross-book pace fallback on a new book & non-empty Edit popover for today’s live stretch', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(String(e)));

    // Supply active live clock matching today's single checkpoint row on disk so withLiveClock marks it live: true.
    await page.route('**/api/reading/sessions*', async (route) => {
      const resp = await route.fetch();
      const json = await resp.json();
      json.active = {
        book: b2.id,
        chapter: b2.textIds[0],
        start: todayStart.toISOString(),
        seconds: 195,
        kind: 'read',
      };
      await route.fulfill({ response: resp, body: JSON.stringify(json), contentType: 'application/json' });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=proof&light=night#your-reading`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.cd-book-info', { timeout: 10000 });

    // (1) Cross-book pace fallback: w-new has only 3 min & 350 words, yet overallPace (200 wpm from w-prior) gives time left & pace line.
    await page.waitForSelector('.cd-wax-left', { timeout: 6000 });
    const waxLeft = (await page.locator('.cd-wax-left').textContent()).trim();
    const paceLine = (await page.locator('.cd-book-pace').textContent()).trim();
    assert.match(waxLeft, /left$/i, `Expected time left over unlit wax via overallPace fallback, got "${waxLeft}"`);
    assert.match(paceLine, /words\s+a\s+minute/i, `Expected pace line under resting book, got "${paceLine}"`);

    // (2) Click today's live-only candle to open Edit popover: must render the live row, not an empty box,
    // and stay strictly inside the window and clear of today's caption at 1920x1080 (Proof night) and 1280x800 (Mordant day & Legenda night).
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const checkPopoverGeometry = async (label) => {
      const todayBtn = page.locator(`.cd-hit[data-date="${todayKey}"]`);
      await todayBtn.waitFor({ timeout: 6000 });
      await todayBtn.click();
      await page.waitForSelector('.cd-pop .cd-pop-row.is-live', { timeout: 6000 });
      const geo = await page.evaluate(() => {
        const pop = document.querySelector('.cd-pop');
        const pr = pop.getBoundingClientRect();
        const note = document.querySelector('.cd-note-today');
        const nr = note?.getBoundingClientRect() || null;
        const overlapsNote = Boolean(nr && pr.left < nr.right - 1 && pr.right > nr.left + 1 && pr.top < nr.bottom - 1 && pr.bottom > nr.top + 1);
        return {
          inWindow: pr.left >= 0 && pr.top >= 0 && pr.right <= innerWidth + 0.5 && pr.bottom <= innerHeight + 0.5,
          overlapsNote,
          pop: { left: Math.round(pr.left), top: Math.round(pr.top), right: Math.round(pr.right), bottom: Math.round(pr.bottom) },
          note: nr ? { left: Math.round(nr.left), top: Math.round(nr.top), right: Math.round(nr.right), bottom: Math.round(nr.bottom) } : null,
          vp: { w: innerWidth, h: innerHeight },
        };
      });
      assert.equal(geo.inWindow, true, `${label}: popover must stay inside viewport: ${JSON.stringify(geo)}`);
      assert.equal(geo.overlapsNote, false, `${label}: popover must stay off today’s caption: ${JSON.stringify(geo)}`);
    };

    await checkPopoverGeometry('Proof night 1920x1080');
    const popText = (await page.locator('.cd-pop .cd-pop-row.is-live').textContent()).trim();
    assert.match(popText, /Northern Soundings/i, `Popover live row shows book title: "${popText}"`);
    assert.match(popText, /reading now/i, `Popover live row marks active reading stretch: "${popText}"`);
    assert.equal(await page.locator('.cd-pop .cd-open').count(), 1, 'Popover live row keeps an Open link');

    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator('.cd-pop').count()) === 0, 'Closed popover on Escape', 4000);

    for (const [theme, light, label] of [['mordant', 'day', 'Mordant day 1280x800'], ['legenda', 'night', 'Legenda night 1280x800']]) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=${theme}&light=${light}#your-reading`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.cd-book-info', { timeout: 10000 });
      await checkPopoverGeometry(label);
      await page.keyboard.press('Escape');
      await waitForCondition(async () => (await page.locator('.cd-pop').count()) === 0, `${label}: closed popover on Escape`, 4000);
    }

    assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('Reader foot on range-labelled PDF sections: omits synthetic chapter countdown while showing book & page time left', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=proof&light=night#reader/${bPdf.textIds[0]}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk', { timeout: 10000 });
    if (!await page.locator('.book.turned').count()) await page.keyboard.press('p');
    await page.waitForSelector('.book.turned.spread .blk', { timeout: 10000 });

    // Wait for /api/reading/clock to supply our established pace (200 wpm) and paint .read-time.
    await page.waitForSelector('.read-foot .read-time', { timeout: 8000 });
    const firstText = (await page.locator('.read-foot .read-time').textContent()).trim();
    assert.match(firstText, /left in this book$/i, `Range section falls back to whole-book time left, got "${firstText}"`);
    assert.doesNotMatch(firstText, /chapter/i, `Range section never shows synthetic chapter time left: "${firstText}"`);
    assert.equal(await page.locator('.read-left:visible').count(), 0, 'Synthetic chapter page countdown stays hidden');
    assert.doesNotMatch(await page.locator('.read-foot').innerText(), /Pages 1-40/i, 'Synthetic range label stays out of the foot');

    // First click switches immediately to page time left; second click returns to book time left.
    // Facing pages fades the foot after a quiet beat (book-away); move into the foot strip to wake it first.
    const box = await page.locator('.read-foot .read-time').boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await waitForCondition(() => page.evaluate(() => !document.body.classList.contains('book-away')), 'Foot wakes on pointer move', 4000);
    await page.click('.read-foot .read-time');
    await waitForCondition(async () => /left on this page$/i.test((await page.locator('.read-foot .read-time').textContent()).trim()), 'First click switches to page time left', 4000);
    await page.click('.read-foot .read-time');
    await waitForCondition(async () => /left in this book$/i.test((await page.locator('.read-foot .read-time').textContent()).trim()), 'Second click returns to book time left', 4000);

    assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
