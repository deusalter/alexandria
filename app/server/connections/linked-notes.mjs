// Linked notes loader, paragraph extractor, link-graph resolver, and fast rebuildable cache
// for Alexandria connections (`<archive>/memory/notes/**`, ids `note:<relPath>`).
//
// Invariants:
// - Never alters or rewrites any note file.
// - Every extracted paragraph keeps exact UTF-16 `start..end` offsets into the raw file on disk
//   so `rawFile.slice(start, end) === quote` always holds verbatim.
// - Already-linked notes (`[[wikilinks]]` and `[md](links.md)`, in either direction) are tracked
//   so two notes that already link to each other are never surfaced as a discovery.
// - Disposably cached at `<archive>/.alexandria/connections-notes-cache.json` (delete and rebuild).
// - Stays fast at 2,000 and 10,000 notes via bounded parallel IO, light pre-filtering, and
//   folder-stratified unit selection (while always loading explicitly requested refs in full).

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { atomicWriteFile, ensureDir, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { nameOfNote, parseFrontMatter } from '../notes/markdown.mjs';
import { given } from '../../ui/desk/withheld.js';
import { wordsOnly } from '../../ui/js/mind/drawing-read.js';
import { safePath } from '../notes/safe-names.mjs';
import { noteIndexDbPath, notesRootDir } from '../notes/index-db.mjs';
import { normalizeNotePath } from '../notes/privacy.mjs';
import {
  canonicalPairKey,
  countWords,
  createYieldBudget,
  extractContentTokens,
  isBoilerplateBlock,
} from './text-utils.mjs';

const CACHE_VERSION = 6;
const CACHE_REL = ['.alexandria', 'connections-notes-cache.json'];
const WALK_CONCURRENCY = 16;
const READ_CONCURRENCY = 16;
const MAX_SCAN_READ_BYTES = 192 * 1024; // Covers up to ~28,000 words per note while guarding multi-MB files
const MAX_FULL_READ_BYTES = 8 * 1024 * 1024;
const MAX_CACHED_PARAS_PER_NOTE = 8;
const MAX_EXPLICIT_PARAS_PER_NOTE = 60;
const DEFAULT_MAX_LINKED_NOTE_UNITS = 3000;

const SUPPORTED_EXTS = new Set(['.md', '.markdown', '.txt']);
const MARKDOWN_EXTS = new Set(['.md', '.markdown']);
const EXTERNAL_LINK_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

const PROSE_HINT_RE = /\b(?:because|therefore|however|although|though|yet|instead|rather|never|always|means|argues|suggests|paradox|memory|truth|question|wonder|contrasts|reminds|unlike)\b/gi;

function shortContentHash(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex').slice(0, 12);
}

export function isLinkedNoteRef(ref) {
  return typeof ref === 'string' && ref.trim().startsWith('note:');
}

export function isLinkedNoteFolderRef(ref) {
  return typeof ref === 'string' && ref.trim().startsWith('note-folder:');
}

export function normalizeLinkedNoteRef(rawRef) {
  if (typeof rawRef !== 'string') return null;
  const trimmed = rawRef.trim();
  if (!trimmed.startsWith('note:')) return null;
  try {
    const rel = normalizeNotePath(trimmed.slice('note:'.length));
    return `note:${rel}`;
  } catch {
    return null;
  }
}

export function linkedNotePairKey(refA, refB) {
  const a = String(refA || '').trim().toLowerCase();
  const b = String(refB || '').trim().toLowerCase();
  return canonicalPairKey(a, b);
}

export function isNotesAlreadyLinked(linkedNotePairs, refA, refB) {
  if (!linkedNotePairs || linkedNotePairs.size === 0) return false;
  if (!isLinkedNoteRef(refA) || !isLinkedNoteRef(refB)) return false;
  return linkedNotePairs.has(linkedNotePairKey(refA, refB));
}

function parseYearFromMeta(fmData, relPath, mtimeMs) {
  for (const key of ['date', 'updated', 'created']) {
    const val = fmData?.[key];
    if (typeof val === 'string') {
      const m = /^(\d{4})\b/.exec(val.trim());
      if (m) {
        const y = Number(m[1]);
        if (y >= 1000 && y <= 2999) return y;
      }
    } else if (typeof val === 'number' && val >= 1000 && val <= 2999) {
      return Math.floor(val);
    }
  }
  const base = path.posix.basename(relPath);
  const dm = /\b(19\d{2}|20\d{2})-\d{2}-\d{2}\b/.exec(base);
  if (dm) return Number(dm[1]);
  if (Number.isFinite(mtimeMs) && mtimeMs > 0) {
    const y = new Date(mtimeMs).getFullYear();
    if (y >= 1970 && y <= 2999) return y;
  }
  return null;
}

function parseAliasesFromMeta(fmData) {
  if (!fmData || typeof fmData !== 'object') return [];
  const raw = fmData.aliases ?? fmData.alias;
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 20);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
  }
  return [];
}

/**
 * Linear O(N) inline code stripper (zero regex or quadratic backtracking on pathological lines).
 */
function stripInlineCode(line) {
  if (!line.includes('`')) return line;
  const len = line.length;
  const unclosedTickCounts = new Set();
  let out = '';
  let i = 0;
  while (i < len) {
    if (line.charCodeAt(i) !== 96) {
      const next = line.indexOf('`', i);
      if (next === -1) {
        out += line.slice(i);
        break;
      }
      out += line.slice(i, next);
      i = next;
    }
    let tickEnd = i;
    while (tickEnd < len && line.charCodeAt(tickEnd) === 96) tickEnd++;
    const tickCount = tickEnd - i;
    const fence = line.slice(i, tickEnd);
    if (unclosedTickCounts.has(tickCount)) {
      out += fence;
      i = tickEnd;
      continue;
    }
    let search = tickEnd;
    let found = -1;
    while (search < len) {
      const idx = line.indexOf(fence, search);
      if (idx === -1) break;
      const beforeOk = idx === 0 || line.charCodeAt(idx - 1) !== 96;
      const afterOk = idx + tickCount >= len || line.charCodeAt(idx + tickCount) !== 96;
      if (beforeOk && afterOk) {
        found = idx;
        break;
      }
      search = idx + 1;
    }
    if (found !== -1) {
      out += ' ';
      i = found + tickCount;
    } else {
      unclosedTickCounts.add(tickCount);
      out += fence;
      i = tickEnd;
    }
  }
  return out;
}

function addCleanMarkdownTarget(rawTarget, outSet) {
  let target = String(rawTarget || '').trim();
  if (!target) return;
  if (target.startsWith('<')) {
    const close = target.indexOf('>');
    if (close > 1) target = target.slice(1, close).trim();
  } else {
    let sp = -1;
    for (let k = 0; k < target.length; k++) {
      const c = target.charCodeAt(k);
      if (c === 32 || c === 9) { sp = k; break; }
    }
    if (sp > 0) target = target.slice(0, sp);
  }
  if (!target || EXTERNAL_LINK_RE.test(target)) return;
  const hash = target.indexOf('#');
  if (hash !== -1) target = target.slice(0, hash);
  const q = target.indexOf('?');
  if (q !== -1) target = target.slice(0, q);
  try {
    target = decodeURIComponent(target);
  } catch {}
  target = target.trim();
  if (target) outSet.add(target);
}

/**
 * Linear O(N) extraction of wikilinks (`[[target]]`), inline Markdown links (`[label](target)`),
 * and Markdown reference-link definitions (`[label]: target`) with zero catastrophic backtracking.
 */
