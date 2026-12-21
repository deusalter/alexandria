// The room seen from further back.
const A=window.ALEXANDRIA;
const TODAY=new Date(A.meta.today);
const monthsSince=iso=>Math.max(0,(TODAY-new Date(iso))/2.63e9);
// Her manuscripts hang on the same rod as her books, at the date she began them.
const books=[...A.works,...A.manuscripts].sort((a,b)=>(a.acquired||a.started).localeCompare(b.acquired||b.started));
let pick=books.indexOf(A.get('w-moby-dick')), strand=0, rodScroll=null;
const votes={}, reasons={};
function room(){
  action.key=null;action.escape=null;
  const draw=({library,'human-memory':human,'agent-memory':agent,discovery})[route]();
  let timer;
  const resize=()=>{clearTimeout(timer);timer=setTimeout(draw,120)};
  addEventListener('resize',resize);
  release=()=>{removeEventListener('resize',resize);clearTimeout(timer);CSS.highlights.clear();action.key=null;action.escape=null;observer?.disconnect()};
  draw();
}
// Every parameter of a hank is a fact about the book.
function facts(w){
  const ms=!!w.chapters;
  return ms?{pages:w.words/300,notes:w.chapters.length*7,read:0,status:'reading',progress:w.words/w.targetWords,last:w.repo.lastCommit,col:'rose',kind:'manuscript'}:
    {pages:w.pages,notes:w.annotationCount,read:w.timesRead,status:w.status,progress:w.progress,last:w.lastOpened,col:kindDye(w.kind),kind:w.kind};
}
function hankParams(w,i){
  const f=facts(w);
  return {seed:i*51+612,col:f.col,
    drop:Math.min(66,3+monthsSince(f.last)*1.1),
    d:250+300*Math.sqrt(Math.max(0,Math.min(1,(f.pages-48)/1650))),
    width:12+30*Math.sqrt(Math.min(1,f.notes/212)),
    n:240+900*Math.sqrt(Math.min(1,f.notes/212)),
    wraps:f.read, tie:f.status==='reading'?Math.min(1,f.progress):null,
    cut:f.status==='abandoned', twist:f.status==='reference'};
}
let observer=null;
function library(){
  const years=books.map(w=>(w.acquired||w.started).slice(0,4));
  main.innerHTML=`<section class="library">
    <div class="rod" aria-label="The rod: every book in the order she acquired it"><div class="track" style="--n:${books.length}">
      ${books.map((w,i)=>{const p=hankParams(w,i),end=(p.drop+p.d)/6.2;
        return `${years[i]!==years[i-1]?`<span class="year" style="--i:${i}">${years[i]}</span>`:''}
        <button class="hank" data-i="${i}" style="--i:${i};--end:${end}%" aria-label="${esc((w.short||w.title)+', '+(w.author||'Ines Varley'))}">
        <canvas></canvas><span>${esc(w.short||w.title)}</span></button>`}).join('')}
    </div></div>
    <div class="bookDetail"></div>
    <div class="dyecard"><span class="label">How the room is dyed</span>${dyeFamilies.map(([d,l])=>`<span class="swatch"><i style="--a:${dyes[d][1]};--b:${dyes[d][2]};--c:${dyes[d][3]}"></i>${l}</span>`).join('')}
      <span class="rule">Length is pages. Weight is her notes in it. A wrap at the head for each complete reading; a marigold tie where she stopped. The longer since she opened it, the further it has slipped from the rod. A cut, frayed loop was abandoned; a twisted one is kept for reference.</span></div>
    ${directions([['←→','along the rod','none'],['/','find','find']])}
    </section>`;
  $('.directions').insertAdjacentHTML('beforeend','<label class="find"><input placeholder="a title or an author" aria-label="Find a book"></label>');
  const rod=$('.rod');
  function select(i,scroll=true){
    pick=i;
    const w=books[pick],f=facts(w),ms=!!w.chapters;
    all('.rod .hank').forEach(b=>b.classList.toggle('chosen',+b.dataset.i===pick));
    if(scroll){const b=$('.rod .chosen');const x=b.offsetLeft-rod.clientWidth*.3;if(Math.abs(rod.scrollLeft-x)>rod.clientWidth*.35||b.offsetLeft<rod.scrollLeft||b.offsetLeft>rod.scrollLeft+rod.clientWidth-200)rod.scrollTo({left:x,behavior:quiet?'auto':'smooth'})}
    const verb=ms?'the studio: '+(w.chapters.find(c=>c.text).title):w.anchorTexts.length?A.get(w.anchorTexts[0]).label:w.passages.length?'its marked passages':'her copy';
    $('.bookDetail').innerHTML=`<div class="plate">
      <h2 class="woven" style="--len:${(w.short||w.title).length}">${esc(w.short||w.title)}</h2>
      <p class="ticket">${esc(w.author||'Ines Varley')} · ${esc(ms?'manuscript, begun '+w.started.slice(0,4):w.yearLabel)} · ${esc(f.kind)}</p>
      <p class="reads">${ms?`${w.words.toLocaleString('en-US')} of ${w.targetWords.toLocaleString('en-US')} words · ${w.chapters.length} chapters · last commit ${date(w.repo.lastCommit)}`:
        `${w.pages} pages · ${f.read?'read '+['','once','twice','three times','four times','five times','six times','seven times','eight times','nine times'][f.read]:'not yet read through'} · ${w.annotationCount} notes in her hand · last opened ${date(w.lastOpened)}${f.status==='reading'?' · stopped at '+Math.round(f.progress*100)+' in a hundred':f.status==='abandoned'?' · abandoned':''}`}</p></div>
      <div class="hers">${sign('human',ms?'Ines, of her manuscript':'Ines, on the flyleaf')}<p>${md(w.note||w.premise)}</p>
      <button class="draw" data-act="openWork"><kbd>Enter</kbd>draw aside ${esc(verb)}</button></div>`;
  }
  const paint=b=>{const i=+b.dataset.i;hank(b.querySelector('canvas'),hankParams(books[i],i));b.dataset.painted=1};
  observer=new IntersectionObserver(es=>es.forEach(e=>{
    const b=e.target;
    if(e.isIntersecting&&!b.dataset.painted)paint(b);
    else if(!e.isIntersecting&&b.dataset.painted){const c=b.querySelector('canvas');c.width=c.height=0;delete b.dataset.painted}
  }),{root:rod,rootMargin:'0px 360px'});
  all('.rod .hank').forEach(b=>{
    observer.observe(b);
    b.onmouseenter=()=>select(+b.dataset.i,false);
    b.onfocus=()=>select(+b.dataset.i,false);
    b.onclick=()=>{select(+b.dataset.i,false);action.openWork()};
  });
  // Pull the rod sideways with the hand or the wheel.
  let drag=null;
  rod.onpointerdown=e=>{drag={x:e.clientX,left:rod.scrollLeft,moved:0}};
  rod.onpointermove=e=>{if(!drag||!(e.buttons&1))return;drag.moved=Math.abs(e.clientX-drag.x);if(drag.moved>6){rod.scrollLeft=drag.left-(e.clientX-drag.x);rod.classList.add('pulling')}};
  rod.onpointerup=rod.onpointercancel=()=>{setTimeout(()=>rod.classList.remove('pulling'));drag=null};
  rod.addEventListener('click',e=>{if(rod.classList.contains('pulling')){e.stopPropagation();e.preventDefault()}},true);
  rod.onwheel=e=>{if(Math.abs(e.deltaY)>Math.abs(e.deltaX)){e.preventDefault();rod.scrollLeft+=e.deltaY}};
  rod.onscroll=()=>{rodScroll=rod.scrollLeft};
  action.key=e=>{
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();select((pick+(e.key==='ArrowRight'?1:-1)+books.length)%books.length)}
    if(e.key==='Enter'&&(!e.target.closest('button')||e.target.closest('.hank'))){e.preventDefault();action.openWork()}
  };
  action.find=()=>$('.find input').focus();
  const find=$('.find input');
  find.oninput=()=>{
    const q=find.value.toLowerCase().trim();
    all('.rod .hank').forEach(b=>{const w=books[+b.dataset.i];b.classList.toggle('dim',!!q&&![w.title,w.short,w.author||'Ines Varley'].join(' ').toLowerCase().includes(q))});
    const hit=q&&books.findIndex(w=>[w.title,w.short,w.author||'Ines Varley'].join(' ').toLowerCase().includes(q));
    if(hit>=0&&q)select(hit);
  };
  find.onkeydown=e=>{if(e.key==='Enter')action.openWork();if(e.key==='Escape'){find.value='';find.oninput();find.blur()}};
  if(rodScroll!=null)rod.scrollLeft=rodScroll;
  select(pick,rodScroll==null);
  return ()=>all('.rod .hank[data-painted]').forEach(paint);
}
function openWork(){
  const w=books[pick];
  if(w.chapters)return visit(w.chapters.find(c=>c.text).id);
  if(w.anchorTexts.length)return visit(w.anchorTexts[0]);
  pop('<h2 class="woven">'+esc(w.short||w.title)+'</h2>'+sign('book',w.author)+'<h3>'+esc(w.edition)+' · '+w.pages+' pages</h3>'+
    (w.passages.length?w.passages.map(p=>'<p class="book">'+esc(p.text)+'</p>').join(''):'<p class="muted">In copyright: her copy holds no text in Alexandria, only her notes.</p>')+sign('human')+'<p class="human">'+md(w.note)+'</p>','leaf');
}

