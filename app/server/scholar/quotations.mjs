import { wrote } from '../writers.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  atomicWriteJson,
  ensureDir,
  readJsonIfExists,
  safeResolve,
  slugify,
} from '../fs-atomic.mjs';

const ARCHIVE_LOCKS = new Map();

async function withLock(archiveDir, fn) {
  const key = path.resolve(archiveDir).toLowerCase();
  const prev = ARCHIVE_LOCKS.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((r) => { release = r; });
  const tail = prev.then(() => gate);
  ARCHIVE_LOCKS.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (ARCHIVE_LOCKS.get(key) === tail) ARCHIVE_LOCKS.delete(key);
  }
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function isSafeId(val) {
  return (
    typeof val === 'string' &&
    val.length >= 1 &&
    val.length <= 128 &&
    /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(val) &&
    !val.includes('..')
  );
}

function assertSafeId(val, label = 'id') {
  if (!isSafeId(val)) throw httpError(400, `Invalid ${label}.`);
  return val;
}

function isSafeBlockId(val) {
  return (
    typeof val === 'string' &&
    val.length >= 1 &&
    val.length <= 200 &&
    /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(val) &&
    !val.includes('..')
  );
}

async function safeReadDir(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

async function safeReadJson(filePath) {
  try {
    return { ok: true, data: await readJsonIfExists(filePath, null) };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

async function moveFileToTrash(archiveDir, targetPath, category) {
  const trashDir = safeResolve(archiveDir, 'trash', 'scholar', slugify(category, 'quotations'));
  await ensureDir(trashDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = crypto.randomBytes(3).toString('hex');
  const dest = safeResolve(trashDir, `${stamp}-${suffix}-${path.basename(targetPath)}`);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      wrote(targetPath);
      await fs.rename(targetPath, dest);
      return path.relative(path.resolve(archiveDir), dest).replaceAll('\\', '/');
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY') && attempt < 5) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  return null;
}

function escapeAttr(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/--/g, '&#45;&#45;')
    .replace(/[\r\n]+/g, ' ');
}

function unescapeAttr(val) {
  return String(val ?? '')
    .replace(/&#45;/g, '-')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeForLooseComparison(str) {
  return String(str || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function readerRoute(textId, blockId) {
  if (!textId) return null;
  if (!blockId) return `#reader/${encodeURIComponent(textId)}`;
  return `#reader/${encodeURIComponent(textId)}?at=${encodeURIComponent(blockId).replace(/%3A/gi, ':')}`;
}

/**
 * Load the verbatim text of a block or footnote from <archive>/books/<workId>/text/*.json.
 */
export async function loadSourceBlock(archiveDir, { workId, textId, blockId }) {
  if (!workId || !isSafeId(workId)) {
    return { exists: false, reason: 'Invalid or missing workId.' };
  }
  const bookDir = safeResolve(archiveDir, 'books', workId);
  const metaRes = await safeReadJson(safeResolve(bookDir, 'meta.json'));
  const meta = metaRes.ok ? metaRes.data : null;
  if (!meta) {
    return { exists: false, reason: `Work "${workId}" not found in archive.` };
  }

  const textDir = safeResolve(bookDir, 'text');
  const files = (await safeReadDir(textDir))
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const slugPart = workId.replace(/^w-/, '');
  let matchedChapter = null;

  for (let i = 0; i < files.length; i++) {
    const chRes = await safeReadJson(safeResolve(textDir, files[i]));
    const ch = chRes.ok ? chRes.data : null;
    if (!ch || typeof ch !== 'object') continue;
    const chNum = ch.n != null ? ch.n : i + 1;
    const resolvedTextId = ch.id || `t-${slugPart}-${chNum}`;
    if (!textId || resolvedTextId === textId) {
      const blocks = Array.isArray(ch.blocks) ? ch.blocks : [];
      for (let bi = 0; bi < blocks.length; bi++) {
        const b = blocks[bi];
        const bNum = b.n != null ? b.n : bi + 1;
        const bId = b.id || `${resolvedTextId}:${bNum}`;
        if (!blockId || bId === blockId || String(bNum) === String(blockId)) {
          const text = Array.isArray(b.lines)
            ? b.lines.map((l) => (typeof l === 'string' ? l : String(l.text || ''))).join('\n')
            : String(b.text || '');
          return {
            exists: true,
            workId,
            workTitle: meta.title || workId,
            textId: resolvedTextId,
            chapterTitle: ch.title || `Chapter ${chNum}`,
            blockId: bId,
            targetType: 'block',
            text,
          };
        }
      }

      const footnotes = Array.isArray(ch.footnotes) ? ch.footnotes : [];
      for (let fi = 0; fi < footnotes.length; fi++) {
        const fn = footnotes[fi];
        const fnId = fn.id || `${resolvedTextId}:fn${fi + 1}`;
        if (blockId && fnId === blockId) {
          const text = Array.isArray(fn.paragraphs)
            ? fn.paragraphs.map(String).join('\n\n')
            : String(fn.text || '');
          return {
            exists: true,
            workId,
            workTitle: meta.title || workId,
            textId: resolvedTextId,
            chapterTitle: ch.title || `Chapter ${chNum}`,
            blockId: fnId,
            targetType: 'footnote',
            text,
          };
        }
      }

      if (textId && resolvedTextId === textId) {
        matchedChapter = resolvedTextId;
        break;
      }
    }
  }

  if (matchedChapter) {
    return { exists: false, reason: `Block "${blockId}" not found in "${matchedChapter}".` };
  }
  return { exists: false, reason: `Text "${textId || blockId}" not found in work "${workId}".` };
}

async function findSourceKeyForWork(archiveDir, workId) {
  if (!workId) return null;
  const dir = safeResolve(archiveDir, 'scholar', 'sources');
  const entries = await safeReadDir(dir);
  for (const d of entries) {
    if (!d.isFile() || !d.name.toLowerCase().endsWith('.json')) continue;
    const res = await safeReadJson(safeResolve(dir, d.name));
    const src = res.ok ? res.data : null;
    if (src && src['x-alexandria']?.workId === workId) {
      return src['citation-key'] || src.id || path.basename(d.name, '.json');
    }
  }
  return null;
}

/**
 * Format a single-line `<!-- ax-quote ... -->` marker.
 * Always strictly one line, and uses the `ax-` prefix so user notes-to-self (`<!-- ... -->`) are never touched.
 */
export function formatQuotationMarker(record) {
  const attrs = [];
  if (record.id) attrs.push(`id="${escapeAttr(record.id)}"`);
  if (record.workId) attrs.push(`work="${escapeAttr(record.workId)}"`);
  if (record.textId) attrs.push(`text="${escapeAttr(record.textId)}"`);
  if (record.blockId) attrs.push(`block="${escapeAttr(record.blockId)}"`);
  if (record.start != null) attrs.push(`start="${Number(record.start)}"`);
  if (record.end != null) attrs.push(`end="${Number(record.end)}"`);
  if (record.page != null && String(record.page).trim() !== '') {
    attrs.push(`page="${escapeAttr(String(record.page).trim())}"`);
  }
  if (record.sourceId) attrs.push(`source="${escapeAttr(record.sourceId)}"`);
  return `<!-- ax-quote ${attrs.join(' ')} -->`;
}

/**
 * Parse a single `<!-- ax-quote ... -->` marker string into its metadata fields.
 */
export function parseSingleQuotationMarker(markerStr) {
  const m = /^<!--\s*ax-quote\s+([\s\S]*?)\s*-->$/.exec(String(markerStr || '').trim());
  if (!m) return null;
  const attrs = {};
  const attrRe = /([a-zA-Z][a-zA-Z0-9_-]*)="([^"]*)"/g;
  let am;
  while ((am = attrRe.exec(m[1])) !== null) {
    attrs[am[1]] = unescapeAttr(am[2]);
  }
  return {
    id: attrs.id || null,
    workId: attrs.work || null,
    textId: attrs.text || null,
    blockId: attrs.block || null,
    start: attrs.start != null && /^\d+$/.test(attrs.start) ? Number(attrs.start) : null,
    end: attrs.end != null && /^\d+$/.test(attrs.end) ? Number(attrs.end) : null,
    page: attrs.page || null,
    sourceId: attrs.source || null,
  };
}

/**
 * Extract the last balanced quoted span (“...”, «...», or "...") from `segment`,
 * supporting nested inner curly quotes/guillemets, trailing citations, trailing prose, and line wraps.
 */
function extractLastQuotedSpan(segment) {
  const s = String(segment || '').trim();
  if (!s) return null;

  // Find the last closing quote mark (”, », or ") in the segment
  let closeIdx = -1;
  let closeChar = '';
  for (let i = s.length - 1; i >= 0; i--) {
    const ch = s[i];
    if (ch === '”' || ch === '»' || ch === '"') {
      closeIdx = i;
      closeChar = ch;
      break;
    }
  }
  if (closeIdx === -1) return null;

  if (closeChar === '”' || closeChar === '»') {
    const openChar = closeChar === '”' ? '“' : '«';
    // Scan forward up to closeIdx to find the outermost opening quote of the span ending at closeIdx.
    // This handles nested inner quotes AND dialogue passages containing an unclosed inner “ or unmatched inner ”.
    let depth = 0;
    let outerStart = -1;
    for (let i = 0; i < closeIdx; i++) {
      if (s[i] === openChar) {
        if (depth === 0) outerStart = i;
        depth += 1;
      } else if (s[i] === closeChar) {
        if (depth > 0) depth -= 1;
      }
    }
    return outerStart !== -1 ? s.slice(outerStart + 1, closeIdx) : null;
  }

  // Straight double quote: find matching opening quote in the segment
  for (let i = closeIdx - 1; i >= 0; i--) {
    if (s[i] === '"') {
      const prev = i > 0 ? s[i - 1] : '';
      if (!prev || /[\s([—–>-]/.test(prev)) {
        return s.slice(i + 1, closeIdx);
      }
    }
  }
  // Fallback to previous straight quote
  const firstOpen = s.lastIndexOf('"', closeIdx - 1);
  return firstOpen !== -1 ? s.slice(firstOpen + 1, closeIdx) : null;
}

/**
 * Your own word on where a block quotation is from is no part of it: last lines like "— Thoreau" and "(Walden, 3)", or
 * "(Walden, 3)" after the words. What stands before it, as further readings of the quotation.
 */
function withoutCredit(bqLines) {
  const cite = /\s*\[[^\]]*@[^\]]*\][.,;:!?]?\s*$/;
  const lines = [...bqLines];
  const last = () => (lines.at(-1) ?? '').replace(cite, '').trim();
  const readings = [];
  const read = () => {
    const words = lines.join('\n').replace(cite, '').trim();
    for (const some of [words, words.replace(/\s*\([^()]*\)[.,;:]?$/, '').trim()]) {
      readings.push(some);
      if (/[”»"][.,;:!?]?$/.test(some)) readings.push(extractLastQuotedSpan(some));
    }
  };
  while (lines.length > 1 && !last()) lines.pop();
  read();
  while (lines.length > 1 && /^(?:(?:[—–]|--)\s*\S|\([^()]*\)[.,;:]?$)/.test(last())) {
    lines.pop();
    while (lines.length > 1 && !last()) lines.pop();
    read();
  }
  return readings;
}

/**
 * Find the start offset of the current paragraph (after the preceding blank line or previous marker).
 */
function findParagraphStart(text, offset) {
  let pos = offset;
  while (pos > 0) {
    const nl = text.lastIndexOf('\n', pos - 1);
    if (nl === -1) return 0;
    const prevNl = text.lastIndexOf('\n', nl - 1);
    const prevLine = text.slice(prevNl + 1, nl);
    if (/^\s*$/.test(prevLine)) {
      return nl + 1;
    }
    pos = nl;
  }
  return 0;
}

/**
 * Find all `<!-- ax-quote ... -->` markers in Markdown (ignoring all other HTML comments),
 * returning exact UTF-16 offsets plus the extracted quotation text.
 */
export function parseQuotationMarkers(markdown) {
  const text = String(markdown ?? '');
  const re = /<!--\s*ax-quote\s+[^\r\n]*?-->/g;
  const results = [];
  let prevMarkerEnd = 0;
  let m;

  while ((m = re.exec(text)) !== null) {
    const meta = parseSingleQuotationMarker(m[0]);
    if (!meta) continue;
    const start = m.index;
    const end = m.index + m[0].length;
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    const beforeOnLine = text.slice(lineStart, start);

    let extractedQuote = null;
    let otherReadings = []; // in a blockquote: the quotation may also be the whole of it, the words between quotation marks it ends with, or what stands before your word on where it is from
    let placement = 'standalone';

    if (beforeOnLine.trimStart().startsWith('>')) {
      // Marker sits at the end of a '>' blockquote line.
      // Check if an inline quotation (“...” [@k, 1]) was pasted inside a single blockquote line first.
      const linesBefore = text.slice(prevMarkerEnd, lineStart).replace(/\r?\n$/, '').split(/\r?\n/);
      const currentBqLine = beforeOnLine.replace(/^\s*>\s?/, '');
      const bqLines = [currentBqLine];
      if (lineStart > prevMarkerEnd) {
        for (let idx = linesBefore.length - 1; idx >= 0; idx--) {
          if (/^\s*>/.test(linesBefore[idx])) {
            bqLines.unshift(linesBefore[idx].replace(/^\s*>\s?/, ''));
          } else {
            break;
          }
        }
      }
      const withoutTrailingCite = currentBqLine.replace(/\s*\[[^\]]*@[^\]]*\][.,;:!?]?\s*$/, '').trim();
      const inlineInsideBq =
        bqLines.length === 1 && /[”»"]$/.test(withoutTrailingCite)
          ? extractLastQuotedSpan(currentBqLine)
          : null;
      if (inlineInsideBq != null) {
        placement = 'inline';
        extractedQuote = inlineInsideBq;
      } else {
        placement = 'inline-block';
        extractedQuote = bqLines
          .join('\n')
          .replace(/\s*\[[^\]]*@[^\]]*\]\s*$/, '')
          .trim();
      }
      const whole = bqLines.join('\n').replace(/\s*\[[^\]]*@[^\]]*\][.,;:!?]?\s*$/, '').trim();
      // Never its last line alone: what was written above the copied words stands in the quotation too.
      const between = /[”»"][.,;:!?]?$/.test(withoutTrailingCite) ? extractLastQuotedSpan(bqLines.join('\n')) : null;
      otherReadings = [whole, between, ...withoutCredit(bqLines)];
    } else if (beforeOnLine.trim()) {
      // Inline marker after text on the same line (may wrap across lines within the same paragraph)
      placement = 'inline';
      const paraStart = Math.max(prevMarkerEnd, findParagraphStart(text, lineStart));
      const paraSegment = text.slice(paraStart, start);
      extractedQuote = extractLastQuotedSpan(paraSegment);
    } else {
      // Marker is alone on its own line: must immediately follow a blockquote or quoted paragraph (no blank line!)
      placement = 'after-block';
      if (lineStart > prevMarkerEnd) {
        const prevLineEnd = text[lineStart - 1] === '\n'
          ? (text[lineStart - 2] === '\r' ? lineStart - 2 : lineStart - 1)
          : lineStart;
        const prevLineStart = text.lastIndexOf('\n', prevLineEnd - 1) + 1;
        const prevLine = text.slice(prevLineStart, prevLineEnd);

        if (prevLine.trim()) {
          if (/^\s*>/.test(prevLine)) {
            const blockSlice = text.slice(prevMarkerEnd, prevLineEnd);
            const lines = blockSlice.split(/\r?\n/);
            const bqLines = [];
            for (let idx = lines.length - 1; idx >= 0; idx--) {
              if (/^\s*>/.test(lines[idx])) {
                bqLines.unshift(lines[idx].replace(/^\s*>\s?/, ''));
              } else {
                break;
              }
            }
            if (bqLines.length) {
              extractedQuote = bqLines
                .join('\n')
                .replace(/\s*\[[^\]]*@[^\]]*\]\s*$/, '')
                .trim();
              otherReadings = withoutCredit(bqLines);
            }
          } else {
            const paraStart = Math.max(prevMarkerEnd, findParagraphStart(text, prevLineStart));
            const paraSegment = text.slice(paraStart, prevLineEnd);
            extractedQuote = extractLastQuotedSpan(paraSegment);
          }
        }
      }
    }

    otherReadings = [...new Set(otherReadings)].filter((x) => x && x !== extractedQuote);
    prevMarkerEnd = end;
    results.push({
      start,
      end,
      raw: m[0],
      placement,
      extractedQuote,
      ...(otherReadings.length ? { otherReadings } : {}),
      ...meta,
    });
  }

  return results;
}

