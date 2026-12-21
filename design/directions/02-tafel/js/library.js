/* library.js — the Cabinet (×4): every work as a body on one plate, mirrored about the axis; and the single specimen (×10). */
(function () {
  'use strict';
  const H = window.H, A = H.A, M = window.MORPH;

  /* a slip that is not pinned into a leaf column: used on every plate surface */
  H.slipHTML = function (agent, html, o) {
    o = o || {};
    return '<div class="slip st a-' + agent + (o.cls ? ' ' + o.cls : '') + '" data-agent="' + agent + '"' + (o.attrs || '') + '>' + (o.pin === false ? '' : '<i class="pin"></i>') +
      '<div class="slip-h"><span class="sig">' + H.svg(H.sigil(agent, 1), 24, 'small') + '</span><span class="who">' + H.agentName(agent) + '</span>' +
      (o.conf != null ? '<span class="conf lnum">' + (+o.conf).toFixed(2) + '</span>' : '') + (o.date ? '<span class="date">' + H.date(o.date) + '</span>' : '') + '</div>' + html +
      (o.foot ? '<div class="slip-f">' + o.foot + '</div>' : '') + '</div>';
  };
  /* her typed label, anywhere */
  H.labelHTML = function (text, o) {
    o = o || {};
    return '<div class="tl' + (o.cls ? ' ' + o.cls : '') + '"><div class="tl-h">' + (o.key ? '<span class="k">' + o.key + '</span>' : '') + (o.date ? '<span class="date">' + H.date(o.date) + '</span>' : '') + (o.kind ? '<span class="kind">' + o.kind + '</span>' : '') + '</div><div class="tl-t">' + H.md(text) + '</div></div>';
  };

  const SORTS = [
    { id: 'use', name: 'by use', note: 'the most written-in at the axis' },
    { id: 'acquired', name: 'as acquired', note: 'the first book at the axis, the latest at the margin' },
    { id: 'written', name: 'as written', note: 'the oldest text at the axis' },
  ];
  let sort = 'use', sel = null, root = null, layout = null, first = true;
  const ITEMS = A.works.map((w) => ({ id: w.id, w, pages: w.pages || 200 })).concat(A.manuscripts.map((m) => ({ id: m.id, ms: m, pages: m.words / 190 })));
  const nameOf = (it) => it.w ? (it.w.authorSort.split(',')[0] + ', ' + it.w.short.replace(/^.*?, /, (s) => it.w.short.startsWith(it.w.authorSort.split(',')[0]) ? '' : s)) : it.ms.title;
  const yearOf = (it) => it.w ? it.w.yearLabel : 'begun ' + it.ms.started.slice(0, 4);

  function ordered() {
    const key = {
      use: (it) => it.w ? -(it.w.annotationCount * 2 + it.w.timesRead * 30 + (H.daysAgo(it.w.lastOpened) < 30 ? 40 : 0)) : -1e5 + ITEMS.indexOf(it),
      acquired: (it) => +(it.w ? it.w.acquired : it.ms.started).replace(/-/g, ''),
      written: (it) => it.w ? it.w.year : +it.ms.started.slice(0, 4),
    }[sort];
    const L = ITEMS.slice().sort((a, b) => key(a) - key(b) || (a.id < b.id ? -1 : 1));
    if (sort === 'use') { const top = L.find((it) => it.w); L.splice(L.indexOf(top), 1); L.unshift(top); }
    return L;
  }

  function pack(L, W, Hh) {
    const area = W * Hh, base = L.map((it) => 0.62 + 0.52 * Math.sqrt(Math.min(1400, it.pages) / 700) + (it.ms ? 0.5 : 0));
    let s = Math.sqrt(0.6 * area / (Math.PI * base.reduce((a, b) => a + b * b, 0)));
    const ax = W / 2, ay = Hh / 2, step = 7;
    for (let attempt = 0; attempt < 14; attempt++, s *= 0.95) {
      const cand = [];
      for (let y = -ay; y <= ay; y += step) for (let x = 0; x <= ax; x += step) cand.push([x, y, Math.max(Math.abs(x) / ax, Math.abs(y) / ay) + 0.3 * Math.hypot(x / ax, y / ay)]);
      cand.sort((a, b) => a[2] - b[2]);
      const axis = cand.filter((c) => c[0] === 0);
      const placed = [], out = new Map(); let ok = true;
      const fits = (x, y, r) => { if (Math.abs(x) + r > ax || Math.abs(y) + r > ay) return false; for (const p of placed) { const dx = p[0] - x, dy = p[1] - y, d = p[2] + r + 3; if (dx * dx + dy * dy < d * d) return false; } return true; };
      const put = (it, x, y, r) => { placed.push([x, y, r]); out.set(it.id, { x, y, r }); };
      // which go on the axis: the first, every colony, and one leftover if the rest is odd
      const isAxis = L.map((it, k) => k === 0 || !!it.ms); const rest = L.filter((_, k) => !isAxis[k]);
      if (rest.length % 2) isAxis[L.indexOf(rest[rest.length - 1])] = true;
      const seq = [], used = new Set(), clsOf = (it) => it.w ? H.classOf(it.w) : 'colony';
      L.forEach((it, k) => {
        if (used.has(k)) return; used.add(k);
        if (isAxis[k]) { seq.push([k]); return; }
        let j = -1; for (let q = k + 1; q < L.length && q <= k + 9; q++) if (!used.has(q) && !isAxis[q] && clsOf(L[q]) === clsOf(it)) { j = q; break; }
        if (j < 0) for (let q = k + 1; q < L.length; q++) if (!used.has(q) && !isAxis[q]) { j = q; break; }
        if (j < 0) { seq.push([k]); return; }
        used.add(j); seq.push([k, j]);
      });
      for (const g of seq) {
        if (g.length === 1) { const r = base[g[0]] * s, c = axis.find((c) => fits(0, c[1], r)); if (!c) { ok = false; break; } put(L[g[0]], 0, c[1], r); continue; }
        const rr = (base[g[0]] + base[g[1]]) / 2 * s, r = rr, r2 = rr;
        const c = cand.find((c) => c[0] >= rr + 2 && fits(c[0], c[1], rr));
        if (!c) { ok = false; break; }
        put(L[g[0]], -c[0], c[1], r); put(L[g[1]], c[0], c[1], r2);
      }
      if (ok && out.size === L.length) return out;
    }
    return null;
  }

  function tipOf(it, n) {
    if (it.ms) return '<b>fig. ' + n + ' · ' + H.esc(it.ms.title) + '</b><br>her own · ' + it.ms.chapters.length + ' ' + (it.ms.kind === 'essays' ? 'essays' : 'chapters') + ' · ' + H.words(it.ms.words) + ' words<br><i>' + H.esc(it.ms.premise) + '</i>';
    const w = it.w;
    return '<b>fig. ' + n + ' · ' + H.esc(w.author) + ', ' + H.esc(w.short) + '</b><br>' + H.esc(w.yearLabel) + ' · ' + w.kind + ' · ' + w.status + ' · ' + w.annotationCount + ' notes<br><span class="typed">' + H.esc(w.note) + '</span>';
  }

  /* ---------------- the cabinet plate ---------------- */
  function mountCabinet() {
    const L = ordered(), so = SORTS.find((s) => s.id === sort);
    root.innerHTML = '<div class="ps ps-cab"><div class="plate"><header class="cab-h"><span class="pl-no">Habitus · Tafel I</span><h1 class="pl-title">The Cabinet</h1><span class="pl-no r">' + A.works.length + ' works · ' + A.manuscripts.length + ' colonies</span></header>' +
      '<i class="axis"></i><div class="field"></div>' +
      '<footer class="cab-f"><span class="cap">Arranged about the axis</span> ' + SORTS.map((s) => '<button class="so' + (s.id === sort ? ' on' : '') + '" data-s="' + s.id + '">' + s.name + '</button>').join('') + ' <span class="cap so-note">— ' + so.note + '. <kbd>S</kbd></span></footer></div>' +
      '<aside class="erkl"><h2 class="er-h">Erklärung</h2><p class="cap">Every body is grown from its book’s record; nothing is drawn that is not counted. Sizes follow pages.</p>' +
      '<div class="classes">' + [['w-moby-dick', 'Spumellaria', 'novels, travels, histories, letters', 'symmetry: motifs · shells: times read · spines: her notes'], ['w-urn-burial', 'Nassellaria', 'essays, philosophy, criticism', 'segments: subjects · feet: motifs · horn: her notes'],
        ['w-dickinson-poems', 'Pennales', 'poetry, drama, scripture', 'striae: pages · breadth: times read · outline: century'], ['w-admiralty-manual', 'Centrales', 'natural history, maps, memory arts', 'sectors: motifs · processes: times read'], ['ms-unlit', 'Siphonophorae', 'her own, unfinished', 'one polyp to a chapter']]
        .map(([id, cls, kinds, map]) => { const ok = A.get(id) ? id : (A.works.find((w) => H.className(H.classOf(w)) === cls) || A.works[0]).id; return '<div class="cl"><span class="cl-b">' + H.bodySVG(ok, 34, 1, 'small') + '</span><span><i>' + cls + '</i> — ' + kinds + '<br><span class="cap">' + map + '</span></span></div>'; }).join('') +
      '<div class="cl"><span class="cl-b"><svg width="34" height="20" viewBox="0 0 34 20"><path d="M2 5h30" stroke="var(--ink)" stroke-width="1"/><path d="M2 14h30" stroke="var(--ink)" stroke-width="1.3" stroke-dasharray=".01 3.2" stroke-linecap="round"/></svg></span><span><i>Solid</i> read · <i>dotted</i> not yet read<br><span class="cap"><b class="car">carmine</b> tissue: opened in the last five hundred days</span></span></div></div>' +
      '<div class="er-list cab-list"></div></aside></div>';
    const plate = H.$('.plate', root), field = H.$('.field', root);
    const W = plate.clientWidth - 50, Hh = plate.clientHeight - 196;
    layout = pack(L, W, Hh) || new Map();
    const cx = plate.clientWidth / 2, cy = 118 + Hh / 2;
    let h = '', rows = '';
    L.forEach((it, k) => {
      const p = layout.get(it.id); if (!p) return; const n = k + 1, size = Math.max(22, p.r * 2 - 6);
      const d = Math.hypot(p.x, p.y);
      h += '<a class="sp' + (it.ms ? ' own' : '') + '" href="' + (it.ms ? '#studio/' + it.id : '#library/' + it.id) + '" data-id="' + it.id + '" data-n="' + n + '" style="width:' + (p.r * 2) + 'px;height:' + (p.r * 2) + 'px;transform:translate(' + (cx + p.x - p.r) + 'px,' + (cy + p.y - p.r) + 'px);--dl:' + Math.round(d * 1.1) + 'ms" data-tip="' + H.esc(tipOf(it, n)) + '">' +
        H.bodySVG(it.id, size, it.ms ? 1 : null, (first && !H.reduced && !H.fast ? 'draw ' : '') + (size < 60 ? 'small' : '')) + '<span class="fig">' + n + '</span></a>';
      rows += '<a class="er" href="' + (it.ms ? '#studio/' + it.id : '#library/' + it.id) + '" data-id="' + it.id + '"><span class="er-n">' + n + '</span><span class="er-t">' + (it.w ? H.esc(it.w.authorSort.split(',')[0]) + ', <i>' + H.esc(it.w.short.replace(new RegExp('^' + it.w.authorSort.split(',')[0] + ', '), '')) + '</i>' : '<i>' + H.esc(it.ms.title) + '</i> <span class="car">hers</span>') + '</span><span class="er-w">' + H.esc(it.w ? (it.w.yearLabel.length <= 11 ? it.w.yearLabel : String(it.w.year)) : yearOf(it)) + '</span><span class="er-s">' + (it.w ? it.w.status : it.ms.kind) + '</span></a>';
    });
    field.innerHTML = h; H.$('.cab-list', root).innerHTML = rows;
    H.$('.axis', root).style.cssText = 'left:' + cx + 'px;top:' + 104 + 'px;height:' + (Hh + 28) + 'px';
    first = false;
    const hot = (id, on) => { const a = field.querySelector('.sp[data-id="' + id + '"]'), r = root.querySelector('.er[data-id="' + id + '"]'); a && a.classList.toggle('hot', on); r && r.classList.toggle('hot', on); };
    root.addEventListener('mouseover', (e) => { const t = e.target.closest('.sp, .er'); if (t && !t._h) { t._h = 1; hot(t.dataset.id, true); t.addEventListener('mouseleave', () => { t._h = 0; hot(t.dataset.id, false); }, { once: true }); } });
    root.querySelectorAll('.so').forEach((b) => { b.onclick = () => setSort(b.dataset.s); });
    if (sel && layout.has(sel)) select(sel, true);
  }
  function setSort(s) {
    if (s === sort) return; const old = layout; sort = s;
    const before = new Map(H.$$('.sp', root).map((a) => [a.dataset.id, a.style.transform]));
    mountCabinet();
    if (H.reduced) return;
    H.$$('.sp', root).forEach((a) => { const b = before.get(a.dataset.id); if (b) a.animate([{ transform: b }, { transform: a.style.transform }], { duration: 900, easing: 'cubic-bezier(.5,0,.15,1)' }); });
  }
  function select(id, quiet) {
    sel = id; H.$$('.sp.sel, .er.on', root).forEach((e) => e.classList.remove('sel', 'on'));
    const a = root.querySelector('.sp[data-id="' + id + '"]'), r = root.querySelector('.er[data-id="' + id + '"]');
    if (a) a.classList.add('sel'); if (r) { r.classList.add('on'); if (!quiet) r.scrollIntoView({ block: 'nearest' }); }
  }
  function move(dx, dy) {
    if (!layout) return; if (!sel || !layout.has(sel)) { select(ordered()[0].id); return; }
    const p = layout.get(sel); let best = null, bs = 1e9;
    for (const [id, q] of layout) { if (id === sel) continue; const vx = q.x - p.x, vy = q.y - p.y, along = vx * dx + vy * dy, across = Math.abs(vx * dy) + Math.abs(vy * dx); if (along < 8) continue; const sc = along + across * 2.2; if (sc < bs) { bs = sc; best = id; } }
    if (best) select(best);
  }

  /* ---------------- one specimen ---------------- */
  function kinOf(w) {
    return A.works.filter((x) => x.id !== w.id).map((x) => ({ x, sh: x.motifs.filter((m) => w.motifs.includes(m)) })).filter((k) => k.sh.length).sort((a, b) => b.sh.length - a.sh.length || b.x.annotationCount - a.x.annotationCount).slice(0, 6);
  }
  function passageHTML(p, flashId) {
    const ans = A.annotationsOn(p.id), keyOf = {}; ans.forEach((a, i) => { keyOf[a.id] = i + 1; });
    const html = H.rangesHTML(p.text, ans.map((a) => ({ s: a.start, e: a.end, t: 'an', id: a.id })), keyOf);
    return '<div class="psg' + (p.form === 'verse' ? ' verse' : '') + (p.id === flashId ? ' flash' : '') + '" id="x-' + p.id + '"><div class="psg-loc sc">' + H.esc(p.loc) + (p.language && p.language !== 'English' ? ' · ' + p.language : '') + '</div><div class="psg-t" data-ref="' + p.id + '">' + html + '</div>' +
      ans.map((a) => H.labelHTML(a.note || '', { key: keyOf[a.id], date: a.date, kind: ({ crossref: 'cf.', objection: 'contra', question: '?' })[a.kind] || (a.note ? '' : 'marked') }) + ((a.links || []).length ? '<div class="tl-l">' + a.links.map((l) => H.ref(l)).join('<br>') + '</div>' : '')).join('') + '</div>';
  }
  function mountSpecimen(id, sub) {
    H.here = id; const w = A.get(id), L = ordered(), n = L.findIndex((it) => it.id === id) + 1, cls = H.classOf(w), kin = kinOf(w);
    const leg = H.legend(id), dAgo = H.daysAgo(w.lastOpened);
    const readings = []; for (const ag of A.agents) for (const i of ag.memory.interpretations) { if (i.target === id || (A.get(i.target) && (A.get(i.target).workId === id))) readings.push(i); }
    const disc = A.discoveries.filter((d) => d.status !== 'dismissed' && d.nodes.some((nd) => { const o = A.get(nd.ref.split(':')[0]); return nd.ref === id || (o && o.workId === id); }));
    root.innerHTML = '<div class="ps ps-spec"><div class="plate"><header class="pl-h"><div class="pl-no"><a href="#library">Cabinet</a> · fig. ' + n + ' · ' + H.className(cls) + '</div><h1 class="pl-title">' + H.esc(w.short) + '</h1><p class="pl-lede">' + H.esc(w.author) + ', ' + H.esc(w.yearLabel) + (w.translator ? ' · translated by ' + H.esc(w.translator) + (w.translationYear ? ', ' + w.translationYear : '') : '') + '</p></header>' +
      '<div class="big"></div><div class="kin"></div><footer class="pl-foot"><span class="cap">×10 · drawn from the record on ' + H.date(A.meta.today) + ' · ← → the next figure · Esc the cabinet' + (w.anchorTexts.length ? ' · Enter the leaf' : '') + '</span></footer></div>' +
      '<aside class="erkl spec-leaf"><div class="sl-kind sc">' + w.kind + ' · ' + H.esc(w.originalLanguage) + (w.language !== w.originalLanguage ? ', read in ' + w.language : '') + '</div><h2 class="er-h">' + H.esc(w.title) + '</h2>' +
      H.labelHTML(w.note, { key: 'I.V.', cls: 'tl-big' }) +
      '<table class="det"><caption class="sc">Determination</caption>' + leg.map((r) => '<tr><th>' + r[0] + '</th><td class="lnum">' + r[1] + '</td><td>' + H.esc(r[2]) + '</td></tr>').join('') + '</table>' +
      '<div class="rec"><div><span class="sc">acquired</span><span class="date">' + H.date(w.acquired) + '</span></div><div><span class="sc">last opened</span><span class="date">' + H.date(w.lastOpened) + (dAgo < 3 ? ' · ' + ['today', 'yesterday', 'two days ago'][dAgo] : '') + '</span></div><div><span class="sc">state</span><span>' + w.status + ' · read ' + w.timesRead + '×</span></div>' +
      '<div class="prog" data-tip="' + Math.round(w.progress * 100) + '% read"><i style="width:' + (w.progress * 100) + '%"></i></div><div class="ed cap">' + H.esc(w.edition) + ' · ' + w.pages + ' pp. · ' + w.format + '</div></div>' +
      w.anchorTexts.map((t) => { const T = A.get(t); return '<a class="open-leaf" href="#reader/' + t + '"><span class="ol-b">' + H.svg(H.body(t, 1), 30, 'small') + '</span><span><b>Open the leaf</b> ' + H.esc(T.label || T.title) + '<br><span class="cap">' + H.words(T.words) + ' words · ' + A.annotationsOn(t).length + ' notes of hers</span></span><span class="ol-m lnum">×40</span></a>'; }).join('') +
      (w.passages.length ? '<h3 class="sc sec">Passages she copied out</h3>' + w.passages.map((p) => passageHTML(p, sub)).join('') : (w.quotable ? '' : '<p class="cap noq">In copyright: the cabinet holds the record of this book and her notes on it, and none of its text.</p>')) +
      (readings.length ? '<h3 class="sc sec">Determinations pinned to it</h3>' + readings.map((i) => H.slipHTML(i.agent, '<div class="slip-gloss"><b>' + H.esc(i.title) + '.</b> ' + H.md(i.text.split(/(?<=[.?!])\s/).slice(0, 2).join(' ')) + '</div>', { date: i.date, conf: i.confidence, foot: '<span class="det">det. ' + H.agentName(i.agent) + '</span><span class="verbs"><a href="' + H.hrefOf(i.id) + '">in its memory</a></span>' })).join('') : '') +
      (disc.length ? '<h3 class="sc sec">Plates it appears on</h3>' + disc.map((d) => '<div class="cfl">' + H.ref(d.id, d.title + ' · ' + H.agentName(d.agent) + ', ' + H.date(d.date)) + '</div>').join('') : '') +
      '</aside></div>';
    const plate = H.$('.plate', root), W = plate.clientWidth, Hh = plate.clientHeight, S = Math.round(Math.min(W * 0.46, Hh * 0.58));
    const big = H.$('.big', root); big.style.cssText = 'left:' + (W / 2 - S / 2) + 'px;top:' + (Hh * 0.54 - S / 2) + 'px;width:' + S + 'px;height:' + S + 'px';
    big.innerHTML = H.bodySVG(id, S, 3, H.reduced || H.fast ? '' : 'draw'); H.inkIn(big);
    let k = '';
    kin.forEach((kk, i) => {
      const side = i % 2 ? 1 : -1, row = i >> 1, x = W / 2 + side * (S / 2 + Math.min(150, (W - S) / 4 + 10)), y = Hh * (0.33 + row * 0.215), s = 104;
      k += '<a class="kn" href="#library/' + kk.x.id + '" style="left:' + (x - 80) + 'px;top:' + (y - s / 2) + 'px"><span class="kn-b" style="height:' + s + 'px">' + H.bodySVG(kk.x.id, s, 2) + '</span><span class="kn-t"><i>' + H.esc(kk.x.short) + '</i><br><span class="cap">shares ' + kk.sh.slice(0, 3).map((m) => A.get(m).name.toLowerCase()).join(', ') + (kk.sh.length > 3 ? ' +' + (kk.sh.length - 3) : '') + '</span></span></a>';
    });
    H.$('.kin', root).innerHTML = k;
    if (sub) { const el = document.getElementById('x-' + sub); if (el) el.scrollIntoView({ block: 'center' }); }
    sel = id;
  }

  function render(args) {
    const id = args[0];
    if (id && A.typeOf(id) === 'manuscript') { location.replace('#studio/' + id); return; }
    if (id && A.typeOf(id) === 'work') mountSpecimen(id, args[1]); else mountCabinet();
  }
  let cur = [];
  H.surface('library', {
    field: 'either',
    mount(r, args) { root = r; cur = args; first = true; render(args); },
    update(args) {
      const was = cur[0], now = args[0]; cur = args;
      const vt = document.startViewTransition && !H.reduced && H.vt !== false && was !== now;
      if (!vt) { render(args); return; }
      const lift = now && !was && root.querySelector('.sp[data-id="' + now + '"] svg');
      if (lift) { // the hero: the figure is lifted from the drawer to the stage and inked in there, in vector, while the room changes round it
        const r0 = lift.getBoundingClientRect(); document.documentElement.dataset.zoom = 'in';
        H._vt = document.startViewTransition(() => {
          render(args); const big = H.$('.big', root), r1 = big.getBoundingClientRect(), s = Math.max(0.05, r0.width / r1.width);
          big.animate([{ transform: 'translate(' + (r0.left + r0.width / 2 - r1.left - r1.width / 2) + 'px,' + (r0.top + r0.height / 2 - r1.top - r1.height / 2) + 'px) scale(' + s + ')' }, { transform: 'none' }], { duration: 560, easing: 'cubic-bezier(.45,0,.12,1)' });
          H.$$('.kn', root).forEach((k, i) => k.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 480 + i * 40, fill: 'backwards' }));
        });
        H._vt.ready.catch(() => {}); H._vt.updateCallbackDone.catch(() => {}); H._vt.finished.then(() => { H._vt = null; }).catch(() => {});
        return;
      }
      const src = now ? root.querySelector('.sp[data-id="' + now + '"] svg') || H.$('.big svg', root) : H.$('.big svg', root);
      if (src) src.style.viewTransitionName = 'specimen';
      document.documentElement.dataset.zoom = now ? 'in' : 'out';
      H._vt = document.startViewTransition(() => { render(args); const dst = now ? H.$('.big svg', root) : root.querySelector('.sp[data-id="' + was + '"] svg'); if (dst) dst.style.viewTransitionName = 'specimen'; });
      H._vt.ready.catch(() => {}); H._vt.updateCallbackDone.catch(() => {});
      H._vt.finished.then(() => { H._vt = null; H.$$('[style*="view-transition-name"]', root).forEach((e) => { e.style.viewTransitionName = ''; }); }).catch(() => {});
    },
    resize() { render(cur); },
    back() { if (cur[0]) H.go('#library'); },
    key(e) {
      const k = e.key;
      if (cur[0]) {
        const L = ordered().filter((it) => it.w), i = L.findIndex((it) => it.id === cur[0]);
        if (k === 'ArrowRight' || k === 'ArrowLeft') { H.go('#library/' + L[(i + (k === 'ArrowRight' ? 1 : -1) + L.length) % L.length].id); return true; }
        if (k === 'Enter') { const w = A.get(cur[0]); if (w.anchorTexts.length) H.go('#reader/' + w.anchorTexts[0]); return true; }
        return false;
      }
      if (k === 'ArrowLeft') { move(-1, 0); return true; } if (k === 'ArrowRight') { move(1, 0); return true; }
      if (k === 'ArrowUp') { move(0, -1); return true; } if (k === 'ArrowDown') { move(0, 1); return true; }
      if (k === 'Enter' && sel) { const a = root.querySelector('.sp[data-id="' + sel + '"]'); if (a) H.go(a.getAttribute('href')); return true; }
      if (k === 's' || k === 'S') { setSort(SORTS[(SORTS.findIndex((s) => s.id === sort) + 1) % SORTS.length].id); return true; }
      return false;
    },
  });
})();
