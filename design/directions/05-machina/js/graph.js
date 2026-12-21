/* graph.js — Plate G, the Planisphere.
   The archive as a star plate, drawn by WebGL2 in the same line as every other plate.
   Angle is motif (a sector per cluster), radius is the year a thing entered the archive (2011 at the pole,
   today at the limb). The plate turns under a fixed red index; where it settles is the query.
   Tone is hatching computed in the fragment shader from the density of stars: concentric arcs first, then radials,
   then a diagonal, each line swelling with the density it reports — burin tone, never a grey fill.
   Honesty: a solid line was asserted by a book or by her; a pecked line was inferred by an agent (tinctured).
   The rete — the openwork overlay that drifts — is hollow and is ornament; `O` removes ornament, `.` stills it. */
(function () {
  'use strict';
  const PE = window.PE, E = PE.E, A = PE.A, f = E.f, D = Math.PI / 180;
  const Q = new URLSearchParams(location.search);
  const NODES = Math.max(300, Math.min(20000, +Q.get('n') || 5000));
  const ZOOMS = { far: 1, mid: 2.2, near: 5.5 };
  const MID = 1.5, NEAR = 3.6;                 // far: every line, faint · mid: chords along the year rings · near: lines whose two ends are in view
  const HUBMAX = 40;                           // a selected star draws at most this many of its own lines; the rest go as chords by sector
  const CXF = 1012, CYF = 500, RF = 540;        // the pole and the limb, in field units
  const Y0 = 2011, YN = 16;                    // 2011 … 2026
  const IX = 180;                              // the index lies along the west radius, pointing at the panel that reads it
  const TYPES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
  const PROV = ['book', 'human', 'claude', 'codex', 'antigravity'];
  const TYPE_NAME = { work: 'work', author: 'author', passage: 'passage', note: 'note', memory: 'memory entry', scene: 'scene of hers', character: 'character', motif: 'motif', hypothesis: 'hypothesis', discovery: 'discovery' };

  const rad = (yf) => 0.075 + 0.885 * Math.pow(Math.max(0, yf) / YN, 0.82);
  const hash = (i, s) => { let x = Math.imul(i ^ (s || 0x9e3779b9), 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };

  /* ---------------- the plate's geometry, computed once ---------------- */
  function buildModel() {
    const g = A.makeGraph({ nodes: NODES, seed: 1 });
    const T = A.graphToTyped(g);
    const C = g.clusters.length, n = g.nodes.length;
    /* sectors: neighbours in the seed layout stay neighbours on the plate */
    const order = g.clusters.map((c, i) => i).sort((a, b) => Math.atan2(g.clusters[a].y, g.clusters[a].x) - Math.atan2(g.clusters[b].y, g.clusters[b].x));
    const GAPD = 1.1, wts = g.clusters.map((c) => Math.pow(c.size, 0.7)), tw = wts.reduce((s, x) => s + x, 0);
    const sec = new Array(C); let a = -90 - (wts[order[0]] / tw) * (360 - GAPD * C) / 2;
    order.forEach((ci, k) => { const w = wts[ci] / tw * (360 - GAPD * C); sec[ci] = { i: ci, k, a0: a, a1: a + w, mid: a + w / 2, c: g.clusters[ci] }; a += w + GAPD; });
    const byK = order.map((ci) => sec[ci]);
    /* angle within the sector: rank after a few rounds of pulling towards one's neighbours, so filaments form */
    const u = new Float32Array(n);
    for (let i = 0; i < n; i++) u[i] = hash(i, 7);
    for (let it = 0; it < 4; it++) {
      const nu = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0, m = 0; const c = T.nodeCluster[i];
        for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) { const j = T.adjNeighbors[k]; if (T.nodeCluster[j] === c) { s += u[j]; m++; } }
        nu[i] = m ? 0.5 * u[i] + 0.5 * s / m : u[i];
      }
      u.set(nu);
    }
    const members = Array.from({ length: C }, () => []);
    for (let i = 0; i < n; i++) members[T.nodeCluster[i]].push(i);
    const ang = new Float32Array(n), pos = new Float32Array(n * 2), yf = new Float32Array(n), r = new Float32Array(n);
    members.forEach((list, ci) => {
      list.sort((p, q) => u[p] - u[q]);
      const s = sec[ci], pad = Math.min(1.2, (s.a1 - s.a0) * 0.06);
      list.forEach((i, k) => {
        const q = 0.72 * ((k + 0.5) / list.length) + 0.28 * u[i] + (hash(i, 3) - 0.5) * 0.05;
        ang[i] = s.a0 + pad + Math.max(0, Math.min(1, q)) * (s.a1 - s.a0 - 2 * pad);
        yf[i] = (T.nodeYear[i] - Y0) + hash(i, 11) * 0.96 + 0.02;
        r[i] = rad(yf[i]);
        pos[2 * i] = r[i] * Math.cos(ang[i] * D); pos[2 * i + 1] = r[i] * Math.sin(ang[i] * D);
      });
    });
    const idx = new Map(g.nodes.map((nd) => [nd.id, nd.index]));
    return { g, T, C, n, sec, byK, members, ang, pos, yf, r, idx };
  }

  /* density of stars as a texture: the shader turns it into line */
  function densityTex(M, year) {
    year = year || 9999;
    const G = 384, ext = 1.04, data = new Float32Array(G * G), sig = 0.016, rad2 = Math.ceil(sig * 3 / (2 * ext / G));
    for (let i = 0; i < M.n; i++) {
      if (M.yf[i] + Y0 > year + 0.999) continue;
      const x = (M.pos[2 * i] + ext) / (2 * ext) * G, y = (M.pos[2 * i + 1] + ext) / (2 * ext) * G;
      const w = 0.6 + 0.8 * M.T.nodeWeight[i];
      const xi = Math.round(x), yi = Math.round(y);
      for (let dy = -rad2; dy <= rad2; dy++) for (let dx = -rad2; dx <= rad2; dx++) {
        const X = xi + dx, Y = yi + dy; if (X < 0 || Y < 0 || X >= G || Y >= G) continue;
        const ddx = (X + 0.5 - x) * 2 * ext / G, ddy = (Y + 0.5 - y) * 2 * ext / G;
        data[Y * G + X] += w * Math.exp(-(ddx * ddx + ddy * ddy) / (2 * sig * sig));
      }
    }
    const sorted = Array.from(data).filter((v) => v > 0.01).sort((p, q) => p - q);
    const top = sorted[Math.floor(sorted.length * 0.97)] || 1;
    const out = new Uint8Array(G * G);
    for (let k = 0; k < G * G; k++) out[k] = Math.min(255, Math.round(255 * Math.pow(Math.min(1, data[k] / top), 0.8)));
    return { G, ext, data: out };
  }

  /* ---------------- GL ---------------- */
  const VS_HEAD = `#version 300 es
  precision highp float;
  uniform vec2 uC; uniform float uK; uniform float uRot; uniform vec2 uS0; uniform vec2 uRes;
  vec2 toScreen(vec2 w){ vec2 p = w - uC; float c = cos(uRot), s = sin(uRot); return uS0 + vec2(c*p.x - s*p.y, s*p.x + c*p.y) * uK; }
  vec4 toClip(vec2 sp){ return vec4(sp.x / uRes.x * 2.0 - 1.0, 1.0 - sp.y / uRes.y * 2.0, 0.0, 1.0); }
  `;
  const HATCH_VS = `#version 300 es
  in vec2 aP; void main(){ gl_Position = vec4(aP, 0.0, 1.0); }`;
  const HATCH_FS = `#version 300 es
  precision highp float;
  uniform vec2 uC; uniform float uK; uniform float uRot; uniform vec2 uS0; uniform vec2 uRes;
  uniform sampler2D uDen; uniform float uExt; uniform vec3 uInk; uniform float uAmt; uniform float uDpr; uniform float uSelA0; uniform float uSelA1;
  out vec4 o;
  float ln(float coord, float spacingPx, float halfw){ float d = abs(fract(coord + 0.5) - 0.5) * spacingPx; return clamp(halfw + 0.5 - d, 0.0, 1.0) * step(0.04, halfw); }
  void main(){
    vec2 sp = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
    vec2 q = (sp - uS0) / uK; float c = cos(uRot), s = sin(uRot);
    vec2 w = vec2(c*q.x + s*q.y, -s*q.x + c*q.y) + uC;
    float r = length(w); if (r > 0.962 || r < 0.07) discard;
    float t = texture(uDen, (w + uExt) / (2.0 * uExt)).r;
    float th = atan(w.y, w.x);
    float sp0 = 4.2 * uDpr;
    /* concentric arcs: octave-blended so the lines stay between sp0 and 2 sp0 apart at any zoom */
    float L = log2(uK / sp0), lv = floor(L), fr = L - lv, b = exp2(lv);
    float w1 = uDpr * mix(0.0, 0.62, smoothstep(0.07, 0.62, t));
    float cA = ln(r * b, sp0 * exp2(fr), w1), cB = ln(r * b * 2.0, sp0 * exp2(fr) * 0.5, w1) * fr;
    float conc = max(cA, cB);
    /* radials: the count doubles outward, as an engraver adds lines to keep a tone even */
    float circ = 6.2831853 * r * uK, La = log2(circ / sp0), la = floor(La), fa = La - la, N = exp2(la);
    float w2 = uDpr * mix(0.0, 0.42, smoothstep(0.6, 0.98, t));
    float u = th / 6.2831853;
    float rA = ln(u * N, circ / N, w2), rB = ln(u * N * 2.0, circ / N * 0.5, w2) * fa;
    float radl = max(rA, rB);
    /* the darkest: a diagonal laid over both */
    float w3 = 0.0;
    float dg = ln((sp.x + sp.y) / (sp0 * 1.4142), sp0, w3);
    float a = max(max(conc, radl), dg) * uAmt;
    o = vec4(uInk, a);
  }`;
  const LINE_VS = VS_HEAD + `
  in vec2 aP; in vec4 aCol; in float aAlong; in float aDash; in vec2 aClu; in float aYear; in vec2 aQ;
  uniform float uSel; uniform float uDim; uniform float uYear; uniform float uAlpha; uniform vec2 uNudge; uniform float uClip; uniform float uStub;
  out vec4 vCol; out float vAlong; out float vDash;
  void main(){
    vec2 sp = toScreen(aP) + uNudge;
    bool hit = uSel < 0.0 || aClu.x < 0.0 || abs(aClu.x - uSel) < 0.5 || abs(aClu.y - uSel) < 0.5;
    float a = aCol.a * uAlpha * (hit ? 1.0 : uDim);
    if (aYear > uYear + 0.001) a = 0.0;
    vAlong = aAlong * uK;
    if (uClip > 0.5) {
      /* a line is drawn whole only if both its ends lie within a viewport and a half; if one end does, a short stub
         points the way; if neither, the line is left to the chords */
      vec2 so = toScreen(aQ) + uNudge, m = uRes * 0.25;
      bool inS = all(greaterThan(sp, -m)) && all(lessThan(sp, uRes + m));
      bool inO = all(greaterThan(so, -m)) && all(lessThan(so, uRes + m));
      if (!inS && !inO) a = 0.0;
      else if (!inS) { float L = length(aQ - aP) * uK; sp = so + normalize(sp - so) * uStub; vAlong = aAlong > 0.0 ? uStub : L - uStub; a *= 0.8; }
    }
    gl_Position = toClip(sp);
    vCol = vec4(aCol.rgb, a); vDash = aDash;
  }`;
  const LINE_FS = `#version 300 es
  precision highp float;
  in vec4 vCol; in float vAlong; in float vDash; uniform float uDpr; out vec4 o;
  void main(){
    if (vCol.a < 0.003) discard;
    if (vDash > 0.5) { float per = 7.5 * uDpr; if (fract(vAlong / per) > 0.56) discard; }
    o = vCol;
  }`;
  const NODE_VS = VS_HEAD + `
  in vec2 aP; in float aSize; in float aType; in vec4 aCol; in float aClu; in float aYear; in float aReal;
  flat out float vReal;
  uniform float uSel; uniform float uDim; uniform float uYear; uniform float uScale; uniform int uHot; uniform int uPick;
  out vec4 vCol; flat out float vType; flat out float vSize; flat out float vRing;
  void main(){
    vec2 sp = toScreen(aP);
    gl_Position = toClip(sp);
    float s = aSize * uScale;
    bool ring = gl_VertexID == uHot || gl_VertexID == uPick;
    gl_PointSize = ring ? max(s + 12.0 * uScale / max(uScale,1.0), 18.0) : s;
    bool hit = uSel < 0.0 || abs(aClu - uSel) < 0.5;
    float a = aCol.a * (hit ? 1.0 : uDim);
    if (aYear > uYear + 0.001) a = 0.0;
    vCol = vec4(aCol.rgb, a); vType = aType; vSize = gl_PointSize; vRing = ring ? s : 0.0; vReal = aReal;
  }`;
  const NODE_FS = `#version 300 es
  precision highp float;
  in vec4 vCol; flat in float vType; flat in float vSize; flat in float vRing; flat in float vReal; uniform float uDpr; out vec4 o;
  float fillA(float d){ return clamp(0.5 - d, 0.0, 1.0); }            // d: signed distance in px
  float strokeA(float d, float hw){ return clamp(hw + 0.5 - abs(d), 0.0, 1.0); }
  float seg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
  void main(){
    if (vCol.a < 0.003) discard;
    vec2 p = (gl_PointCoord - 0.5) * vSize;        // px, y down
    float S = (vRing > 0.0 ? vRing : vSize) * 0.5;  // glyph radius in px
    float len = length(p), al = 0.0, hw = 0.55 * uDpr;
    int t = int(vType + 0.5);
    if (t == 0) {          // work: a star of the first magnitude — ring and kernel
      al = max(strokeA(len - S * 0.86, hw * 1.15), fillA(len - S * 0.36));
    } else if (t == 1) {   // author: a filled disc
      al = fillA(len - S * 0.62);
    } else if (t == 2) {   // passage: a point
      al = fillA(len - max(S * 0.55, 0.9 * uDpr));
    } else if (t == 3) {   // note: a cross saltire
      float d = min(seg(p, vec2(-S, -S) * 0.62, vec2(S, S) * 0.62), seg(p, vec2(-S, S) * 0.62, vec2(S, -S) * 0.62));
      al = strokeA(d, hw);
    } else if (t == 4) {   // memory: an open circle
      al = strokeA(len - S * 0.7, hw);
    } else if (t == 5) {   // scene: a square
      vec2 q = abs(p) - vec2(S * 0.55); al = fillA(max(q.x, q.y));
    } else if (t == 6) {   // character: an open triangle
      vec2 q = p / S; float d = max(abs(q.x) * 0.866 + q.y * 0.5, -q.y) - 0.45; al = strokeA(d * S, hw);
    } else if (t == 7) {   // motif: an asterism of six rays
      float d = min(seg(p, vec2(0.0, -S), vec2(0.0, S)), min(seg(p, vec2(-0.866, -0.5) * S, vec2(0.866, 0.5) * S), seg(p, vec2(-0.866, 0.5) * S, vec2(0.866, -0.5) * S)));
      al = max(strokeA(d, hw * 1.1), fillA(len - S * 0.24));
    } else if (t == 8) {   // hypothesis: an open lozenge
      float d = (abs(p.x) + abs(p.y)) / 1.4142 - S * 0.6; al = strokeA(d, hw);
    } else {               // discovery: a four-pointed star
      vec2 q = abs(p) / S; float d = pow(q.x, 0.5) + pow(q.y, 0.5) - 1.0; al = fillA(d * S * 0.5);
    }
    /* honesty at the mark: a star grown in the archive's idiom is stippled, every other pixel of it left out;
       a star that stands for a real thing is cut whole */
    if (vReal < 0.5 && vRing <= 0.0) { vec2 g = floor(gl_FragCoord.xy / max(1.0, floor(uDpr))); if (mod(g.x + g.y, 2.0) > 0.5) al *= 0.12; }
    if (vRing > 0.0) al = max(al, strokeA(len - (vSize * 0.5 - 2.0 * uDpr), 0.6 * uDpr));
    if (al < 0.01) discard;
    o = vec4(vCol.rgb, vCol.a * al);
  }`;

  function compile(gl, vs, fs) {
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const U = {}; const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < nu; i++) { const u = gl.getActiveUniform(p, i); U[u.name] = gl.getUniformLocation(p, u.name); }
    return { p, U };
  }
  /* interleaved float buffer + VAO */
  function vao(gl, prog, data, layout) {
    const v = gl.createVertexArray(); gl.bindVertexArray(v);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = layout.reduce((s, l) => s + l[1], 0) * 4; let off = 0;
    layout.forEach(([name, n]) => { const loc = gl.getAttribLocation(prog.p, name); if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, stride, off); } off += n * 4; });
    gl.bindVertexArray(null);
    return { v, b, count: data.length / (stride / 4) };
  }
  const hex = (h) => { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map((c) => c + c).join(''); return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255]; };

  /* ---------------- the plate ---------------- */
  const P = PE.plates.graph = {
    mount(el) {
      this.el = el; el.classList.add('planis');
      el.innerHTML = `<canvas class="pl-gl"></canvas><div class="pl-margin"></div><svg class="pl-ov"><g class="pl-rete"></g><g class="pl-chords"></g><g class="pl-furn"></g><g class="pl-labels"></g><g class="pl-index"></g></svg>
      <div class="field pl-field">
        <header class="pl-head"><p class="plate-no">Plate G · the archive as a star plate</p><h1 class="plate-title">The Planisphere</h1>
          <p class="pl-blurb">Everything she has read, written, kept or been told, by two coordinates. <b>Angle is motif</b>, a sector a subject; <b>distance from the pole is time</b>, 2011 at the centre, today at the limb.</p></header>
        <section class="pl-query"></section>
        <aside class="pl-key"></aside>
        <aside class="pl-card"></aside>
        <p class="pl-read readout"></p>
        <p class="pl-honest">A solid line was asserted by a book or by her, a pecked line was only inferred by an agent and stays pecked until she proves it, and a stippled star was grown to show the plate at scale and stands for nothing in her archive.</p>
        <div class="pl-amb"></div>
      </div>`;
      this.canvas = el.querySelector('.pl-gl'); this.ov = el.querySelector('.pl-ov');
      this.gRete = el.querySelector('.pl-rete'); this.gChord = el.querySelector('.pl-chords'); this.gFurn = el.querySelector('.pl-furn'); this.gLab = el.querySelector('.pl-labels'); this.gIdx = el.querySelector('.pl-index');
      this.qEl = el.querySelector('.pl-query'); this.keyEl = el.querySelector('.pl-key'); this.cardEl = el.querySelector('.pl-card'); this.readEl = el.querySelector('.pl-read'); this.ambEl = el.querySelector('.pl-amb');
      this.M = buildModel();
      this.cam = { cx: 0, cy: 0, z: 1, rot: 0 };
      this.zt = 1; this.anchor = null; this.vel = [0, 0];
      this.year = 2026; this.sel = -1; this.hot = -1; this.ornament = true; this.dirty = true; this.reteA = 0; this.amb = false;
      this.initGL();
      this.buildKey();
      this.rotor = E.Rotor({ steps: this.M.C, wrap: true, pos: 0, onMove: (p) => { this.cam.rot = (IX - this.angleAt(p)) * D; this.dirty = true; }, onStep: (i) => { this.aligned = this.M.byK[i].i; this.drawQuery(); this.dirty = true; } });
      const k0 = this.M.sec[0].k; this.rotor.jump(k0); this.aligned = 0;
      this.bindInput();
      PE.onTheme.push(() => { this.readColors(); this.uploadColors(); this.dirty = true; });
      this.loop = (t) => this.frame(t);
    },
    /* the angle (deg, plate coords) that sits under the index at rotor position p (fractional between sector centres) */
    angleAt(p) {
      const B = this.M.byK, C = B.length; const i0 = Math.floor(p), t = p - i0;
      const k0 = ((i0 % C) + C) % C, k1 = (k0 + 1) % C; const wraps = Math.floor(i0 / C) * 360;
      let a0 = B[k0].mid, a1 = B[k1].mid; if (a1 < a0) a1 += 360;
      return a0 + (a1 - a0) * t + wraps;
    },
    posOf(angle) { // inverse of angleAt, nearest to the rotor's current position
      const B = this.M.byK, C = B.length; const cur = this.rotor ? this.rotor.pos : 0;
      let best = 0, bd = 1e9;
      for (let base = Math.floor(cur) - C - 1; base <= Math.floor(cur) + C + 1; base++) {
        const a0 = this.angleAt(base), a1 = this.angleAt(base + 1); let x = angle; while (x < a0 - 180) x += 360; while (x > a0 + 180) x -= 360;
        if (x >= a0 && x <= a1) { const p = base + (x - a0) / (a1 - a0); const d = Math.abs(p - cur); if (d < bd) { bd = d; best = p; } }
      }
      return best;
    },
    /* the tone is recomputed from the stars above the horizon only, so the hatching never reports what is hidden */
    reDensity() {
      clearTimeout(this._rd); this._rd = setTimeout(() => { const gl = this.gl; if (!gl) return; const den = densityTex(this.M, this.year); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, den.G, den.G, 0, gl.RED, gl.UNSIGNED_BYTE, den.data); this.dirty = true; this.kick(); }, 60);
    },
    readColors() {
      const v = (n) => hex(PE.cssVar(n));
      this.col = { ink: v('--ink'), soft: v('--soft'), hair: v('--hair'), paper: v('--paper'), book: v('--ink'), human: v('--gules'), claude: v('--azure'), codex: v('--or'), antigravity: v('--vert') };
      this.night = PE.state.theme === 'night';
    },
    initGL() {
      const gl = this.gl = this.canvas.getContext('webgl2', { antialias: true, alpha: false, premultipliedAlpha: false });
      if (!gl) { this.el.querySelector('.pl-blurb').insertAdjacentHTML('beforeend', ' <b>(This machine refuses WebGL2.)</b>'); return; }
      this.readColors();
      this.pH = compile(gl, HATCH_VS, HATCH_FS); this.pL = compile(gl, LINE_VS, LINE_FS); this.pN = compile(gl, NODE_VS, NODE_FS);
      this.quad = vao(gl, this.pH, new Float32Array([-1, -1, 3, -1, -1, 3]), [['aP', 2]]);
      const den = densityTex(this.M); this.denExt = den.ext;
      this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, den.G, den.G, 0, gl.RED, gl.UNSIGNED_BYTE, den.data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.hiIdx = gl.createBuffer(); this.hiCount = 0;
      this.uploadColors();
    },
    /* geometry depends on colour (baked per vertex), so it is rebuilt when day turns to night */
    uploadColors() {
      const gl = this.gl; if (!gl) return;
      const M = this.M, T = M.T, col = this.col;
      /* edges */
      const LAY = [['aP', 2], ['aCol', 4], ['aAlong', 1], ['aDash', 1], ['aClu', 2], ['aYear', 1], ['aQ', 2]];
      const ne = T.edgeCount, ed = new Float32Array(ne * 2 * 13);
      const kindA = { contains: 0.5, wrote: 0.55, annotates: 0.6, echoes: 0.28, cites: 0.42, recalls: 0.5, drafts: 0.7, inferred: 0.62, bridges: 0.85 };
      for (let e = 0; e < ne; e++) {
        const s = T.edges[2 * e], t = T.edges[2 * e + 1];
        const kind = M.g.edgeKinds[T.edgeKind[e]], prov = PROV[T.edgeProvenance[e]];
        const c = col[prov] || col.ink, dash = (kind === 'inferred' || (prov !== 'book' && prov !== 'human')) ? 1 : 0;
        const x0 = M.pos[2 * s], y0 = M.pos[2 * s + 1], x1 = M.pos[2 * t], y1 = M.pos[2 * t + 1], L = Math.hypot(x1 - x0, y1 - y0);
        const yr = Math.max(M.yf[s], M.yf[t]) + Y0, ca = T.nodeCluster[s], cb = T.nodeCluster[t];
        const al = kindA[kind] || 0.4;
        ed.set([x0, y0, c[0], c[1], c[2], al, 0, dash, ca, cb, yr, x1, y1], e * 26);
        ed.set([x1, y1, c[0], c[1], c[2], al, L, dash, ca, cb, yr, x0, y0], e * 26 + 13);
      }
      if (this.eV) gl.deleteBuffer(this.eV.b);
      this.eV = vao(gl, this.pL, ed, LAY);
      gl.bindVertexArray(this.eV.v); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.hiIdx || (this.hiIdx = gl.createBuffer())); gl.bindVertexArray(null);
      /* the plate's furniture: year circles, sector rules, the limb with its graduations and cut band */
      const fur = []; const push = (x0, y0, x1, y1, c, a, dash) => { const L = Math.hypot(x1 - x0, y1 - y0); fur.push(x0, y0, c[0], c[1], c[2], a, 0, dash || 0, -1, -1, 0, x1, y1, x1, y1, c[0], c[1], c[2], a, L, dash || 0, -1, -1, 0, x0, y0); };
      const circle = (r, c, a, a0, a1, segs) => { a0 = a0 == null ? 0 : a0; a1 = a1 == null ? 360 : a1; segs = segs || Math.max(24, Math.ceil((a1 - a0) * r * 1.6)); let px = r * Math.cos(a0 * D), py = r * Math.sin(a0 * D); for (let k = 1; k <= segs; k++) { const t = (a0 + (a1 - a0) * k / segs) * D, x = r * Math.cos(t), y = r * Math.sin(t); push(px, py, x, y, c, a); px = x; py = y; } };
      for (let y = 0; y <= YN; y++) circle(rad(y), col.ink, y === YN ? 0.9 : (y % 5 === 0 ? 0.34 : 0.16));
      const RL0 = 0.975, RL1 = 1.0, RL2 = 1.012;
      circle(RL0, col.ink, 0.95); circle(RL1, col.ink, 0.95); circle(RL2, col.ink, 0.6); circle(0.06, col.ink, 0.6); circle(rad(0), col.ink, 0.5);
      M.sec.forEach((s) => {
        [s.a0, s.a1].forEach((a) => { const c = Math.cos(a * D), sn = Math.sin(a * D); push(c * 0.075, sn * 0.075, c * RL2, sn * RL2, col.ink, 0.22); });
        /* the limb band: every sector a cell, alternately cut with radial hatch, as a chart's border */
        const step = 0.55;
        if (s.k % 2 === 0) for (let a = s.a0 + step / 2; a < s.a1; a += step) { const c = Math.cos(a * D), sn = Math.sin(a * D); push(c * RL0, sn * RL0, c * RL1, sn * RL1, col.ink, 0.55); }
        else { const m = s.mid, c = Math.cos(m * D), sn = Math.sin(m * D); push(c * RL0, sn * RL0, c * RL1, sn * RL1, col.ink, 0.8); }
      });
      for (let a = 0; a < 360; a += 1) { const c = Math.cos(a * D), sn = Math.sin(a * D), l = a % 10 === 0 ? 0.03 : a % 5 === 0 ? 0.02 : 0.011; push(c * RL2, sn * RL2, c * (RL2 + l), sn * (RL2 + l), col.ink, 0.6); }
      if (this.fV) gl.deleteBuffer(this.fV.b);
      this.fV = vao(gl, this.pL, new Float32Array(fur), LAY);
      /* nodes */
      const nd = new Float32Array(M.n * 11), tsz = { work: 1.15, author: 0.7, passage: 0.62, note: 0.8, memory: 0.85, scene: 0.85, character: 0.85, motif: 1.25, hypothesis: 0.95, discovery: 1.1 };
      for (let i = 0; i < M.n; i++) {
        const type = TYPES[T.nodeType[i]], prov = PROV[T.nodeProvenance[i]], c = col[prov] || col.ink;
        const w = T.nodeWeight[i], size = (3.2 + 15 * Math.pow(w, 1.5)) * (tsz[type] || 1);
        nd.set([M.pos[2 * i], M.pos[2 * i + 1], size, T.nodeType[i], c[0], c[1], c[2], 0.94, T.nodeCluster[i], M.yf[i] + Y0, M.g.nodes[i].ref ? 1 : 0], i * 11);
      }
      if (this.nV) gl.deleteBuffer(this.nV.b);
      this.nV = vao(gl, this.pN, nd, [['aP', 2], ['aSize', 1], ['aType', 1], ['aCol', 4], ['aClu', 1], ['aYear', 1], ['aReal', 1]]);
      this.setHi();
    },
    /* the edges of the touched star, drawn at full strength */
    setHi() {
      const gl = this.gl; if (!gl) return;
      const T = this.M.T, ids = [];
      [this.sel, this.hot, this.reading != null ? this.reading : -1].forEach((i) => {
        if (i < 0) return;
        let ks = []; for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) { if (T.nodeYear[T.adjNeighbors[k]] <= this.year) ks.push(k); }
        if (ks.length > HUBMAX) ks = ks.sort((p, q) => T.nodeWeight[T.adjNeighbors[q]] - T.nodeWeight[T.adjNeighbors[p]]).slice(0, HUBMAX);
        ks.forEach((k) => { const e = T.adjEdges[k]; ids.push(2 * e, 2 * e + 1); });
      });
      gl.bindVertexArray(this.eV.v); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.hiIdx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(ids), gl.DYNAMIC_DRAW); gl.bindVertexArray(null);
      this.hiCount = ids.length; this.dirty = true;
    },

    /* ---------------- camera ---------------- */
    view() {
      const W = this.el.clientWidth, H = this.el.clientHeight, fs = PE.fs || 1;
      return { W, H, S0: [W / 2 + ((this.ox == null ? CXF : this.ox) - 800) * fs, H / 2 + (CYF - 500) * fs], K: RF * fs * this.cam.z, base: RF * fs };
    },
    toScreen(x, y, V) { V = V || this.view(); const c = Math.cos(this.cam.rot), s = Math.sin(this.cam.rot), px = x - this.cam.cx, py = y - this.cam.cy; return [V.S0[0] + (c * px - s * py) * V.K, V.S0[1] + (s * px + c * py) * V.K]; },
    toWorld(sx, sy, V) { V = V || this.view(); const qx = (sx - V.S0[0]) / V.K, qy = (sy - V.S0[1]) / V.K, c = Math.cos(this.cam.rot), s = Math.sin(this.cam.rot); return [c * qx + s * qy + this.cam.cx, -s * qx + c * qy + this.cam.cy]; },
    zoomAt(sx, sy, factor) {
      this.zt = Math.max(0.7, Math.min(40, this.zt * factor));
      this.anchor = { s: [sx, sy], w: this.toWorld(sx, sy) };
      this.flying = null; this.kick();
    },
    flyTo(wx, wy, z, ms) {
      const c0 = [this.cam.cx, this.cam.cy], z0 = this.cam.z; const t0 = performance.now(); ms = ms || 1500;
      this.anchor = null; this.zt = z; this.vel = [0, 0];
      this.flying = (t) => {
        const u = Math.min(1, (t - t0) / ms), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        /* zoom out a little on the way, in log space, so a long flight reads as a flight */
        const lz = Math.log(z0) + (Math.log(z) - Math.log(z0)) * e - Math.sin(Math.PI * e) * Math.min(1.1, Math.hypot(wx - c0[0], wy - c0[1]) * 1.4) * (z > 2 ? 1 : 0.3);
        this.cam.z = Math.exp(lz); this.cam.cx = c0[0] + (wx - c0[0]) * e; this.cam.cy = c0[1] + (wy - c0[1]) * e;
        if (u >= 1) { this.flying = null; this.zt = z; }
        this.dirty = true;
      };
      this.kick();
    },
    kick() { this.dirty = true; if (!this.raf && this.active) this.raf = requestAnimationFrame(this.loop); },

    frame(t) {
      this.raf = 0;
      if (!this.active) return;
      const dt = Math.min(0.05, (t - (this.lastT || t)) / 1000); this.lastT = t;
      let moving = false;
      if (this.flying) { this.flying(t); moving = true; }
      else {
        if (Math.abs(this.zt - this.cam.z) > 1e-4) {
          this.cam.z += (this.zt - this.cam.z) * (1 - Math.exp(-dt * 11)); moving = true;
          if (this.anchor) { const V = this.view(); const c = Math.cos(this.cam.rot), s = Math.sin(this.cam.rot), qx = (this.anchor.s[0] - V.S0[0]) / V.K, qy = (this.anchor.s[1] - V.S0[1]) / V.K; this.cam.cx = this.anchor.w[0] - (c * qx + s * qy); this.cam.cy = this.anchor.w[1] - (-s * qx + c * qy); }
          this.dirty = true;
        } else this.anchor = null;
        if (!this.drag && Math.hypot(this.vel[0], this.vel[1]) > 4) {
          const V = this.view(); const c = Math.cos(this.cam.rot), s = Math.sin(this.cam.rot), qx = this.vel[0] * dt / V.K, qy = this.vel[1] * dt / V.K;
          this.cam.cx -= c * qx + s * qy; this.cam.cy -= -s * qx + c * qy; this.vel[0] *= Math.pow(0.03, dt); this.vel[1] *= Math.pow(0.03, dt); this.dirty = true; moving = true;
        }
      }
      { const tx = this.amb ? 800 : CXF; if (this.ox == null) this.ox = tx; if (Math.abs(tx - this.ox) > 0.3) { this.ox += (tx - this.ox) * (1 - Math.exp(-dt * 3.2)); this.dirty = true; moving = true; } else this.ox = tx; }
      if (this.amb && !PE.state.still) { this.ambient(t, dt); moving = true; }
      if (this.ornament && !PE.state.still) { this.reteA += dt * (this.amb ? 1.6 : 0.55); this.drawRete(); moving = true; }
      if (this.dirty) { this.render(); this.dirty = false; }
      if (moving || this.rotor.target != null) this.raf = requestAnimationFrame(this.loop);
      else this.raf = requestAnimationFrame(this.loop); // the rotor may wake at any time; the loop is cheap when nothing is dirty
    },
    render() {
      const gl = this.gl; if (!gl) return;
      const dpr = Math.min(2, devicePixelRatio || 1), V = this.view();
      const cw = Math.round(V.W * dpr), ch = Math.round(V.H * dpr);
      if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
      gl.viewport(0, 0, cw, ch);
      const p = this.col.paper; gl.clearColor(p[0], p[1], p[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const z = this.cam.z;
      const common = (pr) => { gl.useProgram(pr.p); const U = pr.U; U.uC && gl.uniform2f(U.uC, this.cam.cx, this.cam.cy); U.uK && gl.uniform1f(U.uK, V.K * dpr); U.uRot && gl.uniform1f(U.uRot, this.cam.rot); U.uS0 && gl.uniform2f(U.uS0, V.S0[0] * dpr, V.S0[1] * dpr); U.uRes && gl.uniform2f(U.uRes, cw, ch); U.uDpr && gl.uniform1f(U.uDpr, dpr); return U; };
      const selC = this.amb ? -1 : this.aligned;
      /* 1. tone, in line */
      if (this.ornament || true) {
        const U = common(this.pH);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(U.uDen, 0); gl.uniform1f(U.uExt, this.denExt);
        gl.uniform3fv(U.uInk, this.col.ink); gl.uniform1f(U.uAmt, (this.night ? 0.5 : 0.62) * Math.max(0, Math.min(1, 1.5 - z * 0.2)));
        gl.bindVertexArray(this.quad.v); gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      /* 2. furniture */
      let U = common(this.pL);
      gl.uniform1f(U.uSel, -1); gl.uniform1f(U.uDim, 1); gl.uniform1f(U.uYear, 9999); gl.uniform1f(U.uAlpha, 1); gl.uniform2f(U.uNudge, 0, 0); gl.uniform1f(U.uClip, 0); gl.uniform1f(U.uStub, 24 * dpr);
      gl.bindVertexArray(this.fV.v); gl.drawArrays(gl.LINES, 0, this.fV.count);
      /* 3. relations: far, every line faint; middle, none (the chords stand for them); near, only lines with both ends in view */
      const band = this.band();
      if (band !== 'mid') {
        const ea = band === 'far' ? 0.2 : 0.62;
        gl.uniform1f(U.uSel, selC); gl.uniform1f(U.uDim, this.amb ? 1 : 0.3); gl.uniform1f(U.uYear, this.year + 0.999); gl.uniform1f(U.uAlpha, ea * (this.night ? 0.6 : 0.42) * (this.amb ? 0.4 : 1));
        gl.uniform1f(U.uClip, band === 'near' ? 1 : 0);
        gl.bindVertexArray(this.eV.v); gl.drawArrays(gl.LINES, 0, this.eV.count);
      }
      gl.uniform1f(U.uClip, 0);
      if (this.hiCount) {
        gl.uniform1f(U.uSel, -1); gl.uniform1f(U.uAlpha, 1.4); gl.uniform1f(U.uYear, this.year + 0.999); gl.bindVertexArray(this.eV.v); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.hiIdx);
        [[0, 0], [0.6 * dpr, 0.6 * dpr]].forEach((nn) => { gl.uniform2f(U.uNudge, nn[0], nn[1]); gl.drawElements(gl.LINES, this.hiCount, gl.UNSIGNED_INT, 0); });
      }
      /* 4. stars */
      U = common(this.pN);
      gl.uniform1f(U.uSel, selC); gl.uniform1f(U.uDim, 0.5); gl.uniform1f(U.uYear, this.year + 0.999);
      gl.uniform1f(U.uScale, dpr * Math.min(2.4, Math.pow(z, 0.42))); gl.uniform1i(U.uHot, this.hot); gl.uniform1i(U.uPick, this.sel);
      gl.bindVertexArray(this.nV.v); gl.drawArrays(gl.POINTS, 0, this.nV.count);
      gl.bindVertexArray(null);
      this.overlay(V);
    },

    band() { const z = this.cam.z; return z < MID ? 'far' : z < NEAR ? 'mid' : 'near'; },
    /* the chords: every line between two sectors, gathered by sector pair and by whether it was asserted or inferred,
       and drawn as one weighted arc along the year ring of its median year (polar bundling) */
    buildBundles() {
      const M = this.M, T = M.T, B = new Map();
      for (let e = 0; e < T.edgeCount; e++) {
        const s0 = T.edges[2 * e], t0 = T.edges[2 * e + 1], ca = T.nodeCluster[s0], cb = T.nodeCluster[t0]; if (ca === cb) continue;
        const prov = PROV[T.edgeProvenance[e]], inf = M.g.edgeKinds[T.edgeKind[e]] === 'inferred' || T.edgeProvenance[e] >= 2;
        const key = Math.min(ca, cb) + ':' + Math.max(ca, cb) + ':' + (inf ? 'i' : 'a');
        let b = B.get(key); if (!b) { b = { a: Math.min(ca, cb), b: Math.max(ca, cb), inf, ev: [] }; B.set(key, b); }
        b.ev.push([Math.max(M.yf[s0], M.yf[t0]), prov]);
      }
      this.bundles = [...B.values()];
      this.bundles.forEach((b) => b.ev.sort((p, q) => p[0] - q[0]));
    },
    chordPath(r, a0, a1, V, rotDeg, px, py, K) {
      let d1 = a1 - a0; while (d1 > 180) d1 -= 360; while (d1 < -180) d1 += 360;
      const n = Math.max(4, Math.ceil(Math.abs(d1) / 3)); let d = '';
      for (let k = 0; k <= n; k++) { const a = (a0 + d1 * k / n + rotDeg) * D; d += (k ? 'L' : 'M') + f(px + r * K * Math.cos(a)) + ' ' + f(py + r * K * Math.sin(a)); }
      return d;
    },
    drawChords(V) {
      const M = this.M, T = M.T, band = this.band();
      if (!this.bundles) this.buildBundles();
      const [px, py] = this.toScreen(0, 0, V), K = V.K, rotDeg = this.cam.rot / D;
      let h = '';
      if ((band === 'mid' || band === 'near') && !this.amb) {
        const list = [];
        this.bundles.forEach((b) => {
          let n = 0, sy = 0; const ag = {};
          for (const [yy, p] of b.ev) { if (yy + Y0 > this.year + 0.999) break; n++; sy += yy; ag[p] = (ag[p] || 0) + 1; }
          if (!n) return;
          const lead = Object.keys(ag).sort((p, q) => ag[q] - ag[p])[0];
          list.push({ b, n, ym: sy / n, lead, on: b.a === this.aligned || b.b === this.aligned });
        });
        list.sort((p, q) => (q.on - p.on) || (q.n - p.n));
        list.slice(0, band === 'near' ? 30 : 64).forEach((c) => {
          const r = rad(c.ym) + (((c.b.a * 31 + c.b.b * 17) % 7) - 3) * 0.004;
          const d = this.chordPath(r, M.sec[c.b.a].mid, M.sec[c.b.b].mid, V, rotDeg, px, py, K);
          const w = (0.35 + 0.55 * Math.log2(1 + c.n)) * (band === 'near' ? 0.4 : 1);
          h += `<path class="pl-chord${c.b.inf ? ' inf' : ''}${c.on ? ' on' : ''}" d="${d}" style="stroke:${c.b.inf ? (PE.COLOR[c.lead] || 'var(--ink)') : c.lead === 'human' && c.on ? 'var(--gules)' : 'var(--ink)'};stroke-width:${f(w)}"/>`;
        });
      }
      /* a selected hub: its lines beyond the first forty, one chord per destination sector, along its own ring */
      this.hubGroups = null;
      if (this.sel >= 0) {
        const i = this.sel, G = new Map(); let all = 0;
        for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) { const j = T.adjNeighbors[k]; if (T.nodeYear[j] > this.year) continue; all++; const e = T.adjEdges[k], c = T.nodeCluster[j], kind = M.g.edgeKinds[T.edgeKind[e]]; const g = G.get(c) || { c, n: 0, kinds: {}, rs: 0, inf: 0, lead: {} }; g.n++; g.rs += M.r[j]; g.kinds[kind] = (g.kinds[kind] || 0) + 1; if (kind === 'inferred' || T.edgeProvenance[e] >= 2) g.inf++; const p = PROV[T.edgeProvenance[e]]; g.lead[p] = (g.lead[p] || 0) + 1; G.set(c, g); }
        if (all > HUBMAX) {
          this.hubGroups = [...G.values()].sort((p, q) => q.n - p.n); this.hubAll = all;
          const ri = M.r[i], ai = M.ang[i];
          this.hubGroups.forEach((g) => {
            if (g.c === T.nodeCluster[i]) return; /* its own sector: those lines are short and drawn singly */
            const am = M.sec[g.c].mid, rm = g.rs / g.n; const lead = Object.keys(g.lead).sort((p, q) => g.lead[q] - g.lead[p])[0];
            const [sx, sy] = this.toScreen(M.pos[2 * i], M.pos[2 * i + 1], V);
            let d = `M${f(sx)} ${f(sy)}` + this.chordPath(ri, ai, am, V, rotDeg, px, py, K).replace(/^M/, 'L');
            const ea = (am + rotDeg) * D; d += `L${f(px + rm * K * Math.cos(ea))} ${f(py + rm * K * Math.sin(ea))}`;
            h += `<path class="pl-chord hub${g.inf * 2 > g.n ? ' inf' : ''}" d="${d}" style="stroke:${PE.COLOR[lead] || 'var(--ink)'};stroke-width:${f(Math.min(4.5, 0.6 + 0.8 * Math.log2(1 + g.n)))}"/>`;
          });
        }
      }
      this.gChord.innerHTML = h;
    },

    /* ---------------- lettering, index, rete: SVG over the GL ---------------- */
    overlay(V) {
      const M = this.M, T = M.T, z = this.cam.z;
      const ov = this.ov; ov.setAttribute('width', V.W); ov.setAttribute('height', V.H); ov.style.clipPath = this.amb ? 'none' : `inset(0 0 0 ${Math.round(V.W / 2 - 376 * (PE.fs || 1))}px)`;
      const [px, py] = this.toScreen(0, 0, V), K = V.K;
      /* sector names lettered on the limb, always reading left to right */
      let fh = '';
      const rotDeg = this.cam.rot / D;
      M.sec.forEach((s) => {
        const span = s.a1 - s.a0; const sa = s.mid + rotDeg; const bottom = Math.sin(sa * D) > 0.05;
        const rr = (bottom ? 1.052 : 1.03) * K; const pts = [];
        const n = 14; for (let k = 0; k <= n; k++) { const a = (bottom ? s.a1 - (span * k / n) : s.a0 + span * k / n) + rotDeg; pts.push([px + rr * Math.cos(a * D), py + rr * Math.sin(a * D)]); }
        const vis = pts.some((q) => q[0] > -50 && q[0] < V.W + 50 && q[1] > -50 && q[1] < V.H + 50); if (!vis) return;
        const id = 'pls-' + s.i;
        const cls = 'pl-sec' + (s.i === this.aligned && !this.amb ? ' on' : '') + (span * D * K < 90 ? ' tiny' : '');
        const name = span * D * K < 60 ? '' : s.c.name;
        fh += `<path id="${id}" d="M${pts.map((q) => f(q[0]) + ' ' + f(q[1])).join('L')}" fill="none"/><text class="${cls}" text-anchor="middle"><textPath href="#${id}" startOffset="50%">${PE.esc(name)}</textPath></text>`;
      });
      /* year figures down the meridian under the index */
      const yrs = z < 1.6 ? [2011, 2013, 2015, 2017, 2019, 2021, 2023, 2025, 2026] : [...Array(16)].map((_, k) => 2011 + k);
      if (!this.amb) yrs.forEach((y) => { const r0 = rad(y - Y0 + (y === 2026 ? 0.5 : 0)) * K; const x = px - r0, yy = py + 15; if (x < 420 * (PE.fs || 1) || x > V.W) return; fh += `<text class="pl-yr${y > this.year ? ' gone' : ''}" x="${f(x)}" y="${f(yy)}" text-anchor="middle">${y === 2026 ? 'TODAY' : y}</text>`; });
      this.gFurn.innerHTML = fh;
      /* the index: her hand's line, fixed along the west radius; the plate turns under it and the panel at its end reads it */
      const mR = V.W / 2 - 376 * (PE.fs || 1); const tip = Math.max(px - 1.075 * K, mR + 16);
      this.gIdx.innerHTML = this.amb ? '' : `<path class="pl-ix" d="M${f(px)} ${f(py)}H${f(tip)}"/><path class="pl-ix-w" d="M${f(px - 0.075 * K)} ${f(py - 4)}H${f(tip + 20)}M${f(px - 0.075 * K)} ${f(py + 4)}H${f(tip + 20)}"/><path class="pl-ix-lead" transform="rotate(-90 ${f(tip)} ${f(py)})" d="M${f(tip)} ${f(py - 1)}c-4 -5 -5.5 -9 -5.5 -12a5.5 5.5 0 0 1 11 0c0 3 -1.5 7 -5.5 12Z"/><circle class="pl-ix-pole" cx="${f(px)}" cy="${f(py)}" r="3.2"/>`;
      this.drawChords(V);
      this.labels(V);
      this.readout();
      this.drawRete(V);
    },
    labels(V) {
      const M = this.M, T = M.T, z = this.cam.z, g = M.g;
      const lim = this.amb ? 18 : z < 1.5 ? 20 : z < 3 ? 48 : z < 7 ? 90 : 150;
      const okType = (t) => z < 1.5 ? (t === 'work' || t === 'motif') : z < 3 ? (t !== 'passage' && t !== 'note' && t !== 'character') : true;
      const cands = [];
      for (let i = 0; i < M.n; i++) {
        if (M.yf[i] + Y0 > this.year + 0.999) continue;
        const type = TYPES[T.nodeType[i]]; if (!okType(type) && i !== this.sel && i !== this.hot && i !== this.reading) continue;
        const [x, y] = this.toScreen(M.pos[2 * i], M.pos[2 * i + 1], V); if (x < 0 || y < 0 || x > V.W || y > V.H) continue;
        let pr = T.nodeWeight[i] + (T.nodeCluster[i] === this.aligned && !this.amb ? 0.35 : 0) + (g.nodes[i].ref ? 0.15 : 0);
        if (i === this.sel || i === this.hot || i === this.reading) pr += 10;
        cands.push({ i, x, y, pr, type });
      }
      cands.sort((a, b) => b.pr - a.pr);
      const placed = [], boxes = [];
      const panels = [...this.el.querySelectorAll(this.amb ? '.pl-amb, .pl-honest' : '.pl-margin, .pl-head, .pl-query, .pl-key, .pl-card.on, .pl-honest')].map((n) => n.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom]);
      const hits = (b) => boxes.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) || panels.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]);
      for (const c of cands) {
        if (placed.length >= lim) break;
        const nd = g.nodes[c.i]; let text = nd.label; if (text.length > 46) text = text.slice(0, 44) + '…';
        const big = c.type === 'work' || c.type === 'motif';
        const wpx = text.length * (big ? 6.4 : 5.6) + 6, sz = (3.2 + 15 * Math.pow(T.nodeWeight[c.i], 1.5)) * Math.min(2.4, Math.pow(z, 0.42)) / 2;
        const b = [c.x + sz + 2, c.y - 8, c.x + sz + 4 + wpx, c.y + 6];
        if (hits(b) && c.pr < 10) continue;
        boxes.push(b); placed.push({ c, text, sz });
      }
      let h = '';
      placed.forEach(({ c, text, sz }) => {
        const prov = PROV[T.nodeProvenance[c.i]];
        const cls = `pl-lab t-${c.type} p-${prov}${c.i === this.sel ? ' sel' : ''}${T.nodeCluster[c.i] !== this.aligned && !this.amb ? ' dim' : ''}`;
        h += `<text class="${cls}" x="${f(c.x + sz + 4)}" y="${f(c.y + 3.6)}">${PE.esc(c.type === 'motif' ? text.toLowerCase() : text)}</text>`;
      });
      this.gLab.innerHTML = h;
    },
    /* the rete: an openwork overlay in hollow line. It drifts by itself; it is never a relation. */
    drawRete(V) {
      if (!this.ornament) { this.gRete.innerHTML = ''; return; }
      V = V || this.view();
      const [px, py] = this.toScreen(0, 0, V), K = V.K, rot = this.cam.rot / D + this.reteA;
      if (!this.reteBuilt) {
        let d = '';
        const ring = (r) => E.arc(0, 0, r, 0, 179.99) + E.arc(0, 0, r, 180, 359.99);
        d += ring(0.905) + ring(0.92);
        /* the ecliptic: eccentric */
        const ex = 0, ey = -0.2, er = 0.66; d += `M${ex + er} ${ey}A${er} ${er} 0 1 1 ${ex - er} ${ey}A${er} ${er} 0 1 1 ${ex + er} ${ey}`;
        const er2 = 0.635; d += `M${ex + er2} ${ey}A${er2} ${er2} 0 1 1 ${ex - er2} ${ey}A${er2} ${er2} 0 1 1 ${ex + er2} ${ey}`;
        /* flame pointers, hollow, each ending in a point */
        for (let k = 0; k < 9; k++) {
          const a = k * 40 + 12, ca = Math.cos(a * D), sa = Math.sin(a * D), r0 = 0.905, r1 = 0.62 + 0.12 * ((k * 7) % 3) / 2;
          const w = 0.03, nx = -sa, ny = ca, mx = (r0 + r1) / 2;
          d += `M${f(ca * r0 + nx * w)} ${f(sa * r0 + ny * w)}Q${f(ca * mx + nx * w * 1.8)} ${f(sa * mx + ny * w * 1.8)} ${f(ca * r1)} ${f(sa * r1)}Q${f(ca * mx - nx * w * 0.3)} ${f(sa * mx - ny * w * 0.3)} ${f(ca * r0 - nx * w)} ${f(sa * r0 - ny * w)}`;
          d += `M${f(ca * r1)} ${f(sa * r1)}m0.008 0a0.008 0.008 0 1 0 -0.016 0a0.008 0.008 0 1 0 0.016 0`;
        }
        /* spokes of the openwork */
        for (let k = 0; k < 4; k++) { const a = k * 90 + 45; d += `M${f(Math.cos(a * D) * 0.92)} ${f(Math.sin(a * D) * 0.92)}L${f(Math.cos(a * D) * 0.7)} ${f(Math.sin(a * D) * 0.7 - 0.2 * 0)}`; }
        this.gRete.innerHTML = `<path class="pl-rete-l" d="${d}"/>`;
        this.reteBuilt = true;
      }
      this.gRete.setAttribute('transform', `translate(${f(px)} ${f(py)}) rotate(${f(rot)}) scale(${f(K)})`);
    },
    /* pointer tips, in plate coords, for the ambient reading */
    reteTips() { const out = []; for (let k = 0; k < 9; k++) { const a = (k * 40 + 12 + this.reteA) * D, r1 = 0.62 + 0.12 * ((k * 7) % 3) / 2; out.push([r1 * Math.cos(a), r1 * Math.sin(a)]); } return out; },

    readout() {
      const z = this.cam.z, M = this.M;
      const scale = z < MID ? 'far — sectors, their tone, every line faint' : z < NEAR ? 'middle — chords along the year rings, one per pair of sectors' : z < 7 ? 'near — lines whose two ends are in view; stubs point away' : 'close — every star lettered';
      const shown = this.year < 2026 ? ` · HORIZON ${this.year}` : '';
      this.readEl.innerHTML = `×${z.toFixed(2)} · ${scale}<br>${PE.words(M.n)} STARS · ${PE.words(M.T.edgeCount)} LINES · ${M.g.stats.real} CUT WHOLE (REAL), THE REST STIPPLED (GROWN)${shown}`;
    },

    /* ---------------- the query: what settles under the index ---------------- */
    drawQuery() {
      const M = this.M, s = M.sec[this.aligned]; if (!s) return;
      const c = s.c, T = M.T, list = M.members[s.i];
      const mot = A.get(c.motif);
      const byType = {}; list.forEach((i) => { const t = TYPES[T.nodeType[i]]; byType[t] = (byType[t] || 0) + 1; });
      const hers = list.filter((i) => PROV[T.nodeProvenance[i]] === 'human').length, theirs = list.filter((i) => T.nodeProvenance[i] >= 2).length;
      let cross = 0, crossP = 0; list.forEach((i) => { for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) { const j = T.adjNeighbors[k]; if (T.nodeCluster[j] !== s.i) { cross++; if (T.edgeProvenance[T.adjEdges[k]] >= 2) crossP++; } } });
      const top = list.filter((i) => M.g.nodes[i].ref).sort((a, b) => T.nodeWeight[b] - T.nodeWeight[a]).slice(0, 6);
      const yrs = list.map((i) => T.nodeYear[i]); const y0 = Math.min(...yrs);
      const pos = Math.round(this.rotor.index()) + 1;
      this.qEl.innerHTML = `<p class="plate-no">At the index · sector ${pos} of ${M.C} · ${(s.a1 - s.a0).toFixed(1)}°</p>
        <h2>${PE.esc(c.name)}</h2>
        ${mot ? `<p class="q-gloss">${PE.md(mot.gloss)}</p>` : ''}
        <p class="readout">${PE.words(list.length)} STARS SINCE ${y0} · <span class="tick-red">${hers} HERS</span> · ${theirs} THEIRS<br>${byType.work || 0} WORKS · ${byType.passage || 0} PASSAGES · ${byType.note || 0} NOTES · ${byType.memory || 0} MEMORIES · ${byType.scene || 0} SCENES<br>${cross} LINES LEAVE THE SECTOR; ${crossP} OF THEM PECKED</p>
        <ol>${top.map((i) => { const nd = M.g.nodes[i]; const p = PROV[T.nodeProvenance[i]]; return `<li data-i="${i}" class="p-${p}"><span class="k">${String.fromCharCode(97 + top.indexOf(i))}</span><span class="t">${PE.esc(nd.label)}</span></li>`; }).join('')}</ol>
        <p class="q-keys mono">← → turn the plate one sector · drag the limb</p>`;
      this.qEl.querySelectorAll('li').forEach((li) => li.addEventListener('click', () => this.pick(+li.dataset.i, true)));
    },

    /* ---------------- selection ---------------- */
    pick(i, fly) {
      this.sel = i; this.setHi();
      const M = this.M, T = M.T, nd = M.g.nodes[i];
      if (i < 0) { this.cardEl.classList.remove('on'); this.dirty = true; this.kick(); return; }
      const type = TYPES[T.nodeType[i]], prov = PROV[T.nodeProvenance[i]];
      const nb = []; for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) nb.push({ j: T.adjNeighbors[k], e: T.adjEdges[k] });
      const solid = nb.filter((x) => T.edgeProvenance[x.e] < 2 && M.g.edgeKinds[T.edgeKind[x.e]] !== 'inferred').length, pecked = nb.length - solid;
      const real = !!nd.ref, item = real ? A.get(nd.ref) : null;
      let body = '';
      if (item) {
        const txt = item.note || item.gloss || item.thesis || item.claim || item.summary || (item.text && (Array.isArray(item.text) ? item.text[0] : item.text)) || item.note;
        if (txt) { let tx = PE.firstSentences(String(txt), 34); const ws = tx.split(/\s+/); if (ws.length > 48) tx = ws.slice(0, 44).join(" ") + " …"; body = `<p class="c-text v-${prov === 'human' || prov === 'book' ? 'x' : prov}${prov === 'human' ? ' hers' : ''}">${PE.md(tx)}</p>`; }
      }
      const nbShow = nb.sort((a, b) => T.nodeWeight[b.j] - T.nodeWeight[a.j]).slice(0, 6);
      this.cardEl.innerHTML = `<p class="plate-no">${TYPE_NAME[type]} · ${prov === 'human' ? 'hers' : prov === 'book' ? 'the book’s' : PE.NAME[prov] + '’s'} · ${T.nodeYear[i]} · ${M.sec[T.nodeCluster[i]].c.name}</p>
        <h3 class="p-${prov}">${PE.esc(nd.label)}</h3>${body}
        <p class="readout">${nb.length} LINES · ${solid} SOLID · ${pecked} PECKED${real ? '' : '<br>STIPPLED: GROWN IN THE ARCHIVE’S IDIOM, NO TEXT BEHIND IT'}${nb.length > HUBMAX ? `<br>THE ${HUBMAX} WEIGHTIEST DRAWN; THE REST GO AS CHORDS, ONE PER SECTOR:` : ''}</p>
        ${nb.length > HUBMAX ? `<p class="c-groups">${(() => { const G = {}; nb.forEach((x) => { const c = T.nodeCluster[x.j], k = M.g.edgeKinds[T.edgeKind[x.e]]; (G[c] = G[c] || { n: 0, k: {} }).n++; G[c].k[k] = (G[c].k[k] || 0) + 1; }); return Object.keys(G).sort((p, q) => G[q].n - G[p].n).slice(0, 7).map((c) => `<span><b>${G[c].n}</b> to ${PE.esc(M.sec[c].c.name.toLowerCase())} <i>(${Object.keys(G[c].k).sort((p, q) => G[c].k[q] - G[c].k[p]).slice(0, 2).join(', ')})</i></span>`).join(' · '); })()}</p>` : ''}
        <ol>${nbShow.map((x) => { const p2 = PROV[T.nodeProvenance[x.j]]; const pk = T.edgeProvenance[x.e] >= 2 || M.g.edgeKinds[T.edgeKind[x.e]] === 'inferred'; return `<li data-i="${x.j}"><svg width="26" height="8"><path d="M1 4H25" class="${pk ? 'pk' : 'ln'}" style="stroke:${PE.COLOR[PROV[T.edgeProvenance[x.e]]]}"/></svg><span class="p-${p2}">${PE.esc(M.g.nodes[x.j].label)}</span><span class="m">${M.g.edgeKinds[T.edgeKind[x.e]]}</span></li>`; }).join('')}</ol>
        ${real ? `<p class="act"><button data-src="${nd.ref}"><span class="mono">↵</span> Open it where it lives</button></p>` : `<p class="act"><button data-grown="1"><span class="mono">↵</span> What is this?</button></p><p class="c-ans"></p>`}`;
      this.cardEl.classList.add('on');
      this.cardEl.querySelectorAll('li').forEach((li) => li.addEventListener('click', () => this.pick(+li.dataset.i, true)));
      const b = this.cardEl.querySelector('[data-src]'); if (b) b.addEventListener('click', () => this.openSource());
      const gb = this.cardEl.querySelector('[data-grown]'); if (gb) gb.addEventListener('click', () => this.openSource());
      if (fly) this.flyTo(M.pos[2 * i], M.pos[2 * i + 1], Math.max(this.cam.z, 5.5), 1300);
      this.dirty = true; this.kick();
    },
    /* a star opened at its source: the passage comes back off the plate */
    openSource() {
      const i = this.sel; if (i < 0) return; const nd = this.M.g.nodes[i];
      if (!nd.ref) { /* Enter on a grown star answers instead of opening: there is nothing behind it to open */
        const T = this.M.T, a = this.cardEl.querySelector('.c-ans'); if (!a) return;
        const real = []; for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) { const j = T.adjNeighbors[k]; if (this.M.g.nodes[j].ref) real.push(j); }
        a.innerHTML = `This star was grown, not found. The plate is drawn at ${PE.words(this.M.n)} stars to show how it reads at scale, and only ${PE.words(this.M.g.stats.real)} of them stand for something she owns. Nothing is behind this one to open.${real.length ? ` Its nearest real neighbour is <a data-i="${real[0]}">${PE.esc(this.M.g.nodes[real[0]].label)}</a>.` : ''}`;
        const ln = a.querySelector('[data-i]'); if (ln) ln.addEventListener('click', () => this.pick(+ln.dataset.i, true));
        return;
      }
      const [x, y] = this.toScreen(this.M.pos[2 * i], this.M.pos[2 * i + 1]);
      const r = this.el.getBoundingClientRect();
      PE.fly({ from: { left: r.left + x - 6, top: r.top + y - 12, width: Math.max(160, nd.label.length * 8), height: 24 }, to: { left: innerWidth / 2 - 280, top: innerHeight * 0.3, width: 560, height: 30 }, html: PE.esc(nd.label), cls: 'fly-quote', ms: 800 });
      PE.open(nd.ref, { read: true });
    },
    nearest(sx, sy, maxd) {
      const M = this.M, V = this.view(); let best = -1, bd = maxd * maxd;
      for (let i = 0; i < M.n; i++) { if (M.yf[i] + Y0 > this.year + 0.999) continue; const [x, y] = this.toScreen(M.pos[2 * i], M.pos[2 * i + 1], V); const d = (x - sx) * (x - sx) + (y - sy) * (y - sy); if (d < bd) { bd = d; best = i; } }
      return best;
    },

    /* ---------------- ambient: the instrument idling ---------------- */
    setAmbient(on) {
      this.amb = on; document.body.classList.toggle('ambient', on); this.el.classList.toggle('amb', on);
      if (on) { this.pick(-1); this.ambT0 = performance.now(); this.nextTurn = this.ambT0 + 5000; this.nextRead = this.ambT0 + 1800; this.flyTo(0, 0.0, 1.06, 1600); }
      else { this.reading = null; this.setHi(); this.ambEl.innerHTML = ''; this.flyTo(0, 0, 1, 900); }
      this.dirty = true; this.kick();
    },
    ambient(t) {
      if (t > this.nextTurn) { this.rotor.step(1); this.nextTurn = t + 13000; this.ambSector = true; }
      /* the rete reads the sky: the star nearest a pointer's tip has its true lines inked for a while */
      if (t > this.nextRead) {
        this.nextRead = t + 3400;
        const tips = this.reteTips(); const tip = tips[Math.floor(t / 3200) % tips.length];
        let best = -1, bd = 0.012; const M = this.M;
        for (let i = 0; i < M.n; i++) { if (!M.g.nodes[i].ref) continue; const dx = M.pos[2 * i] - tip[0], dy = M.pos[2 * i + 1] - tip[1]; const d = dx * dx + dy * dy - M.T.nodeWeight[i] * 0.002; if (d < bd) { bd = d; best = i; } }
        if (best >= 0) { this.reading = best; this.setHi(); const nd = M.g.nodes[best]; const it = A.get(nd.ref); const tx = it && (it.note || it.gloss || it.thesis || it.claim || it.quote || (Array.isArray(it.text) ? it.text[0] : it.text)); this.ambRead = `<span class="mono">the rete passes</span> <span class="p-${PROV[M.T.nodeProvenance[best]]}">${PE.esc(nd.label)}</span>${tx ? `<span class="amb-q">${PE.md(PE.firstSentences(String(tx), 22))}</span>` : ''}`; }
        const s = M.sec[this.aligned]; const six = M.members[s.i].filter((i) => M.g.nodes[i].ref && M.yf[i] + Y0 <= this.year + 0.999).sort((p, q) => M.T.nodeWeight[q] - M.T.nodeWeight[p]).slice(0, 6);
        this.ambEl.innerHTML = `<p class="amb-sec"><span class="mono">at the index</span> ${PE.esc(s.c.name)}</p><ol>${six.map((i) => `<li class="p-${PROV[M.T.nodeProvenance[i]]}">${PE.esc(M.g.nodes[i].label)}</li>`).join('')}</ol><p class="amb-read">${this.ambRead || ''}</p>`;
      }
      this.dirty = true;
    },

    /* ---------------- input ---------------- */
    bindInput() {
      const el = this.el;
      const local = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      const onPanel = (e) => e.target.closest('.pl-head, .pl-query, .pl-key, .pl-card');
      let last = null, hist = [];
      el.addEventListener('pointerdown', (e) => {
        if (onPanel(e) || e.button !== 0) return;
        const [x, y] = local(e), V = this.view(), [px, py] = this.toScreen(0, 0, V), rr = Math.hypot(x - px, y - py) / V.K;
        if (this.amb) this.setAmbient(false);
        this.drag = { x0: x, y0: y, moved: false, limb: rr > 0.955 && rr < 1.12 };
        if (this.drag.limb) { this.drag.grab = Math.atan2(y - py, x - px) / D - this.cam.rot / D; el.classList.add('turning'); }
        last = [x, y]; hist = [[performance.now(), x, y]]; this.vel = [0, 0]; el.setPointerCapture(e.pointerId);
      });
      el.addEventListener('pointermove', (e) => {
        const [x, y] = local(e);
        if (!this.drag) {
          if (onPanel(e)) return;
          const h = this.nearest(x, y, 12); if (h !== this.hot) { this.hot = h; this.setHi(); this.kick(); }
          const V = this.view(), [px, py] = this.toScreen(0, 0, V), rr = Math.hypot(x - px, y - py) / V.K;
          el.classList.toggle('on-limb', rr > 0.955 && rr < 1.12); el.classList.toggle('on-star', h >= 0);
          return;
        }
        const d = this.drag; if (Math.hypot(x - d.x0, y - d.y0) > 3) d.moved = true;
        if (d.limb) {
          const V = this.view(), [px, py] = this.toScreen(0, 0, V);
          const a = Math.atan2(y - py, x - px) / D; const want = -90 - (a - d.grab - this.cam.rot / D) ; // plate angle at the index
          const plateAtPointer = d.grab; const rot = a - plateAtPointer; const atIndex = IX - rot;
          this.rotor.drag(this.posOf(atIndex)); void want;
        } else {
          const V = this.view(), c = Math.cos(this.cam.rot), s = Math.sin(this.cam.rot), qx = (x - last[0]) / V.K, qy = (y - last[1]) / V.K;
          this.cam.cx -= c * qx + s * qy; this.cam.cy -= -s * qx + c * qy; this.dirty = true; this.kick();
        }
        last = [x, y]; hist.push([performance.now(), x, y]); if (hist.length > 6) hist.shift();
      });
      const up = (e) => {
        const d = this.drag; if (!d) return; this.drag = null; el.classList.remove('turning');
        const [x, y] = local(e);
        if (!d.moved) { const i = this.nearest(x, y, 12); this.pick(i, false); return; }
        const h0 = hist[0], h1 = hist[hist.length - 1], dt = Math.max(0.016, (h1[0] - h0[0]) / 1000);
        if (d.limb) {
          const V = this.view(), [px, py] = this.toScreen(0, 0, V);
          const a0 = Math.atan2(h0[2] - py, h0[1] - px) / D, a1 = Math.atan2(h1[2] - py, h1[1] - px) / D; let da = a1 - a0; if (da > 180) da -= 360; if (da < -180) da += 360;
          const pitch = 360 / this.M.C; this.rotor.release(-da / dt / pitch * 0.9);
        } else { this.vel = [(h1[1] - h0[1]) / dt, (h1[2] - h0[2]) / dt]; if (performance.now() - h1[0] > 90) this.vel = [0, 0]; this.kick(); }
      };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      el.addEventListener('dblclick', (e) => { if (onPanel(e)) return; const [x, y] = local(e); const i = this.nearest(x, y, 14); if (i >= 0) this.pick(i, true); else this.zoomAt(x, y, 2); });
      el.addEventListener('wheel', (e) => {
        if (onPanel(e)) return; e.preventDefault(); if (this.amb) this.setAmbient(false);
        const [x, y] = local(e); const V = this.view(), [px, py] = this.toScreen(0, 0, V), rr = Math.hypot(x - px, y - py) / V.K;
        if (e.shiftKey || (rr > 0.955 && rr < 1.12 && this.cam.z < 1.3)) { this.wheelAcc = (this.wheelAcc || 0) + (e.deltaY || e.deltaX); if (Math.abs(this.wheelAcc) > 50) { this.rotor.step(Math.sign(this.wheelAcc)); this.wheelAcc = 0; } return; }
        this.zoomAt(x, y, Math.exp(-e.deltaY * 0.0016));
      }, { passive: false });
      el.addEventListener('pointerleave', () => { if (this.hot >= 0) { this.hot = -1; this.setHi(); this.kick(); } });
    },
    key(e) {
      if (e.target && e.target.isContentEditable) return false;
      const k = e.key;
      if (k === 'ArrowRight' || k === 'ArrowLeft') { this.rotor.step(k === 'ArrowRight' ? 1 : -1); return true; }
      if (k === '+' || k === '=') { const V = this.view(); this.zoomAt(V.W / 2, V.H / 2, 1.6); return true; }
      if (k === '-' || k === '_') { const V = this.view(); this.zoomAt(V.W / 2, V.H / 2, 1 / 1.6); return true; }
      if (k === '0') { this.pick(-1); this.flyTo(0, 0, 1, 900); return true; }
      if (k === 'a' || k === 'A') { if (e.shiftKey) return false; this.setAmbient(!this.amb); return true; }
      if (k === 'o' || k === 'O') { this.ornament = !this.ornament; this.el.classList.toggle('plain', !this.ornament); if (!this.ornament) this.gRete.innerHTML = ''; else { this.reteBuilt = false; } this.dirty = true; this.kick(); return true; }
      if (k === '[' || k === ']') { this.year = Math.max(2011, Math.min(2026, this.year + (k === ']' ? 1 : -1))); this.setHi(); this.reDensity(); this.dirty = true; this.kick(); return true; }
      if (k === 'Enter' && this.sel >= 0) { this.openSource(); return true; }
      if (k === 'Escape' && this.amb) { this.setAmbient(false); return true; }
      if (k === 'Escape' && this.sel >= 0) { this.pick(-1); return true; }
      return false;
    },
    buildKey() {
      const g = (t, col) => { const s = { work: `<circle r="5.6" class="ln"/><circle r="2.3"/>`, author: '<circle r="3.6"/>', passage: '<circle r="2"/>', note: '<path d="M-3.5 -3.5L3.5 3.5M-3.5 3.5L3.5 -3.5" class="ln"/>', memory: '<circle r="4" class="ln"/>', scene: '<rect x="-3.2" y="-3.2" width="6.4" height="6.4"/>', character: '<path d="M0 -4L3.8 2.6H-3.8Z" class="ln"/>', motif: '<path d="M0 -6V6M-5.2 -3L5.2 3M-5.2 3L5.2 -3" class="ln"/><circle r="1.5"/>', hypothesis: '<path d="M0 -4.6L4.6 0L0 4.6L-4.6 0Z" class="ln"/>', discovery: '<path d="M0 -6Q0.6 -0.6 6 0Q0.6 0.6 0 6Q-0.6 0.6 -6 0Q-0.6 -0.6 0 -6Z"/>' }[t]; return `<svg width="16" height="16" viewBox="-8 -8 16 16" style="color:${col}"><g fill="currentColor" stroke="currentColor">${s}</g></svg>`; };
      const ln = (cls, col) => `<svg width="40" height="8"><path d="M1 4H39" class="${cls}" style="stroke:${col}"/></svg>`;
      this.keyEl.innerHTML = `<p class="plate-no">Explanation of the stars</p>
        <div class="k-grid">${[['work', 'a work'], ['passage', 'a passage'], ['author', 'an author'], ['motif', 'a motif'], ['note', 'a note'], ['memory', 'a memory'], ['scene', 'a scene of hers'], ['character', 'a character'], ['hypothesis', 'a hypothesis'], ['discovery', 'a discovery']].map(([t, l]) => `<span>${g(t, 'var(--ink)')}${l}</span>`).join('')}</div>
        <p class="k-sub">Ink is whose: <span>book</span> · <span class="c-ines"><i>hers</i></span> · <span class="c-claude v-claude">Claude</span> · <span class="c-codex v-codex">Codex</span> · <span class="c-antigravity v-antigravity">Antigravity</span></p>
        <table><tr><td>${ln('ln', 'var(--ink)')}</td><td>asserted by a book</td></tr><tr><td>${ln('ln', 'var(--gules)')}</td><td>asserted by her</td></tr><tr><td>${ln('pk', 'var(--azure)')}</td><td>inferred by an agent: pecked, in its tincture, until she proves it (probatum)</td></tr>
        <tr><td><svg width="40" height="12"><path d="M2 2A30 30 0 0 1 38 2M2 6A30 30 0 0 1 38 6M2 10A30 30 0 0 1 38 10" class="hx"/></svg></td><td>tone: how many stars stand there. Not a relation.</td></tr>
        <tr><td><svg width="40" height="14"><path d="M4 12Q14 2 20 1Q26 2 36 12" class="ln" style="stroke:var(--soft)"/></svg></td><td>the rete: hollow, drifts by itself, ornament only. <b>O</b> removes it, <b>.</b> stills it.</td></tr></table>
        <p class="q-keys mono">drag to move · wheel to look closer · click a star · ↵ open it where it lives<br>[ ] set the horizon year · A ambient · 0 the whole plate</p>`;
    },

    async enter(args) {
      this.active = true;
      this.resize();
      if (!this.gl) return;
      this.drawQuery();
      let id = args && args[0];
      if (!this.paramsDone) {
        this.paramsDone = true;
        if (Q.get('hud') === '0') document.body.classList.add('nohud');
        if (Q.get('ambient') === '1') id = 'ambient';
        if (Q.get('focus')) id = Q.get('focus');
        const zq = ZOOMS[Q.get('zoom')]; if (zq && !Q.get('focus')) { this.cam.z = this.zt = zq; this.dirty = true; }
      }
      if (id === 'ambient') { this.setAmbient(true); return; }
      if (this.amb) this.setAmbient(false);
      const i = id ? this.M.idx.get(id) : undefined;
      if (i != null) {
        this.cam.cx = 0; this.cam.cy = 0; this.cam.z = this.zt = 1;
        this.rotor.to(this.M.sec[this.M.T.nodeCluster[i]].k);
        this.dirty = true; this.kick();
        await PE.sleep(380);
        this.pick(i, false);
        this.flyTo(this.M.pos[2 * i], this.M.pos[2 * i + 1], 6.5, 1700);
      } else { this.dirty = true; this.kick(); }
    },
    leave() { this.active = false; if (this.amb) this.setAmbient(false); cancelAnimationFrame(this.raf); this.raf = 0; },
    resize() { this.reteBuilt = this.reteBuilt && true; this.dirty = true; this.kick(); },
  };
})();
