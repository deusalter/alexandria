#!/usr/bin/env node
// Settings, Archive: what the archive check found, one thing to do about each, and nothing when nothing is wrong.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-check-list-'));
const DAY = new Date(Date.now() - 25 * 60 * 60 * 1000);
const put = async (rel, body) => { const file = path.join(dir, rel); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, body); await fs.utimes(file, DAY, DAY); return file; };
const lost = await put('memory/notes/.Harbour.md.99999999.deadbeef0001.tmp', 'Only this is left.');
for (let i = 1; i <= 5; i++) await put(`summons/s-${i}.json`, '{"half');
const back = path.join(dir, 'memory/notes/Harbour.md');
const there = (file) => fs.access(file).then(() => true, () => false);

const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser(), pageErrors = [];
const check = () => fetch(`${srv.baseUrl}/api/archive/check`, { method: 'POST', headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: '{}' });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
await authenticateContext(context, srv);
const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', (e) => pageErrors.push(e.message));
const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${hash}`); };
const rows = () => page.locator('.set-wrong .set-line').count();

try {
  await check();
  await runner.check('many of one kind stand as one line until you open it', async () => {
    await open('settings/archive'); await page.waitForSelector('.set-wrong .set-line');
    ok(await rows() === 2, 'one line for the lost page, one for the five');
    await page.getByRole('button', { name: 'Show' }).press('Enter');
    ok(await rows() === 7, 'opened');
    ok(await page.evaluate(() => document.activeElement?.textContent) === 'Fold away', 'the keyboard stays on it');
  });
  await runner.check('bring it back does it, and Undo takes it back', async () => {
    await page.getByRole('button', { name: 'Bring it back' }).click();
    await waitForCondition(() => there(back), 'not brought back');
    await page.waitForFunction(() => !document.querySelector('.set-wrong').textContent.includes('Harbour'));
    await page.getByRole('button', { name: 'Undo' }).click();
    await waitForCondition(() => there(lost), 'not taken back');
    await page.waitForFunction(() => document.querySelector('.set-wrong').textContent.includes('Harbour'));
    ok(!(await there(back)), 'left behind');
  });
  await runner.check('a finding is said once, and never twice', async () => {
    await page.evaluate(() => localStorage.removeItem('check.seen'));
    await open('library');
    await page.waitForSelector('#toast:not([hidden]) >> text=files need a look');
    await page.click('#toast button'); await page.waitForSelector('.set-wrong .set-line');
    await open('library'); await page.waitForTimeout(7500);
    ok(await page.locator('#toast:not([hidden]) >> text=need a look').count() === 0, 'said again');
  });
  await runner.check('when nothing is wrong there is nothing', async () => {
    await fs.rename(lost, back);
    for (let i = 1; i <= 5; i++) await fs.writeFile(path.join(dir, `summons/s-${i}.json`), '{}');
    await check();
    await open('settings/archive'); await page.waitForSelector('.set-part .set-path');
    await page.waitForResponse((r) => r.url().endsWith('/api/archive/check'), { timeout: 3000 }).catch(() => {});
    ok(await page.locator('.set-wrong').isHidden(), 'something is said');
  });
  await runner.check('the page raised no errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally {
  await browser.close(); await srv.stop(false); await fs.rm(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