/**
 * Allocate the next quotation ID, checking BOTH active quotations and trash so a deleted ID is never reused.
 */
async function nextQuotationId(archiveDir) {
  const activeDir = safeResolve(archiveDir, 'scholar', 'quotations');
  const trashDir = safeResolve(archiveDir, 'trash', 'scholar', 'quotations');
  const [activeEntries, trashEntries] = await Promise.all([
    safeReadDir(activeDir),
    safeReadDir(trashDir),
  ]);

  let maxNum = 0;
  const seen = new Set();

  for (const d of activeEntries) {
    if (!d.isFile() || !d.name.toLowerCase().endsWith('.json')) continue;
    const base = path.basename(d.name, '.json');
    seen.add(base.toLowerCase());
    const m = /^q-(\d+)$/i.exec(base);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }

  for (const d of trashEntries) {
    if (!d.isFile() || !d.name.toLowerCase().endsWith('.json')) continue;
    // Trashed filenames are "<timestamp>-<hex>-q-<nnn>.json"
    const m = /(?:^|-)q-(\d+)\.json$/i.exec(d.name);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
      seen.add(`q-${String(n).padStart(3, '0')}`);
    }
  }

  let next = maxNum + 1;
  let candidate = `q-${String(next).padStart(3, '0')}`;
  while (seen.has(candidate.toLowerCase())) {
    next += 1;
    candidate = `q-${String(next).padStart(3, '0')}`;
  }
  return candidate;
}

