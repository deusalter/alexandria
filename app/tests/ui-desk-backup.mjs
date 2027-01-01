// Backup in Settings: a folder is chosen, the first backup is made at once, and when the last one was is always said.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { saidOf, sizeOf } from '../ui/desk/backup.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-back-')), dir = path.join(root, 'archive'), to = path.join(root, 'kept'); fs.mkdirSync(path.join(dir, 'memory', 'notes'), { recursive: true }); fs.writeFileSync(path.join(dir, 'memory', 'notes', 'Note.md'), '# Note\n\nA line in the library.\n'); fs.mkdirSync(to);
const { check, finish } = createRunner(), browser = await launchBrowser(), server = await startRealServer({ archiveDir: dir, keepArchive: true }), errors = [];
const zips = () => fs.readdirSync(to).filter((n) => n.endsWith('.zip')), settings = async () => (await (await fetch(server.baseUrl + '/api/backup/settings', { headers: server.headers })).json()).settings;
try {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, server); const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
  const open = async () => { await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#settings/backup`, { timeout: 45000 }); await p.waitForSelector('.back:not([hidden])'); }, title = () => p.textContent('.back .back-when');
  await check('days, times and sizes are said plainly', () => {
    const now = new Date(2026, 2, 5, 9, 0), at = (...d) => new Date(...d).toISOString(); equal([saidOf(at(2026, 2, 5, 0, 5), now), saidOf(at(2026, 2, 4, 23, 59), now), saidOf(at(2026, 1, 3, 14, 20), now), saidOf(at(2025, 11, 31, 8, 0), now)], ['Today, 00:05', 'Yesterday, 23:59', '3 February, 14:20', '31 December 2025, 08:00'], 'when'); equal([sizeOf(300), sizeOf(5.04e6), sizeOf(4.2e7), sizeOf(2.5e9)], ['1 KB', '5.0 MB', '42 MB', '2.5 GB'], 'sizes');
  });
  await check('the first folder chosen is the first backup, and one every day after', async () => {
    await open(); equal(await title(), 'Never', 'none'); equal(await p.locator('.back-do button:text-is("Choose a folder")').count(), 1, 'the choice beside Never'); equal(await p.isVisible('text=Back up now'), false, 'nowhere to put one yet'); await p.click('text=Choose a folder'); await p.fill('.back-path', 'kept'); await p.keyboard.press('Enter'); ok((await p.textContent('.back-say')).includes('whole path'), 'half a path is not used'); equal((await settings()).folder, null, 'nothing kept');
    await p.fill('.back-path', to); await p.keyboard.press('Enter'); await p.waitForSelector('.back-list li'); ok(/^Today, \d\d:\d\d$/.test(await title()), await title()); equal(zips().length, 1, 'one'); const s = await settings(); equal([s.enabled, s.folder], [true, to], 'every day');
  });
  await check('Archive shows the last backup with the whole list one step away', async () => {
    await p.evaluate(() => window.AX.go('#settings/archive'));
    await p.waitForSelector('.back a[href="#settings/backup"]');
    equal(await p.locator('.back-row').count(), 0, 'no list before the archive choices');
    await p.click('.back a[href="#settings/backup"]');
    await p.waitForSelector('.back-row');
    equal(await p.locator('.back-row').count(), 1, 'the same backup');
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
    await p.unroute('**/api/backup'); const f = path.join(dir, 'backup-settings.json'), was = fs.readFileSync(f, 'utf8'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(was), archiveId: 'another-place' })); await p.reload(); await p.waitForSelector('.back:not([hidden])'); await p.click('text=Back up now'); await p.waitForSelector('.back-row[title*="another-place"]'); await p.click('.back-row[title*="another-place"]'); await p.waitForSelector('.back-open button:enabled:has-text("Restore")'); fs.writeFileSync(f, was); await p.reload(); await p.waitForSelector('.back-row');
  });
  await check('an empty library never auto-writes a backup, and backups from another computer are shown and restorable', async () => {
    const emptyLib = path.join(root, 'empty-lib'), emptyFolder = path.join(root, 'empty-dest');
    fs.mkdirSync(emptyLib); fs.mkdirSync(emptyFolder);
    const s2 = await startRealServer({ archiveDir: emptyLib, keepArchive: true });
    const c2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(c2, s2);
    const p2 = await c2.newPage(); p2.setDefaultTimeout(15000); p2.on('pageerror', (e) => errors.push(e.message));
    try {
      await p2.goto(`${s2.baseUrl}/ui/index.html?theme=mordant&nohint#settings/backup`, { timeout: 45000 });
      await p2.waitForSelector('.back:not([hidden])');
      // 1. Choosing an empty folder on an empty library turns Daily on but writes NO zip.
      await p2.click('text=Choose a folder'); await p2.fill('.back-path', emptyFolder); await p2.keyboard.press('Enter');
      await p2.waitForFunction((f) => document.querySelector('.back .set-path')?.textContent === f, emptyFolder);
      equal(fs.readdirSync(emptyFolder).filter((n) => n.endsWith('.zip')).length, 0, 'no empty backup written');
      equal(await p2.textContent('.back .back-when'), 'Never', 'still says Never');

      // 2. Choosing the folder with backups from another path shows them (with library name), writes NO new zip, and restores one cleanly.
      const beforeCount = fs.readdirSync(to).filter((n) => n.endsWith('.zip')).length;
      let postBackupCalls = 0;
      let zipCountAtRestore = -1;
      await p2.route('**/api/backup', (r) => { if (r.request().method() === 'POST') postBackupCalls++; return r.continue(); });
      await p2.route('**/api/backup/restore', (r) => { zipCountAtRestore = fs.readdirSync(to).filter((n) => n.endsWith('.zip')).length; return r.continue(); });
      await p2.click('.back .word:text-is("Change")'); await p2.fill('.back-path', to); await p2.keyboard.press('Enter');
      await p2.waitForSelector('.back-row');
      equal(fs.readdirSync(to).filter((n) => n.endsWith('.zip')).length, beforeCount, 'nothing new written before person acts');
      const fromText = await p2.textContent('.back-row .back-from');
      ok(fromText && /archive/i.test(fromText), 'library name shown: ' + fromText);
      await p2.click('.back-row');
      await p2.waitForSelector('.back-open button:enabled:has-text("Restore")');
      await Promise.all([p2.waitForEvent('load'), p2.click('.back-open button:has-text("Restore")')]);
      await p2.waitForFunction(() => /^Everything is as it was/.test(document.querySelector('.back-say')?.textContent || ''));
      equal(postBackupCalls, 0, 'empty library never called POST /api/backup before restoring');
      equal(zipCountAtRestore, beforeCount, 'empty library did not write a junk pre-restore backup');
      equal(await p2.locator('.back-say button').count(), 0, 'no Undo pre-restore backup button when restored into empty library');
      ok(fs.existsSync(path.join(emptyLib, 'memory', 'notes', 'Note.md')), 'restored files from other computer backup');
    } finally {
      await c2.close(); await s2.stop(false);
    }
  });
  await check('in the app the computer’s own window chooses the folder', async () => {
    const other = path.join(root, 'other'); fs.mkdirSync(other); await p.unroute('**/api/backup'); await p.addInitScript((f) => { window.alexandriaDesktop = { isDesktop: true, chooseFolder: async () => f, onMenuAction: () => () => {}, getState: async () => ({}) }; }, other); await p.reload(); await p.waitForSelector('.back-row'); await p.click('.back-row'); await p.waitForSelector('.back-open'); await p.click('.back .word:text-is("Change")'); await p.waitForFunction((f) => document.querySelector('.back .set-path')?.textContent === f && document.querySelectorAll('.back-list li').length === 1, other); equal(fs.readdirSync(other).length, 1, 'a backup there too'); equal([await p.locator('.back-open').count(), await p.locator('.back-row[tabindex="0"]').count()], [0, 1], 'closed, and reached by Tab'); await p.focus('.back-row'); await p.keyboard.press('Escape');
  });
  await check('a backup folder that is gone is said to be, with the day of the last backup; and that there is none is said, not every time', async () => {
    await p.evaluate(async () => { const { late, saysLate } = await import('/ui/js/no-backup.js'); window.told = { late, says: (at, now) => saysLate(at, now ? new Date(now) : undefined) }; });
    const day = 864e5, iso = (n) => new Date(Date.now() - n * day).toISOString(), was = (n) => p.evaluate((at) => told.late(at), n === null ? null : iso(n)), says = (at, now) => p.evaluate(([at, now]) => told.says(at, now), [at, now]); equal([await was(4), await was(2), await was(null)], [true, false, true], 'after three days'); equal([await says('2026-03-05T12:00:00', '2026-05-01T12:00:00'), await says('2025-12-03T12:00:00', '2026-05-01T12:00:00'), await says(null)], ['No backup since 5 March.', 'No backup since 3 December 2025.', 'There is no backup yet.'], 'the day');
    const one = path.join(root, 'one'), disk = path.join(root, 'disk'), f = path.join(one, 'backup-settings.json'); fs.mkdirSync(path.join(one, 'manuscripts'), { recursive: true }); fs.writeFileSync(path.join(one, 'manuscripts', 'a.txt'), 'A'); fs.mkdirSync(disk); fs.writeFileSync(f, JSON.stringify({ enabled: true, folder: path.join(disk, 'kept') }));
    const settings = () => JSON.parse(fs.readFileSync(f, 'utf8')), start = async () => { const s = await startRealServer({ archiveDir: one, keepArchive: true }), c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, s); const p = await c.newPage(), asked = []; p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message)); p.on('request', (r) => { if (r.url().endsWith('/api/backup/settings')) asked.push(r.method()); }); return { s, c, p, asked, go: (hash) => p.goto(`${s.baseUrl}/ui/index.html?theme=mordant&nohint#${hash}`, { timeout: 45000 }), stop: async () => { await c.close(); await s.stop(); } }; };
    const a = await start(); try { await waitForCondition(() => !!settings().lastBackupAt, 15000); fs.renameSync(disk, disk + ' away'); await a.go('settings/backup'); await a.p.waitForFunction(() => document.querySelector('.back-say')?.textContent === 'The folder is not there.'); ok(/^Today, \d\d:\d\d$/.test(await a.p.textContent('.back-when')), 'the last one is told: ' + await a.p.textContent('.back-when')); fs.writeFileSync(disk, 'something else'); await a.p.click('text=Back up now'); await a.p.waitForFunction(() => document.querySelector('.back-say')?.textContent === 'It could not be backed up. The folder is not there.'); } finally { await a.stop(); }
    fs.writeFileSync(f, JSON.stringify({ ...settings(), lastBackupAt: iso(5) })); const b = await start(); try {
      await b.go('library'); await b.p.waitForFunction(() => /^No backup since \d+ \p{L}+/u.test(document.querySelector('#toast:not([hidden])')?.textContent)); equal(b.asked, [], 'a window left alone asks the server nothing about it'); await b.p.click('#toast button'); await b.p.waitForFunction(() => document.querySelector('.back-say')?.textContent === 'The folder is not there.'); await b.go('library'); await b.p.reload(); await b.p.waitForTimeout(7500); equal(await b.p.isVisible('#toast'), false, 'once is enough for now');
      const saved = JSON.parse(fs.readFileSync(path.join(one, 'state.json'), 'utf8'));
      ok(saved['backup.told'] > Date.now() - day, 'the archive remembers when it spoke');
      b.asked.length = 0; await b.p.evaluate(async (last) => { window.AX.store.set('backup.told', 0); (await import('/ui/js/bus.js')).emit('backup', { last }); }, iso(6)); await b.p.waitForFunction(() => /^No backup since/.test(document.querySelector('#toast:not([hidden])')?.textContent)); equal(b.asked, [], 'nor when it fails while the window is open');
      fs.rmSync(disk); fs.renameSync(disk + ' away', disk); await b.go('settings/backup'); await b.p.waitForSelector('.back-row'); await b.p.click('text=Back up now'); await b.p.waitForFunction(() => document.querySelectorAll('.back-row').length === 2); equal(await b.p.textContent('.back-say'), '', 'all is well again'); equal('failed' in await b.p.evaluate(() => fetch('/api/backup/settings').then((r) => r.json())), false, 'and nothing is missing any more');
    } finally { await b.stop(); }
  });
  await check('Daily stays as you set it when today’s backup cannot be made, and why the last one was not is said', async () => {
    const two = path.join(root, 'two'), kept = path.join(root, 'two kept'), f = path.join(two, 'backup-settings.json'), settings = () => JSON.parse(fs.readFileSync(f, 'utf8')); fs.mkdirSync(path.join(two, 'manuscripts'), { recursive: true }); fs.writeFileSync(path.join(two, 'manuscripts', 'a.txt'), 'A'); fs.writeFileSync(kept, 'a file, not a folder'); fs.writeFileSync(f, JSON.stringify({ enabled: false, folder: kept, lastBackupAt: new Date(new Date().getFullYear() - 1, 1, 3, 14, 20).toISOString() }));
    const s = await startRealServer({ archiveDir: two, keepArchive: true }), c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, s); const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
    const open = async () => { await p.goto('about:blank'); await p.goto(`${s.baseUrl}/ui/index.html?theme=mordant&nohint#settings/backup`, { timeout: 45000 }); await p.waitForSelector('.back:not([hidden])'); }, on = () => p.getAttribute('.back [data-on=true]', 'aria-checked'), said = () => p.textContent('.back-say'), press = async (name, enabled) => { await p.click(`.back [data-on=${name}]`); await waitForCondition(() => settings().enabled === enabled, 'Daily is not kept', 10000); await p.waitForSelector(`.back [data-on=${name}][aria-checked=true]`); };
    try {
      await open(); equal([await said(), await p.textContent('.back-when')], ['The folder is not there.', `3 February ${new Date().getFullYear() - 1}, 14:20`], 'a file is no folder, and the last one is told'); await press('true', true); await p.waitForFunction(() => document.querySelector('.back-say').textContent); await open(); equal([await on(), await said()], ['true', 'The folder is not there.'], 'still on'); await press('false', false); await open(); equal(await on(), 'false', 'and off again');
      fs.rmSync(kept); fs.mkdirSync(kept); await press('true', true); await p.waitForSelector('.back-row'); equal(await said(), '', 'there again');
      await p.route('**/api/backup/settings', async (r) => { const was = await r.fetch(); await r.fulfill({ json: { ...await was.json(), failed: { at: new Date().toISOString(), error: 'The disk is full.' } } }); }); await open(); await p.waitForFunction(() => document.querySelector('.back-say').textContent); equal(await said(), 'It could not be backed up. The disk is full.', 'why there was none'); await p.click('text=Back up now'); await p.waitForFunction(() => document.querySelectorAll('.back-row').length === 2); equal(await said(), '', 'and gone once there is one'); await open(); await p.waitForFunction(() => document.querySelector('.back-say').textContent); await press('false', false); equal(await said(), '', 'and when none is due');
      await p.unroute('**/api/backup/settings'); let answer; const answered = new Promise((r) => { answer = r; }); await p.route('**/api/backup/settings', async (r) => { if (r.request().method() === 'PUT' && r.request().postDataJSON().enabled) { const res = await r.fetch(); await answered; await r.fulfill({ response: res }); } else await r.continue(); });
      await press('true', true); equal(await p.isDisabled('text=Back up now'), true, 'one is on its way'); await press('false', false); answer(); await p.waitForFunction(() => !document.querySelector('.back .primary').disabled); equal([await on(), settings().enabled], ['false', false], 'the last thing you chose stands');
    } finally { await c.close(); await s.stop(false); }
  });
  await check('no errors on the page', () => equal(errors, [], 'errors'));
} finally { await browser.close(); await server.stop(false); fs.rmSync(root, { recursive: true, force: true }); }
process.exit(finish() ? 1 : 0);
