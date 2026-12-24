#!/usr/bin/env node
// Regression checks for citation source resolution, deleted style fallback, and passage section labels (#32).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { buildBook } from '../server/export/pdf.mjs';
import { exportManuscriptMarkdown, formatPassageCitation } from '../server/export/markdown.mjs';
import { getCachedFallbackSourcesMap, loadScholarSourcesMap } from '../server/export/scholar-citations.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const xmlToText = (xml) => String(xml || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-export-cites-'));
const archiveDir = path.join(root, 'archive');
let server = null;

try {
  await ensureArchiveLayout(archiveDir);

  // 1. Shelf book only (no scholar/sources record)
  await atomicWriteJson(safeResolve(archiveDir, 'books', 'w-shelf-sea', 'meta.json'), {
    id: 'w-shelf-sea',
    title: 'The Salt Ledger',
    author: 'Clara Fenwick',
    year: 1892,
    publisher: 'Harbour Press',
  });

  // 2. Scholar source with lowercase key (cited with mismatched case [@Plato, 275a])
  await atomicWriteJson(safeResolve(archiveDir, 'scholar', 'sources', 'plato.json'), {
    id: 'plato',
    'citation-key': 'plato',
    type: 'book',
    title: 'Phaedrus',
    author: [{ family: 'Plato' }],
    issued: { 'date-parts': [[1995]] },
  });

  // 3. List-wrapped legacy sources/*.json ({"items": [...]})
  await atomicWriteJson(safeResolve(archiveDir, 'sources', 'bundle.json'), {
    items: [
      {
        id: 'browne-urn',
        type: 'book',
        title: 'Hydriotaphia',
        author: [{ family: 'Browne', given: 'Thomas' }],
        issued: { 'date-parts': [[1658]] },
      },
    ],
  });

  // 4. Single-object legacy sources/*.json (must resolve in both exports AND POST /api/manuscripts/:id/citations)
  await atomicWriteJson(safeResolve(archiveDir, 'sources', 'legacy-solo.json'), {
    id: 'legacy-solo',
    type: 'book',
    title: 'Notes on Bridges',
    author: [{ family: 'Vance', given: 'Arthur' }],
    issued: { 'date-parts': [[1924]] },
  });

  const { manuscript: ms } = await createManuscript(archiveDir, { title: 'Citation Gaps', kind: 'essay' });
  await saveManuscriptChapter(archiveDir, ms.id, 1, {
    title: 'Sources',
    text: [
      'A shelf book [@shelf-sea, 12] and a mismatched case [@Plato, 275a].',
      '',
      'A legacy list item [@browne-urn, 4], a single legacy file [@legacy-solo, 9], and a real missing key [@nobody-here].',
    ].join('\n'),
  });

  server = await startServer({ archiveDir, port: 0 });
  const baseUrl = `http://${server.host}:${server.port}`;
  const headers = { 'X-Alexandria-Token': server.token, 'Content-Type': 'application/json' };

  await check('Exports resolve shelf books, mismatched-case keys, and list-wrapped legacy sources, and warn on unresolved keys', async () => {
    const docx = await exportManuscriptDocx(archiveDir, ms.id, { preset: 'essay', citationStyle: 'chicago-note-bibliography' });
    const docxZip = new AdmZip(docx.buffer);
    const docText = xmlToText(docxZip.getEntry('word/document.xml').getData().toString('utf8'));
    const fnText = xmlToText(docxZip.getEntry('word/footnotes.xml').getData().toString('utf8'));
    assert.ok(fnText.includes('The Salt Ledger'), `Shelf book citation missing in footnotes: ${fnText}`);
    assert.ok(fnText.includes('Phaedrus'), `Mismatched-case citation missing in footnotes: ${fnText}`);
    assert.ok(fnText.includes('Hydriotaphia'), `List-wrapped legacy source missing in footnotes: ${fnText}`);
    assert.ok(fnText.includes('Notes on Bridges'), `Single legacy source missing in footnotes: ${fnText}`);
    assert.ok(docText.includes('[@nobody-here]'), 'Truly missing citation stays literal');
    assert.ok(
      docx.warnings.some((w) => w.includes('@nobody-here')),
      `Expected warning for unresolved citation key, got ${JSON.stringify(docx.warnings)}`
    );

    const epub = await exportManuscriptEpub(archiveDir, ms.id, { citationStyle: 'mla' });
    const epubZip = new AdmZip(epub.buffer);
    const ch1 = xmlToText(epubZip.getEntry('OEBPS/ch001.xhtml').getData().toString('utf8'));
    assert.ok(ch1.includes('(Fenwick 12)'), `EPUB shelf book MLA missing: ${ch1}`);
    assert.ok(ch1.includes('(Plato 275a)'), `EPUB case-insensitive MLA missing: ${ch1}`);
    assert.ok(ch1.includes('(Browne 4)'), `EPUB legacy items[] MLA missing: ${ch1}`);
    assert.ok(epub.warnings.some((w) => w.includes('@nobody-here')), `EPUB missing unresolved warning: ${JSON.stringify(epub.warnings)}`);

    const md = await exportManuscriptMarkdown(archiveDir, ms.id, { layout: 'single', citationStyle: 'apa' });
    assert.ok(md.content.includes('The Salt Ledger'), 'Markdown bibliography includes shelf book');
    assert.ok(md.content.includes('Hydriotaphia'), 'Markdown bibliography includes legacy items[] source');
    assert.ok(md.warnings.some((w) => w.includes('@nobody-here')), `Markdown missing unresolved warning: ${JSON.stringify(md.warnings)}`);
  });

  await check('POST /api/manuscripts/:id/citations resolves legacy sources/, shelf books, and mismatched-case keys', async () => {
    const res = await fetch(`${baseUrl}/api/manuscripts/${ms.id}/citations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ style: 'chicago-note-bibliography' }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    const workIds = data.works.map((w) => w.id);
    assert.ok(workIds.includes('legacy-solo'), `Expected legacy-solo in Studio works: ${JSON.stringify(workIds)}`);
    assert.ok(workIds.includes('browne-urn'), `Expected browne-urn in Studio works: ${JSON.stringify(workIds)}`);
    assert.ok(workIds.includes('plato'), `Expected plato (from @Plato) in Studio works: ${JSON.stringify(workIds)}`);
    assert.ok(workIds.includes('w-shelf-sea'), `Expected shelf book in Studio works: ${JSON.stringify(workIds)}`);
    assert.deepEqual(data.missing, ['nobody-here']);
  });

  await check('Deleted custom .csl style in manuscript.json falls back to Chicago with a warning across all export formats', async () => {
    const { manuscript: deletedStyleMs } = await createManuscript(archiveDir, { title: 'Plain Draft', kind: 'essay' });
    await saveManuscriptChapter(archiveDir, deletedStyleMs.id, 1, {
      title: 'Opening',
      text: 'A chapter with no citations at all.',
    });
    const metaPath = safeResolve(archiveDir, 'manuscripts', deletedStyleMs.id, 'manuscript.json');
    const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
    meta.style = 'deleted-house-style';
    await atomicWriteJson(metaPath, meta);

    const docx = await exportManuscriptDocx(archiveDir, deletedStyleMs.id, { preset: 'essay' });
    assert.ok(docx.buffer.length > 0);
    assert.ok(docx.warnings.some((w) => w.includes('deleted-house-style')), `DOCX expected fallback warning: ${JSON.stringify(docx.warnings)}`);

    const epub = await exportManuscriptEpub(archiveDir, deletedStyleMs.id, {});
    assert.ok(epub.warnings.some((w) => w.includes('deleted-house-style')), `EPUB expected fallback warning: ${JSON.stringify(epub.warnings)}`);

    const pdfBook = await buildBook(archiveDir, deletedStyleMs.id, { includeHalfTitle: false });
    assert.ok(pdfBook.warnings.some((w) => w.includes('deleted-house-style')), `PDF expected fallback warning: ${JSON.stringify(pdfBook.warnings)}`);

    const md = await exportManuscriptMarkdown(archiveDir, deletedStyleMs.id, { layout: 'single' });
    assert.ok(md.warnings.some((w) => w.includes('deleted-house-style')), `Markdown expected fallback warning: ${JSON.stringify(md.warnings)}`);

    // HTTP export route also succeeds (200) instead of 404 and carries the warning header
    const httpRes = await fetch(`${baseUrl}/api/export/manuscript/${deletedStyleMs.id}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ format: 'docx', preset: 'essay' }),
    });
    assert.equal(httpRes.status, 200);
    const hdr = httpRes.headers.get('x-export-warnings') || '';
    assert.ok(hdr.includes('deleted-house-style'), `Expected X-Export-Warnings header, got: ${hdr}`);
  });

  await check('Copy cited keeps non-chapter labels alongside titles and never prints a repeated label twice', async () => {
    // Non-chapter label ("Canto 3") + separate title ("The Gate of Hell")
    const canto = await formatPassageCitation(archiveDir, {
      quote: 'Abandon every hope.',
      author: 'Dante Alighieri',
      title: 'Inferno',
      chapterLabel: 'Canto 3',
      chapter: 'The Gate of Hell',
      locator: '\u00B61',
      style: 'chicago',
    });
    assert.ok(canto.citation.includes('Canto 3'), `Non-chapter label dropped: ${canto.citation}`);
    assert.ok(canto.citation.includes('The Gate of Hell'), `Section title dropped: ${canto.citation}`);
    assert.ok(canto.citeTag.includes('Canto 3') && canto.citeTag.includes('The Gate of Hell'), `citeTag: ${canto.citeTag}`);

    // Repeated non-chapter label in title ("Canto 3" + "Canto 3: The Gate of Hell")
    const repeatedCanto = await formatPassageCitation(archiveDir, {
      quote: 'Abandon every hope.',
      author: 'Dante Alighieri',
      title: 'Inferno',
      chapterLabel: 'Canto 3',
      chapter: 'Canto 3: The Gate of Hell',
      locator: '\u00B61',
      style: 'chicago',
    });
    assert.equal((repeatedCanto.citation.match(/Canto 3/g) || []).length, 1, `Label repeated in citation: ${repeatedCanto.citation}`);
    assert.ok(repeatedCanto.citation.includes('The Gate of Hell'), `Title lost after deduplication: ${repeatedCanto.citation}`);
    assert.equal((repeatedCanto.citeTag.match(/Canto 3/g) || []).length, 1, `Label repeated in citeTag: ${repeatedCanto.citeTag}`);

    // Repeated chapter label in title ("Chapter 3" + "Chapter 3: The Loomings")
    const repeatedChapter = await formatPassageCitation(archiveDir, {
      quote: 'Call me Ishmael.',
      author: 'Herman Melville',
      title: 'Moby-Dick',
      chapterLabel: 'Chapter 3',
      chapter: 'Chapter 3: The Loomings',
      locator: '\u00B62',
      style: 'chicago',
    });
    assert.ok(!repeatedChapter.citation.includes('Chapter 3'), `Repeated "Chapter 3" leaked into title: ${repeatedChapter.citation}`);
    assert.ok(repeatedChapter.citation.includes('The Loomings'), `Title lost: ${repeatedChapter.citation}`);
    assert.equal((repeatedChapter.citeTag.match(/Chapter 3/g) || []).length, 1, `Repeated in citeTag: ${repeatedChapter.citeTag}`);

    // Plain style also deduplicates repeated label
    const plainRepeated = await formatPassageCitation(archiveDir, {
      quote: 'Call me Ishmael.',
      author: 'Herman Melville',
      title: 'Moby-Dick',
      chapterLabel: 'Canto 3',
      chapter: 'Canto 3 — The Gate of Hell',
      locator: '\u00B62',
      style: 'plain',
    });
    assert.equal((plainRepeated.citation.match(/Canto 3/g) || []).length, 1, `Repeated in plain citation: ${plainRepeated.citation}`);
    assert.ok(plainRepeated.citation.includes('The Gate of Hell'), `Title lost in plain citation: ${plainRepeated.citation}`);

    // A name that only begins with its label's word is not cut in two.
    for (const style of ['chicago', 'plain']) {
      const preface = await formatPassageCitation(archiveDir, {
        quote: 'Call me Ishmael.', author: 'Herman Melville', title: 'Moby-Dick',
        chapterLabel: 'Preface', chapter: 'Preface to the Second Edition', style,
      });
      assert.ok(preface.citation.includes('Preface to the Second Edition'), `${style}: ${preface.citation}`);
      assert.equal((preface.citation.match(/Preface/g) || []).length, 1, `${style}: ${preface.citation}`);
    }
  });

  await check('Copy cited prints a date the book gives in words, as it gives it', async () => {
    for (const yearLabel of ['c. 380 BC', 'c. 1854', '1850s']) {
      for (const style of ['chicago-note-bibliography', 'apa']) {
        const cited = await formatPassageCitation(archiveDir, { quote: 'Midway.', author: 'Plato', title: 'Phaedrus', yearLabel, style });
        assert.ok(cited.citation.includes(yearLabel), `${style}: ${cited.citation}`);
      }
    }
    // A year is kept beside such a date for sorting, as a starter book and Details keep it: the words still print.
    for (const [year, yearLabel] of [[-370, 'c. 370 BC'], [1854, 'c. 1854'], [1850, '1850s']]) {
      const cited = await formatPassageCitation(archiveDir, { quote: 'Midway.', author: 'Plato', title: 'Phaedrus', year, yearLabel, style: 'chicago-note-bibliography' });
      assert.ok(cited.citation.includes(yearLabel), cited.citation);
    }
    // A shelf book that an essay cites by its id says it too.
    const dir = path.join(archiveDir, 'books', 'w-undated');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ id: 'w-undated', title: 'Old Tales', author: 'Clara Fenwick', year: 1854, yearLabel: 'c. 1854' }));
    const { manuscript: m } = await createManuscript(archiveDir, { title: 'Undated', kind: 'essay' });
    await saveManuscriptChapter(archiveDir, m.id, 1, { title: 'One', text: 'As told [@w-undated].' });
    const out = await exportManuscriptMarkdown(archiveDir, m.id, { citationStyle: 'chicago-note-bibliography' });
    const printed = out.buffer.toString('utf8');
    assert.ok(printed.includes('c. 1854'), printed);
  });

  await check('Alias never overwrites a real id and a scholar record beats a shelf book differing only in case', async () => {
    // Source read later whose citation-key matches an earlier source's real id
    await atomicWriteJson(safeResolve(archiveDir, 'scholar', 'sources', 'alpha.json'), {
      id: 'alpha',
      type: 'book',
      title: 'Real Alpha Book',
      author: [{ family: 'Alden', given: 'Clara' }],
      issued: { 'date-parts': [[1901]] },
    });
    await atomicWriteJson(safeResolve(archiveDir, 'scholar', 'sources', 'zeta.json'), {
      id: 'zeta',
      'citation-key': 'alpha',
      type: 'book',
      title: 'Alias Intruder Book',
      author: [{ family: 'Zeno', given: 'Mark' }],
      issued: { 'date-parts': [[1999]] },
    });

    // Alias read earlier whose citation-key matches a later source's real id
    await atomicWriteJson(safeResolve(archiveDir, 'scholar', 'sources', '00-alias.json'), {
      id: '00-alias',
      'citation-key': 'beta',
      type: 'book',
      title: 'Earlier Alias Book',
      author: [{ family: 'Bram', given: 'Eli' }],
      issued: { 'date-parts': [[1950]] },
    });
    await atomicWriteJson(safeResolve(archiveDir, 'scholar', 'sources', 'beta.json'), {
      id: 'beta',
      type: 'book',
      title: 'Real Beta Book',
      author: [{ family: 'Bates', given: 'Nora' }],
      issued: { 'date-parts': [[1960]] },
    });

    // Shelf book whose id differs from a scholar record only in case
    await atomicWriteJson(safeResolve(archiveDir, 'books', 'CaseBook', 'meta.json'), {
      id: 'CaseBook',
      title: 'Shelf Case Book',
      author: 'Shelf Author',
      year: 1850,
    });
    await atomicWriteJson(safeResolve(archiveDir, 'scholar', 'sources', 'casebook.json'), {
      id: 'casebook',
      type: 'book',
      title: 'Scholar Case Book',
      author: [{ family: 'Scholar', given: 'Ada' }],
      issued: { 'date-parts': [[2020]] },
    });

    const { manuscript: precMs } = await createManuscript(archiveDir, { title: 'Precedence', kind: 'essay' });
    await saveManuscriptChapter(archiveDir, precMs.id, 1, {
      title: 'Check',
      text: 'Cite [@alpha, 1], [@beta, 2], and [@CaseBook, 3].',
    });

    const md = await exportManuscriptMarkdown(archiveDir, precMs.id, { layout: 'single', citationStyle: 'chicago-note-bibliography' });
    assert.ok(md.content.includes('Real Alpha Book'), `Export failed to cite Real Alpha Book: ${md.content}`);
    assert.ok(!md.content.includes('Alias Intruder Book'), `Export let alias overwrite real id alpha: ${md.content}`);
    assert.ok(md.content.includes('Real Beta Book'), `Export failed to cite Real Beta Book: ${md.content}`);
    assert.ok(!md.content.includes('Earlier Alias Book'), `Export let earlier alias beat real id beta: ${md.content}`);
    assert.ok(md.content.includes('Scholar Case Book'), `Export let shelf book beat scholar record differing only in case: ${md.content}`);
    assert.ok(!md.content.includes('Shelf Case Book'), `Shelf Case Book leaked over scholar record: ${md.content}`);

    const studioRes = await fetch(`${baseUrl}/api/manuscripts/${precMs.id}/citations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ style: 'chicago-note-bibliography' }),
    });
    assert.equal(studioRes.status, 200);
    const studioData = await studioRes.json();
    const texts = studioData.works.map((w) => w.text || '').join('\n');
    assert.ok(texts.includes('Real Alpha Book') && !texts.includes('Alias Intruder Book'), `Studio mismatch for alpha: ${texts}`);
    assert.ok(texts.includes('Real Beta Book') && !texts.includes('Earlier Alias Book'), `Studio mismatch for beta: ${texts}`);
    assert.ok(texts.includes('Scholar Case Book') && !texts.includes('Shelf Case Book'), `Studio mismatch for CaseBook: ${texts}`);

    // In-place meta.json edit on a small shelf is immediately reflected
    await atomicWriteJson(safeResolve(archiveDir, 'books', 'w-shelf-sea', 'meta.json'), {
      id: 'w-shelf-sea',
      title: 'The Salt Ledger Revised',
      author: 'Clara Fenwick',
      year: 1893,
      publisher: 'Harbour Press',
    });
    const updatedMap = await loadScholarSourcesMap(archiveDir);
    assert.equal(updatedMap.get('shelf-sea')?.title, 'The Salt Ledger Revised');
  });

  await check('Fallback shelf-book cache stays fast across 500 books and tracks additions and removals', async () => {
    const bigArchive = path.join(root, 'big-shelf-archive');
    await ensureArchiveLayout(bigArchive);
    const booksDir = safeResolve(bigArchive, 'books');
    await fs.mkdir(booksDir, { recursive: true });
    await Promise.all(
      Array.from({ length: 500 }, async (_, idx) => {
        const num = String(idx + 1).padStart(3, '0');
        const id = `w-shelf-${num}`;
        const dir = safeResolve(booksDir, id);
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(
          safeResolve(dir, 'meta.json'),
          JSON.stringify({ id, title: `Harbour Book ${num}`, author: `Author ${num}`, year: 1800 + (idx % 200) }),
          'utf8'
        );
      })
    );
    const { manuscript: bigMs } = await createManuscript(bigArchive, { title: 'Big Shelf', kind: 'essay' });
    await saveManuscriptChapter(bigArchive, bigMs.id, 1, {
      title: 'Notes',
      text: 'Citing [@shelf-001, 4] and [@shelf-500, 9].',
    });

    const bigServer = await startServer({ archiveDir: bigArchive, port: 0 });
    try {
      const bigUrl = `http://${bigServer.host}:${bigServer.port}`;
      const bigHeaders = { 'X-Alexandria-Token': bigServer.token, 'Content-Type': 'application/json' };

      // Warm call populates the fallback shelf-book cache
      const warm = await fetch(`${bigUrl}/api/manuscripts/${bigMs.id}/citations`, {
        method: 'POST',
        headers: bigHeaders,
        body: JSON.stringify({ style: 'chicago-note-bibliography' }),
      });
      assert.equal(warm.status, 200);
      const warmData = await warm.json();
      assert.equal(warmData.missing.length, 0);

      const snap1 = await getCachedFallbackSourcesMap(bigArchive);
      assert.equal(snap1.sourceMap.get('shelf-500')?.title, 'Harbour Book 500');

      // Repeated warm requests should hit the cache and stay well under cold full-shelf scan latency
      const t0 = performance.now();
      for (let i = 0; i < 8; i++) {
        const r = await fetch(`${bigUrl}/api/manuscripts/${bigMs.id}/citations`, {
          method: 'POST',
          headers: bigHeaders,
          body: JSON.stringify({ style: 'chicago-note-bibliography' }),
        });
        assert.equal(r.status, 200);
      }
      const perReqMs = (performance.now() - t0) / 8;
      assert.ok(perReqMs < 100, `Cached Studio citation request with 500 books too slow: ${perReqMs.toFixed(1)} ms`);

      const snap2 = await getCachedFallbackSourcesMap(bigArchive);
      assert.equal(snap2.version, snap1.version, 'Fallback cache version bumped without any filesystem change');

      // Adding book #501 invalidates via books/ directory stat and resolves immediately
      const dir501 = safeResolve(booksDir, 'w-shelf-501');
      await fs.mkdir(dir501, { recursive: true });
      await fs.writeFile(
        safeResolve(dir501, 'meta.json'),
        JSON.stringify({ id: 'w-shelf-501', title: 'Harbour Book 501', author: 'Author 501', year: 1995 }),
        'utf8'
      );
      const addedRes = await fetch(`${bigUrl}/api/manuscripts/${bigMs.id}/citations`, {
        method: 'POST',
        headers: bigHeaders,
        body: JSON.stringify({ style: 'chicago-note-bibliography', texts: { '01': 'New book [@shelf-501, 2].' } }),
      });
      assert.equal(addedRes.status, 200);
      const addedData = await addedRes.json();
      assert.ok(addedData.works.some((w) => String(w.text || '').includes('Harbour Book 501')), `Added shelf book 501 missing: ${JSON.stringify(addedData.works)}`);

      // Removing book #501 drops it cleanly on the next request
      await fs.rm(dir501, { recursive: true, force: true });
      const removedRes = await fetch(`${bigUrl}/api/manuscripts/${bigMs.id}/citations`, {
        method: 'POST',
        headers: bigHeaders,
        body: JSON.stringify({ style: 'chicago-note-bibliography', texts: { '01': 'Removed book [@shelf-501, 2].' } }),
      });
      assert.equal(removedRes.status, 200);
      const removedData = await removedRes.json();
      assert.deepEqual(removedData.missing, ['shelf-501']);

      // Editing a book via PATCH /api/works/:id on a >64-book shelf updates the VERY FIRST citation and export
      const patchRes = await fetch(`${bigUrl}/api/works/w-shelf-005`, {
        method: 'PATCH',
        headers: bigHeaders,
        body: JSON.stringify({ title: 'Harbour Book 005 Renamed' }),
      });
      assert.equal(patchRes.status, 200);
      const firstCiteAfterPatch = await fetch(`${bigUrl}/api/manuscripts/${bigMs.id}/citations`, {
        method: 'POST',
        headers: bigHeaders,
        body: JSON.stringify({ style: 'chicago-note-bibliography', texts: { '01': 'Updated [@shelf-005, 3].' } }),
      });
      assert.equal(firstCiteAfterPatch.status, 200);
      const patchedCiteData = await firstCiteAfterPatch.json();
      assert.ok(
        patchedCiteData.works.some((w) => String(w.text || '').includes('Harbour Book 005 Renamed')),
        `First Studio citation after PATCH was stale: ${JSON.stringify(patchedCiteData.works)}`
      );

      // Even an external in-place meta.json edit on a >64-book shelf is fresh on the VERY FIRST export
      await fs.writeFile(
        safeResolve(booksDir, 'w-shelf-006', 'meta.json'),
        JSON.stringify({ id: 'w-shelf-006', title: 'Harbour Book 006 Disk Edit', author: 'Author 006', year: 1806 }),
        'utf8'
      );
      await saveManuscriptChapter(bigArchive, bigMs.id, 1, {
        title: 'Notes',
        text: 'Exported [@shelf-005, 3] and [@shelf-006, 4].',
      });
      const bigMd = await exportManuscriptMarkdown(bigArchive, bigMs.id, { layout: 'single', citationStyle: 'chicago-note-bibliography' });
      assert.ok(bigMd.content.includes('Harbour Book 005 Renamed'), `Export missed PATCH title: ${bigMd.content}`);
      assert.ok(bigMd.content.includes('Harbour Book 006 Disk Edit'), `Export missed external meta.json edit: ${bigMd.content}`);

      // A book folder seen before its meta.json arrives is still picked up immediately once meta.json is written
      const lateDir = safeResolve(booksDir, 'w-late-book');
      await fs.mkdir(lateDir, { recursive: true });
      const beforeLate = await fetch(`${bigUrl}/api/manuscripts/${bigMs.id}/citations`, {
        method: 'POST',
        headers: bigHeaders,
        body: JSON.stringify({ style: 'chicago-note-bibliography', texts: { '01': 'Late [@late-book, 1].' } }),
      });
      assert.equal(beforeLate.status, 200);
      assert.deepEqual((await beforeLate.json()).missing, ['late-book']);

      await fs.writeFile(
        safeResolve(lateDir, 'meta.json'),
        JSON.stringify({ id: 'w-late-book', title: 'Late Arriving Ledger', author: 'Sync Author', year: 1920 }),
        'utf8'
      );
      const afterLate = await fetch(`${bigUrl}/api/manuscripts/${bigMs.id}/citations`, {
        method: 'POST',
        headers: bigHeaders,
        body: JSON.stringify({ style: 'chicago-note-bibliography', texts: { '01': 'Late [@late-book, 1].' } }),
      });
      assert.equal(afterLate.status, 200);
      const afterLateData = await afterLate.json();
      assert.equal(afterLateData.missing.length, 0, `Late meta.json stayed missing: ${JSON.stringify(afterLateData)}`);
      assert.ok(
        afterLateData.works.some((w) => String(w.text || '').includes('Late Arriving Ledger')),
        `Late meta.json missing from works: ${JSON.stringify(afterLateData.works)}`
      );
    } finally {
      await bigServer.close();
    }
  });
} finally {
  await server?.close?.();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
