// library.js — the shelf is one picture. Every spine is a window on the same coast, printed at the
// resolution she has read that book to. Sorting moves the books; the picture stays where it is.
(function () {
  'use strict';
  const A = PP.A, h = PP.h, esc = PP.esc;
  const L = (PP.surfaces.library = {});
  let st = null;

  const SORTS = {
    acquired: { key: 'a', label: 'ACQUIRED', say: 'IN THE ORDER THEY CAME INTO THE HOUSE', fn: (a, b) => (a.acquired < b.acquired ? -1 : a.acquired > b.acquired ? 1 : 0) },
    author: { key: 'u', label: 'AUTHOR', say: 'BY AUTHOR', fn: (a, b) => a.authorSort.localeCompare(b.authorSort) },
    written: { key: 'w', label: 'WRITTEN', say: 'IN THE ORDER THEY WERE WRITTEN, 700 BC TO 2020', fn: (a, b) => a.year - b.year },
    known: { key: 'k', label: 'KNOWN', say: 'BY HOW WELL SHE KNOWS THEM: THE PICTURE RESOLVES FROM THE LEFT', fn: (a, b) => PP.know(b) - PP.know(a) || b.annotationCount - a.annotationCount },
  };
  const isOwn = w => /Varley/.test(w.author || '');

  L.mount = async function (host, arg) {
    st = { host, sort: PP.state.libSort || 'acquired', sel: null, dev: {}, raf: 0 };
    const wrap = h('div', { class: 'lib' });
    const works = A.works.map(w => ({ id: w.id, w, mm: Math.max(5, w.spineMm), hmm: w.heightMm, own: isOwn(w), href: '#reader/' + w.id }));
    const mss = A.manuscripts.map(m => ({ id: m.id, ms: m, mm: Math.max(14, Math.round(m.words / 3300)), hmm: 297, own: true, href: '#studio/' + (m.chapters.find(c => c.hasFullText) || m.chapters[0]).id }));
    st.books = works; st.mss = mss;
    const tot = works.reduce((s, b) => s + b.mm, 0);
    const res = works.reduce((s, b) => s + PP.know(b.w) * b.mm, 0) / tot;
    st.totalMm = tot; st.res = res;

    const head = h('header', { class: 'lib-head' },
      (st.title = h('canvas', { class: 'lib-title' })),
      h('div', { class: 'lib-h bit' }, 'THE PICTURE IS ', h('b', null, Math.round(res * 100) + '%'), ' RESOLVED · THE TITLE TOO'),
      h('div', { class: 'lib-sub bit q' }, `${works.length} BOOKS · ${(tot / 1000).toFixed(2)} M OF SHELF · EVERY SPINE IS A WINDOW ON ONE COAST, PRINTED AT THE CELL SHE HAS READ IT TO`),
      (st.sorts = h('div', { class: 'lib-sorts bit' }, h('span', { class: 'q' }, 'STAND THEM'),
        Object.entries(SORTS).map(([k, s]) => h('button', { class: 'mark', 'data-sort': k, 'data-st': `${s.key.toUpperCase()} · ${s.say} · THE BOOKS MOVE, THE PICTURE DOES NOT`, onclick: () => setSort(k) }, h('kbd', null, s.key.toUpperCase()), s.label)))),
      h('div', { class: 'lib-wedge' }, [1, 2, 3, 4, 6, 8, 12, 16].map(c => h('span', { class: 'bit q' }, h('canvas', { 'data-cell': String(c) }), String(c))),
        h('span', { class: 'bit q wl' }, 'CELL')));
    const cv = (st.cv = h('canvas', { class: 'lib-cv' }));
    const cap = (st.cap = h('div', { class: 'lib-cap' }));
    wrap.append(head, cv, cap);
    host.append(wrap);

    order(false);
    const first = arg && works.concat(mss).find(b => b.id === arg);
    st.sel = first || works.slice().sort((a, b) => (a.w.lastOpened < b.w.lastOpened ? 1 : -1))[0];
    geometry(); draw(); caption(); wedge(); title();
    PP.coords('THE SHELF · ← → ALONG IT · ENTER OPENS · A U W K RE-STAND THE BOOKS');

    cv.addEventListener('mousemove', e => { const b = hit(e); cv.style.cursor = b ? 'pointer' : ''; if (b && b !== st.sel) select(b); });
    cv.addEventListener('click', e => { const b = hit(e); if (b) open(b); });
    st.ro = new ResizeObserver(() => { if (st) { geometry(); draw(); wedge(); } });
    st.ro.observe(host);
  };
  L.unmount = function () { if (st && st.ro) st.ro.disconnect(); st = null; };
  L.onTheme = function () { if (st) { draw(); wedge(); title(); } };
  // the shelf's name, printed at the cell of the whole shelf: as resolved as the picture is
  function title() {
    const cell = [1, 2, 3, 4, 6, 8, 12, 16][Math.round((1 - st.res) * 7)];
    SCR.letter(st.title, 'Library', { px: Math.min(150, st.host.clientHeight * 0.13), cell: Math.max(2, cell - 1), ink: PLATES.ink('--h'), weight: 680, font: 'Newsreader' });
  }
  L.update = function (arg) { const b = st.books.concat(st.mss).find(x => x.id === arg); if (b) select(b); };

  function order(animate) {
    const s = SORTS[st.sort];
    st.books.sort((a, b) => s.fn(a.w, b.w) || (a.w.acquired < b.w.acquired ? -1 : 1));
    st.seq = st.books.concat(st.mss);
    st.sorts.querySelectorAll('.mark').forEach(m => m.classList.toggle('on', m.dataset.sort === st.sort));
  }

  // where everything stands, in css px, snapped to device pixels
  function geometry() {
    const W = st.host.clientWidth - 56, H = st.host.clientHeight, top = 132, capH = 172;
    const Hs = Math.max(260, H - top - capH), gap = 1, msGap = 22;
    const mm = st.totalMm + st.mss.reduce((s, b) => s + b.mm, 0);
    const sx = (W - (st.seq.length - 1) * gap - msGap) / mm, sy = Hs / 340;
    let x = 0;
    st.seq.forEach(b => {
      if (b.ms && b === st.mss[0]) x += msGap;
      const w = Math.max(3, Math.round(b.mm * sx));
      b.tx = x; b.pw = w; b.ph = Math.round(b.hmm * sy);
      if (b.x == null) b.x = x;
      x += w + gap;
    });
    // rounding leaves a little slack; spread it so the shelf ends flush
    const slack = W - (x - gap);
    if (Math.abs(slack) > 0) st.seq.forEach((b, i) => { b.tx += Math.round(slack * i / (st.seq.length - 1)); if (!st.moving) b.x = b.tx; });
    st.W = W; st.Hs = Hs; st.top = top;
    st.cv.style.left = '28px'; st.cv.style.top = top + 'px';
    PLATES.size(st.cv, W, Hs + 22);
    st.cap.style.top = top + Hs + 26 + 'px';
  }

  function draw() {
    if (!st) return;
    const { W, Hs } = st, aw = W / Hs, night = PP.state.theme === 'night';
    // the picture is resolved by her reading, so it is printed in her ink
    const kInk = PLATES.ink('--h'), hb = PLATES.ink('--hb');
    const plates = st.seq.map(b => {
      const cell = b.own ? 1 : (st.dev[b.id] || PP.cellOf(b.w));
      const rows = Math.ceil(b.ph / cell) * cell, cols = Math.ceil(b.pw / cell) * cell;
      const x = Math.round(b.x), y0 = Hs - b.ph, ya = Hs - rows;
      return { rect: [x, y0, b.pw, b.ph], anchor: [x, ya], anchorSize: [cols, rows],
        world: [x / W * aw, ya / Hs, (x + cols) / W * aw, 1], scene: 'coast', screen: b.own ? 'none' : 'bayer', cell,
        ink: b.own ? hb : kInk, B: [0, 0, 0, 0] };
    });
    PLATES.render(st.cv, plates);
    const g = st.cv.getContext('2d'), dpr = SCR.dpr(), u = SCR.u();
    const R = (x, y, w, hh) => g.fillRect(Math.round(x * dpr), Math.round(y * dpr), Math.max(u, Math.round(w * dpr)), Math.max(u, Math.round(hh * dpr)));
    // the shelf, and under each spine how far she has read it (her mark: solid)
    g.fillStyle = kInk; R(0, Hs + 2, W, 1);
    g.fillStyle = PLATES.ink('--h');
    st.seq.forEach(b => { const p = b.own ? 1 : b.w.progress; R(Math.round(b.x), Hs + 6, Math.max(1, Math.round(b.pw * p)), 2); });
    const s = st.sel;
    if (s) { // crop marks at the selected spine
      g.fillStyle = kInk; const x = Math.round(s.x), y = Hs - s.ph;
      R(x - 1, y - 9, 1, 6); R(x + s.pw, y - 9, 1, 6); R(x - 1, Hs + 12, 1, 8); R(x + s.pw, Hs + 12, 1, 8); R(x - 1, Hs + 19, s.pw + 2, 1);
    }
  }

  function wedge() {
    st.host.querySelectorAll('.lib-wedge canvas').forEach(c => {
      PLATES.plate(c, 32, 16, { scene: 'flat', screen: 'bayer', cell: +c.dataset.cell, A: [0.12, 0.88, 0, 0], ink: PLATES.ink('--h') });
    });
  }

  function hit(e) {
    const r = st.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (y > st.Hs + 22) return null;
    return st.seq.find(b => x >= b.x - 0.5 && x < b.x + b.pw + 0.5) || null;
  }

  // a spine under the pointer develops: its cell halves, twelve times a second, down to one
  async function select(b) {
    const prev = st.sel; st.sel = b;
    if (prev && prev !== b) delete st.dev[prev.id];
    caption();
    if (b.own) { draw(); return; }
    const from = PP.cellOf(b.w), ladder = [16, 12, 8, 6, 4, 3, 2, 1].filter(c => c <= from);
    const my = (st.devRun = {});
    draw();
    for (const c of ladder) {
      if (!st || st.devRun !== my || st.sel !== b) return;
      st.dev[b.id] = c; draw();
      await SCR.wait(1000 / 12);
    }
  }

  function caption() {
    const b = st.sel, cap = st.cap;
    cap.innerHTML = '';
    if (!b) return;
    if (b.ms) {
      const m = b.ms;
      cap.append(
        h('div', { class: 'lc-k' }, h('div', { class: 'lc-t own' }, m.title), h('div', { class: 'lc-a' }, `Ines Varley · ${m.kind} · ${m.status}`)),
        h('div', { class: 'lc-h' }, h('span', { class: 'sc' }, 'her premise'), h('br'), m.premise),
        h('div', { class: 'lc-p bit' }, [`MANUSCRIPT · ${m.repo.name.toUpperCase()} · ${m.repo.commits} COMMITS`, `${m.words.toLocaleString('en-GB')} OF ${m.targetWords.toLocaleString('en-GB')} WORDS`, `BEGUN ${PP.bitDate(m.started)} · HEAD ${m.repo.head.toUpperCase()}`, 'CONTINUOUS TONE · NOT SCREENED', 'ENTER OPENS THE STUDIO'].map(x => h('div', null, x))));
      PP.status('');
      return;
    }
    const w = b.w, cell = PP.cellOf(w), k = PP.know(w);
    cap.append(
      h('div', { class: 'lc-k' }, h('div', { class: 'lc-t' + (b.own ? ' own' : '') }, w.title), h('div', { class: 'lc-a' }, `${w.author} · ${w.yearLabel}${w.translator ? ' · tr. ' + w.translator : ''}`),
        h('div', { class: 'lc-e' }, w.edition)),
      h('div', { class: 'lc-h' }, h('span', { class: 'sc' }, 'her shelf note'), h('br'), w.note || '—'),
      h('div', { class: 'lc-p bit' }, [
        b.own ? 'HER OWN BOOK · CONTINUOUS TONE' : `CELL ${cell} · ${Math.round(k * 100)}% RESOLVED`,
        `${Math.round(w.progress * 100)}% READ${w.timesRead > 1 ? ' · ×' + w.timesRead : ''} · ${w.status.toUpperCase()}`,
        `${w.annotationCount} MARKS · ${w.pages} PP · ${w.heightMm}×${w.spineMm} MM`,
        `ACQUIRED ${PP.bitDate(w.acquired)}`, `LAST OPENED ${PP.bitDate(w.lastOpened)}`,
        w.anchorTexts.length ? 'TEXT ON FILE · ENTER OPENS IT' : w.passages.length ? `${w.passages.length} EXTRACT${w.passages.length > 1 ? 'S' : ''} COPIED OUT · ENTER` : 'SHELF RECORD ONLY'].map(x => h('div', null, x))));
  }

  async function setSort(k) {
    if (!st || st.sort === k || st.moving) return;
    st.sort = PP.state.libSort = k; st.moving = true;
    st.seq.forEach(b => { b.x0 = b.x; });
    order(); geometry();
    PP.status(`RE-STANDING · ${SORTS[k].say}`, 2600);
    await SCR.steps(8, (i, n) => { if (!st) return; const t = i / n, e = t * t * (3 - 2 * t); st.seq.forEach(b => { b.x = b.x0 + (b.tx - b.x0) * e; }); draw(); });
    if (!st) return;
    st.moving = false; st.seq.forEach(b => { b.x = b.tx; }); draw();
  }

  // opening a book: its spine is carried to where the frontispiece will be, and resolves there
  async function open(b) {
    const r = st.cv.getBoundingClientRect(), dpr = SCR.dpr();
    const from = { left: r.left + b.x, top: r.top + st.Hs - b.ph, width: b.pw, height: b.ph };
    const c = document.createElement('canvas');
    c.width = Math.round(b.pw * dpr); c.height = Math.round(b.ph * dpr);
    c.getContext('2d').drawImage(st.cv, Math.round(b.x * dpr), Math.round((st.Hs - b.ph) * dpr), c.width, c.height, 0, 0, c.width, c.height);
    Object.assign(c.style, { position: 'absolute', left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', imageRendering: 'pixelated' });
    document.getElementById('fly').append(c);
    PP.landing = async () => {
      const target = document.querySelector('.rp-cv, .st-galley');   // the spine becomes the column
      if (!target) { c.remove(); return; }
      const to = target.getBoundingClientRect(), cut0 = PP.flyCut;
      await SCR.steps(6, (i, n) => {
        if (PP.flyCut !== cut0) return false;
        const t = i / n, e = t * t * (3 - 2 * t);
        c.style.left = Math.round(from.left + (to.left - from.left) * e) + 'px'; c.style.top = Math.round(from.top + (to.top - from.top) * e) + 'px';
        c.style.width = Math.round(from.width + (to.width - from.width) * e) + 'px'; c.style.height = Math.round(from.height + (to.height - from.height) * e) + 'px';
      });
      c.remove();
    };
    PP.go(b.href);
  }

  L.keys = function (e, typing) {
    if (!st || typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    const s = Object.entries(SORTS).find(([, v]) => v.key === e.key);
    if (s) { setSort(s[0]); return true; }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'l' || e.key === 'h') {
      const i = st.seq.indexOf(st.sel), n = st.seq[Math.max(0, Math.min(st.seq.length - 1, i + (e.key === 'ArrowRight' || e.key === 'l' ? 1 : -1)))];
      if (n) select(n); return true;
    }
    if (e.key === 'Enter' && st.sel) { open(st.sel); return true; }
    return false;
  };
})();
