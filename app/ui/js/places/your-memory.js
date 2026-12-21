/* Your memory: what you wrote, and your notes in books. */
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
    hand.userSuperseded('list.arrange', 'human-memory');
    if (hand.layout && hand.layout.lists) hand.layout.lists['human-memory'] = null;
    if (location.hash === e.currentTarget.getAttribute('href')) { e.preventDefault(); redraw({ keepScroll: false }); }
  };
  const modes = h('div', { class: 'modes' },
    h('a', { href: '#human-memory', class: mode === 'entries' ? 'on' : '', onclick: onModeClick }, `Journals, letters, conversations (${A.memories.length})`),
    h('a', { href: '#human-memory/notes', class: mode === 'notes' ? 'on' : '', onclick: onModeClick }, `Your notes in books (${A.annotations.length})`));
  page.append(where('human-memory', modes));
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
      const ag = AGENTS.includes(t.who);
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
  onKey([']', 'ArrowDown'], () => go('#human-memory/' + ids[Math.min(ids.length - 1, i + 1)], { replace: true }));
  onKey(['[', 'ArrowUp'], () => go('#human-memory/' + ids[Math.max(0, i - 1)], { replace: true }));
  restList(index);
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
  onKey([']', 'ArrowDown'], () => go('#human-memory/notes/' + ws[Math.min(ws.length - 1, i + 1)], { replace: true }));
  onKey(['[', 'ArrowUp'], () => go('#human-memory/notes/' + ws[Math.max(0, i - 1)], { replace: true }));
  restList(index);
}
const uniq = arr => [...new Set(arr)];

/* ==== live ==== */

// ---------- empty-safe Your memory (entries + POST /api/memory; notes handled cleanly) ----------
const origHumanMemory = surfaces['human-memory'];
export function renderYourNotes(index, pane, r) {
  const byWork = {};
  (A.annotations || []).forEach(a => {
    const wid = a.workId || (a.textId && A.get(a.textId)?.workId) || 'unknown';
    (byWork[wid] = byWork[wid] || []).push(a);
  });
  const ws = Object.keys(byWork).sort((a, b) => byWork[b].length - byWork[a].length);
  if (!ws.length) {
    index.append(h('div', { class: 'live-empty-quiet label' }, 'No books noted yet.'));
    const targetWork = defaultText();
    pane.append(emptyState(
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
        noteActionButtons ? noteActionButtons(a, {
          onChanged: () => redraw(),
        }) : null));
    art.append(row);
  });
  pane.append(art);
  restList(index);
}

function openMemoryComposer(pane) {
  pane.innerHTML = '';
  const titleIn = h('input', { class: 'live-field', type: 'text', placeholder: 'Title', 'aria-label': 'Entry title' });
  const bodyIn = h('textarea', { class: 'live-textarea mk-you', rows: 10, placeholder: 'Write here…', 'aria-label': 'Entry text' });
  const status = h('span', { class: 'label live-status' }, '');
  const saveBtn = h('button', { type: 'submit', class: 'live-action' }, 'Save entry');
  const cancelBtn = h('button', { type: 'button', class: 'live-btn-quiet', onclick: () => redraw({ keepScroll: false }) }, 'Cancel');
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
        const res = await api('POST', '/api/memory', { title: title || 'Untitled', body });
        await refresh();
        go('#human-memory/' + (res.entry ? res.entry.id : ''));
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

export function mount(main, r, ctx) {
  const mode = r.arg === 'notes' || (r.arg && r.arg.startsWith('notes')) ? 'notes' : 'entries';
  const page = h('div', { class: 'page memory you' });
  const modes = h('div', { class: 'modes' },
    h('a', { href: '#human-memory', class: mode === 'entries' ? 'on' : '' }, `Journals, letters, conversations (${(A.memories || []).length})`),
    h('a', { href: '#human-memory/notes', class: mode === 'notes' ? 'on' : '' }, `Your notes in books (${(A.annotations || []).length})`),
    mode === 'entries' ? h('button', { type: 'button', class: 'live-inline-cmd', onclick: () => openMemoryComposer(pane) }, '+ New entry') : null);
  page.append(where('human-memory', modes));
  const index = h('div', { class: 'mem-index scroller-y' });
  const pane = h('div', { class: 'mem-pane scroller' });
  page.append(h('div', { class: 'mem-split' }, index, pane));
  main.append(page);

  if (mode === 'notes') {
    renderYourNotes(index, pane, r);
    return;
  }
  if (!A.memories || !A.memories.length) {
    index.append(h('div', { class: 'live-empty-quiet label' }, 'No entries yet.'));
    pane.append(emptyState('No entries in your memory yet.', {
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
      const ag = AGENTS.includes(t.who);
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
    body.append(h('div', { class: 'appears' }, h('div', { class: 'label' }, 'Where this appears'), ...uniq.slice(0, 12).map(id => linkTo(id))));
  }
  pane.append(body);
  const ids = A.memories.map(x => x.id), i = ids.indexOf(cur);
  onKey([']', 'ArrowDown'], () => go('#human-memory/' + ids[Math.min(ids.length - 1, i + 1)], { replace: true }));
  onKey(['[', 'ArrowUp'], () => go('#human-memory/' + ids[Math.max(0, i - 1)], { replace: true }));
  restList(index);
}
