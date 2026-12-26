// Which source is meant by a few letters: part of a name, a word of a title, a year. The person's own sources come first,
// then books in the Library that are not among them yet. Knows nothing of the page or the server.
import { familyOf, peopleIn } from './names.js';
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const wordsOf = (s) => fold(s).match(/[\p{L}\p{N}]+/gu) || [];
const lastName = (a) => a.trim().split(/\s+/).at(-1) || '';

// sources: [{ key, author, year, title, workId }], works: the Library's. -> rows ready to be searched
export function rowsFrom(sources, works = []) {
  const have = new Set(sources.map((s) => s.workId).filter(Boolean));
  const own = sources.map((s) => ({ key: s.key || s.id, id: s.id || s.key, author: s.author || '', year: String(s.year || ''), title: s.title || '', type: s.type, workId: s.workId || null, file: !!s.file }));
  const books = works.filter((w) => !have.has(w.id)).map((w) => ({ key: null, id: null, author: w.author || '', year: w.yearLabel || (w.year ? String(w.year) : ''), title: w.title || '', workId: w.id }));
  return [...own, ...books].map((r) => ({ ...r, names: (r.key ? r.author.split(',').map(lastName) : peopleIn(r.author).map(familyOf)).map(fold), words: [...wordsOf(r.author), ...wordsOf(r.title), ...wordsOf(r.year), ...wordsOf(r.key)] }));
}

// Every word typed has to begin a word of the source. A surname counts for most, then the title.
export function match(rows, query, used = new Map()) {
  const exact = rows.find((r) => r.key && r.key === query.trim()); if (exact) return [exact];
  const q = wordsOf(query); const out = [];
  rows.forEach((r, i) => {
    let score = 0; for (const w of q) { if (!r.words.some((x) => x.startsWith(w))) return; score += r.names.some((n) => n.startsWith(w)) ? 3 : wordsOf(r.title)[0]?.startsWith(w) ? 2 : 1; }
    out.push({ r, i, score: score * 100 + (r.key ? 40 : 0) + Math.min(30, used.get(r.key) || 0) });
  });
  return out.sort((a, b) => b.score - a.score || a.i - b.i).map((x) => x.r);
}

// What is being typed before the caret: '@mel, 42' -> { at, query, place }. Not in an address or a word.
export function typed(before) {
  const m = /(^|[\s([{“‘"';—–-])@([^@[\]\n;]*)$/u.exec(before); if (!m) return null;
  const text = m[2]; if (/^\s/.test(text) || text.length > 80) return null; const comma = text.indexOf(',');
  return { at: m.index + m[1].length, query: (comma < 0 ? text : text.slice(0, comma)).trim(), place: comma < 0 ? null : text.slice(comma + 1).trim() };
}
export const citation = (key, place) => `[@${key}${place ? ', ' + place : ''}]`;

const HEADINGS = [[/^mla|modern-language/, 'Works Cited'], [/author-date|^apa|american-psych/, 'References']];
export const headingFor = (style) => HEADINGS.find(([re]) => re.test(style || ''))?.[1] || 'Bibliography';
