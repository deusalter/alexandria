#!/usr/bin/env node
// What somebody meets in the first weeks: words typed the way they are typed, days without a title, and the last
// evening of a year. Everything here is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { importBuffer } from '../server/import/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { entryTitle, parseFrontMatter } from '../server/front-matter.mjs';
import { parseLinkedNoteContent } from '../server/connections/linked-notes.mjs';
import { getReturningMarks } from '../server/scholar/returns.mjs';
import { createAnnotation } from '../server/writes.mjs';
import { marked, termsOf } from '../ui/js/match.js';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); }
}

const BONES = '# Bones\n\nThe vertebræ of Cæsar passed the Straße, says Œdipus.\n\nNobody read O’Brien’s page. We read on, and she looked away from the press.\n';
const DAYS = {
  '2025-03-01.md': ['---\ntitle: ""\n---\n', '2025-03-01'],
  '2025-03-02.md': ['---\ntitle:\n---\n', '2025-03-02'],
  '2025-03-03.md': ['', '2025-03-03'],
  '2025-03-04-by-the-pier.md': ['', 'By the pier'],
  '2025-03-05.md': ['---\ntitle: "  "\n---\n', '2025-03-05'],
  '2025-03-06.md': ['---\ntitle: Low water\n---\n', 'Low water'],
};

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-first-weeks-'));
  const write = async (rel, text) => { const file = path.join(dir, rel); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
  let srv = null;
  try {
    await importBuffer(dir, Buffer.from(BONES), 'bones.md');
    await write('memory/notes/Vault/Letters.md', '# Letters\n\nThe vertebræ of Cæsar lay by the Straße. We read about it, and so did O’Brien.\n');
    await write('memory/notes/Vault/Œuvres.md', '# Œuvres\n\nA list.\n');
    for (const [name, [head]] of Object.entries(DAYS)) await write(`memory/yours/${name}`, `${head}A few words of the day, enough to stand.\n`);
    srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
    const get = async (url) => { const res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { headers: { 'X-Alexandria-Token': srv.token } }); assert.equal(res.status, 200, url); return res.text(); };
    const inBooks = async (q) => { return JSON.parse(await get(`/api/search?q=${encodeURIComponent(q)}`)).hits.filter((hit) => hit.kind === 'passage'); };
    const inNotes = async (q) => JSON.parse(await get(`/api/notes/list?q=${encodeURIComponent(q)}`)).notes.map((note) => note.title);

    await check('Search finds letters printed as one by the two you type, half typed too, and the other way about', async () => {
      for (const q of ['caesar', 'Cæsar', 'cae', 'vertebra', 'vertebrae', 'verte', 'strasse', 'stras', 'straße', 'oedipus', 'caesar passed', '"vertebrae of caesar"', 'vertebrae of cae']) assert.ok((await inBooks(q)).length, q);
      for (const q of ['casar', 'vertebre', '"caes"', '"vertebra"']) assert.equal((await inBooks(q)).length, 0, q);
    });

    await check('Search finds a name with an apostrophe while you type it, and a short word after one stays a whole word', async () => {
      for (const q of ["O'Bri", 'O’Brie', "O'Brien", "o'brien's pa"]) assert.ok((await inBooks(q)).length, q);
      for (const q of ["we're", "she'l", "she'll"]) assert.equal((await inBooks(q)).length, 0, q);
    });

    await check('the notes are found in the same way, by their words and by their titles', async () => {
      for (const q of ['caesar', 'cae', 'vertebra', 'vertebrae', 'strasse', 'vertebrae of caesar', 'Cæsar']) assert.deepEqual(await inNotes(q), ['Letters'], q);
      for (const q of ['oeuvres', 'oeuv', 'Œuv']) assert.deepEqual(await inNotes(q), ['Œuvres'], q);
      const { match } = JSON.parse(await get('/api/notes/list?q=vertebrae')).notes[0];
      assert.equal(match.text.slice(match.start, match.end), 'vertebræ', 'and shown where it says it');
    });

    await check('what was found is marked as it is printed', () => {
      const said = 'Julius Cæsar crossed; vertebræ of the Œdipus kind, Straße, and Caesar too. The press.';
      const found = (q) => marked(said, termsOf(q)).filter((part) => part[1]).map((part) => part[0]);
      assert.deepEqual(found('caesar'), ['Cæsar', 'Caesar']);
      assert.deepEqual(found('cæsar'), ['Cæsar', 'Caesar']);
      assert.deepEqual(found('vertebra'), ['vertebræ']);
      assert.deepEqual(found('strasse'), ['Straße']);
      assert.deepEqual(found('"julius caesar"'), ['Julius Cæsar']);
      assert.deepEqual(found('press'), ['press']);
      assert.deepEqual(found('casar'), []);
    });

    await check('a day without a title is called by its date', async () => {
      const corpus = await get('/api/corpus.js?mode=lean'), called = Object.fromEntries([...corpus.matchAll(/"date":"(2025-03-\d\d)","kind":"journal","title":"([^"]*)"/g)].map((m) => [m[1], m[2]]));
      for (const [name, [head, title]] of Object.entries(DAYS)) {
        assert.equal(called[name.slice(0, 10)], title, name);
        assert.equal(entryTitle(parseFrontMatter(`${head}Words.`).fm, name.slice(0, -3)), title, name);
      }
    });

    await check('on the last evening of a year it is still that year', async () => {
      const was = process.env.TZ;
      try {
        process.env.TZ = 'America/Los_Angeles';
        const evening = Date.UTC(2027, 0, 1, 4); // the 31st of December 2026, eight in the evening
        assert.equal(new Date(evening).getFullYear(), 2026);
        assert.equal(parseLinkedNoteContent('A few words.', 'Vault/Pier.md', { mtimeMs: evening }).year, 2026);
        const [{ workId, textId, blockId }] = await inBooks('caesar');
        const made = await createAnnotation(dir, { textId, block: blockId, start: 4, end: 21, quote: 'vertebræ of Cæsar', kind: 'mark' });
        const file = path.join(dir, 'notes', `${workId}.jsonl`);
        await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replaceAll((made.annotation || made).date.slice(0, 10), '2026-07-15'));
        const { items } = await getReturningMarks(dir, { for: 'today', limit: 3, now: new Date(evening) });
        assert.deepEqual(items.map((item) => item.reason.label), ['Marked in July']);
      } finally {
        if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
      }
    });
  } finally {
    closeNoteIndex(dir);
    if (srv) await srv.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  console.log(`failed: ${failed}`);
  process.exitCode = failed ? 1 : 0;
}

run().catch((err) => { console.error(err); console.log(`failed: ${failed + 1}`); process.exitCode = 1; });
