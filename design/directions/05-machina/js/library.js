/* library.js — Plate A, the Theatre.
   Eighty-nine spines stand on one tier, drawn to scale in the order she acquired them. Beneath the tier turn two
   rings of her thirty-eight motifs. Whatever stands under the red window on both rings is the question; the books
   that answer step forward out of the row. */
(function () {
  'use strict';
  const PE = window.PE, E = PE.E, A = PE.A;
  const D = Math.PI / 180, f = E.f;
  const CX = 800, CY = 1040;
  const R = { stage: 238, b0: 246, b1: 396, a0: 404, a1: 568, yr: 580, board0: 590, board1: 598, shelf: 600 };
  const A0 = -170.5, A1 = -9.5;
  const NCELL = 39, STEP = 360 / NCELL, ANY = 38;
  const motifs = A.motifs;
  const S = { a: 0, b: ANY, tier: 1, sel: 'w-moby-dick', pin: null, match: [] };
  let host, field, svg, gBooks, gA, gB, rotA, rotB, stage, answers, card, frame, books = [], byId = {}, labels = { a: [], b: [] }, cache = {};

  const lum = (hex) => { const n = parseInt(hex.slice(1), 16); const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255; return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
  const surname = (w) => w.authorSort.split(',')[0];
  const bm = (id) => cache[id] || (cache[id] = A.byMotif(id));
  const KINDS = ['works', 'passages', 'annotations', 'memories', 'chapters', 'discoveries'];

  function layoutBooks() {
    const works = A.works.slice().sort((x, y) => x.acquired.localeCompare(y.acquired));
    const GAP = 2.3, arc = (A1 - A0) * D * R.shelf;
    const mm = works.reduce((s, w) => s + Math.max(w.spineMm, 8), 0);
    const sc = (arc - GAP * (works.length - 1)) / mm;
    let x = 0;
    books = works.map((w) => { const wd = Math.max(w.spineMm, 8) * sc; const mid = x + wd / 2; x += wd + GAP; return { w, wd, ht: w.heightMm * sc, ang: A0 + mid / R.shelf / D, left: A0 + (mid - wd / 2 - GAP / 2) / R.shelf / D }; });
    books.forEach((b) => { byId[b.w.id] = b; });
    S.scale = sc;
  }

  function drawBook(b) {
    const w = b.w, wd = b.wd, ht = b.ht, hw = wd / 2;
    const g = E.el('g', { class: 'bk' + (w.id === 'w-tide-machine' ? ' own' : ''), 'data-id': w.id, transform: `rotate(${f(b.ang + 90)} ${CX} ${CY}) translate(${CX} ${CY - R.shelf})` });
    const rise = E.el('g', { class: 'rise' });
    const L = lum(w.spineColor);
    const gap = 1.7 + 5.6 * Math.pow(L, 1.35);
    /* lettering along the spine */
    const flip = b.ang < -90;
    let zone = null;
    if (wd >= 10.5) {
      let fs = wd >= 24 ? 11 : wd >= 15 ? 9.6 : 8.2;
      let txt = w.short.replace(/^(The|A) /, wd < 15 ? '' : '$1 ');
      const est = (s, z) => s.length * z * 0.6;
      const avail = ht - 12;
      if (est(txt, fs) > avail) { const cut = txt.split(/[,:;]/)[0]; if (est(cut, fs) <= avail * 1.08) txt = cut; }
      if (est(txt, fs) > avail * 1.08) { const words = txt.split(' '); while (words.length > 1 && est(words.join(' '), fs) > avail) words.pop(); txt = words.join(' '); for (let q = 0; q < 3; q++) txt = txt.replace(/[,;:]$/, '').replace(/\s+(of|the|and|a|in|on|or)$/i, ''); }
      const len = Math.min(avail, est(txt, fs));
      const two = wd >= 26;
      const cy = -ht * 0.5;
      const rot = flip ? 90 : -90;
      const dx = two ? (flip ? 1 : -1) * wd * 0.17 : 0;
      const t = E.el('text', { class: 'bk-t', x: 0, y: 0, transform: `translate(${f(dx)} ${f(cy)}) rotate(${rot})`, 'text-anchor': 'middle', 'dominant-baseline': 'central', style: `font-size:${fs}px` });
      t.textContent = txt;
      if (est(txt, fs) > avail) { t.setAttribute('textLength', f(avail)); t.setAttribute('lengthAdjust', 'spacingAndGlyphs'); }
      rise.append(t);
      if (two) {
        const t2 = E.el('text', { class: 'bk-a', x: 0, y: 0, transform: `translate(${f(-dx * 1.15)} ${f(cy)}) rotate(${rot})`, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
        t2.textContent = surname(w); rise.append(t2);
      }
      zone = [cy - len / 2 - 5, cy + len / 2 + 5];
    }
    /* tone: the darker the cloth, the closer the lines. Laid across the spine, head and foot of the label */
    let d = '';
    const hatch = (y0, y1) => { for (let y = y1 - gap / 2; y > y0; y -= gap) d += `M${f(-hw)} ${f(y)}H${f(hw)}`; };
    if (zone) { hatch(zone[1], -1.5); hatch(-ht + 1.5, zone[0]); d += `M${f(-hw)} ${f(zone[0])}H${f(hw)}M${f(-hw)} ${f(zone[1])}H${f(hw)}`; } else hatch(-ht + 1, -1);
    rise.prepend(E.el('rect', { class: 'bk-o', x: f(-hw), y: f(-ht), width: f(wd), height: f(ht) }), E.el('path', { class: 'bk-h', d }));
    /* her hand: how far she is (a red thread across the spine), how much she wrote in it (the ray above) */
    if (w.status === 'reading' || w.status === 'rereading') { const y = -(3 + (ht - 6) * w.progress); rise.append(E.el('path', { class: 'bk-p', d: `M${f(-hw - 2.5)} ${f(y)}H${f(hw + 2.5)}` })); }
    if (w.annotationCount) rise.append(E.el('path', { class: 'bk-c', d: `M0 ${f(-ht - 5)}V${f(-ht - 5 - 3.1 * Math.sqrt(w.annotationCount))}` }));
    rise.append(E.el('rect', { class: 'bk-hit', x: f(-hw - 1.2), y: f(-ht - 50), width: f(wd + 2.4), height: f(ht + 50) }));
    g.append(rise);
    g.append(E.el('path', { class: 'bk-foot', d: `M0 6v9` }), E.el('path', { class: 'bk-lead', d: 'M0 16c-2.6 3.2 -3.6 6 -3.6 8a3.6 3.6 0 0 0 7.2 0c0 -2 -1 -4.8 -3.6 -8Z' }));
    b.g = g;
    return g;
  }

  function setRadial(t, r, a, flip) {
    const [x, y] = E.pt(CX, CY, r, a);
    t.setAttribute('x', f(x)); t.setAttribute('y', f(y));
    if (t._two) t._two.forEach((s) => s.setAttribute('x', f(x)));
    t.setAttribute('transform', `rotate(${f(a + (flip ? 180 : 0))} ${f(x)} ${f(y)})`);
    t.setAttribute('text-anchor', flip ? 'end' : 'start');
  }
  function drawRing(which, r0, r1, fs) {
    const g = E.el('g', { class: 'ring ring-' + which });
    let div = '', tk = '', th = '';
    for (let i = 0; i < NCELL; i++) {
      const a = -90 + i * STEP;
      const [x0, y0] = E.pt(CX, CY, r0, a - STEP / 2), [x1, y1] = E.pt(CX, CY, r1, a - STEP / 2);
      div += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
      const cell = E.el('g', { class: 'cell', 'data-i': i });
      const t = E.el('text', { class: 'ring-l' + (i === ANY ? ' any' : ''), 'dominant-baseline': 'central', style: `font-size:${fs}px` });
      const name = i === ANY ? 'any' : motifs[i].name;
      if (name.length > 15) {
        const sp = []; for (let k = 0; k < name.length; k++) if (name[k] === ' ') sp.push(k);
        const cut = sp.reduce((best, k) => (Math.abs(k - name.length / 2) < Math.abs(best - name.length / 2) ? k : best), sp[0]);
        const t1 = E.el('tspan', { dy: '-0.56em' }), t2 = E.el('tspan', { dy: '1.12em' });
        t1.textContent = name.slice(0, cut); t2.textContent = name.slice(cut + 1); t.append(t1, t2); t._two = [t1, t2];
      } else t.textContent = name;
      setRadial(t, r0 + 17, a, false);
      cell.append(t);
      labels[which].push({ t, i, a, flip: false, r: r0 + 17 });
      if (i !== ANY) {
        /* one tick for every book that carries the motif */
        const n = bm(motifs[i].id).works.length, sp = Math.min(0.62, (STEP - 2.2) / n);
        for (let k = 0; k < n; k++) { const ta = a + (k - (n - 1) / 2) * sp; const [p0, q0] = E.pt(CX, CY, r1 - 9, ta), [p1, q1] = E.pt(CX, CY, r1 - 2.5, ta); tk += `M${f(p0)} ${f(q0)}L${f(p1)} ${f(q1)}`; }
        /* and one red tick for everything of hers under it: notes, entries, chapters */
        const B = bm(motifs[i].id), nh = B.annotations.length + B.memories.length + B.chapters.length, sh = Math.min(0.8, (STEP - 2.2) / Math.max(1, nh));
        for (let k = 0; k < nh; k++) { const ta = a + (k - (nh - 1) / 2) * sh; const [p0, q0] = E.pt(CX, CY, r0 + 2.5, ta), [p1, q1] = E.pt(CX, CY, r0 + 8.5, ta); th += `M${f(p0)} ${f(q0)}L${f(p1)} ${f(q1)}`; }
      } else {
        cell.append(E.el('path', { class: 'hx', d: E.radialHatch(CX, CY, r1 - 9, r1 - 2.5, a - STEP / 2 + 0.4, a + STEP / 2 - 0.4, 0.42) }));
      }
      g.append(cell);
    }
    g.prepend(E.el('path', { class: 'hair', d: div }), E.el('path', { class: 'hx ring-n', d: tk }), E.el('path', { class: 'hx ring-h', d: th }));
    g.prepend(E.el('circle', { class: 'ln', cx: CX, cy: CY, r: r0 }), E.el('circle', { class: 'ln', cx: CX, cy: CY, r: r1 }), E.el('circle', { class: 'hair', cx: CX, cy: CY, r: r1 - 11 }), E.el('circle', { class: 'hair', cx: CX, cy: CY, r: r0 + 11 }));
    return g;
  }
  function turn(which, pos) {
    const g = which === 'a' ? gA : gB;
    g.setAttribute('transform', `rotate(${f(-pos * STEP)} ${CX} ${CY})`);
    labels[which].forEach((l) => {
      let a = (((l.i - pos) * STEP) % 360 + 540) % 360 - 180;       // degrees from the index, -180..180
      const flip = a < -STEP / 2;
      if (flip !== l.flip) { l.flip = flip; setRadial(l.t, l.r, l.a, flip); }
    });
  }

  function build(el) {
    host = el;
    field = E.h('div', { class: 'field lib' });
    svg = E.el('svg', { viewBox: '0 0 1600 1000' });
    layoutBooks();
    /* the fixed limb: the tier in section, the years she acquired things in */
    const limb = E.el('g', { class: 'limb' });
    limb.append(E.el('path', { class: 'ln', d: E.arc(CX, CY, R.board1, -180, 0) }), E.el('path', { class: 'ln', d: E.arc(CX, CY, R.board0, -180, 0) }),
      E.el('path', { class: 'hx', d: E.radialHatch(CX, CY, R.board0, R.board1, -180, 0, 0.33) }));
    let yd = '', lastYear = null, lastEnd = -999;
    books.forEach((b) => {
      const y = b.w.acquired.slice(0, 4);
      if (y !== lastYear) {
        lastYear = y;
        const [x0, y0] = E.pt(CX, CY, R.a1 + 2, b.left), [x1, y1] = E.pt(CX, CY, R.board0, b.left);
        yd += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
        if (b.left > lastEnd) { E.textArc(limb, { cx: CX, cy: CY, r: R.yr - 3.5, a0: b.left + 0.3, a1: b.left + 6, text: y, cls: 'rd', anchor: 'start' }); lastEnd = b.left + 2.9; }
      }
    });
    limb.append(E.el('path', { class: 'hair', d: yd }));
    svg.append(limb);
    gBooks = E.el('g', { class: 'books' });
    books.forEach((b) => gBooks.append(drawBook(b)));
    svg.append(gBooks);
    gA = drawRing('a', R.a0, R.a1, 14); gB = drawRing('b', R.b0, R.b1, 12.5);
    svg.append(gA, gB);
    svg.append(E.el('circle', { class: 'hair', cx: CX, cy: CY, r: R.stage }), E.el('path', { class: 'hx', d: E.radialHatch(CX, CY, R.stage, R.b0, -180, 0, 0.5) }));
    /* the window: what stands inside it on both rings is the question */
    frame = E.el('g', { class: 'window' });
    const w0 = -90 - STEP / 2, w1 = -90 + STEP / 2;
    frame.append(E.el('path', { class: 'win win-a', d: E.sector(CX, CY, R.a0, R.a1, w0, w1) }), E.el('path', { class: 'win win-b', d: E.sector(CX, CY, R.b0, R.b1, w0, w1) }));
    svg.append(frame);
    /* the plate's title, lettered to the curve of the tier */
    E.textArc(svg, { cx: CX, cy: CY, r: 916, a0: -101.5, a1: -78.5, text: 'THE THEATRE', cls: 'lib-title' });
    E.textArc(svg, { cx: CX, cy: CY, r: 886, a0: -104, a1: -76, text: 'of one reader · eighty-nine books on a single tier, in the order they came', cls: 'lt it soft', style: 'font-size:14.5px' });
    field.append(svg);
    answers = E.h('div', { class: 'lib-answers' }); card = E.h('div', { class: 'lib-card' }); stage = E.h('div', { class: 'lib-stage' });
    field.append(answers, card, stage);
    host.append(field);

    rotA = E.Rotor({ steps: NCELL, pos: S.a, onMove: (p) => turn('a', p), onStep: (i) => { S.a = i; S.pin = null; query(); } });
    rotB = E.Rotor({ steps: NCELL, pos: S.b, onMove: (p) => turn('b', p), onStep: (i) => { S.b = i; S.pin = null; query(); } });
    rotA.jump(S.a); rotB.jump(S.b);

    /* hands on the machine */
    const polar = (e) => { const [x, y] = PE.toField(field, e.clientX, e.clientY); return { r: Math.hypot(x - CX, y - CY), a: Math.atan2(y - CY, x - CX) / D }; };
    const ringAt = (r) => (r >= R.a0 && r <= R.a1 ? 'a' : r >= R.b0 && r <= R.b1 ? 'b' : null);
    field.addEventListener('wheel', (e) => {
      const p = polar(e), which = ringAt(p.r);
      if (!which) return; e.preventDefault();
      S.tier = which === 'a' ? 1 : 2; (which === 'a' ? rotA : rotB).wheel(e.deltaY); mark();
    }, { passive: false });
    let drag = null;
    field.addEventListener('pointerdown', (e) => {
      const p = polar(e), which = ringAt(p.r); if (!which) return;
      const rot = which === 'a' ? rotA : rotB;
      drag = { which, rot, a0: p.a, pos0: rot.pos, moved: 0, last: p.a, lastT: performance.now(), v: 0 };
      S.tier = which === 'a' ? 1 : 2; mark();
      field.setPointerCapture(e.pointerId); e.preventDefault();
    });
    field.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const p = polar(e); let da = p.a - drag.a0; da = ((da + 540) % 360) - 180;
      drag.moved = Math.max(drag.moved, Math.abs(da));
      const now = performance.now(); let dl = p.a - drag.last; dl = ((dl + 540) % 360) - 180;
      if (now > drag.lastT) drag.v = 0.6 * drag.v + 0.4 * (-dl / STEP) / ((now - drag.lastT) / 1000);
      drag.last = p.a; drag.lastT = now;
      if (drag.moved > 0.6) drag.rot.drag(drag.pos0 - da / STEP);
    });
    const up = (e) => {
      if (!drag) return; const d = drag; drag = null;
      if (d.moved <= 0.6) { /* a click on a cell brings it to the window */
        const p = polar(e); let off = ((p.a + 90 + 540) % 360) - 180; const n = Math.round(off / STEP); if (n) d.rot.step(n);
      } else d.rot.release(Math.max(-40, Math.min(40, d.v)));
    };
    field.addEventListener('pointerup', up); field.addEventListener('pointercancel', up);

    gBooks.addEventListener('pointerover', (e) => { const g = e.target.closest('.bk'); if (g && !drag) select(g.dataset.id); });
    gBooks.addEventListener('click', (e) => { const g = e.target.closest('.bk'); if (g) { S.tier = 0; select(g.dataset.id); mark(); } });
    gBooks.addEventListener('dblclick', (e) => { const g = e.target.closest('.bk'); if (g) openBook(g.dataset.id); });
    field.addEventListener('click', (e) => {
      const o = e.target.closest('[data-open]'); if (o) { const id = o.dataset.open; if (A.typeOf(id) === 'work') { select(id); if (byId[id].w.anchorTexts.length) openBook(id); else pin(id); } else PE.open(id); return; }
      const act = e.target.closest('[data-act]'); if (!act) return;
      if (act.dataset.act === 'open') openBook(S.sel); else if (act.dataset.act === 'pin') pin(S.sel); else if (act.dataset.act === 'unpin') { S.pin = null; query(); }
      else if (act.dataset.act === 'table') PE.go('discovery/cell/' + motifs[S.a].id + '/' + motifs[S.b].id);
      else if (act.dataset.act === 'motif') { const i = motifs.findIndex((m) => m.id === act.dataset.m); if (i >= 0) { (S.tier === 2 ? rotB : rotA).to(i); } }
    });
  }

  /* ---------- the question and what answers it ---------- */
  function query() {
    const ma = S.a === ANY ? null : motifs[S.a].id, mb = S.b === ANY || S.b === S.a ? null : motifs[S.b].id;
    const first = ma || mb, second = ma && mb ? mb : null;
    const res = {};
    KINDS.forEach((k) => {
      if (!first) { res[k] = null; return; }
      let L = bm(first)[k];
      if (second) { const ids = new Set(bm(second)[k].map((o) => o.id)); L = L.filter((o) => ids.has(o.id)); }
      res[k] = L;
    });
    S.res = res; S.ma = ma; S.mb = mb; S.first = first; S.second = second;
    const set = first ? new Set(res.works.map((w) => w.id)) : null;
    S.match = books.filter((b) => !set || set.has(b.w.id)).map((b) => b.w.id);
    books.forEach((b) => { b.g.classList.toggle('out', !!set && !set.has(b.w.id)); b.g.classList.toggle('in', !!set && set.has(b.w.id)); });
    let pick = S.sel; if (set && S.match.length && !set.has(S.sel)) pick = S.match[0];
    drawStage(); drawAnswers(); select(pick, true); mark();
    const want = '#library' + (first ? '/' + first + (second ? '/' + second : '') : '');
    if (PE.state.plate === 'library' && location.hash !== want && !S.quiet) history.replaceState(null, '', want);
  }
  const plural = (n, one, many) => `${n === 0 ? 'no' : n} ${n === 1 ? one : many}`;
  function drawStage() {
    const r = S.res, ma = S.ma && A.get(S.ma), mb = S.mb && A.get(S.mb);
    const m1 = ma || mb, m2 = ma && mb ? mb : null;
    let h;
    if (!m1) {
      const np = A.works.reduce((s, w) => s + w.passages.length, 0);
      h = `<p class="over sc">Both rings stand at <i>any</i></p><h2>The whole tier</h2><p class="gloss">Turn a ring until one of her words stands in the window.</p>
        <p class="count mono">89 books · ${np} passages kept · <span class="c-ines">${A.annotations.length} notes · ${A.memories.length} entries · 3 manuscripts</span></p>`;
    } else {
      const total = KINDS.reduce((s, k) => s + r[k].length, 0);
      const cnt = [plural(r.works.length, 'book', 'books'), plural(r.passages.length, 'passage', 'passages'), `<span class="c-ines">${plural(r.annotations.length, 'note', 'notes')} · ${plural(r.memories.length, 'entry', 'entries')} · ${plural(r.chapters.length, 'chapter', 'chapters')}</span>`, plural(r.discoveries.length, 'report', 'reports')].join(' · ');
      const chars = m2 ? m1.name.length + m2.name.length + 3 : m1.name.length, two = m2 && chars > 27;
      const fsz = Math.round(Math.min(43, 322 / ((two ? Math.max(m1.name.length + 2, m2.name.length) : chars) * 0.44)));
      const name = m2 ? `${PE.esc(m1.name)} <span class="x">×</span>${two ? '<br>' : ' '}${PE.esc(m2.name)}` : PE.esc(m1.name);
      const small = `" style="font-size:${fsz}px${two ? ';margin-top:-2px' : ''}`;
      if (m2 && total === 0) h = `<p class="over sc">In the window</p><h2 class="${small}">${name}</h2><p class="gloss c-ines"><i>Nothing she has read or written holds these two together.</i> A question nobody has asked.</p><p class="count mono"><button data-act="table">F · find the empty cell on the Table</button></p>`;
      else h = `<p class="over sc">In the window${m2 ? '' : ' · since ' + m1.since}</p><h2 class="${small}">${name}</h2><p class="gloss">${m2 ? `Held together by ${plural(total, 'thing', 'things')} in the archive.` : PE.esc(m1.gloss)}</p><p class="count mono">${cnt}</p>`;
    }
    stage.innerHTML = h;
  }
  const sw = (who) => { const s = E.el('svg', { width: 11, height: 11, viewBox: '0 0 11 11', class: 'sw-' + who }); if (who !== 'book') s.append(E.tinctFill(who, 0.5, 0.5, 10, 10, who === 'codex' ? 3.3 : 2.5)); s.append(E.el('rect', { x: 0.5, y: 0.5, width: 10, height: 10, class: 'ln' })); return s.outerHTML; };
  const clip = (s, n) => { s = PE.plain(s); if (s.length <= n) return s; const c = s.slice(0, n); return c.slice(0, c.lastIndexOf(' ')).replace(/[,;:—-]+$/, '') + '…'; };
  function row(kind, o) {
    if (kind === 'works') return `<li data-open="${o.id}">${sw('book')}<span><span class="t">${PE.esc(o.short)}</span> <span class="m">${PE.esc(surname(o))}, ${PE.esc(o.yearLabel)}</span></span></li>`;
    if (kind === 'passages') { const w = A.get(o.workId); return `<li data-open="${o.id}">${sw('book')}<span>“${PE.esc(clip(o.text, 58))}” <span class="m">${PE.esc(w.short)}</span></span></li>`; }
    if (kind === 'annotations') return `<li data-open="${o.id}" class="hers">${sw('ines')}<span><i>${PE.esc(clip(o.note || o.quote, 62))}</i> <span class="m">${PE.date(o.date)}</span></span></li>`;
    if (kind === 'memories') return `<li data-open="${o.id}" class="hers">${sw('ines')}<span><i>${PE.esc(o.title)}</i> <span class="m">${o.kind}, ${PE.date(o.date)}</span></span></li>`;
    if (kind === 'chapters') { const ms = A.get(o.manuscriptId); return `<li data-open="${o.id}" class="hers">${sw('ines')}<span><i>${PE.esc(o.title)}</i> <span class="m">${PE.esc(ms.title)}, ${o.n}</span></span></li>`; }
    if (kind === 'discoveries') return `<li data-open="${o.id}" class="theirs c-${o.agent}">${sw(o.agent)}<span><span class="v-${o.agent}">${PE.esc(o.title)}</span> <span class="m">${PE.STATUS[o.status][0]} ${PE.NAME[o.agent]}</span></span></li>`;
    return '';
  }
  function drawAnswers() {
    const r = S.res;
    let h = '';
    if (S.pin) {
      const w = A.get(S.pin);
      const notes = A.annotations.filter((a) => a.workId === w.id);
      const rows = w.passages.slice(0, 5).map((p) => row('passages', p).replace(/ <span class="m">.*?<\/span>/, ` <span class="m">${PE.esc(p.loc)}</span>`)).concat(notes.filter((n) => n.note).slice(0, 4).map((n) => row('annotations', n)));
      h = `<p class="plate-no">Kept from <i>${PE.esc(w.short)}</i></p><p class="readout">${plural(w.passages.length, 'passage', 'passages')} copied out · ${w.annotationCount} notes in her copy, ${w.annotationsInCorpus} transcribed · <button data-act="unpin">back to the question</button></p><ol>${rows.join('') || '<li class="none">Nothing copied out of it yet.</li>'}</ol>`;
    } else if (!S.first) {
      const recent = A.works.filter((w) => w.status === 'reading' || w.status === 'rereading').sort((x, y) => y.lastOpened.localeCompare(x.lastOpened)).slice(0, 8);
      h = `<p class="plate-no">Open on her desk</p><p class="readout">LAST OPENED · NEWEST FIRST</p><ol>${recent.map((w) => `<li data-open="${w.id}">${sw('book')}<span><span class="t">${PE.esc(w.short)}</span> <span class="m">${PE.esc(surname(w))} · ${Math.round(w.progress * 100)}% · ${PE.date(w.lastOpened)}</span></span></li>`).join('')}</ol>`;
    } else {
      const quota = { works: 3, passages: 2, annotations: 2, memories: 1, chapters: 1, discoveries: 2 }, MAX = 10;
      const take = {}; let n = 0;
      KINDS.forEach((k) => { take[k] = Math.min(quota[k], r[k].length); n += take[k]; });
      let grew = true; while (n < MAX && grew) { grew = false; KINDS.forEach((k) => { if (n < MAX && take[k] < r[k].length) { take[k]++; n++; grew = true; } }); }
      const total = KINDS.reduce((s, k) => s + r[k].length, 0);
      const rows = []; KINDS.forEach((k) => r[k].slice(0, take[k]).forEach((o) => rows.push(row(k, o))));
      h = `<p class="plate-no">What answers</p><p class="readout">${total ? `${n} OF ${total} · ROMAN: BOOKS · <span class="c-ines">RED: HERS</span> · HATCHED: THEIRS` : 'NOTHING STANDS UNDER BOTH'}</p><ol>${rows.join('') || '<li class="none hers"><i>The cell is empty. That is a finding too.</i></li>'}</ol>`;
    }
    answers.innerHTML = h;
  }
  const STAT = { reading: 'Reading', rereading: 'Rereading', finished: 'Finished', abandoned: 'Put down', reference: 'Kept for reference' };
  function drawCard() {
    const w = A.get(S.sel); if (!w) { card.innerHTML = ''; return; }
    const ord = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'][w.timesRead + (w.status === 'rereading' ? 0 : 0)] || '';
    const ms = w.motifs.map((id) => `<button data-act="motif" data-m="${id}" class="${id === S.ma || id === S.mb ? 'on' : ''}">${PE.esc(A.get(id).name)}</button>`).join(' · ');
    const t = w.anchorTexts.length ? A.get(w.anchorTexts[0]) : null;
    const pct = Math.round(w.progress * 100);
    card.innerHTML = `<p class="plate-no">Acquired ${PE.date(w.acquired)} · ${PE.esc(w.kind)}</p>
      <h2>${PE.esc(w.title)}</h2>
      <p class="by">${PE.esc(w.author)} · ${PE.esc(w.yearLabel)}${w.translator ? ` · tr. ${PE.esc(w.translator)}` : ''}</p>
      ${w.note ? `<p class="note">${PE.md(w.note)}</p>` : ''}
      <p class="ed mono">${PE.esc(w.edition)}<br>${w.pages} pp · ${w.heightMm} × ${w.spineMm} mm · ${STAT[w.status].toUpperCase()}${w.status === 'reading' || w.status === 'rereading' ? ' ' + pct + '%' : ''}${w.timesRead > 1 ? ' · READ ' + w.timesRead + '×' : ''} · <span class="c-ines">${w.annotationCount} NOTES</span></p>
      <p class="ms sc">${ms}</p>
      <p class="act">${t ? `<button data-act="open"><span class="mono">↵</span> Open <i>${PE.esc(t.title)}</i></button>` : `<button data-act="pin"><span class="mono">↵</span> ${plural(w.passages.length, 'passage', 'passages')} kept from it</button>`}</p>`;
  }
  function select(id, quiet) {
    if (!byId[id]) return;
    if (S.sel !== id || quiet) { gBooks.querySelectorAll('.bk.sel').forEach((n) => n.classList.remove('sel')); S.sel = id; byId[id].g.classList.add('sel'); drawCard(); }
  }
  function pin(id) { S.pin = id; drawAnswers(); }
  function mark() {
    if (!frame) return;
    host.dataset.tier = S.tier;
    labels.a.forEach((l) => l.t.classList.toggle('on', l.i === S.a)); labels.b.forEach((l) => l.t.classList.toggle('on', l.i === S.b));
  }

  /* the first transition: a spine is drawn off the tier, squared up, and becomes the leaf */
  async function openBook(id) {
    const b = byId[id], w = b.w;
    if (!w.anchorTexts.length) { pin(id); return; }
    const r = b.g.querySelector('.bk-o').getBoundingClientRect();
    const fs = PE.fs || 1, wd = b.wd * fs, ht = b.ht * fs;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const going = PE.go('reader/' + w.anchorTexts[0], { flat: true });
    PE.fly({ from: { left: cx - wd / 2, top: cy - ht / 2, width: wd, height: ht }, rot0: b.ang + 90, rot: 0, cls: 'fly-spine', ms: 760, geom: true,
      to: () => { const c = document.querySelector('#p-reader .sheet .col'); if (!c) return null; const q = c.getBoundingClientRect(); return { left: q.left - 30, top: 0, width: q.width + 60, height: innerHeight }; } });
    await going;
  }

  PE.plates.library = {
    mount(el) { build(el); },
    enter(args) {
      S.quiet = true;
      let a = S.a, b = S.b, sel = null;
      (args || []).forEach((id, k) => {
        const t = A.typeOf(id);
        if (t === 'motif') { const i = motifs.findIndex((m) => m.id === id); if (k === 0) { a = i; b = ANY; } else b = i; }
        if (t === 'work') sel = id;
      });
      if (sel) { S.sel = sel; S.tier = 0; const w = A.get(sel); if (!w.motifs.includes(motifs[a] && motifs[a].id)) { a = motifs.findIndex((m) => m.id === w.motifs[0]); b = ANY; } }
      S.a = a; S.b = b; rotA.jump(a); rotB.jump(b); turn('a', a); turn('b', b);
      query(); if (sel) select(sel, true);
      S.quiet = false;
      PE.legend.local('<b>← →</b> turn the ring in hand · <b>↑ ↓</b> change hands: tier, outer ring, inner ring · <b>↵</b> open · <b>0</b> both rings to <i>any</i>');
    },
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k === 'ArrowUp') { S.tier = Math.max(0, S.tier - 1); mark(); return true; }
      if (k === 'ArrowDown') { S.tier = Math.min(2, S.tier + 1); mark(); return true; }
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        const n = k === 'ArrowRight' ? 1 : -1;
        if (S.tier === 0) { const L = S.match.length ? S.match : books.map((b) => b.w.id); const i = L.indexOf(S.sel); select(L[(i + n + L.length) % L.length]); }
        else (S.tier === 1 ? rotA : rotB).step(e.shiftKey ? n * 5 : n);
        return true;
      }
      if (k === 'Tab') { const L = S.match.length ? S.match : books.map((b) => b.w.id); const i = L.indexOf(S.sel); S.tier = 0; select(L[(i + (e.shiftKey ? -1 : 1) + L.length) % L.length]); mark(); return true; }
      if (k === 'Enter') { openBook(S.sel); return true; }
      if (k === '0') { rotA.to(ANY); rotB.to(ANY); return true; }
      if (k === 'Escape' && S.pin) { S.pin = null; drawAnswers(); return true; }
    },
    leave() {},
    resize() {},
  };
})();
