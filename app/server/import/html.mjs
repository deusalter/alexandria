import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseDocument } from 'htmlparser2';
import {
  httpError,
  collapseProseWhitespace,
  computeSourceHash,
  inspectAndSanitizeImage,
  sanitizeAssetFilename,
  decodeTextBuffer,
  parseYearValue,
  splitBlocksIntoChapters,
  finalizeDocumentWork,
  safeResolve,
} from './common.mjs';
import {
  isElement,
  tagName,
  getAttr,
  findFirstTag,
  extractPlainTextSimple,
  extractHtmlDocument,
  cutMarker,
  collectNoteCalls,
} from './html-extract.mjs';

const SITE_TITLE_SUFFIX_RE = /\s*(?:\||—|–|-)\s*(?:Project Gutenberg(?: eBook)?|Standard Ebooks|Wikisource|Internet Archive|Archive\.org)\s*$/i;
const PG_EBOOK_TITLE_RE = /^The Project Gutenberg eBook of\s+(.+?)(?:,\s*by\s+(.+))?$/i;
const PG_SEPARATOR_BANNER_RE = /^\*{2,}\s*(?:START|END)\s+OF\s+(?:THIS|THE)\s+PROJECT\s+GUTENBERG\b.*\*{2,}$/i;
const BYLINE_AUTHOR_RE = /^[\p{L}][\p{L}\s.'’-]{1,58}$/u;

function cleanHtmlTitleAndAuthor(rawTitle, rawAuthor) {
  let title = collapseProseWhitespace(rawTitle || '');
  let author = collapseProseWhitespace(rawAuthor || '');
  const pgMatch = PG_EBOOK_TITLE_RE.exec(title);
  if (pgMatch) {
    title = pgMatch[1].replace(/[\s,.;:]+$/, '').trim();
    if (!author && pgMatch[2]) author = pgMatch[2].replace(/[\s.]+$/, '').trim();
  }
  const stripped = title.replace(SITE_TITLE_SUFFIX_RE, '').trim();
  if (stripped.length >= 2) title = stripped;
  return { title, author };
}

function extractBylineAuthor(headingText, cleanTitle) {
  const s = collapseProseWhitespace(headingText || '');
  const m = /^(.+?)[.,:;]\s+by\s+(.+?)\.?\s*$/i.exec(s);
  if (!m) return '';
  const headPart = m[1].replace(/[\s.,:;]+$/, '').trim();
  const cand = m[2].replace(/[\s.]+$/, '').trim();
  if (!BYLINE_AUTHOR_RE.test(cand) || cand.split(/\s+/).length > 6) return '';
  if (cleanTitle && headPart.toLowerCase() !== cleanTitle.toLowerCase()) return '';
  return cand;
}

// ---------- HTML <head> Metadata Extraction ----------

function extractHeadMetadata(html) {
  const doc = parseDocument(html, { recognizeSelfClosing: true, decodeEntities: true });
  const head = findFirstTag(doc, 'head');
  const htmlEl = findFirstTag(doc, 'html');
  const bodyEl = findFirstTag(doc, 'body');

  let title = '';
  let author = '';
  let description = '';
  let keywords = [];
  let rawDate = '';

  const titleEl = head ? findFirstTag(head, 'title') : findFirstTag(doc, 'title');
  if (titleEl) title = collapseProseWhitespace(extractPlainTextSimple(titleEl));

  const lang = (
    (bodyEl && (getAttr(bodyEl, 'xml:lang') || getAttr(bodyEl, 'lang'))) ||
    (htmlEl && (getAttr(htmlEl, 'xml:lang') || getAttr(htmlEl, 'lang'))) ||
    ''
  ).trim();
  const dir = (
    (bodyEl && getAttr(bodyEl, 'dir')) ||
    (htmlEl && getAttr(htmlEl, 'dir')) ||
    ''
  ).trim().toLowerCase();

  function walkMeta(node) {
    if (!node) return;
    if (isElement(node) && tagName(node) === 'meta') {
      const name = (getAttr(node, 'name') || getAttr(node, 'property') || '').trim().toLowerCase();
      const content = collapseProseWhitespace(getAttr(node, 'content'));
      if (name && content) {
        if (!author && (name === 'author' || name === 'dc.creator' || name === 'dcterms.creator' || name === 'article:author')) {
          author = content;
        } else if (!description && (name === 'description' || name === 'dc.description' || name === 'og:description')) {
          description = content;
        } else if (name === 'keywords' || name === 'dc.subject') {
          for (const kw of content.split(/[;,]+/)) {
            const c = collapseProseWhitespace(kw);
            if (c) keywords.push(c);
          }
        } else if (!rawDate && (name === 'original-publication' || name === 'dc.date.original')) {
          rawDate = content;
        } else if (!title && (name === 'og:title' || name === 'dc.title')) {
          title = content;
        }
      }
      return;
    }
    if (node.children) {
      for (const ch of node.children) walkMeta(ch);
    }
  }
  walkMeta(head || doc);

  return {
    title,
    author,
    description,
    keywords: [...new Set(keywords)],
    lang,
    dir: dir === 'rtl' || dir === 'ltr' ? dir : '',
    rawDate,
  };
}

// ---------- Safe Synchronous Local Image Resolver (Jailed Inside sourceDir) ----------

function createSyncLocalImageResolver(sourceDir, extractedAssets) {
  if (!sourceDir) return null;
  let realSourceDir;
  try {
    realSourceDir = fsSync.realpathSync(sourceDir);
  } catch {
    return null;
  }
  const cache = new Map();

  return function resolveImage(rawSrc) {
    const trimmed = String(rawSrc || '').trim();
    if (!trimmed) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\') || trimmed.includes('\0')) {
      return null;
    }
    let decoded = trimmed.split(/[?#]/)[0];
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep raw
    }
    if (!decoded) return null;
    if (cache.has(decoded)) return cache.get(decoded);

    let candidate;
    try {
      candidate = safeResolve(sourceDir, decoded);
    } catch {
      cache.set(decoded, null);
      return null;
    }

    let realCandidate;
    try {
      realCandidate = fsSync.realpathSync(candidate);
    } catch {
      cache.set(decoded, null);
      return null;
    }
    const rel = path.relative(realSourceDir, realCandidate);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      cache.set(decoded, null);
      return null;
    }

    let rawBuf;
    try {
      rawBuf = fsSync.readFileSync(realCandidate);
    } catch {
      cache.set(decoded, null);
      return null;
    }

    const checked = inspectAndSanitizeImage(rawBuf, '', decoded);
    if (!checked || (checked.width && checked.height && checked.width <= 2 && checked.height <= 2)) {
      cache.set(decoded, null);
      return null;
    }

    const assetFilename = sanitizeAssetFilename(decoded, extractedAssets.length + 1, checked.ext);
    extractedAssets.push({ filename: assetFilename, buffer: checked.buffer });
    const info = {
      src: `assets/${assetFilename}`,
      width: checked.width,
      height: checked.height,
      filename: assetFilename,
    };
    cache.set(decoded, info);
    return info;
  };
}

