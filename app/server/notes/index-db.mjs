import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { safeResolve, ensureDir } from '../fs-atomic.mjs';
import { parseMarkdown, normalizeHeading, slugifyHeading } from './markdown.mjs';

const SCHEMA_VERSION = 1;
const MAX_FTS_TEXT_BYTES = 8 * 1024 * 1024; // Safety guard per single file for FTS
const MAX_READ_CONCURRENCY = 32;

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif', '.bmp', '.ico']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv']);
const WORD_EXTS = new Set(['.docx', '.doc']);
const TABLE_EXTS = new Set(['.csv', '.tsv']);

const dbCache = new Map(); // resolvedArchiveDir -> { db, dbPath }

export function classifyExtension(ext) {
  const e = String(ext || '').toLowerCase();
  if (e === '.md' || e === '.markdown') return 'markdown';
  if (e === '.txt') return 'text';
  if (e === '.canvas') return 'canvas';
  if (e === '.pdf') return 'pdf';
  if (WORD_EXTS.has(e)) return 'word';
  if (TABLE_EXTS.has(e)) return 'table';
  if (IMAGE_EXTS.has(e)) return 'image';
  if (AUDIO_EXTS.has(e)) return 'audio';
  if (VIDEO_EXTS.has(e)) return 'video';
  return 'attachment';
}

export function notesRootDir(archiveDir) {
  return safeResolve(archiveDir, 'memory', 'notes');
}

export function noteIndexDbPath(archiveDir) {
  return safeResolve(archiveDir, '.alexandria', 'notes.db');
}

function initSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA foreign_keys = OFF;

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS files (
      path TEXT PRIMARY KEY,
      folder TEXT NOT NULL,
      name TEXT NOT NULL,
      stem TEXT NOT NULL,
      stem_lower TEXT NOT NULL,
      name_lower TEXT NOT NULL,
      ext TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      mtime_ms REAL NOT NULL,
      size INTEGER NOT NULL,
      words INTEGER NOT NULL DEFAULT 0,
      has_frontmatter INTEGER NOT NULL DEFAULT 0,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      headings_json TEXT NOT NULL DEFAULT '[]',
      blocks_json TEXT NOT NULL DEFAULT '[]',
      tasks_json TEXT NOT NULL DEFAULT '[]',
      features_json TEXT NOT NULL DEFAULT '{}',
      frontmatter_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_path TEXT NOT NULL,
      raw_target TEXT NOT NULL,
      target_path_raw TEXT NOT NULL,
      subpath TEXT,
      heading TEXT,
      block_id TEXT,
      alias TEXT,
      kind TEXT NOT NULL,
      line INTEGER NOT NULL,
      snippet TEXT NOT NULL DEFAULT '',
      resolved_path TEXT,
      matched_by TEXT,
      status TEXT NOT NULL DEFAULT 'unresolved'
    );

    CREATE TABLE IF NOT EXISTS tags (
      tag_lower TEXT NOT NULL,
      tag TEXT NOT NULL,
      source_path TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      source_path TEXT NOT NULL,
      line INTEGER NOT NULL,
      status TEXT NOT NULL,
      done INTEGER NOT NULL,
      text TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
      path UNINDEXED,
      title,
      tags,
      body,
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder);
    CREATE INDEX IF NOT EXISTS idx_files_stem_lower ON files(stem_lower);
    CREATE INDEX IF NOT EXISTS idx_files_name_lower ON files(name_lower);
    CREATE INDEX IF NOT EXISTS idx_files_kind ON files(kind);
    CREATE INDEX IF NOT EXISTS idx_links_source ON links(source_path);
    CREATE INDEX IF NOT EXISTS idx_links_resolved ON links(resolved_path);
    CREATE INDEX IF NOT EXISTS idx_links_status ON links(status);
    CREATE INDEX IF NOT EXISTS idx_tags_lower ON tags(tag_lower);
    CREATE INDEX IF NOT EXISTS idx_tags_source ON tags(source_path);
    CREATE INDEX IF NOT EXISTS idx_tasks_source ON tasks(source_path);
    CREATE INDEX IF NOT EXISTS idx_tasks_done ON tasks(done);
  `);

  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(
    'schema_version',
    String(SCHEMA_VERSION)
  );
}

/**
 * Open or reuse the disposable SQLite cache at `<archive>/.alexandria/notes.db`.
 * If the database file was deleted on disk, transparently recreates it.
 */
export async function openNoteIndex(archiveDir) {
  const key = path.resolve(archiveDir);
  const dbPath = noteIndexDbPath(archiveDir);
  const cached = dbCache.get(key);

  if (cached) {
    if (fs.existsSync(dbPath)) {
      return cached.db;
    }
    try {
      cached.db.close();
    } catch {}
    dbCache.delete(key);
  }

  await ensureDir(path.dirname(dbPath));
  let db;
  try {
    db = new DatabaseSync(dbPath);
    const verRow = (() => {
      try {
        return db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version');
      } catch {
        return null;
      }
    })();
    if (verRow && Number(verRow.value) !== SCHEMA_VERSION) {
      db.close();
      await fsp.rm(dbPath, { force: true });
      await fsp.rm(`${dbPath}-wal`, { force: true });
      await fsp.rm(`${dbPath}-shm`, { force: true });
      db = new DatabaseSync(dbPath);
    }
    initSchema(db);
  } catch {
    // Corrupted cache: recreate cleanly because cache is strictly disposable.
    try { db?.close(); } catch {}
    await fsp.rm(dbPath, { force: true }).catch(() => {});
    await fsp.rm(`${dbPath}-wal`, { force: true }).catch(() => {});
    await fsp.rm(`${dbPath}-shm`, { force: true }).catch(() => {});
    db = new DatabaseSync(dbPath);
    initSchema(db);
  }

  dbCache.set(key, { db, dbPath });
  return db;
}

export function closeNoteIndex(archiveDir) {
  const key = path.resolve(archiveDir);
  const cached = dbCache.get(key);
  if (!cached) return;
  try {
    cached.db.close();
  } catch {}
  dbCache.delete(key);
}

export function closeAllNoteIndexes() {
  for (const key of [...dbCache.keys()]) {
    const cached = dbCache.get(key);
    try {
      cached?.db?.close();
    } catch {}
    dbCache.delete(key);
  }
}

process.once('beforeExit', closeAllNoteIndexes);

/**
 * Walk `<archive>/memory/notes/` collecting all files and folders (POSIX paths).
 * Skips dot-files/tmp artifacts and symlinks escaping the notes root.
 */
export async function walkNotesRoot(archiveDir) {
  const root = notesRootDir(archiveDir);
  const files = [];
  const folders = new Set();

  async function walk(absDir, relPrefix) {
    let entries;
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true });
    } catch (err) {
      if (err && err.code === 'ENOENT') return;
      throw err;
    }

    for (const entry of entries) {
      const name = entry.name;
      if (name.startsWith('.') || name.endsWith('.tmp')) continue;
      if (entry.isSymbolicLink()) continue; // Never follow symlinks inside archive notes
      const absChild = path.join(absDir, name);
      const relChild = relPrefix ? `${relPrefix}/${name}` : name;

      if (entry.isDirectory()) {
        folders.add(relChild);
        await walk(absChild, relChild);
      } else if (entry.isFile()) {
        let st;
        try {
          st = await fsp.stat(absChild);
        } catch (err) {
          if (err && err.code === 'ENOENT') continue;
          throw err;
        }
        files.push({
          path: relChild,
          absPath: absChild,
          mtimeMs: Math.round(st.mtimeMs),
          size: st.size,
        });
      }
    }
  }

  await walk(root, '');
  return { files, folders: [...folders].sort() };
}

function extractCanvasText(raw) {
  try {
    const data = JSON.parse(raw);
    const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
    const parts = [];
    for (const n of nodes) {
      if (typeof n?.text === 'string' && n.text.trim()) parts.push(n.text.trim());
      else if (typeof n?.label === 'string' && n.label.trim()) parts.push(n.label.trim());
      else if (typeof n?.file === 'string' && n.file.trim()) parts.push(n.file.trim());
    }
    return {
      text: parts.join('\n'),
      nodeCount: nodes.length,
      edgeCount: Array.isArray(data?.edges) ? data.edges.length : 0,
      valid: true,
    };
  } catch {
    return { text: '', nodeCount: 0, edgeCount: 0, valid: false };
  }
}

async function parseFileForIndex(relPath, absPath, mtimeMs, size) {
  const folder = path.posix.dirname(relPath) === '.' ? '' : path.posix.dirname(relPath);
  const name = path.posix.basename(relPath);
  const ext = path.posix.extname(name).toLowerCase();
  const stem = ext ? name.slice(0, -ext.length) : name;
  const kind = classifyExtension(ext);

  const baseRecord = {
    path: relPath,
    folder,
    name,
    stem,
    stem_lower: stem.toLowerCase(),
    name_lower: name.toLowerCase(),
    ext,
    kind,
    title: stem || name,
    mtime_ms: mtimeMs,
    size,
    words: 0,
    has_frontmatter: 0,
    aliases: [],
    tags: [],
    headings: [],
    blocks: [],
    tasks: [],
    links: [],
    features: {},
    frontmatter: {},
    ftsBody: '',
  };

  if (kind === 'markdown') {
    const raw = await fsp.readFile(absPath, 'utf8');
    const parsed = parseMarkdown(raw, { fallbackTitle: stem || name });
    baseRecord.title = parsed.title;
    baseRecord.words = parsed.words;
    baseRecord.has_frontmatter = parsed.frontMatter.hasFrontMatter ? 1 : 0;
    baseRecord.aliases = parsed.aliases;
    baseRecord.tags = parsed.tags;
    baseRecord.headings = parsed.headings;
    baseRecord.blocks = parsed.blocks;
    baseRecord.tasks = parsed.tasks;
    baseRecord.links = parsed.links;
    baseRecord.features = parsed.features;
    baseRecord.frontmatter = parsed.frontMatter.data;
    baseRecord.ftsBody = raw.length <= MAX_FTS_TEXT_BYTES ? raw : raw.slice(0, MAX_FTS_TEXT_BYTES);
    return baseRecord;
  }

  if (kind === 'text') {
    const raw = await fsp.readFile(absPath, 'utf8');
    const words = (raw.match(/\S+/g) || []).length;
    baseRecord.words = words;
    baseRecord.ftsBody = raw.length <= MAX_FTS_TEXT_BYTES ? raw : raw.slice(0, MAX_FTS_TEXT_BYTES);
    return baseRecord;
  }

  if (kind === 'canvas') {
    const raw = await fsp.readFile(absPath, 'utf8');
    const info = extractCanvasText(raw);
    baseRecord.words = (info.text.match(/\S+/g) || []).length;
    baseRecord.features = { canvas: true, nodes: info.nodeCount, edges: info.edgeCount, valid: info.valid };
    baseRecord.ftsBody = info.text.slice(0, MAX_FTS_TEXT_BYTES);
    return baseRecord;
  }

  if (kind === 'table' && size <= 512 * 1024) {
    const raw = await fsp.readFile(absPath, 'utf8');
    baseRecord.words = (raw.match(/\S+/g) || []).length;
    baseRecord.ftsBody = raw.slice(0, 256 * 1024);
    return baseRecord;
  }

  return baseRecord;
}

/**
 * Build in-memory lookup maps from the `files` table for O(1) Obsidian link resolution.
 */
export function buildLookupFromDb(db) {
  const rows = db.prepare(
    'SELECT path, folder, name, name_lower, stem_lower, ext, kind, aliases_json, headings_json, blocks_json FROM files'
  ).all();

  const byPath = new Map();
  const byPathLower = new Map();
  const byPathNoExtLower = new Map();
  const byStemLower = new Map(); // stem_lower -> [path, ...] (markdown notes)
  const byNameLower = new Map(); // name_lower -> [path, ...] (all files)
  const byAliasLower = new Map(); // alias_lower -> [path, ...] (markdown notes)

  for (const r of rows) {
    const info = {
      path: r.path,
      folder: r.folder,
      name: r.name,
      ext: r.ext,
      kind: r.kind,
      headings: null,
      blocks: null,
      _headingsJson: r.headings_json,
      _blocksJson: r.blocks_json,
    };
    byPath.set(r.path, info);
    byPathLower.set(r.path.toLowerCase(), r.path);

    if (r.kind === 'markdown') {
      const noExt = r.ext ? r.path.slice(0, -r.ext.length) : r.path;
      byPathNoExtLower.set(noExt.toLowerCase(), r.path);

      if (!byStemLower.has(r.stem_lower)) byStemLower.set(r.stem_lower, []);
      byStemLower.get(r.stem_lower).push(r.path);

      if (r.aliases_json && r.aliases_json !== '[]') {
        try {
          const aliases = JSON.parse(r.aliases_json);
          for (const a of aliases) {
            const al = String(a).trim().toLowerCase();
            if (!al) continue;
            if (!byAliasLower.has(al)) byAliasLower.set(al, []);
            byAliasLower.get(al).push(r.path);
          }
        } catch {}
      }
    }

    if (!byNameLower.has(r.name_lower)) byNameLower.set(r.name_lower, []);
    byNameLower.get(r.name_lower).push(r.path);
  }

  return {
    byPath,
    byPathLower,
    byPathNoExtLower,
    byStemLower,
    byNameLower,
    byAliasLower,
    getHeadings(relPath) {
      const info = byPath.get(relPath);
      if (!info) return [];
      if (!info.headings) {
        try { info.headings = JSON.parse(info._headingsJson || '[]'); } catch { info.headings = []; }
      }
      return info.headings;
    },
    getBlocks(relPath) {
      const info = byPath.get(relPath);
      if (!info) return [];
      if (!info.blocks) {
        try { info.blocks = JSON.parse(info._blocksJson || '[]'); } catch { info.blocks = []; }
      }
      return info.blocks;
    },
  };
}

function commonPrefixDepth(folderA, folderB) {
  if (!folderA && !folderB) return 1;
  const a = folderA ? folderA.split('/') : [];
  const b = folderB ? folderB.split('/') : [];
  let i = 0;
  while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++;
  return i;
}

function disambiguateCandidates(candidates, sourcePath) {
  if (!candidates || candidates.length === 0) return { path: null, ambiguous: false, candidates: [] };
  if (candidates.length === 1) return { path: candidates[0], ambiguous: false, candidates };

  const srcFolder = path.posix.dirname(sourcePath) === '.' ? '' : path.posix.dirname(sourcePath);

  // 1. Exact same folder wins
  const sameFolder = candidates.filter((c) => {
    const f = path.posix.dirname(c) === '.' ? '' : path.posix.dirname(c);
    return f.toLowerCase() === srcFolder.toLowerCase();
  });
  if (sameFolder.length === 1) {
    return { path: sameFolder[0], ambiguous: false, candidates };
  }

  // 2. Deepest common ancestor prefix
  let bestDepth = -1;
  let best = [];
  for (const c of candidates) {
    const f = path.posix.dirname(c) === '.' ? '' : path.posix.dirname(c);
    const d = commonPrefixDepth(srcFolder, f);
    if (d > bestDepth) {
      bestDepth = d;
      best = [c];
    } else if (d === bestDepth) {
      best.push(c);
    }
  }
  if (best.length === 1) {
    return { path: best[0], ambiguous: false, candidates };
  }

  return { path: null, ambiguous: true, candidates: [...candidates].sort() };
}

function verifySubpath(lookup, resolvedPath, heading, blockId) {
  const info = lookup.byPath.get(resolvedPath);
  if (!info || info.kind !== 'markdown') return { ok: true, status: 'resolved' };

  if (blockId) {
    const blocks = lookup.getBlocks(resolvedPath);
    if (!blocks.some((b) => b.id === blockId)) {
      return { ok: false, status: 'missing-block' };
    }
    return { ok: true, status: 'resolved' };
  }

  if (heading) {
    const headings = lookup.getHeadings(resolvedPath);
    // Support nested `H1#H2` heading paths by matching either full or leaf segment
    const parts = heading.split('#').map((s) => s.trim()).filter(Boolean);
    const leaf = parts[parts.length - 1] || heading;
    const normTarget = normalizeHeading(leaf);
    const slugTarget = slugifyHeading(leaf);
    const found = headings.some(
      (h) => h.norm === normTarget || h.slug === slugTarget
    );
    if (!found) {
      return { ok: false, status: 'missing-heading' };
    }
  }

  return { ok: true, status: 'resolved' };
}

