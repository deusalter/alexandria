// Between a place on the page and a place in the book's text. Offsets count the book's own characters:
// soft hyphens we added, paragraph numbers, footnote marks and speakers' names are not in it.
import { SHY } from './hyphenate.js';

const NOT_TEXT = '[data-x]';                       // whatever the page adds carries data-x
const isLine = (n) => n.nodeType === 1 && n.classList.contains('line');

// Every text node of a block with the offset it starts at. Lines of verse are joined by one character.
export function runs(block) {
  const own = block.dataset.shy === 'own';         // the book's text has soft hyphens itself: count them
  const out = []; let at = 0;
  const walk = (n) => {
    if (n.nodeType === 3) {
      const text = n.data; const len = own ? text.length : text.length - count(text);
      out.push({ node: n, at, len }); at += len; return;
    }
    if (n.nodeType !== 1 || n.matches(NOT_TEXT)) return;
    if (n.tagName === 'BR') { at += 1; return; }
    if (n._cell != null) at = n._cell;
    if (isLine(n) && n.previousElementSibling && isLine(n.previousElementSibling)) at += 1;
    n.childNodes.forEach(walk);
  };
  block.childNodes.forEach(walk);
  return { list: out, length: at, own };
}
const count = (s) => { let n = 0; for (let i = s.indexOf(SHY); i >= 0; i = s.indexOf(SHY, i + 1)) n++; return n; };
const toText = (s, dom, own) => own ? dom : dom - count(s.slice(0, dom));
function toDom(s, text, own, after) {              // after: stand after a soft hyphen that falls exactly here
  if (own) return text;
  let i = 0, n = 0;
  while (i < s.length && (n < text || (after && s[i] === SHY))) { if (s[i] !== SHY) n++; i++; }
  return i;
}

// The offset in the block's text of a DOM position (node, offset).
export function offsetAt(block, node, offset) {
  const r = runs(block);
  if (node.nodeType === 3) {
    const hit = r.list.find((x) => x.node === node);
    if (hit) return hit.at + toText(node.data, offset, r.own);
  }
  const point = document.createRange(); point.setStart(node, Math.min(offset, node.nodeType === 3 ? node.length : node.childNodes.length));
  let last = 0;
  for (const x of r.list) {
    const c = point.comparePoint(x.node, 0);       // -1: the run begins before the point
    if (c >= 0) return x.node.parentElement.closest('.line')?.contains(node) ? x.at : last;   // where a line ends and where the next begins are two places
    last = x.at + x.len;
  }
  return last;
}

// A DOM range over [start, end) of the block's text.
export function rangeOf(block, start, end) {
  const { list, own } = runs(block); if (!list.length) return null;
  const range = document.createRange();
  const a = list.find((x) => start < x.at + x.len) || list[list.length - 1];
  const b = list.findLast((x) => end > x.at) || a;
  range.setStart(a.node, toDom(a.node.data, Math.max(0, start - a.at), own, true));
  if (b.at < a.at && start > b.at + b.len) { range.collapse(true); return range; }   // an empty line: the start of the next
  range.setEnd(b.node, toDom(b.node.data, Math.max(0, Math.min(b.len, end - b.at)), own, false));
  return range;
}

// The words a question was asked about, as they were kept: spaces and soft hyphens may be others here. Of several paragraphs
// it is the end of the first. Null when they begin the paragraph, or are not in it.
const BLANK = /[\s\u00ad]+/g;
export function wordsIn(block, quote) {
  const text = block._text, [words, ...more] = String(quote || '').split(/\n\s*\n/), bare = words.replace(BLANK, ''); if (!text || !bare) return null;
  const said = text.replace(BLANK, ''), from = more.length ? said.lastIndexOf(bare) : said.indexOf(bare);
  if (from > 0) {
    let at = 0; for (let n = 0; ; at++) if (text[at].search(BLANK) < 0 && n++ === from) break;
    return rangeOf(block, at, at + 1);
  }
  if (from === 0 || !block.querySelector?.('.fnref[data-x]')) return null;
  // A quote selected across a footnote mark may carry its mark ("word1 next"): match with footnote marks included.
  let withMarks = '';
  const map = [];
  const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const n = walk.currentNode, p = n.parentElement, fn = p?.closest('.fnref[data-x]');
    if (!fn && p?.closest('[data-x]')) continue;
    const fnAt = fn ? offsetAt(block, fn, 0) : -1;
    for (let i = 0; i < n.data.length; i++) {
      if (/[\s\u00ad]/.test(n.data[i])) continue;
      withMarks += n.data[i];
      map.push(fn ? fnAt : offsetAt(block, n, i));
    }
  }
  const hit = more.length ? withMarks.lastIndexOf(bare) : withMarks.indexOf(bare);
  if (hit <= 0) return null;
  return rangeOf(block, map[hit], Math.min(text.length, map[hit] + 1));
}

