import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

import { MAX_DRAFT_BYTES, MAX_UPLOAD_BYTES } from '../http.mjs';
import { broadcastArchiveChange } from '../events.mjs';
import { notifyArchiveChanged } from '../index-db.mjs';
import { safeResolve, todayIso } from '../fs-atomic.mjs';
import { getExportOptionsForArchive } from '../export/options.mjs';
import { exportManuscriptDocx } from '../export/docx.mjs';
import { exportManuscriptEpub } from '../export/epub.mjs';
import { exportManuscriptPdf } from '../export/pdf.mjs';
import { exportManuscriptMarkdown, formatPassageCitation } from '../export/markdown.mjs';
import { canPreview, previewExport } from '../export/preview.mjs';
import {
  previewDraftWithPictures,
  previewDraftPath,
  importDraftBuffer,
  importDraftPath,
  commitDraftSplit,
} from '../export/draft-import.mjs';
import { asForm, fromForm } from '../export/draft-pictures.mjs';
import {
  MAX_BACKUP_UNCOMPRESSED_BYTES,
  createArchiveBackup,
  ensureBackupFolder,
  inspectBackup,
  isArchiveEmpty,
  restoreArchiveBackup,
  recoverInterruptedRestore,
  getBackupSettings,
  updateBackupSettings,
  listBackups,
  thinBackups,
  runScheduledBackupIfDue,
  sameFolder,
  startBackupScheduler,
} from '../export/backup.mjs';

const activeSchedulers = new Map(); // resolvedArchiveDir -> { refs, handle }

export function ensureBackupScheduler(archiveDir) {
  const key = path.resolve(archiveDir);
  let entry = activeSchedulers.get(key);
  if (!entry) {
    // The pages that are open are told, so that none of them has to ask.
    const tell = () => noBackup(key).then((none) => none && broadcastArchiveChange(key, [{ kind: 'backup', action: 'failed', ...none }]), () => {});
    entry = { refs: 0, handle: startBackupScheduler(key, { onError: tell }) };
    activeSchedulers.set(key, entry);
  }
  entry.refs += 1;
  return entry.handle;
}

const schedulerOf = (archiveDir) => activeSchedulers.get(path.resolve(archiveDir))?.handle;

/** A daily backup that was due and could not be made, and none was made since: { at, error }. What went wrong with
 *  another folder, or while this one was away, is over. */
async function failedBackup(archiveDir, settings) {
  const failed = schedulerOf(archiveDir)?.failed;
  if (!failed || !settings.enabled || settings.lastBackupAt > failed.at || !settings.folder || !sameFolder(failed.folder, settings.folder)) return null;
  const back = failed.away && (await ensureBackupFolder(settings.folder, { make: false }).then(() => true, () => false));
  return back ? null : { at: failed.at, error: failed.error };
}

/** When the daily backup could not be made: { last }, the time of the last one or null. */
export async function noBackup(archiveDir) {
  const settings = await getBackupSettings(archiveDir);
  return (await failedBackup(archiveDir, settings)) ? { last: settings.lastBackupAt || null } : null;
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

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function parseHostHeader(rawHost) {
  const s = String(rawHost || '').trim().toLowerCase();
  if (!s || /[\s/@\\]/.test(s)) return null;
  if (s.startsWith('[')) {
    const m = /^(\[[^\]]+\])(?::(\d+))?$/.exec(s);
    if (!m) return null;
    return { host: m[1], port: m[2] ? Number(m[2]) : null };
  }
  const colonIdx = s.lastIndexOf(':');
  if (colonIdx !== -1) {
    const portStr = s.slice(colonIdx + 1);
    if (!/^\d+$/.test(portStr)) return null;
    return { host: s.slice(0, colonIdx), port: Number(portStr) };
  }
  return { host: s, port: null };
}

/**
 * Guard export, draft-import, and backup/restore endpoints against DNS rebinding
 * and cross-origin browser requests (CSRF / simple text/plain POSTs).
 */
