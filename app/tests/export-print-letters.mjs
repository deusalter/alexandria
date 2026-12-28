import { printedLetters } from '../server/export/pdf-letters.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { deflateSync, inflateSync } from 'node:zlib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { closePdfWorkers, exportManuscriptPdf } from '../server/export/pdf.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
const fonts = ['EB Garamond','Libertinus Serif','Libre Caslon Text','Source Serif 4','Literata','Newsreader','Crimson Pro'];
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'letters-'));
const id='ms-letters', root=path.join(dir,'manuscripts',id);
const sample='They offered different fish and flowers at the office. A ruffled quill. Quick! The Queen acts first. Each clerk kept the fifth draft.';
const pairs='Th ct st Qu ff fi fl ffi ffl fj ft fb fh fk ffb fff ffh ffr tt ch ck tz sp sk ss sh sl Œuvre Æsir.';
const divided='Afterward fifteen people knew the history of the system. A whisper in the hospital. A briefing on selfless acts.';
const clean=s=>s.toLowerCase().replace(/[\s\u00ad\u2010-]/g,'');

// Exercise both widths and both operators, including a long resource dictionary.
function fixture(width, operator) {
  const code=x=>x.padStart(width,'0'), stream=data=>{
    const bytes=deflateSync(data);
    return '<< /Filter /FlateDecode /Length '+bytes.length+' >>\nstream\n'+bytes.toString('latin1')+'\nendstream';
  };
  const glyphs=operator==='Tj' ? '<'+code('DF')+code('83')+'>' : '[<'+code('DF')+'> 0 <'+code('83')+'>]';
  const objects=[
    '<< /Type /Page /Resources 2 0 R /Contents 3 0 R >>',
    '<< '+' '.repeat(5000)+'/Font << /F1 4 0 R >> >>',
    stream('BT /F1 12 Tf /Span <</ActualText <FEFF006600AD0066>>> BDC '+glyphs+' '+operator+' EMC ET'),
    '<< /ToUnicode 5 0 R >>',
    stream('1 begincodespacerange <'+code('00')+'> <'+'F'.repeat(width)+'> endcodespacerange\n'+
      '3 beginbfchar <'+code('DF')+'> <0000> <'+code('83')+'> <0020> <'+code('95')+'> <FB00> endbfchar\n'+
      '1 beginbfrange <'+code('B7')+'> <'+code('BC')+'> <FB01> endbfrange'),
  ];
  let pdf='%PDF-1.7\n', table='xref\n0 6\n0000000000 65535 f \n';
  for(const [i,obj] of objects.entries()) {
    table+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
    pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';
  }
  return Buffer.from(pdf+table+'trailer\n<< /Size 6 >>\nstartxref\n'+pdf.length+'\n%%EOF\n','latin1');
}
for(const width of [2,4]) for(const operator of ['Tj','TJ']) {
  const raw=fixture(width,operator), fixed=printedLetters(raw);
  const cmap=inflateSync(fixed.subarray(fixed.lastIndexOf('\nstream\n')+8)).toString();
  assert.match(cmap,/<(?:00)?DF> <00660066>/);
  assert.match(cmap,/<(?:00)?95> <00660066>/);
  assert.match(cmap,/\[<00660069> <0066006C> <006600660069> <00660066006C> <00730074> <00730074>\]/);
  assert.equal(printedLetters(fixed),fixed);
  const broken=Buffer.from(raw);
  broken[broken.lastIndexOf('\nstream\n')+8]=0;
  assert.equal(printedLetters(broken),broken);
}
try {
  await ensureArchiveLayout(dir);
  fs.mkdirSync(root,{recursive:true});
  fs.writeFileSync(path.join(root,'manuscript.json'),JSON.stringify({id,title:'Letters',kind:'novel',chapters:[{n:1,title:'At sea',file:'01.md'}]}));
  // A second occurrence without a discretionary hyphen can mask a lost ligature.
  // Give the words and the isolated combinations separate font subsets.
  const failed=[];
  for(const font of fonts) for(const line of [sample,pairs,divided]) {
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
    for(let i=1;i<=pdf.numPages;i++)text+=(await (await pdf.getPage(i)).getTextContent({disableNormalization:true})).items.map(x=>x.str).join('');
    await task.destroy();
    if(/[\0\ufb00-\ufb06]/.test(text) || !clean(text).includes(clean(source.replaceAll('*','')))) failed.push({font,line,text:text.slice(-380)});
  }
  assert.deepEqual(failed,[]);
  console.log('failed: 0');
} finally {await closePdfWorkers(); fs.rmSync(dir,{recursive:true,force:true});}
