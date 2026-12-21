/* Alexandria shell — the Graph place.
   A graph's frame is created the first time it is shown and kept alive after (hidden, never reloaded),
   so coming back is instant. A graph an agent has arranged keeps its frame when she changes graph, so
   the arrangement is still there when she returns (up to KEEP frames; the oldest is let go after that).
   The five standalone graphs are embedded with ?embed=1&hosted=1 (none of their own chrome) and spoken
   to by postMessage:
     { type:'graph.direct', list } → { type:'graph.directed', ok, applied, refused:[{index, verb, reason}] }
     { type:'graph.control', op:'revert'|'untouched'|'stepBack'|'legend', on } → { type:'graph.controlled', op, ok }
   The directions' own graphs are embedded as they are, with their own navigation hidden from outside
   (spec.hide) and their layout adjusted from outside (spec.css). */
(function () {
  'use strict';
  const { h } = AX;

  // Step back: one agent request is one step in every graph; the shell sends one stepBack per request.
  // The agents' requests for a graph are composed by that graph's own composer (same origin), so
  // every directive is one the graph accepts. Each Antigravity answer carries one directive the graph
  // itself refuses, so the refusal is in the graph's own words.
  const standalone = (id, name, o) => Object.assign({ name, url: `../graphs/${id}/index.html?embed=1&hosted=1`, embed: true }, o);
  // Skip any id a theme has already registered so theme registrations are never overwritten.
  const reg = (id, spec) => { if (!AX.GRAPHS[id]) AX.registerGraph(id, spec); };
  const STANDALONE = ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'];
  Object.entries({
    'mordant-plant': {
      name: 'The plant', url: '../directions/04-illuminated/index.html?hud=0#graph', hide: '#sprig, #whereami',
      syncLight: (win, night) => {
        try {
          if (win && win.MX && typeof win.MX.setNight === 'function' && !!win.MX.night !== night) win.MX.setNight(night);
        } catch (e) {}
      },
    },
    'atlas-wall': { name: 'The wall', url: '../directions/03-atlas/index.html#graph?hud=0', hide: '#rebate, .blab .s' },
    'proof-chart': { name: 'The chart', url: '../directions/01-dither/index.html?hud=0#graph', hide: '#slug, #ladder' },
    'haul': { name: 'The Haul', url: '../directions/02-tafel/index.html?hud=0#graph', hide: '#scale', css: '.ps { inset: 0 !important; }' },
    celestial: standalone('celestial', 'Uranographia', {
      compose: (G, a) => G.plan(a, 'light'),
      refusal: { verb: 'ink', target: null, params: { condition: 'night', stars: 'violet' } },
      reasons: { claude: 'Its subject lifted; the rest recede.', codex: 'A chart plate, echoes weighted.', antigravity: 'A violet night; stars to match.' } }),
    cloisonne: standalone('cloisonne', 'Cloisonné', {
      compose: (G, a) => { const r = G.requests(a); return (r.find(x => x.id === 'light') || r[0]).directives; },
      refusal: { verb: 'promote', params: { scale: 1.6 } }, refusalTarget: true,
      reasons: { claude: 'An evening lantern behind it.', codex: 'Noon light, the panes counted.', antigravity: 'A night lantern, and its panes larger.' } }),
    murmuration: standalone('murmuration', 'Murmuration', {
      compose: (G, a) => G.compose(a, 'light'),
      refusal: { verb: 'stream', target: { from: 'Shipwreck', to: 'Signal' }, params: {} },
      reasons: { claude: 'Late dusk; one flock gilded.', codex: 'A clear sky; the flock counted.', antigravity: 'Blue hour, weather, and a stream.' } }),
    pixelfield: standalone('pixelfield', 'Pixelfield', {
      compose: (G, a) => G.plan(a, 'isolate'),
      refusal: { verb: 'ink', target: null, params: { ink: 'gold' } },
      reasons: { claude: 'The rest thinned; the motif framed.', codex: 'Its three bridges, framed and counted.', antigravity: 'Gathered, masked, and inked in gold.' } }),
    planet: standalone('planet', 'Planet', {
      agentKey: { claude: 'claude-code' },
      compose: (G, a) => G.compose('present', a),
      refusal: { verb: 'raise', params: { by: 1.5 } }, refusalTarget: true, refusalNative: true,
      reasons: { claude: 'Evening sun; its range named.', codex: 'Noon, graticule, measured names.', antigravity: 'From orbit, and the range raised.' } }),
  }).forEach(([id, spec]) => reg(id, spec));
  // Hosted enhancements for theme-registered direction graphs (merged without overwriting theme entries):
  // 1. Keep selection cards visible when ?hud=0 hides the direction's own navigation/HUD.
  const addCss = (id, extra) => {
    const g = AX.GRAPHS[id];
    if (!g) return;
    g.css = (g.css ? g.css + '\n' : '') + extra;
  };
  addCss('tacet-score', '.nohud .ginfo:not([hidden]) { display: block !important; }');
  addCss('fairsheet-chart', '.gc.nohud .gc-note:not([hidden]) { display: block !important; }');
  addCss('legenda-bestiary', '.fold.nohud .fold-card.on { display: block !important; }');
  addCss('lucubration-night', 'body.nohud .gr-info.on { display: block !important; position: fixed !important; left: 24px !important; right: auto !important; top: auto !important; bottom: 24px !important; width: min(360px, calc(100vw - 48px)) !important; max-height: calc(100vh - 48px) !important; overflow-y: auto !important; background: var(--ground, #15120E) !important; color: var(--book, #D3CAB7) !important; border: 1px solid var(--dim, rgba(211, 202, 183, .45)) !important; padding: 14px 16px !important; box-shadow: 0 10px 28px rgba(0, 0, 0, .38) !important; z-index: 20 !important; opacity: 1 !important; }');
  addCss('engine-planisphere', 'body.nohud .pl-field:has(.pl-card.on) { display: block !important; pointer-events: none !important; z-index: 20 !important; }\nbody.nohud .pl-field > :not(.pl-card) { display: none !important; }\nbody.nohud .pl-card.on { position: absolute !important; left: calc(424px * var(--fs, 1) + 12%) !important; right: auto !important; top: auto !important; bottom: 15% !important; width: 340px !important; max-height: 55% !important; overflow-y: auto !important; background: var(--paper) !important; color: var(--ink) !important; padding: 14px 16px !important; border: 1px solid var(--ink) !important; box-shadow: 0 10px 28px rgba(0, 0, 0, .24) !important; z-index: 20 !important; opacity: 1 !important; pointer-events: auto !important; transform: scale(1.18) !important; transform-origin: left bottom !important; }');
  // 2. Fair Sheet's General Chart accepts ?night in location.search (08-chart/js/app.js:448); pass it dynamically.
  if (AX.GRAPHS['fairsheet-chart']) {
    const fc = AX.GRAPHS['fairsheet-chart'];
    const baseUrl = fc.url;
    Object.defineProperty(fc, 'url', {
      configurable: true, enumerable: true,
      get() {
        const night = document.documentElement.dataset.light === 'night';
        if (!night || /night/.test(baseUrl)) return baseUrl;
        const [p, hash] = baseUrl.split('#');
        return p + (p.includes('?') ? '&' : '?') + 'night' + (hash ? '#' + hash : '');
      },
    });
  }
  // 3. Glossa's The Plain has no URL parameter or message handler for night, but exposes same-origin App.setNight().
  if (AX.GRAPHS['glossa-plain']) {
    AX.GRAPHS['glossa-plain'].syncLight = (win, night) => {
      try { if (win && win.App && typeof win.App.setNight === 'function' && !!win.App.night !== night) win.App.setNight(night); } catch (e) {}
    };
  }
  // The chooser's order: the five graphs, then each theme's own graph in theme order, then anything else.
  Object.defineProperty(AX, 'GRAPH_ORDER', { get() {
    const out = STANDALONE.filter(id => AX.GRAPHS[id]);
    AX.themeOrder.forEach(t => { const g = AX.themes[t].graph; if (AX.GRAPHS[g] && !out.includes(g)) out.push(g); });
    Object.keys(AX.GRAPHS).forEach(id => { if (!out.includes(id)) out.push(id); });
    return out;
  } });

  AX.currentGraph = function () {
    const t = AX.currentTheme();
    const chosen = AX.store.get('graph.' + t.id, null);
    return AX.GRAPHS[chosen] ? chosen : t.graph;
  };

  // ---------- the one frame, kept alive ----------
  const KEEP = 3;
  const G = AX.graphHost = { gid: null, frame: null, ready: false, shown: false, frames: {} };
  let host, veil;
  function ensureHost() {
    if (host) return;
    host = h('div', { id: 'graph-host', 'aria-hidden': 'true' }, veil = h('div', { class: 'graph-veil' }, h('span', { class: 'gv-name' })));
    document.body.append(host);
    addEventListener('resize', () => G.shown && place());
  }
  function place() {
    const st = document.querySelector('.graph-stage'); if (!st) return;
    const r = st.getBoundingClientRect();
    Object.assign(host.style, { top: r.top + 'px', left: r.left + 'px', width: r.width + 'px', height: r.height + 'px' });
  }
  G.win = (gid) => { const fr = gid ? (G.frames[gid] || {}).frame : G.frame; try { return fr && fr.contentWindow; } catch (e) { return null; } };
  G.gidOf = (win) => Object.keys(G.frames).find(id => { try { return G.frames[id].frame.contentWindow === win; } catch (e) { return false; } }) || null;
  G.api = () => { try { const w = G.win(); return w && w.graph; } catch (e) { return null; } };
  G.spec = () => AX.GRAPHS[G.gid];
  function load(gid) {
    ensureHost();
    // A graph whose address follows the light (spec.url as a getter) is drawn again when the light changes,
    // unless an agent's arrangement is on it.
    const stale = G.frames[gid] && G.frames[gid].url !== AX.GRAPHS[gid].url && !(AX.hand && AX.hand.graphHeld(gid));
    if (stale) { G.frames[gid].frame.remove(); delete G.frames[gid]; if (G.gid === gid) G.frame = null; }
    if (G.gid === gid && G.frame) {
      const cg = AX.GRAPHS[gid];
      if (cg && cg.syncLight && G.ready) cg.syncLight(G.win(), document.documentElement.dataset.light === 'night');
      return;
    }
    const old = G.gid;
    if (old && old !== gid && G.frames[old]) {
      // A graph nobody has arranged is simply let go; one that carries an arrangement is kept, hidden.
      if (AX.hand && AX.hand.graphHeld(old)) { G.frames[old].frame.hidden = true; G.frames[old].at = Date.now(); }
      else { G.frames[old].frame.remove(); delete G.frames[old]; }
    }
    G.gid = gid;
    const g = AX.GRAPHS[gid];
    host.dataset.graph = gid;
    veil.querySelector('.gv-name').textContent = g.name;
    let rec = G.frames[gid];
    if (!rec) {
      const kept = Object.keys(G.frames).sort((a, b) => G.frames[a].at - G.frames[b].at);
      while (kept.length >= KEEP) { const id = kept.shift(); G.frames[id].frame.remove(); delete G.frames[id]; if (AX.hand) AX.hand.graphLeft(id); }
      const f = h('iframe', { class: 'graph-frame', src: g.url, title: g.name, tabindex: '0' });
      rec = G.frames[gid] = { frame: f, url: g.url, ready: false, at: Date.now() };
      host.append(f);
      f.addEventListener('load', () => wire(f, g));
    }
    rec.frame.hidden = false;
    G.frame = rec.frame; G.ready = rec.ready;
    host.dataset.state = rec.ready ? 'ready' : 'loading';
    if (g.syncLight && rec.ready) g.syncLight(G.win(), document.documentElement.dataset.light === 'night');
    if (AX.hand) AX.hand.redraw();
  }
  function wire(f, g) {
    let doc, win;
    try { doc = f.contentDocument; win = f.contentWindow; } catch (e) { markReady(f); return; }
    if (!doc || !win) { markReady(f); return; }
    // A direction's own navigation would be a second, competing map: hidden from outside, the direction untouched.
    if (g.hide || g.css) { const st = doc.createElement('style'); st.textContent = (g.hide ? g.hide + ' { display: none !important; }\n' : '') + (g.css || ''); doc.head.append(st); }
    forwardKeys(win);
    attachTurnStop(win);
    if (!g.embed) bridgeDirectionNav(f, win, g);
    // Ready when the graph has put up its interface (standalone graphs build for a few seconds after load).
    const t0 = performance.now();
    const poll = () => {
      if (!f.isConnected) return;
      let ok = true;
      try { ok = !g.embed || !!(win.graph && typeof win.graph.direct === 'function'); } catch (e) { ok = true; }
      if (ok || performance.now() - t0 > 15000) setTimeout(() => {
        if (g.syncLight) {
          const wantNight = () => document.documentElement.dataset.light === 'night';
          g.syncLight(win, wantNight());
          setTimeout(() => { if (f.isConnected) g.syncLight(win, wantNight()); }, 500);
        }
        markReady(f);
      }, g.embed ? 350 : 600);
      else setTimeout(poll, 120);
    };
    poll();
  }
  // If an embedded direction graph tries to navigate its iframe to another surface (e.g. clicking "open it" on a node),
  // open that destination in the shell instead and keep the iframe on #graph.
  function translateDirectionHash(raw) {
    const h = String(raw || '').replace(/^#/, '');
    if (!h || /^graph(\b|\/|\?|$)/.test(h)) return null;
    const parts = h.split('?')[0].split('/');
    const head = parts[0], a1 = parts[1], a2 = parts[2];
    if (head === 'reader') {
      if (!a1) return '#reader';
      const at = a2 ? (a2.startsWith('@') ? a1 + ':' + a2.slice(1) : a1 + ':' + a2) : null;
      return '#reader/' + a1 + (at ? '?at=' + at : '');
    }
    if (head === 'studio') {
      if (!a1) return '#studio';
      const id = a2 ? a1 + '/' + a2 : a1;
      return AX.hrefFor(id) || ('#studio/' + id);
    }
    if (head === 'library') {
      if (a1 && AX.A.get(a1)) return AX.openTarget(a1) || ('#library/' + a1);
      return '#library';
    }
    if (head === 'human-memory') return '#human-memory' + (a1 ? '/' + a1 : '');
    if (head === 'agent-memory') return '#agent-memory' + (a1 ? '/' + a1 + (a2 ? '/' + a2 : '') : '');
    if (head === 'discovery') return '#discovery' + (a1 ? '/' + a1 : '');
    if (head === 'summon') return '#summon';
    return null;
  }
  function bridgeDirectionNav(f, win, g) {
    let resetting = false;
    win.addEventListener('hashchange', () => {
      if (resetting || !G.shown || G.frame !== f) return;
      const dest = translateDirectionHash(win.location.hash);
      if (!dest) return;
      resetting = true;
      try { win.location.replace(g.url); } catch (e) {}
      setTimeout(() => { resetting = false; }, 400);
      AX.go(dest);
    });
  }
  // ---------- selection card for graphs that report clicks via postMessage (e.g. Habitus's The Haul) ----------
  let selEl = null, selNode = null;
  function openTargetFor(id) {
    if (!id) return null;
    const A = AX.A, t = A.typeOf(id), it = A.get(id);
    if (!t || !it) return null;
    if (t === 'work') return { hash: AX.openTarget(id), label: 'Open in Reader' };
    if (t === 'text' || t === 'block' || t === 'footnote' || t === 'passage') return { hash: AX.hrefFor(id), label: 'Open in Reader' };
    if (t === 'annotation') return { hash: '#human-memory/notes/' + it.workId, label: 'Open in Her memory', altHash: it.textId ? '#reader/' + it.textId + '?at=' + id : null };
    if (t === 'memory') return { hash: '#human-memory/' + id, label: 'Open in Her memory' };
    if (t === 'manuscript' || t === 'chapter') return { hash: AX.hrefFor(id), label: 'Open in Studio' };
    if (t === 'character') {
      const ms = A.manuscripts.find(m => (m.characters || []).some(c => c.id === id));
      return ms ? { hash: AX.openTarget(ms.id), label: 'Open in Studio' } : null;
    }
    if (['understanding', 'interpretation', 'hypothesis', 'research'].includes(t)) return { hash: AX.hrefFor(id), label: 'Open in Agents’ memory' };
    if (t === 'discovery') return { hash: AX.hrefFor(id), label: 'Open in Discoveries' };
    if (t === 'summons') return { hash: '#summon', label: 'Open in Reader' };
    return null;
  }
  function renderSelection(node) {
    selNode = node || null;
    if (!selEl) return;
    selEl.innerHTML = '';
    if (!node) { selEl.hidden = true; return; }
    const target = openTargetFor(node.ref || node.id);
    const kindRaw = String(node.kind || '').trim().toLowerCase();
    const kindName = { work: 'book', author: 'author', passage: 'passage', note: 'note', memory: 'memory', scene: 'chapter', character: 'character', motif: 'motif', hypothesis: 'hypothesis', discovery: 'discovery' }[kindRaw] || node.kind || '';
    const provRaw = String(node.provenance || '').trim();
    const prov = provRaw ? AX.provLabel(provRaw.toLowerCase()) : '';
    const seenMeta = new Set();
    const meta = [kindName, prov, node.year != null ? String(node.year) : '', node.cluster].reduce((acc, v) => {
      const s = String(v || '').trim();
      if (!s) return acc;
      const key = s.toLowerCase();
      if (seenMeta.has(key)) return acc;
      seenMeta.add(key);
      acc.push(s);
      return acc;
    }, []).join(' · ');
    const sub = node.held
      ? (node.degree ? node.degree + ' threads' : '')
      : 'Only named — no text behind this label.';
    selEl.append(
      h('div', { class: 'gs-top' },
        h('div', { class: 'gs-meta label' }, meta),
        h('button', { type: 'button', class: 'gs-close', 'aria-label': 'Close selection', title: 'Close (Esc)', onclick: () => renderSelection(null) }, '×')),
      h('div', { class: 'gs-title' }, node.title || node.id),
      sub ? h('div', { class: 'gs-sub label' }, sub) : null,
      target ? h('div', { class: 'gs-act' },
        h('button', { type: 'button', class: 'gs-open', onclick: () => { renderSelection(null); AX.go(target.hash); } }, target.label + ' →'),
        target.altHash ? h('button', { type: 'button', class: 'gs-alt', onclick: () => { renderSelection(null); AX.go(target.altHash); } }, 'In book →') : null) : null
    );
    selEl.hidden = false;
  }
  AX.graphSelClose = () => {
    if (selEl && !selEl.hidden) { renderSelection(null); return true; }
    return false;
  };
  window.addEventListener('message', ev => {
    const m = ev.data || {};
    if (!G.shown || ev.source !== G.win()) return;
    if (m.type === 'graph.select') renderSelection(m.node);
    else if (m.type === 'graph.open') {
      const target = openTargetFor(m.id);
      if (target) { renderSelection(null); AX.go(target.hash); }
    }
  });
  function markReady(f) {
    const id = Object.keys(G.frames).find(k => G.frames[k].frame === f); if (!id) return;
    G.frames[id].ready = true;
    if (G.frame !== f) return;
    G.ready = true; host.dataset.state = 'ready'; if (AX.hand) AX.hand.redraw();
  }

  // Keys inside the graph: the shell's own keys still work there (Back, places, help, hold U).
  // Everything else stays the graph's. Shift+D forwards as the graph's own D key (decoration toggle).
  let forwardingD = false;
  G.forwardD = function () {
    const w = G.win();
    if (!w || !G.shown) return false;
    try {
      const target = (w.document && (w.document.body || w.document)) || w;
      const init = { key: 'd', code: 'KeyD', keyCode: 68, which: 68, bubbles: true, cancelable: true };
      forwardingD = true;
      target.dispatchEvent(new w.KeyboardEvent('keydown', init));
      target.dispatchEvent(new w.KeyboardEvent('keyup', init));
      return true;
    } catch (e) {
      return false;
    } finally {
      forwardingD = false;
    }
  };
  function forwardKeys(win) {
    const typing = t => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const stop = e => { e.preventDefault(); e.stopImmediatePropagation(); };
    win.addEventListener('keydown', e => {
      if (forwardingD) return;
      if (typing(e.target) && !e.altKey) return;
      if (e.ctrlKey || e.metaKey) return;
      if (e.altKey && e.key === 'ArrowLeft') { stop(e); AX.back(); return; }
      if (!e.altKey && /^[1-7]$/.test(e.key)) { stop(e); AX.go('#' + AX.PLACES[+e.key - 1].id); return; }
      if (e.key === '?') { stop(e); AX.toggleKeys(); return; }
      if (e.key === 'Escape') {
        const cm = document.getElementById('commission-menu');
        if (cm && !cm.hidden) { stop(e); AX.commissionMenu(false); const cb = document.getElementById('commission-btn'); if (cb) cb.focus(); return; }
        const gm = document.getElementById('graph-menu');
        if (gm && !gm.hidden) { stop(e); AX.graphMenu(false); const gb = document.querySelector('.graph-btn'); if (gb) gb.focus(); return; }
        if (AX.graphSelClose && AX.graphSelClose()) { stop(e); return; }
        if (AX.summonOpen && AX.summonOpen()) { stop(e); AX.closeSummon(); return; }
        if (AX.gotoOpen && AX.gotoOpen()) { stop(e); AX.goto(false); return; }
        if (!document.getElementById('keys').hidden || !document.getElementById('hand').hidden) { stop(e); if (!document.getElementById('keys').hidden) AX.toggleKeys(false); else AX.hand.toggle(false); return; }
      }
      if ((e.key === 'u' || e.key === 'U') && AX.hand && AX.hand.anyActive()) { stop(e); if (!e.repeat) AX.hand.untouched(true); return; }
      if ((e.key === 'h' || e.key === 'H') && !e.altKey) { stop(e); AX.hand.toggle(); return; }
      if ((e.key === 'g' || e.key === 'G') && !e.altKey) { stop(e); if (G.frame) G.frame.blur(); window.focus(); AX.goto && AX.goto(true); return; }
      if ((e.key === 't' || e.key === 'T') && !e.altKey) { stop(e); const i = AX.themeOrder.indexOf(AX.state.theme); AX.userSetTheme(AX.themeOrder[(i + 1) % AX.themeOrder.length]); return; }
      if ((e.key === 'd' || e.key === 'D') && !e.altKey) { stop(e); if (e.shiftKey) G.forwardD(); else AX.toggleLight(); return; }
      if (e.key === '@' && !e.altKey) { stop(e); if (G.frame) G.frame.blur(); window.focus(); AX.summon && AX.summon(); return; }
    }, true);
    win.addEventListener('keyup', e => { if ((e.key === 'u' || e.key === 'U') && AX.hand && AX.hand.holding) { e.stopImmediatePropagation(); AX.hand.untouched(false); } }, true);
  }

  G.show = function (gid) {
    load(gid);
    G.shown = true; host.classList.add('on'); host.removeAttribute('aria-hidden');
    requestAnimationFrame(place); place();
  };
  G.hide = function () {
    turns.stop();
    if (!host || !G.shown) return;
    G.shown = false; host.classList.remove('on'); host.setAttribute('aria-hidden', 'true');
    // Focus must not stay in a hidden frame, or the next keys would go nowhere visible.
    if (document.activeElement && document.activeElement.tagName === 'IFRAME') { G.frame.blur(); window.focus(); document.body.focus(); }
  };
  G.post = function (msg, gid) { const w = G.win(gid); if (!w) return false; w.postMessage(msg, '*'); return true; };
  // In Help, on the Graph place: the graph's own legend, if it has one to show.
  AX.graphLegend = function () {
    const g = G.spec(); if (!g || !g.embed || !G.shown) return null;
    return AX.h('p', { class: 'kp' }, AX.h('button', { class: 'legend-btn', onclick: () => { AX.toggleKeys(false); G.post({ type: 'graph.control', op: 'legend' }); } }, g.name + ': its legend'));
  };
  G.compose = function (agent) {
    const g = G.spec(), api = G.api();
    if (!g || !g.embed || !api || !G.ready) return null;
    try { const list = g.compose(api, (g.agentKey && g.agentKey[agent]) || agent); return Array.isArray(list) && list.length ? list : null; } catch (e) { console.warn('[graph] compose failed', e); return null; }
  };

  // ---------- "Let them take turns" & Commission control (standalone graphs only) ----------
  const reducedMotionMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reducedMotion = () => !!(reducedMotionMQ && reducedMotionMQ.matches);

  let turnTimer = null;
  const turns = AX.graphTurns = {
    active: false,
    intervalMs: 25000,
    agentIndex: 0,
    startedAt: 0,
    _seq: 0,
    start() {
      if (reducedMotion()) {
        AX.toast('Reduced motion is on: automatic turns stay off.');
        syncTurnsUI();
        return false;
      }
      const g = G.spec();
      if (!G.shown || !g || !g.embed || !AX.graphLooks) return false;
      if (!G.ready) {
        AX.toast(g.name + ' is still drawing.');
        return false;
      }
      if (turns.active) return true;
      turns.active = true;
      turns.startedAt = performance.now();
      turns._seq++;
      syncTurnsUI();
      AX.commissionMenu(false);
      clearTimeout(turnTimer);
      turnTimer = setTimeout(runTurn, 300);
      return true;
    },
    stop() {
      clearTimeout(turnTimer);
      turnTimer = null;
      const was = turns.active;
      turns.active = false;
      syncTurnsUI();
      return was;
    },
    toggle() {
      return turns.active ? (turns.stop(), false) : turns.start();
    },
  };

  function runTurn() {
    turnTimer = null;
    if (!turns.active) return;
    const g = G.spec();
    if (!G.shown || !g || !g.embed || !AX.graphLooks || reducedMotion()) { turns.stop(); return; }
    if (!G.ready) { turnTimer = setTimeout(runTurn, 400); return; }
    const agent = AX.AGENTS[turns.agentIndex % AX.AGENTS.length];
    turns.agentIndex = (turns.agentIndex + 1) % AX.AGENTS.length;
    const imp = AX.graphLooks.improvise(G.gid, agent, G.api());
    if (imp && AX.hand) {
      if (typeof AX.hand.applyGraphTurn === 'function') {
        AX.hand.applyGraphTurn(agent, G.gid, imp);
      } else {
        AX.hand.direct([{
          agent: agent === 'claude' ? 'claude-code' : agent,
          verb: 'graph.direct',
          target: { graph: G.gid },
          params: { list: imp.list, lookName: imp.name, improvised: true, turn: true },
          reason: imp.reason,
        }]);
      }
    }
    if (turns.active) {
      const wait = Math.max(200, Number(turns.intervalMs) || 25000);
      turnTimer = setTimeout(runTurn, wait);
    }
  }

  function attachTurnStop(win) {
    let lastPt = null, seenSeq = -1;
    const pastGrace = () => performance.now() - turns.startedAt >= 1200;
    const stopOnInput = () => { if (turns.active && pastGrace()) turns.stop(); };
    win.addEventListener('keydown', stopOnInput, true);
    win.addEventListener('pointerdown', stopOnInput, true);
    win.addEventListener('pointermove', e => {
      if (!turns.active || !pastGrace()) { lastPt = null; return; }
      if (seenSeq !== turns._seq || !lastPt) { seenSeq = turns._seq; lastPt = { x: e.clientX, y: e.clientY }; return; }
      if (Math.hypot(e.clientX - lastPt.x, e.clientY - lastPt.y) > 6) { lastPt = null; turns.stop(); }
    }, true);
  }
  attachTurnStop(window);
  if (reducedMotionMQ && reducedMotionMQ.addEventListener) {
    reducedMotionMQ.addEventListener('change', e => { if (e.matches && turns.active) turns.stop(); syncTurnsUI(); });
  }

  function syncTurnsUI() {
    const btn = document.getElementById('commission-btn');
    if (btn) {
      btn.classList.toggle('turns-on', turns.active);
      let dot = btn.querySelector('.cm-dot');
      if (turns.active && !dot) {
        dot = h('span', { class: 'cm-dot', 'aria-hidden': 'true' });
        btn.prepend(dot);
      } else if (!turns.active && dot) {
        dot.remove();
      }
    }
    const tb = document.querySelector('#commission-menu .cm-turns-btn');
    if (tb) {
      const rm = reducedMotion();
      tb.disabled = rm;
      tb.setAttribute('aria-pressed', turns.active ? 'true' : 'false');
      const st = tb.querySelector('.cm-turns-state');
      if (st) st.textContent = rm ? 'Off (reduced motion)' : (turns.active ? 'On' : 'Off');
    }
  }

  let cmAgent = 'claude';
  function applyCommission(agent, look, isImprov) {
    turns.stop();
    const g = G.spec();
    if (!g || !g.embed) return;
    if (!G.ready) { AX.toast(g.name + ' is still drawing.'); return; }
    if (!AX.graphLooks || !AX.hand) return;
    const chosen = isImprov
      ? AX.graphLooks.improvise(G.gid, agent, G.api())
      : (AX.graphLooks.resolveLook ? AX.graphLooks.resolveLook(look, G.api()) : look);
    if (!chosen || !Array.isArray(chosen.list) || !chosen.list.length) return;
    AX.hand.direct([{
      agent: agent === 'claude' ? 'claude-code' : agent,
      verb: 'graph.direct',
      target: { graph: G.gid },
      params: { list: chosen.list, lookName: chosen.name, improvised: !!isImprov },
      reason: chosen.reason,
    }]);
    AX.commissionMenu(false);
  }

  function renderCommissionLooks(menu) {
    const box = menu.querySelector('.cm-looks');
    if (!box) return;
    box.innerHTML = '';
    const gid = G.gid || AX.currentGraph();
    const looks = (AX.graphLooks && AX.graphLooks.forAgent) ? AX.graphLooks.forAgent(gid, cmAgent) : [];
    looks.forEach(look => {
      box.append(h('button', {
        type: 'button',
        class: 'cm-look',
        onclick: () => applyCommission(cmAgent, look, false),
      }, look.name));
    });
    if (AX.graphLooks && typeof AX.graphLooks.improvise === 'function') {
      box.append(h('button', {
        type: 'button',
        class: 'cm-improv',
        'data-agent': cmAgent,
        onclick: () => applyCommission(cmAgent, null, true),
      }, 'Improvise'));
    }
  }

  AX.commissionMenu = function (show) {
    const m = document.getElementById('commission-menu');
    const btn = document.getElementById('commission-btn');
    if (!m) return;
    show = show == null ? m.hidden : !!show;
    if (show) {
      AX.graphMenu(false);
      m.innerHTML = '';
      const agentsRow = h('div', { class: 'cm-agents', role: 'tablist', 'aria-label': 'Agents' },
        AX.AGENTS.map(a => h('button', {
          type: 'button',
          class: 'cm-agent mk-name' + (a === cmAgent ? ' on' : ''),
          'data-agent': a,
          role: 'tab',
          'aria-selected': a === cmAgent ? 'true' : 'false',
          onclick: e => {
            e.stopPropagation();
            cmAgent = a;
            m.querySelectorAll('.cm-agent').forEach(b => {
              const on = b.dataset.agent === cmAgent;
              b.classList.toggle('on', on);
              b.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            renderCommissionLooks(m);
          },
        }, AX.agentName(a))));
      const looksBox = h('div', { class: 'cm-looks' });
      const rm = reducedMotion();
      const turnsRow = h('div', { class: 'cm-turns-row' },
        h('button', {
          type: 'button',
          class: 'cm-turns-btn',
          disabled: rm,
          'aria-pressed': turns.active ? 'true' : 'false',
          onclick: e => { e.stopPropagation(); turns.toggle(); },
        }, h('span', null, 'Let them take turns'), h('span', { class: 'cm-turns-state' }, rm ? 'Off (reduced motion)' : (turns.active ? 'On' : 'Off'))));
      m.append(agentsRow, looksBox, turnsRow);
      renderCommissionLooks(m);
      m.hidden = false;
      if (btn) btn.setAttribute('aria-expanded', 'true');
      requestAnimationFrame(() => {
        const first = m.querySelector('.cm-look') || m.querySelector('.cm-agent.on');
        if (first) first.focus({ preventScroll: true });
      });
    } else {
      m.hidden = true;
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
  };

  function commissionMenuKeys(e) {
    const m = e.currentTarget;
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      AX.commissionMenu(false);
      const b = document.getElementById('commission-btn'); if (b) b.focus();
      return;
    }
    const cur = document.activeElement;
    const tabs = [...m.querySelectorAll('.cm-agent')];
    const items = [...m.querySelectorAll('.cm-look, .cm-improv, .cm-turns-btn:not([disabled])')];
    if (tabs.includes(cur)) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault(); e.stopPropagation();
        const i = tabs.indexOf(cur);
        const j = (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        tabs[j].click();
        tabs[j].focus();
      } else if (e.key === 'ArrowDown' && items.length) {
        e.preventDefault(); e.stopPropagation();
        items[0].focus();
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault(); e.stopPropagation();
      const i = items.indexOf(cur);
      if (e.key === 'ArrowUp' && i === 0) {
        const activeTab = m.querySelector('.cm-agent.on') || tabs[0];
        if (activeTab) activeTab.focus();
        return;
      }
      const j = i < 0 ? 0 : Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
      items[j].focus();
    }
  }

  // ---------- the place ----------
  AX.graphMenu = function (show) {
    const m = document.getElementById('graph-menu'); if (!m) return;
    show = show == null ? m.hidden : show;
    if (show) {
      AX.commissionMenu(false);
      const t = AX.currentTheme(), cur = G.gid || AX.currentGraph();
      m.innerHTML = '';
      // Two groups: the graphs agents can arrange (marked), then each theme's own graph under its theme's name.
      const opt = id => h('button', { class: 'theme-opt graph-opt' + (id === cur ? ' on' : ''), 'data-id': id, role: 'menuitemradio', 'aria-checked': id === cur ? 'true' : 'false', onclick: () => { AX.graphMenu(false); choose(id); } },
        h('span', { class: 'tn' }, AX.GRAPHS[id].embed ? h('span', { class: 'arr', title: 'Agents can arrange this graph', 'aria-label': 'arrangeable' }, '◆ ') : null, AX.GRAPHS[id].name,
          id === t.graph ? h('small', null, ' default') : null,
          !AX.GRAPHS[id].embed && id !== t.graph ? h('small', { class: 'of' }, ' ' + (AX.themeOrder.filter(x => AX.themes[x].graph === id).map(x => AX.themes[x].short || AX.themes[x].name)[0] || '')) : null));
      const ids = AX.GRAPH_ORDER;
      m.append(h('div', { class: 'gm-h label' }, '◆ Agents can arrange'), ...ids.filter(id => AX.GRAPHS[id].embed).map(opt),
        h('div', { class: 'gm-h label' }, 'Each theme’s own'), ...ids.filter(id => !AX.GRAPHS[id].embed).map(opt));
      requestAnimationFrame(() => { const on = m.querySelector('.graph-opt.on') || m.querySelector('.graph-opt'); if (on) on.focus({ preventScroll: true }); });
    }
    m.hidden = !show;
  };
  function choose(id) { turns.stop(); AX.store.set('graph.' + AX.currentTheme().id, id); AX.render(); }
  document.addEventListener('click', e => {
    if (!e.target.closest('.graph-switch')) AX.graphMenu(false);
    if (!e.target.closest('.commission-switch')) AX.commissionMenu(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const cm = document.getElementById('commission-menu');
    if (cm && !cm.hidden) {
      e.preventDefault(); e.stopImmediatePropagation();
      AX.commissionMenu(false);
      const b = document.getElementById('commission-btn'); if (b) b.focus();
    }
  }, true);

  AX.surfaces.graph = function (main) {
    const gid = (AX.hand && AX.hand.layout.graph) || AX.currentGraph();
    const g = AX.GRAPHS[gid];
    const page = h('div', { class: 'page graph' });
    const sw = h('div', { class: 'graph-switch' },
      h('button', { type: 'button', class: 'graph-btn', 'aria-haspopup': 'true', onclick: e => { e.stopPropagation(); AX.graphMenu(); } }, h('span', { class: 'gn' }, g.name), ' ▾'),
      h('div', { id: 'graph-menu', class: 'menu', role: 'menu', hidden: true, onkeydown: e => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault(); e.stopPropagation();
        const o = [...e.currentTarget.querySelectorAll('.graph-opt')], i = o.indexOf(document.activeElement);
        const j = Math.max(0, Math.min(o.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))); o[j].focus();
      } }));
    const cm = g && g.embed ? h('div', { class: 'commission-switch' },
      h('button', {
        class: 'commission-btn' + (turns.active ? ' turns-on' : ''),
        id: 'commission-btn',
        type: 'button',
        'aria-haspopup': 'true',
        'aria-expanded': 'false',
        title: 'Commission an agent to arrange this graph',
        onclick: e => { e.stopPropagation(); AX.commissionMenu(); },
      }, turns.active ? h('span', { class: 'cm-dot', 'aria-hidden': 'true' }) : null, 'Commission ▾'),
      h('div', {
        id: 'commission-menu',
        class: 'menu',
        role: 'dialog',
        'aria-label': 'Commission an agent',
        hidden: true,
        onkeydown: commissionMenuKeys,
      })) : null;
    const bar = h('div', { class: 'graph-bar' }, AX.where('graph'), sw, cm);
    // The hand's stamp stands in this row while the Graph is open, not over the graph.
    const stamp = document.getElementById('stamp'); if (stamp) bar.append(stamp);
    page.append(bar);
    selEl = h('aside', { class: 'graph-sel', hidden: true, 'aria-live': 'polite' });
    page.append(h('div', { class: 'graph-stage' }, selEl));
    main.append(page);
    G.show(gid);
    AX._activePage = { cleanup: () => { renderSelection(null); selEl = null; AX.graphMenu(false); AX.commissionMenu(false); const st = document.getElementById('stamp'); if (st && st.parentNode !== document.body) document.body.append(st); } };
  };
})();
