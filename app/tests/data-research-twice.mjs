#!/usr/bin/env node
// Sources and research projects that two computers have changed apart: what was written on either stays, the later one stands
// where both wrote in one field, and both computers come to the same file. Two different books under one key are left for you,
// and notes and quotations made at the same time never get one number. Made-up archives only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProject, createResearchNote, getProject, listResearchNotes } from '../server/scholar/notes.mjs';
import { getSource, listSources } from '../server/scholar/sources.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';

let failed = 0, made = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 600)}`); } };
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-research-twice-')), json = (x) => JSON.stringify(x, null, 2);
const book = (more = {}, updated = '2026-05-01T10:00:00.000Z', own = {}) => ({ id: 'yates-1966', type: 'book', title: 'The Art of Memory', author: [{ family: 'Yates', given: 'Frances' }], ...more, 'x-alexandria': { created: '2026-04-01T10:00:00.000Z', updated, ...own } });
const project = (more = {}) => ({ id: 'proj-tides', title: 'Tides', description: '', manuscriptId: null, created: '2026-04-01T10:00:00.000Z', updated: '2026-05-01T10:00:00.000Z', ...more });

/** The same file on two computers, each with the other's beside its own. Both are looked at. */
async function apart(rel, mine, theirs, suffix = '.sync-conflict-20260502-101010-ABCDEFG') {
  const sides = [];
  for (const [here, there] of [[mine, theirs], [theirs, mine]]) {
    const dir = path.join(tmp, String((made += 1))), at = path.join(dir, ...rel.split('/')); await fs.mkdir(path.dirname(at), { recursive: true });
    await fs.writeFile(at, json(here)); await listSources(dir); // the app has read it already
    await fs.writeFile(at.replace(/\.json$/, `${suffix}.json`), json(there));
    const said = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false });
    sides.push({ dir, said, names: (await fs.readdir(path.dirname(at))).sort(), now: JSON.parse(await fs.readFile(at, 'utf8')) });
  }
  return sides;
}
const settled = ([a, b]) => { for (const x of [a, b]) assert.deepEqual([x.said.conflicts.length, x.said.status.incomplete, x.names.length], [0, [], 1], x.names.join()); assert.deepEqual(a.now, b.now, 'both computers have the same'); return a.now; };

try {
  await check('a source: what you filled in on either, and the later where both wrote', async () => {
    const sides = await apart('scholar/sources/yates-1966.json', book({ publisher: 'Routledge', issued: { 'date-parts': [[1966]] }, custom: { shelf: 'B' } }, '2026-05-02T10:00:00.000Z', { attachments: [{ filename: 'one.pdf' }] }), book({ publisher: 'Rout.', ISBN: '9780226950013', custom: { read: 'twice' } }, '2026-05-01T10:00:00.000Z', { workId: 'w-yates', attachments: [{ filename: 'two.pdf' }] }));
    const now = settled(sides); assert.deepEqual([now.publisher, now.ISBN, now.issued['date-parts'][0][0], now.custom], ['Routledge', '9780226950013', 1966, { read: 'twice', shelf: 'B' }]); assert.deepEqual([now['x-alexandria'].workId, now['x-alexandria'].attachments.length, now['x-alexandria'].updated], ['w-yates', 2, '2026-05-02T10:00:00.000Z']);
    assert.equal((await getSource(sides[1].dir, 'yates-1966')).publisher, 'Routledge', 'and the app shows it at once');
    assert.equal((await fs.readdir(path.join(sides[1].dir, '.trash'))).length, 2, 'the two files as they were are in the trash');
  });
  await check('two different books under one key: you are asked, and both files are as they were', async () => {
    const mine = book(), theirs = book({ title: 'Giordano Bruno' });
    for (const x of await apart('scholar/sources/yates-1966.json', mine, theirs)) { assert.deepEqual([x.said.conflicts.length, x.names.length], [1, 2]); assert.ok([mine.title, theirs.title].includes(x.now.title)); }
  });
  await check('a project: the later title, and the books in its table from both', async () => {
    const sides = await apart('scholar/projects/proj-tides/project.json', project({ title: 'Tides and lamps', updated: '2026-05-03T10:00:00.000Z', tableSources: ['source:yates-1966'], tableChecks: [{ rowKey: 'a', questionId: 'rn-001', found: false }] }), project({ manuscriptId: 'ms-salt', description: 'For the second part.', tableSources: ['work:w-pilots', 'source:yates-1966'] }));
    const now = settled(sides); assert.deepEqual([now.title, now.manuscriptId, now.description, [...now.tableSources].sort(), now.tableChecks.length], ['Tides and lamps', 'ms-salt', 'For the second part.', ['source:yates-1966', 'work:w-pilots'], 1]); assert.equal((await getProject(sides[0].dir, 'proj-tides')).title, 'Tides and lamps');
  });
  await check('whatever a sync program calls the copy, nothing written on either is lost, and there are not two of it', async () => {
    for (const suffix of [' 2', ' (1)', ' - Copy', '-MacBook-Pro', '-DESKTOP-AB12CD3']) {
      const sides = await apart('scholar/sources/yates-1966.json', book({ publisher: 'Routledge' }), book({ ISBN: '9780226950013' }), suffix), now = settled(sides); assert.deepEqual([now.publisher, now.ISBN, (await listSources(sides[0].dir)).length], ['Routledge', '9780226950013', 1], suffix);
      const tides = settled(await apart('scholar/projects/proj-tides/project.json', project({ description: 'For the second part.' }), project({ manuscriptId: 'ms-salt' }), suffix)); assert.deepEqual([tides.description, tides.manuscriptId], ['For the second part.', 'ms-salt'], suffix);
    }
  });
  await check('two projects of which nobody knows when they were made, with other titles, are two', async () => {
    const { created, ...bare } = project();
    for (const x of await apart('scholar/projects/proj-tides/project.json', { ...bare, title: 'Alpha' }, { ...bare, title: 'Beta' })) assert.deepEqual([x.said.conflicts.length, x.names.length], [1, 2]);
  });
  await check('notes written on two computers at one moment have numbers of their own, and stand in the order you wrote them', async () => {
    const all = [];
    for (const name of ['one', 'two']) { const dir = path.join(tmp, name); await createProject(dir, { title: 'Tides' }); for (const title of ['First', 'Second', 'Third', 'Fourth', 'Fifth']) all.push((await createResearchNote(dir, 'proj-tides', { kind: 'question', title })).id); assert.deepEqual((await listResearchNotes(dir, 'proj-tides')).map((n) => n.title), ['First', 'Second', 'Third', 'Fourth', 'Fifth']); }
    assert.equal(new Set(all).size, 10, all.join());
  });
} finally { await fs.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
