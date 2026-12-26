import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { safeResolve, readJsonIfExists } from '../fs-atomic.mjs';

const SOURCE_MIME = {
  '.pdf': 'application/pdf',
  '.epub': 'application/epub+zip',
  '.mobi': 'application/x-mobipocket-ebook',
  '.azw3': 'application/vnd.amazon.ebook',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/plain; charset=utf-8',
  '.htm': 'text/plain; charset=utf-8',
};

const FORMAT_TO_EXT = {
  pdf: '.pdf',
  epub: '.epub',
  mobi: '.mobi',
  azw3: '.azw3',
  docx: '.docx',
  md: '.md',
  markdown: '.md',
  txt: '.txt',
  html: '.html',
};

async function findSourceFile(bookDir) {
  const meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
  const candidates = [];

  if (meta && typeof meta.sourceFormat === 'string') {
    const ext = FORMAT_TO_EXT[meta.sourceFormat.trim().toLowerCase()];
    if (ext) candidates.push(`source${ext}`);
  }
  if (!candidates.includes('source.pdf')) candidates.push('source.pdf');
  if (!candidates.includes('source.epub')) candidates.push('source.epub');

  for (const name of candidates) {
    const filePath = safeResolve(bookDir, name);
    try {
      const st = await fsp.stat(filePath);
      if (st.isFile()) return { filePath, stat: st, ext: path.extname(name).toLowerCase() };
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && err.code !== 'ENOTDIR')) throw err;
    }
  }

  let entries;
  try {
    entries = await fsp.readdir(bookDir, { withFileTypes: true });
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }

  const found = entries
    .filter((e) => e.isFile() && /^source\.[a-z0-9]{1,12}$/i.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, 'en'))[0];

  if (!found) return null;
  const filePath = safeResolve(bookDir, found);
  const st = await fsp.stat(filePath);
  if (!st.isFile()) return null;
  return { filePath, stat: st, ext: path.extname(found).toLowerCase() };
}

function parseSingleByteRange(rangeHeader, totalSize) {
  if (typeof rangeHeader !== 'string') return null;
  const trimmed = rangeHeader.trim();
  const match = /^bytes=([0-9]*)-([0-9]*)$/i.exec(trimmed);
  if (!match) return { invalid: true };

  const startStr = match[1];
  const endStr = match[2];
  if (!startStr && !endStr) return { invalid: true };
  if (totalSize <= 0) return { unsatisfiable: true };

  let start;
  let end;
  if (!startStr) {
    const suffixLen = Number(endStr);
    if (!Number.isInteger(suffixLen) || suffixLen <= 0) return { unsatisfiable: true };
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = Number(startStr);
    end = endStr ? Number(endStr) : totalSize - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= totalSize || end < start) {
      return { unsatisfiable: true };
    }
    if (end >= totalSize) end = totalSize - 1;
  }

  return { start, end };
}

const activeSourceStreams = new Map(); // resolvedBookDir -> Set<{ close: () => Promise<void> }>
const closingBookDirs = new Set();

function trackSourceStream(bookDir, stream, res) {
  const key = path.resolve(bookDir);
  let set = activeSourceStreams.get(key);
  if (!set) {
    set = new Set();
    activeSourceStreams.set(key, set);
  }
  const entry = {
    close() {
      return new Promise((resolve) => {
        if (stream.closed || stream.destroyed) {
          if (!res.destroyed && !res.writableEnded) res.destroy();
          resolve();
          return;
        }
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 500);
        if (typeof timer.unref === 'function') timer.unref();
        stream.once('close', done);
        stream.destroy();
        if (!res.destroyed && !res.writableEnded) res.destroy();
      });
    },
  };
  set.add(entry);
  return () => {
    const cur = activeSourceStreams.get(key);
    if (!cur) return;
    cur.delete(entry);
    if (cur.size === 0) activeSourceStreams.delete(key);
  };
}

/**
 * Destroy any open `/api/works/:id/source` read streams for `bookDir` and wait for their
 * underlying file handles to close so Windows can rename/trash the book directory without EPERM.
 * Returns a release callback to clear the temporary closing guard after the move finishes.
 */
export async function closeWorkSourceStreams(archiveDir, workId) {
  const key = path.resolve(safeResolve(archiveDir, 'books', workId));
  closingBookDirs.add(key);
  const set = activeSourceStreams.get(key);
  if (set && set.size > 0) {
    await Promise.allSettled([...set].map((e) => e.close()));
  }
  return () => {
    closingBookDirs.delete(key);
  };
}

function streamFileToResponse(res, filePath, options, bookDir) {
  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, options);
    const untrack = bookDir ? trackSourceStream(bookDir, stream, res) : () => {};
    const cleanup = () => {
      untrack();
      stream.off('error', onError);
      stream.off('close', onStreamClose);
      res.off('close', onClose);
      res.off('finish', onFinish);
    };
    const onError = (err) => {
      cleanup();
      if (!res.headersSent) {
        reject(err);
      } else {
        res.destroy(err);
        resolve();
      }
    };
    const onStreamClose = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      if (!stream.destroyed) stream.destroy();
      resolve();
    };
    const onFinish = () => {
      cleanup();
      resolve();
    };
    stream.once('error', onError);
    stream.once('close', onStreamClose);
    res.once('close', onClose);
    res.once('finish', onFinish);
    stream.pipe(res);
  });
}

export const routes = [
  {
    method: ['GET', 'HEAD'],
    path: '/api/works/:id/source',
    paramLabels: { id: 'work id' },
    async handler(req, res, { archiveDir, params, method, httpError }) {
      const bookDir = safeResolve(archiveDir, 'books', params.id);
      if (closingBookDirs.has(path.resolve(bookDir))) {
        throw httpError(404, 'Source file not found.');
      }
      const found = await findSourceFile(bookDir);
      if (!found) {
        throw httpError(404, 'Source file not found.');
      }

      const { filePath, stat, ext } = found;
      const totalSize = stat.size;
      const mime = SOURCE_MIME[ext] || 'application/octet-stream';
      const baseHeaders = {
        'Content-Type': mime,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      };

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const parsed = parseSingleByteRange(rangeHeader, totalSize);
        if (parsed && (parsed.invalid || parsed.unsatisfiable)) {
          res.writeHead(416, {
            'Content-Range': `bytes */${totalSize}`,
            'Accept-Ranges': 'bytes',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end();
          return;
        }
        const { start, end } = parsed;
        const length = end - start + 1;
        res.writeHead(206, {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Content-Length': String(length),
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        await streamFileToResponse(res, filePath, { start, end }, bookDir);
        return;
      }

      res.writeHead(200, {
        ...baseHeaders,
        'Content-Length': String(totalSize),
      });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      await streamFileToResponse(res, filePath, {}, bookDir);
    },
  },
];
