// Backup in Settings: a folder is chosen, the first backup is made at once, and when the last one was is always said.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { saidOf, sizeOf } from '../ui/desk/backup.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-back-')), dir = path.join(root, 'archive'), to = path.join(root, 'kept'); fs.mkdirSync(dir); fs.mkdirSync(to);
const { check, finish } = createRunner(), browser = await launchBrowser(), server = await startRealServer({ archiveDir: dir, keepArchive: true }), errors = [];
const zips = () => fs.readdirSync(to).filter((n) => n.endsWith('.zip')), settings = async () => (await (await fetch(server.baseUrl + '/api/backup/settings', { headers: server.headers })).json()).settings;
try {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, server); const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
  const open = async () => { await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#settings/backup`, { timeout: 45000 }); await p.waitForSelector('.back:not([hidden])'); }, title = () => p.textContent('.back .back-when');
  await check('days, times and sizes are said plainly', () => {
    const now = new Date(2026, 2, 5, 9, 0), at = (...d) => new Date(...d).toISOString(); equal([saidOf(at(2026, 2, 5, 0, 5), now), saidOf(at(2026, 2, 4, 23, 59), now), saidOf(at(2026, 1, 3, 14, 20), now), saidOf(at(2025, 11, 31, 8, 0), now)], ['Today, 00:05', 'Yesterday, 23:59', '3 February, 14:20', '31 December 2025, 08:00'], 'when'); equal([sizeOf(300), sizeOf(5.04e6), sizeOf(4.2e7), sizeOf(2.5e9)], ['1 KB', '5.0 MB', '42 MB', '2.5 GB'], 'sizes');
  });
  await check('the first folder chosen is the first backup, and one every day after', async () => {
    await open(); equal(await title(), 'Never', 'none'); equal(await p.isVisible('text=Back up now'), false, 'nowhere to put one yet'); await p.click('text=Choose a folder'); await p.fill('.back-path', 'kept'); await p.keyboard.press('Enter'); ok((await p.textContent('.back-say')).includes('whole path'), 'half a path is not used'); equal((await settings()).folder, null, 'nothing kept');
    await p.fill('.back-path', to); await p.keyboard.press('Enter'); await p.waitForSelector('.back-list li'); ok(/^Today, \d\d:\d\d$/.test(await title()), await title()); equal(zips().length, 1, 'one'); const s = await settings(); equal([s.enabled, s.folder], [true, to], 'every day');
  });
  await check('another now, beside the first; and every day turned off by keyboard', async () => {
    await p.click('text=Back up now'); await p.waitForFunction(() => document.querySelectorAll('.back-list li').length === 2); equal(zips().length, 2, 'two'); await p.focus('.back [role=radio][aria-checked=true]'); await p.keyboard.press('ArrowRight'); await p.waitForSelector('.back [data-on=false][aria-checked=true]'); await waitForCondition(async () => !(await settings()).enabled, 'daily backup was not turned off', 10000); equal((await settings()).enabled, false, 'off'); await open(); await p.waitForSelector('.back [data-on=false][aria-checked=true]');
  });
  await check('what goes wrong is said, and the last backup is still told', async () => {
    const was = await title(); await p.route('**/api/backup', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' })); await p.click('text=Back up now'); await p.waitForFunction(() => /could not be backed up\. The disk is full/.test(document.querySelector('.back-say')?.textContent)); equal(await title(), was, 'title'); await p.waitForSelector('button:enabled:has-text("Back up now")');
  });
  await check('a folder that cannot be read shows nothing of the one before', async () => {
    const n = await p.locator('.back-row').count(); ok(n > 0, 'there are some'); await p.route('**/api/backup/list', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"It is locked."}' })); await p.route('**/api/backup', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"It is locked."}' })); await p.click('text=Back up now'); await p.waitForFunction(() => /It is locked/.test(document.querySelector('.back-say')?.textContent) && !document.querySelector('.back-row')); ok(/Not known/.test(await p.textContent('.back-do')), 'nor does it say never'); await p.unrouteAll({ behavior: 'wait' }); await p.reload(); await p.waitForFunction((n) => document.querySelectorAll('.back-row').length === n, n);
  });
  await check('what is there can be restored, and Undo brings back what was there before', async () => {
    await p.unroute('**/api/backup'); const note = path.join(dir, 'manuscripts', 'mark.txt'); fs.mkdirSync(path.dirname(note), { recursive: true }); fs.writeFileSync(note, 'first'); await p.click('text=Back up now'); await p.waitForFunction(() => document.querySelectorAll('.back-list li').length === 3); fs.writeFileSync(note, 'second');
    await p.focus('.back-row'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.querySelector('.back-holds')?.textContent); await p.keyboard.press('Escape'); equal(await p.locator('.back-open').count(), 0, 'closed'); await p.keyboard.press('Enter'); ok(/^This replaces everything here now.*backed up first\.$/.test(await p.textContent('.back-warn')), 'said before it starts'); await Promise.all([p.waitForEvent('load'), p.click('.back-open button:has-text("Restore")')]); await p.waitForFunction(() => /^Everything is as it was today, \d\d:\d\d\./.test(document.querySelector('.back-say')?.textContent)); equal(fs.readFileSync(note, 'utf8'), 'first', 'as it was');
    await p.waitForFunction(() => document.querySelectorAll('.back-list li').length === 4); await Promise.all([p.waitForEvent('load'), p.click('.back-say >> text=Undo')]); await p.waitForFunction(() => document.querySelectorAll('.back-list li').length === 5); equal(fs.readFileSync(note, 'utf8'), 'second', 'and forward again');
  });
  await check('nothing is restored when what is there now could not be backed up, and a spoiled backup says so', async () => {
    let asked = 0; p.on('request', (r) => { if (r.url().endsWith('/api/backup/restore')) asked++; }); await p.route('**/api/backup', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' })); await p.click('.back-row'); await p.click('.back-open button:has-text("Restore")'); await p.waitForFunction(() => /could not be backed up/.test(document.querySelector('.back-say')?.textContent)); equal(asked, 0, 'not touched');
    const one = zips()[0]; fs.writeFileSync(path.join(to, one), 'spoiled'); await p.reload(); await p.waitForSelector('.back-row'); await p.click(`.back-row[title="${one}"]`); await p.waitForFunction(() => /cannot be read/.test(document.querySelector('.back-holds')?.textContent)); ok(await p.isDisabled('.back-open button:has-text("Restore")'), 'cannot be chosen'); await p.keyboard.press('Escape'); await p.keyboard.press('Enter'); ok(await p.isDisabled('.back-open button:has-text("Restore")'), 'nor when it is opened again');
  });
  await check('an archive that was moved finds its new backups, and can restore them', async () => {
    await p.unroute('**/api/backup'); const f = path.join(dir, 'backup-settings.json'), was = fs.readFileSync(f, 'utf8'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(was), archiveId: 'another-place' })); await p.reload(); await p.waitForSelector('.back:not([hidden])'); await p.click('text=Back up now'); await p.waitForSelector('.back-row'); await p.click('.back-row'); await p.waitForSelector('.back-open button:enabled:has-text("Restore")'); fs.writeFileSync(f, was); await p.reload(); await p.waitForSelector('.back-row');
  });
  await check('in the app the computer’s own window chooses the folder', async () => {
    const other = path.join(root, 'other'); fs.mkdirSync(other); await p.unroute('**/api/backup'); await p.addInitScript((f) => { window.alexandriaDesktop = { isDesktop: true, chooseFolder: async () => f, onMenuAction: () => () => {}, getState: async () => ({}) }; }, other); await p.reload(); await p.waitForSelector('.back-row'); await p.click('.back-row'); await p.waitForSelector('.back-open'); await p.click('.back .word:text-is("Change")'); await p.waitForFunction((f) => document.querySelector('.back .set-path')?.textContent === f && document.querySelectorAll('.back-list li').length === 1, other); equal(fs.readdirSync(other).length, 1, 'a backup there too'); equal([await p.locator('.back-open').count(), await p.locator('.back-row[tabindex="0"]').count()], [0, 1], 'closed, and reached by Tab'); await p.focus('.back-row'); await p.keyboard.press('Escape');
  });
  await check('no errors on the page', () => equal(errors, [], 'errors'));
} finally { await browser.close(); await server.stop(false); fs.rmSync(root, { recursive: true, force: true }); }
process.exit(finish() ? 1 : 0);
