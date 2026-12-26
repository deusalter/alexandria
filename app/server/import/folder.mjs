import fs from 'node:fs/promises';
import path from 'node:path';
import { httpError, safeResolve } from './common.mjs';
import { importEpubFile } from './epub.mjs';
import { importMobiFile } from './mobi.mjs';
import { importDocxFile } from './docx.mjs';
import { importMarkdownFile } from './markdown.mjs';
import { importHtmlFile } from './html.mjs';
import { importTextFile } from './text.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git', '__MACOSX']);
const SKIP_FILES = new Set(['thumbs.db', '.ds_store', 'desktop.ini']);
const HTML_SAVED_PAGE_EXTS = new Set(['.html', '.htm', '.xhtml']);
const SAVED_PAGE_ASSETS_DIR_RE =
  /^(.+?)(?:_files|\.files|-dateien|_fichiers|_archivos|_arquivos|_bestanden|_pliki|_file)$/i;

/**
 * True when `dirName` is a browser "Save Page As, Complete" companion asset folder
 * (e.g. `Article_files/` sitting alongside `Article.html`, `Article.htm`, or `Article.xhtml`).
 */
export function isSavedPageAssetsDir(dirName, siblingHtmlStems) {
  if (!dirName || !siblingHtmlStems || siblingHtmlStems.size === 0) return false;
  const m = SAVED_PAGE_ASSETS_DIR_RE.exec(String(dirName).toLowerCase());
  if (!m) return false;
  return siblingHtmlStems.has(m[1]);
}

const BASE_IMPORTERS = {
  '.epub': importEpubFile,
  '.mobi': importMobiFile,
  '.azw3': importMobiFile,
  '.azw': importMobiFile,
  '.prc': importMobiFile,
  '.docx': importDocxFile,
  '.md': importMarkdownFile,
  '.markdown': importMarkdownFile,
  '.html': importHtmlFile,
  '.htm': importHtmlFile,
  '.xhtml': importHtmlFile,
  '.txt': importTextFile,
};

export const SUPPORTED_EXTENSIONS = new Set(Object.keys(BASE_IMPORTERS));

let cachedPdfImporter = undefined;
async function getOptionalPdfImporter() {
  if (cachedPdfImporter !== undefined) return cachedPdfImporter;
  try {
    const mod = await import('./pdf.mjs');
    cachedPdfImporter = typeof mod.importPdfFile === 'function' ? mod.importPdfFile : null;
  } catch {
    cachedPdfImporter = null;
  }
  return cachedPdfImporter;
}

function formatPlainError(err, filename = '') {
  let msg = '';
  if (err && typeof err.statusCode === 'number' && typeof err.message === 'string' && err.message.trim()) {
    msg = err.message.trim();
  } else if (err && err.code === 'EACCES') {
    msg = 'Permission denied while reading this file.';
  } else if (err && err.code === 'ENOENT') {
    msg = 'File could not be found.';
  } else if (err && typeof err.message === 'string' && err.message.trim()) {
    msg = err.message.trim().split(/\r?\n/)[0];
  } else {
    msg = 'File could not be imported.';
  }

  // Strip filename if accidentally included in error message (filename is already its own field)
  if (filename) {
    const base = path.basename(filename);
    if (base && msg.includes(base)) {
      msg = 'File could not be imported.';
    }
  }
  // Strip raw paths or stack noise
  if (/(?:[A-Za-z]:\\|\/[a-z]+\/)/.test(msg)) {
    msg = 'File could not be imported.';
  }

  msg = msg.replace(/\s+/g, ' ').trim();
  if (!/[.!?]$/.test(msg)) msg += '.';
  if (msg.length > 89) {
    msg = msg.slice(0, 86).replace(/\s+\S*$/, '').replace(/[.,;:\s]+$/, '') + '.';
  }
  return msg;
}

export async function importDocumentFile(archiveDir, filePath, options = {}) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  let importer = BASE_IMPORTERS[ext];
  if (!importer && ext === '.pdf') {
    importer = await getOptionalPdfImporter();
  }
  if (!importer) {
    throw httpError(400, 'File format is not supported.');
  }
  return importer(archiveDir, filePath, options);
}

