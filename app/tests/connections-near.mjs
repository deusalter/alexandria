#!/usr/bin/env node
// What stands near your own words, found on this computer: which passages hold a thought, how they are read in the
// background (never while you do something, and not after the app has closed), what is kept of it, and that without the
// model the words alone find something. The reader here is a stand-in: it says a passage is about what its nouns are.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getImportQueue } from '../server/import/queue.mjs';
import { closeAllArchiveIndexes, loadArchive, withArchiveIndex } from '../server/archive.mjs';
import { keepNear, nearYours } from '../server/connections/near.mjs';
import { getIndexCache } from '../server/connections/passages.mjs';
import { giveWay, readOn, roomOf, sawPair, stopReading, thoughtsOf } from '../server/connections/thoughts-kept.mjs';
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
const gather = async () => { await loadArchive(dir); return withArchiveIndex(dir, async (idx) => { await idx.sync({ force: true }); return thoughtsOf(dir, idx, getIndexCache(idx), flat, async () => {}); }); };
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
  const read = [], all = await gather(); assert.deepEqual([all.yours.length, all.books.length, all.later.length], [2, 0, 1]); assert.ok(await readOn(dir, all, { patient: false, open: reader(read) }));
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

await check('new books are weighed only when you have been quiet, and not again', async () => {
  again(); fs.rmSync(file('w-pond.json')); const all = await gather(), room = roomOf(dir), read = []; room.active = Date.now(); assert.equal(all.later.length, 1);
  const end = readOn(dir, all, { quietFor: 300, open: reader(read) }); await new Promise((r) => { setTimeout(r, 150); }); assert.equal(room.books.size, 0, 'it weighs while you type'); await end; assert.equal(room.books.size, 1); assert.equal(read.length, 2); again(); assert.equal((await gather()).later.length, 0);
});

await check('what was kept of a note or a book that is gone goes with it', async () => {
  again(); const read = [], kept = () => Object.keys(JSON.parse(fs.readFileSync(file('yours.json'), 'utf8')).said).length; assert.equal(kept(), 2); put('.alexandria/thoughts/w-gone.json', { made: 1, at: '', list: [] });
  fs.rmSync(path.join(dir, 'memory/notes/Watching.md')); const all = await gather(); assert.deepEqual([all.yours.length, kept()], [1, 1]); assert.ok(!fs.existsSync(file('w-gone.json')) && fs.existsSync(file('w-pond.json')));
  put('memory/notes/Watching.md', NOTE + '\n'); await readOn(dir, await gather(), { patient: false, open: reader(read) }); assert.equal(read.length, 1);
});

await check('on battery it rests without a clock, and goes on once you are back and it is plugged in', async () => {
  const { setPowerSource } = await import('../server/connections/power.mjs'), now = Date.now, read = []; let battery = true;
  again(); fs.rmSync(file('yours.json'), { force: true }); setPowerSource(() => battery);
  try {
    let end = readOn(dir, await gather(), { quietFor: 0, open: reader(read) }); await new Promise((r) => { setTimeout(r, 80); }); assert.equal(read.length, 0); stopReading(dir); assert.equal(await end, false, 'it does not end with the app');
    end = readOn(dir, await gather(), { quietFor: 0, open: reader(read) }); await new Promise((r) => { setTimeout(r, 80); }); battery = false; giveWay(dir); await new Promise((r) => { setTimeout(r, 40); }); assert.equal(read.length, 0, 'it asks again at every key');
    Date.now = () => now() + 16 * 60_000; giveWay(dir); await new Promise((r) => { setTimeout(r, 40); }); Date.now = now; roomOf(dir).active = 0; await end; assert.ok(read.length > 0);
  } finally { Date.now = now; setPowerSource(null); }
});

