// The archive checks itself: what it lists, what it leaves alone, and that it never deletes anybody's words.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex, loadArchive } from '../server/archive.mjs';
import { archiveQueueKey, enqueueWrite } from '../server/writes.mjs';
import { claimNotices, getCheck, keepWritten, resolveCheck, runCheck, startCheckScheduler, stopCheckScheduler } from '../server/check/index.mjs';
import { atomicWriteFile } from '../server/fs-atomic.mjs';
import { isOnlineOnly, isSyncedFolder, weighUnfinished } from '../server/check/files.mjs';
import { mend } from '../server/check/mend.mjs';
import { readState, scanArchive } from '../server/check/scan.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { startServer } from '../server/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-self-check-'));
const there = async (file) => fs.access(file).then(() => true, () => false);
const DAY = new Date(Date.now() - 25 * 60 * 60 * 1000);

async function archive(name, files = {}) {
  const dir = path.join(root, name);
  await fs.mkdir(dir, { recursive: true });
  for (const [rel, body] of Object.entries(files)) await put(dir, rel, body);
  return dir;
}
async function put(dir, rel, body, when) {
  const file = path.join(dir, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body);
  if (when) await fs.utimes(file, when, when);
  return file;
}
const look = (dir, options) => scanArchive(dir, { retryMs: 0, synced: false, ...options });
const listed = (items) => items.map((i) => `${i.code} ${i.file}`);
const tmp = (name, n = 1) => `.${name}.99999999.deadbeef000${n}.tmp`;

await check('a whole archive has nothing listed', async () => {
  const dir = await archive('whole', {
    'state.json': '{"a":1}',
    'notes/w-one.jsonl': '{"id":"a"}\n\n{"id":"b"}\n',
    'manuscripts/m/01-door.md': 'A door.',
    'memory/notes/old letter.md': Buffer.from([0x63, 0x61, 0x66, 0xe9]), // your own note, in an older lettering
    'memory/notes/data.json': 'not json at all',
    'memory/notes/.obsidian/app.json': '{',
  });
  assert.deepEqual((await look(dir)).items, []);
});

await check('what cannot be read is listed, in plain words, what may be lost first', async () => {
  const dir = await archive('broken', {
    'state.json': '',
    'notes/w-one.jsonl': '{"id":"a"}\n{"id":\n',
    'books/w-one/meta.json': '{"title":"One Book; or, The Long Name of It","short":"One Book"}',
    'manuscripts/m/01-door.md': Buffer.concat([Buffer.from('Words'), Buffer.alloc(64)]),
    'manuscripts/m/02-sea.md': Buffer.from([0x63, 0x61, 0x66, 0xe9]),
    'summons/s.json': '{"half',
    [`manuscripts/m/${tmp('03-lost.md')}`]: 'the only copy',
  });
  await fs.utimes(path.join(dir, 'manuscripts/m', tmp('03-lost.md')), DAY, DAY);
  const { items } = await look(dir);
  assert.deepEqual(listed(items), [
    `alone manuscripts/m/${tmp('03-lost.md')}`,
    'blank manuscripts/m/01-door.md',
    'unreadable manuscripts/m/02-sea.md',
    'part notes/w-one.jsonl',
    'empty state.json',
    'unreadable summons/s.json',
  ]);
  assert.equal(items[0].name, 'Chapter 3 of M');
  assert.equal(items[3].name, 'Marks in One Book');
  assert.equal(items[1].href, '#studio/m/01');
  for (const item of items) {
    assert.doesNotMatch(item.problem, /json|tmp|index|marker|utf/i);
    assert.ok(item.since && item.id && item.fix.label);
  }
  assert.deepEqual((await look(dir)).items, items, 'the same list, with the same ids and dates, the next time');
});

await check('an unfinished save is never deleted', async () => {
  const dir = await archive('unfinished', { 'manuscripts/m/01-door.md': 'saved words' });
  const at = (name) => `manuscripts/m/${name}`;
  const same = await put(dir, at(tmp('01-door.md', 1)), 'saved words', DAY);
  const empty = await put(dir, at(tmp('01-door.md', 2)), '', DAY);
  const differs = await put(dir, at(tmp('01-door.md', 3)), 'other words!', DAY);
  const young = await put(dir, at(tmp('01-door.md', 4)), 'still being written');
  const yours = await put(dir, at('letter.tmp'), 'mine', DAY);
  const near = await put(dir, at('.01-door.md.99999999.deadbeef.tmp'), 'not our pattern', DAY);
  const { items } = await look(dir);
  assert.deepEqual(listed(items), [`differs ${at(tmp('01-door.md', 3))}`]);
  for (const file of [differs, young, yours, near]) assert.ok(await there(file), path.basename(file));
  assert.ok(!(await there(same)) && !(await there(empty)), 'spare copies are put away');
  assert.equal((await fs.readdir(path.join(dir, '.trash'))).length, 2);
});

