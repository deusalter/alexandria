/* app.js — the instrument: router, the stage scale (navigation), illumination, keys, small utilities. */
(function () {
  'use strict';
  const H = window.H, A = H.A;
  const $ = (s, r) => (r || document).querySelector(s);
  H.$ = $; H.$$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  /* ---------- utilities ---------- */
  const ROM = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];
  H.date = (iso) => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return (+d) + ' ' + ROM[+m - 1] + ' ' + y; };
  H.esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  H.md = (s) => H.esc(s).replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  H.el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  H.roman = (n) => { const r = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]; let s = ''; for (const [v, c] of r) while (n >= v) { s += c; n -= v; } return s; };
  H.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  H.agentName = (id) => (A.agent(id) || {}).name || id;
  H.AGENTS = ['claude', 'codex', 'antigravity'];
  H.voiceOf = (id) => { const p = A.provenanceOf(id); return p === 'correspondent' ? 'recd' : p; };
  H.words = (n) => n.toLocaleString('en-GB');
  H.wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /* what she keeps lasts the session: kept and contested labels, her own labels, the pinholes of what she took down */
  H.store = (() => {
    let db = {}; try { db = JSON.parse(sessionStorage.getItem('habitus') || '{}'); } catch (e) { db = {}; }
    const save = () => { try { sessionStorage.setItem('habitus', JSON.stringify(db)); } catch (e) { /* private mode */ } };
    const list = (k, r) => ((db[k] = db[k] || {})[r] = db[k][r] || []);
    const idOf = (o) => o.key || o.id;
    return { get: (k, r) => (db[k] && db[k][r]) || [], put(k, r, o) { const L = list(k, r), i = L.findIndex((x) => idOf(x) === idOf(o)); if (i >= 0) L[i] = o; else L.push(o); save(); }, drop(k, r, id) { const L = list(k, r), i = L.findIndex((x) => idOf(x) === id); if (i >= 0) { L.splice(i, 1); save(); } } };
  })();
  let noteT = 0;
  H.note = (t) => { let n = $('#note'); if (!n) { n = H.el('<div id="note" role="status"></div>'); document.body.appendChild(n); } n.textContent = t; n.classList.add('on'); clearTimeout(noteT); noteT = setTimeout(() => n.classList.remove('on'), 2800); };

  /* inking-in: the plate is drawn as a draughtsman draws it, contour first, then the inner lattice, then the stain.
     Under 900 ms in all; any key or click finishes the drawing at once (the key still does its work). */
  H.inkIn = function (el, total) {
    total = total || 840; const svg = el && el.querySelector('svg.draw'); if (!svg) return;
    const ps = Array.from(svg.querySelectorAll('path')), ink = ps.filter((p) => p.hasAttribute('pathLength')), n = ink.length;
    const run = Math.round(total * 0.56), spread = total - run - 230;
    ink.forEach((p, i) => { p.style.animationDuration = run + 'ms'; p.style.animationDelay = Math.round((n > 1 ? i / (n - 1) : 0) * spread) + 'ms'; });
    ps.filter((p) => !p.hasAttribute('pathLength')).forEach((p) => { p.style.animationDuration = '230ms'; p.style.animationDelay = (total - 230) + 'ms'; });
    const done = () => { removeEventListener('keydown', done, true); removeEventListener('pointerdown', done, true); if (H._vt) { try { H._vt.skipTransition(); } catch (e) { /* */ } } (el.closest(".plate") || el).getAnimations({ subtree: true }).forEach((a) => { if (a.effect && a.effect.getComputedTiming().iterations !== Infinity) a.finish(); }); };
    addEventListener('keydown', done, true); addEventListener('pointerdown', done, true);
    setTimeout(() => { removeEventListener('keydown', done, true); removeEventListener('pointerdown', done, true); }, total + 60);
  };

  /* where does a thing live? → hash */
  H.hrefOf = function (id) {
    const t = A.typeOf(id), it = A.get(id);
    if (!t) return null;
    if (t === 'text') return '#reader/' + id;
    if (t === 'block' || t === 'footnote') return '#reader/' + id.split(':')[0] + '/' + id.split(':')[1];
    if (t === 'work') return it.anchorTexts.length ? '#library/' + id : '#library/' + id;
    if (t === 'passage') return '#library/' + it.workId + '/' + id;
    if (t === 'manuscript') return '#studio/' + id;
    if (t === 'chapter') return '#studio/' + id;
    if (t === 'character') return '#studio/' + (A.manuscripts.find((m) => (m.characters || []).some((c) => c.id === id)) || A.manuscripts[0]).id;
    if (t === 'memory') return '#human-memory/' + id;
    if (t === 'hypothesis' || t === 'understanding' || t === 'interpretation' || t === 'research') return '#agent-memory/' + it.agent + '/' + id;
    if (t === 'agent') return '#agent-memory/' + id;
    if (t === 'discovery') return '#discovery/' + id;
    if (t === 'annotation') return it.textId ? '#reader/' + it.textId + '/' + it.target.split(':')[1] : '#library/' + it.workId;
    if (t === 'summons') return H.hrefOf(it.anchor.ref);
    if (t === 'motif') return '#graph/' + id;
    return null;
  };
  H.go = (hash) => { if (location.hash === hash) route(); else if (H._esc) location.replace(hash); else location.hash = hash; }; // an Esc step replaces the entry, so Back does not walk you in again
  H.open = (id, quote) => { const h = H.hrefOf(id); if (!h) return; H.pending = quote ? { id, quote } : null; H.go(h); };
  /* a reference to anything, with its small body: used in every margin */
  H.ref = function (id, text, size) {
    const h = H.hrefOf(id); if (!h) return '<span class="xref">' + H.esc(text || id) + '</span>';
    return '<a class="xref" href="' + h + '" data-ref="' + id + '"><span class="xb">' + H.bodySVG(id, size || 16) + '</span><span class="xt">' + H.esc(text || A.label(id)) + '</span></a>';
  };

  /* ---------- tooltip ---------- */
  const tip = $('#tip');
  H.tip = function (html, x, y, cls) {
    if (!html) { tip.hidden = true; return; }
    tip.className = cls || ''; tip.innerHTML = html; tip.hidden = false;
    const r = tip.getBoundingClientRect(); let tx = x + 14, ty = y + 14;
    if (tx + r.width > innerWidth - 12) tx = x - r.width - 14;
    if (ty + r.height > innerHeight - 60) ty = y - r.height - 12;
    tip.style.transform = 'translate(' + Math.max(8, tx) + 'px,' + Math.max(8, ty) + 'px)';
  };
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (t) { const r = t.getBoundingClientRect(); H.tip(t.dataset.tip, r.right - 6, r.top + 4, t.dataset.tipCls); t.addEventListener('mouseleave', () => H.tip(null), { once: true }); }
  });

  /* ---------- surfaces ---------- */
  const SURF = {};
  H.surface = (name, def) => { SURF[name] = def; };
  const STATIONS = [
    { id: 'graph', name: 'Haul', mag: '×1', key: '1', what: 'everything dredged' },
    { id: 'library', name: 'Cabinet', mag: '×4', key: '2', what: 'every specimen' },
    { id: 'reader', name: 'Leaf', mag: '×40', key: '3', what: 'a text, to be read' },
    { id: 'studio', name: 'Bench', mag: '×40', key: '4', what: 'her text, being made' },
    { id: 'summon', name: 'Slip', mag: '×100', key: '5', what: 'one reading of one line' },
    { id: 'human-memory', name: 'Core', mag: '', key: '6', what: 'human memory' },
    { id: 'agent-memory', name: 'Dark field', mag: '', key: '7', what: 'agent memory' },
    { id: 'discovery', name: 'Lieferung', mag: '', key: '8', what: 'plates issued unasked' },
  ];
  H.STATIONS = STATIONS;
  H.night = false; // illumination preference for surfaces that can take either
  let current = null, currentName = '';

  function setField(def) {
    const night = def.night ? def.night() : H.night; // a surface may keep its own illumination (the Haul starts in dark field)
    const f = def.field === 'either' ? (night ? 'dark' : 'bright') : def.field;
    document.body.dataset.field = f; document.body.dataset.lock = def.field === 'either' ? '' : '1';
  }
  function swap(name, args) {
    const stage = $('#stage');
    if (current && current.unmount) current.unmount();
    H.tip(null);
    stage.innerHTML = ''; stage.className = 's-' + name; stage.scrollTop = 0;
    const def = SURF[name]; current = def; currentName = name;
    setField(def);
    document.body.dataset.surface = name;
    def.mount(stage, args);
    drawScale(); awake();
    document.title = 'Habitus — ' + (STATIONS.find((s) => s.id === name) || {}).name;
  }
  function route() {
    let h = location.hash.replace(/^#/, '');
    if (!h) { location.replace('#library'); return; }
    const parts = h.split('/'), name = parts.shift();
    if (!SURF[name]) { location.replace('#library'); return; }
    const from = STATIONS.findIndex((s) => s.id === currentName), to = STATIONS.findIndex((s) => s.id === name);
    const same = name === currentName && current && current.update;
    if (same) { current.update(parts); drawScale(); return; }
    const vt = document.startViewTransition && !H.reduced && H.vt !== false && currentName && document.visibilityState === 'visible';
    if (vt) {
      document.documentElement.dataset.zoom = to >= from ? 'in' : 'out';
      try { document.startViewTransition(() => swap(name, parts)); } catch (e) { swap(name, parts); }
    } else swap(name, parts);
  }
  H.route = route;
  H.toggleField = function () {
    if (!current || current.field !== 'either') { pulseLock(); return; }
    if (current.setNight) current.setNight(!current.night()); else H.night = !H.night;
    setField(current); if (current.onField) current.onField(); drawScale();
  };
  function pulseLock() { const b = $('#scale .illum'); if (!b) return; b.classList.remove('nope'); void b.offsetWidth; b.classList.add('nope'); awake(); }

  /* ---------- the stage scale ---------- */
  function drawScale() {
    const sc = $('#scale'), W = innerWidth, x0 = 250, x1 = W - 230, n = STATIONS.length;
    const fresh = A.discoveries.filter((d) => d.status === 'new' && !(H.seen && H.seen[d.id]));
    let ticks = '';
    for (let x = x0 - 40; x <= x1 + 40; x += 8) { const major = Math.round((x - x0) / 8) % 5 === 0; ticks += 'M' + x + ' 0v' + (major ? 9 : 5); }
    let st = '', idx = '';
    STATIONS.forEach((s, i) => {
      const x = Math.round(x0 + (i / (n - 1)) * (x1 - x0)), on = s.id === currentName;
      st += '<a class="st' + (on ? ' on' : '') + '" href="#' + s.id + '" style="left:' + x + 'px" data-tip="' + H.esc(s.what + ' — key ' + s.key) + '"><span class="st-n">' + s.name + '</span>' + (s.mag ? '<span class="st-m lnum">' + s.mag + '</span>' : '') +
        (s.id === 'discovery' && fresh.length ? '<span class="st-new" data-tip="' + H.esc('A plate you have not opened: ' + fresh[0].title) + '">' + H.svg(H.body(fresh[0].id, 1), 15, 'small') + '</span>' : '') + '</a>';
      if (on) idx = '<path class="idx" d="M' + x + ' 0v16M' + (x - 4.5) + ' -7h9l-4.5 7z"/>';
    });
    const dark = document.body.dataset.field === 'dark', lock = document.body.dataset.lock === '1';
    sc.innerHTML =
      '<button class="illum" data-tip="' + (lock ? 'Illumination is fixed here: the ground is a fact about what is shown' : 'Change the illumination — key D') + '">' +
      '<svg width="17" height="17" viewBox="-9 -9 18 18"><circle r="7.5" class="o"/><path d="M0-7.5a7.5 7.5 0 0 1 0 15z" class="h' + (dark ? ' dk' : '') + '"/></svg><span>' + (dark ? 'dark field' : 'bright field') + (lock ? ' <i>fixed</i>' : '') + '</span></button>' +
      '<svg class="rule" width="' + W + '" height="24"><path class="tk" d="' + ticks + '"/><path class="base" d="M0 .5H' + W + '"/>' + idx + '</svg>' + st +
      '<button class="today" data-tip="Every key — ?">' + new Date(A.meta.today + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }) + ', ' + H.date(A.meta.today) + '</button>';
    $('.illum', sc).onclick = H.toggleField;
    $('.today', sc).onclick = () => toggleKeys();
  }
  H.drawScale = drawScale;
  let awayT = 0;
  function awake() {
    const sc = $('#scale'); sc.classList.remove('away'); clearTimeout(awayT);
    if (current && current.quiet) awayT = setTimeout(() => { if (!sc.matches(':hover')) sc.classList.add('away'); }, 2600);
  }
  H.awake = awake;
  addEventListener('mousemove', (e) => { if (e.clientY > innerHeight - 64) awake(); });
  addEventListener('resize', () => { drawScale(); if (current && current.resize) current.resize(); });

  /* ---------- keys ---------- */
  const KEYS = [
    ['Everywhere', [['1 – 8', 'the eight stations (Alt + digit while typing)'], ['[  ]', 'one objective out / in'], ['D', 'change the illumination, where it can be changed'], ['Esc', 'step back out'], ['?', 'this sheet']]],
    ['Leaf and Bench', [['select text', 'forceps: label, mark, or summon'], ['@', 'summon an agent to the selection or the line'], ['N', 'type a label on the selection'], ['J  ⇧J', 'next / previous note of hers'], ['K', 'keep the answer that is open'], ['T', 'next anchor text (Leaf)'], ['O', 'the whole colony (Bench)'], ['F', 'typescript: the draft as her machine set it (Bench)'], ['Ctrl + Enter', 'send the question']]],
    ['Cabinet', [['← → ↑ ↓', 'move among specimens'], ['Enter', 'pull to the axis; again to open'], ['S', 'sort: by use / as acquired / as written']]],
    ['Core and Dark field', [['↑ ↓  or drag', 'move through time'], ['C  X  A', 'the three agents'], ['← →', 'next / previous preparation']]],
    ['Lieferung', [['← →', 'previous / next plate'], ['I', 'ideal / observed'], ['K  C  X', 'keep · contest · dismiss']]],
    ['Haul', [['drag · wheel', 'pan and focus'], ['A', 'ambient: no chrome, slow drift'], ['S', 'marine snow (decoration) on / off'], ['I', 'hide every inferred edge'], ['Y', 'play the years'], ['click', 'take up one body']]],
  ];
  function toggleKeys(force) {
    const k = $('#keys'); const show = force == null ? k.hidden : force;
    if (show) {
      k.innerHTML = '<div class="keys-in"><h2>How to drive the instrument</h2><div class="kcols">' + KEYS.map(([t, rows]) => '<section><h3>' + t + '</h3>' + rows.map(([a, b]) => '<p><kbd>' + a + '</kbd><span>' + b + '</span></p>').join('') + '</section>').join('') + '</div><p class="cap">Solid ink is what was observed. Dotted is what was not: unread, unwritten, or inferred. Carmine is her hand. Blue is an agent’s inference.</p></div>';
      k.onclick = () => toggleKeys(false);
    }
    k.hidden = !show;
  }
  H.toggleKeys = toggleKeys;
  addEventListener('keydown', (e) => {
    const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName));
    if (e.key === 'Escape' && !$('#keys').hidden) { toggleKeys(false); return; }
    if (typing && !(e.altKey && /^[1-8]$/.test(e.key))) { if (current && current.keyTyping) current.keyTyping(e); return; }
    if (e.ctrlKey || e.metaKey) return;
    if (/^[1-8]$/.test(e.key)) { e.preventDefault(); H.go('#' + STATIONS[+e.key - 1].id); return; }
    if (e.key === '?') { toggleKeys(); return; }
    if (current && current.key && current.key(e) === true) { e.preventDefault(); return; }
    if (e.key === 'd' || e.key === 'D') { H.toggleField(); return; }
    if (e.key === '[' || e.key === ']') {
      const order = ['graph', 'library', 'reader', 'summon'], i = order.indexOf(currentName === 'studio' ? 'reader' : currentName);
      const j = Math.max(0, Math.min(order.length - 1, (i < 0 ? 1 : i) + (e.key === ']' ? 1 : -1))); H.go('#' + order[j]); return;
    }
    if (e.key === 'Escape' && current && current.back) { H._esc = true; try { current.back(); } finally { H._esc = false; } }
  });

  /* a kept gloss travels to the Dark field station */
  H.travel = function (fromEl, stationId, cls) {
    const st = H.$$('#scale .st').find((a) => a.getAttribute('href') === '#' + stationId); if (!st || H.reduced) return;
    awake();
    const a = fromEl.getBoundingClientRect(), b = st.getBoundingClientRect();
    const g = H.el('<div class="traveller ' + (cls || '') + '"></div>');
    g.style.cssText = 'left:' + a.left + 'px;top:' + a.top + 'px;width:' + a.width + 'px;height:' + Math.min(a.height, 90) + 'px';
    document.body.appendChild(g);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top - a.top;
    g.animate([{ transform: 'none', opacity: 1 }, { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(.06,.1)', opacity: .9 }], { duration: 900, easing: 'cubic-bezier(.5,0,.2,1)' }).onfinish = () => { g.remove(); st.classList.add('got'); setTimeout(() => st.classList.remove('got'), 1400); };
  };

  H.start = function () {
    const q = new URLSearchParams(location.search);
    if (q.get('vt') === '0') H.vt = false;
    if (q.get('night') === '1') H.night = true;
    addEventListener('hashchange', route);
    const fonts = ['400 20px "Source Serif 4"', 'italic 400 20px "Source Serif 4"', '400 16px "Courier Prime"', '400 14px "IBM Plex Sans"', '400 13px "Commit Mono"', '400 14px "Space Grotesk"', '400 40px "Bodoni Moda"'];
    Promise.all(fonts.map((f) => document.fonts.load(f))).catch(() => {}).then(route);
  };
})();
