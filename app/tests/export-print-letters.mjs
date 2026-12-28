import { inflateSync } from 'node:zlib';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { closePdfWorkers, exportManuscriptPdf } from '../server/export/pdf.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { FORMATS } from '../ui/desk/press.js';

const fonts = FORMATS.find(f=>f.id==='pdf').asks.find(a=>a[0]==='font')[2].map(([font])=>font);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'letters-'));
const id='ms-letters', root=path.join(dir,'manuscripts',id);
const sample='They offered different fish and flowers at the office. A ruffled quill. Quick! The Queen acts first. Th ct st Qu ff fi fl ffi ffl fj ft fb fh fk ffb fff ffh ffr tt ch ck tz sp sk ss sh sl Œuvre Æsir.';
const source=['At the quay.',sample,'*'+sample+'*','**'+sample+'**'].join('\n\n');
const clean=s=>s.normalize('NFKC').replace(/[\s\u00ad-]/g,'');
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
    if(!clean(text).includes(clean(source.replaceAll('*','')))) failed.push([font,text.slice(text.indexOf('At the quay'),-1)]);

    const raw=buffer.toString('latin1');
    const data=[...raw.matchAll(/(\d+) 0 obj\n([^]*?)\nendobj/g)].map(m=>{
      const [dict,stream]=m[2].split(/stream\r?\n/);
      if(!stream||!dict.includes('FlateDecode'))return '';
      try{return inflateSync(Buffer.from(stream,'latin1')).toString('latin1');}catch{return '';}
    });
    console.log(font,JSON.stringify(text.slice(-620)),data.filter(s=>s.includes('beginbf')).map(s=>s.match(/.*<0000>.*|.*<FB0.>.*/ig)?.slice(-9)));
    const stream=data.find(s=>s.includes('/ActualText'));
    if(stream) console.log('ActualText',stream.slice(stream.indexOf('/ActualText')-40,stream.indexOf('/ActualText')+155));
    if(font==='EB Garamond')console.log(data.find(s=>s.includes('beginbf')&&s.includes('0066')),raw.slice(-160));
  }
  assert.deepEqual(failed,[]);
  console.log('failed: 0');
} finally {await closePdfWorkers(); fs.rmSync(dir,{recursive:true,force:true});}
