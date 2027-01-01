#!/usr/bin/env node
// Notes: what a walk found —
// 1. Two windows: renaming a folder in one window updates the other window's side list (or steps up if gone)
//    instead of leaving it stuck on "No notes in this folder".
// 2. Two versions > Keep this says where the other version lives (.trash folder) and offers Undo right there.
// 3. Restoring a trashed folder beside an empty folder of its old name fills the empty one instead of creating "<Name> 2".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  createFolder,
  createNote,
  getNotesTree,
  listTrash,
  moveNoteOrFolder,
  restoreTrash,
  trashPath,
} from '../server/notes/store.mjs';
import {
  reconcileSyncArchive,
  resolveSyncConflict,
  undoSyncConflictResolution,
} from '../server/sync/engine.mjs';
import { closeAllArchiveIndexes } from '../server/index-db.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  const dir = srv.archiveDir;

  // Seed notes for all three checks.
  await createNote(dir, { path: 'Characters/Alice.md', content: '# Alice\n\nBy the quay.\n' });
  await createNote(dir, { path: 'Characters/Bob.md', content: '# Bob\n\nBy the pier.\n' });
  await createNote(dir, { path: 'KeepParent/Sibling.md', content: '# Sibling\n\nStays in parent.\n' });
  await createNote(dir, { path: 'KeepParent/GoneFolder/Sub.md', content: '# Sub\n\nTemporary.\n' });
  closeAllNoteIndexes();
  closeAllArchiveIndexes();

  const barDir = path.join(dir, 'memory', 'notes', 'Bar');
  fs.mkdirSync(barDir, { recursive: true });
  const COPY = 'sync-conflict-20261221-214205-LAPTOP7';
  const mine = 'Nine feet at the post.\n';
  const theirs = 'Seven feet at the post.\n';
  fs.writeFileSync(path.join(barDir, 'Two.md'), mine);
  fs.writeFileSync(path.join(barDir, `Two.${COPY}.md`), theirs);

  browser = await launchBrowser();

  await runner.check('two windows: renaming a folder in one window moves the side list in the other, and trashing steps up', async () => {
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx1, srv);
    await authenticateContext(ctx2, srv);
    const win1 = await ctx1.newPage();
    const win2 = await ctx2.newPage();
    win1.setDefaultTimeout(15000);
    win2.setDefaultTimeout(15000);
    win1.on('pageerror', (e) => errors.push(`win1: ${e.message}`));
    win2.on('pageerror', (e) => errors.push(`win2: ${e.message}`));

    try {
      await win1.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory`);
      await win1.waitForSelector('.nc-dir[data-id="Characters"]');

      // Window 2 opens a note inside Characters; its side list shows Characters and Alice.
      await win2.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory/n/Characters/Alice.md`);
      await win2.waitForSelector('.nc-pane[data-folder="Characters"] .nc-note[data-id="Characters/Alice.md"]');

      // Window 1 renames Characters -> People via the API as the other window does.
      const res = await win1.evaluate(async () => {
        const { api } = await import('/ui/js/archive.js');
        return api('POST', '/api/notes/move', { from: 'Characters', to: 'People', updateLinks: true });
      });
      assert.equal(res.moved?.to, 'People');

      // Window 2's open note follows to People/Alice.md AND its side list follows to People (never "No notes in this folder").
      await win2.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/People/Alice.md', { timeout: 10000 });
      await win2.waitForSelector('.nc-pane[data-folder="People"] .nc-note[data-id="People/Alice.md"]', { timeout: 10000 });
      assert.equal(await win2.locator('.nc-empty-folder').count(), 0, 'side list must not show No notes in this folder');

      // Window 2 opens KeepParent/GoneFolder; Window 1 trashes GoneFolder -> Window 2 steps up to KeepParent.
      await win2.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory/f/KeepParent/GoneFolder`);
      await win2.waitForSelector('.nc-pane[data-folder="KeepParent/GoneFolder"]');
      await win1.evaluate(async () => {
        const { api } = await import('/ui/js/archive.js');
        return api('DELETE', '/api/notes/file?path=' + encodeURIComponent('KeepParent/GoneFolder'));
      });
      await win2.waitForSelector('.nc-pane[data-folder="KeepParent"] .nc-note[data-id="KeepParent/Sibling.md"]', { timeout: 10000 });
      assert.equal(await win2.locator('.nc-empty-folder').count(), 0, 'stepped up cleanly from vanished folder');
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });

  await runner.check('Two versions > Keep this says where the other version is (.trash folder) and Undo brings both back', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(`versions: ${e.message}`));

    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory/n/Bar/Two.md`);
      await page.waitForSelector('a#two');
      await page.click('a#two');
      await page.waitForSelector('.tw-fork');

      // Keep the other version (theirs).
      await page.locator('.tw-keep').nth(1).click();
      await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Bar/Two.md');
      assert.equal(fs.readFileSync(path.join(barDir, 'Two.md'), 'utf8'), theirs);
      assert.equal(fs.existsSync(path.join(barDir, `Two.${COPY}.md`)), false);

      // Toast names the archive's .trash folder and offers Undo right there.
      await page.waitForSelector('#toast button');
      const toastText = await page.textContent('#toast');
      assert.match(toastText || '', /\.trash folder/i, `toast should say where it is: ${toastText}`);
      assert.match(toastText || '', /Undo/, `toast should offer Undo: ${toastText}`);

      // Click Undo -> both versions come back on disk and in the Two versions view.
      await page.click('#toast button');
      await page.waitForSelector('.tw-fork', { timeout: 10000 });
      assert.equal(fs.readFileSync(path.join(barDir, 'Two.md'), 'utf8'), mine, 'original version restored');
      assert.equal(fs.readFileSync(path.join(barDir, `Two.${COPY}.md`), 'utf8'), theirs, 'conflict copy restored');

      // Put together by hand, Keep this, then Undo -> hand-written merged words are preserved in
      // archive .trash AND in Notes > Trash under the note's name and can be brought back!
      const mergedWords = 'Nine feet at the post, joined by hand with lantern light.\n';
      await page.click('.tw-go');
      await page.waitForSelector('.tw-hand');
      await page.fill('.tw-hand', mergedWords);
      await page.click('.tw-head button.main');
      await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Bar/Two.md');
      assert.equal(fs.readFileSync(path.join(barDir, 'Two.md'), 'utf8'), mergedWords);
      await page.waitForSelector('#toast button');
      await page.click('#toast button');
      await page.waitForSelector('.tw-fork', { timeout: 10000 });
      assert.equal(fs.readFileSync(path.join(barDir, 'Two.md'), 'utf8'), mine, 'original version back after Undo');
      assert.equal(fs.readFileSync(path.join(barDir, `Two.${COPY}.md`), 'utf8'), theirs, 'other version back after Undo');

      const trashAfterUndo = await listTrash(dir);
      const savedMerged = trashAfterUndo.items.find((it) => it.originalPath === 'Bar/Two.md');
      assert.ok(savedMerged, 'hand-merged note is listed in Notes > Trash under its own name');
      const broughtBack = await restoreTrash(dir, savedMerged.id);
      assert.equal(
        fs.readFileSync(path.join(dir, 'memory', 'notes', ...broughtBack.restored.path.split('/')), 'utf8'),
        mergedWords,
        'hand-merged words come back intact from Notes > Trash'
      );
      fs.rmSync(path.join(dir, 'memory', 'notes', ...broughtBack.restored.path.split('/')), { force: true });

      // Settling again and then editing the file makes Undo refuse with 409 instead of overwriting later edits.
      const keepRes = await page.evaluate(async () => {
        const { api } = await import('/ui/js/archive.js');
        const list = await api('GET', '/api/sync/conflicts');
        const c = list.conflicts.find((x) => x.relPath.endsWith('/Two.md'));
        return api('POST', `/api/sync/conflicts/${encodeURIComponent(c.id)}/resolve`, { choice: 'keep-current' });
      });
      assert.ok(keepRes.undoId, 'resolve returns undoId');
      fs.writeFileSync(path.join(barDir, 'Two.md'), mine + 'Written afterwards.\n');
      const undoStatus = await page.evaluate(async (undoId) => {
        const r = await fetch('/api/sync/conflicts/undo', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(window.AX?.token ? { 'X-Alexandria-Token': window.AX.token } : {}),
          },
          body: JSON.stringify({ undoId }),
        });
        return r.status;
      }, keepRes.undoId);
      assert.equal(undoStatus, 409, 'undo refuses when page changed since settling');
      assert.equal(fs.readFileSync(path.join(barDir, 'Two.md'), 'utf8'), mine + 'Written afterwards.\n');
    } finally {
      await ctx.close();
    }
  });

  await runner.check('restoring a trashed folder beside an empty folder of its old name fills it; non-empty still gets a numbered name', async () => {
    await createNote(dir, { path: 'Cast/Elena.md', content: '# Elena\n\nFirst.\n' });
    await createNote(dir, { path: 'Cast/Marco.md', content: '# Marco\n\nSecond.\n' });

    const { trashed } = await trashPath(dir, 'Cast');
    assert.equal(trashed.isDir, true);

    // Create an EMPTY folder of its old name.
    await createFolder(dir, 'Cast');
    const restored = await restoreTrash(dir, trashed.id);
    assert.equal(restored.restored.path, 'Cast', 'fills the empty folder instead of Cast 2');
    assert.equal(fs.existsSync(path.join(dir, 'memory', 'notes', 'Cast 2')), false, 'no Cast 2 created');
    assert.equal(fs.readFileSync(path.join(dir, 'memory', 'notes', 'Cast', 'Elena.md'), 'utf8'), '# Elena\n\nFirst.\n');
    assert.equal(fs.readFileSync(path.join(dir, 'memory', 'notes', 'Cast', 'Marco.md'), 'utf8'), '# Marco\n\nSecond.\n');

    // Now trash Cast again, create a NON-EMPTY Cast folder, and restore -> safely comes back as "Cast 2".
    const { trashed: trashed2 } = await trashPath(dir, 'Cast');
    await createNote(dir, { path: 'Cast/Newcomer.md', content: '# Newcomer\n\nStay intact.\n' });
    const restored2 = await restoreTrash(dir, trashed2.id);
    assert.equal(restored2.restored.path, 'Cast 2', 'non-empty folder stays untouched and trashed folder gets Cast 2');
    assert.equal(fs.readFileSync(path.join(dir, 'memory', 'notes', 'Cast', 'Newcomer.md'), 'utf8'), '# Newcomer\n\nStay intact.\n');
    assert.equal(fs.readFileSync(path.join(dir, 'memory', 'notes', 'Cast 2', 'Elena.md'), 'utf8'), '# Elena\n\nFirst.\n');

    const leftTrash = await listTrash(dir);
    assert.equal(leftTrash.items.some((it) => it.id === trashed2.id), false);

    // A folder holding only desktop.ini / .DS_Store still counts as empty and is filled on restore.
    await createNote(dir, { path: 'HarbourMeta/Pier.md', content: '# Pier\n\nQuiet.\n' });
    const { trashed: trashedMeta } = await trashPath(dir, 'HarbourMeta');
    await createFolder(dir, 'HarbourMeta');
    fs.writeFileSync(path.join(dir, 'memory', 'notes', 'HarbourMeta', 'desktop.ini'), '[.ShellClassInfo]\n');
    fs.writeFileSync(path.join(dir, 'memory', 'notes', 'HarbourMeta', '.DS_Store'), 'junk');
    const restoredMeta = await restoreTrash(dir, trashedMeta.id);
    assert.equal(restoredMeta.restored.path, 'HarbourMeta', 'folder with only desktop.ini/.DS_Store is filled');
    assert.equal(fs.existsSync(path.join(dir, 'memory', 'notes', 'HarbourMeta 2')), false);
    assert.equal(fs.readFileSync(path.join(dir, 'memory', 'notes', 'HarbourMeta', 'Pier.md'), 'utf8'), '# Pier\n\nQuiet.\n');
    const aside = fs.readdirSync(path.join(dir, '.trash')).map((f) => path.join(dir, '.trash', f))
      .filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8'));
    assert.ok(aside.includes('[.ShellClassInfo]\n') && aside.includes('junk'), 'desktop.ini and .DS_Store are kept in .trash');
  });

  await runner.check('Undo keeps hand-merged git-markers and .jsonl results in .trash; reused folder name follows latest move', async () => {
    // 1. Git-markers file settled with save-merged -> Undo keeps merged words in .trash/.
    const gitNoteAbs = path.join(dir, 'memory', 'notes', 'GitMerge.md');
    fs.writeFileSync(
      gitNoteAbs,
      '<<<<<<< HEAD\nNorth lantern.\n=======\nSouth lantern.\n>>>>>>> other\n',
    );
    const gitScan = await reconcileSyncArchive(dir, { autoMerge: false, cleanCache: false, force: true });
    const gitConf = gitScan.conflicts.find((c) => c.relPath === 'memory/notes/GitMerge.md');
    assert.ok(gitConf, 'git-markers conflict detected');
    const gitHand = 'North and south lanterns joined.\n';
    const gitRes = await resolveSyncConflict(dir, gitConf.id, { choice: 'save-merged', mergedText: gitHand });
    assert.ok(gitRes.undoId);
    const gitUndo = await undoSyncConflictResolution(dir, gitRes.undoId);
    assert.ok(gitUndo.keptMergedTrash, 'git-markers merged words copied to .trash');
    assert.equal(fs.readFileSync(path.join(dir, ...gitUndo.keptMergedTrash.split('/')), 'utf8'), gitHand);
    assert.ok(gitUndo.keptMergedNoteTrashId, 'git-markers merged note also listed in Notes > Trash');

    // 2. .jsonl record conflict settled with save-merged -> Undo keeps merged JSONL in .trash/.
    const annDir = path.join(dir, 'books', 'w-undo', 'annotations');
    fs.mkdirSync(annDir, { recursive: true });
    const annPath = path.join(annDir, 'marks.jsonl');
    const annCopy = path.join(annDir, `marks.${COPY}.jsonl`);
    fs.writeFileSync(annPath, JSON.stringify({ id: 'm1', quote: 'tide', note: 'mine' }) + '\n');
    fs.writeFileSync(annCopy, JSON.stringify({ id: 'm1', quote: 'tide', note: 'theirs' }) + '\n');
    const jsonlScan = await reconcileSyncArchive(dir, { autoMerge: false, cleanCache: false, force: true });
    const jsonlConf = jsonlScan.conflicts.find((c) => c.relPath === 'books/w-undo/annotations/marks.jsonl');
    assert.ok(jsonlConf, '.jsonl conflict detected');
    const mergedJsonl = JSON.stringify({ id: 'm1', quote: 'tide', note: 'merged-by-hand' }) + '\n';
    const jsonlRes = await resolveSyncConflict(dir, jsonlConf.id, { choice: 'save-merged', mergedText: mergedJsonl });
    assert.ok(jsonlRes.undoId);
    const jsonlUndo = await undoSyncConflictResolution(dir, jsonlRes.undoId);
    assert.ok(jsonlUndo.keptMergedTrash, '.jsonl merged result copied to .trash');
    assert.equal(fs.readFileSync(path.join(dir, ...jsonlUndo.keptMergedTrash.split('/')), 'utf8'), mergedJsonl);

    // 3. Reused folder name: rename A -> B, make new A, rename A -> C -> tree for A answers movedTo: "C", not "B".
    await createNote(dir, { path: 'ReuseA/One.md', content: 'One.\n' });
    await moveNoteOrFolder(dir, 'ReuseA', 'ReuseB');
    await createNote(dir, { path: 'ReuseA/Two.md', content: 'Two.\n' });
    await moveNoteOrFolder(dir, 'ReuseA', 'ReuseC');
    const tree = await getNotesTree(dir, { folder: 'ReuseA' });
    assert.equal(tree.movedTo, 'ReuseC', `expected latest move ReuseC, got: ${tree.movedTo}`);
  });

  await runner.check('no errors on any page', () => {
    assert.deepEqual(errors, []);
  });
} finally {
  if (browser) await browser.close();
  closeAllNoteIndexes();
  closeAllArchiveIndexes();
  if (srv) await srv.stop();
}

process.exit(runner.finish() ? 1 : 0);
