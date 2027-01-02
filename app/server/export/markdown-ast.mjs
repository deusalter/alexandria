import { displayBook } from '../book-title.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolve, readJsonIfExists, slugify, todayIso } from '../fs-atomic.mjs';
import { finishRenames } from '../manuscripts/draft.mjs';
import { discoverUnlistedChapters, findChapterFileOnDisk, formatChapterId } from '../manuscripts/paths.mjs';
import { peopleOf } from '../scholar/util.mjs';
import { picturesOf } from '../manuscripts/pictures.mjs';
import { pictureIn } from '../../ui/studio/picture.js';
import { wordsIn } from '../../ui/studio/count.js';

/**
 * Strip illegal XML 1.0 control characters so user text can never break OOXML or XHTML.
 */
export function stripInvalidXmlChars(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
}

export function escapeXml(value) {
  return stripInvalidXmlChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function encodeUriPart(part, { encodeHash = false } = {}) {
  let s = String(part || '').replace(/%(?![0-9A-Fa-f]{2})/g, '%25');
  s = s.replace(/[|\[\]{}\\^`<>"\s]/g, (ch) => encodeURIComponent(ch));
  if (encodeHash) s = s.replace(/#/g, '%23');
  return s;
}

export function normalizeHref(url) {
  const s = String(url || '').trim();
  if (!s) return null;
  if (s.startsWith('#')) return '#' + encodeUriPart(s.slice(1), { encodeHash: true });
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const auth = parsed.username
        ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ''}@`
        : '';
      const authority = `${parsed.protocol}//${auth}${parsed.host}`;
      const pathname = encodeUriPart(parsed.pathname);
      const search = parsed.search ? '?' + encodeUriPart(parsed.search.slice(1)) : '';
      const hash = parsed.hash ? '#' + encodeUriPart(parsed.hash.slice(1), { encodeHash: true }) : '';
      return `${authority}${pathname}${search}${hash}`;
    }
    if (parsed.protocol === 'mailto:') {
      return encodeUriPart(parsed.href);
    }
    return null;
  } catch {
    return null;
  }
}

export function isSafeHref(url) {
  return normalizeHref(url) !== null;
}

export function shortTitleOf(title) {
  const s = String(title || '').trim();
  if (!s) return 'Untitled';
  const cut = s.split(/[;:(\u2014]/)[0].replace(/,\s*$/, '').trim();
  if (cut.length <= 36) return cut || s;
  const words = cut.split(/\s+/);
  let out = '';
  for (const w of words) {
    if (out && (out.length + 1 + w.length) > 36) break;
    out = out ? `${out} ${w}` : w;
  }
  return out || cut.slice(0, 36);
}

export function surnameOf(author) {
  const s = String(author || '').trim();
  if (!s) return '';
  if (s.includes(',')) return s.split(',')[0].trim();
  const parts = s.split(/\s+/);
  return parts[parts.length - 1] || s;
}

/**
 * Convert straight quotes, double/triple hyphens, and triple dots into typographic glyphs.
 * Applied only to exported output — source files in the archive are never touched.
 */
export function smartenText(input) {
  // \uE000 parts the runs of a paragraph, and \uE002..\uE003 marks Word comments: look across both.
  const S = '(?:\\uE000|\\uE002\\d+\\uE003)*', HE = '\\p{Script=Hebrew}', rule = (from, to, flags = 'gu') => { s = s.replace(new RegExp(from, flags), to); };
  let s = String(input ?? '');
  if (!s) return s;

  // Em-dash and en-dash: numeric ranges use en-dash; prose -- and --- use em-dash.
  s = s.replace(/(^|[^-])---([^-]|$)/g, '$1\u2014$2');
  s = s.replace(/(\d)--(\d)/g, '$1\u2013$2');
  s = s.replace(/(^|[^-])--([^-]|$)/g, '$1\u2014$2');
  s = s.replace(/\.\.\./g, '\u2026');

  // Hebrew writes its abbreviations with the same signs, before the last letter or after any; a quotation may also
  // follow a prefix, and is one when its other mark comes. What could be either stays as it was typed.
  rule(`(${HE}\\p{M}*${S})"(?=${S}${HE}\\p{M}*(?!${S}\\p{L}))`, '$1\u05F4');
  rule(`(${HE}\\p{M}*${S})'(?=${S}${HE})`, '$1\u05F3');
  rule(`(${HE}\\p{M}*${S})"(?=${S}${HE}[^"]*"(?!${S}${HE}))`, '$1\u201C');
  // Chinese and Japanese put no space before a quotation: there the marks open and close by turns.
  const marks = s.split('"').length - 1, east = s.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length || 0;
  if (marks && marks % 2 === 0 && east * 4 > s.length) s = s.replace(/"([^"]*)"/g, '\u201C$1\u201D');

  // Opening double quotes: after start/whitespace/open-bracket before non-whitespace,
  // or after em/en-dash only when starting a word (so "What the--"? and (he cried "No--") close properly).
  // Where one run of a paragraph ends and the next begins is not a start: the letter before it decides.
  // A single mark that itself opens may stand between the start and the double one.
  rule(`((?:^|[\\s(\\[{\\u2018])'?${S})"(?=${S}[^\\s\\uE000\\uE002])`, '$1\u201C');
  rule(`([\\u2014\\u2013]${S})"(?=${S}[\\p{L}\\p{N}\\u2018\\u2026'])`, '$1\u201C');
  // half-*"truth"*: a quotation that begins with its italics, straight after a hyphen or a stroke.
  rule(`([-/]\\uE000+${S})"(?=${S}[\\p{L}\\p{N}\\u2026])`, '$1\u201C');
  // Remaining double quotes are closing.
  rule(`(?<!${HE}\\p{M}*${S})"|"(?!${S}${HE})`, '\u201D');

  // Apostrophe inside words (don't, l'homme, O'Connor)
  rule(`([\\p{L}\\p{M}\\p{N}]${S})'(?=${S}[\\p{L}\\p{N}])`, '$1\u2019');
  // Leading apostrophe for elided years or words ('90s, 'tis, 'twas, 'em)
  rule(`((?:^|[\\s(\\[{\\u2014\\u2013\\u201C])${S})'(?=${S}(?:\\d{2}s?\\b|(?:tis|twas|twere|twill|em|cause|round|til)\\b))`, '$1\u2019', 'gi');
  // Opening single quotes (same dash rule)
  rule(`((?:^|[\\s(\\[{\\u201C])${S})'(?=${S}[^\\s\\uE000\\uE002])`, '$1\u2018');
  rule(`([\\u2014\\u2013]${S})'(?=${S}[\\p{L}\\p{N}\\u201C"])`, '$1\u2018');
  // Remaining single quotes are closing / apostrophes
  return s.replace(/'/g, '\u2019');
}

/**
 * Parse a Pandoc/CSL citation group inside brackets, e.g.:
 *   [@plato-phaedrus, 274b]
 *   [see @melville-1851, ch. 42; @browne-1643, p. 12]
 *   [-@author-2020, pp. 4-6]
 */
function parseCitationGroup(inner) {
  const parts = inner.split(';').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;

  const items = [];
  for (const part of parts) {
    // Require @ to be preceded by start-of-part, whitespace, or `-` so emails like [bob@example.com] never match.
    const match = /^(?:(.*?)\s+)?(-)?@([A-Za-z0-9][A-Za-z0-9_.:-]*)(.*)$/.exec(part);
    if (!match) return null;
    const prefix = (match[1] || '').trim();
    const suppressAuthor = Boolean(match[2]);
    const key = match[3];
    let rest = match[4].trim();
    let locator = '';
    let suffix = '';
    if (rest.startsWith(',')) {
      rest = rest.slice(1).trim();
      locator = rest;
    } else if (rest) {
      suffix = rest;
    }
    items.push({ prefix, suppressAuthor, key, locator, suffix });
  }
  return items.length ? items : null;
}

/**
 * Apply smart typography across an inline AST tree so quotes spanning inline formatting
 * (e.g. `"*Wait*,"` or `*"Hello"*`) open and close in the right direction, while skipping `code` nodes.
 */
function applySmartTypographyToInlines(nodes) {
  // Collect references to all non-code text leaves in document order.
  const leaves = [];
  const collect = (list) => {
    for (const node of list || []) {
      if (node.type === 'text') leaves.push(node);
      else if (node.type === 'lineBreak') leaves.push(null);
      else if (node.children) collect(node.children);
      // Code, a picture, a note mark or a citation stands where a word would: a mark after it closes.
      // The stand-in is only read; what it stands for is never changed. A note mark or picture that
      // begins a paragraph stands for no word: what follows it opens.
      else if (node.type === 'code' || leaves.at(-1)) leaves.push({ text: 'a' });
    }
  };
  collect(nodes);

  // Process runs of contiguous text leaves using a sentinel marker so regex lookahead/behind
  // sees the adjacent character across emphasis/bold boundaries.
  const SEP = '\uE000';
  let idx = 0;
  while (idx < leaves.length) {
    if (leaves[idx] === null) {
      idx++;
      continue;
    }
    const group = [];
    while (idx < leaves.length && leaves[idx] !== null) {
      group.push(leaves[idx]);
      idx++;
    }
    const joined = group.map((leaf) => leaf.text).join(SEP);
    const split = smartenText(joined).split(SEP);
    for (let k = 0; k < group.length; k++) {
      group[k].text = split[k] ?? '';
    }
  }
  return nodes;
}

/**
 * Parse link destination and optional title from inside `(...)`.
 * Examples: `https://example.com/a "A title"`, `<https://example.com/a> 'Title'`, `https://en.wikipedia.org/wiki/Mercury_(planet)`
 */
function parseLinkTarget(rawInsideParens) {
  const trimmed = String(rawInsideParens || '').trim();
  if (!trimmed) return { href: '', title: '' };
  if (trimmed.startsWith('<')) {
    const endAngle = trimmed.indexOf('>');
    if (endAngle !== -1) {
      const href = trimmed.slice(1, endAngle).trim();
      const rest = trimmed.slice(endAngle + 1).trim();
      const title = rest.replace(/^["'(]|["')]$/g, '');
      return { href, title };
    }
  }
  const titleMatch = /^(\S+)\s+(?:"([\s\S]*)"|'([\s\S]*)'|\(([\s\S]*)\))$/.exec(trimmed);
  if (titleMatch) {
    return {
      href: titleMatch[1],
      title: titleMatch[2] ?? titleMatch[3] ?? titleMatch[4] ?? '',
    };
  }
  return { href: trimmed, title: '' };
}

/**
 * Parse inline Markdown formatting into AST nodes.
 */
export function parseInlines(raw, { smartTypography = false, disableCitations = false, paragraph = false } = {}) {
  const nodes = parseInlinesRaw(raw, { disableCitations, paragraph });
  if (smartTypography) applySmartTypographyToInlines(nodes);
  noteBefore(nodes, '');
  return nodes;
}

/** Each citation is told the words that stand before it as they are read: italics and bold are no longer in the way. */
function noteBefore(nodes, said) {
  for (const node of nodes || []) {
    if (node.type === 'scholarCitation') { node.before = said; said += 'x'; }
    else if (node.type === 'lineBreak') said += ' ';
    else if (node.text) said += node.text;
    else if (node.children) said = noteBefore(node.children, said);
  }
  return said.slice(-8);
}

const inlineTags = { i: 'em', em: 'em', b: 'strong', strong: 'strong', u: 'underline', mark: 'highlight', del: 'strike', s: 'strike', span: 'smallCaps' };

// Only pair manuscript tags outside code. An inner tag of the same name closes first.
function tagged(s) {
  const stack = [], pairs = new Map();
  const tags = /\\.|`+|<(?:(i|em|b|strong|u|mark|del|s)|(span) class=(["'])small-?caps\3|\/(i|em|b|strong|u|mark|del|s|span))>/gi;
  let m;
  while ((m = tags.exec(s))) {
    if (m[0][0] === '\\') continue;
    if (m[0][0] === '`') { tags.lastIndex = Math.max(tags.lastIndex, findCodeSpanEnd(s, m.index)); continue; }
    if (!m[4]) stack.push({ name: (m[1] || m[2]).toLowerCase(), at: m.index, start: tags.lastIndex });
    else if (stack.at(-1)?.name === m[4].toLowerCase()) {
      const { at, name, start } = stack.pop();
      if (m.index > start && stack.length < 48) pairs.set(at, { name, start, close: m.index, end: tags.lastIndex });
    }
  }
  return pairs;
}

function parseInlinesRaw(raw, { disableCitations = false, paragraph = false } = {}) {
  let tags;
  const s = String(raw ?? '');
  const nodes = [];
  let buf = '';

  const flush = () => {
    if (!buf) return;
    if (nodes.length && nodes[nodes.length - 1].type === 'text') {
      nodes[nodes.length - 1].text += buf;
    } else {
      nodes.push({ type: 'text', text: buf });
    }
    buf = '';
  };

  let i = 0;
  while (i < s.length) {
    const ch = s[i];

    // HTML comments (e.g. <!-- ax-quote ... --> sourced quotation anchors): invisible in rendered exports
    if (ch === '<' && s.startsWith('<!--', i)) {
      const endComment = s.indexOf('-->', i + 4);
      if (endComment !== -1) {
        i = endComment + 3;
        continue;
      }
    }

    // Recognise only the manuscript's own signs. Never pass arbitrary tags or attributes to a renderer.
    if (ch === '<') {
      const tag = (tags ||= tagged(s)).get(i);
      if (tag) {
        flush();
        nodes.push({ type: inlineTags[tag.name], children: parseInlinesRaw(s.slice(tag.start, tag.close), { disableCitations }) });
        i = tag.end;
        continue;
      }
    }

    // Backslash escape for Markdown punctuation
    if (ch === '\\' && i + 1 < s.length) {
      const next = s[i + 1];
      if (next === '\n') {
        flush();
        nodes.push({ type: 'lineBreak', hard: true });
        i += 2;
        continue;
      }
      if (/[\\`*_{}[\]()#+\-.!~|<=]/.test(next)) {
        buf += next;
        i += 2;
        continue;
      }
    }

    // Hard line break: two+ spaces before \n
    if (ch === ' ' && s[i + 1] === ' ') {
      const nlMatch = /^ {2,}\n/.exec(s.slice(i));
      if (nlMatch) {
        flush();
        nodes.push({ type: 'lineBreak', hard: true });
        i += nlMatch[0].length;
        continue;
      }
    }

    // Soft line break inside paragraph
    if (ch === '\n') {
      buf += ' ';
      i += 1;
      continue;
    }

    // Inline code `...`
    if (ch === '`') {
      let tickCount = 1;
      while (s[i + tickCount] === '`') tickCount++;
      const delim = '`'.repeat(tickCount);
      const closeIdx = s.indexOf(delim, i + tickCount);
      if (closeIdx !== -1) {
        flush();
        let codeText = s.slice(i + tickCount, closeIdx);
        if (codeText.length >= 2 && codeText.startsWith(' ') && codeText.endsWith(' ') && codeText.trim()) {
          codeText = codeText.slice(1, -1);
        }
        nodes.push({ type: 'code', text: codeText });
        i = closeIdx + tickCount;
        continue;
      }
    }

    // Scholar citation placeholder spliced by prepareManuscriptCitations
    if (ch === '\uE000' && s.startsWith('\uE000AXCITE:', i)) {
      const endTok = s.indexOf('\uE001', i + 8);
      if (endTok !== -1) {
        const idxVal = Number(s.slice(i + 8, endTok));
        if (Number.isInteger(idxVal) && idxVal >= 0) {
          flush();
          nodes.push({ type: 'scholarCitation', index: idxVal });
          i = endTok + 1;
          continue;
        }
      }
    }

    // Footnote reference [^label]
    if (ch === '[' && s[i + 1] === '^') {
      const fnMatch = /^\[\^([^\s\]]+)\]/.exec(s.slice(i));
      if (fnMatch) {
        flush();
        nodes.push({ type: 'footnoteRef', label: fnMatch[1] });
        i += fnMatch[0].length;
        continue;
      }
    }

    // Image ![alt](src "title")
    if (ch === '!' && s[i + 1] === '[') {
      const closeBracket = findMatchingBracket(s, i + 1);
      if (closeBracket !== -1 && s[closeBracket + 1] === '(') {
        const closeParen = findMatchingParen(s, closeBracket + 1);
        if (closeParen !== -1) {
          const alt = s.slice(i + 2, closeBracket);
          const { href: src, title } = parseLinkTarget(s.slice(closeBracket + 2, closeParen));
          flush();
          nodes.push({ type: 'image', alt, src, title });
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Citation [@key, locator] or Link [label](url "title")
    if (ch === '[') {
      const closeBracket = findMatchingBracket(s, i);
      if (closeBracket !== -1) {
        const inner = s.slice(i + 1, closeBracket);
        // Check link [label](url) supporting balanced parentheses and optional title
        if (s[closeBracket + 1] === '(') {
          const closeParen = findMatchingParen(s, closeBracket + 1);
          if (closeParen !== -1) {
            const { href, title } = parseLinkTarget(s.slice(closeBracket + 2, closeParen));
            flush();
            nodes.push({
              type: 'link',
              href,
              ...(title ? { title } : {}),
              children: parseInlinesRaw(inner, { disableCitations }),
            });
            i = closeParen + 1;
            continue;
          }
        }
        // Check citation [@key...]
        if (!disableCitations && inner.includes('@')) {
          const citationItems = parseCitationGroup(inner);
          if (citationItems) {
            flush();
            nodes.push({
              type: 'citation',
              items: citationItems,
              raw: s.slice(i, closeBracket + 1),
            });
            i = closeBracket + 1;
            continue;
          }
        }
      }
    }

    // Bold+Italic ***...***
    if (ch === '*' && s[i + 1] === '*' && s[i + 2] === '*') {
      const close = findClosingDelim(s, i + 3, '***');
      if (close !== -1) {
        flush();
        nodes.push({
          type: 'strongEm',
          children: parseInlinesRaw(s.slice(i + 3, close), { disableCitations }),
        });
        i = close + 3;
        continue;
      }
    }

    // Strong **...** or __...__
    if ((ch === '*' && s[i + 1] === '*') || (ch === '_' && s[i + 1] === '_' && !wordBefore(s, i))) {
      const delim = ch + ch;
      const close = findClosingDelim(s, i + 2, delim, ch === '_');
      if (close !== -1) {
        flush();
        nodes.push({
          type: 'strong',
          children: parseInlinesRaw(s.slice(i + 2, close), { disableCitations }),
        });
        i = close + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~
    if ((ch === '~' || (ch === '=' && !/[=\s]/.test(s[i + 2]) && s[i - 1] !== '=')) && s[i + 1] === ch) {
      const close = findClosingDelim(s, i + 2, ch + ch);
      if (close !== -1) {
        flush();
        nodes.push({
          type: ch === '~' ? 'strike' : 'highlight',
          children: parseInlinesRaw(s.slice(i + 2, close), { disableCitations }),
        });
        i = close + 2;
        continue;
      }
    }

    // Emphasis *...* or _..._
    if ((ch === '*' && s[i + 1] !== '*' && s[i + 1] !== ' ') || (ch === '_' && s[i + 1] !== '_' && s[i + 1] !== ' ' && !wordBefore(s, i))) {
      let close = findClosingSingleDelim(s, i + 1, ch);
      if (close === -1 && paragraph && i === 0 && ch === '*' && /^\*\S/.test(s)) close = s.length;
      if (close !== -1) {
        flush();
        nodes.push({
          type: 'em',
          children: parseInlinesRaw(s.slice(i + 1, close), { disableCitations }),
        });
        i = close + 1;
        continue;
      }
    }

    buf += ch;
    i += 1;
  }

  flush();
  return nodes;
}

// A letter or a figure of any script, as in the Studio: the `_` in `α_1` belongs to the word.
const wordBefore = (s, i) => /[\p{L}\p{N}]$/u.test(s.slice(Math.max(0, i - 2), i));
const wordAfter = (s, i) => /^[\p{L}\p{N}]/u.test(s.slice(i, i + 2));

function findMatchingBracket(s, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === '[') depth++;
    else if (s[i] === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingParen(s, openIdx) {
  let depth = 0;
  let inQuote = '';
  for (let i = openIdx; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (inQuote) {
      if (s[i] === inQuote) inQuote = '';
      continue;
    }
    if ((s[i] === '"' || s[i] === "'") && i > openIdx && /\s/.test(s[i - 1])) {
      inQuote = s[i];
      continue;
    }
    if (s[i] === '(') depth++;
    else if (s[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingDelim(s, start, delim, requireWordBoundary = false) {
  let idx = start;
  while (idx < s.length) {
    const pos = s.indexOf(delim, idx);
    if (pos === -1) return -1;
    if (delim === '==' && (s[pos - 1] === '=' || s[pos + 2] === '=' || /\s/.test(s[pos - 1]))) { idx = pos + 2; continue; }
    if (s[pos - 1] === '\\' || s[pos - 1] === ' ') {
      idx = pos + 1;
      continue;
    }
    if (requireWordBoundary && wordAfter(s, pos + delim.length)) {
      idx = pos + 1;
      continue;
    }
    if (pos > start) return pos;
    idx = pos + 1;
  }
  return -1;
}

function findClosingSingleDelim(s, start, ch) {
  for (let i = start; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === ch) {
      // Skip doubled delimiters
      if (s[i + 1] === ch) { i++; continue; }
      if (s[i - 1] === ' ') continue;
      if (ch === '_' && wordAfter(s, i + 1)) continue;
      if (i > start) return i;
    }
  }
  return -1;
}

function isSceneBreakLine(line) {
  const t = line.trim();
  if (!t) return false;
  if (t === '#') return true;
  if (/^(\*\s*){3,}$/.test(t)) return true;
  if (/^(-\s*){3,}$/.test(t)) return true;
  if (/^(_\s*){3,}$/.test(t)) return true;
  if (/^(~\s*){3,}$/.test(t)) return false; // fenced code
  if (/^(\u2042|\u2767|\u2766|\u00A7)$/.test(t)) return true;
  return false;
}

function isHeadingLine(line) {
  // Closing #s are only stripped when preceded by whitespace (so `## Learning C#` stays `Learning C#`).
  return /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
}

export function isFenceLine(line, { allowQuoted = false } = {}) {
  const raw = allowQuoted ? String(line || '').replace(/^(?:\s*>\s*)+/, '') : String(line || '');
  const trimmed = raw.trim();
  const bt = /^(`{3,})([^`]*)$/.exec(trimmed);
  if (bt) return [bt[0], bt[1], bt[2].trim()];
  const tilde = /^(~{3,})(.*)$/.exec(trimmed);
  if (tilde) return [tilde[0], tilde[1], tilde[2].trim()];
  return null;
}

function isBlockquoteLine(line) {
  return /^\s*>\s?(.*)$/.exec(line);
}

function isUnorderedListLine(line) {
  return /^([ \t]{0,3})[-*+]\s+(.*)$/.exec(line);
}

function isOrderedListLine(line) {
  return /^([ \t]{0,3})(\d{1,9})[.)]\s+(.*)$/.exec(line);
}

const deepOf = (space) => space.replace(/\t/g, '    ').length;
const outBy = (line, deep) => { const own = /^[ \t]*/.exec(line)[0]; return ' '.repeat(Math.max(0, deepOf(own) - deep)) + line.slice(own.length); };
/** An item of a list at any depth: how far in it stands, its number or null, its words. */
function itemAt(line) {
  const m = isSceneBreakLine(line || '') ? null : /^([ \t]*)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/.exec(line || '');
  return m && { deep: deepOf(m[1]), n: m[2] ?? null, text: m[3] };
}

/** The list that begins on line i. An item that stands two spaces further in than the first is in a list of its own, inside the item above it, as the Studio shows it. */
function listAt(lines, i, options) {
  const first = itemAt(lines[i]), inside = first.deep + 2, items = [];
  while (i < lines.length) {
    const item = itemAt(lines[i]);
    if (!item || item.deep >= inside || (item.n === null) !== (first.n === null)) break;
    const own = [item.text];
    let within = 0, fence = '';
    for (i++; i < lines.length; i++) {
      const line = lines[i], next = fence ? null : itemAt(line);
      if (next && next.deep < inside) break;
      if (next) {
        // A line without words keeps it apart from those of the item, whatever its number is.
        if (!within) { within = next.deep; own.push(''); }
        own.push(outBy(line, within));
      } else if (!line.trim()) {
        let after = i + 1;
        while (after < lines.length && !lines[after].trim()) after++;
        if ((itemAt(lines[after])?.deep ?? 0) < inside) break;
        own.push('');
      } else if (/^(?: {2}|\t)/.test(line)) {
        const marks = isFenceLine(line)?.[1][0];
        if (marks) fence = !fence ? marks : fence === marks ? '' : fence;
        const rest = within ? outBy(line, within) : line.trimStart();
        own.push(within && !fence && !/^\s/.test(rest) && own.at(-1).trim() ? `  ${rest}` : rest);   // it goes on with the words above it
      } else break;
    }
    items.push(parseBlocksFromLines(own, options));
  }
  return { list: { type: 'list', ordered: first.n !== null, start: parseInt(first.n, 10) || 1, items }, next: i };
}

/** How far in each line of a poem stands, in ems: half for every space, and all of them closer when the farthest would leave the page. */
export function verseEms(indents = []) {
  const most = Math.max(0, ...indents), each = most > 24 ? 12 / most : 0.5;
  return indents.map((n) => Math.round(n * each * 100) / 100);
}

function isVerseLine(line) {
  return /^\|(?:\s(.*)|$)/.exec(line);
}

/** The cells of a line of a table. `\|`, and a bar in code or in a link like [[this|one]], stay inside a cell. */
function cellsOf(line, want) {
  const kept = (x) => x.replace(/(?<!\\)\|/g, '\\|'), text = String(line).trim().replace(/^\|/, '').replace(/\[\[[^[\]]*\]\]/g, kept);
  const parted = (t) => { const cells = t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')); if (cells.length > 1 && !cells[cells.length - 1]) cells.pop(); return cells; };
  // A bar between two backticks is in code when the row has its number of cells that way, and not without.
  const cells = parted(text); if (!want || cells.length === want) return cells;
  const code = parted(text.replace(/(?<![\\`])(`+)(?!`).*?(?<!`)\1(?!`)/g, kept)); return code.length === want ? code : cells;
}
/** The table that begins on line i: how many lines it has, where its columns stand, and the cells of each row; or null. */
function tableAt(lines, i) {
  const head = lines[i], under = lines[i + 1];
  if (!head?.includes('|') || !under || !/^ {0,3}\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(under) || !under.includes('|')) return null;
  const marks = cellsOf(under), rows = [cellsOf(head, marks.length)];
  if (rows[0].length !== marks.length) return null;
  // A poem may have a line of dashes: a table of one column is closed on both sides.
  if (marks.length === 1 && !/^\s*\|.*\|\s*$/.test(under)) return null;
  let end = i + 2;
  while (end < lines.length && lines[end].trim() && lines[end].includes('|') && !isFenceLine(lines[end]) && !isBlockquoteLine(lines[end])) rows.push(cellsOf(lines[end++], marks.length));
  // A row with more cells than the first keeps them all.
  const wide = Math.max(...rows.map((r) => r.length));
  const aligns = Array.from({ length: wide }, (_, c) => (/^:-+:$/.test(marks[c]) ? 'center' : /-:$/.test(marks[c] || '') ? 'right' : 'left'));
  return { lines: end - i, aligns, rows: rows.map((r) => Array.from({ length: wide }, (_, c) => r[c] || '')) };
}

function isFootnoteDefLine(line) {
  return /^\[\^([^\s\]]+)\]:\s*(.*)$/.exec(line);
}

/**
 * True if a non-blank, unindented line lazily continues the preceding footnote paragraph
 * (shared by the AST parser and Markdown footnote stripper so they never disagree).
 */
export function isFootnoteLazyContinuation(line) {
  if (!line || !line.trim()) return false;
  if (isFootnoteDefLine(line)) return false;
  if (isFenceLine(line)) return false;
  if (isHeadingLine(line)) return false;
  if (isSceneBreakLine(line)) return false;
  if (isBlockquoteLine(line)) return false;
  if (isUnorderedListLine(line)) return false;
  const om = isOrderedListLine(line);
  if (om && parseInt(om[2], 10) === 1) return false;
  if (isVerseLine(line)) return false;
  if (pictureIn(line)) return false;
  return true;
}

/**
 * Extract footnote definitions `[^id]: ...` from raw Markdown lines.
 * Returns cleaned body lines and a map of `label -> rawMarkdown`.
 */
function extractFootnoteDefinitions(lines) {
  const bodyLines = [];
  const footnoteRaw = new Map();
  let inFence = false;
  let fenceChar = '';
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const fence = isFenceLine(line);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceChar = fence[1][0];
      } else if (fence[1][0] === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      bodyLines.push(line);
      i++;
      continue;
    }

    if (!inFence) {
      const def = isFootnoteDefLine(line);
      if (def) {
        const label = def[1];
        const parts = [def[2]];
        i++;
        let sawBlank = false;
        while (i < lines.length) {
          const next = lines[i];
          if (/^(?: {2,4}|\t)(.*)$/.test(next)) {
            parts.push(next.replace(/^(?: {2,4}|\t)/, ''));
            sawBlank = false;
            i++;
          } else if (next.trim() === '') {
            // Keep blank line if followed by an indented continuation paragraph
            let peek = i + 1;
            while (peek < lines.length && lines[peek].trim() === '') peek++;
            if (peek < lines.length && /^(?: {2,4}|\t)/.test(lines[peek])) {
              parts.push('');
              sawBlank = true;
              i++;
            } else {
              break;
            }
          } else if (!sawBlank && isFootnoteLazyContinuation(next)) {
            // Lazy continuation line of a hard-wrapped footnote paragraph
            parts.push(next.trim());
            i++;
          } else {
            break;
          }
        }
        footnoteRaw.set(label, parts.join('\n').trim());
        continue;
      }
    }

    bodyLines.push(line);
    i++;
  }

  return { bodyLines, footnoteRaw };
}

function isHtmlCommentOnlyLine(line) {
  return /^\s*<!--[\s\S]*?-->\s*$/.test(line);
}

// Between two characters that are written without spaces, the end of a line is not one either. The quotation marks, dashes
// and points that Chinese shares with other scripts count where a character stands on the other side. Korean has spaces.
const EAST = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303f\\uff01-\\uff60\u30fb\u30fc]', EAST_LINE_END = new RegExp(`(?<=${EAST}[*_]{0,3}|${EAST}[”’…—]{1,4})\\n(?=[“‘…—]{0,2}${EAST})|(?<=${EAST})\\n(?=(?:[*_]{1,3}|[“‘…—]{1,2})${EAST})`, 'gu');
const eastLines = (text) => (/\p{Script=Hangul}/u.test(text) ? text : text.replace(EAST_LINE_END, ''));
// Emphasis that is still open goes on in the next line, when that line can close it.
const isOpen = (lines) => (lines.join('\n').replace(/\\\*/g, '').match(/\*/g) || []).length % 2 === 1 || (lines.join('\n').match(/\*\*/g) || []).length % 2 === 1;

function parseBlocksFromLines(lines, options) {
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || isHtmlCommentOnlyLine(line)) {
      i++;
      continue;
    }

    // Fenced code block
    const fence = isFenceLine(line);
    if (fence) {
      const fenceMarker = fence[1];
      const lang = fence[2] || '';
      const codeLines = [];
      i++;
      while (i < lines.length) {
        const close = isFenceLine(lines[i]);
        if (close && close[1][0] === fenceMarker[0] && close[1].length >= fenceMarker.length && !close[2]) {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push({ type: 'codeBlock', lang, text: codeLines.join('\n') });
      continue;
    }

    // Scene break
    if (isSceneBreakLine(line)) {
      blocks.push({ type: 'sceneBreak', raw: line.trim() });
      i++;
      continue;
    }

    // ATX Heading
    const heading = isHeadingLine(line);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1].length,
        inlines: parseInlines(heading[2].trim(), options),
      });
      i++;
      continue;
    }

    // Blockquote
    if (isBlockquoteLine(line)) {
      const qLines = [];
      while (i < lines.length) {
        const qm = isBlockquoteLine(lines[i]);
        if (qm) {
          qLines.push(qm[1]);
          i++;
        } else if (lines[i].trim() === '' && i + 1 < lines.length && isBlockquoteLine(lines[i + 1])) {
          qLines.push('');
          i++;
        } else {
          break;
        }
      }
      blocks.push({
        type: 'blockquote',
        blocks: parseBlocksFromLines(qLines, options),
      });
      continue;
    }

    // Table; its first row is the head, when there is anything in it
    const table = tableAt(lines, i);
    if (table) {
      const [head, ...rows] = table.rows.map((r) => r.map((c) => ({ inlines: parseInlines(c, options) })));
      blocks.push({ type: 'table', aligns: table.aligns, head: table.rows[0].some(Boolean) ? head : null, rows });
      i += table.lines;
      continue;
    }

    // Pandoc line-block / verse (`| line`)
    if (isVerseLine(line)) {
      const verseLines = [], indents = []; // the spaces before a line are its place in the poem
      while (i < lines.length) {
        const vm = isVerseLine(lines[i]);
        if (!vm || (verseLines.length && tableAt(lines, i))) break;
        indents.push(/^ */.exec(vm[1] || '')[0].length);
        verseLines.push(parseInlines((vm[1] || '').trimEnd(), options));
        i++;
      }
      blocks.push({ type: 'verse', lines: verseLines, indents });
      continue;
    }

    // List, with the lists inside it
    if (isUnorderedListLine(line) || isOrderedListLine(line)) {
      const { list, next } = listAt(lines, i, options);
      blocks.push(list);
      i = next;
      continue;
    }

    // A picture on a line of its own, when its file is there; without it the caption stands as words.
    const pictureAt = (l) => { const p = options.pictures && pictureIn(l), picture = p && options.pictures.get(p.src); return picture ? { p, picture } : null; };
    const found = pictureAt(line);
    if (found) {
      const inlines = parseInlines(found.p.caption.trim(), options);
      blocks.push({ type: 'figure', picture: found.picture, src: found.p.src, alt: inlinesToPlainText(inlines).trim(), inlines });
      i++;
      continue;
    }

    // Paragraph (or Setext H1 heading if followed by ===; `---` is kept as a scene break)
    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (!cur.trim()) break;
      if (paraLines.length > 0 && cur.startsWith('\u3000') && !(cur.includes('*') && isOpen(paraLines))) break; // set in by its own space, as a paragraph begins in Japanese and Chinese
      if (paraLines.length > 0 && /^={3,}\s*$/.test(cur)) {
        blocks.push({
          type: 'heading',
          level: 1,
          inlines: parseInlines(paraLines.join(' ').trim(), options),
        });
        paraLines.length = 0;
        i++;
        break;
      }
      const omCur = isOrderedListLine(cur);
      if (
        paraLines.length > 0 &&
        (isFenceLine(cur) ||
          isHeadingLine(cur) ||
          isSceneBreakLine(cur) ||
          isBlockquoteLine(cur) ||
          isUnorderedListLine(cur) ||
          (omCur && parseInt(omCur[2], 10) === 1) ||
          pictureAt(cur) ||
          isVerseLine(cur) ||
          tableAt(lines, i))
      ) {
        break;
      }
      paraLines.push(cur);
      i++;
    }

    if (paraLines.length) {
      blocks.push({
        type: 'paragraph',
        inlines: parseInlines(eastLines(paraLines.join('\n').trim()), { ...options, paragraph: true }),
      });
    }
  }

  return blocks;
}

/**
 * Find the end of a backtick code span starting at `pos` on `line`, or -1 if unclosed on this line.
 */
function findCodeSpanEnd(line, pos) {
  let count = 1;
  while (line[pos + count] === '`') count++;
  let j = pos + count;
  while (j < line.length) {
    if (line[j] === '`') {
      let run = 1;
      while (line[j + run] === '`') run++;
      if (run === count) return j + run;
      j += run;
      continue;
    }
    j++;
  }
  return -1;
}

/**
 * Scan `line` starting at `startIdx` for the matching `-->` that brings comment nesting depth to 0,
 * skipping inline code spans. When `isBlockComment` is true and a nested `<!--` was encountered
 * (`sawNested`), the outermost `-->` that brings depth to 0 must end the line (trailing whitespace
 * allowed), so a stray line-start `<!--` followed by a real comment and an ordinary `A --> B` arrow
 * never swallows the prose between them, while non-nested multi-line comments can still close mid-line.
 * Returns `{ end, depth, sawNested }` where `end` is the index of the closing `-->` (or -1 if still open).
 */
function findCommentCloseOnLine(line, startIdx, initialDepth = 1, isBlockComment = false, initialSawNested = false) {
  let depth = initialDepth;
  let sawNested = initialSawNested;
  let i = startIdx;
  while (i < line.length) {
    if (line[i] === '`') {
      const endCode = findCodeSpanEnd(line, i);
      if (endCode !== -1) { i = endCode; continue; }
    }
    if (line.startsWith('<!--', i)) {
      depth += 1;
      sawNested = true;
      i += 4;
      continue;
    }
    if (line.startsWith('-->', i)) {
      if (depth === 1) {
        if (!(isBlockComment && sawNested) || line.slice(i + 3).trim() === '') {
          return { end: i, depth: 0, sawNested };
        }
        // Mid-line arrow `A --> B` cannot close a nested line-starting multi-line block comment.
        i += 3;
        continue;
      }
      depth -= 1;
      i += 3;
      continue;
    }
    i++;
  }
  return { end: -1, depth, sawNested };
}

function isInlineCommentBoundary(line) {
  const trimmed = line.trim();
  if (!trimmed) return true;
  // Empty blockquote separator line (`>`, `> >`, etc.)
  if (/^(?:>\s*)+$/.test(trimmed)) return true;
  const unquoted = trimmed.replace(/^(?:>\s*)+/, '');
  if (!unquoted) return true;
  if (isHeadingLine(unquoted) || isSceneBreakLine(unquoted) || isUnorderedListLine(unquoted) || isFenceLine(unquoted)) {
    return true;
  }
  const om = isOrderedListLine(unquoted);
  if (om && parseInt(om[2], 10) === 1) return true;
  return false;
}

function hasClosingCommentAhead(lines, startLineIdx, isBlockComment, initialDepth = 1, initialSawNested = false) {
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let depth = initialDepth;
  let sawNested = initialSawNested;
  for (let li = startLineIdx; li < lines.length; li++) {
    const line = lines[li];
    if (!isBlockComment && isInlineCommentBoundary(line)) return false;
    const fence = isFenceLine(line, { allowQuoted: true });
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceChar = fence[1][0];
        fenceLen = fence[1].length;
      } else if (fence[1][0] === fenceChar && fence[1].length >= fenceLen && !fence[2]) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;

    // Scan line using the exact same nested depth & block-end rule as the stripping loop.
    const res = findCommentCloseOnLine(line, 0, depth, isBlockComment, sawNested);
    if (res.end !== -1) return true;
    depth = res.depth;
    sawNested = res.sawNested;
  }
  return false;
}

/**
 * Strip single- and multi-line HTML comments (`<!-- ... -->`) outside fenced code blocks
 * and inline code spans, including nested `<!-- ... -->` comments inside multi-line comments.
 * - A nested line-starting multi-line comment (`^\s*<!--`) closes only where `-->` brings depth to 0
 *   at the end of a line (so a stray `<!--` + real comment + `A --> B` arrow never swallows prose).
 * - A mid-line comment closes only within the same paragraph (never across blank lines,
 *   `>`-only quote breaks, headings, lists, or scene breaks).
 * - Look-ahead and stripping share the exact same closer finder (skipping inline code spans).
 * Set `keepScholar: true` to keep `<!-- ax-... -->` comments while stripping notes to self.
 */
export function stripHtmlComments(text, { keepScholar = false, wordComment = null } = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let commentDepth = 0;
  let commentSawNested = false;
  let inBlockComment = false;
  let keepCurrentComment = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    if (commentDepth === 0) {
      const fence = isFenceLine(line, { allowQuoted: true });
      if (fence) {
        if (!inFence) {
          inFence = true;
          fenceChar = fence[1][0];
          fenceLen = fence[1].length;
        } else if (fence[1][0] === fenceChar && fence[1].length >= fenceLen && !fence[2]) {
          inFence = false;
          fenceChar = '';
          fenceLen = 0;
        }
        out.push(line);
        continue;
      }
      if (inFence) {
        out.push(line);
        continue;
      }
    }

    let res = '';
    let i = 0;
    while (i < line.length) {
      if (commentDepth > 0) {
        const closed = findCommentCloseOnLine(line, i, commentDepth, inBlockComment, commentSawNested);
        if (closed.end === -1) {
          if (keepCurrentComment) res += line.slice(i);
          commentDepth = closed.depth;
          commentSawNested = closed.sawNested;
          i = line.length;
        } else {
          if (keepCurrentComment) res += line.slice(i, closed.end + 3);
          commentDepth = 0;
          commentSawNested = false;
          inBlockComment = false;
          keepCurrentComment = false;
          i = closed.end + 3;
        }
        continue;
      }

      if (line[i] === '\\' && i + 1 < line.length) {
        res += line[i] + line[i + 1];
        i += 2;
        continue;
      }

      if (line[i] === '`') {
        const endCode = findCodeSpanEnd(line, i);
        if (endCode !== -1) {
          res += line.slice(i, endCode);
          i = endCode;
          continue;
        }
        // Stray unclosed backtick: emit literally and do not enter code-span mode.
        res += '`';
        i += 1;
        continue;
      }

      if (line.startsWith('<!--', i)) {
        const isScholar = keepScholar && /^<!--\s*ax-(?!word-)/.test(line.slice(i));
        const sameLine = findCommentCloseOnLine(line, i + 4, 1, false, false);
        const isBlockStart = line.slice(0, i).trim() === '';
        if (sameLine.end !== -1) {
          if (isScholar) res += line.slice(i, sameLine.end + 3);
          else if (wordComment) res += wordComment(line, i, sameLine.end + 3);
          i = sameLine.end + 3;
        } else if (hasClosingCommentAhead(lines, lineIdx + 1, isBlockStart, sameLine.depth, sameLine.sawNested)) {
          commentDepth = sameLine.depth;
          commentSawNested = sameLine.sawNested;
          inBlockComment = isBlockStart;
          keepCurrentComment = isScholar;
          if (isScholar) res += line.slice(i);
          i = line.length;
        } else {
          // Unclosed opener: leave literal text intact so nothing is ever silently deleted.
          res += '<!--';
          i += 4;
        }
        continue;
      }

      res += line[i];
      i++;
    }

    // If the entire line was inside/only a stripped comment, omit it; otherwise preserve blank lines.
    if (res.trim() !== '' || (line.trim() === '' && commentDepth === 0)) {
      out.push(res);
    }
  }
  return out.join('\n');
}

/**
 * Parse a chapter's Markdown into `{ blocks, footnotes }`.
 */
export function parseMarkdown(raw, { smartTypography = true, pictures = null, wordComment = null } = {}) {
  const normalized = stripHtmlComments(raw, { wordComment });
  const lines = normalized.split('\n');
  const { bodyLines, footnoteRaw } = extractFootnoteDefinitions(lines);
  const blocks = parseBlocksFromLines(bodyLines, { smartTypography, pictures });

  const footnotes = new Map();
  for (const [label, fnText] of footnoteRaw.entries()) {
    footnotes.set(label, parseBlocksFromLines(fnText.split('\n'), { smartTypography }));
  }

  return { blocks, footnotes: foldNestedNotes(footnotes) };
}

const NOTE_MARKS = ['*', '\u2020', '\u2021', '\u00a7'];
const noteMark = (n) => ({
  type: 'superscript',
  children: [{ type: 'text', text: NOTE_MARKS[n % 4].repeat(Math.floor(n / 4) + 1) }],
});

// Word and print cannot hang a note on a note. One referred to from inside another is set after it,
// in the same note, under a mark of its own; `folds` on the note lists the labels it took in.
function foldNestedNotes(footnotes) {
  const out = new Map();
  for (const [label, blocks] of footnotes) {
    const folds = [];
    const copy = (value) => {
      if (Array.isArray(value)) return value.map(copy);
      if (!value || typeof value !== 'object') return value;
      if (value.type === 'footnoteRef' && value.label !== label && footnotes.has(value.label)) {
        if (!folds.includes(value.label)) folds.push(value.label);
        return noteMark(folds.indexOf(value.label));
      }
      return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, copy(v)]));
    };
    const whole = copy(blocks);
    // The list grows while it is read, so a note inside a note inside a note is taken in too.
    for (let n = 0; n < folds.length; n++) {
      const [first, ...rest] = copy(footnotes.get(folds[n]));
      const lead = [noteMark(n), { type: 'text', text: ' ' }];
      if (first?.type === 'paragraph') whole.push({ ...first, inlines: [...lead, ...first.inlines] }, ...rest);
      else whole.push({ type: 'paragraph', inlines: lead }, ...(first ? [first] : []), ...rest);
    }
    whole.folds = folds;
    out.set(label, whole);
  }
  return out;
}

/**
 * Flatten inline AST nodes back to plain text (useful for running heads, TOC, citations).
 */
export function inlinesToPlainText(inlines) {
  let out = '';
  for (const node of inlines || []) {
    if (node.type === 'text' || node.type === 'code') out += node.text;
    else if (node.type === 'image') out += node.alt || '';
    else if (node.type === 'lineBreak') out += '\n';
    else if (node.children) out += inlinesToPlainText(node.children);
    else if (node.type === 'citation') out += node.raw || '';
  }
  return out.replace(/\uE002\d+\uE003/g, '');
}

/**
 * Load CSL-JSON sources from `<archive>/sources/` plus works from `<archive>/books/`
 * so manuscript citations (`[@key, locator]`) resolve cleanly even before scholar tables exist.
 */
export async function loadArchiveSources(archiveDir, extraSources = []) {
  const byKey = new Map();

  const registerSource = (src) => {
    if (!src || typeof src !== 'object') return;
    const keys = new Set();
    if (src.id) keys.add(String(src.id).toLowerCase());
    if (src['citation-key']) keys.add(String(src['citation-key']).toLowerCase());
    if (src.citationKey) keys.add(String(src.citationKey).toLowerCase());
    if (src.key) keys.add(String(src.key).toLowerCase());
    if (src.id && String(src.id).startsWith('w-')) {
      keys.add(String(src.id).slice(2).toLowerCase());
    }
    for (const k of keys) {
      if (k && !byKey.has(k)) byKey.set(k, src);
    }
  };

  // 1. Caller-supplied CSL-JSON sources take precedence.
  if (Array.isArray(extraSources)) {
    for (const src of extraSources) registerSource(src);
  }

  // 2. Archive `<archive>/sources/*.json` and `<archive>/scholar/sources/*.json` (CSL-JSON records or arrays).
  if (archiveDir) {
    const sourceDirs = [
      safeResolve(archiveDir, 'scholar', 'sources'),
      safeResolve(archiveDir, 'sources'),
    ];
    for (const sourcesDir of sourceDirs) {
      try {
        const entries = await fs.readdir(sourcesDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
          const data = await readJsonIfExists(safeResolve(sourcesDir, entry.name), null);
          if (Array.isArray(data)) {
            for (const item of data) registerSource(item);
          } else if (data && typeof data === 'object') {
            if (Array.isArray(data.items)) {
              for (const item of data.items) registerSource(item);
            } else {
              registerSource(data);
            }
          }
        }
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }
    }

    // 3. Archive books (`books/*/meta.json`) as fallback bibliographic records.
    const booksDir = safeResolve(archiveDir, 'books');
    try {
      const bookDirs = await fs.readdir(booksDir, { withFileTypes: true });
      for (const entry of bookDirs) {
        if (!entry.isDirectory()) continue;
        const meta = displayBook(await readJsonIfExists(safeResolve(booksDir, entry.name, 'meta.json'), null));
        if (!meta || typeof meta !== 'object') continue;
        const workId = meta.id || entry.name;
        const src = {
          id: workId,
          type: 'book',
          title: meta.title || entry.name,
          author: parseAuthorField(meta.author),
          issued: meta.year != null ? { 'date-parts': [[Number(meta.year)]] } : undefined,
          year: meta.year ?? null,
          yearLabel: meta.yearLabel || (meta.year != null ? String(meta.year) : ''),
          translator: meta.translator ? parseAuthorField(meta.translator) : undefined,
          publisher: meta.publisher || undefined,
          edition: meta.edition || undefined,
        };
        registerSource(src);
      }
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }

  return byKey;
}

/** Who wrote a book, from the line the Library has. Nobody, where nobody is known: in print it begins with its title. */
export const parseAuthorField = (author) => (Array.isArray(author) ? author : peopleOf(author));

/** An essay is set as one text with its notes numbered through; one as long as a book, or with parts, as a book. */
export const ESSAY_WORDS = 20000;
export const isShortEssay = (ms) => ms.kind === 'essay' && ms.words <= ESSAY_WORDS && !ms.parts?.length && ms.chapters.length > 0;

/**
 * Load a manuscript directly from `<archive>/manuscripts/<msId>` with full chapter text.
 */
// The properties at the head of a file that came from Obsidian: `---`, lines of `key: value`, `---`. A break between
// scenes is a row of dashes too, so the line under the first one has to be a key.
const PROPERTIES = /^\uFEFF?---[ \t]*\r?\n(?=[A-Za-z_][\w -]{0,40}:(?:\s|$))(?:(?:[A-Za-z_][\w -]{0,40}:.*|[ \t]+.*|-[ \t].*|#.*|)\r?\n)*?---[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/;

/**
 * A chapter as it goes into the book. What Obsidian keeps in a file and does not show is left out: the properties at its
 * head, notes to yourself between %% and %%, the names of blocks, and the brackets of links, which print as the words
 * they show. Code is left as it is written. The file itself is not touched.
 */
export function asPrinted(text) {
  // Every comment ends at its own %%, whatever follows it: each is marked first, so that no words between two can go.
  const marked = String(text ?? '').replace(PROPERTIES, '').replace(/(^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[ \t]*$|`[^`\n]*`)|%%[\s\S]*?%%/gm, (all, code) => code ?? '\u0000')
    .replace(/^[ \t]*\u0000[ \t\u0000]*(?:\r?\n|$)/gm, '')   // a line of nothing else goes with its end
    .replace(/^\u0000[ \t]*/gm, '')
    .replace(/[ \t]?\u0000/g, '');
  return marked.split(/(^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[ \t]*$|`[^`\n]*`)/m).map((piece, i) => (i % 2 ? piece : piece
    .replace(/(?<!!)\[\[([^[\]\n]+)\]\]/g, (all, link) => {
      const [, target, shown] = /^(.*?)(?:\\?\|(.*))?$/.exec(link);
      return shown?.trim() || target.split('#')[0].split('/').pop().replace(/\.md$/i, '').trim() || target.replace(/^#\^?/, '');
    })
    .replace(/^((?:>[ \t]?)+)\[![A-Za-z-]+\][+-]?[ \t]*/gm, '$1')
    .replace(/[ \t]+\^[A-Za-z0-9_-]+(?=[ \t]*\r?$)/gm, ''))).join('');
}

/** The names of the whole and of its chapter as the name of one file, which is cut at some sixty letters: the whole gives way. */
function besides(whole, chapter) {
  const room = Math.max(16, 56 - chapter.length);
  return `${whole.length > room ? whole.slice(0, room).replace(/\s+\S*$/, '') : whole}, ${chapter}`;
}

export async function loadManuscriptForExport(archiveDir, msId, options = {}) {
  if (typeof msId !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(msId) || msId.includes('..')) {
    const err = new Error('Invalid manuscript id.');
    err.statusCode = 400;
    throw err;
  }

  await finishRenames(archiveDir, msId);
  const msDir = safeResolve(archiveDir, 'manuscripts', msId);
  const metaPath = safeResolve(msDir, 'manuscript.json');
  const meta = await readJsonIfExists(metaPath, null);
  if (!meta || typeof meta !== 'object') {
    const err = new Error(`Manuscript "${msId}" not found.`);
    err.statusCode = 404;
    throw err;
  }

  let dirEntries = [];
  try {
    dirEntries = await fs.readdir(msDir, { withFileTypes: true });
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }

  const mdFiles = dirEntries
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  const usedFiles = new Set();
  const declared = Array.isArray(meta.chapters) ? meta.chapters : [];
  const chapters = [];

  for (let i = 0; i < declared.length; i++) {
    const ch = declared[i];
    if (!ch || typeof ch !== 'object') continue;
    const n = ch.n != null ? Number(ch.n) : i + 1;
    let rawText = '';
    let file = null;
    const found = await findChapterFileOnDisk(msDir, { file: ch.file, n }, dirEntries, declared);
    if (found) {
      file = found.file;
      rawText = await fs.readFile(found.fullPath, 'utf8');
    } else if (typeof ch.rawText === 'string') {
      rawText = ch.rawText;
    } else if (Array.isArray(ch.text)) {
      rawText = ch.text.join('\n\n');
    }
    if (file) usedFiles.add(file);
    rawText = asPrinted(rawText);

    // Preserve explicit empty string title (`""`) when the author leaves a chapter untitled.
    const chTitle = typeof ch.title === 'string' ? ch.title : `Chapter ${i + 1}`;

    chapters.push({
      id: ch.id || formatChapterId(msId, n),
      n,
      order: i + 1,
      title: chTitle,
      part: ch.part ?? null,
      status: ch.status || 'drafting',
      lastEdited: ch.lastEdited || meta.started || todayIso(),
      file: file || `${String(n).padStart(2, '0')}-${slugify(chTitle || `chapter-${n}`)}.md`,
      rawText,
      words: wordsIn(rawText),
    });
  }

  // Files that manuscript.json does not name yet: the same ones that the Studio shows, with the same numbers and titles.
  const unlisted = await discoverUnlistedChapters(archiveDir, msId, msDir, chapters, usedFiles, mdFiles, typeof meta.nextN === 'number' ? meta.nextN : 1);
  for (const u of unlisted) {
    chapters.push({
      id: u.id,
      n: u.n,
      order: chapters.length + 1,
      title: u.title,
      part: null,
      status: 'drafting',
      lastEdited: meta.started || todayIso(),
      file: u.file,
      rawText: asPrinted(u.text),
      words: wordsIn(u.text),
    });
  }

  // Book order is the order of the chapters array in manuscript.json (never re-sorted by permanent id `n`).
  // One chapter on its own keeps the number that it has in the whole.
  let selectedChapters = chapters.map((ch, idx) => ({ ...ch, order: idx + 1 }));
  if (Array.isArray(options.chapterNumbers) && options.chapterNumbers.length > 0) {
    const wanted = new Set(options.chapterNumbers.map(Number));
    selectedChapters = selectedChapters.filter((c) => wanted.has(c.n));
    if (!selectedChapters.length) throw Object.assign(new Error('That chapter is not in this manuscript.'), { statusCode: 404 });
  }
  const only = chapters.length > 1 && selectedChapters.length === 1 ? selectedChapters[0] : null;

  const totalWords = selectedChapters.reduce((sum, c) => sum + c.words, 0);
  const parts = Array.isArray(meta.parts) && !only ? meta.parts : []; // one chapter has no page of its part before it
  const metaAuthor = typeof meta.byline === 'string' && meta.byline.trim()
    ? meta.byline.trim()
    : (typeof meta.author === 'string' ? meta.author.trim() : '');
  const author = typeof options.author === 'string' && options.author.trim()
    ? options.author.trim()
    : metaAuthor;

  return {
    id: meta.id || msId,
    title: meta.title || msId,
    shortTitle: (typeof options.shortTitle === 'string' && options.shortTitle.trim())
      ? options.shortTitle.trim()
      : shortTitleOf(meta.title || msId),
    subtitle: meta.subtitle || '',
    kind: meta.kind || 'novel',
    author,
    language: options.language || meta.language || '',
    style: typeof meta.style === 'string' && meta.style.trim() ? meta.style.trim() : '',
    epigraph: meta.epigraph || null,
    started: meta.started || todayIso(),
    parts,
    chapters: selectedChapters,
    only,
    fileTitle: only ? besides(meta.title || msId, only.title || `Chapter ${only.order}`) : meta.title || msId,
    pictures: await picturesOf(msDir, selectedChapters.map((c) => c.rawText)),
    words: totalWords,
  };
}
