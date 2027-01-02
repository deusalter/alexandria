// What the keys do while you write. Enter makes a paragraph; the edges of paragraphs and chapters behave as they look.
import { EditorSelection, Facet, Prec } from '../vendor/codemirror/state.js';
import { EditorView, keymap } from '../vendor/codemirror/view.js';
import { historyKeymap, isolateHistory, standardKeymap } from '../vendor/codemirror/commands.js';
import { indexAt, places, propsEnd, section, unseen } from './text.js';
import { opened } from './caret.js';
import { DEF, LEAD, lines, pieces } from './setting.js';
import { signedNote } from './word-note.js';
import { shift } from './shift.js';
import { toggleFormat } from './format.js';

// How much of a line's beginning is a sign a key may take away. A number is words ("1986. That was the year."), and so is a plus.
const signOf = (x) => { const m = LEAD[x.kind]?.exec(x.line.text); return !m || m[2] || m[1] === '+' ? 0 : m[0].length; };
const caret = (pos) => ({ selection: { anchor: pos }, scrollIntoView: true, userEvent: 'select' });
// The line the caret is in, the one that shows before it, and whether footnotes are hidden between the two.
function around(st, pos) {
  const all = lines(st, pos, pos), here = all.at(-1); let i = all.length - 2, notes = false, unseen = false; for (; i >= 0 && all[i].hidden; i--) if (all[i].kind === 'def') notes = true; else if (all[i].kind === 'again') unseen = true;
  return { here, before: all[i] || null, notes, unseen, lead: signOf(here) };
}
const start = (x) => x.line.from + (x.e?.len || 0);

// ---- in a list ----
// How an item begins: how far in it stands, its dash or its number, and the room before its words.
const ITEM = /^(\s*)(?:([-*+])|(\d{1,9})([.)]))(\s+)/, itemIn = (x) => { const m = ITEM.exec(x.line.text); return { x, m, deep: m[1].length, n: m[3] && +m[3] }; };
const nextSign = ({ m, n }) => m[1] + (m[2] || n + 1 + m[4]) + m[5];
// The item the caret is in, and those above it, the nearest first. "1986. That was the year." is no item: a number is one
// when it is 1, or follows the one above.
function inList(st, pos) {
  const all = lines(st, pos, pos); if (!all.at(-1).li) return null; const [it, ...above] = all.filter((x) => x.kind === 'li').map(itemIn).reverse();
  return !it || pos < it.x.line.from + it.m[0].length || (it.n > 1 && above.find((x) => x.deep <= it.deep)?.n !== it.n - 1) ? null : { it, above };
}
// The numbers below an item, from the line last on, when the one there gets the number now: as far as they follow each
// other, and no further than the list goes, as the page shows it. Another chapter never changes.
function countOn(st, { x, deep, n }, last, now = n + 1) {
  if (!n) return []; const { doc } = st, out = []; let was = n, end = last.number;
  for (let k = end + 1, empty = 0; k <= doc.lines && empty < 2; k++) { const t = doc.line(k).text; if (t.charCodeAt(0) === 0xE000) break; empty = t.trim() ? 0 : empty + 1; end = k; }
  for (const y of lines(st, x.line.from, doc.line(end).to, -1)) {
    if (y.line.number <= x.line.number) continue; if (y.e) return y.line.number <= last.number ? [] : out; const i = y.kind === 'li' ? itemIn(y) : null;
    if (y.line.number <= last.number) { if (i?.deep === deep && i.n) was = i.n; continue; }
    if (i?.deep === deep) { if (i.n !== was + 1 || was === now) break; was++; const from = y.line.from + deep; out.push({ from, to: from + i.m[3].length, insert: String(++now) }); } else if (i ? i.deep < deep : !y.hidden && !y.li && !(y.kind === 'p' && /^\s+\S/.test(y.line.text))) break;
  }
  return out;
}
// Enter goes on with the next item, close under this one or an empty line below, as the list has it. In an item without
// words it comes one step out, and at last out of the list.
function nextItem(st, r) {
  const list = inList(st, r.from); if (!list) return null; const { it, above } = list, { doc } = st, line = it.x.line, text = (n) => (n >= 1 && n <= doc.lines ? doc.line(n).text : '\uE000'), empty = (n) => !text(n).trim(), full = (n) => !empty(n) && text(n).charCodeAt(0) !== 0xE000;
  if (r.empty && r.from <= line.to && !line.text.slice(it.m[0].length).trim()) {
    const out = above.find((x) => x.deep < it.deep), sign = out ? nextSign(out) : full(line.number - 1) ? '\n' : '', tail = !out && full(line.number + 1) ? '\n' : '';
    return { changes: [{ from: line.from, to: line.to, insert: sign + tail }, ...(out ? countOn(st, out, line) : [])], selection: { anchor: line.from + sign.length } };
  }
  const last = doc.lineAt(r.to), over = above.find((x) => x.deep <= it.deep), like = (m, n) => m?.[1].length === it.deep && !m[2] === !it.m[2] && (!it.n || +m[3] === it.n + n);   // the one above in the same list, or else the one below, tells how far apart they stand
  const apart = over && like(over.m, -1) ? !full(line.number - 1) : empty(last.number + 1) && (like(ITEM.exec(text(last.number + 2)), 1) || /^\s+[^\s\d*+-]/.test(text(last.number + 2)));   // or a second paragraph of its own
  let from = r.from, to = r.to; while (from > line.from + it.m[0].length && doc.sliceString(from - 1, from) === ' ') from--; while (doc.sliceString(to, to + 1) === ' ') to++;
  const insert = (apart ? '\n\n' : '\n') + nextSign(it); return { changes: [{ from, to, insert }, ...countOn(st, it, last)], selection: { anchor: from + insert.length } };
}

