// Where an agent's change stands in a text, and how your text and its text become one when both were written at once.
import { runs } from '../desk/passage.js';
import { placeOf } from './near.js';

/** What was written into an empty chapter ends with the end of its file, which is not there while you write in it. */
const written = (text, c) => (/\n$/.test(c.instead) && !text.includes(c.instead) ? { ...c, instead: c.instead.trimEnd() } : c);
/** Where a change stands now, in a text it was put into: from, and the parts of it that are new. Nothing new: a cut. */
export function stretches(text, change) {
  const c = written(text, change);
  if (!c.instead.trim()) { const i = placeOf(text, c, c.instead); return i < 0 ? null : [{ from: i, to: i }]; }
  const at = placeOf(text, c, c.instead); if (at < 0) return null; let more = 0; const out = [];
  for (const r of runs(c.words, c.instead)) { const from = r.from + more, lead = /^\s*/.exec(r.insert)[0].length, put = r.insert.trim().length; out.push({ from: at + from + (put ? lead : 0), to: at + from + (put ? lead + put : 0) }); more += r.insert.length - (r.to - r.from); } return out;
}
/** Where these paragraphs stand in a text, word for word and with nothing added to them; -1 when they do not, or twice. */
function untouched(text, whole) {
  if (!whole.trim()) return -1; const all = []; for (let i = text.indexOf(whole); i >= 0; i = text.indexOf(whole, i + 1)) if ((!i || text.slice(i - 2, i) === '\n\n') && (text.startsWith('\n\n', i + whole.length) || !text.slice(i + whole.length).trim())) all.push(i); return all.length === 1 ? all[0] : -1;
}
/**
 * What the changes did, as pieces of the text from before: { at, len, put, ids }. Each is taken out of the text again, in
 * whatever order it can be; one that was written into the words of another is one piece with it. null: more than that happened.
 */
export function pieces(was, theirs, changes) {
  let rest = theirs, left = [...changes].reverse().map((c) => written(theirs, c)), out = [];
  for (let more = true; more && left.length;) { more = false; left = left.filter((c) => {
    const s = placeOf(rest, c, c.instead); if (s < 0) return true; const e = s + c.instead.length, by = c.words.length - c.instead.length, ends = (p) => p.at + p.len, over = out.filter((p) => p.at < e && ends(p) > s || (!p.len && p.at > s && p.at < e)), from = Math.min(s, ...over.map((p) => p.at)), to = Math.max(e, ...over.map(ends));
    let put = rest.slice(from, to); for (const p of over.sort((a, b) => b.at - a.at)) put = put.slice(0, p.at - from) + p.put + put.slice(ends(p) - from);
    rest = rest.slice(0, s) + c.words + rest.slice(e); out = out.filter((p) => !over.includes(p)); for (const p of out) if (p.at >= e && (p.at > s || p.len)) p.at += by; out.push({ at: from, len: to - from + by, put, ids: [c.id, ...over.flatMap((p) => p.ids)] }); more = true; return false;
  }); }
  return left.length || rest.trimEnd() !== was.trimEnd() ? null : out.sort((a, b) => a.at - b.at);
}
/** Your text and the agent's, both begun from the same: yours, with all of its changes that stand clear of what you wrote. null: more than its changes happened there. */
export function together(was, theirs, mine, changes) {
  const all = pieces(was, theirs, changes); if (!all) return null; const waits = [], puts = []; let text = mine;
  for (const p of all) {
    const old = was.slice(p.at, p.at + p.len), first = p.at + (old.trim() ? /^\s*/.exec(old)[0].length : 0), last = Math.max(first, p.at + old.trimEnd().length), i = was.lastIndexOf('\n\n', Math.max(0, first - 1)), a = i < 0 || first === 0 ? 0 : i + 2, b = was.indexOf('\n\n', last);
    const there = untouched(mine, was.slice(a, b < 0 ? was.trimEnd().length : b)), from = there + p.at - a; if (there < 0 || from < 0 || mine.slice(from, from + p.len) !== old) waits.push(...p.ids); else puts.push({ from, p });
  }
  for (const { from, p } of puts.sort((x, y) => y.from - x.from || y.p.at - x.p.at)) text = text.slice(0, from) + p.put + text.slice(from + p.len);
  return { text, waits };
}
