import { inflateSync } from 'node:zlib';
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
const source=['At the quay.',sample,'*'+sample+'*','**'+sample+'**'].join('\n\n');
const clean=s=>s.normalize('NFKC').replace(/[\s\u00ad\u2010-]/g,'');
try {
  await ensureArchiveLayout(dir);
  fs.mkdirSync(root,{recursive:true});
  fs.writeFileSync(path.join(root,'manuscript.json'),JSON.stringify({id,title:'Letters',kind:'novel',chapters:[{n:1,title:'At sea',file:'01.md'}]}));
  fs.writeFileSync(path.join(root,'01.md'),source);
  const failed=[];
  for(const font of fonts) {
    const {buffer}=await exportManuscriptPdf(dir,id,{font});
    const task=getDocument({data:Uint8Array.from(buffer),verbosity:0});
    const pdf=await task.promise;
    let text='';
    for(let i=1;i<=pdf.numPages;i++)text+=(await (await pdf.getPage(i)).getTextContent()).items.map(x=>x.str).join('');
    await task.destroy();
    if(!clean(text).toLowerCase().includes(clean(source.replaceAll('*','')).toLowerCase())) failed.push(font);

    const raw=buffer.toString('latin1');
    const data=[...raw.matchAll(/(\d+) 0 obj\n([^]*?)\nendobj/g)].map(m=>{
      const [dict,stream]=m[2].split(/stream\r?\n/);
      if(!stream||!dict.includes('FlateDecode'))return '';
      try{return inflateSync(Buffer.from(stream,'latin1')).toString('latin1');}catch{return '';}
    });
    console.log(font,JSON.stringify(text.slice(-145)),(text.match(/\\0/g)||[]).length);
    if(font==='EB Garamond'){
      const stream=data.find(s=>s.includes('/ActualText <FEFF006600AD0066'));
      console.log(stream?.slice(stream.indexOf('/ActualText <FEFF006600AD0066')-110,stream.indexOf('/ActualText <FEFF006600AD0066')+255));
      console.log(data.filter(s=>s.includes('beginbf')).map(s=>s.split('endcodespacerange')[1].split('endcmap')[0].replace(/\\s/g,'').slice(0,110)));
    }
  }
  assert.deepEqual(failed,[]);
  console.log('failed: 0');
} finally {await closePdfWorkers(); fs.rmSync(dir,{recursive:true,force:true});}
