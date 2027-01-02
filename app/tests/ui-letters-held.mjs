#!/usr/bin/env node
// A letter typed while a menu, sheet, dialog or Move lies over the page never opens Search or takes you elsewhere
// (ui/js/keys.js), and after Move what you type goes into "Find folder".
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const is = (got, want, what) => { if (got !== want) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); };
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const notes = path.join(srv.archiveDir, 'memory', 'notes');
  for (const [rel, text] of [['Inbox/Gamma.md', '# Gamma\n\nThird draft.\n'], ['Glass/Keep.md', '# Keep\n\nKept.\n']]) {
    fs.mkdirSync(path.dirname(path.join(notes, rel)), { recursive: true });
    fs.writeFileSync(path.join(notes, rel), text);
  }
  const ms = path.join(srv.archiveDir, 'manuscripts', 'ms-long-tide');
  fs.mkdirSync(ms, { recursive: true });
  fs.writeFileSync(path.join(ms, 'manuscript.json'), JSON.stringify({ id: 'ms-long-tide', title: 'Long Tide', kind: 'novel', parts: [], chapters: [{ id: 'ms-long-tide/01', n: 1, title: 'Ebb', file: '01.md' }] }));
  fs.writeFileSync(path.join(ms, '01.md'), 'The water went out.\n');
  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');
  await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));
  const open = async hash => { await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day${hash}`); };
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent?.trim() || '');
  const look = () => page.evaluate(() => [location.hash, document.documentElement.dataset.theme, document.documentElement.dataset.light, document.getElementById('finder').hidden].join(' '));
  // G and / are Search, ? is the keys, T and D are the look: none of them may happen. The slow ones wait 380 ms.
  const held = async what => {
    const was = await look();
    for (const k of ['g', '/', '?', 't', 'd']) { await page.keyboard.press(k); await page.waitForTimeout(750); is(await look(), was, `${what}, after ${k}`); }
  };
  const chevron = () => page.getByRole('button', { name: 'This note' });

  await runner.check('after Move the focus is in Find folder, and what you type stays there', async () => {
    await open('#human-memory/n/Inbox/Gamma.md');
    await chevron().click();
    await page.getByRole('menuitem', { name: 'Move', exact: true }).click();
    await waitForCondition(async () => (await focused()) === 'Find folder to move to', 'focus did not go to Find folder');
    const was = await look();
    await page.keyboard.type('Glass');
    is(await page.inputValue('.nc-dest'), 'Glass', 'the box');
    is(await look(), was, 'the page');
    await page.keyboard.press('Escape'); // empties the box
    await waitForCondition(async () => (await page.inputValue('.nc-dest')) === '' && (await focused()) === 'Find folder to move to', 'emptied, the focus left the box');
    await page.keyboard.press('ArrowDown');
    must((await focused()) !== 'Find folder to move to', 'the arrow down does not leave the box');
  });

  await runner.check('in Move, with the focus on Put it here, a letter does nothing', async () => {
    await page.locator('.nc-move-acts button', { hasText: 'Put it here' }).focus();
    await held('Move');
    await page.locator('.nc-move-acts button', { hasText: 'Cancel' }).click();
  });

  await runner.check('in a menu opened from its arrow, a letter does nothing', async () => {
    await chevron().click();
    await page.waitForSelector('[role=menu]');
    await held('the menu of a note');
    is(await page.locator('[role=menu]').count(), 1, 'menus open');
    await page.keyboard.press('Escape');
  });

  await runner.check('in the Contents of a book you read', async () => {
    await open('#library');
    await page.waitForSelector('.shelf [role=option]');
    await page.locator('.shelf [role=option]', { hasNotText: 'Long Tide' }).first().dblclick(); // the book to read, not the one you write
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    await page.waitForSelector('.column .blk');
    await page.keyboard.press('c');
    const panel = page.locator('.page-panel:visible').first();
    await panel.waitFor();
    await panel.locator('button:visible').first().focus();
    const was = await look();
    for (const k of ['/', '?', 't', 'd']) { await page.keyboard.press(k); await page.waitForTimeout(750); is(await look(), was, `Contents, after ${k}`); }
  });

  await runner.check('in the Contents of a book you write', async () => {
    await open('#studio/ms-long-tide/01');
    await page.waitForSelector('.cm-content');
    await page.keyboard.press('Alt+c');
    const panel = page.locator('.pp-toc:visible:not(.embedded)');
    await panel.waitFor();
    await panel.locator('[role=tab]').first().focus();
    await held('the Contents of the Studio');
  });

  const sheetHolds = async (hash, opening, sheet, what) => {
    await page.goto('about:blank'); // a change of hash alone would keep what the check before left open
    await open(hash);
    await opening();
    await page.locator(sheet).first().waitFor();
    await page.locator(`${sheet} button:visible, ${sheet} [tabindex="0"]:visible`).first().focus();
    await held(what);
  };
  const type = () => page.getByRole('button', { name: 'Type', exact: true }).first().click();

  await runner.check('in History of a book you write', () => sheetHolds('#studio/ms-long-tide/01', async () => {
    await page.waitForSelector('.cm-content');
    await page.keyboard.press('Alt+j');
  }, '.desk-days', 'History of the Studio'));

  await runner.check('in Type where you write', () => sheetHolds('#studio/ms-long-tide/01', async () => {
    await page.waitForSelector('.cm-content');
    await type();
  }, '.type-line', 'Type in the Studio'));

  await runner.check('in Type where you read', () => sheetHolds('#library', async () => {
    await page.waitForSelector('.shelf [role=option]');
    await page.locator('.shelf [role=option]', { hasNotText: 'Long Tide' }).first().dblclick();
    await page.waitForFunction(() => location.hash.startsWith('#reader/t-')); // the address has come to rest on a chapter
    await page.waitForSelector('.column .blk');
    await type();
  }, '.type-line', 'Type in the Reader'));

  await runner.check('in Choose a notes folder', () => sheetHolds('#studio/ms-long-tide/home', async () => {
    await page.waitForSelector('.tb-way-notes', { state: 'attached' }); // in the left bar it is the bar's word that you press
    await page.locator('#rail-here .rh-studio-notes:visible, .tb-way-notes:visible').first().click();
    await page.waitForSelector('.tb-notes-leaf-item');
  }, '.tb-notes-leaf', 'the folder chooser'));

  await runner.check('in the sheet of a book’s details', async () => {
    await open('#library');
    await page.waitForSelector('.shelf [role=option]');
    await page.locator('.shelf [role=option]', { hasNotText: 'Long Tide' }).first().click();
    await page.keyboard.press('e'); // the page of the book
    await page.getByRole('button', { name: 'Edit details' }).click();
    const sheet = page.locator('.det-sheet');
    await sheet.waitFor();
    await sheet.locator('button:visible').first().focus();
    await held('the details of a book');
  });

  await runner.check('in Agents’ changes, and H still puts them away', async () => {
    await open('#library');
    await page.waitForSelector('.shelf [role=option]');
    await page.keyboard.press('h');
    await page.waitForSelector('#hand:not([hidden])');
    await page.locator('#hand').focus();
    await held('Agents’ changes');
    await page.waitForTimeout(750);
    await page.evaluate(() => { const d = document.createElement('div'); d.id = 'over-hand'; d.setAttribute('role', 'dialog'); d.textContent = 'over'; document.body.append(d); });
    await page.keyboard.press('h');
    await page.waitForTimeout(750);
    is(await page.locator('#hand:visible').count(), 1, 'with something over them, H leaves Agents’ changes alone');
    await page.evaluate(() => document.getElementById('over-hand').remove());
    await page.keyboard.press('h');
    await page.waitForSelector('#hand', { state: 'hidden' });
  });

  await runner.check('with nothing over the page, G opens Search as before', async () => {
    await open('#library');
    await page.waitForSelector('.shelf [role=option]');
    await page.keyboard.press('g');
    await page.waitForSelector('#finder:not([hidden]) input');
  });

  await runner.check('no page errors', async () => { is(errors.join(' | '), '', 'errors'); });
} finally {
  await browser?.close();
  await srv?.stop();
}
process.exit(runner.finish() ? 1 : 0);
