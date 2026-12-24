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

/** What a window keeps of its notes. */
function page(send = api) {
  const store = new Map(), local = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const all = () => JSON.parse(store.get('alexandria.unsaved-notes'));
  return {
    ...makeKeep({ local, A: { annotations: [] }, api: send }),
    kept: () => Object.values(all())[0],
    change: (how) => store.set('alexandria.unsaved-notes', JSON.stringify(Object.fromEntries(Object.entries(all()).map(([k, w]) => [k, how(w)])))),
  };
}
/** This computer opens a book, with `left` still kept from a window that is closed. */
async function openedAgain(left, send = api) {
  const store = new Map([['alexandria.unsaved-notes', JSON.stringify(left)]]);
  const local = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const answer = await makeKeep({ local, A: { annotations: [] }, api: send }).recover();
  return { ...answer, left: store.get('alexandria.unsaved-notes') ?? null };
}
/** A note that window `from` has sent as `first`, without hearing back, and in which it went on writing. */
async function leftBehind(from, first, later, { sent = true, restarted = false, before = null, made: reached = true, id = 'draft-1' } = {}) {
  const at = spot(), key = `${from} ${id}`, keeper = page();
  keeper.put(id, { ...at, note: first });
  if (sent) keeper.sends(id, first);
  const kept = keeper.kept().sent;
  if (before) await post({ ...at, kind: 'note', note: before });
  const made = reached && await post({ ...at, kind: first ? 'note' : 'mark', note: first, key: restarted ? `${key} before the server was started again` : key });
  return { at, made, left: { [key]: { ...at, note: later, id, from, at: Date.now() - 10_000, ...(sent === null ? {} : { sent: kept }) } } };
}

