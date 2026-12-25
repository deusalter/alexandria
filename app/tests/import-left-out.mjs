#!/usr/bin/env node
// A book that came in with an earlier version, which left out a preface that stood beside the contents, gets it as a chapter
// of its own: once, in its place, with nothing else of the book changed. It can be taken out again, and then stays out.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, getWorkTexts, loadArchive } from '../server/archive.mjs';
import { bringLeftOut, getCheck, resolveCheck, runCheck, stopCheckScheduler } from '../server/check/index.mjs';
import { importBuffer } from '../server/import/index.mjs';
import { askAgain, leaveOut, lookForLeftOut, takeLeftOut } from '../server/import/left-out.mjs';
import { restoreWork, trashWork } from '../server/import/works.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { FOR, hillAsBefore, hillFile, ROAD, WATER, WHY } from './helpers/hill-book.mjs';

let failed = 0; const made = [];
async function check(name, fn) {
  const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-left-')); made.push(archive);
  try { await fn(archive); console.log(`PASS: ${name}`); } catch (err) { failed++; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); }
}
const json = async (...p) => JSON.parse(await fs.readFile(path.join(...p), 'utf8'));
/** Every file of the archive but its caches, by name. */
async function filesOf(dir, under = '') {
  const out = {};
  for (const e of await fs.readdir(path.join(dir, under), { withFileTypes: true })) { const rel = path.posix.join(under, e.name); if (e.isDirectory()) { if (!/^\.(alexandria|trash)$/.test(e.name)) Object.assign(out, await filesOf(dir, rel)); } else out[rel] = (await fs.readFile(path.join(dir, rel))).toString('base64'); }
  return out;
}
const said = async (dir) => Promise.all((await fs.readdir(path.join(dir, 'text'))).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(async (f) => { const t = await json(dir, 'text', f); return [t.title, t.blocks.filter((b) => b.kind !== 'image').map((b) => b.text).filter(Boolean).join(' ')]; }));
const BEFORE = [['For the valley', FOR], ['On Stones', ROAD], ['On Water', WATER]], AFTER = [BEFORE[0], ['Preface', WHY.join(' ')], ...BEFORE.slice(1)], META = 'books/w-the-hill/meta.json';

await check('the preface comes in its place, and nothing that is there changes: no chapter, no number, no mark, no reading place', async (archive) => {
  const { dir } = await hillAsBefore(archive); await fs.mkdir(path.join(archive, 'notes'), { recursive: true });
  await fs.writeFile(path.join(archive, 'notes', 'w-the-hill.jsonl'), JSON.stringify({ id: 'a-1', target: 't-the-hill-2:1', kind: 'highlight', quote: 'each family its own part', note: 'Ours was the third bend.', date: '2026-12-22' }) + '\n');
  await fs.writeFile(path.join(archive, 'state.json'), JSON.stringify({ 'place.w-the-hill': { textId: 't-the-hill-3', block: 't-the-hill-3:1', at: 12, book: .8 }, 'last.reader': 't-the-hill-3' }));
  const was = await filesOf(archive), old = await json(dir, 'meta.json');
  assert.deepEqual(await bringLeftOut(archive), ['books/w-the-hill']);
  const is = await filesOf(archive); assert.deepEqual(Object.keys(is).filter((f) => was[f] !== is[f]).sort(), [META, 'books/w-the-hill/text/001a.json']);
  assert.deepEqual(await said(dir), AFTER);
  const { addedLater, textIds, toc, ...rest } = await json(dir, 'meta.json'), { textIds: ids, toc: contents, ...before } = old;
  assert.deepEqual(rest, before); assert.deepEqual(textIds, ['t-the-hill-1', 't-the-hill-pre-1', 't-the-hill-2', 't-the-hill-3']); assert.deepEqual(textIds.filter((id) => id !== 't-the-hill-pre-1'), ids);
  assert.deepEqual(toc.map((n) => [n.label, n.textId]), [['For the valley', 't-the-hill-1'], ['Preface', 't-the-hill-pre-1'], ['On Stones', 't-the-hill-2'], ['On Water', 't-the-hill-3']]); assert.deepEqual(toc.filter((n) => n.textId !== 't-the-hill-pre-1'), contents);
  assert.deepEqual(addedLater, { texts: [{ id: 't-the-hill-pre-1', title: 'Preface', file: '001a.json' }] });
  const text = await json(dir, 'text', '001a.json'); assert.ok(text.blocks.every((b) => b.id.startsWith('t-the-hill-pre-1:')) && !JSON.stringify(text).includes('t-the-hill-2'), 'a paragraph has the name of another');
  await runCheck(archive, { retryMs: 0 }); assert.deepEqual((await getCheck(archive)).items, [], 'the check finds something wrong with the book');
  assert.deepEqual(await bringLeftOut(archive), []); assert.deepEqual(await filesOf(archive), is);
});

