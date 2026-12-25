// A picture that was still being kept when you left its draft. It goes where it was brought: into the Studio, if you have
// come back to the draft meanwhile, or else into the chapter's file, and never over words that are newer.
import { nn, orderOf } from '../studio/text.js';

/** Where a place is, told by its words, so that it is found again in a text that has moved: the paragraph it is in, or the last one above it. */
export function placeIn(body, at) {
  let from = 0, last = null;
  for (const m of body.matchAll(/(?:[^\n]*\S[^\n]*(?:\n|$))+/g)) { if (m.index > at) break; from = m.index; last = m[0].trimEnd(); }
  return { words: last, from };
}
/** Where in this text a picture goes, and what is written there. -> { at, insert } */
export function spotFor(body, place, src) {
  const line = `![](${src})`; let at = -1;
  if (place.words) { for (let i = body.indexOf(place.words); i >= 0; i = body.indexOf(place.words, i + 1)) if (at < 0 || Math.abs(i - place.from) < Math.abs(at - place.from)) at = i; at = at < 0 ? body.trimEnd().length : at + place.words.length; const end = body.indexOf('\n\n', at); if (body.slice(at, end < 0 ? undefined : end).trim()) at = end < 0 ? body.trimEnd().length : end; }
  else at = 0;
  const rest = body.slice(at); return { at, insert: (at ? '\n\n' : '') + line + (!rest.trim() || rest.startsWith('\n\n') ? '' : rest.startsWith('\n') ? '\n' : '\n\n') };
}
/** Into the file. It is read afresh, and read again if it was changed in that very moment. */
export async function nameIt({ id, api }, place, src) {
  const url = '/api/manuscripts/' + encodeURIComponent(id) + '/draft', key = nn(place.n);
  for (let i = 0; ; i++) {
    const { manuscript, texts } = await api('GET', url); if (!texts[key]) throw new Error('Its chapter is gone.');
    const raw = texts[key].text, end = raw.includes('\r\n') ? '\r\n' : '\n', body = raw.replace(/\r\n?/g, '\n'), { at, insert } = spotFor(body, place, src), of = new Map(manuscript.chapters.map((c) => [c.n, c]));
    const order = orderOf(manuscript).map((e) => (e.kind === 'part' ? { part: e.n, title: e.title } : { n: e.n, title: e.title, summary: of.get(e.n)?.summary || '', target: of.get(e.n)?.target ?? null }));
    try { return await api('PUT', url, { base: Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.rev])), order, texts: { [key]: (body.slice(0, at) + insert + body.slice(at)).replaceAll('\n', end) } }); } catch (e) { if (e.status !== 409 || i === 4) throw e; }
  }
}
