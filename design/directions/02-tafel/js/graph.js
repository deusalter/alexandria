/* graph.js — the Haul (×1): everything dredged, on one slide. WebGL2.
   Round two. The slide is made of the plate engine's own bodies:
   - a body that is HELD (a record with text behind it) is drawn from its real specimen: Moby-Dick here is the Moby-Dick of the Cabinet;
   - a body that is only NAMED (a generated label, nothing behind it) is drawn stippled through a dot screen, a ghost of its kind;
   - between colonies, the asserted threads are gathered into fibre tracts, one per pair of colonies, one fibre per few relations;
     agents' inferences between colonies run beside them as a dotted blue tract;
   - single threads are drawn only when both their ends are on the slide (and always for the body under the pointer or in hand);
   - the marine snow is out of focus and is never data.
   Honesty rule, on the slide itself: what is drawn is held, what is stippled is only named, a solid fibre was asserted,
   a dotted one was inferred, and nothing out of focus is data. */
(function () {
  'use strict';
  const H = window.H, A = H.A;
  const Q = new URLSearchParams(location.search);
  const NODES = Math.max(200, Math.min(20000, +Q.get('n') || 5000));
  let G = null, T = null, haulDark = true; // a tow is examined in dark field; D turns the lamp round
  function graph() { if (!G) { G = A.makeGraph({ nodes: NODES, seed: 1 }); T = A.graphToTyped(G); } return G; }

  /* ---------------------------------------------------------------- shaders */
  const VS_NODE = `#version 300 es
  in vec2 aPos; in float aR; in float aType; in float aProv; in float aYear; in float aSeed; in float aFlag; in float aCell;
  uniform vec2 uView, uRes; uniform float uScale, uDpr, uYear, uSel, uMaxPx;
  out float vType, vProv, vR, vSeed, vA, vFlag, vCell;
  void main() {
    vec2 p = (aPos - uView) * uScale;
    gl_Position = vec4(p / (uRes * .5) * vec2(1., -1.), 0., 1.);
    float r = aR * uScale * (aFlag > 1.5 ? 1.12 : 1.);
    r = clamp(r, aCell < -.5 ? .9 : 2., uMaxPx);
    vR = r; gl_PointSize = (2. * r + 9.) * uDpr;
    vType = aType; vProv = aProv; vSeed = aSeed; vFlag = aFlag; vCell = aCell;
    vA = aYear <= uYear ? 1. : 0.;
    if (uSel > .5 && aFlag < .5) vA *= .2;
    if (vA < .01) gl_Position = vec4(2., 2., 2., 1.);
  }`;
  const FS_NODE = `#version 300 es
  precision highp float;
  in float vType, vProv, vR, vSeed, vA, vFlag, vCell;
  uniform vec3 uInk, uGround, uCar, uBlue, uGhost; uniform float uDpr, uAtlasOn, uRealOn, uRealCols, uRealRows;
  uniform sampler2D uAtlas, uReal;
  out vec4 o;
  float ln(float d) { return 1. - smoothstep(.3, 1.1, abs(d)); }
  void main() {
    float S = 2. * vR + 9.; vec2 q = (gl_PointCoord - .5) * S; float r = vR, l = length(q);
    bool agent = vProv > 1.5, held = vCell > -.5;
    vec3 lineC = agent ? uBlue : uInk;
    float ring = vFlag > 1.5 ? ln(l - (r + 3.)) : 0.;
    if (!held) {
      /* only named: a stippled ghost of its kind, seen through a dot screen; it never covers anything */
      if (r < 1.9 || uAtlasOn < .5) { float a = (1. - smoothstep(r - .5, r + .5, l)) * .42; o = vec4(agent ? uBlue : uGhost, max(a, ring) * vA); if (o.a < .01) discard; return; }
      vec2 pc = q / (2. * r) + .5; if (pc.x < 0. || pc.y < 0. || pc.x > 1. || pc.y > 1.) { if (ring < .01) discard; o = vec4(uCar, ring * vA); return; }
      vec2 uv = (vec2(floor(vSeed * 8.), floor(vType + .5)) + clamp(pc, .002, .998)) / vec2(8., 10.);
      vec4 t = texture(uAtlas, uv);
      vec2 cell = fract(gl_FragCoord.xy / (2.6 * uDpr)) - .5; float dotm = 1. - smoothstep(.2, .34, length(cell));
      float L = clamp(t.r * (r < 8. ? 2.4 : 1.6), 0., 1.) * dotm;
      o = vec4(mix(agent ? uBlue : uGhost, uCar, ring), max(L * .9, ring) * vA); if (o.a < .01) discard; return;
    }
    if (r < 2.6) { float a = 1. - smoothstep(r - .6, r + .5, l); vec3 c = vProv > .5 && vProv < 1.5 ? uCar : lineC; o = vec4(c, max(a, ring) * vA * .95); if (o.a < .01) discard; return; }
    vec2 pc = q / (2. * r) + .5;
    vec4 t = vec4(0.);
    if (pc.x >= 0. && pc.y >= 0. && pc.x <= 1. && pc.y <= 1.) {
      if (uRealOn > .5) { vec2 uv = (vec2(mod(vCell, uRealCols), floor(vCell / uRealCols)) + clamp(pc, .003, .997)) / vec2(uRealCols, uRealRows); t = texture(uReal, uv); }
      else if (uAtlasOn > .5) { vec2 uv = (vec2(floor(vSeed * 8.), floor(vType + .5)) + clamp(pc, .002, .998)) / vec2(8., 10.); t = texture(uAtlas, uv); }
      else { t = vec4(1. - smoothstep(r - 1.5, r - .3, l) > .5 ? ln(l - r * .8) : 0., 0., 0., 1. - smoothstep(r * .8, r * .8 + 1., l)); }
    }
    float L = clamp(t.r * (r < 8. ? 2.3 : r < 22. ? 1.6 : 1.15), 0., 1.);
    float car = clamp(t.b, 0., 1.), blu = clamp(t.g, 0., 1.);
    vec3 c = uGround; c = mix(c, uCar, car * .85); c = mix(c, uBlue, blu * .85); c = mix(c, lineC, L);
    float a = t.a;
    if (vProv > .5 && vProv < 1.5 && r > 4.) { float nuc = 1. - smoothstep(r * .06 + 1., r * .06 + 2., l); c = mix(c, uCar, nuc); a = max(a, nuc); }
    c = mix(c, uCar, ring); a = max(a, ring);
    o = vec4(c, a * vA); if (o.a < .01) discard;
  }`;
  /* single threads: quadratic curves trimmed to the rims of their two bodies, drawn only when both ends are on the slide */
  const VS_EDGE = `#version 300 es
  in float aT; in vec4 aAB; in vec2 aRR; in float aConf; in float aYear; in float aW; in float aHot; in float aDamp; in float aIntra;
  uniform vec2 uView, uRes; uniform float uScale, uYear, uSel, uInferred, uZoom;
  out float vPx, vConf, vA;
  void main() {
    vec2 A = aAB.xy, B = aAB.zw, d = B - A; float len = max(length(d), 1e-5);
    vec2 C = (A + B) * .5 + vec2(-d.y, d.x) * .08;
    float t0 = clamp(aRR.x * 1.05 / len, 0., .45), t1 = 1. - clamp(aRR.y * 1.05 / len, 0., .45);
    float t = mix(t0, t1, aT), u = 1. - t;
    vec2 w = u * u * A + 2. * u * t * C + t * t * B;
    vec2 p = (w - uView) * uScale;
    gl_Position = vec4(p / (uRes * .5) * vec2(1., -1.), 0., 1.);
    vPx = t * len * uScale; vConf = aConf;
    vec2 sa = (A - uView) * uScale, sb = (B - uView) * uScale, hw = uRes * .5 + 30.;
    bool inView = all(lessThan(abs(sa), hw)) && all(lessThan(abs(sb), hw));
    float a = aYear <= uYear ? 1. : 0.;
    bool inf = aConf < .999;
    if (inf) a *= uInferred;
    if (aHot > .75) a *= inf ? .95 : .7;
    else if (aHot > .25) a *= inf ? .8 : .5;
    else {
      float indiv = smoothstep(2.4, 5.5, uZoom) * (inView ? 1. : 0.);
      if (aIntra < .5) indiv *= smoothstep(2.8, 4.5, uZoom);
      a *= indiv * aDamp * (inf ? (.22 + .36 * aConf) : (.06 + .16 * aW));
      if (uSel > .5) a = 0.;
    }
    vA = min(a, .95);
    if (vA < .004) gl_Position = vec4(2., 2., 2., 1.);
  }`;
  const FS_EDGE = `#version 300 es
  precision highp float;
  in float vPx, vConf, vA; uniform vec3 uInk, uBlue;
  out vec4 o;
  void main() {
    if (vConf < .999) { float period = mix(11., 3.6, vConf); if (fract(vPx / period) > 1.7 / period) discard; o = vec4(uBlue, vA); }
    else o = vec4(uInk, vA);
  }`;
  /* tracts: the asserted relations between two colonies, gathered; one fibre for every few, spindle-shaped, bent toward the
     centre of the slide as axopodia gather to the capsule. The bend is the layout's; the fibre count is the data's. */
  const VS_TRACT = `#version 300 es
  in vec2 aTS; in vec4 aAB; in vec2 aRR; in float aN; in float aInf;
  uniform vec2 uView, uRes; uniform float uScale, uTractA, uInferred;
  out float vU, vL, vNf, vA, vInf, vW;
  void main() {
    /* hierarchical routing through the capsule: a cubic whose inner handles lie on each colony's own radius, so every tract
       leaving a colony shares its spoke, and the spokes gather at the centre as axopodia do */
    vec2 A = aAB.xy, B = aAB.zw, C1 = A * .16, C2 = B * .16; float len = max(length(B - A), 1e-4);
    float t0 = clamp(aRR.x * .8 / len, 0., .4), t1 = 1. - clamp(aRR.y * .8 / len, 0., .4);
    float s = aTS.x, t = mix(t0, t1, s), u = 1. - t;
    vec2 w = u * u * u * A + 3. * u * u * t * C1 + 3. * u * t * t * C2 + t * t * t * B;
    vec2 tg = 3. * u * u * (C1 - A) + 6. * u * t * (C2 - C1) + 3. * t * t * (B - C2);
    vec2 p = (w - uView) * uScale; vec2 n = normalize(vec2(-tg.y, tg.x));
    float nf = clamp(ceil(sqrt(aN) * .8), 1., 7.);
    float W = aInf > .5 ? clamp(1.2 + .35 * sqrt(aN), 1.4, 3.4) : nf * 1.6 + .6;
    float taper = .42 + .58 * sin(3.14159 * s);
    p += n * aTS.y * W * .5 * taper;
    gl_Position = vec4(p / (uRes * .5) * vec2(1., -1.), 0., 1.);
    vU = aTS.y; vL = s * len * uScale * (t1 - t0); vNf = nf; vInf = aInf; vW = W * taper;
    vA = uTractA * (aInf > .5 ? uInferred : 1.) * clamp(aN / 6., .22, 1.) * (.3 + .7 * smoothstep(.1, .3, length(w)));
  }`;
  const FS_TRACT = `#version 300 es
  precision highp float;
  in float vU, vL, vNf, vA, vInf, vW; uniform vec3 uInk, uBlue;
  out vec4 o;
  void main() {
    if (vInf > .5) { float per = 6.5; float f = fract(vL / per); if (f > .42) discard; o = vec4(uBlue, vA * .75); return; }
    float u = (vU * .5 + .5) * vNf, f = abs(fract(u) - .5);
    float fib = 1. - smoothstep(.16, .44, f);
    float edge = 1. - smoothstep(.82, 1., abs(vU));
    o = vec4(uInk, vA * fib * .5 * max(edge, .35)); if (o.a < .004) discard;
  }`;
  const VS_SNOW = `#version 300 es
  in vec3 aP; uniform vec2 uView, uRes; uniform float uScale, uDpr, uTime;
  out float vS;
  void main() {
    float par = .25 + aP.z * .5;
    vec2 w = aP.xy + vec2(sin(uTime * .05 + aP.z * 40.), uTime * .012 * (.4 + aP.z)) * .08;
    w = mod(w + 1.6, 3.2) - 1.6;
    vec2 p = (w - uView * par) * uScale * (.5 + par * .5);
    gl_Position = vec4(p / (uRes * .5) * vec2(1., -1.), 0., 1.);
    vS = 10. + aP.z * 46.; gl_PointSize = vS * uDpr;
  }`;
  const FS_SNOW = `#version 300 es
  precision highp float; in float vS; uniform vec3 uInk; out vec4 o;
  void main() { float l = length(gl_PointCoord - .5) * 2.; float a = (1. - smoothstep(.0, 1., l)); o = vec4(uInk, a * a * .05); }`;

  function prog(gl, vs, fs) {
    const mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); }
    return { p, u };
  }
  const rgb = (css) => { const m = css.trim().match(/^#(..)(..)(..)$/); return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [0, 0, 0]; };
  const TYPE_NAME = { work: 'work', author: 'author', passage: 'passage', note: 'note', memory: 'memory', scene: 'chapter or scene', character: 'character', motif: 'motif', hypothesis: 'hypothesis', discovery: 'discovery' };
  const KIND_VERB = { contains: 'contains', wrote: 'wrote', annotates: 'annotates', echoes: 'echoes', cites: 'cites', recalls: 'recalls', drafts: 'drafts', inferred: 'inferred', bridges: 'bridges' };

  /* world radius of a body: held bodies are large enough to be read from mid zoom; named ones are dust */
  function radiusOf(n) {
    if (!n.ref) return 0.0026 + 0.0034 * n.weight;
    return 0.0078 + 0.021 * Math.pow(n.weight, 1.15) + (n.type === 'motif' ? 0.007 : n.type === 'work' ? 0.003 : 0);
  }
  /* bodies must not lie on one another: a short collision relaxation on the seeded layout, heavier bodies moving less */
  function relax(P, R, N) {
    const cell = 0.022, maxR = R.reduce((m, r) => Math.max(m, r), 0);
    for (let it = 0; it < 22; it++) {
      const grid = new Map();
      for (let i = 0; i < N; i++) { const k = Math.floor(P[i * 2] / cell) + ',' + Math.floor(P[i * 2 + 1] / cell); let b = grid.get(k); if (!b) grid.set(k, (b = [])); b.push(i); }
      for (let i = 0; i < N; i++) {
        const x = P[i * 2], y = P[i * 2 + 1], ri = R[i], span = Math.ceil((ri + maxR) / cell), cx = Math.floor(x / cell), cy = Math.floor(y / cell);
        for (let gx = cx - span; gx <= cx + span; gx++) for (let gy = cy - span; gy <= cy + span; gy++) {
          const b = grid.get(gx + ',' + gy); if (!b) continue;
          for (const j of b) {
            if (j <= i) continue; const dx = P[j * 2] - P[i * 2], dy = P[j * 2 + 1] - P[i * 2 + 1], need = ri + R[j]; const d2 = dx * dx + dy * dy;
            if (d2 >= need * need) continue; const d = Math.sqrt(d2) || 1e-6, ov = (need - d) * 0.5, wi = R[j] * R[j] / (ri * ri + R[j] * R[j]), ux = dx / d, uy = dy / d;
            P[i * 2] -= ux * ov * wi * 2; P[i * 2 + 1] -= uy * ov * wi * 2; P[j * 2] += ux * ov * (1 - wi) * 2; P[j * 2 + 1] += uy * ov * (1 - wi) * 2;
          }
        }
      }
    }
  }
  /* passages, notes and blocks share their book's body; chapters share their manuscript's colony */
  function bodyKey(ref) {
    const t = A.typeOf(ref), it = A.get(ref);
    if ((t === 'passage' || t === 'annotation' || t === 'text') && it.workId) return it.workId;
    if (t === 'block' || t === 'footnote') { const tx = A.get(ref.split(':')[0]); return tx && tx.workId ? tx.workId : ref; }
    if (t === 'chapter' && it.manuscriptId) return it.manuscriptId;
    return ref;
  }
  /* a real line to say while the camera rests on a colony: from a held record, never invented */
  function quoteFor(ref) {
    const t = A.typeOf(ref), it = A.get(ref); if (!it) return null; const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/[\s,;:.]+\S*$/, '') + '…' : s; };
    if (t === 'annotation' && it.quote) return { q: clip(it.quote, 150), who: 'marked by her, ' + H.date(it.date) + (it.note ? ' — “' + clip(it.note, 90) + '”' : ''), src: A.label(it.textId || it.workId), face: 'book' };
    if (t === 'passage' && it.text) return { q: clip(it.text, 160), who: '', src: A.label(ref), face: 'book' };
    if (t === 'memory') { const s = (it.text && it.text[0]) || (it.turns && it.turns[0] && it.turns[0].text); return s ? { q: clip(s, 160), who: H.date(it.date), src: it.title || 'her ' + it.kind, face: 'human' } : null; }
    if (t === 'motif' && it.gloss) return { q: clip(it.gloss, 160), who: 'her gloss, since ' + it.since, src: it.name, face: 'human' };
    if (t === 'discovery') return { q: clip(it.thesis, 170), who: H.agentName(it.agent) + ', ' + H.date(it.date), src: it.title, face: it.agent };
    if (t === 'hypothesis') return { q: clip(it.claim, 170), who: H.agentName(it.agent) + ', ' + it.confidence.toFixed(2), src: 'hypothesis', face: it.agent };
    if (t === 'work' && it.epigraph) return { q: clip(it.epigraph.text, 150), who: it.epigraph.source, src: it.title, face: 'book' };
    return null;
  }

  let S = null; // surface state
  const CACHE = {};
  function mount(root, args) {
    const g = graph(), N = g.nodes.length, E = g.edges.length, inferred = g.edges.filter((e) => e.confidence < 1).length;
    root.innerHTML = '<div class="ps ps-haul"><canvas class="haul-c"></canvas><div class="haul-labels"></div>' +
      '<header class="pl-h hz"><div class="pl-no">Habitus · Tafel 0 · ×1</div><h1 class="pl-title">The Haul</h1><p class="pl-lede">' + H.words(N) + ' bodies and ' + H.words(E) + ' threads: everything dredged from sixteen years, on one slide.</p>' +
      '<p class="haul-honest">What is drawn is held; what is stippled is only named. A solid fibre was asserted, a dotted one inferred. Nothing out of focus is data.</p></header>' +
      '<div class="haul-year hz"></div>' +
      '<aside class="haul-rule hz"><h3 class="sc">How to read the slide</h3>' +
      '<p><svg width="44" height="22" viewBox="0 0 44 22"><circle cx="13" cy="11" r="9" fill="none" stroke="var(--ink)" stroke-width="1"/><circle cx="13" cy="11" r="5" fill="none" stroke="var(--ink)" stroke-width=".8"/><path d="M13 2v-2M13 20v2M4 11h-3M22 11h3" stroke="var(--ink)"/><circle cx="36" cy="11" r="5" fill="none" stroke="var(--ink)" stroke-width="1.3" stroke-dasharray=".01 2.4" stroke-linecap="round"/></svg><span><b>Drawn</b> — held: ' + H.words(g.stats.real) + ' records with text behind them. <b>Stippled</b> — only named: ' + H.words(g.stats.synthetic) + ' labels, nothing behind them.</span></p>' +
      '<p><svg width="44" height="12"><path d="M1 3.5Q22 1 43 3.5M1 6Q22 3.5 43 6M1 8.5Q22 6 43 8.5" stroke="var(--ink)" stroke-width=".8" fill="none"/></svg><span><b>Fibre tract</b> — the asserted threads between two colonies; one fibre for every few. Single threads appear when both ends are in view.</span></p>' +
      '<p><svg width="44" height="8"><path d="M1 4h42" stroke="var(--blue)" stroke-width="1.6" stroke-dasharray=".01 4.4" stroke-linecap="round"/></svg><span><b class="bl">Dotted</b> — inferred by an agent; closer dots, surer. <span class="lnum">' + H.words(inferred) + '</span> threads. <kbd>I</kbd> removes them.</span></p>' +
      '<p><svg width="44" height="14"><circle cx="22" cy="7" r="6" fill="var(--ink)" opacity=".1"/><circle cx="22" cy="7" r="3" fill="var(--ink)" opacity=".1"/></svg><span><b>Out of focus</b> — decoration. <kbd>S</kbd> clears it.</span></p>' +
      '<p class="hk cap"><kbd>A</kbd> survey · <kbd>Y</kbd> the years · <kbd>0</kbd> whole slide · <kbd>Enter</kbd> fall into a page</p></aside>' +
      '<aside class="haul-card" hidden></aside><figure class="haul-cap" hidden></figure></div>';
    const cv = H.$('.haul-c', root), gl = cv.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) { H.$('.haul-rule', root).insertAdjacentHTML('afterbegin', '<p class="car">WebGL2 is not available in this browser; the Haul cannot be drawn.</p>'); S = { dead: true }; return; }
    const st = S = { root, cv, gl, g, view: [0, 0], tv: [0, 0], scale: 1, ts: 1, base: 1, sel: -1, hover: -1, year: 2026, playing: false, snow: true, inferred: 1, ambient: false, t0: performance.now(), raf: 0, labT: 0, dirty: true, hovE: [] };
    if (Q.get('hud') === '0') document.body.classList.add('nohud');
    // ---- bodies: size, place, relax
    const P = new Float32Array(T.positions), R = new Float32Array(N), type = new Float32Array(N), prov = new Float32Array(N), year = new Float32Array(N), seed = new Float32Array(N), cell = new Float32Array(N);
    st.flag = new Float32Array(N);
    for (let i = 0; i < N; i++) { const n = g.nodes[i]; R[i] = radiusOf(n); type[i] = T.nodeType[i]; prov[i] = T.nodeProvenance[i]; year[i] = n.year; seed[i] = ((i * 2654435761) >>> 0) / 4294967296; cell[i] = -1; }
    if (CACHE.P) P.set(CACHE.P); else { const RR = R.map((r, i) => r * (g.nodes[i].ref ? 1.18 : 1.25) + 0.0012); relax(P, RR, N); CACHE.P = P.slice(); }
    st.P = P; st.R = R; st.year0 = year;
    // colonies after relaxation: centre kept, radius measured
    st.cl = g.clusters.map((c) => ({ x: c.x, y: c.y, r: c.r, name: c.name, size: c.size, index: c.index, d: [] }));
    for (let i = 0; i < N; i++) { const c = st.cl[T.nodeCluster[i]]; c.d.push(Math.hypot(P[i * 2] - c.x, P[i * 2 + 1] - c.y)); }
    st.cl.forEach((c) => { c.d.sort((a, b) => a - b); c.r = c.d[Math.floor(c.d.length * 0.94)] || c.r; c.d = null; });
    // held bodies: one atlas cell per distinct specimen (every passage of a book shares the book's body)
    st.cells = []; const cellOf = new Map();
    if (CACHE.cells) { st.cells = CACHE.cells; cell.set(CACHE.cell); } else {
    for (let i = 0; i < N; i++) { const n = g.nodes[i]; if (!n.ref || !A.typeOf(n.ref)) continue; const key = bodyKey(n.ref); let k = cellOf.get(key); if (k == null) { let D; try { D = H.body(key, 2); } catch (e) { continue; } k = st.cells.length; cellOf.set(key, k); st.cells.push(D); } cell[i] = k; }
    CACHE.cells = st.cells; CACHE.cell = cell.slice(); }
    st.cell = cell;
    const nodeP = prog(gl, VS_NODE, FS_NODE), edgeP = prog(gl, VS_EDGE, FS_EDGE), tractP = prog(gl, VS_TRACT, FS_TRACT), snowP = prog(gl, VS_SNOW, FS_SNOW);
    const buf = (data, usage) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW); return b; };
    const attr = (p, name, b, n, div) => { const l = gl.getAttribLocation(p.p, name); if (l < 0) return; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, 0, 0); if (div) gl.vertexAttribDivisor(l, 1); };
    st.vaoN = gl.createVertexArray(); gl.bindVertexArray(st.vaoN);
    attr(nodeP, 'aPos', buf(P), 2); attr(nodeP, 'aR', buf(R), 1); attr(nodeP, 'aType', buf(type), 1); attr(nodeP, 'aProv', buf(prov), 1); attr(nodeP, 'aYear', buf(year), 1); attr(nodeP, 'aSeed', buf(seed), 1); attr(nodeP, 'aCell', buf(cell), 1);
    st.flagB = buf(st.flag, gl.DYNAMIC_DRAW); attr(nodeP, 'aFlag', st.flagB, 1);
    // ---- single threads
    const deg = new Float32Array(st.cl.length); for (let i = 0; i < N; i++) deg[T.nodeCluster[i]] += g.nodes[i].degree;
    const eP = new Float32Array(E * 4), eR = new Float32Array(E * 2), eC = new Float32Array(E), eY = new Float32Array(E), eW = new Float32Array(E), eD = new Float32Array(E), eI = new Float32Array(E);
    st.eHot = new Float32Array(E);
    const pairs = new Map();
    for (let i = 0; i < E; i++) {
      const s = T.edges[i * 2], t = T.edges[i * 2 + 1], cs = T.nodeCluster[s], ct = T.nodeCluster[t];
      eP.set([P[s * 2], P[s * 2 + 1], P[t * 2], P[t * 2 + 1]], i * 4); eR[i * 2] = R[s]; eR[i * 2 + 1] = R[t];
      eC[i] = T.edgeConfidence[i]; eY[i] = Math.max(year[s], year[t]); eW[i] = T.edgeWeight[i]; eI[i] = cs === ct ? 1 : 0;
      eD[i] = Math.min(1, 1 / Math.sqrt(Math.max(1, (deg[cs] + deg[ct]) / 2 / 700))) * (g.nodes[s].ref || g.nodes[t].ref ? 1 : 0.4);
      if (cs !== ct) { const a = Math.min(cs, ct), b = Math.max(cs, ct), k = a * 1000 + b; let p = pairs.get(k); if (!p) pairs.set(k, (p = { a, b, n: 0, inf: 0 })); if (eC[i] < 1) p.inf++; else p.n++; }
    }
    const SEG = 16, segT = new Float32Array(SEG * 2); for (let k = 0; k < SEG; k++) { segT[k * 2] = k / SEG; segT[k * 2 + 1] = (k + 1) / SEG; }
    st.SEG = SEG;
    st.vaoE = gl.createVertexArray(); gl.bindVertexArray(st.vaoE);
    attr(edgeP, 'aT', buf(segT), 1);
    attr(edgeP, 'aAB', buf(eP), 4, 1); attr(edgeP, 'aRR', buf(eR), 2, 1); attr(edgeP, 'aConf', buf(eC), 1, 1); attr(edgeP, 'aYear', buf(eY), 1, 1); attr(edgeP, 'aW', buf(eW), 1, 1); attr(edgeP, 'aDamp', buf(eD), 1, 1); attr(edgeP, 'aIntra', buf(eI), 1, 1);
    st.hotB = buf(st.eHot, gl.DYNAMIC_DRAW); attr(edgeP, 'aHot', st.hotB, 1, 1);
    // ---- tracts: one per pair of colonies (and one dotted for the inferred), thickness from the count
    const tr = []; for (const p of pairs.values()) { const A0 = st.cl[p.a], B0 = st.cl[p.b]; if (p.n) tr.push([A0.x, A0.y, B0.x, B0.y, A0.r, B0.r, p.n, 0]); if (p.inf) tr.push([A0.x, A0.y, B0.x, B0.y, A0.r, B0.r, p.inf, 1]); }
    st.pairs = pairs; st.NT = tr.length;
    const tAB = new Float32Array(tr.length * 4), tRR = new Float32Array(tr.length * 2), tN = new Float32Array(tr.length), tI = new Float32Array(tr.length);
    tr.forEach((x, i) => { tAB.set(x.slice(0, 4), i * 4); tRR[i * 2] = x[4]; tRR[i * 2 + 1] = x[5]; tN[i] = x[6]; tI[i] = x[7]; });
    const TS = 24, ts = new Float32Array((TS + 1) * 4); for (let k = 0; k <= TS; k++) { ts.set([k / TS, -1, k / TS, 1], k * 4); }
    st.TS = TS; st.vaoT = gl.createVertexArray(); gl.bindVertexArray(st.vaoT);
    attr(tractP, 'aTS', buf(ts), 2); attr(tractP, 'aAB', buf(tAB), 4, 1); attr(tractP, 'aRR', buf(tRR), 2, 1); attr(tractP, 'aN', buf(tN), 1, 1); attr(tractP, 'aInf', buf(tI), 1, 1);
    // ---- snow
    const SN = 260, sn = new Float32Array(SN * 3); let r = 7; const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
    for (let i = 0; i < SN; i++) { sn[i * 3] = rnd() * 3.2 - 1.6; sn[i * 3 + 1] = rnd() * 3.2 - 1.6; sn[i * 3 + 2] = rnd(); }
    st.vaoS = gl.createVertexArray(); gl.bindVertexArray(st.vaoS); attr(snowP, 'aP', buf(sn), 3); st.SN = SN;
    gl.bindVertexArray(null);
    st.nodeP = nodeP; st.edgeP = edgeP; st.tractP = tractP; st.snowP = snowP; st.N = N; st.E = E;
    st.maxPx = Math.min(gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 512, 1024) / 2 - 8;
    // label candidates: held first, heaviest first
    st.byWeight = g.nodes.map((n) => n.index).sort((a, b) => (g.nodes[b].ref ? 1 : 0) - (g.nodes[a].ref ? 1 : 0) || g.nodes[b].weight - g.nodes[a].weight);
    st.labels = H.$('.haul-labels', root); st.pool = [];
    colours(); resize(); fit(true); buildAtlas(st); buildReal(st);
    // ---- interaction
    let drag = null, moved = 0;
    cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, vx: st.tv[0], vy: st.tv[1] }; moved = 0; cv.setPointerCapture(e.pointerId); wake(); });
    cv.addEventListener('pointermove', (e) => {
      if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; moved = Math.max(moved, Math.abs(dx) + Math.abs(dy)); st.tv = [drag.vx - dx / st.ts, drag.vy - dy / st.ts]; st.vel = [-(e.movementX || 0) / st.ts, -(e.movementY || 0) / st.ts]; }
      else { const i = pick(e.clientX, e.clientY); if (i !== st.hover) { setHover(i); cv.style.cursor = i >= 0 ? 'pointer' : 'grab'; tipFor(i, e.clientX, e.clientY); } }
    });
    cv.addEventListener('pointerup', (e) => { if (drag && moved < 5) { const i = pick(e.clientX, e.clientY); take(i); } else if (drag && st.vel) { st.tv = [st.tv[0] + st.vel[0] * 9, st.tv[1] + st.vel[1] * 9]; } drag = null; });
    cv.addEventListener('dblclick', (e) => { const i = pick(e.clientX, e.clientY); if (i >= 0) { take(i); descend(i); } });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); wake(); const rect = cv.getBoundingClientRect(), mx = e.clientX - rect.left - rect.width / 2, my = e.clientY - rect.top - rect.height / 2; const k = Math.exp(-e.deltaY * 0.0016), ns = Math.max(st.base * 0.7, Math.min(st.base * 60, st.ts * k)); const wx = st.tv[0] + mx / st.ts, wy = st.tv[1] + my / st.ts; st.tv = [wx - mx / ns, wy - my / ns]; st.ts = ns; }, { passive: false });
    cv.addEventListener('pointerleave', () => { setHover(-1); H.tip(null); });
    // ---- where to begin: a link, a URL parameter, the thing she was just looking at (the rise), or the whole slide
    const focus = (args && args[0]) || Q.get('focus'), zq = Q.get('zoom');
    const idx = (id) => g.nodes.findIndex((n) => n.id === id || n.ref === id);
    if (focus && idx(focus) >= 0) { const i = idx(focus); take(i, false); st.tv = [P[i * 2], P[i * 2 + 1]]; st.ts = st.base * (zq === 'mid' ? 3 : zq === 'far' ? 1 : 9); st.view = st.tv.slice(); st.scale = st.ts * 0.9; }
    else if (zq === 'mid' || zq === 'near') { const i = idx('m-whiteness') >= 0 ? idx('m-whiteness') : st.byWeight[0]; st.tv = zq === 'near' ? [P[i * 2], P[i * 2 + 1]] : [st.cl[0].x, st.cl[0].y]; st.ts = st.base * (zq === 'near' ? 9 : 3); st.view = st.tv.slice(); st.scale = st.ts; }
    else if (H.here && !H.reduced && Q.get('ambient') !== '1') { // the thing she was looking at goes back into the tow: start on it, close, and draw back to the whole slide
      const i = idx(H.here); if (i >= 0) { const z0 = Math.max(5, Math.min(40, 150 / (R[i] * st.base))); st.rise = { t0: performance.now(), i, x: P[i * 2], y: P[i * 2 + 1], z0 }; st.flag[i] = 2; upload(); st.mark = i; flash(A.label(H.here) + ' — back in the haul, one body of ' + H.words(N)); }
    }
    if (Q.get('ambient') === '1') setAmbient(true);
    const loop = (now) => { st.raf = requestAnimationFrame(loop); frame(now); }; st.raf = requestAnimationFrame(loop);
  }

  /* ---- atlases. Channels: r = line, g = blue tissue, b = carmine tissue, a = coverage (the body's ground is opaque) ---- */
  const ATLAS_STYLE = 'path{fill:none;stroke:#f00;vector-effect:non-scaling-stroke;stroke-linecap:round;stroke-linejoin:round}' +
    '.mk{stroke-width:1.5}.mh{stroke-width:1}.mf{stroke-width:.8;opacity:.5}.mm{stroke-width:.8;opacity:.65}.md{stroke-width:1.8;stroke-dasharray:.01 4.4}.ms{stroke-width:1.4}' +
    '.mg,.mgk2{fill:#000;stroke:none}.mgk{fill:#000;stroke-width:1.2}.mgap{stroke:#000;stroke-width:6}.mi{fill:#f00;stroke:none}' +
    '.mt{fill:#00f;fill-opacity:.35;stroke:#00f;stroke-width:1}.mt2,.mpinh{fill:#00f;stroke:none}.mts,.mto,.mpin{stroke:#00f;stroke-width:1.5}' +
    '.mb{fill:#0f0;fill-opacity:.3;stroke:#0f0;stroke-width:1}.mb2{fill:#0f0;stroke:none}.mbw{fill:#0f0;fill-opacity:.25;stroke:none}.mbs,.mbo,.mkb{stroke:#0f0;stroke-width:1.5}.mdb{stroke:#0f0;stroke-width:1.8;stroke-dasharray:.01 4.4}';
  function specimen(type, v) {
    const M = window.MORPH, seed = 101 + v * 7919 + type.length * 31, lod = 2;
    switch (type) {
      case 'work': return M.radiolarian({ n: 3 + (v % 6), shells: 1 + (v % 4), spineLen: 14 + ((v * 5) % 26), seed, lod, barbs: v % 3, bySpines: v % 2 ? 9 : 0, sides: [6, 12, 6, 4][v % 4] });
      case 'author': return M.nassellarian({ segs: 2 + (v % 3), n: 3 + (v % 5), horn: 10 + v * 3, feet: 14 + (v % 3) * 6, seed, lod: 1 });
      case 'passage': return M.pennate({ striae: 18 + v * 3, shape: ['navicula', 'pinnularia', 'capitate', 'gomphonema'][v % 4], W: 11 + (v % 3) * 2, L: 58 + (v % 2) * 10, lod: 1 });
      case 'note': { const n = 3 + (v % 4); return M.foram({ chambers: Array.from({ length: n }, (_, i) => ({ size: 0.4 + i * 0.25 })), coil: v % 2 ? 'biserial' : 'uniserial', lod, seed }); }
      case 'memory': { const n = 4 + (v % 5); return M.foram({ chambers: Array.from({ length: n }, (_, i) => ({ size: 0.5 + i * 0.2, spines: i === n - 1 ? 5 + v : 0 })), coil: ['spiral', 'spiral', 'cluster', 'spiral', 'uniserial', 'spiral', 'cluster', 'spiral'][v], lod, seed }); }
      case 'scene': return M.colony({ parts: [{ zooids: Array.from({ length: 2 + (v % 3) }, (_, i) => ({ size: 0.6 + ((v + i) % 4) * 0.3, state: ['revised', 'drafted', 'revised', 'stalled'][(v + i) % 4], tent: 2 + v % 4 })) }], lod, unit: 30, sag: 6 });
      case 'character': return M.centric({ n: 5 + v, variant: 'arachno', lod, seed, processes: v % 4 });
      case 'motif': return M.centric({ n: 6 + v, variant: v % 2 ? 'actino' : 'coscino', lod, seed, processes: 2 + v % 5, setae: v % 3 ? 0 : 9 });
      case 'hypothesis': return M.radiolarian({ n: 3 + (v % 4), shells: 1 + (v % 3), spines: Array.from({ length: 3 + (v % 4) }, (_, i) => ({ len: 24 + (i * 7) % 16, broken: i === 1 && v % 3 === 0, dotted: i === 2 && v % 2 === 0 })), complete: 0.35 + v * 0.08, gap: -0.75, blueTissue: true, tissue: 0.3, seed, lod, sides: 12, fill: 0.6 });
      default: return M.centric({ n: 3 + (v % 5), variant: 'arachno', lod, seed, complete: 0.45 + v * 0.07, rings: 3 + v % 4 });
    }
  }
  const svgOf = (D, CELL) => { const s = Math.max(D.w, D.h) + 10, x = (D.x0 + D.x1) / 2 - s / 2, y = (D.y0 + D.y1) / 2 - s / 2; return '<svg xmlns="http://www.w3.org/2000/svg" width="' + CELL + '" height="' + CELL + '" viewBox="' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ' + s.toFixed(1) + ' ' + s.toFixed(1) + '"><style>' + ATLAS_STYLE + '</style>' + D.inner() + '</svg>'; };
  const draw = (ctx, svg, x, y, CELL) => { const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); return img.decode().then(() => ctx.drawImage(img, x, y, CELL, CELL)).catch(() => {}); };
  function upTex(gl, cv) {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }
  async function buildAtlas(st) {
    if (CACHE.atlas) { st.tex = upTex(st.gl, CACHE.atlas); return; }
    const CELL = 160, COLS = 8, types = T.types, cv = document.createElement('canvas');
    cv.width = CELL * COLS; cv.height = CELL * types.length; const ctx = cv.getContext('2d'); const jobs = [];
    types.forEach((type, row) => { for (let v = 0; v < COLS; v++) jobs.push(draw(ctx, svgOf(specimen(type, v), CELL), v * CELL, row * CELL, CELL)); });
    await Promise.all(jobs); if (S !== st) return;
    CACHE.atlas = cv; st.tex = upTex(st.gl, cv);
  }
  /* every held body, grown from its own record, as on the plates */
  async function buildReal(st) {
    if (CACHE.real) { st.realTex = upTex(st.gl, CACHE.real.cv); st.realCols = CACHE.real.cols; st.realRows = CACHE.real.rows; return; }
    const CELL = 128, n = st.cells.length, COLS = Math.ceil(Math.sqrt(n)), ROWS = Math.ceil(n / COLS), cv = document.createElement('canvas');
    cv.width = CELL * COLS; cv.height = CELL * ROWS; const ctx = cv.getContext('2d');
    for (let k = 0; k < n; k += 24) { await Promise.all(st.cells.slice(k, k + 24).map((D, j) => draw(ctx, svgOf(D, CELL), ((k + j) % COLS) * CELL, Math.floor((k + j) / COLS) * CELL, CELL))); if (S !== st) return; }
    CACHE.real = { cv, cols: COLS, rows: ROWS }; st.realTex = upTex(st.gl, cv); st.realCols = COLS; st.realRows = ROWS;
  }
  function wake() { if (S) { S.rise = null; S.descent = null; } if (S && S.ambient) setAmbient(false); }
  function colours() {
    const cs = getComputedStyle(H.$('.ps-haul', S.root)), dark = document.body.dataset.field === 'dark';
    S.col = { ink: rgb(cs.getPropertyValue('--ink')), ground: rgb(cs.getPropertyValue('--stone')), car: rgb(cs.getPropertyValue('--carmine')), blue: rgb(cs.getPropertyValue('--blue')), ghost: rgb(dark ? '#8f8b80' : '#6d6b64') };
  }
  function resize() {
    const st = S; if (!st || st.dead) return; const r = st.cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    st.W = r.width; st.Hh = r.height; st.dpr = dpr; st.cv.width = Math.round(r.width * dpr); st.cv.height = Math.round(r.height * dpr);
    const old = st.base; st.base = Math.min(st.W, st.Hh) * 0.47; if (old) { st.ts *= st.base / old; st.scale *= st.base / old; }
  }
  function fit(now) { const st = S; st.tv = [0.05, 0.0]; st.ts = st.base; if (now) { st.view = st.tv.slice(); st.scale = st.ts; } }
  function pick(cx, cy) {
    const st = S, r = st.cv.getBoundingClientRect(), mx = cx - r.left - r.width / 2, my = cy - r.top - r.height / 2;
    let best = -1, bd = 1e9;
    for (let i = 0; i < st.N; i++) { if (st.year0[i] > st.year) continue; const dx = (st.P[i * 2] - st.view[0]) * st.scale - mx, dy = (st.P[i * 2 + 1] - st.view[1]) * st.scale - my, rr = Math.max(5, st.R[i] * st.scale + 2), d = dx * dx + dy * dy; if (d < rr * rr && d / (rr * rr) < bd) { bd = d / (rr * rr); best = i; } }
    return best;
  }
  function tipFor(i, x, y) {
    if (i < 0 || i === S.sel) { H.tip(null); return; } const n = S.g.nodes[i];
    H.tip('<span class="hv-n' + (n.ref ? '' : ' named') + ' hv-' + n.provenance + '">' + H.esc(n.label) + '</span><br><span class="cap">' + TYPE_NAME[n.type] + ' · ' + n.year + ' · ' + n.degree + ' threads · ' + (n.ref ? 'held' : 'only named') + '</span>', x, y);
  }
  function setHover(i) {
    const st = S; for (const e of st.hovE) if (st.eHot[e] === 0.5) st.eHot[e] = 0; st.hovE = []; st.hover = i;
    if (i >= 0 && i !== st.sel) for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) { const e = T.adjEdges[k]; if (st.eHot[e] === 0) { st.eHot[e] = 0.5; st.hovE.push(e); } }
    upload(); st.dirty = true;
  }
  /* take up one body. A hub is never drawn whole: at most forty threads, chosen across kinds and destinations, the rest counted */
  function take(i, fly) {
    const st = S, g = st.g, card = H.$('.haul-card', st.root);
    st.sel = i; st.flag.fill(0); st.eHot.fill(0); st.hovE = []; st.dirty = true;
    if (i < 0) {
      card.hidden = true; upload();
      if (document.body.classList.contains('nohud') && window.parent !== window) window.parent.postMessage({ type: 'graph.select', node: null }, '*');
      return;
    }
    const n = g.nodes[i]; st.flag[i] = 2; if (n.ref) H.here = n.ref;
    if (document.body.classList.contains('nohud') && window.parent !== window) {
      window.parent.postMessage({
        type: 'graph.select',
        node: { id: n.ref || n.id, ref: n.ref || null, kind: n.type, title: n.label, provenance: n.provenance, year: n.year, cluster: st.cl[n.cluster] ? st.cl[n.cluster].name : '', degree: n.degree, held: !!n.ref },
      }, '*');
    }
    const groups = new Map();
    for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) {
      const j = T.adjNeighbors[k], e = T.adjEdges[k], ed = g.edges[e], key = ed.kind + '|' + T.nodeCluster[j];
      let gr = groups.get(key); if (!gr) groups.set(key, (gr = { kind: ed.kind, cl: T.nodeCluster[j], items: [] })); gr.items.push({ j, e });
    }
    const gs = [...groups.values()].sort((a, b) => b.items.length - a.items.length);
    gs.forEach((gr) => gr.items.sort((a, b) => (g.nodes[b.j].ref ? 1 : 0) - (g.nodes[a.j].ref ? 1 : 0) || g.nodes[b.j].weight - g.nodes[a.j].weight));
    const MAX = 40; let drawn = 0; const shown = new Set();
    for (let round = 0; drawn < MAX; round++) { let any = false; for (const gr of gs) { if (drawn >= MAX) break; const it = gr.items[round]; if (!it) continue; any = true; shown.add(it); drawn++; } if (!any) break; }
    for (const it of shown) { st.flag[it.j] = Math.max(st.flag[it.j], 1); st.eHot[it.e] = 1; }
    upload();
    const total = n.degree, inf = gs.reduce((s, gr) => s + gr.items.filter((x) => g.edges[x.e].confidence < 1).length, 0);
    const row = (x) => { const m = g.nodes[x.j], e = g.edges[x.e], d = e.confidence < 1; return '<a data-j="' + x.j + '" class="' + (m.ref ? '' : 'named') + '"><svg width="22" height="8"><path d="M1 4h20" stroke="var(--' + (d ? 'blue' : 'ink') + ')" stroke-width="' + (d ? 1.6 : 1) + '"' + (d ? ' stroke-dasharray=".01 ' + (8 - 5 * e.confidence).toFixed(1) + '" stroke-linecap="round"' : '') + '/></svg><span class="hc-nl hv-n hv-' + m.provenance + '">' + H.esc(m.label) + '</span>' + (d ? '<span class="hc-ek">' + e.confidence.toFixed(2) + '</span>' : '<span></span>') + '</a>'; };
    const shownGroups = gs.filter((gr) => gr.items.some((x) => shown.has(x)));
    const rest = gs.map((gr) => ({ gr, n: gr.items.filter((x) => !shown.has(x)).length })).filter((x) => x.n);
    card.hidden = false;
    card.innerHTML = '<button class="hc-x" data-tip="Put it back — Esc">×</button><div class="hc-b">' + (n.ref && A.get(n.ref) ? H.bodySVG(n.ref, 150, 2, H.reduced ? '' : 'draw') : '<div class="hc-none"><span>only named</span></div>') + '</div>' +
      '<div class="hc-k sc">' + TYPE_NAME[n.type] + ' · ' + (A.meta.provenance[n.provenance] ? A.meta.provenance[n.provenance].label.toLowerCase() : n.provenance) + ' · ' + n.year + '</div><h2 class="hc-t hv-n hv-' + n.provenance + (n.ref ? '' : ' named') + '">' + H.esc(n.label) + '</h2>' +
      '<p class="cap">In “' + H.esc(st.cl[n.cluster].name) + '”. ' + total + ' threads' + (inf ? ', ' + inf + ' inferred' : '') + '.' + (total > drawn ? ' ' + drawn + ' are drawn, across ' + shownGroups.length + ' kinds and colonies; the rest are counted below.' : '') + '</p>' +
      (n.ref && H.hrefOf(n.ref) ? '<a class="open-leaf hc-open" href="' + H.hrefOf(n.ref) + '"><span></span><span><b>Fall into it</b> ' + H.esc(A.label(n.ref)) + '</span><span class="ol-m">Enter</span></a>'
        : '<p class="hc-nothing">Nothing is held behind this name: it is a label the haul generated, without text. <span class="lnum">Enter</span> takes up its nearest held neighbour instead.</p>') +
      '<div class="hc-n">' + shownGroups.map((gr) => '<h3 class="hc-g"><span>' + KIND_VERB[gr.kind] + '</span> <i>in ' + H.esc(st.cl[gr.cl].name) + '</i><span class="lnum">' + gr.items.length + '</span></h3>' + gr.items.filter((x) => shown.has(x)).map(row).join('')).join('') + '</div>' +
      (rest.length ? '<p class="cap hc-rest">Not drawn: ' + rest.slice(0, 8).map((x) => x.n + ' ' + KIND_VERB[x.gr.kind] + ' in ' + H.esc(st.cl[x.gr.cl].name)).join(' · ') + (rest.length > 8 ? ' · and ' + rest.slice(8).reduce((s, x) => s + x.n, 0) + ' more' : '') + '.</p>' : '');
    H.$('.hc-x', card).onclick = () => take(-1);
    card.querySelectorAll('[data-j]').forEach((a) => { a.onclick = () => take(+a.dataset.j, true); });
    const ol = H.$('.hc-open', card); if (ol) ol.onclick = (e) => { e.preventDefault(); descend(i); };
    if (fly) { st.tv = [st.P[i * 2] + 130 / Math.max(st.ts, st.base * 5), st.P[i * 2 + 1]]; st.ts = Math.max(st.ts, Math.min(st.base * 12, 60 / (st.R[i] * 1))); }
  }
  /* leave by falling into a page: the objective drops onto the body and the page it holds is opened */
  function descend(i) {
    const st = S, n = st.g.nodes[i];
    if (document.body.classList.contains('nohud') && window.parent !== window) {
      if (n.ref) window.parent.postMessage({ type: 'graph.open', id: n.ref, kind: n.type }, '*');
      return;
    }
    if (!n.ref || !H.hrefOf(n.ref)) { answerNamed(i); return; }
    if (H.reduced) { H.open(n.ref); return; }
    st.descent = { t0: performance.now(), x0: st.view[0], y0: st.view[1], z0: st.scale, x: st.P[i * 2], y: st.P[i * 2 + 1], z1: Math.min(st.base * 80, 260 / st.R[i]), ref: n.ref };
    H.$('.ps-haul', st.root).classList.add('falling');
  }
  /* Enter on a name with nothing behind it must still answer */
  function answerNamed(i) {
    const st = S, g = st.g; let best = -1, bw = -1;
    for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) { const j = T.adjNeighbors[k]; if (g.nodes[j].ref && g.nodes[j].weight > bw) { bw = g.nodes[j].weight; best = j; } }
    const card = H.$('.haul-card', st.root), msg = H.$('.hc-nothing', card); if (msg) { msg.classList.remove('pulse'); void msg.offsetWidth; msg.classList.add('pulse'); }
    if (best < 0) { flash('“' + g.nodes[i].label + '” is only named: nothing is held behind it, and nothing held touches it.'); return; }
    flash('“' + g.nodes[i].label + '” is only named. Its nearest held neighbour is taken up instead: ' + g.nodes[best].label + '.');
    setTimeout(() => { if (S === st) take(best, true); }, 650);
  }
  function upload() { const st = S, gl = st.gl; gl.bindBuffer(gl.ARRAY_BUFFER, st.flagB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, st.flag); gl.bindBuffer(gl.ARRAY_BUFFER, st.hotB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, st.eHot); }

  /* ---- ambient: a survey under the microscope. The stage rests on one colony at a time, refocuses, and a real line from a
     held record in that colony is set beside it, with its source. Nothing is said that the archive does not contain. ---- */
  function setAmbient(on) {
    const st = S; st.ambient = on; document.body.classList.toggle('ambient', on); st.ambT = performance.now(); st.ambI = -1;
    const cap = H.$('.haul-cap', st.root); if (!on) { cap.hidden = true; cap.classList.remove('on'); st.cv.style.filter = ''; st.mark = null; }
    if (on) { take(-1); st.order = st.cl.map((c, k) => k).sort((a, b) => st.cl[b].size - st.cl[a].size); }
  }
  function survey(now) {
    const st = S, DW = 22, t = Math.max(0, now - st.ambT) / 1000, k = Math.floor(t / DW), local = t - k * DW;
    if (k !== st.ambI) {
      st.ambI = k; const ci = st.order[k % st.order.length], c = st.cl[ci];
      const held = []; for (let i = 0; i < st.N; i++) if (T.nodeCluster[i] === ci && st.g.nodes[i].ref) held.push(i);
      held.sort((a, b) => st.g.nodes[b].weight - st.g.nodes[a].weight);
      let pickI = -1, q = null; for (let m = 0; m < held.length; m++) { const i = held[(m + Math.floor(k / st.order.length) * 3) % held.length]; q = quoteFor(st.g.nodes[i].ref); if (q) { pickI = i; break; } }
      st.amb = { c, i: pickI, q, z: st.base * Math.max(2.2, Math.min(6, 0.42 / c.r)) };
      st.mark = pickI >= 0 ? pickI : null; st.flag.fill(0); if (pickI >= 0) st.flag[pickI] = 2; upload();
      const cv = st.cv; cv.style.transition = 'none'; cv.style.filter = H.reduced ? '' : 'blur(7px)'; void cv.offsetWidth; cv.style.transition = 'filter 1.6s cubic-bezier(.3,.7,.3,1)'; cv.style.filter = 'blur(0)';
      const cap = H.$('.haul-cap', st.root); cap.classList.remove('on'); cap.hidden = true;
      if (q) { cap.innerHTML = '<figcaption class="sc">' + H.esc(c.name) + ' · ' + H.words(c.size) + ' bodies</figcaption><blockquote class="hq-' + q.face + '">' + H.esc(q.q) + '</blockquote><p class="cap">' + H.esc(q.src) + (q.who ? ' — ' + H.esc(q.who) : '') + '</p>'; }
    }
    const a = st.amb, cap = H.$('.haul-cap', st.root);
    if (a.q && local > 2.4 && local < DW - 2 && cap.hidden) { cap.hidden = false; requestAnimationFrame(() => cap.classList.add('on')); }
    if (local > DW - 2 && cap.classList.contains('on')) cap.classList.remove('on');
    const tx = a.i >= 0 ? (a.c.x + st.P[a.i * 2]) / 2 : a.c.x, ty = a.i >= 0 ? (a.c.y + st.P[a.i * 2 + 1]) / 2 : a.c.y;
    st.tv = [tx + Math.sin(t * 0.09) * 0.02 + 0.08 * (st.W > 1200 ? 1 : 0) / (a.z / st.base), ty + Math.cos(t * 0.07) * 0.015]; st.ts = a.z * (1 + 0.06 * Math.sin(local / DW * Math.PI));
  }
  function setYearLabel() { const el = H.$('.haul-year', S.root); el.textContent = S.year < 2026 || S.playing ? String(Math.floor(S.year)) : ''; }

  function layoutLabels() {
    const st = S, g = st.g, z = st.scale / st.base, out = [], occ = [];
    const put = (x, y, w, h) => { for (const o of occ) if (x < o[0] + o[2] && x + w > o[0] && y < o[1] + o[3] && y + h > o[1]) return false; occ.push([x, y, w, h]); return true; };
    for (const el of st.root.querySelectorAll('.haul-rule, .ps-haul > .pl-h, .haul-card:not([hidden]), .haul-cap:not([hidden]), .haul-flash')) { const b = el.getBoundingClientRect(); if (b.width && getComputedStyle(el).opacity !== '0') occ.push([b.left - 6, b.top - 6, b.width + 12, b.height + 12]); }
    const sx = (wx) => (wx - st.view[0]) * st.scale + st.W / 2, sy = (wy) => (wy - st.view[1]) * st.scale + st.Hh / 2;
    const rOf = (i) => Math.max(2, st.R[i] * st.scale);
    // the marked body first (the one she came from, or the survey's)
    if (st.mark != null && st.sel < 0) { const i = st.mark, nd = g.nodes[i], r = rOf(i), x = sx(st.P[i * 2]), y = sy(st.P[i * 2 + 1]); if (x > 0 && x < st.W && y > 0 && y < st.Hh) { const w = Math.min(260, nd.label.length * 6.6 + 8); occ.push([x - r - 4, y - r - 4, 2 * r + 8, 2 * r + 8]); occ.push([x + r + 5, y - 9, w, 18]); out.push({ k: 'm', cls: 'hl-n sel hv-' + nd.provenance, x: x + r + 7, y, t: nd.label, o: 1 }); } }
    if (st.sel >= 0) { const i = st.sel, nd = g.nodes[i], r = rOf(i), x = sx(st.P[i * 2]), y = sy(st.P[i * 2 + 1]); occ.push([x - r - 4, y - r - 4, 2 * r + 8, 2 * r + 8]); const w = Math.min(260, nd.label.length * 6.6 + 8); occ.push([x + r + 5, y - 9, w, 18]); out.push({ k: 's', cls: 'hl-n sel hv-' + nd.provenance + (nd.ref ? '' : ' named'), x: x + r + 7, y, t: nd.label, o: 1 }); }
    // colony names stand outside their colony, on the radius from the centre of the slide, as figure legends do
    if (z < 3.4) for (const c of st.cl) {
      const L = Math.hypot(c.x, c.y), ux = L > 0.02 ? c.x / L : 0, uy = L > 0.02 ? c.y / L : 1, rr = c.r * st.scale + 14;
      const x = sx(c.x) + ux * rr, y = sy(c.y) + uy * rr; if (x < 40 || x > st.W - 40 || y < 30 || y > st.Hh - 30) continue;
      const held = [st.hover, st.sel].some((i) => i >= 0 && g.nodes[i].cluster === c.index);   // embedded: the count only for the colony in hand
      const lt = document.body.classList.contains('nohud') && !held ? c.name : c.name + ' · ' + H.words(c.size), w = lt.length * 8.4 + 8, al = ux > 0.35 ? 0 : ux < -0.35 ? 1 : 0.5, bx = x - w * al;
      if (put(bx, y - 9, w, 20)) out.push({ k: 'c' + c.index, cls: 'hl-c a' + (al * 2), x, y, t: lt, o: Math.min(1, (3.4 - z) / 0.8) });
    }
    const max = z < 1.6 ? 12 : z < 4 ? 30 : 44; let n = 0;
    for (const i of st.byWeight) {
      if (n >= max) break; const nd = g.nodes[i]; if (nd.year > st.year || i === st.sel || i === st.mark) continue;
      const r = rOf(i); if (r < (nd.ref ? (z < 1.6 ? 9 : 7) : 9)) continue;
      const x = sx(st.P[i * 2]), y = sy(st.P[i * 2 + 1]); if (x < 10 || x > st.W - 60 || y < 10 || y > st.Hh - 10) continue;
      if (st.sel >= 0 && !st.flag[i]) continue;
      const w = Math.min(240, nd.label.length * 6.4 + 8); if (!put(x + r + 3, y - 8, w, 16)) continue;
      out.push({ k: 'n' + i, cls: 'hl-n hv-' + nd.provenance + (nd.ref ? '' : ' named'), x: x + r + 5, y, t: nd.label, o: 1 }); n++;
    }
    while (st.pool.length < out.length) { const e = document.createElement('span'); st.labels.appendChild(e); st.pool.push(e); }
    st.pool.forEach((e, k) => { const o = out[k]; if (!o) { if (e.style.display !== 'none') e.style.display = 'none'; return; } if (e._t !== o.t) { e.textContent = o.t; e._t = o.t; } if (e._c !== o.cls) { e.className = o.cls; e._c = o.cls; } e.style.display = ''; e.style.opacity = o.o; e.style.transform = 'translate(' + Math.round(o.x) + 'px,' + Math.round(o.y) + 'px)'; });
  }

  const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  function frame(now) {
    const st = S; if (!st || st.dead) return; const gl = st.gl;
    const dt = Math.min(0.05, (now - (st.last || now)) / 1000); st.last = now;
    if (st.ambient) survey(now);
    if (st.rise) { st.rise.p = Math.min(1, (st.rise.p || 0) + Math.min(dt, 1 / 40) / 2.6); const p = st.rise.p, e = ease(p), z = Math.exp(Math.log(st.rise.z0) * (1 - e)) * st.base; st.view = [st.rise.x + (0.05 - st.rise.x) * e, st.rise.y + (0 - st.rise.y) * e]; st.tv = st.view.slice(); st.scale = st.ts = z; if (p >= 1) st.rise = null; }
    if (st.descent) { const d = st.descent; d.p = Math.min(1, (d.p || 0) + Math.min(dt, 1 / 40) / 0.72); const p = d.p, e = p * p * (3 - 2 * p), z = Math.exp(Math.log(d.z0) + (Math.log(d.z1) - Math.log(d.z0)) * e * e); st.view = [d.x0 + (d.x - d.x0) * Math.min(1, e * 1.6), d.y0 + (d.y - d.y0) * Math.min(1, e * 1.6)]; st.tv = st.view.slice(); st.scale = st.ts = z; if (p >= 1) { st.descent = null; H.open(d.ref); return; } }
    if (st.playing) { st.year += dt * 1.25; if (st.year >= 2026.99) { st.year = 2026; st.playing = false; } setYearLabel(); }
    const k = 1 - Math.exp(-dt * (st.ambient ? 0.6 : 9));
    const pv = st.view[0] + st.view[1] + st.scale;
    st.view[0] += (st.tv[0] - st.view[0]) * k; st.view[1] += (st.tv[1] - st.view[1]) * k; st.scale *= Math.pow(st.ts / st.scale, k);
    const movedCam = Math.abs(st.view[0] + st.view[1] + st.scale - pv) > 1e-7;
    const z = st.scale / st.base;
    gl.viewport(0, 0, st.cv.width, st.cv.height);
    const c = st.col; gl.clearColor(c.ground[0], c.ground[1], c.ground[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const common = (p) => { gl.useProgram(p.p); gl.uniform2f(p.u.uView, st.view[0], st.view[1]); gl.uniform2f(p.u.uRes, st.W, st.Hh); gl.uniform1f(p.u.uScale, st.scale); if (p.u.uDpr) gl.uniform1f(p.u.uDpr, st.dpr); if (p.u.uYear) gl.uniform1f(p.u.uYear, Math.floor(st.year)); if (p.u.uSel) gl.uniform1f(p.u.uSel, st.sel >= 0 ? 1 : 0); if (p.u.uInk) gl.uniform3fv(p.u.uInk, c.ink); if (p.u.uBlue) gl.uniform3fv(p.u.uBlue, c.blue); if (p.u.uCar) gl.uniform3fv(p.u.uCar, c.car); if (p.u.uGround) gl.uniform3fv(p.u.uGround, c.ground); if (p.u.uGhost) gl.uniform3fv(p.u.uGhost, c.ghost); if (p.u.uInferred) gl.uniform1f(p.u.uInferred, st.inferred); };
    if (st.snow) { common(st.snowP); gl.uniform1f(st.snowP.u.uTime, H.reduced ? 0 : (now - st.t0) / 1000); gl.bindVertexArray(st.vaoS); gl.drawArrays(gl.POINTS, 0, st.SN); }
    // tracts: full at the whole slide, a faint veil once single threads can be told apart
    const tA = (1 - 0.8 * smooth(1.4, 4.2, z)) * (st.sel >= 0 ? 0.3 : 1) * (st.playing ? Math.max(0.1, (st.year - 2011) / 15) : 1);
    common(st.tractP); gl.uniform1f(st.tractP.u.uTractA, tA); gl.bindVertexArray(st.vaoT); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (st.TS + 1) * 2, st.NT);
    common(st.edgeP); gl.uniform1f(st.edgeP.u.uZoom, z); gl.bindVertexArray(st.vaoE); gl.drawArraysInstanced(gl.LINES, 0, st.SEG * 2, st.E);
    common(st.nodeP); gl.uniform1f(st.nodeP.u.uMaxPx, st.maxPx / st.dpr);
    gl.uniform1f(st.nodeP.u.uAtlasOn, st.tex ? 1 : 0); gl.uniform1f(st.nodeP.u.uRealOn, st.realTex ? 1 : 0);
    if (st.tex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, st.tex); gl.uniform1i(st.nodeP.u.uAtlas, 0); }
    if (st.realTex) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, st.realTex); gl.uniform1i(st.nodeP.u.uReal, 1); gl.uniform1f(st.nodeP.u.uRealCols, st.realCols); gl.uniform1f(st.nodeP.u.uRealRows, st.realRows); gl.activeTexture(gl.TEXTURE0); }
    gl.bindVertexArray(st.vaoN); gl.drawArrays(gl.POINTS, 0, st.N);
    gl.bindVertexArray(null);
    if (movedCam || st.dirty || now - st.labT > 600) { st.labT = now; st.dirty = false; layoutLabels(); }
    st.frames = (st.frames || 0) + 1;
  }
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  H.surface('graph', {
    field: 'either', night: () => haulDark, setNight: (v) => { haulDark = v; },
    mount(r, args) { mount(r, args); },
    update(args) { if (S && !S.dead && args[0]) { const i = S.g.nodes.findIndex((n) => n.id === args[0] || n.ref === args[0]); if (i >= 0) take(i, true); } },
    unmount() { if (S && S.raf) cancelAnimationFrame(S.raf); document.body.classList.remove('ambient', 'nohud'); if (S && S.gl) { const ext = S.gl.getExtension('WEBGL_lose_context'); ext && ext.loseContext(); } S = null; },
    resize() { if (S && !S.dead) { resize(); S.dirty = true; } },
    onField() { if (S && !S.dead) colours(); },
    back() { if (!S || S.dead) return; if (S.ambient) setAmbient(false); else if (S.sel >= 0) take(-1); else fit(); },
    key(e) {
      const st = S; if (!st || st.dead) return false; const k = e.key.toLowerCase();
      if (st.descent) { st.descent = null; H.$('.ps-haul', st.root).classList.remove('falling'); return true; }
      if (st.ambient && k !== 'a') { setAmbient(false); return true; }
      if (k === 'a') { setAmbient(!st.ambient); return true; }
      if (k === 's') { st.snow = !st.snow; flash('Decoration ' + (st.snow ? 'on: the blurred motes are not data' : 'off: everything left on the slide is data')); return true; }
      if (k === 'i') { st.inferred = st.inferred ? 0 : 1; H.$('.ps-haul', st.root).classList.toggle('no-inf', !st.inferred); flash(st.inferred ? 'Inferred threads restored' : 'Every inferred thread removed: what remains was asserted by a book or by her'); return true; }
      if (k === 'y') { if (st.playing) { st.playing = false; st.year = 2026; } else { st.year = 2011; st.playing = true; } setYearLabel(); return true; }
      if (k === '0') { rise0(); return true; }
      if (k === '+' || k === '=') { st.ts = Math.min(st.base * 60, st.ts * 1.5); return true; } if (k === '-') { st.ts = Math.max(st.base * 0.7, st.ts / 1.5); return true; }
      const pan = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k]; if (pan) { st.tv = [st.tv[0] + pan[0] * 140 / st.ts, st.tv[1] + pan[1] * 140 / st.ts]; return true; }
      if (k === 'enter' && st.sel >= 0) { descend(st.sel); return true; }
      return false;
    },
  });
  function rise0() { if (S) { S.rise = null; fit(); } }
  let flT = 0;
  function flash(t) { let f = H.$('.haul-flash', S.root); if (!f) { f = H.el('<div class="haul-flash"></div>'); H.$('.ps-haul', S.root).appendChild(f); } f.textContent = t; f.classList.add('on'); clearTimeout(flT); flT = setTimeout(() => f.classList.remove('on'), 3200); }
  H.haul = () => S;
})();
