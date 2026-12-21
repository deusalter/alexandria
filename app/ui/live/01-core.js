/* Alexandria live core: real-archive defaults, empty states, corpus refresh, /api/state persistence. */
(function () {
  'use strict';
  const A = window.ALEXANDRIA;
  const AX = window.AX;
  if (!A || !AX || !A.meta || !A.meta.live) return;

  const { h, md, date, agentName } = AX;
  const isYou = who => ['you', 'human', 'owner'].includes(who);

  // ---------- shared live namespace ----------
  const live = AX.live = {
    active: true,
    stateCache: Object.create(null),
    stateLoaded: false,
    _saveTimers: Object.create(null),
    _gotoDirty: true,
    _onCorpusRefresh: [],
  };

  live.onRefresh = function (fn) {
    live._onCorpusRefresh.push(fn);
  };

  // ---------- API helper ----------
  live.api = async function (method, url, body, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    const init = { method, headers, signal: opts.signal, cache: 'no-store' };
    if (body !== undefined && body !== null) {
      if (opts.raw) {
        init.body = body;
      } else {
        if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
    }
    let res;
    try {
      res = await fetch(url, init);
    } catch (err) {
      const e = new Error(navigator.onLine === false ? 'You are offline.' : 'Could not reach the local server.');
      e.offline = true;
      e.cause = err;
      throw e;
    }
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
    if (!res.ok) {
      const msg = (data && typeof data === 'object' && data.error) ? data.error : `Request failed (${res.status}).`;
      const e = new Error(msg);
      e.status = res.status;
      e.data = data;
      throw e;
    }
    return data;
  };

  // ---------- defaults & safe lookups ----------
  live.defaultWork = function () {
    const d = A.meta && A.meta.defaults;
    if (d && d.work && A.get(d.work)) return d.work;
    if (A.works && A.works.length) return A.works[0].id;
    return null;
  };
  live.defaultText = function () {
    const d = A.meta && A.meta.defaults;
    if (d && d.text && A.get(d.text)) return d.text;
    if (A.texts && A.texts.length) return A.texts[0].id;
    const w = live.defaultWork();
    if (w) {
      const wo = A.get(w);
      if (wo && wo.anchorTexts && wo.anchorTexts.length && A.get(wo.anchorTexts[0])) return wo.anchorTexts[0];
      return w;
    }
    return null;
  };
  live.defaultManuscript = function () {
    const d = A.meta && A.meta.defaults;
    if (d && d.manuscript && A.get(d.manuscript)) return d.manuscript;
    if (A.manuscripts && A.manuscripts.length) return A.manuscripts[0].id;
    return null;
  };
  live.defaultChapter = function () {
    const d = A.meta && A.meta.defaults;
    if (d && d.chapter && A.get(d.chapter)) return d.chapter;
    const msId = live.defaultManuscript();
    const ms = msId && A.get(msId);
    if (ms && ms.chapters && ms.chapters.length) {
      const ch = ms.chapters.find(c => c.hasFullText || (c.text && c.text.length)) || ms.chapters[0];
      return ch ? ch.id : null;
    }
    return null;
  };

  // ---------- quiet, theme-native empty state ----------
  live.emptyState = function (line, action) {
    const kids = [h('p', { class: 'live-empty-line' }, line)];
    if (action) {
      if (action.href) {
        kids.push(h('a', { class: 'live-action', href: action.href }, action.label));
      } else if (action.onclick) {
        kids.push(h('button', { type: 'button', class: 'live-action', onclick: action.onclick }, action.label));
      }
    }
    return h('div', { class: 'live-empty' }, ...kids);
  };

  // ---------- in-place corpus refresh ----------
  // Shell files hold closures over the initial window.ALEXANDRIA object (`AX.A`).
  // Refreshing mutates AX.A in place (copying both data arrays and helper closures) so every
  // surface and lookup helper immediately sees newly imported books, notes, chapters, and summons.
  let refreshQueue = Promise.resolve();
  live.refreshCorpus = function () {
    const run = async () => {
      const { ticket } = await live.api('POST', '/api/session/ticket');
      const fresh = await new Promise((resolve, reject) => {
        const prev = window.ALEXANDRIA;
        const s = document.createElement('script');
        s.src = '/api/corpus.js?ticket=' + encodeURIComponent(ticket) + '&t=' + Date.now();
        s.onload = () => {
          const next = window.ALEXANDRIA;
          window.ALEXANDRIA = prev;
          s.remove();
          resolve(next);
        };
        s.onerror = () => {
          window.ALEXANDRIA = prev;
          s.remove();
          reject(new Error('Invalid corpus response.'));
        };
        document.head.appendChild(s);
      });
      if (!fresh || typeof fresh !== 'object') throw new Error('Invalid corpus response.');

      const descs = Object.getOwnPropertyDescriptors(fresh);
      for (const key of Object.keys(descs)) {
        const existing = Object.getOwnPropertyDescriptor(A, key);
        if (existing && existing.configurable === false) {
          if (existing.writable) A[key] = fresh[key];
        } else {
          Object.defineProperty(A, key, descs[key]);
        }
      }
      window.ALEXANDRIA = A;
      AX.A = A;
      live._gotoDirty = true;
      for (const cb of live._onCorpusRefresh) {
        try { cb(A); } catch (e) { console.error('[live] refresh hook', e); }
      }
      return A;
    };
    const next = refreshQueue.then(run, run);
    refreshQueue = next.catch(() => {});
    return next;
  };

  // ---------- /api/state persistence (Part 6) ----------
  const origStore = { get: AX.store.get.bind(AX.store), set: AX.store.set.bind(AX.store) };

  function pushStateKey(key, value, delayMs) {
    clearTimeout(live._saveTimers[key]);
    live._saveTimers[key] = setTimeout(() => {
      delete live._saveTimers[key];
      live.api('PUT', '/api/state', { key, value }).catch(() => {});
    }, delayMs);
  }

  AX.store.get = function (k, d) {
    if (Object.prototype.hasOwnProperty.call(live.stateCache, k)) {
      return live.stateCache[k];
    }
    return origStore.get(k, d);
  };
  AX.store.set = function (k, v) {
    live.stateCache[k] = v;
    origStore.set(k, v);
    if (live.stateLoaded) {
      const delay = k.startsWith('scroll.') ? 300 : 80;
      pushStateKey(k, v, delay);
    }
  };

  // Sync URL query params when user changes theme or light, so reload keeps their choice.
  function syncUrlParam(param, value) {
    try {
      const u = new URL(location.href);
      if (u.searchParams.has(param)) {
        u.searchParams.set(param, value);
        history.replaceState(history.state, '', u.pathname + u.search + u.hash);
      }
    } catch (e) {}
  }

  const origUserSetTheme = AX.userSetTheme;
  AX.userSetTheme = function (id) {
    const res = origUserSetTheme.call(AX, id);
    syncUrlParam('theme', id);
    return res;
  };
  const origSetLight = AX.setLight;
  AX.setLight = function (light, opts = {}) {
    const res = origSetLight.call(AX, light, opts);
    if (res && !opts.transient) syncUrlParam('light', light);
    return res;
  };

  // Track lastPlace whenever a route renders (skip temporary #summon replay).
  const origRender = AX.render;
  AX.render = function (opts) {
    const res = origRender.call(AX, opts);
    const r = AX.state.route;
    if (live.stateLoaded && r && r.hash && r.place !== 'summon') {
      if (live.stateCache.lastPlace !== r.hash) {
        AX.store.set('lastPlace', r.hash);
      }
    }
    return res;
  };

  // ---------- wrap AX.lastText and AX.placeName to remove sample IDs ----------
  AX.lastText = function (surface) {
    const saved = AX.store.get('last.' + surface, null);
    if (saved && A.get(saved)) return saved;
    return surface === 'studio' ? live.defaultChapter() : live.defaultText();
  };

  const origPlaceName = AX.placeName;
  AX.placeName = function (r) {
    if (r && r.surface === 'studio') {
      const id = r.arg || AX.lastText('studio');
      const c = id && A.get(id);
      const m = c && (c.manuscriptId ? A.get(c.manuscriptId) : c);
      return 'Studio' + (m && m.title ? ' · ' + m.title : '');
    }
    if (r && r.surface === 'reader') {
      const id = r.arg || AX.lastText('reader');
      const b = id ? AX.bookName(id) : '';
      return 'Reader' + (b ? ' · ' + b : '');
    }
    return origPlaceName.call(AX, r);
  };

  // ---------- safe openTarget / openLabel ----------
  AX.openTarget = function (id) {
    const w = id && A.get(id);
    if (!w) return null;
    if (id.startsWith('ms-')) {
      const chs = w.chapters || [];
      const ch = chs.find(c => c.hasFullText || (c.text && c.text.length)) || chs[0];
      return ch ? '#studio/' + ch.id : '#studio/' + id;
    }
    if (w.anchorTexts && w.anchorTexts.length) return '#reader/' + w.anchorTexts[0];
    return '#reader/' + id;
  };
  AX.openLabel = function (w) {
    if (!w) return 'Open';
    if (w.id.startsWith('ms-')) return 'Open in the Studio';
    if (w.anchorTexts && w.anchorTexts.length) {
      const t = A.get(w.anchorTexts[0]);
      if (w.anchorTexts.length > 1) return 'Read (' + w.anchorTexts.length + ' chapters)';
      return 'Read ' + ((t && (t.label || t.title)) || w.short || w.title);
    }
    if (w.passages && w.passages.length) {
      return 'Open your ' + w.passages.length + ' passage' + (w.passages.length > 1 ? 's' : '') + ' and notes';
    }
    return 'Open record';
  };

  // ---------- empty-safe Your memory (entries + POST /api/memory; notes handled cleanly) ----------
  const origHumanMemory = AX.surfaces['human-memory'];
  live.renderYourNotes = function (index, pane, r) {
    const byWork = {};
    (A.annotations || []).forEach(a => {
      const wid = a.workId || (a.textId && A.get(a.textId)?.workId) || 'unknown';
      (byWork[wid] = byWork[wid] || []).push(a);
    });
    const ws = Object.keys(byWork).sort((a, b) => byWork[b].length - byWork[a].length);
    if (!ws.length) {
      index.append(h('div', { class: 'live-empty-quiet label' }, 'No books noted yet.'));
      const targetWork = live.defaultText();
      pane.append(live.emptyState(
        'No marks or notes in books yet.',
        targetWork
          ? { label: 'Open a book in the Reader', href: '#reader/' + targetWork }
          : { label: 'Go to the Library', href: '#library' }
      ));
      return;
    }
    const reqWork = (r.arg || '').split('/')[1];
    const cur = (reqWork && byWork[reqWork]) ? reqWork : ws[0];
    ws.forEach(wid => {
      const w = A.get(wid);
      index.append(h('a', { href: '#human-memory/notes/' + wid, class: 'mi' + (wid === cur ? ' on' : '') },
        h('span', { class: 'mt' }, (w && (w.short || w.title)) || wid),
        h('span', { class: 'mk label' }, byWork[wid].length + (byWork[wid].length === 1 ? ' note' : ' notes'))));
    });
    const w = A.get(cur);
    const art = h('article', { class: 'entry' },
      h('div', { class: 'label' }, 'Your notes in'),
      h('h2', { class: 'entry-title' }, (w && w.title) || cur));
    (byWork[cur] || []).forEach(a => {
      const noteEl = a.note ? h('p', { class: 'mk-you', html: md(a.note) }) : null;
      const row = h('div', { class: 'hn', 'data-a': a.id },
        h('div', { class: 'label' }, [date(a.date), a.kind === 'mark' ? 'marked' : a.kind, a.target ? A.label(a.target) : ''].filter(Boolean).join(' · ')),
        a.quote ? h('blockquote', { class: 'mk-book' }, '“' + a.quote + '”') : null,
        noteEl,
        h('div', { class: 'live-hn-actions' },
          h('a', { class: 'go', href: (a.textId ? '#reader/' + a.textId : '#reader/' + a.workId) + '?at=' + a.id }, 'Open the book at this passage →'),
          live.noteActionButtons ? live.noteActionButtons(a, {
            onChanged: () => AX.render({ keepScroll: true }),
          }) : null));
      art.append(row);
    });
    pane.append(art);
    AX.restList(index);
  };

  function openMemoryComposer(pane) {
    pane.innerHTML = '';
    const titleIn = h('input', { class: 'live-field', type: 'text', placeholder: 'Title', 'aria-label': 'Entry title' });
    const bodyIn = h('textarea', { class: 'live-textarea mk-you', rows: 10, placeholder: 'Write here…', 'aria-label': 'Entry text' });
    const status = h('span', { class: 'label live-status' }, '');
    const saveBtn = h('button', { type: 'submit', class: 'live-action' }, 'Save entry');
    const cancelBtn = h('button', { type: 'button', class: 'live-btn-quiet', onclick: () => AX.render() }, 'Cancel');
    const form = h('form', {
      class: 'entry live-mem-form',
      onsubmit: async e => {
        e.preventDefault();
        const title = titleIn.value.trim();
        const body = bodyIn.value.trim();
        if (!title && !body) { status.textContent = 'Write something first.'; return; }
        saveBtn.disabled = true;
        status.textContent = 'Saving…';
        try {
          const res = await live.api('POST', '/api/memory', { title: title || 'Untitled', body });
          await live.refreshCorpus();
          AX.go('#human-memory/' + (res.entry ? res.entry.id : ''));
        } catch (err) {
          saveBtn.disabled = false;
          status.textContent = err.message;
        }
      },
    },
      h('div', { class: 'label' }, 'New entry'),
      titleIn,
      bodyIn,
      h('div', { class: 'live-form-bar' }, saveBtn, cancelBtn, status));
    pane.append(form);
    titleIn.focus();
  }

  AX.surfaces['human-memory'] = function (main, r) {
    const mode = r.arg === 'notes' || (r.arg && r.arg.startsWith('notes')) ? 'notes' : 'entries';
    const page = h('div', { class: 'page memory you' });
    const modes = h('div', { class: 'modes' },
      h('a', { href: '#human-memory', class: mode === 'entries' ? 'on' : '' }, `Journals, letters, conversations (${(A.memories || []).length})`),
      h('a', { href: '#human-memory/notes', class: mode === 'notes' ? 'on' : '' }, `Your notes in books (${(A.annotations || []).length})`),
      mode === 'entries' ? h('button', { type: 'button', class: 'live-inline-cmd', onclick: () => openMemoryComposer(pane) }, '+ New entry') : null);
    page.append(AX.where('human-memory', modes));
    const index = h('div', { class: 'mem-index scroller-y' });
    const pane = h('div', { class: 'mem-pane scroller' });
    page.append(h('div', { class: 'mem-split' }, index, pane));
    main.append(page);

    if (mode === 'notes') {
      live.renderYourNotes(index, pane, r);
      return;
    }
    if (!A.memories || !A.memories.length) {
      index.append(h('div', { class: 'live-empty-quiet label' }, 'No entries yet.'));
      pane.append(live.emptyState('No entries in your memory yet.', {
        label: 'Write an entry',
        onclick: () => openMemoryComposer(pane),
      }));
      return;
    }
    const validArg = r.arg && A.get(r.arg) && A.typeOf(r.arg) === 'memory';
    const cur = validArg ? r.arg : A.memories[A.memories.length - 1].id;
    let year = null;
    A.memories.forEach(m => {
      const y = (m.date || '').slice(0, 4) || 'Undated';
      if (y !== year) { year = y; index.append(h('div', { class: 'yr' }, y)); }
      index.append(h('a', { href: '#human-memory/' + m.id, class: 'mi' + (m.id === cur ? ' on' : ''), 'data-id': m.id },
        h('span', { class: 'md label' }, m.date ? date(m.date).replace(/ \d{4}$/, '') : ''),
        h('span', { class: 'mt' }, m.title || m.id),
        h('span', { class: 'mk label' }, (m.kind || 'journal').replace('-', ' '))));
    });
    const m = A.get(cur);
    const voice = m.voice === 'correspondent' ? 'correspondent' : 'you';
    const corrs = (A.meta && A.meta.correspondents) || [];
    const who = m.with ? (corrs.find(c => c.id === m.with)?.name || agentName(m.with)) : null;
    const body = h('article', { class: 'entry' },
      h('div', { class: 'label' }, [(m.kind || 'journal').replace('-', ' '), date(m.date), m.place].filter(Boolean).join(' · ')),
      h('h2', { class: 'entry-title' }, m.title || 'Untitled'),
      h('div', { class: 'prov-line label' }, (voice === 'you' ? 'yours, verbatim' : 'received from ' + (who || 'a correspondent')) + (m.source ? ' · ' + m.source : '')));
    if (m.turns && m.turns.length) {
      body.append(h('div', { class: 'turns' }, m.turns.map(t => {
        const ag = AX.AGENTS.includes(t.who);
        const name = isYou(t.who) ? 'You' : ag ? agentName(t.who) : (corrs.find(c => c.id === t.who)?.name || t.who);
        return h('div', { class: 'turn ' + (ag ? 'mk-agent' : isYou(t.who) ? 'mk-you' : 'mk-correspondent'), 'data-agent': ag ? t.who : null },
          h('div', { class: 'who label' }, name + (t.at ? ' · ' + t.at : '') + (ag ? ' · preserved as it was said' : '')),
          h('p', { html: md(t.text) }));
      })));
    } else {
      const paras = Array.isArray(m.text) ? m.text : String(m.text || '').split(/\n\n+/);
      body.append(h('div', { class: 'entry-text ' + (voice === 'you' ? 'mk-you' : 'mk-correspondent') }, paras.filter(Boolean).map(p => h('p', { html: md(p) }))));
    }
    const back = (A.backlinks ? A.backlinks(m.id) : []).concat((m.links || []).map(l => ({ from: l, rel: 'links to' })));
    if (back.length) {
      const uniq = [...new Set(back.map(b => b.from))];
      body.append(h('div', { class: 'appears' }, h('div', { class: 'label' }, 'Where this appears'), ...uniq.slice(0, 12).map(id => AX.linkTo(id))));
    }
    pane.append(body);
    const ids = A.memories.map(x => x.id), i = ids.indexOf(cur);
    AX.onKey([']', 'ArrowDown'], () => AX.go('#human-memory/' + ids[Math.min(ids.length - 1, i + 1)], { replace: true }));
    AX.onKey(['[', 'ArrowUp'], () => AX.go('#human-memory/' + ids[Math.max(0, i - 1)], { replace: true }));
    AX.restList(index);
  };

  // ---------- empty-safe Agents' memory ----------
  const origAgentMemory = AX.surfaces['agent-memory'];
  AX.surfaces['agent-memory'] = function (main, r) {
    const [aid0] = (r.arg || 'claude').split('/');
    const aid = AX.AGENTS.includes(aid0) ? aid0 : 'claude';
    const ag = A.agent ? A.agent(aid) : null;
    const mem = (ag && ag.memory) || {};
    const total = (mem.understanding || []).length + (mem.hypotheses || []).length + (mem.interpretations || []).length + (mem.research || []).length;
    if (!ag || !total) {
      const page = h('div', { class: 'page memory agents', 'data-agent': aid });
      const who = h('div', { class: 'agent-switch' }, AX.AGENTS.map(id => h('a', { href: '#agent-memory/' + id, class: 'as mk-name' + (id === aid ? ' on' : ''), 'data-agent': id }, agentName(id))));
      page.append(AX.where('agent-memory', who));
      const index = h('div', { class: 'mem-index am-index scroller-y' }, h('div', { class: 'live-empty-quiet label' }, 'Nothing recorded yet.'));
      const pane = h('div', { class: 'mem-pane scroller' }, live.emptyState(agentName(aid) + ' has not kept anything in memory yet.'));
      page.append(h('div', { class: 'mem-split' }, index, pane));
      main.append(page);
      const i = AX.AGENTS.indexOf(aid);
      AX.onKey([']'], () => AX.go('#agent-memory/' + AX.AGENTS[(i + 1) % 3], { replace: true }));
      AX.onKey(['['], () => AX.go('#agent-memory/' + AX.AGENTS[(i + 2) % 3], { replace: true }));
      return;
    }
    return origAgentMemory.call(AX.surfaces, main, r);
  };

  // ---------- empty-safe Discoveries ----------
  const origDiscovery = AX.surfaces.discovery;
  AX.surfaces.discovery = function (main, r) {
    if (!A.discoveries || !A.discoveries.length) {
      const page = h('div', { class: 'page discovery' });
      page.append(AX.where('discovery'));
      const list = h('div', { class: 'disc-list scroller-y' }, h('div', { class: 'live-empty-quiet label' }, 'None yet.'));
      const pane = h('div', { class: 'scroller disc-pane' }, live.emptyState('No discoveries yet.'));
      page.append(h('div', { class: 'mem-split' }, list, pane));
      main.append(page);
      return;
    }
    if (!r.arg || !A.get(r.arg)) {
      const patched = Object.assign({}, r, { arg: A.discoveries[0].id });
      return origDiscovery.call(AX.surfaces, main, patched);
    }
    return origDiscovery.call(AX.surfaces, main, r);
  };

  // ---------- live Go To (rebuilds index after archive mutations) ----------
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let goIndex = null, goItems = [], goSel = 0, goInput = null, goList = null, goFrom = null;

  function buildGoIndex() {
    const out = [];
    AX.PLACES.forEach(p => out.push({ kind: 'Place', label: p.name, hash: '#' + p.id }));
    (A.manuscripts || []).forEach(m => {
      out.push({ kind: 'Manuscript', label: m.title, hash: AX.openTarget(m.id) });
      (m.chapters || []).forEach(c => out.push({ kind: m.title, label: c.n + '. ' + c.title, hash: '#studio/' + c.id }));
    });
    (A.works || []).forEach(w => out.push({ kind: 'Book', label: w.title, sub: w.author, hash: '#library/' + w.id }));
    (A.texts || []).forEach(t => {
      const w = A.get(t.workId);
      const book = (w && (w.short || w.title)) || '';
      out.push({ kind: 'Text', label: (book ? book + ' · ' : '') + (t.short || t.title), sub: t.title, hash: '#reader/' + t.id });
    });
    (A.annotations || []).filter(a => a.note).forEach(a => {
      const w = A.get(a.workId);
      out.push({ kind: 'Your note', label: a.note, sub: w ? (w.short || w.title) : '', hash: a.textId ? '#reader/' + a.textId + '?at=' + a.id : '#library/' + a.workId, you: true });
    });
    (A.memories || []).forEach(m => out.push({ kind: 'Your memory', label: m.title || AX.lead((m.text || [])[0], 24).lead, sub: AX.date(m.date), hash: '#human-memory/' + m.id, you: true }));
    (A.agents || []).forEach(ag => ['understanding', 'interpretations', 'hypotheses', 'research'].forEach(k => ((ag.memory && ag.memory[k]) || []).forEach(x =>
      out.push({ kind: ag.name, label: x.title || x.claim || x.text || x.statement || x.question || '', hash: '#agent-memory/' + ag.id + '/' + x.id, agent: ag.id }))));
    (A.discoveries || []).forEach(d => out.push({ kind: 'Discovery', label: d.title, sub: AX.agentName(d.agent), hash: '#discovery/' + d.id, agent: d.agent }));
    out.forEach(x => { x.key = norm(x.label + ' ' + (x.sub || '') + ' ' + x.kind); });
    return out.filter(x => x.label && x.hash);
  }
  function goRecent() {
    const cur = AX.state.route, seen = new Set(cur ? [cur.hash, AX.placeName(cur)] : []), out = [];
    for (let i = AX.pos - 1; i >= 0 && out.length < 6; i--) {
      const e = AX.hist[i]; if (!e || seen.has(e.hash)) continue;
      const label = AX.placeName(AX.parse(e.hash)); seen.add(e.hash);
      if (seen.has(label)) continue; seen.add(label);
      out.push({ kind: 'Recent', label, hash: e.hash, back: AX.pos - i });
    }
    return out;
  }
  function goStarters() {
    const books = (A.works || []).slice(0, 4).map(w => ({ kind: 'Book', label: w.title, sub: w.author, hash: '#library/' + w.id }));
    return AX.PLACES.map(p => ({ kind: 'Place', label: p.name, hash: '#' + p.id })).concat(books);
  }
  function goDraw() {
    const q = goInput.value.trim();
    goList.innerHTML = '';
    if (!q) {
      const la = AX.store.get('lastAnswer', null);
      const rec = goRecent();
      goItems = (la ? [{ kind: 'Last answer', label: la.gloss || la.prompt, sub: AX.agentName(la.agent), answer: true, agent: la.agent }] : []).concat(rec.length ? rec : goStarters());
    } else {
      const words = norm(q).split(/\s+/).filter(Boolean);
      const hits = [];
      for (const x of goIndex) {
        if (!words.every(w => x.key.includes(w))) continue;
        const l = norm(x.label);
        hits.push({ x, score: (l.startsWith(words[0]) ? 0 : l.includes(words[0]) ? 1 : 2) + (x.kind === 'Place' ? -1 : 0) + (x.kind === 'Book' || x.kind === 'Manuscript' ? 0 : 0.5) });
      }
      goItems = hits.sort((a, b) => a.score - b.score).slice(0, 40).map(item => item.x);
    }
    goSel = Math.min(goSel, Math.max(0, goItems.length - 1));
    goItems.forEach((x, i) => goList.append(h('li', {
      class: 'go-item' + (i === goSel ? ' on' : ''), role: 'option', 'aria-selected': i === goSel ? 'true' : 'false', 'data-agent': x.agent || null,
      onmousedown: e => { e.preventDefault(); goSel = i; goChoose(); },
    }, h('span', { class: 'go-kind label' }, x.kind), h('span', { class: 'go-label' + (x.you ? ' mk-you' : '') }, x.label), x.sub ? h('span', { class: 'go-sub label' }, x.sub) : null)));
    if (!goItems.length && q) goList.append(h('li', { class: 'go-none label' }, 'Nothing by that name.'));
    const on = goList.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function goChoose() {
    const x = goItems[goSel]; if (!x) return;
    AX.goto(false, true);
    if (x.answer) { AX.showLastAnswer && AX.showLastAnswer(); return; }
    if (x.back) { history.go(-x.back); return; }
    AX.go(x.hash);
  }
  AX.goto = function (show, keepFocus) {
    const g = document.getElementById('goto');
    show = show == null ? g.hidden : show;
    if (show) {
      if (!goIndex || live._gotoDirty) { goIndex = buildGoIndex(); live._gotoDirty = false; }
      goFrom = document.activeElement;
      g.innerHTML = '';
      goInput = h('input', { class: 'go-input', type: 'search', placeholder: 'Go to', 'aria-label': 'Go to', autocomplete: 'off', spellcheck: 'false' });
      goList = h('ol', { class: 'go-list', role: 'listbox' });
      g.append(goInput, goList);
      g.hidden = false; goSel = 0; goDraw(); goInput.focus();
      goInput.addEventListener('input', () => { goSel = 0; goDraw(); });
      goInput.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); goSel = Math.min(goItems.length - 1, goSel + 1); goDraw(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); goSel = Math.max(0, goSel - 1); goDraw(); }
        else if (e.key === 'Enter') { e.preventDefault(); goChoose(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); AX.goto(false); }
      });
      return;
    }
    if (g.hidden) return;
    g.hidden = true; g.innerHTML = '';
    if (!keepFocus && goFrom && goFrom.isConnected) try { goFrom.focus({ preventScroll: true }); } catch (e) {}
  };

  // ---------- boot wrapper: load /api/state before AX.boot() ----------
  const origBoot = AX.boot;
  AX.boot = function () {
    const q = new URLSearchParams(location.search);
    const fresh = q.has('fresh');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);

    const finish = (serverState) => {
      clearTimeout(timer);
      if (!fresh && serverState && typeof serverState === 'object') {
        for (const [k, v] of Object.entries(serverState)) {
          live.stateCache[k] = v;
          origStore.set(k, v);
        }
      }
      live.stateLoaded = true;
      // Restore last place when opened without an explicit hash.
      if (!fresh && (!location.hash || location.hash === '#') && typeof live.stateCache.lastPlace === 'string' && live.stateCache.lastPlace.startsWith('#')) {
        const parsed = AX.parse(live.stateCache.lastPlace);
        const targetOk = !parsed.arg || A.get(parsed.arg) || parsed.surface === 'human-memory' || parsed.surface === 'agent-memory' || parsed.surface === 'discovery';
        if (targetOk) history.replaceState(null, '', live.stateCache.lastPlace);
      }
      origBoot.call(AX);
    };

    if (fresh) {
      finish(null);
      return;
    }
    live.api('GET', '/api/state', null, { signal: ctrl.signal })
      .then(res => finish((res && res.state) || res || {}))
      .catch(() => finish(null));
  };
})();
