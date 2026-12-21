/* Mordant — library.js
   The bed. Eighty-nine spines standing in the ground in the order they were planted. What grows
   out of a book is what she has done to it: height is how much she has marked it, a blossom is a
   whole reading, a shoot is a reading in progress, roots are the places in her memory that lead
   back to it. An unread book is a bare spine.
*/
(function () {
  const MX = window.MX, A = MX.A, G = MX.Grow, el = MX.el, esc = MX.esc, $ = MX.$, $$ = MX.$$;
  const L = (MX.Library = { sort: 'planted', focus: null });
  const SORTS = { planted: ['planted', (a, b) => a.acquired.localeCompare(b.acquired)], author: ['by author', (a, b) => a.authorSort.localeCompare(b.authorSort)], written: ['written', (a, b) => a.year - b.year], marked: ['most marked', (a, b) => b.annotationCount - a.annotationCount] };
  const NUM = ['never read through', 'read once', 'read twice', 'read three times', 'read four times', 'read five times', 'read six times', 'read seven times'];
  const hex = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
  const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

  function layout() {
    const H = L.el.clientHeight, VW = L.el.clientWidth, s = MX.clamp((H - 560) / 380, 0.86, 1.3), ground = Math.round(H * 0.635), x0 = 150;
    const works = A.works.slice().sort(SORTS[L.sort][1]);
    const blobs = [], strokes = [], rnd = G.rng('bed-' + L.sort); let x = x0; L.items = []; L.spinesEl.innerHTML = '';
    let lastKey = null, lastYrX = -99;
    for (const w of works) {
      const sw = Math.max(5, w.spineMm * s || 6), sh = w.heightMm * s, c = hex(w.spineColor), flat = w.spineMm === 0;
      const key = L.sort === 'planted' ? w.acquired.slice(0, 4) : L.sort === 'author' ? w.authorSort[0] : L.sort === 'written' ? (w.year < 0 ? 'BC' : w.year < 1500 ? 'before 1500' : Math.floor(w.year / 100) + '00s') : null;
      if (key && key !== lastKey) { if (lastKey !== null) x += 9; if (x - lastYrX > 46) { const y = el('div', 'yr', key); y.style.left = x + 'px'; y.style.top = ground + 26 + 'px'; L.spinesEl.append(y); strokes.push(G.line(x - 1, ground + 4, x - 1, ground + 22, 1.2, 0.5, 'earth')); lastYrX = x; } lastKey = key; }
      const it = { w, x, y: ground - sh, sw, sh, c }; L.items.push(it);
      // spine: key-line in the book's ink, colour laid in afterwards
      if (!flat) blobs.push([x + sw / 2, ground - sh / 2, sw / 2 - 2.2, sh / 2 - 2.5, 5, 0, 1, 'x' + w.spineColor]);
      const j = () => (rnd() - 0.5) * 1.4;
      strokes.push(G.line(x + j(), ground, x + j(), ground - sh, 1.1, 0.9, 'type'), G.line(x + sw + j(), ground, x + sw + j(), ground - sh + j(), 1.1, 0.9, 'type'), G.line(x - 1, ground - sh + j(), x + sw + 1, ground - sh + j(), 1, 0.8, 'type'));
      if (flat) for (let i = 0; i < 4; i++) strokes.push(G.line(x + 1 + i * 1.6, ground, x + 1 + i * 1.6, ground - sh + i * 3, 0.5, 0.5, 'type'));
      const d = el('button', 'spine' + (lum(c) > 0.56 || flat ? ' pale' : ''), sw >= 13 ? `<span style="font-size:${sw >= 20 ? 12.5 : 10.5}px">${esc(w.short)}</span>` : '');
      Object.assign(d.style, { left: x - 1 + 'px', top: ground - sh + 'px', width: sw + 2 + 'px', height: sh + 'px' }); d.dataset.w = w.id; d.setAttribute('aria-label', w.title + ', ' + w.author); L.spinesEl.append(d); it.el = d;
      grow(it, ground, rnd, strokes, blobs);
      x += sw + 3.5;
    }
    L.width = Math.max(VW, x + 220); L.ground = ground;
    // the ground
    const gp = []; for (let gx = 40; gx < L.width - 30; gx += 7) gp.push(gx, ground + 1.5 + Math.sin(gx / 61) * 1.3 + G.n1(gx * 0.05, 3) * 1.6, 1.4 + G.n1(gx * 0.03, 9) * 1.6);
    strokes.push(G.S(new Float32Array(gp), 'earth'));
    L.sheet.style.width = L.width + 'px';
    L.model = { width: L.width, height: H, seed: 5, plates: [], calm: [], blobs, strokes };
    L.paper.o.tile = H; paint();
    benchPlates(); ticket(L.focus || 'w-moby-dick', true);
  }
  function paint() { L.paper.set(L.model); }

  /* what she has done to a book, as a plant */
  function grow(it, ground, rnd, strokes, blobs) {
    const w = it.w, n = w.annotationCount; if (!n) return;
    const top = it.y, cx = it.x + it.sw * (0.35 + rnd() * 0.3), hgt = 24 * Math.log2(1 + n) * (0.85 + rnd() * 0.3), ref = w.status === 'reference', broke = w.status === 'abandoned';
    const pts = []; let x = cx, y = top, ang = -Math.PI / 2 + (rnd() - 0.5) * 0.3; const sd = rnd() * 100, steps = Math.round(hgt / 3), w0 = 1.6 + Math.min(2.6, n / 70);
    const nodes = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (broke && t > 0.62) ang += 0.19; else ang += (G.n1(i * 0.09, sd) - 0.5) * (ref ? 0.03 : 0.11) + (-Math.PI / 2 - ang) * 0.02;
      x += Math.cos(ang) * 3; y += Math.sin(ang) * 3; pts.push(x, y, w0 * (1 - t * 0.72) + 0.5); nodes.push([x, y, ang]);
    }
    strokes.push(G.S(new Float32Array(pts), 'earth'));
    const leaves = Math.min(9, Math.max(1, Math.round(n / 16))), reads = Math.min(7, w.timesRead);
    for (let i = 0; i < leaves; i++) { const k = Math.floor((0.12 + 0.7 * (i + rnd() * 0.6) / leaves) * steps), nd = nodes[Math.min(steps, k)], side = i % 2 ? 1 : -1; const lf = G.leaf(rnd, nd[0], nd[1], nd[2] + side * (0.8 + rnd() * 0.5), 11 + rnd() * 9 + Math.min(8, n / 30), { pig: 'abcd'[Math.min(3, Math.floor((i / leaves) * Math.max(1, Math.min(4, w.timesRead))))], w: 1.05 }); strokes.push(...lf.strokes); blobs.push(...lf.blobs); }
    // one blossom per whole reading
    const tip = nodes[steps];
    for (let i = 0; i < reads; i++) {
      const a0 = tip[2] + (i - (reads - 1) / 2) * (reads > 4 ? 0.5 : 0.72), len = 20 + rnd() * 22 + (i % 2) * 10;
      const td = G.tendril(rnd, tip[0], tip[1], a0, len, { w0: 1.3, w1: 0.5, wander: 0.05, curl: 0.5, curlAt: 0.45, dir: i % 2 ? 1 : -1 }); strokes.push(td.stroke);
      blobs.push([td.x, td.y, 2, 2, 8 + rnd() * 5, 0, 1, 'abcd'[i % 4] + '+']);
    }
    if (w.status === 'reading' || w.status === 'rereading') { const nd = nodes[Math.floor(steps * 0.5)], td = G.tendril(rnd, nd[0], nd[1], nd[2] + (rnd() < 0.5 ? 0.7 : -0.7), 30 + rnd() * 16, { w0: 1.2, w1: 0.4, curl: 0.03, wander: 0.06 }); strokes.push(td.stroke); const lf = G.leaf(rnd, td.x, td.y, td.ang, 10, { pig: 'e', w: 0.9 }); strokes.push(...lf.strokes); blobs.push([td.x + 3, td.y - 2, 1, 1, 7, 0, 1, 'e']); }
    // roots: how far into her memory the book goes
    const back = A.backlinks(w.id).filter((b) => /^h-/.test(b.from)).length + (w.anchorTexts || []).reduce((s2, t) => s2 + A.backlinks(t).length, 0);
    if (back) G.root(rnd, it.x + it.sw / 2, ground + 2, Math.PI / 2 + (rnd() - 0.5) * 0.5, 10 + Math.min(46, back * 7), 1.4, back > 3 ? 2 : 1, 'earth', strokes);
  }

  /* her own three, still copper */
  function benchPlates() {
    const host = L.bench; host.innerHTML = '<div class="bl">on the bench, unprinted</div>';
    for (const m of A.manuscripts) {
      const done = m.words / m.targetWords, ticks = m.chapters.map((c) => `<i class="st-${c.status}" style="flex:${Math.max(300, c.words)}"></i>`).join('');
      const b = el('button', 'copper', `<b>${esc(m.title)}</b><span>${m.kind === 'essays' ? m.chapters.length + ' essays' : m.chapters.length + ' chapters'} · ${m.words.toLocaleString()} of ${m.targetWords.toLocaleString()} words</span><div class="tk">${ticks}</div><em>${esc(m.repo.recentCommits[0].message)}</em>`);
      b.dataset.ms = m.id; host.append(b);
    }
  }

  function ticket(id, quiet) {
    const w = A.get(id); if (!w) return; L.focus = id;
    $$('.spine.on', L.spinesEl).forEach((s) => s.classList.remove('on'));
    const it = L.items.find((i) => i.w.id === id); if (it) { it.el.classList.add('on'); if (!quiet) { const sc = L.scroller, r = it.x - sc.scrollLeft; if (r < 130 || r > sc.clientWidth - 140) sc.scrollTo({ left: it.x - sc.clientWidth / 2, behavior: 'smooth' }); } }
    const p = w.passages && w.passages[0], open = w.anchorTexts && w.anchorTexts.length;
    L.ticket.innerHTML = `
      <div class="tw book"><div class="ta">${esc(w.author)}${w.translator ? ' · tr. ' + esc(w.translator) : ''}</div><h2>${esc(w.title)}</h2>
        <div class="te">${esc(w.yearLabel)} · ${esc(w.kind)} · ${esc(w.edition)}${w.pages ? ', ' + w.pages + ' pp.' : ''}</div>
        ${p ? `<div class="tp">${esc(p.text.replace(/\n/g, ' / ').slice(0, 250))}${p.text.length > 250 ? '…' : ''} <span>${esc(p.loc || '')}</span></div>` : ''}</div>
      <div class="th relief"><div class="tn">${MX.md(w.note)}</div>
        <div class="ts">planted ${MX.date(w.acquired)} · ${NUM[Math.min(7, w.timesRead)]}${w.status === 'rereading' || w.status === 'reading' ? ', ' + w.status + ' now' : w.status === 'abandoned' ? ', abandoned' : w.status === 'reference' ? ', kept for reference' : ''} · ${w.annotationCount} marks · last opened ${MX.date(w.lastOpened)}</div>
        <div class="to">${open ? `<a data-openw="${w.id}">open the impression <kbd>↵</kbd></a>` : `<span>${w.quotable ? 'quoted in the archive; not on the bench in full' : 'in copyright: her notes only'}</span>`}<a data-graph="${w.id}">find it in the plant</a></div></div>`;
  }

  function openWork(id) {
    const w = A.get(id), it = L.items.find((i) => i.w.id === id); if (!w || !w.anchorTexts || !w.anchorTexts.length) return;
    // the spine's colour floods out to become the plate
    // the book opens on its endpaper: a marbled sheet, seeded by the work, in its binding and her pigments, out of the spine you touched
    const r = it.el.getBoundingClientRect();
    MX.thresholdNext = { kind: 'marble', to: 'plate', seed: w.id, colors: [w.spineColor], pig: ['a', 'b', 'd'], origin: [r.left + r.width / 2, r.top + r.height * 0.6] };
    MX.go('reader', w.anchorTexts[0]);
  }

  L.init = function (root) {
    L.el = root;
    root.innerHTML = `<div class="l-scroller" tabindex="-1"><div class="l-sheet"><div class="l-spines"></div></div></div>
      <header class="l-head"><h1>The bed</h1><p>Eighty-nine books, standing where they were planted. What grows from a spine is what she has done to it.</p><nav class="l-sort"></nav></header>
      <div class="l-key"><span><i class="k1"></i>a mark</span><span><i class="k2"></i>a whole reading</span><span><i class="k3"></i>being read</span><span><i class="k4"></i>led back to from her memory</span></div>
      <div class="l-ticket"></div><div class="l-bench"></div>`;
    L.scroller = $('.l-scroller', root); L.sheet = $('.l-sheet', root); L.spinesEl = $('.l-spines', root); L.ticket = $('.l-ticket', root); L.bench = $('.l-bench', root);
    L.paper = new MX.Paper(L.sheet, { root: L.scroller, tile: 4000 });
    $('.l-sort', root).innerHTML = Object.keys(SORTS).map((k, i) => `<button data-sort="${k}">${SORTS[k][0]} <kbd>${i + 1}</kbd></button>`).join('');
    L.scroller.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { L.scroller.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    root.addEventListener('mouseover', (e) => { const s = e.target.closest('.spine'); if (s) ticket(s.dataset.w, true); });
    root.addEventListener('focusin', (e) => { const s = e.target.closest('.spine'); if (s) ticket(s.dataset.w, true); });   // the ticket follows the keyboard too
    root.addEventListener('click', (e) => {
      const s = e.target.closest('.spine'); if (s) { ticket(s.dataset.w, true); return openWork(s.dataset.w); }
      const so = e.target.closest('[data-sort]'); if (so) return setSort(so.dataset.sort);
      const ow = e.target.closest('[data-openw]'); if (ow) return openWork(ow.dataset.openw);
      const gr = e.target.closest('[data-graph]'); if (gr) return MX.go('graph', gr.dataset.graph);
      const ms = e.target.closest('[data-ms]'); if (ms) return MX.go('studio', ms.dataset.ms);
    });
  };
  function setSort(k) { L.sort = k; $$('.l-sort button', L.el).forEach((b) => b.classList.toggle('on', b.dataset.sort === k)); layout(); L.scroller.scrollLeft = 0; }
  L.enter = function (param) { if (!L.model) { $$('.l-sort button', L.el).forEach((b) => b.classList.toggle('on', b.dataset.sort === L.sort)); layout(); } if (param && A.get(param)) ticket(param); setTimeout(() => L.scroller.focus({ preventScroll: true }), 50); };
  L.retheme = function () { if (L.model) L.paper.repaint(); };
  L.resize = function () { if (L.model) layout(); };
  L.key = function (e, typing) {
    if (typing) return false; const i = L.items.findIndex((x) => x.w.id === L.focus);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { if (e.altKey) return false; e.preventDefault(); const n = L.items[MX.clamp(i + (e.key === 'ArrowRight' ? 1 : -1), 0, L.items.length - 1)]; ticket(n.w.id); return true; }
    if (e.key === 'Enter') { const f = document.activeElement && document.activeElement.closest && document.activeElement.closest('.spine'); openWork(f ? f.dataset.w : L.focus); return true; }
    if ('1234'.includes(e.key)) { setSort(Object.keys(SORTS)[+e.key - 1]); return true; }
    return false;
  };
  MX.register('library', L);
})();
