// When things came into the archive: the day of every node and tie in the graph, for playing it through time.
//
// Only days that are really known. A day comes from the thing's own record, else from the first
// daily copy in history/days/ that holds its file. Elsewhere in the app a missing date is filled in
// with today or with the file's own time; those stand-ins are never used here: such a thing has no
// day (null) and is there from the start.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { withArchiveIndex } from './archive.mjs';
import { loadAllDiscoveries } from './connections/store.mjs';
import { getCachedGraph } from './graph-cache.mjs';
import { naturalSort } from './index-db.mjs';
import { readManifest } from './notes/obsidian-scan.mjs';

// Never `updated`: a reply or a change makes that today.
const AGENT_BUCKET_DATES = {
  understanding: ['created', 'date'],
  interpretations: ['created', 'date'],
  hypotheses: ['created', 'date'],
  research: ['created', 'date'],
};
const READ_AT_ONCE = 16;

const perIndex = new WeakMap(); // ArchiveIndex -> { rawDates: Map(rel -> { mtimeMs, size, value }), history: { key, first } }

/** 'YYYY-MM-DD' when a value starts with a real calendar day that is not still to come, else null. */
export function realDay(value, today = latestToday()) {
  if (typeof value !== 'string') return null;
  const m = /^[\s"'[]*(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(value);
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const at = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) return null;
  return day > today ? null : day;
}

/** Today by the clock or by UTC, whichever is later: records use one, daily copies the other. */
function latestToday() {
  const now = new Date();
  const utc = now.toISOString().slice(0, 10);
  const local = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((n, i) => String(n).padStart(i ? 2 : 4, '0'))
    .join('-');
  return local > utc ? local : utc;
}

const firstDay = (...values) => {
  for (const v of values) {
    const day = realDay(v);
    if (day) return day;
  }
  return null;
};
const laterDay = (a, b) => (a === null ? b : b === null ? a : a > b ? a : b);

function parse(json) {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

async function eachAtOnce(items, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(READ_AT_ONCE, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    })
  );
}

/** Read a few small files again only when they changed; `pick(text)` keeps just the dates. */
async function readDates(archiveDir, idx, memo, rels, pick) {
  const stat = idx.db.prepare('SELECT mtime_ms, size FROM files WHERE rel_path = ?');
  const out = new Map();
  await eachAtOnce(rels, async (rel) => {
    const row = stat.get(rel);
    const had = memo.rawDates.get(rel);
    if (row && had && had.mtimeMs === row.mtime_ms && had.size === row.size) {
      out.set(rel, had.value);
      return;
    }
    let value = null;
    try {
      value = pick(await fsp.readFile(path.join(archiveDir, ...rel.split('/')), 'utf8'));
    } catch {
      return; // Gone or half written: no day for it now, and it is read again next time.
    }
    if (row) memo.rawDates.set(rel, { mtimeMs: row.mtime_ms, size: row.size, value });
    out.set(rel, value);
  });
  return out;
}

const CHAPTER = /^(manuscripts\/[^/]+)\/([^/]+\.md)$/i;