function extractRawLinksFromLine(line, outSet) {
  if (!line) return;
  const hasWiki = line.includes('[[');
  const hasMd = line.includes('](');
  const hasRefDef = line.includes(']:');
  if (!hasWiki && !hasMd && !hasRefDef) return;

  // 1. Markdown reference link definition: `[label]: target "optional title"` (skip footnote defs `[^id]:`)
  if (hasRefDef) {
    let p = 0;
    while (p < line.length && p < 3 && (line[p] === ' ' || line[p] === '\t')) p++;
    if (line[p] === '[' && line[p + 1] !== '^') {
      const closeBracket = line.indexOf(']:', p + 1);
      if (closeBracket > p + 1 && closeBracket - p <= 240) {
        const nextOpen = line.indexOf('[', p + 1);
        if (nextOpen === -1 || nextOpen > closeBracket) {
          const afterColon = line.slice(closeBracket + 2);
          if (/^[ \t]+\S/.test(afterColon)) {
            addCleanMarkdownTarget(afterColon, outSet);
          }
        }
      }
    }
  }

  if (!hasWiki && !hasMd) return;
  const cleaned = stripInlineCode(line);
  const len = cleaned.length;

  // 2. Obsidian wikilinks: `[[Target#Heading|Alias]]` or `[[Target\|Alias]]` (strict O(N))
  if (hasWiki) {
    let i = 0;
    let cachedClose = -2;
    while (i < len) {
      const open = cleaned.indexOf('[[', i);
      if (open === -1) break;
      if (open > 0 && cleaned.charCodeAt(open - 1) === 92 /* \ */) {
        i = open + 2;
        continue;
      }
      if (cachedClose !== -1 && cachedClose < open + 2) {
        cachedClose = cleaned.indexOf(']]', open + 2);
      }
      if (cachedClose === -1) break;
      const nested = cleaned.indexOf('[[', open + 2);
      if (nested !== -1 && nested < cachedClose) {
        i = nested;
        continue;
      }
      let target = cleaned.slice(open + 2, cachedClose);
      const escPipe = target.indexOf('\\|');
      if (escPipe !== -1) target = target.slice(0, escPipe);
      const pipe = target.indexOf('|');
      if (pipe !== -1) target = target.slice(0, pipe);
      const hash = target.indexOf('#');
      if (hash !== -1) target = target.slice(0, hash);
      target = target.trim();
      if (target) outSet.add(target);
      i = cachedClose + 2;
    }
  }

  // 3. Inline Markdown links: `[Label](path.md#frag "title")` (strict O(N) bracket stack)
  if (hasMd) {
    const bracketStack = [];
    let cachedCloseParen = -2;
    let i = 0;
    while (i < len) {
      const ch = cleaned.charCodeAt(i);
      if (ch === 92 /* \ */) {
        i += 2;
        continue;
      }
      if (ch === 91 /* [ */) {
        bracketStack.push(i);
        i++;
        continue;
      }
      if (ch !== 93 /* ] */) {
        i++;
        continue;
      }
      const closeBracket = i;
      const openBracket = bracketStack.pop();
      i++;
      if (openBracket === undefined) continue;
      if (closeBracket + 1 >= len || cleaned.charCodeAt(closeBracket + 1) !== 40 /* ( */) continue;
      if (openBracket > 0 && cleaned.charCodeAt(openBracket - 1) === 91) continue;
      if (openBracket + 1 < len && cleaned.charCodeAt(openBracket + 1) === 91) continue;

      const destStart = closeBracket + 2;
      if (cachedCloseParen !== -1 && cachedCloseParen < destStart) {
        cachedCloseParen = cleaned.indexOf(')', destStart);
      }
      if (cachedCloseParen === -1) continue;

      let closeParen = -1;
      if (cleaned.charCodeAt(destStart) === 60 /* < */) {
        const closeAngle = cleaned.indexOf('>', destStart + 1);
        if (closeAngle !== -1) closeParen = cleaned.indexOf(')', closeAngle + 1);
      } else {
        closeParen = cachedCloseParen;
      }
      if (closeParen !== -1) {
        addCleanMarkdownTarget(cleaned.slice(destStart, closeParen), outSet);
        i = closeParen + 1;
      }
    }
  }
}

function isEscapedAt(line, idx) {
  let bs = 0;
  for (let k = idx - 1; k >= 0 && line.charCodeAt(k) === 92 /* \ */; k--) bs++;
  return (bs & 1) === 1;
}

/**
 * Strip optional blockquote (`>`) and list-item (`- `, `* `, `+ `, `1. `, `1) `) markers
 * so fences inside list items, blockquotes, or indented blocks are matched accurately.
 */
function stripBlockContainerPrefix(rawLine) {
  let s = String(rawLine || '');
  // Strip repeated leading blockquote markers + spaces
  while (true) {
    const m = /^[ \t]*>[ \t]?/.exec(s);
    if (!m) break;
    s = s.slice(m[0].length);
  }
  // Strip a single list-item marker (`1. `, `1) `, `- `, `* `, `+ `) if present
  const lm = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/.exec(s);
  if (lm) s = s.slice(lm[0].length);
  return s.trim();
}

/**
 * Match a CommonMark fenced code opener (` ```info ` or ` ~~~info `), rejecting inline
 * triple-backtick code spans like ```` ```ls -la``` lists files ```` (CommonMark forbids
 * backticks inside a backtick fence's info string).
 */
function matchFenceOpen(rawLine) {
  const s = stripBlockContainerPrefix(rawLine);
  const m = /^(`{3,}|~{3,})(.*)$/.exec(s);
  if (!m) return null;
  const ch = m[1][0];
  const rest = m[2];
  if (ch === '`' && rest.includes('`')) return null;
  return { char: ch, len: m[1].length };
}

/**
 * Match a closing code fence line (only `fenceChar` repeated >= `fenceLen`, optional trailing whitespace).
 */
function matchFenceClose(rawLine, fenceChar, fenceLen) {
  let s = String(rawLine || '');
  while (true) {
    const m = /^[ \t]*>[ \t]?/.exec(s);
    if (!m) break;
    s = s.slice(m[0].length);
  }
  s = s.trim();
  if (s.length < fenceLen || s[0] !== fenceChar) return false;
  for (let k = 0; k < s.length; k++) {
    if (s[k] !== fenceChar) return false;
  }
  return true;
}

/** How many quote marks a line starts with (at most `most`), what is after them, and the column its words start in. */
function inContainers(rawLine, most = Infinity) {
  let s = String(rawLine || '');
  let depth = 0;
  for (let m; depth < most && (m = /^[ \t]*>[ \t]?/.exec(s)); depth++) s = s.slice(m[0].length);
  return { depth, rest: s, column: columnAfter(/^[ \t]*/.exec(s)[0]) };
}

/** The column that follows `before`, a tab reaching the next fourth one. */
function columnAfter(before) {
  let column = 0;
  for (const ch of before) column += ch === '\t' ? 4 - (column % 4) : 1;
  return column;
}

/** Keeps `lists`, the list items a line is in (innermost last), and says where the innermost one's words begin. */
function followLists(lists, rawLine) {
  const { depth, rest, column } = inContainers(rawLine);
  if (rest.trim()) {
    while (lists.length) {
      const top = lists[lists.length - 1];
      if (top.depth > depth || (top.depth === depth && top.column > column)) lists.pop();
      else break;
    }
    const marker = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/.exec(rest);
    if (marker) lists.push({ depth, column: columnAfter(marker[0]) });
  }
  const top = lists[lists.length - 1];
  return { depth, column: top && top.depth === depth ? top.column : 0 };
}

/**
 * Strip HTML (`<!-- ... -->`) and Obsidian (`%% ... %%`) comments from one line in strict O(N),
 * tracking multi-line comment state so links or text after a closed comment on the same line
 * are preserved while links inside comments are ignored.
 *
 * - Ignores `<!--` and `%%` that appear inside unescaped closed inline code spans (`` `<!--` ``, `` `%%` ``).
 * - Escaped backticks (`` \` ``) do not open inline code spans.
 * - When `ignoreUnclosed` is true (used for link discovery), does not open a comment unless a
 *   matching closing delimiter exists later in the document (`lastHtmlClose` / `lastObsClose`),
 *   so an unclosed marker never hides subsequent links.
 * - When `ignoreUnclosed` is false (used for agent prompt stripping and heading/paragraph prose),
 *   strips unclosed comments through end-of-file so hidden notes never leak.
 */
function stripCommentsFromLine(line, state, {
  lineStartOffset = 0,
  ignoreUnclosed = false,
  lastHtmlClose = -1,
  lastObsClose = -1,
} = {}) {
  if (!state.inHtmlComment && !state.inObsComment && !line.includes('<!--') && !line.includes('%%')) {
    return line;
  }
  const len = line.length;
  const unclosedTicks = new Set();
  let out = '';
  let i = 0;
  let nextHtml = -2;
  let nextObs = -2;
  let nextTick = -2;
  while (i < len) {
    if (state.inHtmlComment) {
      const end = line.indexOf('-->', i);
      if (end === -1) return out;
      state.inHtmlComment = false;
      out += ' ';
      i = end + 3;
      continue;
    }
    if (state.inObsComment) {
      const end = line.indexOf('%%', i);
      if (end === -1) return out;
      state.inObsComment = false;
      out += ' ';
      i = end + 2;
      continue;
    }
    if (nextHtml !== -1 && nextHtml < i) nextHtml = line.indexOf('<!--', i);
    if (nextObs !== -1 && nextObs < i) nextObs = line.indexOf('%%', i);
    if (nextTick !== -1 && nextTick < i) nextTick = line.indexOf('`', i);

    let nextPos = -1;
    let kind = null;
    if (nextTick !== -1) {
      nextPos = nextTick;
      kind = 'tick';
    }
    if (nextHtml !== -1 && (nextPos === -1 || nextHtml < nextPos)) {
      nextPos = nextHtml;
      kind = 'html';
    }
    if (nextObs !== -1 && (nextPos === -1 || nextObs < nextPos)) {
      nextPos = nextObs;
      kind = 'obs';
    }
    if (nextPos === -1) {
      out += line.slice(i);
      break;
    }

    if (kind === 'tick') {
      // Escaped backtick (`\``) is literal punctuation, NOT an inline code opener
      if (isEscapedAt(line, nextPos)) {
        out += line.slice(i, nextPos + 1);
        i = nextPos + 1;
        continue;
      }
      out += line.slice(i, nextPos);
      let tickEnd = nextPos;
      while (tickEnd < len && line.charCodeAt(tickEnd) === 96) tickEnd++;
      const tickCount = tickEnd - nextPos;
      const fence = line.slice(nextPos, tickEnd);
      if (!unclosedTicks.has(tickCount)) {
        let search = tickEnd;
        let found = -1;
        while (search < len) {
          const idx = line.indexOf(fence, search);
          if (idx === -1) break;
          const beforeOk = idx === 0 || line.charCodeAt(idx - 1) !== 96;
          const afterOk = idx + tickCount >= len || line.charCodeAt(idx + tickCount) !== 96;
          if (beforeOk && afterOk) {
            found = idx;
            break;
          }
          search = idx + 1;
        }
        if (found !== -1) {
          // Copy inline code span verbatim so `<!--` or `%%` inside backticks never opens a comment
          out += line.slice(nextPos, found + tickCount);
          i = found + tickCount;
          continue;
        }
        unclosedTicks.add(tickCount);
      }
      out += fence;
      i = tickEnd;
      continue;
    }

    if (kind === 'html') {
      const absAfterOpen = lineStartOffset + nextPos + 4;
      if (ignoreUnclosed && lastHtmlClose < absAfterOpen) {
        out += line.slice(i, nextPos + 4);
        i = nextPos + 4;
        continue;
      }
      out += line.slice(i, nextPos);
      state.inHtmlComment = true;
      i = nextPos + 4;
    } else {
      const absAfterOpen = lineStartOffset + nextPos + 2;
      if (ignoreUnclosed && lastObsClose < absAfterOpen) {
        out += line.slice(i, nextPos + 2);
        i = nextPos + 2;
        continue;
      }
      out += line.slice(i, nextPos);
      state.inObsComment = true;
      i = nextPos + 2;
    }
  }
  return out;
}

