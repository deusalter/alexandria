#!/usr/bin/env node
// A window sends a note and is closed before the answer comes. What it kept is sent again when a book is opened next. By then
// the archive may have the note already, and another window may have written in it, shortened it, or made it private.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { getExclusions, matchExclusion } from '../server/memory/privacy.mjs';
import { makeKeep } from '../ui/reader/keep.js';
import { allEntries, keepEntry } from '../ui/reader/unsaved.js';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-left-notes-'));
const book = path.join(dir, 'books', 'w-tide');
await fs.mkdir(path.join(book, 'text'), { recursive: true });
await fs.writeFile(path.join(book, 'meta.json'), JSON.stringify({ id: 'w-tide', title: 'The Tide', author: 'A. Writer', texts: ['t-tide-1'] }));
await fs.writeFile(path.join(book, 'text', '001.json'), JSON.stringify({ id: 't-tide-1', workId: 'w-tide', n: 1, title: 'One', blocks: Array.from({ length: 40 }, (_, n) => ({ type: 'p', text: `Paragraph ${n + 1} of the tide.` })) }));
const srv = await startServer({ archiveDir: dir, port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
async function api(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(`${method} ${url}: ${res.status} ${data.error}`), { status: res.status, data });
  return data;
}
const post = async (body) => (await api('POST', '/api/annotations', body)).annotation;
const patch = async (a, body) => (await api('PATCH', `/api/annotations/${a.id}`, { ...body, rev: a.rev })).annotation;
let block = 0;
const spot = () => ({ textId: 't-tide-1', block: `t-tide-1:${(block += 1)}`, start: 0, end: 9, quote: 'Paragraph' });
const notesAt = async (at) => (await api('GET', '/api/corpus.json')).annotations.filter((a) => (a.target ?? a.block) === at.block);
const texts = async (at) => (await notesAt(at)).map((a) => a.note || '').sort();
const isPrivate = async (id) => Boolean(matchExclusion(await getExclusions(dir), id, { kind: 'note' }));

/** A browser's storage. */
function storage() {
  const store = new Map();
  return { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } };
}
/** What a window keeps of its notes. */
function page() {
  const local = storage();
  return { ...makeKeep({ local, A: { annotations: [] }, api }), kept: () => allEntries(local)[0].w };
}
/** This computer opens a book, with `left` still kept from a window that is closed. */
async function openedAgain(left, send = api) {
  const local = storage();
  for (const [key, w] of Object.entries(left)) keepEntry(local, key, w);
  const answer = await makeKeep({ local, A: { annotations: [] }, api: send }).recover();
  return { ...answer, left: allEntries(local).map(({ w }) => w) };
}
/** A note that window `from` has sent as `first`, without hearing back, and in which it went on writing. */
async function leftBehind(from, first, later, { sent = true, restarted = false } = {}) {
  const at = spot(), key = `${from} draft-1`, keeper = page();
  keeper.put('draft-1', { ...at, note: first });
  if (sent) keeper.sends('draft-1', first);
  const kept = keeper.kept().sent;
  const made = await post({ ...at, kind: first ? 'note' : 'mark', note: first, key: restarted ? `${key} before the server was started again` : key });
  return { at, made, left: { [key]: { ...at, note: later, id: 'draft-1', from, at: Date.now() - 10_000, ...(sent === null ? {} : { sent: kept }) } } };
}

