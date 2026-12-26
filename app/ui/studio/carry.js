// A footnote goes where its number goes. The number stands in a paragraph and the words at the end of the chapter, out of
// sight, so whoever cuts the paragraph would leave the words behind. Here they go along: into the clipboard as ordinary
// Markdown, out of the chapter they were cut from, and to the end of the one they come into, under a number that is free.
// And a footnote whose number stays is never cut with the hidden end of its chapter.
import { ChangeSet, EditorState } from '../vendor/codemirror/state.js';
import { BREAK, change, copied, indexAt, onset, onsetIn, scenes, section, sections, structural, unseen } from './text.js';
import { gapBefore } from './sides.js';

const REF = /\[\^([^\]\s]+)\]/g, DEF = /^\[\^([^\]\s]+)\]:/, slice = (doc, a, b) => doc.sliceString(a, b, '\n');
const free = (used) => { let k = 1; while (used.has(String(k))) k++; used.add(String(k)); return String(k); };
const sign = (note, id) => `[^${id}${note.slice(note.indexOf(']:'))}`, renamed = (text, as) => text.replace(REF, (m, id) => (as.has(id) ? `[^${as.get(id)}]` : m));
// The footnotes of a text, each with the paragraphs that go on it, and the ids of the numbers in the rest of it.
// loose: a line stands right under it that may be its own or not. Such a one is never moved.
export function apart(text) {
  const notes = [], shown = new Set(); if (!text.includes('[^')) return { notes, shown }; let at = 0, open = null, gap = false;
  for (const l of text.split('\n')) {
    const id = DEF.exec(l)?.[1], to = at + l.length;
    if (id) { notes.push(open = { id, from: at, to }); gap = false; } else if (!l.trim()) gap = true; else if (open && /^(\t| {2,})/.test(l)) { open.to = to; gap = false; }
    else { if (open && !gap) open.loose = true; open = null; for (const m of l.matchAll(REF)) shown.add(m[1]); }
    at = to + 1;
  }
  for (const n of notes) n.text = text.slice(n.from, n.to); return { notes, shown };
}

// From a to b, without the names said once more that nobody sees.
function seen(state, a, b) {
  let out = '', at = a; for (let i = indexAt(state, a); i >= 0 && i <= indexAt(state, b); i++) { const u = unseen(state, section(state, i)); if (u && u.to > at && u.from < b) { out += slice(state.doc, at, Math.max(at, u.from)); at = Math.min(b, u.to); } }
  return out + slice(state.doc, at, b);
}

// ---- out: the chosen words, and after them the words of their footnotes ----
// as: what becomes of the marks before the names of chapters. tell(i, ids): the footnotes of that chapter that leave, by
// the ids they had, with the ones they have now.
export function leaving(text, state, as = copied, tell) {
  const { ranges, main: r } = state.selection; if (ranges.length < 2 && !r.empty) text = seen(state, r.from, r.to); if (!text.includes('[^') || ranges.length > 1) return as(text);
  const first = indexAt(state, r.from), last = indexAt(state, r.to), used = new Set(), notes = []; let out = '';
  for (let i = first; i <= last; i++) {                // two chapters may each have a footnote 1
    const s = section(state, i), all = apart(s.kind === 'chapter' ? slice(state.doc, s.body, s.end) : ''), now = new Map();
    let part = first === last ? text : seen(state, Math.max(s.pos, r.from), Math.min(i < last ? s.end + 1 : s.end, r.to)); const here = apart(part);
    for (const n of here.notes.toReversed()) if (!here.shown.has(n.id) && all.shown.has(n.id)) part = part.slice(0, n.from) + (/(^|\n\n)$/.test(part.slice(0, n.from)) ? part.slice(n.to).replace(/^\n+/, '') : part.slice(n.to + 1));   // chosen unseen, and its number was not
    const own = apart(part), ids = new Set([...own.shown, ...own.notes.map((n) => n.id)]);
    for (const id of ids) { if (used.has(id)) now.set(id, free(new Set([...used, ...ids, ...now.values()]))); used.add(now.get(id) || id); } tell?.(i, new Map([...ids].map((id) => [id, now.get(id) || id])));
    for (const id of own.shown) if (!own.notes.some((n) => n.id === id)) { const n = all.notes.find((x) => x.id === id); if (n) notes.push(sign(n.text, now.get(id) || id)); }
    out += as(now.size ? renamed(part, now) : part); if (i < last && own.notes.length && !part.slice(own.notes.at(-1).to).trim()) out += '\n';   // the next name does not run on from a footnote
  }
  const end = /\n*$/.exec(out)[0]; return notes.length ? out.slice(0, out.length - end.length) + '\n\n' + notes.join('\n') + end : out;
}