// Where a range begins on the page. The hyphen drawn where a word is broken counts, for the browser, as part of the letter
// after it, and stands on the line before, or on the page before.
export function headOf(range) {
  const n = range.startContainer, i = range.startOffset; let r = null;
  if (n.nodeType === 3 && i && n.data[i - 1] === SHY && i < n.length) { const c = document.createRange(); c.setStart(n, i); c.setEnd(n, i + 1); r = [...c.getClientRects()].pop(); }
  return r || range.getClientRects()[0] || range.getBoundingClientRect();
}

export const blockAt = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest('[data-block]') || null;

// A selection drawn by hand over several words holds whole ones: each end goes to the nearer end of the word it fell in.
// Within a single word it stays as it was drawn, and so it does in scripts that set no space between words.
const LETTER = /[\p{L}\p{M}\p{N}]/u, UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
export function nearWord(text, at, grow) {
  const inWord = (i) => i > 0 && i < text.length && [i - 1, i].every((j) => (LETTER.test(text[j]) || (/['’]/.test(text[j]) && LETTER.test(text[j - 1] || '') && LETTER.test(text[j + 1] || ''))) && !UNSPACED.test(text[j]));
  let a = at, b = at; while (inWord(a)) a--; while (inWord(b)) b++; const to = at - a < b - at || (grow < 0 && at - a === b - at) ? a : b;
  // A word that is left out takes along the space and the signs between it and the first or last word that stays.
  let i = to; if (grow < 0 && to > at) { while (i < text.length && !LETTER.test(text[i])) i++; while (i > to && (/[“‘«‹„‚(\[{¿¡]/.test(text[i - 1]) || (/["']/.test(text[i - 1]) && /[\s(\[{“‘\u2013\u2014]/.test(text[i - 2] || ' ')))) i--; }
  else if (grow > 0 && to < at) { while (i > 0 && !LETTER.test(text[i - 1])) i--; while (i < to && /[”’»›)\]}.,;:!?…"']/.test(text[i])) i++; }
  return i;
}
export function wholeWords(text, start, end) { if (!/\s/.test(text.slice(start, end))) return [start, end]; const from = nearWord(text, start, -1), to = nearWord(text, end, 1); return from < to ? [from, to] : [start, end]; }
// What is selected, block by block, in the book's own offsets. Whitespace at either end is not part of it.
export function selected(root) {
  const s = getSelection();
  if (!s.rangeCount || s.isCollapsed) return null;
  const range = s.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer) && !range.intersectsNode(root)) return null;
  const parts = []; let other = false;               // other: something without words of its own is in it, such as a scanned page
  for (const block of root.querySelectorAll('[data-block]')) {
    if (!range.intersectsNode(block)) continue;
    const text = block._text ?? ''; if (!text) { other ||= !!block.textContent; continue; }
    let start = block.contains(range.startContainer) ? offsetAt(block, range.startContainer, range.startOffset) : 0;
    let end = block.contains(range.endContainer) ? offsetAt(block, range.endContainer, range.endOffset) : text.length;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end > start) parts.push({ block: block.dataset.block, el: block, start, end, quote: text.slice(start, end) });
  }
  return parts.length ? { parts, range, other, quote: parts.map((p) => p.quote).join('\n\n') } : null;
}

// The sentence around an offset: what a note is about when it is begun in the margin with nothing selected.
export function sentenceAt(text, at) {
  const all = sentences(text); let hit = all[0];
  for (const s of all) { if (s.from > at) break; hit = s; }
  return hit ? { start: hit.start, end: hit.end } : { start: 0, end: text.length };
}

// The sentences of a block, in order. "Mr." and an initial do not end one, nor does “Here?” when "he asked" follows. from: where the space before it begins.
// “Plan B. Then we left.”: after a single letter, a word that begins sentences and no names begins one.
const SHORT = /(?:^|[\s(“‘"'—-])(?:Mrs?|Ms|Messrs|Mme|Mlle|Dr|St|Prof|Rev|Hon|Capt|Col|Gen|Lt|Sgt)\.\s*$/, INITIAL = /(?:^|[\s(“‘"'—-])[A-HJ-Z]\.\s*$/;
const BEGINS = /^[“‘"'(—\s]*(?:The|An?|Then|There|Th[ei]se|Th[ai]t|This|Those|S?he|It|They|We|You|I|H(?:is|er)|Its|Their|My|Our|Your|But|And|Or|So|Yet|For|Nor|If|When|While|Where|Who|What|Why|How|As|At|By|In|On|To|From|With|After|Before|Now|No|Not|Yes|Every|Everyone|Everybody|Everything|Someone|Something|Nobody|Nothing|Some|Each|Both|Here|Once|Later|Perhaps|Until|Since|Because|Although|Though)\b(?!\.)/;
export function sentences(text) {
  const out = []; let joined = false, letter = false;
  for (const { index, segment } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)) {
    const start = index + segment.length - segment.trimStart().length, end = index + segment.trimEnd().length;
    if (out.length && (joined || (letter && !BEGINS.test(segment)) || /^\p{Ll}/u.test(segment.trimStart()))) out.at(-1).end = Math.max(end, out.at(-1).end); else if (end > start) out.push({ from: index, start, end });
    joined = !!out.length && SHORT.test(segment); letter = !!out.length && INITIAL.test(segment);
  }
  return out;
}
