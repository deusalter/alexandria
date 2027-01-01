#!/usr/bin/env node
// Backups from another computer/path, empty libraries, removed chapters, empty folders,
// stale temp cleanup, and the welcome window's backup entry.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startWelcomeServer } from '../desktop/welcome-server.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import {
  createArchiveBackup,
  inspectBackup,
  isArchiveEmpty,
  listBackups,
  restoreArchiveBackup,
  runScheduledBackupIfDue,
  updateBackupSettings,
} from '../server/export/backup.mjs';
import { trashChapterFile } from '../server/manuscripts/trash.mjs';
import { createRunner, launchBrowser } from './ui-harness.mjs';

const runner = createRunner();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-backup-other-'));

try {
  await runner.check('listBackups(includeOthers) finds whole backups from another path/computer, own first, with library and computer', async () => {
    const oldLib = path.join(root, 'ComputerA', 'My Library');
    const newLib = path.join(root, 'ComputerB', 'Alexandria');
    const backups = path.join(root, 'SharedBackups');
    await ensureArchiveLayout(oldLib);
    await ensureArchiveLayout(newLib);
    await fs.mkdir(path.join(oldLib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(path.join(newLib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(backups, { recursive: true });
    await fs.writeFile(path.join(oldLib, 'memory', 'notes', 'Diary.md'), '# Diary\n\nNotes from computer A.\n');
    await fs.writeFile(path.join(newLib, 'memory', 'notes', 'Fresh.md'), '# Fresh\n\nNotes from computer B.\n');

    const oldZip = await createArchiveBackup(oldLib, {
      destDir: backups,
      now: new Date('2026-06-15T12:00:00Z'),
      computer: 'Desk-Old',
    });
    const newZip = await createArchiveBackup(newLib, {
      destDir: backups,
      now: new Date('2026-06-14T10:00:00Z'),
      computer: 'Desk-New',
    });
    // A broken zip from a third library must not be offered as a whole backup.
    await fs.writeFile(path.join(backups, 'alexandria-backup-other-112233-2026-06-16.zip'), 'not a zip');

    const found = await listBackups(backups, { archiveDir: newLib, includeOthers: true });
    assert.equal(found.length, 2, 'only the two whole backups are listed');
    assert.equal(found[0].filename, newZip.filename, 'own library backup comes first even if older');
    assert.equal(found[0].own, true);
    assert.equal(found[0].library, 'Alexandria');
    assert.equal(found[0].computer, 'Desk-New');

    assert.equal(found[1].filename, oldZip.filename, 'other computer backup is listed second');
    assert.equal(found[1].own, false);
    assert.equal(found[1].library, 'My Library');
    assert.equal(found[1].computer, 'Desk-Old');
    assert.equal(found[1].date, '2026-06-15');
  });

  await runner.check('runScheduledBackupIfDue never writes a backup of an empty library', async () => {
    const emptyLib = path.join(root, 'EmptyLibrary');
    const backups = path.join(root, 'EmptyBackups');
    await ensureArchiveLayout(emptyLib);
    await fs.mkdir(backups, { recursive: true });
    await fs.writeFile(path.join(emptyLib, 'state.json'), JSON.stringify({ theme: 'mordant' }) + '\n');
    await updateBackupSettings(emptyLib, { enabled: true, folder: backups });

    assert.equal(await isArchiveEmpty(emptyLib), true);
    const res = await runScheduledBackupIfDue(emptyLib, { now: new Date('2026-06-15T12:00:00Z') });
    assert.equal(res.ran, false);
    assert.equal(res.reason, 'empty');
    assert.equal((await fs.readdir(backups)).filter((f) => f.endsWith('.zip')).length, 0);

    // Once the library has a note, scheduled backup runs normally.
    await fs.mkdir(path.join(emptyLib, 'memory', 'notes'), { recursive: true });
    await fs.writeFile(path.join(emptyLib, 'memory', 'notes', 'First.md'), '# First\n\nReal words.\n');
    assert.equal(await isArchiveEmpty(emptyLib), false);
    const res2 = await runScheduledBackupIfDue(emptyLib, { now: new Date('2026-06-15T12:00:00Z') });
    assert.equal(res2.ran, true);
    assert.equal((await fs.readdir(backups)).filter((f) => f.endsWith('.zip')).length, 1);
  });

  await runner.check('default backup includes removed manuscript chapters in .trash/ and empty folders, and restores both', async () => {
    const src = path.join(root, 'WithChapterAndEmpty');
    const dst = path.join(root, 'RestoredChapterAndEmpty');
    const backups = path.join(root, 'ChapterBackups');
    await ensureArchiveLayout(src);
    await fs.mkdir(backups, { recursive: true });

    // Create a manuscript with two chapters, then remove chapter 2 into .trash/.
    const msDir = path.join(src, 'manuscripts', 'ms-harbour');
    await fs.mkdir(msDir, { recursive: true });
    await fs.writeFile(path.join(msDir, 'manuscript.json'), JSON.stringify({
      id: 'ms-harbour',
      title: 'Harbour',
      chapters: [{ n: 1, title: 'One', file: '01-one.md' }],
    }));
    await fs.writeFile(path.join(msDir, '01-one.md'), '# One\n\nOpening tide.\n');
    await fs.writeFile(path.join(msDir, '02-removed.md'), '# Two\n\nRemoved chapter kept in trash.\n');
    const trashedPath = await trashChapterFile(src, 'ms-harbour', '02-removed.md');
    const trashedName = path.basename(trashedPath);

    // Also add an unrelated pre-restore snapshot in .trash/ (must stay excluded when includeTrash is false).
    await fs.mkdir(path.join(src, '.trash', 'pre-restore-old'), { recursive: true });
    await fs.writeFile(path.join(src, '.trash', 'pre-restore-old', 'old.txt'), 'skip me');

    // Create a truly empty user folder inside notes.
    await fs.mkdir(path.join(src, 'memory', 'notes', 'A Truly Empty Folder'), { recursive: true });

    const created = await createArchiveBackup(src, { destDir: backups });
    const inspected = await inspectBackup(created.path);
    const paths = inspected.manifest.files.map((f) => f.path);
    assert.ok(paths.includes(`.trash/${trashedName}`), 'removed chapter included in default backup');
    assert.ok(!paths.some((p) => p.includes('pre-restore-old')), 'pre-restore trash stays excluded');
    assert.ok((inspected.manifest.folders || []).includes('memory/notes/A Truly Empty Folder'), 'empty folder recorded in manifest');

    const restored = await restoreArchiveBackup(dst, created.path);
    assert.equal(restored.ok, true);
    assert.equal(
      await fs.readFile(path.join(dst, '.trash', trashedName), 'utf8'),
      '# Two\n\nRemoved chapter kept in trash.\n',
      'removed chapter came back in .trash/'
    );
    const emptyStat = await fs.stat(path.join(dst, 'memory', 'notes', 'A Truly Empty Folder'));
    assert.equal(emptyStat.isDirectory(), true, 'empty folder came back on restore');
  });

  await runner.check('cut-off backup .tmp is tidied at the next backup, only its own and only when old', async () => {
    const lib = path.join(root, 'TidyLib');
    const backups = path.join(root, 'TidyBackups');
    await ensureArchiveLayout(lib);
    await fs.mkdir(path.join(lib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(backups, { recursive: true });
    await fs.writeFile(path.join(lib, 'memory', 'notes', 'One.md'), 'One.\n');

    const first = await createArchiveBackup(lib, { destDir: backups, now: new Date('2026-06-15T10:00:00Z') });
    const ownTag = first.archiveId;

    const ownOld = path.join(backups, `.alexandria-backup-${ownTag}-2026-06-14.zip.99999.aabbccddeeff.tmp`);
    const ownFresh = path.join(backups, `.alexandria-backup-${ownTag}-2026-06-15.zip.99999.112233445566.tmp`);
    const otherOld = path.join(backups, `.alexandria-backup-other-lib-abcdef-2026-06-14.zip.99999.ffeeddccbbaa.tmp`);
    const unrelatedOld = path.join(backups, '.something-else.tmp');
    for (const p of [ownOld, ownFresh, otherOld, unrelatedOld]) {
      await fs.writeFile(p, 'partial');
    }
    const oldTime = new Date(Date.now() - 30 * 60 * 1000);
    for (const p of [ownOld, otherOld, unrelatedOld]) {
      await fs.utimes(p, oldTime, oldTime);
    }

    await createArchiveBackup(lib, { destDir: backups, now: new Date('2026-06-15T12:00:00Z') });

    await assert.rejects(() => fs.access(ownOld), 'own old .tmp should be tidied');
    await fs.access(ownFresh);
    await fs.access(otherOld);
    await fs.access(unrelatedOld);
  });

  await runner.check('welcome window offers "You have a backup" without a form and lists chosen backups', async () => {
    const ws = await startWelcomeServer();
    const browser = await launchBrowser();
    try {
      const ctx = await browser.newContext({ viewport: { width: 900, height: 720 }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      await page.addInitScript(() => {
        window._restored = null;
        window.alexandriaSetup = {
          getInitialState: async () => ({
            defaultPath: 'C:\\Users\\demo\\Documents\\Alexandria',
            suggestedPath: 'C:\\Users\\demo\\Documents\\Alexandria',
            activeArchive: null,
            missingPreviousArchive: null,
            recentArchives: [],
            canCancel: false,
            theme: 'mordant',
            light: 'day',
          }),
          inspectFolder: async (p) => ({
            path: p,
            valid: true,
            exists: false,
            isArchive: false,
            bookCount: 0,
            manuscriptCount: 0,
            empty: true,
            canOfferStarterBooks: true,
          }),
          browseFolder: async () => null,
          browseBackupFolder: async () => 'C:\\Users\\demo\\Backups',
          listBackupsInFolder: async () => ({
            backups: [{
              filename: 'alexandria-backup-my-library-a1b2c3-2026-06-15.zip',
              path: 'C:\\Users\\demo\\Backups\\alexandria-backup-my-library-a1b2c3-2026-06-15.zip',
              date: '2026-06-15',
              mtime: '2026-06-15T12:00:00.000Z',
              createdAt: '2026-06-15T12:00:00.000Z',
              size: 42000,
              library: 'My Library',
              computer: 'Desk-Old',
              own: false,
            }],
          }),
          restoreFromBackup: async (opts) => {
            window._restored = opts;
            return { ok: true };
          },
          openArchive: async () => ({ ok: true }),
          cancel: async () => ({ ok: true }),
          setLight: () => {},
          onSeedProgress: () => () => {},
        };
      });
      await page.goto(`${ws.origin}/`, { waitUntil: 'domcontentloaded' });
      const btn = page.locator('#backup-btn');
      await btn.waitFor({ state: 'visible' });
      assert.equal(await btn.textContent(), 'You have a backup');
      assert.equal(await page.locator('#backup-found').isHidden(), true, 'no form shown before clicking');
      await btn.click();
      await page.waitForSelector('#backup-list .recent-item');
      const rowText = await page.textContent('#backup-list .recent-item');
      assert.match(rowText, /My Library/);
      assert.match(rowText, /Desk-Old/);
      await page.click('#backup-list .recent-item');
      const restored = await page.evaluate(() => window._restored);
      assert.equal(restored?.backupFolder, 'C:\\Users\\demo\\Backups');
      assert.match(restored?.backupPath || '', /my-library-a1b2c3/);
      await ctx.close();
    } finally {
      await browser.close();
      await ws.close();
    }
  });
} finally {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
