/* Mordant — threshold.js
   Thresholds. Crossing from one region of the sheet to another, a wash fills the whole window at full
   strength and dries back off the new place, as the sheet pans underneath. Two kinds:

   wash    a loaded brush of pigment enters from the side you are travelling toward, floods the window
           with a wet front (the rim darker, where pigment gathers), then dries back in islands.
           Its pigments say where you are going: her hot earths for the bed and the grafts, the three
           acids for the baths, the earths for the roots, the years (gamboge → umber) for the plant.
   marble  opening a book from the bed: its endpaper. A marbled sheet seeded by the work, in its binding
           colour and her pigments, combed while you watch (exact inverse maps after Jaffer's
           "Mathematical Marbling", as in design/studies/shaders/marbling.js), opening out of the spine
           you touched, then giving way to the first page.

   Under 900 ms, never blocks input, interrupted by the next crossing, and absent under
   prefers-reduced-motion.
*/
(function () {
  const MX = (window.MX = window.MX || {});
  const MAXOP = 24;
  const FS = `#version 300 es
  precision highp float; out vec4 o;
  uniform vec2 uRes; uniform float uT; uniform vec2 uOrigin; uniform float uSeed; uniform int uMode; uniform int uNight;
  uniform vec3 uPal[6]; uniform int uNPal; uniform vec4 uOpA[${MAXOP}]; uniform vec4 uOpB[${MAXOP}]; uniform int uNOp; uniform float uComb;
  float hash(vec2 p){ uvec2 q=uvec2(ivec2(p))*uvec2(1597334673u,3812015801u); uint n=(q.x^q.y)*1597334673u; return float(n>>8)*(1./16777215.); }
  float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
  float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*vn(p); p=p*2.03+vec2(17.1,9.2); a*=.5; } return s/.97; }
  vec3 marble(vec2 P){
    for(int k=0;k<${MAXOP};k++){
      int i=uNOp-1-k; if(i<0) break;
      vec4 a=uOpA[i], b=uOpB[i]; int ty=int(a.x+.5);
      if(ty==1){ vec2 d=P-a.yz; float l=length(d), r=a.w; if(l<r){ vec3 c=uPal[int(b.w+.5)]; return c*(1.-.22*pow(l/r,6.)); } P=a.yz+d*sqrt(max(1.-r*r/max(l*l,1e-6),0.)); }
      else if(ty==3){ vec2 m=b.xy; float dd=dot(P-a.yz,vec2(-m.y,m.x)); dd=mod(dd+b.w*.5,b.w)-b.w*.5; P-=m*b.z*uComb*exp2(-abs(dd)/a.w); }
    }
    return uPal[0];
  }
  void main(){
    vec2 p=vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y);
    float R=length(uRes)*1.08;
    // the front: in, a wet edge spreading from the origin; out, drying back in islands
    float n=fbm(p*.006+uSeed)*.65+fbm(p*.03+uSeed*1.7)*.35;
    float tin=clamp(uT/.46,0.,1.); tin=1.-pow(1.-tin,2.2);
    float d=length(p-uOrigin)+(n-.5)*R*.16;
    float sIn=(tin*R*1.12-d)/R;
    float tout=clamp((uT-.5)/.5,0.,1.); tout=tout*tout*(3.-2.*tout);
    float sOut=(n-tout*1.08)*.55;
    float s=min(sIn,sOut);
    float cov=smoothstep(0.,.006,s);
    if(cov<=0.){ o=vec4(0.); return; }
    float rim=exp(-max(s,0.)*55.);
    vec3 col; float dens;
    if(uMode==1){ col=marble(p); dens=1.; }
    else {
      float w=fbm(p*.0022+uSeed*3.1)*float(uNPal-1)*1.0001; int i0=int(floor(w)); float f=smoothstep(.15,.85,fract(w));
      col=mix(uPal[min(i0,uNPal-1)],uPal[min(i0+1,uNPal-1)],f);
      dens=.6+.7*fbm(p*.0045+uSeed*2.3);
      dens*=1.-.38*smoothstep(.58,.78,fbm(p*.013+uSeed*5.1));            // backruns: blooms pushed pale by later water
      dens+=.35*smoothstep(.62,.8,fbm(p*.009+uSeed*.7));                 // pools where it settled
    }
    float gran=1.+.22*(hash(p*.7)-.5)+.18*(vn(p*.18)-.5);
    vec3 A=-log(clamp(col,.03,.995));
    vec3 paper=uNight==1?vec3(.075,.058,.05):vec3(.969,.965,.945);
    vec3 c=uNight==1? mix(paper, col*.9, clamp(dens*gran*(1.+rim*.7),0.,1.)) : paper*exp(-A*dens*gran*(1.+rim*1.1));
    o=vec4(c*cov,cov);
  }`;
  const VS = `#version 300 es
  in vec2 aP; void main(){ gl_Position=vec4(aP,0.,1.); }`;
  let cv, gl, prog, U = {}, run = 0;
  function init() {
    if (gl) return true;
    cv = document.createElement('canvas'); cv.id = 'threshold'; cv.setAttribute('aria-hidden', 'true'); document.body.append(cv);
    gl = cv.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) return false;
    const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error('threshold: ' + gl.getShaderInfoLog(x)); return x; };
    prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
    for (const n of ['uRes', 'uT', 'uOrigin', 'uSeed', 'uMode', 'uNight', 'uPal', 'uNPal', 'uOpA', 'uOpB', 'uNOp', 'uComb']) U[n] = gl.getUniformLocation(prog, n);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, 'aP'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    return true;
  }
  const hex = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h).trim()); if (!m) return [0.5, 0.4, 0.3]; const v = parseInt(m[1], 16); return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; };
  const PALS = {
    library: ['a', 'b', 'd', 'b'], discovery: ['b', 'a', 'b'], memory: ['c', 'e', 'c'], agents: ['claude', 'codex', 'antigravity'],
    graph: ['a', 'd', 'b', 'c', 'e'], plate: ['e', 'd', 'a'],
  };
  /* the marbler's choreography for one work: drops, then two combs; a pure function of the work's id */
  function marbleOps(seed, W, H) {
    const r = MX.Grow.rng(seed), A = [], B = [];
    for (let i = 0; i < 15; i++) { A.push([1, r() * W, r() * H, 90 + r() * 200]); B.push([0, 0, 0, i % 4]); }
    for (let i = 0; i < 4; i++) { A.push([1, r() * W, r() * H, 40 + r() * 90]); B.push([0, 0, 0, (i + 2) % 4]); }
    A.push([3, 0, H * 0.5, 26]); B.push([0, 1, 110, 74]);         // a comb drawn down the bath
    A.push([3, W * 0.5, 0, 18]); B.push([1, 0, 70, 150]);         // and one across it
    return { A, B };
  }
  /* kind: 'wash' | 'marble';  o: { to, origin:[x,y], seed, colors:[hex…], pig:[keys] } */
  MX.threshold = function (kind, o) {
    o = o || {};
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (MX.noThreshold) return;
    try { if (!init()) return; } catch (e) { console.warn(e); return; }
    const dpr = Math.min(1.5, window.devicePixelRatio || 1), W = window.innerWidth, H = window.innerHeight;
    cv.width = Math.round(W * dpr * 0.6); cv.height = Math.round(H * dpr * 0.6); cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const P = MX.PIG, night = MX.night ? 1 : 0;
    let pal = (o.colors || []).map(hex).concat((o.pig || PALS[o.to] || PALS.plate).map((k) => P[k] || P.a)).slice(0, 6);
    const seed = typeof o.seed === 'number' ? o.seed : MX.Grow.hashStr(String(o.seed || o.to || 'x')) % 997;
    const pf = new Float32Array(18); pal.forEach((c, i) => pf.set(c, i * 3));
    const sc = cv.width / W, org = o.origin || [W / 2, H / 2];
    const ops = kind === 'marble' ? marbleOps(seed, W, H) : { A: [], B: [] };
    const oa = new Float32Array(MAXOP * 4), ob = new Float32Array(MAXOP * 4);
    ops.A.forEach((a, i) => oa.set([a[0], a[1] * sc, a[2] * sc, a[3] * sc], i * 4)); ops.B.forEach((b, i) => ob.set([b[0], b[1], b[2] * sc, b[3] * (b[0] || b[1] ? sc : 1)], i * 4));
    gl.viewport(0, 0, cv.width, cv.height); gl.useProgram(prog);
    gl.uniform2f(U.uRes, cv.width, cv.height); gl.uniform2f(U.uOrigin, org[0] * sc, org[1] * sc); gl.uniform1f(U.uSeed, (seed % 89) * 0.37);
    gl.uniform1i(U.uMode, kind === 'marble' ? 1 : 0); gl.uniform1i(U.uNight, night); gl.uniform3fv(U.uPal, pf); gl.uniform1i(U.uNPal, pal.length);
    gl.uniform4fv(U.uOpA, oa); gl.uniform4fv(U.uOpB, ob); gl.uniform1i(U.uNOp, ops.A.length);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const my = ++run, ms = o.ms || (kind === 'marble' ? 880 : 760), t0 = performance.now();
    cv.classList.add('on');
    (function f(now) {
      if (my !== run) return;
      const t = Math.min(1, (now - t0) / ms);
      gl.uniform1f(U.uT, t); gl.uniform1f(U.uComb, Math.min(1, t * 1.7));
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (t < 1) requestAnimationFrame(f); else cv.classList.remove('on');
    })(t0);
  };
  MX.thresholdHold = function (t) { /* for stills: freeze a threshold at progress t */ run++; if (!gl) return; gl.uniform1f(U.uT, t); gl.uniform1f(U.uComb, Math.min(1, t * 1.7)); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); cv.classList.add('on'); };
  MX.thresholdClear = function () { run++; if (cv) cv.classList.remove('on'); };
})();