/**
 * Linear O(N) helper to strip wikilink/markdown-link syntax for prose word counting.
 */
function stripLinksForWordCount(text) {
  let out = '';
  const len = text.length;
  let nextWikiClose = -2;
  let nextParenClose = -2;
  let i = 0;
  while (i < len) {
    if (text[i] === '[' && text[i + 1] === '[') {
      if (nextWikiClose !== -1 && nextWikiClose < i + 2) {
        nextWikiClose = text.indexOf(']]', i + 2);
      }
      if (nextWikiClose !== -1) {
        out += ' ';
        i = nextWikiClose + 2;
        continue;
      }
    }
    if (text[i] === ']' && text[i + 1] === '(') {
      if (nextParenClose !== -1 && nextParenClose < i + 2) {
        nextParenClose = text.indexOf(')', i + 2);
      }
      if (nextParenClose !== -1) {
        out += ' ';
        i = nextParenClose + 1;
        continue;
      }
    }
    out += text[i];
    i++;
  }
  return out;
}

function isPureLinkOrListBlock(text, isMarkdown) {
  if (!isMarkdown) return false;
  const lines = text.split(/\r?\n/);
  let listLines = 0;
  for (const l of lines) {
    if (/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/.test(l)) listLines++;
  }
  const proseOnly = stripLinksForWordCount(text)
    .replace(/(?:^|\s)#[A-Za-z0-9_/-]+/g, ' ')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)]|>)[ \t]+/gm, ' ');
  const proseWords = countWords(proseOnly);
  if (proseWords < 4) return true;
  if (listLines >= Math.max(1, Math.ceil(lines.length * 0.7)) && proseWords < 8) return true;
  return false;
}

function computeParaSalience(text, words, isMarkdown) {
  // Prefer crisp medium-length prose paragraphs over link-heavy cross-reference headers
  const lenScore = words >= 24 && words <= 180
    ? 1.0
    : words >= 12 && words <= 280
      ? 0.8
      : words < 12
        ? 0.45
        : 0.6;
  const hints = (text.match(PROSE_HINT_RE) || []).length;
  const hintBonus = Math.min(0.35, hints * 0.1);
  const qBonus = text.includes('?') ? 0.12 : 0;
  let linkPenalty = 0;
  if (isMarkdown) {
    const linkCount = (text.match(/\[\[|\]\(/g) || []).length;
    if (linkCount >= 3) linkPenalty = Math.min(0.45, linkCount * 0.08);
  }
  const hasSentenceEnd = /[.!?]["'”’)\]]*(?:\s|$)/.test(text) ? 0.08 : 0;
  return Math.max(0.05, Math.round((lenScore + hintBonus + qBonus + hasSentenceEnd - linkPenalty) * 1000) / 1000);
}

/**
 * Parse a single note's raw UTF-8 string into title, aliases, raw links, and prose paragraphs
 * with EXACT UTF-16 `start..end` offsets into `raw`.
 */
export function parseLinkedNoteContent(raw, relPath, {
  mtimeMs = 0,
  maxParas = MAX_CACHED_PARAS_PER_NOTE,
  minWords = 6,
  truncated = false,
} = {}) {
  const text = wordsOnly(String(raw || ''), { links: true });
  const folder = path.posix.dirname(relPath) === '.' ? '' : path.posix.dirname(relPath);
  const baseName = path.posix.basename(relPath);
  const ext = path.posix.extname(baseName).toLowerCase();
  const stem = ext ? baseName.slice(0, -ext.length) : baseName;
  const isMarkdown = MARKDOWN_EXTS.has(ext);

  const fm = isMarkdown
    ? parseFrontMatter(text)
    : { hasFrontMatter: false, data: {}, bodyOffset: text.startsWith('\uFEFF') ? 1 : 0 };
  const fmTitle = typeof fm.data?.title === 'string' && fm.data.title.trim() ? fm.data.title.trim() : '';
  const aliases = isMarkdown ? parseAliasesFromMeta(fm.data) : [];
  const year = parseYearFromMeta(fm.data, relPath, mtimeMs);

  let firstHeading = ''; // of the first level: a note that nobody named is called by it
  const rawLinksSet = new Set();
  const rawParas = [];

  // Extract links stored in YAML front matter properties (e.g., `related: "[[two]]"` or list items)
  if (isMarkdown && fm.hasFrontMatter && fm.raw) {
    for (const fmLine of fm.raw.split(/\r?\n/)) {
      const t = fmLine.trim();
      if (!t || t === '---' || t.startsWith('#')) continue;
      extractRawLinksFromLine(fmLine, rawLinksSet);
    }
  }

  // When truncated at MAX_SCAN_READ_BYTES, stop before the last incomplete paragraph boundary
  let scanLimit = text.length;
  if (truncated) {
    const lastBreak = text.lastIndexOf('\n\n');
    if (lastBreak > fm.bodyOffset) scanLimit = lastBreak;
  }

  let pos = Math.max(fm.bodyOffset, getLinkedNoteBodyOffset(text, relPath));
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  // Two independent comment states:
  // - `proseCommentState` (fail-closed: unclosed comments hide headings & paragraphs to EOF)
  // - `linkCommentState` (ignoreUnclosed: unclosed markers never hide later links)
  const proseCommentState = { inHtmlComment: false, inObsComment: false };
  const linkCommentState = { inHtmlComment: false, inObsComment: false };
  const lastHtmlClose = isMarkdown && scanLimit > pos ? text.lastIndexOf('-->', scanLimit - 1) : -1;
  const lastObsClose = isMarkdown && scanLimit > pos ? text.lastIndexOf('%%', scanLimit - 1) : -1;

  let paraStart = -1;
  let paraEnd = -1;
  let paraLineCount = 0;

  const flushParagraph = () => {
    if (paraStart < 0 || paraEnd <= paraStart) {
      paraStart = -1;
      paraEnd = -1;
      paraLineCount = 0;
      return;
    }
    let s = paraStart;
    let e = paraEnd;
    // Trim leading/trailing whitespace while keeping exact offsets into `text`
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    // Strip trailing Obsidian block-id (` ^datum-0001`) by scanning from the end — linear and exact slice!
    if (isMarkdown && e > s) {
      const tailSlice = text.slice(Math.max(s, e - 96), e);
      const bid = /[ \t]+\^[A-Za-z0-9_-]+$/.exec(tailSlice);
      if (bid) {
        e -= bid[0].length;
        while (e > s && /\s/.test(text[e - 1])) e--;
      }
    }
    paraStart = -1;
    paraEnd = -1;
    paraLineCount = 0;

    if (e <= s) return;
    const paraText = text.slice(s, e);
    if (isMarkdown && /^\[\^[^\]\r\n]+\]:/.test(paraText)) return;
    if (isMarkdown && /^!\[\[[^\[\]\r\n]+\]\]$/.test(paraText)) return;
    if (isMarkdown && /^(?:#[A-Za-z0-9_/-]+(?:\s+|$))+$/.test(paraText)) return;
    if (isPureLinkOrListBlock(paraText, isMarkdown)) return;

    const words = countWords(paraText);
    if (words < minWords) return;
    if (minWords >= 6 && isBoilerplateBlock(paraText, { isHuman: true })) return;

    rawParas.push({
      start: s,
      end: e,
      text: paraText,
      words,
      salience: computeParaSalience(paraText, words, isMarkdown),
    });
  };

  while (pos < scanLimit) {
    const nl = text.indexOf('\n', pos);
    const lineEndFull = nl === -1 || nl >= scanLimit ? scanLimit : nl;
    const lineEnd = lineEndFull > pos && text.charCodeAt(lineEndFull - 1) === 13
      ? lineEndFull - 1
      : lineEndFull;
    const line = text.slice(pos, lineEnd);
    const trimmed = line.trim();
    const nextPos = nl === -1 || nl >= scanLimit ? scanLimit : nl + 1;

    if (isMarkdown) {
      // Handle fenced code blocks (only when not currently inside an active prose comment)
      const wasInProseComment = proseCommentState.inHtmlComment || proseCommentState.inObsComment;
      if (!wasInProseComment && inFence) {
        if (matchFenceClose(line, fenceChar, fenceLen)) {
          inFence = false;
        }
        pos = nextPos;
        continue;
      }
      if (!wasInProseComment) {
        const fenceOpen = matchFenceOpen(line);
        if (fenceOpen) {
          flushParagraph();
          inFence = true;
          fenceChar = fenceOpen.char;
          fenceLen = fenceOpen.len;
          pos = nextPos;
          continue;
        }
      }

      // 1. Extract links using `linkCommentState` (ignoreUnclosed: true so unclosed markers never hide links)
      const visibleForLinks = stripCommentsFromLine(line, linkCommentState, {
        lineStartOffset: pos,
        ignoreUnclosed: true,
        lastHtmlClose,
        lastObsClose,
      });
      if (visibleForLinks.trim()) {
        extractRawLinksFromLine(visibleForLinks, rawLinksSet);
      }

      // 2. Strip comments strictly for prose & headings (`ignoreUnclosed: false` so hidden headings/text never leak)
      const visibleForProse = stripCommentsFromLine(line, proseCommentState, {
        lineStartOffset: pos,
        ignoreUnclosed: false,
      });
      const proseTrimmed = visibleForProse.trim();
      if (wasInProseComment || visibleForProse !== line) {
        flushParagraph();
        // If a heading had an inline/trailing comment (`# Shoals <!-- hidden`), still record the clean visible title
        if (!firstHeading && proseTrimmed) {
          const atxClean = /^#[ \t]+/.exec(proseTrimmed);
          if (atxClean) {
            const rest = proseTrimmed.slice(atxClean[0].length);
            let hEnd = rest.length;
            while (hEnd > 0 && rest[hEnd - 1] === '#') hEnd--;
            const cleanTitle = rest.slice(0, hEnd).trim();
            if (cleanTitle) firstHeading = cleanTitle;
          }
        }
        pos = nextPos;
        continue;
      }

      if (!trimmed) {
        flushParagraph();
        pos = nextPos;
        continue;
      }

      // Skip standalone Markdown reference-link definitions from prose paragraphs
      if (/^[ \t]{0,3}\[[^\]\^][^\]]{0,240}\]:[ \t]+\S/.test(line)) {
        flushParagraph();
        pos = nextPos;
        continue;
      }

      // Setext heading underline turns the previous single line into a heading
      if (paraLineCount === 1 && /^[ \t]{0,3}(?:={3,}|-{3,})[ \t]*$/.test(line)) {
        if (!firstHeading && line.includes('=') && paraStart >= 0 && paraEnd > paraStart) {
          firstHeading = text.slice(paraStart, paraEnd).trim();
        }
        paraStart = -1;
        paraEnd = -1;
        paraLineCount = 0;
        pos = nextPos;
        continue;
      }

      // Linear O(N) ATX heading parser (avoids regex backtracking on lines with huge whitespace runs)
      const atxPrefix = /^#{1,6}[ \t]+/.exec(trimmed);
      if (atxPrefix) {
        flushParagraph();
        if (!firstHeading && /^#[ \t]/.test(trimmed)) {
          const rest = trimmed.slice(atxPrefix[0].length);
          let hEnd = rest.length;
          while (hEnd > 0 && rest[hEnd - 1] === '#') hEnd--;
          firstHeading = rest.slice(0, hEnd).trim();
        }
        pos = nextPos;
        continue;
      }

      // Thematic break, GFM table row, callout header, checkbox task line, standalone embed, footnote def
      if (
        (trimmed.length <= 200 && /^(?:\*(?:[ \t]*\*){2,}|-(?:[ \t]*-){2,}|_(?:[ \t]*_){2,})[ \t]*$/.test(trimmed)) ||
        trimmed.startsWith('|') ||
        /^>[ \t]*\[![^\]]+\]/.test(trimmed) ||
        /^[-*+][ \t]+\[[ xX]\][ \t]+/.test(trimmed) ||
        /^!\[\[[^\[\]]+\]\]$/.test(trimmed) ||
        /^\[\^[^\]]+\]:/.test(trimmed)
      ) {
        flushParagraph();
        pos = nextPos;
        continue;
      }
    } else {
      if (!trimmed) {
        flushParagraph();
        pos = nextPos;
        continue;
      }
    }

    if (paraStart < 0) paraStart = pos;
    paraEnd = lineEnd;
    paraLineCount += 1;
    pos = nextPos;
  }
  flushParagraph();

  // Select top `maxParas` highest-salience paragraphs while keeping original file order
  let kept = rawParas;
  if (Number.isFinite(maxParas) && rawParas.length > maxParas) {
    const ranked = rawParas
      .map((p, idx) => ({ p, idx }))
      .sort((a, b) => b.p.salience - a.p.salience || a.idx - b.idx)
      .slice(0, maxParas)
      .sort((a, b) => a.idx - b.idx);
    kept = ranked.map((x) => x.p);
  }

  const paras = kept.map((p) => ({
    start: p.start,
    end: p.end,
    text: p.text,
    words: p.words,
    salience: p.salience,
    contentHash: shortContentHash(p.text),
  }));

  return {
    title: given(nameOfNote(fmTitle, stem, firstHeading)) || baseName,
    folder,
    year,
    aliases,
    rawLinks: [...rawLinksSet],
    paras,
  };
}

async function readPrefixUtf8(absPath, size, maxBytes) {
  if (size <= maxBytes) {
    return { text: await fsp.readFile(absPath, 'utf8'), truncated: false };
  }
  const fh = await fsp.open(absPath, 'r');
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    const { bytesRead } = await fh.read(buf, 0, maxBytes, 0);
    // Avoid splitting a multi-byte UTF-8 sequence at the buffer edge
    let end = bytesRead;
    while (end > 0 && end > bytesRead - 4 && (buf[end - 1] & 0xc0) === 0x80) {
      end--;
    }
    if (end > 0 && (buf[end - 1] & 0x80) !== 0) {
      // Check if lead byte needs more bytes than remaining
      const lead = buf[end - 1];
      const expected = (lead & 0xe0) === 0xc0 ? 2 : (lead & 0xf0) === 0xe0 ? 3 : (lead & 0xf8) === 0xf0 ? 4 : 1;
      if (bytesRead - (end - 1) < expected) end--;
    }
    return { text: buf.subarray(0, end).toString('utf8'), truncated: true };
  } finally {
    await fh.close();
  }
}

