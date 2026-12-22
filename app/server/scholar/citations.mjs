import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { createCslProcessor } from './csl-engine.mjs';
import { getStyleXml } from './styles.mjs';

const AGENT_HANDLES = new Set(['claude', 'codex', 'antigravity']);

const LOCATOR_LABEL_PATTERNS = [
  [/^(pp\.|pages)\s*/i, 'page', true],
  [/^(p\.|page)\s*/i, 'page', false],
  [/^(chs\.|chap(?:ter)?s\.?)\s*/i, 'chapter', true],
  [/^(ch\.|chap(?:ter)?\.?)\s*/i, 'chapter', false],
  [/^(secs\.|sect(?:ion)?s\.?|§§)\s*/i, 'section', true],
  [/^(sec\.|sect(?:ion)?\.?|§)\s*/i, 'section', false],
  [/^(paras\.|paragraphs\.?|¶¶)\s*/i, 'paragraph', true],
  [/^(para\.|paragraph\.?|¶)\s*/i, 'paragraph', false],
  [/^(ll\.|lines)\s*/i, 'line', true],
  [/^(l\.|line)\s*/i, 'line', false],
  [/^(bks\.|books)\s*/i, 'book', true],
  [/^(bk\.|book)\s*/i, 'book', false],
  [/^(pts\.|parts)\s*/i, 'part', true],
  [/^(pt\.|part)\s*/i, 'part', false],
  [/^(vols\.|volumes)\s*/i, 'volume', true],
  [/^(vol\.|volume)\s*/i, 'volume', false],
  [/^(nn\.|notes)\s*/i, 'note', true],
  [/^(n\.|note)\s*/i, 'note', false],
  [/^(fols\.|folios)\s*/i, 'folio', true],
  [/^(fol\.|folio)\s*/i, 'folio', false],
  [/^(vv\.|verses)\s*/i, 'verse', true],
  [/^(v\.|verse)\s*/i, 'verse', false],
  [/^(figs\.|figures)\s*/i, 'figure', true],
  [/^(fig\.|figure)\s*/i, 'figure', false],
  [/^(cols\.|columns)\s*/i, 'column', true],
  [/^(col\.|column)\s*/i, 'column', false],
  [/^(nos\.|numbers)\s*/i, 'number', true],
  [/^(no\.|number)\s*/i, 'number', false],
  [/^(s\.vv\.|sub\s+verbis)\s*/i, 'sub-verbo', true],
  [/^(s\.v\.|sub\s+verbo)\s*/i, 'sub-verbo', false],
];

// Single locator unit supporting:
// - Arabic pages/ranges, Stephanus (274b, 514a–c), Bekker (1094a1, 1094a1–b5), note refs (12n4, 12n.4)
// - Kant A/B pagination (A51, B75, A51/B75)
// - Roman numerals and compound sections (iv–vi, X.viii, 3.2.1)
const LOCATOR_UNIT_SRC =
  '(?:[AB][0-9]+(?:/[AB][0-9]+)?(?:\\s*[-–—]\\s*[AB]?[0-9]+)?|[0-9]+(?:[a-zA-Z][0-9]*|n\\.?[0-9]+|(?:\\.[0-9a-zA-Z]+)*)?(?:\\s*[-–—]\\s*(?:[0-9]+(?:[a-zA-Z][0-9]*|n\\.?[0-9]+|(?:\\.[0-9a-zA-Z]+)*)?|[a-zA-Z][0-9]*))?(?:\\s*ff\\.?)?|[ivxlcdmIVXLCDM]+(?:\\.[ivxlcdmIVXLCDM0-9]+)*(?:\\s*[-–—]\\s*[ivxlcdmIVXLCDM]+(?:\\.[ivxlcdmIVXLCDM0-9]+)*)?)';

// Supports comma-separated locator lists like "33, 35-37" followed by optional prose suffix ", on whiteness"
const LOCATOR_LIST_RE = new RegExp(`^(${LOCATOR_UNIT_SRC}(?:\\s*,\\s*${LOCATOR_UNIT_SRC})*)(?:\\s*,\\s*(.*))?$`);

