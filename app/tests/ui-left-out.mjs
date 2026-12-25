#!/usr/bin/env node
// A preface that an earlier version left out comes by itself after the app starts. The book's details say so, lead to it,
// and take it out again, and one Undo brings it back.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { hillAsBefore } from './helpers/hill-book.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-ui-left-')), { dir, id } = await hillAsBefore(archive);
const srv = await startRealServer({ archiveDir: archive }), browser = await launchBrowser(), pageErrors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
page.setDefaultTimeout(8000); page.on('pageerror', (e) => pageErrors.push(e.message));
const texts = async () => JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8')).textIds.length, files = async () => (await fs.readdir(path.join(dir, 'text'))).length;
const row = page.locator('.det-row').filter({ hasText: 'Added later' }), open = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${hash}`); };

try {
  await runner.check('it comes by itself, and the details name it', async () => {
    await waitForCondition(async () => await texts() === 4, 'it did not come', 20000);
    await open(`library/${id}/details`); await row.getByRole('link', { name: 'Preface' }).waitFor();
  });
  await runner.check('the name leads to its page, and the book is read in the order of its file', async () => {
    await row.getByRole('link', { name: 'Preface' }).click(); await page.getByText('nobody else would write it').first().waitFor();
    const { texts: all } = await (await fetch(`${srv.baseUrl}/api/works/${id}/texts`, { headers: srv.headers })).json(); ok(all.map((t) => t.title).join() === 'For the valley,Preface,On Stones,On Water', all.map((t) => t.title).join());
  });
  await runner.check('Take out takes it out by keyboard, the row goes, and what you had in hand is not lost', async () => {
    await open(`library/${id}/details`); await row.getByRole('button', { name: 'Take out' }).focus(); await page.keyboard.press('Enter');
    await row.waitFor({ state: 'hidden' }); ok(await texts() === 3 && await files() === 3, 'the book still has it');
    ok(await page.evaluate(() => document.activeElement !== document.body), 'the focus is nowhere');
  });
  await runner.check('Undo brings it back, in the same place', async () => {
    await page.locator('#toast').getByRole('button', { name: 'Undo' }).click(); await row.getByRole('link', { name: 'Preface' }).waitFor();
    ok(await texts() === 4 && await files() === 4, 'it is not in the book');
  });
  await runner.check('when it cannot be brought back, that is said, and once the file is there again it can be tried again', async () => {
    const file = path.join(dir, 'source.epub'), away = path.join(archive, 'away.epub'), toast = page.locator('#toast'); await row.getByRole('button', { name: 'Take out' }).click(); await row.waitFor({ state: 'hidden' }); await fs.rename(file, away);
    await toast.getByRole('button', { name: 'Undo' }).click(); await toast.getByText('It could not be brought back.').waitFor(); await fs.rename(away, file); await toast.getByRole('button', { name: 'Try again' }).click();
    await row.getByRole('link', { name: 'Preface' }).waitFor(); ok(await texts() === 4, 'it is not in the book');
  });
  await runner.check('a book that lacks nothing has no such row', async () => {
    await row.getByRole('button', { name: 'Take out' }).click(); await row.waitFor({ state: 'hidden' });
    await open(`library/${id}/details`); await page.waitForSelector('#det-title'); ok(!await row.isVisible(), 'an empty row stands there');
  });
  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await srv.stop(); await fs.rm(archive, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); }
process.exit(runner.finish() ? 1 : 0);