async function runConcurrent(items, concurrency, fn) {
  if (!items.length) return;
  let cursor = 0;
  const n = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await fn(items[idx], idx);
      }
    })
  );
}

/**
 * Parallel bounded-concurrency walk of `<archive>/memory/notes/**` collecting
 * supported note files (`.md`, `.markdown`, `.txt`). Never follows symlinks.
 */
async function walkSupportedNoteFiles(archiveDir) {
  const root = notesRootDir(archiveDir);
  const dirsToVisit = [{ absDir: root, relPrefix: '' }];
  const rawFiles = [];

  // BFS directory walk with bounded concurrency
  while (dirsToVisit.length > 0) {
    const batch = dirsToVisit.splice(0, WALK_CONCURRENCY);
    await Promise.all(
      batch.map(async ({ absDir, relPrefix }) => {
        let entries;
        try {
          entries = await fsp.readdir(absDir, { withFileTypes: true });
        } catch (err) {
          if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return;
          throw err;
        }
        for (const entry of entries) {
          const name = entry.name;
          if (name.startsWith('.') || name.endsWith('.tmp') || name.startsWith('~$')) continue;
          if (entry.isSymbolicLink()) continue;
          const absChild = path.join(absDir, name);
          const relChild = relPrefix ? `${relPrefix}/${name}` : name;
          if (entry.isDirectory()) {
            dirsToVisit.push({ absDir: absChild, relPrefix: relChild });
          } else if (entry.isFile()) {
            const ext = path.posix.extname(name).toLowerCase();
            if (!SUPPORTED_EXTS.has(ext)) continue;
            rawFiles.push({ relPath: relChild, absPath: absChild, ext });
          }
        }
      })
    );
  }

  const files = [];
  await runConcurrent(rawFiles, WALK_CONCURRENCY, async (f) => {
    try {
      const st = await fsp.lstat(f.absPath);
      if (!st.isFile() || st.isSymbolicLink()) return;
      files.push({
        relPath: f.relPath,
        absPath: f.absPath,
        ext: f.ext,
        mtimeMs: st.mtimeMs,
        ctimeMs: st.ctimeMs,
        size: st.size,
      });
    } catch {
      // File disappeared during walk; skip cleanly
    }
  });

  files.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return files;
}

// ---------- Link-graph resolution (mirrors server/notes/index-db.mjs rules) ----------

function commonFolderPrefix(a, b) {
  if (!a && !b) return 1;
  const pa = a ? a.split('/') : [];
  const pb = b ? b.split('/') : [];
  let i = 0;
  while (i < pa.length && i < pb.length && pa[i].toLowerCase() === pb[i].toLowerCase()) i++;
  return i;
}

function disambiguateTarget(candidates, sourcePath) {
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  const srcFolder = path.posix.dirname(sourcePath) === '.' ? '' : path.posix.dirname(sourcePath);

  const sameFolder = candidates.filter((c) => {
    const f = path.posix.dirname(c) === '.' ? '' : path.posix.dirname(c);
    return f.toLowerCase() === srcFolder.toLowerCase();
  });
  if (sameFolder.length === 1) return sameFolder[0];

  let bestDepth = -1;
  let best = [];
  for (const c of candidates) {
    const f = path.posix.dirname(c) === '.' ? '' : path.posix.dirname(c);
    const d = commonFolderPrefix(srcFolder, f);
    if (d > bestDepth) {
      bestDepth = d;
      best = [c];
    } else if (d === bestDepth) {
      best.push(c);
    }
  }
  return best.length === 1 ? best[0] : null;
}

