/* Mordant — graph.js (round two)
   The plant, seen whole from above.

   A stem is drawn only where real lines run, and it is as thick as the lines it carries.
   The colour under it is only the year.

   - Layout is a plant, not a force field. Every motif-cluster is a rosette; the rosettes hang on a
     tree of stems, and the tree is the strongest tree of real, asserted lines between clusters, grown
     outward from the largest one. Inside a rosette the things are set on a phyllotactic spiral, the
     most-connected at the heart.
   - Veins are bundles of real relations (as in design/graphs/mycelium, nothing is free): a relation
     between two things runs thing → branch → heart → (stems of the tree) → heart → branch → thing, and
     every segment is as thick as the number of asserted relations routed through it. A floret with
     no asserted relation has no stalk. Agents' inferences never join a vein: they are bitten, dotted
     lines in the agent's ink, drawn only near, or on the thing you hold.
   - Growth is real: every segment knows, year by year, how many of its relations existed. The year
     stem regrows the plant from 2011, and a stem thickens exactly as its lines arrive.
   - Marks: a real record (one that opens into a page) is inked; a grown, synthetic one is a blind
     impression, pressed but uninked. Shape says who: type square, her dot, Claude's ring, Codex's
     ruled square, Antigravity's blot.
   - The washes (one per branch, in the pigment of its median year) are reading, not fact. W lifts them.

   WebGL2: paper → washes (half-res field, wet edge, granulation) → veins (instanced tapered
   quadratic ribbons, thickness per year re-cut on the CPU) → near edges (culled to the view) →
   marks (SDF) → the held thing (≤40 drawn: grouped by kind and destination) → lettering (2D).
   URL: ?n= ?zoom=far|mid|near ?focus=<id|motif> ?ambient=1 ?hud=0
*/
(function () {
  const MX = window.MX, A = MX.A, G = MX.Grow, el = MX.el, esc = MX.esc, $ = MX.$;
  const Q = new URLSearchParams(location.search);
  const N_NODES = MX.clamp(parseInt(Q.get('n'), 10) || 4200, 500, 12000);
  const Y0 = 2011, NY = 16, BUDGET = 40;
  const Gr = { on: false, year: 2026.99, cam: { x: 0, y: 0, z: 0.4 }, tcam: null, vel: { x: 0, y: 0 }, hover: -1, pin: -1, ambient: false, hud: Q.get('hud') !== '0' };

  // ---- shaders ------------------------------------------------------------------------------
  const NOISE = `
  float hash(vec2 p){ uvec2 q=uvec2(ivec2(floor(p)))*uvec2(1597334673u,3812015801u); uint n=(q.x^q.y)*1597334673u; return float(n>>8)*(1./16777215.); }
  float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
  float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+vec2(17.1,9.2); a*=.5; } return s/.9375; }
  float tooth(vec2 p){ return (vnoise(p*.21)*.5+vnoise(p*.43+vec2(17.1,9.2))*.3+vnoise(p*.86+vec2(3.3,41.7))*.2)*.66 + vnoise(p*.93+vec2(7.7,1.3))*.34; }
  `;
  const CAM = `uniform vec2 uRes; uniform vec3 uCam;
  vec4 toClip(vec2 sp){ vec2 n=sp/(uRes*.5); return vec4(n.x,-n.y,0.,1.); }
  vec2 toScreen(vec2 w){ return (w-uCam.xy)*uCam.z; }`;
  const VS_QUAD = `#version 300 es
  layout(location=0) in vec2 aPos; void main(){ gl_Position=vec4(aPos,0.,1.); }`;

  const FS_PAPER = `#version 300 es
  precision highp float; out vec4 o;
  uniform vec2 uRes; uniform float uDpr; uniform vec3 uSheet; uniform vec3 uTone; uniform int uNight; uniform vec4 uClip;
  ${NOISE}
  float sdBox(vec2 p, vec2 c, vec2 h){ vec2 q=abs(p-c)-h; return length(max(q,0.))+min(max(q.x,q.y),0.); }
  void main(){
    vec2 p=vec2(gl_FragCoord.x, uRes.y*uDpr-gl_FragCoord.y)/uDpr;
    float t=tooth(p);
    vec2 c0=uClip.xy, c1=uClip.xy+uClip.zw; float d=sdBox(p,(c0+c1)*.5,(c1-c0)*.5);
    float inside=1.-smoothstep(-.6,.6,d);
    vec3 col=uSheet, tone=uTone;
    if(uNight==1){ tone+=vec3(.03,.02,.012)*fbm(p*.004+3.); tone=mix(tone, vec3(.5,.33,.2), smoothstep(2.6,.8,abs(d+1.6))*.4); }
    else { tone*=1.-.085*smoothstep(3.,0.,abs(d+1.2)); tone*=1.-.025*smoothstep(-26.,0.,d); }
    col=mix(col,tone,inside);
    col*=1.-(uNight==1?.05:.03)*(t-.5)*2.;
    o=vec4(col,1.);
  }`;

  const VS_BLOB = `#version 300 es
  layout(location=0) in vec2 aPos;
  layout(location=1) in vec4 aB;     // x, y, r, phase
  layout(location=2) in vec4 aK;     // absorbance rgb, year
  ${CAM}
  uniform float uTime, uYear, uDrift;
  out vec2 vL; out vec3 vK; out float vA;
  void main(){
    float g=clamp((uYear-aK.w)*1.2,0.,1.);
    float r=aB.z*(.35+.65*g);
    vec2 c=aB.xy+vec2(sin(uTime*.07+aB.w*6.3), cos(uTime*.053+aB.w*4.1))*aB.z*.06*uDrift;
    vL=aPos; vK=aK.rgb; vA=g;
    gl_Position=toClip(toScreen(c+aPos*r));
  }`;
  const FS_BLOB = `#version 300 es
  precision highp float; in vec2 vL; in vec3 vK; in float vA; out vec4 o;
  void main(){ float d=dot(vL,vL); if(d>1.) discard; float f=(1.-d); f*=f*vA; o=vec4(vK*f,f); }`;
  const FS_WASH = `#version 300 es
  precision highp float; out vec4 o;
  uniform sampler2D uF; uniform vec2 uRes; uniform vec3 uCam; uniform float uDpr; uniform int uNight; uniform float uLift;
  ${NOISE}
  void main(){
    vec2 sp=vec2(gl_FragCoord.x, uRes.y*uDpr-gl_FragCoord.y)/uDpr;
    vec2 wp=(sp-uRes*.5)/uCam.z+uCam.xy;
    vec4 F=texture(uF, vec2(gl_FragCoord.x/(uRes.x*uDpr), gl_FragCoord.y/(uRes.y*uDpr)));
    float t=tooth(sp);
    float e=F.a+(fbm(wp*.012)-.5)*.42+(t-.5)*.18;
    float th=.34, s=.03;
    float cov=smoothstep(th-s,th+s,e);
    float ring=cov*(1.-smoothstep(th+s,th+s+.16,e));
    float pool=fbm(wp*.0035+3.3);
    float back=smoothstep(.05,0.,abs(e-(1.15+(fbm(wp*.02+8.)-.5)*.9)));
    vec3 k=F.rgb/max(F.a,1e-4);
    float d=cov*(.44+.36*pool)+ring*.42+back*cov*.22;
    d*=1.+.75*(.5-t)*2.;
    d=max(d,0.)*uLift;
    if(uNight==1){ vec3 c=exp(-k*1.05); float l=dot(c,vec3(.3,.59,.11)); c=(c*.86+l*.14)*.8+.05; o=vec4(c, clamp(d*.62,0.,.82)); }
    else o=vec4(exp(-k*d),1.);
  }`;

  /* one ribbon shader for veins, stems, near edges and the held thing's lines */
  const VS_RIB = `#version 300 es
  layout(location=0) in vec2 aSeg;     // t, side
  layout(location=1) in vec4 aE;       // ax ay bx by
  layout(location=2) in vec4 aC;       // cx cy w0 w1 (px at the reference zoom)
  layout(location=3) in vec4 aI;       // prov(0 type,1 her/relief,2-4 agents) conf yearFrom alpha
  layout(location=4) in vec4 aJ;       // cull-to-view, relIn, relOut, -
  ${CAM}
  uniform float uYear, uWS, uRel;
  out float vT, vS, vAc, vHalf, vProv, vConf, vA, vLpx, vProg;
  void main(){
    vec2 a=aE.xy, b=aE.zw, c=aC.xy;
    float prog=clamp((uYear-aI.z)*1.6,0.,1.);
    float zf=aJ.y>0.?smoothstep(aJ.y*.82,aJ.y,uRel):1.;
    zf*=aJ.z>0.?1.-smoothstep(aJ.z,aJ.z*1.5,uRel):1.;
    float t=aSeg.x, w=mix(aC.z,aC.w,t)*uWS;
    vec2 sa=toScreen(a), sb=toScreen(b), hr=uRes*.5+vec2(30.);
    bool cull=aJ.x>.5 && (abs(sa.x)>hr.x||abs(sa.y)>hr.y||abs(sb.x)>hr.x||abs(sb.y)>hr.y);
    vT=t; vProv=aI.x; vConf=aI.y; vA=aI.w*zf; vProg=prog; vLpx=length(sb-sa)+1.; vS=t*vLpx; vHalf=w*.5; vAc=0.;
    if(cull||zf<.004||prog<=0.||w<=0.){ gl_Position=vec4(2.,2.,2.,1.); return; }
    vec2 p=mix(mix(a,c,t),mix(c,b,t),t);
    vec2 tg=normalize(2.*(1.-t)*(c-a)+2.*t*(b-c)+1e-5); vec2 nn=vec2(-tg.y,tg.x);
    float hw=max(w*.5,.5)+1.2;
    gl_Position=toClip(toScreen(p)+nn*aSeg.y*hw);
    vAc=aSeg.y*hw;
  }`;
  const FS_RIB = `#version 300 es
  precision highp float;
  in float vT, vS, vAc, vHalf, vProv, vConf, vA, vLpx, vProg; out vec4 o;
  uniform vec3 uInk[5]; uniform float uAlpha; uniform float uBead;
  void main(){
    if(vT>vProg) discard;
    float a, hw=max(vHalf,.5), thin=min(1.,vHalf*2.2+.2);
    if(vProv>1.5){                                         // bitten: pits thin and part as confidence falls
      float gap=max(hw*2.,1.8)*(2.2+(1.-vConf)*5.);
      float s=mod(vS,gap)-gap*.5, r=max(hw*(.55+.6*vConf),.8);
      a=1.-smoothstep(-.6,.6,length(vec2(s,vAc))-r);
    } else a=(1.-smoothstep(hw-.6,hw+.6,abs(vAc)))*thin;
    if(uBead>=0.){ float bd=abs(fract(uBead+vConf*.37)-vT)*vLpx; a=max(a,(1.-smoothstep(2.5,4.5,bd))*(1.-smoothstep(hw+1.,hw+2.4,abs(vAc)))); }
    o=vec4(uInk[int(vProv+.5)], a*uAlpha*vA);
  }`;

  const VS_NODE = `#version 300 es
  layout(location=0) in vec2 aPos;
  layout(location=1) in vec4 aN;    // x, y, weight, year
  layout(location=2) in vec4 aM;    // prov, type, seed, real
  layout(location=3) in vec4 aP;    // year pigment rgb, angle out from the heart
  ${CAM}
  uniform float uYear, uSize, uRel;
  out vec2 vP; out float vR, vProv, vType, vSeed, vReal, vAng; out vec3 vPig;
  void main(){
    float g=clamp((uYear-aN.w)*2.,0.,1.);
    float far=1.-smoothstep(1.4,4.,uRel);
    // her marks are leaves and agents' growths are their own glyphs; both are drawn larger far off so the plant shows where she worked
    float boost=aM.x>.5&&aM.x<1.5?(aM.w>.5?1.+.9*far:.8):aM.x>1.5?1.+.6*far:1.;
    float r=uSize*(.7+aN.z*3.4)*(aM.y==7.?1.45:1.)*boost*g;
    vR=r; float ext=aM.x>.5&&aM.x<1.5?2.1:1.; vP=aPos*(r*ext+3.); vProv=aM.x; vType=aM.y; vSeed=aM.z; vReal=aM.w; vPig=aP.rgb; vAng=aP.w;
    gl_Position=toClip(toScreen(aN.xy)+vP);
  }`;
  const FS_NODE = `#version 300 es
  precision highp float;
  in vec2 vP; in float vR, vProv, vType, vSeed, vReal, vAng; in vec3 vPig; out vec4 o;
  uniform vec3 uInk[5]; uniform float uAlpha; uniform vec3 uPaper; uniform vec3 uBlind;
  float box(vec2 p, float h){ vec2 q=abs(p)-vec2(h); return length(max(q,0.))+min(max(q.x,q.y),0.); }
  void main(){
    if(vR<.05) discard;
    int pv=int(vProv+.5); float r=max(vR,.9); vec2 q=vP; float th=atan(q.y,q.x), l=length(q), d, outer; bool leaf=false;
    if(vType>6.5&&vType<7.5){ d=l-r*(.78+.22*cos(th*6.+vSeed*6.)); outer=d; }
    else if(pv==0){ d=box(q,r*.78); outer=d; }
    else if(pv==1){                                           // her mark: a leaf, pointing out from the heart
      float ca=cos(vAng), sa=sin(vAng); vec2 p=vec2(ca*q.x+sa*q.y, -sa*q.x+ca*q.y);
      p.x-=r*.95; float bend=p.x*p.x/(r*6.)*(vSeed-.5);
      outer=length(vec2(p.x/1.9, p.y-bend))-r*.62; d=outer; leaf=true;
    }
    else if(pv==2){ outer=l-r; d=abs(l-r*.7)-r*.3; }
    else if(pv==3){ outer=box(q,r*.92); d=abs(box(q,r*.66))-r*.26; }
    else { outer=l-r*(1.+.12*sin(th*3.+vSeed*7.)); d=abs(l-r*(.7+.12*sin(th*3.+vSeed*7.)+.07*sin(th*7.)))-r*.3; }
    float halo=1.-smoothstep(-.6,.6,outer-1.5);
    if(halo<.003) discard;
    vec3 col; float a;
    if(leaf){
      float f=1.-smoothstep(-.6,.6,outer), rim=1.-smoothstep(.0,1.1,abs(outer+.5));
      if(vReal>.5){ col=mix(uPaper,vPig,f); col=mix(col,uInk[1],rim*.95); a=halo; }
      else { col=mix(uPaper*.985,uBlind,rim*.8); a=halo*.85; }        // a grown leaf: pressed, uninked
    }
    else if(vReal>.5){ float f=1.-smoothstep(-.6,.6,d); col=mix(uPaper,uInk[pv],f); a=halo; }
    else {
      float rim=1.-smoothstep(.2,1.1,abs(outer+.3));
      col=mix(uPaper*.985,pv>1?mix(uBlind,uInk[pv],.55):uBlind,rim*.85); a=halo*.92;
    }
    o=vec4(col,a*uAlpha);
  }`;

  // ---- gl plumbing --------------------------------------------------------------------------
  let gl, cv, lab, lctx, P = {}, U = {}, VAO = {}, BUF = {}, fbo, ftex, fW = 0, fH = 0, floatOK = false;
  function compile(vs, fs) {
    const p = gl.createProgram();
    for (const [ty, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(ty); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('graph shader: ' + gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('graph link: ' + gl.getProgramInfoLog(p)); return p;
  }
  const uni = (p, names) => { const o = {}; for (const n of names) o[n] = gl.getUniformLocation(p, n); return o; };
  function attribs(vao, specs) {
    gl.bindVertexArray(vao);
    for (const s of specs) { gl.bindBuffer(gl.ARRAY_BUFFER, s.buf); for (const a of s.attrs) { gl.enableVertexAttribArray(a.loc); gl.vertexAttribPointer(a.loc, a.n, gl.FLOAT, false, s.stride * 4, a.off * 4); gl.vertexAttribDivisor(a.loc, s.inst ? 1 : 0); } }
    gl.bindVertexArray(null);
  }

  // ---- data ---------------------------------------------------------------------------------
  const PIGS = [[2011, 'a'], [2014.5, 'b'], [2018, 'c'], [2022, 'd'], [2026, 'e']];
  const yearPig = (y) => { let i = 0; while (i < PIGS.length - 2 && y > PIGS[i + 1][0]) i++; const [y0, p0] = PIGS[i], [y1, p1] = PIGS[i + 1], t = MX.clamp((y - y0) / (y1 - y0), 0, 1), a = MX.PIG[p0], b = MX.PIG[p1]; return a.map((v, j) => v * (1 - t) + b[j] * t); };
  const median = (a) => { if (!a.length) return 2018; const s = a.slice().sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  const RIB = 16;                       // floats per ribbon instance

  function build() {
    const g = (Gr.g = A.makeGraph({ nodes: N_NODES, seed: 1 })), T = (Gr.T = A.graphToTyped(g));
    const n = g.nodes.length, nc = g.clusters.length, E = T.edges, m = E.length / 2;
    const real = (Gr.real = new Uint8Array(n)); for (let i = 0; i < n; i++) { const r = g.nodes[i].ref; real[i] = r && A.get(r) ? 1 : 0; }
    const asserted = (e) => T.edgeProvenance[e] < 2;
    const mem = Array.from({ length: nc }, () => []); for (let i = 0; i < n; i++) mem[T.nodeCluster[i]].push(i);
    for (const L of mem) L.sort((a, b) => T.nodeWeight[b] - T.nodeWeight[a] || real[b] - real[a]);
    // the tree of stems: the strongest tree of asserted lines between clusters, from the largest
    const cc = new Float64Array(nc * nc);
    for (let e = 0; e < m; e++) { if (!asserted(e)) continue; const a = T.nodeCluster[E[e * 2]], b = T.nodeCluster[E[e * 2 + 1]]; if (a !== b) { cc[a * nc + b]++; cc[b * nc + a]++; } }
    const root = mem.reduce((best, L, c) => (L.length > mem[best].length ? c : best), 0);
    const parent = new Int16Array(nc).fill(-1), inT = new Uint8Array(nc), key = new Float64Array(nc).fill(-1), depth = new Int16Array(nc);
    inT[root] = 1; for (let c = 0; c < nc; c++) if (c !== root) { key[c] = cc[root * nc + c]; parent[c] = root; }
    for (let k = 1; k < nc; k++) {
      let best = -1; for (let c = 0; c < nc; c++) if (!inT[c] && (best < 0 || key[c] > key[best])) best = c;
      inT[best] = 1; depth[best] = depth[parent[best]] + 1;
      for (let c = 0; c < nc; c++) if (!inT[c] && cc[best * nc + c] > key[c]) { key[c] = cc[best * nc + c]; parent[c] = best; }
    }
    const kids = Array.from({ length: nc }, () => []); for (let c = 0; c < nc; c++) if (parent[c] >= 0) kids[parent[c]].push(c);
    // rosettes, laid out as a balloon tree and then let settle so none overlaps
    const R = mem.map((L) => 8.2 * Math.sqrt(L.length) + 16), W = new Float64Array(nc);
    (function sub(c) { W[c] = R[c]; for (const k of kids[c]) W[c] += sub(k); return W[c]; })(root);
    const cx = new Float64Array(nc), cy = new Float64Array(nc);
    (function place(c, a0, span) {
      const ks = kids[c].slice().sort((p, q) => W[q] - W[p]); let tot = 0; for (const k of ks) tot += W[k];
      let a = a0; for (const k of ks) { const s = span * W[k] / tot, mid = a + s / 2, d = R[c] + R[k] + 46 + R[k] * 0.3; cx[k] = cx[c] + Math.cos(mid) * d; cy[k] = cy[c] + Math.sin(mid) * d; place(k, mid - Math.min(s, 2.2) / 2, Math.min(s, 2.2)); a += s; }
    })(root, -Math.PI / 2 + 0.3, Math.PI * 2);
    for (let it = 0; it < 260; it++) {
      for (let a = 0; a < nc; a++) for (let b = a + 1; b < nc; b++) {
        const dx = cx[b] - cx[a], dy = cy[b] - cy[a], d = Math.hypot(dx, dy) || 1, need = R[a] + R[b] + 34; if (d >= need) continue;
        const f = (need - d) / d * 0.5; if (a !== root) { cx[a] -= dx * f * 0.5; cy[a] -= dy * f * 0.5; } if (b !== root) { cx[b] += dx * f * 0.5; cy[b] += dy * f * 0.5; }
      }
      for (let c = 0; c < nc; c++) { const p = parent[c]; if (p < 0) continue; const dx = cx[c] - cx[p], dy = cy[c] - cy[p], d = Math.hypot(dx, dy) || 1, rest = R[c] + R[p] + 60; const f = (d - rest) / d * 0.04; cx[c] -= dx * f; cy[c] -= dy * f; }
    }
    for (let c = 0; c < nc; c++) cx[c] *= 1.08;                 // a landscape plate
    // A rosette is cut into petals by year: each petal holds what came in during one pigment's span
    // (A 2011–14, B –18, C –22, D –25, E 2026), as wide as its count and as long as she wrote back in it.
    // The most-connected few sit at the heart; inside a petal things fill the petal by weight, hubs inward.
    const pos = (Gr.pos = new Float32Array(n * 2)), jOf = new Int16Array(n).fill(-1), J = [], ang = new Float32Array(n);
    const epochOf = (y) => (y < 2014.5 ? 0 : y < 2018 ? 1 : y < 2022 ? 2 : y < 2026 ? 3 : 4);
    const shape = (Gr.shape = []);
    for (let c = 0; c < nc; c++) {
      const L = mem[c], k = L.length, rr = R[c] - 6, rot = c * 1.71 - Math.PI / 2, nh = Math.max(1, Math.round(k * 0.035));
      const r0 = rr * 0.2;
      L.slice(0, nh).forEach((i, q) => { const r = r0 * 0.9 * Math.sqrt((q + 0.5) / nh), th = q * 2.399963 + rot; pos[i * 2] = cx[c] + Math.cos(th) * r; pos[i * 2 + 1] = cy[c] + Math.sin(th) * r; ang[i] = th; });
      const grp = [[], [], [], [], []]; for (const i of L.slice(nh)) grp[epochOf(T.nodeYear[i])].push(i);
      const tot = k - nh || 1; let a0 = rot; const petals = [];
      grp.forEach((G_, e) => {
        if (!G_.length) return;
        const hum = G_.filter((i) => T.nodeProvenance[i] === 1).length / G_.length, ag = G_.filter((i) => T.nodeProvenance[i] > 1).length / G_.length;
        const w = (Math.PI * 2 * G_.length) / tot, ro = rr * MX.clamp(0.8 + 0.7 * hum, 0.8, 1.22);
        const nsub = Math.max(1, Math.round(w / 0.95));
        for (let s = 0; s < nsub; s++) { const a = a0 + (w * (s + 0.5)) / nsub; J.push({ c, e, x: cx[c] + Math.cos(a) * (r0 + (ro - r0) * 0.42), y: cy[c] + Math.sin(a) * (r0 + (ro - r0) * 0.42), a, ro, wid: w / nsub, years: [], hum, ag }); }
        const jb = J.length - nsub;
        G_.forEach((i, q) => {
          const r = Math.sqrt(r0 * r0 + (ro * ro - r0 * r0) * (q + 0.5) / G_.length), f = 0.06 + 0.88 * (((q * 0.618034 + c * 0.13) % 1)), th = a0 + w * f;
          // the petal's edge rounds off: things near the side of a petal are drawn in a little
          const edge = Math.sin(Math.PI * f), rr2 = r0 + (r - r0) * (0.78 + 0.22 * edge);
          pos[i * 2] = cx[c] + Math.cos(th) * rr2; pos[i * 2 + 1] = cy[c] + Math.sin(th) * rr2; ang[i] = th;
          const j = jb + Math.min(nsub - 1, Math.floor(f * nsub)); jOf[i] = j; J[j].years.push(T.nodeYear[i]);
        });
        petals.push({ e, a0, w, ro, n: G_.length, hum, ag }); a0 += w;
      });
      shape.push(petals);
    }
    Gr.ang = ang;
    // veins: segments that carry routed relations, with a per-year count
    const segs = [], hist = [], stalkOf = new Int32Array(n).fill(-1), branchOf = new Int32Array(J.length).fill(-1), stemOf = new Int32Array(nc).fill(-1);
    const seg = (kind, ax, ay, bx, by, bend) => { const L = Math.hypot(bx - ax, by - ay), nx = -(by - ay) / (L || 1), ny = (bx - ax) / (L || 1); segs.push({ kind, ax, ay, bx, by, cx: (ax + bx) / 2 + nx * L * bend, cy: (ay + by) / 2 + ny * L * bend }); hist.push(new Uint16Array(NY)); return segs.length - 1; };
    const heart = (c) => [cx[c], cy[c]];
    const stalk = (i) => { if (stalkOf[i] < 0) { const j = jOf[i], c = T.nodeCluster[i], [hx, hy] = j >= 0 ? [J[j].x, J[j].y] : heart(c); stalkOf[i] = seg(0, hx, hy, pos[i * 2], pos[i * 2 + 1], ((i * 0.618) % 1 - 0.5) * 0.36); } return stalkOf[i]; };
    const branch = (j) => { if (branchOf[j] < 0) { const [hx, hy] = heart(J[j].c); branchOf[j] = seg(1, hx, hy, J[j].x, J[j].y, (j % 2 ? 0.2 : -0.2)); } return branchOf[j]; };
    const stem = (c) => { if (stemOf[c] < 0) { const p = parent[c]; stemOf[c] = seg(2, cx[p], cy[p], cx[c], cy[c], (c % 2 ? 1 : -1) * (0.12 + 0.16 * ((c * 0.618) % 1))); } return stemOf[c]; };
    const add = (s, y) => { hist[s][y]++; };
    for (let e = 0; e < m; e++) {
      if (!asserted(e)) continue;
      const s = E[e * 2], t = E[e * 2 + 1], y = MX.clamp(Math.max(T.nodeYear[s], T.nodeYear[t]) - Y0, 0, NY - 1), a = T.nodeCluster[s], b = T.nodeCluster[t];
      add(stalk(s), y); add(stalk(t), y);
      if (a === b) { if (jOf[s] !== jOf[t]) { if (jOf[s] >= 0) add(branch(jOf[s]), y); if (jOf[t] >= 0) add(branch(jOf[t]), y); } }
      else {
        if (jOf[s] >= 0) add(branch(jOf[s]), y); if (jOf[t] >= 0) add(branch(jOf[t]), y);
        let u = a, v = b; while (u !== v) { if (depth[u] >= depth[v]) { add(stem(u), y); u = parent[u]; } else { add(stem(v), y); v = parent[v]; } }
      }
    }
    for (const h of hist) for (let y = 1; y < NY; y++) h[y] += h[y - 1];
    Gr.segs = segs; Gr.hist = hist; Gr.veinData = new Float32Array(segs.length * RIB); Gr.veinYear = -1;
    Gr.maxStem = Math.max(1, ...segs.filter((s) => s.kind === 2).map((s, k) => 0).concat(hist.filter((h, k) => segs[k].kind === 2).map((h) => h[NY - 1])));
    // near edges: every relation, culled to the view in the shader; agents' are bitten
    const ed = new Float32Array(m * RIB);
    for (let e = 0; e < m; e++) {
      const s = E[e * 2], t = E[e * 2 + 1], pv = T.edgeProvenance[e], ax = pos[s * 2], ay = pos[s * 2 + 1], bx = pos[t * 2], by = pos[t * 2 + 1], L = Math.hypot(bx - ax, by - ay) || 1, b = ((e * 0.7548) % 1 - 0.5) * 0.3;
      ed.set([ax, ay, bx, by, (ax + bx) / 2 - (by - ay) / L * L * b, (ay + by) / 2 + (bx - ax) / L * L * b, pv > 1 ? 1.5 : 0.8, pv > 1 ? 1.5 : 0.6, pv > 1 ? pv : pv === 0 ? 0 : 1, T.edgeConfidence[e], Math.max(T.nodeYear[s], T.nodeYear[t]), pv > 1 ? 0.6 : 0.22, 1, 3.4, 0, 0], e * RIB);
    }
    Gr.edgeData = ed; Gr.nEdges = m;
    // nodes: biggest last so hubs sit on top
    const TI = {}; g.types.forEach((t, i) => (TI[t] = i)); Gr.TI = TI;
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => T.nodeWeight[a] - T.nodeWeight[b] || real[a] - real[b]);
    const PK = ['a', 'b', 'c', 'd', 'e'], pigOf = (i) => MX.PIG[PK[epochOf(T.nodeYear[i])]]; Gr.pigOf = pigOf;
    const nd = new Float32Array(n * 12); order.forEach((i, k) => nd.set([pos[i * 2], pos[i * 2 + 1], T.nodeWeight[i], T.nodeYear[i], T.nodeProvenance[i], TI[g.nodes[i].type], (i * 0.618) % 1, real[i], ...pigOf(i), ang[i]], k * 12));
    Gr.nodeData = nd;
    // washes: one per branch and one at each heart, in the pigment of the median year of what they hold
    const bl = [], rr = G.rng(17), wash = (x, y, r, yr, first) => { const k = yearPig(yr).map((v) => -Math.log(Math.max(0.04, v))); bl.push(x, y, r, rr(), k[0], k[1], k[2], first); };
    const washK = (x, y, r, rgb, first) => { const k = rgb.map((v) => -Math.log(Math.max(0.04, v))); bl.push(x, y, r, rr(), k[0], k[1], k[2], first); };
    for (const j of J) if (j.years.length) { const c = j.c, rgb = MX.PIG[PK[j.e]], first = Math.min(...j.years), arc = Math.max(j.wid * j.ro * 0.5, 6); for (const t of [0.4, 0.66, 0.9]) washK(cx[c] + Math.cos(j.a) * j.ro * t, cy[c] + Math.sin(j.a) * j.ro * t, Math.min(arc, j.ro * 0.4) * (1.35 - t * 0.5), rgb, first); }
    for (let i = 0; i < n; i++) if (T.nodeProvenance[i] === 1) washK(pos[i * 2], pos[i * 2 + 1], 3.2 + T.nodeWeight[i] * 7, pigOf(i), T.nodeYear[i]);   // she marked it: it flowers
    for (let c = 0; c < nc; c++) { const f0 = Math.min(...mem[c].map((i) => T.nodeYear[i])); washK(cx[c], cy[c], R[c] * 0.2, MX.PIG[PK[epochOf(f0)]], f0); }
    Gr.blobData = new Float32Array(bl); Gr.nBlobs = bl.length / 8;
    // clusters
    Gr.clusters = g.clusters.map((C, c) => ({ c: C, i: c, x: cx[c], y: cy[c], R: R[c], n: mem[c].length, first: Math.min(...mem[c].map((i) => T.nodeYear[i])), mem: mem[c], parent: parent[c] }));
    Gr.parent = parent; Gr.root = root; Gr.J = J; Gr.jOf = jOf;
    // a spatial hash for the pointer
    const cell = 24, grid = new Map(); for (let i = 0; i < n; i++) { const key = Math.floor(pos[i * 2] / cell) + ',' + Math.floor(pos[i * 2 + 1] / cell); if (!grid.has(key)) grid.set(key, []); grid.get(key).push(i); }
    Gr.grid = grid; Gr.cell = cell;
    let bx0 = 1e9, bx1 = -1e9, by0 = 1e9, by1 = -1e9; for (let c = 0; c < nc; c++) { bx0 = Math.min(bx0, cx[c] - R[c]); bx1 = Math.max(bx1, cx[c] + R[c]); by0 = Math.min(by0, cy[c] - R[c]); by1 = Math.max(by1, cy[c] + R[c]); }
    Gr.bbox = [bx0, by0, bx1, by1]; Gr.centre = [(bx0 + bx1) / 2, (by0 + by1) / 2];
    Gr.byYear = {}; for (let i = 0; i < n; i++) Gr.byYear[T.nodeYear[i]] = (Gr.byYear[T.nodeYear[i]] || 0) + 1;
    Gr.labelOrder = Array.from({ length: n }, (_, i) => i).filter((i) => g.nodes[i].label).sort((a, b) => real[b] - real[a] || T.nodeWeight[b] - T.nodeWeight[a]);
    Gr.nReal = real.reduce((s, v) => s + v, 0);
  }
  /* thickness is the count of real relations a segment carries in the year shown */
  function fillVeins() {
    const yi = MX.clamp(Math.floor(Gr.year) - Y0, 0, NY - 1); if (yi === Gr.veinYear) return false; Gr.veinYear = yi;
    const d = Gr.veinData, S = Gr.segs, H = Gr.hist;
    for (let k = 0; k < S.length; k++) {
      const s = S[k], h = H[k], n = h[yi]; let first = Y0; while (first - Y0 < NY - 1 && h[first - Y0] === 0) first++;
      const w = n <= 0 ? 0 : s.kind === 2 ? Math.min(18, 1.3 + 0.62 * Math.sqrt(n)) : s.kind === 1 ? Math.min(9, 0.7 + 0.42 * Math.sqrt(n)) : Math.min(5, 0.5 + 0.38 * Math.sqrt(n));
      d.set([s.ax, s.ay, s.bx, s.by, s.cx, s.cy, w * (s.kind === 0 ? 1.1 : s.kind === 2 ? 1.3 : 1.05), w * (s.kind === 0 ? 0.5 : s.kind === 2 ? 0.55 : 0.5), 1, 1, first, s.kind === 2 ? 0.9 : s.kind === 1 ? 0.85 : 0.75, 0, 0, s.kind === 0 ? 7 : 0, 0], k * RIB);
    }
    return true;
  }

  function initGL() {
    cv = el('canvas', 'g-gl'); lab = el('canvas', 'g-lab'); Gr.rootEl.prepend(lab); Gr.rootEl.prepend(cv);
    gl = cv.getContext('webgl2', { antialias: true, alpha: false, premultipliedAlpha: false });
    if (!gl) { Gr.rootEl.insertAdjacentHTML('beforeend', '<p class="g-nogl">This plate needs WebGL2.</p>'); return false; }
    floatOK = !!gl.getExtension('EXT_color_buffer_float');
    lctx = lab.getContext('2d');
    P.paper = compile(VS_QUAD, FS_PAPER); P.blob = compile(VS_BLOB, FS_BLOB); P.wash = compile(VS_QUAD, FS_WASH); P.rib = compile(VS_RIB, FS_RIB); P.node = compile(VS_NODE, FS_NODE);
    U.paper = uni(P.paper, ['uRes', 'uDpr', 'uSheet', 'uTone', 'uNight', 'uClip']);
    U.blob = uni(P.blob, ['uRes', 'uCam', 'uTime', 'uYear', 'uDrift']);
    U.wash = uni(P.wash, ['uF', 'uRes', 'uCam', 'uDpr', 'uNight', 'uLift']);
    U.rib = uni(P.rib, ['uRes', 'uCam', 'uYear', 'uWS', 'uRel', 'uInk', 'uAlpha', 'uBead']);
    U.node = uni(P.node, ['uRes', 'uCam', 'uYear', 'uSize', 'uRel', 'uInk', 'uAlpha', 'uPaper', 'uBlind']);
    const mk = (data, usage) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW); return b; };
    BUF.quad = mk(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    const SEG = 16, sg = []; for (let i = 0; i <= SEG; i++) sg.push(i / SEG, -1, i / SEG, 1); BUF.seg = mk(new Float32Array(sg)); Gr.segVerts = (SEG + 1) * 2;
    fillVeins();
    BUF.nodes = mk(Gr.nodeData); BUF.edges = mk(Gr.edgeData); BUF.blobs = mk(Gr.blobData); BUF.veins = mk(Gr.veinData, gl.DYNAMIC_DRAW);
    BUF.hiE = mk(new Float32Array(RIB * (BUDGET + 8)), gl.DYNAMIC_DRAW); BUF.hiN = mk(new Float32Array(12 * (BUDGET + 8)), gl.DYNAMIC_DRAW);
    VAO.quad = gl.createVertexArray(); attribs(VAO.quad, [{ buf: BUF.quad, stride: 2, attrs: [{ loc: 0, n: 2, off: 0 }] }]);
    VAO.blob = gl.createVertexArray(); attribs(VAO.blob, [{ buf: BUF.quad, stride: 2, attrs: [{ loc: 0, n: 2, off: 0 }] }, { buf: BUF.blobs, stride: 8, inst: true, attrs: [{ loc: 1, n: 4, off: 0 }, { loc: 2, n: 4, off: 4 }] }]);
    const ribSpec = (b) => [{ buf: BUF.seg, stride: 2, attrs: [{ loc: 0, n: 2, off: 0 }] }, { buf: b, stride: RIB, inst: true, attrs: [{ loc: 1, n: 4, off: 0 }, { loc: 2, n: 4, off: 4 }, { loc: 3, n: 4, off: 8 }, { loc: 4, n: 4, off: 12 }] }];
    VAO.veins = gl.createVertexArray(); attribs(VAO.veins, ribSpec(BUF.veins));
    VAO.edges = gl.createVertexArray(); attribs(VAO.edges, ribSpec(BUF.edges));
    VAO.hiE = gl.createVertexArray(); attribs(VAO.hiE, ribSpec(BUF.hiE));
    const nodeSpec = (b) => [{ buf: BUF.quad, stride: 2, attrs: [{ loc: 0, n: 2, off: 0 }] }, { buf: b, stride: 12, inst: true, attrs: [{ loc: 1, n: 4, off: 0 }, { loc: 2, n: 4, off: 4 }, { loc: 3, n: 4, off: 8 }] }];
    VAO.node = gl.createVertexArray(); attribs(VAO.node, nodeSpec(BUF.nodes));
    VAO.hiN = gl.createVertexArray(); attribs(VAO.hiN, nodeSpec(BUF.hiN));
    fbo = gl.createFramebuffer(); ftex = gl.createTexture();
    return true;
  }
  function ensureField(w, h) {
    if (w === fW && h === fH) return; fW = w; fH = h;
    gl.bindTexture(gl.TEXTURE_2D, ftex);
    if (floatOK) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ftex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  function inkArray() { const k = MX.inks(); return new Float32Array([].concat(hex(k.type), hex(k.earth), hex(k.claude), hex(k.codex), hex(k.antigravity))); }

  // ---- frame --------------------------------------------------------------------------------
  function size() {
    const r = Gr.rootEl.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    Gr.W = r.width; Gr.H = r.height; Gr.dpr = dpr;
    for (const c of [cv, lab]) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); c.style.width = r.width + 'px'; c.style.height = r.height + 'px'; }
    Gr.clip = Gr.hud ? [20, 118, r.width - 40, r.height - 118 - 76] : [0, 0, r.width, r.height];
    const bb = Gr.bbox; Gr.fit = Math.min((Gr.clip[2] - 40) / (bb[2] - bb[0]), (Gr.clip[3] - 30) / (bb[3] - bb[1]));
    Gr.home = { x: Gr.centre[0], y: Gr.centre[1] - (Gr.hud ? 14 : 0) / Gr.fit, z: Gr.fit };
  }
  function frame(now) {
    if (!Gr.on) return; requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - (Gr.last || now)) / 1000); Gr.last = now; Gr.time = now / 1000;
    step(dt); draw(); letter(); Gr.frames = (Gr.frames || 0) + 1;
  }
  function step(dt) {
    const c = Gr.cam;
    if (Gr.ambient) ambientStep(dt);
    if (!Gr.drag) { c.x += Gr.vel.x * dt; c.y += Gr.vel.y * dt; const k = Math.pow(0.03, dt); Gr.vel.x *= k; Gr.vel.y *= k; }
    if (Gr.tcam) { const k = 1 - Math.pow(Gr.ambient ? 0.86 : Gr.tcam.slow ? 0.12 : 0.02, dt); c.x += (Gr.tcam.x - c.x) * k; c.y += (Gr.tcam.y - c.y) * k; c.z *= Math.pow(Gr.tcam.z / c.z, k); if (!Gr.ambient && Math.abs(Gr.tcam.z / c.z - 1) < 0.002 && Math.hypot(Gr.tcam.x - c.x, Gr.tcam.y - c.y) * c.z < 0.5) Gr.tcam = null; }
    if (Gr.growing) { Gr.year = Math.min(2026.99, Gr.year + dt * 1.6); if (Gr.year >= 2026.99) Gr.growing = false; yearUI(); }
  }
  function setCam(U_) { gl.uniform2f(U_.uRes, Gr.W, Gr.H); gl.uniform3f(U_.uCam, Gr.cam.x, Gr.cam.y, Gr.cam.z); }
  function draw() {
    const W = Math.round(Gr.W * Gr.dpr), H = Math.round(Gr.H * Gr.dpr), night = MX.night ? 1 : 0, z = Gr.cam.z, rel = z / Gr.fit;
    if (fillVeins()) { gl.bindBuffer(gl.ARRAY_BUFFER, BUF.veins); gl.bufferSubData(gl.ARRAY_BUFFER, 0, Gr.veinData); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.disable(gl.BLEND);
    gl.useProgram(P.paper); gl.bindVertexArray(VAO.quad);
    gl.uniform2f(U.paper.uRes, Gr.W, Gr.H); gl.uniform1f(U.paper.uDpr, Gr.dpr); gl.uniform1i(U.paper.uNight, night); gl.uniform4f(U.paper.uClip, ...Gr.clip);
    gl.uniform3fv(U.paper.uSheet, night ? [0.075, 0.058, 0.05] : [0.969, 0.965, 0.945]); gl.uniform3fv(U.paper.uTone, night ? [0.1, 0.075, 0.064] : [0.958, 0.952, 0.928]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const cl = Gr.clip; gl.enable(gl.SCISSOR_TEST); gl.scissor(Math.round(cl[0] * Gr.dpr), Math.round((Gr.H - cl[1] - cl[3]) * Gr.dpr), Math.round(cl[2] * Gr.dpr), Math.round(cl[3] * Gr.dpr));
    // washes: the year, as reading. Full strength far off; held back to a third once a rosette fills the view
    const washK = MX.clamp(1 - 0.65 * MX.clamp((rel - 1.5) / 1.5, 0, 1), 0.35, 1);
    if (!MX.lifted) {
      const fw = Math.max(2, Math.round(W / 2)), fh = Math.max(2, Math.round(H / 2)); ensureField(fw, fh);
      gl.disable(gl.SCISSOR_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, fw, fh); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(P.blob); gl.bindVertexArray(VAO.blob); setCam(U.blob);
      gl.uniform1f(U.blob.uTime, Gr.time); gl.uniform1f(U.blob.uYear, Gr.year); gl.uniform1f(U.blob.uDrift, 1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Gr.nBlobs);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.enable(gl.SCISSOR_TEST);
      gl.useProgram(P.wash); gl.bindVertexArray(VAO.quad);
      if (night) gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); else gl.blendFunc(gl.DST_COLOR, gl.ZERO);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ftex); gl.uniform1i(U.wash.uF, 0);
      gl.uniform2f(U.wash.uRes, Gr.W, Gr.H); gl.uniform3f(U.wash.uCam, Gr.cam.x, Gr.cam.y, z); gl.uniform1f(U.wash.uDpr, Gr.dpr); gl.uniform1i(U.wash.uNight, night); gl.uniform1f(U.wash.uLift, washK);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const ink = inkArray(), hi = Gr.pin >= 0 ? Gr.pin : Gr.hover, dim = hi >= 0 ? 0.3 : 1;
    // veins and stems: fact, aggregated
    gl.useProgram(P.rib); gl.bindVertexArray(VAO.veins); setCam(U.rib);
    gl.uniform1f(U.rib.uYear, Gr.year); gl.uniform1f(U.rib.uWS, MX.clamp(Math.pow(rel, 0.5), 0.55, 2)); gl.uniform1f(U.rib.uRel, rel); gl.uniform3fv(U.rib.uInk, ink);
    gl.uniform1f(U.rib.uAlpha, dim * (night ? 0.9 : 1)); gl.uniform1f(U.rib.uBead, -1);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, Gr.segVerts, Gr.segs.length);
    // near: each relation, only when both its ends are in view
    if (rel > 2.7) {
      gl.bindVertexArray(VAO.edges); gl.uniform1f(U.rib.uWS, MX.clamp(Math.pow(rel / 3.4, 0.4), 0.8, 1.8)); gl.uniform1f(U.rib.uAlpha, hi >= 0 ? 0.36 : 1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, Gr.segVerts, Gr.nEdges);
    }
    // marks
    gl.useProgram(P.node); gl.bindVertexArray(VAO.node); setCam(U.node);
    const inks = MX.inks();
    gl.uniform1f(U.node.uYear, Gr.year); gl.uniform1f(U.node.uRel, rel); gl.uniform1f(U.node.uSize, MX.clamp(0.85 * Math.pow(rel, 0.62) * MX.clamp(Math.sqrt(4200 / Gr.g.nodes.length), 0.62, 1.2), 0.55, 6)); gl.uniform3fv(U.node.uInk, ink);
    gl.uniform1f(U.node.uAlpha, hi >= 0 ? 0.55 : 1); gl.uniform3fv(U.node.uPaper, hex(night ? '#1a1411' : '#f4f2ec')); gl.uniform3fv(U.node.uBlind, hex(night ? '#6b5a48' : '#a3927c'));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Gr.g.nodes.length);
    // the thing held: its lines grouped by kind and destination, at most forty drawn, ink travelling only along them
    if (hi >= 0 && Gr.hiCount) {
      gl.useProgram(P.rib); gl.bindVertexArray(VAO.hiE); setCam(U.rib);
      gl.uniform1f(U.rib.uYear, 2027); gl.uniform1f(U.rib.uWS, MX.clamp(Math.pow(rel, 0.3), 1, 2)); gl.uniform1f(U.rib.uRel, rel); gl.uniform3fv(U.rib.uInk, ink); gl.uniform1f(U.rib.uAlpha, 0.95); gl.uniform1f(U.rib.uBead, (Gr.time * 0.45) % 1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, Gr.segVerts, Gr.hiCount);
      gl.useProgram(P.node); gl.bindVertexArray(VAO.hiN); setCam(U.node);
      gl.uniform1f(U.node.uSize, MX.clamp(1.5 * Math.pow(rel, 0.5), 1.5, 7)); gl.uniform1f(U.node.uAlpha, 1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Gr.hiNodes);
    }
    gl.disable(gl.SCISSOR_TEST); gl.bindVertexArray(null);
  }

  /* the held thing: its relations grouped by kind and by the rosette they go to; inside its own rosette
     the individual lines are drawn (most important first), to another rosette one bundle per kind */
  const KIND = () => Gr.g.edgeKinds;
  function setHighlight(i) {
    const T = Gr.T, pos = Gr.pos, own = T.nodeCluster[i], groups = new Map();
    for (let q = T.adjOffsets[i]; q < T.adjOffsets[i + 1]; q++) {
      const e = T.adjEdges[q], j = T.adjNeighbors[q], c = T.nodeCluster[j], k = T.edgeKind[e], key = k * 1000 + c;
      if (!groups.has(key)) groups.set(key, { kind: k, c, edges: [] }); groups.get(key).edges.push([e, j]);
    }
    const gs = [...groups.values()].sort((a, b) => (b.c === own) - (a.c === own) || b.edges.length - a.edges.length);
    const ed = new Float32Array(RIB * (BUDGET + 8)), nd = new Float32Array(12 * (BUDGET + 8)); let ne = 0, nn = 0, drawn = 0;
    const putN = (j) => { nd.set([pos[j * 2], pos[j * 2 + 1], T.nodeWeight[j], T.nodeYear[j], T.nodeProvenance[j], Gr.TI[Gr.g.nodes[j].type], (j * 0.618) % 1, Gr.real[j], ...Gr.pigOf(j), Gr.ang[j]], nn * 12); nn++; };
    const pvOf = (e) => T.edgeProvenance[e];
    Gr.hiGroups = [];
    const inOwn = gs.filter((g) => g.c === own), out = gs.filter((g) => g.c !== own);
    const ownBudget = Math.min(BUDGET - Math.min(out.length, 16), inOwn.reduce((s, g) => s + g.edges.length, 0));
    let ob = ownBudget;
    for (const g of inOwn) {
      g.edges.sort((a, b) => T.nodeWeight[b[1]] - T.nodeWeight[a[1]] || Gr.real[b[1]] - Gr.real[a[1]]);
      const take = Math.min(g.edges.length, Math.max(1, Math.round(ob * g.edges.length / Math.max(1, inOwn.reduce((s, h) => s + h.edges.length, 0)))), BUDGET - drawn);
      g.drawn = Math.max(0, take);
      for (let k = 0; k < g.drawn; k++) {
        const [e, j] = g.edges[k], ax = pos[i * 2], ay = pos[i * 2 + 1], bx = pos[j * 2], by = pos[j * 2 + 1], pv = pvOf(e);
        ed.set([ax, ay, bx, by, (ax + bx) / 2 + (by - ay) * 0.12, (ay + by) / 2 - (bx - ax) * 0.12, pv > 1 ? 2.4 : 2, pv > 1 ? 2.4 : 0.9, pv > 1 ? pv : pv === 0 ? 0 : 1, T.edgeConfidence[e], 0, 1, 0, 0, 0, 0], ne * RIB); ne++; drawn++; if (nn < BUDGET + 6) putN(j);
      }
      Gr.hiGroups.push(g);
    }
    for (const g of out) {
      if (drawn >= BUDGET) { g.drawn = 0; Gr.hiGroups.push(g); continue; }
      const C = Gr.clusters[g.c], n = g.edges.length, ax = pos[i * 2], ay = pos[i * 2 + 1], pvs = g.edges.map((x) => pvOf(x[0])), agent = pvs.filter((p) => p > 1).length > n / 2;
      const pv = agent ? pvs.find((p) => p > 1) : pvs.some((p) => p === 1) ? 1 : 0, conf = g.edges.reduce((s, x) => s + T.edgeConfidence[x[0]], 0) / n;
      if (n === 1) { const [e, j] = g.edges[0], bx = pos[j * 2], by = pos[j * 2 + 1]; ed.set([ax, ay, bx, by, (ax + bx) / 2 + (by - ay) * 0.14, (ay + by) / 2 - (bx - ax) * 0.14, 2, 1, pv, conf, 0, 1, 0, 0, 0, 0], ne * RIB); if (nn < BUDGET + 6) putN(j); }
      else { const w = Math.min(9, 1.4 + 0.9 * Math.sqrt(n)); ed.set([ax, ay, C.x, C.y, (ax + C.x) / 2 + (C.y - ay) * 0.16, (ay + C.y) / 2 - (C.x - ax) * 0.16, w, w * 0.6, pv, conf, 0, 1, 0, 0, 0, 0], ne * RIB); g.toHeart = true; }
      ne++; drawn++; g.drawn = n; Gr.hiGroups.push(g);
    }
    putN(i);
    gl.bindBuffer(gl.ARRAY_BUFFER, BUF.hiE); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ed);
    gl.bindBuffer(gl.ARRAY_BUFFER, BUF.hiN); gl.bufferSubData(gl.ARRAY_BUFFER, 0, nd);
    Gr.hiCount = ne; Gr.hiNodes = nn; Gr.hiDeg = T.adjOffsets[i + 1] - T.adjOffsets[i]; Gr.hiI = i;
  }
  /* the nearest real thing to a grown one, along real lines (breadth first, three steps) */
  function nearestReal(i) {
    const T = Gr.T, seen = new Set([i]); let front = [i];
    for (let d = 0; d < 3 && front.length; d++) {
      const next = []; let best = -1;
      for (const u of front) for (let q = T.adjOffsets[u]; q < T.adjOffsets[u + 1]; q++) { const v = T.adjNeighbors[q]; if (seen.has(v)) continue; seen.add(v); if (Gr.real[v] && (best < 0 || T.nodeWeight[v] > T.nodeWeight[best])) best = v; next.push(v); }
      if (best >= 0) return best; front = next;
    }
    return -1;
  }

  // ---- lettering ----------------------------------------------------------------------------
  const FACE = { book: 'italic 400 SIZEpx "Libre Caslon Text"', human: 'italic 400 SIZEpx "Alegreya"', claude: '450 SIZEpx "Brygada 1918"', codex: '400 SIZEpx "Commit Mono"', antigravity: '400 SIZEpx "Bricolage Grotesque"' };
  const scr = (x, y) => [(x - Gr.cam.x) * Gr.cam.z + Gr.W / 2, (y - Gr.cam.y) * Gr.cam.z + Gr.H / 2];
  function halo(c, t, x, y, w) { c.save(); c.strokeStyle = MX.night ? '#1a1411' : '#f4f2ec'; c.lineWidth = w || 3.6; c.lineJoin = 'round'; c.strokeText(t, x, y); c.restore(); }
  function letter() {
    const c = lctx, dpr = Gr.dpr, inks = MX.inks(), rel = Gr.cam.z / Gr.fit;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, Gr.W, Gr.H);
    c.save(); c.beginPath(); c.rect(...Gr.clip); c.clip();
    const taken = [], free = (x0, y0, x1, y1) => { for (const r of taken) if (x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1]) return false; taken.push([x0, y0, x1, y1]); return true; };
    const hi = Gr.pin >= 0 ? Gr.pin : Gr.hover;
    if (hi >= 0) { const [x, y] = scr(Gr.pos[hi * 2], Gr.pos[hi * 2 + 1]); nodeLabel(c, hi, x, y, 18, inks, true); taken.push([x - 20, y - 30, x + 420, y + 34]); groupLabels(c, hi, inks, free); }
    // far: each rosette by name, in her hand; mid and near: the rosette you are in, as a watermark
    const farA = MX.clamp((2.2 - rel) / 0.9, 0, 1);
    c.textAlign = 'center';
    let inside = null, best = 1e9; for (const C of Gr.clusters) { const [x, y] = scr(C.x, C.y), d = Math.hypot(x - Gr.W / 2, y - Gr.H / 2) / (C.R * Gr.cam.z); if (d < 1.1 && d < best) { best = d; inside = C; } }
    for (const C of Gr.clusters) {
      if (C.first > Gr.year) continue;
      const [x, y] = scr(C.x, C.y), s = MX.clamp(14 + Math.sqrt(C.n) * 0.5, 14, 34);
      if (farA > 0.01 && C.n >= 25) {
        let ly = y - C.R * 1.12 * Gr.cam.z - 8; if (ly - s < Gr.clip[1] + 4) ly = y + C.R * 1.12 * Gr.cam.z + s;   // no room above: the name hangs below if (x < -100 || x > Gr.W + 100 || ly < -40 || ly > Gr.H + 40) continue;
        c.font = `italic 500 ${s}px "Alegreya"`; const w = c.measureText(C.c.name).width;
        if (!free(x - w / 2 - 6, ly - s, x + w / 2 + 6, ly + 17)) continue;
        c.globalAlpha = farA * (hi >= 0 ? 0.3 : 1); halo(c, C.c.name, x, ly); c.fillStyle = inks.umber; c.fillText(C.c.name, x, ly);
        if (!Gr.hud && !(hi >= 0 && Gr.clusters[Gr.T.nodeCluster[hi]] === C)) continue;   // embedded: the count only for the flower in hand
        c.font = '400 13px "Alegreya"'; const sub =`${C.n.toLocaleString()} · since ${C.first}`; halo(c, sub, x, ly + 16); c.fillStyle = inks.muted; c.fillText(sub, x, ly + 16);
      }
    }
    if (rel > 1.9 && inside) {                        // where you are, kept faint and large in the rosette's own corner
      c.globalAlpha = MX.clamp((rel - 1.9) / 0.8, 0, 1) * 0.5; c.textAlign = 'left'; c.font = 'italic 400 44px "Alegreya"'; c.fillStyle = inks.umber;
      c.fillText(inside.c.name, Gr.clip[0] + 28, Gr.clip[1] + 54); c.font = '400 14px "Alegreya"'; c.fillStyle = inks.muted; c.fillText(!Gr.hud && !(hi >= 0 && Gr.clusters[Gr.T.nodeCluster[hi]] === inside) ? '0 · the whole plant' : `${inside.n.toLocaleString()} things · since ${inside.first} · 0 · the whole plant`,Gr.clip[0] + 30, Gr.clip[1] + 76);
      taken.push([Gr.clip[0], Gr.clip[1], Gr.clip[0] + 520, Gr.clip[1] + 84]);
    }
    c.textAlign = 'left';
    const nearA = MX.clamp((rel - 1.6) / 0.8, 0, 1);
    if (nearA > 0.01 && !(hi >= 0)) {
      c.globalAlpha = nearA;
      const T = Gr.T, lim = rel < 3 ? 22 : rel < 6 ? 34 : 44; let k = 0;
      for (const i of Gr.labelOrder) {
        if (k >= lim) break; if (T.nodeYear[i] > Gr.year) continue; if (!Gr.real[i] && rel < 12) continue;
        const [x, y] = scr(Gr.pos[i * 2], Gr.pos[i * 2 + 1]); if (x < Gr.clip[0] + 10 || x > Gr.clip[0] + Gr.clip[2] - 10 || y < Gr.clip[1] + 20 || y > Gr.clip[1] + Gr.clip[3] - 10) continue;
        const nd = Gr.g.nodes[i], C = Gr.clusters[T.nodeCluster[i]]; if (nd.label === C.c.name) continue;   // the motif at the heart is the rosette's own name: said once
        const s = MX.clamp(13 + T.nodeWeight[i] * 5, 13, 19), t = labelText(i, false); c.font = FACE[nd.provenance].replace('SIZE', s.toFixed(1)); const w = c.measureText(t).width + (Gr.real[i] ? 0 : 46);
        // labels go out around the rosette: to the side the thing lies from its heart, else the other side, else above or below
        const out = Math.cos(Gr.ang[i]) >= 0 ? 1 : -1, cand = [[out, 0], [-out, 0], [0, -1], [0, 1]];
        for (const [sx, sy] of cand) {
          const tx = sx > 0 ? x + 9 : sx < 0 ? x - 9 - w : x - w / 2, ty = y + s * 0.34 + sy * (s + 4);
          if (tx > Gr.clip[0] + 4 && tx + w < Gr.clip[0] + Gr.clip[2] - 4 && ty - s > Gr.clip[1] + 2 && free(tx - 4, ty - s, tx + w + 4, ty + 5)) { nodeLabel(c, i, x, y, s, inks, false, [tx, ty]); k++; break; }
        }
      }
    }
    c.globalAlpha = 1; c.restore();
    if (Gr.hud && rel > 1.4 && !Gr.ambient) { c.font = 'italic 400 14px "Alegreya"'; c.fillStyle = inks.muted; c.textAlign = 'right'; c.fillText('0 · the whole plant', Gr.clip[0] + Gr.clip[2] - 14, Gr.clip[1] + Gr.clip[3] - 12); c.textAlign = 'left'; }
  }
  const labelText = (i, big) => { const t = Gr.g.nodes[i].label; return !big && t.length > 46 ? t.slice(0, 44) + '…' : t; };
  function nodeLabel(c, i, x, y, s, inks, big, at) {
    const nd = Gr.g.nodes[i], pv = nd.provenance, f = FACE[pv].replace('SIZE', (pv === 'codex' ? s * 0.88 : s).toFixed(1));
    const t = labelText(i, big);
    c.font = f; const tx = at ? at[0] : x + 9 + (big ? 6 : 0), ty = at ? at[1] : y + s * 0.34;
    if (pv === 'claude' || pv === 'codex' || pv === 'antigravity') { const w = c.measureText(t).width; c.fillStyle = inks[pv]; c.fillRect(tx - 4, ty - s * 0.95, w + 8, s * 1.35); c.fillStyle = inks.knock; c.fillText(t, tx, ty); }
    else { halo(c, t, tx, ty); c.fillStyle = Gr.real[i] ? (pv === 'human' ? inks.umber : inks.type) : inks.muted; c.fillText(t, tx, ty); }
    if (!Gr.real[i] && !big) { const w = c.measureText(t).width; c.fillStyle = inks.muted; c.font = 'italic 400 13px "Alegreya"'; c.fillText(' grown', tx + w + 2, ty); }
  }
  function groupLabels(c, i, inks, free) {
    const K = KIND(); c.font = 'italic 400 13.5px "Alegreya"';
    for (const g of Gr.hiGroups || []) {
      if (!g.toHeart) continue; const C = Gr.clusters[g.c], [x, y] = scr(C.x, C.y), t = `${K[g.kind]} · ${g.edges.length} → ${C.c.name}`, w = c.measureText(t).width;
      if (!free(x - w / 2, y - 22, x + w / 2, y - 6)) continue; c.textAlign = 'center'; halo(c, t, x, y - 10); c.fillStyle = inks.umber; c.fillText(t, x, y - 10); c.textAlign = 'left';
    }
  }

  // ---- the card: what you hold, how it is joined, what Enter will do --------------------------
  function card(flash) {
    const host = Gr.cardEl, i = Gr.pin >= 0 ? Gr.pin : Gr.hover; if (!host) return;
    if (i < 0) { host.classList.remove('on'); return; }
    const nd = Gr.g.nodes[i], T = Gr.T, K = KIND(), real = Gr.real[i], pv = nd.provenance, prov = A.meta.provenance && A.meta.provenance[pv] ? A.meta.provenance[pv].label : pv;
    const gs = (Gr.hiI === i ? Gr.hiGroups : []) || [], shown = gs.filter((g) => g.drawn), rest = gs.filter((g) => !g.drawn);
    const near = real ? -1 : nearestReal(i); Gr.cardNear = near;
    const act = real ? `<b>↵</b> open it where it lives` : near >= 0 ? `grown, not a page. <b>↵</b> takes you to the nearest real thing it touches: <i>${esc(Gr.g.nodes[near].label)}</i>` : 'grown, not a page; nothing real within three lines';
    host.innerHTML = `<div class="gc-k ${real ? 'real' : 'grown'}">${real ? 'a real record' : 'grown in the idiom of the archive'}</div>
      <div class="gc-t f-${pv}">${esc(nd.label)}</div>
      <div class="gc-m">${esc(nd.type)} · ${esc(prov)} · entered ${T.nodeYear[i]} · ${Gr.hiDeg} real line${Gr.hiDeg === 1 ? '' : 's'} · in ${esc(Gr.clusters[T.nodeCluster[i]].c.name)}</div>
      <div class="gc-a${flash ? ' flash' : ''}">${act}</div>
      ${gs.length ? `<div class="gc-g">${shown.slice(0, 7).map((g) => `<span>${K[g.kind]} <b>${g.edges.length}</b> ${g.c === T.nodeCluster[i] ? 'here' : '→ ' + esc(Gr.clusters[g.c].c.name)}${g.c === T.nodeCluster[i] && g.drawn < g.edges.length ? ` <i>(${g.drawn} drawn)</i>` : ''}</span>`).join('')}${shown.length > 7 || rest.length ? `<span class="more">and ${shown.length - 7 > 0 ? shown.length - 7 + rest.length : rest.length} more groups, not drawn</span>` : ''}</div>` : ''}`;
    host.classList.add('on');
  }

  // ---- the year stem ------------------------------------------------------------------------
  function yearUI() {
    const host = Gr.yearEl; if (!host) return;
    const w = host.clientWidth, h = 54, dpr = Gr.dpr || 1, c = Gr.yearCv; if (!w) return;
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = w + 'px'; c.style.height = h + 'px'; }
    const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const x = (y) => 10 + ((y - 2011) / 16) * (w - 20), yr = Gr.year, rnd = G.rng(5), st = [], max = Math.max(...Object.values(Gr.byYear)), bl = [];
    st.push(G.line(x(2011), 34, x(Math.min(2027, yr + 0.01)), 34, 2.2, 1.4, 'earth'));
    if (yr < 2026.98) st.push(G.line(x(yr), 34, x(2027), 34, 0.8, 0.8, 'faint'));
    for (let y = 2011; y <= 2026; y++) {
      const n = Gr.byYear[y] || 0, on = y <= yr, L = 6 + (n / max) * 22, cx = x(y + 0.5), pig = PIGS.reduce((p, q) => (y >= q[0] - 0.01 ? q[1] : p), 'a');
      if (on) { const lf = G.leaf(rnd, cx, 33, -Math.PI / 2 + (y % 2 ? 0.35 : -0.35), L, { w: 1.1, pig }); st.push(...lf.strokes); bl.push([cx, 33 - L * 0.5, pig]); }
      else st.push(G.line(cx, 34, cx, 30, 0.8, 0.8, 'faint'));
    }
    const inks = MX.inks(); for (const [bx, by, p] of bl) { ctx.fillStyle = inks[p]; ctx.globalAlpha = 0.55; ctx.beginPath(); ctx.ellipse(bx, by, 3.4, 6, 0, 0, 6.3); ctx.fill(); } ctx.globalAlpha = 1;
    G.draw(ctx, st);
    ctx.font = '400 13px "Alegreya"'; ctx.fillStyle = inks.muted; ctx.textAlign = 'center';
    for (let y = 2011; y <= 2026; y += 1) if (y % 3 === 2 || y === 2026 || y === 2011) ctx.fillText(String(y), x(y + 0.5), 51);
    Gr.yearLab.textContent = yr >= 2026.98 ? 'all sixteen years' : 'grown to ' + Math.floor(yr);
  }

  // ---- input --------------------------------------------------------------------------------
  function pick(mx, my) {
    const wx = (mx - Gr.W / 2) / Gr.cam.z + Gr.cam.x, wy = (my - Gr.H / 2) / Gr.cam.z + Gr.cam.y, cs = Gr.cell, R = Math.max(10 / Gr.cam.z, 3);
    let best = -1, bd = R * R;
    for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
      const a = Gr.grid.get((Math.floor(wx / cs) + ox) + ',' + (Math.floor(wy / cs) + oy)); if (!a) continue;
      for (const i of a) { if (Gr.T.nodeYear[i] > Gr.year) continue; const d = (Gr.pos[i * 2] - wx) ** 2 + (Gr.pos[i * 2 + 1] - wy) ** 2 - Gr.T.nodeWeight[i] * 40 / Gr.cam.z; if (d < bd) { bd = d; best = i; } }
    }
    return best;
  }
  function hoverTo(i) { if (Gr.hover === i) return; Gr.hover = i; if (Gr.pin < 0) { if (i >= 0) setHighlight(i); card(); } Gr.rootEl.style.cursor = i >= 0 ? 'pointer' : ''; }
  function pinTo(i, z) { Gr.pin = i; if (i >= 0) { setHighlight(i); flyTo(i, z || Math.max(Gr.cam.z, Gr.fit * 4)); } card(); }
  function zoomAt(mx, my, f) {
    const c = Gr.tcam || Object.assign({}, Gr.cam), z = MX.clamp(c.z * f, Gr.fit * 0.6, Gr.fit * 40);
    const wx = (mx - Gr.W / 2) / Gr.cam.z + Gr.cam.x, wy = (my - Gr.H / 2) / Gr.cam.z + Gr.cam.y;
    Gr.tcam = { x: wx - (mx - Gr.W / 2) / z, y: wy - (my - Gr.H / 2) / z, z };
  }
  function flyTo(i, z) { Gr.tcam = { x: Gr.pos[i * 2] + 90 / (z || Gr.fit * 7), y: Gr.pos[i * 2 + 1] + 10 / (z || Gr.fit * 7), z: z || Gr.fit * 7 }; }
  /* leaving: you fall into the page. The camera dives at the mark, and a wash of its year takes the window */
  function follow(i) {
    const nd = Gr.g.nodes[i];
    if (!Gr.real[i]) { const nr = Gr.cardNear; card(true); if (Gr.enterAgain === i && nr >= 0) { Gr.enterAgain = -1; pinTo(nr, Gr.fit * 8); } else Gr.enterAgain = i; return; }
    const [x, y] = scr(Gr.pos[i * 2], Gr.pos[i * 2 + 1]), yr = Gr.T.nodeYear[i], pig = PIGS.reduce((p, q) => (yr >= q[0] - 0.01 ? q[1] : p), 'a');
    Gr.tcam = { x: Gr.pos[i * 2], y: Gr.pos[i * 2 + 1], z: Gr.cam.z * 7 };
    MX.thresholdNext = { kind: 'wash', to: 'plate', pig: [pig, pig === 'a' ? 'd' : 'a'], seed: nd.ref, origin: [x, y + Gr.rootEl.getBoundingClientRect().top] };
    setTimeout(() => { MX.thresholdNext = MX.thresholdNext || null; MX.follow(nd.ref, { from: 'graph' }); }, 260);
  }
  function bind() {
    const r = Gr.rootEl;
    r.addEventListener('pointerdown', (e) => { if (e.target.closest('.g-chrome button, .g-year, .g-card')) return; Gr.drag = { x: e.clientX, y: e.clientY, cx: Gr.cam.x, cy: Gr.cam.y, t: performance.now(), moved: 0 }; Gr.tcam = null; Gr.vel = { x: 0, y: 0 }; r.setPointerCapture(e.pointerId); if (Gr.ambient) ambient(false); });
    r.addEventListener('pointermove', (e) => {
      const d = Gr.drag;
      if (d) { const nx = d.cx - (e.clientX - d.x) / Gr.cam.z, ny = d.cy - (e.clientY - d.y) / Gr.cam.z, now = performance.now(), dt = Math.max(1, now - d.t) / 1000; Gr.vel = { x: (nx - Gr.cam.x) / dt * 0.6, y: (ny - Gr.cam.y) / dt * 0.6 }; d.t = now; d.moved += Math.abs(e.movementX) + Math.abs(e.movementY); Gr.cam.x = nx; Gr.cam.y = ny; return; }
      const b = r.getBoundingClientRect(); hoverTo(pick(e.clientX - b.left, e.clientY - b.top));
    });
    r.addEventListener('pointerup', (e) => { const d = Gr.drag; Gr.drag = null; if (d && d.moved < 4) { if (Gr.hover >= 0) { if (Gr.pin === Gr.hover) follow(Gr.hover); else pinTo(Gr.hover); } else { Gr.pin = -1; card(); } } });
    r.addEventListener('wheel', (e) => { e.preventDefault(); if (Gr.ambient) ambient(false); const b = r.getBoundingClientRect(); zoomAt(e.clientX - b.left, e.clientY - b.top, Math.exp(-e.deltaY * 0.0016)); }, { passive: false });
    r.addEventListener('dblclick', (e) => { const b = r.getBoundingClientRect(); zoomAt(e.clientX - b.left, e.clientY - b.top, 2.2); });
    Gr.yearEl.addEventListener('pointerdown', (e) => {
      const set = (ev) => { const b = Gr.yearEl.getBoundingClientRect(); Gr.year = MX.clamp(2011 + ((ev.clientX - b.left - 10) / (b.width - 20)) * 16, 2011, 2026.99); Gr.growing = false; yearUI(); };
      set(e); Gr.yearEl.setPointerCapture(e.pointerId); const mv = (ev) => set(ev); Gr.yearEl.addEventListener('pointermove', mv); Gr.yearEl.addEventListener('pointerup', () => Gr.yearEl.removeEventListener('pointermove', mv), { once: true }); e.stopPropagation();
    });
    r.addEventListener('click', (e) => { const b = e.target.closest('[data-gact]'); if (!b) return; const a = b.dataset.gact; if (a === 'regrow') regrow(); else if (a === 'ambient') ambient(!Gr.ambient); else if (a === 'lift') MX.setLifted(!MX.lifted); });
  }
  function regrow() { Gr.year = 2011; Gr.growing = true; Gr.pin = -1; card(); Gr.tcam = Object.assign({}, Gr.home); }

  // ---- ambient: a slow survey, one rosette at a time, with something true said about each ------
  function quoteFrom(C) {
    const cands = C.mem.filter((i) => Gr.real[i]).map((i) => Gr.g.nodes[i]);
    const r = G.rng(Math.floor(Gr.time * 7) + C.i);
    for (let k = 0; k < 24 && cands.length; k++) {
      const nd = cands[Math.floor(r() * cands.length)], x = A.get(nd.ref); if (!x) continue;
      let t = '', hand = 'book';
      if (x.note) { t = x.note; hand = 'human'; } else if (Array.isArray(x.text)) { t = x.text[0]; hand = 'human'; } else if (typeof x.text === 'string') t = x.text; else if (A.textOf) { try { t = A.textOf(nd.ref) || ''; } catch (e) { t = ''; } }
      t = String(t || '').replace(/\s+/g, ' ').trim(); if (t.length < 30) continue;
      if (t.length > 190) t = t.slice(0, 186).replace(/\s+\S*$/, '') + ' …';
      return { t, hand, src: A.label ? A.label(nd.ref) : nd.label, i: Gr.g.nodes.indexOf(nd) };
    }
    return null;
  }
  function ambientStep() {
    if (Gr.tcam && Gr.time - (Gr.tourT || 0) < 13) { Gr.tcam.x += Math.cos(Gr.time * 0.1) * 0.08 / Gr.cam.z; return; }
    Gr.tourT = Gr.time; const cs = Gr.clusters.filter((C) => C.n > 40); Gr.tourK = ((Gr.tourK ?? -1) + 1) % cs.length;
    const C = cs[(Gr.tourK * 7) % cs.length], q = quoteFrom(C);
    Gr.tcam = { x: C.x + C.R * 0.25, y: C.y, z: MX.clamp(Gr.fit * (Gr.clip[3] / Gr.fit) / (C.R * 3.2), Gr.fit * 1.6, Gr.fit * 6) };
    const cap = Gr.capEl; if (!cap) return; cap.classList.remove('on');
    setTimeout(() => { if (!Gr.ambient) return; cap.innerHTML = q ? `<div class="gq ${q.hand === 'human' ? 'hand' : 'type'}">${esc(q.t)}</div><div class="gs">${esc(q.src)} · in ${esc(C.c.name)}, a rosette of ${C.n.toLocaleString()} grown since ${C.first}</div>` : `<div class="gs">${esc(C.c.name)} · ${C.n.toLocaleString()} things since ${C.first}</div>`; cap.classList.add('on'); }, 900);
  }
  function ambient(v) {
    Gr.ambient = v; document.body.classList.toggle('ambient', v); Gr.pin = -1; Gr.hover = -1; card();
    if (v) { Gr.tourT = -99; Gr.year = Math.max(Gr.year, 2026.99); } else { if (Gr.capEl) Gr.capEl.classList.remove('on'); Gr.tcam = Object.assign({}, Gr.home); }
  }
  Gr.ambientOn = ambient;

  // ---- surface ------------------------------------------------------------------------------
  Gr.init = function (root) {
    Gr.rootEl = root;
    root.innerHTML = `<div class="g-chrome${Gr.hud ? '' : ' nohud'}">
      <header class="g-head"><h1>The plant</h1><p>Everything she has read, written, remembered and been told, seen from above: <span class="g-n"></span> things, on the stems of the real lines between them.</p></header>
      <div class="g-rule">
        <div class="g-rule-t">A stem is drawn only where real lines run, as thick as the lines it carries. The colour under it is only the year.</div>
        <div class="g-rule-r"><canvas class="g-sw" data-sw="asserted"></canvas><span>asserted by her or a book: solid relief, bundled thing → branch → heart → stem.</span></div>
        <div class="g-rule-r"><canvas class="g-sw" data-sw="inferred"></canvas><span>an agent's inference never joins a stem: dotted, in its ink, parting as confidence falls.</span></div>
        <div class="g-rule-r"><canvas class="g-sw" data-sw="marks"></canvas><span>inked: real, it opens; her marks are leaves. Blind, uninked: grown, not a page.</span></div>
        <div class="g-rule-r"><canvas class="g-sw" data-sw="wash"></canvas><span>petals: the year things came in, A–E; a flower where she marked. Reading, not fact. <button data-gact="lift">lift it <kbd>W</kbd></button></span></div>
      </div>
      <div class="g-foot"><div class="g-year" title="drag to regrow to a year"><canvas></canvas></div><div class="g-ylab"><span class="g-yl"></span> <button data-gact="regrow">regrow <kbd>Y</kbd></button> <button data-gact="ambient">leave it growing <kbd>Z</kbd></button></div></div>
    </div><div class="g-card" aria-live="polite"></div><div class="g-cap" aria-live="polite"></div>`;
    Gr.yearEl = $('.g-year', root); Gr.yearCv = $('.g-year canvas', root); Gr.yearLab = $('.g-yl', root); Gr.cardEl = $('.g-card', root); Gr.capEl = $('.g-cap', root);
  };
  function swatches() {
    const inks = MX.inks(), dpr = window.devicePixelRatio || 1;
    for (const c of Gr.rootEl.querySelectorAll('.g-sw')) {
      const w = 54, h = 20; c.width = w * dpr; c.height = h * dpr; c.style.width = w + 'px'; c.style.height = h + 'px';
      const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h); const k = c.dataset.sw;
      if (k === 'asserted') G.draw(x, [G.bez(3, 16, 16, 15, 30, 8, 51, 3, 4.4, 1.6, 'earth'), G.bez(30, 9, 38, 12, 44, 15, 51, 17, 1.4, 0.6, 'earth')]);
      if (k === 'inferred') G.draw(x, [G.line(3, 6, 51, 6, 2.6, 2.6, 'claude', { dot: true, gap: 5 }), G.line(3, 14, 51, 14, 1.8, 1.8, 'antigravity', { dot: true, gap: 9 })]);
      if (k === 'marks') {
        x.fillStyle = inks.type; x.fillRect(4, 6, 8, 8);         x.fillStyle = inks.a; x.strokeStyle = inks.earth; x.lineWidth = 1; x.beginPath(); x.ellipse(21, 10, 6, 3.2, -0.5, 0, 6.3); x.fill(); x.stroke(); x.strokeStyle = inks.faint; x.lineWidth = 1.2; x.strokeRect(33, 6, 8, 8); x.beginPath(); x.arc(48, 10, 4.2, 0, 6.3); x.stroke();
      }
      if (k === 'wash') { ['a', 'b', 'c', 'd', 'e'].forEach((p, i) => { x.fillStyle = inks[p]; x.globalAlpha = MX.lifted ? 0.15 : 0.7; x.beginPath(); x.ellipse(7 + i * 10, 10, 6, 7, 0, 0, 6.3); x.fill(); }); x.globalAlpha = 1; }
    }
  }
  /* what was being read when the plant was asked for */
  function here(info) {
    if (!info || !info.from) return null;
    if (info.from === 'plate') { if (document.body.dataset.face === 'studio') return MX.Studio && MX.Studio.chapterId; return MX.Reader && MX.Reader.currentBlock ? MX.Reader.currentBlock() : MX.Reader && MX.Reader.textId; }
    if (info.from === 'library') return MX.Library && MX.Library.focus;
    if (info.from === 'memory') return MX.Memory && MX.Memory.id;
    if (info.from === 'discovery') return MX.Discovery && MX.Discovery.id;
    return null;
  }
  const findNode = (id) => { if (!id) return -1; const ns = Gr.g.nodes; let i = ns.findIndex((n) => n.id === id || n.ref === id); if (i < 0) { const x = A.get(id); if (x && Array.isArray(x.nodes)) for (const n of x.nodes) { i = ns.findIndex((m) => m.ref === (n.ref || n)); if (i >= 0) break; } } if (i < 0 && id.includes(':')) i = ns.findIndex((n) => n.ref === id.split(':')[0]); return i; };
  Gr.enter = function (param, info) {
    info = info || {};
    if (!Gr.g) { build(); if (!initGL()) return; bind(); $('.g-n', Gr.rootEl).textContent = Gr.g.nodes.length.toLocaleString(); }
    size(); swatches(); Gr.on = true; Gr.last = 0; requestAnimationFrame(frame);
    const first = !Gr.entered; Gr.entered = true;
    // the address: ?focus, ?zoom, ?ambient — then #graph/<id>, then whatever was being read
    let focus = param || (first && Q.get('focus')) || '', zoom = first && Q.get('zoom'), clusterFocus = null;
    if (focus && findNode(focus) < 0) { const C = Gr.clusters.find((C) => C.c.name.toLowerCase() === focus.toLowerCase() || C.c.id === focus || C.c.motif === focus); if (C) { clusterFocus = C; focus = ''; } }
    const fromHere = !focus && !clusterFocus && !info.first ? here(info) : null;
    const id = findNode(focus || fromHere);
    Gr.year = 2026.99; Gr.growing = false; yearUI();
    const Z = { far: 1, mid: 3, near: 9 };
    if (id >= 0) {
      // you arrive on the thing you were reading, then the plant pulls back around it
      Gr.cam = { x: Gr.pos[id * 2], y: Gr.pos[id * 2 + 1], z: Gr.fit * 16 }; pinTo(id, Gr.fit * (Z[zoom] || 1));
      // whether from a page, a graft or a link: held, and seen in the whole plant, never stranded on one rosette
      if (!zoom) { Gr.tcam = Object.assign({}, Gr.home, { x: Gr.home.x + (Gr.pos[id * 2] - Gr.home.x) * 0.25, y: Gr.home.y + (Gr.pos[id * 2 + 1] - Gr.home.y) * 0.25, z: Gr.fit * 1.12 }); }
      Gr.tcam.slow = true;
    } else if (clusterFocus) { Gr.pin = -1; card(); Gr.cam = Object.assign({}, Gr.home, { z: Gr.fit * 0.9 }); Gr.tcam = { x: clusterFocus.x, y: clusterFocus.y, z: Gr.fit * (Z[zoom] || 2.6) }; }
    else if (first) {
      Gr.cam = Object.assign({}, Gr.home, { z: Gr.fit * (Z[zoom] || 1) * 0.86 }); Gr.tcam = Object.assign({}, Gr.home, { z: Gr.fit * (Z[zoom] || 1) });
      if (!zoom) { Gr.year = 2011; Gr.growing = true; }
    }
    if ((first && Q.get('ambient') === '1') || info.ambient) ambient(true);
  };
  Gr.leave = function () { setTimeout(() => { if (MX.cur !== 'graph') Gr.on = false; }, 1000); if (Gr.ambient) ambient(false); };
  Gr.resize = function () { if (Gr.g && gl) { size(); yearUI(); } };
  Gr.retheme = function () { if (Gr.g && gl) { swatches(); yearUI(); } };
  Gr.key = function (e, typing) {
    if (typing) return false; const k = e.key;
    if (Gr.ambient && k !== 'z' && k !== 'Z' && k !== '?' && k !== 'n' && k !== 'w') { ambient(false); if (k === 'Escape') return true; }
    const pan = 140 / Gr.cam.z, c = Gr.tcam || Object.assign({}, Gr.cam);
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); Gr.tcam = { x: c.x + (k === 'ArrowLeft' ? -pan : k === 'ArrowRight' ? pan : 0), y: c.y + (k === 'ArrowUp' ? -pan : k === 'ArrowDown' ? pan : 0), z: c.z }; return true; }
    if (k === '+' || k === '=') { zoomAt(Gr.W / 2, Gr.H / 2, 1.6); return true; }
    if (k === '-' || k === '_') { zoomAt(Gr.W / 2, Gr.H / 2, 1 / 1.6); return true; }
    if (k === '0' || k === 'Home') { Gr.tcam = Object.assign({}, Gr.home); Gr.pin = -1; card(); return true; }
    if (k === 'y' || k === 'Y') { regrow(); return true; }
    if (k === 'z' || k === 'Z') { ambient(!Gr.ambient); return true; }
    if (k === 'Escape') { Gr.pin = -1; card(); return true; }
    if (k === 'Enter') { if (Gr.pin >= 0) follow(Gr.pin); else if (Gr.hover >= 0) pinTo(Gr.hover); return true; }
    return false;
  };
  Gr.pinTo = (i) => pinTo(i); Gr.findNode = findNode;
  MX.Graph = Gr;
  MX.register('graph', Gr);
})();
