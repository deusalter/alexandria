/**
 * Plain-file user-authored templates (`<archive>/templates/`) for a note, a day, a book, or a chapter.
 * Every template is a readable Markdown file on disk; writes are atomic, deletes move to trash,
 * and token expansion is single-pass plain string substitution (unknown `{{tokens}}` stay verbatim).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  atomicWriteFile,
  contentRevision,
  ensureDir,
  renameWithRetry,
  safeResolve,
} from '../fs-atomic.mjs';

export const TEMPLATE_KINDS = Object.freeze(['note', 'day', 'book', 'chapter']);
const KIND_SET = new Set(TEMPLATE_KINDS);
const RESERVED_WIN_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function httpError(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  Object.assign(err, extra);
  return err;
}

export function templatesRoot(archiveDir) {
  return safeResolve(archiveDir, 'templates');
}

function normalizeRelTemplatePath(raw) {
  const s = String(raw || '').trim().replace(/^\/+/, '');
  if (!s) throw httpError(400, 'Template path is required.');
  if (s.includes('\\') || s.includes(':') || /[\x00-\x1f\x7f]/.test(s)) {
    throw httpError(400, 'Invalid template path.');
  }
  const parts = s.split('/');
  if (parts.length > 2) throw httpError(400, 'Template path may be at most one folder deep.');
  for (const seg of parts) {
    if (!seg || seg === '.' || seg === '..' || seg.startsWith('.') || RESERVED_WIN_RE.test(seg)) {
      throw httpError(400, 'Invalid template path segment.');
    }
  }
  const last = parts[parts.length - 1];
  if (!/\.md$/i.test(last)) throw httpError(400, 'Template file must end in .md.');
  if (parts.length === 2 && !KIND_SET.has(parts[0].toLowerCase())) {
    throw httpError(400, `Template folder must be one of: ${TEMPLATE_KINDS.join(', ')}.`);
  }
  return parts.length === 2 ? `${parts[0].toLowerCase()}/${last}` : last;
}

function sanitizeTemplateFileName(name) {
  const clean = String(name || '')
    .trim()
    .replace(/\.md$/i, '')
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  if (!clean || RESERVED_WIN_RE.test(clean)) {
    throw httpError(400, 'Template name is required and must be a valid filename.');
  }
  return clean.slice(0, 100);
}

function normalizeKind(kind, fallback = 'note') {
  if (kind === undefined || kind === null || kind === '') return fallback;
  const k = String(kind).trim().toLowerCase();
  if (!KIND_SET.has(k)) {
    throw httpError(400, `Template kind must be one of: ${TEMPLATE_KINDS.join(', ')}.`);
  }
  return k;
}

/** Parses minimal template metadata (`for`, `default`, `name`) from leading YAML front matter. */
function parseTemplateMeta(rawContent, relPath) {
  const text = rawContent.startsWith('\uFEFF') ? rawContent.slice(1) : rawContent;
  const folder = relPath.includes('/') ? relPath.split('/')[0].toLowerCase() : null;
  let kind = folder && KIND_SET.has(folder) ? folder : 'note';
  let isDefault = false;
  let explicitName = null;

  const fmMatch = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  if (fmMatch) {
    for (const line of fmMatch[1].split(/\r?\n/)) {
      const m = /^([A-Za-z0-9_-]+)[ \t]*:[ \t]*(.*)$/.exec(line);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].trim().replace(/^["']|["']$/g, '').trim();
      if ((key === 'for' || key === 'kind') && KIND_SET.has(val.toLowerCase())) {
        kind = val.toLowerCase();
      } else if (key === 'default') {
        isDefault = /^(true|yes|1)$/i.test(val);
      } else if (key === 'template' || key === 'name') {
        if (val) explicitName = val;
      }
    }
  }
  const stem = path.posix.basename(relPath).replace(/\.md$/i, '');
  return { kind, isDefault, name: explicitName || stem };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function resolveDateParts(dateInput, now = new Date()) {
  const iso = typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim()) ? dateInput.trim() : null;
  let year, month, day, weekdayIdx;
  if (iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    year = dt.getFullYear();
    month = dt.getMonth() + 1;
    day = dt.getDate();
    weekdayIdx = dt.getDay();
  } else {
    year = now.getFullYear();
    month = now.getMonth() + 1;
    day = now.getDate();
    weekdayIdx = now.getDay();
  }
  return {
    year,
    month,
    day,
    weekdayIdx,
    hours: now.getHours(),
    minutes: now.getMinutes(),
    iso: `${year}-${pad2(month)}-${pad2(day)}`,
  };
}

function formatDatePattern(pattern, parts) {
  const tokens = {
    YYYY: String(parts.year),
    YY: String(parts.year).slice(-2),
    MMMM: MONTHS_LONG[parts.month - 1],
    MMM: MONTHS_SHORT[parts.month - 1],
    MM: pad2(parts.month),
    M: String(parts.month),
    DD: pad2(parts.day),
    D: String(parts.day),
    dddd: DAYS_LONG[parts.weekdayIdx],
    ddd: DAYS_SHORT[parts.weekdayIdx],
    HH: pad2(parts.hours),
    mm: pad2(parts.minutes),
  };
  return pattern.replace(/YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|mm/g, tok => tokens[tok] ?? tok);
}

/**
 * Strips template-only front matter keys (`for`, `default`) while keeping all other user front-matter
 * properties intact, then performs single-pass token substitution and locates optional `{{cursor}}`.
 */
export function renderTemplateText(rawContent, vars = {}, { now = new Date() } = {}) {
  const hasBom = rawContent.startsWith('\uFEFF');
  let body = hasBom ? rawContent.slice(1) : rawContent;
  const eol = body.includes('\r\n') && !/(^|[^\r])\n/.test(body) ? '\r\n' : '\n';

  // Strip template-control front matter keys (`for`, `default`) only; keep user properties untouched.
  const fmMatch = /^(---[ \t]*\r?\n)([\s\S]*?)(\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$))/.exec(body);
  if (fmMatch) {
    const kept = [];
    for (const line of fmMatch[2].split(/\r?\n/)) {
      const m = /^([A-Za-z0-9_-]+)[ \t]*:/.exec(line);
      if (m && (m[1].toLowerCase() === 'for' || m[1].toLowerCase() === 'default')) continue;
      kept.push(line);
    }
    const rest = body.slice(fmMatch[0].length);
    if (kept.some(l => l.trim() && !l.trim().startsWith('#'))) {
      body = fmMatch[1] + kept.join(eol) + fmMatch[3] + rest;
    } else {
      body = rest.replace(/^\r?\n/, '');
    }
  }

  const parts = resolveDateParts(vars.date, now);
  const map = {
    date: parts.iso,
    time: `${pad2(parts.hours)}:${pad2(parts.minutes)}`,
    year: String(parts.year),
    month: pad2(parts.month),
    monthname: MONTHS_LONG[parts.month - 1],
    day: pad2(parts.day),
    weekday: DAYS_LONG[parts.weekdayIdx],
    title: vars.title != null ? String(vars.title) : '',
    folder: vars.folder != null ? String(vars.folder) : '',
    book: vars.book != null ? String(vars.book) : '',
    author: vars.author != null ? String(vars.author) : '',
    bookyear: vars.bookYear != null ? String(vars.bookYear) : '',
    chapter: vars.chapter != null ? String(vars.chapter) : '',
    manuscript: vars.manuscript != null ? String(vars.manuscript) : '',
  };

  let cursorOffset = null;
  let out = '';
  let lastIndex = 0;
  const re = /\{\{([^{}\r\n]{1,64})\}\}/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    out += body.slice(lastIndex, m.index);
    lastIndex = m.index + m[0].length;
    const rawKey = m[1].trim();
    const low = rawKey.toLowerCase();
    if (low === 'cursor') {
      if (cursorOffset === null) cursorOffset = out.length;
      continue;
    }
    if (low.startsWith('date:')) {
      const fmt = rawKey.slice(5).trim();
      out += fmt ? formatDatePattern(fmt, parts) : parts.iso;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(map, low)) {
      out += map[low];
      continue;
    }
    // Keep unknown placeholders verbatim so nothing the person wrote is lost.
    out += m[0];
  }
  out += body.slice(lastIndex);
  return { text: out, cursorOffset };
}

