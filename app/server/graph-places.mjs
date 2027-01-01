// Cached node/land places for a graph (`.alexandria/graph/<graph>-places.json`) and folder-rename
// follow-through for the writer's own Atlas overrides in `state.json` (key `atlas`: `{ moved, colours, shut }`).
import fs from 'node:fs/promises';
import path from 'node:path';
import { withArchiveIndex } from './archive.mjs';
import { loadAllDiscoveries } from './connections/store.mjs';
import { atomicWriteJson, ensureDir } from './fs-atomic.mjs';
import { httpError } from './http.mjs';
import { INDEX_DIR_NAME, cachedManuscript } from './index-db.mjs';
import { archiveQueueKey, enqueueWrite, updateStateKey } from './writes.mjs';

export const MOST_BYTES = 4 * 1024 * 1024;
const GRAPHS = new Set(['atlas', 'celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function fileOf(archiveDir, graph) {
  if (typeof graph !== 'string' || !GRAPHS.has(graph)) {
    throw httpError(400, 'There is no such graph.');
  }
  return path.join(archiveDir, INDEX_DIR_NAME, 'graph', `${graph}-places.json`);
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function cleanFolderPath(raw) {
  return typeof raw === 'string'
    ? raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/')
    : '';
}

/** Validate and normalize a `{ nodes, lands, view }` places payload. Throws 400 on any invalid or non-finite entry. */
export function normalizePlaces(body) {
  if (!isPlainObject(body)) {
    throw httpError(400, 'Places must be a JSON object.');
  }

  const nodes = {};
  if (body.nodes !== undefined) {
    if (!isPlainObject(body.nodes)) {
      throw httpError(400, 'nodes must be an object.');
    }
    for (const [k, v] of Object.entries(body.nodes)) {
      if (FORBIDDEN_KEYS.has(k) || !k) {
        throw httpError(400, 'Invalid node id in places.');
      }
      if (!Array.isArray(v) || v.length !== 2 || !isFiniteNum(v[0]) || !isFiniteNum(v[1])) {
        throw httpError(400, 'Each node place must be [x, y] with finite numbers.');
      }
      nodes[k] = [v[0], v[1]];
    }
  }

  const lands = {};
  if (body.lands !== undefined) {
    if (!isPlainObject(body.lands)) {
      throw httpError(400, 'lands must be an object.');
    }
    for (const [k, v] of Object.entries(body.lands)) {
      if (FORBIDDEN_KEYS.has(k)) {
        throw httpError(400, 'Invalid land id in places.');
      }
      if (
        !Array.isArray(v) ||
        v.length !== 3 ||
        !isFiniteNum(v[0]) ||
        !isFiniteNum(v[1]) ||
        !(typeof v[2] === 'boolean' || v[2] === 0 || v[2] === 1)
      ) {
        throw httpError(400, 'Each land place must be [x, y, pinned] with finite numbers.');
      }
      lands[k] = [v[0], v[1], Boolean(v[2])];
    }
  }

  let view = null;
  if (body.view !== undefined && body.view !== null) {
    if (!isPlainObject(body.view)) {
      throw httpError(400, 'view must be an object or null.');
    }
    view = {};
    for (const [k, v] of Object.entries(body.view)) {
      if (FORBIDDEN_KEYS.has(k)) {
        throw httpError(400, 'Invalid key in view.');
      }
      if (!isFiniteNum(v)) {
        throw httpError(400, 'view values must be finite numbers.');
      }
      view[k] = v;
    }
  }

  const out = { nodes, lands, view };
  if (body.tidied !== undefined) out.tidied = Boolean(body.tidied);
  if (body.hues !== undefined && body.hues !== null) {
    if (!isPlainObject(body.hues)) {
      throw httpError(400, 'hues must be an object.');
    }
    const hues = {};
    for (const [theme, byLand] of Object.entries(body.hues)) {
      if (FORBIDDEN_KEYS.has(theme) || !theme || !isPlainObject(byLand)) {
        throw httpError(400, 'Invalid theme entry in hues.');
      }
      const cleanMap = {};
      for (const [landId, fam] of Object.entries(byLand)) {
        if (FORBIDDEN_KEYS.has(landId) || !landId || typeof fam !== 'string' || !fam || fam.length > 32) {
          throw httpError(400, 'Invalid land hue entry in places.');
        }
        cleanMap[landId] = fam;
      }
      if (Object.keys(cleanMap).length) hues[theme] = cleanMap;
    }
    if (Object.keys(hues).length) out.hues = hues;
  }
  return out;
}

async function loadLiveIds(archiveDir) {
  const [discoveries, indexed] = await Promise.all([
    loadAllDiscoveries(archiveDir).catch(() => []),
    withArchiveIndex(archiveDir, async (idx) => {
      if (idx.isColdIndexing()) await idx.waitForColdIndex();
      await idx.sync();
      const db = idx.db;
      const liveNodes = new Set();
      const liveTextIds = new Set();
      const liveLands = new Set();
      const realTopFolders = new Set();

      for (const r of db.prepare('SELECT id, folder FROM linked_notes').all()) {
        liveNodes.add(r.id);
        const fp = cleanFolderPath(r.folder);
        if (!fp) {
          liveLands.add('.');
        } else {
          const segs = fp.split('/').filter(Boolean);
          if (segs[0]) realTopFolders.add(segs[0]);
          let acc = '';
          for (const seg of segs) {
            acc = acc ? `${acc}/${seg}` : seg;
            liveLands.add(acc);
          }
        }
      }

      const workRows = db.prepare('SELECT id FROM works').all();
      for (const r of workRows) liveNodes.add(r.id);
      if (workRows.length > 0) {
        liveLands.add(realTopFolders.has('Books') ? '::books' : 'Books');
        liveLands.add('Books');
      }

      for (const r of db.prepare('SELECT id FROM texts').all()) {
        liveNodes.add(r.id);
        liveTextIds.add(r.id);
      }

      const msRows = db.prepare('SELECT data_json FROM manuscripts').all();
      for (const r of msRows) {
        try {
          const m = cachedManuscript(r.data_json);
          if (m && m.id) liveNodes.add(m.id);
          for (const c of (m && m.characters) || []) {
            if (c && c.id) liveNodes.add(c.id);
          }
        } catch {}
      }
      for (const r of db.prepare('SELECT data_json FROM manuscript_chapters').all()) {
        try {
          const ch = JSON.parse(r.data_json);
          if (ch && ch.id) liveNodes.add(ch.id);
        } catch {}
      }
      if (msRows.length > 0) {
        liveLands.add(realTopFolders.has('Drafts') ? '::drafts' : 'Drafts');
        liveLands.add('Drafts');
      }

      const annRows = db.prepare('SELECT id, has_explicit_id, work_id FROM annotations').all();
      let idxSeq = 0;
      for (const r of annRows) {
        idxSeq++;
        liveNodes.add(r.has_explicit_id && r.id ? r.id : `a-${String(idxSeq).padStart(3, '0')}`);
        if (!r.work_id) liveLands.add('.');
      }

      const memRows = db.prepare('SELECT id FROM memories').all();
      for (const r of memRows) liveNodes.add(r.id);
      if (memRows.length > 0) {
        liveLands.add(realTopFolders.has('Daybook') ? '::daybook' : 'Daybook');
        liveLands.add('Daybook');
      }

      for (const r of db.prepare('SELECT id FROM summons').all()) {
        liveNodes.add(r.id);
      }

      return { liveNodes, liveTextIds, liveLands };
    }),
  ]);

  for (const d of discoveries || []) {
    if (d && d.id && d.status !== 'dismissed') indexed.liveNodes.add(d.id);
  }
  return indexed;
}

function nodeStillExists(id, liveNodes, liveTextIds) {
  if (liveNodes.has(id)) return true;
  if (!id.startsWith('note:')) {
    const colon = id.lastIndexOf(':');
    if (colon > 0 && liveTextIds.has(id.slice(0, colon))) return true;
  }
  return false;
}

/** Read cached places for `graph`, dropping any node or land id that no longer exists in the archive. Returns null when absent. */
export async function getPlaces(archiveDir, graph) {
  const file = fileOf(archiveDir, graph);
  let raw;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  let parsed;
  try {
    parsed = normalizePlaces(JSON.parse(raw));
  } catch {
    return null;
  }

  const nodeKeys = Object.keys(parsed.nodes);
  const landKeys = Object.keys(parsed.lands);
  if (nodeKeys.length === 0 && landKeys.length === 0) {
    return parsed;
  }

  const { liveNodes, liveTextIds, liveLands } = await loadLiveIds(archiveDir);
  const nodes = {};
  let dropped = false;
  for (const k of nodeKeys) {
    if (nodeStillExists(k, liveNodes, liveTextIds)) nodes[k] = parsed.nodes[k];
    else dropped = true;
  }
  const lands = {};
  for (const k of landKeys) {
    if (liveLands.has(k)) lands[k] = parsed.lands[k];
    else dropped = true;
  }

  let hues = parsed.hues;
  if (hues && isPlainObject(hues)) {
    const nextHues = {};
    for (const [theme, byLand] of Object.entries(hues)) {
      const keptTheme = {};
      for (const [landId, fam] of Object.entries(byLand)) {
        if (liveLands.has(landId)) keptTheme[landId] = fam;
        else dropped = true;
      }
      if (Object.keys(keptTheme).length) nextHues[theme] = keptTheme;
    }
    hues = Object.keys(nextHues).length ? nextHues : undefined;
  }

  const out = {
    nodes,
    lands,
    view: parsed.view,
    ...(parsed.tidied !== undefined ? { tidied: parsed.tidied } : {}),
    ...(hues ? { hues } : {}),
  };
  if (dropped) {
    // Keep the on-disk cache tidy without blocking or failing the GET.
    enqueueWrite(archiveQueueKey(archiveDir, `graph-places:${graph}`), async () => {
      await ensureDir(path.dirname(file));
      await atomicWriteJson(file, out);
    }).catch(() => {});
  }
  return out;
}

/** Atomically write validated `{ nodes, lands, view }` places cache for `graph`. */
export async function keepPlaces(archiveDir, graph, body) {
  const file = fileOf(archiveDir, graph);
  const clean = normalizePlaces(body);
  await enqueueWrite(archiveQueueKey(archiveDir, `graph-places:${graph}`), async () => {
    await ensureDir(path.dirname(file));
    await atomicWriteJson(file, clean);
  });
  return clean;
}

function rekeyPath(p, from, to) {
  if (typeof p !== 'string') return p;
  if (p === from) return to;
  if (p.startsWith(`${from}/`)) return `${to}${p.slice(from.length)}`;
  return p;
}

function rekeyFolderMap(map, from, to) {
  if (!isPlainObject(map)) return { value: map, changed: false };
  let changed = false;
  const untouched = [];
  const moved = [];
  for (const [k, v] of Object.entries(map)) {
    const nextK = rekeyPath(k, from, to);
    if (nextK !== k) {
      changed = true;
      moved.push([nextK, v]);
    } else {
      untouched.push([k, v]);
    }
  }
  if (!changed) return { value: map, changed: false };
  const out = {};
  for (const [k, v] of untouched) out[k] = v;
  for (const [k, v] of moved) out[k] = v;
  return { value: out, changed: true };
}

function rekeyShut(shut, from, to) {
  if (Array.isArray(shut)) {
    let changed = false;
    const seen = new Set();
    const out = [];
    for (const item of shut) {
      const next = rekeyPath(item, from, to);
      if (next !== item) changed = true;
      if (typeof next === 'string' && !seen.has(next)) {
        seen.add(next);
        out.push(next);
      } else if (typeof next !== 'string') {
        out.push(next);
      }
    }
    return { value: changed ? out : shut, changed };
  }
  return rekeyFolderMap(shut, from, to);
}

/**
 * Pure helper: move folder entries inside `state.atlas` (`{ moved, colours, shut }`)
 * from `fromRaw` to `toRaw` (including nested subfolders). Returns `{ value, changed }`.
 */
export function renameAtlasEntries(atlas, fromRaw, toRaw) {
  const from = cleanFolderPath(fromRaw);
  const to = cleanFolderPath(toRaw);
  if (!isPlainObject(atlas) || !from || !to || from === to) {
    return { value: atlas, changed: false };
  }
  const movedRes = rekeyFolderMap(atlas.moved, from, to);
  const coloursRes = rekeyFolderMap(atlas.colours, from, to);
  const familiesRes = rekeyFolderMap(atlas.colourFamilies, from, to);
  const shutRes = rekeyShut(atlas.shut, from, to);
  if (!movedRes.changed && !coloursRes.changed && !familiesRes.changed && !shutRes.changed) {
    return { value: atlas, changed: false };
  }
  return {
    changed: true,
    value: {
      ...atlas,
      ...(atlas.moved !== undefined ? { moved: movedRes.value } : {}),
      ...(atlas.colours !== undefined ? { colours: coloursRes.value } : {}),
      ...(atlas.colourFamilies !== undefined ? { colourFamilies: familiesRes.value } : {}),
      ...(atlas.shut !== undefined ? { shut: shutRes.value } : {}),
    },
  };
}

/**
 * Follow a renamed note folder in both `state.json` (key `atlas`: `{ moved, colours, shut }`)
 * and the cached `.alexandria/graph/atlas-places.json` file if present.
 * Returns `true` if `state.json` was updated.
 */
export async function followAtlasFolderRename(archiveDir, fromRaw, toRaw) {
  const from = cleanFolderPath(fromRaw);
  const to = cleanFolderPath(toRaw);
  if (!from || !to || from === to) return false;

  const stateResult = await updateStateKey(archiveDir, 'atlas', (cur) => {
    const res = renameAtlasEntries(cur, from, to);
    return res.changed ? res.value : cur;
  });

  // Also rekey cached `.alexandria/graph/atlas-places.json` if present so moved lands/notes keep their places.
  const file = fileOf(archiveDir, 'atlas');
  await enqueueWrite(archiveQueueKey(archiveDir, 'graph-places:atlas'), async () => {
    let raw;
    try {
      raw = await fs.readFile(file, 'utf8');
    } catch {
      return;
    }
    let parsed;
    try {
      parsed = normalizePlaces(JSON.parse(raw));
    } catch {
      return;
    }
    const landsRes = rekeyFolderMap(parsed.lands, from, to);
    let nodesChanged = false;
    const notePrefix = `note:${from}/`;
    const nextNodes = {};
    const movedNodes = [];
    for (const [k, v] of Object.entries(parsed.nodes)) {
      if (k.startsWith(notePrefix)) {
        nodesChanged = true;
        movedNodes.push([`note:${to}/${k.slice(notePrefix.length)}`, v]);
      } else {
        nextNodes[k] = v;
      }
    }
    for (const [k, v] of movedNodes) nextNodes[k] = v;
    let huesChanged = false;
    let nextHues = parsed.hues;
    if (parsed.hues && isPlainObject(parsed.hues)) {
      const updated = {};
      for (const [theme, byLand] of Object.entries(parsed.hues)) {
        const res = rekeyFolderMap(byLand, from, to);
        if (res.changed) huesChanged = true;
        updated[theme] = res.value;
      }
      if (huesChanged) nextHues = updated;
    }
    if (!landsRes.changed && !nodesChanged && !huesChanged) return;
    await atomicWriteJson(file, {
      nodes: nodesChanged ? nextNodes : parsed.nodes,
      lands: landsRes.value,
      view: parsed.view,
      ...(parsed.tidied !== undefined ? { tidied: parsed.tidied } : {}),
      ...(nextHues ? { hues: nextHues } : {}),
    });
  }).catch(() => {});

  return Boolean(stateResult && stateResult.changed);
}