await check('only redundant saves go to trash, after the writer and lock have gone', async () => {
  const dir = await archive('quiet', { 'state.json': '{"place":"here"}', 'memory/notes/Sea.md': 'The sea.\nAnother line.', 'memory/yours/2026-01-01.md': 'Day' });
  const broken = await put(dir, tmp('state.json'), '{"place":', DAY);
  const old = await put(dir, tmp('state.json', 2), '{"place":"there"}', DAY);
  const busy = await put(dir, tmp('state.json', 3).replace('99999999', process.pid), '{"place":"here"}', DAY);
  const note = await put(dir, 'memory/notes/' + tmp('Sea.md'), 'The sea.', DAY);
  const day = await put(dir, 'memory/yours/' + tmp('2026-01-01.md'), 'Another day', DAY);
  const lock = await put(dir, '.alexandria/locks/notes.lock', process.pid + '\n' + Date.now());
  await runCheck(dir, { retryMs: 0 });
  await look(dir);
  for (const file of [broken, old, busy, note, day]) assert.ok(await there(file));
  await fs.unlink(lock);
  const { items } = await look(dir);
  assert.equal(items.length, 1);
  assert.equal(items[0].day, '2026-01-01');
  assert.equal(items[0].aside, 'Set it aside');
  assert.ok(await there(day) && await there(busy));
  for (const file of [broken, old, note]) assert.ok(!(await there(file)));
  assert.equal((await fs.readdir(path.join(dir, '.trash'))).length, 3);
  const { undo } = await resolveCheck(dir, { id: items[0].id, aside: true });
  assert.ok(!(await there(day)));
  await resolveCheck(dir, { undo });
  assert.ok(await there(day));
});

await check('a dated settings choice survives another start, speaks once and can be undone', async () => {
  const dir = await archive('settings');
  const file = await put(dir, 'state.json', '{"place":"old"}', new Date(+DAY - 7200000));
  const save = await put(dir, tmp('state.json'), '{"place":"new"}', DAY);
  await look(dir);
  const [item] = (await getCheck(dir)).items;
  assert.equal(item.name, 'Your places and settings');
  assert.match(item.problem, /at \d\d:\d\d/);
  assert.equal(item.fix.kind, 'use');
  assert.deepEqual(await Promise.all([1, 2].map(() => claimNotices(dir, [item.id]))), [[item.id], []]);
  await runCheck(dir, { retryMs: 0 });
  assert.equal((await readState(dir)).items[0].notified, true);
  assert.deepEqual(await claimNotices(dir, [item.id]), []);
  const { undo } = await resolveCheck(dir, { id: item.id });
  assert.equal(await fs.readFile(file, 'utf8'), '{"place":"new"}');
  assert.ok(!(await there(save)));
  await resolveCheck(dir, { undo });
  assert.equal(await fs.readFile(file, 'utf8'), '{"place":"old"}');
  assert.equal(await fs.readFile(save, 'utf8'), '{"place":"new"}');
  await fs.writeFile(file, '{"place":"different"}');
  await assert.rejects(resolveCheck(dir, { id: item.id }), e => e.statusCode === 409);
  assert.equal(await fs.readFile(file, 'utf8'), '{"place":"different"}');
});

await check('an opening preference cannot eclipse a newer unfinished save, even on the next start', async () => {
  const dir = await archive('opening');
  await put(dir, 'state.json', '{}', DAY);
  const file = await put(dir, tmp('state.json'), '{"place":"new"}');
  for (let i = 0; i < 2; i++) {
    await startCheckScheduler(dir);
    try {
      await atomicWriteFile(path.join(dir, 'state.json'), JSON.stringify({ theme: 'proof', i }));
      await runCheck(dir, { retryMs: 0 });
      const [item] = (await getCheck(dir)).items;
      assert.equal(item.fix.kind, 'use');
      assert.equal(item.notified, i ? true : undefined);
      await claimNotices(dir, [item.id]);
      assert.ok(await there(file));
    } finally { await stopCheckScheduler(dir); }
  }
});

await check('a broken or missing original never settles a readable settings copy', async () => {
  for (const missing of [true, false]) {
    const dir = await archive('missing-' + missing, missing ? {} : { 'state.json': '[]' });
    await put(dir, tmp('state.json'), '{"place":"home"}', DAY);
    const { items } = await look(dir);
    assert.equal(items.length, 1);
    assert.equal(items[0].fix.kind, missing ? 'bring' : 'use');
    assert.equal(items[0].aside, 'Set it aside');
    await resolveCheck(dir, { id: items[0].id });
    assert.equal(await fs.readFile(path.join(dir, 'state.json'), 'utf8'), '{"place":"home"}');
  }
});

