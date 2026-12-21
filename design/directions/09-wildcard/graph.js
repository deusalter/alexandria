// The whole cloth. Every motif is a hank of the library's own silk on one rod, as long as the records it holds.
// Its records are stitched on it (the books' and hers down one leg, the agents' down the other, earlier higher).
// Relations between motifs are cords spliced by hand from the two hanks' dyes and knotted where they meet.
// Honesty: every cord, knot and thread is a counted relation; the silk of a hank is only where its records hang (D takes it down).
const KIND={echoes:'#b2342b',cites:'#2a3f8f',recalls:'#a47c00',drafts:'#a3164e',annotates:'#5d4a7a',contains:'#8a8578',wrote:'#8a8578',inferred:null,bridges:'#c48a00'};
const KIND_WORD={echoes:'echoes',cites:'cites',recalls:'recalls',drafts:'drafts',annotates:'annotates',contains:'contains',wrote:'wrote',inferred:'inferred by an agent',bridges:'bridges'};
const PROV={book:'#1c2030',human:'#ad174e',claude:'#096554',codex:'#214ac1',antigravity:'#7737a7'};
const HANK_DYES=['lapis','rose','sun','leaf','violet','scarlet','azur','lime','ink'];
// What kind of record sets the size and setting of its stitch; whose hand sets its form.
const KINDSET={work:{s:1.45,pad:1},author:{s:1.25,pad:1},passage:{s:1.05},motif:{s:1.3,ring:1},discovery:{s:1.25,ring:1},
  hypothesis:{s:1.15,ring:1},note:{s:.9},memory:{s:.92},scene:{s:.92},character:{s:.95}};
