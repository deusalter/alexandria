// Finding words in the whole manuscript, and changing them. Every change is shown in its line before it is made, any of
// them can be left out, and one undo takes all of them back.
import { StateEffect, StateField, RangeSetBuilder } from '../vendor/codemirror/state.js';
import { Decoration, EditorView } from '../vendor/codemirror/view.js';
import { isMac, keyLabel } from '../js/commands.js';
import { calm, closeButton, registerOverlay } from '../js/overlay.js';
import { h } from '../reader/set.js';
import { pattern } from '../reader/book.js';
import { again, indexAt, onset, places, section, sections } from './text.js';
import { footnotes } from './sides.js';
import { hiddenIn, pictureIn } from './picture.js';
import { pieces, shown, unseen } from './setting.js';
import { lay, mark as only } from './rows.js';

const brief = (t) => (t.length > 180 ? t.slice(0, 180).replace(/\s\S*$/, '') + ' …' : t), MOST = 400, HIT = Decoration.mark({ class: 'ed-hit' }), HERE = Decoration.mark({ class: 'ed-hit here' }), tell = StateEffect.define();
// The found words, marked in the text while the panel is open.
export const hits = StateField.define({
  create: () => Decoration.none,
  update(v, tr) { if (!tr.effects.some((e) => e.is(tell))) return v.map(tr.changes); for (const e of tr.effects) if (e.is(tell)) { const b = new RangeSetBuilder(); for (const x of e.value.list) b.add(x.from, x.to, x === e.value.here ? HERE : HIT); v = b.finish(); } return v; },
  provide: (f) => EditorView.decorations.from(f),
});
const escape = (q) => new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/\s+/g, '\\s+').replace(/['’‘]/g, "['’‘]").replace(/["“”]/g, '["“”]'), 'gu'), WORD = /[\p{L}\p{N}_]/u;
// The replacement as this place needs it: a capital where the old word had one.
export function suited(old, now, exact) {
  if (exact || !now) return now; const letters = old.replace(/[^\p{L}]/gu, ''); if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return now.toUpperCase();
  const c = old[0]; return c !== c.toLowerCase() && now[0] === now[0].toLowerCase() ? now[0].toUpperCase() + now.slice(1) : now;
}
// The words as they read, without the brackets of links and what stands in them unread; at: where each of them is.
function asRead(text) {
  const cut = []; let line = 0; for (const t of text.split('\n')) { if (t.includes('[')) for (const p of pieces(t)) if (p.kind === 'link') cut.push([line + p.from, line + p.from + p.a], [line + p.to - p.b, line + p.to]); line += t.length + 1; }
  if (!cut.length) return null; let out = '', from = 0; const at = [];
  for (const [a, b] of [...cut.sort((x, y) => x[0] - y[0]), [text.length, text.length]]) { for (let i = from; i < a; i++) at.push(i); out += text.slice(from, a); from = Math.max(from, b); }
  return { out, at };
}
const NOTE = /<!--(?! ax-)\s*([\s\S]*?)\s*-->/g;   // a note to yourself, and its words
// q, { exact, whole, notes } -> every place, in order of reading. over: it is there as you read it, with the signs of a link between, so it is found and shown but not replaced. notes: only in your notes to yourself, and without a word every one of them.
export function search(state, q, o = {}) {
  const re = o.exact ? q.trim() && escape(q) : pattern(q), out = []; if (!re && !o.notes) return out;
  const parts = (s) => { if (s.kind !== 'chapter') return []; const l = again(state, s); return l ? [[s.body, l.from], [onset(state, s), s.end]] : [[s.body, s.end]]; };   // not the name said once more below itself: nobody sees it
  for (const s of sections(state)) for (const [a, b] of [[s.name, s.head], ...parts(s)]) {
    if (b <= a) continue; const text = state.doc.sliceString(a, b, '\n'), its = o.notes ? [...text.matchAll(NOTE)].filter((m) => m[1]).map((m) => { const at = m.index + m[0].indexOf(m[1], 4); return [at, at + m[1].length]; }) : null;
    if (its && !re) { for (const [x, y] of its) out.push({ from: a + x, to: a + y, i: s.i, n: s.n, kind: s.kind, name: a === s.name, was: text.slice(x, y), note: true }); continue; } if (its && !its.length) continue;
    const marks = hiddenIn(text).concat(text.includes('<!--') ? [...text.matchAll(/<!--( ax-)?[\s\S]*?-->/g)].flatMap((m) => { const x = m.index, y = x + m[0].length; return m[1] ? [[x, y]] : [[x, x + 4], [y - 3, y]]; }) : []), read = its ? null : asRead(text), here = [];
    for (const r of read ? [null, read] : [null]) {
      const t = r ? r.out : text; re.lastIndex = 0;
      for (let m; (m = re.exec(t));) {
        const e = m.index + m[0].length; if (!m[0].length) { re.lastIndex++; continue; } const x = r ? r.at[m.index] : m.index, y = r ? r.at[e - 1] + 1 : e;
        if ((r && y - x === m[0].length) || marks.some(([p, q]) => x < q && y > p) || (its && !its.some(([p, q]) => x >= p && y <= q))) continue;
        if (o.whole && ((m.index && WORD.test(t[m.index - 1]) && WORD.test(m[0][0])) || (e < t.length && WORD.test(t[e]) && WORD.test(m[0].at(-1))))) continue;
        here.push({ from: a + x, to: a + y, i: s.i, n: s.n, kind: s.kind, name: a === s.name, was: m[0], ...(r && { over: true }) });
      }
    }
    out.push(...here.sort((p, q) => p.from - q.from));
  }
  return out;
}

