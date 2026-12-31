// The manuscript as one text. Every part and chapter begins with a line of its own: a mark nobody sees, then its name.
// The mark carries the chapter's number, which is its name in the archive and never changes, wherever the chapter goes.
// Moving, adding and removing chapters are then ordinary changes of the text, and one undo takes any of them back.
import { pictureIn } from './picture.js';
import { Annotation, EditorSelection, EditorState, Facet, StateEffect, StateField, Text, Transaction } from '../vendor/codemirror/state.js';
import { invertedEffects, isolateHistory } from '../vendor/codemirror/commands.js';

// Characters from the private area, so that no search and no reader ever meets them.
const OPEN = '\uE000', CLOSE = '\uE001', KIND = { part: '\uE002', chapter: '\uE003' }, KEPT = '\uE004', DIGIT = 0xE010;
const MARK = /^\uE000([\uE002\uE003])([\uE010-\uE019]+)\uE001/, MARKS = /\uE000[\uE002\uE003][\uE010-\uE019]+\uE001/g;
const LINES = /\r\n?|\n/;
export const markOf = (kind, n) => OPEN + KIND[kind] + [...String(n)].map((d) => String.fromCharCode(DIGIT + +d)).join('') + CLOSE;
export const unmarked = (s) => s.replace(MARKS, '');
// The names of chapters and parts as headings, for a program that sets them.
export const named = (s) => s.replace(/^\uE000[\uE002\uE003][\uE010-\uE019]+\uE001(.*)$/gm, (m, name) => (name.trim() ? `\n# ${name}\n` : ''));
// As it leaves by the clipboard: without the marks, but a line of somebody's own that begins like one stays whole.
export const copied = (s) => s.split('\n').map((l) => /^\uE004+\uE000/.test(l) ? l.slice(1) : unmarked(l)).join('\n');
const readMark = (line) => { const m = MARK.exec(line); return m && { kind: m[1] === KIND.part ? 'part' : 'chapter', n: Number([...m[2]].map((c) => c.charCodeAt(0) - DIGIT).join('')), len: m[0].length }; };
const oneLine = (s) => unmarked(String(s ?? '')).replace(/\s*(\r\n?|\n)\s*/g, ' ');
// A line of somebody's text that happens to begin like a mark is told apart, and given back as it was.
const guard = (s) => s.replace(/^(\uE004*)\uE000/gm, KEPT + '$1' + OPEN), unguard = (s) => s.replace(/^\uE004(\uE004*\uE000)/gm, '$1');

// ---- from the archive and back ----
// manuscript: { parts: [{ n, title }], chapters: [{ n, title, part, … }] } in reading order -> [{ kind, n, title }]
export function orderOf(manuscript) {
  const parts = manuscript.parts || [], out = []; let next = 0;
  const upTo = (n) => { const i = parts.findIndex((p) => p.n === n); while (next <= i) out.push({ kind: 'part', n: parts[next].n, title: parts[next++].title || '' }); };
  for (const c of manuscript.chapters || []) { if (c.part != null) upTo(c.part); out.push({ kind: 'chapter', n: c.n, title: c.title || '' }); }
  while (next < parts.length) out.push({ kind: 'part', n: parts[next].n, title: parts[next++].title || '' });
  return out;
}
/** What a manuscript is called until you name it: grey where you name it. */
export const UNTITLED = 'Untitled';
export const nn = (n) => String(n).padStart(2, '0');
// texts: { "<nn>": string }. A chapter's own line endings are remembered by the caller (see endings).
export function join(order, texts) {
  const lines = [];
  for (const e of order) { lines.push(markOf(e.kind, e.n) + oneLine(e.title)); if (e.kind === 'chapter') lines.push(...guard(texts[nn(e.n)] ?? '').split(LINES)); }
  return Text.of(lines.length ? lines : ['']);
}
export const endings = (text) => /\r\n/.test(text) && !/(^|[^\r])\n/.test(text) ? '\r\n' : '\n';

