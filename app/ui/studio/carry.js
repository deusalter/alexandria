// A footnote goes where its number goes. The number stands in a paragraph and the words at the end of the chapter, out of
// sight, so whoever cuts the paragraph would leave the words behind. Here they go along: into the clipboard as ordinary
// Markdown, out of the chapter they were cut from, and to the end of the one they come into, under a number that is free.
// And a footnote whose number stays is never cut with the hidden end of its chapter.
import { ChangeSet, EditorState } from '../vendor/codemirror/state.js';
import { BREAK, change, copied, indexAt, scenes, section, sections, structural } from './text.js';
import { footnotes, gapBefore } from './sides.js';

const REF = /\[\^([^\]\s]+)\](?!:)/g, ANY = /\[\^([^\]\s]+)\]/g, DEF = /^\[\^([^\]\s]+)\]:/;
const idOf = (line) => DEF.exec(line)?.[1], goesOn = (line) => /^(\t| {2,})\S/.test(line || '');   // goesOn: a footnote of several paragraphs
const refs = (text) => { const out = new Set(); if (text.includes('[^')) for (const l of text.split('\n')) if (!DEF.test(l)) for (const m of l.matchAll(REF)) out.add(m[1]); return out; };
const defs = (text) => { const out = new Map(); if (text.includes(']:')) for (const l of text.split('\n')) { const id = idOf(l); if (id && !out.has(id)) out.set(id, l.slice(l.indexOf(']:') + 2).trim()); } return out; };
const free = (used) => { let k = 1; while (used.has(String(k))) k++; used.add(String(k)); return String(k); };
const several = (doc, at, end) => { for (let l = doc.lineAt(at); l.to < end;) { l = doc.line(l.number + 1); if (l.text.trim()) return goesOn(l.text); } return false; };

// ---- out: the chosen words, and after them the words of their footnotes ----
export function leaving(text, state) {
  const { ranges, main: r } = state.selection; if (!text.includes('[^') || ranges.length > 1) return copied(text);
  const first = indexAt(state, r.from), last = indexAt(state, r.to), used = new Set(), notes = []; let out = '';
  for (let i = first; i <= last; i++) {                // two chapters may each have a footnote 1
    const s = section(state, i), all = s.kind === 'chapter' ? footnotes(state, s) : { no: new Map(), defs: new Map() }, other = new Map();
    let part = first === last ? text : state.sliceDoc(Math.max(s.pos, r.from), Math.min(i < last ? s.end + 1 : s.end, r.to)); const here = refs(part), lines = part.split('\n');
    if (lines.length > 1) part = lines.filter((l, k) => { const id = idOf(l); return !id || here.has(id) || !all.no.has(id) || goesOn(lines.slice(k + 1).find((x) => x.trim())); }).join('\n');   // chosen unseen, and its number was not
    const own = defs(part);
    for (const id of new Set([...here, ...own.keys()])) { if (used.has(id)) other.set(id, free(new Set([...used, ...here, ...own.keys(), ...other.values()]))); used.add(other.get(id) || id); }
    if (other.size) part = part.replace(ANY, (m, id) => (other.has(id) ? `[^${other.get(id)}]` : m));
    for (const id of here) if (!own.has(id) && all.defs.has(id)) notes.push(`[^${other.get(id) || id}]: ${all.defs.get(id).text}`);
    out += copied(part);
  }
  return notes.length ? out.replace(/\n+$/, '') + '\n\n' + notes.join('\n') : out;
}

