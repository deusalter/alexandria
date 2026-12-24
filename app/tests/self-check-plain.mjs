// What no day of the history holds whole is looked for in the backups. When nothing holds it, that is said, with what is
// lost, and the line can be put away. And a full disk: the list still stands, and mending says why it did nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex } from '../server/archive.mjs';
import { findFilesInBackups } from '../server/check/backups.mjs';
import { getCheck, resolveCheck, runCheck } from '../server/check/index.mjs';
import { rebuildBooks } from '../server/check/rebuild.mjs';
import { readState } from '../server/check/scan.mjs';
import { runScheduledBackupIfDue, updateBackupSettings } from '../server/export/backup.mjs';
import { resetAtomicFsHooks, setAtomicFsHooks, todayIso } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { importBuffer } from '../server/import/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { evaluateAgentAccess, readPrivacyDoc, setEntityAgentAccess } from '../server/notes/privacy.mjs';
import { epub } from './helpers/small-book.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ')}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-self-check-plain-'));
const DAY = 24 * 60 * 60 * 1000;
const FILES = {
  'state.json': '{"theme":"mordant"}',
  'notes/w-sea.jsonl': '{"id":"a-001","workId":"w-sea","note":"salt"}\n{"id":"a-002","workId":"w-sea","note":"foam"}\n',
  'manuscripts/ms-door/manuscript.json': '{"id":"ms-door","title":"The Door","chapters":[{"n":1,"file":"01-one.md","title":"One"}]}',
  'manuscripts/ms-door/01-one.md': 'The door stood open. Nobody had touched it.\n',
  'memory/notes/harbour.md': '# Harbour\n\nThe boats were already out.\n',
  'memory/notes/open.md': '# Open\n\nA page for everybody.\n',
  'scholar/sources/x.json': '{"id":"x","title":"A Source"}',
};
const put = async (dir, rel, body) => { const f = path.join(dir, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, body); };
const read = (dir, rel) => fs.readFile(path.join(dir, rel), 'utf8').catch(() => null);
const lose = (dir, rel) => fs.rm(path.join(dir, rel), { recursive: true });
const run = async (dir, options) => { await runCheck(dir, { retryMs: 0, synced: false, ...options }); return (await getCheck(dir)).items; };
const close = async (dir) => { closeNoteIndex(dir); await closeArchiveIndex(dir); };
const said = (i) => [i.problem, i.head, i.lost, i.leave];
const when = new Date(Date.now() - DAY);
const DAY_NAME = `${when.getDate()} ${when.toLocaleString('en', { month: 'long' })}${when.getFullYear() === new Date().getFullYear() ? '' : ` ${when.getFullYear()}`}`;

/** An archive with one day in its history and, when asked for, a backup two days old. */
async function archive(name, { backup = false } = {}) {
  const dir = path.join(root, name);
  for (const [rel, body] of Object.entries(FILES)) await put(dir, rel, body);
  if (backup) {
    await updateBackupSettings(dir, { enabled: true, folder: path.join(root, `${name}-backups`) });
    const at = new Date(Date.now() - 2 * DAY);
    const made = await runScheduledBackupIfDue(dir, { now: at });
    await fs.utimes(made.backup.path, at, at);
  }
  await captureArchiveSnapshot(dir, { auto: true, now: when.getTime(), day: todayIso(when) });
  assert.deepEqual(await run(dir), []);
  return dir;
}
/** The copies the days keep are there, and none can be read any more. */
async function spoilDays(dir) {
  const objects = path.join(dir, 'history/objects');
  for (const e of await fs.readdir(objects, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) await fs.writeFile(path.join(e.parentPath, e.name), Buffer.alloc((await fs.stat(path.join(e.parentPath, e.name))).size));
  }
}

