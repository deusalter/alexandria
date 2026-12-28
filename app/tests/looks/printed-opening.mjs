// export/ms-shore empty do=tests/looks/printed-opening.mjs
import fs from 'node:fs';
import path from 'node:path';
import { exportManuscriptEpub } from '../../server/export/epub.mjs';
import { importEpubBuffer } from '../../server/epub.mjs';

export async function prepare(dir, byline = 'Robin Lake') {
  const at = path.join(dir,'manuscripts','ms-shore');
  fs.mkdirSync(at,{ recursive:true });
  fs.writeFileSync(path.join(at,'manuscript.json'), JSON.stringify({
    id:'ms-shore', title:'Shore', kind:'novel', byline,
    chapters:[{ n:1, title:'Water', file:'01.md' },{ n:2, title:'Land', file:'02.md' }],
  }));
  fs.writeFileSync(path.join(at,'01.md'), 'Here is the shore. The footpath runs almost to the water, past the shingle and the two white houses.\n\nBeyond the headland the tide had turned. We pulled the boat out of the water and sat down to wait.');
  fs.writeFileSync(path.join(at,'02.md'), 'The fields were empty.');
  const epub = await exportManuscriptEpub(dir,'ms-shore');
  await importEpubBuffer(dir, epub.buffer, epub.filename);
}

export default async function ({page,dir,shot}) {
  for (const fmt of ['docx','pdf']) {
    await page.click('.press-kinds [data-id='+fmt+']');
    await page.waitForFunction(f => {
      const frame = document.querySelector('.press-frame:not(.coming)');
      return frame?.src.includes('format='+f) && !document.querySelector('.press-frame.coming') && AX.state.place.press.info;
    },fmt);
    await page.evaluate(() => document.querySelector('.press-frame').contentDocument.fonts.ready);
    await shot(fmt+'-title');
    await page.evaluate(() => {
      const d = document.querySelector('.press-frame').contentDocument;
      const p = Array.from(d.querySelectorAll('p')).find(x => x.textContent.replaceAll('\u00ad','').includes('Here is the shore'));
      (p?.closest('.book-sheet, section, .page') || p)?.scrollIntoView({block:'start'});
    });
    await shot(fmt+'-chapter');
  }
  const home = path.join(dir,'books');
  const at = path.join(home,fs.readdirSync(home).find(f=>f.startsWith('w-')),'text');
  const texts = fs.readdirSync(at).filter(f=>f.endsWith('.json')).sort().map(file=>JSON.parse(fs.readFileSync(path.join(at,file))));
  console.log('WALK opening',JSON.stringify(texts.map(t=>[t.id,t.label,t.title,t.blocks.map(b=>b.text?.slice(0,24))])));
  const chapter = texts.find(t=>t.blocks.some(b=>b.text?.includes('Here is the shore')));
  const open = async text => {
    await page.evaluate(id=>{ location.hash='#reader/'+id; },text.id);
    await page.waitForFunction(id=>AX.state.page?.flow?.active?.id===id,text.id);
    await page.evaluate(()=>document.fonts.ready);
  };
  await open(texts[0]);
  await page.waitForSelector('.book.title-leaf .text-head');
  if (await page.locator('.book.title-leaf .book-by').count()) throw Error('Repeated byline');
  await shot('title');
  await open(chapter);
  const start = page.locator('.book[data-text="' + chapter.id + '"] .column');
  const lines = await start.evaluate(col => [col.querySelector('.chap')?.textContent, col.querySelector('.text-title')?.textContent, col.querySelector('.blk')?._text]);
  if (lines[0] !== 'Chapter 1' || lines[1] !== 'Water' || !lines[2]?.startsWith('Here is the shore.')) throw Error('Incorrect chapter opening ' + JSON.stringify(lines));
}