const FIRST = 'I think the tide', LATER = 'I think the tide had turned';
try {
  for (const restarted of [false, true]) {
    const when = restarted ? ', and the server was started again meanwhile' : '';
    const how = { restarted };
    await check(`what a closed window went on to write is put into the note it had sent${when}`, async () => {
      const { at, made, left } = await leftBehind(`same-${restarted}`, FIRST, LATER, how);
      assert.deepEqual((await openedAgain(left)).left, []);
      assert.deepEqual((await notesAt(at)).map((a) => [a.id, a.note]), [[made.id, LATER]]);
    });

    await check(`a note that another window has shortened, emptied or rewritten stays so, and what was left stands beside it${when}`, async () => {
      for (const other of ['I think', '', 'Something else']) {
        const { at, made, left } = await leftBehind(`${other || 'emptied'}-${restarted}`, FIRST, LATER, how);
        await patch(made, { note: other, kind: other ? 'note' : 'mark' });
        assert.deepEqual((await openedAgain(left)).left, []);
        assert.deepEqual(await texts(at), [LATER, other].sort(), other || 'emptied');
        assert.equal((await notesAt(at)).find((a) => a.id === made.id).note || '', other);
        await openedAgain(left);
        assert.equal((await notesAt(at)).length, 2, 'sent once more, it is not made twice');
      }
    });

    await check(`and is private when that note is${when}`, async () => {
      const { at, made, left } = await leftBehind(`private-${restarted}`, FIRST, LATER, how);
      await api('POST', '/api/privacy/exclusions', { ref: made.id, kind: 'note', label: FIRST });
      await patch(made, { note: 'Rewritten' });
      await openedAgain(left);
      const notes = await notesAt(at);
      assert.equal(notes.length, 2);
      for (const a of notes) assert.ok(await isPrivate(a.id), a.note);
    });
  }

  await check('what another window writes in the very moment stays, and the words that were left wait for you beside it', async () => {
    const { at, made, left } = await leftBehind('moment', FIRST, LATER, { restarted: true });
    const { done, left: still } = await openedAgain(left, async (method, url, body) => {
      if (method === 'PATCH') await patch(made, { note: 'Written this moment' });
      return api(method, url, body);
    });
    assert.deepEqual(await texts(at), ['Written this moment']);
    assert.deepEqual([done[0].conflict, done[0].note, still[0].note], [true, LATER, LATER]);
  });

  await check('a mark that was sent, and then written on, becomes that note', async () => {
    const { at, made, left } = await leftBehind('mark', '', LATER, { restarted: true });
    await openedAgain(left);
    assert.deepEqual((await notesAt(at)).map((a) => [a.id, a.note]), [[made.id, LATER]]);
  });

  await check('a note that was never sent is a new one, whatever stands at the same words', async () => {
    const { at, left } = await leftBehind('never', 'I think', LATER, { sent: false, restarted: true });
    await openedAgain(left);
    assert.deepEqual(await texts(at), ['I think', LATER].sort());
  });

  await check('words kept by an older version of the page, which did not say what it had sent, go into the note they begin with', async () => {
    const { at, left } = await leftBehind('older', FIRST, LATER, { sent: null, restarted: true });
    await openedAgain(left);
    assert.deepEqual(await texts(at), [LATER]);
  });

  await check('a window that hears back neither from the first save nor from the next still has one note', async () => {
    const at = spot(), key = 'flaky draft-1';
    const first = await post({ ...at, kind: 'note', note: 'One', key });
    await patch(first, { note: 'One two', key });
    const again = await post({ ...at, kind: 'note', note: 'One two three', key });
    assert.deepEqual([again.id, await texts(at)], [first.id, ['One two']], 'it is given back, and then changed');
  });

  await check('the page remembers what it has sent, with the words that it keeps, however long they are', async () => {
    const keep = page(), at = spot(), long = 'One. '.repeat(20_000);
    keep.put('draft-2', { ...at, note: long });
    assert.deepEqual(keep.kept().sent, []);
    for (let n = 0; n < 30; n++) keep.sends('draft-2', long + n);
    keep.sends('draft-2', long + 1);
    keep.put('draft-2', { ...at, note: 'One two' });
    assert.deepEqual([keep.kept().note, keep.kept().sent.length], ['One two', 30]);
    assert.ok(JSON.stringify(keep.kept()).length < 2000);
  });
} finally {
  await srv.close();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
