import fs from 'node:fs/promises';
import path from 'node:path';

export const SUPPORTED_DOCUMENT_EXTENSIONS = new Set(['.epub', '.pdf']);
const MAX_IMPORT_BYTES = 100 * 1024 * 1024; // 100 MB

const MIME_BY_EXT = {
  '.epub': 'application/epub+zip',
  '.pdf': 'application/pdf',
};

const FLAGS_WITH_VALUE = new Set(['--archive', '--user-data-dir', '--port']);

export function isSupportedDocumentPath(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return false;
  const ext = path.extname(filePath.trim()).toLowerCase();
  return SUPPORTED_DOCUMENT_EXTENSIONS.has(ext);
}

/**
 * Extract .epub and .pdf file paths from command-line arguments (Explorer/Finder launch
 * or second-instance invocation), ignoring Electron flags and flag values.
 */
export function extractDocumentPathsFromArgv(argv, cwd = process.cwd()) {
  if (!Array.isArray(argv)) return [];
  const results = [];
  const seen = new Set();

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (typeof raw !== 'string') continue;
    const arg = raw.trim();
    if (!arg) continue;

    if (FLAGS_WITH_VALUE.has(arg)) {
      i++;
      continue;
    }
    if (arg.startsWith('-')) continue;
    if (!isSupportedDocumentPath(arg)) continue;

    const resolved = path.resolve(cwd, arg);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(resolved);
  }

  return results;
}

export function sanitizeHeaderFilename(filePath) {
  const base = path.basename(filePath || 'book.epub');
  const ascii = base.replace(/[^\x20-\x7e]/g, '_').replace(/[\r\n]/g, '').trim();
  return ascii || 'book.epub';
}

/**
 * Read a local EPUB or PDF file and send it to the running local Alexandria server.
 * Always reports honest server errors (never fakes an import).
 */
export async function importDocumentViaServer({ filePath, serverOrigin, authToken = null, fetchImpl = fetch }) {
  if (!isSupportedDocumentPath(filePath)) {
    throw new Error('Only EPUB and PDF files can be opened directly.');
  }
  const resolved = path.resolve(filePath);
  let stat;
  try {
    stat = await fs.stat(resolved);
  } catch {
    throw new Error(`File not found: ${path.basename(resolved)}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Not a file: ${path.basename(resolved)}`);
  }
  if (stat.size <= 0) {
    throw new Error(`File is empty: ${path.basename(resolved)}`);
  }
  if (stat.size > MAX_IMPORT_BYTES) {
    throw new Error(`File is too large to import (limit 100 MB): ${path.basename(resolved)}`);
  }

  const ext = path.extname(resolved).toLowerCase();
  const data = await fs.readFile(resolved);
  const headers = {
    'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream',
    'x-filename': sanitizeHeaderFilename(resolved),
  };
  if (authToken) {
    headers['x-alexandria-token'] = authToken;
  }

  const res = await fetchImpl(`${serverOrigin}/api/import`, {
    method: 'POST',
    headers,
    body: data,
  });

  const ct = res.headers.get('content-type') || '';
  const payload = ct.includes('application/json')
    ? await res.json().catch(() => ({}))
    : await res.text().catch(() => '');

  if (!res.ok) {
    const rawMessage =
      (payload && typeof payload === 'object' && typeof payload.error === 'string' && payload.error.trim()) ||
      (typeof payload === 'string' && payload.trim()) ||
      `Could not import ${path.basename(resolved)} (${res.status}).`;
    if (ext === '.pdf' && /epub|adm-zip|zip format|end header/i.test(rawMessage)) {
      throw new Error('PDF import is not available in this build yet.');
    }
    throw new Error(rawMessage);
  }

  return payload;
}
