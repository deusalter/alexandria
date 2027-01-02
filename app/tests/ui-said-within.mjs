#!/usr/bin/env node
// What opens inside a place, by keyboard and by ear: a note takes the keyboard past the list beside it and is said by its
// name, a task by its words, a picture by its file, and a card of a canvas with what it is tied to.
import fs from 'node:fs';
import path from 'node:path';
import { EAR, listen, stillReading, twice } from './ear.mjs';
import { ownTime } from './helpers/time.mjs';
import { MOCK_AGENTS, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, equal = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
const srv = await startRealServer(), notes = path.join(srv.archiveDir, 'memory', 'notes'), errors = [];
const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick' }), 'soundings.epub');
const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(notes, name)), { recursive: true }); fs.writeFileSync(path.join(notes, name), text); };
write('Low water.md', 'See [[Slack]] #tides.\n\n- [ ] measure **twice**\n- [x] mark the rock\n- [/] draw the chart\n- [ ] \n');
for (const name of ['Slack', 'Anchor', 'Bell', 'Current']) write(name + '.md', 'One hour.\n');
write('Harbours/Whitby.md', 'A pier.\n');
write('lamp.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
write('Board.canvas', JSON.stringify({ nodes: [{ id: 'a1', type: 'text', text: '**First** thought', x: 0, y: 0, width: 220, height: 100 }, { id: 'b2', type: 'file', file: 'Harbours/Whitby.md', x: 320, y: 0, width: 220, height: 160 }, { id: 'c3', type: 'text', text: 'Alone', x: 0, y: 260, width: 220, height: 100 }], edges: [{ id: 'e', fromNode: 'a1', toNode: 'b2', label: 'begins at' }] }));

const made = await fetch(srv.baseUrl + '/api/memory', { method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify({ date: '2025-03-04', title: 'Tide', body: '- [ ] morning tide\n' }) }); ok(made.ok, 'the entry of the Daybook: ' + made.status);

const browser = await launchBrowser({ args: EAR });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await ownTime(ctx);
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page, { held: true });
  page.setDefaultTimeout(process.env.CI ? 30000 : 8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: MOCK_AGENTS }));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library');
  const heard = async (more) => (await ear.said(more)).filter((l) => !stillReading(l));
  const go = async (hash, sel) => { await ear.said({ quiet: 40 }); await page.evaluate((h) => window.AX.go(h), hash); await page.waitForSelector(sel); return heard(); };

  await runner.check('A note that opens has the keyboard, past the list beside it, and is said once by its name', async () => {
    await go('#human-memory', '.nc-note');
    await page.locator('.nc-note', { hasText: 'Low water' }).focus(); await ear.said();
    await page.keyboard.press('Enter'); await page.waitForSelector('textarea.ns-title');
    equal(await heard(), [await nav.isRailOpen(page) ? 'main › Notes · Low water, article' : 'Notes · Low water, article'], 'opened'); ok((await page.title()).startsWith('Notes · Low water'), await page.title());
    ok(/Name of the note, textbox, Low water/.test((await ear.press('Tab')).join()), 'the next Tab is in the note');
    await go('#human-memory/n/Harbours/Whitby.md', 'textarea.ns-title'); equal(await page.evaluate(() => document.activeElement.ariaLabel), 'Notes · Whitby', 'another');
  });

  await runner.check('Every other page of Notes, a part of Settings and the details of a book are said by their names', async () => {
    for (const [hash, sel, name] of [['#human-memory/daybook', '.db', 'Notes · Daybook'], ['#human-memory/f/Harbours', '.fp-row', 'Notes · Harbours'], ['#human-memory/templates', '.nt-leaf > *:visible, .nothing h1', 'Notes · Templates'], ['#human-memory/trash', '.nt-leaf > *:visible, .nothing h1', 'Notes · Trash'], ['#settings', '.set-look, .look', 'Settings'], ['#settings/archive', '.page.settings', 'Settings · Archive'], [`#library/${work.id}/details`, '.page.book-sheet .bs-title', 'Library · The Northern Soundings']]) {
      const lines = await go(hash, sel); ok(lines.includes('¶ ' + name) && !twice(lines).length, `${hash} says ${JSON.stringify(lines)}`);
    }
  });

  await runner.check('A task is said by its words, and whether it is done by its box', async () => {
    await go('#human-memory/n/Low%20water.md', '.md-box');
    equal(await page.$$eval('.md-box', (all) => all.map((e) => [e.computedName, e.ariaChecked])), [['measure twice', 'false'], ['mark the rock', 'true'], ['draw the chart, In progress', 'false'], ['Not done', 'false']], 'the boxes');
  });

  await runner.check('What you look for in your notes, and a tag you press, say how much there is', async () => {
    await go('#human-memory', '.nc-note'); await page.focus('.nc-find'); await ear.said(); await page.keyboard.type('hour');
    equal(await heard({ quiet: 700, some: true }), ['¶ 4 found'], 'hour'); await page.keyboard.type('zz'); equal(await heard({ quiet: 700, some: true }), ['¶ Nothing found'], 'nothing');
    await go('#human-memory/n/Low%20water.md', '.md-tag'); await page.focus('.md-tag'); await ear.said(); await page.keyboard.press('Enter'); equal(await heard({ quiet: 700, some: true }), ['¶ 1 found'], 'a tag');
    // It is said again when you ask again, and not beside the note you open from what was found.
    await page.focus('.md-tag'); await page.keyboard.press('Enter'); equal(await heard({ quiet: 700, some: true }), ['¶ 1 found'], 'the tag again');
    await page.focus('.nc-hit, .nc-list a'); await ear.said(); await page.keyboard.press('Enter'); await page.waitForTimeout(600); ok(!(await heard({ quiet: 700 })).some((l) => / found$/.test(l)), 'said again beside the note');
    await page.focus('.nc-find'); await page.keyboard.press('Escape'); await ear.said(); await page.keyboard.type('hour'); await page.waitForSelector('.nc-hit'); await page.keyboard.press('Escape'); equal((await heard({ quiet: 800 })).filter((l) => / found$/.test(l)), [], 'taken back');
    await page.keyboard.type('hour'); equal((await heard({ quiet: 800, some: true })).filter((l) => / found$/.test(l)), ['¶ 4 found'], 'the same words again'); await page.keyboard.press('Escape');
  });

  await runner.check('Ticking a task leaves you on its box, and a note with another name is said by that', async () => {
    await go('#human-memory/n/Low%20water.md', '.md-box'); await page.focus('.md-box'); await ear.said(); await page.keyboard.press('Space'); equal((await heard({ quiet: 500, some: true })).filter((l) => l.startsWith('measure')).at(-1), 'measure twice, checkbox, chosen', 'ticked');
    await page.keyboard.press('Space'); await page.waitForFunction(() => document.activeElement.matches('.md-box[aria-checked=false]'));
    await page.fill('.ns-title', 'Ebb'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('.nt-leaf').ariaLabel === 'Notes · Ebb');
  });

  await runner.check('A task in the Daybook leaves you on its box the first time too, and Back puts you in the note', async () => {
    await go('#human-memory/daybook', '.db .md-box'); await page.focus('.db .md-box'); await page.keyboard.press('Space'); await page.waitForFunction(() => document.activeElement.matches('.md-box[aria-checked=true]'));
    await go('#human-memory/n/Slack.md', 'textarea.ns-title'); await page.waitForTimeout(750); /* two keys nearer than that are typing */ await page.keyboard.press('1'); await page.waitForSelector('.page.library'); await page.keyboard.press('Alt+ArrowLeft'); await page.waitForFunction(() => document.activeElement.matches('.nt-leaf'));
  });

  await runner.check('A picture has its name, and a card says what it is and what it is tied to', async () => {
    await go('#human-memory/n/lamp.png', '.ns-file img'); equal(await page.$$eval('h1', (all) => all.map((e) => e.textContent)), ['lamp.png'], 'heading');
    await go('#human-memory/n/Board.canvas', '.cv-node'); equal(await page.$$eval('.cv-node', (all) => all.map((e) => [e.ariaLabel, e.ariaDescription])), [['Card First thought', 'Leads to File Whitby, “begins at”.'], ['File Whitby', 'Comes from Card First thought, “begins at”.'], ['Card Alone', null]], 'cards');
  });

  await runner.check('No errors in the page', () => ok(!errors.length, errors.join('; ')));
} finally {
  await browser.close();
  await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
