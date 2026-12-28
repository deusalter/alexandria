// studio/new empty mordant day 1280x800 do=tests/looks/forty-chapters.mjs
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';

const book = 'The Outgoing Tide', author = 'Avery Quill';
const parts = ['Coast', 'Inland', 'Return'];
const names = 'The Last Ferry|Firelight|The Second Key|Salt|A House with Two Doors|Earthworks|The Evening Tide|A Letter from the Pilot|Field Notes|The Boatman|Sails|The Unpaid Fare|The Buoy|Across the Flats|Crows|Winter Lodgings|A Compass|Butterflies|The Watch|Elderflower|Evening Paper|Mile End|The Trouble with the Map|The Quay|Postmarks|Telling Time|The Longest Way Back to the Place We Had Left Behind|The Return Ticket|Low Water|Mercury|The Rival|Seven Bells|Sunday|Moorings|A Second Crossing|October|On the Bridge|The Next Tide|The Night Ferry|Home'.split('|');
const part = i => i < 13 ? 0 : i < 27 ? 1 : 2;
const passages = [
  'The ferry had gone. On the quay a child was walking patiently around a puddle, holding one end of a string. The other end ran all the way to the lamp above the ticket office.',
  'In the narrow street behind the inn we found a man selling maps. He had drawn them himself from memory, and none showed the way to the station. He offered to put it in for another penny.',
  '“It is a question of where you stand,” Nell said. She turned the paper over and began drawing on the back, her pencil following the shadow of her hand.',
  'From the upper window I could see the steps leading down to the water. Somebody had painted a number on each of them. Before long I could see only the top three.',
  'The tide brought in a little wooden horse. For a long while it held its head above the water, then it went under without a sound.',
  'We had come this far without a word of the letter. Now, with no one near enough to hear us, she reached into the pocket of her coat and brought it out.',
  'We read the letter twice. At the bottom, in a different hand, was a small drawing of a bird in flight. I had seen it once before on the wall of a waiting room.',
  'There was still time. The ticket office would open at six, and in the hour that remained we could walk the whole length of the harbour and back again.'
];
const chapters = names.map((name,i) => [
  ...(i ? ['The ledger for day ' + (i+1) + ' lay open on the table.'] : []),
  ...Array.from({length: 8}, (_,j)=>passages[(i+j)%8]),
  ...(i===0 ? ['*Wait for the tide.*','***','Two lines in **blue ink** ran across the page.','*The salt in the air,  \nThe sand in my shoes.*'] : []),
  i===39 ? 'We were home at last.' : 'I put ticket number ' + (i+1) + ' in my pocket.'
].join('\n\n'));
const read = f=>JSON.parse(fs.readFileSync(f,'utf8'));
const strip = s=>String(s).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,'');
const out = path.resolve(process.argv.find(a=>a.startsWith('out='))?.slice(4)||'pictures');
export default async function({page:p,shot,dir}) {
  const report = [];
  const note = (...a)=>{report.push(a.join(' ')); console.log('WALK',...a);};
  const step = async (label,f)=>{try {await f();} catch(e){note(label, e.message.split('\n')[0],p.url().split('#')[1]);await shot(label+'-stopped').catch(()=>{});}};
  const route = async hash=>p.evaluate(s=>{location.hash='#'+s;},hash);
  const files = {};
  const folder = path.join(dir,book);
  const check = (place,text)=>{
    const plain=strip(text), missing=names.filter(t=>!plain.includes(strip(t)));
    const bodies=chapters.map(s=>strip(s)).filter(t=>plain.includes(t)).length;
    const counts = passages.map(s=>plain.split(strip(s)).length-1);
    note(place, 'names',40-missing.length,'whole texts',bodies,'of 40; paragraphs',counts.join('/'));
    note('  parts',parts.map(s=>plain.split(strip(s)).length-1).join('/'),'title',plain.includes(strip(book)),'author',plain.includes(strip(author)),'ending',plain.includes('wewerehomeatlast'));
  };
  for (const name of parts) fs.mkdirSync(path.join(folder,name),{recursive:true});
  names.forEach((t,i)=>fs.writeFileSync(path.join(folder,parts[part(i)],(i+1)+' '+t+'.md'),chapters[i]));
  const editor = async ()=> {
    await p.waitForFunction(()=>window.AX?.state.page?.view && document.querySelector('.writing-page .cm-content'));
    const id=await p.evaluate(()=>location.hash.split('/')[1]), root=path.join(dir,'manuscripts',id);
    const meta=read(path.join(root,'manuscript.json')), rows=meta.chapters;
    note('Studio',meta.title,meta.byline,meta.kind,rows.length,'chapters',meta.parts?.map(x=>x.title).join('/')||'no parts');
    note('  first titles',rows.slice(0,4).map(c=>c.title).join(' / '));
    const texts = rows.map(c=>fs.readFileSync(path.join(root,c.file),'utf8').trim());
    note('  exact bodies',texts.filter((s,i)=>s===chapters[i]).length,'first 95',texts[0].slice(0,95));
    note('  first ending',texts[0].slice(-155).replaceAll('\n','|'));
    check('Studio',[meta.title,meta.byline,...(meta.parts||[]).map(r=>r.title),...rows.map(c=>c.title),...texts].join(' '));
    return id;
  };
  let id;
  await step('folder',async()=>{
    await p.waitForSelector('.begin-bring',{timeout:3500}).catch(()=>{});
    await shot('01-new');
    if(await p.locator('.begin-bring').isVisible()) await p.click('.begin-bring'); else {note('direct route to bring-in');await route('bring-in');}
    const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.getByRole('button',{name:'Bring in a folder'}).click()]);
    await pick.setFiles(folder);
    await p.waitForSelector('.bring-row');
    note('Import',await p.locator('.bring-row').count(),'chapters',await p.locator('.bring-part').count(),'parts');
    await p.click('.bring-kind [data-id=novel]');
    await p.fill('.bring-by',author);
    await shot('02-novel');
    await p.click('.bring-do .primary');
    id=await editor();
    await shot('03-studio');
    const link=p.locator('a[href^="#export/"]:visible').first();
    if(await link.isVisible()){note('Export link');await link.click();}else{note('Used Ctrl+E');await p.keyboard.press('Control+e');}
    if(!await p.waitForSelector('.press-hold',{timeout:4000}).catch(()=>null)){note('Direct route to export');await route('export/'+id);}
  });
  for (const format of ['pdf','epub','docx']) {
    if(!id) break;
    await step(format,async()=>{
      await p.click('.press-kinds [data-id='+format+']');
      const ok=await p.waitForFunction(f=>document.querySelector('.press-frame:not(.coming)')?.src.includes('format='+f)&&!document.querySelector('.press-frame.coming')&&!!window.AX?.state.place.press.info,format,{timeout:60000}).catch(()=>false);
      if(ok) {
        note(format,await p.evaluate(()=>{const {info,at}=AX.state.place.press;return 'opened at '+at+'/'+info.count+' starts '+info.starts.length+' '+info.starts.slice(0,4).map(s=>s.title+'@'+s.page).join(', ');}));
        await shot(format+'-arrival');
        await p.focus('.press-hold');
        await p.keyboard.press('Home');
        await shot(format+'-first');
        await p.keyboard.press('PageDown');
        await shot(format+'-next');
      } else note(format,'preview failed',await p.innerText('.press-say'));
      const [d]=await Promise.all([p.waitForEvent('download',{timeout:120000}),p.click('.press-do .primary')]);
      files[format]={name:d.suggestedFilename(),buffer:fs.readFileSync(await d.path())};
      note('Saved',d.suggestedFilename(),files[format].buffer.length);
    });
  }
  if(files.pdf) await step('paper',async()=>{
    const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf=await getDocument({data:Uint8Array.from(files.pdf.buffer),verbosity:0}).promise;
    const list=[];
    for(let n=1;n<=pdf.numPages;n++){
      const page=await pdf.getPage(n);
      const text=(await page.getTextContent()).items.map(i=>i.str).join(' ');
      list.push(text);
    }
    note('PDF pages',pdf.numPages,'blank',list.flatMap((t,i)=>t.trim()?[]:[i+1]).join(','));
    check('PDF',list.join(' '));
    for(let i=0;i<Math.min(10,list.length);i++)note('Page',i+1,list[i].slice(0,74),list[i].slice(-20));
    const {createCanvas}=await import('@napi-rs/canvas');
    const gallery=createCanvas(1800,3*830),g=gallery.getContext('2d');
    g.fillStyle='#aaa69f';g.fillRect(0,0,1800,2490);
    const idx=[1,2,3,4,5,6,7,8,9];
    for(const [i,n] of idx.entries()){
      const page=await pdf.getPage(n), size=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:Math.min(580/size.width,810/size.height)});
      const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
      await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
      g.drawImage(canvas,i%3*600+(600-canvas.width)/2,Math.floor(i/3)*830+10);
    }
    fs.writeFileSync(path.join(out,'paper.png'),gallery.toBuffer('image/png'));
    await pdf.destroy();
  });
  if(files.epub) await step('library',async()=>{
    const zip=new AdmZip(files.epub.buffer);
    const html=zip.getEntries().filter(e=>e.entryName.endsWith('.xhtml')).map(e=>zip.readAsText(e));
    check('EPUB',html.map(s=>s.replace(/<head>[^]*?<\/head>|<[^>]+>/g,'')).join(' '));
    await route('library');
    await p.click('.lib-do .lib-import');
    const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.getByText('Books from files',{exact:false}).first().click()]);
    await pick.setFiles({...files.epub,mimeType:'application/epub+zip'});
    const shelf=path.join(dir,'books');
    await p.waitForSelector('[id^="book-w-"],.lib-details[href^="#library/w-"]',{timeout:5000}).catch(()=>note('Book not immediately visible'));
    const work=fs.readdirSync(shelf).find(n=>n.startsWith('w-'));
    const at=path.join(shelf,work,'text');
    const rows=fs.readdirSync(at).filter(n=>n.endsWith('.json')).sort().map(n=>read(path.join(at,n)));
    note('Reader sections',rows.length,rows.slice(0,5).map(r=>[r.label,r.title].join(' ')).join(' / '));
    note('  middle',rows.slice(13,18).map(r=>[r.label,r.title].join(' ')).join(' / '));
    check('Reader',rows.map(t=>[t.title,...t.blocks.map(b=>b.text)].join(' ')).join(' '));
    const selected=p.locator('.lib-details[href^="#library/w-"]');
    if(!await selected.count()){note('Manual selection on shelf');await p.locator('[id="book-'+work+'"]').first().click({timeout:3000}).catch(()=>{});}
    await shot('library');
    if(await selected.count())await p.click('.lib-go .primary');
    else {note('Opened first section by address');await route('reader/'+rows[0].id);}
    await p.waitForFunction(()=>!!window.AX?.state.page?.flow?.active);
    note('Reader opens at',await p.evaluate(()=>AX.state.page.flow.active.id));
    await shot('reader-arrival');
    await p.keyboard.press('c');
    await p.waitForSelector('.page-panel:visible');
    await shot('reader-contents');
    const first=p.locator('.page-panel').getByText(names[0],{exact:false}).first();
    if(await first.count()) await first.click(); else {note('No first title in contents');await p.keyboard.press('Escape');await route('reader/'+rows.find(t=>t.title===names[0]).id);}
    await p.waitForFunction(()=>document.querySelector('.book .column')&& !document.querySelector('.page-panel:not([hidden])'));
    await shot('reader-chapter');
  });
  if(files.docx) await step('word',async()=>{
    const xml=new AdmZip(files.docx.buffer).readAsText('word/document.xml');
    const paragraphs=xml.split('</w:p>').map(s=>s.replace(/<[^>]*>/g,'')).filter(Boolean);
    note('Word',paragraphs.slice(0,6).join(' / ').slice(0,170));
    check('Word',paragraphs.join(' '));
    await route('studio/new');
    await p.click('.begin-bring');
    await p.waitForSelector('.bringin input[type=file]',{state:'attached'});
    await p.locator('.bringin input[type=file]').first().setInputFiles({...files.docx,mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
    await p.waitForFunction(()=>document.querySelector('.bring-row')&&!document.querySelector('.bringin.reading'));
    note('Word preview',await p.inputValue('.bring-title'),await p.inputValue('.bring-by'),await p.locator('.bring-row').count(),'chapters',await p.locator('.bring-part').count(),'parts');
    await shot('word-return');
    await p.click('.bring-do .primary');
    const returned=await editor();
    note('Separate manuscript',returned!==id);
  });
  const reportPage=await p.context().newPage();
  await reportPage.setContent('<body style="background:white;color:black;font:18px monospace;white-space:pre-wrap;overflow-wrap:anywhere;padding:20px"></body>');
  await reportPage.evaluate(t=>document.body.textContent=t,report.join('\n'));
  await reportPage.screenshot({path:path.join(out,'measurements.png'),fullPage:true});
  await reportPage.close();
}
