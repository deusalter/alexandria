// Finding words in the whole manuscript, and changing them. Every change is shown in its line before it is made, any of
// them can be left out, and one undo takes all of them back.
import { StateEffect, StateField, RangeSetBuilder } from '../vendor/codemirror/state.js';
import { Decoration, EditorView } from '../vendor/codemirror/view.js';
import { keyLabel } from '../js/commands.js';
import { h } from '../reader/set.js';
import { pattern } from '../reader/book.js';
import { indexAt, section, sections } from './text.js';
import { footnotes } from './sides.js';
import { hiddenIn, pictureIn } from './picture.js';
import { asShown, signsOf } from './setting.js';
import { lay, mark as only } from './rows.js';

const MOST = 400, FAR = 400, HIT = Decoration.mark({ class: 'ed-hit' }), HERE = Decoration.mark({ class: 'ed-hit here' }), tell = StateEffect.define();
// The found words, marked in the text while the panel is open.
export const hits = StateField.define({
  create: () => Decoration.none,
  update(v, tr) { v = v.map(tr.changes); for (const e of tr.effects) if (e.is(tell)) { const b = new RangeSetBuilder(); for (const x of e.value.list) b.add(x.from, x.to, x === e.value.here ? HERE : HIT); v = b.finish(); } return v; },
  provide: (f) => EditorView.decorations.from(f),
});
const escape = (q) => new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/\s+/g, '\\s+').replace(/['’‘]/g, "['’‘]").replace(/["“”]/g, '["“”]'), 'gu'), WORD = /[\p{L}\p{N}_]/u;
// The replacement as this place needs it: a capital where the old word had one.
export function suited(old, now, exact) {
  if (exact || !now) return now; const letters = old.replace(/[^\p{L}]/gu, ''); if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return now.toUpperCase();
  const c = old[0]; return c !== c.toLowerCase() && now[0] === now[0].toLowerCase() ? now[0].toUpperCase() + now.slice(1) : now;
}
// q, { exact, whole } -> every place, in order of reading.
export function search(state, q, o = {}) {
  const re = o.exact ? q.trim() && escape(q) : pattern(q), out = []; if (!re) return out;
  for (const s of sections(state)) for (const [a, b] of s.kind === 'chapter' ? [[s.name, s.head], [s.body, s.end]] : [[s.name, s.head]]) {
    if (b <= a) continue; const text = state.doc.sliceString(a, b, '\n'), marks = hiddenIn(text).concat(text.includes('<!--') ? [...text.matchAll(/<!--( ax-)?[\s\S]*?-->/g)].flatMap((m) => { const x = m.index, y = x + m[0].length; return m[1] ? [[x, y]] : [[x, x + 4], [y - 3, y]]; }) : []); re.lastIndex = 0;
    for (let m; (m = re.exec(text));) { const e = m.index + m[0].length; if (!m[0].length) { re.lastIndex++; continue; } if (marks.some(([x, y]) => m.index < y && e > x)) continue; if (o.whole && ((m.index && WORD.test(text[m.index - 1]) && WORD.test(m[0][0])) || (e < text.length && WORD.test(text[e]) && WORD.test(m[0].at(-1))))) continue; out.push({ from: a + m.index, to: a + e, i: s.i, n: s.n, kind: s.kind, name: a === s.name, was: m[0] }); }
  }
  return out;
}

