#!/usr/bin/env node
// Regression suite for "Finding the way: what a walk found" (0.2.13):
// 1. [[Book Title]] opens book (not an empty note), [[Book#Chapter]] opens chapter, hover & backlinks work,
//    duplicate titles open chooser, missing name opens unsaved new note (written only on first word).
// 2. "Notes on this book" shows book title as heading and does not highlight Daybook in the bar.
// 3. Find in Notes has a small clear × button, Escape clears from anywhere in the bar,
//    and leaving to another place & returning shows folders with the note's folder open.
// 4. Graph: press a node, open it, Back -> graph returns full-size (not small beside a missing card).
// 5. Reader foot "Back to p. X" uses the exact same page number as "X of N".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-walk-found-013-'));
let srv = null;
let browser = null;

try {
  await ensureArchiveLayout(root);
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  // Seed Moby-Dick with enough text in chapter 1 to span multiple pages, plus chapter 2
  const longParas = Array.from({ length: 48 }, (_, i) =>
    `Paragraph ${i + 1}: Call me Ishmael. Whenever I find myself growing grim about the mouth and a damp drizzly November settles in my soul, I quietly take to the ship and steer across the wide grey harbour bar toward open water.`,
  );
  const { work: moby } = await importEpubApi(
    base,
    createSampleEpub({
      title: 'Moby-Dick; or, The Whale',
      author: 'Herman Melville',
      chapters: [
        { title: 'Loomings', body: longParas },
        { title: 'The Carpet-Bag', body: ['I stuffed a shirt or two into my old carpet-bag, tucked it under my arm, and started for Cape Horn and the Pacific.', 'No man prefers to sleep two in a bed.'] },
      ],
    }),
    'moby-dick.epub',
    srv.token,
  );
  // Seed two books with the exact same title (neither status=reading) to test the duplicate-book chooser
  const { work: essaysA } = await importEpubApi(
    base,
    createSampleEpub({
      title: 'Collected Essays',
      author: 'Alice North',
      chapters: [{ title: 'On Harbours', body: ['The first harbour essay by Alice North.'] }],
    }),
    'essays-a.epub',
    srv.token,
  );
  const { work: essaysB } = await importEpubApi(
    base,
    createSampleEpub({
      title: 'Collected Essays',
      author: 'Bernard South',
      chapters: [{ title: 'On Tides', body: ['The tide essay by Bernard South.'] }],
    }),
    'essays-b.epub',
    srv.token,
  );

  const textsRes = await (await fetch(`${base}/api/works/${moby.id}/texts?include=blocks`, { headers })).json();
  const texts = textsRes.texts || textsRes;
  const ch1 = texts[0];
  const ch2 = texts[1];
  const midBlock = ch1.blocks[Math.min(18, ch1.blocks.length - 1)];

  // Seed a mark with a note on Moby-Dick (for "Notes on this book")
  fs.mkdirSync(path.join(root, 'notes'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'notes', `${moby.id}.jsonl`),
    JSON.stringify({
      id: 'a-walk-1',
      date: '2026-12-31',
      kind: 'note',
      workId: moby.id,
      textId: ch1.id,
      target: midBlock.id,
      targetType: 'block',
      quote: midBlock.text.slice(0, 48),
      start: 0,
      end: 48,
      note: 'A note kept beside Moby-Dick.',
      motifs: [],
      links: [],
    }) + '\n',
  );

  // Seed notes inside a folder for Find + Book links + Graph
  const atlasDir = path.join(root, 'memory', 'notes', 'Atlas');
  fs.mkdirSync(atlasDir, { recursive: true });
  fs.writeFileSync(
    path.join(atlasDir, 'Reading Log.md'),
    '# Reading Log\n\nReturning to [[Moby-Dick]] and [[Moby-Dick#The Carpet-Bag]].\n\nCompare with [[Collected Essays]].\n\nLater write [[Never Written Yet]].\n',
  );
  fs.writeFileSync(
    path.join(atlasDir, 'Dockside.md'),
    '# Dockside\n\nTide lantern beside [[Reading Log]].\n',
  );

  fs.writeFileSync(path.join(root, 'state.json'), JSON.stringify({
    nav: 'left',
    theme: 'proof',
    light: 'night',
    opens: 'library',
  }, null, 2));

  await srv.close();
  closeAllNoteIndexes();
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const liveBase = `http://${srv.host}:${srv.port}`;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: liveBase, headers: { 'X-Alexandria-Token': srv.token } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (err) => errors.push(String(err)));

  await runner.check('1. [[Book]], [[Book#Chapter]], hover, backlinks, duplicate chooser, and unsaved missing note', async () => {
    await page.goto(`${liveBase}/ui/index.html?nohint&theme=proof&light=night&nav=left#human-memory/n/Atlas%2FReading%20Log.md`, { waitUntil: 'load' });
    await page.waitForSelector('.ns-body a.wl', { timeout: 15000 });

    // [[Moby-Dick]] is resolved to the book (not .wl.new) and shows in margin
    const mobyLink = page.locator('.ns-body a.wl', { hasText: /^Moby-Dick$/ }).first();
    assert.equal(await mobyLink.evaluate((el) => el.classList.contains('new')), false, '[[Moby-Dick]] must not be styled as missing');
    assert.equal(await mobyLink.getAttribute('data-book'), moby.id, '[[Moby-Dick]] resolves to book workId');

    // Hovering [[Moby-Dick]] shows book preview card
    await mobyLink.hover();
    await page.waitForSelector('.wl-hover[data-book]', { timeout: 5000 });
    const hoverTxt = await page.locator('.wl-hover').innerText();
    assert.ok(hoverTxt.includes('Herman Melville'), `book hover should show author: ${hoverTxt}`);

    // Clicking [[Moby-Dick]] opens the book in Reader without creating Moby-Dick.md
    await mobyLink.click();
    await page.waitForFunction(() => location.hash.startsWith('#reader/'), null, { timeout: 10000 });
    assert.equal(fs.existsSync(path.join(atlasDir, 'Moby-Dick.md')), false, 'pressing [[Moby-Dick]] must never create Moby-Dick.md');

    // Book details page shows Reading Log in backlinks
    await page.evaluate((id) => { location.hash = `#library/${id}/details`; }, moby.id);
    await page.waitForSelector('.bs-linked-row:not([hidden]) a', { timeout: 10000 });
    const backTxt = await page.locator('.bs-linked-row').innerText();
    assert.ok(backTxt.includes('Reading Log'), `book page should list Reading Log backlink: ${backTxt}`);

    // Return to Reading Log and follow [[Moby-Dick#The Carpet-Bag]] -> opens Chapter 2 directly
    await page.evaluate(() => { location.hash = '#human-memory/n/Atlas%2FReading%20Log.md'; });
    await page.waitForSelector('.ns-body a.wl', { timeout: 10000 });
    const chLink = page.locator('.ns-body a.wl', { hasText: 'The Carpet-Bag' }).first();
    await chLink.click();
    await page.waitForFunction((cid) => location.hash.startsWith('#reader/' + cid), ch2.id, { timeout: 10000 });

    // Duplicate book title [[Collected Essays]] opens the chooser menu
    await page.evaluate(() => { location.hash = '#human-memory/n/Atlas%2FReading%20Log.md'; });
    await page.waitForSelector('.ns-body a.wl', { timeout: 10000 });
    await page.locator('.ns-body a.wl', { hasText: 'Collected Essays' }).first().click();
    await page.waitForSelector('.menu-list button', { timeout: 5000 });
    const menuTxt = await page.locator('.menu-list').innerText();
    assert.ok(menuTxt.includes('Alice North') && menuTxt.includes('Bernard South'), `chooser must show both books: ${menuTxt}`);
    await page.locator('.menu-list button', { hasText: 'Bernard South' }).click();
    await page.waitForFunction(() => location.hash.startsWith('#reader/'), null, { timeout: 10000 });
    assert.equal(fs.existsSync(path.join(atlasDir, 'Collected Essays.md')), false, 'chooser must not create empty note');
    assert.ok(essaysA.id && essaysB.id);

    // Missing name [[Never Written Yet]] opens an unsaved new note, NEVER creates file on press alone
    await page.evaluate(() => { location.hash = '#human-memory/n/Atlas%2FReading%20Log.md'; });
    await page.waitForSelector('.ns-body a.wl', { timeout: 10000 });
    await page.locator('.ns-body a.wl', { hasText: 'Never Written Yet' }).first().click();
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/new/'), null, { timeout: 10000 });
    await page.waitForSelector('.ns-title', { timeout: 10000 });
    assert.equal(await page.inputValue('.ns-title'), 'Never Written Yet');
    // Leave without writing any words -> zero file written!
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.page.library', { timeout: 10000 });
    await page.waitForTimeout(150);
    assert.equal(fs.existsSync(path.join(atlasDir, 'Never Written Yet.md')), false, 'missing link must not write a file until first word');

    // Open it again and write a first word -> now creates Atlas/Never Written Yet.md
    await page.evaluate(() => { location.hash = '#human-memory/n/Atlas%2FReading%20Log.md'; });
    await page.waitForSelector('.ns-body a.wl', { timeout: 10000 });
    await page.locator('.ns-body a.wl', { hasText: 'Never Written Yet' }).first().click();
    await page.waitForSelector('.ns-body', { timeout: 10000 });
    await page.locator('.ns-body').click();
    await page.keyboard.type('First real sentence.');
    await page.waitForFunction(() => location.hash.includes('Never%20Written%20Yet.md'), null, { timeout: 10000 });
    assert.equal(fs.existsSync(path.join(atlasDir, 'Never Written Yet.md')), true, 'writing first word creates the note file');
  });

  await runner.check('2. "Notes on this book" shows book title as heading and does not mark Daybook in the bar', async () => {
    await page.evaluate((cid) => { location.hash = '#reader/' + cid; }, ch1.id);
    await page.waitForSelector('.page.reader .blk', { timeout: 15000 });
    // Navigate via the Reader left bar's "Notes on this book" link
    const folded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
    if (folded) {
      await page.click('#rail-fold');
      await page.waitForTimeout(120);
    }
    const notesBookLink = page.locator('#rail-here a.rh-link', { hasText: 'Notes on this book' });
    await notesBookLink.waitFor({ state: 'visible', timeout: 8000 });
    await notesBookLink.click();
    await page.waitForSelector('h1.db-book', { timeout: 10000 });
    const heading = (await page.locator('h1.db-book').innerText()).trim();
    assert.ok(/Moby-Dick/i.test(heading), `expected book title heading, got: ${heading}`);
    const daybookState = await page.evaluate(() => {
      const a = document.querySelector('.nc-day[href$="/daybook"]');
      return a ? { on: a.classList.contains('on'), current: a.getAttribute('aria-current') } : null;
    });
    assert.ok(daybookState && !daybookState.on && !daybookState.current, `Daybook must not be marked on book notes: ${JSON.stringify(daybookState)}`);
  });

  await runner.check('3. Find in Notes has small x clear button, Escape from anywhere in bar, and resets when returning from another place', async () => {
    await page.evaluate(() => { location.hash = '#human-memory/n/Atlas%2FDockside.md'; });
    await page.waitForSelector('.nc-find', { timeout: 10000 });
    const find = page.locator('.nc-find');
    const clearBtn = page.locator('.nc-find-clear');
    assert.equal(await clearBtn.isVisible(), false, 'clear button hidden when Find is empty');

    await find.fill('Dockside');
    await page.waitForSelector('.nc-hit', { timeout: 10000 });
    assert.equal(await clearBtn.isVisible(), true, 'clear × button visible while searching');

    // Pressing × clears Find and restores folder view
    await clearBtn.click();
    await page.waitForFunction(() => document.querySelector('.nc-find')?.value === '' && !document.querySelector('.nc-hit'));
    assert.equal(await clearBtn.isVisible(), false, 'clear button hidden after click');

    // Escape from elsewhere in the bar (#head) clears Find too
    await find.fill('Dockside');
    await page.waitForSelector('.nc-hit', { timeout: 10000 });
    await page.evaluate(() => document.querySelector('#head .place[href="#library"]')?.focus());
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.nc-find')?.value === '' && !document.querySelector('.nc-hit'));

    // Leave to Library while Find is active, then return to Notes -> folders shown again with note's folder open
    await find.fill('Dockside');
    await page.waitForSelector('.nc-hit', { timeout: 10000 });
    await page.locator('.nc-hit').first().click();
    await page.waitForFunction(() => location.hash.includes('Dockside.md'), null, { timeout: 10000 });
    await page.click('#head .place[href="#library"]');
    await page.waitForSelector('.page.library', { timeout: 10000 });
    await page.click('#head .place[href="#human-memory"]');
    await page.waitForSelector('.nc-find', { timeout: 10000 });
    await page.waitForFunction(() => document.querySelector('.nc-find')?.value === '' && document.querySelector('.nc-here')?.textContent?.trim() === 'Atlas', null, { timeout: 10000 });
  });

  await runner.check('4. Graph: press a node, open it, Back -> graph returns full-size (not shrunk beside an absent card)', async () => {
    await page.evaluate(() => { location.hash = '#graph'; });
    await page.waitForSelector('#graph-host[data-state="ready"]', { timeout: 20000 });
    await page.waitForFunction(() => {
      const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
      const a = f?.contentWindow?.graph?.atlas;
      return a && !a.moving && !a.travels && a.nodes?.length > 0;
    }, null, { timeout: 15000 });

    const beforeView = await page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
      return f?.contentWindow?.graph?.view?.() || null;
    });
    assert.ok(beforeView && beforeView.k > 0, `expected initial Atlas view: ${JSON.stringify(beforeView)}`);

    // Click the Moby-Dick node on the Atlas canvas so its card opens beside the graph (shrinking Atlas into room())
    const nodePt = await page.evaluate((id) => {
      const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
      const rect = f.getBoundingClientRect();
      const a = f.contentWindow.graph.atlas;
      const idx = a.nodes.findIndex(n => (n.ref || n.id) === id);
      if (idx < 0) return null;
      return { x: rect.left + a.X(idx), y: rect.top + a.Y(idx) };
    }, moby.id);
    assert.ok(nodePt, 'could not locate Moby-Dick node on Atlas canvas');
    await page.mouse.click(nodePt.x, nodePt.y);
    await page.waitForSelector('.gc:not([hidden]) .mbt.main', { timeout: 10000 });
    await page.waitForFunction(() => {
      const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
      const a = f?.contentWindow?.graph?.atlas;
      return a && !a.travels;
    }, null, { timeout: 10000 });

    // Open the node from its card, then press Back
    await page.click('.gc .mbt.main');
    await page.waitForFunction(() => !location.hash.startsWith('#graph'), null, { timeout: 10000 });
    await nav.show(page);
    await page.click('#back');
    await page.waitForFunction(() => location.hash.startsWith('#graph'), null, { timeout: 10000 });
    await page.waitForSelector('#graph-host[data-state="ready"]', { timeout: 15000 });
    await page.waitForFunction(() => {
      const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
      const a = f?.contentWindow?.graph?.atlas;
      return a && !a.travels;
    }, null, { timeout: 10000 });

    const afterState = await page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
      const card = document.querySelector('.gc');
      return {
        cardHidden: !card || card.hidden,
        view: f?.contentWindow?.graph?.view?.() || null,
      };
    });
    assert.equal(afterState.cardHidden, true, 'card should be closed after returning from Open');
    assert.ok(
      afterState.view && Math.abs(afterState.view.k - beforeView.k) / beforeView.k < 0.05 && Math.abs(afterState.view.x - beforeView.x) < 12,
      `graph must return at full-window view (${JSON.stringify(beforeView)}), not shrunk (${JSON.stringify(afterState.view)})`,
    );
  });

  await runner.check('5. Reader foot "Back to p. X" matches the page number "X of N" shown before jumping', async () => {
    // Verify in Mordant day at 1280x800 (turned pages)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${liveBase}/ui/index.html?nohint&theme=mordant&light=day&nav=left#reader/${ch1.id}`, { waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk', { timeout: 15000 });

    // Turn pages forward so the foot shows a page number >= 2 while plenty of chapter remains
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(150);
    }
    await page.waitForFunction(() => {
      const txt = document.querySelector('.read-n')?.textContent || '';
      const m = /^(\d[\d,]*)\s+of\s+/.exec(txt.trim());
      return m && Number(m[1].replace(/,/g, '')) >= 2;
    }, null, { timeout: 10000 });

    const beforeCount = (await page.locator('.read-n').innerText()).trim();
    const shownPage = /^(\d[\d,]*)\s+of\s+/.exec(beforeCount)?.[1];
    assert.ok(shownPage, `expected "X of N" page count, got: ${beforeCount}`);

    // (a) Jump directly to Chapter 2 -> foot "Back to p. X" matches shownPage
    await page.evaluate((cid) => { location.hash = '#reader/' + cid; }, ch2.id);
    await page.waitForSelector('.way-back', { timeout: 10000 });
    const wayBackDirect = await page.evaluate(() => {
      const b = document.querySelector('.way-back');
      return { text: b?.textContent?.trim() || '', full: b?.dataset?.full || '', short: b?.dataset?.short || '' };
    });
    assert.equal(wayBackDirect.short, `Back to p. ${shownPage}`, `direct jump Back-to must match shown page ${shownPage}: ${JSON.stringify(wayBackDirect)}`);

    // (b) Return to saved page, leave to Notes, then visit a passage in Chapter 2 -> foot "Back to p. X" still matches shownPage
    await page.click('.way-back');
    await page.waitForFunction((pg) => (document.querySelector('.read-n')?.textContent || '').trim().startsWith(pg + ' of '), shownPage, { timeout: 10000 });
    await page.evaluate(() => { location.hash = '#human-memory/n/Atlas%2FDockside.md'; });
    await page.waitForSelector('.sheet', { timeout: 10000 });
    const ch2Block = ch2.blocks[0];
    await page.evaluate(({ cid, bid }) => { location.hash = `#reader/${cid}?at=${encodeURIComponent(bid)}`; }, { cid: ch2.id, bid: ch2Block.id });
    await page.waitForSelector('.way-back', { timeout: 10000 });
    const wayBackVisit = await page.evaluate(() => {
      const b = document.querySelector('.way-back');
      return { text: b?.textContent?.trim() || '', full: b?.dataset?.full || '', short: b?.dataset?.short || '' };
    });
    assert.equal(wayBackVisit.short, `Back to p. ${shownPage}`, `visit-from-Notes Back-to must match shown page ${shownPage}: ${JSON.stringify(wayBackVisit)}`);
  });

  if (errors.length) {
    throw new Error(`Uncaught page errors: ${errors.join(' | ')}`);
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.close().catch(() => {});
  closeAllNoteIndexes();
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
