#!/usr/bin/env node
// Tests for Word (.docx), Markdown, and passage citation exporters.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { XMLValidator, XMLParser } from 'fast-xml-parser';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { exportManuscriptDocx, stripDuplicateChapterHeading } from '../server/export/docx.mjs';
import { importDraftBuffer } from '../server/export/draft-import.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { buildBook } from '../server/export/pdf.mjs';
import { exportManuscriptMarkdown, formatPassageCitation } from '../server/export/markdown.mjs';
import { inlinesToPlainText, parseInlines, parseMarkdown, smartenText } from '../server/export/markdown-ast.mjs';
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

function validateDocxPackage(buffer) {
  const zip = new AdmZip(buffer);
  const entries = zip.getEntries();
  const byName = new Map(entries.map((e) => [e.entryName, e]));

  const required = [
    '[Content_Types].xml',
    '_rels/.rels',
    'word/document.xml',
    'word/_rels/document.xml.rels',
    'word/styles.xml',
    'word/numbering.xml',
    'word/settings.xml',
    'word/fontTable.xml',
    'word/footnotes.xml',
    'word/header1.xml',
    'word/footer1.xml',
    'docProps/core.xml',
    'docProps/app.xml',
  ];

  for (const name of required) {
    assert.ok(byName.has(name), `Missing required OOXML part: ${name}`);
  }

  const xmlText = new Map();
  for (const entry of entries) {
    if (entry.entryName.endsWith('.xml') || entry.entryName.endsWith('.rels')) {
      const text = entry.getData().toString('utf8');
      const valid = XMLValidator.validate(text);
      assert.equal(valid, true, `Invalid XML in ${entry.entryName}: ${JSON.stringify(valid)}`);
      xmlText.set(entry.entryName, text);
    }
  }

  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

  // Verify every non-external relationship target in _rels/.rels and word/_rels/document.xml.rels exists.
  const verifyRels = (relsPath, baseDir) => {
    const parsed = parser.parse(xmlText.get(relsPath));
    const list = parsed?.Relationships?.Relationship;
    const rels = Array.isArray(list) ? list : list ? [list] : [];
    const ids = new Set();
    for (const rel of rels) {
      const id = rel['@_Id'];
      assert.ok(id && !ids.has(id), `Duplicate or missing relationship id ${id} in ${relsPath}`);
      ids.add(id);
      if (rel['@_TargetMode'] !== 'External') {
        const target = path.posix.normalize(path.posix.join(baseDir, rel['@_Target']));
        assert.ok(byName.has(target), `Missing relationship target ${target} referenced by ${relsPath}`);
      }
    }
    return ids;
  };

  verifyRels('_rels/.rels', '');
  const docRelIds = verifyRels('word/_rels/document.xml.rels', 'word');
  const fnRelIds = byName.has('word/_rels/footnotes.xml.rels')
    ? verifyRels('word/_rels/footnotes.xml.rels', 'word')
    : new Set();

  // Verify every hyperlink r:id in document.xml exists in document.xml.rels.
  const docXml = xmlText.get('word/document.xml');
  for (const m of docXml.matchAll(/<w:hyperlink[^>]+r:id="([^"]+)"/g)) {
    assert.ok(docRelIds.has(m[1]), `document.xml references missing hyperlink rel ${m[1]}`);
  }

  // Verify every hyperlink r:id in footnotes.xml exists in footnotes.xml.rels.
  const fnXml = xmlText.get('word/footnotes.xml');
  for (const m of fnXml.matchAll(/<w:hyperlink[^>]+r:id="([^"]+)"/g)) {
    assert.ok(fnRelIds.has(m[1]), `footnotes.xml references missing hyperlink rel ${m[1]}`);
  }

  // Verify every footnoteReference id in document.xml exists in footnotes.xml, and separators -1 & 0 exist.
  assert.ok(fnXml.includes('w:type="separator" w:id="-1"'), 'Missing footnote separator id="-1"');
  assert.ok(fnXml.includes('w:type="continuationSeparator" w:id="0"'), 'Missing footnote continuationSeparator id="0"');
  const fnIds = new Set([...fnXml.matchAll(/<w:footnote\b[^>]*w:id="([^"]+)"/g)].map((m) => m[1]));
  const docFnRefs = [...docXml.matchAll(/<w:footnoteReference\b[^>]*w:id="([^"]+)"/g)].map((m) => m[1]);
  for (const id of docFnRefs) {
    assert.ok(fnIds.has(id), `document.xml references missing footnote id="${id}"`);
  }

  // Strict ECMA-376 OOXML Part 1 check: Content_Types overrides, style/numbering/header/footer refs,
  // duplicate footnote IDs, and xsd:sequence child element ordering across every XML part.
  const ctParsed = parser.parse(xmlText.get('[Content_Types].xml'));
  const overrides = Array.isArray(ctParsed?.Types?.Override) ? ctParsed.Types.Override : ctParsed?.Types?.Override ? [ctParsed.Types.Override] : [];
  for (const ov of overrides) {
    const partName = String(ov['@_PartName'] || '').replace(/^\//, '');
    assert.ok(byName.has(partName), `[Content_Types].xml Override points to missing part ${partName}`);
  }

  const seenFnIds = new Set();
  for (const m of fnXml.matchAll(/<w:footnote\b[^>]*w:id="([^"]+)"/g)) {
    assert.ok(!seenFnIds.has(m[1]), `Duplicate footnote w:id="${m[1]}" in footnotes.xml`);
    seenFnIds.add(m[1]);
  }

  const stylesXml = xmlText.get('word/styles.xml');
  const styleIds = new Set([...stylesXml.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"/g)].map((m) => m[1]));
  for (const xmlName of ['word/document.xml', 'word/footnotes.xml', 'word/header1.xml', 'word/footer1.xml']) {
    const xml = xmlText.get(xmlName);
    if (!xml) continue;
    for (const m of xml.matchAll(/<w:(?:pStyle|rStyle)\b[^>]*w:val="([^"]+)"/g)) {
      assert.ok(styleIds.has(m[1]), `${xmlName} references undefined style "${m[1]}"`);
    }
  }

  const numXml = xmlText.get('word/numbering.xml');
  const numIds = new Set([...numXml.matchAll(/<w:num\b[^>]*w:numId="([^"]+)"/g)].map((m) => m[1]));
  for (const m of docXml.matchAll(/<w:numId\b[^>]*w:val="([^"]+)"/g)) {
    assert.ok(numIds.has(m[1]), `document.xml references undefined w:numId="${m[1]}"`);
  }

  for (const m of docXml.matchAll(/<w:(?:headerReference|footerReference)\b[^>]*r:id="([^"]+)"/g)) {
    assert.ok(docRelIds.has(m[1]), `document.xml references missing header/footer rel "${m[1]}"`);
  }

  // Exact ECMA-376 Part 1 xsd:sequence child order for key WordprocessingML complex types.
  const OOXML_SEQUENCES = {
    'w:sectPr': [
      'w:headerReference', 'w:footerReference', 'w:footnotePr', 'w:endnotePr', 'w:type',
      'w:pgSz', 'w:pgMar', 'w:paperSrc', 'w:pgBorders', 'w:lnNumType', 'w:pgNumType',
      'w:cols', 'w:formProt', 'w:vAlign', 'w:noEndnote', 'w:titlePg', 'w:textDirection',
      'w:bidi', 'w:rtlGutter', 'w:docGrid', 'w:printerSettings', 'w:sectPrChange',
    ],
    'w:pPr': [
      'w:pStyle', 'w:keepNext', 'w:keepLines', 'w:pageBreakBefore', 'w:framePr', 'w:widowControl',
      'w:numPr', 'w:suppressLineNumbers', 'w:pBdr', 'w:shd', 'w:tabs', 'w:suppressAutoHyphens',
      'w:kinsoku', 'w:wordWrap', 'w:overflowPunct', 'w:topLinePunct', 'w:autoSpaceDE', 'w:autoSpaceDN',
      'w:bidi', 'w:adjustRightInd', 'w:snapToGrid', 'w:spacing', 'w:ind', 'w:contextualSpacing',
      'w:mirrorIndents', 'w:suppressOverlap', 'w:jc', 'w:textDirection', 'w:textAlignment',
      'w:textboxTightWrap', 'w:outlineLvl', 'w:divId', 'w:cnfStyle', 'w:rPr', 'w:sectPr', 'w:pPrChange',
    ],
    'w:rPr': [
      'w:rStyle', 'w:rFonts', 'w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:caps', 'w:smallCaps',
      'w:strike', 'w:dstrike', 'w:outline', 'w:shadow', 'w:emboss', 'w:imprint', 'w:noProof',
      'w:snapToGrid', 'w:vanish', 'w:webHidden', 'w:color', 'w:spacing', 'w:w', 'w:kern',
      'w:position', 'w:sz', 'w:szCs', 'w:highlight', 'w:u', 'w:effect', 'w:bdr', 'w:shd',
      'w:fitText', 'w:vertAlign', 'w:rtl', 'w:cs', 'w:em', 'w:lang', 'w:eastAsianLayout',
      'w:specVanish', 'w:oMath', 'w:rPrChange',
    ],
    'w:style': [
      'w:name', 'w:aliases', 'w:basedOn', 'w:next', 'w:link', 'w:autoRedefine', 'w:hidden',
      'w:uiPriority', 'w:semiHidden', 'w:unhideWhenUsed', 'w:qFormat', 'w:locked',
      'w:personal', 'w:personalCompose', 'w:personalReply', 'w:rsid', 'w:pPr', 'w:rPr',
      'w:tblPr', 'w:trPr', 'w:tcPr', 'w:tblStylePr',
    ],
    'w:lvl': [
      'w:start', 'w:numFmt', 'w:lvlRestart', 'w:pStyle', 'w:isLgl', 'w:suff', 'w:lvlText',
      'w:lvlPicBulletId', 'w:legacy', 'w:lvlJc', 'w:pPr', 'w:rPr',
    ],
    'w:footnotePr': ['w:pos', 'w:numFmt', 'w:numStart', 'w:numRestart', 'w:footnote'],
    'w:font': [
      'w:altName', 'w:panose1', 'w:charset', 'w:family', 'w:notTrueType', 'w:pitch', 'w:sig',
      'w:embedRegular', 'w:embedBold', 'w:embedItalic', 'w:embedBoldItalic',
    ],
    'w:settings': [
      'w:writeProtection', 'w:view', 'w:zoom', 'w:removePersonalInformation', 'w:removeDateAndTime',
      'w:doNotDisplayPageBoundaries', 'w:displayBackgroundShape', 'w:printPostScriptOverText',
      'w:printFractionalCharacterWidth', 'w:printFormsData', 'w:embedTrueTypeFonts',
      'w:embedSystemFonts', 'w:saveSubsetFonts', 'w:saveFormsData', 'w:mirrorMargins',
      'w:alignBordersAndEdges', 'w:bordersDoNotSurroundHeader', 'w:bordersDoNotSurroundFooter',
      'w:gutterAtTop', 'w:hideSpellingErrors', 'w:hideGrammaticalErrors', 'w:activeWritingStyle',
      'w:proofState', 'w:formsDesign', 'w:attachedTemplate', 'w:linkStyles', 'w:stylePaneFormatFilter',
      'w:stylePaneSortMethod', 'w:documentType', 'w:mailMerge', 'w:revisionView', 'w:trackRevisions',
      'w:doNotTrackMoves', 'w:doNotTrackFormatting', 'w:documentProtection', 'w:autoFormatOverride',
      'w:styleLockTheme', 'w:styleLockQFSet', 'w:defaultTabStop', 'w:autoHyphenation',
      'w:consecutiveHyphenLimit', 'w:hyphenationZone', 'w:doNotHyphenateCaps', 'w:showEnvelope',
      'w:summaryLength', 'w:clickAndTypeStyle', 'w:defaultTableStyle', 'w:evenAndOddHeaders',
      'w:bookFoldRevPrinting', 'w:bookFoldPrinting', 'w:bookFoldPrintingSheets', 'w:drawingGridHorizontalSpacing',
      'w:drawingGridVerticalSpacing', 'w:displayHorizontalDrawingGridEvery', 'w:displayVerticalDrawingGridEvery',
      'w:doNotUseMarginsForDrawingGridOrigin', 'w:drawingGridHorizontalOrigin', 'w:drawingGridVerticalOrigin',
      'w:doNotShadeFormData', 'w:noPunctuationKerning', 'w:characterSpacingControl', 'w:printTwoOnOne',
      'w:strictFirstAndLastChars', 'w:noLineBreaksAfter', 'w:noLineBreaksBefore', 'w:savePreviewPicture',
      'w:doNotValidateAgainstSchema', 'w:saveInvalidXml', 'w:ignoreMixedContent', 'w:alwaysShowPlaceholderText',
      'w:doNotDemarcateInvalidXml', 'w:saveXmlDataOnly', 'w:useXSLTWhenSaving', 'w:saveThroughXslt',
      'w:showXMLTags', 'w:alwaysMergeEmptyNamespace', 'w:updateFields', 'w:hdrShapeDefaults',
      'w:footnotePr', 'w:endnotePr', 'w:compat', 'w:docVars', 'w:rsids', 'm:mathPr', 'w:attachedSchema',
      'w:themeFontLang', 'w:clrSchemeMapping', 'w:doNotIncludeSubdocsInStats', 'w:doNotAutoCompressPictures',
      'w:forceUpgrade', 'w:captions', 'w:readModeInkLockDown', 'w:smartTagType', 'sl:schemaLibrary',
      'w:shapeDefaults', 'w:doNotEmbedSmartTags', 'w:decimalSymbol', 'w:listSeparator',
    ],
  };

  const orderedParser = new XMLParser({ preserveOrder: true, ignoreAttributes: false });
  const checkNodeOrder = (nodes, partName) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      for (const [tag, children] of Object.entries(node)) {
        if (tag === ':@' || tag === '#text' || tag === '?xml' || tag === '#comment') continue;
        if (Array.isArray(children)) {
          const seq = OOXML_SEQUENCES[tag];
          if (seq) {
            let maxIdx = -1;
            let prevTag = null;
            for (const ch of children) {
              const chTag = Object.keys(ch).find((k) => k !== ':@' && k !== '#text' && k !== '#comment');
              if (!chTag) continue;
              const idx = seq.indexOf(chTag);
              assert.ok(idx !== -1, `Unexpected child <${chTag}> inside <${tag}> in ${partName}`);
              assert.ok(
                idx >= maxIdx,
                `ECMA-376 sequence order violation in ${partName} <${tag}>: <${chTag}> cannot appear after <${prevTag}>`
              );
              maxIdx = idx;
              prevTag = chTag;
            }
          }
          checkNodeOrder(children, partName);
        }
      }
    }
  };

  for (const [partName, text] of xmlText.entries()) {
    if (!partName.startsWith('word/') || !partName.endsWith('.xml')) continue;
    checkNodeOrder(orderedParser.parse(text), partName);
  }

  return { zip, xmlText, docFnRefs, fnIds };
}

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-export-docx-'));

