/* Mordant — app.js
   The sheet: theme (impression / plate), inks and pigments, the Paper (lazy canvas tiles that hold
   wash + key-line), the world (surfaces as regions of one sheet), keys, the sprig.
*/
(function () {
  const MX = (window.MX = window.MX || {});
  const A = (MX.A = window.ALEXANDRIA);
  const $ = (MX.$ = (s, el) => (el || document).querySelector(s));
  MX.$$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  MX.el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  MX.esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  MX.md = (s) => MX.esc(s).replace(/\*([^*]+)\*/g, '<i>$1</i>');
  MX.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  MX.ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  MX.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  MX.anim = (ms, fn) => new Promise((res) => { const t0 = performance.now(); (function f(now) { const t = MX.clamp((now - t0) / ms, 0, 1); fn(t); if (t < 1) requestAnimationFrame(f); else res(); })(t0); });
  MX.date = (iso) => A.formatDate(iso);
  MX.parentOf = (id) => { const e = A.entry(id), p = e && e.parent; return typeof p === 'string' ? p : p && p.id; };
  MX.agentName = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

  // ---- theme --------------------------------------------------------------------------------
  MX.night = false; MX.lifted = false;
  const INK = {
    day: { faint: '#a89a85', knock: '#f6f3ea', type: '#1f1b17', umber: '#3b2416', earth: '#4a2412', muted: '#6e5a43', slate: '#4f5d6b', paper: '#f7f6f1', plate: '#f2f0e8', claude: '#1f3f66', codex: '#213f33', antigravity: '#6a2147', varnish: '#b9791a', a: '#c98a06', b: '#d4351a', c: '#9a4416', d: '#e2700c', e: '#73531f' },
    night: { faint: '#5d4e40', knock: '#17110e', type: '#d6cdbc', umber: '#e6c99e', earth: '#e2c08f', muted: '#a08c73', slate: '#8fa0b2', paper: '#130f0d', plate: '#1c1512', claude: '#8ca8c2', codex: '#99b395', antigravity: '#cf93b0', varnish: '#d9a441', a: '#e8ad2e', b: '#ef6a45', c: '#c77a45', d: '#f2953a', e: '#b8975a' },
  };
  MX.inks = () => INK[MX.night ? 'night' : 'day'];
  /* pigments: appearance at full density on white paper. Her campaigns (A–E) are earths and hot
     pigments only (gamboge, vermilion, burnt sienna, cadmium orange, raw umber); the agents' grounds
     are the cold ones (Prussian, terre-verte black, madder violet), so no wash of hers is ever an agent's colour. */
  MX.PIG = {
    a: [0.9, 0.62, 0.05], b: [0.86, 0.2, 0.09], c: [0.6, 0.27, 0.09], d: [0.95, 0.48, 0.05], e: [0.46, 0.33, 0.12],
    claude: [0.122, 0.247, 0.4], codex: [0.13, 0.247, 0.2], antigravity: [0.416, 0.13, 0.278],
    varnish: [0.86, 0.62, 0.2], tone: [0.62, 0.5, 0.38], slate: [0.45, 0.52, 0.6], bone: [0.8, 0.74, 0.62],
  };
  const NIGHT_GROUND = { claude: [0.55, 0.66, 0.76], codex: [0.6, 0.7, 0.585], antigravity: [0.8, 0.585, 0.62] };
  /* styles of deposit */
  const STYLE = {
    '': { dens: 0.62, edge: 0.5, gran: 0.55, bloom: 0.22, wob: 9, soft: 0.035 },          // a margin wash
    '~': { dens: 0.2, edge: 0.14, gran: 0.3, bloom: 0, wob: 2.6, soft: 0.07 },             // a highlight under words
    '+': { dens: 0.95, edge: 0.6, gran: 0.6, bloom: 0.3, wob: 12, soft: 0.03 },            // a strong pool
    '-': { dens: 0.3, edge: 0.3, gran: 0.5, bloom: 0.15, wob: 11, soft: 0.05 },            // a thin wide wash
    '#claude': { dens: 1.02, edge: 0.3, gran: 0.85, bloom: 0.1, wob: 3.2, soft: 0.02 },    // aquatint
    '#codex': { dens: 1.05, edge: 0.16, gran: 0.22, bloom: 0, wob: 0.9, soft: 0.012 },     // ruled, hard
    '#antigravity': { dens: 1.08, edge: 0.75, gran: 0.78, bloom: 0.42, wob: 15, soft: 0.03 },// spit-bite
    '=': { dens: 0.36, edge: 0.34, gran: 0.08, bloom: 0, wob: 3.5, soft: 0.03 },           // varnish
  };
  /* blobs carry a pigment key in slot 7: 'a', 'a~', 'claude#', 'varnish=' … → layers */
  MX.layers = function (blobs) {
    const by = new Map();
    for (const b of blobs) { const k = b[7] || 'a'; if (!by.has(k)) by.set(k, []); by.get(k).push(b); }
    const out = [];
    for (const [k, list] of by) {
      if (k[0] === 'x' && k[1] === '#') { const c = [1, 3, 5].map((i) => Math.min(0.97, parseInt(k.slice(i + 1, i + 3), 16) / 255)); out.push({ color: c, night: c.map((v) => v * 0.8 + 0.03), blobs: list, dens: 1.0, edge: 0.3, gran: 0.5, bloom: 0.12, wob: 1.6, soft: 0.03, seed: 3 }); continue; }
      const m = /^([a-z]+)([~+\-#=%]?)$/.exec(k) || [0, 'a', ''];
      const big = m[2] === '%'; if (big) m[2] = '#';                      // '%': a whole plate of ground, bitten finer so that long text reads
      const pig = m[1], st = m[2] === '#' ? '#' + pig : m[2];
      const L = Object.assign({ color: MX.PIG[pig] || MX.PIG.a, blobs: list, seed: MX.Grow.hashStr(k) % 97 }, STYLE[st] || STYLE['']);
      if (big) { L.gran *= 0.4; L.seed += 11; }
      if (m[2] === '#' && NIGHT_GROUND[pig]) { L.night = NIGHT_GROUND[pig]; if (MX.night) { L.gran = L.gran * 0.22; L.dens = 1.5; L.edge = 0.1; L.bloom = 0; } }
      if (m[2] === '~' && MX.night) L.dens = 0.36;
      if (MX.lifted && m[2] !== '#' && m[2] !== '=') continue;          // W: lift every wash that is only a reading
      out.push(L);
    }
    return out;
  };

  // ---- Paper: wash + key-line in lazily painted tiles -----------------------------------------
  class Paper {
    constructor(host, o) {
      this.host = host; this.o = Object.assign({ tile: 800, root: null }, o || {});
      this.tiles = []; this.model = null;
      this.io = new IntersectionObserver((es) => { for (const e of es) { const t = e.target._tile; t.near = e.isIntersecting; if (t.near && t.dirty) this.paintTile(t); } }, { root: this.o.root, rootMargin: '700px 0px' });
    }
    set(model) {
      this.model = model; MX.Grow.bounds(model.strokes || []);
      const n = Math.max(1, Math.ceil(model.height / this.o.tile));
      while (this.tiles.length > n) { const t = this.tiles.pop(); this.io.unobserve(t.cv); t.cv.remove(); }
      while (this.tiles.length < n) { const cv = MX.el('canvas', 'paper-tile'); const t = { cv, i: this.tiles.length, dirty: true, near: false }; cv._tile = t; this.host.prepend(cv); this.tiles.push(t); this.io.observe(cv); }
      const dpr = window.devicePixelRatio || 1;
      this.tiles.forEach((t, i) => {
        const h = Math.min(this.o.tile, model.height - i * this.o.tile);
        t.y = i * this.o.tile; t.h = h;
        Object.assign(t.cv.style, { top: t.y + 'px', height: h + 'px', width: model.width + 'px' });
        const W = Math.round(model.width * dpr), H = Math.round(h * dpr);
        if (t.cv.width !== W || t.cv.height !== H) { t.cv.width = W; t.cv.height = H; }
        t.dirty = true;
      });
      for (const t of this.tiles) if (t.near || this.tiles.length === 1) this.paintTile(t);
    }
    repaint() { if (!this.model) return; for (const t of this.tiles) { t.dirty = true; if (t.near || this.tiles.length === 1) this.paintTile(t); } }
    paintTile(t) {
      const m = this.model; if (!m) return; t.dirty = false;
      const dpr = window.devicePixelRatio || 1, ctx = t.cv.getContext('2d');
      MX.Wash.paint(ctx, { x: 0, y: t.y, w: m.width, h: t.h, dpr, night: MX.night, seed: m.seed || 0, plates: m.plates, calm: m.calm, layers: MX.layers(m.blobs || []), burn: m.burn, sheet: m.sheet && m.sheet[MX.night ? 1 : 0] });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (m.under) m.under(ctx, t);
      MX.Grow.draw(ctx, m.strokes || [], { ox: 0, oy: t.y, h: t.h });
      if (m.over) m.over(ctx, t);
    }
    /* draw extra strokes straight onto whatever tiles they cross (no wash repaint) */
    ink(strokes, prog) {
      const dpr = window.devicePixelRatio || 1; MX.Grow.bounds(strokes);
      for (const t of this.tiles) { if (t.dirty) continue; const ctx = t.cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); MX.Grow.draw(ctx, strokes, { ox: 0, oy: t.y, h: t.h, prog }); }
    }
  }
  MX.Paper = Paper;

  /* a free-standing animated wash on its own canvas (the pour) */
  MX.pour = function (cv, o) {
    const dpr = window.devicePixelRatio || 1, w = o.w, h = o.h;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px';
    const ctx = cv.getContext('2d');
    const frame = (t) => MX.Wash.paint(ctx, Object.assign({}, o, { dpr, night: MX.night, layers: MX.layers(o.blobs(t)), burn: o.burn ? o.burn(t) : undefined }));
    return { frame, run: (ms) => MX.anim(ms, frame) };
  };

  // ---- the world ----------------------------------------------------------------------------
  const CELL = { graph: [1, 0], discovery: [1, 1], library: [0, 2], plate: [1, 2], agents: [2, 2], memory: [1, 3] };
  const ROUTE = {
    library: { s: 'library' }, reader: { s: 'plate', face: 'reader' }, studio: { s: 'plate', face: 'studio' }, summon: { s: 'plate', face: 'reader', summon: true },
    'human-memory': { s: 'memory' }, 'agent-memory': { s: 'agents' }, discovery: { s: 'discovery' }, graph: { s: 'graph' },
  };
  const NAMES = { library: 'the bed', reader: 'the impression', studio: 'the working proof', summon: 'the bite', 'human-memory': 'the roots', 'agent-memory': 'the baths', discovery: 'grafts', graph: 'the plant' };
  MX.surfaces = {}; MX.route = null; MX.cur = null;
  MX.register = (name, s) => { MX.surfaces[name] = s; };

  MX.go = function (route, param, carry) {
    MX.carry = carry || null;
    const h = '#' + route + (param ? '/' + param : '');
    if (location.hash === h) apply(); else location.hash = h;
  };
  /* follow any corpus id to the place where it lives */
  MX.follow = function (id, carry) {
    const t = A.typeOf(id);
    if (t === 'block' || t === 'footnote' || t === 'text') return MX.go('reader', id, carry);
    if (t === 'chapter' || t === 'manuscript') return MX.go('studio', id, carry);
    if (t === 'memory') return MX.go('human-memory', id, carry);
    if (t === 'discovery') return MX.go('discovery', id, carry);
    if (t === 'summons') { const s = A.get(id); return MX.follow(s.anchor.ref, carry); }
    if (t === 'annotation') { const a = A.get(id); return MX.go(a.textId ? 'reader' : 'library', a.textId ? a.target : a.workId, Object.assign({ annotation: id }, carry)); }
    if (['understanding', 'interpretation', 'hypothesis', 'research'].includes(t)) return MX.go('agent-memory', A.get(id).agent + '/' + id, carry);
    if (t === 'agent') return MX.go('agent-memory', id, carry);
    if (t === 'work') { const w = A.get(id); return w.anchorTexts && w.anchorTexts.length ? MX.go('reader', w.anchorTexts[0], carry) : MX.go('library', id, carry); }
    if (t === 'passage') return MX.go('library', MX.parentOf(id), carry);
    if (t === 'character') return MX.go('studio', MX.parentOf(id), carry);
    return MX.go('graph', id, carry);
  };

  let first = true;
  function apply() {
    const raw = decodeURIComponent(location.hash.replace(/^#/, '')) || 'library';
    const i = raw.indexOf('/'), name = i < 0 ? raw : raw.slice(0, i), param = i < 0 ? '' : raw.slice(i + 1);
    let R = ROUTE[name] || ROUTE.reader, rname = ROUTE[name] ? name : 'reader';
    if (!MX.surfaces[R.s]) { R = ROUTE.reader; rname = 'reader'; }
    const prev = MX.cur, s = MX.surfaces[R.s];
    if (MX.Summon && MX.Summon.cur && (prev !== R.s || MX.route !== rname)) MX.Summon.cur.close('left');
    document.body.dataset.route = rname; document.body.dataset.surface = R.s;
    if (R.face) document.body.dataset.face = R.face;
    const world = $('#world'), [cx, cy] = CELL[R.s];
    for (const k in MX.surfaces) { const el = MX.surfaces[k].el; el.classList.toggle('live', k === R.s || k === prev); }
    if (first) { world.style.transition = 'none'; requestAnimationFrame(() => (world.style.transition = '')); }
    if (!first && prev && prev !== R.s && MX.threshold) {
      const nx = MX.thresholdNext; MX.thresholdNext = null;
      if (nx) MX.threshold(nx.kind, nx);
      else {
        const [px, py] = CELL[prev] || [1, 2], W = window.innerWidth, H = window.innerHeight, lp = MX.lastPointer;
        const origin = lp && performance.now() - lp.t < 700 ? [lp.x, lp.y] : [W / 2 + Math.sign(cx - px) * W * 0.62, H / 2 + Math.sign(cy - py) * H * 0.62];
        MX.threshold('wash', { to: R.s, origin, seed: rname + (param || '') });
      }
    }
    MX.thresholdNext = null;
    world.style.transform = `translate(${-cx * 100}vw, ${-cy * 100}vh)`;
    MX.route = rname; MX.cur = R.s;
    if (prev && prev !== R.s && MX.surfaces[prev].leave) MX.surfaces[prev].leave();
    clearTimeout(apply.t);
    apply.t = setTimeout(() => { for (const k in MX.surfaces) MX.surfaces[k].el.classList.toggle('live', k === R.s); }, first ? 0 : 950);
    if (s.enter) s.enter(param, Object.assign({ route: rname, from: prev, first }, R, { carry: MX.carry }));
    MX.carry = null; first = false;
    sprig();
    const w = $('#whereami'); w.textContent = NAMES[rname]; w.classList.remove('show'); void w.offsetWidth; w.classList.add('show');
  }
  window.addEventListener('hashchange', apply);
  window.addEventListener('pointerdown', (e) => { MX.lastPointer = { x: e.clientX, y: e.clientY, t: performance.now() }; }, true);

  MX.setNight = function (v) {
    MX.night = v; document.body.classList.toggle('night', v); document.body.classList.toggle('day', !v);
    for (const k in MX.surfaces) if (MX.surfaces[k].retheme) MX.surfaces[k].retheme();
    sprig();
  };
  MX.setLifted = function (v) {
    MX.lifted = v; document.body.classList.toggle('lifted', v);
    for (const k in MX.surfaces) if (MX.surfaces[k].retheme) MX.surfaces[k].retheme();
  };

  // ---- travel: whatever you follow is carried across the sheet to where it lives -------------
  /* a mark lifts off the page at the place you touched it, shrinks to a drop of its own ink (an agent's
     ground, her earth, the book's black) and is carried in the direction of the region it belongs to,
     arriving as the sheet arrives. Meaning: a gloss goes right into its bath, a note goes down to the
     roots, a passage goes up into the plant. */
  const DIR = { graph: [0, -1], discovery: [0, -1], library: [-1, 0], agents: [1, 0], memory: [0, 1], plate: [0, 0] };
  MX.travel = function (node, route, ink) {
    if (!node || !node.getBoundingClientRect) return; const r = node.getBoundingClientRect(); if (!r.width) return;
    const R = ROUTE[route] || ROUTE.reader, d = DIR[R.s] || [0, 0], f = MX.el('div', 'travel');
    const g = node.closest('.bitten, .gloss, .bath, .scion'), ag = g && (g.className.match(/ag-(claude|codex|antigravity)/) || [])[1];
    f.style.background = ink || (ag ? 'var(--' + ag + ')' : node.closest('.book, .r-col') ? 'var(--type)' : 'var(--earth)');
    if (ag) f.classList.add('ag-' + ag);
    Object.assign(f.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); document.body.append(f);
    const tx = window.innerWidth / 2 + d[0] * window.innerWidth * 0.08 - (r.left + r.width / 2), ty = window.innerHeight / 2 + d[1] * window.innerHeight * 0.08 - (r.top + r.height / 2);
    f.animate([{ transform: 'none', opacity: 0.5, borderRadius: '2px' }, { transform: `translate(${tx * 0.25}px, ${ty * 0.25}px) scale(${14 / r.width}, ${14 / r.height})`, opacity: 0.95, borderRadius: '50%', offset: 0.3 }, { transform: `translate(${tx}px, ${ty}px) scale(${10 / r.width}, ${10 / r.height})`, opacity: 0, borderRadius: '50%' }], { duration: 1150, easing: 'cubic-bezier(.62,.02,.16,1)', fill: 'forwards' }).onfinish = () => f.remove();
  };
  const routeOfId = (id) => { const t = A.typeOf(id); return t === 'memory' ? 'human-memory' : ['understanding', 'interpretation', 'hypothesis', 'research', 'agent'].includes(t) ? 'agent-memory' : t === 'discovery' ? 'discovery' : t === 'chapter' || t === 'manuscript' ? 'studio' : t === 'work' || t === 'passage' ? 'library' : t ? 'reader' : 'graph'; };
  document.addEventListener('click', (e) => {
    const f = e.target.closest('[data-follow], [data-graph]'); if (!f) return;
    const id = f.dataset.follow || f.dataset.graph, route = f.dataset.graph ? 'graph' : routeOfId(id);
    const to = (ROUTE[route] || {}).s; if (to && to !== MX.cur) MX.travel(f, route);
  }, true);

  // ---- keys ---------------------------------------------------------------------------------
  const MOVE = {
    plate: { ArrowLeft: 'library', ArrowRight: 'agent-memory', ArrowUp: 'discovery', ArrowDown: 'human-memory' },
    discovery: { ArrowUp: 'graph', ArrowDown: 'reader' }, graph: { ArrowDown: 'discovery' },
    library: { ArrowRight: 'reader' }, agents: { ArrowLeft: 'reader' }, memory: { ArrowUp: 'reader' },
  };
  const JUMP = { l: 'library', r: 'reader', s: 'studio', m: 'human-memory', a: 'agent-memory', d: 'discovery', g: 'graph' };
  window.addEventListener('keydown', (e) => {
    const tgt = e.target, typing = tgt && (tgt.isContentEditable || /INPUT|TEXTAREA/.test(tgt.tagName));
    if (e.altKey && MOVE[MX.cur] && MOVE[MX.cur][e.key]) { e.preventDefault(); let to = MOVE[MX.cur][e.key]; if (to === 'reader' && document.body.dataset.face === 'studio') to = 'studio'; return MX.go(to); }
    if (e.altKey && JUMP[e.key.toLowerCase()]) { e.preventDefault(); return MX.go(JUMP[e.key.toLowerCase()]); }
    const s = MX.surfaces[MX.cur];
    if (s && s.key && s.key(e, typing) === true) return;
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'tab' && MX.cur === 'plate') { e.preventDefault(); return MX.go(document.body.dataset.face === 'studio' ? 'reader' : 'studio'); }
    if (JUMP[k]) { e.preventDefault(); return MX.go(JUMP[k]); }
    if (k === 'n') { e.preventDefault(); return MX.setNight(!MX.night); }
    if (k === 'w') { e.preventDefault(); return MX.setLifted(!MX.lifted); }
    if (e.key === '?') { e.preventDefault(); return document.body.classList.toggle('key-open'); }
    if (e.key === 'Escape') document.body.classList.remove('key-open');
  });

  // ---- the sprig: a map of the plant, drawn with the same hand --------------------------------
  const ORG = [
    { r: 'graph', x: 46, y: 14, lab: 'the plant', k: 'G' }, { r: 'discovery', x: 46, y: 40, lab: 'grafts', k: 'D' },
    { r: 'library', x: 12, y: 78, lab: 'the bed', k: 'L' }, { r: 'reader', x: 38, y: 74, lab: 'reader', k: 'R' }, { r: 'studio', x: 56, y: 82, lab: 'studio', k: 'S' },
    { r: 'agent-memory', x: 82, y: 76, lab: 'the baths', k: 'A' }, { r: 'human-memory', x: 46, y: 118, lab: 'the roots', k: 'M' },
  ];
  function sprig() {
    const host = $('#sprig'); if (!host) return;
    let cv = $('canvas', host);
    if (!cv) {
      cv = MX.el('canvas'); host.append(cv);
      for (const o of ORG) { const b = MX.el('button', 'org', `<span>${o.lab} <kbd>${o.k}</kbd></span>`); b.style.left = o.x + 'px'; b.style.top = o.y + 'px'; b.dataset.r = o.r; b.setAttribute('aria-label', o.lab); b.onclick = () => MX.go(o.r); host.append(b); }
    }
    const G = MX.Grow, r = G.rng(42), dpr = window.devicePixelRatio || 1, W = 96, H = 140;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cur = MX.route === 'summon' ? 'reader' : MX.route, inks = MX.inks(), st = [], dots = [];
    st.push(G.bez(46, 108, 43, 90, 50, 60, 46, 20, 2.6, 1, 'earth'));                       // stem
    st.push(G.bez(45, 84, 34, 86, 22, 90, 13, 80, 1.6, 0.6, 'earth'));                      // runner to the bed
    st.push(...G.leaf(r, 13, 80, -2.2, 13, { w: 1 }).strokes);
    st.push(...G.leaf(r, 45, 80, -2.7, 15, { w: 1.1 }).strokes, ...G.leaf(r, 47, 84, 0.2, 15, { w: 1.1 }).strokes); // the plate's two leaves
    st.push(G.bez(48, 78, 60, 70, 70, 72, 76, 74, 1.4, 0.5, 'earth', { dot: true, gap: 3.4 }));
    for (const [x, y, q] of [[80, 70, 3.6], [87, 78, 3], [80, 84, 2.6]]) st.push(G.ring(x, y, q, 1, 'earth'));   // three baths
    st.push(...G.bud(r, 46, 50, -1.4, 13, {}).strokes);
    for (let i = 0; i < 7; i++) { const a = -Math.PI / 2 + (i - 3) * 0.36; st.push(G.line(46, 22, 46 + Math.cos(a) * 15, 22 + Math.sin(a) * 15, 0.9, 0.4, 'earth')); dots.push([46 + Math.cos(a) * 16.5, 22 + Math.sin(a) * 16.5]); }
    G.root(r, 46, 108, 1.2, 20, 1.5, 2, 'earth', st); G.root(r, 46, 108, 1.9, 22, 1.5, 2, 'earth', st); G.root(r, 46, 108, 1.55, 16, 1.2, 1, 'earth', st);
    ctx.clearRect(0, 0, W, H);
    const o = ORG.find((q) => q.r === cur);
    if (o) { ctx.fillStyle = inks.a; ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.ellipse(o.x + 2, o.y + 3, 15, 12, 0.4, 0, 6.3); ctx.fill(); ctx.globalAlpha = 1; }
    G.draw(ctx, st); ctx.fillStyle = inks.earth; for (const d of dots) { ctx.beginPath(); ctx.arc(d[0], d[1], 1.3, 0, 6.3); ctx.fill(); }
    MX.$$('.org', host).forEach((b) => b.classList.toggle('on', b.dataset.r === cur));
  }

  // ---- boot ---------------------------------------------------------------------------------
  MX.boot = async function () {
    const faces = ['400 18px "Libre Caslon Text"', 'italic 400 18px "Libre Caslon Text"', '400 20px "Alegreya"', 'italic 400 16px "Alegreya"', 'italic 700 30px "Alegreya"', '700 20px "Alegreya"', 'italic 400 40px "IM Fell Double Pica"', '400 14px "IM Fell DW Pica SC"', '450 15px "Brygada 1918"', '400 14px "Commit Mono"', '400 15px "Bricolage Grotesque"'];
    try { await Promise.all(faces.map((f) => document.fonts.load(f))); } catch (e) { /* offline fonts are local; ignore */ }
    for (const k in MX.surfaces) { const s = MX.surfaces[k]; s.el = $('#s-' + k); if (s.init) s.init(s.el); }
    apply();
    document.body.classList.add('ready');
    let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { for (const k in MX.surfaces) if (MX.surfaces[k].resize) MX.surfaces[k].resize(); }, 180); });
  };
})();
