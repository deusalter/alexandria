import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { importEpubBuffer } from '../server/epub.mjs';
import AdmZip from 'adm-zip';
import { parseInlines } from '../server/export/markdown-ast.mjs';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { buildBook } from '../server/export/pdf.mjs';
import { previewExport } from '../server/export/preview.mjs';
import { p, says, word } from './helpers/word-draft.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'written-')), id = 'ms-a', at = path.join(dir, 'manuscripts', id);
const prose = ['*Aster* **Pebble** <u>Seaweed</u> ==Beacon== ~~Locket~~', '<span class="smallcaps">Kernel</span>',
  '*Windward  \nLeeward*', '*Breakwater', 'Plain afterward.', '_Cockle_ ***Tern*** <i>Harbour</i> <b>Lantern</b> <mark>Sunrise</mark>',
  'A midline *star stays.', 'See [chart](https://example.org/) for more.', 'Use '+String.fromCharCode(96)+'<b>code</b>'+String.fromCharCode(96)+' as text.', '<i title="bad">Plain</i>'].join('\n\n');
try {
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, '01.md'), prose);
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title: 'Shore', kind: 'novel', chapters: [{ n: 1, title: 'First', file: '01.md' }] }));
  const { buffer } = await exportManuscriptDocx(dir, id);
  const xml = new AdmZip(buffer).readAsText('word/document.xml');
  const runs = [...xml.matchAll(/<w:r>[\s\S]*?<\/w:r>/g)].map(m => m[0]);
  const run = w => runs.find(r => r.includes(w)) || '';
  for (const [style, list] of Object.entries({ i: ['Aster','Windward','Leeward','Breakwater','Cockle','Tern','Harbour'], b: ['Pebble','Tern','Lantern'], u: ['Seaweed'], highlight: ['Beacon','Sunrise'], strike: ['Locket'], smallCaps: ['Kernel'] })) {
    for (const w of list) assert.match(run(w), new RegExp('<w:' + style + '[ /]'), w);
  }
  assert.doesNotMatch(run('afterward'), /<w:i\/>/);
  assert.match(run('midline'), /midline \*star/);
  assert.match(xml, /Windward[\s\S]*?<w:br\/>[\s\S]*?Leeward/);
  const back = (await parseDraftBuffer(buffer, 'Shore.docx')).chapters[0].text;
  for (const s of ['*Breakwater*','*Harbour*','**Lantern**','<u>Seaweed</u>','==Beacon==','==Sunrise==','~~Locket~~','<span class="smallcaps">Kernel</span>','*Windward  \nLeeward*']) assert.ok(back.includes(s), s+' in '+back);
  const print = (await buildBook(dir, id)).html;
  const issues = [];
  if (!/span\.lead-in,\s*span\.sc\s*\{\s*font-variant-caps: small-caps/.test(print)) issues.push('Lead-in lost small capitals');
  if (/span\.lead-in,\s*mark/.test(print)) issues.push('Lead-in highlighted');
  if (!back.includes('[chart](https://example.org/)')) issues.push('Link changed: ' + back);
  assert.deepEqual(issues, []);
  const nested = parseInlines('<u>outer <u>inner</u> `</u>` still</u>');
  assert.equal(nested.length, 1);
  assert.equal(nested[0].children[1].type, 'underline');
  assert.equal(nested[0].children[3].type, 'code');
  assert.equal(parseInlines('a == b and b == c')[0].text, 'a == b and b == c');
  const incoming = word(p(says('Before ') + '<w:r><w:rPr><w:u w:val="single"/><w:highlight w:val="yellow"/></w:rPr><w:t>lit</w:t></w:r>' + says(' after.')));
  assert.match((await parseDraftBuffer(incoming,'Other.docx')).chapters[0].text, /Before ==<u>lit<\/u>== after/);
  const book = await exportManuscriptEpub(dir, id), epub = new AdmZip(book.buffer);
  const html = epub.getEntries().filter(e=>e.entryName.endsWith('.xhtml')).map(e=>epub.readAsText(e)).join('\n');
  for (const page of [html, print]) {
    const text = page.replaceAll('\u00ad','');
    for (const s of ['<u>Seaweed</u>','<mark>Beacon</mark>','<mark>Sunrise</mark>','<em>Harbour</em>','<strong>Lantern</strong>','<em>Breakwater</em>','&lt;b&gt;code&lt;/b&gt;']) assert.ok(text.includes(s), s);
    assert.match(text, /class="(?:sc|small-caps)">Kernel/);
    assert.doesNotMatch(text, /<i title="bad">/);
  }
  const preview = (await previewExport(dir, id, 'docx', {})).html;
  const mark = /<span class="(w\d+)">Beacon/.exec(preview)?.[1];
  assert.ok(mark && new RegExp('\\.' + mark + '\\{[^}]*background-color:#f0d69b').test(preview));
  const epubCss = epub.readAsText('OEBPS/styles/book.css');
  for (const [label, css] of [['EPUB', epubCss], ['PDF', print], ['EPUB preview', (await previewExport(dir, id, 'epub', {})).html], ['PDF preview', (await previewExport(dir, id, 'pdf', {})).html]]) {
    assert.ok(css.includes('mark { background-color: #f0d69b;'), `${label} uses calm yellow mark`);
    assert.ok(!css.includes('#ff0'), `${label} does not use neon #ff0`);
  }
  const md = (await exportManuscriptMarkdown(dir, id)).buffer.toString();
  assert.ok(md.includes(prose));
  assert.equal(fs.readFileSync(path.join(at,'01.md'),'utf8'),prose);

  const library = path.join(dir, 'library');
  await ensureArchiveLayout(library);
  await importEpubBuffer(library, book.buffer, book.filename);
  const blocks = (await loadArchive(library)).texts.flatMap(t => t.blocks);
  for (const [key, word] of [['u', 'Seaweed'], ['mark', 'Beacon'], ['strike', 'Locket'], ['sc', 'Kernel'], ['em', 'Breakwater']]) {
    const block = blocks.find(b => b.text?.includes(word));
    assert.ok(block?.[key]?.some(([a, b]) => block.text.slice(a, b) === word), word + ' in Reader');
  }
  const verse = blocks.find(b => b.text?.includes('Windward'));
  assert.equal(verse.text, 'Windward\nLeeward');
  assert.equal(verse.em.map(([a,b]) => verse.text.slice(a,b)).join(' '), 'Windward Leeward');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
console.log('failed: 0');