await check('it looks a while after the start and after something was written, and on a quiet day not at all', async () => {
  const { EventEmitter } = await import('node:events'), idx = new EventEmitter(), model = path.join(dir, '.alexandria/models/all-MiniLM-L6-v2.alxsen'), was = process.env.ALEXANDRIA_SENTENCE_MODEL, late = (ms) => new Promise((r) => { setTimeout(r, ms); });
  again(); put('.alexandria/models/all-MiniLM-L6-v2.alxsen', 'none'); process.env.ALEXANDRIA_SENTENCE_MODEL = '';
  try {
    keepNear(dir, idx, { after: 40 }); const room = roomOf(dir); room.without = true; const looked = async () => { for (let i = 0; i < 200 && !(room.key && !room.going); i += 1) await late(25); const had = Boolean(room.key); room.key = ''; return had; };
    assert.ok(await looked(), 'not after the start'); assert.equal(room.timer, null, 'a clock goes on'); await late(200); assert.equal(room.key, '', 'it looks again though nothing is new');
    idx.emit('change', {}); idx.emit('change', {}); assert.ok(room.timer); assert.ok(await looked(), 'not after a change'); assert.equal(room.timer, null);
    stopReading(dir); idx.emit('change', {}); assert.equal(room.timer, null); assert.equal(idx.listenerCount('change'), 0);
  } finally { if (was === undefined) delete process.env.ALEXANDRIA_SENTENCE_MODEL; else process.env.ALEXANDRIA_SENTENCE_MODEL = was; fs.rmSync(model, { force: true }); again(); }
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

// What you keep from agents is found for you. Four things hold for it.
const SECRET = 'The miller calls his mill a machine for other people. He has never plucked the fruits of his own orchard, he says, and the ladder has stood in the wet grass since March.', TELLS = /miller|orchard|ladder|Machine/;
const files = (at, out = []) => { for (const e of fs.readdirSync(at, { withFileTypes: true })) { const p = path.join(at, e.name); if (e.isDirectory()) files(p, out); else out.push(p); } return out; };
const without = async (fn) => { const was = process.env.ALEXANDRIA_SENTENCE_MODEL; process.env.ALEXANDRIA_SENTENCE_MODEL = ''; try { return await fn(); } finally { if (was === undefined) delete process.env.ALEXANDRIA_SENTENCE_MODEL; else process.env.ALEXANDRIA_SENTENCE_MODEL = was; } };
const secret = () => without(async () => { again(); for (const f of ['yours.json', 'w-pond.json']) fs.rmSync(file(f), { force: true }); const all = await nearYours(dir, { patient: false }); return { ...all, pair: all.pairs.find((p) => [p.left.quote, p.right.quote].some((q) => SECRET.includes(q))) }; });

await check('(1) no agent ever gets such a pair, its words, its existence or a number that counts it', async () => {
  const { setExclusion } = await import('../server/memory/privacy.mjs'), { updateDiscoverySettings } = await import('../server/connections/store.mjs'), { lookForOne } = await import('../server/connections/finding.mjs'), { createMcpDispatcher, MCP_TOOLS } = await import('../server/mcp/server.mjs'), { listDiscoveries } = await import('../server/connections/index.mjs');
  again(); await setExclusion(dir, 'note:Machine.md', true); const { pair } = await secret(); assert.equal(pair?.closed, true, 'it is not found for you'); await sawPair(dir, pair.key, '2026-12-24');
  for (const external of [false, true]) { const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude', external }); for (const { name } of MCP_TOOLS) for (const query of ['miller', 'machine', 'fruits']) {
    const said = JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { query, ref: 'note:Machine.md', target: 'note:Machine.md', id: pair.key, note: 'x', text: 'x', title: 'x' } } })); assert.ok(!/miller calls|orchard|ladder has|"(?:closed|worth|byThought)"/.test(said), name + ': ' + said.slice(0, 400)); } }
  const got = []; await updateDiscoverySettings(dir, { mode: 'ask', agent: 'claude', yes: { agent: 'claude', own: 9999, others: 9999 } });
  for (const between of [null, ['notes'], ['w-pond'], ['note:Machine.md', 'w-pond'], [pair.left.ref, pair.right.ref]]) await lookForOne(dir, { between, runner: async (c) => { got.push(JSON.stringify(c)); return '{}'; } }).catch(() => {});
  assert.ok(got.length > 0, 'nobody was asked'); assert.ok(!got.some((x) => TELLS.test(x)), got.find((x) => TELLS.test(x))?.slice(0, 600));
  const log = path.join(dir, 'privacy/outbound.jsonl'); assert.ok(!fs.existsSync(log) || !/miller calls|orchard|ladder has/.test(fs.readFileSync(log, 'utf8'))); assert.equal((await listDiscoveries(dir)).total ?? 0, 0);
  // Only the app itself knows of these pairs: nothing that speaks to an agent reads them.
  const server = new URL('../server/', import.meta.url), who = files(fileURLToPath(server)).filter((f) => /\.mjs$/.test(f) && !/[\\/]server[\\/]notes[\\/]/.test(f) && /(?:from|import\()\s*'[^']*(?:connections\/near|\.\/near|thoughts-kept)\.mjs'/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(fileURLToPath(server), f).split(path.sep).join('/')).sort();
  assert.deepEqual(who, ['connections/near.mjs', 'index.mjs', 'routes/connections.mjs']);
});

