import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  safeResolve,
  readJsonIfExists,
  atomicWriteJson,
} from '../fs-atomic.mjs';
import {
  httpError,
  LANG_MAP,
  normalizeLanguage,
  computeFingerprint,
  withWorkLock,
  deterministicShelfStyle,
  extractDominantSpineColor,
} from './common.mjs';
import {
  computeWorkFingerprint,
  computeShortTitle,
  computeAuthorSort,
  setWorkCover,
} from './works.mjs';
import { countNewHighlights } from './highlights.mjs';
import { getImportQueue } from './queue.mjs';

// Format priority (best readable format first)
const FORMAT_PRIORITY = [
  'EPUB',
  'KEPUB',
  'AZW3',
  'MOBI',
  'AZW',
  'PRC',
  'PDF',
  'DOCX',
  'HTML',
  'HTM',
  'XHTML',
  'MD',
  'MARKDOWN',
  'TXT',
];

const FORMAT_RANK = new Map(FORMAT_PRIORITY.map((fmt, idx) => [fmt, idx]));

// Map Calibre's ISO 639-2/3 language codes to ISO 639-1 codes understood by LANG_MAP
export const ISO3_TO_ISO1 = {
  eng: 'en', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', ita: 'it',
  spa: 'es', por: 'pt', lat: 'la', ell: 'el', gre: 'el', grc: 'grc',
  rus: 'ru', nld: 'nl', dut: 'nl', ara: 'ar', heb: 'he', fas: 'fa',
  per: 'fa', urd: 'ur', yid: 'yi', pus: 'ps', snd: 'sd', uig: 'ug',
  syr: 'syr', jpn: 'ja', zho: 'zh', chi: 'zh', kor: 'ko', hin: 'hi',
  san: 'sa', ben: 'bn', tam: 'ta', tur: 'tr', pol: 'pl', ces: 'cs',
  cze: 'cs', swe: 'sv', dan: 'da', nor: 'no', nob: 'nb', nno: 'nn',
  fin: 'fi', hun: 'hu', ron: 'ro', rum: 'ro', ukr: 'uk', bul: 'bg',
  srp: 'sr', hrv: 'hr', vie: 'vi', tha: 'th', ind: 'id', msa: 'ms',
  may: 'ms', swa: 'sw', gle: 'ga', cym: 'cy', wel: 'cy', gla: 'gd',
};

const COVER_CANDIDATES = ['cover.jpg', 'cover.jpeg', 'cover.png', 'cover.webp'];
const COVER_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

// Bounded in-memory cover-path cache per (realFolder, dbMtimeMs, dbSize) so previewing many covers
// during a dry run does not repeatedly copy metadata.db while still verifying paths inside the folder.
const coverIndexCache = new Map(); // folder -> { stamp, expiresAt, map: Map<number, string> }
const COVER_CACHE_TTL_MS = 2 * 60 * 1000;
const COVER_CACHE_MAX_FOLDERS = 8;

async function getDbStamp(dbPath) {
  const st = await fs.stat(dbPath);
  return `${st.size}:${Math.round(st.mtimeMs)}`;
}

function storeCoverCache(folder, stamp, map) {
  if (coverIndexCache.size >= COVER_CACHE_MAX_FOLDERS && !coverIndexCache.has(folder)) {
    coverIndexCache.delete(coverIndexCache.keys().next().value);
  }
  coverIndexCache.set(folder, { stamp, expiresAt: Date.now() + COVER_CACHE_TTL_MS, map });
}

function mapCalibreLanguage(rawCode) {
  const clean = String(rawCode || '').trim().toLowerCase();
  if (!clean) return 'English';
  const base = clean.split(/[-_]/)[0];
  const mapped = ISO3_TO_ISO1[base] || base;
  return LANG_MAP[mapped] || normalizeLanguage(clean);
}

function parseCalibreYear(pubdate) {
  const s = String(pubdate || '').trim();
  if (!s) return null;
  const m = /^(-?\d{4})/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  // Calibre uses 0101-01-01 as its "unset" publication date sentinel
  if (!Number.isInteger(y) || y === 101 || y < -10000 || y > 2100) return null;
  return y;
}

const NAMED_HTML_ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  mdash: '\u2014', ndash: '\u2013', hellip: '\u2026',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201C', rdquo: '\u201D',
  laquo: '\u00AB', raquo: '\u00BB', sbquo: '\u201A', bdquo: '\u201E',
  bull: '\u2022', middot: '\u00B7', times: '\u00D7', divide: '\u00F7',
  copy: '\u00A9', reg: '\u00AE', trade: '\u2122', deg: '\u00B0',
  plusmn: '\u00B1', sect: '\u00A7', para: '\u00B6', dagger: '\u2020', Dagger: '\u2021',
  euro: '\u20AC', pound: '\u00A3', yen: '\u00A5', cent: '\u00A2',
  frac12: '\u00BD', frac14: '\u00BC', frac34: '\u00BE',
  aacute: '\u00E1', agrave: '\u00E0', acirc: '\u00E2', auml: '\u00E4', atilde: '\u00E3', aring: '\u00E5', aelig: '\u00E6',
  eacute: '\u00E9', egrave: '\u00E8', ecirc: '\u00EA', euml: '\u00EB',
  iacute: '\u00ED', igrave: '\u00EC', icirc: '\u00EE', iuml: '\u00EF',
  oacute: '\u00F3', ograve: '\u00F2', ocirc: '\u00F4', ouml: '\u00F6', otilde: '\u00F5', oslash: '\u00F8', oelig: '\u0153',
  uacute: '\u00FA', ugrave: '\u00F9', ucirc: '\u00FB', uuml: '\u00FC',
  ntilde: '\u00F1', ccedil: '\u00E7', szlig: '\u00DF', yacute: '\u00FD', yuml: '\u00FF', eth: '\u00F0', thorn: '\u00FE',
  Aacute: '\u00C1', Agrave: '\u00C0', Acirc: '\u00C2', Auml: '\u00C4', Atilde: '\u00C3', Aring: '\u00C5', AElig: '\u00C6',
  Eacute: '\u00C9', Egrave: '\u00C8', Ecirc: '\u00CA', Euml: '\u00CB',
  Iacute: '\u00CD', Igrave: '\u00CC', Icirc: '\u00CE', Iuml: '\u00CF',
  Oacute: '\u00D3', Ograve: '\u00D2', Ocirc: '\u00D4', Ouml: '\u00D6', Otilde: '\u00D5', Oslash: '\u00D8', OElig: '\u0152',
  Uacute: '\u00DA', Ugrave: '\u00D9', Ucirc: '\u00DB', Uuml: '\u00DC',
  Ntilde: '\u00D1', Ccedil: '\u00C7', Yacute: '\u00DD', Yuml: '\u0178', ETH: '\u00D0', THORN: '\u00DE',
};
const CASE_INSENSITIVE_ENTITIES = new Set(['nbsp', 'amp', 'lt', 'gt', 'quot', 'apos']);

