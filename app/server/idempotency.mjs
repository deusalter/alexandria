import path from 'node:path';

const MAX_KEYS_PER_ARCHIVE = 500;
const archives = new Map();

function archiveKey(archiveDir) {
  const resolved = path.resolve(archiveDir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function bucketFor(archiveDir) {
  const k = archiveKey(archiveDir);
  let m = archives.get(k);
  if (!m) {
    m = new Map();
    archives.set(k, m);
  }
  return m;
}

export function cleanClientKey(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  return s && s.length <= 128 ? s : null;
}

export function lookupClientKey(archiveDir, kind, rawKey) {
  const key = cleanClientKey(rawKey);
  if (!key) return null;
  const b = archives.get(archiveKey(archiveDir));
  return b ? b.get(`${kind}:${key}`) || null : null;
}

export function rememberClientKey(archiveDir, kind, rawKey, record) {
  const key = cleanClientKey(rawKey);
  if (!key) return;
  const b = bucketFor(archiveDir);
  const full = `${kind}:${key}`;
  b.delete(full);
  b.set(full, { ...record });
  while (b.size > MAX_KEYS_PER_ARCHIVE) {
    const oldest = b.keys().next().value;
    if (oldest === undefined) break;
    b.delete(oldest);
  }
}

export function rekeyNotePath(archiveDir, fromRelPath, toRelPath) {
  if (!fromRelPath || !toRelPath || fromRelPath === toRelPath) return;
  const b = archives.get(archiveKey(archiveDir));
  if (!b) return;
  const fromLower = fromRelPath.toLowerCase();
  const prefix = `${fromLower}/`;
  for (const [k, rec] of b.entries()) {
    if ((!k.startsWith('note:') && !k.startsWith('note-save:')) || !rec?.path) continue;
    const curLower = rec.path.toLowerCase();
    if (curLower === fromLower) {
      rec.path = toRelPath;
    } else if (curLower.startsWith(prefix)) {
      rec.path = `${toRelPath}/${rec.path.slice(fromRelPath.length + 1)}`;
    }
  }
}