// ——— Her memory: a fringe of dated drops. The end of a drop says what kind of record it is.
const recordClass=m=>m.kind==='reading-log'?'knot':m.voice==='correspondent'?'fold':m.turns?'ply':'cut';
const endGlyph={
  cut:'<svg viewBox="0 0 16 30"><path d="M8 0V26M3 26H13" stroke="currentColor" stroke-width="2.2" fill="none"/></svg>',
  knot:'<svg viewBox="0 0 16 30"><path d="M8 0V16C2 18 2 26 8 26S14 18 8 16" stroke="currentColor" stroke-width="2.2" fill="none"/></svg>',
  fold:'<svg viewBox="0 0 16 30"><path d="M5 0V22C5 28 11 28 11 22V0" stroke="currentColor" stroke-width="2.2" fill="none"/></svg>',
  ply:'<svg viewBox="0 0 16 30"><path d="M5 0C5 8 11 8 11 14S5 20 5 28M11 0C11 8 5 8 5 14S11 20 11 28" stroke="currentColor" stroke-width="2" fill="none"/></svg>'
};
function human(){
  const m=A.get(humanId), i=A.memories.indexOf(m);
  const years=A.memories.map(m=>m.date.slice(0,4));
  const drop=(a,j)=>Math.min(225,60+Math.sqrt(a.words)*8);
  const body=m.turns?.length?m.turns.map(t=>{
    const v=t.who==='ines'?'human':voices[t.who]?t.who:'correspondent';
    return `<p class="${v}">${sign(v,v==='correspondent'?(A.meta.correspondents.find(c=>c.id===t.who)?.name||t.who):voices[v])}${md(t.text)}</p>`}).join(''):
    m.text.map(p=>'<p>'+md(p)+'</p>').join('');
  const d=new Date(m.date);
  const who=m.voice==='human'?'Ines Varley':(A.meta.correspondents.find(c=>c.id===m.with)?.name||'Correspondence');
  main.innerHTML=`<section class="memory">
    <div class="fringe">${A.memories.map((a,j)=>`<button title="${date(a.date)} · ${esc(a.title)}" aria-label="${date(a.date)}, ${esc(a.kind)}: ${esc(a.title)}" data-j="${j}" class="${j===i?'on':''}" style="--drop:${(j===i?268:drop(a,j))/2.8}%">${years[j-1]!==years[j]?'<span>'+years[j]+'</span>':''}</button>`).join('')}<canvas></canvas></div>
    <p class="fringeKey">Each drop is one record, hung on its date and as long as it is. Its end says what it is:
      <span>${endGlyph.cut} she wrote it</span><span>${endGlyph.knot} a reading log</span><span>${endGlyph.fold} words she received</span><span>${endGlyph.ply} a conversation, two plies</span>
      <em>Kept as written. No agent rewrites a word of it.</em></p>
    <div class="record" data-source="${m.id}"><div class="side">
      <div class="tape woven">${years[i]}</div>
      <p class="day">${d.getUTCDate()} ${d.toLocaleString('en-GB',{month:'long',timeZone:'UTC'})} · ${esc(m.kind.replace('-',' '))}</p>
      <p class="place">${esc(m.place||'')}</p><p class="source">${esc(m.source)}</p>
      <div class="recordNotes"></div><div class="links">${m.links.map(r=>link(r)).join('')}</div></div>
      <div class="entry">${sign(m.voice==='human'?'human':'correspondent',who)}
        <h3>${md(m.title)}</h3><article class="voice-${m.voice}">${body}</article></div></div>
    ${directions([['←→','along the fringe','none'],['@','summon to a sentence','compose'],['drag','brush the fringe','none']])}
    </section>`;
  memoryNotes();
  const move=j=>{humanId=A.memories[(j+A.memories.length)%A.memories.length].id;render()};
  all('.fringe button').forEach(b=>{b.onclick=()=>move(+b.dataset.j)});
  const f=$('.fringe');
  f.onpointermove=e=>{
    if(e.buttons!==1)return;
    const j=+e.target.closest('button')?.dataset.j;
    if(j>=0&&j!==i)move(j);
  };
  action.key=e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();move(i+(e.key==='ArrowRight'?1:-1))}};
  if(seek){locate(seek);seek=null}
  return ()=>{
    const {yarn:y}=loom($('.fringe canvas'),1488,280,61);
    A.memories.forEach((a,j)=>{
      const x=16*j+8,on=j===i,h=on?268:drop(a,j),w=on?11:6,k=recordClass(a);
      const col=on?'scarlet':voiceDye[a.voice==='correspondent'?'correspondent':'human'];
      if(k==='fold'){
        y([[x-3,-4,2],[x-3,h*.4,2],[x-3,h*.8,2],[x-3,h-8,2]],col,26,0,1,.02,.4);
        y([[x+3,-4,2],[x+3,h*.4,2],[x+3,h*.8,2],[x+3,h-8,2]],col,26,0,1,-.06,.4);
        y([[x-3,h-8,2],[x-3,h+2,2],[x+3,h+2,2],[x+3,h-8,2]],col,18,0,1,0,.3);
      }else if(k==='ply'){
        const other=voiceDye[a.with&&A.agent(a.with)?a.with:'correspondent'];
        for(const [c2,s] of [[col,1],[other,-1]])
          y([[x+3*s,-4,2],[x-5*s,h*.33,2],[x+5*s,h*.66,2],[x-3*s,h-6,2]],c2,30,0,1,.02,.4);
      }else{
        y([[x,-4,w],[x+1,h*.36,w],[x-1,h*.86,w],[x,h-10,w,10]],col,on?70:42,0,1,.02,.45);
        if(k==='knot')y([[x-7,h-12,1,4],[x-8,h+6,1,4],[x+9,h+6,0,4],[x+7,h-12,0,4]],col,40,0,1,-.08,.4);
      }
      if(on)y([[x-9,h-46,1,14],[x-5,h-42,0,14],[x+12,h-42,0,14],[x+16,h-46,0,14]],'sun',46);
    });
  };
}
function records(){
  pop('<h2 class="woven">Her memory</h2>'+A.memories.map(m=>link(m.id,date(m.date)+' · '+m.title)).join(''),'leaf');
}
function memoryNotes(){
  $('.recordNotes').innerHTML=extras.filter(n=>n.source===humanId).map(n=>
    `<button class="memo ${n.agent||'human'}" data-act="note" data-note="${n.id}"><span class="who">${stitch(n.agent||'human')}${esc(n.agent?voices[n.agent]:n.question?'Ines asks '+voices[n.question]:'Ines')}<time>${date(n.date)}</time></span><span class="said">${md(n.note)}</span>${n.contested?`<span class="why">${stitch('human')}<em>${esc(n.reason)}</em></span>`:''}</button>`).join('');
}

