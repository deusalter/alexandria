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
import { atomicWriteJson, ensureDir, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { parseFrontMatter } from '../notes/markdown.mjs';
import { noteIndexDbPath, notesRootDir } from '../notes/index-db.mjs';
import { normalizeNotePath } from '../notes/privacy.mjs';
import {
  canonicalPairKey,
  countWords,
  extractContentTokens,
  isBoilerplateBlock,
} from './text-utils.mjs';

const CACHE_VERSION = 1;
const CACHE_REL = ['.alexandria', 'connections-notes-cache.json'];
const WALK_CONCURRENCY = 48;
const READ_CONCURRENCY = 48;
const MAX_SCAN_READ_BYTES = 192 * 1024; // Covers up to ~28,000 words per note while guarding multi-MB files
const MAX_FULL_READ_BYTES = 8 * 1024 * 1024;
const MAX_CACHED_PARAS_PER_NOTE = 8;
const MAX_EXPLICIT_PARAS_PER_NOTE = 60;
const DEFAULT_MAX_LINKED_NOTE_UNITS = 3000;

const SUPPORTED_EXTS = new Set(['.md', '.markdown', '.txt']);
const MARKDOWN_EXTS = new Set(['.md', '.markdown']);
const EXTERNAL_LINK_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

const LINK_SCAN_RE = /!?\[\[([^\[\]\r\n]+)\]\]|!?\[[^\]\r\n]*\]\(([^)\r\n]+)\)/g;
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
    const y = new Date(mtimeMs).getUTCFullYear();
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