const chapterSlug = (rel) => rel.replace(/^.*\//, '').replace(/^\d+-/, '').toLowerCase();
const chapterNumber = (rel) => {
  const m = /^(\d+)(?=[-.])/.exec(rel.replace(/^.*\//, ''));
  return m ? Number(m[1]) : null;
};

/**
 * Follow the chapters of a draft from Obsidian from one copy to the next. Every import numbers them again by
 * their place, so a file's name may stand for another chapter than before. `before` and `now` are
 * Map(path -> sha256, null for a chapter without words: those are all alike); `origin` is
 * Map(path -> day or null) for everything seen so far. Gives the same for `now`; `day` is for chapters that
 * are really new. Whatever cannot be told is null.
 */
export function followChapters(before, now, origin, day) {
  const next = new Map([...now.keys()].map((rel) => [rel, null]));
  const old = new Map(before);
  const left = new Map(now);
  const join = (a, b) => {
    next.set(b, origin.get(a) ?? null);
    old.delete(a);
    left.delete(b);
  };
  /** Join what has the same mark on both sides, as long as only one on each side has it. */
  const joinBy = (mark) => {
    const byMark = (files) => {
      const out = new Map();
      for (const [rel, sha] of files) {
        const m = mark(rel, sha);
        if (m) out.set(m, out.has(m) ? null : rel);
      }
      return out;
    };
    const mine = byMark(left);
    for (const [m, a] of byMark(old)) if (a && mine.get(m)) join(a, mine.get(m));
  };
  // The same words under the same name; then under another place or another title, if the name is gone.
  joinBy((rel, sha) => sha && `${rel} ${sha}`);
  const renamed = (rel) => !(before.has(rel) && now.has(rel));
  joinBy((rel, sha) => sha && renamed(rel) && `${chapterSlug(rel)} ${sha}`);
  joinBy((rel, sha) => sha && renamed(rel) && chapterNumber(rel) !== null && `${chapterNumber(rel)} ${sha}`);
  // The name stands for other words now, and its old words stand under the same title at another number:
  // moved, or begun from the same words. That cannot be told, so neither gets a day.
  const unsure = new Set();
  for (const [a, sha] of old) {
    if (!sha || !left.has(a)) continue;
    for (const [b, there] of left) if (b !== a && there === sha && chapterSlug(b) === chapterSlug(a)) unsure.add(a).add(b);
  }
  for (const rel of unsure) {
    old.delete(rel);
    left.delete(rel);
  }
  // The same name with other words is the same chapter, unless one with its title came, went or moved.
  const moved = new Set();
  for (const rel of old.keys()) if (!left.has(rel)) moved.add(chapterSlug(rel));
  for (const rel of left.keys()) if (!old.has(rel)) moved.add(chapterSlug(rel));
  joinBy((rel) => !moved.has(chapterSlug(rel)) && rel);
  // What remains is new only if no chapter is missing that it could be, and its name was never used.
  if (old.size === 0) for (const rel of left.keys()) if (!origin.has(rel)) next.set(rel, day);
  return next;
}

/**
 * The folders of the drafts that came from Obsidian, or null when the record of imports cannot be read and
 * any draft may be one.
 */
async function draftsFromObsidian(archiveDir) {
  let manifest;
  try {
    manifest = await readManifest(archiveDir);
  } catch {
    return null;
  }
  const dirs = new Set();
  for (const vault of Object.values(manifest.vaults)) {
    for (const id of Object.values((vault && vault.manuscriptsByFolder) || {})) dirs.add(`manuscripts/${id}`);
    for (const f of Object.values((vault && vault.files) || {})) {
      const m = f && f.action === 'manuscript' && CHAPTER.exec(f.destRelPath || '');
      if (m) dirs.add(m[1]);
    }
  }
  return dirs;
}

/**
 * The first day each wanted file is in a daily copy. What is already in the oldest copy was there
 * before the history begins, so its day is not known; the same goes for the copy after one that
 * cannot be read. A chapter's file gets a new name with a new title, but its number is its own for good:
 * the app never gives it to another chapter. Only the drafts in `renumbered` (null: all) are followed instead.
 */
async function firstDaysInHistory(archiveDir, wanted, renumbered) {
  const first = new Map();
  if (wanted.size === 0) return first;
  const dir = path.join(archiveDir, 'history', 'days');
  let names = [];
  try {
    names = (await fsp.readdir(dir)).filter((n) => /^\d{4}-\d{2}-\d{2}.*\.json$/.test(n)).sort();
  } catch {
    return first;
  }
  const chapters = new Map(); // folder of a renumbered draft -> { last: Map(path -> sha), origin: Map(path -> day) }
  const left = new Map(); // name to look for: a path, or a draft's folder and a chapter's number -> [wanted paths]
  const numbered = (rel) => {
    const m = CHAPTER.exec(rel);
    return m && chapterNumber(rel) !== null ? `${m[1]}/#${chapterNumber(rel)}` : rel;
  };
  for (const rel of wanted) {
    const m = CHAPTER.exec(rel);
    if (m && (!renumbered || renumbered.has(m[1]))) chapters.set(m[1], { last: new Map(), origin: new Map() });
    else left.set(numbered(rel), [...(left.get(numbered(rel)) || []), rel]);
  }
  // Two chapters with one number, made on two computers: only the name tells them apart.
  for (const [name, rels] of [...left]) {
    if (rels.length < 2) continue;
    left.delete(name);
    for (const rel of rels) left.set(rel, [rel]);
  }
  const beginning = names.length > 0 ? names[0].slice(0, 10) : null;
  let afterGap = false;
  for (const name of names) {
    if (left.size === 0 && chapters.size === 0) break;
    let rec = null;
    try {
      rec = parse(await fsp.readFile(path.join(dir, name), 'utf8'));
    } catch {
      // handled as unreadable below
    }
    if (!rec || !Array.isArray(rec.files)) {
      afterGap = true;
      continue;
    }
    const day = realDay(rec.day) || realDay(name);
    const known = day !== null && !afterGap && name.slice(0, 10) !== beginning;
    const inCopy = new Map([...chapters.keys()].map((dir) => [dir, new Map()]));
    for (const f of rec.files) {
      const rel = f && typeof f.path === 'string' ? f.path.normalize('NFC') : '';
      for (const name of new Set([rel, numbered(rel)])) {
        for (const found of left.get(name) || []) if (known) first.set(found, day);
        left.delete(name);
      }
      const m = CHAPTER.exec(rel);
      if (m && inCopy.has(m[1])) inCopy.get(m[1]).set(rel, f.words === 0 || f.size === 0 ? null : f.sha256);
    }
    for (const [dir, now] of inCopy) {
      if (now.size === 0) continue; // Not begun yet, or put away for a while.
      const draft = chapters.get(dir);
      for (const [rel, d] of followChapters(draft.last, now, draft.origin, known ? day : null)) draft.origin.set(rel, d);
      draft.last = now;
    }
    afterGap = false;
    await new Promise((resolve) => setImmediate(resolve));
  }

  // The chapters as they are now, which may have got new names since the last copy.
  for (const [dir, draft] of chapters) {
    const files = [...wanted].filter((rel) => CHAPTER.exec(rel)?.[1] === dir);
    const now = new Map(files.map((rel) => [rel, null]));
    if (files.length !== draft.last.size || files.some((rel) => !draft.last.has(rel))) {
      await eachAtOnce(files, async (rel) => {
        const buf = await fsp.readFile(path.join(archiveDir, ...rel.split('/'))).catch(() => null);
        if (buf && buf.toString('utf8').trim()) now.set(rel, crypto.createHash('sha256').update(buf).digest('hex'));
      });
    }
    for (const [rel, day] of followChapters(draft.last, now, draft.origin, null)) if (day) first.set(rel, day);
  }
  return first;
}

/** Entries from Obsidian that had no date, so the import gave them their file's: path -> that date. */
async function datesTakenFromFiles(archiveDir) {
  const taken = new Map();
  const manifest = await readManifest(archiveDir).catch(() => null);
  for (const vault of Object.values((manifest && manifest.vaults) || {})) {
    for (const f of Object.values((vault && vault.files) || {})) {
      if (f && f.dateFromFile) taken.set(f.destRelPath, f.dateFromFile);
      if (f && f.copyDateFromFile) taken.set(f.lastConflictCopy, f.copyDateFromFile);
    }
    for (const [rel, date] of Object.entries((vault && vault.datesFromFiles) || {})) taken.set(rel, date);
  }
  return taken;
}

async function historyKey(archiveDir) {
  const dir = path.join(archiveDir, 'history', 'days');
  try {
    const names = (await fsp.readdir(dir)).filter((n) => n.endsWith('.json')).sort();
    const parts = new Array(names.length);
    await eachAtOnce(names.map((n, i) => [n, i]), async ([n, i]) => {
      const st = await fsp.stat(path.join(dir, n)).catch(() => null);
      parts[i] = st ? `${n}:${st.size}:${Math.round(st.mtimeMs)}` : n;
    });
    return parts.join('|');
  } catch {
    return '';
  }
}

/** Map of graph node id -> day, for everything whose day is really known. */
async function loadKnownDays(archiveDir, idx) {
  let memo = perIndex.get(idx);
  if (!memo) {
    memo = { rawDates: new Map(), history: null, days: null };
    perIndex.set(idx, memo);
  }
  const discoveries = await loadAllDiscoveries(archiveDir);
  const histKey = await historyKey(archiveDir);
  const key = JSON.stringify([
    idx.getRevision(),
    latestToday(),
    histKey,
    discoveries.map((d) => [d.id, d.date]),
  ]);
  if (memo.days && memo.days.key === key) return memo.days.value;

  const db = idx.db;
  const days = new Map();
  const own = new Set(); // ids of records that make ties: marks, entries, agents' work
  const byFile = new Map(); // rel path -> [node ids] still without a day
  const set = (id, day, rel = null) => {
    if (!id || days.has(id)) return;
    if (day) days.set(id, day);
    else if (rel) {
      const ids = byFile.get(rel);
      if (ids) ids.push(id);
      else byFile.set(rel, [id]);
    }
  };

  for (const r of db.prepare('SELECT id, dir_name, raw_meta_json FROM works').all()) {
    const raw = parse(r.raw_meta_json);
    set(r.id, firstDay(raw && raw.acquired), `books/${r.dir_name}/meta.json`);
  }

  for (const r of db.prepare('SELECT id, rel_path, file_name, meta_json FROM linked_notes').all()) {
    const fm = parse(r.meta_json) || {};
    set(r.id, firstDay(fm.created, fm.date, r.file_name), `memory/notes/${r.rel_path}`);
  }

  // Marks without an id of their own are numbered by their place in the list, as the graph does.
  db.prepare('SELECT file_name, seq, id, has_explicit_id, raw_json FROM annotations')
    .all()
    .sort((a, b) => naturalSort(a.file_name, b.file_name) || a.seq - b.seq)
    .forEach((r, i) => {
      const raw = parse(r.raw_json);
      const id = r.has_explicit_id && r.id ? r.id : `a-${String(i + 1).padStart(3, '0')}`;
      own.add(id);
      set(id, firstDay(raw && raw.date));
    });

  const fileTimes = await datesTakenFromFiles(archiveDir);
  const undatedNames = [];
  for (const r of db.prepare('SELECT id, rel_path, file_name, date FROM memories').all()) {
    own.add(r.id);
    if (fileTimes.get(r.rel_path) === r.date) set(r.id, null, r.rel_path);
    else if (realDay(r.file_name)) set(r.id, firstDay(r.date, r.file_name));
    else undatedNames.push(r);
  }
  const entryDates = await readDates(archiveDir, idx, memo, undatedNames.map((r) => r.rel_path), (text) => {
    const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    const line = head && /^date\s*:\s*(.+)$/m.exec(head[1]);
    return line ? line[1] : null;
  });
  for (const r of undatedNames) set(r.id, firstDay(entryDates.get(r.rel_path)), r.rel_path);

  const drafts = db.prepare('SELECT id, dir_name, data_json FROM manuscripts').all();
  const draftDates = await readDates(
    archiveDir, idx, memo,
    drafts.map((r) => `manuscripts/${r.dir_name}/manuscript.json`),
    (text) => {
      const m = parse(text) || {};
      return typeof m.started === 'string' ? m.started : null;
    }
  );
  const chaptersOf = db.prepare('SELECT id, file_name FROM manuscript_chapters WHERE dir_name = ?');
  for (const r of drafts) {
    const rel = `manuscripts/${r.dir_name}/manuscript.json`;
    const started = firstDay(draftDates.get(rel));
    set(r.id, started, rel);
    for (const c of (parse(r.data_json) || {}).characters || []) if (c) set(c.id, started, rel);
    for (const c of chaptersOf.all(r.dir_name)) {
      // Nothing in a draft says when a chapter was begun, only when it was last written: go by the copies.
      set(c.id, null, c.file_name ? `manuscripts/${r.dir_name}/${c.file_name}` : rel);
    }
  }

  const agentRows = db.prepare('SELECT agent_id, file_name, bucket, id FROM agent_memory').all();
  const agentRel = (r) => `memory/agents/${r.agent_id}/${r.file_name}`;
  const agentDates = await readDates(archiveDir, idx, memo, [...new Set(agentRows.map(agentRel))], (text) => {
    const byId = {};
    for (const line of text.split('\n')) {
      const e = line.trim() ? parse(line) : null;
      if (e && typeof e.id === 'string') byId[e.id.trim()] = { date: e.date, created: e.created };
    }
    return byId;
  });
  for (const r of agentRows) {
    own.add(r.id);
    const raw = (agentDates.get(agentRel(r)) || {})[r.id] || {};
    set(r.id, firstDay(...(AGENT_BUCKET_DATES[r.bucket] || ['date']).map((k) => raw[k])));
  }

  const summonRows = db.prepare('SELECT id, file_name, data_json FROM summons').all();
  const summonDates = await readDates(archiveDir, idx, memo, summonRows.map((r) => `summons/${r.file_name}`), (text) => {
    const s = parse(text);
    return s && typeof s.date === 'string' ? s.date : null;
  });
  const crossrefs = new Map(); // 'from to' -> day of the answer that drew the tie
  for (const r of summonRows) {
    own.add(r.id);
    const rel = `summons/${r.file_name}`;
    set(r.id, firstDay(summonDates.get(rel)), rel);
    const refs = ((parse(r.data_json) || {}).residue || {}).crossrefs;
    for (const c of Array.isArray(refs) ? refs : []) {
      if (c && c.from && c.to && !crossrefs.has(`${c.from} ${c.to}`)) crossrefs.set(`${c.from} ${c.to}`, r.id);
    }
  }

  for (const d of discoveries) {
    own.add(d.id);
    set(d.id, firstDay(d.date));
  }

  const wanted = new Set(byFile.keys());
  const renumbered = await draftsFromObsidian(archiveDir);
  const wantedKey = `${histKey}#${[...wanted].join('|')}#${renumbered ? [...renumbered].join('|') : 'any'}`;
  if (!memo.history || memo.history.key !== wantedKey) {
    memo.history = { key: wantedKey, first: await firstDaysInHistory(archiveDir, wanted, renumbered) };
  }
  for (const [rel, ids] of byFile) {
    const day = memo.history.first.get(rel);
    if (day) for (const id of ids) days.set(id, day);
  }

  const workOfText = new Map();
  for (const r of db.prepare('SELECT id, work_id FROM texts').all()) workOfText.set(r.id, r.work_id);

  const value = { days, own, crossrefs, workOfText };
  memo.days = { key, value };
  return value;
}

/** The graph as `getCachedGraph` gives it, with `day` on every node and edge and a `timeline`. */
export async function getGraphTimeline(archiveDir, opts = {}) {
  const graph = await getCachedGraph(archiveDir, opts);
  if (!graph) return null;
  const known = await withArchiveIndex(archiveDir, (idx) => loadKnownDays(archiveDir, idx));

  const dayOf = (id) => {
    if (known.days.has(id)) return known.days.get(id);
    const colon = id.startsWith('note:') ? -1 : id.lastIndexOf(':');
    const work = known.workOfText.get(colon > 0 ? id.slice(0, colon) : id);
    return (work && known.days.get(work)) || null;
  };
  const nodes = graph.nodes.map((n) => ({ ...n, day: dayOf(n.id) }));

  const edges = graph.edges.map((e) => {
    const a = nodes[e.source];
    const b = nodes[e.target];
    // A tie made by a record is as old as the record; any other needs the day of both its ends.
    const maker =
      e.discovery ||
      known.crossrefs.get(`${a.id} ${b.id}`) ||
      (known.own.has(a.id) ? a.id : known.own.has(b.id) ? b.id : null);
    const made = maker ? known.days.get(maker) || null : null;
    const sure = maker ? made !== null : a.day !== null && b.day !== null;
    return { ...e, day: sure ? laterDay(made, laterDay(a.day, b.day)) : null };
  });

  const days = [...new Set([...nodes, ...edges].map((x) => x.day).filter(Boolean))].sort();
  const dated = (list) => list.reduce((n, x) => n + (x.day ? 1 : 0), 0);
  const datedNodes = dated(nodes);
  const datedEdges = dated(edges);
  return {
    ...graph,
    nodes,
    edges,
    timeline: {
      days,
      firstDay: days[0] || null,
      lastDay: days[days.length - 1] || null,
      datedNodes,
      unknownNodes: nodes.length - datedNodes,
      datedEdges,
      unknownEdges: edges.length - datedEdges,
    },
  };
}
