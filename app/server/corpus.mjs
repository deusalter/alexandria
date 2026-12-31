import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate as yieldToRequests } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { loadArchive, withArchiveIndex } from './archive.mjs';
import { loadAllDiscoveries } from './connections/store.mjs';
import { todayIso, wordCount } from './fs-atomic.mjs';
import { buildClientGraphSource } from './graph-real.mjs';
import { lastArchiveEvent } from './events.mjs';
import { VERSION } from './version.mjs';
import { WORDS } from './sync/removed.mjs';

let graphCacheModPromise = null;
const loadGraphCache = () => (graphCacheModPromise ||= import('./graph-cache.mjs'));

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_PATH = path.resolve(HERE, 'client-runtime.js');

let cachedRuntimeSource = null;
const GRAPH_SCRIPT_TTL_MS = 30000;
let graphScriptCache = null; // { dir, sig, script, timer }

function setGraphScriptCache(dir, sig, script) {
  if (graphScriptCache && graphScriptCache.timer) {
    clearTimeout(graphScriptCache.timer);
  }
  const timer = setTimeout(() => {
    if (graphScriptCache && graphScriptCache.dir === dir && graphScriptCache.sig === sig) {
      graphScriptCache = null;
    }
  }, GRAPH_SCRIPT_TTL_MS);
  if (typeof timer.unref === 'function') timer.unref();
  graphScriptCache = { dir, sig, script, timer };
}

function getRuntimeSource() {
  if (cachedRuntimeSource === null) {
    cachedRuntimeSource = fs.readFileSync(RUNTIME_PATH, 'utf8');
  }
  return cachedRuntimeSource;
}

function sum(xs, fn) {
  let total = 0;
  for (const x of xs) total += fn(x);
  return total;
}

