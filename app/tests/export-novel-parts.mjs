import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';
import { head, p, says, word } from './helpers/word-draft.mjs';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { importEpubBuffer } from '../server/epub.mjs';
import { writeNovel } from './looks/novel-parts.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'parts-'));
try {
  await ensureArchiveLayout(root);
  const {meta,chapters}=writeNovel(root);
  const {buffer}=await exportManuscriptDocx(root,meta.id);
  const back=await parseDraftBuffer(buffer,'Tide.docx');
  assert.deepEqual(back.parts,meta.parts);
  assert.equal(back.chapters.length,40);
  const changes=[];
  for (const [i,c] of back.chapters.entries()) {
    assert.equal(c.title,meta.chapters[i].title);
    assert.equal(c.part,meta.chapters[i].part);
    if(c.text!==chapters[i]) changes.push([i+1,chapters[i].slice(-170),c.text.slice(-170)]);
  }
  assert.deepEqual(changes,[]);
  for (const part of ['Part 1: Coast','PART ONE — Coast','Part I. Coast','Part 1']) {
    const markers=['#','***','* * *','⁂'];
    const doc=word(head(part)+head('Chapter 1')+p(says('Before.'))+
      markers.map((m,i)=>p(says(m),'',i%2?'<w:jc w:val="center"/>':'')+p(says('After.'))).join(''));
    const draft=await parseDraftBuffer(doc,'Parts.docx');
    assert.equal(draft.parts[0].title,part==='Part 1'?part:'Coast');
    assert.equal(draft.chapters[0].text,'Before.'+'\n\n***\n\nAfter.'.repeat(4));
  }
  // A publisher may mark a leaf as a part with no number in its heading.
  const epub = await exportManuscriptEpub(root,meta.id);
  const zip = new AdmZip(epub.buffer);
  const leaf = zip.getEntries().find(e=>e.entryName.endsWith('/part-02.xhtml'));
  zip.updateFile(leaf.entryName, Buffer.from(zip.readAsText(leaf).replace(/<p class="part-num">.*?<\/p>/,'')));
  const {work}=await importEpubBuffer(root,zip.toBuffer(),epub.filename);
  const folder=path.join(root,'books',work.id,'text');
  const texts=fs.readdirSync(folder).filter(f=>f.endsWith('.json')).sort().map(f=>JSON.parse(fs.readFileSync(path.join(folder,f))));
  const parts=texts.filter(t=>t.partHeading);
  assert.deepEqual(parts.map(t=>t.title),['Coast','Inland','Return']);
  for (const t of parts) assert.equal(t.blocks.length,0,'The part name should not be repeated in the text.');
} finally { fs.rmSync(root,{recursive:true,force:true}); }
console.log('failed: 0');