await check('the app reads the book in that order, and the mark is where it was', async (archive) => {
  await hillAsBefore(archive); await fs.mkdir(path.join(archive, 'notes'), { recursive: true });
  await fs.writeFile(path.join(archive, 'notes', 'w-the-hill.jsonl'), JSON.stringify({ id: 'a-1', target: 't-the-hill-2:1', kind: 'highlight', quote: 'each family its own part', date: '2026-12-22' }) + '\n');
  await loadArchive(archive, { forceSync: true }); await bringLeftOut(archive); const { annotations, works } = await loadArchive(archive, { forceSync: true });
  assert.deepEqual((await getWorkTexts(archive, 'w-the-hill')).map((t) => [t.id, t.title]), [['t-the-hill-1', 'For the valley'], ['t-the-hill-pre-1', 'Preface'], ['t-the-hill-2', 'On Stones'], ['t-the-hill-3', 'On Water']]);
  assert.deepEqual(works.map((w) => w.addedLater.texts.map((t) => t.title)), [['Preface']]); assert.equal(annotations.find((a) => a.id === 'a-1').textId, 't-the-hill-2');
});

await check('taken out it is in the trash, the book is as it was, and it is not brought a second time; taken back it is there again', async (archive) => {
  const { dir } = await hillAsBefore(archive), was = await filesOf(archive), old = await json(dir, 'meta.json');
  await bringLeftOut(archive); const with1 = await filesOf(archive);
  await takeLeftOut(archive, 'w-the-hill'); const now = await filesOf(archive), { addedLater, ...rest } = await json(dir, 'meta.json');
  assert.deepEqual(rest, old); assert.deepEqual(addedLater, { texts: [] }); assert.deepEqual({ ...now, [META]: 0 }, { ...was, [META]: 0 });
  const trash = await fs.readdir(path.join(archive, '.trash')); assert.equal(trash.length, 1); assert.match(await fs.readFile(path.join(archive, '.trash', trash[0]), 'utf8'), /nobody else would write it/);
  await fs.rm(path.join(archive, '.alexandria'), { recursive: true, force: true }); assert.deepEqual(await bringLeftOut(archive), []);
  await askAgain(archive, 'w-the-hill'); assert.deepEqual(await bringLeftOut(archive, { dirs: ['books/w-the-hill'] }), ['books/w-the-hill']); assert.deepEqual(await filesOf(archive), with1);
  await assert.rejects(takeLeftOut(archive, '../w-the-hill')); await assert.rejects(takeLeftOut(archive, 'w-none'), /Nothing was added/);
});

await check('a chapter you took out stays out, a book that has its preface gets no second one, and a book that is changed meanwhile is left alone', async (archive) => {
  const { dir } = await hillAsBefore(archive), old = await json(dir, 'meta.json');
  await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ ...old, textIds: old.textIds.slice(0, 2), toc: old.toc.slice(0, 2) }, null, 2)); await fs.rm(path.join(dir, 'text', '003.json'));
  await bringLeftOut(archive); assert.deepEqual(await said(dir), AFTER.slice(0, 3));
  const { work } = await importBuffer(archive, hillFile(), 'another-hill.epub', { workIdOverride: 'w-another-hill' }), today = await filesOf(archive, 'books/' + work.id); assert.deepEqual(await bringLeftOut(archive), []); assert.deepEqual(await filesOf(archive, 'books/' + work.id), today);
  const other = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-left-')); made.push(other); const it = await hillAsBefore(other), { found } = await lookForLeftOut(other); assert.equal(found.length, 1);
  await fs.writeFile(path.join(it.dir, 'meta.json'), JSON.stringify({ ...await json(it.dir, 'meta.json'), title: 'The Hill, mine' }, null, 2)); const { addLeftOut } = await import('../server/import/left-out.mjs'), mine = await filesOf(other); assert.equal(await addLeftOut(other, found[0]), false); assert.deepEqual(await filesOf(other), mine);
});

