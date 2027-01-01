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
    const settled = () => p.waitForFunction(() => { const b = document.querySelector('.back'); return Boolean(b && !b.classList.contains('busy') && !b.querySelector('.back-do .primary')?.disabled); });
    const backUpAndWait = async () => {
      const done = p.waitForResponse((r) => r.url().includes('/api/backup') && r.request().method() === 'POST');
      await p.click('text=Back up now');
      await done;
      await settled();
    };
    fs.mkdirSync(path.join(dir, 'memory', 'notes'), { recursive: true }); fs.writeFileSync(path.join(dir, 'memory', 'notes', 'two.md'), 'something to keep'); fs.mkdirSync(other);
    fs.rmSync(path.join(dir, 'backup-settings.json'), { force: true }); await p.reload(); await p.waitForSelector('.back:not([hidden])');
    await p.click('.back button:text-is("Choose a folder")'); await p.fill('.back-path', other); await p.keyboard.press('Enter'); await p.waitForSelector('.back-list li'); await settled();
    await p.click('text=Back up now'); await p.waitForFunction(() => document.querySelector('.back-say').textContent === 'Already backed up.'); await settled();
    equal(fs.readdirSync(other).filter((n) => n.endsWith('.zip')).length, 1, 'one');
    // Losing the backup file within a minute must never say "Already backed up.".
    for (const f of fs.readdirSync(other)) fs.rmSync(path.join(other, f), { force: true });
    await backUpAndWait();
    ok(!String(await p.textContent('.back-say')).includes('Already backed up.'), 'removed backup never says Already backed up.');
    equal(fs.readdirSync(other).filter((n) => n.endsWith('.zip')).length, 1, 'wrote a fresh backup after file was removed');
    // Deleting the folder itself right after choosing a first empty folder must also never say "Already backed up.".
    const third = path.join(root, 'third'); fs.mkdirSync(third);
    fs.rmSync(path.join(dir, 'backup-settings.json'), { force: true }); await p.reload(); await p.waitForSelector('.back:not([hidden])');
    await p.click('.back button:text-is("Choose a folder")'); await p.fill('.back-path', third); await p.keyboard.press('Enter'); await p.waitForSelector('.back-list li'); await settled();
    fs.rmSync(third, { recursive: true, force: true });
    await backUpAndWait();
    ok(!String(await p.textContent('.back-say')).includes('Already backed up.'), 'lost folder never says Already backed up.');
    // Changing to a folder that already has another computer's backup does not auto-write, and Back up now must write immediately.
    const fourth = path.join(root, 'fourth'); fs.mkdirSync(fourth);
    const existing = fs.readdirSync(kept).find((n) => n.endsWith('.zip'));
    fs.copyFileSync(path.join(kept, existing), path.join(fourth, existing));
    await p.click('.back button:text-is("Change")'); await p.fill('.back-path', fourth); await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.querySelectorAll('.back-list li').length === 1); await settled();
    await backUpAndWait();
    await p.waitForFunction(() => document.querySelectorAll('.back-list li').length === 2);
    ok(!String(await p.textContent('.back-say')).includes('Already backed up.'), 'changing folder never says Already backed up.');
  });
  await check('a backup time with " · 2" keeps every row aligned in the same columns', async () => {
    const dup = path.join(root, 'dup-sec'); fs.mkdirSync(dup);
    const [first, second] = fs.readdirSync(kept).filter((n) => n.endsWith('.zip')).sort();
    fs.copyFileSync(path.join(kept, first), path.join(dup, first));
    fs.copyFileSync(path.join(kept, first), path.join(dup, first.replace(/\.zip$/, '-2.zip')));
    fs.copyFileSync(path.join(kept, second), path.join(dup, second));
    await p.click('.back button:text-is("Change")'); await p.fill('.back-path', dup); await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.querySelectorAll('.back-list li').length === 3);
    const times = await p.locator('.back-time').allTextContents();
    ok(times.some((x) => x.includes(' · 2')) && times.some((x) => !x.includes(' · ')), `expected both plain and " · 2" times: ${JSON.stringify(times)}`);
    const cols = await p.locator('.back-row').evaluateAll((rows) => rows.map((r) => ({
      fromLeft: Math.round(r.querySelector('.back-from').getBoundingClientRect().left * 10) / 10,
      sizeRight: Math.round(r.querySelector('.back-size').getBoundingClientRect().right * 10) / 10,
    })));
    for (let i = 1; i < cols.length; i++) {
      ok(Math.abs(cols[i].fromLeft - cols[0].fromLeft) <= 0.5, `row ${i} .back-from shifted (${cols[0].fromLeft} vs ${cols[i].fromLeft})`);
      ok(Math.abs(cols[i].sizeRight - cols[0].sizeRight) <= 0.5, `row ${i} .back-size shifted (${cols[0].sizeRight} vs ${cols[i].sizeRight})`);
    }
  });
  equal(errors, [], 'no errors');
} finally { await browser.close(); await server.stop?.(); await server.close?.(); fs.rmSync(root, { recursive: true, force: true }); }
await finish();
