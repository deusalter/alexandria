import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const id = 'ms-estuary';
const note = i => `Field ${i}.md`;
const chapter = n => `${String(n).padStart(2, '0')}-tide-${n}.md`;
function addWriting(dir, size) {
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
  for (let i = 0; i < size; i++) {
    fs.writeFileSync(path.join(notes, note(i)), `The tide at station ${i}. Compare [[Field ${(i + 1) % size}]] and [[Field ${(i + 31) % size}]]. #shore`);
  }
}


export async function prepare(dir) { addWriting(dir,5000); }
export async function openGraph(page) {
  await page.waitForSelector('.page.library .lib-go .primary');
  await page.evaluate(()=>{
    const start=performance.now();
    const t=window.graphTimes={};
    setTimeout(()=>t.atSecond=[performance.now()-start,document.querySelectorAll('.gv-sketch text').length,document.getElementById('graph-host')?.dataset.state],1000);
    const check=()=>{
      const host=document.getElementById('graph-host'), svg=host?.querySelector('.gv-sketch');
      if(host?.classList.contains('on')) t.shell??=performance.now()-start;
      if(svg?.getClientRects().length && svg.querySelectorAll('text').length===14 && !t.first) {
        t.first=performance.now()-start;
        requestAnimationFrame(()=>setTimeout(()=>t.frame=performance.now()-start,0));
      }
      if(host?.dataset.state==='ready'&&host.querySelector('iframe.graph-frame:not([hidden])')){
        t.ready=performance.now()-start;
        const doc=host.querySelector('iframe:not([hidden])').contentDocument;
        t.fail=[...doc.querySelectorAll('#fail,#nogl')].some(e=>e.getClientRects().length);
        t.graph=host.dataset.graph;
        requestAnimationFrame(()=>setTimeout(()=>t.drawn=performance.now()-start,0));
      } else requestAnimationFrame(check);
    };
    document.querySelector('#places a[href="#graph"]').click();
    check();
  });
}
export default async function({page,shot}) {
  const start=performance.now();
  await openGraph(page);
  await new Promise(done=>setTimeout(done,1000-(performance.now()-start)));
  await shot('one-second');
  await page.waitForFunction(()=>window.graphTimes.drawn);
  console.log('AT ONE SECOND',await page.evaluate(()=>JSON.stringify(window.graphTimes)));
}
