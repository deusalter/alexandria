// Run with look-on-github.mjs bring-in empty mordant day 1280x800 do=tests/looks/word-dress.mjs
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import { parseDraftBuffer } from '../../server/export/draft-import.mjs';
import { buildBook } from '../../server/export/pdf.mjs';

const formats = [
  ['Italic','*Aster*','i'], ['Bold','**Pebble**','b'], ['Underline','<u>Seaweed</u>','u'],
  ['Highlight','==Beacon==','h'], ['Strike','~~Locket~~','s'], ['Small caps','<span class="smallcaps">Kernel</span>','c'],
  ['Verse','*Windward  \nLeeward*','i'], ['Open star','*Breakwater','i'], ['Under','_Cockle_','i'],
  ['Both','***Tern***','bi'], ['HTML i','<i>Harbour</i>','i'], ['HTML b','<b>Lantern</b>','b'], ['HTML mark','<mark>Sunrise</mark>','h']
];
const keys = formats.map(([,s])=>s.replace(/<[^>]+>|[_*~=]/g,'').split(/\s/)[0]).concat('Leeward');
const source = ['Here is the shore.',...formats.map(f=>f[1]),'We came home.'].join('\n\n');
const report = {};
const log = (k,v) => {report[k]=v; console.log('WALK',k,JSON.stringify(v));};
async function inspect(page,scope,html) {
  return page.evaluate(({scope,html,keys})=>{
    let frame;
    if(html) { frame=document.createElement('iframe');frame.setAttribute('sandbox','allow-same-origin');document.body.append(frame);frame.contentDocument.open();frame.contentDocument.write(html.replace(/<script\b[\s\S]*?<\/script>/gi,''));frame.contentDocument.close(); }
    const d=frame?.contentDocument||document, root=d.querySelector(scope);
    if(!root) throw Error(scope+' missing');
    const walk=d.createTreeWalker(root,4), out={}, find={};
    for(let t; t=walk.nextNode();) {
      if(t.parentElement.closest('script,style'))continue;
      const v=t.nodeValue.replaceAll('\u00ad','');
      for(const word of keys)if(v.includes(word)&&!find[word]) {
        find[word]=t;const el=t.parentElement, css=d.defaultView.getComputedStyle(el);
        let f=+css.fontWeight>=600?'b':'';
        if(css.fontStyle!=='normal')f+='i';
        let mark=false;
        for(let a=el; a&&a!==root;a=a.parentElement){
          const s=d.defaultView.getComputedStyle(a);
          if(s.textDecorationLine.includes('underline'))f+='u';
          if(s.textDecorationLine.includes('line-through'))f+='s';
          if(a.tagName==='MARK'||(['SPAN','EM'].includes(a.tagName)&&!['transparent','rgba(0, 0, 0, 0)'].includes(s.backgroundColor)))mark=true;
        }
        if(mark)f+='h';
        if(css.fontVariantCaps.includes('small-caps')||el.closest('.small-caps,.smallcaps'))f+='c';
        out[word]=f||'-';
      }
    }
    if(find.Windward&&find.Leeward){
      const y=t=>{const r=d.createRange();r.selectNodeContents(t);return r.getBoundingClientRect().top;};
      out.break=y(find.Leeward)>y(find.Windward)+3;
    }
    frame?.remove();return out;
  },{scope,html,keys});
}
export default async function run({page:q,dir,base,headers,shot}){
  const style = new URL(q.url()).search;
  const z = new AdmZip();
  z.addFile('01 Water.md',Buffer.from(source)); z.addFile('02 Land.md',Buffer.from('All was quiet.'));
  await q.setInputFiles('.bringin input[type=file]',{name:'Shore.zip',mimeType:'application/zip',buffer:z.toBuffer()});
  await q.click('.bring-do .primary');
  await q.waitForFunction(()=>window.AX?.state.page?.view && document.activeElement?.closest('.cm-content'));
  const ms=await q.evaluate(()=>location.hash.split('/')[1]);
  const folder=path.join(dir,'manuscripts',ms);
  const file=JSON.parse(fs.readFileSync(path.join(folder,'manuscript.json'))).chapters[0].file;
  log('source',fs.readFileSync(path.join(folder,file),'utf8'));
  await q.keyboard.press('Control+Home');
  log('studio',await inspect(q,'.writing-page .cm-content'));
  await shot('studio');
  const html=await q.evaluate(()=>{
    const v=AX.state.page.view,s=v.state.doc.toString();
    v.dispatch({selection:{anchor:s.indexOf('Here is'),head:s.indexOf('We came home.')+13}});
    const c=new DataTransfer();v.contentDOM.dispatchEvent(new ClipboardEvent('copy',{clipboardData:c,bubbles:true,cancelable:true}));return c.getData('text/html');
  });
  log('copy',await inspect(q,'body',html));log('rich',html.slice(0,1400));
  await q.keyboard.press('Control+Home');await q.keyboard.press('Alt+b');
  await q.click('.beside-kinds button:text-is("Chapters")');
  await q.locator('.beside-book').filter({hasText:'Water'}).first().click();
  await q.waitForSelector('.second .cm-content');
  log('beside',await inspect(q,'.second .cm-content'));
  await q.keyboard.press('Alt+b');
  await q.evaluate(()=>{const v=AX.state.page.view;v.dispatch({changes:{from:v.state.doc.toString().indexOf('Here is'),insert:'Today. '}});v.focus();});
  await q.keyboard.press('Alt+v');
  try { await q.waitForSelector('.then-in',{timeout:6000});log('versions',await inspect(q,'.then-in')); }catch(e){log('versions-error',await q.locator('.vs-days').innerText());}
  await q.keyboard.press('Escape');
  const api=async(url,opts)=>{const res=await fetch(base+url,{...opts,headers:{...headers,...opts.headers}});if(!res.ok)throw Error(res.status+' '+(await res.text()).slice(0,280));return res;};
  const take=async format=>Buffer.from(await (await api('/api/export/manuscript/'+ms,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({format})})).arrayBuffer());
  const word=await take('docx'), xml=new AdmZip(word).readAsText('word/document.xml'), runs=[...xml.matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)].map(m=>m[0]);
  const docx={};for(const w of keys){const run=runs.find(r=>r.includes(w));if(run)docx[w]=Object.entries({b:'b',i:'i',s:'strike',h:'highlight',u:'u',c:'smallCaps'}).filter(([,k])=>new RegExp('<w:'+k+'[ />]').test(run)).map(([k])=>k).join('')||'-';}
  docx.break=/Windward[\s\S]*?<w:br\b[\s\S]*?Leeward/.test(xml.slice(xml.indexOf('Windward'),xml.indexOf('Leeward')+7));log('word',docx);
  log('wordback',(await parseDraftBuffer(word,'Shore.docx')).chapters.map(c=>c.text).join('\n').slice(0,1200));
  const md=await take('markdown');log('markdown',md.toString().slice(0,900));
  const epub=await take('epub'), zip=new AdmZip(epub), part=zip.getEntries().find(e=>e.entryName.endsWith('xhtml')&&zip.readAsText(e).includes('Windward'));
  log('epub',await inspect(q,'body',zip.readAsText(part)));
  const print=await buildBook(dir,ms); log('print',await inspect(q,'body',print.html));
  const pdf=await take('pdf');log('pdfSize',pdf.length);
  await q.goto(base+'/ui/index.html'+style+'#export/'+ms);
  await q.click('.press-kinds [data-id=pdf]');await q.waitForFunction(()=>document.querySelector('.press-frame:not(.coming)')?.src.includes('format=pdf')&&AX.state.place.press.info);
  const frame=await (await q.waitForSelector('.press-frame:not(.coming)')).contentFrame();
  log('preview',await inspect(frame,'body'));
  const added=await (await api('/api/import',{method:'POST',headers:{'content-type':'application/epub+zip','x-filename':'Shore.epub'},body:epub})).json();
  const textdir=path.join(dir,'books',added.work.id,'text');
  const chapter=fs.readdirSync(textdir).map(f=>JSON.parse(fs.readFileSync(path.join(textdir,f)))).find(t=>JSON.stringify(t).includes('Windward'));
  await q.goto(base+'/ui/index.html'+style+'#reader/'+chapter.id);await q.reload();
  await q.waitForFunction(()=>document.querySelector('.book .column')?.textContent.includes('Windward'));
  log('reader',await inspect(q,'.book .column'));
  for(const [i,[label,,wanted]] of formats.entries()){
    log('row',[label,...['studio','beside','versions','copy','word','epub','print','preview','reader'].map(k=>{const m=report[k],v=m?.[keys[i]];return v?(v===wanted?'yes':v)+(label==='Verse'?'/'+m.Leeward+'/'+m.break:''):'?';})]);
  }
}