// ——— Their memory: three accounts under tension. Slack is doubt.
const settled=(h,a)=>({'rejected-by-human':`Ines rejected it, ${date(h.human?.date||h.history.at(-1).date)}`,'confirmed-by-human':`Ines confirmed it, ${date(h.human?.date||h.history.at(-1).date)}`,
  abandoned:`${a.short} let it go itself`,open:'Still hanging: nobody has settled it',supported:'Held up by its own evidence; not yet put to her',weakened:'Weakened by its own evidence'})[h.status];
function hypMark(h,on){
  const sag=4+(1-h.confidence)*30, s=h.status;
  const line=s==='rejected-by-human'||s==='abandoned'?`M4 6Q20 ${6+sag*.9} 34 ${6+sag*.85}M46 ${6+sag*.85}Q60 ${6+sag*.9} 76 6`:`M4 6Q40 ${6+sag*2} 76 6`;
  const mark=s==='confirmed-by-human'?`<path d="M34 ${6+sag}c0-8 12-8 10 0s-12 6-6 0 10 0 10 0" class="human"/>`:
    s==='rejected-by-human'?`<path d="M36 ${sag-1}l8 14m0-14l-8 14" class="human"/>`:
    s==='abandoned'?`<path d="M34 ${6+sag*.85}l-4 6m4-6l-5 1m17-1l4 6m-4-6l5 1"/>`:'';
  return `<svg viewBox="0 0 80 ${sag+24}" class="${on?'on':''}"><path d="${line}"/>${mark}<circle cx="4" cy="6" r="2.6"/><circle cx="76" cy="6" r="2.6"/></svg>`;
}
function agent(){
  const a=A.agent(agentId),hs=a.memory.hypotheses,h=hs[hyp],history=h.history;
  const bottom=history.length-1;
  const pins=history.map((p,i)=>[95+i*1110/Math.max(bottom,1),38+(1-p.confidence)*115]);
  main.innerHTML=`<section class="agents ${agentId}">
    <div class="agentNames">${A.agents.map(b=>`<button class="${a===b?'active':''} ${b.id}" data-act="voice" data-voice="${b.id}">${stitch(b.id)}<span>${b.name}</span></button>`).join('')}
      <span class="what">What each agent believes, with what slack.</span></div>
    <div class="hyps" role="listbox" aria-label="Nine hypotheses">${hs.map((x,i)=>`<button role="option" aria-selected="${i===hyp}" data-i="${i}" title="${esc(x.claim)}">${hypMark(x,i===hyp)}</button>`).join('')}</div>
    <div class="claim"><h2 class="${h.claim.length>115?'long':''}">${md(h.claim)}</h2>
      <p class="settled ${/human/.test(h.status)?'human':''}">${/human/.test(h.status)?stitch('human'):stitch(agentId)}${esc(settled(h,a))}</p></div>
    <div class="tension"><canvas></canvas>${history.map((p,i)=>`<button style="left:${pins[i][0]/13}%;top:${pins[i][1]/2.6}%" data-act="revision" data-i="${i}">${date(p.date)}<strong>${Math.round(p.confidence*100)}</strong></button>`).join('')}</div>
    <div class="case"><div><h3>The evidence it keeps, for and against itself</h3>${h.evidence.map(e=>`<button data-ref="${e.ref}" data-quote="${esc((e.note.match(/“([^”]+)”/)||[])[1]||'')}"><b>${e.weight>0?'for':'against'}</b>${md(e.note)}<i>↗</i></button>`).join('')}</div>
    <div>${h.human?sign('human','Ines, '+date(h.human.date))+'<p class="human">'+md(h.human.text)+'</p>':sign(agentId,'Its latest revision, '+date(history.at(-1).date))+'<p class="'+agentId+'">'+md(history.at(-1).note)+'</p>'}</div></div>
    ${directions([['←→','another hypothesis','none'],['R','its research','dossier']])}
    </section>`;
  all('.hyps button').forEach(b=>b.onclick=()=>{hyp=+b.dataset.i;render()});
  action.key=e=>{
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();hyp=(hyp+(e.key==='ArrowRight'?1:-1)+9)%9;render()}
    if(e.key==='r')dossier();
  };
  return ()=>{
    const {yarn:y,c}=loom($('.tension canvas'),1300,260);
    const col=voiceDye[agentId];
    const allPins=[[-70,85],...pins,[1370,108]];
    allPins.slice(1).forEach(([x,b],i)=>{
      const [s,t]=allPins[i],u=x-s;
      const low=(history[Math.min(i,bottom)]?.confidence??0);
      const sag=Math.min(1,u/400)*(1-low)*105;
      const rail=[[s,t,0,6],[s+u*.26,t+sag,0,100],[x-u*.36,b+sag,0,45],[x,b,0,6]];
      y(rail,col,290,0,1,0,2);
      y(rail,'sun',18,.2,.26,.05);
      c.fillStyle=getComputedStyle(document.body).getPropertyValue('--ink');c.beginPath();c.arc(x,b+4,6,0,Math.PI*2);c.fill();
    });
  };
}
function dossier(){
  const a=A.agent(agentId);
  pop('<h2 class="woven">'+a.short+'’s research</h2>'+['understanding','interpretations','research'].map(k=>'<h3>'+k+'</h3>'+a.memory[k].map(t=>'<details><summary>'+esc(t.title||t.question)+'</summary><p class="'+agentId+'">'+md(t.text||t.summary)+'</p></details>').join('')).join(''),'leaf');
}