try {
  await ensureArchiveLayout(tmpDir);

  // Seed a book and a CSL source so citation resolution & passage citation can be tested end-to-end.
  const bookDir = safeResolve(tmpDir, 'books', 'w-moby-dick');
  await atomicWriteJson(safeResolve(bookDir, 'meta.json'), {
    id: 'w-moby-dick',
    title: 'Moby-Dick',
    author: 'Herman Melville',
    year: 1851,
    language: 'English',
  });
  await atomicWriteJson(safeResolve(bookDir, 'text', '042.json'), {
    id: 't-moby-dick-42',
    n: 42,
    title: 'The Whiteness of the Whale',
    blocks: [
      {
        id: 't-moby-dick-42:1',
        n: 1,
        kind: 'p',
        text: 'What the white whale was to Ahab, has been hinted; what, at times, he was to me, as yet remains unsaid.',
      },
    ],
  });

  await atomicWriteJson(safeResolve(tmpDir, 'scholar', 'sources', 'plato.json'), {
    id: 'plato-phaedrus',
    type: 'book',
    title: 'Phaedrus',
    author: [{ literal: 'Plato' }],
    translator: [{ given: 'Robin', family: 'Waterfield' }],
    publisher: 'Oxford University Press',
    issued: { 'date-parts': [[2002]] },
  });

  // 1. Novel manuscript
  const { manuscript: novel } = await createManuscript(tmpDir, { title: 'The Salt Bench', kind: 'novel' });
  const ch1Text = [
    '"The brass benchmark sat four feet above the high-water line," she said -- and checked her watch...',
    '',
    'Nobody in the harbour remembered when it was cut, though *everyone* knew the salt would reach it before **winter**.',
    '',
    '***',
    '',
    'By noon the mist lifted across the firth. A single gull rested on the granite coping & watched the surveyor pack his rod.',
  ].join('\n');
  const ch2Text = [
    'In the second chapter, the tide chart showed a blank bay.',
    '',
    '#',
    '',
    'Later that evening she wrote down the height: 4.18 m < 5.00 m.',
  ].join('\n');

  await saveManuscriptChapter(tmpDir, novel.id, 1, { title: 'Benchmarks', text: ch1Text });
  await saveManuscriptChapter(tmpDir, novel.id, 2, { title: 'White Paper', text: ch2Text });

  // 2. Essay manuscript with headings, blockquotes, lists, verse, real footnotes, citations, hyperlinks, and ax-quote comment
  const { manuscript: essay } = await createManuscript(tmpDir, { title: 'Notes on Doubtful Reefs', kind: 'essay' });
  const essayText = [
    '## I. The Blank on the Chart',
    '',
    'Hydrographers once wrote *ED* beside an unconfirmed shoal.[^1] As Plato argued about writing and memory, the mark can stand in for recollection [@plato-phaedrus, 274b].',
    '',
    '<!-- ax-quote id="q-001" work="w-moby-dick" text="t-moby-dick-42" block="t-moby-dick-42:1" -->',
    '> What the white whale was to Ahab, has been hinted; what, at times, he was to me, as yet remains unsaid.',
    '',
    '### Three Habits of Survey',
    '',
    '- Sound twice in slack water.',
    '- Date every pencil erasure.',
    '- Keep the [Admiralty catalogue](https://example.org/charts?a=1&b=2) beside the log.',
    '',
    '| Salt on the brass,',
    '| Fog on the sound.',
    '',
    '[^1]: Existence Doubtful — see [Hydrographic notes](https://example.org/notes?x=1&y=2) and Melville [@w-moby-dick, ch. 42].',
  ].join('\n');
  await saveManuscriptChapter(tmpDir, essay.id, 1, { title: 'Doubtful Reefs', text: essayText });

  // 3. Empty manuscript
  const { manuscript: emptyMs } = await createManuscript(tmpDir, { title: 'Empty Draft', kind: 'novel' });

  await check('export options catalog lists implemented formats and accurate defaults', async () => {
    const opts = getExportOptions();
    const ids = opts.formats.map((f) => f.id);
    assert.ok(ids.includes('docx') && ids.includes('markdown'), `Expected docx and markdown in ${ids.join(', ')}`);
    const docxOpts = opts.formats.find((f) => f.id === 'docx').options;
    const titlePageOpt = docxOpts.find((o) => o.id === 'includeTitlePage');
    assert.equal(titlePageOpt.default, 'auto');
    assert.ok(opts.citationStyles.length >= 4);
  });

  await check('Word is told which way each paragraph and each piece of it runs, in which language, and slants nothing that has no italics', async () => {
    const { manuscript } = await createManuscript(tmpDir, { title: 'كتاب الترجمة', kind: 'essay' }), dir = safeResolve(tmpDir, 'manuscripts', manuscript.id), metaFile = path.join(dir, 'manuscript.json');
    await atomicWriteJson(metaFile, { ...JSON.parse(await fs.readFile(metaFile, 'utf8')), chapters: [{ n: 1, title: 'المترجم', file: '01-a.md', status: 'drafting' }, { n: 2, title: 'Mixed', file: '02-b.md', status: 'drafting' }] });
    await fs.writeFile(path.join(dir, '01-a.md'), 'المترجم رجل يقف *بين* بيتين (in his Book of Animals) سنة 868.[^1]\n\nThe translator *weighs* his words.\n\n1234\n\n- المترجم\n- English item.\n\n[^1]: الحيوان، ص 76', 'utf8');
    await fs.writeFile(path.join(dir, '02-b.md'), '私は*橋*の上に立っている。\n\nนักแปล *ยืน* อยู่\n\nПереводчик *стоит*.\n\n' + 'المترجم رجل يقف بين بيتين. '.repeat(20), 'utf8');
    const xml = validateDocxPackage((await exportManuscriptDocx(tmpDir, manuscript.id, { preset: 'essay' })).buffer).xmlText, doc = xml.get('word/document.xml');
    const paras = [...doc.matchAll(/<w:p>[\s\S]*?<\/w:p>/g)].map((m) => m[0]), at = (w) => paras.find((p) => p.replace(/<[^>]+>/g, '').includes(w)), run = (p, w) => [...p.matchAll(/<w:r>[\s\S]*?<\/w:r>/g)].map((m) => m[0]).find((r) => r.includes(w));
    const ar = at('رجل يقف'); assert.match(ar, /<w:bidi\/>/); assert.match(run(ar, 'المترجم'), /<w:rtl\/><w:lang w:bidi="ar-SA"\/>/); assert.match(run(ar, 'المترجم'), /w:cs="Times New Roman"/);
    assert.ok(!run(ar, 'in his Book').includes('<w:rtl/>') && run(ar, 'in his Book').includes('>in his Book of Animals<'), 'the Latin words run from the left, and the brackets belong to the Arabic: ' + run(ar, 'in his Book'));
    assert.match(ar, /<w:rStyle w:val="FootnoteReference"\/><w:rtl\/><\/w:rPr><w:footnoteReference/, 'the number of its footnote runs with it');
    assert.match(run(ar, '868'), /<w:rtl\/>/); assert.match(run(ar, 'بين<'), /<w:b\/><w:bCs\/><w:i w:val="0"\/><w:iCs w:val="0"\/>/);
    assert.ok(!at('The translator').includes('<w:bidi/>') && /<w:i\/>/.test(run(at('The translator'), 'weighs')), 'an English paragraph is as it was'); assert.match(at('1234'), /<w:bidi\/>|(?<!bidi)<w:p>/);
    assert.match(at('English item'), /<w:numPr>/); assert.ok(!at('English item').includes('<w:bidi/>'));
    assert.match(xml.get('word/footnotes.xml'), /<w:bidi\/>[\s\S]*الحيوان/); assert.match(doc, /<w:titlePg\/>\s*<w:bidi\/>|<w:bidi\/>\s*<\/w:sectPr>/, 'the book opens from the right');
    const ja = at('立っている'); assert.match(run(ja, '私'), /w:hint="eastAsia"[^>]*w:eastAsia="MS Mincho"/); assert.match(run(ja, '橋'), /<w:em w:val="dot"\/><w:lang w:eastAsia="ja-JP"\/>/); assert.ok(!run(ja, '橋').includes('<w:i/>'));
    assert.match(run(at('นักแปล'), 'ยืน'), /<w:b\/><w:bCs\/>[\s\S]*<w:cs\/><w:lang w:bidi="th-TH"\/>/); assert.match(run(at('Переводчик'), 'стоит'), /<w:i\/><w:iCs\/><w:lang w:val="ru-RU"\/>/);
    assert.match(xml.get('word/styles.xml'), /<w:lang w:val="en-US" w:bidi="ar-SA"\/>/);
  });

  await check('quotation marks and apostrophes in other scripts: Hebrew abbreviations keep their own signs, Chinese and Japanese quotations need no space', () => {
    for (const [typed, set] of [
      ['ארה"ב וד"ר כהן אמר "שלום".', 'ארה״ב וד״ר כהן אמר “שלום”.'], ['ב"הארץ" כתוב', 'ב“הארץ” כתוב'], ['מנכ"לית', 'מנכ"לית'], ["ג'ירפה", 'ג׳ירפה'],
      ['他说"你好"，她说"再见"。', '他说“你好”，她说“再见”。'], ['彼は"はい"と言った。', '彼は“はい”と言った。'], ['он--"да"', 'он—“да”'], ["п'ять", 'п’ять'], ['قال "نعم" ثم', 'قال “نعم” ثم'], ["δ'ἔργον", 'δ’ἔργον'],
    ]) assert.equal(smartenText(typed), set);
    const words = (n) => n.text ?? (n.children || n.inlines || []).map(words).join('');
    assert.equal(parseMarkdown('צה"*ל*\n\n他说"*你好*"。', { smartTypography: true }).blocks.map(words).join(''), 'צה״ל他说“你好”。');
  });

  await check('a quotation mark beside italics, a note mark, code, a picture or a citation turns the way the words beside it say', () => {
    for (const [typed, set] of [
      ['The *drug*". Then.', 'The drug\u201d. Then.'],
      ['\'*"Hamlet"* bores me,\'', '\u2018\u201cHamlet\u201d bores me,\u2019'],
      ['\'"Yes," they said.\'', '\u2018\u201cYes,\u201d they said.\u2019'],
      ['[^1]"Hello," they said.', '\u201cHello,\u201d they said.'],
      ['![a](b.png)"Hello."', 'a\u201cHello.\u201d'], // the picture's words, then yours
      ['A half-*"truth"* and/*"or"*.', 'A half-\u201ctruth\u201d and/\u201cor\u201d.'],
      ['Wait\u2014*"...and then."*', 'Wait\u2014\u201c\u2026and then.\u201d'],
      ['It is "a drug[^1]". Then.', 'It is \u201ca drug\u201d. Then.'],
      ["It is 'a **drug**'. Then.", 'It is \u2018a drug\u2019. Then.'],
      ['*"drug"* here.', '\u201cdrug\u201d here.'],
      ['He said *"no"*.', 'He said \u201cno\u201d.'],
      ["He said *'no'*.", 'He said \u2018no\u2019.'],
      ['He said\u2014*"Go."*', 'He said\u2014\u201cGo.\u201d'],
      ['Run "`ls`". Then.', 'Run \u201cls\u201d. Then.'],
      ["The `map`'s edge.", 'The map\u2019s edge.'],
      ['a drug [@plato]". Then.', 'a drug [@plato]\u201d. Then.'],
      ['\u05d0\u05de\u05e8 *\u05db\u05df*". \u05e2\u05d5\u05d3', '\u05d0\u05de\u05e8 \u05db\u05df\u201d. \u05e2\u05d5\u05d3'],
      ['\u4ed6\u8bf4"*\u597d*"\u7136\u540e\u8d70\u4e86', '\u4ed6\u8bf4\u201c\u597d\u201d\u7136\u540e\u8d70\u4e86'],
      ['\u4ed6\u8bf4*\u597d*"\u7136\u540e\u8d70\u4e86', '\u4ed6\u8bf4\u597d\u201d\u7136\u540e\u8d70\u4e86'],
    ]) assert.equal(inlinesToPlainText(parseInlines(typed, { smartTypography: true })), set, typed);
  });

  await check('smartenText and inline smart typography handle quotes, em-dashes, en-dashes, and scene breaks', async () => {
    const res = smartenText(`"Wait--" he said, 1914--1918, 'tis '90s weather --- truly...`);
    assert.ok(res.includes('\u201CWait\u2014\u201D'), `Expected em-dash in: ${res}`);
    assert.ok(res.includes('1914\u20131918'), `Expected en-dash for numeric range in: ${res}`);
    assert.ok(res.includes('\u2019tis \u201990s'), `Got: ${res}`);
    assert.ok(res.includes('\u2026'), `Missing ellipsis in: ${res}`);

    const parsed = parseMarkdown('"*Wait*," she whispered, and `"not code"`.', { smartTypography: true });
    const inlines = parsed.blocks[0].inlines;
    assert.equal(inlines[0].text, '\u201C');
    assert.equal(inlines[1].type, 'em');
    assert.equal(inlines[1].children[0].text, 'Wait');
    assert.ok(inlines[2].text.startsWith(',\u201D'));
    const codeNode = inlines.find((n) => n.type === 'code');
    assert.equal(codeNode.text, '"not code"');

    // `---` directly after a paragraph is a scene break, not a heading
    const scene = parseMarkdown('End of the scene.\n---\nNext scene.');
    assert.deepEqual(scene.blocks.map((b) => b.type), ['paragraph', 'sceneBreak', 'paragraph']);
  });

  await check('parseMarkdown handles footnotes, citations, blockquotes, lists, verse, and strips ax-quote comments', async () => {
    const parsed = parseMarkdown(essayText, { smartTypography: true });
    assert.equal(parsed.footnotes.size, 1);
    assert.ok(parsed.footnotes.has('1'));
    const types = parsed.blocks.map((b) => b.type);
    assert.ok(types.includes('heading'));
    assert.ok(types.includes('blockquote'));
    assert.ok(types.includes('list'));
    assert.ok(types.includes('verse'));
    const serialized = JSON.stringify(parsed.blocks);
    assert.ok(!serialized.includes('ax-quote'), 'ax-quote HTML comment leaked into AST');
  });

  await check('Word (.docx) standard manuscript format has valid OOXML, title page, running head, scene breaks, and THE END', async () => {
    const result = await exportManuscriptDocx(tmpDir, novel.id, {
      preset: 'manuscript',
      author: 'Clara Fenwick',
      authorAddress: '14 Shore Street\nLeith, Edinburgh',
      font: 'Courier Prime',
    });

    assert.equal(result.preset, 'manuscript');
    assert.equal(result.filename, 'the-salt-bench.docx');
    assert.equal(result.chapterCount, 2);
    assert.ok(result.buffer.length > 1000);

    const { xmlText } = validateDocxPackage(result.buffer);
    const docXml = xmlText.get('word/document.xml');
    const hdrXml = xmlText.get('word/header1.xml');
    const stylesXml = xmlText.get('word/styles.xml');

    assert.match(docXml, /<w:caps\/><\/w:rPr><w:t xml:space="preserve">The Salt Bench</, 'Missing title on title page, set in capitals');
    assert.ok(docXml.includes('Clara Fenwick'), 'Missing author on title page');
    assert.ok(docXml.includes('14 Shore Street'), 'Missing address on title page');
    assert.ok(docXml.includes('words'), 'Missing word count on title page');
    assert.ok(docXml.includes('<w:pStyle w:val="SceneBreak"/>'), 'Missing SceneBreak style');
    assert.ok(docXml.includes('<w:t xml:space="preserve">#</w:t>'), 'Missing # scene break');
    assert.ok(docXml.includes('THE END'), 'Missing THE END mark');
    assert.ok(docXml.includes('<w:pgNumType w:start="1"/>'), 'Body section must restart page numbering at 1 after title page');
    assert.ok(docXml.includes('&amp;') && docXml.includes('&lt;'), 'XML special chars must be escaped');
    assert.ok(hdrXml.includes('FENWICK / THE SALT BENCH / '), `Unexpected running head: ${hdrXml}`);
    assert.ok(hdrXml.includes(' PAGE '), 'Missing PAGE field in running head');
    assert.ok(stylesXml.includes('w:line="480"'), 'Standard manuscript must be double spaced');
    assert.ok(stylesXml.includes('Courier Prime'), 'Selected font missing from styles.xml');
  });

  await check('Word (.docx) essay format has Heading styles, Quote style, real footnotes, footnote hyperlinks, and Bibliography', async () => {
    const result = await exportManuscriptDocx(tmpDir, essay.id, {
      preset: 'essay',
      author: 'Clara Fenwick',
      citationStyle: 'chicago-note-bibliography',
    });

    assert.equal(result.preset, 'essay');
    assert.ok(result.footnoteCount >= 2, `Expected >=2 footnotes (user note + Chicago citation), got ${result.footnoteCount}`);

    const { xmlText, docFnRefs } = validateDocxPackage(result.buffer);
    const docXml = xmlText.get('word/document.xml');
    const fnXml = xmlText.get('word/footnotes.xml');
    const fnRelsXml = xmlText.get('word/_rels/footnotes.xml.rels');

    assert.equal(docFnRefs.length, result.footnoteCount);
    assert.ok(docXml.includes('<w:pStyle w:val="Heading2"/>'), 'Missing Heading2 style');
    assert.ok(docXml.includes('<w:pStyle w:val="Heading3"/>'), 'Missing Heading3 style');
    assert.ok(docXml.includes('<w:pStyle w:val="Quote"/>'), 'Missing Quote style for blockquote');
    assert.ok(docXml.includes('<w:pStyle w:val="Verse"/>'), 'Missing Verse style');
    assert.ok(docXml.includes('<w:pStyle w:val="Bibliography"/>'), 'Missing Bibliography section');
    assert.ok(docXml.includes('Phaedrus'), 'Missing cited work in Bibliography');
    assert.ok(!docXml.includes('ax-quote'), 'HTML quote anchor comment leaked into Word document');
    assert.ok(fnXml.includes('Existence Doubtful'), 'Missing footnote body in word/footnotes.xml');
    assert.ok(fnXml.includes('Plato'), 'Missing Chicago citation footnote in word/footnotes.xml');
    assert.ok(fnRelsXml && fnRelsXml.includes('https://example.org/notes?x=1&amp;y=2'), 'Footnote hyperlink must live in word/_rels/footnotes.xml.rels');
  });

  await check('Word (.docx) handles empty manuscript without error and produces valid OOXML', async () => {
    const result = await exportManuscriptDocx(tmpDir, emptyMs.id);
    assert.equal(result.chapterCount, 0);
    validateDocxPackage(result.buffer);
  });

  await check('Word (.docx) rejects path traversal manuscript id', async () => {
    await assert.rejects(
      () => exportManuscriptDocx(tmpDir, '../books/w-moby-dick'),
      (err) => err && err.statusCode === 400
    );
  });

  await check('Markdown export preserves prose verbatim in single and chapters-zip layouts', async () => {
    const single = await exportManuscriptMarkdown(tmpDir, novel.id, { author: 'Clara Fenwick' });
    assert.equal(single.filename, 'the-salt-bench.md');
    assert.ok(single.content.includes('title: The Salt Bench'));
    assert.ok(single.content.includes('author: Clara Fenwick'));
    // Verbatim check: straight quotes & double hyphens in source prose must NOT be altered in Markdown export.
    assert.ok(single.content.includes('"The brass benchmark sat four feet above the high-water line," she said -- and checked her watch...'));
    assert.ok(single.content.includes('4.18 m < 5.00 m.'));

    const bundled = await exportManuscriptMarkdown(tmpDir, novel.id, { layout: 'chapters' });
    assert.equal(bundled.filename, 'the-salt-bench-markdown.zip');
    const zip = new AdmZip(bundled.buffer);
    const names = zip.getEntries().map((e) => e.entryName);
    assert.ok(names.includes('the-salt-bench/README.md'));
    assert.ok(names.some((n) => n.endsWith('01-benchmarks.md')));
    assert.ok(names.some((n) => n.endsWith('02-white-paper.md')));

    // Confirm source file on disk was never modified.
    const onDisk = await fs.readFile(safeResolve(tmpDir, 'manuscripts', novel.id, '01-benchmarks.md'), 'utf8');
    assert.equal(onDisk, ch1Text);
  });

  await check('A chapter label that names two chapters keeps both in a citation', async () => {
    for (const [chapter, shown] of [['Chapter 2-3', /2[-\u2013]3/], ['Chapter II\u2013IV', /II[-\u2013]IV|2[-\u2013]4/i]]) {
      const cited = await formatPassageCitation(tmpDir, { quote: 'The same words.', author: 'Clara Fenwick', title: 'Letters', chapter, locator: '\u00B64', style: 'chicago' });
      assert.match(cited.citation, shown, cited.citation);
    }
    const named = await formatPassageCitation(tmpDir, { quote: 'The same words.', author: 'Clara Fenwick', title: 'Letters', chapter: 'Chapter I-Civil', locator: '\u00B64', style: 'chicago' });
    assert.doesNotMatch(named.citation, /I[-\u2013]Civ/i, 'a name after a hyphen is not a second number: ' + named.citation);
  });

  await check('Passage citation resolves book/chapter/block via Scholar CSL in Chicago, Author-Date, MLA, APA, Plain, and custom CSL', async () => {
    const chi = await formatPassageCitation(tmpDir, {
      workId: 'w-moby-dick',
      textId: 't-moby-dick-42',
      blockId: 't-moby-dick-42:1',
      style: 'chicago',
    });
    assert.equal(chi.style, 'chicago-note-bibliography');
    assert.ok(chi.quote.startsWith('What the white whale was to Ahab'));
    assert.ok(chi.citation.includes('Herman Melville'));
    assert.ok(chi.citation.includes('Moby-Dick (1851)'));
    assert.ok(chi.citation.includes('The Whiteness of the Whale'), `Expected chapter name when no printed page: ${chi.citation}`);
    assert.ok(chi.citation.includes('para. 1'), `Expected CSL paragraph locator: ${chi.citation}`);
    assert.ok(chi.markdown.startsWith('> What the white whale'));
    assert.ok(chi.markdown.includes('*Moby-Dick*'));
    assert.ok(chi.html.includes('data-work="w-moby-dick"') && chi.html.includes('<em>Moby-Dick</em>'));
    assert.equal(chi.citeTag, '[@moby-dick, The Whiteness of the Whale, \u00B61]');

    const authDate = await formatPassageCitation(tmpDir, {
      workId: 'w-moby-dick',
      textId: 't-moby-dick-42',
      blockId: 't-moby-dick-42:1',
      style: 'chicago-author-date',
    });
    assert.equal(authDate.style, 'chicago-author-date');
    assert.ok(authDate.citation.includes('Melville 1851') && authDate.citation.includes('The Whiteness of the Whale') && authDate.citation.includes('para. 1'), `Unexpected author-date citation: ${authDate.citation}`);
    assert.ok(authDate.markdown.includes(authDate.citation));
    assert.ok(authDate.html.includes(`<figcaption>${authDate.citation}</figcaption>`));

    const mla = await formatPassageCitation(tmpDir, {
      workId: 'w-moby-dick',
      textId: 't-moby-dick-42',
      blockId: 't-moby-dick-42:1',
      style: 'mla',
    });
    assert.ok(mla.citation.includes('Melville') && mla.citation.includes('The Whiteness of the Whale') && mla.citation.includes('para. 1'), `Unexpected MLA citation: ${mla.citation}`);

    const apa = await formatPassageCitation(tmpDir, {
      workId: 'w-moby-dick',
      textId: 't-moby-dick-42',
      blockId: 't-moby-dick-42:1',
      style: 'apa',
    });
    assert.ok(apa.citation.includes('Melville, 1851') && apa.citation.includes('The Whiteness of the Whale') && apa.citation.includes('para. 1'), `Unexpected APA citation: ${apa.citation}`);

    // Two chapters without printed pages must produce distinct references in every style
    await atomicWriteJson(safeResolve(tmpDir, 'books', 'w-moby-dick', 'text', '001.json'), {
      id: 't-moby-dick-1',
      n: 4,
      label: 'Chapter 1',
      title: 'Loomings',
      blocks: [{ id: 't-moby-dick-1:1', n: 1, kind: 'paragraph', text: 'Call me Ishmael.' }],
    });
    await atomicWriteJson(safeResolve(tmpDir, 'books', 'w-moby-dick', 'text', '002.json'), {
      id: 't-moby-dick-2',
      n: 5,
      label: 'Chapter 2',
      title: 'The Carpet-Bag',
      blocks: [{ id: 't-moby-dick-2:2', n: 2, kind: 'paragraph', text: 'I stuffed a shirt or two into my old carpet-bag.' }],
    });
    await atomicWriteJson(safeResolve(tmpDir, 'books', 'w-moby-dick', 'text', '026.json'), {
      id: 't-moby-dick-26',
      n: 29,
      label: 'Chapter 26',
      title: 'Knights and Squires',
      blocks: [{ id: 't-moby-dick-26:2', n: 2, kind: 'paragraph', text: 'The chief mate of the Pequod was Starbuck.' }],
    });
    await atomicWriteJson(safeResolve(tmpDir, 'books', 'w-moby-dick', 'text', '027.json'), {
      id: 't-moby-dick-27',
      n: 30,
      label: 'Chapter 27',
      title: 'Knights and Squires',
      blocks: [{ id: 't-moby-dick-27:2', n: 2, kind: 'paragraph', text: 'Stubb was the second mate.' }],
    });
    await atomicWriteJson(safeResolve(tmpDir, 'books', 'w-moby-dick', 'text', '099.json'), {
      id: 't-moby-dick-recap',
      n: 99,
      label: '',
      title: 'Recapitulation and Conclusion',
      blocks: [{ id: 't-moby-dick-recap:1', n: 1, kind: 'paragraph', text: 'One long argument.' }],
    });
    for (const st of ['chicago-note-bibliography', 'chicago-author-date', 'mla', 'apa', 'plain']) {
      const c1 = await formatPassageCitation(tmpDir, { workId: 'w-moby-dick', textId: 't-moby-dick-1', blockId: 't-moby-dick-1:1', style: st });
      const c42 = await formatPassageCitation(tmpDir, { workId: 'w-moby-dick', textId: 't-moby-dick-42', blockId: 't-moby-dick-42:1', style: st });
      assert.notEqual(c1.citation, c42.citation, `Two chapters produced identical ${st} citation: ${c1.citation}`);
      assert.ok(c1.citation.includes('Loomings') && c42.citation.includes('The Whiteness of the Whale'), `Chapters missing in ${st}: ${c1.citation} vs ${c42.citation}`);

      // Hyphenated chapter title with front-matter offset n=5 must cite real label Chapter 2, never ch. 5
      const c2 = await formatPassageCitation(tmpDir, { workId: 'w-moby-dick', textId: 't-moby-dick-2', blockId: 't-moby-dick-2:2', style: st });
      assert.ok(c2.citation.includes('The Carpet-Bag'), `Missing title in ${st}: ${c2.citation}`);
      assert.ok(!/\bch(?:s)?\.\s*5\b/i.test(c2.citation), `Used file index n=5 instead of Chapter 2 in ${st}: ${c2.citation}`);
      assert.ok(/\b(?:ch\.|Chapter)\s*2\b/.test(c2.citation), `Expected real chapter 2 in ${st}: ${c2.citation}`);

      // Two chapters sharing the title "Knights and Squires" must be separated by their real labels (26 vs 27) and never print plural `chs.`
      const c26 = await formatPassageCitation(tmpDir, { workId: 'w-moby-dick', textId: 't-moby-dick-26', blockId: 't-moby-dick-26:2', style: st });
      const c27 = await formatPassageCitation(tmpDir, { workId: 'w-moby-dick', textId: 't-moby-dick-27', blockId: 't-moby-dick-27:2', style: st });
      assert.notEqual(c26.citation, c27.citation, `Same-title chapters 26 and 27 produced identical ${st} citation: ${c26.citation}`);
      assert.ok(!/\bchs\./i.test(c26.citation), `Unexpected plural chs. in ${st}: ${c26.citation}`);

      // Unlabeled section with "and" in title must not invent ch. 99 or print plural `chs.`
      const recap = await formatPassageCitation(tmpDir, { workId: 'w-moby-dick', textId: 't-moby-dick-recap', blockId: 't-moby-dick-recap:1', style: st });
      assert.ok(recap.citation.includes('Recapitulation and Conclusion'), `Missing section title in ${st}: ${recap.citation}`);
      assert.ok(!/\b99\b/.test(recap.citation), `Invented file index 99 in ${st}: ${recap.citation}`);
      assert.ok(!/\bchs\./i.test(recap.citation), `Unexpected plural chs. for 'and' title in ${st}: ${recap.citation}`);
    }

    const plain = await formatPassageCitation(tmpDir, {
      workId: 'w-moby-dick',
      textId: 't-moby-dick-42',
      blockId: 't-moby-dick-42:1',
      style: 'plain',
    });
    assert.equal(plain.style, 'plain');
    assert.ok(plain.citation.includes('Herman Melville') && plain.citation.includes('Moby-Dick') && plain.citation.includes('The Whiteness of the Whale'));

    // Scholar sourceId resolution + custom user-added .csl style + printed page locator + semicolon & bracketed locators
    await fs.mkdir(safeResolve(tmpDir, 'scholar', 'sources'), { recursive: true });
    await fs.mkdir(safeResolve(tmpDir, 'scholar', 'styles'), { recursive: true });
    await atomicWriteJson(safeResolve(tmpDir, 'scholar', 'sources', 'plato-phaedrus.json'), {
      id: 'plato-phaedrus',
      type: 'book',
      title: 'Phaedrus',
      author: [{ literal: 'Plato' }],
      publisher: 'Clarendon Press',
      'publisher-place': 'Oxford',
      issued: { 'date-parts': [[1892]] },
    });
    const customCsl = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">',
      '  <info><title>Bracket Test</title><id>bracket-test</id><updated>2024-01-01T00:00:00Z</updated></info>',
      '  <citation><layout prefix="[" suffix="]">',
      '    <text variable="title" font-style="italic"/>',
      '    <text variable="locator" prefix=" @ "/>',
      '  </layout></citation>',
      '  <bibliography><layout><text variable="title"/></layout></bibliography>',
      '</style>',
    ].join('\n');
    await fs.writeFile(safeResolve(tmpDir, 'scholar', 'styles', 'bracket-test.csl'), customCsl, 'utf8');

    const fromSource = await formatPassageCitation(tmpDir, {
      sourceId: 'plato-phaedrus',
      quote: 'Writing is a pharmakon of memory.',
      locator: 'p. 275',
      style: 'bracket-test',
    });
    assert.equal(fromSource.style, 'bracket-test');
    assert.equal(fromSource.citation, '[Phaedrus @ 275]');
    assert.ok(fromSource.markdown.includes('*Phaedrus*'), `Expected italic title in custom CSL markdown: ${fromSource.markdown}`);
    assert.ok(fromSource.html.includes('<em>Phaedrus</em>') && fromSource.html.includes('data-source="plato-phaedrus"'));

    // Semicolon locator must survive intact instead of being dropped
    const semiMla = await formatPassageCitation(tmpDir, {
      sourceId: 'plato-phaedrus',
      quote: 'Memory and reminder.',
      locator: 'p. 12; 14',
      style: 'mla',
    });
    assert.equal(semiMla.citation, '(Plato 12; 14)');

    // Bracketed page label must not produce nested brackets in citeTag
    const bracketPage = await formatPassageCitation(tmpDir, {
      sourceId: 'plato-phaedrus',
      quote: 'Bracketed leaf.',
      locator: 'p. [6]',
      style: 'mla',
    });
    assert.ok(!bracketPage.citeTag.includes(']]'), `citeTag has broken nested brackets: ${bracketPage.citeTag}`);
    assert.equal(bracketPage.citeTag, '[@plato-phaedrus, p. 6]');
  });

  await check('ordinary prose with emails, unknown @ brackets, C# headings, parenthesized URLs, and complex footnotes stays intact', async () => {
    const { manuscript: tricky } = await createManuscript(tmpDir, { title: 'Edge Cases', kind: 'essay' });
    const trickyBody = [
      '## Learning C#',
      '',
      '## The key of F#',
      '',
      'Write to me at [bob@example.com] or [ask @alice about this].',
      '',
      'See [Mercury](https://en.wikipedia.org/wiki/Mercury_(planet)) now.',
      '',
      'Claim.[^a] Second claim.[^b]',
      '',
      '[^a]: First.',
      '',
      '    - second item',
      '    - third item',
      '',
      '    > quoted evidence',
      '    > more',
      '',
      '    Closing words.',
      '',
      '[^b]: > Para one.',
      '    >',
      '    > Para two.',
    ].join('\n');
    await saveManuscriptChapter(tmpDir, tricky.id, 1, { title: 'One', text: trickyBody });
    await saveManuscriptChapter(tmpDir, tricky.id, 2, {
      title: 'Two',
      text: 'Another claim.[^a]\n\n[^a]: Chapter two note.',
    });

    const docx = await exportManuscriptDocx(tmpDir, tricky.id, { preset: 'essay' });
    const { xmlText } = validateDocxPackage(docx.buffer);
    const docXml = xmlText.get('word/document.xml');
    const docRels = xmlText.get('word/_rels/document.xml.rels');
    const fnXml = xmlText.get('word/footnotes.xml');

    assert.ok(docXml.includes('Learning C#'), 'Heading ending in # lost its #');
    assert.ok(docXml.includes('The key of F#'), 'Heading ending in # lost its #');
    assert.ok(docXml.includes('[bob@example.com]'), 'Bracketed email was altered');
    assert.ok(docXml.includes('[ask @alice about this]'), 'Unknown bracketed @ text was altered');
    assert.ok(docRels.includes('https://en.wikipedia.org/wiki/Mercury_(planet)'), 'Parenthesized URL was truncated');
    assert.ok(!docXml.includes('Mercury) now'), 'Stray closing paren left in prose');
    assert.equal(docx.footnoteCount, 3, `Expected 3 real footnotes, got ${docx.footnoteCount}`);
    assert.ok(fnXml.includes('second item') && fnXml.includes('third item'), 'List items inside footnote were dropped');
    assert.ok(fnXml.includes('quoted evidence') && fnXml.includes('Closing words.'), 'Quote/closing inside footnote dropped');
    assert.ok(fnXml.includes('Para one.') && fnXml.includes('Para two.'), 'Second paragraph of footnote quote was dropped');

    // Single-file Markdown must scope colliding footnote labels across chapters
    const md = await exportManuscriptMarkdown(tmpDir, tricky.id);
    assert.ok(md.content.includes('[^a]: First.'), 'Chapter 1 footnote missing');
    assert.ok(md.content.includes('[^ch2-a]: Chapter two note.'), 'Chapter 2 colliding footnote was not scoped');
    assert.ok(md.content.includes('Another claim.[^ch2-a]'), 'Chapter 2 colliding footnote ref was not scoped');

    // includeFootnotes: false must omit footnotes
    const mdNoFn = await exportManuscriptMarkdown(tmpDir, tricky.id, { includeFootnotes: false });
    assert.ok(!mdNoFn.content.includes('[^a]'), 'Footnote ref remained when includeFootnotes: false');
    assert.ok(!mdNoFn.content.includes('Chapter two note.'), 'Footnote definition remained when includeFootnotes: false');
  });

  await check('formatPassageCitation resolves from blockId alone and preserves verse line breaks in HTML', async () => {
    const verseDir = safeResolve(tmpDir, 'books', 'w-inferno');
    await atomicWriteJson(safeResolve(verseDir, 'meta.json'), {
      id: 'w-inferno',
      title: 'Inferno',
      author: 'Dante Alighieri',
      translator: 'Henry Wadsworth Longfellow',
      year: 1320,
    });
    await atomicWriteJson(safeResolve(verseDir, 'text', '001.json'), {
      id: 't-inferno-1',
      n: 1,
      title: 'Canto I',
      blocks: [
        {
          id: 't-inferno-1:1',
          n: 1,
          kind: 'verse',
          text: 'Midway upon the journey of our life\nI found myself within a forest dark,\nFor the straightforward pathway had been lost.',
        },
      ],
    });

    const cited = await formatPassageCitation(tmpDir, { blockId: 't-inferno-1:1', style: 'chicago' });
    assert.ok(cited.quote.includes('Midway upon the journey'));
    assert.ok(cited.citation.includes('Dante Alighieri'));
    assert.ok(cited.citation.includes('Inferno') && cited.citation.includes('Longfellow') && cited.citation.includes('(1320)'));
    assert.ok(cited.citation.includes('Canto I') && cited.citation.includes('para. 1'), `Expected chapter and para: ${cited.citation}`);
    assert.ok(cited.html.includes('<br/>'), `Expected <br/> for verse line breaks in HTML: ${cited.html}`);
    assert.ok(cited.markdown.includes('Midway upon the journey of our life  \n> I found myself'), `Expected hard breaks in Markdown verse citation: ${cited.markdown}`);

    // Already-quoted passage must not be double-wrapped
    const preQuoted = await formatPassageCitation(tmpDir, {
      quote: '\u201CThrough me the way.\u201D',
      title: 'Inferno',
      author: 'Dante Alighieri',
    });
    assert.ok(!preQuoted.text.startsWith('\u201C\u201C'), `Double-wrapped quotes: ${preQuoted.text}`);
  });

  await check('re-review edge cases: code spans, hard-wrapped footnotes, multiline comments, unresolved brackets, years, link titles, dash quotes, images, sceneBreak', async () => {
    const { manuscript: edge } = await createManuscript(tmpDir, { title: 'Re-review Edge Cases', kind: 'essay' });
    const ch1 = [
      'Match `[^0-9]+` here.',
      '',
      'B.[^b]',
      '',
      '<!-- private note',
      '',
      'second thought -->',
      '',
      '[Editor: *do not* mail "them" @alice -- ever.]',
      '',
      '[ask @alice first.[^note1]]',
      '',
      'He was born in the spring of',
      '1984. It was cold.',
      '',
      'See [T](https://example.com/a "A title") and ![a map](map.png) here.',
      '',
      '"What the--"? (he cried "No--") He paused--"Well."',
      '',
      '***',
      '',
      '[^b]: A footnote hard wrapped',
      'onto a second line.',
      '',
      '[^note1]: The note that matters.',
    ].join('\n');
    await saveManuscriptChapter(tmpDir, edge.id, 1, { title: 'First', text: ch1 });
    await saveManuscriptChapter(tmpDir, edge.id, 2, {
      title: 'Second',
      text: 'And `[^0-9]` again.',
    });

    const docx = await exportManuscriptDocx(tmpDir, edge.id, { preset: 'essay', sceneBreak: '***', smartTypography: true });
    const { xmlText } = validateDocxPackage(docx.buffer);
    const docXml = xmlText.get('word/document.xml');
    const docRels = xmlText.get('word/_rels/document.xml.rels');
    const fnXml = xmlText.get('word/footnotes.xml');

    assert.ok(!docXml.includes('private note') && !docXml.includes('second thought'), 'Multiline HTML comment leaked into Word');
    assert.ok(fnXml.includes('onto a second line.'), 'Hard-wrapped footnote continuation moved out of footnote');
    assert.ok(!docXml.includes('onto a second line.'), 'Hard-wrapped footnote continuation leaked into body');
    assert.ok(fnXml.includes('The note that matters.'), 'Footnote inside unresolved bracketed @ text was lost');
    assert.ok(!docXml.includes('*do not*') && docXml.includes('<w:i/>') && docXml.includes('do not'), 'Unresolved bracketed @ text was not parsed as Markdown');
    assert.ok(docXml.includes('spring of 1984. It was cold.'), 'Wrapped line starting with year turned into a list');
    assert.ok(docRels.includes('Target="https://example.com/a"'), `Link title corrupted URI in rels: ${docRels}`);
    assert.ok(!docXml.includes('!a map'), 'Image left stray ! in text');
    assert.ok(docXml.includes('See ') && docXml.includes('a map'), 'Image alt text missing');
    assert.ok(docXml.includes('\u201CWhat the\u2014\u201D?'), `Wrong closing quote after em-dash + ?: ${docXml}`);
    assert.ok(docXml.includes('(he cried \u201CNo\u2014\u201D)'), `Wrong closing quote after em-dash + ): ${docXml}`);
    assert.ok(docXml.includes('He paused\u2014\u201CWell.\u201D'), `Opening quote after em-dash failed: ${docXml}`);
    assert.ok(docXml.includes('<w:t xml:space="preserve">* * *</w:t>'), 'sceneBreak: "***" did not print "* * *"');

    // Single-file Markdown must NOT rewrite `[^0-9]` in code spans, and includeFootnotes: false must preserve code spans
    const md = await exportManuscriptMarkdown(tmpDir, edge.id);
    assert.ok(md.content.includes('`[^0-9]+`') && md.content.includes('`[^0-9]`'), 'Markdown rewrote [^0-9] inside inline code');
    assert.ok(!md.content.includes('ch2-0-9'), 'Code span [^0-9] was treated as colliding footnote');

    const mdNoFn = await exportManuscriptMarkdown(tmpDir, edge.id, { includeFootnotes: false });
    assert.ok(mdNoFn.content.includes('`[^0-9]+`'), 'includeFootnotes: false deleted [^0-9] inside inline code');
    assert.ok(!mdNoFn.content.includes('The note that matters.') && !mdNoFn.content.includes('onto a second line.'), 'Hard-wrapped footnote definition remained when includeFootnotes: false');
  });

  await check('Studio manuscript contract: array chapter order, untitled chapters, byline, and notes-to-self excluded from counts and exports', async () => {
    const msId = 'ms-reordered';
    const msDir = safeResolve(tmpDir, 'manuscripts', msId);
    await atomicWriteJson(safeResolve(msDir, 'manuscript.json'), {
      id: msId,
      title: 'Sea Marks',
      byline: 'M. Haldane',
      kind: 'novel',
      chapters: [
        { n: 3, title: 'Opening', file: '03-opening.md' },
        { n: 1, title: '', file: '01-untitled.md' },
        { n: 7, title: 'Closing', file: '07-closing.md' },
      ],
    });
    await fs.writeFile(safeResolve(msDir, '03-opening.md'), 'Three words here. <!-- note to self not counted -->\n', 'utf8');
    await fs.writeFile(safeResolve(msDir, '01-untitled.md'), 'Two words.\n', 'utf8');
    await fs.writeFile(safeResolve(msDir, '07-closing.md'), 'One.\n', 'utf8');

    const md = await exportManuscriptMarkdown(tmpDir, msId);
    assert.equal(md.wordCount, 6, `Notes to self should not be counted; got ${md.wordCount}`);
    assert.ok(!md.content.includes('note to self'), 'Notes to self leaked into Markdown export');
    assert.ok(md.content.includes('author: M. Haldane'), 'byline missing from Markdown front matter');
    const idxOpen = md.content.indexOf('Three words here.');
    const idxTwo = md.content.indexOf('Two words.');
    const idxOne = md.content.indexOf('One.');
    assert.ok(idxOpen < idxTwo && idxTwo < idxOne, 'Chapters were sorted by n instead of manuscript.json array order');

    const docx = await exportManuscriptDocx(tmpDir, msId, { preset: 'manuscript' });
    const { xmlText } = validateDocxPackage(docx.buffer);
    const docXml = xmlText.get('word/document.xml');
    assert.ok(docXml.includes('M. Haldane'), 'byline missing from DOCX title page');
    assert.ok(docXml.includes('Chapter 1 \u2014 Opening'), 'Printed chapter number should reflect array position 1');
    assert.ok(docXml.includes('Chapter 2</w:t>'), 'Untitled second chapter should print as Chapter 2');
    assert.ok(docXml.includes('Chapter 3 \u2014 Closing'), 'Printed chapter number should reflect array position 3');
  });

  await check('unclosed HTML comment, year-wrapped footnotes, quoted fences, c++ fences, link title parens, percent-encoded URLs, and opening-quote passages', async () => {
    const { manuscript: m2 } = await createManuscript(tmpDir, { title: 'Round 3 Edge Cases', kind: 'essay' });
    const ch1 = [
      'One.',
      '',
      'Type <!-- to open a comment.',
      '',
      'Two.',
      '',
      'A.[^a]',
      '',
      'B.[^b]',
      '',
      '```c++',
      '<!-- keep me -->',
      'int a;',
      '',
      '',
      'int b;',
      '```',
      '',
      '> ```',
      '> x[^a]',
      '> ```',
      '',
      'See [T](https://example.com/a "smile :)") and [S](<https://example.com/a b>) end.',
      '',
      '[^a]: He was born in the spring of',
      '1984. It was cold.',
      '',
      '[^b]: He said',
      '***never*** again.',
    ].join('\n');
    await saveManuscriptChapter(tmpDir, m2.id, 1, { title: 'One', text: ch1 });
    await saveManuscriptChapter(tmpDir, m2.id, 2, {
      title: 'Two',
      text: '> ```\n> y[^a]\n> ```\n\nC.[^a]\n\n[^a]: Second note.',
    });

    const docx = await exportManuscriptDocx(tmpDir, m2.id, { preset: 'essay' });
    const { xmlText } = validateDocxPackage(docx.buffer);
    const docXml = xmlText.get('word/document.xml');
    const docRels = xmlText.get('word/_rels/document.xml.rels');
    const fnXml = xmlText.get('word/footnotes.xml');

    assert.ok(docXml.includes('Two.'), 'Unclosed <!-- deleted rest of chapter in Word');
    assert.ok(fnXml.includes('1984. It was cold.'), 'Year-wrapped footnote line left the footnote');
    assert.ok(!docXml.includes('1984. It was cold.'), 'Year-wrapped footnote line leaked into body');
    assert.ok(docXml.includes('&lt;!-- keep me --&gt;'), 'Comment inside ```c++ fence was stripped');
    assert.ok(docRels.includes('Target="https://example.com/a"'), `Link title with :) broke URI: ${docRels}`);
    assert.ok(!docXml.includes('T\u201C) end') && !docXml.includes('smile'), `Link title leaked into prose: ${docXml}`);
    assert.ok(docRels.includes('Target="https://example.com/a%20b"'), `Space in URL was not percent-encoded: ${docRels}`);

    const md = await exportManuscriptMarkdown(tmpDir, m2.id);
    assert.ok(md.content.includes('Two.'), 'Unclosed <!-- deleted rest of chapter in Markdown');
    assert.ok(md.content.includes('<!-- keep me -->'), 'Comment inside ```c++ fence stripped in Markdown');
    assert.ok(md.content.includes('> y[^a]'), 'Quoted fenced code had footnote label rewritten');
    assert.ok(md.content.includes('C.[^ch2-a]'), 'Real chapter 2 footnote label was not scoped');

    const mdNoFn = await exportManuscriptMarkdown(tmpDir, m2.id, { includeFootnotes: false });
    assert.ok(mdNoFn.content.includes('> x[^a]'), 'includeFootnotes: false altered code inside quoted fence');
    assert.ok(!mdNoFn.content.includes('1984. It was cold.'), 'Year-wrapped footnote leaked when includeFootnotes: false');
    assert.ok(!mdNoFn.content.includes('***never*** again.'), 'Bold-italic wrapped footnote leaked when includeFootnotes: false');
    assert.ok(mdNoFn.content.includes('int a;\n\n\nint b;'), 'Blank lines inside fenced code were collapsed');

    // Passage that opens with a quotation mark (even without a closing quote) must not double-wrap
    const openingQuote = await formatPassageCitation(tmpDir, {
      quote: '\u201CNow, art thou that Virgilius and that fountain',
      title: 'Inferno',
      author: 'Dante Alighieri',
    });
    assert.ok(!openingQuote.text.startsWith('\u201C\u201C'), `Double-wrapped opening quote: ${openingQuote.text}`);
  });

  await check('stray <!-- before arrow, later comment, or code --> never deletes prose; stray backtick and bare % URL handled', async () => {
    const { manuscript: m3 } = await createManuscript(tmpDir, { title: 'Comment Guards', kind: 'essay' });
    const body = [
      'Type <!-- to open a comment.',
      '',
      'First kept paragraph.',
      '',
      'A --> B arrow.',
      '',
      'Second kept paragraph.',
      '',
      '<!-- real private note -->',
      '',
      'Type <!-- again with `-->` in code.',
      '',
      'Third kept paragraph.',
      '',
      'Stray ` backtick then <!-- hidden note --> after.',
      '',
      'Link [pct](https://example.com/100%_pure) done.',
    ].join('\n');
    await saveManuscriptChapter(tmpDir, m3.id, 1, { title: 'Guards', text: body });

    const docx = await exportManuscriptDocx(tmpDir, m3.id, { preset: 'essay' });
    const { xmlText } = validateDocxPackage(docx.buffer);
    const docXml = xmlText.get('word/document.xml');
    const docRels = xmlText.get('word/_rels/document.xml.rels');

    assert.ok(docXml.includes('First kept paragraph.'), 'Stray <!-- before arrow deleted paragraph');
    assert.ok(docXml.includes('Second kept paragraph.'), 'Stray <!-- before later comment deleted paragraph');
    assert.ok(docXml.includes('Third kept paragraph.'), 'Stray <!-- before code --> deleted paragraph');
    assert.ok(!docXml.includes('real private note') && !docXml.includes('hidden note'), 'Real comment leaked into Word');
    assert.ok(docRels.includes('Target="https://example.com/100%25_pure"'), `Bare % in URL not encoded: ${docRels}`);

    const md = await exportManuscriptMarkdown(tmpDir, m3.id);
    assert.ok(md.content.includes('First kept paragraph.') && md.content.includes('Second kept paragraph.') && md.content.includes('Third kept paragraph.'), 'Stray <!-- deleted text in Markdown');
    assert.ok(!md.content.includes('real private note') && !md.content.includes('hidden note'), 'Real comment leaked into Markdown after stray backtick');
  });

  await check('multiline comment closing mid-line, mid-line <!-- across headings/quotes, code --> inside comment, and strict URI encoding', async () => {
    const { manuscript: m4 } = await createManuscript(tmpDir, { title: 'Comment Boundaries', kind: 'essay' });
    const body = [
      '<!-- Old opening, cut.',
      '',
      'SECRET second old paragraph. --> The sentence that stays.',
      '',
      'Type <!-- once.',
      '## A heading',
      '- item one',
      'A --> B.',
      '',
      '> Type <!-- once.',
      '>',
      '> Kept quoted paragraph.',
      '>',
      '> A --> B.',
      '',
      'Text <!-- note',
      'use `-->` here',
      'secret --> more.',
      '',
      '<!-- multiline private',
      '',
      'second private para -->',
      '',
      'Links [h](https://example.com/a#b#c) and [p](https://example.com/?a=x|y[1]{2}).',
    ].join('\n');
    await saveManuscriptChapter(tmpDir, m4.id, 1, { title: 'Boundaries', text: body });

    const docx = await exportManuscriptDocx(tmpDir, m4.id, { preset: 'essay' });
    const { xmlText } = validateDocxPackage(docx.buffer);
    const docXml = xmlText.get('word/document.xml');
    const docRels = xmlText.get('word/_rels/document.xml.rels');

    assert.ok(!docXml.includes('Old opening') && !docXml.includes('SECRET'), 'Multiline block comment closing mid-line leaked private text');
    assert.ok(docXml.includes('The sentence that stays.'), 'Text after multiline comment closer was lost');
    assert.ok(docXml.includes('A heading') && docXml.includes('item one'), 'Mid-line stray <!-- deleted heading/list');
    assert.ok(docXml.includes('Kept quoted paragraph.'), 'Mid-line stray <!-- deleted quoted paragraph across >');
    assert.ok(!docXml.includes('secret') && docXml.includes('Text ') && docXml.includes('more.'), 'Code --> inside multiline comment leaked private text');
    assert.ok(!docXml.includes('multiline private') && !docXml.includes('second private para'), 'Block comment with blank line leaked');
    assert.ok(docRels.includes('Target="https://example.com/a#b%23c"'), `Extra # in fragment not encoded: ${docRels}`);
    assert.ok(docRels.includes('Target="https://example.com/?a=x%7Cy%5B1%5D%7B2%7D"'), `Invalid URI chars not encoded: ${docRels}`);

    const md = await exportManuscriptMarkdown(tmpDir, m4.id);
    assert.ok(!md.content.includes('SECRET') && md.content.includes('The sentence that stays.'), 'Multiline comment closing mid-line failed in Markdown');
    assert.ok(md.content.includes('Kept quoted paragraph.'), 'Stray <!-- deleted text in Markdown');
    assert.ok(!md.content.includes('secret') && !md.content.includes('second private para'), 'Private comments leaked in Markdown');
  });

  await check('no-words-lost: duplicate heading footnotes preserved in Word and export warnings for unreferenced footnotes and images', async () => {
    const { manuscript: m5 } = await createManuscript(tmpDir, { title: 'No Words Lost', kind: 'essay' });
    const body = [
      "# Don't Look[^1]",
      '',
      '<!--',
      '> PRIVATE quoted draft',
      '-->',
      '',
      'He typed <!-- by mistake.',
      '',
      'KEEPME paragraph.',
      '',
      'The pipeline is input --> output.',
      '',
      'See ![harbour sketch](harbour.png) here.',
      '',
      '[^1]: Heading note kept.',
      '',
      '[^orphan]: Unreferenced note.',
    ].join('\n');
    await saveManuscriptChapter(tmpDir, m5.id, 1, { title: "Don't Look", text: body });

    const docx = await exportManuscriptDocx(tmpDir, m5.id, { preset: 'essay' });
    const { xmlText } = validateDocxPackage(docx.buffer);
    const docXml = xmlText.get('word/document.xml');
    const fnXml = xmlText.get('word/footnotes.xml');

    assert.ok(!docXml.includes('PRIVATE'), 'Commented-out quote leaked in Word');
    assert.ok(docXml.includes('KEEPME paragraph.') && docXml.includes('input') && docXml.includes('output.'), 'Stray mid-line <!-- swallowed paragraph before arrow');
    assert.ok(fnXml && fnXml.includes('Heading note kept.'), 'Duplicate chapter heading footnote dropped in Word');
    assert.ok(Array.isArray(docx.warnings) && docx.warnings.some((w) => /never referenced/i.test(w)), `Missing unreferenced footnote warning: ${JSON.stringify(docx.warnings)}`);
    assert.ok(docx.warnings.some((w) => /image/i.test(w)), `Missing image alt-text warning: ${JSON.stringify(docx.warnings)}`);

    const md = await exportManuscriptMarkdown(tmpDir, m5.id);
    assert.ok(!md.content.includes('PRIVATE'), 'Commented-out quote leaked in Markdown');
    assert.ok(md.content.includes('KEEPME paragraph.'));
  });
  await check('A note referred to from inside a note is printed in it, with its citation, in Word, EPUB and PDF', async () => {
    const { manuscript: nm } = await createManuscript(tmpDir, { title: 'Notes On Notes', kind: 'essay' });
    await saveManuscriptChapter(tmpDir, nm.id, 1, {
      title: 'One',
      text: 'Said once.[^d]\n\n[^d]: Refers onward.[^e]\n\n[^e]: The onward note, see [@plato-phaedrus, 275a].[^f]\n\n[^f]: The last of them.',
    });
    const { parseMarkdown: parse } = await import('../server/export/markdown-ast.mjs');
    const folded = parse('A.[^a]\n\n[^a]: One.[^b]\n\n[^b]: Two, back to [^a] and [^b].').footnotes.get('a');
    assert.deepEqual(folded.folds, ['b'], 'a circle of notes ends');

    const word = await exportManuscriptDocx(tmpDir, nm.id, { preset: 'essay' });
    const book = await exportManuscriptEpub(tmpDir, nm.id, {});
    const print = await buildBook(tmpDir, nm.id, {});
    const inZip = (buffer, pick) => new AdmZip(buffer).getEntries().filter((e) => pick(e.entryName)).map((e) => e.getData().toString('utf8')).join('');
    for (const [kind, out, text] of [
      ['Word', word, inZip(word.buffer, (n) => n === 'word/footnotes.xml')],
      ['EPUB', book, inZip(book.buffer, (n) => n.endsWith('.xhtml'))],
      ['PDF', print, print.html],
    ]) {
      if (text !== undefined) {
        const plain = text.replace(/<[^>]+>/g, '').replace(/\u00AD/g, '');
        assert.ok(!/\[\^?[def]\]/.test(plain), kind + ' prints a label');
        for (const words of ['Refers onward.*', '* The onward note', '275a', '\u2020 The last of them.']) assert.ok(plain.includes(words), kind + ' lacks ' + words);
      }
      assert.ok(!(out.warnings || []).some((w) => w.includes('never referenced')), kind + ': ' + out.warnings);
    }
  });

  await check('Note marks go after the stop and the closing quote, and take nothing of yours apart', async () => {
    const { prepareManuscriptCitations } = await import('../server/export/scholar-citations.mjs');
    await fs.mkdir(safeResolve(tmpDir, 'scholar', 'sources'), { recursive: true });
    await atomicWriteJson(safeResolve(tmpDir, 'scholar', 'sources', 'plato-phaedrus.json'), { id: 'plato-phaedrus', type: 'book', title: 'Phaedrus', author: [{ family: 'Plato' }] });
    for (const [text, set] of [
      ['As @plato-phaedrus [275a]. Next.', 'As Plato.# Next.'],
      ['It ends.\n[@plato-phaedrus]: and more.', 'It ends.#: and more.'],
      ['A line\n[@plato-phaedrus]: and more.', 'A line:# and more.'],
      ['Heading\n===\n[@plato-phaedrus] starts.', 'Heading\n===\n# starts.'],
      ['Sub\n---\n[@plato-phaedrus] starts.', 'Sub\n---\n# starts.'],
      ['See [@plato-phaedrus]![a map](m.png).', 'See#![a map](m.png).'],
      ['It is "a drug [@plato-phaedrus]". Then.', 'It is "a drug".# Then.'],
      ['It is "a drug [@plato-phaedrus] [@plato-phaedrus]" and more.', 'It is "a drug"## and more.'],
      ["It is 'a drug [@plato-phaedrus]' and more.", "It is 'a drug'# and more."],
    ]) {
      const ms = { chapters: [{ n: 1, rawText: text }] };
      const plan = await prepareManuscriptCitations(tmpDir, ms, { citationStyle: 'chicago-note-bibliography' });
      const out = plan.chapterPlans.get(ms.chapters[0]).splicedMarkdown.replace(/\uE000AXCITE:\d+\uE001/g, '#');
      assert.equal(out, set, JSON.stringify(text));
    }

    // Inside a note of your own, the citation's stop goes only where your sentence goes on.
    for (const [after, goes] of [
      ['.', true], [', too.', true], [' and more.', true], ['<!-- ax-quote id="q" -->, too.', true], [' (my italics).', true],
      ['\u2014and more.', true], [' *passim*.', true], ['\n    and more.', true], [' Compare the rest.', false], ['\n\nand apart.', false], ['', false],
    ]) {
      const ms = { chapters: [{ n: 1, rawText: 'A.[^1]\n\n[^1]: See [@plato-phaedrus]' + after }] };
      const plan = await prepareManuscriptCitations(tmpDir, ms, { citationStyle: 'chicago-note-bibliography' });
      const [cite] = plan.chapterPlans.get(ms.chapters[0]).citationMap.values();
      assert.equal(cite.trimTrailingPeriod, goes, JSON.stringify(after));
    }
    for (const [after, goes] of [[' and more.', false], ['.', true]]) {
      const ms = { chapters: [{ n: 1, rawText: 'A.[^1]\n\n[^1]: See [@plato-phaedrus, Acme Inc.]' + after }] };
      const plan = await prepareManuscriptCitations(tmpDir, ms, { citationStyle: 'chicago-note-bibliography' });
      const [cite] = plan.chapterPlans.get(ms.chapters[0]).citationMap.values();
      assert.ok(cite.runs.map((r) => r.text).join('').endsWith('Inc.'));
      assert.equal(cite.trimTrailingPeriod, goes, 'after an abbreviation: ' + JSON.stringify(after));
    }
  });

  await check('a Word file holds the characters that were typed, and comes back as the same chapters', async () => {
    const { manuscript: ms } = await createManuscript(tmpDir, { title: 'As "typed"', kind: 'novel' });
    const one = '"Don\'t," she said -- and waited... \'Twas the \'90s.\n\n*"Wait"* -- **no**, <u>not "yet"</u>; ~~5--9~~ --- done.\n\n***\n\nA line "here"  \nand its second line...[^1]\n\n[^1]: The note\'s "own" words -- kept...';
    const two = '> A "quoted" line -- whole.\n\n1. "first"\n2. second...';
    await saveManuscriptChapter(tmpDir, ms.id, 1, { title: 'The "first" -- one...', text: one });
    await saveManuscriptChapter(tmpDir, ms.id, 2, { title: "Keeper's", text: two });
    const docx = await exportManuscriptDocx(tmpDir, ms.id, {});
    const xml = validateDocxPackage(docx.buffer).xmlText.get('word/document.xml');
    const said = xml.split('<w:body>')[1].replace(/<w:pPr>.*?<\/w:pPr>/g, '').replace(/<[^>]+>/g, '|').replace(/Chapter \d+ \u2014 /g, ''); // the dash in a chapter's label is the app's own
    assert.deepEqual(said.match(/.{0,30}[\u2018\u2019\u201C\u201D\u2013\u2014\u2026].{0,30}/g), null);
    const back = await importDraftBuffer(tmpDir, docx.buffer, docx.filename, { title: 'Back' });
    assert.deepEqual(back.chapters.map((c) => [c.title, c.text.trim()]), [['The "first" -- one...', one], ["Keeper's", two]]);

    const curlyH1 = [{ type: 'heading', level: 1, inlines: [{ type: 'text', text: 'The \u201Cfirst\u201D' }] }, { type: 'paragraph', inlines: [{ type: 'text', text: 'Body.' }] }];
    assert.equal(stripDuplicateChapterHeading(curlyH1, 'The "first"').blocks.length, 2, 'default smartTypography matches module default (false)');
    assert.equal(stripDuplicateChapterHeading(curlyH1, 'The "first"', true).blocks.length, 1, 'explicit smartTypography=true still matches smartened title');
    const exactH1 = [{ type: 'heading', level: 1, inlines: [{ type: 'text', text: 'The "first"' }] }, { type: 'paragraph', inlines: [{ type: 'text', text: 'Body.' }] }];
    assert.equal(stripDuplicateChapterHeading(exactH1, 'The "first"').blocks.length, 1, 'exact title still stripped under default');
  });

} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
