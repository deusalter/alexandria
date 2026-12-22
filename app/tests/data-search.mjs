#!/usr/bin/env node
// Full-text search engine and GET /api/search test suite.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { parseSearchQuery, searchArchive } from '../server/search.mjs';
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
          'Another sighting of the white whale near the meridian.',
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
    await check('ten-book dev archive searches accurately and quickly', async () => {
      // Ensure dev-archive index exists before measuring search latency
      await searchArchive(DEV_ARCHIVE, { q: 'whale', limit: 5 });
      const searchLimit = process.env.CI ? 1500 : 800;
      let res = null;
      let bestMs = Infinity;
      for (let i = 0; i < 3 && bestMs >= searchLimit; i++) {
        res = await searchArchive(DEV_ARCHIVE, { q: '"white whale"', limit: 40 });
        bestMs = Math.min(bestMs, res.tookMs);
      }
      assert.ok(res.total >= 10, `Expected >= 10 matches for "white whale" in dev-archive, got ${res.total}`);
      assert.ok(res.hits.length > 0 && res.hits[0].block, 'Expected exact block id on dev-archive search hit');
      assert.ok(bestMs < searchLimit, `Search took ${bestMs} ms on 10 books (limit ${searchLimit} ms)`);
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