// ---------- Same-File Footnote Resolution (Stripping Only Resolved Markers) ----------

function shiftRangesOnDelete(ranges, delStart, delLen) {
  if (!ranges || !ranges.length) return;
  for (const rng of ranges) {
    if (rng[1] <= delStart) continue;
    if (rng[0] >= delStart + delLen) {
      rng[0] -= delLen;
      rng[1] -= delLen;
    } else {
      const overlapEnd = Math.min(rng[1], delStart + delLen);
      const removedInside = overlapEnd - Math.max(rng[0], delStart);
      if (rng[0] > delStart) rng[0] = delStart;
      rng[1] = Math.max(rng[0], rng[1] - removedInside);
    }
  }
}

function makeHtmlFootnoteResolver(footnoteById, referencedSet) {
  return function resolveBlockFootnotes(item, block, registerFootnote) {
    if (!item.fnHrefs || item.fnHrefs.length === 0) return;
    const resolvedRefs = [];

    for (const ref of item.fnHrefs) {
      const fnEntry = footnoteById.get(ref.frag);
      if (!fnEntry) continue;
      referencedSet.add(fnEntry);
      const fnId = registerFootnote(fnEntry, fnEntry, block.id);
      const mark = ref.mark || fnEntry.mark || '*';
      resolvedRefs.push({
        fnId,
        mark,
        canStripMarker: Boolean(ref.canStripMarker || (fnEntry.called && ref.mark === fnEntry.mark)),
        markerStart: typeof ref.markerStart === 'number' ? ref.markerStart : (typeof ref.at === 'number' ? ref.at : block.text.length),
        markerEnd: typeof ref.markerEnd === 'number' ? ref.markerEnd : (typeof ref.at === 'number' ? ref.at : block.text.length),
      });
    }

    if (resolvedRefs.length === 0) return;

    resolvedRefs.sort((a, b) => a.markerStart - b.markerStart || a.markerEnd - b.markerEnd);
    const toRemove = resolvedRefs
      .filter((r) => r.canStripMarker && r.markerEnd > r.markerStart && r.markerEnd <= block.text.length)
      .sort((a, b) => b.markerStart - a.markerStart);

    for (const rem of toRemove) {
      const { text, delStart, delLen } = cutMarker(block.text, rem);
      block.text = text;
      shiftRangesOnDelete(block.em, delStart, delLen);
      shiftRangesOnDelete(block.strong, delStart, delLen);
      shiftRangesOnDelete(block.sc, delStart, delLen);
      shiftRangesOnDelete(block._code, delStart, delLen);
      shiftRangesOnDelete(block.ruby, delStart, delLen);
      for (const other of resolvedRefs) {
        if (other === rem) {
          other.markerEnd = delStart;
        } else if (other.markerStart >= delStart + delLen) {
          other.markerStart -= delLen;
          other.markerEnd -= delLen;
        } else if (other.markerStart > delStart) {
          other.markerStart = delStart;
          other.markerEnd = Math.max(delStart, other.markerEnd - delLen);
        }
      }
    }

    if (block.kind === 'verse' && block.lines && toRemove.length > 0) {
      const newLines = block.text.split('\n');
      block.lines = block.lines.map((l, idx) => ({ ...l, text: newLines[idx] ?? l.text }));
    }

    if (block.em) block.em = block.em.filter(([s, e]) => e > s);
    if (block.strong) block.strong = block.strong.filter(([s, e]) => e > s);
    if (block.sc) block.sc = block.sc.filter(([s, e]) => e > s);
    if (block._code) block._code = block._code.filter(([s, e]) => e > s);
    if (block.em && !block.em.length) delete block.em;
    if (block.strong && !block.strong.length) delete block.strong;
    if (block.sc && !block.sc.length) delete block.sc;
    if (block._code && !block._code.length) delete block._code;
    if (block.ruby) block.ruby = block.ruby.filter(([s, e]) => e > s);
    if (block.ruby && !block.ruby.length) delete block.ruby;

    block.refs = resolvedRefs.map((r) => ({
      at: Math.max(0, Math.min(block.text.length, r.markerStart)),
      id: r.fnId,
      mark: r.mark,
    }));
    block.fn = [...new Set(resolvedRefs.map((r) => r.fnId))];
  };
}

