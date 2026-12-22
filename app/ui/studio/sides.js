// What stands beside the manuscript: your notes to self and your footnotes on the right, written where they stand; what
// agents said on the left. Both are in the text itself (<!-- … -->, [^1]), so they move, undo and are kept with it.
import { h } from '../reader/set.js';
import { pattern } from '../reader/book.js';
import { layoutMargins } from '../reader/margin.js';
import { undo, redo } from '../vendor/codemirror/commands.js';
import { bodyOf, indexAt, places, section, sectionOf } from './text.js';
import { lines, pieces } from './setting.js';
import { cited, inNotes, printed, typed } from './cite.js';

const REF = /\[\^([^\]\s]+)\](?!:)|(\[(?:[^\[\]]*?\s)?-?@[^\[\]]+\])/g, DEF = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
// The footnotes of one chapter: { no: id -> number in order of reading, defs: id -> { from, to, text }, cites: place -> number }.
// Citations are counted among them where the style puts them in notes. Kept until the text changes.
const known = new WeakMap();
export function footnotes(state, s) {
  let all = known.get(state.doc); const notes = inNotes(state), key = s.n + (notes ? 'n' : ''); if (!all) known.set(state.doc, all = new Map()); if (all.has(key)) return all.get(key);
  const no = new Map(), defs = new Map(), cites = new Map(), text = state.doc.sliceString(s.body, s.end, '\n'); let at = s.body, count = 0;
  if (text.includes('[^') || (notes && text.includes('@'))) for (const line of text.split('\n')) { const d = DEF.exec(line); if (d) { if (!defs.has(d[1])) defs.set(d[1], { from: at, to: at + line.length, start: at + line.length - d[2].length, text: d[2] }); } else if (/\[\^|@/.test(line)) for (const m of line.matchAll(REF)) if (m[2]) { if (notes && printed(state, at + m.index, m[2])?.note) cites.set(at + m.index, ++count); } else if (!no.has(m[1])) no.set(m[1], ++count); at += line.length + 1; }
  const out = { no, defs, cites }; all.set(key, out); return out;
}
export const numberOf = (id, pos, state) => { const s = section(state, indexAt(state, pos)); return s && footnotes(state, s).no.get(id); };
const oneLine = (t) => t.replace(/\s*\n\s*/g, ' ').replace(/\u00A0/g, ' ');

// o: { view, page, narrow(), dock, remarks() -> [{ id, agent, n, quote, el }], furniture(P), title() }
// The text runs under what a theme draws around the page. What it draws at a note goes into page.layer, which runs with
// the text: page.onNotes is called whenever page.notes() have moved.
export function makeSides(o) {
  const { view } = o, SVG = 'http://www.w3.org/2000/svg';
  const left = h('div', { class: 'margin left' }), col = h('div', { class: 'column', 'aria-hidden': 'true' }), right = h('div', { class: 'margin right' }), tethers = document.createElementNS(SVG, 'svg'); tethers.setAttribute('class', 'tethers'); tethers.setAttribute('aria-hidden', 'true');
  const layer = h('div', { class: 'note-layer', 'aria-hidden': 'true' }), body = h('div', { class: 'reading-body desk-sides' }, layer, tethers, left, col, right), furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' }); o.page.prepend(furniture); view.scrollDOM.append(body);
  const P = { view, page: o.page, furniture, body, col, left, right, tethers, items: { left: [], right: [] }, progress: 0, title: '' };
  let mine = [], said = [], frame = 0, dead = false, drawn = null;
  const at = (it) => ({ nodeType: 1, isConnected: true, getClientRects() { const r = view.coordsAtPos(Math.min(it.from, view.state.doc.length), 1); return r ? [new DOMRect(r.left, r.top, 1, r.bottom - r.top)] : []; } });

  // ---- yours ----
  function collect() {
    const st = view.state, out = [], seen = new Set();
    for (const { from, to } of view.visibleRanges) for (const x of lines(st, from, to)) {
      if (x.hidden || x.e || x.kind === 'blank' || !/<!--|\[\^|@/.test(x.line.text)) continue;
      for (const p of pieces(x.line.text, x.line.from)) {
        if (p.kind === 'note') { if (!p.text.startsWith('ax-')) out.push({ kind: 'note', key: 'n' + p.from, from: p.from, to: p.to, text: p.text }); }
        else if (p.kind === 'ref') { const s = section(st, indexAt(st, p.from)), key = 'f' + s.n + ':' + p.id, f = footnotes(st, s), d = f.defs.get(p.id); if (!seen.has(key)) { seen.add(key); out.push({ kind: 'foot', key, id: p.id, n: s.n, no: f.no.get(p.id), from: p.from, to: p.to, text: d?.text ?? '', def: d }); } }
        else if (p.kind === 'cite') { const c = printed(st, p.from, p.text); if (c?.note) out.push({ kind: 'cite', key: 'c' + p.from, no: footnotes(st, section(st, indexAt(st, p.from))).cites.get(p.from), from: p.from, to: p.to, text: c.html }); }
      }
    }
    return out;
  }
  function make(x) {
    if (x.kind === 'cite') { const words = h('div', { class: 'nt' }), it = { ...x, words, el: h('div', { class: 'fnote cited', onclick: () => focus(it) }, h('span', { class: 'fnmark', 'aria-hidden': 'true' }), words), block: x.key, kind: 'book', what: 'cite', order: 1 }; it.anchor = at(it); show(it, true); return it; }
    const words = h('div', { class: 'nt', contenteditable: 'plaintext-only', role: 'textbox', spellcheck: 'true', 'aria-label': x.kind === 'note' ? 'Note to self' : 'Footnote' });
    const el = x.kind === 'note' ? h('div', { class: 'note mk-you k-note' }, words) : h('div', { class: 'fnote' }, h('span', { class: 'fnmark', 'aria-hidden': 'true' }), words);
    const it = { ...x, el, words, block: x.key, anchor: null, kind: x.kind === 'note' ? 'yours' : 'book', what: x.kind, order: 1 }; it.anchor = at(it);
    words.addEventListener('input', () => write(it));
    words.addEventListener('focus', () => { it.open = true; show(it); mark(it, true); soon(); });
    words.addEventListener('blur', () => { it.open = false; mark(it, false); if (!dead) { if (!it.text.trim() && !it.gone) remove(it); show(it); soon(); } });
    words.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); view.dispatch({ selection: { anchor: Math.min(it.to, view.state.doc.length) } }); view.focus(); }
      else if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) { e.preventDefault(); e.stopPropagation(); (e.key.toLowerCase() === 'y' || e.shiftKey ? redo : undo)(view); place(); show(it, true); }
    });
    show(it, true); return it;
  }
  // Set as it will print, and as it is written while you write it.
  function show(it, force) {
    if (it.what === 'cite') { it.words.replaceChildren(...typed(it.text)); it.el.firstChild.textContent = (it.no ?? '') + ' '; return; }
    const now = document.activeElement === it.words; if (now && !force) { if (it.words.textContent !== it.text) it.words.textContent = it.text; return; }
    if (now) { it.words.textContent = it.text; getSelection().selectAllChildren(it.words); getSelection().collapseToEnd(); return; }
    const out = []; let i = 0; const signs = pieces(it.text); for (const p of signs) { if (p.from < i) continue; const c = p.kind === 'cite' && it.def && printed(view.state, it.def.start + p.from, p.text); if (c) { const full = it.text[p.to] === '.' || /^\s*[\p{Ll}\d(]/u.test(it.text.slice(p.to)); out.push(it.text.slice(i, p.from), ...typed(full ? (c.html || c.text).replace(/\.$/, '') : c.html || c.text)); i = p.to; } if (!p.a) continue; out.push(it.text.slice(i, p.from), h(p.kind === 'strong' ? 'strong' : 'em', null, it.text.slice(p.from + p.a, p.to - p.b))); i = p.to; } out.push(it.text.slice(i)); it.words.replaceChildren(...out);
    if (it.what === 'foot') it.el.firstChild.textContent = (it.no ?? '') + ' ';
  }
  function write(it) {
    const typed = oneLine(it.words.textContent), text = it.what === 'note' ? typed.replaceAll('-->', '→') : typed, st = view.state; if (typed !== it.words.textContent) { it.words.textContent = text; getSelection().selectAllChildren(it.words); getSelection().collapseToEnd(); }
    if (it.what === 'note') { const insert = `<!-- ${text} -->`; it.text = text; view.dispatch({ changes: { from: it.from, to: it.to, insert }, userEvent: 'input.note' }); it.to = it.from + insert.length; it.key = 'n' + it.from; return; }
    const s = sectionOf(st, 'chapter', it.n), d = s && footnotes(st, s).defs.get(it.id); it.text = text; if (!s) return;
    if (d) view.dispatch({ changes: { from: d.start, to: d.to, insert: text }, userEvent: 'input.note' }); else view.dispatch({ changes: { from: s.end, insert: defLine(st, s, it.id, text) }, userEvent: 'input.note' });
  }
  // Footnotes are kept together at the end of their chapter, one to a line.
  function defLine(st, s, id, text) {
    const last = st.doc.lineAt(s.end), before = last.number > 1 ? st.doc.line(last.number - 1) : null; let gap = DEF.test(last.text) ? '\n' : '\n\n';
    if (s.end === s.body) gap = ''; else if (!last.text.trim()) gap = before.from < s.body || !before.text.trim() || DEF.test(before.text) ? '' : '\n';
    return gap + '[^' + id + ']: ' + text;
  }
  function remove(it) {
    it.gone = true; const st = view.state, changes = [{ from: it.from, to: it.to }];
    if (it.what === 'foot') { const s = sectionOf(st, 'chapter', it.n), d = s && footnotes(st, s).defs.get(it.id); if (d) changes.push({ from: Math.max(s.body, d.from - 1), to: d.to }); }
    if (st.doc.sliceString(it.from, it.to).startsWith(it.what === 'note' ? '<!--' : '[^')) view.dispatch({ changes, userEvent: 'delete.note' });
  }
  const mark = (it, yes) => { const e = [...view.contentDOM.querySelectorAll('.ed-mark, .ed-ref')].find((x) => view.posAtDOM(x) === it.from); e?.classList.toggle('lit', yes); };

  // ---- laying it out ----
  function place() {
    cancelAnimationFrame(frame); frame = 0; if (dead) return; const st = view.state, narrow = o.narrow(), want = collect(), old = new Map(mine.map((it) => [it.key, it])), next = [], cites = st.field(cited, false)?.spots, again = cites !== drawn; drawn = cites;
    for (const x of want) { const it = old.get(x.key); if (it) { old.delete(x.key); const changed = it.text !== x.text || it.no !== x.no || (again && x.kind === 'foot' && x.text.includes('@')); Object.assign(it, { from: x.from, to: x.to, text: x.text, no: x.no, def: x.def }); if (changed && document.activeElement !== it.words) show(it); next.push(it); } else { const made = make(x); right.append(made.el); next.push(made); } }
    for (const it of old.values()) { if (it.what !== 'cite' && it.el.contains(document.activeElement) && !it.gone) next.push(it); else it.el.remove(); }
    mine = next; body.style.height = view.contentDOM.offsetHeight + 'px';
    for (const it of mine) { const docked = narrow && it.open; if (docked !== (it.el.parentNode === o.dock)) { const f = document.activeElement === it.words; (docked ? o.dock : right).append(it.el); it.el.style.top = ''; it.el.hidden = false; if (f) it.words.focus({ preventScroll: true }); } } o.dock.hidden = !o.dock.childElementCount;
    const v = view.viewport; for (const it of said) { const s = sectionOf(st, 'chapter', it.n), show = !!s && it.from >= v.from && it.from <= v.to; if (show && !it.el.isConnected) left.append(it.el); else if (!show && it.el.parentNode === left) it.el.remove(); it.on = show; }
    const others = P.items.left.filter((it) => !said.includes(it) && it.el?.isConnected); for (const it of others) if (it.from == null) { it.from = P.asked ?? st.selection.main.head; it.anchor = at(it); } P.items.left = [...others, ...said.filter((it) => it.on)]; P.items.right = mine.filter((it) => it.el.parentNode === right);
    if (narrow) tethers.replaceChildren(); else { layoutMargins(P); body.style.minHeight = ''; } P.onNotes?.();
    P.title = o.title?.() || ''; const sc = view.scrollDOM; P.progress = sc.scrollTop / Math.max(1, sc.scrollHeight - sc.clientHeight);
  }
  const soon = () => { frame ||= requestAnimationFrame(place); };
  function update(u) {
    if (u.docChanged) { for (const it of new Set([...mine, ...said, ...P.items.left])) { if (it.from == null) continue; it.from = u.changes.mapPos(it.from, it.what ? 1 : -1); if (it.to != null) it.to = Math.max(it.from, u.changes.mapPos(it.to, -1)); if (it.what === 'note' || it.what === 'cite') it.key = it.key[0] + it.from; } }
    if (u.docChanged || u.viewportChanged || u.geometryChanged || u.state.field(cited, false) !== u.startState.field(cited, false)) soon();
  }
  // What agents said, each beside the words it was about, wherever those are now.
  function remarks() {
    for (const it of said) it.el.remove(); const st = view.state;
    said = (o.remarks?.() || []).flatMap((r) => { const s = sectionOf(st, 'chapter', r.n); if (!s) return []; let from = s.name; const re = r.quote && pattern(r.quote.slice(0, 200)); if (re) { const m = re.exec(bodyOf(st, s)); if (m) from = s.body + m.index; } const it = { ...r, from, kind: 'agent' }; it.anchor = at(it); return [it]; }); soon();
  }

  const focus = (it) => { if (it.what === 'cite') { view.dispatch({ selection: { anchor: it.to - 1 } }); view.focus(); return; } it.open = true; place(); it.words.focus({ preventScroll: true }); };
  // A note to self where you are writing, or after the words chosen; a footnote the same way.
  function note() {
    const st = view.state, s = section(st, indexAt(st, st.selection.main.to)); let pos = st.selection.main.to; if (!s || s.kind !== 'chapter') return; if (pos < s.body) pos = s.body;
    view.dispatch({ changes: { from: pos, insert: '<!--  -->' }, selection: { anchor: pos + 9 }, userEvent: 'input.note', scrollIntoView: true }); place(); const it = mine.find((x) => x.what === 'note' && x.from === pos); if (it) focus(it);
  }
  function foot() {
    const st = view.state, s = section(st, indexAt(st, st.selection.main.to)), pos = st.selection.main.to; if (!s || s.kind !== 'chapter' || pos < s.body) return;
    const f = footnotes(st, s); let id = 1; while (f.defs.has(String(id)) || f.no.has(String(id))) id++; const ref = `[^${id}]`;
    view.dispatch({ changes: [{ from: pos, insert: ref }, { from: s.end, insert: defLine(st, s, id, '') }], selection: { anchor: pos + ref.length }, userEvent: 'input.note', scrollIntoView: true }); place(); const it = mine.find((x) => x.what === 'foot' && x.from === pos); if (it) focus(it);
  }
  // Pressing a mark in the text goes to its words.
  view.contentDOM.addEventListener('mousedown', (e) => { const m = e.target.closest?.('.ed-mark, .ed-ref'); if (!m) return; const pos = view.posAtDOM(m), it = mine.find((x) => x.from === pos || (x.what === 'cite' && String(x.from) === m.dataset.id)) || mine.find((x) => x.id === m.dataset.id && x.what === 'foot'); if (it) { e.preventDefault(); focus(it); } });
  remarks();
  return { P, place, soon, update, remarks, note, foot, get open() { return mine.some((x) => x.open); }, dress() { P.furniture.replaceChildren(); layer.replaceChildren(); const page = Object.assign(Object.create(P), { items: { left: [], right: [] }, notes: () => P.items.right, layer, onProgress: null, onNotes: null }); o.furniture?.(page); P.onProgress = page.onProgress; P.onNotes = page.onNotes; }, destroy() { dead = true; cancelAnimationFrame(frame); body.remove(); furniture.remove(); o.dock.replaceChildren(); } };
}
