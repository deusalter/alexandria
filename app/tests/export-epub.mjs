#!/usr/bin/env node
// Tests for EPUB 3 exporter: OCF ZIP container, EPUB 3.3 package/nav/XHTML rules,
// typography respecting reader settings, pop-up footnotes, parts, and round-trip import.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { importEpubBuffer } from '../server/epub.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { getExportOptions } from '../server/export/options.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL ${name} — ${msg}`);
  }
}

/**
 * Strict EPUB 3.3 structural and OCF container validator matching EPUBCheck core rules.
 */
function validateEpub3(buffer) {
  // 1. Raw OCF ZIP first-entry checks: mimetype must be at offset 0, uncompressed (method 0),
  // flags 0, extraLen 0, exact 20 bytes `application/epub+zip`.
  assert.equal(buffer.readUInt32LE(0), 0x04034b50, 'Not a ZIP local header at offset 0');
  const flags = buffer.readUInt16LE(6);
  const method = buffer.readUInt16LE(8);
  const compSize = buffer.readUInt32LE(18);
  const uncompSize = buffer.readUInt32LE(22);
  const nameLen = buffer.readUInt16LE(26);
  const extraLen = buffer.readUInt16LE(28);
  const firstName = buffer.subarray(30, 30 + nameLen).toString('utf8');
  const firstData = buffer.subarray(30 + nameLen, 30 + nameLen + compSize).toString('utf8');

  assert.equal(firstName, 'mimetype', `First ZIP entry must be mimetype, got ${firstName}`);
  assert.equal(method, 0, `mimetype must be STORED (method 0), got ${method}`);
  assert.equal(flags, 0, `mimetype general flags must be 0, got ${flags}`);
  assert.equal(extraLen, 0, `mimetype extra field length must be 0, got ${extraLen}`);
  assert.equal(compSize, 20, 'mimetype compressed size must be 20');
  assert.equal(uncompSize, 20, 'mimetype uncompressed size must be 20');
  assert.equal(firstData, 'application/epub+zip', 'mimetype content must be exact application/epub+zip');

  const zip = new AdmZip(buffer);
  const entries = zip.getEntries();
  const byName = new Map(entries.map((e) => [e.entryName, e]));

  assert.ok(byName.has('META-INF/container.xml'), 'Missing META-INF/container.xml');
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

  // Validate XML well-formedness on every XML/XHTML/OPF/SVG file (strict: no bare HTML boolean attributes).
  const xmlText = new Map();
  for (const entry of entries) {
    if (/\.(xml|opf|xhtml|svg)$/i.test(entry.entryName)) {
      const text = entry.getData().toString('utf8');
      const res = XMLValidator.validate(text, { allowBooleanAttributes: false });
      assert.equal(res, true, `Invalid XML in ${entry.entryName}: ${JSON.stringify(res)}`);
      xmlText.set(entry.entryName, text);
    }
  }

  // Container points to existing OPF
  const container = parser.parse(xmlText.get('META-INF/container.xml'));
  const opfPath = container?.container?.rootfiles?.rootfile?.['@_full-path'];
  assert.equal(opfPath, 'OEBPS/content.opf', `Unexpected OPF path: ${opfPath}`);
  assert.ok(byName.has(opfPath), 'OPF file missing from ZIP');

  // OPF 3.0 metadata checks
  const opf = parser.parse(xmlText.get(opfPath));
  const pkg = opf.package;
  assert.equal(pkg['@_version'], '3.0', 'OPF package version must be 3.0');
  const uniqueIdRef = pkg['@_unique-identifier'];
  assert.ok(uniqueIdRef, 'Missing unique-identifier on package');

  const md = pkg.metadata;
  const ids = Array.isArray(md['dc:identifier']) ? md['dc:identifier'] : [md['dc:identifier']];
  assert.ok(ids.some((x) => x && x['@_id'] === uniqueIdRef), 'dc:identifier matching unique-identifier missing');
  assert.ok(md['dc:title'], 'dc:title missing');
  const lang = typeof md['dc:language'] === 'string' ? md['dc:language'] : md['dc:language']?.['#text'];
  assert.match(String(lang || ''), /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, `Invalid BCP 47 dc:language: ${lang}`);

  const metas = Array.isArray(md.meta) ? md.meta : md.meta ? [md.meta] : [];
  const modifiedMetas = metas.filter((m) => m && m['@_property'] === 'dcterms:modified');
  assert.equal(modifiedMetas.length, 1, 'Exactly one dcterms:modified meta is required');
  assert.match(String(modifiedMetas[0]['#text']), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, 'Invalid dcterms:modified format');

  // Manifest bijection with OEBPS/ files
  const items = Array.isArray(pkg.manifest.item) ? pkg.manifest.item : [pkg.manifest.item];
  const itemById = new Map();
  const manifestPaths = new Set();
  let navCount = 0;
  let coverImgCount = 0;
  for (const item of items) {
    const id = item['@_id'];
    const href = item['@_href'];
    assert.match(id, /^[A-Za-z_][A-Za-z0-9._-]*$/, `Invalid NCName manifest id: ${id}`);
    assert.ok(!itemById.has(id), `Duplicate manifest id: ${id}`);
    itemById.set(id, item);
    const full = path.posix.join('OEBPS', href);
    assert.ok(byName.has(full), `Manifest item missing from ZIP: ${full}`);
    manifestPaths.add(full);
    const props = String(item['@_properties'] || '').split(/\s+/).filter(Boolean);
    if (props.includes('nav')) navCount++;
    if (props.includes('cover-image')) coverImgCount++;
  }
  assert.equal(navCount, 1, 'Manifest must have exactly one nav item');
  assert.equal(coverImgCount, 1, 'Manifest must have a cover-image item');

  for (const entry of entries) {
    if (entry.entryName.startsWith('OEBPS/') && entry.entryName !== opfPath) {
      assert.ok(manifestPaths.has(entry.entryName), `Unmanifested file in OEBPS: ${entry.entryName}`);
    }
  }

  // Spine checks + track spine file paths for RSC-011 landmark/toc verification
  const spineRefs = Array.isArray(pkg.spine.itemref) ? pkg.spine.itemref : [pkg.spine.itemref];
  const spineFiles = new Set();
  assert.ok(spineRefs.length >= 2, 'Spine should have cover and content');
  for (const ref of spineRefs) {
    const target = itemById.get(ref['@_idref']);
    assert.ok(target, `Spine references missing manifest id: ${ref['@_idref']}`);
    assert.equal(target['@_media-type'], 'application/xhtml+xml', 'Spine itemref must reference XHTML');
    spineFiles.add(path.posix.join('OEBPS', target['@_href']));
  }

  // Per-XHTML ID uniqueness and internal anchor resolution
  const idsByFile = new Map();
  for (const [name, text] of xmlText.entries()) {
    if (!name.endsWith('.xhtml')) continue;
    const seen = new Set();
    for (const m of text.matchAll(/\bid="([^"]+)"/g)) {
      assert.ok(!seen.has(m[1]), `Duplicate id="${m[1]}" in ${name}`);
      seen.add(m[1]);
    }
    idsByFile.set(name, seen);
  }

  // Verify every internal link in nav.xhtml and chapters resolves
  for (const [name, text] of xmlText.entries()) {
    if (!name.endsWith('.xhtml')) continue;
    for (const m of text.matchAll(/\bhref="([^"]+)"/g)) {
      const href = m[1];
      if (/^(?:https?:|mailto:)/i.test(href)) continue;
      const [filePart, frag] = href.split('#');
      const targetPath = filePart ? path.posix.normalize(path.posix.join(path.posix.dirname(name), filePart)) : name;
      assert.ok(byName.has(targetPath), `Broken internal href="${href}" in ${name}`);
      // EPUBCheck RSC-011: every nav.xhtml TOC/landmark link target must be a spine item.
      if (name === 'OEBPS/nav.xhtml' && targetPath.endsWith('.xhtml')) {
        assert.ok(spineFiles.has(targetPath), `RSC-011: nav.xhtml references non-spine item ${targetPath}`);
      }
      if (frag && idsByFile.has(targetPath)) {
        assert.ok(idsByFile.get(targetPath).has(frag), `Broken fragment #${frag} in ${targetPath} (from ${name})`);
      }
    }
  }

  // CSS respects reader settings: body rule must NOT hardcode color, background-color, or px/pt font-size
  const css = byName.get('OEBPS/styles/book.css')?.getData().toString('utf8') || '';
  const bodyRule = /\bbody\s*\{([^}]*)\}/.exec(css)?.[1] || '';
  assert.ok(!/\bcolor\s*:/.test(bodyRule), 'body CSS must not hardcode text color');
  assert.ok(!/\bbackground(-color)?\s*:/.test(bodyRule), 'body CSS must not hardcode background color');
  assert.ok(!/\bfont-size\s*:\s*\d+(?:\.\d+)?(?:px|pt)/.test(bodyRule), 'body CSS must not hardcode px/pt font-size');

  return { zip, xmlText, byName, css, itemById, spineRefs };
}

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-export-epub-'));

