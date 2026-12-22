#!/usr/bin/env node
// Behaviour walk: Your memory, Agents' memory, and Discoveries through the screen only.
import fs from 'node:fs';
import path from 'node:path';
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  UI_SELECTORS,
  importEpubApi,
  pressShortcut,
  waitForCondition,
  authenticateContext,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const pageErrors = [];

const epubBuf = createSampleEpub({
  title: 'The Northern Soundings',
  author: 'Clara Fenwick',
  year: '1894',
});

try {
  srv = await startRealServer();
  const imported = await importEpubApi(srv.baseUrl, epubBuf, 'northern-soundings.epub');
  const workId = imported.work.id;
  const ch1Id = imported.texts[0];

  // Create two annotations via HTTP API so "Notes in books" has notes to edit, delete, and jump to
  const ann1Res = await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({
      textId: ch1Id,
      block: `${ch1Id}:1`,
      start: 22,
      end: 41,
      quote: 'mark cut into stone',
      kind: 'note',
      note: 'Stone benchmark above spring tide.',
    }),
  });
  if (!ann1Res.ok) throw new Error('Setup annotation 1 failed');
  const ann1 = (await ann1Res.json()).annotation;

  const ann2Res = await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({
      textId: ch1Id,
      block: `${ch1Id}:2`,
      start: 35,
      end: 74,
      quote: 'measuring twice across the grey channel',
      kind: 'note',
      note: 'Temporary note to delete from memory.',
    }),
  });
  if (!ann2Res.ok) throw new Error('Setup annotation 2 failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  // 1. Your memory: empty state, write entries, list, step with arrows
  await runner.check('Your memory: empty state, write two entries, list, and step with arrows', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory`, { waitUntil: 'load' });
    await page.waitForSelector(UI_SELECTORS.emptyState, { timeout: 6000 });

    // Write first entry
    const entry1Title = 'Morning at the Breakwater';
    const entry1Body = 'Low cloud over the harbour wall and calm water inside — verbatim check 1894.';
    await page.getByRole('button', { name: /Write an entry/i }).click();
    await page.getByRole('textbox', { name: /Entry title/i }).fill(entry1Title);
    await page.getByRole('textbox', { name: /Entry text/i }).fill(entry1Body);
    await page.getByRole('button', { name: /Save entry/i }).click();
    await page.waitForFunction(
      ({ title, body }) => {
        const t = document.querySelector('.entry-title')?.textContent || '';
        const p = document.querySelector('.mem-pane')?.innerText || '';
        return t.includes(title) && p.includes(body);
      },
      { title: entry1Title, body: entry1Body },
      { timeout: 6000 }
    );

    // Confirm exact title and body were written to disk (accept memory/her or memory/yours)
    await waitForCondition(() => {
      for (const sub of ['her', 'yours']) {
        const dir = path.join(srv.archiveDir, 'memory', sub);
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.md'))) {
          const raw = fs.readFileSync(path.join(dir, f), 'utf8');
          if (raw.includes(entry1Title) && raw.includes(entry1Body)) return true;
        }
      }
      return false;
    }, 'Memory entry title and verbatim body not found on disk');

    // Reload and confirm title and exact body survive
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(
      ({ title, body }) => {
        const t = document.querySelector('.entry-title')?.textContent || '';
        const p = document.querySelector('.mem-pane')?.innerText || '';
        return t.includes(title) && p.includes(body);
      },
      { title: entry1Title, body: entry1Body },
      { timeout: 6000 }
    );

    // Write second entry
    await page.getByRole('button', { name: /\+ New entry/i }).click();
    await page.getByRole('textbox', { name: /Entry title/i }).fill('Evening Soundings');
    await page.getByRole('textbox', { name: /Entry text/i }).fill('Measured twelve fathoms off the outer point.');
    await page.getByRole('button', { name: /Save entry/i }).click();
    await page.waitForFunction(
      () => document.querySelector('.entry-title')?.textContent.includes('Evening Soundings'),
      undefined,
      { timeout: 6000 }
    );

    const listCount = await page.locator('.mem-index .mi').count();
    if (listCount < 2) throw new Error(`Expected >=2 entries in memory list, got ${listCount}`);

    // Step with ArrowUp and ArrowDown
    const activeBefore = (await page.locator('.entry-title').innerText()).trim();
    await page.keyboard.press('ArrowUp');
    await page.waitForFunction(
      (prev) => {
        const cur = document.querySelector('.entry-title')?.textContent.trim();
        return cur && cur !== prev;
      },
      activeBefore,
      { timeout: 4000 }
    );
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(
      (expected) => document.querySelector('.entry-title')?.textContent.trim() === expected,
      activeBefore,
      { timeout: 4000 }
    );
  });

  // 2. Your memory: notes in books list, edit, delete, open book at passage
  await runner.check('Your memory: notes in books list, edit, delete, and open passage in Reader', async () => {
    await page.locator('.modes a', { hasText: UI_SELECTORS.notesInBooksText }).click();
    await page.waitForSelector('.hn', { timeout: 6000 });

    const rowsBefore = await page.locator('.hn').count();
    if (rowsBefore !== 2) throw new Error(`Expected 2 notes in books, got ${rowsBefore}`);

    // Edit first note and verify on disk and after reload
    const notesFile = path.join(srv.archiveDir, 'notes', `${workId}.jsonl`);
    const firstRow = page.locator('.hn', { hasText: 'Stone benchmark' }).first();
    await firstRow.getByRole('button', { name: /^Edit$/i }).click();
    const editTa = firstRow.locator('textarea');
    await editTa.fill('Edited benchmark note from memory.');
    await firstRow.getByRole('button', { name: /^Save$/i }).click();
    await page.waitForFunction(
      () => document.querySelector('.mem-pane')?.innerText.includes('Edited benchmark note from memory.'),
      undefined,
      { timeout: 6000 }
    );
    await waitForCondition(
      () => fs.existsSync(notesFile) && fs.readFileSync(notesFile, 'utf8').includes('Edited benchmark note from memory.'),
      'Edited note not persisted to notes/<workId>.jsonl'
    );

    // Delete second note and verify removal on disk and after reload
    const secondRow = page.locator('.hn', { hasText: 'Temporary note to delete' }).first();
    await secondRow.getByRole('button', { name: /^Delete$/i }).click();
    await page.waitForFunction(
      () => document.querySelectorAll('.hn').length === 1,
      undefined,
      { timeout: 6000 }
    );
    await waitForCondition(
      () => fs.existsSync(notesFile) && !fs.readFileSync(notesFile, 'utf8').includes('Temporary note to delete'),
      'Deleted note still present in notes/<workId>.jsonl'
    );

    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.hn', { timeout: 6000 });
    const rowsAfterReload = await page.locator('.hn').count();
    if (rowsAfterReload !== 1) throw new Error(`Expected 1 note after reload, got ${rowsAfterReload}`);
    const paneAfterReload = await page.locator('.mem-pane').innerText();
    if (!paneAfterReload.includes('Edited benchmark note from memory.')) {
      throw new Error('Edited note missing after reload');
    }
    if (paneAfterReload.includes('Temporary note to delete')) {
      throw new Error('Deleted note returned after reload');
    }

    // Open the book at the passage
    await page.locator('.hn a', { hasText: /Open the book at this passage/i }).first().click();
    await page.waitForFunction(
      (id) => location.hash.startsWith('#reader/') && location.hash.includes(`?at=${id}`),
      ann1.id,
      { timeout: 6000 }
    );
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
  });

  // 3. Agents' memory & Discoveries empty states
  await runner.check('Agents memory and Discoveries: empty states render cleanly', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#agent-memory`, { waitUntil: 'load' });
    await page.waitForSelector('.page.memory.agents', { timeout: 6000 });
    const switchCount = await page.locator('.agent-switch a').count();
    if (switchCount !== 3) throw new Error(`Expected 3 agent switcher links, got ${switchCount}`);
    // Before core.md removes ag.self, only the 'self' item exists; after removal, emptyState is shown.
    const recordedItems = await page.locator('.am-index .mi:not([data-id="self"])').count();
    if (recordedItems !== 0) throw new Error(`Expected 0 recorded agent memory items in empty archive, got ${recordedItems}`);

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#discovery`, { waitUntil: 'load' });
    await page.waitForSelector(UI_SELECTORS.emptyState, { timeout: 6000 });
    const discText = await page.locator('#main').innerText();
    if (!/No discoveries yet|Add another book|Add two books/i.test(discText)) {
      throw new Error('Expected empty Discoveries state, got: ' + discText.slice(0, 120));
    }
  });

  // 4. Agents' memory with fixture files on disk; switching agents by click and [ ]
  await runner.check('Agents memory: fixture files show entries and switching works by click and [ ]', async () => {
    const claudeDir = path.join(srv.archiveDir, 'memory', 'agents', 'claude');
    const codexDir = path.join(srv.archiveDir, 'memory', 'agents', 'codex');
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(codexDir, { recursive: true });

    fs.writeFileSync(
      path.join(claudeDir, 'understanding.jsonl'),
      JSON.stringify({
        id: 'cl-u-01',
        kind: 'understanding',
        title: 'Attention to tidal datums',
        text: 'Repeatedly compares physical marks in stone with paper charts.',
        updated: '2026-12-20',
        revisions: [{ date: '2026-12-20', note: 'First noted in Northern Soundings.' }],
      }) + '\n'
    );
    fs.writeFileSync(
      path.join(codexDir, 'research.jsonl'),
      JSON.stringify({
        id: 'cx-r-01',
        kind: 'research',
        question: 'Admiralty benchmark conventions of 1894',
        date: '2026-12-20',
        summary: 'Benchmarks were cut as broad arrows above mean high water.',
        findings: ['Broad-arrow marks appear in 1894 coastal surveys.'],
        sources: [{ title: 'Admiralty Manual', author: 'Hydrographic Office', year: 1894 }],
      }) + '\n'
    );

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#agent-memory/claude`, { waitUntil: 'load' });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(
      () => document.querySelector('.am-index')?.innerText.includes('Attention to tidal datums'),
      undefined,
      { timeout: 6000 }
    );
    await page.locator('.am-index a', { hasText: 'Attention to tidal datums' }).click();
    await page.waitForFunction(
      () => document.querySelector('.mem-pane')?.innerText.includes('physical marks in stone'),
      undefined,
      { timeout: 4000 }
    );

    // Switch to Codex by click
    await page.locator('.agent-switch a', { hasText: 'Codex' }).click();
    await page.waitForFunction(
      () => location.hash.includes('#agent-memory/codex') && document.querySelector('.am-index')?.innerText.includes('Admiralty benchmark'),
      undefined,
      { timeout: 6000 }
    );
    await page.locator('.am-index a', { hasText: 'Admiralty benchmark' }).click();
    await page.waitForFunction(
      () => document.querySelector('.mem-pane')?.innerText.includes('broad arrows above mean high water'),
      undefined,
      { timeout: 4000 }
    );

    // Switch agents with ] and [
    await pressShortcut(page, ']', { waitGuard: true });
    await page.waitForFunction(() => location.hash.includes('#agent-memory/antigravity'), undefined, { timeout: 4000 });
    await pressShortcut(page, '[', { waitGuard: true });
    await page.waitForFunction(() => location.hash.includes('#agent-memory/codex'), undefined, { timeout: 4000 });
    await pressShortcut(page, '[', { waitGuard: true });
    await page.waitForFunction(() => location.hash.includes('#agent-memory/claude'), undefined, { timeout: 4000 });
  });

  await runner.check('Memory & Discoveries: zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}

process.exit(runner.finish() ? 1 : 0);