/**
 * Resolve a raw Obsidian wiki-link or local Markdown link target against the lookup table.
 */
export function resolveLinkTarget(lookup, { target, heading = null, blockId = null, external = false }, sourcePath) {
  if (external) {
    return { resolvedPath: null, status: 'external', matchedBy: null, candidates: [] };
  }

  const clean = String(target || '').replace(/\\/g, '/').trim();

  // 1. Self-link `[[#Heading]]` or `[[#^block-id]]`
  if (!clean) {
    if (heading || blockId) {
      const check = verifySubpath(lookup, sourcePath, heading, blockId);
      return { resolvedPath: sourcePath, status: check.status, matchedBy: 'self', candidates: [sourcePath] };
    }
    return { resolvedPath: null, status: 'unresolved', matchedBy: null, candidates: [] };
  }

  const srcFolder = path.posix.dirname(sourcePath) === '.' ? '' : path.posix.dirname(sourcePath);

  // 2. Explicit relative path (`./...` or `../...`)
  if (clean.startsWith('./') || clean.startsWith('../')) {
    const joined = path.posix.normalize(srcFolder ? `${srcFolder}/${clean}` : clean);
    if (!joined.startsWith('..')) {
      const exact = lookup.byPath.get(joined)?.path
        || lookup.byPathLower.get(joined.toLowerCase())
        || lookup.byPathNoExtLower.get(joined.toLowerCase());
      if (exact) {
        const check = verifySubpath(lookup, exact, heading, blockId);
        return { resolvedPath: exact, status: check.status, matchedBy: 'relative', candidates: [exact] };
      }
    }
    return { resolvedPath: null, status: 'unresolved', matchedBy: null, candidates: [] };
  }

  const noLead = clean.replace(/^\/+/, '');
  const lower = noLead.toLowerCase();

  // 3. Exact or case-insensitive path from notes root
  const directPath =
    lookup.byPath.get(noLead)?.path ||
    lookup.byPathLower.get(lower) ||
    lookup.byPathNoExtLower.get(lower);
  if (directPath) {
    const check = verifySubpath(lookup, directPath, heading, blockId);
    return { resolvedPath: directPath, status: check.status, matchedBy: 'path', candidates: [directPath] };
  }

  // 4. Relative to source note's folder (for Markdown links like `[x](sub/Note.md)` without `./`)
  if (srcFolder) {
    const relJoined = `${srcFolder}/${noLead}`;
    const relLower = relJoined.toLowerCase();
    const relPath =
      lookup.byPath.get(relJoined)?.path ||
      lookup.byPathLower.get(relLower) ||
      lookup.byPathNoExtLower.get(relLower);
    if (relPath) {
      const check = verifySubpath(lookup, relPath, heading, blockId);
      return { resolvedPath: relPath, status: check.status, matchedBy: 'relative', candidates: [relPath] };
    }
  }

  // 5. Shortest-path / basename match (only when target has no `/`)
  if (!noLead.includes('/')) {
    const extMatch = /\.(?:md|markdown)$/i.exec(lower);
    const stemKey = extMatch ? lower.slice(0, -extMatch[0].length) : lower;

    // Try exact filename first (covers attachments like `photo.png`, `doc.pdf`, `board.canvas`, and `Note.md`)
    const byName = lookup.byNameLower.get(lower);
    if (byName && byName.length > 0) {
      const pick = disambiguateCandidates(byName, sourcePath);
      if (pick.ambiguous) {
        return { resolvedPath: null, status: 'ambiguous', matchedBy: 'name', candidates: pick.candidates };
      }
      const check = verifySubpath(lookup, pick.path, heading, blockId);
      return { resolvedPath: pick.path, status: check.status, matchedBy: 'name', candidates: [pick.path] };
    }

    // Try Markdown note stem
    const byStem = lookup.byStemLower.get(stemKey);
    if (byStem && byStem.length > 0) {
      const pick = disambiguateCandidates(byStem, sourcePath);
      if (pick.ambiguous) {
        return { resolvedPath: null, status: 'ambiguous', matchedBy: 'stem', candidates: pick.candidates };
      }
      const check = verifySubpath(lookup, pick.path, heading, blockId);
      return { resolvedPath: pick.path, status: check.status, matchedBy: 'stem', candidates: [pick.path] };
    }

    // 6. Front-matter alias match
    const byAlias = lookup.byAliasLower.get(lower);
    if (byAlias && byAlias.length > 0) {
      const pick = disambiguateCandidates(byAlias, sourcePath);
      if (pick.ambiguous) {
        return { resolvedPath: null, status: 'ambiguous', matchedBy: 'alias', candidates: pick.candidates };
      }
      const check = verifySubpath(lookup, pick.path, heading, blockId);
      return { resolvedPath: pick.path, status: check.status, matchedBy: 'alias', candidates: [pick.path] };
    }
  }

  return { resolvedPath: null, status: 'unresolved', matchedBy: null, candidates: [] };
}

