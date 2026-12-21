/* Legenda — graph.js : Book VII, The Folding Plate.
 * Everything in the archive on one sheet, at a distance from which most of it cannot be read.
 * WebGL2 for the marks, a 2D sheet for bundles and lettering.
 *
 * Semantic zoom is decipherment, and it is the event of this plate. Every label is first written in
 * the archive's hand, at the true length and outline of its words; when you come near enough, a
 * front passes along it, left to right, and behind the front it is type. Pull back and it is script
 * again. Each thing has its own distance of legibility (the heavier, the further off), so approaching
 * a field is watching it be read.
 *
 * Honesty rule (one sentence, as on the plate): ink is what a person or a book asserted, dotted pencil
 * in an agent's colour is what that agent inferred, a pale hollow mark was grown in the archive's idiom
 * and opens nothing, and the hatching is only drawing.
 *   - fields are hatched in one graphite at 15% ink; neighbouring fields differ by the angle of the
 *     hatch, never by hue; D removes them.
 *   - at a distance, relations between fields are drawn as one bundle per pair of fields, its width the
 *     number of relations (1 px for every N, N on the key); single relations appear only when both ends
 *     are in view, and those of the thing under the cursor.
 */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el;
  const TYPES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
  const TYPE_NAME = { work: 'a work', author: 'an author', passage: 'a passage', note: 'a note', memory: 'a memory entry', scene: 'a scene or chapter', character: 'a character', motif: 'a motif', hypothesis: 'a hypothesis', discovery: 'a graft' };
  const KIND_STYLE = { contains: 0, wrote: 0, annotates: 0, drafts: 0, echoes: 1, cites: 2, recalls: 2, bridges: 3, inferred: 4 };
  const KIND_SAY = { contains: 'contains', wrote: 'wrote', annotates: 'her notes on', drafts: 'drafts', echoes: 'echoes', cites: 'cites', recalls: 'recalls', bridges: 'bridges', inferred: 'inferred' };
  const CACHE = {}; // the graph is grown once for each size
  const WORLD = 1100;
  const Z0 = 0.4;   // ×1
  const HUB = 40;   // a hub shows at most this many relations; the rest are listed
  const SPR = {};   // the bodies, drawn once for each size, light and dpr
  const RW = 1.36;  // a body's unit radius, in field radii

  function grow(N) {
    if (CACHE[N]) return CACHE[N];
    const g = A.makeGraph({ nodes: N, seed: 1 });
    /* each field is laid out as a seed head (Fermat's spiral): the most connected thing at the
       centre, the rest in order of weight outward. Position inside a field encodes rank, nothing else. */
    const D = 8.6, GOLD = Math.PI * (3 - Math.sqrt(5));
    const byC = g.clusters.map(() => []);
    g.nodes.forEach((n) => byC[n.cluster].push(n));
    const spread = Math.sqrt(N / 5000);
    g.clusters.forEach((c, i) => { c.wx = c.x * WORLD * 1.25 * spread; c.wy = -c.y * WORLD * 0.85 * spread; c.wr = D * Math.sqrt(byC[i].length) + 16; });
    // bundles: one per pair of fields, counted (before the layout, so that fields which share much lie together)
    const pairs = new Map();
    g.edges.forEach((e) => {
      const a = g.nodes[e.source].cluster, b = g.nodes[e.target].cluster; if (a === b) return;
      const k = Math.min(a, b) + '|' + Math.max(a, b);
      let p = pairs.get(k); if (!p) { p = { a: Math.min(a, b), b: Math.max(a, b), asserted: 0, inferred: 0, by: {} }; pairs.set(k, p); }
      if (e.kind === 'inferred') { p.inferred++; p.by[e.provenance] = (p.by[e.provenance] || 0) + 1; } else p.asserted++;
    });
    g.bundles = [...pairs.values()];
    // at a distance each field shows only its strongest bundles: the rest are counted on the card, not drawn
    const top = new Set();
    g.clusters.forEach((c) => g.bundles.filter((p) => p.a === c.index || p.b === c.index).sort((x, y) => (y.asserted + y.inferred) - (x.asserted + x.inferred)).slice(0, 3).forEach((p) => top.add(p)));
    g.bundles.forEach((p) => { p.drawn = top.has(p); });
    g.bundleMax = Math.max(1, ...g.bundles.map((p) => p.asserted + p.inferred));
    /* the sheet is a double spread: fields are packed into a wide ellipse, each with room for its body,
       and the fields that share the most relations are drawn towards each other, so that they can be joined */
    const BODY = 1.22;
    for (let it = 0; it < 420; it++) {
      if (it < 300) g.bundles.forEach((p) => {
        if (!p.drawn) return;
        const a = g.clusters[p.a], b = g.clusters[p.b], dx = b.wx - a.wx, dy = b.wy - a.wy, d = Math.hypot(dx, dy) || 1, want = (a.wr + b.wr) * BODY + 60;
        if (d > want) { const k = ((d - want) / d) * 0.012 * Math.min(1, (p.asserted + p.inferred) / 20); a.wx += dx * k; a.wy += dy * k; b.wx -= dx * k; b.wy -= dy * k; }
      });
      for (let i = 0; i < g.clusters.length; i++) for (let j = i + 1; j < g.clusters.length; j++) {
        const a = g.clusters[i], b = g.clusters[j], dx = b.wx - a.wx, dy = b.wy - a.wy, d = Math.hypot(dx, dy) || 1, m = (a.wr + b.wr) * BODY + 24;
        if (d < m) { const k = (m - d) / d * 0.5; a.wx -= dx * k; a.wy -= dy * k; b.wx += dx * k; b.wy += dy * k; }
      }
      if (it < 380) g.clusters.forEach((c) => { c.wx *= 0.9993; c.wy *= 0.986; });
    }
    byC.forEach((list, i) => {
      const c = g.clusters[i];
      list.sort((a, b) => b.weight - a.weight || a.index - b.index);
      list.forEach((n, k) => { const r = D * Math.sqrt(k + 0.6), a = k * GOLD + i; n.wx = c.wx + Math.cos(a) * r; n.wy = c.wy + Math.sin(a) * r; });
    });
    g.adj = g.nodes.map(() => []);
    g.edges.forEach((e, i) => { g.adj[e.source].push(i); g.adj[e.target].push(i); });
    g.byId = {}; g.nodes.forEach((n) => { if (n.ref) g.byId[n.ref] = n; g.byId[n.id] = n; });
    // real or grown: the corpus's own records come first in the list
    g.nodes.forEach((n) => { n.real = n.index < g.stats.real; n.open = !!(n.ref && A.typeOf(n.ref)); });
    // neighbouring fields take different hatch angles (a greedy colouring by angle, not hue)
    const ANG = [0.39, 1.96, 1.17, 2.75];
    const ord = g.clusters.slice().sort((a, b) => b.wr - a.wr);
    ord.forEach((c) => {
      const used = new Set(g.clusters.filter((o) => o !== c && o.ang != null && Math.hypot(o.wx - c.wx, o.wy - c.wy) < (o.wr + c.wr) * 1.42 + 70).map((o) => o.ang));
      c.ang = ANG.find((a) => !used.has(a)); if (c.ang == null) c.ang = ANG[c.index % 4] + 0.26;
    });
    // edges in order of what they join: the heaviest first, so a cap keeps the ones that matter
    g.edgeOrder = g.edges.map((e, i) => i).sort((i, j) => (g.nodes[g.edges[j].source].weight + g.nodes[g.edges[j].target].weight) - (g.nodes[g.edges[i].source].weight + g.nodes[g.edges[i].target].weight));
    if (LG.Fields) LG.Fields.stats(g);
    return (CACHE[N] = g);
  }

  /* what a real thing says: a quotation or a fact, never invented */
  function quoteOf(n) {
    if (!n || !n.open) return null;
    const e = A.entry(n.ref), it = e && e.item; if (!it) return null;
    const flat = (v) => Array.isArray(v) ? v.map((x) => typeof x === 'string' ? x : x && x.text || '').join(' ') : typeof v === 'string' ? v : '';
    let text = '', cite = '';
    const t = A.typeOf(n.ref);
    if (t === 'annotation') { text = it.note || it.quote; cite = 'her note, ' + LG.fmtDate(it.date); }
    else if (t === 'text') { const b = (it.blocks || []).find((x) => x.text && x.text.length > 80); text = b ? b.text : ''; cite = it.author + ', ' + it.short; }
    else if (t === 'motif') { text = it.gloss; cite = 'her gloss on ' + it.name.toLowerCase() + ', since ' + it.since; }
    else if (t === 'memory') { text = flat(it.text); cite = 'her journal, ' + LG.fmtDate(it.date); }
    else if (t === 'hypothesis') { text = it.claim; cite = (LG.Margin.NAMES[it.agent] || it.agent) + ', a hypothesis at ' + Math.round((it.confidence || 0) * 100) + '%'; }
    else if (t === 'discovery') { text = it.thesis; cite = 'a graft, ' + LG.fmtDate(it.date); }
    else if (t === 'chapter') { text = it.opening || it.summary; cite = 'her novel, chapter ' + it.n; }
    else if (t === 'character') { text = it.note; cite = it.name + ', ' + it.role; }
    else if (t === 'manuscript') { text = it.premise || it.epigraph; cite = it.title; }
    else if (t === 'work') { text = it.note; cite = 'her note on ' + it.short; }
    text = flat(text).replace(/\s+/g, ' ').trim();
    if (text.length < 24) return null;
    if (text.length > 210) { const cut = text.slice(0, 210); text = cut.slice(0, Math.max(cut.lastIndexOf(' '), 150)) + '…'; }
    return { text, cite };
  }

  /* ------------------------------------------------------------------ GL */
  function sh(gl, type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
  function prog(gl, vs, fs) { const p = gl.createProgram(); gl.attachShader(p, sh(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl, gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; }

  const HEAD = '#version 300 es\nprecision highp float;\nuniform vec2 uView; uniform vec2 uCam; uniform float uZoom; uniform float uDpr;\nvec2 toClip(vec2 w){ vec2 s=(w-uCam)*uZoom; return vec2(s.x/uView.x*2.0, -s.y/uView.y*2.0); }\n';
  // fields: one graphite, the angle of the hatch tells neighbours apart
  const FIELD_VS = HEAD + 'layout(location=0) in vec2 aQ; layout(location=1) in vec3 aC; layout(location=2) in float aAng;\nout vec2 vP; out float vAng;\nvoid main(){ vec2 w=aC.xy+aQ*aC.z*1.25; vP=aQ*1.25; vAng=aAng; gl_Position=vec4(toClip(w),0.0,1.0); }';
  const FIELD_FS = '#version 300 es\nprecision highp float; uniform float uDpr; uniform float uAlpha; uniform vec3 uInk; in vec2 vP; in float vAng; out vec4 o;\nfloat h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }\nvoid main(){ float a=atan(vP.y,vP.x); float rr=length(vP); float edge=1.0+0.05*sin(a*5.0+vAng*7.0)+0.03*sin(a*11.0+vAng*3.0); float m=1.0-smoothstep(edge-0.22,edge,rr); if(m<=0.0) discard;\n vec2 fc=gl_FragCoord.xy/uDpr; vec2 d=vec2(cos(vAng),sin(vAng)); float t=dot(fc,d)/4.6; float j=h(vec2(floor(t),floor(dot(fc,vec2(-d.y,d.x))/36.0))); float s=abs(fract(t+j*0.12)-0.5); float line=1.0-smoothstep(0.08,0.2,s); float tooth=0.6+0.4*step(0.3,h(floor(fc*1.1))); o=vec4(uInk, line*m*uAlpha*tooth); }';
  const EDGE_VS = HEAD + 'layout(location=0) in vec2 aQ; layout(location=1) in vec4 aAB; layout(location=2) in vec4 aCol; layout(location=3) in vec2 aSt;\nout float vAlong; out vec4 vCol; out vec2 vSt; out float vSide;\nuniform float uW;\nvoid main(){ vec2 a=toClip(aAB.xy), b=toClip(aAB.zw); vec2 pa=a*uView*0.5, pb=b*uView*0.5; vec2 d=pb-pa; float L=max(length(d),0.0001); vec2 n=vec2(-d.y,d.x)/L; float w=uW*(aSt.x>3.5?1.25:aSt.x>2.5?1.5:1.0); vec2 p=mix(pa,pb,aQ.x)+n*aQ.y*w; vAlong=aQ.x*L; vSide=aQ.y; vCol=aCol; vSt=aSt; gl_Position=vec4(p/(uView*0.5),0.0,1.0); }';
  const EDGE_FS = '#version 300 es\nprecision highp float; in float vAlong; in vec4 vCol; in vec2 vSt; in float vSide; uniform float uAlpha; out vec4 o;\nvoid main(){ if(vCol.a<0.004) discard; float k=vSt.x; float a=1.0; if(k>3.5){ float per=mix(13.0,4.2,vSt.y); float u=mod(vAlong,per); a=1.0-smoothstep(1.1,1.9,u); } else if(k>2.5){ a=1.0; } else if(k>1.5){ float u=mod(vAlong,9.0); a=step(u,5.5); } else if(k>0.5){ float u=mod(vAlong,16.0); a=step(u,12.0); }\n float sd=1.0-smoothstep(0.55,1.0,abs(vSide)); if(a*sd<=0.01) discard; o=vec4(vCol.rgb, vCol.a*a*sd*uAlpha); }';
  // marks: shape is type, colour is provenance; a grown mark is hollow and pale; a light one is a speck from afar
  const NODE_VS = HEAD + 'layout(location=0) in vec2 aQ; layout(location=1) in vec3 aPS; layout(location=2) in vec4 aCol; layout(location=3) in vec3 aSh;\nout vec2 vQ; out vec4 vCol; out float vShape; out float vPx; out float vSeed; out float vGen;\nuniform float uScale;\nvoid main(){ bool speck = aPS.z < 2.0 && uZoom < 1.2 && aSh.y < 0.5; float px = speck ? 1.6 : aPS.z*uScale*(1.0+aSh.y*0.9); vec2 c=toClip(aPS.xy); vQ=aQ; vCol=aCol; vShape= speck ? 2.0 : aSh.x; vGen = speck ? 0.0 : aSh.z; vPx=px; vSeed=aPS.x*0.13+aPS.y*0.71; gl_Position=vec4(c+aQ*px/uView*2.0,0.0,1.0); }';
  const NODE_FS = '#version 300 es\nprecision highp float; in vec2 vQ; in vec4 vCol; in float vShape; in float vPx; in float vSeed; in float vGen; uniform float uDpr; uniform float uNodeA; out vec4 o;\nfloat h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }\nfloat box(vec2 p,float r){ vec2 q=abs(p)-r; return max(q.x,q.y); }\nvoid main(){ vec2 p=vQ; int s=int(vShape+0.5); float d; float aa=1.6/max(vPx,1.0);\n if(s==0){ d=box(p,0.62); }\n else if(s==1){ d=max(-p.y-0.5, abs(p.x)*1.7+p.y*0.95-0.62); }\n else if(s==2){ d=length(p)-0.5; }\n else if(s==3){ d=abs(length(p)-0.5)-0.14; }\n else if(s==4){ d=(abs(p.x)+abs(p.y))-0.72; }\n else if(s==5){ d=abs(box(p,0.52))-0.13; }\n else if(s==6){ d=min(box(p*vec2(1.0,4.5),0.62), box(p*vec2(4.5,1.0),0.62)); }\n else if(s==7){ float a=atan(p.y,p.x); d=length(p)-(0.5+0.28*cos(a*6.0)); }\n else if(s==8){ d=abs(box(p,0.55))-0.1; }\n else { d=min(abs(length(p)-0.62)-0.08, length(p)-0.26); }\n float ga=1.0; if(vGen>0.5){ float t=max(0.09, 1.3/max(vPx,1.0)); if(vPx>5.0) d=abs(d+t)-t; ga=0.62; }\n float a=1.0-smoothstep(-aa,aa,d); if(a<=0.01) discard;\n float tooth=0.72+0.28*step(0.22,h(floor(gl_FragCoord.xy/uDpr*1.3)+vSeed));\n o=vec4(vCol.rgb, vCol.a*a*tooth*uNodeA*ga); }';

  LG.surfaces.graph = {
    mount(root, args) {
      const Q = new URLSearchParams(location.search);
      const N_NODES = LG.clamp(parseInt(Q.get('n'), 10) || 5000, 60, 20000);
      const g = grow(N_NODES);
      const surface = el('div', { class: 'surface fold' });
      root.append(surface);
      const cvs = el('canvas', { class: 'glc' }), lab = el('canvas', { class: 'lab2d', tabindex: '0', 'aria-label': 'The folding plate. Arrows to pan, plus and minus to zoom, Enter to open the selected thing, Escape to go back to where you were.' });
      surface.append(cvs, lab);
      const gl = cvs.getContext('webgl2', { antialias: true, premultipliedAlpha: false, alpha: false });
      const lc = lab.getContext('2d');
      const night = LG.isNight();
      const col = (v) => LG.rgb(LG.css(v));
      const PAPER = col('--paper');
      const PC = { book: col('--ink'), human: col('--blue'), claude: col('--rose'), codex: col('--viridian'), antigravity: col('--orange') };
      const GRAPH = col('--graphite');
      const st = { deco: true, labels: true, ambient: false, hover: -1, sel: -1, hoverField: -1 };
      let W = 0, H = 0, dpr = 1;
      const cam = { x: 0, y: 0, z: 0.4, vx: 0, vy: 0, tz: null, tx: null, ty: null };
      const ratio = () => cam.z / Z0;

      /* ---- buffers */
      const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
      const P = { field: prog(gl, FIELD_VS, FIELD_FS), edge: prog(gl, EDGE_VS, EDGE_FS), node: prog(gl, NODE_VS, NODE_FS) };
      function vaoFor(quadData, insts) {
        const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
        const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb); gl.bufferData(gl.ARRAY_BUFFER, quadData, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        const bufs = insts.map((ins, i) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, ins.data, ins.dyn ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW); gl.enableVertexAttribArray(i + 1); gl.vertexAttribPointer(i + 1, ins.n, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(i + 1, 1); return b; });
        gl.bindVertexArray(null);
        return { vao, bufs };
      }
      function upload(v, idx, data) { gl.bindBuffer(gl.ARRAY_BUFFER, v.bufs[idx]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data); }
      // fields
      const NC = g.clusters.length;
      const fC = new Float32Array(NC * 3), fA = new Float32Array(NC);
      g.clusters.forEach((c, i) => { fC.set([c.wx, c.wy, c.wr * 1.42], i * 3); fA[i] = c.ang; });
      const fieldV = vaoFor(quad, [{ data: fC, n: 3 }, { data: fA, n: 1 }]);
      // edges: every edge has a slot; which are drawn is decided each frame
      const NE = g.edges.length;
      const eAB = new Float32Array(NE * 4), eCol = new Float32Array(NE * 4), eSt = new Float32Array(NE * 2);
      g.edges.forEach((e, i) => {
        const a = g.nodes[e.source], b = g.nodes[e.target];
        eAB.set([a.wx, a.wy, b.wx, b.wy], i * 4);
        const inf = e.kind === 'inferred';
        const c = inf ? PC[e.provenance] || GRAPH : GRAPH;
        eCol.set([c[0], c[1], c[2], 0], i * 4);
        eSt.set([inf ? 4 : KIND_STYLE[e.kind] || 0, e.confidence], i * 2);
      });
      const edgeQ = new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]);
      const edgeV = vaoFor(edgeQ, [{ data: eAB, n: 4 }, { data: eCol, n: 4, dyn: true }, { data: eSt, n: 2 }]);
      // nodes
      const NN = g.nodes.length;
      const nPS = new Float32Array(NN * 3), nCol = new Float32Array(NN * 4), nSh = new Float32Array(NN * 3);
      function nodeColours(hl) {
        g.nodes.forEach((n, i) => {
          const c = n.provenance === 'book' ? GRAPH : PC[n.provenance] || GRAPH;
          nPS.set([n.wx, n.wy, 1.0 + n.weight * 6], i * 3);
          let al = n.real ? 0.95 : 0.8; if (hl) al = hl.has(i) ? 1 : 0.2;
          nCol.set([c[0], c[1], c[2], al], i * 4);
          nSh.set([TYPES.indexOf(n.type), i === st.hover || i === st.sel ? 1 : 0, n.real ? 0 : 1], i * 3);
        });
      }
      nodeColours(null);
      const nodeV = vaoFor(quad, [{ data: nPS, n: 3 }, { data: nCol, n: 4, dyn: true }, { data: nSh, n: 3, dyn: true }]);

      /* ---- which relations are drawn */
      let focusEdges = null; // the hovered or selected thing's relations, at most HUB
      function hubOf(i) {
        const ids = g.adj[i];
        const groups = new Map();
        ids.forEach((ei) => {
          const e = g.edges[ei], o = e.source === i ? e.target : e.source;
          const k = e.kind + '|' + g.nodes[o].cluster;
          let gr = groups.get(k); if (!gr) { gr = { kind: e.kind, field: g.clusters[g.nodes[o].cluster].name, list: [] }; groups.set(k, gr); }
          gr.list.push(ei);
        });
        const gs = [...groups.values()].sort((a, b) => b.list.length - a.list.length);
        gs.forEach((gr) => gr.list.sort((a, b) => { const oa = g.edges[a].source === i ? g.edges[a].target : g.edges[a].source, ob = g.edges[b].source === i ? g.edges[b].target : g.edges[b].source; return g.nodes[ob].weight - g.nodes[oa].weight; }));
        // round-robin over groups so that what is shown is grouped by kind and destination, never one kind only
        const shown = new Set(); let k = 0;
        while (shown.size < Math.min(HUB, ids.length)) { let took = false; gs.forEach((gr) => { if (shown.size < HUB && gr.list[k] != null) { shown.add(gr.list[k]); took = true; } }); if (!took) break; k++; }
        gs.forEach((gr) => { gr.shown = gr.list.filter((ei) => shown.has(ei)).length; });
        return { shown, groups: gs, total: ids.length };
      }
      let lastView = '';
      function edgeVisibility() {
        const r = ratio();
        const ea = LG.clamp((r - 1.8) / 0.6, 0, 1);
        const key = [cam.x.toFixed(0), cam.y.toFixed(0), cam.z.toFixed(3), focusEdges ? focusEdges.size + ':' + [...focusEdges][0] : '-', W, H].join(',');
        if (key === lastView) return; lastView = key;
        for (let i = 0; i < NE; i++) eCol[i * 4 + 3] = 0;
        const hx = W / 2 / cam.z, hy = H / 2 / cam.z, x0 = cam.x - hx, x1 = cam.x + hx, y0 = cam.y - hy, y1 = cam.y + hy;
        const inV = (n) => n.wx > x0 && n.wx < x1 && n.wy > y0 && n.wy < y1;
        if (ea > 0 && !focusEdges && !st.ambient) { // with a thing chosen (or performed), only its relations are drawn
          const cap = r < 4 ? 200 : r < 7 ? 220 : 260, near = r >= 4;
          let n = 0;
          for (const i of g.edgeOrder) {
            const e = g.edges[i], a = g.nodes[e.source], b = g.nodes[e.target];
            if (!inV(a) || !inV(b)) continue;
            if (g.adj[e.source].length > HUB || g.adj[e.target].length > HUB) continue; // a hub's relations are drawn only when it is chosen
            if (!near && !((a.type === 'work' || a.type === 'motif') && (b.type === 'work' || b.type === 'motif'))) continue;
            if (near && (r < readAt(a) - 0.9 || r < readAt(b) - 0.9)) continue; // relations between things that are written here, not between specks
            eCol[i * 4 + 3] = (e.kind === 'inferred' ? 0.62 : 0.32) * ea;
            if (++n >= cap) break;
          }
        }
        if (focusEdges) focusEdges.forEach((i) => { eCol[i * 4 + 3] = 0.95; });
        upload(edgeV, 1, eCol);
      }

      /* ---- the bodies: at a distance each field is drawn as a body counted from its records (fields.js) */
      const FS = LG.Fields.stats(g), HALF = LG.Fields.HALF, ZREF = 0.75, SDPR = Math.min(2, window.devicePixelRatio || 1);
      const sprKey = NN + '|' + (night ? 'n' : 'd') + '|' + SDPR;
      const spr = SPR[sprKey] || (SPR[sprKey] = []);
      const queue = FS.map((f, i) => i).filter((i) => !spr[i]).sort((a, b) => FS[b].n - FS[a].n);
      function growBodies() {
        const t0 = performance.now();
        while (queue.length && performance.now() - t0 < 24) { const i = queue.shift(); const px = Math.min(1100, Math.ceil(2 * HALF * g.clusters[i].wr * RW * ZREF)); spr[i] = LG.Fields.sprite(FS[i], px, SDPR); }
        if (queue.length) dirty = true;
      }
      const bodyA = () => LG.clamp((2.3 - ratio()) / 0.7, 0, 1);
      // how far the flesh reaches from the centre in a direction on the sheet (y down; the drawing is y up)
      const rimW = (i, ang) => { const s = spr[i]; const k = ((Math.round((-ang / (Math.PI * 2)) * 72) % 72) + 72) % 72; return (s ? s.rim[k] : 0.6) * g.clusters[i].wr * RW; };
      // ducts join neighbours only: a bundle whose way is crossed by another body is counted on the card, not drawn
      g.bundles.forEach((p) => {
        const A1 = g.clusters[p.a], B1 = g.clusters[p.b], dx = B1.wx - A1.wx, dy = B1.wy - A1.wy, L2 = dx * dx + dy * dy;
        const gap = Math.sqrt(L2) - (A1.wr + B1.wr) * RW * 0.8;
        p.duct = p.drawn && p.asserted + p.inferred >= 3 && gap < (A1.wr + B1.wr) * 0.75 && g.clusters.every((o) => { if (o === A1 || o === B1) return true; const t = LG.clamp(((o.wx - A1.wx) * dx + (o.wy - A1.wy) * dy) / L2, 0, 1); return Math.hypot(A1.wx + dx * t - o.wx, A1.wy + dy * t - o.wy) > o.wr * RW * 0.72; });
      });
      const PER = Math.max(1, Math.ceil(g.bundleMax / 14));

      /* ---- labels: asemic far, type near, and a front between them */
      const paths = new Map();
      function asemicPath(key, text, hand) { let p = paths.get(key); if (!p) { const ln = LG.Asemic.line(hand || 'archive', text, 10); p = { p: new Path2D(ln.d), w: ln.w }; paths.set(key, p); } return p; }
      const FONT = { book: '"Junicode"', human: '"Alegreya"', claude: '"Anybody"', codex: '"IBM Plex Mono"', antigravity: '"Bricolage Grotesque"' };
      const css = (v) => LG.css(v);
      const INK = { book: css('--ink'), human: css('--blue'), claude: css('--rose'), codex: css('--viridian'), antigravity: css('--orange') };
      const PAPERC = css('--paper'), GRAPHC = css('--graphite');
      const res = new Map(); // key -> shown resolution 0..1 (animated: decipherment is an event, not a fade)
      let animating = false, lastT = performance.now();
      function resolution(key, want, dt) {
        let v = res.get(key); if (v == null) v = want;
        if (LG.reduced()) v = want;
        else if (v !== want) { v += Math.sign(want - v) * dt / 0.75; v = want > v ? Math.min(v, want) : Math.max(v, want); if (v !== want) animating = true; }
        res.set(key, v); return v;
      }
      function drawLabel(x, y, text, hpx, tpx, prov, key, want, dt, opts) {
        opts = opts || {};
        const v = resolution(key, want, dt);
        const ap = asemicPath(key, text, opts.hand), s = hpx / 10;
        lc.font = (opts.italic ? 'italic ' : '') + (opts.weight || 400) + ' ' + tpx.toFixed(1) + 'px ' + (opts.font || FONT[prov] || FONT.book);
        if (prov === 'claude' && !opts.font) lc.font = '400 ' + tpx.toFixed(1) + 'px "Anybody"';
        const tw = lc.measureText(text).width, hw = ap.w * s, Wd = Math.max(tw, hw);
        const left = opts.center ? x - Wd / 2 : x;
        const front = left + v * Wd;
        const a0 = opts.alpha == null ? 1 : opts.alpha;
        lc.lineJoin = 'round';
        if (v < 1) { // the script, behind the front
          lc.save(); lc.beginPath(); lc.rect(front, y - hpx * 2, Wd + 40, hpx * 3.2); lc.clip();
          lc.translate(left + (opts.center ? (Wd - hw) / 2 : 0), y); lc.scale(s, s);
          lc.globalAlpha = a0 * 0.9; lc.strokeStyle = PAPERC; lc.lineWidth = 4 / s; lc.stroke(ap.p);
          lc.fillStyle = opts.handColor || GRAPHC; lc.fill(ap.p); lc.restore();
        }
        if (v > 0) { // the type, before it
          lc.save(); lc.beginPath(); lc.rect(left - 4, y - tpx * 1.4, front - left + 4, tpx * 2.2); lc.clip();
          lc.globalAlpha = a0; lc.textAlign = 'left';
          lc.strokeStyle = PAPERC; lc.lineWidth = 4; lc.strokeText(text, left + (opts.center ? (Wd - tw) / 2 : 0), y);
          lc.fillStyle = opts.color || INK[prov] || INK.book; lc.fillText(text, left + (opts.center ? (Wd - tw) / 2 : 0), y);
          lc.restore();
        }
        if (v > 0 && v < 1) { // the reader's pencil, at the front
          lc.globalAlpha = a0 * 0.8; lc.strokeStyle = INK.human; lc.lineWidth = 1.2;
          lc.beginPath(); lc.moveTo(front, y - Math.max(tpx, hpx) * 1.05); lc.lineTo(front, y + 3); lc.stroke();
        }
        lc.globalAlpha = 1;
        return Wd;
      }
      const sx = (wx) => (wx - cam.x) * cam.z + W / 2, sy = (wy) => (wy - cam.y) * cam.z + H / 2;
      const order = g.nodes.slice().sort((a, b) => b.weight - a.weight);
      // each thing has its own distance of legibility: the heavier, the further off it can be read
      const readAt = (nd) => (nd.type === 'work' || nd.type === 'motif') ? 2.7 + (1 - nd.weight) * 3.2 : 4.6 + (1 - nd.weight) * 4.2;
      function drawDucts(a) {
        lc.lineJoin = 'round';
        g.bundles.forEach((p) => {
          if (!p.duct) return;
          const A1 = g.clusters[p.a], B1 = g.clusters[p.b], ang = Math.atan2(B1.wy - A1.wy, B1.wx - A1.wx);
          const ra = rimW(p.a, ang) * 0.96, rb = rimW(p.b, ang + Math.PI) * 0.96;
          const ax = sx(A1.wx + Math.cos(ang) * ra), ay = sy(A1.wy + Math.sin(ang) * ra), bx = sx(B1.wx - Math.cos(ang) * rb), by = sy(B1.wy - Math.sin(ang) * rb);
          const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy); if (L < 3) return;
          if (Math.max(ax, bx) < -20 || Math.min(ax, bx) > W + 20 || Math.max(ay, by) < -20 || Math.min(ay, by) > H + 20) return;
          const ux = dx / L, uy = dy / L, nx = -uy, ny = ux, bend = Math.min(26, L * 0.14) * ((p.a + p.b) % 2 ? 1 : -1);
          const path = (o) => { lc.beginPath(); lc.moveTo(ax + nx * o, ay + ny * o); lc.bezierCurveTo(ax + dx * 0.33 + nx * (bend + o), ay + dy * 0.33 + ny * (bend + o), ax + dx * 0.67 + nx * (o - bend), ay + dy * 0.67 + ny * (o - bend), bx + nx * o, by + ny * o); };
          const w = Math.max(1.2, p.asserted / PER);
          if (p.asserted) { // a vessel: walls in ink, the lumen paper, ringed; as thick as what it carries
            lc.setLineDash([]); lc.lineCap = 'butt'; path(0);
            lc.globalAlpha = a * 0.92; lc.strokeStyle = INK.book; lc.lineWidth = w + 2.6; lc.stroke();
            lc.globalAlpha = a; lc.strokeStyle = PAPERC; lc.lineWidth = w; lc.stroke();
            lc.globalAlpha = a * 0.55; lc.strokeStyle = INK.book; lc.lineWidth = w + 2.6; lc.setLineDash([1.1, Math.max(4, w * 0.8)]); lc.stroke(); lc.setLineDash([]);
            lc.globalAlpha = a * 0.92; lc.lineWidth = 1.4; lc.strokeStyle = INK.book;
            [[ax, ay, 1], [bx, by, -1]].forEach(([x, y, sd]) => { const h = w / 2 + 3.5, cx = x + ux * sd * 2.5, cy = y + uy * sd * 2.5; lc.beginPath(); lc.moveTo(cx - nx * h, cy - ny * h); lc.lineTo(cx + nx * h, cy + ny * h); lc.stroke(); });
          }
          if (p.inferred) { // beside it, a root of dotted pencil in the colour of the agent who inferred most of it
            const ag = Object.keys(p.by).sort((x, y) => p.by[y] - p.by[x])[0];
            const wi = Math.max(1, p.inferred / PER), off = p.asserted ? w / 2 + 4 + wi / 2 : 0;
            path(off); lc.strokeStyle = INK[ag] || GRAPHC; lc.lineWidth = wi + 0.6; lc.lineCap = 'round'; lc.setLineDash([0.1, Math.max(3, wi * 1.8)]); lc.globalAlpha = a; lc.stroke(); lc.setLineDash([]);
          }
          const tot = p.asserted + p.inferred;
          if (tot >= PER * 5 && L > 34) { // the count, at the middle
            const mx = ax + dx * 0.5 - nx * (w / 2 + 9), my = ay + dy * 0.5 - ny * (w / 2 + 9);
            lc.globalAlpha = a; lc.font = 'italic 400 13px "Bodoni Moda"'; lc.textAlign = 'center';
            lc.strokeStyle = PAPERC; lc.lineWidth = 4; lc.strokeText(String(tot), mx, my + 4);
            lc.fillStyle = css('--ink'); lc.fillText(String(tot), mx, my + 4); lc.textAlign = 'left';
          }
        });
        lc.globalAlpha = 1; lc.lineCap = 'butt';
      }
      function drawBodies(a) {
        for (let i = 0; i < NC; i++) {
          const s = spr[i]; if (!s) continue;
          const c = g.clusters[i], R = c.wr * RW * HALF * cam.z, x = sx(c.wx), y = sy(c.wy);
          if (x + R < 0 || x - R > W || y + R < 0 || y - R > H) continue;
          lc.globalAlpha = a * (st.hoverField >= 0 && st.hoverField !== i ? 0.78 : 1);
          lc.drawImage(s.canvas, x - R, y - R, 2 * R, 2 * R);
        }
        lc.globalAlpha = 1;
      }
      function drawLabels(dt) {
        lc.setTransform(dpr, 0, 0, dpr, 0, 0); lc.clearRect(0, 0, W, H);
        lc.textBaseline = 'alphabetic';
        animating = false;
        const r = ratio(), bA = bodyA();
        if (bA > 0) { drawDucts(bA); drawBodies(bA); }
        if (!st.labels) return;
        // field names: Bodoni, large, until works can be shown; never both (gone by ×2.4)
        const nameA = LG.clamp((2.4 - r) / 0.6, 0, 1);
        const boxes = [], latin = [];
        const clear = (x0, y0, x1, y1) => !boxes.some((b) => x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]);
        if (nameA > 0.01) g.clusters.forEach((c, i) => {
          const px = LG.clamp(c.wr * cam.z * 0.2 + 7, 14, 44);
          const s = spr[i], top = s ? s.top * c.wr * RW : c.wr * 0.95;
          const x = sx(c.wx), y = Math.min(sy(c.wy - top) - 4, sy(c.wy) - 10);
          if (x < -200 || x > W + 200 || y < -50 || y > H + 50) return;
          lc.font = 'italic 400 ' + px + 'px "Bodoni Moda"'; const nw = lc.measureText(c.name).width; boxes.push([x - nw / 2, y - px * 0.8, x + nw / 2, y + px * 0.5]);
          drawLabel(x, y, c.name, px, px, 'book', 'c' + i, r < 0.55 ? 0 : 1, dt, { center: true, font: '"Bodoni Moda"', italic: true, color: css('--ink'), alpha: nameA * (st.ambient ? 0.7 : 1) });
          if (bA > 0.05 && s && c.wr * cam.z > 22) latin.push(() => { // the figure and its Latin name, under the body (after every name has its place)
            const yb = sy(c.wy - s.bottom * c.wr * RW) + 15, f = FS[i], lt = 'Fig. ' + f.fig + '  ' + f.latin;
            lc.font = 'italic 400 12.5px "Bodoni Moda"'; const lw = lc.measureText(lt).width + 6;
            if (!clear(x - lw / 2, yb - 11, x + lw / 2, yb + 4)) return; boxes.push([x - lw / 2, yb - 11, x + lw / 2, yb + 4]);
            drawLabel(x, yb, lt, 9, 12.5, 'book', 'L' + i, r < 0.55 ? 0 : 1, dt, { center: true, font: '"Bodoni Moda"', italic: true, color: GRAPHC, alpha: nameA * bA * (st.ambient ? 0.6 : 0.95) });
          });
        });
        latin.forEach((fn) => fn());
        if (st.arriving) return;
        const workA = LG.clamp((r - 2.4) / 0.35, 0, 1);
        if (workA <= 0 && st.sel < 0 && st.hover < 0) return;
        let n = 0;
        const cell = 18, occ = new Set();
        const free = (x0, y0, x1, y1) => { for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) for (let gy = Math.floor(y0 / cell); gy <= Math.floor(y1 / cell); gy++) if (occ.has(gx + ',' + gy)) return false; return true; };
        const take = (x0, y0, x1, y1) => { for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) for (let gy = Math.floor(y0 / cell); gy <= Math.floor(y1 / cell); gy++) occ.add(gx + ',' + gy); };
        const near = r >= 4;
        const pin = [st.sel, st.hover, st.perf && st.perf.node != null ? st.perf.node : -1].filter((i) => i >= 0);
        const list = pin.map((i) => g.nodes[i]).concat(workA > 0 ? order : []);
        const done = new Set();
        for (const nd of list) {
          if (done.has(nd.index) || nd.index === st.falling) continue; done.add(nd.index);
          const pinned = pin.includes(nd.index);
          const major = nd.type === 'motif' || nd.type === 'work';
          if (!pinned && !near && !major) continue;
          const x = sx(nd.wx), y = sy(nd.wy);
          if (x < -60 || x > W + 10 || y < -20 || y > H + 20) continue;
          const at = readAt(nd), show = r - (at - 0.9); // a label is written (in script) a little before it can be read
          if (!pinned && show < 0) continue;
          const hpx = LG.clamp((5 + nd.weight * 13) * cam.z * (major ? 1.15 : 1), 7, 16.5);
          const tpx = LG.clamp(hpx, 13, 17);
          const rr = (1.6 + nd.weight * 5.5) * scaleNow() + 4;
          const tw = Math.min(nd.label.length, 48) * tpx * (nd.provenance === 'codex' ? 0.62 : 0.5);
          if (!pinned && !free(x + rr - 4, y - tpx * 1.1, x + rr + tw + 8, y + tpx * 0.8)) continue;
          take(x + rr - 4, y - tpx * 1.1, x + rr + tw + 8, y + tpx * 0.8);
          const want = r >= at || (pinned && !(st.perf && st.perf.node === nd.index && !st.perf.read)) ? 1 : 0; // what you point at, you read
          const a = pinned ? 1 : (major ? workA : 1) * LG.clamp(show / 0.6, 0, 1) * (nd.real ? 1 : 0.78) * (st.ambient && !pinned ? 0.5 : 1);
          drawLabel(x + rr, y + tpx * 0.35, nd.label, hpx, tpx, nd.provenance, nd.index, want, dt, { alpha: a, italic: !nd.real && nd.provenance === 'book' });
          if (++n > (st.ambient ? 24 : 70)) break;
        }
      }
      const scaleNow = () => LG.clamp(Math.pow(cam.z / 0.4, 0.5), 0.5, 2.2);

      /* ---- draw */
      let dirty = true;
      function frame(now) {
        if (!alive) return;
        raf = requestAnimationFrame(frame);
        step(now);
        if (!dirty && !animating) return;
        dirty = false;
        const dt = Math.min(0.1, ((now || performance.now()) - lastT) / 1000); lastT = now || performance.now();
        growBodies();
        edgeVisibility();
        const bA = bodyA(), seen = 1 - bA; // far, the bodies stand for the records; near, the records for themselves
        gl.viewport(0, 0, cvs.width, cvs.height);
        gl.clearColor(PAPER[0], PAPER[1], PAPER[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const set = (p) => { gl.useProgram(p); gl.uniform2f(gl.getUniformLocation(p, 'uView'), W, H); gl.uniform2f(gl.getUniformLocation(p, 'uCam'), cam.x, cam.y); gl.uniform1f(gl.getUniformLocation(p, 'uZoom'), cam.z); gl.uniform1f(gl.getUniformLocation(p, 'uDpr'), dpr); };
        if (st.deco && seen > 0.01) {
          set(P.field); gl.uniform1f(gl.getUniformLocation(P.field, 'uAlpha'), seen * (night ? 0.2 : 0.15) * LG.clamp(1.3 - ratio() * 0.06, 0.55, 1));
          gl.uniform3f(gl.getUniformLocation(P.field, 'uInk'), GRAPH[0], GRAPH[1], GRAPH[2]);
          gl.bindVertexArray(fieldV.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NC);
        }
        set(P.edge); gl.uniform1f(gl.getUniformLocation(P.edge, 'uW'), LG.clamp(0.5 + cam.z * 0.25, 0.6, 1.2));
        gl.uniform1f(gl.getUniformLocation(P.edge, 'uAlpha'), 1);
        gl.bindVertexArray(edgeV.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NE);
        set(P.node); gl.uniform1f(gl.getUniformLocation(P.node, 'uScale'), scaleNow()); gl.uniform1f(gl.getUniformLocation(P.node, 'uNodeA'), LG.clamp(0.45 + cam.z * 0.5, 0.45, 1) * (st.sel >= 0 || st.perf ? Math.max(seen, 0.35) : seen));
        gl.bindVertexArray(nodeV.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NN);
        gl.bindVertexArray(null);
        drawLabels(dt);
        scale.textContent = '×' + ratio().toFixed(ratio() < 1 ? 2 : 1);
        zoomRule();
        title.style.opacity = st.ambient ? 0 : LG.clamp(1.9 - cam.z * 1.6, 0, 1);
        runningHead();
      }
      function step(now) {
        if (drag) return;
        if (cam.tz != null) {
          const k = st.ambient ? 0.03 : 0.085;
          cam.x += (cam.tx - cam.x) * k; cam.y += (cam.ty - cam.y) * k; cam.z *= Math.pow(cam.tz / cam.z, k);
          dirty = true;
          if (Math.abs(cam.tx - cam.x) * cam.z < 0.5 && Math.abs(cam.ty - cam.y) * cam.z < 0.5 && Math.abs(Math.log(cam.tz / cam.z)) < 0.004) { cam.x = cam.tx; cam.y = cam.ty; cam.z = cam.tz; cam.tz = null; }
        }
        if (Math.abs(cam.vx) + Math.abs(cam.vy) > 0.01) { cam.x -= cam.vx / cam.z; cam.y -= cam.vy / cam.z; cam.vx *= 0.92; cam.vy *= 0.92; dirty = true; }
        if (st.ambient) perform(now || performance.now());
      }
      function fly(x, y, z, instant) { if (instant || LG.reduced()) { cam.x = x; cam.y = y; cam.z = z; cam.tz = null; dirty = true; return; } cam.tx = x; cam.ty = y; cam.tz = z; cam.vx = cam.vy = 0; dirty = true; }

      /* ---- ambient: a decipherment, performed. Drift to a field; one real thing's name is read;
         then its own words, quoted; they hold; the camera pulls back and it is script again. */
      const cands = g.nodes.filter((n) => n.open && n.weight > 0.25 && quoteOf(n));
      let perfI = LG.hash('amb') % Math.max(1, cands.length);
      const caption = el('div', { class: 'fold-quote' });
      function perform(now) {
        if (!cands.length) return;
        const p = st.perf;
        if (!p || now > p.t0 + 15000) {
          const nd = cands[perfI++ % cands.length];
          st.perf = { node: nd.index, t0: now, phase: 'drift', read: false }; highlight(-1);
          caption.classList.remove('on');
          fly(nd.wx + 40, nd.wy, Z0 * 2.2);
          return;
        }
        const t = now - p.t0, nd = g.nodes[p.node];
        if (p.phase === 'drift' && t > 3800) { p.phase = 'near'; fly(nd.wx + 90 / (Z0 * Math.max(5, readAt(nd) + 0.6)), nd.wy + 40 / (Z0 * 5), Z0 * Math.max(5, readAt(nd) + 0.6)); }
        else if (p.phase === 'near' && t > 6200) { p.phase = 'read'; p.read = true; highlight(p.node); }
        else if (p.phase === 'read' && t > 7400) {
          p.phase = 'quote';
          const q = quoteOf(nd);
          caption.innerHTML = '';
          const body = el('div', { class: 'qt p-' + nd.provenance, text: '“' + q.text + '”' });
          caption.append(body, el('div', { class: 'qc', text: q.cite + ' · ' + nd.label }));
          caption.classList.add('on');
          if (!LG.reduced()) { LG.Asemic.veil(body, 'archive'); LG.Asemic.resolve(body, { rate: 70 }); }
        } else if (p.phase === 'quote' && t > 12600) { p.phase = 'fall'; p.read = false; highlight(-1); caption.classList.remove('on'); fly(cam.x, cam.y, Z0 * 2.1); }
      }

      /* ---- size */
      function resize() {
        dpr = Math.min(2, window.devicePixelRatio || 1);
        const r = surface.getBoundingClientRect(); W = r.width; H = r.height;
        [cvs, lab].forEach((c) => { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; });
        lastView = ''; dirty = true;
      }

      /* ---- chrome: title, key, controls (all fade in ambient; ?hud=0 removes them) */
      const title = el('div', { class: 'fold-title' });
      const ov = el('div', { class: 'over' }); ov.append(LG.Asemic.numeral(7, 13), el('span', { class: 'caps', text: 'Plate VII · folded in' }));
      title.append(ov, el('h2', { text: 'Everything, at a distance' }), el('p', { class: 'lede', html: '<b>' + NN.toLocaleString() + '</b> things and <b>' + NE.toLocaleString() + '</b> relations; <b>' + g.stats.real + '</b> of the things are the archive’s own and the rest were grown in its idiom. Names are in the archive’s hand until you come near enough to read them.' }));
      /* the key folds: folded, only the rule of the plate; unfolded, what is on the sheet at this distance */
      const key = el('div', { class: 'fold-key' + (LG.state.keyOpen ? '' : ' folded') });
      const swatch = (cls, label, note) => { const r = el('div', { class: 'kr' }); r.append(el('span', { class: 'sw ' + cls }), el('span', { class: 'kl', html: label + (note ? '<i>' + note + '</i>' : '') })); return r; };
      const per = PER;
      const C = LG.Pencil.pig();
      // the anatomy key: each part drawn small, in the colour it is drawn in on the plate
      function icon(kind) {
        const c = document.createElement('canvas'), w = 46, h = 26; c.width = w * 2; c.height = h * 2; c.style.width = w + 'px'; c.style.height = h + 'px';
        const x = c.getContext('2d'); x.scale(2, 2); x.lineJoin = x.lineCap = 'round';
        const ell = (cx, cy, rx, ry, fill, stroke, lw) => { x.beginPath(); x.ellipse(cx, cy, rx, ry, 0, 0, 7); if (fill) { x.fillStyle = fill; x.fill(); } if (stroke) { x.strokeStyle = stroke; x.lineWidth = lw || 1; x.stroke(); } };
        const hatch = (col, clip) => { x.save(); clip(); x.clip(); x.strokeStyle = col; x.lineWidth = 1.2; for (let k = -30; k < 60; k += 2.6) { x.beginPath(); x.moveTo(k, 0); x.lineTo(k - 14, 26); x.stroke(); } x.restore(); };
        if (kind === 'flesh') { const cl = () => { x.beginPath(); x.ellipse(23, 13, 19, 10, 0, 0, 7); }; hatch(C.tomato, cl); cl(); x.strokeStyle = C.graphite; x.lineWidth = 1.2; x.stroke(); }
        else if (kind === 'growth') { [16, 12, 8].forEach((r) => ell(23, 13, r * 1.2, r * 0.6, null, C.graphite, 0.6)); }
        else if (kind === 'cells') { [[12, 13], [21, 9], [22, 17], [31, 12]].forEach(([a, b], i) => ell(a, b, 3.2, 2.6, i < 3 ? C.graphite : null, C.graphite, 0.8)); }
        else if (kind === 'organs') { [[15, 13, 1], [31, 13, 0]].forEach(([a, b, f]) => { ell(a, b, 7, 5, f ? C.ink : null, C.ink, 1); ell(a + 1, b, 2.4, 2, f ? C.paper : null, C.ink, 0.6); }); }
        else if (kind === 'scales') { [9, 18, 27, 36].forEach((a, i) => { x.beginPath(); x.moveTo(a - 4, 18); x.quadraticCurveTo(a, 2, a + 4, 18); x.closePath(); if (i < 3) { x.fillStyle = C.blue; x.fill(); } x.strokeStyle = C.blue; x.lineWidth = 0.8; x.stroke(); }); }
        else if (kind === 'eggs') { [[14, 13, 1], [24, 12, 1], [34, 14, 0]].forEach(([a, b, f]) => { ell(a, b, 3.4, 4.2, f ? C.blue : null, C.blue, 0.9); ell(a, b, 1, 1, f ? C.paper : C.blue); }); }
        else if (kind === 'verts') { x.strokeStyle = C.graphite; x.lineWidth = 0.6; x.beginPath(); x.moveTo(4, 13); x.lineTo(42, 13); x.stroke(); x.strokeStyle = C.blue; for (let k = 0; k < 6; k++) { x.lineWidth = k < 4 ? 1.8 : 1.2; x.setLineDash(k < 4 ? [] : [2, 1.6]); x.beginPath(); x.moveTo(8 + k * 6, 6); x.lineTo(8 + k * 6, 20); x.stroke(); } x.setLineDash([]); }
        else if (kind === 'arms') { const cl = () => { x.beginPath(); x.moveTo(8, 22); x.lineTo(22, 3); x.lineTo(26, 22); x.closePath(); x.moveTo(26, 22); x.lineTo(38, 6); x.lineTo(40, 22); x.closePath(); }; hatch(C.tomato, cl); cl(); x.strokeStyle = C.graphite; x.lineWidth = 1; x.stroke(); }
        else if (kind === 'tendrils') { [[C.rose, 8], [C.viridian, 20], [C.orange, 32]].forEach(([col, a]) => { x.strokeStyle = col; x.lineWidth = 1.6; x.setLineDash([0.1, 3]); x.beginPath(); x.moveTo(a, 3); x.bezierCurveTo(a + 8, 9, a - 4, 16, a + 5, 23); x.stroke(); }); x.setLineDash([]); }
        else if (kind === 'buds') { [[14, C.rose, 1], [30, C.orange, 0]].forEach(([a, col, f]) => { ell(a, 13, 4, 4, f ? col : null, col, 1); x.strokeStyle = C.ink; x.lineWidth = 0.6; x.beginPath(); x.moveTo(a - 6, 13); x.lineTo(a + 6, 13); x.moveTo(a, 7); x.lineTo(a, 19); x.stroke(); }); }
        else if (kind === 'duct') { x.lineCap = 'butt'; x.strokeStyle = C.ink; x.lineWidth = 8; x.beginPath(); x.moveTo(4, 11); x.lineTo(42, 11); x.stroke(); x.strokeStyle = C.paper; x.lineWidth = 5.4; x.stroke(); x.strokeStyle = C.ink; x.globalAlpha = 0.55; x.lineWidth = 8; x.setLineDash([1.1, 4.5]); x.stroke(); x.setLineDash([]); x.globalAlpha = 1; x.strokeStyle = C.rose; x.lineCap = 'round'; x.lineWidth = 2; x.setLineDash([0.1, 3.6]); x.beginPath(); x.moveTo(4, 20); x.lineTo(42, 20); x.stroke(); }
        else if (kind === 'hollow') { ell(15, 13, 5, 4, C.graphite, C.graphite, 1); ell(31, 13, 5, 4, null, C.graphite, 1); }
        return c;
      }
      const arow = (kind, label, note) => { const r = el('div', { class: 'kr' }); r.append(icon(kind), el('span', { class: 'kl', html: label + (note ? '<i>' + note + '</i>' : '') })); return r; };
      C.paper = css('--paper');
      const kHead = el('div', { class: 'khead' });
      const kBtn = el('button', { class: 'kfold', html: '<span class="o">unfold the key</span><span class="c">fold the key</span><kbd>K</kbd>', onclick: () => foldKey() });
      kHead.append(el('div', { class: 'caps', text: 'The rule of this plate' }));
      key.append(kHead, el('p', { class: 'rule', text: 'Every field is a body counted from its records; each kind of part counts one thing, and nothing is drawn for ornament. Ink is what a person or a book asserted, dotted pencil is what an agent inferred, and a hollow part or a pale mark was grown to fill the sheet and opens nothing.' }), kBtn);
      const kFar = el('div', { class: 'kbody kfar' }), kNear = el('div', { class: 'kbody knear' });
      kFar.append(el('div', { class: 'caps ksub', text: 'At a distance: the anatomy of a field' }),
        arow('flesh', 'Flesh', 'the shelf of her library most of its books stand on, in the library’s colours; its size, how many things it holds'),
        el('p', { class: 'kkind', html: 'Its kind is what it holds most of: <i>Medusa</i>, a bell, notes; <i>Capsula</i>, a pod, memories; <i>Rota</i>, a wheel, works; <i>Isopus</i>, segments, scenes; <i>Radix</i>, a root, inferences. The largest, Whiteness, is the <i>Leviathan</i>, and is left white.' }),
        arow('growth', 'Growth lines', 'one for each year it has records'),
        arow('cells', 'Cells', 'passages, one for ten'),
        arow('organs', 'Organs', 'works, one each'),
        arow('scales', 'Scales', 'her notes, one for five'),
        arow('eggs', 'Eggs', 'her memory entries, one for five'),
        arow('verts', 'Vertebrae, rings', 'her novel’s scenes, one for two'),
        arow('arms', 'Fins, arms, sails, leaves', 'her figures, one each'),
        arow('tendrils', 'Tendrils', 'agents’ inferences, one for three, in the agent’s colour'),
        arow('buds', 'Buds', 'grafts, one each'),
        arow('duct', 'A duct', 'joins neighbouring fields: 1 px for every ' + per + ' relations they share, its count at the middle; the dotted root beside it is the inferred share. Relations with fields further off are counted on the card.'),
        arow('hollow', 'Solid or hollow', 'the archive’s own, or grown in its idiom'));
      kNear.append(el('div', { class: 'caps ksub', text: 'Near: the records themselves' }),
        swatch('ink', 'Ink', 'asserted; dashed for echoes, citations, recollections'),
        swatch('pencil', 'Pencil', 'inferred by an agent; dots closer the surer it is'),
        swatch('hollow', 'Solid or hollow', 'the archive’s own, or grown in its idiom'),
        swatch('hatch', 'Hatching', 'membership only; the angle tells fields apart · D'));
      const marks = el('div', { class: 'kmarks' });
      TYPES.forEach((t, i) => { const c = document.createElement('canvas'); c.width = c.height = 28; const x = c.getContext('2d'); x.fillStyle = x.strokeStyle = css('--ink'); x.lineWidth = 2; x.translate(14, 14); markGlyph(x, i, 6); const s = el('span', { class: 'km' }); s.append(c, el('i', { text: t })); marks.append(s); });
      kNear.append(marks);
      const prov = el('div', { class: 'kprov' });
      [['book', 'the books'], ['human', 'hers'], ['claude', 'Claude'], ['codex', 'Codex'], ['antigravity', 'Antigravity']].forEach(([p, l]) => prov.append(el('span', { class: 'kp', style: { color: INK[p] }, html: '<b style="background:' + INK[p] + '"></b>' + l })));
      key.append(kFar, kNear, prov);
      let keyNear = null;
      function keyDistance() { const nr = ratio() >= 2.3; if (nr !== keyNear) { keyNear = nr; key.classList.toggle('isnear', nr); } }
      function foldKey() {
        const b0 = bounds(), atWhole = Math.abs(cam.z / b0.z - 1) < 0.03 && Math.abs(cam.x - b0.x) * cam.z < 12;
        LG.state.keyOpen = !LG.state.keyOpen; key.classList.toggle('folded', !LG.state.keyOpen);
        if (atWhole) fit(); // the plate grows into the room the key gives up, and gives it back
      }
      const ctrl = el('div', { class: 'fold-ctrl' });
      const scale = el('span', { class: 'scale' });
      const zr = el('span', { class: 'zr' });
      const btn = (label, k, fn) => { const b = el('button', { html: label + '<kbd>' + k + '</kbd>', onclick: fn }); return b; };
      const bDeco = btn('hatching', 'D', () => toggle('deco')), bLab = btn('names', 'L', () => toggle('labels')), bAmb = btn('ambient', 'A', () => toggle('ambient'));
      ctrl.append(scale, zr, bDeco, bLab, bAmb, btn('whole sheet', '0', () => fit()));
      const card = el('div', { class: 'fold-card', 'aria-live': 'polite' });
      surface.append(title, key, ctrl, card, caption);
      if (Q.get('hud') === '0') { surface.classList.add('nohud'); document.body.classList.add('hud0'); }
      function zoomRule() { keyDistance(); const r = ratio(); zr.textContent = r < 1.6 ? 'far · each field a body, joined where they share' : r < 2.4 ? 'between · each body gives way to its records' : r < 4 ? 'middle · works and figures' : 'near · passages, notes, entries'; }
      function toggle(k) {
        st[k] = !st[k];
        if (k === 'ambient') { st.perf = null; caption.classList.remove('on'); if (!st.ambient) { cam.tz = null; highlight(st.sel); } }
        bDeco.classList.toggle('off', !st.deco); bLab.classList.toggle('off', !st.labels); bAmb.classList.toggle('on', st.ambient);
        document.body.classList.toggle('ambient', st.ambient);
        surface.classList.toggle('amb', st.ambient);
        dirty = true;
      }
      function markGlyph(x, i, r) {
        x.beginPath();
        if (i === 0) x.fillRect(-r, -r, 2 * r, 2 * r);
        else if (i === 1) { x.moveTo(0, -r); x.lineTo(r, r * 0.8); x.lineTo(-r, r * 0.8); x.closePath(); x.fill(); }
        else if (i === 2) { x.arc(0, 0, r * 0.8, 0, 7); x.fill(); }
        else if (i === 3) { x.arc(0, 0, r * 0.8, 0, 7); x.stroke(); }
        else if (i === 4) { x.moveTo(0, -r * 1.1); x.lineTo(r * 1.1, 0); x.lineTo(0, r * 1.1); x.lineTo(-r * 1.1, 0); x.closePath(); x.fill(); }
        else if (i === 5) { x.strokeRect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6); }
        else if (i === 6) { x.fillRect(-r, -r * 0.25, 2 * r, r * 0.5); x.fillRect(-r * 0.25, -r, r * 0.5, 2 * r); }
        else if (i === 7) { for (let k = 0; k <= 60; k++) { const a = k / 60 * 6.283, rr = r * (0.8 + 0.45 * Math.cos(a * 6)) * 0.85; k ? x.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : x.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); } x.fill(); }
        else if (i === 8) { x.lineWidth = 1.6; x.strokeRect(-r * 0.85, -r * 0.85, r * 1.7, r * 1.7); }
        else { x.arc(0, 0, r, 0, 7); x.stroke(); x.beginPath(); x.arc(0, 0, r * 0.4, 0, 7); x.fill(); }
      }

      /* ---- the card for one thing: its relations, grouped; at most forty drawn, the rest listed */
      function whose(n) { return n.provenance === 'book' ? 'the book’s' : n.provenance === 'human' ? 'hers' : LG.Margin.NAMES[n.provenance] + '’s'; }
      function showCard(i, hub, answer) {
        if (i < 0) { card.classList.remove('on'); return; }
        const n = g.nodes[i];
        const ins = g.adj[i].map((ei) => g.edges[ei]);
        const asserted = ins.filter((e) => e.kind !== 'inferred').length, inferred = ins.length - asserted;
        card.innerHTML = '';
        card.append(el('div', { class: 'caps', text: TYPE_NAME[n.type] + ' · ' + whose(n) + ' · ' + n.year }));
        card.append(el('div', { class: 'nm p-' + n.provenance + (n.real ? '' : ' grown'), text: n.label }));
        card.append(el('div', { class: 'cap', text: asserted + ' asserted relation' + (asserted === 1 ? '' : 's') + ', ' + inferred + ' inferred · in the field of ' + g.clusters[n.cluster].name.toLowerCase() }));
        if (hub && hub.total) {
          const tb = el('div', { class: 'hub' });
          if (hub.total > HUB) tb.append(el('div', { class: 'cap', text: 'Drawn: ' + HUB + ' of ' + hub.total + ', a few from each kind and field. The rest are listed:' }));
          hub.groups.slice(0, 9).forEach((gr) => { const r = el('div', { class: 'hr' }); r.append(el('span', { class: 'k', text: KIND_SAY[gr.kind] || gr.kind }), el('span', { class: 'f', text: gr.field.toLowerCase() }), el('span', { class: 'c', text: gr.shown < gr.list.length ? gr.shown + ' of ' + gr.list.length : String(gr.list.length) })); tb.append(r); });
          if (hub.groups.length > 9) tb.append(el('div', { class: 'cap', text: 'and ' + hub.groups.slice(9).reduce((s, gr) => s + gr.list.length, 0) + ' more in ' + (hub.groups.length - 9) + ' smaller groups' }));
          card.append(tb);
        }
        if (answer) card.append(el('div', { class: 'answer', html: answer }));
        else card.append(el('div', { class: 'cap ref', html: n.open ? 'In the archive. <b>Enter</b>, or click it again, to fall into its page.' : n.real ? 'In the archive, but it has no page of its own here.' : 'Grown in the archive’s idiom to fill the sheet: nothing stands behind it.' }));
        card.classList.add('on');
      }
      function highlight(i) {
        if (i < 0) { focusEdges = null; nodeColours(null); }
        else {
          const hub = hubOf(i); focusEdges = hub.shown;
          const ns = new Set([i]);
          focusEdges.forEach((ei) => { ns.add(g.edges[ei].source); ns.add(g.edges[ei].target); });
          nodeColours(ns);
        }
        upload(nodeV, 1, nCol); upload(nodeV, 2, nSh);
        lastView = ''; dirty = true;
      }
      function focusOn(i) { // hover, or the selection when nothing is hovered
        highlight(i);
        showCard(i, i >= 0 ? hubOf(i) : null);
      }
      function select(i, flyTo) {
        st.sel = i; st.hover = -1;
        focusOn(i);
        if (i >= 0 && flyTo) { const n = g.nodes[i]; fly(n.wx, n.wy, Math.max(cam.z, Z0 * 4.2)); }
      }

      /* ---- leave by falling into a page */
      function open(i) {
        const n = g.nodes[i]; if (!n) return;
        if (!n.open) {
          // a grown mark answers: what it is, and the nearest real thing it touches
          const realN = g.adj[i].map((ei) => { const e = g.edges[ei]; return g.nodes[e.source === i ? e.target : e.source]; }).filter((o) => o.open).sort((a, b) => b.weight - a.weight)[0];
          st.answerTo = realN ? realN.index : -1;
          showCard(i, hubOf(i), 'There is no page behind this mark. It was grown at ' + NN.toLocaleString() + ' to show how the plate holds a larger archive' + (realN ? '; the nearest real thing it touches is <b>' + LG.esc(realN.label) + '</b>. Enter again to go to it.' : '.'));
          card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
          return;
        }
        const x = sx(n.wx), y = sy(n.wy), r = surface.getBoundingClientRect();
        const fall = el('div', { class: 'fold-fall p-' + n.provenance, text: n.label });
        const rr = (1.6 + n.weight * 5.5) * scaleNow() + 4;
        fall.style.left = (r.left + x + rr) + 'px'; fall.style.top = (r.top + y - 12) + 'px'; st.falling = i; dirty = true;
        fall.style.viewTransitionName = 'headword';
        document.body.append(fall);
        LG.state.graphCam = { x: n.wx, y: n.wy, z: cam.z, n: NN };
        const go = () => { LG.follow(n.ref, { carry: true }); setTimeout(() => fall.remove(), 900); };
        if (LG.reduced()) go(); else { fly(n.wx, n.wy, cam.z * 1.6); setTimeout(go, 160); }
      }

      /* ---- input */
      let drag = null;
      function pick(mx, my) {
        let best = -1, bd = 1e9; const s = scaleNow();
        for (let i = 0; i < NN; i++) { const n = g.nodes[i]; const dx = sx(n.wx) - mx, dy = sy(n.wy) - my; if (dx > 30 || dx < -30 || dy > 30 || dy < -30) continue; const d = dx * dx + dy * dy, r = (1.6 + n.weight * 5.5) * s + 5; if (d < r * r && d < bd) { bd = d; best = i; } }
        return best;
      }
      surface.addEventListener('pointerdown', (e) => { if (e.target !== lab) return; drag = { x: e.clientX, y: e.clientY, moved: 0, t: performance.now() }; cam.vx = cam.vy = 0; cam.tz = null; lab.setPointerCapture(e.pointerId); if (st.ambient) toggle('ambient'); });
      surface.addEventListener('pointermove', (e) => {
        const r = surface.getBoundingClientRect();
        if (drag) {
          const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved += Math.abs(dx) + Math.abs(dy);
          cam.x -= dx / cam.z; cam.y -= dy / cam.z; cam.vx = dx * 0.9; cam.vy = dy * 0.9; drag.x = e.clientX; drag.y = e.clientY; dirty = true;
          return;
        }
        if (e.target !== lab) return;
        if (bodyA() > 0.5 && st.sel < 0) { // far, what is under the pointer is a field
          const fi = pickField(e.clientX - r.left, e.clientY - r.top);
          if (fi !== st.hoverField) { st.hoverField = fi; showField(fi); lab.style.cursor = fi >= 0 ? 'zoom-in' : 'grab'; dirty = true; }
          return;
        }
        if (st.hoverField >= 0) { st.hoverField = -1; showField(-1); }
        const i = pick(e.clientX - r.left, e.clientY - r.top);
        if (i !== st.hover) {
          st.hover = i;
          if (i >= 0) focusOn(i); else focusOn(st.sel);
          lab.style.cursor = i >= 0 ? (g.nodes[i].open ? 'pointer' : 'help') : 'grab';
        }
      });
      surface.addEventListener('pointerup', () => {
        if (!drag) return;
        const click = drag.moved < 5; drag = null;
        if (!click) return;
        cam.vx = cam.vy = 0;
        if (st.hoverField >= 0) { enterField(st.hoverField); return; }
        const i = st.hover;
        if (i < 0) { if (st.sel >= 0) select(-1); return; }
        if (i === st.sel) open(i); else select(i, false);
      });
      surface.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (st.ambient) toggle('ambient');
        const r = surface.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
        const wx = (mx - W / 2) / cam.z + cam.x, wy = (my - H / 2) / cam.z + cam.y;
        const z0 = cam.tz != null ? cam.tz : cam.z;
        const z = LG.clamp(z0 * Math.exp(-e.deltaY * 0.0016), 0.12, 9);
        fly(wx - (mx - W / 2) / z, wy - (my - H / 2) / z, z);
      }, { passive: false });
      /* far: a field under the pointer, its card, and going into it */
      function pickField(mx, my) {
        for (let i = 0; i < NC; i++) { const c = g.clusters[i], dx = mx - sx(c.wx), dy = my - sy(c.wy); if (Math.hypot(dx, dy) < rimW(i, Math.atan2(dy, dx)) * cam.z + 4) return i; }
        return -1;
      }
      function showField(i) {
        if (i < 0) { card.classList.remove('on'); return; }
        const f = FS[i], c = g.clusters[i];
        card.innerHTML = '';
        card.append(el('div', { class: 'caps', text: 'Fig. ' + f.fig + ' · a field of ' + f.n.toLocaleString() + ' things, ' + f.real + ' the archive’s own' }));
        card.append(el('div', { class: 'nm', text: c.name }));
        card.append(el('div', { class: 'latin', html: '<i>' + f.latin + '</i> · ' + f.gloss }));
        const tb = el('div', { class: 'hub anat' });
        LG.Fields.card(f).forEach(([k, v]) => { const r = el('div', { class: 'hr' }); r.append(el('span', { class: 'k', text: k }), el('span', { class: 'f', text: v })); tb.append(r); });
        card.append(tb);
        const js = g.bundles.filter((p) => p.a === i || p.b === i).sort((x, y) => (y.asserted + y.inferred) - (x.asserted + x.inferred));
        const other = (p) => g.clusters[p.a === i ? p.b : p.a].name;
        const ducts = js.filter((p) => p.duct), rest = js.filter((p) => !p.duct), rn = rest.reduce((s, p) => s + p.asserted + p.inferred, 0);
        card.append(el('div', { class: 'cap joins', html: (ducts.length ? 'Joined by ducts to ' + ducts.map((p) => '<b>' + LG.esc(other(p)) + '</b> (' + (p.asserted + p.inferred) + ')').join(', ') + '. ' : 'No ducts: its neighbours share little with it. ') + 'With ' + rest.length + ' fields further off it shares ' + rn + ' relations, counted here and not drawn.' }));
        card.append(el('div', { class: 'cap ref', html: '<b>Enter</b>, or click it, to go into it.' }));
        card.classList.add('on');
      }
      function enterField(i) { const c = g.clusters[i]; st.hoverField = -1; showField(-1); fly(c.wx, c.wy, Z0 * 2.8); }
      function fit(instant) { const b = bounds(); fly(b.x, b.y, b.z, instant); }
      /* the whole sheet: the plate takes all the room the chrome leaves it; an unfolded key keeps its column */
      function bounds() {
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        g.clusters.forEach((c) => { const r = c.wr * RW; x0 = Math.min(x0, c.wx - r); x1 = Math.max(x1, c.wx + r); y0 = Math.min(y0, c.wy - r * 0.95); y1 = Math.max(y1, c.wy + r * 1.05); });
        const L = LG.state.keyOpen ? 56 + 352 + 20 : 36, Rm = 64, T = 64, B = 64;
        const z0 = Math.min((W - L - Rm) / (x1 - x0), (H - T - B) / (y1 - y0));
        // the title and the key are islands on the sheet: the plate is as large as it can be without going under them
        const sr = surface.getBoundingClientRect(), isl = [title, key, ctrl].filter((n) => n && n.offsetParent && !surface.classList.contains('nohud')).map((n) => { const r = n.getBoundingClientRect(); return [r.left - sr.left - 8, r.top - sr.top - 30, r.right - sr.left + 8, r.bottom - sr.top + 8]; });
        const hits = (cx, cy, z) => g.clusters.some((c) => { const r = c.wr * RW * 0.74 * z, x = (c.wx - cx) * z + W / 2, y = (c.wy - cy) * z + H / 2; return isl.some((b) => x + r > b[0] && x - r < b[2] && y + r * 1.05 > b[1] && y - r < b[3]); });
        for (let k = 0; k < 16; k++) {
          const z = z0 * Math.pow(0.97, k), spanX = (W - L - Rm) - (x1 - x0) * z, spanY = (H - T - B) - (y1 - y0) * z;
          let best = null;
          for (let i = 0; i <= 12; i++) for (let j = 0; j <= 6; j++) {
            const ox = L + spanX * (i / 12), oy = T + spanY * (j / 6); // where the left and top of the plate fall
            const cx = x0 - (ox - W / 2) / z, cy = y0 - (oy - H / 2) / z;
            if (hits(cx, cy, z)) continue;
            const d = Math.abs(i / 12 - 0.5) + Math.abs(j / 6 - 0.5);
            if (!best || d < best.d) best = { x: cx, y: cy, z, d };
          }
          if (best) return best;
        }
        return { x: (x0 + x1) / 2 - (L - Rm) / 2 / z0, y: (y0 + y1) / 2 - (T - B) / 2 / z0, z: z0 };
      }
      // where the plate was entered from: Escape goes back there
      const from = (LG.state.back || []).slice(-1)[0];
      const origin = from && !/^graph/.test(from) ? from : (LG.state.graphFrom || null);
      if (origin) LG.state.graphFrom = origin;
      const onKey = (e) => {
        const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
        if (e.metaKey || e.ctrlKey || e.altKey || LG.over.classList.contains('open')) return;
        const k = e.key.toLowerCase();
        if (k === 'k') foldKey(); else if (k === 'd') toggle('deco'); else if (k === 'l') toggle('labels'); else if (k === 'a') toggle('ambient');
        else if (k === '0') fit();
        else if (k === '+' || k === '=') fly(cam.x, cam.y, Math.min(9, cam.z * 1.6));
        else if (k === '-') fly(cam.x, cam.y, Math.max(0.12, cam.z / 1.6));
        else if (e.key === 'ArrowLeft') fly(cam.x - 220 / cam.z, cam.y, cam.z); else if (e.key === 'ArrowRight') fly(cam.x + 220 / cam.z, cam.y, cam.z);
        else if (e.key === 'ArrowUp') fly(cam.x, cam.y - 160 / cam.z, cam.z); else if (e.key === 'ArrowDown') fly(cam.x, cam.y + 160 / cam.z, cam.z);
        else if (e.key === 'Enter') {
          if (st.answerTo != null && st.answerTo >= 0 && card.querySelector('.answer')) { const a = st.answerTo; st.answerTo = null; select(a, true); }
          else if (st.hoverField >= 0) enterField(st.hoverField);
          else { const i = st.hover >= 0 ? st.hover : st.sel; if (i >= 0) open(i); else return; }
        }
        else if (e.key === 'Escape') {
          if (st.ambient) toggle('ambient');
          else if (st.sel >= 0) select(-1);
          else if (LG.state.graphFrom) { const o = LG.state.graphFrom; LG.state.graphFrom = null; LG.go(o, { carry: true }); }
          else return;
        }
        else return;
        e.preventDefault();
      };
      document.addEventListener('keydown', onKey);
      window.addEventListener('resize', resize);

      /* ---- start: from where you were */
      let alive = true, raf = 0;
      resize();
      fit(true);
      const focusId = args[0] || Q.get('focus');
      const target = focusId && g.byId[focusId];
      const arrive = LG.state.toGraph; LG.state.toGraph = null;
      const zq = Q.get('zoom');
      const ZQ = { far: null, mid: Z0 * 3, near: Z0 * 6 };
      if (target) {
        const n = target;
        st.sel = n.index;
        if (arrive && arrive.id === n.ref && !LG.reduced()) {
          // a passage becomes a node: the words shrink until they are too small to read, and land; then the plate pulls back
          cam.x = n.wx; cam.y = n.wy; cam.z = Z0 * 8; st.arriving = true;
          const tr = el('div', { class: 'fold-traveller', text: arrive.text });
          tr.style.left = arrive.rect.left + 'px'; tr.style.top = arrive.rect.top + 'px'; tr.style.width = arrive.rect.width + 'px';
          document.body.append(tr);
          LG.Asemic.veil(tr, 'archive');
          const r = surface.getBoundingClientRect();
          requestAnimationFrame(() => requestAnimationFrame(() => { tr.style.transform = 'translate(' + (r.left + W / 2 - arrive.rect.left) + 'px,' + (r.top + H / 2 - arrive.rect.top) + 'px) scale(0.015)'; tr.style.opacity = '0'; }));
          setTimeout(() => { tr.remove(); st.arriving = false; if (alive) fly(n.wx, n.wy, zq && ZQ[zq] ? ZQ[zq] : Z0 * 3.2); }, 850);
        } else { cam.x = n.wx; cam.y = n.wy; cam.z = zq === 'far' ? cam.z : zq && ZQ[zq] ? ZQ[zq] : Z0 * 3.2; }
        nSh[n.index * 3 + 1] = 1;
        setTimeout(() => { if (alive) focusOn(n.index); }, 120);
      } else if (zq && ZQ[zq]) {
        const big = g.clusters.slice().sort((a, b) => b.wr - a.wr)[0];
        cam.x = big.wx; cam.y = big.wy; cam.z = ZQ[zq];
      } else if (LG.state.graphCam && LG.state.graphCam.n === NN && !zq) {
        Object.assign(cam, { x: LG.state.graphCam.x, y: LG.state.graphCam.y, z: LG.state.graphCam.z });
      }
      if (Q.get('ambient') === '1') toggle('ambient');
      raf = requestAnimationFrame(frame);
      let headKey = '';
      function runningHead() {
        // near, the running head names the work and the field under the centre of the plate
        const r = ratio(); let guide;
        if (r < 2.4) guide = target ? [target.label.toLowerCase().slice(0, 40)] : ['the whole sheet'];
        else {
          let best = null, bd = 1e18;
          for (const nd of order) { if (nd.type !== 'work') continue; const d = (nd.wx - cam.x) ** 2 + (nd.wy - cam.y) ** 2; if (d < bd) { bd = d; best = nd; } if (nd.weight < 0.2) break; }
          guide = [g.clusters[best ? best.cluster : 0].name.toLowerCase(), best ? best.label.toLowerCase().slice(0, 36) : ''];
        }
        const k = guide.join('|'); if (k === headKey) return; headKey = k;
        LG.setHead({ book: 'graph', sub: 'everything, at a distance', guide, where: NN.toLocaleString() + ' things', folio: 7 });
      }
      LG.graphDebug = { cam, st, g, fly, select, open, ratio, FS, spr, showField, pickField, bounds, foldKey };
      return () => {
        alive = false; cancelAnimationFrame(raf);
        if (!LG.state.graphCam || LG.state.graphCam.n !== NN || st.sel < 0) LG.state.graphCam = { x: cam.x, y: cam.y, z: cam.z, n: NN };
        document.removeEventListener('keydown', onKey); window.removeEventListener('resize', resize);
        document.body.classList.remove('ambient', 'hud0');
        const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext();
      };
    },
  };

  /* a passage becomes a node: called from the Reader ('g') and from a graft */
  LG.toGraph = function (id, node) {
    const g = grow(LG.clamp(parseInt(new URLSearchParams(location.search).get('n'), 10) || 5000, 60, 20000));
    let ref = id;
    if (!g.byId[ref]) { const e = A.entry(id); if (e && e.parent) { const pid = typeof e.parent === 'string' ? e.parent : e.parent.id; if (g.byId[pid]) ref = pid; } }
    const r = node ? node.getBoundingClientRect() : { left: 400, top: 300, width: 500 };
    const text = node ? (node.textContent || '').trim().slice(0, 260) : '';
    LG.state.toGraph = { id: ref, rect: { left: r.left, top: Math.max(60, r.top), width: Math.min(r.width, 620) }, text };
    LG.state.graphFrom = LG.route && LG.route.hash;
    LG.go('graph/' + ref);
  };
})();
