import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Resolve a relative path under rootDir and throw if it escapes rootDir.
 */
export function safeResolve(rootDir, ...segments) {
  const base = path.resolve(rootDir);
  const target = path.resolve(base, ...segments);
  const rel = path.relative(base, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    const err = new Error('Path escapes allowed directory.');
    err.statusCode = 403;
    throw err;
  }
  return target;
}

/**
 * Ensure directory exists.
 */
export async function ensureDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

/**
 * Atomic file write: write to temp file in same directory, then rename.
 * Retries rename briefly on Windows EPERM/EACCES transient locks.
 */
export async function atomicWriteFile(filePath, data, encoding = 'utf8') {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpName = `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  try {
    if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
      await fs.writeFile(tmpPath, data);
    } else {
      await fs.writeFile(tmpPath, String(data), encoding);
    }
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await fs.rename(tmpPath, filePath);
        return;
      } catch (err) {
        lastErr = err;
        if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
          await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  } catch (err) {
    try { await fs.unlink(tmpPath); } catch {}
    throw err;
  }
}

export async function atomicWriteJson(filePath, obj) {
  await atomicWriteFile(filePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

export async function readJsonIfExists(filePath, fallback = null) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err && err.code === 'ENOENT') return fallback;
    throw err;
  }
}

export function slugify(input, fallback = 'item') {
  const s = String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return s || fallback;
}

export function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function wordCount(textOrArr) {
  const s = Array.isArray(textOrArr) ? textOrArr.join(' ') : String(textOrArr || '');
  return (s.match(/\S+/g) || []).length;
}
