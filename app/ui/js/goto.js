/* Alexandria shell — Go to (G, or the control in the head). One field over everything: the seven places,
   works, your manuscripts and their chapters, your notes and your memory, the agents' memory, discoveries.
   Empty, it shows where you have been and the last answer an agent gave. Enter goes; Esc closes. */
(function () {
  'use strict';
  const { h, A } = AX;
  let index = null, items = [], sel = 0, input, list, from = null;

  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  function build() {
    const out = [];
    AX.PLACES.forEach(p => out.push({ kind: 'Place', label: p.name, hash: '#' + p.id }));
    A.manuscripts.forEach(m => {
      out.push({ kind: 'Manuscript', label: m.title, hash: AX.openTarget(m.id) });
      m.chapters.forEach(c => out.push({ kind: m.title, label: c.n + '. ' + c.title, hash: '#studio/' + c.id }));
    });
    A.works.forEach(w => out.push({ kind: 'Book', label: w.title, sub: w.author, hash: '#library/' + w.id }));
    A.texts.forEach(t => out.push({ kind: 'Text', label: A.get(t.workId).short + ' · ' + (t.short || t.title), sub: t.title, hash: '#reader/' + t.id }));
    A.annotations.filter(a => a.note).forEach(a => out.push({ kind: 'Your note', label: a.note, sub: A.get(a.workId) ? A.get(a.workId).short : '', hash: a.textId ? '#reader/' + a.textId + '?at=' + a.id : '#library/' + a.workId, you: true }));
    A.memories.forEach(m => out.push({ kind: 'Your memory', label: m.title || AX.lead((m.text || [])[0], 24).lead, sub: AX.date(m.date), hash: '#human-memory/' + m.id, you: true }));
    A.agents.forEach(ag => ['understanding', 'interpretations', 'hypotheses', 'research'].forEach(k => (ag.memory[k] || []).forEach(x =>
      out.push({ kind: ag.name, label: x.title || x.claim || x.text || x.statement || x.question || '', hash: '#agent-memory/' + ag.id + '/' + x.id, agent: ag.id }))));
    A.discoveries.forEach(d => out.push({ kind: 'Discovery', label: d.title, sub: AX.agentName(d.agent), hash: '#discovery/' + d.id, agent: d.agent }));
    out.forEach(x => { x.key = norm(x.label + ' ' + (x.sub || '') + ' ' + x.kind); });
    return out.filter(x => x.label && x.hash);
  }
  function recent() {
    const cur = AX.state.route, seen = new Set(cur ? [cur.hash, AX.placeName(cur)] : []), out = [];
    for (let i = AX.pos - 1; i >= 0 && out.length < 6; i--) {
      const e = AX.hist[i]; if (!e || seen.has(e.hash)) continue;
      const label = AX.placeName(AX.parse(e.hash)); seen.add(e.hash);
      if (seen.has(label)) continue; seen.add(label);
      out.push({ kind: 'Recent', label, hash: e.hash, back: AX.pos - i });
    }
    return out;
  }
  // First visit, nothing recent: the seven places and the books you have marked most (the box teaches by content).
  function starters() {
    const marks = {}; A.annotations.forEach(a => { if (a.workId) marks[a.workId] = (marks[a.workId] || 0) + 1; });
    const books = A.works.filter(w => marks[w.id]).sort((a, b) => marks[b.id] - marks[a.id]).slice(0, 4)
      .map(w => ({ kind: 'Book', label: w.title, sub: w.author, hash: '#library/' + w.id }));
    return AX.PLACES.map(p => ({ kind: 'Place', label: p.name, hash: '#' + p.id })).concat(books);
  }
  function search(q) {
    const words = norm(q).split(/\s+/).filter(Boolean);
    const hits = [];
    for (const x of index) {
      if (!words.every(w => x.key.includes(w))) continue;
      const l = norm(x.label);
      hits.push({ x, score: (l.startsWith(words[0]) ? 0 : l.includes(words[0]) ? 1 : 2) + (x.kind === 'Place' ? -1 : 0) + (x.kind === 'Book' || x.kind === 'Manuscript' ? 0 : 0.5) });
    }
    return hits.sort((a, b) => a.score - b.score).slice(0, 40).map(h => h.x);
  }
  function draw() {
    const q = input.value.trim();
    list.innerHTML = '';
    if (!q) {
      const la = AX.store.get('lastAnswer', null);
      const rec = recent();
      items = (la ? [{ kind: 'Last answer', label: la.gloss || la.prompt, sub: AX.agentName(la.agent), answer: true, agent: la.agent }] : []).concat(rec.length ? rec : starters());
    } else items = search(q);
    sel = Math.min(sel, Math.max(0, items.length - 1));
    items.forEach((x, i) => list.append(h('li', { class: 'go-item' + (i === sel ? ' on' : ''), role: 'option', 'aria-selected': i === sel ? 'true' : 'false', 'data-agent': x.agent || null,
      onmousedown: e => { e.preventDefault(); sel = i; choose(); } },
      h('span', { class: 'go-kind label' }, x.kind), h('span', { class: 'go-label' + (x.you ? ' mk-you' : '') }, x.label), x.sub ? h('span', { class: 'go-sub label' }, x.sub) : null)));
    if (!items.length && q) list.append(h('li', { class: 'go-none label' }, 'Nothing by that name.'));
    const on = list.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function choose() {
    const x = items[sel]; if (!x) return;
    AX.goto(false, true);
    if (x.answer) { AX.showLastAnswer && AX.showLastAnswer(); return; }
    if (x.back) { history.go(-x.back); return; }
    AX.go(x.hash);
  }
  AX.gotoOpen = () => !document.getElementById('goto').hidden;
  AX.invalidateGoto = () => { index = null; };
  AX.goto = function (show, keepFocus) {
    const g = document.getElementById('goto');
    show = show == null ? g.hidden : show;
    if (show) {
      if (!index) index = build();
      from = document.activeElement;
      g.innerHTML = '';
      input = h('input', { class: 'go-input', type: 'search', placeholder: 'Go to', 'aria-label': 'Go to', autocomplete: 'off', spellcheck: 'false' });
      list = h('ol', { class: 'go-list', role: 'listbox' });
      g.append(input, list);
      g.hidden = false; sel = 0; draw(); input.focus();
      input.addEventListener('input', () => { sel = 0; draw(); });
      input.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); draw(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
        else if (e.key === 'Enter') { e.preventDefault(); choose(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); AX.goto(false); }
      });
      return;
    }
    if (g.hidden) return;
    g.hidden = true; g.innerHTML = '';
    if (!keepFocus && from && from.isConnected) try { from.focus({ preventScroll: true }); } catch (e) {}
  };
  document.addEventListener('mousedown', e => { if (AX.gotoOpen() && !e.target.closest('#goto, #goto-btn')) AX.goto(false); });
  document.getElementById('goto-btn').addEventListener('click', e => { e.stopPropagation(); AX.goto(); });
})();
