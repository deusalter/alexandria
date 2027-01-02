// Pure sentence-rhythm ("gait") extractor for manuscripts, shared by browser and server.
// gaitOf(text) -> [{ at, words }] per sentence, skipping frontmatter, headings, notes to self
// (withheld.js), footnote definitions, code fences, pictures, scene breaks, and inline markup.
import { sentences } from '../desk/sentences.js';
import { HELD, struck } from '../desk/withheld.js';
import { replaceCitationsInText } from './cite-plain.js';
import { wordsIn } from './count.js';
import { pieces } from './inline.js';
import { pictureIn } from './picture.js';

const FRONTMATTER = /^---\n(?=[A-Za-z_][\w -]{0,40}:(?:\s|$))(?:[\s\S]*?\n)??---[ \t]*(?=\n|$)/;
const HEADING = /^[ \t]*#{1,6}[ \t]+/;
const SCENE_BREAK = /^[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,}|#)[ \t]*$/;
const TABLE_RULE = /^[ \t]*\|?[ \t]*:?-{3,}[ \t|:-]*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const LEAD = /^[ \t]*(?:(?:>[ \t]?)+(?:\[![\w-]+\][+-]?[ \t]*)?|[-*+][ \t]+|\d{1,9}[.)][ \t]+)?/;

function stripInlineWithMap(line, lineStart) {
  // First strip \0 (withheld notes/comments/footnotes) while tracking original offsets.
  let plain = '';
  const map0 = [];
  for (let i = 0; i < line.length; i++) {
    if (line.charCodeAt(i) === 0) continue;
    plain += line[i];
    map0.push(lineStart + i);
  }
  if (!plain || !/[\p{L}\p{N}]/u.test(plain)) return { text: '', map: [] };

  // Strip inline formatting signs, footnote markers, citations, link URLs, and escapes while preserving offsets.
  const signs = pieces(plain, 0, [], { open: false });
  if (!signs.length) return { text: plain, map: map0 };

  const skip = new Uint8Array(plain.length);
  for (const p of signs) {
    if (p.kind === 'esc') {
      skip[p.from] = 1;
    } else if (p.kind === 'note' || p.kind === 'ref' || p.kind === 'cite') {
      for (let i = p.from; i < p.to; i++) skip[i] = 1;
    } else if (p.a || p.b) {
      for (let i = p.from; i < p.from + p.a; i++) skip[i] = 1;
      for (let i = p.to - p.b; i < p.to; i++) skip[i] = 1;
    }
  }
  let text = '';
  const map = [];
  for (let i = 0; i < plain.length; i++) {
    if (skip[i]) continue;
    text += plain[i];
    map.push(map0[i]);
  }
  return { text, map };
}

function flushBlock(lines, out) {
  if (!lines.length) return;
  let clean = '';
  const map = [];
  for (let li = 0; li < lines.length; li++) {
    const { text, map: lm } = lines[li];
    if (!text.trim()) continue;
    if (clean.length) {
      clean += ' ';
      map.push(lm[0] ?? map.at(-1) ?? 0);
    }
    clean += text;
    for (let i = 0; i < lm.length; i++) map.push(lm[i]);
  }
  lines.length = 0;
  if (!clean.trim()) return;

  for (const [from, to] of sentences(clean)) {
    let sFrom = from;
    while (sFrom < to && /\s/.test(clean[sFrom])) sFrom++;
    if (sFrom >= to) continue;
    const seg = clean.slice(sFrom, to).trim();
    if (!seg) continue;
    const w = wordsIn(seg);
    if (w <= 0) continue;
    out.push({ at: map[sFrom] ?? 0, words: w });
  }
}

/**
 * Extract sentence rhythm from manuscript chapter markdown:
 * returns [{ at, words }] where `at` is the UTF-16 offset in `\n`-normalized text
 * and `words` is the prose word count of that sentence.
 */
