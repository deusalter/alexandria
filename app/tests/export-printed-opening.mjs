import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { buildBook } from '../server/export/pdf.mjs';
import { novel } from './looks/printed-opening.mjs';

for (const byline of ['Robin Lake', '']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opening-'));
  try {
    await ensureArchiveLayout(dir);
    const {work} = await novel(dir, byline);
    const { texts } = await loadArchive(dir);
    const opening = texts.find(t => t.blocks.some(b => b.text?.includes('Here is the shore.')));
    assert.equal(opening.title, 'Water');
    assert.equal(opening.label, 'Chapter 1');
    assert.ok(opening.blocks[0].text.startsWith('Here is the shore.'));
    assert.equal(work.startTextId, texts[0].id);
    assert.equal(texts[0].title, 'Shore');
    assert.equal(texts[0].titlePage, true);
    assert.equal(texts[0].blocks.map(b => b.text).join(''), byline);
    assert.equal(texts[1].id, opening.id);
    assert.equal(texts[2].title, 'Land');
    const {buffer} = await exportManuscriptDocx(dir, 'ms-shore');
    const xml = new AdmZip(buffer).readAsText('word/document.xml');
    const word = xml.replace(/<[^>]+>/g,'');
    assert.match(word, /Shore.*Chapter 1 .*Water\s+Here is the shore\./s);
    if (byline) assert.ok(word.includes(byline));
    const print = (await buildBook(dir, 'ms-shore')).html.replaceAll('\u00ad','');
    assert.match(print, /class="front-title-page"[^]*?Shore/);
    const chapter = print.split('<section data-kind="chapter"')[1].slice(0,1200).replace(/^[^>]*>|<[^>]+>/g,'').trim();
    assert.match(chapter, /^Chapter i\s*Water\s*Here is the shore\./i);
  } finally {
    fs.rmSync(dir, {recursive:true,force:true});
  }
}
console.log('failed: 0');
