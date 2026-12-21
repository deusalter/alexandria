import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { createCslProcessor } from './csl-engine.mjs';
import { getStyleXml } from './styles.mjs';

const AGENT_HANDLES = new Set(['claude', 'codex', 'antigravity']);

const LOCATOR_LABEL_PATTERNS = [
  [/^(?:pp?\.|pages?)\s*/i, 'page'],
  [/^(?:chs?\.|chap(?:ter)?s?\.?)\s*/i, 'chapter'],
  [/^(?:secs?\.|sect(?:ion)?s?\.?|§§?)\s*/i, 'section'],
  [/^(?:paras?\.|paragraphs?\.?|¶¶?)\s*/i, 'paragraph'],
  [/^(?:ll?\.|lines?)\s*/i, 'line'],
  [/^(?:bks?\.|books?)\s*/i, 'book'],
  [/^(?:pts?\.|parts?)\s*/i, 'part'],
  [/^(?:vols?\.|volumes?)\s*/i, 'volume'],
  [/^(?:nn?\.|notes?)\s*/i, 'note'],
  [/^(?:fols?\.|folios?)\s*/i, 'folio'],
  [/^(?:vv?\.|verses?)\s*/i, 'verse'],
  [/^(?:figs?\.|figures?)\s*/i, 'figure'],
  [/^(?:cols?\.|columns?)\s*/i, 'column'],
  [/^(?:nos?\.|numbers?)\s*/i, 'number'],
  [/^(?:s\.vv?\.|sub\s+verb(?:o|is))\s*/i, 'sub-verbo'],
];

// Pattern for a locator token such as "274b", "42-45", "42–45", "iv-vi", "X.viii", "274b–275a", "3.2.1"
const BARE_LOCATOR_RE = /^([0-9]+(?:[a-zA-Z]|(?:\.[0-9a-zA-Z]+)*)?(?:\s*[-–—]\s*[0-9]+(?:[a-zA-Z]|(?:\.[0-9a-zA-Z]+)*)?)?(?:\s*ff\.?)?|[ivxlcdmIVXLCDM]+(?:\.[ivxlcdmIVXLCDM0-9]+)*(?:\s*[-–—]\s*[ivxlcdmIVXLCDM]+(?:\.[ivxlcdmIVXLCDM0-9]+)*)?)(?:\s*,\s*(.*))?$/;

/**
 * Parse locator + suffix from the text following a citation key inside brackets.
 */
function parseLocatorAndSuffix(afterKeyRaw) {
  let rest = String(afterKeyRaw || '').trim();
  if (!rest) return { locator: '', label: 'page', suffix: '' };

  if (rest.startsWith(',')) {
    rest = rest.slice(1).trim();
  }
  if (!rest) return { locator: '', label: 'page', suffix: '' };

  // Explicit locator label (e.g. "p. 42", "pp. 42-45", "ch. 42, on whiteness")
  for (const [regex, label] of LOCATOR_LABEL_PATTERNS) {
    const m = regex.exec(rest);
    if (m) {
      const afterLabel = rest.slice(m[0].length).trim();
      const valMatch = /^([^,;]+?)(?:\s*,\s*(.*))?$/.exec(afterLabel);
      if (valMatch && valMatch[1].trim()) {
        return {
          locator: valMatch[1].trim(),
          label,
          suffix: (valMatch[2] || '').trim(),
        };
      }
      return { locator: afterLabel, label, suffix: '' };
    }
  }

  // Bare locator (e.g. "274b", "42-45", "X.viii", "274b, for the myth of Theuth")
  const bareMatch = BARE_LOCATOR_RE.exec(rest);
  if (bareMatch && bareMatch[1]) {
    return {
      locator: bareMatch[1].trim(),
      label: 'page',
      suffix: (bareMatch[2] || '').trim(),
    };
  }

  return { locator: '', label: 'page', suffix: rest };
}

/**
 * Parse one semicolon-separated citation item inside a bracketed cluster.
 */