// ---- in: what to do about footnotes that came with words put in at a..b of a chapter that is now body..end ----
// Their words are taken from where they came (more) and go to the chapter's end (notes). One of several paragraphs, or
// one that is there twice, stays as it came. -> the ids of the numbers that stand in the chapter then.
function settle(doc, a, b, { body, end }, more, notes) {
  const text = doc.sliceString(a, b, '\n'), around = doc.sliceString(body, a, '\n') + '\n' + doc.sliceString(b, end, '\n'), there = refs(around), its = refs(text), had = defs(around), as = new Map(), lines = text.split('\n'), ids = lines.map(idOf); let at = a;
  const rows = lines.map((l, i) => { const id = ids[i], one = id && its.has(id) && ids.indexOf(id) === ids.lastIndexOf(id) && !goesOn(lines.slice(i + 1).find((x) => x.trim())), r = { l, from: at, to: at + l.length, id: one ? id : null }; at += l.length + 1; return r; });
  const used = new Set([...there, ...had.keys(), ...its, ...ids.filter(Boolean)]);
  for (const r of rows) if (r.id) {
    const words = r.l.slice(r.l.indexOf(']:') + 2); if (!there.has(r.id) && had.get(r.id) === words.trim()) { as.set(r.id, r.id); continue; }   // moved within its chapter: its words are there already
    const id = there.has(r.id) || had.has(r.id) ? free(used) : r.id; as.set(r.id, id); notes.push(`[^${id}]:${words}`);
  }
  if (!as.size) return new Set([...there, ...its]);
  let tail = rows.length; while (tail > 1 && (rows[tail - 1].id || !rows[tail - 1].l.trim())) tail--; if (!rows.slice(tail).some((r) => r.id)) tail = rows.length;   // the last ones, with the empty lines before them
  rows.slice(0, tail).forEach((r, i) => {
    if (r.id) more.push({ from: r.from, to: r.to + 1 }); else if (!ids[i]) for (const m of r.l.matchAll(REF)) if (as.has(m[1]) && as.get(m[1]) !== m[1]) more.push({ from: r.from + m.index + 2, to: r.from + m.index + 2 + m[1].length, insert: as.get(m[1]) });
  });
  const shut = rows[tail - 1].to; let stop = b; if (b < end && doc.sliceString(b, b + 1) !== '\n') while (stop > shut && doc.sliceString(stop - 1, stop) === '\n') stop--;   // a paragraph put before another keeps its line
  if (shut < stop) more.push({ from: shut, to: stop }); return new Set([...there, ...[...its].map((id) => as.get(id) || id)]);
}

// ---- and gone ----
// Runs when everything else has had its say about a change, and adds to it, so one undo takes all of it back.
export const follow = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(structural) || !['input', 'delete', 'move'].some((e) => tr.isUserEvent(e)) || tr.isUserEvent('input.note') || tr.isUserEvent('delete.note')) return tr;
  const st = tr.startState, cut = [], put = [];
  tr.changes.iterChanges((from, to, a, b, ins) => { if (to > from && st.sliceDoc(from, to).includes('[^')) cut.push([from, to]); if (ins.length > 5 && /(^|\n)\[\^[^\]\s]+\]:/.test(ins.toString())) put.push([a, b]); });
  if (!cut.length && !put.length) return tr;
  const doc = tr.newDoc, more = [], ends = [];
  for (const s of sections(st)) {
    const at = { body: tr.changes.mapPos(s.body, -1), end: tr.changes.mapPos(s.end, 1) }, came = put.filter(([a, b]) => a >= at.body && b <= at.end), gone = cut.filter(([from, to]) => from < s.end && to > s.body); if (s.kind !== 'chapter' || (!came.length && !gone.length)) continue;
    const notes = [], kept = []; let left = null; for (const [a, b] of came) left = settle(doc, a, b, at, more, notes);
    if (gone.length) {
      const now = doc.sliceString(at.body, at.end, '\n'), had = defs(now), { no, defs: was } = footnotes(st, s); left ||= refs(now);
      for (const [id, d] of was) {
        if (!no.has(id) || several(st.doc, d.to, s.end)) continue; const taken = gone.some(([from, to]) => from < d.to && to > d.from);
        if (left.has(id)) { if (taken && !had.has(id)) kept.push(`[^${id}]: ${d.text}`); }                            // its number stays
        else if (!taken) more.push({ from: Math.max(at.body, tr.changes.mapPos(d.from, 1) - 1), to: tr.changes.mapPos(d.to, -1) });   // its last number went
      }
    }
    if (kept.length || notes.length) ends.push({ ...at, notes: [...kept, ...notes] });
  }
  if (!more.length && !ends.length) return tr;
  const first = ChangeSet.of(more, doc.length), text = first.apply(doc), caret = first.mapPos(tr.newSelection.main.head, -1);
  const last = ends.map(({ body, end, notes }) => { const at = first.mapPos(end, 1); return { from: at, insert: (caret === at ? '\n\n' : gapBefore(text, first.mapPos(body, -1), at)) + notes.join('\n') }; });   // where you write on is never the footnote's line
  return [tr, { changes: first, sequential: true }, { changes: last, sequential: true }];
});

