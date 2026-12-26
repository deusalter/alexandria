#!/usr/bin/env node
// Each part of a novel has a page of its own in Word, the first one too.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';

let failed = 0;
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-part-page-'));
try {
  await ensureArchiveLayout(root);
  const { manuscript: ms } = await createManuscript(root, { title: 'Parts', kind: 'novel' });
  for (const n of [1, 2, 3]) await saveManuscriptChapter(root, ms.id, n, { title: 'Chapter ' + n, text: 'Words.' });
  const file = path.join(root, 'manuscripts', ms.id, 'manuscript.json'), heads = async (parts, options) => {
    const meta = JSON.parse(await fs.readFile(file, 'utf8')); meta.parts = parts; meta.chapters.forEach((c, i) => { c.part = parts.length ? (i < 2 ? 1 : 2) : null; }); await fs.writeFile(file, JSON.stringify(meta));
    const xml = new AdmZip((await exportManuscriptDocx(root, ms.id, options)).buffer).getEntry('word/document.xml').getData().toString('utf8');
    return [...xml.matchAll(/<w:p>(?:(?!<\/w:p>)[\s\S])*"Heading1"(?:(?!<\/w:p>)[\s\S])*<\/w:p>/g)].map((m) => [m[0].replace(/<[^>]+>/g, ''), m[0].includes('pageBreakBefore')]);
  };
  const two = [{ n: 1, title: 'Sea' }, { n: 2, title: 'Land' }];
  assert.deepEqual(await heads(two), [['Part 1: Sea', true], ['Chapter 1', true], ['Chapter 2', true], ['Part 2: Land', true], ['Chapter 3', true]]);
  assert.deepEqual((await heads([]))[0], ['Chapter 1', false], 'without parts the first chapter begins the first page');
  assert.ok((await heads(two, { preset: 'essay' })).filter(([, b]) => b).length < 3, 'an essay goes on on its page');
  console.log('PASS every part has its own page');
} catch (e) { failed++; console.log(`FAIL every part has its own page — ${String(e.message).replace(/\s+/g, ' ').slice(0, 700)}`); } finally { await fs.rm(root, { recursive: true, force: true }); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
