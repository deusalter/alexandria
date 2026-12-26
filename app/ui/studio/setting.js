// How the words of a manuscript look while they are written: set as they will print. Paragraphs are parted by an empty
// line in the text and by an indent on the page; the signs behind italics and the rest show only where the caret is.
import { Facet, RangeSet, RangeSetBuilder, RangeValue } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '../vendor/codemirror/view.js';
import { capitals, directionOf, EAST, fitOf, languageOf } from '../js/script.js';
import { again, places, indexAt, onset, propsEnd, section } from './text.js';
import { captioned, pictureIn } from './picture.js';

// ---- what each line is ----
export const DEF = /^\[\^([^\]\s]+)\]:(\s|$)/, LI = /^\s*(?:([-*+])|(\d{1,9})[.)])\s+/;
// As print reads them: a number inside a paragraph begins no list unless it is 1, a row of dashes is a break, and only under another item may one stand further in.
const item = (t, goesOn, within) => { const m = LI.exec(t); return !!m && (!!m[1] || !goesOn || m[2] === '1') && (within || !/^\s{4}/.test(t)) && !/^\s*(?:[-*]\s*){3,}$/.test(t); };
const UNDER = /^(?: {2,4}|\t)\S/;                  // a line that goes on with the item above it
// Lines from one position to another, each with its kind. Hidden lines are the empty ones between paragraphs and the
// words of footnotes, which stand in the margin. An empty one shows while the caret stands in it (own): you have just
// broken it off, and your next letter makes it a line like any other.
//   picture (its caption stands in the line)
//   part  opening  p (a paragraph)  line (goes on after a single break)  h  q  li  break  blank (an empty paragraph)  gap  def
//   again (the name of the chapter once more, as a heading)
export function lines(state, from, to, own = state.selection.main.empty ? state.selection.main.head : -1) {
  const doc = state.doc, at = state.field(places), out = [], isOpening = (l) => { const e = at[indexAt(state, l.from)]; return e && e.pos === l.from ? e : null; };
  const twice = (l) => again(state, section(state, indexAt(state, l.from)))?.from ?? -1; let line = doc.lineAt(from), named = twice(line), under = -1, full = false, most = 60;   // back to where a paragraph begins, for what a line is hangs on those above it
  while (line.number > 1 && !isOpening(line)) { const above = doc.line(line.number - 1); if (full && line.from !== named && (--most < 0 || !(above.text.trim() || /^\s/.test(line.text)))) break; line = above; full = !!line.text.trim() && !DEF.test(line.text); }
  let run = 0, prev = null;                          // empty lines since the last full one; the last line that shows
  const propsAt = (pos) => propsEnd(state, section(state, indexAt(state, pos))); let props = propsAt(line.from);
  const more = (n) => { for (let l; n <= doc.lines && !isOpening(l = doc.line(n)); n++) if (l.text.trim() && !DEF.test(l.text)) return true; return false; };   // words after this, in the same chapter
  for (;; line = doc.line(line.number + 1)) {
    const e = isOpening(line), t = line.text; let kind, hidden = false, extra = {};
    if (e) { kind = e.kind === 'part' ? 'part' : 'opening'; extra = { e }; run = 0; named = twice(line); props = propsAt(line.from); }
    else if (line.from <= props) { kind = 'props'; run = 0; }
    else if (line.from === named && !(own >= line.from && own <= line.to)) { kind = 'again'; hidden = true; run = 0; under = onset(state, section(state, indexAt(state, line.from))); }
    else if (line.from < under && !t.trim()) { kind = 'gap'; hidden = true; }   // the empty lines after it, however many: nothing is written there
    else if (line.from === under && !t.trim()) { kind = 'blank'; run = 0; }   // but here, when the chapter has no words
    else if (!t.trim() && prev?.e && line.from < named && !state.doc.sliceString(line.to, named).trim() && !(own >= named && own <= doc.lineAt(named).to) && !(own >= line.from && own <= line.to)) { kind = 'gap'; hidden = true; }   // nor above it, when nothing else is there; but where you have just taken something away you may put something else
    else if (!t.trim()) {
      const near = prev?.line.number === line.number - 1, begins = run === 0 && (prev?.kind === 'opening' || prev?.kind === 'part') && (near || (!DEF.test(doc.line(line.number - 1).text) && !more(line.number + 1))); run++;
      hidden = run % 2 === 1 && !begins; kind = hidden ? 'gap' : 'blank'; if (begins) run = 0;
      if (hidden && own >= line.from && own <= line.to) { hidden = false; kind = near && !['opening', 'part', 'h', 'break', 'picture', 'props'].includes(prev.kind) ? 'line' : 'p'; run = 0; }
    }
    else if (DEF.test(t)) { kind = 'def'; hidden = true; run = 0; }
    else {
      const close = prev && line.number - prev.line.number === 1 && !['opening', 'part', 'h', 'break', 'picture', 'props'].includes(prev.kind), p = pictureIn(t); run = 0;
      if (p) extra = { p };
      kind = p ? 'picture' : /^#{1,3}\s/.test(t) ? 'h' : /^\s*(\*\s?\*\s?\*|#)\s*$/.test(t) ? 'break' : /^>\s?/.test(t) ? 'q' : item(t, close && !prev.li, prev?.li) ? 'li' : close && (!prev.li || UNDER.test(t)) ? 'line' : 'p';
      if (kind === 'li' || (kind === 'line' && prev.li)) extra.li = true;
    }
    const it = { line, kind, hidden, prev: prev?.li ? 'li' : prev?.kind || null, ...extra }; if (!hidden) prev = it; out.push(it);
    if (line.to >= to || line.number === doc.lines) return out;
  }
}