await check('nothing is put away while a restore is unfinished, and the restore is listed', async () => {
  const dir = await archive('restoring', { '.trash/.restore-in-progress.json': '{}', 'state.json': '{}' });
  const spare = await put(dir, tmp('state.json'), '{}', DAY);
  const { items } = await look(dir);
  assert.deepEqual(items.map((i) => [i.code, i.fix.href]), [['restore', '#settings/backup']]);
  assert.ok(await there(spare));
  assert.equal((await getCheck(dir)).items.length, 1);
  await fs.unlink(path.join(dir, '.trash/.restore-in-progress.json'));
  assert.deepEqual((await getCheck(dir)).items, [], 'put right, so no longer listed');
  await runCheck(dir, { retryMs: 0, synced: false });
});

await check('a file being saved, or still on its way, is not listed', async () => {
  const dir = await archive('saving', { 'state.json': '{"a', 'books/w/meta.json': '{"a', 'books/w/meta.json.part': 'x' });
  const later = setTimeout(() => fs.writeFile(path.join(dir, 'state.json'), '{}'), 400);
  const { items } = await look(dir, { retryMs: 2000 });
  clearTimeout(later);
  assert.deepEqual(listed(items), []);
  const cloud = await archive('arriving', { 'state.json': '{"a' + 'x'.repeat(5000) }); // large enough to have blocks everywhere
  assert.deepEqual((await look(cloud, { synced: true })).items, [], 'just arrived in a synced folder');
  await fs.utimes(path.join(cloud, 'state.json'), DAY, DAY);
  assert.deepEqual(listed((await look(cloud, { synced: true })).items), ['unreadable state.json']);
  await put(cloud, tmp('note.md'), 'a few words', DAY);
  assert.deepEqual(listed((await look(cloud, { synced: true })).items), [`alone ${tmp('note.md')}`, 'unreadable state.json'], 'the only copy is named without being opened');
});

await check('only what changed is read again; a full reading reads everything', async () => {
  const dir = await archive('again');
  const file = await put(dir, 'state.json', '{"a":1}', DAY);
  await look(dir);
  await put(dir, 'state.json', '{"a":1,', DAY); // the same size and time
  assert.deepEqual((await look(dir)).items, []);
  assert.deepEqual(listed((await look(dir, { full: true })).items), ['unreadable state.json']);
  await fs.writeFile(file, '{"a":2}');
  assert.deepEqual((await look(dir)).items, [], 'mended');
});

await check('a file only in the cloud is not fetched, and a small file on Windows is still read', async () => {
  const away = { size: 900000, blocks: 0 };
  assert.equal(isOnlineOnly(away, false, 'win32'), true);
  assert.equal(isOnlineOnly({ size: 120, blocks: 0 }, false, 'win32'), false);
  assert.equal(isOnlineOnly({ size: 120, blocks: 0 }, true, 'win32'), true);
  assert.equal(isOnlineOnly({ size: 120, blocks: 0 }, false, 'darwin'), true);
  assert.equal(isOnlineOnly({ size: 120, blocks: 8 }, true, 'win32'), false);
  assert.equal(isSyncedFolder(path.join(root, 'Dropbox', 'archive')), true);
  assert.equal(isSyncedFolder(path.join(root, 'archive')), false);
});

await check('bring it back and set aside write over nothing, can be taken back, and refuse what has changed', async () => {
  const dir = await archive('resolve', { 'notes/w.jsonl': '{"id":"a"}' });
  const lost = await put(dir, `manuscripts/m/${tmp('02-sea.md', 1)}`, 'the only copy', DAY);
  const other = await put(dir, `notes/${tmp('w.jsonl', 2)}`, '{"id":"other"}', DAY);
  const taken = await put(dir, 'unfinished/notes/w.jsonl', '{}');
  await runCheck(dir, { retryMs: 0, synced: false });
  const [alone, differs] = (await getCheck(dir)).items;
  assert.equal(alone.stamp, undefined);

  const back = await resolveCheck(dir, { id: alone.id });
  assert.equal(await fs.readFile(path.join(dir, 'manuscripts/m/02-sea.md'), 'utf8'), 'the only copy');
  assert.deepEqual(back.items.map((i) => i.id), [differs.id]);
  const undone = await resolveCheck(dir, { undo: back.undo });
  assert.equal(undone.items.length, 2);
  assert.equal(await fs.readFile(lost, 'utf8'), 'the only copy');

  await resolveCheck(dir, { id: differs.id });
  assert.equal(await fs.readFile(path.join(dir, 'unfinished/notes/w 2.jsonl'), 'utf8'), '{"id":"other"}');
  assert.equal(await fs.readFile(taken, 'utf8'), '{}');
  assert.ok(!(await there(other)));

  const meanwhile = await put(dir, 'manuscripts/m/02-sea.md', 'written meanwhile');
  await assert.rejects(resolveCheck(dir, { id: alone.id }), (e) => e.statusCode === 409 && Array.isArray(e.items), 'there is a file there now');
  assert.equal(await fs.readFile(meanwhile, 'utf8'), 'written meanwhile');
  assert.equal(await fs.readFile(lost, 'utf8'), 'the only copy');
});

