// A new computer: the welcome offers what you had elsewhere, and what is said about backups reads well.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { createArchiveBackup } from '../server/export/backup.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bring-')), dir = path.join(root, 'new'), old = path.join(root, 'old'), kept = path.join(root, 'kept'), other = path.join(root, 'fresh');
for (const at of [dir, kept, path.join(old, 'memory', 'notes')]) fs.mkdirSync(at, { recursive: true });
fs.writeFileSync(path.join(old, 'memory', 'notes', 'one.md'), 'from the old computer');
while (new Date().getSeconds() > 55) await new Promise((r) => setTimeout(r, 500)); // both in one minute
for (let i = 0; i < 2; i++) { if (i) await new Promise((r) => setTimeout(r, 1200)); await createArchiveBackup(old, { destDir: kept, timestamped: true, returnBuffer: false }); }

const { check, finish } = createRunner(), browser = await launchBrowser(), server = await startRealServer({ archiveDir: dir, keepArchive: true }), errors = [];
try {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, server);
  const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
  await check('the empty welcome leads to the folder, and then to the list', async () => {
    await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { timeout: 45000 });
    await p.focus('.lib-back'); await p.keyboard.press('Enter'); await p.waitForSelector('.back-path'); await p.waitForFunction(() => document.activeElement.matches('.back-path'));
    await p.keyboard.type(kept); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.querySelectorAll('.back-list li').length === 2);
    equal(await p.textContent('.back-when'), 'None from this computer', 'not Never over a list');
    const times = await p.locator('.back-time').allTextContents(); ok(times.every((x) => /^\d\d:\d\d:\d\d$/.test(x)) && times[0] !== times[1], 'told apart: ' + times);
    equal(fs.readdirSync(kept).length, 2, 'nothing was written for an empty library');
  });
  await check('the backup made on choosing an empty folder is not made again a moment later', async () => {
    fs.mkdirSync(path.join(dir, 'memory', 'notes'), { recursive: true }); fs.writeFileSync(path.join(dir, 'memory', 'notes', 'two.md'), 'something to keep'); fs.mkdirSync(other);
    fs.rmSync(path.join(dir, 'backup-settings.json'), { force: true }); await p.reload(); await p.waitForSelector('.back:not([hidden])');
    await p.click('.back button:text-is("Choose a folder")'); await p.fill('.back-path', other); await p.keyboard.press('Enter'); await p.waitForSelector('.back-list li');
    await p.click('text=Back up now'); await p.waitForFunction(() => document.querySelector('.back-say').textContent === 'Already backed up.');
    equal(fs.readdirSync(other).filter((n) => n.endsWith('.zip')).length, 1, 'one');
  });
  equal(errors, [], 'no errors');
} finally { await browser.close(); await server.stop?.(); await server.close?.(); fs.rmSync(root, { recursive: true, force: true }); }
await finish();
