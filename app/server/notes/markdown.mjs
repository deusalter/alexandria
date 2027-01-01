/**
 * Lossless Markdown & Obsidian-flavor parser, metadata extractor, and surgical
 * link rewriter.
 *
 * Design invariant:
 * - Never alters or re-serializes user content.
 * - Any edit or link rewrite operates strictly on exact character spans outside
 *   fenced/inline code, preserving line endings, front matter, unknown YAML,
 *   callouts, footnotes, tables, comments, custom plugin blocks, and trailing bytes.
 */

import { itemsOf, wholeLists } from '../../ui/js/mind/html.js';
import { wordCount } from '../fs-atomic.mjs';

const KNOWN_CODE_LANGS = new Set([
  '', 'text', 'txt', 'plain', 'markdown', 'md',
  'js', 'javascript', 'mjs', 'cjs', 'ts', 'typescript', 'jsx', 'tsx',
  'json', 'jsonc', 'yaml', 'yml', 'toml', 'xml', 'html', 'css', 'scss', 'less', 'svg',
  'sh', 'bash', 'zsh', 'shell', 'powershell', 'ps1', 'bat', 'cmd',
  'py', 'python', 'rb', 'ruby', 'go', 'rust', 'rs', 'c', 'h', 'cpp', 'cxx', 'hpp', 'cs', 'java', 'kt', 'swift', 'php', 'r', 'lua', 'perl', 'scala', 'elixir', 'erlang', 'haskell', 'ocaml', 'zig', 'nim', 'julia',
  'sql', 'graphql', 'gql', 'regex', 'diff', 'patch', 'ini', 'conf', 'dockerfile', 'docker', 'makefile', 'cmake', 'nix', 'tex', 'latex', 'bibtex', 'csv', 'tsv', 'http',
  'mermaid', 'math', 'katex',
]);

const PLUGIN_CODE_LANGS = new Set([
  'dataview', 'dataviewjs', 'tasks', 'query', 'templater', 'ad-note', 'ad-info',
  'ad-tip', 'ad-warning', 'ad-danger', 'ad-example', 'ad-quote', 'ad-abstract',
  'tracker', 'charts', 'chart', 'leaflet', 'kanban', 'button', 'meta-bind',
  'excalidraw', 'calendar', 'timeline', 'gantt', 'abc', 'lilypond',
]);

const EXTERNAL_SCHEME_RE = /^(?:[a-z][a-z0-9+.-]*:)/i;

/**
 * Compute sorted line-start offsets for fast offset -> 1-based line mapping.
 */
function buildLineOffsets(text) {
  const offsets = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      offsets.push(i + 1);
    }
  }
  return offsets;
}

function offsetToLine(lineOffsets, offset) {
  let lo = 0;
  let hi = lineOffsets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (lineOffsets[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return hi + 1; // 1-based
}

function lineSlice(text, lineOffsets, lineNum) {
  const idx = lineNum - 1;
  if (idx < 0 || idx >= lineOffsets.length) return '';
  const start = lineOffsets[idx];
  const end = idx + 1 < lineOffsets.length ? lineOffsets[idx + 1] : text.length;
  return text.slice(start, end).replace(/\r?\n$/, '');
}

const isStandaloneBlockId = (s) => /^(?:(?:>[ \t]*)*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)?)?\^[A-Za-z0-9_-]+$/.test(s);
function stripTrailingBlockId(s) {
  let i = s.length - 1;
  while (i >= 0) {
    const c = s.charCodeAt(i);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 45 || c === 95) i--;
    else break;
  }
  if (i === s.length - 1 || i < 0 || s.charCodeAt(i) !== 94) return s; // '^'
  if (i === 0) return '';
  const prev = s.charCodeAt(i - 1);
  if (prev !== 32 && prev !== 9) return s; // ' ' or '\t'
  return s.slice(0, i).trimEnd();
}

/**
 * Extract the first `maxChars` characters of prose after front matter and headings,
 * preserving the person's exact words without re-formatting.
 */
