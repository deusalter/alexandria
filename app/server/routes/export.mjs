import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

import { MAX_UPLOAD_BYTES } from '../http.mjs';
import { notifyArchiveChanged } from '../index-db.mjs';
import { safeResolve } from '../fs-atomic.mjs';
import { getExportOptions } from '../export/options.mjs';
import { exportManuscriptDocx } from '../export/docx.mjs';
import { exportManuscriptEpub } from '../export/epub.mjs';
import { exportManuscriptPdf } from '../export/pdf.mjs';
import { exportManuscriptMarkdown, formatPassageCitation } from '../export/markdown.mjs';
import {
  previewDraftBuffer,
  previewDraftPath,
  importDraftBuffer,
  importDraftPath,
  commitDraftSplit,
} from '../export/draft-import.mjs';
import {
  MAX_BACKUP_UNCOMPRESSED_BYTES,
  createArchiveBackup,
  restoreArchiveBackup,
  recoverInterruptedRestore,
  getBackupSettings,
  updateBackupSettings,
  listBackups,
  thinBackups,
  runScheduledBackupIfDue,
  startBackupScheduler,
} from '../export/backup.mjs';

const activeSchedulers = new Map(); // resolvedArchiveDir -> { refs, handle }

export function ensureBackupScheduler(archiveDir) {
  const key = path.resolve(archiveDir);
  let entry = activeSchedulers.get(key);
  if (!entry) {
    entry = { refs: 0, handle: startBackupScheduler(key) };
    activeSchedulers.set(key, entry);
  }
  entry.refs += 1;
  return entry.handle;
}

export function stopBackupScheduler(archiveDir) {
  const key = path.resolve(archiveDir);
  const entry = activeSchedulers.get(key);
  if (!entry) return;
  entry.refs -= 1;
  if (entry.refs <= 0) {
    activeSchedulers.delete(key);
    try {
      entry.handle.stop();
    } catch {
      // Ignore shutdown errors
    }
  }
}

