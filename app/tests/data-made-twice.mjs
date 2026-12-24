#!/usr/bin/env node
// What agents made on two computers that were apart: errands, looks of the graph, morning pages. Nobody is asked to
// choose between two files of data, nothing is lost, and both computers come to the same files. Made-up archives only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listErrands } from '../server/agents/errands.mjs';
import { listCompositions } from '../server/compositions.mjs';
import { readMorning } from '../server/morning.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 500)}`);
  }
};
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-made-twice-'));
const claim = (id, text, state = 'open') => ({ id, text, evidence: [], supported: true, state });
const errand = (question, more = {}) => ({ id: 'e-001', agent: 'claude', question, asked: '2026-05-01T10:00:00.000Z', at: '2026-05-01T10:05:00.000Z', state: 'done', books: [], calls: { planned: 1, made: 1, ceiling: 5 }, parts: [], skipped: [], findings: [], answer: { at: '2026-05-01T10:05:00.000Z', answered: 'yes', claims: [claim('c-1', `About ${question}`)] }, ...more });
const look = (title, made) => ({ graph: 'planet', title, colours: { fog: '#8d99a3', lamp: '#ffb54a' }, names: { near: '1 - age' }, land: { colour: 'mix(fog, lamp, near)' }, reason: 'What you read last burns like a lamp.', agent: 'claude', made });
const morning = (at, title) => ({ day: '2026-05-01', at, agent: 'claude', stands: '', do: [{ verb: 'morning.compose', title }] });
const jpeg = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, n)]);
const json = (x) => JSON.stringify(x, null, 2);
const COPY = '.sync-conflict-20260502-101010-ABCDEFG';

/** An archive with these files; `pass` lets the sync look at it; `files` are the names in a folder. */
async function made(name, files) {
  const dir = path.join(tmp, name);
  const at = (rel) => path.join(dir, rel);
  for (const [rel, words] of Object.entries(files)) {
    await fs.mkdir(path.dirname(at(rel)), { recursive: true });
    await fs.writeFile(at(rel), Buffer.isBuffer(words) || typeof words === 'string' ? words : json(words));
  }
  return {
    dir,
    at,
    pass: async () => (await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false })),
    files: async (folder) => (await fs.readdir(at(folder)).catch(() => [])).sort(),
    read: async (rel) => JSON.parse(await fs.readFile(at(rel), 'utf8')),
  };
}
const quiet = ({ conflicts, status }) => assert.deepEqual([conflicts.map((c) => c.relPath), status.incomplete], [[], []]);

