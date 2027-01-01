import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { httpError, safeResolve } from './common.mjs';
import { IMPORT_LIMITS } from '../import-guard.mjs';
import { importEpubBuffer } from './epub.mjs';
import { importMobiBuffer, isMobi } from './mobi.mjs';
import { importDocxBuffer } from './docx.mjs';
import { importMarkdownBuffer } from './markdown.mjs';
import { importHtmlBuffer } from './html.mjs';
import { importTextBuffer } from './text.mjs';
import { importFolder } from './folder.mjs';
import { READER_EXTENSIONS } from './readers.mjs';
import {
  detectHighlightFormat,
  isHighlightFormat,
  importHighlightsBuffer,
} from './highlights.mjs';

let cachedPdfBufferImporter = undefined;
async function getOptionalPdfBufferImporter() {
  if (cachedPdfBufferImporter !== undefined) return cachedPdfBufferImporter;
  try {
    const mod = await import('./pdf.mjs');
    cachedPdfBufferImporter = typeof mod.importPdfBuffer === 'function' ? mod.importPdfBuffer : null;
  } catch {
    cachedPdfBufferImporter = null;
  }
  return cachedPdfBufferImporter;
}

export const SUPPORTED_IMPORT_EXTENSIONS = [
  '.epub',
  '.mobi',
  '.azw3',
  '.azw',
  '.prc',
  '.pdf',
  '.docx',
  '.md',
  '.markdown',
  '.html',
  '.htm',
  '.xhtml',
  '.txt',
  '.csv',
  '.sqlite',
  ...READER_EXTENSIONS,
];

const EXT_TO_FORMAT = {
  '.epub': 'epub',
  '.mobi': 'mobi',
  '.azw3': 'mobi',
  '.azw': 'mobi',
  '.prc': 'mobi',
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.md': 'md',
  '.markdown': 'md',
  '.html': 'html',
  '.htm': 'html',
  '.xhtml': 'html',
  '.txt': 'txt',
};

const FORMAT_IMPORTERS = {
  epub: importEpubBuffer,
  mobi: importMobiBuffer,
  docx: importDocxBuffer,
  md: importMarkdownBuffer,
  html: importHtmlBuffer,
  txt: importTextBuffer,
};

function sniffZipFormat(buf) {
  try {
    const zip = new AdmZip(buf);
    if (zip.getEntry('META-INF/container.xml')) return 'epub';
    const mimeEntry = zip.getEntry('mimetype');
    if (mimeEntry) {
      const mimeText = mimeEntry.getData().toString('ascii').trim().toLowerCase();
      if (mimeText === 'application/epub+zip') return 'epub';
    }
    if (zip.getEntry('word/document.xml')) return 'docx';
  } catch {
    // not a valid zip
  }
  return null;
}

export function detectImportFormat(filename = '', buffer = null) {
  const hlFmt = detectHighlightFormat(filename, buffer);
  if (hlFmt) return hlFmt;

  const ext = path.extname(String(filename || '')).toLowerCase();
  const byExt = EXT_TO_FORMAT[ext] || null;
  if (byExt) return byExt;

  if (Buffer.isBuffer(buffer) && buffer.length >= 4) {
    // %PDF-
    if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf';
    if (isMobi(buffer)) return 'mobi';
    // PK zip magic (EPUB or DOCX)
    if (buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05)) {
      const zipFmt = sniffZipFormat(buffer);
      if (zipFmt) return zipFmt;
    }
    const head = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8').trimStart();
    if (/^(?:<!doctype\s+html|<html\b)/i.test(head)) return 'html';
  }

  return null;
}

export function formatImportError(err, filename = '') {
  if (err && err.name === 'AbortError') {
    return 'Import was cancelled.';
  }

  let msg = '';
  if (err && typeof err.statusCode === 'number' && typeof err.message === 'string' && err.message.trim()) {
    msg = err.message.trim();
  } else if (err && err.code === 'ENOENT') {
    msg = 'File could not be found. Check that it was not moved.';
  } else if (err && err.code === 'EACCES') {
    msg = 'Permission was denied while reading this file.';
  } else if (err && err.code === 'EISDIR') {
    msg = 'Choose a file or use folder import for a folder.';
  } else if (err && typeof err.message === 'string' && err.message.trim()) {
    msg = err.message.trim().split(/\r?\n/)[0];
  } else {
    msg = 'Could not read this file. Check that it is not damaged.';
  }

  // Never repeat the filename (the UI shows the filename beside the error)
  const base = filename ? path.basename(String(filename)) : '';
  if (base && base.length >= 2 && msg.toLowerCase().includes(base.toLowerCase())) {
    msg = 'Could not read this file. Check that it is not damaged.';
  }
  // Never expose local filesystem paths or stack fragments
  if (/(?:[A-Za-z]:\\|\/(?:Users|home|tmp|var|etc|mnt)\/|node_modules)/i.test(msg)) {
    msg = 'Could not read this file. Check that it is not damaged.';
  }

  msg = msg.replace(/\s+/g, ' ').trim();
  if (!msg) msg = 'Could not read this file. Check that it is not damaged.';
  if (!/[.!?]$/.test(msg)) msg += '.';
  if (msg.length >= 90) {
    msg = msg.slice(0, 88).replace(/\s+\S*$/, '').replace(/[.,;:\s]+$/, '') + '.';
  }
  return msg;
}

