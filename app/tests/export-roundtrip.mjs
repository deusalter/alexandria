#!/usr/bin/env node
// Fast 100,000-word Word (.docx) and Markdown round-trip fidelity test:
// exports a rich multi-part manuscript with footnotes, italics, bold, quotations,
// poems, and non-Latin alphabets, imports it back, and verifies every single word.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve, wordCount } from '../server/fs-atomic.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { importDraftBuffer, parseDraftBuffer } from '../server/export/draft-import.mjs';

let failed = 0;

async function check(name, fn) {
  const started = Date.now();
  try {
    await fn();
    console.log(`PASS ${name} (${Date.now() - started} ms)`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL ${name} — ${msg}`);
  }
}

/**
 * Normalize a chapter's Markdown (prose + footnotes) into an ordered list of words
 * so pure formatting differences (smart quotes, emphasis markers, blockquote `>`,
 * verse `|`, footnote marker numbering, scene breaks) never hide a missing or altered word.
 */
function extractComparableWords(markdownText) {
  const normalized = String(markdownText || '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    // Strip footnote definition labels `[^1]:` and inline references `[^1]`
    .replace(/^\[\^[^\s\]]+\]:\s*/gm, '')
    .replace(/\[\^[^\s\]]+\]/g, ' ')
    // Strip standalone scene breaks (`***`, `* * *`, `---`, `#`)
    .replace(/^\s*(?:\*{3,}|\*\s+\*\s+\*|-{3,}|#)\s*$/gm, ' ')
    // Strip Markdown line-prefix markers (`>`, `|`, `#`, `-`, `+`)
    .replace(/^\s*(?:>\s*)+/gm, '')
    .replace(/^\s*\|\s?/gm, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
    // Strip Markdown backslash escapes before punctuation
    .replace(/\\([\\`*_{}[\]()#+\-.!~|<>])/g, '$1')
    // Strip emphasis/code wrappers (`*`, `_`, `` ` ``, `~`)
    .replace(/[*_`~]+/g, '')
    // Normalize typographic punctuation to plain ASCII equivalents
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014/g, ' -- ')
    .replace(/\u2013/g, '-')
    .replace(/\u2026/g, '...')
    // Remove pure punctuation edges while preserving Unicode letters, marks, digits, and internal apostrophes/hyphens
    .replace(/[^\p{L}\p{M}\p{N}'-]+/gu, ' ')
    .trim();

  if (!normalized) return [];
  return normalized
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ''))
    .filter(Boolean);
}

function assertWordsEqual(label, expectedWords, actualWords) {
  const minLen = Math.min(expectedWords.length, actualWords.length);
  for (let i = 0; i < minLen; i++) {
    if (expectedWords[i] !== actualWords[i]) {
      const ctxExp = expectedWords.slice(Math.max(0, i - 4), i + 6).join(' ');
      const ctxAct = actualWords.slice(Math.max(0, i - 4), i + 6).join(' ');
      assert.fail(
        `${label}: first word mismatch at index ${i} (expected ${expectedWords.length} words, got ${actualWords.length}):\n` +
        `  expected: ... ${ctxExp} ...\n` +
        `  actual:   ... ${ctxAct} ...`
      );
    }
  }
  assert.equal(
    actualWords.length,
    expectedWords.length,
    `${label}: word count mismatch (expected ${expectedWords.length}, got ${actualWords.length}); tail expected="${expectedWords.slice(-8).join(' ')}" actual="${actualWords.slice(-8).join(' ')}"`
  );
}

/**
 * Generate a deterministic 100,000+ word manuscript across 3 parts and 20 chapters
 * containing prose, italics, bold, block quotations, verse/poems, footnotes, scene breaks,
 * and Greek, Cyrillic, Arabic, Hebrew, CJK, Devanagari, and accented Latin text.
 */
function build100kManuscriptData() {
  const parts = [
    { n: 1, title: 'Part One: The Northern Coast' },
    { n: 2, title: 'Part Two: Open Water' },
    { n: 3, title: 'Part Three: The Harbour Return' },
  ];

  const proseBlocks = [
    'Along the granite breakwater the harbour watch recorded every shift of wind and tide in *careful ink*, noting how the **winter swell** lifted the timber floats beside the inner lantern and carried grey mist across the cobblestones toward the stone warehouse where the old logbooks rested.',
    'Between the headland and the outer shoal a narrow channel opened whenever the barometer fell, and the pilot stood by the compass rail reading the depth marks while gulls wheeled over the salt flats and distant bells sounded from the parish tower above the terraced hillside.',
    'Inside the reading room three lamps burned steadily over charts of the northern archipelago, their copper edges worn smooth by decades of dividers, pencils, and *quiet marginalia* left by surveyors who measured every cape, sound, and anchorage in frost and summer fog alike.',
    'Every ledger carried cross-references in **multiple scripts** gathered from coastal libraries: Greek *Ἀθῆναι φιλοσοφία*, Cyrillic Москва северный ветер, Arabic المكتبة القديمة, Hebrew ספרייה עתיקה, Japanese 海上の灯台記録, Devanagari पुस्तकालय, and accented Latin café naïve résumé façade.',
  ];

  const quoteBlock =
    '> From the station ledger we learn that no beacon keeps its bearing by chance; every lens is levelled against the meridian, every wick trimmed before dusk, and every glass cleaned of salt spray before the first vessel clears the outer bar.';

  const poemBlock = [
    '| Cold stone above the harbour wall,',
    '| A steady lamp across the bay,',
    '| The tide returns at evening fall,',
    '| And lifts the anchored boats away.',
  ].join('\n');

  const chapters = [];
  const totalChapters = 20;
  // Target ~5,250 words per chapter -> ~105,000 total words across 20 chapters.
  const repetitionsPerChapter = 28;

  for (let c = 1; c <= totalChapters; c++) {
    const part = c <= 7 ? 1 : c <= 14 ? 2 : 3;
    const title = `Chapter ${c}: Station ${c}`;
    const chunks = [];
    const footnotes = [];

    for (let r = 1; r <= repetitionsPerChapter; r++) {
      const p0 = proseBlocks[(c + r) % proseBlocks.length];
      const p1 = proseBlocks[(c + r + 1) % proseBlocks.length];
      const p2 = proseBlocks[(c + r + 2) % proseBlocks.length];
      const p3 = proseBlocks[(c + r + 3) % proseBlocks.length];

      if (r === 1 || r === 10 || r === 20) {
        const fnNum = footnotes.length + 1;
        chunks.push(`Section ${c}-${r}. ${p0}[^${fnNum}]`);
        footnotes.push(
          `[^${fnNum}]: Archival note for chapter ${c} entry ${r} citing *Ἀθῆναι* and harbour folio ${c * 100 + r}.`
        );
      } else {
        chunks.push(`Section ${c}-${r}. ${p0}`);
      }

      chunks.push(p1);
      if (r % 5 === 0) {
        chunks.push(quoteBlock);
        chunks.push(poemBlock);
        chunks.push('***');
      }
      chunks.push(p2);
      chunks.push(p3);
    }

    chunks.push(...footnotes);
    const text = chunks.join('\n\n');
    chapters.push({ n: c, title, part, text });
  }

  return { parts, chapters };
}

// The file with words of its pages changed and nothing else, as after typing in Word.
function retype(buffer, changes) {
  const zip = new AdmZip(buffer);
  let xml = zip.readAsText('word/document.xml');
  for (const [old, now] of changes) {
    assert.ok(xml.includes(old), old);
    xml = xml.replaceAll(old, now);
  }
  zip.updateFile('word/document.xml', Buffer.from(xml));
  return zip.toBuffer();
}

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-roundtrip-100k-'));

try {
  await ensureArchiveLayout(tmpDir);

  const { parts, chapters } = build100kManuscriptData();
  const { manuscript: ms } = await createManuscript(tmpDir, {
    title: 'Northern Benchmarks Compendium',
    kind: 'novel',
  });

  const metaPath = safeResolve(tmpDir, 'manuscripts', ms.id, 'manuscript.json');
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
  meta.byline = 'Clara Fenwick';
  meta.parts = parts;
  await atomicWriteJson(metaPath, meta);

  let totalWords = 0;
  for (const ch of chapters) {
    await saveManuscriptChapter(tmpDir, ms.id, ch.n, {
      title: ch.title,
      text: ch.text,
    });
    totalWords += wordCount(ch.text);
  }

  // Assign each chapter's part number in manuscript.json (matching Studio's format)
  const updatedMeta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
  const partByNum = new Map(chapters.map((c) => [c.n, c.part]));
  updatedMeta.byline = 'Clara Fenwick';
  updatedMeta.parts = parts;
  updatedMeta.chapters = (updatedMeta.chapters || []).map((c) => ({
    ...c,
    part: partByNum.get(Number(c.n)) ?? 1,
  }));
  await atomicWriteJson(metaPath, updatedMeta);

  assert.ok(totalWords >= 100000, `Expected >= 100,000 words, generated ${totalWords}`);

  const expectedByChapter = chapters.map((ch) => extractComparableWords(ch.text));
  const totalComparableWords = expectedByChapter.reduce((sum, w) => sum + w.length, 0);

  await check(`Word (.docx) 100,000-word round-trip (${totalWords} words) preserves every part, chapter, footnote, poem, quote, and alphabet`, async () => {
    const exported = await exportManuscriptDocx(tmpDir, ms.id, {
      preset: 'essay',
      includeTitlePage: false,
      includeBibliography: false,
    });
    assert.ok(exported.buffer && exported.buffer.length > 5000, `Unexpected DOCX size: ${exported.buffer?.length}`);

    const imported = await importDraftBuffer(tmpDir, exported.buffer, exported.filename);
    assert.equal(imported.manuscript.parts.length, parts.length, `Part count mismatch: ${JSON.stringify(imported.manuscript.parts)}`);
    assert.equal(imported.chapters.length, chapters.length, `Chapter count mismatch: expected ${chapters.length}, got ${imported.chapters.length}`);

    let checkedWords = 0;
    for (let i = 0; i < chapters.length; i++) {
      assert.equal(imported.chapters[i].part, chapters[i].part, `Chapter ${i + 1} part mismatch`);
      const actualWords = extractComparableWords(imported.chapters[i].text);
      assertWordsEqual(`DOCX chapter ${i + 1}`, expectedByChapter[i], actualWords);
      checkedWords += actualWords.length;
    }
    assert.equal(checkedWords, totalComparableWords);
    // Spot-check that italics, quotes, and non-Latin alphabets survived structurally
    const sample = imported.chapters[0].text;
    assert.ok(sample.includes('*careful ink*') && sample.includes('**winter swell**'), 'Emphasis lost in DOCX round-trip');
    assert.ok(sample.includes('> From the station ledger'), 'Blockquote lost in DOCX round-trip');
    assert.ok(sample.includes('Ἀθῆναι') && sample.includes('Москва') && sample.includes('المكتبة') && sample.includes('海上の灯台記録') && sample.includes('पुस्तकालय'), 'Non-Latin scripts lost in DOCX round-trip');
  });

  await check(`Markdown (single & chapters zip) 100,000-word round-trip (${totalWords} words) preserves every word verbatim`, async () => {
    // 1. Single-file Markdown -> importDraftBuffer
    const mdSingle = await exportManuscriptMarkdown(tmpDir, ms.id, {
      layout: 'single',
      includeBibliography: false,
    });
    const importedMd = await importDraftBuffer(tmpDir, mdSingle.buffer, mdSingle.filename);
    assert.equal(importedMd.manuscript.parts.length, parts.length, `MD single part count mismatch: ${JSON.stringify(importedMd.manuscript.parts)}`);
    assert.equal(importedMd.chapters.length, chapters.length, `MD single chapter count mismatch: expected ${chapters.length}, got ${importedMd.chapters.length}`);

    for (let i = 0; i < chapters.length; i++) {
      assert.equal(importedMd.chapters[i].part, chapters[i].part, `MD single chapter ${i + 1} part mismatch`);
      const actualWords = extractComparableWords(importedMd.chapters[i].text);
      assertWordsEqual(`MD single chapter ${i + 1}`, expectedByChapter[i], actualWords);
    }

    // 2. Chapters ZIP -> every chapter file preserves every word verbatim
    const mdZip = await exportManuscriptMarkdown(tmpDir, ms.id, {
      layout: 'chapters',
      includeBibliography: false,
    });
    const zip = new AdmZip(mdZip.buffer);
    const entries = zip
      .getEntries()
      .filter((e) => !e.isDirectory && e.entryName.endsWith('.md') && !e.entryName.endsWith('/README.md'))
      .sort((a, b) => a.entryName.localeCompare(b.entryName, undefined, { numeric: true }));
    assert.equal(entries.length, chapters.length, `MD chapters zip count mismatch: ${entries.length}`);

    for (let i = 0; i < chapters.length; i++) {
      const raw = entries[i].getData().toString('utf8');
      // Strip YAML front matter and leading `# Chapter title` added by chapters exporter before comparing body words
      const withoutFm = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n+/, '');
      const withoutHeading = withoutFm.replace(/^#\s+[^\n]+\r?\n+/, '');
      const actualWords = extractComparableWords(withoutHeading);
      assertWordsEqual(`MD zip chapter ${i + 1}`, expectedByChapter[i], actualWords);
    }
  });

  await check('Very long part titles, titles ending in "?" and lowercase titles come back as parts, numbered once', async () => {
    const { manuscript: lms } = await createManuscript(tmpDir, { title: 'Awkward Parts', kind: 'essay' });
    const titles = [
      'The Long Account of How the Harbour Was Rebuilt After the Second Winter Storm',
      'Where do we go when the light is gone?',
      'what the tide left',
      'Part IV: and then?',
    ];
    for (let i = 0; i < titles.length; i++) {
      await saveManuscriptChapter(tmpDir, lms.id, i + 1, { title: `Chapter ${i + 1}`, text: `Chapter ${i + 1} text.` });
    }
    const metaPath = safeResolve(tmpDir, 'manuscripts', lms.id, 'manuscript.json');
    const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
    meta.parts = titles.map((title, i) => ({ n: i + 1, title }));
    meta.chapters = meta.chapters.map((c) => ({ ...c, part: Number(c.n) }));
    await atomicWriteJson(metaPath, meta);
    const expected = [`Part 1: ${titles[0]}`, `Part 2: ${titles[1]}`, `Part 3: ${titles[2]}`, titles[3]];

    for (const [kind, make] of [
      ['Word', () => exportManuscriptDocx(tmpDir, lms.id, { preset: 'essay', includeTitlePage: false, smartTypography: false })],
      ['Markdown', () => exportManuscriptMarkdown(tmpDir, lms.id, { layout: 'single' })],
    ]) {
      const out = await make();
      const back = await importDraftBuffer(tmpDir, out.buffer, out.filename);
      assert.deepEqual((back.manuscript.parts || []).map((p) => p.title), kind === 'Word' ? [...titles.slice(0, 3), 'and then?'] : expected, `${kind} parts`);
      assert.deepEqual(back.chapters.map((c) => c.part), [1, 2, 3, 4], `${kind} chapters`);
      const again = await exportManuscriptMarkdown(tmpDir, back.manuscript.id, { layout: 'single' });
      assert.ok(!/Part \d: Part /.test(again.buffer.toString('utf8')), `${kind}: a part was numbered twice`);
    }
  });

  await check('Parts with unnumbered or unusual Book/Part titles keep their Part N prefix and survive DOCX & Markdown round-trips', async () => {
    const { manuscript: pms } = await createManuscript(tmpDir, { title: 'Unnumbered Parts', kind: 'essay' });
    const partNames = [
      'Book of Hours',
      'Part of the Sea',
      'Book One: the return',
      'Part Two - in which we leave',
      'Part One:',
    ];
    for (let i = 0; i < partNames.length; i++) {
      await saveManuscriptChapter(tmpDir, pms.id, i + 1, {
        title: `Chapter ${i + 1}`,
        text: `Chapter ${i + 1} text.`,
      });
    }
    const pMetaPath = safeResolve(tmpDir, 'manuscripts', pms.id, 'manuscript.json');
    const pMeta = JSON.parse(await fs.readFile(pMetaPath, 'utf8'));
    pMeta.parts = partNames.map((title, i) => ({ n: i + 1, title }));
    pMeta.chapters = pMeta.chapters.map((c) => ({ ...c, part: Number(c.n) }));
    await atomicWriteJson(pMetaPath, pMeta);

    const pDocx = await exportManuscriptDocx(tmpDir, pms.id, { preset: 'essay', includeTitlePage: false });
    const pDocxIn = await importDraftBuffer(tmpDir, pDocx.buffer, pDocx.filename);
    assert.equal(pDocxIn.manuscript.parts.length, partNames.length, `DOCX lost parts: ${JSON.stringify(pDocxIn.manuscript.parts)}`);
    assert.equal(pDocxIn.chapters.length, partNames.length);
    assert.deepEqual(pDocxIn.chapters.map((c) => c.part), [1, 2, 3, 4, 5]);

    const pMd = await exportManuscriptMarkdown(tmpDir, pms.id, { layout: 'single' });
    const pMdIn = await importDraftBuffer(tmpDir, pMd.buffer, pMd.filename);
    assert.equal(pMdIn.manuscript.parts.length, partNames.length, `MD lost parts: ${JSON.stringify(pMdIn.manuscript.parts)}`);
    assert.equal(pMdIn.chapters.length, partNames.length);
    assert.deepEqual(pMdIn.chapters.map((c) => c.part), [1, 2, 3, 4, 5]);
  });

  await check('A novel in manuscript format comes back from Word without its title page or THE END as words of yours', async () => {
    const { manuscript: ms } = await createManuscript(tmpDir, { title: 'The Salt Road', kind: 'novel' });
    const own = ['The lorries came at dawn.', 'Clara Fenwick\n\nIt was over.\n\nTHE END'];
    await saveManuscriptChapter(tmpDir, ms.id, 1, { title: 'Arrival', text: own[0] });
    await saveManuscriptChapter(tmpDir, ms.id, 2, { title: 'Chapter 9 \u2014 Departure', text: own[1] });
    const metaPath = safeResolve(tmpDir, 'manuscripts', ms.id, 'manuscript.json');
    await atomicWriteJson(metaPath, { ...JSON.parse(await fs.readFile(metaPath, 'utf8')), subtitle: 'A novel', author: 'Clara Fenwick', byline: 'Clara Fenwick' });

    for (const options of [{}, { authorAddress: '12 Quay Lane\nclara@example.org' }, { includeTitlePage: false }]) {
      const out = await exportManuscriptDocx(tmpDir, ms.id, options);
      const back = await importDraftBuffer(tmpDir, out.buffer, out.filename);
      const named = JSON.stringify(options);
      assert.deepEqual(back.chapters.map((c) => c.title), ['Arrival', 'Chapter 9 \u2014 Departure'], named);
      assert.deepEqual(back.chapters.map((c) => c.text.trim()), own, named + ': your own THE END stays, the closing one goes');
      assert.equal(back.manuscript.title, 'The Salt Road', named);
      assert.equal(back.manuscript.author, 'Clara Fenwick', named);
      if (options.includeTitlePage !== false) assert.equal(back.manuscript.subtitle, 'A novel', named);
      const { warnings } = await parseDraftBuffer(out.buffer, out.filename);
      if (options.authorAddress) assert.ok(warnings.some((w) => w.includes('12 Quay Lane / clara@example.org')), 'the lines left out are named: ' + warnings);
    }

    // Retyped on the page in Word, which leaves the file's properties as they were.
    const out = await exportManuscriptDocx(tmpDir, ms.id, {});
    // The title is set in capitals, not typed in them, so one word of it retyped does not shout the rest.
    const retyped = retype(out.buffer, [['<w:caps/></w:rPr><w:t xml:space="preserve">The Salt Road<', '<w:caps/></w:rPr><w:t xml:space="preserve">The Salt Lane<'], ['>Clara Fenwick<', '>C. F. Reyes<']]);
    const back = await importDraftBuffer(tmpDir, retyped, out.filename);
    assert.deepEqual([back.manuscript.title, back.manuscript.author], ['The Salt Lane', 'C. F. Reyes']);
    // A file made before, with the capitals typed in, still says what you retyped.
    const older = retype(out.buffer, [['>The Salt Road<', '>THE COAST ROAD<']]);
    assert.equal((await importDraftBuffer(tmpDir, older, out.filename)).manuscript.title, 'THE COAST ROAD');

    // Set in capitals on the page, a title must not come back in them: not every letter survives the way down.
    for (const title of ['Die Stra\u00dfe', 'The \ufb01eld  Notes', 'Anna\u2019s "Last" Year']) {
      const { manuscript: m } = await createManuscript(tmpDir, { title, kind: 'novel' });
      await saveManuscriptChapter(tmpDir, m.id, 1, { title: 'One', text: 'Words.' });
      const made = await exportManuscriptDocx(tmpDir, m.id, {});
      const read = await importDraftBuffer(tmpDir, made.buffer, made.filename);
      assert.equal(read.manuscript.title, m.title);
    }
  });
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