// ---- which way each runs ----
// A paragraph runs the way of its first letter, and the lines after a single break run with it. One without letters
// (empty, or a number) runs as the one before it; the first of all as the first that has letters.
const joins = (x) => x.kind === 'line' || (x.kind === 'q' && x.prev === 'q');
const FAR = 400;                                    // how many lines are looked through, up or down
function begins(state, line) {
  const doc = state.doc; let found = null, n = line.number - 1;
  for (const least = Math.max(1, n - FAR); n >= least; n--) { const t = doc.line(n).text; if (!t.trim()) { if (found) return found; } else if (!DEF.test(t)) found = directionOf(t) || found; }
  if (found) return found;
  for (n = line.number; n <= Math.min(doc.lines, line.number + FAR); n++) { const t = doc.line(n).text; found = DEF.test(t) ? null : directionOf(t); if (found) return found; }
  return 'ltr';
}
// Characters alone could be Chinese or Japanese: they are of the language of what stands above them, or else below.
function around(state, line) {
  const doc = state.doc, tell = (n) => { const lang = languageOf(doc.line(n).text); return EAST.test(lang) ? lang : null; }; let found = null;
  for (let n = line.number - 1; !found && n >= Math.max(1, line.number - FAR); n--) found = tell(n);
  for (let n = line.number + 1; !found && n <= Math.min(doc.lines, line.number + FAR); n++) found = tell(n);
  return found || 'zh';
}
// all: what lines() gave. Fills in x.dir and x.lang for each that shows.
export function directions(state, all) {
  if (!all.length) return all; const first = all[0].line, over = first.number > 1 && state.doc.line(first.number - 1); let was = begins(state, first);
  const whole = !!over && !all[0].e && !!over.text.trim() && !DEF.test(over.text) && !state.field(places).some((e) => e.pos === over.from);   // it goes on from the line above
  let own = whole ? was : null;                     // the way of the paragraph we are in, once a letter has told it
  for (const x of all) { if (x.hidden) continue; if (!(joins(x) || (x === all[0] && whole))) own = null; own ||= directionOf(x.e ? x.line.text.slice(x.e.len) : x.p ? x.p.caption : x.line.text); x.dir = own || was; was = x.dir; x.lang = languageOf(x.e ? x.line.text.slice(x.e.len) : x.p ? x.p.caption : x.line.text); if (x.lang === 'zh') x.lang = around(state, x.line); }
  return all;
}
// The way the paragraph at a position runs.
export const directionAt = (state, pos) => directions(state, lines(state, pos, pos)).findLast((x) => !x.hidden)?.dir || 'ltr';