await check('a page and its unfinished save are read side by side, and settled like any two versions', async () => {
  const dir = await archive('both', { 'memory/notes/a.md': 'Saved words.\n', 'memory/notes/b.md': 'B.\n' });
  await put(dir, `memory/notes/${tmp('a.md', 1)}`, 'Saved words.\nAnd more that never landed.\n', DAY);
  const data = await put(dir, `notes/${tmp('w.jsonl', 2)}`, '{"id":"x"}\n', DAY);
  await put(dir, 'notes/w.jsonl', '{"id":"a"}\n');
  const srv = await startServer({ archiveDir: dir, port: 0 });
  try {
    const call = async (method, url, body) => {
      const res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      return [res.status, await res.json()];
    };
    const [, { items }] = await call('POST', '/api/archive/check', {});
    const page = items.find((i) => i.target === 'memory/notes/a.md');
    assert.deepEqual(page.fix, { kind: 'open', label: 'See both', href: '#versions/' + page.id });
    assert.equal(items.find((i) => i.target === 'notes/w.jsonl').fix.kind, 'keep');
    assert.ok(await there(data));
    const [, { conflict }] = await call('GET', `/api/sync/conflicts/${page.id}`);
    assert.equal(conflict.current.by, 'Saved file');
    assert.equal(conflict.other.by, 'Unfinished save');
    assert.equal(conflict.other.text, 'Saved words.\nAnd more that never landed.\n');
    const [status] = await call('POST', `/api/sync/conflicts/${page.id}/resolve`, { choice: 'keep-both', rev: conflict.rev });
    assert.equal(status, 200);
    assert.equal(await fs.readFile(path.join(dir, 'memory/notes/a.md'), 'utf8'), 'Saved words.\n');
    assert.equal(await fs.readFile(path.join(dir, 'memory/notes/a-other.md'), 'utf8'), 'Saved words.\nAnd more that never landed.\n');
    assert.equal((await call('GET', `/api/sync/conflicts/${page.id}`))[0], 404);
    assert.ok(!(await call('GET', '/api/archive/check'))[1].items.some((i) => i.id === page.id));
  } finally {
    await srv.close();
  }
});

await check('setting an unfinished save aside brings nothing back into your marks', async () => {
  const mark = (id, note) => JSON.stringify({ id, workId: 'w-one', note }) + '\n';
  const dir = await archive('marks', { 'books/w-one/meta.json': '{"id":"w-one","title":"One"}', 'notes/w-one.jsonl': mark('a-001', 'my better thought') });
  const old = mark('a-001', 'first thought') + mark('a-002', 'second thought'); // before a change and a deletion
  const save = await put(dir, `notes/${tmp('w-one.jsonl')}`, old, DAY);
  const read = async () => (await loadArchive(dir)).annotations.map((a) => `${a.id} ${a.note}`);
  assert.deepEqual(await read(), ['a-001 my better thought']);
  await runCheck(dir, { retryMs: 0, synced: false });
  const [item] = (await getCheck(dir)).items;
  const done = await resolveCheck(dir, { id: item.id });
  assert.deepEqual(await read(), ['a-001 my better thought']);
  assert.equal(await fs.readFile(path.join(dir, 'unfinished/notes/w-one.jsonl'), 'utf8'), old);
  assert.deepEqual((await look(dir, { full: true })).items, [], 'what was set aside is not listed again');
  await resolveCheck(dir, { undo: done.undo });
  assert.equal(await fs.readFile(save, 'utf8'), old);
  closeArchiveIndex(dir);
});

await check('a broken file is called what you call it, and brought back from the last day it was whole', async () => {
  const good = {
    'manuscripts/m/manuscript.json': '{"title":"The Harbour","chapters":[{"n":1,"title":"Tides"}]}',
    'manuscripts/m/01-tides.md': 'The tide came in.',
    'memory/yours/2026-03-04.json': '{"a":1}',
    'summons/s-01.json': '{"id":"s-01","turns":[]}',
    'summons/s-02.json': '{"id":"s-02"}',
  };
  const dir = await archive('earlier', good);
  const then = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const yesterday = [then.getFullYear(), String(then.getMonth() + 1).padStart(2, '0'), String(then.getDate()).padStart(2, '0')].join('-');
  await captureArchiveSnapshot(dir, { auto: true, day: yesterday });
  const broken = {
    'manuscripts/m/01-tides.md': '\0'.repeat(64),
    'memory/yours/2026-03-04.json': '',
    'summons/s-01.json': '{"id":"s-01","turns":[{"by":"you","text":"Why does the whale matter so much to him","at"',
    'summons/s-02.json': '{"id":"s-02","createdAt":"2026-01-12T10:00:00.000Z",',
  };
  for (const [rel, body] of Object.entries(broken)) await put(dir, rel, body);
  await runCheck(dir, { retryMs: 0, synced: false });
  const { items } = await getCheck(dir);
  assert.deepEqual(items.map((i) => [i.name, i.day].filter(Boolean).join(' · ')).sort(), ['A conversation · 2026-01-12', 'Tides, in The Harbour', 'Your notes · 2026-03-04', '“Why does the whale matter so…”'].sort());
  assert.ok(items.every((i) => i.fix.kind === 'restore' && /^Bring back, yesterday \d\d:\d\d$/.test(i.fix.label)), items.map((i) => i.fix.label).join());
  const back = await resolveCheck(dir, { ids: items.map((i) => i.id) });
  assert.equal(back.done, '4 files are back. The broken ones are in the trash.');
  assert.deepEqual(back.items, []);
  for (const rel of Object.keys(broken)) assert.equal(await fs.readFile(path.join(dir, rel), 'utf8'), good[rel], rel);
  assert.ok((await fs.readdir(path.join(dir, '.trash'))).length >= 4, 'the broken ones are kept');
  const undone = await resolveCheck(dir, { undo: back.undo });
  assert.equal(undone.items.length, 4);
  for (const [rel, body] of Object.entries(broken)) assert.equal(await fs.readFile(path.join(dir, rel), 'utf8'), body, rel);
  assert.equal((await getCheck(dir)).items.length, 4, 'listed again, as before');
  closeArchiveIndex(dir);
});