async function collectFiles(rootDir, { recursive = true, allowedExts }) {
  const discovered = [];
  const visitedDirs = new Set();
  let realRootDir;
  try {
    realRootDir = await fs.realpath(rootDir);
  } catch {
    return discovered;
  }

  const isInsideRoot = (candidateReal) => {
    const rel = path.relative(realRootDir, candidateReal);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };

  async function walk(dir, relPrefix, insideSavedAssets = false) {
    let realDir;
    try {
      realDir = await fs.realpath(dir);
    } catch {
      return;
    }
    if (!isInsideRoot(realDir)) return;
    if (visitedDirs.has(realDir)) return;
    visitedDirs.add(realDir);

    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

    const resolved = [];
    const siblingHtmlStems = new Set();
    for (const entry of entries) {
      const name = entry.name;
      if (!name || name.startsWith('.')) continue;
      const lower = name.toLowerCase();
      const fullPath = path.join(dir, name);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const realTarget = await fs.realpath(fullPath);
          if (!isInsideRoot(realTarget)) continue;
          const st = await fs.stat(realTarget);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }

      if (isFile) {
        const ext = path.extname(lower);
        if (HTML_SAVED_PAGE_EXTS.has(ext)) {
          siblingHtmlStems.add(lower.slice(0, -ext.length));
        }
      }
      resolved.push({ name, lower, fullPath, relPath, isDir, isFile });
    }

    for (const { name, lower, fullPath, relPath, isDir, isFile } of resolved) {
      if (isDir) {
        if (SKIP_DIRS.has(name) || SKIP_DIRS.has(lower)) continue;
        const childSavedAssets = insideSavedAssets || isSavedPageAssetsDir(name, siblingHtmlStems);
        if (recursive) await walk(fullPath, relPath, childSavedAssets);
        continue;
      }

      if (!isFile) continue;
      if (SKIP_FILES.has(lower)) continue;

      const ext = path.extname(lower);
      if (!allowedExts.has(ext)) continue;
      // Inside a browser saved-page companion `*_files/` folder, skip HTML subframes
      // without silently dropping any real book (e.g. EPUB/PDF/DOCX) placed there.
      if (insideSavedAssets && HTML_SAVED_PAGE_EXTS.has(ext)) continue;

      discovered.push({ fullPath, relPath, filename: name, ext });
    }
  }

  await walk(rootDir, '');
  return discovered;
}

export async function importFolder(archiveDir, folderPath, options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!folderPath || typeof folderPath !== 'string') {
    throw httpError(400, 'Folder path is required.');
  }

  const resolvedFolder = options.allowOutsideArchive
    ? path.resolve(folderPath)
    : safeResolve(archiveDir, folderPath);

  let stat;
  try {
    stat = await fs.stat(resolvedFolder);
  } catch (err) {
    if (err && err.code === 'ENOENT') throw httpError(404, 'Folder was not found.');
    throw err;
  }
  if (!stat.isDirectory()) {
    throw httpError(400, 'Path is not a folder.');
  }

  const folderName = path.basename(resolvedFolder);
  const hasExplicitCollections = Array.isArray(options.collections);
  const collections = hasExplicitCollections
    ? options.collections.map((c) => String(c || '').trim()).filter(Boolean)
    : (folderName ? [folderName] : []);
  const collection = collections[0] || folderName || '';

  const pdfImporter = await getOptionalPdfImporter();
  const allowedExts = new Set(SUPPORTED_EXTENSIONS);
  if (pdfImporter) allowedExts.add('.pdf');

  const recursive = options.recursive !== false;
  const files = await collectFiles(resolvedFolder, { recursive, allowedExts });

  const imported = [];
  const failed = [];
  const childAllowOutside = Boolean(options.allowOutsideArchive);

  for (const item of files) {
    const childOpts = {
      ...options,
      collections,
      allowOutsideArchive: childAllowOutside,
    };
    try {
      const res = await importDocumentFile(archiveDir, item.fullPath, childOpts);
      imported.push({
        filename: item.relPath,
        work: res.work,
        texts: res.texts,
      });
    } catch (err) {
      failed.push({
        filename: item.relPath,
        error: formatPlainError(err, item.relPath),
      });
    }
  }

  return {
    folder: resolvedFolder,
    collection,
    total: files.length,
    imported,
    failed,
  };
}
