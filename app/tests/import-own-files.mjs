#!/usr/bin/env node
// What an archive has written down of files is taken up again only for its own: imports that wait, the folder for
// backups, and the trash of the notes. What you chose yourself from elsewhere goes on after a restart.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { getBackupSettings, updateBackupSettings } from '../server/export/backup.mjs';
import { closeImportQueue, getImportQueue } from '../server/import/queue.mjs';
import { createNote, listTrash, restoreTrash, trashPath } from '../server/notes/store.mjs';
import { createRunner } from './ui-harness.mjs';

const { check, finish } = createRunner();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-own-files-'));
const book = (title) => `# ${title}\n\nThe ${title} was painted white again in the spring, and nobody knew by whom.\n`;
const put = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); return file; };
const there = (file) => fs.stat(file).then(() => true, () => false);
const settled = async (queue) => {
  for (const end = Date.now() + 20000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const { items } = await queue.list();
    if (items.every((i) => i.state !== 'waiting' && i.state !== 'reading')) return Object.fromEntries(items.map((i) => [i.id, i]));
  }
  throw new Error('The queue does not come to its end');
};
/** An archive whose queue holds these items, opened. */
async function opened(name, items) {
  const dir = path.join(root, name);
  await put(path.join(dir, '.alexandria', 'import-queue.json'), JSON.stringify({ version: 1, items: items(dir).map((i) => ({ state: 'waiting', mode: 'normal', collections: [], ...i })) }));
  const queue = getImportQueue(dir), did = await settled(queue);
  await queue.saveChain;
  closeImportQueue(dir);
  return { dir, did, books: (await fs.readdir(path.join(dir, 'books')).catch(() => [])).filter((n) => n.startsWith('w-')).sort() };
}