await check('setting aside works with a file of your own in the way, and is taken back though its folder has gone', async () => {
  const dir = await archive('in-the-way', { unfinished: 'a file of yours', 'summons/s-1.json': '{"id":"s-1"}' });
  const save = await put(dir, `summons/${tmp('s-1.json')}`, '{"id":"s-1","more":true}', DAY);
  await runCheck(dir, { retryMs: 0, synced: false });
  const [item] = (await getCheck(dir)).items;
  const done = await resolveCheck(dir, { id: item.id });
  assert.equal(done.done, 'It is in the unfinished saves folder of your archive.');
  assert.equal(await fs.readFile(path.join(dir, 'unfinished'), 'utf8'), 'a file of yours');
  assert.ok(await there(path.join(dir, 'unfinished saves/summons/s-1.json')));
  assert.deepEqual((await look(dir, { full: true })).items, []);
  await fs.rm(path.join(dir, 'summons'), { recursive: true });
  await resolveCheck(dir, { undo: done.undo });
  assert.equal(await fs.readFile(save, 'utf8'), '{"id":"s-1","more":true}');
});

await check('bringing back never takes away what can still be read', async () => {
  const mark = (id, note) => JSON.stringify({ id, workId: 'w', note }) + '\n';
  const dir = await archive('torn', { 'notes/w.jsonl': mark('a-1', 'first') + mark('a-2', 'second'), 'manuscripts/m/01-a.md': 'Yesterday.' });
  const then = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await captureArchiveSnapshot(dir, { auto: true, day: [then.getFullYear(), String(then.getMonth() + 1).padStart(2, '0'), String(then.getDate()).padStart(2, '0')].join('-') });
  // A torn line with a whole mark written straight after it, another torn line no day has, and a page that gained words.
  const torn = mark('a-1', 'first') + '{"id":"a-2","workId":"w","no' + mark('a-3', 'third') + '{"id":"a-4","no\n' + mark('a-5', 'fifth');
  const page = 'Yesterday. And today.' + '\0'.repeat(64);
  await put(dir, 'notes/w.jsonl', torn);
  await put(dir, 'manuscripts/m/01-a.md', page);
  await runCheck(dir, { retryMs: 0, synced: false });
  const at = async () => Object.fromEntries((await getCheck(dir)).items.map((i) => [i.file, i]));
  let items = await at();
  const { label, ...fix } = items['notes/w.jsonl'].fix;
  assert.deepEqual(fix, { kind: 'restore', mend: true });
  assert.match(label, /^Mend from yesterday \d\d:\d\d$/);
  assert.equal(items['manuscripts/m/01-a.md'].fix.kind, 'open', 'a page with words in it is not traded for an older one');
  const done = await resolveCheck(dir, { id: items['notes/w.jsonl'].id });
  assert.equal(done.done, 'Part of it is mended; the rest is still listed. The old file is in the trash.');
  assert.equal(await fs.readFile(path.join(dir, 'notes/w.jsonl'), 'utf8'), mark('a-1', 'first') + mark('a-2', 'second') + mark('a-3', 'third') + '{"id":"a-4","no\n' + mark('a-5', 'fifth'));
  await runCheck(dir, { retryMs: 0, synced: false });
  items = await at();
  assert.equal(items['notes/w.jsonl'].fix.kind, 'open', 'no day has the other line');
  assert.equal(await fs.readFile(path.join(dir, 'manuscripts/m/01-a.md'), 'utf8'), page);
  await resolveCheck(dir, { undo: done.undo });
  assert.equal(await fs.readFile(path.join(dir, 'notes/w.jsonl'), 'utf8'), torn);
  closeArchiveIndex(dir);
});

