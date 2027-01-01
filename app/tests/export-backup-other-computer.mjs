#!/usr/bin/env node
// Backups from another computer/path, empty libraries, removed chapters, empty folders,
// stale temp cleanup, and the welcome window's backup entry.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { startWelcomeServer } from '../desktop/welcome-server.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import {
  createArchiveBackup,
  inspectBackup,
  isArchiveEmpty,
  isDirEmptyOrMissing,
  listBackups,
  restoreArchiveBackup,
  runScheduledBackupIfDue,
  suggestFreeRestoreDir,
  updateBackupSettings,
} from '../server/export/backup.mjs';
import { startServer } from '../server/index.mjs';
import { closeAllArchiveIndexes } from '../server/index-db.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { trashChapterFile } from '../server/manuscripts/trash.mjs';
import { authenticateContext, createRunner, launchBrowser } from './ui-harness.mjs';

function makeMinimalZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const crc = zlib.crc32(data) >>> 0;
    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(lh, 30);

    const ch = Buffer.alloc(46 + nameBuf.length);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    nameBuf.copy(ch, 46);

    offset += lh.length + data.length;
    localParts.push(lh, data);
    centralParts.push(ch);
  }
  const cdSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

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

  await runner.check('requireEmpty refuses restoring over an existing library or ordinary folder, touches nothing, and offers a free folder', async () => {
    const srcLib = path.join(root, 'ReqEmptySrc');
    const openLib = path.join(root, 'ReqEmptyOpenLib');
    const docsDir = path.join(root, 'ReqEmptyDocs');
    const backups = path.join(root, 'ReqEmptyBackups');
    await ensureArchiveLayout(srcLib);
    await ensureArchiveLayout(openLib);
    await fs.mkdir(path.join(srcLib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(path.join(openLib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(path.join(docsDir, 'Taxes'), { recursive: true });
    await fs.mkdir(backups, { recursive: true });

    await fs.writeFile(path.join(srcLib, 'memory', 'notes', 'BackupNote.md'), 'From backup.\n');
    await fs.writeFile(path.join(openLib, 'memory', 'notes', 'LiveNote.md'), 'Live writing.\n');
    await fs.writeFile(path.join(docsDir, 'Taxes', '2026.txt'), 'Tax return.\n');
    await fs.writeFile(path.join(docsDir, 'letter.docx'), 'Important letter.\n');

    const zip = await createArchiveBackup(srcLib, { destDir: backups, now: new Date('2026-06-15T12:00:00Z') });

    // 1. Existing library: refused on server side, live writing untouched, no .trash/pre-restore-* created.
    let libErr = null;
    try {
      await restoreArchiveBackup(openLib, zip.path, { requireEmpty: true, preferredName: 'ReqEmptySrc' });
    } catch (err) {
      libErr = err;
    }
    assert.ok(libErr, 'restoring into existing library with requireEmpty must fail');
    assert.equal(libErr.code, 'RESTORE_TARGET_NOT_EMPTY');
    assert.ok(libErr.suggestedPath && (await isDirEmptyOrMissing(libErr.suggestedPath)).empty, 'suggestedPath is free');
    assert.equal(await fs.readFile(path.join(openLib, 'memory', 'notes', 'LiveNote.md'), 'utf8'), 'Live writing.\n');
    const openTrash = await fs.readdir(path.join(openLib, '.trash')).catch(() => []);
    assert.equal(openTrash.some((n) => n.startsWith('pre-restore-')), false, 'nothing moved to trash');

    // 2. Ordinary folder (Documents with Taxes/2026.txt and letter.docx): refused, nothing moved, no .trash created.
    let docsErr = null;
    try {
      await restoreArchiveBackup(docsDir, zip.path, { requireEmpty: true, preferredName: 'ReqEmptySrc' });
    } catch (err) {
      docsErr = err;
    }
    assert.ok(docsErr, 'restoring into ordinary non-empty folder with requireEmpty must fail');
    assert.equal(docsErr.code, 'RESTORE_TARGET_NOT_EMPTY');
    assert.equal(await fs.readFile(path.join(docsDir, 'Taxes', '2026.txt'), 'utf8'), 'Tax return.\n');
    assert.equal(await fs.readFile(path.join(docsDir, 'letter.docx'), 'utf8'), 'Important letter.\n');
    await assert.rejects(() => fs.access(path.join(docsDir, '.trash')), 'no .trash created in ordinary folder');

    // Restoring into the suggested free folder succeeds and leaves ordinary folder files intact.
    assert.ok(docsErr.suggestedPath && docsErr.suggestedPath.startsWith(docsDir), 'suggests subfolder inside ordinary folder');
    const restored = await restoreArchiveBackup(docsErr.suggestedPath, zip.path, { requireEmpty: true });
    assert.equal(restored.ok, true);
    assert.equal(await fs.readFile(path.join(docsErr.suggestedPath, 'memory', 'notes', 'BackupNote.md'), 'utf8'), 'From backup.\n');
    assert.equal(await fs.readFile(path.join(docsDir, 'Taxes', '2026.txt'), 'utf8'), 'Tax return.\n');

    // 3. HTTP POST /api/backup/restore with requireEmpty: true returns 409 + suggestedPath and touches nothing.
    const token = 'test-token-backup-reqempty-0123456789abc';
    const srv = await startServer({ archiveDir: openLib, port: 0, token });
    try {
      const res = await fetch(`http://${srv.host}:${srv.port}/api/backup/restore`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: zip.path, requireEmpty: true, preferredName: 'ReqEmptySrc' }),
      });
      assert.equal(res.status, 409);
      const body = await res.json();
      assert.equal(body.code, 'RESTORE_TARGET_NOT_EMPTY');
      assert.ok(body.suggestedPath, 'API returns suggestedPath');
      assert.equal(await fs.readFile(path.join(openLib, 'memory', 'notes', 'LiveNote.md'), 'utf8'), 'Live writing.\n');
    } finally {
      await srv.close();
      closeAllNoteIndexes();
      closeAllArchiveIndexes();
    }

    // 4. Welcome window UI offers one-press free folder button when target is not empty, and lists newer-version backups disabled.
    const ws = await startWelcomeServer();
    const browser = await launchBrowser();
    try {
      const ctx = await browser.newContext({ viewport: { width: 900, height: 720 }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      await page.addInitScript(() => {
        window._calls = [];
        window.alexandriaSetup = {
          getInitialState: async () => ({
            defaultPath: 'C:\\Users\\demo\\Documents',
            suggestedPath: 'C:\\Users\\demo\\Documents',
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
            exists: p === 'C:\\Users\\demo\\Documents',
            isArchive: false,
            bookCount: 0,
            manuscriptCount: 0,
            empty: p !== 'C:\\Users\\demo\\Documents',
            canOfferStarterBooks: true,
          }),
          browseFolder: async () => null,
          browseBackupFolder: async () => 'C:\\Users\\demo\\Backups',
          listBackupsInFolder: async () => ({
            backups: [
              {
                filename: 'alexandria-backup-my-library-a1b2c3-2026-06-15.zip',
                path: 'C:\\Users\\demo\\Backups\\alexandria-backup-my-library-a1b2c3-2026-06-15.zip',
                date: '2026-06-15',
                mtime: '2026-06-15T12:00:00.000Z',
                createdAt: '2026-06-15T12:00:00.000Z',
                size: 42000,
                library: 'My Library',
                computer: 'Desk-Old',
                own: false,
                whole: true,
              },
              {
                filename: 'alexandria-backup-future-b1c2d3-2026-06-16.zip',
                path: 'C:\\Users\\demo\\Backups\\alexandria-backup-future-b1c2d3-2026-06-16.zip',
                date: '2026-06-16',
                mtime: '2026-06-16T12:00:00.000Z',
                createdAt: '2026-06-16T12:00:00.000Z',
                size: 51000,
                library: 'FutureLib',
                computer: 'Desk-Future',
                own: false,
                whole: true,
                needsNewerApp: true,
                backupVersion: 2,
              },
            ],
          }),
          restoreFromBackup: async (opts) => {
            window._calls.push(opts);
            if (opts.archivePath === 'C:\\Users\\demo\\Documents') {
              return {
                error: 'This folder already has files. Choose an empty or new folder.',
                code: 'RESTORE_TARGET_NOT_EMPTY',
                suggestedPath: 'C:\\Users\\demo\\Documents\\My Library',
              };
            }
            return { ok: true };
          },
          openArchive: async () => ({ ok: true }),
          cancel: async () => ({ ok: true }),
          setLight: () => {},
          onSeedProgress: () => () => {},
        };
      });
      await page.goto(`${ws.origin}/`, { waitUntil: 'domcontentloaded' });
      await page.click('#backup-btn');
      await page.waitForSelector('#backup-list .recent-item');

      // Newer-version backup is listed with plain notice and disabled.
      const newerBtn = page.locator('#backup-list .recent-item.is-newer');
      assert.equal(await newerBtn.count(), 1);
      assert.equal(await newerBtn.isDisabled(), true);
      assert.match(await newerBtn.textContent(), /Needs a newer Alexandria/i);

      // Clicking valid backup while path is non-empty shows free folder suggestion button; one press restores into it.
      await page.click('#backup-list .recent-item:not(.is-newer)');
      const useFree = page.locator('.backup-use-free');
      await useFree.waitFor({ state: 'visible' });
      assert.match(await useFree.textContent(), /Use My Library/);
      await useFree.click();
      const calls = await page.evaluate(() => window._calls);
      assert.equal(calls.length, 2);
      assert.equal(calls[1].archivePath, 'C:\\Users\\demo\\Documents\\My Library');
      assert.equal(await page.inputValue('#path-input'), 'C:\\Users\\demo\\Documents\\My Library');
      await ctx.close();
    } finally {
      await browser.close();
      await ws.close();
    }
  });

  await runner.check('cut-off own backup is not listed first and does not set Last backup; newer-version backup is listed with plain notice', async () => {
    const lib = path.join(root, 'CutOffLib');
    const otherLib = path.join(root, 'OtherViewerLib');
    const backups = path.join(root, 'CutOffBackups');
    await ensureArchiveLayout(lib);
    await ensureArchiveLayout(otherLib);
    await fs.mkdir(path.join(lib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(backups, { recursive: true });
    await fs.writeFile(path.join(lib, 'memory', 'notes', 'A.md'), 'Words.\n');

    const goodOwn = await createArchiveBackup(lib, {
      destDir: backups,
      now: new Date('2026-06-14T10:00:00Z'),
      computer: 'Desk-A',
    });
    const ownTag = goodOwn.archiveId;

    // Newer cut-off backup with lib's OWN tag (truncated bytes).
    const cutOffName = `alexandria-backup-${ownTag}-2026-06-16-120000.zip`;
    await fs.writeFile(path.join(backups, cutOffName), Buffer.from('PK\x03\x04truncated-half-zip'));

    // Backup from a newer version (version: 2).
    const v2Manifest = {
      format: 'alexandria-archive-backup',
      version: 2,
      createdAt: '2026-06-15T15:30:00.000Z',
      archiveName: 'FutureArchive',
      computer: 'NewBox',
      counts: { works: 0, manuscripts: 0, annotations: 0, memories: 0, summons: 0, files: 0 },
      files: [],
    };
    const v2Name = 'alexandria-backup-future-a1b2c3-2026-06-15-153000.zip';
    const v2Path = path.join(backups, v2Name);
    await fs.writeFile(v2Path, makeMinimalZip([['backup-manifest.json', JSON.stringify(v2Manifest)]]));

    // Own library listing: valid own backup is FIRST, v2 is listed with needsNewerApp, cut-off own is LAST (whole: false).
    const ownList = await listBackups(backups, { archiveDir: lib, includeOthers: true });
    assert.equal(ownList[0].filename, goodOwn.filename, 'valid own backup must come first, ahead of newer cut-off own');
    assert.equal(ownList[0].whole, true);
    const v2Entry = ownList.find((b) => b.filename === v2Name);
    assert.ok(v2Entry && v2Entry.needsNewerApp === true && v2Entry.library === 'FutureArchive' && v2Entry.computer === 'NewBox');
    const cutEntry = ownList.find((b) => b.filename === cutOffName);
    assert.ok(cutEntry && cutEntry.whole === false, 'cut-off own backup marked whole: false');
    assert.equal(ownList[ownList.length - 1].filename, cutOffName, 'cut-off own backup sorted last');

    // Another library ALSO sees the v2 backup (never looks empty).
    const otherList = await listBackups(backups, { archiveDir: otherLib, includeOthers: true });
    assert.ok(otherList.some((b) => b.filename === v2Name && b.needsNewerApp === true), 'other library sees v2 backup');
    assert.equal(otherList.some((b) => b.filename === cutOffName), false, 'other library hides cut-off zip');

    // Restoring v2 fails with plain message and touches nothing.
    const untouched = path.join(root, 'UntouchedV2');
    await assert.rejects(
      () => restoreArchiveBackup(untouched, v2Path),
      /newer version of Alexandria/i
    );
    assert.equal((await isDirEmptyOrMissing(untouched)).exists, false, 'v2 restore rejection touches nothing');

    // In Settings -> Backup UI: "Last backup" uses goodOwn's date (NOT the cut-off one), and v2 says Needs a newer Alexandria.
    await updateBackupSettings(lib, { folder: backups, enabled: false });
    const goodTime = new Date('2026-06-14T10:00:00Z');
    const cutTime = new Date('2026-06-16T12:00:00Z');
    await fs.utimes(goodOwn.path, goodTime, goodTime);
    await fs.utimes(path.join(backups, cutOffName), cutTime, cutTime);

    const token = 'test-token-backup-cutoff-0123456789abcde';
    const srv = await startServer({ archiveDir: lib, port: 0, token });
    const baseUrl = `http://${srv.host}:${srv.port}`;
    const browser = await launchBrowser();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, { token, baseUrl });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/ui/index.html?theme=mordant&nohint#settings/backup`, { timeout: 30000 });
      await page.waitForSelector('.back-row');
      const lastWhen = await page.textContent('.back-when');
      assert.match(lastWhen || '', /14 June/i, `Last backup should show valid backup time, got: ${lastWhen}`);
      assert.doesNotMatch(lastWhen || '', /16 June/i, 'cut-off backup must not set Last backup time');

      const v2Row = page.locator(`.back-row[title="${v2Name}"]`);
      assert.equal(await v2Row.count(), 1);
      assert.match((await v2Row.textContent()) || '', /Needs a newer Alexandria/i);
      await v2Row.click();
      await page.waitForSelector('.back-open');
      assert.match((await page.textContent('.back-holds')) || '', /newer version of Alexandria/i);
      assert.equal(await page.isDisabled('.back-open button:has-text("Restore")'), true);
      await ctx.close();
    } finally {
      await browser.close();
      await srv.close();
      closeAllNoteIndexes();
      closeAllArchiveIndexes();
    }
  });

  await runner.check('listBackups skips opening online-only zips and caps manifest peeks to shown entries', async () => {
    const lib = path.join(root, 'CloudListLib');
    const backups = path.join(root, 'CloudListBackups');
    await ensureArchiveLayout(lib);
    await fs.mkdir(path.join(lib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(backups, { recursive: true });
    await fs.writeFile(path.join(lib, 'memory', 'notes', 'Note.md'), 'Cloud test.\n');

    const baseZip = await createArchiveBackup(lib, { destDir: backups, now: new Date('2026-06-01T10:00:00Z') });
    const rawZip = await fs.readFile(baseZip.path);
    await fs.rm(baseZip.path);

    // Put 25 timestamped backup zips in the folder.
    for (let i = 1; i <= 25; i++) {
      const day = String(i).padStart(2, '0');
      await fs.writeFile(path.join(backups, `alexandria-backup-other-abcdef-2026-05-${day}-120000.zip`), rawZip);
    }

    const origOpen = fs.open;
    let openedCount = 0;
    fs.open = async function countedOpen(p, ...args) {
      if (String(p).endsWith('.zip')) openedCount += 1;
      return origOpen.call(this, p, ...args);
    };
    try {
      // 1. All online-only: 0 zips opened, all 25 still listed newest-first!
      openedCount = 0;
      const onlineList = await listBackups(backups, {
        archiveDir: lib,
        includeOthers: true,
        isOnlineOnly: () => true,
      });
      assert.equal(onlineList.length, 25);
      assert.equal(openedCount, 0, 'online-only zips must never be opened while listing');
      assert.equal(onlineList[0].date, '2026-05-25');
      assert.equal(onlineList[0].onlineOnly, true);

      // 2. Local folder with maxPeek: 5 opens at most 5 zips while listing all 25.
      openedCount = 0;
      const cappedList = await listBackups(backups, {
        archiveDir: lib,
        includeOthers: true,
        maxPeek: 5,
      });
      assert.equal(cappedList.length, 25);
      assert.ok(openedCount <= 5, `expected at most 5 zips opened with maxPeek=5, got ${openedCount}`);
      assert.equal(cappedList[0].date, '2026-05-25');

      // 3. Stalled manifest peek times out within peekTimeoutMs and lists entry without blocking.
      const slowFile = path.join(backups, 'alexandria-backup-slow-998877-2026-05-26-120000.zip');
      await fs.writeFile(slowFile, rawZip);
      fs.open = async function stalledOpen(p, ...args) {
        if (String(p) === slowFile) {
          await new Promise((r) => setTimeout(r, 400));
        }
        return origOpen.call(this, p, ...args);
      };
      const t0 = Date.now();
      const timedList = await listBackups(backups, {
        archiveDir: lib,
        includeOthers: true,
        maxPeek: 2,
        peekTimeoutMs: 60,
      });
      const elapsed = Date.now() - t0;
      assert.ok(elapsed < 350, `timed-out peek must not block listing (took ${elapsed}ms)`);
      const slowEntry = timedList.find((b) => b.filename === path.basename(slowFile));
      assert.ok(slowEntry && slowEntry.onlineOnly === true, 'timed-out backup stays listed as onlineOnly');
    } finally {
      fs.open = origOpen;
    }
  });

  await runner.check('folder names with shell metacharacters are listed and restored without running any command', async () => {
    const srcLib = path.join(root, 'OddFolderSrc');
    const dstLib = path.join(root, 'OddFolderDst');
    const sentinelName = `alex-odd-sentinel-${process.pid}.txt`;
    const sentinelCandidates = [
      path.join(process.cwd(), sentinelName),
      path.join(root, sentinelName),
    ];
    const oddSegment = process.platform === 'win32'
      ? `Backups $(Set-Content '${sentinelName}' 'ran') \` ; & 'q'`
      : `Backups $(touch "${sentinelName}") \` ; & 'q' "d"`;
    const oddBackups = path.join(root, 'Dropbox', oddSegment);
    sentinelCandidates.push(path.join(oddBackups, sentinelName));
    await ensureArchiveLayout(srcLib);
    await fs.mkdir(path.join(srcLib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(oddBackups, { recursive: true });
    await fs.writeFile(path.join(srcLib, 'memory', 'notes', 'Safe.md'), 'Shell-safe backup.\n');

    const created = await createArchiveBackup(srcLib, {
      destDir: oddBackups,
      now: new Date('2026-06-15T12:00:00Z'),
      computer: 'OddDesk',
    });

    const found = await listBackups(oddBackups, { archiveDir: dstLib, includeOthers: true });
    assert.equal(found.length, 1);
    assert.equal(found[0].filename, created.filename);
    assert.equal(found[0].library, 'OddFolderSrc');
    assert.equal(found[0].computer, 'OddDesk');

    const restored = await restoreArchiveBackup(dstLib, found[0].path, { requireEmpty: true });
    assert.equal(restored.ok, true);
    assert.equal(await fs.readFile(path.join(dstLib, 'memory', 'notes', 'Safe.md'), 'utf8'), 'Shell-safe backup.\n');
    for (const s of sentinelCandidates) {
      await assert.rejects(() => fs.access(s), 'no shell command may ever execute from a folder name');
    }
  });

  await runner.check('many own backups do not starve peeking another library; own newer-version-only backup sets Last backup', async () => {
    const ownLib = path.join(root, 'ManyOwnLib');
    const otherLib = path.join(root, 'OtherStarvedLib');
    const backups = path.join(root, 'ManyOwnBackups');
    await ensureArchiveLayout(ownLib);
    await ensureArchiveLayout(otherLib);
    await fs.mkdir(path.join(ownLib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(path.join(otherLib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(backups, { recursive: true });
    await fs.writeFile(path.join(ownLib, 'memory', 'notes', 'Own.md'), 'Own.\n');
    await fs.writeFile(path.join(otherLib, 'memory', 'notes', 'Other.md'), 'Other.\n');

    const ownSample = await createArchiveBackup(ownLib, {
      destDir: backups,
      now: new Date('2026-06-01T10:00:00Z'),
      computer: 'OwnDesk',
    });
    const ownRaw = await fs.readFile(ownSample.path);
    const ownTag = ownSample.archiveId;
    await fs.rm(ownSample.path);
    for (let i = 1; i <= 22; i++) {
      const day = String(i).padStart(2, '0');
      await fs.writeFile(path.join(backups, `alexandria-backup-${ownTag}-2026-05-${day}-120000.zip`), ownRaw);
    }

    const otherZip = await createArchiveBackup(otherLib, {
      destDir: backups,
      now: new Date('2026-05-01T08:00:00Z'),
      computer: 'OtherDesk-Real',
    });

    const listed = await listBackups(backups, { archiveDir: ownLib, includeOthers: true });
    const otherEntry = listed.find((b) => b.filename === otherZip.filename);
    assert.ok(otherEntry, 'other library backup must be listed');
    assert.equal(otherEntry.library, 'OtherStarvedLib', 'other library backup gets real manifest library name');
    assert.equal(otherEntry.computer, 'OtherDesk-Real', 'other library backup gets real manifest computer name');

    // Settings -> Backup: when own library only has a newer-version backup, Last backup does not say "Never".
    const newerOnlyLib = path.join(root, 'OwnNewerOnlyLib');
    const newerOnlyBackups = path.join(root, 'OwnNewerOnlyBackups');
    await ensureArchiveLayout(newerOnlyLib);
    await fs.mkdir(path.join(newerOnlyLib, 'memory', 'notes'), { recursive: true });
    await fs.mkdir(newerOnlyBackups, { recursive: true });
    await fs.writeFile(path.join(newerOnlyLib, 'memory', 'notes', 'A.md'), 'A.\n');
    const seedOwn = await createArchiveBackup(newerOnlyLib, { destDir: newerOnlyBackups, now: new Date('2026-06-10T10:00:00Z') });
    const newerTag = seedOwn.archiveId;
    await fs.rm(seedOwn.path);
    const ownV2Name = `alexandria-backup-${newerTag}-2026-06-15-153000.zip`;
    await fs.writeFile(
      path.join(newerOnlyBackups, ownV2Name),
      makeMinimalZip([['backup-manifest.json', JSON.stringify({
        format: 'alexandria-archive-backup',
        version: 2,
        createdAt: '2026-06-15T15:30:00.000Z',
        archiveName: 'OwnNewerOnlyLib',
        computer: 'FutureDesk',
        counts: { works: 0, manuscripts: 0, annotations: 0, memories: 0, summons: 0, files: 0 },
        files: [],
      })]])
    );
    await updateBackupSettings(newerOnlyLib, { folder: newerOnlyBackups, enabled: false });

    const token = 'test-token-backup-ownv2-0123456789abcde';
    const srv = await startServer({ archiveDir: newerOnlyLib, port: 0, token });
    const baseUrl = `http://${srv.host}:${srv.port}`;
    const browser = await launchBrowser();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, { token, baseUrl });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/ui/index.html?theme=mordant&nohint#settings/backup`, { timeout: 30000 });
      await page.waitForSelector('.back-row');
      const lastWhen = await page.textContent('.back-when');
      assert.match(lastWhen || '', /15 June/i, `own newer-version backup should set Last backup, got: ${lastWhen}`);
      assert.doesNotMatch(lastWhen || '', /Never/i);
      await ctx.close();
    } finally {
      await browser.close();
      await srv.close();
      closeAllNoteIndexes();
      closeAllArchiveIndexes();
    }
  });
} finally {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
