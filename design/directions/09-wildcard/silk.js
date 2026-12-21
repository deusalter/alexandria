// A strand follows a cubic rail, with a different cross-section at each control point.
// Small correlated dye and radius variations distinguish plies from loose filaments.
function random(seed) {
  return () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296);
}
const dyes = {
  lapis:['#10174d','#1023a9','#2d4fe6','#7d93fd','#d4e2ff'],
  ink:['#0a0a21','#1a1940','#282865','#7473a7','#bdcaff'],
  azur:['#00254b','#0066c2','#249df3','#69e2f5','#e5ffff'],
  scarlet:['#6c100b','#d92116','#fc4d23','#ff9153','#ffd59b'],
  rose:['#530d34','#ae064b','#ea1c62','#ff6290','#ffbed0'],
  sun:['#984114','#e88800','#ffbe0a','#ffdf5a','#fff5c1'],
  paper:['#5e5370','#988f9c','#d2c5bb','#f5ead4','#fffdf7'],
  leaf:['#002728','#00664e','#00a46c','#70d6a7','#d6ffce'],
  violet:['#2b0c43','#5f1893','#9a4dea','#c395fc','#efd6ff'],
  lime:['#474508','#969e06','#d1da0a','#edfa6a','#f5ffbe'],
  grey:['#2a2b33','#4f5160','#8a8c98','#c4c5cc','#f1f1f3']
};
// Whose words: the dye of a voice wherever it is woven.
const voiceDye={book:'ink',human:'rose',correspondent:'sun',claude:'leaf',codex:'lapis',antigravity:'violet'};
// What kind of book: eight dye families, so the room sorts itself by colour.
const kindDye=k=>({novel:'lapis',drama:'lapis',poetry:'violet',scripture:'violet',philosophy:'ink',theology:'ink',
  essays:'sun',letters:'sun',journal:'sun',criticism:'sun','natural history':'leaf','history of science':'leaf',
  travel:'azur',cartography:'azur','memory arts':'scarlet',archive:'scarlet',reference:'scarlet',art:'scarlet'})[k]||'lime';
const dyeFamilies=[['lapis','novels and plays'],['violet','poetry'],['ink','philosophy'],['sun','essays, letters, journals'],
  ['leaf','natural history and science'],['azur','travel and charts'],['scarlet','memory arts, archives, reference'],['rose','her own manuscripts']];

function loom(canvas,w,h,seed=31){
  const r = random(seed), c=canvas.getContext('2d'), dpr=Math.max(1.6,devicePixelRatio);
  canvas.width=Math.max(1,canvas.clientWidth*dpr); canvas.height=Math.max(1,canvas.clientHeight*dpr);
  c.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
  const tint=(color,l) => {
    const stops=dyes[color],v=Math.max(0,Math.min(l*4,3.999)),i=Math.floor(v);
    const a=parseInt(stops[i].slice(1),16),b=parseInt(stops[i+1].slice(1),16);
    const chan=s=>(a>>s&255)*(1+i-v)+(b>>s&255)*(v-i)|0;
    return 'rgb('+[chan(16),chan(8),chan(0)].join(',')+')';
  };
  function yarn(rail,col,n=260,lo=0,hi=1,light=0,fuzz=1,alpha=1){
    // [x, y, spreadX, spreadY] at both ends and two handles per segment
    const phase=r()*5;
    for(let j=0;j<n;j++){
      const u=r(),t=lo+(hi-lo)*u, fly=r()<.105;
      const stray=(fly?44:3)*fuzz, shade=light+(r()-.5)*.31+
        Math.sin(phase+u*37)*.052+Math.sin(phase+u*162)*.043;
      c.beginPath();
      const pts=rail.map(([x,y,dx=0,dy=0])=>[x+dx*t+(r()-.5)*stray,y+dy*t+(r()-.5)*stray]);
      c.moveTo(...pts[0]);
      for(let k=1;k<pts.length;k+=3)c.bezierCurveTo(...pts[k],...pts[k+1],...pts[k+2]);
      c.lineWidth=fly?.38:(j<n*.47?1.65:.25+r()*.78);
      const first=pts[0],last=pts.at(-1);
      const grad=c.createLinearGradient(...first,...last);
      const face=.36+.27*Math.sin(u*Math.PI)-.07*u;
      for(let i=0;i<=6;i++){
        const v=face+shade+.145*Math.sin(i*1.66+phase*.42+u*2.55)-.08;
        grad.addColorStop(i/6,tint(col,v));
      }
      c.strokeStyle=grad;
      c.globalAlpha=(fly?.65:.96)*alpha;
      c.stroke();
    }
    c.globalAlpha=1;
  }
  return {c,r,yarn,tint};
}

// The full hanging: the book's length seen whole (carried between surfaces, and in Focus's return).
function hanging(canvas,human=false,color='lapis'){
  const {yarn}=loom(canvas,380,1000,human?9:54);
  const main=human?'rose':color, alt=human?'scarlet':'azur';
  const back=[[-90,-30,154],[96,192,149],[65,619,21],[4,1040,62]];
  yarn(back,'ink',610,0,1,-.05);
  yarn(back,main,160,.56,.83);
  const outer=[[-60,-46,226],[-75,398,254],[356,340,7],[197,614,53],[66,813,123],[70,860,23],[41,1055,95]];
  yarn(outer,alt,690,0,1,-.12);
  yarn(outer,main,310,.54,.95);
  const face=[[-120,-30,333],[-129,478,396],[341,390,-112],[171,701,69],[64,885,168],[171,886,17],[137,1044,118]];
  yarn(face,main,1420,0,1,-.04);
  yarn(face,'ink',265,.72,.855,-.04);
  yarn(face,main,340,.8,.97,.06);
  const turn=[[-19,1070,166],[3,651,166],[358,552,-86],[247,338,-81],[193,222,-58],[277,81,-76],[296,-61,-85]];
  yarn(turn,'ink',720,0,1,-.09);
  yarn(turn,main,350,0,.42,.04);
  yarn(turn,main,310,.45,.85,-.03);
  yarn(turn,'sun',23,.88,.93);
}

