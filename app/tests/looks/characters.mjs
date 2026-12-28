import fs from 'node:fs';
import path from 'node:path';
import { prepare as atlas } from '../fixtures/tidal-atlas.mjs';

export async function prepare(dir) {
  await atlas(dir);
  const at = path.join(dir, 'memory', 'notes', 'Field books', 'Pilots');
  fs.mkdirSync(at, {recursive:true});
  for(let i=1;i<=1000;i++) fs.writeFileSync(path.join(at, 'Ship’s log '+i+'.md'),
    'The ship put out from Eastmere with the tide. The crew watched the light on the eastern bank.\n\n' +
    (i%9 ? 'By morning the wind had dropped and the bay lay still.' : '[[Mara Venn]] took the helm. Her orders were written on the back of the chart.') + '\n');
}

export default async function walk({page,shot,theme,light,size,report=console.log}) {
  const open=async()=>{
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder input');
  };
  await page.mouse.move(1,1);
  await open();
  report(await page.evaluate(() => 'Books: '+ALEXANDRIA.works.length+', drafts: '+ALEXANDRIA.manuscripts.length));
  const measure=async q=>{
    const result=await page.evaluate(q=>new Promise(resolve=>{
      const field=document.querySelector('#finder input'), list=document.querySelector('#hits'), start=performance.now();
      let first, note, firstTitle, frames=[], last;
      const now=()=>Math.round(performance.now()-start);
      const obs=new MutationObserver(()=>{
        const row=list.querySelector('.fi-hit'), title=row?.innerText.replace(/\s+/g,' ').slice(0,65);
        if(row && !firstTitle){first=now();firstTitle=title;}
        if(!note && list.querySelector('.fi-hit[data-id^="notes "]')) note=now();
        if(last!==title){frames.push(now()+' '+title);last=title;}
        if(list.getAttribute('aria-busy')==='false'){
          obs.disconnect();
          const hits=[...list.querySelectorAll('.fi-hit')].map(r=>r.dataset.id.split(' ')[0]+': '+r.innerText.replace(/\s+/g,' ').slice(0,55));
          resolve({q,first,note,settled:now(),frames,hits});
        }
      });
      obs.observe(list,{childList:true,attributes:true,attributeFilter:['aria-busy']});
      field.value=q;field.dispatchEvent(new Event('input',{bubbles:true}));
    }),q);
    report(JSON.stringify(result));
    const missing = q === 'Ahab' && !result.hits[0]?.startsWith('chapters:');
    if (missing) report('Ahab did not open at its own chapter');
    return [q,result.first,result.note||'none',result.settled].join('-') + (missing ? '-check-chapter' : '');
  };
  if (!(theme === 'mordant' && light === 'day' && size === '1280x800' || theme === 'proof' && light === 'night' && size === '1920x1080')) {
    await measure('Ma');
    await page.waitForSelector('.fi-see .sheet');
    return;
  }
  for (const q of ['M','Ma','Mar','Mara','Mara Venn']) {
    const label=await measure(q); if(q!=='Mar') { await page.waitForSelector('.fi-see .sheet',{timeout:2000}).catch(()=>{}); await shot(label); }
  }
  async function enter(q,n=0) {
    for(let i=0;i<n;i++) await page.keyboard.press('ArrowDown');
    const before=page.url(); await page.keyboard.press('Enter');
    await page.waitForFunction(before=>location.href!==before,before,{timeout:5000}).catch(()=>{});
    report(q+' + '+n+' down, Enter: '+decodeURIComponent(new URL(page.url()).hash));
  }
  await enter('Mara Venn');
  await page.waitForFunction(()=>document.querySelector('#main').innerText.includes('channels under the new wall'),null,{timeout:6000}).catch(()=>{});
  await shot('profile');
  await open(); await shot(await measure('Ivo Fell')); await enter('Ivo Fell');
  await page.waitForSelector('.cm-content:focus',{timeout:6000}).catch(()=>{});
  await open(); await shot(await measure('Ahab')); await enter('Ahab');
  await page.waitForSelector('.book .blk',{timeout:6000}).catch(()=>{});
}