function assertLocalOrigin(req, httpError) {
  const localPort = req.socket?.localPort || null;
  const hostHeader = req.headers.host;
  if (hostHeader !== undefined) {
    const parsedHost = parseHostHeader(hostHeader);
    if (!parsedHost || !LOOPBACK_HOSTS.has(parsedHost.host)) {
      throw httpError(403, 'Requests must target the local Alexandria server.');
    }
    if (localPort && parsedHost.port !== null && parsedHost.port !== localPort) {
      throw httpError(403, 'Host port does not match this Alexandria server.');
    }
  }

  const originHeader = req.headers.origin;
  if (originHeader !== undefined) {
    let parsedOrigin;
    try {
      parsedOrigin = new URL(String(originHeader));
    } catch {
      throw httpError(403, 'Cross-origin requests are not permitted.');
    }
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
      throw httpError(403, 'Cross-origin requests are not permitted.');
    }
    const originHost = parsedOrigin.hostname.toLowerCase();
    if (!LOOPBACK_HOSTS.has(originHost)) {
      throw httpError(403, 'Cross-origin requests are not permitted.');
    }
    if (localPort) {
      const originPort = parsedOrigin.port
        ? Number(parsedOrigin.port)
        : (parsedOrigin.protocol === 'https:' ? 443 : 80);
      if (originPort !== localPort) {
        throw httpError(403, 'Cross-origin requests are not permitted.');
      }
    }
  }

  const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    throw httpError(403, 'Cross-site requests are not permitted.');
  }
}

function assertJsonOrEmptyContentType(req, httpError) {
  const ct = contentTypeOf(req);
  if (ct && ct !== 'application/json') {
    throw httpError(415, 'Content-Type must be application/json.');
  }
}

function assertRestoreContentType(req, httpError) {
  const ct = contentTypeOf(req);
  if (
    ct !== 'application/json' &&
    ct !== 'application/zip' &&
    ct !== 'application/x-zip-compressed' &&
    ct !== 'application/octet-stream'
  ) {
    throw httpError(
      415,
      'Content-Type must be application/json, application/zip, application/x-zip-compressed, or application/octet-stream.'
    );
  }
}

