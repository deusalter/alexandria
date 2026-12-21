/* graph.js — Sheet 2, The General Chart.
   The whole archive at small scale. 5,000 soundings from ALEXANDRIA.makeGraph(), WebGL2.
   The density of the soundings is splatted to a float texture on the GPU and the chart is engraved from it
   in the fragment shader: flat shoal tints, hairline isobaths (labelled as depths), hachures under the banks,
   graticule crosses. Edges are ruled: firm for what a person or a book asserted, pecked magenta for what an
   agent inferred, the gaps widening as its confidence falls. The only thing that moves for its own sake is the
   stipple of the tidal stream, which is dots, never lines, and `t` stops it.
   Semantic zoom: far — banks, names on curves, swells (ribs between banks, weighted by real edges);
   mid — soundings as numerals, the edges of what is under the cursor; near — every edge, names. */
(function () {
  'use strict';
  const A = FS.A, { h } = E;
  const Q = new URLSearchParams(location.search);
  const N = E.clamp(+Q.get('n') || 5000, 300, 20000), WMIN = -1.2, WMAX = 1.2, TEX = 1024;
  const KINDLINE = { contains: [], wrote: [], cites: [], annotates: [], echoes: [1.2, 3], drafts: [8, 3], recalls: [6, 2.5, 1.2, 2.5], inferred: null, bridges: null };
  const SIG = 0.027, SIG2 = 0.075, AMP2 = .16;  // splat sigmas (fine soundings, broad shelf), world units
  const LV0 = 0.5, LVS = 0.74, NLV = 8;      // isobath levels in v = log2(1 + 63 f / fmax)
  const DEPTHS = [100, 50, 30, 20, 10, 5, 2, 0]; // labels of the levels, shoaling
  const INDEX = new Set([1, 3, 5, 7]);       // index contours (50, 20, 5, 0)
  const PROVS = ['book', 'human', 'claude', 'codex', 'antigravity'];

  let G, T, root, cv, gl, ov, ctx, note, cart, scaleEl, logEl, survEl;
  let W = 0, H = 0, dpr = 1;
  let fmax = 1, cpuF = null, CPU = 256;
  const cam = { x: 0, y: 0, z: 400, tx: 0, ty: 0, tz: 400, vx: 0, vy: 0 };
  let z0 = 400, year = 2026, tide = true, hover = -1, sel = -1, ambient = false, dirty = true;
  let progs = {}, bufs = {}, fbo, fieldTex, needSplat = true, hiCount = 0;
  let grid = null, GN = 96, clusterInfo = [], ribs = [], pairs = [], t0 = performance.now();
  let fly = null, amb = null, cut = null, ring = null, fall = null, hoverBank = -1, visT = 0, visKey = '', selEdges = [], hovEdges = [], selMore = null;
  const isReal = d => !!(d.ref && A.get(d.ref));

  // ── data ──────────────────────────────────────────────────────────────────
  function build() {
    G = A.makeGraph({ nodes: N, seed: 1 });
    T = A.graphToTyped(G);
    // spatial grid for hit-testing
    grid = Array.from({ length: GN * GN }, () => []);
    G.nodes.forEach((n, i) => grid[cell(n.x, n.y)].push(i));
    // clusters: centre of mass, extent, provenance of their soundings
    clusterInfo = G.clusters.map(c => ({ c, x: 0, y: 0, n: 0, r: c.r, least: 99 }));
    G.nodes.forEach(n => { const k = clusterInfo[n.cluster]; k.x += n.x; k.y += n.y; k.n++; k.least = Math.min(k.least, 2026 - n.year); });
    clusterInfo.forEach(k => { k.x /= k.n || 1; k.y /= k.n || 1; });
    // swells: one rib per pair of banks, weight = count of real edges between them
    const pair = new Map();
    G.edges.forEach(e => {
      const a = G.nodes[e.source].cluster, b = G.nodes[e.target].cluster; if (a === b) return;
      const key = a < b ? a + ',' + b : b + ',' + a;
      let p = pair.get(key); if (!p) pair.set(key, p = { a: Math.min(a, b), b: Math.max(a, b), n: 0, ag: 0, conf: 0 });
      p.n++; if (e.provenance !== 'human' && e.provenance !== 'book') { p.ag++; p.conf += e.confidence; }
    });
    pairs = [...pair.values()].sort((p, q) => q.n - p.n);
    pairs.forEach(r => { r.agent = r.ag > r.n / 2; r.conf = r.ag ? r.conf / r.ag : 1; r.bow = (E.hash(r.a + ':' + r.b) % 2 ? 1 : -1) * .2; });
    ribs = pairs.slice(0, 12);   // far: only the twelve strongest swells (and any touching the bank under the cursor)
    ribs.forEach(r => { r.agent = r.ag > r.n / 2; r.conf = r.ag ? r.conf / r.ag : 1; r.bow = (E.hash(r.a + ':' + r.b) % 2 ? 1 : -1) * .2; });
    // a coarse density field on the CPU, the same splat as the GPU's, for the maximum and for labels
    const pts = G.nodes.map(n => [(n.x - WMIN) / (WMAX - WMIN) * CPU, (n.y - WMIN) / (WMAX - WMIN) * CPU, n]);
    cpuF = E.densityField(pts, CPU, CPU, SIG / (WMAX - WMIN) * CPU, p => .5 + p[2].weight);
    const f2 = E.densityField(pts, CPU, CPU, SIG2 / (WMAX - WMIN) * CPU, p => (.5 + p[2].weight) * AMP2);
    for (let i = 0; i < cpuF.length; i++) cpuF[i] += f2[i];
    fmax = 0; for (let i = 0; i < cpuF.length; i++) fmax = Math.max(fmax, cpuF[i]);
  }
  const cell = (x, y) => { const i = E.clamp(Math.floor((x - WMIN) / (WMAX - WMIN) * GN), 0, GN - 1), j = E.clamp(Math.floor((y - WMIN) / (WMAX - WMIN) * GN), 0, GN - 1); return j * GN + i; };
  const vAt = (x, y) => { // v at a world point, from the CPU field
    const gx = (x - WMIN) / (WMAX - WMIN) * CPU, gy = (y - WMIN) / (WMAX - WMIN) * CPU, i = Math.floor(gx), j = Math.floor(gy);
    if (i < 0 || j < 0 || i >= CPU - 1 || j >= CPU - 1) return 0;
    const fx = gx - i, fy = gy - j, f = cpuF;
    const v = (f[j * CPU + i] * (1 - fx) + f[j * CPU + i + 1] * fx) * (1 - fy) + (f[(j + 1) * CPU + i] * (1 - fx) + f[(j + 1) * CPU + i + 1] * fx) * fy;
    return Math.log2(1 + 63 * v / fmax);
  };

  // ── gl ────────────────────────────────────────────────────────────────────
  const VS_SPLAT = `#version 300 es
  in vec2 aPos; in float aW; in float aYear; in float aProv;
  uniform float uYear, uSize, uAmp; out vec3 vW;
  void main(){
    if (aYear > uYear) { gl_Position = vec4(3.,3.,3.,1.); gl_PointSize = 0.; return; }
    vec2 uv = (aPos - ${WMIN.toFixed(2)}) / ${(WMAX - WMIN).toFixed(2)};
    gl_Position = vec4(uv * 2. - 1., 0., 1.); gl_PointSize = uSize;
    float w = (.5 + aW) * uAmp;
    vW = vec3(w, (aProv > .5 && aProv < 1.5) ? w : 0., aProv > 1.5 ? w : 0.);
  }`;
  const FS_SPLAT = `#version 300 es
  precision highp float; in vec3 vW; out vec4 o;
  void main(){ vec2 d = gl_PointCoord * 2. - 1.; float r2 = dot(d, d); if (r2 > 1.) discard; o = vec4(vW * exp(-4.5 * r2), 1.); }`;

  const VS_QUAD = `#version 300 es
  void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;
  const FS_SEA = `#version 300 es
  precision highp float;
  uniform sampler2D uField; uniform vec2 uRes, uCam; uniform float uZ, uT, uFmax, uStip, uDpr, uGrid, uLand;
  uniform vec3 cPaper, cInk, cHair, cShoal, cShoal2, cLand, cIsob;
  out vec4 o;
  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  void main(){
    vec2 sp = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
    vec2 w = uCam + (sp - uRes * .5) / uZ;
    vec2 uv = (w - ${WMIN.toFixed(2)}) / ${(WMAX - WMIN).toFixed(2)};
    vec4 F = texture(uField, uv);
    float v = log2(1. + 63. * F.r / uFmax);
    float q = (v - ${LV0.toFixed(3)}) / ${LVS.toFixed(3)};
    vec3 col = cPaper;
    // flat tints, as printed: the five-fathom shoal and the twenty
    if (q > 2.) col = mix(cPaper, cShoal2, .8);
    if (q > 4.) col = mix(cShoal2, cShoal, .75);
    float share = F.g / max(F.r, 1e-5);
    // where her own marks make the ground: land, buff, with an inked shore
    float lq = (q - 6.2) / max(fwidth(q), 1e-5), ls = (share - .4) / max(fwidth(share), 1e-5), ld = min(lq, ls);
    if (ld > 0.) col = mix(col, cLand, uLand);
    float shore = 1. - smoothstep(.6 * uDpr, 1.6 * uDpr, abs(ld));
    float fw = max(fwidth(v), 1e-5);
    // isobaths
    float k = floor(q + .5);
    if (k >= 0. && k < ${NLV}.) {
      float px = abs(q - k) * ${LVS.toFixed(3)} / fw;
      bool idx = (k == 1. || k == 3. || k == 5. || k == 7.);
      float lw = (idx ? .9 : .5) * uDpr;
      float a = 1. - smoothstep(lw * .5, lw * .5 + .9, px);
      col = mix(col, idx ? mix(cIsob, cInk, .45) : cIsob, a * (idx ? .8 : .75));
    }
    col = mix(col, cInk, shore * .85 * uLand);
    // hachures, hanging on the downhill side of the shoal contours
    float kn = ceil(q);
    if (kn >= 5. && kn < ${NLV}.) {
      float dpx = (kn - q) * ${LVS.toFixed(3)} / fw;
      float hl = (3.5 + (kn - 5.) * .9) * uDpr;
      if (dpx > .8 * uDpr && dpx < hl) {
        vec2 g = vec2(dFdx(v), dFdy(v)); vec2 t = normalize(vec2(-g.y, g.x) + 1e-6);
        float s = dot(gl_FragCoord.xy, t), sp2 = 2.6 * uDpr;
        float st = abs(fract(s / sp2) - .5) * sp2;
        float a = (1. - smoothstep(.28 * uDpr, .28 * uDpr + .8, st)) * (1. - dpx / hl);
        col = mix(col, cInk, a * .75);
      }
    }
    // graticule: small crosses where the minutes meet
    vec2 gp = w / uGrid; vec2 dp = (gp - floor(gp + .5)) * uGrid * uZ;
    float cr = 6. * uDpr;
    if ((abs(dp.x) < .5 * uDpr && abs(dp.y) < cr) || (abs(dp.y) < .5 * uDpr && abs(dp.x) < cr)) col = mix(col, cHair, .8);
    // the tidal stream: stipple in open water. Decoration — dots only, never a line.
    if (uStip > 0. && q < 3.2) {
      vec2 P = w * uZ / uDpr + vec2(uT * 4.1, sin(uT * .05) * 30. + uT * 1.3);
      vec2 c = floor(P / 7.), f = fract(P / 7.);
      float hsh = hash(c);
      if (hsh < .13) {
        vec2 dot = vec2(hash(c + 7.1), hash(c + 3.7)) * .7 + .15;
        float d = length(f - dot) * 7. * uDpr;
        float fade = smoothstep(3.2, 1.6, q) * smoothstep(-1.6, .2, q + 1.2);
        col = mix(col, cHair, (1. - smoothstep(.45 * uDpr, .45 * uDpr + .8, d)) * .75 * fade * uStip);
      }
    }
    o = vec4(col, 1.);
  }`;
  const VS_EDGE = `#version 300 es
  in vec2 aPos; in float aAlong; in float aConf; in float aProv; in float aYear;
  uniform vec2 uRes, uCam; uniform float uZ, uYear;
  out float vAlong; out float vConf; flat out int vProv;
  void main(){
    vec2 sp = (aPos - uCam) * uZ + uRes * .5;
    gl_Position = aYear > uYear ? vec4(3.,3.,3.,1.) : vec4(sp / uRes * 2. - 1., 0., 1.) * vec4(1., -1., 1., 1.);
    vAlong = aAlong; vConf = aConf; vProv = int(aProv + .5);
  }`;
  const FS_EDGE = `#version 300 es
  precision highp float;
  in float vAlong; in float vConf; flat in int vProv;
  uniform float uZ, uA, uDpr; uniform vec3 cInk, cGraph, cMag; out vec4 o;
  void main(){
    vec3 c = vProv == 0 ? cInk : vProv == 1 ? cGraph : cMag;
    float a = uA * (vProv == 0 ? .55 : vProv == 1 ? .7 : .95);
    if (vProv >= 2) {           // pecked: the gaps widen as the light's confidence falls
      float per = (7. + (1. - vConf) * 22.) * uDpr;
      if (mod(vAlong * uZ, per) > 4.5 * uDpr) discard;
    }
    o = vec4(c * a, a);
  }`;
  const VS_DOT = `#version 300 es
  in vec2 aPos; in float aW; in float aProv; in float aYear; in float aType; in float aReal;
  uniform vec2 uRes, uCam; uniform float uZ, uYear, uDpr, uScale, uNight; uniform vec3 uLit;
  flat out int vProv; flat out int vType; flat out int vReal; out float vLit;
  void main(){
    vec2 sp = (aPos - uCam) * uZ + uRes * .5;
    gl_Position = aYear > uYear ? vec4(3.,3.,3.,1.) : vec4(sp / uRes * 2. - 1., 0., 1.) * vec4(1., -1., 1., 1.);
    gl_PointSize = (1.6 + aW * 2.6) * uDpr * uScale + (aType == 9. ? 5. * uDpr : 0.) + (aReal < .5 ? 1.2 * uDpr : 0.);
    vProv = int(aProv + .5); vType = int(aType + .5); vReal = int(aReal + .5);
    // at night the lights show their characters: an agent's sounding flashes with its light
    vLit = 1.;
    if (uNight > .5 && vProv >= 2) { float l = vProv == 2 ? uLit.x : vProv == 3 ? uLit.y : uLit.z; vLit = l; gl_PointSize *= 1. + l * 1.6; }
  }`;
  const FS_DOT = `#version 300 es
  precision highp float; flat in int vProv; flat in int vType; flat in int vReal; in float vLit;
  uniform float uA, uNight; uniform vec3 cInk, cGraph, cMag, cPaper, cLight; out vec4 o;
  void main(){
    vec2 d = gl_PointCoord * 2. - 1.; float r = length(d);
    vec3 c = vProv == 0 ? cInk : vProv == 1 ? cGraph : cMag;
    float a;
    if (vType == 9) a = smoothstep(1., .82, r) * (1. - smoothstep(.55, .72, r)) + (1. - smoothstep(.12, .25, r)); // a fix
    else if (vReal == 0) a = (1. - smoothstep(.72, 1., r)) * smoothstep(.34, .56, r) * .85; // grown: a hollow mark
    else a = 1. - smoothstep(.62, 1., r);                                                    // taken: solid
    if (uNight > .5 && vProv >= 2) {
      if (vLit > .5) { float g = exp(-r * r * 3.2); c = mix(cMag, cLight, .45); a = max(a, g * .85); }
      else a *= .35;
    }
    if (a < .01) discard;
    o = vec4(c * a * uA, a * uA);
  }`;

  function prog(vs, fs) {
    const mk = (t, src) => { const sh = gl.createShader(t); gl.shaderSource(sh, src); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  // a vao from {name: [Float32Array, size]}
  function vao(p, attrs) {
    const v = gl.createVertexArray(); gl.bindVertexArray(v);
    for (const k in attrs) {
      const loc = gl.getAttribLocation(p.p, k); if (loc < 0) continue;
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, attrs[k][0], attrs[k][2] || gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, attrs[k][1], gl.FLOAT, false, 0, 0);
      v[k] = b;
    }
    gl.bindVertexArray(null); return v;
  }

  function initGL() {
    gl = cv.getContext('webgl2', { antialias: true, premultipliedAlpha: true, alpha: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 unavailable');
    gl.getExtension('EXT_color_buffer_float'); gl.getExtension('EXT_float_blend');
    progs.splat = prog(VS_SPLAT, FS_SPLAT); progs.sea = prog(VS_QUAD, FS_SEA); progs.edge = prog(VS_EDGE, FS_EDGE); progs.dot = prog(VS_DOT, FS_DOT);
    const n = G.nodes.length, pos = new Float32Array(n * 2), wt = new Float32Array(n), yr = new Float32Array(n), pv = new Float32Array(n), ty = new Float32Array(n), rl = new Float32Array(n);
    G.nodes.forEach((d, i) => { pos[i * 2] = d.x; pos[i * 2 + 1] = d.y; wt[i] = d.weight; yr[i] = d.year; pv[i] = PROVS.indexOf(d.provenance); ty[i] = G.types.indexOf(d.type); rl[i] = isReal(d) ? 1 : 0; });
    bufs.splat = vao(progs.splat, { aPos: [pos, 2], aW: [wt, 1], aYear: [yr, 1], aProv: [pv, 1] });
    bufs.dot = vao(progs.dot, { aPos: [pos, 2], aW: [wt, 1], aYear: [yr, 1], aProv: [pv, 1], aType: [ty, 1], aReal: [rl, 1] });
    // near: only the lines whose two ends are both in view (rebuilt as the camera settles)
    const ed = edgeArrays([]); ed.aPos[2] = ed.aAlong[2] = ed.aConf[2] = ed.aProv[2] = ed.aYear[2] = gl.DYNAMIC_DRAW;
    bufs.edge = vao(progs.edge, ed); bufs.edgeN = 0;
    const hi = edgeArrays([]); hi.aPos[2] = hi.aAlong[2] = hi.aConf[2] = hi.aProv[2] = hi.aYear[2] = gl.DYNAMIC_DRAW;
    bufs.hi = vao(progs.edge, hi);
    // the field: RGBA16F, linear
    fieldTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, fieldTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, TEX, TEX, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fieldTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  function edgeArrays(list) {
    const m = list.length, pos = new Float32Array(m * 4), al = new Float32Array(m * 2), cf = new Float32Array(m * 2), pv = new Float32Array(m * 2), yr = new Float32Array(m * 2);
    list.forEach((ei, k) => {
      const e = G.edges[ei], a = G.nodes[e.source], b = G.nodes[e.target];
      pos.set([a.x, a.y, b.x, b.y], k * 4); al[k * 2 + 1] = Math.hypot(b.x - a.x, b.y - a.y);
      cf[k * 2] = cf[k * 2 + 1] = e.confidence; pv[k * 2] = pv[k * 2 + 1] = PROVS.indexOf(e.provenance);
      yr[k * 2] = yr[k * 2 + 1] = Math.max(a.year, b.year);
    });
    return { aPos: [pos, 2], aAlong: [al, 1], aConf: [cf, 1], aProv: [pv, 1], aYear: [yr, 1], n: m * 2 };
  }
  // the lines of one sounding, strongest first: weight × confidence, then the weight of the other end
  function linesOf(i) {
    const out = [];
    for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) { const e = G.edges[T.adjEdges[k]], j = T.adjNeighbors[k], o = G.nodes[j]; if (o.year > year) continue; out.push({ e, j, s: e.weight * e.confidence + o.weight * .6 + (isReal(o) ? .3 : 0) }); }
    return out.sort((a, b) => b.s - a.s);
  }
  // a hub is never a sunburst: at most forty lines are ruled, the rest are listed by kind
  const CAP = 40;
  function setHighlight() {
    // chosen round the kinds, strongest first within each, so a hub shows every kind of line it has
    const all = sel >= 0 ? linesOf(sel) : [], by = new Map(); all.forEach(x => { if (!by.has(x.e.kind)) by.set(x.e.kind, []); by.get(x.e.kind).push(x); });
    selEdges = []; const qs = [...by.values()]; for (let r = 0; selEdges.length < Math.min(CAP, all.length); r++) qs.forEach(q => { if (q[r] && selEdges.length < CAP) selEdges.push(q[r]); });
    const chosen = new Set(selEdges); selMore = all.filter(x => !chosen.has(x));
    hovEdges = hover >= 0 && hover !== sel ? linesOf(hover).slice(0, CAP) : [];
  }
  // near: rebuild the buffer of lines whose two ends are both in view
  let realA = null;
  function visEdges(force) {
    if (!realA) { realA = new Uint8Array(G.nodes.length); G.nodes.forEach((d, i) => realA[i] = isReal(d) ? 1 : 0); }
    const ne = lvNear(); if (ne <= 0) { bufs.edgeN = 0; return; }
    const [wx0, wy0] = toW(0, 0), [wx1, wy1] = toW(W, H);
    const key = [wx0, wy0, wx1, wy1].map(v => v.toFixed(3)).join() + year;
    if (!force && key === visKey) return; visKey = key;
    const inV = new Uint8Array(G.nodes.length), ids = [];
    const i0 = Math.max(0, Math.floor((wx0 - WMIN) / (WMAX - WMIN) * GN)), i1 = Math.min(GN - 1, Math.floor((wx1 - WMIN) / (WMAX - WMIN) * GN));
    const j0 = Math.max(0, Math.floor((wy0 - WMIN) / (WMAX - WMIN) * GN)), j1 = Math.min(GN - 1, Math.floor((wy1 - WMIN) / (WMAX - WMIN) * GN));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const n of grid[j * GN + i]) { const d = G.nodes[n]; if (d.year <= year && d.x >= wx0 && d.x <= wx1 && d.y >= wy0 && d.y <= wy1) { inV[n] = 1; ids.push(n); } }
    const list = [];
    for (const n of ids) for (let k = T.adjOffsets[n]; k < T.adjOffsets[n + 1]; k++) { const m = T.adjNeighbors[k]; if (m > n && inV[m] && realA[m] && realA[n]) list.push(T.adjEdges[k]); }
    list.sort((a, b) => G.edges[b].weight * G.edges[b].confidence - G.edges[a].weight * G.edges[a].confidence);
    const ed = edgeArrays(list.slice(0, 240));
    for (const k of ['aPos', 'aAlong', 'aConf', 'aProv', 'aYear']) { gl.bindBuffer(gl.ARRAY_BUFFER, bufs.edge[k]); gl.bufferData(gl.ARRAY_BUFFER, ed[k][0], gl.DYNAMIC_DRAW); }
    bufs.edgeN = ed.n;
  }

  const rgb = name => { const c = FS.css(name), m = c.match(/^#([0-9a-f]{6})$/i); const n = m ? parseInt(m[1], 16) : 0; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  let C = {};
  function colors() { C = { paper: rgb('--paper'), ink: rgb('--ink'), hair: rgb('--hair'), cap: rgb('--cap'), shoal: rgb('--shoal'), shoal2: rgb('--shoal-2'), land: rgb('--land'), graph: rgb('--graphite'), mag: rgb('--magenta'), isob: rgb('--isob'), light: rgb('--light') }; night = document.documentElement.dataset.cond === 'night'; dirty = true; }
  let night = false;

  function splat() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, TEX, TEX);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    const p = progs.splat; gl.useProgram(p.p);
    gl.uniform1f(p.u.uYear, year); gl.bindVertexArray(bufs.splat);
    gl.uniform1f(p.u.uSize, SIG / (WMAX - WMIN) * TEX * 6); gl.uniform1f(p.u.uAmp, 1); gl.drawArrays(gl.POINTS, 0, G.nodes.length);
    gl.uniform1f(p.u.uSize, Math.min(1000, SIG2 / (WMAX - WMIN) * TEX * 6)); gl.uniform1f(p.u.uAmp, AMP2); gl.drawArrays(gl.POINTS, 0, G.nodes.length);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); needSplat = false;
  }

  // ── camera & levels ───────────────────────────────────────────────────────
  const zr = () => cam.z / z0;                         // 1 = the whole chart
  const lvMid = () => E.clamp((zr() - 1.7) / 1.1, 0, 1);  // soundings become numerals
  const lvNear = () => E.clamp((zr() - 6.5) / 5, 0, 1);  // every edge, names
  const lvFar = () => E.clamp(1 - (zr() - 1.15) / .75, 0, 1); // banks and swells
  const toS = (x, y) => [(x - cam.x) * cam.z + W / 2, (y - cam.y) * cam.z + H / 2];
  const toW = (sx, sy) => [cam.x + (sx - W / 2) / cam.z, cam.y + (sy - H / 2) / cam.z];
  const lvl = () => zr() < 1.7 ? 'banks and swells' : zr() < 6.5 ? 'soundings' : 'every line';
  // the far view fits the land to the free water: not under the cartouche, the survey or the scale
  let home = { x: -0.02, y: 0.03 };
  function fit() {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    clusterInfo.forEach(k => { if (!k.n) return; const r = k.r * 1.55; x0 = Math.min(x0, k.x - r); x1 = Math.max(x1, k.x + r); y0 = Math.min(y0, k.y - r); y1 = Math.max(y1, k.y + r); });
    if (!(x1 > x0)) { z0 = Math.min(W / 2.3, H / 2.12); return; }
    const rr = root.getBoundingClientRect(), hud = !document.body.classList.contains('hud0') && !amb;
    const R = e => { if (!hud || !e || e.hidden) return null; const b = e.getBoundingClientRect(); return b.width ? { l: b.left - rr.left, r: b.right - rr.left, t: b.top - rr.top, b: b.bottom - rr.top } : null; };
    const c = R(cart), sv = R(survEl), sc = R(scaleEl);
    const L = c ? c.r + 18 : 18, T = 18, Rt = W - 18, B = H - 18 - Math.max(sv ? H - sv.t : 0, sc ? H - sc.t : 0, 0);
    const fw = Math.max(200, Rt - L), fh = Math.max(200, B - T);
    z0 = Math.min(fw / (x1 - x0), fh / (y1 - y0));
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    home = { x: cx - ((L + Rt) / 2 - W / 2) / z0, y: cy - ((T + B) / 2 - H / 2) / z0 };
  }
  function flyTo(x, y, z, ms) { fly = { x0: cam.x, y0: cam.y, z0: cam.z, x, y, z, t: performance.now(), ms: ms || 1400 }; cam.vx = cam.vy = 0; }

  // ── the frame ─────────────────────────────────────────────────────────────
  function resize() {
    const r = root.getBoundingClientRect(); if (!r.width) return;
    dpr = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); ov.width = cv.width; ov.height = cv.height;
    const was = z0; fit(); if (was) { cam.z *= z0 / was; cam.tz = cam.z; }
    dirty = true;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (!root || !root.parentElement.classList || !root.closest('.view').classList.contains('on')) return;
    if (!W) { resize(); if (!W) return; }
    // camera
    if (fly) {
      const t = E.clamp((now - fly.t) / fly.ms, 0, 1), e = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      // zoom out then in, as one would over a paper chart
      const lz = Math.log(fly.z0) + (Math.log(fly.z) - Math.log(fly.z0)) * e - (fly.dive || fly.pull ? 0 : Math.sin(Math.PI * t) * Math.min(.9, Math.hypot(fly.x - fly.x0, fly.y - fly.y0) * 1.2));
      cam.z = Math.exp(lz); cam.x = fly.x0 + (fly.x - fly.x0) * e; cam.y = fly.y0 + (fly.y - fly.y0) * e;
      if (t >= 1) { fly = null; cam.tz = cam.z; if (amb) amb.leg = now; if (cut) landCut(now); }
      dirty = true;
    } else if (Math.abs(cam.vx) + Math.abs(cam.vy) > 1e-6) {
      cam.x += cam.vx; cam.y += cam.vy; cam.vx *= .9; cam.vy *= .9; if (Math.abs(cam.vx) + Math.abs(cam.vy) < 1e-6) cam.vx = cam.vy = 0; dirty = true;
    } else if (Math.abs(cam.tz - cam.z) > cam.z * 1e-4) {
      const [wx, wy] = toW(zoomAt[0], zoomAt[1]); cam.z += (cam.tz - cam.z) * .2; const [wx2, wy2] = toW(zoomAt[0], zoomAt[1]); cam.x += wx - wx2; cam.y += wy - wy2; dirty = true;
    }
    if (amb) ambientStep(now);
    if (fall && !fly) { const id = fall; fall = null; FS.arrival = 'fall'; FS.course(id); root.classList.remove('falling'); return; }
    if (needSplat) splat();
    if (now - visT > 110 && !fly) { visT = now; visEdges(); }
    draw(now);
    if (dirty) { overlay(); dirty = false; if (!amb) borderSoon(); }
  }

  function draw(now) {
    gl.viewport(0, 0, cv.width, cv.height);
    gl.disable(gl.BLEND);
    const tt = (now - t0) / 1000;
    let p = progs.sea; gl.useProgram(p.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fieldTex); gl.uniform1i(p.u.uField, 0);
    gl.uniform2f(p.u.uRes, cv.width, cv.height); gl.uniform2f(p.u.uCam, cam.x, cam.y); gl.uniform1f(p.u.uZ, cam.z * dpr);
    gl.uniform1f(p.u.uT, tt); gl.uniform1f(p.u.uFmax, fmax); gl.uniform1f(p.u.uStip, tide ? 1 : 0); gl.uniform1f(p.u.uDpr, dpr);
    gl.uniform1f(p.u.uGrid, gridStep()); gl.uniform1f(p.u.uLand, 1);
    gl.uniform3fv(p.u.cPaper, C.paper); gl.uniform3fv(p.u.cInk, C.ink); gl.uniform3fv(p.u.cHair, C.hair); gl.uniform3fv(p.u.cShoal, C.shoal); gl.uniform3fv(p.u.cShoal2, C.shoal2); gl.uniform3fv(p.u.cLand, C.land); gl.uniform3fv(p.u.cIsob, C.isob);
    gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // edges: all of them at near scale; those of the thing under the cursor from mid scale
    p = progs.edge; gl.useProgram(p.p);
    gl.uniform2f(p.u.uRes, cv.width, cv.height); gl.uniform2f(p.u.uCam, cam.x, cam.y); gl.uniform1f(p.u.uZ, cam.z * dpr); gl.uniform1f(p.u.uYear, year); gl.uniform1f(p.u.uDpr, dpr);
    gl.uniform3fv(p.u.cInk, C.ink); gl.uniform3fv(p.u.cGraph, C.graph); gl.uniform3fv(p.u.cMag, C.mag);
    const ne = lvNear();
    if (ne > 0 && bufs.edgeN) { gl.uniform1f(p.u.uA, ne * (sel >= 0 ? .18 : .5)); gl.bindVertexArray(bufs.edge); gl.drawArrays(gl.LINES, 0, bufs.edgeN); }
    // soundings' positions
    p = progs.dot; gl.useProgram(p.p);
    gl.uniform2f(p.u.uRes, cv.width, cv.height); gl.uniform2f(p.u.uCam, cam.x, cam.y); gl.uniform1f(p.u.uZ, cam.z * dpr); gl.uniform1f(p.u.uYear, year); gl.uniform1f(p.u.uDpr, dpr);
    gl.uniform1f(p.u.uScale, E.clamp(.55 + zr() * .14, .55, 1.4));
    gl.uniform1f(p.u.uA, .62 + zr() * .08 - lvMid() * .5);
    gl.uniform3fv(p.u.cInk, C.ink); gl.uniform3fv(p.u.cGraph, C.graph); gl.uniform3fv(p.u.cMag, C.mag); gl.uniform3fv(p.u.cPaper, C.paper); gl.uniform3fv(p.u.cLight, C.light);
    const ts = (now - t0) / 1000; gl.uniform1f(p.u.uNight, night ? 1 : 0); gl.uniform3f(p.u.uLit, E.lit('claude', ts) ? 1 : 0, E.lit('codex', ts) ? 1 : 0, E.lit('antigravity', ts) ? 1 : 0);
    gl.bindVertexArray(bufs.dot); gl.drawArrays(gl.POINTS, 0, G.nodes.length);
    gl.bindVertexArray(null);
  }
  function gridStep() { // world units between graticule lines; one world unit = 60′
    const target = 170 / cam.z, mins = [.25, .5, 1, 2, 5, 10, 15, 30, 60].map(m => m / 60);
    return mins.find(m => m >= target) || 1;
  }

  // ── the overlay: names, numerals, swells, labels of the isobaths ──────────
  const css = n => `rgb(${C[n].map(v => Math.round(v * 255)).join(',')})`;
  const cssA = (n, a) => `rgba(${C[n].map(v => Math.round(v * 255)).join(',')},${a})`;
  function overlay() {
    const c = ctx; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const mid = lvMid(), near = lvNear(), far = lvFar();
    const [wx0, wy0] = toW(-40, -40), [wx1, wy1] = toW(W + 40, H + 40);
    // swells — ribs between banks (stick-chart): each is real, the sum of the edges between two banks
    // between far and near: bundles, one per pair of banks, as thick as the lines they carry
    const bund = E.clamp((zr() - 1.4) / .6, 0, 1) * (1 - near);
    if (bund > .02) {
      c.save(); c.lineCap = 'round';
      const inView = k => { const [x, y] = toS(k.x, k.y), R = k.r * cam.z; return x > -R && x < W + R && y > -R && y < H + R; };
      const cand = pairs.filter(r => r.n >= 3 && (inView(clusterInfo[r.a]) || inView(clusterInfo[r.b]))).slice(0, 28);
      cand.forEach(r => {
        const a = clusterInfo[r.a], b = clusterInfo[r.b], both = inView(a) && inView(b);
        const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, ua = Math.min(.45, a.r * .55 / L), ub = Math.min(.45, b.r * .55 / L);
        const hot = hoverBank === r.a || hoverBank === r.b;
        c.lineWidth = .6 + Math.sqrt(r.n) * .42; c.strokeStyle = r.agent ? cssA('mag', .6) : cssA('graph', .5); c.setLineDash(r.agent ? [5, 3 + (1 - r.conf) * 10] : []);
        c.globalAlpha = bund * (hot ? .95 : .6);
        if (both) {
          const [ax, ay] = toS(a.x + (b.x - a.x) * ua, a.y + (b.y - a.y) * ua), [bx, by] = toS(b.x - (b.x - a.x) * ub, b.y - (b.y - a.y) * ub);
          const mx = (ax + bx) / 2, my = (ay + by) / 2, dx = bx - ax, dy = by - ay, qx = mx - dy * r.bow * .6, qy = my + dx * r.bow * .6;
          c.beginPath(); c.moveTo(ax, ay); c.quadraticCurveTo(qx, qy, bx, by); c.stroke();
          if (Math.hypot(dx, dy) > 140) { const tx = .25 * ax + .5 * qx + .25 * bx, ty = .25 * ay + .5 * qy + .25 * by;
            c.setLineDash([]); c.font = 'italic 12px "Old Standard TT"'; c.textAlign = 'center'; c.lineWidth = 3; c.strokeStyle = css('paper'); c.strokeText(r.n, tx, ty + 4); c.fillStyle = r.agent ? css('mag') : css('graph'); c.fillText(r.n, tx, ty + 4); }
        } else {
          // the other bank is off the sheet: a stub leaves this one toward it, lettered with where it goes
          const [h, o] = inView(a) ? [a, b] : [b, a], u = Math.min(.45, h.r * .9 / L);
          const [sx, sy] = toS(h.x + (o.x - h.x) * u, h.y + (o.y - h.y) * u), ang = Math.atan2(o.y - h.y, o.x - h.x), len = 46 + Math.sqrt(r.n) * 4;
          const ex = sx + Math.cos(ang) * len, ey = sy + Math.sin(ang) * len;
          c.beginPath(); c.moveTo(sx, sy); c.lineTo(ex, ey); c.stroke(); c.setLineDash([]);
          c.beginPath(); c.moveTo(ex + Math.cos(ang + 2.6) * 6, ey + Math.sin(ang + 2.6) * 6); c.lineTo(ex, ey); c.lineTo(ex + Math.cos(ang - 2.6) * 6, ey + Math.sin(ang - 2.6) * 6); c.lineWidth = 1; c.stroke();
          if (ex > 20 && ex < W - 20 && ey > 20 && ey < H - 20) { c.font = 'italic 12px "Old Standard TT"'; c.textAlign = Math.cos(ang) >= 0 ? 'left' : 'right';
            const t = `${o.c.name.replace(/^The /, '')} ${r.n}`; c.lineWidth = 3; c.strokeStyle = css('paper'); const tx = ex + Math.cos(ang) * 6, ty = ey + Math.sin(ang) * 6 + 4; c.strokeText(t, tx, ty); c.fillStyle = r.agent ? css('mag') : css('graph'); c.fillText(t, tx, ty); }
        }
      });
      c.restore();
    }
    if (far > .02) {
      c.save(); c.globalAlpha = far;
      const sw = ribs.slice(); if (hoverBank >= 0) pairs.forEach(r => { if ((r.a === hoverBank || r.b === hoverBank) && !sw.includes(r)) sw.push(r); });
      sw.forEach(r => {
        const a = clusterInfo[r.a], b = clusterInfo[r.b];
        // a rib runs from the edge of one bank to the edge of the other
        const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, ua = Math.min(.45, a.r * .8 / L), ub = Math.min(.45, b.r * .8 / L);
        const [ax, ay] = toS(a.x + (b.x - a.x) * ua, a.y + (b.y - a.y) * ua), [bx, by] = toS(b.x - (b.x - a.x) * ub, b.y - (b.y - a.y) * ub), mx = (ax + bx) / 2, my = (ay + by) / 2, dx = bx - ax, dy = by - ay;
        const qx = mx - dy * r.bow, qy = my + dx * r.bow;
        c.beginPath(); c.moveTo(ax, ay); c.quadraticCurveTo(qx, qy, bx, by);
        c.lineWidth = .5 + Math.log2(r.n) * .26;
        if (r.agent) { c.strokeStyle = css('mag'); const g = 4 + (1 - r.conf) * 14; c.setLineDash([4.5, g]); }
        else { c.strokeStyle = css('graph'); c.setLineDash([]); }
        c.stroke();
        // its weight, lettered at the crest
        const tx = .25 * ax + .5 * qx + .25 * bx, ty = .25 * ay + .5 * qy + .25 * by;
        c.setLineDash([]); c.font = 'italic 12px "Old Standard TT"'; c.textAlign = 'center';
        c.lineWidth = 3; c.strokeStyle = css('paper'); c.strokeText(r.n, tx, ty + 3); c.fillStyle = r.agent ? css('mag') : css('graph'); c.fillText(r.n, tx, ty + 3);
      });
      c.restore();
    }
    // isobath labels: along one bearing from each bank, where the line is crossed
    const lab = [];
    if (zr() > 1.3) {
      c.save(); c.font = 'italic 11px "Old Standard TT"'; c.fillStyle = css('hair'); c.textAlign = 'center';
      clusterInfo.forEach((k, ci) => {
        if (k.x < wx0 || k.x > wx1 || k.y < wy0 || k.y > wy1) return;
        const brg = 135 + (ci * 47) % 90, rad = brg * Math.PI / 180, ux = Math.sin(rad), uy = -Math.cos(rad);
        let prev = vAt(k.x, k.y), lastS = null;
        for (let s = .002; s < .5; s += .002) {
          const x = k.x + ux * s, y = k.y + uy * s, v = vAt(x, y);
          for (let L = 0; L < NLV; L++) { const lv = LV0 + L * LVS; if (prev >= lv && v < lv && INDEX.has(L)) {
            const [sx, sy] = toS(x, y); if (lastS && Math.hypot(sx - lastS[0], sy - lastS[1]) < 26) continue; lastS = [sx, sy];
            c.save(); c.translate(sx, sy); c.rotate(brg > 90 && brg < 270 ? rad + Math.PI : rad); c.fillStyle = css('paper'); c.fillRect(-9, -6, 18, 11); c.fillStyle = css('isob'); c.fillText(DEPTHS[L], 0, 3); c.restore();
          } }
          prev = v;
        }
      });
      c.restore();
    }
    // bank names on curves (names of water slope)
    if (far > .02 || zr() < 4) {
      const held = sel >= 0 ? G.nodes[sel].cluster : -1;
      clusterInfo.forEach((k, ki) => {
        const R = k.r * cam.z * 1.02; if (R < 34) return;
        const [cx, cy] = toS(k.x, k.y); if (cx < -R || cx > W + R || cy < -R || cy > H + R) return;
        const fs = E.clamp(R / 11, 9.5, 17), name = k.c.name.toUpperCase();
        c.save(); c.globalAlpha = E.clamp(1.25 - zr() / 3.2, 0, 1); c.font = `italic ${fs}px "Old Standard TT"`; c.fillStyle = css('ink');
        const sp = fs * .32, ws = [...name].map(ch => c.measureText(ch).width + sp), tot = ws.reduce((a, b) => a + b, 0) - sp;
        const span = tot / R; let a = -span / 2;
        [...name].forEach((ch, i) => {
          const th = a + ws[i] / 2 / R;
          c.save(); c.translate(cx + Math.sin(th) * R, cy - Math.cos(th) * R); c.rotate(th); c.textAlign = 'center';
          c.lineWidth = 3; c.strokeStyle = css('paper'); c.strokeText(ch, 0, 0); c.fillText(ch, 0, 0); c.restore();
          a += ws[i] / R;
        });
        // the bank's figures under its name, once there is room
        // its figures only for the bank that is held (hovered, or holding the selection), set to be read
        if (R > 60 && (ki === hoverBank || k.c.index === held)) {
          c.font = `italic 13px "Old Standard TT"`; c.textAlign = 'center'; c.lineWidth = 4; c.lineJoin = 'round'; c.strokeStyle = css('paper'); c.fillStyle = css('ink');
          const t = `${k.n} soundings · least depth ${k.least}`; c.strokeText(t, cx, cy - R + fs + 16); c.fillText(t, cx, cy - R + fs + 16);
        }
        c.restore();
      });
    }
    // soundings as numerals (mid) and names (near)
    if (mid > 0.02) {
      const ids = [];
      const i0 = Math.max(0, Math.floor((wx0 - WMIN) / (WMAX - WMIN) * GN)), i1 = Math.min(GN - 1, Math.floor((wx1 - WMIN) / (WMAX - WMIN) * GN));
      const j0 = Math.max(0, Math.floor((wy0 - WMIN) / (WMAX - WMIN) * GN)), j1 = Math.min(GN - 1, Math.floor((wy1 - WMIN) / (WMAX - WMIN) * GN));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const n of grid[j * GN + i]) if (G.nodes[n].year <= year) ids.push(n);
      ids.sort((a, b) => G.nodes[b].weight - G.nodes[a].weight);
      const occ = new Set(), oc = 9, free = (x0, y0, x1, y1, mark) => {
        for (let y = Math.floor(y0 / oc); y <= Math.floor(y1 / oc); y++) for (let x = Math.floor(x0 / oc); x <= Math.floor(x1 / oc); x++) if (occ.has(x * 4096 + y)) return false;
        if (mark) for (let y = Math.floor(y0 / oc); y <= Math.floor(y1 / oc); y++) for (let x = Math.floor(x0 / oc); x <= Math.floor(x1 / oc); x++) occ.add(x * 4096 + y);
        return true;
      };
      let drawn = 0;
      c.save(); c.globalAlpha = mid; c.textAlign = 'center'; c.textBaseline = 'middle';
      for (const n of ids) {
        if (drawn > 1600) break;
        const d = G.nodes[n], [sx, sy] = toS(d.x, d.y);
        if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
        const age = 2026 - d.year, txt = String(age), fs = 9.5 + d.weight * 4.5;
        const pv = d.provenance, agent = pv !== 'book' && pv !== 'human';
        c.font = `${pv === 'book' ? '' : 'italic '}${fs}px "Old Standard TT"`;
        const tw = c.measureText(txt).width;
        if (!free(sx - tw / 2 - 1, sy - fs / 2, sx + tw / 2 + 1, sy + fs / 2, true)) continue;
        c.fillStyle = agent ? css('mag') : pv === 'human' ? css('graph') : css('ink');
        if (isReal(d)) c.fillText(txt, sx, sy);
        else { c.save(); c.globalAlpha = mid * .55; c.fillText(txt, sx, sy); c.restore(); }   // grown: printed in a half screen
        drawn++;
        // names, near
        const want = near > .02 ? (d.weight > .55 - near * .5) : (d.weight > .8 && mid > .6);
        if (want || n === hover || n === sel) {
          const f = labelFont(d, 10.5 + d.weight * 2.5); c.font = f.font;
          const nm = d.label.length > 54 ? d.label.slice(0, 52) + '…' : d.label, nw = c.measureText(nm).width;
          const lx = sx + tw / 2 + 4;
          if (n === hover || n === sel || free(lx, sy - 6, lx + nw, sy + 6, true)) {
            c.save(); c.globalAlpha = n === hover || n === sel ? 1 : mid * Math.max(near, .8); c.textAlign = 'left';
            c.lineWidth = 3.2; c.strokeStyle = css('paper'); c.lineJoin = 'round'; c.strokeText(nm, lx, sy + .5); c.fillStyle = f.col; c.fillText(nm, lx, sy + .5); c.restore();
          }
        }
      }
      c.restore();
    }
    // a passage arriving: a ring is ruled round its sounding
    if (ring) {
      const d = G.nodes[ring.n], [sx, sy] = toS(d.x, d.y), t = E.clamp((performance.now() - ring.t) / 520, 0, 1);
      c.beginPath(); c.arc(sx, sy, 15, -Math.PI / 2, -Math.PI / 2 + t * Math.PI * 2); c.lineWidth = 1; c.strokeStyle = css('graph'); c.setLineDash([]); c.stroke();
      if (t < 1) dirty = true;
    }
    // a selection: the rest of the chart goes back to thirty per cent; forty lines are ruled, by kind
    if (sel >= 0) { c.fillStyle = cssA('paper', .66); c.fillRect(0, 0, W, H); }
    const rule = (from, list, strong) => {
      const d = G.nodes[from], [sx, sy] = toS(d.x, d.y);
      list.forEach(({ e, j }) => {
        const o = G.nodes[j], [ox, oy] = toS(o.x, o.y), ag = e.provenance !== 'book' && e.provenance !== 'human';
        c.beginPath(); c.moveTo(sx, sy); c.lineTo(ox, oy);
        c.strokeStyle = ag ? css('mag') : e.provenance === 'human' ? css('graph') : css('ink');
        c.lineWidth = (strong ? 1.1 : .8) * (e.kind === 'contains' || e.kind === 'wrote' ? 1.3 : 1);
        c.globalAlpha = strong ? .9 : .55;
        c.setLineDash(ag ? [4.5, 2 + (1 - e.confidence) * 12] : KINDLINE[e.kind] || []); c.stroke();
        c.setLineDash([]); c.globalAlpha = 1;
        c.beginPath(); if (isReal(o)) c.arc(ox, oy, 2.2, 0, Math.PI * 2); else c.arc(ox, oy, 2.4, 0, Math.PI * 2);
        if (isReal(o)) { c.fillStyle = c.strokeStyle; c.fill(); } else { c.lineWidth = .9; c.stroke(); }
      });
    };
    if (hover >= 0 && hover !== sel && zr() > 1.4) rule(hover, hovEdges, false);
    if (sel >= 0) {
      rule(sel, selEdges, true);
      // names of the strongest dozen
      const d0 = G.nodes[sel]; c.save(); c.textAlign = 'left';
      selEdges.slice(0, 12).forEach(({ j }) => { const o = G.nodes[j], [ox, oy] = toS(o.x, o.y), f = labelFont(o, 12.5), nm = o.label.length > 40 ? o.label.slice(0, 38) + '…' : o.label;
        c.font = f.font; c.globalAlpha = isReal(o) ? 1 : .6; c.lineWidth = 3.2; c.strokeStyle = css('paper'); c.lineJoin = 'round'; c.strokeText(nm, ox + 6, oy + 4); c.fillStyle = f.col; c.fillText(nm, ox + 6, oy + 4); });
      c.restore();
    }
    // the thing under the cursor / the thing selected: a fix ring
    [sel, hover].forEach((n, k) => {
      if (n < 0) return; const d = G.nodes[n], [sx, sy] = toS(d.x, d.y);
      c.beginPath(); c.arc(sx, sy, 7.5, 0, Math.PI * 2); c.lineWidth = 1; c.strokeStyle = css('graph'); c.setLineDash([]); c.stroke();
      c.beginPath(); c.arc(sx, sy, 1.2, 0, Math.PI * 2); c.fillStyle = css('graph'); c.fill();
      if (!isReal(d)) { c.beginPath(); c.arc(sx, sy, 11, 0, Math.PI * 2); c.setLineDash([1.5, 2.5]); c.lineWidth = .8; c.stroke(); c.setLineDash([]); }
      if ((k === 1 && mid < .5) || k === 0) { const f = labelFont(d, 13); c.font = f.font; c.textAlign = 'left'; c.lineWidth = 3.4; c.strokeStyle = css('paper'); c.strokeText(d.label, sx + 12, sy + 4); c.fillStyle = f.col; c.fillText(d.label, sx + 12, sy + 4); }
    });
    scaleBar();
  }
  function labelFont(d, fs) {
    switch (d.provenance) {
      case 'book': return { font: `${d.type === 'motif' ? 'italic ' : ''}${fs}px "STIX Two Text"`, col: css('ink') };
      case 'human': return { font: `italic ${fs + .5}px "Alegreya"`, col: css('graph') };
      case 'claude': return { font: `${fs - .5}px "IBM Plex Sans"`, col: css('mag') };
      case 'codex': return { font: `${fs - 1.5}px "Commit Mono"`, col: css('mag') };
      default: return { font: `${fs - .5}px "Bricolage Grotesque"`, col: css('mag') };
    }
  }
  // a scale of minutes, as engraved under a chart title
  function scaleBar() {
    let st = gridStep(); if (st * cam.z > 160) st /= 2; const px = st * cam.z, mins = st * 60;
    const lbl = mins >= 1 ? `${mins}′` : `${Math.round(mins * 60)}″`;
    scaleEl.innerHTML = `<svg width="${Math.round(px * 2) + 2}" height="9"><rect x=".5" y="2.5" width="${px}" height="3" class="sb-f"/><rect x="${px + .5}" y="2.5" width="${px}" height="3" class="sb-o"/></svg>` +
      `<div class="sb-l"><span>0</span><span>${lbl}</span><span>${mins >= 1 ? 2 * mins + '′' : Math.round(2 * mins * 60) + '″'}</span></div>` +
      `<div class="ital">Natural scale 1 : ${Math.round(z0 / cam.z * 5e5).toLocaleString('en-GB')} · ${lvl()}</div>`;
  }

  // ── the neat line graduates the camera ────────────────────────────────────
  let borderPending = false;
  function borderSoon() { if (borderPending) return; borderPending = true; requestAnimationFrame(() => { borderPending = false; if (FS.cur === view) FS.border(); document.getElementById('mg-pos').innerHTML = view.pos(); }); }
  const fmtMin = (w, dp) => { const m = w * 60, s = m < -1e-9 ? '−' : '', a = Math.abs(m), d = Math.floor(a / 60), mm = a - d * 60; const t = dp ? mm.toFixed(dp).padStart(3 + dp, '0') : String(Math.round(mm * 4) / 4).padStart(2, '0'); return `${s}${d}°${t}′`; };
  function edgeSpec(a0, a1) {
    const st = gridStep(), first = Math.ceil(a0 / st), div = [0], labels = [];
    for (let k = first; k * st < a1; k++) { const f = (k * st - a0) / (a1 - a0); div.push(f); labels.push({ at: f, text: fmtMin(k * st) }); }
    div.push(1);
    return { div, labels: labels.filter((l, i) => i % (st * cam.z < 120 ? 2 : 1) === 0), par: ((first % 2) + 2) % 2 };
  }

  // ── interaction ───────────────────────────────────────────────────────────
  let drag = null, zoomAt = [0, 0];
  function pick(sx, sy) {
    const [wx, wy] = toW(sx, sy), r = 11 / cam.z; let best = -1, bd = r;
    const i0 = Math.floor((wx - r - WMIN) / (WMAX - WMIN) * GN), i1 = Math.floor((wx + r - WMIN) / (WMAX - WMIN) * GN);
    const j0 = Math.floor((wy - r - WMIN) / (WMAX - WMIN) * GN), j1 = Math.floor((wy + r - WMIN) / (WMAX - WMIN) * GN);
    for (let j = Math.max(0, j0); j <= Math.min(GN - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(GN - 1, i1); i++)
      for (const n of grid[j * GN + i]) { const d = G.nodes[n]; if (d.year > year) continue; const dd = Math.hypot(d.x - wx, d.y - wy) - d.weight * 3 / cam.z; if (dd < bd) { bd = dd; best = n; } }
    return best;
  }
  function setHover(n) { if (n === hover) return; hover = n; setHighlight(zr() > 1.4 || n === sel ? [sel, hover] : [sel]); cv.style.cursor = n >= 0 ? 'pointer' : drag ? 'grabbing' : 'grab'; dirty = true; }
  function select(n, flyIn) {
    sel = n; setHighlight([sel, hover]); dirty = true;
    if (n < 0) { note.hidden = true; return; }
    const d = G.nodes[n];
    if (flyIn) flyTo(d.x - 120 / Math.max(cam.z, z0 * 7), d.y, Math.max(cam.z, z0 * 7));
    drawNote(d);
    if (FS.cur === view && FS.log.length && FS.log[FS.log.length - 1].sheet === 'graph') FS.relabelRoute();
  }
  function drawNote(d) {
    const pv = d.provenance, agent = pv !== 'book' && pv !== 'human';
    const all = linesOf(d.index), ruled = sel === d.index ? selEdges : all.slice(0, CAP);
    const grade = pv === 'book' ? 'engraved' : pv === 'human' ? 'surveyed, I.V.' : 'Rep.';
    const face = pv === 'book' ? 'plate' : pv === 'human' ? 'hand' : 'agent';
    const real = isReal(d);
    // ruled lines, grouped by kind; within a kind, by the bank they run to
    const byKind = new Map(); ruled.forEach(x => { const k = x.e.kind; if (!byKind.has(k)) byKind.set(k, []); byKind.get(k).push(x); });
    const sample = e => { const ag = e.provenance !== 'book' && e.provenance !== 'human', dash = ag ? `4.5 ${(2 + (1 - e.confidence) * 10).toFixed(1)}` : (KINDLINE[e.kind] || []).join(' ');
      return `<svg width="26" height="6"><line x1="0" y1="3" x2="26" y2="3" class="${ag ? 'pk' : e.provenance}" ${dash ? `stroke-dasharray="${dash}"` : ''}/></svg>`; };
    let groups = '';
    [...byKind.entries()].sort((p, q) => q[1].length - p[1].length).forEach(([k, list]) => {
      groups += `<li class="gk">${sample(list[0].e)}<span class="k">${k}</span><span class="kn">${list.length}</span></li>`;
      list.sort((p, q) => G.nodes[p.j].cluster - G.nodes[q.j].cluster || q.s - p.s).slice(0, 4).forEach(({ j }) => { const o = G.nodes[j], brg = E.bearing(o.x - d.x, o.y - d.y);
        groups += `<li data-n="${j}" class="${isReal(o) ? '' : 'grown'}"><span></span><span class="bk">${E.esc(G.clusters[o.cluster].name.replace(/^The /, ''))}</span><span class="lb">${E.esc(o.label)}</span><span class="deg">${E.fmtBearing(brg)}</span></li>`; });
      if (list.length > 4) groups += `<li class="more"><span></span><span></span><span class="ital">and ${list.length - 4} more ${k}</span><span></span></li>`;
    });
    const rset = new Set(ruled.map(x => x.e)), rest = all.length - ruled.length, restK = {};
    all.forEach(x => { if (!rset.has(x.e)) restK[x.e.kind] = (restK[x.e.kind] || 0) + 1; });
    note.innerHTML = `<div class="caps">Sounding ${2026 - d.year} · ${d.type}${real ? '' : ' · grown'}</div>
      <div class="gn-name ${face}" ${agent ? `data-agent="${pv}"` : ''}>${E.esc(d.label)}</div>
      <div class="ital">on the <i>${E.esc(G.clusters[d.cluster].name.replace(/^The /, ''))}</i> bank · entered ${d.year} · ${d.degree} lines · <span class="grade${agent ? '' : ' firm'}">${grade}</span>${agent ? ` <span class="light-name" data-agent="${pv}"><b>${E.lights[pv].name}</b></span>` : ''}</div>
      ${real ? '' : '<div class="gn-syn ital">A hollow sounding: grown in the idiom of the archive to fill the sheet. No text lies behind it, and Enter will say so.</div>'}
      <div class="caps gn-cap">${ruled.length} lines ruled, by kind, with bearings</div>
      <ol class="gn-list">${groups}</ol>
      ${rest > 0 ? `<div class="ital gn-rest">${rest} more, not ruled: ${Object.entries(restK).sort((p, q) => q[1] - p[1]).map(([k, n]) => `${n} ${k}`).join(', ')}.</div>` : ''}
      ${real ? `<button class="verb gn-go">set a course to it <kbd>enter</kbd></button>` : ''}`;
    note.hidden = false;
    note.querySelectorAll('li[data-n]').forEach(li => li.addEventListener('click', () => select(+li.dataset.n, true)));
    const go = note.querySelector('.gn-go'); if (go) go.onclick = () => enter();
  }
  // Enter: a real sounding is fallen into (the camera goes down into it and the page comes up);
  // a grown one answers that there is nothing under it
  function enter() {
    if (sel < 0) return false;
    const d = G.nodes[sel];
    if (!isReal(d)) { FS.say(`“${d.label}” is a grown sounding: it fills the chart in the idiom of the archive, and there is no page under it.`, 4200); ring = { n: sel, t: performance.now() }; dirty = true; return true; }
    if (FS.reduced()) { FS.course(d.ref); return true; }
    root.classList.add('falling'); setTimeout(() => root.classList.remove('falling'), 900);
    fly = { x0: cam.x, y0: cam.y, z0: cam.z, x: d.x, y: d.y, z: cam.z * 9, t: performance.now(), ms: 440, dive: true };
    fall = d.ref; return true;
  }

  function bind() {
    cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: 0, t: performance.now(), lx: e.clientX, ly: e.clientY }; cv.setPointerCapture(e.pointerId); fly = null; fall = null; root.classList.remove('falling'); cam.vx = cam.vy = 0; if (amb) stopAmbient(); });
    cv.addEventListener('pointermove', e => {
      const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
        cam.x = drag.cx - dx / cam.z; cam.y = drag.cy - dy / cam.z;
        cam.vx = -(e.clientX - drag.lx) / cam.z * .9; cam.vy = -(e.clientY - drag.ly) / cam.z * .9; drag.lx = e.clientX; drag.ly = e.clientY;
        dirty = true; cv.style.cursor = 'grabbing';
      } else { setHover(pick(sx, sy)); const [wx, wy] = toW(sx, sy); let hb = -1; clusterInfo.forEach((k, i) => { if (Math.hypot(k.x - wx, k.y - wy) < k.r) hb = i; }); if (hb !== hoverBank) { hoverBank = hb; dirty = true; } }
    });
    cv.addEventListener('pointerup', e => {
      const r = cv.getBoundingClientRect();
      if (drag && drag.moved < 4) { cam.vx = cam.vy = 0; const n = pick(e.clientX - r.left, e.clientY - r.top); select(n, false); }
      drag = null; cv.style.cursor = 'grab';
    });
    cv.addEventListener('pointerleave', () => setHover(-1));
    cv.addEventListener('wheel', e => {
      e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt = [e.clientX - r.left, e.clientY - r.top]; fly = null; fall = null; root.classList.remove('falling');
      cam.tz = E.clamp(cam.tz * Math.exp(-e.deltaY * .0016), z0 * .6, z0 * 60); dirty = true;
    }, { passive: false });
    cv.addEventListener('dblclick', e => { const r = cv.getBoundingClientRect(); zoomAt = [e.clientX - r.left, e.clientY - r.top]; cam.tz = E.clamp(cam.tz * 2.4, z0 * .6, z0 * 60); });
  }

  // ── ambient: the chart drifts along a course from bank to bank ────────────
  function startAmbient() {
    if (amb) return;
    document.body.classList.add('ambient'); select(-1);
    const order = clusterInfo.map((k, i) => i).sort((a, b) => clusterInfo[b].n - clusterInfo[a].n);
    amb = { order, i: 0, leg: performance.now() - 99999 };
    logEl.hidden = false;
    setTimeout(resize, 30);
  }
  // a real quotation or fact from a real record on this bank: what the ambient chart says while you watch
  function quoteIn(ci) {
    const cand = G.nodes.filter(n => n.cluster === ci && isReal(n) && n.year <= year && (n.provenance === 'book' || n.provenance === 'human'));
    for (let tries = 0; tries < 40 && cand.length; tries++) {
      const d = cand[(E.hash(cand.length + ':' + (amb ? amb.i : 0)) + tries * 7919) % cand.length], x = A.get(d.ref);
      let t = x.quote || x.note || x.text || x.claim || x.summary || ''; const quoted = !!x.quote && d.provenance === 'human';
      if (!t && x.blocks) { const b = x.blocks.find(b => b.text && b.text.length > 60); t = b ? b.text : ''; }
      t = String(t).replace(/\s+/g, ' ').replace(/[*_]/g, '').trim(); if (t.length < 24) continue;
      if (t.length > 150) t = t.slice(0, 150).replace(/\s+\S*$/, '') + ' …';
      const w = x.workId && A.get(x.workId);
      const lab = d.label.length > 60 || t.startsWith(d.label.slice(0, 20)) ? (w ? w.short : d.type) : d.label;
      const where = `${lab}${w && !lab.includes(w.short) ? ', ' + w.short : ''}`;
      return { text: t, src: quoted ? `${w ? w.short : where}, marked by I.V. · ${d.year}` : `${d.provenance === 'human' ? 'I.V., ' : ''}${where} · ${d.year}` };
    }
    return null;
  }
  function stopAmbient() { if (!amb) return; amb = null; document.body.classList.remove('ambient'); logEl.hidden = true; setTimeout(() => { resize(); FS.border(); }, 30); }
  function ambientStep(now) {
    if (fly) return;
    if (now - amb.leg < 9000) { cam.x += Math.sin(now / 9000) * .00003; cam.y += .00002; dirty = true; return; }
    const k = clusterInfo[amb.order[amb.i++ % amb.order.length]], prev = clusterInfo[amb.order[(amb.i + amb.order.length - 2) % amb.order.length]];
    const brg = E.bearing(k.x - prev.x, k.y - prev.y), dist = Math.hypot(k.x - prev.x, k.y - prev.y) * 60;
    const toRib = ribs.filter(r => r.a === k.c.index || r.b === k.c.index).sort((p, q) => q.n - p.n)[0];
    const other = toRib ? clusterInfo[toRib.a === k.c.index ? toRib.b : toRib.a].c.name : null;
    const q = quoteIn(k.c.index);
    logEl.innerHTML = `${q ? `<div class="gc-q"><span class="qq">“${E.esc(q.text)}”</span> <span class="qs">${E.esc(q.src)}</span></div>` : ''}<span class="caps">Log</span> course ${E.fmtBearing(brg)}, run ${dist.toFixed(1)}′ · abeam the <i>${E.esc(k.c.name)}</i> bank, ${k.n} soundings, least depth ${k.least}${other ? ` · strongest swell to <i>${E.esc(other)}</i>, ${toRib.n} lines` : ''}`;
    flyTo(k.x + .03, k.y + .02, z0 * (2.2 + (E.hash(k.c.id) % 10) / 6), 7000);
  }

  // ── the sheet ─────────────────────────────────────────────────────────────
  function legend() {
    const row = (svg, t) => `<div class="gl-row"><svg width="34" height="10">${svg}</svg><span>${t}</span></div>`;
    return `<div class="caps big">The General Chart</div>
      <div class="ct-sub">of the archive of <span class="hand">Ines Varley</span></div>
      <hr class="tb-rule">
      <div class="ital gc-fig"><b>${G.nodes.length.toLocaleString('en-GB')}</b> soundings · <b>${G.edges.length.toLocaleString('en-GB')}</b> lines · <b>${G.clusters.length}</b> banks</div>
      <div class="ital">Surveyed 2011–2026 from her marks and the books’. Overprinted in magenta from the reports of three lights.</div>
      <div class="gl">
        ${row('<line x1="1" y1="5" x2="33" y2="5" class="lk"/>', 'ruled firm: asserted by a book or by her')}
        ${row('<line x1="1" y1="5" x2="33" y2="5" class="lm" stroke-dasharray="4.5 3"/>', 'pecked: inferred by a light, conf. ·9')}
        ${row('<line x1="1" y1="5" x2="33" y2="5" class="lm" stroke-dasharray="4.5 9"/>', 'the gaps widen as it falls, ·5')}
        ${row('<path d="M1 7 Q9 1 17 5 T33 4" class="li"/>', 'isobath: density of soundings, as depth')}
        ${row('<path d="M2 3H32M5 3v4M9 3v4M13 3v4M17 3v4M21 3v4M25 3v4M29 3v4" class="lh"/>', 'hachures: the edge of a bank')}
        ${row('<text x="2" y="9" class="ln">7</text><text x="14" y="9" class="ln i">7</text><text x="26" y="9" class="ln m">7</text>', 'soundings: years below datum')}
        ${row('<circle cx="8" cy="5" r="2.6" class="sd"/><circle cx="24" cy="5" r="2.6" class="sh"/>', 'taken from a record · grown to fill the sheet')}
        ${row('<circle cx="6" cy="5" r=".8"/><circle cx="15" cy="3" r=".8"/><circle cx="12" cy="8" r=".8"/><circle cx="24" cy="6" r=".8"/><circle cx="31" cy="2.6" r=".8"/>', `tidal stream — <i>decoration</i>; <kbd>t</kbd> ${tide ? 'stops' : 'starts'} it`)}
      </div>
      <div class="notes gc-rule"><b>Caution</b>Everything ruled is real, everything stippled is water, and a hollow sounding was grown, not taken.</div>`;
  }
  function survey() {
    let o = '<div class="caps">Survey of</div><div class="sv-strip">';
    for (let y = 2011; y <= 2026; y++) o += `<button data-y="${y}" class="${y === year ? 'on' : ''}${y <= year ? ' in' : ''}" title="The chart as it stood in ${y}" aria-label="${y}"></button>`;
    o += '</div><div class="sv-yrs">';
    for (const y of [2011, 2016, 2021, 2026]) o += `<span class="${y === year ? 'on' : ''}" style="left:${(y - 2011) * 22 + 11}px">${y}</span>`;
    if (![2011, 2016, 2021, 2026].includes(year)) o += `<span class="on cur" style="left:${(year - 2011) * 22 + 11}px">${year}</span>`;
    survEl.innerHTML = o + '</div><div class="ital"><kbd>[</kbd> <kbd>]</kbd> re-survey · <kbd>a</kbd> ambient · drag, wheel</div>';
    survEl.querySelectorAll('button').forEach(b => b.onclick = () => setYear(+b.dataset.y));
  }
  function setYear(y) { year = E.clamp(y, 2011, 2026); needSplat = true; dirty = true; survey(); if (FS.cur === view) { document.getElementById('mg-sheet').innerHTML = `<b>Sheet 2 · The General Chart</b>&ensp;${E.esc(view.title())}`; } }

  // the words she selected in the Reader go down to their sounding
  function landCut(now) {
    const k = cut; cut = null; const d = G.nodes[k.n], r = root.getBoundingClientRect(), [sx, sy] = toS(d.x, d.y);
    const a = k.el.getBoundingClientRect(), dx = r.left + sx - a.left, dy = r.top + sy - a.top - a.height / 2;
    k.el.style.transformOrigin = '0 50%';
    k.el.animate([{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.08)`, opacity: .2 }],
      { duration: 900, easing: 'cubic-bezier(.6,0,.25,1)', fill: 'forwards' }).onfinish = () => { k.el.remove(); ring = { n: k.n, t: performance.now() }; dirty = true; };
  }
  function goTo(arg) {
    if (!arg) return;
    if (arg === 'ambient') { startAmbient(); return; }
    const k = clusterInfo.find(k => k.c.motif === arg || k.c.id === arg);
    const n = G.nodes.find(n => n.id === arg || n.ref === arg);
    if (k && (!n || n.type === 'motif')) { select(n ? n.index : -1); flyTo(k.x, k.y, z0 * Math.max(2.3, 1 / (k.r * 2.2)), 1600); if (n) drawNote(n); return; }
    if (n) { select(n.index); flyTo(n.x - 110 / (z0 * 8), n.y, z0 * 8, 1800); }
  }

  const view = {
    init(el) {
      root = h('div', { class: 'gc' });
      cv = h('canvas', { class: 'gc-gl' }); ov = h('canvas', { class: 'gc-ov' });
      cart = h('div', { class: 'cartouche gc-cart' });
      note = h('div', { class: 'gc-note' }); note.hidden = true;
      scaleEl = h('div', { class: 'gc-scale' }); survEl = h('div', { class: 'gc-survey' });
      logEl = h('div', { class: 'gc-log' }); logEl.hidden = true;
      root.append(cv, ov, cart, note, scaleEl, survEl, logEl); el.append(root); ctx = ov.getContext('2d');
      build(); colors(); initGL(); bind(); resize();
      cart.innerHTML = legend(); survey(); fit();
      cam.x = cam.tx = home.x; cam.y = cam.ty = home.y; cam.z = cam.tz = z0;
      cart.addEventListener('click', e => { if (e.target.closest('kbd')) toggleTide(); });
      new ResizeObserver(resize).observe(root);
      requestAnimationFrame(frame);
    },
    show(arg, prev) {
      resize();
      if (!paramsDone) { paramsDone = true; if (applyParams(arg)) return; }
      // from the Plan: open on the sounding of the paragraph being read, then pull back to see where it lies
      if (!arg && prev === 'reader' && !FS.matchCut && FS.reader && FS.reader.at) { if (enterFrom(FS.reader.at())) return; }
      if (!arg && !prev) return;
      if (arg) { if (prev && arg !== 'ambient') { cam.z = z0 * .9; } ring = null; goTo(arg); }
      if (cut) { cut.el.remove(); cut = null; }
      if (FS.matchCut && prev === 'reader') {
        const m = FS.matchCut; FS.matchCut = null;
        const n = G.nodes.find(x => x.id === m.ref || x.ref === m.ref);
        if (n) cut = { n: n.index, el: FS.fly.stay(m.rect, E.md(m.quote), 'stay-plate') };
      }
    },
    hide() { stopAmbient(); },
    resize() { resize(); },
    recolor() { colors(); },
    title() { return `${G.nodes.filter(n => n.year <= year).length.toLocaleString('en-GB')} soundings · survey of ${year}`; },
    short() { return sel >= 0 ? 'Chart · ' + G.nodes[sel].label.slice(0, 28) : 'The General Chart'; },
    pos() { return `${fmtMin(cam.y, 1)} S · ${fmtMin(cam.x, 1)} E · ${lvl()}`; },
    border() {
      if (!W) return {};
      const [x0, y0] = toW(0, 0), [x1, y1] = toW(W, H);
      const top = edgeSpec(x0, x1), left = edgeSpec(y0, y1);
      return { top, bottom: { div: top.div, par: top.par }, left, right: { div: left.div, par: left.par } };
    },
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      const pan = 90 / cam.z;
      switch (e.key) {
        case 'a': amb ? stopAmbient() : startAmbient(); return true;
        case 'Escape': if (amb) stopAmbient(); else select(-1); return true;
        case 't': toggleTide(); return true;
        case '[': setYear(year - 1); return true;
        case ']': setYear(year + 1); return true;
        case '+': case '=': zoomAt = [W / 2, H / 2]; cam.tz = Math.min(cam.tz * 1.6, z0 * 60); return true;
        case '-': zoomAt = [W / 2, H / 2]; cam.tz = Math.max(cam.tz / 1.6, z0 * .6); return true;
        case '0': fit(); flyTo(home.x, home.y, z0, 1200); return true;
        case 'ArrowLeft': cam.vx = -pan * .1; return true;
        case 'ArrowRight': cam.vx = pan * .1; return true;
        case 'ArrowUp': cam.vy = -pan * .1; return true;
        case 'ArrowDown': cam.vy = pan * .1; return true;
        case 'Enter': return enter();
      }
      return false;
    },
  };
  let paramsDone = false;
  function applyParams(arg) {
    let any = false;
    if (Q.get('hud') === '0') { root.classList.add('nohud'); document.body.classList.add('hud0'); any = true; }
    const fid = Q.get('focus'), zm = Q.get('zoom');
    const n = fid ? G.nodes.find(x => x.id === fid || x.ref === fid) : null;
    if (n) { cam.x = n.x; cam.y = n.y; select(n.index); any = true; }
    if (zm) { cam.z = cam.tz = z0 * ({ far: 1, mid: 3.2, near: 12 }[zm] || 1); if (!n) { cam.x = home.x; cam.y = home.y; } any = true; }
    else if (n) { cam.z = cam.tz = z0 * 8; }
    if (Q.get('ambient') === '1') { startAmbient(); any = true; }
    if (any) { visEdges(true); dirty = true; }
    return any && !arg;
  }
  function enterFrom(at) {
    if (!at) return false;
    const t = at.text && A.get(at.text);
    const n = G.nodes.find(x => x.ref && x.ref === at.block) || G.nodes.find(x => x.ref && x.ref === at.text) || (t && G.nodes.find(x => x.ref && x.ref === t.workId));
    if (!n) return false;
    select(-1); ring = { n: n.index, t: performance.now() };
    const zEnd = z0 * 2.6;
    if (FS.reduced()) { cam.x = n.x; cam.y = n.y; cam.z = cam.tz = zEnd; dirty = true; return true; }
    cam.x = n.x; cam.y = n.y; cam.z = cam.tz = z0 * 16;
    fly = { x0: n.x, y0: n.y, z0: cam.z, x: n.x, y: n.y, z: zEnd, t: performance.now(), ms: 860, pull: true };
    dirty = true; return true;
  }
  function toggleTide() { tide = !tide; cart.innerHTML = legend(); dirty = true; }
  FS.view('graph', view);
  FS.graphDebug = () => ({ z: zr(), cam: { ...cam }, sel, hover, year, fmax });
})();