export function enter({ state: st, dispatch }) {
  const r = st.selection.main, { here, lead } = around(st, r.from), item = here.li && nextItem(st, r);
  if (item) { dispatch(st.update({ ...item, userEvent: 'input', scrollIntoView: true })); return true; }
  if (here.e) {
    const s = section(st, indexAt(st, r.from)), l = st.field(places)[s.i + 1], { at, gap } = s.kind === 'chapter' ? opened(st, s) : { at: l ? l.pos + l.len : s.head };
    dispatch(st.update(gap ? { changes: { from: at, insert: gap }, ...caret(at), userEvent: 'input' } : caret(at))); return true;
  }
  if (r.empty && here.kind === 'q' && !here.line.text.slice(lead).trim()) { dispatch(st.update({ changes: { from: here.line.from, to: here.line.to }, userEvent: 'delete', scrollIntoView: true })); return true; }
  // After the properties of a chapter you go on in its words, not above the heading nobody sees.
  const s = section(st, indexAt(st, r.from)), u = s && unseen(st, s);
  if (r.empty && u && r.from === here.line.to && r.from < u.from && !st.doc.sliceString(r.from, u.from).trim()) { const gap = DEF.test(st.doc.lineAt(u.to).text) ? '\n\n' : ''; dispatch(st.update({ changes: gap ? { from: u.to, insert: gap } : [], ...caret(u.to), userEvent: 'input' })); return true; }
  if (here.kind === 'props') { dispatch(st.update(st.replaceSelection('\n'), { userEvent: 'input', scrollIntoView: true })); return true; }   // another line of them
  let from = r.from, to = r.to; const ch = (p) => st.doc.sliceString(p, p + 1);
  while (from > here.line.from + lead && ch(from - 1) === ' ') from--; while (ch(to) === ' ') to++;
  const insert = '\n\n' + (here.kind === 'q' ? '> ' : ''); dispatch(st.update({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input', scrollIntoView: true })); return true;
}
function softBreak({ state: st, dispatch }) {
  const { here } = around(st, st.selection.main.from); if (here.e) return enter({ state: st, dispatch });
  dispatch(st.update(st.replaceSelection('\n' + (here.kind === 'q' ? '> ' : '')), { userEvent: 'input', scrollIntoView: true })); return true;
}
// A footnote's number, or the mark of a note to self (or Word comment chain), is chosen first and goes with the second press.
function sign({ state: st, dispatch }, side) {
  const { empty, head } = st.selection.main, l = st.doc.lineAt(head); if (!empty) return false;
  const list = pieces(l.text, l.from);
  for (const x of list) {
    if (x.kind !== 'ref' && !(x.kind === 'note' && !x.text.startsWith('ax-'))) continue;
    let to = x.to;
    const ends = [x.to];
    if (x.kind === 'note' && x.text.startsWith('Word')) {
      const signed = signedNote(x.text, l.text.slice(x.to - l.from));
      if (signed?.parent != null) {
        const replyEnd = x.to + signed.endLength;
        if (side === 'from' && x.from === head) {
          dispatch(st.update({ selection: { anchor: replyEnd, head: x.from }, userEvent: 'select' }));
          return true;
        }
        continue;
      }
      if (signed) {
        to = x.to + signed.endLength;
        ends.push(to);
        for (const q of list) {
          if (q.from < to) continue;
          if (q.from > to) break;
          if (q.kind !== 'note' || !q.text.startsWith('Word')) break;
          const reply = signedNote(q.text, l.text.slice(q.to - l.from));
          if (!reply || reply.parent == null) break;
          ends.push(q.to);
          to = q.to + reply.endLength;
          ends.push(to);
        }
      }
    }
    if (side === 'to' ? ends.includes(head) : x.from === head) {
      dispatch(st.update({ selection: side === 'to' ? { anchor: x.from, head: to } : { anchor: to, head: x.from }, userEvent: 'select' }));
      return true;
    }
  }
  return false;
}
function wordAnchorDeletes(st, from, to) {
  const slice = st.doc.sliceString(from, to), endKeys = new Set();
  for (const m of slice.matchAll(/<!-- ax-word-end (\d+) /g)) endKeys.add(m[1]);
  if (!endKeys.size) return null;
  const lo = Math.max(0, from - 65536);
  const before = st.doc.sliceString(lo, to);
  const stacks = new Map(), extra = [], used = new Set();
  for (const m of before.matchAll(/<!-- ax-word-(start|end) (\d+)(?: [^>]*?)? -->/g)) {
    const kind = m[1], key = m[2];
    if (!endKeys.has(key)) continue;
    const a = lo + m.index, b = a + m[0].length;
    if (kind === 'start') {
      let list = stacks.get(key);
      if (!list) stacks.set(key, list = []);
      list.push({ from: a, to: b });
    } else {
      const start = stacks.get(key)?.pop();
      if (a >= from && b <= to && start && (start.to <= from || start.from >= to) && !used.has(start.from)) {
        used.add(start.from);
        extra.push(start);
      }
    }
  }
  return extra.length ? [{ from, to }, ...extra].sort((a, b) => a.from - b.from) : null;
}
// Backspace where a paragraph begins runs it on from the one before. It never takes a chapter's opening, a footnote, or a heading
// that is not shown. The
// number of an item goes whole, as a dash does, and those below count back.
function back({ state: st, dispatch }) {
  if (sign({ state: st, dispatch }, 'to')) return true; const r = st.selection.main;
  if (!r.empty) { const changes = wordAnchorDeletes(st, r.from, r.to); if (!changes) return false; dispatch(st.update({ changes, userEvent: 'delete.backward', scrollIntoView: true })); return true; }
  const { here, before, notes, unseen, lead } = around(st, r.head), l = here.line;
  const it = here.li && inList(st, r.head)?.it; if (it?.n && it.x.line.from === l.from && r.head === l.from + it.m[0].length) { dispatch(st.update({ changes: [{ from: l.from, to: r.head }, ...countOn(st, it, l, it.n - 1)], userEvent: 'delete.backward', scrollIntoView: true })); return true; }
  if (r.head > start(here) + lead) return false;
  if (lead) { dispatch(st.update({ changes: { from: l.from, to: l.from + lead }, userEvent: 'delete.backward', scrollIntoView: true })); return true; }
  if (!before || here.e || before.e || unseen) return true;
  if (before.kind === 'props') { dispatch(st.update(caret(before.line.to))); return true; }   // into them, never run on from their last line
  if (notes) { dispatch(st.update(caret(before.line.to))); return true; }
  dispatch(st.update({ changes: { from: before.kind === 'break' ? before.line.from : before.line.to, to: l.from }, userEvent: 'delete.backward', scrollIntoView: true })); return true;
}
function ahead({ state: st, dispatch }) {
  if (sign({ state: st, dispatch }, 'from')) return true; const r = st.selection.main;
  if (!r.empty) { const changes = wordAnchorDeletes(st, r.from, r.to); if (!changes) return false; dispatch(st.update({ changes, userEvent: 'delete.forward', scrollIntoView: true })); return true; }
  const l = st.doc.lineAt(r.head); if (r.head < l.to) return false;
  let n = l.number + 1, notes = false, next = null;
  for (; n <= st.doc.lines; n++) { const x = lines(st, st.doc.line(n).from, st.doc.line(n).from).at(-1); if (!x.hidden) { next = x; break; } notes ||= x.kind === 'def' || x.kind === 'again'; }
  if (!next || next.e || notes || around(st, r.head).here.e) return true;
  const lead = signOf(next);
  dispatch(st.update({ changes: { from: r.head, to: next.kind === 'break' ? next.line.to : next.line.from + lead }, userEvent: 'delete.forward', scrollIntoView: true })); return true;
}
// Up into a name that nobody has given yet: what hides the mark before it would carry the caret over it, to the words above.
const up = (more) => (view) => {
  const st = view.state, r = st.selection.main; if (!more && !r.empty) return false; const to = view.moveVertically(r, false), i = indexAt(st, r.head); let s = section(st, i); if (s && r.head <= s.head) s = section(st, i - 1);
  const props = propsEnd(st, section(st, i)); if (!more && props && r.head > props && to.head <= props) { view.dispatch({ selection: EditorSelection.cursor(props), scrollIntoView: true, userEvent: 'select' }); return true; }   // into the properties from below: at their last line
  if (!s || s.name < s.head || to.head >= s.pos) return false;
  view.dispatch({ selection: more ? EditorSelection.range(r.anchor, s.name, to.goalColumn) : EditorSelection.cursor(s.name, 1, undefined, to.goalColumn), scrollIntoView: true, userEvent: 'select' }); return true;
};
// Everything means this chapter first, and the whole manuscript when pressed again.
function all({ state: st, dispatch }) {
  const r = st.selection.main, s = section(st, indexAt(st, r.head)); if (!s) return true; const whole = section(st, st.field(places).findIndex((e) => e.kind === 'chapter')), words = (x) => unseen(st, x)?.to ?? x.body, on = words(s);
  const a = r.head >= s.name && r.head <= s.head && !(r.from === s.name && r.to === s.head) && s.head > s.name ? [s.name, s.head] : !(r.from === on && r.to === s.end) && s.end > on ? [on, s.end] : whole ? [words(whole), st.doc.length] : [s.name, s.head];
  dispatch(st.update({ selection: EditorSelection.range(a[0], a[1]), userEvent: 'select' })); return true;
}
// Straight quotes curl and two hyphens make a dash, as they are typed; one undo gives the plain sign back.
export const curl = Facet.define({ combine: (v) => v[0] ?? true });
const curly = EditorView.inputHandler.of((view, from, to, text) => {
  const st = view.state; if (!st.facet(curl) || view.composing || !['"', "'", '-'].includes(text) || from <= propsEnd(st, section(st, indexAt(st, from)))) return false;   // properties are written plain
  const rawBefore = st.doc.sliceString(st.doc.lineAt(from).from, from), visibleBefore = rawBefore.replace(/<!--[\s\S]*?-->/g, ''), before = visibleBefore.slice(-1), open = (s) => (s.match(/“/g) || []).length > (s.match(/”/g) || []).length, closes = /[—–]/.test(before) && open(visibleBefore), opens = !closes && (!before || /[\s([{—–“‘\uE001]/.test(before) || (/[*_]/.test(before) && /(^|\s)$/.test(visibleBefore.slice(-2, -1))));
  if (text === '-') { if (rawBefore.slice(-1) !== '-' || /^\s*-+$|<!-$|<!--(?!.*-->)/.test(rawBefore)) return false; }   // a rule, or a note to self written by hand
  const now = text === '"' ? (opens ? '“' : '”') : text === "'" ? (opens ? '‘' : '’') : '—';
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + 1 }, userEvent: 'input.type' });
  view.dispatch({ changes: { from: text === '-' ? from - 1 : from, to: from + 1, insert: now }, selection: { anchor: (text === '-' ? from - 1 : from) + 1 }, userEvent: 'input.curl', annotations: isolateHistory.of('before'), scrollIntoView: true }); return true;
});

export const keys = [curly, Prec.high(keymap.of([
  { key: 'Enter', run: enter }, { key: 'Shift-Enter', run: softBreak }, { key: 'Mod-a', run: all },
  { key: 'Mod-i', run: toggleFormat('em'), preventDefault: true }, { key: 'Mod-b', run: toggleFormat('strong'), preventDefault: true },
  { key: 'Mod-u', run: toggleFormat('underline'), preventDefault: true }, { key: 'Mod-Shift-h', run: toggleFormat('mark'), preventDefault: true },
  { key: 'ArrowUp', run: up(false), shift: up(true) }, { key: 'Alt-ArrowUp', run: shift(-1) }, { key: 'Alt-ArrowDown', run: shift(1) },
  ...['Backspace', 'Mod-Backspace', 'Alt-Backspace'].map((key) => ({ key, run: back })), ...['Delete', 'Mod-Delete', 'Alt-Delete'].map((key) => ({ key, run: ahead })),
])), keymap.of([...historyKeymap, ...standardKeymap])];