function formatLocatorForCitation(page) {
  const s = String(page || '').trim();
  if (!s) return '';
  return s;
}

/**
 * Copy a passage from the Reader with full source provenance (work, text, block, offsets, page).
 * Refuses invented quotations that do not appear in the source block, and refuses out-of-range offsets.
 */
export async function copyQuotationFromReader(
  archiveDir,
  {
    workId,
    textId = null,
    blockId,
    start = null,
    end = null,
    page = null,
    quote = null,
    sourceId = null,
    manuscriptId = null,
    chapterId = null,
    style = 'inline',
    save = true,
  } = {}
) {
  assertSafeId(workId, 'workId');
  if (textId != null && textId !== '') assertSafeId(textId, 'textId');
  if (!blockId || !isSafeBlockId(blockId)) {
    throw httpError(400, 'blockId is required.');
  }
  if (sourceId != null && sourceId !== '') assertSafeId(sourceId, 'sourceId');

  const block = await loadSourceBlock(archiveDir, { workId, textId, blockId });
  if (!block.exists) {
    throw httpError(404, block.reason);
  }

  const hasStart = start !== null && start !== undefined;
  const hasEnd = end !== null && end !== undefined;
  if (hasStart || hasEnd) {
    if (
      typeof start !== 'number' || !Number.isInteger(start) ||
      typeof end !== 'number' || !Number.isInteger(end) ||
      start < 0 || end <= start || end > block.text.length
    ) {
      throw httpError(400, `Quotation offsets [${start}, ${end}) are out of range for block "${block.blockId}" (length ${block.text.length}).`);
    }
  }

  let resolvedQuote = '';
  let resolvedStart = hasStart ? start : null;
  let resolvedEnd = hasEnd ? end : null;

  if (typeof quote === 'string' && quote.length > 0) {
    // Verify the supplied quotation genuinely appears in the source block (never invent a quotation!)
    if (hasStart && hasEnd) {
      if (block.text.slice(start, end) !== quote) {
        throw httpError(400, 'Quotation text does not match the specified offsets in the source block.');
      }
      resolvedQuote = quote;
    } else {
      const idx = block.text.indexOf(quote);
      if (idx === -1) {
        throw httpError(400, 'Quotation text does not appear in the specified source block.');
      }
      resolvedQuote = quote;
      resolvedStart = idx;
      resolvedEnd = idx + quote.length;
    }
  } else if (hasStart && hasEnd) {
    resolvedQuote = block.text.slice(start, end);
  } else {
    resolvedQuote = block.text;
    resolvedStart = 0;
    resolvedEnd = block.text.length;
  }

  if (!resolvedQuote.trim()) {
    throw httpError(400, 'Quotation text is empty.');
  }

  const resolvedSourceId = sourceId || (await findSourceKeyForWork(archiveDir, workId));
  const cleanPage = page != null && String(page).trim() !== '' ? String(page).trim() : null;

  const persist = async () => {
    const id = save ? await nextQuotationId(archiveDir) : 'q-preview';
    const record = {
      id,
      workId: block.workId,
      workTitle: block.workTitle,
      textId: block.textId,
      chapterTitle: block.chapterTitle,
      blockId: block.blockId,
      start: resolvedStart,
      end: resolvedEnd,
      page: cleanPage,
      sourceId: resolvedSourceId || null,
      quote: resolvedQuote,
      manuscriptId: manuscriptId || null,
      chapterId: chapterId || null,
      route: readerRoute(block.textId, block.blockId),
      created: new Date().toISOString(),
    };

    if (save) {
      const dir = safeResolve(archiveDir, 'scholar', 'quotations');
      await ensureDir(dir);
      await atomicWriteJson(safeResolve(dir, `${id}.json`), record);
    }
    return record;
  };

  const quotation = save ? await withLock(archiveDir, persist) : await persist();
  const marker = formatQuotationMarker(quotation);
  const loc = formatLocatorForCitation(cleanPage);
  const citation = quotation.sourceId
    ? (loc ? `[@${quotation.sourceId}, ${loc}]` : `[@${quotation.sourceId}]`)
    : '';

  const isBlock = style === 'block' || resolvedQuote.includes('\n');
  let markdown;
  let plainText;
  let html;

  const dataAttrs = [
    `data-ax-quote-id="${escapeAttr(quotation.id)}"`,
    `data-ax-work="${escapeAttr(quotation.workId)}"`,
    `data-ax-text="${escapeAttr(quotation.textId)}"`,
    `data-ax-block="${escapeAttr(quotation.blockId)}"`,
    ...(cleanPage ? [`data-ax-page="${escapeAttr(cleanPage)}"`] : []),
  ].join(' ');

  if (isBlock) {
    const bqBody = resolvedQuote.split(/\r?\n/).map((line) => `> ${line}`).join('\n');
    const citeLine = citation ? `\n> ${citation}` : '';
    markdown = `${bqBody}${citeLine}\n${marker}`;
    plainText = citation ? `${resolvedQuote}\n${citation}` : resolvedQuote;
    html = `<blockquote ${dataAttrs}><p>${escapeHtml(resolvedQuote)}</p>${citation ? `<footer>${escapeHtml(citation)}</footer>` : ''}</blockquote>`;
  } else {
    const citePart = citation ? ` ${citation}` : '';
    markdown = `“${resolvedQuote}”${citePart} ${marker}`;
    plainText = `“${resolvedQuote}”${citePart}`;
    html = `<span ${dataAttrs}>“${escapeHtml(resolvedQuote)}”${escapeHtml(citePart)}</span>`;
  }

  return {
    quotation,
    marker,
    citation,
    markdown,
    plainText,
    html,
  };
}

