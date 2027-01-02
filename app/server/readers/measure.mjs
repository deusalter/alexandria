// What can be counted in prose, counted here, on this computer: how long the sentences are and how they follow one another, what joins
// them, which words come back. A reader that is a language model is bad at counting and quick to claim; a person wants to see the gait
// of a chapter at a glance. Nothing here says whether anything is good.

const COMMON = new Set(('the a an and or but nor for so yet of to in on at by with from into onto upon over under out up down off as than then that this these those there here it its he him his she her hers they them their theirs we us our ours you your yours i me my mine who whom whose which what when where why how is are was were be been being am do does did done have has had having will would shall should can could may might must not no nor if because while though although until unless since before after again once only just even still also too very much more most some any each every all both few many one two such same other another own about against between through during without within along across behind beyond').split(' '));
const SEG = new Map();
const cut = (text, kind, lang) => { const k = kind + lang; if (!SEG.has(k)) { let s; try { s = new Intl.Segmenter(lang || 'en', { granularity: kind }); } catch { s = new Intl.Segmenter('en', { granularity: kind }); } SEG.set(k, s); } return SEG.get(k).segment(text); };
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** How many words a text has, also where they are written without spaces between them. */
export const countOf = (text) => (UNSPACED.test(text) ? wordsOf(text).length : (text.match(/[\p{L}\p{N}]+/gu) || []).length);
const wordsOf = (text, lang) => { const out = []; for (const s of cut(text, 'word', lang)) if (s.isWordLike) out.push(s.segment); return out; };
// An opening mark that the segmenter leaves at the end of a sentence, and "said" after a closed quotation, belong with what comes next or before.
function sentencesOf(text, lang) {
  const out = [];
  for (const { segment } of cut(text.replace(/\s+/g, ' '), 'sentence', lang)) {
    const s = segment.trim(); if (!s) continue;
    const last = out.at(-1);
    if (last && (/^[\p{Ll}]/u.test(s) || /\b(?:Mr|Mrs|Ms|Dr|St|No|vs|etc|e\.g|i\.e)\.$/.test(last) || !/[\p{L}\p{N}]/u.test(s))) out[out.length - 1] = last + ' ' + s; else out.push(s);
  }
  return out;
}
const median = (l) => { const s = [...l].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[s.length >> 1] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2)) : 0; };
const begins = (s, n = 6) => s.split(' ').slice(0, n).join(' ');