export function extractOpening(content, bodyOffset = 0, maxChars = 140) {
  const text = String(content || '').slice(bodyOffset);
  const lines = text.split(/\r?\n/);
  // What says nothing by itself: a row of a table, a task still empty, a picture alone on its line, the text of a footnote.
  const wordless = (s) => /^\|/.test(s) || /^(?:[-*+]|\d+[.)])(?:[ \t]+\[[^\]]\])?$/.test(s) || /^(?:!\[\[[^\]]*\.(?:png|jpe?g|gif|webp|avif|svg|bmp)(?:\|[^\]]*)?\]\]\s*|!\[[^\]]*\]\([^)]*\)\s*)+$/i.test(s) || /^\[\^[^\]\s]+\]:/.test(s);
  // A way through the days or the notes, << [[2026-12-24]] | [[2026-12-26]] >>, is no beginning either.
  const wayOn = (s) => { const rest = s.replace(/\[\[[^\]]*\]\]|\[[^\]]*\]\([^)]*\)/g, ''); return rest !== s && /[<>«»‹›←→⟵⟶◀▶⬅➡|]/u.test(rest) && !/[\p{L}\p{N}]/u.test(rest); };
  const uncommented = (s) => (s.includes('`') ? s : s.replace(/ ?%%.*?%%/g, ''));
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (inFence) {
      if (new RegExp(`^${fenceChar}{${fenceLen},}[ \\t]*$`).test(trimmed)) {
        inFence = false;
      }
      continue;
    }

    const fenceOpen = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceOpen) {
      inFence = true;
      fenceChar = fenceOpen[1][0];
      fenceLen = fenceOpen[1].length;
      continue;
    }

    // Skip ATX headings, thematic breaks, Setext heading lines, and standalone block IDs
    if (/^#{1,6}(?:[ \t]+|$)/.test(trimmed)) continue;
    if (/^(?:\*(?:[ \t]*\*){2,}|-(?:[ \t]*-){2,}|_(?:[ \t]*_){2,})[ \t]*$/.test(trimmed)) continue;
    if (i + 1 < lines.length && /^[ \t]{0,3}(?:={3,}|-{3,})[ \t]*$/.test(lines[i + 1].trim())) {
      i++;
      continue;
    }
    if (isStandaloneBlockId(trimmed)) continue;
    if (/^\[\^[^\]\s]+\]:/.test(trimmed)) {
      // the text of a footnote goes on in the lines below it, and in those set in after an empty one
      while (i + 1 < lines.length && (lines[i + 1].trim() ? !/^#{1,6}[ \t]|^(?:`{3}|~{3})|^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(lines[i + 1]) : /^(?: {4}|\t)[ \t]*\S/.test(lines[i + 2] || ''))) i++;
      continue;
    }
    if (wordless(trimmed) || wayOn(trimmed)) continue;
    if (/^(?:>[ \t]*)+(?:\[![\w-]+\][+-]?)?$/.test(trimmed)) continue; // a quotation, or a box, that has not begun to say anything
    // A comment is not read on the page: %% … %%, on one line or over several.
    if (trimmed.startsWith('%%')) {
      const ends = trimmed.indexOf('%%', 2);
      const last = ends < 0 ? lines.findIndex((l, k) => k > i && l.includes('%%')) : i;
      if (last >= 0) {
        lines[last] = last === i ? trimmed.slice(ends + 2) : lines[last].slice(lines[last].indexOf('%%') + 2); // what stands after it is read
        i = last - 1;
        continue;
      }
    }
    const first = uncommented(stripTrailingBlockId(trimmed));
    if (!first) continue;

    const collected = [first];
    let totalLen = first.length;
    for (let j = i + 1; j < lines.length && totalLen < maxChars; j++) {
      const nextRaw = lines[j].trim();
      if (!nextRaw) break;
      if (/^#{1,6}(?:[ \t]+|$)/.test(nextRaw)) break;
      if (/^(`{3,}|~{3,})/.test(nextRaw)) break;
      if (isStandaloneBlockId(nextRaw) || wordless(nextRaw)) break;
      const next = uncommented(stripTrailingBlockId(nextRaw));
      if (!next) break;
      collected.push(next);
      totalLen += 1 + next.length;
    }
    const joined = collected.join('\n'); // a dash that begins a line is a mark, one between two words is theirs
    return joined.length <= maxChars ? joined : joined.slice(0, maxChars);
  }
  return '';
}

/**
 * Extract the whole sentence (or list item) holding a link at `[start, end)` in `fullText`,
 * returning `{ text, start, end }` where `start`/`end` mark the link inside `text`.
 */
export function extractLinkSentence(fullText, linkStart, linkEnd, lineOffsets) {
  const lineNum = offsetToLine(lineOffsets, linkStart);
  const lineStart = lineOffsets[lineNum - 1];
  const lineEnd = lineNum < lineOffsets.length ? lineOffsets[lineNum] : fullText.length;
  const rawLine = fullText.slice(lineStart, lineEnd).replace(/\r?\n$/, '');
  const relStart = Math.max(0, linkStart - lineStart);
  const relEnd = Math.min(rawLine.length, Math.max(relStart, linkEnd - lineStart));

  // If the line is a list item, task, quote, table row, or heading, return the trimmed line itself
  if (/^[ \t]*(?:[-*+]|\d+[.)]|>|\||#)/.test(rawLine)) {
    const leadTrim = rawLine.length - rawLine.trimStart().length;
    const text = rawLine.trim();
    const s = Math.max(0, Math.min(text.length, relStart - leadTrim));
    const e = Math.max(s, Math.min(text.length, relEnd - leadTrim));
    return { text, start: s, end: e };
  }

  let sentStart = 0;
  for (let i = relStart - 1; i >= 1; i--) {
    const ch = rawLine[i];
    if ((ch === '.' || ch === '!' || ch === '?') && /\s/.test(rawLine[i + 1] || '')) {
      sentStart = i + 1;
      break;
    }
  }
  while (sentStart < relStart && /\s/.test(rawLine[sentStart])) sentStart++;

  let sentEnd = rawLine.length;
  for (let i = relEnd; i < rawLine.length; i++) {
    const ch = rawLine[i];
    if ((ch === '.' || ch === '!' || ch === '?') && (i + 1 === rawLine.length || /\s/.test(rawLine[i + 1]))) {
      sentEnd = i + 1;
      break;
    }
  }
  while (sentEnd > relEnd && /\s/.test(rawLine[sentEnd - 1])) sentEnd--;

  const sentence = rawLine.slice(sentStart, sentEnd);
  return {
    text: sentence,
    start: Math.max(0, relStart - sentStart),
    end: Math.max(0, relEnd - sentStart),
  };
}

function parseYamlScalar(raw) {
  const v = String(raw ?? '').trim();
  if (!v || v === 'null' || v === '~') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^[+-]?\d+(?:\.\d+)?$/.test(v)) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
      (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) {
    const inner = v.slice(1, -1);
    return v.startsWith('"')
      ? inner.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
      : inner.replace(/''/g, "'");
  }
  if (v.startsWith('[') && v.endsWith(']')) {
    return itemsOf(v.slice(1, -1)).map(parseYamlScalar).filter(item => item !== null && item !== '');
  }
  return v;
}

// Some old programs end a line with \r alone, and the page shows a line there. Read as \n it keeps every place in the text.
const asLines = (text) => (/\r(?!\n)/.test(text) ? text.replace(/\r(?!\n)/g, '\n') : text);

/**
 * Parse YAML front matter without ever mutating the original text.
 */
export function parseFrontMatter(text) {
  const src = asLines(String(text || ''));
  // Allow optional UTF-8 BOM at offset 0.
  const bomOffset = src.startsWith('\uFEFF') ? 1 : 0;
  const sub = bomOffset ? src.slice(1) : src;
  // Nothing between its lines (`---\n---`): asked first, or it would go on to the next line across the page.
  const emptyMatch = /^---[ \t]*\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(sub);
    if (emptyMatch) {
      return {
        hasFrontMatter: true,
        raw: emptyMatch[0],
        startOffset: bomOffset,
        endOffset: bomOffset + emptyMatch[0].length,
        data: {},
        bodyOffset: bomOffset + emptyMatch[0].length,
      };
    }
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(sub);
  if (!match) {
    return {
      hasFrontMatter: false,
      raw: '',
      startOffset: 0,
      endOffset: 0,
      data: {},
      bodyOffset: bomOffset,
    };
  }

  const data = {};
  const lines = wholeLists(match[1].split(/\r?\n/));
  let currentListKey = null;
  let nestedKey = null;
  let nestedAt = 0;
  let hangs = null; // how far in an item stands that has a list of its own
  let currentBlockKey = null;
  let currentBlockLines = [];
  let blockIndent = 0;

  const flushBlock = () => {
    if (currentBlockKey !== null) {
      data[currentBlockKey] = currentBlockLines.join('\n').trimEnd();
      currentBlockKey = null;
      currentBlockLines = [];
      blockIndent = 0;
    }
  };

  for (const line of lines) {
    if (currentBlockKey !== null) {
      if (!line.trim()) {
        currentBlockLines.push('');
        continue;
      }
      const indentMatch = /^(\s+)/.exec(line);
      const indent = indentMatch ? indentMatch[1].length : 0;
      if (indent > 0 && (blockIndent === 0 || indent >= blockIndent)) {
        if (blockIndent === 0) blockIndent = indent;
        currentBlockLines.push(line.slice(blockIndent));
        continue;
      }
      flushBlock();
    }

    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const listMatch = /^(\s*)-\s+(.*)$/.exec(line);
    if (listMatch && currentListKey) {
      const deep = listMatch[1].length;
      if (hangs !== null && deep > hangs) continue; // it is that item's, not one of this list
      hangs = /:$/.test(listMatch[2].trim()) ? deep : null;
      const val = parseYamlScalar(listMatch[2]);
      const held = data[currentListKey];
      if (held && !Array.isArray(held) && nestedKey) {
        // A list inside a property inside this one
        if (!Array.isArray(held[nestedKey])) held[nestedKey] = [];
        if (val !== null && val !== '') held[nestedKey].push(val);
        continue;
      }
      if (!Array.isArray(held)) data[currentListKey] = [];
      if (val !== null && val !== '') data[currentListKey].push(val);
      continue;
    }

    const kvMatch = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line) || /^([^\s:#"'[\]{},&*!|>%@`-][^:]*?|"[^"]+"|'[^']+')\s*:(?:\s+(.*))?$/.exec(line); // a name can have spaces and any letters
    if (kvMatch) {
      hangs = null;
      const key = kvMatch[1].replace(/^(["'])(.*)\1$/, '$2');
      const rest = (kvMatch[2] || '').trim();
      if (rest === '' || rest === '|' || rest === '>' || rest === '|-' || rest === '>-') {
        if (rest === '') {
          data[key] = [];
          currentListKey = key;
          nestedKey = null;
        } else {
          currentListKey = null;
          currentBlockKey = key;
          currentBlockLines = [];
          blockIndent = 0;
        }
      } else {
        const value = parseYamlScalar(rest);
        data[key] = key === 'title' && /^(?:number|boolean)$/.test(typeof value) ? rest : value; // a note called 1984, or True
        currentListKey = null;
      }
    } else if (/^\s+/.test(line) && currentListKey && typeof data[currentListKey] === 'object') {
      // Nested mapping under a key: preserve as raw text if list wasn't populated
      if (Array.isArray(data[currentListKey]) && data[currentListKey].length === 0) {
        data[currentListKey] = {};
      }
      if (data[currentListKey] && !Array.isArray(data[currentListKey])) {
        const subKv = /^\s+([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
        const deep = line.length - line.trimStart().length;
        if (subKv && !(Array.isArray(data[currentListKey][nestedKey]) && deep > nestedAt)) { // not what goes on under an item of its list
          nestedAt = deep;
          hangs = null;
          data[currentListKey][subKv[1]] = parseYamlScalar(subKv[2]);
          nestedKey = subKv[2].trim() ? null : subKv[1];
        }
      }
    }
  }
  flushBlock();

  return {
    hasFrontMatter: true,
    raw: match[0],
    startOffset: bomOffset,
    endOffset: bomOffset + match[0].length,
    data,
    bodyOffset: bomOffset + match[0].length,
  };
}

/**
 * Normalize heading text to an Obsidian-style comparison key.
 */
export function normalizeHeading(heading) {
  return String(heading || '')
    .normalize('NFC')
    .trim()
    .replace(/[#*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function slugifyHeading(heading) {
  return String(heading || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

function leadingColumns(str) {
  let cols = 0;
  for (let k = 0; k < str.length; k++) {
    const ch = str[k];
    if (ch === ' ') cols += 1;
    else if (ch === '\t') cols += 4 - (cols % 4);
    else break;
  }
  return cols;
}

function columnsAfterPrefix(str, startCol = 0) {
  let cols = startCol;
  for (let k = 0; k < str.length; k++) {
    if (str[k] === '\t') cols += 4 - (cols % 4);
    else cols += 1;
  }
  return cols;
}

function matchYamlKeyValuePrefix(line) {
  let offset = 0;
  let hasSeq = false;
  let seqIndent = 0;

  // Consume one or more leading YAML sequence item prefixes (`- `, `- - `)
  while (true) {
    const seq = /^[ \t]*-[ \t]+/.exec(line.slice(offset));
    if (!seq) break;
    if (!hasSeq) {
      hasSeq = true;
      seqIndent = leadingColumns(line.slice(offset));
    }
    offset += seq[0].length;
  }

  const sub = line.slice(offset);
  const subCol = columnsAfterPrefix(line.slice(0, offset), 0);

  // Quoted mapping key: `"..." : ` or `'...' : `
  const qk = /^[ \t]*(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*')[ \t]*:(?:[ \t]+|$)/.exec(sub);
  if (qk) {
    return {
      prefixLen: offset + qk[0].length,
      keyIndent: subCol + leadingColumns(sub),
      rest: sub.slice(qk[0].length),
    };
  }

  // Unquoted mapping key (allows spaces, Unicode, and colons not followed by whitespace/EOL such as `a:b:`)
  const uk = /^[ \t]*([^:\r\n'"[\]{}#](?:[^:\r\n]|:(?![ \t]|$))*?)[ \t]*:(?:[ \t]+|$)/.exec(sub);
  if (uk) {
    return {
      prefixLen: offset + uk[0].length,
      keyIndent: subCol + leadingColumns(sub),
      rest: sub.slice(uk[0].length),
    };
  }

  if (hasSeq) {
    return {
      prefixLen: offset,
      keyIndent: seqIndent,
      rest: sub,
    };
  }
  return null;
}

/**
 * Compute for each line in YAML front matter (`fmLines`, excluding opening `---`)
 * whether that line falls inside a YAML block scalar (`|`, `>`, `|-`, `>-`, `|+`, `>+`, `|2`, etc.).
 * Returns a `Uint8Array` of length `fmLines.length` with `1` for block-scalar lines.
 */
function computeYamlBlockScalarLines(fmLines) {
  const flags = new Uint8Array(fmLines.length);
  let inBlock = false;
  let blockParentIndent = -1;
  let blockIndent = -1;
  for (let i = 0; i < fmLines.length; i++) {
    const line = fmLines[i];
    if (inBlock) {
      if (!line.trim()) {
        flags[i] = 1;
        continue;
      }
      const indent = leadingColumns(line);
      if (indent > blockParentIndent && (blockIndent === -1 || indent >= blockIndent)) {
        if (blockIndent === -1) blockIndent = indent;
        flags[i] = 1;
        continue;
      }
      inBlock = false;
      blockParentIndent = -1;
      blockIndent = -1;
    }
    const kv = matchYamlKeyValuePrefix(line);
    if (kv) {
      let rest = kv.rest.trim();
      // Strip optional YAML anchors/tags before a block scalar indicator
      while (/^(?:&[^\s,[\]{}]+|!(?:<[^>]*>|[^\s,[\]{}]*))[ \t]+/.test(rest)) {
        rest = rest.replace(/^(?:&[^\s,[\]{}]+|!(?:<[^>]*>|[^\s,[\]{}]*))[ \t]+/, '');
      }
      if (/^[|>][+-]?\d*[+-]?(?:[ \t]+#.*)?$/.test(rest)) {
        inBlock = true;
        blockParentIndent = kv.keyIndent;
        blockIndent = -1;
      }
    }
  }
  return flags;
}

/**
 * Determine whether `col` on a YAML front-matter line lies inside a single-quoted
 * or double-quoted scalar, returning `'`, `"`, or `null` (unquoted plain scalar).
 * `open` is the quote of a scalar that began on a line above and has not closed.
 */
function detectEnclosingYamlQuote(line, col, open = null) {
  const kv = open ? null : matchYamlKeyValuePrefix(line);
  let start = kv && kv.prefixLen <= col ? kv.prefixLen : 0;
  if (start === 0 && !open) {
    // Skip leading YAML sequence prefixes (`- `, `- - `) when col lies inside a
    // quoted mapping key inside a sequence item (e.g. `- '[[Old]]': v`).
    while (start < col) {
      const seq = /^[ \t]*-[ \t]+/.exec(line.slice(start));
      if (!seq || start + seq[0].length > col) break;
      start += seq[0].length;
    }
  }
  let quote = open;
  let flowDepth = 0;
  let atScalarStart = !open;

  for (let k = start; k < col && k < line.length; k++) {
    const ch = line[k];
    if (quote === "'") {
      if (ch === "'") {
        if (k + 1 < line.length && line[k + 1] === "'") {
          k++;
        } else {
          quote = null;
          atScalarStart = false;
        }
      }
    } else if (quote === '"') {
      if (ch === '\\' && k + 1 < line.length) {
        k++;
      } else if (ch === '"') {
        quote = null;
        atScalarStart = false;
      }
    } else {
      if (ch === ' ' || ch === '\t') continue;
      if (atScalarStart) {
        // Skip YAML node properties (`&anchor`, `!tag`, `!!str`, `!<uri>`) preceding a quoted scalar
        if (ch === '&' || ch === '!') {
          const propMatch = /^(?:&[^\s,[\]{}]+|!(?:<[^>]*>|[^\s,[\]{}]*))[ \t]+/.exec(line.slice(k));
          if (propMatch && k + propMatch[0].length <= col) {
            k += propMatch[0].length - 1;
            continue;
          }
        }
        if (ch === "'" || ch === '"') {
          quote = ch;
          atScalarStart = false;
          continue;
        }
      }
      if (ch === '[' || ch === '{') {
        flowDepth++;
        atScalarStart = true;
      } else if ((ch === ']' || ch === '}') && flowDepth > 0) {
        flowDepth--;
        atScalarStart = false;
      } else if (flowDepth > 0 && (ch === ',' || ch === ':')) {
        atScalarStart = true;
      } else {
        atScalarStart = false;
      }
    }
  }
  return quote;
}

/** Where the quote open as `line` begins is closed, or -1. */
function closingQuoteAt(line, quote) {
  for (let k = 0; k < line.length; k++) {
    if (quote === '"' && line[k] === '\\') k++;
    else if (line[k] === quote) {
      if (quote === "'" && line[k + 1] === "'") k++;
      else return k;
    }
  }
  return -1;
}

/** A line that reads as the next property or list item, with its indentation. */
const YAML_ENTRY_RE = /^([ \t]*)(?:-(?:[ \t]|$)|[^\s#'"[\]{}-][^:]*:(?:[ \t]|$)|(?:"[^"]*"|'[^']*')[ \t]*:(?:[ \t]|$))/;

/**
 * For each front matter line, the quote still open as it begins: a quoted value may run over several lines. It is
 * carried only when it really closes before the next property, so a stray one (`title: 'Tis the season`) reaches
 * nothing below it.
 */
function computeYamlCarriedQuotes(fmLines, blockFlags) {
  const carried = new Array(fmLines.length).fill(null);
  let valueNext = false;
  for (let i = 0; i < fmLines.length; i++) {
    if (blockFlags[i]) continue;
    const line = fmLines[i];
    const startsValue = valueNext || /^[ \t]*-[ \t]/.test(line) || Boolean(matchYamlKeyValuePrefix(line));
    if (line.trim() && !/^[ \t]*#/.test(line)) valueNext = /:[ \t]*$/.test(line);
    if (!startsValue) continue;
    const quote = detectEnclosingYamlQuote(line, line.length);
    if (!quote) continue;
    const indent = /^[ \t]*/.exec(line)[0].length;
    for (let j = i + 1; j < fmLines.length; j++) {
      const entry = YAML_ENTRY_RE.exec(fmLines[j]);
      if (entry && entry[1].length <= indent) break;
      const at = closingQuoteAt(fmLines[j], quote);
      if (at < 0) continue;
      if (/^[ \t]*($|#|[,\]}])/.test(fmLines[j].slice(at + 1))) {
        carried.fill(quote, i + 1, j + 1);
        i = j;
        valueNext = false;
      }
      break;
    }
  }
  return carried;
}

function isThematicBreak(trimmed) {
  return /^(?:\*(?:[ \t]*\*){2,}|-(?:[ \t]*-){2,}|_(?:[ \t]*_){2,})[ \t]*$/.test(trimmed);
}

/**
 * Scan fenced code blocks, indented code blocks, inline code spans, and Obsidian %%...%% comments.
 * Returns sorted non-overlapping protected ranges `[start, end)` plus fenced code metadata.
 */
function scanProtectedRanges(text, bodyOffset, lineOffsets) {
  const codeBlocks = [];
  const protectedRanges = [];
  const comments = [];

  if (bodyOffset > 0) {
    protectedRanges.push({ start: 0, end: bodyOffset, kind: 'frontmatter' });
  }

  let i = bodyOffset;
  const len = text.length;

  // Pass 1: fenced code blocks (including inside blockquotes & lists) and indented code blocks
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceStart = 0;
  let fenceLine = 1;
  let fenceLang = '';
  let fenceQuoteDepth = 0;
  let fenceIndentCols = 0;
  let fenceInList = false;
  let fenceListContentCol = 0;

  let prevCanStartIndented = true; // start of doc, blank line, heading, or thematic break
  let prevWasBlank = true;
  let prevQuoteDepth = 0;
  const listStack = []; // stack of content columns for nested lists (outermost -> innermost)
  let inFootnoteDef = false;
  let inIndentedCode = false;
  let indentedStart = 0;
  let indentedStartLine = 1;
  let indentedQuoteDepth = 0;
  let indentedMinCols = 4;

  const popListsAbove = (col) => {
    while (listStack.length > 0 && col < listStack[listStack.length - 1]) {
      listStack.pop();
    }
  };

  while (i < len) {
    const lineStart = i;
    let lineEnd = text.indexOf('\n', i);
    if (lineEnd === -1) lineEnd = len;
    else lineEnd += 1;
    const rawLine = text.slice(lineStart, lineEnd).replace(/\r?\n$/, '');

    // Count leading blockquote markers (`>`)
    let qDepth = 0;
    let rest = rawLine;
    while (true) {
      const qm = /^[ \t]{0,3}>[ \t]?/.exec(rest);
      if (!qm) break;
      qDepth++;
      rest = rest.slice(qm[0].length);
    }

    const restBlank = rest.trim().length === 0;
    const isBlank = rawLine.trim().length === 0;
    const indentCols = leadingColumns(rest);
    const trimmed = rest.trimStart();

    if (inFence) {
      const quoteEnded = fenceQuoteDepth > 0 && qDepth < fenceQuoteDepth;
      const listEnded =
        fenceInList && !restBlank && qDepth === fenceQuoteDepth && indentCols < fenceListContentCol;
      if (quoteEnded || listEnded) {
        const endLine = Math.max(fenceLine, offsetToLine(lineOffsets, lineStart) - 1);
        codeBlocks.push({
          lang: fenceLang,
          start: fenceStart,
          end: lineStart,
          startLine: fenceLine,
          endLine,
          isPlugin: PLUGIN_CODE_LANGS.has(fenceLang) || (fenceLang !== '' && !KNOWN_CODE_LANGS.has(fenceLang)),
        });
        protectedRanges.push({ start: fenceStart, end: lineStart, kind: 'codeblock' });
        inFence = false;
        fenceQuoteDepth = 0;
        fenceIndentCols = 0;
        fenceInList = false;
        fenceListContentCol = 0;
        if (listEnded) {
          popListsAbove(indentCols);
        }
        // Fall through to process this line outside the fence
      } else {
        const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}[ \\t]*$`);
        if (indentCols <= fenceIndentCols + 3 && closeRe.test(trimmed)) {
          const endLine = offsetToLine(lineOffsets, lineStart);
          codeBlocks.push({
            lang: fenceLang,
            start: fenceStart,
            end: lineEnd,
            startLine: fenceLine,
            endLine,
            isPlugin: PLUGIN_CODE_LANGS.has(fenceLang) || (fenceLang !== '' && !KNOWN_CODE_LANGS.has(fenceLang)),
          });
          protectedRanges.push({ start: fenceStart, end: lineEnd, kind: 'codeblock' });
          inFence = false;
          fenceQuoteDepth = 0;
          fenceIndentCols = 0;
          fenceInList = false;
          fenceListContentCol = 0;
          prevCanStartIndented = true;
          prevWasBlank = false;
          prevQuoteDepth = qDepth;
        }
        i = lineEnd;
        continue;
      }
    }

    // Entering a deeper blockquote level starts a fresh block context inside the quote
    if (qDepth > prevQuoteDepth) {
      listStack.length = 0;
      inFootnoteDef = false;
      prevCanStartIndented = true;
    } else if (qDepth < prevQuoteDepth && !isBlank) {
      listStack.length = 0;
      inFootnoteDef = false;
    }

    if (inIndentedCode) {
      const stillInQuote = indentedQuoteDepth === 0 ? qDepth === 0 : qDepth >= indentedQuoteDepth;
      if (stillInQuote && (restBlank || indentCols >= indentedMinCols)) {
        prevQuoteDepth = qDepth;
        i = lineEnd;
        continue;
      }
      codeBlocks.push({
        lang: '',
        start: indentedStart,
        end: lineStart,
        startLine: indentedStartLine,
        endLine: Math.max(indentedStartLine, offsetToLine(lineOffsets, lineStart) - 1),
        isPlugin: false,
      });
      protectedRanges.push({ start: indentedStart, end: lineStart, kind: 'codeblock' });
      inIndentedCode = false;
      indentedQuoteDepth = 0;
      indentedMinCols = 4;
    }

    // Check for fenced code block at start of line, inside list/footnote continuation,
    // OR directly after a list marker on the same line (e.g. `- ``` ` or `1. ```js`)
    const listMarkerMatch = !restBlank ? /^((?:[-*+]|\d+[.)])[ \t]+)(.*)$/.exec(trimmed) : null;
    const allowIndentedFence = listStack.length > 0 || inFootnoteDef;

    let fenceCandidate = null;
    let fenceCols = indentCols;
    let openedInsideList = false;
    let openedListCol = 0;
    if (!restBlank && (indentCols <= 3 || allowIndentedFence)) {
      const openMatch = /^(`{3,}|~{3,})([^\r\n]*)$/.exec(trimmed);
      if (openMatch) {
        fenceCandidate = openMatch;
        fenceCols = indentCols;
        // Find deepest enclosing list item whose content column <= indentCols
        for (let li = listStack.length - 1; li >= 0; li--) {
          if (indentCols >= listStack[li]) {
            openedInsideList = true;
            openedListCol = listStack[li];
            break;
          }
        }
      }
    }
    if (!fenceCandidate && listMarkerMatch) {
      const afterMarker = listMarkerMatch[2];
      const openAfterMarker = /^(`{3,}|~{3,})([^\r\n]*)$/.exec(afterMarker);
      if (openAfterMarker) {
        fenceCandidate = openAfterMarker;
        fenceCols = columnsAfterPrefix(listMarkerMatch[1], indentCols);
        popListsAbove(indentCols);
        listStack.push(fenceCols);
        openedInsideList = true;
        openedListCol = fenceCols;
        inFootnoteDef = false;
      }
    }

    if (fenceCandidate) {
      const marker = fenceCandidate[1];
      const info = fenceCandidate[2].trim();
      if (marker[0] === '~' || !info.includes('`')) {
        if (!openedInsideList) {
          listStack.length = 0;
        } else {
          popListsAbove(openedListCol);
        }
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        fenceStart = lineStart;
        fenceLine = offsetToLine(lineOffsets, lineStart);
        fenceLang = info.split(/\s+/)[0].toLowerCase();
        fenceQuoteDepth = qDepth;
        fenceIndentCols = fenceCols;
        fenceInList = openedInsideList;
        fenceListContentCol = openedListCol;
        prevCanStartIndented = false;
        prevWasBlank = false;
        prevQuoteDepth = qDepth;
        i = lineEnd;
        continue;
      }
    }

    // Indented code block:
    // - Outside lists/footnotes: 4+ columns after blank, heading, hr, or start of doc
    // - Inside a list item: (active list item's contentCol + 4)+ columns after a blank line
    if (!restBlank && prevWasBlank && listStack.length > 0) {
      popListsAbove(indentCols);
    }
    const activeListCol = listStack.length > 0 ? listStack[listStack.length - 1] : 0;
    const neededIndentCols = listStack.length > 0 ? activeListCol + 4 : 4;
    if (!restBlank && prevCanStartIndented && !inFootnoteDef && indentCols >= neededIndentCols) {
      inIndentedCode = true;
      indentedStart = lineStart;
      indentedStartLine = offsetToLine(lineOffsets, lineStart);
      indentedQuoteDepth = qDepth;
      indentedMinCols = neededIndentCols;
      prevQuoteDepth = qDepth;
      i = lineEnd;
      continue;
    }

    if (isBlank || restBlank) {
      prevCanStartIndented = true;
      prevWasBlank = true;
    } else {
      const isAtxHeading = indentCols <= 3 && /^#{1,6}(?:[ \t]+|$)/.test(trimmed);
      const isHr = indentCols <= 3 && isThematicBreak(trimmed);
      const isFnDef = qDepth === 0 && indentCols <= 3 && /^\[\^[^\]\s]+\]:/.test(trimmed);

      if (isFnDef) {
        inFootnoteDef = true;
        listStack.length = 0;
        prevCanStartIndented = false;
      } else if (isAtxHeading || isHr) {
        listStack.length = 0;
        inFootnoteDef = false;
        prevCanStartIndented = true;
      } else if (listMarkerMatch) {
        popListsAbove(indentCols);
        listStack.push(columnsAfterPrefix(listMarkerMatch[1], indentCols));
        inFootnoteDef = false;
        prevCanStartIndented = false;
      } else if (inFootnoteDef) {
        if (indentCols === 0 && prevWasBlank) {
          inFootnoteDef = false;
        }
        prevCanStartIndented = false;
      } else if (listStack.length > 0) {
        if (prevWasBlank) {
          popListsAbove(indentCols);
        }
        prevCanStartIndented = false;
      } else {
        prevCanStartIndented = false;
      }
      prevWasBlank = false;
    }

    prevQuoteDepth = qDepth;
    i = lineEnd;
  }

  if (inIndentedCode) {
    codeBlocks.push({
      lang: '',
      start: indentedStart,
      end: len,
      startLine: indentedStartLine,
      endLine: offsetToLine(lineOffsets, len),
      isPlugin: false,
    });
    protectedRanges.push({ start: indentedStart, end: len, kind: 'codeblock' });
  }

  if (inFence) {
    const endLine = offsetToLine(lineOffsets, len);
    codeBlocks.push({
      lang: fenceLang,
      start: fenceStart,
      end: len,
      startLine: fenceLine,
      endLine,
      isPlugin: PLUGIN_CODE_LANGS.has(fenceLang) || (fenceLang !== '' && !KNOWN_CODE_LANGS.has(fenceLang)),
    });
    protectedRanges.push({ start: fenceStart, end: len, kind: 'codeblock' });
  }

  // Pass 2: inline code spans and %%...%% comments outside fenced/indented blocks
  const isInsideRange = (pos) => {
    for (let r = 0; r < protectedRanges.length; r++) {
      if (pos >= protectedRanges[r].start && pos < protectedRanges[r].end) return protectedRanges[r].end;
      if (protectedRanges[r].start > pos) break;
    }
    return -1;
  };

  let pos = bodyOffset;
  const inlineRanges = [];
  while (pos < len) {
    const skipTo = isInsideRange(pos);
    if (skipTo !== -1) {
      pos = skipTo;
      continue;
    }
    const ch = text.charCodeAt(pos);
    if (ch === 92 /* \ */) {
      pos += 2;
      continue;
    }
    if (ch === 96 /* ` */) {
      let ticks = 1;
      while (pos + ticks < len && text.charCodeAt(pos + ticks) === 96) ticks++;
      // Measure opening line's blockquote depth so wrapped inline code inside `> ...` stays protected
      const openLineNum = offsetToLine(lineOffsets, pos);
      const openLineRaw = lineSlice(text, lineOffsets, openLineNum);
      let openQDepth = 0;
      let openRest = openLineRaw;
      while (true) {
        const qm = /^[ \t]{0,3}>[ \t]?/.exec(openRest);
        if (!qm) break;
        openQDepth++;
        openRest = openRest.slice(qm[0].length);
      }

      // ATX headings and table rows never continue across lines (including lazy blockquote continuations)
      const openIsSingleLineBlock = /^[ \t]{0,3}#{1,6}(?:[ \t]|$)|^[ \t]*\|/.test(openRest);

      // Find matching closing backtick run (never crosses blank lines or new block boundaries)
      let search = pos + ticks;
      let foundEnd = -1;
      while (search < len) {
        if (text.charCodeAt(search) === 10) {
          if (openIsSingleLineBlock) break;
          const nextLineStart = search + 1;
          if (nextLineStart >= len) break;
          let nextLineEnd = text.indexOf('\n', nextLineStart);
          if (nextLineEnd === -1) nextLineEnd = len;
          const nextLine = text.slice(nextLineStart, nextLineEnd).replace(/\r$/, '');

          let nextQDepth = 0;
          let nextRest = nextLine;
          while (true) {
            const qm = /^[ \t]{0,3}>[ \t]?/.exec(nextRest);
            if (!qm) break;
            nextQDepth++;
            nextRest = nextRest.slice(qm[0].length);
          }

          // Blank line (or empty quote line) ends paragraph
          if (nextRest.trim().length === 0) break;
          // Entering a deeper blockquote starts a new nested quote; shallower depth can be a lazy continuation
          if (nextQDepth > openQDepth) break;
          // New block (list item, heading, footnote def, code fence, thematic break) ends paragraph
          if (
            /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+|^[ \t]{0,3}(?:#{1,6}(?:[ \t]|$)|\[\^[^\]\s]+\]:|`{3,}|~{3,})/.test(nextRest) ||
            isThematicBreak(nextRest.trim())
          ) {
            break;
          }
        }
        if (text.charCodeAt(search) === 96) {
          let run = 1;
          while (search + run < len && text.charCodeAt(search + run) === 96) run++;
          if (run === ticks) {
            foundEnd = search + run;
            break;
          }
          search += run;
          continue;
        }
        search++;
      }
      if (foundEnd !== -1) {
        inlineRanges.push({ start: pos, end: foundEnd, kind: 'inlinecode' });
        pos = foundEnd;
        continue;
      }
      pos += ticks;
      continue;
    }
    if (ch === 37 /* % */ && pos + 1 < len && text.charCodeAt(pos + 1) === 37) {
      const closeIdx = text.indexOf('%%', pos + 2);
      if (closeIdx !== -1) {
        const end = closeIdx + 2;
        comments.push({ start: pos, end, line: offsetToLine(lineOffsets, pos) });
        inlineRanges.push({ start: pos, end, kind: 'comment' });
        pos = end;
        continue;
      }
    }
    pos++;
  }

  const allProtected = [...protectedRanges, ...inlineRanges].sort((a, b) => a.start - b.start);
  return { codeBlocks, comments, protectedRanges: allProtected };
}

function makeRangeChecker(ranges) {
  return function isProtected(pos) {
    let lo = 0;
    let hi = ranges.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const r = ranges[mid];
      if (pos < r.start) {
        hi = mid - 1;
      } else if (pos >= r.end) {
        lo = mid + 1;
      } else {
        return true;
      }
    }
    return false;
  };
}

function normalizeTagList(raw) {
  const out = [];
  if (typeof raw === 'string') {
    for (const part of raw.split(/[,\s]+/)) {
      const clean = part.trim().replace(/^#/, '');
      if (clean) out.push(clean);
    }
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' || typeof item === 'number') {
        const clean = String(item).trim().replace(/^#/, '');
        if (clean) out.push(clean);
      }
    }
  }
  return out;
}

function normalizeStringList(raw) {
  if (typeof raw === 'string') {
    const s = raw.trim();
    return s ? [s] : [];
  }
  if (Array.isArray(raw)) {
    return raw
      .filter((x) => typeof x === 'string' || typeof x === 'number')
      .map((x) => String(x).trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Parse a single wiki-link inner string (`folder/Title#Heading|shown` or `Title\|shown`).
 */
export function parseWikiInner(inner) {
  // Handle Obsidian escaped pipe `\|` used inside Markdown tables
  let pipeIdx = -1;
  let pipeEscaped = false;
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '|') {
      if (i > 0 && inner[i - 1] === '\\') {
        pipeIdx = i - 1;
        pipeEscaped = true;
      } else {
        pipeIdx = i;
        pipeEscaped = false;
      }
      break;
    }
  }

  const targetAndSub = pipeIdx === -1 ? inner : inner.slice(0, pipeIdx);
  const alias = pipeIdx === -1 ? null : inner.slice(pipeIdx + (pipeEscaped ? 2 : 1));

  const hashIdx = targetAndSub.indexOf('#');
  const rawTargetPart = hashIdx === -1 ? targetAndSub : targetAndSub.slice(0, hashIdx);
  const rawSubpath = hashIdx === -1 ? '' : targetAndSub.slice(hashIdx + 1);

  const target = rawTargetPart.trim();
  const subpath = rawSubpath.trim();
  let heading = null;
  let blockId = null;

  if (subpath) {
    if (subpath.startsWith('^')) {
      blockId = subpath.slice(1).trim() || null;
    } else {
      // Could be `Heading` or `Heading#Subheading` or `Heading#^block`
      const blockMatch = /#\^([A-Za-z0-9_-]+)$/.exec(subpath);
      if (blockMatch) {
        blockId = blockMatch[1];
        heading = subpath.slice(0, blockMatch.index).trim() || null;
      } else {
        heading = subpath;
      }
    }
  }

  return {
    target,
    subpath: subpath || null,
    heading,
    blockId,
    alias,
    pipeEscaped,
    targetLengthInInner: hashIdx === -1 ? targetAndSub.length : hashIdx,
    subpathStartInInner: hashIdx === -1 ? null : hashIdx + 1,
    subpathEndInInner: hashIdx === -1 ? null : targetAndSub.length,
  };
}

/**
 * Parse a Markdown file completely without altering any bytes.
 */
/** The stretches of a note no link stands in or may be made in: front matter, code and comments. */
export function unlinkable(said) {
  const content = asLines(said);
  return scanProtectedRanges(content, parseFrontMatter(content).bodyOffset, buildLineOffsets(content)).protectedRanges;
}

/**
 * What a note is called, on its page and everywhere else: the `title` in its front matter, else the name of its file
 * (without the ending, also that of a drawing), whatever its first heading says. Only a name nobody gave (Untitled, a row of digits) stands back
 * behind that heading. `otherwise` is said of one that has neither.
 */
export function nameOfNote(title, file, heading, otherwise = file) {
  const fileName = typeof file === 'string' ? file.replace(/\.excalidraw$/i, '') : file;
  const given = fileName && !/^(?:Untitled(?: \d+)?|\d{8,14})$/i.test(fileName);
  return (typeof title === 'string' && title.trim()) || (given && fileName) || heading || otherwise || '';
}

export function parseMarkdown(content, { fallbackTitle = 'Untitled', fileName = '' } = {}) {
  const text = asLines(String(content || ''));
  const lineOffsets = buildLineOffsets(text);
  const frontMatter = parseFrontMatter(text);
  const fm = frontMatter.data;
  const { codeBlocks, comments, protectedRanges } = scanProtectedRanges(
    text,
    frontMatter.bodyOffset,
    lineOffsets
  );
  const isProtected = makeRangeChecker(protectedRanges);

  const links = [];
  const embeds = [];
  const headings = [];
  const blocks = [];
  const tasks = [];
  const callouts = [];
  const footnotes = { refs: [], defs: [] };
  const highlights = [];
  const tables = [];
  const tagMap = new Map(); // lower -> display

  const addTag = (rawTag) => {
    const clean = String(rawTag || '').trim().replace(/^#/, '');
    if (!clean) return;
    const lower = clean.normalize('NFC').toLowerCase();
    if (!tagMap.has(lower)) tagMap.set(lower, clean.normalize('NFC'));
  };

  // Front matter tags & aliases
  for (const t of normalizeTagList(fm.tags)) addTag(t);
  for (const t of normalizeTagList(fm.tag)) addTag(t);
  const aliases = [
    ...normalizeStringList(fm.aliases),
    ...normalizeStringList(fm.alias),
  ];

  // 1. Line-by-line structural scan (headings, block IDs, tasks, callouts, tables, footnote defs)
  const totalLines = lineOffsets.length;
  for (let ln = 1; ln <= totalLines; ln++) {
    const rawLineStart = lineOffsets[ln - 1];
    // Handle UTF-8 BOM at offset 0 when there is no front matter
    const lineStart =
      ln === 1 && !frontMatter.hasFrontMatter && frontMatter.bodyOffset > 0
        ? frontMatter.bodyOffset
        : rawLineStart;
    if (lineStart < frontMatter.bodyOffset) continue;
    if (isProtected(lineStart)) continue;

    const rawLine = lineSlice(text, lineOffsets, ln);
    const line = lineStart > rawLineStart ? rawLine.slice(lineStart - rawLineStart) : rawLine;

    // ATX Heading
    const hMatch = /^[ \t]{0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
    if (hMatch) {
      const level = hMatch[1].length;
      const headingText = hMatch[2].trim();
      headings.push({
        level,
        text: headingText,
        norm: normalizeHeading(headingText),
        slug: slugifyHeading(headingText),
        line: ln,
        offset: lineStart,
      });
    } else if (ln > 1 && /^[ \t]{0,3}(={3,}|-{3,})[ \t]*$/.test(line)) {
      // Setext heading (only if previous line was non-empty plain text, not list/quote/hr/table)
      const prevStart = lineOffsets[ln - 2];
      if (prevStart >= frontMatter.bodyOffset && !isProtected(prevStart)) {
        const prevLine = lineSlice(text, lineOffsets, ln - 1).trim();
        if (
          prevLine &&
          !/^(?:#|>|\*|-|\+|\d+\.|\|)/.test(prevLine) &&
          !/^[-=*_]{3,}$/.test(prevLine)
        ) {
          const level = line.trim()[0] === '=' ? 1 : 2;
          headings.push({
            level,
            text: prevLine,
            norm: normalizeHeading(prevLine),
            slug: slugifyHeading(prevLine),
            line: ln - 1,
            offset: prevStart,
          });
        }
      }
    }

    // Block ID (`^block-id` at end of line)
    const blockMatch = /(?:^|\s)\^([A-Za-z0-9_-]+)[ \t]*$/.exec(line);
    if (blockMatch && !/^#{1,6}\s/.test(line.trim())) {
      blocks.push({
        id: blockMatch[1],
        line: ln,
        text: line.slice(0, blockMatch.index).trim(),
      });
    }

    // Task item (`- [ ]`, `* [x]`, `+ [/]`, `1. [ ]`)
    const taskMatch = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+\[([^\]]?)\][ \t]+(.*)$/.exec(line);
    if (taskMatch) {
      const status = taskMatch[2] || ' ';
      tasks.push({
        line: ln,
        indent: taskMatch[1].length,
        status,
        done: status.toLowerCase() === 'x',
        text: taskMatch[3].trim(),
      });
    }

    // Obsidian Callout (`> [!type]+/- Optional title`)
    const calloutMatch = /^[ \t]*>[ \t]*\[!([A-Za-z0-9_-]+)\]([+-])?(?:[ \t]+(.*))?$/.exec(line);
    if (calloutMatch) {
      callouts.push({
        type: calloutMatch[1].toLowerCase(),
        fold: calloutMatch[2] || null,
        title: (calloutMatch[3] || '').trim() || calloutMatch[1],
        line: ln,
      });
    }

    // Footnote definition (`[^id]: text`)
    const fnDefMatch = /^\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(line);
    if (fnDefMatch) {
      footnotes.defs.push({
        id: fnDefMatch[1],
        line: ln,
        text: fnDefMatch[2].trim(),
      });
    }

    // GFM Pipe Table separator row
    if (ln > 1 && /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/.test(line)) {
      const prevLine = lineSlice(text, lineOffsets, ln - 1);
      if (prevLine.includes('|')) {
        tables.push({ line: ln - 1 });
      }
    }
  }

  // 2. Wiki-links & embeds: `[[...]]` and `![[...]]` (in body AND inside YAML front matter properties)
  let fmQuoteCache = null;
  const getFrontMatterQuote = (offset) => {
    if (!fmQuoteCache) {
      const fmStart = frontMatter.startOffset;
      const fmEnd = frontMatter.endOffset;
      const fmFirstNl = text.indexOf('\n', fmStart);
      const fmBodyStart = fmFirstNl === -1 ? fmEnd : fmFirstNl + 1;
      const fmBodyLines = [];
      const lineStartToIdx = new Map();
      let pos = fmBodyStart;
      while (pos <= fmEnd) {
        const nl = text.indexOf('\n', pos);
        const lineEnd = nl === -1 || nl > fmEnd ? fmEnd : nl;
        const idx = fmBodyLines.length;
        lineStartToIdx.set(pos, idx);
        fmBodyLines.push(text.slice(pos, lineEnd).replace(/\r$/, ''));
        if (nl === -1 || nl >= fmEnd) break;
        pos = nl + 1;
      }
      const blockFlags = computeYamlBlockScalarLines(fmBodyLines);
      fmQuoteCache = {
        fmBodyLines,
        lineStartToIdx,
        blockFlags,
        carried: computeYamlCarriedQuotes(fmBodyLines, blockFlags),
      };
    }
    const { fmBodyLines, lineStartToIdx, blockFlags, carried } = fmQuoteCache;
    const lineStart = text.lastIndexOf('\n', offset) + 1;
    const targetFmLineIdx = lineStartToIdx.get(lineStart);
    const yamlLine =
      targetFmLineIdx !== undefined
        ? fmBodyLines[targetFmLineIdx]
        : text.slice(lineStart, text.indexOf('\n', offset) === -1 ? text.length : text.indexOf('\n', offset)).replace(/\r$/, '');
    if (targetFmLineIdx !== undefined && blockFlags[targetFmLineIdx] === 1) return null;
    return detectEnclosingYamlQuote(yamlLine, offset - lineStart, carried[targetFmLineIdx] ?? null);
  };

  const wikiRe = /(!)?\[\[([^\r\n\[\]]+?)\]\]/g;
  let m;
  wikiRe.lastIndex = frontMatter.hasFrontMatter ? frontMatter.startOffset : frontMatter.bodyOffset;
  while ((m = wikiRe.exec(text)) !== null) {
    const start = m.index;
    const inFrontMatter = frontMatter.hasFrontMatter && start < frontMatter.endOffset;
    if (!inFrontMatter && isProtected(start)) continue;
    // Skip escaped `\[[`
    if (start > 0 && text[start - 1] === '\\') continue;

    const isEmbed = Boolean(m[1]);
    const inner = m[2];
    const end = start + m[0].length;
    const innerStart = start + (isEmbed ? 3 : 2);
    const innerEnd = end - 2;
    const parsed = parseWikiInner(inner);
    const yamlQuote = inFrontMatter ? getFrontMatterQuote(start) : null;
    const unescapeYaml = (s) => {
      if (s == null || !yamlQuote) return s;
      if (yamlQuote === "'") return s.replace(/''/g, "'");
      if (yamlQuote === '"') return s.replace(/\\(["\\])/g, '$1');
      return s;
    };
    const line = offsetToLine(lineOffsets, start);
    const sent = extractLinkSentence(text, start, end, lineOffsets);
    const snippet = sent.text.slice(0, 240);

    const record = {
      kind: isEmbed ? 'embed' : 'wikilink',
      raw: m[0],
      start,
      end,
      innerStart,
      innerEnd,
      targetStart: innerStart,
      targetEnd: innerStart + parsed.targetLengthInInner,
      subpathStart: parsed.subpathStartInInner === null ? null : innerStart + parsed.subpathStartInInner,
      subpathEnd: parsed.subpathEndInInner === null ? null : innerStart + parsed.subpathEndInInner,
      target: unescapeYaml(parsed.target),
      subpath: unescapeYaml(parsed.subpath),
      heading: unescapeYaml(parsed.heading),
      blockId: parsed.blockId,
      alias: unescapeYaml(parsed.alias),
      pipeEscaped: parsed.pipeEscaped,
      line,
      snippet,
      sentence: sent.text,
      sentenceStart: sent.start,
      sentenceEnd: sent.end,
      external: false,
      inFrontMatter,
      yamlQuote,
    };

    links.push(record);
    if (isEmbed) embeds.push(record);
  }

  // Helper to build a parsed local/external Markdown link record
  const pushMdLinkRecord = (kind, start, end, urlStart, urlEnd, urlRaw, angled, label) => {
    const external = EXTERNAL_SCHEME_RE.test(urlRaw) || urlRaw.startsWith('//');
    let target = urlRaw;
    let subpath = null;
    let heading = null;
    let blockId = null;

    if (!external) {
      const hashIdx = urlRaw.indexOf('#');
      const rawPathPart = hashIdx === -1 ? urlRaw : urlRaw.slice(0, hashIdx);
      const rawHash = hashIdx === -1 ? '' : urlRaw.slice(hashIdx + 1);
      try {
        target = decodeURIComponent(rawPathPart);
      } catch {
        target = rawPathPart;
      }
      if (rawHash) {
        try {
          subpath = decodeURIComponent(rawHash);
        } catch {
          subpath = rawHash;
        }
        if (subpath.startsWith('^')) blockId = subpath.slice(1) || null;
        else heading = subpath;
      }
    }

    const line = offsetToLine(lineOffsets, start);
    const sent = extractLinkSentence(text, start, end, lineOffsets);
    const snippet = sent.text.slice(0, 240);

    const record = {
      kind,
      raw: text.slice(start, end),
      start,
      end,
      targetStart: urlStart,
      targetEnd: urlEnd,
      angled,
      target,
      subpath,
      heading,
      blockId,
      alias: label || null,
      line,
      snippet,
      sentence: sent.text,
      sentenceStart: sent.start,
      sentenceEnd: sent.end,
      external,
    };
    links.push(record);
    if (kind === 'md-embed' && !external) embeds.push(record);
  };

  // 3. Standard Markdown links & images: `[label](target)` and `![alt](target)`
  // Linear O(N) bracket stack per line with cached next `)` lookup and lazy long-line paren
  // matching so adversarial lines (`a](` * 40000, `[](` * 40000 + `)` * k) always run in linear time
  // while still supporting nested brackets (`[see [1]](Old.md)`, `[![i](p.png)](Old.md)`).
  const bracketStack = [];
  let mdPos = frontMatter.bodyOffset;
  let cachedCloseParen = -2; // -2 = uninitialized, -1 = none left in doc
  let curLineStart = text.lastIndexOf('\n', Math.max(0, frontMatter.bodyOffset - 1)) + 1;
  let curLineEnd = text.indexOf('\n', frontMatter.bodyOffset);
  if (curLineEnd === -1) curLineEnd = text.length;
  let longLineStart = -1;
  let longLineEnd = -1;
  let longLineParenMap = null; // Int32Array mapping (idx - longLineStart) -> matching ')' index or -1

  const getLongLineParenMatch = (openParenPos, lineStart, lineEnd) => {
    if (lineEnd - lineStart < 1024) return undefined;
    if (longLineStart !== lineStart || longLineEnd !== lineEnd) {
      longLineStart = lineStart;
      longLineEnd = lineEnd;
      const lineStr = text.slice(lineStart, lineEnd);
      // Only use the fast simple-paren map when the line has no quotes or angle brackets that could alter paren nesting
      if (/[<>"'\\]/.test(lineStr)) {
        longLineParenMap = null;
      } else {
        const map = new Int32Array(lineStr.length);
        map.fill(-1);
        const pStack = [];
        for (let k = 0; k < lineStr.length; k++) {
          const c = lineStr.charCodeAt(k);
          if (c === 40 /* ( */) {
            pStack.push(k);
          } else if (c === 41 /* ) */ && pStack.length > 0) {
            map[pStack.pop()] = lineStart + k;
          }
        }
        longLineParenMap = map;
      }
    }
    return longLineParenMap ? longLineParenMap[openParenPos - lineStart] : undefined;
  };

  while (mdPos < text.length) {
    const ch = text.charCodeAt(mdPos);
    if (ch === 10 /* \n */) {
      bracketStack.length = 0;
      mdPos++;
      curLineStart = mdPos;
      curLineEnd = text.indexOf('\n', mdPos);
      if (curLineEnd === -1) curLineEnd = text.length;
      continue;
    }
    if (ch === 13 /* \r */) {
      bracketStack.length = 0;
      mdPos++;
      continue;
    }
    if (ch === 92 /* \ */) {
      // Never step over `\n` or `\r` on a hard line break (`line one\\\n[see](Old.md)`),
      // so the newline handler always updates `curLineStart` and `curLineEnd`.
      if (mdPos + 1 < text.length && text.charCodeAt(mdPos + 1) !== 10 && text.charCodeAt(mdPos + 1) !== 13) {
        mdPos += 2;
      } else {
        mdPos += 1;
      }
      continue;
    }
    if (isProtected(mdPos)) {
      mdPos++;
      continue;
    }
    if (ch === 91 /* [ */) {
      bracketStack.push(mdPos);
      mdPos++;
      continue;
    }
    if (ch !== 93 /* ] */) {
      mdPos++;
      continue;
    }

    const closeBracket = mdPos;
    const openBracket = bracketStack.pop();
    mdPos++;

    if (openBracket === undefined) continue;
    if (closeBracket + 1 >= text.length || text.charCodeAt(closeBracket + 1) !== 40 /* ( */) {
      continue;
    }
    // Skip `[[wiki]]`
    if (openBracket > 0 && text.charCodeAt(openBracket - 1) === 91) continue;
    if (openBracket + 1 < text.length && text.charCodeAt(openBracket + 1) === 91) continue;

    const destOffset = closeBracket + 2;
    if (cachedCloseParen !== -1 && cachedCloseParen < destOffset) {
      cachedCloseParen = text.indexOf(')', destOffset);
    }
    if (cachedCloseParen === -1 || cachedCloseParen >= curLineEnd) continue;

    const isEmbed =
      openBracket > 0 &&
      text.charCodeAt(openBracket - 1) === 33 /* ! */ &&
      !(openBracket > 1 && text.charCodeAt(openBracket - 2) === 92 /* \ */);
    const start = isEmbed ? openBracket - 1 : openBracket;
    const label = text.slice(openBracket + 1, closeBracket);

    // Scan for matching closing `)` on the same line (O(1) fast-path for long quote-free lines).
    let closeParen = -1;
    const fastParen = getLongLineParenMatch(closeBracket + 1, curLineStart, curLineEnd);
    if (fastParen !== undefined) {
      closeParen = fastParen;
    } else {
      // Quotes (`"` / `'`) only open a title AFTER whitespace, never inside the URL itself.
      let scan = destOffset;
      let pDepth = 0;
      let inAngle = false;
      let seenUrlChar = false;
      let inTitle = false;
      let titleQuote = null;

      while (scan < curLineEnd) {
        const c = text[scan];
        if (c === '\r') break;
        if (c === '\\' && scan + 1 < curLineEnd) {
          scan += 2;
          continue;
        }
        if (titleQuote) {
          if (c === titleQuote) titleQuote = null;
        } else if (inAngle) {
          if (c === '>') {
            inAngle = false;
            inTitle = true;
          }
        } else if (!seenUrlChar && (c === ' ' || c === '\t')) {
          // leading whitespace before URL
        } else if (!seenUrlChar && c === '<') {
          inAngle = true;
          seenUrlChar = true;
        } else if (!inTitle && (c === ' ' || c === '\t') && pDepth === 0) {
          inTitle = true;
        } else if (inTitle && (c === '"' || c === "'")) {
          titleQuote = c;
        } else if (c === '(') {
          seenUrlChar = true;
          pDepth++;
        } else if (c === ')') {
          if (pDepth === 0) {
            closeParen = scan;
            break;
          }
          pDepth--;
        } else {
          seenUrlChar = true;
        }
        scan++;
      }
    }
    if (closeParen === -1) continue;

    const destRaw = text.slice(destOffset, closeParen);
    const end = closeParen + 1;

    let urlRaw = destRaw.trim();
    let angled = false;
    let urlStart = destOffset + (destRaw.length - destRaw.trimStart().length);
    let urlEnd = urlStart;

    if (urlRaw.startsWith('<')) {
      const closeAngle = urlRaw.indexOf('>');
      if (closeAngle !== -1) {
        angled = true;
        urlRaw = urlRaw.slice(1, closeAngle);
        urlStart += 1;
        urlEnd = urlStart + urlRaw.length;
      } else {
        continue;
      }
    } else {
      const spIdx = urlRaw.search(/\s/);
      if (spIdx !== -1) {
        urlRaw = urlRaw.slice(0, spIdx);
      }
      urlEnd = urlStart + urlRaw.length;
    }

    if (!urlRaw) continue;
    pushMdLinkRecord(isEmbed ? 'md-embed' : 'markdown', start, end, urlStart, urlEnd, urlRaw, angled, label);
    mdPos = end;
  }

  // 3b. Markdown reference link definitions: `[label]: target "optional title"`
  for (let ln = 1; ln <= totalLines; ln++) {
    const rawLineStart = lineOffsets[ln - 1];
    const lineStart =
      ln === 1 && !frontMatter.hasFrontMatter && frontMatter.bodyOffset > 0
        ? frontMatter.bodyOffset
        : rawLineStart;
    if (lineStart < frontMatter.bodyOffset || isProtected(lineStart)) continue;
    const rawLine = lineSlice(text, lineOffsets, ln);
    const line = lineStart > rawLineStart ? rawLine.slice(lineStart - rawLineStart) : rawLine;
    const refMatch = /^([ \t]{0,3}\[([^\]\^][^\]]*)\]:[ \t]+)(.*)$/.exec(line);
    if (!refMatch) continue;
    const prefixLen = refMatch[1].length;
    const label = refMatch[2];
    const rest = refMatch[3];
    if (!rest.trim()) continue;

    let urlRaw = rest.trim();
    let angled = false;
    let urlStart = lineStart + prefixLen + (rest.length - rest.trimStart().length);
    let urlEnd = urlStart;
    if (urlRaw.startsWith('<')) {
      const closeAngle = urlRaw.indexOf('>');
      if (closeAngle === -1) continue;
      angled = true;
      urlRaw = urlRaw.slice(1, closeAngle);
      urlStart += 1;
      urlEnd = urlStart + urlRaw.length;
    } else {
      const spIdx = urlRaw.search(/\s/);
      if (spIdx !== -1) urlRaw = urlRaw.slice(0, spIdx);
      urlEnd = urlStart + urlRaw.length;
    }
    if (!urlRaw) continue;
    pushMdLinkRecord('md-refdef', lineStart, lineStart + line.length, urlStart, urlEnd, urlRaw, angled, label);
  }

  // Sort links by start offset
  links.sort((a, b) => a.start - b.start);

  // 4. Inline tags: `#tag` or `#nested/tag` (outside code, URLs, headings, entities)
  const tagRe = /(^|[\s([{"'.,;:!?])#([A-Za-z_\p{L}][\p{L}\p{M}\p{N}_/-]*)/gu;
  // The expression consumes the space or newline before a tag. Include the
  // closing line break so a tag at the very start of the body counts too.
  tagRe.lastIndex = Math.max(0, frontMatter.bodyOffset - 1);
  while ((m = tagRe.exec(text)) !== null) {
    const hashPos = m.index + m[1].length;
    if (isProtected(hashPos)) continue;
    // Skip if inside a link span (e.g. `[[Note#Heading]]` or URL `#anchor`)
    const inLink = links.some((l) => hashPos >= l.start && hashPos < l.end);
    if (inLink) continue;
    const tag = m[2].replace(/\/+$/, '');
    if (!tag) continue;
    // Ignore pure hex colors like #ff00aa or #fff
    if (/^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(tag)) continue;
    addTag(tag);
  }

  // 5. Footnote inline references: `[^id]` (not followed by `:`)
  const fnRefRe = /\[\^([^\]\s]+)\](?!:)/g;
  fnRefRe.lastIndex = frontMatter.bodyOffset;
  while ((m = fnRefRe.exec(text)) !== null) {
    if (isProtected(m.index)) continue;
    footnotes.refs.push({
      id: m[1],
      line: offsetToLine(lineOffsets, m.index),
    });
  }

  // 6. Highlights: `==...==`
  const hlRe = /==([^\r\n=](?:[^\r\n]*?[^\r\n=])?)==/g;
  hlRe.lastIndex = frontMatter.bodyOffset;
  while ((m = hlRe.exec(text)) !== null) {
    if (isProtected(m.index)) continue;
    highlights.push({
      text: m[1],
      line: offsetToLine(lineOffsets, m.index),
    });
  }

  const title = nameOfNote(fm.title, fileName, headings.find((h) => h.level === 1)?.text, fallbackTitle);

  const bodyText = text.slice(frontMatter.bodyOffset);
  const words = wordCount(bodyText);
  const opening = extractOpening(text, frontMatter.bodyOffset, 140);

  const pluginBlocks = codeBlocks
    .filter((b) => b.isPlugin)
    .map((b) => ({ lang: b.lang, line: b.startLine }));

  return {
    title,
    words,
    opening,
    frontMatter: {
      hasFrontMatter: frontMatter.hasFrontMatter,
      data: fm,
      startOffset: frontMatter.startOffset,
      endOffset: frontMatter.endOffset,
      bodyOffset: frontMatter.bodyOffset,
    },
    aliases,
    tags: [...tagMap.values()],
    headings,
    blocks,
    links,
    embeds,
    tasks,
    callouts,
    footnotes,
    highlights,
    tables,
    codeBlocks: codeBlocks.map((b) => ({
      lang: b.lang,
      startLine: b.startLine,
      endLine: b.endLine,
      isPlugin: b.isPlugin,
    })),
    commentsCount: comments.length,
    features: {
      frontMatter: frontMatter.hasFrontMatter,
      tables: tables.length,
      callouts: callouts.length,
      footnotes: footnotes.defs.length + footnotes.refs.length,
      highlights: highlights.length,
      codeBlocks: codeBlocks.length,
      tasks: tasks.length,
      embeds: embeds.length,
      pluginBlocks,
    },
  };
}

const decoded = (url) => {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
};
/** An address in a Markdown link that leads to `target`, written the way the one before it was: folders that stay keep
 *  their letters, and signs are written as %20 only where they were or have to be. */
function addressLike(was, target, angled) {
  const every = (seg) => encodeURIComponent(seg).replace(/\(/g, '%28').replace(/\)/g, '%29'),
    few = (seg) => seg.replace(angled ? /[%<>#?:]/g : /[\s%()<>#?:[\]\\"`]/g, (c) => encodeURIComponent(c).replace('(', '%28').replace(')', '%29')),
    all = !angled && /%(?!2[023589]|3[ACEF]|5[BCD]|60)[\dA-F]{2}/i.test(was), // more signs than had to be
    kept = new Map(was.split('/').map((seg) => [decoded(seg), seg])),
    write = (each) => target.split('/').map(each).join('/');
  if (angled && !/[<>#?:]/.test(target) && decoded(target) === target) return target;
  const like = write((seg) => kept.get(seg) ?? (all ? every : few)(seg));
  return decoded(like) === target ? like : write(angled ? few : every);
}

/**
 * Surgically rewrite link targets inside a Markdown document without altering
 * any surrounding bytes, front matter, code blocks, line endings, or unknown syntax.
 *
 * `rewriter(link)` returns `null | undefined` to leave unchanged, or
 * `{ target: string }` to replace ONLY the link's target path portion.
 * `edits` says what went where: [{ start, end, replacement }], the last first.
 */
/**
 * When a note opens (after optional front matter and blank lines) with a level-1 heading
 * whose text IS `oldName`, replace ONLY that heading's words with `newName`.
 * Preserves front matter, line endings, trailing `#`, and everything else byte-for-byte.
 * Leaves any heading that says something else (or any deeper heading / non-heading first block) untouched.
 */
export function renameLeadingHeading(content, oldName, newName) {
  const src = String(content || '');
  const oldClean = String(oldName || '').trim().normalize('NFC');
  const newClean = String(newName || '').trim();
  if (!oldClean || !newClean || oldClean === newClean.normalize('NFC')) {
    return { content: src, changed: false };
  }
  const { bodyOffset } = parseFrontMatter(src);
  let pos = bodyOffset;
  while (pos < src.length) {
    const nl = src.indexOf('\n', pos);
    const end = nl < 0 ? src.length : nl + 1;
    if (/^[ \t]*\r?\n?$/.test(src.slice(pos, end))) {
      pos = end;
      continue;
    }
    break;
  }
  if (pos >= src.length) return { content: src, changed: false };

  const nl = src.indexOf('\n', pos);
  const lineEnd = nl < 0 ? src.length : nl;
  const rawLine = src.slice(pos, lineEnd);
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

  const atx = /^( {0,3}#[ \t]+)(.+?)([ \t]+#+)?([ \t]*)$/.exec(line);
  if (atx) {
    if (atx[2].trim().normalize('NFC') !== oldClean) return { content: src, changed: false };
    const replacement = `${atx[1]}${newClean}${atx[3] || ''}${atx[4]}`;
    return {
      content: src.slice(0, pos) + replacement + src.slice(pos + line.length),
      changed: true,
    };
  }

  if (nl >= 0 && !/^\s*(?:[#>|]|[*+-](?:\s|$)|\d+\.)/.test(line)) {
    const nextStart = nl + 1;
    const nextNl = src.indexOf('\n', nextStart);
    const nextEnd = nextNl < 0 ? src.length : nextNl;
    const nextLine = src.slice(nextStart, nextEnd).replace(/\r$/, '');
    if (/^ {0,3}={3,}[ \t]*$/.test(nextLine) && line.trim().normalize('NFC') === oldClean) {
      const lead = line.slice(0, line.length - line.trimStart().length);
      const trail = line.slice(line.trimEnd().length);
      const replacement = `${lead}${newClean}${trail}`;
      return {
        content: src.slice(0, pos) + replacement + src.slice(pos + line.length),
        changed: true,
      };
    }
  }

  return { content: src, changed: false };
}

function escapeYamlWiki(val, yamlQuote) {
  if (yamlQuote === "'") return val.replace(/'/g, "''");
  if (yamlQuote === '"') return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return val;
}

function encodeSubpathLike(origHash, nextSubpath, angled) {
  const segs = nextSubpath.split('#');
  const origSegs = origHash.split('#');
  return segs.map((seg, i) => addressLike(origSegs[i] ?? origHash, seg, angled)).join('#');
}

export function rewriteLinksInMarkdown(content, rewriter) {
  const text = String(content || '');
  const parsed = parseMarkdown(text);
  const edits = [];
  let linksChanged = 0;

  for (const link of parsed.links) {
    if (link.external) continue;
    const result = rewriter(link);
    if (!result) continue;
    const hasTarget = typeof result.target === 'string' && result.target !== link.target;
    const hasSubpath = typeof result.subpath === 'string' && result.subpath !== link.subpath;
    if (!hasTarget && !hasSubpath) continue;

    if (link.kind === 'wikilink' || link.kind === 'embed') {
      let touched = false;
      if (hasTarget) {
        // Preserve leading/trailing whitespace if any, and keep `#subpath` and `|alias` untouched
        const originalSlice = text.slice(link.targetStart, link.targetEnd);
        const leadWs = originalSlice.match(/^\s*/)[0];
        const trailWs = originalSlice.match(/\s*$/)[0];
        edits.push({
          start: link.targetStart,
          end: link.targetEnd,
          replacement: leadWs + escapeYamlWiki(result.target, link.yamlQuote) + trailWs,
        });
        touched = true;
      }
      if (hasSubpath && link.subpathStart != null && link.subpathEnd != null) {
        const originalSub = text.slice(link.subpathStart, link.subpathEnd);
        const leadWs = originalSub.match(/^\s*/)[0];
        const trailWs = originalSub.match(/\s*$/)[0];
        edits.push({
          start: link.subpathStart,
          end: link.subpathEnd,
          replacement: leadWs + escapeYamlWiki(result.subpath, link.yamlQuote) + trailWs,
        });
        touched = true;
      }
      if (touched) linksChanged++;
    } else if (link.kind === 'markdown' || link.kind === 'md-embed' || link.kind === 'md-refdef') {
      const origUrl = text.slice(link.targetStart, link.targetEnd);
      const hashIdx = origUrl.indexOf('#');
      const origPath = hashIdx === -1 ? origUrl : origUrl.slice(0, hashIdx);
      const origHash = hashIdx === -1 ? '' : origUrl.slice(hashIdx + 1);
      const nextPath = hasTarget ? addressLike(origPath, result.target, link.angled) : origPath;
      const nextSuffix = hashIdx === -1 ? '' : '#' + (hasSubpath ? encodeSubpathLike(origHash, result.subpath, link.angled) : origHash);
      const replacement = nextPath + nextSuffix;
      if (replacement !== origUrl) {
        edits.push({
          start: link.targetStart,
          end: link.targetEnd,
          replacement,
        });
        linksChanged++;
      }
    }
  }

  if (edits.length === 0) {
    return { content: text, changes: 0, edits };
  }

  // Apply edits in descending offset order so earlier offsets stay valid
  edits.sort((a, b) => b.start - a.start);
  let out = text;
  for (const edit of edits) {
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
  }
  return { content: out, changes: linksChanged, edits };
}
