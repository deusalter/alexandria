#!/usr/bin/env node
// All the words of the index are read in short turns: others are heard between them, what they write meanwhile does no
// harm, and it is every word once, counted as before.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { closeArchiveIndex, withArchiveIndex } from '../server/archive.mjs';
import { eachWord } from '../server/index-words.mjs';
import { answersIn } from '../server/scholar/answers.mjs';
import { vocabulary } from '../server/search-instead.mjs';

const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-words-'));
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err).replace(/\s+/g, ' ').slice(0, 500)}`);
  }
}
/** Runs it, and says how often somebody else had a turn meanwhile. */
async function others(fn) {
  let turns = 0, on = true;
  const beat = () => { if (on) { turns += 1; setImmediate(beat); } };
  setImmediate(beat);
  try { await fn(); } finally { on = false; }
  return turns;
}
const slowly = (ms) => { for (const end = performance.now() + ms; performance.now() < end;); };

await generateSyntheticArchive({ archiveDir: archive, books: 12, chapters: 4, notes: 10, manuscripts: 1, memories: 2, seed: 5, force: true });
await withArchiveIndex(archive, async (idx) => {
  await idx.sync();
  const all = (of) => idx.db.prepare(`SELECT term, ${of} AS n FROM temp.search_words`).all().map(({ term, n }) => `${term} ${n}`);

  await check('every word once, in order, with how often it stands', async () => {
    for (const of of ['doc', 'cnt']) {
      const got = [];
      await eachWord(idx, of, (word, n) => got.push(`${word} ${n}`));
      assert.ok(got.length > 500, `${got.length} words`);
      assert.deepEqual(got, all(of));
    }
    const { words, places } = await vocabulary(idx);
    assert.deepEqual(words.map((w, i) => `${w} ${places[i]}`), all('doc'));
  });

  await check('others have their turn, and may write in the index', async () => {
    const got = [];
    let wrote = false;
    const turns = await others(() => eachWord(idx, 'doc', (word) => {
      got.push(word);
      if (got.length <= 200) slowly(1);
      if (got.length === 60) setImmediate(() => { idx.db.exec("BEGIN IMMEDIATE; INSERT INTO search_fts (rowid, title, content) VALUES (99999999, 'x', 'zzzlast aaafirst'); COMMIT"); wrote = true; });
    }));
    assert.ok(turns >= 10, `${turns} turns in 200 ms`);
    assert.ok(wrote && got.includes('zzzlast'), 'what was written meanwhile, further on, was not met');
    assert.equal(new Set(got).size, got.length, 'a word came twice');
  });

  await check('what is done in many small steps, as saving is, does not wait a turn for each', async () => {
    let steps = 0, on = true, n = 0;
    const stepping = (async () => { while (on) { await fs.stat(archive); steps += 1; } })();
    await eachWord(idx, 'doc', () => { if (++n <= 300) slowly(1); });
    on = false;
    await stepping;
    assert.ok(steps > 75, `${steps} steps in 300 ms of reading`);
  });

  await check('two chapters opened together wait for one reading', async () => {
    const { prepare } = DatabaseSync.prototype;
    let read = 0;
    DatabaseSync.prototype.prepare = function (sql) { if (/\bcnt AS n FROM temp\.search_words/.test(sql)) read += 1; return prepare.call(this, sql); };
    const chapter = (id) => ({ id, title: id, author: '', blocks: [{ id: `${id}:1`, n: 1, text: 'The harbour keeps its lamps lit until the tide has turned.' }] });
    try { await Promise.all(['one', 'two'].map((id) => answersIn(archive, chapter(id), [], { model: null }))); } finally { DatabaseSync.prototype.prepare = prepare; }
    assert.equal(read, 1);
  });
});
closeArchiveIndex(archive);
await fs.rm(archive, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