export function getLinkedNoteBodyOffset(raw, relPath = '') {
  const text = String(raw || '');
  const ext = path.posix.extname(String(relPath || '')).toLowerCase();
  if (MARKDOWN_EXTS.has(ext) || (!ext && text.startsWith('---'))) {
    const fm = parseFrontMatter(text);
    if (fm.hasFrontMatter) return fm.bodyOffset;
    // Also strip YAML front matter terminated with `...` (standard YAML document-end marker)
    const bomOffset = text.startsWith('\uFEFF') ? 1 : 0;
    const sub = bomOffset ? text.slice(1) : text;
    const dotEnd = /^---[ \t]*\r?\n[\s\S]*?\r?\n\.\.\.[ \t]*(?:\r?\n|$)/.exec(sub);
    if (dotEnd) return bomOffset + dotEnd[0].length;
    return bomOffset;
  }
  return text.startsWith('\uFEFF') ? 1 : 0;
}

/**
 * Prepare a linked note's text for sending to an agent prompt:
 * skips YAML front matter and strips `<!-- ... -->` / `%% ... %%` comments while
 * preserving body prose and returning adjusted `start`/`end` anchor offsets.
 */
export function prepareLinkedNotePromptText(raw, relPath = '', start = 0, end = 0) {
  const text = String(raw || '');
  const bodyOffset = getLinkedNoteBodyOffset(text, relPath);
  const body = text.slice(bodyOffset);
  const ext = path.posix.extname(String(relPath || '')).toLowerCase();
  const isMarkdown = MARKDOWN_EXTS.has(ext) || !ext;

  const adjStart = Number.isInteger(start) ? Math.max(0, start - bodyOffset) : 0;
  const adjEnd = Number.isInteger(end) ? Math.max(adjStart, end - bodyOffset) : adjStart;

  if (!isMarkdown || (!body.includes('<!--') && !body.includes('%%'))) {
    return { text: body, start: adjStart, end: adjEnd };
  }

  // Strip HTML and Obsidian comments while preserving approximate anchor position.
  // Recognize fences inside lists, blockquotes, and indented blocks, ignore inline triple-backtick
  // lines (` ```cmd``` text `), and only enter a fence if a matching closing fence exists later so
  // an unclosed fence can never disable comment stripping for the rest of the note.
  const lines = body.split('\n');
  // Single O(L) pass collecting candidate closing fence lines so checking for a matching close is O(1)
  const closeLines = [];
  for (let j = 0; j < lines.length; j++) {
    let s = lines[j];
    while (/^[ \t]*>[ \t]?/.test(s)) s = s.replace(/^[ \t]*>[ \t]?/, '');
    s = s.trim();
    if (s.length >= 3 && (s[0] === '`' || s[0] === '~')) {
      let allSame = true;
      for (let k = 1; k < s.length; k++) {
        if (s[k] !== s[0]) { allSame = false; break; }
      }
      if (allSame) closeLines.push({ idx: j, char: s[0], len: s.length });
    }
  }
  const hasClosingFenceAfter = (startIdx, ch, len) => {
    for (let k = closeLines.length - 1; k >= 0; k--) {
      const c = closeLines[k];
      if (c.idx <= startIdx) return false;
      if (c.char === ch && c.len >= len) return true;
    }
    return false;
  };

  // With `contained`, a fence opened in a quote or a list item ends where that does, closed or not.
  const withoutComments = (contained) => {
    const state = { inHtmlComment: false, inObsComment: false };
    const lists = [];
    let fence = null;
    return lines.map((rawLine, i) => {
      // Check active comment state BEFORE fenced code so a comment wrapping a fenced code block
      // never leaks the block's contents into an agent prompt.
      if (state.inHtmlComment || state.inObsComment) {
        return stripCommentsFromLine(rawLine, state, { ignoreUnclosed: false });
      }
      if (fence && contained) {
        const { depth, rest, column } = inContainers(rawLine, fence.depth);
        if (depth < fence.depth || (rest.trim() && column < fence.column)) fence = null;
      }
      if (fence) {
        if (matchFenceClose(rawLine, fence.char, fence.len)) fence = null;
        return rawLine;
      }
      const at = contained ? followLists(lists, rawLine) : null;
      const opened = matchFenceOpen(rawLine);
      if (opened && hasClosingFenceAfter(i, opened.char, opened.len)) {
        fence = { ...opened, ...at };
        // A comment written beside the fence's language is still a comment.
        return contained ? rawLine.replace(/<!--.*?-->|%%.*?%%/g, ' ') : rawLine;
      }
      return stripCommentsFromLine(rawLine, state, { ignoreUnclosed: false });
    });
  };
  // Where a code block ends can be read two ways. A line goes with only what both readings keep, so that neither
  // can send what the other holds back.
  const plain = withoutComments(false);
  const strict = withoutComments(true);

  const cleanedLines = [];
  let origCursor = 0;
  let cleanCursor = 0;
  let mappedStart = adjStart;
  let mappedEnd = adjEnd;
  let startMapped = false;
  let endMapped = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    let outLine = plain[i];
    if (strict[i] !== outLine) outLine = outLine === rawLine ? strict[i] : strict[i] === rawLine ? outLine : '';
    const origLineEnd = origCursor + rawLine.length;
    if (!startMapped && adjStart <= origLineEnd) {
      mappedStart = cleanCursor + Math.min(outLine.length, Math.max(0, adjStart - origCursor));
      startMapped = true;
    }
    if (!endMapped && adjEnd <= origLineEnd) {
      mappedEnd = cleanCursor + Math.min(outLine.length, Math.max(0, adjEnd - origCursor));
      endMapped = true;
    }
    cleanedLines.push(outLine);
    origCursor = origLineEnd + 1;
    cleanCursor += outLine.length + 1;
  }

  return {
    text: cleanedLines.join('\n'),
    start: mappedStart,
    end: Math.max(mappedStart, mappedEnd),
  };
}

function buildLinkLookup(records) {
  const byPathLower = new Map();
  const byPathNoExtLower = new Map();
  const byStemLower = new Map();
  const byNameLower = new Map();
  const byAliasLower = new Map();

  for (const rec of records) {
    const p = rec.relPath;
    const ext = path.posix.extname(p);
    const baseName = path.posix.basename(p);
    const noExt = ext ? p.slice(0, -ext.length) : p;
    const stem = path.posix.basename(noExt);

    byPathLower.set(p.toLowerCase(), p);
    const nl = baseName.toLowerCase();
    let nList = byNameLower.get(nl);
    if (!nList) {
      nList = [];
      byNameLower.set(nl, nList);
    }
    nList.push(p);

    if (MARKDOWN_EXTS.has(ext.toLowerCase())) {
      byPathNoExtLower.set(noExt.toLowerCase(), p);
      const sl = stem.toLowerCase();
      let list = byStemLower.get(sl);
      if (!list) {
        list = [];
        byStemLower.set(sl, list);
      }
      list.push(p);

      for (const al of rec.aliases || []) {
        const alLow = String(al).trim().toLowerCase();
        if (!alLow) continue;
        let aList = byAliasLower.get(alLow);
        if (!aList) {
          aList = [];
          byAliasLower.set(alLow, aList);
        }
        aList.push(p);
      }
    }
  }
  return { byPathLower, byPathNoExtLower, byStemLower, byNameLower, byAliasLower };
}

function resolveRawLink(lookup, rawTarget, sourcePath) {
  const raw = String(rawTarget || ''), safe = safePath(raw);
  return findRawLink(lookup, raw, sourcePath) || (safe !== raw ? findRawLink(lookup, safe, sourcePath) : null);
}

function findRawLink(lookup, rawTarget, sourcePath) {
  const clean = String(rawTarget || '').replace(/\\/g, '/').trim();
  if (!clean) return null;

  const srcFolder = path.posix.dirname(sourcePath) === '.' ? '' : path.posix.dirname(sourcePath);

  if (clean.startsWith('./') || clean.startsWith('../')) {
    const joined = path.posix.normalize(srcFolder ? `${srcFolder}/${clean}` : clean);
    if (joined.startsWith('..')) return null;
    const jl = joined.toLowerCase();
    return lookup.byPathLower.get(jl) || lookup.byPathNoExtLower.get(jl) || null;
  }

  const noLead = clean.replace(/^\/+/, '');
  const lower = noLead.toLowerCase();

  const direct = lookup.byPathLower.get(lower) || lookup.byPathNoExtLower.get(lower);
  if (direct) return direct;

  if (srcFolder) {
    const relJoined = `${srcFolder}/${noLead}`.toLowerCase();
    const relHit = lookup.byPathLower.get(relJoined) || lookup.byPathNoExtLower.get(relJoined);
    if (relHit) return relHit;
  }

  const stemKey = lower.replace(/\.(?:md|markdown)$/i, '');
  const stemHits = lookup.byStemLower.get(stemKey);
  if (stemHits && stemHits.length > 0) {
    return disambiguateTarget(stemHits, sourcePath);
  }

  const nameHits = lookup.byNameLower.get(lower);
  if (nameHits && nameHits.length > 0) {
    return disambiguateTarget(nameHits, sourcePath);
  }

  const aliasHits = lookup.byAliasLower.get(lower);
  if (aliasHits && aliasHits.length > 0) {
    return disambiguateTarget(aliasHits, sourcePath);
  }

  return null;
}