// Of the citations of the manuscript, those that leave with the chosen words, each with the footnote it stands in, if in one.
// gone: what `tell` told, by chapter.
export function citesOf(list, state, gone) {
  const spans = state.selection.ranges.map((r) => (r.empty ? state.doc.lineAt(r.head) : r)), known = new Map(), out = [];
  for (const c of list) {
    const i = indexAt(state, c.from); if (!known.has(i)) { const s = section(state, i); known.set(i, { body: s.body, notes: s.kind === 'chapter' ? apart(slice(state.doc, s.body, s.end)).notes : [] }); }
    const { body, notes } = known.get(i), n = notes.find((x) => c.from >= body + x.from && c.from < body + x.to);
    if (n) { const foot = gone.get(i)?.get(n.id); if (foot) out.push({ ...c, foot }); } else if (spans.some((r) => c.from >= r.from && c.to <= r.to)) out.push(c);
  }
  return out;
}

// ---- in: what to do about footnotes that came with words put in at a..b of a chapter that is now body..end ----
// Their words are taken from where they came (more) and go to the chapter's end (notes), and the rest stands as if they
// had not been there. One that is there twice stays as it came. came gets the ids of those that came.
// -> the ids of the numbers in the chapter then.
function settle(doc, a, b, { body, end }, more, notes, came) {
  const text = slice(doc, a, b), its = apart(text), around = apart(slice(doc, body, a) + '\n' + slice(doc, b, end)), own = new Map(around.notes.toReversed().map((n) => [n.id, n.text])), as = new Map();
  const come = its.notes.filter((n) => its.shown.has(n.id) && !n.loose && its.notes.filter((x) => x.id === n.id).length === 1), used = new Set([...around.shown, ...own.keys(), ...its.shown, ...its.notes.map((n) => n.id)]); let lead = 0;
  for (const n of come) {
    if (!around.shown.has(n.id) && own.get(n.id)?.trimEnd() === n.text.trimEnd()) as.set(n.id, n.id);              // moved within its chapter: its words are there already
    else { as.set(n.id, used.has(n.id) && (around.shown.has(n.id) || own.has(n.id)) ? free(used) : n.id); notes.push(sign(n.text, as.get(n.id))); }
    let { from, to } = n; if (from === lead) { while (text[to] === '\n') to++; lead = to; } else while (text[from - 1] === '\n') from--; more.push({ from: a + from, to: a + to });
  }
  for (const m of text.matchAll(REF)) if (as.has(m[1]) && as.get(m[1]) !== m[1] && !its.notes.some((n) => m.index >= n.from && m.index < n.to)) more.push({ from: a + m.index + 2, to: a + m.index + 2 + m[1].length, insert: as.get(m[1]) });
  const z = its.notes.at(-1), left = z && text.slice(z.to), lack = z && !come.includes(z) && !left.trim() && slice(doc, b, doc.lineAt(b).to).trim() ? 3 - left.split('\n').length : 0; if (lack > 0) more.push({ from: a + z.to, insert: '\n'.repeat(lack) });   // it stays where it came, and what follows is no part of it
  for (const n of its.notes) came.add(as.get(n.id) || n.id); return new Set([...around.shown, ...[...its.shown].map((id) => as.get(id) || id)]);
}

// ---- and gone ----
// Footnotes that stand one under the other are a run: what is left of it stays a run, and nothing of it leaves no gap.
function runs(text, notes) { const out = []; for (const n of notes) { const last = out.at(-1)?.at(-1); if (last && !text.slice(last.to, n.from).trim()) out.at(-1).push(n); else out.push([n]); } return out; }
function without(text, run, goes, at, more, least) {   // least: where the words begin
  if (run.every(goes)) { let { from } = run[0], { to } = run.at(-1); while (from > least && text[from - 1] === '\n') from--; if (from <= least) while (text[to] === '\n') to++; if (from < to) more.push({ from: at + from, to: at + to }); return; }
  let kept = false; run.forEach((n, i) => { if (!goes(n)) kept = true; else more.push(kept ? { from: at + run[i - 1].to, to: at + n.to } : { from: at + n.from, to: at + run[i + 1].from }); });
}
// Runs when everything else has had its say about a change, and adds to it, so one undo takes all of it back.
export const follow = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(structural) || !['input', 'delete', 'move'].some((e) => tr.isUserEvent(e)) || tr.isUserEvent('input.note') || tr.isUserEvent('delete.note')) return tr;
  const st = tr.startState, cut = [], put = [];
  tr.changes.iterChanges((from, to, a, b, ins) => { if (to > from && st.sliceDoc(from, to).includes('[^')) cut.push([from, to]); if (ins.length > 5 && /(^|\n)\[\^[^\]\s]+\]:/.test(ins.toString())) put.push([a, b]); });
  if (!cut.length && !put.length) return tr;
  const doc = tr.newDoc, more = [], ends = [];
  for (const s of sections(st)) {
    const at = { body: tr.changes.mapPos(s.body, -1), end: tr.changes.mapPos(s.end, 1) }, came = put.filter(([a, b]) => a >= at.body && b <= at.end), gone = cut.some(([from, to]) => from < s.end && to > s.body); if (s.kind !== 'chapter' || (!came.length && !gone)) continue;
    const kept = [], notes = [], had = new Set(); let left = null; for (const [a, b] of came) left = settle(doc, a, b, at, more, notes, had);
    if (gone) {
      const was = apart(slice(st.doc, s.body, s.end)), text = came.reduce((t, [a, b]) => t.slice(0, a - at.body) + t.slice(a - at.body, b - at.body).replace(/[^\n]/g, 'x') + t.slice(b - at.body), slice(doc, at.body, at.end)), now = apart(text); left ||= now.shown;   // what came has been seen to
      for (const n of now.notes) had.add(n.id);
      for (const n of was.notes) if (was.shown.has(n.id) && left.has(n.id) && !had.has(n.id)) { had.add(n.id); kept.push(n.text); }      // its number stays
      const goes = (n) => was.shown.has(n.id) && !left.has(n.id) && !n.loose;   // its last number went
      for (const run of runs(text, now.notes)) if (run.some(goes)) without(text, run, goes, at.body, more, onsetIn(text, s.title));
    }
    if (kept.length || notes.length) ends.push({ ...at, notes: [...kept, ...notes] });
  }
  if (!more.length && !ends.length) return tr;
  const first = ChangeSet.of(more, doc.length), text = first.apply(doc), caret = first.mapPos(tr.newSelection.main.head, -1);
  const last = ends.map(({ body, end, notes }) => { const at = first.mapPos(end, 1); return { from: at, insert: (caret === at && !text.lineAt(at).text.trim() ? '\n\n' : gapBefore(text, first.mapPos(body, -1), at)) + notes.join('\n') }; });   // where you write on is never the footnote's line
  return [tr, { changes: first, sequential: true }, { changes: last, sequential: true }];
});

