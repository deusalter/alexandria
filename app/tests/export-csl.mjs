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
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { buildBook, exportManuscriptPdf } from '../server/export/pdf.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { previewExport } from '../server/export/preview.mjs';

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

      assert.ok(settingsXml.includes('<w:numRestart w:val="eachSect"/>'), 'Word must restart footnotes per chapter section');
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
        // Unified per-chapter numbering: ch1 has 1 (user), 2 (plato), 3 (melville); ch2 restarts at 1 (user), 2 (plato)
        assert.ok(epubCh1Xml.includes('themselves.<sup class="fn-mark"><a class="noteref" epub:type="noteref" role="doc-noteref" id="fnref-2" href="#fn-2">2</a></sup>'), `EPUB (${st.id}) ch1 Pandoc placement / unified #2 failed: ${epubCh1Xml}`);
        assert.ok(epubCh1Xml.includes('id="fnref-3"'), `EPUB (${st.id}) ch1 missing unified #3`);
        assert.ok(epubCh2Xml.includes('id="fnref-1"') && epubCh2Xml.includes('id="fnref-2"') && !epubCh2Xml.includes('id="fnref-3"'), `EPUB (${st.id}) ch2 did not restart at 1..2`);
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
      rectoChapters: false,
    });
    assert.ok(pdfRes.buffer.subarray(0, 5).toString('latin1') === '%PDF-');
    assert.ok(pdfRes.pageCount >= 2);
    assert.equal(pdfRes.footnoteCount, 5, 'Expected 3 notes in ch1 + 2 notes in ch2 = 5 total footnotes');

    // Word preview restarts footnote numbering at 1 per chapter section
    const wordPre = await previewExport(archiveDir, ms.id, 'docx', { preset: 'essay', citationStyle: 'house-notes' });
    const fnNums = [...wordPre.html.matchAll(/data-fn-id="\d+">(\d+)<\/span>/g)].map((m) => Number(m[1]));
    assert.deepEqual(fnNums, [1, 2, 3, 1, 2], `Word preview must restart footnotes per chapter: got ${JSON.stringify(fnNums)}`);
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
    const qDocx = await exportManuscriptDocx(archiveDir, qMs.id, styleOpts);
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
  });
} finally {
  if (srv) await srv.close().catch(() => {});
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