try {
  await check('two errands under one number: both are in the list, each with its answer, and both computers name them alike', async () => {
    const [one, two] = [errand('Who put the lamp out?'), errand('Where was the bar?', { asked: '2026-05-01T11:00:00.000Z' })];
    const names = [`e-001${COPY}.json`, 'e-001 2.json'];
    const all = await Promise.all(names.map((name, i) => made(`errands-${i}`, { 'errands/e-001.json': one, [`errands/${name}`]: two })));
    const lists = [];
    for (const a of all) {
      quiet(await a.pass());
      quiet(await a.pass());
      lists.push(await a.files('errands'));
      const got = await listErrands(a.dir);
      assert.deepEqual(got.map((e) => e.question).sort(), ['Where was the bar?', 'Who put the lamp out?']);
      assert.equal((await a.read('errands/e-001.json')).question, 'Who put the lamp out?', 'the one that was there keeps its number');
    }
    assert.deepEqual(lists[0], lists[1]);
    assert.equal(lists[0].length, 2);
  });

  await check('one errand that went on in two places: the one further along, with what you decided and saw on either', async () => {
    const ahead = errand('Who?', { at: '2026-05-01T12:00:00.000Z', answer: { answered: 'yes', claims: [claim('c-1', 'About Who?'), claim('c-2', 'More')] } });
    const behind = errand('Who?', { at: '2026-05-01T11:00:00.000Z', seenAt: '2026-05-01T11:00:00.000Z', answer: { answered: 'yes', claims: [{ ...claim('c-1', 'About Who?', 'taken'), proposalId: 'p-7' }] } });
    const outcome = [];
    for (const [i, [here, there]] of [[ahead, behind], [behind, ahead]].entries()) {
      const a = await made(`one-${i}`, { 'errands/e-001.json': here, [`errands/e-001${COPY}.json`]: there });
      quiet(await a.pass());
      assert.deepEqual(await a.files('errands'), ['e-001.json']);
      const got = await a.read('errands/e-001.json');
      assert.deepEqual(got.answer.claims.map((c) => [c.state, c.proposalId]), [['taken', 'p-7'], ['open', undefined]]);
      assert.equal(got.seenAt, '2026-05-01T11:00:00.000Z');
      outcome.push(json(got));
      assert.ok((await a.files('.trash')).length >= 1, 'the other is in the trash');
    }
    assert.equal(outcome[0], outcome[1], 'whichever lay under the name');
  });

  await check('the copy came first, or alone: it is the errand', async () => {
    const a = await made('alone', { [`errands/e-001${COPY}.json`]: errand('Who?') });
    quiet(await a.pass());
    assert.deepEqual(await a.files('errands'), ['e-001.json']);
  });

  await check('two looks of one name: both can be worn, each with its own picture', async () => {
    const a = await made('looks', {
      'compositions/harbour.json': look('Harbour', '2026-05-01T10:00:00.000Z'), 'compositions/harbour.jpg': jpeg(1),
      [`compositions/harbour${COPY}.json`]: look('Harbour', '2026-05-01T11:00:00.000Z'), [`compositions/harbour${COPY}.jpg`]: jpeg(2),
      'compositions/harbour-2.json': look('Harbour', '2026-05-01T09:00:00.000Z'), 'compositions/harbour-2.jpg': jpeg(3),
    });
    quiet(await a.pass());
    const names = await a.files('compositions');
    assert.equal(names.length, 6, String(names));
    assert.ok(names.every((n) => /^harbour(-2|-[0-9a-f]{6})?\.(json|jpg)$/.test(n)), String(names));
    const other = names.find((n) => /-[0-9a-f]{6}\.jpg$/.test(n));
    assert.ok((await fs.readFile(a.at(`compositions/${other}`))).equals(jpeg(2)), 'its own picture');
    assert.ok((await fs.readFile(a.at('compositions/harbour.jpg'))).equals(jpeg(1)));
    const kept = await listCompositions(a.dir);
    assert.equal(kept.length, 3, 'all are in the list');
  });

  await check('a look whose picture has not come yet waits for it', async () => {
    const a = await made('waits', { 'compositions/harbour.json': look('Harbour', '1'), 'compositions/harbour.jpg': jpeg(1), [`compositions/harbour${COPY}.json`]: look('Harbour', '2') });
    const { conflicts, status } = await a.pass();
    assert.deepEqual([conflicts.length, status.incomplete.length], [0, 1]);
    await fs.writeFile(a.at(`compositions/harbour${COPY}.jpg`), jpeg(2));
    quiet(await a.pass());
    assert.equal((await a.files('compositions')).length, 4);
  });

  await check('two morning pages for one day: the later one, whichever lay under the name', async () => {
    const [early, late] = [morning('2026-05-01T06:00:00.000Z', 'Early'), morning('2026-05-01T08:00:00.000Z', 'Late')];
    for (const [i, [here, there]] of [[early, late], [late, early]].entries()) {
      const a = await made(`morning-${i}`, { 'mornings/2026-05-01.json': here, [`mornings/2026-05-01${COPY}.json`]: there });
      quiet(await a.pass());
      assert.deepEqual(await a.files('mornings'), ['2026-05-01.json']);
      assert.equal((await readMorning(a.dir, '2026-05-01')).do[0].title, 'Late');
      assert.equal((await a.files('.trash')).length, i ? 1 : 2, 'nothing is thrown away: the copy, and the page it took the place of');
    }
  });

  await check('git wrote two into one file: the same', async () => {
    const both = (a, b) => `<<<<<<< HEAD\n${json(a)}\n=======\n${json(b)}\n>>>>>>> other\n`;
    const a = await made('git', { 'errands/e-001.json': both(errand('Who?'), errand('Where?')), 'mornings/2026-05-01.json': both(morning('2026-05-01T06:00:00.000Z', 'Early'), morning('2026-05-01T08:00:00.000Z', 'Late')) });
    quiet(await a.pass());
    assert.deepEqual((await listErrands(a.dir)).map((e) => e.question).sort(), ['Where?', 'Who?']);
    assert.equal((await readMorning(a.dir, '2026-05-01')).do[0].title, 'Late');
  });

  await check('a copy that has not come whole is left alone until it has', async () => {
    const a = await made('half', { 'errands/e-001.json': errand('Who?'), [`errands/e-001${COPY}.json`]: json(errand('Where?')).slice(0, 90) });
    assert.equal((await a.pass()).status.incomplete.length, 1);
    assert.equal((await a.files('errands')).length, 2);
    await fs.writeFile(a.at(`errands/e-001${COPY}.json`), json(errand('Where?')));
    quiet(await a.pass());
    assert.equal((await listErrands(a.dir)).length, 2);
  });
} finally {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