// A library hank. Every parameter is a fact about the book; see the legend on the library wall.
function hank(canvas,o){
  const {yarn:y,r}=loom(canvas,175,620,o.seed);
  const top=o.drop, d=o.d, half=o.width, col=o.col, n=o.n;
  // The cord it hangs by: longer the longer it has gone unopened.
  y([[86,-12,1.5],[86,top*.35,1.5],[86,top*.7,1.5],[86,top+8,1.5]],'ink',10,0,1,-.12,.25);
  const a=o.twist?half*1.15:r()*10-5;
  const left=86-half, right=86+half, b=top+d;
  if(o.cut){
    // Abandoned: the loop is cut through at the bottom and both legs fray.
    for(const [x,s] of [[left,-1],[right,1]]){
      const leg=[[x,top-4,s*14],[x+a*s*.3,top+d*.4,s*10],[x-a*s*.3,top+d*.7,s*12],[x+s*6,b-20,s*16,30]];
      y(leg,col,n*.55,0,1,-.1);
      y(leg,col,n*.18,.2,.6,.12,2.6);
    }
  }else{
    const rail=[[left,top-4,-22],[left+a,top+d*.36,14],[left-a,top+d*.46,-34],[left,b-96,-20],
      [left+5,b+5,-20,16],[right-4,b+5,24,16],[right,b-92,22],
      [right+a,top+d*.48,32],[right-a,top+d*.33,-11],[right,top-6,23]];
    y(rail,col,n*.62,0,1,-.12);
    y(rail,col,n*.18,.25,.49,.13,1.5);
    const fold=[[right+18,top-12,-30],[right+38,top+d*.27,-46],[left-28,top+d*.51,24],[left,b-88,24],
      [left+6,b+22,20,-24],[right+20,b+17,-19,-14],[right+22,b-86,-28],
      [right+21,top+d*.62,-16],[left-60,top+d*.29,58],[left-16,top-14,27]];
    y(fold,col,n*.75,0,1,.02);
    y(fold,col,n*.12,.55,.78,.08,1.7);
  }
  // Wraps at the head: one for each complete reading.
  for(let k=0;k<Math.min(o.wraps,6);k++){
    const cy=top+26+k*15,l=half*1.08+6;
    y([[86-l,cy,1,6],[86-l-2,cy+5,1,6],[86+l,cy+7,0,6],[86+l,cy,1,6]],'ink',26,0,1,.02,.35);
  }
  // Where she stopped, in a current reading: a marigold tie down the hank.
  if(o.tie!=null){
    const cy=top+40+(d-80)*o.tie,l=half*1.02+10;
    y([[86-l,cy,1,11],[86-l-3,cy+7,1,11],[86+l,cy+10,0,11],[86+l,cy,1,11]],'sun',70,0,1,.04,.5);
  }
}

// The reader's strip: the chapter as a warp. Picks cross it where notes are; the binding is where she is.
function strip(canvas,col,marks=[],seed=7){
  const W=120,H=1000,{yarn:y,r}=loom(canvas,W,H,seed);
  y([[-8,-10,120],[-6,H*.33,118],[-10,H*.66,122],[-8,H+10,120]],col,900,0,1,-.1,.6);
  for(let i=0;i<14;i++){
    const x=2+i*8.4+r()*3,dx=r()*8-4;
    y([[x,-10,7],[x+dx,H*.33,7],[x-dx,H*.66,7],[x,H+10,7]],i%5===4?'ink':col,70,0,1,-.12+(i%3)*.07,.45);
  }
  y([[W-6,-10,5],[W-5,H*.4,5],[W-7,H*.7,5],[W-6,H+10,5]],'ink',60,0,1,-.1,.3);
  for(const m of marks){
    const yy=m.y*H,wv=r()*4-2;
    y([[-4,yy,0,4],[W*.3,yy+wv,0,4],[W*.7,yy-wv,0,4],[W+4,yy,0,4]],m.dye,m.weight||26,0,1,.05,.3);
  }
}
// The binding that marks the place: a short marigold wrap, drawn once and moved.
function binding(canvas){
  const {yarn:y}=loom(canvas,140,40,3);
  y([[-2,10,0,20],[40,14,0,20],[100,6,0,20],[142,10,0,20]],'sun',150,0,1,.02,.35);
  y([[-2,6,0,4],[50,8,0,4],[90,4,0,4],[142,6,0,4]],'ink',20,0,1,-.1,.3);
}

// The selvedge: a warp-faced band down the right edge, one dyed section per surface.
function selvedge(canvas,sections){
  const W=60,H=1000,{yarn:y,r}=loom(canvas,W,H,41);
  const h=H/sections.length;
  y([[1,-10,0],[1,H*.3,0],[1,H*.6,0],[1,H+10,0]],'ink',30,0,1,-.15,.2);
  sections.forEach((s,i)=>{
    const t=i*h, plies=s.dyes;
    for(let k=0;k<11;k++){
      const x=6+k*5.2,col=plies[k%plies.length];
      y([[x,t-3,4],[x+r()*2-1,t+h*.35,4],[x+r()*2-1,t+h*.65,4],[x,t+h+3,4]],col,26,0,1,-.04+(k%2)*.05,.25);
    }
    y([[0,t,0,2],[20,t+1,0,2],[40,t-1,0,2],[W,t,0,2]],'paper',20,0,1,.2,.2);
  });
}
