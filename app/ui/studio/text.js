// The manuscript as one text. Every part and chapter begins with a line of its own: a mark nobody sees, then its name.
// The mark carries the chapter's number, which is its name in the archive and never changes, wherever the chapter goes.
// Moving, adding and removing chapters are then ordinary changes of the text, and one undo takes any of them back.
import { Annotation, EditorSelection, EditorState, StateField, Text, Transaction } from '../vendor/codemirror/state.js';

// Characters from the private area, so that no search and no reader ever meets them.
const OPEN = '\uE000', CLOSE = '\uE001', KIND = { part: '\uE002', chapter: '\uE003' }, KEPT = '\uE004', DIGIT = 0xE010;
const MARK = /^\uE000([\uE002\uE003])([\uE010-\uE019]+)\uE001/, MARKS = /\uE000[\uE002\uE003][\uE010-\uE019]+\uE001/g;
const LINES = /\r\n?|\n/;
export const markOf = (kind, n) => OPEN + KIND[kind] + [...String(n)].map((d) => String.fromCharCode(DIGIT + +d)).join('') + CLOSE;
export const unmarked = (s) => s.replace(MARKS, '');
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
// The structure as the archive takes it. more: what is known about a chapter besides its name.
export const structure = (state, more = new Map()) => sections(state).map((s) => s.kind === 'part' ? { part: s.n, title: s.title } : { ...more.get(s.n), n: s.n, title: s.title });

// ---- what typing may not touch ----
export const structural = Annotation.define();
// The mark and the line break before it stay; so does the break after a name. When a deletion runs over a whole
// opening, the name stays too: the words go, the chapters remain.
function kept(tr) {
  if (tr.annotation(structural)) return true;
  const st = tr.startState, l = st.field(places), out = []; let last = -1;
  tr.changes.iterChangedRanges((from, to) => {
    for (let i = Math.max(0, indexAt(st, from)); i < l.length && l[i].pos - 1 <= to; i++) {
      if (i <= last) continue; const e = l[i], head = st.doc.lineAt(e.pos).to, start = Math.max(0, e.pos - 1), after = Math.min(st.doc.length, head + 1); last = i;
      if (from <= start && to >= head) out.push(start, after); else { out.push(start, e.pos + e.len); if (e.kind === 'chapter') out.push(head, after); }
    }
  });
  return out.length ? out : true;
}
// The caret never stands inside a mark, a name stays on one line, and no mark comes in with pasted text.
const tidy = EditorState.transactionFilter.of((tr) => {
  if (tr.annotation(structural)) return tr;
  const st = tr.startState;
  if (tr.docChanged) {
    const specs = []; let odd = false;
    tr.changes.iterChanges((from, to, _a, _b, ins) => {
      const e = section(st, indexAt(st, from)), named = e && from >= e.name && from <= e.head, was = ins.toString(), now = named ? oneLine(was) : unmarked(was);
      odd ||= now !== was; specs.push({ from, to, insert: st.toText(now) });
    });
    if (!odd) return tr;
    const changes = st.changes(specs); return { changes, selection: { anchor: changes.mapPos(st.selection.main.to, 1) }, userEvent: tr.annotation(Transaction.userEvent) || 'input', scrollIntoView: true };
  }
  if (!tr.selection) return tr;
  const fix = (p) => { const e = st.field(places)[indexAt(st, p)]; return e && p < e.pos + e.len ? e.pos + e.len : p; }, sel = tr.selection;
  if (sel.ranges.every((r) => fix(r.anchor) === r.anchor && fix(r.head) === r.head)) return tr;
  return [tr, { selection: EditorSelection.create(sel.ranges.map((r) => EditorSelection.range(fix(r.anchor), fix(r.head))), sel.mainIndex), sequential: true }];
});
export const manuscript = [places, EditorState.changeFilter.of(kept), tidy];

// ---- moving things about: each returns a transaction, or null when there is nothing to do ----
const change = (changes, more) => ({ changes, annotations: structural.of(true), userEvent: 'structure', ...more });
// How many entries go with this one: a part takes its chapters along.
export function reach(state, i) { const l = state.field(places); let k = i + 1; if (l[i]?.kind === 'part') while (k < l.length && l[k].kind === 'chapter') k++; return k - i; }
export function move(state, i, to) {
  const l = state.field(places), len = state.doc.length, k = reach(state, i); if (!l[i] || to < 0 || to > l.length || (to >= i && to <= i + k)) return null;
  const from = l[i].pos, last = i + k >= l.length, end = last ? len : l[i + k].pos - 1, words = state.doc.slice(from, end), nl = Text.of(['', '']);
  const out = last ? { from: from - 1, to: len } : { from, to: end + 1 };
  const into = to < l.length ? { from: l[to].pos, insert: words.append(nl) } : { from: len, insert: nl.append(words) };
  const tr = state.update(change([out, into])); const at = tr.changes.mapPos(into.from, -1) + (to < l.length ? 0 : 1);
  return change([out, into], { selection: { anchor: at + l[i].len }, scrollIntoView: true });
}
export function add(state, after, kind, n, title = '') {
  const s = section(state, after), mark = markOf(kind, n), insert = (s ? '\n' : '') + mark + oneLine(title) + (kind === 'chapter' ? '\n' : ''), at = s ? s.end : 0;
  return change({ from: at, insert }, { selection: { anchor: at + (s ? 1 : 0) + mark.length + oneLine(title).length }, scrollIntoView: true });
}
// A part goes and its chapters stay. The last chapter cannot go.
export function remove(state, i) {
  const l = state.field(places), s = section(state, i); if (!s || (s.kind === 'chapter' && l.filter((e) => e.kind === 'chapter').length < 2)) return null;
  return change(i + 1 < l.length ? { from: s.pos, to: l[i + 1].pos } : { from: s.pos - 1, to: state.doc.length });
}
// The words after the caret become a chapter of their own.
export function split(state, n, pos = state.selection.main.head) {
  const s = section(state, indexAt(state, pos)); if (!s || s.kind !== 'chapter' || pos < s.body) return null;
  let a = pos, b = pos; const ch = (p) => state.doc.sliceString(p, p + 1); while (a > s.body && ch(a - 1) === '\n') a--; while (b < s.end && ch(b) === '\n') b++;
  const mark = markOf('chapter', n); return change({ from: a, to: b, insert: '\n' + mark + '\n' }, { selection: { anchor: a + 1 + mark.length }, scrollIntoView: true });
}
// A chapter runs on from the one before it: only its name goes.
export function joinUp(state, i) {
  const s = section(state, i), before = i > 0 && section(state, i - 1); if (!s || s.kind !== 'chapter' || !before || before.kind !== 'chapter') return null;
  const gap = before.body === before.end || s.body === s.end ? '' : '\n\n'; return change({ from: before.end, to: s.body, insert: gap }, { selection: { anchor: before.end + gap.length }, scrollIntoView: true });
}
export function rename(state, i, title) { const s = section(state, i); return s && { changes: { from: s.name, to: s.head, insert: oneLine(title) }, userEvent: 'input.name' }; }

