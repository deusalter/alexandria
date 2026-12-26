#!/usr/bin/env node
// The notes of each chapter of a novel begin at 1 in Word and in LibreOffice, and nothing is seen of what makes them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';
import { previewExport } from '../server/export/preview.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log(`FAIL ${name} — ${String(e.message).replace(/\s+/g, ' ').slice(0, 900)}`); } };
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-notes-numbered-'));

try {
  await ensureArchiveLayout(root);
  const make = async (kind, notes) => {
    const { manuscript: ms } = await createManuscript(root, { title: 'Numbers', kind });
    for (let n = 1; n <= 3; n++) await saveManuscriptChapter(root, ms.id, n, { title: 'Chapter ' + n, text: notes ? 'One.[^a] Two.[^b]\n\n[^a]: First.\n\n[^b]: Second.' : 'One.' });
    return ms.id;
  };
  const id = await make('novel', true), ends = await exportManuscriptDocx(root, id), open = await exportManuscriptDocx(root, id, { includeEndMark: false });
  const body = (made) => new AdmZip(made.buffer).getEntry('word/document.xml').getData().toString('utf8');
  const sections = (xml) => [...xml.matchAll(/<w:sectPr>[\s\S]*?<\/w:sectPr>/g)].map((m) => ({ restarts: m[0].includes('eachSect'), from: +(/numStart w:val="(\d+)"/.exec(m[0])?.[1] || 1), at: m.index }));

  await check('every section with notes begins them at 1, and the number changes after the last note', () => {
    for (const xml of [body(ends), body(open)]) {
      const all = sections(xml).filter((s) => s.restarts), lastNote = xml.lastIndexOf('<w:footnoteReference');
      assert.ok(all.filter((s) => s.at < lastNote).length === 2 && all.every((s) => s.from === 1 || s.at > lastNote));
      assert.deepEqual(all.map((s) => s.from), [1, 1, 1, 2, 1]);
      assert.match(xml, /<\/w:p>\s*<w:sectPr>(?:(?!<w:p>)[\s\S])*<\/w:body>/); assert.ok(!/<w:sectPr>(?:(?!<\/w:sectPr>)[\s\S])*<\/w:sectPr><\/w:pPr><\/w:p>\s*<w:sectPr>/.test(xml), 'Word wants words, or an empty line, in the last section');
    }
  });
  await check('what ends a section has no height, and stands in no chapter that has no need of it', async () => {
    const empty = [...body(ends).matchAll(/<w:p>(?:(?!<\/w:p>)[\s\S])*headerReference(?:(?!<\/w:p>)[\s\S])*<\/w:p>/g)].map((m) => m[0]); assert.equal(empty.length, 4);
    for (const p of empty) assert.match(p, /<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"\/>/);
    assert.equal(sections(body(await exportManuscriptDocx(root, await make('novel', false)))).filter((s) => s.restarts).length, 3, 'without notes');
    assert.equal(sections(body(await exportManuscriptDocx(root, await make('essay', true)))).length, 1, 'an essay is one section');
  });
  await check('nothing of it comes back with the draft, and what you see before you export has no more pages', async () => {
    for (const made of [ends, open]) assert.deepEqual((await parseDraftBuffer(made.buffer, 'n.docx')).chapters.map((c) => c.text), Array(3).fill('One.[^1] Two.[^2]\n\n[^1]: First.\n\n[^2]: Second.'));
    const { html } = await previewExport(root, id, 'docx'); assert.equal(html.match(/<section data-kind="chapter"/g).length, 4, 'a title page and three chapters');
    assert.deepEqual([...html.matchAll(/data-fn-id="\d+">(\d)</g)].map((m) => +m[1]), [1, 2, 1, 2, 1, 2]);
  });
  let office = true; try { execFileSync('soffice', ['--version'], { stdio: 'ignore' }); } catch { office = false; }
  if (!office) console.log('SKIP LibreOffice numbers them so (it is not on this computer)');
  else await check('LibreOffice numbers them so', async () => {
    const file = path.join(root, 'n.docx'); await fs.writeFile(file, ends.buffer);
    execFileSync('soffice', ['--headless', `-env:UserInstallation=file://${root}/office`, '--convert-to', 'fodt', '--outdir', root, file], { stdio: 'ignore', timeout: 90000 });
    assert.deepEqual([...(await fs.readFile(path.join(root, 'n.fodt'), 'utf8')).matchAll(/<text:note-citation>(\d+)/g)].map((m) => +m[1]), [1, 2, 1, 2, 1, 2]);
  });
} finally { await fs.rm(root, { recursive: true, force: true }); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