export async function listQuotations(archiveDir, filter = {}) {
  const dir = safeResolve(archiveDir, 'scholar', 'quotations');
  const entries = (await safeReadDir(dir))
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const items = [];
  for (const name of entries) {
    const res = await safeReadJson(safeResolve(dir, name));
    if (!res.ok || !res.data || typeof res.data !== 'object') continue;
    const data = res.data;
    if (filter.workId && data.workId !== filter.workId) continue;
    if (filter.textId && data.textId !== filter.textId) continue;
    if (filter.manuscriptId && data.manuscriptId !== filter.manuscriptId) continue;
    if (filter.chapterId && data.chapterId !== filter.chapterId) continue;
    items.push(data);
  }
  return items;
}

export async function getQuotation(archiveDir, id) {
  assertSafeId(id, 'quotation id');
  const res = await safeReadJson(safeResolve(archiveDir, 'scholar', 'quotations', `${id}.json`));
  return res.ok ? res.data : null;
}

export async function deleteQuotation(archiveDir, id) {
  assertSafeId(id, 'quotation id');
  return withLock(archiveDir, async () => {
    const filePath = safeResolve(archiveDir, 'scholar', 'quotations', `${id}.json`);
    const res = await safeReadJson(filePath);
    if (!res.ok || !res.data) throw httpError(404, `Quotation "${id}" not found.`);
    const trashedTo = await moveFileToTrash(archiveDir, filePath, 'quotations');
    return { ok: true, id, trashedTo };
  });
}