function parseClusterSegment(segment) {
  const s = String(segment || '').trim();
  if (!s) return null;

  // Match optional prefix, optional "-", "@key" or "@{key}", and trailing locator/suffix.
  const m = /^([\s\S]*?)(?:^|(?<=[\s(\[]))(-?)@(?:([a-zA-Z0-9][a-zA-Z0-9_.:-]*[a-zA-Z0-9]|[a-zA-Z0-9])|\{([^}\r\n]+)\})([\s\S]*)$/.exec(s);
  if (!m) return null;

  const prefix = m[1].trim();
  const suppressAuthor = m[2] === '-';
  const key = (m[3] || m[4] || '').trim();
  if (!key) return null;

  const afterKey = m[5] || '';
  const { locator, label, suffix } = parseLocatorAndSuffix(afterKey);

  return {
    key,
    prefix,
    suffix,
    locator,
    label,
    suppressAuthor,
  };
}

/**
 * Compute sorted, non-overlapping ignored ranges (code fences, inline code spans, HTML comments)
 * using exact UTF-16 code unit offsets into `markdown`.
 */
function findIgnoredRanges(markdown) {
  const ranges = [];
  const len = markdown.length;
  let i = 0;

  while (i < len) {
    // 1. Fenced code block at start of line (``` or ~~~)
    if (i === 0 || markdown[i - 1] === '\n') {
      let lineStart = i;
      let j = i;
      let spaces = 0;
      while (j < len && markdown[j] === ' ' && spaces < 3) {
        j += 1;
        spaces += 1;
      }
      if (j + 2 < len && (markdown[j] === '`' || markdown[j] === '~')) {
        const fenceChar = markdown[j];
        let fenceLen = 0;
        while (j + fenceLen < len && markdown[j + fenceLen] === fenceChar) fenceLen += 1;
        if (fenceLen >= 3) {
          let nl = markdown.indexOf('\n', j + fenceLen);
          if (nl === -1) {
            ranges.push([lineStart, len]);
            break;
          }
          let scan = nl + 1;
          let closed = false;
          while (scan < len) {
            let k = scan;
            let sp = 0;
            while (k < len && markdown[k] === ' ' && sp < 3) {
              k += 1;
              sp += 1;
            }
            let closeLen = 0;
            while (k + closeLen < len && markdown[k + closeLen] === fenceChar) closeLen += 1;
            const lineEnd = markdown.indexOf('\n', scan);
            const afterFence = markdown.slice(k + closeLen, lineEnd === -1 ? len : lineEnd);
            if (closeLen >= fenceLen && /^\s*$/.test(afterFence)) {
              const endOffset = lineEnd === -1 ? len : lineEnd + 1;
              ranges.push([lineStart, endOffset]);
              i = endOffset;
              closed = true;
              break;
            }
            if (lineEnd === -1) break;
            scan = lineEnd + 1;
          }
          if (closed) continue;
          ranges.push([lineStart, len]);
          break;
        }
      }
    }

    // 2. HTML comment <!-- ... -->
    if (markdown[i] === '<' && markdown.startsWith('<!--', i)) {
      const end = markdown.indexOf('-->', i + 4);
      const endOffset = end === -1 ? len : end + 3;
      ranges.push([i, endOffset]);
      i = endOffset;
      continue;
    }

    // 3. Inline code span (`...`, ``...``)
    if (markdown[i] === '`') {
      let tickLen = 0;
      while (i + tickLen < len && markdown[i + tickLen] === '`') tickLen += 1;
      const closeDelim = '`'.repeat(tickLen);
      let searchFrom = i + tickLen;
      let found = -1;
      while (searchFrom < len) {
        const idx = markdown.indexOf(closeDelim, searchFrom);
        if (idx === -1) break;
        // Must be exact tick count (not part of a longer run)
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
 * Parse all Pandoc-compatible citations in `markdown`.
 * Returns exact UTF-16 `start` and `end` offsets into the unmodified `markdown` string.
 * Never mutates `markdown`.
 *
 * Options:
 * - knownKeys: optional Set<string> used to resolve bare narrative `@key` citations safely
 *   (bracketed `[@key]` citations are ALWAYS parsed even if the key is missing so missing keys are reported).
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

    // Escaped character (e.g. \[@not-a-cite] or \@not-a-cite)
    if (ch === '\\' && i + 1 < len) {
      i += 2;
      continue;
    }

    // 1. Bracketed citation cluster: [@key, ...] or [see @key1; cf. @key2]
    if (ch === '[') {
      // Find matching closing ']' on same paragraph (no unescaped newline-blank-line break)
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
          // Nested '[' means outer '[' wasn't a citation bracket
          break;
        } else if (c === '\n' && text[j + 1] === '\n') {
          break;
        }
        j += 1;
      }

      if (close !== -1) {
        if (text[close + 1] === '(') {
          // Markdown link [label](url): skip past the entire link so @key inside link text isn't matched as narrative.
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
    // Only matched when `knownKeys` contains `key` and `key` is not an agent handle.
    if (ch === '@' && knownKeys && knownKeys.size > 0) {
      const prev = i > 0 ? text[i - 1] : '';
      const validBefore = !prev || !/[a-zA-Z0-9_.-]/.test(prev);
      if (validBefore) {
        const keyMatch = /^@([a-zA-Z0-9][a-zA-Z0-9_.:-]*[a-zA-Z0-9]|[a-zA-Z0-9])/.exec(text.slice(i));
        if (keyMatch) {
          let key = keyMatch[1];
          // Trim trailing sentence punctuation (e.g. "@plato-phaedrus." or "@plato-phaedrus:")
          while (key.length > 1 && /[.:]$/.test(key) && !knownKeys.has(key)) {
            key = key.slice(0, -1);
          }
          if (!AGENT_HANDLES.has(key.toLowerCase()) && knownKeys.has(key)) {
            let endPos = i + 1 + key.length;
            let locator = '';
            let label = 'page';
            let suffix = '';

            // Optional trailing locator bracket: @plato-phaedrus [274b]
            const afterSlice = text.slice(endPos);
            const locBracket = /^(\s*)\[([^\[\]\n]+)\]/.exec(afterSlice);
            if (locBracket && afterSlice[locBracket[0].length] !== '(') {
              const parsedLoc = parseLocatorAndSuffix(locBracket[2]);
              locator = parsedLoc.locator;
              label = parsedLoc.label;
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
 * Render all citations and bibliography for a Markdown text string synchronously (when `styleXml` is provided).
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
  } = {}
) {
  const t0 = performance.now();
  const text = String(markdown ?? '');
  const startNote = Number.isInteger(Number(firstNote)) && Number(firstNote) >= 1 ? Number(firstNote) : 1;

  const sourceMap = sources instanceof Map
    ? sources
    : new Map((Array.isArray(sources) ? sources : Object.values(sources || {})).filter(Boolean).map((s) => [s.id, s]));

  const knownKeys = new Set(sourceMap.keys());
  const parsedClusters = parseCitations(text, { knownKeys });

  const processor = createCslProcessor({
    styleXml,
    styleId,
    sources: sourceMap,
    localeXml,
  });

  const isNoteStyle = processor.style.isNoteStyle;
  const missingSet = new Set();
  const renderedCitations = [];
  const notes = [];
  let noteCounter = startNote;

  for (const cluster of parsedClusters) {
    const itemsWithStatus = cluster.items.map((it) => {
      const missing = !sourceMap.has(it.key);
      if (missing) missingSet.add(it.key);
      return { ...it, missing };
    });

    const formatted = processor.formatCitationCluster(itemsWithStatus, { inText: cluster.inText });

    if (isNoteStyle) {
      const noteNumber = noteCounter++;
      notes.push({
        number: noteNumber,
        text: formatted.text,
        html: formatted.html,
        runs: formatted.runs,
        citationIndex: cluster.index,
      });

      const inlineMarker = cluster.inText && itemsWithStatus.length === 1 && !itemsWithStatus[0].missing
        ? `${formatInlineAuthorForNote(sourceMap.get(itemsWithStatus[0].key))}${toSuperscript(noteNumber)}`
        : String(noteNumber);

      renderedCitations.push({
        index: cluster.index,
        start: cluster.start,
        end: cluster.end,
        raw: cluster.raw,
        inText: cluster.inText,
        items: itemsWithStatus,
        label: inlineMarker,
        text: formatted.text,
        html: formatted.html,
        runs: formatted.runs,
        noteNumber,
        noteText: formatted.text,
        noteHtml: formatted.html,
        noteRuns: formatted.runs,
      });
    } else {
      renderedCitations.push({
        index: cluster.index,
        start: cluster.start,
        end: cluster.end,
        raw: cluster.raw,
        inText: cluster.inText,
        items: itemsWithStatus,
        label: formatted.text,
        text: formatted.text,
        html: formatted.html,
        runs: formatted.runs,
        noteNumber: null,
        noteText: null,
        noteHtml: null,
        noteRuns: null,
      });
    }
  }

  const bibliography = processor.formatBibliography();

  // Build convenience renderedMarkdown and renderedHtml by splicing from right to left
  let renderedMarkdown = text;
  let renderedHtml = text;
  for (let idx = renderedCitations.length - 1; idx >= 0; idx--) {
    const c = renderedCitations[idx];
    const mdReplacement = isNoteStyle
      ? (c.inText ? `${c.label.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/, '')}[^${c.noteNumber}]` : `[^${c.noteNumber}]`)
      : c.text;
    const htmlReplacement = isNoteStyle
      ? (c.inText
        ? `${escapeHtmlInline(c.label.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/, ''))}<sup class="ax-cite-note" data-note="${c.noteNumber}">${c.noteNumber}</sup>`
        : `<sup class="ax-cite-note" data-note="${c.noteNumber}">${c.noteNumber}</sup>`)
      : `<span class="ax-cite">${c.html}</span>`;

    renderedMarkdown = renderedMarkdown.slice(0, c.start) + mdReplacement + renderedMarkdown.slice(c.end);
    renderedHtml = renderedHtml.slice(0, c.start) + htmlReplacement + renderedHtml.slice(c.end);
  }

  return {
    style: processor.style,
    firstNote: startNote,
    nextNote: noteCounter,
    citations: renderedCitations,
    notes,
    bibliography,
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
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
  });
}

async function loadArchiveSourcesMap(archiveDir) {
  const map = new Map();
  // Support both <archive>/scholar/sources/ and <archive>/sources/ (aligned with export)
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
        const data = await readJsonIfExists(safeResolve(dir, d.name), null);
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          const id = data.id || path.basename(d.name, '.json');
          map.set(id, { ...data, id });
        }
      } catch {
        // Ignore malformed source JSON files
      }
    }
  }
  return map;
}

/**
 * Compute starting note number for a chapter by counting citations in earlier chapters of a manuscript.
 */
export async function computeFirstNoteForChapter(archiveDir, manuscriptId, chapterId, knownKeys) {
  if (!archiveDir || !manuscriptId || !chapterId) return 1;
  const msDir = safeResolve(archiveDir, 'manuscripts', manuscriptId);
  const meta = await readJsonIfExists(safeResolve(msDir, 'manuscript.json'), null);
  if (!meta || !Array.isArray(meta.chapters)) return 1;

  const sorted = [...meta.chapters].sort((a, b) => (Number(a.n) || 0) - (Number(b.n) || 0));
  let noteOffset = 1;
  for (const ch of sorted) {
    if (ch.id === chapterId || String(ch.n) === String(chapterId)) {
      break;
    }
    if (!ch.file) continue;
    try {
      const md = await fs.readFile(safeResolve(msDir, ch.file), 'utf8');
      const cites = parseCitations(md, { knownKeys });
      noteOffset += cites.length;
    } catch {
      // Skip unreadable chapter
    }
  }
  return noteOffset;
}

/**
 * Render citations for a chapter or markdown buffer against an archive's sources and styles.
 * Supports explicit `firstNote`, or computes it automatically when `manuscriptId` and `chapterId` are provided.
 */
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
  if (resolvedFirstNote == null && manuscriptId && chapterId) {
    resolvedFirstNote = await computeFirstNoteForChapter(archiveDir, manuscriptId, chapterId, knownKeys);
  }
  return renderManuscriptCitations(markdown, {
    sources,
    styleId,
    firstNote: resolvedFirstNote ?? 1,
    archiveDir,
  });
}
