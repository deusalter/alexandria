/* Your memory: what you wrote, and your notes in books. */
import { A, AGENTS, agentName, api, date, defaultText, refresh } from '../archive.js';
import { h, md } from '../dom.js';
import { hand } from '../hand.js';
import { noteActions } from '../notes.js';
import { emptyState, linkTo, restList, where } from '../pieces.js';
import { redraw } from '../router.js';

const ID = 'human-memory';
const KINDS = {
  journal: 'Journals', 'reading-log': 'Reading logs', letter: 'Letters', 'letter-received': 'Letters received',
  conversation: 'Conversations', email: 'Emails', 'email-received': 'Emails received', list: 'Lists',
  fragment: 'Fragments', photo: 'Photos', 'voice-note': 'Voice notes', dream: 'Dreams',
  postcard: 'Postcards', messages: 'Messages',
};
const kindHead = k => KINDS[k] || (k ? k.charAt(0).toUpperCase() + k.slice(1).replace(/-/g, ' ') : 'Other');
const kindWord = m => (m.kind || 'journal').replace('-', ' ');

export function mount(main, r, ctx) {
  const asked = hand.layout.lists[ID]; // how an agent set this list, if one did
  const mode = (asked && asked.list) || (/^notes\b/.test(r.arg || '') ? 'notes' : 'entries');
  // Choosing a list yourself ends what an agent chose.
  const choose = e => {
    hand.userSuperseded('list.arrange', ID); hand.layout.lists[ID] = null;
    if (location.hash === e.currentTarget.getAttribute('href')) { e.preventDefault(); redraw({ keepScroll: false }); }
  };
  const tab = (id, href, label) => h('a', { href, class: mode === id ? 'on' : '', onclick: choose }, label);
  const index = h('div', { class: 'mem-index scroller-y' });
  const pane = h('div', { class: 'mem-pane scroller' });
  const compose = () => composer(pane, ctx);
  main.append(h('div', { class: 'page memory you' },
    where(ID, h('div', { class: 'modes' },
      tab('entries', '#human-memory', `Journals, letters, conversations (${A.memories.length})`),
      tab('notes', '#human-memory/notes', `Your notes in books (${A.annotations.length})`),
      mode === 'entries' ? h('button', { type: 'button', class: 'live-inline-cmd', onclick: compose }, '+ New entry') : null)),
    h('div', { class: 'mem-split' }, index, pane)));

  const order = asked && asked.order;
  const open = mode === 'notes' ? drawNotes(index, pane, r, order) : drawEntries(index, pane, r, order, compose);
  if (open) {
    const step = by => ctx.go(open.href(open.ids[Math.max(0, Math.min(open.ids.length - 1, open.ids.indexOf(open.id) + by))]), { replace: true });
    ctx.onKey([']', 'ArrowDown'], () => step(1));
    ctx.onKey(['[', 'ArrowUp'], () => step(-1));
    restList(index);
  }
  return {};
}

const nothing = (index, pane, short, line, action) => { index.append(h('div', { class: 'live-empty-quiet label' }, short)); pane.append(emptyState(line, action)); };

// ---------- entries ----------
function drawEntries(index, pane, r, order, compose) {
  if (!A.memories.length) return nothing(index, pane, 'No entries yet.', 'No entries in your memory yet.', { label: 'Write an entry', onclick: compose });
  const entries = A.memories.slice(); // oldest first
  if (order === 'reverse') entries.reverse();
  if (order === 'kind') entries.sort((a, b) => kindHead(a.kind).localeCompare(kindHead(b.kind)) || String(a.date).localeCompare(String(b.date)));
  const newestFirst = order === 'reverse' || order === 'kind';
  const id = A.typeOf(r.arg) === 'memory' ? r.arg : entries[newestFirst ? 0 : entries.length - 1].id;
  let group = null;
  for (const m of entries) {
    const g = order === 'kind' ? kindHead(m.kind) : (m.date || '').slice(0, 4) || 'Undated';
    if (g !== group) { group = g; index.append(h('div', { class: 'yr' }, g)); }
    index.append(h('a', { href: '#human-memory/' + m.id, class: 'mi' + (m.id === id ? ' on' : ''), 'data-id': m.id },
      h('span', { class: 'md label' }, date(m.date).replace(/ \d{4}$/, '')), h('span', { class: 'mt' }, m.title || m.id), h('span', { class: 'mk label' }, kindWord(m))));
  }
  pane.append(entry(A.get(id)));
  return { id, ids: entries.map(m => m.id), href: x => '#human-memory/' + x };
}