// ---- where parts and chapters stand ----
const scan = (doc, from, to, add) => { for (let l = doc.lineAt(from); ; l = doc.line(l.number + 1)) { const m = l.text.charCodeAt(0) === 0xE000 && readMark(l.text); if (m) add({ ...m, pos: l.from }); if (l.to >= to || l.number === doc.lines) return; } };
export const places = StateField.define({
  create(state) { const out = []; let pos = 0; for (const line of state.doc.iterLines()) { const m = line.charCodeAt(0) === 0xE000 && readMark(line); if (m) out.push({ ...m, pos }); pos += line.length + 1; } return out; },
  update(value, tr) {
    if (!tr.docChanged) return value;
    const ch = []; tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => ch.push([fromA, toA, fromB, toB]));
    const out = value.filter((e) => !ch.some(([a, b]) => a < e.pos + e.len && b > e.pos)).map((e) => { const pos = tr.changes.mapPos(e.pos, 1); return pos === e.pos ? e : { ...e, pos }; });
    const have = new Set(out.map((e) => e.pos)); let more = false;
    for (const [, , a, b] of ch) if (b > a) scan(tr.newDoc, a, b, (e) => { if (!have.has(e.pos)) { have.add(e.pos); out.push(e); more = true; } });
    return more ? out.sort((x, y) => x.pos - y.pos) : out;
  },
});
// The last one that begins at or before a position.
export function indexAt(state, pos) { const l = state.field(places); let lo = 0, hi = l.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (l[m].pos <= pos) lo = m; else hi = m - 1; } return l.length ? lo : -1; }
// One part or chapter: its mark at `pos`, its name from `name` to `head`, its words from `body` to `end`.
export function section(state, i) {
  const l = state.field(places), e = l[i]; if (!e) return null;
  const line = state.doc.lineAt(e.pos), end = i + 1 < l.length ? l[i + 1].pos - 1 : state.doc.length;
  return { i, kind: e.kind, n: e.n, pos: e.pos, name: e.pos + e.len, head: line.to, body: Math.min(line.to + 1, end), end, title: line.text.slice(e.len) };
}
export const sections = (state) => state.field(places).map((_, i) => section(state, i));
export const sectionOf = (state, kind, n) => { const i = state.field(places).findIndex((e) => e.kind === kind && e.n === n); return i < 0 ? null : section(state, i); };
export const bodyOf = (state, s, ending = '\n') => { const t = unguard(state.doc.sliceString(s.body, s.end, '\n')); return ending === '\n' ? t : t.replaceAll('\n', ending); };
// The heading at the head of a chapter that says its name once more, as in a file from Obsidian: its line, or null. It stays in the
// file and is not shown, as it is not exported. One you write yourself shows for as long as the caret is in it.
const plainly = (t) => t.replace(/[*_]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
// line: (i) -> the i-th line of the chapter, or null after its last. -> which one it is, or -1.
function twice(line, title) {
  let i = 0, t = line(0); if (!title.trim()) return -1; const down = () => { t = line(++i); };
  if (t === '---') { do { if (i > 80) return -1; down(); } while (t != null && !/^---\s*$/.test(t)); down(); }   // its properties
  while (t != null && !t.trim()) down();
  const m = t == null ? null : /^#\s+(\S.*?)\s*#*\s*$/.exec(t); return m && line(i + 1) != null && plainly(m[1]) === plainly(title) ? i : -1;
}
export function again(state, s) {
  const doc = state.doc; if (!s || s.kind !== 'chapter' || s.end <= s.body) return null; const n = doc.lineAt(s.body).number, last = doc.lineAt(s.end).number;
  const i = twice((k) => (n + k > last ? null : doc.line(n + k).text), s.title); return i < 0 ? null : doc.line(n + i);
}
// Where the words of a chapter begin in its file: after that heading, if there is one. Where only footnotes follow it, that is
// the line left for words above them, once there is one.
export function onset(state, s) {
  const named = again(state, s); if (!named) { const p = propsEnd(state, s); return p && p < s.end ? p + 1 : p || s.body; }   // below its properties
  let l = named; do l = state.doc.line(l.number + 1); while (!l.text.trim() && l.to < s.end);
  return (l.number - named.number > 2 && /^\[\^[^\]\s]+\]:(\s|$)/.test(l.text) ? state.doc.line(l.number - 2) : l).from;
}
// The heading and the empty lines after it, while they are not shown: { from, to }, or null.
export function unseen(state, s) {
  const l = again(state, s); return l && !state.selection.ranges.some((r) => [r.anchor, r.head].some((p) => p >= l.from && p <= l.to)) ? { from: l.from, to: onset(state, s) } : null;
}
// The same in the words of one chapter: how far in they begin.
export function onsetIn(text, title) {
  const l = text.split('\n'), i = twice((k) => l[k] ?? null, title); if (i < 0) return 0;
  let k = i + 1; while (k < l.length - 1 && !l[k].trim()) k++; return l.slice(0, k).reduce((n, x) => n + x.length + 1, 0);
}
// The words of a chapter by themselves, without that heading and the empty lines after it.
export function unheaded(text, title) {
  const l = text.split(/\r?\n/), i = twice((k) => l[k] ?? null, title); if (i < 0) return text;
  let k = i + 1; while (k < l.length - 1 && !l[k].trim()) k++; return [...l.slice(0, i), ...l.slice(k)].join('\n');
}

