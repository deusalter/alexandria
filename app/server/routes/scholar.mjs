import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { MAX_JSON_BYTES, MAX_UPLOAD_BYTES } from '../http.mjs';
import {
  createSource,
  deleteSource,
  getCachedSourcesMap,
  getSource,
  importSingleSource,
  listSourcePickerRows,
  listSources,
  listSourcesWithPicker,
  sourceFromWork,
  updateSource,
} from '../scholar/sources.mjs';
import { exportSources, importSourcesFromText } from '../scholar/formats.mjs';
import { importZoteroDirectory, importZoteroZip } from '../scholar/zotero.mjs';
import { deleteCustomStyle, getStyleXml, listStyles, saveCustomStyle } from '../scholar/styles.mjs';
import {
  formatBibliographyCached,
  parseChapterFileCached,
  parseChapterMarkdown,
  renderManuscriptCitationsForArchive,
} from '../scholar/citations.mjs';
import { createCslProcessor } from '../scholar/csl-engine.mjs';
import { CaseInsensitiveSourceMap, getCachedFallbackSourcesMap } from '../export/scholar-citations.mjs';
import {
  copyQuotationFromReader,
  deleteQuotation,
  listQuotations,
  resolveQuotationTarget,
  verifyQuotations,
} from '../scholar/quotations.mjs';
import {
  createProject,
  createResearchNote,
  deleteProject,
  deleteResearchNote,
  getProject,
  getResearchNote,
  listProjects,
  listResearchNotes,
  updateProject,
  updateResearchNote,
} from '../scholar/notes.mjs';
import { describeLookup, lookupSource } from '../scholar/lookup.mjs';
import {
  addTableSource,
  clearTableCheck,
  exportReadingTableCsv,
  exportReadingTableDocx,
  fillTableCell,
  getReadingTable,
  keepTableCell,
  previewTableProposals,
  removeTableSource,
  runTableProposals,
  stopTableProposalRun,
} from '../scholar/table.mjs';
import {
  actOnReturningMark,
  getReturningMarks,
  listLetGoMarks,
  recordShownReturns,
} from '../scholar/returns.mjs';
import { assertSafeId } from '../scholar/util.mjs';

const VALID_DUPLICATE_MODES = new Set(['rename', 'skip', 'overwrite']);