/** paragraphs: [{ n, text }]. -> { words, gait: [{ n, sentences: [words of each] }], sentences: [{ p, words, text }], … } */
export function measure(paragraphs, { lang = 'en' } = {}) {
  const sentences = [];
  const gait = paragraphs.map((p, i) => {
    const l = sentencesOf(p.text, lang).map((text) => ({ p: p.n ?? i + 1, text, list: wordsOf(text, lang) })).filter((s) => s.list.length);
    sentences.push(...l);
    return { n: p.n ?? i + 1, sentences: l.map((s) => s.list.length) };
  });
  const all = sentences.flatMap((s) => s.list.map((w) => ({ w: w.toLocaleLowerCase(lang), p: s.p })));
  const lengths = sentences.map((s) => s.list.length);
  const joined = sentences.map((s) => ({ ...s, ands: s.list.filter((w) => /^(?:and|und|et|y|e)$/i.test(w)).length }));

  // Sentences of nearly the same length, one after another.
  const even = [];
  for (let a = 0; a < lengths.length;) { let b = a + 1, lo = lengths[a], hi = lengths[a]; while (b < lengths.length) { const l = Math.min(lo, lengths[b]), h = Math.max(hi, lengths[b]); if (h - l > Math.max(3, l * 0.35)) break; lo = l; hi = h; b++; } if (b - a >= 5) even.push({ from: sentences[a].p, to: sentences[b - 1].p, count: b - a, lo, hi, text: begins(sentences[a].text) }); a = b - a >= 5 ? b : a + 1; }

  // The same beginning, again and again.
  const first = new Map(); for (const s of sentences) { const k = s.list.slice(0, 2).join(' ').toLocaleLowerCase(lang), one = s.list[0].toLocaleLowerCase(lang); for (const x of new Set([k, one])) first.set(x, [...(first.get(x) || []), s.p]); }
  const openings = [...first].filter(([k, l]) => l.length >= Math.max(3, sentences.length * (k.includes(' ') ? 0.08 : 0.2))).sort((a, b) => b[1].length - a[1].length).slice(0, 4).map(([words, l]) => ({ words, count: l.length }));

  // Words that come back close to where they stood.
  const at = new Map(); all.forEach(({ w }, i) => { if (w.length > 3 && !COMMON.has(w)) at.set(w, [...(at.get(w) || []), i]); });
  const returning = [...at].filter(([, l]) => l.length >= 3 && l.some((x, i) => l[i + 2] - x <= 220)).sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([word, l]) => ({ word, count: l.length }));

  const likened = sentences.flatMap((s) => [...s.text.matchAll(/\b(?:as if|as though|like (?:a|an|the|some|one|somebody|someone|something)\b|as \w+ as)/gi)].map((m) => ({ p: s.p, words: s.text.slice(m.index, m.index + 60).split(' ').slice(0, 7).join(' ') })));
  const inGeneral = sentences.map((s) => ({ p: s.p, count: s.list.filter((w) => /(?:ness|tion|sion|ity|ment|ence|ance|hood|dom|ism)s?$/i.test(w) && w.length > 5).length, words: s.list.length }));
  const text = paragraphs.map((p) => p.text).join('\n');
  const marks = { ';': (text.match(/;/g) || []).length, ':': (text.match(/:/g) || []).length, '—': (text.match(/—|--|–/g) || []).length, '?': (text.match(/\?/g) || []).length, ',': (text.match(/,/g) || []).length, '.': (text.match(/\./g) || []).length };
  return { words: all.length, gait, sentences: sentences.map(({ list, ...s }) => ({ ...s, words: list.length })), median: median(lengths), longest: joined.reduce((a, b) => (b.list.length > (a?.list.length || 0) ? b : a), null), chained: joined.filter((s) => s.ands >= 5).sort((a, b) => b.ands - a.ands).slice(0, 2), even, openings, returning, likened, inGeneral, marks };
}

/** The same in words, only what stands out. For a reader that would otherwise guess. */
export function inWords(m) {
  if (!m.words) return '';
  const l = m.sentences.map((s) => s.words), out = [`${m.words} words in ${l.length} sentence${l.length === 1 ? '' : 's'}${l.length > 1 ? `; half of them have ${m.median} words or fewer` : ''}.`];
  if (m.longest && m.longest.list.length > Math.max(40, m.median * 2)) out.push(`The longest has ${m.longest.list.length} words (paragraph ${m.longest.p}, “${begins(m.longest.text)} …”).`);
  const short = m.sentences.filter((s) => s.words <= 4); if (short.length >= 2 && m.median > 10) out.push(`${short.length} have four words or fewer: ${short.slice(0, 5).map((s) => `“${s.text}” (${s.p})`).join(', ')}.`);
  for (const s of m.chained) out.push(`One sentence of paragraph ${s.p} is carried on with “and” ${s.ands} times (“${begins(s.text)} …”).`);
  for (const e of m.even.slice(0, 3)) out.push(`${e.count} sentences in a row have between ${e.lo} and ${e.hi} words, from “${e.text} …” (paragraph ${e.from}${e.to !== e.from ? ` to ${e.to}` : ''}).`);
  if (m.openings.length) out.push(`Sentences that begin alike: ${m.openings.map((o) => `“${o.words}” ${o.count} times`).join(', ')}.`);
  if (m.returning.length) out.push(`Words that come back close together: ${m.returning.map((r) => `${r.word} ${r.count}`).join(', ')}.`);
  out.push(m.likened.length ? `Spoken comparisons (like, as if, as … as): ${m.likened.length}${m.likened.length <= 6 ? `, ${m.likened.map((x) => `“${x.words}” (${x.p})`).join(', ')}` : ''}.` : 'No spoken comparison (like, as if).');
  if (!m.marks['.'] && m.words > 80) out.push('There is no full stop.'); if (!m.marks[','] && m.words > 80) out.push('There is no comma.');
  return out.join('\n');
}
