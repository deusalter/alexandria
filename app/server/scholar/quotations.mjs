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

async function moveFileToTrash(archiveDir, targetPath, category) {
  const trashDir = safeResolve(archiveDir, 'trash', 'scholar', slugify(category, 'quotations'));
  await ensureDir(trashDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = crypto.randomBytes(3).toString('hex');
  const dest = safeResolve(trashDir, `${stamp}-${suffix}-${path.basename(targetPath)}`);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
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

/**
 * Load the verbatim text of a block or footnote from <archive>/books/<workId>/text/*.json.
 */
export async function loadSourceBlock(archiveDir, { workId, textId, blockId }) {
  if (!workId || !isSafeId(workId)) {
    return { exists: false, reason: 'Invalid or missing workId.' };
  }
  const bookDir = safeResolve(archiveDir, 'books', workId);
  const meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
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
    const ch = await readJsonIfExists(safeResolve(textDir, files[i]), null);
    if (!ch || typeof ch !== 'object') continue;
    const chNum = ch.n != null ? ch.n : i + 1;
    const resolvedTextId = ch.id || `t-${slugPart}-${chNum}`;
    if (!textId || resolvedTextId === textId) {
      // Check blocks and footnotes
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
    try {
      const src = await readJsonIfExists(safeResolve(dir, d.name), null);
      if (src && src['x-alexandria']?.workId === workId) {
        return src['citation-key'] || src.id || path.basename(d.name, '.json');
      }
    } catch {
      // Ignore malformed source files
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
 * Find all `<!-- ax-quote ... -->` markers in Markdown (ignoring all other HTML comments),
 * returning exact UTF-16 offsets plus the extracted quotation text on the same line or preceding blockquote.
 */
export function parseQuotationMarkers(markdown) {
  const text = String(markdown ?? '');
  const re = /<!--\s*ax-quote\s+[^\r\n]*?-->/g;
  const results = [];
  let m;

  while ((m = re.exec(text)) !== null) {
    const meta = parseSingleQuotationMarker(m[0]);
    if (!meta) continue;
    const start = m.index;
    const end = m.index + m[0].length;
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    const beforeOnLine = text.slice(lineStart, start).trim();

    let extractedQuote = null;
    let placement = 'standalone';

    if (beforeOnLine) {
      placement = 'inline';
      // Strip optional trailing Pandoc citation `[@key, ...]` before finding the quoted span
      const withoutCite = beforeOnLine.replace(/\s*\[[^\]]*@[^\]]*\]\s*$/, '').trim();
      // Match last curly-quoted or straight-quoted span on the line
      const curly = /“([^”]*)”\s*[.,;:]?$/.exec(withoutCite);
      const straight = /"([^"]*)"\s*[.,;:]?$/.exec(withoutCite);
      if (curly) extractedQuote = curly[1];
      else if (straight) extractedQuote = straight[1];
      else if (withoutCite.startsWith('>')) {
        extractedQuote = withoutCite.replace(/^>\s?/, '').replace(/^["“]|["”]$/g, '').trim();
      }
    } else {
      // Standalone marker on line directly after a blockquote (> ...) or quoted paragraph
      placement = 'after-block';
      const beforeBlock = text.slice(0, lineStart).replace(/\r?\n$/, '');
      const lines = beforeBlock.split(/\r?\n/);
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
      } else if (lines.length) {
        const prevLine = lines[lines.length - 1].trim();
        const withoutCite = prevLine.replace(/\s*\[[^\]]*@[^\]]*\]\s*$/, '').trim();
        const curly = /“([^”]*)”\s*[.,;:]?$/.exec(withoutCite);
        const straight = /"([^"]*)"\s*[.,;:]?$/.exec(withoutCite);
        if (curly) extractedQuote = curly[1];
        else if (straight) extractedQuote = straight[1];
      }
    }

    results.push({
      start,
      end,
      raw: m[0],
      placement,
      extractedQuote,
      ...meta,
    });
  }

  return results;
}

