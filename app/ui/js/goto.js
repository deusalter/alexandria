/* Go to: find any book, note, memory, discovery or place by name. */
import { showLastAnswer } from './ask.js';
import { A, agentName, api, date } from './archive.js';
import { on } from './bus.js';
import { commands } from './commands.js';
import { h, lead } from './dom.js';
import { PLACES, go, openTarget, parse, placeName, trail } from './router.js';
import { state } from './state.js';
import { store } from './store.js';

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
let index = null, items = [], chosen = 0, input = null, list = null, from = null;
const keyed = x => { x.key = norm(x.label + ' ' + (x.sub || '') + ' ' + x.kind); return x; };
const chapterEntry = t => {
  const w = A.get(t.workId), book = (w && (w.short || w.title)) || '';
  return { kind: 'Text', label: (book ? book + ' · ' : '') + (t.short || t.title), sub: t.title, hash: '#reader/' + t.id };
};

function build() {
  const out = [];
  PLACES.forEach(p => out.push({ kind: 'Place', label: p.name, hash: '#' + p.id }));
  (A.manuscripts || []).forEach(m => {
    out.push({ kind: 'Manuscript', label: m.title, hash: openTarget(m.id) });
    (m.chapters || []).forEach(c => out.push({ kind: m.title, label: c.n + '. ' + c.title, hash: '#studio/' + c.id }));
  });
  (A.works || []).forEach(w => out.push({ kind: 'Book', label: w.title, sub: w.author, hash: '#library/' + w.id }));
  (A.texts || []).forEach(t => out.push(chapterEntry(t)));
  (A.annotations || []).filter(a => a.note).forEach(a => {
    const w = A.get(a.workId);
    out.push({ kind: 'Your note', label: a.note, sub: w ? (w.short || w.title) : '', hash: a.textId ? '#reader/' + a.textId + '?at=' + a.id : '#library/' + a.workId, you: true });
  });
  (A.memories || []).forEach(m => out.push({ kind: 'Notes', label: m.title || lead((m.text || [])[0], 24).lead, sub: date(m.date), hash: '#human-memory/' + m.id, you: true }));
  (A.agents || []).forEach(ag => ['understanding', 'interpretations', 'hypotheses', 'research'].forEach(k => ((ag.memory && ag.memory[k]) || []).forEach(x =>
    out.push({ kind: ag.name, label: x.title || x.claim || x.text || x.statement || x.question || '', hash: '#agent-memory/' + ag.id + '/' + x.id, agent: ag.id }))));
  (A.discoveries || []).forEach(d => out.push({ kind: 'Discovery', label: d.title, sub: agentName(d.agent), hash: '#discovery/' + d.id, agent: d.agent }));
  return out.filter(x => x.label && x.hash).map(keyed);
}
/** When the page was not given every chapter, the server is asked for the ones whose names hold these words. */
let asking = 0;
function askForChapters(words) {
  clearTimeout(asking);
  if (!words || !A.meta.chaptersOnDemand) return;
  asking = setTimeout(async () => {
    const { texts = [] } = await api('GET', '/api/texts?limit=40&q=' + encodeURIComponent(words)).catch(() => ({}));
    if (!index || !goToOpen()) return;
    const have = new Set(index.map(x => x.hash)), more = texts.map(chapterEntry).filter(x => !have.has(x.hash));
    index.push(...more.map(keyed));
    if (more.length && input.value.trim() === words) draw();
  }, 120);
}
function recent() {
  const cur = state.route, seen = new Set(cur ? [cur.hash, placeName(cur)] : []), out = [];
  for (let i = trail.at - 1; i >= 0 && out.length < 6; i--) {
    const e = trail.entries[i]; if (!e || seen.has(e.hash)) continue;
    const label = placeName(parse(e.hash)); seen.add(e.hash);
    if (seen.has(label)) continue; seen.add(label);
    out.push({ kind: 'Recent', label, hash: e.hash, back: trail.at - i });
  }
  return out;
}
function starters() {
  const books = (A.works || []).slice(0, 4).map(w => ({ kind: 'Book', label: w.title, sub: w.author, hash: '#library/' + w.id }));
  return PLACES.map(p => ({ kind: 'Place', label: p.name, hash: '#' + p.id })).concat(books);
}
function draw() {
  const q = input.value.trim();
  list.innerHTML = '';
  if (!q) {
    const la = store.get('lastAnswer', null);
    const rec = recent();
    items = (la ? [{ kind: 'Last answer', label: la.gloss || la.prompt, sub: agentName(la.agent), answer: true, agent: la.agent }] : []).concat(rec.length ? rec : starters());
  } else {
    const words = norm(q).split(/\s+/).filter(Boolean);
    const hits = [];
    const can = commands().filter(c => c.group !== 'Go').map(c => ({ kind: 'Do', label: c.name, key: norm(c.name), run: c.run }));
    for (const x of index.concat(can)) {
      if (!words.every(w => x.key.includes(w))) continue;
      const l = norm(x.label);
      hits.push({ x, score: (l.startsWith(words[0]) ? 0 : l.includes(words[0]) ? 1 : 2) + (x.kind === 'Place' ? -1 : 0) + (x.kind === 'Book' || x.kind === 'Manuscript' ? 0 : 0.5) });
    }
    items = hits.sort((a, b) => a.score - b.score).slice(0, 40).map(item => item.x);
  }
  chosen = Math.min(chosen, Math.max(0, items.length - 1));
  items.forEach((x, i) => list.append(h('li', {
    class: 'go-item' + (i === chosen ? ' on' : ''), role: 'option', 'aria-selected': i === chosen ? 'true' : 'false', 'data-agent': x.agent || null,
    onmousedown: e => { e.preventDefault(); chosen = i; choose(); },
  }, h('span', { class: 'go-kind label' }, x.kind), h('span', { class: 'go-label' + (x.you ? ' mk-you' : '') }, x.label), x.sub ? h('span', { class: 'go-sub label' }, x.sub) : null)));
  if (!items.length && q) list.append(h('li', { class: 'go-none label' }, 'Nothing by that name.'));
  const on = list.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
}
function choose() {
  const x = items[chosen]; if (!x) return;
  goTo(false, true);
  if (x.run) { x.run(); return; }
  if (x.answer) { showLastAnswer(); return; }
  if (x.back) { history.go(-x.back); return; }
  go(x.hash);
}
/** Opens or closes it. keepFocus: leave the focus where the choice puts it. */
export function goTo(show, keepFocus) {
  const g = document.getElementById('goto');
  show = show == null ? g.hidden : show;
  if (show) {
    if (!index) index = build();
    from = document.activeElement;
    g.innerHTML = '';
    input = h('input', { class: 'go-input', type: 'search', placeholder: 'Go to', 'aria-label': 'Go to', autocomplete: 'off', spellcheck: 'false' });
    list = h('ol', { class: 'go-list', role: 'listbox' });
    g.append(input, list);
    g.hidden = false; chosen = 0; draw(); input.focus();
    input.addEventListener('input', () => { chosen = 0; draw(); askForChapters(input.value.trim()); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); chosen = Math.min(items.length - 1, chosen + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); chosen = Math.max(0, chosen - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); goTo(false); }
    });
    return;
  }
  if (g.hidden) return;
  g.hidden = true; g.innerHTML = '';
  if (!keepFocus && from && from.isConnected) try { from.focus({ preventScroll: true }); } catch (e) {}
}

export const goToOpen = () => !document.getElementById('goto').hidden;

// What is in the archive changed: the list is made again when it is next opened.
on('archive:changed', () => { index = null; });
document.addEventListener('mousedown', e => { if (goToOpen() && !e.target.closest('#goto, #to-search')) goTo(false); });
