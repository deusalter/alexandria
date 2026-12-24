// Where an agent's change stands in a text, and how your text and its text become one when both were written at once.
import { runs } from '../desk/passage.js';
import { known, placeOf } from './near.js';

/** Where a change stands now, in a text it was put into: from, and the parts of it that are new. Nothing new: a cut. */
export function stretches(text, c) {
  if (!c.instead.trim()) { for (const k of known(c)) { const l = k.before.slice(-24), r = k.after.slice(0, 24), i = text.indexOf(l + r); if (i >= 0 && (l + r).trim()) return [{ from: i + l.length, to: i + l.length }]; } return null; }
  const at = placeOf(text, c, c.instead); if (at < 0) return null; let more = 0; const out = [];
  for (const r of runs(c.words, c.instead)) { const from = r.from + more, lead = /^\s*/.exec(r.insert)[0].length, put = r.insert.trim().length; out.push({ from: at + from + (put ? lead : 0), to: at + from + (put ? lead + put : 0) }); more += r.insert.length - (r.to - r.from); } return out;
}
/** Where these paragraphs stand in a text, word for word and with nothing added to them; -1 when they do not, or twice. */
function untouched(text, whole) {
  if (!whole.trim()) return -1; const all = []; for (let i = text.indexOf(whole); i >= 0; i = text.indexOf(whole, i + 1)) if ((!i || text.slice(i - 2, i) === '\n\n') && (text.startsWith('\n\n', i + whole.length) || !text.slice(i + whole.length).trim())) all.push(i); return all.length === 1 ? all[0] : -1;
}
/** Your text and the agent's, both begun from the same: yours, with all of its changes that stand clear of what you wrote. null: more than its changes happened there. */
export function together(was, theirs, mine, changes) {
  let rest = theirs; for (const c of [...changes].sort((a, b) => b.at - a.at)) { const s = c.instead.trim() ? placeOf(rest, c, c.instead) : stretches(rest, c)?.[0].from ?? -1; if (s < 0) return null; rest = rest.slice(0, s) + c.words + rest.slice(s + c.instead.length); }
  if (rest.trimEnd() !== was.trimEnd()) return null; const waits = [], puts = []; let text = mine;
  for (const c of changes) {
    const i = was.lastIndexOf('\n\n', Math.max(0, c.at - 1)), a = i < 0 ? 0 : i + 2, b = was.indexOf('\n\n', c.at + c.words.length), at = untouched(mine, was.slice(a, b < 0 ? was.trimEnd().length : b));
    if (at < 0) waits.push(c.id); else puts.push({ from: at + c.at - a, c });
  }
  for (const { from, c } of puts.sort((x, y) => y.from - x.from)) text = text.slice(0, from) + c.instead + text.slice(from + c.words.length);
  return { text, waits };
}