/**
 * Resolve a quotation id or `<!-- ax-quote ... -->` marker back to its live source passage in the Reader.
 */
export async function resolveQuotationTarget(archiveDir, idOrMarker) {
  const str = String(idOrMarker || '').trim();
  if (!str) throw httpError(400, 'Quotation id or marker is required.');

  let ref = null;
  if (str.startsWith('<!--')) {
    ref = parseSingleQuotationMarker(str);
    if (!ref) throw httpError(400, 'Invalid quotation marker.');
    if (ref.id && (!ref.workId || !ref.blockId)) {
      const saved = await getQuotation(archiveDir, ref.id);
      if (saved) ref = { ...saved, ...ref };
    }
  } else {
    const saved = await getQuotation(archiveDir, str);
    if (!saved) throw httpError(404, `Quotation "${str}" not found.`);
    ref = saved;
  }

  const block = await loadSourceBlock(archiveDir, {
    workId: ref.workId,
    textId: ref.textId,
    blockId: ref.blockId,
  });

  const resolvedTextId = block.exists ? block.textId : ref.textId;
  const resolvedBlockId = block.exists ? block.blockId : ref.blockId;

  return {
    id: ref.id || null,
    workId: ref.workId,
    textId: resolvedTextId,
    blockId: resolvedBlockId,
    start: ref.start ?? null,
    end: ref.end ?? null,
    page: ref.page ?? null,
    sourceId: ref.sourceId ?? null,
    route: readerRoute(resolvedTextId, resolvedBlockId),
    exists: block.exists,
    ...(block.exists
      ? { workTitle: block.workTitle, chapterTitle: block.chapterTitle, blockText: block.text }
      : { reason: block.reason }),
  };
}