function entry(m) {
  const people = (A.meta && A.meta.correspondents) || [], isYou = who => ['you', 'human', 'owner'].includes(who);
  const nameOf = id => (isYou(id) ? 'You' : (people.find(c => c.id === id) || {}).name || agentName(id));
  const received = m.voice === 'correspondent';
  const el = h('article', { class: 'entry' },
    h('div', { class: 'label' }, [kindWord(m), date(m.date), m.place].filter(Boolean).join(' · ')),
    h('h2', { class: 'entry-title' }, m.title || 'Untitled'),
    h('div', { class: 'prov-line label' }, [received ? 'received from ' + (m.with ? nameOf(m.with) : 'a correspondent') : 'yours, verbatim', m.source].filter(Boolean).join(' · ')));
  if (m.turns && m.turns.length) {
    el.append(h('div', { class: 'turns' }, m.turns.map(t => {
      const agent = AGENTS.includes(t.who);
      return h('div', { class: 'turn ' + (agent ? 'mk-agent' : isYou(t.who) ? 'mk-you' : 'mk-correspondent'), 'data-agent': agent ? t.who : null },
        h('div', { class: 'who label' }, nameOf(t.who) + (t.at ? ' · ' + t.at : '') + (agent ? ' · preserved as it was said' : '')), h('p', { html: md(t.text) }));
    })));
  } else {
    const paras = Array.isArray(m.text) ? m.text : String(m.text || '').split(/\n\n+/);
    el.append(h('div', { class: 'entry-text ' + (received ? 'mk-correspondent' : 'mk-you') }, paras.filter(Boolean).map(p => h('p', { html: md(p) }))));
  }
  const linked = new Set(A.backlinks(m.id).map(b => b.from).concat(m.links || []));
  if (linked.size) el.append(h('div', { class: 'appears' }, h('div', { class: 'label' }, 'Where this appears'), [...linked].slice(0, 12).map(linkTo)));
  return el;
}

/** The form for a new entry, in the pane. */
function composer(pane, ctx) {
  const title = h('input', { class: 'live-field', type: 'text', placeholder: 'Title', 'aria-label': 'Entry title' });
  const body = h('textarea', { class: 'live-textarea mk-you', rows: 10, placeholder: 'Write here…', 'aria-label': 'Entry text' });
  const status = h('span', { class: 'label live-status', role: 'status' });
  const save = h('button', { type: 'submit', class: 'live-action' }, 'Save entry');
  const submit = async e => {
    e.preventDefault();
    if (!title.value.trim() && !body.value.trim()) { status.textContent = 'Write something first.'; return; }
    save.disabled = true; status.textContent = 'Saving…';
    try {
      const { entry: made } = await api('POST', '/api/memory', { title: title.value.trim() || 'Untitled', body: body.value.trim() });
      await refresh();
      ctx.go('#human-memory/' + made.id);
    } catch (err) { save.disabled = false; status.textContent = err.message; }
  };
  pane.replaceChildren(h('form', { class: 'entry live-mem-form', onsubmit: submit },
    h('div', { class: 'label' }, 'New entry'), title, body,
    h('div', { class: 'live-form-bar' }, save, h('button', { type: 'button', class: 'live-btn-quiet', onclick: () => redraw({ keepScroll: false }) }, 'Cancel'), status)));
  title.focus();
}

// ---------- your notes in books ----------
function drawNotes(index, pane, r, order) {
  const byWork = {};
  for (const a of A.annotations) { const id = a.workId || (A.get(a.textId) || {}).workId || a.textId; (byWork[id] = byWork[id] || []).push(a); }
  const ids = Object.keys(byWork), title = id => { const w = A.get(id); return (w && (w.short || w.title)) || id; };
  if (!ids.length) {
    const text = defaultText();
    return nothing(index, pane, 'No books noted yet.', 'No marks or notes in books yet.',
      text ? { label: 'Open a book in the Reader', href: '#reader/' + text } : { label: 'Go to the Library', href: '#library' });
  }
  const latest = id => byWork[id].map(a => a.date || '').sort().pop();
  ids.sort(order === 'title' ? (a, b) => title(a).localeCompare(title(b))
    : order === 'chronological' ? (a, b) => latest(b).localeCompare(latest(a))
      : (a, b) => byWork[b].length - byWork[a].length);
  const asked = (r.arg || '').split('/')[1], id = byWork[asked] ? asked : ids[0];
  for (const x of ids) {
    const n = byWork[x].length;
    index.append(h('a', { href: '#human-memory/notes/' + x, class: 'mi' + (x === id ? ' on' : ''), 'data-id': x }, h('span', { class: 'mt' }, title(x)), h('span', { class: 'mk label' }, n + (n === 1 ? ' note' : ' notes'))));
  }
  pane.append(h('article', { class: 'entry' },
    h('div', { class: 'label' }, 'Your notes in'), h('h2', { class: 'entry-title' }, (A.get(id) || {}).title || id),
    byWork[id].map(a => {
      const row = h('div', { class: 'hn', 'data-a': a.id, 'data-id': a.id },
        h('div', { class: 'label' }, [date(a.date), a.kind === 'mark' ? 'marked' : a.kind, a.target && A.label(a.target)].filter(Boolean).join(' · ')),
        a.quote ? h('blockquote', { class: 'mk-book' }, '“' + a.quote + '”') : null,
        a.note ? h('p', { class: 'mk-you', html: md(a.note) }) : null);
      row.append(h('div', { class: 'live-hn-actions' },
        h('a', { class: 'go', href: '#reader/' + (a.textId || a.workId) + '?at=' + a.id }, 'Open the book at this passage →'), noteActions(a, row, redraw)));
      return row;
    })));
  return { id, ids, href: x => '#human-memory/notes/' + x };
}
