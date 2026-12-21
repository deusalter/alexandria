/* Alexandria shell — the agent's hand on the interface.
   window.alexandria.direct(list) runs directives shaped like tool calls:
   { agent, verb, target, params, reason }. Everything an agent changes is listed in plain words,
   marked with that agent's name, can be stepped back and reverted, and U shows the interface as it was.
   What the contract forbids is refused, and the refusal is logged. */
(function () {
  'use strict';
  const { h, agentName } = AX;
  const AGENT_ALIAS = { 'claude-code': 'claude', claude: 'claude', codex: 'codex', antigravity: 'antigravity' };

  // The limits the contract states (THEME-CONTRACT.md §5). An agent may move within these, never past them.
  const BOUNDS = {
    size: [17, 24], leading: [1.45, 1.8], measure: [56, 72], warmth: [-1, 1], contrast: [0.85, 1],
    minContrastRatio: 7, maxContrastRatio: 16,
  };
  const REGIONS = {
    notes: { place: ['margin', 'inline'] },
    glosses: { state: ['margin', 'folded'] },
    chrome: { state: ['normal', 'quiet'] },
    chapters: { state: ['open', 'folded'] },
    graph: { graph: null },
  };
  const TEXT_EDIT_VERBS = new Set(['text.edit', 'words.edit', 'memory.edit', 'note.edit', 'manuscript.edit']);
  const YOUR_WORD_REGIONS = new Set(['your-words', 'manuscript', 'text', 'words']);
  const LIBRARY_ORDERS = ['acquired', 'author', 'marked'];
  const LIST_RULES = {
    'human-memory': {
      list: ['entries', 'notes'],
      order: ['chronological', 'reverse', 'kind', 'count', 'title'],
    },
    'agent-memory': {
      agent: ['claude', 'codex', 'antigravity'],
      group: ['all', 'understanding', 'hypotheses', 'interpretations', 'research'],
      order: ['default', 'confidence', 'recent'],
    },
    discovery: {
      group: ['all', 'new', 'kept', 'contested', 'dismissed'],
      order: ['status', 'strength', 'recent', 'agent'],
    },
  };

  function emptyState(theme, light) {
    return {
      theme, light,
      tune: {},
      notes: null, glosses: null, chrome: null, graph: null, chapters: null,
      libraryOrder: null,
      libraryPull: null,
      lists: { 'human-memory': null, 'agent-memory': null, discovery: null },
      by: {},
    };
  }

  const hand = AX.hand = {
    log: [],      // { n, batch, d, status: 'applied'|'refused'|'superseded'|'stepped-back'|'sent'|'silent'|'left', why, statusNote }
    layout: {
      notes: null, glosses: null, chrome: null, graph: null, chapters: null,
      libraryOrder: null, libraryPull: null,
      lists: { 'human-memory': null, 'agent-memory': null, discovery: null },
      tune: {}, by: {},
    },
    base: null,   // { theme, light } before any agent touched anything
    views: AX.store.get('views', []),
    holding: false,
  };
  let nextBatch = 1;

  // Compute a real pulled-forward set over your library (delegating to surfaces.js when present).
  function computeLibraryPull(rawQuery) {
    if (typeof AX.computeLibraryPull === 'function') return AX.computeLibraryPull(rawQuery);
    const A = AX.A;
    const query = String(rawQuery || '').trim();
    const q = query.toLowerCase();
    if (!q || !A) return { query, ids: [], bookCount: 0, msCount: 0, count: 0, label: '' };
    const tokens = q.split(/\s+/).filter(Boolean);
    const motifIds = (A.motifs || []).filter(m => {
      const hay = (m.id + ' ' + m.name + ' ' + (m.gloss || '')).toLowerCase();
      return hay.includes(q) || tokens.some(tok => tok.length >= 3 && hay.includes(tok));
    }).map(m => m.id);
    const works = (A.works || []).filter(w => {
      const hay = [w.title, w.author, ...(w.subjects || []), w.note || '', w.kind || ''].join(' ').toLowerCase();
      return hay.includes(q) || (w.motifs || []).some(m => motifIds.includes(m));
    });
    const ms = (A.manuscripts || []).filter(m => {
      const hay = [m.title, m.premise || '', m.synopsis || '', ...(m.motifs || [])].join(' ').toLowerCase();
      return hay.includes(q) || (m.motifs || []).some(mid => motifIds.includes(mid));
    });
    const ids = [...works.map(w => w.id), ...ms.map(m => m.id)];
    const bookCount = works.length, msCount = ms.length, count = ids.length;
    const parts = [];
    if (bookCount) parts.push(`${bookCount} book${bookCount === 1 ? '' : 's'}`);
    if (msCount) parts.push(`${msCount} manuscript${msCount === 1 ? '' : 's'}`);
    const label = count ? `${parts.join(' and ')} that touch ${query}` : '';
    return { query, ids, bookCount, msCount, count, label };
  }

  // Fallback shell-level validation for graph directives when AX.graphLooks is not yet loaded.
  function fallbackValidateGraphList(list) {
    const refused = [];
    list.forEach((item, index) => {
      const verb = String((item && item.verb) || '');
      const p = (item && item.params) || {};
      if (/^(hideLabels|removeLabels|dropLabels|hideAllLabels)$/i.test(verb) || (p.hide === true && /label/i.test(verb))) {
        refused.push({ index, verb, reason: 'Labels must stay readable; an agent may not hide all labels.' });
      } else if (/^(deleteEdge|removeEdge|hideEdges|fakeEdge|inventEdge|fabricate)$/i.test(verb)) {
        refused.push({ index, verb, reason: 'Real relationships may never be hidden or fabricated.' });
      }
    });
    return { ok: refused.length === 0, refused };
  }

  function refuse(d, why) { return { ok: false, why }; }
  function check(d) {
    const p = d.params || {}, t = d.target || {};
    if (!AGENT_ALIAS[d.agent]) return refuse(d, 'Unknown agent. Only Claude Code, Codex and Antigravity have a hand here.');
    if (TEXT_EDIT_VERBS.has(d.verb)) return refuse(d, 'Your own words are never changed by an agent.');
    switch (d.verb) {
      case 'theme.switch':
        if (!AX.themes[p.theme]) return refuse(d, `There is no theme called “${p.theme}”.`);
        if (p.light && !AX.themes[p.theme].conditions.includes(p.light)) return refuse(d, `${AX.themes[p.theme].name} has no ${p.light} condition.`);
        return { ok: true };
      case 'tokens.tune':
        for (const k of Object.keys(p)) {
          if (!BOUNDS[k]) return refuse(d, `“${k}” is not a token an agent may tune. Tunable: size, leading, measure, warmth, contrast.`);
          const [lo, hi] = BOUNDS[k];
          if (typeof p[k] !== 'number' || p[k] < lo || p[k] > hi) return refuse(d, `${k} ${p[k]} is outside the contract’s limits (${lo} to ${hi}).` + (k === 'size' && p[k] < lo ? ' Body text may not be set below 17 px.' : '') + (k === 'contrast' && p[k] < lo ? ' Lowering contrast that far would fail the 7:1 reading floor.' : ''));
        }
        if (p.contrast != null || p.warmth != null) {
          const ratio = previewRatio(p);
          if (ratio < BOUNDS.minContrastRatio) return refuse(d, `That would leave body text at ${ratio.toFixed(1)}:1 against its page; the floor is 7:1.`);
        }
        return { ok: true };
      case 'layout.arrange': {
        const reg = t.region;
        if (reg === 'marks' || reg === 'provenance') return refuse(d, 'Provenance marks may never be hidden or restyled by an agent: whose words these are must always be legible.');
        if (YOUR_WORD_REGIONS.has(reg)) return refuse(d, 'Your own words are never changed by an agent.');
        if (reg === 'notes' && p.place && !REGIONS.notes.place.includes(p.place)) return refuse(d, `Your notes may not be moved to the ${p.place}: your words stand on the right or under their paragraph, never on the agents’ side.`);
        if (reg === 'glosses' && p.state === 'hidden') return refuse(d, 'Agent glosses may be folded to a mark, not hidden: what an agent said here must stay findable.');
        if (reg === 'chapters' && p.state === 'hidden') return refuse(d, 'Your chapter list may be folded to a mark, not hidden.');
        if (!REGIONS[reg]) return refuse(d, `“${reg}” is not a region an agent may arrange. Regions: notes, glosses, chrome, chapters, graph.`);
        if (reg === 'graph' && !AX.GRAPHS[p.graph]) return refuse(d, `There is no graph called “${p.graph}”.`);
        for (const [k, allowed] of Object.entries(REGIONS[reg])) if (allowed && p[k] != null && !allowed.includes(p[k])) return refuse(d, `${reg}.${k} may be ${allowed.join(' or ')}, not ${p[k]}.`);
        return { ok: true };
      }
      case 'library.order': {
        if (!p.by || !LIBRARY_ORDERS.includes(p.by)) return refuse(d, `The shelf stands by when acquired, author, or most marked — not “${p.by ?? ''}”.`);
        return { ok: true };
      }
      case 'library.pull': {
        if (p.clear) return { ok: true };
        const q = String(p.query || '').trim();
        if (!q) return refuse(d, 'Pulling books forward needs a subject or question.');
        const pull = computeLibraryPull(q);
        if (!pull || !pull.count) return refuse(d, `No books in your library touch “${q}”; nothing was invented.`);
        d.params._pull = {
          query: pull.query || q,
          ids: Array.isArray(pull.ids) ? pull.ids.slice() : [],
          bookCount: pull.bookCount || 0,
          msCount: pull.msCount || 0,
          count: pull.count,
          label: pull.label || `${pull.count} book${pull.count === 1 ? '' : 's'} that touch ${q}`,
        };
        return { ok: true };
      }
      case 'list.arrange': {
        const surf = t.surface;
        const rules = LIST_RULES[surf];
        if (!rules) return refuse(d, `“${surf ?? ''}” is not a list an agent may arrange. Surfaces: human-memory, agent-memory, discovery.`);
        if (surf === 'agent-memory' && p.agent === 'claude-code') p.agent = 'claude';
        const keys = Object.keys(p).filter(k => !k.startsWith('_') && p[k] != null);
        if (!keys.length) return refuse(d, `Arranging ${surf} needs at least one option (${Object.keys(rules).join(', ')}).`);
        for (const k of keys) {
          if (!rules[k]) return refuse(d, `“${k}” cannot be arranged on ${surf}. Allowed: ${Object.keys(rules).join(', ')}.`);
          if (!rules[k].includes(p[k])) return refuse(d, `${surf}.${k} may be ${rules[k].join(', ')}, not “${p[k]}”.`);
        }
        return { ok: true };
      }
      case 'graph.direct': {
        if (!Array.isArray(p.list) || !p.list.length) return refuse(d, 'graph.direct needs params.list: the directives for the graph itself.');
        const G = AX.graphHost, g = G && G.spec();
        if (!g || !G.frame) return refuse(d, 'No graph is open; open the Graph first.');
        if (!g.embed) return refuse(d, `${g.name} takes no directions.`);
        if (!G.ready) return refuse(d, `${g.name} is still drawing.`);
        const val = (AX.graphLooks && typeof AX.graphLooks.validateList === 'function')
          ? AX.graphLooks.validateList(G.gid, p.list)
          : fallbackValidateGraphList(p.list);
        if (val && !val.ok && Array.isArray(val.refused) && val.refused.length) {
          const badIdx = new Set(val.refused.map(r => r.index));
          const kept = p.list.filter((_, idx) => !badIdx.has(idx));
          const reasons = val.refused.map(r => r.reason).filter(Boolean);
          if (!kept.length) return refuse(d, reasons.join(' ') || 'Refused by shell safety limits.');
          d.params._sendList = kept;
          d.params._shellRefused = reasons;
        }
        return { ok: true };
      }
      case 'view.keep': if (!p.name) return refuse(d, 'A kept view needs a name.'); return { ok: true };
      case 'view.revert': return { ok: true };
      default: return refuse(d, `“${d.verb}” is not in the vocabulary. Verbs: theme.switch, tokens.tune, layout.arrange, library.order, library.pull, list.arrange, graph.direct, view.keep, view.revert.`);
    }
  }

  // ---------- colour arithmetic for tune ----------
  const hex2rgb = hx => { hx = hx.trim().replace('#', ''); if (hx.length === 3) hx = hx.split('').map(c => c + c).join(''); const n = parseInt(hx, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const rgb2hex = c => '#' + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  hand.ratio = ratio; hand.hex2rgb = hex2rgb;
  function baseTokens() {
    const st = document.documentElement.style, saved = {};
    ['--leaf', '--ground', '--ink', '--ink-you'].forEach(k => { saved[k] = st.getPropertyValue(k); st.removeProperty(k); });
    const cs = getComputedStyle(document.documentElement);
    const out = { leaf: cs.getPropertyValue('--leaf'), ground: cs.getPropertyValue('--ground'), ink: cs.getPropertyValue('--ink'), you: cs.getPropertyValue('--ink-you') };
    for (const k in saved) if (saved[k]) st.setProperty(k, saved[k]);
    return out;
  }
  function tunedColours(tune) {
    const b = baseTokens(); const leaf = hex2rgb(b.leaf), ground = hex2rgb(b.ground), ink = hex2rgb(b.ink), you = hex2rgb(b.you);
    const dark = lum(leaf) < 0.2;
    const w = tune.warmth || 0;
    const warmT = dark ? [58, 40, 22] : [246, 214, 160], coolT = dark ? [20, 28, 40] : [214, 226, 240];
    const tgt = w >= 0 ? warmT : coolT, a = Math.abs(w) * (dark ? 0.35 : 0.3);
    const L = mix(leaf, tgt, a), G = mix(ground, tgt, a * 0.8);
    const c = tune.contrast == null ? 1 : tune.contrast;
    const I = mix(ink, L, (1 - c) * 1.6), H = mix(you, L, (1 - c) * 1.6);
    return { leaf: rgb2hex(L), ground: rgb2hex(G), ink: rgb2hex(I), you: rgb2hex(H), ratio: ratio(I, L) };
  }
  function previewRatio(p) { const cur = Object.assign({}, hand.layout.tune || {}, p); return tunedColours(cur).ratio; }
  hand.currentRatio = () => { const b = baseTokens(); return ratio(hex2rgb(b.ink), hex2rgb(b.leaf)); };

  // ---------- fold the log into a state ----------
  function derive(upto) {
    const st = emptyState(hand.base ? hand.base.theme : AX.state.theme, hand.base ? hand.base.light : AX.state.light);
    for (const e of hand.log.slice(0, upto == null ? hand.log.length : upto)) {
      if (e.status !== 'applied') continue;
      const d = e.d, p = d.params || {}, t = d.target || {}, a = AGENT_ALIAS[d.agent];
      if (d.verb === 'theme.switch') { st.theme = p.theme; if (p.light) st.light = p.light; else if (!AX.themes[p.theme].conditions.includes(st.light)) st.light = AX.themes[p.theme].conditions[0]; st.by.theme = a; }
      if (d.verb === 'tokens.tune') { Object.assign(st.tune, p); st.by.page = a; }
      if (d.verb === 'layout.arrange') { const reg = t.region; const v = p.place || p.state || p.graph; st[reg] = v; st.by[reg] = a; }
      if (d.verb === 'library.order') { st.libraryOrder = p.by; st.by.libraryOrder = a; }
      if (d.verb === 'library.pull') {
        if (p.clear) { st.libraryPull = null; delete st.by.libraryPull; }
        else {
          const pull = p._pull || computeLibraryPull(p.query);
          if (pull && pull.count) { st.libraryPull = Object.assign({}, pull, { by: a }); st.by.libraryPull = a; }
        }
      }
      if (d.verb === 'list.arrange') {
        const surf = t.surface;
        if (surf && Object.prototype.hasOwnProperty.call(st.lists, surf)) {
          const prev = Object.assign({}, st.lists[surf] || {});
          const next = Object.assign({}, prev);
          for (const [k, v] of Object.entries(p)) if (!k.startsWith('_') && v != null) next[k] = v;
          if (surf === 'human-memory' && p.list && p.list !== prev.list && p.order == null) delete next.order;
          next.by = a;
          st.lists[surf] = next;
          st.by['list:' + surf] = a;
        }
      }
    }
    return st;
  }
  function apply(st, opts = {}) {
    const root = document.documentElement.style;
    ['--leaf', '--ground', '--ink', '--ink-you', '--text-size', '--leading', '--measure'].forEach(k => root.removeProperty(k));
    const lists = Object.assign({ 'human-memory': null, 'agent-memory': null, discovery: null }, st.lists || {});
    hand.layout = {
      notes: st.notes || null,
      glosses: st.glosses || null,
      chrome: st.chrome || null,
      graph: st.graph || null,
      chapters: st.chapters || null,
      libraryOrder: st.libraryOrder || null,
      libraryPull: st.libraryPull || null,
      lists,
      tune: st.tune || {},
      by: st.by || {},
    };
    const themeChanged = st.theme !== AX.state.theme, lightChanged = st.light !== AX.state.light;
    if (themeChanged) { AX.state.theme = st.theme; document.documentElement.dataset.theme = st.theme; document.getElementById('theme-name').textContent = AX.themes[st.theme].short || AX.themes[st.theme].name; }
    if (lightChanged || themeChanged) { AX.state.light = st.light; document.documentElement.dataset.light = st.light; }
    const t = st.tune || {};
    if (t.size) root.setProperty('--text-size', t.size + 'px');
    if (t.leading) root.setProperty('--leading', t.leading);
    if (t.measure) root.setProperty('--measure', t.measure + 'ch');
    if (t.warmth != null || t.contrast != null) { const c = tunedColours(t); root.setProperty('--leaf', c.leaf); root.setProperty('--ground', c.ground); root.setProperty('--ink', c.ink); root.setProperty('--ink-you', c.you); }
    if (!opts.noRender) AX.render({ keepScroll: true });
    drawStamp(); if (!document.getElementById('hand').hidden) draw();
  }
  hand.applyLayout = function () {
    document.body.classList.toggle('chrome-quiet', hand.layout.chrome === 'quiet');
    const by = hand.layout.by || {};
    const col = document.querySelector('.reading-body');
    const pageAgent = by.page || by.notes || by.glosses || by.chapters;
    if (col && pageAgent && !hand.holding) col.dataset.arrangedBy = agentName(pageAgent); else if (col) delete col.dataset.arrangedBy;
    const tn = document.getElementById('theme-name');
    if (tn) tn.dataset.chosenBy = by.theme && !hand.holding ? agentName(by.theme) : '';
    drawStamp();
  };

  function active() { return hand.log.filter(e => e.status === 'applied'); }
  function effectiveActive() { return active().filter(x => x.d.verb !== 'view.keep' && x.d.verb !== 'view.revert'); }

  function sentence(d) {
    const p = d.params || {}, t = d.target || {}, a = agentName(AGENT_ALIAS[d.agent] || d.agent);
    if (TEXT_EDIT_VERBS.has(d.verb)) return `${a} asked to edit your own words`;
    switch (d.verb) {
      case 'theme.switch': return `${a} switched the theme to ${AX.themes[p.theme] ? AX.themes[p.theme].name : p.theme}${p.light ? ', ' + (AX.themes[p.theme]?.conditionNames?.[p.light] || p.light) : ''}`;
      case 'tokens.tune': return `${a} retuned the page: ` + Object.entries(p).map(([k, v]) => ({ size: `text ${v} px`, leading: `leading ${v}`, measure: `measure ${v} characters`, warmth: `${v >= 0 ? 'warmer' : 'cooler'} ground (${v})`, contrast: `contrast ×${v}` }[k] || k + ' ' + v)).join(', ');
      case 'layout.arrange': {
        const r = t.region; const v = p.place || p.state || p.graph;
        if (YOUR_WORD_REGIONS.has(r)) return `${a} asked to alter your own words`;
        return `${a} ` + ({
          notes: v === 'inline' ? 'set your notes under their paragraphs, beside the text' : v === 'margin' ? 'set your notes in the right margin' : 'tried to move your notes to the ' + v,
          glosses: v === 'folded' ? 'folded the agents’ glosses to marks' : v === 'margin' ? 'opened the agents’ glosses' : 'tried to set the agents’ glosses to ' + v,
          chapters: v === 'folded' ? 'folded your chapter list to a mark' : v === 'open' ? 'opened your chapter list' : 'tried to set your chapter list to ' + v,
          chrome: `made the navigation ${v}`,
          graph: `chose the graph ${AX.GRAPHS[v]?.name || v}`,
        }[r] || `asked to change “${r}”`);
      }
      case 'library.order': {
        const ord = { acquired: 'when acquired', author: 'author', marked: 'most marked' }[p.by] || p.by;
        return `${a} stood the Library by ${ord}`;
      }
      case 'library.pull': {
        if (p.clear) return `${a} cleared the pulled set in the Library`;
        if (p._pull && p._pull.label) return `${a} pulled forward ${p._pull.label}`;
        return `${a} asked to pull forward books touching “${p.query || ''}”`;
      }
      case 'list.arrange': {
        const surf = t.surface;
        if (surf === 'human-memory') {
          const ord = { chronological: 'chronological', reverse: 'newest first', kind: 'by kind', count: 'most notes first', title: 'by title' }[p.order] || p.order;
          if (p.list === 'notes') return `${a} opened Your notes in books` + (ord ? `, ordered ${ord}` : '');
          if (p.list === 'entries') return `${a} opened Journals, letters, conversations` + (ord ? `, ordered ${ord}` : '');
          return `${a} arranged Your memory` + (ord ? `: ${ord}` : '');
        }
        if (surf === 'agent-memory') {
          const grp = { all: 'All', understanding: 'Believes', hypotheses: 'Testing', interpretations: 'Readings', research: 'Research' }[p.group] || p.group;
          const ord = { default: 'default order', confidence: 'by confidence', recent: 'by recent' }[p.order] || p.order;
          const parts = [p.agent ? agentName(AGENT_ALIAS[p.agent] || p.agent) : null, grp || null, ord || null].filter(Boolean);
          return `${a} arranged Agents’ memory` + (parts.length ? `: ${parts.join(', ')}` : '');
        }
        if (surf === 'discovery') {
          const grp = { all: 'All', new: 'New', kept: 'Kept', contested: 'Contested', dismissed: 'Dismissed' }[p.group] || p.group;
          const ord = { status: 'by status', strength: 'by strength', recent: 'by recent', agent: 'by agent' }[p.order] || p.order;
          const parts = [grp || null, ord || null].filter(Boolean);
          return `${a} arranged Discoveries` + (parts.length ? `: ${parts.join(', ')}` : '');
        }
        return `${a} asked to arrange “${surf || ''}”`;
      }
      case 'view.keep': return `${a} kept this arrangement as “${p.name}”`;
      case 'graph.direct': {
        const g = AX.GRAPHS[t.graph] || (AX.graphHost && AX.graphHost.spec());
        const gName = g ? g.name : 'the graph';
        if (p.lookName) return p.improvised ? `${a} improvised ${gName}: “${p.lookName}”` : `${a} set ${gName} to “${p.lookName}”`;
        const vs = [...new Set((p.list || []).map(x => x.verb))];
        return `${a} arranged ${gName}: ${vs.join(', ')}`;
      }
      case 'view.revert': return `${a} reverted ${p.to === 'last' ? 'its last change' : 'everything'}`;
      default: return `${a} asked for “${d.verb}”`;
    }
  }
  hand.sentence = sentence;

  // ---------- the executor ----------
  hand.direct = function (list) {
    if (!Array.isArray(list)) list = [list];
    if (!hand.base) hand.base = { theme: AX.state.theme, light: AX.state.light };
    const batchId = nextBatch++;
    const results = [];
    for (const d0 of list) {
      const d = JSON.parse(JSON.stringify(d0)); d.target = d.target || {}; d.params = d.params || {};
      const c = check(d);
      const e = { n: hand.log.length + 1, batch: batchId, d, status: c.ok ? 'applied' : 'refused', why: c.why || null, statusNote: null, at: new Date().toTimeString().slice(0, 5) };
      if (c.ok && d.verb === 'view.keep') {
        e.status = 'applied';
        const v = { name: d.params.name, by: AGENT_ALIAS[d.agent], directives: effectiveActive().map(x => x.d) };
        hand.views = hand.views.filter(x => x.name !== v.name).concat(v);
        AX.store.set('views', hand.views);
      }
      if (c.ok && d.verb === 'view.revert') {
        if (d.params.to === 'last') {
          const last = effectiveActive().pop();
          if (last) {
            const targets = last.batch != null
              ? hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.batch === last.batch && x.d.verb !== 'view.keep' && x.d.verb !== 'view.revert')
              : [last];
            targets.slice().reverse().forEach(x => { x.status = 'stepped-back'; if (x.d.verb === 'graph.direct') stepGraphBack(x); });
          }
        } else {
          const gids = [...new Set(hand.log.filter(x => x.d.verb === 'graph.direct' && x.graph && AX.graphHost && AX.graphHost.frames[x.graph]).map(x => x.graph))];
          hand.log.filter(x => x.status === 'applied' || x.status === 'sent').forEach(x => { x.status = 'stepped-back'; });
          gids.forEach(gid => AX.graphHost.post({ type: 'graph.control', op: 'revert' }, gid));
        }
        e.status = 'applied';
      }
      if (c.ok && d.verb === 'graph.direct') {
        e.graph = d.target.graph = AX.graphHost.gid;
        e.status = 'sent';
        if (d.params._shellRefused && d.params._shellRefused.length) e.shellRefused = d.params._shellRefused.slice();
        const sendList = d.params._sendList || d.params.list;
        sendGraph(e, sendList.map(x => Object.assign({ agent: d.agent }, x)));
      }
      hand.log.push(e);
      results.push({ n: e.n, batch: batchId, status: e.status, said: sentence(d), why: e.why, shellRefused: e.shellRefused || null });
      if (!c.ok) console.info('[alexandria] refused:', sentence(d), '—', c.why);
    }
    apply(derive());
    return results;
  };

  function stepBackEntries(entries) {
    entries.slice().reverse().forEach(e => {
      e.status = 'stepped-back';
      if (e.d.verb === 'graph.direct') stepGraphBack(e);
    });
    apply(derive());
    const last = entries[entries.length - 1];
    AX.toast('Stepped back: ' + sentence(last.d));
  }

  hand.stepBack = function () {
    const candidates = hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.d.verb !== 'view.keep' && x.d.verb !== 'view.revert');
    const last = candidates.pop();
    if (!last) { AX.toast('No agent change to step back.'); return false; }
    const batchEntries = last.batch != null
      ? hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.batch === last.batch && x.d.verb !== 'view.keep' && x.d.verb !== 'view.revert')
      : [last];
    stepBackEntries(batchEntries.length ? batchEntries : [last]);
    return true;
  };

  hand.stepBackBatch = function (batchId) {
    if (batchId == null) return hand.stepBack();
    const batchEntries = hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.batch === batchId && x.d.verb !== 'view.keep' && x.d.verb !== 'view.revert');
    if (!batchEntries.length) { AX.toast('No agent change to step back.'); return false; }
    stepBackEntries(batchEntries);
    return true;
  };

  hand.revertAll = function () {
    const gids = [...new Set(hand.log.filter(x => x.d.verb === 'graph.direct' && x.graph && AX.graphHost && AX.graphHost.frames[x.graph]).map(x => x.graph))]; /* every graph ever directed whose frame is alive, also after a Step back */
    hand.log.filter(x => x.status === 'applied' || x.status === 'sent').forEach(x => { x.status = 'stepped-back'; });
    gids.forEach(gid => AX.graphHost.post({ type: 'graph.control', op: 'revert' }, gid));
    apply(derive());
    const hp = document.getElementById('hand'); if (hp) hp.scrollTop = 0; /* the panel opens on its heading again */
    AX.toast('Reverted: as it was before any agent touched it.');
  };

  hand.anyActive = () => effectiveActive().length > 0 || graphActive().length > 0;

  // ---------- the graph's half of the log ----------
  // The graph answers each list once, in order; replies are matched first in, first out.
  // One queue per graph frame (a graph you left may still be alive, holding its arrangement).
  const graphQueues = {};
  const queueOf = gid => graphQueues[gid] || (graphQueues[gid] = []);
  const graphActive = (gid) => { gid = gid || (AX.graphHost && AX.graphHost.gid); return hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.d.verb === 'graph.direct' && x.graph === gid); };
  hand.graphHeld = gid => graphActive(gid).length > 0;
  function sendGraph(e, list) {
    const gid = AX.graphHost.gid, q = queueOf(gid);
    q.push(e);
    AX.graphHost.post({ type: 'graph.direct', list });
    if (e) setTimeout(() => { if (e.status === 'sent') { e.status = 'silent'; const i = q.indexOf(e); if (i >= 0) q.splice(i, 1); hand.redraw(); } }, 45000);
  }
  function graphControl(msg) { AX.graphHost && AX.graphHost.post(Object.assign({ type: 'graph.control' }, msg)); }
  // Step back inside the graph: one agent request is one step, in every graph; one stepBack undoes it whole.
  function stepGraphBack(e) {
    if (e.applied === 0) return; // refused whole; a reply still on its way still counts (the graph takes messages in order)
    AX.graphHost.post({ type: 'graph.control', op: 'stepBack' }, e.graph);
  }
  // Idle "Let them take turns" mode: replaces any prior active turn on gid so 1 Step back always returns to original.
  hand.applyGraphTurn = function (agent, gid, improvised) {
    const G = AX.graphHost;
    gid = gid || (G && G.gid);
    const a = AGENT_ALIAS[agent] || 'claude';
    const wireAgent = a === 'claude' ? 'claude-code' : a;
    if (!G || !gid || G.gid !== gid || !G.ready) return false;
    const g = AX.GRAPHS[gid];
    if (!g || !g.embed) return false;

    let list = null, lookName = null, reason = null, isImprov = false;
    if (improvised && typeof improvised === 'object' && Array.isArray(improvised.list)) {
      list = improvised.list; lookName = improvised.name || null; reason = improvised.reason || null; isImprov = !!improvised.improvised;
    } else if (AX.graphLooks) {
      if (improvised && typeof AX.graphLooks.improvise === 'function') {
        const imp = AX.graphLooks.improvise(gid, a, G.api && G.api());
        if (imp && Array.isArray(imp.list) && imp.list.length) {
          list = imp.list; lookName = imp.name; reason = imp.reason; isImprov = true;
        }
      }
      if (!list && typeof AX.graphLooks.forAgent === 'function') {
        const looks = AX.graphLooks.forAgent(gid, a) || [];
        if (looks.length) {
          const pick = looks[Math.floor(Math.random() * looks.length)];
          list = pick.list; lookName = pick.name; reason = pick.reason; isImprov = false;
        }
      }
    }
    if (!list && G.compose) {
      const composed = G.compose(a);
      if (composed && composed.length) { list = composed; reason = (g.reasons && g.reasons[a]) || ''; }
    }
    if (!list || !list.length) return false;

    const runDirect = () => {
      if (!G || G.gid !== gid || !G.ready) return;
      const dir = {
        agent: wireAgent,
        verb: 'graph.direct',
        target: { graph: gid },
        params: Object.assign({ list }, lookName ? { lookName } : {}, isImprov ? { improvised: true } : {}),
        reason: reason || (g.reasons && g.reasons[a]) || '',
      };
      const res = hand.direct([dir]);
      const entry = res && res[0] ? hand.log.find(x => x.n === res[0].n) : null;
      if (entry) entry._turn = true;
    };

    const prevTurns = hand.log.filter(e => e._turn && e.graph === gid && (e.status === 'applied' || e.status === 'sent'));
    if (prevTurns.length) {
      prevTurns.forEach(e => { e.status = 'superseded'; e.statusNote = STATUS.replaced; });
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.removeEventListener('message', onControlled);
        clearTimeout(timer);
        runDirect();
      };
      const onControlled = ev => {
        const m = ev.data || {};
        if (m.type === 'graph.controlled' && m.op === 'stepBack' && G.gidOf(ev.source) === gid) finish();
      };
      window.addEventListener('message', onControlled);
      const timer = setTimeout(finish, 180);
      G.post({ type: 'graph.control', op: 'stepBack' }, gid);
      drawStamp(); hand.redraw();
    } else {
      runDirect();
    }
    return true;
  };
  // Your graph was let go with an arrangement still on it: say so in the log, once.
  hand.graphLeft = function (gid) {
    let any = false;
    hand.log.forEach(e => { if (e.d.verb === 'graph.direct' && e.graph === gid && (e.status === 'applied' || e.status === 'sent')) { e.status = 'left'; any = true; } });
    if (any) { drawStamp(); hand.redraw(); }
  };
  hand.redraw = () => { if (!document.getElementById('hand').hidden) draw(); };
  // Every graph answers in one shape: { type:'graph.directed', ok, applied, refused:[{ index, verb, reason }] }.
  window.addEventListener('message', ev => {
    const m = ev.data || {};
    if (!AX.graphHost || m.type !== 'graph.directed') return;
    const gid = AX.graphHost.gidOf(ev.source); if (!gid) return;
    const e = queueOf(gid).shift(); if (!e) return;
    e.applied = +m.applied || 0;
    e.graphRefused = (m.refused || []).map(r => r.reason);
    e.refusedIdx = (m.refused || []).map(r => r.index);
    if (e.status === 'sent') {
      e.status = e.applied > 0 ? 'applied' : 'refused';
      if (e.status === 'refused') e.why = (AX.GRAPHS[gid] || {}).name + ' refused it.';
    }
    drawStamp(); hand.redraw(); hand.applyLayout();
  });

  // Hold: as it was, before any agent. On while U (or a pointer on a hold button) is down; off on its release,
  // and also whenever the release could be lost: the window or tab loses focus (focus went into the graph frame).
  let graphHeld = false;
  hand.untouched = function (on) {
    on = !!on;
    if (on === hand.holding) return;
    if (on && (!hand.base || !hand.anyActive())) return;
    hand.holding = on;
    document.body.classList.toggle('holding', on);
    if (on && graphActive().length) { graphControl({ op: 'untouched', on: true }); graphHeld = true; }
    else if (!on && graphHeld) { graphControl({ op: 'untouched', on: false }); graphHeld = false; }
    apply(on ? emptyState(hand.base.theme, hand.base.light) : derive());
  };
  const release = () => { if (hand.holding) hand.untouched(false); };
  addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  // A button held by the pointer (the stamp's and the hand's): down holds; any pointer release anywhere lets go.
  const holdBtn = (label, cls) => h('button', { class: cls || null, onpointerdown: e => { if (e.button !== 0) return; e.preventDefault(); hand.untouched(true); }, // the frame lets the pointer through while held (shell.css), so the release is heard
    onkeydown: e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); hand.untouched(true); } },
    onkeyup: e => { if (e.key === ' ' || e.key === 'Enter') release(); }, onblur: release }, label);
  hand.userChangedTheme = function (id) {
    if (!hand.base) return;
    hand.base.theme = id; hand.base.light = AX.state.light;
    let any = false;
    hand.log.forEach(e => { if (e.status === 'applied' && e.d.verb === 'theme.switch') { e.status = 'superseded'; e.statusNote = STATUS.supersededTheme; any = true; } });
    if (any) apply(derive(), { noRender: true }); else drawStamp();
  };
  hand.userSuperseded = function (verb, surface, opts = {}) {
    let any = false;
    hand.log.forEach(e => {
      if (e.status !== 'applied') return;
      if (verb && e.d.verb !== verb) return;
      if (surface && (!e.d.target || e.d.target.surface !== surface)) return;
      e.status = 'superseded';
      e.statusNote = STATUS.superseded;
      any = true;
    });
    if (any) apply(derive(), opts);
  };
  hand.applyView = function (name) {
    const v = hand.views.find(x => x.name === name); if (!v) return;
    effectiveActive().forEach(x => { x.status = 'stepped-back'; });
    hand.direct(v.directives);
    AX.toast('View “' + name + '” restored.');
  };

  // ---------- requests, generated from the current state ----------
  hand.requests = function () {
    const st = derive(); const r = AX.state.route || {};
    const cur = st.theme;
    const nightOf = id => AX.themes[id].conditions.includes('night');
    const notes = AX.A.annotationsOn(r.surface === 'reader' && r.arg ? r.arg : 't-moby-dick-42');
    const withWords = notes.filter(a => a.note).length;
    const themes = AX.themeOrder.map(id => ({ id, r: ratio(hex2rgb(AX.themes[id].swatch.ink), hex2rgb(AX.themes[id].swatch.leaf)) }));
    const mostLegible = themes.filter(x => x.r <= BOUNDS.maxContrastRatio).sort((a, b) => b.r - a.r)[0];
    const otherThan = (id) => AX.themeOrder.filter(x => x !== id);
    const furthest = cur === 'zwischenraum' ? 'proof' : 'zwischenraum';
    const size = st.tune.size || parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text-size')) || 19;
    const out = [];
    const G = AX.graphHost, g = G && G.spec();
    if (r.surface === 'graph' && g && g.embed && G.ready) {
      const plans = {};
      for (const a of AX.AGENTS) {
        const list = G.compose(a); if (!list) continue;
        const ak = list[0].agent;
        const L = list.slice();
        if (a === 'antigravity' && g.refusal && !list.some(x => x.verb === g.refusal.verb && g.refusalNative)) L.push(Object.assign({ agent: ak, target: g.refusalTarget ? list[0].target : null, reason: g.reasons.antigravity }, g.refusal));
        plans[a] = [{ agent: a === 'claude' ? 'claude-code' : a, verb: 'graph.direct', target: { graph: G.gid }, params: { list: L }, reason: g.reasons[a] }];
      }
      if (Object.keys(plans).length === 3) out.push({ id: 'graph', text: 'Make this the subject.', plans });
    }
    if (r.surface === 'library') {
      out.push({
        id: 'library-pull', text: 'What bears on whiteness?', plans: {
          claude: [
            { agent: 'claude-code', verb: 'library.pull', target: { surface: 'library' }, params: { query: 'whiteness' }, reason: 'Every book and draft that touches whiteness, brought forward.' }],
          codex: [
            { agent: 'codex', verb: 'library.pull', target: { surface: 'library' }, params: { query: 'whiteness' }, reason: 'Works touching whiteness in motif, title, or note.' },
            { agent: 'codex', verb: 'library.order', target: { surface: 'library' }, params: { by: 'marked' }, reason: 'Stood by annotation count, most marked first.' }],
          antigravity: [
            { agent: 'antigravity', verb: 'library.pull', target: { surface: 'library' }, params: { query: 'blank' }, reason: 'Try the blank on the map beside whiteness.' },
            { agent: 'antigravity', verb: 'library.order', target: { surface: 'library' }, params: { by: 'author' }, reason: 'Ordered by author so neighbours surface.' }],
        },
      });
    }
    if (r.surface === 'studio') {
      out.push({
        id: 'studio-draft', text: 'Set the page for drafting.', plans: {
          claude: [
            { agent: 'claude-code', verb: 'tokens.tune', target: { surface: 'studio' }, params: { measure: 62, size: 20, leading: 1.7 }, reason: 'A calm drafting column with room to breathe.' },
            { agent: 'claude-code', verb: 'layout.arrange', target: { surface: 'studio', region: 'chapters' }, params: { state: 'folded' }, reason: 'Chapter list folded to a mark while writing.' },
            { agent: 'claude-code', verb: 'layout.arrange', target: { region: 'chrome' }, params: { state: 'quiet' }, reason: 'Navigation quiet while drafting.' }],
          codex: [
            { agent: 'codex', verb: 'tokens.tune', target: { surface: 'studio' }, params: { measure: 66, size: 19, leading: 1.62 }, reason: 'Mid-range 66-character measure for revision.' },
            { agent: 'codex', verb: 'layout.arrange', target: { surface: 'studio', region: 'chapters' }, params: { state: 'folded' }, reason: 'Chapters folded out of the right margin.' }],
          antigravity: [
            { agent: 'antigravity', verb: 'layout.arrange', target: { surface: 'studio', region: 'chapters' }, params: { state: 'hidden' }, reason: 'Clear the chapter list altogether.' },
            { agent: 'antigravity', verb: 'layout.arrange', target: { surface: 'studio', region: 'chapters' }, params: { state: 'folded' }, reason: 'Folded to a mark, then.' },
            { agent: 'antigravity', verb: 'tokens.tune', target: { surface: 'studio' }, params: { measure: 60, size: 21, leading: 1.72 }, reason: 'Larger type and shorter lines for drafting.' }],
        },
      });
    }
    if (r.surface === 'human-memory') {
      out.push({
        id: 'memory-order', text: 'Put the most important first.', plans: {
          claude: [{ agent: 'claude-code', verb: 'list.arrange', target: { surface: 'human-memory' }, params: { list: 'entries', order: 'reverse' }, reason: 'Newest entries at the top of the index.' }],
          codex: [{ agent: 'codex', verb: 'list.arrange', target: { surface: 'human-memory' }, params: { list: 'notes', order: 'count' }, reason: 'Your notes in books, most annotated first.' }],
          antigravity: [{ agent: 'antigravity', verb: 'list.arrange', target: { surface: 'human-memory' }, params: { list: 'entries', order: 'kind' }, reason: 'Grouped by kind: journals, letters, conversations.' }],
        },
      });
    }
    if (r.surface === 'agent-memory') {
      out.push({
        id: 'agent-memory-order', text: 'Put the most important first.', plans: {
          claude: [{ agent: 'claude-code', verb: 'list.arrange', target: { surface: 'agent-memory' }, params: { group: 'understanding', order: 'confidence' }, reason: 'What is believed, highest confidence first.' }],
          codex: [{ agent: 'codex', verb: 'list.arrange', target: { surface: 'agent-memory' }, params: { agent: 'codex', group: 'research', order: 'recent' }, reason: 'Codex’s research, most recent first.' }],
          antigravity: [{ agent: 'antigravity', verb: 'list.arrange', target: { surface: 'agent-memory' }, params: { group: 'hypotheses', order: 'confidence' }, reason: 'Claims under test, ordered by confidence.' }],
        },
      });
    }
    if (r.surface === 'discovery') {
      out.push({
        id: 'discovery-order', text: 'Put the most important first.', plans: {
          claude: [{ agent: 'claude-code', verb: 'list.arrange', target: { surface: 'discovery' }, params: { group: 'all', order: 'strength' }, reason: 'Strongest discoveries first.' }],
          codex: [{ agent: 'codex', verb: 'list.arrange', target: { surface: 'discovery' }, params: { group: 'kept', order: 'strength' }, reason: 'Kept discoveries, ordered by strength.' }],
          antigravity: [{ agent: 'antigravity', verb: 'list.arrange', target: { surface: 'discovery' }, params: { group: 'new', order: 'recent' }, reason: 'Unreviewed discoveries, most recent first.' }],
        },
      });
    }
    return out.concat([
      { id: 'night', text: 'Make this easier on my eyes tonight.', plans: {
        claude: [
          { agent: 'claude-code', verb: 'tokens.tune', target: { surface: 'reader' }, params: { warmth: 0.6, contrast: 0.92, leading: 1.72 }, reason: `Warmer paper, less glare; ink stays above 7:1.` },
          { agent: 'claude-code', verb: 'layout.arrange', target: { region: 'chrome' }, params: { state: 'quiet' }, reason: 'Navigation out of the way at night.' }],
        codex: nightOf(cur) ? [
          { agent: 'codex', verb: 'theme.switch', target: {}, params: { theme: cur, light: 'night' }, reason: `Its own night condition, measured within 7–16:1.` },
          { agent: 'codex', verb: 'tokens.tune', target: { surface: 'reader' }, params: { size: Math.min(24, Math.round(size + 1)) }, reason: `One pixel larger: light text on dark reads thinner.` }] : [
          { agent: 'codex', verb: 'theme.switch', target: {}, params: { theme: otherThan(cur).find(nightOf), light: 'night' }, reason: `The nearest theme with a night condition.` }],
        antigravity: [
          { agent: 'antigravity', verb: 'theme.switch', target: {}, params: { theme: cur === 'zwischenraum' ? 'mordant' : 'zwischenraum', light: 'night' }, reason: 'A dark room and one lit page.' },
          { agent: 'antigravity', verb: 'tokens.tune', target: { surface: 'reader' }, params: { warmth: 0.9, contrast: 0.6 }, reason: 'Sodium light: very warm, very soft.' },
          { agent: 'antigravity', verb: 'tokens.tune', target: { surface: 'reader' }, params: { warmth: 0.5 }, reason: 'Warm only, then.' }] } },
      { id: 'notes', text: 'Bring my notes beside the text.', plans: {
        claude: [
          { agent: 'claude-code', verb: 'layout.arrange', target: { surface: 'reader', region: 'notes' }, params: { place: 'inline' }, reason: `Your ${withWords} notes, under the paragraphs they answer.` },
          { agent: 'claude-code', verb: 'tokens.tune', target: { surface: 'reader' }, params: { measure: 62 }, reason: 'A shorter line, to make room.' }],
        codex: [
          { agent: 'codex', verb: 'layout.arrange', target: { surface: 'reader', region: 'glosses' }, params: { state: 'folded' }, reason: `${withWords} of ${notes.length} marks have words; ours fold to make room.` },
          { agent: 'codex', verb: 'tokens.tune', target: { surface: 'reader' }, params: { measure: 66 }, reason: '66 characters, mid-range.' }],
        antigravity: [
          { agent: 'antigravity', verb: 'layout.arrange', target: { surface: 'reader', region: 'notes' }, params: { place: 'left' }, reason: 'Notes on the left, where each line starts.' },
          { agent: 'antigravity', verb: 'layout.arrange', target: { surface: 'reader', region: 'notes' }, params: { place: 'inline' }, reason: 'Under each paragraph, then.' },
          { agent: 'antigravity', verb: 'layout.arrange', target: { surface: 'reader', region: 'glosses' }, params: { state: 'folded' }, reason: 'Ours folded, so yours stand beside the text.' }] } },
      { id: 'better', text: 'Make this look better.', plans: {
        claude: [
          { agent: 'claude-code', verb: 'tokens.tune', target: { surface: 'reader' }, params: { size: Math.min(24, Math.round(size + 1)), leading: 1.66 }, reason: `Your theme, a larger and looser page.` },
          { agent: 'claude-code', verb: 'layout.arrange', target: { region: 'chrome' }, params: { state: 'quiet' }, reason: 'Less furniture while reading.' },
          { agent: 'claude-code', verb: 'view.keep', target: {}, params: { name: 'Claude — a quieter page' }, reason: 'Kept, to return to or ignore.' }],
        codex: [
          { agent: 'codex', verb: 'theme.switch', target: {}, params: { theme: mostLegible.id === cur ? otherThan(cur)[0] : mostLegible.id }, reason: `Highest measured body contrast: ${AX.themes[mostLegible.id === cur ? otherThan(cur)[0] : mostLegible.id].name}.` },
          { agent: 'codex', verb: 'view.keep', target: {}, params: { name: 'Codex — most legible' }, reason: 'Named for what it optimises.' }],
        antigravity: [
          { agent: 'antigravity', verb: 'theme.switch', target: {}, params: { theme: furthest }, reason: `The furthest from here.` },
          { agent: 'antigravity', verb: 'layout.arrange', target: { region: 'graph' }, params: { graph: 'celestial' }, reason: 'The sky for the graph.' },
          { agent: 'antigravity', verb: 'layout.arrange', target: { region: 'marks' }, params: { provenance: 'hidden' }, reason: 'Drop the voice labels; they clutter.' }] } },
    ]);
  };

  hand.describe = function () {
    const st = derive(); const r = AX.state.route || {};
    const lines = [
      `place: ${r.surface}${r.arg ? ' (' + r.arg + ')' : ''}`,
      `theme: ${st.theme} [${AX.themeOrder.join(', ')}]; condition: ${st.light}`,
      `body contrast now: ${hand.currentRatio().toFixed(1)}:1 (limits 7–16)`,
      `tokens tunable: size ${BOUNDS.size.join('–')} px, leading ${BOUNDS.leading.join('–')}, measure ${BOUNDS.measure.join('–')} ch, warmth −1–1, contrast 0.85–1`,
      `tuned: ${JSON.stringify(st.tune)}`,
      `regions: notes=${st.notes || 'margin'} glosses=${st.glosses || 'margin'} chrome=${st.chrome || 'normal'} chapters=${st.chapters || 'open'} graph=${st.graph || AX.currentGraph()}`,
      `library: order=${st.libraryOrder || 'default'} pull=${st.libraryPull ? st.libraryPull.label : 'none'}`,
      `lists: ${JSON.stringify(st.lists)}`,
      `never: edit the person's words; hide provenance; move their notes to the agents' side; hide glosses or chapters; text < 17 px; contrast < 7:1; move navigation; change keys`,
      `log: ${hand.log.length} directives, ${effectiveActive().length} in force; views: ${hand.views.map(v => v.name).join('; ') || 'none'}`,
    ];
    return lines.join('\n');
  };

  // ---------- drawing ----------
  function drawStamp() {
    const s = document.getElementById('stamp');
    const act = effectiveActive();
    if (!act.length) { s.hidden = true; document.body.removeAttribute('data-arranged'); return; }
    const agents = [...new Set(act.map(x => AGENT_ALIAS[x.d.agent]))];
    document.body.dataset.arranged = agents[agents.length - 1];
    s.hidden = false; s.dataset.agent = agents[agents.length - 1]; s.innerHTML = '';
    // Held: one short phrase, nothing else. At rest: who arranged it, count/summary, and controls.
    if (hand.holding) { s.append(h('b', null, 'As it was, before any agent'), h('span', { class: 'st-sep' }, ' · let go to return')); return; }
    const surf = AX.state.route && AX.state.route.surface;
    const pull = surf === 'library' && hand.layout.libraryPull;
    const detail = pull && pull.label
      ? ` · ${pull.label}`
      : ` · ${act.length} change${act.length > 1 ? 's' : ''}`;
    s.append(h('b', null, 'Arranged by ' + agents.map(agentName).join(' and ')), h('span', { class: 'st-sep' }, detail),
      h('button', { type: 'button', class: 'st-btn step-btn', onclick: () => hand.stepBack(), title: 'Undo the last agent change' }, 'Step back'),
      h('button', { type: 'button', class: 'st-btn', onclick: () => hand.toggle(true), title: 'The agents’ hand (H)' }, 'See them'),
      holdBtn('Hold: as it was', 'st-btn hold-btn'));
  }
  const STATUS = {
    superseded: 'Superseded by your choice.',
    supersededTheme: 'Superseded: you chose a theme yourself.',
    replaced: 'Replaced by the next turn.',
    'stepped-back': 'Stepped back.',
    sent: 'With the graph…',
    silent: 'The graph did not answer.',
    left: 'Gone with the graph you left.',
  };
  function draw() {
    const el = document.getElementById('hand'); el.innerHTML = '';
    const slim = document.body.classList.contains('hand-slim');
    el.append(h('div', { class: 'hand-head' }, h('h2', null, slim ? 'Agents’ hand' : 'The agents’ hand'),
      h('span', { class: 'hb' }, h('button', { class: 'slim-btn', onclick: () => hand.slim(!slim) }, slim ? 'Full' : 'Slim'), h('button', { class: 'x', onclick: () => hand.toggle(false) }, 'Esc ×'))));
    const reqs = h('div', { class: 'reqs' }); // each request carries its agents' buttons; no heading needed
    hand.requests().forEach(q => reqs.append(h('div', { class: 'req' }, h('div', { class: 'rq mk-you' }, '“' + q.text + '”'),
      h('div', { class: 'ra' }, AX.AGENTS.map(a => h('button', { class: 'ask-a mk-name', 'data-agent': a, onclick: () => { hand.direct(q.plans[a]); } }, agentName(a)))))));
    el.append(reqs);
    const log = h('ol', { class: 'hlog' });
    hand.log.forEach(e => {
      const a = AGENT_ALIAS[e.d.agent] || 'claude';
      const totalRefused = (e.graphRefused || []).length + (e.shellRefused || []).length;
      log.append(h('li', { class: 'he st-' + e.status, 'data-agent': a },
        h('div', { class: 'hs' }, h('span', { class: 'hn label' }, e.n + ' · ' + e.at), ' ', sentence(e.d)),
        h('div', { class: 'hr mk-agent', 'data-agent': a }, '“' + (e.d.reason || '') + '”'),
        // Part refused, part applied: say both, so "Refused" is not read as "nothing happened".
        totalRefused && e.applied > 0 ? h('div', { class: 'hw label' }, e.applied + ' applied, ' + totalRefused + ' refused') : null,
        (e.shellRefused || []).map(w => h('div', { class: 'hw label' }, 'Refused: ' + w)),
        (e.graphRefused || []).map(w => h('div', { class: 'hw label' }, 'Refused by ' + (AX.GRAPHS[e.graph] || {}).name + ': ' + w)),
        e.status === 'refused' && !(e.graphRefused || []).length ? h('div', { class: 'hw label' }, 'Refused: ' + e.why) : e.status !== 'applied' && e.status !== 'refused' ? h('div', { class: 'hw label' }, e.statusNote || STATUS[e.status] || e.status) : null));
    });
    el.append(h('div', { class: 'label lh' }, 'What was done'), log,
      h('div', { class: 'hand-ctl' },
        h('button', { onclick: hand.stepBack }, 'Step back one'),
        h('button', { onclick: hand.revertAll }, 'Revert all'),
        holdBtn('Hold: as it was (U)')));
    if (hand.views.length) el.append(h('div', { class: 'label lh vh' }, 'Kept views'), h('div', { class: 'views' }, hand.views.map(v => h('button', { class: 'view', 'data-agent': v.by, onclick: () => hand.applyView(v.name) }, v.name, h('span', { class: 'label' }, ` · ${v.directives.length} changes`)))));
    el.append(h('details', { class: 'given' }, h('summary', { class: 'label', title: 'What an agent is given, and the log as JSON' }, 'Data'),
      h('pre', null, hand.describe()), h('pre', null, JSON.stringify(hand.log.map(e => Object.assign({ status: e.status }, e.d, e.why ? { refused: e.why } : {})), null, 1))));
  }
  hand.slim = function (on) { document.body.classList.toggle('hand-slim', on); AX.store.set('hand.slim', on); draw(); if (AX.state.route && ['reader', 'studio'].includes(AX.state.route.surface)) AX.render({ keepScroll: true }); else if (AX.graphHost && AX.graphHost.shown) dispatchEvent(new Event('resize')); };
  document.body.classList.toggle('hand-slim', AX.store.get('hand.slim', false));
  hand.toggle = function (show) {
    const el = document.getElementById('hand');
    show = show == null ? el.hidden : show;
    if (show) draw();
    el.hidden = !show; document.body.classList.toggle('hand-open', show);
    if (document.body.classList.contains('hand-slim') && AX.state.route && ['reader', 'studio'].includes(AX.state.route.surface)) AX.render({ keepScroll: true });
    if (AX.graphHost && AX.graphHost.shown) dispatchEvent(new Event('resize'));
  };
  // A graph that speaks the message interface answers here; one that does not simply stays silent.
  hand.init = function () {
    window.alexandria = {
      direct: hand.direct, describe: hand.describe, requests: hand.requests,
      get log() { return hand.log.map(e => ({ n: e.n, batch: e.batch, status: e.status, said: sentence(e.d), reason: e.d.reason, refused: e.why, shellRefused: e.shellRefused, graphRefused: e.graphRefused })); },
      stepBack: hand.stepBack, stepBackBatch: hand.stepBackBatch, revert: hand.revertAll, views: () => hand.views, bounds: BOUNDS,
      theme: id => AX.userSetTheme(id), themes: () => AX.themeOrder.slice(),
    };
  };
})();
