#!/usr/bin/env node
// Full-text search engine and GET /api/search test suite.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { parseSearchQuery, searchArchive, searchForgiving } from '../server/search.mjs';
import { apart } from '../server/search-instead.mjs';
import { inTurn } from '../server/turns.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import {
  createAnnotation,
  createManuscript,
  saveManuscriptChapter,
  createMemoryEntry,
} from '../server/writes.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');
const DEV_ARCHIVE = path.join(APP_DIR, 'dev-archive');

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function run() {
  const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-search-'));
  let srv = null;

  try {
    // 1. Query parser safety on hostile / malformed queries
    await check('parseSearchQuery never throws on hostile inputs, lone quotes, operators, or punctuation', async () => {
      const weird = [
        '',
        '   ',
        '"',
        '"""',
        '"unclosed phrase',
        'AND OR NOT * ^ : ( ) [ ] { }',
        '*** ??? --- +++',
        '“curly phrase” AND naïve*',
        'a'.repeat(5000),
      ];
      for (const q of weird) {
        const parsed = parseSearchQuery(q);
        assert.ok(parsed && typeof parsed === 'object');
      }
      const pCurly = parseSearchQuery('“white whale” naïv');
      assert.equal(pCurly.phrases.length, 1);
      assert.equal(pCurly.phrases[0].text, 'white whale');
      assert.equal(pCurly.terms[0].word, 'naiv');
      assert.equal(pCurly.terms[0].prefix, true);
    });

    await check('searches take turns, and what nobody waits for any more is not looked up', async () => {
      const done = [], ask = (name, res = {}, ms = 20) => inTurn(res, async () => { done.push(name); await new Promise((r) => setTimeout(r, ms)); return name; });
      const gone = { destroyed: false }, all = [ask('a'), ask('b', gone), ask('c'), ask('d').then((x) => x)];
      gone.destroyed = true; // the next letter was typed
      assert.deepEqual(await Promise.all(all), ['a', undefined, 'c', 'd']);
      assert.deepEqual(done, ['a', 'c', 'd']);
      await assert.rejects(inTurn({}, async () => { throw new Error('no'); }), /no/);
      assert.equal(await ask('after a failure'), 'after a failure');
      // A slow search in one lane (e.g. notes reading in) must not block a book search in another lane.
      let releaseNotes;
      const slowNotes = inTurn({}, () => new Promise((r) => { releaseNotes = () => r('notes'); }), 'notes');
      const t0 = performance.now();
      const fastBook = await inTurn({}, async () => 'book', 'search');
      const dt = performance.now() - t0;
      releaseNotes();
      assert.equal(fastBook, 'book');
      assert.equal(await slowNotes, 'notes');
      assert.ok(dt < 300, `book search waited ${Math.round(dt)} ms behind slow notes lane`);
    });

    // 2. Build a multi-kind archive (books, notes, manuscripts, memories, linked notes, agent memory, summons)
    await ensureArchiveLayout(tmpArchive);

    const writeBook = async (id, title, author, chapters) => {
      const dir = path.join(tmpArchive, 'books', id);
      await atomicWriteJson(path.join(dir, 'meta.json'), { id, title, short: title, author, year: 1851 });
      for (let i = 0; i < chapters.length; i++) {
        const ch = chapters[i];
        await atomicWriteJson(path.join(dir, 'text', `${String(i + 1).padStart(3, '0')}.json`), {
          id: ch.id,
          n: i + 1,
          title: ch.title,
          blocks: ch.blocks.map((text, bi) => ({ id: `${ch.id}:${bi + 1}`, n: bi + 1, text })),
          footnotes: ch.footnotes || [],
        });
      }
    };

    await writeBook('w-alpha', 'Alpha Voyages', 'Herman Melville', [
      {
        id: 't-alpha-1',
        title: 'First Harbour',
        blocks: [
          'The harbour lantern glowed above the salt flats.',
          'At the café they spoke of a white whale sighted beyond the reef.',
          'A second mention of the white whale closed the logbook.',
        ],
      },
      {
        id: 't-alpha-2',
        title: 'Second Harbour',
        blocks: [
          'Another sighting of the white whale near the meridian, off the Große Straße.',
          'Soundings showed twelve fathoms of pale water.',
        ],
      },
      {
        id: 't-alpha-3',
        title: 'Third Harbour',
        blocks: ['Third log of the white whale in winter mist.'],
      },
      {
        id: 't-alpha-4',
        title: 'Fourth Harbour',
        blocks: ['Fourth log of the white whale before dawn.'],
      },
    ]);

    await writeBook('w-beta', 'Beta Chronicles', 'José Saramago', [
      {
        id: 't-beta-1',
        title: 'Naïve Chart',
        blocks: [
          'The naïve cartographer drew the white whale at the edge of the sea.',
          'No café stood on that promontory.',
        ],
      },
    ]);

    await createAnnotation(tmpArchive, {
      textId: 't-alpha-1',
      block: 2,
      start: 28,
      end: 39,
      quote: 'white whale',
      kind: 'note',
      note: 'Compare this white whale sighting with the café conversation.',
    });

    const ms = await createManuscript(tmpArchive, { title: 'The Salt Ledger', kind: 'novel' });
    await saveManuscriptChapter(tmpArchive, ms.manuscript.id, 1, {
      title: 'Chapter One',
      text: 'The harbour smelled of brine.\n\nIn the café window hung a sketch of a white whale.',
    });
    await saveManuscriptChapter(tmpArchive, ms.manuscript.id, 2, {
      title: 'Chapter Two',
      text: 'Another white whale appeared in the marginalia.',
    });

    await createMemoryEntry(tmpArchive, {
      date: '2026-12-20',
      title: 'Winter Notebook',
      body: 'Stopped at the café by the pier thinking about the white whale.',
    });

    await atomicWriteFile(
      path.join(tmpArchive, 'memory', 'notes', 'Research', 'Whales.md'),
      '# White Whale Notes\n\nCross-check the naïve café anecdote.\n'
    );

    await atomicWriteFile(
      path.join(tmpArchive, 'memory', 'agents', 'claude', 'understanding.jsonl'),
      JSON.stringify({
        id: 'cl-u-01',
        title: 'Recurring image',
        text: 'The white whale appears across both notebooks and chapters.',
        updated: '2026-12-20',
      }) + '\n'
    );

    await atomicWriteJson(path.join(tmpArchive, 'summons', 's-01.json'), {
      id: 's-01',
      date: '2026-12-20',
      surface: 'reader',
      agent: 'codex',
      anchor: { ref: 't-alpha-1:2', quote: 'white whale' },
      prompt: '@codex count white whale mentions',
      response: ['The phrase white whale appears in four chapters and one café entry.'],
      residue: { gloss: 'White whale occurs across chapters.' },
    });

    srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${srv.port}`;
    const authFetch = (url, init = {}) =>
      fetch(url, { ...init, headers: { ...(init.headers || {}), 'X-Alexandria-Token': srv.token } });

    // 3. Unified search across all 6 public kinds + archive-wide counts + snippet pairs + exact block
    await check('GET /api/search/places says where in a book the words stand, in its order', async () => {
      const where = async (work, q) => (await authFetch(`${base}/api/search/places?work=${work}&q=${encodeURIComponent(q)}`)).json();
      const whale = await where('w-alpha', 'white whale'), of = (id) => (x) => x[1].startsWith(id), last = await where('w-alpha', 'meridian'), either = await where('w-alpha', 'lantern meridian');
      assert.deepEqual(whale.at.map((x) => x[1]).slice(0, 3), ['t-alpha-1:2', 't-alpha-1:3', 't-alpha-2:1']); assert.ok(whale.at.every((x) => of('t-alpha-')(x)), 'from another book');
      assert.deepEqual(whale.chapters.map((c) => c.slice(1)).slice(0, 2), [['t-alpha-1', 'First Harbour'], ['t-alpha-2', 'Second Harbour']]);
      const parts = whale.at.map((x) => x[0]); assert.ok(parts[0] > 0 && parts.every((p, i) => !i || p > parts[i - 1]) && parts[1] < whale.chapters[1][0] && parts[2] >= whale.chapters[1][0] && parts[2] < 1, parts.join());
      assert.deepEqual(whale.at.map((x) => x[2]).slice(0, 3), [0, 0, 1]);
      assert.ok(last.at.length === 1 && last.at[0][0] > parts[2], 'further on in the same paragraph is further on in the book');
      assert.deepEqual((await where('w-alpha', 'Straße')).at.map((x) => x[1]), last.at.map((x) => x[1]), 'a letter the index keeps as it is'); assert.deepEqual((await where('w-alpha', 'STRAẞE')).at.map((x) => x[1]), last.at.map((x) => x[1]), 'and as a capital');
      assert.deepEqual((await where('w-alpha', 'Strasse')).at.map((x) => x[1]), last.at.map((x) => x[1]), 'typed as two letters');
      assert.deepEqual(either.at.map((x) => x[1]), ['t-alpha-1:1', 't-alpha-2:1'], 'no paragraph has both: each that has one');
      assert.deepEqual(await where('w-nobody', 'whale'), { at: [], chapters: [] }); assert.deepEqual((await where('w-alpha', '  ')).at, []); assert.deepEqual((await where('w-alpha', 'zeppelin')).at, []);
    });

    await check('GET /api/search finds matches across books, notes, manuscripts, memories, linked notes, agents, and answers', async () => {
      const res = await authFetch(`${base}/api/search?q=${encodeURIComponent('"white whale"')}`);
      assert.equal(res.status, 200);
      const data = await res.json();

      assert.ok(data.total >= 10, `Expected >= 10 total matches, got ${data.total}`);
      assert.ok(data.counts.passage >= 5, `Expected >= 5 passage hits, got ${data.counts.passage}`);
      assert.equal(data.counts.note, 1, `Expected 1 note hit, got ${data.counts.note}`);
      assert.equal(data.counts.manuscript, 2, `Expected 2 manuscript hits, got ${data.counts.manuscript}`);
      assert.equal(data.counts.memory, 2, `Expected 2 memory hits (dated + linked note), got ${data.counts.memory}`);
      assert.equal(data.counts.agent, 1, `Expected 1 agent hit, got ${data.counts.agent}`);
      assert.equal(data.counts.answer, 1, `Expected 1 answer hit, got ${data.counts.answer}`);

      // Verify snippet is [[text, isMatch], ...] plain text with no HTML tags and exact block on passage hits
      const alphaHit = data.hits.find((h) => h.textId === 't-alpha-1' && h.kind === 'passage');
      assert.ok(alphaHit, 'Missing t-alpha-1 passage hit');
      assert.equal(alphaHit.block, 't-alpha-1:2', `Expected exact block t-alpha-1:2, got ${alphaHit.block}`);
      assert.ok(Array.isArray(alphaHit.snippet) && alphaHit.snippet.some(([, m]) => m === true), 'Missing marked match in snippet');
      assert.ok(alphaHit.snippet.every(([txt]) => !/<mark>/i.test(txt)), 'Plain snippet must not contain HTML');

      // Verify linked note returns relPath & line
      const linkedHit = data.hits.find((h) => h.subkind === 'note-doc');
      assert.ok(linkedHit && linkedHit.relPath === 'Research/Whales.md', 'Missing linked note hit');
    });

    // 4. Accents ignored + curly quotes + prefix matching + exact UTF-16 offsets
    await check('search ignores accents and curly quotes, supports prefix matching, and returns exact UTF-16 offsets', async () => {
      const res = await authFetch(`${base}/api/search?q=${encodeURIComponent('cafe')}`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(data.total >= 5, `Expected accent-insensitive matches for cafe, got ${data.total}`);

      const alphaHit = data.hits.find((h) => h.textId === 't-alpha-1' && h.kind === 'passage');
      assert.ok(alphaHit, 'Expected t-alpha-1 hit for cafe -> café');
      const blockStr = 'At the café they spoke of a white whale sighted beyond the reef.';
      assert.equal(blockStr.slice(alphaHit.start, alphaHit.end), 'café', 'UTF-16 start/end did not slice exact accented word');

      // Prefix match on last word ("cartograph" -> "cartographer") + accent-insensitive first word ("naive" -> "naïve")
      const prefRes = await (await authFetch(`${base}/api/search?q=${encodeURIComponent('naive cartograph')}`)).json();
      assert.ok(prefRes.hits.some((h) => h.textId === 't-beta-1'), 'Prefix + accent-insensitive query missed t-beta-1');

      // Explicit wildcard prefix on earlier word ("naiv* cartograph")
      const wildRes = await (await authFetch(`${base}/api/search?q=${encodeURIComponent('naiv* cartograph')}`)).json();
      assert.ok(wildRes.hits.some((h) => h.textId === 't-beta-1'), 'Explicit wildcard prefix missed t-beta-1');

      // Manuscript hit in relevance search includes exact paragraph block id and UTF-16 offsets
      const msRel = await (await authFetch(`${base}/api/search?q=${encodeURIComponent('"white whale"')}&kind=manuscript`)).json();
      const msCh1 = msRel.hits.find((h) => h.textId === `${ms.manuscript.id}/01`);
      assert.ok(msCh1 && msCh1.block === `${ms.manuscript.id}/01:2`, `Expected manuscript block :2, got ${msCh1 && msCh1.block}`);
    });

    // 5. Diversity interleaving (never > 2 consecutive hits from same book when others match)
    await check('relevance results never show more than two hits in a row from one book when others match', async () => {
      const data = await (await authFetch(`${base}/api/search?q=${encodeURIComponent('"white whale"')}&kind=passage`)).json();
      assert.ok(data.hits.length >= 5);
      let streak = 0;
      let prevWork = null;
      for (let i = 0; i < data.hits.length; i++) {
        const w = data.hits[i].workId;
        if (w === prevWork) streak++;
        else { prevWork = w; streak = 1; }
        // Only check while another book still exists later in the list
        const otherLater = data.hits.slice(i + 1).some((h) => h.workId !== w);
        if (otherLater) {
          assert.ok(streak <= 2, `Found ${streak} consecutive hits from ${w} while other books remained`);
        }
      }
    });

    await check('words that stand together as they were typed come first, and show their own passage', async () => {
      const sea = 'the sea of the south and the great calm of the evening, ';
      await writeBook('w-shroud', 'Of the Sea', 'Nobody', [
        { id: 't-shroud-1', title: 'The Great Sea', blocks: ['A shroud was sewn.', 'The great sea, the great sea.'] },
        { id: 't-shroud-2', title: 'The Sea', blocks: [sea.repeat(12), 'A shroud of linen, great and white.', sea.repeat(12)] },
        { id: 't-shroud-3', title: 'Last', blocks: [sea.repeat(8), 'It closed; and the great shroud of the sea rolled on.', 'The sea, the great sea.', sea.repeat(8)] },
        { id: 't-shroud-4', title: 'Notes', blocks: ['A shroud, great as the sea.', sea.repeat(8)], footnotes: [{ id: 'fn-1', paragraphs: ['Compare the great shroud of the seafarers.'] }] },
      ]);
      const ask = async (q, more = '') => (await authFetch(`${base}/api/search?kind=passage&q=${encodeURIComponent(q)}${more}`)).json();
      const said = (h) => h.snippet.filter(([, is]) => is).map(([t]) => t);
      // As it is typed, as Search sends it with every finished word in quotes, and while the last word is still growing.
      for (const q of ['great shroud of the sea', '"great" "shroud" "of" "the" sea', 'Great shroud, of the se']) {
        const { hits, total } = await ask(q);
        assert.equal(total, 4, q);
        assert.deepEqual(hits.slice(0, 2).map((h) => h.block).sort(), ['fn-1', 't-shroud-3:2'], `${q}: the two that say it, a footnote too`);
        const three = hits.find((h) => h.textId === 't-shroud-3');
        assert.ok(said(three).some((t) => /great shroud of the sea/.test(t)), `${q}: ${JSON.stringify(three.snippet)}`);
      }
      assert.deepEqual((await ask('great shroud of the sea', '&limit=2&offset=2')).hits.map((h) => h.textId), (await ask('great shroud of the sea')).hits.slice(2).map((h) => h.textId), 'the pages follow each other');
      assert.equal((await ask('great shroud of the sea')).hits.find((h) => h.textId === 't-shroud-2').block, 't-shroud-2:1', 'else the paragraph with most of the words');
      assert.deepEqual((await ask('"shroud of the sea" great')).hits.map((h) => h.textId), ['t-shroud-3'], 'words in quotes keep their meaning');
      // The last word may still be growing, but the chapter and the paragraph where it stands whole come first.
      await writeBook('w-bosk', 'Wood and Bush', 'Nobody', [{ id: 't-bosk-1', title: 'Shrubs', blocks: ['By the bosket, by the bosket, by the bosket.'] }, { id: 't-bosk-2', title: 'Trees', blocks: ['By the bosket.', sea.repeat(9) + 'We slept by the bosk.'], footnotes: [{ id: 'fn-9', paragraphs: ['See the bosket.'] }] }]);
      for (const q of ['the bosk', 'bosk', '"the" bosk']) {
        const { hits, total } = await ask(q); assert.equal(total, 2, q); assert.deepEqual(hits.map((h) => h.block), ['t-bosk-2:2', 't-bosk-1:1'], q); assert.ok(said(hits[0]).at(-1).endsWith('bosk'), q + ': ' + JSON.stringify(hits[0].snippet));
      }
      assert.deepEqual((await ask('the boske')).hits.map((h) => h.textId).sort(), ['t-bosk-1', 't-bosk-2'], 'and a word half typed finds as before');
      // "the" says little: a passage is chosen and cut for the word that tells, where the two never stand together.
      const the = 'In the court, in the mill, in the barn and in the shed there was no room. ';
      await writeBook('w-farolim', 'Harbour Lights', 'Nobody', [{ id: 't-farolim-1', title: 'One', blocks: [the.repeat(6), the.repeat(3) + 'Then a farolim was lit.', 'A farolim burns.'] }]);
      const [far] = (await ask('the farolim')).hits;
      assert.equal(far.block, 't-farolim-1:2');
      assert.ok(said(far).includes('farolim'), 'it is cut at a "the": ' + JSON.stringify(far.snippet));
      // However many small words a paragraph has, it does not stand for the one that has the word, be that a note at the foot.
      await writeBook('w-skerry', 'Harbour Dark', 'Nobody', [
        { id: 't-skerry-1', title: 'One', blocks: ['He was in the mill, and it was the one he was in. ' + the.repeat(40), 'A skerry.', the.repeat(300) + 'Another skerry.'] },
        { id: 't-skerry-2', title: 'Two', blocks: [the.repeat(8)], footnotes: [{ id: 'fn-8', paragraphs: ['A skerry is a rock.'] }] },
        { id: 't-skerry-3', title: 'Three', blocks: ['He was in the mill, and it was he.', the.repeat(300) + 'Another skerry.'] },
      ]);
      for (const q of ['the skerry', '"the" skerry', '"in" "the" skerry', '"he" "was" "in" "the" skerry', 'skerry in the']) for (const h of (await ask(q)).hits) assert.ok(said(h).includes('skerry'), `${q}: ${h.block} ${JSON.stringify(h.snippet)}`);
      assert.equal((await ask('"in" "the" skerry')).total, 3);
    });

    await check('a word comes before the longer ones that begin with it, and a passage with all the words before one with some of them', async () => {
      const ask = async (q, more = '') => (await authFetch(`${base}/api/search?q=${encodeURIComponent(q)}${more}`)).json(), said = (hit) => hit.snippet.filter(([, is]) => is).map(([s]) => s.toLowerCase()), far = 'It rained, and rained, and the rain ran down over every stone. '.repeat(6);
      await writeBook('w-gloam', 'Evenings', 'Nobody', [
        { id: 't-gloam-1', title: 'Longer', blocks: ['Whose gloaming, whose gloaming, whose gloaming was it?'] },                            // in a row, but only the beginning of it
        { id: 't-gloam-2', title: 'Apart', blocks: ['Whose, whose and whose?', 'A gloaming, a gloaming.', far, 'It was the gloam.'] },         // in two places
        { id: 't-gloam-3', title: 'Together', blocks: ['Whose gloaming?', far, 'Nobody knew whose the gloam was, or the gloaming.'] },
        { id: 't-gloam-4', title: 'As typed', blocks: ['Whose, in a gloam?', 'Whose gloam was it?'] },
        { id: 't-gloam-5', title: 'Longer and apart', blocks: ['Whose, whose and whose?', far, 'A gloaming.'] },
        { id: 't-gloam-6', title: 'Next to each other', blocks: ['They asked whose.', 'The gloam came.'] },
      ]);
      const order = async (q) => (await ask(q)).hits.map((h) => h.block);
      for (const q of ['whose gloam', '"whose" gloam']) {
        const { hits } = await ask(q), at = hits.map((h) => h.block);
        assert.deepEqual([at.slice(0, 2), at.slice(2, 4).sort(), at.slice(4)], [['t-gloam-4:2', 't-gloam-3:3'], ['t-gloam-2:4', 't-gloam-6:2'], ['t-gloam-1:1', 't-gloam-5:3']], `${q}: ${at}`);
        for (const h of hits.slice(0, 4)) assert.ok(said(h).some((w) => w.endsWith('gloam')) && !said(h).includes('gloaming'), `${q}: ${JSON.stringify(h.snippet)}`);
        assert.deepEqual([...(await ask(q, '&limit=3')).hits, ...(await ask(q, '&limit=3&offset=3')).hits].map((h) => h.block).sort(), [...at].sort(), 'none is lost or told twice from page to page');
      }
      assert.deepEqual((await order('whose gloa')).length, 6, 'a word half typed finds them all'); assert.deepEqual(new Set((await order('gloam')).slice(0, 4)), new Set(['t-gloam-2:4', 't-gloam-3:3', 't-gloam-4:1', 't-gloam-6:2']), 'and one word alone');
      // Asked as a question it is the same: an answer with the word itself, then the row that only has a longer one, and then the rest.
      const asked = (await ask('"whose" gloam', '&near=whose+gloam')).hits.map((h) => h.textId); assert.deepEqual([asked[0], asked.slice(1, 3).sort(), asked[3], asked.slice(4).sort()], ['t-gloam-4', ['t-gloam-3', 't-gloam-6'], 't-gloam-1', ['t-gloam-2', 't-gloam-5']], 'as a question: ' + asked);
      // So much typed that all of it in a row is what is meant: then it may still be growing.
      await writeBook('w-lugger', 'Boats', 'Nobody', [{ id: 't-lugger-1', title: 'Here', blocks: ['A brown lugger lay at the pier, and a keel was laid.'] }, { id: 't-lugger-2', title: 'There', blocks: ['A keel. The brown lugger keelson was laid.'] }]);
      assert.deepEqual(await order('brown lugger keel'), ['t-lugger-2:1', 't-lugger-1:1']);
      // Far apart, but in one paragraph: before one that has only one of them, however often.
      await writeBook('w-sextant', 'Instruments', 'Nobody', [{ id: 't-sextant-1', title: 'One of them', blocks: ['The binnacle, the binnacle, the binnacle, the binnacle.', far, 'A sextant.'] }, { id: 't-sextant-2', title: 'Both', blocks: ['The binnacle shone. ' + far.repeat(3) + 'There lay a sextant.'] }]);
      assert.deepEqual((await order('binnacle sextant')).map((b) => b.slice(0, 11)), ['t-sextant-2', 't-sextant-1']);
      // Neither of two words that tell stands beside the other: the rarer one is shown. And a word with a hyphen is found without.
      await writeBook('w-thole', 'Oars', 'Nobody', [{ id: 't-thole-1', title: 'One', blocks: ['The oarlock, the oarlock.', far, 'An oarlock.', far, 'A tholepin.'] }, { id: 't-thole-2', title: 'Two', blocks: ['In the court, in the mill, in the barn, in the shed. '.repeat(6) + 'A flat bottomed punt.'] }]);
      assert.deepEqual(await order('oarlock tholepin'), ['t-thole-1:5']); assert.ok(said((await ask('"the" flat-bottomed')).hits[0]).join(' ').includes('flat'), JSON.stringify((await ask('"the" flat-bottomed')).hits[0].snippet));
    });

    await check('a word that is printed with a hyphen is found without it, and marked as it is printed; "from day to day" is not', async () => {
      await writeBook('w-packet', 'The Good-Bye', 'Nobody', [
        { id: 't-packet-1', title: 'One', blocks: ['Nothing here.', 'The packet sails to-day, and the harbour-master with it.'] },
        { id: 't-packet-2', title: 'Two', blocks: ['From day to day the packet waited; the master of the harbour slept.'] },
        { id: 't-packet-3', title: 'Three', blocks: ['She sails today. Not to-morrow, not to\u2011night.'] },
        { id: 't-packet-4', title: 'Four', blocks: ['Today\u2014tomorrow\u2014never.'] },
      ]);
      const ask = async (q, more = '&workId=w-packet') => (await authFetch(`${base}/api/search?kind=passage&q=${encodeURIComponent(q)}${more}`)).json();
      const marks = (h) => h.snippet.filter(([, on]) => on).map(([w]) => w).join(' '), found = async (q, more) => (await ask(q, more)).hits.map((h) => `${h.textId.at(-1)} ${marks(h)}`).sort();
      for (const q of ['today', '"today"']) assert.deepEqual(await found(q), ['1 to-day', '3 today', '4 Today'], q);
      for (const q of ['toda', 'harbourm', 'harbourmaster']) assert.ok((await found(q)).some((x) => /^1 (?:to-day|harbour-master)$/.test(x)), q);
      assert.deepEqual(await found('tonight'), ['3 to\u2011night']);
      assert.deepEqual((await found('packet today', '')).slice(0, 1), ['1 packet to-day']);
      assert.deepEqual(await found('today', '&workId=w-packet&order=reading'), ['1 to-day', '3 today', '4 Today']);
      assert.ok((await ask('goodbye', '')).total > 0, 'the title of a book');
    });

    await check('a word typed with a hyphen is found without it, and a name or a "dont" typed without its apostrophe with it', async () => {
      await writeBook('w-quay', 'The Quay', 'Nobody', [
        { id: 't-quay-1', title: 'One', blocks: ['Nothing here.', 'Today the cooperage of Mr O\u2019Brannock was shut.'] },
        { id: 't-quay-2', title: 'Two', blocks: ["I don't know, said O'Brannock, whether it opens to-day."] },
        { id: 't-quay-3', title: 'Three', blocks: ['The over-large door, and the owner of it.'] },
        { id: 't-quay-4', title: 'Four', blocks: ["I'd well believe it, and she'd evil dreams. O men! The co-op, love! death."] },
        { id: 't-quay-5', title: 'Five', blocks: ["The coopers came, and he didn't."] },
      ]);
      const found = async (q) => (await (await authFetch(`${base}/api/search?kind=passage&workId=w-quay&q=${encodeURIComponent(q)}`)).json()).hits.map((h) => `${h.textId.at(-1)} ${h.snippet.filter(([, on]) => on).map(([w]) => w).join(' ')}`).sort();
      for (const q of ['to-day', '"to-day"']) assert.deepEqual(await found(q), ['1 Today', '2 to-day'], q);
      assert.deepEqual(await found('co-opera'), ['1 cooperage']);
      for (const q of ['obrannock', '"obrannock"', 'obran', "o'brannock"]) assert.deepEqual(await found(q), ['1 O\u2019Brannock', "2 O'Brannock"], q);
      for (const q of ['dont', '"dont" know']) assert.match((await found(q)).join(), /^2 don't/, q);
      for (const q of ['dwell', 'devil', 'omen']) assert.deepEqual(await found(q), [], q + ': two words that stand side by side are not one');
      assert.deepEqual(await found('co-op'), ['4 co-op']); assert.deepEqual(await found("o-brannock"), ['1 O\u2019Brannock', "2 O'Brannock"]); assert.deepEqual(await found('love-death'), ['4 love! death']);
      assert.deepEqual(await found('didnt'), ["5 didn't"]);
      assert.deepEqual(await found('owner'), ['3 owner']);
      assert.deepEqual(await found('overlarge'), ['3 over-large']);
    });

    // 6. Filters: kind, workId, author (accent-insensitive), offset pagination, and empty/hostile queries
    await check('filters by kind, workId, author, offset pagination, and hostile queries work cleanly', async () => {
      // Kind filter preserves archive-wide counts while filtering hits & total
      const notesOnly = await (await authFetch(`${base}/api/search?q=${encodeURIComponent('"white whale"')}&kind=note,answer`)).json();
      assert.equal(notesOnly.total, 2);
      assert.ok(notesOnly.counts.passage >= 5, 'counts must remain archive-wide even when filtered by kind');
      assert.ok(notesOnly.hits.every((h) => h.kind === 'note' || h.kind === 'answer'));

      // Author filter (accent-insensitive: "Jose" matches "José Saramago")
      const byAuthor = await (await authFetch(`${base}/api/search?q=${encodeURIComponent('white whale')}&author=Jose`)).json();
      assert.ok(byAuthor.total >= 1);
      assert.ok(byAuthor.hits.every((h) => h.workId === 'w-beta'));

      // Pagination via offset
      const p1 = await (await authFetch(`${base}/api/search?q=${encodeURIComponent('"white whale"')}&limit=3&offset=0`)).json();
      const p2 = await (await authFetch(`${base}/api/search?q=${encodeURIComponent('"white whale"')}&limit=3&offset=3`)).json();
      assert.equal(p1.hits.length, 3);
      assert.equal(p2.hits.length, 3);
      assert.notEqual(p1.hits[0].id, p2.hits[0].id);

      // Empty and hostile queries never return 500
      for (const bad of ['', '"', 'AND OR NOT * ( ) [ ] : ^']) {
        const r = await authFetch(`${base}/api/search?q=${encodeURIComponent(bad)}`);
        assert.equal(r.status, 200, `Expected 200 for query ${JSON.stringify(bad)}, got ${r.status}`);
        const j = await r.json();
        assert.ok(Array.isArray(j.hits));
      }
    });

    // 7. Reading-order search scoped to a work or manuscript (every hit with exact UTF-16 offsets)
    await check('order=reading returns every hit in exact chapter and block order with UTF-16 offsets', async () => {
      const bookRead = await (
        await authFetch(`${base}/api/search?q=${encodeURIComponent('"white whale"')}&workId=w-alpha&order=reading`)
      ).json();
      // t-alpha-1 has 2 hits (block 2 and block 3), t-alpha-2/3/4 have 1 each = 5 total
      assert.equal(bookRead.total, 5, `Expected 5 reading-order hits in w-alpha, got ${bookRead.total}`);
      assert.deepEqual(
        bookRead.hits.map((h) => h.block),
        ['t-alpha-1:2', 't-alpha-1:3', 't-alpha-2:1', 't-alpha-3:1', 't-alpha-4:1']
      );

      const msRead = await (
        await authFetch(`${base}/api/search?q=${encodeURIComponent('"white whale"')}&manuscript=${encodeURIComponent(ms.manuscript.id)}&order=reading`)
      ).json();
      assert.equal(msRead.total, 2);
      assert.equal(msRead.hits[0].textId, `${ms.manuscript.id}/01`);
      assert.equal(msRead.hits[1].textId, `${ms.manuscript.id}/02`);
    });

    // 8. Newly written notes, memories, and manuscript edits are searchable immediately after an earlier search
    await check('newly written notes, memories, and manuscript edits appear in search right after an earlier search', async () => {
      // Prime the search metadata cache first
      const prime = await (await authFetch(`${base}/api/search?q=kestrel`)).json();
      assert.equal(prime.total, 0);

      // Write a new annotation, memory entry, and updated manuscript chapter via the live API
      const aRes = await authFetch(`${base}/api/annotations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          textId: 't-alpha-1',
          block: 1,
          start: 0,
          end: 11,
          quote: 'The harbour',
          kind: 'note',
          note: 'Spotted a kestrel hovering over the pier.',
        }),
      });
      assert.equal(aRes.status, 201);

      const mRes = await authFetch(`${base}/api/memory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: '2026-12-21',
          title: 'Kestrel Entry',
          body: 'A kestrel circled above the salt flats.',
        }),
      });
      assert.equal(mRes.status, 201);

      const msRes = await authFetch(`${base}/api/manuscripts/${encodeURIComponent(ms.manuscript.id)}/chapters/1`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Chapter One',
          text: 'The harbour smelled of brine.\n\nA kestrel perched beside the white whale sketch.',
        }),
      });
      assert.equal(msRes.status, 200);

      const after = await (await authFetch(`${base}/api/search?q=kestrel`)).json();
      assert.equal(after.counts.note, 1, `Expected 1 note hit for kestrel, got ${after.counts.note}`);
      assert.equal(after.counts.memory, 1, `Expected 1 memory hit for kestrel, got ${after.counts.memory}`);
      assert.equal(after.counts.manuscript, 1, `Expected 1 manuscript hit for kestrel, got ${after.counts.manuscript}`);
      assert.equal(after.total, 3, `Expected 3 total hits for kestrel, got ${after.total}`);

      // order=reading honors kind and author filters
      const readWrongKind = await (await authFetch(`${base}/api/search?q=whale&workId=w-alpha&order=reading&kind=note`)).json();
      assert.equal(readWrongKind.total, 0, 'order=reading with kind=note should exclude book passages');
      const readWrongAuthor = await (await authFetch(`${base}/api/search?q=whale&workId=w-alpha&order=reading&author=nonexistent`)).json();
      assert.equal(readWrongAuthor.total, 0, 'order=reading with mismatched author should return 0 hits');
      const readRightAuthor = await (await authFetch(`${base}/api/search?q=whale&workId=w-alpha&order=reading&author=melville`)).json();
      assert.ok(readRightAuthor.total >= 1, 'order=reading with matching author should return book passage hits');
    });

    // 9. Real 10-book dev-archive search speed & accuracy (warm query)
    await check('a letter missed, added, swapped or changed is put right from the words the books have, only when yours find hardly anything', async () => {
      assert.deepEqual([apart('lmp', 'lamp', 1), apart('melvile', 'melville', 1), apart('qeue', 'queue', 1), apart('harpoon', 'harpon', 1), apart('brdg', 'bridge', 1), apart('brdg', 'bridge', 1, true), apart('ab', 'cd', 1)], [1, 1, 1, 1, 2, 1, 2]);
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-instead-'));
      try {
        await ensureArchiveLayout(dir);
        const at = path.join(dir, 'books', 'w-pequod');
        await atomicWriteJson(path.join(at, 'meta.json'), { id: 'w-pequod', title: 'The Pequod', short: 'Pequod', author: 'Herman Melville', year: 1851 });
        const blocks = ['Queequeg sharpened his harpoon by the lamp on the bridge.', 'And Queequeg slept.', 'Queequeg woke.', 'A lamp hung over the bridge, and the limp flag with it.', 'Once a quibble was heard.', 'Moby Dick rose.'];
        await atomicWriteJson(path.join(at, 'text', '001.json'), { id: 't-pequod-1', n: 1, title: 'Loomings', blocks: blocks.map((text, i) => ({ id: `t-pequod-1:${i + 1}`, n: i + 1, text })), footnotes: [] });
        await atomicWriteJson(path.join(at, 'text', '002.json'), { id: 't-pequod-2', n: 2, title: 'Ashore', blocks: [{ id: 't-pequod-2:1', n: 1, text: 'The dike held.' }], footnotes: [] });
        const ask = async (typed) => { const r = await searchForgiving(dir, { q: typed, typed, kind: 'passage' }); return [r.instead || null, r.total > 0]; };
        assert.deepEqual(await ask('quequeg'), ['Queequeg', true], 'a letter missing, and written as the book writes it');
        assert.deepEqual(await ask('Melvile'), ['Melville', true], 'an author');
        assert.deepEqual(await ask('lmp brdg'), ['lamp bridge', true], 'two words, one of them still being typed');
        assert.deepEqual(await ask('harpooon by the lmap '), ['harpoon by the lamp', true], 'added, and swapped');
        assert.deepEqual(await ask('Moby Dik'), ['Moby Dick', true], 'your last word begins another, but the words together find nothing');
        assert.deepEqual(await ask('queequeg'), [null, true], 'found as typed');
        assert.deepEqual(await ask('quee'), [null, true], 'the beginning of a word');
        assert.deepEqual(await ask('"quequeg"'), [null, false], 'what you set in quotes stays as it is');
        assert.deepEqual(await ask('zzzzzz'), [null, false], 'nothing near it, so nothing');
        assert.deepEqual(await ask('quibble'), [null, true], 'a word that is there once is not taken from you');
        assert.equal((await searchForgiving(dir, { q: 'quequeg', kind: 'passage' })).instead, undefined, 'asked without your words as typed, nothing is put right');
      } finally {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('ten-book dev archive searches accurately and quickly', async () => {
      // Ensure dev-archive index exists before measuring search latency
      await searchArchive(DEV_ARCHIVE, { q: 'whale', limit: 5 });
      const searchLimit = 10_000;
      const res = await searchArchive(DEV_ARCHIVE, { q: '"white whale"', limit: 40 });
      assert.ok(res.total >= 10, `Expected >= 10 matches for "white whale" in dev-archive, got ${res.total}`);
      assert.ok(res.hits.length > 0 && res.hits[0].block, 'Expected exact block id on dev-archive search hit');
      assert.ok(res.tookMs < searchLimit, `Search took ${res.tookMs} ms on 10 books (limit ${searchLimit} ms)`);
      // As Search sends them: every passage shows a word that tells, not only an "in" or a "the".
      for (const [q, tell] of [['"in" "the" whale', /whale/i], ['"he" "was" "in" "the" woods', /woods/i], ['"of" "the" "old" sea', /old|sea/i], ['"she" "had" "been" "to" "the" lake', /lake/i], ['"my" father', /father/i]]) {
        const { hits } = await searchArchive(DEV_ARCHIVE, { q, kind: 'passage', limit: 100 }), without = hits.filter((h) => !h.snippet.some(([s, is]) => is && tell.test(s)));
        assert.ok(hits.length > 3 && !without.length, `${q}: ${without.length} of ${hits.length} show nothing of it, ${without.slice(0, 2).map((h) => h.block + ' ' + JSON.stringify(h.snippet)).join(' ')}`);
      }
    });

    // 10. Non-Latin scripts (Russian, Korean, Japanese, Greek), contractions/hyphens, and pagination past 1,200 hits
    await check('Russian, Korean, Japanese, Greek, contractions, hyphenated words, and pagination past 1,200 hits work cleanly', async () => {
      const mRes = await authFetch(`${base}/api/memory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: '2026-12-22',
          title: 'Multilingual Entry',
          body: "Российский ёж и майский ветер. 한국어 도서관과 바다. 日本語の図書館とがっこうの本. Ο λόγος και ἀλήθεια. We don't test well-known tides with a standalone t letter.",
        }),
      });
      assert.equal(mRes.status, 201);

      for (const word of ['ёж', 'майский', '한국어', '바다', '図書館', 'がっこう', 'λόγος', 'ἀλήθεια']) {
        const res = await (await authFetch(`${base}/api/search?q=${encodeURIComponent(word)}`)).json();
        assert.ok(res.total >= 1, `Expected search hit for ${word}, got total=${res.total}`);
        const hit = res.hits[0];
        assert.ok(hit.snippet.some(([, isMatch]) => isMatch), `Expected highlighted match snippet for ${word}`);
      }

      // Greek without its accents, Arabic and Hebrew without their vowel signs, ё as е: found, and marked as they are written.
      await authFetch(`${base}/api/memory`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: '2026-12-23', title: 'Signs', body: 'Ἐν ἀρχῇ ἦν ὁ λόγος. هٰذَا كِتَابٌ قَدِيمٌ. שָׁלוֹם עֲלֵיכֶם. Зелёная ёлка.' }) });
      for (const [asked, said] of [['αρχη', 'ἀρχῇ'], ['ΛΟΓΟΣ', 'λόγος'], ['"ην ο λογος"', 'ἦν ὁ λόγος'], ['كتاب', 'كِتَابٌ'], ['"كتاب قديم"', 'كِتَابٌ قَدِيمٌ'], ['כִּתוב', null], ['שלום', 'שָׁלוֹם'], ['елка', 'ёлка'], ['иод', null]]) {
        const res = await (await authFetch(`${base}/api/search?q=${encodeURIComponent(asked)}`)).json();
        const hit = (res.hits || []).find((h) => h.title === 'Signs');
        assert.equal(hit ? hit.snippet.filter(([, m]) => m).map(([s]) => s).join('|') : null, said, asked);
      }

      // Contraction "don't" must highlight "don't" as a phrase and never highlight standalone "t"
      const dontRes = await (await authFetch(`${base}/api/search?q=${encodeURIComponent("don't")}`)).json();
      assert.ok(dontRes.total >= 1, "Expected hit for don't");
      const matchedTexts = dontRes.hits[0].snippet.filter(([, m]) => m).map(([s]) => s.toLowerCase());
      assert.ok(matchedTexts.some((s) => s.includes("don't")), `Expected don't highlight, got ${JSON.stringify(matchedTexts)}`);
      assert.ok(!matchedTexts.includes('t'), `Contraction must not highlight standalone 't', got ${JSON.stringify(matchedTexts)}`);

      // Hyphenated word "well-known" matches as a compound phrase, and partial "well-kno" matches as a prefix
      const hyphRes = await (await authFetch(`${base}/api/search?q=${encodeURIComponent('well-known')}`)).json();
      assert.ok(hyphRes.total >= 1, 'Expected hit for well-known');
      assert.ok(
        hyphRes.hits[0].snippet.some(([s, m]) => m && s.toLowerCase().includes('well-known')),
        'Expected well-known highlighted as one match'
      );
      const hyphPartRes = await (await authFetch(`${base}/api/search?q=${encodeURIComponent('well-kno')}`)).json();
      assert.ok(hyphPartRes.total >= 1, 'Expected hit for partial hyphenated well-kno');
      assert.ok(
        hyphPartRes.hits[0].snippet.some(([s, m]) => m && s.toLowerCase().includes('well-known')),
        'Expected well-known highlighted for partial query well-kno'
      );

      // Japanese unspaced book hits alongside exact memory hits, sentence-start CJK prefix,
      // find-within-a-book for Japanese, and NFD-decomposed Russian and Latin text
      const tmpI18n = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-search-i18n-'));
      try {
        await ensureArchiveLayout(tmpI18n);
        const writeI18nBook = async (id, title, short, author, chId, chTitle, blocks) => {
          const dir = path.join(tmpI18n, 'books', id);
          await atomicWriteJson(path.join(dir, 'meta.json'), { id, title, short, author, year: 2020 });
          await atomicWriteJson(path.join(dir, 'text', '001.json'), {
            id: chId,
            n: 1,
            title: chTitle,
            blocks: blocks.map((text, bi) => ({ id: `${chId}:${bi + 1}`, n: bi + 1, text })),
            footnotes: [],
          });
        };

        await writeI18nBook('w-jp1', 'Tokyo Notes', 'Tokyo', 'Author One', 't-jp1-1', 'Opening', [
          '東京は大きいです。私は図書館で本を読みます。',
        ]);
        await writeI18nBook('w-jp2', 'City Index', 'City', 'Author Two', 't-jp2-1', 'Places', [
          '場所、図書館、東京。',
        ]);
        // Long chapter (> 1,500 chars before the Japanese passage) to verify library search past the 520-char excerpt
        await writeI18nBook('w-jp3', 'Long English Preface', 'Long Preface', 'Author Four', 't-jp3-1', 'Deep Chapter', [
          'Opening English remarks repeated to push the Japanese sentence well past the five-hundred-twenty character excerpt limit. '.repeat(14),
          '遠い旅の途中で私は図書館を見つけました。',
        ]);
        await createMemoryEntry(tmpI18n, { date: '2026-12-23', title: '図書館', body: '図書館' });
        await writeI18nBook('w-nfd', 'Decomposed Script', 'NFD', 'Author Three', 't-nfd-1', 'NFD', [
          'Мой край родной, ёлка и йод. Ο λόγος και ἀλήθεια. がっこうの本。'.normalize('NFD'),
          'We met at the café and ordered a crème brûlée.'.normalize('NFD'),
          "We read the morning papers before we're ready to sail.",
        ]);
        await writeI18nBook('w-read', 'Read Only', 'Read Only', 'Author Five', 't-read-1', 'Morning', [
          'We read the morning papers at anchor.',
        ]);

        // Pre-populate an older schema_version=4 index (as built by master before NFC normalization)
        // to verify opening an existing library automatically rebuilds and finds NFD Russian, Greek, and kana.
        await fs.mkdir(path.join(tmpI18n, '.alexandria'), { recursive: true });
        const oldDb = new DatabaseSync(path.join(tmpI18n, '.alexandria', 'index.db'));
        oldDb.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT); INSERT INTO meta VALUES ('schema_version', '4');");
        oldDb.close();

        // Exact memory hit must not hide unspaced Japanese book hits, including deep inside long chapters
        const libAll = await searchArchive(tmpI18n, { q: '図書館' });
        assert.ok(libAll.counts.memory >= 1, `Expected memory hit for 図書館, got ${JSON.stringify(libAll.counts)}`);
        assert.equal(libAll.counts.passage, 3, `Expected 3 book passage hits for 図書館 (including deep chapter), got ${JSON.stringify(libAll.counts)}`);

        const libPassages = await searchArchive(tmpI18n, { q: '図書館', kind: 'passage' });
        assert.equal(libPassages.total, 3, `Expected 3 passage hits for 図書館, got ${libPassages.total}`);
        assert.ok(libPassages.hits.some((h) => h.workId === 'w-jp1'), 'Expected unspaced book hit w-jp1 for 図書館');
        const deepHit = libPassages.hits.find((h) => h.workId === 'w-jp3');
        assert.ok(deepHit, 'Expected unspaced Japanese hit past 520 chars in w-jp3');
        assert.equal(deepHit.block, 't-jp3-1:2', `Expected deep block t-jp3-1:2, got ${deepHit.block}`);
        assert.ok(deepHit.snippet.some(([s, m]) => m && s === '図書館'), 'Expected 図書館 highlighted in deep chapter');

        // Find-within-a-book (order=reading) for unspaced Japanese
        const libRead = await searchArchive(tmpI18n, { q: '図書館', workId: 'w-jp1', order: 'reading' });
        assert.equal(libRead.total, 1, `Expected 1 reading-order hit for 図書館 in w-jp1, got ${libRead.total}`);
        assert.ok(libRead.hits[0].snippet.some(([s, m]) => m && s === '図書館'), 'Expected 図書館 highlighted in reading order');

        // Sentence-start CJK prefix + punctuation-delimited CJK both match
        const tokyo = await searchArchive(tmpI18n, { q: '東京' });
        assert.equal(tokyo.total, 2, `Expected 2 hits for 東京, got ${tokyo.total}`);

        // NFD-decomposed Russian (край, йод), Greek (λόγος), kana (がっこう), and Latin (crème on block 2)
        for (const nfdWord of ['край', 'йод', 'λόγος', 'がっこう']) {
          const r = await searchArchive(tmpI18n, { q: nfdWord });
          assert.equal(r.total, 1, `Expected 1 hit for NFD ${nfdWord} after v4->v5 upgrade, got ${r.total}`);
          assert.ok(r.hits[0].snippet.some(([, m]) => m), `Expected highlight for NFD ${nfdWord}`);
        }
        const creme = await searchArchive(tmpI18n, { q: 'crème' });
        assert.equal(creme.total, 1, `Expected 1 hit for NFD crème, got ${creme.total}`);
        assert.equal(creme.hits[0].block, 't-nfd-1:2', `Expected block t-nfd-1:2 for crème, got ${creme.hits[0].block}`);
        assert.ok(
          creme.hits[0].snippet.some(([s, m]) => m && s.normalize('NFC').toLowerCase() === 'crème'),
          `Expected crème highlighted on NFD text, got ${JSON.stringify(creme.hits[0].snippet)}`
        );

        // Contraction `we're` must match only `we're` and never match or highlight "We read"
        const wereRes = await searchArchive(tmpI18n, { q: "we're" });
        assert.equal(wereRes.total, 1, `Expected 1 hit for we're (not "We read"), got ${wereRes.total}`);
        assert.equal(wereRes.hits[0].workId, 'w-nfd');
        const wereMarks = wereRes.hits[0].snippet.filter(([, m]) => m).map(([s]) => s.toLowerCase());
        assert.deepEqual(wereMarks, ["we're"], `Expected only we're highlighted, got ${JSON.stringify(wereMarks)}`);
      } finally {
        await fs.rm(tmpI18n, { recursive: true, force: true }).catch(() => {});
      }

      // Pagination across and past DIVERSITY_WINDOW (1,200) must not repeat or skip any hit
      const tmpPag = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-search-pag-'));
      try {
        await fs.mkdir(path.join(tmpPag, 'notes'), { recursive: true });
        const lines = [];
        for (let i = 1; i <= 1250; i++) {
          lines.push(JSON.stringify({
            id: `a-pag-${String(i).padStart(4, '0')}`,
            workId: `w-p${(i % 5) + 1}`,
            target: `t-p${(i % 5) + 1}-1:1`,
            date: '2026-01-01',
            kind: 'note',
            quote: `pagtoken item ${i}`,
            note: `pagtoken unique note ${i}`,
          }));
        }
        await fs.writeFile(path.join(tmpPag, 'notes', 'w-pag.jsonl'), lines.join('\n') + '\n', 'utf8');

        const seen = new Set();
        for (let off = 1160; off < 1250; off += 30) {
          const page = await searchArchive(tmpPag, { q: 'pagtoken', offset: off, limit: 30 });
          assert.equal(page.total, 1250, `Expected total=1250 at offset ${off}, got ${page.total}`);
          for (const h of page.hits) {
            assert.ok(!seen.has(h.id), `Duplicate hit ${h.id} across 1,200-hit boundary (offset ${off})`);
            seen.add(h.id);
          }
        }
        assert.equal(seen.size, 90, `Expected 90 unique hits across offsets 1160..1249, got ${seen.size}`);
      } finally {
        await fs.rm(tmpPag, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('a book found by what it is about, by a note of yours about it, or by who wrote it says those words', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-search-about-'));
      try {
        await ensureArchiveLayout(dir);
        const book = (id, more) => atomicWriteJson(path.join(dir, 'books', id, 'meta.json'), { id, title: 'Long Quay', short: 'Quay', author: 'Ada Wick', year: 1901, ...more });
        await book('w-quay', { subjects: ['Sea stories', 'Keeper, Lighthouse (Fictitious character) -- Fiction', 'Harbours in art'], note: 'My aunt gave me this one.\n\nThe binding -- an old one -- is loose.', passages: [{ id: 'p-1', text: 'Every bell has two voices.' }] });
        await book('w-bare', { title: 'Nothing Said', author: 'Bo Marsh' });
        const said = async (q) => (await searchArchive(dir, { q })).hits.map((h) => [h.id, h.snippetHtml, h.snippet.filter(([, is]) => is).map(([s]) => s).join('|')]);
        assert.deepEqual(await said('fictitious'), [['w-quay', 'Keeper, Lighthouse (<mark>Fictitious</mark> character), Fiction', 'Fictitious']]);
        assert.deepEqual(await said('harbours'), [['w-quay', '<mark>Harbours</mark> in art', 'Harbours']], 'the one that has the word, not the first');
        assert.deepEqual(await said('sea lighthouse'), [['w-quay', '<mark>Sea</mark> stories', 'Sea']], 'words from two of them');
        assert.match((await said('aunt'))[0][1], /My <mark>aunt<\/mark> gave me this one/);
        assert.match((await said('loose'))[0][1], /-- an old one -- is <mark>loose/, 'your words as you wrote them');
        assert.match((await said('voices'))[0][1], /two <mark>voices<\/mark>/);
        assert.deepEqual(await said('wick'), [['w-quay', 'Ada <mark>Wick</mark>', 'Wick']]);
        assert.deepEqual(await said('marsh'), [['w-bare', 'Bo <mark>Marsh</mark>', 'Marsh']]);
        assert.deepEqual(await said('nothing'), [['w-bare', '<mark>Nothing</mark> Said', 'Nothing']]);
      } finally {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    });
    await check('Search goes on when a settings file is damaged while agent access stays closed', async () => {
      const privDir = path.join(tmpArchive, 'privacy');
      const privFile = path.join(privDir, 'exclusions.json');
      const prev = await fs.readFile(privFile, 'utf8').catch(() => null);
      try {
        await fs.mkdir(privDir, { recursive: true });
        await fs.writeFile(privFile, '{damaged settings', 'utf8');
        const bookRes = await authFetch(`${base}/api/search?kind=passage&q=${encodeURIComponent('"white whale"')}`);
        assert.equal(bookRes.status, 200, `Expected book search 200, got ${bookRes.status}`);
        const bookData = await bookRes.json();
        assert.ok(bookData.hits.length >= 1, 'Expected book passage hits while settings file is damaged');

        const notesRes = await authFetch(`${base}/api/notes/list?q=whale&finder=notes`);
        assert.equal(notesRes.status, 200, `Expected notes search 200, got ${notesRes.status}`);
        const notesData = await notesRes.json();
        assert.ok(Array.isArray(notesData.notes) && notesData.notes.length >= 1, 'Expected notes search matches while settings file is damaged');
        assert.ok(notesData.notes.every((n) => n.allowAgents === false), `Expected every note to stay closed while settings file is damaged, got ${JSON.stringify(notesData.notes.map((n) => [n.path, n.allowAgents]))}`);

        const allNotesRes = await authFetch(`${base}/api/notes/list?recursive=1`);
        assert.equal(allNotesRes.status, 200, `Expected recursive notes list 200, got ${allNotesRes.status}`);
        const allNotesData = await allNotesRes.json();
        assert.ok(Array.isArray(allNotesData.notes) && allNotesData.notes.length >= 1, 'Expected recursive notes list');
        assert.ok(allNotesData.notes.every((n) => n.allowAgents === false), 'Every note in recursive list must report allowAgents=false while settings file is damaged');

        const { exclusionsForAgents, getExclusions } = await import('../server/memory/privacy.mjs');
        await assert.rejects(() => getExclusions(tmpArchive), 'Reading damaged settings directly must still fail');
        let agentRules = null;
        let agentRejected = false;
        try { agentRules = await exclusionsForAgents(tmpArchive); } catch { agentRejected = true; }
        assert.ok(
          agentRejected || (agentRules?.items?.some((x) => x.ref === 'all:archive') && (agentRules?.allow?.length || 0) === 0),
          `Agent access must stay closed when settings file is damaged, got ${JSON.stringify(agentRules)}`
        );
      } finally {
        if (prev === null) await fs.rm(privFile, { force: true }).catch(() => {});
        else await fs.writeFile(privFile, prev, 'utf8');
      }
    });
  } finally {
    if (srv) await srv.close().catch(() => {});
    await fs.rm(tmpArchive, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
