const action={};
// The page, its strip, its margin and the visiting threads.
const extras=[], drafts={}, scrolls={};
let annotations=[], selectAt=null, responseTimer=null, typingTimer=null, stripKey='';
function blockHTML(b){
  const s=A.textOf(b.id), notes=A.annotationsOn(b.id).filter(a=>a.target===b.id);
  const em=b.paragraphs ? (b.em||[]).flatMap((ranges,i)=>{
    const offset=b.paragraphs.slice(0,i).reduce((n,p)=>n+p.length+2,0);
    return ranges.map(pair=>pair.map(n=>n+offset));
  }) : b.em||[];
  const cuts=[...new Set([0,s.length,...notes.flatMap(a=>[a.start,a.end]),...em.flat()])].sort((a,b)=>a-b);
  let out='';
  for(let i=0;i<cuts.length-1;i++){
    const l=cuts[i],r=cuts[i+1],inside=notes.filter(a=>a.start<=l&&a.end>=r);
    let str=esc(s.slice(l,r));
    if(em.some(([x,y])=>x<=l&&y>=r))str='<em>'+str+'</em>';
    if(inside.length)str=`<mark data-notes="${inside.map(a=>a.id).join(' ')}">${str}</mark>`;
    out+=str;
  }
  annotations.push(...notes);
  return `<p data-id="${b.id}" class="${b.type||'foot'}">${b.speaker?'<b>'+b.speaker+'</b> ':''}${out}</p>`;
}
const original={};
function readPage(){
  selectAt=null;stripKey='';
  if(route==='summon')currentText='t-moby-dick-42';
  const edit=route==='studio',t=A.get(edit?chapter:currentText),work=A.get(edit?t.manuscriptId:t.workId);
  annotations=[];
  const paras=(t.text||t.opening||[]);
  if(edit)original[chapter]=paras.map(p=>p.replace(/\*/g,''));
  const text=edit?drafts[chapter]??paras.map(p=>`<p>${md(p)}</p>`).join(''):
    t.blocks.map(blockHTML).join('')+t.footnotes.map((b,i)=>`<h3>Footnote ${i+1}</h3>`+blockHTML(b)).join('');
  const dye=edit?'rose':kindDye(work.kind);
  main.innerHTML=`<div class="page ${edit?'draft':''}" data-source="${t.id}">
    <header class="runhead"><button data-act="choose" title="Other ${edit?'chapters':'texts'}">${esc(edit?work.title:work.short)}<i aria-hidden="true">⌄</i></button>
      <span>${edit?`<button data-act="history" title="Repository history">${esc(work.repo.branch)} @ ${work.repo.head.slice(0,7)}</button> · <b class="wc"></b>`:esc(t.author)}</span></header>
    <section class="opening"><div class="folio">${edit?'Chapter '+t.n+(t.text?'':' · opening only'):esc(t.label)}</div>
    <h1 class="woven">${esc(t.title)}</h1></section>
    <article ${edit?'contenteditable="true" spellcheck="false" aria-label="Manuscript"':''}>${text}</article>
    ${edit?'<div class="fray" aria-hidden="true"></div>':''}
    <aside class="margin"></aside><svg class="weft" aria-hidden="true"></svg></div>`;
  $('#controls').insertAdjacentHTML('beforeend',`<div class="strip ${dye}" title="The chapter as a warp. Drag the binding to move through it; pull the strip toward the wall to empty the room.">
      <canvas class="warp"></canvas><div class="raws"></div><canvas class="bind"></canvas></div>
    ${directions([['N','night','night'],['F','draw aside','focus'],['@','summon','compose'],['G','find in the room','toroom']])}`);
  nightLabel();
  const article=$('article'),bar=$('.strip'),bind=$('.bind');
  binding(bind);
  function progress(){
    const p=main.scrollTop/Math.max(1,main.scrollHeight-main.clientHeight);
    bind.style.transform=`translateY(${p*(bar.clientHeight-bind.clientHeight)}px)`;
    document.body.classList.toggle('past',main.scrollTop>82);
    scrolls[t.id]=main.scrollTop;
  }
  function layout(){
    margins();progress();
    if(edit){$('.wc').textContent=A.wordCount(article.innerText).toLocaleString('en-US')+' words';raw()}
  }
  // The strip is the chapter: a pointer on it is a place in the text.
  let start=null;
  const place=e=>{main.scrollTop=(e.clientY-bar.getBoundingClientRect().top-bind.clientHeight/2)/(bar.clientHeight-bind.clientHeight)*(main.scrollHeight-main.clientHeight)};
  bar.onpointerdown=e=>{bar.setPointerCapture(e.pointerId);start={x:e.clientX,y:e.clientY,top:main.scrollTop,moved:0};bar.classList.add('held')};
  bar.onpointermove=e=>{
    if(!start)return;
    const dx=e.clientX-start.x;start.moved+=1;
    if(dx<-25){bar.style.transform='translateX('+dx+'px)';return}
    bar.style.transform='';
    main.scrollTop=start.top+(e.clientY-start.y)/(bar.clientHeight-bind.clientHeight)*(main.scrollHeight-main.clientHeight);
  };
  bar.onpointerup=e=>{
    bar.style.transform='';bar.classList.remove('held');
    if(e.clientX-start.x< -60)action.focus();
    else if(Math.abs(e.clientY-start.y)<3&&Math.abs(e.clientX-start.x)<3)place(e);
    start=null;
  };
  bar.onwheel=e=>{e.preventDefault();main.scrollTop+=e.deltaY};
  main.onscroll=progress;
  article.oninput=()=>{
    drafts[chapter]=article.innerHTML;layout();
    document.body.classList.add('typing');clearTimeout(typingTimer);
    typingTimer=setTimeout(()=>document.body.classList.remove('typing'),1200);
  };
  if(edit)article.addEventListener('beforeinput',smarten);
  article.onpaste=e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'))};
  article.onmouseup=()=>setTimeout(needle);
  article.onkeyup=e=>{if(e.shiftKey)needle()};
  article.onclick=e=>{
    const id=e.target.closest('mark')?.dataset.notes;
    if(id&&!$('.visit')&&!getSelection().toString())$('.margin [data-note="'+id.split(' ')[0]+'"]')?.click();
  };
  const resize=()=>{stripKey='';layout();redrawThread()};
  addEventListener('resize',resize);
  document.addEventListener('selectionchange',unneedle);
  release=()=>{removeEventListener('resize',resize);document.removeEventListener('selectionchange',unneedle);main.onscroll=null;clearInterval(responseTimer);document.body.classList.remove('past','typing');CSS.highlights.clear()};
  const kept=scrolls[t.id];
  layout();
  if(route==='summon')demoAnswer();
  else if(seek){locate(seek);seek=null}
  else if(kept)main.scrollTop=kept;
  progress();
}
// Typed quotes and dashes become the manuscript's own.
function smarten(e){
  if(e.inputType!=='insertText'||!e.data)return;
  const sel=getSelection(),node=sel.anchorNode,at=sel.anchorOffset;
  const before=node?.nodeType===3?node.data.slice(0,at):'';
  const open=!before||/[\s(\[{—–]$/.test(before);
  let put=null,back=0;
  if(e.data==='"')put=open?'“':'”';
  else if(e.data==="'")put=open?'‘':'’';
  else if(e.data==='-'&&before.endsWith('–')){put='—';back=1}
  else if(e.data==='-'&&before.endsWith('-')){put='–';back=1}
  else if(e.data==='.'&&before.endsWith('..')){put='…';back=2}
  if(!put)return;
  e.preventDefault();
  if(back){const r=sel.getRangeAt(0);r.setStart(node,at-back);sel.removeAllRanges();sel.addRange(r)}
  document.execCommand('insertText',false,put);
}
// Undyed lengths of the strip are the paragraphs changed since the last commit.
function raw(){
  const art=$('article'),host=$('.raws'),h=art.offsetHeight,orig=original[chapter]||[];
  host.innerHTML=all('article > p').map((p,i)=>{
    if(orig[i]===p.innerText.replace(/\s+$/,''))return '';
    return `<i style="top:${100*p.offsetTop/h}%;height:${Math.max(.6,100*p.offsetHeight/h)}%"></i>`;
  }).join('');
}
function margins(){
  const page=$('.page'),area=$('.margin');
  if(!area)return;
  const y0=page.getBoundingClientRect().top;
  const notes=[...annotations,...extras.filter(e=>e.source===page.dataset.source)];
  const ranges={tied:new Highlight(),claude:new Highlight(),codex:new Highlight(),antigravity:new Highlight()};
  const sorted=notes.map(n=>{
    const el=(!n.agent&&$('[data-notes~="'+n.id+'"]'))||findRange(n.quote,n.target,n.offset);
    if(el instanceof Range)ranges[n.agent||'tied'].add(el);
    return {n,y:el?el.getBoundingClientRect().top-y0:n.y};
  }).sort((a,b)=>a.y-b.y);
  if(!document.body.classList.contains('silent'))for(const k in ranges)CSS.highlights.set(k,ranges[k]);
  area.innerHTML=sorted.map(({n})=>{
    const v=n.agent||'human', who=n.agent?voices[n.agent]:(n.kind==='objection'?'Ines objects':n.question?'Ines asks '+voices[n.question]:'Ines');
    const end=n.agent?(n.contested?kinkMark:knotMark):'';
    return `<button class="memo ${v}${n.contested?' contested':''}" data-act="note" data-note="${n.id}">
    <span class="who">${stitch(v)}${esc(who)}<time>${date(n.date)}</time></span>
    <span class="said">${md(n.note||'“'+n.quote+'”')}</span>
    ${n.contested?`<span class="why">${stitch('human')}<em>${esc(n.reason)}</em></span>`:''}${end}</button>`}).join('');
  let last=0;
  sorted.forEach(({y},i)=>{
    const el=area.children[i],top=Math.max(y-6,last);
    el.style.top=top+'px';last=top+el.offsetHeight+26;
  });
  const art=$('article'),h=art.offsetHeight,a0=art.getBoundingClientRect().top;
  const marks=sorted.map(({n,y})=>({y:Math.max(0,Math.min(1,(y-(a0-y0))/h)),dye:voiceDye[n.agent||'human'],weight:n.agent?40:24}));
  const key=marks.map(m=>m.y.toFixed(3)+m.dye).join()+innerWidth+innerHeight;
  if(key!==stripKey){stripKey=key;strip($('.strip .warp'),$('.strip').classList[1],marks,A.texts.indexOf(A.get(page.dataset.source))+11)}
}
function nightLabel(){
  const b=$('[data-act=night] span');
  if(b)b.textContent=document.body.classList.contains('night')?'day':'night';
}
// Recover literal anchors even when emphasis and other markings split a phrase.
function findRange(quote,ref,offset=0){
  const scope=$('[data-id="'+ref+'"]')||$('article');
  if(!scope||!quote)return null;
  quote=quote.replaceAll('*','');
  const walk=document.createTreeWalker(scope,NodeFilter.SHOW_TEXT), nodes=[];
  let s='',node;
  while(node=walk.nextNode()){nodes.push([node,s.length]);s+=node.data}
  let start=s.indexOf(quote,offset);
  if(start<0)start=s.indexOf(quote);
  if(start<0)return null;
  const range=new Range();
  for(const [el,j] of nodes){
    if(j<=start&&start<j+el.length)range.setStart(el,start-j);
    if(j<start+quote.length&&start+quote.length<=j+el.length)range.setEnd(el,start+quote.length-j);
  }
  return range;
}
function locate({ref,quote}){
  const el=$('[data-id="'+ref+'"]')||$('article'),range=findRange(quote,ref);
  const item=range||el;
  main.scrollTop+=item.getBoundingClientRect().top-innerHeight*(route==='summon'?.2:.3);
  if(range)CSS.highlights.set('anchor',new Highlight(range));
  return range;
}

// ——— The needle: a deliberate act at the end of a selection. Nothing opens on a plain mouse-up.
function host(){return $('.page')||$('.record')}
function needle(){
  const a=$('article'),sel=getSelection();
  $('.needle')?.remove();
  if(!a||$('.visit')||!sel.rangeCount||sel.isCollapsed||!a.contains(sel.anchorNode)||!sel.toString().trim())return;
  const r=[...sel.getRangeAt(0).getClientRects()].at(-1),h=host().getBoundingClientRect();
  if(!r)return;
  host().insertAdjacentHTML('beforeend',`<span class="needle" style="left:${r.right-h.left+4}px;top:${r.bottom-h.top+4}px">
    <button data-act="compose" title="Summon a voice to these words (@)">@ summon</button><button data-act="jot" title="A note in your hand">${stitch('human')}note</button></span>`);
}
function unneedle(){if($('.needle')&&getSelection().isCollapsed)setTimeout(()=>{if(getSelection().isCollapsed)$('.needle')?.remove()},120)}

function closeAnswer(){
  clearInterval(responseTimer);
  $('.visit')?.remove();$('.needle')?.remove();
  const w=$('.weft');if(w)w.innerHTML='';
  const m=$('.margin');if(m&&document.body.classList.contains('asking')){m.style.transition='opacity .45s';setTimeout(()=>m.style.transition='',500)}
  document.body.classList.remove('asking');
  CSS.highlights.delete('anchor');CSS.highlights.delete('visit');
  getSelection().removeAllRanges();
  selectAt=null;
  if($('.page'))margins();
}
function anchor(range,quote,note){
  const page=host(),p=range?.startContainer?.parentElement?.closest('[data-id]');
  const ref=p?.dataset.id||page.dataset.source;
  const pre=new Range();
  pre.selectNodeContents(p||$('article'));
  if(range)pre.setEnd(range.startContainer,range.startOffset);
  selectAt={range,quote,note,target:ref,offset:range?pre.toString().length:0,
    source:page.dataset.source,y:(range?.getBoundingClientRect().top||innerHeight*.4)-page.getBoundingClientRect().top};
  if(range)CSS.highlights.set('anchor',new Highlight(range));
}
// A visit lives in the margin at the height of its words, inside the page, and scrolls with it.
function openVisit(inner,v,cls){
  $('.visit')?.remove();$('.needle')?.remove();
  document.body.classList.remove('silent');
  document.body.classList.add('asking');
  const page=host(),y=Math.max(0,selectAt.y-4);
  const side=page.classList.contains('record')?'left':'right';
  page.insertAdjacentHTML('beforeend',`<div class="visit ${cls} ${v} ${side}" style="top:${y}px">${inner}</div>`);
  // The layout is fixed before the ink: if the whole answer would run past the window, it hangs higher and the thread climbs to it.
  const box=$('.visit'),pr=page.getBoundingClientRect(),room=innerHeight-pr.top-34,hgt=box.offsetHeight+(cls==='answer'?54:0);
  if(y+hgt>room)box.style.top=Math.max(-pr.top+24,room-hgt)+'px';
  visitThread={v,slack:.35,kink:0,draw:1,alpha:1};
  redrawThread();
  return $('.visit');
}
// The thread: under the words, across to the margin, then down beside what the voice says.
let visitThread=null;
const kinkMark=`<svg class="endmark" viewBox="0 0 30 14" aria-hidden="true"><path d="M0 7H9L13 2 17 12 21 7H30" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
const knotMark=`<svg class="endmark" viewBox="0 0 30 14" aria-hidden="true"><path d="M0 7H10C10 0 20 0 18 7S8 13 13 7 24 7 30 7" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
function redrawThread(){
  const w=$('.weft'),box=$('.visit');
  if(!w||!box||!visitThread||!selectAt?.range)return;
  const h=host().getBoundingClientRect(),rects=[...selectAt.range.getClientRects()];
  if(!rects.length)return;
  const b=box.getBoundingClientRect(),left=box.classList.contains('left');
  const r=left?rects[0]:rects.at(-1);
  const art=$('article').getBoundingClientRect();
  const x0=(left?art.left-8:art.right+8)-h.left, y0=r.bottom-h.top-3;
  const mx=(left?b.right+20:b.left-22)-h.left, top=b.top-h.top+8, bottom=b.bottom-h.top-6;
  const {slack,kink,draw}=visitThread, run=mx-x0, sag=Math.min(70,Math.abs(run)*.25)*slack+Math.max(0,top-y0)*0;
  const mid=x0+run/2;
  let d=`M${x0} ${y0}`;
  if(kink>0){
    const k=kink*12,q=run/8;
    d+=` Q${x0+q} ${y0+sag*.4} ${mid-q} ${y0+sag*.6} L${mid-q/2} ${y0+sag*.6-k} L${mid} ${y0+sag*.6+k} L${mid+q/2} ${y0+sag*.6-k} Q${mid+q*2} ${y0+sag*.5} ${mx} ${top}`;
  }else d+=` C${x0+run*.3} ${y0+sag} ${mx-run*.25} ${top+sag*.6} ${mx} ${top}`;
  const fall=Math.max(0,slack-1)*120;
  d+=` C${mx} ${top+(bottom-top)*.3} ${mx+fall*(left?-1:1)*.4} ${top+(bottom-top)*.7+fall} ${mx} ${bottom+fall}`;
  const stitches=all('.visit .reply p, .visit .asked').map(p=>p.getBoundingClientRect().top-h.top+4).filter(y=>y>top&&y<bottom);
  w.innerHTML=`<path class="thread ${visitThread.v}" d="${d}" pathLength="1" style="stroke-dasharray:1;stroke-dashoffset:${1-draw};opacity:${visitThread.alpha}"/>`+
    stitches.map(y=>`<use href="#st-${visitThread.v}" x="${mx-9}" y="${y-8}" width="18" height="15" class="${visitThread.v}" style="opacity:${visitThread.alpha*Math.min(1,draw*1.4)}"/>`).join('');
}
function tween(ms,fn,done){
  if(quiet){fn(1);done?.();return}
  const t0=performance.now();
  (function step(now){
    const p=Math.min(1,(now-t0)/ms);fn(p);
    if(p<1)requestAnimationFrame(step);else done?.();
  })(t0);
}
function compose(value='',note=null){
  if(!host())return;
  if($('.visit')){closeAnswer();return}
  const sel=getSelection(),a=$('article');
  let range=sel.rangeCount&&a.contains(sel.anchorNode)&&a.contains(sel.focusNode)?sel.getRangeAt(0).cloneRange():null;
  if(note)range=findRange(note.quote,note.target,note.offset);
  if(!range||range.collapsed){
    const p=range?.startContainer.parentElement?.closest('p')||all('article p').find(p=>p.getBoundingClientRect().bottom>innerHeight*.36);
    if(range&&p&&range.startContainer.nodeType===3){
      const node=range.startContainer,s=node.data,at=range.startOffset;
      const l=Math.max(0,s.lastIndexOf('. ',Math.max(0,at-2))+2);
      const end=s.indexOf('. ',at);
      range.setStart(node,l===1?0:l);range.setEnd(node,end===-1?s.length:end+1);
    }else{
      range=new Range();range.selectNodeContents(p||a.firstChild||a);
    }
  }
  if(!note)snapWords(range);
  anchor(range,note?.quote||range.toString(),note);
  sel.removeAllRanges();
  const q=selectAt.quote.length>150?selectAt.quote.slice(0,142)+'…':selectAt.quote;
  openVisit(`${note?`<div class="said ${note.agent||'human'}">${note.agent?`<span class="who">${stitch(note.agent)}${voices[note.agent]}</span>`:''}${md(note.note||note.quote)}</div>
      ${note.exchange?'<button class="act" data-act="reopen">read the whole answer</button>':''}${(note.links||[]).map(ref=>link(ref)).join('')}`:
    `<p class="quoted">“${esc(q)}”</p>`}
    <textarea aria-label="Note or summons" rows="2" placeholder="A note in your hand, or @ a voice and a question">${esc(value)}</textarea>
    <div class="voices">${A.agents.map(a=>`<button data-act="mention" data-voice="${a.id}">${stitch(a.id)}@${a.id}</button>`).join('')}</div>
    <div class="acts"><button class="act send" data-act="send"><kbd>Enter</kbd><span>tie the note</span></button><button class="act" data-act="release"><kbd>Esc</kbd><span>let go</span></button></div>`,'human','compose');
  const input=$('.visit textarea');
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();action.send()}};
  input.oninput=()=>{
    const who=input.value.trim().match(/^@+(\w+)/)?.[1];
    $('.send span').textContent=who?'summon '+(voices[who]||'a voice'):'tie the note';
    visitThread.v=voices[who]&&who!=='human'?who:'human';redrawThread();
  };
  input.oninput();input.focus({preventScroll:true});input.setSelectionRange(value.length,value.length);
}
// A thread is tied round whole words: a selection that stops inside one is let out to its edges.
function snapWords(r){
  const w=/[\p{L}\p{N}'’-]/u;
  if(r.startContainer.nodeType===3){const t=r.startContainer.data;let i=r.startOffset;while(i>0&&w.test(t[i-1])&&w.test(t[i]||''))i--;r.setStart(r.startContainer,i)}
  if(r.endContainer.nodeType===3){const t=r.endContainer.data;let i=r.endOffset;while(i<t.length&&w.test(t[i])&&w.test(t[i-1]||''))i++;r.setEnd(r.endContainer,i)}
}
// Her note, tied in her hand. A question to an agent that could not answer is also hers.
function residue(note,s,extra={}){
  const {range,...data}=selectAt;
  const old=s&&data.note?.exchange===s?extras.indexOf(data.note):-1;
  const id='new'+(old>=0?old:extras.length);
  const saved={...data,note,id,date:A.meta.today,exchange:s,...extra};
  if(old>=0)extras[old]=saved;else extras.push(saved);
  closeAnswer();
  if($('.record'))memoryNotes();
}
// What can this voice honestly say about these words? Only what the record holds.
function recorded(who){
  const blk=selectAt.target,src=selectAt.source;
  for(const s of A.summons.filter(s=>s.agent===who)){
    if(s.anchor.ref===blk&&blk!==src)return {kind:'summons',s};
    if(s.anchor.ref===src){
      const r=findRange(s.anchor.quote,src);
      const para=n=>n?.nodeType===3?n.parentElement.closest('p'):n?.closest?.('p');
      if(r&&(blk!==src||para(r.startContainer)===para(selectAt.range?.startContainer)))return {kind:'summons',s};
    }
  }
  const mem=A.agent(who).memory.interpretations;
  const near=mem.find(i=>i.target===blk&&blk!==src),far=mem.find(i=>i.target===src);
  if(near)return {kind:'memory',i:near,scope:'passage'};
  if(far)return {kind:'memory',i:far,scope:route==='human-memory'?'record':route==='studio'?'chapter':'text'};
  return {kind:'none'};
}
function answer(found,who,prompt,stream){
  clearInterval(responseTimer);
  const v=who;
  selectAt.who=who;selectAt.prompt=prompt;selectAt.found=found;
  if(found.kind==='summons'){
    const s=found.s,r=findRange(s.anchor.quote,s.anchor.ref);
    if(r){selectAt.range=r;selectAt.quote=s.anchor.quote.replaceAll('*','');selectAt.target=s.anchor.ref.includes(':')?s.anchor.ref:selectAt.target;
      const p=r.startContainer.parentElement.closest('[data-id]');
      const pre=new Range();pre.selectNodeContents(p||$('article'));pre.setEnd(r.startContainer,r.startOffset);selectAt.offset=pre.toString().length;
      selectAt.y=r.getBoundingClientRect().top-host().getBoundingClientRect().top;}
  }
  CSS.highlights.delete('anchor');
  if(selectAt.range)CSS.highlights.set('visit',new Highlight(selectAt.range));
  document.body.dataset.visit=v;
  const same=found.kind==='summons'&&prompt.trim()===found.s.prompt.trim();
  const head=found.kind==='summons'?`Recorded reading · ${date(found.s.date)}${same?'':` · given to your question “${esc(found.s.prompt.replace(/^@\w+\s*/,''))}”`}${selectAt.quote!==selectAt.asked?' · of the words it underlines':''}`:
    found.kind==='memory'?`No recorded answer to these words · from its memory of this ${found.scope}, ${date(found.i.date)}`:
    `No recorded reading here`;
  const paras=found.kind==='summons'?found.s.response:found.kind==='memory'?['*'+found.i.title+'.* '+found.i.text]:
    [`${voices[v]} was never called to these words, and its memory holds nothing on this ${selectAt.target.includes(':')?'paragraph':'page'}. It will not improvise one. Your question can stay here as a note addressed to it, unanswered.`];
  const keep=found.kind==='none'?['K','keep the question']:['K','tie off'];
  openVisit(`<p class="asked">${stitch('human')}<span>${esc(prompt)}</span></p>
    <p class="recorded"><span class="who">${stitch(v)}${voices[v]}</span> ${head}</p>
    <div class="reply">${paras.map(p=>'<p>'+md(p).replace(/(<[^>]+>)|([^<\s]+)/g,(m,tag,w)=>tag||'<w>'+w+'</w>')+'</p>').join('')}</div>
    <div class="acts tail"><button class="act" data-act="keep">${knotMark}<kbd>${keep[0]}</kbd><span>${keep[1]}</span></button>
      ${found.kind==='none'?'':`<button class="act" data-act="contest">${kinkMark}<kbd>C</kbd><span>kink · say why</span></button>`}
      <button class="act" data-act="release"><svg class="endmark" viewBox="0 0 30 14"><path d="M0 3C10 16 20 16 30 3" fill="none" stroke="currentColor" stroke-width="2"/></svg><kbd>Esc</kbd><span>let go</span></button></div>
    <label class="reason" hidden>${stitch('human')}<input aria-label="Your reason" placeholder="Why? In a line, in your hand."></label>`,v,'answer');
  const ws=all('.visit .reply w');
  let i=stream?0:ws.length;
  ws.forEach((w,k)=>w.classList.toggle('in',k<i));
  visitThread.draw=stream?.08:1;redrawThread();
  function tick(){
    i=Math.min(ws.length,i+3);
    for(let k=0;k<i;k++)ws[k].classList.add('in');
    visitThread.draw=Math.max(.08,i/ws.length);redrawThread();
    if(i>=ws.length)clearInterval(responseTimer);
  }
  action.finish=()=>{i=ws.length-3;tick()};
  if(stream&&!quiet)responseTimer=setInterval(tick,45);else{i=ws.length;tick()}
}
function demoAnswer(){
  seek=null;
  const s=A.get('s-01'),r=locate(s.anchor);
  anchor(r,s.anchor.quote);selectAt.asked=selectAt.quote;answer({kind:'summons',s},'claude',s.prompt,false);
}
Object.assign(action,{
  compose:()=>compose('@'),
  jot:()=>compose(''),
  release:()=>{
    if(!$('.visit.answer')||quiet){closeAnswer();return}
    tween(380,p=>{visitThread.slack=.35+p*1.3;visitThread.alpha=1-p;$('.visit').style.opacity=1-p;redrawThread()},closeAnswer);
  },
  note:b=>{
    if($('.visit'))closeAnswer();
    const n=extras.find(x=>x.id===b.dataset.note)||A.get(b.dataset.note);
    if(n.exchange&&n.agent){compose('',n);return}
    compose('',n);
  },
  mention:b=>{
    const input=$('.visit textarea');
    input.value='@'+b.dataset.voice+' '+input.value.replace(/^@\w*\s*/,'');
    input.oninput();input.focus();
  },
  send:()=>{
    const input=$('.visit textarea'),value=input.value.trim().replace(/^@+/,'@');
    if(!value){input.focus();return}
    if(!value.startsWith('@'))return residue(value,null);
    const who=value.split(/\s/)[0].slice(1).toLowerCase();
    if(!A.agent(who)){input.focus();$('.send span').textContent='choose a voice: claude, codex, antigravity';return}
    selectAt.asked=selectAt.quote;
    const found=recorded(who);
    answer(found,who,value===('@'+who)?(found.s?.prompt||value):value,true);
  },
  keep:()=>{
    const f=selectAt.found,who=selectAt.who;
    const fin=()=>{
      if(f.kind==='summons')residue(f.s.residue.gloss,f.s,{agent:who,links:f.s.residue.crossrefs.map(c=>c.to)});
      else if(f.kind==='memory')residue(f.i.title+'.',null,{agent:who,links:[f.i.id]});
      else residue(selectAt.prompt.replace(/^@\w+\s*/,''),null,{question:who});
    };
    clearInterval(responseTimer);
    tween(300,p=>{visitThread.slack=.35*(1-p);redrawThread()},fin);
  },
  contest:()=>{
    const r=$('.visit .reason');if(!r)return;
    if(responseTimer){clearInterval(responseTimer);all('.visit .reply w').forEach(w=>w.classList.add('in'));visitThread.draw=1}
    r.hidden=false;const input=r.querySelector('input');input.focus({preventScroll:true});
    tween(420,p=>{visitThread.kink=Math.sin(p*Math.PI/2);redrawThread()});
    input.onkeydown=e=>{
      e.stopPropagation();
      if(e.key==='Escape'){r.hidden=true;visitThread.kink=0;redrawThread();return}
      if(e.key!=='Enter')return;
      const why=input.value.trim();
      if(!why){input.placeholder='A reason is kept with every objection.';return}
      const f=selectAt.found;
      if(f.kind==='summons')residue(f.s.residue.gloss,f.s,{agent:selectAt.who,contested:true,reason:why,links:f.s.residue.crossrefs.map(c=>c.to)});
      else if(f.kind==='memory')residue(f.i.title+'.',null,{agent:selectAt.who,contested:true,reason:why,links:[f.i.id]});
      else residue(selectAt.prompt.replace(/^@+\w+\s*/,''),null,{question:selectAt.who,contested:true,reason:why});
    };
  },
  reopen:()=>{const n=selectAt.note;closeAnswer();const r=findRange(n.quote,n.target,n.offset);anchor(r,n.quote,n);selectAt.asked=selectAt.quote;answer({kind:'summons',s:n.exchange},n.agent,n.exchange.prompt,false)}
});
