/* Legenda — app.js : the book itself. Router, running head, fore-edge, shared state. */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el;

  LG.books = [
    { n: 1, id: 'library', name: 'Of Books', sub: 'the library, drawn', color: 'tomato' },
    { n: 2, id: 'reader', name: 'Of Reading', sub: 'the text leaf', color: 'leaf' },
    { n: 3, id: 'studio', name: 'Of Writing', sub: 'her manuscripts', color: 'blue', ink: true },
    { n: 4, id: 'human-memory', name: 'Of Her Own Words', sub: 'sixteen years, in ink', color: 'blue', ink: true, ruled: true },
    { n: 5, id: 'agent-memory', name: 'Of the Three Hands', sub: 'what each agent thinks it knows', color: 'tri' },
    { n: 6, id: 'discovery', name: 'Of Grafts', sub: 'connections, as specimens', color: 'yolk' },
    { n: 7, id: 'graph', name: 'The Folding Plate', sub: 'everything, at a distance', color: 'cerulean' },
  ];
  const ROUTES = { library: 'library', reader: 'reader', studio: 'studio', summon: 'studio', 'human-memory': 'human-memory', 'agent-memory': 'agent-memory', discovery: 'discovery', graph: 'graph' };
  const KEYROUTES = ['library', 'reader', 'studio', 'human-memory', 'agent-memory', 'discovery', 'graph', 'summon']; // 1–7 are the books' own numerals; 8 calls a hand

  /* session state: what she has read, kept, written. Nothing is persisted. */
  LG.state = {
    read: new Set(),            // agent-memory ids, discovery ids she has opened
    firstRead: {},              // id -> iso date
    notes: [],                  // annotations made in this session
    residues: {},               // summons id -> 'kept' | 'contested' | 'rubbed'
    verdicts: {},               // discovery id -> { status, text, name }
    back: [],
    scroll: {},                 // where she was on each leaf: kept across turns and night
    seen: new Set(),            // paragraphs of unread texts that have been read into type
  };
  LG.state.going = null;        // 'back' while walking back, so the walk is not re-pushed
  /* She arrived in March 2025; most of what the agents wrote before this autumn she has opened. */
  (function seedRead() {
    A.agents.forEach((ag) => {
      const m = ag.memory;
      [...m.understanding, ...m.interpretations, ...m.hypotheses, ...m.research].forEach((it) => {
        const date = it.updated || it.date || it.created || '2025-01-01';
        const touched = it.human || (it.revisions && it.revisions.length > 1);
        const unread = !touched && (date >= '2026-09-01' || LG.hash(it.id) % 7 === 0);
        if (!unread) LG.state.read.add(it.id);
      });
    });
    A.summons.forEach((s) => s.residue.memory.forEach((id) => LG.state.read.add(id)));
    A.discoveries.forEach((d) => { if (d.status !== 'new') LG.state.read.add(d.id); });
    ['cl-i-02', 'ag-i-02', 'cx-i-03', 'cl-i-06'].forEach((id) => LG.state.read.delete(id));
    ['cx-i-01', 'ag-i-01', 'ag-i-03', 'cl-i-01'].forEach((id) => LG.state.read.add(id));
  })();
  LG.isRead = (id) => LG.state.read.has(id);
  LG.markRead = function (id) {
    if (LG.state.read.has(id)) return false;
    LG.state.read.add(id); LG.state.firstRead[id] = A.meta.today;
    LG.refreshEdge();
    return true;
  };
  LG.discoveryStatus = (d) => (LG.state.verdicts[d.id] ? LG.state.verdicts[d.id].status : d.status);

  /* ------------------------------------------------------------ pencil strokes as CSS tiles */
  function tile(w, h, draw) {
    const c = document.createElement('canvas');
    const sh = LG.Pencil.sheet(c, w, h, { dpr: 2 });
    draw(sh);
    return 'url(' + c.toDataURL() + ')';
  }
  LG.makeTiles = function () {
    const C = LG.Pencil.pig(), root = document.documentElement.style, r = LG.rng(5);
    const wav = (amp, per, y) => { const p = []; for (let x = -4; x <= 224; x += per) p.push([x, y + (r() - 0.5) * amp]); return p; };
    root.setProperty('--s-line', tile(220, 8, (s) => s.layer((c) => { LG.Pencil.contour(c, wav(1.3, 14, 4.2), false, true, { color: C.blue, w: 1.35, alpha: 0.95, wob: 0.3, passes: 2 }, 3); }, { tooth: 0.35 })));
    root.setProperty('--s-zig', tile(220, 9, (s) => s.layer((c) => { const p = []; for (let x = -4, i = 0; x <= 224; x += 4.4, i++) p.push([x, 4.5 + (i % 2 ? 2.4 : -2.2)]); LG.Pencil.contour(c, p, false, false, { color: C.blue, w: 1.15, alpha: 0.95, wob: 0.3, passes: 2 }, 4); }, { tooth: 0.3 })));
    root.setProperty('--s-dots', tile(220, 8, (s) => s.layer((c) => { c.fillStyle = C.blue; for (let x = 2; x < 220; x += 5.5) { c.globalAlpha = 0.75 + r() * 0.25; c.beginPath(); c.arc(x + r(), 4.4 + (r() - 0.5), 0.95, 0, 7); c.fill(); } }, { tooth: 0.25 })));
    root.setProperty('--s-band', tile(220, 20, (s) => s.layer((c) => { const path = new Path2D(); path.rect(-2, 2, 224, 16); LG.Pencil.hatch(c, path, [0, 2, 220, 18], { color: C.yolk, angle: 0.03, gap: 1.5, w: 1.9, alpha: LG.isNight() ? 0.3 : 0.62 }, 9); }, { tooth: 0.55 })));
    root.setProperty('--s-agent', tile(220, 7, (s) => s.layer((c) => { c.fillStyle = C.graphite; for (let x = 2; x < 220; x += 4) { c.globalAlpha = 0.6 + r() * 0.3; c.fillRect(x, 3.2 + (r() - 0.5) * 0.6, 1.4, 1.2); } }, { tooth: 0.2 })));
    root.setProperty('--s-tick', tile(12, 12, (s) => s.layer((c) => { LG.Pencil.contour(c, [[1.5, 6.5], [4.5, 10], [10.5, 1.5]], false, false, { color: C.blue, w: 1.5, alpha: 1, wob: 0.2, passes: 2 }, 2); }, { tooth: 0.2 })));
  };

  /* ------------------------------------------------------------ running head */
  const head = el('header', { id: 'head' });
  LG.setHead = function (o) {
    const b = LG.books.find((x) => x.id === o.book) || LG.books[0];
    head.innerHTML = '';
    const bk = el('div', { class: 'bk' });
    bk.append(LG.Asemic.numeral(b.n, 15));
    bk.append(el('button', { text: b.name, title: 'Contents', onclick: () => LG.openContents() }));
    bk.append(el('span', { class: 'sub', text: o.sub || b.sub }));
    const guide = el('div', { class: 'guide' });
    if (o.guide) guide.innerHTML = LG.esc(o.guide[0]) + (o.guide[1] ? '<b>—</b>' + LG.esc(o.guide[1]) : '');
    const fol = el('div', { class: 'folio' });
    if (o.where) fol.append(el('span', { class: 'where', text: o.where }));
    if (o.folio != null) { const f = LG.Asemic.numeral(o.folio, 13); fol.append(f, el('span', { class: 'n', text: String(o.folio) })); }
    fol.append(el('button', { class: 'cond', text: LG.isNight() ? 'Day' : 'Night', title: 'N', onclick: (e) => LG.toggleNight(null, e.currentTarget) }));
    head.append(bk, guide, fol);
  };

  /* ------------------------------------------------------------ fore-edge */
  const edge = el('nav', { id: 'edge', 'aria-label': 'The eight books' });
  function drawMark(b, on) {
    const c = document.createElement('canvas'), W = 42, H = 58;
    const sh = LG.Pencil.sheet(c, W, H);
    const C = LG.Pencil.pig();
    const x0 = 0;
    if (b.ink) {
      sh.ctx.setTransform(sh.dpr, 0, 0, sh.dpr, 0, 0); sh.ctx.fillStyle = C.blue; sh.ctx.fillRect(x0, 2, W, H - 4);
      if (b.ruled) { sh.ctx.fillStyle = LG.css('--paper'); for (let y = 10; y < H - 6; y += 8) sh.ctx.fillRect(x0, y, W, 1); }
    } else {
      const cols = b.color === 'tri' ? [C.rose, C.viridian, C.orange] : [C[b.color]];
      const parts = cols.map((col, i) => { const y0 = 2 + ((H - 4) * i) / cols.length, y1 = 2 + ((H - 4) * (i + 1)) / cols.length; return { pts: [[x0, y0], [W + 4, y0], [W + 4, y1], [x0, y1]], smooth: false, line: false, fills: [{ color: col, angle: -0.8 + i * 0.5, gap: 1.6, w: 1.9, alpha: 0.95 }, { color: col, angle: 0.5 + i * 0.4, gap: 2.6, w: 1.5, alpha: 0.5 }] }; });
      sh.render(parts, { tooth: 0.45, seed: b.n * 7 });
    }
    return c;
  }
  LG.refreshEdge = function () {
    edge.innerHTML = '';
    // after a click on the edge, its label does not stay over the new leaf
    if (LG.state.hushEdge) { LG.state.hushEdge = false; edge.classList.add('hush'); edge.addEventListener('pointerleave', () => edge.classList.remove('hush'), { once: true }); }
    edge.append(el('div', { class: 'lines' }));
    const cur = LG.route ? ROUTES[LG.route.name] : null;
    LG.books.forEach((b, i) => {
      const on = b.id === cur;
      const m = el('a', { class: 'mark' + (on ? ' on' : ''), href: '#' + b.id, style: { top: 64 + i * 72 + 'px' }, 'aria-label': b.name, 'data-book': b.id });
      m.append(drawMark(b, on));
      m.addEventListener('click', () => { LG.state.hushEdge = true; });
      const lab = el('span', { class: 'lab' });
      lab.append(LG.Asemic.numeral(b.n, 12), b.name, el('i', { text: b.sub }));
      m.append(lab);
      // an undeciphered leaf sticks out of the edge
      let unread = null;
      if (b.id === 'discovery') unread = A.discoveries.filter((d) => LG.discoveryStatus(d) === 'new' && !LG.isRead(d.id)).map((d) => ({ hand: d.agent, text: d.title }));
      if (b.id === 'agent-memory') { const u = []; A.agents.forEach((ag) => { const n = [...ag.memory.hypotheses, ...ag.memory.interpretations].filter((x) => !LG.isRead(x.id)).length; if (n) u.push({ hand: ag.id, text: ag.name + ' ' + 'x'.repeat(Math.min(6, n)) }); }); unread = u; }
      if (unread && unread.length) {
        const s = el('span', { class: 'slipout' });
        unread.slice(0, 3).forEach((u) => { const g = LG.Asemic.svgLine(u.hand, u.text, 9, { maxWidth: 46 }); g.style.display = 'block'; g.style.marginLeft = 'auto'; g.style.marginBottom = '-8px'; s.append(g); });
        m.append(s);
      }
      edge.append(m);
    });
    edge.append(el('button', { class: 'key', text: 'KEY', title: 'The Key  ( ? )', onclick: () => LG.openKey() }));
  };

  /* ------------------------------------------------------------ router */
  const leaf = el('main', { id: 'leaf' });
  const over = el('div', { id: 'over' });
  LG.leaf = leaf; LG.over = over;
  // her hand: the first words in her script, the rest in a reading italic (never a whole note in Zeyada)
  const leadHands = (n) => { if (!LG.Margin || !LG.Margin.lead) return; (n.matches && n.matches('.hand:not(h3):not(.led)') ? [n] : []).concat(n.querySelectorAll ? [...n.querySelectorAll('.hand:not(h3):not(.led)')] : []).forEach((h) => { h.classList.add('led'); LG.Margin.lead(h); }); };
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(leadHands))).observe(document.body, { childList: true, subtree: true });
  LG.surfaces = LG.surfaces || {};
  let cleanup = null;
  LG.go = function (hash, o) { if (o && o.carry) LG.state.carry = true; if (location.hash === '#' + hash) turn(route); else location.hash = hash; };
  LG.back = function () { const b = LG.state.back.pop(); if (b == null) return false; LG.state.going = 'back'; LG.go(b); return true; };
  function parse() {
    const h = decodeURIComponent(location.hash.replace(/^#/, '')) || 'library';
    const parts = h.split('/');
    let name = parts.shift();
    if (!ROUTES[name]) name = 'library';
    return { name, args: parts, hash: h };
  }
  const placeKey = (r) => r.name + '/' + (r.args[0] || '');
  function route(opts) {
    opts = opts || {};
    const r = parse();
    if (LG.route && LG.route.hash !== r.hash && LG.state.going !== 'back' && !opts.same) LG.state.back.push(LG.route.hash);
    LG.state.going = null;
    if (LG.route) LG.state.scroll[placeKey(LG.route)] = leaf.scrollTop;
    LG.route = r;
    LG.closeOver();
    if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
    document.body.classList.remove('quiet', 'ambient');
    document.body.dataset.surface = r.name;
    leaf.innerHTML = ''; leaf.scrollTop = 0;
    LG.$$('.fold-fall').forEach((x) => x.remove()); // what fell from the plate is now the page's headword
    leaf.classList.remove('turning');
    if (!opts.still) { void leaf.offsetWidth; leaf.classList.add('turning'); }
    const s = LG.surfaces[ROUTES[r.name]];
    LG.refreshEdge();
    if (s) cleanup = s.mount(leaf, r.args, r) || null;
    // her place on this leaf, unless she was sent to a particular paragraph
    const was = LG.state.scroll[placeKey(r)];
    if (was && !(r.args[1] && r.name === 'reader')) { leaf.scrollTop = was; leaf.dispatchEvent(new Event('scroll')); }
  }
  LG.remount = route;
  /* a route change that carries something across: the browser's view transition, when it exists */
  function turn(fn) {
    if (document.startViewTransition && !LG.reduced() && LG.state.carry) {
      LG.state.carry = false;
      document.documentElement.classList.add('vt');
      const t = document.startViewTransition(() => fn({ still: true }));
      t.finished.finally(() => document.documentElement.classList.remove('vt'));
    } else fn();
  }

  /* night: the lamp is lit (or put out) from the switch; the leaf keeps her place */
  LG.toggleNight = function (v, from) {
    const on = v == null ? !LG.isNight() : v;
    const swap = () => { document.documentElement.classList.toggle('night', on); LG.makeTiles(); route({ same: true, still: true }); };
    if (document.startViewTransition && !LG.reduced()) {
      const b = from || LG.$('#head .cond'), r = b ? b.getBoundingClientRect() : { left: window.innerWidth - 80, top: 20, width: 0, height: 0 };
      const ds = document.documentElement.style;
      ds.setProperty('--lx', r.left + r.width / 2 + 'px'); ds.setProperty('--ly', r.top + r.height / 2 + 'px');
      document.documentElement.classList.add('vt', 'lamp');
      const t = document.startViewTransition(swap);
      t.finished.finally(() => document.documentElement.classList.remove('vt', 'lamp'));
    } else swap();
  };

  /* overlays */
  LG.openOver = function (node) {
    over.innerHTML = '';
    over.append(el('button', { class: 'shut', text: 'Close  (esc)', onclick: () => LG.closeOver() }), node);
    over.classList.add('open'); over.scrollTop = 0;
  };
  LG.closeOver = function () { over.classList.remove('open'); over.innerHTML = ''; };
  LG.openContents = function () {
    const w = el('div', { class: 'contents' });
    w.append(el('div', { class: 'plate-title', html: '<span class="caps">Legenda · an encyclopedia of one mind</span><h2>Contents</h2><p>Compiled from the library, manuscripts and notebooks of Ines Varley, Leith. ' + A.meta.counts.works + ' books, three manuscripts, ' + A.memories.length + ' entries in her own hand, and three readers who are not her.</p>' }));
    const list = el('div', { class: 'toc' });
    LG.books.forEach((b) => {
      const row = el('a', { class: 'row', href: '#' + b.id });
      row.append(LG.Asemic.numeral(b.n, 22), el('span', { class: 'nm', text: b.name }), el('span', { class: 'ld' }), el('span', { class: 'sb', text: b.sub }));
      list.append(row);
    });
    const k = el('a', { class: 'row', href: '#', onclick: (e) => { e.preventDefault(); LG.openKey(); } });
    k.append(el('span', { class: 'ast', text: '⁂' }), el('span', { class: 'nm', text: 'The Key' }), el('span', { class: 'ld' }), el('span', { class: 'sb', text: 'every convention of this book, on one plate' }));
    list.append(k);
    w.append(list);
    LG.openOver(w);
  };

  /* quiet: the apparatus withdraws while she reads or writes */
  LG.quiet = function (on) { document.body.classList.toggle('quiet', !!on); };
  window.addEventListener('mousemove', (e) => { if (e.clientY < 60 || e.clientX > window.innerWidth - 90) LG.quiet(false); }, { passive: true });

  /* following a reference to anything in the archive */
  LG.follow = function (id, o) {
    const t = A.typeOf(id), e = A.entry(id);
    const go = (h) => LG.go(h, o);
    if (!t) return;
    const pid = e && e.parent ? (typeof e.parent === 'string' ? e.parent : e.parent.id) : '';
    if (t === 'block' || t === 'footnote') return go('reader/' + pid + '/' + id);
    if (t === 'text') return go('reader/' + id);
    if (t === 'chapter') return go('studio/' + id);
    if (t === 'manuscript') return go('studio/' + id + '/01');
    if (t === 'memory') return go('human-memory/' + id);
    if (t === 'discovery') return go('discovery/' + id);
    if (t === 'hypothesis' || t === 'interpretation' || t === 'understanding' || t === 'research') return go('agent-memory/' + e.item.agent + '/' + id);
    if (t === 'agent') return go('agent-memory/' + id);
    if (t === 'annotation') { const a = e.item; return a.textId ? go('reader/' + a.textId + '/' + a.target) : go('library/' + a.workId); }
    if (t === 'passage') return go('library/' + pid);
    if (t === 'work') { const w = e.item; return w.anchorTexts && w.anchorTexts.length ? go('reader/' + w.anchorTexts[0]) : go('library/' + id); }
    if (t === 'motif') return go('graph/' + id);
  };

  /* keys */
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target && e.target.matches && e.target.matches('a[role="link"]')) { e.target.click(); e.preventDefault(); return; }
    const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName));
    if (e.key === 'Escape') { if (over.classList.contains('open')) { LG.closeOver(); e.preventDefault(); return; } }
    if (typing || e.metaKey || e.ctrlKey) return;
    if (e.altKey && e.key === 'ArrowLeft') { LG.back(); e.preventDefault(); return; }
    if (e.altKey) return;
    if (e.key >= '1' && e.key <= '8') { LG.go(KEYROUTES[+e.key - 1]); e.preventDefault(); }
    else if (e.key === '?') { over.classList.contains('open') ? LG.closeOver() : LG.openKey(); e.preventDefault(); }
    else if ((e.key === 'N' || e.key === 'n') && !e.defaultPrevented && (window.getSelection() || {}).isCollapsed !== false) { LG.toggleNight(); e.preventDefault(); }
  });

  /* ------------------------------------------------------------ start */
  LG.boot = async function () {
    if (/[?&]night/.test(location.search)) document.documentElement.classList.add('night');
    document.body.append(head, leaf, edge, over);
    const want = ['400 20px "Source Serif 4"', 'italic 400 20px "Source Serif 4"', '340 46px "Source Serif 4"', '400 21px "Alegreya"', 'italic 400 21px "Alegreya"', '400 22px "Zeyada"', '500 11px "Bodoni Moda"', 'italic 400 14px "Bodoni Moda"', '380 15px "Fraunces"', '400 13px "IBM Plex Mono"', '400 15px "Bricolage Grotesque"', '400 20px "La Belle Aurore"'];
    try { await Promise.all(want.map((f) => document.fonts.load(f))); } catch (e) { /* offline fonts are local; ignore */ }
    LG.makeTiles();
    window.addEventListener('hashchange', () => turn(route));
    route();
  };
})();