await check('a mend waits its turn, and keeps a mark saved while it waited', async () => {
  const mark = (id, note) => JSON.stringify({ id, workId: 'w', note }) + '\n';
  const dir = await archive('turn', { 'notes/w.jsonl': mark('a-1', 'first') + mark('a-2', 'second') });
  await captureArchiveSnapshot(dir, { auto: true, day: '2026-01-02' });
  const notes = await put(dir, 'notes/w.jsonl', mark('a-1', 'first') + '{"id":"a-2","no\n');
  await runCheck(dir, { retryMs: 0, synced: false });
  const [item] = (await getCheck(dir)).items;
  let release;
  const saving = enqueueWrite(archiveQueueKey(dir, 'notes'), () => new Promise((done) => { release = done; }));
  let finished = false;
  const mending = resolveCheck(dir, { id: item.id }).finally(() => { finished = true; });
  await new Promise((done) => setTimeout(done, 500));
  assert.equal(finished, false, 'it did not wait');
  await fs.appendFile(notes, mark('a-3', 'just now'));
  release();
  await Promise.all([saving, mending]);
  assert.equal(await fs.readFile(notes, 'utf8'), mark('a-1', 'first') + mark('a-2', 'second') + mark('a-3', 'just now'));
  closeArchiveIndex(dir);
});

await check('when one of several cannot be done, the others are, and can be taken back', async () => {
  const dir = await archive('stuck', { 'summons/s-1.json': '{"id":"s-1"}', 'notes/w.jsonl': '{"id":"a"}\n', 'unfinished/summons': 'in the way of the folder' });
  const stuck = await put(dir, `summons/${tmp('s-1.json')}`, '{"id":"s-1","more":true}', DAY);
  const goes = await put(dir, `notes/${tmp('w.jsonl')}`, '{"id":"b"}\n', DAY);
  await runCheck(dir, { retryMs: 0, synced: false });
  const { items } = await getCheck(dir);
  const done = await resolveCheck(dir, { ids: items.map((i) => i.id) });
  assert.deepEqual(done.items.map((i) => i.file), [`summons/${tmp('s-1.json')}`]);
  assert.ok(await there(stuck) && !(await there(goes)));
  await resolveCheck(dir, { undo: done.undo });
  assert.ok(await there(goes));
});

await check('a broken cache is set aside, built again, and only then let go', async () => {
  const dir = await archive('cache', { 'memory/notes/a.md': 'A note.' });
  const junk = 'this is not a database'.repeat(100);
  const notes = await put(dir, '.alexandria/notes.db', junk);
  const json = await put(dir, '.alexandria/connections-cache.json', '{"half');
  const result = await runCheck(dir, { full: true, retryMs: 0 });
  assert.deepEqual(result.items, []);
  assert.equal(await fs.readFile(json + '.aside', 'utf8'), '{"half');
  assert.ok((await fs.readFile(notes)).subarray(0, 15).toString() === 'SQLite format 3', 'built again');
  await fs.writeFile(json, '{}');
  await runCheck(dir, { full: true, retryMs: 0 });
  assert.ok(!(await there(json + '.aside')));
  assert.ok((await readState(dir)).fullAt > 0);
  closeNoteIndex(dir);
});

await check('the running app answers for the list, and resolves it', async () => {
  const dir = await archive('served', { 'summons/s.json': '{"half' });
  const lost = await put(dir, `memory/notes/${tmp('idea.md')}`, 'an idea', DAY);
  const srv = await startServer({ archiveDir: dir, port: 0 });
  try {
    const call = async (method, url, body) => {
      const res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      return [res.status, await res.json()];
    };
    const [, first] = await call('POST', '/api/archive/check', {});
    assert.deepEqual(listed(first.items), [`alone memory/notes/${tmp('idea.md')}`, 'unreadable summons/s.json']);
    const [, again] = await call('GET', '/api/archive/check');
    assert.equal(again.items.length, 2);
    assert.ok(again.checkedAt);
    const [status, done] = await call('POST', '/api/archive/check/resolve', { id: first.items[0].id });
    assert.equal(status, 200);
    assert.equal(done.items.length, 1);
    assert.ok(!(await there(lost)));
    assert.equal(await fs.readFile(path.join(dir, 'memory/notes/idea.md'), 'utf8'), 'an idea');
    assert.equal((await call('POST', '/api/archive/check/resolve', { id: 'chk-none' }))[0], 404);
    assert.equal((await call('POST', '/api/archive/check/resolve', {}))[0], 400);
  } finally {
    await srv.close();
  }
});

