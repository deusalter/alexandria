// What no day of the history holds whole is looked for in the backups. When nothing holds it, that is said, with what is
// lost, and the line can be put away. And a full disk: the list still stands, and mending says why it did nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex } from '../server/archive.mjs';
import { findFilesInBackups } from '../server/check/backups.mjs';
import { getCheck, resolveCheck, runCheck, unfinishedPair } from '../server/check/index.mjs';
import { rebuildBooks } from '../server/check/rebuild.mjs';
import { readState } from '../server/check/scan.mjs';
import { runScheduledBackupIfDue, updateBackupSettings } from '../server/export/backup.mjs';
import { resetAtomicFsHooks, setAtomicFsHooks, todayIso } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { importBuffer } from '../server/import/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { evaluateAgentAccess, readPrivacyDoc, setEntityAgentAccess } from '../server/notes/privacy.mjs';
import { epub } from './helpers/small-book.mjs';
import crypto from 'node:crypto';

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

const hide = (dir, note, allowAgents = false) => setEntityAgentAccess(dir, [{ ref: `note:${note}`, kind: 'linked-note', label: note, allowAgents }]);
/** An archive with one day in its history and, when asked for, a backup two days old. */
async function archive(name, { backup = false, hidden = '' } = {}) {
  const dir = path.join(root, name);
  for (const [rel, body] of Object.entries(FILES)) await put(dir, rel, body);
  if (hidden) await hide(dir, hidden);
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

/** The one copy the days keep of these words cannot be read any more. */
async function spoilCopy(dir, text) {
  const hash = crypto.createHash('sha256').update(text).digest('hex');
  await fs.writeFile(path.join(dir, 'history/objects', hash.slice(0, 2), `${hash}.md`), Buffer.alloc(text.length));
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

await check('what counts for a note from a backup is what the backup itself let agents read', async () => {
  const dir = await archive('since', { backup: true });
  const allowed = async (dir) => evaluateAgentAccess(await readPrivacyDoc(dir), 'harbour.md').allowed;
  const back = async (dir) => {
    const rel = 'memory/notes/harbour.md';
    await spoilCopy(dir, FILES[rel]);
    await fs.rm(path.join(dir, rel), { force: true });
    const [item] = await run(dir);
    assert.match(item.fix.label, /\d\d:\d\d$/);
    return resolveCheck(dir, { id: item.id });
  };
  const later = (hours) => captureArchiveSnapshot(dir, { auto: true, now: Date.now() - hours * 3600000, day: todayIso(new Date(Date.now() - hours * 3600000)) });
  await hide(dir, 'open');
  await later(1); // the newest day already knows what was hidden after the backup was made
  await run(dir);
  const done = await back(dir);
  assert.equal(await allowed(dir), false);
  await resolveCheck(dir, { undo: done.undo });
  await hide(dir, 'open', true);
  await back(dir);
  assert.equal(await allowed(dir), true, 'nothing is hidden any more');
  const other = await archive('before', { backup: true, hidden: 'open' });
  await back(other);
  assert.equal(await allowed(other), true, 'nothing was hidden since the backup');
  await close(other);
  await close(dir);
});

const allows = async (dir, note) => evaluateAgentAccess(await readPrivacyDoc(dir), note).allowed;
const HARBOUR = 'memory/notes/harbour.md';

await check('the day in the name of a backup is the day in Greenwich, wherever you are', async () => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    const dir = await archive('west');
    await setEntityAgentAccess(dir, [{ ref: 'note-folder:secret', kind: 'note-folder', label: 'secret', allowAgents: false }]);
    await updateBackupSettings(dir, { enabled: true, folder: path.join(root, 'west-backups') });
    const day = Date.parse(`${new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10)}T00:00:00Z`);
    const at = (hour) => new Date(day + hour * 3600000);
    await runScheduledBackupIfDue(dir, { now: at(2) });
    await put(dir, 'memory/notes/secret/harbour.md', FILES[HARBOUR]); // it was private for two hours
    await captureArchiveSnapshot(dir, { auto: true, now: at(4).getTime(), day: todayIso(at(4)) });
    await lose(dir, 'memory/notes/secret/harbour.md');
    await run(dir);
    await spoilCopy(dir, FILES[HARBOUR]);
    await lose(dir, HARBOUR);
    const item = (await run(dir)).find((i) => i.file === HARBOUR);
    assert.equal(item.fix.kind, 'restore');
    await resolveCheck(dir, { id: item.id });
    assert.equal(await read(dir, HARBOUR), FILES[HARBOUR]);
    assert.equal(await allows(dir, 'harbour.md'), false);
    await close(dir);
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});

await check('a backup that cannot say how private its notes were gives them back private', async () => {
  for (const broken of ['privacy/exclusions.json', 'memory/notes/open.md']) {
    const name = `mute-${path.basename(broken, path.extname(broken))}`;
    const dir = await archive(name, { backup: true, hidden: 'harbour' });
    const [zip] = (await fs.readdir(path.join(root, `${name}-backups`))).filter((f) => f.endsWith('.zip'));
    const file = path.join(root, `${name}-backups`, zip), bytes = await fs.readFile(file);
    bytes.fill(0, bytes.lastIndexOf('PK\u0003\u0004', bytes.indexOf(broken)), bytes.indexOf(broken) - 26); // where the entry begins
    await fs.writeFile(file, bytes);
    await hide(dir, 'harbour', true); // so that only the backup knows it was private
    await spoilCopy(dir, FILES[HARBOUR]);
    await lose(dir, HARBOUR);
    const [item] = await run(dir);
    assert.equal(item.fix.kind, 'restore', broken);
    await resolveCheck(dir, { id: item.id });
    assert.equal(await read(dir, HARBOUR), FILES[HARBOUR]);
    assert.equal(await allows(dir, 'harbour.md'), false, broken);
    await close(dir);
  }
});

await check('a note that is still there without its words comes back as private as one that was gone', async () => {
  for (const [name, backup] of [['blank-packed', true], ['blank-day', false]]) {
    const dir = await archive(name, { backup });
    await hide(dir, 'open');
    if (backup) await spoilDays(dir);
    const nothing = '\0'.repeat(64);
    await put(dir, HARBOUR, nothing);
    const [item] = await run(dir);
    assert.deepEqual([item.file, item.fix.kind], [HARBOUR, 'restore']);
    const { undo } = await resolveCheck(dir, { id: item.id });
    assert.equal(await read(dir, HARBOUR), FILES[HARBOUR]);
    assert.equal(await allows(dir, 'harbour.md'), false, name);
    await resolveCheck(dir, { undo });
    assert.deepEqual([await read(dir, HARBOUR), await allows(dir, 'harbour.md')], [nothing, true], 'Undo takes the rule away again');
    await close(dir);
  }
});

await check('what a day of the history gave the last time, and gives no more, is looked for in the backups', async () => {
  const dir = await archive('turns', { backup: true });
  await spoilCopy(dir, FILES['memory/notes/open.md']);
  await lose(dir, 'memory/notes/open.md');
  await lose(dir, 'memory/notes/harbour.md');
  const harbour = (items) => items.find((i) => i.file === 'memory/notes/harbour.md');
  const item = harbour(await run(dir)), was = item.fix.label;
  await spoilCopy(dir, FILES['memory/notes/harbour.md']);
  await assert.rejects(resolveCheck(dir, { id: item.id }), { statusCode: 409 });
  const now = harbour(await run(dir));
  assert.equal(now.fix.kind, 'restore');
  assert.notEqual(now.fix.label, was, 'it comes from the backup');
  await resolveCheck(dir, { id: now.id });
  assert.equal(await read(dir, 'memory/notes/harbour.md'), FILES['memory/notes/harbour.md']);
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
  assert.deepEqual(said(by('notes/w-sea.jsonl')).slice(0, 3), ['It is gone. No copy was found.', 'Gone, and no copy was found', `It was whole on ${DAY_NAME}.`]);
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

await check('a disk that is full after the first small file leaves everything as it was, too', async () => {
  const dir = await archive('almost', { backup: true });
  const one = 'manuscripts/ms-door/01-one.md', harbour = 'memory/notes/harbour.md';
  await put(dir, one, '');
  await setEntityAgentAccess(dir, [{ ref: 'note:open', kind: 'linked-note', label: 'open.md', allowAgents: false }]);
  await spoilCopy(dir, FILES[harbour]);
  await lose(dir, harbour);
  const items = await run(dir);
  const all = async () => Object.fromEntries(await Promise.all((await fs.readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name))).filter((f) => !/^\.alexandria/.test(f)).sort().map(async (f) => [f.replaceAll('\\', '/'), await read(dir, f)])));
  const before = await all();
  for (const { id, file } of items) {
    let writes = 0, blocked = false;
    const target = Buffer.from(FILES[file]);
    setAtomicFsHooks({
      writeAll: async (handle, bytes) => {
        writes += 1;
        if (Buffer.from(bytes).equals(target)) { blocked = true; noRoom(); }
        await handle.writeFile(bytes);
      },
    });
    try { await assert.rejects(resolveCheck(dir, { id }), { statusCode: 507 }); } finally { resetAtomicFsHooks(); }
    assert.ok(blocked && writes >= 2);
    assert.deepEqual(Object.keys(await all()), Object.keys(before));
    assert.equal((await all())[one], '');
    assert.equal(JSON.parse(await read(dir, 'archive.json')).settings.count, JSON.parse(before['archive.json']).settings.count);
    assert.ok(evaluateAgentAccess(await readPrivacyDoc(dir), 'harbour.md').allowed, 'no rule stays for a note that did not come');
  }
  await lose(dir, '.alexandria/check.json');
  assert.deepEqual((await run(dir)).map((i) => i.file).sort(), [one, harbour], 'still listed when everything is read anew');
  await put(dir, 'state.json', '{"theme":');
  const three = await run(dir);
  const last = Buffer.from(FILES[three.at(-1).file]);
  setAtomicFsHooks({
    writeAll: async (handle, bytes) => {
      if (Buffer.from(bytes).equals(last)) noRoom();
      await handle.writeFile(bytes);
    },
  });
  let done;
  try { done = await resolveCheck(dir, { ids: three.map((i) => i.id) }); } finally { resetAtomicFsHooks(); }
  assert.match(done.done, / The disk is full\.$/, 'some of them were written');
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
  const unfinished = path.join(dir, 'manuscripts/ms-door/.01-one.md.999999.4a5b6c7d8e9f.tmp');
  await fs.writeFile(unfinished, 'Another door, and other words.\n');
  await fs.utimes(unfinished, when, when);
  const pair = (await run(dir)).find((i) => i.code === 'differs');
  assert.ok(await unfinishedPair(dir, pair.id), 'its two versions can be read side by side');
  await fs.rm(unfinished);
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
