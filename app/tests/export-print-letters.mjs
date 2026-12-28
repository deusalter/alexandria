import { printedLetters } from '../server/export/pdf-letters.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { closePdfWorkers, exportManuscriptPdf } from '../server/export/pdf.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
const fonts = ['EB Garamond','Libertinus Serif','Libre Caslon Text','Source Serif 4','Literata','Newsreader','Crimson Pro'];
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'letters-'));
const id='ms-letters', root=path.join(dir,'manuscripts',id);
const sample='They offered different fish and flowers at the office. A ruffled quill. Quick! The Queen acts first. Each clerk kept the fifth draft.';
const pairs='Th ct st Qu ff fi fl ffi ffl fj ft fb fh fk ffb fff ffh ffr tt ch ck tz sp sk ss sh sl Œuvre Æsir.';
const clean=s=>s.normalize('NFKC').toLowerCase().replace(/[\s\u00ad\u2010-]/g,'');
try {
  await ensureArchiveLayout(dir);
  fs.mkdirSync(root,{recursive:true});
  fs.writeFileSync(path.join(root,'manuscript.json'),JSON.stringify({id,title:'Letters',kind:'novel',chapters:[{n:1,title:'At sea',file:'01.md'}]}));
  // A second occurrence without a discretionary hyphen can mask a lost ligature.
  // Give the words and the isolated combinations separate font subsets.
  const failed=[];
  for(const font of fonts) for(const line of [sample,pairs]) {
    const source=['At the quay.',line,'*'+line+'*','**'+line+'**'].join('\n\n');
    fs.writeFileSync(path.join(root,'01.md'),source);
    let raw;
    const {buffer}=await exportManuscriptPdf(dir,id,{font,engine:'playwright',onBeforePdf:({page})=>{
      const print=page.pdf.bind(page);
      page.pdf=async opts=>(raw=await print(opts));
    }});
    assert.equal(printedLetters(buffer),buffer);
    const drawings=b=>{
      const pdf=b.toString('latin1');
      const ids=[...pdf.matchAll(/\/Contents (\d+) 0 R/g)].map(m=>m[1]);
      assert.ok(ids.length);
      return ids.map(id=>pdf.split('\n'+id+' 0 obj\n')[1].split('\nendobj')[0]);
    };
    assert.deepEqual(drawings(buffer),drawings(raw));
    const task=getDocument({data:Uint8Array.from(buffer),verbosity:0});
    const pdf=await task.promise;
    let text='';
    for(let i=1;i<=pdf.numPages;i++)text+=(await (await pdf.getPage(i)).getTextContent()).items.map(x=>x.str).join('');
    await task.destroy();
    if(text.includes('\0') || !clean(text).includes(clean(source.replaceAll('*','')))) failed.push({font,line,text:text.slice(-180)});

  }
  assert.deepEqual(failed,[]);
  console.log('failed: 0');
} finally {await closePdfWorkers(); fs.rmSync(dir,{recursive:true,force:true});}