function makeContentDisposition(filename) {
  const raw = String(filename || 'export.bin').replace(/[\r\n\0]/g, '');
  const asciiFallback = raw
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '_')
    .trim() || 'export.bin';
  const encoded = encodeURIComponent(raw).replace(/[!'()*]/g, (ch) =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function sendBinary(res, statusCode, buffer, { contentType, filename, extraHeaders = {} }) {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': String(buffer.length),
    'Content-Disposition': makeContentDisposition(filename),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(buffer);
}

function contentTypeOf(req) {
  return String(req.headers['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

async function readOptionalJsonBody(req, readRawBody, httpError) {
  const buf = await readRawBody(req, 10 * 1024 * 1024);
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

async function streamUploadToTempFile(req, maxBytes, httpError) {
  const tmpFile = path.join(os.tmpdir(), `alex-backup-upload-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.zip`);
  let total = 0;
  const limiter = new Transform({
    transform(chunk, _enc, cb) {
      total += chunk.length;
      if (total > maxBytes) {
        cb(httpError(413, 'Backup upload is too large.'));
        return;
      }
      cb(null, chunk);
    },
  });
  try {
    await pipeline(req, limiter, fsSync.createWriteStream(tmpFile));
    if (total === 0) {
      await fs.rm(tmpFile, { force: true }).catch(() => {});
      throw httpError(400, 'Restore upload body is empty.');
    }
    return tmpFile;
  } catch (err) {
    await fs.rm(tmpFile, { force: true }).catch(() => {});
    throw err;
  }
}

function parseDraftQueryOptions(query) {
  const opts = {};
  const splitMode = query.get('splitMode');
  if (splitMode) opts.splitMode = splitMode;
  const title = query.get('title');
  if (title) opts.title = title;
  const kind = query.get('kind');
  if (kind) opts.kind = kind;
  return opts;
}

function cleanExportOptions(body) {
  const opts = { ...body };
  delete opts.format;
  // Empty string language means "use the manuscript's own language" rather than overriding it.
  if (typeof opts.language === 'string' && !opts.language.trim()) {
    delete opts.language;
  }
  return opts;
}

export const routes = [
  {
    method: 'GET',
    path: '/api/export/options',
    async handler(_req, res, { sendJson }) {
      sendJson(res, 200, getExportOptions());
    },
  },
  {
    method: 'POST',
    path: '/api/export/manuscript/:msId',
    paramLabels: { msId: 'manuscript id' },
    async handler(req, res, { archiveDir, params, query, httpError, readRawBody }) {
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const format = String(body.format || query.get('format') || '').trim().toLowerCase();
      if (!format) {
        throw httpError(400, 'Choose an export format: docx, epub, pdf, or markdown.');
      }
      const opts = cleanExportOptions(body);
      let result;
      if (format === 'docx') {
        result = await exportManuscriptDocx(archiveDir, params.msId, opts);
      } else if (format === 'epub') {
        result = await exportManuscriptEpub(archiveDir, params.msId, opts);
      } else if (format === 'pdf') {
        result = await exportManuscriptPdf(archiveDir, params.msId, opts);
      } else if (format === 'markdown' || format === 'md') {
        result = await exportManuscriptMarkdown(archiveDir, params.msId, opts);
      } else {
        throw httpError(400, `Unsupported export format: ${format}.`);
      }

      const extraHeaders = {};
      if (typeof result.wordCount === 'number') {
        extraHeaders['X-Export-Word-Count'] = String(result.wordCount);
      }
      if (typeof result.pageCount === 'number') {
        extraHeaders['X-Export-Page-Count'] = String(result.pageCount);
      }
      if (typeof result.chapterCount === 'number') {
        extraHeaders['X-Export-Chapter-Count'] = String(result.chapterCount);
      }
      sendBinary(res, 200, result.buffer, {
        contentType: result.contentType,
        filename: result.filename,
        extraHeaders,
      });
    },
  },
  {
    method: 'POST',
    path: '/api/export/citation',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const payload = { ...body };
      if (!payload.locator && payload.page !== undefined && payload.page !== null && String(payload.page).trim()) {
        payload.locator = `p. ${String(payload.page).trim()}`;
      }
      const result = await formatPassageCitation(archiveDir, payload);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/drafts/preview',
    async handler(req, res, { query, httpError, readJsonBody, readRawBody, sendJson }) {
      const ct = contentTypeOf(req);
      let result;
      if (ct === 'application/json') {
        const body = await readJsonBody(req);
        if (typeof body.path !== 'string' || !body.path.trim()) {
          throw httpError(400, 'Draft path must be a non-empty string.');
        }
        result = await previewDraftPath(body.path, body);
      } else {
        const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
        if (!buf.length) {
          throw httpError(400, 'Draft upload body is empty.');
        }
        const rawFilename = req.headers['x-filename'] || query.get('filename');
        const filename = typeof rawFilename === 'string' && rawFilename.trim() ? rawFilename.trim() : '';
        if (!filename) {
          throw httpError(400, 'Provide x-filename header (with extension .docx, .md, .txt, or .scriv.zip).');
        }
        result = await previewDraftBuffer(buf, filename, parseDraftQueryOptions(query));
      }
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/drafts/import',
    async handler(req, res, { archiveDir, query, httpError, readJsonBody, readRawBody, sendJson }) {
      const ct = contentTypeOf(req);
      let result;
      if (ct === 'application/json') {
        const body = await readJsonBody(req);
        if (Array.isArray(body.chapters)) {
          result = await commitDraftSplit(archiveDir, body);
        } else if (typeof body.path === 'string' && body.path.trim()) {
          result = await importDraftPath(archiveDir, body.path, body);
        } else {
          throw httpError(400, 'Supply a file path or a chapters list to import a draft.');
        }
      } else {
        const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
        if (!buf.length) {
          throw httpError(400, 'Draft upload body is empty.');
        }
        const rawFilename = req.headers['x-filename'] || query.get('filename');
        const filename = typeof rawFilename === 'string' && rawFilename.trim() ? rawFilename.trim() : '';
        if (!filename) {
          throw httpError(400, 'Provide x-filename header (with extension .docx, .md, .txt, or .scriv.zip).');
        }
        result = await importDraftBuffer(archiveDir, buf, filename, parseDraftQueryOptions(query));
      }
      await notifyArchiveChanged(archiveDir, ['manuscripts']).catch(() => {});
      sendJson(res, 201, result);
    },
  },
  {
    method: 'POST',
    path: '/api/backup',
    async handler(req, res, { archiveDir, httpError, readRawBody, sendJson }) {
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const includeTrash = Boolean(body.includeTrash);
      const saveToDisk = Boolean(body.save || (typeof body.destDir === 'string' && body.destDir.trim()));

      if (saveToDisk) {
        const settings = await getBackupSettings(archiveDir);
        const targetDir =
          typeof body.destDir === 'string' && body.destDir.trim()
            ? body.destDir.trim()
            : settings.folder;
        if (!targetDir) {
          throw httpError(400, 'Choose a backup folder first (or pass destDir).');
        }
        const created = await createArchiveBackup(archiveDir, {
          destDir: targetDir,
          includeTrash,
          returnBuffer: false,
          timestamped: Boolean(body.timestamped),
        });
        let thinned = null;
        if (body.thin === true) {
          thinned = await thinBackups(targetDir, {
            archiveDir,
            keepDaily: settings.keepDaily,
            keepWeekly: settings.keepWeekly,
            keepMonthly: settings.keepMonthly,
          });
        }
        sendJson(res, 200, {
          ok: true,
          path: created.path,
          filename: created.filename,
          size: created.size,
          fileCount: created.fileCount,
          totalBytes: created.totalBytes,
          manifest: created.manifest,
          ...(thinned ? { thinned } : {}),
        });
        return;
      }

      const created = await createArchiveBackup(archiveDir, { includeTrash });
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = created.filename || `alexandria-backup-${dateStr}.zip`;
      sendBinary(res, 200, created.buffer, {
        contentType: 'application/zip',
        filename,
        extraHeaders: {
          'X-Backup-File-Count': String(created.fileCount),
        },
      });
    },
  },
  {
    method: 'GET',
    path: '/api/backup/settings',
    async handler(_req, res, { archiveDir, sendJson }) {
      const settings = await getBackupSettings(archiveDir);
      let interruptedRestore = false;
      try {
        await fs.access(safeResolve(archiveDir, '.trash', '.restore-in-progress.json'));
        interruptedRestore = true;
      } catch {
        interruptedRestore = false;
      }
      sendJson(res, 200, { settings, interruptedRestore });
    },
  },
  {
    method: 'PUT',
    path: '/api/backup/settings',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const runNow = body.runNow === true;
      const patch = { ...body };
      delete patch.runNow;
      const settings = await updateBackupSettings(archiveDir, patch);
      let scheduled = null;
      if (runNow && settings.enabled && settings.folder) {
        scheduled = await runScheduledBackupIfDue(archiveDir);
      }
      sendJson(res, 200, scheduled ? { settings, scheduled } : { settings });
    },
  },
  {
    method: 'GET',
    path: '/api/backup/list',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const settings = await getBackupSettings(archiveDir);
      const folder = (query.get('dir') || '').trim() || settings.folder || '';
      if (!folder) {
        sendJson(res, 200, { folder: '', backups: [] });
        return;
      }
      const backups = await listBackups(folder, { archiveDir });
      sendJson(res, 200, { folder, backups });
    },
  },
  {
    method: 'POST',
    path: '/api/backup/restore',
    async handler(req, res, { archiveDir, httpError, readJsonBody, sendJson }) {
      const ct = contentTypeOf(req);
      let result;
      if (ct === 'application/json') {
        const body = await readJsonBody(req);
        if (typeof body.path !== 'string' || !body.path.trim()) {
          throw httpError(400, 'Backup path must be a non-empty string.');
        }
        result = await restoreArchiveBackup(archiveDir, body.path);
      } else {
        const tmpZip = await streamUploadToTempFile(req, MAX_BACKUP_UNCOMPRESSED_BYTES, httpError);
        try {
          result = await restoreArchiveBackup(archiveDir, tmpZip);
        } finally {
          await fs.rm(tmpZip, { force: true }).catch(() => {});
        }
      }
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/backup/recover',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await recoverInterruptedRestore(archiveDir);
      sendJson(res, 200, result);
    },
  },
];
