/**
 * Plain-file user-authored templates (`<archive>/templates/`) for a note, a day, a book, or a chapter.
 * Every template is a readable Markdown file on disk; writes are atomic, deletes move to trash,
 * and token expansion is single-pass plain string substitution (unknown `{{tokens}}` stay verbatim).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import {
  areSameFile,
  atomicWriteFile,
  atomicWriteJson,
  contentRevision,
  copyToTrash,
  ensureDir,
  readJsonIfExists,
  renameWithRetry,
  safeResolve,
} from '../fs-atomic.mjs';
import { parseConflictFilename } from '../sync/names.mjs';
import { openingOf } from './opening.mjs';
import { evaluateAgentAccess, isNoteAllowedForAgents, readPrivacyDoc } from './privacy.mjs';
import { getExclusions, loadArchiveExclusionMap, matchExclusion } from '../memory/privacy.mjs';
import { settingsPending } from '../sync/archive-meta.mjs';
import { cannotBeHere } from './same-name.mjs';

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

// The front-matter lines that belong to a template rather than to the page: `for: <kind>`
// (only for flat files directly in `templates/`), `default: true` (or hand-written `yes`/`1`),
// and `agents: off` (a template made from a private note so notes started from it begin closed).
// A page's own `default: false`/`no`/`0` or `for: <kind>` inside a kind folder is left untouched.
const FOR_LINE_RE = /^for[ \t]*:[ \t]*["']?(?:note|day|book|chapter)["']?[ \t]*$/i;
const DEFAULT_TRUE_RE = /^default[ \t]*:[ \t]*["']?(?:true|yes|1)["']?[ \t]*$/i;
const CLOSED_TRUE_RE = /^agents[ \t]*:[ \t]*["']?(?:off|closed|false|no|0)["']?[ \t]*$/i;

/**
 * The front matter a text opens with, or null. A page may open with a rule and have another further
 * down: that is front matter only when what lies between reads as properties.
 */