// ---- a scene to another chapter ----
// Scene i of the chapter s goes to the place `at` among the scenes of the chapter t, with one of the breaks beside it and
// with its footnotes. A footnote another scene shows as well stays there too, and one that nothing here can be sure of is
// rather there twice than gone.
export function carryScene(state, s, i, t, at) {
  const own = scenes(state, s), its = scenes(state, t), doc = state.doc; if (!own[i] || t.kind !== 'chapter' || t.i === s.i || at < 0 || at > its.length) return null;
  const { from, to } = own[i], next = own[i + 1], A = next || !i ? from : own[i - 1].to, B = next ? next.from : to;       // what goes, and what is cut
  const text = slice(doc, s.body, s.end), raw = slice(doc, from, to), scene = apart(raw), still = apart(slice(doc, s.body, A) + '\n\n' + slice(doc, B, s.end)).shown, there = slice(doc, t.body, t.end), theirs = apart(there);
  const ids = new Set([...scene.shown, ...scene.notes.filter((n) => n.loose).map((n) => n.id)]), taken = new Set([...theirs.shown, ...theirs.notes.map((n) => n.id)]), used = new Set([...taken, ...ids]), as = new Map(); for (const id of ids) if (taken.has(id)) as.set(id, free(used));
  let words = '', last = 0; for (const n of scene.notes) if (!n.loose) { words += raw.slice(last, n.from).replace(/\n+$/, ''); last = n.to; } words = renamed((words + raw.slice(last)).replace(/^\n+/, ''), as);
  const inside = (n) => s.body + n.from >= A && s.body + n.to <= B, held = (n) => n.loose && s.body + n.from >= from && s.body + n.to <= to, goes = (n) => (!n.loose || (inside(n) && !held(n))) && scene.shown.has(n.id) && !still.has(n.id), notes = apart(text).notes, more = [{ from: A, to: B }];
  const come = notes.filter((n) => !held(n) && scene.shown.has(n.id)).map((n) => sign(n.text, as.get(n.id) || n.id)), stay = notes.filter((n) => inside(n) && (held(n) ? still.has(n.id) : !goes(n))).map((n) => n.text);
  for (const run of runs(text, notes.filter((n) => !inside(n)))) if (run.some(goes)) without(text, run, goes, s.body, more, onsetIn(text, s.title));
  const sort = [slice(doc, A, B), there, text].map((x) => x.split('\n').find((l) => BREAK.test(l))).find(Boolean)?.trim() || '***', gap = '\n\n' + sort + '\n\n', into = !its.length ? onset(state, t) : at < its.length ? its[at].from : its.at(-1).to;
  more.push({ from: into, insert: state.toText(!its.length ? words + (there.slice(onsetIn(there, t.title)).trim() ? '\n\n' : '') : at < its.length ? words + gap : gap + words) });
  const first = ChangeSet.of(more, doc.length), now = first.apply(doc), ends = [[s, stay], [t, come]].filter(([, l]) => l.length).map(([c, l]) => { const end = first.mapPos(c.end, 1); return { from: end, insert: state.toText(gapBefore(now, first.mapPos(c.body, -1), end) + l.join('\n')) }; }), second = ChangeSet.of(ends, now.length);
  return change(state, first.compose(second), { selection: { anchor: second.mapPos(first.mapPos(into, -1) + (its.length && at === its.length ? gap.length : 0), -1) }, scrollIntoView: true });
}