// ---- what stands inside a line ----
// em, strong: { from, to, a, b } with the signs a long before and b after; note, ref, cite: whole pieces.
const INLINE = /(?<note><!--[\s\S]*?-->)|(?<ref>\[\^[^\]\s]+\])|(?<cite>\[(?:[^\[\]]*?\s)?-?@[^\[\]]+\])|(?<esc>\\[*_\\[\]<>#])|(?<star>\*{1,3})(?=[^\s*])(?<inner>(?:\\.|[^\\])+?)(?<=[^\s\\])\k<star>(?!\*)|(?<![\p{L}\p{N}_])_(?=[^\s_])(?<under>[^_]+?)(?<=\S)_(?![\p{L}\p{N}_])/gu;
export function pieces(text, base = 0, out = []) {
  for (const m of text.matchAll(INLINE)) {
    const g = m.groups, from = base + m.index, to = from + m[0].length;
    if (g.note) out.push({ kind: 'note', from, to, text: g.note.slice(4, -3).trim() });
    else if (g.ref) out.push({ kind: 'ref', from, to, id: g.ref.slice(2, -1) });
    else if (g.cite) out.push({ kind: 'cite', from, to, text: g.cite });
    else if (g.esc) out.push({ kind: 'esc', from, to });
    else { const n = g.star ? g.star.length : 1, inner = g.star ? g.inner : g.under; out.push({ kind: n === 1 ? 'em' : n === 2 ? 'strong' : 'both', from, to, a: n, b: n }); pieces(inner, from + n, out); }
  }
  return out;
}
export const LEAD = { h: /^#{1,3}\s+/, q: /^>\s?/, li: LI };
// What of a line the page does not show, as [from, to]: the signs of italics, of a quotation, a heading, a dash, the stroke
// before a sign that is meant, notes and the numbers of footnotes. name: it is a chapter's, so nothing in front is a sign.
export function unseen(text, name) {
  const lead = name ? '' : (DEF.exec(text) || Object.values(LEAD).map((re) => re.exec(text)).find(Boolean))?.[0] || '', off = [[0, LI.exec(text)?.[2] ? 0 : lead.length]];
  for (const p of pieces(text.slice(lead.length), lead.length)) if (p.kind === 'esc') off.push([p.from, p.from + 1]); else if (p.a) off.push([p.from, p.from + p.a], [p.to - p.b, p.to]); else if (p.kind !== 'cite') off.push([p.from, p.to]);
  return off.sort((x, y) => x[0] - y[0]);
}
export function shown(text, off = unseen(text), from = 0, to = text.length) {
  let out = '', at = from; for (const [a, b] of off) { if (a > at) out += text.slice(at, Math.min(a, to)); at = Math.max(at, b); if (at >= to) return out; }
  return out + text.slice(at, to);
}
export const shownName = (title) => shown(title, unseen(title, true)).trim();
// The words of a text without any of its signs: of a picture its caption, of a table its cells, of a link what it is called by.
// The words of a footnote stand in the margin, and name nothing.
const RULED = /^\s*\|?\s*:?-{3,}[\s|:-]*$/;
export const unnoted = (t) => t.replace(/^\[\^[^\]\s]+\]:.*(?:\n(?:[ \t]*\n)*(?: {4}|\t).*)*/gm, '');
export const spoken = (text) => unnoted(captioned(text.replace(/<!--[\s\S]*?(?:-->|$)/g, ''))).split('\n').map((l, i, all) => {
  if (RULED.test(l)) return ''; const row = /^\s*\|/.test(l) || (l.includes('|') && all.some((x, k) => x.includes('|') && RULED.test(x) && (k === i + 1 || (k < i && all.slice(k, i).every((y) => y.includes('|')))))), t = l.replace(/^\s*(?:(?:#{1,3}|[-*+])\s+|>\s?)+/, ''), cited = pieces(t, 0).filter((p) => p.kind === 'cite').map((p) => [p.from, p.to]);
  const out = shown(t, [...unseen(t, true), ...cited].sort((x, y) => x[0] - y[0])).replace(/!?\[([^\]]*)\]\([^()\s]*\)/g, '$1'); return row ? out.replace(/\|/g, ' ') : out;
}).join(' ').replace(/\s+/g, ' ').trim();

// ---- drawing ----
class Sign extends WidgetType {
  constructor(cls, text, data) { super(); this.cls = cls; this.text = text; this.data = data; }
  eq(o) { return o.cls === this.cls && o.text === this.text && o.data === this.data; }
  toDOM() { const s = document.createElement('span'); s.className = this.cls; s.textContent = this.text; if (this.data) s.dataset.id = this.data; return s; }
  ignoreEvent() { return false; }
}
class Picture extends WidgetType {
  constructor(name, draw) { super(); this.name = name; this.draw = draw; }
  eq(o) { return o.name === this.name; }
  toDOM(view) { return this.draw(this.name, view); }
  ignoreEvent() { return false; }
}
const HIDE = Decoration.replace({}), TALL = Decoration.mark({ class: 'ed-tall' }), EM = Decoration.mark({ class: 'ed-em' }), STRONG = Decoration.mark({ class: 'ed-strong' }), SIGN = Decoration.mark({ class: 'ed-sign' }), BEFORE = Decoration.mark({ class: 'ed-before', inclusiveStart: true }), IN = Decoration.mark({ class: 'ed-indent' }), DOT = Decoration.replace({ widget: new Sign('ed-dot', '•') });
// The end of the last word and what closes it; one letter where a line may end between any two.
const LAST = /(?:[^\s\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Hang}\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}]{1,16}|\S\p{M}*[\u0E33\u0EB3]?[^\s\p{L}\p{N}]{0,3})$/u, STOPS = /^[^\s\p{L}\p{N}[*_<@\\]{0,4}/u;
const KEEP = Decoration.mark({ class: 'ed-keep', inclusiveStart: true, inclusiveEnd: true });
// What goes on behind a sign without a space: the rest of a word, and one letter where a line may end between any two.
const NEXT = /^(?:(?:(?![\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Hang}\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}])[\p{L}\p{M}\p{N}’']){1,16}|[\p{L}\p{N}]\p{M}*)?/u;
// The signs of emphasis are hidden, and a line could end at them in the middle of a word, or before its stop.
export const tight = (text, p) => (p.a ? [[p.from, p.from + p.a], [p.to - p.b, p.to]].filter(([, b]) => /\S/.test(text[b] || '')) : p.kind === 'esc' ? [[p.from, p.to]] : []).filter(([a]) => /[^\s–—]/.test(text[a - 1] || '')).map(([from, to]) => ({ from, to, on: true }));
// Where a line does not end: from the last word through its stops and every sign that follows without a space. One stretch
// for all of them, since two that meet could part there. signs: { from, to, own, on } as they stand; own: it brings its own words; on: the word can go on behind it.
export function holds(text, begin, signs) {
  const out = [];
  for (const s of signs) {
    const last = out.at(-1), before = text.slice(Math.max(begin, last?.[1] ?? 0), s.from), from = s.from - (s.own ? 0 : LAST.exec(before)?.[0].length || 0), on = s.to + (s.on ? NEXT.exec(text.slice(s.to))[0].length : 0), to = on + STOPS.exec(text.slice(on))[0].length;
    if (last && (from <= last[1] || /^[^\s\p{L}\p{N}]*$/u.test(before))) last[1] = to; else out.push([from, to]);
  }
  return out;
}
// Signs that others draw in the line: (state) => [{ from, to, own }], as they stand.
export const signs = Facet.define();
class Whole extends RangeValue {} const WHOLE = new Whole();

// o: { label(index, state) what stands over a chapter's name, unnamed(index, state) what stands there while it has none, titled(index, state, here) the title of the whole when that stands there; here: the caret is in it, cite(text, state), refs(id, from, state),
// picture(name, view) the picture itself, still: it is only read, so no sign ever shows }
export function setting(o = {}) {
  let naming = null;                                 // the name you are in: it keeps its size until you leave it
  const draw = (view) => {
    const st = view.state, sel = st.selection, deco = [], held = [], atoms = new RangeSetBuilder(), touch = o.still ? () => false : (a, b) => sel.ranges.some((r) => r.from <= b && r.to >= a);
    const near = view.visibleRanges, from = near[0]?.from ?? 0, to = near.at(-1)?.to ?? 0, all = directions(st, lines(st, from, to)), others = st.facet(signs).flatMap((f) => f(st));
    let hang = [];                                   // how far in the last item stands: its class, and the room for its number
    let start = -1;                                  // the end of the last line that shows, while hidden ones follow it
    for (const x of all) {
      const { line, kind } = x, cls = ['ed-' + kind], attributes = {};
      if (kind === 'p' && ['p', 'line', 'picture'].includes(x.prev)) cls.push('ind'); if (x.prev === 'opening' && !x.hidden) attributes['data-first'] = '';
      const li = kind === 'li' && LI.exec(line.text)[0], deep = li ? Math.min(3, li.slice(0, li.search(/\S/)).replace(/\t/g, '  ').length >> 1) : 0; if (li) { const n = /\d+/.exec(li)?.[0].length || 0; hang = [deep && 'deep' + deep, n > 2 ? `--sign: calc(${n}ch + .62em)` : n && '--sign: 1.8em']; } const goesOn = kind === 'line' && x.li; if (goesOn) cls.push('in-li'); if (li || goesOn) { if (hang[0]) cls.push(hang[0]); if (hang[1]) attributes.style = hang[1]; }
      const own = (k) => k === 'q' || k === 'li'; if (own(kind) ? x.prev !== kind && ['p', 'line', 'h', 'q', 'li'].includes(x.prev) : kind === 'p' && own(x.prev)) cls.push('apart');   // a list and a quotation stand clear of what is round them
      if (kind === 'opening' || kind === 'part') {
        const name = line.from + x.e.len, i = st.field(places).indexOf(x.e), label = o.label?.(i, st) || ''; attributes.role = 'heading'; attributes['aria-level'] = '2'; if (label) attributes['data-label'] = label;
        const touched = touch(line.from, line.to), called = name === line.to ? o.titled?.(i, st, touched) : null, words = line.text.slice(x.e.len) || called || o.unnamed?.(i, st) || '', here = !o.still && sel.main.head >= line.from && sel.main.head <= line.to; if (here ? naming?.i !== i : naming?.i === i) naming = here ? { i, words } : null; Object.assign(attributes, capitals(here ? line.text.slice(x.e.len) : words)); if (attributes['data-capitals'] == null) delete attributes['data-capitals'];
        attributes.style = `--fit: ${fitOf(here ? naming.words : words)}`;
        if (i > 0 && st.field(places)[i - 1].kind !== 'part') attributes['data-after'] = '';   // behind the words of another chapter
        if (name === line.to) { cls.push('unnamed'); if (called && !touched) cls.push('titled'); attributes['data-name'] = called || o.unnamed?.(i, st) || ''; }
        atoms.add(start >= 0 ? start : Math.max(0, line.from - 1), name, WHOLE); deco.push(HIDE.range(line.from, name));
      } else if (start >= 0 && !x.hidden) atoms.add(start, line.from, WHOLE);
      const pic = o.picture && x.p; if (pic && touch(line.from, line.to)) cls.push('ed-at', ...(pic.caption ? [] : ['uncaptioned']));
      if (x.hidden) { if (start < 0 && line.from > 0) start = line.from - 1; cls.push('ed-hidden'); } else start = -1;
      attributes.class = cls.join(' '); if (x.dir) attributes.dir = x.dir; if (x.lang) attributes.lang = x.lang; deco.push(Decoration.line({ attributes }).range(line.from));
      // The editor takes one short line of bare text for the measure of all it has not drawn yet. Stars, and a line with room
      // above it, are taller than the rest: with a mark round them they are not taken, and the page does not jump.
      if (!x.hidden && line.length && (kind === 'break' || (kind === 'p' && cls.includes('apart')))) deco.push(TALL.range(line.from, line.to));
      if (x.hidden || kind === 'blank' || kind === 'break' || kind === 'props') continue;   // properties are shown as written
      if (pic) { deco.push(Decoration.replace({ widget: new Picture(pic.name, o.picture) }).range(line.from, line.from + pic.a), HIDE.range(line.from + pic.b, line.to)); atoms.add(line.from, line.from + pic.a, WHOLE); start = line.from + pic.b; }
      const lead = LEAD[kind]?.exec(line.text)?.[0].length || 0, off = x.e?.len || pic?.a || 0;
      if (li) {                                        // its sign stands before it; a dash shows as the dot it prints as, until the caret comes
        const a = line.from + li.search(/\S/); if (a > line.from) deco.push(IN.range(line.from, a)); deco.push(BEFORE.range(a, line.from + lead)); if (!/\d/.test(li)) deco.push((touch(line.from, line.to) ? SIGN : DOT).range(a, a + 1));
      } else if (lead) deco.push((touch(line.from, line.to) ? SIGN : HIDE).range(line.from, line.from + lead));
      const parts = pieces(line.text.slice(lead + off, pic ? pic.b : undefined), line.from + lead + off), raised = [...parts.filter((p) => p.kind === 'note' || p.kind === 'ref'), ...others.filter((s) => s.from >= line.from + lead + off && s.to <= line.to)].map((s) => ({ from: s.from - line.from, to: s.to - line.from, own: s.own }));
      for (const p of parts) if (p.a || p.kind === 'esc') raised.push(...tight(line.text, { ...p, from: p.from - line.from, to: p.to - line.from }));
      if (raised.length) for (const [a, b] of holds(line.text, lead + off, raised.sort((p, q) => p.from - q.from))) held.push(KEEP.range(line.from + a, line.from + b));
      for (const p of parts) {
        if ((p.kind === 'note' && !p.text.startsWith('ax-')) || p.kind === 'ref') atoms.add(p.from, p.to, WHOLE);   // the caret goes past it in one step
        if (p.kind === 'note') deco.push(Decoration.replace({ widget: new Sign('ed-mark', '', String(p.from)) }).range(p.from, p.to));
        else if (p.kind === 'ref') deco.push(Decoration.replace({ widget: new Sign('ed-ref' + (/\[\^[^\]\s]+\]$/.test(line.text.slice(0, p.from - line.from)) ? ' ed-and' : ''), o.refs?.(p.id, p.from, st) || p.id, p.id) }).range(p.from, p.to));
        else if (p.kind === 'cite') { if (!touch(p.from, p.to)) { const s = o.cite?.(p.text, st); if (s) deco.push(Decoration.replace({ widget: new Sign('ed-cite', s, p.text) }).range(p.from, p.to)); } }
        else if (p.kind === 'esc') { if (!touch(p.from, p.to)) deco.push(HIDE.range(p.from, p.from + 1)); }
        else {
          const on = touch(p.from, p.to), sign = on ? SIGN : HIDE; if (p.kind !== 'strong') deco.push(EM.range(p.from + p.a, p.to - p.b)); if (p.kind !== 'em') deco.push(STRONG.range(p.from + p.a, p.to - p.b));
          deco.push(sign.range(p.from, p.from + p.a), sign.range(p.to - p.b, p.to));
        }
      }
    }
    if (start >= 0) { const last = all.at(-1).line.to; if (last > start) atoms.add(start, last, WHOLE); }
    return { deco: Decoration.set(deco, true), held: Decoration.set(held), atoms: atoms.finish() };
  };
  return ViewPlugin.fromClass(class {
    constructor(view) { Object.assign(this, draw(view)); }
    update(u) { if (u.docChanged || u.selectionSet || u.viewportChanged || u.transactions.some((t) => t.reconfigured || t.effects.length)) Object.assign(this, draw(u.view)); }
  }, { decorations: (v) => v.deco, provide: (plugin) => [EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atoms || RangeSet.empty), EditorView.outerDecorations.of((view) => view.plugin(plugin)?.held || Decoration.none)] }); // round what every layer draws, so that none of it parts what is held
}

// The paragraph you write in, or all you have chosen: its lines are marked, and the page dims the others when you ask for it.
const HERE = Decoration.line({ class: 'ed-here' });
const ends = (line) => !line.text.trim() || line.text.startsWith('\uE000');   // an empty line, or the name of a chapter
function mark(view) {
  const { doc, selection: { main } } = view.state; let a = doc.lineAt(main.from), b = main.empty ? a : doc.lineAt(main.to);
  if (!ends(a)) while (a.number > 1 && a.from > view.viewport.from) { const l = doc.line(a.number - 1); if (ends(l)) break; a = l; }
  if (!ends(b)) while (b.number < doc.lines && b.to < view.viewport.to) { const l = doc.line(b.number + 1); if (ends(l)) break; b = l; }
  const out = []; for (const { from, to } of view.visibleRanges) for (let at = Math.max(from, a.from); at <= Math.min(to, b.to);) { const l = doc.lineAt(at); out.push(HERE.range(l.from)); at = l.to + 1; }
  return Decoration.set(out, true);
}
export const lone = ViewPlugin.fromClass(class {
  constructor(view) { this.deco = mark(view); }
  update(u) { if (u.docChanged || u.selectionSet || u.viewportChanged) this.deco = mark(u.view); }
}, { provide: (plugin) => EditorView.decorations.of((view) => view.plugin(plugin)?.deco || Decoration.none) });