await check('mend does not duplicate id-less log lines or split nested records into standalone lines', async () => {
  const log1 = '{"at":"2026-12-22T10:00:00Z","tool":"search","q":"whale"}';
  const log2 = '{"at":"2026-12-22T10:05:00Z","tool":"read","ref":"w-1"}';
  const oldLog = Buffer.from(`${log1}\n${log2}\n`);
  // When both older lines are already present, an early-cut id-less line must not duplicate log1.
  const dup = mend(Buffer.from(`${log1}\n${log2}\n{"at":"2026-12-22T10\n`), oldLog);
  assert.equal(dup.mended, 0);
  assert.equal(dup.left, 1);
  assert.equal(dup.text.toString('utf8').split('\n').filter((l) => l === log1).length, 1);
  // When only log1 is present, it skips already-present log1 and restores missing log2.
  const one = mend(Buffer.from(`${log1}\n{"at":"2026-12-22T10\n`), oldLog);
  assert.equal(one.mended, 1);
  assert.equal(one.left, 0);
  assert.equal(one.text.toString('utf8'), `${log1}\n${log2}\n`);

  // A line cut right after a nested object must not emit the nested object as its own record.
  const nestedTorn = '{"id":"p-1","replies":[{"id":"r-1","text":"mine"}\n';
  const nestedFull = '{"id":"p-1","replies":[{"id":"r-1","text":"mine"}],"status":"held"}\n';
  const withOld = mend(Buffer.from(nestedTorn), Buffer.from(nestedFull));
  assert.equal(withOld.mended, 1);
  assert.equal(withOld.left, 0);
  assert.equal(withOld.text.toString('utf8'), nestedFull);

  const withoutOld = mend(Buffer.from(nestedTorn), Buffer.alloc(0));
  assert.equal(withoutOld.mended, 0);
  assert.equal(withoutOld.left, 1);
  assert.equal(withoutOld.text.toString('utf8'), nestedTorn);

  // When the record at the end may be a new one, and the earlier copy does not have it, nothing that can be read is taken away.
  const unsure = '{"id":"p-1","replies":[{"id":"r-2","text":"newer"}\n';
  const kept = mend(Buffer.from(unsure), Buffer.from(nestedFull));
  assert.deepEqual([kept.left, kept.text.toString('utf8')], [1, unsure]);

  // A list of what happened may name one thing twice: every whole line stays, whatever its id.
  const twice = '{"id":"d-1","verdict":"kept"}\n{"id":"d-1","verdict":"new"}{"id":"d-1","verdict":"dismissed"}\n';
  assert.equal(mend(Buffer.from(twice), Buffer.alloc(0)).text.toString('utf8').split('\n').filter(Boolean).length, 3);

  // Two complete records glued without a newline split cleanly without reverting the first to an older copy.
  const glued = '{"id":"a-1","note":"new"}{"id":"a-2","note":"two"}\n';
  const splitRes = mend(Buffer.from(glued), Buffer.from('{"id":"a-1","note":"old"}\n'));
  assert.equal(splitRes.left, 0);
  assert.equal(splitRes.text.toString('utf8'), '{"id":"a-1","note":"new"}\n{"id":"a-2","note":"two"}\n');
});

await check('unfinished saves under .alexandria/undo/ and history/ are listed and resolvable', async () => {
  const dir = await archive('undo-and-history', {
    'manuscripts/ms-sea/manuscript.json': '{"title":"The Sea"}',
    'history/days/2026-03-04-a.json': '{"id":"2026-03-04-a","at":"2026-03-04T10:00:00.000Z","files":[]}',
    // A copy the history keeps is looked after by the history.
    [`history/objects/ab/${tmp('ab12', 3)}`]: 'words',
  });
  const undoTmp = await put(dir, `.alexandria/undo/${tmp('ms-sea.json', 1)}`, '{"revs":{},"state":{}}', DAY);
  const histTmp = await put(dir, `history/days/${tmp('2026-03-04-a.json', 2)}`, '{"id":"2026-03-04-a","files":[1]}', DAY);
  await runCheck(dir, { retryMs: 0, synced: false });
  const { items } = await getCheck(dir);
  assert.deepEqual(listed(items), [
    `alone .alexandria/undo/${tmp('ms-sea.json', 1)}`,
    `differs history/days/${tmp('2026-03-04-a.json', 2)}`,
  ]);
  assert.equal(items[0].name, 'The steps back of The Sea');
  assert.equal(items[1].name, 'Earlier versions');
  assert.equal(items[1].day, '2026-03-04');
  assert.equal(items[1].fix.kind, 'keep');

  const brought = await resolveCheck(dir, { id: items[0].id });
  assert.equal(await fs.readFile(path.join(dir, '.alexandria/undo/ms-sea.json'), 'utf8'), '{"revs":{},"state":{}}');
  assert.ok(!(await there(undoTmp)));
  await resolveCheck(dir, { id: items[1].id });
  assert.ok(!(await there(histTmp)));
  assert.ok(await there(path.join(dir, 'unfinished/history/days/2026-03-04-a.json')));
  await resolveCheck(dir, { undo: brought.undo });
  assert.ok(await there(undoTmp));
});

