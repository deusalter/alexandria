// Made-up manuscripts for a walk through Studio. No files from a real archive.
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import { p, says } from '../helpers/word-draft.mjs';

const titles = 'The Ferry|Cold Harbour|November Rent|The Salt House|The Chain|Signs of Snow|A Letter|The Apprentice|Sunday|The Departure|Flood Marks|The Brass Bell|Sunday Clothes|An Empty Cart|By the Quay|Missing Pages|Three Keys|The Customs House|The Crossing|Night Watch|The Harbourmaster|A Paper Boat|The Sounding Line|Borrowed Light|The Beacon|A Name in Ink|The Diving Bell|The Landing|By Morning|The White Dog|A Parcel|Ice Floes|The Footbridge|The Second Clock|Beyond the Lock|Steam|The Last Pilot|The Wreck|The Hearing|Northbound'.split('|');
const parts = ['Part One', 'Part Two', 'Part Three', 'Part Four'];
const names = 'Mara Felix Rose Elias Ruth Lily Nell Edna Henry Bram'.split(' ');
const places = 'weir quay bridge jetty terrace landing inn mill cabin church market forge office wharf foundry house yard steps shed field'.split(' ');
const objects = 'compass pencil watch coin letter lantern map buckle button glove needle whistle photograph ticket envelope key seal ledger mirror bottle'.split(' ');
const make = (n, md) => {
  const name = md ? 'Vivien' : 'Corin', title = titles[n-1], first = (md ? 'West' : 'East') + ' bank, day ' + n + '. ';
  const prose = Array.from({length:20}, (_,j) => {
    const person = names[(j+n)%10], place = places[(j*3+n)%20], thing = objects[(n*7+j)%20];
    return person + ' had left the ' + thing + ' beside the ' + place + '. ' + ['I could not think what to do with it.', 'We might have missed it in the rain.', 'The tide was already turning.', 'There was still a little light.', 'Someone had been here before us.'][(j+n)%5] + ' The river carried a strip of yellow light under the arch and broke it into a hundred pieces against the stones. Entry ' + n + ' in the register, line ' + (j+1) + '.';
  });
  return { title, n, first, opening: name + ' came down to the river for the last time.', italic: 'Remember the tide', note: 'Log for passage ' + n + ' was copied at noon.', comment: n%10===3 ? 'Check the tide on day ' + n + ' against the tables.' : '', prose };
};
const fresh = Array.from({length:8},(_,i) => 'On the ' + ['first','second','third','fourth','fifth','sixth','seventh','last'][i] + ' morning we walked along the towpath before dawn. We stopped at the bend to listen for the sound of oars. The reeds leaned across the water and no boat came.').join('\n\n');
const wordns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
function asWord(chs) {
  const z = new AdmZip(), put = (name,s) => z.addFile(name,Buffer.from(s));
  const root = (tag,body) => '<w:'+tag+' xmlns:w="'+wordns+'">'+body+'</w:'+tag+'>';
  const rels = list => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+list.map(([name,target],i)=>'<Relationship Id="rId'+(i+1)+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'+name+'" Target="'+target+'"/>').join('')+'</Relationships>';
  put('_rels/.rels',rels([['officeDocument','word/document.xml']]));
  const more = ['styles','footnotes','comments'];
  put('word/_rels/document.xml.rels',rels(more.map(n=>[n,n+'.xml'])));
  put('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+['document',...more].map(n=>'<Override PartName="/word/'+n+'.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.'+(n==='document'?'document.main':n)+'+xml"/>').join('')+'</Types>');
  put('word/styles.xml',root('styles',['Normal','Title','Heading1','Heading2'].map(s=>'<w:style w:type="paragraph" w:styleId="'+s+'"><w:name w:val="'+s.replace('Heading','heading ')+'"/></w:style>').join('')));
  put('word/footnotes.xml',root('footnotes',chs.map(c=>'<w:footnote w:id="'+c.n+'">'+p('<w:r><w:footnoteRef/></w:r>'+says(c.note))+'</w:footnote>').join('')));
  put('word/comments.xml',root('comments',chs.filter(c=>c.comment).map(c=>'<w:comment w:id="'+c.n+'" w:author="Editor">'+p(says(c.comment))+'</w:comment>').join('')));
  put('word/document.xml',root('document','<w:body>'+p(says('The Ferry Register'),'Title')+chs.map(c=>{
    const n = c.n, heading = (n%10===1 ? p(says(parts[(n-1)/10]),'Heading1') : '') + p(says(c.title),'Heading2');
    const open = c.comment ? '<w:commentRangeStart w:id="'+n+'"/>'+says(c.opening)+'<w:commentRangeEnd w:id="'+n+'"/><w:r><w:commentReference w:id="'+n+'"/></w:r>' : says(c.opening);
    return heading + p(says(c.first)+open) + p('<w:r><w:rPr><w:i/></w:rPr><w:t>'+c.italic+'</w:t></w:r>'+says('.')+'<w:r><w:footnoteReference w:id="'+n+'"/></w:r>') + c.prose.map((t,i)=>(i===10?p(says('***')):'')+p(says(t))).join('');
  }).join('')+'</w:body>'));
  return z.toBuffer();
}
const chapterMd = c => ['## '+c.title,c.first+c.opening,'*'+c.italic+'*.',...c.prose.slice(0,10),'***',...c.prose.slice(10)].join('\n\n');
const pathFor = (dir,c) => path.join(dir,String(c.n).padStart(2,'0')+' '+c.title+'.md');

const tokens = s => (s.match(/[\p{L}\p{N}]+/gu)||[]);
const norm = s => tokens(s).join(' ');
const starts = /^(?:East bank|West bank|Corin |Vivien |Remember the tide|On the |(?:Mara|Felix|Rose|Elias|Ruth|Lily|Nell|Edna|Henry|Bram) had left)/;
const bodyOf = c => [c.first+c.opening,c.italic+'.',...c.prose];
function checkWords(stage, data, chs, edited) {
  const expect = chs.slice();
  if(edited) { [expect[22],expect[23]]=[expect[23],expect[22]]; [expect[5],expect[6]]=[expect[6],expect[5]]; }
  let paragraphs = expect.flatMap(bodyOf);
  if(edited) paragraphs.push(...fresh.split('\n\n'));
  const a = tokens(paragraphs.join(' ')), b = tokens(data.lines.filter(l=>!/^about [0-9,]+ words$|^Chapter [0-9]+$|^## /.test(l)).join(' '));
  const miss = a.findIndex((v,i)=>v!==b[i]);
  const counts = new Map(); for (const x of a) counts.set(x,(counts.get(x)||0)+1); for(const x of b) counts.set(x,(counts.get(x)||0)-1);
  const delta = [...counts].filter(x=>x[1]);
  console.log('WALK',stage,JSON.stringify({expected:a.length,found:b.length,exact:miss<0&&a.length===b.length,first:miss<0?null:[miss,a.slice(miss,miss+8),b.slice(miss,miss+8)],delta:delta.slice(0,9),missing:delta.reduce((s,[k,n])=>s+Math.max(0,n),0),extra:delta.reduce((s,[k,n])=>s+Math.max(0,-n),0),italics:data.italics,scenes:data.scenes,notes:data.notes.length,exactNotes:chs.filter(c=>data.notes.some(s=>norm(s)===norm(c.note))).length,comments:data.comments,order:data.lines.filter(x=>/^(East|West) bank/.test(x)).map(x=>x.match(/day (\d+)/)?.[1]).join(','),other:data.other?.slice(0,4)}));
}
function onDisk(dir,ms) {
  const folder = path.join(dir,'manuscripts',ms);
  const meta = JSON.parse(fs.readFileSync(path.join(folder,'manuscript.json')));
  const content = meta.chapters.map(c=>fs.readFileSync(path.join(folder,c.file),'utf8')).join('\n\n');
  const paras = content.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const plain = paras.filter(l=>!l.startsWith('[^') && !/^\*\s*\*\s*\*$/.test(l)).map(l=>l.replace(/\[\^[^\]]+\]/g,'').replaceAll('*',''));
  console.log('WALK disk',meta.title,meta.parts?.length,meta.chapters.length,meta.chapters.map(c=>c.title).join('|'));
  return {lines:plain,other:plain.filter(t=>!starts.test(t)),notes:paras.filter(l=>l.startsWith('[^')).map(l=>l.replace(/^.*?\]:\s*/,'')),italics:(content.match(/\*Remember the tide\*/g)||[]).length,comments:(content.match(/Check the tide/g)||[]).length,scenes:paras.filter(l=>/^\*\s*\*\s*\*$/.test(l)).length};
}
async function readOutput(page, buffer, format) {
  const zip = new AdmZip(buffer), get = name=>zip.getEntry(name)?zip.readAsText(name):'';
  if(format==='docx') {
    const xml = get('word/document.xml'), notes = get('word/footnotes.xml');
    const paras = s => [...s.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map(m=>m[0]);
    const txt = s => [...s.matchAll(/<w:t(?: [^>]+)?>(.*?)<\/w:t>/gs)].map(m=>m[1]).join('').trim();
    const lines = paras(xml).filter(x=>!/<w:pStyle w:val="(?:Heading\d|Title|Subtitle|SceneBreak|Chapter\w*|Part\w*)"/.test(x)).map(txt).filter(Boolean);
    return {lines,other:lines.filter(l=>!starts.test(l)),notes:paras(notes).map(txt).filter(Boolean),italics:paras(xml).filter(x=>x.includes('Remember the tide')&&x.includes('<w:i/>')).length,scenes:(xml.match(/w:val="SceneBreak"/g)||[]).length,comments:(get('word/comments.xml').match(/Check the tide/g)||[]).length};
  }
  const op = zip.getEntries().find(x=>x.entryName.endsWith('.opf')).entryName;
  const files = await page.evaluate(xml=>{
    const d = new DOMParser().parseFromString(xml,'application/xml');
    return [...d.querySelectorAll('itemref')].map(r=>d.getElementById(r.getAttribute('idref'))?.getAttribute('href'));
  },get(op));
  const contents = files.filter(Boolean).map(f=>get(path.posix.join(path.posix.dirname(op),f)));
  return page.evaluate(parts=>{
    const data = {lines:[],notes:[],italics:0,scenes:0,comments:0,other:[]};
    for(const part of parts){
      const d = new DOMParser().parseFromString(part,'text/html');
      data.comments+=(d.body.textContent.match(/Check the tide/g)||[]).length;
      data.scenes+=d.querySelectorAll('.scene-break').length;
      data.italics+=[...d.querySelectorAll('em,i')].filter(el=>el.textContent.includes('Remember the tide')).length;
      d.querySelectorAll('.fn-mark,.footnote a,.scene-break').forEach(el=>el.remove());
      d.querySelectorAll('.footnote').forEach(el=>{data.notes.push(el.textContent.trim());el.remove();});
      if(!part.includes('bank, day')&&!part.includes('Entry ')&&!part.includes('towpath')) continue;
      for(const p of d.querySelectorAll('p')) if(p.textContent.trim())data.lines.push(p.textContent.trim());
    }
    return data;
  },contents);
}

export default async function walk({page:q,dir,shot=async()=>{}}) {
  const log = (...args) => console.log('WALK',...args);
  const panel = q.locator('.desk-panel[aria-label="Contents"]'), chapters = panel.locator('.pp-row.chapter');
  const find = q.locator('[aria-controls=find-list][role=combobox]');
  const current = async () => panel.locator('.pp-row[aria-selected=true]').getAttribute('aria-label');
  const waitBook = () => q.waitForFunction(()=>document.activeElement?.closest('.cm-content') && AX.state.page?.view);
  const source = fs.mkdtempSync(path.join(path.dirname(dir),'book-files-'));
  const folder = path.join(source,'The Second Bank'); fs.mkdirSync(folder);
  let stage = '', count=0, typed=0;
  const mark = next => {if(stage)log('presses',stage,count,'typed',typed); stage=next; count=typed=0;};
  const press = async (...keys) => {for(const key of keys){await q.keyboard.press(key); count++;}};
  const click = async locator => {await (typeof locator === 'string'?q.locator(locator):locator).click(); count++;};
  const type = async s => {await q.keyboard.type(s); typed+=s.length;};
  const open = async (button,file) => {
    const [picker]=await Promise.all([q.waitForEvent('filechooser'),click(q.getByRole('button',{name:button,exact:true}))]);
    await picker.setFiles(file); count++;
  };
  const stageShot = async s => {await q.evaluate(()=>document.fonts.ready);await shot(s);};
  const result = async () => q.waitForFunction(()=>document.querySelector('.bring-row')||document.querySelector('.bring-said')?.textContent.includes('could not'));
  const read = () => q.locator('.bring-said').textContent();
  for(const md of [false,true]) {
    const label = md?'markdown':'word', chs = Array.from({length:md?26:40},(_,i)=>make(i+1,md));
    try {
      mark(label+' import');
      if(!md) await click('.begin-bring');
      else {
        await press('Control+k'); await type('bring in'); await click(q.getByText('Bring in a draft',{exact:true}).first());
      }
      await q.waitForSelector('.bring-none');
      if(md) {
        const zip = new AdmZip();
        for(const c of chs){const file=pathFor(folder,c);fs.writeFileSync(file,chapterMd(c));zip.addLocalFile(file);}
        await open('Choose a Scrivener project', folder); await result(); log('folder',await read());
        await stageShot('folder');
        mark('zip');
        await open('Choose a file',{name:'The Second Bank.zip',mimeType:'application/zip',buffer:zip.toBuffer()}); await result();
        log('zip',await read());
        if(!await q.locator('.bring-row').count()) {
          await stageShot('zip');
          mark('combined file');
          const combined='# The Second Bank\n\n'+fs.readdirSync(folder).sort().map(f=>fs.readFileSync(path.join(folder,f),'utf8')).join('\n\n');
          await open('Choose a file',{name:'The Second Bank.md',mimeType:'text/markdown',buffer:Buffer.from(combined)});
        }
      } else await open('Choose a file',{name:'The Ferry Register.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:asWord(chs)});
      await q.waitForSelector('.bring-row');
      log(label,'preview',await q.locator('.bring-row').count(),'parts',await q.locator('.bring-part').count(),'warnings',await q.locator('.bring-warn').allTextContents());
      if(!md)await stageShot('word-draft');
      if(md) await stageShot('chapter-names');
      await click('.bring-do .primary'); await waitBook();
      const ms=await q.evaluate(()=>location.hash.split('/')[1]);
      checkWords(label+' imported',onDisk(dir,ms),chs,false);
      mark('chapter 23');
      await press('Alt+c','2','3'); log('23',await current());if(md)await stageShot('repeated');await press('Enter'); await waitBook();
      mark('move two');
      await press('Alt+c');log('move from',await current());
      await press('Alt+ArrowDown');log('move to',await current());
      await click(chapters.nth(5));await press('Alt+ArrowDown');log('second move',await current());await press('Enter');await waitBook();
      mark('split');
      await press('Control+f'); await find.waitFor(); await type('Entry 9 in the register, line 10');
      await q.waitForSelector('#find-list .pp-row.words');await press('Enter');await waitBook();await press('End','Control+Enter');
      await type('Under the Pier');await press('Enter');
      mark('join');
      await press('Alt+c');log('after split',await chapters.count());await click(chapters.filter({hasText:'Sunday Clothes'})); log('join',await current());
      
      await click(panel.getByRole('button',{name:'Join',exact:true}));log('after join',await chapters.count());await press('Escape');await waitBook();
      mark('write');
      await press('Control+End','Enter','Enter');
      for (const [index,para] of fresh.split('\n\n').entries()) { if(index) await press('Enter','Enter'); await type(para); }
      log('new page in editor',await q.evaluate(()=>[document.activeElement.className,AX.state.page.view.state.doc.toString().slice(-135)]));
      await press('Control+s');
      const saved = () => onDiskQuiet(dir,ms).includes('last morning we walked');
      for(let i=0;i<100&&!saved();i++) await new Promise(r=>setTimeout(r,50));
      log('insert',fresh.length,tokens(fresh).length,saved());
      checkWords(label+' edited',onDisk(dir,ms),chs,true);
      mark('find name');
      await press('Control+f'); await find.waitFor();await type(md?'Vivien':'Corin');
      await q.waitForFunction(w=>document.querySelector('#find-list b')?.textContent===w,md?'Vivien':'Corin');
      log('find',await q.locator('#find-list .pp-row').count(),'chapters',await q.locator('#find-list .pp-head').count());
      await press('Escape');await waitBook();
      mark('export Word');
      await press('Alt+c');await click('.pp-out a[href^="#export/"]');
      for(const fmt of ['docx','epub']) {
        if(fmt==='epub')mark('export EPUB');
        await click('.press-kinds [data-id='+fmt+']');
        await q.waitForFunction(f=>document.querySelector('.press-frame:not(.coming)')?.src.includes('format='+f)&&!document.querySelector('.press-frame.coming')&&AX.state.place.press.info,fmt,{timeout:60000});
        const [d]=await Promise.all([q.waitForEvent('download',{timeout:60000}),click('.press-do .primary')]);
        const data=await readOutput(q,fs.readFileSync(await d.path()),fmt);
        log('download',d.suggestedFilename());
        checkWords(label+' '+fmt,data,chs,true);
      }
      mark('');
    } catch(e) {
      log('FAIL',label,stage,q.url().split('#')[1],e.stack?.slice(0,650));
      await stageShot(label+'-stuck');throw e;
    }
  }
}
function onDiskQuiet(dir,ms){
  const at=path.join(dir,'manuscripts',ms), meta=JSON.parse(fs.readFileSync(path.join(at,'manuscript.json')));
  return fs.readFileSync(path.join(at,meta.chapters.at(-1).file),'utf8');
}