let graphMemory=null;
function graph(){
  const q=new URLSearchParams(location.search+'&'+(location.hash.split('?')[1]||''));
  const N=Math.max(500,Math.min(12000,+q.get('n')||4200));
  const g=A.makeGraph({nodes:N,seed:19}),r=random(803);
  const hud=q.get('hud')!=='0';
  document.body.classList.toggle('nohud',!hud);
  main.innerHTML=`<canvas id="weave"></canvas><canvas id="letters"></canvas>
    <footer class="band">
      <div class="graphHead"><h2 class="woven">The room</h2><p class="level"></p></div>
      <div class="bandKey"><div class="threadKey"></div>
        <p class="honesty">${stitch('book')}Every cord, knot and thread here is a counted relation, as thick as its count, slack by the share an agent only inferred and gold-wrapped where she made a bridge; the silk of a hank is only where its records hang, and <kbd>D</kbd> takes it down.</p></div>
      ${directions([['D','hangings','deco'],['A','drift','ambient'],['0','whole room','home'],['+','closer','near'],['−','further','far']])}
    </footer>
    <div class="inspect" hidden></div><p class="caption" aria-live="polite"></p>`;
  const paper=$('#weave'),gl=paper.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:true});
  const L=$('#letters'),c=L.getContext('2d'),detail=$('.inspect');
  if(!gl){detail.hidden=false;detail.textContent='WebGL2 unavailable';return}
  const rgb=col=>[1,3,5].map(i=>parseInt(col.slice(i,i+2),16)/255);
  const K=g.clusters.length;

  // ——— The rod. Motifs are ordered so that those most bound to each other hang side by side.
  const WW=1640,WH=860,ROD=126,X0=70,X1=1570,slot=(X1-X0)/K,S=slot*1.5/175,SY=S*1.45;
  const w=g.clusters.map(()=>new Float32Array(K));
  const pairs=new Map();
  g.edges.forEach(e=>{
    const a=g.nodes[e.source].cluster,b=g.nodes[e.target].cluster;if(a===b)return;
    w[a][b]++;w[b][a]++;
    const key=Math.min(a,b)*1000+Math.max(a,b);
    const p=pairs.get(key)||{a:Math.min(a,b),b:Math.max(a,b),n:0,inf:0,gold:0};
    p.n++;if(e.kind==='inferred')p.inf++;if(e.kind==='bridges'&&e.provenance==='human')p.gold++;pairs.set(key,p);
  });
  const order=[g.clusters.reduce((m,c,i)=>c.size>g.clusters[m].size?i:m,0)];
  while(order.length<K){
    const last=order.at(-1);let best=-1,score=-1;
    for(let j=0;j<K;j++){if(order.includes(j))continue;const s=w[last][j]*2+order.reduce((t,o)=>t+w[o][j],0)*.2+g.clusters[j].size*.001;if(s>score){score=s;best=j}}
    order.push(best);
  }
  const sizes=g.clusters.map(c=>c.size),mn=Math.min(...sizes),mx=Math.max(...sizes);
  const finds=g.clusters.map(()=>0);g.nodes.forEach(n=>{if(n.type==='discovery'&&n.ref)finds[n.cluster]++});
  const hanks=[];const byCluster=[];
  order.forEach((k,pos)=>{
    const norm=Math.sqrt((sizes[k]-mn)/((mx-mn)||1));
    const p={seed:k*37+905,col:HANK_DYES[pos%HANK_DYES.length],drop:8,d:220+300*norm,width:18+16*norm,n:280+880*norm,
      wraps:Math.min(6,finds[k]),tie:null,cut:false,twist:false};
    const x=X0+slot*(pos+.5);
    const h={k,pos,x,p,name:g.clusters[k].name,bottom:ROD+(p.drop+p.d+18)*SY,tex:null};
    hanks.push(h);byCluster[k]=h;
  });
  const wx=(h,u)=>h.x+(u-86)*S, wy=v=>ROD+v*SY;
  const legX=(h,agentMade)=>wx(h,86+(agentMade?1:-1)*h.p.width);

  // Records are stitched on their motif's hank: how far down is the year it entered (higher is earlier);
  // which leg is whose: the books on the left, what was written about them (hers and the agents') on the right.
  const nodes=g.nodes.map(n=>{
    const h=byCluster[n.cluster],agentMade=n.provenance!=='book';
    const frac=Math.max(.01,Math.min(1,(n.year-2010.4+r()*.8)/16.6));
    const v=h.p.drop+16+(h.p.d-44)*frac,u=86+(agentMade?1:-1)*h.p.width+(r()+r()-1)*h.p.width*.8;
    return {...n,x:wx(h,u),y:wy(v),k:n.cluster,agentMade,col:rgb(PROV[n.provenance]),real:!!n.ref};
  });
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const adj=nodes.map(()=>[]);
  g.edges.forEach((e,i)=>{adj[e.source].push(i);adj[e.target].push(i)});

  // ——— shaders. A negative width is in world units (it thickens as she comes closer); a positive one in pixels.
  const vs=`#version 300 es
  layout(location=0) in vec2 p; layout(location=1) in vec2 nrm; layout(location=2) in float w;
  layout(location=3) in vec4 dye; layout(location=4) in float along; layout(location=5) in float sway;
  uniform vec4 eye; uniform vec2 size; uniform float opacity,time,swayOn;
  out vec4 color; out float dash;
  void main(){
    vec2 q=p; q.x+=sin(time*.5+sway*1.7)*step(.5,sway)*swayOn*7.*clamp((p.y-${ROD}.)/500.,0.,1.);
    float ww=w<0.?max(.6,-w*eye.z):w;
    vec2 s=(q-eye.xy)*eye.z+nrm*ww;
    gl_Position=vec4(s*vec2(2.,-2.)/size,0.,1.);
    color=vec4(dye.rgb,dye.a*opacity); dash=along<0.?-1.:along*eye.z;
  }`;
  const fs=`#version 300 es
  precision highp float; in vec4 color; in float dash; out vec4 px;
  void main(){ if(dash>=0. && mod(dash,9.)>5.)discard; px=color; }`;
  const pvs=`#version 300 es
  layout(location=0) in vec2 p; layout(location=1) in vec4 dye; layout(location=2) in vec2 spec;
  uniform vec4 eye; uniform vec2 size; uniform float opacity;
  out vec4 color; out float real;
  void main(){
    gl_Position=vec4((p-eye.xy)*eye.z*vec2(2.,-2.)/size,0.,1.);
    gl_PointSize=spec.x*eye.w*clamp(pow(eye.z,.42),.62,2.6);
    color=vec4(dye.rgb,dye.a*opacity); real=spec.y;
  }`;
  const pfs=`#version 300 es
  precision highp float; in vec4 color; in float real; out vec4 px;
  void main(){
    float d=length(gl_PointCoord-.5);
    if(d>.5)discard;
    if(real<.5){ if(d<.27)discard; px=vec4(color.rgb,color.a*.95); return; }
    px=vec4(color.rgb*(d>.36?.7:1.),color.a*(1.-smoothstep(.42,.5,d)));
  }`;
  const tvs=`#version 300 es
  layout(location=0) in vec2 p; layout(location=1) in vec2 uv; layout(location=2) in float sw;
  uniform vec4 eye; uniform vec2 size; uniform float time,swayOn; out vec2 vuv;
  void main(){ vec2 q=p; q.x+=sin(time*.5+sw*1.7)*swayOn*7.*uv.y*uv.y; gl_Position=vec4((q-eye.xy)*eye.z*vec2(2.,-2.)/size,0.,1.); vuv=uv; }`;
  const tfs=`#version 300 es
  precision highp float; in vec2 vuv; uniform sampler2D tex; uniform float opacity; out vec4 px;
  void main(){ px=texture(tex,vuv)*opacity; }`;
  function program(v,f){
    const pr=gl.createProgram();
    for(const [kind,src] of [[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]]){
      const sh=gl.createShader(kind);gl.shaderSource(sh,src);gl.compileShader(sh);
      if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
      gl.attachShader(pr,sh);gl.deleteShader(sh);
    }
    gl.linkProgram(pr);
    if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pr));
    const u={};['eye','size','opacity','time','swayOn','tex'].forEach(k=>u[k]=gl.getUniformLocation(pr,k));
    return {pr,u};
  }
  const LP=program(vs,fs),PP=program(pvs,pfs),TP=program(tvs,tfs);
  gl.enable(gl.BLEND);
  const straight=()=>gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  straight();
  // Line meshes: 11 floats per vertex [x,y,nx,ny,w,r,g,b,a,along,sway].
  function lineMesh(){
    const buf=gl.createBuffer(),vao=gl.createVertexArray();let count=0;
    gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    for(const [i,n,o] of [[0,2,0],[1,2,8],[2,1,16],[3,4,20],[4,1,36],[5,1,40]]){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,n,gl.FLOAT,false,44,o)}
    return {set(a){gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(a),gl.DYNAMIC_DRAW);count=a.length/11},
      draw(fade=1){if(!count||fade<=.001)return;gl.bindVertexArray(vao);gl.uniform1f(LP.u.opacity,fade);gl.drawArrays(gl.TRIANGLES,0,count)},
      dispose(){gl.deleteBuffer(buf);gl.deleteVertexArray(vao)}};
  }
  function thread(out,pts,wd,col,broken,sway=0){
    let len=0;
    for(let i=1;i<pts.length;i++){
      const [x1,y1]=pts[i-1],[x2,y2]=pts[i],dx=x2-x1,dy=y2-y1,l=Math.hypot(dx,dy)||1,nx=-dy/l,ny=dx/l;
      const a0=broken?len:-1,a1=broken?len+l:-1;
      const v=(x,y,s,al)=>out.push(x,y,nx*s,ny*s,wd,...col,al,sway);
      v(x1,y1,1,a0);v(x1,y1,-1,a0);v(x2,y2,1,a1);v(x2,y2,1,a1);v(x1,y1,-1,a0);v(x2,y2,-1,a1);
      len+=l;
    }
  }
  const bez=(p0,p1,p2,p3,n=20)=>{const o=[];for(let i=0;i<=n;i++){const t=i/n,u=1-t;o.push([u*u*u*p0[0]+3*u*u*t*p1[0]+3*u*t*t*p2[0]+t*t*t*p3[0],u*u*u*p0[1]+3*u*u*t*p1[1]+3*u*t*t*p2[1]+t*t*t*p3[1]])}return o};

  // ——— Cords: for each pair of motifs, a strand leaves the foot of each hank in its own dye and they are knotted together.
  // As thick as the relations they carry; the knot hangs lower by the share only inferred; a gold wrap where she made a bridge.
  function cordGeo(p){
    const A=byCluster[p.a],B=byCluster[p.b],share=p.inf/p.n;
    const span=Math.abs(B.x-A.x);
    const ky=Math.min(WH-26,Math.max(A.bottom,B.bottom)+24+span*.17+share*90);
    const k=[(A.x+B.x)/2+(B.bottom-A.bottom)*.08,ky];
    const strand=H=>{
      const a0=[H.x+Math.max(-10,Math.min(10,(k[0]-H.x)*.03)),H.bottom-6];
      return bez(a0,[a0[0],a0[1]+(k[1]-a0[1])*.78],[k[0]-(k[0]-a0[0])*.42,k[1]],k,22);
    };
    return {A,B,k,sa:strand(A),sb:strand(B),share};
  }
  const geoCache=new Map();
  const geoOf=(a,b)=>{const key=Math.min(a,b)*1000+Math.max(a,b);if(!geoCache.has(key))geoCache.set(key,cordGeo(pairs.get(key)||{a:Math.min(a,b),b:Math.max(a,b),n:1,inf:0}));return geoCache.get(key)};
  function rope(out,pts,n,dye,al){
    const F=Math.min(18,3+Math.round(Math.sqrt(n)*1.3)),spread=1.3+Math.sqrt(n)*.95,st=dyes[dye];
    for(let f=0;f<F;f++){
      const off=(F>1?f/(F-1)-.5:0)*spread,ph=r()*6;
      const pts2=pts.map((p,i)=>{
        const t=i/(pts.length-1),a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)];
        const dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy)||1;
        const o=off*(.35+.65*Math.sin(Math.PI*Math.min(1,t*1.4)))+Math.sin(t*11+ph)*spread*.1;
        return [p[0]-dy/l*o,p[1]+dx/l*o];
      });
      thread(out,pts2,-(.6+r()*.5),[...rgb(st[1+f%3]),.92*al],false,1);
    }
  }
  function knot(out,[kx,ky],n,da,db,gold,al){
    const rk=2.6+Math.sqrt(n)*.75;
    [[da,-1],[db,1]].forEach(([dye,s])=>{
      const st=dyes[dye],F=Math.min(7,2+Math.round(Math.sqrt(n)*.6));
      for(let f=0;f<F;f++){
        const rr=rk*(.8+f/F*.4),pts=[];
        for(let i=0;i<=22;i++){const t=i/22*Math.PI*2+s*.6;pts.push([kx+s*rk*.42+Math.cos(t)*rr,ky-rk*.15+Math.sin(t)*rr*.78])}
        thread(out,pts,-(.42+r()*.25),[...rgb(st[1+f%3]),.95*al],false,1);
        const tail=[[kx,ky+rk*.5],[kx+s*rk*(.5+r()*.3),ky+rk*2.2],[kx+s*rk*(.9+r()*.5),ky+rk*(3.2+r())]];
        thread(out,bez(tail[0],tail[1],tail[1],tail[2],6),-(.35+r()*.2),[...rgb(st[2+f%2]),.85*al],false,1);
      }
    });
    if(gold)for(let j=0;j<4;j++)thread(out,[[kx-rk*1.15,ky-rk*1.05+j*.8],[kx+rk*1.15,ky-rk*1.05+j*.8+.3]],-.55,[...rgb(dyes.sun[1+j%3]),1],false,1);
  }
  const ranked=[...pairs.values()].sort((x,y)=>y.n-x.n);
  const farCut=ranked[Math.min(29,ranked.length-1)]?.n||1;
  const farCords=lineMesh(),midCords=lineMesh();{
    const a=[],b=[];
    ranked.forEach((p,i)=>{
      if(i>=60||p.n<3)return;
      const out=p.n>=farCut?a:b,G=geoOf(p.a,p.b),al=p.n>=farCut?1:.78;
      rope(out,G.sa,p.n,G.A.p.col,al);rope(out,G.sb,p.n,G.B.p.col,al);
      knot(out,G.k,p.n,G.A.p.col,G.B.p.col,p.gold>0,al);
    });
    farCords.set(a);midCords.set(b);
    paper.dataset.cords=pairs.size+' pairs of motifs, '+ranked.filter(p=>p.n>=farCut).length+' cords at the far view';
  }
  // The rod itself, and a hook for every hank.
  const rodMesh=lineMesh();{
    const a=[];thread(a,[[X0-30,ROD-3],[X1+30,ROD-3]],4.5,[.11,.12,.19,1],false);
    hanks.forEach(h=>thread(a,[[h.x,ROD-9],[h.x,ROD+2]],2,[.11,.12,.19,1],false));
    rodMesh.set(a);
  }
  // ——— The hanks: the library's own silk, painted once per motif into a texture, a few each frame.
  const TW=Math.round(175*1.7),TH=Math.round(620*1.7);
  const qbuf=gl.createBuffer(),qvao=gl.createVertexArray();
  gl.bindVertexArray(qvao);gl.bindBuffer(gl.ARRAY_BUFFER,qbuf);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(hanks.flatMap(h=>{
    const x0=wx(h,0),x1=wx(h,175),y0=ROD,y1=ROD+620*SY,s=h.pos;
    return [x0,y0,0,0,s, x1,y0,1,0,s, x0,y1,0,1,s, x0,y1,0,1,s, x1,y0,1,0,s, x1,y1,1,1,s];
  })),gl.STATIC_DRAW);
  for(const [i,n,o] of [[0,2,0],[1,2,8],[2,1,16]]){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,n,gl.FLOAT,false,20,o)}
  let painting=0;
  function paintSome(){
    const t0=performance.now();
    while(painting<hanks.length&&performance.now()-t0<14){
      const h=hanks[painting++],cv=document.createElement('canvas'),dp=Math.max(1.6,devicePixelRatio);
      Object.defineProperty(cv,'clientWidth',{value:TW/dp});Object.defineProperty(cv,'clientHeight',{value:TH/dp});
      hank(cv,h.p);
      const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,cv);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      h.tex=tex;
    }
    if(painting>=hanks.length)paper.dataset.painted='1';
  }
  const near=lineMesh(),chosenMesh=lineMesh();
  // Stitches far and middle: filled knots are records; open rings were grown to fill the motif.
  const pbuf=gl.createBuffer(),pvao=gl.createVertexArray();
  gl.bindVertexArray(pvao);gl.bindBuffer(gl.ARRAY_BUFFER,pbuf);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(nodes.flatMap(n=>[n.x,n.y,...n.col,n.real?1:.7,(n.real?1.9:1.6)+7*n.weight,n.real?1:0])),gl.STATIC_DRAW);
  for(const [i,n,o] of [[0,2,0],[1,4,8],[2,2,24]]){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,n,gl.FLOAT,false,32,o)}

  // ——— A single thread runs with the silk: down its hank's leg, along the cord to the knot, and up into the other hank.
  const edgeColour=e=>{
    if(e.kind==='inferred')return [...rgb(PROV[e.provenance]||'#555555'),.95];
    if(e.kind==='bridges')return e.provenance==='human'?[...rgb('#c48a00'),1]:[...rgb('#8d93a3'),.95];
    if(e.kind==='annotates')return [...rgb(PROV[e.provenance]),.9];
    return [...rgb(KIND[e.kind]),.92];
  };
  function route(e){
    let a=nodes[e.source],b=nodes[e.target];
    const la=legX(byCluster[a.k],a.agentMade),lb=legX(byCluster[b.k],b.agentMade);
    if(a.k===b.k)return bez([a.x,a.y],[la,a.y+(b.y-a.y)*.3],[lb,a.y+(b.y-a.y)*.7],[b.x,b.y],16);
    const G=geoOf(a.k,b.k);
    if(G.A.k!==a.k)[a,b]=[b,a];
    const down=(n,lx,H)=>bez([n.x,n.y],[lx,n.y+12],[lx,H.bottom-30],[H.x,H.bottom-6],10);
    const pa=legX(byCluster[a.k],a.agentMade),pb=legX(byCluster[b.k],b.agentMade);
    return [...down(a,pa,G.A),...G.sa.slice(1),...[...G.sb].reverse().slice(1),...down(b,pb,G.B).reverse().slice(1)];
  }
  function edgeInto(out,e,wd){thread(out,route(e),wd,edgeColour(e),e.kind==='inferred'||(e.kind==='bridges'&&e.confidence<1))}

  // ——— camera and state
  let chosen=null,hover=null,frame,dpr,base,down,ambient=false,travel=0,deco=graphMemory?.deco??true,pull=0,lastNear='',lastLevel='';
  const HOME={x:820,y:WH/2,z:1};
  const cam={...HOME},goal={...cam};
  let vx=0,vy=0,vw=1,vh=1;
  function resize(){
    vw=paper.clientWidth||innerWidth;vh=paper.clientHeight||innerHeight;
    dpr=Math.min(2,devicePixelRatio);base=Math.min(vw/WW,vh/WH);
    L.width=paper.width=vw*dpr;L.height=paper.height=vh*dpr;
    gl.viewport(0,0,paper.width,paper.height);
    c.setTransform(dpr,0,0,dpr,0,0);
  }
  resize();addEventListener('resize',resize);
  const screen=n=>[(n.x-cam.x)*cam.z*base+vw/2,(n.y-cam.y)*cam.z*base+vh/2];
  const inView=(n,m=0)=>{const [x,y]=screen(n);return x>-m&&x<vw+m&&y>-m&&y<vh+m};
  const level=()=>cam.z<1.7?'far':cam.z<3.8?'mid':'near';
  const sorted=[...nodes].sort((a,b)=>b.weight-a.weight);
  let hitboxes=[];
  // Single threads only for what is hovered or held: the rest of a hank's threads are its silk.
  function rebuildNear(){
    const key=(hover?.index??'')+'|'+(chosen?.index??'');
    if(key===lastNear)return;lastNear=key;
    const a=[];
    if(hover&&hover!==chosen)adj[hover.index].slice(0,40).forEach(i=>edgeInto(a,g.edges[i],1.4));
    near.set(a);
  }
  function halo(txt,x,y,font,fill='#1c2030',width=5){
    c.font=font;c.lineJoin='round';c.strokeStyle='rgba(243,244,241,.94)';c.lineWidth=width;c.strokeText(txt,x,y);c.fillStyle=fill;c.fillText(txt,x,y);
  }
  const glyph=new Map();
  const path=v=>{if(!glyph.has(v))glyph.set(v,new Path2D(marks[v]||marks.book));return glyph.get(v)};
  function stitchAt(v,x,y){c.save();c.translate(x,y);c.scale(.62,.62);c.strokeStyle=PROV[v]||'#1c2030';c.lineWidth=2.6;c.stroke(path(v));c.restore()}
  const shade=(hex,k)=>{const [r0,g0,b0]=rgb(hex);return `rgb(${[r0,g0,b0].map(v=>Math.round(255*Math.max(0,Math.min(1,v*(1+k))))).join(',')})`};
  // Close in, a record is an embroidered stitch: its form is whose hand, its size and setting what kind; a grown one is only tacked.
  function embroider(n,x,y){
    const k=KINDSET[n.type]||{s:1},sc=k.s*Math.min(1.3,.42+cam.z*.06),col=PROV[n.provenance]||'#1c2030';
    c.save();c.translate(x-12*sc,y-10*sc);c.scale(sc,sc);c.lineCap='round';c.lineJoin='round';
    if(k.pad){c.globalAlpha=n.real?.9:.35;c.strokeStyle=shade(col,1.6);c.lineWidth=1.1;for(let i=0;i<9;i++){c.beginPath();c.moveTo(-3+i*3.4,1);c.lineTo(-1+i*3.4,19);c.stroke()}}
    if(k.ring){c.beginPath();c.arc(12,10,13.5,0,7);c.strokeStyle=col;c.lineWidth=1.3;c.globalAlpha=.8;c.setLineDash(n.real?[]:[2,3]);c.stroke();c.setLineDash([])}
    if(n.real){
      c.globalAlpha=1;c.strokeStyle=shade(col,-.45);c.lineWidth=4.4;c.stroke(path(n.provenance));
      c.strokeStyle=col;c.lineWidth=2.7;c.stroke(path(n.provenance));
      c.strokeStyle='rgba(255,255,255,.38)';c.lineWidth=.9;c.stroke(path(n.provenance));
    }else{c.globalAlpha=.8;c.setLineDash([2.4,2.8]);c.strokeStyle=col;c.lineWidth=1.7;c.stroke(path(n.provenance))}
    c.restore();
  }
  const keys={
    cords:`<span><svg viewBox="0 0 44 16"><path d="M2 1Q4 14 22 13" stroke="#ea1c62" stroke-width="2.4" fill="none"/><path d="M42 1Q40 14 22 13" stroke="#2d4fe6" stroke-width="2.4" fill="none"/><circle cx="22" cy="12.5" r="3" fill="none" stroke="#1c2030" stroke-width="1.6"/></svg>a cord: two hanks’ dyes knotted, thick by count</span>
      <span><svg viewBox="0 0 44 16"><path d="M2 1Q22 30 42 1" stroke="#555a68" stroke-width="1.6" fill="none"/></svg>lower: more only inferred</span>
      <span><i class="gold"></i>gold wrap: her bridge</span><span><b class="real"></b>a record</span><span><b></b>grown, not a record</span>`,
    stitches:`${['book','human','claude','codex','antigravity'].map(v=>`<span>${stitch(v)}${{book:'the books',human:'Ines',claude:'Claude Code',codex:'Codex',antigravity:'Antigravity'}[v]}</span>`).join('')}
      <span><svg viewBox="0 0 30 14"><path d="M2 7H28" stroke="#555a68" stroke-width="2" stroke-dasharray="3 3" fill="none"/></svg>tacked: grown</span>
      ${['echoes','cites','recalls','drafts'].map(k=>`<span><i style="background:${KIND[k]}"></i>${k}</span>`).join('')}<span><i class="inf"></i>inferred</span>`
  };
  function setLevel(lv){
    if(lv===lastLevel)return;lastLevel=lv;document.body.dataset.level=lv;
    $('.graphHead h2').textContent={far:'The room',mid:'The hanks',near:'Stitches'}[lv];
    $('.level').textContent={far:`${N.toLocaleString('en-US')} records hung on ${K} hanks, each as long as the records it holds.`,
      mid:'Each record is stitched on its hank, earlier higher; the books on the left leg, what was written about them, hers and the agents’, on the right.',
      near:'A stitch’s form is whose hand; its size and setting, what kind of record.'}[lv];
    $('.threadKey').innerHTML=lv==='near'?keys.stitches:keys.cords;
  }
  function wrap(txt,maxW){
    const words=txt.split(' '),lines=[''];
    for(const w0 of words){const t=(lines.at(-1)+' '+w0).trim();if(c.measureText(t).width>maxW&&lines.at(-1))lines.push(w0);else lines[lines.length-1]=t}
    return lines;
  }
  function labels(){
    hitboxes=[];
    c.clearRect(0,0,vw,vh);
    if(ambient)return;
    const lv=level(),boxes=[];setLevel(lv);
    // Every motif is named on a tag above its hook.
    const sp=slot*cam.z*base;
    c.font='400 15px "Crimson Pro"';
    const stag=sp<150&&cam.z<1.7,maxW=Math.max(64,Math.min(200,stag?sp*2-12:sp-14));
    for(const h of hanks){
      const [sx,sy]=screen({x:h.x,y:ROD});
      if(sx<-120||sx>vw+120||sy<24)continue;
      const lines=wrap(h.name,maxW),row=stag?(h.pos%2?0:1):0,lh=16.5;
      const bottomY=sy-13-3*cam.z*base-row*38,topY=bottomY-lines.length*lh;
      if(topY<2)continue;
      if(chosen&&!detail.hidden&&hud&&sx+maxW/2>vw-470)continue;
      c.strokeStyle='rgba(28,32,48,.45)';c.lineWidth=.8;c.beginPath();c.moveTo(sx,bottomY+3);c.lineTo(sx,sy-9);c.stroke();
      lines.forEach((t,i)=>{const tw=c.measureText(t).width;halo(t,sx-tw/2,topY+lh*(i+1)-4,c.font,'#1c2030',4)});
      hitboxes.push({left:sx-maxW/2,top:topY,w:maxW,h:bottomY-topY,hank:h});
    }
    function label(n,txt,force=false){
      const [x,y]=screen(n);
      if(x<30||x>vw-90||y<20||y>vh-24)return;
      c.font='italic 400 16px "Crimson Pro"';
      const w0=c.measureText(txt).width+16,h0=20;
      const left=Math.max(6,Math.min(x+10,vw-w0-20)),top=y-8;
      if(chosen&&!detail.hidden&&left+w0>vw-460&&hud)return;
      if(!force&&boxes.some(b=>left<b[2]&&left+w0>b[0]&&top<b[3]&&top+h0>b[1]))return;
      hitboxes.push({left,top,w:w0,h:h0,n});boxes.push([left-8,top-6,left+w0+8,top+h0+6]);
      stitchAt(n.provenance,left,top+2);halo(txt,left+17,top+14,c.font,n.real?'#1c2030':'#555a68');
    }
    if(lv==='near'){
      let drawn=0;
      for(const n of sorted){if(drawn>2600)break;if(!inView(n,20))continue;const [x,y]=screen(n);embroider(n,x,y);drawn++}
    }
    if(chosen){
      const [x,y]=screen(chosen);c.strokeStyle='#1c2030';c.lineWidth=1.6;c.beginPath();c.arc(x,y,14,0,7);c.stroke();
      label(chosen,chosen.label.length>60?chosen.label.slice(0,58)+'…':chosen.label,true);
    }
    if(hover?.label&&hover!==chosen)label(hover,hover.label,true);
    if(lv!=='far')for(const n of sorted){
      if(n===hover||n===chosen)continue;
      if(lv==='mid'&&!['motif','work'].includes(n.type))continue;
      if(boxes.length>=(lv==='mid'?14:26))break;
      if(!inView(n,-30))continue;
      label(n,n.label.length>52?n.label.slice(0,50)+'…':n.label);
    }
  }
  let captionAt=0;
  function caption(now){
    if(now-captionAt<7000)return;captionAt=now;
    const pool=nodes.filter(n=>n.real&&inView(n,-80)&&A.get(n.ref));
    const n=pool[Math.floor(Math.random()*pool.length)];
    const el=$('.caption');if(!n){el.classList.remove('on');return}
    const t=(A.textOf(n.ref)||A.get(n.ref).note||A.get(n.ref).thesis||A.get(n.ref).claim||'').replace(/\s+/g,' ');
    // A whole sentence, never one cut at its start; a long one is shortened at a word and says so.
    const sents=t.split(/(?<=[.!?][”’"]?)\s+/);let s=sents.find(x=>x.length>=20&&x.length<=190)||sents[0]||'';
    if(s.length>190)s=s.slice(0,s.lastIndexOf(' ',170))+'…';
    el.innerHTML=`<span class="q">“${esc(s)}”</span><span class="src">${stitch(n.provenance)}${esc(A.label(n.ref))}</span>`;
    el.classList.remove('on');void el.offsetWidth;el.classList.add('on');
  }
  function renderFrame(now){
    if(painting<hanks.length)paintSome();
    if(ambient){
      const t=(now-travel)*.00009;
      goal.x=820+300*Math.sin(t);goal.y=WH/2-20+90*Math.cos(.72*t);goal.z=1.25+.25*Math.sin(t*.58);
      caption(now);
    }
    if(!down&&!ambient){goal.x+=vx;goal.y+=vy;vx*=.86;vy*=.86}
    const lerp=quiet||down?1:pull>now?.045:.155;
    for(const k in cam)cam[k]+=(goal[k]-cam[k])*lerp;
    rebuildNear();
    gl.clear(gl.COLOR_BUFFER_BIT);
    const lv=level(),dim=chosen?.3:1,sw=ambient&&!quiet?1:0;
    const eye=u=>{gl.uniform4f(u.eye,cam.x,cam.y,cam.z*base,dpr);gl.uniform2f(u.size,vw,vh)};
    if(deco){
      gl.useProgram(TP.pr);eye(TP.u);gl.uniform1f(TP.u.time,now/1000);gl.uniform1f(TP.u.swayOn,sw);gl.uniform1i(TP.u.tex,0);
      gl.uniform1f(TP.u.opacity,(lv==='near'?.42:1)*(chosen?.55:1));
      gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.activeTexture(gl.TEXTURE0);gl.bindVertexArray(qvao);
      hanks.forEach((h,i)=>{if(!h.tex)return;gl.bindTexture(gl.TEXTURE_2D,h.tex);gl.drawArrays(gl.TRIANGLES,i*6,6)});
      straight();
    }
    gl.useProgram(LP.pr);eye(LP.u);gl.uniform1f(LP.u.time,now/1000);gl.uniform1f(LP.u.swayOn,sw);
    const cl=v=>Math.max(0,Math.min(1,v));
    rodMesh.draw(1);
    farCords.draw(cl((5.5-cam.z)/2.5)*dim);
    midCords.draw(cl((cam.z-1.2)/.5)*cl((5.5-cam.z)/2.5)*dim);
    near.draw(1);chosenMesh.draw(1);
    if(lv!=='near'){
      gl.useProgram(PP.pr);eye(PP.u);gl.uniform1f(PP.u.opacity,chosen?.45:lv==='far'?.6:.95);
      gl.bindVertexArray(pvao);gl.drawArrays(gl.POINTS,0,nodes.length);
    }
    labels();
    graphMemory={cam:{...goal},chosen:chosen?.id,deco};
    frame=requestAnimationFrame(renderFrame);
  }
  function zoom(z,x=vw/2,y=vh/2){
    const old=goal.z;
    goal.z=Math.min(18,Math.max(.62,goal.z*z));
    goal.x+=(x-vw/2)*(1/old-1/goal.z)/base;
    goal.y+=(y-vh/2)*(1/old-1/goal.z)/base;
  }
  function nearest(e){
    const rc=paper.getBoundingClientRect(),ex=e.clientX-rc.left,ey=e.clientY-rc.top;
    const lab=hitboxes.find(({left,top,w:bw,h})=>ex>=left&&ex<=left+bw&&ey>=top&&ey<=top+h);
    if(lab)return lab.hank?{hank:lab.hank}:lab.n;
    let min=16,hit=null;
    for(const n of nodes){const [x,y]=screen(n),d=Math.hypot(ex-x,ey-y);if(d<min){min=d;hit=n}}
    return hit;
  }
  // A hub stays readable: at most forty threads, grouped by kind and by the hank they lead to; the rest are counted.
  function choose(n,fly=true){
    chosen=n;detail.hidden=!n;lastNear='';
    if(!n){chosenMesh.set([]);return}
    const es=adj[n.index].map(i=>g.edges[i]);
    const groups=new Map();
    for(const e of es){
      const o=nodes[e.source===n.index?e.target:e.source],key=e.kind+'|'+o.k;
      if(!groups.has(key))groups.set(key,{kind:e.kind,k:o.k,es:[]});groups.get(key).es.push(e);
    }
    const gs=[...groups.values()].sort((a,b)=>b.es.length-a.es.length);
    const drawn=[];for(let round=0;drawn.length<40&&round<40;round++)for(const gr of gs){if(gr.es[round]&&drawn.length<40)drawn.push(gr.es[round])}
    const a=[];drawn.forEach(e=>edgeInto(a,e,2));chosenMesh.set(a);
    const rec=n.ref&&A.get(n.ref);
    const text=rec?(A.textOf(n.ref)||rec.note||rec.thesis||rec.claim||rec.gloss||rec.summary||'').replace(/\s+/g,' '):'';
    detail.innerHTML=`<p class="kindline">${stitch(n.provenance)}${rec?"":"grown in the pattern of "}${esc(voices[n.provenance]||n.provenance)}${rec?"":"’s"} · ${n.type} · ${n.year} · on the hank of ${esc(g.clusters[n.k].name)}</p>
      <h3>${esc(n.label)}</h3>
      ${rec?`<p class="excerpt ${n.provenance}">${md(text.slice(0,220))}${text.length>220?'…':''}</p><button class="act" data-act="fall"><kbd>Enter</kbd>fall into the page</button>`:
        `<p class="grown"><b></b>Grown, not a record. This stitch was generated to fill the hank of ${esc(g.clusters[n.k].name)}; there is no page behind it.</p>`}
      <p class="count">${es.length} threads${es.length>drawn.length?`, ${drawn.length} drawn, the rest counted`:''}</p>
      ${gs.slice(0,9).map(gr=>`<div class="group"><span class="k"><i style="background:${gr.kind==='inferred'?'transparent':KIND[gr.kind]||'#888'}" class="${gr.kind}"></i>${KIND_WORD[gr.kind]} · ${esc(g.clusters[gr.k].name)} · ${gr.es.length}</span>
        ${gr.es.slice(0,3).map(e=>{const o=nodes[e.source===n.index?e.target:e.source];return `<button data-act="follow" data-index="${o.index}" class="${o.real?'':'grown'}">${esc(o.label.length>54?o.label.slice(0,52)+'…':o.label)}</button>`}).join('')}</div>`).join('')}
      ${gs.length>9?`<p class="count">and ${gs.slice(9).reduce((s,x)=>s+x.es.length,0)} more in ${gs.length-9} smaller groups</p>`:''}`;
    if(fly){goal.x=n.x+(hud?170:0)/(Math.max(goal.z,2.6)*base);goal.y=n.y;goal.z=Math.max(goal.z,2.6)}
  }
  function fall(n){
    if(!n?.ref){detail.querySelector('.grown')?.animate([{opacity:.2},{opacity:1}],{duration:300});return}
    goal.x=n.x;goal.y=n.y;goal.z=Math.min(18,cam.z*5);
    setTimeout(()=>visit(n.ref),quiet?0:420);
  }
  action.follow=b=>choose(nodes[+b.dataset.index]);
  action.fall=()=>fall(chosen);
  action.home=()=>{choose(null);vx=vy=0;Object.assign(goal,HOME)};
  action.near=()=>zoom(1.65);action.far=()=>zoom(1/1.65);
  action.deco=()=>{deco=!deco;document.body.classList.toggle('undressed',!deco)};
  action.ambient=()=>{
    ambient=!ambient;travel=performance.now();captionAt=performance.now()-4500;document.body.classList.toggle('ambient',ambient);
    choose(null);hover=null;vx=vy=0;$('.caption').classList.remove('on');resize();
  };
  action.escape=()=>{if(chosen){choose(null);return true}return false};
  action.key=e=>{
    if(e.key==='d')action.deco();
    if(e.key==='a')action.ambient();
    if(e.key==='0'||e.key==='Home')action.home();
    if(e.key==='+'||e.key==='=')action.near();
    if(e.key==='-'||e.key==='_')action.far();
    if(e.key==='Enter'&&chosen)fall(chosen);
    if(ambient&&!['a','Escape'].includes(e.key))action.ambient();
  };
  paper.onwheel=e=>{e.preventDefault();if(!ambient)zoom(Math.exp(-e.deltaY*.0015),e.clientX,e.clientY)};
  paper.onpointerdown=e=>{
    if(ambient){action.ambient();return}
    vx=vy=0;paper.setPointerCapture(e.pointerId);down={x:e.clientX,y:e.clientY,moved:0};
  };
  paper.onpointermove=e=>{
    if(ambient)return;
    if(!down){let h=nearest(e);if(h?.hank)h=null;if(h!==hover){hover=h;lastNear=''}paper.style.cursor=h?'pointer':'grab';return}
    const dx=down.x-e.clientX,dy=down.y-e.clientY;
    down.moved+=Math.abs(dx)+Math.abs(dy);down.x=e.clientX;down.y=e.clientY;
    vx=dx/(cam.z*base);vy=dy/(cam.z*base);goal.x+=vx;goal.y+=vy;hover=null;
  };
  paper.onpointerup=e=>{
    if(down&&down.moved<5){
      const n=nearest(e);
      if(n?.hank){choose(null);Object.assign(goal,{x:n.hank.x,y:(ROD+n.hank.bottom)/2+20,z:2.6})}
      else if(n)choose(n);else choose(null);
    }
    down=null;
  };
  paper.onpointerleave=()=>{hover=null;lastNear=''};
  // Enter from where you were: open on the stitch of what she was reading, then pull back into the room.
  const fromRef={reader:currentText,summon:currentText,studio:chapter,'human-memory':humanId,discovery:discoveryId,'agent-memory':A.agent(agentId).memory.hypotheses[hyp]?.id,library:books[pick]?.id}[prior];
  const focus=q.get('focus')&&(byId.get(q.get('focus'))||nodes.find(n=>n.label.toLowerCase()===q.get('focus').toLowerCase()));
  const zq={far:1,mid:2.4,near:6}[q.get('zoom')];
  if(focus){choose(focus,false);Object.assign(cam,{x:focus.x+(hud?170:0)/((zq||3)*base),y:focus.y,z:zq||3});Object.assign(goal,cam)}
  else if(fromRef&&byId.get(fromRef)&&!q.get('zoom')){
    const n=byId.get(fromRef);choose(n,false);
    Object.assign(cam,{x:n.x,y:n.y,z:7});Object.assign(goal,{x:(n.x+HOME.x)/2,y:(n.y+HOME.y)/2,z:1.9});pull=performance.now()+1400;
  }else if(graphMemory&&!q.get('zoom')){Object.assign(cam,graphMemory.cam);Object.assign(goal,graphMemory.cam);const n=byId.get(graphMemory.chosen);if(n)choose(n,false)}
  else if(zq){Object.assign(cam,{...HOME,z:zq},zq>1?{y:ROD+(vh/2-100)/(zq*base)}:{});Object.assign(goal,cam)}
  document.body.classList.toggle('undressed',!deco);resize();
  if(q.get('ambient')==='1')action.ambient();
  frame=requestAnimationFrame(renderFrame);
  release=()=>{
    cancelAnimationFrame(frame);removeEventListener('resize',resize);
    [farCords,midCords,rodMesh,near,chosenMesh].forEach(m=>m.dispose());gl.deleteBuffer(pbuf);gl.deleteVertexArray(pvao);
    gl.deleteBuffer(qbuf);gl.deleteVertexArray(qvao);hanks.forEach(h=>h.tex&&gl.deleteTexture(h.tex));
    gl.deleteProgram(LP.pr);gl.deleteProgram(PP.pr);gl.deleteProgram(TP.pr);
    document.body.classList.remove('nohud','undressed');delete document.body.dataset.level;action.key=null;action.escape=null;
  };
}
