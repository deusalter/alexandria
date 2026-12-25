#!/usr/bin/env node
// What stands near your own words, found on this computer: which passages hold a thought, how they are read in the
// background (never while you do something, and not after the app has closed), what is kept of it, and that without the
// model the words alone find something. The reader here is a stand-in: it says a passage is about what its nouns are.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getImportQueue } from '../server/import/queue.mjs';
import { loadArchive, withArchiveIndex } from '../server/archive.mjs';
import { nearYours } from '../server/connections/near.mjs';
import { getIndexCache } from '../server/connections/passages.mjs';
import { giveWay, readOn, roomOf, stopReading, thoughtsOf } from '../server/connections/thoughts-kept.mjs';
import { cuts, isList, nearOf, placeOf, weights, wordsOf } from '../server/connections/thoughts.mjs';

let failed = 0;
setInterval(() => {}, 1000); // what waits in the background keeps no process open: here there is no app around it
const check = async (name, fn) => { try { await fn(); console.log('PASS: ' + name); } catch (e) { failed += 1; console.log(`FAIL: ${name} — ${e?.stack || e}`); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-near-'));
const put = (f, x) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof x === 'string' ? x : JSON.stringify(x)); };
const WORK = 'People work all day to pay for a house they are never in, and then they call the evening their own because nobody is left to ask for it.';
const LEISURE = 'Most men are so busy with the cares of life that its finer fruits cannot be plucked by them, and they have no time to be anything but a machine.';
const NOTE = 'She believes that a garden owns the gardener, because the watching and the watering take the best years and give back a basket of beans.';
put('books/w-pond/meta.json', { id: 'w-pond', title: 'The Pond', author: 'A. Writer', year: 1854, textIds: ['t-pond-1'] });
put('books/w-pond/text/001.json', { id: 't-pond-1', workId: 'w-pond', n: 1, title: 'Alone', blocks: [LEISURE, 'The beans were hoed before the sun was over the trees, and the hoe was hung on its nail by the door of the shed again.'].map((text, i) => ({ id: `t-pond-1:${i + 1}`, n: i + 1, kind: 'p', text })) });
put('manuscripts/ms-ferry/manuscript.json', { id: 'ms-ferry', title: 'The Ferry House', kind: 'novel', chapters: [{ n: 1, title: 'The house', file: '01.md' }] });
put('manuscripts/ms-ferry/01.md', WORK + '\n');
put('memory/notes/Watching.md', NOTE + '\n');

const flat = { encode: () => Float32Array.from({ length: 256 }, (_, d) => Math.sign(weights().thought[d]) * 0.1) }; // word vectors that find a thought in every passage
const reader = (read, { slow = 0 } = {}) => async () => ({ async encode(text) { read.push(text); if (slow) await new Promise((r) => { setTimeout(r, slow); }); const v = new Float32Array(384); for (const w of wordsOf(text)) v[[...w].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 384, 7)] = 1; return v; }, close() {} });
const gather = async (may) => { await loadArchive(dir); return withArchiveIndex(dir, async (idx) => { await idx.sync({ force: true }); return thoughtsOf(dir, idx, getIndexCache(idx), flat, async () => {}, may); }); };
const file = (name) => path.join(dir, '.alexandria/thoughts', name), again = () => stopReading(dir);

await check('a thought is one to three sentences in a row, and a list holds none', () => {
  const text = 'It rained. Nobody came. ' + WORK + ' ' + LEISURE; const got = cuts(text).map(([a, b]) => text.slice(a, b));
  assert.ok(got.length >= 2 && got.every((x) => text.includes(x) && x.split(/\s+/).length >= 10 && x.split(/\s+/).length <= 75), JSON.stringify(got));
  assert.deepEqual(cuts('Yes. No.'), []); assert.ok(isList('- bread\n- milk\n- a new kettle')); assert.deepEqual(cuts('- bread and butter for the week\n- milk and a new kettle for the house by the lake'), []);
});

await check('that the same person is named in two passages joins no thoughts', () => {
  assert.deepEqual([...wordsOf('Then Marta watched the lake.')].filter((w) => /mart/.test(w)), []);
  const t = (text, d) => { const v = new Float32Array(384); v[d] = 1; return { text, z: 0.5, v, words: wordsOf(text) }; };
  assert.ok(nearOf(t(WORK, 1), t(LEISURE, 1), false).like > 0.9 && nearOf(t(WORK, 1), t(LEISURE, 2), false).like < 0.1); assert.ok(Math.abs(placeOf(new Float32Array(384).fill(0.05)).reduce((s, x) => s + x * x, 0) - 1) < 1e-4);
});

