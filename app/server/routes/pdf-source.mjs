import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { safeResolve, readJsonIfExists } from '../fs-atomic.mjs';

const SOURCE_MIME = {
  '.pdf': 'application/pdf',
  '.epub': 'application/epub+zip',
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

function streamFileToResponse(res, filePath, options) {
  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, options);
    const cleanup = () => {
      stream.off('error', onError);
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
        await streamFileToResponse(res, filePath, { start, end });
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
      await streamFileToResponse(res, filePath, {});
    },
  },
];
