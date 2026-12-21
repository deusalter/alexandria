/* Alexandria shell — core: places, router, back stack, keys, theme registry.
   Everything a theme can change is in tokens (CSS) and slots (themes/<id>/theme.js).
   Everything here is the skeleton and is the same in every theme. */
(function () {
  'use strict';
  const A = window.ALEXANDRIA;

  // The places. Names are plain English and fixed by the skeleton; a theme may add an epithet only.
  const PLACES = [
    { id: 'library',      key: '1', name: 'Library',         line: 'Every book on her shelves and her three manuscripts. Choose one; Open reads it.' },
    { id: 'reader',       key: '2', name: 'Reader',          line: 'The book open. Her notes stand on the right, the agents on the left.' },
    { id: 'studio',       key: '3', name: 'Studio',          line: 'Her manuscripts, editable. The agents answer in the left margin.' },
    { id: 'human-memory', key: '4', name: 'Her memory',      line: 'Her own words through sixteen years: journals, letters, conversations. Never rewritten by a machine.' },
    { id: 'agent-memory', key: '5', name: 'Agents’ memory',  line: 'What each agent believes about her and her work. Its reading, fallible and revisable.' },
    { id: 'discovery',    key: '6', name: 'Discoveries',     line: 'Connections the agents found unasked. Keep, contest or dismiss them.' },
    { id: 'graph',        key: '7', name: 'Graph',           line: 'Everything at once.' },
  ];
  const SURFACE_OF = { summon: 'reader' };

  const AX = window.AX = {
    A, PLACES, themes: {}, themeOrder: [], surfaces: {},
    state: { theme: 'mordant', light: 'day', route: null, selection: null },
  };
  // One history. Every move is a real browser history entry carrying its index ({ ax: n }); the shell's
  // Back is the browser's back. AX.hist mirrors the entries (hash and the scroll she left there), kept
  // for the tab's session so a reload keeps Back working. AX.stack (the places behind her) is derived.
  AX.hist = []; AX.pos = 0;
  Object.defineProperty(AX, 'stack', { get() { return AX.hist.slice(0, AX.pos); } });

  // ---------- tiny DOM helpers ----------
  AX.h = function (tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') { for (const p in v) if (v[p] != null) { if (p.startsWith('--')) el.style.setProperty(p, String(v[p])); else el.style[p] = v[p]; } }
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  };
  AX.esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Light markdown used by the corpus: *italic* only.
  AX.md = s => AX.esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
  AX.date = iso => iso ? A.formatDate(iso) : '';
  AX.agentName = id => ({ claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' }[id] || id);
  AX.AGENTS = ['claude', 'codex', 'antigravity'];
  AX.store = {
    get(k, d) { try { const v = localStorage.getItem('alexandria.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('alexandria.' + k, JSON.stringify(v)); } catch (e) {} },
  };
  AX.toast = function (msg, ms = 2600) {
    const t = document.getElementById('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(AX._toast); AX._toast = setTimeout(() => { t.hidden = true; }, ms);
  };

  // ---------- graphs (registered by graph.js and by themes; themes load first) ----------
  AX.GRAPHS = {};
  AX.registerGraph = function (id, spec) { AX.GRAPHS[id] = Object.assign({ id }, spec); };

  // ---------- themes ----------
  AX.theme = function (manifest) { AX.themes[manifest.id] = manifest; AX.themeOrder.push(manifest.id); };
  // Light is remembered per theme. A theme that has never been chosen opens in its first condition,
  // so a night-first theme (conditions: ['night', 'day']) opens at night.
  AX.lightFor = function (id) {
    const t = AX.themes[id], l = AX.store.get('light.' + id, null);
    return t.conditions.includes(l) ? l : t.conditions[0];
  };
  AX.currentTheme = () => AX.themes[AX.state.theme];
  AX.setTheme = function (id, opts = {}) {
    if (!AX.themes[id]) return false;
    AX.state.theme = id;
    document.documentElement.dataset.theme = id;
    if (!opts.transient) AX.store.set('theme', id);
    const t = AX.themes[id];
    const l = AX.lightFor(id);
    if (l !== AX.state.light) AX.setLight(l, Object.assign({}, opts, { noRender: true, transient: true }));
    AX.themeLabel(t);
    AX.renderPlaces();
    AX.render({ keepScroll: true });
    return true;
  };
  AX.toggleLight = function () {
    const t = AX.currentTheme();
    if (t.conditions.length < 2) { AX.toast(t.name + ' has one condition only: ' + t.conditions[0] + '.'); return; }
    AX.setLight(AX.state.light === 'day' ? 'night' : 'day');
  };
  AX.setLight = function (light, opts = {}) {
    const t = AX.currentTheme();
    if (!t.conditions.includes(light)) return false;
    AX.state.light = light; document.documentElement.dataset.light = light;
    if (!opts.transient) AX.store.set('light.' + t.id, light);
    if (!opts.noRender) AX.render({ keepScroll: true });
    return true;
  };
  // Slots: a theme may bring its own component; the skeleton provides a plain fallback.
  AX.slot = function (name, el, ctx) {
    const t = AX.currentTheme(), fn = t.slots && t.slots[name];
    el.dataset.slot = name;
    if (fn) { try { fn(el, ctx, AX); return true; } catch (e) { console.error('slot', name, e); el.innerHTML = ''; } }
    if (AX.fallbackSlots[name]) AX.fallbackSlots[name](el, ctx, AX);
    return false;
  };
  AX.fallbackSlots = {};

  // ---------- router ----------
  AX.parse = function (hash) {
    const h = (hash || '').replace(/^#/, '') || 'library';
    const [path, q] = h.split('?');
    const parts = path.split('/');
    const place = parts[0];
    return { place, surface: SURFACE_OF[place] || place, arg: parts.slice(1).join('/') || null, query: new URLSearchParams(q || ''), hash: '#' + h };
  };
  AX.bookName = function (id) {
    const t = id && A.get(String(id).split('?')[0]); if (!t) return '';
    const w = t.workId ? (A.get(t.workId) || t) : t;
    return w.short || w.title || '';
  };
  AX.placeName = function (r) {
    const p = PLACES.find(p => p.id === r.surface); if (!p) return 'Library';
    let s = p.name;
    // The book, not a locator: "Reader · Phaedrus", not "Reader · 274b–277a".
    if (r.surface === 'reader') { const b = AX.bookName(r.arg || (AX.lastText ? AX.lastText('reader') : '')); if (b) s += ' · ' + b; }
    if (r.surface === 'studio') { const c = A.get(r.arg || (AX.lastText ? AX.lastText('studio') : 'ms-unlit/07')); const m = c && (c.manuscriptId ? A.get(c.manuscriptId) : c); if (m && m.title) s += ' · ' + m.title; }
    if (r.surface === 'agent-memory' && r.arg) s += ' · ' + AX.agentName(r.arg.split('/')[0]);
    if (r.surface === 'human-memory' && r.arg) { const m = A.get(r.arg); if (m) s += ' · ' + AX.date(m.date); }
    return s;
  };
  const saveHist = () => { try { sessionStorage.setItem('alexandria.hist', JSON.stringify({ hist: AX.hist, pos: AX.pos })); } catch (e) {} };
  const leaveMark = () => { const cur = AX.hist[AX.pos]; if (cur && AX.state.route && cur.hash === AX.state.route.hash) cur.scroll = AX.scrollTop(); };
  AX.go = function (hash, opts = {}) {
    if (!hash.startsWith('#')) hash = '#' + hash;
    if (hash === location.hash) { AX.render(); return; }
    leaveMark();
    if (opts.replace) { AX.hist[AX.pos] = { hash, scroll: 0 }; history.replaceState({ ax: AX.pos }, '', hash); }
    else { AX.pos++; AX.hist.length = AX.pos; AX.hist[AX.pos] = { hash, scroll: 0 }; history.pushState({ ax: AX.pos }, '', hash); }
    saveHist(); route(null);
  };
  AX.back = function () {
    if (AX.pos <= 0) { AX.toast('Nothing to go back to: this is where you started.'); return; }
    history.back();
  };
  AX.scrollTop = () => { const s = document.querySelector('#main .scroller'); return s ? s.scrollTop : 0; };
  function route(restore) {
    const r = AX.parse(location.hash);
    if (AX.state.route && AX.state.route.hash === r.hash && restore == null) return;
    AX._restore = restore;
    AX.state.route = r;
    AX.render();
  }
  // Browser back / forward, a link in the page, or a hash typed by hand: all land here.
  AX.onRoute = function () {
    const st = history.state, here = location.hash || '#library';
    if (st && typeof st.ax === 'number' && AX.hist[st.ax] && AX.hist[st.ax].hash === here) {
      if (st.ax === AX.pos && AX.state.route && AX.state.route.hash === here) return;
      leaveMark(); AX.pos = st.ax; saveHist();
      route(AX.hist[AX.pos].scroll || 0);
      return;
    }
    if (AX.state.route && AX.state.route.hash === here) return;
    // A new entry the browser made (a link): number it and add it after where she is.
    leaveMark(); AX.pos++; AX.hist.length = AX.pos; AX.hist[AX.pos] = { hash: here, scroll: 0 };
    history.replaceState({ ax: AX.pos }, '', here); saveHist();
    route(null);
  };
  window.addEventListener('popstate', AX.onRoute);
  window.addEventListener('hashchange', AX.onRoute);
  AX.initHistory = function () {
    const here = location.hash || '#library';
    let saved = null; try { saved = JSON.parse(sessionStorage.getItem('alexandria.hist') || 'null'); } catch (e) {}
    const st = history.state;
    if (saved && st && typeof st.ax === 'number' && saved.hist[st.ax] && saved.hist[st.ax].hash === here) { AX.hist = saved.hist; AX.pos = st.ax; }
    else { AX.hist = [{ hash: here, scroll: 0 }]; AX.pos = 0; history.replaceState({ ax: 0 }, '', here); }
    saveHist();
  };

  // ---------- head ----------
  AX.themeLabel = function (t) {
    document.getElementById('theme-name').textContent = t.short || t.name;
    document.getElementById('theme-btn').setAttribute('aria-label', 'Theme: ' + (t.short || t.name));
    const sw = t.swatch || {}, chips = sw.chips || [sw.ground, sw.ink, sw.accent].filter(Boolean);
    const c = document.getElementById('theme-chip'); c.innerHTML = ''; chips.forEach(x => c.append(AX.h('i', { style: { background: x } })));
  };
  // The head never leaves the screen: it condenses step by step until it fits (below about 1200 px it
  // starts condensed). Whatever a theme's fonts do, the check is made on the head as drawn.
  AX.fitHead = function () {
    const html = document.documentElement, row = document.querySelector('#head .head-row'); if (!row) return;
    // Overflow, a control past the edge, or two neighbours drawn over each other (a theme's letter-spacing
    // or fixed widths can make the open-text labels run into the next place).
    const clash = () => {
      const els = [...row.querySelectorAll('#places .place, .tool')].filter(e => e.offsetParent !== null);
      for (let i = 1; i < els.length; i++) {
        const a = els[i - 1], b = els[i].getBoundingClientRect();
        if (Math.abs(a.getBoundingClientRect().top - b.top) > 20) continue;
        const ends = [a, ...a.querySelectorAll('.sub')].map(e => e.getBoundingClientRect().right);
        if (Math.max(...ends) > b.left + 1) return true;
      }
      return false;
    };
    const over = () => row.scrollWidth > row.clientWidth + 1 || [...row.querySelectorAll('.tool')].some(b => b.getBoundingClientRect().right > innerWidth - 2) || clash();
    // Two dials. data-sub: the open texts beside Reader and Studio (full: book and place; book: the book only;
    // none). data-head: the tools (w: words; s1: short words; s2: tighter; s3: Back names the place only; s4: no wordmark; c1: icons; c2: swatch; c3: Back
    // arrow only; c4: no wordmark). At 1280 and wider the open book is always named (full, then book only)
    // and the tools give way instead; below 1280 the names go first and the words last.
    const wide = innerWidth >= 1280;
    const steps = wide
      ? [['full', 'w'], ['book', 'w'], ['book', 's1'], ['book', 's2'], ['book', 's3'], ['book', 's4'], ['book', 'c1'], ['book', 'c2'], ['book', 'c3'], ['book', 'c4']]
      : [['book', 'w'], ['none', 'w'], ['none', 's1'], ['none', 's2'], ['none', 's3'], ['none', 's4'], ['none', 'c1'], ['none', 'c2'], ['none', 'c3'], ['none', 'c4']];
    let lv = 0;
    const set = () => { html.dataset.sub = steps[lv][0]; html.dataset.head = steps[lv][1]; };
    set();
    while (over() && lv < steps.length - 1) { lv++; set(); }
  };
  // --ax-scale: 1 up to 1600 px wide, growing to 1.5 at 2560 (never more than the height allows), so a large
  // monitor shows a larger library, not a small one in a corner. Themes read it (calc(... * var(--ax-scale))).
  AX.scale = 1;
  AX.setScale = function () {
    const s = Math.max(1, Math.min(1 + (innerWidth - 1600) / 1920, innerHeight / 900, 1.5));
    AX.scale = Math.round(s * 1000) / 1000;
    document.documentElement.style.setProperty('--ax-scale', AX.scale);
  };
  AX.setScale();
  addEventListener('resize', () => { AX.setScale(); AX.fitHead(); });
  if (document.fonts) document.fonts.ready.then(() => AX.fitHead());
  AX.renderPlaces = function () {
    const nav = document.getElementById('places'); nav.innerHTML = '';
    const r = AX.state.route || AX.parse(location.hash);
    const t = AX.currentTheme();
    for (const p of PLACES) {
      const here = p.id === r.surface;
      const ep = t.epithets && t.epithets[p.id];
      const sub = openText(p.id);
      nav.append(AX.h('a', { href: '#' + p.id, class: 'place' + (here ? ' here' : ''), 'aria-current': here ? 'page' : null, title: (sub ? p.name + ': ' + sub.textContent + '. ' : '') + p.line + ' (' + p.key + ')' },
        AX.h('span', { class: 'n' }, p.key), ' ', AX.h('span', { class: 'nm' }, p.name), sub));
    }
    const prev = AX.stack[AX.stack.length - 1];
    const b = document.getElementById('back');
    // Destination first: the place she will land in is what the label is for.
    // .bl-place the place, .bl-more ' · the book' (dropped at the tightest word step, s3; the spoken name keeps it)
    const bl = document.getElementById('back-label'); bl.innerHTML = '';
    if (!prev) bl.textContent = 'Back';
    else { const full = AX.placeName(AX.parse(prev.hash)), i = full.indexOf(' · '); bl.append(AX.h('span', { class: 'bl-place' }, i < 0 ? full : full.slice(0, i)), i < 0 ? '' : AX.h('span', { class: 'bl-more' }, full.slice(i))); }
    b.title = prev ? 'Back to ' + AX.placeName(AX.parse(prev.hash)) + ' (Alt+←)' : 'Nothing to go back to';
    b.setAttribute('aria-label', prev ? 'Back to ' + AX.placeName(AX.parse(prev.hash)) : 'Back');
    b.disabled = !prev;
    AX.fitHead();
  };

  // Under Reader and Studio: the text each will open (what she had open last).
  function openText(id) {
    if (!AX.lastText || !['reader', 'studio'].includes(id)) return null;
    const x = A.get(AX.lastText(id)); if (!x) return null;
    let book, loc = '';
    if (id === 'studio') { const ms = A.get(x.manuscriptId); book = ms ? ms.title : ''; if (x.n) loc = ' · ' + x.n; }
    else { const w = x.workId ? A.get(x.workId) : x; book = w.short || w.title; if (x.short && x.workId) loc = ' · ' + x.short; }
    // .sb the book (always shown at 1280 and wider), .sl the place in it (dropped first)
    return AX.h('span', { class: 'sub sub-' + id }, AX.h('span', { class: 'sb' }, book), loc ? AX.h('span', { class: 'sl' }, loc) : null);
  }
  // The place title block: same position on every surface.
  AX.where = function (placeId, extra) {
    const p = PLACES.find(x => x.id === placeId); const t = AX.currentTheme();
    // At rest: the name only. A theme's epithet for the place is shown in Help, not here.
    return AX.h('div', { class: 'where' },
      AX.h('h1', { class: 'place-title', 'data-text': p.name }, p.name),
      extra || null);
  };

  // ---------- render ----------
  AX.render = function (opts = {}) {
    const r = AX.state.route || AX.parse(location.hash);
    AX.state.route = r;
    const main = document.getElementById('main');
    const keep = opts.keepScroll ? AX.scrollTop() : null;
    document.documentElement.dataset.surface = r.surface;
    if (AX.closeSummon) AX.closeSummon(true);
    if (AX._activePage && AX._activePage.cleanup) AX._activePage.cleanup();
    if (AX.graphHost && r.surface !== 'graph') AX.graphHost.hide();
    AX._activePage = null; AX.focusTarget = null;
    main.innerHTML = '';
    AX.keyHandlers = [];
    const fn = AX.surfaces[r.surface] || AX.surfaces.library;
    try { fn(main, r); } catch (e) { console.error(e); main.append(AX.h('p', { class: 'err' }, 'This place failed to draw: ' + e.message)); }
    AX.renderPlaces();
    const orn = document.getElementById('ornament'); orn.innerHTML = '';
    AX.slot('ornament', orn, { surface: r.surface, light: AX.state.light });
    const t = AX.currentTheme(); if (t.decorate) try { t.decorate(main, { surface: r.surface, light: AX.state.light }, AX); } catch (e) { console.error(e); }
    if (AX.hand) AX.hand.applyLayout();
    const scroll = AX._restore != null ? AX._restore : keep != null ? keep : AX.textScroll ? AX.textScroll(r) : null;
    AX._restore = null;
    if (scroll != null) requestAnimationFrame(() => { const s = main.querySelector('.scroller'); if (s) s.scrollTop = scroll; });
    else { const s = main.querySelector('.scroller'); if (s) s.scrollTop = 0; }
    document.body.classList.remove('quiet');
  };

  // ---------- keys (one table for every place and theme) ----------
  AX.KEYS = [
    ['1 – 7', 'Go to a place (Library, Reader, Studio, Her memory, Agents’ memory, Discoveries, Graph)'],
    ['Alt + ←', 'Back to exactly where you were'],
    ['[  ]', 'Previous / next: book, chapter, entry, discovery or agent'],
    ['@', 'Ask an agent — about the passage, or to arrange any place'],
    ['N', 'Write a note on the selection (in her hand, on the right)'],
    ['K  C  X', 'Keep, contest or dismiss what an agent offered'],
    ['/', 'Find (in the Library: a title, author or motif)'],
    ['Enter', 'Open the selected thing'],
    ['Esc', 'Close whatever is open; leave the text you are typing in'],
    ['T', 'Next theme (also in the Theme menu)'],
    ['D', 'Day / night, if the theme has both (also in the Theme menu)'],
    ['Shift + D', 'Graph decoration on / off (on Graph)'],
    ['H', 'What the agents changed in the interface'],
    ['U', 'Hold: the interface as it was before any agent touched it'],
    ['G', 'Go to: find a book, a note, a memory, a discovery or a place; recent places'],
    ['?', 'This sheet'],
  ];
  AX.toggleKeys = function (show) {
    const k = document.getElementById('keys');
    show = show == null ? k.hidden : show;
    if (show) {
      k.innerHTML = '';
      // The one help control: keys, and how to read what is on screen. Nothing of this stands on a surface.
      const t = AX.currentTheme(), r = AX.state.route || {};
      const p = PLACES.find(x => x.id === r.surface);
      const ep = p && t.epithets && t.epithets[p.id];
      const gname = r.surface === 'graph' && AX.graphHost && AX.graphHost.spec() ? AX.graphHost.spec().name : null;
      k.append(...[AX.h('div', { class: 'keys-head' }, AX.h('h2', null, 'Help'),
          AX.h('button', { type: 'button', class: 'x keys-close', 'aria-label': 'Close help', onclick: () => AX.toggleKeys(false) }, 'Esc ×')),
        p ? AX.h('p', { class: 'kp' }, AX.h('b', null, p.name + (gname ? ': ' + gname : ep ? ' (' + t.name + ': ' + ep + ')' : '') + '. '), p.line) : null,
        r.surface === 'graph' && AX.graphLegend ? AX.graphLegend() : null,
        AX.h('p', { class: 'kp' }, AX.h('b', null, 'Whose words. '), 'The book is set as the book. Her words stand on the right, in her hand. An agent’s words stand on the left, under its name; a number beside them is its confidence.'),
        AX.h('p', { class: 'kp' }, AX.h('b', null, 'The agents’ hand (H). '), 'What the agents changed in how things are shown. Presentation only, never her words; hold U to see it as it was.'),
        t.reading ? AX.h('p', { class: 'kp' }, AX.h('b', null, t.name + '. '), t.reading) : null,
        AX.h('h2', null, 'Keys'),
        AX.h('table', null, AX.KEYS.map(([a, b]) => AX.h('tr', null, AX.h('th', null, a), AX.h('td', null, b)))),
        AX.h('p', { class: 'kp' }, 'The same in every place and theme. While typing, hold Alt with a key. Esc closes this.')].filter(Boolean));
    }
    k.hidden = !show;
  };
  const typing = e => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };
  AX.keyHandlers = []; // surfaces push {key, fn} for the current render; cleared on render
  // Typing with nothing to type into must not drive the interface: a printable key within 0.7 s of
  // another is typing, and is ignored; T, D and H wait a moment and are dropped if typing follows.
  let lastPrintable = -1000, pending = null;
  function typingBurst(e) {
    if (e.key.length !== 1) { if (!/^(Shift|Alt|Control|Meta|CapsLock)$/.test(e.key)) lastPrintable = -1000; return false; }
    if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return false;
    const now = performance.now(), near = now - lastPrintable < 700; lastPrintable = now;
    if (near && pending) { clearTimeout(pending); pending = null; }
    return near;
  }
  const later = fn => { clearTimeout(pending); pending = setTimeout(() => { pending = null; fn(); }, 380); };
  document.addEventListener('keydown', e => {
    if (menuKeys(e)) return;
    if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); AX.back(); return; }
    const inText = typing(e);
    if (inText && !e.altKey) {
      if (e.key === 'Escape') { e.target.blur(); }
      return;
    }
    if (e.ctrlKey || e.metaKey) return;
    if (!e.altKey && typingBurst(e)) return;
    if ((e.key === 'u' || e.key === 'U') && !e.altKey) { if (!e.repeat) AX.hand && AX.hand.untouched(true); e.preventDefault(); return; }
    const k = e.key;
    if (k === 'Escape') {
      if (AX.gotoOpen && AX.gotoOpen()) return AX.goto(false);
      if (!document.getElementById('keys').hidden) return AX.toggleKeys(false);
      if (!document.getElementById('theme-menu').hidden) return AX.themeMenu(false);
      if (AX.commissionOpen && AX.commissionOpen()) { AX.commissionMenu(false); const cb = document.getElementById('commission-btn'); if (cb) cb.focus(); return; }
      const gm = document.getElementById('graph-menu'); if (gm && !gm.hidden) { AX.graphMenu(false); const b = document.querySelector('.graph-btn'); if (b) b.focus(); return; }
      if (AX.graphSelClose && AX.graphSelClose()) return;
      if (AX.summonOpen && AX.summonOpen()) return AX.closeSummon();
      if (!document.getElementById('hand').hidden) return AX.hand.toggle(false);
      return;
    }
    if (/^[1-7]$/.test(k) || (e.altKey && /^Digit[1-7]$/.test(e.code))) { const n = +(k.match(/\d/) ? k : e.code.slice(5)); e.preventDefault(); AX.go('#' + PLACES[n - 1].id); return; }
    if (k === '?') { AX.toggleKeys(); return; }
    if (k === 't' || k === 'T') { later(() => { const i = AX.themeOrder.indexOf(AX.state.theme); AX.userSetTheme(AX.themeOrder[(i + 1) % AX.themeOrder.length]); }); return; }
    if ((k === 'd' || k === 'D') && e.shiftKey && !e.altKey && AX.state.route && AX.state.route.surface === 'graph' && AX.graphHost && AX.graphHost.shown) { e.preventDefault(); AX.graphHost.forwardD(); return; }
    if (k === 'd' || k === 'D') { later(AX.toggleLight); return; }
    if (k === 'h' || k === 'H') { later(() => AX.hand.toggle()); return; }
    if (k === 'g' || k === 'G') { e.preventDefault(); AX.goto && AX.goto(true); return; }
    if (k === '@') { e.preventDefault(); AX.summon && AX.summon(); return; }
    for (const hnd of AX.keyHandlers) if (hnd.key.includes(k)) {
      if (k === 'Enter') {
        const ae = document.activeElement;
        if (ae && ae !== document.body && ae !== document.documentElement && ae.id !== 'main' && !ae.classList.contains('shelf') &&
          ae.matches && ae.matches('a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="option"], [role="tab"]')) return;
      }
      e.preventDefault(); hnd.fn(e); return;
    }
  });
  document.addEventListener('keyup', e => { if (e.key === 'u' || e.key === 'U') AX.hand && AX.hand.untouched(false); });
  AX.onKey = (keys, fn) => AX.keyHandlers.push({ key: keys, fn });

  // ---------- theme menu ----------
  AX.userSetTheme = function (id) { menuFrom = null; AX.setTheme(id); AX.hand && AX.hand.userChangedTheme(id); AX.toast('Theme: ' + AX.themes[id].name); };
  // Name and swatch only, in a grid. Arrow keys move through it and show each theme as they go;
  // Enter keeps the one shown, Esc goes back to the one before.
  let menuFrom = null;
  AX.themeMenu = function (show) {
    const m = document.getElementById('theme-menu');
    show = show == null ? m.hidden : show;
    if (show) {
      m.innerHTML = ''; menuFrom = AX.state.theme;
      for (const id of AX.themeOrder) {
        const t = AX.themes[id], sw = t.swatch || {};
        const chips = sw.chips || [sw.ground, sw.ink, sw.accent].filter(Boolean);
        m.append(AX.h('button', { class: 'theme-opt' + (id === AX.state.theme ? ' on' : ''), 'data-id': id, role: 'menuitemradio', 'aria-checked': id === AX.state.theme ? 'true' : 'false',
          onclick: () => { menuFrom = null; AX.themeMenu(false); AX.userSetTheme(id); } },
          AX.h('span', { class: 'swatch' }, chips.map(c => AX.h('i', { style: { background: c } }))),
          AX.h('span', { class: 'tn' }, t.name, id === AX.themeOrder[0] ? AX.h('small', null, 'default') : null)));
      }
      // Light, for the mouse: the theme's own condition names where it has them.
      const ct = AX.currentTheme();
      m.append(AX.h('div', { class: 'light-row', role: 'group', 'aria-label': 'Light' }, ['day', 'night'].map(l => AX.h('button', {
        class: 'light-opt' + (AX.state.light === l ? ' on' : ''), 'aria-pressed': AX.state.light === l ? 'true' : 'false', disabled: !ct.conditions.includes(l),
        onclick: e => { e.stopPropagation(); menuFrom = null; AX.setLight(l); AX.themeMenu(false); } },
        l === 'day' ? 'Day' : 'Night', ct.conditionNames && ct.conditionNames[l] && ct.conditionNames[l].toLowerCase() !== l ? AX.h('small', null, ct.conditionNames[l]) : null))));
      m.hidden = false;
      const on = m.querySelector('.theme-opt.on'); if (on) on.focus({ preventScroll: true });
      return;
    }
    if (m.hidden) return;
    m.hidden = true;
    // Closed without choosing: put back the theme she had.
    if (menuFrom && menuFrom !== AX.state.theme) AX.setTheme(menuFrom, { transient: true });
    menuFrom = null;
  };
  function menuKeys(e) {
    const m = document.getElementById('theme-menu'); if (m.hidden) return false;
    const opts = [...m.querySelectorAll('.theme-opt')]; if (!opts.length) return false;
    const cols = Math.max(1, Math.round(m.clientWidth / opts[0].offsetWidth));
    let i = opts.indexOf(document.activeElement); if (i < 0) i = opts.findIndex(o => o.classList.contains('on'));
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (step) {
      e.preventDefault();
      const j = Math.max(0, Math.min(opts.length - 1, i + step)); if (j === i) return true;
      opts[j].focus({ preventScroll: true });
      AX.setTheme(opts[j].dataset.id, { transient: true });
      // the menu is rebuilt by nothing; mark the shown one
      opts.forEach(o => o.classList.toggle('on', o === opts[j]));
      return true;
    }
    if (e.key === 'Enter' && !(document.activeElement && document.activeElement.classList.contains('theme-opt'))) return false;
    if (e.key === 'Enter') { e.preventDefault(); const id = opts[Math.max(0, i)].dataset.id; menuFrom = null; AX.themeMenu(false); AX.userSetTheme(id); return true; }
    if (e.key === 'Escape') { e.preventDefault(); AX.themeMenu(false); return true; }
    return false;
  }

  AX.boot = function () {
    const q = new URLSearchParams(location.search);
    if (q.has('fresh')) { try { sessionStorage.removeItem('alexandria.hist'); } catch (e) {} try { Object.keys(localStorage).filter(k => k.startsWith('alexandria.')).forEach(k => localStorage.removeItem(k)); } catch (e) {} }
    const theme = q.get('theme') || AX.store.get('theme', AX.themeOrder[0]);
    AX.state.theme = AX.themes[theme] ? theme : AX.themeOrder[0];
    document.documentElement.dataset.theme = AX.state.theme;
    const t = AX.currentTheme();
    const light = q.get('light');
    AX.state.light = t.conditions.includes(light) ? light : AX.lightFor(AX.state.theme);
    document.documentElement.dataset.light = AX.state.light;
    AX.themeLabel(t);
    document.getElementById('back').onclick = AX.back;
    document.getElementById('theme-btn').onclick = e => { e.stopPropagation(); AX.themeMenu(); };
    document.getElementById('hand-btn').onclick = () => AX.hand.toggle();
    document.getElementById('keys-btn').onclick = e => { e.stopPropagation(); AX.toggleKeys(); };
    // Skip to the page: past the head, to where the place's work is (the Open button, the evidence, the text).
    document.getElementById('skip').onclick = () => {
      const main = document.getElementById('main');
      const t = (AX.focusTarget && AX.focusTarget()) || main.querySelector('.page a[href], .page button:not([disabled]), .page [tabindex="0"]') || main;
      document.body.classList.remove('quiet'); t.focus();
    };
    document.getElementById('ask').onclick = () => AX.summon && AX.summon();
    document.addEventListener('click', e => {
      if (!e.target.closest('#theme-switch')) AX.themeMenu(false);
      if (!document.getElementById('keys').hidden && !e.target.closest('#keys, #keys-btn')) AX.toggleKeys(false);
    });
    // Navigation gets out of the way while reading: quiet after scrolling down, back on pointer near the top.
    document.addEventListener('scroll', e => {
      const s = e.target; if (!s.classList || !s.classList.contains('scroller')) return;
      const r = AX.state.route; if (!r || !['reader', 'studio'].includes(r.surface)) return;
      // Quiet while reading on; back as soon as she scrolls up, or reaches into the head by key or pointer.
      const up = s.scrollTop < (s._axLast || 0) - 4; s._axLast = s.scrollTop;
      if (s.scrollTop <= 140 || up) document.body.classList.remove('quiet'); else if (s.scrollTop > 140) document.body.classList.add('quiet');
    }, true);
    document.addEventListener('mousemove', e => { if (e.clientY < 70) document.body.classList.remove('quiet'); });
    document.getElementById('head').addEventListener('focusin', () => document.body.classList.remove('quiet'));
    AX.hand.init();
    // A first-visit hint that fades; never shown again.
    if (!AX.store.get('hinted', false) && !q.has('nohint')) { AX.store.set('hinted', true); setTimeout(() => AX.toast('Press ? for help and keys.', 4200), 900); }
    if (!location.hash) history.replaceState(null, '', '#library');
    AX.initHistory();
    route(null);
  };
})();
