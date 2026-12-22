// Citations beside the draft. [@key, 12] stands on the page as the chosen style prints it; a style with notes puts them
// in the margin, and the works you cite are listed after the last line. The archive's own engine words all of it.
import { StateEffect, StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, WidgetType } from '../vendor/codemirror/view.js';
import { h } from '../reader/set.js';
import { pattern } from '../reader/book.js';
import { bodyOf, nn, sections } from './text.js';
import { pieces } from './setting.js';

const told = StateEffect.define(), NONE = { note: false, spots: new Map(), works: Decoration.none }, HEAD = { apa: 'References', mla: 'Works Cited' };
const STYLES = { 'chicago-note-bibliography': 'Chicago, notes', 'chicago-author-date': 'Chicago, author and year', mla: 'MLA', apa: 'APA' }, USUAL = 'chicago-note-bibliography';

// What the engine sends is text with a few signs of type in it; nothing else is let through.
export function typed(html) {
  const walk = (node) => [...node.childNodes].flatMap((n) => n.nodeType === 3 ? [n.data] : n.nodeType !== 1 ? [] : /^(I|EM|B|STRONG|SUP|SUB)$/.test(n.tagName) ? [h(n.tagName.toLowerCase(), null, ...walk(n))] : /small-caps/.test(n.getAttribute('style') || '') ? [h('span', { class: 'smcp' }, ...walk(n))] : walk(n));
  return walk(new DOMParser().parseFromString(html || '', 'text/html').body);
}
class Works extends WidgetType {
  constructor(head, list) { super(); this.head = head; this.list = list; this.key = head + list.map((w) => w.html).join('\n'); }
  eq(o) { return o.key === this.key; }
  toDOM() { return h('div', { class: 'ed-works', contenteditable: 'false' }, h('div', { class: 'ed-works-name' }, this.head), this.list.map((w) => h('p', null, ...typed(w.html)))); }
  ignoreEvent() { return false; }
}
// Where each citation is and how it prints. It moves with the words until the engine has answered again.
export const cited = StateField.define({
  create: () => NONE,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(told)) return e.value;
    if (!tr.docChanged || v === NONE) return v; const spots = new Map(); for (const [from, s] of v.spots) spots.set(tr.changes.mapPos(from, 1), s); return { ...v, spots, works: v.works.map(tr.changes) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.works),
});
/** How the citation written at a place prints: { text, html, note, missing }, or null while nobody knows. */
export function printed(state, from, text) { const s = state.field(cited, false)?.spots.get(from); return s && s.was === text ? s : null; }
/** Whether citations stand in notes, and so are counted with the footnotes. */
export const inNotes = (state) => !!state.field(cited, false)?.note;

// o: { view, id, api, style() }
export function makeCitations(o) {
  const { view } = o; let wait = 0, asked = 0, last = null, dead = false;
  async function ask() {
    clearTimeout(wait); const st = view.state, texts = {}, from = {}; for (const s of sections(st)) if (s.kind === 'chapter') { const t = bodyOf(st, s); if (/@[\p{L}\p{N}_]/u.test(t)) { texts[nn(s.n)] = t; from[nn(s.n)] = s.body; } }
    const style = o.style() || USUAL, now = JSON.stringify([style, from, texts]); if (now === last) return; last = now; const mine = ++asked;
    if (!Object.keys(texts).length) { if (st.field(cited) !== NONE) view.dispatch({ effects: told.of(NONE) }); return; }
    let r; try { r = await o.api('POST', `/api/manuscripts/${encodeURIComponent(o.id)}/citations`, { texts, style }); } catch { if (mine === asked) last = null; return; }   // they stay as they are written
    if (dead || mine !== asked) return; if (view.state.doc !== st.doc) { last = null; return later(); }
    const spots = new Map(); for (const [n, list] of Object.entries(r.chapters)) if (n in from) for (const c of list) spots.set(from[n] + c.from, { was: texts[n].slice(c.from, c.to), text: c.text, note: c.noteNumber != null, html: c.noteHtml || '', missing: !!c.missing });
    const works = r.works.length ? Decoration.set([Decoration.widget({ widget: new Works(HEAD[r.style] || 'Bibliography', r.works), block: true, side: 1 }).range(st.doc.length)]) : Decoration.none;
    view.dispatch({ effects: told.of({ note: r.styleClass === 'note', spots, works }) });
  }
  const later = () => { clearTimeout(wait); wait = setTimeout(ask, 350); };
  ask(); return { ask, later, destroy() { dead = true; clearTimeout(wait); } };
}