// The properties at the head of a chapter that came from Obsidian (`---`, lines of `key: value`, `---`): where the last
// of them ends, or 0. They are not words of the book: no scene begins in them, and they are set small.
export function propsEnd(state, s) {
  const doc = state.doc; if (!s || s.kind !== 'chapter' || s.end <= s.body) return 0; const top = doc.lineAt(s.body);
  if (top.text !== '---' || top.number === doc.lines || !/^[A-Za-z_][\w -]{0,40}:(\s|$)/.test(doc.line(top.number + 1).text)) return 0;
  for (let n = top.number + 1; n <= Math.min(doc.lines, top.number + 80); n++) {
    const l = doc.line(n); if (l.from >= s.end) break; if (/^---[ \t]*$/.test(l.text)) return l.to;
    if (l.text.trim() && !/^([A-Za-z_][\w -]{0,40}:|[ \t]|- |#)/.test(l.text)) break;
  }
  return 0;
}
// The structure as the archive takes it. more: what is known about a chapter besides its name.
export const structure = (state, more = new Map()) => sections(state).map((s) => s.kind === 'part' ? { part: s.n, title: s.title } : { ...more.get(s.n), n: s.n, title: s.title });

// ---- what typing may not touch ----
export const structural = Annotation.define();
// Gives a new chapter its number, which no chapter of this manuscript has had. Without it: the next one after those that are here.
export const fresh = Facet.define({ combine: (v) => v[0] ?? null });
const newChapter = (state) => state.facet(fresh)?.() ?? 1 + Math.max(0, ...state.field(places).filter((e) => e.kind === 'chapter').map((e) => e.n));
// The mark and the line break before it stay; so does the break after a name. When a deletion runs over a whole
// opening, the name stays too: the words go, the chapters remain.
function kept(tr) {
  if (tr.annotation(structural) || over(tr)) return true;
  const out = []; let last = -1; tr.changes.iterChangedRanges((from, to) => { last = shield(tr.startState, from, to, out, last); }); return out.length ? out : true;
}
function shield(st, from, to, out, last = -1) {
  const l = st.field(places);
  for (let i = Math.max(0, indexAt(st, from)); i < l.length && l[i].pos - 1 <= to; i++) {
      if (i <= last) continue; const e = l[i], head = st.doc.lineAt(e.pos).to, start = Math.max(0, e.pos - 1), u = e.kind === 'chapter' ? unseen(st, section(st, i)) : null, next = Math.min(st.doc.length, head + 1), bare = u && !st.doc.sliceString(next, u.from).trim() && ![st.selection.main.anchor, st.selection.main.head].some((p) => p >= next && p < u.from), after = bare ? u.to : next; last = i;
      if (from <= start && to >= head) out.push(start, after); else { out.push(start, e.pos + e.len); if (e.kind === 'chapter') out.push(head, after); }
      if (u && !bare) out.push(u.from - 1, u.to);   // below its properties, which are yours to change, and so is the line above it that you have just emptied
    }
  return last;
}
// Words put in place of a selection that begins at the very end of a name: nothing of the name is chosen, so they stand
// where the chosen words stood. And where it begins at the very end of a chapter, they stand there (edge); where it begins
// above a heading that is not shown and runs over it, they stand above it (above). -> { from, to, ins, edge, above } or null.
function over(tr) {
  let n = 0, x = null; tr.changes.iterChanges((from, to, _a, _b, ins) => { n++; x = { from, to, ins }; }); if (n !== 1 || !x.ins.length || x.to <= x.from) return null;
  const st = tr.startState, e = section(st, indexAt(st, x.from)); if (!e) return null; const edge = x.from !== e.head && x.from === e.end && x.to > e.end, u = unseen(st, e), above = !!u && x.from > e.head && x.from < u.from && x.to >= u.from; return edge || above || (x.from === e.head && x.to > e.head) ? { ...x, edge, above } : null;
}
// The caret never stands before a name or inside its mark, a name stays on one line, and no mark comes in with pasted text.
const clear = (doc, p) => { const l = doc.lineAt(p), m = l.text.charCodeAt(0) === 0xE000 && readMark(l.text); return m ? Math.max(p, l.from + m.len) : p; };
const cleared = (doc, sel) => sel.ranges.every((r) => clear(doc, r.anchor) === r.anchor && clear(doc, r.head) === r.head) ? null : EditorSelection.create(sel.ranges.map((r) => EditorSelection.range(clear(doc, r.anchor), clear(doc, r.head))), sel.mainIndex);
// Paragraphs pasted where a chapter has its name are the chapter's words. At the name of a part they are the words of its
// first chapter, and of a new one when it has none. Only a first line that reads as a name becomes
// one, and only where there is none yet. -> [the name, the words], or null for a single line, or a name broken over two or three.
const TITLE = 100;
function parted(was, empty) {
  const l = unmarked(was).split(LINES); while (l.length && !l[0].trim()) l.shift(); while (l.length && !l.at(-1).trim()) l.pop(); if (l.length < 2) return null;
  const first = l[0].trim(), ends = /[.,;:…"”'’»\-–—。、，；：」』]$/, short = first.length <= TITLE && !ends.test(first) && !ends.test(first.replace(/(?:\[\^[^\]]*\]|[*_)\]])+$/, '')), name = empty && short && (!l[1].trim() || l[1].length > TITLE);
  if (short && l.length < 4 && l.every((x) => x.trim()) && l.join(' ').length <= TITLE) return null; if (name) { l.shift(); while (!l[0].trim()) l.shift(); }
  return [name ? first : '', l.join('\n')];
}
function instead(tr, { from, to, ins, edge, above }) {
  const st = tr.startState, first = edge || above ? from : clear(st.doc, from + 1), e = section(st, indexAt(st, first)), at = !above && first === e.body && first > e.head ? unseen(st, e)?.to ?? first : first, was = ins.toString(), out = [], cuts = []; shield(st, from, to, out); let pos = at;
  const two = at <= e.head && e.kind === 'chapter' && e.body > e.head && parted(was, false), text = st.toText(two ? two[1] : at <= e.head ? oneLine(was) : unmarked(was)), put = two ? onset(st, e) : at, gap = two && st.doc.sliceString(Math.min(e.end, Math.max(put, to)), e.end).trim() ? '\n\n' : '';
  for (let i = 0; i < out.length; i += 2) { if (Math.min(to, out[i]) > pos) cuts.push({ from: pos, to: Math.min(to, out[i]) }); pos = Math.max(pos, out[i + 1]); } if (to > pos) cuts.push({ from: pos, to });
  const changes = st.changes([...cuts, { from: put, insert: text.append(st.toText(gap)) }]); return { changes, selection: { anchor: changes.mapPos(put, -1) + text.length }, userEvent: tr.annotation(Transaction.userEvent) || 'input', scrollIntoView: true };
}
// The words chosen from below a name are taken away: the caret stays where they stood, and never comes to the end of the name,
// where what you write next would be part of it.
function below(tr, sel) {
  const { from, empty } = tr.startState.selection.main, was = !empty && section(tr.startState, indexAt(tr.startState, from)); if (!was || from <= was.head || !sel.main.empty || sel.ranges.length > 1) return null;
  const to = tr.changes.mapPos(from, 1), at = sel.main.head; return at < to && at === tr.changes.mapPos(was.head, -1) ? EditorSelection.cursor(to) : null;
}
const reordered = StateEffect.define();
const trackReorder = invertedEffects.of((tr) => {
  const m = tr.effects.find((e) => e.is(reordered));
  if (m) return [reordered.of(m.value)];
  return tr.annotation(structural) && tr.docChanged ? [reordered.of(null)] : [];
});
const placesSig = (st) => st.field(places).map((e) => (e.kind === 'part' ? 'p' : 'c') + e.n).join(',');
const kindsSig = (st) => placesSig(st).split(',').sort().join(',');
function findMovedChapter(oldState, newState) {
  const a = oldState.field(places).filter((e) => e.kind === 'chapter').map((e) => e.n);
  const b = newState.field(places).filter((e) => e.kind === 'chapter').map((e) => e.n);
  let best = null, bestDist = 0;
  for (let i = 0; i < b.length; i++) {
    const j = a.indexOf(b[i]), d = Math.abs(i - j);
    if (d > bestDist) { bestDist = d; best = b[i]; }
  }
  return best ?? b[0] ?? null;
}
function inProse(state, pos) {
  const s = section(state, indexAt(state, Math.min(pos, state.doc.length)));
  return s && s.kind === 'chapter' && pos >= s.body ? { n: s.n, off: pos - s.body } : null;
}
function proseAt(state, ref) {
  const s = ref && sectionOf(state, 'chapter', ref.n);
  return s ? Math.min(s.end, Math.max(s.body, s.body + ref.off)) : null;
}
function movedFirstLine(tr) {
  const movedN = tr.effects.find((e) => e.is(reordered))?.value ?? findMovedChapter(tr.startState, tr.state);
  const ch = (movedN != null && sectionOf(tr.state, 'chapter', movedN))
    || sections(tr.state).find((s) => s.kind === 'chapter');
  return ch ? onset(tr.state, ch) : null;
}
function sameRange(oldState, newState, oldRange, newRange) {
  if (newRange.empty) return true;
  if (oldRange.empty) return false;
  if (newRange.to - newRange.from !== oldRange.to - oldRange.from) return false;
  const oldFromSec = section(oldState, indexAt(oldState, oldRange.from));
  const oldToSec = section(oldState, indexAt(oldState, oldRange.to));
  const newFromSec = section(newState, indexAt(newState, newRange.from));
  const newToSec = section(newState, indexAt(newState, newRange.to));
  if (oldFromSec?.kind !== newFromSec?.kind || oldFromSec?.n !== newFromSec?.n) return false;
  if (oldToSec?.kind !== newToSec?.kind || oldToSec?.n !== newToSec?.n) return false;
  return newState.sliceDoc(newRange.from, newRange.to) === oldState.sliceDoc(oldRange.from, oldRange.to);
}
function guardOrderSelection(tr) {
  const newSel = tr.newSelection;
  if (newSel.ranges.every((r) => r.empty)) return null;
  const oldSel = tr.startState.selection;
  const kept = newSel.ranges.map((r, i) => {
    const prev = oldSel.ranges[i] || oldSel.main;
    return sameRange(tr.startState, tr.state, prev, r) ? r : EditorSelection.cursor(clear(tr.newDoc, r.head));
  });
  if (kept.every((r, i) => r === newSel.ranges[i])) return null;
  return EditorSelection.create(kept, newSel.mainIndex);
}
export function orderSelectionAfter(tr) {
  if (!tr?.docChanged) return null;
  const hist = tr.isUserEvent('undo') || tr.isUserEvent('redo');
  const orderChanged = placesSig(tr.startState) !== placesSig(tr.state);
  const isOrder = tr.annotation(structural)
    || tr.effects.some((e) => e.is(reordered))
    || (hist && orderChanged);
  if (!isOrder) return null;
  const guarded = guardOrderSelection(tr);
  const baseSel = guarded || tr.newSelection;
  if (!hist || !orderChanged) return guarded;
  // Joined, split, taken away or begun is no move: the caret stays where that was done.
  if (kindsSig(tr.startState) !== kindsSig(tr.state)) return guarded;
  if (!baseSel.main.empty) return guarded;
  // On undo/redo of a chapter or part move, keep the caret in prose where it stood before the move,
  // never in a title; if it had no place in prose, land on the first line of the chapter that moved.
  const oldProse = inProse(tr.startState, tr.startState.selection.main.head);
  const newProse = inProse(tr.state, baseSel.main.head);
  let target = null;
  if (tr.isUserEvent('redo')) {
    target = proseAt(tr.state, oldProse) ?? movedFirstLine(tr);
  } else {
    target = newProse ? baseSel.main.head : (movedFirstLine(tr) ?? proseAt(tr.state, oldProse));
  }
  if (target == null) return guarded;
  const safePos = clear(tr.newDoc, target);
  if (safePos === baseSel.main.head && baseSel.ranges.length === 1) return guarded;
  return EditorSelection.cursor(safePos);
}
function emptiesWholeChapter(tr) {
  if (!tr.docChanged || tr.annotation(structural)) return false;
  if (!(tr.isUserEvent('delete') || tr.isUserEvent('input')) || tr.isUserEvent('input.replace')) return false;
  for (const sOld of sections(tr.startState)) {
    if (sOld.kind !== 'chapter') continue;
    if (!bodyOf(tr.startState, sOld).trim()) continue;
    const sNew = sectionOf(tr.state, 'chapter', sOld.n);
    if (sNew && !bodyOf(tr.state, sNew).trim()) return true;
  }
  return false;
}
const tidy = EditorState.transactionFilter.of((tr) => {
  if (tr.annotation(structural)) {
    const safe = orderSelectionAfter(tr);
    return safe ? [tr, { selection: safe, sequential: true }] : tr;
  }
  const safeOrder = orderSelectionAfter(tr);
  if (safeOrder) return [tr, { selection: safeOrder, sequential: true }];
  const st = tr.startState;
  const isolate = (res) => {
    if (!emptiesWholeChapter(tr)) return res;
    const list = Array.isArray(res) ? res : [res];
    return [{ annotations: isolateHistory.of('before') }, ...list, { annotations: isolateHistory.of('after') }];
  };
  if (tr.docChanged) {
    const x = over(tr); if (x) return isolate(instead(tr, x)); const specs = []; let odd = false, into = null;
    tr.changes.iterChanges((from, to, _a, _b, ins) => {
      const at = clear(st.doc, from), e = section(st, indexAt(st, at)), named = e && at >= e.name && at <= e.head, was = ins.toString();
      const before = named && st.doc.sliceString(e.name, at).trim(), behind = named && st.doc.sliceString(Math.min(Math.max(at, to), e.head), e.head).trim();
      const home = named && ins.lines > 1 && (e.kind === 'chapter' ? e : section(st, e.i + 1)), has = home?.kind === 'chapter', two = named && ins.lines > 1 && (!has || home.body > home.head) && parted(was, !before && !behind);
      const now = two ? two[0] : named ? oneLine(was.replace(before ? /^$/ : /^\s*\n\s*/, '').replace(behind ? /^$/ : /\s*\n\s*$/, '')) : unmarked(was);
      if (two && has) { const gap = tr.newDoc.sliceString(tr.changes.mapPos(home.body, -1), tr.changes.mapPos(home.end, 1)).trim() ? '\n\n' : ''; const pos = onset(st, home); into = { pos, gap: gap.length }; specs.push({ from: pos, insert: st.toText(two[1] + gap) }); }
      odd ||= now !== was || at !== from; specs.push({ from: at, to: Math.max(at, to), insert: st.toText(now) });
      if (two && !has) { into = { pos: e.end, gap: 0 }; specs.push({ from: e.end, insert: st.toText('\n' + markOf('chapter', newChapter(st)) + '\n' + two[1]) }); }
    });
    if (!odd) { const right = cleared(tr.newDoc, tr.newSelection) || below(tr, tr.newSelection); return isolate(right ? [tr, { selection: right, sequential: true }] : tr); }
    const changes = st.changes(specs); return isolate({ changes, selection: { anchor: into ? changes.mapPos(into.pos, 1) - into.gap : clear(changes.apply(st.doc), changes.mapPos(st.selection.main.to, 1)) }, userEvent: tr.annotation(Transaction.userEvent) || 'input', scrollIntoView: true });
  }
  const right = tr.selection && cleared(st.doc, tr.selection); return right ? [tr, { selection: right, sequential: true }] : tr;
});
export const manuscript = [places, trackReorder, EditorState.changeFilter.of(kept), tidy];

// ---- moving things about: each returns a transaction, or null when there is nothing to do ----
// A caret that would stand in the hidden part of a picture's line stands in its caption.
const inCaption = (doc, pos) => { const l = doc.lineAt(pos), p = pictureIn(l.text); return p ? Math.min(Math.max(pos, l.from + p.a), l.from + p.b) : pos; };
export function change(state, changes, more) {
  const extra = more?.annotations ? (Array.isArray(more.annotations) ? more.annotations : [more.annotations]) : [];
  const spec = { changes, userEvent: 'structure', ...more, annotations: [structural.of(true), isolateHistory.of('full'), ...extra] }, tr = state.update(spec), right = cleared(tr.newDoc, tr.newSelection), { empty, head } = (right || tr.newSelection).main, at = empty ? inCaption(tr.newDoc, head) : head;
  return at !== head ? { ...spec, selection: { anchor: at } } : right ? { ...spec, selection: right } : spec;
}
// How many entries go with this one: a part takes its chapters along.
export function reach(state, i) { const l = state.field(places); let k = i + 1; if (l[i]?.kind === 'part') while (k < l.length && l[k].kind === 'chapter') k++; return k - i; }
export function move(state, i, to) {
  const l = state.field(places), len = state.doc.length, k = reach(state, i); if (!l[i] || to < 0 || to > l.length || (to >= i && to <= i + k)) return null;
  const from = l[i].pos, last = i + k >= l.length, end = last ? len : l[i + k].pos - 1, words = state.doc.slice(from, end), nl = Text.of(['', '']);
  const out = last ? { from: from - 1, to: len } : { from, to: end + 1 };
  const into = to < l.length ? { from: l[to].pos, insert: words.append(nl) } : { from: len, insert: nl.append(words) };
  const tr = state.update(change(state, [out, into])); const at = tr.changes.mapPos(into.from, -1) + (to < l.length ? 0 : 1);
  const movedChapter = l.slice(i, i + k).find((e) => e.kind === 'chapter')?.n ?? null;
  return change(state, [out, into], { selection: { anchor: at + l[i].len }, effects: reordered.of(movedChapter), scrollIntoView: true });
}
export function add(state, after, kind, n, title = '') {
  const s = section(state, after), mark = markOf(kind, n), insert = (s ? '\n' : '') + mark + oneLine(title) + (kind === 'chapter' ? '\n' : '') + (!s && state.doc.length ? '\n' : ''), at = s ? s.end : 0;
  return change(state, { from: at, insert }, { selection: { anchor: at + (s ? 1 : 0) + mark.length + oneLine(title).length }, scrollIntoView: true });
}
// A part goes and its chapters stay. The last chapter cannot go. A caret that was in it goes on to what follows, or to the end of what is before.
export function remove(state, i) {
  const l = state.field(places), s = section(state, i); if (!s || (s.kind === 'chapter' && l.filter((e) => e.kind === 'chapter').length < 2)) return null;
  const next = section(state, i + 1), head = state.selection.main.head, inside = head >= s.pos && head <= s.end, from = next ? s.pos : Math.max(0, s.pos - 1);
  return change(state, { from, to: next ? next.pos : state.doc.length }, inside && { selection: { anchor: next ? from + (next.kind === 'chapter' ? next.body : next.name) - next.pos : from } });
}
// Footnotes belong to their chapter: their words go where their number goes, and no two in a chapter have the same sign.
const IDS = /\[\^([^\]\s]+)\]/g, idsIn = (t) => new Set([...t.matchAll(IDS)].map((m) => m[1]));
// The words after the caret become a chapter of their own.
export function split(state, n, pos = state.selection.main.head) {
  const s = section(state, indexAt(state, pos)); if (!s || s.kind !== 'chapter' || pos < s.body) return null;
  const line = state.doc.lineAt(pos), pic = pictureIn(line.text); if (pic) pos = pos <= line.from + pic.a && pic.b > pic.a ? line.from : line.to;   // a picture is never cut in two
  const on = onset(state, s); if (pos < on && again(state, s)) pos = on;   // above a heading that is not shown there are no words to part
  const top = pos < on ? s.body : on; let a = pos, b = pos; const ch = (p) => state.doc.sliceString(p, p + 1); while (a > top && ch(a - 1) === '\n') a--; while (b < s.end && ch(b) === '\n') b++;
  const mark = markOf('chapter', n), first = idsIn(state.doc.sliceString(s.body, a).replace(/^\[\^[^\]\s]+\]:/gm, '')), stay = [], gone = [];
  if (first.size) for (let l = state.doc.lineAt(b); l.from < s.end; l = state.doc.line(l.number + 1)) { const d = /^\[\^([^\]\s]+)\]:/.exec(l.text); if (d && l.from >= b && first.has(d[1])) { stay.push(l.text); if (!idsIn(state.doc.sliceString(b, s.end).replace(/^\[\^[^\]\s]+\]:/gm, '')).has(d[1])) gone.push({ from: Math.max(b, l.from - 1), to: l.to }); } if (l.number === state.doc.lines) break; }
  const notes = stay.length ? '\n\n' + stay.join('\n') : ''; return change(state, [{ from: a, to: b, insert: notes + '\n' + mark + '\n' }, ...gone], { selection: { anchor: a + notes.length + 1 + mark.length }, scrollIntoView: true });
}
// A chapter runs on from the one before it: only its name goes, also where it is said once more below.
export function joinUp(state, i) {
  const s = section(state, i), before = i > 0 && section(state, i - 1); if (!s || s.kind !== 'chapter' || !before || before.kind !== 'chapter') return null;
  const l = again(state, s), on = onset(state, s), first = l && l.from === s.body ? on : s.body, gap = before.body === before.end || first === s.end ? '' : '\n\n', a = idsIn(state.doc.sliceString(before.body, before.end)), text = state.doc.sliceString(s.body, s.end), b = idsIn(text), other = new Map(); let k = 1;
  for (const id of b) if (a.has(id)) { while (a.has(String(k)) || b.has(String(k))) k++; other.set(id, String(k++)); }
  const renamed = other.size ? [...text.matchAll(IDS)].filter((m) => other.has(m[1])).map((m) => ({ from: s.body + m.index + 2, to: s.body + m.index + 2 + m[1].length, insert: other.get(m[1]) })) : [];
  return change(state, [{ from: before.end, to: first, insert: gap }, ...(l && first < l.from ? [{ from: l.from, to: on }] : []), ...renamed], { selection: { anchor: before.end + gap.length }, scrollIntoView: true });
}
export function rename(state, i, title) { const s = section(state, i); return s && { changes: { from: s.name, to: s.head, insert: oneLine(title) }, userEvent: 'input.name' }; }

