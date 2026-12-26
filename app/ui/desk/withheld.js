// What stays with you when your words go to an agent: notes to self and the marks of quotations, which are <!-- … -->, notes to
// self as Obsidian has them, %%…%%, over as many lines as they have, and to the end where one was never closed; and footnotes,
// which stand in the margin. Used by the page and by the server.
const NOTE = '(?:<!--[\\s\\S]*?(?:-->|(?![\\s\\S]))|%{2,}[\\s\\S]*?(?:%{2,}|(?![\\s\\S])))', LINE = `(?:${NOTE}|[^\\n])*`;
// What to look for. Ask the functions below for the places: in code %% is no note, and an expression cannot know about code.
export const NOTES = new RegExp(NOTE, 'g'), HELD = new RegExp(`${NOTE}|^\\[\\^[^\\]\\s]+\\]:${LINE}(?:\\n(?:[ \\t]*\\n)*[ \\t]+(?=\\S)${LINE})*`, 'gm');
const FOOTNOTE = /^\[\^[^\]\s]+\]:[^\n]*(?:\n(?:[ \t]*\n)*[ \t]+(?=\S)[^\n]*)*/gm;
const MARK = /<!--|%{2,}|`+|~{3,}/g, FENCE = /(?<![^\n])(`{3,}(?=[^`\n]*(?:\n|$))|~{3,})[^\n]*/g;
// Fences that stand further in, or in a list or a quotation: where such a one ends is not always plain, so then no fence counts.
const INNER = /^(?=[ \t>*+\-\d.)])[ \t>*+\-\d.)]*(?:`{3}|~{3})/m;
/** The fences at the left edge that are closed: where each begins → [what is in it from, to, where it is over]. */
function fencesOf(text) {
  const out = new Map(); if (INNER.test(text)) return out;
  FENCE.lastIndex = 0;
  for (let m; (m = FENCE.exec(text)); ) {
    const end = new RegExp(`(?<![^\\n])${m[1]}${m[1][0]}*[ \\t]*(?=\\r?\\n|$)`, 'g'); end.lastIndex = FENCE.lastIndex;
    const close = end.exec(text); if (!close) break;
    out.set(m.index, [m.index + m[1].length, close.index, end.lastIndex]); FENCE.lastIndex = end.lastIndex;
  }
  return out;
}
/** What stands between backticks in a paragraph, told in the same way. When they do not pair up on every line of it, nothing counts. */
function tickedIn(paragraph, start) {
  const out = new Map(); if (paragraph.includes('\\`')) return out;
  let at = start;
  for (const line of paragraph.split('\n')) {
    const runs = [...line.matchAll(/`+/g)];
    for (let i = 0; i < runs.length; i += 1) {
      const to = runs.findIndex((r, k) => k > i && r[0] === runs[i][0]); if (to < 0) return new Map();
      const n = runs[i][0].length; out.set(at + runs[i].index, [at + runs[i].index + n, at + runs[to].index, at + runs[to].index + n]); i = to;
    }
    at += line.length + 1;
  }
  return out;
}
/** Where the notes to self stand, [[from, to]]. %% is none in a fence at the left edge that is closed, and none between backticks on one line; in doubt it is one. */
function notesIn(text) {
  const out = []; if (!text.includes('<!--') && !text.includes('%%')) return out;
  const fences = fencesOf(text); let at = 0, end = -1, ticked = null;
  const note = (from, mark) => { // up to where it ends, or to the end
    const over = mark === '<!--' ? /-->/g : /%{2,}/g; over.lastIndex = from + mark.length;
    out.push([from, at = over.exec(text) ? over.lastIndex : text.length]);
  };
  const tick = (k) => {
    if (k > end) { // the paragraph it stands in
      const before = [...text.slice(end + 1, k).matchAll(/\n[ \t\r]*(?=\n)/g)].at(-1), next = /\n[ \t\r]*\n/g; next.lastIndex = k;
      const from = end + 1 + (before ? before.index + before[0].length : 0); end = next.exec(text)?.index ?? text.length;
      ticked = tickedIn(text.slice(from, end), from);
    }
    return ticked.get(k);
  };
  for (;;) {
    MARK.lastIndex = at; const m = MARK.exec(text); if (!m) return out;
    const k = m.index; at = k + m[0].length;
    if (m[0] === '<!--' || m[0][0] === '%') { note(k, m[0]); continue; }
    const code = fences.get(k) || (m[0][0] === '`' && tick(k)); if (!code) continue;
    const [from, to, after] = code; at = from; // <!-- is a note in code too, and may end beyond it
    for (let c = text.indexOf('<!--', at); c >= 0 && c < to && at <= to; c = text.indexOf('<!--', at)) note(c, '<!--');
    at = Math.max(at, after);
  }
}
// They are struck from a whole text before anything is cut out of it, for half a note no longer looks like one. Every other
// sign keeps its place; what is cut out then is closed up.
export function struck(text, what = HELD) {
  let out = '', at = 0; const gone = (n) => '\0'.repeat(n);
  for (const [from, to] of notesIn(text)) { out += text.slice(at, from) + gone(to - from); at = to; }
  out += text.slice(at); return what === NOTES ? out : out.replace(FOOTNOTE, (m) => gone(m.length));
}
export const closed = (text) => text.replace(/\0+/g, '');
/** The places of what is struck from a text: [[from, to]]. */
export const placesOf = (text, what = NOTES) => [...struck(text, what).matchAll(/\0+/g)].map((m) => [m.index, m.index + m[0].length]);
/** Your words as an agent is given them: without your notes to yourself, also where two halves of a mark come together when one is gone. */
export function given(text) {
  let words = String(text ?? '');
  for (;;) { const next = closed(struck(words, NOTES)); if (next.length === words.length) return words; words = next; }
}
/** The paragraphs of a draft without its notes, each in its place: one that was nothing but a note is empty. */
export function apart(paragraphs) {
  if (!paragraphs.some((p) => p.includes('<!--') || p.includes('%%'))) return paragraphs;
  const all = struck(paragraphs.join('\n\n'), NOTES); // a note may run over several of them
  let at = 0;
  return paragraphs.map((p) => { const own = all.slice(at, at + p.length); at += p.length + 2; return own.includes('\0') ? closed(own).trim() : own; });
}
/**
 * Where words of a draft stand in it, as { start, end }, or null: told by their letters alone. A quotation has lost the marks, the
 * notes and the numbers of footnotes that stand between them in the text. before: what stands in front of them, where they stand twice.
 */
export function placeOfWords(text, quote, before = '') {
  const at = [], letters = (t, keep) => { let out = ''; for (const m of struck(t.replace(/\[\^[^\]\s]+\]/g, (n) => '\0'.repeat(n.length)), NOTES).matchAll(/[\p{L}\p{N}]/gu)) { out += m[0]; if (keep) for (let i = 0; i < m[0].length; i += 1) at.push([m.index, m.index + m[0].length]); } return out; };
  const all = letters(text, true), its = letters(quote), then = its && before ? all.indexOf(its, letters(before).length) : -1, k = then < 0 && its ? all.indexOf(its) : then;
  return k < 0 ? null : { start: at[k][0], end: at[k + its.length - 1][1] };
}
/** The notes as spaces and line ends, for whoever counts places in the text: they and the paragraphs stay as they were. */
export function blank(text, keeps = () => false, as = ' ') {
  let out = '', at = 0;
  for (const [from, to] of notesIn(text)) { out += text.slice(at, from) + (keeps(from, to) ? text.slice(from, to) : text.slice(from, to).replace(/[^\n]/g, as)); at = to; }
  return out + text.slice(at);
}