function buildTemplateRecord(relPath, content, stat, rev) {
  const meta = parseTemplateMeta(content, relPath);
  return {
    id: relPath,
    path: relPath,
    name: meta.name,
    kind: meta.kind,
    isDefault: meta.isDefault,
    content,
    mtimeMs: Math.round(stat.mtimeMs),
    rev,
  };
}

/** Lists all user templates under `<archive>/templates/`, optionally filtered by `kind`. */
export async function listTemplates(archiveDir, { kind = null } = {}) {
  const wantKind = kind ? normalizeKind(kind) : null;
  const root = templatesRoot(archiveDir);
  const items = [];

  async function scan(dirAbs, prefix) {
    let entries;
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true });
    } catch (err) {
      if (err && err.code === 'ENOENT') return;
      throw err;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dirAbs, ent.name);
      if (ent.isDirectory()) {
        if (!prefix && KIND_SET.has(ent.name.toLowerCase())) {
          await scan(full, ent.name.toLowerCase());
        }
        continue;
      }
      if (!ent.isFile() || !/\.md$/i.test(ent.name)) continue;
      const relPath = prefix ? `${prefix}/${ent.name}` : ent.name;
      let rawBuf, stat;
      try {
        [rawBuf, stat] = await Promise.all([fs.readFile(full), fs.stat(full)]);
      } catch (err) {
        if (err && err.code === 'ENOENT') continue;
        throw err;
      }
      const content = rawBuf.toString('utf8');
      const rec = buildTemplateRecord(relPath, content, stat, contentRevision(rawBuf));
      if (!wantKind || rec.kind === wantKind) items.push(rec);
    }
  }

  await scan(root, '');
  items.sort((a, b) => {
    if (a.kind !== b.kind) return TEMPLATE_KINDS.indexOf(a.kind) - TEMPLATE_KINDS.indexOf(b.kind);
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
  return { templates: items, kinds: TEMPLATE_KINDS };
}

/** Reads one template verbatim by relative path id (e.g. `note/Reading.md` or `Daily.md`). */
export async function getTemplate(archiveDir, id) {
  const relPath = normalizeRelTemplatePath(id);
  const abs = safeResolve(templatesRoot(archiveDir), relPath);
  let rawBuf, stat;
  try {
    [rawBuf, stat] = await Promise.all([fs.readFile(abs), fs.stat(abs)]);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) {
      throw httpError(404, 'Template not found.');
    }
    throw err;
  }
  return buildTemplateRecord(relPath, rawBuf.toString('utf8'), stat, contentRevision(rawBuf));
}

