// Finding a passage again in a text that goes on being written, and telling which of its words another wording changes.
// Used by the page and by the server.
export const NEAR = 48;
const same = (a, b) => { let n = 0; const most = Math.min(a.length, b.length); while (n < most && a[n] === b[n]) n++; return n; };
const sameEnd = (a, b) => { let n = 0; const most = Math.min(a.length, b.length); while (n < most && a.at(-1 - n) === b.at(-1 - n)) n++; return n; };

// p: { words, before, after, at }. Where its words stand, or -1. The same words somewhere else are not it: what stood
// beside them has to be there still, on one side at least, unless the passage is long enough to be known by itself. The empty
// lines a file ends with are not among it: the page does not have them.
export function locate(text, p) {
  if (!p.words) return -1; const before = p.before || '', after = (p.after || '').replace(/\s+$/, ''), need = p.words.length >= 40 ? 0 : Math.min(20, before.length + after.length); let best = -1, most = -1;
  for (let i = text.indexOf(p.words); i >= 0; i = text.indexOf(p.words, i + 1)) {
    const n = sameEnd(before, text.slice(Math.max(0, i - before.length), i)) + same(after, text.slice(i + p.words.length, i + p.words.length + after.length));
    if (n >= need && (n > most || (n === most && Math.abs(i - (p.at || 0)) < Math.abs(best - (p.at || 0))))) { best = i; most = n; }
  }
  return best;
}
// The same, but not where a letter or a hyphen has come to an end of it that was none before: twenty is not in twenty-one.
const GOES_ON = /[\p{L}\p{M}\p{N}-]/u;
export function stands(text, p) {
  const i = locate(text, p), grown = (now, was) => GOES_ON.test(now || ' ') && !GOES_ON.test(was || ' '); return i < 0 || grown(text[i - 1], (p.before || '').at(-1)) || grown(text[i + p.words.length], (p.after || '')[0]) ? -1 : i;
}
export const anchor = (text, from, to) => ({ before: text.slice(Math.max(0, from - NEAR), from), words: text.slice(from, to), after: text.slice(to, to + NEAR), at: from });

const TOKEN = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|\s+|[^\p{L}\p{N}\s]/gu, isWord = (t) => /[\p{L}\p{N}]/u.test(t);
// What another wording changes: [{ from, to, insert }], counted from the beginning of the words. Changes with only a word or
// two between them are one change: that is how a hand would strike it.
export function runs(words, instead) {
  if (words === instead) return []; const a = words.match(TOKEN) || [], b = instead.match(TOKEN) || []; if (a.length * b.length > 1e6) return [{ from: 0, to: words.length, insert: instead }];
  const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)); for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0, at = 0, now = null, kept = '', keptWords = 0;
  const change = () => { if (now && keptWords < 3 && kept) { now.to = at; now.insert += kept; } else if (!now || kept) out.push(now = { from: at, to: at, insert: '' }); kept = ''; keptWords = 0; };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { kept += a[i]; if (isWord(a[i])) keptWords++; at += a[i].length; i++; j++; }
    else if (i < a.length && (j >= b.length || L[i + 1][j] >= L[i][j + 1])) { change(); at += a[i++].length; now.to = at; }
    else { change(); now.insert += b[j++]; }
  }
  return out;
}
export const reworded = (words, list) => { let out = '', at = 0; for (const r of list) { out += words.slice(at, r.from) + r.insert; at = r.to; } return out + words.slice(at); };

/** A claim you took from an errand or from two agents is kept among the notes agents proposed, with its passage from there.
    It is no such note. */
export const ofErrand = p => !p.source && /^[es]-\d+: /.test(p.reason || '');
