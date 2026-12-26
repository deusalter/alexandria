#!/usr/bin/env node
// UI test: you go to your days and write. By key and by link the caret is at the end of today, a second number goes on from
// there, an earlier day and Back leave it alone, and what comes from elsewhere meanwhile is still shown.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [], must = (ok, what) => { if (!ok) throw new Error(what); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-ready-')), yours = path.join(dir, 'memory', 'yours');
fs.mkdirSync(yours, { recursive: true });
fs.writeFileSync(path.join(yours, '2025-03-04.md'), '---\nid: h-2025-03-04\ndate: 2025-03-04\ntitle: 4 March 2025\n---\n\nFog on the estuary.\n');
const files = () => fs.readdirSync(yours).filter((f) => f.endsWith('.md') && !f.startsWith('2025')), today = () => files().map((f) => fs.readFileSync(path.join(yours, f), 'utf8').split('---').pop().trim()).join('|');

let srv, browser;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', (e) => errors.push(e.message));
  const open = (hash) => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${hash}`).then(() => page.reload()), surface = (name) => page.waitForFunction((n) => document.documentElement.dataset.surface === n, name);
  const caret = () => page.waitForSelector('.today textarea:focus'), none = () => page.evaluate(() => !document.activeElement.matches('textarea, input'));
  const post = (body) => fetch(srv.baseUrl + '/api/memory', { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

  await runner.check('by its key: another number goes on from there, and what you type is on today’s page', async () => {
    await open('#library');
    await surface('library');
    await page.keyboard.press('4');
    await caret();
    await page.keyboard.press('1');
    await surface('library');
    await page.waitForTimeout(750); // three keys at once are typing (keys.js)
    await page.keyboard.press('4');
    await caret();
    await page.keyboard.type('The lamps are lit.');
    await waitForCondition(async () => today() === 'The lamps are lit.', 'it is not in its file');
  });
  await runner.check('by a link, on a page with words: after the last of them, which stay as they are', async () => {
    await page.keyboard.press('Escape');
    await page.locator('#places a').first().click();
    await surface('library');
    await page.locator('#places a', { hasText: 'Notes' }).click();
    await caret();
    await page.keyboard.type('And counted.');
    await waitForCondition(async () => today() === 'The lamps are lit.\n\nAnd counted.', 'not at its end: ' + today());
  });
  await runner.check('the app opened there is ready too, and going there and away writes nothing', async () => {
    const was = today();
    await open('#human-memory');
    await caret();
    await page.keyboard.press('1');
    await surface('library');
    must(today() === was, 'something was written: ' + today());
  });
  await runner.check('an earlier day, and Back, leave the caret alone', async () => {
    await open('#human-memory/h-2025-03-04');
    await page.locator('.db-day.found').waitFor();
    await page.waitForTimeout(300);
    must(await none(), 'the caret is not wanted on an earlier day');
    await page.evaluate(() => (location.hash = '#human-memory'));
    await caret();
    await page.keyboard.press('Escape');
    await page.evaluate(() => (location.hash = '#library'));
    await surface('library');
    await page.goBack();
    await surface('human-memory');
    await page.waitForTimeout(300);
    must(await none(), 'Back is to where you were');
  });
  await runner.check('what comes from elsewhere is shown while the caret only stands there, and not while you write', async () => {
    await open('#human-memory');
    await caret();
    await post({ date: '2025-05-06', title: 'From the slip', body: 'Bring rope.' });
    await page.locator('.db-day', { hasText: 'Bring rope.' }).waitFor();
    await caret();
    await page.keyboard.type('I write');
    await post({ date: '2025-05-07', title: 'Another', body: 'Bring oil.' });
    await page.waitForTimeout(600);
    must(await page.evaluate(() => document.activeElement.matches('.today textarea') && document.activeElement.value.endsWith('I write')), 'taken out from under your hands');
    await page.keyboard.type(' on.');
    await waitForCondition(async () => today().endsWith('I write on.'), 'not all of it: ' + today());
  });
  await runner.check('today changed by another program is as it is there, and you write on after that', async () => {
    await open('#human-memory');
    await caret();
    const file = path.join(yours, files()[0]);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').trimEnd() + '\n\nFrom my telephone.\n');
    await page.locator('.today', { hasText: 'From my telephone.' }).waitFor();
    await caret();
    await page.keyboard.type('Home again.');
    await waitForCondition(async () => today().endsWith('From my telephone.\n\nHome again.') && files().length === 1, 'not after it: ' + today());
  });
  await runner.check('a question you ask there keeps the keyboard when the page is drawn again', async () => {
    await page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true, version: '2.1.4' }] }));
    await open('#human-memory');
    await caret();
    const was = today();
    await page.click('#ask');
    await page.waitForFunction(() => document.activeElement.matches('.dlg textarea'));
    for (const theme of ['fairsheet', 'mordant']) {
      await page.evaluate((t) => ((document.querySelector('#main .page').old = true), window.alexandria.direct([{ agent: 'claude', verb: 'theme.switch', params: { theme: t }, reason: 'You asked for it.' }])), theme);
      await page.waitForFunction(() => !document.querySelector('#main .page').old);
      await page.waitForTimeout(250);
      await page.keyboard.type('ask ');
    }
    must(await page.evaluate(() => document.activeElement.matches('.dlg textarea') && document.activeElement.value === 'ask ask '), 'the question lost the keyboard');
    must(today() === was, 'it went into today: ' + today());
    await page.keyboard.press('Escape');
  });
  await runner.check('an agent shows your notes instead of your days while the caret stands there', async () => {
    await open('#human-memory');
    await caret();
    const status = await page.evaluate(() => window.alexandria.direct([{ agent: 'claude', verb: 'list.arrange', target: { surface: 'human-memory' }, params: { list: 'notes' }, reason: 'You asked for it.' }])[0].status);
    must((await status) === 'applied', 'not arranged: ' + status);
    await page.waitForFunction(() => document.querySelector('.days') && !document.querySelector('.db-day.today'));
    must(!(await page.locator('#main', { hasText: 'failed to draw' }).count()), 'the page failed');
  });
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