function setDefaultFrontMatter(content, isDefault) {
  const text = content.startsWith('\uFEFF') ? content.slice(1) : content;
  const eol = text.includes('\r\n') && !/(^|[^\r])\n/.test(text) ? '\r\n' : '\n';
  const fmMatch = /^(---[ \t]*\r?\n)([\s\S]*?)(\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$))/.exec(text);
  if (fmMatch) {
    const lines = fmMatch[2].split(/\r?\n/).filter(l => !/^default[ \t]*:/i.test(l));
    if (isDefault) lines.push('default: true');
    const rest = text.slice(fmMatch[0].length);
    if (lines.some(l => l.trim())) {
      return (content.startsWith('\uFEFF') ? '\uFEFF' : '') + fmMatch[1] + lines.join(eol) + fmMatch[3] + rest;
    }
    return (content.startsWith('\uFEFF') ? '\uFEFF' : '') + rest;
  }
  if (!isDefault) return content;
  return (content.startsWith('\uFEFF') ? '\uFEFF' : '') + `---${eol}default: true${eol}---${eol}${text}`;
}

async function clearOtherDefaults(archiveDir, kind, keepRelPath) {
  const { templates } = await listTemplates(archiveDir, { kind });
  const root = templatesRoot(archiveDir);
  for (const t of templates) {
    if (!t.isDefault || t.path === keepRelPath) continue;
    const next = setDefaultFrontMatter(t.content, false);
    if (next !== t.content) {
      await atomicWriteFile(safeResolve(root, t.path), next, 'utf8');
    }
  }
}

