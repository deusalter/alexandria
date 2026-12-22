import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolve, readJsonIfExists, slugify, todayIso, wordCount } from '../fs-atomic.mjs';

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
  let s = String(input ?? '');
  if (!s) return s;

  // Em-dash and en-dash: numeric ranges use en-dash; prose -- and --- use em-dash.
  s = s.replace(/(^|[^-])---([^-]|$)/g, '$1\u2014$2');
  s = s.replace(/(\d)--(\d)/g, '$1\u2013$2');
  s = s.replace(/(^|[^-])--([^-]|$)/g, '$1\u2014$2');
  // Ellipsis
  s = s.replace(/\.\.\./g, '\u2026');

  // Opening double quotes: after start/whitespace/open-bracket before non-whitespace,
  // or after em/en-dash only when starting a word (so `"What the--"?` and `(he cried "No--")` close properly).
  s = s.replace(/(^|[\s(\[{\u2018])"(?=\S)/g, '$1\u201C');
  s = s.replace(/([\u2014\u2013])"(?=[A-Za-z0-9\u00C0-\u024F\u2018'])/g, '$1\u201C');
  // Remaining double quotes are closing.
  s = s.replace(/"/g, '\u201D');

  // Apostrophe inside words (don't, l'homme, O'Connor)
  s = s.replace(/([A-Za-z0-9\u00C0-\u024F])'(?=[A-Za-z0-9\u00C0-\u024F])/g, '$1\u2019');
  // Leading apostrophe for elided years or words ('90s, 'tis, 'twas, 'em)
  s = s.replace(/(^|[\s(\[{\u2014\u2013\u201C])'(?=\d{2}s?\b|(?:tis|twas|twere|twill|em|cause|round|til)\b)/gi, '$1\u2019');
  // Opening single quotes (same dash rule)
  s = s.replace(/(^|[\s(\[{\u201C])'(?=\S)/g, '$1\u2018');
  s = s.replace(/([\u2014\u2013])'(?=[A-Za-z0-9\u00C0-\u024F\u201C"])/g, '$1\u2018');
  // Remaining single quotes are closing / apostrophes
  s = s.replace(/'/g, '\u2019');

  return s;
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
      else if (node.type === 'code' || node.type === 'lineBreak') {
        // Act as a word/boundary separator without mutating code text.
        leaves.push(null);
      } else if (node.children) {
        collect(node.children);
      }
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
    // Temporarily run smartenText ignoring the private-use separator between adjacent text nodes.
    let s = joined;
    s = s.replace(/(^|[^-])---([^-]|$)/g, '$1\u2014$2');
    s = s.replace(/(\d)--(\d)/g, '$1\u2013$2');
    s = s.replace(/(^|[^-])--([^-]|$)/g, '$1\u2014$2');
    s = s.replace(/\.\.\./g, '\u2026');
    // Opening double quote before non-whitespace (after dashes only before a word start so `"No--"?` closes).
    s = s.replace(new RegExp(`(^|[\\s(\\[{\\u2018${SEP}])"(?=${SEP}*[^\\s${SEP}])`, 'g'), '$1\u201C');
    s = s.replace(new RegExp(`([\\u2014\\u2013]${SEP}*)"(?=${SEP}*[A-Za-z0-9\\u00C0-\\u024F\\u2018'])`, 'g'), '$1\u201C');
    s = s.replace(/"/g, '\u201D');
    // Apostrophe inside words (possibly across SEP)
    s = s.replace(new RegExp(`([A-Za-z0-9\\u00C0-\\u024F]${SEP}*)'(?=${SEP}*[A-Za-z0-9\\u00C0-\\u024F])`, 'g'), '$1\u2019');
    // Elided leading apostrophe ('90s, 'tis, etc.)
    s = s.replace(new RegExp(`(^|[\\s(\\[{\\u2014\\u2013\\u201C${SEP}])'(?=${SEP}*(?:\\d{2}s?\\b|(?:tis|twas|twere|twill|em|cause|round|til)\\b))`, 'gi'), '$1\u2019');
    // Opening single quote
    s = s.replace(new RegExp(`(^|[\\s(\\[{\\u201C${SEP}])'(?=${SEP}*[^\\s${SEP}])`, 'g'), '$1\u2018');
    s = s.replace(new RegExp(`([\\u2014\\u2013]${SEP}*)'(?=${SEP}*[A-Za-z0-9\\u00C0-\\u024F\\u201C"])`, 'g'), '$1\u2018');
    s = s.replace(/'/g, '\u2019');

    const split = s.split(SEP);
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
export function parseInlines(raw, { smartTypography = false, disableCitations = false } = {}) {
  const nodes = parseInlinesRaw(raw, { disableCitations });
  return smartTypography ? applySmartTypographyToInlines(nodes) : nodes;
}

function parseInlinesRaw(raw, { disableCitations = false } = {}) {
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

    // Backslash escape for Markdown punctuation
    if (ch === '\\' && i + 1 < s.length) {
      const next = s[i + 1];
      if (next === '\n') {
        flush();
        nodes.push({ type: 'lineBreak', hard: true });
        i += 2;
        continue;
      }
      if (/[\\`*_{}[\]()#+\-.!~|]/.test(next)) {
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
    if ((ch === '*' && s[i + 1] === '*') || (ch === '_' && s[i + 1] === '_' && !isWordChar(s[i - 1]))) {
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
    if (ch === '~' && s[i + 1] === '~') {
      const close = findClosingDelim(s, i + 2, '~~');
      if (close !== -1) {
        flush();
        nodes.push({
          type: 'strike',
          children: parseInlinesRaw(s.slice(i + 2, close), { disableCitations }),
        });
        i = close + 2;
        continue;
      }
    }

    // Emphasis *...* or _..._
    if ((ch === '*' && s[i + 1] !== '*' && s[i + 1] !== ' ') || (ch === '_' && s[i + 1] !== '_' && s[i + 1] !== ' ' && !isWordChar(s[i - 1]))) {
      const close = findClosingSingleDelim(s, i + 1, ch);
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

function isWordChar(ch) {
  return Boolean(ch && /[A-Za-z0-9\u00C0-\u024F]/.test(ch));
}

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
    if (s[pos - 1] === '\\' || s[pos - 1] === ' ') {
      idx = pos + 1;
      continue;
    }
    if (requireWordBoundary && isWordChar(s[pos + delim.length])) {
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
      if (ch === '_' && isWordChar(s[i + 1])) continue;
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

function isVerseLine(line) {
  return /^\|(?:\s(.*)|$)/.exec(line);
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

    // Pandoc line-block / verse (`| line`)
    if (isVerseLine(line)) {
      const verseLines = [];
      while (i < lines.length) {
        const vm = isVerseLine(lines[i]);
        if (!vm) break;
        verseLines.push(parseInlines((vm[1] || '').trimEnd(), options));
        i++;
      }
      blocks.push({ type: 'verse', lines: verseLines });
      continue;
    }

    // Unordered list
    if (isUnorderedListLine(line)) {
      const items = [];
      while (i < lines.length) {
        const um = isUnorderedListLine(lines[i]);
        if (!um) break;
        const itemLines = [um[2]];
        i++;
        while (i < lines.length && /^(?: {2,4}|\t)\S/.test(lines[i]) && !isUnorderedListLine(lines[i]) && !isOrderedListLine(lines[i])) {
          itemLines.push(lines[i].trim());
          i++;
        }
        items.push(parseBlocksFromLines(itemLines, options));
      }
      blocks.push({ type: 'list', ordered: false, start: 1, items });
      continue;
    }

    // Ordered list
    const omStart = isOrderedListLine(line);
    if (omStart) {
      const startNum = parseInt(omStart[2], 10) || 1;
      const items = [];
      while (i < lines.length) {
        const om = isOrderedListLine(lines[i]);
        if (!om) break;
        const itemLines = [om[3]];
        i++;
        while (i < lines.length && /^(?: {2,4}|\t)\S/.test(lines[i]) && !isOrderedListLine(lines[i]) && !isUnorderedListLine(lines[i])) {
          itemLines.push(lines[i].trim());
          i++;
        }
        items.push(parseBlocksFromLines(itemLines, options));
      }
      blocks.push({ type: 'list', ordered: true, start: startNum, items });
      continue;
    }

    // Paragraph (or Setext H1 heading if followed by ===; `---` is kept as a scene break)
    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (!cur.trim()) break;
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
          isVerseLine(cur))
      ) {
        break;
      }
      paraLines.push(cur);
      i++;
    }

    if (paraLines.length) {
      blocks.push({
        type: 'paragraph',
        inlines: parseInlines(paraLines.join('\n').trim(), options),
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

/**
 * Find the exact closing `{ endLine, endCol }` of an HTML comment opened at `(startLineIdx, startCol - 4)`.
 * Uses one shared scan so look-ahead and stripping can never disagree:
 * - Follows standard HTML/CommonMark closing (the first `-->` closes the comment) so any unclosed
 *   literal `<!--` mention inside a comment never keeps the comment open into later prose.
 * - Skips self-contained single-line `<!-- ... -->` spans inside a comment (so `<!-- outer <!-- inner --> still private -->`,
 *   `<!-- outer\n<!-- inner -->\nstill private -->`, and a stray `<!--` followed by a later `<!-- real -->`
 *   all behave cleanly).
 * - Inline (mid-line) comments stay within one paragraph (stopping at blank lines, empty `>` separators,
 *   headings, lists, fences, or scene breaks) so a stray mid-line `<!--` cannot swallow later paragraphs.
 */
function findCloserOutsideCode(line, startPos) {
  let scan = startPos;
  while (scan < line.length) {
    if (line[scan] === '`') {
      const endCode = findCodeSpanEnd(line, scan);
      if (endCode !== -1) {
        scan = endCode;
        continue;
      }
    }
    if (line.startsWith('-->', scan)) return scan;
    scan += 1;
  }
  return -1;
}

function findCommentClosePosition(lines, startLineIdx, startCol, isBlockComment) {
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let li = startLineIdx; li < lines.length; li++) {
    const line = lines[li];
    if (li > startLineIdx) {
      if (!isBlockComment && isInlineCommentBoundary(line)) {
        return null;
      }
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
    }

    let pos = li === startLineIdx ? startCol : 0;
    while (pos < line.length) {
      if (line[pos] === '`') {
        const endCode = findCodeSpanEnd(line, pos);
        if (endCode !== -1) {
          pos = endCode;
          continue;
        }
      }
      if (line.startsWith('<!--', pos)) {
        const innerClose = findCloserOutsideCode(line, pos + 4);
        if (innerClose !== -1) {
          if (li === startLineIdx) {
            // On the opening line, treat `<!-- inner -->` as nested only if another `-->` follows on this line;
            // otherwise `<!-- use the <!-- marker -->` closes right at `innerClose`.
            if (findCloserOutsideCode(line, innerClose + 3) !== -1) {
              pos = innerClose + 3;
              continue;
            }
            return { endLine: li, endCol: innerClose };
          }
          // On a subsequent line, skip a self-contained `<!-- ... -->` so nested comments keep scanning
          // and a stray earlier `<!--` never steals a later real comment's `-->`.
          pos = innerClose + 3;
          continue;
        }
        // Unclosed literal `<!--` mention inside a comment: ignore it and let the next `-->` close normally.
        pos += 4;
        continue;
      }
      if (line.startsWith('-->', pos)) {
        return { endLine: li, endCol: pos };
      }
      pos += 1;
    }
  }

  return null;
}

/**
 * Strip single- and multi-line HTML comments (`<!-- ... -->`) outside fenced code blocks
 * and inline code spans, while ensuring stray `<!--` openers never swallow ordinary prose.
 * Set `keepScholar: true` to keep `<!-- ax-... -->` comments while stripping notes to self.
 */
export function stripHtmlComments(text, { keepScholar = false } = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let activeClose = null;
  let keepCurrentComment = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    if (!activeClose) {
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
    if (activeClose) {
      if (lineIdx < activeClose.endLine) {
        if (keepCurrentComment) out.push(line);
        continue;
      }
      // lineIdx === activeClose.endLine
      if (keepCurrentComment) res += line.slice(0, activeClose.endCol + 3);
      i = activeClose.endCol + 3;
      activeClose = null;
      keepCurrentComment = false;
    }

    while (i < line.length) {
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
        const isScholar = keepScholar && /^<!--\s*ax-/.test(line.slice(i));
        const isBlockStart = line.slice(0, i).trim() === '';
        const close = findCommentClosePosition(lines, lineIdx, i + 4, isBlockStart);
        if (!close) {
          // Unclosed opener: leave literal text intact so prose is never swallowed.
          res += '<!--';
          i += 4;
        } else if (close.endLine === lineIdx) {
          if (isScholar) res += line.slice(i, close.endCol + 3);
          i = close.endCol + 3;
        } else {
          activeClose = close;
          keepCurrentComment = isScholar;
          if (isScholar) res += line.slice(i);
          i = line.length;
        }
        continue;
      }

      res += line[i];
      i++;
    }

    // If the entire line was inside/only a stripped comment, omit it; otherwise preserve blank lines.
    if (res.trim() !== '' || (line.trim() === '' && !activeClose)) {
      out.push(res);
    }
  }
  return out.join('\n');
}

/**
 * Parse a chapter's Markdown into `{ blocks, footnotes }`.
 */
export function parseMarkdown(raw, { smartTypography = true } = {}) {
  const normalized = stripHtmlComments(String(raw ?? '').replace(/\r\n?/g, '\n'));
  const lines = normalized.split('\n');
  const { bodyLines, footnoteRaw } = extractFootnoteDefinitions(lines);
  const blocks = parseBlocksFromLines(bodyLines, { smartTypography });

  const footnotes = new Map();
  for (const [label, fnText] of footnoteRaw.entries()) {
    footnotes.set(label, parseBlocksFromLines(fnText.split('\n'), { smartTypography }));
  }

  return { blocks, footnotes };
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
  return out;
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
        const meta = await readJsonIfExists(safeResolve(booksDir, entry.name, 'meta.json'), null);
        if (!meta || typeof meta !== 'object') continue;
        const workId = meta.id || entry.name;
        const src = {
          id: workId,
          type: 'book',
          title: meta.title || entry.name,
          author: parseAuthorField(meta.author || 'Unknown'),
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

export function parseAuthorField(author) {
  if (Array.isArray(author)) return author;
  const s = String(author || '').trim();
  if (!s) return [{ literal: 'Unknown' }];
  if (s.includes(',')) {
    const [family, ...rest] = s.split(',');
    return [{ family: family.trim(), given: rest.join(',').trim() }];
  }
  const parts = s.split(/\s+/);
  if (parts.length === 1) return [{ literal: s }];
  return [{ family: parts[parts.length - 1], given: parts.slice(0, -1).join(' ') }];
}

function formatAuthorName(src, { inverted = false, surnameOnly = false } = {}) {
  const authors = Array.isArray(src?.author) ? src.author : parseAuthorField(src?.author);
  if (!authors.length) return 'Unknown';
  const formatOne = (a, inv) => {
    if (!a) return '';
    if (a.literal) return a.literal;
    const family = a.family || '';
    const given = a.given || '';
    if (surnameOnly) return family || given;
    if (inv) return given ? `${family}, ${given}` : family;
    return given ? `${given} ${family}` : family;
  };
  if (surnameOnly) {
    if (authors.length === 1) return formatOne(authors[0], false);
    if (authors.length === 2) return `${formatOne(authors[0], false)} and ${formatOne(authors[1], false)}`;
    return `${formatOne(authors[0], false)} et al.`;
  }
  if (authors.length === 1) return formatOne(authors[0], inverted);
  if (authors.length === 2) {
    return `${formatOne(authors[0], inverted)} and ${formatOne(authors[1], false)}`;
  }
  const head = authors.slice(0, -1).map((a, idx) => formatOne(a, idx === 0 && inverted)).join(', ');
  return `${head}, and ${formatOne(authors[authors.length - 1], false)}`;
}

function sourceYear(src) {
  if (!src) return '';
  if (src.yearLabel) return String(src.yearLabel);
  const dp = src.issued?.['date-parts']?.[0]?.[0];
  if (dp != null) return dp < 0 ? `${-dp} BC` : String(dp);
  if (src.year != null) return src.year < 0 ? `${-src.year} BC` : String(src.year);
  return '';
}

export function isNoteCitationStyle(style) {
  return style === 'chicago-note-bibliography' || style === 'chicago-notes';
}

/**
 * Convert scholar's structured runs (`[{ text, italic?, bold?, smallCaps?, superscript? }]`)
 * into export inline AST nodes.
 */
export function scholarRunsToInlines(runs) {
  const out = [];
  for (const run of runs || []) {
    if (!run || !run.text) continue;
    let node = { type: 'text', text: String(run.text) };
    if (run.smallCaps) node = { type: 'smallCaps', children: [node] };
    if (run.superscript) node = { type: 'superscript', children: [node] };
    if (run.bold && run.italic) node = { type: 'strongEm', children: [node] };
    else if (run.bold) node = { type: 'strong', children: [node] };
    else if (run.italic) node = { type: 'em', children: [node] };
    out.push(node);
  }
  return out;
}

/**
 * Format a citation item into structured inline AST nodes (so titles stay italicized in Word/EPUB/PDF).
 */
export function formatCitationInlines(citationNode, sourcesMap, style = 'chicago-note-bibliography') {
  const nodes = [];
  const citedSources = [];
  const isNoteStyle = isNoteCitationStyle(style);

  if (!isNoteStyle) nodes.push({ type: 'text', text: '(' });

  citationNode.items.forEach((item, idx) => {
    if (idx > 0) nodes.push({ type: 'text', text: '; ' });
    if (item.prefix) nodes.push({ type: 'text', text: `${item.prefix} ` });

    const src = sourcesMap?.get(item.key.toLowerCase()) || null;
    if (src) citedSources.push(src);

    if (!src) {
      const fallback = item.locator ? `${item.key}, ${item.locator}` : item.key;
      nodes.push({ type: 'text', text: fallback });
    } else if (isNoteStyle) {
      const author = formatAuthorName(src, { inverted: false });
      const year = sourceYear(src);
      if (!item.suppressAuthor && author) {
        nodes.push({ type: 'text', text: `${author}, ` });
      }
      nodes.push({ type: 'em', children: [{ type: 'text', text: src.title || item.key }] });
      const pubParts = [];
      if (src.publisher) pubParts.push(src.publisher);
      if (year) pubParts.push(year);
      if (pubParts.length) {
        nodes.push({ type: 'text', text: ` (${pubParts.join(', ')})` });
      }
      if (item.locator) {
        nodes.push({ type: 'text', text: `, ${item.locator}` });
      }
    } else if (style === 'mla') {
      const surname = formatAuthorName(src, { surnameOnly: true });
      const parts = [];
      if (!item.suppressAuthor && surname) parts.push(surname);
      if (item.locator) parts.push(item.locator);
      nodes.push({ type: 'text', text: parts.join(' ') || src.title || item.key });
    } else if (style === 'apa') {
      const surname = formatAuthorName(src, { surnameOnly: true });
      const year = sourceYear(src) || 'n.d.';
      const parts = [];
      if (!item.suppressAuthor && surname) parts.push(surname);
      parts.push(year);
      if (item.locator) parts.push(item.locator);
      nodes.push({ type: 'text', text: parts.join(', ') });
    } else {
      // chicago-author-date
      const surname = formatAuthorName(src, { surnameOnly: true });
      const year = sourceYear(src);
      const base = !item.suppressAuthor && surname ? `${surname}${year ? ` ${year}` : ''}` : year;
      nodes.push({ type: 'text', text: item.locator ? `${base}, ${item.locator}` : (base || item.key) });
    }

    if (item.suffix) nodes.push({ type: 'text', text: ` ${item.suffix}` });
  });

  if (isNoteStyle) {
    nodes.push({ type: 'text', text: '.' });
  } else {
    nodes.push({ type: 'text', text: ')' });
  }

  return { inlines: nodes, citedSources, resolvedCount: citedSources.length };
}

/**
 * Format a bibliographic entry into inline AST nodes (italicized book/journal title).
 */
export function formatBibliographyInlines(src, style = 'chicago-notes') {
  const nodes = [];
  const author = formatAuthorName(src, { inverted: true });
  const year = sourceYear(src);
  const title = src.title || src.id || 'Untitled';
  const container = src['container-title'] || '';
  const publisher = src.publisher || '';

  if (style === 'apa') {
    if (author) nodes.push({ type: 'text', text: `${author}. ` });
    nodes.push({ type: 'text', text: `(${year || 'n.d.'}). ` });
    if (container) {
      nodes.push({ type: 'text', text: `${title}. ` });
      nodes.push({ type: 'em', children: [{ type: 'text', text: container }] });
      if (src.page) nodes.push({ type: 'text', text: `, ${src.page}` });
      nodes.push({ type: 'text', text: '.' });
    } else {
      nodes.push({ type: 'em', children: [{ type: 'text', text: title }] });
      nodes.push({ type: 'text', text: publisher ? `. ${publisher}.` : '.' });
    }
    return nodes;
  }

  if (style === 'mla') {
    if (author) nodes.push({ type: 'text', text: `${author}. ` });
    if (container) {
      nodes.push({ type: 'text', text: `\u201C${title}.\u201D ` });
      nodes.push({ type: 'em', children: [{ type: 'text', text: container }] });
      if (year) nodes.push({ type: 'text', text: `, ${year}` });
      if (src.page) nodes.push({ type: 'text', text: `, pp. ${src.page}` });
      nodes.push({ type: 'text', text: '.' });
    } else {
      nodes.push({ type: 'em', children: [{ type: 'text', text: title }] });
      const tail = [publisher, year].filter(Boolean).join(', ');
      nodes.push({ type: 'text', text: tail ? `. ${tail}.` : '.' });
    }
    return nodes;
  }

  // Chicago (notes or author-date)
  if (author) nodes.push({ type: 'text', text: `${author}. ` });
  if (style === 'chicago-author-date' && year) {
    nodes.push({ type: 'text', text: `${year}. ` });
  }
  if (container) {
    nodes.push({ type: 'text', text: `\u201C${title}.\u201D ` });
    nodes.push({ type: 'em', children: [{ type: 'text', text: container }] });
    if (style !== 'chicago-author-date' && year) nodes.push({ type: 'text', text: ` (${year})` });
    if (src.page) nodes.push({ type: 'text', text: `: ${src.page}` });
    nodes.push({ type: 'text', text: '.' });
  } else {
    nodes.push({ type: 'em', children: [{ type: 'text', text: title }] });
    if (src.translator) {
      const tr = formatAuthorName({ author: src.translator }, { inverted: false });
      if (tr) nodes.push({ type: 'text', text: `. Translated by ${tr}` });
    }
    const tail = style === 'chicago-author-date'
      ? [publisher].filter(Boolean).join(', ')
      : [publisher, year].filter(Boolean).join(', ');
    nodes.push({ type: 'text', text: tail ? `. ${tail}.` : '.' });
  }
  return nodes;
}

/**
 * Load a manuscript directly from `<archive>/manuscripts/<msId>` with full chapter text.
 */
export async function loadManuscriptForExport(archiveDir, msId, options = {}) {
  if (typeof msId !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(msId) || msId.includes('..')) {
    const err = new Error('Invalid manuscript id.');
    err.statusCode = 400;
    throw err;
  }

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

  const mdByName = new Map();
  const mdByNum = new Map();
  for (const fileName of mdFiles) {
    const raw = await fs.readFile(safeResolve(msDir, fileName), 'utf8');
    mdByName.set(fileName, raw);
    const numMatch = /^(\d+)(?:-(.*))?\.md$/i.exec(fileName);
    if (numMatch) {
      const num = parseInt(numMatch[1], 10);
      if (!mdByNum.has(num)) mdByNum.set(num, { fileName, content: raw });
    }
  }

  const usedFiles = new Set();
  const declared = Array.isArray(meta.chapters) ? meta.chapters : [];
  const chapters = [];

  for (let i = 0; i < declared.length; i++) {
    const ch = declared[i];
    if (!ch || typeof ch !== 'object') continue;
    const n = ch.n != null ? Number(ch.n) : i + 1;
    let rawText = '';
    let file = null;
    if (ch.file && mdByName.has(ch.file)) {
      file = ch.file;
      rawText = mdByName.get(ch.file);
    } else if (mdByNum.has(n)) {
      file = mdByNum.get(n).fileName;
      rawText = mdByNum.get(n).content;
    } else if (typeof ch.rawText === 'string') {
      rawText = ch.rawText;
    } else if (Array.isArray(ch.text)) {
      rawText = ch.text.join('\n\n');
    }
    if (file) usedFiles.add(file);

    // Preserve explicit empty string title (`""`) when the author leaves a chapter untitled.
    const chTitle = typeof ch.title === 'string' ? ch.title : `Chapter ${i + 1}`;
    const countableText = stripHtmlComments(rawText);

    chapters.push({
      id: ch.id || `${msId}/${String(n).padStart(2, '0')}`,
      n,
      order: i + 1,
      title: chTitle,
      part: ch.part ?? null,
      status: ch.status || 'drafting',
      lastEdited: ch.lastEdited || meta.started || todayIso(),
      file: file || `${String(n).padStart(2, '0')}-${slugify(chTitle || `chapter-${n}`)}.md`,
      rawText,
      words: wordCount(countableText),
    });
  }

  // Pick up any stray .md files in the manuscript directory not listed in manuscript.json (append in natural order).
  const usedNums = new Set(chapters.map((c) => c.n));
  for (const fileName of mdFiles) {
    if (usedFiles.has(fileName)) continue;
    const rawText = mdByName.get(fileName) || '';
    const numMatch = /^(\d+)(?:-(.*))?\.md$/i.exec(fileName);
    let n = numMatch ? parseInt(numMatch[1], 10) : chapters.length + 1;
    while (usedNums.has(n)) n++;
    usedNums.add(n);
    const slugPart = numMatch && numMatch[2] ? numMatch[2] : path.basename(fileName, '.md');
    const title = slugPart.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim() || `Chapter ${n}`;
    chapters.push({
      id: `${msId}/${String(n).padStart(2, '0')}`,
      n,
      order: chapters.length + 1,
      title,
      part: null,
      status: 'drafting',
      lastEdited: meta.started || todayIso(),
      file: fileName,
      rawText,
      words: wordCount(stripHtmlComments(rawText)),
    });
  }

  // Book order is the order of the chapters array in manuscript.json (never re-sorted by permanent id `n`).
  let selectedChapters = chapters;
  if (Array.isArray(options.chapterNumbers) && options.chapterNumbers.length > 0) {
    const wanted = new Set(options.chapterNumbers.map(Number));
    selectedChapters = chapters.filter((c) => wanted.has(c.n));
  }
  selectedChapters = selectedChapters.map((ch, idx) => ({ ...ch, order: idx + 1 }));

  const totalWords = selectedChapters.reduce((sum, c) => sum + c.words, 0);
  const parts = Array.isArray(meta.parts) ? meta.parts : [];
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
    language: options.language || meta.language || 'en',
    epigraph: meta.epigraph || null,
    started: meta.started || todayIso(),
    parts,
    chapters: selectedChapters,
    words: totalWords,
  };
}