function writeFileRecordToDb(db, stmts, rec) {
  stmts.upsertFile.run(
    rec.path,
    rec.folder,
    rec.name,
    rec.stem,
    rec.stem_lower,
    rec.name_lower,
    rec.ext,
    rec.kind,
    rec.title,
    rec.mtime_ms,
    rec.size,
    rec.words,
    rec.has_frontmatter,
    JSON.stringify(rec.aliases),
    JSON.stringify(rec.tags),
    JSON.stringify(rec.headings),
    JSON.stringify(rec.blocks),
    JSON.stringify(rec.tasks),
    JSON.stringify(rec.features),
    JSON.stringify(rec.frontmatter)
  );

  stmts.deleteLinksForSource.run(rec.path);
  for (const link of rec.links) {
    stmts.insertLink.run(
      rec.path,
      link.raw,
      link.target,
      link.subpath,
      link.heading,
      link.blockId,
      link.alias,
      link.kind,
      link.line,
      link.snippet,
      null,
      null,
      link.external ? 'external' : 'unresolved'
    );
  }

  stmts.deleteTagsForSource.run(rec.path);
  for (const tag of rec.tags) {
    stmts.insertTag.run(tag.toLowerCase(), tag, rec.path);
  }

  stmts.deleteTasksForSource.run(rec.path);
  for (const task of rec.tasks) {
    stmts.insertTask.run(rec.path, task.line, task.status, task.done ? 1 : 0, task.text);
  }

  stmts.deleteFts.run(rec.path);
  if (rec.ftsBody || rec.title) {
    stmts.insertFts.run(rec.path, rec.title, rec.tags.join(' '), rec.ftsBody);
  }
}

