// Where an agent's change stands in a text, and how your text and its text become one when both were written at once.
import { locate, runs } from '../desk/passage.js';

/** Where a change stands now, in a text it was put into: from, and the parts of it that are new. Nothing new: a cut. */
export function stretches(text, c) {
  if (!c.instead.trim()) { const l = c.before.slice(-24), r = c.after.slice(0, 24), i = text.indexOf(l + r); return i < 0 || !(l + r).trim() ? null : [{ from: i + l.length, to: i + l.length }]; }
  const at = locate(text, { ...c, words: c.instead }); if (at < 0) return null; let more = 0; const out = [];
  for (const r of runs(c.words, c.instead)) { const from = r.from + more, lead = /^\s*/.exec(r.insert)[0].length, put = r.insert.trim().length; out.push({ from: at + from + (put ? lead : 0), to: at + from + (put ? lead + put : 0) }); more += r.insert.length - (r.to - r.from); } return out;
}
/** Your text and the agent's, both begun from the same: yours, with all of its changes that stand clear of what you wrote. null: more than its changes happened there. */
export function together(was, theirs, mine, changes) {
  let rest = theirs; for (const c of [...changes].sort((a, b) => b.at - a.at)) { const s = c.instead.trim() ? locate(rest, { ...c, words: c.instead }) : stretches(rest, c)?.[0].from ?? -1; if (s < 0) return null; rest = rest.slice(0, s) + c.words + rest.slice(s + c.instead.length); }
  if (rest.trimEnd() !== was.trimEnd()) return null; let text = mine; const waits = [];
  for (const c of [...changes].sort((a, b) => b.at - a.at)) { const a = was.lastIndexOf('\n\n', Math.max(0, c.at - 1)), b = was.indexOf('\n\n', c.at + c.words.length), whole = was.slice(a < 0 ? 0 : a, b < 0 ? was.trimEnd().length : b), i = whole.trim() ? text.indexOf(whole) : -1; if (i < 0 || text.indexOf(whole, i + 1) >= 0) { waits.push(c.id); continue; } const s = i + c.at - (a < 0 ? 0 : a); text = text.slice(0, s) + c.instead + text.slice(s + c.words.length); }
  return { text, waits };
}
