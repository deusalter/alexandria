// UI test: Ticking a checkbox saves immediately (without waiting for the typing debounce),
// and moving ten notes sends one batch request and undoes all ten in one Step back request.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
await fs.mkdir(path.join(notesDir, 'Tasks'), { recursive: true });
await fs.mkdir(path.join(notesDir, 'Inbox'), { recursive: true });
await fs.mkdir(path.join(notesDir, 'Archive'), { recursive: true });

await fs.writeFile(
  path.join(notesDir, 'Tasks', 'Checklist.md'),
  '# Checklist\n\n- [ ] Sound the north buoy\n- [ ] Refill the lamp oil\n- [x] Log the morning tide\n',
  'utf8',
);

for (let i = 1; i <= 10; i++) {
  const num = String(i).padStart(2, '0');
  await fs.writeFile(
    path.join(notesDir, 'Inbox', `Entry ${num}.md`),
    `# Entry ${num}\n\nNotes from watch ${num}.\n`,
    'utf8',
  );
}
await fs.writeFile(
  path.join(notesDir, 'Index.md'),
  '# Index\n\nLinks: [[Entry 01]] and [[Entry 10]].\n',
  'utf8',
);
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const browser = await launchBrowser();

try {
  await runner.check('ticking a checkbox saves immediately without waiting for the typing pause', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/n/Tasks/Checklist.md`, { waitUntil: 'domcontentloaded' });
    const firstBox = page.locator('.sheet .md-box').first();
    await firstBox.waitFor({ state: 'visible', timeout: 10000 });

    const putTimes = [];
    page.on('request', req => {
      if (req.method() === 'PUT' && req.url().includes('/api/notes/file')) {
        putTimes.push(Date.now());
      }
    });

    const clickedAt = Date.now();
    await firstBox.click();

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Tasks', 'Checklist.md'), 'utf8');
      return text.includes('- [x] Sound the north buoy');
    }, 1500);

    assert.ok(putTimes.length >= 1, 'expected immediate PUT /api/notes/file after ticking checkbox');
    const delayMs = putTimes[0] - clickedAt;
    // Typing pause (patience) is >= 900ms; immediate checkbox save fires well under 500ms.
    assert.ok(delayMs < 500, `expected immediate save (<500ms), got ${delayMs}ms`);

    // Rapid second tick also saves immediately without losing the first tick.
    const secondBox = page.locator('.sheet .md-box').nth(1);
    const clickedSecondAt = Date.now();
    await secondBox.click();
    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Tasks', 'Checklist.md'), 'utf8');
      return text.includes('- [x] Sound the north buoy') && text.includes('- [x] Refill the lamp oil');
    }, 1500);
    assert.ok(Date.now() - clickedSecondAt < 700, 'second tick should also save quickly');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('moving ten notes sends one batch request and one Step back restores all ten in one request', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    const singleMoveReqs = [];
    const batchMoveReqs = [];
    page.on('request', req => {
      if (req.method() !== 'POST') return;
      const u = new URL(req.url());
      if (u.pathname === '/api/notes/move') singleMoveReqs.push(req.postDataJSON());
      else if (u.pathname === '/api/notes/move-batch') batchMoveReqs.push(req.postDataJSON());
    });

    await page.goto(`${srv.baseUrl}/#human-memory/f/Inbox`, { waitUntil: 'domcontentloaded' });
    const entryRows = page.locator('.fp-row', { hasText: /Entry \d\d/ });
    await page.waitForFunction(() => [...document.querySelectorAll('.fp-row')].filter(el => /Entry \d\d/.test(el.textContent || '')).length === 10, null, { timeout: 10000 });

    // Select all 10 Entry rows from first to last with Ctrl+click then Shift+click.
    await entryRows.first().click({ modifiers: ['Control'] });
    await entryRows.last().click({ modifiers: ['Shift'] });
    await page.locator('.nc-picked:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
    const pickedLabel = await page.locator('.nc-picked-n').textContent();
    assert.ok(/10/.test(pickedLabel || ''), `expected 10 selected, got: ${pickedLabel}`);

    // Click Move in the selection bar, pick Archive, and move all 10 at once.
    await page.locator('.nc-picked button', { hasText: 'Move' }).click();
    const destInput = page.locator('.nc-dest');
    await destInput.waitFor({ state: 'visible', timeout: 5000 });
    await destInput.fill('Archive');
    await page.locator('.nc-dest-hit', { hasText: 'Archive' }).first().click();

    await waitForCondition(async () => {
      const files = await fs.readdir(path.join(notesDir, 'Archive'));
      return files.filter(f => /^Entry \d\d\.md$/.test(f)).length === 10;
    }, 10000);

    assert.equal(singleMoveReqs.length, 0, `expected 0 single /api/notes/move requests, got ${singleMoveReqs.length}`);
    assert.equal(batchMoveReqs.length, 1, `expected exactly 1 /api/notes/move-batch request, got ${batchMoveReqs.length}`);
    assert.equal(batchMoveReqs[0].items.length, 10, `expected 10 items in batch, got ${batchMoveReqs[0].items.length}`);

    // Verify all 10 left Inbox.
    const inboxAfter = await fs.readdir(path.join(notesDir, 'Inbox'));
    assert.equal(inboxAfter.filter(f => /^Entry \d\d\.md$/.test(f)).length, 0, 'all 10 notes should have left Inbox');

    // One Step back restores all 10 notes in ONE batch request!
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await waitForCondition(async () => {
      const files = await fs.readdir(path.join(notesDir, 'Inbox'));
      return files.filter(f => /^Entry \d\d\.md$/.test(f)).length === 10;
    }, 10000);

    const archiveAfterUndo = await fs.readdir(path.join(notesDir, 'Archive'));
    assert.equal(archiveAfterUndo.filter(f => /^Entry \d\d\.md$/.test(f)).length, 0, 'all 10 notes should be back out of Archive');
    assert.equal(singleMoveReqs.length, 0, `Step back should not send single move requests, got ${singleMoveReqs.length}`);
    assert.equal(batchMoveReqs.length, 2, `expected exactly 2 batch requests total (move + Step back), got ${batchMoveReqs.length}`);
    assert.equal(batchMoveReqs[1].items.length, 10, 'Step back batch should restore all 10 notes');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('first Ctrl+press on a note shows the selection bar without moving any row in the list', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/f/Inbox`, { waitUntil: 'domcontentloaded' });
    const treeRows = page.locator('#rail-here .nc-tree a.nc-note');
    await treeRows.first().waitFor({ state: 'visible', timeout: 10000 });

    const measureTops = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].slice(0, 5).map(el => Math.round(el.getBoundingClientRect().top)), sel);
    const beforeDocked = await measureTops('#rail-here .nc-tree a.nc-note');
    await treeRows.first().click({ modifiers: ['Control'] });
    await page.locator('#rail-here .nc-picked:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
    const afterDocked = await measureTops('#rail-here .nc-tree a.nc-note');
    assert.deepEqual(afterDocked, beforeDocked, `rows in left bar moved on first Ctrl+click: before=${JSON.stringify(beforeDocked)} after=${JSON.stringify(afterDocked)}`);

    // Clear returns the top row cleanly without moving any list row or dropping focus to body
    await page.locator('#rail-here .nc-picked button', { hasText: 'Clear' }).click();
    await page.locator('#rail-here .nc-picked').waitFor({ state: 'hidden', timeout: 5000 });
    const afterClear = await measureTops('#rail-here .nc-tree a.nc-note');
    assert.deepEqual(afterClear, beforeDocked, `rows moved after Clear: before=${JSON.stringify(beforeDocked)} after=${JSON.stringify(afterClear)}`);
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', 'Clear must not drop focus to BODY');

    // Folded bar (notes list on the page): Ctrl+click also keeps every row still (0 px shift)
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
    await page.locator('#main .nt-col .nc-tree a.nc-note').first().waitFor({ state: 'visible', timeout: 5000 });
    const beforeFolded = await measureTops('#main .nt-col .nc-tree a.nc-note');
    await page.locator('#main .nt-col .nc-tree a.nc-note').first().click({ modifiers: ['Control'] });
    await page.locator('#main .nt-col .nc-picked:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
    const afterFolded = await measureTops('#main .nt-col .nc-tree a.nc-note');
    assert.deepEqual(afterFolded, beforeFolded, `rows in folded notes column moved on Ctrl+click: before=${JSON.stringify(beforeFolded)} after=${JSON.stringify(afterFolded)}`);

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);
