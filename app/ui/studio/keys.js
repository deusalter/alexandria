// What the keys do while you write. Enter makes a paragraph; the edges of paragraphs and chapters behave as they look.
import { ended } from '../js/mind/markdown.js';
import { EditorSelection, Facet, Prec } from '../vendor/codemirror/state.js';
import { EditorView, keymap } from '../vendor/codemirror/view.js';
import { historyKeymap, isolateHistory, standardKeymap } from '../vendor/codemirror/commands.js';
import { indexAt, places, section } from './text.js';
import { opened } from './caret.js';
import { LEAD, lines, pieces } from './setting.js';
import { shift } from './shift.js';

// How much of a line's beginning is a sign a key may take away. A number is words ("1986. That was the year."), and so is a plus.
const signOf = (x) => { const m = LEAD[x.kind]?.exec(x.line.text); return !m || m[2] || m[1] === '+' ? 0 : m[0].length; };
const caret = (pos) => ({ selection: { anchor: pos }, scrollIntoView: true, userEvent: 'select' });
// The line the caret is in, the one that shows before it, and whether footnotes are hidden between the two.
function around(st, pos) {
  const all = lines(st, pos, pos), here = all.at(-1); let i = all.length - 2, notes = false; for (; i >= 0 && all[i].hidden; i--) if (all[i].kind === 'def') notes = true;
  return { here, before: all[i] || null, notes, lead: signOf(here) };
}
const start = (x) => x.line.from + (x.e?.len || 0);