// ---------- Main HTML Importer ----------

export async function importHtmlBuffer(archiveDir, buffer, filename = 'document.html', options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length === 0) {
    throw httpError(400, 'The file is empty.');
  }

  const html = decodeTextBuffer(buf);
  if (!html.trim()) {
    throw httpError(400, 'The HTML file contains no readable text.');
  }

  const headMeta = extractHeadMetadata(html);
  const extractedAssets = [];
  const resolveImage = createSyncLocalImageResolver(
    options._sourceDir || options.sourceDir || null,
    extractedAssets
  );

  const docData = extractHtmlDocument(html, {
    sourcePath: filename || 'document.html',
    resolveImage,
    defaultDir: headMeta.dir,
    defaultLang: headMeta.lang,
    noteCalls: collectNoteCalls(html, filename || 'document.html'),
  });

  const cleanedMeta = cleanHtmlTitleAndAuthor(headMeta.title || docData.docTitle, headMeta.author);
  const cleanTitle = cleanedMeta.title;
  let cleanAuthor = cleanedMeta.author;

  // Filter out chapter-marker / fn-inline pseudo-items while tracking inline footnotes
  const contentItems = docData.items.filter((it) => it.kind !== 'chapter-marker' && it.kind !== 'fn-inline');
  if (contentItems.length === 0) {
    throw httpError(400, 'No readable text could be extracted from this HTML file.');
  }

  // If <meta name="author"> is absent, check a lone opening "<Title>. By <Author>" heading.
  if (!cleanAuthor) {
    const firstH = contentItems.find((it) => it.kind === 'h' && it.level <= 2);
    if (firstH) {
      const fromHeading = extractBylineAuthor(firstH.text, cleanTitle);
      if (fromHeading) cleanAuthor = fromHeading;
    }
  }

  const fileStem = collapseProseWhitespace(path.basename(filename || 'document.html', path.extname(filename || '.html')));
  const { detectedDocTitle, sections } = splitBlocksIntoChapters(contentItems, {
    fallbackTitle: cleanTitle || fileStem || 'Untitled',
    explicitTitle: cleanTitle || '',
  });

  if (sections.length === 0) {
    throw httpError(400, 'No readable text could be extracted from this HTML file.');
  }

  const referencedFns = new Set();
  const resolveBlockFootnotes = makeHtmlFootnoteResolver(docData.footnoteById, referencedFns);

  for (const sec of sections) {
    sec.docDir = docData.docDir || headMeta.dir || '';
    sec.docLang = docData.docLang || headMeta.lang || '';
    sec.resolveBlockFootnotes = resolveBlockFootnotes;
  }

  // No note text is ever dropped. A title keeps no mark: a note called there stands with the words below that title, and
  // one that nothing calls at the end.
  const home = new Map(sections.flatMap((sec) => sec.bodyItems.map((it) => [it, sec])));
  const referencedFrags = new Set([...home.keys()].flatMap((it) => (it.fnHrefs || []).map((ref) => ref.frag)));
  const titleOf = new Map();   // fragment -> the chapter whose title calls it
  for (const [i, it] of contentItems.entries()) {
    if (home.has(it) || !it.fnHrefs?.length) continue;
    const sec = home.get(contentItems.slice(i + 1).find((x) => home.has(x)));
    for (const ref of it.fnHrefs) if (sec && !titleOf.has(ref.frag)) titleOf.set(ref.frag, sec);
  }
  for (const fn of docData.footnoteEntries) {
    if (fn.allIds.some((id) => referencedFrags.has(id))) continue;
    const sec = titleOf.get(fn.allIds.find((id) => titleOf.has(id))) || sections[sections.length - 1];
    (sec.extraFootnotes ||= []).push({ key: fn, fnData: fn });
  }

  // Keep any substantive collected PG boilerplate in a backmatter section at the end,
  // omitting raw "*** START/END OF THE PROJECT GUTENBERG EBOOK ***" separator-only banners.
  const substantiveBoilerplate = (docData.boilerplateTexts || []).filter(
    (t) => t && !PG_SEPARATOR_BANNER_RE.test(t.trim())
  );
  if (substantiveBoilerplate.length > 0) {
    sections.push({
      title: 'Edition & Licence',
      label: '',
      matter: 'back',
      depth: 0,
      tocAncestors: [],
      tocParentGroup: null,
      docDir: '',
      docLang: headMeta.lang || '',
      bodyItems: substantiveBoilerplate.map((t) => ({ kind: 'p', text: t, em: [], strong: [], sc: [] })),
    });
  }

  const finalTitle = cleanTitle || detectedDocTitle || fileStem || 'Untitled';
  const parsedYear = parseYearValue(headMeta.rawDate);
  const sourceExt = path.extname(filename || '.html').toLowerCase() || '.html';
  const normalizedExt = /^\.(?:html|htm|xhtml)$/.test(sourceExt) ? sourceExt : '.html';
  const sourceHash = computeSourceHash(buf);

  return finalizeDocumentWork(archiveDir, {
    title: finalTitle,
    author: cleanAuthor || 'Unknown',
    year: parsedYear.year,
    yearLabel: parsedYear.yearLabel,
    rawLang: docData.docLang || headMeta.lang || '',
    subjects: headMeta.keywords,
    tags: headMeta.keywords,
    note: headMeta.description,
    edition: 'HTML',
    sourceFormat: 'html',
    sourceExt: normalizedExt,
    filename,
    sourceBuffer: buf,
    sourceHash,
    assets: extractedAssets,
    sections,
    options,
  });
}

export async function importHtmlFile(archiveDir, filePath, options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!filePath || typeof filePath !== 'string') {
    throw httpError(400, 'HTML file path is required.');
  }
  const resolved = options.allowOutsideArchive ? path.resolve(filePath) : safeResolve(archiveDir, filePath);
  let buf;
  try {
    buf = await fs.readFile(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') throw httpError(404, 'HTML file was not found.');
    if (err && err.code === 'EISDIR') throw httpError(400, 'Path points to a folder, not an HTML file.');
    throw err;
  }
  return importHtmlBuffer(archiveDir, buf, path.basename(resolved), {
    ...options,
    _sourceDir: path.dirname(resolved),
  });
}