function readResolvedPairsFromNotesDb(archiveDir, outSet, onlySources = null) {
  if (!archiveDir) return;
  if (onlySources && onlySources.size === 0) return;
  const dbPath = noteIndexDbPath(archiveDir);
  if (!fs.existsSync(dbPath)) return;
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare(
      "SELECT source_path, resolved_path FROM links WHERE resolved_path IS NOT NULL AND resolved_path != ''"
    ).all();
    for (const r of rows) {
      if (!r.source_path || !r.resolved_path || r.source_path === r.resolved_path) continue;
      if (onlySources && !onlySources.has(r.source_path)) continue;
      outSet.add(linkedNotePairKey(`note:${r.source_path}`, `note:${r.resolved_path}`));
    }
  } catch {
    // notes.db is disposable and may not exist yet or may be mid-rebuild; regex resolution covers it.
  } finally {
    try { db?.close(); } catch {}
  }
}

function buildUnitFromNotePara(rec, para, paraIdx, { minStems = 2 } = {}) {
  const ref = `note:${rec.relPath}`;
  const contextText = rec.title ? `${rec.title}. ${para.text}` : para.text;
  const own = extractContentTokens(para.text);
  const ctxTok = contextText !== para.text ? extractContentTokens(contextText) : own;
  if (own.stems.length < minStems && ctxTok.stems.length < minStems) return null;
  return {
    unitId: `${ref}#p${paraIdx + 1}`,
    ref,
    type: 'linked-note',
    provenance: 'human',
    workId: ref,
    textId: ref,
    notePath: rec.relPath,
    folder: rec.folder,
    workTitle: rec.title,
    author: 'You',
    year: rec.year ?? null,
    date: null,
    chapterTitle: rec.folder || 'Notes',
    chapterIdx: 0,
    chapterCount: 1,
    blockIdx: paraIdx,
    charOffset: para.start,
    form: 'prose',
    text: para.text,
    contextText,
    words: para.words,
    contentHash: para.contentHash,
    salience: para.salience,
    tokens: own.tokens,
    stems: own.stems,
    contextStems: ctxTok.stems,
  };
}

function normalizeMustIncludeNotePaths(mustIncludeRefs) {
  const paths = new Set();
  const folderPrefixes = [];
  if (!mustIncludeRefs) return { paths, folderPrefixes };
  const list = Array.isArray(mustIncludeRefs) || mustIncludeRefs instanceof Set
    ? [...mustIncludeRefs]
    : [mustIncludeRefs];
  for (const r of list) {
    if (typeof r !== 'string') continue;
    const t = r.trim();
    if (t.startsWith('note:')) {
      try { paths.add(normalizeNotePath(t.slice('note:'.length))); } catch {}
    } else if (t.startsWith('note-folder:')) {
      const f = t.slice('note-folder:'.length).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      folderPrefixes.push(f === '.' ? '' : f);
    }
  }
  return { paths, folderPrefixes };
}

/**
 * Load linked-note passage units and already-linked note pairs from `<archive>/memory/notes/**`
 * (and/or in-memory `archive.linkedNotes`).
 * Uses a fast rebuildable disk cache at `<archive>/.alexandria/connections-notes-cache.json`.
 */