await check('what the days no longer hold whole comes from the newest backup that does', async () => {
  const dir = await archive('packed', { backup: true });
  await spoilDays(dir);
  const lost = ['notes/w-sea.jsonl', 'manuscripts/ms-door/01-one.md', 'memory/notes/harbour.md'];
  for (const rel of lost) await lose(dir, rel);
  await put(dir, 'scholar/sources/x.json', '{"id":"x","ti');
  await put(dir, 'state.json', '');
  let items = await run(dir);
  assert.deepEqual(items.map((i) => i.file).sort(), [...lost, 'scholar/sources/x.json', 'state.json'].sort());
  for (const i of items) assert.match(i.fix.label, /^Bring back, \d+ [A-Z][a-z]+(?: \d{4})? \d\d:\d\d$/);
  assert.ok(items.every((i) => !i.lost && !JSON.stringify(i).includes('packed-backups')), 'where the backup is, is not sent');
  items = await run(dir); // the backups are not opened again, and it is offered still
  assert.ok(items.every((i) => i.fix.kind === 'restore'));
  const done = await resolveCheck(dir, { ids: items.map((i) => i.id) });
  for (const rel of [...lost, 'scholar/sources/x.json', 'state.json']) assert.equal(await read(dir, rel), FILES[rel], rel);
  assert.deepEqual(await run(dir), []);
  await resolveCheck(dir, { undo: done.undo });
  assert.equal(await read(dir, 'memory/notes/harbour.md'), null);
  assert.equal(await read(dir, 'state.json'), '');
  await close(dir);
});

await check('a backup that goes bad after it was looked at is passed over, and one that takes long still ends', async () => {
  const dir = await archive('bad', { backup: true });
  const folder = path.join(root, 'bad-backups');
  const [old] = await fs.readdir(folder);
  const newer = path.join(folder, old.replace(/\d{4}-\d\d-\d\d/, todayIso()));
  await fs.copyFile(path.join(folder, old), newer);
  await spoilDays(dir);
  await lose(dir, 'memory/notes/harbour.md');
  const listed = async () => (await run(dir), (await readState(dir)).items[0].fix);
  assert.equal((await listed()).backup, newer);
  await fs.writeFile(newer, 'nothing');
  await assert.rejects(resolveCheck(dir, { id: (await run(dir))[0].id }), { statusCode: 409 });
  assert.equal((await listed()).backup, path.join(folder, old));
  const rels = Array.from({ length: 250 }, (_, i) => `memory/notes/${i}.md`);
  const { found, left } = await findFilesInBackups(['memory/notes/harbour.md', ...rels], { backups: [{ file: path.join(folder, old), at: 1 }], sound: () => true, until: 0 });
  assert.deepEqual([[...found.keys()], left.size], [['memory/notes/harbour.md'], 151]);
  await close(dir);
});

await check('a note from a backup stays private when you kept notes from agents since', async () => {
  const dir = await archive('private', { backup: true });
  const allowed = async (note) => evaluateAgentAccess(await readPrivacyDoc(dir), note).allowed;
  assert.ok(await allowed('harbour.md'));
  await setEntityAgentAccess(dir, [{ ref: 'note:open', kind: 'note', label: 'open', allowAgents: false }]);
  await spoilDays(dir);
  await lose(dir, 'memory/notes/harbour.md');
  const [item] = await run(dir);
  await resolveCheck(dir, { id: item.id });
  assert.equal(await read(dir, 'memory/notes/harbour.md'), FILES['memory/notes/harbour.md']);
  assert.equal(await allowed('harbour.md'), false);
  await close(dir);
});

await check('when nothing holds it, that is said with what is lost, and it can be put away', async () => {
  const dir = await archive('nothing');
  await spoilDays(dir);
  await lose(dir, 'manuscripts/ms-door/01-one.md');
  await lose(dir, 'notes/w-sea.jsonl');
  await put(dir, 'scholar/sources/x.json', '{"id":"x","ti');
  let items = await run(dir);
  const by = (file) => items.find((i) => i.file === file);
  assert.deepEqual(said(by('manuscripts/ms-door/01-one.md')), ['It is gone. No copy was found.', 'Gone, and no copy was found', `It had 8 words on ${DAY_NAME}.`, 'Leave it']);
  assert.deepEqual(said(by('notes/w-sea.jsonl')).slice(0, 2), ['It is gone. No copy was found.', 'Gone, and no copy was found']);
  assert.deepEqual(said(by('scholar/sources/x.json')), ['It cannot be read. No whole copy was found.', 'Cannot be read, and no whole copy was found', undefined, 'Leave it']);
  assert.ok(items.every((i) => i.fix.kind === 'open'));
  assert.deepEqual((await run(dir)).map(said), items.map(said), 'said the same the next time');
  const left = await resolveCheck(dir, { ids: items.map((i) => i.id), leave: true });
  assert.deepEqual([left.items, left.done], [[], 'Left as they are.']);
  assert.deepEqual(await run(dir, { full: true }), []);
  await put(dir, 'scholar/sources/x.json', '{"id":"x"');
  items = await run(dir);
  assert.deepEqual(items.map((i) => i.file), ['scholar/sources/x.json'], 'only what changed since');
  assert.equal(await read(dir, 'scholar/sources/x.json'), '{"id":"x"');
  await close(dir);
});