// ---- a scene to another chapter ----
// The footnotes of a text, each with the paragraphs that go on it: [{ id, from, to }], and the text without them.
function apart(text) {
  const lines = text.split('\n'), notes = [], rest = []; let at = 0, open = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], id = idOf(l), end = at + l.length;
    if (id) notes.push(open = { id, from: at, to: end }); else if (open && goesOn(l)) open.to = end; else if (l.trim()) { open = null; rest.push([at, end]); }
    at = end + 1;
  }
  let words = '', last = 0; for (const n of notes) { words += text.slice(last, n.from).replace(/\n+$/, ''); last = n.to; } return { notes, words: (words + text.slice(last)).replace(/^\n+/, ''), rest: rest.map(([a, b]) => text.slice(a, b)).join('\n') };
}
// Scene i of the chapter s goes to the place `at` among the scenes of the chapter t, with one of the breaks beside it and
// with its footnotes. A footnote another scene shows as well stays there too.
export function carryScene(state, s, i, t, at) {
  const own = scenes(state, s), its = scenes(state, t); if (!own[i] || t.kind !== 'chapter' || t.i === s.i || at < 0 || at > its.length) return null;
  const scene = own[i], A = i < own.length - 1 || !i ? scene.from : own[i - 1].to, B = i < own.length - 1 ? own[i + 1].from : scene.to, say = (a, b) => state.doc.sliceString(a, b, '\n');
  const here = apart(say(s.body, s.end)), words = apart(say(scene.from, scene.to)).words, shown = refs(words), still = refs(apart(say(s.body, A) + '\n\n' + say(B, s.end)).rest), there = say(t.body, t.end), used = new Set([...refs(there), ...defs(there).keys(), ...shown]), as = new Map();
  const sign = (say(A, B) + '\n' + there).split('\n').find((l) => BREAK.test(l))?.trim() || '***', out = [{ from: A, to: B }], stay = [], come = [];
  for (const n of here.notes) {
    const from = s.body + n.from, to = s.body + n.to, inside = from >= A && to <= B, text = say(from, to);
    if (shown.has(n.id)) { if (!as.has(n.id)) as.set(n.id, refs(there).has(n.id) || defs(there).has(n.id) ? free(used) : n.id); come.push('[^' + as.get(n.id) + text.slice(text.indexOf(']:'))); }
    if (inside && (still.has(n.id) || !shown.has(n.id))) stay.push(text); else if (!inside && shown.has(n.id) && !still.has(n.id)) out.push({ from: Math.max(s.body, from - 1), to });
  }
  const scenery = words.replace(ANY, (m, id) => (as.has(id) ? `[^${as.get(id)}]` : m)), gap = '\n\n' + sign + '\n\n', into = !its.length ? t.body : at < its.length ? its[at].from : its.at(-1).to;
  out.push({ from: into, insert: state.toText(!its.length ? scenery + (there.trim() ? '\n\n' : '') : at < its.length ? scenery + gap : gap + scenery) });
  const first = ChangeSet.of(out, state.doc.length), doc = first.apply(state.doc), ends = [[s, stay], [t, come]].filter(([, l]) => l.length).map(([c, l]) => { const end = first.mapPos(c.end, 1); return { from: end, insert: state.toText(gapBefore(doc, first.mapPos(c.body, -1), end) + l.join('\n')) }; });
  const last = ChangeSet.of(ends, doc.length), start = last.mapPos(first.mapPos(into, -1) + (its.length && at === its.length ? gap.length : 0), -1);
  return change(state, first.compose(last), { selection: { anchor: start }, scrollIntoView: true });
}