function countBy(xs, fn) {
  const out = {};
  for (const x of xs) {
    const k = fn(x);
    if (k == null) continue;
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

function isIsoDate(val) {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val);
}

function collectEarliestDate(archive, fallback) {
  const dates = [];
  const push = (d) => {
    if (isIsoDate(d)) dates.push(d.slice(0, 10));
  };
  for (const w of archive.works) push(w.acquired);
  for (const a of archive.annotations) push(a.date);
  for (const ms of archive.manuscripts) {
    push(ms.started);
    for (const ch of ms.chapters || []) push(ch.lastEdited);
  }
  for (const h of archive.memories) push(h.date);
  for (const s of archive.summons) push(s.date);
  for (const mem of Object.values(archive.agentMemory || {})) {
    for (const x of mem.understanding || []) push(x.updated);
    for (const x of mem.interpretations || []) push(x.date);
    for (const x of mem.hypotheses || []) push(x.created);
    for (const x of mem.research || []) push(x.date);
  }
  dates.sort();
  return dates.length ? dates[0] : fallback;
}

function resolveDefaults(archive) {
  const { works, texts, manuscripts, state } = archive;
  const st = state && typeof state === 'object' ? state : {};
  const stDef = st.defaults && typeof st.defaults === 'object' ? st.defaults : {};

  const workIds = new Set(works.map((w) => w.id));
  const textIds = new Set(texts.map((t) => t.id));
  const msIds = new Set(manuscripts.map((m) => m.id));
  const chapterIds = new Set();
  for (const ms of manuscripts) {
    for (const ch of ms.chapters || []) chapterIds.add(ch.id);
  }

  const pick = (candidates, validSet) => {
    for (const c of candidates) {
      if (typeof c === 'string' && validSet.has(c)) return c;
    }
    return null;
  };

  let defaultWork = pick([st.lastWork, stDef.work, st.libSel], workIds);
  if (!defaultWork && works.length) defaultWork = works[0].id;

  let defaultText = pick([st.lastText, stDef.text, st['last.reader']], textIds);
  if (!defaultText && archive.verifiedLastText) {
    defaultText = archive.verifiedLastText;
  }
  if (!defaultText && defaultWork) {
    const w = works.find((x) => x.id === defaultWork);
    if (w && w.startTextId && (textIds.size === 0 || textIds.has(w.startTextId))) {
      defaultText = w.startTextId;
    } else if (w && w.anchorTexts && w.anchorTexts.length && (textIds.size === 0 || textIds.has(w.anchorTexts[0]))) {
      defaultText = w.anchorTexts[0];
    }
  }
  if (!defaultText && texts.length) defaultText = texts[0].id;

  let defaultManuscript = pick([st.lastManuscript, stDef.manuscript], msIds);
  if (!defaultManuscript && manuscripts.length) defaultManuscript = manuscripts[0].id;

  let defaultChapter = pick([st.lastChapter, stDef.chapter, st['last.studio']], chapterIds);
  if (!defaultChapter && defaultManuscript) {
    const ms = manuscripts.find((m) => m.id === defaultManuscript);
    if (ms && ms.chapters && ms.chapters.length) {
      const preferred = ms.chapters.find((c) => c.hasFullText || (c.text && c.text.length)) || ms.chapters[0];
      defaultChapter = preferred ? preferred.id : null;
    }
  }
  if (!defaultChapter) {
    for (const ms of manuscripts) {
      if (ms.chapters && ms.chapters.length) {
        defaultChapter = ms.chapters[0].id;
        break;
      }
    }
  }

  return {
    work: defaultWork,
    text: defaultText,
    manuscript: defaultManuscript,
    chapter: defaultChapter,
  };
}

function buildAgents(since) {
  return [
    {
      id: 'claude',
      name: 'Claude Code',
      handle: '@claude',
      short: 'Claude',
      since,
    },
    {
      id: 'codex',
      name: 'Codex',
      handle: '@codex',
      short: 'Codex',
      since,
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      handle: '@antigravity',
      short: 'Antigravity',
      since,
    },
  ];
}

/**
 * Build the complete window.ALEXANDRIA data payload from the real archive on disk.
 */
export async function buildCorpusData(archiveDir, opts = {}) {
  const includeBlocks = opts.includeBlocks !== false;
  const includeTexts = opts.includeTexts !== undefined ? Boolean(opts.includeTexts) : includeBlocks;
  const sync = opts.sync !== false;
  const heard = lastArchiveEvent(archiveDir); // asked before anything is read: a change made meanwhile is told of again
  const archive = await loadArchive(archiveDir, { includeBlocks, includeTexts, sync });
  const { works, texts, annotations, manuscripts, memories, summons } = archive;

  const today = todayIso();
  const discoveries = Array.isArray(opts.discoveries) ? opts.discoveries : await loadAllDiscoveries(archiveDir);
  const earliest = collectEarliestDate({ ...archive, discoveries }, today);
  const defaults = resolveDefaults(archive), words = await fs.promises.stat(path.join(archiveDir, WORDS)).then((s) => s.size > 0, () => false); // their page is offered to nobody who has none
  const motifs = [];
  const agents = buildAgents(earliest);

  const allChapters = manuscripts.flatMap((ms) => ms.chapters || []);
  const totalTexts = typeof archive.totalTextCount === 'number' ? archive.totalTextCount : texts.length;
  const totalTextBlocks = typeof archive.totalTextBlocks === 'number'
    ? archive.totalTextBlocks
    : sum(texts, (t) => (typeof t.blockCount === 'number' ? t.blockCount : (t.blocks || []).length));
  const totalTextWords = typeof archive.totalTextWords === 'number'
    ? archive.totalTextWords
    : sum(texts, (t) => t.words || 0);
  const annCountsByText = countBy(annotations, (a) => a.textId);
  const annotationsByText = includeTexts
    ? Object.fromEntries(texts.map((t) => [t.id, annCountsByText[t.id] || 0]))
    : annCountsByText;

  const counts = {
    works: works.length,
    worksQuotable: works.filter((w) => w.quotable).length,
    authors: new Set(works.map((w) => w.author).filter(Boolean)).size,
    passages: sum(works, (w) => (w.passages || []).length),
    texts: totalTexts,
    textBlocks: totalTextBlocks,
    textFootnotes: sum(texts, (t) => (t.footnotes || []).length),
    textWords: totalTextWords,
    manuscripts: manuscripts.length,
    chapters: allChapters.length,
    chaptersFullText: allChapters.filter((c) => c.hasFullText || (c.text && c.text.length)).length,
    chaptersWithOpening: allChapters.filter((c) => c.opening && c.opening.length).length,
    manuscriptWords: sum(manuscripts, (ms) => ms.words || 0),
    manuscriptWordsInCorpus: sum(allChapters, (c) => wordCount(c.text || c.opening || [])),
    characters: sum(manuscripts, (ms) => (ms.characters || []).length),
    commits: sum(manuscripts, (ms) => (ms.repo && ms.repo.commits) || 0),
    motifs: motifs.length,
    annotations: annotations.length,
    annotationsByKind: countBy(annotations, (a) => a.kind),
    annotationsByText,
    memories: memories.length,
    memoriesByKind: countBy(memories, (h) => h.kind),
    memoryWords: sum(memories, (h) => h.words || 0),
    agents: agents.length,
    summons: summons.length,
    summonsByAgent: countBy(summons, (s) => s.agent),
    discoveries: discoveries.length,
    discoveriesByStatus: countBy(discoveries, (d) => d.status),
    discoveriesByKind: countBy(discoveries, (d) => d.kind),
    discoveriesByAgent: countBy(discoveries, (d) => d.agent),
  };

  return {
    meta: {
      name: 'Alexandria',
      version: VERSION,
      live: true,
      ...(heard ? { heard } : {}),
      textOnDemand: !includeBlocks,
      chaptersOnDemand: !includeTexts,
      graphOnDemand: !includeBlocks,
      ...(archive.indexing && archive.indexing.active ? { indexing: archive.indexing } : {}),
      ...(words ? { words } : {}),
      today,
      earliest,
      alexandriaSince: earliest,
      generated: today,
      defaults,
      owner: {
        id: 'owner',
        name: 'You',
        fullName: 'You',
        initials: '',
        oneLine: '',
        biography: [],
        habits: [],
        publications: [],
      },
      correspondents: [],
      provenance: {
        book: { label: 'The book', note: 'Words from an imported book.' },
        human: { label: 'Yours', note: 'Your own words: manuscripts, annotations, memory. Never rewritten.' },
        claude: { label: 'Claude Code', note: 'Agent memory and responses, @claude.' },
        codex: { label: 'Codex', note: 'Agent memory and responses, @codex.' },
        antigravity: { label: 'Antigravity', note: 'Agent memory and responses, @antigravity.' },
        correspondent: { label: 'Correspondent', note: 'Words received from a correspondent.' },
      },
      counts,
    },
    motifs,
    works,
    texts,
    linkedNotes: [],
    manuscripts,
    annotations,
    memories,
    agents,
    summons,
    discoveries,
  };
}

function serializeSafeJson(data) {
  return JSON.stringify(data)
    .replace(/<\//g, '<\\/')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function serializeJsonLiteral(rawJson) {
  return JSON.stringify(rawJson)
    .replace(/<\//g, '<\\/')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Build the classic browser script for GET /api/corpus.js.
 */
export async function buildCorpusScript(archiveDir, opts = {}) {
  const mode = String(opts.mode || '').toLowerCase();
  const isGraphMode = mode === 'graph';
  const includeBlocks = isGraphMode ? false : opts.includeBlocks !== false;
  const includeTexts = isGraphMode
    ? false
    : (opts.includeTexts !== undefined ? Boolean(opts.includeTexts) : includeBlocks);
  const includeGraph = isGraphMode
    ? true
    : (opts.includeGraph !== undefined ? Boolean(opts.includeGraph) : includeBlocks);

  if (isGraphMode) {
    const resolvedDir = path.resolve(archiveDir);
    const [currentRev, rawDiscoveries] = await Promise.all([
      withArchiveIndex(archiveDir, async (idx) => {
        await idx.sync();
        return idx.getRevision();
      }),
      loadAllDiscoveries(archiveDir),
    ]);
    const discPayload = rawDiscoveries && rawDiscoveries.length ? JSON.stringify(rawDiscoveries) : '';
    const discHash = discPayload
      ? crypto.createHash('sha1').update(discPayload).digest('hex').slice(0, 12)
      : '';
    const cacheSig = `${currentRev}:${discHash}`;
    if (graphScriptCache && graphScriptCache.dir === resolvedDir && graphScriptCache.sig === cacheSig) {
      return graphScriptCache.script;
    }
    const [data, { getCachedGraph, loadGraphLinkedNotes, loadGraphNodeTexts }] = await Promise.all([
      buildCorpusData(archiveDir, { includeBlocks: false, includeTexts: false, sync: false, discoveries: rawDiscoveries }),
      loadGraphCache(),
    ]);
    const runtime = getRuntimeSource();
    // A fresh graph arrives as bytes. Give pending requests a turn between
    // saving the worker result and looking up the first openings; reuse the
    // encoded JSON bytes directly without parsing/re-stringifying on SQLite hits.
    const built = await getCachedGraph(archiveDir, { seed: 1, encoded: true, skipSync: true });
    await yieldToRequests();
    const isBuf = Buffer.isBuffer(built);
    const precomputedJson = isBuf ? built.toString('utf8') : null;
    let parsedGraphPromise = isBuf ? null : Promise.resolve(built);
    // Decode at most once on a cache miss, yielding right after JSON.parse so pending
    // requests never wait behind both graph decoding and the SQLite openings lookups.
    const resolveGraph = () => (parsedGraphPromise ??= (async () => {
      await Promise.resolve();
      const parsed = JSON.parse(precomputedJson);
      await yieldToRequests();
      return parsed;
    })());
    const [graphTexts, graphLinkedNotes] = await Promise.all([
      loadGraphNodeTexts(archiveDir, resolveGraph),
      loadGraphLinkedNotes(archiveDir, resolveGraph),
    ]);
    await yieldToRequests();
    // Merge graph node texts (with openings & full marked blocks/footnotes) into lean data.texts
    const existingById = new Map(data.texts.map((t) => [t.id, t]));
    for (const gt of graphTexts) {
      existingById.set(gt.id, gt);
    }
    data.texts = [...existingById.values()];
    data.linkedNotes = graphLinkedNotes;
    data.meta.graphOnDemand = false;
    const graphSource = buildClientGraphSource(data, precomputedJson != null ? { precomputedJson } : { precomputed: built });
    await yieldToRequests();
    const json = JSON.stringify(data);
    const script = `(function (root) {
  'use strict';
  var A = JSON.parse(${serializeJsonLiteral(json)});

${runtime}
${graphSource}
  root.ALEXANDRIA = A;
  if (typeof module !== 'undefined' && module.exports) module.exports = A;
})(typeof window !== 'undefined' ? window : globalThis);
`;
    setGraphScriptCache(resolvedDir, cacheSig, script);
    return script;
  }

  const data = await buildCorpusData(archiveDir, { includeBlocks, includeTexts });
  const runtime = getRuntimeSource();
  let graphSource;
  if (includeGraph) {
    const { getCachedGraph } = await loadGraphCache();
    graphSource = buildClientGraphSource(data, { precomputed: await getCachedGraph(archiveDir, { seed: 1 }) });
  } else {
    graphSource = buildClientGraphSource(data, { lazy: true });
  }
  const json = serializeSafeJson(data);

  return `(function (root) {
  'use strict';
  var A = ${json};

${runtime}
${graphSource}
  root.ALEXANDRIA = A;
  if (typeof module !== 'undefined' && module.exports) module.exports = A;
})(typeof window !== 'undefined' ? window : globalThis);
`;
}