function compareQuoteToBlock(actualQuote, blockText, recordedStart, recordedEnd, savedQuote = null) {
  const hasRecordedSpan =
    recordedStart != null &&
    recordedEnd != null &&
    recordedStart >= 0 &&
    recordedEnd <= blockText.length &&
    recordedEnd > recordedStart;

  if (hasRecordedSpan) {
    const expected = blockText.slice(recordedStart, recordedEnd);
    if (actualQuote === expected) {
      return { status: 'exact', shifted: false, expected };
    }
    if (normalizeForLooseComparison(actualQuote) === normalizeForLooseComparison(expected)) {
      return {
        status: 'whitespace_diff',
        shifted: false,
        expected,
        reason: 'Quotation matches source only after normalizing whitespace or quotation marks.',
      };
    }
    // Only treat as a shifted exact match if the manuscript still holds the exact originally-copied quote
    // and that full quote moved to a different offset in the source block.
    if (savedQuote && actualQuote === savedQuote) {
      const shiftedIdx = blockText.indexOf(actualQuote);
      if (shiftedIdx !== -1) {
        return {
          status: 'exact',
          shifted: true,
          foundStart: shiftedIdx,
          foundEnd: shiftedIdx + actualQuote.length,
          expected: actualQuote,
        };
      }
    }
    return {
      status: 'changed',
      shifted: false,
      expected,
      reason: 'Quotation no longer matches the source block.',
    };
  }

  const exactIdx = blockText.indexOf(actualQuote);
  if (exactIdx !== -1) {
    return {
      status: 'exact',
      shifted: false,
      foundStart: exactIdx,
      foundEnd: exactIdx + actualQuote.length,
      expected: actualQuote,
    };
  }

  const normActual = normalizeForLooseComparison(actualQuote);
  const normBlock = normalizeForLooseComparison(blockText);
  if (normActual && normBlock.includes(normActual)) {
    return {
      status: 'whitespace_diff',
      shifted: false,
      expected: blockText,
      reason: 'Quotation matches source only after normalizing whitespace or quotation marks.',
    };
  }

  return {
    status: 'changed',
    shifted: false,
    expected: blockText,
    reason: 'Quotation no longer matches the source block.',
  };
}

