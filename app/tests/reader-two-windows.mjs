#!/usr/bin/env node
// Words of a note that the archive does not have yet, with the book open in several windows: no window may take another's
// away. A window hears late of what the others write (each has its own picture of the browser's storage), one may crash,
// and all may be closed at once.
import assert from 'node:assert/strict';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err).replace(/\s+/g, ' ').trim().slice(0, 600)}`);
  }
}

// ---- a browser: storage that reaches the other windows only when `news()` is called, and its locks ----
let browser, turn = 0;
const newBrowser = () => { browser = { disk: new Map(), windows: new Set(), locks: new Set() }; };
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { locks: {
    request: (name) => { browser.locks.add(name); browser.opening?.locks.push(name); return new Promise(() => {}); },
    query: async () => ({ held: [...browser.locks].map((name) => ({ name })), pending: [] }),
  } },
});
/** All windows hear of all that was written, in the order in which it was. */
const news = () => { for (const w of browser.windows) { for (const [k, v] of w.late.splice(0)) if (v === null) w.sees.delete(k); else w.sees.set(k, v); } };

async function openWindow(archive) {
  const w = { sees: new Map(browser.disk), late: [], locks: [] };
  const write = (k, v) => {
    for (const map of [w.sees, browser.disk]) if (v === null) map.delete(k); else map.set(k, v);
    for (const other of browser.windows) if (other !== w) other.late.push([k, v]);
  };
  const local = {
    get length() { return w.sees.size; },
    key: (i) => [...w.sees.keys()][i] ?? null,
    getItem: (k) => w.sees.get(k) ?? null,
    setItem: (k, v) => write(k, String(v)),
    removeItem: (k) => write(k, null),
  };
  browser.windows.add(w);
  browser.opening = w;
  const { makeKeep } = await import(`../ui/reader/keep.js?window=${++turn}`);
  const ctx = { A: { annotations: archive.notes.map((n) => ({ ...n })) }, api: archive.api, local, unsaved() {}, remember() {} };
  const keep = makeKeep(ctx);
  browser.opening = null;
  await new Promise((r) => setTimeout(r)); // it has looked which windows are open
  return Object.assign(w, { keep, local, ctx, close() { browser.windows.delete(w); for (const name of w.locks) browser.locks.delete(name); } });
}

/** An archive with one note, that refuses a change of a note which is not the one it has. */
function newArchive({ shut = false } = {}) {
  const at = { textId: 't-1', block: 't-1:4', start: 0, end: 5, quote: 'water' };
  const archive = { shut, notes: [{ id: 'a-1', ...at, target: at.block, note: 'As it was', rev: 'r0' }], at };
  let n = 0;
  archive.api = async (method, url, body) => {
    if (archive.shut) throw Object.assign(new Error('No'), { status: 500 });
    if (url === '/api/corpus.json') return { annotations: archive.notes.map((x) => ({ ...x })) };
    if (method === 'POST') { const note = { ...body, id: `a-${archive.notes.length + 1}`, target: body.block, rev: `r${++n}` }; archive.notes.push(note); return { annotation: { ...note } }; }
    const note = archive.notes.find((x) => url.endsWith(`/${x.id}`));
    if (body.rev && body.rev !== note.rev) throw Object.assign(new Error('Changed'), { status: 409, data: { annotation: { ...note } } });
    Object.assign(note, { note: body.note, rev: `r${++n}` });
    return { annotation: { ...note } };
  };
  return archive;
}
const type = (w, archive, note, id = 'a-1') => w.keep.put(id, { ...archive.at, note, rev: 'r0' });
/** Everything that stands in the browser's storage: whatever the form, the words must be in it. */
const stored = () => [...browser.disk.values()].join('\n');
const holds = (...texts) => { for (const t of texts) assert.ok(stored().includes(JSON.stringify(t).slice(1, -1)), `“${t}” is gone from ${stored()}`); };

await check('two windows write in one note at the same moment, letter by letter: the words of both are kept', async () => {
  for (const every of [1, 2, 3, 7, Infinity]) {
    newBrowser();
    const archive = newArchive(), a = await openWindow(archive), b = await openWindow(archive);
    const [mine, yours] = ['The tide was out.', 'The tide had turned, and nobody saw it.'];
    for (let i = 1; i <= Math.max(mine.length, yours.length); i++) {
      type(a, archive, mine.slice(0, i));
      type(b, archive, yours.slice(0, i));
      if (i % every === 0) news();
      holds(mine.slice(0, i), yours.slice(0, i));
    }
  }
});

await check('a window that has saved its words takes only those away', async () => {
  newBrowser();
  const archive = newArchive(), a = await openWindow(archive), b = await openWindow(archive);
  type(a, archive, 'Words of the first');
  news();
  type(b, archive, 'Words of the sec');
  news();
  type(b, archive, 'Words of the second');
  a.keep.drop('a-1');
  holds('Words of the second');
  type(a, archive, 'And more of the first');
  b.keep.drop('a-1');
  holds('And more of the first');
});

await check('a window leaves the words of another alone as long as that is open, also when it has more to say than the archive', async () => {
  newBrowser();
  const archive = newArchive(), a = await openWindow(archive);
  type(a, archive, 'Being written');
  archive.notes[0] = { ...archive.notes[0], note: 'Changed by an agent', rev: 'r9' };
  const b = await openWindow(archive);
  const found = b.keep.find('a-1', 'r9', archive.at);
  if (found) b.keep.put('a-1', { ...archive.at, note: found.entry.note, rev: 'r0', conflict: true }, found.key);
  b.keep.drop('a-1', found?.key); // “Use newer”, there
  holds('Being written'); // the window that is still open may crash now
  type(a, archive, 'Being written still');
  await b.keep.recover();
  holds('Being written still');
  assert.equal(archive.notes[0].note, 'Changed by an agent');
});

await check('one window crashes: the other brings its words, and keeps its own', async () => {
  newBrowser();
  const archive = newArchive({ shut: true }), a = await openWindow(archive), b = await openWindow(archive);
  type(b, archive, 'Of the one that stays');
  type(a, archive, 'Of the one that crashed');
  a.close();
  news();
  await b.keep.recover();
  holds('Of the one that crashed', 'Of the one that stays');
  archive.shut = false;
  const { done } = await b.keep.recover();
  const said = [archive.notes[0].note, stored(), ...done.map((x) => x.note)].join('\n');
  for (const words of ['Of the one that crashed', 'Of the one that stays']) assert.ok(said.includes(words), `“${words}” is gone: ${said}`);
});

await check('both are closed: the next window has the words of both', async () => {
  newBrowser();
  const archive = newArchive(), a = await openWindow(archive), b = await openWindow(archive);
  type(a, archive, 'From the first');
  type(b, archive, 'From the second');
  a.keep.put('draft-1', { ...archive.at, block: 't-1:9', note: 'A new one' });
  a.close();
  b.close();
  const c = await openWindow(archive);
  const { done } = await c.keep.recover();
  assert.ok(archive.notes.some((x) => x.note === 'A new one'), 'the new note is in the archive');
  const [saved] = archive.notes, other = done.find((x) => x.conflict);
  assert.deepEqual([saved.note, other?.note].sort(), ['From the first', 'From the second'], 'one is saved, and the other stands beside it');
  holds(other.note);
  const { entry, key } = c.keep.find('a-1', saved.rev, archive.at); // the page shows both, and you decide
  assert.equal(entry.note, other.note);
  c.keep.put('a-1', { ...archive.at, note: entry.note, rev: 'r0', conflict: true }, key);
  holds(other.note);
  c.keep.drop('a-1', key);
  assert.equal(stored(), '', 'nothing is left behind');
});

await check('a page that is loaded again finds its words, though its lock from before is still there for a moment', async () => {
  newBrowser();
  const archive = newArchive(), a = await openWindow(archive);
  a.keep.put('a-1', { ...archive.at, note: 'Mine', rev: 'r0', conflict: true });
  archive.notes[0] = { ...archive.notes[0], note: 'Theirs', rev: 'r9' };
  browser.windows.delete(a);
  const b = await openWindow(archive);
  setTimeout(() => a.close(), 100);
  const { done } = await b.keep.recover();
  assert.deepEqual(done.map((x) => [x.conflict, x.note, x.current.note]), [[true, 'Mine', 'Theirs']]);
});

await check('no room for more: what is there stays', async () => {
  newBrowser();
  const archive = newArchive(), a = await openWindow(archive);
  type(a, archive, 'Before the crash');
  archive.notes[0] = { ...archive.notes[0], note: 'Theirs', rev: 'r9' };
  a.close();
  const c = await openWindow(archive), { key, entry } = c.keep.find('a-1', 'r9', archive.at);
  c.local.setItem = () => { throw new Error('QuotaExceededError'); };
  c.keep.put('a-1', { ...archive.at, note: `${entry.note}, and more`, conflict: true }, key);
  holds('Before the crash');
});

await check('words kept by the version before this one are found', async () => {
  newBrowser();
  const archive = newArchive();
  browser.disk.set('alexandria.unsaved-notes', JSON.stringify({ 'gone a-1': { ...archive.at, id: 'a-1', note: 'From before', from: 'gone', at: 5, rev: 'r0' }, 'gone draft-2': { ...archive.at, block: 't-1:7', id: 'draft-2', note: 'New then', from: 'gone', at: 6 } }));
  const a = await openWindow(archive);
  await a.keep.recover();
  assert.deepEqual(archive.notes.map((x) => x.note), ['From before', 'New then']);
  assert.equal(stored(), '');
});

await check('words that wait for your choice are never sent, not even when the archive has what they began from', async () => {
  for (const rev of ['r0', undefined]) {
    newBrowser();
    const archive = newArchive(), a = await openWindow(archive);
    a.keep.put('a-1', { ...archive.at, note: 'Mine', ...(rev && { rev }), conflict: true });
    a.close();
    const b = await openWindow(archive);
    for (let i = 0; i < 2; i++) assert.deepEqual((await b.keep.recover()).done.map((x) => [x.conflict, x.note, x.current.note]), [[true, 'Mine', 'As it was']]);
    assert.equal(archive.notes[0].note, 'As it was');
    holds('Mine');
  }
});

await check('words sent for a window that is gone are another’s: what this one writes may not go over them', async () => {
  newBrowser();
  const archive = newArchive(), a = await openWindow(archive), b = await openWindow(archive);
  type(a, archive, 'Of the one that is closed');
  news();
  a.close();
  type(b, archive, 'Of the one that stays');
  const { done } = await b.keep.recover(), first = done.find((x) => x.note === 'Of the one that is closed');
  assert.equal(first.theirs, true);
  assert.equal(await b.keep.own({ ...archive.notes[0] }), false);
  assert.deepEqual(done.filter((x) => x.conflict).map((x) => [x.note, x.current.note]), [['Of the one that stays', 'Of the one that is closed']]);
  holds('Of the one that stays');
});

await check('a new note is found again by its words: what was written there since is not gone over', async () => {
  newBrowser();
  const archive = newArchive(), a = await openWindow(archive), b = await openWindow(archive), whole = 'The tide had turned.';
  a.keep.sends('draft-1', 'The tide');
  a.keep.put('draft-1', { ...archive.at, note: whole });
  news();
  a.close();
  const { api } = archive;
  // The beginning of these words is in the archive, and grows between the look and the change.
  await api('POST', '/api/annotations', { ...archive.at, note: 'The tide' });
  const ctxApi = async (method, url, body) => {
    if (method === 'PATCH') await api('PATCH', '/api/annotations/a-2', { note: 'The tide went out.' });
    return api(method, url, body);
  };
  b.ctx.api = ctxApi;
  const { done } = await b.keep.recover();
  assert.equal(archive.notes[1].note, 'The tide went out.');
  assert.deepEqual(done.map((x) => [x.conflict, x.note, x.current?.note]), [[true, whole, 'The tide went out.']]);
  holds(whole);
});

await check('a tab from before that is still open: its newer words count, and without room nothing leaves its record', async () => {
  newBrowser();
  const archive = newArchive(), OLD = 'alexandria.unsaved-notes', record = (note, at) => JSON.stringify({ 'old a-1': { ...archive.at, id: 'a-1', note, from: 'old', at, rev: 'r0' } });
  const { allEntries } = await import('../ui/reader/unsaved.js');
  const { local } = await openWindow(archive);
  for (const [note, at] of [['He', 5], ['Hello, world', 6]]) {
    local.setItem(OLD, record(note, at));
    assert.deepEqual(allEntries(local).map((x) => x.w.note), [note]);
    assert.equal(local.getItem(OLD), null);
  }
  const { setItem } = local;
  setItem(OLD, record('Hello, world, again', 7));
  local.setItem = (k, v) => { if (k !== OLD) throw new Error('QuotaExceededError'); setItem(k, v); };
  allEntries(local);
  holds('Hello, world, again');
  local.setItem = setItem;
  assert.deepEqual(allEntries(local).map((x) => x.w.note), ['Hello, world, again']);
});

console.log(failed ? `failed: ${failed}` : 'all passed');
process.exit(failed ? 1 : 0);
