import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';
import { head, p, says, word } from './helpers/word-draft.mjs';
import { writeNovel } from './looks/novel-parts.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'parts-'));
try {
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
} finally { fs.rmSync(root,{recursive:true,force:true}); }
console.log('failed: 0');