const PAGE = /^(.*?)[\s,]+((?:(?:pp?|ch|vol|bk|§)\.?\s*)?\d[\d\p{L}.:]*(?:\s*[-–]\s*\d[\d\p{L}.:]*)?)$/u;
const who = (s) => [s.author, s.year].filter(Boolean).join(', ');
// Choosing what to cite: your sources and your books. A number after the words is the page.
// o: { host, view, A, api, width(), spot(), back(spot), say(text), style(), setStyle(id), onClose(from) }
export function makeCite(o) {
  const { view } = o, st = () => view.state; let open = false, all = [], rows = [], on = 0, from = null, was = null, at = null, page = '', busy = false;
  const field = h('input', { type: 'text', class: 'pp-find', 'aria-label': 'Title or author, and a page', placeholder: 'Title or author, page', autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cite-list', oninput: () => { on = 0; if (field.value.endsWith(']')) return byHand(); draw(); } });
  const list = h('div', { class: 'pp-list', id: 'cite-list', role: 'listbox', tabindex: '-1' }), style = h('select', { class: 'cite-style', 'aria-label': 'Style', onchange: () => o.setStyle(style.value) });
  const el = h('aside', { class: 'page-panel even desk-panel', 'aria-label': 'Cite', hidden: true }, h('div', { class: 'pp-top' }, field), list, h('div', { class: 'pp-foot' }, style)); o.host.append(el);

  // Every word must be somewhere in its title or its author.
  const look = (q) => { const words = q.trim().split(/\s+/).filter(Boolean).map(pattern); return all.filter((s) => words.every((re) => (re.lastIndex = 0, re.test(`${s.title} ${s.author || ''} ${s.key || ''}`)))); };
  function draw() {
    const q = field.value.trim(); let found = look(q); page = ''; if (!found.length) { const m = PAGE.exec(q); if (m) { found = look(m[1]); page = m[2]; } }
    rows = found.slice(0, 200); list.replaceChildren(...rows.map((s, i) => h('div', { class: 'pp-row chapter cite', role: 'option', id: 'ct-' + i, 'aria-selected': 'false', onclick: () => take(s) }, h('span', { class: 'pp-t' }, s.title, who(s) ? h('span', { class: 'pp-what' }, who(s)) : null), page ? h('span', { class: 'pp-w' }, page) : null))); choose(0);
    if (!rows.length) list.append(h('p', { class: 'pp-none' }, q ? 'Not among your sources' : 'No sources yet'));
  }
  function choose(i) { rows.length ? field.setAttribute('aria-activedescendant', 'ct-' + (on = Math.max(0, Math.min(rows.length - 1, i)))) : field.removeAttribute('aria-activedescendant'); [...list.children].forEach((r, k) => r.setAttribute('aria-selected', String(k === on))); list.children[on]?.scrollIntoView({ block: 'nearest' }); }
  async function load() {
    const books = (o.A.works || []).map((w) => ({ workId: w.id, title: w.title, author: w.author || '', year: w.year || '' })); all = books; draw();
    let mine = [], styles = []; try { [mine, styles] = await Promise.all([o.api('GET', '/api/sources'), o.api('GET', '/api/styles')]); } catch { /* your books are still here */ } if (!open) return;
    const used = new Set(), text = st().doc.toString(); for (const s of mine) if (text.includes('@' + s.key)) used.add(s.key); const have = new Set(mine.map((s) => s.workId).filter(Boolean));
    all = [...mine.filter((s) => used.has(s.key)), ...mine.filter((s) => !used.has(s.key)), ...books.filter((b) => !have.has(b.workId))]; const k = on; draw(); choose(k);
    const now = o.style() || USUAL; style.replaceChildren(...styles.map((s) => h('option', { value: s.id }, STYLES[s.id] || s.name))); if (styles.some((s) => s.id === now)) style.value = now; style.hidden = !styles.length;
  }
  async function take(s) { if (busy) return; busy = true; const p = page, key = s.key || await keyOf(o.api, s.workId).catch((e) => { o.say('It could not be cited. ' + e.message); return null; }); busy = false; if (!key || !open) return; const to = at; was = null; close(true); put(view, to, key, p); }
  // Written out by hand to its last bracket, it is what you wrote.
  function byHand() { const words = field.value.slice(0, -1).trim().replace(/^@/, ''), to = at; if (!words) return; was = null; close(true); put(view, to, ...(/^(\S+?),\s*(.*)$/.exec(words)?.slice(1) || [words])); }
  el.addEventListener('keydown', (e) => {
    const d = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key], done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Escape') { done(); const w = was; was = null; close(); if (w) o.back(w); } else if (e.target === style) return; else if (d) { done(); choose(on + d); } else if (e.key === 'Enter' && rows[on]) { done(); take(rows[on]); }
  });
  function show(by) { from = by || null; was = o.spot(); const r = st().selection.main; at = { from: st().sliceDoc(r.to - 2, r.to) === '[@' ? r.to - 2 : r.to, to: r.to }; open = true; el.hidden = false; el.style.width = o.width() + 'px'; field.value = ''; on = 0; load(); field.focus({ preventScroll: true }); }
  function close(quiet) { if (!open) return; open = false; el.hidden = true; o.onClose(quiet ? null : from); }
  return { el, show, close, resize() { if (open) el.style.width = o.width() + 'px'; }, get open() { return open; }, destroy() { el.remove(); } };
}
/** The key of a book in the Library, among your sources from now on. */
export const keyOf = async (api, work) => (await api('POST', `/api/works/${encodeURIComponent(work)}/source`)).source.id;
/** Writes a citation at a place, or adds to the one that stands there. */
export function put(view, { from, to }, key, page) {
  const st = view.state, line = st.doc.lineAt(from), here = pieces(line.text, line.from).find((p) => p.kind === 'cite' && p.from < from && p.to >= from), words = '@' + key + (page ? ', ' + page : '');
  const a = here ? here.to - 1 : from, insert = here ? '; ' + words : (from > line.from && /[\p{L}\p{N},;:.!?’”"')\]]/u.test(st.sliceDoc(from - 1, from)) ? ' ' : '') + `[${words}]`, end = a + insert.length + (here ? 1 : 0);
  view.dispatch({ changes: { from: a, to: here ? a : to, insert }, selection: { anchor: end }, userEvent: 'input.cite', scrollIntoView: true }); view.focus();
}
