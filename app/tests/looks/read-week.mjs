// A week in an invented library. Run with look-on-github.mjs library empty do=tests/looks/read-week.mjs.
import fs from 'node:fs';
import path from 'node:path';

import { authenticateContext, startRealServer, createSampleEpub, pressShortcut, selectSubstringInBlock } from '../ui-harness.mjs';
import { pdf } from '../fixtures/vault-of-everything.mjs';



const shore = [
  'A line of green paint ran the length of the boat. At dusk we pushed away from the bank and the sound of the river changed.',
  'All winter the ferryman kept a blue saucer on the windowsill. Into it he dropped the coins that had crossed the water twice.',
  'The last passenger was a boy carrying a clock under one arm. Nobody could remember having seen him on the outward journey.',
  'There were two villages here before the reservoir. They had shared a school, a common pasture and a small cemetery beside the old road.',
  'In the hour before dawn I woke to the sound of nails being driven into wood, a sound as regular as the swing of the pendulum.',
  'The bell lay flat in the mud, half full of rain. A kingfisher flew out from under the bridge and neither of us spoke.',
];
const titles = ['The Soundings', 'A Foreign Port', 'Tides', 'The Other Bank', 'Salt Wind', 'The Bell Book'];
function files() {
  const book = (i, chapters) => ({ name: titles[i] + '.epub', mimeType: 'application/epub+zip', buffer: createSampleEpub({ title: titles[i], author: ['Janet Eaves', 'Simon Grey', '', 'Anna Lake', 'Paul Reid', 'Walter Bell'][i], chapters }) });
  return [
    book(0, [{ title: 'I', body: shore.flatMap((s,i) => ['THE SOUNDINGS     ' + (i+13), s.replace(/(.{27,38}) /g,'$1<br/>').replace('river', 'riv-<br/>er')]) }]),
    book(1, [{ title: 'Section0001', body: [shore.join('') + '<br/><br/>' + shore.join('')] }]),
    { name: 'Tides.pdf', mimeType: 'application/pdf', buffer: pdf() },
    book(3, Array.from({ length: 96 }, (_,n) => ({ title: 'Chapter ' + (n+1), body: Array.from({length: 86}, (_,i) => shore[(i+n)%6] + ' ' + shore[(i+n+3)%6]) }))),
    book(4, [{ title: 'The Last Net', body: ['Under the pier<br/>the gulls have built a town<br/>of old umbrellas.', 'At noon the masts<br/>are straight as pins.<br/>My mother lays a table for the wind.', 'The nets are dry.<br/>The men have gone.<br/>What holds the sea together?'] }]),
    book(5, [{ title: 'The watch', body: [shore[5] + '<a href="ch2.xhtml#e1" role="doc-noteref"><sup>1</sup></a>', ...shore.slice(0,5)] }, { title: 'Notes', body: ['<span id="e1">1. The chapel bell was recovered in 1896. It is now at the school.</span>'] }]),
  ];
}
const log = [];
const out = process.argv.find(s => s.startsWith('out='))?.slice(4) || 'pictures';
process.once('exit', () => fs.appendFileSync(path.join(out, 'said.txt'), log.join('\n') + '\n'));
const start = Date.UTC(2026,9,12,19);