export async function loadLinkedNoteUnits(archiveDir, archive, opts = {}) {
  const {
    maxLinkedNoteUnits = DEFAULT_MAX_LINKED_NOTE_UNITS,
    mustIncludeRefs = null,
    useCache = true,
    isPathExcluded = null,
  } = opts;
  const maybeYield = createYieldBudget(12);

  const { paths: mustNotePaths, folderPrefixes: mustFolders } = normalizeMustIncludeNotePaths(mustIncludeRefs);
  const linkedNotePairs = new Set();
  const records = [];

  // 1. Optional in-memory linked notes (used by unit tests without touching disk)
  const memNotes = Array.isArray(archive?.linkedNotes) ? archive.linkedNotes : [];
  for (const mn of memNotes) {
    if (!mn || typeof mn.path !== 'string' || typeof mn.text !== 'string') continue;
    let relPath;
    try { relPath = normalizeNotePath(mn.path); } catch { continue; }
    const isMust = mustNotePaths.has(relPath);
    const parsed = parseLinkedNoteContent(mn.text, relPath, {
      mtimeMs: Number(mn.mtimeMs) || 0,
      maxParas: isMust ? MAX_EXPLICIT_PARAS_PER_NOTE : MAX_CACHED_PARAS_PER_NOTE,
      minWords: isMust ? 4 : 6,
    });
    if (typeof mn.title === 'string' && mn.title.trim()) parsed.title = mn.title.trim();
    if (Array.isArray(mn.links)) {
      for (const l of mn.links) {
        if (typeof l === 'string' && l.trim()) {
          const clean = l.trim().startsWith('note:') ? l.trim().slice('note:'.length) : l.trim();
          if (clean && !parsed.rawLinks.includes(clean)) parsed.rawLinks.push(clean);
        }
      }
    }
    records.push({ relPath, ...parsed, explicit: isMust });
  }

  // 2. On-disk linked notes under `<archiveDir>/memory/notes/**`
  let cacheHits = 0;
  let filesScanned = 0;
  if (archiveDir) {
    const diskFiles = await walkSupportedNoteFiles(archiveDir);
    filesScanned = diskFiles.length;

    const cachePath = safeResolve(archiveDir, ...CACHE_REL);
    const existingCache = useCache ? await readJsonIfExists(cachePath, null) : null;
    const prevFiles = existingCache && existingCache.version === CACHE_VERSION && existingCache.files
      ? existingCache.files
      : {};

    const nextCacheFiles = {};
    let cacheDirty = false;
    const prevCount = Object.keys(prevFiles).length;
    if (prevCount !== diskFiles.length) cacheDirty = true;

    const toRead = [];
    const diskRecMap = new Map();

    for (let fi = 0; fi < diskFiles.length; fi++) {
      if ((fi & 255) === 255) await maybeYield();
      const f = diskFiles[fi];
      const cached = prevFiles[f.relPath];
      if (
        useCache &&
        cached &&
        cached.mtimeMs === f.mtimeMs &&
        cached.ctimeMs === f.ctimeMs &&
        cached.size === f.size &&
        Array.isArray(cached.paras)
      ) {
        cacheHits += 1;
        nextCacheFiles[f.relPath] = cached;
        diskRecMap.set(f.relPath, { relPath: f.relPath, ...cached, explicit: false });
      } else {
        cacheDirty = true;
        toRead.push(f);
      }
    }

    // Parallel bounded reads for new/changed files only
    await runConcurrent(toRead, READ_CONCURRENCY, async (f) => {
      try {
        const { text, truncated } = await readPrefixUtf8(f.absPath, f.size, MAX_SCAN_READ_BYTES);
        await maybeYield();
        const parsed = parseLinkedNoteContent(text, f.relPath, {
          mtimeMs: f.mtimeMs,
          maxParas: MAX_CACHED_PARAS_PER_NOTE,
          minWords: 6,
          truncated,
        });
        const entry = {
          mtimeMs: f.mtimeMs,
          ctimeMs: f.ctimeMs,
          size: f.size,
          truncated,
          title: parsed.title,
          folder: parsed.folder,
          year: parsed.year,
          aliases: parsed.aliases,
          rawLinks: parsed.rawLinks,
          paras: parsed.paras,
        };
        nextCacheFiles[f.relPath] = entry;
        diskRecMap.set(f.relPath, { relPath: f.relPath, ...entry, explicit: false });
      } catch {
        // Skip unreadable/vanished files gracefully
      }
    });

    // Always parse explicitly requested notes (`about`/`between`) in FULL from disk without cap
    for (const relPath of mustNotePaths) {
      try {
        const absPath = safeResolve(notesRootDir(archiveDir), ...relPath.split('/'));
        const st = await fsp.lstat(absPath);
        if (!st.isFile() || st.isSymbolicLink()) continue;
        const { text, truncated } = await readPrefixUtf8(absPath, st.size, MAX_FULL_READ_BYTES);
        const parsed = parseLinkedNoteContent(text, relPath, {
          mtimeMs: st.mtimeMs,
          maxParas: MAX_EXPLICIT_PARAS_PER_NOTE,
          minWords: 4,
          truncated,
        });
        diskRecMap.set(relPath, { relPath, ...parsed, explicit: true });
      } catch {
        // Note does not exist on disk
      }
    }

    if (useCache && cacheDirty && (diskFiles.length > 0 || existingCache)) {
      try {
        await ensureDir(path.dirname(cachePath));
        await maybeYield();
        await atomicWriteFile(cachePath, JSON.stringify({ version: CACHE_VERSION, files: nextCacheFiles }), 'utf8');
      } catch {
        // Disposable cache write failure is non-fatal
      }
    }

    const memPaths = new Set(records.map((r) => r.relPath));
    for (const [relPath, rec] of diskRecMap) {
      if (!memPaths.has(relPath)) records.push(rec);
    }
  }

  if (records.length === 0) {
    return {
      units: [],
      linkedNotePairs,
      stats: { notesScanned: filesScanned, cacheHits, selectedUnits: 0, skippedUnits: 0 },
    };
  }

  // 3. Build undirected already-linked note pair set.
  //    Live parsed links are authoritative for every full-read note (so removed links never linger);
  //    notes.db supplements any giant truncated note whose tail exceeded MAX_SCAN_READ_BYTES.
  if (archiveDir) {
    const truncatedSources = new Set();
    for (const rec of records) {
      if (rec.truncated) truncatedSources.add(rec.relPath);
    }
    if (truncatedSources.size > 0) {
      readResolvedPairsFromNotesDb(archiveDir, linkedNotePairs, truncatedSources);
    }
  }
  const lookup = buildLinkLookup(records);
  for (let ri = 0; ri < records.length; ri++) {
    if ((ri & 255) === 255) await maybeYield();
    const rec = records[ri];
    const links = rec.rawLinks;
    if (!links || links.length === 0) continue;
    const srcRef = `note:${rec.relPath}`;
    for (let i = 0; i < links.length; i++) {
      const resolved = resolveRawLink(lookup, links[i], rec.relPath);
      if (resolved && resolved !== rec.relPath) {
        linkedNotePairs.add(linkedNotePairKey(srcRef, `note:${resolved}`));
      }
    }
  }

  // 4. Stratified paragraph selection across folders (always keeping explicitly requested notes,
  //    and prioritizing allowed notes ahead of excluded notes when privacy rules exist)
  const cap = Number.isFinite(maxLinkedNoteUnits) && maxLinkedNoteUnits > 0
    ? Math.floor(maxLinkedNoteUnits)
    : Infinity;

  const units = [];
  const includedNotePaths = new Set();
  let totalAvailableParas = 0;
  for (const rec of records) totalAvailableParas += (rec.paras?.length || 0);

  // 4A. Always include explicit `about`/`between` notes and requested folders first
  const matchesMustFolder = (folder) => mustFolders.some(
    (pref) => pref === '' || folder === pref || folder.startsWith(`${pref}/`)
  );
  for (let ri = 0; ri < records.length; ri++) {
    if ((ri & 255) === 255) await maybeYield();
    const rec = records[ri];
    if (!rec.explicit && !mustNotePaths.has(rec.relPath) && !matchesMustFolder(rec.folder)) continue;
    includedNotePaths.add(rec.relPath);
    const minStems = (rec.explicit || mustNotePaths.has(rec.relPath)) ? 1 : 2;
    for (let pi = 0; pi < (rec.paras || []).length; pi++) {
      const u = buildUnitFromNotePara(rec, rec.paras[pi], pi, { minStems });
      if (u) units.push(u);
    }
  }

  // 4B. Fast path when everything fits inside the unit cap
  if (totalAvailableParas <= cap) {
    for (let ri = 0; ri < records.length; ri++) {
      if ((ri & 63) === 63) await maybeYield();
      const rec = records[ri];
      if (includedNotePaths.has(rec.relPath)) continue;
      for (let pi = 0; pi < (rec.paras || []).length; pi++) {
        const u = buildUnitFromNotePara(rec, rec.paras[pi], pi);
        if (u) units.push(u);
      }
    }
  } else {
    // 4C. Large vault (2,000–10,000+ notes): round-robin across folders, picking allowed notes
    //     FIRST so thousands of excluded notes can never crowd out allowed folders, then filling
    //     remaining budget with excluded notes for local-only matches.
    const checkExcludedPath = typeof isPathExcluded === 'function' ? isPathExcluded : null;
    const fillFromRecs = async (subset, subsetCap) => {
      if (!subset.length || units.length >= subsetCap) return;
      const byFolder = new Map();
      for (let si = 0; si < subset.length; si++) {
        if ((si & 255) === 255) await maybeYield();
        const rec = subset[si];
        if (includedNotePaths.has(rec.relPath)) continue;
        if (!rec.paras || rec.paras.length === 0) continue;
        const rankedParas = rec.paras
          .map((p, idx) => ({ p, idx }))
          .sort((a, b) => b.p.salience - a.p.salience || a.idx - b.idx);
        let list = byFolder.get(rec.folder);
        if (!list) {
          list = [];
          byFolder.set(rec.folder, list);
        }
        list.push({ rec, rankedParas, bestSalience: rankedParas[0].p.salience });
      }

      const folderBuckets = [];
      for (const [folder, items] of byFolder) {
        items.sort((a, b) => b.bestSalience - a.bestSalience || (a.rec.relPath < b.rec.relPath ? -1 : 1));
        folderBuckets.push({ folder, items, cursor: 0 });
      }
      folderBuckets.sort((a, b) => (a.folder < b.folder ? -1 : 1));

      // Pass 1: pick 1 top paragraph per note, round-robin across folders
      let progress = true;
      let built = 0;
      while (units.length < subsetCap && progress) {
        progress = false;
        for (const bucket of folderBuckets) {
          if (units.length >= subsetCap) break;
          if (bucket.cursor >= bucket.items.length) continue;
          const item = bucket.items[bucket.cursor++];
          progress = true;
          const first = item.rankedParas[0];
          const u = buildUnitFromNotePara(item.rec, first.p, first.idx);
          if (u) units.push(u);
          if ((++built & 63) === 63) await maybeYield();
        }
      }

      // Pass 2: if budget remains, pick second-best paragraphs round-robin across folders
      if (units.length < subsetCap) {
        let passIdx = 1;
        while (units.length < subsetCap && passIdx < MAX_CACHED_PARAS_PER_NOTE) {
          let addedAny = false;
          for (const bucket of folderBuckets) {
            if (units.length >= subsetCap) break;
            for (const item of bucket.items) {
              if (units.length >= subsetCap) break;
              if (passIdx >= item.rankedParas.length) continue;
              const entry = item.rankedParas[passIdx];
              const u = buildUnitFromNotePara(item.rec, entry.p, entry.idx);
              if (u) {
                units.push(u);
                addedAny = true;
              }
              if ((++built & 63) === 63) await maybeYield();
            }
          }
          if (!addedAny) break;
          passIdx += 1;
        }
      }
    };

    if (checkExcludedPath) {
      const allowedRecs = [];
      const excludedRecs = [];
      for (let ri = 0; ri < records.length; ri++) {
        if ((ri & 255) === 255) await maybeYield();
        const rec = records[ri];
        if (includedNotePaths.has(rec.relPath)) continue;
        if (checkExcludedPath(rec.relPath)) excludedRecs.push(rec);
        else allowedRecs.push(rec);
      }
      const allowedCap = excludedRecs.length > 0 && Number.isFinite(cap)
        ? Math.max(1, cap - Math.min(200, Math.floor(cap * 0.08)))
        : cap;
      await fillFromRecs(allowedRecs, allowedCap);
      await fillFromRecs(excludedRecs, cap);
    } else {
      await fillFromRecs(records, cap);
    }
  }

  return {
    units,
    linkedNotePairs,
    stats: {
      notesScanned: filesScanned || records.length,
      cacheHits,
      selectedUnits: units.length,
      skippedUnits: Math.max(0, totalAvailableParas - units.length),
    },
  };
}

/**
 * Synchronously resolve a single `note:<relPath>` ref to its full verbatim raw file text
 * and attribution metadata (`title`, `folder`, `author: 'You'`, `provenance: 'human'`).
 * Rejects path traversal and symlinks cleanly.
 */
export function resolveLinkedNoteRefSync(archiveDir, archive, ref) {
  if (!isLinkedNoteRef(ref)) return null;
  let relPath;
  try {
    relPath = normalizeNotePath(ref.trim().slice('note:'.length));
  } catch {
    return null;
  }
  const canonicalRef = `note:${relPath}`;

  // 1. Check in-memory `archive.linkedNotes` first (for pure unit tests)
  if (Array.isArray(archive?.linkedNotes)) {
    for (const mn of archive.linkedNotes) {
      if (!mn || typeof mn.path !== 'string' || typeof mn.text !== 'string') continue;
      let mnRel;
      try { mnRel = normalizeNotePath(mn.path); } catch { continue; }
      if (mnRel === relPath || mnRel.toLowerCase() === relPath.toLowerCase()) {
        const parsed = parseLinkedNoteContent(mn.text, mnRel, {
          mtimeMs: Number(mn.mtimeMs) || 0,
          maxParas: 0,
        });
        const title = (typeof mn.title === 'string' && mn.title.trim()) ? mn.title.trim() : parsed.title;
        return {
          ref: `note:${mnRel}`,
          type: 'linked-note',
          provenance: 'human',
          workId: `note:${mnRel}`,
          textId: `note:${mnRel}`,
          notePath: mnRel,
          folder: parsed.folder,
          workTitle: title,
          author: 'You',
          year: parsed.year,
          chapterTitle: parsed.folder || 'Notes',
          text: mn.text,
        };
      }
    }
  }

  // 2. Read live file from `<archiveDir>/memory/notes/<relPath>`
  const dir = archiveDir || archive?._archiveDir || null;
  if (!dir) return null;

  let absPath;
  try {
    absPath = safeResolve(notesRootDir(dir), ...relPath.split('/'));
  } catch {
    return null;
  }

  let st;
  try {
    st = fs.lstatSync(absPath);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_FULL_READ_BYTES) return null;
  } catch {
    return null;
  }

  let raw;
  try {
    raw = fs.readFileSync(absPath, 'utf8');
  } catch {
    return null;
  }

  const parsed = parseLinkedNoteContent(raw, relPath, {
    mtimeMs: st.mtimeMs,
    maxParas: 0,
  });

  return {
    ref: canonicalRef,
    type: 'linked-note',
    provenance: 'human',
    workId: canonicalRef,
    textId: canonicalRef,
    notePath: relPath,
    folder: parsed.folder,
    workTitle: parsed.title,
    author: 'You',
    year: parsed.year,
    chapterTitle: parsed.folder || 'Notes',
    text: raw,
  };
}