async function nextQuotationId(archiveDir) {
  const dir = safeResolve(archiveDir, 'scholar', 'quotations');
  const entries = await safeReadDir(dir);
  let maxNum = 0;
  const seen = new Set();
  for (const d of entries) {
    if (!d.isFile() || !d.name.toLowerCase().endsWith('.json')) continue;
    const base = path.basename(d.name, '.json');
    seen.add(base.toLowerCase());
    const m = /^q-(\d+)$/i.exec(base);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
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

/**
 * Copy a passage from the Reader with full source provenance (work, text, block, offsets, page).
 * Saves a quotation record in <archive>/scholar/quotations/<id>.json (when `save` is true)
 * and returns ready-to-paste Markdown, plain text, and HTML fragments.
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

  let resolvedQuote = typeof quote === 'string' && quote.length > 0 ? quote : '';
  let resolvedStart = typeof start === 'number' && Number.isInteger(start) && start >= 0 ? start : null;
  let resolvedEnd = typeof end === 'number' && Number.isInteger(end) && end >= 0 ? end : null;

  if (!resolvedQuote) {
    if (resolvedStart != null && resolvedEnd != null && resolvedEnd > resolvedStart && resolvedEnd <= block.text.length) {
      resolvedQuote = block.text.slice(resolvedStart, resolvedEnd);
    } else {
      resolvedQuote = block.text;
      resolvedStart = 0;
      resolvedEnd = block.text.length;
    }
  } else if (resolvedStart == null || resolvedEnd == null) {
    const idx = block.text.indexOf(resolvedQuote);
    if (idx !== -1) {
      resolvedStart = idx;
      resolvedEnd = idx + resolvedQuote.length;
    }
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
      route: `#reader/${block.textId}/${block.blockId}`,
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
  const citation = quotation.sourceId
    ? (cleanPage ? `[@${quotation.sourceId}, p. ${cleanPage}]` : `[@${quotation.sourceId}]`)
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
    const data = await readJsonIfExists(safeResolve(dir, name), null);
    if (!data || typeof data !== 'object') continue;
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
  return readJsonIfExists(safeResolve(archiveDir, 'scholar', 'quotations', `${id}.json`), null);
}

export async function deleteQuotation(archiveDir, id) {
  assertSafeId(id, 'quotation id');
  return withLock(archiveDir, async () => {
    const filePath = safeResolve(archiveDir, 'scholar', 'quotations', `${id}.json`);
    const existing = await readJsonIfExists(filePath, null);
    if (!existing) throw httpError(404, `Quotation "${id}" not found.`);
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

  return {
    id: ref.id || null,
    workId: ref.workId,
    textId: block.exists ? block.textId : ref.textId,
    blockId: block.exists ? block.blockId : ref.blockId,
    start: ref.start ?? null,
    end: ref.end ?? null,
    page: ref.page ?? null,
    sourceId: ref.sourceId ?? null,
    route: ref.textId && ref.blockId ? `#reader/${ref.textId}/${ref.blockId}` : null,
    exists: block.exists,
    ...(block.exists
      ? { workTitle: block.workTitle, chapterTitle: block.chapterTitle, blockText: block.text }
      : { reason: block.reason }),
  };
}

function compareQuoteToBlock(actualQuote, blockText, recordedStart, recordedEnd) {
  if (
    recordedStart != null &&
    recordedEnd != null &&
    recordedStart >= 0 &&
    recordedEnd <= blockText.length &&
    blockText.slice(recordedStart, recordedEnd) === actualQuote
  ) {
    return { status: 'exact', shifted: false, expected: actualQuote };
  }

  const exactIdx = blockText.indexOf(actualQuote);
  if (exactIdx !== -1) {
    return {
      status: 'exact',
      shifted: true,
      foundStart: exactIdx,
      foundEnd: exactIdx + actualQuote.length,
      expected: actualQuote,
    };
  }

  const normActual = normalizeForLooseComparison(actualQuote);
  const normBlock = normalizeForLooseComparison(blockText);
  if (normActual && normBlock.includes(normActual)) {
    const expected =
      recordedStart != null && recordedEnd != null && recordedEnd <= blockText.length
        ? blockText.slice(recordedStart, recordedEnd)
        : blockText;
    return {
      status: 'whitespace_diff',
      shifted: false,
      expected,
      reason: 'Quotation matches source only after normalizing whitespace or quotation marks.',
    };
  }

  const expected =
    recordedStart != null && recordedEnd != null && recordedEnd <= blockText.length
      ? blockText.slice(recordedStart, recordedEnd)
      : blockText;
  return {
    status: 'changed',
    shifted: false,
    expected,
    reason: 'Quotation no longer matches the source block.',
  };
}

/**
 * Check quotations in Markdown (and/or saved quotation records / manuscript chapters) against their live sources.
 * Reports exact, shifted, whitespace_diff, changed, and source_missing statuses.
 */
export async function verifyQuotations(
  archiveDir,
  { markdown = null, manuscriptId = null, chapterId = null, includeRecords = true } = {}
) {
  const results = [];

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

      const actualQuote = marker.extractedQuote ?? savedRecord?.quote ?? '';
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
          actual: actualQuote,
          expected: null,
          reason: block.reason,
          location: { ...locationMeta, start: marker.start, end: marker.end },
        });
        continue;
      }

      if (!actualQuote) {
        results.push({
          id: ref.id || null,
          status: 'changed',
          workId: block.workId,
          textId: block.textId,
          blockId: block.blockId,
          page: ref.page || null,
          actual: '',
          expected: ref.start != null && ref.end != null ? block.text.slice(ref.start, ref.end) : block.text,
          reason: 'Quotation marker has no accompanying quoted text.',
          location: { ...locationMeta, start: marker.start, end: marker.end },
        });
        continue;
      }

      const cmp = compareQuoteToBlock(actualQuote, block.text, ref.start, ref.end);
      results.push({
        id: ref.id || null,
        status: cmp.status,
        shifted: Boolean(cmp.shifted),
        ...(cmp.foundStart != null ? { foundStart: cmp.foundStart, foundEnd: cmp.foundEnd } : {}),
        workId: block.workId,
        textId: block.textId,
        blockId: block.blockId,
        page: ref.page || null,
        route: `#reader/${block.textId}/${block.blockId}`,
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
    // Check manuscript chapters on disk
    const msRoot = safeResolve(archiveDir, 'manuscripts');
    const msDirs = manuscriptId
      ? [assertSafeId(manuscriptId, 'manuscriptId')]
      : (await safeReadDir(msRoot)).filter((d) => d.isDirectory()).map((d) => d.name).sort();

    for (const msId of msDirs) {
      const msDir = safeResolve(msRoot, msId);
      const meta = await readJsonIfExists(safeResolve(msDir, 'manuscript.json'), null);
      if (!meta || !Array.isArray(meta.chapters)) continue;
      for (const ch of meta.chapters) {
        if (chapterId && ch.id !== chapterId && String(ch.n) !== String(chapterId)) continue;
        if (!ch.file) continue;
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

    // Also check registered quotation records not already checked via manuscript markers
    if (includeRecords) {
      const seenRecordIds = new Set(results.map((r) => r.id).filter(Boolean));
      const records = await listQuotations(archiveDir, {
        ...(manuscriptId ? { manuscriptId } : {}),
        ...(chapterId ? { chapterId } : {}),
      });
      for (const rec of records) {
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
          route: `#reader/${block.textId}/${block.blockId}`,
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
  };
}