/** Creates a new template file atomically under `<archive>/templates/<kind>/<name>.md`. */
export async function createTemplate(archiveDir, { name, kind = 'note', content = '', isDefault = false } = {}) {
  const normKind = normalizeKind(kind, 'note');
  const cleanName = sanitizeTemplateFileName(name);
  if (typeof content !== 'string') throw httpError(400, 'Template content must be a string.');

  const relPath = `${normKind}/${cleanName}.md`;
  const root = templatesRoot(archiveDir);
  const abs = safeResolve(root, relPath);
  await ensureDir(path.dirname(abs));

  try {
    await fs.access(abs);
    throw httpError(409, 'A template with that name already exists.');
  } catch (err) {
    if (err && err.status === 409) throw err;
  }

  let body = content;
  if (isDefault) body = setDefaultFrontMatter(body, true);
  await atomicWriteFile(abs, body, 'utf8');
  if (isDefault) await clearOtherDefaults(archiveDir, normKind, relPath);
  return getTemplate(archiveDir, relPath);
}

/** Saves an existing template atomically, verifying `expectedRev` / `expectedMtimeMs` when supplied. */
export async function saveTemplate(
  archiveDir,
  id,
  { content, isDefault, expectedRev = null, expectedMtimeMs = null } = {},
) {
  const relPath = normalizeRelTemplatePath(id);
  const abs = safeResolve(templatesRoot(archiveDir), relPath);
  let curBuf, curStat;
  try {
    [curBuf, curStat] = await Promise.all([fs.readFile(abs), fs.stat(abs)]);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) {
      throw httpError(404, 'Template not found.');
    }
    throw err;
  }
  const curRev = contentRevision(curBuf);
  if (expectedRev !== null && expectedRev !== undefined && expectedRev !== curRev) {
    throw httpError(409, 'Template changed elsewhere.', { conflict: true, currentRev: curRev });
  }
  if (
    expectedMtimeMs !== null &&
    expectedMtimeMs !== undefined &&
    Math.abs(Math.round(curStat.mtimeMs) - Math.round(Number(expectedMtimeMs))) > 2
  ) {
    throw httpError(409, 'Template changed elsewhere.', { conflict: true, currentRev: curRev });
  }

  let next = content !== undefined ? String(content) : curBuf.toString('utf8');
  if (typeof isDefault === 'boolean') {
    next = setDefaultFrontMatter(next, isDefault);
  }
  await atomicWriteFile(abs, next, 'utf8');
  const updated = await getTemplate(archiveDir, relPath);
  if (updated.isDefault) await clearOtherDefaults(archiveDir, updated.kind, relPath);
  return updated;
}

/** Moves a template into `<archive>/trash/templates/` instead of deleting it permanently. */
export async function trashTemplate(archiveDir, id) {
  const relPath = normalizeRelTemplatePath(id);
  const abs = safeResolve(templatesRoot(archiveDir), relPath);
  try {
    await fs.stat(abs);
  } catch (err) {
    if (err && err.code === 'ENOENT') throw httpError(404, 'Template not found.');
    throw err;
  }
  const trashDir = safeResolve(archiveDir, 'trash', 'templates');
  await ensureDir(trashDir);
  const trashId = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${relPath.replace(/\//g, '__')}`;
  const destAbs = safeResolve(trashDir, trashId);
  await renameWithRetry(abs, destAbs);
  return { ok: true, id: relPath, trashedTo: `trash/templates/${trashId}` };
}

/** Renders a saved template (or default for a kind) with variables without modifying any file. */
export async function renderSavedTemplate(archiveDir, { id = null, kind = null, vars = {}, now = new Date() } = {}) {
  let tpl = null;
  if (id) {
    tpl = await getTemplate(archiveDir, id);
  } else if (kind) {
    const { templates } = await listTemplates(archiveDir, { kind });
    tpl = templates.find(t => t.isDefault) || null;
  } else {
    throw httpError(400, 'Provide template id or kind.');
  }
  if (!tpl) return { template: null, text: '', cursorOffset: null };
  const { text, cursorOffset } = renderTemplateText(tpl.content, vars, { now });
  return { template: { id: tpl.id, name: tpl.name, kind: tpl.kind, isDefault: tpl.isDefault }, text, cursorOffset };
}