await check('a same-size unfinished save in a synced folder is listed without opening online-only files', async () => {
  const dir = await archive('synced-same-size', { 'memory/notes/x.md': 'BBBB' });
  const save = await put(dir, `memory/notes/${tmp('x.md', 1)}`, 'AAAA', DAY);
  if (process.platform !== 'win32') {
    // Make a sparse zero-block file pair on POSIX so isOnlineOnly(stat, true) is true.
    const spMain = path.join(dir, 'memory/notes/sparse.md');
    const spTmp = path.join(dir, `memory/notes/${tmp('sparse.md', 2)}`);
    for (const f of [spMain, spTmp]) {
      const fh = await fs.open(f, 'w');
      try { await fh.truncate(16); } finally { await fh.close(); }
      await fs.utimes(f, DAY, DAY);
    }
    const weighed = await weighUnfinished(spTmp, { synced: true });
    assert.equal(weighed?.kind, 'differs');
    assert.equal(weighed?.uncompared, true);
  } else {
    const weighed = await weighUnfinished(save, { synced: true, platform: 'win32' });
    assert.equal(weighed?.kind, 'differs');
    assert.equal(weighed?.uncompared, true);
  }
  const { items } = await look(dir, { synced: true });
  assert.ok(items.some((i) => i.code === 'differs' && i.target === 'memory/notes/x.md'), 'small same-size save must be listed');
  if (process.platform !== 'win32') {
    assert.ok(items.some((i) => i.code === 'differs' && i.target === 'memory/notes/sparse.md'), 'same-size online-only save must be listed without opening');
  }
});

await check('a file the system refuses to open is listed as unreadable', async () => {
  const dir = await archive('refused', {});
  const locked = await put(dir, 'manuscripts/m/01-locked.md', 'Words.', DAY);
  const deny = async () => {
    if (process.platform === 'win32') {
      execFileSync('icacls', [locked, '/deny', `${os.userInfo().username}:(R)`], { stdio: 'ignore' });
    } else {
      await fs.chmod(locked, 0o000);
      if (process.getuid() === 0) { // nothing is refused to root
        for (const d of [root, dir]) await fs.chmod(d, 0o777);
        process.seteuid(65534);
      }
    }
  };
  const allow = async () => {
    if (process.platform === 'win32') {
      try { execFileSync('icacls', [locked, '/remove:d', os.userInfo().username], { stdio: 'ignore' }); } catch {}
    } else {
      if (process.getuid() === 0) process.seteuid(0);
      await fs.chmod(locked, 0o644).catch(() => {});
    }
  };
  await deny();
  try {
    const canStillRead = await fs.readFile(locked).then(() => true, () => false);
    assert.ok(!canStillRead || process.platform === 'win32', 'it is refused');
    if (!canStillRead) {
      const { items } = await look(dir, { full: true });
      assert.deepEqual(listed(items), ['unreadable manuscripts/m/01-locked.md']);
      assert.ok(items[0].detail, 'error detail is recorded');
      await allow();
      assert.deepEqual((await look(dir)).items, [], 'clears on incremental scan once readable again');
    }
  } finally {
    await allow();
  }
});

await check('nothing is written any more once the app has closed', async () => {
  const dir = await archive('closed');
  const srv = await startServer({ archiveDir: dir, port: 0 });
  await atomicWriteFile(path.join(dir, 'memory/notes/idea.md'), 'an idea');
  await srv.close();
  const state = path.join(dir, '.alexandria/check.json');
  assert.ok((await readState(dir)).written['memory/notes/idea.md'], 'what the app wrote is known the next time');
  await fs.rm(state);
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(!(await there(state)));
});

await check('a start that finds its port taken writes nothing over what the other one knows', async () => {
  const dir = await archive('taken'), state = path.join(dir, '.alexandria/check.json');
  const other = http.createServer();
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  try {
    await runCheck(dir, { retryMs: 0, synced: false });
    const known = await fs.readFile(state, 'utf8');
    await atomicWriteFile(path.join(dir, 'memory/notes/idea.md'), 'an idea'); // as a start does that puts marks of two computers together
    await assert.rejects(startServer({ archiveDir: dir, port: other.address().port }), { code: 'EADDRINUSE' });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(await fs.readFile(state, 'utf8'), known);
  } finally {
    await new Promise((r) => other.close(r));
  }
});

await check('what you write while the archive is read is known the next time, though the app is stopped at once', async () => {
  const dir = await archive('meanwhile');
  const reading = runCheck(dir, { retryMs: 0, synced: false });
  await new Promise((r) => setImmediate(r));
  await atomicWriteFile(path.join(dir, 'memory/notes/idea.md'), 'an idea');
  await keepWritten(dir); // as when a day is put back
  await reading;
  const { written, checkedAt } = await readState(dir);
  assert.ok(written['memory/notes/idea.md']);
  assert.ok(checkedAt, 'the reading itself is lost');
});

await fs.rm(root, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
