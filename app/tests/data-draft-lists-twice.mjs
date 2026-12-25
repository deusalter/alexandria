#!/usr/bin/env node
// The lists beside the chapters of a draft, written on two computers that were apart: what agents would change, what cannot both
// be true, and what you say of the names. Nobody is asked to choose between two files of data, nothing you settled comes back, and
// both computers come to the same file. Made-up archives only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listSuggestions, settleSuggestions } from '../server/manuscripts/suggestions.mjs';
import { listDisagreements } from '../server/people/disagree.mjs';
import { castFor } from '../server/people/index.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 600)}`); } };
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-lists-twice-')), COPY = '.sync-conflict-20260502-101010-ABCDEFG', MS = 'manuscripts/ms-salt';
const json = (x) => JSON.stringify(x, null, 2);
const suggestion = (id, words, more = {}) => ({ id, agent: 'claude', date: '2026-05-01T10:00:00.000Z', asked: 'Shorter', chapter: 1, kind: 'cut', before: '', words, after: '', instead: '', why: 'It says it twice.', state: 'open', ...more });
const side = (words) => ({ chapter: 1, words, before: '', after: '' });
const against = (id, first, second, more = {}) => ({ id, agent: 'claude', date: '2026-05-01T10:00:00.000Z', name: 'Reyes', about: 'hair', first: side(first), second: side(second), state: 'open', ...more });

let made = 0;
/** The same draft on two computers: each has its own file under the name, and the other's beside it. Both are looked at. */
async function apart(file, mine, theirs, copyName = null) {
  const sides = [];
  for (const [here, there] of [[mine, theirs], [theirs, mine]]) {
    const dir = path.join(tmp, String((made += 1))), at = (rel) => path.join(dir, MS, rel);
    await fs.mkdir(at('.'), { recursive: true });
    await fs.writeFile(at('manuscript.json'), json({ id: 'ms-salt', title: 'Salt', kind: 'novel', parts: [], chapters: [{ id: 'ms-salt/01', n: 1, title: 'The Quay', file: '01-the-quay.md' }] }));
    await fs.writeFile(at('01-the-quay.md'), 'Reyes came down to the quay. The captain said nothing. Reyes laughed, and the captain with him.\n');
    if (here !== null) await fs.writeFile(at(`${file}.json`), typeof here === 'string' ? here : json(here));
    await fs.writeFile(at(copyName || `${file}${COPY}.json`), typeof there === 'string' ? there : json(there));
    const said = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false });
    sides.push({ dir, said, names: (await fs.readdir(at('.'))).sort(), read: async () => JSON.parse(await fs.readFile(at(`${file}.json`), 'utf8')) });
  }
  return sides;
}
const settled = async ([a, b], file) => {
  for (const x of [a, b]) { assert.deepEqual([x.said.conflicts.map((c) => c.relPath), x.said.status.incomplete], [[], []]); assert.deepEqual(x.names, ['01-the-quay.md', 'manuscript.json', `${file}.json`].sort()); }
  assert.deepEqual(await a.read(), await b.read(), 'both computers have the same'); return a.read();
};

