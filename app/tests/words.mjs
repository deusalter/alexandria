#!/usr/bin/env node
// The words you looked up: kept once for each place, with the sentence as the book has it, and for nobody but you.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { startServer } from '../server/index.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { bringWordBack, keepWord, listWords, sentenceAround, takeOutWord } from '../server/words.mjs';

let failed = 0;
async function check(name, fn) { try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} — ${e.stack || e}`); } }

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-words-')), WORK = 'w-the-watch', TEXT = 't-the-watch-1', FILE = ['memory', 'yours', 'words.jsonl'];
const SAID = 'It was Mr. Starbuck who had the watch. “The mizzen is gone, sir!” cried the boy.\u00a0Nobody answered him; the zzyzx went over the mizzens and into the sea.', VERSE = { id: TEXT + ':3', kind: 'verse', lines: ['They went below', { text: 'at the second bell.' }] };
let n = 0;
async function archive() {
  const dir = path.join(root, String(++n)), book = path.join(dir, 'books', WORK); await ensureArchiveLayout(dir); await fs.mkdir(path.join(book, 'text'), { recursive: true });
  await fs.writeFile(path.join(book, 'meta.json'), JSON.stringify({ id: WORK, title: 'The Watch', author: 'Ada Reed', language: 'en', textIds: [TEXT] }));
  await fs.writeFile(path.join(book, 'text', '001.json'), JSON.stringify({ id: TEXT, workId: WORK, n: 1, title: 'Night', blocks: [{ id: TEXT + ':1', n: 1, kind: 'heading', text: 'Night' }, { id: TEXT + ':2', n: 2, kind: 'p', text: SAID }, VERSE], footnotes: [{ id: TEXT + ':fn1', paragraphs: ['A bell is half an hour.'] }] }));
  return dir;
}
const at = (words, block = 2, text = SAID, from = 0) => { const start = text.indexOf(words, from); return { workId: WORK, textId: TEXT, block: `${TEXT}:${block}`, start, end: start + words.length }; };
const raw = (dir) => fs.readFile(path.join(dir, ...FILE), 'utf8').catch(() => null);

await check('a word is kept with its sentence and its place, once for each place, under the word it is a form of', async () => {
  const dir = await archive(), book = path.join(dir, 'books', WORK, 'text', '001.json'), was = await fs.readFile(book, 'utf8'), { word } = await keepWord(dir, at('mizzen '));
  assert.deepEqual({ ...word, id: 0, date: 0 }, { id: 0, word: 'mizzen', met: 'mizzen', quote: '“The mizzen is gone, sir!”', workId: WORK, textId: TEXT, target: TEXT + ':2', start: SAID.indexOf('mizzen'), end: SAID.indexOf('mizzen') + 6, title: 'The Watch', date: 0 }); assert.ok(Date.now() - Date.parse(word.date) < 60000);
  assert.equal((await keepWord(dir, at('“The mizzen'.slice(5)))).word.id, word.id, 'the same place again');
  const two = await archive(), text = path.join(two, 'books', WORK, 'text', '001.json'); await fs.writeFile(text, was.replace('They went below', 'They go over it')); const over = async (words) => (await keepWord(two, at(words, 3, 'They go over it'))).word;
  const go = await over('go'), phrase = await over('go over'); assert.deepEqual([go.word, phrase.word], ['go', 'go over'], 'a word, and a phrase that begins with it'); assert.equal((await listWords(two)).length, 2);
  const more = (await keepWord(dir, at('mizzens'))).word; assert.deepEqual([more.word, more.met, more.quote], ['mizzen', 'mizzens', 'Nobody answered him; the zzyzx went over the mizzens and into the sea.']);
  const FIRST = 'Insular the watch was, and Boston far.'; await fs.writeFile(book, was.replace('They went below', FIRST)); const first = async (w) => (await keepWord(dir, at(w, 3, FIRST))).word; assert.deepEqual([(await first('Insular')).word, (await first('Boston')).word], ['insular', 'Boston'], 'the capital of a sentence is not the word\u2019s own');
  for (const [said, w, want] of [['Whenever it rained they went below.', 'Whenever', 'whenever'], ['They stood. Were they afraid?', 'Were', 'be'], ['Boston lay far.', 'Boston', 'Boston'], ['He said Boston was far.', 'Boston', 'Boston']]) { await fs.writeFile(book, was.replace('They went below', said)); const { word: its } = await keepWord(dir, at(w, 3, said)); assert.deepEqual([its.word, its.met], [want, w], said); await takeOutWord(dir, its.id); }
  for (const w of await listWords(dir)) if (/^(Insular|Boston)$/.test(w.met)) await takeOutWord(dir, w.id); await fs.writeFile(book, was);
  const went = (await keepWord(dir, { ...at('went', 3, 'They went below') })).word; assert.deepEqual([went.word, went.quote], ['go', 'They went below\nat the second bell.'], 'a verse keeps its lines');
  assert.equal((await keepWord(dir, { ...at('bell', 'fn1', 'A bell is half an hour.') })).word.quote, 'A bell is half an hour.', 'in a printed note');
  assert.deepEqual((await listWords(dir)).map((w) => w.met).sort(), ['bell', 'mizzen', 'mizzens', 'went']); assert.equal((await raw(dir)).trim().split('\n').length, 4); assert.equal(await fs.readFile(book, 'utf8'), was, 'the book is not touched');
});

await check('what no dictionary knows is not kept, and neither is what is not in the book', async () => {
  const dir = await archive(); assert.deepEqual(await keepWord(dir, at('zzyzx')), { word: null }); assert.equal(await raw(dir), null, 'there is no file for nothing');
  const no = async (asked, status) => assert.rejects(keepWord(dir, asked), (e) => e.statusCode === status, JSON.stringify(asked));
  await no({ ...at('mizzen'), block: TEXT + ':9' }, 404); await no({ ...at('mizzen'), end: 9999 }, 404); await no({ ...at('mizzen'), textId: '../../x' }, 400); await no({ ...at('mizzen'), start: 0, end: 120 }, 400); await no(at('! '.trim() + '”'), 400); await no({}, 400);
});

await check('a sentence is whole: “Mr.” does not end one, and of a very long one the part about the word is kept', async () => {
  const said = (word, text = SAID) => sentenceAround(text, text.indexOf(word), text.indexOf(word) + word.length); assert.equal(said('Starbuck'), 'It was Mr. Starbuck who had the watch.'); assert.equal(said('It'), 'It was Mr. Starbuck who had the watch.');
  const long = `${'over the sea and '.repeat(40)}mizzen${' under the sky and'.repeat(40)}`, part = said('mizzen', long); assert.ok(part.length < 330 && /^… \w.* mizzen .*\w …$/.test(part), part); assert.ok(long.includes(part.slice(2, -2)), 'word for word');
  for (const sea of ['海', '𠮷']) { const dense = said('鯨', sea.repeat(400) + '鯨' + sea.repeat(400)); assert.ok(dense.length > 300 && dense.length < 330 && dense.isWellFormed() && new RegExp(`^… ${sea}+鯨${sea}+ …$`, 'u').test(dense), 'in a script without spaces: ' + dense); }
});

await check('one is taken out and comes back as it was; a line that cannot be read stays', async () => {
  const dir = await archive(), a = (await keepWord(dir, at('mizzen'))).word; await keepWord(dir, at('watch')); await fs.appendFile(path.join(dir, ...FILE), '{"id":"word-torn\n'); const was = await raw(dir);
  const { trash } = await takeOutWord(dir, a.id); assert.deepEqual((await listWords(dir)).map((w) => w.met), ['watch']); assert.ok((await raw(dir)).includes('word-torn')); assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, '.trash', trash), 'utf8')), a);
  await assert.rejects(takeOutWord(dir, a.id), (e) => e.statusCode === 404); assert.deepEqual((await bringWordBack(dir, a.id, trash)).word, a); await bringWordBack(dir, a.id, trash);
  assert.deepEqual((await raw(dir)).trim().split('\n').sort(), was.trim().split('\n').sort(), 'once, and to the letter'); await assert.rejects(bringWordBack(dir, a.id, '../state.json'), (e) => e.statusCode === 400);
  for (const { id } of await listWords(dir)) await takeOutWord(dir, id); await keepWord(dir, at('boy')); assert.deepEqual((await listWords(dir)).map((w) => w.met), ['boy'], 'after the last one too');
});

await check('two computers: the words of both are there, and one that you took out stays out', async () => {
  const dir = await archive(), a = (await keepWord(dir, at('mizzen'))).word, before = await raw(dir); await keepWord(dir, at('watch')); await takeOutWord(dir, a.id);
  const theirs = { ...a, id: 'word-0000000001', word: 'sea', met: 'sea', start: SAID.indexOf('sea') }; await fs.writeFile(path.join(dir, 'memory', 'yours', 'words.sync-conflict-20260101-101010-ABCDEFG.jsonl'), before + JSON.stringify(theirs) + '\n');
  await reconcileSyncArchive(dir); assert.deepEqual((await listWords(dir)).map((w) => w.met).sort(), ['sea', 'watch']); assert.deepEqual((await fs.readdir(path.join(dir, 'memory', 'yours'))).filter((f) => f.includes('conflict')), []);
});

await check('nothing but its own page has them: not the archive as the app and agents read it, not the search, not the graph', async () => {
  const dir = await archive(), { word } = await keepWord(dir, at('mizzen')); await fs.writeFile(path.join(dir, ...FILE), JSON.stringify({ ...word, quote: 'QUILLWORT stood in a private book.', title: 'QUILLWORT' }) + '\n');
  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' }), get = async (url) => { const r = await fetch(`http://127.0.0.1:${srv.port}${url}`, { headers: { Authorization: 'Bearer ' + srv.token } }); assert.ok(r.ok, url + ' ' + r.status); return r.text(); };
  try {
    assert.match(await get('/api/words'), /QUILLWORT/); assert.equal(JSON.parse(await get('/api/corpus.json')).meta.words, true);
    for (const url of ['/api/corpus.json?mode=full', '/api/search?q=quillwort', '/api/graph', '/api/notes/tree', '/api/dictionary/lookup?word=quillwort', '/api/discoveries', '/api/privacy/exclusions']) assert.doesNotMatch((await get(url)).replace(/"(query|word)":"quillwort"/g, ''), /QUILLWORT stood/i, url);
  } finally { await srv.close(); }
  const day = await captureArchiveSnapshot(dir, { name: 'Before' }), file = JSON.parse(await fs.readFile(path.join(dir, 'history', 'days', (day.snapshot || day).id + '.json'), 'utf8')).files; assert.ok((Array.isArray(file) ? file.map((f) => f.path) : Object.keys(file)).includes(FILE.join('/')), 'an earlier day has them');
});

await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