// o: { host, view, draft, width(), go(pos), back(spot), spot(), nameOf(section), num(n), say(text, act), undo(), onClose(from) }
export function makeFind(o) {
  const { view } = o, st = () => view.state; let open = false, replacing = false, found = [], rows = [], on = -1, from = null, was = null, wait = 0, moved = false, exact = false, whole = false; const left = new Set();
  const input = (name, more) => h('input', { type: 'text', class: 'pp-find', 'aria-label': name, placeholder: name, autocomplete: 'off', spellcheck: 'false', ...more });
  const field = input('Find', { role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'find-list' }), into = input('Replace with', { 'aria-controls': 'find-list' }), count = h('span', { class: 'pp-count', role: 'status' });
  const flip = (word, name, get, set) => { const b = h('button', { type: 'button', 'aria-pressed': 'false', title: name, onclick: () => { set(!get()); b.setAttribute('aria-pressed', String(get())); look(); field.focus(); } }, word); return b; };
  const kinds = h('div', { class: 'pp-tabs pp-kinds' }, flip('Exactly', 'As typed: capitals and accents too', () => exact, (v) => { exact = v; }), flip('Whole words', 'Not inside longer words', () => whole, (v) => { whole = v; }), h('button', { type: 'button', class: 'pp-swap', title: keyLabel('Ctrl H'), onclick: () => swap() }, 'Replace'));
  const list = h('div', { class: 'pp-list', id: 'find-list', role: 'listbox', tabindex: '-1', 'aria-label': 'Found' }), all = h('button', { type: 'button', class: 'pp-do', onclick: () => make() }), act = h('div', { class: 'pp-foot', hidden: true }, all), second = h('div', { class: 'pp-top pp-second', hidden: true }, into);
  const el = h('aside', { class: 'page-panel even desk-panel', 'aria-label': 'Find', tabindex: '-1', hidden: true }, h('div', { class: 'pp-top' }, field, count), second, kinds, list, act); o.host.append(el);

  const mark = () => view.dispatch({ effects: tell.of({ list: open ? found : [], here: rows[on]?.x }) });
  function look(keep) { clearTimeout(wait); found = open ? search(st(), field.value, { exact, whole }) : []; if (!keep) left.clear(); draw(); if (!keep && rows.length) { const at = was ? was.sel.main.head : 0, i = rows.findIndex((r) => r.x.from >= at); choose(i < 0 ? 0 : i, 'center'); } mark(); }
  const tidy = (t) => t.replace(/\s*\n\s*/g, ' '), bare = (t) => tidy(t.replace(/<!-- ax-[^\n]*?-->|<!--\s?|\s?-->|\[\^[^\]\s]+\]:?/g, ''));   // without the signs of a note
  // The words before and after a found one, as the page shows them. The words of a note stand alone, as in the margin, and
  // who looks for a sign sees the signs. signs: those of each line, worked out once however many places it has.
  function around(x, signs) {
    const { doc } = st(), of = (text) => signs.get(text) || signs.set(text, signsOf(text)).get(text); let one = doc.lineAt(x.from), last = doc.lineAt(x.to), a = pictureIn(one.text)?.a || 0, b = pictureIn(last.text)?.b ?? last.text.length;
    let inside = one.from === last.from && of(one.text).find((s) => s.mark && s.from <= x.from - one.from && s.to >= x.to - one.from)?.mark; if (inside?.kind === 'note') { const text = one.text.slice(inside.from + 4, inside.to - 3); one = last = { from: one.from + inside.from + 4, text }; a = 0; b = text.length; inside = null; }
    const seen = (line) => { const all = of(line.text), from = x.from - line.from, to = x.to - line.from; return !all.some((s) => s.from < to && s.to > from) ? all : inside ? all.filter((s) => s.mark !== inside) : []; }, words = (line, from, to) => bare(asShown(line.text, seen(line), from, to));
    const i = x.from - one.from, j = x.to - last.from; let before = words(one, Math.max(a, i - FAR), i).replace(/^.*[\uE000-\uE0FF]/, ''), after = words(last, j, Math.min(b, j + FAR));
    if (before.length > 42 || i - FAR > a) { const t = before.slice(-42); before = '…\u00A0' + t.slice(t.indexOf(' ') + 1); } if (after.length > 64 || j + FAR < b) { const t = after.slice(0, 64), n = t.lastIndexOf(' '); after = (n > 0 ? t.slice(0, n) : t) + '\u00A0…'; }   // the dots never stand alone on a line
    return [before.trimStart(), after.trimEnd()];
  }
  function draw() {
    const out = [], signs = new Map(); rows = []; let last = -1; const shown = found.slice(0, MOST);
    for (const x of shown) {
      if (x.i !== last) { last = x.i; const s = section(st(), x.i); out.push(h('div', { class: 'pp-head', role: 'presentation' }, s ? o.nameOf(s) : '')); }
      const [a, b] = around(x, signs), key = x.from, off = left.has(key), now = replacing ? suited(x.was, into.value, exact) : null, r = { x, key };
      r.el = h('div', { class: 'pp-row words' + (off ? ' off' : ''), role: 'option', id: 'fd-' + rows.length, 'aria-selected': 'false', 'aria-label': now == null || !into.value ? null : `${tidy(x.was)} becomes ${now}: ${a}${tidy(x.was)}${b}`, 'aria-checked': replacing ? String(!off) : null }, h('span', { class: 'pp-line' }, a, replacing && into.value && !off ? [h('s', null, tidy(x.was)), now ? h('b', null, now) : null] : h('b', null, tidy(x.was)), b), replacing ? h('button', { type: 'button', tabindex: '-1', class: 'pp-leave', onmousedown: (e) => e.preventDefault(), onclick: (e) => { e.stopPropagation(); leave(rows.indexOf(e.currentTarget.closest('.pp-row')._r)); if (!el.contains(document.activeElement)) into.focus({ preventScroll: true }); } }, off ? 'Change' : 'Leave') : null); r.el._r = r; rows.push(r); out.push(r.el);
    }
    if (found.length > MOST) out.push(h('p', { class: 'pp-none', role: 'presentation' }, `and ${o.num(found.length - MOST)} more`));
    lay(list, out); if (on >= rows.length) on = rows.length - 1; if (on >= 0) choose(on, null); const q = field.value.trim(); const many = !q ? '' : found.length ? o.num(found.length) : 'Not in it'; if (count.firstChild?.data !== (many || undefined)) count.replaceChildren(many, ...(found.length ? [h('span', { class: 'sr-only' }, ' found')] : [])); act.hidden = !replacing || !q || !found.length; all.textContent = `${into.value ? 'Replace' : 'Take out'} ${o.num(found.length - left.size)}`; all.disabled = found.length === left.size;
  }
  function choose(i, how = 'nearest') { if (!rows.length) { on = -1; return; } i = Math.max(0, Math.min(rows.length - 1, i)); on = i; only(rows, on); const r = rows[on].el; field.setAttribute('aria-activedescendant', r.id); if (how) r.scrollIntoView({ block: how }); }
  // Words in a footnote stand in the margin: the page goes to where its number is.
  function see(x, stay) { let { from, to } = x; const s = section(st(), indexAt(st(), from)); if (s?.kind === 'chapter' && from >= s.body) for (const [id, d] of footnotes(st(), s).defs) if (from >= d.from && from <= d.to) { const at = st().sliceDoc(s.body, s.end).indexOf(`[^${id}]`); if (at >= 0) { from = s.body + at; to = from; } } o.go(from, { to, focus: !!stay, y: stay ? undefined : view.scrollDOM.clientHeight * .34 }); }
  // The second field points at a change only while you go through them: not at each letter you write in it.
  const step = (i) => { choose(i); if (rows[on]) into.setAttribute('aria-activedescendant', rows[on].el.id); clearTimeout(wait); wait = setTimeout(() => { if (open && rows[on]) { moved = true; see(rows[on].x); mark(); } }, 70); };
  function leave(i) { const r = rows[i]; if (!r) return; left.has(r.key) ? left.delete(r.key) : left.add(r.key); on = i; draw(); }
  function make() {
    const chosen = found.filter((x) => !left.has(x.from)); if (!chosen.length) return; const n = chosen.length; view.dispatch({ changes: chosen.map((x) => ({ from: x.from, to: x.to, insert: suited(x.was, into.value, exact) })), userEvent: 'input.replace' });
    was = null; close(); o.say(`${into.value ? 'Replaced' : 'Took out'} ${o.num(n)}.`, { word: 'Undo', fn: () => { o.undo(); view.focus(); } });
  }
  function next(d) { const l = search(st(), field.value, { exact, whole }), r = st().selection.main; if (!l.length) return false; const x = d > 0 ? l.find((y) => y.from >= r.to && y.from > r.from) || l[0] : l.findLast((y) => y.to <= r.from) || l.at(-1); see(x, true); return true; }

  field.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(look, 60); }); into.addEventListener('input', () => { into.removeAttribute('aria-activedescendant'); draw(); });
  list.addEventListener('click', (e) => { const r = e.target.closest('.pp-row')?._r; if (r) { choose(rows.indexOf(r)); moved = true; see(r.x); mark(); if (!replacing) { was = null; close(true); view.focus(); } else field.focus(); } });
  el.addEventListener('keydown', (e) => {
    const k = e.key, d = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[k], done = () => { e.preventDefault(); e.stopPropagation(); };
    if (d) { done(); step(moved || d !== 1 ? on + d : Math.max(0, on)); } else if (k === 'Escape') { done(); if (was) o.back(was); was = null; close(); }
    else if (k === 'Enter' && (e.ctrlKey || e.metaKey) && replacing) { done(); make(); } else if (k === 'Enter' && !e.target.closest('button')) { done(); if (e.target === field && replacing && !into.value) { into.focus(); return; } const x = rows[on]?.x; if (x) { was = null; close(true); see(x, true); } }
    else if (k === 'Delete' && replacing && e.target !== field && e.target !== into) { done(); leave(on); } else if (e.altKey && k === 'Delete') { done(); leave(on); }
  });

  function swap() { replacing = !replacing; second.hidden = !replacing; kinds.querySelector('.pp-swap').hidden = replacing; draw(); (replacing && field.value ? into : field).focus(); }
  function show(by, how) {
    from = by || null; was = o.spot(); open = true; moved = false; el.hidden = false; el.style.width = o.width() + 'px'; if ((how === 'replace') !== replacing) swap(); const r = st().selection.main, t = st().sliceDoc(r.from, r.to); if (t.trim() && t.length < 80 && !/[\n\uE000]/.test(t)) field.value = t; look(); field.focus({ preventScroll: true }); field.select();
  }
  function close(quiet) { if (!open) return; open = false; clearTimeout(wait); el.hidden = true; found = []; mark(); o.onClose(quiet ? null : from); }
  const later = () => { if (!open) return; clearTimeout(wait); wait = setTimeout(() => look(true), 160); };
  return { el, show, close, later, next, swap, focus: () => { field.focus(); field.select(); }, resize() { if (open) el.style.width = o.width() + 'px'; }, get open() { return open; }, destroy() { clearTimeout(wait); el.remove(); } };
}