function assertNotAborted(signal) {
  if (signal && signal.aborted) {
    const err = new Error('Import was cancelled.');
    err.name = 'AbortError';
    throw err;
  }
}

export async function importBuffer(archiveDir, buffer, filename = 'book.epub', options = {}) {
  assertNotAborted(options.signal);
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length === 0) {
    throw httpError(400, 'This file is empty. Choose a file with readable text.');
  }

  const fmt = detectImportFormat(filename, buf);
  if (isHighlightFormat(fmt)) {
    const rawName = String(filename || 'highlights');
    const hlOpts =
      !options.filenameHint && /[\\/]/.test(rawName)
        ? { ...options, filenameHint: rawName }
        : options;
    return importHighlightsBuffer(archiveDir, buf, path.basename(rawName), hlOpts);
  }
  let importer = fmt ? FORMAT_IMPORTERS[fmt] : null;
  if (!importer && fmt === 'pdf') {
    importer = await getOptionalPdfBufferImporter();
  }
  if (!importer) {
    const hasPdf = Boolean(await getOptionalPdfBufferImporter());
    const supportedList = hasPdf
      ? 'EPUB, Kindle, PDF, Word, Markdown, HTML, or text'
      : 'EPUB, Kindle, Word, Markdown, HTML, or text';
    throw httpError(400, `Unsupported file type. Try ${supportedList}.`);
  }

  const origOnBeforeWrite = options.onBeforeWrite;
  const wrappedOptions = {
    ...options,
    onBeforeWrite: async (workMeta) => {
      assertNotAborted(options.signal);
      if (typeof origOnBeforeWrite === 'function') {
        await origOnBeforeWrite(workMeta);
      }
    },
  };

  return importer(archiveDir, buf, path.basename(String(filename || `book.${fmt}`)), wrappedOptions);
}

export async function importFile(archiveDir, filePath, options = {}) {
  assertNotAborted(options.signal);
  if (!archiveDir || typeof archiveDir !== 'string' || archiveDir.includes('\0')) {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!filePath || typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    throw httpError(400, 'Import path must be a non-empty string.');
  }

  const resolved = options.allowOutsideArchive ? path.resolve(filePath) : safeResolve(archiveDir, filePath);
  let lstat;
  try {
    lstat = await fs.lstat(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(404, 'File could not be found. Check that it was not moved.');
    }
    if (err && err.code === 'ENOTDIR') {
      throw httpError(400, 'Import path is not valid.');
    }
    throw err;
  }

  if (lstat.isDirectory()) {
    throw httpError(400, 'Choose a file or use folder import for a folder.');
  }
  if (!lstat.isFile() && !lstat.isSymbolicLink()) {
    throw httpError(400, 'Path does not point to a readable file.');
  }

  let realTarget;
  try {
    realTarget = await fs.realpath(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(404, 'File could not be found. Check that it was not moved.');
    }
    throw err;
  }

  if (!options.allowOutsideArchive) {
    const archiveReal = await fs.realpath(archiveDir);
    const rel = path.relative(archiveReal, realTarget);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw httpError(403, 'Import path escapes the archive directory.');
    }
    if (!rel) {
      throw httpError(400, 'Choose a file or use folder import for a folder.');
    }
  }

  const stat = await fs.stat(realTarget);
  if (stat.isDirectory()) {
    throw httpError(400, 'Choose a file or use folder import for a folder.');
  }
  if (!stat.isFile()) {
    throw httpError(400, 'Path does not point to a readable file.');
  }
  if (stat.size > IMPORT_LIMITS.maxArchiveBytes) {
    throw httpError(413, 'This file is too large to import.');
  }

  const buf = await fs.readFile(realTarget);
  const srcDir = path.dirname(realTarget);
  return importBuffer(archiveDir, buf, path.basename(resolved), {
    ...options,
    sourceDir: srcDir,
    _sourceDir: srcDir,
    sourcePath: realTarget,
  });
}
