/* Zwischenraum — Tafel B, the library. No sort order: thirteen runs, each a problem, photographed shelf by shelf
   and pinned to one board. A book is always seen between its two good neighbours, and the reason stands in the gap. */
(function () {
  'use strict';
  const Z = window.Z, A = Z.A, h = Z.h, esc = Z.esc, S = Z.shelf;
  /* the folio runs share the middle row, so that the other two can stand closer */
  const ROWS = [['white', 'blank', 'doubt', 'archive'], ['maplie', 'memory', 'light', 'gloss'], ['oblivion', 'salt', 'shore', 'silence', 'names']];
  const rowMm = () => ROWS.map((ids) => Math.max(...ids.flatMap((id) => S.runs.find((r) => r.id === id).works.map((w) => w.spineMm ? w.heightMm : 64))));
  const STATUS = { rereading: 'being reread', finished: 'read', reading: 'being read', abandoned: 'abandoned: shelved fore-edge out', reference: 'for reference' };

  Z.views.library = (view, r) => {
    let sel = A.get(r.arg) && A.typeOf(r.arg) === 'work' ? r.arg : 'w-moby-dick';
    const root = h('.lib'), wrap = h('.boardwrap'), board = h('.board.cloth-bg'), nb = h('.notebook'), foot = h('.states.libfoot');
    wrap.append(board, h('.batten.t'), h('.batten.b')); root.append(wrap, foot, nb); view.append(root);
    const runEls = {}; let k = 0.7, query = '', finding = false;

    /* --- one run: a photograph of a stretch of shelf, matted, with its heading typed beneath --- */
    function buildRun(run) {
      const sp = Z.plates.spines(run.works, { k, pad: 6, top: 10, shelf: 5 });
      const el = runEls[run.id] || h('figure.print.matted.run', { data: { run: run.id } });
      el.innerHTML = ''; el.style.width = (sp.w + 10) + 'px';
      const sheet = h('.sheet', { style: { width: sp.w + 'px', height: sp.h + 'px' } }, sp.canvas);
      sp.rects.forEach((R) => { const w = A.get(R.id); sheet.append(h('a.sp', { data: { id: R.id }, title: `${w.short} · ${w.author}`, style: { left: R.x + 'px', top: '0', width: R.w + 'px', height: sp.h + 'px', '--top': R.y + 'px' } })); });
      el.append(sheet, h('.pinhead.p1'), h('.numslip', String(run.n)), h('figcaption.typed', run.head)); if (sp.w > 150) el.append(h('.pinhead.p2'));
      el.classList.toggle('two', sp.w > 150);
      el._h = sp.h + 10; el._w = sp.w + 10; runEls[run.id] = el; return el;
    }
    /* --- her own three: bundles of leaves, bare, lying edge-on --- */
    function bundle(ms) {
      const n = ms.chapters.length, el = h('a.bundle', { href: '#studio/' + (ms.chapters.find((c) => c.text) || ms.chapters[0]).id, title: `${ms.title} · ${ms.status}` });
      const stack = h('.stack', { style: { height: Math.round(n * 2.3 + 8) + 'px' } }); ms.chapters.forEach((c) => stack.append(h('i.' + (c.text ? 'full' : 'thin') + '.st-' + String(c.status).split(' ')[0])));
      el.append(stack, h('.tape'), h('span.typed', ms.title), h('span.furn', `${n} chapters · ${Math.round(ms.words / 1000)}k words`));
      return el;
    }

    function lay() {
      const W = view.clientWidth, H = view.clientHeight, nbw = Z.clamp(W * 0.235, 330, 400), left = 34, top = 30, stripH = 92;
      const bw = Math.min(W - nbw - left - 56, (H - top - stripH - 14) * 4 / 3), bh = bw * 0.75;
      wrap.style.cssText = `left:${left}px;top:${top}px;width:${bw}px;height:${bh}px`;
      foot.style.cssText = `left:${left}px;top:${top + bh + 16}px;width:${bw}px`;
      nb.style.cssText = `left:${left + bw + 40}px;top:${top - 6}px;width:${W - left - bw - 40 - 26}px;height:${H - top}px`;
      const capH = 54, nk = Math.round(Math.min(bw / 1117 * 0.74, (bh - capH * 3 - 3 * 33 - 40) / rowMm().reduce((a, b) => a + b, 0)) * 100) / 100; const rebuild = nk !== k || !board.childElementCount; k = nk;
      if (rebuild) { board.innerHTML = ''; S.runs.forEach((run) => board.append(buildRun(run))); const ms = h('.bundles', h('span.furn', 'Hers. Unbound.'), A.manuscripts.map(bundle)); board.append(ms); runEls._ms = ms; }
      const rows = ROWS.map((ids) => ids.map((id) => runEls[id])), rowH = rows.map((els) => Math.max(...els.map((e) => e._h)));
      const free = bh - rowH.reduce((a, b) => a + b, 0) - capH * 3, vgap = Math.max(4, free / 3.3); let y = vgap * 0.75;
      rows.forEach((els, ri) => {
        const tot = els.reduce((a, e) => a + e._w, 0), slack = bw - 80 - tot - (ri === 0 ? 290 : 0), gap = Z.clamp(slack / Math.max(1, els.length - (ri === 0 ? 0 : 1)), 22, [70, 58, 44][ri]);
        let x = 40 + (ri === 1 ? 64 : ri === 2 ? 14 : 0);
        els.forEach((e, i) => { e.style.left = x + 'px'; e.style.top = (y + rowH[ri] - e._h) + 'px'; x += e._w + gap; Z.$('figcaption', e).style.width = Math.min(270, i === els.length - 1 && ri ? 230 : e._w + gap - 34) + 'px'; });
        if (ri === 0) { const m = runEls._ms; m.style.left = Math.min(x + 30, bw - 290) + 'px'; m.style.top = (y + rowH[0] - m.offsetHeight) + 'px'; }
        y += rowH[ri] + capH + vgap;
      });
      mark();
    }

    /* --- choosing --- */
    const spEl = (id) => Z.$(`.sp[data-id="${id}"]`, board);
    function mark() {
      Z.$$('.sp', board).forEach((a) => { const w = A.get(a.dataset.id); a.classList.toggle('sel', a.dataset.id === sel); a.classList.toggle('dim', !!query && !match(w)); });
      Z.$$('.run', board).forEach((e) => e.classList.toggle('has', S.pos[sel] && e.dataset.run === S.pos[sel].run.id));
    }
    const match = (w) => { const q = query.toLowerCase(); return [w.title, w.author, w.kind, w.yearLabel].concat(w.subjects, w.motifs.map((m) => (A.get(m) || {}).name)).join(' ').toLowerCase().includes(q); };
    function select(id, quiet) { sel = id; mark(); drawNotebook(); drawFoot(); if (!quiet) history.replaceState(null, '', '#library/' + id); const w = A.get(id); Z.setRebate(`Tafel <b>B</b> · the library · run <b>${S.pos[id].run.n}</b> · ${esc(w.short)} · ${esc(w.author)}`); }

    function flankPrint(w, cls) {
      if (!w) return h('.flank-end.furn', 'the run ends');
      const sp = Z.plates.spines([w], { k: 1.3, pad: 5, top: 8, shelf: 5, vig: 0.22 });
      const el = h('a.print.matted.flk' + (cls || ''), { title: w.title, style: { width: (sp.w + 10) + 'px' } }, h('.sheet', { style: { width: sp.w + 'px', height: sp.h + 'px' } }, sp.canvas), h('.pinhead.p1'));
      if (cls !== '.me') el.addEventListener('click', () => select(w.id)); else el.addEventListener('click', () => open());
      return el;
    }
    function drawNotebook() {
      const w = A.get(sel), nbr = S.neighbours(sel), p = S.pos[sel];
      nb.innerHTML = '';
      nb.append(h('.tnum.tletter', h('span.furn', 'Tafel'), h('span.num', 'B'), h('span.furn.sub', { html: `the library<br>${A.works.length} volumes · ${S.runs.length} runs<br>no order but neighbourhood` })));
      /* the book between its two good neighbours; the reason stands in the gap */
      const fl = h('.flank');
      fl.append(flankPrint(nbr.left), h('.why', nbr.left ? h('span.chalk', nbr.reasonL) : null), flankPrint(w, '.me'), h('.why', nbr.right ? h('span.chalk', nbr.reasonR) : null), flankPrint(nbr.right));
      nb.append(fl);
      nb.append(h('.wtitle', h('h2', w.title), h('p.furn', `${w.author} · ${w.yearLabel}${w.translator ? ' · tr. ' + w.translator : ''}`), h('p.typed', w.edition)));
      if (w.note) nb.append(h('.verdict.note', h('.pinhead'), h('p', w.note)));
      nb.append(h('p.typed.reg', { html: `acquired ${Z.rdate(w.acquired)} · ${STATUS[w.status] || w.status}${w.timesRead > 1 ? ' · read ' + w.timesRead + ' times' : ''}<br>${w.annotationCount} notes of hers in it${w.lastOpened ? ' · last opened ' + Z.rdate(w.lastOpened) : ''}<br>run ${p.run.n}, place ${p.i + 1} of ${p.run.works.length}` }));
      if (w.passages.length && !w.anchorTexts.length) nb.append(h('.nbs', w.passages.slice(0, 3).map((p) => { const m = Z.mini(p.id, p.loc); m.addEventListener('click', () => Z.go('reader/' + p.id)); return m; })));
      const keys = h('.fkeys');
      keys.innerHTML = (w.anchorTexts.length ? '<button data-k="open"><kbd>⏎</kbd>lay it on the table</button>' : `<button data-k="open"><kbd>⏎</kbd>${w.passages.length ? 'lay the ' + w.passages.length + ' copied-out passage' + (w.passages.length > 1 ? 's' : '') + ' on the table' : 'look at it on the table'}</button>`) + '<button data-k="l"><kbd>←</kbd><kbd>→</kbd>along the shelf</button><button data-k="m"><kbd>⇧</kbd><kbd>→</kbd>reshelve</button><button data-k="find"><kbd>/</kbd>find</button>';
      keys.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; if (b.dataset.k === 'open') open(); if (b.dataset.k === 'find') find(true); if (b.dataset.k === 'l') step(1); if (b.dataset.k === 'm') reshelve(1); });
      nb.append(keys);
    }
    function drawFoot() {
      const p = S.pos[sel];
      foot.innerHTML = '';
      foot.append(h('.furn.lab', { html: `Run<br><b>${p.run.n}</b> of ${S.runs.length}` }));
      foot.append(h('.bing.own', h('.pinhead'), h('span.d', `Heading · run ${p.run.n} · I.V.`), h('p', p.run.head)));
      const f = h('.findbox' + (finding || query ? '.on' : ''), h('span.furn', 'Find'), h('span.q.typed', { contenteditable: 'true', spellcheck: 'false', data: { ph: 'a title, an author, a motif' } }, query), h('span.furn.n', query ? `${A.works.filter(match).length} stand out` : ''));
      foot.append(f);
      const q = Z.$('.q', f);
      q.addEventListener('input', () => { query = q.textContent.trim(); mark(); Z.$('.n', f).textContent = query ? `${A.works.filter(match).length} stand out` : ''; });
      q.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); const m = A.works.filter(match); finding = false; q.blur(); if (query && m.length) select(m.find((w) => w.id === sel) ? sel : m.sort((a, b) => b.annotationCount - a.annotationCount)[0].id); } if (e.key === 'Escape') { e.preventDefault(); query = ''; finding = false; q.blur(); mark(); drawFoot(); } });
      q.addEventListener('focus', () => { finding = true; f.classList.add('on'); });
      const last = S.log[S.log.length - 1];
      foot.append(h('.furn.hint', { html: last ? `reshelved ${Z.rdate(last.date)}: ${esc(A.get(last.work).short)} · the old place is kept in the log` : 'slips standing out of a book are her notes in it · shelved fore-edge out: abandoned · a box: scans · no call numbers' }));
    }
    function find(on) { finding = on; drawFoot(); const q = Z.$('.findbox .q', foot); q.focus(); }
    function step(d) { const p = S.pos[sel], ws = p.run.works; let w = ws[p.i + d]; if (!w) { const order = ROWS.flat(), ri = order.indexOf(p.run.id), nr = S.runs.find((x) => x.id === order[(ri + d + order.length) % order.length]); w = d > 0 ? nr.works[0] : nr.works[nr.works.length - 1]; } select(w.id); }
    function row(d) { const p = S.pos[sel], ri = ROWS.findIndex((x) => x.includes(p.run.id)), to = ROWS[ri + d]; if (!to) return; const a = spEl(sel).getBoundingClientRect(), cx = a.left + a.width / 2; let best = null, bd = 1e9; to.forEach((id) => Z.$$('.sp', runEls[id]).forEach((e) => { const b = e.getBoundingClientRect(), dd = Math.abs(b.left + b.width / 2 - cx); if (dd < bd) { bd = dd; best = e.dataset.id; } })); if (best) select(best); }
    function reshelve(d) { const p = S.pos[sel], to = p.i + d; if (to < 0 || to >= p.run.works.length) return; S.move(sel, p.run.id, to); buildRun(p.run); lay(); select(sel); const e = runEls[p.run.id]; e.classList.add('developing'); setTimeout(() => e.classList.remove('developing'), 800); }
    function open() {
      const w = A.get(sel);
      const me = Z.$('.flk.me', nb) || spEl(sel), b = me.getBoundingClientRect();
      Z.carry = { spine: sel, rect: { left: b.left, top: b.top, width: b.width, height: b.height }, html: '<div class="carry-spine"></div>', t: performance.now() };
      Z.go('reader/' + (w.anchorTexts[0] || w.id));
    }
    board.addEventListener('click', (ev) => { const a = ev.target.closest('.sp'); if (a) select(a.dataset.id); });
    board.addEventListener('dblclick', (ev) => { const a = ev.target.closest('.sp'); if (a) { select(a.dataset.id); open(); } });
    board.addEventListener('pointerover', (ev) => { const a = ev.target.closest('.sp'); if (a) { const w = A.get(a.dataset.id); Z.setRebate(`Tafel <b>B</b> · run <b>${S.pos[w.id].run.n}</b> · ${esc(w.short)} · ${esc(w.author)} · ${esc(w.yearLabel)}`); } });

    const keys = (ev) => {
      if (Z.typing(ev) || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const key = ev.key;
      if (key === '/') { find(true); return true; }
      if (key === 'ArrowRight' || key === 'ArrowLeft') { const d = key === 'ArrowRight' ? 1 : -1; ev.shiftKey ? reshelve(d) : step(d); return true; }
      if (key === 'ArrowDown') { row(1); return true; } if (key === 'ArrowUp') { row(-1); return true; }
      if (key === 'Enter') { open(); return true; }
      if (key === 'Escape' && query) { query = ''; mark(); drawFoot(); return true; }
      return false;
    };
    Z.keys.push(keys);
    lay(); select(sel, true);
    Z.$$('.run, .bundles', board).forEach((e, i) => { e.classList.add('developing'); e.style.animationDelay = (i * 40) + 'ms'; });
    const onR = () => lay(); window.addEventListener('resize', onR);
    return { unmount() { Z.keys = Z.keys.filter((x) => x !== keys); window.removeEventListener('resize', onR); } };
  };
})();