// Pandoc-compatible Unicode citation key (including combining marks \p{M} for NFD strings)
const BRACKET_KEY_RE = /^([\s\S]*?)(?:^|(?<=[\s(\[]))(-?)@(?:([\p{L}\p{N}_][\p{L}\p{M}\p{N}_.:+#$%&*/<>?~-]*[\p{L}\p{M}\p{N}_]|[\p{L}\p{N}_])|\{([^}\r\n]+)\})([\s\S]*)$/u;
const NARRATIVE_KEY_RE = /^@([\p{L}\p{N}_][\p{L}\p{M}\p{N}_.:+#$%&*~-]*)/u;

function parseLocatorAndSuffix(afterKeyRaw) {
  let rest = String(afterKeyRaw || '').trim();
  if (!rest) return { locator: '', label: 'page', locatorPlural: false, suffix: '' };

  if (rest.startsWith(',')) {
    rest = rest.slice(1).trim();
  }
  if (!rest) return { locator: '', label: 'page', locatorPlural: false, suffix: '' };

  for (const [regex, label, isPluralLabel] of LOCATOR_LABEL_PATTERNS) {
    const m = regex.exec(rest);
    if (m) {
      const afterLabel = rest.slice(m[0].length).trim();
      const listMatch = LOCATOR_LIST_RE.exec(afterLabel);
      if (listMatch && listMatch[1]) {
        return {
          locator: listMatch[1].trim(),
          label,
          locatorPlural: isPluralLabel || /[,–—-]/.test(listMatch[1]),
          suffix: (listMatch[2] || '').trim(),
        };
      }
      const fallback = /^([^,;]+?)(?:\s*,\s*(.*))?$/.exec(afterLabel);
      if (fallback && fallback[1].trim()) {
        return {
          locator: fallback[1].trim(),
          label,
          locatorPlural: isPluralLabel,
          suffix: (fallback[2] || '').trim(),
        };
      }
      return { locator: afterLabel, label, locatorPlural: isPluralLabel, suffix: '' };
    }
  }

  const bareMatch = LOCATOR_LIST_RE.exec(rest);
  if (bareMatch && bareMatch[1]) {
    return {
      locator: bareMatch[1].trim(),
      label: 'page',
      locatorPlural: /[,–—-]/.test(bareMatch[1]),
      suffix: (bareMatch[2] || '').trim(),
    };
  }

  return { locator: '', label: 'page', locatorPlural: false, suffix: rest };
}

function parseClusterSegment(segment) {
  const s = String(segment || '').trim();
  if (!s) return null;

  const m = BRACKET_KEY_RE.exec(s);
  if (!m) return null;

  const prefix = m[1].trim();
  const suppressAuthor = m[2] === '-';
  const key = (m[3] || m[4] || '').trim();
  if (!key) return null;

  const afterKey = m[5] || '';
  const { locator, label, locatorPlural, suffix } = parseLocatorAndSuffix(afterKey);

  return {
    key,
    prefix,
    suffix,
    locator,
    label,
    locatorPlural,
    suppressAuthor,
  };
}

/**
 * Returns true if `line` starts a new CommonMark block element that interrupts a lazy continuation
 * (heading, thematic break, blockquote, code fence, footnote definition, or optionally a list item).
 */
function isBlockInterrupter(line, { includeList = false } = {}) {
  const s = String(line || '');
  if (/^\s{0,3}#{1,6}(?:\s|$)/.test(s)) return true;
  if (/^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(s)) return true;
  if (/^\s{0,3}>/.test(s)) return true;
  if (/^\s{0,3}(?:`{3,}|~{3,})/.test(s)) return true;
  if (/^\s{0,3}\[\^[^\s\]]+\]:/.test(s)) return true;
  if (includeList && /^\s{0,3}(?:[-*+]|1[.)])\s+/.test(s)) return true;
  return false;
}

/**
 * Compute sorted, non-overlapping ignored ranges using exact UTF-16 code unit offsets into `markdown`:
 * - Fenced code blocks (``` / ~~~)
 * - 4-space / tab indented code blocks (after start of doc or blank line)
 * - Markdown link reference definitions (`[label]: url`)
 * - HTML comments (`<!-- ... -->`)
 * - Inline code spans (`` `...` ``)
 * - Autolinks (`<https://...>`, `<@user>`, `<a@b.c>`) and bare URLs (`https?://...`)
 */
function findIgnoredRanges(markdown) {
  const ranges = [];
  const len = markdown.length;
  let i = 0;
  let prevLineBlank = true;
  let inListOrFootnote = false;

  while (i < len) {
    const atLineStart = i === 0 || markdown[i - 1] === '\n';

    if (atLineStart) {
      const lineEnd = markdown.indexOf('\n', i);
      const nextLineStart = lineEnd === -1 ? len : lineEnd + 1;
      const lineContentEnd = lineEnd === -1 ? len : (markdown[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd);

      // Check blank line
      let blank = true;
      for (let k = i; k < lineContentEnd; k++) {
        if (markdown[k] !== ' ' && markdown[k] !== '\t') {
          blank = false;
          break;
        }
      }
      if (blank) {
        prevLineBlank = true;
        i = nextLineStart;
        continue;
      }

      const lineStr = markdown.slice(i, lineContentEnd);

      // 1. 4-space / tab indented code block — ONLY when preceded by a blank line or start of doc
      //    AND NOT continuing a list item or footnote definition!
      if (prevLineBlank && !inListOrFootnote && (markdown[i] === '\t' || markdown.startsWith('    ', i))) {
        let blockEnd = nextLineStart;
        let scan = nextLineStart;
        while (scan < len) {
          const le = markdown.indexOf('\n', scan);
          const nls = le === -1 ? len : le + 1;
          const lce = le === -1 ? len : (markdown[le - 1] === '\r' ? le - 1 : le);
          let isEmpty = true;
          for (let k = scan; k < lce; k++) {
            if (markdown[k] !== ' ' && markdown[k] !== '\t') {
              isEmpty = false;
              break;
            }
          }
          if (isEmpty) {
            scan = nls;
            continue;
          }
          if (markdown[scan] === '\t' || markdown.startsWith('    ', scan)) {
            blockEnd = nls;
            scan = nls;
          } else {
            break;
          }
        }
        ranges.push([i, blockEnd]);
        prevLineBlank = false;
        inListOrFootnote = false;
        i = blockEnd;
        continue;
      }

      // Track whether current line belongs to a list item or footnote definition.
      // Lazy wrapped continuations (!prevLineBlank) stay in list/footnote ONLY if the line
      // does not start a new block element (heading, thematic break, blockquote, fence).
      const isListStart = /^\s{0,3}(?:[-*+]|\d+[.)])\s+/.test(lineStr);
      const isFootnoteStart = /^\s{0,3}\[\^[^\s\]]+\]:/.test(lineStr);
      if (isListStart || isFootnoteStart) {
        inListOrFootnote = true;
      } else if (
        inListOrFootnote &&
        (markdown[i] === '\t' || markdown.startsWith('  ', i))
      ) {
        inListOrFootnote = true;
      } else if (inListOrFootnote && !prevLineBlank && !isBlockInterrupter(lineStr)) {
        inListOrFootnote = true;
      } else {
        inListOrFootnote = false;
      }

      // 2. Fenced code block (``` or ~~~)
      //    Outside a list/footnote, CommonMark allows at most 3 leading spaces (never a tab).
      //    Inside a list/footnote, indented fences are allowed and end if an unindented line ends the item.
      let j = i;
      let spaces = 0;
      if (inListOrFootnote) {
        while (j < lineContentEnd && (markdown[j] === ' ' || markdown[j] === '\t') && spaces < 16) {
          j += 1;
          spaces += 1;
        }
      } else {
        while (j < lineContentEnd && markdown[j] === ' ' && spaces < 3) {
          j += 1;
          spaces += 1;
        }
      }
      const isValidFenceStart =
        j + 2 < lineContentEnd &&
        (markdown[j] === '`' || markdown[j] === '~') &&
        (inListOrFootnote || spaces <= 3);

      if (isValidFenceStart) {
        const fenceChar = markdown[j];
        const fenceIndent = j - i;
        let fenceLen = 0;
        while (j + fenceLen < lineContentEnd && markdown[j + fenceLen] === fenceChar) fenceLen += 1;
        if (fenceLen >= 3) {
          let scan = nextLineStart;
          let closedEnd = len;
          while (scan < len) {
            const le = markdown.indexOf('\n', scan);
            const nls = le === -1 ? len : le + 1;
            const lce = le === -1 ? len : (markdown[le - 1] === '\r' ? le - 1 : le);
            // If this fence was indented inside a list item/footnote, a non-blank unindented line ends the container & fence!
            if (inListOrFootnote && fenceIndent >= 2) {
              let isBlank = true;
              for (let m = scan; m < lce; m++) {
                if (markdown[m] !== ' ' && markdown[m] !== '\t') {
                  isBlank = false;
                  break;
                }
              }
              if (!isBlank && markdown[scan] !== ' ' && markdown[scan] !== '\t') {
                closedEnd = scan;
                break;
              }
            }
            let k = scan;
            let sp = 0;
            const maxClose = inListOrFootnote ? 16 : 3;
            while (k < lce && (inListOrFootnote ? (markdown[k] === ' ' || markdown[k] === '\t') : markdown[k] === ' ') && sp < maxClose) {
              k += 1;
              sp += 1;
            }
            let closeLen = 0;
            while (k + closeLen < lce && markdown[k + closeLen] === fenceChar) closeLen += 1;
            let trailingWs = true;
            for (let m = k + closeLen; m < lce; m++) {
              if (markdown[m] !== ' ' && markdown[m] !== '\t') {
                trailingWs = false;
                break;
              }
            }
            if (closeLen >= fenceLen && trailingWs) {
              closedEnd = nls;
              break;
            }
            scan = nls;
          }
          ranges.push([i, closedEnd]);
          prevLineBlank = false;
          i = closedEnd;
          continue;
        }
      }

      // 3. CommonMark link reference definition: [label]: <dest> or [label]: single-token-dest [optional title]
      //    Never matches prose like `[@a, 3]: this is where the argument starts.`
      if (markdown[j] === '[' && markdown[j + 1] !== '^') {
        const closeBracket = markdown.indexOf(']:', j + 1);
        if (closeBracket !== -1 && closeBracket < lineContentEnd) {
          const afterColon = markdown.slice(closeBracket + 2, lineContentEnd).trim();
          const isCommonMarkLinkDef = /^(?:<[^>\r\n]+>|[^\s<>]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?$/.test(afterColon);
          if (afterColon && isCommonMarkLinkDef) {
            ranges.push([i, nextLineStart]);
            prevLineBlank = false;
            inListOrFootnote = false;
            i = nextLineStart;
            continue;
          }
        }
      }

      prevLineBlank = false;
    }

    const ch = markdown[i];

    // 4. HTML comment <!-- ... -->
    if (ch === '<' && markdown.startsWith('<!--', i)) {
      const end = markdown.indexOf('-->', i + 4);
      const endOffset = end === -1 ? len : end + 3;
      ranges.push([i, endOffset]);
      i = endOffset;
      continue;
    }

    // 5. Autolink / angle-bracketed token containing @ or :// (e.g. <@pl>, <https://x.com/@pl>, <user@host>)
    if (ch === '<') {
      const gt = markdown.indexOf('>', i + 1);
      if (gt !== -1 && gt - i < 2048) {
        const inner = markdown.slice(i + 1, gt);
        if (!/[\s<>]/.test(inner) && (inner.includes('@') || inner.includes('://'))) {
          ranges.push([i, gt + 1]);
          i = gt + 1;
          continue;
        }
      }
    }

    // 6. Bare URLs: http://... or https://...
    if ((ch === 'h' || ch === 'H') && (markdown.startsWith('http://', i) || markdown.startsWith('https://', i))) {
      let end = i + 7;
      while (end < len && !/[\s<>"'\])]/.test(markdown[end])) end += 1;
      ranges.push([i, end]);
      i = end;
      continue;
    }

    // 7. Inline code span (`...`, ``...``)
    if (ch === '`') {
      let tickLen = 0;
      while (i + tickLen < len && markdown[i + tickLen] === '`') tickLen += 1;
      const closeDelim = '`'.repeat(tickLen);
      let searchFrom = i + tickLen;
      let found = -1;
      while (searchFrom < len) {
        const idx = markdown.indexOf(closeDelim, searchFrom);
        if (idx === -1) break;
        const beforeOk = idx === i + tickLen || markdown[idx - 1] !== '`';
        const afterOk = idx + tickLen >= len || markdown[idx + tickLen] !== '`';
        if (beforeOk && afterOk) {
          found = idx + tickLen;
          break;
        }
        searchFrom = idx + 1;
      }
      if (found !== -1) {
        ranges.push([i, found]);
        i = found;
        continue;
      }
      i += tickLen;
      continue;
    }

    i += 1;
  }

  return ranges;
}

/**
 * Find existing Markdown footnote definitions (`[^label]: ...`, including indented multi-paragraph
 * continuations), existing labels, and first body reference offset for each label so citations inside
 * user footnotes are processed in reading order rather than definition order.
 */
function scanUserFootnotes(markdown) {
  const existingLabels = new Set();
  const defRanges = []; // { label, start, end }
  const firstRefOffset = new Map();
  const len = markdown.length;

  // Footnote definition blocks: `[^label]: ...` plus indented continuations (even after blank lines)
  let pos = 0;
  while (pos < len) {
    const lineEnd = markdown.indexOf('\n', pos);
    const nextPos = lineEnd === -1 ? len : lineEnd + 1;
    const line = markdown.slice(pos, lineEnd === -1 ? len : lineEnd);
    const defMatch = /^\s{0,3}\[\^([^\s\]]+)\]:/.exec(line);
    if (defMatch) {
      const label = defMatch[1];
      existingLabels.add(label);
      let endPos = nextPos;
      let scan = nextPos;
      while (scan < len) {
        const le = markdown.indexOf('\n', scan);
        const np = le === -1 ? len : le + 1;
        const nextLine = markdown.slice(scan, le === -1 ? len : le);
        if (/^\s*$/.test(nextLine)) {
          // Look ahead past blank lines to see if indented continuation follows
          let peek = np;
          while (peek < len) {
            const ple = markdown.indexOf('\n', peek);
            const pnp = ple === -1 ? len : ple + 1;
            const pLine = markdown.slice(peek, ple === -1 ? len : ple);
            if (/^\s*$/.test(pLine)) {
              peek = pnp;
              continue;
            }
            if (/^(?: {2,}|\t)/.test(pLine)) {
              endPos = pnp;
              scan = pnp;
            } else {
              scan = len;
            }
            break;
          }
          if (peek >= len) break;
          continue;
        }
        if (/^(?: {2,}|\t)/.test(nextLine)) {
          endPos = np;
          scan = np;
        } else if (!isBlockInterrupter(nextLine, { includeList: true })) {
          // CommonMark lazy wrapped continuation line directly following footnote text
          // (stops at headings, thematic breaks, blockquotes, code fences, list items, and new footnotes)
          endPos = np;
          scan = np;
        } else {
          break;
        }
      }
      defRanges.push({ label, start: pos, end: endPos });
      pos = endPos;
      continue;
    }
    pos = nextPos;
  }

  // Find all [^label] references outside definition headers
  const refRe = /\[\^([^\s\]\r\n]+)\]/g;
  let m;
  while ((m = refRe.exec(markdown)) !== null) {
    const label = m[1];
    existingLabels.add(label);
    const afterChar = markdown[m.index + m[0].length];
    if (afterChar !== ':' && !firstRefOffset.has(label)) {
      firstRefOffset.set(label, m.index);
    }
  }

  return { existingLabels, defRanges, firstRefOffset };
}

function findContainingFootnoteDef(offset, defRanges) {
  for (const def of defRanges) {
    if (offset >= def.start && offset < def.end) return def;
  }
  return null;
}

/**
 * Order citation clusters in reading order: citations inside a user Markdown footnote (`[^label]: ...`,
 * including 1–3 space indented definitions and lazy wrapped continuation lines) are evaluated at the
 * position where `[^label]` is first referenced in the body text.
 */
export function orderClustersInReadingOrder(markdown, clusters) {
  const text = String(markdown ?? '');
  const list = Array.isArray(clusters) ? clusters : [];
  const { existingLabels, defRanges, firstRefOffset } = scanUserFootnotes(text);
  const ordered = list.map((cluster) => {
    const fnDef = findContainingFootnoteDef(cluster.start, defRanges);
    const refPos = fnDef && firstRefOffset.has(fnDef.label) ? firstRefOffset.get(fnDef.label) : cluster.start;
    const subOrder = fnDef ? (cluster.start - fnDef.start) : 0;
    return { cluster, fnDef, inFootnote: Boolean(fnDef), readingPos: refPos, subOrder };
  });
  ordered.sort((a, b) => a.readingPos - b.readingPos || a.subOrder - b.subOrder || a.cluster.start - b.cluster.start);
  return { existingLabels, defRanges, firstRefOffset, ordered };
}

/**
 * Parse all Pandoc-compatible citations in `markdown`.
 * Returns exact UTF-16 `start` and `end` offsets into the unmodified `markdown` string.
 */
export function parseCitations(markdown, { knownKeys = null } = {}) {
  const text = String(markdown ?? '');
  const len = text.length;
  const ignored = findIgnoredRanges(text);
  const results = [];

  let ignIdx = 0;
  function skipIgnored(pos) {
    while (ignIdx < ignored.length && ignored[ignIdx][1] <= pos) ignIdx += 1;
    if (ignIdx < ignored.length && pos >= ignored[ignIdx][0] && pos < ignored[ignIdx][1]) {
      return ignored[ignIdx][1];
    }
    return pos;
  }

  let i = 0;
  while (i < len) {
    const nextPos = skipIgnored(i);
    if (nextPos !== i) {
      i = nextPos;
      continue;
    }

    const ch = text[i];

    if (ch === '\\' && i + 1 < len) {
      i += 2;
      continue;
    }

    // 1. Bracketed citation cluster: [@key, ...]
    if (ch === '[') {
      let close = -1;
      let j = i + 1;
      let braceDepth = 0;
      while (j < len) {
        const c = text[j];
        if (c === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (c === '{') braceDepth += 1;
        else if (c === '}') braceDepth = Math.max(0, braceDepth - 1);
        else if (c === ']' && braceDepth === 0) {
          close = j;
          break;
        } else if (c === '[' && braceDepth === 0) {
          break;
        } else if (c === '\n' && text[j + 1] === '\n') {
          break;
        }
        j += 1;
      }

      if (close !== -1) {
        if (text[close + 1] === '(') {
          const parenClose = text.indexOf(')', close + 2);
          const nextNl = text.indexOf('\n', close + 2);
          i = (parenClose !== -1 && (nextNl === -1 || parenClose < nextNl))
            ? parenClose + 1
            : close + 1;
          continue;
        }
        const inner = text.slice(i + 1, close);
        if (inner.includes('@')) {
          const segments = inner.split(';');
          const parsedItems = [];
          let valid = segments.length > 0;
          for (const seg of segments) {
            const item = parseClusterSegment(seg);
            if (!item) {
              valid = false;
              break;
            }
            parsedItems.push(item);
          }
          if (valid && parsedItems.length) {
            results.push({
              index: results.length,
              start: i,
              end: close + 1,
              raw: text.slice(i, close + 1),
              inText: false,
              items: parsedItems,
            });
            i = close + 1;
            continue;
          }
        }
      }
    }

    // 2. Narrative / in-text citation: @key or @key [274b]
    if (ch === '@' && knownKeys && knownKeys.size > 0) {
      const prev = i > 0 ? text[i - 1] : '';
      const validBefore = !prev || !/[\p{L}\p{M}\p{N}_.<:/-]/u.test(prev);
      if (validBefore) {
        const windowStr = text.slice(i, Math.min(len, i + 160));
        const keyMatch = NARRATIVE_KEY_RE.exec(windowStr);
        if (keyMatch) {
          let key = keyMatch[1];
          while (key.length > 1 && /[.:,;!?]$/.test(key) && !knownKeys.has(key)) {
            key = key.slice(0, -1);
          }
          if (!AGENT_HANDLES.has(key.toLowerCase()) && knownKeys.has(key)) {
            let endPos = i + 1 + key.length;
            let locator = '';
            let label = 'page';
            let locatorPlural = false;
            let suffix = '';

            const afterSlice = text.slice(endPos, Math.min(len, endPos + 160));
            const locBracket = /^(\s*)\[([^\[\]\n]+)\]/.exec(afterSlice);
            if (locBracket && afterSlice[locBracket[0].length] !== '(') {
              const parsedLoc = parseLocatorAndSuffix(locBracket[2]);
              locator = parsedLoc.locator;
              label = parsedLoc.label;
              locatorPlural = parsedLoc.locatorPlural;
              suffix = parsedLoc.suffix;
              endPos += locBracket[0].length;
            }

            results.push({
              index: results.length,
              start: i,
              end: endPos,
              raw: text.slice(i, endPos),
              inText: true,
              items: [
                {
                  key,
                  prefix: '',
                  suffix,
                  locator,
                  label,
                  locatorPlural,
                  suppressAuthor: false,
                },
              ],
            });
            i = endPos;
            continue;
          }
        }
      }
    }

    i += 1;
  }

  return results;
}

/**
 * Render all citations and bibliography for a Markdown text string synchronously.
 * Preserves exact UTF-16 `start`/`end` offsets into `markdown`.
 */
export function renderManuscriptCitationsSync(
  markdown,
  {
    sources = new Map(),
    styleId = 'chicago-note-bibliography',
    styleXml,
    localeXml = null,
    firstNote = 1,
    priorClusters = [],
    allManuscriptCitedIds = null,
  } = {}
) {
  const t0 = performance.now();
  const text = String(markdown ?? '');
  const startNote = Number.isInteger(Number(firstNote)) && Number(firstNote) >= 1 ? Number(firstNote) : 1;

  const sourceMap = new Map();
  const rawEntries = sources instanceof Map
    ? [...sources.entries()]
    : (Array.isArray(sources) ? sources : Object.values(sources || {})).filter(Boolean).map((s) => [s.id, s]);
  for (const [k, s] of rawEntries) {
    if (!s || typeof s !== 'object') continue;
    const cid = s.id || k;
    sourceMap.set(k, s);
    sourceMap.set(cid, s);
    if (typeof s['citation-key'] === 'string' && s['citation-key'].trim() && !sourceMap.has(s['citation-key'].trim())) {
      sourceMap.set(s['citation-key'].trim(), s);
    }
  }

  const knownKeys = new Set(sourceMap.keys());
  const parsedClusters = parseCitations(text, { knownKeys });

  // Resolve all cited items to canonical source.id so citation-key aliases never duplicate works
  const citedIds = new Set();
  const chapterCitedIds = [];
  const chapterCitedSet = new Set();

  if (allManuscriptCitedIds) {
    for (const k of allManuscriptCitedIds) {
      const s = sourceMap.get(k);
      if (s) citedIds.add(s.id);
    }
  }
  for (const pc of priorClusters) {
    for (const it of pc.items || []) {
      const s = sourceMap.get(it.key);
      if (s) citedIds.add(s.id);
    }
  }
  for (const cluster of parsedClusters) {
    for (const it of cluster.items) {
      const s = sourceMap.get(it.key);
      if (s) {
        citedIds.add(s.id);
        if (!chapterCitedSet.has(s.id)) {
          chapterCitedSet.add(s.id);
          chapterCitedIds.push(s.id);
        }
      }
    }
  }

  const processor = createCslProcessor({
    styleXml,
    styleId,
    sources: sourceMap,
    localeXml,
    citedIds,
  });

  // Replay prior chapter citation history so subsequent / ibid / first-reference-note-number state carries across chapters
  let priorNoteNum = 1;
  for (const pc of priorClusters) {
    const nNum = pc.inFootnote ? null : priorNoteNum++;
    processor.recordClusterHistory(pc.items || [], { noteNumber: nNum });
  }

  const isNoteStyle = processor.style.isNoteStyle;
  const missingSet = new Set();
  const { existingLabels, ordered: clustersWithReadingOrder } = orderClustersInReadingOrder(text, parsedClusters);
  const useCitePrefix = existingLabels.size > 0;

  const renderedByIndex = new Array(parsedClusters.length);
  const notes = [];
  const generatedNoteDefs = [];
  let noteCounter = startNote;

  for (const { cluster, fnDef } of clustersWithReadingOrder) {
    const itemsWithStatus = cluster.items.map((it) => {
      const src = sourceMap.get(it.key);
      const missing = !src;
      if (missing) missingSet.add(it.key);
      return { ...it, sourceId: src ? src.id : null, missing };
    });

    const inUserFootnote = Boolean(fnDef);
    const assignedNoteNumber = isNoteStyle && !inUserFootnote ? noteCounter : null;
    const formatted = processor.formatCitationCluster(itemsWithStatus, {
      inText: cluster.inText,
      noteNumber: assignedNoteNumber,
    });

    if (isNoteStyle) {
      if (inUserFootnote) {
        renderedByIndex[cluster.index] = {
          index: cluster.index,
          start: cluster.start,
          end: cluster.end,
          raw: cluster.raw,
          inText: cluster.inText,
          inFootnote: true,
          items: itemsWithStatus,
          label: formatted.text,
          text: formatted.text,
          html: formatted.html,
          runs: formatted.runs,
          noteNumber: null,
          noteText: formatted.text,
          noteHtml: formatted.html,
          noteRuns: formatted.runs,
        };
      } else {
        const noteNumber = noteCounter++;
        notes.push({
          number: noteNumber,
          text: formatted.text,
          html: formatted.html,
          runs: formatted.runs,
          citationIndex: cluster.index,
        });

        let fnLabel = useCitePrefix ? `cite-${noteNumber}` : String(noteNumber);
        while (existingLabels.has(fnLabel)) {
          fnLabel = `cite-${fnLabel}`;
        }
        existingLabels.add(fnLabel);
        generatedNoteDefs.push({ label: fnLabel, text: formatted.text, number: noteNumber });

        const inlineMarker = cluster.inText && itemsWithStatus.length === 1 && !itemsWithStatus[0].missing
          ? `${formatInlineAuthorForNote(sourceMap.get(itemsWithStatus[0].key))}${toSuperscript(noteNumber)}`
          : String(noteNumber);

        renderedByIndex[cluster.index] = {
          index: cluster.index,
          start: cluster.start,
          end: cluster.end,
          raw: cluster.raw,
          inText: cluster.inText,
          inFootnote: false,
          footnoteLabel: fnLabel,
          items: itemsWithStatus,
          label: inlineMarker,
          text: formatted.text,
          html: formatted.html,
          runs: formatted.runs,
          noteNumber,
          noteText: formatted.text,
          noteHtml: formatted.html,
          noteRuns: formatted.runs,
        };
      }
    } else {
      renderedByIndex[cluster.index] = {
        index: cluster.index,
        start: cluster.start,
        end: cluster.end,
        raw: cluster.raw,
        inText: cluster.inText,
        inFootnote: inUserFootnote,
        items: itemsWithStatus,
        label: formatted.text,
        text: formatted.text,
        html: formatted.html,
        runs: formatted.runs,
        noteNumber: null,
        noteText: null,
        noteHtml: null,
        noteRuns: null,
      };
    }
  }

  const renderedCitations = renderedByIndex;
  const bibliography = processor.formatBibliography(chapterCitedIds);
  const manuscriptBibliography = (priorClusters.length || allManuscriptCitedIds?.size)
    ? processor.formatBibliography([...citedIds])
    : bibliography;

  // Build renderedMarkdown (preserving user text verbatim, splicing citations)
  // and safely escaped renderedHtml (escaping all non-citation user text so raw HTML cannot execute)
  const mdParts = [];
  const htmlParts = [];
  let cursor = 0;

  for (const c of renderedCitations) {
    const plainChunk = text.slice(cursor, c.start);
    mdParts.push(plainChunk);
    htmlParts.push(escapeHtmlInline(plainChunk));

    if (isNoteStyle) {
      if (c.inFootnote) {
        // Avoid double period when an inline footnote citation ending in "." sits directly before "."
        const followedByPeriod = text[c.end] === '.';
        const inlineText = followedByPeriod && c.text.endsWith('.') ? c.text.slice(0, -1) : c.text;
        const inlineHtml = followedByPeriod && c.html.endsWith('.') ? c.html.slice(0, -1) : c.html;
        mdParts.push(inlineText);
        htmlParts.push(`<span class="ax-cite">${inlineHtml}</span>`);
      } else {
        const authorPrefix = c.inText ? c.label.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/, '') : '';
        mdParts.push(`${authorPrefix}[^${c.footnoteLabel}]`);
        htmlParts.push(
          `${escapeHtmlInline(authorPrefix)}<sup class="ax-cite-note" data-note="${c.noteNumber}">${c.noteNumber}</sup>`
        );
      }
    } else {
      mdParts.push(c.text);
      htmlParts.push(`<span class="ax-cite">${c.html}</span>`);
    }
    cursor = c.end;
  }

  const tail = text.slice(cursor);
  mdParts.push(tail);
  htmlParts.push(escapeHtmlInline(tail));

  let renderedMarkdown = mdParts.join('');
  if (generatedNoteDefs.length) {
    const defBlock = generatedNoteDefs.map((d) => `[^${d.label}]: ${d.text}`).join('\n');
    const sep = renderedMarkdown.endsWith('\n') ? '\n' : '\n\n';
    renderedMarkdown += sep + defBlock + '\n';
  }

  const renderedHtml = htmlParts.join('');

  return {
    style: processor.style,
    firstNote: startNote,
    nextNote: noteCounter,
    citations: renderedCitations,
    notes,
    bibliography,
    manuscriptBibliography,
    missing: [...missingSet],
    renderedMarkdown,
    renderedHtml,
    ms: Number((performance.now() - t0).toFixed(2)),
  };
}

function formatInlineAuthorForNote(source) {
  const person = source?.author?.[0] || source?.editor?.[0];
  if (!person) return source?.title || source?.id || '';
  if (person.literal) return person.literal;
  return [person['non-dropping-particle'], person.family].filter(Boolean).join(' ') || person.given || '';
}

const SUP_DIGITS = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
function toSuperscript(n) {
  return String(n)
    .split('')
    .map((d) => SUP_DIGITS[Number(d)] ?? d)
    .join('');
}

function escapeHtmlInline(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Async helper: loads built-in or custom style XML from archiveDir (when styleXml isn't supplied)
 * and renders manuscript citations.
 */
export async function renderManuscriptCitations(
  markdown,
  {
    sources = new Map(),
    styleId = 'chicago-note-bibliography',
    styleXml = null,
    localeXml = null,
    firstNote = 1,
    priorClusters = [],
    allManuscriptCitedIds = null,
    archiveDir = null,
  } = {}
) {
  let xml = styleXml;
  let resolvedId = styleId;
  if (!xml) {
    const loaded = await getStyleXml(archiveDir, styleId);
    xml = loaded.xml;
    resolvedId = loaded.id;
  }
  return renderManuscriptCitationsSync(markdown, {
    sources,
    styleId: resolvedId,
    styleXml: xml,
    localeXml,
    firstNote,
    priorClusters,
    allManuscriptCitedIds,
  });
}

async function readJsonBomSafe(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

async function loadArchiveSourcesMap(archiveDir) {
  const map = new Map();
  const dirs = [
    safeResolve(archiveDir, 'sources'),
    safeResolve(archiveDir, 'scholar', 'sources'),
  ];
  for (const dir of dirs) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of entries) {
      if (!d.isFile() || !d.name.toLowerCase().endsWith('.json')) continue;
      try {
        const data = await readJsonBomSafe(safeResolve(dir, d.name));
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          const id = data.id || path.basename(d.name, '.json');
          const record = { ...data, id };
          map.set(id, record);
          if (typeof data['citation-key'] === 'string' && data['citation-key'].trim() && !map.has(data['citation-key'].trim())) {
            map.set(data['citation-key'].trim(), record);
          }
        }
      } catch {
        // Ignore malformed source JSON files
      }
    }
  }
  return map;
}

/**
 * Collect citation clusters and note count from all chapters preceding `chapterId` in a manuscript
 * so note numbers, subsequent/ibid position state, and manuscriptBibliography carry cleanly across chapters.
 */
export async function collectPriorChapterState(archiveDir, manuscriptId, chapterId, knownKeys) {
  if (!archiveDir || !manuscriptId || !chapterId) {
    return { firstNote: 1, priorClusters: [], allManuscriptCitedIds: null };
  }
  const msDir = safeResolve(archiveDir, 'manuscripts', manuscriptId);
  const meta = await readJsonIfExists(safeResolve(msDir, 'manuscript.json'), null);
  if (!meta || !Array.isArray(meta.chapters)) {
    return { firstNote: 1, priorClusters: [], allManuscriptCitedIds: null };
  }

  const sorted = [...meta.chapters].sort((a, b) => (Number(a.n) || 0) - (Number(b.n) || 0));
  const chStr = String(chapterId).trim();
  const targetIdx = sorted.findIndex((ch) => {
    if (ch.id === chStr) return true;
    if (ch.n != null && (String(ch.n) === chStr || String(ch.n).padStart(2, '0') === chStr)) return true;
    return false;
  });

  // Collect all cited keys across the entire manuscript so year-suffix disambiguation stays consistent across chapters.
  const allManuscriptCitedIds = new Set();
  let noteOffset = 1;
  const priorClusters = [];

  for (let idx = 0; idx < sorted.length; idx++) {
    const ch = sorted[idx];
    if (!ch.file) continue;
    try {
      const md = await fs.readFile(safeResolve(msDir, ch.file), 'utf8');
      const cites = parseCitations(md, { knownKeys });
      const { defRanges, firstRefOffset } = scanUserFootnotes(md);

      for (const c of cites) {
        for (const it of c.items) allManuscriptCitedIds.add(it.key);
      }

      if (targetIdx !== -1 && idx < targetIdx) {
        const { ordered } = orderClustersInReadingOrder(md, cites);
        for (const { cluster, inFootnote } of ordered) {
          priorClusters.push({ ...cluster, inFootnote });
          if (!inFootnote) noteOffset += 1;
        }
      }
    } catch {
      // Skip unreadable chapter
    }
  }

  if (targetIdx === -1) {
    return { firstNote: 1, priorClusters: [], allManuscriptCitedIds };
  }
  return { firstNote: noteOffset, priorClusters, allManuscriptCitedIds };
}

export async function renderManuscriptCitationsForArchive(
  archiveDir,
  {
    markdown,
    styleId = 'chicago-note-bibliography',
    manuscriptId = null,
    chapterId = null,
    firstNote = null,
  } = {}
) {
  const sources = await loadArchiveSourcesMap(archiveDir);
  const knownKeys = new Set(sources.keys());
  let resolvedFirstNote = firstNote;
  let priorClusters = [];
  let allManuscriptCitedIds = null;

  if (manuscriptId && chapterId) {
    const prior = await collectPriorChapterState(archiveDir, manuscriptId, chapterId, knownKeys);
    priorClusters = prior.priorClusters;
    allManuscriptCitedIds = prior.allManuscriptCitedIds;
    if (resolvedFirstNote == null) {
      resolvedFirstNote = prior.firstNote;
    }
  }

  return renderManuscriptCitations(markdown, {
    sources,
    styleId,
    firstNote: resolvedFirstNote ?? 1,
    priorClusters,
    allManuscriptCitedIds,
    archiveDir,
  });
}
