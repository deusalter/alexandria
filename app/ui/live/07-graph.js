/* Alexandria live graph: restrict the Graph place to the five real-archive WebGL graphs,
   pair each theme with a sensible default WebGL graph, refresh cached frames when the archive
   changes, and route node opens cleanly to Reader, Studio, or Your memory. */
(function () {
  'use strict';
  const A = window.ALEXANDRIA;
  const AX = window.AX;
  if (!A || !AX || !A.meta || !A.meta.live) return;

  const { h } = AX;

  // Real-archive WebGL graphs offered in the live app menu (never sample-only direction graphs).
  const LIVE_GRAPHS = ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'];

  // Sensible default real-archive WebGL graph per theme.
  const THEME_DEFAULT_GRAPH = {
    mordant: 'cloisonne',       // illuminated copperplate & botanical ink -> leaded stained glass
    proof: 'pixelfield',        // progressive proof halftone -> pixel proof sheet
    fairsheet: 'planet',        // Admiralty hydrographic survey -> relief globe & survey
    lucubration: 'celestial',   // nocturnal candlelight study -> Uranographia star chart
    engine: 'celestial',        // paper planisphere / volvelle -> Uranographia star chart
    tacet: 'murmuration',       // musical score & temporal flow -> murmuration flocks
    zwischenraum: 'murmuration',// gallery plate contrast -> atmospheric dusk flocks
    habitus: 'planet',          // natural-history specimens -> topographic strata
    glossa: 'pixelfield',       // scholarly monochrome ink -> crisp proof sheet
    legenda: 'cloisonne',       // medieval illuminated bestiary -> enamelled glass
    selvedge: 'cloisonne',      // woven colour & silk room -> leaded colour panes
  };

  function availableLiveGraphs() {
    return LIVE_GRAPHS.filter((id) => AX.GRAPHS && AX.GRAPHS[id]);
  }

  function defaultGraphForTheme(themeId) {
    const avail = availableLiveGraphs();
    const mapped = THEME_DEFAULT_GRAPH[themeId];
    if (mapped && avail.includes(mapped)) return mapped;
    return avail[0] || 'celestial';
  }

  // Expose live graph registry for inspection & tests.
  if (AX.live) {
    AX.live.graphs = LIVE_GRAPHS.slice();
    AX.live.themeDefaultGraphs = Object.assign({}, THEME_DEFAULT_GRAPH);
    AX.live.defaultGraphForTheme = defaultGraphForTheme;
  }

  // Remove sample-only direction graphs from AX.GRAPHS so AX.GRAPH_ORDER and all shell
  // lookups only see the real-archive WebGL graphs (AX.GRAPH_ORDER is non-configurable).
  function pruneSampleGraphs() {
    if (!AX.GRAPHS) return;
    Object.keys(AX.GRAPHS).forEach((id) => {
      if (!LIVE_GRAPHS.includes(id)) delete AX.GRAPHS[id];
    });
  }

  // Apply real-archive default graphs to every registered theme and prune sample-only graphs.
  function applyThemeDefaults() {
    pruneSampleGraphs();
    if (!AX.themes) return;
    Object.keys(AX.themes).forEach((tid) => {
      AX.themes[tid].graph = defaultGraphForTheme(tid);
    });
  }
  applyThemeDefaults();

  // Override AX.currentGraph so only a real-archive WebGL graph is ever chosen.
  AX.currentGraph = function () {
    const t = AX.currentTheme();
    const tid = t ? t.id : 'mordant';
    const avail = availableLiveGraphs();
    const chosen = AX.store.get('graph.' + tid, null);
    if (chosen && avail.includes(chosen)) return chosen;
    return defaultGraphForTheme(tid);
  };

  // Override AX.graphMenu to show ONLY the live real-archive WebGL graphs (keyboard accessible, theme tokens).
  AX.graphMenu = function (show) {
    const m = document.getElementById('graph-menu');
    const btn = document.querySelector('.graph-btn');
    if (!m) return;
    show = show == null ? m.hidden : !!show;
    if (show) {
      if (AX.commissionMenu) AX.commissionMenu(false);
      const t = AX.currentTheme();
      const defId = defaultGraphForTheme(t ? t.id : 'mordant');
      const cur = (AX.graphHost && AX.graphHost.gid && availableLiveGraphs().includes(AX.graphHost.gid))
        ? AX.graphHost.gid
        : AX.currentGraph();
      const ids = availableLiveGraphs();
      m.innerHTML = '';
      ids.forEach((id) => {
        const spec = AX.GRAPHS[id];
        m.append(
          h(
            'button',
            {
              type: 'button',
              class: 'theme-opt graph-opt' + (id === cur ? ' on' : ''),
              'data-id': id,
              role: 'menuitemradio',
              'aria-checked': id === cur ? 'true' : 'false',
              onclick: () => {
                AX.graphMenu(false);
                if (AX.graphTurns) AX.graphTurns.stop();
                AX.store.set('graph.' + (t ? t.id : 'mordant'), id);
                AX.render();
              },
            },
            h(
              'span',
              { class: 'tn' },
              spec.name,
              id === defId ? h('small', null, ' default') : null
            )
          )
        );
      });
      m.hidden = false;
      if (btn) btn.setAttribute('aria-expanded', 'true');
      requestAnimationFrame(() => {
        const on = m.querySelector('.graph-opt.on') || m.querySelector('.graph-opt');
        if (on) on.focus({ preventScroll: true });
      });
    } else {
      m.hidden = true;
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
  };

  // Wrap AX.surfaces.graph so any stale non-live graph in hand.layout falls back cleanly to a live graph.
  const origGraphSurface = AX.surfaces.graph;
  if (typeof origGraphSurface === 'function') {
    AX.surfaces.graph = function (main, r) {
      applyThemeDefaults();
      const avail = availableLiveGraphs();
      if (AX.hand && AX.hand.layout && AX.hand.layout.graph && !avail.includes(AX.hand.layout.graph)) {
        AX.hand.layout.graph = AX.currentGraph();
      }
      const res = origGraphSurface.call(AX.surfaces, main, r);
      const swBtn = main.querySelector('.graph-btn');
      if (swBtn) swBtn.setAttribute('aria-expanded', 'false');
      return res;
    };
  }

  // Drop cached graph iframes whenever the real archive changes on disk, so the next view draws fresh data.
  if (AX.live && typeof AX.live.onRefresh === 'function') {
    AX.live.onRefresh(() => {
      const G = AX.graphHost;
      if (!G || !G.frames) return;
      const wasShown = G.shown;
      const prevGid = G.gid;
      Object.keys(G.frames).forEach((id) => {
        try {
          if (G.frames[id] && G.frames[id].frame) G.frames[id].frame.remove();
        } catch (e) {}
        delete G.frames[id];
      });
      G.frame = null;
      G.gid = null;
      G.ready = false;
      if (wasShown && AX.state.route && AX.state.route.surface === 'graph') {
        const targetGid = prevGid && availableLiveGraphs().includes(prevGid) ? prevGid : AX.currentGraph();
        G.show(targetGid);
      }
    });
  }

  // Handle graph.open for summons (route to real anchored passage in Reader instead of sample #summon replay).
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || typeof m !== 'object' || m.type !== 'graph.open' || !m.id) return;
    const G = AX.graphHost;
    if (!G || !G.shown || ev.source !== G.win()) return;
    const t = A.typeOf && A.typeOf(m.id);
    if (t === 'summons') {
      const it = A.get(m.id);
      const anchorRef = it && it.anchor && it.anchor.ref;
      const dest = anchorRef ? AX.hrefFor(anchorRef) : null;
      if (dest) {
        setTimeout(() => AX.go(dest), 0);
      }
    }
  });
})();
