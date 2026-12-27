import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {fork} from 'node:child_process';
import {generateSyntheticArchive} from '../scripts/seed-generator.mjs';
import {launchBenchBrowser} from '../scripts/bench.mjs';
import {startServer} from '../server/index.mjs';
import {getActiveArchiveIndex} from '../server/archive.mjs';
import {ensureNoteIndexReady} from '../server/notes/index-db.mjs';
import {dayFile,dayHead} from './helpers/archive-load.mjs';
const id = 'ms-estuary';
const note = i => `Field ${i}.md`;
const chapter = n => `${String(n).padStart(2, '0')}-tide-${n}.md`;
function addWriting(dir) {
  fs.writeFileSync(path.join(dir, dayFile), dayHead + 'Low water.');
  const ms = path.join(dir, 'manuscripts', id);
  fs.mkdirSync(ms, { recursive: true });
  const chapters = [];
  for (let n = 1; n <= 29; n++) {
    const words = n === 1 ? 20000 : 10000;
    const lines = Array.from({ length: words / 50 }, (_, i) =>
      `The tide reached marker ${i} before dawn on day ${n}. ` +
      'Beyond the dunes the harbour lights went out one by one. A boat passed the point in silence and the morning watch began. We walked home along the shore with our boots in our hands and sand between our toes.');
    const body = lines.join('\n\n');
    assert.equal(body.split(/\s+/).length, words);
    fs.writeFileSync(path.join(ms, chapter(n)), body);
    chapters.push({ n, file: chapter(n), title: `Tide ${n}`, words });
  }
  fs.writeFileSync(path.join(ms, 'manuscript.json'), JSON.stringify({ id, title: 'Estuary', kind: 'novel', chapters, words: 300000 }));
  const notes = path.join(dir, 'memory', 'notes');
  fs.mkdirSync(notes, { recursive: true });
  for (let i = 0; i < 5000; i++) {
    fs.writeFileSync(path.join(notes, note(i)), `The tide at station ${i}. Compare [[Field ${(i + 1) % 5000}]] and [[Field ${(i + 31) % 5000}]]. #shore`);
  }
}