export default async function walk({page:p, dir, base}) {
  await p.addInitScript(start => {
    const RealDate = Date;
    let offset = start - Date.now();
    window.setDay = now => { offset = now - RealDate.now(); };
    window.Date = class extends RealDate {
      static now() { return RealDate.now() + offset; }
      constructor(...args) { super(...(args.length ? args : [RealDate.now() + offset])); }
    };
  },start);
  await p.route('**/api/summon', r=>r.fulfill({contentType:'text/event-stream',body:'event: delta\ndata: {"text":"The ferryman keeps a record of returns, not departures."}\n\nevent: done\ndata: {}\n\n'}));
  p.on('response',r=>{if(r.url().includes('/api/import') || r.status()>=400) log.push(r.status()+' '+new URL(r.url()).pathname);});
  await p.route('**/api/agents', r => r.fulfill({json:[{id:'claude',installed:true,signedIn:true}]}));
  p.setDefaultTimeout(4800);
  p.setDefaultNavigationTimeout(30000);
  const books = files();
  p.on('pageerror',e=>log.push('app '+e.message.slice(0,170)));
  const limit = setTimeout(()=>{ fs.writeFileSync(path.join(out,'said.txt'),log.join('\n')+'\n'); process.exit(1); }, 280000);
  limit.unref();
  for (const [theme,light,width,height] of [['mordant','day',1280,800], ['legenda','night',1920,1080]]) {
    const home = path.join(dir,theme); fs.mkdirSync(home,{recursive:true});
    const srv = await startRealServer({archiveDir:home, keepArchive:true}), {baseUrl} = srv;
    let now = start, n = 0;
    const at = async time => { now = time; await p.evaluate(time=>window.setDay?.(time),now); };
    const read = async () => { await at(now + 27000); await p.evaluate(() => new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))); };
    const on = s => p.locator(s).first();
    const key = async k => { ++n; await pressShortcut(p,k,{waitGuard:k.length===1}); };
    const click = async el => { ++n; await el.click(); };
    const snap = async name => {
      log.push('snapshot '+theme+' '+name+' '+n);
      
      await p.screenshot({path:path.join(out,theme+'-'+name+'-'+n+'.png'),timeout:6000});
    };
    const info = async stage => log.push([theme,stage,n,await p.evaluate(()=>location.hash+' '+(document.querySelector('.read-foot, .lib-go, .fi-list')?.innerText||'').slice(0,140).replace(/\s+/g,' '))].join(' '));
    const library = async () => {
      if (!await on('.page.library').isVisible()) {
        await p.mouse.move(60,32);
        await click(on('#places a[href="#library"]'));
      }
      await on('.lib-title').waitFor({state:'attached'});
    };
    const open = async i => {
      await library();
      const id = await p.evaluate(t => window.ALEXANDRIA.works.find(w=>w.title.toLowerCase().includes(t.toLowerCase()))?.id, titles[i]);
      if (!id) throw Error('Absent '+titles[i]);
      const cover = on('#book-'+id);
      n+=2;
      await cover.dblclick();
      await on('.page.reader .book, .page.reader .scroller canvas, .reading-host .column').waitFor();
      await read();
      await info(titles[i]);
    };
    const choose = async (words,action) => {
      const b = await p.evaluate(s=>[...document.querySelectorAll('.column [data-block]')].find(e=>e._text?.includes(s))?.dataset.block,words);
      if (!b) throw Error('Could not find '+words);
      ++n; await selectSubstringInBlock(p,'[data-block="'+b+'"]',words);
      await click(p.locator('.selbar:visible').getByRole('button',{name:action,exact:true}));
    };
    const note = async (s,body) => {
      await choose(s,'Note');
      await p.waitForFunction(()=>document.activeElement?.matches('.nt'));
      ++n; await p.keyboard.insertText(body); await key('Escape');
      await p.waitForFunction(s=>[...document.querySelectorAll('.nt')].some(e=>e.innerText.includes(s)), body);
      await read();
    };
    const find = async q => {
      await key('Control+k'); ++n; await on('#finder input').fill(q);
      await p.waitForFunction(() => document.querySelector('.fi-list[aria-busy=false]') && document.querySelectorAll('.fi-hit, .fi-none').length);
      log.push(theme+' '+q+' '+n+' '+(await on('#finder').innerText()).replace(/\s+/g,' ').slice(0,290));
    };
    const day = async (i,what,fn) => {
      log.push(theme+' starting '+what);
      const before=n;
      await at(start + i*86400000 + n*60000);
      try { await fn(); await info(what); }
      catch(e) {
        log.push(theme+' '+what+' '+e.message.slice(0,270)+' '+(await p.locator('body').innerText()).slice(0,225));
        await snap('stuck-'+what).catch(e=>log.push(e.message.slice(0,144)));
        await p.goto(baseUrl+'/ui/index.html?theme='+theme+'&light='+light+'#library');
      }
      log.push(theme+' '+what+' presses '+(n-before));
    };
    try {
      await p.setViewportSize({width,height});
      await authenticateContext(p.context(),{token:srv.token,baseUrl});
      await at(start);
      await p.goto(baseUrl+'/ui/index.html?theme='+theme+'&light='+light+'&nohint#library');
      await day(0,'arrive',async()=>{
        await on('.lib-start .lib-title').waitFor({state:'attached'});
        ++n; await p.locator('.lib-picker').first().setInputFiles(books.map(b=>({...b,buffer:Buffer.from(b.buffer)})));
        await p.waitForFunction(()=>window.ALEXANDRIA?.works?.length>=6,null,{timeout:28000});
        await library(); await snap('shelf');
      });
      log.push(theme+' '+JSON.stringify(await p.evaluate(()=>window.ALEXANDRIA?.works.map(w=>[w.title,w.id]))));
      await day(0,'broken',async()=>{await open(0); await snap('broken'); await key('PageDown'); await library();});
      await day(0,'glued',async()=>{await open(1); await snap('glued'); await library();});
      await day(1,'tuesday',async()=>{
        await open(3);
        await note('blue saucer on the windowsill','Check the fare against the return ledger.');
        await choose('a clock under one arm','Mark'); await on('mark.hl').waitFor();
        await snap('noted');
        await key('PageDown'); await read(); await key('PageDown'); await read(); await info('left');
        await library();
      });
      await day(2,'pdf',async()=>{await open(2); await key('PageDown'); await read(); await snap('pdf'); await library();});
      await day(3,'back',async()=>{
        await open(3); await info('returned'); await snap('returned');
        await key('p'); await read(); await key('PageDown'); await read();
        await key('F11'); await p.waitForFunction(()=>!!document.fullscreenElement);
        await read(); await snap('full'); await key('F11'); await p.waitForFunction(()=>!document.fullscreenElement);
        await library();
      });
      await day(4,'endnotes',async()=>{
        await open(5); await note('kingfisher flew out','Is the bell still there?');
        await click(on('.fnref')); await read(); await snap('endnote'); await key('Escape');
      });
      await day(4,'answer',async()=>{
        if (!await on('.page.reader').isVisible()) await open(5);
        await choose('coins that had crossed the water twice','Ask');
        ++n; await on('.dl-line').fill('Why keep those coins?'); await key('Enter');
        await on('.ans-body').filter({hasText:'departures'}).waitFor(); await read(); await snap('answer');
        await key('Escape'); await library();
      });
      await day(5,'poems',async()=>{await open(4); await key('End'); await read(); await snap('finish'); await library(); await info('finished');});
      await day(6,'half',async()=>{await find('blue dish windowsill'); await snap('half'); await key('Escape'); await find('blue saucer'); await snap('found'); await key('Enter'); await read(); await info('found-it');});
      await day(6,'note',async()=>{await find('return ledger'); await snap('ledger'); await key('Enter'); await read(); await snap('note');});
      log.push(theme+' notes '+JSON.stringify(fs.readdirSync(path.join(home,'notes')).map(f=>fs.readFileSync(path.join(home,'notes',f),'utf8').slice(0,460))));
    } finally { await p.goto('about:blank'); await srv.stop(false); }
  }
  clearTimeout(limit);
  await p.goto(base+'/ui/index.html#library');
}