const FIRST = 'I think the tide', LATER = 'I think the tide had turned';
try {
  for (const restarted of [false, true]) {
    const when = restarted ? ', and the server was started again meanwhile' : '';
    const how = { restarted };
    await check(`what a closed window went on to write is put into the note it had sent${when}`, async () => {
      const { at, made, left } = await leftBehind(`same-${restarted}`, FIRST, LATER, how);
      assert.equal((await openedAgain(left)).left, null);
      assert.deepEqual((await notesAt(at)).map((a) => [a.id, a.note]), [[made.id, LATER]]);
    });

    await check(`a note that another window has shortened, emptied or rewritten stays so, and what was left stands beside it${when}`, async () => {
      for (const other of ['I think', '', 'Something else']) {
        const { at, made, left } = await leftBehind(`${other || 'emptied'}-${restarted}`, FIRST, LATER, how);
        await patch(made, { note: other, kind: other ? 'note' : 'mark' });
        assert.equal((await openedAgain(left)).left, null);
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

  await check('it is private too when several notes stand on the same words, and only one of them is', async () => {
    const { at, made, left } = await leftBehind('several', FIRST, LATER, { restarted: true, before: 'An open one' });
    await api('POST', '/api/privacy/exclusions', { ref: made.id, kind: 'note', label: FIRST });
    await patch(made, { note: 'Rewritten' });
    await openedAgain(left);
    const its = Object.fromEntries(await Promise.all((await notesAt(at)).map(async (a) => [a.note, await isPrivate(a.id)])));
    assert.deepEqual(its, { 'An open one': false, Rewritten: true, [LATER]: true });
  });

  await check('also when the book, the chapter or all notes were private then, and are not any more', async () => {
    for (const wider of [{ ref: 'w-tide', kind: 'work' }, { ref: 't-tide-1', kind: 'text' }, { ref: 'all:notes', kind: 'scope' }]) {
      const { at, made, left } = await leftBehind(wider.ref, FIRST, LATER, { restarted: true, before: 'An open one' });
      await api('POST', '/api/privacy/exclusions', { ref: made.id, kind: 'note', label: FIRST });
      await api('POST', '/api/privacy/exclusions', { ...wider, label: 'All of it' });
      await patch(made, { note: 'Rewritten' });
      await openedAgain(left);
      await api('DELETE', `/api/privacy/exclusions?ref=${encodeURIComponent(wider.ref)}`);
      const its = Object.fromEntries(await Promise.all((await notesAt(at)).map(async (a) => [a.note, await isPrivate(a.id)])));
      assert.deepEqual(its, { 'An open one': false, Rewritten: true, [LATER]: true }, wider.ref);
    }
  });

  await check('and never takes the leave of a note that you opened in a book that is private', async () => {
    const { at, made, left } = await leftBehind('opened', FIRST, LATER, { restarted: true, before: 'An open one' });
    const [open] = await notesAt(at);
    await api('POST', '/api/privacy/exclusions', { ref: 'w-tide', kind: 'work', label: 'The Tide' });
    await api('POST', '/api/privacy/exclusions', { ref: open.id, kind: 'note', allow: true });
    await patch(made, { note: 'Rewritten' });
    await openedAgain(left);
    const shut = async (a) => Boolean(matchExclusion(await getExclusions(dir), a.id, { kind: 'note', workId: 'w-tide', textId: 't-tide-1' }));
    const its = Object.fromEntries(await Promise.all((await notesAt(at)).map(async (a) => [a.note, await shut(a)])));
    await api('DELETE', '/api/privacy/exclusions?ref=w-tide');
    assert.deepEqual(its, { 'An open one': false, Rewritten: true, [LATER]: true });
  });

  await check('and when a closed window had not sent it yet, and the answer to the one that did was lost too', async () => {
    const { at, left } = await leftBehind('closed', FIRST, FIRST, { sent: false, made: false, id: 'draft-9' });
    assert.deepEqual(left['closed draft-9'].sent, []);
    const lost = await openedAgain(left, async (method, url, body) => {
      const answer = await api(method, url, body);
      if (method === 'POST') throw new Error('The answer is lost');
      return answer;
    });
    assert.equal(lost.refused, 1);
    const [made] = await notesAt(at);
    await api('POST', '/api/privacy/exclusions', { ref: made.id, kind: 'note', label: FIRST });
    await patch(made, { note: 'Rewritten' });
    await openedAgain(JSON.parse(lost.left), (method, url, body) => api(method, url, body && 'key' in body ? { ...body, key: 'after the server was started again ' + body.key } : body));
    const notes = await notesAt(at);
    assert.deepEqual(notes.map((a) => a.note).sort(), [FIRST, 'Rewritten'].sort());
    for (const a of notes) assert.ok(await isPrivate(a.id), a.note);
  });

  /** The first save reaches the archive, and its answer is lost. Then the note is made private and written anew, and the server started again. */
  const lostAnswer = (at) => async (method, url, body) => {
    const answer = await api(method, url, body);
    if (method !== 'POST') return answer;
    await api('POST', '/api/privacy/exclusions', { ref: answer.annotation.id, kind: 'note', label: FIRST });
    await patch(answer.annotation, { note: 'Rewritten' });
    throw new Error('The answer is lost');
  };
  const restarted = (method, url, body) => api(method, url, body && 'key' in body ? { ...body, key: `after the start ${body.key}` } : body);
  const allPrivate = async (at, words) => {
    const notes = await notesAt(at);
    assert.deepEqual(notes.map((a) => a.note).sort(), words.sort());
    for (const a of notes) assert.ok(await isPrivate(a.id), a.note);
  };

  await check('and when two windows bring the same words at the same moment', async () => {
    const { at, left } = await leftBehind('both', FIRST, FIRST, { sent: false, made: false, id: 'draft-10' });
    const store = new Map([['alexandria.unsaved-notes', JSON.stringify(left)]]);
    const local = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    let bothLooked, go;
    const looked = new Promise((done) => { bothLooked = done; }), first = new Promise((done) => { go = done; });
    const one = makeKeep({ local, A: { annotations: [] }, api: async (method, url, body) => { if (method === 'GET') await looked; return lostAnswer(at)(method, url, body); } }).recover();
    const { makeKeep: another } = await import('../ui/reader/keep.js?another');
    const two = another({ local, A: { annotations: [] }, api: async (method, url, body) => { if (method === 'GET') { bothLooked(); await first; } return restarted(method, url, body); } }).recover();
    assert.equal((await one).refused, 1);
    go();
    await two;
    await allPrivate(at, [FIRST, 'Rewritten']);
  });

  await check('and when a save of the window itself is still on its way', async () => {
    const at = spot(), send = lostAnswer(at), keep = page(restarted);
    keep.put('draft-11', { ...at, note: FIRST });
    keep.during(Promise.resolve().then(() => { keep.sends('draft-11', FIRST); return send('POST', '/api/annotations', { ...at, kind: 'note', note: FIRST, key: keep.name('draft-11') }); })).catch(() => {});
    await keep.recover();
    await allPrivate(at, [FIRST, 'Rewritten']);
  });

  await check('what another place says was sent is not taken away when a window sends too', async () => {
    const at = spot(), keep = page();
    keep.put('draft-12', { ...at, note: FIRST });
    keep.change((w) => ({ ...w, sent: ['told by another'] }));
    keep.put('draft-12', { ...at, note: LATER });
    keep.sends('draft-12', LATER);
    assert.equal(keep.kept().sent.length, 2);
    assert.ok(keep.kept().sent.includes('told by another'));
  });

  await check('and when the window that kept it is still open, and has not seen what the archive has', async () => {
    const at = spot(), keep = page();
    keep.put('draft-3', { ...at, note: FIRST });
    assert.equal(keep.sends('draft-3', FIRST), false);
    const made = await post({ ...at, kind: 'note', note: FIRST, key: 'before the server was started again' });
    keep.put('draft-3', { ...at, note: LATER });
    await api('POST', '/api/privacy/exclusions', { ref: made.id, kind: 'note', label: FIRST });
    await patch(made, { note: 'Rewritten' });
    await keep.recover();
    const notes = await notesAt(at);
    assert.deepEqual(notes.map((a) => a.note).sort(), [LATER, 'Rewritten'].sort());
    for (const a of notes) assert.ok(await isPrivate(a.id), a.note);
  });

  await check('a new note on the words of a private one is not private for that', async () => {
    const at = spot(), keep = page();
    const shut = await post({ ...at, kind: 'note', note: 'Mine alone' });
    await api('POST', '/api/privacy/exclusions', { ref: shut.id, kind: 'note', label: 'Mine alone' });
    keep.put('draft-4', { ...at, note: 'A second thought' });
    await keep.recover();
    const other = (await notesAt(at)).find((a) => a.id !== shut.id);
    assert.deepEqual([other.note, await isPrivate(other.id)], ['A second thought', false]);
    keep.put('draft-5', { ...at, note: '' });
    assert.deepEqual([keep.sends('draft-5', ''), keep.sends('draft-5', 'One')], [false, true], 'the page says when it sends one again');
  });

  await check('what another window writes in the very moment stays, and the words that were left wait for you beside it', async () => {
    const { at, made, left } = await leftBehind('moment', FIRST, LATER, { restarted: true });
    const { done, left: still } = await openedAgain(left, async (method, url, body) => {
      if (method === 'PATCH') await patch(made, { note: 'Written this moment' });
      return api(method, url, body);
    });
    assert.deepEqual(await texts(at), ['Written this moment']);
    assert.deepEqual([done[0].conflict, done[0].note, JSON.parse(still)['moment draft-1'].note], [true, LATER, LATER]);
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