function stripInlineCode(line) {
  if (!line.includes('`')) return line;
  return line.replace(/`+[^`]*`+/g, ' ');
}

function extractRawLinksFromLine(line, outSet) {
  if (!line.includes('[[') && !line.includes('](')) return;
  const cleaned = stripInlineCode(line);
  LINK_SCAN_RE.lastIndex = 0;
  let m;
  while ((m = LINK_SCAN_RE.exec(cleaned)) !== null) {
    if (m[1] !== undefined) {
      // Obsidian wikilink: [[Target#Heading|Alias]] or [[Target\|Alias]]
      let target = m[1];
      const escPipe = target.indexOf('\\|');
      if (escPipe !== -1) target = target.slice(0, escPipe);
      const pipe = target.indexOf('|');
      if (pipe !== -1) target = target.slice(0, pipe);
      const hash = target.indexOf('#');
      if (hash !== -1) target = target.slice(0, hash);
      target = target.trim();
      if (target) outSet.add(target);
    } else if (m[2] !== undefined) {
      // Standard Markdown link: [Label](path.md#frag "title")
      let target = m[2].trim();
      if (!target) continue;
      if (target.startsWith('<')) {
        const close = target.indexOf('>');
        if (close > 1) target = target.slice(1, close).trim();
      } else {
        const sp = target.search(/\s+/);
        if (sp > 0) target = target.slice(0, sp);
      }
      if (!target || EXTERNAL_LINK_RE.test(target)) continue;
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
  }
}

function isPureLinkOrListBlock(text, isMarkdown) {
  if (!isMarkdown) return false;
  const lines = text.split(/\r?\n/);
  let listLines = 0;
  for (const l of lines) {
    if (/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/.test(l)) listLines++;
  }
  // Strip wikilinks, markdown links, tags, and list bullets to measure real prose words
  const proseOnly = text
    .replace(/!?\[\[[^\[\]\r\n]+\]\]/g, ' ')
    .replace(/!?\[([^\]\r\n]*)\]\([^)\r\n]+\)/g, '$1')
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
  const text = String(raw || '');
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

  let firstHeading = '';
  const rawLinksSet = new Set();
  const rawParas = [];

  // When truncated at MAX_SCAN_READ_BYTES, stop before the last incomplete paragraph boundary
  let scanLimit = text.length;
  if (truncated) {
    const lastBreak = text.lastIndexOf('\n\n');
    if (lastBreak > fm.bodyOffset) scanLimit = lastBreak;
  }

  let pos = fm.bodyOffset;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inHtmlComment = false;
  let inObsComment = false;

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
    // Strip trailing Obsidian block-id (` ^datum-0001`) by advancing `e` backward — still exact slice!
    if (isMarkdown && e > s) {
      const sliceTmp = text.slice(s, e);
      const bid = /[ \t]+\^[A-Za-z0-9-]+$/.exec(sliceTmp);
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
      // Handle fenced code blocks (ignore both paragraphs and fake links inside code)
      if (inFence) {
        if (
          trimmed.length >= fenceLen &&
          trimmed[0] === fenceChar &&
          new RegExp(`^${fenceChar}{${fenceLen},}[ \\t]*$`).test(trimmed)
        ) {
          inFence = false;
        }
        pos = nextPos;
        continue;
      }
      const fenceOpen = /^(`{3,}|~{3,})/.exec(trimmed);
      if (fenceOpen) {
        flushParagraph();
        inFence = true;
        fenceChar = fenceOpen[1][0];
        fenceLen = fenceOpen[1].length;
        pos = nextPos;
        continue;
      }

      // Handle multi-line HTML and Obsidian comments
      if (inHtmlComment) {
        if (trimmed.includes('-->')) inHtmlComment = false;
        pos = nextPos;
        continue;
      }
      if (trimmed.startsWith('<!--')) {
        flushParagraph();
        if (!trimmed.includes('-->')) inHtmlComment = true;
        pos = nextPos;
        continue;
      }
      if (inObsComment) {
        if (trimmed.includes('%%')) inObsComment = false;
        pos = nextPos;
        continue;
      }
      if (trimmed.startsWith('%%')) {
        flushParagraph();
        const second = trimmed.indexOf('%%', 2);
        if (second === -1) inObsComment = true;
        pos = nextPos;
        continue;
      }

      // Extract wikilinks & Markdown links from non-code lines (even inside headings/tables/callouts/tasks!)
      extractRawLinksFromLine(line, rawLinksSet);

      if (!trimmed) {
        flushParagraph();
        pos = nextPos;
        continue;
      }

      // Setext heading underline turns the previous single line into a heading
      if (paraLineCount === 1 && /^[ \t]{0,3}(?:={3,}|-{3,})[ \t]*$/.test(line)) {
        if (!firstHeading && paraStart >= 0 && paraEnd > paraStart) {
          firstHeading = text.slice(paraStart, paraEnd).trim();
        }
        paraStart = -1;
        paraEnd = -1;
        paraLineCount = 0;
        pos = nextPos;
        continue;
      }

      // ATX heading
      const headingMatch = /^#{1,6}[ \t]+(.+?)[ \t]*#*$/.exec(trimmed);
      if (headingMatch) {
        flushParagraph();
        if (!firstHeading) firstHeading = headingMatch[1].trim();
        pos = nextPos;
        continue;
      }

      // Thematic break, GFM table row, callout header, checkbox task line, standalone embed, footnote def
      if (
        /^(?:\*(?:[ \t]*\*){2,}|-(?:[ \t]*-){2,}|_(?:[ \t]*_){2,})[ \t]*$/.test(trimmed) ||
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
    title: fmTitle || firstHeading || stem || baseName,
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
    return parseFrontMatter(text).bodyOffset;
  }
  return text.startsWith('\uFEFF') ? 1 : 0;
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
  } = opts;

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

    for (const f of diskFiles) {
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
        await atomicWriteJson(cachePath, { version: CACHE_VERSION, files: nextCacheFiles });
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
  for (const rec of records) {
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

  // 4. Stratified paragraph selection across folders (always keeping explicitly requested notes)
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
  for (const rec of records) {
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
    for (const rec of records) {
      if (includedNotePaths.has(rec.relPath)) continue;
      for (let pi = 0; pi < (rec.paras || []).length; pi++) {
        const u = buildUnitFromNotePara(rec, rec.paras[pi], pi);
        if (u) units.push(u);
      }
    }
  } else {
    // 4C. Large vault (2,000–10,000+ notes): round-robin across folders, picking top-salience
    //     paragraphs from distinct notes first so every folder is evenly represented!
    const byFolder = new Map();
    for (const rec of records) {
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
    while (units.length < cap && progress) {
      progress = false;
      for (const bucket of folderBuckets) {
        if (units.length >= cap) break;
        if (bucket.cursor >= bucket.items.length) continue;
        const item = bucket.items[bucket.cursor++];
        progress = true;
        const first = item.rankedParas[0];
        const u = buildUnitFromNotePara(item.rec, first.p, first.idx);
        if (u) units.push(u);
      }
    }

    // Pass 2: if budget remains, pick second-best paragraphs round-robin across folders
    if (units.length < cap) {
      for (const bucket of folderBuckets) bucket.cursor = 0;
      let passIdx = 1;
      while (units.length < cap && passIdx < MAX_CACHED_PARAS_PER_NOTE) {
        let addedAny = false;
        for (const bucket of folderBuckets) {
          if (units.length >= cap) break;
          for (const item of bucket.items) {
            if (units.length >= cap) break;
            if (passIdx >= item.rankedParas.length) continue;
            const entry = item.rankedParas[passIdx];
            const u = buildUnitFromNotePara(item.rec, entry.p, entry.idx);
            if (u) {
              units.push(u);
              addedAny = true;
            }
          }
        }
        if (!addedAny) break;
        passIdx += 1;
      }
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
      // Guard stem-only wikilink ambiguity when a closer note with the exact same stem exists
      // in `fromFolder` on disk (so `A/foo.md -> [[bar]]` resolves to `A/bar.md`, not `B/bar.md`).
      const clean = String(rawTarget).replace(/\\/g, '/').trim();
      const isBareStem = !clean.includes('/') && !clean.startsWith('.');
      if (dir && isBareStem && fromFolder.toLowerCase() !== toFolder.toLowerCase() && clean.replace(/\.(?:md|markdown)$/i, '').toLowerCase() === toStem.toLowerCase()) {
        const siblingMd = fromFolder ? `${fromFolder}/${toStem}.md` : `${toStem}.md`;
        try {
          const siblingAbs = safeResolve(notesRootDir(dir), ...siblingMd.split('/'));
          if (fs.existsSync(siblingAbs)) continue;
        } catch {}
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