// ——— Discoveries: strands drawn into a knot. Tightness is the agent's stated strength.
const knotGlyph=(d,on)=>{
  const v=votes[d.id]||d.status,r=3+(1-d.strength)*9;
  const body=v==='dismissed'?`<path d="M2 6Q16 ${18+r} 30 6"/>`:
    v==='contested'?`<path d="M2 16H9L12 10 15 22 18 16H30"/><circle cx="16" cy="16" r="${r*.7}"/>`:
    `<path d="M2 16H${16-r}"/><circle cx="16" cy="16" r="${r}"${v==='new'?' stroke-dasharray="3 3"':''}/><path d="M${16+r} 16H30"/>`;
  return `<svg viewBox="0 0 32 34" class="${on?'on':''} ${v}">${body}</svg>`;
};
function discovery(){
  const d=A.get(discoveryId),i=A.discoveries.indexOf(d),v=votes[d.id]||d.status;
  strand=Math.min(strand,d.nodes.length-1);
  const provs=d.nodes.map(n=>A.provenanceOf(n.ref));
  main.innerHTML=`<section class="discovery"><canvas class="knot"></canvas>
    <div class="witnesses">${d.nodes.map((n,j)=>`<button class="witness ${provs[j]}" data-act="strand" data-j="${j}" style="top:${(j+.5)*100/d.nodes.length}%">
      <span class="src">${stitch(provs[j])}${esc(A.label(n.ref))}</span><span class="q">“${md(n.quote)}”</span><span class="role">${esc(n.role)}</span></button>`).join('')}</div>
    <div class="unpick">
      <div class="knots" aria-label="Thirty proposed connections">${A.discoveries.map((x,j)=>`<button data-j="${j}" title="${esc(x.title)} · ${votes[x.id]||x.status}">${knotGlyph(x,j===i)}</button>`).join('')}</div>
      <h2 class="woven">${esc(d.title)}</h2>
      <p class="by">${stitch(d.agent)}${voices[d.agent]} proposed it, ${date(d.date)} · ${d.kind}</p>
      <p class="thesis ${d.agent}">${md(d.thesis)}</p>
      <p class="strength">${stitch(d.agent)}Drawn ${d.strength>.85?'tight':d.strength>.6?'firm':d.strength>.3?'loose':'barely knotted'}: the agent’s own estimate is ${Math.round(d.strength*100)} in a hundred. <button data-act="explain">read its argument ↗</button></p>
      <div class="decision"><span class="state human">${stitch('human')}${v==='new'?'Not yet examined':v==='kept'?'Kept':v==='contested'?'Contested':'Dismissed'}</span>
        <button class="act" data-act="vote" data-vote="kept"><kbd>K</kbd>pull taut</button><button class="act" data-act="vote" data-vote="contested"><kbd>C</kbd>kink · say why</button><button class="act" data-act="vote" data-vote="dismissed"><kbd>X</kbd>let it fall</button></div>
      <label class="reason" hidden>${stitch('human')}<input aria-label="Your reason" placeholder="Why? In a line, in your hand."></label>
      ${reasons[d.id]?`<div class="verdict">${sign('human','Ines, '+date(A.meta.today))}<p class="human">${esc(reasons[d.id])}</p></div>`:''}
      ${d.response?`<div class="verdict">${sign('human',(v===d.status?'Ines, ':'Her earlier reply, ')+date(d.response.date))}<p class="human">${md(d.response.text)}</p>${d.response.reason?`<p class="human">${md(d.response.reason)}</p>`:''}</div>`:''}
    </div>
    ${directions([['←→','another knot','none'],['↑↓','lift a strand','none'],['R','its argument','explain']])}
    </section>`;
  all('.knots button').forEach(b=>b.onclick=()=>{discoveryId=A.discoveries[+b.dataset.j].id;strand=0;render()});
  let pose={tight:v==='kept'?1:v==='new'?.55:.85,kink:v==='contested'?1:0,slack:v==='dismissed'?1:0};
  const paint=(lite=false)=>knot($('.discovery canvas.knot'),d,provs,strand,pose,lite);
  action.strand=b=>{strand=+b.dataset.j;showQuote();paint()};
  action.vote=b=>{
    const to=b.dataset.vote,from={...pose};
    const target={kept:{tight:1,kink:0,slack:0},contested:{tight:.85,kink:1,slack:0},dismissed:{tight:.4,kink:0,slack:1}}[to];
    const commit=()=>{votes[d.id]=to;render()};
    if(to==='contested'){
      const r=$('.discovery .reason');r.hidden=false;const input=r.querySelector('input');input.focus();
      tween(500,p=>{for(const k in pose)pose[k]=from[k]+(target[k]-from[k])*p;paint(p<1)});
      input.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape'){r.hidden=true;pose=from;paint();return}
        if(e.key==='Enter'){const why=input.value.trim();if(!why){input.placeholder='A reason is kept with every objection.';return}reasons[d.id]=why;commit()}};
      return;
    }
    tween(to==='dismissed'?700:450,p=>{const e=to==='dismissed'?p*p:1-(1-p)**3;for(const k in pose)pose[k]=from[k]+(target[k]-from[k])*e;paint(p<1)},commit);
  };
  action.key=e=>{
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();discoveryId=A.discoveries[(i+(e.key==='ArrowRight'?1:-1)+30)%30].id;strand=0;render()}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();strand=(strand+(e.key==='ArrowDown'?1:-1)+d.nodes.length)%d.nodes.length;showQuote();paint()}
    const vk={k:'kept',c:'contested',x:'dismissed'}[e.key];
    if(vk){e.preventDefault();$(`[data-vote=${vk}]`).click()}
    if(e.key==='r')action.explain();
  };
  showQuote();
  return ()=>paint();
}
function showQuote(){
  all('.witness').forEach((el,i)=>el.classList.toggle('lifted',i===strand));
  all('.witness').forEach((el,i)=>el.classList.toggle('quote',i===strand));
}
// Strand plies say whose words they carry: two straight plies the book, a twist hers, a fold received words, the agent's own.
function knot(canvas,d,provs,lift,pose,lite){
  const {yarn:y,c}=loom(canvas,560,1000,349);
  const n=d.nodes.length, k=(.5+(1-d.strength)*.95)*(1.5-pose.tight*.5)+pose.slack*.6;
  const cx=210,cy=470;
  const order=[...d.nodes.keys()].filter(j=>j!==lift).concat(lift);
  for(const j of order){
    const end=(j+.5)*1000/n,from=70+j*45,col=voiceDye[provs[j]];
    let path=[[from,-26,39],[from-33,247,37],[-140+j*51,520,18],[176,639-j*32,34,42],
      [410,751-j*31,44],[470,252+j*19,31],[223,331+j*22,-42,-32],
      [-33,391+j*22,-15],[165,end+70,-39,49],[584,end,0,5]];
    path=path.map((p,i)=>i>=2&&i<=7?[cx+(p[0]-cx)*k,cy+(p[1]-cy)*k+pose.slack*(240+j*40),p[2],p[3]]:i===8?[p[0],p[1]+pose.slack*120,p[2],p[3]]:p);
    if(pose.kink)path=path.map((p,i)=>i>=3&&i<=6?[p[0]+(i%2?1:-1)*26*pose.kink,p[1]+(i%2?-1:1)*18*pose.kink,p[2],p[3]]:p);
    const alpha=j===lift?1:.28, m=lite?.3:1, pv=provs[j];
    if(pv==='book'){
      y(path.map(p=>[p[0]-5,p[1],p[2]*.5,p[3]]),col,200*m,0,1,-.02,1.1,alpha);
      y(path.map(p=>[p[0]+7,p[1]+4,p[2]*.5,p[3]]),col,200*m,0,1,.06,1.1,alpha);
    }else y(path,col,360*m,0,1,-.01,1.4,alpha);
    if(pv==='human')y(path.map((p,i)=>[p[0]+(i%2?14:-14),p[1],p[2]*.3,p[3]]),'scarlet',70*m,0,1,.08,1.2,alpha);
    if(pv==='correspondent')y(path,'paper',60*m,.3,.95,.05,1.2,alpha);
    y(path,'paper',12*m,.83,.88,.05,1,alpha);
  }
  if(pose.tight>.97&&!pose.slack)y([[cx-60,cy-20,1,22],[cx-62,cy-8,1,22],[cx+60,cy-6,0,22],[cx+60,cy-20,1,22]],'sun',lite?40:120,0,1,.04,.5);
}