// ---- texts that come from somewhere else: a version brought back, or a chapter changed outside this window ----
// Only what differs is changed, so a caret elsewhere in the chapter stays where it is.
export function rewrite(state, i, text) {
  const s = section(state, i); if (!s || s.kind !== 'chapter') return null; const now = guard(text).replace(/\r\n?/g, '\n'), was = state.doc.sliceString(s.body, s.end, '\n'); if (now === was) return null;
  return change(state, pieces(was, now).map((p) => ({ from: s.body + p.from, to: s.body + p.to, insert: state.toText(p.insert) })));
}
// What is different, line by line where that can be told: a caret between two changes stays where it is.
function pieces(was, now) {
  let a = 0, b = 0; const most = Math.min(now.length, was.length); while (a < most && now[a] === was[a]) a++; while (b < most - a && now.at(-1 - b) === was.at(-1 - b)) b++;
  const whole = { from: a, to: was.length - b, insert: now.slice(a, now.length - b) }, lines = (t) => t.match(/[^\n]*\n|[^\n]+$/g) || [], A = lines(was.slice(whole.from, whole.to)), B = lines(whole.insert); if (A.length < 2 || B.length < 2 || A.length * B.length > 4e5) return [whole];
  const L = Array.from({ length: A.length + 1 }, () => new Uint16Array(B.length + 1)); for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0, at = a, p = null; while (i < A.length || j < B.length) { if (i < A.length && j < B.length && A[i] === B[j]) { at += A[i].length; i++; j++; p = null; continue; } if (!p) out.push(p = { from: at, to: at, insert: '' }); if (i < A.length && (j >= B.length || L[i + 1][j] >= L[i][j + 1])) { at += A[i++].length; p.to = at; } else p.insert += B[j++]; }
  return out;
}
// One chapter as it was, name and words, in one change. If it is gone it stands again after the first of the chapters in
// "after" that is still here (nearest first), or at the end.
export function putBack(state, { n, title, text, after = [] }) {
  const s = sectionOf(state, 'chapter', n), l = state.field(places), words = guard(text).replace(/\r\n?/g, '\n');
  if (s) { const t = rewrite(state, s.i, text); return change(state, [{ from: s.name, to: s.head, insert: oneLine(title) }, ...(t ? [t.changes] : [])]); }
  const mark = markOf('chapter', n) + oneLine(title) + '\n' + words; if (!l.length || (!after.length && l[0].kind === 'chapter')) return change(state, { from: 0, insert: state.toText(mark + (state.doc.length ? '\n' : '')) });
  const before = after.map((k) => l.findIndex((e) => e.kind === 'chapter' && e.n === k)).find((i) => i >= 0), i = before ?? (after.length ? l.length - 1 : Math.max(0, l.findIndex((e) => e.kind === 'chapter') - 1));
  return change(state, { from: section(state, i).end, insert: state.toText('\n' + mark) });
}
// Only the names, as they stand in an order that has the same parts and chapters in the same places.
export function retitle(state, order) {
  const changes = sections(state).flatMap((s) => { const title = oneLine(order[s.i].title); return title === s.title ? [] : [{ from: s.name, to: s.head, insert: title }]; }); return changes.length ? change(state, changes) : null;
}
// The whole manuscript in another order or with other words. The caret keeps its chapter, or goes to the one that stands there now.
export function replace(state, order, texts) {
  const doc = join(order, texts), head = state.selection.main.head, s = section(state, indexAt(state, head)), now = EditorState.create({ doc, extensions: places }), t = s && (sectionOf(now, s.kind, s.n) || section(now, Math.min(s.i, now.field(places).length - 1)));
  const anchor = !t ? 0 : t.kind !== s.kind || t.n !== s.n ? t.body : head >= s.body && t.kind === 'chapter' ? Math.min(t.end, t.body + head - s.body) : Math.min(t.head, t.name + head - s.name);
  return change(state, { from: 0, to: state.doc.length, insert: doc }, { selection: { anchor } });
}
// The archive's way of writing the structure, read back.
export const entries = (order) => order.map((e) => e.n == null ? { kind: 'part', n: e.part, title: e.title || '' } : { kind: 'chapter', n: e.n, title: e.title || '' });