await check('a chapter of it that is lost is known to the check by its own file, and one after it by its number', async (archive) => {
  const { dir } = await hillAsBefore(archive); await bringLeftOut(archive); await runCheck(archive, { retryMs: 0 });
  await fs.rm(path.join(dir, 'text', '001a.json')); await fs.rm(path.join(dir, 'text', '003.json')); await runCheck(archive, { retryMs: 0 });
  const { items } = await getCheck(archive); assert.equal(items.length, 1); assert.match(items[0].problem, /2 chapters are gone/); assert.match(items[0].detail, /Preface, On Water/);
});

await check('the check puts no chapter in the place of another when one after it is lost or spoiled, and puts two that changed places back in order', async (archive) => {
  const { dir } = await hillAsBefore(archive), at = (n) => path.join(dir, 'text', n), look = async () => { await runCheck(archive, { retryMs: 0 }); return (await getCheck(archive)).items; }; await bringLeftOut(archive);
  const [road, water] = await Promise.all(['002.json', '003.json'].map((n) => fs.readFile(at(n))));
  await fs.rm(at('003.json')); let [it] = await look(); assert.match(it.problem, /On Water/); assert.notEqual(it.fix?.kind, 'book', 'it offers a chapter that is another');
  await fs.writeFile(at('003.json'), water); await fs.writeFile(at('002.json'), '{"id": "t-the-hi'); [it] = await look(); assert.match(it.problem, /On Stones/); assert.notEqual(it.fix?.kind, 'book', 'it offers a chapter that is another');
  await fs.writeFile(at('002.json'), water); await fs.writeFile(at('003.json'), road); [it] = await look(); assert.equal(it.problem, 'Its chapters are out of order.'); await resolveCheck(archive, { id: it.id });
  assert.deepEqual(await fs.readFile(at('002.json')), road); assert.deepEqual(await fs.readFile(at('003.json')), water); assert.equal((await json(dir, 'text', '001a.json')).title, 'Preface');
});

await check('brought back from the trash under another name, the book still knows which chapter came later, and gives it out', async (archive) => {
  const { dir, id } = await hillAsBefore(archive); await bringLeftOut(archive); const { id: trashId } = await trashWork(archive, id);
  await fs.mkdir(dir, { recursive: true }); await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ id, title: 'Another', textIds: [] }));
  const { work } = await restoreWork(archive, trashId), copy = path.join(archive, 'books', work.id); assert.notEqual(work.id, id); assert.deepEqual(await said(copy), AFTER);
  const ids = (await json(copy, 'meta.json')).textIds; assert.deepEqual(work.addedLater.texts.map((t) => t.id), [ids[1]]);
  await takeLeftOut(archive, work.id); const now = await json(copy, 'meta.json'); assert.deepEqual(await said(copy), BEFORE); assert.deepEqual(now.textIds, ids.filter((x) => x !== ids[1])); assert.equal(now.toc.length, 3);
});

await check('when it cannot be brought back, it stays taken out as you left it', async (archive) => {
  const { dir, id } = await hillAsBefore(archive), dirs = { dirs: ['books/w-the-hill'] }; await bringLeftOut(archive); await takeLeftOut(archive, id); const was = await filesOf(archive), file = await fs.readFile(path.join(dir, 'source.epub'));
  await fs.rm(path.join(dir, 'source.epub')); await askAgain(archive, id); assert.deepEqual(await bringLeftOut(archive, dirs), []); await leaveOut(archive, id);
  await fs.writeFile(path.join(dir, 'source.epub'), file); assert.deepEqual(await filesOf(archive), was); assert.deepEqual(await bringLeftOut(archive), []);
});

for (const dir of made) { await stopCheckScheduler(dir).catch(() => {}); closeNoteIndex(dir); await closeArchiveIndex(dir)?.catch?.(() => {}); await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
