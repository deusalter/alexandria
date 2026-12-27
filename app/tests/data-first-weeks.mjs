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
import { getActiveArchiveIndex } from '../server/index-db.mjs';
import { entryTitle, parseFrontMatter } from '../server/front-matter.mjs';
import { parseLinkedNoteContent } from '../server/connections/linked-notes.mjs';
import { getReturningMarks } from '../server/scholar/returns.mjs';
import { createAnnotation } from '../server/writes.mjs';
import { marked, termsOf } from '../ui/js/match.js';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); }
}

const BONES = '# Bones\n\nThe vertebræ of Cæsar passed the Straße, says Œdipus.\n\nWhat does Cæsar think of the Schlossstraße?\n\nNobody read O’Brien’s page. We read on, and she looked away from the press.\n';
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
    await write('memory/notes/Vault/Harbour.md', 'The mill was shut that year, and no one spoke of it; people came and went, and boats lay at anchor under a grey sky for weeks. A farolim burned.\n');
    const far = 'It rained, and rained, and the rain ran down over every stone. '.repeat(6);
    for (const [name, words] of Object.entries({ Longer: 'Whose gloaming, whose gloaming, whose gloaming was it?', Apart: `Whose, whose and whose? A gloaming, a gloaming. ${far}It was the gloam.`, Together: `Whose gloaming? ${far}Nobody knew whose the gloam was, or the gloaming.`, Typed: 'Whose, in a gloam? Whose gloam was it?', Lone: `Whose, whose and whose? ${far}A gloaming.`, Quoted: `We slept by the bosket. ${far}By Sunday the bosk was quiet.`, Verdict: 'The verdict was guilty at noon.', Cleared: `He was not at home. ${far}Guilty, was the verdict.`, Dock: 'The watchman held a zinnia.', Pier: `The watchman paced the pier. ${far}A zinnia, a zinnia, a zinnia bloomed.` })) await write(`memory/notes/Evenings/${name}.md`, words + '\n');
    for (const [name, words] of Object.entries({ Monday: 'On Monday the class on business had its first lesson.', Poem: 'Does Michael know the poem? It speaks of loss, and of the goddess, and of happiness.', Glasses: 'We left the glasses out; they lay across a grassy bank.' })) await write(`memory/notes/Vault/${name}.md`, words + '\n');
    for (let i = 0; i < 265; i++) await write(`memory/notes/Zoo/${i}.md`, i % 53 ? 'One quokka sat.\n' : 'We went to quokkaville.\n');
    for (const [name, [head]] of Object.entries(DAYS)) await write(`memory/yours/${name}`, `${head}A few words of the day, enough to stand.\n`);
    srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
    // A folder of more than two hundred notes answers with what has been read so far: here it has been read.
    const index = getActiveArchiveIndex(dir), all = Date.now() + 30000;
    while (index.readingFolder() || index.isColdIndexing()) { if (Date.now() > all) throw new Error('The folder was not read.'); await new Promise((r) => setTimeout(r, 20)); }
    const get = async (url) => { const res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { headers: { 'X-Alexandria-Token': srv.token } }); assert.equal(res.status, 200, url); return res.text(); };
    const inBooks = async (q) => { return JSON.parse(await get(`/api/search?q=${encodeURIComponent(q)}`)).hits.filter((hit) => hit.kind === 'passage'); };
    const inNotes = async (q) => JSON.parse(await get(`/api/notes/list?q=${encodeURIComponent(q)}`)).notes.map((note) => note.title);

    await check('Search finds letters printed as one by the two you type, half typed too, and the other way about', async () => {
      for (const q of ['caesar', 'Cæsar', 'cae', 'vertebra', 'vertebrae', 'verte', 'strasse', 'stras', 'straße', 'oedipus', 'caesar passed', '"vertebrae of caesar"', 'vertebrae of cae',
        '"does caesar"', '"passed the strasse"', '"strasse says oedipus"', 'schlossstrasse', '"does Cæsar"', '"Cæsar passed the Straße"']) assert.ok((await inBooks(q)).length, q);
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

    await check('a note is shown where it has the word that tells, not at the first "the"', async () => {
      for (const q of ['the farolim', '"the" farolim', 'it was the farolim']) { const { match } = JSON.parse(await get('/api/notes/list?q=' + encodeURIComponent(q))).notes[0]; assert.equal(match.text.slice(match.start, match.end), 'farolim', `${q}: ${JSON.stringify(match)}`); }
      const { match } = JSON.parse(await get('/api/notes/list?q=the&folder=Vault')).notes[0]; assert.equal(match.text.slice(match.start, match.end).toLowerCase(), 'the', 'when nothing else is typed it is looked for');
    });

    await check('a word finds the notes where it is whole and then those where it goes on, and none is lost among many', async () => {
      const { notes, total } = JSON.parse(await get('/api/notes/list?limit=500&q=quokka')), said = notes.map((note) => /quokkaville/.test(note.match.text));
      assert.equal(total, 265); assert.equal(notes.length, 265); assert.ok(said.slice(0, 260).every((x) => !x) && said.slice(260).every(Boolean), 'they stand mixed');
    });

    await check('of the notes too a word comes before the longer ones that begin with it, and what has all the words together before what has them apart', async () => {
      const list = async (q) => JSON.parse(await get('/api/notes/list?q=' + encodeURIComponent(q))).notes, shown = (n) => n.match.text.slice(n.match.start, n.match.end).toLowerCase();
      for (const q of ['whose gloam', '"whose" gloam']) { const all = await list(q); assert.deepEqual(all.map((n) => [n.title, shown(n)]), [['Typed', 'whose gloam'], ['Together', 'gloam'], ['Apart', 'gloam'], ['Longer', 'whose gloam'], ['Lone', 'gloam']], q); assert.ok(all.every((n, i) => !i || n.match.how > all[i - 1].match.how), 'it is said how well: ' + all.map((n) => n.match.how)); }
      assert.equal((await list('whose gloa')).length, 5, 'a word half typed finds them all');
      // A small word is not what a note is found by, but it is in it.
      for (const q of ['not guilty verdict', '"not" guilty verdict', 'not guilty verd']) assert.deepEqual((await list(q)).map((n) => n.title), ['Cleared'], q);
      // Words that can be printed in many ways (ss as ß, a at the end as æ) lose no note, with a small word among them or without.
      for (const [q, name] of [['the business class less', 'Monday'], ['the business class lesso', 'Monday'], ['the business class lesson', 'Monday'], ['glasses across grass', 'Glasses'], ['glasses across the grass', 'Glasses'], ['does the poem of michael speak of loss goddess happiness', 'Poem']]) assert.deepEqual((await list(q)).map((n) => n.title), [name], q);
      // Whether the last word is only the beginning of a longer one is said of the whole note, not of the piece that is shown.
      for (const q of ['watchman zinn', 'watchman zinn ']) assert.deepEqual((await list(q)).map((n) => [n.title, n.match.longer]), [['Dock', true], ['Pier', true]], q);
      for (const q of ['watchman zinnia', 'whose gloam', 'watchm']) assert.ok((await list(q)).every((n) => q === 'watchm' ? n.match.longer : !n.match.longer), q);
      const [quoted] = await list('"bosk" slept'); assert.ok(/slept|bosk\b/.test(shown(quoted)) && !/^bosket/.test(shown(quoted)), JSON.stringify(quoted.match));
    });

    await check('a note called so comes before those that only say it', async () => {
      await write('memory/notes/Rome/Cæsar.md', 'Notes on the old city.\n');
      await write('memory/notes/Rome/Untitled.md', 'Caesar is named here. Caesar, and Caesar again.\n');
      for (let i = 0; i < 100 && (await inNotes('old city')).length < 1; i++) await new Promise((done) => setTimeout(done, 100));
      const { notes } = JSON.parse(await get('/api/notes/list?folder=Rome&q=caesar'));
      assert.deepEqual(notes.map((note) => note.title), ['Cæsar', 'Untitled']);
      assert.ok(!notes[0].match, 'by its name, not by its words');
    });

    await check('a chapter is found by its name', async () => {
      await importBuffer(dir, Buffer.from('# The Death of Cæsar\n\nHe fell.\n\n# On Æsthetics\n\nWhat pleases.\n\n# The Straße\n\nA road.\n'), 'roads.md');
      const named = async (q) => JSON.parse(await get(`/api/texts?q=${encodeURIComponent(q)}`)).texts.map((text) => text.title);
      for (const [q, title] of [['caesar', 'The Death of Cæsar'], ['Cæsar', 'The Death of Cæsar'], ['aesthet', 'On Æsthetics'], ['strasse', 'The Straße']]) assert.deepEqual(await named(q), [title], q);
    });

    await check('what was found is marked as it is printed', () => {
      const said = 'Julius Cæsar crossed; vertebræ of the Œdipus kind, Straße, and Caesar too. The press.';
      const found = (q, text = said) => marked(text, termsOf(q)).filter((part) => part[1]).map((part) => part[0]);
      assert.deepEqual(found('caesar'), ['Cæsar', 'Caesar']);
      assert.deepEqual(found('cæsar'), ['Cæsar', 'Caesar']);
      assert.deepEqual(found('vertebra'), ['vertebræ']);
      assert.deepEqual(found('strasse'), ['Straße']);
      assert.deepEqual(found('"julius caesar"'), ['Julius Cæsar']);
      assert.deepEqual(found('press'), ['press']);
      assert.deepEqual(found('casar'), []);
      const signed = 'In a cafe\u0301 Julius Cæsar sat, with vertebræ, on the Straße.'; // its accent is a sign of its own
      for (const [q, word] of [['caesar', 'Cæsar'], ['vertebra', 'vertebræ'], ['strasse', 'Straße'], ['cafe', 'cafe\u0301'], ['"julius caesar"', 'Julius Cæsar']]) assert.deepEqual(found(q, signed), [word], q);
      assert.deepEqual(found('caes ', signed), []);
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