const ATTACHMENT_MIME = {
  '.pdf': 'application/pdf',
  '.epub': 'application/epub+zip',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.rtf': 'application/rtf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const FORCE_DOWNLOAD_EXTS = new Set(['.html', '.htm', '.svg', '.xml', '.xhtml', '.js', '.mjs']);

function parseDuplicateMode(raw, httpError) {
  if (raw == null || raw === '') return 'rename';
  const mode = String(raw).trim().toLowerCase();
  if (!VALID_DUPLICATE_MODES.has(mode)) {
    throw httpError(400, 'onDuplicate must be rename, skip, or overwrite.');
  }
  return mode;
}

function parseBoolParam(val) {
  if (val == null) return false;
  const s = String(val).trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes';
}

function contentTypeOf(req) {
  return String(req.headers['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

async function readOptionalJsonBody(req, readRawBody, httpError) {
  const buf = await readRawBody(req, MAX_JSON_BYTES);
  const text = buf.toString('utf8').trim();
  if (!text) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw httpError(400, 'Invalid JSON in request body.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw httpError(400, 'Request body must be a JSON object.');
  }
  return parsed;
}

const SUP_DIGITS = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
function toSuperscript(n) {
  return String(n)
    .split('')
    .map((d) => SUP_DIGITS[Number(d)] ?? d)
    .join('');
}

function formatInlineAuthorForNote(source) {
  const person = source?.author?.[0] || source?.editor?.[0];
  if (!person) return source?.title || source?.id || '';
  if (person.literal) return person.literal;
  return [person['non-dropping-particle'], person.family].filter(Boolean).join(' ') || person.given || '';
}

async function resolveManuscriptChapters(msDir, meta) {
  let dirEntries = [];
  try {
    dirEntries = await fs.readdir(msDir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
  const mdFiles = dirEntries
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
    const file = (ch.file && mdFiles.includes(ch.file))
      ? ch.file
      : (ch.n != null ? byNum.get(Number(ch.n)) : null);
    if (file) used.add(file);
    chapters.push({
      id: ch.id || null,
      n: ch.n != null ? Number(ch.n) : null,
      file: file || null,
    });
  }
  for (const f of mdFiles) {
    if (used.has(f)) continue;
    const m = /^(\d+)/.exec(f);
    const n = m ? parseInt(m[1], 10) : null;
    chapters.push({
      id: `${path.basename(msDir)}/${n != null ? String(n).padStart(2, '0') : f}`,
      n,
      file: f,
    });
  }
  return chapters;
}

const MERGED_SOURCES_CACHE = new Map();
const MAX_MERGED_SOURCES_CACHES = 16;

function getMergedSourcesForManuscript(archiveDir, scholarSourceMap, sourcesVersion, fallbackSourceMap, fallbackVersion) {
  const key = process.platform === 'win32'
    ? path.resolve(archiveDir).toLowerCase()
    : path.resolve(archiveDir);
  const existing = MERGED_SOURCES_CACHE.get(key);
  if (
    existing &&
    existing.sourcesVersion === sourcesVersion &&
    existing.fallbackVersion === fallbackVersion
  ) {
    MERGED_SOURCES_CACHE.delete(key);
    MERGED_SOURCES_CACHE.set(key, existing);
    return existing;
  }

  const sourceMap = new CaseInsensitiveSourceMap(fallbackSourceMap);
  for (const [k, v] of scholarSourceMap.entries()) {
    const isPrimary = Boolean(v && typeof v.id === 'string' && v.id === k);
    sourceMap.setWithPrecedence(k, v, { tier: 3, primary: isPrimary, overwrite: isPrimary });
  }
  const effectiveSourcesVersion = fallbackSourceMap.size > 0
    ? `${sourcesVersion}:fb:${fallbackVersion}`
    : sourcesVersion;
  const entry = { sourcesVersion, fallbackVersion, sourceMap, effectiveSourcesVersion };

  if (MERGED_SOURCES_CACHE.size >= MAX_MERGED_SOURCES_CACHES) {
    MERGED_SOURCES_CACHE.delete(MERGED_SOURCES_CACHE.keys().next().value);
  }
  MERGED_SOURCES_CACHE.set(key, entry);
  return entry;
}

async function renderManuscriptBatchCitations(archiveDir, manuscriptId, body, httpError) {
  assertSafeId(manuscriptId, 'manuscriptId');
  const msDir = safeResolve(archiveDir, 'manuscripts', manuscriptId);
  const meta = await readJsonIfExists(safeResolve(msDir, 'manuscript.json'), null);
  if (!meta || typeof meta !== 'object') {
    throw httpError(404, `Manuscript "${manuscriptId}" not found.`);
  }

  const textsInput = body.texts !== undefined ? body.texts : null;
  if (textsInput !== null && (typeof textsInput !== 'object' || Array.isArray(textsInput))) {
    throw httpError(400, 'texts must be an object mapping chapter keys to Markdown strings.');
  }

  const styleId = String(body.style || body.styleId || meta.style || 'chicago-note-bibliography').trim();
  const t0 = performance.now();

  const [cachedSources, cachedFallback, styleRecord, chapterSpecs] = await Promise.all([
    getCachedSourcesMap(archiveDir),
    getCachedFallbackSourcesMap(archiveDir),
    getStyleXml(archiveDir, styleId),
    resolveManuscriptChapters(msDir, meta),
  ]);
  const { sourceMap: scholarSourceMap, version: sourcesVersion } = cachedSources;
  const { sourceMap: fallbackSources, version: fallbackVersion } = cachedFallback;
  const { sourceMap, effectiveSourcesVersion } = getMergedSourcesForManuscript(
    archiveDir,
    scholarSourceMap,
    sourcesVersion,
    fallbackSources,
    fallbackVersion
  );
  const styleXml = styleRecord.xml;

  const reqKeys = textsInput ? Object.keys(textsInput) : null;
  const matchedReqKeys = new Set();
  const chapterJobs = [];

  for (const ch of chapterSpecs) {
    const padN = ch.n != null ? String(ch.n).padStart(2, '0') : null;
    const rawN = ch.n != null ? String(ch.n) : null;
    const candidates = [ch.id, padN, rawN].filter(Boolean);

    let reqKey = null;
    if (textsInput) {
      for (const k of candidates) {
        if (Object.prototype.hasOwnProperty.call(textsInput, k)) {
          reqKey = k;
          matchedReqKeys.add(k);
          break;
        }
      }
    }

    const outKey = reqKey ?? padN ?? ch.id ?? ch.file;
    if (reqKey !== null) {
      if (typeof textsInput[reqKey] !== 'string') {
        throw httpError(400, `Chapter text for "${reqKey}" must be a string.`);
      }
      chapterJobs.push({
        outKey,
        includeInOutput: true,
        markdown: textsInput[reqKey],
        filePath: null,
      });
    } else {
      chapterJobs.push({
        outKey,
        includeInOutput: !textsInput,
        markdown: null,
        filePath: ch.file ? safeResolve(msDir, ch.file) : null,
      });
    }
  }

  if (reqKeys) {
    const extraKeys = reqKeys
      .filter((k) => !matchedReqKeys.has(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const k of extraKeys) {
      if (typeof textsInput[k] !== 'string') {
        throw httpError(400, `Chapter text for "${k}" must be a string.`);
      }
      chapterJobs.push({
        outKey: k,
        includeInOutput: true,
        markdown: textsInput[k],
        filePath: null,
      });
    }
  }

  // Parse requested chapters once and reuse stat-cached parses for unchanged chapters on disk.
  const parsedChapters = await Promise.all(
    chapterJobs.map(async (job) => {
      if (job.markdown !== null) {
        return { job, parsed: parseChapterMarkdown(job.markdown, { knownKeys: sourceMap }) };
      }
      if (job.filePath) {
        return {
          job,
          parsed: await parseChapterFileCached(job.filePath, {
            knownKeys: sourceMap,
            keysVersion: effectiveSourcesVersion,
          }),
        };
      }
      return {
        job,
        parsed: { clusters: [], existingLabels: new Set(), ordered: [], nonFootnoteCount: 0, citedKeys: [] },
      };
    })
  );

  // Collect all cited canonical source IDs (in manuscript reading order) and build a compact cited-only source map.
  const allManuscriptCitedIds = [];
  const allCitedSet = new Set();
  const citedSourceMap = new Map();
  const missingSet = new Set();

  for (const { parsed } of parsedChapters) {
    for (const { cluster } of parsed.ordered) {
      for (const it of cluster.items) {
        const s = sourceMap.get(it.key);
        if (!s) {
          missingSet.add(it.key);
          continue;
        }
        if (!allCitedSet.has(s.id)) {
          allCitedSet.add(s.id);
          allManuscriptCitedIds.push(s.id);
        }
        if (!citedSourceMap.has(s.id)) citedSourceMap.set(s.id, s);
        if (it.key !== s.id && !citedSourceMap.has(it.key)) citedSourceMap.set(it.key, s);
      }
    }
  }

  // Single CSL processor instance for the entire manuscript; replay unrequested chapters via recordClusterHistory.
  const processor = createCslProcessor({
    styleXml,
    styleId,
    sources: citedSourceMap,
    citedIds: allManuscriptCitedIds,
  });
  const isNoteStyle = processor.style.isNoteStyle;
  const styleClass = processor.style.class || 'note';

  const chaptersOut = {};
  let noteCounter = 1;

  for (const { job, parsed } of parsedChapters) {
    processor.startChapter();
    if (!job.includeInOutput) {
      for (const { cluster, inFootnote, unread } of parsed.ordered) {
        if (unread) continue;
        if (isNoteStyle && !inFootnote) noteCounter++;
        processor.recordClusterHistory(cluster.items);
      }
      continue;
    }

    const renderedByIndex = new Array(parsed.clusters.length);
    for (const { cluster, inFootnote, unread, noteInChapter } of parsed.ordered) {
      const itemsWithStatus = cluster.items.map((it) => {
        const src = citedSourceMap.get(it.key) || null;
        return { ...it, sourceId: src ? src.id : null, missing: !src };
      });
      const assignedNoteNumber = isNoteStyle && !inFootnote ? noteCounter++ : null;
      const formatted = processor.formatCitationCluster(itemsWithStatus, {
        inText: cluster.inText,
        noteNumber: noteInChapter,
        unread,
      });

      const hasMissing = itemsWithStatus.some((it) => it.missing);
      const entry = {
        from: cluster.start,
        to: cluster.end,
        text: isNoteStyle
          ? (inFootnote
            ? formatted.text
            : (cluster.inText && itemsWithStatus.length === 1 && !itemsWithStatus[0].missing
              ? `${formatInlineAuthorForNote(citedSourceMap.get(itemsWithStatus[0].key))}${toSuperscript(assignedNoteNumber)}`
              : String(assignedNoteNumber)))
          : formatted.text,
        ...(isNoteStyle ? {} : { html: formatted.html }),
      };
      if (isNoteStyle && formatted.text) {
        entry.note = formatted.text;
        entry.noteHtml = formatted.html;
        if (assignedNoteNumber != null) entry.noteNumber = assignedNoteNumber;
      }
      if (hasMissing) entry.missing = true;
      renderedByIndex[cluster.index] = entry;
    }
    chaptersOut[job.outKey] = renderedByIndex;
  }

  let works = [];
  if (allManuscriptCitedIds.length > 0) {
    const styleHash = crypto.createHash('sha1').update(styleXml).digest('hex').slice(0, 12);
    const entryScope = `${path.resolve(archiveDir).toLowerCase()}\0${effectiveSourcesVersion}\0${styleId}\0${styleHash}`;
    const bibKey = `${entryScope}\0${allManuscriptCitedIds.join('\u001f')}`;
    works = formatBibliographyCached(processor, allManuscriptCitedIds, bibKey, entryScope);
  }

  const ms = Math.round((performance.now() - t0) * 100) / 100;

  return {
    style: styleId,
    styleClass,
    chapters: chaptersOut,
    works,
    missing: [...missingSet],
    ms,
  };
}

export const routes = [
  // -------------------------------------------------------------------------
  // Studio shorthand routes (agreed with design: page)
  // -------------------------------------------------------------------------
  {
    method: 'GET',
    path: '/api/sources',
    async handler(req, res, { archiveDir, query, sendJson }) {
      const filter = {};
      if (query.get('q')) filter.q = query.get('q');
      if (query.get('type')) filter.type = query.get('type');
      if (query.get('workId')) filter.workId = query.get('workId');
      const pickerRows = await listSourcePickerRows(archiveDir, filter);
      sendJson(res, 200, pickerRows);
    },
  },
  {
    method: 'POST',
    path: '/api/works/:id/source',
    paramLabels: { id: 'work id' },
    async handler(req, res, { archiveDir, params, readRawBody, httpError, sendJson }) {
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const result = await sourceFromWork(archiveDir, params.id, { save: body.save !== false });
      sendJson(res, result.created ? 201 : 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/styles',
    async handler(req, res, { archiveDir, sendJson }) {
      const styles = await listStyles(archiveDir);
      sendJson(
        res,
        200,
        styles.map((s) => ({ id: s.id, name: s.title, class: s.class, builtin: s.builtin }))
      );
    },
  },
  {
    method: 'POST',
    path: '/api/manuscripts/:id/citations',
    paramLabels: { id: 'manuscript id' },
    async handler(req, res, { archiveDir, params, readRawBody, httpError, sendJson }) {
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const result = await renderManuscriptBatchCitations(archiveDir, params.id, body, httpError);
      sendJson(res, 200, result);
    },
  },

  // -------------------------------------------------------------------------
  // Sources (CSL-JSON store + Studio citation picker)
  // -------------------------------------------------------------------------
  {
    method: 'GET',
    path: '/api/scholar/sources',
    async handler(req, res, { archiveDir, query, sendJson }) {
      const filter = {};
      if (query.get('q')) filter.q = query.get('q');
      if (query.get('type')) filter.type = query.get('type');
      if (query.get('workId')) filter.workId = query.get('workId');
      if (parseBoolParam(query.get('hasFile'))) filter.hasFile = true;

      const { sources, picker } = await listSourcesWithPicker(archiveDir, filter);
      sendJson(res, 200, { sources, picker });
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/sources',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const { overwrite = false, renameOnDuplicate = false, ...input } = body;
      const source = await createSource(archiveDir, input, {
        overwrite: Boolean(overwrite),
        renameOnDuplicate: Boolean(renameOnDuplicate),
      });
      sendJson(res, 201, { source });
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/sources/from-work/:workId',
    paramLabels: { workId: 'work id' },
    async handler(req, res, { archiveDir, params, readRawBody, httpError, sendJson }) {
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const save = body.save !== false;
      const result = await sourceFromWork(archiveDir, params.workId, { save });
      sendJson(res, result.created ? 201 : 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/scholar/sources/:id',
    paramLabels: { id: 'source id' },
    async handler(req, res, { archiveDir, params, httpError, sendJson }) {
      const source = await getSource(archiveDir, params.id);
      if (!source) {
        throw httpError(404, `Source "${params.id}" not found.`);
      }
      sendJson(res, 200, { source });
    },
  },
  {
    method: 'PATCH',
    path: '/api/scholar/sources/:id',
    paramLabels: { id: 'source id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const source = await updateSource(archiveDir, params.id, body);
      sendJson(res, 200, { source });
    },
  },
  {
    method: 'DELETE',
    path: '/api/scholar/sources/:id',
    paramLabels: { id: 'source id' },
    async handler(req, res, { archiveDir, params, sendJson }) {
      const result = await deleteSource(archiveDir, params.id);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/scholar/files/:sourceId/:filename',
    paramLabels: { sourceId: 'source id', filename: 'attachment filename' },
    async handler(req, res, { archiveDir, params, httpError }) {
      assertSafeId(params.sourceId, 'sourceId');
      const filePath = safeResolve(archiveDir, 'scholar', 'files', params.sourceId, params.filename);
      let data;
      try {
        const st = await fs.stat(filePath);
        if (!st.isFile()) throw httpError(404, 'Attachment not found.');
        data = await fs.readFile(filePath);
      } catch (err) {
        if (err && err.statusCode) throw err;
        if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) {
          throw httpError(404, 'Attachment not found.');
        }
        throw err;
      }
      const ext = path.extname(filePath).toLowerCase();
      const mime = ATTACHMENT_MIME[ext] || 'application/octet-stream';
      const baseName = path.basename(filePath);
      const asciiName = baseName.replace(/[^\x20-\x7e]/g, '_').replace(/["\r\n\\]/g, '_') || 'attachment';
      const encodedName = encodeURIComponent(baseName);
      const dispType = FORCE_DOWNLOAD_EXTS.has(ext) ? 'attachment' : 'inline';
      const disposition = `${dispType}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`;
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(data.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Disposition': disposition,
      });
      res.end(data);
    },
  },

  // -------------------------------------------------------------------------
  // Bibliography Import & Export (BibTeX, RIS, CSL-JSON, Zotero dir or ZIP)
  // -------------------------------------------------------------------------
  {
    method: 'POST',
    path: '/api/scholar/import',
    async handler(req, res, { archiveDir, query, readRawBody, readJsonBody, httpError, sendJson }) {
      const ct = contentTypeOf(req);
      const headerFilename = typeof req.headers['x-filename'] === 'string' ? req.headers['x-filename'].trim() : '';
      const rawQueryFmt = String(query.get('format') || '').trim().toLowerCase();
      const queryFormat = !rawQueryFmt || rawQueryFmt === 'auto' ? null : rawQueryFmt;
      const isTextFormatQuery = Boolean(
        queryFormat && ['bibtex', 'bib', 'ris', 'csl-json', 'csl', 'json'].includes(queryFormat)
      );
      const isZipUpload =
        ct === 'application/zip' ||
        ct === 'application/x-zip-compressed' ||
        queryFormat === 'zotero-zip' ||
        (ct === 'application/octet-stream' && !isTextFormatQuery) ||
        (ct !== 'application/json' && !isTextFormatQuery && headerFilename.toLowerCase().endsWith('.zip'));

      if (isZipUpload) {
        const onDuplicate = parseDuplicateMode(query.get('onDuplicate'), httpError);
        const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
        if (!buf.length) {
          throw httpError(400, 'Zotero ZIP upload body is empty.');
        }
        const result = await importZoteroZip(archiveDir, buf, { onDuplicate });
        sendJson(res, 200, result);
        return;
      }

      if (ct === 'application/json' || ct === '') {
        const body = await readJsonBody(req);
        const onDuplicate = parseDuplicateMode(body.onDuplicate ?? query.get('onDuplicate'), httpError);
        const dirPath = body.dirPath ?? body.path ?? null;
        if (dirPath != null) {
          const result = await importZoteroDirectory(archiveDir, dirPath, { onDuplicate });
          sendJson(res, 200, result);
          return;
        }
        const rawBodyFmt = String(body.format ?? '').trim().toLowerCase();
        const resolvedFormat = (!rawBodyFmt || rawBodyFmt === 'auto') ? queryFormat : rawBodyFmt;
        const result = await importSourcesFromText(archiveDir, {
          content: body.content,
          format: resolvedFormat,
          filename: body.filename || headerFilename || '',
          onDuplicate,
        });
        sendJson(res, 200, result);
        return;
      }

      // Plain text bibliography upload (e.g. text/plain, application/x-bibtex)
      const onDuplicate = parseDuplicateMode(query.get('onDuplicate'), httpError);
      const buf = await readRawBody(req, MAX_JSON_BYTES);
      const result = await importSourcesFromText(archiveDir, {
        content: buf.toString('utf8'),
        format: queryFormat,
        filename: headerFilename,
        onDuplicate,
      });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/scholar/export',
    async handler(req, res, { archiveDir, query, sendJson }) {
      const format = query.get('format') || 'csl-json';
      const idsParam = query.get('ids');
      const ids = idsParam
        ? idsParam.split(',').map((s) => s.trim()).filter(Boolean)
        : null;
      const includeInternal = parseBoolParam(query.get('includeInternal'));
      const result = await exportSources(archiveDir, { format, ids, includeInternal });

      if (parseBoolParam(query.get('download'))) {
        const body = Buffer.from(result.content, 'utf8');
        res.writeHead(200, {
          'Content-Type': result.mimeType,
          'Content-Length': String(body.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Disposition': `attachment; filename="alexandria-sources${result.extension}"`,
        });
        res.end(body);
        return;
      }

      sendJson(res, 200, result);
    },
  },

  // -------------------------------------------------------------------------
  // CSL Styles & Live Citation Rendering
  // -------------------------------------------------------------------------
  {
    method: 'GET',
    path: '/api/scholar/styles',
    async handler(req, res, { archiveDir, sendJson }) {
      const styles = await listStyles(archiveDir);
      sendJson(res, 200, { styles });
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/styles',
    async handler(req, res, { archiveDir, query, readJsonBody, readRawBody, sendJson }) {
      const ct = contentTypeOf(req);
      let input;
      if (ct === 'application/json' || ct === '') {
        const body = await readJsonBody(req);
        input = {
          id: body.id ?? null,
          xml: body.xml,
          filename: body.filename || '',
          overwrite: Boolean(body.overwrite),
        };
      } else {
        const buf = await readRawBody(req, MAX_JSON_BYTES);
        input = {
          id: query.get('id') || null,
          xml: buf.toString('utf8'),
          filename: typeof req.headers['x-filename'] === 'string' ? req.headers['x-filename'].trim() : '',
          overwrite: parseBoolParam(query.get('overwrite')),
        };
      }
      const style = await saveCustomStyle(archiveDir, input);
      sendJson(res, 201, { style });
    },
  },
  {
    method: 'DELETE',
    path: '/api/scholar/styles/:id',
    paramLabels: { id: 'style id' },
    async handler(req, res, { archiveDir, params, sendJson }) {
      const result = await deleteCustomStyle(archiveDir, params.id);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/citations/render',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (typeof body.markdown !== 'string') {
        throw httpError(400, 'markdown must be a string.');
      }
      const styleId = String(body.style || body.styleId || 'chicago-note-bibliography').trim();
      let firstNote = null;
      if (body.firstNote !== undefined && body.firstNote !== null) {
        const n = Number(body.firstNote);
        if (!Number.isInteger(n) || n < 1) {
          throw httpError(400, 'firstNote must be a positive integer.');
        }
        firstNote = n;
      }
      const manuscriptId = body.manuscriptId ? assertSafeId(String(body.manuscriptId), 'manuscriptId') : null;
      const chapterId = body.chapterId != null && String(body.chapterId).trim() !== ''
        ? String(body.chapterId).trim()
        : null;

      const t0 = performance.now();
      const rendered = await renderManuscriptCitationsForArchive(archiveDir, {
        markdown: body.markdown,
        styleId,
        manuscriptId,
        chapterId,
        firstNote,
      });
      const ms = Math.round((performance.now() - t0) * 100) / 100;
      sendJson(res, 200, { ...rendered, ms });
    },
  },

  // -------------------------------------------------------------------------
  // Quotations (copy from Reader, resolve back to Reader, verify)
  // -------------------------------------------------------------------------
  {
    method: 'GET',
    path: '/api/scholar/quotations',
    async handler(req, res, { archiveDir, query, sendJson }) {
      const filter = {};
      if (query.get('workId')) filter.workId = query.get('workId');
      if (query.get('textId')) filter.textId = query.get('textId');
      if (query.get('manuscriptId')) filter.manuscriptId = query.get('manuscriptId');
      if (query.get('chapterId')) filter.chapterId = query.get('chapterId');

      const quotations = await listQuotations(archiveDir, filter);
      sendJson(res, 200, { quotations });
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/quotations/copy',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await copyQuotationFromReader(archiveDir, body);
      sendJson(res, body.save === false ? 200 : 201, result);
    },
  },
  {
    method: 'GET',
    path: '/api/scholar/quotations/resolve',
    async handler(req, res, { archiveDir, query, httpError, sendJson }) {
      const idOrMarker = query.get('id') || query.get('marker') || '';
      if (!idOrMarker.trim()) {
        throw httpError(400, 'Query parameter "id" or "marker" is required.');
      }
      const target = await resolveQuotationTarget(archiveDir, idOrMarker);
      sendJson(res, 200, target);
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/quotations/verify',
    async handler(req, res, { archiveDir, readRawBody, httpError, sendJson }) {
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const report = await verifyQuotations(archiveDir, {
        markdown: typeof body.markdown === 'string' ? body.markdown : null,
        manuscriptId: body.manuscriptId ? assertSafeId(String(body.manuscriptId), 'manuscriptId') : null,
        chapterId: body.chapterId != null && String(body.chapterId).trim() !== '' ? String(body.chapterId).trim() : null,
        includeRecords: body.includeRecords !== false,
      });
      sendJson(res, 200, report);
    },
  },
  {
    method: 'GET',
    path: '/api/scholar/quotations/:id',
    paramLabels: { id: 'quotation id' },
    async handler(req, res, { archiveDir, params, sendJson }) {
      const target = await resolveQuotationTarget(archiveDir, params.id);
      sendJson(res, 200, target);
    },
  },
  {
    method: 'DELETE',
    path: '/api/scholar/quotations/:id',
    paramLabels: { id: 'quotation id' },
    async handler(req, res, { archiveDir, params, sendJson }) {
      const result = await deleteQuotation(archiveDir, params.id);
      sendJson(res, 200, result);
    },
  },

  // -------------------------------------------------------------------------
  // Research Projects & Notes (questions, claims, evidence)
  // -------------------------------------------------------------------------
  {
    method: 'GET',
    path: '/api/scholar/projects',
    async handler(req, res, { archiveDir, sendJson }) {
      const projects = await listProjects(archiveDir);
      sendJson(res, 200, { projects });
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/projects',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const project = await createProject(archiveDir, body);
      sendJson(res, 201, { project });
    },
  },
  {
    method: 'GET',
    path: '/api/scholar/projects/:projectId',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, httpError, sendJson }) {
      const project = await getProject(archiveDir, params.projectId);
      if (!project) {
        throw httpError(404, `Research project "${params.projectId}" not found.`);
      }
      sendJson(res, 200, { project });
    },
  },
  {
    method: 'PATCH',
    path: '/api/scholar/projects/:projectId',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const project = await updateProject(archiveDir, params.projectId, body);
      sendJson(res, 200, { project });
    },
  },
  {
    method: 'DELETE',
    path: '/api/scholar/projects/:projectId',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, sendJson }) {
      const result = await deleteProject(archiveDir, params.projectId);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/scholar/projects/:projectId/notes',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, query, httpError, sendJson }) {
      const project = await getProject(archiveDir, params.projectId);
      if (!project) {
        throw httpError(404, `Research project "${params.projectId}" not found.`);
      }
      const filter = {};
      if (query.get('kind')) filter.kind = query.get('kind');
      if (query.get('status')) filter.status = query.get('status');
      if (query.get('tag')) filter.tag = query.get('tag');
      if (query.get('parentId')) filter.parentId = query.get('parentId');
      if (query.get('workId')) filter.workId = query.get('workId');
      if (query.get('q')) filter.q = query.get('q');

      const notes = await listResearchNotes(archiveDir, params.projectId, filter);
      sendJson(res, 200, { notes });
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/projects/:projectId/notes',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const note = await createResearchNote(archiveDir, params.projectId, body);
      sendJson(res, 201, { note });
    },
  },
  {
    method: 'GET',
    path: '/api/scholar/projects/:projectId/notes/:noteId',
    paramLabels: { projectId: 'project id', noteId: 'note id' },
    async handler(req, res, { archiveDir, params, httpError, sendJson }) {
      const note = await getResearchNote(archiveDir, params.projectId, params.noteId);
      if (!note) {
        throw httpError(404, `Research note "${params.noteId}" not found in project "${params.projectId}".`);
      }
      sendJson(res, 200, { note });
    },
  },
  {
    method: 'PATCH',
    path: '/api/scholar/projects/:projectId/notes/:noteId',
    paramLabels: { projectId: 'project id', noteId: 'note id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const note = await updateResearchNote(archiveDir, params.projectId, params.noteId, body);
      sendJson(res, 200, { note });
    },
  },
  {
    method: 'DELETE',
    path: '/api/scholar/projects/:projectId/notes/:noteId',
    paramLabels: { projectId: 'project id', noteId: 'note id' },
    async handler(req, res, { archiveDir, params, sendJson }) {
      const result = await deleteResearchNote(archiveDir, params.projectId, params.noteId);
      sendJson(res, 200, result);
    },
  },

  // -------------------------------------------------------------------------
  // Reading Table (Sources x Questions over the same plain-file notes)
  // -------------------------------------------------------------------------
  {
    method: 'GET',
    path: '/api/scholar/projects/:projectId/table',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, query, sendJson }) {
      const table = await getReadingTable(archiveDir, params.projectId, {
        style: query.get('style') || null,
      });
      sendJson(res, 200, table);
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/projects/:projectId/table/sources',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await addTableSource(archiveDir, params.projectId, body);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'DELETE',
    path: '/api/scholar/projects/:projectId/table/sources/:rowKey',
    paramLabels: { projectId: 'project id', rowKey: 'row key' },
    async handler(req, res, { archiveDir, params, sendJson }) {
      const result = await removeTableSource(archiveDir, params.projectId, params.rowKey);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/projects/:projectId/table/cells',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await fillTableCell(archiveDir, params.projectId, body);
      sendJson(res, 201, result);
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/projects/:projectId/table/cells/:noteId/keep',
    paramLabels: { projectId: 'project id', noteId: 'note id' },
    async handler(req, res, { archiveDir, params, sendJson }) {
      const result = await keepTableCell(archiveDir, params.projectId, params.noteId);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'DELETE',
    path: '/api/scholar/projects/:projectId/table/checks',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, query, sendJson }) {
      const result = await clearTableCheck(archiveDir, params.projectId, {
        rowKey: query.get('rowKey') || '',
        questionId: query.get('questionId') || '',
      });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/projects/:projectId/table/propose/preview',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const preview = await previewTableProposals(archiveDir, params.projectId, body);
      sendJson(res, 200, preview);
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/projects/:projectId/table/propose',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, query, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      // The app takes either, and is told of each cell as it is filled; only who asks for JSON alone gets one answer at the end.
      const accept = String(req.headers.accept || '').toLowerCase();
      const wantsSse = query.get('stream') !== '0'
        && (accept.includes('text/event-stream') || !accept.includes('application/json'));

      if (!wantsSse) {
        const abortController = new AbortController();
        res.on('close', () => { if (!res.writableEnded) abortController.abort(); });
        const summary = await runTableProposals(archiveDir, params.projectId, body, {
          signal: abortController.signal,
        });
        sendJson(res, 200, summary);
        return;
      }

      // Validate before opening the SSE stream so 400/403/404 errors return normal JSON
      if (body.confirm !== true) {
        sendJson(res, 400, { error: 'Preview what will be sent first, then pass confirm: true to ask the agent.' });
        return;
      }
      await previewTableProposals(archiveDir, params.projectId, body);

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (typeof res.flushHeaders === 'function') res.flushHeaders();

      let ended = false;
      const abortController = new AbortController();
      const sendSse = (eventName, dataObj) => {
        if (ended || res.writableEnded) return;
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`);
      };
      const onClose = () => {
        if (!ended) abortController.abort();
      };
      res.on('close', onClose);

      try {
        await runTableProposals(archiveDir, params.projectId, body, {
          signal: abortController.signal,
          onEvent: (eventName, dataObj) => sendSse(eventName, dataObj),
        });
      } catch (err) {
        sendSse('error', { message: err?.message || 'Could not propose reading table cells.' });
      } finally {
        ended = true;
        res.off('close', onClose);
        if (!res.writableEnded) res.end();
      }
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/projects/:projectId/table/propose/:runId/stop',
    paramLabels: { projectId: 'project id', runId: 'run id' },
    async handler(req, res, { params, sendJson }) {
      const result = stopTableProposalRun(params.projectId, params.runId);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/scholar/projects/:projectId/table/export',
    paramLabels: { projectId: 'project id' },
    async handler(req, res, { archiveDir, params, query, httpError }) {
      const format = String(query.get('format') || 'docx').trim().toLowerCase();
      const style = query.get('style') || null;
      const includeProposed = parseBoolParam(query.get('includeProposed'));
      let exported;
      if (format === 'docx') {
        exported = await exportReadingTableDocx(archiveDir, params.projectId, { style, includeProposed });
      } else if (format === 'csv') {
        exported = await exportReadingTableCsv(archiveDir, params.projectId, { style, includeProposed });
      } else {
        throw httpError(400, 'Table export format must be docx or csv.');
      }
      res.writeHead(200, {
        'Content-Type': exported.contentType,
        'Content-Disposition': `attachment; filename="${exported.filename}"`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Length': exported.buffer.length,
      });
      res.end(exported.buffer);
    },
  },

  // -------------------------------------------------------------------------
  // Opt-in DOI & ISBN Look-up
  // -------------------------------------------------------------------------
  {
    method: 'GET',
    path: '/api/scholar/lookup/info',
    async handler(req, res, { query, sendJson }) {
      const info = describeLookup({
        doi: query.get('doi') || null,
        isbn: query.get('isbn') || null,
      });
      sendJson(res, 200, info);
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/lookup',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      const result = await lookupSource({
        doi: body.doi ?? null,
        isbn: body.isbn ?? null,
        confirm: body.confirm === true,
      });
      if (body.save === true) {
        const onDuplicate = parseDuplicateMode(body.onDuplicate, httpError);
        const { source } = await importSingleSource(archiveDir, result.source, { onDuplicate });
        sendJson(res, 201, { ...result, saved: source });
        return;
      }
      sendJson(res, 200, result);
    },
  },

  // -------------------------------------------------------------------------
  // What You Marked Comes Back (mind 11 engine)
  // -------------------------------------------------------------------------
  {
    method: 'GET',
    path: '/api/scholar/returns',
    async handler(req, res, { archiveDir, query, sendJson }) {
      const result = await getReturningMarks(archiveDir, {
        for: query.get('for') || undefined,
        limit: query.get('limit') || undefined,
        textId: query.get('textId') || undefined,
        manuscriptId: query.get('manuscriptId') || undefined,
        chapter: query.get('chapter') || undefined,
        recordShown: parseBoolParam(query.get('recordShown')),
      });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/scholar/returns/let-go',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await listLetGoMarks(archiveDir);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/returns/shown',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await recordShownReturns(archiveDir, body);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/scholar/returns/:annotationId/action',
    paramLabels: { annotationId: 'annotation id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await actOnReturningMark(archiveDir, params.annotationId, body);
      sendJson(res, 200, result);
    },
  },
];
