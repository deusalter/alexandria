// graph.js — the archive as a press proof of 6,000 things, printed 1-bit in WebGL2.
// Honesty rule (printed on the sheet): every mark is a thing and every line a relation in the data; the
// tone beneath counts them, printed coarser the further you stand back.
// Lines: solid = asserted by a book (carbon) or by her (pen blue); broken = inferred by a machine, broken in
// that machine's own screen, the share of ink being its confidence. A rope of squares between two grounds
// is a count of the lines that join them. The tone is three separations (book carbon in an ordered screen,
// her blue in an AM dot, the machines' vermilion in stipple), overprinted slightly out of register, each the
// density of that hand's things. Its cell is the zoom: 6 px far, 1 px near. D lifts it.
(function () {
  'use strict';
  const A = PP.A, h = PP.h, esc = PP.esc;
  const GR = (PP.surfaces.graph = {});
  const Q = new URLSearchParams(location.search);
  const N_NODES = Math.max(500, Math.min(20000, +Q.get('n') || 6000));
  let G = null;     // built once: graph, layout, typed arrays
  let st = null;    // per mount

  const PROV = ['book', 'human', 'claude', 'codex', 'antigravity'];
  const TYPE_NAME = { work: 'A WORK', author: 'AN AUTHOR', passage: 'A PASSAGE', note: 'A NOTE', memory: 'A MEMORY', scene: 'A SCENE OF HERS', character: 'A CHARACTER', motif: 'A MOTIF', hypothesis: 'A HYPOTHESIS', discovery: 'A DISCOVERY' };
  const KIND_SAY = { contains: 'CONTAINS', wrote: 'WROTE', annotates: 'ANNOTATES', echoes: 'ECHOES', cites: 'CITES', recalls: 'RECALLS', drafts: 'DRAFTS', inferred: 'INFERRED', bridges: 'BRIDGES' };

  /* ================= build: graph + a short relaxation of the seed layout ================= */
  function build() {
    if (G) return G;
    const t0 = performance.now();
    const g = A.makeGraph({ nodes: N_NODES, seed: 1 });
    const t = A.graphToTyped(g);
    const n = t.nodeCount, m = t.edgeCount;
    const X = new Float32Array(n), Y = new Float32Array(n), X0 = new Float32Array(n), Y0 = new Float32Array(n);
    for (let i = 0; i < n; i++) { X[i] = X0[i] = t.positions[2 * i]; Y[i] = Y0[i] = t.positions[2 * i + 1]; }
    // open each ground out to an area proportional to what it holds, so a cluster reads as a stipple field, not a knot
    { const C = g.clusters.map(() => ({ n: 0, x: 0, y: 0, v: 0 }));
      for (let i = 0; i < n; i++) { const c = C[t.nodeCluster[i]]; c.n++; c.x += X[i]; c.y += Y[i]; }
      C.forEach(c => { c.x /= c.n || 1; c.y /= c.n || 1; });
      for (let i = 0; i < n; i++) { const c = C[t.nodeCluster[i]]; c.v += (X[i] - c.x) ** 2 + (Y[i] - c.y) ** 2; }
      C.forEach(c => { const sd = Math.sqrt(c.v / (c.n || 1)) || 0.05; c.f = (0.026 + 0.04 * Math.sqrt(c.n / 100)) / sd; });
      for (let i = 0; i < n; i++) { const c = C[t.nodeCluster[i]]; X[i] = X0[i] = c.x + (X[i] - c.x) * c.f; Y[i] = Y0[i] = c.y + (Y[i] - c.y) * c.f; } }
    // relaxation: springs inside clusters, short-range repulsion on a hash grid, a weak tether to the seed
    const FX = new Float32Array(n), FY = new Float32Array(n), R = 0.0105, cs = R, inv = 1 / cs;
    const head = new Map(), next = new Int32Array(n);
    for (let it = 0; it < 40; it++) {
      FX.fill(0); FY.fill(0);
      for (let e = 0; e < m; e++) {
        const s = t.edges[2 * e], d = t.edges[2 * e + 1];
        if (t.nodeCluster[s] !== t.nodeCluster[d] || t.nodeDegree[s] > 24 || t.nodeDegree[d] > 24) continue;   // hubs do not pull their ground shut
        const dx = X[d] - X[s], dy = Y[d] - Y[s], L = Math.hypot(dx, dy) + 1e-6;
        const f = (L - 0.03) * 0.0012 / L;
        FX[s] += dx * f; FY[s] += dy * f; FX[d] -= dx * f; FY[d] -= dy * f;
      }
      head.clear();
      for (let i = 0; i < n; i++) { const k = Math.floor(X[i] * inv) * 73856 + Math.floor(Y[i] * inv); next[i] = head.has(k) ? head.get(k) : -1; head.set(k, i); }
      for (let i = 0; i < n; i++) {
        const cx = Math.floor(X[i] * inv), cy = Math.floor(Y[i] * inv);
        for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
          let j = head.has((cx + ox) * 73856 + cy + oy) ? head.get((cx + ox) * 73856 + cy + oy) : -1;
          while (j >= 0) {
            if (j > i) {
              const dx = X[j] - X[i], dy = Y[j] - Y[i], d2 = dx * dx + dy * dy;
              if (d2 < R * R && d2 > 1e-12) { const d = Math.sqrt(d2), f = (R - d) / d * 0.16; FX[i] -= dx * f; FY[i] -= dy * f; FX[j] += dx * f; FY[j] += dy * f; }
            }
            j = next[j];
          }
        }
      }
      for (let i = 0; i < n; i++) {
        let fx = FX[i] + (X0[i] - X[i]) * 0.006, fy = FY[i] + (Y0[i] - Y[i]) * 0.006;
        const L = Math.hypot(fx, fy); if (L > 0.006) { fx *= 0.006 / L; fy *= 0.006 / L; }
        X[i] += fx; Y[i] += fy;
      }
    }
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < n; i++) { x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); }
    // cluster centroids (for the names of the grounds) and radii (where a rope stops)
    const cl = g.clusters.map(c => ({ name: c.name, motif: c.motif, size: c.size, x: 0, y: 0, k: 0, r: 0 }));
    for (let i = 0; i < n; i++) { const c = cl[t.nodeCluster[i]]; c.x += X[i]; c.y += Y[i]; c.k++; }
    cl.forEach(c => { c.x /= c.k || 1; c.y /= c.k || 1; });
    for (let i = 0; i < n; i++) { const c = cl[t.nodeCluster[i]]; c.r += (X[i] - c.x) ** 2 + (Y[i] - c.y) ** 2; }
    cl.forEach(c => { c.r = Math.sqrt(c.r / (c.k || 1)); });
    // label order: real things first, by weight
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => (g.nodes[b].ref ? 1 : 0) - (g.nodes[a].ref ? 1 : 0) || t.nodeWeight[b] - t.nodeWeight[a]);
    const byId = new Map(); g.nodes.forEach((nd, i) => byId.set(nd.id, i));
    // edge importance: hubs and bridges first, the rest by a stable hash, so thinning never flickers
    const imp = new Float32Array(m);
    for (let e = 0; e < m; e++) {
      const s = t.edges[2 * e], d = t.edges[2 * e + 1];
      const hsh = ((Math.imul(e + 1, 2654435761) >>> 0) % 10007) / 10007;
      const kind = g.edgeKinds[t.edgeKind[e]];
      const cross = t.nodeCluster[s] !== t.nodeCluster[d];
      // a hub's lines are many; each one alone matters less, so thin them by degree as well as weight
      const hub = Math.sqrt(Math.max(t.nodeDegree[s], t.nodeDegree[d]) / 12);
      imp[e] = kind === 'bridges' ? 1 : Math.min(1, (0.5 * Math.min(t.nodeWeight[s], t.nodeWeight[d]) + 0.5 * hsh) / Math.max(1, hub * 0.55) + (kind === 'inferred' ? 0.1 : 0));
      if (cross && kind !== 'bridges') imp[e] *= 0.5;          // long lines between grounds appear only as you come close
    }
    // three density separations: the book's things, hers, the machines'. Splat and blur on a 256² grid.
    const FS = 256, pad = 0.18, bx0 = x0 - pad, by0 = y0 - pad, bw = x1 - x0 + 2 * pad, bh = y1 - y0 + 2 * pad;
    const SEP = [new Float32Array(FS * FS), new Float32Array(FS * FS), new Float32Array(FS * FS)];
    for (let i = 0; i < n; i++) { const fx = Math.floor((X[i] - bx0) / bw * FS), fy = Math.floor((Y[i] - by0) / bh * FS), p = t.nodeProvenance[i]; if (fx >= 0 && fy >= 0 && fx < FS && fy < FS) SEP[p === 0 ? 0 : p === 1 ? 1 : 2][fy * FS + fx] += 1; }
    const blur = (src, r) => { const out = new Float32Array(FS * FS), tmp = new Float32Array(FS * FS);
      for (let y = 0; y < FS; y++) { let s = 0; for (let x = -r; x < FS + r; x++) { if (x + r < FS) s += src[y * FS + Math.min(FS - 1, x + r)]; if (x - r - 1 >= 0) s -= src[y * FS + x - r - 1]; if (x >= 0 && x < FS) tmp[y * FS + x] = s; } }
      for (let x = 0; x < FS; x++) { let s = 0; for (let y = -r; y < FS + r; y++) { if (y + r < FS) s += tmp[Math.min(FS - 1, y + r) * FS + x]; if (y - r - 1 >= 0) s -= tmp[(y - r - 1) * FS + x]; if (y >= 0 && y < FS) out[y * FS + x] = s; } }
      return out; };
    const F8 = new Uint8Array(FS * FS * 4);
    SEP.forEach((f0, ch) => {
      const f1 = blur(blur(f0, 3), 2);
      const sorted = Float32Array.from(f1).sort(), fmax = sorted[Math.floor(sorted.length * 0.999)] || 1;   // the 99.9th percentile is full tone
      for (let i = 0; i < FS * FS; i++) F8[i * 4 + ch] = Math.round(Math.min(1, Math.pow(f1[i] / fmax, 0.85)) * 255);
    });
    // ropes: how many lines join each pair of grounds
    const pairs = new Map();
    for (let e = 0; e < m; e++) { const a = t.nodeCluster[t.edges[2 * e]], b = t.nodeCluster[t.edges[2 * e + 1]]; if (a === b) continue; const k = Math.min(a, b) * 1024 + Math.max(a, b); pairs.set(k, (pairs.get(k) || 0) + 1); }
    const ropes = [...pairs].map(([k, c]) => ({ a: Math.floor(k / 1024), b: k % 1024, n: c })).sort((p, q) => q.n - p.n);
    const impQ = Float32Array.from(imp).sort();       // quantiles, so semantic zoom can ask for "the top N per cent"
    G = { g, t, n, m, X, Y, bounds: [x0, y0, x1, y1], cl, order, byId, imp, impQ, ropes, field: { data: F8, size: FS, rect: [bx0, by0, bw, bh] }, ms: Math.round(performance.now() - t0) };
    return G;
  }

  /* ================= GL ================= */
  const VS_FIELD = `#version 300 es
  layout(location=0) in vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`;
  const FS_FIELD = `#version 300 es
  precision highp float;
  uniform vec2 uRes; uniform vec2 uCam; uniform float uZoom; uniform vec4 uFRect;
  uniform sampler2D uField; uniform sampler2D uBayer; uniform sampler2D uBlue;
  uniform vec3 uK, uH, uM, uPaper; uniform float uU; uniform float uCell; uniform float uGain; uniform vec3 uPlates; uniform float uNight;
  out vec4 o;
  // one separation: its cell is anchored to the world so the screen pans as one rigid sheet
  float dens(vec2 px, vec2 off, int ch, out vec2 c){
    float C = uCell * uU;
    c = floor((px + off + uCam * uZoom - uRes * 0.5) / C);
    vec2 w = ((c + 0.5) * C - off) / uZoom;                   // world of the cell centre
    vec2 fuv = (w - uFRect.xy) / uFRect.zw;
    if (fuv.x < 0. || fuv.y < 0. || fuv.x > 1. || fuv.y > 1.) return 0.;
    return texture(uField, fuv)[ch] * smoothstep(0., 0.06, min(min(fuv.x, fuv.y), min(1. - fuv.x, 1. - fuv.y)));
  }
  void main(){
    vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
    vec3 col = vec3(1.); bool any = false; vec2 c;
    // K: the book's things, ordered 8×8
    float k = dens(px, vec2(0.), 0, c) * 0.46 * uGain;
    if (uPlates.x > .5 && k > texelFetch(uBayer, ivec2(mod(c, 8.)), 0).r) { col *= uK / max(uPaper, vec3(.02)); any = true; }
    // H: hers, an AM dot at 45°, one design pixel out of register
    float hh = dens(px, vec2(uU, 0.), 1, c) * 0.56 * uGain;
    vec2 r = vec2(c.x + c.y, c.x - c.y) * 0.25; vec2 fr = fract(r) - 0.5; float spot = length(fr) * 1.38;
    if (uPlates.y > .5 && hh > spot) { col *= uH / max(uPaper, vec3(.02)); any = true; }
    // M: the machines', stochastic, one design pixel out the other way
    float mm = dens(px, vec2(0., uU), 2, c) * 0.36 * uGain;
    if (uPlates.z > .5 && mm > texelFetch(uBlue, ivec2(mod(c, 64.)), 0).r) { col *= uM / max(uPaper, vec3(.02)); any = true; }
    if (!any) discard;
    col = uNight > .5 ? min(col * uPaper, vec3(1.)) : col * uPaper;
    o = vec4(col, 1.);
  }`;

  const VS_EDGE = `#version 300 es
  layout(location=0) in vec2 aPos; layout(location=1) in float aEnd; layout(location=2) in float aLen;
  layout(location=3) in float aStyle; layout(location=4) in float aConf; layout(location=5) in float aImp;
  layout(location=6) in float aLit; layout(location=7) in float aYear; layout(location=8) in vec2 aOther;
  uniform vec2 uRes; uniform vec2 uCam; uniform float uZoom; uniform float uLod; uniform float uYear; uniform float uSel; uniform float uMaxLen; uniform float uFar;
  out float vAlong; flat out int vStyle; flat out float vConf; flat out float vLit; flat out float vSeed;
  void main(){
    vec2 p = floor((aPos - uCam) * uZoom + uRes * 0.5) + 0.5;
    // a line much longer than the window is not legible as a relationship at this scale: it waits for a wider view
    bool far = aLen * uZoom > uMaxLen * (0.35 + aImp);
    // a single line prints only when both its ends are on the sheet; the rest is carried by the ropes
    vec2 q = floor((aOther - uCam) * uZoom + uRes * 0.5) + 0.5;
    bool inView = p.x > -2. && p.y > -2. && p.x < uRes.x + 2. && p.y < uRes.y + 2. && q.x > -2. && q.y > -2. && q.x < uRes.x + 2. && q.y < uRes.y + 2.;
    // far away the halftone carries the view: an inferred single line waits until mid
    bool hide = ((aImp < uLod || far || !inView || (uFar > 0.5 && aStyle > 1.5)) && aLit < 0.5) || aYear > uYear || (uSel > 0.5 && aLit < 0.5);
    gl_Position = hide ? vec4(2., 2., 2., 1.) : vec4(p.x / uRes.x * 2. - 1., 1. - p.y / uRes.y * 2., 0., 1.);
    vAlong = aEnd * aLen * uZoom; vStyle = int(aStyle); vConf = aConf; vLit = aLit; vSeed = float(gl_VertexID / 2);
  }`;
  const FS_EDGE = `#version 300 es
  precision highp float;
  in float vAlong; flat in int vStyle; flat in float vConf; flat in float vLit; flat in float vSeed;
  uniform vec3 uK, uH, uM; uniform sampler2D uBayer; uniform float uSel; uniform float uU; uniform vec3 uPlates; // k, h, m on/off
  out vec4 o;
  float hash(float n){ return fract(sin(n * 12.9898) * 43758.5453); }
  void main(){
    float a = floor(vAlong / uU);
    vec3 ink;
    if (vStyle == 0) { if (uPlates.x < .5) discard; ink = uK; }            // asserted by a book: solid carbon
    else if (vStyle == 1) { if (uPlates.y < .5) discard; ink = uH; }       // asserted by her: solid pen blue
    else {
      if (uPlates.z < .5) discard;
      ink = uM;
      if (vStyle == 2) { float P = floor(mix(7., 2., vConf) + .5); if (mod(a, P) >= 1.) discard; }          // Claude: dotted
      else if (vStyle == 3) { if (mod(a, 9.) >= max(1., floor(9. * vConf + .5))) discard; }                 // Codex: dashed
      else { if (hash(a * 1.618 + vSeed * 7.13) >= vConf) discard; }                                       // Antigravity: stippled
    }
    // with something selected, every line not touching it is screened back by the press (1 in 8)
    if (uSel > .5 && vLit < .5) { float th = texelFetch(uBayer, ivec2(mod(gl_FragCoord.xy, 8.)), 0).r; if (th > .125) discard; }
    o = vec4(ink, 1.);
  }`;

  const VS_NODE = `#version 300 es
  layout(location=0) in vec2 aPos; layout(location=1) in float aW; layout(location=2) in float aProv;
  layout(location=3) in float aLit; layout(location=4) in float aYear; layout(location=5) in float aReal;
  uniform vec2 uRes; uniform vec2 uCam; uniform float uZoom; uniform float uScale; uniform float uYear; uniform float uSel; uniform float uU; uniform float uHot;
  flat out int vProv; flat out float vSize; flat out float vLit; flat out float vReal;
  void main(){
    // a real thing (on file, with a page behind it) prints one size up and solid; a grown one in a 50% screen
    float s = floor(clamp((1. + aW * 6.5) * uScale + aReal * (uScale > .9 ? 2. : 1.), 1., 17.) + 0.5) * uU;
    vReal = aReal;
    if (aLit > 1.5) s = max(s + 4. * uU, 7. * uU);           // the selected node
    if (float(gl_VertexID) == uHot) s = max(s + 2. * uU, 5. * uU);
    vec2 p = floor((aPos - uCam) * uZoom + uRes * 0.5);
    p += mod(s, 2.) > 0.5 ? vec2(0.5) : vec2(0.);         // odd sizes on pixel centres, even on pixel corners: no half pixels
    bool hide = aYear > uYear;
    gl_Position = hide ? vec4(2., 2., 2., 1.) : vec4(p.x / uRes.x * 2. - 1., 1. - p.y / uRes.y * 2., 0., 1.);
    gl_PointSize = s; vSize = s; vProv = int(aProv); vLit = aLit;
  }`;
  const FS_NODE = `#version 300 es
  precision highp float;
  flat in int vProv; flat in float vSize; flat in float vLit; flat in float vReal;
  uniform vec3 uK, uH, uM, uPaper; uniform sampler2D uBayer; uniform sampler2D uBlue; uniform float uSel; uniform float uU; uniform vec3 uPlates;
  out vec4 o;
  void main(){
    vec2 q = floor(gl_PointCoord * vSize / uU);           // pixel inside the sprite, in design px
    float S = floor(vSize / uU + .5), c = (S - 1.) * .5;
    vec2 d = q - c;
    vec3 ink;
    bool big = S >= 4.;
    if (vProv == 0) { if (uPlates.x < .5) discard; ink = uK; }                                   // book: a solid square
    else if (vProv == 1) { if (uPlates.y < .5) discard; ink = uH; if (big && abs(d.x) + abs(d.y) > c + .5) discard; }  // her: a lozenge
    else {
      if (uPlates.z < .5) discard;
      ink = uM;
      if (big) {
        if (vProv == 2) { if (length(d) > c + .35) discard; }                                      // Claude: a round dot
        else if (vProv == 3) { if (mod(q.x + q.y, 2.) > .5 && abs(d.x) < c - .5 && abs(d.y) < c - .5) discard; } // Codex: hatched
        else { if (texelFetch(uBlue, ivec2(mod(gl_FragCoord.xy, 64.)), 0).r > .62 && abs(d.x) < c - .5 && abs(d.y) < c - .5) discard; } // Antigravity: stippled
      }
    }
    if (vReal < .5 && S >= 3. && vLit < 1.5 && mod(q.x + q.y, 2.) > .5) discard;           // grown: half its ink
    if (vLit > 1.5 && (abs(d.x) >= c - .5 || abs(d.y) >= c - .5) && S >= 7.) { ink = uPaper; if (abs(d.x) >= c - 0.01 || abs(d.y) >= c - .01) ink = vProv == 1 ? uH : vProv >= 2 ? uM : uK; }
    if (uSel > .5 && vLit < .5) { float th = texelFetch(uBayer, ivec2(mod(gl_FragCoord.xy, 8.)), 0).r; if (th > .2) discard; }
    o = vec4(ink, 1.);
  }`;

  function compile(gl, vs, fs) {
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  function tex8(gl, w, hh, data, unit, linear) {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, hh, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    const f = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  const mapBytes = name => { const m = SCR.maps[name], d = new Uint8Array(m.n * m.n); for (let k = 0; k < d.length; k++) d[k] = Math.min(255, Math.round(m.t[k] * 255)); return d; };

  function initGL(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true });
    if (!gl) return null;
    const { g, t, n, m, X, Y, imp } = G;
    const P = { field: compile(gl, VS_FIELD, FS_FIELD), edge: compile(gl, VS_EDGE, FS_EDGE), node: compile(gl, VS_NODE, FS_NODE) };
    // textures: 0 bayer, 1 blue noise, 2 field
    tex8(gl, 8, 8, mapBytes('bayer'), 0); tex8(gl, 64, 64, mapBytes('stipple'), 1);
    { const tx = gl.createTexture(); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tx); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, G.field.size, G.field.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, G.field.data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); }
    // full-screen triangle
    const vaoF = gl.createVertexArray(); gl.bindVertexArray(vaoF);
    const bf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    // edges: 2 vertices each; interleaved floats [x, y, end, len, style, conf, imp, year, otherX, otherY]
    const EV = new Float32Array(m * 2 * 10);
    for (let e = 0; e < m; e++) {
      const s = t.edges[2 * e], d = t.edges[2 * e + 1], prov = g.provenances[t.edgeProvenance[e]];
      const kind = g.edgeKinds[t.edgeKind[e]];
      const style = prov === 'book' ? 0 : prov === 'human' ? 1 : prov === 'claude' ? 2 : prov === 'codex' ? 3 : 4;
      const conf = style >= 2 ? t.edgeConfidence[e] : 1, len = Math.hypot(X[d] - X[s], Y[d] - Y[s]);
      const yr = Math.max(t.nodeYear[s], t.nodeYear[d]);
      EV.set([X[s], Y[s], 0, len, style, conf, imp[e], yr, X[d], Y[d]], e * 20);
      EV.set([X[d], Y[d], 1, len, style, conf, imp[e], yr, X[s], Y[s]], e * 20 + 10);
      void kind;
    }
    const vaoE = gl.createVertexArray(); gl.bindVertexArray(vaoE);
    const be = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, be); gl.bufferData(gl.ARRAY_BUFFER, EV, gl.STATIC_DRAW);
    const ef = [[0, 2, 0], [1, 1, 2], [2, 1, 3], [3, 1, 4], [4, 1, 5], [5, 1, 6], [7, 1, 7], [8, 2, 8]];
    ef.forEach(([loc, size, off]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 40, off * 4); });
    const eLit = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, eLit); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m * 2), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 1, gl.FLOAT, false, 0, 0);
    // nodes: [x, y, w, prov, year, real]
    const NV = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) NV.set([X[i], Y[i], t.nodeWeight[i], t.nodeProvenance[i], t.nodeYear[i], g.nodes[i].ref ? 1 : 0], i * 6);
    const vaoN = gl.createVertexArray(); gl.bindVertexArray(vaoN);
    const bn = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bn); gl.bufferData(gl.ARRAY_BUFFER, NV, gl.STATIC_DRAW);
    [[0, 2, 0], [1, 1, 2], [2, 1, 3], [4, 1, 4], [5, 1, 5]].forEach(([loc, size, off]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 24, off * 4); });
    const nLit = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, nLit); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(n), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return { gl, P, vaoF, vaoE, vaoN, eLit, nLit };
  }

  /* ================= mount ================= */
  GR.mount = async function (host, arg) {
    build();
    const wrap = h('div', { class: 'gr' });
    const cv = h('canvas', { class: 'gr-cv' });
    const neat = h('canvas', { class: 'gr-neat' });
    const labels = h('div', { class: 'gr-labels' });
    const hot = h('div', { class: 'gr-hot' });
    const head = h('div', { class: 'gr-head' },
      h('div', { class: 'bit2' }, 'THE CHART'),
      h('div', { class: 'bit q gr-sub' }, `${G.n.toLocaleString('en-GB')} THINGS · ${G.m.toLocaleString('en-GB')} RELATIONSHIPS · ${G.g.stats.real} ON FILE, PRINTED SOLID · THE REST GROWN AROUND THEM, PRINTED HALF`),
      h('div', { class: 'gr-rule' }, 'Every mark is a thing and every line a relation in the data; the tone beneath only counts them, and is printed coarser the further you stand back.'));
    const legend = h('div', { class: 'gr-leg' });
    const cap = h('div', { class: 'gr-cap' });
    const year = h('div', { class: 'gr-year' });
    const ambCap = h('div', { class: 'gr-amb', hidden: true });
    wrap.append(cv, neat, labels, hot, ambCap, head, legend, cap, year);
    host.append(wrap);
    st = { host, wrap, cv, neat, labels, hot, head, legend, cap, year, ambCap, ropeMid: [], inc: null, cam: { x: 0, y: 0, z: 1 }, tgt: { x: 0, y: 0, z: 1 }, vel: { x: 0, y: 0 },
      sel: -1, hov: -1, fog: true, step: 0, yearCut: 9999, ambient: false, dirty: true, raf: 0, labelPool: [], fps: { n: 0, t: performance.now(), v: 0 } };
    const gl = initGL(cv);
    if (!gl) { wrap.append(h('div', { class: 'bit', style: { padding: '40px' } }, 'WEBGL2 IS NOT AVAILABLE ON THIS MACHINE · THE CHART CANNOT BE PRINTED')); return; }
    st.gl = gl;
    buildLegend();
    if (Q.get('hud') === '0') { wrap.classList.add('nohud'); document.body.classList.add('hud0'); st.nohud = true; }
    size();
    fit(false);
    wire();
    // ?n= (size) ?zoom=far|mid|near ?focus=<id> ?ambient=1 ?hud=0
    const ZOOM = { far: 1, mid: 2.6, near: 9 };
    const focusId = Q.get('focus') || (arg && arg.split('/')[0] === 'ambient' ? null : arg);
    if (focusId) focusOn(focusId, true);
    else caption();
    const qz = ZOOM[Q.get('zoom')];
    if (qz && Q.get('zoom') !== 'far') { st.tgt.z = qz; if (!focusId) { const big = G.cl.slice().sort((a, b) => b.size - a.size)[0]; if (qz > 1) { st.tgt.x = big.x; st.tgt.y = big.y; } } Object.assign(st.cam, st.tgt); }
    if (arg === 'ambient' || Q.get('ambient') === '1') ambient(true);
    PP.coords('THE CHART · DRAG TO PAN · WHEEL TO ZOOM · CLICK A THING · F FITS · D LIFTS THE TONE · A AMBIENT · ENTER OPENS');
    loop();
  };

  GR.update = function (arg) {
    if (!st) return false;
    if (arg === 'ambient') { ambient(true); return; }
    if (arg) focusOn(arg, false);
  };
  GR.unmount = function () {
    if (!st) return;
    cancelAnimationFrame(st.raf); clearInterval(st.fogT); if (st.ro) st.ro.disconnect();
    if (st.ambient) { st.ambient = false; }
    document.body.classList.remove('hud0');
    const lose = st.gl && st.gl.gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    st = null;
  };
  GR.onTheme = function () { if (st) { st.dirty = true; drawNeat(); buildLegend(); } };
  GR.onPlates = function () { if (st) st.dirty = true; };

  function size() {
    const W = st.host.clientWidth, H = st.host.clientHeight;
    PLATES.size(st.cv, W, H); PLATES.size(st.neat, W, H);
    st.W = W; st.H = H; st.dirty = true;
    drawNeat();
  }

  // world units → css px at zoom z: px = (w - cam) * z * base
  const base = () => Math.min(st.W, st.H) / ((G.bounds[3] - G.bounds[1]) * 1.06);
  // the free area of the sheet: below the title block, clear of the frame, between the legend and the caption
  function free() {
    const hr = st.head.getBoundingClientRect(), wr = st.wrap.getBoundingClientRect(), lr = st.legend.getBoundingClientRect(), cr = st.cap.getBoundingClientRect();
    const top = Math.max(40, hr.bottom - wr.top + 18), bottom = st.H - 34;
    const left = st.nohud ? 40 : Math.max(40, lr.right - wr.left + 16), right = st.nohud ? st.W - 40 : Math.min(st.W - 40, cr.left - wr.left - 16);
    return { top, bottom, left, right };
  }
  function fitZ() {
    const [x0, y0, x1, y1] = G.bounds, b = base(), f = free();
    return Math.min((f.bottom - f.top) / ((y1 - y0) * 1.04 * b), (f.right - f.left) / ((x1 - x0) * 1.04 * b));
  }
  function fit(anim) {
    const [x0, y0, x1, y1] = G.bounds, f = free(), z = fitZ(), k = base() * z;
    // put the map's centre at the free area's centre
    st.tgt.z = z;
    st.tgt.x = (x0 + x1) / 2 - ((f.left + f.right) / 2 - st.W / 2) / k;
    st.tgt.y = (y0 + y1) / 2 - ((f.top + f.bottom) / 2 - st.H / 2) / k;
    if (!anim) Object.assign(st.cam, st.tgt);
    st.dirty = true;
  }
  const toScreen = (i) => { const k = base() * st.cam.z; return [(G.X[i] - st.cam.x) * k + st.W / 2, (G.Y[i] - st.cam.y) * k + st.H / 2]; };
  const toWorld = (sx, sy) => { const k = base() * st.cam.z; return [(sx - st.W / 2) / k + st.cam.x, (sy - st.H / 2) / k + st.cam.y]; };

  /* ================= the neat line: a chart border whose graduations are the real scale ================= */
  function drawNeat() {
    if (!st) return;
    const c = st.neat, g = c.getContext('2d'), dpr = SCR.dpr(), u = SCR.u(), W = st.W, H = st.H;
    g.clearRect(0, 0, c.width, c.height);
    const ink = PLATES.ink('--k');
    g.fillStyle = ink;
    const R = (x, y, w, hh) => g.fillRect(Math.round(x * dpr), Math.round(y * dpr), Math.max(u, Math.round(w * dpr)), Math.max(u, Math.round(hh * dpr)));
    const m = 14, bw = 5;          // margin, border width
    R(m, m, W - 2 * m, 1); R(m, H - m, W - 2 * m + 1, 1); R(m, m, 1, H - 2 * m); R(W - m, m, 1, H - 2 * m);
    R(m + bw, m + bw, W - 2 * (m + bw), 1); R(m + bw, H - m - bw, W - 2 * (m + bw) + 1, 1); R(m + bw, m + bw, 1, H - 2 * (m + bw)); R(W - m - bw, m + bw, 1, H - 2 * (m + bw));
    ropes(g, R);
    // graduations: alternate filled segments, one segment = 0.05 world units at the current zoom
    const k = base() * st.cam.z, step = 0.05 * k;
    if (step < 6) return;
    const ox = ((-st.cam.x * k + W / 2) % (2 * step) + 2 * step) % (2 * step), oy = ((-st.cam.y * k + H / 2) % (2 * step) + 2 * step) % (2 * step);
    for (let x = ox - 2 * step; x < W; x += 2 * step) {
      const a = Math.max(m + bw, x), b = Math.min(W - m - bw, x + step);
      if (b > a) { R(a, m + 1, b - a, bw - 1); R(a, H - m - bw + 1, b - a, bw - 1); }
    }
    for (let y = oy - 2 * step; y < H; y += 2 * step) {
      const a = Math.max(m + bw, y), b = Math.min(H - m - bw, y + step);
      if (b > a) { R(m + 1, a, bw - 1, b - a); R(W - m - bw + 1, a, bw - 1, b - a); }
    }
  }

  // resolution is the zoom: the tone is printed at a 6-px cell far away and a 1-px cell close up
  const cellOf = z => (z < 0.6 ? 6 : z < 1.5 ? 4 : z < 3 ? 3 : z < 7 ? 2 : 1);

  // Ropes: one per pair of grounds, a chain of carbon squares whose size counts the lines between them.
  // They carry the far and middle views; once both grounds fill the window the single lines take over.
  function ropes(g, R) {
    st.ropeMid = [];
    const z = st.cam.z;
    if (z >= 6 || !G.ropes.length) return;
    const k = base() * z, fade = z < 4 ? 1 : (6 - z) / 2, many = z < 1.5 ? 18 : 28;
    const bay = SCR.maps.bayer.t, sel = st.sel >= 0 ? G.t.nodeCluster[st.sel] : -1;
    const top = G.ropes[0].n;
    G.ropes.slice(0, many).forEach((rp, ri) => {
      if (rp.n < 3) return;
      const A0 = G.cl[rp.a], B0 = G.cl[rp.b];
      if (sel >= 0 && rp.a !== sel && rp.b !== sel) return;
      const ax = (A0.x - st.cam.x) * k + st.W / 2, ay = (A0.y - st.cam.y) * k + st.H / 2;
      const bx = (B0.x - st.cam.x) * k + st.W / 2, by = (B0.y - st.cam.y) * k + st.H / 2;
      const L = Math.hypot(bx - ax, by - ay), ra = Math.max(10, A0.r * k * 0.9), rb = Math.max(10, B0.r * k * 0.9);
      if (L < ra + rb + 12) return;
      // in the middle distance a rope must have at least one of its grounds on the sheet
      const on = (x, y) => x > 0 && y > 0 && x < st.W && y < st.H;
      if (z >= 1.5 && !on(ax, ay) && !on(bx, by)) return;
      const sz = Math.max(2, Math.min(6, Math.round(0.5 + 1.1 * Math.log2(rp.n / top * 64)))), gap = sz + 6;
      const ux = (bx - ax) / L, uy = (by - ay) / L;
      st.ropeMid.push([(ax + ux * ra + bx - ux * rb) / 2, (ay + uy * ra + by - uy * rb) / 2 - sz - 6, rp.n]);
      let q = 0;
      for (let d = ra; d <= L - rb; d += gap, q++) {
        const x = ax + ux * d, y = ay + uy * d;
        if (x < -10 || y < -10 || x > st.W + 10 || y > st.H + 10) continue;
        if (fade < 1 && bay[(q * 3 + ri) % 64] > fade) continue;
        R(Math.round(x - sz / 2), Math.round(y - sz / 2), sz, sz);
      }
      void top;
    });
  }

  /* ================= render ================= */
  function render() {
    const { gl, P, vaoF, vaoE, vaoN } = st.gl, c = gl.gl || gl;
    const GLc = st.gl.gl, dpr = SCR.dpr(), u = SCR.u();
    const Wd = st.cv.width, Hd = st.cv.height;
    GLc.viewport(0, 0, Wd, Hd);
    GLc.clearColor(0, 0, 0, 0); GLc.clear(GLc.COLOR_BUFFER_BIT);
    const zoom = base() * st.cam.z * dpr;                     // world → device px
    const cam = [Math.round(st.cam.x * zoom) / zoom, Math.round(st.cam.y * zoom) / zoom];   // camera on whole device pixels
    const ink = n => PLATES.hex(PLATES.ink(n));
    const plates = PP.state.plates, pl = [plates.k ? 1 : 0, plates.h ? 1 : 0, (plates.claude || plates.codex || plates.antigravity) ? 1 : 0];
    const sel = st.sel >= 0 ? 1 : 0;
    // fog (decoration)
    if (st.fog) {
      GLc.useProgram(P.field.p); const U = P.field.u;
      GLc.uniform2f(U.uRes, Wd, Hd); GLc.uniform2f(U.uCam, cam[0], cam[1]); GLc.uniform1f(U.uZoom, zoom);
      GLc.uniform4fv(U.uFRect, G.field.rect); GLc.uniform1i(U.uField, 2); GLc.uniform1i(U.uBayer, 0); GLc.uniform1i(U.uBlue, 1);
      GLc.uniform3fv(U.uK, ink('--k')); GLc.uniform3fv(U.uH, ink('--h')); GLc.uniform3fv(U.uM, ink('--m')); GLc.uniform3fv(U.uPaper, ink('--paper'));
      GLc.uniform1f(U.uU, u); GLc.uniform1f(U.uCell, cellOf(st.cam.z)); GLc.uniform3fv(U.uPlates, pl);
      GLc.uniform1f(U.uNight, document.body.classList.contains('night') ? 1 : 0);
      const z0 = st.cam.z, tone = z0 < 1.2 ? 1.75 : z0 < 4 ? 1.75 - (z0 - 1.2) / 2.8 * 1.15 : z0 < 9 ? 0.6 - (z0 - 4) / 5 * 0.5 : 0.1;
      GLc.uniform1f(U.uGain, tone * (sel ? (z0 > 4 ? 0.2 : 0.5) : 1));
      GLc.bindVertexArray(vaoF); GLc.drawArrays(GLc.TRIANGLES, 0, 3);
    }
    // semantic zoom: how many lines are shown, how big a thing is
    const z = st.cam.z;
    // far: only the bridges; mid: the strongest 2–3 per cent with both ends in view; near: more as you come close
    const share = z < 1.5 ? 0 : z < 4 ? 0.02 : Math.min(1, 0.02 * Math.pow(z / 4, 1.3));
    const lod = share <= 0 ? 0.9999 : share >= 1 ? 0 : G.impQ[Math.floor((1 - share) * (G.m - 1))];
    const scale = Math.max(0.3, Math.min(2.4, Math.pow(z, 0.62) * 0.7));
    GLc.useProgram(P.edge.p); let U = P.edge.u;
    GLc.uniform2f(U.uRes, Wd, Hd); GLc.uniform2f(U.uCam, cam[0], cam[1]); GLc.uniform1f(U.uZoom, zoom);
    GLc.uniform1f(U.uLod, lod); GLc.uniform1f(U.uFar, z < 1.5 ? 1 : 0); GLc.uniform1f(U.uMaxLen, Math.max(Wd, Hd) * 0.6); GLc.uniform1f(U.uYear, st.yearCut); GLc.uniform1f(U.uSel, sel); GLc.uniform1f(U.uU, u);
    GLc.uniform3fv(U.uK, ink('--k')); GLc.uniform3fv(U.uH, ink('--h')); GLc.uniform3fv(U.uM, ink('--m'));
    GLc.uniform1i(U.uBayer, 0); GLc.uniform3fv(U.uPlates, pl);
    GLc.bindVertexArray(vaoE); GLc.drawArrays(GLc.LINES, 0, G.m * 2);
    GLc.useProgram(P.node.p); U = P.node.u;
    GLc.uniform2f(U.uRes, Wd, Hd); GLc.uniform2f(U.uCam, cam[0], cam[1]); GLc.uniform1f(U.uZoom, zoom);
    GLc.uniform1f(U.uScale, scale); GLc.uniform1f(U.uYear, st.yearCut); GLc.uniform1f(U.uSel, sel); GLc.uniform1f(U.uU, u);
    GLc.uniform1f(U.uHot, st.hov);
    GLc.uniform3fv(U.uK, ink('--k')); GLc.uniform3fv(U.uH, ink('--h')); GLc.uniform3fv(U.uM, ink('--m')); GLc.uniform3fv(U.uPaper, ink('--paper'));
    GLc.uniform1i(U.uBayer, 0); GLc.uniform1i(U.uBlue, 1); GLc.uniform3fv(U.uPlates, pl);
    GLc.bindVertexArray(vaoN); GLc.drawArrays(GLc.POINTS, 0, G.n);
    GLc.bindVertexArray(null);
    void c;
  }

  /* ================= labels: semantic zoom in the voices things belong to ================= */
  function labelEl(i) {
    let el = st.labelPool[i];
    if (!el) { el = st.labelPool[i] = h('div', { class: 'gl' }); st.labels.append(el); }
    return el;
  }
  function voiceOf(i) { return PROV[G.t.nodeProvenance[i]]; }
  function excerpt(ref) {
    if (!ref) return '';
    const typ = A.typeOf(ref);
    if (!/^(block|passage|annotation|memory|chapter|hypothesis|discovery|interpretation)$/.test(typ)) return '';
    const it = A.get(ref);
    let s = typ === 'annotation' ? (it.note || it.quote) : typ === 'hypothesis' ? it.claim : typ === 'discovery' ? it.thesis : typ === 'interpretation' ? it.text : A.textOf(ref);
    s = (s || '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    return s.length > 92 ? s.slice(0, 90).replace(/\s+\S*$/, '') + '…' : s;
  }
  function labels() {
    const z = st.cam.z, used = [], pool = st.labelPool;
    let k = 0;
    const occ = new Set(), CELL = 10;
    const free = (x, y, w, hh) => { for (let a = Math.floor(x / CELL); a <= Math.floor((x + w) / CELL); a++) for (let b = Math.floor(y / CELL); b <= Math.floor((y + hh) / CELL); b++) if (occ.has(a * 9973 + b)) return false; return true; };
    const take = (x, y, w, hh) => { for (let a = Math.floor(x / CELL); a <= Math.floor((x + w) / CELL); a++) for (let b = Math.floor(y / CELL); b <= Math.floor((y + hh) / CELL); b++) occ.add(a * 9973 + b); };
    // keep the furniture clear
    take(0, 0, 640, 70); take(st.W - 330, st.H - 250, 330, 250); take(0, st.H - 210, 440, 210);
    // grounds: the cluster names
    const kz = base() * z;
    // Declutter: every ground's dense core is reserved first, so no name is printed across a ground.
    // Then the names are placed, largest ground first, at the first clear spot around their own ground
    // (eight directions, three distances, large then small type); no two names may overlap.
    if (z < 5) {
      const scr = G.cl.map(c => [(c.x - st.cam.x) * kz + st.W / 2, (c.y - st.cam.y) * kz + st.H / 2, Math.max(8, c.r * kz)]);
      scr.forEach(([x, y, r]) => { const q = r * 0.95; take(x - q, y - q, 2 * q, 2 * q); });
      const DIR = [[0, 1], [0, -1], [1, 0], [-1, 0], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
      G.cl.map((c, ci) => ci).sort((p, q) => G.cl[q].size - G.cl[p].size).forEach(ci => {
        const c = G.cl[ci], [cx, cy, r] = scr[ci];
        if (cx < 20 || cy < 20 || cx > st.W - 20 || cy > st.H - 20) return;
        const sizes = z < 2.2 && c.size > 150 ? [true, false] : [false];
        for (const big of sizes) for (const m of [1, 1.45, 2]) for (const [dx, dy] of DIR) {
          const w = c.name.length * (big ? 13.2 : 6.6) + 10, hh = big ? 24 : 14;
          const sx = cx + dx * (r * 1.05 * m + w / 2 + 4), sy = cy + dy * (r * 1.05 * m + hh / 2 + 4);
          const x0 = sx - w / 2, y0 = sy - hh / 2;
          if (x0 < 20 || y0 < 20 || x0 + w > st.W - 20 || y0 + hh > st.H - 20 || !free(x0, y0, w, hh)) continue;
          take(x0 - 3, y0 - 2, w + 6, hh + 4);
          const el = labelEl(k++);
          el.className = 'gl ground ' + (big ? 'bit2' : 'bit');
          el.textContent = c.name;
          el.style.transform = `translate(${Math.round(x0 + 5)}px, ${Math.round(y0)}px)`;
          el.hidden = false;
          return;
        }
      });
    }
    // ropes: the count, at the middle of the heaviest ones
    if (z >= 1.2 && z < 6 && st.sel < 0 && st.fog !== null) st.ropeMid.slice(0, 14).forEach(([mx, my, nn]) => {
      const w = String(nn).length * 7 + 8;
      if (mx < 30 || my < 30 || mx > st.W - 40 || my > st.H - 30 || !free(mx - w / 2, my - 7, w, 14)) return;
      take(mx - w / 2, my - 7, w, 14);
      const el = labelEl(k++); el.className = 'gl rope bit'; el.textContent = '×' + nn;
      el.style.transform = `translate(${Math.round(mx - w / 2)}px, ${Math.round(my - 7)}px)`; el.hidden = false;
    });
    // things
    if (z >= 1.6 || st.sel >= 0) {
      const max = st.sel >= 0 ? 36 : z < 3 ? 16 : z < 7 ? 30 : z < 14 ? 44 : 70, near = z >= 12 || st.sel >= 0;
      const cands = st.sel >= 0 ? [st.sel].concat(st.inc.drawn.map(d => d.j)) : G.order;
      let placed = 0;
      for (let q = 0; q < cands.length && placed < max && q < 2600; q++) {
        const i = cands[q];
        if (G.t.nodeYear[i] > st.yearCut) continue;
        const nd = G.g.nodes[i];
        if (st.sel < 0 && !nd.ref && z < 9) continue;
        if (st.sel < 0 && G.t.nodeWeight[i] < (z < 3 ? 0.5 : z < 7 ? 0.28 : 0) && !nd.ref) continue;
        const [sx, sy] = toScreen(i);
        if (sx < 30 || sy < 30 || sx > st.W - 40 || sy > st.H - 30) continue;
        const v = voiceOf(i), ex = near && nd.ref ? excerpt(nd.ref) : '';
        let lab = nd.label.length > 46 ? nd.label.slice(0, 44).replace(/\s+\S*$/, '') + '…' : nd.label;
        const w = Math.min(260, Math.max(lab.length * 7.6, ex ? Math.min(ex.length, 46) * 6.8 : 0)) + 12, hh = (ex ? 52 : 18) + (near ? 14 : 0);
        const ox = sx + 7, oy = sy - 9;
        if (!free(ox, oy, w, hh) && i !== st.sel) continue;
        take(ox, oy, w, hh);
        const el = labelEl(k++);
        el.className = 'gl thing v-' + v + (i === st.sel ? ' sel' : '') + (ex ? ' ex' : '') + (nd.ref ? ' real' : ' grown');
        el.innerHTML = (near || i === st.sel ? `<span class="k bit">${esc((TYPE_NAME[nd.type] || nd.type).replace(/^AN? /, ''))}${nd.ref ? '' : ' · GROWN'}</span>` : '') + `<span class="t">${esc(lab)}</span>` + (ex ? `<span class="x">${esc(ex)}</span>` : '');
        el.style.transform = `translate(${Math.round(ox)}px, ${Math.round(oy)}px)`;
        el.hidden = false;
        placed++;
      }
    }
    for (let j = k; j < pool.length; j++) if (pool[j]) pool[j].hidden = true;
    void used;
  }

  function neighbours(i) {
    const t = G.t, out = [];
    for (let k = t.adjOffsets[i]; k < t.adjOffsets[i + 1]; k++) out.push(t.adjNeighbors[k]);
    return out.sort((a, b) => (G.g.nodes[b].ref ? 1 : 0) - (G.g.nodes[a].ref ? 1 : 0) || t.nodeWeight[b] - t.nodeWeight[a]);
  }

  /* ================= selection ================= */
  // A hub may hold hundreds of lines. Draw at most CAP of them, taken in turn from each group of
  // (kind of relation × ground it leads to), so every group is represented; the rest are listed.
  const CAP = 40;
  function incident(i) {
    const t = G.t, groups = new Map();
    for (let k = t.adjOffsets[i]; k < t.adjOffsets[i + 1]; k++) {
      const e = t.adjEdges[k], j = t.adjNeighbors[k], prov = G.g.provenances[t.edgeProvenance[e]];
      const style = prov === 'book' ? 0 : prov === 'human' ? 1 : prov === 'claude' ? 2 : prov === 'codex' ? 3 : 4;
      const kind = G.g.edgeKinds[t.edgeKind[e]], to = t.nodeCluster[j];
      const key = kind + '|' + style + '|' + to;
      if (!groups.has(key)) groups.set(key, { kind, style, to, conf: 0, list: [] });
      const gr = groups.get(key); gr.list.push({ e, j }); gr.conf += t.edgeConfidence[e];
    }
    const out = [...groups.values()];
    out.forEach(gr => { gr.conf /= gr.list.length; gr.list.sort((a, b) => (G.g.nodes[b.j].ref ? 1 : 0) - (G.g.nodes[a.j].ref ? 1 : 0) || t.nodeWeight[b.j] - t.nodeWeight[a.j]); gr.drawn = 0; });
    out.sort((a, b) => b.list.length - a.list.length);
    const drawn = [];
    for (let round = 0; drawn.length < CAP; round++) {
      let took = false;
      for (const gr of out) { if (drawn.length >= CAP) break; if (round < gr.list.length) { drawn.push(gr.list[round]); gr.drawn++; took = true; } }
      if (!took) break;
    }
    return { groups: out, drawn, total: t.adjOffsets[i + 1] - t.adjOffsets[i] };
  }
  function relight() {
    const { gl, eLit, nLit } = st.gl;
    const nl = new Float32Array(G.n), el = new Float32Array(G.m * 2);
    if (st.inc) { nl[st.sel] = 2; st.inc.drawn.forEach(({ e, j }) => { nl[j] = Math.max(nl[j], 1); el[2 * e] = el[2 * e + 1] = 1; }); }
    if (st.hov >= 0 && st.hov !== st.sel) incident(st.hov).drawn.forEach(({ e }) => { el[2 * e] = el[2 * e + 1] = 1; });
    gl.bindBuffer(gl.ARRAY_BUFFER, nLit); gl.bufferSubData(gl.ARRAY_BUFFER, 0, nl);
    gl.bindBuffer(gl.ARRAY_BUFFER, eLit); gl.bufferSubData(gl.ARRAY_BUFFER, 0, el);
    st.dirty = true;
  }
  function select(i, quiet) {
    st.sel = i;
    st.inc = i >= 0 ? incident(i) : null;
    relight();
    caption();
    if (!quiet && i >= 0) { const id = G.g.nodes[i].id; history.replaceState(null, '', location.search + '#graph/' + id); if (PP.cur) PP.cur.arg = id; }
    if (i < 0 && !quiet) { history.replaceState(null, '', location.search + '#graph'); if (PP.cur) PP.cur.arg = ''; }
  }

  function focusOn(id, first) {
    let i = G.byId.has(id) ? G.byId.get(id) : -1;
    if (i < 0) { const e = A.entry(id); const p = e && (typeof e.parent === 'string' ? e.parent : null); if (p && G.byId.has(p)) i = G.byId.get(p); }
    if (i < 0) return;
    select(i, true);
    // arriving: start close on the cell, then pull back until its neighbourhood is in view
    st.tgt.x = G.X[i] + (st.W > 1300 ? 0.02 : 0); st.tgt.y = G.Y[i]; st.tgt.z = 9;
    if (first) { st.cam.x = G.X[i]; st.cam.y = G.Y[i]; st.cam.z = 26; }
    st.dirty = true;
  }

  /* ================= caption & legend ================= */
  function lineSpec(style, conf, w = 46) {
    const c = h('canvas', { class: 'spec' });
    const dpr = SCR.dpr(), u = SCR.u(), W = Math.round(w * dpr), H = Math.round(7 * dpr);
    c.width = W; c.height = H; c.style.width = W / dpr + 'px'; c.style.height = H / dpr + 'px';
    const g = c.getContext('2d'), y = Math.floor(H / 2);
    g.fillStyle = PLATES.ink(style === 0 ? '--k' : style === 1 ? '--h' : style === 9 ? '--k' : '--m');
    const hash = n => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };
    for (let a = 0; a < W / u; a++) {
      let on = true;
      if (style === 2) on = a % Math.round(7 - 5 * conf) < 1;
      else if (style === 3) on = a % 9 < Math.max(1, Math.round(9 * conf));
      else if (style === 4) on = hash(a * 1.618 + 3) < conf;
      if (style === 9) { const third = Math.floor(a / (W / u / 3)); g.fillStyle = PLATES.ink(['--k', '--h', '--m'][third]); for (let r = -3; r <= 3; r++) if (SCR.maps.bayer.t[((r + 8) % 8) * 8 + (a % 8)] < 0.3) g.fillRect(a * u, y + r * u, u, u); continue; }
      if (on) g.fillRect(a * u, y, u, u);
    }
    return c;
  }
  function ropeSpec() {
    const c = h('canvas', { class: 'spec' }), dpr = SCR.dpr(), W = Math.round(46 * dpr), H = Math.round(9 * dpr);
    c.width = W; c.height = H; c.style.width = W / dpr + 'px'; c.style.height = H / dpr + 'px';
    const g = c.getContext('2d'); g.fillStyle = PLATES.ink('--k');
    [2, 3, 4, 5, 6].forEach((sz, i) => g.fillRect(Math.round((1 + i * 9) * dpr), Math.round((4.5 - sz / 2) * dpr), Math.round(sz * dpr), Math.round(sz * dpr)));
    return c;
  }
  function nodeSpec(prov, grown) {
    const c = h('canvas', { class: 'spec n' }), dpr = SCR.dpr(), u = SCR.u(), S = 9, W = S * u;
    c.width = W; c.height = W; c.style.width = W / dpr + 'px'; c.style.height = W / dpr + 'px';
    const g = c.getContext('2d'), cc = (S - 1) / 2;
    g.fillStyle = PLATES.ink(prov === 0 ? '--k' : prov === 1 ? '--h' : '--m');
    const bn = SCR.maps.stipple;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const dx = x - cc, dy = y - cc, inner = Math.abs(dx) < cc - 0.5 && Math.abs(dy) < cc - 0.5;
      let on = true;
      if (prov === 1) on = Math.abs(dx) + Math.abs(dy) <= cc + 0.5;
      if (prov === 2) on = Math.hypot(dx, dy) <= cc + 0.35;
      if (prov === 3) on = !(inner && (x + y) % 2);
      if (prov === 4) on = !(inner && bn.t[(y + 5) * 64 + x + 9] > 0.62);
      if (grown && (x + y) % 2) on = false;
      if (on) g.fillRect(x * u, y * u, u, u);
    }
    return c;
  }
  function buildLegend() {
    const L = st.legend; L.innerHTML = '';
    const row = (spec, text, st8) => h('div', { class: 'lr', 'data-st': st8 }, spec, h('span', null, text));
    L.append(
      h('div', { class: 'bit lt' }, 'A LINE IS A RELATIONSHIP'),
      row(lineSpec(0), 'SOLID · A BOOK ASSERTED IT', 'EVERY LINE IS AN EDGE IN THE DATA · SOLID CARBON: CONTAINS, WROTE, CITES, FROM THE BOOKS'),
      row(lineSpec(1), 'SOLID · SHE ASSERTED IT', 'SOLID BLUE: HER NOTES, LINKS, ECHOES, DRAFTS'),
      row(lineSpec(2, 0.6), 'DOTTED · CLAUDE INFERRED IT', 'BROKEN IN CLAUDE’S SCREEN · THE SHARE OF INK IS ITS CONFIDENCE'),
      row(lineSpec(3, 0.6), 'DASHED · CODEX INFERRED IT', 'BROKEN IN CODEX’S SCREEN · THE SHARE OF INK IS ITS CONFIDENCE'),
      row(lineSpec(4, 0.6), 'STIPPLED · ANTIGRAVITY', 'BROKEN IN ANTIGRAVITY’S SCREEN · THE SHARE OF INK IS ITS CONFIDENCE'),
      row(ropeSpec(), 'ROPE · HOW MANY LINES JOIN TWO GROUNDS', 'FAR AND MIDDLE DISTANCE: ONE ROPE PER PAIR OF GROUNDS · THE SQUARE GROWS WITH THE COUNT'),
      h('div', { class: 'bit lt' }, 'TONE COUNTS THINGS'),
      row(lineSpec(9), st.fog ? 'THREE SEPARATIONS · D LIFTS THEM' : 'TONE LIFTED · D RESTORES IT', 'BOOK IN AN ORDERED SCREEN, HERS IN AN AM DOT, THE MACHINES’ IN STIPPLE · CELL 6 PX FAR, 1 PX NEAR'),
      h('div', { class: 'bit lt' }, 'A MARK IS A THING'),
      h('div', { class: 'lr', 'data-st': 'ON FILE: A PAGE IS BEHIND IT · GROWN: MADE BY THE GENERATOR, HALF ITS INK' }, nodeSpec(0), h('span', null, 'ON FILE'), nodeSpec(0, true), h('span', null, 'GROWN, PRINTED HALF')),
      h('div', { class: 'lr marks' }, [0, 1, 2, 3, 4].map(p => h('span', { 'data-st': ['A BOOK’S THING: SOLID SQUARE', 'HERS: A LOZENGE', 'CLAUDE’S: A ROUND DOT', 'CODEX’S: HATCHED', 'ANTIGRAVITY’S: STIPPLED'][p] }, nodeSpec(p), ['BOOK', 'HER', 'CL', 'CX', 'AG'][p]))));
    L.querySelectorAll('.lr span, .lt').forEach(e => e.classList.add('bit'));
  }

  function caption() {
    const C = st.cap; C.innerHTML = '';
    if (st.sel < 0) {
      const s = G.g.stats;
      C.append(h('div', { class: 'bit q' }, 'NOTHING SELECTED · CLICK A THING'),
        h('div', { class: 'cap-intro' }, 'Her archive as one press proof: every book, passage, note, memory and scene she has kept, and every relationship between them, at one mark per thing. Hers in blue, the books’ in carbon, the machines’ in their screens. Come close and the screen gets finer.'),
        h('div', { class: 'bit q cap-st' }, `${s.byProvenance.book.toLocaleString('en-GB')} BOOK · ${s.byProvenance.human.toLocaleString('en-GB')} HERS · ${(s.byProvenance.claude + s.byProvenance.codex + s.byProvenance.antigravity).toLocaleString('en-GB')} MACHINE · ${s.byKind.inferred.toLocaleString('en-GB')} INFERRED LINES`));
      return;
    }
    const i = st.sel, nd = G.g.nodes[i], v = voiceOf(i), t = G.t, inc = st.inc;
    const ex = nd.ref ? excerpt(nd.ref) : '';
    // groups by kind and hand, each naming the grounds it leads to
    const byKind = new Map();
    inc.groups.forEach(gr => { const k = gr.kind + '|' + gr.style; if (!byKind.has(k)) byKind.set(k, { kind: gr.kind, style: gr.style, conf: 0, n: 0, drawn: 0, to: [] }); const b = byKind.get(k); b.n += gr.list.length; b.drawn += gr.drawn; b.conf += gr.conf * gr.list.length; b.to.push([G.cl[gr.to].name, gr.list.length]); });
    const rows = [...byKind.values()].sort((a, b) => b.n - a.n);
    C.append(
      h('div', { class: 'bit q' }, `${TYPE_NAME[nd.type] || nd.type.toUpperCase()} · ${v === 'human' ? 'HERS' : v === 'book' ? 'THE BOOK’S' : PP.agentName[v] + '’S'} · ${nd.year}${nd.ref ? ' · ON FILE' : ' · GROWN, NOT ON FILE'}`),
      h('div', { class: 'cap-t v-' + v + (nd.ref ? '' : ' grown') }, nd.label),
      ex ? h('div', { class: 'cap-x v-' + v }, ex) : '',
      h('div', { class: 'bit q cap-n' }, inc.total > inc.drawn.length ? `${inc.total} LINES · ${inc.drawn.length} DRAWN, ONE FROM EACH GROUP IN TURN · THE REST LISTED` : `${inc.total} LINES · ALL DRAWN`),
      h('div', { class: 'cap-g' }, rows.slice(0, 6).map(gr => {
        const to = gr.to.sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]).join(', ') + (gr.to.length > 2 ? ` +${gr.to.length - 2}` : '');
        return h('div', { class: 'cg' }, lineSpec(gr.style, gr.conf / gr.n, 30), h('span', { class: 'bit' }, `${KIND_SAY[gr.kind]} ${gr.n}${gr.drawn < gr.n ? ' (' + gr.drawn + ' DRAWN)' : ''}${gr.style >= 2 ? ' · CONF ' + (gr.conf / gr.n).toFixed(2) : ''} → ${to.toUpperCase()}`));
      }), rows.length > 6 ? h('div', { class: 'bit q' }, `+ ${rows.slice(6).reduce((a, r) => a + r.n, 0)} MORE IN ${rows.length - 6} SMALLER GROUPS`) : ''),
      h('div', { class: 'bit q cap-go' }, nd.ref && PP.hrefOf(nd.ref) ? 'ENTER OPENS IT · ESC LETS GO' : 'GROWN AROUND THE ARCHIVE · ENTER SAYS SO · ESC LETS GO'));
  }

  /* ================= interaction ================= */
  function pick(sx, sy, r = 9) {
    const k = base() * st.cam.z;
    let best = -1, bd = r * r;
    const order = G.order;
    for (let q = 0; q < G.n; q++) {
      const i = order[q];
      if (G.t.nodeYear[i] > st.yearCut) continue;
      const dx = (G.X[i] - st.cam.x) * k + st.W / 2 - sx, dy = (G.Y[i] - st.cam.y) * k + st.H / 2 - sy, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  function wire() {
    const cv = st.hot;
    let drag = null;
    const local = e => { const r = st.wrap.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    st.wrap.addEventListener('mousedown', e => {
      if (e.target.closest('.gr-leg, .gr-cap, a, button')) return;
      if (st.ambient) { ambient(false); return; }
      const [x, y] = local(e);
      drag = { x, y, cx: st.tgt.x, cy: st.tgt.y, moved: 0, t: performance.now(), lx: x, ly: y };
      e.preventDefault();
    });
    window.addEventListener('mousemove', st.onMove = e => {
      if (!st) return;
      const [x, y] = local(e);
      if (drag) {
        const k = base() * st.cam.z;
        drag.moved += Math.abs(x - drag.lx) + Math.abs(y - drag.ly);
        st.vel.x = -(x - drag.lx) / k; st.vel.y = -(y - drag.ly) / k; drag.lx = x; drag.ly = y;
        st.tgt.x = drag.cx - (x - drag.x) / k; st.tgt.y = drag.cy - (y - drag.y) / k;
        st.cam.x = st.tgt.x; st.cam.y = st.tgt.y; st.dirty = true;
        return;
      }
      if (x < 0 || y < 0 || x > st.W || y > st.H) return;
      const i = pick(x, y);
      if (i !== st.hov) {
        st.hov = i; relight();
        if (i >= 0) { const nd = G.g.nodes[i]; PP.status(`${nd.label.toUpperCase().slice(0, 70)} · ${TYPE_NAME[nd.type] || nd.type} · ${PROV[G.t.nodeProvenance[i]].toUpperCase()} · ${nd.year} · ${G.t.nodeDegree[i]} LINES`); st.wrap.style.cursor = 'pointer'; }
        else { PP.status(''); st.wrap.style.cursor = ''; }
      }
    });
    window.addEventListener('mouseup', st.onUp = e => {
      if (!st || !drag) return;
      const d = drag; drag = null;
      if (d.moved < 4) { const [x, y] = local(e); const i = pick(x, y); select(i); }
      else { st.tgt.x += st.vel.x * 6; st.tgt.y += st.vel.y * 6; }
    });
    st.wrap.addEventListener('wheel', e => {
      e.preventDefault();
      if (st.ambient) ambient(false);
      const [x, y] = local(e);
      const [wx, wy] = toWorld(x, y);
      const f = Math.exp(-e.deltaY * 0.0016);
      const nz = Math.max(0.55, Math.min(60, st.tgt.z * f));
      // keep the world point under the cursor fixed (against the target camera)
      const kt = base() * nz;
      st.tgt.x = wx - (x - st.W / 2) / kt; st.tgt.y = wy - (y - st.H / 2) / kt; st.tgt.z = nz;
      st.dirty = true;
    }, { passive: false });
    st.wrap.addEventListener('dblclick', e => { const [x, y] = local(e); const i = pick(x, y); if (i >= 0) open(i); });
    st.ro = new ResizeObserver(() => { if (st) size(); });
    st.ro.observe(st.host);

    void cv;
  }

  async function open(i) {
    const nd = G.g.nodes[i];
    if (!nd.ref || !PP.hrefOf(nd.ref)) {
      // the answer is printed where you pressed: a slug beside the mark
      const [sx, sy] = toScreen(i);
      if (st.slug) st.slug.remove();
      st.slug = h('div', { class: 'gr-slug bit', style: { transform: `translate(${Math.round(sx + 10)}px, ${Math.round(sy - 20)}px)` } },
        h('b', null, 'GROWN · NOTHING TO OPEN'), h('span', null, `MADE BY THE GENERATOR AROUND ${G.cl[G.t.nodeCluster[i]].name.toUpperCase()} · NO PAGE IS BEHIND IT`));
      st.wrap.append(st.slug);
      const me = st.slug; setTimeout(() => me.remove(), 2600);
      PP.status('GROWN AROUND THE ARCHIVE · THERE IS NO PAGE BEHIND IT', 2400);
      return;
    }
    // the cell develops back into a page: it grows in steps from its own position to the page
    const [sx, sy] = toScreen(i), r = st.wrap.getBoundingClientRect();
    const el = document.createElement('i'); el.style.color = PLATES.ink(voiceOf(i) === 'human' ? '--h' : voiceOf(i) === 'book' ? '--k' : '--m');
    document.getElementById('fly').append(el);
    const to = { left: r.left + r.width * 0.3, top: r.top + 40, width: 590, height: r.height - 80 };
    await SCR.steps(6, (k, n) => {
      const tt = k / n, e = tt * tt;
      const w = 4 + (to.width - 4) * e, hh = 4 + (to.height - 4) * e;
      const cx = r.left + sx + (to.left + to.width / 2 - r.left - sx) * e, cy = r.top + sy + (to.top + to.height / 2 - r.top - sy) * e;
      el.style.left = Math.round(cx - w / 2) + 'px'; el.style.top = Math.round(cy - hh / 2) + 'px';
      el.style.width = Math.round(w) + 'px'; el.style.height = Math.round(hh) + 'px';
      SCR.fill(el, 'bayer', 0.9 - tt * 0.75, [1, 1, 2, 4, 8, 8][k - 1]);
    });
    el.remove();
    PP.open(nd.ref);
  }

  /* ================= ambient: the archive accretes, year by year; the camera drifts ================= */
  function ambient(on) {
    if (!st) return;
    st.ambient = on;
    st.wrap.classList.toggle('ambient', on);
    if (on) {
      select(-1, true);
      PP.trim(true);
      st.amb = { t0: performance.now(), x: st.cam.x, y: st.cam.y };
      st.yearCut = 2010.5;
      history.replaceState(null, '', location.search + '#graph/ambient'); if (PP.cur) PP.cur.arg = 'ambient';
    } else {
      st.yearCut = 9999; st.year.textContent = ''; st.ambCap.hidden = true;
      PP.trim(false);
      history.replaceState(null, '', location.search + '#graph'); if (PP.cur) PP.cur.arg = '';
    }
    st.dirty = true;
  }
  function ambientTick(now) {
    const a = st.amb, T = (now - a.t0) / 1000;
    // sixteen years in thirty-two seconds, held for eight, then again
    const cyc = T % 40, yr = cyc < 32 ? 2011 + Math.floor(cyc / 2) : 2026;
    const cut = cyc < 32 ? 2011 + cyc / 2 : 2026.99;
    const stepped = Math.floor(cut * 12) / 12;                // the archive grows by months, in steps
    if (stepped !== st.yearCut) { st.yearCut = stepped; st.dirty = true; }
    st.year.textContent = String(yr);
    const [x0, y0, x1, y1] = G.bounds, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    st.tgt.x = cx + Math.sin(T * 0.031) * 0.42 + Math.sin(T * 0.013) * 0.15;
    st.tgt.y = cy + Math.sin(T * 0.023 + 1.3) * 0.33;
    st.tgt.z = 2.1 + Math.sin(T * 0.017) * 0.9;
    // now and then, a real thing speaks: its own words, beside its mark
    if (!a.next || now > a.next) {
      a.next = now + 7000;
      const cand = [];
      for (let q = 0; q < 1400 && cand.length < 30; q++) { const i = G.order[(q * 37 + Math.floor(T)) % Math.min(G.n, 1400)]; const nd = G.g.nodes[i]; if (!nd.ref || G.t.nodeYear[i] > st.yearCut) continue; const [sx, sy] = toScreen(i); if (sx < 120 || sy < 140 || sx > st.W - 460 || sy > st.H - 200) continue; const ex = excerpt(nd.ref); if (ex && ex.length > 30) cand.push([i, sx, sy, ex]); }
      st.ambCap.hidden = true;
      if (cand.length) {
        const [i, sx, sy, ex] = cand[Math.floor((T * 7) % cand.length)], nd = G.g.nodes[i];
        st.ambCap.className = 'gr-amb v-' + voiceOf(i);
        st.ambCap.innerHTML = `<i></i><q>${esc(ex)}</q><span class="bit">${esc(nd.label.toUpperCase().slice(0, 60))} · ${nd.year}</span>`;
        st.ambCap.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px)`;
        st.ambCap.hidden = false; st.ambI = i;
      }
    } else if (st.ambI != null && !st.ambCap.hidden) { const [sx, sy] = toScreen(st.ambI); st.ambCap.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px)`; }
  }

  /* ================= loop ================= */
  let lastLab = 0, lastCam = '';
  function loop() {
    if (!st) return;
    const now = performance.now();
    if (st.ambient) ambientTick(now);
    // inertial camera: the hand and the camera move continuously
    const c = st.cam, tg = st.tgt, ease = st.ambient ? 0.02 : 0.16;
    const dx = tg.x - c.x, dy = tg.y - c.y, dz = Math.log(tg.z / c.z);
    if (Math.abs(dx) + Math.abs(dy) > 1e-6 || Math.abs(dz) > 1e-5) {
      c.x += dx * ease; c.y += dy * ease; c.z *= Math.exp(dz * ease);
      st.dirty = true;
    }
    if (st.dirty) {
      render(); drawNeat();
      const key = c.x.toFixed(4) + c.y.toFixed(4) + c.z.toFixed(3) + st.sel + st.yearCut;
      if (key !== lastCam && now - lastLab > 40) { labels(); lastCam = key; lastLab = now; }
      st.dirty = false;
      st.lastDraw = now;
    } else if (key2() !== lastCam) { labels(); lastCam = key2(); }
    st.raf = requestAnimationFrame(loop);
  }
  function key2() { const c = st.cam; return c.x.toFixed(4) + c.y.toFixed(4) + c.z.toFixed(3) + st.sel + st.yearCut; }

  GR.keys = function (e, typing) {
    if (!st || typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (st.ambient && e.key !== 'a') { ambient(false); return true; }
    const k = base() * st.tgt.z, stepPx = 140 / k;
    switch (e.key) {
      case 'ArrowLeft': st.tgt.x -= stepPx; break;
      case 'ArrowRight': st.tgt.x += stepPx; break;
      case 'ArrowUp': st.tgt.y -= stepPx; break;
      case 'ArrowDown': st.tgt.y += stepPx; break;
      case '+': case '=': st.tgt.z = Math.min(60, st.tgt.z * 1.5); break;
      case '-': case '_': st.tgt.z = Math.max(0.55, st.tgt.z / 1.5); break;
      case 'f': select(-1); fit(true); break;
      case 'd': st.fog = !st.fog; buildLegend(); PP.status(st.fog ? 'TONE ON · IT COUNTS THINGS, IT IS NOT A THING' : 'TONE LIFTED · WHAT IS LEFT IS MARKS AND LINES', 2200); break;
      case 'a': ambient(!st.ambient); break;
      case 'Enter': if (st.sel >= 0) open(st.sel); break;
      case 'Escape': if (st.sel >= 0) { select(-1); break; } return false;
      default: return false;
    }
    st.dirty = true;
    return true;
  };
  GR.state = () => st;
  GR.data = () => G;
  GR.build = build;
})();