// ---- texts that come from somewhere else: a version brought back, or a chapter changed outside this window ----
// Only what differs is changed, so a caret elsewhere in the chapter stays where it is.
export function rewrite(state, i, text) {
  const s = section(state, i); if (!s || s.kind !== 'chapter') return null; const now = guard(text).replace(/\r\n?/g, '\n'), was = state.doc.sliceString(s.body, s.end, '\n'); if (now === was) return null;
  let a = 0, b = 0; const most = Math.min(now.length, was.length); while (a < most && now[a] === was[a]) a++; while (b < most - a && now.at(-1 - b) === was.at(-1 - b)) b++;
  return change({ from: s.body + a, to: s.end - b, insert: state.toText(now.slice(a, now.length - b)) });
}
// One chapter as it was, name and words, in one change. If it is gone it stands again after the first of the chapters in
// "after" that is still here (nearest first), or at the end.
export function putBack(state, { n, title, text, after = [] }) {
  const s = sectionOf(state, 'chapter', n), l = state.field(places), words = guard(text).replace(/\r\n?/g, '\n');
  if (s) { const t = rewrite(state, s.i, text); return change([{ from: s.name, to: s.head, insert: oneLine(title) }, ...(t ? [t.changes] : [])]); }
  const before = after.map((k) => l.findIndex((e) => e.kind === 'chapter' && e.n === k)).find((i) => i >= 0), i = before ?? (after.length ? l.length - 1 : Math.max(0, l.findIndex((e) => e.kind === 'chapter') - 1));
  const first = !after.length && l[0]?.kind === 'chapter', mark = markOf('chapter', n) + oneLine(title) + '\n' + words; if (first) return change({ from: 0, insert: state.toText(mark + '\n') });
  return change({ from: section(state, i).end, insert: state.toText('\n' + mark) });
}
// The whole manuscript in another order or with other words. The caret keeps its chapter.
export function replace(state, order, texts) {
  const doc = join(order, texts), head = state.selection.main.head, s = section(state, indexAt(state, head)); let anchor = 0;
  if (s) { const at = doc.toString().indexOf(markOf(s.kind, s.n)); if (at >= 0) anchor = Math.min(doc.length, at + head - s.pos); }
  return change({ from: 0, to: state.doc.length, insert: doc }, { selection: { anchor } });
}
// The archive's way of writing the structure, read back.
export const entries = (order) => order.map((e) => e.n == null ? { kind: 'part', n: e.part, title: e.title || '' } : { kind: 'chapter', n: e.n, title: e.title || '' });

// Words as a person counts them: not the notes to self, not the marks.
export const wordsIn = (text) => (text.replace(/<!--[\s\S]*?-->|\[\^[^\]\s]+\]:?|\uE000[\uE002\uE003][\uE010-\uE019]+\uE001/g, ' ').match(/[\p{L}\p{N}]+(?:['’.,\-‑][\p{L}\p{N}]+)*/gu) || []).length;

// ---- scenes: what stands between two breaks inside a chapter ----
const BREAK = /^\s*(\*\s?\*\s?\*|#)\s*$/;
export function scenes(state, s) {
  if (!s || s.kind !== 'chapter' || s.end === s.body) return []; const out = []; let from = -1, to = -1; const shut = () => { if (from >= 0) out.push({ from, to }); from = -1; };
  for (let l = state.doc.lineAt(s.body); ; l = state.doc.line(l.number + 1)) { if (BREAK.test(l.text)) shut(); else if (l.text.trim() && !/^\[\^[^\]\s]+\]:/.test(l.text)) { if (from < 0) from = l.from; to = l.to; } if (l.to >= s.end || l.number === state.doc.lines) break; }
  shut(); return out;
}
// One scene to another place in its chapter. The breaks between them stay where they are.
export function moveScene(state, s, i, to) {
  const l = scenes(state, s); if (!l[i] || to < 0 || to >= l.length || to === i) return null; const order = l.map((_, k) => k); order.splice(to, 0, order.splice(i, 1)[0]);
  const changes = order.flatMap((k, at) => k === at ? [] : [{ from: l[at].from, to: l[at].to, insert: state.doc.slice(l[k].from, l[k].to) }]); let anchor = l[0].from;
  for (let at = 0; at < to; at++) anchor = anchor + (l[order[at]].to - l[order[at]].from) + (l[at + 1].from - l[at].to); return change(changes, { selection: { anchor }, scrollIntoView: true });
}