function stripHtmlToPlain(html) {
  const s = String(html || '');
  if (!s.trim()) return '';
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z][a-zA-Z0-9]+);/g, (m, name) => {
      if (Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, name)) {
        return NAMED_HTML_ENTITIES[name];
      }
      const low = name.toLowerCase();
      if (CASE_INSENSITIVE_ENTITIES.has(low)) {
        return NAMED_HTML_ENTITIES[low];
      }
      return m;
    })
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isInsideRealRoot(realRoot, realTarget) {
  const rel = path.relative(realRoot, realTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function resolveInsideCalibre(calibreRealRoot, ...segments) {
  for (const seg of segments) {
    if (typeof seg !== 'string' || !seg || seg.includes('\0')) return null;
  }
  const candidate = path.resolve(calibreRealRoot, ...segments);
  const rel = path.relative(calibreRealRoot, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  try {
    const real = await fs.realpath(candidate);
    if (!isInsideRealRoot(calibreRealRoot, real)) return null;
    return real;
  } catch {
    return null;
  }
}

export async function validateCalibreLibraryPath(archiveDir, rawFolder) {
  if (typeof rawFolder !== 'string' || !rawFolder.trim() || rawFolder.includes('\0')) {
    throw httpError(400, 'Calibre library folder path is required.');
  }
  const resolved = path.resolve(rawFolder.trim());
  let st;
  try {
    st = await fs.stat(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(404, 'That Calibre folder could not be found.');
    }
    throw err;
  }
  if (!st.isDirectory()) {
    throw httpError(400, 'Choose the Calibre library folder that holds metadata.db.');
  }

  const realFolder = await fs.realpath(resolved);
  if (archiveDir) {
    try {
      const realArchive = await fs.realpath(archiveDir);
      if (realFolder.toLowerCase() === realArchive.toLowerCase()) {
        throw httpError(400, 'Choose a Calibre library folder, not your Alexandria archive.');
      }
    } catch (err) {
      if (err && typeof err.statusCode === 'number') throw err;
    }
  }

  const dbPath = path.join(realFolder, 'metadata.db');
  let dbStat;
  try {
    dbStat = await fs.stat(dbPath);
  } catch {
    throw httpError(400, 'This folder does not contain a Calibre metadata.db file.');
  }
  if (!dbStat.isFile()) {
    throw httpError(400, 'This folder does not contain a Calibre metadata.db file.');
  }

  return { folder: realFolder, dbPath };
}

const MAX_CALIBRE_CONFIG_BYTES = 512 * 1024;

function defaultCalibreConfigPath() {
  const override = process.env.CALIBRE_CONFIG_DIRECTORY;
  if (typeof override === 'string' && override.trim()) {
    return path.join(override.trim(), 'global.py.json');
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'calibre', 'global.py.json');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Preferences', 'calibre', 'global.py.json');
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'calibre', 'global.py.json');
}

/**
 * Locate Calibre's default library folder by reading ONLY `library_path` from
 * Calibre's `global.py.json`. Never reads or modifies any other setting or file.
 * Returns `{ folder }` if the path exists and contains `metadata.db`, else `{ folder: null }`.
 */
export async function findCalibreLibraryPath(archiveDir, { configPath } = {}) {
  const cfgFile =
    typeof configPath === 'string' && configPath.trim()
      ? path.resolve(configPath.trim())
      : defaultCalibreConfigPath();

  let st;
  try {
    st = await fs.stat(cfgFile);
  } catch {
    return { folder: null };
  }
  if (!st.isFile() || st.size <= 0 || st.size > MAX_CALIBRE_CONFIG_BYTES) {
    return { folder: null };
  }

  let rawLibraryPath = null;
  try {
    const raw = (await fs.readFile(cfgFile, 'utf8')).replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.library_path === 'string') {
      rawLibraryPath = parsed.library_path.trim();
    }
  } catch {
    return { folder: null };
  }

  if (!rawLibraryPath || rawLibraryPath.includes('\0')) {
    return { folder: null };
  }
  if (rawLibraryPath.startsWith('~/') || rawLibraryPath.startsWith('~\\')) {
    rawLibraryPath = path.join(os.homedir(), rawLibraryPath.slice(2));
  }
  if (!path.isAbsolute(rawLibraryPath)) {
    return { folder: null };
  }

  try {
    const { folder } = await validateCalibreLibraryPath(archiveDir, rawLibraryPath);
    return { folder };
  } catch {
    return { folder: null };
  }
}

async function readCalibreMetadataFromCopy(dbPath, folderHint = '') {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-calibre-'));
  const copyPath = path.join(tmpDir, 'metadata.db');
  let db = null;

  try {
    // Always copy metadata.db (and non-symlink WAL/SHM sidecars) so the Calibre folder is never touched or locked.
    await fs.copyFile(dbPath, copyPath);
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${dbPath}${suffix}`;
      try {
        const lst = await fs.lstat(sidecar);
        if (lst.isFile() && !lst.isSymbolicLink()) {
          await fs.copyFile(sidecar, `${copyPath}${suffix}`);
        }
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }
    }

    db = new DatabaseSync(copyPath, { readOnly: true });

    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((r) => String(r.name || ''))
    );

    if (!tables.has('books')) {
      throw httpError(400, 'This metadata.db file is not a valid Calibre library database.');
    }

    let libraryUuid = '';
    if (tables.has('library_id')) {
      try {
        const row = db.prepare('SELECT uuid FROM library_id LIMIT 1').get();
        if (row && typeof row.uuid === 'string' && row.uuid.trim()) {
          libraryUuid = row.uuid.trim();
        }
      } catch {}
    }
    if (!libraryUuid) {
      const basis = folderHint || path.dirname(dbPath);
      libraryUuid = 'dir-' + crypto.createHash('sha256').update(basis.toLowerCase()).digest('hex').slice(0, 16);
    }

    const colsOf = (tableName) => {
      if (!tables.has(tableName)) return new Set();
      return new Set(
        db
          .prepare(`PRAGMA table_info(${tableName})`)
          .all()
          .map((r) => String(r.name || ''))
      );
    };

    const bookCols = colsOf('books');
    const bCol = (name) => (bookCols.has(name) ? name : 'NULL');

    const bookRows = db
      .prepare(
        `SELECT
          ${bCol('id')} AS id,
          ${bCol('title')} AS title,
          ${bCol('sort')} AS sort,
          ${bCol('pubdate')} AS pubdate,
          ${bCol('series_index')} AS series_index,
          ${bCol('author_sort')} AS author_sort,
          ${bCol('isbn')} AS isbn,
          ${bCol('path')} AS path,
          ${bCol('has_cover')} AS has_cover
        FROM books
        ORDER BY id ASC`
      )
      .all();

    // Authors
    const authorsByBook = new Map();
    if (tables.has('authors') && tables.has('books_authors_link')) {
      const aRows = db
        .prepare(
          `SELECT l.book AS book, a.name AS name, a.sort AS sort
           FROM books_authors_link l
           JOIN authors a ON a.id = l.author
           ORDER BY l.id ASC`
        )
        .all();
      for (const r of aRows) {
        const bid = Number(r.book);
        if (!authorsByBook.has(bid)) authorsByBook.set(bid, []);
        // Calibre stores literal commas inside an author name as '|'
        const name = String(r.name || '').replace(/\|/g, ',').trim();
        if (name) authorsByBook.get(bid).push({ name, sort: String(r.sort || '').replace(/\|/g, ',').trim() });
      }
    }

    // Series
    const seriesByBook = new Map();
    if (tables.has('series') && tables.has('books_series_link')) {
      const sRows = db
        .prepare(
          `SELECT l.book AS book, s.name AS name
           FROM books_series_link l
           JOIN series s ON s.id = l.series`
        )
        .all();
      for (const r of sRows) {
        const name = String(r.name || '').trim();
        if (name) seriesByBook.set(Number(r.book), name);
      }
    }

    // Tags
    const tagsByBook = new Map();
    if (tables.has('tags') && tables.has('books_tags_link')) {
      const tRows = db
        .prepare(
          `SELECT l.book AS book, t.name AS name
           FROM books_tags_link l
           JOIN tags t ON t.id = l.tag
           ORDER BY t.name ASC`
        )
        .all();
      for (const r of tRows) {
        const bid = Number(r.book);
        const name = String(r.name || '').trim();
        if (!name) continue;
        if (!tagsByBook.has(bid)) tagsByBook.set(bid, []);
        if (!tagsByBook.get(bid).includes(name)) tagsByBook.get(bid).push(name);
      }
    }

    // Languages
    const langByBook = new Map();
    if (tables.has('languages') && tables.has('books_languages_link')) {
      const lRows = db
        .prepare(
          `SELECT l.book AS book, g.lang_code AS lang_code
           FROM books_languages_link l
           JOIN languages g ON g.id = l.lang_code
           ORDER BY l.item_order ASC, l.id ASC`
        )
        .all();
      for (const r of lRows) {
        const bid = Number(r.book);
        const code = String(r.lang_code || '').trim();
        if (code && !langByBook.has(bid)) langByBook.set(bid, code);
      }
    }

    // Publishers
    const pubByBook = new Map();
    if (tables.has('publishers') && tables.has('books_publishers_link')) {
      const pRows = db
        .prepare(
          `SELECT l.book AS book, p.name AS name
           FROM books_publishers_link l
           JOIN publishers p ON p.id = l.publisher`
        )
        .all();
      for (const r of pRows) {
        const name = String(r.name || '').trim();
        if (name) pubByBook.set(Number(r.book), name);
      }
    }

    // Comments (book synopsis/description — never overwrites user notes)
    const commentsByBook = new Map();
    if (tables.has('comments')) {
      const cRows = db.prepare('SELECT book, text FROM comments').all();
      for (const r of cRows) {
        const plain = stripHtmlToPlain(r.text);
        if (plain) commentsByBook.set(Number(r.book), plain);
      }
    }

    // Identifiers (ISBN, DOI, etc.)
    const idsByBook = new Map();
    if (tables.has('identifiers')) {
      const iRows = db.prepare('SELECT book, type, val FROM identifiers').all();
      for (const r of iRows) {
        const bid = Number(r.book);
        const type = String(r.type || '').trim().toLowerCase();
        const val = String(r.val || '').trim();
        if (!type || !val) continue;
        if (!idsByBook.has(bid)) idsByBook.set(bid, {});
        idsByBook.get(bid)[type] = val;
      }
    }

    // Data files (formats)
    const formatsByBook = new Map();
    if (tables.has('data')) {
      const dRows = db
        .prepare('SELECT book, format, uncompressed_size, name FROM data ORDER BY id ASC')
        .all();
      for (const r of dRows) {
        const bid = Number(r.book);
        const format = String(r.format || '').trim().toUpperCase();
        const name = String(r.name || '').trim();
        if (!format || !name) continue;
        if (!formatsByBook.has(bid)) formatsByBook.set(bid, []);
        formatsByBook.get(bid).push({
          format,
          name,
          size: Number(r.uncompressed_size) || 0,
        });
      }
    }

    // What was marked in Calibre's own viewer. Of the marks made in a browser, only those of nobody in particular: the
    // others belong to people with a name of their own on that server.
    const marksByBook = new Map();
    if (tables.has('annotations')) {
      const has = colsOf('annotations');
      const rows = db.prepare(`SELECT book, annot_data FROM annotations WHERE annot_type = 'highlight'${has.has('user_type') && has.has('user') ? " AND (user_type = 'local' OR user = '*')" : ''} ORDER BY id ASC`).all();
      for (const r of rows) {
        try {
          const mark = JSON.parse(String(r.annot_data));
          if (typeof mark?.highlighted_text === 'string' && mark.highlighted_text.trim() && !mark.removed) marksByBook.set(Number(r.book), [...(marksByBook.get(Number(r.book)) || []), mark]);
        } catch { /* one that cannot be read */ }
      }
    }

    return bookRows.map((row) => {
      const id = Number(row.id);
      const authorList = authorsByBook.get(id) || [];
      const authors = authorList.map((a) => a.name);
      const author = authors.join(', ');
      const authorSort = String(row.author_sort || '').trim() || (authorList[0]?.sort || '') || computeAuthorSort(author);
      const series = seriesByBook.get(id) || null;
      const rawSeriesIdx = row.series_index;
      const seriesIndex =
        series && rawSeriesIdx !== null && rawSeriesIdx !== undefined && Number.isFinite(Number(rawSeriesIdx))
          ? Number(rawSeriesIdx)
          : null;
      const identifiers = idsByBook.get(id) || {};
      const isbn = identifiers.isbn || String(row.isbn || '').trim() || null;

      return {
        calibreId: id,
        calibreKey: `${libraryUuid}:${id}`,
        title: String(row.title || '').trim() || `Book ${id}`,
        author,
        authors,
        authorSort,
        year: parseCalibreYear(row.pubdate),
        language: mapCalibreLanguage(langByBook.get(id)),
        publisher: pubByBook.get(id) || null,
        isbn,
        doi: identifiers.doi || null,
        series,
        seriesIndex,
        tags: tagsByBook.get(id) || [],
        description: commentsByBook.get(id) || '',
        relPath: String(row.path || '').trim(),
        hasCoverFlag: Boolean(row.has_cover),
        formats: formatsByBook.get(id) || [],
        marks: marksByBook.get(id) || [],
      };
    });
  } catch (err) {
    if (err && typeof err.statusCode === 'number') throw err;
    throw httpError(400, 'Could not read Calibre metadata.db. Check that it is not damaged.');
  } finally {
    if (db) {
      try {
        db.close();
      } catch {}
    }
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function locateFormatFile(calibreRealRoot, bookRelPath, fmtEntry) {
  const dirReal = await resolveInsideCalibre(calibreRealRoot, bookRelPath);
  if (!dirReal) return null;

  const fmtLower = fmtEntry.format.toLowerCase();
  const candidates =
    fmtLower === 'kepub'
      ? [`${fmtEntry.name}.kepub.epub`, `${fmtEntry.name}.kepub`, `${fmtEntry.name}.epub`]
      : [`${fmtEntry.name}.${fmtLower}`];

  for (const filename of candidates) {
    const fileReal = await resolveInsideCalibre(calibreRealRoot, bookRelPath, filename);
    if (fileReal) {
      try {
        const st = await fs.stat(fileReal);
        if (st.isFile()) {
          return {
            filePath: fileReal,
            importFilename: fmtLower === 'kepub' ? `${fmtEntry.name}.epub` : filename,
          };
        }
      } catch {}
    }
  }

  // Case-insensitive directory scan fallback (Linux / mixed-case Calibre filenames)
  try {
    const entries = await fs.readdir(dirReal, { withFileTypes: true });
    const wantedNames = new Set(candidates.map((c) => c.toLowerCase()));
    for (const e of entries) {
      if (!e.isFile()) continue;
      if (wantedNames.has(e.name.toLowerCase())) {
        const fileReal = await resolveInsideCalibre(calibreRealRoot, bookRelPath, e.name);
        if (fileReal) {
          return {
            filePath: fileReal,
            importFilename: fmtLower === 'kepub' ? `${fmtEntry.name}.epub` : e.name,
          };
        }
      }
    }
  } catch {}

  return null;
}

/** A format of a book, looked for when a better one could not be read. */
export const locateFormat = async (root, relPath, entry) => locateFormatFile(await fs.realpath(root), relPath, entry);

async function locateCoverFile(calibreRealRoot, bookRelPath) {
  for (const name of COVER_CANDIDATES) {
    const coverReal = await resolveInsideCalibre(calibreRealRoot, bookRelPath, name);
    if (coverReal) {
      try {
        const st = await fs.stat(coverReal);
        if (st.isFile() && st.size > 0) return coverReal;
      } catch {}
    }
  }
  return null;
}

const UNKNOWN_AUTHOR_RE = /^(?:unknown|anonymous|anon|various|various authors|n\/a|none)$/i;
const NAME_SUFFIX_RE = /^(?:jr|sr|ii|iii|iv|v|phd|md|esq)$/i;
// Any volume, part, series, or number/ordinal indicator anywhere in a subtitle tail
// prevents stripping so distinct volumes or sequels never collapse into a short title.
const VOLUME_OR_SERIES_ANYWHERE_RE =
  /\b(?:vol(?:ume)?s?|part|pt|book|bk|tome|series|trilogy|quartet|cycle|saga|sequel|prequel|episode|issue|no|number|num|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|ii|iii|iv|vi|vii|viii|ix|xi|xii|xiii|xiv|xv|\d+(?:st|nd|rd|th))\b|\d/i;
// Any collection/anthology/adaptation indicator in a tail prevents collapsing a single work with a collection or adaptation.
const COLLECTION_OR_ADAPTATION_RE =
  /\b(?:other|stories|tales|writings|works|poems|poetry|plays|essays|letters|fables|novellas|sketches|fragments|selected|collected|complete|anthology|omnibus|companion|guide|graphic|manga|adaptation)\b/i;
// Only strip trailing parentheses/brackets when they clearly name an edition or print imprint
// (never a series title like "Mistborn (The Well of Ascension)" or "Dune [Messiah]").
const EDITION_PAREN_RE =
  /\b(?:edition|classics?|annotated|illustrated|unabridged|abridged|revised|expanded|reprint|translation|translated|penguin|oxford|modern\s+library|signet|dover|vintage|everyman|bantam|wordsworth|barnes\s*&\s*noble)\b/i;
// Only strip a colon/semicolon tail when it clearly introduces an alternative title ("or, ...", "being ...").
const ALT_TITLE_START_RE = /^(?:or\b|being\b)/i;

function normMatchTitle(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function stripSubtitleForMatch(rawTitle, { allowCommaAnd = true } = {}) {
  let s = String(rawTitle || '').trim();
  if (!s) return '';

  // Strip trailing parenthetical/bracketed edition labels ONLY when explicitly recognized as an edition/imprint
  const parenMatch = /^(.+?)\s*[(\[]([^)\]]+)[)\]]\s*$/.exec(s);
  if (
    parenMatch &&
    EDITION_PAREN_RE.test(parenMatch[2]) &&
    !VOLUME_OR_SERIES_ANYWHERE_RE.test(parenMatch[2]) &&
    !COLLECTION_OR_ADAPTATION_RE.test(parenMatch[2])
  ) {
    const head = parenMatch[1].trim();
    if (normMatchTitle(head).length >= 3) s = head;
  }

  // 1a. Comma-alternative titles like "Frankenstein, or The Modern Prometheus" and "Twelfth Night, or What You Will"
  const commaOr = /,\s+or\s+/i.exec(s);
  if (commaOr) {
    const head = s.slice(0, commaOr.index).trim();
    const tail = s.slice(commaOr.index + commaOr[0].length).trim();
    if (
      normMatchTitle(head).length >= 3 &&
      !VOLUME_OR_SERIES_ANYWHERE_RE.test(tail) &&
      !COLLECTION_OR_ADAPTATION_RE.test(tail)
    ) {
      return head;
    }
  }

  // 1b. Comma-conjunction paired titles like "Walden, and On The Duty Of Civil Disobedience"
  //     (only stripped on the archive side so a two-work Calibre edition is not skipped when you only have one)
  if (allowCommaAnd) {
    const commaAnd = /,\s+and\s+/i.exec(s);
    if (commaAnd) {
      const head = s.slice(0, commaAnd.index).trim();
      const tail = s.slice(commaAnd.index + commaAnd[0].length).trim();
      if (
        normMatchTitle(head).length >= 3 &&
        !VOLUME_OR_SERIES_ANYWHERE_RE.test(tail) &&
        !COLLECTION_OR_ADAPTATION_RE.test(tail)
      ) {
        return head;
      }
    }
  }

  // 2. Colon or semicolon tails ONLY when the tail introduces an alternative title ("or ...", "being ...")
  const sepRe = /\s*[:;]\s*/;
  const m = sepRe.exec(s);
  if (m) {
    const head = s.slice(0, m.index).trim();
    const tail = s.slice(m.index + m[0].length).trim();
    if (
      normMatchTitle(head).length >= 3 &&
      ALT_TITLE_START_RE.test(tail) &&
      !VOLUME_OR_SERIES_ANYWHERE_RE.test(tail) &&
      !COLLECTION_OR_ADAPTATION_RE.test(tail)
    ) {
      return head;
    }
  }
  return s;
}

function parseAuthorTokens(rawAuthor) {
  const clean = String(rawAuthor || '').trim();
  if (!clean || UNKNOWN_AUTHOR_RE.test(clean)) return null;

  let reordered = clean;
  const commaParts = clean.split(',');
  if (commaParts.length === 2) {
    const left = commaParts[0].trim();
    const right = commaParts[1].trim();
    const rightNorm = right.replace(/\./g, '').trim();
    if (left && right && !NAME_SUFFIX_RE.test(rightNorm) && left.split(/\s+/).length <= 2) {
      reordered = `${right} ${left}`;
    }
  }

  const tokens = reordered
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t && !NAME_SUFFIX_RE.test(t));

  if (tokens.length === 0) return null;
  if (tokens.length === 1 && UNKNOWN_AUTHOR_RE.test(tokens[0])) return null;
  return tokens;
}

function middleTokenMatches(a, b) {
  if (a === b) return true;
  if (a.length === 1 && b.startsWith(a)) return true;
  if (b.length === 1 && a.startsWith(b)) return true;
  return false;
}

function authorsMatchForCalibre(aTokens, bTokens) {
  if (!aTokens || !bTokens) return false;
  if (aTokens.length === bTokens.length) {
    if (aTokens.every((t, i) => t === bTokens[i])) return true;
    const aSorted = [...aTokens].sort();
    const bSorted = [...bTokens].sort();
    if (aSorted.every((t, i) => t === bSorted[i])) return true;
  }
  if (aTokens.length < 2 || bTokens.length < 2) return false;
  // Same first name and same surname, with any extra middle names compatible
  if (aTokens[0] !== bTokens[0]) return false;
  if (aTokens[aTokens.length - 1] !== bTokens[bTokens.length - 1]) return false;

  const shortMid = (aTokens.length <= bTokens.length ? aTokens : bTokens).slice(1, -1);
  const longMid = (aTokens.length <= bTokens.length ? bTokens : aTokens).slice(1, -1);
  return shortMid.every((m) => longMid.some((lm) => middleTokenMatches(m, lm)));
}

async function indexExistingWorks(archiveDir) {
  const byCalibreKey = new Map();
  const byFingerprint = new Map();
  const byFullTitle = new Map();
  const byBaseTitle = new Map();
  const booksDir = safeResolve(archiveDir, 'books');
  let entries = [];
  try {
    entries = await fs.readdir(booksDir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { byCalibreKey, byFingerprint, byFullTitle, byBaseTitle };
    }
    throw err;
  }

  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const meta = await readJsonIfExists(safeResolve(booksDir, e.name, 'meta.json'), null).catch(() => null);
    if (!meta || typeof meta !== 'object') continue;
    const wid = meta.id || e.name;
    if (typeof meta.calibreKey === 'string' && meta.calibreKey.trim()) {
      byCalibreKey.set(meta.calibreKey.trim(), wid);
    }
    const authorRaw = String(meta.author || '').trim();
    const isTrulyUnknown = !authorRaw || /^(?:unknown|various|various authors|n\/a|none)$/i.test(authorRaw);
    const authorTokens = parseAuthorTokens(meta.author);
    const fp = meta.fingerprint || computeWorkFingerprint(meta.title, meta.author);
    // Avoid matching two unrelated books with missing/"Unknown" author on fingerprint alone, while keeping exact Anonymous matches
    if (!isTrulyUnknown && fp && fp !== '::' && !byFingerprint.has(fp)) {
      byFingerprint.set(fp, wid);
    }
    const fullTitle = normMatchTitle(meta.title);
    const baseTitle = normMatchTitle(stripSubtitleForMatch(meta.title));
    if (authorTokens && fullTitle) {
      const rec = { wid, fullTitle, baseTitle, authorTokens };
      if (!byFullTitle.has(fullTitle)) byFullTitle.set(fullTitle, []);
      byFullTitle.get(fullTitle).push(rec);
      if (baseTitle && baseTitle.length >= 3) {
        if (!byBaseTitle.has(baseTitle)) byBaseTitle.set(baseTitle, []);
        byBaseTitle.get(baseTitle).push(rec);
      }
    }
  }
  return { byCalibreKey, byFingerprint, byFullTitle, byBaseTitle };
}

function findExistingWorkForCalibreBook(existing, book) {
  const byKey = existing.byCalibreKey.get(book.calibreKey);
  if (byKey) return byKey;

  const bookAuthorRaw = String(book.author || '').trim();
  const bookTrulyUnknown = !bookAuthorRaw || /^(?:unknown|various|various authors|n\/a|none)$/i.test(bookAuthorRaw);
  const fp = computeWorkFingerprint(book.title, book.author);
  if (!bookTrulyUnknown && fp && fp !== '::') {
    const exactFp = existing.byFingerprint.get(fp);
    if (exactFp) return exactFp;
  }

  const authorTokens = parseAuthorTokens(book.author);
  if (!authorTokens) return null;

  const fullTitle = normMatchTitle(book.title);
  if (!fullTitle) return null;

  // 1. Exact normalized title + compatible author (e.g. "Mary Shelley" vs "Mary Wollstonecraft Shelley")
  for (const rec of existing.byFullTitle.get(fullTitle) || []) {
    if (authorsMatchForCalibre(authorTokens, rec.authorTokens)) return rec.wid;
  }

  // 2. Subtitle-stripped match only when the short title is the ENTIRE title of one side
  //    (strip ", and …" only from the archive side so a two-work Calibre book isn't skipped for a single-work archive book)
  if (fullTitle.length >= 3) {
    for (const rec of existing.byBaseTitle.get(fullTitle) || []) {
      if (authorsMatchForCalibre(authorTokens, rec.authorTokens)) return rec.wid;
    }
  }
  const baseTitle = normMatchTitle(stripSubtitleForMatch(book.title, { allowCommaAnd: false }));
  if (baseTitle && baseTitle.length >= 3 && baseTitle !== fullTitle) {
    for (const rec of existing.byFullTitle.get(baseTitle) || []) {
      if (authorsMatchForCalibre(authorTokens, rec.authorTokens)) return rec.wid;
    }
  }

  return null;
}

/** The cloth and the height a book of this name is given when it comes. How thick it will be is not known yet. */
function clothOf(title) {
  const { spineColor, heightMm } = deterministicShelfStyle('', title, 0);
  return { spineColor, heightMm };
}

/** The cover of a book in Calibre, and its best format that can be read and is there. */
async function locateBookFiles(folder, b) {
  const readable = b.formats
    .filter((f) => FORMAT_RANK.has(f.format))
    .sort((a, c) => FORMAT_RANK.get(a.format) - FORMAT_RANK.get(c.format));
  const coverPath = await locateCoverFile(folder, b.relPath);
  for (const candidate of readable) {
    const chosenFile = await locateFormatFile(folder, b.relPath, candidate);
    if (chosenFile) return { readable, coverPath, chosenFormat: candidate.format, chosenFile };
  }
  return { readable, coverPath, chosenFormat: null, chosenFile: null };
}

/** What was marked in Calibre's viewer in these books, as one file of highlights. */
const marksOf = (books) => ({
  filename: 'Highlights from Calibre.json',
  buffer: Buffer.from(JSON.stringify({
    version: 1,
    type: 'calibre_annotation_collection',
    annotations: books.flatMap((b) =>
      b._marks.map((annotation) => ({
        title: b.title,
        authors: b.authors,
        ...(b.calibreKey ? { calibreKey: b.calibreKey } : {}),
        annotation,
      }))
    ),
  })),
});

async function inspectCalibreLibrary(archiveDir, rawFolder) {
  const { folder, dbPath } = await validateCalibreLibraryPath(archiveDir, rawFolder);
  const rawBooks = await readCalibreMetadataFromCopy(dbPath, folder);
  const coming = await getImportQueue(archiveDir).comingFromCalibre(); // asked before what is here, so that a book that arrives meanwhile is one or the other
  const existing = await indexExistingWorks(archiveDir);

  const seriesCounts = new Map();
  const tagCounts = new Map();
  const formatCounts = {};
  const books = [];

  let readyCount = 0;
  let alreadyInArchiveCount = 0;
  let comingCount = 0;
  let unsupportedCount = 0;
  let missingFileCount = 0;

  // Where each book's files are: many are looked for at a time, for a library can hold thousands.
  const located = [];
  for (let i = 0; i < rawBooks.length; i += 32) located.push(...await Promise.all(rawBooks.slice(i, i + 32).map((b) => locateBookFiles(folder, b))));

  for (const [i, b] of rawBooks.entries()) {
    if (b.series) seriesCounts.set(b.series, (seriesCounts.get(b.series) || 0) + 1);
    for (const t of b.tags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);

    const availableFormats = b.formats.map((f) => f.format);
    for (const fmt of availableFormats) {
      formatCounts[fmt] = (formatCounts[fmt] || 0) + 1;
    }

    const existingWorkId = findExistingWorkForCalibreBook(existing, b);

    const { readable, coverPath, chosenFormat, chosenFile } = located[i];
    let state = 'unsupported';
    let reason = null;

    if (readable.length === 0) {
      state = 'unsupported';
      reason = availableFormats.length
        ? `Only ${availableFormats.join(', ')} available (not readable here).`
        : 'No book file listed in Calibre.';
      unsupportedCount++;
    } else {
      if (!chosenFile) {
        state = 'missing';
        reason = 'The book file listed in Calibre is missing from its folder.';
        missingFileCount++;
      } else if (existingWorkId) {
        state = 'here';
        alreadyInArchiveCount++;
      } else if (coming.has(b.calibreKey)) {
        state = 'coming';
        comingCount++;
      } else {
        state = 'ready';
        readyCount++;
      }
    }

    books.push({
      id: b.calibreId,
      calibreId: b.calibreId,
      calibreKey: b.calibreKey,
      title: b.title,
      author: b.author,
      authors: b.authors,
      authorSort: b.authorSort,
      series: b.series,
      seriesIndex: b.seriesIndex,
      year: b.year,
      language: b.language,
      publisher: b.publisher,
      isbn: b.isbn,
      doi: b.doi,
      tags: b.tags,
      description: b.description,
      highlights: b.marks.length,
      _marks: b.marks,
      cover: Boolean(coverPath),
      hasCover: Boolean(coverPath),
      ...clothOf(b.title),
      format: chosenFormat,
      chosenFormat,
      availableFormats,
      state,
      workId: state === 'here' ? existingWorkId : null,
      reason,
      _filePath: chosenFile ? chosenFile.filePath : null,
      _importFilename: chosenFile ? chosenFile.importFilename : null,
      _coverPath: coverPath,
      _relPath: b.relPath,
      _others: readable.slice(readable.findIndex((f) => f.format === chosenFormat) + 1).map(({ format, name }) => ({ format, name })),
    });
  }

  const read = books.filter((b) => b.state === 'here' && b._marks.length);
  const fresh = read.length ? await countNewHighlights(archiveDir, read.map((b) => marksOf([b]))) : [];
  for (const [i, b] of read.entries()) b.newHighlights = fresh[i];

  // Populate bounded cover cache so GET /api/import/calibre/cover is instant during dry-run preview
  try {
    const stamp = await getDbStamp(dbPath);
    const coverMap = new Map();
    for (const b of books) {
      if (b._coverPath) coverMap.set(b.id, b._coverPath);
    }
    storeCoverCache(folder, stamp, coverMap);
  } catch {}

  const series = [...seriesCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  const tags = [...tagCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  return {
    folder,
    libraryName: path.basename(folder),
    totalBooks: books.length,
    readyCount,
    alreadyInArchiveCount,
    comingCount,
    unsupportedCount,
    missingFileCount,
    series,
    tags,
    formats: formatCounts,
    books,
  };
}

function toPublicDryRunBook(b) {
  const { _filePath, _importFilename, _coverPath, _relPath, _others, _marks, ...pub } = b;
  return pub;
}

export async function dryRunCalibreLibrary(archiveDir, { folder } = {}) {
  const plan = await inspectCalibreLibrary(archiveDir, folder);
  return {
    ...plan,
    books: plan.books.map(toPublicDryRunBook),
  };
}

/**
 * Enqueue selected books from a Calibre library into the archive's import queue.
 * Nothing in the Calibre library is ever modified.
 */
export async function runCalibreImport(
  archiveDir,
  { folder, bookIds = null, collection = null, skipAlreadyHere = true } = {}
) {
  const plan = await inspectCalibreLibrary(archiveDir, folder);
  const selectedIds = Array.isArray(bookIds)
    ? new Set(bookIds.map((id) => Number(id)).filter((n) => Number.isInteger(n)))
    : null;

  const collections = [];
  if (typeof collection === 'string' && collection.trim()) {
    collections.push(collection.trim());
  }

  const queue = getImportQueue(archiveDir);
  const entries = [];
  const marked = [];
  let skipped = 0;

  for (const b of plan.books) {
    if (selectedIds && !selectedIds.has(b.id)) continue;
    // Also those of a book that is here already: you may have read on in Calibre since.
    if (b._filePath && b._marks.length) marked.push(b);
    if (!b._filePath || b.state === 'unsupported' || b.state === 'missing' || b.state === 'coming') {
      skipped++;
      continue;
    }
    if (skipAlreadyHere && b.state === 'here') {
      skipped++;
      continue;
    }

    entries.push({
      filePath: b._filePath,
      filename: b._importFilename,
      root: plan.folder,
      relPath: b._relPath,
      otherFormats: b._others,
      collections: [...collections],
      calibreMeta: {
        calibreId: b.calibreId,
        calibreKey: b.calibreKey,
        title: b.title,
        author: b.author || null,
        authorSort: b.authorSort || null,
        year: b.year,
        language: b.language,
        publisher: b.publisher,
        isbn: b.isbn,
        doi: b.doi,
        series: b.series,
        seriesIndex: b.seriesIndex,
        tags: b.tags,
        description: b.description,
        coverPath: b._coverPath || null,
      },
    });
  }

  const items = await queue.enqueueCalibreEntries(entries);
  // After the books, so that they find them there. One whose book still waits for its disk waits for the book.
  if (marked.length) {
    const { buffer, filename } = marksOf(marked);
    items.push(await queue.enqueueBuffer(buffer, filename));
  }
  return {
    folder: plan.folder,
    libraryName: plan.libraryName,
    enqueued: entries.length,
    highlights: marked.reduce((n, b) => n + b._marks.length, 0),
    skipped,
    items,
  };
}

/**
 * Read a book's cover image strictly inside the validated Calibre folder (for dry-run preview before copying).
 */
export async function readCalibreBookCover(archiveDir, { folder: rawFolder, id: rawId } = {}) {
  const bookId = Number(rawId);
  if (!Number.isInteger(bookId) || bookId <= 0) {
    throw httpError(400, 'Book id must be a positive whole number.');
  }
  const { folder, dbPath } = await validateCalibreLibraryPath(archiveDir, rawFolder);
  const stamp = await getDbStamp(dbPath);
  let cached = coverIndexCache.get(folder);
  if (!cached || cached.stamp !== stamp || cached.expiresAt <= Date.now()) {
    const rawBooks = await readCalibreMetadataFromCopy(dbPath, folder);
    const map = new Map();
    for (const b of rawBooks) {
      const cp = await locateCoverFile(folder, b.relPath);
      if (cp) map.set(b.calibreId, cp);
    }
    storeCoverCache(folder, stamp, map);
    cached = coverIndexCache.get(folder);
  }

  const coverPath = cached.map.get(bookId);
  if (!coverPath) {
    throw httpError(404, 'Cover not found.');
  }
  // Re-verify realpath is strictly inside the Calibre folder before reading
  const realCover = await fs.realpath(coverPath).catch(() => null);
  if (!realCover || !isInsideRealRoot(folder, realCover)) {
    throw httpError(404, 'Cover not found.');
  }
  const ext = path.extname(realCover).toLowerCase();
  const mime = COVER_MIME[ext];
  if (!mime) {
    throw httpError(404, 'Cover not found.');
  }
  const data = await fs.readFile(realCover);
  if (!data.length) {
    throw httpError(404, 'Cover not found.');
  }
  return { data, mime };
}

const COLOURS_AT_ONCE = 60;
/** The spine colours that so many books will take from their covers: { colours: { <id>: '#rrggbb' } }. A cover without one is left out. */
export async function readCalibreColours(archiveDir, { folder, ids } = {}) {
  if (!Array.isArray(ids) || ids.length > COLOURS_AT_ONCE) throw httpError(400, `Ask for ${COLOURS_AT_ONCE} books at most.`);
  const colours = {};
  for (const id of ids) {
    try {
      const { data, mime } = await readCalibreBookCover(archiveDir, { folder, id });
      const colour = extractDominantSpineColor(data, Object.keys(COVER_MIME).find((ext) => COVER_MIME[ext] === mime));
      if (colour) colours[id] = colour;
    } catch (err) {
      if (err?.status !== 404 && err?.statusCode !== 404) throw err;
    }
    await new Promise((next) => setImmediate(next)); // others are answered in between
  }
  return { colours };
}

/**
 * Apply Calibre library details (series, tags, publisher, isbn, cover) onto an imported work's meta.json
 * without ever altering user notes or chapter texts. When `preserveExisting` is true (e.g. Replace),
 * any details already set on the work (such as edited title, author, or series) are preserved.
 */
export async function applyCalibreMetadata(archiveDir, workId, calibreMeta, { preserveExisting = false, coverLost = async () => false } = {}) {
  if (!calibreMeta || typeof calibreMeta !== 'object') return null;
  const bookDir = safeResolve(archiveDir, 'books', workId);
  const metaPath = safeResolve(bookDir, 'meta.json');
  // You may change the details of the book in this very moment.
  const next = await withWorkLock(path.resolve(bookDir), async () => {
    const meta = await readJsonIfExists(metaPath, null);
    if (!meta || typeof meta !== 'object') return null;

    const next = { ...meta };
    const isUnknownAuthor = !next.author || /^unknown$/i.test(String(next.author).trim());
    const isBlankTitle = !next.title || /^(?:untitled|unknown)$/i.test(String(next.title).trim());

    if (calibreMeta.title && (!preserveExisting || isBlankTitle)) {
      next.title = calibreMeta.title;
      next.short = computeShortTitle(calibreMeta.title);
    }
    if (calibreMeta.author && (!preserveExisting || isUnknownAuthor)) {
      next.author = calibreMeta.author;
      next.authorSort = calibreMeta.authorSort || computeAuthorSort(calibreMeta.author);
    }
    if (Number.isInteger(calibreMeta.year) && (!preserveExisting || !Number.isInteger(next.year))) {
      next.year = calibreMeta.year;
      next.yearLabel = String(calibreMeta.year);
    }
    if (calibreMeta.language && (!preserveExisting || !next.language)) next.language = calibreMeta.language;
    if (calibreMeta.publisher && (!preserveExisting || !next.publisher)) next.publisher = calibreMeta.publisher;
    if (calibreMeta.isbn && (!preserveExisting || !next.isbn)) next.isbn = calibreMeta.isbn;
    if (calibreMeta.doi && (!preserveExisting || !next.doi)) next.doi = calibreMeta.doi;
    if (calibreMeta.series && (!preserveExisting || !next.series)) {
      next.series = calibreMeta.series;
      if (typeof calibreMeta.seriesIndex === 'number' && Number.isFinite(calibreMeta.seriesIndex)) {
        next.seriesIndex = calibreMeta.seriesIndex;
      }
    }
    // A tag that came from Calibre before and is no longer here was taken away by you, and stays away.
    if (Array.isArray(calibreMeta.tags)) {
      const cameBefore = Array.isArray(next.calibreTags) ? next.calibreTags : next.calibreKey ? calibreMeta.tags : [];
      const fresh = preserveExisting ? calibreMeta.tags.filter((t) => !cameBefore.includes(t)) : calibreMeta.tags;
      if (fresh.length) next.tags = [...new Set([...(Array.isArray(next.tags) ? next.tags : []), ...fresh])];
      next.calibreTags = [...new Set([...cameBefore, ...calibreMeta.tags])];
    }
    if (calibreMeta.description && !next.description) {
      next.description = calibreMeta.description;
    }
    if (Number.isInteger(calibreMeta.calibreId)) {
      next.calibreId = calibreMeta.calibreId;
    }
    if (typeof calibreMeta.calibreKey === 'string' && calibreMeta.calibreKey.trim()) {
      next.calibreKey = calibreMeta.calibreKey.trim();
    }
    next.fingerprint = computeFingerprint(next.title, next.author);

    await atomicWriteJson(metaPath, next);
    return next;
  });
  if (!next) return null;

  // Copy Calibre's cover.jpg if present and the book has no custom cover yet (and not replacing an existing cover)
  if (calibreMeta.coverPath && !next.coverCustom && (!preserveExisting || !next.cover)) {
    let coverBuf = null;
    try {
      coverBuf = await fs.readFile(calibreMeta.coverPath);
    } catch (err) {
      if (await coverLost()) throw err;
    }
    try {
      if (coverBuf?.length > 0) {
        await setWorkCover(archiveDir, workId, coverBuf);
        // Clear coverCustom since this is the imported book's publisher/Calibre cover, not a manual override
        return await withWorkLock(path.resolve(bookDir), async () => {
          const { coverCustom, ...updated } = await readJsonIfExists(metaPath, null);
          if (coverCustom) await atomicWriteJson(metaPath, updated);
          return updated;
        });
      }
    } catch {
      // Non-fatal: keep book's own cover or title-hashed spine
    }
  }

  return next;
}