try {
  await ensureArchiveLayout(tmpDir);

  await atomicWriteJson(safeResolve(tmpDir, 'scholar', 'sources', 'plato.json'), {
    id: 'plato-phaedrus',
    type: 'book',
    title: 'Phaedrus',
    author: [{ literal: 'Plato' }],
    publisher: 'Oxford University Press',
    issued: { 'date-parts': [[2002]] },
  });

  // 1. Novel with parts, reordered chapters, untitled chapter, scene breaks, verse, footnotes, and citations
  const msId = 'ms-northern-soundings';
  const msDir = safeResolve(tmpDir, 'manuscripts', msId);
  await atomicWriteJson(safeResolve(msDir, 'manuscript.json'), {
    id: msId,
    title: 'The Northern Soundings',
    subtitle: 'A Hydrographic Notebook',
    byline: 'Clara Fenwick',
    kind: 'novel',
    language: 'English',
    epigraph: { text: 'Nothing on a chart speaks louder than an empty bay.', source: 'Admiralty Manual, 1857' },
    parts: [
      { n: 1, title: 'Outer Skerries' },
      { n: 2, title: 'Winter Soundings' },
    ],
    chapters: [
      { n: 3, title: 'Benchmarks', part: 1, file: '03-benchmarks.md' },
      { n: 1, title: '', part: 1, file: '01-untitled.md' },
      { n: 2, title: 'White Paper', part: 2, file: '02-white-paper.md' },
    ],
  });
  await fs.writeFile(
    safeResolve(msDir, '03-benchmarks.md'),
    [
      '"Every coast begins with a mark cut into stone," she said -- watching the tide.[^1]',
      '',
      '<!-- private note to self: cut later -->',
      '',
      '***',
      '',
      '> The white sea kept its own counsel [@plato-phaedrus, 274b].',
      '',
      '[^1]: Cut into granite at 4.18 m < 5.00 m & recorded in the ledger.',
    ].join('\n'),
    'utf8'
  );
  await fs.writeFile(
    safeResolve(msDir, '01-untitled.md'),
    '| Salt on the brass,\n| Fog on the sound.\n\nNo heading was written for this middle chapter.',
    'utf8'
  );
  await fs.writeFile(
    safeResolve(msDir, '02-white-paper.md'),
    '## A Note on Silence\n\nWhen fog settled over the outer skerries, the chart held nothing but white paper.',
    'utf8'
  );

  // 2. Empty manuscript
  const { manuscript: emptyMs } = await createManuscript(tmpDir, { title: 'Blank Book', kind: 'essay' });

  await check('options catalog includes epub format with coverStyle and reader-friendly options', async () => {
    const opts = getExportOptions();
    const epubOpt = opts.formats.find((f) => f.id === 'epub');
    assert.ok(epubOpt, 'Missing epub entry in export options');
    assert.equal(epubOpt.mimeType, 'application/epub+zip');
  });

  await check('EPUB 3 export passes strict OCF/OPF/Nav/XHTML validation with cover, parts, pop-up footnotes, and bibliography', async () => {
    const res = await exportManuscriptEpub(tmpDir, msId, {
      coverStyle: 'paper',
      publisher: 'Leith Press',
      rights: 'All rights reserved.',
    });

    assert.equal(res.filename, 'the-northern-soundings.epub');
    assert.equal(res.contentType, 'application/epub+zip');
    assert.equal(res.chapterCount, 3);
    assert.equal(res.footnoteCount, 2);

    const { xmlText } = validateEpub3(res.buffer);
    const opf = xmlText.get('OEBPS/content.opf');
    const nav = xmlText.get('OEBPS/nav.xhtml');
    const ch1 = xmlText.get('OEBPS/ch001.xhtml');
    const ch2 = xmlText.get('OEBPS/ch002.xhtml');
    const ch3 = xmlText.get('OEBPS/ch003.xhtml');
    const bib = xmlText.get('OEBPS/bibliography.xhtml');
    const coverSvg = xmlText.get('OEBPS/images/cover.svg');

    assert.ok(opf.includes('<dc:language>en</dc:language>'), 'English should normalize to BCP 47 en');
    assert.ok(opf.includes('Clara Fenwick'), 'byline missing from OPF metadata');
    assert.ok(coverSvg.includes('The Northern Soundings') && coverSvg.includes('CLARA FENWICK'), 'Cover SVG missing title/author');
    assert.ok(nav.includes('Part 1: Outer Skerries') && nav.includes('Part 2: Winter Soundings'), 'Parts missing from TOC nav');
    assert.ok(nav.includes('Chapter 2'), 'Untitled second chapter should appear as Chapter 2 in TOC');
    assert.ok(ch1.includes('epub:type="noteref"') && ch1.includes('epub:type="footnote"'), 'EPUB 3 pop-up footnote markup missing');
    assert.ok(ch1.includes('Cut into granite') && ch1.includes('Phaedrus'), 'Footnote content missing');
    assert.ok(!ch1.includes('private note to self'), 'Private comment leaked into EPUB');
    assert.ok(ch1.includes('class="scene-break"'), 'Scene break missing');
    assert.ok(ch2.includes('class="verse"') && ch2.includes('middle chapter'), 'Reordered array order (ch2 = n:1) not honored');
    assert.ok(ch3.includes('<h2>A Note on Silence</h2>'), 'Subheading should be h2 under chapter h1');
    assert.ok(bib && bib.includes('Phaedrus'), 'Bibliography page missing cited source');
  });

  await check('an Arabic book says which way it runs and what language it is in, and each paragraph that differs says so itself', async () => {
    const AR = 'المترجم رجل يقف *بين* بيتين', HE = 'ואף בעברית כך', EN = 'The translator weighs his words.', JA = '私は橋の上に立っている。';
    const write = async (title, chapters, more = {}) => {
      const { manuscript } = await createManuscript(tmpDir, { title, kind: 'essay', ...more });
      const metaFile = safeResolve(tmpDir, 'manuscripts', manuscript.id, 'manuscript.json'), meta = JSON.parse(await fs.readFile(metaFile, 'utf8'));
      meta.chapters = chapters.map(([t], i) => ({ n: i + 1, title: t, file: `0${i + 1}-c.md`, status: 'drafting' }));
      await atomicWriteJson(metaFile, { ...meta, ...more });
      for (const [i, [, text]] of chapters.entries()) await fs.writeFile(safeResolve(tmpDir, 'manuscripts', manuscript.id, `0${i + 1}-c.md`), text, 'utf8');
      return validateEpub3((await exportManuscriptEpub(tmpDir, manuscript.id, {})).buffer).xmlText;
    };
    const text = [`${AR}.[^1]`, EN, `> ${HE}`, '1234', `- ${AR}\n- ${EN}`, `[^1]: ${EN}`].join('\n\n');
    const ar = await write('كتاب', [['المترجم', text], ['بين', `${AR}. ${AR}.`]]), ch = ar.get('OEBPS/ch001.xhtml'), opf = ar.get('OEBPS/content.opf');
    assert.match(opf, /<dc:language>ar<\/dc:language>/); assert.match(opf, /<spine page-progression-direction="rtl">/);
    assert.match(ch, /<html[^>]* lang="ar" dir="rtl">/); assert.match(ch, /<p class="first-para">المترجم/, 'what agrees with the book says nothing');
    assert.match(ch, /<p dir="ltr" lang="und" xml:lang="und">The translator/); assert.match(ch, /<blockquote lang="he" xml:lang="he">\s*<p lang="he" xml:lang="he">ואף/); assert.match(ch, /<p class="first-para">1234/, 'one without letters runs on');
    assert.match(ch, /<li><p>المترجم[\s\S]*<li><p dir="ltr"/); assert.match(ch, /<aside[^>]*>\s*<p dir="ltr"[^>]*><a class="fn-back"/);
    const en = await write('Between two houses', [['The translator', `${text}\n\n${(EN + ' ').repeat(12)}`], ['二', JA]], { language: 'en' }), one = en.get('OEBPS/ch001.xhtml');
    assert.match(en.get('OEBPS/content.opf'), /<spine>/); assert.match(one, /<html[^>]* lang="en">/); assert.match(one, /<p class="first-para" dir="rtl" lang="ar" xml:lang="ar">/); assert.match(one, /<p dir="rtl">1234|<p class="first-para" dir="rtl">1234/); assert.match(one, /<p>The translator/);
    // Neither a title nor long quotations turn an English book round.
    const about = await write('البيان: A Study', [['The translator', EN]], { language: 'en' }), quoting = await write('Between two houses', [['The translator', `${EN}\n\n${AR.replaceAll('*', '')}\n\n`.repeat(6)]], { language: 'en' });
    const opening = await write('Twenty houses', Array.from({ length: 20 }, (_, k) => ['House ' + k, `> ${k % 2 ? AR : HE} ${JA}\n\n${(EN + ' ').repeat(30)}`]), { language: 'en' });
    const sung = await write('In the beginning', [['One', 'וְהָאָ֗רֶץ הָיְתָ֥ה תֹ֙הוּ֙ וָבֹ֔הוּ וְחֹ֖שֶׁךְ עַל־פְּנֵ֣י תְה֑וֹם\n\nAnd the earth was without form, and void; and darkness was upon the deep.']], { language: 'en' });
    for (const x of [about, quoting, opening, sung]) { assert.match(x.get('OEBPS/content.opf'), /<dc:language>en<[\s\S]*<spine>/); assert.match(x.get('OEBPS/ch001.xhtml'), /<html[^>]* lang="en">/); }
    const code = await write('本', [['一', `${JA}\n\n\`\`\`js\n${'const reader = await openTheBook();\n'.repeat(20)}\`\`\`\n\n[橋](https://example.org/${'bridge/'.repeat(20)})`]]); assert.match(code.get('OEBPS/content.opf'), /<dc:language>ja</, 'code and addresses are not counted');
    const parted = await write('كتاب', [['المترجم', AR]], { parts: [{ n: 1, title: 'بين بيتين' }], chapters: [{ n: 1, title: 'المترجم', part: 1, file: '01-c.md', status: 'drafting' }] });
    assert.match(parted.get('OEBPS/nav.xhtml'), /<li><a href="[^"]*">Part 1: بين بيتين/, 'a part in the contents runs as its own name');
    assert.match(en.get('OEBPS/ch002.xhtml'), /<p class="first-para" lang="ja" xml:lang="ja">私は/);
  });

  await check('EPUB 3 export supports custom PNG cover image', async () => {
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const res = await exportManuscriptEpub(tmpDir, msId, {
      coverImage: fakePng,
      coverMimeType: 'image/png',
    });
    const { byName, xmlText } = validateEpub3(res.buffer);
    assert.ok(byName.has('OEBPS/images/cover.png'), 'Custom PNG cover missing');
    assert.ok(xmlText.get('OEBPS/cover.xhtml').includes('images/cover.png'), 'cover.xhtml does not reference cover.png');
  });

  await check('EPUB 3 handles empty manuscript cleanly and passes validation', async () => {
    const res = await exportManuscriptEpub(tmpDir, emptyMs.id);
    assert.equal(res.chapterCount, 0);
    validateEpub3(res.buffer);
  });

  await check('Exported EPUB 3 round-trips cleanly back into Alexandria via importEpubBuffer', async () => {
    const res = await exportManuscriptEpub(tmpDir, msId);
    const importDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-epub-rt-'));
    try {
      await ensureArchiveLayout(importDir);
      const imported = await importEpubBuffer(importDir, res.buffer, res.filename);
      assert.equal(imported.work.title, 'The Northern Soundings');
      assert.equal(imported.work.author, 'Clara Fenwick');
      assert.ok(imported.texts.length >= 3, `Expected >= 3 imported texts, got ${imported.texts.length}`);
      const loaded = await loadArchive(importDir);
      const allText = loaded.texts.flatMap((t) => t.blocks.map((b) => b.text)).join('\n');
      assert.ok(allText.includes('Every coast begins with a mark cut into stone'), 'Chapter 1 prose lost in round-trip');
      assert.ok(allText.includes('No heading was written for this middle chapter'), 'Chapter 2 prose lost in round-trip');
      assert.ok(allText.includes('white paper'), 'Chapter 3 prose lost in round-trip');
    } finally {
      await fs.rm(importDir, { recursive: true, force: true });
    }
  });

  await check('EPUB 3 handles Epilogue outside Parts, complex list/quote footnotes, unsafe links, and rejects path traversal', async () => {
    const complexId = 'ms-epub-complex';
    const complexDir = safeResolve(tmpDir, 'manuscripts', complexId);
    await atomicWriteJson(safeResolve(complexDir, 'manuscript.json'), {
      id: complexId,
      title: 'Sea & Salt <Edition>',
      byline: 'M. Haldane',
      kind: 'essay',
      parts: [{ n: 1, title: 'Part One' }],
      chapters: [
        { n: 1, title: 'Inside Part', part: 1, file: '01-inside.md' },
        { n: 2, title: 'Epilogue', part: null, file: '02-epilogue.md' },
      ],
    });
    await fs.writeFile(
      safeResolve(complexDir, '01-inside.md'),
      [
        'A claim with [bad link](javascript:alert(1)) and [good link](https://example.org/a?x=1&y=2).[^n1]',
        '',
        '[^n1]: Opening note.',
        '',
        '    - First point',
        '    - Second point',
        '',
        '    > Quoted line.',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(safeResolve(complexDir, '02-epilogue.md'), 'Final words after the part.', 'utf8');

    const res = await exportManuscriptEpub(tmpDir, complexId);
    const { xmlText } = validateEpub3(res.buffer);
    const nav = xmlText.get('OEBPS/nav.xhtml');
    const ch1 = xmlText.get('OEBPS/ch001.xhtml');

    assert.ok(!ch1.includes('javascript:'), 'Unsafe javascript: link must be stripped');
    assert.ok(ch1.includes('href="https://example.org/a?x=1&amp;y=2"'), 'Valid HTTPS link missing or unescaped');
    assert.ok(ch1.includes('First point') && ch1.includes('Second point') && ch1.includes('Quoted line.'), 'Complex footnote list/quote dropped');
    // Epilogue should sit outside Part 1's nested <ol>
    const partCloseIdx = nav.indexOf('</ol>\n      </li>');
    const epilogueIdx = nav.indexOf('Epilogue');
    assert.ok(partCloseIdx !== -1 && epilogueIdx > partCloseIdx, `Epilogue was nested inside Part 1 in TOC:\n${nav}`);

    await assert.rejects(
      () => exportManuscriptEpub(tmpDir, '../books/w-moby-dick'),
      (err) => err && err.statusCode === 400
    );
  });

  await check('EPUB 3 handles includeTocPage: false (linear="no"), nested links/footnotes, bare mailto:, whitespace title, and apostrophe heading deduplication', async () => {
    const edgeId = 'ms-epub-edges';
    const edgeDir = safeResolve(tmpDir, 'manuscripts', edgeId);
    await atomicWriteJson(safeResolve(edgeDir, 'manuscript.json'), {
      id: edgeId,
      title: 'Edge Cases',
      byline: 'M. Haldane',
      kind: 'essay',
      chapters: [
        { n: 1, title: "Don't Look", file: '01-dont-look.md' },
        { n: 2, title: '   ', file: '02-blank-title.md' },
      ],
    });
    await fs.writeFile(
      safeResolve(edgeDir, '01-dont-look.md'),
      [
        "# Don't Look",
        '',
        'See [this[^1]](https://example.com) and [a [b](https://b.com) c](https://a.com) and [empty](mailto:).',
        '',
        '[^1]: Footnote inside link text.',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(safeResolve(edgeDir, '02-blank-title.md'), 'Body under whitespace title.', 'utf8');

    const res = await exportManuscriptEpub(tmpDir, edgeId, { includeTocPage: false });
    const { xmlText } = validateEpub3(res.buffer);
    const opf = xmlText.get('OEBPS/content.opf');
    const nav = xmlText.get('OEBPS/nav.xhtml');
    const ch1 = xmlText.get('OEBPS/ch001.xhtml');
    const ch2 = xmlText.get('OEBPS/ch002.xhtml');

    assert.ok(opf.includes('<itemref idref="nav" linear="no"/>'), 'nav must be in spine with linear="no" when includeTocPage: false');
    assert.ok(!ch1.includes('<h2>'), 'Duplicate apostrophe chapter heading should be stripped');
    assert.ok(!/<a\b[^>]*>[^<]*<[^>]*<a\b/.test(ch1), `Nested <a> found in ch001.xhtml: ${ch1}`);
    assert.ok(ch1.includes('Footnote inside link text.'), 'Footnote referenced inside link must still be emitted');
    assert.ok(!ch1.includes('href="mailto:"'), 'Empty mailto: href should not be emitted');
    assert.ok(ch2.includes('<title>Chapter 2</title>') && nav.includes('>Chapter 2</a>'), 'Whitespace-only chapter title must fall back to Chapter 2');

    // Heading footnote preservation & invalid mailto:// / mailto:#x rejection
    const fnHeadId = 'ms-epub-headfn';
    const fnHeadDir = safeResolve(tmpDir, 'manuscripts', fnHeadId);
    await atomicWriteJson(safeResolve(fnHeadDir, 'manuscript.json'), {
      id: fnHeadId,
      title: 'Heading Note Test',
      kind: 'novel',
      chapters: [{ n: 1, title: "Don't Look", file: '01-dont.md' }],
    });
    await fs.writeFile(
      safeResolve(fnHeadDir, '01-dont.md'),
      "# Don't Look[^1]\n\nBad links: [a](mailto://) and [b](mailto:#x).\n\n[^1]: Note attached to the chapter title.",
      'utf8'
    );
    const fnRes = await exportManuscriptEpub(tmpDir, fnHeadId);
    const { xmlText: fnXml } = validateEpub3(fnRes.buffer);
    const fnCh1 = fnXml.get('OEBPS/ch001.xhtml');
    assert.ok(fnCh1.includes('Note attached to the chapter title.'), 'Footnote on duplicate chapter heading was lost');
    assert.ok(!fnCh1.includes('href="mailto://'), 'Invalid mailto:// link was emitted');
    assert.ok(!fnCh1.includes('href="mailto:#'), 'Invalid mailto:# link was emitted');
  });

  await check('EPUB 3 warns on unreferenced footnotes, image alt-text, CJK/long cover title truncation, and validates cover magic bytes', async () => {
    const warnId = 'ms-epub-warnings';
    const warnDir = safeResolve(tmpDir, 'manuscripts', warnId);
    const mediumCjkTitle = '海上の灯台と遠い港の長い記録と旅人の手紙と冬の潮汐観測日誌と北方の地図集と古い航海記の総覧';
    await atomicWriteJson(safeResolve(warnDir, 'manuscript.json'), {
      id: warnId,
      title: mediumCjkTitle,
      byline: 'A. Writer',
      kind: 'novel',
      chapters: [{ n: 1, title: 'Opening', file: '01-opening.md' }],
    });
    await fs.writeFile(
      safeResolve(warnDir, '01-opening.md'),
      [
        'Body with ![harbour map](map.png) and prose.',
        '',
        '[^orphan]: Unreferenced footnote definition.',
      ].join('\n'),
      'utf8'
    );

    const res = await exportManuscriptEpub(tmpDir, warnId);
    const { xmlText } = validateEpub3(res.buffer);
    const coverSvg = xmlText.get('OEBPS/images/cover.svg');
    assert.ok(coverSvg && (coverSvg.match(/<text /g) || []).length >= 5, `Medium CJK title should wrap across multiple SVG lines: ${coverSvg}`);
    assert.ok(!coverSvg.includes('…'), 'Medium CJK title should fit cleanly without truncation');
    assert.ok(res.warnings.some((w) => /never referenced/i.test(w)), `Missing unreferenced footnote warning: ${JSON.stringify(res.warnings)}`);
    assert.ok(res.warnings.some((w) => /image/i.test(w)), `Missing image alt-text warning: ${JSON.stringify(res.warnings)}`);

    // Extra-long CJK title scales down font size, appends ellipsis, and reports cover warning
    const hugeTitleId = 'ms-epub-huge-title';
    const hugeTitleDir = safeResolve(tmpDir, 'manuscripts', hugeTitleId);
    await atomicWriteJson(safeResolve(hugeTitleDir, 'manuscript.json'), {
      id: hugeTitleId,
      title: `${mediumCjkTitle}${mediumCjkTitle}${mediumCjkTitle}`,
      byline: 'A. Writer',
      kind: 'novel',
      chapters: [{ n: 1, title: 'Opening', file: '01-opening.md' }],
    });
    await fs.writeFile(safeResolve(hugeTitleDir, '01-opening.md'), 'Short prose.', 'utf8');
    const hugeRes = await exportManuscriptEpub(tmpDir, hugeTitleId);
    const { xmlText: hugeXml } = validateEpub3(hugeRes.buffer);
    const hugeSvg = hugeXml.get('OEBPS/images/cover.svg');
    assert.ok(hugeSvg && hugeSvg.includes('font-size="50"') && hugeSvg.includes('…'), `Extra-long CJK cover should scale down and end with ellipsis: ${hugeSvg}`);
    assert.ok(hugeRes.warnings.some((w) => /cover/i.test(w)), `Missing cover truncation warning: ${JSON.stringify(hugeRes.warnings)}`);

    // Magic-byte verification: PNG bytes declared as JPEG must fail with 400
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    );
    await assert.rejects(
      () => exportManuscriptEpub(tmpDir, warnId, { coverImage: tinyPng, coverMimeType: 'image/jpeg' }),
      (err) => err && err.statusCode === 400
    );

    // Corrupt non-image cover bytes must fail with 400
    await assert.rejects(
      () => exportManuscriptEpub(tmpDir, warnId, { coverImage: Buffer.from('not an image', 'utf8'), coverMimeType: 'image/png' }),
      (err) => err && err.statusCode === 400
    );

    // Valid SVG cover bytes succeed (including SVGs with leading comments and DOCTYPE)
    const tinySvg = Buffer.from(
      '<!-- Generator comment -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 150"><rect width="100" height="150"/></svg>',
      'utf8'
    );
    const svgRes = await exportManuscriptEpub(tmpDir, warnId, { coverImage: tinySvg, coverMimeType: 'image/svg+xml' });
    validateEpub3(svgRes.buffer);
  });
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
