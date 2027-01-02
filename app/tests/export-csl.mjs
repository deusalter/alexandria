#!/usr/bin/env node
// Parity and custom CSL style test across Studio citations route, Word (.docx),
// EPUB 3 (.epub), Print PDF (.pdf + print HTML), Markdown (.md), and GET /api/export/options.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { saveCustomStyle } from '../server/scholar/styles.mjs';
import { parseCitations } from '../server/scholar/citations.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { buildBook, exportManuscriptPdf } from '../server/export/pdf.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { previewExport } from '../server/export/preview.mjs';
import { importDraftBuffer } from '../server/export/draft-import.mjs';

// Refers back to the note that gave the work in full: "(n 2)"
const BACK_CSL = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="note" version="1.0">
  <info><title>House Back</title><id>house-back</id></info>
  <citation>
    <layout suffix=".">
      <choose>
        <if position="subsequent">
          <group delimiter=" ">
            <names variable="author"><name form="short"/></names>
            <group prefix="(n " suffix=")"><text variable="first-reference-note-number"/></group>
            <text variable="locator"/>
          </group>
        </if>
        <else>
          <group delimiter=" ">
            <names variable="author"><name/></names>
            <text variable="title" font-style="italic"/>
            <text variable="locator"/>
          </group>
        </else>
      </choose>
    </layout>
  </citation>
</style>`;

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

function xmlToText(xml) {
  return String(xml || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#8288;/g, '')
    .replace(/\u00AD/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const CUSTOM_IN_TEXT_CSL = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info>
    <title>House Brackets</title>
    <id>http://example.org/styles/house-brackets</id>
  </info>
  <citation>
    <layout prefix="[" suffix="]" delimiter="; ">
      <group delimiter=" :: ">
        <names variable="author"><name form="short"/></names>
        <text variable="title"/>
        <text variable="locator"/>
      </group>
    </layout>
  </citation>
  <bibliography>
    <layout suffix=".">
      <group delimiter=" — ">
        <names variable="author"><name/></names>
        <text variable="title" font-style="italic"/>
        <text variable="publisher"/>
      </group>
    </layout>
  </bibliography>
</style>`;

const CUSTOM_NOTE_CSL = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="note" version="1.0">
  <info>
    <title>House Notes</title>
    <id>http://example.org/styles/house-notes</id>
  </info>
  <citation>
    <layout suffix=".">
      <group delimiter=", ">
        <names variable="author"><name/></names>
        <text variable="title" font-style="italic"/>
        <text variable="locator" prefix="loc. "/>
      </group>
    </layout>
  </citation>
  <bibliography>
    <layout suffix=".">
      <group delimiter=". ">
        <names variable="author"><name/></names>
        <text variable="title" font-style="italic"/>
        <text variable="publisher"/>
      </group>
    </layout>
  </bibliography>