export function gaitOf(text) {
  const raw = String(text || '').replace(/\r\n?/g, '\n');
  if (!raw.trim()) return [];
  const fm = FRONTMATTER.exec(raw);
  const startAt = fm ? fm[0].length : 0;
  const masked = struck(raw, HELD);
  const out = [];
  const block = [];
  let fence = null;
  let pos = startAt;

  while (pos <= masked.length) {
    const nl = masked.indexOf('\n', pos);
    const end = nl < 0 ? masked.length : nl;
    const line = masked.slice(pos, end);
    const visible = line.includes('\0') ? line.replace(/\0+/g, '') : line;

    const fmLine = FENCE.exec(visible);
    if (fence) {
      if (fmLine && fmLine[1][0] === fence[0] && fmLine[1].length >= fence.length && !visible.slice(fmLine[0].length).trim()) {
        fence = null;
      }
      pos = end + 1;
      if (nl < 0) break;
      continue;
    }
    if (fmLine) {
      flushBlock(block, out);
      fence = fmLine[1];
      pos = end + 1;
      if (nl < 0) break;
      continue;
    }

    if (!visible.trim()) {
      flushBlock(block, out);
    } else if (HEADING.test(visible) || SCENE_BREAK.test(visible) || TABLE_RULE.test(visible) || pictureIn(visible.trim())) {
      flushBlock(block, out);
    } else {
      // Strip leading blockquote / list / callout markers while preserving exact offset.
      let leadLen = 0;
      const lm = LEAD.exec(line);
      if (lm && lm[0]) leadLen = lm[0].length;
      const body = line.slice(leadLen);
      const { text: stripped, map } = stripInlineWithMap(body, pos + leadLen);
      if (stripped.trim()) block.push({ text: stripped, map });
    }

    pos = end + 1;
    if (nl < 0) break;
  }
  flushBlock(block, out);
  return out;
}

/**
 * Quiet one-line preview of the sentence beginning at UTF-16 offset `at` in chapter markdown.
 * Strips notes to self, comments, and inline markup, and formats citations cleanly.
 */
export function sentencePreviewAt(text, at, maxChars = 110, sources = null) {
  const raw = String(text || '').replace(/\r\n?/g, '\n');
  if (!raw || at == null || at < 0 || at >= raw.length) return '';
  const masked = struck(raw, HELD);
  const paraEndIdx = masked.indexOf('\n\n', at);
  const slice = masked.slice(at, paraEndIdx < 0 ? Math.min(raw.length, at + 1200) : Math.min(paraEndIdx, at + 1200));
  const lines = slice
    .split('\n')
    .map((l) => l.replace(/\0+/g, '').replace(LEAD, '').trim())
    .filter((l) => l && !HEADING.test(l) && !SCENE_BREAK.test(l));
  const joined = lines.join(' ').trim();
  if (!joined) return '';
  const firstSpan = sentences(joined)[0];
  let sent = firstSpan ? joined.slice(firstSpan[0], firstSpan[1]).trim() : joined;
  // Format citations first, then remove inline formatting signs and footnote marks.
  sent = replaceCitationsInText(sent, sources);
  const signs = pieces(sent, 0, [], { open: true });
  if (signs.length) {
    const skip = new Uint8Array(sent.length);
    for (const p of signs) {
      if (p.kind === 'esc') skip[p.from] = 1;
      else if (p.kind === 'note' || p.kind === 'ref') { for (let i = p.from; i < p.to; i++) skip[i] = 1; }
      else if (p.a || p.b) {
        for (let i = p.from; i < p.from + p.a; i++) skip[i] = 1;
        for (let i = p.to - p.b; i < p.to; i++) skip[i] = 1;
      }
    }
    let clean = '';
    for (let i = 0; i < sent.length; i++) if (!skip[i]) clean += sent[i];
    sent = clean;
  }
  sent = sent.replace(/\s+/g, ' ').trim();
  if (!sent || sent.length <= maxChars) return sent;
  const cut = sent.slice(0, maxChars);
  const sp = cut.lastIndexOf(' ');
  const head = (sp > Math.floor(maxChars * 0.45) ? cut.slice(0, sp) : cut).replace(/[,;:—–-]+$/, '').trim();
  return (head || cut.trim()) + '…';
}