await check('(2) its cache lies where the private words themselves may lie, and goes with the note', async () => {
  const { setExclusion } = await import('../server/memory/privacy.mjs'); await setExclusion(dir, 'note:Watching.md', true); again();
  const read = [], all = await gather(); await readOn(dir, all, { patient: false, open: reader(read) }); assert.ok(read.length); const mine = all.yours.filter((t) => t.p.ref === 'note:Watching.md').map((t) => t.id); assert.ok(mine.length);
  const said = () => Object.keys(JSON.parse(fs.readFileSync(file('yours.json'), 'utf8')).said); assert.ok(mine.every((id) => said().includes(id)));
  for (const f of files(path.join(dir, '.alexandria/thoughts'))) assert.ok(!/miller|orchard|Machine|gardener|Watching|note:/.test(fs.readFileSync(f, 'utf8')), f + ' holds its words or its name');
  const elsewhere = files(dir).filter((f) => !f.startsWith(path.join(dir, '.alexandria') + path.sep) && !f.startsWith(path.join(dir, 'memory/notes') + path.sep) && (/miller calls|orchard/.test(fs.readFileSync(f, 'utf8')) || (/gardener/.test(fs.readFileSync(f, 'utf8')) && !f.endsWith('outbound.jsonl')))); assert.deepEqual(elsewhere, []); // it was open when it was sent, a moment ago
  fs.rmSync(path.join(dir, 'memory/notes/Watching.md')); await gather(); assert.ok(!mine.some((id) => said().includes(id)), 'it outlives the note'); assert.ok(files(path.join(dir, '.alexandria/thoughts')).every((f) => !mine.some((id) => fs.readFileSync(f, 'utf8').includes(id)))); put('memory/notes/Watching.md', NOTE + '\n');
});

await check('(3) a note that becomes open or private changes the pair at once', async () => {
  const { setExclusion } = await import('../server/memory/privacy.mjs'); again(); const { pair } = await secret(), closed = async () => { const x = await without(() => nearYours(dir, { patient: false, open: pair.key })); return [x.pairs.find((p) => p.key === pair.key).closed, x.open.closed]; };
  assert.deepEqual(await closed(), [true, true]); await setExclusion(dir, 'note:Machine.md', false); assert.deepEqual(await closed(), [false, false]); await setExclusion(dir, 'note:Machine.md', true); assert.deepEqual(await closed(), [true, true]);
});

await check('(4) the exported or synced archive holds nothing about it beyond the notes themselves', async () => {
  const { createArchiveBackup, restoreArchiveBackup } = await import('../server/export/backup.mjs'), { classifyArchiveFile } = await import('../server/sync/names.mjs'), { pair } = await secret(); await sawPair(dir, pair.key, '2026-12-24');
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-near-copy-')), zip = await createArchiveBackup(dir); await restoreArchiveBackup(path.join(other, 'a'), zip.buffer); const copied = files(path.join(other, 'a')).map((f) => path.relative(path.join(other, 'a'), f).split(path.sep).join('/'));
  assert.ok(copied.includes('memory/notes/Machine.md') && !copied.some((f) => /thoughts|shown/.test(f)), copied.join());
  for (const f of copied) if (!/^(?:memory\/notes|\.alexandria)\//.test(f) && f !== 'privacy/exclusions.json') assert.ok(!/miller calls|orchard|closed/.test(fs.readFileSync(path.join(other, 'a', f), 'utf8')), f);
  for (const f of ['yours.json', 'shown.json', 'w-pond.json']) assert.equal(classifyArchiveFile('.alexandria/thoughts/' + f).domain, 'cache'); fs.rmSync(other, { recursive: true, force: true, maxRetries: 3 });
});

await check('what lay open on another day comes after what never did', async () => {
  put('memory/notes/Porter.md', 'Nobody pays the porter for an evening, he told us, and the gardener who does the watching and the watering of his beans is a richer man.\n'); again(); fs.rmSync(file('shown.json'), { force: true });
  const { pairs } = await without(() => nearYours(dir, { patient: false })); assert.ok(pairs.length > 1, String(pairs.length)); await sawPair(dir, pairs[0].key, '2026-12-25'); const at = async (date) => (await without(() => nearYours(dir, { patient: false, date }))).pairs.map((p) => p.key).indexOf(pairs[0].key);
  assert.equal(await at('2026-12-25'), 0); assert.equal(await at('2026-12-26'), pairs.length - 1); again(); assert.equal(await at('2026-12-26'), pairs.length - 1, 'forgotten after a start');
});

stopReading(dir); closeAllArchiveIndexes(); (await import('../server/notes/index-db.mjs')).closeAllNoteIndexes();
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