</style>`;

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-export-csl-'));
const archiveDir = path.join(tmpRoot, 'archive');
let srv = null;

try {
  await ensureArchiveLayout(archiveDir);

  // Seed two CSL-JSON sources in <archive>/scholar/sources/
  await atomicWriteJson(safeResolve(archiveDir, 'scholar', 'sources', 'plato-phaedrus.json'), {
    id: 'plato-phaedrus',
    'citation-key': 'plato-phaedrus',
    type: 'book',
    title: 'Phaedrus',
    author: [{ family: 'Plato' }],
    publisher: 'Hackett',
    issued: { 'date-parts': [[1995]] },
  });
  await atomicWriteJson(safeResolve(archiveDir, 'scholar', 'sources', 'melville-moby-dick.json'), {
    id: 'melville-moby-dick',
    'citation-key': 'melville-moby-dick',
    type: 'book',
    title: 'Moby-Dick',
    author: [{ family: 'Melville', given: 'Herman' }],
    publisher: 'Harper & Brothers',
    issued: { 'date-parts': [[1851]] },
  });

  // Upload two user-added .csl files into <archive>/scholar/styles/
  await saveCustomStyle(archiveDir, { id: 'house-brackets', xml: CUSTOM_IN_TEXT_CSL });
  await saveCustomStyle(archiveDir, { id: 'house-notes', xml: CUSTOM_NOTE_CSL });

  // Seed a 2-chapter manuscript with manuscript.json `style: 'mla'`, mixing user footnotes and citations
  const { manuscript: ms } = await createManuscript(archiveDir, { title: 'On Memory', kind: 'essay' });
  await saveManuscriptChapter(archiveDir, ms.id, 1, {
    title: 'Writing',
    text: [
      'A personal aside[^1] opens the chapter.',
      '',
      'They remind themselves [@plato-phaedrus, 275a].',
      '',
      'Later the whale returns [@melville-moby-dick, 42].',
      '',
      '[^1]: Author note in chapter one.',
    ].join('\n'),
  });
  await saveManuscriptChapter(archiveDir, ms.id, 2, {
    title: 'Harbour',
    text: [
      'Chapter two opens with a user note[^1] and a second reference [@plato-phaedrus, 276a].',
      '',
      '[^1]: Author note in chapter two.',
    ].join('\n'),
  });

  const metaPath = safeResolve(archiveDir, 'manuscripts', ms.id, 'manuscript.json');
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
  meta.style = 'mla';
  await atomicWriteJson(metaPath, meta);

  srv = await startServer({ archiveDir, port: 0 });
  const baseUrl = `http://${srv.host}:${srv.port}`;
  const authHeaders = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };

  await check('GET /api/export/options lists user-added .csl styles across all four export formats', async () => {
    const res = await fetch(`${baseUrl}/api/export/options`, { headers: { 'X-Alexandria-Token': srv.token } });
    assert.equal(res.status, 200);
    const data = await res.json();
    for (const fmtId of ['docx', 'epub', 'pdf', 'markdown']) {
      const fmt = data.formats.find((f) => f.id === fmtId);
      const opt = fmt.options.find((o) => o.id === 'citationStyle');
      assert.ok(opt, `${fmtId} missing citationStyle option`);
      const choiceIds = opt.choices.map((c) => c.id);
      assert.ok(choiceIds.includes('house-brackets'), `${fmtId} missing house-brackets choice`);
      assert.ok(choiceIds.includes('house-notes'), `${fmtId} missing house-notes choice`);
    }
  });

  await check('Exporters default citationStyle to manuscript.json style when omitted or blank', async () => {
    // manuscript.json has `style: "mla"` -> must use MLA ("Works Cited" + "(Plato 275a)") when citationStyle is omitted
    const docxDefault = await exportManuscriptDocx(archiveDir, ms.id, { preset: 'essay' });
    const docxZip = new AdmZip(docxDefault.buffer);
    const docxText = xmlToText(docxZip.getEntry('word/document.xml').getData().toString('utf8'));
    assert.ok(docxText.includes('Works Cited'), `Expected MLA Works Cited heading by default: ${docxText}`);
    assert.ok(docxText.includes('themselves (Plato 275a).'), `Expected MLA in-text citation by default: ${docxText}`);

    // HTTP route with empty citationStyle: "" also honors manuscript.json style
    const httpRes = await fetch(`${baseUrl}/api/export/manuscript/${ms.id}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ format: 'epub', citationStyle: '' }),
    });
    assert.equal(httpRes.status, 200);
    const epubZip = new AdmZip(Buffer.from(await httpRes.arrayBuffer()));
    const bibText = xmlToText(epubZip.getEntry('OEBPS/bibliography.xhtml').getData().toString('utf8'));
    assert.ok(bibText.includes('Works Cited'), `EPUB HTTP default did not honor manuscript.json MLA style: ${bibText}`);
  });

  const BUILTIN_STYLES = [
    { id: 'chicago-note-bibliography', heading: 'Bibliography', isNote: true },
    { id: 'chicago-author-date', heading: 'References', isNote: false },
    { id: 'mla', heading: 'Works Cited', isNote: false },
    { id: 'apa', heading: 'References', isNote: false },
    { id: 'house-brackets', heading: 'References', isNote: false },
    { id: 'house-notes', heading: 'Bibliography', isNote: true },
  ];

  await check('Studio route and Word, EPUB, Print PDF HTML, and Markdown produce identical citation and works text in all 4 built-in + 2 custom CSL styles', async () => {
    for (const st of BUILTIN_STYLES) {
      const studioRes = await fetch(`${baseUrl}/api/manuscripts/${ms.id}/citations`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ style: st.id }),
      });
      assert.equal(studioRes.status, 200, `Studio route failed for ${st.id}`);
      const studio = await studioRes.json();
      assert.ok(Array.isArray(studio.works) && studio.works.length === 2, `Expected 2 works for ${st.id}`);

      const studioCh1Cites = studio.chapters['01'] || [];
      const studioCh2Cites = studio.chapters['02'] || [];
      assert.equal(studioCh1Cites.length, 2);
      assert.equal(studioCh2Cites.length, 1);

      const expectedCiteStrings = st.isNote
        ? [...studioCh1Cites, ...studioCh2Cites].map((c) => c.note)
        : [...studioCh1Cites, ...studioCh2Cites].map((c) => c.text);
      const expectedWorksStrings = studio.works.map((w) => w.text);

      // 1. Word (.docx)
      const docx = await exportManuscriptDocx(archiveDir, ms.id, { preset: 'essay', citationStyle: st.id });
      const docxZip = new AdmZip(docx.buffer);
      const docXml = docxZip.getEntry('word/document.xml').getData().toString('utf8');
      const fnXml = docxZip.getEntry('word/footnotes.xml').getData().toString('utf8');
      const settingsXml = docxZip.getEntry('word/settings.xml').getData().toString('utf8');
      const docText = xmlToText(docXml);
      const fnText = xmlToText(fnXml);

      assert.ok(settingsXml.includes('<w:numRestart w:val="continuous"/>') && !docXml.includes('eachSect'), 'The notes of an essay are numbered through');
      assert.ok(docText.includes(st.heading), `DOCX (${st.id}) missing heading "${st.heading}"`);
      for (const wText of expectedWorksStrings) {
        assert.ok(docText.includes(wText), `DOCX (${st.id}) works mismatch: missing "${wText}"`);
      }
      for (const cText of expectedCiteStrings) {
        const hay = st.isNote ? fnText : docText;
        assert.ok(hay.includes(cText), `DOCX (${st.id}) citation mismatch: missing "${cText}" in "${hay}"`);
      }

      if (st.isNote) {
        // Pandoc placement: `themselves.` directly followed by footnoteReference with no space before it
        assert.ok(
          /themselves\.<\/w:t><\/w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"\/><\/w:rPr><w:footnoteReference/.test(docXml),
          `DOCX (${st.id}) note mark must follow period without space`
        );
      } else {
        assert.ok(
          docText.includes(`themselves ${studioCh1Cites[0].text}.`),
          `DOCX (${st.id}) in-text citation must keep space and precede full stop: ${docText}`
        );
      }

      // 2. EPUB 3 (.epub)
      const epub = await exportManuscriptEpub(archiveDir, ms.id, { citationStyle: st.id });
      const epubZip = new AdmZip(epub.buffer);
      const epubCh1Xml = epubZip.getEntry('OEBPS/ch001.xhtml').getData().toString('utf8');
      const epubCh2Xml = epubZip.getEntry('OEBPS/ch002.xhtml').getData().toString('utf8');
      const epubBibText = xmlToText(epubZip.getEntry('OEBPS/bibliography.xhtml').getData().toString('utf8'));
      const epubAllText = `${xmlToText(epubCh1Xml)} ${xmlToText(epubCh2Xml)}`;

      assert.ok(epubBibText.includes(st.heading), `EPUB (${st.id}) missing heading "${st.heading}"`);
      for (const wText of expectedWorksStrings) {
        assert.ok(epubBibText.includes(wText), `EPUB (${st.id}) works mismatch: missing "${wText}"`);
      }
      for (const cText of expectedCiteStrings) {
        assert.ok(epubAllText.includes(cText), `EPUB (${st.id}) citation mismatch: missing "${cText}"`);
      }

      if (st.isNote) {
        // An essay's notes are numbered through: ch1 has 1 (user), 2 (plato), 3 (melville); ch2 goes on with 4 (user), 5 (plato)
        assert.ok(epubCh1Xml.includes('themselves.<sup class="fn-mark"><a class="noteref" epub:type="noteref" role="doc-noteref" id="fnref-2" href="#fn-2">2</a></sup>'), `EPUB (${st.id}) ch1 Pandoc placement / unified #2 failed: ${epubCh1Xml}`);
        assert.ok(epubCh1Xml.includes('id="fnref-3"'), `EPUB (${st.id}) ch1 missing unified #3`);
        assert.ok(epubCh2Xml.includes('id="fnref-4"') && epubCh2Xml.includes('id="fnref-5"') && !epubCh2Xml.includes('id="fnref-1"'), `EPUB (${st.id}) ch2 did not go on with 4 and 5`);
      } else {
        assert.ok(xmlToText(epubCh1Xml).includes(`themselves ${studioCh1Cites[0].text}.`), `EPUB (${st.id}) in-text placement mismatch`);
      }

      // 3. Print PDF HTML (exact HTML fed to Chromium, with hyphenation off for exact string matching)
      const printBuilt = await buildBook(archiveDir, ms.id, {
        citationStyle: st.id,
        hyphenate: false,
        includeHalfTitle: false,
      });
      const printText = xmlToText(printBuilt.html);
      assert.ok(printText.includes(st.heading), `PDF HTML (${st.id}) missing heading "${st.heading}"`);
      for (const wText of expectedWorksStrings) {
        assert.ok(printText.includes(wText), `PDF HTML (${st.id}) works mismatch: missing "${wText}"`);
      }
      for (const cText of expectedCiteStrings) {
        assert.ok(printText.includes(cText), `PDF HTML (${st.id}) citation mismatch: missing "${cText}"`);
      }
      if (st.isNote) {
        assert.ok(printBuilt.html.includes('themselves.&#8288;<sup class="fn-ref" data-fn-id="fn-2">2</sup>'), `PDF HTML (${st.id}) Pandoc note placement / unified #2 failed`);
      } else {
        assert.ok(printText.includes(`themselves ${studioCh1Cites[0].text}.`), `PDF HTML (${st.id}) in-text placement mismatch`);
      }

      // 4. Markdown (.md)
      const md = await exportManuscriptMarkdown(archiveDir, ms.id, { citationStyle: st.id, layout: 'single' });
      assert.ok(md.content.includes(`## ${st.heading}`), `Markdown (${st.id}) missing heading "## ${st.heading}"`);
      const mdPlain = md.content.replace(/[*_`]/g, '');
      for (const wText of expectedWorksStrings) {
        assert.ok(mdPlain.includes(wText), `Markdown (${st.id}) works mismatch: missing "${wText}"`);
      }
    }
  });

  await check('Real Print PDF export renders cleanly with a user-added custom .csl style', async () => {
    const pdfRes = await exportManuscriptPdf(archiveDir, ms.id, {
      citationStyle: 'house-notes',
      includeHalfTitle: false,
    });
    assert.ok(pdfRes.buffer.subarray(0, 5).toString('latin1') === '%PDF-');
    assert.ok(pdfRes.pageCount >= 1);
    assert.equal(pdfRes.footnoteCount, 5, 'Expected 3 notes in ch1 + 2 notes in ch2 = 5 total footnotes');

    // Notes begin again at 1 in each chapter, and run through an essay whose parts share the page
    for (const [options, want] of [[{ preset: 'essay' }, [1, 2, 3, 4, 5]], [{ preset: 'essay', pageBreakChapters: true }, [1, 2, 3, 1, 2]], [{ preset: 'manuscript' }, [1, 2, 3, 1, 2]]]) {
      const { html } = await previewExport(archiveDir, ms.id, 'docx', { ...options, citationStyle: 'house-notes' });
      const fnNums = [...html.matchAll(/data-fn-id="\d+">(\d+)<\/span>/g)].map((m) => Number(m[1]));
      assert.deepEqual(fnNums, want, `${JSON.stringify(options)}: got ${JSON.stringify(fnNums)}`);
    }
  });

  await check('Note marks look past <!-- ax-quote --> markers and drop preceding line-break space across all formats', async () => {
    const { manuscript: qMs } = await createManuscript(archiveDir, {
      title: 'Quoted Marks',
      kind: 'essay',
      byline: 'A. Writer',
    });
    await saveManuscriptChapter(archiveDir, qMs.id, 1, {
      title: 'Quotes',
      text: 'Marked "bravo" [@plato-phaedrus, 2]<!-- ax-quote id="q-1" book="b1" -->. And on.\n\n> Long words\n> [@plato-phaedrus, 3]<!-- ax-quote id="q-2" book="b1" -->\n',
    });

    const styleOpts = { citationStyle: 'chicago-note-bibliography', preset: 'essay' };

    // Word
    const qDocx = await exportManuscriptDocx(archiveDir, qMs.id, { ...styleOpts, smartTypography: true });
    const qDocXml = new AdmZip(qDocx.buffer).getEntry('word/document.xml').getData().toString('utf8');
    assert.ok(
      /bravo\u201D\.<\/w:t><\/w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"\/><\/w:rPr><w:footnoteReference/.test(qDocXml),
      `DOCX must move full stop before note mark past ax-quote comment: ${qDocXml}`
    );
    assert.ok(
      /Long words<\/w:t><\/w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"\/><\/w:rPr><w:footnoteReference/.test(qDocXml),
      `DOCX must drop line-break space before blockquote note mark: ${qDocXml}`
    );
    assert.ok(!qDocXml.includes('ax-quote'), 'DOCX must strip ax-quote comments');

    // EPUB 3
    const qEpub = await exportManuscriptEpub(archiveDir, qMs.id, styleOpts);
    const qEpubCh1 = new AdmZip(qEpub.buffer).getEntry('OEBPS/ch001.xhtml').getData().toString('utf8');
    assert.ok(
      qEpubCh1.includes('bravo\u201D.<sup class="fn-mark"><a class="noteref" epub:type="noteref" role="doc-noteref" id="fnref-1" href="#fn-1">1</a></sup> And on.'),
      `EPUB must move full stop before note mark past ax-quote comment: ${qEpubCh1}`
    );
    assert.ok(
      qEpubCh1.includes('Long words<sup class="fn-mark"><a class="noteref" epub:type="noteref" role="doc-noteref" id="fnref-2" href="#fn-2">2</a></sup>'),
      `EPUB must drop line-break space before blockquote note mark: ${qEpubCh1}`
    );
    assert.ok(!qEpubCh1.includes('ax-quote'), 'EPUB must strip ax-quote comments');

    // Print PDF HTML
    const qPdf = await buildBook(archiveDir, qMs.id, { ...styleOpts, hyphenate: false, includeHalfTitle: false, smallCapsLeadIn: false });
    assert.ok(
      qPdf.html.includes('bravo\u201D.&#8288;<sup class="fn-ref" data-fn-id="fn-1">1</sup> And on.'),
      `PDF HTML must move full stop before note mark past ax-quote comment`
    );
    assert.ok(
      qPdf.html.includes('Long words&#8288;<sup class="fn-ref" data-fn-id="fn-2">2</sup>'),
      `PDF HTML must drop line-break space before blockquote note mark`
    );
    assert.ok(!qPdf.html.includes('ax-quote'), 'PDF HTML must strip ax-quote comments');

    // Markdown export (single and chapters) strips ax-quote tracking comments by default,
    // and keeps them only when preserveQuoteMarkers: true is requested for re-import.
    const qMdSingle = await exportManuscriptMarkdown(archiveDir, qMs.id, { layout: 'single' });
    assert.ok(!qMdSingle.content.includes('ax-quote'), `Single Markdown export leaked ax-quote comment: ${qMdSingle.content}`);
    assert.ok(qMdSingle.content.includes('Marked "bravo" [@plato-phaedrus, 2]. And on.'), 'Single Markdown export kept prose intact');
    const qMdChapters = await exportManuscriptMarkdown(archiveDir, qMs.id, { layout: 'chapters' });
    const chFile = Object.entries(qMdChapters.files).find(([k]) => k.endsWith('.md') && k !== 'README.md' && k !== 'bibliography.md')?.[1] || '';
    assert.ok(!chFile.includes('ax-quote'), `Chapters Markdown export leaked ax-quote comment: ${chFile}`);
    const qMdKeep = await exportManuscriptMarkdown(archiveDir, qMs.id, { layout: 'single', preserveQuoteMarkers: true });
    assert.ok(qMdKeep.content.includes('<!-- ax-quote id="q-1"'), 'preserveQuoteMarkers keeps ax-quote comments for re-import');
    const qMdPreviewDefault = await previewExport(archiveDir, qMs.id, 'markdown', {});
    assert.ok(!qMdPreviewDefault.html.includes('ax-quote'), 'Default Markdown preview must strip ax-quote comments');
    const qMdPreviewKeep = await previewExport(archiveDir, qMs.id, 'markdown', { preserveQuoteMarkers: true });
    assert.ok(qMdPreviewKeep.html.includes('ax-quote'), 'Markdown preview with preserveQuoteMarkers: true must show ax-quote comments');
  });

  await check('A footnote referred to twice is one note with one number in Word, EPUB and PDF, and comes back from Word as one', async () => {
    await saveCustomStyle(archiveDir, { id: 'house-back', xml: BACK_CSL });
    const { manuscript } = await createManuscript(archiveDir, { title: 'Said Twice', kind: 'essay' });
    const one = 'First[^a] and again.[^a] Then [@melville-moby-dick, 5]. *Once more,[^a]* and [@melville-moby-dick, 7].\n\n[^a]: Mine alone.', two = 'Other[^a] words.[^b] And these.[^a] Last [@melville-moby-dick, 9].\n\n[^a]: Another one.\n\n[^b]: And one more.';
    await saveManuscriptChapter(archiveDir, manuscript.id, 1, { title: 'One', text: one });
    await saveManuscriptChapter(archiveDir, manuscript.id, 2, { title: 'Two', text: two });
    const how = { preset: 'essay', citationStyle: 'house-back' };

    const docx = await exportManuscriptDocx(archiveDir, manuscript.id, how);
    const zip = new AdmZip(docx.buffer), doc = zip.readAsText('word/document.xml'), notes = zip.readAsText('word/footnotes.xml');
    assert.equal(docx.footnoteCount, 6);
    assert.equal(notes.split('Mine alone.').length, 2, 'printed once');
    assert.match(notes.replace(/<[^>]+>/g, ''), /Melville \(n 2\) 7[\s\S]*Melville \(n 2\) 9/, 'an essay points back over its parts');
    // Every later place is a cross-reference to a mark around the first, with its number
    const marks = [...doc.matchAll(/<w:bookmarkStart w:id="\d+" w:name="(\w+)"\/><w:r>(?:(?!<\/w:r>).)*<w:footnoteReference w:id="(\d+)"\/><\/w:r><w:bookmarkEnd/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(marks, [['_RefNote1', '1'], ['_RefNote4', '4']]);
    const again = [...doc.matchAll(/ NOTEREF (\w+) .*?<w:t>(\d+)<\/w:t>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(again, [['_RefNote1', '1'], ['_RefNote1', '1'], ['_RefNote4', '4']]);
    assert.match((await previewExport(archiveDir, manuscript.id, 'docx', how)).html.replace(/<[^>]+>/g, ''), /First1 and again\.1 Then/);

    const epub = new AdmZip((await exportManuscriptEpub(archiveDir, manuscript.id, how)).buffer);
    const pagesOf = (zip) => zip.getEntries().filter((e) => /ch\d+\.xhtml$/.test(e.entryName)).map((e) => e.getData().toString('utf8')), pages = pagesOf(epub), page = pages.find((x) => x.includes('Mine alone.')), refs = (x) => [...x.matchAll(/class="noteref"[^>]*href="#fn-(\d+)">(\d+)</g)].map((m) => m[1] + m[2]);
    assert.equal(page.split('Mine alone.').length, 2);
    assert.deepEqual(refs(page), ['11', '11', '22', '11', '33']);
    assert.deepEqual(refs(pages.find((x) => x.includes('Another one.'))), ['44', '55', '44', '66']);
    assert.match(pages.join(' ').replace(/<[^>]+>/g, ''), /Melville \(n 2\) 9/);
    const ids = [...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'no id twice');

    const setIn = { ...how, hyphenate: false, includeHalfTitle: false, smallCapsLeadIn: false }, printed = (html) => [...html.matchAll(/<sup class="fn-ref"([^>]*)>(\d+)</g)].map((m) => m[2] + (m[1] ? '' : ' again'));
    const print = (await buildBook(archiveDir, manuscript.id, setIn)).html;
    assert.equal(print.split('Mine alone.').length, 2);
    assert.deepEqual(printed(print), ['1', '1 again', '2', '1 again', '3', '4', '5', '4 again', '6']);
    assert.match(print.replace(/<[^>]+>/g, ''), /Melville \(n 2\) 9/);

    // A book begins again in each chapter, and there a work is given in full again
    const { manuscript: book } = await createManuscript(archiveDir, { title: 'Said Twice, at Length', kind: 'novel' });
    for (const [n, text] of [[1, one], [2, two]]) await saveManuscriptChapter(archiveDir, book.id, n, { title: 'Chapter ' + n, text });
    const word = new AdmZip((await exportManuscriptDocx(archiveDir, book.id, { ...how, preset: 'manuscript' })).buffer);
    assert.deepEqual([...word.readAsText('word/document.xml').matchAll(/ NOTEREF (\w+) .*?<w:t>(\d+)<\/w:t>/g)].map((m) => [m[1], m[2]]), [['_RefNote1', '1'], ['_RefNote1', '1'], ['_RefNote4', '1']]);
    const second = pagesOf(new AdmZip((await exportManuscriptEpub(archiveDir, book.id, how)).buffer)).find((x) => x.includes('Another one.'));
    assert.deepEqual(refs(second), ['11', '22', '11', '33']);
    const asBook = (await buildBook(archiveDir, book.id, setIn)).html;
    assert.deepEqual(printed(asBook), ['1', '1 again', '2', '1 again', '3', '1', '2', '1 again', '3']);
    for (const x of [word.readAsText('word/footnotes.xml'), second, asBook]) assert.ok(!/\(n \d+\) 9/.test(x.replace(/<[^>]+>/g, '')), 'no number of another chapter');

    // Brought back in, also as another program writes the same: in one field, and with quotation marks
    const simple = doc.replace(/<w:r>(?:(?!<\/w:r>).)*fldCharType="begin"\/><\/w:r>.*?NOTEREF (\w+) .*?fldCharType="end"\/><\/w:r>/g, '<w:fldSimple w:instr=" NOTEREF &quot;$1&quot; \\h \\f "><w:r><w:t>1</w:t></w:r></w:fldSimple>');
    assert.equal(simple.split('fldSimple w:instr').length, 4);
    zip.updateFile('word/document.xml', Buffer.from(simple));
    for (const buffer of [docx.buffer, zip.toBuffer()]) {
      const { chapters } = await importDraftBuffer(archiveDir, buffer, 'said.docx'), all = chapters.map((c) => c.text).join('\n');
      assert.match(all, /First\[\^1\] and again\.\[\^1\] Then/);
      assert.match(all, /Other\[\^1\] words\.\[\^2\] And these\.\[\^1\]/);
      assert.equal(all.split('Mine alone.').length, 2);
    }

    // "See note 1 above" is a sentence with a number in it, and stays one
    const field = (what, said) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> NOTEREF _RefNote1 ${what} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${said}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
    const text = (t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`, last = doc.lastIndexOf('<w:sectPr');
    zip.updateFile('word/document.xml', Buffer.from(`${doc.slice(0, last)}<w:p>${text('See note ')}${field('\\h', '1')}${text(', or note ')}${field('\\p \\h', '1 above')}${text(', or ')}<w:fldSimple w:instr=" NOTEREF _RefNote1 \\h "><w:r><w:t>1</w:t></w:r></w:fldSimple>${text('.')}</w:p>${doc.slice(last)}`));
    assert.match((await importDraftBuffer(archiveDir, zip.toBuffer(), 'said.docx')).chapters.map((c) => c.text).join('\n'), /See note 1, or note 1 above, or 1\./);
  });

  await check('A style that points back names the number that is printed, after a footnote in a footnote and a citation nobody can resolve', async () => {
    const said = async (texts) => {
      const { manuscript: ms } = await createManuscript(archiveDir, { title: 'Pointing Back', kind: 'essay' }), how = { preset: 'essay', citationStyle: 'house-back' };
      for (const [i, text] of texts.entries()) await saveManuscriptChapter(archiveDir, ms.id, i + 1, { title: 'Part ' + (i + 1), text });
      const plain = (x) => x.replace(/<[^>]+>/g, ''), epub = new AdmZip((await exportManuscriptEpub(archiveDir, ms.id, how)).buffer);
      return [plain(new AdmZip((await exportManuscriptDocx(archiveDir, ms.id, how)).buffer).readAsText('word/footnotes.xml')), epub.getEntries().filter((e) => /ch\d+\.xhtml$/.test(e.entryName)).map((e) => plain(e.getData().toString('utf8'))).join(' '), plain((await buildBook(archiveDir, ms.id, { ...how, hyphenate: false })).html)].map((x) => [...x.matchAll(/(\w+) \(n (\d+)\) \d/g)].map((m) => m[1] + ' ' + m[2]));
    };
    for (const got of await said(['Body[^a] then [@melville-moby-dick, 5].\n\n[^a]: Outer.[^b]\n\n[^b]: Inner [@plato-phaedrus, 1].', 'Second [@melville-moby-dick, 9] and [@plato-phaedrus, 2].'])) assert.deepEqual(got, ['Melville 2', 'Plato 1']);
    for (const got of await said(['Bad [@nobody] then [@melville-moby-dick, 5] then [@melville-moby-dick, 7].', 'Next [@plato-phaedrus, 1] and [@melville-moby-dick, 9].', 'Back [@plato-phaedrus, 2].'])) assert.deepEqual(got, ['Melville 1', 'Melville 1', 'Plato 3']);
  });

  await check('All three formats and every style keep every citation across body, short footnotes, and long multi-paragraph footnotes with exact reference count', async () => {
    const { manuscript: dfMs } = await createManuscript(archiveDir, {
      title: 'Discursive Notes',
      kind: 'essay',
      byline: 'A. Writer',
    });
    const longFootFiller = 'The archival ledger records the same sequence of revisions across three surviving witnesses, each preserving the marginalia of an earlier hand without erasing the original wording. '.repeat(8).trim();
    const ch1Text = [
      'Opening body claim [@plato-phaedrus, 101]. Also see the work as a whole [@melville-moby-dick].',
      '',
      'A short discursive note follows.[^fn1] A second, long multi-paragraph footnote examines the manuscript tradition in detail.[^fnlong]',
      '',
      '[^fn1]: For the dialogue on writing, see [@plato-phaedrus, 102], who contrasts memory and reminders; see [@plato-phaedrus, 103] for more, and @melville-moby-dick [104] says so.',
      '',
      `[^fnlong]: First paragraph of the long note cites [@plato-phaedrus, 105], then elaborates. ${longFootFiller}`,
      '',
      '    > A quoted passage inside the long footnote itself carries a citation [@melville-moby-dick, 106].',
      '',
      `    Third paragraph concludes the long note (see [@plato-phaedrus, 107]). ${longFootFiller}`,
    ].join('\n');
    const ch2Text = [
      'Second chapter body claim [@melville-moby-dick, 201].',
      '',
      'Chapter two discursive note follows.[^fn2]',
      '',
      '[^fn2]: As noted earlier (see [@melville-moby-dick, 202]), the sea persisted; compare [@plato-phaedrus, 203].',
    ].join('\n');

    await saveManuscriptChapter(archiveDir, dfMs.id, 1, { title: 'First Chapter', text: ch1Text });
    await saveManuscriptChapter(archiveDir, dfMs.id, 2, { title: 'Second Chapter', text: ch2Text });

    // Dynamically parse every citation cluster from the draft so nothing added to the draft can be missed
    const knownKeys = new Set(['plato-phaedrus', 'melville-moby-dick']);
    const draftClusters = [
      ...parseCitations(ch1Text, { knownKeys }),
      ...parseCitations(ch2Text, { knownKeys }),
    ];
    const draftItems = draftClusters.flatMap((cl) => cl.items);
    const draftLocators = draftItems.map((it) => it.locator).filter(Boolean);
    assert.equal(draftItems.length, 11, `Expected 11 total draft citations (10 with locators + 1 locator-less), got ${draftItems.length}`);
    assert.equal(draftLocators.length, 10, `Expected 10 located citations, got ${draftLocators.length}`);

    const countFound = (haystack) => draftLocators.filter((loc) => new RegExp(`\\b${loc}\\b`).test(haystack));
    const stylesToCheck = ['chicago-note-bibliography', 'chicago-author-date', 'mla', 'apa', 'house-brackets', 'house-notes'];

    for (const style of stylesToCheck) {
      // 1. Word (.docx): body + footnotes combined must contain every draft citation (located and locator-less)
      const docx = await exportManuscriptDocx(archiveDir, dfMs.id, { preset: 'essay', citationStyle: style });
      const docxZip = new AdmZip(docx.buffer);
      const docPlain = docxZip.getEntry('word/document.xml').getData().toString('utf8').replace(/<[^>]+>/g, '');
      const fnPlain = docxZip.getEntry('word/footnotes.xml').getData().toString('utf8').replace(/<[^>]+>/g, '');
      const docxAll = `${docPlain}\n${fnPlain}`;
      assert.equal(countFound(docxAll).length, draftLocators.length, `DOCX (${style}) lost located citations: found ${JSON.stringify(countFound(docxAll))} of ${JSON.stringify(draftLocators)}; footnotes=${fnPlain}`);
      assert.ok(!docxAll.includes('[@'), `DOCX (${style}) left raw citation key`);

      // 2. EPUB 3: all chapter XHTML files combined must contain every draft citation
      const epub = await exportManuscriptEpub(archiveDir, dfMs.id, { citationStyle: style });
      const epubZip = new AdmZip(epub.buffer);
      const epubAll = epubZip.getEntries()
        .filter((e) => /^OEBPS\/ch\d+\.xhtml$/i.test(e.entryName))
        .map((e) => e.getData().toString('utf8').replace(/<[^>]+>/g, ''))
        .join('\n');
      assert.equal(countFound(epubAll).length, draftLocators.length, `EPUB (${style}) lost located citations: found ${JSON.stringify(countFound(epubAll))} of ${JSON.stringify(draftLocators)}`);
      assert.ok(!epubAll.includes('[@'), `EPUB (${style}) left raw citation key`);

      // 3. Print PDF HTML: full book HTML must contain every draft citation
      const pdfBook = await buildBook(archiveDir, dfMs.id, { citationStyle: style, hyphenate: false, includeHalfTitle: false, smallCapsLeadIn: false });
      const pdfPlain = pdfBook.html.replace(/<[^>]+>/g, '');
      assert.equal(countFound(pdfPlain).length, draftLocators.length, `PDF HTML (${style}) lost located citations: found ${JSON.stringify(countFound(pdfPlain))} of ${JSON.stringify(draftLocators)}`);
      assert.ok(!pdfPlain.includes('[@'), `PDF HTML (${style}) left raw citation key`);

      if (style === 'chicago-note-bibliography' || style === 'house-notes') {
        assert.equal(docx.footnoteCount, 6, `DOCX (${style}) expected 6 total footnotes (including locator-less body cite), got ${docx.footnoteCount}`);
        for (const [fmt, text] of [['DOCX', fnPlain], ['EPUB', epubAll], ['PDF', pdfPlain]]) {
          assert.ok(!text.includes('102.,'), `${fmt} (${style}) stray period before comma: ${text}`);
          assert.ok(!text.includes('103. for'), `${fmt} (${style}) stray period before mid-sentence word: ${text}`);
          assert.ok(!text.includes('104. says'), `${fmt} (${style}) stray period before verb: ${text}`);
          assert.ok(!text.includes('105.,'), `${fmt} (${style}) stray period before comma in long note: ${text}`);
          assert.ok(!text.includes('107.)'), `${fmt} (${style}) stray period before closing paren in long note: ${text}`);
          assert.ok(!text.includes('202.)'), `${fmt} (${style}) stray period before closing paren: ${text}`);
          assert.ok(!text.includes('203..'), `${fmt} (${style}) double period: ${text}`);
        }
      } else {
        assert.ok(/Melville|Moby-Dick/.test(docPlain.split('Second Chapter')[0]), `DOCX (${style}) dropped locator-less body citation`);
      }
    }
  });
} finally {
  if (srv) await srv.close().catch(() => {});
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