// Words as a person counts them: not the notes to self, not the marks.
export { wordsIn } from './count.js';

// ---- scenes: what stands between two breaks inside a chapter ----
export const BREAK = /^\s*(\*\s?\*\s?\*|#)\s*$/;
export function scenes(state, s) {
  if (!s || s.kind !== 'chapter' || s.end === s.body) return []; const out = []; let from = -1, to = -1, note = false; const shut = () => { if (from >= 0) out.push({ from, to }); from = -1; };
  const props = propsEnd(state, s); if (props && props >= Math.min(s.end, state.doc.length)) return [];
  const head = again(state, s)?.to ?? (props || s.body - 1);   // the words begin after its properties, and after its name said once more
  for (let l = state.doc.lineAt(head + 1); ; l = state.doc.line(l.number + 1)) { if (/^\[\^[^\]\s]+\]:/.test(l.text)) note = true; else if (note && /^(\t| {2,})/.test(l.text)) { /* still that footnote */ } else if (BREAK.test(l.text)) { shut(); note = false; } else if (l.text.trim()) { if (from < 0) from = l.from; to = l.to; note = false; } if (l.to >= s.end || l.number === state.doc.lines) break; }
  shut(); return out;
}
// One scene to another place in its chapter. The breaks between them stay where they are.
/** The headings inside a chapter: { from, to: the end of all that is under it, level, text, up: the heading it is under, at: its scene }. */
export function headings(state, s) {
  const out = [];
  scenes(state, s).forEach(({ from, to }, at) => {
    const open = []; let end = from, note = false; const shut = (level) => { while (open.length && open.at(-1).level >= level) open.pop().to = end; };
    for (let l = state.doc.lineAt(from); ; l = state.doc.line(l.number + 1)) {
      const m = /^(#{1,3})\s+(\S.*)$/.exec(l.text); if (m) { shut(m[1].length); const x = { from: l.from, to: l.to, level: m[1].length, text: m[2], up: open.at(-1) || null, at }; out.push(x); open.push(x); }
      note = /^\[\^[^\]\s]+\]:/.test(l.text) || (note && (!l.text.trim() || /^(\t| {2,})/.test(l.text))); if (l.text.trim() && !note) end = l.to; if (l.to >= to || l.number === state.doc.lines) break;
    }
    shut(0);
  });
  return out;
}
/** Those that can change places with it: as high, and under the same one. */
export const kin = (l, k) => l.map((x, i) => (x.up === l[k]?.up && x.level === l[k].level && x.at === l[k].at ? i : -1)).filter((i) => i >= 0);
/** One heading, with all that is under it, d places on among those. */
export function moveHeading(state, s, k, d) { const l = headings(state, s), near = kin(l, k), i = near.indexOf(k); return i < 0 ? null : reorder(state, near.map((x) => l[x]), i, i + d); }
export const moveScene = (state, s, i, to) => reorder(state, scenes(state, s), i, to);
// goes(pos): where a place in one of them is afterwards.
function reorder(state, l, i, to) {
  if (!l[i] || to < 0 || to >= l.length || to === i) return null; const order = l.map((_, k) => k); order.splice(to, 0, order.splice(i, 1)[0]);
  const changes = order.flatMap((k, at) => k === at ? [] : [{ from: l[at].from, to: l[at].to, insert: state.doc.slice(l[k].from, l[k].to) }]);
  const start = (place) => { let p = l[0].from; for (let at = 0; at < place; at++) p += (l[order[at]].to - l[order[at]].from) + (l[at + 1].from - l[at].to); return p; };
  const goes = (pos) => { const k = l.findIndex((x) => pos >= x.from && pos <= x.to); return k < 0 ? null : start(order.indexOf(k)) + pos - l[k].from; };
  return { ...change(state, changes, { selection: { anchor: start(to) }, scrollIntoView: true }), goes };
}