async function resolveManuscriptChapterFiles(msDir, meta) {
  const mdFiles = (await safeReadDir(msDir))
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const byNum = new Map();
  for (const f of mdFiles) {
    const m = /^(\d+)(?:-(.*))?\.md$/i.exec(f);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!byNum.has(n)) byNum.set(n, f);
    }
  }

  const chapters = [];
  const used = new Set();
  for (const ch of Array.isArray(meta?.chapters) ? meta.chapters : []) {
    if (!ch || typeof ch !== 'object') continue;
    const file = (ch.file && mdFiles.includes(ch.file)) ? ch.file : (ch.n != null ? byNum.get(Number(ch.n)) : null);
    if (file) {
      used.add(file);
      chapters.push({ id: ch.id, n: ch.n, file });
    }
  }
  for (const f of mdFiles) {
    if (used.has(f)) continue;
    const m = /^(\d+)/.exec(f);
    const n = m ? parseInt(m[1], 10) : null;
    chapters.push({ id: `${path.basename(msDir)}/${n != null ? String(n).padStart(2, '0') : f}`, n, file: f });
  }
  return chapters;
}

/**
 * Check quotations in Markdown (and/or saved quotation records / manuscript chapters) against their live sources.
 * Never falls back to a saved quotation record when checking a manuscript marker whose quote could not be extracted.
 */
