// Choosing across the gutter and across the turn in a long chapter.
import { openReader, keepsNothing, ok, equal } from './helpers/reader.mjs';
const t = await openReader(), { check } = t.runner;
const id = 't-moby-dick-42';
const open = async () => {
  const p = await t.page('#library', { w: 1920, h: 1080, query: '?theme=proof&light=night&nohint', init: keepsNothing, ready: '.lib-lead' });
  await p.evaluate(id => { AX.store.set('type', { size:20, turned:true }); location.hash='#reader/'+id; },id);
  await p.waitForSelector('.book.spread.turned .blk');
  await p.evaluate(()=>document.fonts.ready);
  await p.keyboard.press('PageDown');
  await p.waitForFunction(()=>AX.state.page.flow.sheetIndex===1);
  return p;
};
const points = p => p.evaluate(()=>{
  const {col} = AX.state.page.flow.active, c=col.getBoundingClientRect(), half = [[],[]];
  for(const el of col.querySelectorAll('p[data-block]')){
    const r = document.createRange(); r.selectNodeContents(el);
    for(const q of r.getClientRects()){
      if(q.width<100||q.left<c.left-5||q.left>=c.right||q.top<c.top-5||q.bottom>c.bottom+5) continue;
      const a=half[+(q.left>c.left+c.width/2)];
      if (a.length && Math.abs(a.at(-1).y-(q.top+q.bottom)/2)<8) continue;
      a.push({x:q.left+40,y:(q.top+q.bottom)/2,block:el.dataset.block});
    }
  }
  return half;
});
const frame = p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
const move = (p,a)=>p.mouse.move(a.x,a.y,{steps:10});
const state = p=>p.evaluate(()=>{const s=getSelection(),f=AX.state.page.flow; return {sheet:f.sheetIndex,scroll:f.active.col.scrollLeft, text:s.toString().length,first:(s.anchorNode?.parentElement?.closest('[data-block]')||{}).dataset?.block,last:s.focusNode?.parentElement?.closest('[data-block]')?.dataset.block,bar:!!document.querySelector('.selbar:not([hidden])')};});
for(const back of [false,true]) for(const kind of ['gutter','turn','keyboard']) await check(kind+(back?' backwards':' forwards'),async()=>{
  const p=await open();
  const [l,r]=await points(p), [a,b]=back?[r[7],l.at(-8)]:[l.at(-8),r[7]];
  ok(a&&b,JSON.stringify([l.length,r.length]));
  const first=kind==='gutter'?a:back?l[3]:r.at(-4);
  await move(p,first); await p.mouse.down();
  if(kind==='turn'){
    await move(p,{x:back?4:1916,y:first.y});
    await p.waitForFunction(back=>AX.state.page.flow.sheetIndex===(back?0:2),back,{timeout:1600}).catch(()=>{});
    const [left,right]=await points(p);
    await move(p,back?right.at(-6):left[5]);
  }else await move(p,kind==='gutter'?b:{...first,x:first.x+(back?-25:32)});
  await p.mouse.up(); await frame(p);
  if(kind==='keyboard') for(let i=0;i<10;i++) { await p.keyboard.press(back?'Shift+ArrowUp':'Shift+ArrowDown'); await frame(p); }
  const seen=await state(p);
  const why=JSON.stringify({seen,first,b});
  equal(seen.sheet,kind==='gutter'?1:back?0:2,why);
  ok(seen.bar&&seen.text>160,why);
  if(kind==='gutter') equal([seen.first,seen.last],[a.block,b.block],why);
});
await t.finish();