const tidy = (t) => t.replace(/\s*\n\s*/g, ' '), bare = (t) => tidy(t.replace(/<!-- ax-[^\n]*?-->|<!--\s?|\s?-->/g, ''));   // what is left of a note over several lines
// state, a place found -> the words before and after it, as the page shows them. Each line is read once, as long as the
// text stays. In a note to yourself its own words are the line.
export function inLines() {
  let doc = null, read = new Map();
  const line = (state, pos) => {
    if (doc !== state.doc) { doc = state.doc; read = new Map(); } const l = doc.lineAt(pos); let it = read.get(l.from);
    if (!it) { const by = state.field(places).find((e) => e.pos === l.from)?.len || 0, p = pictureIn(l.text), rest = l.text.slice(by); it = { from: l.from, text: l.text, a: p?.a || by, b: p ? p.b : l.text.length, off: unseen(rest, !!by).map(([a, b]) => [a + by, b + by]), notes: pieces(rest, by).filter((x) => x.kind === 'note') }; read.set(l.from, it); }
    const note = it.notes.find((x) => pos >= l.from + x.from && pos < l.from + x.to); if (!note) return it;
    const [, sign, words] = /^(<!--\s*)([\s\S]*?)\s*-->$/.exec(it.text.slice(note.from, note.to)), a = note.from + sign.length; return { ...it, a, b: a + words.length, off: unseen(words, true).map(([x, y]) => [x + a, y + a]) };
  };
  return (state, x) => {
    const one = line(state, x.from), last = line(state, Math.max(x.from, x.to - 1)), start = one.from + one.a, stop = last.from + last.b, a = Math.max(start, x.from - 42), b = Math.min(stop, x.to + 64);
    let before = shown(one.text, one.off, a - one.from, x.from - one.from), after = shown(last.text, last.off, x.to - last.from, b - last.from);
    if (a > start) before = '… ' + before.slice(before.indexOf(' ') + 1); if (b < stop) after = (after.lastIndexOf(' ') > 0 ? after.slice(0, after.lastIndexOf(' ')) : after) + ' …'; return [bare(before), bare(after)];
  };
}

