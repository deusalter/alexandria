/* Alexandria shell — Library, Your memory, Agents' memory, Discoveries, Graph. */
(function () {
  'use strict';
  const { h, A, md, date, agentName } = AX;
  const S = AX.surfaces;
  const isYou = who => ['you', 'human', 'owner'].includes(who);
  const handLayout = () => (AX.hand && !AX.hand.holding && AX.hand.layout) || {};

  // ================= LIBRARY PULL =================
  const PULL_STOP = new Set([
    'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'onto', 'over',
    'under', 'about', 'what', 'which', 'your', 'my', 'her', 'his', 'its', 'are', 'was', 'not',
    'but', 'all', 'any',
  ]);
  const PULL_LEAD = /^(?:(?:please\s+)?(?:show(?:\s+me)?|pull(?:\s+forward)?|bring(?:\s+forward)?|find|list|gather|highlight|filter(?:\s+to)?)\s+)?(?:(?:all|the|any|my|your)\s+)?(?:(?:what|which)\s+)?(?:(?:books|works|volumes|manuscripts|titles)\s+)?(?:(?:that|which)\s+)?(?:bears?\s+on|touch(?:es|ing)?|deals?\s+with|mentions?|mentioning|relat(?:es?|ing)\s+to|pertain(?:s|ing)?\s+to|about|around|regarding|concerning|on|for|of)\s+/i;
  const pullStem = tk => {
    if (tk.length >= 5 && tk.endsWith('ies')) return tk.slice(0, -3) + 'y';
    if (tk.length >= 5 && /(?:ches|shes|xes|zes|sses)$/.test(tk)) return tk.slice(0, -2);
    if (tk.length >= 4 && tk.endsWith('s') && !/(?:ss|us|is)$/.test(tk)) return tk.slice(0, -1);
    return tk;
  };
  function pullMatchText(hay, topic, tokens) {
    const s = String(hay || '').toLowerCase();
    if (!s) return false;
    if (s.includes(topic)) return true;
    if (!tokens.length) return false;
    return tokens.every(tk => s.includes(tk) || s.includes(pullStem(tk)));
  }
  AX.computeLibraryPull = function (query) {
    let topic = String(query || '').trim().toLowerCase().replace(/^["'“‘]+|["'”’?.!,;:]+$/g, '').trim();
    const stripped = topic.replace(PULL_LEAD, '').trim();
    if (stripped) topic = stripped;
    if (!topic) return { query: '', ids: [], bookCount: 0, msCount: 0, count: 0, label: '' };
    const rawTokens = topic.split(/[^a-z0-9]+/).filter(Boolean);
    let tokens = rawTokens.filter(t => t.length >= 3 && !PULL_STOP.has(t));
    if (!tokens.length) tokens = rawTokens;

    const motifIds = new Set(
      (A.motifs || [])
        .filter(m => pullMatchText(m.id + ' ' + m.name + ' ' + (m.gloss || ''), topic, tokens))
        .map(m => m.id)
    );
    const annWorkIds = new Set(
      (A.annotations || [])
        .filter(a => a.workId && pullMatchText((a.note || '') + ' ' + (a.quote || ''), topic, tokens))
        .map(a => a.workId)
    );
    const idSet = new Set();
    let bookCount = 0;
    let msCount = 0;
    for (const w of (A.works || [])) {
      const hay = [w.title, w.author, (w.subjects || []).join(' '), w.note, w.kind].join(' ');
      if ((w.motifs || []).some(m => motifIds.has(m)) || annWorkIds.has(w.id) || pullMatchText(hay, topic, tokens)) {
        idSet.add(w.id);
        bookCount++;
      }
    }
    for (const m of (A.manuscripts || [])) {
      const chHay = (m.chapters || []).map(c => (c.title || '') + ' ' + (c.summary || '')).join(' ');
      const hay = [m.title, m.premise, m.synopsis, chHay].join(' ');
      if ((m.motifs || []).some(id => motifIds.has(id)) || pullMatchText(hay, topic, tokens)) {
        idSet.add(m.id);
        msCount++;
      }
    }
    let label = '';
    if (bookCount > 0 && msCount === 0) {
      label = `${bookCount} ${bookCount === 1 ? 'book that touches' : 'books that touch'} ${topic}`;
    } else if (bookCount > 0 && msCount > 0) {
      label = `${bookCount} ${bookCount === 1 ? 'book' : 'books'} and ${msCount} ${msCount === 1 ? 'manuscript' : 'manuscripts'} that touch ${topic}`;
    } else if (bookCount === 0 && msCount > 0) {
      label = `${msCount} ${msCount === 1 ? 'manuscript that touches' : 'manuscripts that touch'} ${topic}`;
    }
    return { query: topic, ids: [...idSet], bookCount, msCount, count: idSet.size, label };
  };

  // ================= LIBRARY =================
  const workOrder = {
    acquired: (a, b) => a.acquired.localeCompare(b.acquired),
    author: (a, b) => a.authorSort.localeCompare(b.authorSort),
    marked: (a, b) => b.annotationCount - a.annotationCount,
  };
  AX.openTarget = function (id) {
    const w = A.get(id);
    if (!w) return null;
    if (id.startsWith('ms-')) { const ch = w.chapters.find(c => c.hasFullText) || w.chapters[0]; return '#studio/' + ch.id; }
    if (w.anchorTexts && w.anchorTexts.length) return '#reader/' + w.anchorTexts[0];
    return '#reader/' + id;
  };
  AX.openLabel = function (w) {
    if (w.id.startsWith('ms-')) return 'Open in the Studio';
    if (w.anchorTexts && w.anchorTexts.length) { const t = A.get(w.anchorTexts[0]); return 'Read ' + (t.label || t.title); }
    if (w.passages.length) return 'Open your ' + w.passages.length + ' passage' + (w.passages.length > 1 ? 's' : '') + ' and notes';
    return 'Open your shelf record';
  };
  S.library = function (main, r) {
    const hl = handLayout();
    const rawSort = hl.libraryOrder || AX.store.get('libSort', 'acquired');
    const sort = workOrder[rawSort] ? rawSort : 'acquired';
    const works = A.works.slice().sort(workOrder[sort]);
    const pull = hl.libraryPull && Array.isArray(hl.libraryPull.ids) && hl.libraryPull.ids.length ? hl.libraryPull : null;
    const pullMatches = pull ? new Set(pull.ids) : null;
    const explicitArg = !!(r.arg && A.get(r.arg));
    let sel = explicitArg ? r.arg : AX.store.get('libSel', null);
    if (!A.get(sel)) sel = works[0] ? works[0].id : null;
    if (pullMatches && !explicitArg && !pullMatches.has(sel)) {
      const firstHit = pull.ids.find(id => A.get(id));
      if (firstHit) sel = firstHit;
    }
    const page = h('div', { class: 'page library' });
    const find = h('input', { class: 'find', type: 'search', placeholder: 'Find', 'aria-label': 'Find in the library' });
    const results = h('div', { class: 'find-results', hidden: true });
    const sorts = h('div', { class: 'sorts', role: 'group', 'aria-label': 'Sort' },
      ...Object.keys(workOrder).map(k => h('button', {
        class: 'sort' + (k === sort ? ' on' : ''),
        onclick: () => {
          AX.store.set('libSort', k);
          if (AX.hand && AX.hand.userSuperseded) AX.hand.userSuperseded('library.order');
          AX.render();
        },
      }, { acquired: 'when acquired', author: 'author', marked: 'most marked' }[k])));
    page.append(h('div', { class: 'lib-top' }, AX.where('library'), h('div', { class: 'lib-tools' }, h('div', { class: 'find-wrap' }, find, results), sorts)));
    const shelf = h('div', { class: 'shelf' });
    const detail = h('div', { class: 'lib-detail' });
    page.append(shelf, detail);
    main.append(h('div', { class: 'scroller' }, page));

    const ctx = {
      works, sort, selected: sel, matches: pullMatches ? new Set(pullMatches) : null,
      select(id) { ctx.selected = id; AX.store.set('libSel', id); drawDetail(); if (shelf._update) shelf._update(ctx); },
      open(id) { const t = AX.openTarget(id); if (t) AX.go(t); },
    };
    const ownShelf = !!AX.currentTheme().manuscriptsOnShelf;
    function drawDetail() {
      const w = A.get(ctx.selected); detail.innerHTML = '';
      const isMs = w.id.startsWith('ms-');
      const left = h('div', { class: 'ld-book' },
        h('div', { class: 'ld-by label' }, isMs ? 'Your manuscript · ' + w.kind : (w.author + (w.translator ? ' · tr. ' + w.translator : ''))),
        h('h2', { class: 'ld-title' }, w.title),
        h('div', { class: 'ld-meta label' }, isMs ? `${w.words.toLocaleString()}${typeof w.targetWords === 'number' && isFinite(w.targetWords) && w.targetWords > 0 ? ' of ' + w.targetWords.toLocaleString() : ''} words · ${w.chapters.length} chapters · ${w.status}` :
          `${w.yearLabel} · ${w.kind} · ${w.edition || ''}`));
      const rawNote = isMs ? (w.premise || '') : (w.note || '');
      const hasNote = Boolean(String(rawNote).trim());
      const note = h('div', { class: 'ld-note' },
        hasNote ? h('div', { class: 'label' }, isMs ? 'What it is' : 'Your note on the book') : null,
        hasNote ? h('p', { class: 'mk-you', html: md(rawNote) }) : null,
        isMs ? null : h('div', { class: 'ld-stats label' }, w.status));
      const open = h('div', { class: 'ld-open' },
        h('button', { class: 'open-btn', onclick: () => ctx.open(w.id) }, AX.openLabel(w)),
        // A theme whose shelf shows your manuscripts in view (manuscriptsOnShelf) would otherwise say them twice.
        ownShelf ? null : h('div', { class: 'label' }, 'Manuscripts'),
        ...(ownShelf ? [] : A.manuscripts).map(m => h('button', { class: 'ms-link' + (m.id === w.id ? ' on' : ''), onclick: () => ctx.select(m.id), ondblclick: () => ctx.open(m.id) },
          h('span', { class: 'mt' }, m.title))));
      detail.append(left, note, open);
    }
    drawDetail();
    AX.slot('shelf', shelf, ctx);
    // One Tab stop for the shelf's spines (arrows choose, Enter opens); pager buttons stay tabbable.
    shelf.tabIndex = 0; shelf.setAttribute('role', 'group'); shelf.setAttribute('aria-label', 'Shelf: arrows choose a book, Enter opens it');
    const SHELF_PAGER = '.m-more, .luc-more, .gl-pg-btn, .hb-pg, .p-pg, .sv-edge-turn, .sv-bay-btn';
    const tame = () => shelf.querySelectorAll('button, a[href], input, [tabindex]:not([tabindex="-1"])').forEach(el => {
      if (el !== shelf && !el.matches(SHELF_PAGER)) el.tabIndex = -1;
    });
    tame(); new MutationObserver(tame).observe(shelf, { childList: true, subtree: true });
    AX.focusTarget = () => detail.querySelector('.open-btn');

    function doFind() {
      const q = find.value.trim().toLowerCase();
      if (!q) { ctx.matches = pullMatches ? new Set(pullMatches) : null; results.hidden = true; if (shelf._update) shelf._update(ctx); return; }
      const motifHit = A.motifs.filter(m => m.name.toLowerCase().includes(q)).map(m => m.id);
      const hits = A.works.filter(w => (w.title + ' ' + w.author + ' ' + w.subjects.join(' ')).toLowerCase().includes(q) || w.motifs.some(m => motifHit.includes(m)));
      const ms = A.manuscripts.filter(m => m.title.toLowerCase().includes(q));
      ctx.matches = new Set([...hits, ...ms].map(w => w.id));
      results.innerHTML = ''; results.hidden = false;
      const all = [...ms, ...hits];
      if (!all.length) results.append(h('div', { class: 'fr none' }, 'Nothing on the shelf matches “' + find.value + '”.'));
      all.slice(0, 9).forEach(w => results.append(h('button', { class: 'fr', onclick: () => { ctx.select(w.id); results.hidden = true; } },
        h('span', { class: 'frt' }, w.title), h('span', { class: 'label' }, ' ' + (w.author || 'yours')))));
      if (all.length > 9) results.append(h('div', { class: 'fr none' }, `and ${all.length - 9} more, lit on the shelf`));
      if (shelf._update) shelf._update(ctx);
    }
    find.addEventListener('input', doFind);
    find.addEventListener('keydown', e => { if (e.key === 'Enter') { const first = results.querySelector('.fr:not(.none)'); if (first) first.click(); find.blur(); } });
    // With a word in Find, the arrows step only through the books that match (the lit ones).
    const step = d => {
      let list = (ownShelf ? A.manuscripts.map(m => m.id) : []).concat(works.map(w => w.id));
      if (ctx.matches && ctx.matches.size) { const lit = list.filter(id => ctx.matches.has(id)); if (lit.length) list = lit; }
      const i = list.indexOf(ctx.selected);
      ctx.select(i < 0 ? list[d > 0 ? 0 : list.length - 1] : list[(i + d + list.length) % list.length]);
    };
    AX.onKey(['ArrowRight', ']'], () => step(1));
    AX.onKey(['ArrowLeft', '['], () => step(-1));
    AX.onKey(['Enter'], () => ctx.open(ctx.selected));
    AX.onKey(['/'], () => find.focus());
  };
  // Fallback shelf: a plain readable catalogue (used if a theme brings none).
  AX.fallbackSlots.shelf = function (el, ctx) {
    const list = h('div', { class: 'catalogue' });
    const draw = () => { list.innerHTML = ''; ctx.works.forEach(w => list.append(h('button', { class: 'cat-row' + (w.id === ctx.selected ? ' on' : '') + (ctx.matches && !ctx.matches.has(w.id) ? ' dim' : ''), onclick: () => ctx.select(w.id), ondblclick: () => ctx.open(w.id) }, w.title, h('span', { class: 'label' }, ' ' + w.author)))); };
    el._update = draw; draw(); el.append(list);
  };

  // ================= YOUR MEMORY =================
  const MEM_KIND_HEAD = {
    journal: 'Journals', 'reading-log': 'Reading logs', letter: 'Letters', 'letter-received': 'Letters received',
    conversation: 'Conversations', email: 'Emails', 'email-received': 'Emails received', list: 'Lists',
    fragment: 'Fragments', photo: 'Photos', 'voice-note': 'Voice notes', dream: 'Dreams',
    postcard: 'Postcards', messages: 'Messages',
  };
  const memKindLabel = k => MEM_KIND_HEAD[k] || (k ? k.charAt(0).toUpperCase() + k.slice(1).replace(/-/g, ' ') : 'Other');
  S['human-memory'] = function (main, r) {
    const hl = handLayout();
    const hm = hl.lists && hl.lists['human-memory'];
    const urlMode = r.arg === 'notes' || (r.arg && r.arg.startsWith('notes')) ? 'notes' : 'entries';
    const mode = hm && (hm.list === 'notes' || hm.list === 'entries') ? hm.list : urlMode;
    const page = h('div', { class: 'page memory you' });
    const onModeClick = e => {
      if (AX.hand && AX.hand.userSuperseded) AX.hand.userSuperseded('list.arrange', 'human-memory');
      if (AX.hand && AX.hand.layout && AX.hand.layout.lists) AX.hand.layout.lists['human-memory'] = null;
      if (location.hash === e.currentTarget.getAttribute('href')) { e.preventDefault(); AX.render(); }
    };
    const modes = h('div', { class: 'modes' },
      h('a', { href: '#human-memory', class: mode === 'entries' ? 'on' : '', onclick: onModeClick }, `Journals, letters, conversations (${A.memories.length})`),
      h('a', { href: '#human-memory/notes', class: mode === 'notes' ? 'on' : '', onclick: onModeClick }, `Your notes in books (${A.annotations.length})`));
    page.append(AX.where('human-memory', modes));
    const index = h('div', { class: 'mem-index scroller-y' });
    const pane = h('div', { class: 'mem-pane scroller' });
    page.append(h('div', { class: 'mem-split' }, index, pane));
    main.append(page);
    if (mode === 'notes') return yourNotes(index, pane, r, hm);
    const order = (hm && hm.order) || 'chronological';
    let entries;
    if (order === 'reverse') {
      entries = A.memories.slice().reverse();
    } else if (order === 'kind') {
      entries = A.memories.slice().sort((a, b) => memKindLabel(a.kind).localeCompare(memKindLabel(b.kind)) || a.date.localeCompare(b.date));
    } else {
      entries = A.memories;
    }
    const argMem = r.arg && A.get(r.arg) && A.typeOf(r.arg) === 'memory' ? r.arg : null;
    const cur = argMem || (hm && order !== 'chronological' && entries[0] ? entries[0].id : entries[entries.length - 1].id);
    let groupHead = null;
    entries.forEach(m => {
      const g = order === 'kind' ? memKindLabel(m.kind) : m.date.slice(0, 4);
      if (g !== groupHead) { groupHead = g; index.append(h('div', { class: 'yr' }, g)); }
      index.append(h('a', { href: '#human-memory/' + m.id, class: 'mi' + (m.id === cur ? ' on' : ''), 'data-id': m.id },
        h('span', { class: 'md label' }, date(m.date).replace(/ \d{4}$/, '')), h('span', { class: 'mt' }, m.title), h('span', { class: 'mk label' }, m.kind.replace('-', ' '))));
    });
    const m = A.get(cur);
    const voice = m.voice === 'correspondent' ? 'correspondent' : 'you';
    const who = m.with ? (A.meta.correspondents.find(c => c.id === m.with)?.name || agentName(m.with)) : null;
    const body = h('article', { class: 'entry' },
      h('div', { class: 'label' }, `${m.kind.replace('-', ' ')} · ${date(m.date)}${m.place ? ' · ' + m.place : ''}`),
      h('h2', { class: 'entry-title' }, m.title),
      h('div', { class: 'prov-line label' }, voice === 'you' ? 'yours, verbatim' : 'received from ' + (who || 'a correspondent'), ' · ', m.source));
    if (m.turns) {
      body.append(h('div', { class: 'turns' }, m.turns.map(t => {
        const ag = AX.AGENTS.includes(t.who);
        const name = isYou(t.who) ? 'You' : ag ? agentName(t.who) : (A.meta.correspondents.find(c => c.id === t.who)?.name || t.who);
        return h('div', { class: 'turn ' + (ag ? 'mk-agent' : isYou(t.who) ? 'mk-you' : 'mk-correspondent'), 'data-agent': ag ? t.who : null },
          h('div', { class: 'who label' }, name + (t.at ? ' · ' + t.at : '') + (ag ? ' · preserved as it was said' : '')), h('p', { html: md(t.text) }));
      })));
    } else body.append(h('div', { class: 'entry-text ' + (voice === 'you' ? 'mk-you' : 'mk-correspondent') }, m.text.map(p => h('p', { html: md(p) }))));
    const back = A.backlinks(m.id).concat((m.links || []).map(l => ({ from: l, rel: 'links to' })));
    if (back.length) body.append(h('div', { class: 'appears' }, h('div', { class: 'label' }, 'Where this appears'),
      ...uniq(back.map(b => b.from)).slice(0, 12).map(id => linkTo(id))));
    pane.append(body);
    const ids = entries.map(x => x.id), i = ids.indexOf(cur);
    AX.onKey([']', 'ArrowDown'], () => AX.go('#human-memory/' + ids[Math.min(ids.length - 1, i + 1)], { replace: true }));
    AX.onKey(['[', 'ArrowUp'], () => AX.go('#human-memory/' + ids[Math.max(0, i - 1)], { replace: true }));
    AX.restList(index);
  };
  function yourNotes(index, pane, r, hm) {
    const byWork = {};
    A.annotations.forEach(a => { (byWork[a.workId] = byWork[a.workId] || []).push(a); });
    const order = (hm && hm.order) || 'count';
    const latestDate = wid => {
      const ds = (byWork[wid] || []).map(a => a.date || '').filter(Boolean).sort();
      return ds[ds.length - 1] || A.get(wid)?.acquired || '';
    };
    const ws = Object.keys(byWork);
    if (order === 'title') {
      ws.sort((a, b) => (A.get(a)?.short || A.get(a)?.title || a).localeCompare(A.get(b)?.short || A.get(b)?.title || b));
    } else if (order === 'chronological') {
      ws.sort((a, b) => latestDate(b).localeCompare(latestDate(a)));
    } else {
      ws.sort((a, b) => byWork[b].length - byWork[a].length);
    }
    const argId = (r.arg || '').split('/')[1];
    const cur = (argId && byWork[argId]) ? argId : (hm && order !== 'count' && ws[0] ? ws[0] : ws[0]);
    ws.forEach(wid => index.append(h('a', { href: '#human-memory/notes/' + wid, class: 'mi' + (wid === cur ? ' on' : '') },
      h('span', { class: 'mt' }, A.get(wid)?.short || wid), h('span', { class: 'mk label' }, byWork[wid].length + (byWork[wid].length === 1 ? ' note' : ' notes')))));
    const w = A.get(cur) || { title: cur };
    const art = h('article', { class: 'entry' }, h('div', { class: 'label' }, 'Your notes in'), h('h2', { class: 'entry-title' }, w.title));
    (byWork[cur] || []).forEach(a => art.append(h('div', { class: 'hn' },
      h('div', { class: 'label' }, `${date(a.date)} · ${a.kind} · ${A.label(a.target)}`),
      h('blockquote', { class: 'mk-book' }, '“' + a.quote + '”'),
      a.note ? h('p', { class: 'mk-you', html: md(a.note) }) : null,
      h('a', { class: 'go', href: (a.textId ? '#reader/' + a.textId : '#reader/' + a.workId) + '?at=' + a.id }, 'Open the book at this passage →'))));
    pane.append(art);
    const i = ws.indexOf(cur);
    AX.onKey([']', 'ArrowDown'], () => AX.go('#human-memory/notes/' + ws[Math.min(ws.length - 1, i + 1)], { replace: true }));
    AX.onKey(['[', 'ArrowUp'], () => AX.go('#human-memory/notes/' + ws[Math.max(0, i - 1)], { replace: true }));
    AX.restList(index);
  }
  const uniq = arr => [...new Set(arr)];
  function hrefFor(id) {
    const t = A.typeOf(id);
    if (t === 'block' || t === 'footnote') return '#reader/' + id.split(':')[0] + '?at=' + id;
    if (t === 'text') return '#reader/' + id;
    if (t === 'annotation') { const a = A.get(id); return '#reader/' + (a.textId || a.workId) + '?at=' + id; }
    if (t === 'passage') return '#reader/' + A.get(id).workId + '?at=' + id;
    if (t === 'work') return AX.openTarget(id);
    if (t === 'chapter') return '#studio/' + id;
    if (t === 'manuscript') return AX.openTarget(id);
    if (t === 'memory') return '#human-memory/' + id;
    if (t === 'discovery') return '#discovery/' + id;
    if (['understanding', 'interpretation', 'hypothesis', 'research'].includes(t)) return '#agent-memory/' + A.get(id).agent + '/' + id;
    if (t === 'summons') return '#summon';
    return null;
  }
  AX.hrefFor = hrefFor;
  function linkTo(id) {
    const href = hrefFor(id); const prov = A.provenanceOf(id);
    return h(href ? 'a' : 'span', { class: 'xref prov-' + prov, href },
      h('span', { class: 'xp label' }, AX.provLabel(prov)), ' ', A.label(id) || id, href ? ' →' : '');
  }
  AX.linkTo = linkTo;
  AX.provLabel = p => ({ book: 'book', human: 'yours', claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', correspondent: 'received' }[p] || p);

  // ================= AGENTS' MEMORY =================
  // Calm as the reader: an index of what the agent holds, one item open at a time in a reading column,
  // your replies on the right. The agent's words are in its own face with its rule; never your ink.
  S['agent-memory'] = function (main, r) {
    const hl = handLayout();
    const am = hl.lists && hl.lists['agent-memory'];
    const [aid0, item] = (r.arg || 'claude').split('/');
    const aid = am && am.agent && AX.AGENTS.includes(am.agent) ? am.agent : (AX.AGENTS.includes(aid0) ? aid0 : 'claude');
    const ag = A.agent(aid), mem = ag.memory, nm = agentName(aid);
    const page = h('div', { class: 'page memory agents', 'data-agent': aid });
    const onAgentClick = e => {
      if (AX.hand && AX.hand.userSuperseded) AX.hand.userSuperseded('list.arrange', 'agent-memory');
      if (AX.hand && AX.hand.layout && AX.hand.layout.lists) AX.hand.layout.lists['agent-memory'] = null;
      if (location.hash === e.currentTarget.getAttribute('href')) { e.preventDefault(); AX.render(); }
    };
    const who = h('div', { class: 'agent-switch' }, AX.AGENTS.map(id => h('a', {
      href: '#agent-memory/' + id,
      class: 'as mk-name' + (id === aid ? ' on' : ''),
      'data-agent': id,
      onclick: onAgentClick,
    }, agentName(id))));
    page.append(AX.where('agent-memory', who));
    const index = h('div', { class: 'mem-index am-index scroller-y' });
    const pane = h('div', { class: 'mem-pane scroller' });
    page.append(h('div', { class: 'mem-split' }, index, pane));
    main.append(page);
    const order = (am && am.order) || 'default';
    const byRecent = (p, q) => (q.updated || q.created || q.date || '').localeCompare(p.updated || p.created || p.date || '');
    let uList = mem.understanding.map(u => Object.assign({ kind: 'understanding' }, u));
    let hList = mem.hypotheses.slice().sort((p, q) => conf(q) - conf(p)).map(x => Object.assign({ kind: 'hypothesis', title: x.claim }, x));
    let iList = mem.interpretations.map(x => Object.assign({ kind: 'interpretation' }, x));
    let rList = mem.research.map(x => Object.assign({ kind: 'research', title: x.question }, x));
    if (order === 'confidence') {
      hList = hList.slice().sort((p, q) => conf(q) - conf(p));
      iList = iList.slice().sort((p, q) => (q.confidence || 0) - (p.confidence || 0));
    } else if (order === 'recent') {
      uList = uList.slice().sort(byRecent);
      hList = hList.slice().sort(byRecent);
      iList = iList.slice().sort(byRecent);
      rList = rList.slice().sort(byRecent);
    }
    let groups = [
      ['understanding', 'Believes', uList],
      ['hypotheses', 'Testing', hList],
      ['interpretations', 'Readings', iList],
      ['research', 'Research', rList],
    ];
    if (am && am.group && am.group !== 'all') {
      const focused = groups.filter(([k, , xs]) => k === am.group && xs.length);
      if (focused.length) groups = focused;
    }
    const all = groups.flatMap(g => g[2]);
    const cur = all.find(x => x.id === item) || all[0];
    const side = x => x.kind === 'research' ? date(x.date).replace(/^\d+ /, '') : ''; // confidence only beside its meter, in the item
    groups.forEach(([, g, xs]) => {
      index.append(h('div', { class: 'yr am-g' }, g));
      xs.forEach(x => index.append(h('a', { href: '#agent-memory/' + aid + '/' + x.id, class: 'mi am-mi' + (x.id === cur.id ? ' on' : '') + (x.kind === 'hypothesis' ? ' st-' + x.status : ''), 'data-id': x.id },
        h('span', { class: 'md label' }, side(x)), h('span', { class: 'mt' }, x.title),
        x.kind === 'hypothesis' ? h('span', { class: 'mk label' }, x.status.replace(/-/g, ' ')) : null)));
    });
    const kindWord = { understanding: 'what it believes about you', hypothesis: 'a claim it is testing', interpretation: 'a reading', research: 'research' }[cur.kind];
    const when = cur.updated || cur.created || cur.date;
    const art = h('article', { class: 'entry am-entry', 'data-agent': aid },
      h('div', { class: 'label' }, kindWord + (when ? ' · ' + date(when) : '')),
      h('h2', { class: 'entry-title am-title', 'data-agent': aid }, cur.title),
      h('div', { class: 'am-by' }, h('span', { class: 'am-badge mk-agent', 'data-agent': aid }, nm), h('span', { class: 'label' }, cur.kind === 'hypothesis' || cur.kind === 'interpretation' ? 'inference, not yours' : '')));
    const voice = paras => h('div', { class: 'am-voice' + (cur.kind === 'hypothesis' || cur.kind === 'interpretation' ? ' mk-inferred' : ''), 'data-agent': aid }, paras.map(p => h('p', { html: md(p) })));
    const sec = (t, ...kids) => h('section', { class: 'am-sec' }, h('div', { class: 'label am-sh' }, t), ...kids);
    if (cur.kind === 'understanding') {
      art.append(voice([cur.text]));
      art.append(sec('How it changed its mind', h('ol', { class: 'am-hist' }, cur.revisions.map(v => h('li', null, h('span', { class: 'label' }, date(v.date)), ' ', h('span', { class: 'am-n', html: md(v.note) }))))));
    }
    if (cur.kind === 'hypothesis') {
      art.append(AX.confMeter(conf(cur)), h('div', { class: 'label am-status' }, cur.status.replace(/-/g, ' ')));
      const ev = (w, t) => { const xs = cur.evidence.filter(e => (w > 0 ? e.weight > 0 : e.weight < 0)); return xs.length ? sec(t, h('ul', { class: 'am-ev' }, xs.map(e => h('li', null, h('span', { html: md(e.note) }), e.ref ? ' ' : null, e.ref ? linkTo(e.ref) : null)))) : null; };
      art.append(...[ev(1, 'For'), ev(-1, 'Against')].filter(Boolean));
      art.append(sec('Confidence over time', h('ol', { class: 'am-hist' }, cur.history.map(v => h('li', null, h('span', { class: 'label' }, date(v.date)), ' ', AX.confMeter(v.confidence), ' ', h('span', { class: 'am-n', html: md(v.note) }))))));
      if (cur.human) art.append(h('aside', { class: 'am-you mk-you' }, h('div', { class: 'label' }, 'You replied, ' + date(cur.human.date)), h('p', { html: md(cur.human.text) })));
    }
    if (cur.kind === 'interpretation') {
      if (cur.target) art.append(h('div', { class: 'am-on label' }, 'on ', linkTo(cur.target)));
      art.append(voice([cur.text]), AX.confMeter(cur.confidence));
    }
    if (cur.kind === 'research') {
      art.append(voice([cur.summary]));
      if (cur.findings) art.append(sec('What it found', h('ul', { class: 'am-ev' }, cur.findings.map(f => h('li', { html: md(f) })))));
      if (cur.sources) art.append(sec('Sources', h('ul', { class: 'am-src' }, cur.sources.map(x => h('li', null, x.ref && A.get(x.ref) ? linkTo(x.ref) : h('span', null, x.title), h('span', { class: 'label' }, ' · ' + [x.author, x.year].filter(Boolean).join(', ')))))));
    }
    pane.append(art);
    const i = AX.AGENTS.indexOf(aid), k = all.indexOf(cur);
    const switchAgent = nextAid => {
      if (am && am.agent && AX.hand && AX.hand.userSuperseded) AX.hand.userSuperseded('list.arrange', 'agent-memory');
      if (am && am.agent && AX.hand && AX.hand.layout && AX.hand.layout.lists) AX.hand.layout.lists['agent-memory'] = null;
      AX.go('#agent-memory/' + nextAid, { replace: true });
    };
    AX.onKey([']'], () => switchAgent(AX.AGENTS[(i + 1) % 3]));
    AX.onKey(['['], () => switchAgent(AX.AGENTS[(i + 2) % 3]));
    AX.onKey(['ArrowDown'], () => AX.go('#agent-memory/' + aid + '/' + all[Math.min(all.length - 1, k + 1)].id, { replace: true }));
    AX.onKey(['ArrowUp'], () => AX.go('#agent-memory/' + aid + '/' + all[Math.max(0, k - 1)].id, { replace: true }));
    AX.restList(index);
  };
  // A list the app scrolls (on open, or to bring the selection into view) rests on a whole row, with the
  // selection's group heading (a year, "Believes", "Kept") in view above it. Your own scrolling is yours.
  AX.restList = function (list) {
    const heads = '.yr, .dl-h, .am-g';
    const groundOf = el => { for (; el && el.nodeType === 1; el = el.parentElement) { const c = getComputedStyle(el).backgroundColor; if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) return c; } return null; };
    const g = groundOf(list); if (g) list.style.setProperty('--list-ground', g);
    const place = () => {
      const on = list.querySelector('.on'); if (!on || !list.isConnected) return;
      const pad = parseFloat(getComputedStyle(list).paddingTop) || 0;
      const kids = [...list.children];
      const sticky = kids.filter(k => getComputedStyle(k).position === 'sticky');
      const rows = kids.filter(k => !sticky.includes(k) && k.offsetHeight > 0);
      // A theme's own sticky piece (Fair Sheet's marigram) keeps its place; headings stick under it.
      const own = sticky.filter(k => !k.matches(heads));
      const under = own.length ? Math.max(...own.map(k => (parseFloat(getComputedStyle(k).top) || 0) + k.offsetHeight)) : -pad;
      list.style.setProperty('--stick-top', under + 'px');
      let head = null; for (let k = on.previousElementSibling; k; k = k.previousElementSibling) if (k.matches(heads)) { head = k; break; }
      const R = el => el.getBoundingClientRect();
      const line = () => {
        const edge = R(list).top + list.clientTop + pad;
        const stuck = list.scrollTop ? sticky.filter(k => Math.abs(R(k).top - (edge + (parseFloat(getComputedStyle(k).top) || 0))) < 1.5) : [];
        return stuck.length ? Math.max(...stuck.map(k => R(k).bottom)) : edge;
      };
      const ok = () => {
        const l = line(), lb = R(list).bottom;
        if (rows.some(k => R(k).top < l - 1 && R(k).bottom > l + 3)) return false; // a row whose last 3 px show under a heading reads as its rule
        if (R(on).top < l - 1 || R(on).bottom > lb + 1) return false;
        if (head) { const h = R(head); if (h.top < R(list).top - 1 || h.bottom > R(on).top + 1) return false;
          const at = document.elementFromPoint(h.left + Math.min(40, h.width / 2), (h.top + h.bottom) / 2); if (at && !head.contains(at) && at !== head) return false; }
        return true;
      };
      // Ideal: the heading and its row together; if the group is too long, the row just under the stuck heading.
      list.scrollTop = 0; if (ok()) return;
      const top = el => R(el).top - R(list).top - list.clientTop + list.scrollTop;
      const room = list.clientHeight - 8, hh = head ? head.offsetHeight : 0, cover = Math.max(0, pad + under);
      const ideal = Math.max(0, (head && top(on) + on.offsetHeight - top(head) <= room - cover ? top(head) : top(on) - hh) - cover);
      list.scrollTop = ideal; if (ok()) return;
      // Otherwise the nearest position where a whole row starts the list.
      const search = () => { const c = []; for (const k of rows) {
        list.scrollTop = Math.max(0, top(k) - cover - hh); list.scrollTop += R(k).top - line();
        if (ok()) c.push(list.scrollTop);
      } return c; };
      let cands = search();
      // At the end of a list no row may line up; give the list one more row of room below and look again.
      if (!cands.length) { const pb = parseFloat(getComputedStyle(list).paddingBottom) || 0;
        list.style.paddingBottom = pb + Math.max(...rows.map(k => k.offsetHeight)) + 'px'; cands = search(); }
      list.scrollTop = cands.length ? cands.reduce((p, q) => Math.abs(q - ideal) < Math.abs(p - ideal) ? q : p) : ideal;
    };
    requestAnimationFrame(place);
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(place);
  };
  const conf = x => x.history.length ? x.history[x.history.length - 1].confidence : x.confidence;
  // Split long prose cleanly at a sentence or clause boundary (never mid-word, never with "…").
  const lead = (s, n) => {
    s = String(s || '').trim();
    const w = s.split(/\s+/);
    if (w.length <= n) return { lead: s, rest: '' };
    const re = /[.!?]["”’')\]]*(?=\s+|$)/g;
    let best = -1, first = -1, m;
    while ((m = re.exec(s))) {
      const end = m.index + m[0].length, wc = s.slice(0, end).trim().split(/\s+/).length;
      if (first < 0) first = end;
      if (wc <= n + 8) best = end;
      else break;
    }
    if (best < 0 || s.slice(0, best).trim().split(/\s+/).length < 8) {
      const cre = /[;:—–](?=\s+|$)/g; let cb = -1;
      while ((m = cre.exec(s))) { const end = m.index + m[0].length, wc = s.slice(0, end).trim().split(/\s+/).length; if (wc >= 8 && wc <= n + 8) cb = end; }
      if (cb > 0) best = cb;
      else if (first > 0 && s.slice(0, first).trim().split(/\s+/).length <= n + 24) best = first;
    }
    if (best <= 0 || best >= s.length) return { lead: s, rest: '' };
    const l = s.slice(0, best).trim(), r = s.slice(best).trim();
    return r ? { lead: l, rest: r } : { lead: s, rest: '' };
  };
  AX.lead = lead;
  AX.clip = (s, n) => lead(s, n).lead;
  AX.confMeter = function (c) {
    return h('div', { class: 'conf', style: { '--c': c } }, h('span', { class: 'bar' }, h('i')), h('span', { class: 'cn label' }, 'confidence ' + c.toFixed(2)));
  };

  // ================= DISCOVERIES =================
  S.discovery = function (main, r) {
    const hl = handLayout();
    const dm = hl.lists && hl.lists['discovery'];
    const verdicts = AX.store.get('verdicts', {});
    const status = d => verdicts[d.id] || d.status;
    const page = h('div', { class: 'page discovery' });
    page.append(AX.where('discovery'));
    const list = h('div', { class: 'disc-list scroller-y' });
    const statusOrder = ['new', 'kept', 'contested', 'dismissed'];
    const heads = { new: 'New', kept: 'Kept', contested: 'Contested', dismissed: 'Dismissed' };
    const wantGroup = dm && dm.group && dm.group !== 'all' && heads[dm.group] ? dm.group : null;
    const wantOrder = (dm && dm.order) || 'status';
    const filtered = wantGroup ? A.discoveries.filter(d => status(d) === wantGroup) : A.discoveries;
    const pool = filtered.length ? filtered : A.discoveries;
    const activeGroup = filtered.length ? wantGroup : null;
    const sections = [];
    if (wantOrder === 'strength') {
      sections.push([activeGroup ? heads[activeGroup] + ' · by strength' : 'By strength', pool.slice().sort((a, b) => (b.strength || 0) - (a.strength || 0))]);
    } else if (wantOrder === 'recent') {
      sections.push([activeGroup ? heads[activeGroup] + ' · most recent' : 'Most recent', pool.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''))]);
    } else if (wantOrder === 'agent') {
      for (const aid of AX.AGENTS) {
        const ds = pool.filter(d => d.agent === aid);
        if (ds.length) sections.push([agentName(aid), ds]);
      }
    } else {
      for (const st of statusOrder) {
        if (activeGroup && st !== activeGroup) continue;
        const ds = pool.filter(d => status(d) === st);
        if (ds.length) sections.push([heads[st], ds]);
      }
    }
    const displayed = sections.flatMap(s => s[1]);
    const argId = r.arg && A.get(r.arg) && A.typeOf(r.arg) === 'discovery' ? r.arg : null;
    let cur = argId || (displayed[0] ? displayed[0].id : null);
    if (!displayed.some(x => x.id === cur) && displayed[0]) cur = displayed[0].id;
    for (const [heading, ds] of sections) {
      list.append(h('div', { class: 'dl-h label' }, heading));
      ds.forEach(d => list.append(h('a', { href: '#discovery/' + d.id, class: 'dl st-' + status(d) + (d.id === cur ? ' on' : ''), tabindex: d.id === cur ? null : '-1' },
        h('span', { class: 'dt' }, d.title), h('span', { class: 'label' }, agentName(d.agent)))));
    }
    const d = A.get(cur), st = status(d);
    const pane = h('div', { class: 'scroller disc-pane' });
    const art = h('article', { class: 'disc st-' + st },
      h('div', { class: 'label' }, `found by ${agentName(d.agent)} · ${date(d.date)}`),
      h('h2', { class: 'disc-title' }, d.title),
      h('div', { class: 'thesis mk-agent mk-inferred', 'data-agent': d.agent },
        h('div', { class: 'who label' }, agentName(d.agent) + ' · inference'), h('p', { html: md(d.thesis) }), AX.confMeter(d.strength)),
      // Evidence by provenance: the book (and any agent's words) on the left; your words and words you
      // received on the right, as everywhere else.
      (() => { const nodes = d.nodes.map((n, k) => {
        const prov = A.provenanceOf(n.ref);
        return h('div', { class: 'node prov-' + prov, 'data-side': prov === 'human' || prov === 'correspondent' ? 'right' : 'left' },
          h('div', { class: 'label' }, (k + 1) + ' · ' + AX.provLabel(prov) + ' · ' + n.role),
          h('blockquote', { class: 'mk-' + (prov === 'human' ? 'you' : prov === 'book' ? 'book' : prov === 'correspondent' ? 'correspondent' : 'agent'), 'data-agent': AX.AGENTS.includes(prov) ? prov : null, html: md('“' + n.quote + '”') }),
          linkTo(n.ref));
      });
      return h('div', { class: 'nodes' }, h('div', { class: 'nodes-col left' }, nodes.filter(n => n.dataset.side === 'left')), h('div', { class: 'nodes-col right' }, nodes.filter(n => n.dataset.side === 'right')));
      })(),
      h('div', { class: 'explain mk-agent', 'data-agent': d.agent }, h('div', { class: 'who label' }, 'Its explanation'), h('p', { html: md(d.explanation) })));
    if (d.response && !verdicts[d.id]) art.append(h('div', { class: 'your-verdict mk-you' }, h('div', { class: 'label' }, 'Your answer, ' + date(d.response.date) + ' · ' + d.response.stance), h('p', { html: md(d.response.text) }), d.response.reason ? h('p', { class: 'label' }, 'Reason: ' + d.response.reason) : null));
    if (verdicts[d.id]) art.append(h('div', { class: 'your-verdict mk-you' }, h('div', { class: 'label' }, 'Your verdict, today'), h('p', null, { kept: 'Kept.', contested: 'Contested: it stands, with your objection beside it.', dismissed: 'Dismissed.' }[verdicts[d.id]])));
    const verdict = v => { verdicts[d.id] = v; AX.store.set('verdicts', verdicts); AX.render({ keepScroll: true }); AX.toast({ kept: 'Kept.', contested: 'Contested.', dismissed: 'Dismissed.' }[v]); };
    art.append(h('div', { class: 'verdicts' },
      h('button', { class: 'vb', onclick: () => verdict('kept') }, h('span', { class: 'k' }, 'K'), ' Keep'),
      h('button', { class: 'vb', onclick: () => verdict('contested') }, h('span', { class: 'k' }, 'C'), ' Contest'),
      h('button', { class: 'vb', onclick: () => verdict('dismissed') }, h('span', { class: 'k' }, 'X'), ' Dismiss')));
    pane.append(art);
    page.append(h('div', { class: 'mem-split' }, list, pane));
    main.append(page);
    AX.focusTarget = () => pane.querySelector('.node a[href]') || pane.querySelector('.vb');
    AX.onKey(['k', 'K'], () => verdict('kept')); AX.onKey(['c', 'C'], () => verdict('contested')); AX.onKey(['x', 'X'], () => verdict('dismissed'));
    const ids = displayed.map(x => x.id), i = ids.indexOf(cur);
    AX.onKey([']', 'ArrowDown'], () => AX.go('#discovery/' + ids[(i + 1) % ids.length], { replace: true }));
    AX.onKey(['[', 'ArrowUp'], () => AX.go('#discovery/' + ids[(i - 1 + ids.length) % ids.length], { replace: true }));
    AX.restList(list);
  };

  // The Graph place lives in graph.js.
})();