function enter({ state: st, dispatch }) {
  const r = st.selection.main, { here, lead } = around(st, r.from);
  if (here.e) {
    const s = section(st, indexAt(st, r.from)), l = st.field(places)[s.i + 1], { at, gap } = s.kind === 'chapter' ? opened(st, s) : { at: l ? l.pos + l.len : s.head };
    dispatch(st.update(gap ? { changes: { from: at, insert: gap }, ...caret(at), userEvent: 'input' } : caret(at))); return true;
  }
  if (r.empty && here.kind === 'q' && !here.line.text.slice(lead).trim()) { dispatch(st.update({ changes: { from: here.line.from, to: here.line.to }, userEvent: 'delete', scrollIntoView: true })); return true; }
  let from = r.from, to = r.to; const ch = (p) => st.doc.sliceString(p, p + 1);
  while (from > here.line.from + lead && ch(from - 1) === ' ') from--; while (ch(to) === ' ') to++;
  const insert = '\n\n' + (here.kind === 'q' ? '> ' : ''); dispatch(st.update({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input', scrollIntoView: true })); return true;
}
function softBreak({ state: st, dispatch }) {
  const { here } = around(st, st.selection.main.from); if (here.e) return enter({ state: st, dispatch });
  dispatch(st.update(st.replaceSelection('\n' + (here.kind === 'q' ? '> ' : '')), { userEvent: 'input', scrollIntoView: true })); return true;
}
// A footnote's number, or the mark of a note to self, is chosen first and goes with the second press, with its words.
function sign({ state: st, dispatch }, side) {
  const { empty, head } = st.selection.main, l = st.doc.lineAt(head); if (!empty) return false;
  const p = pieces(l.text, l.from).find((x) => (x.kind === 'ref' || (x.kind === 'note' && !x.text.startsWith('ax-'))) && x[side] === head); if (!p) return false;
  dispatch(st.update({ selection: side === 'to' ? { anchor: p.from, head: p.to } : { anchor: p.to, head: p.from }, userEvent: 'select' })); return true;
}
// Backspace where a paragraph begins runs it on from the one before. It never takes a chapter's opening, or a footnote.
function back({ state: st, dispatch }) {
  if (sign({ state: st, dispatch }, 'to')) return true; const r = st.selection.main; if (!r.empty) return false; const { here, before, notes, lead } = around(st, r.head), l = here.line;
  if (r.head > start(here) + lead) return false;
  if (lead) { dispatch(st.update({ changes: { from: l.from, to: l.from + lead }, userEvent: 'delete.backward', scrollIntoView: true })); return true; }
  if (!before || here.e || before.e) return true;
  if (notes) { dispatch(st.update(caret(before.line.to))); return true; }
  dispatch(st.update({ changes: { from: before.kind === 'break' ? before.line.from : before.line.to, to: l.from }, userEvent: 'delete.backward', scrollIntoView: true })); return true;
}
function ahead({ state: st, dispatch }) {
  if (sign({ state: st, dispatch }, 'from')) return true; const r = st.selection.main; if (!r.empty) return false; const l = st.doc.lineAt(r.head); if (r.head < l.to) return false;
  let n = l.number + 1, notes = false, next = null;
  for (; n <= st.doc.lines; n++) { const x = lines(st, st.doc.line(n).from, st.doc.line(n).from).at(-1); if (!x.hidden) { next = x; break; } notes ||= x.kind === 'def'; }
  if (!next || next.e || notes || around(st, r.head).here.e) return true;
  const lead = signOf(next);
  dispatch(st.update({ changes: { from: r.head, to: next.kind === 'break' ? next.line.to : next.line.from + lead }, userEvent: 'delete.forward', scrollIntoView: true })); return true;
}
// Up into a name that nobody has given yet: what hides the mark before it would carry the caret over it, to the words above.
const up = (more) => (view) => {
  const st = view.state, r = st.selection.main; if (!more && !r.empty) return false; const to = view.moveVertically(r, false), i = indexAt(st, r.head); let s = section(st, i); if (s && r.head <= s.head) s = section(st, i - 1);
  if (!s || s.name < s.head || to.head >= s.pos) return false;
  view.dispatch({ selection: more ? EditorSelection.range(r.anchor, s.name, to.goalColumn) : EditorSelection.cursor(s.name, 1, undefined, to.goalColumn), scrollIntoView: true, userEvent: 'select' }); return true;
};
// Everything means this chapter first, and the whole manuscript when pressed again.
function all({ state: st, dispatch }) {
  const r = st.selection.main, s = section(st, indexAt(st, r.head)); if (!s) return true; const whole = section(st, st.field(places).findIndex((e) => e.kind === 'chapter'));
  const a = r.head >= s.name && r.head <= s.head && !(r.from === s.name && r.to === s.head) && s.head > s.name ? [s.name, s.head] : !(r.from === s.body && r.to === s.end) && s.end > s.body ? [s.body, s.end] : whole ? [whole.body, st.doc.length] : [s.name, s.head];
  dispatch(st.update({ selection: EditorSelection.range(a[0], a[1]), userEvent: 'select' })); return true;
}
// Italics and bold: on for the words chosen (or the word at the caret), off when they have it already.
const emphasise = (n) => ({ state: st, dispatch }) => {
  const sign = '*'.repeat(n), want = n === 1 ? 'em' : 'strong', specs = []; let sel = null;
  let { from, to } = st.selection.main; if (from === to) {
    const l = st.doc.lineAt(from), e = !around(st, from).here.e && ended(l.text.slice(0, from - l.from), l.text.slice(from - l.from), n);
    if (e) { const changes = { from: from - e.back, to: from + e.ahead, insert: e.insert }; dispatch(st.update({ ...(e.back && { changes }), selection: { anchor: from + e.caret }, scrollIntoView: true, userEvent: e.back ? 'input' : 'select' })); return true; }
    const w = st.wordAt(from); if (w) ({ from, to } = w); else { const { here, lead } = around(st, from); if (here.e || here.kind === 'break' || from < here.line.from + lead) return true; dispatch(st.update({ changes: { from, insert: sign + sign }, selection: { anchor: from + n }, userEvent: 'input' })); return true; } }
  for (const x of lines(st, from, to)) {
    if (x.hidden || x.e || x.line.to < from || x.kind === 'blank' || x.kind === 'break') continue; let a = Math.max(from, x.line.from + (LEAD[x.kind]?.exec(x.line.text)?.[0].length || 0)), b = Math.min(to, x.line.to); const t = (p) => st.doc.sliceString(p, p + 1);
    while (a < b && t(a) === ' ') a++; while (b > a && t(b - 1) === ' ') b--; if (a >= b) continue;
    const has = pieces(x.line.text, x.line.from).find((p) => (p.kind === want || p.kind === 'both') && p.from <= a && p.to >= b);
    if (has) specs.push({ from: has.from, to: has.from + n }, { from: has.to - n, to: has.to }); else { specs.push({ from: a, insert: sign }, { from: b, insert: sign }); sel ||= [a + n, b + n]; }
  }
  if (!specs.length) return true;
  const tr = st.update({ changes: specs }); dispatch(st.update({ changes: specs, selection: sel && specs.length === 2 ? { anchor: sel[0], head: sel[1] } : st.selection.map(tr.changes), userEvent: 'input' })); return true;
};

// Straight quotes curl and two hyphens make a dash, as they are typed; one undo gives the plain sign back.
export const curl = Facet.define({ combine: (v) => v[0] ?? true });
const curly = EditorView.inputHandler.of((view, from, to, text) => {
  const st = view.state; if (!st.facet(curl) || view.composing || !['"', "'", '-'].includes(text)) return false;
  const before = st.doc.sliceString(Math.max(0, from - 1), from), open = (s) => (s.match(/“/g) || []).length > (s.match(/”/g) || []).length, closes = /[—–]/.test(before) && open(st.doc.sliceString(st.doc.lineAt(from).from, from)), opens = !closes && (!before || /[\s([{—–“‘\uE001]/.test(before) || (/[*_]/.test(before) && /(^|\s)$/.test(st.doc.sliceString(Math.max(0, from - 2), from - 1))));
  if (text === '-') { const typed = st.doc.sliceString(st.doc.lineAt(from).from, from); if (before !== '-' || /^\s*-+$|<!-$|<!--(?!.*-->)/.test(typed)) return false; }   // a rule, or a note to self written by hand
  const now = text === '"' ? (opens ? '“' : '”') : text === "'" ? (opens ? '‘' : '’') : '—';
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + 1 }, userEvent: 'input.type' });
  view.dispatch({ changes: { from: text === '-' ? from - 1 : from, to: from + 1, insert: now }, selection: { anchor: (text === '-' ? from - 1 : from) + 1 }, userEvent: 'input.curl', annotations: isolateHistory.of('before'), scrollIntoView: true }); return true;
});

export const keys = [curly, Prec.high(keymap.of([
  { key: 'Enter', run: enter }, { key: 'Shift-Enter', run: softBreak }, { key: 'Mod-a', run: all }, { key: 'Mod-i', run: emphasise(1), preventDefault: true }, { key: 'Mod-b', run: emphasise(2), preventDefault: true },
  { key: 'ArrowUp', run: up(false), shift: up(true) }, { key: 'Alt-ArrowUp', run: shift(-1) }, { key: 'Alt-ArrowDown', run: shift(1) },
  ...['Backspace', 'Mod-Backspace', 'Alt-Backspace'].map((key) => ({ key, run: back })), ...['Delete', 'Mod-Delete', 'Alt-Delete'].map((key) => ({ key, run: ahead })),
])), keymap.of([...historyKeymap, ...standardKeymap])];
