// app.js — the sheet: scale, rings, routes, keys, the travelling frame, and the helpers every
// surface shares (voices, dates, the quotation resolver).
(function () {
  'use strict';
  const A = window.ALEXANDRIA;
  const $ = (s, r) => (r || document).querySelector(s);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

  const App = {
    A, $, el, s: 1, ring: 3, night: false, surfaces: {}, cur: null, curName: '', lastPage: '#reader',
    U: (n) => n * App.s
  };
  window.App = App;

  // ── voices ───────────────────────────────────────────────────────────────────────
  // key · siglum · face class for a ring · face class at the centre · quotation class
  App.V = {
    book:          { k: 'book', sig: '',    name: 'the book',    ring: 'f-bookfn', tx: 'f-book',   q: 'q-book', c: 'c-book' },
    human:         { k: 'h',    sig: 'I.V.', name: 'Ines Varley', ring: 'f-hand',   tx: 'f-handtx', q: 'q-h',    c: 'c-h' },
    claude:        { k: 'cl',   sig: 'Cl.',  name: 'Claude',      ring: 'f-cl',     tx: 'f-cltx',   q: 'q-cl',   c: 'c-cl' },
    codex:         { k: 'cx',   sig: 'Cx.',  name: 'Codex',       ring: 'f-cx',     tx: 'f-cxtx',   q: 'q-cx',   c: 'c-cx' },
    antigravity:   { k: 'ag',   sig: 'Ag.',  name: 'Antigravity', ring: 'f-ag',     tx: 'f-agtx',   q: 'q-ag',   c: 'c-ag' },
    correspondent: { k: 'co',   sig: '',     name: 'a correspondent', ring: 'f-co', tx: 'f-cotx',   q: 'q-co',   c: 'c-co' }
  };
  App.voice = (id) => App.V[A.provenanceOf(id)] || App.V.book;
  App.agents = ['claude', 'codex', 'antigravity'];

  // ── small typographic helpers ────────────────────────────────────────────────────
  const RM = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];
  App.roman = (n) => {
    if (!n || n < 1) return '';
    const t = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let r = '';
    for (const [v, s] of t) while (n >= v) { r += s; n -= v; }
    return r;
  };
  // 17 iii 2019 — the apparatus date
  App.date = (iso) => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return d + ' ' + RM[m - 1] + ' ' + y; };
  App.esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  App.words = (s) => s.trim().split(/\s+/);
  // a lemma: the first words … the last, as in an apparatus
  App.lemma = (q, max) => {
    const w = App.words(q.replace(/[*“”]/g, ''));
    max = max || 5;
    if (w.length <= max) return w.join(' ').replace(/[.,;:!?]+$/, '');
    return w.slice(0, 2).join(' ') + ' … ' + w[w.length - 1].replace(/[.,;:!?]+$/, '');
  };
  // short human label for any id, for the apparatus
  App.cite = (id) => {
    const t = A.typeOf(id);
    const it = A.get(id);
    if (!it) return id;
    if (t === 'block' || t === 'footnote') {
      const tx = A.get(id.split(':')[0]); const w = A.get(tx.workId);
      const n = id.split(':')[1];
      return w.short + ' ' + (tx.short || '').replace('ch. ', '') + (n.startsWith('fn') ? ', note' : ' ¶' + n);
    }
    if (t === 'text') return A.get(it.workId).short + ', ' + it.short;
    if (t === 'work') return it.short;
    if (t === 'passage') return A.get(it.workId).short + ', ' + it.loc;
    if (t === 'chapter') return A.get(it.manuscriptId).title.replace('The ', '') + ' ' + App.roman(it.n);
    if (t === 'manuscript') return it.title;
    if (t === 'memory') return it.kind.replace('-received', '') + ' ' + App.date(it.date);
    if (t === 'annotation') return 'note ' + App.date(it.date);
    if (t === 'discovery') return 'parallel ' + App.roman(+id.slice(2)).toUpperCase();
    if (t === 'summons') return 'summons ' + App.date(it.date);
    if (t === 'character') return it.name;
    if (t === 'motif') return it.name.toLowerCase();
    if (t === 'person') return it.name;
    if (['understanding', 'interpretation', 'hypothesis', 'research'].includes(t)) return App.V[it.agent].sig + ' ' + id.split('-').slice(1).join(' ');
    return A.label(id);
  };
  // where a reference lands
  App.hrefOf = (id) => {
    const t = A.typeOf(id);
    if (t === 'block' || t === 'footnote') return '#reader/' + id.split(':')[0] + '/@' + id.split(':')[1];
    if (t === 'text') return '#reader/' + id;
    if (t === 'work') { const w = A.get(id); return w.anchorTexts && w.anchorTexts.length ? '#reader/' + w.anchorTexts[0] : '#library/' + id; }
    if (t === 'passage') return '#library/' + A.get(id).workId;
    if (t === 'chapter') return '#studio/' + id;
    if (t === 'manuscript') return '#studio/' + id + '/01';
    if (t === 'memory') return '#human-memory/' + id;
    if (t === 'annotation') { const a = A.get(id); return a.textId ? '#reader/' + a.textId + '/@' + a.target.split(':')[1] : '#library/' + a.workId; }
    if (t === 'discovery') return '#discovery/' + id;
    if (t === 'summons') { const s = A.get(id); return App.hrefOf(s.anchor.ref); }
    if (t === 'agent') return '#agent-memory/' + id;
    if (['understanding', 'interpretation', 'hypothesis', 'research'].includes(t)) return '#agent-memory/' + A.get(id).agent + '/' + id;
    return null;
  };

  // ── the quotation resolver: a quotation keeps the ink and face of its source ─────
  let pool = null;
  function buildPool() {
    pool = [];
    const add = (v, t) => { if (t) pool.push([v, t]); };
    for (const tx of A.texts) { for (const b of tx.blocks) add('book', b.text || (b.lines || []).map(l => l.text).join('\n')); for (const f of tx.footnotes) add('book', f.paragraphs.join('\n')); }
    for (const w of A.works) for (const p of w.passages) add('book', p.text);
    for (const m of A.manuscripts) for (const c of m.chapters) add('human', (c.text || c.opening || []).join('\n') + '\n' + c.title);
    for (const a of A.annotations) add('human', a.note);
    for (const m of A.memories) {
      if (m.turns) for (const t of m.turns) add(A.agent(t.who) ? t.who : t.who === 'ines' ? 'human' : 'correspondent', t.text);
      add(m.voice === 'correspondent' ? 'correspondent' : 'human', m.text.join('\n') + '\n' + m.title);
    }
    for (const r of A.manuscripts) for (const c of r.repo.recentCommits) add('human', c.message);
    for (const d of A.discoveries) if (d.response) add('human', d.response.text + '\n' + (d.response.reason || ''));
    for (const ag of A.agents) for (const k in ag.memory) for (const it of ag.memory[k]) { add(ag.id, it.text || it.claim || it.summary || ''); if (it.human) add('human', it.human.text); }
    for (const s of A.summons) { add(s.agent, s.response.join('\n')); for (const f of s.followups) add(f.who === 'ines' ? 'human' : f.who, f.text); }
  }
  const qcache = new Map();
  App.sourceOf = (quote, self) => {
    let q = quote.replace(/\*/g, '').trim();
    const parts = q.split(/\s*…\s*/).sort((a, b) => b.length - a.length);
    q = parts[0].replace(/^[\s“”‘’"'.,;:!?—–-]+|[\s“”‘’"'.,;:!?—–-]+$/g, '');
    if (q.length < 6 || q.split(/\s+/).length < 2) return null;
    const key = q;
    if (qcache.has(key)) { const v = qcache.get(key); return v === self ? null : v; }
    if (!pool) buildPool();
    const lq = q.toLowerCase();
    let found = null, foundSelf = false;
    // a source that is not the quoting voice wins; people win over machines; a book wins over all
    const rank = { book: 4, human: 3, correspondent: 2 };
    for (const [v, t] of pool) {
      if (t.length < q.length) continue;
      if (t.includes(q) || t.toLowerCase().includes(lq)) {
        if (v === self) { foundSelf = true; continue; }
        if (!found || (rank[v] || 1) > (rank[found] || 1)) found = v;
        if (found === 'book') break;
      }
    }
    qcache.set(key, found);
    return found;
  };
  // text in voice `self` → runs; *asterisks* are italics, “quotations” take their source's face
  App.runs = (text, self, o) => {
    o = o || {};
    const runs = [];
    const baseItalic = !!o.italic;
    const emit = (t, c, a) => { if (t) runs.push({ t, c: [o.c, c].filter(Boolean).join(' ') || undefined, a: a || o.a, o: undefined }); };
    const re = /“([^“”]{6,400})”/g;
    let last = 0, m;
    const plain = (t, qc) => {
      const seg = t.split('*');
      seg.forEach((sg, i) => { if (sg) emit(sg, [qc, i % 2 ? (baseItalic && !qc ? 'rm' : 'i') : ''].filter(Boolean).join(' ')); });
    };
    while ((m = re.exec(text))) {
      const src = o.noquote ? null : App.sourceOf(m[1], self);
      if (!src) continue;
      plain(text.slice(last, m.index + 1));
      plain(m[1], App.V[src].q);
      last = m.index + m[0].length - 1;
    }
    plain(text.slice(last));
    return runs;
  };

  // ── scale ────────────────────────────────────────────────────────────────────────
  function rescale() {
    const s = Math.max(0.72, Math.min(1.25, Math.min(innerWidth / 1600, innerHeight / 1000)));
    App.s = s; App.W = innerWidth; App.H = innerHeight;
    document.documentElement.style.fontSize = (16 * s) + 'px';
    if (window.Typeset) Typeset.invalidate();
    App.metrics = {};
  }
  // baseline of a face inside its own line box, measured (not assumed)
  App.baseline = (cls) => {
    if (App.metrics[cls] != null) return App.metrics[cls];
    const d = el('div', 'ln ' + cls, 'x<span style="display:inline-block;width:0;height:0"></span>');
    d.style.visibility = 'hidden';
    document.body.appendChild(d);
    const r = d.getBoundingClientRect(), p = d.lastChild.getBoundingClientRect();
    const fs = parseFloat(getComputedStyle(d).fontSize);
    document.body.removeChild(d);
    App.metrics[cls] = p.bottom - r.top;
    App.metrics[cls + ':fs'] = fs;
    App.metrics[cls + ':lh'] = r.height;
    return App.metrics[cls];
  };
  App.fs = (cls) => { App.baseline(cls); return App.metrics[cls + ':fs']; };
  App.lh = (cls) => { App.baseline(cls); return App.metrics[cls + ':lh']; };

  // ── rings ────────────────────────────────────────────────────────────────────────
  const RING = ['Text', 'Hand', 'Glosses', 'Apparatus', 'Library', 'Plain'];
  const RN = ['0', 'I', 'II', 'III', 'IV', 'V'];
  function drawDial() {
    const d = $('#dial');
    d.innerHTML = '';
    const lab = el('div', 'lab', '<i>' + RN[App.ring] + '</i>' + RING[App.ring]);
    const rings = el('div', 'rings');
    for (let r = 5; r >= 0; r--) {
      const g = el('button', 'rg rg' + r + (r <= App.ring ? ' on' : '') + (r === App.ring ? ' cur' : ''));
      const inset = (5 - r) * 0.25;
      g.style.left = (inset * 1.5) + 'rem'; g.style.right = (inset * 1.5) + 'rem';
      g.style.top = inset + 'rem'; g.style.bottom = inset + 'rem';
      g.title = RN[r] + ' · ' + RING[r] + '  (key ' + r + ')';
      g.dataset.ring = r;
      g.addEventListener('click', (e) => { e.stopPropagation(); App.setRing(r); });
      g.addEventListener('mouseenter', () => { lab.innerHTML = '<i>' + RN[r] + '</i>' + RING[r]; });
      g.addEventListener('mouseleave', () => { lab.innerHTML = '<i>' + RN[App.ring] + '</i>' + RING[App.ring]; });
      rings.appendChild(g);
    }
    d.appendChild(lab); d.appendChild(rings);
  }
  App.pageRing = 3;
  App.setRing = (r, quiet) => {
    r = Math.max(0, Math.min(5, r));
    if (r === 4 && App.curName !== 'library') { location.hash = '#library'; return; }
    if (r === 5 && App.curName !== 'graph') { location.hash = '#graph'; return; }
    if (r <= 3 && (App.curName === 'library' || App.curName === 'graph')) { App.pageRing = r; App.go(App.lastPage); return; }
    App.ring = r;
    if (r <= 3) App.pageRing = r;
    $('#sheet').className = 'r' + r + (App.sheetCls ? ' ' + App.sheetCls : '');
    drawDial();
    if (!quiet && App.cur && App.cur.ring) App.cur.ring(r);
  };

  // ── the direction line ───────────────────────────────────────────────────────────
  App.direct = (items) => {
    const d = $('#direction');
    d.innerHTML = '';
    (items || []).forEach(it => {
      const s = el('span', it.cls || '', (it.k ? '<kbd>' + it.k + '</kbd> ' : '') + it.t);
      if (it.fn) s.addEventListener('click', it.fn);
      d.appendChild(s);
    });
    fitFoot();
  };
  // the foot is one line: the signature, the direction line, the folio. If the direction is too
  // wide to stand centred, it moves right of the signature; if it is still too wide, the signature
  // gives way (cut, with its whole text kept as a title), never the verbs
  function fitFoot() {
    const sg = $('#sig'), d = $('#direction'), fo = $('#folio');
    if (!sg || !d || !fo) return;
    d.style.left = ''; d.style.transform = ''; sg.style.maxWidth = ''; sg.style.overflow = ''; sg.style.textOverflow = '';
    sg.title = sg.textContent;
    const gap = App.U(28);
    const s = sg.getBoundingClientRect(), r = d.getBoundingClientRect(), f = fo.getBoundingClientRect();
    if (r.left >= s.right + gap && r.right <= f.left - gap) return;
    const room = f.left - gap - r.width - gap - s.left;
    const sw = Math.max(App.U(110), Math.min(s.width, room));
    if (sw < s.width) { sg.style.maxWidth = sw + 'px'; sg.style.overflow = 'hidden'; sg.style.textOverflow = 'ellipsis'; }
    d.style.left = (s.left + sw + gap) + 'px'; d.style.transform = 'none';
  }
  App.fitFoot = fitFoot;
  App.head = (left, mid) => { $('#rh-left').innerHTML = left || ''; $('#rh-mid').innerHTML = mid || ''; };
  App.foot = (sig, folio) => { $('#sig').innerHTML = sig || ''; $('#folio').innerHTML = folio || ''; fitFoot(); };

  // ── the travelling frame ─────────────────────────────────────────────────────────
  App.ghost = (from, to) => {
    const g = $('#ghost');
    if (!from || !to) return;
    g.classList.remove('go');
    Object.assign(g.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', opacity: 1 });
    void g.offsetWidth;
    g.classList.add('go');
    Object.assign(g.style, { left: to.left + 'px', top: to.top + 'px', width: to.width + 'px', height: to.height + 'px', opacity: 0 });
  };
  App.pendingFrom = null;
  App.go = (hash, fromEl) => {
    if (fromEl) { const r = fromEl.getBoundingClientRect ? fromEl.getBoundingClientRect() : fromEl; App.pendingFrom = { left: r.left, top: r.top, width: r.width, height: r.height }; }
    if (location.hash === hash) route(); else location.hash = hash;
  };
  // ── eversion: a gloss is turned to the centre ─────────────────────────────────────
  // The gloss grows from its column into the island of the page it belongs to, while the text
  // it glossed shrinks into the place the gloss came from — the two exchange positions, which is
  // what eversion means. 760 ms; any key or click finishes it at once; reduced motion cross-fades.
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const unionRect = (els) => {
    let l = 1e9, t = 1e9, r = -1e9, b = -1e9;
    els.forEach(e => { const q = e.getBoundingClientRect(); if (!q.width && !q.height) return; l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); });
    return r < l ? null : { left: l, top: t, width: r - l, height: b - t };
  };
  App.evert = (box, hash) => {
    const stage = $('#stage');
    const isl = stage.querySelector('.island') || stage.querySelector('.galley');
    const lines = box ? [...box.querySelectorAll('.ln')] : [];
    const gr = unionRect(lines.length ? lines : box ? [box] : []);
    if (!gr || !isl || reduced()) { App.go(hash, box && (box.querySelector('.ln') || box)); return; }
    const ir = isl.getBoundingClientRect();
    const layer = $('#evert');
    layer.innerHTML = '';
    // the gloss, as it stands, lifted off the page
    const gc = el('div', 'ev-gloss ' + (box.className || ''));
    lines.forEach(l => { const c = l.cloneNode(true); c.style.left = (l.getBoundingClientRect().left - gr.left) + 'px'; c.style.top = (l.getBoundingClientRect().top - gr.top) + 'px'; gc.appendChild(c); });
    Object.assign(gc.style, { left: gr.left + 'px', top: gr.top + 'px', width: gr.width + 'px', height: gr.height + 'px' });
    // the text, as it stands
    const ic = isl.cloneNode(true);
    ic.classList.add('ev-text');
    Object.assign(ic.style, { left: ir.left + 'px', top: ir.top + 'px', width: ir.width + 'px', height: ir.height + 'px' });
    layer.appendChild(ic); layer.appendChild(gc);
    layer.hidden = false;
    App.pendingEvert = { gc, ic, gr, ir };
    App.go(hash);
  };
  function runEvert(toEl) {
    const E = App.pendingEvert; App.pendingEvert = null;
    const layer = $('#evert');
    const to = toEl.getBoundingClientRect ? toEl.getBoundingClientRect() : toEl;
    const { gc, ic, gr, ir } = E;
    const D = 760, ease = 'cubic-bezier(.55,0,.15,1)';
    // the gloss grows to the measure of the new centre
    const k = Math.min(3.2, to.width / gr.width);
    const g = gc.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: 'translate(' + (to.left - gr.left) + 'px,' + (to.top - gr.top) + 'px) scale(' + k + ')', opacity: 1, offset: 0.72 },
      { transform: 'translate(' + (to.left - gr.left) + 'px,' + (to.top - gr.top) + 'px) scale(' + k + ')', opacity: 0 }
    ], { duration: D, easing: ease, fill: 'forwards' });
    // the text shrinks into a ring: to where the gloss was standing
    const s = Math.max(0.14, gr.width / ir.width);
    const t = ic.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 1, filter: 'none' },
      { transform: 'translate(' + (gr.left - ir.left) + 'px,' + (gr.top - ir.top) + 'px) scale(' + s + ')', opacity: 0.55, offset: 0.7 },
      { transform: 'translate(' + (gr.left - ir.left) + 'px,' + (gr.top - ir.top) + 'px) scale(' + s + ')', opacity: 0 }
    ], { duration: D, easing: ease, fill: 'forwards' });
    // the new page arrives under them: its centre last
    const stage = $('#stage');
    const tgt = toEl.style ? toEl : null;
    const st = stage.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], { duration: D, easing: 'linear' });
    let done = false;
    const end = () => {
      if (done) return; done = true;
      [g, t, st].forEach(a => { try { a.finish(); } catch (e) { /* gone */ } });
      layer.hidden = true; layer.innerHTML = '';
      removeEventListener('keydown', end, true); removeEventListener('pointerdown', end, true);
      if (tgt) tgt.style.opacity = '';
    };
    g.onfinish = end;
    addEventListener('keydown', end, true); addEventListener('pointerdown', end, true);
  }
  // surfaces call this once they know where the centre of the new page is
  App.arrive = (toEl) => {
    if (App.pendingEvert && toEl) { App.pendingFrom = null; runEvert(toEl); return; }
    if (App.pendingEvert) { $('#evert').hidden = true; $('#evert').innerHTML = ''; App.pendingEvert = null; }
    if (!App.pendingFrom || !toEl) { App.pendingFrom = null; return; }
    const r = toEl.getBoundingClientRect ? toEl.getBoundingClientRect() : toEl;
    App.ghost(App.pendingFrom, r);
    App.pendingFrom = null;
  };

  // ── routes ───────────────────────────────────────────────────────────────────────
  const PAGE = { reader: 1, studio: 1, summon: 1, 'human-memory': 1, 'agent-memory': 1, discovery: 1, dispute: 1 };
  function route() {
    const h = (location.hash || '#reader').slice(1);
    const parts = h.split('/');
    let name = parts[0] || 'reader';
    if (!App.surfaces[name]) name = 'reader';
    const stage = $('#stage');
    { const isl = stage.querySelector('.island'); if (isl) { const r = isl.getBoundingClientRect(); App.prevIsland = { left: r.left, top: r.top, width: r.width, height: r.height }; } else App.prevIsland = null; }
    App.prevName = App.curName;
    if (App.cur && App.cur.leave) App.cur.leave();
    stage.innerHTML = '';
    stage.className = 'in';
    // a surface's hands leave with it
    ['onmouseup', 'onmouseover', 'onclick', 'onwheel', 'onpointerdown', 'onpointermove', 'onpointerup', 'onpointerleave', 'onscroll'].forEach(k => { stage[k] = null; });
    document.body.classList.toggle('plain', name === 'graph');
    App.sheetCls = '';
    App.curName = name;
    App.cur = App.surfaces[name];
    if (PAGE[name]) { App.lastPage = '#' + h; App.ring = App.pageRing; }
    else App.ring = name === 'library' ? 4 : 5;
    $('#sheet').className = 'r' + App.ring;
    drawDial();
    App.direct([]); App.foot('', ''); App.head('', '');
    App.cur.enter(parts.slice(1), stage);
    $('#sheet').className = 'r' + App.ring + (App.sheetCls ? ' ' + App.sheetCls : '');
    setTimeout(() => stage.classList.remove('in'), 400);
  }
  App.route = route;
  App.mark = (hash) => {
    if (location.hash === hash) return;
    history.replaceState(null, '', hash);
    if (PAGE[App.curName]) App.lastPage = hash;
  };
  App.rerender = () => { if (App.cur) route(); };

  // ── keys ─────────────────────────────────────────────────────────────────────────
  function typing(e) {
    const t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  }
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    if (!$('#leap').hidden) return;                       // leap has its own handler
    if (App.cur && App.cur.key && App.cur.key(e, typing(e))) { e.preventDefault(); return; }
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k >= '0' && k <= '5') { App.setRing(+k); e.preventDefault(); }
    else if (k === '[') { App.setRing(App.ring - 1); e.preventDefault(); }
    else if (k === ']') { App.setRing(App.ring + 1); e.preventDefault(); }
    else if (k === 'n' || k === 'N') { if (!e.shiftKey || k === 'N') { App.setNight(!App.night); e.preventDefault(); } }
    else if (k === '/') { App.leap(); e.preventDefault(); }
    // Esc closes and cancels, and only that: it never travels. Rings are [ ] and 0–5.
    else if (k === 'Escape') { if (App.cur && App.cur.escape) App.cur.escape(); e.preventDefault(); }
  });
  App.setNight = (on) => {
    App.night = on;
    document.documentElement.classList.toggle('night', on);
    if (App.cur && App.cur.night) App.cur.night(on);
  };

  // live references anywhere on the sheet
  document.addEventListener('click', (e) => {
    const r = e.target.closest && e.target.closest('[data-ref]');
    if (!r) return;
    const href = r.dataset.href || App.hrefOf(r.dataset.ref);
    const box = r.closest('.gl');
    if (href && box && /^#agent-memory/.test(href)) { e.preventDefault(); App.evert(box, href); return; }
    if (href) { e.preventDefault(); App.go(href, r); }
  });

  // ── leap ─────────────────────────────────────────────────────────────────────────
  let leapItems = null, leapSel = 0, leapHits = [];
  function leapIndex() {
    leapItems = [];
    const push = (id, label, kind) => leapItems.push({ id, label, kind, l: label.toLowerCase() });
    for (const t of A.texts) push(t.id, A.get(t.workId).short + ' — ' + t.title, 'read');
    for (const m of A.manuscripts) for (const c of m.chapters) push(c.id, m.title + ' ' + App.roman(c.n) + ' — ' + c.title, 'write');
    for (const m of A.memories) push(m.id, App.date(m.date) + ' — ' + m.title, m.kind);
    for (const d of A.discoveries) push(d.id, d.title, 'parallel');
    for (const ag of A.agents) { push(ag.id, ag.name + ', memory', 'agent'); for (const h of ag.memory.hypotheses) push(h.id, h.claim, ag.short); }
    for (const w of A.works) push(w.id, w.authorSort.split(',')[0] + ', ' + w.short, 'shelf');
  }
  function leapDraw() {
    const q = $('#leap-in').value.trim().toLowerCase();
    const out = $('#leap-out');
    leapHits = !q ? [] : leapItems.filter(i => i.l.includes(q)).slice(0, 8);
    leapSel = Math.min(leapSel, Math.max(0, leapHits.length - 1));
    out.innerHTML = leapHits.map((h, i) => '<li class="' + (i === leapSel ? 'sel' : '') + '" data-i="' + i + '"><span>' + App.esc(h.label.length > 70 ? h.label.slice(0, 68) + '…' : h.label) + '</span><em>' + h.kind + '</em></li>').join('');
  }
  App.leap = () => {
    if (!leapItems) leapIndex();
    $('#leap').hidden = false;
    const i = $('#leap-in'); i.value = ''; leapSel = 0; leapDraw(); i.focus();
  };
  function leapClose() { $('#leap').hidden = true; $('#leap-in').blur(); }
  document.addEventListener('DOMContentLoaded', () => {
    $('#leap-in').addEventListener('input', () => { leapSel = 0; leapDraw(); });
    $('#leap-in').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { leapClose(); e.preventDefault(); e.stopPropagation(); }
      else if (e.key === 'ArrowDown') { leapSel = Math.min(leapHits.length - 1, leapSel + 1); leapDraw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { leapSel = Math.max(0, leapSel - 1); leapDraw(); e.preventDefault(); }
      else if (e.key === 'Enter') { const h = leapHits[leapSel]; leapClose(); if (h) App.go(App.hrefOf(h.id)); e.preventDefault(); }
    });
    $('#leap-out').addEventListener('click', (e) => { const li = e.target.closest('li'); if (li) { const h = leapHits[+li.dataset.i]; leapClose(); App.go(App.hrefOf(h.id)); } });
  });

  // ── boot (called from boot.js once every surface has registered) ─────────────────
  App.boot = async () => {
    rescale();
    const faces = [
      '400 20px "Newsreader"', 'italic 400 20px "Newsreader"', '600 20px "Newsreader"', '300 20px "Newsreader"', 'italic 300 20px "Newsreader"', 'italic 500 20px "Newsreader"', '500 20px "Newsreader"', '800 20px "Newsreader"',
      '400 20px "Alegreya"', 'italic 400 20px "Alegreya"', 'italic 500 20px "Alegreya"',
      '400 13px "IBM Plex Sans"', '600 13px "IBM Plex Sans"', 'italic 400 13px "IBM Plex Sans"',
      '400 12px "IBM Plex Mono"', '700 12px "IBM Plex Mono"', '300 12px "IBM Plex Mono"', '500 12px "IBM Plex Mono"', 'italic 400 12px "IBM Plex Mono"',
      '400 13px "Bricolage Grotesque"', 'italic 400 14px "Literata"', '400 14px "Noto Sans Symbols 2"', '400 14px "Noto Sans Symbols"'
    ];
    try { await Promise.all(faces.map(f => document.fonts.load(f, 'Aaé—†‡☞‖'))); } catch (e) { /* offline fonts are local; ignore */ }
    let t = 0;
    document.fonts.addEventListener('loadingdone', () => {
      // a face arrived late (a subset, a weight): measurements are stale — re-make the page once
      if (App.busy) return;
      clearTimeout(t); t = setTimeout(() => { Typeset.invalidate(); App.metrics = {}; if (App.cur && App.cur.remake) App.cur.remake(); }, 60);
    });
    window.addEventListener('hashchange', route);
    let rt = 0;
    // a resize re-makes the page but keeps the reader's place: the surface names where it is
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { App.placeHint = App.cur && App.cur.place ? App.cur.place() : null; rescale(); route(); App.placeHint = null; }, 120); });
    route();
    document.documentElement.dataset.ready = '1';
  };
})();