const root=fs.mkdtempSync(path.join(os.tmpdir(),'alex-open-')),dir=path.join(root,'archive');
const browser=await launchBenchBrowser();
try{
  const counts=await generateSyntheticArchive({archiveDir:dir,books:500,manuscripts:0,seed:1});
  console.log('SIZE',JSON.stringify(counts.counts));
  addWriting(dir);
  const file=path.join(dir,'manuscripts',id,chapter(1)),read=()=>fs.readFileSync(file,'utf8');
  const original=read().replace('day 1.','day 1. <!-- Remember the tide -->');
  fs.writeFileSync(file,original);

  const first=await startServer({archiveDir:dir,port:0}),idx=getActiveArchiveIndex(dir);
  await idx.waitForColdIndex();await idx.folderList;await ensureNoteIndexReady(dir,{upToDate:true});await first.close();
  const db=new DatabaseSync(path.join(dir,'.alexandria','index.db'));
  db.prepare("UPDATE meta SET value='10' WHERE key='schema_version'").run();db.close();
  const proc=fork(new URL('./helpers/archive-clock.mjs',import.meta.url),[dir],{execArgv:['--expose-gc']});
  const exited=once(proc,'exit');
  const t0=performance.now(),now=()=>Math.round(performance.now()-t0);
  try{
    const [{base,token,chapter:book}]=await once(proc,'message');
    const page=await browser.newPage({viewport:{width:1600,height:960}});
    await page.addInitScript(t=>{
      localStorage.setItem('alexandria.token',t);
      const jobs=new Map(),later=setTimeout,repeat=setInterval,stop=clearTimeout,cancel=clearInterval;
      window.setTimeout=(fn,delay,...args)=>{
        if(typeof fn!=='function')return later(fn,delay,...args);
        const id=later(function(...a){jobs.delete(id);return fn.apply(this,a)},delay,...args);
        jobs.set(id,false);return id;
      };
      window.setInterval=(...args)=>{const id=repeat(...args);jobs.set(id,true);return id};
      window.clearTimeout=id=>{jobs.delete(id);stop(id)};
      window.clearInterval=id=>{jobs.delete(id);cancel(id)};
      window.timers=()=>[...jobs.values()].reduce((a,v)=>{a[+v]++;return a},[0,0]);
      window.burstFrames=[];
      addEventListener('keydown',e=>{
        if(e.key.length!==1||!document.querySelector('.writing-page'))return;
        const start=performance.now();
        requestAnimationFrame(()=>setTimeout(()=>burstFrames.push(performance.now()-start),0));
      },true);
    },token);
    const cdp=await page.context().newCDPSession(page);
    const rootCDP=await browser.newBrowserCDPSession();
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.log('ERR',e.message.slice(0,100))});
    const api='/api/manuscripts/ms-estuary/',desk='#studio/ms-estuary/01',editor='.writing-page .cm-content .cm-line';
    const ready=async sel=>{
      await page.waitForSelector(sel,{state:'attached',timeout:60000});
      if(sel===editor)await page.waitForFunction(()=>!!window.AX?.state.page?.view);
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    };
    await page.goto(base+'/ui/index.html?theme=mordant&light=day&nohint'+desk,{waitUntil:'domcontentloaded'});
    await ready(editor);
    await page.evaluate(()=>{
      const view=AX.state.page.view,pos=view.state.doc.toString().indexOf('The tide reached');
      if(pos<0)throw Error('Opening words missing');
      view.dispatch({selection:{anchor:pos},scrollIntoView:true});view.focus();
    });
    await page.waitForFunction(()=>document.querySelector('.desk-sides .right')?.childElementCount,null,{timeout:10000}).catch(()=>console.log('MARGIN', 'not in textContent',JSON.stringify(null)));
    console.log('MARGINS',await page.evaluate(()=>[...document.querySelectorAll('.desk-sides .right>*')].map(el=>el.className).slice(0,4)));
    let expected=original,added='',saves=[],last=now();
    const m=n=>Math.round(n/104857.6)/10;
    const sample=async label=>{
      const reply=once(proc,'message');proc.send('sample');
      const [{content,...server}]=await reply;
      if(content!==expected)console.log('INDEXDIFF',label,content?.length,expected.length,content?.slice(0,36));
      await cdp.send('HeapProfiler.collectGarbage');
      const heap=await cdp.send('Runtime.getHeapUsage'),dom=await cdp.send('Memory.getDOMCounters');
      const render=(await rootCDP.send('SystemInfo.getProcessInfo')).processInfo.filter(p=>p.type==='renderer');
      let pss=0;
      for(const r of render)try{pss+=Number(fs.readFileSync('/proc/'+r.id+'/smaps_rollup','utf8').match(/^Pss:\s+(\d+)/m)[1])}catch{}
      const obs=await page.evaluate(()=>({timers:timers(),elements:document.querySelectorAll('*').length,iframes:window.length,keys:burstFrames.splice(0)}));
      const {keys,...rest}=obs;
      const stats=values=>{const v=values.sort((a,b)=>a-b);return [v.length,...[.5,.95,1].map(q=>Math.round(v[Math.ceil(v.length*q)-1]||0))]};
      console.log('SAMPLE',label,JSON.stringify({at:now(),elapsed:now()-last,keys:stats(keys),save:stats(saves),heap:m(heap.usedSize),backing:m(heap.backingStorageSize||0),pss:Math.round(pss/1024),renderers:render.length,...dom,...rest,server}));
      last=now();saves=[];
    };
    await sample('open');
    for(let n=1;n<=100;n++){
      const pre='A narrow ',rest='light crossed the water on watch '+n+'. The harbour was quiet and the first boats returned before the morning tide turned again under the hill beside the old pier.';
      const part=pre+rest+'\n\n';
      const saved=page.waitForResponse(r=>r.url().endsWith(api+'draft')&&r.request().method()==='PUT'&&r.request().postData().includes('watch '+n+'.'));
      await page.keyboard.type(pre,{delay:18});
      await page.keyboard.insertText(rest);
      await page.keyboard.press('Enter'); // one paragraph break in Studio
      const finish=now();
      const response=await saved;await response.finished();
      assert.ok(response.ok(),String(response.status()));
      saves.push(now()-finish);
      added+=part;expected=added+original;
      if(read()!==expected){const disk=read();let i=0;while(i<expected.length&&disk[i]===expected[i])i++;throw Error('disk mismatch '+n+' at '+i+' '+JSON.stringify([disk.slice(i-6,i+55),expected.slice(i-6,i+55)]))}
      if(n%20===0){
        const r=await fetch(base+api+'versions',{method:'POST',headers:{'Content-Type':'application/json','X-Alexandria-Token':token},body:JSON.stringify({name:'Watch '+n})});
        assert.ok(r.ok,'version status '+r.status);await r.json();
      }
      if(n===1||n%10===0)await sample(n);
    }
    for(let i=0;i<2;i++){
      const note='#human-memory/n/Field%20'+i+'.md',leaf='.nt-leaf .sheet .md-block';
      for(const [url,sel] of [[note,leaf],['#graph','#graph-host[data-state=ready]'],['#reader/'+book,'.book .blk, .page.reader .blk'],[note,leaf],[desk,editor]]){
        const start=now();
        await page.evaluate(async hash=>(await import('/ui/js/router.js')).go(hash),url);
        await ready(sel);
        console.log('SWITCH',i,url.split('/')[0],now()-start);
        await sample(i+'-'+url.split('/')[0]);
      }
    }
    assert.ok(read()===expected);assert.equal(errors.length,0);
    console.log('KEPT',added.trim().split(/\s+/).length,'words',now());
    await page.close();
  }finally{if(proc.connected)proc.send('close');await exited}
}finally{await browser.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:5})}
console.log('failed: 0');
