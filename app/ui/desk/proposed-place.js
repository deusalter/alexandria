/* Where a note an agent proposed stands, by one rule for the page that shows it and for the server that lets you take it. */

/** A claim you took from an errand or from two agents is kept among them, with its passage from there. */
export const ofErrand = p => !p.source && /^[es]-\d+: /.test(p.reason || '');

const PLAIN = { '‘': "'", '’': "'", '‚': "'", '‛': "'", '“': '"', '”': '"', '„': '"', '‟': '"' };
/** Spaces of any kind are one space and quotation marks are plain; at: where each letter stood. */
function fold(text) {
  let out = '';
  const at = [];
  for (let i = 0; i < text.length; i++) {
    const c = /[\s\u200b]/.test(text[i]) ? ' ' : PLAIN[text[i]] || text[i];
    if (c === ' ' && out.endsWith(' ')) continue;
    out += c;
    at.push(i);
  }
  return { out, at };
}
/** The words as they stand in the text, or null. */
function wordsIn(text, quote) {
  const { out, at } = fold(text), want = fold(quote).out.trim(), i = want ? out.indexOf(want) : -1;
  return i < 0 ? null : text.slice(at[i], at[i + want.length - 1] + 1);
}
const said = b => b.text || (b.lines || []).map(l => (typeof l === 'string' ? l : l.text)).join('\n') || (b.paragraphs || []).join('\n\n');

/** Only a book has a margin. */
export const besideABook = p => /^t-/.test(p.target || '');
export const chapterOfNote = p => String(p.target || '').split(/[:#]/)[0];
/** { place, quote }: the paragraph, the footnote or the chapter it stands beside, and the words there; null when they are
    gone. A place that would only be a guess is none. */
export function placeOf(p, chapter) {
  if (!besideABook(p) || !chapter?.blocks?.length) return null;
  const quote = (p.quote || '').trim();
  if (p.target === chapter.id) {
    if (!quote) return { place: chapter.id, quote: '' };
    const has = chapter.blocks.map(b => ({ place: b.id, quote: wordsIn(said(b), quote) })).filter(x => x.quote);
    if (has.length) return has.length === 1 ? has[0] : { ...has[0], place: chapter.id };
    const across = wordsIn(chapter.blocks.map(said).join('\n\n'), quote);
    return across && { place: chapter.id, quote: across };
  }
  const at = chapter.blocks.find(b => b.id === p.target) || (chapter.footnotes || []).find(f => f.id === p.target);
  if (!at) return null;
  const words = quote ? wordsIn(said(at), quote) : '';
  return words === null ? null : { place: at.id, quote: words };
}
