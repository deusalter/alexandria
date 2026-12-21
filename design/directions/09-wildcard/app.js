'use strict';
const $=(s,p=document)=>p.querySelector(s), all=(s,p=document)=>[...p.querySelectorAll(s)];
const main=$('main'), dialog=$('dialog');
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const md=s=>esc(s).replace(/\*([^*]+)\*/g,'<em>$1</em>');
const date=s=>A.formatDate(s);
const names={library:'Library',reader:'Reader',studio:'Studio',summon:'A summons','human-memory':'Her memory','agent-memory':'Their memory',discovery:'Discoveries',graph:'The whole cloth'};
// The selvedge's sections are dyed for whose words fill that surface.
const sectionDyes={library:['lapis','violet','sun','leaf','azur','scarlet'],reader:['ink'],studio:['rose'],summon:['ink','leaf','ink','lapis','ink','violet'],
  'human-memory':['rose','rose','grey'],'agent-memory':['leaf','lapis','violet'],discovery:['rose','ink','leaf','grey','lapis'],graph:['lapis','rose','sun','leaf','violet','scarlet','azur']};
const sectionVoice={library:'book',reader:'book',studio:'human',summon:'claude','human-memory':'human','agent-memory':'codex',discovery:'antigravity',graph:'book'};
const voices={human:'Ines Varley',book:'Book',correspondent:'Correspondence',claude:'Claude Code',codex:'Codex',antigravity:'Antigravity'};
const marks={
  human:'M1 5C8 5 17 19 23 15 M1 15C8 19 17 1 23 5',
  book:'M0 8H24 M0 13H24',
  correspondent:'M0 10H24 M6 4L12 10 6 16',
  claude:'M0 15C11 15 18 9 15 5S5 5 9 10Q14 16 24 15',
  codex:'M0 14H5V6H12V14H19V6H24',
  antigravity:'M0 15L6 5 12 15 18 5 24 15'
};
function stitch(v){return `<svg class="stitch ${v}" viewBox="0 0 24 20" aria-hidden="true"><path d="${marks[v]}" fill="none" stroke="currentColor" stroke-width="2.25"/></svg>`}
function sign(v,label=voices[v]){return `<span class="sign ${v}">${stitch(v)}${esc(label)}</span>`}
document.body.insertAdjacentHTML('afterbegin',`<svg width="0" height="0" style="position:absolute" aria-hidden="true">${Object.entries(marks).map(([v,d])=>
  `<symbol id="st-${v}" viewBox="0 0 24 20"><rect x="-2" y="2" width="28" height="16" fill="var(--ground)"/><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4"/></symbol>`).join('')}</svg>`);
// A printed line of verbs for the current state: the gestures, said once, in the margin of the room.
function directions(list){
  return `<div class="directions">${list.map(([k,label,act])=>`<button data-act="${act}"><kbd>${k}</kbd><span>${label}</span></button>`).join('')}</div>`;
}
let route, currentText='t-moby-dick-42', chapter='ms-unlit/07', humanId='h-2019-03-17', discoveryId='d-01',agentId='claude',hyp=2,release=null;
let seek=null, prior=null;
const quiet=matchMedia('(prefers-reduced-motion: reduce)').matches;

// ——— The selvedge
const edge=document.createElement('nav');
edge.className='selvedge';edge.setAttribute('aria-label','Surfaces');
edge.innerHTML=`<canvas></canvas><div class="maker"><span>Alexandria</span></div>`+Object.entries(names).map(([r,n],i)=>
  `<button class="sec" data-go="${r}" style="--i:${i}"><span class="legend">${esc(n)}</span><span class="tag"><kbd>${i+1}</kbd>${esc(n)}${stitch(sectionVoice[r])}</span></button>`).join('');
document.body.appendChild(edge);
function paintEdge(){selvedge(edge.querySelector('canvas'),[{dyes:['paper']},...Object.keys(names).map(r=>({dyes:sectionDyes[r]}))])}
let edgeTimer;addEventListener('resize',()=>{clearTimeout(edgeTimer);edgeTimer=setTimeout(paintEdge,150)});
action.menu=()=>edge.classList.toggle('open');
edge.addEventListener('pointerleave',()=>edge.classList.remove('open'));

function pop(content,cls=''){
  dialog.className=cls;
  dialog.innerHTML=`<button class="close" data-act="close" aria-label="Close"><kbd>Esc</kbd></button>${content}`;
  if(!dialog.open)dialog.showModal();
}
action.close=()=>dialog.close();
dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
function go(r){
  dialog.close();edge.classList.remove('open');
  if(location.hash==='#'+r)render();
  else location.hash=r;
}
function render(){
  prior=route;
  const work=$('.rod .chosen canvas'), knot=$('.loose'), lifted=$('.witness.lifted .q');
  const origin=work?.getBoundingClientRect(),tied=knot?.getBoundingClientRect(),from=lifted?.getBoundingClientRect();
  const ghost=work&&!quiet?snapshot(work,origin):null;
  release?.();release=null;action.key=null;action.escape=null;
  dialog.close();
  document.body.classList.remove('silent','ambient','asking','typing');
  delete document.body.dataset.visit;
  route=names[location.hash.slice(1).split('?')[0]]?location.hash.slice(1).split('?')[0]:'library';
  document.body.dataset.route=route;
  document.title=names[route]+' · Alexandria';
  all('.sec',edge).forEach(b=>b.classList.toggle('on',b.dataset.go===route));
  const fresh=A.discoveries.filter(d=>(votes[d.id]||d.status)==='new');
  $('#controls').innerHTML=(route==='discovery'||route==='graph'||!fresh.length?'':loose(fresh.length));
  main.scrollTop=0;
  if(route==='reader'||route==='summon'||route==='studio')readPage();
  else if(route==='graph')graph();
  else room();
  if(quiet||!prior||route===prior){ghost?.remove();return}
  if(ghost&&$('.strip'))land(ghost,$('.strip'));else ghost?.remove();
  if(tied&&$('.discovery canvas.knot'))carry($('.discovery canvas.knot'),tied);
  if(from&&$('article')&&CSS.highlights.has('anchor')){
    const to=[...CSS.highlights.get('anchor')][0].getBoundingClientRect();
    fly(lifted,from,to);
  }
}
// The loose end: a new connection hangs out of the selvedge at the Discoveries section. No badge, no count.
function loose(n){
  return `<button class="loose" data-go="discovery" title="${n} connections not yet examined (7)" aria-label="Discoveries: a loose end"><svg width="74" height="56" viewBox="0 0 74 56" fill="none" stroke-width="2.6"><path stroke="#3554f4" d="M74 30C51 34 24 -5 16 12S52 65 62 37"/><path stroke="#fc5027" d="M74 26C64 31 52 -9 38 10S28 62 46 49S51 26 70 24"/><path stroke="#d22a68" d="M74 34C40 48 71 0 59 8S23 44 3 41"/></svg></button>`;
}
// One physical displacement for each transfer. Never interpolate lines of body type.
function carry(el,origin){
  const box=el.getBoundingClientRect();
  el.animate([{transformOrigin:'0 0',transform:'translate('+(origin.x-box.x)+'px,'+(origin.y-box.y)+'px) scale('+origin.width/box.width+','+origin.height/box.height+')'},
    {transformOrigin:'0 0',transform:'none'}],{duration:460,easing:'cubic-bezier(.16,1,.3,1)'});
}
function snapshot(canvas,r){
  const c=document.createElement('canvas');c.width=canvas.width;c.height=canvas.height;c.getContext('2d').drawImage(canvas,0,0);
  Object.assign(c.style,{position:'fixed',left:r.x+'px',top:r.y+'px',width:r.width+'px',height:r.height+'px',zIndex:9,pointerEvents:'none'});
  c.className='ghost';document.body.appendChild(c);return c;
}
// The chosen hank is drawn aside: it travels to the wall and narrows into the chapter's strip.
function land(ghost,target){
  const a=ghost.getBoundingClientRect(),b=target.getBoundingClientRect();
  target.animate([{opacity:0},{opacity:0,offset:.45},{opacity:1}],{duration:720,easing:'cubic-bezier(.45,0,.55,1)'});
  const anim=ghost.animate([{transform:'none',opacity:1},{transform:`translate(${b.x-a.x}px,${b.y-a.y}px) scale(${b.width/a.width},${b.height/a.height})`,opacity:.9,offset:.7},
    {transform:`translate(${b.x-a.x}px,${b.y-a.y}px) scale(${b.width/a.width},${b.height/a.height})`,opacity:0}],{duration:720,easing:'cubic-bezier(.16,1,.3,1)'});
  ghost.style.transformOrigin='0 0';
  anim.onfinish=anim.oncancel=()=>ghost.remove();
  addEventListener('hashchange',()=>anim.cancel(),{once:true});
}
// A quotation returns to its place along the margin gutter and fades before it reaches the type.
function fly(el,from,to){
  if(quiet||!el||!to)return;
  const copy=el.cloneNode(true);
  copy.classList.add('flight');
  Object.assign(copy.style,{left:from.x+'px',top:from.y+'px',width:Math.min(from.width,520)+'px'});
  document.body.appendChild(copy);
  const gx=to.right+60-from.x;
  copy.animate([{opacity:1,transform:'none'},{opacity:.9,transform:`translate(${gx}px,${(to.y-from.y)*.6}px) scale(.8)`,offset:.6},{opacity:0,transform:`translate(${gx}px,${to.y-from.y}px) scale(.7)`}],
    {duration:620,easing:'cubic-bezier(.16,1,.3,1)'}).onfinish=()=>copy.remove();
}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-go],[data-act],[data-ref]');
  if(!b)return;
  if(b.dataset.go)go(b.dataset.go);
  else if(b.dataset.ref)visit(b.dataset.ref,b.dataset.quote);
  else action[b.dataset.act]?.(b);
});
document.addEventListener('keydown',e=>{
  if(e.metaKey||e.ctrlKey||e.altKey||e.isComposing)return;
  if(e.key==='Escape'){
    if(dialog.open)return;
    if(edge.classList.contains('open')){edge.classList.remove('open');return}
    if($('.visit')){$('.visit .reason:not([hidden])')?($('.visit .reason').hidden=true):action.release();return}
    if($('.needle')){$('.needle').remove();getSelection().removeAllRanges();return}
    if(document.body.classList.contains('ambient'))action.ambient();
    else if(document.body.classList.contains('silent'))action.focus();
    else if(action.escape?.())return;
    else document.activeElement.blur();
    return;
  }
  if(dialog.open||e.target.matches('textarea,input'))return;
  if(e.key==='@'&&host()){e.preventDefault();if(!$('.visit'))compose('@');return}
  if($('.visit.answer')&&!e.target.isContentEditable){
    if(e.key==='k'||e.key==='K'){e.preventDefault();action.keep();return}
    if((e.key==='c'||e.key==='C')&&$('[data-act=contest]')){e.preventDefault();action.contest();return}
  }
  if(e.target.isContentEditable)return;
  if(/^[1-8]$/.test(e.key))go(Object.keys(names)[+e.key-1]);
  if(e.key==='m')action.menu();
  if(e.key==='n'&&$('.page'))action.night();
  if(e.key==='f'&&$('.page')&&!$('.visit'))action.focus();
  if(e.key==='g'&&route!=='graph')action.toroom();
  if(e.key==='/'&&route==='library'){e.preventDefault();$('.find input')?.focus()}
  action.key?.(e);
});
addEventListener('hashchange',render);
Promise.all(['400 23px "Crimson Pro"','italic 400 21px "Crimson Pro"','400 21px "Vollkorn"','italic 400 21px "Vollkorn"','400 24px "Jacquard 24"','500 15px Archivo'].map(f=>document.fonts.load(f))).then(()=>{paintEdge();render()});

