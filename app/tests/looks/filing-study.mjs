import fs from 'node:fs';
import path from 'node:path';
import { syncNoteIndex } from '../../server/notes/index-db.mjs';
const groups = {
  People: ['Ansel Bell', 'Iris Venn', 'The keeper of the lights'],
  Places: ['Greywater Sound', 'The old ferry house'],
  'Letters · new folder': ['To Ada, April', 'To Ada, June', 'To Finch, the night of the storm', 'From the pilot', 'From Finch, undated'],
  'Leave here': ['A second ending', 'The mill at dusk']
};
export async function prepare(dir) {
  function put(file, text) {
    const to = path.join(dir,'memory/notes/The North Passage',file + '.md');
    fs.mkdirSync(path.dirname(to),{recursive:true}); fs.writeFileSync(to,text);
  }
  for (const [name,notes] of Object.entries(groups)) for (const title of notes) put(title, 'The light is out at the east pier.');
  for (const folder of ['People','Places','Plot','History','Rules','Archive']) for (let i=0;i<48;i++) put(folder + '/Entry ' + i, folder);
  fs.writeFileSync(path.join(dir,'memory/notes/The North Passage/Iris Venn.md'), 'The last lighthouse keeper on [[Greywater Sound]]. The first to cross the ice in the winter of 1887.\n\n## The crossing\n\nIris keeps a spare key in the lining of the oilskin coat, sewn under a row of brass buttons. On the morning of the crossing the second button is gone.\n\n> A lamp will tell you where you are. It cannot tell you how far you have come.\n\n## By the east pier\n\nAt low tide, a flight of steps comes out of the sea. Twelve lead down to the sand. Iris counts thirteen.');
  await syncNoteIndex(dir);
}
export default async function({page,shot}) {
  await page.evaluate(()=>{location.hash='#human-memory/n/The North Passage/Iris Venn.md'});
  await page.waitForSelector('.ns-head textarea');
  await page.mouse.move(10,130);
  await page.addStyleTag({content:`
  .ns-dest {font:var(--t-2)/1.3 var(--f-label);margin-top:var(--s-3);color:var(--ink-soft);white-space:nowrap}
  .filing {display:grid;grid-template-rows:auto 1fr auto;min-height:0;padding:var(--s-6) 9%;font:var(--t-4)/1.4 var(--f-you)}
  .filing header,.filing footer,.filing section>div {display:flex;align-items:baseline;gap:var(--s-3)}
  .filing h1,.filing h2 {font:var(--t-6)/1.2 var(--f-display);margin:0;flex:1}
  .filing h2 {font-size:var(--t-5);margin-top:var(--s-5);margin-bottom:var(--s-1)}
  .filing main {overflow:auto;min-height:0}
  .filing footer,.filing header {font:var(--t-3)/1.2 var(--f-label);color:var(--ink-soft)}
  .filing footer {border-top:1px solid color-mix(in srgb,var(--ink) 20%,transparent);padding-top:var(--s-4);justify-content:flex-end}
  .filing header h1,.filing h2 {color:var(--ink)}
  .filing small,.filing i {font:var(--t-2)/1.5 var(--f-label);color:var(--ink-soft)}
  .filing i {width:1.2em;text-align:center;color:var(--accent-ink)}
  .filing section>div {padding:calc(4 * var(--u)) var(--s-2)}
  .filing section>div:nth-child(3){background:color-mix(in srgb,var(--ink) 4%,transparent)}
  .filing span {flex:1}
  .filing section:last-child {color:var(--ink-soft)}
  `});
  await page.evaluate(()=>document.querySelector('.ns-head textarea').insertAdjacentHTML('afterend','<button class="ns-dest">People ﹀</button>'));
  await shot('folder-word');
  await page.evaluate(()=>{location.hash='#human-memory/f/The North Passage'});
  await page.waitForSelector('.fp-dir');
  await page.evaluate(data=>{
    const leaf=document.querySelector('.nt-leaf');
    leaf.innerHTML='<div class="filing"><header><h1>Put away</h1>The North Passage</header><main>'+Object.entries(data).map(([title,items],i)=>'<section><h2>'+title.split(' · ')[0]+' <small>'+(i===2?'new folder':'')+'</small></h2>'+items.map(n=>'<div><i>'+(i===3?'–':'✓')+'</i><span>'+n+'</span><small>'+(n==='Iris Venn'?'Places  ·  Plot  ·  Elsewhere':'')+'</small>⋯</div>').join('')+'</section>').join('')+'</main><footer>Cancel <button class="mbt main">Move 10 notes</button></footer></div>';
  },groups);
}
