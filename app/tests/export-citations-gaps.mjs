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
  });
} finally {
  await server?.close?.();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
