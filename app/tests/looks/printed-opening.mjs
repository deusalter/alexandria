// library empty do=tests/looks/printed-opening.mjs
import fs from 'node:fs';
import path from 'node:path';
import { exportManuscriptEpub } from '../../server/export/epub.mjs';
import { importEpubBuffer } from '../../server/epub.mjs';

export async function novel(dir, byline, title = 'Shore') {
  const at = path.join(dir,'manuscripts','ms-shore');
  fs.mkdirSync(at,{ recursive:true });
  fs.writeFileSync(path.join(at,'manuscript.json'), JSON.stringify({
    id:'ms-shore', title, kind:'novel', byline,
    chapters:[{ n:1, title:'Water', file:'01.md' },{ n:2, title:'Land', file:'02.md' }],
  }));
  fs.writeFileSync(path.join(at,'01.md'), 'Here is the shore. The footpath runs almost to the water, past the shingle and the two white houses.\n\nBeyond the headland the tide had turned. We pulled the boat out of the water and sat down to wait.');
  fs.writeFileSync(path.join(at,'02.md'), 'The fields were empty.');
  const epub = await exportManuscriptEpub(dir,'ms-shore');
  return importEpubBuffer(dir, epub.buffer, epub.filename);
}

export async function prepare(dir) {
  await novel(dir,'','Harbour');
  await novel(dir,'Robin Lake');
}

export default async function ({page,dir,shot}) {
  const home = path.join(dir,'books');
  const works = fs.readdirSync(home).filter(f=>f.startsWith('w-'));
  const texts = works.flatMap(work=>{
    const at = path.join(home,work,'text');
    return fs.readdirSync(at).filter(f=>f.endsWith('.json')).sort().map(file=>JSON.parse(fs.readFileSync(path.join(at,file))));
  });
  const open = async text => {
    await page.evaluate(id=>{ location.hash='#reader/'+id; },text.id);
    await page.waitForFunction(id=>AX.state.page?.flow?.active?.id===id,text.id);
    await page.evaluate(()=>document.fonts.ready);
  };
  await open(texts.find(t=>t.titlePage && t.title==='Harbour'));
  await page.waitForSelector('.book.title-leaf .text-head');
  await shot('unsigned');
  const first = texts.find(t=>t.title==='Water');
  await open(first);
  const column = page.locator('.book[data-text="'+first.id+'"] .column');
  const lines = await column.evaluate(col => [col.querySelector('.chap')?.textContent, col.querySelector('.text-title')?.textContent, col.querySelector('.blk')?._text]);
  if (lines[0] !== 'Chapter 1' || lines[1] !== 'Water' || !lines[2]?.startsWith('Here is the shore.')) throw Error('Incorrect chapter opening ' + JSON.stringify(lines));
  await open(texts.find(t=>t.titlePage && t.title==='Shore'));
  await page.waitForSelector('.book.title-leaf .text-head');
  if (await page.locator('.book.title-leaf .book-by').count()) throw Error('Repeated byline');
  const by = page.locator('.book.title-leaf .blk').first();
  await by.waitFor();
  if (!await by.evaluate(el=>getComputedStyle(el).textAlignLast==='center')) throw Error('Byline off centre');
}
