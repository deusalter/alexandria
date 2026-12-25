// When things came into the archive: the day of every node and tie in the graph, for playing it through time.
//
// Only days that are really known. A day comes from the thing's own record, else from the first
// daily copy in history/days/ that holds its file. Elsewhere in the app a missing date is filled in
// with today or with the file's own time; those stand-ins are never used here: such a thing has no
// day (null) and is there from the start.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { withArchiveIndex } from './archive.mjs';
import { loadAllDiscoveries } from './connections/store.mjs';
import { getCachedGraph } from './graph-cache.mjs';
import { dayReader } from './history/engine.mjs';
import { COPY, copiesInOrder, daysOfCopies, draftsFromObsidian, latestToday, namesWithoutNumber, realDay } from './history/first-days.mjs';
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

/** The first day of each wanted file, as the daily copies tell it (history/first-days.mjs). */
async function firstDaysInHistory(archiveDir, wanted, renumbered) {
  const first = new Map();
  if (wanted.size === 0) return first;
  const dir = path.join(archiveDir, 'history', 'days');
  const names = await fsp.readdir(dir).then((all) => all.filter((n) => COPY.test(n)), () => []);
  if (names.length === 0) return first;
  const days = daysOfCopies(renumbered);
  const asKept = await dayReader(archiveDir);
  const read = async (name) => {
    const day = await fsp.readFile(path.join(dir, name), 'utf8').then(parse, () => null);
    return Array.isArray(day?.files) ? asKept(day) : day;
  };
  for await (const [name, rec] of copiesInOrder(names, read)) days.copy(name, rec);
  // The files as they are now, which may have got new names since the last copy.
  const files = new Map([...wanted].map((rel) => [rel, null]));
  const former = await namesWithoutNumber(archiveDir, wanted);
  await eachAtOnce(days.toRead(files, former), async (rel) => {
    const buf = await fsp.readFile(path.join(archiveDir, ...rel.split('/'))).catch(() => null);
    if (buf && buf.toString('utf8').trim()) files.set(rel, crypto.createHash('sha256').update(buf).digest('hex'));
  });
  const isGone = (rel) => {
    try {
      // Windows and macOS find a file under its old name too when only capitals have changed.
      const real = fs.realpathSync.native(path.join(archiveDir, ...rel.split('/'))).split(path.sep).join('/').normalize('NFC');
      return real.toLowerCase().endsWith(`/${rel.toLowerCase()}`) && !real.endsWith(`/${rel}`);
    } catch {
      return true;
    }
  };
  for (const [rel, since] of days.now(files, { former, isGone })) if (realDay(since)) first.set(rel, realDay(since));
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
    // What was forgotten changes what the days say, also before it is taken out of them.
    const forgotten = await fsp.readdir(path.join(archiveDir, 'history', 'forgotten')).catch(() => []);
    return [...parts, ...forgotten.sort()].join('|');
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
