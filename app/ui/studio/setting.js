// How the words of a manuscript look while they are written: set as they will print. Paragraphs are parted by an empty
// line in the text and by an indent on the page; the signs behind italics and the rest show only where the caret is. So do
// the brackets of a link, the sign of a callout and the properties above a chapter. Only the drawing: the text stays.
import { signedNote } from './word-note.js';
import { Facet, RangeSet, RangeSetBuilder, RangeValue, StateEffect, Transaction } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType } from '../vendor/codemirror/view.js';
import { capitals, directionOf, EAST, fitOf, languageOf } from '../js/script.js';
import { again, places, indexAt, onset, propsEnd, section } from './text.js';
import { pictureIn } from './picture.js';
import {
  _scanStats, across, CALL, closed, DEF, HAS_SIGN, item, LEAD, LI,
  pieces, shown, shownName, spoken, summaryOf, UNDER, unnoted, unseen,
} from './inline.js';
export {
  _scanStats, across, CALL, closed, DEF, item, LEAD, LI,
  pieces, shown, shownName, spoken, summaryOf, UNDER, unnoted, unseen,
};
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
  // What comes after the properties: '' for words, 'empty' lines, 'notes' that stand in the margin, or 'none' at all.
  let after = ''; const rest = (n) => { let found = 'none'; for (let l; n <= doc.lines && !isOpening(l = doc.line(n)); n++) if (DEF.test(l.text)) return more(n) ? '' : 'notes'; else if (l.text.trim()) return ''; else found = 'empty'; return found; };
  for (;; line = doc.line(line.number + 1)) {
    const e = isOpening(line), t = line.text; let kind, hidden = false, extra = {};
    if (e) { kind = e.kind === 'part' ? 'part' : 'opening'; extra = { e }; run = 0; named = twice(line); props = propsAt(line.from); after = ''; }
    else if (props && line.from <= props) { kind = 'props'; run = 0; after = line.to === props ? rest(line.number + 1) : ''; if (after === 'none' || after === 'notes') extra = { lone: true }; }   // lone: no line for words comes after it, so they begin at its end
    else if (after === 'empty' && !(own >= line.from && own <= line.to)) { const last = line.number === doc.lines || isOpening(doc.line(line.number + 1)); kind = last ? 'blank' : 'gap'; hidden = !last; run = 0; }   // of the empty lines below them one is there to write in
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

function calloutAt(doc, n) {
  let head = n, end = n; const quoted = (k) => /^>/.test(doc.line(k).text);
  while (head > 1 && n - head < 200 && !CALL.test(doc.line(head).text) && quoted(head - 1)) head--;
  if (!CALL.test(doc.line(head).text)) return null;
  while (end < doc.lines && end - head < 400 && quoted(end + 1) && !CALL.test(doc.line(end + 1).text)) end++;
  return { head, end, from: doc.line(head).from, to: doc.line(end).to };
}

// ---- drawing ----
class Sign extends WidgetType {
  constructor(cls, text, data, button = null) { super(); this.cls = cls; this.text = text; this.data = data; this.button = button; }
  eq(o) { return o.cls === this.cls && o.text === this.text && o.data === this.data && o.button === this.button; }
  toDOM() {
    const s = document.createElement(this.button ? 'button' : 'span');
    if (this.button) { s.type = 'button'; s.setAttribute('aria-label', this.button); s.setAttribute('aria-expanded', 'false'); }
    s.className = this.cls; s.textContent = this.text; if (this.data) s.dataset.id = this.data; return s;
  }
  ignoreEvent() { return Boolean(this.button); }
}
class Picture extends WidgetType {
  constructor(name, draw) { super(); this.name = name; this.draw = draw; }
  eq(o) { return o.name === this.name; }
  toDOM(view) { return this.draw(this.name, view); }
  ignoreEvent() { return false; }
}
const HIDE = Decoration.replace({}), TALL = Decoration.mark({ class: 'ed-tall' }), EM = Decoration.mark({ class: 'ed-em' }), STRONG = Decoration.mark({ class: 'ed-strong' }), U = Decoration.mark({ class: 'ed-u' }), HL = Decoration.mark({ class: 'ed-hl' }), STRIKE = Decoration.mark({ class: 'ed-strike' }), SC = Decoration.mark({ class: 'ed-sc' }), SIGN = Decoration.mark({ class: 'ed-sign' }), SPACE = Decoration.mark({ class: 'ed-sp' }), BEFORE = Decoration.mark({ class: 'ed-before', inclusiveStart: true }), IN = Decoration.mark({ class: 'ed-indent' }), DOT = Decoration.replace({ widget: new Sign('ed-dot', '•') });
// The end of the last word and what closes it; one letter where a line may end between any two.
const LAST = /(?:[^\s\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Hang}\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}]{1,16}|\S\p{M}*[\u0E33\u0EB3]?[^\s\p{L}\p{N}]{0,3})$/u, STOPS = /^[^\s\p{L}\p{N}[*_<@\\=~]{0,4}/u;
const KEEP = Decoration.mark({ class: 'ed-keep', inclusiveStart: true, inclusiveEnd: true });
// What goes on behind a sign without a space: the rest of a word, and one letter where a line may end between any two.
const NEXT = /^(?:(?:(?![\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Hang}\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}])[\p{L}\p{M}\p{N}’']){1,16}|[\p{L}\p{N}]\p{M}*)?/u;
// The signs of emphasis are hidden, and a line could end at them in the middle of a word, or before its stop.
export const tight = (text, p) => (p.a || p.b ? [[p.from, p.from + p.a], [p.to - p.b, p.to]].filter(([a, b]) => b > a && /\S/.test(text[b] || '')) : p.kind === 'esc' ? [[p.from, p.to]] : []).filter(([a]) => /[^\s–—]/.test(text[a - 1] || '')).map(([from, to]) => ({ from, to, on: true }));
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
// The paragraphs among these lines in which formatting goes on from one line to the next: line number → what stands in it, by its places in the text.
function woven(doc, all) {
  const found = new Map(), goes = (kind, l) => (kind === 'q' ? /^>\s?\S/.test(l.text) && !CALL.test(l.text) : kind === 'li' ? UNDER.test(l.text) && !LI.test(l.text) : /\S/.test(l.text) && !/^(?:#{1,3}\s|>|\[\^[^\]\s]+\]:|\uE000)/.test(l.text) && !item(l.text, true, false) && !/^\s*\*\s?\*\s?\*\s*$/.test(l.text) && !pictureIn(l.text));
  const lead = (kind, l) => (kind === 'q' || kind === 'li' ? LEAD[kind].exec(l.text)?.[0].length || 0 : 0);
  let own = [], kind = null;
  const end = () => {
    if (own.length && own.some((x) => HAS_SIGN.test(x.l.text))) {
      for (let n = own.at(-1).l.number + 1, most = 60; n <= doc.lines && most--; n++) { const l = doc.line(n); if (!goes(kind, l)) break; own.push({ l, lead: lead(kind === 'q' ? 'q' : 'line', l) }); }
      const parts = across(own.map((x) => x.l.text.slice(x.lead))); if (parts) { const at = own.map((x) => x.l.from + x.lead), sum = []; let n = 0; for (const x of own) { sum.push(n); n += x.l.length - x.lead + 1; } const place = (k) => { const i = sum.findLastIndex((s) => s <= k); return at[i] + k - sum[i]; };
        own.forEach((x) => found.set(x.l.number, [])); for (const { i, ...p } of parts) found.get(own[i].l.number).push({ ...p, from: at[i] + p.from, to: at[i] + p.to, ...(p.whole && { whole: p.whole.map(place) }) }); }
    }
    own = [];
  };
  for (const x of all) {
    if (x.hidden || !['p', 'line', 'q', 'li'].includes(x.kind) || !x.line.text.trim() || (x.kind === 'q' && !goes('q', x.line))) { end(); kind = null; continue; }
    const on = own.length && x.line.number === own.at(-1).l.number + 1 && (x.kind === 'line' ? kind !== 'q' : x.kind === 'q' && kind === 'q'); if (!on) { end(); kind = x.kind; }
    own.push({ l: x.line, lead: lead(x.kind, x.line) });
  }
  end(); return found;
}
class Whole extends RangeValue {} const WHOLE = new Whole();

// The link at a place in the text, or null.
export function linkAt(state, pos) { const l = state.doc.lineAt(pos); return pieces(l.text, l.from).find((p) => p.kind === 'link' && p.from <= pos && p.to >= pos) || null; }
const redraw = StateEffect.define();

// o: { label(index, state) what stands over a chapter's name, unnamed(index, state) what stands there while it has none, titled(index, state, here) the title of the whole when that stands there; here: the caret is in it, cite(text, state), refs(id, from, state),
// picture(name, view) the picture itself, follow(target) opens what a link names, still: it is only read, so no sign ever shows }
export function setting(o = {}) {
  let naming = null;                                 // the name you are in: it keeps its size until you leave it
  // sel: the selection the signs show for. live: whether a caret counts. It does once you put it somewhere yourself; where
  // the app has put it (a chapter you have just opened) the page reads as prose. Chosen words always count.
  const draw = (view, sel, live) => {
    const st = view.state, deco = [], held = [], atoms = new RangeSetBuilder(), over = (at, all) => o.still ? () => false : (a, b) => at.ranges.some((r) => (all || !r.empty) && r.from <= b && r.to >= a), touch = over(st.selection, true), placed = over(sel, live);   // placed: what only a caret you put there opens, and not while the button is down
    const near = view.visibleRanges, from = near[0]?.from ?? 0, to = near.at(-1)?.to ?? 0, all = directions(st, lines(st, from, to)), spread = woven(st.doc, all), others = st.facet(signs).flatMap((f) => f(st));
    const wordAnchor = (p) => p.kind === 'note' && /^ax-word-(start|end) \d+\b/.test(p.text);
    const wordStarts = new Map();
    const scanTo = all[0]?.line.from ?? from;
    if (scanTo > 0) {
      const sFrom = section(st, indexAt(st, scanTo)), lo = Math.max(sFrom ? sFrom.body : 0, scanTo - 32768);
      const above = scanTo > lo ? st.doc.sliceString(lo, scanTo) : '';
      if (above.includes('ax-word-start')) {
        const startAt = Math.max(scanTo, sFrom ? sFrom.body : 0);
        for (const m of above.matchAll(/<!-- ax-word-(start|end) (\d+)(?: |-->)/g)) {
          if (m[1] === 'start') wordStarts.set(m[2], startAt);
          else wordStarts.delete(m[2]);
        }
      }
    }
    let hang = [];                                   // how far in the last item stands: its class, and the room for its number
    let start = -1;                                  // the end of the last line that shows, while hidden ones follow it
    let fold = null, call = null;                    // the properties of the chapter we are in, the callout we are in
    for (const x of all) {
      const { line, kind } = x, cls = ['ed-' + kind], attributes = {};
      if (kind === 'p' && ['p', 'line', 'picture'].includes(x.prev)) cls.push('ind'); if (x.prev === 'opening' && !x.hidden) attributes['data-first'] = '';
      const li = kind === 'li' && LI.exec(line.text)[0], deep = li ? Math.min(3, li.slice(0, li.search(/\S/)).replace(/\t/g, '  ').length >> 1) : 0; if (li) { const n = /\d+/.exec(li)?.[0].length || 0; hang = [deep && 'deep' + deep, n > 2 ? `--sign: calc(${n}ch + .62em)` : n && '--sign: 1.8em']; } const goesOn = kind === 'line' && x.li; if (goesOn) cls.push('in-li'); if (li || goesOn) { if (hang[0]) cls.push(hang[0]); if (hang[1]) attributes.style = hang[1]; }
      const own = (k) => k === 'q' || k === 'li'; if (own(kind) ? x.prev !== kind && ['p', 'line', 'h', 'q', 'li'].includes(x.prev) : kind === 'p' && own(x.prev)) cls.push('apart');   // a list and a quotation stand clear of what is round them
      if (kind === 'opening' || kind === 'part') {
        const name = line.from + x.e.len, i = st.field(places).indexOf(x.e), label = o.label?.(i, st) || ''; attributes.role = 'heading'; attributes['aria-level'] = '2'; if (label) attributes['data-label'] = label;
        const touched = touch(line.from, line.to), called = name === line.to ? o.titled?.(i, st, touched) : null, words = line.text.slice(x.e.len) || called || o.unnamed?.(i, st) || '', here = !o.still && st.selection.main.head >= line.from && st.selection.main.head <= line.to; if (here ? naming?.i !== i : naming?.i === i) naming = here ? { i, words } : null; Object.assign(attributes, capitals(here ? line.text.slice(x.e.len) : words)); if (attributes['data-capitals'] == null) delete attributes['data-capitals'];
        attributes.style = `--fit: ${fitOf(here ? naming.words : words)}`;
        if (i > 0 && st.field(places)[i - 1].kind !== 'part') attributes['data-after'] = '';   // behind the words of another chapter
        if (name === line.to) { cls.push('unnamed'); if (called && !touched) cls.push('titled'); attributes['data-name'] = called || o.unnamed?.(i, st) || ''; }
        atoms.add(start >= 0 ? start : Math.max(0, line.from - 1), name, WHOLE); deco.push(HIDE.range(line.from, name));
      } else if (start >= 0 && !x.hidden) atoms.add(start, line.from, WHOLE);
      const pic = o.picture && x.p; if (pic && touch(line.from, line.to)) cls.push('ed-at', ...(pic.caption ? [] : ['uncaptioned']));
      if (kind === 'props') {
        if (!fold || line.from > fold.end) { const s = section(st, indexAt(st, line.from)), end = propsEnd(st, s), open = placed(s.body, all.some((y) => y.lone && y.line.to === end) ? end - 1 : end); fold = { body: s.body, end, open, says: open ? '' : summaryOf(st.sliceDoc(s.body, end)) }; }
        if (!fold.open && x.lone) { cls[0] = 'ed-p'; deco.push(HIDE.range(line.from, line.to)); atoms.add(line.from, line.to, WHOLE); }   // an empty line, as in any chapter without words
        else if (!fold.open) { if (line.from === fold.body && fold.says) { cls.push('ed-fold'); deco.push(Decoration.replace({ widget: new Sign('ed-says', fold.says) }).range(line.from, line.to)); } else { cls.push('ed-hidden'); attributes['aria-hidden'] = 'true'; } }
      }
      let remark = null;                             // a callout, and whether this is its first line
      if (kind === 'q') { if (!call || line.number > call.end || line.number < call.head) call = calloutAt(st.doc, line.number); if (call) { remark = call; cls.push('ed-callout'); if (line.number === call.head) cls.push('ed-callout-head'); } } else call = null;
      if (x.hidden) { if (start < 0 && line.from > 0) start = line.from - 1; cls.push('ed-hidden'); } else start = -1;
      attributes.class = cls.join(' '); if (x.dir) attributes.dir = x.dir; if (x.lang) attributes.lang = x.lang; deco.push(Decoration.line({ attributes }).range(line.from));
      // The editor takes one short line of bare text for the measure of all it has not drawn yet. Stars, and a line with room
      // above it, are taller than the rest: with a mark round them they are not taken, and the page does not jump.
      if (!x.hidden && line.length && (kind === 'break' || (kind === 'p' && cls.includes('apart')))) deco.push(TALL.range(line.from, line.to));
      if (x.hidden || kind === 'blank' || kind === 'break' || kind === 'props') continue;   // properties are shown as written
      if (pic) { deco.push(Decoration.replace({ widget: new Picture(pic.name, o.picture) }).range(line.from, line.from + pic.a), HIDE.range(line.from + pic.b, line.to)); atoms.add(line.from, line.from + pic.a, WHOLE); start = line.from + pic.b; }
      const lead = LEAD[kind]?.exec(line.text)?.[0].length || 0;
      const called = remark && line.number === remark.head ? CALL.exec(line.text)[0].length : 0, off = x.e?.len || pic?.a || (called ? called - lead : 0);
      if (called > lead) deco.push((placed(remark.from, remark.to) ? SIGN : HIDE).range(line.from + lead, line.from + called));
      if (li) {                                        // its sign stands before it; a dash shows as the dot it prints as, until the caret comes
        const a = line.from + li.search(/\S/); if (a > line.from) deco.push(IN.range(line.from, a)); deco.push(BEFORE.range(a, line.from + lead)); if (!/\d/.test(li)) deco.push((touch(line.from, line.to) ? SIGN : DOT).range(a, a + 1));
      } else if (lead) deco.push((touch(line.from, line.to) || (called && placed(remark.from, remark.to)) ? SIGN : HIDE).range(line.from, line.from + lead));
      const openPara = !x.e && !pic && !remark && (kind === 'p' || kind === 'li' || (kind === 'q' && x.prev !== 'q'));
      const parts = spread.get(line.number) || pieces(line.text.slice(lead + off, pic ? pic.b : undefined), line.from + lead + off, [], { open: openPara }), raised = [...parts.filter((p) => (p.kind === 'note' && !wordAnchor(p)) || p.kind === 'ref'), ...others.filter((s) => s.from >= line.from + lead + off && s.to <= line.to)].map((s) => ({ from: s.from - line.from, to: s.to - line.from, own: s.own }));
      for (const p of parts) if (p.a || p.b || p.kind === 'esc') raised.push(...tight(line.text, { ...p, from: p.from - line.from, to: p.to - line.from }));
      if (raised.length) for (const [a, b] of holds(line.text, lead + off, raised.sort((p, q) => p.from - q.from))) held.push(KEEP.range(line.from + a, line.from + b));
      const spaced = new Set(), markSpace = (at) => { const k = at - line.from; if (!spaced.has(at) && line.text[k] === ' ' && line.text[k + 1] !== ' ') { spaced.add(at); deco.push(SPACE.range(at, at + 1)); } };
      for (const p of parts) {
        if (wordAnchor(p)) {
          const [, side, id] = /^ax-word-(start|end) (\d+)/.exec(p.text);
          if (side === 'start') wordStarts.set(id, p.to); else wordStarts.delete(id);
          atoms.add(p.from, p.to, WHOLE); deco.push(HIDE.range(p.from, p.to)); markSpace(p.to); continue;
        }
        if (p.kind === 'note' && p.text.startsWith('Word')) {
          const signed = signedNote(p.text, line.text.slice(p.to - line.from));
          if (signed?.parent != null) { atoms.add(p.from, p.to, WHOLE); deco.push(HIDE.range(p.from, p.to)); markSpace(p.to); continue; }
          const began = signed && wordStarts.get(signed.key);
          if (began != null && began < p.from) deco.push(Decoration.mark({ class: 'ed-commented' }).range(began, p.from));
        }
        if ((p.kind === 'note' && !p.text.startsWith('ax-')) || p.kind === 'ref') atoms.add(p.from, p.to, WHOLE);   // the caret goes past it in one step
        if (p.kind === 'note') {
          const button = o.still && !p.text.startsWith('ax-') ? (p.text.startsWith('Word') ? 'Comment' : 'Note to self') : null;
          deco.push(Decoration.replace({ widget: new Sign('ed-mark', '', String(p.from), button) }).range(p.from, p.to)); markSpace(p.to);
        }
        else if (p.kind === 'ref') {
          const num = o.refs?.(p.id, p.from, st) || p.id;
          deco.push(Decoration.replace({ widget: new Sign('ed-ref' + (/\[\^[^\]\s]+\]$/.test(line.text.slice(0, p.from - line.from)) ? ' ed-and' : ''), num, p.id, o.still ? 'Footnote ' + num : null) }).range(p.from, p.to)); markSpace(p.to);
        }
        else if (p.kind === 'cite') { if (!touch(p.from, p.to)) { const s = o.cite?.(p.text, st); if (s) { deco.push(Decoration.replace({ widget: new Sign('ed-cite', s, p.text) }).range(p.from, p.to)); markSpace(p.to); } } }
        else if (p.kind === 'esc') { if (!placed(p.from, p.to)) deco.push(HIDE.range(p.from, p.from + 1)); }
        else if (p.kind === 'link') {
          const on = placed(p.from, p.to), sign = on ? SIGN : HIDE, a = p.from + p.a, b = p.to - p.b;
          deco.push(Decoration.mark({ class: 'ed-link wl', attributes: { 'data-link': p.target } }).range(a, b), sign.range(p.from, a), sign.range(b, p.to));
          if (!on) markSpace(p.to);
          const at = !on && st.sliceDoc(p.from, p.from + 2) === '[[' && st.sliceDoc(a, b).indexOf('#'); if (at > 0) deco.push(Decoration.replace({ widget: new Sign('ed-sub', ' › ') }).range(a + at, a + at + (st.sliceDoc(a + at + 1, a + at + 2) === '^' ? 2 : 1)));
        }
        else {
          const on = placed(...(p.whole || [p.from, p.to])), sign = on ? SIGN : HIDE, a = p.from + p.a, b = p.to - p.b;
          if (b > a) {
            if (p.kind === 'em' || p.kind === 'both') deco.push(EM.range(a, b));
            if (p.kind === 'strong' || p.kind === 'both') deco.push(STRONG.range(a, b));
            if (p.kind === 'u') deco.push(U.range(a, b));
            if (p.kind === 'mark') deco.push(HL.range(a, b));
            if (p.kind === 'strike') deco.push(STRIKE.range(a, b));
            if (p.kind === 'sc') deco.push(SC.range(a, b));
          }
          if (p.a) deco.push(sign.range(p.from, a));
          if (p.b) { deco.push(sign.range(b, p.to)); if (!on) markSpace(p.to); }
        }
      }
    }
    if (wordStarts.size && to < st.doc.length) {
      for (const [id, began] of wordStarts) {
        const sEnd = section(st, indexAt(st, began)), hi = Math.min(sEnd ? sEnd.end : st.doc.length, to + 32768);
        const cap = Math.min(to, sEnd ? sEnd.end : to);
        if (began < cap && hi > to && st.doc.sliceString(to, hi).includes(`<!-- ax-word-end ${id} `)) {
          deco.push(Decoration.mark({ class: 'ed-commented' }).range(began, cap));
        }
      }
    }
    if (start >= 0) { const last = all.at(-1).line.to; if (last > start) atoms.add(start, last, WHOLE); }
    return { deco: Decoration.set(deco, true), held: Decoration.set(held), atoms: atoms.finish() };
  };
  const drawn = ViewPlugin.fromClass(class {
    constructor(view) {
      this.sel = view.state.selection; this.live = this.yours = this.down = this.waits = false;
      Object.assign(this, draw(view, this.sel, this.live)); const page = view.dom.ownerDocument.defaultView;
      this.up = () => { if (!this.down) return; this.down = false; if (this.waits) { this.waits = false; page.setTimeout(() => view.dom.isConnected && view.dispatch({ effects: redraw.of(null) })); } };
      for (const e of ['pointerup', 'pointercancel', 'dragend']) page.addEventListener(e, this.up, true); page.addEventListener('blur', this.up); this.page = page;
    }
    update(u) {
      if (!(u.docChanged || u.selectionSet || u.viewportChanged || u.transactions.some((t) => t.reconfigured || t.effects.length))) return;
      if (u.selectionSet) this.yours = u.transactions.some((t) => t.annotation(Transaction.userEvent) !== undefined);
      // While the button is down nothing opens or closes: what you press must not move away under the pointer.
      if (!this.down) { this.sel = u.state.selection; this.live = this.yours; } else { if (u.docChanged) this.sel = this.sel.map(u.changes); if (u.selectionSet) this.waits = true; }
      Object.assign(this, draw(u.view, this.sel, this.live));
    }
    destroy() { for (const e of ['pointerup', 'pointercancel', 'dragend']) this.page.removeEventListener(e, this.up, true); this.page.removeEventListener('blur', this.up); }
  }, { eventObservers: { pointerdown(e) { if (e.button === 0) { this.down = true; if (!this.yours) { this.yours = true; this.waits = true; } } } }, decorations: (v) => v.deco, provide: (plugin) => [EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atoms || RangeSet.empty), EditorView.outerDecorations.of((view) => view.plugin(plugin)?.held || Decoration.none)] }); // round what every layer draws, so that none of it parts what is held
  if (!o.follow) return drawn;
  // Alt Enter, or a press with Ctrl (⌘), opens what the link names.
  const open = (view, pos) => { const p = linkAt(view.state, pos); if (p) o.follow(p.target); return !!p; };
  return [drawn, keymap.of([{ key: 'Alt-Enter', run: (view) => open(view, view.state.selection.main.head) }]), EditorView.domEventHandlers({
    mousedown(e, view) { if (e.button !== 0 || !(e.ctrlKey || e.metaKey) || !e.target.closest?.('.ed-link')) return false; if (!open(view, view.posAtDOM(e.target.closest('.ed-link')))) return false; e.preventDefault(); return true; },
  })];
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