/**
 * Fast O(1) check whether two specific `note:<relPath>` refs directly link to each other
 * in either direction (checking `notes.db` AND live parsed links in both files).
 */
export function areTwoNotesDirectlyLinkedSync(archiveDir, archive, refA, refB) {
  if (!isLinkedNoteRef(refA) || !isLinkedNoteRef(refB)) return false;
  const normA = normalizeLinkedNoteRef(refA);
  const normB = normalizeLinkedNoteRef(refB);
  if (!normA || !normB || normA.toLowerCase() === normB.toLowerCase()) return false;

  const relA = normA.slice('note:'.length);
  const relB = normB.slice('note:'.length);
  const dir = archiveDir || archive?._archiveDir || null;

  // 1. Live link scan of both notes (authoritative even if notes.db is absent or stale)
  const srcA = resolveLinkedNoteRefSync(dir, archive, normA);
  const srcB = resolveLinkedNoteRefSync(dir, archive, normB);
  if (!srcA || !srcB) {
    // Fallback to notes.db only when one note exceeded MAX_FULL_READ_BYTES
    if (dir) {
      const dbPath = noteIndexDbPath(dir);
      if (fs.existsSync(dbPath)) {
        let db = null;
        try {
          db = new DatabaseSync(dbPath, { readOnly: true });
          const hit = db.prepare(
            `SELECT 1 FROM links
             WHERE (LOWER(source_path) = LOWER(?) AND LOWER(resolved_path) = LOWER(?))
                OR (LOWER(source_path) = LOWER(?) AND LOWER(resolved_path) = LOWER(?))
             LIMIT 1`
          ).get(relA, relB, relB, relA);
          if (hit) return true;
        } catch {} finally {
          try { db?.close(); } catch {}
        }
      }
    }
    return false;
  }

  // If notes.db is present and up-to-date for BOTH files (same rounded mtime_ms and size),
  // use its full-vault link disambiguation directly so duplicate filenames always agree with bulk scan.
  if (dir && !Array.isArray(archive?.linkedNotes)) {
    const dbPath = noteIndexDbPath(dir);
    if (fs.existsSync(dbPath)) {
      let db = null;
      try {
        const absA = safeResolve(notesRootDir(dir), ...srcA.notePath.split('/'));
        const absB = safeResolve(notesRootDir(dir), ...srcB.notePath.split('/'));
        const stA = fs.lstatSync(absA);
        const stB = fs.lstatSync(absB);
        db = new DatabaseSync(dbPath, { readOnly: true });
        const rowA = db.prepare('SELECT mtime_ms, size FROM files WHERE LOWER(path) = LOWER(?)').get(srcA.notePath);
        const rowB = db.prepare('SELECT mtime_ms, size FROM files WHERE LOWER(path) = LOWER(?)').get(srcB.notePath);
        if (
          rowA && rowB &&
          Math.abs(rowA.mtime_ms - Math.round(stA.mtimeMs)) <= 1 && rowA.size === stA.size &&
          Math.abs(rowB.mtime_ms - Math.round(stB.mtimeMs)) <= 1 && rowB.size === stB.size
        ) {
          const hit = db.prepare(
            `SELECT 1 FROM links
             WHERE (LOWER(source_path) = LOWER(?) AND LOWER(resolved_path) = LOWER(?))
                OR (LOWER(source_path) = LOWER(?) AND LOWER(resolved_path) = LOWER(?))
             LIMIT 1`
          ).get(srcA.notePath, srcB.notePath, srcB.notePath, srcA.notePath);
          return Boolean(hit);
        }
      } catch {
        // Fall through to live link check
      } finally {
        try { db?.close(); } catch {}
      }
    }
  }

  const parsedA = parseLinkedNoteContent(srcA.text, srcA.notePath, { maxParas: 0 });
  const parsedB = parseLinkedNoteContent(srcB.text, srcB.notePath, { maxParas: 0 });
  // Include explicit in-memory links if notes came from `archive.linkedNotes`
  if (Array.isArray(archive?.linkedNotes)) {
    for (const mn of archive.linkedNotes) {
      if (!mn || typeof mn.path !== 'string' || !Array.isArray(mn.links)) continue;
      let mnRel;
      try { mnRel = normalizeNotePath(mn.path); } catch { continue; }
      const targetParsed = mnRel.toLowerCase() === srcA.notePath.toLowerCase()
        ? parsedA
        : (mnRel.toLowerCase() === srcB.notePath.toLowerCase() ? parsedB : null);
      if (!targetParsed) continue;
      for (const l of mn.links) {
        if (typeof l === 'string' && l.trim()) {
          const clean = l.trim().startsWith('note:') ? l.trim().slice('note:'.length) : l.trim();
          if (clean && !targetParsed.rawLinks.includes(clean)) targetParsed.rawLinks.push(clean);
        }
      }
    }
  }
  const lookup = buildLinkLookup([
    { relPath: srcA.notePath, aliases: parsedA.aliases },
    { relPath: srcB.notePath, aliases: parsedB.aliases },
  ]);

  const checkOneDir = (fromRec, fromPath, toPath) => {
    const fromFolder = path.posix.dirname(fromPath) === '.' ? '' : path.posix.dirname(fromPath);
    const toFolder = path.posix.dirname(toPath) === '.' ? '' : path.posix.dirname(toPath);
    const toExt = path.posix.extname(toPath);
    const toStem = path.posix.basename(toPath, toExt);

    for (const rawTarget of fromRec.rawLinks || []) {
      const resolved = resolveRawLink(lookup, rawTarget, fromPath);
      if (!resolved || resolved.toLowerCase() !== toPath.toLowerCase()) continue;
      // Guard bare stem wikilink disambiguation against closer notes with the same stem in
      // `fromFolder` OR any strictly closer ancestor folder (e.g., `A/x/src.md` -> `[[bell]]`
      // resolves to `A/bell.md`, not `B/bell.md`).
      const clean = String(rawTarget).replace(/\\/g, '/').trim();
      const isBareStem = !clean.includes('/') && !clean.startsWith('.');
      if (dir && isBareStem && fromFolder.toLowerCase() !== toFolder.toLowerCase() && clean.replace(/\.(?:md|markdown)$/i, '').toLowerCase() === toStem.toLowerCase()) {
        const targetDepth = commonFolderPrefix(fromFolder, toFolder);
        const fromParts = fromFolder ? fromFolder.split('/') : [];
        let closerExists = false;
        // Check root folder if source is at root (`fromFolder === ''`), since same-folder beats any subfolder
        if (!fromFolder) {
          for (const tryExt of ['.md', '.markdown']) {
            const candRel = `${toStem}${tryExt}`;
            if (candRel.toLowerCase() === toPath.toLowerCase()) continue;
            try {
              const candAbs = safeResolve(notesRootDir(dir), candRel);
              if (fs.existsSync(candAbs)) {
                closerExists = true;
                break;
              }
            } catch {}
          }
        }
        for (let depth = fromParts.length; !closerExists && depth >= 1; depth--) {
          if (depth <= targetDepth) break;
          const ancFolder = fromParts.slice(0, depth).join('/');
          for (const tryExt of ['.md', '.markdown']) {
            const candRel = `${ancFolder}/${toStem}${tryExt}`;
            if (candRel.toLowerCase() === toPath.toLowerCase()) continue;
            try {
              const candAbs = safeResolve(notesRootDir(dir), ...candRel.split('/'));
              if (fs.existsSync(candAbs)) {
                closerExists = true;
                break;
              }
            } catch {}
          }
        }
        if (closerExists) continue;
      }
      return true;
    }
    return false;
  };

  return checkOneDir(parsedA, srcA.notePath, srcB.notePath) || checkOneDir(parsedB, srcB.notePath, srcA.notePath);
}

/**
 * Load ONLY the specifically requested linked-note refs (fast path for `between: [noteA, noteB]`,
 * avoiding scanning all 10,000 notes when the person named two exact notes).
 */
export async function loadSpecificLinkedNoteUnits(archiveDir, archive, refs = []) {
  const dir = archiveDir || archive?._archiveDir || null;
  const units = [];
  for (const r of refs) {
    if (!isLinkedNoteRef(r)) continue;
    const resolved = resolveLinkedNoteRefSync(dir, archive, r);
    if (!resolved) continue;
    const parsed = parseLinkedNoteContent(resolved.text, resolved.notePath, {
      maxParas: MAX_EXPLICIT_PARAS_PER_NOTE,
      minWords: 4,
    });
    const rec = {
      relPath: resolved.notePath,
      title: resolved.workTitle,
      folder: resolved.folder,
      year: resolved.year,
      paras: parsed.paras,
    };
    for (let pi = 0; pi < parsed.paras.length; pi++) {
      const u = buildUnitFromNotePara(rec, parsed.paras[pi], pi, { minStems: 1 });
      if (u) units.push(u);
    }
  }
  return units;
}