await check('a book that is gone for good says that your marks are not', async () => {
  const dir = await archive('book');
  const { work } = await importBuffer(dir, epub(), 'whale.epub');
  await put(dir, `notes/${work.id}.jsonl`, `{"id":"a-009","workId":"${work.id}","note":"white"}\n`);
  await captureArchiveSnapshot(dir, { auto: true, now: Date.now(), day: todayIso() });
  await run(dir);
  await lose(dir, `books/${work.id}`);
  const [item, ...rest] = await run(dir);
  assert.deepEqual([item.name, ...said(item), rest.length], ['The Whale', 'It is gone. No copy was found.', 'Gone, and no copy was found', 'Your marks in it are still here.', 'Leave it', 0]);
  await close(dir);
});

const noRoom = () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); };

await check('on a full disk mending says so and changes nothing, and works once there is room', async () => {
  const dir = await archive('full');
  await put(dir, 'state.json', '{"theme":');
  await lose(dir, 'memory/notes/harbour.md');
  const items = await run(dir);
  const files = async () => (await fs.readdir(dir, { recursive: true })).filter((f) => !/^\.alexandria/.test(f)).sort();
  const before = await files();
  setAtomicFsHooks({ writeAll: async () => noRoom() });
  try {
    for (const { id } of items) {
      await assert.rejects(resolveCheck(dir, { id }), (err) => err.statusCode === 507 && err.message === 'The disk is full. Nothing was changed. Make some room, then try again.');
    }
    assert.equal(await read(dir, 'state.json'), '{"theme":');
    assert.deepEqual((await files()).filter((f) => f !== '.trash'), before.filter((f) => f !== '.trash'));
    assert.deepEqual((await getCheck(dir)).items.map((i) => i.id), items.map((i) => i.id), 'still listed');
  } finally {
    resetAtomicFsHooks();
  }
  await resolveCheck(dir, { ids: items.map((i) => i.id) });
  assert.equal(await read(dir, 'state.json'), FILES['state.json']);
  await close(dir);
});

await check('a book that finds no room is told apart from one that cannot be brought back', async () => {
  const dir = await archive('stage');
  const { work } = await importBuffer(dir, epub(), 'whale.epub');
  const book = `books/${work.id}`;
  setAtomicFsHooks({ writeAll: async () => noRoom() });
  try {
    assert.deepEqual(await rebuildBooks(dir, [{ dir: book, rels: [`${book}/text/002.json`] }, { dir: 'books/w-none', rels: ['books/w-none/text/001.json'] }]), [{ full: true }, []]);
  } finally {
    resetAtomicFsHooks();
  }
  await close(dir);
});

await check('a list that cannot be written is still a list, and is written once it can be', async () => {
  const dir = await archive('unwritten');
  const state = path.join(dir, '.alexandria/check.json');
  await lose(dir, 'memory/notes/harbour.md');
  await lose(dir, 'memory/notes/open.md');
  await fs.rm(state);
  await fs.mkdir(path.join(state, 'in the way'), { recursive: true }); // nothing can be written there
  const items = await run(dir);
  assert.deepEqual(items.map((i) => i.file).sort(), ['memory/notes/harbour.md', 'memory/notes/open.md']);
  const first = await resolveCheck(dir, { id: items[0].id });
  assert.deepEqual([first.items.length, Boolean(first.undo)], [1, true]);
  assert.equal(await read(dir, items[0].file), FILES[items[0].file]);
  await resolveCheck(dir, { id: items[1].id, leave: true });
  assert.deepEqual(await run(dir), []);
  await fs.rm(state, { recursive: true });
  assert.deepEqual(await run(dir), [], 'what you left is known still');
  assert.equal(Object.keys((await readState(dir)).left).length, 1);
  await close(dir);
});

await fs.rm(root, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