export async function verifyQuotations(
  archiveDir,
  { markdown = null, manuscriptId = null, chapterId = null, includeRecords = true } = {}
) {
  const results = [];
  const warnings = [];

  async function checkMarkerList(markers, locationMeta) {
    for (const marker of markers) {
      let ref = marker;
      let savedRecord = null;
      if (marker.id) {
        try {
          savedRecord = await getQuotation(archiveDir, marker.id);
        } catch {
          savedRecord = null;
        }
        if (savedRecord) {
          ref = {
            ...savedRecord,
            ...Object.fromEntries(Object.entries(marker).filter(([, v]) => v != null)),
          };
        }
      }

      const block = await loadSourceBlock(archiveDir, {
        workId: ref.workId,
        textId: ref.textId,
        blockId: ref.blockId,
      });

      if (!block.exists) {
        results.push({
          id: ref.id || null,
          status: 'source_missing',
          workId: ref.workId,
          textId: ref.textId,
          blockId: ref.blockId,
          page: ref.page || null,
          actual: marker.extractedQuote || '',
          expected: null,
          reason: block.reason,
          location: { ...locationMeta, start: marker.start, end: marker.end },
        });
        continue;
      }

      // IMPORTANT: Never substitute savedRecord.quote when verifying a manuscript marker!
      // If no quoted text was extracted from the manuscript itself, report it as changed.
      let actualQuote = marker.extractedQuote;
      if (!actualQuote || !actualQuote.trim()) {
        const expected =
          ref.start != null && ref.end != null && ref.end <= block.text.length
            ? block.text.slice(ref.start, ref.end)
            : (savedRecord?.quote || block.text);
        results.push({
          id: ref.id || null,
          status: 'changed',
          shifted: false,
          workId: block.workId,
          textId: block.textId,
          blockId: block.blockId,
          page: ref.page || null,
          route: readerRoute(block.textId, block.blockId),
          actual: '',
          expected,
          reason: 'Quotation marker has no accompanying quoted text in the manuscript.',
          location: { ...locationMeta, start: marker.start, end: marker.end },
        });
        continue;
      }

      let cmp = compareQuoteToBlock(actualQuote, block.text, ref.start, ref.end, savedRecord?.quote || null);
      // Another reading counts only where the marker says which words were copied: a part of them is never enough.
      if (cmp.status === 'changed' && ref.start != null && ref.end > ref.start && ref.end <= block.text.length) {
        for (const reading of marker.otherReadings || []) {
          const other = compareQuoteToBlock(reading, block.text, ref.start, ref.end, savedRecord?.quote || null);
          if (other.status === 'changed') continue;
          actualQuote = reading;
          cmp = other;
          break;
        }
      }
      results.push({
        id: ref.id || null,
        status: cmp.status,
        shifted: Boolean(cmp.shifted),
        ...(cmp.foundStart != null ? { foundStart: cmp.foundStart, foundEnd: cmp.foundEnd } : {}),
        workId: block.workId,
        textId: block.textId,
        blockId: block.blockId,
        page: ref.page || null,
        route: readerRoute(block.textId, block.blockId),
        actual: actualQuote,
        expected: cmp.expected,
        ...(cmp.reason ? { reason: cmp.reason } : {}),
        location: { ...locationMeta, start: marker.start, end: marker.end },
      });
    }
  }

  if (typeof markdown === 'string') {
    const markers = parseQuotationMarkers(markdown);
    await checkMarkerList(markers, { kind: 'markdown', manuscriptId, chapterId });
  } else {
    const msRoot = safeResolve(archiveDir, 'manuscripts');
    const msDirs = manuscriptId
      ? [assertSafeId(manuscriptId, 'manuscriptId')]
      : (await safeReadDir(msRoot)).filter((d) => d.isDirectory()).map((d) => d.name).sort();

    for (const msId of msDirs) {
      const msDir = safeResolve(msRoot, msId);
      const metaRes = await safeReadJson(safeResolve(msDir, 'manuscript.json'));
      const meta = metaRes.ok ? metaRes.data : null;
      const chapters = await resolveManuscriptChapterFiles(msDir, meta);

      for (const ch of chapters) {
        if (
          chapterId &&
          ch.id !== chapterId &&
          String(ch.n) !== String(chapterId) &&
          String(ch.n).padStart(2, '0') !== String(chapterId)
        ) {
          continue;
        }
        let md;
        try {
          md = await fs.readFile(safeResolve(msDir, ch.file), 'utf8');
        } catch {
          continue;
        }
        const markers = parseQuotationMarkers(md);
        await checkMarkerList(markers, { kind: 'chapter', manuscriptId: msId, chapterId: ch.id, file: ch.file });
      }
    }

    if (includeRecords) {
      const seenRecordIds = new Set(results.map((r) => r.id).filter(Boolean));
      const qDir = safeResolve(archiveDir, 'scholar', 'quotations');
      const qFiles = (await safeReadDir(qDir))
        .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
        .map((d) => d.name)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

      for (const fileName of qFiles) {
        const res = await safeReadJson(safeResolve(qDir, fileName));
        if (!res.ok) {
          warnings.push(`Skipped unreadable quotation file "${fileName}": ${res.error}`);
          continue;
        }
        const rec = res.data;
        if (!rec || typeof rec !== 'object') continue;
        if (manuscriptId && rec.manuscriptId !== manuscriptId) continue;
        if (chapterId && rec.chapterId !== chapterId) continue;
        if (seenRecordIds.has(rec.id)) continue;

        const block = await loadSourceBlock(archiveDir, {
          workId: rec.workId,
          textId: rec.textId,
          blockId: rec.blockId,
        });
        if (!block.exists) {
          results.push({
            id: rec.id,
            status: 'source_missing',
            workId: rec.workId,
            textId: rec.textId,
            blockId: rec.blockId,
            page: rec.page || null,
            actual: rec.quote,
            expected: null,
            reason: block.reason,
            location: { kind: 'record' },
          });
          continue;
        }
        const cmp = compareQuoteToBlock(rec.quote, block.text, rec.start, rec.end);
        results.push({
          id: rec.id,
          status: cmp.status,
          shifted: Boolean(cmp.shifted),
          workId: block.workId,
          textId: block.textId,
          blockId: block.blockId,
          page: rec.page || null,
          route: readerRoute(block.textId, block.blockId),
          actual: rec.quote,
          expected: cmp.expected,
          ...(cmp.reason ? { reason: cmp.reason } : {}),
          location: { kind: 'record' },
        });
      }
    }
  }

  const exact = results.filter((r) => r.status === 'exact').length;
  const shifted = results.filter((r) => r.shifted).length;
  const whitespaceDiff = results.filter((r) => r.status === 'whitespace_diff').length;
  const changed = results.filter((r) => r.status === 'changed').length;
  const sourceMissing = results.filter((r) => r.status === 'source_missing').length;
  const mismatches = results.filter((r) => r.status !== 'exact');

  return {
    ok: mismatches.length === 0,
    total: results.length,
    exact,
    shifted,
    whitespaceDiff,
    changed,
    sourceMissing,
    results,
    mismatches,
    warnings,
  };
}