await check('every thought is read once, yours first, and kept: another start reads nothing again', async () => {
  const read = [], all = await gather(); assert.deepEqual([all.yours.length, all.books.length], [2, 2]); assert.ok(await readOn(dir, all, { patient: false, open: reader(read) }));
  assert.equal(read.length, 4); assert.deepEqual(new Set(read.slice(0, 2)), new Set([WORK, NOTE])); assert.ok(fs.existsSync(file('yours.json')) && fs.existsSync(file('w-pond.json')));
  assert.ok(!fs.readFileSync(file('yours.json'), 'utf8').includes('gardener'), 'your words are kept a second time');
  again(); const next = await gather(); assert.ok([...next.yours, ...next.books].every((t) => t.v?.length === 384)); assert.equal(readOn(dir, next, { patient: false, open: reader(read) }), null);
});

await check('only what you wrote anew is read again, and a cache that is gone or spoiled is made again', async () => {
  put('memory/notes/Watching.md', NOTE.replace('years', 'summers') + '\n'); const read = []; let all = await gather(); await readOn(dir, all, { patient: false, open: reader(read) }); assert.deepEqual(read, [NOTE.replace('years', 'summers')]);
  again(); fs.writeFileSync(file('w-pond.json'), '{"made":'); fs.rmSync(file('yours.json')); all = await gather(); await readOn(dir, all, { patient: false, open: reader(read) }); assert.equal(read.length, 5);
});

await check('it waits while you do something, stops within one passage, and goes on when you have been quiet', async () => {
  again(); fs.rmSync(path.join(dir, '.alexandria/thoughts'), { recursive: true }); const read = [], all = await gather(), room = roomOf(dir); room.active = Date.now();
  const end = readOn(dir, all, { quietFor: 300, open: reader(read, { slow: 60 }) }); await new Promise((r) => { setTimeout(r, 150); }); assert.equal(read.length, 0, 'it reads while you type');
  while (!read.length) await new Promise((r) => { setTimeout(r, 10); }); giveWay(dir); await new Promise((r) => { setTimeout(r, 200); }); assert.equal(read.length, 1, 'it went on'); await end; assert.equal(read.length, 4);
});

await check('it waits while books come in', async () => {
  again(); fs.rmSync(path.join(dir, '.alexandria/thoughts'), { recursive: true }); const read = [], all = await gather(), queue = getImportQueue(dir); queue.processing = true;
  const end = readOn(dir, all, { quietFor: 1, open: reader(read) }); await new Promise((r) => { setTimeout(r, 200); }); assert.equal(read.length, 0); queue.processing = false; await end; assert.equal(read.length, 4);
});

await check('what is private is not read, and what was kept of it, or of a book that is gone, goes', async () => {
  again(); const read = [], kept = () => Object.keys(JSON.parse(fs.readFileSync(file('yours.json'), 'utf8')).said).length; assert.equal(kept(), 2); put('.alexandria/thoughts/w-gone.json', { made: 1, at: '', list: [] });
  const all = await gather((p) => !/Watching/.test(p.ref) && p.kind !== 'book'); assert.deepEqual([all.yours.length, all.books.length, kept()], [1, 0, 1]); assert.ok(!fs.existsSync(file('w-gone.json')) && fs.existsSync(file('w-pond.json')));
  await readOn(dir, await gather(), { patient: false, open: reader(read) }); assert.equal(read.length, 1);
});

await check('when the app closes nothing more is read', async () => {
  again(); fs.rmSync(path.join(dir, '.alexandria/thoughts'), { recursive: true }); const read = [], end = readOn(dir, await gather(), { patient: false, open: reader(read, { slow: 40 }) });
  while (!read.length) await new Promise((r) => { setTimeout(r, 5); }); stopReading(dir); assert.equal(await end, false); assert.ok(read.length <= 2);
});

await check('without the model the words alone find something, and nothing is written or said of it', async () => {
  again(); const was = process.env.ALEXANDRIA_SENTENCE_MODEL; put('memory/notes/Machine.md', 'The miller calls his mill a machine for other people. He has never plucked the fruits of his own orchard, he says, and the ladder has stood in the wet grass since March.\n');
  put('.alexandria/models/all-MiniLM-L6-v2.alxsen', 'not the file it should be'); process.env.ALEXANDRIA_SENTENCE_MODEL = '';
  const { pairs, more } = await nearYours(dir, { patient: false }); if (was !== undefined) process.env.ALEXANDRIA_SENTENCE_MODEL = was;
  assert.ok(pairs.some((p) => [p.left.quote, p.right.quote].includes(LEISURE) && p.words.length > 1), JSON.stringify(pairs)); assert.equal(more, false); assert.ok(!fs.existsSync(path.join(dir, 'privacy/outbound.jsonl')));
});

stopReading(dir);
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