action.night=()=>{document.body.classList.toggle('night');nightLabel();stripKey='';margins()};
action.focus=()=>{
  document.body.classList.toggle('silent');
  if(!document.body.classList.contains('silent'))margins();else{CSS.highlights.clear();$('.needle')?.remove()}
};
action.toroom=()=>go('graph');
action.choose=()=>{
  const edit=route==='studio';
  const rows=edit?A.manuscripts.map(m=>'<h3>'+esc(m.title)+'</h3>'+m.chapters.filter(c=>c.text||c.opening).map(c=>link(c.id,c.n+'  '+c.title+(c.text?'':' (opening)'))).join('')).join(''):
  A.texts.map(t=>link(t.id,t.author+' · '+t.title)).join('');
  pop('<h2 class="woven">'+(edit?'Her manuscripts':'The reading room')+'</h2>'+rows,'leaf');
};
action.history=()=>{
  const m=A.get(A.get(chapter).manuscriptId);
  pop('<h2 class="woven">'+esc(m.title)+'</h2><h3>'+esc(m.repo.name)+' · '+esc(m.repo.branch)+' · '+m.repo.commits+' commits</h3>'+
    m.repo.recentCommits.map(c=>`<p><strong>${c.hash} · ${date(c.date)}</strong>${esc(c.message)}</p>`).join(''),'leaf');
};
function link(ref,label=A.label(ref),q=''){
  return `<button class="ref" data-ref="${esc(ref)}" data-quote="${esc(q)}">${esc(label)}<i>↗</i></button>`
}
function visit(ref,quote){
  const t=A.get(ref),type=A.typeOf(ref);
  if(!t)return;
  if(['block','footnote','text'].includes(type)){
    currentText=ref.split(':')[0];seek=type==='text'?null:{ref,quote};go('reader');
  }else if(type==='chapter'&&(t.text||t.opening)){
    chapter=ref;seek=quote?{ref,quote}:null;go('studio');
  }else if(type==='annotation'){
    visit(t.target,t.quote);
  }else if(type==='memory'){
    humanId=ref;seek=quote?{ref,quote}:null;go('human-memory');
  }else if(type==='discovery'){
    discoveryId=ref;go('discovery');
  }else if(type==='hypothesis'){
    agentId=t.agent;hyp=A.agent(agentId).memory.hypotheses.indexOf(t);go('agent-memory');
  }else if(type==='work'||type==='manuscript'){pick=books.indexOf(t);if(route!=='library')go('library');openWork()}
  else pop(sign(A.provenanceOf(ref))+'<h3>'+esc(A.label(ref))+'</h3><p>'+md(t.summary||t.note||A.textOf(ref)||t.gloss||t.text)+'</p>','leaf');
}

Object.assign(action,{
  openWork,work:b=>{pick=+b.dataset.i;openWork()},records,dossier,
  voice:b=>{agentId=b.dataset.voice;hyp=Math.min(hyp,8);render()},
  revision:b=>{
    const p=A.agent(agentId).memory.hypotheses[hyp].history[+b.dataset.i];
    pop(sign(agentId)+'<h3>'+date(p.date)+' · held at '+Math.round(p.confidence*100)+' in a hundred</h3><p>'+md(p.note)+'</p>','leaf');
  },
  strand:b=>{strand=+b.dataset.j;showQuote()},
  explain:()=>{const d=A.get(discoveryId);pop(sign(d.agent)+'<h3>'+esc(d.title)+'</h3><p>'+md(d.explanation)+'</p>','leaf')}
});
