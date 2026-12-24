// The index of a novel, as one stands at the back of a book: under each name what the draft says of it, with the chapter, as
// agents noted it down when they read the novel against itself. What no longer stands there is left out, what does not agree
// is joined, and what was opened and never closed is marked. Nobody is asked for it, and nothing is written.
import { getDraft } from '../manuscripts/draft.mjs';
import { castFor } from '../people/index.mjs';
import { keyOf } from '../people/cast.mjs';
import { stands } from '../../ui/desk/passage.js';
import { alike, isRead, kept, over } from './reading.mjs';
import { drawn, listAsked, openTexts } from './asked.mjs';
import { formatChapterId } from '../manuscripts/paths.mjs';
import { plain } from './hand.mjs';

/** Which entry a name belongs to: “Tobit Quarrie” and “Tobit” are one, unless you have said that they are two. */
function names(cast) {
  const by = new Map(), lines = cast.lines || [], apart = (cast.said?.apart || []).map((l) => l.map(keyOf)); for (const l of lines) for (const n of [l.name, ...(l.also || [])]) if (!by.has(keyOf(n))) by.set(keyOf(n), l);
  const two = (a, l) => apart.some((p) => p.includes(a) && [l.name, ...(l.also || [])].some((n) => keyOf(n) !== a && p.includes(keyOf(n))));
  return (who) => { const key = keyOf(who), l = by.get(key) || (/^\p{Lu}\S*\s+\p{Lu}/u.test(who) ? by.get(key.split(' ')[0]) : null); return l && !two(key, l) && (l.kind === 'people' || by.get(key)) ? l : null; };
}
/** -> { entries: [{ name, kind?, said: [{ id, kind, says, by, n, words, before, after, at, odd?: [key], open?: key }] }], chapters: [{ n, title }], unread: [n], by: [agent], found: { [key]: { by, why } } } */
export async function indexFor(archiveDir, ms) {
  const [{ manuscript, texts }, cast, asked, sources] = await Promise.all([getDraft(archiveDir, ms), castFor(archiveDir, ms).catch(() => ({ lines: [] })), listAsked(archiveDir, ms).then((l) => drawn(archiveDir, ms, l.filter((r) => r.found))), openTexts(archiveDir, ms)]), was = await kept(archiveDir, ms) || {}, chapters = manuscript.chapters || [];
  const text = new Map(chapters.map((c) => [formatChapterId(ms, c.n), { n: c.n, text: plain(Object.entries(texts).find(([k]) => Number(k) === c.n)?.[1].text || '') }])), found = []; for (const r of asked) for (const f of r.found) if (f.state === 'open' && !found.some((g) => alike(f, g))) found.push({ ...f, key: `${r.id}/${f.id}` });
  const of = names(cast), entries = new Map(), all = [];
  for (const { ref, agent, notes } of Object.values(was)) { const c = text.get(ref); if (c) for (const x of notes) { const at = stands(c.text, x); if (at >= 0) all.push({ who: x.who, kind: x.kind, says: x.says, by: agent, ref, n: c.n, words: x.words, before: x.before, after: x.after, at }); } }
  const seat = new Map(chapters.map((c, i) => [c.n, i])); all.sort((a, b) => seat.get(a.n) - seat.get(b.n) || a.at - b.at);
  for (const [i, { who, ref, ...x }] of all.entries()) {
    const l = of(who), key = l ? 'l' + keyOf(l.name) : keyOf(who); if (!entries.has(key)) entries.set(key, { name: l?.name || who, kind: l?.kind, line: l, said: [] }); const e = entries.get(key), here = { ref, ...x };
    if (l && !l.said) for (const n of [who, ...(l.also || [])]) if (n.length > e.name.length && keyOf(n).startsWith(keyOf(l.name) + ' ')) e.name = n;
    if (e.said.some((y) => y.n === x.n && y.kind === x.kind && y.at === x.at)) continue;      // read twice, in other parts
    const odd = found.filter((f) => f.second && [f.first, f.second].some((s) => over(s, here))).map((f) => f.key), open = found.find((f) => !f.second && over(f.first, here))?.key; e.said.push({ id: 'i' + (i + 1), ...x, ...(odd.length && { odd }), ...(open && { open }) });
  }
  const bare = (s) => s.replace(/^(?:the|an?) (?=\S)/iu, ''), out = [...entries.values()].map(({ line, ...e }) => e).sort((a, b) => bare(a.name).localeCompare(bare(b.name), undefined, { sensitivity: 'base' }));
  return { entries: out, chapters: chapters.map(({ n, title }) => ({ n, title: title || '' })), unread: sources.filter((s) => !s.ref.startsWith('note:') && !isRead(was, s)).map((s) => text.get(s.ref).n), by: [...new Set(all.map((x) => x.by))], found: Object.fromEntries(found.map((f) => [f.key, { by: f.by, why: f.why }])) };
}
