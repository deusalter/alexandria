/* app.js — the one sheet and the frame held over it.
   Sheets and their places · routing · the slide · the neat line · adjoining sheets · index · route log · setting a course */
(function () {
  'use strict';
  const A = window.ALEXANDRIA, { h, s } = E;
  const FS = window.FS = { A, views: {}, cur: null, log: [] };
  const $ = id => document.getElementById(id);

  // ── the arrangement of the sheet (see DESIGN.md §1) ───────────────────────
  FS.sheets = [
    { id: 'agent-memory', no: 1, name: 'Reports',           sub: 'agent memory',  col: 0, row: 0 },
    { id: 'graph',        no: 2, name: 'The General Chart', sub: 'knowledge graph', col: 1, row: 0 },
    { id: 'discovery',    no: 3, name: 'Cross-bearings',    sub: 'discovery',     col: 2, row: 0 },
    { id: 'studio',       no: 4, name: 'The Fair Sheet',    sub: 'writing studio', col: 0, row: 1 },
    { id: 'library',      no: 5, name: 'The Index',         sub: 'library',       col: 1, row: 1 },
    { id: 'reader',       no: 6, name: 'The Plan',          sub: 'reader',        col: 2, row: 1 },
    { id: 'human-memory', no: 7, name: 'The Leadline',      sub: 'human memory',  col: 1, row: 2, wide: true },
  ];
  FS.sheet = id => FS.sheets.find(x => x.id === id);
  let lastMidCol = 2;
  const at = (col, row) => FS.sheets.find(x => row === 2 ? x.row === 2 : (x.col === col && x.row === row));
  FS.adjoining = function (id) {
    const sh = FS.sheet(id);
    if (sh.row === 2) return { n: at(lastMidCol, 1), s: null, w: null, e: null };
    return { n: sh.row > 0 ? at(sh.col, sh.row - 1) : null, s: at(sh.col, sh.row + 1), w: sh.col > 0 ? at(sh.col - 1, sh.row) : null, e: sh.col < 2 ? at(sh.col + 1, sh.row) : null };
  };
  // direction of travel between two sheets, as a unit step on the grid
  function step(a, b) {
    const ca = a.row === 2 ? (b.row === 2 ? 1 : b.col) : a.col, cb = b.row === 2 ? (a.row === 2 ? 1 : a.col) : b.col;
    return [Math.sign(cb - ca), Math.sign(b.row - a.row)];
  }

  // ── where a thing lives, and the bearing to it ────────────────────────────
  FS.sheetOf = function (id) {
    if (FS.sheet(id)) return id;
    const t = A.typeOf(id);
    switch (t) {
      case 'text': case 'block': case 'footnote': return 'reader';
      case 'work': { const w = A.get(id); return w && w.anchorTexts && w.anchorTexts.length ? 'reader' : 'library'; }
      case 'passage': return 'library';
      case 'manuscript': case 'chapter': case 'character': return 'studio';
      case 'memory': case 'person': return 'human-memory';
      case 'understanding': case 'interpretation': case 'hypothesis': case 'research': case 'agent': return 'agent-memory';
      case 'discovery': return 'discovery';
      case 'motif': return 'graph';
      case 'annotation': { const a = A.get(id); return a.textId ? 'reader' : 'library'; }
      case 'summons': { const x = A.get(id); return FS.sheetOf(x.anchor.ref); }
    }
    return 'library';
  };
  FS.hashFor = function (id) {
    if (FS.sheet(id)) return '#' + id;
    const t = A.typeOf(id), x = A.get(id);
    switch (t) {
      case 'text': case 'block': case 'footnote': return '#reader/' + id;
      case 'work': return x.anchorTexts && x.anchorTexts.length ? '#reader/' + x.anchorTexts[0] : '#library/' + id;
      case 'passage': return '#library/' + x.workId;
      case 'manuscript': { const c = x.chapters.find(c => c.hasFullText) || x.chapters[0]; return '#studio/' + c.id; }
      case 'chapter': return '#studio/' + id;
      case 'character': return '#studio/' + FS.parent(id).chapters.find(c => c.hasFullText).id;
      case 'memory': return '#human-memory/' + id;
      case 'person': return '#human-memory';
      case 'agent': return '#agent-memory/' + id;
      case 'understanding': case 'interpretation': case 'hypothesis': case 'research': return '#agent-memory/' + x.agent + '/' + id;
      case 'discovery': return '#discovery/' + id;
      case 'motif': return '#graph/' + id;
      case 'annotation': return x.textId ? '#reader/' + x.target : '#library/' + x.workId;
      case 'summons': return FS.hashFor(x.anchor.ref);
    }
    return '#library';
  };
  FS.bearingTo = function (id) {
    const here = FS.sheet(FS.cur ? FS.cur.id : 'library'), there = FS.sheet(FS.sheetOf(id));
    const jit = (E.hash(id) % 23) - 11;
    if (here === there) return ((E.hash(id) % 2 ? 168 : 348) + jit + 360) % 360;
    const [dx, dy] = step(here, there);
    const hx = here.row === 2 ? 1 : here.col, tx = there.row === 2 ? hx : there.col;
    return (E.bearing((there.row === 2 || here.row === 2) ? (tx - hx) * .5 : there.col - here.col, there.row - here.row) + jit + 360) % 360;
  };
  FS.prov = id => A.provenanceOf(id);
  // entry().parent is an id; this gives the containing text / manuscript / work as an object
  FS.parent = id => { const e = A.entry(id); return e && e.parent ? A.get(e.parent) : null; };
  FS.parentId = id => { const e = A.entry(id); return e ? e.parent : null; };
  FS.go = hash => { if (location.hash === hash) route(); else location.hash = hash; };
  FS.course = id => FS.go(FS.hashFor(id));

  // a reference, drawn as a bearing: symbol · name · degrees · depth
  FS.brg = function (id, label, opts) {
    opts = opts || {};
    const date = A.dateOf(id);
    const el = h('button', { class: 'brg', 'data-ref': id, title: 'Set a course: ' + A.label(id),
      html: E.sym.bearing + `<span class="lb">${E.esc(label || A.label(id))}</span><span class="deg">${E.fmtBearing(FS.bearingTo(id))}</span>${date && !opts.noDepth ? E.snd(date) : ''}` });
    el.addEventListener('click', e => { e.stopPropagation(); (opts.onGo || FS.course)(id, el); });
    return el;
  };

  // ── views register themselves ─────────────────────────────────────────────
  FS.view = function (id, def) { def.id = id; def.el = $('v-' + id); FS.views[id] = def; };

  function parse() {
    let hsh = (location.hash || '#library').slice(1);
    let [name, ...rest] = hsh.split('/');
    let arg = rest.join('/');
    if (name === 'summon') { arg = 'summon' + (arg ? '/' + arg : ''); name = 'reader'; }
    if (!FS.views[name]) { name = 'library'; arg = ''; }
    return { name, arg };
  }

  let sliding = 0;
  function route() {
    const { name, arg } = parse();
    const v = FS.views[name], prev = FS.cur;
    const ensure = () => { if (!v.inited) { v.init && v.init(v.el); v.inited = true; } };
    const sh = FS.sheet(name);
    if (sh.row === 1) lastMidCol = sh.col;
    if (prev && prev !== v) { const s = $('say'); s && s.classList.remove('on'); }
    if (prev && prev !== v && FS.arrival === 'fall' && !FS.reduced()) {
      // fallen into from the chart: no slide; the page comes up out of the sounding
      FS.arrival = null; const tok = ++sliding;
      v.el.classList.add('on'); ensure(); FS.cur = v; v.show && v.show(arg, prev.id);
      v.el.style.zIndex = 3;
      const an = v.el.animate([{ opacity: 0, transform: 'scale(.965)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 380, easing: 'cubic-bezier(.2,.7,.2,1)' });
      an.onfinish = an.oncancel = () => { v.el.style.zIndex = ''; if (tok !== sliding) return; prev.el.classList.remove('on'); prev.hide && prev.hide(); v.settled && v.settled(); };
    } else if (prev && prev !== v && !FS.reduced()) {
      const [dx, dy] = step(FS.sheet(prev.id), sh);
      const tok = ++sliding;
      prev.el.classList.remove('sliding'); v.el.classList.remove('sliding');
      v.el.style.transform = `translate(${dx * 100}%, ${dy * 100}%)`;
      v.el.classList.add('on');
      ensure();
      FS.cur = v;
      v.show && v.show(arg, prev.id);
      void v.el.offsetWidth;
      prev.el.classList.add('sliding'); v.el.classList.add('sliding');
      prev.el.style.transform = `translate(${-dx * 100}%, ${-dy * 100}%)`;
      v.el.style.transform = 'translate(0,0)';
      setTimeout(() => {
        if (tok !== sliding) { if (FS.cur !== prev) { prev.el.classList.remove('on', 'sliding'); prev.el.style.transform = ''; prev.hide && prev.hide(); } return; }
        prev.el.classList.remove('on', 'sliding'); prev.el.style.transform = '';
        v.el.classList.remove('sliding'); v.el.style.transform = '';
        prev.hide && prev.hide();
        v.settled && v.settled();
      }, 660);
    } else {
      v.el.classList.add('on');
      ensure();
      FS.cur = v;
      v.show && v.show(arg, null);
      if (!prev) setTimeout(() => v.settled && v.settled(), 30);
    }
    document.body.dataset.sheet = name;
    document.body.classList.remove('quiet');
    logRoute();
    FS.margins();
    FS.border();
  }

  // ── the margins: sheet title, adjoining sheets, position ──────────────────
  FS.margins = function () {
    const v = FS.cur; if (!v) return;
    const sh = FS.sheet(v.id), adj = FS.adjoining(v.id);
    $('mg-sheet').innerHTML = `<b>Sheet ${sh.no} · ${sh.name}</b>&ensp;${E.esc(v.title ? v.title() : sh.sub)}`;
    $('mg-pos').innerHTML = v.pos ? v.pos() : '';
    const set = (el, t, none) => {
      el.disabled = !t;
      el.innerHTML = t ? `adjoining sheet — <i>${t.name}</i>` : none;
      el.onclick = t ? () => FS.go('#' + t.id) : null;
      el.title = t ? `${t.name} (${t.sub})` : '';
    };
    set($('adj-n'), adj.n, 'limit of the sheet');
    set($('adj-s'), adj.s, 'no bottom');
    set($('adj-w'), adj.w, 'limit of the sheet');
    set($('adj-e'), adj.e, 'limit of the sheet');
    $('btn-cond').textContent = document.documentElement.dataset.cond === 'night' ? 'night chart' : 'day chart';
    drawIndex();
  };

  function drawIndex() {
    const svg = $('index'); svg.setAttribute('viewBox', '0 0 63 29'); svg.innerHTML = '';
    const cw = 21, rh = 9.5;
    const cells = {};
    FS.sheets.forEach(sh => {
      const x = sh.wide ? 0 : sh.col * cw, y = sh.row * rh, w = sh.wide ? 63 : cw;
      cells[sh.id] = [x + w / 2, y + rh / 2];
      const r = s('rect', { x: x + .3, y: y + .3, width: w - .6, height: rh - .6, class: FS.cur && FS.cur.id === sh.id ? 'cur' : '' });
      r.append(s('title', { text: `Sheet ${sh.no} — ${sh.name} (${sh.sub})  [${sh.no}]` }));
      r.addEventListener('click', () => FS.go('#' + sh.id));
      svg.append(r, s('text', { x: x + w / 2, y: y + rh / 2 + 2, text: sh.no, class: FS.cur && FS.cur.id === sh.id ? 'on' : '' }));
    });
    const pts = FS.log.slice(-6).map(l => cells[l.sheet]);
    if (pts.length > 1) svg.append(s('path', { class: 'route', d: E.pathD(pts) }));
  }

  // ── the route log: stops only ─────────────────────────────────────────────
  function logRoute() {
    const v = FS.cur, hash = location.hash || '#library';
    const label = v.short ? v.short() : FS.sheet(v.id).name;
    const last = FS.log[FS.log.length - 1];
    if (last && (last.sheet === v.id || last.hash === hash)) { last.sheet = v.id; last.hash = hash; last.label = label; }
    else FS.log.push({ sheet: v.id, hash, label });
    FS.drawLog();
  }
  FS.relabelRoute = function () {
    const v = FS.cur, last = FS.log[FS.log.length - 1];
    if (v && last) { last.label = v.short ? v.short() : last.label; last.hash = location.hash || last.hash; FS.drawLog(); }
  };
  FS.drawLog = function () {
    const el = $('routelog'); el.innerHTML = '';
    el.append(h('span', { class: 'cap', text: 'route' }));
    const items = FS.log.slice(-4);
    items.forEach((l, i) => {
      if (i) el.append(h('span', { class: 'leg' }));
      const sh = FS.sheet(l.sheet);
      const b = h('button', { class: 'stn' + (i === items.length - 1 ? ' cur' : ''), title: `Put back to sheet ${sh.no}, ${sh.name}: ${l.label}`, onclick: () => FS.go(l.hash) });
      b.append(h('span', { class: 'sh', text: sh.name.replace(/^The /, '') }), h('span', { class: 'ob', text: l.label }));
      el.append(b);
    });
  };

  // ── the neat line ─────────────────────────────────────────────────────────
  // A view may graduate any edge with its own scale: { left: { div:[0..1,…], labels:[{at,text}], here:[a,b] }, … }
  let borderSpec = {};
  FS.border = function (spec) {
    if (spec !== undefined) borderSpec = spec || {};
    else if (FS.cur && FS.cur.border) borderSpec = FS.cur.border() || {};
    else borderSpec = {};
    const svg = $('border'), W = innerWidth, H = innerHeight;
    if (document.body.classList.contains('ambient')) { svg.innerHTML = ''; return; }
    const cs = getComputedStyle(document.documentElement), m = parseFloat(cs.getPropertyValue('--m')), mb = parseFloat(cs.getPropertyValue('--mb'));
    const x0 = m, y0 = m, x1 = W - m, y1 = H - mb, g = 8, b = 3;
    let out = `<rect class="rule2" x="${x0 - .5}" y="${y0 - .5}" width="${x1 - x0 + 1}" height="${y1 - y0 + 1}"/>` +
              `<rect class="rule" x="${x0 - g - .5}" y="${y0 - g - .5}" width="${x1 - x0 + 2 * g + 1}" height="${y1 - y0 + 2 * g + 1}"/>`;
    // figures keep to the border: a label that would print over the margin's lettering or the sheet's furniture is left out
    const avoid = [...document.querySelectorAll('.mg > *, .view.on .cartouche, .view.on .gc-survey, .view.on .gc-scale, .view.on .gc-note:not([hidden])')]
      .map(e => e.getBoundingClientRect()).filter(r => r.width && r.height);
    const clear = (l, t, r, b) => !avoid.some(q => l < q.right + 6 && r > q.left - 6 && t < q.bottom + 2 && b > q.top - 2);
    const lw = t => String(t).replace(/<[^>]+>/g, '').length * 5.6;
    const edge = (name, len, put) => {
      const sp = borderSpec[name];
      let div;
      if (sp && sp.div) div = sp.div;
      else { div = []; const n = Math.round(len / 64); for (let i = 0; i <= n; i++) div.push(i / n); }
      // alternating bars, as minutes are barred on a chart border
      for (let i = 0; i < div.length - 1; i++) {
        const a = div[i] * len, z = div[i + 1] * len;
        if (sp && sp.div && (i + (sp.par || 0)) % 2 === 0) out += put.bar(a, z);
        out += put.tick(a, g);
        if (!(sp && sp.div) || (z - a) > 40) { const n = Math.max(1, Math.round((z - a) / 12.8)); for (let k = 1; k < n; k++) out += put.tick(a + (z - a) * k / n, 2.2); }
      }
      out += put.tick(len, g);
      if (sp && sp.labels) for (const l of sp.labels) { const a = l.at * len, bx = put.box(a, lw(l.text)); if (clear(...bx)) out += put.label(a, l.text); }
      if (sp && sp.here) out += put.here(sp.here[0] * len, sp.here[1] * len);
    };
    edge('left', y1 - y0, {
      bar: (a, z) => `<rect class="bar" x="${x0 - g}" y="${y0 + a}" width="${b}" height="${Math.max(.5, z - a)}"/>`,
      tick: (a, l) => `<line class="tick" x1="${x0 - l}" y1="${y0 + a}" x2="${x0}" y2="${y0 + a}"/>`,
      box: (a, w) => [x0 + 9, y0 + a - 8, x0 + 9 + w, y0 + a + 4],
      label: (a, t) => `<text class="lab" x="${x0 + 9}" y="${y0 + a + 3}">${t}</text>`,
      here: (a, z) => `<path class="here" d="M${x0 + 1} ${y0 + a}h4v${Math.max(2, z - a)}h-4v-1h3v${-Math.max(0, z - a - 2)}h-3z"/>`,
    });
    edge('right', y1 - y0, {
      bar: (a, z) => `<rect class="bar" x="${x1 + g - b}" y="${y0 + a}" width="${b}" height="${Math.max(.5, z - a)}"/>`,
      tick: (a, l) => `<line class="tick" x1="${x1}" y1="${y0 + a}" x2="${x1 + l}" y2="${y0 + a}"/>`,
      box: (a, w) => [x1 + g + 4, y0 + a - 8, x1 + g + 4 + w, y0 + a + 4],
      label: (a, t) => `<text class="lab" x="${x1 + g + 4}" y="${y0 + a + 3}">${t}</text>`,
      here: () => '',
    });
    edge('top', x1 - x0, {
      bar: (a, z) => `<rect class="bar" x="${x0 + a}" y="${y0 - g}" width="${Math.max(.5, z - a)}" height="${b}"/>`,
      tick: (a, l) => `<line class="tick" x1="${x0 + a}" y1="${y0 - l}" x2="${x0 + a}" y2="${y0}"/>`,
      box: (a, w) => [x0 + a - w / 2, y0 - g - 13, x0 + a + w / 2, y0 - g - 2],
      label: (a, t) => `<text class="lab" x="${x0 + a}" y="${y0 - g - 4}" text-anchor="middle">${t}</text>`,
      here: () => '',
    });
    edge('bottom', x1 - x0, {
      bar: (a, z) => `<rect class="bar" x="${x0 + a}" y="${y1 + g - b}" width="${Math.max(.5, z - a)}" height="${b}"/>`,
      tick: (a, l) => `<line class="tick" x1="${x0 + a}" y1="${y1}" x2="${x0 + a}" y2="${y1 + l}"/>`,
      box: (a, w) => [x0 + a - w / 2, y1 + g + 2, x0 + a + w / 2, y1 + g + 13],
      label: (a, t) => `<text class="lab" x="${x0 + a}" y="${y1 + g + 11}" text-anchor="middle">${t}</text>`,
      here: () => '',
    });
    svg.innerHTML = out;
  };

  // prefers-reduced-motion: sheets change in place, nothing flies
  const rm = matchMedia('(prefers-reduced-motion: reduce)');
  FS.reduced = () => rm.matches || /[?&]still\b/.test(location.search);

  // a notice, lettered for a moment at the foot of the sheet (never a dialog)
  let sayT = 0;
  FS.say = function (text, ms) {
    let el = $('say'); if (!el) { el = h('div', { id: 'say', class: 'say', role: 'status' }); $('frame').append(el); }
    el.innerHTML = '<b>Notice.</b> ' + E.esc(text); el.classList.add('on');
    clearTimeout(sayT); sayT = setTimeout(() => el.classList.remove('on'), ms || 3200);
  };

  // bring an element into the scroller's view (only if it is not already wholly there)
  FS.bringIntoView = function (el, sc) {
    if (!el || !sc) return; const r = el.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    const need = Math.min(r.height, sr.height * .6);
    if (r.top >= sr.top + 20 && r.top + need <= sr.bottom - 20) return;
    sc.scrollTo({ top: sc.scrollTop + (r.top - sr.top) - sr.height * .28, behavior: FS.reduced() ? 'auto' : 'smooth' });
  };

  // ── conditions ────────────────────────────────────────────────────────────
  FS.cond = function (c) {
    const root = document.documentElement;
    root.dataset.cond = c || (root.dataset.cond === 'night' ? 'day' : 'night');
    FS.margins();
    for (const k in FS.views) FS.views[k].inited && FS.views[k].recolor && FS.views[k].recolor();
  };
  FS.css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  // ── quiet: while she reads or writes the margins stand off ────────────────
  let quietT = 0;
  FS.quiet = function () { document.body.classList.add('quiet'); };
  addEventListener('mousemove', () => {
    if (!document.body.classList.contains('quiet')) return;
    const now = performance.now(); if (now - quietT < 250) return; quietT = now;
    document.body.classList.remove('quiet');
  });

  // ── things in transit ─────────────────────────────────────────────────────
  FS.fly = {
    // a mark travels from one place to another (a gloss going to an agent's memory)
    mote(from, to, html, ms) {
      const el = h('div', { class: 'mote', html });
      el.style.left = from[0] + 'px'; el.style.top = from[1] + 'px';
      $('fly').append(el);
      const anim = el.animate([{ transform: 'translate(-50%,-50%)', opacity: 1 }, { transform: `translate(calc(-50% + ${to[0] - from[0]}px), calc(-50% + ${to[1] - from[1]}px))`, opacity: 1, offset: .9 }, { transform: `translate(calc(-50% + ${to[0] - from[0]}px), calc(-50% + ${to[1] - from[1]}px))`, opacity: 0 }],
        { duration: ms || 900, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' });
      anim.onfinish = () => el.remove();
      return anim;
    },
    // a line is ruled across the frame, in pencil
    rule(from, to, cls, ms, keep) {
      const svg = s('svg', { style: 'position:absolute;inset:0;width:100%;height:100%;overflow:visible' });
      const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const ln = s('line', { x1: from[0], y1: from[1], x2: to[0], y2: to[1], stroke: FS.css(cls === 'agent' ? '--magenta' : '--graphite'), 'stroke-width': .9, 'stroke-dasharray': len, 'stroke-dashoffset': len });
      svg.append(ln); $('fly').append(svg);
      ln.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: ms || 400, easing: 'ease-out', fill: 'forwards' });
      setTimeout(() => svg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' }).onfinish = () => svg.remove(), keep || 900);
    },
    // words hold their place on screen while the sheet changes beneath them (the match cut)
    stay(rect, html, cls) {
      const el = h('div', { class: 'stay ' + (cls || ''), html });
      Object.assign(el.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px' });
      $('fly').append(el);
      return el;
    },
  };

  // ── setting a course ──────────────────────────────────────────────────────
  let idx = null, results = [], sel = 0;
  function buildIndex() {
    idx = [];
    const add = (id, type, label, extra) => idx.push({ id, type, label, hay: (label + ' ' + id + ' ' + (extra || '')).toLowerCase(), prov: FS.sheet(id) ? 'sheet' : A.provenanceOf(id), date: FS.sheet(id) ? null : A.dateOf(id) });
    FS.sheets.forEach(x => add(x.id, 'sheet', x.name + ' — ' + x.sub, 'sheet ' + x.no));
    A.texts.forEach(t => add(t.id, 'plan', t.author + ', ' + t.label, t.title));
    A.manuscripts.forEach(m => m.chapters.forEach(c => add(c.id, m.kind === 'essays' ? 'essay' : 'ch.', m.title + ' · ' + c.n + ' · ' + c.title, c.summary)));
    A.memories.forEach(x => add(x.id, x.kind.replace('-received', ' rec.').replace('reading-log', 'r. log'), A.formatDate(x.date) + ' — ' + x.title, x.text.join(' ').slice(0, 400)));
    A.discoveries.forEach(d => add(d.id, 'fix', d.title, d.thesis));
    A.agents.forEach(ag => { const M = ag.memory;
      M.hypotheses.forEach(x => add(x.id, 'rep.', x.claim, ag.name));
      M.interpretations.forEach(x => add(x.id, 'rep.', x.title, ag.name + ' ' + x.text.slice(0, 200)));
      M.understanding.forEach(x => add(x.id, 'rep.', x.title, ag.name));
      M.research.forEach(x => add(x.id, 'rep.', x.question, ag.name)); });
    A.works.forEach(w => add(w.id, 'work', w.short + ' — ' + w.author, w.title + ' ' + w.note));
    A.motifs.forEach(m => add(m.id, 'swell', m.name, m.gloss));
  }
  FS.openCourse = function (preset) {
    if (!idx) buildIndex();
    $('course').hidden = false;
    const inp = $('course-in'); inp.value = preset || ''; inp.focus();
    search();
  };
  FS.closeCourse = () => { $('course').hidden = true; };
  function search() {
    const q = $('course-in').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!q.length) results = idx.filter(x => x.type === 'sheet');
    else {
      results = idx.filter(x => q.every(t => x.hay.includes(t)));
      const sc = x => (x.label.toLowerCase().startsWith(q[0]) ? 0 : x.label.toLowerCase().includes(q[0]) ? 1 : x.id.includes(q[0]) ? 1 : 2) + (x.type === 'sheet' ? -1 : 0);
      results.sort((a, b) => sc(a) - sc(b));
      results = results.slice(0, 9);
    }
    sel = 0; drawCourse();
  }
  function drawCourse() {
    const ol = $('course-list'); ol.innerHTML = '';
    results.forEach((r, i) => {
      const deg = FS.bearingTo(r.id);
      const cls = r.prov === 'human' ? 'hand' : (E.lights[r.prov] ? 'agent' : '');
      const li = h('li', { class: i === sel ? 'on' : '', html: `<span class="ty">${r.type}</span><span class="lb ${cls}">${E.esc(r.label)}</span><span class="deg">${E.fmtBearing(deg)}</span>${r.date ? E.snd(r.date) : '<span></span>'}` });
      li.addEventListener('mouseenter', () => { sel = i; drawCourse(); });
      li.addEventListener('click', () => { sel = i; setCourse(); });
      ol.append(li);
    });
    // the rose
    const svg = $('course-rose'), cx = innerWidth / 2 - 60, cy = innerHeight / 2, R = 190;
    let o = `<circle class="ring" cx="${cx}" cy="${cy}" r="${R}"/><circle class="ring" cx="${cx}" cy="${cy}" r="${R - 9}"/>`;
    for (let d = 0; d < 360; d += 2) {
      const l = d % 30 === 0 ? 9 : d % 10 === 0 ? 6 : 3, [x1, y1] = E.polar(cx, cy, R, d), [x2, y2] = E.polar(cx, cy, R - l, d);
      o += `<line class="tk" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
      if (d % 30 === 0) { const [tx, ty] = E.polar(cx, cy, R + 13, d); o += `<text class="deg" x="${tx}" y="${ty + 3}">${String(d).padStart(3, '0')}</text>`; }
    }
    for (let d = 0; d < 360; d += 11.25) { const [x1, y1] = E.polar(cx, cy, R - 9, d), [x2, y2] = E.polar(cx, cy, d % 45 === 0 ? 14 : d % 22.5 === 0 ? 60 : 110, d); o += `<line class="rh" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`; }
    const adj = FS.adjoining(FS.cur.id);
    [['n', 0], ['e', 90], ['s', 180], ['w', 270]].forEach(([k, d]) => { if (adj[k]) { const [tx, ty] = E.polar(cx, cy, R + (d % 180 ? 30 : 34), d); o += `<text class="pt" x="${tx}" y="${ty + 4}" ${d === 90 ? 'style="text-anchor:start" dx="8"' : d === 270 ? 'style="text-anchor:end" dx="-8"' : ''}>${adj[k].name}</text>`; } });
    const r = results[sel];
    if (r) {
      const deg = FS.bearingTo(r.id), [hx, hy] = E.polar(cx, cy, R - 12, deg);
      o += `<line class="hd" x1="${cx}" y1="${cy}" x2="${hx}" y2="${hy}"/><circle cx="${cx}" cy="${cy}" r="3.4" fill="none" stroke="${FS.css('--graphite')}"/><circle cx="${cx}" cy="${cy}" r=".8" fill="${FS.css('--graphite')}"/>`;
      const [lx, ly] = E.polar(cx, cy, 70, deg);
      o += `<text class="hdl" x="${lx + 8}" y="${ly - 6}">${E.fmtBearing(deg)}</text>`;
    }
    svg.innerHTML = o;
  }
  function setCourse() { const r = results[sel]; if (!r) return; FS.closeCourse(); FS.course(r.id); }

  // ── keys ──────────────────────────────────────────────────────────────────
  function typing(e) { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable); }
  addEventListener('keydown', e => {
    if (!$('course').hidden) {
      if (e.key === 'Escape') { FS.closeCourse(); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { sel = Math.min(results.length - 1, sel + 1); drawCourse(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); drawCourse(); e.preventDefault(); }
      else if (e.key === 'Enter') { setCourse(); e.preventDefault(); }
      return;
    }
    if (e.altKey && e.key.startsWith('Arrow')) {
      const adj = FS.adjoining(FS.cur.id), t = adj[{ ArrowUp: 'n', ArrowDown: 's', ArrowLeft: 'w', ArrowRight: 'e' }[e.key]];
      if (t) FS.go('#' + t.id);
      e.preventDefault(); return;
    }
    if (FS.cur && FS.cur.key && FS.cur.key(e) === true) { e.preventDefault(); return; }
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '/' || e.key === 'g') { FS.openCourse(); e.preventDefault(); }
    else if (e.key === 'n') { FS.cond(); }
    else if (/^[1-7]$/.test(e.key)) { FS.go('#' + FS.sheets[+e.key - 1].id); }
  });

  FS.start = function () {
    $('course-in').addEventListener('input', search);
    $('course').addEventListener('mousedown', e => { if (e.target === $('course') || e.target.closest('#course-rose')) FS.closeCourse(); });
    $('btn-course').onclick = () => FS.openCourse();
    $('btn-cond').onclick = () => FS.cond();
    if (/night/.test(location.search)) document.documentElement.dataset.cond = 'night';
    addEventListener('hashchange', route);
    addEventListener('resize', () => { FS.border(); FS.cur && FS.cur.resize && FS.cur.resize(); });
    const faces = ['400 20px "Source Serif 4"', 'italic 400 20px "Source Serif 4"', '400 21px "Alegreya"', 'italic 400 16px "Alegreya"', '400 14px "Old Standard TT"', 'italic 400 14px "Old Standard TT"',
      '400 14px "IBM Plex Sans"', '400 13px "Commit Mono"', '400 14px "Bricolage Grotesque"'];
    Promise.all(faces.map(f => document.fonts.load(f))).catch(() => {}).then(route);
  };
})();
