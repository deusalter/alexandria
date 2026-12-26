#!/usr/bin/env node
// Behaviour walk: Your memory and Discoveries through the screen only, and what agents keep for themselves on no screen at all.
import fs from 'node:fs';
import path from 'node:path';
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  UI_SELECTORS,
  importEpubApi,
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

  // 0. Discoveries, with one book and before you wrote a day
  await runner.check('Discoveries: the empty state renders cleanly', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#discovery`, { waitUntil: 'load' });
    await page.waitForSelector(UI_SELECTORS.emptyState, { timeout: 6000 });
    const discText = await page.locator('#main').innerText();
    if (!/No discoveries yet|Add (a|another) book|Add two books/i.test(discText)) {
      throw new Error('Expected empty Discoveries state, got: ' + discText.slice(0, 120));
    }
  });

  // 1. Your memory: today is open from the start; what is written is kept without being saved by hand
  await runner.check('Your memory: write today, find it on disk and after a reload, go on writing, and open an older day', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory`, { waitUntil: 'load' });
    const today = page.getByRole('textbox', { name: 'Today' });
    await today.click();
    const words = 'Low cloud over the harbour wall and calm water inside — verbatim check 1894.';
    await today.fill(words);
    const dir = path.join(srv.archiveDir, 'memory', 'yours');
    const files = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.md')) : []);
    const onDisk = text => files().some(n => fs.readFileSync(path.join(dir, n), 'utf8').includes(text));
    await waitForCondition(() => onDisk(words), 'What was written today is not on disk');

    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(w => document.querySelector('.db-day.today')?.innerText.includes(w), words, { timeout: 6000 });
    // The caret is at the end of today. Left with Escape, Tab and Enter lead back to it. (N on the Daybook makes a note.)
    await page.waitForSelector('.db-day.today textarea:focus', { timeout: 6000 });
    await page.keyboard.press('Escape');
    const onToday = () => page.evaluate(() => document.activeElement.matches('.db-day.today .sheet[tabindex="0"]'));
    for (let i = 0; i < 80 && !(await onToday()); i++) await page.keyboard.press('Tab');
    if (!(await onToday())) throw new Error('Tab does not reach today’s words');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.db-day.today textarea:focus', { timeout: 4000 });
    await page.keyboard.type('Measured twelve fathoms off the outer point.');
    await waitForCondition(() => onDisk(words) && onDisk('Measured twelve fathoms'), 'The second paragraph is not on disk');
    if (files().length !== 1) throw new Error('Today has more than one file: ' + files());
    await page.keyboard.press('Escape');

    const older = await fetch(`${srv.baseUrl}/api/memory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...srv.headers },
      body: JSON.stringify({ title: 'Morning at the Breakwater', date: '2024-05-06', body: 'The bell buoy was silent.' }),
    });
    if (!older.ok) throw new Error('Could not write an older entry: ' + older.status);
    await page.reload({ waitUntil: 'load' });
    const day = page.locator('.db-day[data-date="2024-05-06"]');
    await day.locator('h3', { hasText: 'Morning at the Breakwater' }).waitFor({ timeout: 6000 });
    await day.locator('.sheet').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.db-day[data-date="2024-05-06"] textarea:focus', { timeout: 4000 });
  });

  // 2. Your memory: notes in books list, edit, delete, open book at passage
  await runner.check('Your memory: notes in books list, edit, delete, and open passage in Reader', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/notes`, { waitUntil: 'load' });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.db-note', { timeout: 6000 });

    const rowsBefore = await page.locator('.db-note').count();
    if (rowsBefore !== 2) throw new Error(`Expected 2 notes in books, got ${rowsBefore}`);

    // Edit first note and verify on disk and after reload
    const notesFile = path.join(srv.archiveDir, 'notes', `${workId}.jsonl`);
    const firstRow = page.locator('.db-note', { hasText: 'Stone benchmark' }).first();
    await firstRow.getByRole('button', { name: /^Edit$/i }).click();
    const editTa = firstRow.locator('textarea');
    await editTa.fill('Edited benchmark note from memory.');
    await firstRow.getByRole('button', { name: /^Save$/i }).click();
    await page.waitForFunction(
      () => document.querySelector('.db')?.innerText.includes('Edited benchmark note from memory.'),
      undefined,
      { timeout: 6000 }
    );
    await waitForCondition(
      () => fs.existsSync(notesFile) && fs.readFileSync(notesFile, 'utf8').includes('Edited benchmark note from memory.'),
      'Edited note not persisted to notes/<workId>.jsonl'
    );

    // Delete second note and verify removal on disk and after reload
    const secondRow = page.locator('.db-note', { hasText: 'Temporary note to delete' }).first();
    await secondRow.getByRole('button', { name: /^Delete$/i }).click();
    await page.waitForFunction(
      () => document.querySelectorAll('.db-note').length === 1,
      undefined,
      { timeout: 6000 }
    );
    await waitForCondition(
      () => fs.existsSync(notesFile) && !fs.readFileSync(notesFile, 'utf8').includes('Temporary note to delete'),
      'Deleted note still present in notes/<workId>.jsonl'
    );

    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.db-note', { timeout: 6000 });
    const rowsAfterReload = await page.locator('.db-note').count();
    if (rowsAfterReload !== 1) throw new Error(`Expected 1 note after reload, got ${rowsAfterReload}`);
    const paneAfterReload = await page.locator('.db').evaluate((e) => e.textContent); // a day that is not painted yet has no innerText
    if (!paneAfterReload.includes('Edited benchmark note from memory.')) {
      throw new Error('Edited note missing after reload');
    }
    if (paneAfterReload.includes('Temporary note to delete')) {
      throw new Error('Deleted note returned after reload');
    }

    // Open the book at the passage
    await page.locator('.db-note a.db-quote').first().click();
    await page.waitForFunction(
      (id) => location.hash.startsWith('#reader/') && location.hash.includes(`?at=${id}`),
      ann1.id,
      { timeout: 6000 }
    );
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
  });

  // 3. Discoveries, with one book and your days
  await runner.check('Discoveries: one book and what you wrote in your days are enough, and it offers both', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#discovery`, { waitUntil: 'load' });
    const leaf = name => page.locator('.join.choosing').getByLabel(name);
    await leaf('On the left').filter({ hasText: 'Your days' }).waitFor({ timeout: 6000 });
    await leaf('On the right').filter({ hasText: 'The Northern Soundings' }).waitFor({ timeout: 6000 });
    await page.getByRole('button', { name: 'Look between them' }).waitFor({ timeout: 6000 });
  });

  // 4. What agents remember has no page
  await runner.check('What agents remember is kept and is on no screen: its old addresses open the Library, and Search, the graph and its days do not know it', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'agents', 'claude'), get = async (p) => (await fetch(srv.baseUrl + p, { headers: srv.headers })).text();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'understanding.jsonl'), JSON.stringify({ id: 'cl-u-01', kind: 'understanding', title: 'Attention to tidal datums', text: 'Compares marks in stone with charts.', updated: '2026-12-20' }) + '\n');
    fs.writeFileSync(path.join(dir, 'hypotheses.jsonl'), JSON.stringify({ id: 'cl-h-01', kind: 'hypothesis', claim: 'Every datum is a tidal datum', confidence: 0.7, created: '2026-12-20', status: 'active', evidence: [{ ref: `${ch1Id}:1`, note: 'cut into stone' }] }) + '\n');
    fs.writeFileSync(path.join(dir, 'interpretations.jsonl'), JSON.stringify({ id: 'cl-i-01', kind: 'interpretation', title: 'A tidal datum in stone', target: `${ch1Id}:1`, text: 'The mark is a tidal datum.', date: '2026-12-20', confidence: 0.7 }) + '\n');
    const has = async (p, want) => { const said = await get(p), at = /cl-[uhi]-01/.test(said); if (at !== want) throw new Error(p + (at ? ' tells of it' : ' does not have it')); };
    await waitForCondition(async () => /cl-u-01[\s\S]*cl-i-01|cl-i-01[\s\S]*cl-u-01/.test(await get('/api/agent-memory')), 'the agent has lost what it kept');
    for (const p of ['/api/corpus.json', '/api/graph', '/api/graph/timeline']) await has(p, false);

    const first = `${srv.baseUrl}/ui/index.html?theme=mordant&nohint`, at = () => page.evaluate(() => [location.hash, document.title, document.querySelectorAll('#main .err').length].join());
    for (const old of ['#agent-memory', '#agent-memory/claude', '#agent-memory/claude/cl-u-01']) {
      await page.goto('about:blank'); await page.goto(first + old, { waitUntil: 'load' }); await page.waitForSelector('.page.library');
      if (await at() !== '#library,Library — Alexandria,0') throw new Error(old + ' opens ' + await at());
    }
    // a link in the page, from somewhere else, and Back from there
    await page.evaluate(() => { location.hash = '#settings'; }); await page.waitForSelector('.page.settings');
    await page.evaluate(() => { location.hash = '#agent-memory/claude/cl-u-01'; }); await page.waitForSelector('.page.library'); if (await at() !== '#library,Library — Alexandria,0') throw new Error('a link opens ' + await at());
    await page.keyboard.press('Alt+ArrowLeft'); await page.waitForSelector('.page.settings');
    // the place you were at when you last left the app
    await page.evaluate(async () => { const { store } = await import('/ui/js/store.js'); store.set('lastPlace', '#agent-memory/claude/cl-u-01'); }); await page.waitForTimeout(300);
    await page.goto('about:blank'); await page.goto(first, { waitUntil: 'load' }); await page.waitForSelector('#main .page'); if (/agent-memory/.test(await at()) || /,[1-9]$/.test(await at())) throw new Error('it begins at ' + await at());

    await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library'); await page.keyboard.press('/'); await page.waitForFunction(() => document.activeElement?.matches('input')); await page.keyboard.type('stone'); await page.waitForFunction(() => /mark cut into stone/.test(document.body.innerText));
    const seen = await page.evaluate(() => document.body.innerText); if (/datum/i.test(seen)) throw new Error('Search shows it');
    const said = await page.evaluate(() => JSON.stringify(window.alexandria.direct([{ agent: 'claude', verb: 'list.arrange', target: { surface: 'agent-memory' }, params: { order: 'confidence' }, reason: 'You asked.' }]))); if (!/refused/.test(said)) throw new Error('it can still be arranged: ' + said);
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
