/* Alexandria live arrangement — routes appearance, layout, list, and graph requests
   from Ask (AX.summon) to POST /api/arrange and applies directives through window.alexandria.direct(). */
(function () {
  'use strict';
  if (!window.AX || !window.AX.live || !window.AX.live.active) return;

  const AX = window.AX;
  const { h, md, agentName } = AX;

  const AGENTS = AX.AGENTS || ['claude', 'codex', 'antigravity'];
  const HANDLES = { claude: 'claude', codex: 'codex', antigravity: 'antigravity' };
  const SHELL_VERBS = new Set([
    'theme.switch',
    'tokens.tune',
    'layout.arrange',
    'library.order',
    'library.pull',
    'list.arrange',
    'graph.direct',
    'view.keep',
    'view.revert',
  ]);

  let activeArrange = null;
  let applyingDirectives = false;

  const handleOf = a => HANDLES[a] || a;
  const wireAgentOf = a => (a === 'claude' ? 'claude-code' : a);

  function currentPlace() {
    return (AX.state.route && AX.state.route.surface) || 'library';
  }

  function findBlockEl(root, blockId) {
    if (!root || !blockId) return null;
    const blocks = root.querySelectorAll('[data-block]');
    for (const b of blocks) {
      if (b.dataset.block === blockId) return b;
    }
    return null;
  }

  function parseLeadingHandle(raw) {
    const m = String(raw || '').match(/^@([a-zA-Z]+)/);
    if (!m) return null;
    const tok = m[1].toLowerCase();
    return AGENTS.find(id => handleOf(id) === tok || (tok.length >= 2 && handleOf(id).startsWith(tok))) || null;
  }

  function stripLeadingHandle(raw, matchedAgent) {
    const s = String(raw || '');
    if (matchedAgent) return s.replace(/^@[a-zA-Z]+\s*/, '').trim();
    return s.replace(/^@(claude|codex|antigravity)\b\s*/i, '').trim();
  }

  // ---------- Plain routing rule: arrangement vs literary/factual summon ----------
  // Strong interface-arrangement commands that always route to /api/arrange even if phrased as a question.
  const STRONG_ARRANGE_RE = new RegExp(
    [
      '\\bwhat\\s+bears\\s+on\\b',
      '\\bbears\\s+on\\b',
      '\\bpull\\s+forward\\b',
      '\\bmost\\s+marked\\b',
      '\\bby\\s+author\\b',
      '\\bby\\s+confidence\\b',
      '\\bkept\\s+only\\b',
      '\\bstrongest\\s+first\\b',
      '\\bnewest\\s+first\\b',
      '\\boldest\\s+first\\b',
      '\\bchronological\\b',
      '\\bstep\\s+back\\b',
      '\\bundo\\b',
      '\\brevert\\b',
      '\\bkeep\\s+this\\s+view\\b',
      '\\bsave\\s+this\\s+view\\b',
      '\\bswitch\\s+to\\b',
      '\\brearrange\\b',
      '\\bset\\s+(?:this|the)\\s+page\\b',
      '\\bfor\\s+drafting\\b',
      '\\blate\\s+at\\s+night\\b',
      '\\bfor\\s+night\\b',
      '\\bfor\\s+day\\b',
      '\\beasier\\s+on\\s+(?:my|the)\\s+eyes\\b',
      '\\bshow\\s+me\\s+what\\s+matters\\b',
      '\\btext\\s+size\\b',
      '\\bfont\\s+size\\b',
      '\\bline\\s+spacing\\b',
      '\\bnotes\\s+beside\\b',
      '\\bnotes\\s+inline\\b',
      '\\bmy\\s+notes\\b',
      '\\broom\\s+for\\b',
      '\\b(?:fold|unfold|collapse|expand|hide)\\s+(?:the\\s+|my\\s+|your\\s+|agent\\s+)?(?:chrome|navigation|nav|chapters?|glosses?|provenance|marks?)\\b',
      '\\b(?:quiet|quieter|calm|calmer)\\s+(?:chrome|navigation|nav|page)\\b',
      '\\bmake\\s+(?:this|it)\\s+(?:easier|warmer|cooler|darker|lighter|quieter|calmer|cleaner|bigger|larger|smaller|wider|narrower|better|night|day|dark|light|warm|cool|quiet|calm|clean)\\b',
      '\\b(?:sort|order|group|filter)\\s+(?:this|the|my|your|books?|library|list|notes?|entries|memory|discoveries|by)\\b',
    ].join('|'),
    'i'
  );

  // Clear literary / factual / passage questions that belong to /api/summon, not /api/arrange.
  const LITERARY_QUESTION_RE = new RegExp(
    [
      '^(?:why|who|when|where|how\\s+(?:does|did|do|is|are|was|were)|what\\s+(?:is|are|was|were|does|did|do|happens?|means?|signifies?)|explain|summari[sz]e|define|translate|interpret|analy[sz]e|in\\s+one\\s+(?:short\\s+)?sentence|are\\s+we\\s+online)\\b',
      '\\b(?:in\\s+this\\s+passage|this\\s+passage|this\\s+paragraph|this\\s+sentence|this\\s+quote|this\\s+line|this\\s+benchmark|cut\\s+into\\s+stone)\\b',
    ].join('|'),
    'i'
  );

  // Broad appearance, lighting, typography, layout, list, and view terms.
  const GENERAL_ARRANGE_RE = new RegExp(
    [
      // Reading / lighting / mood / theme / look
      '\\b(?:night|tonight|day|daylight|dark|darker|light|lighter|warm|warmer|cool|cooler|contrast|glare|eyes|theme|colou?r|palette|look|atmosphere|winter|dusk|dawn|candle|candlelit|vellum|quiet|quieter|calm|calmer|clutter|clean|focus|drafting|reading)\\b',
      // Typography / layout / regions
      '\\b(?:font|type|bigger|larger|smaller|leading|measure|column|wider|narrower|margin|inline|fold|unfold|collapse|expand|hide|chrome|navigation|nav|chapters|glosses)\\b',
      // Library / lists / graph / views
      '\\b(?:sort|order|group|filter|newest|oldest|strongest|arrange|style|make\\s+(?:this|it)|quieten|highlight|emphasi[sz]e)\\b',
    ].join('|'),
    'i'
  );

  // Place-specific short commands on non-reading surfaces (library, memory, discovery).
  const LIST_SURFACE_RE = /\b(?:clear\s+(?:pull|filter|set)|show\s+(?:all|research|readings?|hypothes[ei]s|believes)|(?:my|your)\s+notes|contested|dismissed|unreviewed|by\s+(?:kind|title|count|agent|status)|when\s+acquired|acquired)\b/i;

  function shouldArrange(request, place, graphSpec) {
    const cleaned = stripLeadingHandle(request);
    if (!cleaned) return false;
    const p = place || currentPlace();
    if (p === 'graph') return true;
    if (STRONG_ARRANGE_RE.test(cleaned)) return true;
    if (LITERARY_QUESTION_RE.test(cleaned)) return false;
    if (GENERAL_ARRANGE_RE.test(cleaned)) return true;
    if (p !== 'reader' && p !== 'studio' && LIST_SURFACE_RE.test(cleaned)) return true;
    void graphSpec;
    return false;
  }

  AX.live.shouldArrange = shouldArrange;

  // ---------- Collect current UI & graph state ----------
  function extractMotifNames(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const name = typeof item === 'string'
        ? item.trim()
        : (item && typeof item === 'object' ? String(item.name || item.title || item.label || '').trim() : '');
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
      if (out.length >= 30) break;
    }
    return out;
  }

  function collectGraphMotifs() {
    const G = AX.graphHost;
    try {
      const api = G && typeof G.api === 'function' ? G.api() : null;
      if (api && typeof api === 'object') {
        for (const key of ['motifs', 'clusters', 'flocks', 'massifs']) {
          const val = typeof api[key] === 'function' ? api[key]() : api[key];
          const names = extractMotifNames(val);
          if (names.length) return names;
        }
      }
    } catch (e) {}

    try {
      const win = G && typeof G.win === 'function' ? G.win() : null;
      const gFn = (win && win.ALEXANDRIA && typeof win.ALEXANDRIA.makeGraph === 'function')
        ? win.ALEXANDRIA.makeGraph
        : (AX.A && typeof AX.A.makeGraph === 'function' ? AX.A.makeGraph : null);
      if (gFn) {
        const gData = gFn();
        const clusterNames = extractMotifNames(gData && gData.clusters);
        if (clusterNames.length) return clusterNames;
      }
    } catch (e) {}

    const corpusMotifs = extractMotifNames((AX.A && AX.A.motifs) || []);
    if (corpusMotifs.length) return corpusMotifs;

    try {
      const win = G && typeof G.win === 'function' ? G.win() : null;
      if (win && win.ALEXANDRIA && Array.isArray(win.ALEXANDRIA.motifs)) {
        const frameMotifs = extractMotifNames(win.ALEXANDRIA.motifs);
        if (frameMotifs.length) return frameMotifs;
      }
    } catch (e) {}

    return [];
  }

  function collectGraphDescription() {
    const G = AX.graphHost;
    try {
      const api = G && typeof G.api === 'function' ? G.api() : null;
      if (!api || typeof api !== 'object') return '';
      for (const method of ['describe', 'context', 'brief']) {
        if (typeof api[method] === 'function') {
          const raw = api[method]();
          if (typeof raw === 'string' && raw.trim()) {
            return raw.trim().slice(0, 3500);
          }
        }
      }
    } catch (e) {}
    return '';
  }

  function collectOpenText(place) {
    if (place !== 'reader' && place !== 'studio') return null;
    if (!AX.A || typeof AX.A.get !== 'function') return null;
    const r = AX.state.route || {};
    const rawId = r.arg || (typeof AX.lastText === 'function' ? AX.lastText(place) : null);
    if (!rawId) return null;
    const id = String(rawId).split('?')[0];
    const item = AX.A.get(id);
    if (!item) return null;
    const parentId = item.workId || item.manuscriptId || null;
    const parent = parentId ? AX.A.get(parentId) : null;
    return {
      id: item.id || id,
      title: item.title || item.short || '',
      workTitle: (parent && parent.title) || item.title || '',
      author: (parent && parent.author) || item.author || '',
    };
  }

  function collectArrangeState(place) {
    const p = place || currentPlace();
    const graph = p === 'graph'
      ? ((AX.graphHost && AX.graphHost.gid) || (typeof AX.currentGraph === 'function' && AX.currentGraph()) || null)
      : null;

    const hl = (AX.hand && AX.hand.layout) || {};
    let listsClone = { 'human-memory': null, 'agent-memory': null, discovery: null };
    try {
      if (hl.lists) listsClone = JSON.parse(JSON.stringify(hl.lists));
    } catch (e) {}

    let handDescription = '';
    try {
      if (window.alexandria && typeof window.alexandria.describe === 'function') {
        handDescription = window.alexandria.describe();
      } else if (AX.hand && typeof AX.hand.describe === 'function') {
        handDescription = AX.hand.describe();
      }
    } catch (e) {}

    const state = {
      theme: AX.state.theme,
      light: AX.state.light,
      availableThemes: (AX.themeOrder || []).map(id => {
        const t = AX.themes && AX.themes[id];
        return {
          id,
          name: t ? t.name : id,
          conditions: t && Array.isArray(t.conditions) ? t.conditions.slice() : [],
        };
      }),
      tune: Object.assign({}, hl.tune || {}),
      layout: {
        notes: hl.notes || null,
        glosses: hl.glosses || null,
        chrome: hl.chrome || null,
        chapters: hl.chapters || null,
        graph: hl.graph || null,
        libraryOrder: hl.libraryOrder || null,
        libraryPull: hl.libraryPull ? (hl.libraryPull.label || hl.libraryPull.query || null) : null,
        lists: listsClone,
      },
      handDescription,
    };

    const openText = collectOpenText(p);
    if (openText) state.openText = openText;

    if (p === 'graph') {
      const spec = (graph && AX.GRAPHS && AX.GRAPHS[graph])
        || (AX.graphHost && typeof AX.graphHost.spec === 'function' && AX.graphHost.spec())
        || null;
      state.graphName = (spec && spec.name) || graph || '';
      state.arrangeable = !!(spec && spec.embed);
      state.graphReady = !!(AX.graphHost && AX.graphHost.ready);
      state.motifs = collectGraphMotifs();
      const graphDesc = collectGraphDescription();
      if (graphDesc) state.graphDescription = graphDesc;
    }

    return { place: p, graph, state };
  }

  AX.live.collectArrangeState = collectArrangeState;

  // ---------- Card lifecycle & mounting ----------
  function unmountCard(sess) {
    if (!sess) return;
    if (sess.dock && sess.dock.parentNode) {
      sess.dock.remove();
    } else if (sess.el && sess.el.parentNode) {
      sess.el.remove();
    }
    if (sess.P && sess.P.items && Array.isArray(sess.P.items.left) && sess.item) {
      const idx = sess.P.items.left.indexOf(sess.item);
      if (idx >= 0) sess.P.items.left.splice(idx, 1);
    }
    const prevP = sess.P;
    sess.el = null;
    sess.dock = null;
    sess.item = null;
    sess.P = null;
    return prevP;
  }

  function closeArrange(silent) {
    if (!activeArrange) return;
    const sess = activeArrange;
    activeArrange = null;
    sess.state = 'closed';

    if (sess.ctrl) {
      try { sess.ctrl.abort(); } catch (e) {}
      sess.ctrl = null;
    }
    if (typeof sess.cleanupGraphWait === 'function') {
      try { sess.cleanupGraphWait(); } catch (e) {}
      sess.cleanupGraphWait = null;
    }

    const prevP = unmountCard(sess);
    if (!silent && prevP && prevP.col && prevP.col.isConnected && typeof AX.layoutMargins === 'function') {
      AX.layoutMargins(prevP);
    }
  }

  function mountArrangeCard(sess, cardEl) {
    unmountCard(sess);

    const place = currentPlace();
    const P = AX._activePage;
    const canMargin = (place === 'reader' || place === 'studio')
      && !!(P && P.col && P.col.isConnected && P.left && P.left.isConnected && P.items && Array.isArray(P.items.left));

    if (canMargin) {
      const anchor = (sess.blockId && findBlockEl(P.col, sess.blockId))
        || P.col.querySelector('[data-block]')
        || P.col.querySelector('.live-editor')
        || P.col.querySelector('.text-head')
        || P.col;
      P.left.append(cardEl);
      const item = { el: cardEl, anchor, agent: sess.agent };
      P.items.left.push(item);
      sess.mode = 'margin';
      sess.P = P;
      sess.el = cardEl;
      sess.item = item;
      sess.dock = null;
      if (typeof AX.layoutMargins === 'function') AX.layoutMargins(P);
      return;
    }

    const dock = h('div', {
      class: 'live-summon-dock live-arrange-dock',
      role: 'status',
      'aria-live': 'polite',
      'aria-label': agentName(sess.agent) + ' arrangement',
    }, cardEl);
    document.body.append(dock);
    sess.mode = 'bar';
    sess.P = null;
    sess.el = cardEl;
    sess.item = null;
    sess.dock = dock;
  }

  function buildCardShell(sess, statusText) {
    const statusSpan = h('span', { class: 'ans-status' }, ' · ' + statusText);
    const body = h('div', { class: 'ans-body' });
    const foot = h('div', { class: 'ans-foot label' });
    const closeBtn = h('button', {
      type: 'button',
      class: 'ask-close ans-close',
      'aria-label': 'Close',
      title: 'Close (Esc)',
      onclick: () => closeArrange(false),
    }, '×');

    const who = h('div', { class: 'who label' },
      h('span', { class: 'ans-who-text' }, h('b', { class: 'mk-name' }, agentName(sess.agent)), statusSpan),
      closeBtn);

    const el = h('div', {
      class: 'summon answer mk-agent mk-inferred live-arrange-card',
      'data-agent': sess.agent,
    },
      who,
      h('div', { class: 'asked-q mk-you' }, h('span', { class: 'label' }, 'asked '), sess.request),
      body,
      foot);

    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeArrange(false);
      }
    });

    return { el, statusSpan, body, foot };
  }

  // ---------- Graph readiness & graph.directed reply helpers ----------
  function waitForGraphReady(gid, sess, timeoutMs) {
    const G = AX.graphHost;
    if (G && G.ready && G.gid === gid) return Promise.resolve(true);
    return new Promise(resolve => {
      const start = Date.now();
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        clearInterval(iv);
        if (sess.cleanupGraphWait === cancel) sess.cleanupGraphWait = null;
        resolve(ok);
      };
      const cancel = () => finish(false);
      sess.cleanupGraphWait = cancel;
      const iv = setInterval(() => {
        if (activeArrange !== sess || sess.state === 'closed') {
          finish(false);
          return;
        }
        const host = AX.graphHost;
        if (host && host.ready && host.gid === gid) {
          finish(true);
          return;
        }
        if (Date.now() - start >= timeoutMs) {
          finish(!!(host && host.ready && host.gid === gid));
        }
      }, 100);
    });
  }

  function createGraphReplyWaiter(gid, sess, timeoutMs) {
    let settled = false;
    let timer = null;
    let resolver = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      window.removeEventListener('message', onMsg);
      if (sess.cleanupGraphWait === cancel) sess.cleanupGraphWait = null;
    };

    const finish = val => {
      if (settled) return;
      settled = true;
      cleanup();
      if (resolver) resolver(val);
    };

    const onMsg = ev => {
      const m = ev.data || {};
      if (!AX.graphHost || m.type !== 'graph.directed') return;
      const fromGid = typeof AX.graphHost.gidOf === 'function' ? AX.graphHost.gidOf(ev.source) : null;
      if (fromGid !== gid) return;
      finish({
        received: true,
        applied: Number(m.applied) || 0,
        refused: Array.isArray(m.refused) ? m.refused.length : 0,
      });
    };

    const cancel = () => finish(null);

    const promise = new Promise(resolve => {
      resolver = resolve;
    });

    window.addEventListener('message', onMsg);
    sess.cleanupGraphWait = cancel;

    return {
      startTimeout() {
        if (settled) return;
        timer = setTimeout(() => finish({ received: false, applied: null, refused: 0 }), timeoutMs);
      },
      cancel,
      promise,
    };
  }

  function shortLookLabelFrom(done) {
    const raw = done && typeof done.lookName === 'string' ? done.lookName.trim() : '';
    if (!raw) return null;
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length >= 1 && words.length <= 5) return raw;
    return null;
  }

  // ---------- Directive application ----------
  async function applyArrangeResult(sess, done, graphId) {
    const directFn = (window.alexandria && typeof window.alexandria.direct === 'function')
      ? window.alexandria.direct
      : (AX.hand && typeof AX.hand.direct === 'function' ? AX.hand.direct : null);

    const doList = (done && Array.isArray(done.do)) ? done.do.filter(x => x && typeof x === 'object') : [];
    const say = done && typeof done.say === 'string' ? done.say.trim() : '';
    const serverRefused = (done && Array.isArray(done.refused)) ? done.refused.length : 0;

    let appliedCount = 0;
    let refusedCount = serverRefused;
    let batchId = null;

    if (!doList.length || !directFn) {
      return { appliedCount, refusedCount, batchId, say };
    }

    const wireAgent = wireAgentOf(sess.agent);
    const activeGid = graphId
      || (sess.place === 'graph' && AX.graphHost && AX.graphHost.gid)
      || (sess.place === 'graph' && typeof AX.currentGraph === 'function' && AX.currentGraph())
      || null;
    const spec = activeGid && AX.GRAPHS ? AX.GRAPHS[activeGid] : null;
    const isShellVerb = d => d && typeof d.verb === 'string' && SHELL_VERBS.has(d.verb);
    const alreadyWrappedGraph = doList.some(d => d && d.verb === 'graph.direct');
    const isGraphDirectives = sess.place === 'graph'
      && !!(spec && spec.embed)
      && !alreadyWrappedGraph
      && !doList.some(isShellVerb)
      && (done.scope !== 'shell');

    if (isGraphDirectives) {
      if (AX.graphHost && !AX.graphHost.ready) {
        await waitForGraphReady(activeGid, sess, 4000);
        if (activeArrange !== sess || sess.state === 'closed') return null;
      }

      const GRAPH_AGENT_KEY = {
        celestial: { claude: 'claude', codex: 'codex', antigravity: 'antigravity' },
        cloisonne: { claude: 'claude-code', codex: 'codex', antigravity: 'antigravity' },
        murmuration: { claude: 'claude-code', codex: 'codex', antigravity: 'antigravity' },
        pixelfield: { claude: 'claude', codex: 'codex', antigravity: 'antigravity' },
        planet: { claude: 'claude-code', codex: 'codex', antigravity: 'antigravity' },
      };
      const graphAgentKey = (GRAPH_AGENT_KEY[activeGid] && GRAPH_AGENT_KEY[activeGid][sess.agent])
        || wireAgent;
      const preparedList = doList.map(d => Object.assign({}, d, { agent: d.agent || graphAgentKey }));
      const lookName = shortLookLabelFrom(done);
      const params = lookName ? { list: preparedList, lookName } : { list: preparedList };
      const wrapper = [{
        agent: wireAgent,
        verb: 'graph.direct',
        target: { graph: activeGid },
        params,
        reason: say || sess.request,
      }];

      const waiter = createGraphReplyWaiter(activeGid, sess, 3000);
      let res = [];
      applyingDirectives = true;
      try {
        res = directFn(wrapper) || [];
      } finally {
        applyingDirectives = false;
      }

      const first = res[0];
      if (!first || first.status === 'refused') {
        waiter.cancel();
        appliedCount = 0;
        refusedCount = serverRefused + doList.length;
        batchId = null;
      } else {
        const shellRefused = Array.isArray(first.shellRefused) ? first.shellRefused.length : 0;
        waiter.startTimeout();
        const reply = await waiter.promise;
        if (activeArrange !== sess || sess.state === 'closed') return null;

        if (reply && reply.received) {
          appliedCount = reply.applied;
          refusedCount = serverRefused + shellRefused + reply.refused;
        } else {
          appliedCount = Math.max(0, doList.length - shellRefused);
          refusedCount = serverRefused + shellRefused;
        }
        batchId = appliedCount > 0 ? first.batch : null;
      }
      return { appliedCount, refusedCount, batchId, say };
    }

    // Shell directives (or pre-wrapped graph.direct inside shell list)
    const prepared = doList.map(d => ({
      agent: wireAgent,
      verb: d.verb,
      target: (d.target && typeof d.target === 'object') ? d.target : {},
      params: (d.params && typeof d.params === 'object') ? d.params : {},
      reason: d.reason || say || sess.request,
    }));

    const hasWrappedGraph = prepared.some(d => d.verb === 'graph.direct');
    const waiter = (hasWrappedGraph && activeGid) ? createGraphReplyWaiter(activeGid, sess, 3000) : null;

    let res = [];
    applyingDirectives = true;
    try {
      res = directFn(prepared) || [];
    } finally {
      applyingDirectives = false;
    }

    let shellApplied = 0;
    let shellRefused = 0;
    let undoableBatch = null;
    let sentGraphCount = 0;

    for (let i = 0; i < res.length; i++) {
      const r = res[i];
      const orig = prepared[i];
      if (r.status === 'applied') {
        shellApplied++;
        if (undoableBatch == null && orig && orig.verb !== 'view.revert' && orig.verb !== 'view.keep') {
          undoableBatch = r.batch;
        }
      } else if (r.status === 'sent') {
        sentGraphCount++;
        if (undoableBatch == null) undoableBatch = r.batch;
      } else if (r.status === 'refused') {
        shellRefused++;
      }
      if (Array.isArray(r.shellRefused)) {
        shellRefused += r.shellRefused.length;
      }
    }

    if (waiter) {
      if (sentGraphCount > 0) {
        waiter.startTimeout();
        const reply = await waiter.promise;
        if (activeArrange !== sess || sess.state === 'closed') return null;
        if (reply && reply.received) {
          shellApplied += reply.applied;
          shellRefused += reply.refused;
          if (reply.applied === 0 && shellApplied === 0) undoableBatch = null;
        } else {
          shellApplied += sentGraphCount;
        }
      } else {
        waiter.cancel();
      }
    }

    appliedCount = shellApplied;
    refusedCount = serverRefused + shellRefused;
    batchId = appliedCount > 0 ? undoableBatch : null;
    return { appliedCount, refusedCount, batchId, say };
  }

  // ---------- Execute POST /api/arrange with SSE streaming ----------
  function startArrange(opts) {
    const { agent, request, place, blockId } = opts;

    if (typeof origCloseSummon === 'function') origCloseSummon(true);
    closeArrange(true);

    AX.store.set('lastAgent', agent);

    const collected = collectArrangeState(place);
    const payload = {
      agent,
      request,
      place: collected.place,
      graph: collected.graph,
      state: collected.state,
    };

    const ctrl = new AbortController();
    const sess = {
      agent,
      request,
      place: collected.place,
      graph: collected.graph,
      blockId: blockId || null,
      mode: (collected.place === 'reader' || collected.place === 'studio') ? 'margin' : 'bar',
      state: 'arranging',
      ctrl,
      el: null,
      dock: null,
      item: null,
      P: null,
      batchId: null,
      cleanupGraphWait: null,
    };
    activeArrange = sess;

    const ui = buildCardShell(sess, 'arranging');
    const statusMsgEl = h('span', { class: 'arr-status-msg' }, 'arranging…');
    const waitEl = h('span', { class: 'ans-wait' },
      h('span', { class: 'ans-pulse', 'aria-hidden': 'true' }),
      statusMsgEl);
    const cancelBtn = h('button', {
      type: 'button',
      class: 'vb ans-cancel',
      onclick: () => closeArrange(false),
    }, 'Cancel');
    ui.foot.append(waitEl, cancelBtn);
    mountArrangeCard(sess, ui.el);

    let gotDone = false;
    let gotError = false;
    const isStale = () => activeArrange !== sess || ctrl.signal.aborted || sess.state === 'closed';

    function showError(message) {
      if (isStale() || gotError || gotDone) return;
      gotError = true;
      sess.ctrl = null;
      sess.state = 'error';

      const plain = String(message || 'Network unavailable — could not reach the agent.').trim();
      ui.statusSpan.textContent = ' · did not arrange';
      ui.body.innerHTML = '';
      ui.body.append(h('p', { class: 'live-summon-err' }, plain));
      ui.foot.innerHTML = '';
      ui.foot.append(
        h('button', {
          type: 'button',
          class: 'vb',
          onclick: () => startArrange({ agent, request, place: collected.place, blockId }),
        }, 'Try again'),
        h('button', {
          type: 'button',
          class: 'vb arr-close',
          onclick: () => closeArrange(false),
        }, 'Close (Esc)')
      );
      if (sess.mode === 'margin' && sess.P && sess.P.col && sess.P.col.isConnected && typeof AX.layoutMargins === 'function') {
        AX.layoutMargins(sess.P);
      }
    }

    async function showDone(doneObj) {
      if (isStale() || gotError || gotDone) return;
      gotDone = true;
      sess.ctrl = null;

      const applied = await applyArrangeResult(sess, doneObj || {}, collected.graph);
      if (!applied || activeArrange !== sess || sess.state === 'closed') return;

      sess.state = 'arranged';
      sess.batchId = applied.batchId;

      const statusLabel = applied.appliedCount > 0 ? 'arranged' : 'nothing applied';
      const resultUi = buildCardShell(sess, statusLabel);

      if (applied.say) {
        resultUi.body.append(h('p', { class: 'arr-say', html: md(applied.say) }));
      }
      if (applied.refusedCount > 0) {
        resultUi.body.append(
          h('p', { class: 'live-arrange-counts label' }, `${applied.appliedCount} applied, ${applied.refusedCount} refused`)
        );
      }

      if (applied.batchId != null) {
        resultUi.foot.append(
          h('button', {
            type: 'button',
            class: 'vb arr-stepback',
            onclick: () => {
              const bid = sess.batchId;
              closeArrange(true);
              if (window.alexandria && typeof window.alexandria.stepBackBatch === 'function') {
                window.alexandria.stepBackBatch(bid);
              } else if (window.alexandria && typeof window.alexandria.stepBack === 'function') {
                window.alexandria.stepBack();
              } else if (AX.hand && typeof AX.hand.stepBackBatch === 'function') {
                AX.hand.stepBackBatch(bid);
              }
            },
          }, 'Step back')
        );
      }
      resultUi.foot.append(
        h('button', {
          type: 'button',
          class: 'vb arr-close',
          onclick: () => closeArrange(false),
        }, 'Close (Esc)')
      );

      // Mount / re-mount after AX.render() so the card survives directive application cleanly.
      mountArrangeCard(sess, resultUi.el);
    }

    function handleSseFrame(rawFrame) {
      if (isStale() || gotDone || gotError) return;
      let eventType = '';
      const dataLines = [];
      for (const line of rawFrame.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        let val = colon === -1 ? '' : line.slice(colon + 1);
        if (val.startsWith(' ')) val = val.slice(1);
        if (field === 'event') eventType = val.trim();
        else if (field === 'data') dataLines.push(val);
      }
      if (!eventType && !dataLines.length) return;
      const dataStr = dataLines.join('\n');
      let parsed = null;
      if (dataStr) {
        try { parsed = JSON.parse(dataStr); } catch (e) { parsed = dataStr; }
      }
      const kind = eventType || (parsed && typeof parsed === 'object' && parsed.type) || 'progress';

      if (kind === 'error') {
        const msg = (parsed && typeof parsed === 'object' && (parsed.message || parsed.error))
          || (typeof parsed === 'string' && parsed)
          || 'The agent could not arrange this.';
        showError(msg);
        return;
      }

      if (kind === 'done') {
        const doneObj = (parsed && typeof parsed === 'object') ? parsed : { do: [], say: typeof parsed === 'string' ? parsed : '' };
        showDone(doneObj);
        return;
      }

      if (kind === 'progress') {
        const msg = (parsed && typeof parsed === 'object' && (parsed.message || parsed.status || parsed.text))
          || (typeof parsed === 'string' ? parsed : '');
        if (msg) statusMsgEl.textContent = msg;
      }
    }

    (async () => {
      let res;
      try {
        res = await fetch('/api/arrange', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'text/event-stream, application/json',
          },
          body: JSON.stringify(payload),
          signal: ctrl.signal,
          cache: 'no-store',
        });
      } catch (err) {
        if (ctrl.signal.aborted || (err && err.name === 'AbortError')) return;
        showError('Network unavailable — could not reach the agent.');
        return;
      }

      if (isStale()) return;

      const ct = (res.headers.get('content-type') || '').toLowerCase();

      if (!res.ok) {
        let msg = 'Request failed (' + res.status + ').';
        try {
          if (ct.includes('application/json')) {
            const errJson = await res.json();
            if (errJson && (errJson.message || errJson.error)) msg = errJson.message || errJson.error;
          } else {
            const errText = (await res.text()).trim();
            if (errText) msg = errText;
          }
        } catch (e) {}
        showError(msg);
        return;
      }

      // Plain JSON response fallback
      if (ct.includes('application/json')) {
        try {
          const data = await res.json();
          if (data && (data.error || data.message) && !Array.isArray(data.do) && typeof data.say !== 'string') {
            showError(data.message || data.error);
            return;
          }
          showDone(data);
        } catch (err) {
          if (!ctrl.signal.aborted) showError('Could not read the agent’s arrangement.');
        }
        return;
      }

      // SSE streaming via ReadableStream
      if (!res.body || typeof res.body.getReader !== 'function') {
        try {
          const fullText = await res.text();
          for (const frame of fullText.replace(/\r\n/g, '\n').split('\n\n')) {
            if (frame.trim()) handleSseFrame(frame);
          }
          if (!gotDone && !gotError && !isStale()) {
            showError('Connection closed before the agent finished arranging.');
          }
        } catch (err) {
          if (!ctrl.signal.aborted) showError('Network unavailable — could not reach the agent.');
        }
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (isStale()) {
            try { await reader.cancel(); } catch (e) {}
            return;
          }
          if (value) {
            buf += decoder.decode(value, { stream: !done });
          } else if (done) {
            buf += decoder.decode();
          }

          buf = buf.replace(/\r\n/g, '\n');
          if (done) buf = buf.replace(/\r/g, '\n');

          let sep;
          while ((sep = buf.indexOf('\n\n')) !== -1) {
            const frame = buf.slice(0, sep);
            buf = buf.slice(sep + 2);
            if (frame.trim()) handleSseFrame(frame);
            if (gotDone || gotError || isStale()) break;
          }

          if (gotDone || gotError || isStale()) {
            if (!done) {
              try { await reader.cancel(); } catch (e) {}
            }
            break;
          }

          if (done) {
            if (buf.trim()) handleSseFrame(buf);
            break;
          }
        }
      } catch (err) {
        if (ctrl.signal.aborted || (err && err.name === 'AbortError')) return;
        showError('Network unavailable — could not reach the agent.');
        return;
      }

      if (!gotDone && !gotError && !isStale()) {
        showError('Connection closed before the agent finished arranging.');
      }
    })();
  }

  // ---------- Wrap AX.summon, AX.summonOpen, and AX.closeSummon ----------
  const origSummon = AX.summon;
  const origSummonOpen = AX.summonOpen;
  const origCloseSummon = AX.closeSummon;

  AX.summonOpen = function () {
    return Boolean((origSummonOpen && origSummonOpen()) || activeArrange);
  };

  AX.closeSummon = function (silent) {
    if (origCloseSummon) origCloseSummon.apply(AX, arguments);
    if (!activeArrange || applyingDirectives) return;
    if (silent) {
      // Keep a floating bar arrange card alive across same-surface re-renders (e.g. Hold U),
      // but close if the user navigated to a different place or if a margin card was torn down.
      const curGraph = currentPlace() === 'graph'
        ? ((AX.graphHost && AX.graphHost.gid) || (typeof AX.currentGraph === 'function' && AX.currentGraph()) || null)
        : null;
      if (
        activeArrange.mode === 'bar'
        && activeArrange.place === currentPlace()
        && (activeArrange.place !== 'graph' || activeArrange.graph === curGraph)
        && activeArrange.el
        && activeArrange.el.isConnected
      ) {
        return;
      }
      closeArrange(true);
      return;
    }
    closeArrange(false);
  };

  function resolveComposerBlockId(composer) {
    const P = AX._activePage;
    if (!P || !P.items || !Array.isArray(P.items.left)) return null;
    const item = P.items.left.find(it => it && it.el === composer);
    const anchor = item && item.anchor;
    if (!anchor) return null;
    if (anchor.dataset && anchor.dataset.block) return anchor.dataset.block;
    const blk = anchor.closest ? anchor.closest('[data-block]') : null;
    return blk && blk.dataset ? blk.dataset.block : null;
  }

  function isAgentButtonAvailable(composer, id) {
    if (!id) return false;
    const btn = composer.querySelector('.ask-agents button[data-agent="' + id + '"]');
    if (!btn) return false;
    return !btn.disabled && !btn.classList.contains('is-unavailable') && !btn.classList.contains('is-checking');
  }

  function wireComposerArrange(composer, place, blockId) {
    if (!composer || composer.dataset.arrangeWired) return;
    composer.dataset.arrangeWired = '1';

    const input = composer.querySelector('.ask-input');
    const sendBtn = composer.querySelector('.ask-send');
    if (!input || !sendBtn) return;

    function maybeIntercept(e) {
      if (!composer.isConnected) return;
      if (sendBtn.disabled || input.disabled) return;

      const raw = input.value;
      const typedAgent = parseLeadingHandle(raw);
      if (typedAgent && !isAgentButtonAvailable(composer, typedAgent)) {
        // Let 05-summon.js display its normal unavailable-agent notice.
        return;
      }

      const activeBtn = composer.querySelector('.ask-agents button.on');
      const chosen = typedAgent || (activeBtn && activeBtn.dataset ? activeBtn.dataset.agent : null);
      if (!chosen || !isAgentButtonAvailable(composer, chosen)) {
        return;
      }

      const cleaned = stripLeadingHandle(raw, typedAgent);
      if (!cleaned) {
        // Let 05-summon.js display its normal empty-input notice.
        return;
      }

      const graphSpec = place === 'graph'
        ? ((AX.graphHost && typeof AX.graphHost.spec === 'function' && AX.graphHost.spec())
            || (typeof AX.currentGraph === 'function' && AX.GRAPHS && AX.GRAPHS[AX.currentGraph()])
            || null)
        : null;

      if (!shouldArrange(cleaned, place, graphSpec)) return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      startArrange({ agent: chosen, request: cleaned, place, blockId });
    }

    // Capture-phase listeners on the composer (guaranteed to fire before target bubble listeners on .ask-input / .ask-send)
    composer.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (e.target !== input) return;
      maybeIntercept(e);
    }, true);

    composer.addEventListener('click', e => {
      if (!e.target || !e.target.closest || !e.target.closest('.ask-send')) return;
      maybeIntercept(e);
    }, true);
  }

  AX.summon = function (preset) {
    closeArrange(true);
    const res = origSummon ? origSummon.apply(AX, arguments) : undefined;
    const composer = document.querySelector('.summon.composer');
    if (composer) {
      const place = (preset && preset.place) || currentPlace();
      const blockId = (preset && preset.blockId) || resolveComposerBlockId(composer);
      wireComposerArrange(composer, place, blockId);
    }
    return res;
  };
})();