function assertLocalFolderParam(rawPath, label, httpError) {
  const s = String(rawPath || '').trim();
  if (/^[\\/]{2}/.test(s)) {
    throw httpError(400, `${label} must be a local folder, not a network share.`);
  }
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

function encodeExportWarningsHeader(warnings) {
  if (!Array.isArray(warnings) || warnings.length === 0) return null;
  return JSON.stringify(warnings).replace(/[^\x20-\x7E]/g, (ch) =>
    `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

function cleanExportOptions(body) {
  const opts = { ...body };
  delete opts.format;
  // Never allow HTTP callers to override internal browser process controls or binaries.
  delete opts.engine;
  delete opts.electronBin;
  delete opts.electronWorker;
  delete opts.executablePath;
  delete opts.onBeforePdf;
  delete opts.signal;
  delete opts.timeoutMs;
  // Empty string language/citationStyle means "use the manuscript's own setting" rather than overriding it.
  if (typeof opts.language === 'string' && !opts.language.trim()) {
    delete opts.language;
  }
  if (typeof opts.citationStyle === 'string' && !opts.citationStyle.trim()) {
    delete opts.citationStyle;
  }
  // Some of its chapters: in an address they stand as "14" or "3,4".
  if (opts.chapterNumbers !== undefined) {
    const some = (Array.isArray(opts.chapterNumbers) ? opts.chapterNumbers : String(opts.chapterNumbers).split(',')).map(Number);
    if (!some.length || !some.every((n) => Number.isInteger(n) && n > 0)) throw Object.assign(new Error('chapterNumbers must name chapters by their numbers.'), { statusCode: 400 });
    opts.chapterNumbers = some;
  }
  return opts;
}

export const routes = [
  {
    method: 'GET',
    path: '/api/export/options',
    async handler(req, res, { archiveDir, httpError, sendJson }) {
      assertLocalOrigin(req, httpError);
      sendJson(res, 200, await getExportOptionsForArchive(archiveDir));
    },
  },
  {
    method: 'POST',
    path: '/api/export/manuscript/:msId',
    paramLabels: { msId: 'manuscript id' },
    async handler(req, res, { archiveDir, params, query, httpError, readRawBody }) {
      assertLocalOrigin(req, httpError);
      assertJsonOrEmptyContentType(req, httpError);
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
        const ac = new AbortController();
        const onClose = () => {
          if (!res.writableEnded) ac.abort(new Error('PDF export was cancelled.'));
        };
        res.on('close', onClose);
        try {
          result = await exportManuscriptPdf(archiveDir, params.msId, { ...opts, signal: ac.signal });
        } catch (err) {
          if (ac.signal.aborted && (res.destroyed || res.writableEnded)) return;
          throw err;
        } finally {
          res.off('close', onClose);
        }
        if (ac.signal.aborted || res.destroyed || res.writableEnded) return;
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
      const encodedWarnings = encodeExportWarningsHeader(result.warnings);
      if (encodedWarnings) {
        extraHeaders['X-Export-Warnings'] = encodedWarnings;
      }
      sendBinary(res, 200, result.buffer, {
        contentType: result.contentType,
        filename: result.filename,
        extraHeaders,
      });
    },
  },
  {
    // The pages of an export, for a frame. The choices are in the address: ?format=pdf&trimSize=5x8
    method: 'GET',
    path: '/api/export/preview/:msId',
    paramLabels: { msId: 'manuscript id' },
    async handler(req, res, { archiveDir, params, query, httpError, sendJson }) {
      assertLocalOrigin(req, httpError);
      const { format = '', night, ticket: _ticket, ...given } = Object.fromEntries(query);
      if (!canPreview(format)) throw httpError(400, 'Choose what to look at: docx, epub, pdf, or markdown.');
      const said = { true: true, false: false };
      const options = Object.fromEntries(Object.entries(given).map(([k, v]) => [k, Object.hasOwn(said, v) ? said[v] : v]));
      let page;
      try {
        page = await previewExport(archiveDir, params.msId, format, cleanExportOptions(options), { night: night === '1' });
      } catch (err) {
        if (!(err?.statusCode >= 400 && err.statusCode < 500)) throw err;
        // The app reads the reason out of the frame, so this answer may be framed too.
        sendJson(res, err.statusCode, { error: err.message }, { 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'" });
        return;
      }
      const { html, policy, warnings } = page;
      const body = Buffer.from(html, 'utf8');
      const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store', 'Content-Security-Policy': policy, 'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff' };
      const encodedWarnings = encodeExportWarningsHeader(warnings);
      if (encodedWarnings) headers['X-Export-Warnings'] = encodedWarnings;
      res.writeHead(200, headers);
      res.end(body);
    },
  },
  {
    method: 'POST',
    path: '/api/export/citation',
    async handler(req, res, { archiveDir, httpError, readJsonBody, sendJson }) {
      assertLocalOrigin(req, httpError);
      assertJsonOrEmptyContentType(req, httpError);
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
      assertLocalOrigin(req, httpError);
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
        const { preview, pictures } = await previewDraftWithPictures(buf, filename, parseDraftQueryOptions(query));
        if (pictures.size && String(req.headers.accept || '').includes('multipart/form-data')) {
          const { type, body } = await asForm(preview, pictures);
          res.writeHead(200, { 'Content-Type': type, 'Content-Length': String(body.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          res.end(body);
          return;
        }
        result = preview;
      }
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/drafts/import',
    async handler(req, res, { archiveDir, query, httpError, readJsonBody, readRawBody, sendJson }) {
      assertLocalOrigin(req, httpError);
      const ct = contentTypeOf(req);
      let result;
      if (ct === 'application/json' || ct === 'multipart/form-data') {
        let body;
        let pictures = null;
        try {
          if (ct === 'application/json') body = await readJsonBody(req, MAX_DRAFT_BYTES);
          else ({ draft: body, pictures } = await fromForm(await readRawBody(req, MAX_DRAFT_BYTES + MAX_UPLOAD_BYTES), req.headers['content-type']));
        } catch (err) {
          if (err && err.statusCode === 413) {
            throw httpError(413, ct === 'application/json' ? 'Draft exceeds the 64 MB limit.' : 'The draft and its pictures are too large.');
          }
          throw err;
        }
        if (Array.isArray(body.chapters)) {
          if (body.chapters.length === 0) {
            throw httpError(400, 'Draft split must contain at least one chapter.');
          }
          for (let i = 0; i < body.chapters.length; i++) {
            const ch = body.chapters[i];
            if (!ch || typeof ch !== 'object' || typeof ch.text !== 'string') {
              throw httpError(400, `Chapter ${i + 1} must include a text string.`);
            }
          }
          result = await commitDraftSplit(archiveDir, body, pictures);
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
      assertLocalOrigin(req, httpError);
      assertJsonOrEmptyContentType(req, httpError);
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const includeTrash = Boolean(body.includeTrash);
      const hasExplicitHistory = Object.prototype.hasOwnProperty.call(body, 'includeHistory');
      const saveToDisk = Boolean(body.save || (typeof body.destDir === 'string' && body.destDir.trim()));

      if (saveToDisk) {
        const settings = await getBackupSettings(archiveDir);
        const includeHistory = hasExplicitHistory ? body.includeHistory !== false : settings.includeHistory !== false;
        const targetDir =
          typeof body.destDir === 'string' && body.destDir.trim()
            ? body.destDir.trim()
            : settings.folder;
        if (!targetDir) {
          throw httpError(400, 'Choose a backup folder first (or pass destDir).');
        }
        assertLocalFolderParam(targetDir, 'Backup folder', httpError);
        const usual = Boolean(settings.folder) && sameFolder(targetDir, settings.folder);
        if (usual) await ensureBackupFolder(targetDir, { make: !settings.lastBackupAt });
        const created = await createArchiveBackup(archiveDir, {
          destDir: targetDir,
          includeTrash,
          includeHistory,
          returnBuffer: false,
          timestamped: Boolean(body.timestamped),
        });
        if (usual) {
          await updateBackupSettings(archiveDir, { lastBackupAt: new Date().toISOString(), lastBackupFile: created.filename });
        }
        let thinned = null;
        if (body.thin === true) {
          thinned = await thinBackups(targetDir, {
            archiveId: created.archiveId,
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

      // Stream direct downloads via a temporary file so archives of any size (including > 512 MiB) work without buffering in RAM.
      const dateStr = todayIso();
      const tmpZip = path.join(os.tmpdir(), `alex-backup-dl-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.zip`);
      let cleanupDone = false;
      const cleanup = () => {
        if (cleanupDone) return;
        cleanupDone = true;
        fs.rm(tmpZip, { force: true }).catch(() => {});
      };
      try {
        const settings = hasExplicitHistory ? null : await getBackupSettings(archiveDir);
        const includeHistory = hasExplicitHistory ? body.includeHistory !== false : settings.includeHistory !== false;
        const created = await createArchiveBackup(archiveDir, {
          destPath: tmpZip,
          includeTrash,
          includeHistory,
          returnBuffer: false,
        });
        const filename = `alexandria-backup-${dateStr}.zip`;
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Length': String(created.size),
          'Content-Disposition': makeContentDisposition(filename),
          'Cache-Control': 'no-store',
          'X-Backup-File-Count': String(created.fileCount),
        });
        res.once('close', cleanup);
        await pipeline(fsSync.createReadStream(tmpZip), res);
        cleanup();
      } catch (err) {
        cleanup();
        throw err;
      }
    },
  },
  {
    method: 'GET',
    path: '/api/backup/settings',
    async handler(req, res, { archiveDir, httpError, sendJson }) {
      assertLocalOrigin(req, httpError);
      const settings = await getBackupSettings(archiveDir);
      let interruptedRestore = false;
      try {
        await fs.access(safeResolve(archiveDir, '.trash', '.restore-in-progress.json'));
        interruptedRestore = true;
      } catch {
        interruptedRestore = false;
      }
      const failed = await failedBackup(archiveDir, settings);
      sendJson(res, 200, { settings, interruptedRestore, ...(failed ? { failed } : {}) });
    },
  },
  {
    method: 'PUT',
    path: '/api/backup/settings',
    async handler(req, res, { archiveDir, httpError, readJsonBody, sendJson }) {
      assertLocalOrigin(req, httpError);
      assertJsonOrEmptyContentType(req, httpError);
      const body = await readJsonBody(req);
      if (typeof body.folder === 'string' && body.folder.trim()) {
        assertLocalFolderParam(body.folder, 'Backup folder', httpError);
      }
      const runNow = body.runNow === true;
      const patch = { ...body };
      delete patch.runNow;
      const settings = await updateBackupSettings(archiveDir, patch);
      // The folder you have just chosen is made. If it cannot be, the first backup says so.
      if (patch.folder && settings.folder) await ensureBackupFolder(settings.folder).catch(() => {});
      let scheduled = null, failed = null;
      if (runNow && settings.enabled && settings.folder) {
        // What was asked for is kept, also when today's backup cannot be made.
        scheduled = await (schedulerOf(archiveDir)?.run() ?? runScheduledBackupIfDue(archiveDir)).catch((err) => { failed = { at: new Date().toISOString(), error: err.message }; });
      }
      sendJson(res, 200, { settings: scheduled?.settings || settings, ...(scheduled ? { scheduled } : {}), ...(failed ? { failed } : {}) });
    },
  },
  {
    method: 'GET',
    path: '/api/backup/list',
    async handler(req, res, { archiveDir, query, httpError, sendJson }) {
      assertLocalOrigin(req, httpError);
      const settings = await getBackupSettings(archiveDir);
      const folder = (query.get('dir') || '').trim() || settings.folder || '';
      const empty = await isArchiveEmpty(archiveDir);
      if (!folder) {
        sendJson(res, 200, { folder: '', backups: [], empty });
        return;
      }
      assertLocalFolderParam(folder, 'Backup folder', httpError);
      const onlyOwn = query.get('own') === 'true' || query.get('own') === '1';
      const backups = await listBackups(folder, onlyOwn ? { archiveDir } : { archiveDir, includeOthers: true });
      const missing = !backups.length && !(await fs.stat(folder).then((s) => s.isDirectory(), (err) => !/^ENO(ENT|TDIR)$/.test(err.code)));
      sendJson(res, 200, { folder, backups, empty, ...(missing ? { missing } : {}) });
    },
  },
  {
    method: 'GET',
    path: '/api/backup/inspect',
    async handler(req, res, { archiveDir, query, httpError, sendJson }) {
      assertLocalOrigin(req, httpError);
      const { folder } = await getBackupSettings(archiveDir), file = query.get('file') || '';
      const found = folder && (await listBackups(folder, {})).find((b) => b.filename === file);
      if (!found) throw httpError(404, 'That backup is not in the folder any more.');
      const { manifest } = await inspectBackup(found.path);
      const includeHistory =
        typeof manifest.includeHistory === 'boolean'
          ? manifest.includeHistory
          : Array.isArray(manifest.files) &&
            manifest.files.some((f) => f && typeof f.path === 'string' && f.path.startsWith('history/'));
      const rawCounts = manifest.counts || {};
      const notes =
        typeof rawCounts.notes === 'number'
          ? rawCounts.notes
          : Array.isArray(manifest.files)
            ? manifest.files.filter(
                (f) =>
                  f &&
                  typeof f.path === 'string' &&
                  f.path.startsWith('memory/notes/') &&
                  !/(?:^|\/)\./.test(f.path.slice('memory/notes/'.length)) &&
                  /\.(?:md|txt)$/i.test(f.path),
              ).length
            : 0;
      sendJson(res, 200, {
        counts: { ...rawCounts, notes },
        createdAt: manifest.createdAt,
        includeHistory,
        ...(manifest.archiveName ? { library: manifest.archiveName } : {}),
        ...(manifest.computer ? { computer: manifest.computer } : {}),
      });
    },
  },
  {
    method: 'POST',
    path: '/api/backup/restore',
    async handler(req, res, { archiveDir, httpError, readJsonBody, sendJson }) {
      assertLocalOrigin(req, httpError);
      assertRestoreContentType(req, httpError);
      const ct = contentTypeOf(req);
      let result;
      if (ct === 'application/json') {
        const body = await readJsonBody(req);
        if (typeof body.path !== 'string' || !body.path.trim()) {
          throw httpError(400, 'Backup path must be a non-empty string.');
        }
        try {
          result = await restoreArchiveBackup(archiveDir, body.path, {
            requireEmpty: Boolean(body.requireEmpty),
            preferredName: typeof body.preferredName === 'string' ? body.preferredName : '',
          });
        } catch (err) {
          if (err && err.code === 'RESTORE_TARGET_NOT_EMPTY') {
            sendJson(res, 409, {
              error: err.message,
              code: err.code,
              suggestedPath: err.suggestedPath || null,
            });
            return;
          }
          throw err;
        }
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
    async handler(req, res, { archiveDir, httpError, sendJson }) {
      assertLocalOrigin(req, httpError);
      const result = await recoverInterruptedRestore(archiveDir);
      sendJson(res, 200, result);
    },
  },
];
