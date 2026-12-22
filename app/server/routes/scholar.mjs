import fs from 'node:fs/promises';
import path from 'node:path';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { MAX_JSON_BYTES, MAX_UPLOAD_BYTES } from '../http.mjs';
import {
  createSource,
  deleteSource,
  formatSourcePickerRow,
  getSource,
  importSingleSource,
  listSources,
  sourceFromWork,
  updateSource,
} from '../scholar/sources.mjs';
import { exportSources, importSourcesFromText } from '../scholar/formats.mjs';
import { importZoteroDirectory, importZoteroZip } from '../scholar/zotero.mjs';
import { deleteCustomStyle, getStyleXml, listStyles, saveCustomStyle } from '../scholar/styles.mjs';
import {
  parseCitations,
  renderManuscriptCitationsForArchive,
  renderManuscriptCitationsSync,
} from '../scholar/citations.mjs';
import { createCslProcessor } from '../scholar/csl-engine.mjs';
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

function toPickerRow(source) {
  const row = formatSourcePickerRow(source);
  return {
    ...row,
    key: source['citation-key'] || row.key,
  };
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

function orderCitationsInReadingOrder(markdown, citations) {
  if (!citations.length) return [];
  const text = String(markdown || '');
  const defRanges = [];
  const lines = text.split('\n');
  let offset = 0;
  let active = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = offset;
    const lineEnd = offset + line.length;
    const defMatch = /^\[\^([^\]\s]+)\]:[ \t]*/.exec(line);
    if (defMatch) {
      if (active) defRanges.push(active);
      active = { label: defMatch[1], start: lineStart, end: lineEnd };
    } else if (active) {
      if (line.trim() === '' || /^(?: {2,}|\t)/.test(line)) {
        active.end = lineEnd;
      } else {
        defRanges.push(active);
        active = null;
      }
    }
    offset = lineEnd + 1;
  }
  if (active) defRanges.push(active);
  if (!defRanges.length) return citations;

  const firstRefOffset = new Map();
  const refRe = /\[\^([^\]\s]+)\](?!:)/g;
  let m;
  while ((m = refRe.exec(text)) !== null) {
    const idx = m.index;
    const inDef = defRanges.some((r) => idx >= r.start && idx <= r.end);
    if (!inDef && !firstRefOffset.has(m[1])) {
      firstRefOffset.set(m[1], idx);
    }
  }

  return [...citations]
    .map((c) => {
      const def = defRanges.find((r) => c.start >= r.start && c.start <= r.end) || null;
      const readingPos = def && firstRefOffset.has(def.label) ? firstRefOffset.get(def.label) : c.start;
      const subOrder = def ? c.start - def.start : 0;
      return { c, readingPos, subOrder };
    })
    .sort((a, b) => a.readingPos - b.readingPos || a.subOrder - b.subOrder || a.c.start - b.c.start)
    .map((x) => x.c);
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

  const [sourceList, styleRecord, chapterSpecs] = await Promise.all([
    listSources(archiveDir),
    getStyleXml(archiveDir, styleId),
    resolveManuscriptChapters(msDir, meta),
  ]);
  const styleXml = styleRecord.xml;

  const sourceMap = new Map();
  for (const s of sourceList) {
    if (!s || !s.id) continue;
    sourceMap.set(s.id, s);
    if (typeof s['citation-key'] === 'string' && s['citation-key'].trim() && !sourceMap.has(s['citation-key'].trim())) {
      sourceMap.set(s['citation-key'].trim(), s);
    }
  }
  const knownKeys = new Set(sourceMap.keys());

  const reqKeys = textsInput ? Object.keys(textsInput) : null;
  const matchedReqKeys = new Set();
  const chapterDocs = [];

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

    let markdown = '';
    if (reqKey !== null) {
      if (typeof textsInput[reqKey] !== 'string') {
        throw httpError(400, `Chapter text for "${reqKey}" must be a string.`);
      }
      markdown = textsInput[reqKey];
    } else if (ch.file) {
      try {
        markdown = await fs.readFile(safeResolve(msDir, ch.file), 'utf8');
      } catch {
        markdown = '';
      }
    }

    const outKey = reqKey ?? padN ?? ch.id ?? ch.file;
    chapterDocs.push({ outKey, includeInOutput: !textsInput || reqKey !== null, markdown });
  }

  if (reqKeys) {
    const extraKeys = reqKeys
      .filter((k) => !matchedReqKeys.has(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const k of extraKeys) {
      if (typeof textsInput[k] !== 'string') {
        throw httpError(400, `Chapter text for "${k}" must be a string.`);
      }
      chapterDocs.push({ outKey: k, includeInOutput: true, markdown: textsInput[k] });
    }
  }

  // Pass 1: for multi-chapter manuscripts, collect all cited source IDs across all chapters
  // for consistent bibliography & disambiguation (single-chapter manuscripts skip the extra parse).
  let allManuscriptCitedIds = null;
  if (chapterDocs.length > 1) {
    allManuscriptCitedIds = new Set();
    for (const doc of chapterDocs) {
      const clusters = parseCitations(doc.markdown, { knownKeys });
      for (const cl of clusters) {
        for (const it of cl.items) {
          const s = sourceMap.get(it.key);
          if (s) allManuscriptCitedIds.add(s.id);
        }
      }
    }
  }

  // Pass 2: render chapters sequentially carrying note numbers & prior citation state
  const chaptersOut = {};
  const missingSet = new Set();
  const priorClusters = [];
  let noteCounter = 1;
  let styleClass = 'note';
  let works = [];

  for (let i = 0; i < chapterDocs.length; i++) {
    const doc = chapterDocs[i];
    const rendered = renderManuscriptCitationsSync(doc.markdown, {
      sources: sourceMap,
      styleId,
      styleXml,
      firstNote: noteCounter,
      priorClusters,
      allManuscriptCitedIds,
    });
    styleClass = rendered.style?.class || 'note';
    noteCounter = rendered.nextNote;
    if (rendered.manuscriptBibliography?.length) {
      works = rendered.manuscriptBibliography;
    }

    for (const mKey of rendered.missing) missingSet.add(mKey);
    for (const c of orderCitationsInReadingOrder(doc.markdown, rendered.citations)) {
      priorClusters.push({ items: c.items, inText: c.inText });
    }

    if (doc.includeInOutput) {
      chaptersOut[doc.outKey] = rendered.citations.map((c) => {
        const hasMissing = c.items.some((it) => it.missing);
        const entry = {
          from: c.start,
          to: c.end,
          text: c.label,
          html: c.html,
        };
        if (styleClass === 'note' && c.noteText) {
          entry.note = c.noteText;
          entry.noteHtml = c.noteHtml;
          if (c.noteNumber != null) entry.noteNumber = c.noteNumber;
        }
        if (hasMissing) entry.missing = true;
        return entry;
      });
    }
  }

  if (!works.length && allManuscriptCitedIds && allManuscriptCitedIds.size > 0) {
    const bibProcessor = createCslProcessor({ styleXml, sources: sourceMap });
    works = bibProcessor.formatBibliography([...allManuscriptCitedIds]);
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
      const sources = await listSources(archiveDir, filter);
      sendJson(res, 200, sources.map(toPickerRow));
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

      const sources = await listSources(archiveDir, filter);
      const picker = sources.map(toPickerRow);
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
];