function prepareStatements(db) {
  return {
    upsertFile: db.prepare(`
      INSERT OR REPLACE INTO files (
        path, folder, name, stem, stem_lower, name_lower, ext, kind, title,
        mtime_ms, size, words, has_frontmatter,
        aliases_json, tags_json, headings_json, blocks_json, tasks_json, features_json, frontmatter_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    deleteFile: db.prepare('DELETE FROM files WHERE path = ?'),
    deleteLinksForSource: db.prepare('DELETE FROM links WHERE source_path = ?'),
    insertLink: db.prepare(`
      INSERT INTO links (
        source_path, raw_target, target_path_raw, subpath, heading, block_id,
        alias, kind, line, snippet, resolved_path, matched_by, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateLinkResolution: db.prepare(
      'UPDATE links SET resolved_path = ?, matched_by = ?, status = ? WHERE id = ?'
    ),
    deleteTagsForSource: db.prepare('DELETE FROM tags WHERE source_path = ?'),
    insertTag: db.prepare('INSERT INTO tags (tag_lower, tag, source_path) VALUES (?, ?, ?)'),
    deleteTasksForSource: db.prepare('DELETE FROM tasks WHERE source_path = ?'),
    insertTask: db.prepare('INSERT INTO tasks (source_path, line, status, done, text) VALUES (?, ?, ?, ?, ?)'),
    deleteFts: db.prepare('DELETE FROM notes_fts WHERE path = ?'),
    insertFts: db.prepare('INSERT INTO notes_fts (path, title, tags, body) VALUES (?, ?, ?, ?)'),
  };
}

function resolveLinksInDb(db, stmts, onlySources = null) {
  const lookup = buildLookupFromDb(db);
  const linkRows = onlySources
    ? onlySources.flatMap((src) =>
        db.prepare(
          'SELECT id, source_path, target_path_raw, heading, block_id, status FROM links WHERE source_path = ?'
        ).all(src)
      )
    : db.prepare(
        'SELECT id, source_path, target_path_raw, heading, block_id, status FROM links'
      ).all();

  for (const row of linkRows) {
    if (row.status === 'external') continue;
    const res = resolveLinkTarget(
      lookup,
      { target: row.target_path_raw, heading: row.heading, blockId: row.block_id, external: false },
      row.source_path
    );
    stmts.updateLinkResolution.run(res.resolvedPath, res.matchedBy, res.status, row.id);
  }
}

async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

/**
 * Incrementally sync `<archive>/.alexandria/notes.db` with `<archive>/memory/notes/`.
 * Only reads & parses files whose `(mtimeMs, size)` changed since the last sync.
 */
export async function syncNoteIndex(archiveDir) {
  const db = await openNoteIndex(archiveDir);
  const { files, folders } = await walkNotesRoot(archiveDir);

  const existingRows = db.prepare('SELECT path, mtime_ms, size FROM files').all();
  const existing = new Map();
  for (const r of existingRows) {
    existing.set(r.path, { mtimeMs: r.mtime_ms, size: r.size });
  }

  const seenPaths = new Set();
  const toParse = [];
  let structuralChange = false;

  for (const f of files) {
    seenPaths.add(f.path);
    const prev = existing.get(f.path);
    if (!prev) {
      structuralChange = true;
      toParse.push(f);
    } else if (prev.mtimeMs !== f.mtimeMs || prev.size !== f.size) {
      toParse.push(f);
    }
  }

  const toDelete = [];
  for (const p of existing.keys()) {
    if (!seenPaths.has(p)) {
      structuralChange = true;
      toDelete.push(p);
    }
  }

  if (toParse.length === 0 && toDelete.length === 0) {
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('full_sync_done', '1');
    return { db, folders, addedOrUpdated: 0, deleted: 0 };
  }

  const parsedRaw = await mapConcurrent(toParse, MAX_READ_CONCURRENCY, async (f) => {
    try {
      return await parseFileForIndex(f.path, f.absPath, f.mtimeMs, f.size);
    } catch (err) {
      if (err && err.code === 'ENOENT') return null; // File vanished concurrently during scan
      throw err;
    }
  });
  const parsed = parsedRaw.filter(Boolean);

  const stmts = prepareStatements(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const delPath of toDelete) {
      stmts.deleteFile.run(delPath);
      stmts.deleteLinksForSource.run(delPath);
      stmts.deleteTagsForSource.run(delPath);
      stmts.deleteTasksForSource.run(delPath);
      stmts.deleteFts.run(delPath);
    }
    for (const rec of parsed) {
      writeFileRecordToDb(db, stmts, rec);
    }

    // Re-resolve all links if files were added/deleted, or if any modified file could affect heading/block/alias targets
    if (structuralChange || parsed.length > 0) {
      resolveLinksInDb(db, stmts, null);
    }
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('full_sync_done', '1');
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }

  return { db, folders, addedOrUpdated: parsed.length, deleted: toDelete.length };
}

export function isFullSyncDone(db) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('full_sync_done');
  return row?.value === '1';
}