// o: { host, view, draft, width(), go(pos), back(spot), spot(), nameOf(section), num(n), say(text, act), undo(), onClose(from) }
export function makeFind(o) {
  const { view } = o, st = () => view.state; let open = false, replacing = false, found = [], rows = [], around = inLines(), on = -1, from = null, was = null, wait = 0, due = '', moved = false, exact = false, whole = false, notes = false; const left = new Set();
  const input = (name, more) => h('input', { type: 'text', class: 'pp-find', 'aria-label': name, placeholder: name, autocomplete: 'off', spellcheck: 'false', ...more });
  const field = input('Find', { role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'find-list' }), into = input('Replace with', { 'aria-controls': 'find-list' }), count = h('span', { role: 'status' }), where = h('span', { 'aria-hidden': 'true' });   // a row is read as you come to it, so its number is only for the eye
  const flip = (word, name, get, set) => { const b = h('button', { type: 'button', 'aria-pressed': 'false', title: name, onclick: () => { set(!get()); b.setAttribute('aria-pressed', String(get())); look(); field.focus(); } }, word); return b; };
  const mine = flip('Notes', 'Only your notes in the margin', () => notes, (v) => { notes = v; });
  const kinds = h('div', { class: 'pp-tabs pp-kinds' }, flip('Exactly', 'As typed: capitals and accents too', () => exact, (v) => { exact = v; }), flip('Whole words', 'Not inside longer words', () => whole, (v) => { whole = v; }), mine, h('button', { type: 'button', class: 'pp-swap', title: keyLabel(isMac ? 'Ctrl Alt R' : 'Ctrl H'), onclick: () => swap() }, 'Replace'));
  const list = h('div', { class: 'pp-list', id: 'find-list', role: 'listbox', tabindex: '-1', 'aria-label': 'Found' }), all = h('button', { type: 'button', class: 'pp-do', onclick: () => make() }), act = h('div', { class: 'pp-foot', hidden: true }, all), far = h('button', { type: 'button', class: 'pp-far', hidden: true, onclick: () => { const q = field.value.trim(); if (was) o.back(was); was = null; close(true); o.everywhere(q); } }, 'Search everywhere'), second = h('div', { class: 'pp-top pp-second', hidden: true }, into);
  const closeBtn = closeButton(() => { was = null; close(true); }, { label: 'Close' });
  const el = calm(h('aside', { class: 'page-panel even desk-panel pp-searching', 'aria-label': 'Find', tabindex: '-1', hidden: true }, h('div', { class: 'pp-top' }, field, h('span', { class: 'pp-count' }, where, count)), second, kinds, far, list, act, closeBtn), { from: 'left' }); o.host.append(el);

  let every = []; const sift = () => (found = replacing ? every.filter((x) => !x.over) : every);
  const mark = () => view.dispatch({ effects: tell.of({ list: open ? found : [], here: rows[on]?.x }) });
  // due: a look that waits until you stop typing. A key that goes to what is found does not wait for it: Enter straight after the last letter goes to the whole word.
  const soon = (what, ms) => { due = due === 'all' ? due : what; clearTimeout(wait); wait = setTimeout(caughtUp, ms); }, caughtUp = () => { if (due) look(due === 'same'); };
  function look(keep) { clearTimeout(wait); due = ''; every = open ? search(st(), field.value, { exact, whole, notes }) : []; sift(); if (!keep) { left.clear(); moved = false; } draw(); if (rows.length && (!keep || on < 0)) { const { from: at, to } = was?.sel.main || { from: 0, to: 0 }, i = rows.findIndex((r) => r.x.from >= at); choose(i < 0 ? 0 : i, 'center'); if (to > at && rows[on].x.from === at && rows[on].x.to === to) moved = true; } mark(); }   // a word you had chosen is where you are already
  function draw() {
    const out = []; rows = []; let last = -1; const shown = found.slice(0, MOST);
    for (const x of shown) {
      if (x.i !== last) { last = x.i; const s = section(st(), x.i); out.push(h('div', { class: 'pp-head', role: 'presentation' }, s ? o.nameOf(s) : '')); }
      const [a, b] = x.note ? ['', ''] : around(st(), x), key = x.from, off = left.has(key), now = replacing && !x.note ? suited(x.was, into.value, exact) : null, r = { x, key };
      r.el = h('div', { class: 'pp-row words' + (off ? ' off' : ''), role: 'option', id: 'fd-' + rows.length, 'aria-selected': 'false', 'aria-label': now == null || !into.value || off ? null : `${tidy(x.was)} becomes ${now}: ${a}${tidy(x.was)}${b}`, 'aria-checked': replacing && !x.note ? String(!off) : null }, h('span', { class: 'pp-line' }, a, replacing && into.value && !off && !x.note ? [h('s', null, tidy(x.was)), now ? h('b', null, now) : null] : x.note ? brief(tidy(x.was)) : h('b', null, tidy(x.was)), b), replacing && !x.note ? h('button', { type: 'button', tabindex: '-1', class: 'pp-leave', onmousedown: (e) => e.preventDefault(), onclick: (e) => { e.stopPropagation(); leave(rows.indexOf(e.currentTarget.closest('.pp-row')._r)); if (!el.contains(document.activeElement)) into.focus({ preventScroll: true }); } }, off ? 'Change' : 'Leave') : null); r.el._r = r; rows.push(r); out.push(r.el);
    }
    if (found.length > MOST) out.push(h('p', { class: 'pp-none', role: 'presentation' }, `and ${o.num(found.length - MOST)} more`));
    lay(list, out); if (on >= rows.length) on = rows.length - 1; if (!rows.length) where.textContent = ''; if (on >= 0) choose(on, null); const q = field.value.trim(); far.hidden = !q || found.length > 0 || !o.everywhere; const many = found.length ? o.num(found.length) : q ? 'Not in it' : notes ? 'None' : ''; if (count.firstChild?.data !== (many || undefined)) count.replaceChildren(many, ...(found.length ? [h('span', { class: 'sr-only' }, ' found')] : [])); act.hidden = !replacing || !q || !found.length; all.textContent = `${into.value ? 'Replace' : 'Take out'} ${o.num(found.length - left.size)}`; all.disabled = found.length === left.size;
  }
  function choose(i, how = 'nearest') { if (!rows.length) { on = -1; return; } i = Math.max(0, Math.min(rows.length - 1, i)); on = i; only(rows, on); where.textContent = o.num(on + 1) + ' of '; const r = rows[on].el; field.setAttribute('aria-activedescendant', r.id); if (how) r.scrollIntoView({ block: how }); }
  const behind = (x) => x.to + st().sliceDoc(x.to, x.to + 200).indexOf('-->') + 3;
  // Words in a footnote stand in the margin: the page goes to where its number is.
  function see(x, stay, jumpFrom = null) { let { from, to } = x; if (x.note) from = to = behind(x); /* you stand behind a note, never on it: what you typed then would take its place */ const s = section(st(), indexAt(st(), from)); if (s?.kind === 'chapter' && from >= s.body) for (const [id, d] of footnotes(st(), s).defs) if (from >= d.from && from <= d.to) { const at = st().sliceDoc(s.body, s.end).indexOf(`[^${id}]`); if (at >= 0) { from = s.body + at; to = from; } } o.go(from, { to, focus: !!stay, y: stay ? undefined : view.scrollDOM.clientHeight * .34, jumpFrom }); }
  // The second field points at a change only while you go through them: not at each letter you write in it.
  const step = (i) => { choose(i); moved = true; if (rows[on]) into.setAttribute('aria-activedescendant', rows[on].el.id); clearTimeout(wait); wait = setTimeout(() => { if (open && rows[on]) { see(rows[on].x); mark(); } }, 70); };
  function leave(i) { const r = rows[i]; if (!r) return; left.has(r.key) ? left.delete(r.key) : left.add(r.key); on = i; draw(); into.setAttribute('aria-activedescendant', rows[on].el.id); }
  function make() {
    caughtUp(); const chosen = found.filter((x) => !x.note && !left.has(x.from)); if (!chosen.length) return; const n = chosen.length; view.dispatch({ changes: chosen.map((x) => ({ from: x.from, to: x.to, insert: suited(x.was, into.value, exact) })), effects: tell.of({ list: [] }), userEvent: 'input.replace' });   // the marks go first: to carry each of many thousand over as many changes would take many seconds
    was = null; close(); o.say(`${into.value ? 'Replaced' : 'Took out'} ${o.num(n)}.`, { word: 'Undo', fn: () => { o.undo(); view.focus(); } });
  }
  // With the list open the keys go through it, round and round; without it, from where you are.
  function next(d) { caughtUp(); if (open && rows.length) { step(moved || d < 0 ? (on + d + rows.length) % rows.length : Math.max(0, on)); return true; } const l = search(st(), field.value, { exact, whole, notes }), r = st().selection.main; if (!l.length) return false; const x = d > 0 ? l.find((y) => y.from >= r.to && y.from > r.from) || l[0] : l.findLast((y) => (y.note ? behind(y) < r.from : y.to <= r.from)) || l.at(-1); see(x, true); return true; }

  field.addEventListener('input', () => soon('all', 60)); into.addEventListener('input', () => { into.removeAttribute('aria-activedescendant'); draw(); });
  let openedAt = null;
  // A press goes there, and the list stays, as in Contents. Pressed twice, it goes there and closes.
  list.addEventListener('click', (e) => { const r = e.target.closest('.pp-row')?._r; if (!r || !open) return; choose(rows.indexOf(r)); moved = true; if (!replacing) was = null; if (!replacing && e.detail === 2) { const f = openedAt; close(true); see(r.x, true, f); } else { see(r.x); mark(); field.focus(); } });
  el.addEventListener('keydown', (e) => {
    const k = e.key, d = (!e.ctrlKey && !e.metaKey && !e.altKey) ? { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[k] : 0, done = () => { e.preventDefault(); e.stopPropagation(); };
    if (d || k === 'Enter') caughtUp(); if (d) { done(); step(moved || d !== 1 ? on + d : Math.max(0, on)); } else if (k === 'Escape') { done(); if (was) o.back(was); was = null; close(); }
    else if (k === 'Enter' && (e.ctrlKey || e.metaKey) && replacing) { done(); make(); } else if (k === 'Enter' && !e.target.closest('button')) { done(); if (e.target === field && replacing && !into.value) { into.focus(); return; } const x = rows[on]?.x; if (x) { const f = openedAt; was = null; close(true); see(x, true, f); } }
    else if (k === 'Delete' && replacing && e.target !== field && e.target !== into) { done(); leave(on); } else if (e.altKey && k === 'Delete') { done(); leave(on); }
  });

  function swap() { replacing = !replacing; second.hidden = !replacing; kinds.querySelector('.pp-swap').hidden = replacing; sift(); draw(); (replacing && field.value ? into : field).focus(); }
  function shut(quiet) { if (!open) return; open = false; due = ''; clearTimeout(wait); el.hidden = true; found = []; mark(); o.onClose(quiet ? null : from); }
  const reg = registerOverlay({ el, group: 'panel', dismissOutside: false, handleFocus: false, isOpen: () => open, onClose: ({ restoreFocus }) => shut(restoreFocus === false) });
  function show(by, how) {
    if (notes) { notes = false; mine.setAttribute('aria-pressed', 'false'); }
    from = by || null; was = o.spot(); openedAt = st().selection.main.head; open = true; moved = false; el.hidden = false; el.style.width = o.width() + 'px'; reg.open({ from }); if ((how === 'replace') !== replacing) swap(); const r = st().selection.main, t = st().sliceDoc(r.from, r.to); if (t.trim() && t.length < 80 && !/[\n\uE000]/.test(t)) field.value = t; look(); field.focus({ preventScroll: true }); field.select();
  }
  function close(quiet) { if (!open) return; if (quiet) was = null; if (!reg.close({ reason: 'program', restoreFocus: !quiet })) shut(quiet); }
  const later = () => { if (open) soon('same', 160); };
  return { el, show, close, later, next, swap, focus: () => { field.focus(); field.select(); }, resize() { if (open) el.style.width = o.width() + 'px'; }, get open() { return open; }, destroy() { reg.destroy(); clearTimeout(wait); el.remove(); } };
}