function frontMatter(text) {
  const m = /^(---[ \t]*\r?\n)([\s\S]*?)(\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$))/.exec(text);
  if (!m) return null;
  const lines = m[2].split(/\r?\n/);
  const property = /^[^\s:#-][^:]*:([ \t]|$)/;
  return lines.some(l => property.test(l)) && lines.every(l => !l.trim() || property.test(l) || /^([ \t]|- |#)/.test(l)) ? m : null;
}

/** Properties that say which page this is, when it was made and where it came from. */
const OF_ONE_PAGE = new Set([
  'id', 'uid', 'uuid', 'title', 'created', 'updated', 'modified', 'date', 'lastmod', 'date-created', 'date-modified',
  'source', 'origin', 'imported', 'aliases', 'alias', 'permalink',
]);
const eolOf = text => (text.includes('\r\n') && !/(^|[^\r])\n/.test(text) ? '\r\n' : '\n');

/** A template as the page a person writes: without its own control lines (`for:` on flat files, `default: true`, `agents: off`). */
function withoutControlLines(text, { stripFor = true } = {}) {
  const m = frontMatter(text);
  if (!m) return text;
  const lines = m[2].split(/\r?\n/);
  const kept = lines.filter(l => !(stripFor && FOR_LINE_RE.test(l)) && !DEFAULT_TRUE_RE.test(l) && !CLOSED_TRUE_RE.test(l));
  // Nothing of the template's own there: leave the text alone. A page may open with a heading
  // between two rules, which looks like front matter and is not.
  if (kept.length === lines.length) return text;
  const rest = text.slice(m[0].length);
  return kept.some(l => l.trim()) ? m[1] + kept.join(eolOf(text)) + m[3] + rest : rest.replace(/^\r?\n/, '');
}

/**
 * A page as it is copied into a template: every word, but not what names that one page (its id, dates,
 * where it came from) and not the `^block` marks links point at. A property holding a `{{token}}` is kept.
 */
export function asTemplateText(content) {
  const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
  let text = content.slice(bom.length);
  const eol = eolOf(text);
  let front = '';
  const m = frontMatter(text);
  if (m) {
    const properties = [];
    for (const line of m[2].split(/\r?\n/)) {
      const key = /^([A-Za-z0-9_-]+)[ \t]*:/.exec(line);
      if (key || !properties.length || !/^([ \t]|- )/.test(line)) properties.push({ key: key && key[1].toLowerCase(), lines: [line] });
      else properties.at(-1).lines.push(line);
    }
    const kept = properties.filter(p => !OF_ONE_PAGE.has(p.key) || p.lines.some(l => l.includes('{{')));
    text = text.slice(m[0].length);
    if (kept.length === properties.length) front = m[0];
    else if (kept.some(p => p.lines.some(l => l.trim()))) front = m[1] + kept.flatMap(p => p.lines).join(eol) + m[3];
    else text = text.replace(/^\r?\n/, '');
  }
  let fence = null;
  const lines = [];
  for (const line of text.split(/(?<=\n)/)) {
    const mark = /^[ \t]*(`{3,}|~{3,})/.exec(line);
    if (mark && (!fence || mark[1].startsWith(fence))) fence = fence ? null : mark[1];
    if (fence || mark) lines.push(line);
    else if (!/^[ \t]*\^[A-Za-z0-9_-]+[ \t]*\r?\n?$/.test(line)) lines.push(line.replace(/[ \t]+\^[A-Za-z0-9_-]+[ \t]*(?=\r?\n?$)/, ''));
  }
  return bom + front + lines.join('');
}

const writeQueues = new Map();

/** One template write at a time per archive, so a check and the write after it cannot interleave. */
export function withTemplateLock(archiveDir, fn) {
  const key = path.resolve(archiveDir);
  const run = (writeQueues.get(key) || Promise.resolve()).then(fn);
  writeQueues.set(key, run.catch(() => {}));
  return run;
}

function httpError(status, message, extra = {}) {
  const err = new Error(message);
  err.statusCode = status;
  Object.assign(err, extra);
  return err;
}

export function templatesRoot(archiveDir) {
  return safeResolve(archiveDir, 'templates');
}

function normalizeRelTemplatePath(raw) {
  const s = String(raw || '').trim().replace(/^\/+/, '');
  if (!s) throw httpError(400, 'Template path is required.');
  if (s.includes('\\') || /[\x00-\x1f\x7f]/.test(s)) {
    throw httpError(400, 'Invalid template path.');
  }
  const parts = s.split('/');
  if (parts.length > 2) throw httpError(400, 'Template path may be at most one folder deep.');
  for (const seg of parts) {
    if (!seg || seg === '.' || seg === '..' || seg.startsWith('.') || cannotBeHere(seg)) {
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
  // Whole characters only, and short enough in bytes for every file system, also with a trash stamp before it.
  const some = Array.from(clean).slice(0, 100);
  while (Buffer.byteLength(some.join('')) > 180) some.pop();
  return some.join('').replace(/[. ]+$/, '');
}

/** A name for the file of a template, from one that was given elsewhere. */
export function templateFileName(name) {
  try {
    return sanitizeTemplateFileName(name);
  } catch {
    return 'Template';
  }
}

function normalizeKind(kind, fallback = 'note') {
  if (kind === undefined || kind === null || kind === '') return fallback;
  const k = String(kind).trim().toLowerCase();
  if (!KIND_SET.has(k)) {
    throw httpError(400, `Template kind must be one of: ${TEMPLATE_KINDS.join(', ')}.`);
  }
  return k;
}

/**
 * The file name is the template's name and its folder is its kind. `for:` gives the kind only to a
 * file lying directly in `templates/`.
 */
function parseTemplateMeta(rawContent, relPath) {
  const text = rawContent.startsWith('\uFEFF') ? rawContent.slice(1) : rawContent;
  const folder = relPath.includes('/') ? relPath.split('/')[0].toLowerCase() : null;
  const fromFolder = folder && KIND_SET.has(folder) ? folder : null;
  let kind = fromFolder || 'note';
  let isDefault = false;
  let startClosed = false;

  const fmMatch = frontMatter(text);
  if (fmMatch) {
    for (const line of fmMatch[2].split(/\r?\n/)) {
      const m = /^([A-Za-z0-9_-]+)[ \t]*:[ \t]*(.*)$/.exec(line);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].trim().replace(/^["']|["']$/g, '').trim();
      if (key === 'for' && !fromFolder && KIND_SET.has(val.toLowerCase())) {
        kind = val.toLowerCase();
      } else if (key === 'default' && DEFAULT_TRUE_RE.test(line)) {
        isDefault = true;
      } else if (key === 'agents' && CLOSED_TRUE_RE.test(line)) {
        startClosed = true;
      }
    }
  }
  const stem = path.posix.basename(relPath).replace(/\.md$/i, '');
  return { kind, isDefault, startClosed, name: stem };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function parseCalendarIsoDate(dateInput) {
  if (typeof dateInput !== 'string') {
    throw httpError(400, 'Date must be a valid YYYY-MM-DD date.');
  }
  const trimmed = dateInput.trim();
  if (!trimmed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw httpError(400, 'Date must be a valid YYYY-MM-DD date.');
  }
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw httpError(400, 'Date must be a valid YYYY-MM-DD date.');
  }
  return { year: y, month: m, day: d, weekdayIdx: dt.getUTCDay() };
}

function resolveDateParts(dateInput, now = new Date()) {
  const parsed = dateInput !== undefined && dateInput !== null ? parseCalendarIsoDate(dateInput) : null;
  let year, month, day, weekdayIdx;
  if (parsed) {
    ({ year, month, day, weekdayIdx } = parsed);
  } else {
    year = now.getFullYear();
    month = now.getMonth() + 1;
    day = now.getDate();
    weekdayIdx = now.getDay();
  }
  const yearStr = String(year).padStart(4, '0');
  return {
    year,
    yearStr,
    month,
    day,
    weekdayIdx,
    hours: now.getHours(),
    minutes: now.getMinutes(),
    iso: `${yearStr}-${pad2(month)}-${pad2(day)}`,
  };
}

/** The same moment so many days, weeks, months or years from there. The 31st of a shorter month is its last day. */
function daysFrom(parts, by, unit) {
  const at = new Date(0), months = unit === 'M' ? by : /y/i.test(unit) ? by * 12 : 0, days = months ? 0 : by * (/w/i.test(unit) ? 7 : /d/i.test(unit) ? 1 : 0);
  at.setUTCFullYear(parts.year, parts.month - 1 + months, 1);
  const last = new Date(at); last.setUTCMonth(last.getUTCMonth() + 1, 0);
  at.setUTCDate(Math.min(parts.day, last.getUTCDate()) + days);
  const year = at.getUTCFullYear(), month = at.getUTCMonth() + 1, day = at.getUTCDate(), yearStr = String(year).padStart(4, '0');
  return { ...parts, year, yearStr, month, day, weekdayIdx: at.getUTCDay(), iso: `${yearStr}-${pad2(month)}-${pad2(day)}` };
}

const ordinal = n => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

function formatDatePattern(pattern, parts) {
  const tokens = {
    YYYY: parts.yearStr,
    YY: parts.yearStr.slice(-2),
    MMMM: MONTHS_LONG[parts.month - 1],
    MMM: MONTHS_SHORT[parts.month - 1],
    MM: pad2(parts.month),
    M: String(parts.month),
    DD: pad2(parts.day),
    D: String(parts.day),
    Do: ordinal(parts.day),
    dddd: DAYS_LONG[parts.weekdayIdx],
    ddd: DAYS_SHORT[parts.weekdayIdx],
    HH: pad2(parts.hours),
    mm: pad2(parts.minutes),
  };
  // Words in [square brackets] are written as they are.
  return pattern.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|Do|D|dddd|ddd|HH|mm/g, (tok, said) => said ?? tokens[tok] ?? tok);
}

/** `{{time:h:mm A}}`, written as in Obsidian. */
function formatTimePattern(pattern, parts, seconds) {
  const h = parts.hours % 12 || 12, noon = parts.hours < 12 ? 'AM' : 'PM';
  const tokens = { HH: pad2(parts.hours), H: String(parts.hours), hh: pad2(h), h: String(h), mm: pad2(parts.minutes), m: String(parts.minutes), ss: pad2(seconds), s: String(seconds), A: noon, a: noon.toLowerCase() };
  return pattern.replace(/\[([^\]]*)\]|HH|H|hh|h|mm|m|ss|s|A|a/g, (tok, said) => said ?? tokens[tok]);
}

/**
 * Strips the template-only front matter lines (`for` on flat files, `default: true`) while keeping all other user
 * front-matter properties intact, then performs single-pass token substitution and locates optional `{{cursor}}`.
 */
export function renderTemplateText(rawContent, vars = {}, { now = new Date(), stripFor = true } = {}) {
  let body = rawContent.startsWith('\uFEFF') ? rawContent.slice(1) : rawContent;

  body = withoutControlLines(body, { stripFor });

  const parts = resolveDateParts(vars.date, now);
  const map = {
    date: parts.iso,
    time: `${pad2(parts.hours)}:${pad2(parts.minutes)}`,
    year: parts.yearStr,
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
    // The days around it, as the daily notes of Obsidian name them: {{yesterday}}, {{date-1d:YYYY-MM-DD}}.
    const other = low === 'yesterday' ? { by: -1, unit: 'd' } : low === 'tomorrow' ? { by: 1, unit: 'd' } : null;
    const from = /^date[ \t]*([+-][ \t]*\d{1,5})[ \t]*([dwMyY])[ \t]*(?::(.*))?$/i.exec(rawKey);
    if (other || (from && from[2] !== 'm')) {
      const { by, unit } = other || { by: Number(from[1].replace(/\s/g, '')), unit: from[2] };
      const there = daysFrom(parts, by, unit);
      out += from?.[3]?.trim() ? formatDatePattern(from[3].trim(), there) : there.iso;
      continue;
    }
    if (low.startsWith('date:')) {
      const fmt = rawKey.slice(5).trim();
      out += fmt ? formatDatePattern(fmt, parts) : parts.iso;
      continue;
    }
    if (low.startsWith('time:')) {
      out += formatTimePattern(rawKey.slice(5).trim(), parts, now.getSeconds()) || map.time;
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
  const isFlat = !relPath.includes('/');
  return {
    id: relPath,
    path: relPath,
    name: meta.name,
    kind: meta.kind,
    isDefault: meta.isDefault,
    startClosed: meta.startClosed,
    content,
    page: withoutControlLines(content.replace(/^\uFEFF/, ''), { stripFor: isFlat }),
    mtimeMs: Math.round(stat.mtimeMs),
    rev,
  };
}

const OBSIDIAN_MANIFEST_REL = ['imports', 'obsidian.json'];

/** Template paths imported from Obsidian whose `default: true` was never chosen by the person here. */
async function importedUnchosenTemplates(archiveDir) {
  const manifest = await readJsonIfExists(safeResolve(archiveDir, ...OBSIDIAN_MANIFEST_REL), null).catch(() => null);
  const out = new Set();
  if (!manifest || !manifest.vaults || typeof manifest.vaults !== 'object') return out;
  const addRel = p => {
    const rel = String(p || '').replace(/\\/g, '/').replace(/^templates\//i, '');
    if (rel) out.add(rel.toLowerCase());
  };
  for (const vault of Object.values(manifest.vaults)) {
    const files = vault?.files;
    if (!files || typeof files !== 'object') continue;
    for (const rec of Object.values(files)) {
      if (!rec || rec.action !== 'templates') continue;
      if (!rec.chosenDefault && rec.destRelPath && rec.destSha256) addRel(rec.destRelPath);
      const chosenCopies = new Set((rec.chosenConflictDefaults || []).map(x => String(x || '').toLowerCase()));
      if (rec.lastConflictCopy && !chosenCopies.has(String(rec.lastConflictCopy).toLowerCase())) addRel(rec.lastConflictCopy);
      for (const copy of rec.conflictCopies || []) {
        if (copy && !chosenCopies.has(String(copy).toLowerCase())) addRel(copy);
      }
    }
  }
  return out;
}

/** Updates the Obsidian import record when the person chooses an imported template as default, renames, or restores it. */
async function updateImportedTemplateRecord(archiveDir, fromRelPath, { chosenDefault = false, renamedTo = null, addCopy = null } = {}) {
  const filePath = safeResolve(archiveDir, ...OBSIDIAN_MANIFEST_REL);
  const manifest = await readJsonIfExists(filePath, null).catch(() => null);
  if (!manifest || !manifest.vaults || typeof manifest.vaults !== 'object') return;
  const fromFull = ('templates/' + fromRelPath).toLowerCase();
  const toFull = renamedTo ? 'templates/' + renamedTo : null;
  const copyFull = addCopy ? 'templates/' + addCopy : null;
  let dirty = false;
  for (const vault of Object.values(manifest.vaults)) {
    const files = vault?.files;
    if (!files || typeof files !== 'object') continue;
    for (const rec of Object.values(files)) {
      if (!rec || rec.action !== 'templates') continue;
      if (rec.destRelPath && rec.destRelPath.toLowerCase() === fromFull) {
        if (chosenDefault && !rec.chosenDefault) { rec.chosenDefault = true; dirty = true; }
        if (toFull && rec.destRelPath !== toFull) { rec.destRelPath = toFull; dirty = true; }
        if (copyFull) {
          rec.conflictCopies = [...new Set([...(rec.conflictCopies || []), copyFull])];
          dirty = true;
        }
      }
      const matchCopy = p => p && p.toLowerCase() === fromFull;
      if (matchCopy(rec.lastConflictCopy) || (rec.conflictCopies || []).some(matchCopy)) {
        if (chosenDefault) {
          rec.chosenConflictDefaults = [...new Set([...(rec.chosenConflictDefaults || []), toFull || 'templates/' + fromRelPath])];
          dirty = true;
        }
        if (toFull) {
          if (matchCopy(rec.lastConflictCopy)) { rec.lastConflictCopy = toFull; dirty = true; }
          if (Array.isArray(rec.conflictCopies)) {
            rec.conflictCopies = rec.conflictCopies.map(p => (matchCopy(p) ? toFull : p));
            dirty = true;
          }
        }
        if (copyFull) {
          rec.conflictCopies = [...new Set([...(rec.conflictCopies || []), copyFull])];
          dirty = true;
        }
      }
    }
  }
  if (dirty) await atomicWriteJson(filePath, manifest);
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
  // A copy a sync left behind, or a template brought in from Obsidian that the person has not chosen, starts nothing on its own.
  const importedUnchosen = await importedUnchosenTemplates(archiveDir);
  const names = items.map(t => path.posix.basename(t.path));
  for (const t of items) {
    if (t.isDefault && (parseConflictFilename(t.path, names) || importedUnchosen.has(t.path.toLowerCase()))) t.isDefault = false;
  }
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
  const rec = buildTemplateRecord(relPath, rawBuf.toString('utf8'), stat, contentRevision(rawBuf));
  if (rec.isDefault && (await importedUnchosenTemplates(archiveDir)).has(rec.path.toLowerCase())) rec.isDefault = false;
  return rec;
}

export function setDefaultFrontMatter(content, isDefault, { flat = false } = {}) {
  const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = content.slice(bom.length);
  const eol = eolOf(text);
  const fmMatch = frontMatter(text);
  if (fmMatch) {
    const before = fmMatch[2].split(/\r?\n/);
    const lines = before.filter(l => !DEFAULT_TRUE_RE.test(l));
    const rest = text.slice(fmMatch[0].length);
    if (!isDefault) {
      if (lines.length === before.length) return content;
      if (lines.some(l => l.trim())) {
        return bom + fmMatch[1] + lines.join(eol) + fmMatch[3] + rest;
      }
      return bom + rest.replace(/^\r?\n/, '');
    }
    const hasOtherDefault = lines.some(l => /^default[ \t]*:/i.test(l));
    if (hasOtherDefault) {
      const liftedFor = flat ? lines.filter(l => FOR_LINE_RE.test(l)) : [];
      const pageLines = liftedFor.length ? lines.filter(l => !FOR_LINE_RE.test(l)) : lines;
      const controlLines = [...liftedFor, 'default: true'];
      const cleaned = pageLines.some(l => l.trim())
        ? fmMatch[1] + pageLines.join(eol) + fmMatch[3] + rest
        : rest.replace(/^\r?\n/, '');
      return bom + `---${eol}${controlLines.join(eol)}${eol}---${eol}${eol}${cleaned}`;
    }
    lines.push('default: true');
    return bom + fmMatch[1] + lines.join(eol) + fmMatch[3] + rest;
  }
  if (!isDefault) return content;
  return bom + `---${eol}default: true${eol}---${eol}${eol}${text}`;
}

function applyControlFrontMatter(content, { forKind = null, isDefault = false, startClosed = false } = {}) {
  if (!forKind && !isDefault && !startClosed) return content;
  const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = content.slice(bom.length);
  const eol = eolOf(text);
  const add = [];
  if (forKind) add.push(`for: ${forKind}`);
  if (isDefault) add.push('default: true');
  if (startClosed) add.push('agents: off');
  const fmMatch = frontMatter(text);
  if (fmMatch) {
    const lines = fmMatch[2].split(/\r?\n/);
    const clashesFor = Boolean(forKind) && lines.some(l => /^for[ \t]*:/i.test(l));
    const clashesDefault = Boolean(isDefault) && lines.some(l => /^default[ \t]*:/i.test(l));
    const clashesClosed = Boolean(startClosed) && lines.some(l => /^agents[ \t]*:/i.test(l));
    if (!clashesFor && !clashesDefault && !clashesClosed) {
      const merged = forKind ? [`for: ${forKind}`, ...lines] : [...lines];
      if (isDefault) merged.push('default: true');
      if (startClosed) merged.push('agents: off');
      return bom + fmMatch[1] + merged.join(eol) + fmMatch[3] + text.slice(fmMatch[0].length);
    }
  }
  return bom + `---${eol}${add.join(eol)}${eol}---${eol}${eol}${text}`;
}

async function clearOtherDefaults(archiveDir, kind, keepRelPath) {
  const { templates } = await listTemplates(archiveDir, { kind });
  const root = templatesRoot(archiveDir);
  for (const t of templates) {
    if (!t.isDefault || t.path === keepRelPath) continue;
    const abs = safeResolve(root, t.path);
    // A file that is not UTF-8 would not survive being written back.
    if (!isUtf8(await fs.readFile(abs))) continue;
    const next = setDefaultFrontMatter(t.content, false, { flat: !t.path.includes('/') });
    if (next !== t.content) {
      await atomicWriteFile(abs, next, 'utf8');
    }
  }
}

/** Creates a new template file atomically under `<archive>/templates/<kind>/<name>.md`. */
export async function createTemplate(archiveDir, input = {}) {
  return withTemplateLock(archiveDir, () => createTemplateUnlocked(archiveDir, input || {}));
}

async function createTemplateUnlocked(
  archiveDir,
  { name, kind = 'note', content = '', isDefault = false, fromPage = false, replace = false, fromNote = null, fromEntry = null, startClosed = false },
) {
  const normKind = normalizeKind(kind, 'note');
  const cleanName = sanitizeTemplateFileName(name);
  if (typeof content !== 'string') throw httpError(400, 'Template content must be a string.');

  const relPath = `${normKind}/${cleanName}.md`;
  const root = templatesRoot(archiveDir);
  const abs = safeResolve(root, relPath);
  await ensureDir(path.dirname(abs));

  let old = null;
  try {
    old = await getTemplate(archiveDir, relPath);
  } catch (err) {
    if (!err || err.statusCode !== 404) throw err;
  }
  if (old && !replace) throw httpError(409, 'A template with that name already exists.');

  // Follow saved rules, and also keep a template closed when the source is held while settings arrive
  // (without writing any lasting rule onto the source or archive).
  let closedSource = false;
  let heldSource = false;
  if (typeof fromNote === 'string' && fromNote.trim()) {
    const savedClosed = !evaluateAgentAccess(await readPrivacyDoc(archiveDir), fromNote.trim()).allowed;
    heldSource = savedClosed ? false : !(await isNoteAllowedForAgents(archiveDir, fromNote.trim()));
    closedSource = savedClosed || heldSource;
  } else if (typeof fromEntry === 'string' && fromEntry.trim()) {
    const rules = await getExclusions(archiveDir).catch(() => null);
    const savedClosed = Boolean(
      rules && matchExclusion(rules, fromEntry.trim(), { kind: 'memory' }, await loadArchiveExclusionMap(archiveDir)),
    );
    heldSource = savedClosed ? false : await settingsPending(archiveDir).catch(() => false);
    closedSource = savedClosed || heldSource;
  } else if (startClosed) {
    closedSource = true;
  }

  if (closedSource && normKind === 'book') {
    throw httpError(400, heldSource ? 'Waiting for settings.' : 'Book notes cannot start closed to agents.');
  }

  // The one it replaces goes to the trash, and hands on "start every … with this".
  const wanted = Boolean(isDefault || old?.isDefault);
  const replaced = old ? (await trashTemplateUnlocked(archiveDir, relPath)).trashedTo : null;
  // A page's own `default: true` must not make its copy the default.
  let body = setDefaultFrontMatter(fromPage ? asTemplateText(content) : content, wanted);
  if (closedSource) body = applyControlFrontMatter(body, { startClosed: true });
  await atomicWriteFile(abs, body, 'utf8');
  if (wanted) {
    await updateImportedTemplateRecord(archiveDir, relPath, { chosenDefault: true });
    await clearOtherDefaults(archiveDir, normKind, relPath);
  }
  return { ...(await getTemplate(archiveDir, relPath)), ...(replaced ? { replaced } : {}) };
}

/** Saves an existing template atomically, verifying `expectedRev` / `expectedMtimeMs` when supplied. */
export async function saveTemplate(archiveDir, id, input = {}) {
  return withTemplateLock(archiveDir, () => saveTemplateUnlocked(archiveDir, id, input || {}));
}

async function saveTemplateUnlocked(
  archiveDir,
  id,
  { content, page, name, isDefault, expectedRev = null, expectedMtimeMs = null },
) {
  for (const given of [content, page, name]) {
    if (given !== undefined && typeof given !== 'string') throw httpError(400, 'Template content must be a string.');
  }
  let relPath = normalizeRelTemplatePath(id);
  const origRelPath = relPath;
  let abs = safeResolve(templatesRoot(archiveDir), relPath);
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
  const changed = () =>
    httpError(409, 'Template changed elsewhere.', { conflict: true, currentRev: curRev, currentContent: curBuf.toString('utf8') });
  if (expectedRev !== null && expectedRev !== undefined && expectedRev !== curRev) throw changed();
  if (
    expectedMtimeMs !== null &&
    expectedMtimeMs !== undefined &&
    Math.abs(Math.round(curStat.mtimeMs) - Math.round(Number(expectedMtimeMs))) > 2
  ) {
    throw changed();
  }

  const writes = content !== undefined || page !== undefined || typeof isDefault === 'boolean';
  // What was read of a file that is not UTF-8 has lost letters: writing it back would lose them for good.
  if (writes && !isUtf8(curBuf)) {
    throw httpError(422, 'This template is not UTF-8 text, so it was left as it is.');
  }
  const was = curBuf.toString('utf8');
  const importedUnchosen = await importedUnchosenTemplates(archiveDir);
  const wasUnchosen = importedUnchosen.has(relPath.toLowerCase());
  let next = content !== undefined ? content : was;
  if (content === undefined && page !== undefined) {
    // The page as written, under the lines that were the template's own.
    const meta = parseTemplateMeta(was, relPath);
    const wantDefault = typeof isDefault === 'boolean' ? isDefault : (meta.isDefault && !wasUnchosen);
    const forKind = !relPath.includes('/') && meta.kind !== 'note' ? meta.kind : null;
    next = applyControlFrontMatter(page, { forKind, isDefault: wantDefault, startClosed: meta.startClosed });
  } else if (typeof isDefault === 'boolean') {
    next = setDefaultFrontMatter(next, isDefault, { flat: !relPath.includes('/') });
  }

  if (name !== undefined) {
    const to = [...relPath.split('/').slice(0, -1), `${sanitizeTemplateFileName(name)}.md`].join('/');
    if (to !== relPath) {
      const toAbs = safeResolve(templatesRoot(archiveDir), to);
      const taken = await fs.stat(toAbs).then(() => true, () => false);
      if (taken && !(await areSameFile(abs, toAbs))) throw httpError(409, 'A template with that name already exists.');
      await renameWithRetry(abs, toAbs);
      abs = toAbs;
      relPath = to;
    }
  }
  if (writes) {
    // Writing over words nobody said they had read: what stood there is kept in the trash.
    const seen = (expectedRev ?? null) !== null || (expectedMtimeMs ?? null) !== null;
    if (!seen && next !== was) await copyToTrash(archiveDir, abs);
    await atomicWriteFile(abs, next, 'utf8');
  }
  if (isDefault === true || relPath !== origRelPath) {
    await updateImportedTemplateRecord(archiveDir, origRelPath, {
      chosenDefault: isDefault === true,
      renamedTo: relPath !== origRelPath ? relPath : null,
    });
  }
  const updated = await getTemplate(archiveDir, relPath);
  if (updated.isDefault) await clearOtherDefaults(archiveDir, updated.kind, relPath);
  return updated;
}

/** Moves a template into `<archive>/trash/templates/` instead of deleting it permanently. */
export async function trashTemplate(archiveDir, id) {
  return withTemplateLock(archiveDir, () => trashTemplateUnlocked(archiveDir, id));
}

async function trashTemplateUnlocked(archiveDir, id) {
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
  const trashId = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${relPath.replace('/', '__')}`;
  const destAbs = safeResolve(trashDir, trashId);
  await renameWithRetry(abs, destAbs);
  return { ok: true, id: relPath, trashedTo: `trash/templates/${trashId}` };
}

const TRASHED_RE = /^(\d{10,})-[0-9a-f]{8}-(?:(note|day|book|chapter)__)?([^\\/]+\.md)$/i;

/** What is in `trash/templates/`, the last thrown away first. */
export async function listTrashedTemplates(archiveDir) {
  const dir = safeResolve(archiveDir, 'trash', 'templates');
  const items = [];
  for (const file of await fs.readdir(dir).catch(err => (err.code === 'ENOENT' ? [] : Promise.reject(err)))) {
    const m = TRASHED_RE.exec(file);
    if (!m) continue;
    items.push({ id: file, name: m[3].replace(/\.md$/i, ''), kind: (m[2] || 'note').toLowerCase(), trashedAt: Number(m[1]), opening: (await openingOf(path.join(dir, file), archiveDir)).opening });
  }
  return { items: items.sort((a, b) => b.trashedAt - a.trashedAt) };
}

/** Puts a trashed template back where it was. When another has its name now, it stands beside that one ("Walk 2"). */
export async function restoreTemplate(archiveDir, id) {
  return withTemplateLock(archiveDir, async () => {
    const file = String(id || '').replace(/^trash\/templates\//, '');
    const m = TRASHED_RE.exec(file);
    if (!m) throw httpError(400, 'Invalid trash id.');
    let relPath = normalizeRelTemplatePath(m[2] ? `${m[2]}/${m[3]}` : m[3]);
    const origRelPath = relPath;
    const from = safeResolve(archiveDir, 'trash', 'templates', file), isThere = p => fs.stat(p).then(() => true, () => false);
    let to = safeResolve(templatesRoot(archiveDir), relPath);
    if (!(await isThere(from))) throw httpError(404, 'Template not found.');
    const wasUnchosen = (await importedUnchosenTemplates(archiveDir)).has(origRelPath.toLowerCase());
    const taken = await isThere(to);
    if (taken) {
      const name = m[3].replace(/\.md$/i, ''), flat = !relPath.includes('/');
      const [a, b] = [await fs.readFile(from), await fs.readFile(to)], words = x => setDefaultFrontMatter(x.toString('utf8'), false, { flat });
      if (a.equals(b) || (isUtf8(a) && isUtf8(b) && words(a) === words(b))) throw httpError(409, `“${name}” is there already, word for word.`);
      for (let n = 2; await isThere(to); n++) {
        relPath = normalizeRelTemplatePath(`${m[2] ? m[2] + '/' : ''}${name} ${n}.md`);
        to = safeResolve(templatesRoot(archiveDir), relPath);
      }
    }
    await ensureDir(path.dirname(to));
    await renameWithRetry(from, to);
    if (wasUnchosen && relPath !== origRelPath) {
      await updateImportedTemplateRecord(archiveDir, origRelPath, { addCopy: relPath });
    }
    const back = await getTemplate(archiveDir, relPath);
    if (!back.isDefault) return back;
    // The one that took its name took "start every … with this" with it, and keeps it.
    const other = taken && (await listTemplates(archiveDir, { kind: back.kind })).templates.some(t => t.isDefault && t.path !== relPath);
    if (!other) await clearOtherDefaults(archiveDir, back.kind, relPath);
    else if (isUtf8(await fs.readFile(to))) await atomicWriteFile(to, setDefaultFrontMatter(back.content, false, { flat: !relPath.includes('/') }), 'utf8');
    return other ? getTemplate(archiveDir, relPath) : back;
  });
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
  const { text, cursorOffset } = renderTemplateText(tpl.content, vars || {}, { now, stripFor: !tpl.path.includes('/') });
  return { template: { id: tpl.id, name: tpl.name, kind: tpl.kind, isDefault: tpl.isDefault, startClosed: tpl.startClosed }, text, cursorOffset };
}