/**
 * Incrementally index a single created or modified file without walking the entire folder tree.
 * Re-resolves incoming links automatically whenever aliases, headings, or block IDs changed,
 * or when the file is newly created.
 */
export async function indexSingleFile(archiveDir, relPath, { reResolveAll = false } = {}) {
  const db = await openNoteIndex(archiveDir);
  const absPath = safeResolve(notesRootDir(archiveDir), relPath);
  const st = await fsp.stat(absPath);
  const rec = await parseFileForIndex(relPath, absPath, Math.round(st.mtimeMs), st.size);

  const prev = db.prepare(
    'SELECT aliases_json, headings_json, blocks_json FROM files WHERE path = ?'
  ).get(relPath);

  const targetsChanged =
    !prev ||
    prev.aliases_json !== JSON.stringify(rec.aliases) ||
    prev.headings_json !== JSON.stringify(rec.headings) ||
    prev.blocks_json !== JSON.stringify(rec.blocks);

  const stmts = prepareStatements(db);

  db.exec('BEGIN IMMEDIATE');
  try {
    writeFileRecordToDb(db, stmts, rec);
    resolveLinksInDb(db, stmts, reResolveAll || targetsChanged ? null : [relPath]);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
  return rec;
}

/**
 * Remove a deleted/trashed file (or folder prefix) from the cache without full walk.
 */
export async function removeIndexedPaths(archiveDir, relPaths) {
  const db = await openNoteIndex(archiveDir);
  const stmts = prepareStatements(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of relPaths) {
      stmts.deleteFile.run(p);
      stmts.deleteLinksForSource.run(p);
      stmts.deleteTagsForSource.run(p);
      stmts.deleteTasksForSource.run(p);
      stmts.deleteFts.run(p);
    }
    resolveLinksInDb(db, stmts, null);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

/**
 * Query backlinks pointing at `relPath`.
 */
export function queryBacklinks(db, relPath) {
  return db.prepare(`
    SELECT
      l.source_path AS sourcePath,
      f.title AS sourceTitle,
      f.folder AS sourceFolder,
      l.raw_target AS raw,
      l.kind,
      l.subpath,
      l.heading,
      l.block_id AS blockId,
      l.alias,
      l.line,
      l.snippet,
      l.status
    FROM links l
    JOIN files f ON f.path = l.source_path
    WHERE l.resolved_path = ?
    ORDER BY l.source_path ASC, l.line ASC
  `).all(relPath);
}

/**
 * Query outgoing links from `relPath`.
 */
export function queryOutgoingLinks(db, relPath) {
  return db.prepare(`
    SELECT
      l.raw_target AS raw,
      l.target_path_raw AS target,
      l.subpath,
      l.heading,
      l.block_id AS blockId,
      l.alias,
      l.kind,
      l.line,
      l.snippet,
      l.resolved_path AS resolvedPath,
      l.matched_by AS matchedBy,
      l.status,
      f.title AS targetTitle,
      f.kind AS targetKind
    FROM links l
    LEFT JOIN files f ON f.path = l.resolved_path
    WHERE l.source_path = ?
    ORDER BY l.line ASC, l.id ASC
  `).all(relPath);
}

/**
 * Query unresolved / broken / ambiguous links across the archive or inside a folder.
 */
export function queryUnresolvedLinks(db, { folder = null, limit = 5000 } = {}) {
  const cap = Math.max(1, Math.min(50000, Number(limit) || 5000));
  if (folder) {
    const prefix = `${folder}/%`;
    return db.prepare(`
      SELECT
        source_path AS sourcePath,
        raw_target AS raw,
        target_path_raw AS target,
        subpath,
        kind,
        line,
        status
      FROM links
      WHERE status IN ('unresolved', 'ambiguous', 'missing-heading', 'missing-block')
        AND (source_path LIKE ? OR source_path = ?)
      ORDER BY source_path ASC, line ASC
      LIMIT ?
    `).all(prefix, folder, cap);
  }
  return db.prepare(`
    SELECT
      source_path AS sourcePath,
      raw_target AS raw,
      target_path_raw AS target,
      subpath,
      kind,
      line,
      status
    FROM links
    WHERE status IN ('unresolved', 'ambiguous', 'missing-heading', 'missing-block')
    ORDER BY source_path ASC, line ASC
    LIMIT ?
  `).all(cap);
}

/**
 * Full-text search over indexed notes using FTS5 (local fallback & direct notes search).
 */
export function querySearchNotes(db, rawQuery, { folder = null, tag = null, limit = 50 } = {}) {
  const q = String(rawQuery || '').trim();
  if (!q) return [];
  const cap = Math.max(1, Math.min(200, Number(limit) || 50));

  // Build safe FTS5 match expression supporting phrases and prefix terms
  const tokens = [];
  const phraseRe = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = phraseRe.exec(q)) !== null) {
    if (m[1]) {
      const clean = m[1].replace(/"/g, '""').trim();
      if (clean) tokens.push(`"${clean}"`);
    } else if (m[2]) {
      const clean = m[2].replace(/["*():^]/g, '').trim();
      if (clean) tokens.push(`"${clean}"*`);
    }
  }
  if (tokens.length === 0) return [];
  const matchExpr = tokens.join(' AND ');

  const conditions = ['notes_fts MATCH ?'];
  const params = [matchExpr];

  if (folder) {
    conditions.push('(f.folder = ? OR f.folder LIKE ?)');
    params.push(folder, `${folder}/%`);
  }
  if (tag) {
    const tLower = String(tag).trim().replace(/^#/, '').toLowerCase();
    conditions.push('EXISTS (SELECT 1 FROM tags t WHERE t.source_path = f.path AND t.tag_lower = ?)');
    params.push(tLower);
  }
  params.push(cap);

  try {
    return db.prepare(`
      SELECT
        f.path,
        f.folder,
        f.name,
        f.ext,
        f.kind,
        f.title,
        f.words,
        f.mtime_ms AS mtimeMs,
        snippet(notes_fts, 3, '[[', ']]', '…', 24) AS snippet,
        bm25(notes_fts, 10.0, 5.0, 1.0) AS rank
      FROM notes_fts
      JOIN files f ON f.path = notes_fts.path
      WHERE ${conditions.join(' AND ')}
      ORDER BY rank ASC
      LIMIT ?
    `).all(...params);
  } catch {
    return [];
  }
}