try {
  await check('a waiting import is read from the archive, and a file elsewhere stays as it is', async () => {
    const kept = await put(path.join(root, 'elsewhere', 'gate.md'), book('Gate')), other = await put(path.join(root, 'elsewhere', 'fence.md'), book('Fence'));
    await put(path.join(root, 'one', 'inbox', 'pier.md'), book('Pier'));
    await put(path.join(root, 'one', '.alexandria', 'import-staging', 'imp-4.md'), book('Lantern'));
    const { did, books, dir } = await opened('one', () => [
      { id: 'imp-1', filename: 'gate.md', stagedPath: kept },
      { id: 'imp-2', filename: 'fence.md', sourcePath: other, sourceDir: path.dirname(other) },
      { id: 'imp-3', filename: 'pier.md', sourcePath: 'inbox/pier.md', sourceDir: 'inbox' },
      { id: 'imp-4', filename: 'lantern.md', stagedPath: '.alexandria/import-staging/imp-4.md' },
      { id: 'imp-5', filename: 'gate.md', stagedPath: '../elsewhere/gate.md' },
      { id: 'imp-6', filename: 'fence.md', sourcePath: other, seal: 'a'.repeat(64) },
      { id: 'imp-7', filename: 'pier.md', stagedPath: 'inbox/pier.md' },
    ]);
    assert.deepEqual(books, ['w-lantern', 'w-pier']);
    assert.deepEqual(Object.values(did).map((i) => i.state), ['failed', 'failed', 'done', 'done', 'failed', 'failed', 'failed']);
    assert.match(did['imp-2'].error, /not in your archive/);
    assert.equal(await fs.readFile(kept, 'utf8'), book('Gate'));
    assert.ok(await there(other) && await there(path.join(dir, 'inbox', 'pier.md')), 'nothing but the held upload is removed');
    assert.ok(!(await there(path.join(dir, '.alexandria', 'import-staging', 'imp-4.md'))), 'the held upload is done with');
  });

  await check('a link on the disk does not lead a waiting import out of the archive', async () => {
    const page = await put(path.join(root, 'elsewhere', 'stile.md'), book('Stile')), dir = path.join(root, 'two');
    await fs.mkdir(path.join(dir, '.alexandria', 'import-staging'), { recursive: true });
    try {
      await fs.symlink(page, path.join(dir, 'stile.md'));
      await fs.symlink(page, path.join(dir, '.alexandria', 'import-staging', 'imp-2.md'));
    } catch (err) { if (err.code === 'EPERM') return; throw err; } // Windows lets not everybody make one
    const { books } = await opened('two', () => [{ id: 'imp-1', filename: 'stile.md', sourcePath: 'stile.md' }, { id: 'imp-2', filename: 'stile.md', stagedPath: '.alexandria/import-staging/imp-2.md' }]);
    assert.deepEqual(books, []);
    assert.equal(await fs.readFile(page, 'utf8'), book('Stile'));
  });

  await check('nor does a folder that is a link, and what lies there stays', async () => {
    const away = path.join(root, 'attic'), dir = path.join(root, 'seven');
    const page = await put(path.join(away, 'imp-1.md'), book('Attic')), beside = await put(path.join(away, 'letter.md'), book('Letter'));
    await fs.mkdir(path.join(dir, '.alexandria'), { recursive: true });
    await fs.mkdir(path.join(dir, 'trash', 'notes'), { recursive: true });
    await fs.symlink(away, path.join(dir, '.alexandria', 'import-staging'), 'junction');
    await fs.symlink(away, path.join(dir, 'trash', 'notes', 'tr-1'), 'junction');
    await put(path.join(dir, 'trash', 'notes', 'manifest.jsonl'), JSON.stringify({ id: 'tr-1', originalPath: 'Letter.md', trashRelPath: 'tr-1/letter.md', isDir: false }) + '\n');
    const { books } = await opened('seven', () => [{ id: 'imp-1', filename: 'attic.md', stagedPath: '.alexandria/import-staging/imp-1.md' }]);
    assert.deepEqual(books, []);
    assert.deepEqual((await listTrash(dir)).items, []);
    await assert.rejects(restoreTrash(dir, 'tr-1'), (e) => e.statusCode === 404);
    assert.ok(await there(page) && await there(beside));
  });

  await check('nor a link further in; and every line of the list stays when a note is thrown away', async () => {
    const away = path.join(root, 'loft'), dir = path.join(root, 'nine'), at = (...p) => path.join(dir, 'trash', 'notes', ...p), list = at('manifest.jsonl');
    const page = await put(path.join(away, 'a.md'), book('Loft'));
    for (const id of ['tr-1', 'tr-2']) await fs.mkdir(at(id), { recursive: true });
    await fs.symlink(away, at('tr-1', 'sub'), 'junction');
    await fs.symlink(away, at('tr-2', 'Folder'), 'junction');
    await put(list, [{ id: 'tr-1', originalPath: 'a.md', trashRelPath: 'tr-1/sub/a.md', isDir: false }, { id: 'tr-2', originalPath: 'Folder', trashRelPath: 'tr-2/Folder', isDir: true }].map((l) => JSON.stringify(l) + '\n').join(''));
    await createNote(dir, { path: 'Own.md', content: 'Mine.\n' });
    await trashPath(dir, 'Own.md');
    assert.deepEqual((await listTrash(dir)).items.map((i) => i.originalPath), ['Own.md']);
    for (const id of ['tr-1', 'tr-2']) await assert.rejects(restoreTrash(dir, id), (e) => e.statusCode === 404);
    assert.equal((await fs.readFile(list, 'utf8')).trim().split('\n').length, 3);
    assert.ok(await there(page));
  });

  await check('a trash and a queue that you keep on another disk work as before', async () => {
    const disk = path.join(root, 'disk'), dir = path.join(root, 'ten');
    await put(path.join(disk, 'app', 'import-staging', 'imp-1.md'), book('Quay'));
    await fs.mkdir(path.join(disk, 'trash'), { recursive: true });
    await fs.mkdir(dir, { recursive: true });
    await fs.symlink(path.join(disk, 'app'), path.join(dir, '.alexandria'), 'junction');
    await fs.symlink(path.join(disk, 'trash'), path.join(dir, 'trash'), 'junction');
    const { books } = await opened('ten', () => [{ id: 'imp-1', filename: 'quay.md', stagedPath: '.alexandria/import-staging/imp-1.md' }]);
    assert.deepEqual(books, ['w-quay']);
    for (const n of ['One', 'Two']) { await createNote(dir, { path: `${n}.md`, content: `${n}.\n` }); await trashPath(dir, `${n}.md`); }
    const { items } = await listTrash(dir);
    assert.deepEqual(items.map((i) => i.originalPath), ['Two.md', 'One.md']);
    await restoreTrash(dir, items[1].id);
    assert.match(await fs.readFile(path.join(dir, 'memory', 'notes', 'One.md'), 'utf8'), /One/);
  });

  await check('a book that came before the app was closed is not called missing', async () => {
    const dir = path.join(root, 'eight'), file = await put(path.join(root, 'elsewhere', 'barn.md'), book('Barn'));
    await put(path.join(dir, 'books', 'w-barn', 'meta.json'), JSON.stringify({ id: 'w-barn', title: 'Barn', author: 'Unknown', importQueueId: 'imp-1' }));
    const { did } = await opened('eight', () => [{ id: 'imp-1', filename: 'barn.md', state: 'reading', sourcePath: file }]);
    assert.equal(did['imp-1'].state, 'done', did['imp-1'].error);
  });

  await check('a folder that you chose goes on being read after a restart, for this archive only', async () => {
    const folder = path.join(root, 'yours'), dir = path.join(root, 'three'), file = path.join(dir, '.alexandria', 'import-queue.json');
    for (const n of ['Mill', 'Weir', 'Ford']) await put(path.join(folder, `${n}.md`), book(n));
    const queue = getImportQueue(dir); // the archive is new
    queue._kickWorker = () => {}; // the app is closed before the first is read
    await queue.enqueueFolder(folder, { allowOutsideArchive: true });
    await queue.saveChain;
    closeImportQueue(dir);
    const waiting = await fs.readFile(file, 'utf8');
    assert.equal(JSON.parse(waiting).items.length, 3);
    const did = await settled(getImportQueue(dir));
    assert.deepEqual(Object.values(did).map((i) => i.state), ['done', 'done', 'done'], JSON.stringify(did));
    closeImportQueue(dir);
    const copy = await opened('four', () => JSON.parse(waiting).items);
    assert.deepEqual(copy.books, []);
  });

  await check('the folder for backups is one on this computer, also as it was written down', async () => {
    const dir = path.join(root, 'five'), own = path.join(root, 'backups');
    await fs.mkdir(dir, { recursive: true });
    await updateBackupSettings(dir, { enabled: true, folder: own });
    assert.equal((await getBackupSettings(dir)).folder, own);
    for (const folder of ['\\\\tower\\share', '//tower/share', ' \\\\tower\\share', 'backups', '../backups']) {
      await put(path.join(dir, 'backup-settings.json'), JSON.stringify({ enabled: true, folder }));
      assert.equal((await getBackupSettings(dir)).folder, null, folder);
    }
  });

  await check('the trash of the notes lists what lies in it', async () => {
    const dir = path.join(root, 'six'), own = { id: 'tr-1', originalPath: 'Tide.md', trashRelPath: 'tr-1/Tide.md', isDir: false };
    await put(path.join(dir, 'trash', 'notes', 'tr-1', 'Tide.md'), '# Tide\n\nTwice a day.\n');
    await put(path.join(dir, 'state.json'), '{}');
    const lines = [own, { ...own, id: 'tr-2', trashRelPath: '../../../elsewhere/gate.md' }, { ...own, id: 'tr-3', trashRelPath: 'tr-3/../../../state.json' }, { ...own, id: '..', trashRelPath: '../notes/tr-1/Tide.md' }];
    await put(path.join(dir, 'trash', 'notes', 'manifest.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
    assert.deepEqual((await listTrash(dir)).items.map((i) => i.id), ['tr-1']);
    await assert.rejects(restoreTrash(dir, 'tr-3'), (e) => e.statusCode === 404);
    await restoreTrash(dir, 'tr-1');
    assert.match(await fs.readFile(path.join(dir, 'memory', 'notes', 'Tide.md'), 'utf8'), /Twice a day/);
    assert.ok(await there(path.join(dir, 'state.json')));
  });
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(finish() ? 1 : 0);
