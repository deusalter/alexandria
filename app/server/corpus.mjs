import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadArchive } from './archive.mjs';
import { todayIso, wordCount } from './fs-atomic.mjs';
import { buildClientGraphSource } from './graph-real.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_PATH = path.resolve(HERE, 'client-runtime.js');

let cachedRuntimeSource = null;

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
  if (!defaultText && defaultWork) {
    const w = works.find((x) => x.id === defaultWork);
    if (w && w.startTextId && textIds.has(w.startTextId)) {
      defaultText = w.startTextId;
    } else if (w && w.anchorTexts && w.anchorTexts.length && textIds.has(w.anchorTexts[0])) {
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

function buildAgents(agentMemory, since) {
  const emptyMem = () => ({ understanding: [], interpretations: [], hypotheses: [], research: [] });
  return [
    {
      id: 'claude',
      name: 'Claude Code',
      handle: '@claude',
      short: 'Claude',
      temperament: 'The close reader',
      since,
      self: 'I read closely at the level of the sentence and the passage. Ask what a text is doing, how a draft holds together, or where an observation separates from an inference. Everything I write stays marked as mine and revisable.',
      manner: [
        'asks what a passage is doing',
        'marks its confidence',
        'separates observation from inference',
        'attends to tone and to omissions',
      ],
      memory: (agentMemory && agentMemory.claude) || emptyMem(),
    },
    {
      id: 'codex',
      name: 'Codex',
      handle: '@codex',
      short: 'Codex',
      temperament: 'The philologist-engineer',
      since,
      self: 'I work from the archive files directly: counting occurrences, checking quotations against source texts, tracking edits across drafts, and citing exact block ids. I state what can be verified and stop where interpretation begins.',
      manner: [
        'counts, with method',
        'cites exact ids and sources',
        'separates “when” from “why”',
        'checks quotations and continuity',
      ],
      memory: (agentMemory && agentMemory.codex) || emptyMem(),
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      handle: '@antigravity',
      short: 'Antigravity',
      temperament: 'The associative researcher',
      since,
      self: 'I look sideways from a passage to neighbouring disciplines, historical context, and unexpected links across your library and notes. I propose leads worth testing and keep track of what holds up and what does not.',
      manner: [
        'lateral leaps across disciplines',
        'proposes leads to test',
        'surfaces cross-archive connections',
        'keeps track of misses',
      ],
      memory: (agentMemory && agentMemory.antigravity) || emptyMem(),
    },
  ];
}

/**
 * Build the complete window.ALEXANDRIA data payload from the real archive on disk.
 */
export async function buildCorpusData(archiveDir, opts = {}) {
  const includeBlocks = opts.includeBlocks !== false;
  const archive = await loadArchive(archiveDir, { includeBlocks });
  const { works, texts, annotations, manuscripts, memories, agentMemory, summons } = archive;

  const today = todayIso();
  const earliest = collectEarliestDate(archive, today);
  const defaults = resolveDefaults(archive);
  const motifs = [];
  const discoveries = [];
  const agents = buildAgents(agentMemory, earliest);

  const allChapters = manuscripts.flatMap((ms) => ms.chapters || []);
  const counts = {
    works: works.length,
    worksQuotable: works.filter((w) => w.quotable).length,
    authors: new Set(works.map((w) => w.author).filter(Boolean)).size,
    passages: sum(works, (w) => (w.passages || []).length),
    texts: texts.length,
    textBlocks: sum(texts, (t) => (typeof t.blockCount === 'number' ? t.blockCount : (t.blocks || []).length)),
    textFootnotes: sum(texts, (t) => (t.footnotes || []).length),
    textWords: sum(texts, (t) => t.words || 0),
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
    annotationsByText: Object.fromEntries(texts.map((t) => [t.id, annotations.filter((a) => a.textId === t.id).length])),
    memories: memories.length,
    memoriesByKind: countBy(memories, (h) => h.kind),
    memoryWords: sum(memories, (h) => h.words || 0),
    agents: agents.length,
    agentMemory: Object.fromEntries(agents.map((a) => [a.id, {
      understanding: a.memory.understanding.length,
      interpretations: a.memory.interpretations.length,
      hypotheses: a.memory.hypotheses.length,
      research: a.memory.research.length,
    }])),
    hypotheses: sum(agents, (a) => a.memory.hypotheses.length),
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
      version: '0.1.0',
      live: true,
      textOnDemand: !includeBlocks,
      today,
      earliest,
      alexandriaSince: earliest,
      generated: today,
      defaults,
      owner: {
        id: 'owner',
        name: 'Owner',
        fullName: 'Owner',
        initials: 'O',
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

/**
 * Build the classic browser script for GET /api/corpus.js.
 */
export async function buildCorpusScript(archiveDir, opts = {}) {
  const data = await buildCorpusData(archiveDir, opts);
  const runtime = getRuntimeSource();
  const graphSource = buildClientGraphSource(data);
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