try {
  await check('two agents had something to change on two computers: all of it is offered, each under a number of its own', async () => {
    const both = await apart('suggestions', [suggestion('s-0001', 'came down'), suggestion('s-0002', 'said nothing')], [suggestion('s-0001', 'came down'), suggestion('s-0002', 'laughed')]);
    const list = await settled(both, 'suggestions'); assert.deepEqual(list.map((s) => s.words).sort(), ['came down', 'laughed', 'said nothing']); assert.equal(new Set(list.map((s) => s.id)).size, 3, list.map((s) => s.id).join());
    const open = await listSuggestions(both[0].dir, 'ms-salt'), one = open.find((s) => s.words === 'laughed'); assert.equal(open.length, 3);
    await settleSuggestions(both[0].dir, 'ms-salt', { [one.id]: 'left' }); assert.deepEqual((await listSuggestions(both[0].dir, 'ms-salt')).map((s) => s.words).sort(), ['came down', 'said nothing'], 'and answered one by one');
  });
  await check('what you took or left on one computer is not offered again', async () => {
    const list = await settled(await apart('suggestions', [suggestion('s-0001', 'came down', { state: 'taken', settled: '2026-05-02T08:00:00.000Z' })], [suggestion('s-0001', 'came down'), suggestion('s-0002', 'laughed', { state: 'left', settled: '2026-05-02T08:00:00.000Z' })]), 'suggestions');
    assert.deepEqual(list.map((s) => [s.words, s.state]), [['came down', 'taken'], ['laughed', 'left']]);
  });
  await check('a third computer comes later: numbers that were given stay', async () => {
    const [w, x, y] = ['came down', 'laughed', 'said nothing'].map((words) => suggestion('s-0001', words));
    const once = await settled(await apart('suggestions', [w], [x]), 'suggestions'), twice = await settled(await apart('suggestions', once, [y]), 'suggestions'), other = await settled(await apart('suggestions', await settled(await apart('suggestions', [y], [x]), 'suggestions'), [w]), 'suggestions');
    assert.deepEqual(twice, other, 'in whichever order they come'); assert.equal(new Set(twice.map((s) => s.id)).size, 3); assert.deepEqual(await settled(await apart('suggestions', twice, once), 'suggestions'), twice, 'and nothing twice');
  });
  await check('what cannot both be true is there from both, and what you said is meant stays so', async () => {
    const both = await apart('disagreements', [against('d-0001', 'grey hair', 'black hair', { state: 'meant', settled: '2026-05-02T08:00:00.000Z' })], [against('d-0001', 'grey hair', 'black hair'), against('d-0002', 'one boat', 'two boats')]);
    await settled(both, 'disagreements'); assert.deepEqual((await listDisagreements(both[0].dir, 'ms-salt')).map((d) => d.first.words), ['one boat']);
  });
  await check('the names of a draft: all you said on either computer', async () => {
    const both = await apart('people', { people: [{ name: 'Reyes', also: ['the captain'], note: 'limps' }], places: [], threads: [], not: ['Quay'], apart: [] }, { people: [{ name: 'Reyes', also: ['Tomas'] }], places: [{ name: 'The Quay', also: [] }], threads: [], not: ['Salt'], apart: [['Ines', 'Inés B']], mine: 'a line of mine' });
    const said = await settled(both, 'people'); assert.equal(said.people.length, 1); assert.deepEqual([said.people[0].name, [...said.people[0].also].sort(), said.people[0].note], ['Reyes', ['Tomas', 'the captain'], 'limps']);
    assert.deepEqual([said.places.map((p) => p.name), said.apart, said.mine], [['The Quay'], [['Ines', 'Inés B']], 'a line of mine']);
    const cast = await castFor(both[0].dir, 'ms-salt', { now: true }); assert.ok(cast.lines.some((l) => l.name === 'Reyes' && l.count >= 3), JSON.stringify(cast.lines));
  });
  await check('two that you hold apart on one computer are not made one by the other; one under two names becomes one', async () => {
    const said = await settled(await apart('people', { people: [{ name: 'Reyes', also: [] }, { name: 'Tomas', also: [] }], apart: [['Reyes', 'Tomas']] }, { people: [{ name: 'Reyes', also: ['Tomas'] }] }), 'people'); assert.deepEqual(said.people.map((p) => [p.name, p.also]), [['Reyes', []], ['Tomas', []]]);
    const one = await settled(await apart('people', { people: ['Reyes', 'Tomas'] }, { people: [{ name: 'Tomas', also: ['Reyes'] }] }), 'people'); assert.equal(one.people.length, 1); assert.deepEqual([one.people[0].name, ...one.people[0].also].sort(), ['Reyes', 'Tomas']);
  });
  await check('what a hand has written into a list stays, and the files as they were are in the trash', async () => {
    const both = await apart('suggestions', [suggestion('s-0001', 'came down'), 'ask Ines first'], [suggestion('s-0001', 'came down'), { note: 'mine' }]), list = await settled(both, 'suggestions'); assert.deepEqual(list.slice(1), ['ask Ines first', { note: 'mine' }]);
    assert.equal((await fs.readdir(path.join(both[0].dir, '.trash'))).filter((n) => n.includes('suggestions')).length, 2);
  });
  await check('the copy came first, or alone: it is the list', async () => {
    const [here] = await apart('people', null, { people: [{ name: 'Reyes', also: [] }] }); assert.deepEqual([here.said.conflicts.length, (await here.read()).people[0].name], [0, 'Reyes']);
  });
  await check('git wrote two into one file: the same', async () => {
    const both = `<<<<<<< HEAD\n${json([suggestion('s-0001', 'came down')])}\n=======\n${json([suggestion('s-0001', 'laughed')])}\n>>>>>>> other\n`, dir = path.join(tmp, 'git'), at = path.join(dir, MS); await fs.mkdir(at, { recursive: true });
    await fs.writeFile(path.join(at, 'manuscript.json'), json({ id: 'ms-salt', title: 'Salt', kind: 'novel', parts: [], chapters: [] })); await fs.writeFile(path.join(at, 'suggestions.json'), both);
    const { conflicts } = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false }); assert.deepEqual([conflicts.length, JSON.parse(await fs.readFile(path.join(at, 'suggestions.json'), 'utf8')).length], [0, 2]);
  });
  await check('a copy that has not come whole is left alone until it has', async () => {
    const [here] = await apart('suggestions', [suggestion('s-0001', 'came down')], '[{ "id": "s-0001", '); assert.equal((await here.read()).length, 1); assert.ok(here.names.some((n) => n.includes('sync-conflict')), here.names.join());
  });
} finally { await fs.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
