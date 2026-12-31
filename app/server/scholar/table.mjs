import { displayBook } from '../book-title.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJsonIfExists, safeResolve, slugify } from '../fs-atomic.mjs';
import {
  getCachedSourcesMap,
  getSource,
  listSources,
  sourceFromWork,
} from './sources.mjs';
import {
  createResearchNote,
  isReworded,
  getProject,
  getResearchNote,
  listResearchNotes,
  mutateProject,
  updateResearchNote,
} from './notes.mjs';
import { loadSourceBlock } from './quotations.mjs';
import { getStyleXml } from './styles.mjs';
import { createCslProcessor } from './csl-engine.mjs';
import { assertSafeId, authorsOf, isNameless, peopleOf, shortTitleAlone } from './util.mjs';
import { getWorkTexts } from '../archive.mjs';
import { chapterOf } from '../../ui/desk/chapter-place.js';
import { escapeXml, smartenText } from '../export/markdown-ast.mjs';
import { buildZip } from '../export/zip.mjs';
import { given } from '../../ui/desk/withheld.js';
import {
  AGENT_DISPLAY_NAME,
  assertAgentAllowedOnArchive,
  normalizeAgentId,
  streamAgentReply,
} from '../agents/cli.mjs';
import {
  exclusionsForAgents,
  loadArchiveExclusionMap,
  matchExclusion,
  recordOutbound,
} from '../memory/index.mjs';

const MAX_PROPOSE_CELLS = 25;
const MAX_EXCERPTS_PER_BOOK = 12;
const MAX_BOOK_EXCERPT_CHARS = 10_000;
const MAX_BLOCK_SNIPPET_CHARS = 950;
const PROPOSE_TIMEOUT_MS = 90_000;
/** After one of these an agent answers nothing else either, until you have done something or some time has gone. */
const NO_USE_GOING_ON = new Set(['quota', 'signed_out', 'not_installed', 'offline']);

const SYNTHETIC_EDITION_RE = /^(?:pdf|word|docx?|html?|xhtml|markdown|md|plain\s*text|txt|rtf|odt|epub|mobi|azw3?|e-?book)(?:\s+(?:file|format|version|edition|ed\.?))?$/i;

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'nor', 'so', 'yet', 'of', 'in', 'on', 'at', 'to', 'by',
  'with', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do',
  'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'that',
  'this', 'these', 'those', 'it', 'its', 'they', 'them', 'their', 'we', 'us', 'our', 'you', 'your',
  'who', 'whom', 'whose', 'which', 'what', 'when', 'where', 'why',
  'how', 'not', 'no', 'into', 'about', 'over', 'after', 'before', 'between', 'under', 'through',
]);

// Active proposal runs keyed by runId so callers can stop cleanly mid-run.
const activeTableRuns = new Map(); // runId -> { projectId, agent, controller }

// Optional override runner for deterministic offline testing.
let tableProposalRunnerOverride = null;

export function setTableProposalRunner(fn) {
  tableProposalRunnerOverride = typeof fn === 'function' ? fn : null;
}

export function resetTableProposalRunner() {
  tableProposalRunnerOverride = null;
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function cellKey(rowKey, questionId) {
  return `${rowKey}::${questionId}`;
}

function formatAuthorShort(source) {
  const people = Array.isArray(source?.author) && source.author.length
    ? source.author
    : (Array.isArray(source?.editor) ? source.editor : []);
  if (!people.length) return '';
  const nameOf = (p) => {
    if (!p) return '';
    if (typeof p === 'string') return p.trim();
    if (p.literal) return String(p.literal).trim();
    return [p['non-dropping-particle'], p.family].filter(Boolean).join(' ') || p.given || '';
  };
  const names = people.map(nameOf).filter(Boolean);
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} et al.`;
}

function yearOfSource(source) {
  const dp = source?.issued?.['date-parts']?.[0];
  if (Array.isArray(dp) && dp[0] != null) return String(dp[0]);
  if (source?.issued?.literal) return String(source.issued.literal);
  const odp = source?.['original-date']?.['date-parts']?.[0];
  if (Array.isArray(odp) && odp[0] != null) return String(odp[0]);
  return '';
}

function syntheticCslFromWorkMeta(workId, meta) {
  meta = displayBook(meta);
  const rawEdition = typeof meta?.edition === 'string' ? meta.edition.trim() : '';
  const keepEdition = rawEdition && !SYNTHETIC_EDITION_RE.test(rawEdition) && !/\b(?:epub|project gutenberg)\b/i.test(rawEdition);
  const yearNum = meta?.year != null && meta.year !== '' ? Number(meta.year) : null;
  const item = {
    id: workId,
    type: meta?.kind === 'article' ? 'article-journal' : 'book',
    title: meta?.title || workId,
  };
  const authors = authorsOf(meta);
  if (authors.length) item.author = authors;
  const short = shortTitleAlone(meta?.short, meta?.title, authors);
  if (short && short !== meta.title) item['title-short'] = short;
  const editors = peopleOf(meta?.editor);
  if (editors.length) item.editor = editors;
  const translators = peopleOf(meta?.translator);
  if (translators.length) item.translator = translators;
  if (keepEdition) item.edition = rawEdition;
  if (meta?.publisher) item.publisher = meta.publisher;
  if (meta?.publisherPlace) item['publisher-place'] = meta.publisherPlace;
  if (yearNum != null && Number.isFinite(yearNum)) item.issued = { 'date-parts': [[yearNum]] };
  else if (meta?.yearLabel) item.issued = { literal: String(meta.yearLabel) };
  return item;
}

async function readWorkMeta(archiveDir, workId) {
  if (!workId) return null;
  try {
    assertSafeId(workId, 'workId');
    const meta = displayBook(await readJsonIfExists(safeResolve(archiveDir, 'books', workId, 'meta.json'), null));
    return meta && isNameless(meta.author) ? { ...meta, author: '' } : meta;
  } catch {
    return null;
  }
}

async function resolveProjectStyle(archiveDir, project, requestedStyle) {
  if (requestedStyle && String(requestedStyle).trim()) {
    return String(requestedStyle).trim();
  }
  if (project?.manuscriptId) {
    try {
      const msMeta = await readJsonIfExists(
        safeResolve(archiveDir, 'manuscripts', project.manuscriptId, 'manuscript.json'),
        null
      );
      if (msMeta?.style && typeof msMeta.style === 'string') return msMeta.style;
    } catch {}
  }
  return 'chicago-note-bibliography';
}

function shortTitleForTable(cslItem) {
  const explicit = cslItem?.['title-short'];
  if (explicit && String(explicit).trim()) return shortTitleAlone(explicit, cslItem.title, cslItem.author);
  const raw = String(cslItem?.title || cslItem?.id || '').trim();
  if (!raw) return '';
  const beforeColon = raw.split(/[:;]/)[0].trim() || raw;
  if (beforeColon.length <= 40) return beforeColon;
  const words = beforeColon.split(/\s+/);
  if (words.length <= 4) return beforeColon;
  const cut = words.slice(0, 4);
  while (cut.length > 1 && STOP_WORDS.has(cut[cut.length - 1].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase())) {
    cut.pop();
  }
  return cut.join(' ').replace(/[\s,;:\u2013\u2014-]+$/, '').trim();
}

function buildShortCitationText(cslItem, page = '') {
  const author = formatAuthorShort(cslItem);
  const shortTitle = shortTitleForTable(cslItem);
  const isArticle = ['article-journal', 'article-magazine', 'article-newspaper', 'chapter', 'paper-conference', 'webpage'].includes(cslItem?.type);
  if (isArticle && shortTitle) {
    const quoted = page ? `\u201C${shortTitle},\u201D ${page}` : `\u201C${shortTitle}\u201D`;
    return author ? `${author}, ${quoted}` : quoted;
  }
  const base = [author, shortTitle].filter(Boolean).join(', ');
  return page ? `${base}, ${page}` : base;
}

function buildShortCitationRuns(cslItem, page = '') {
  const runs = [];
  const author = formatAuthorShort(cslItem);
  const shortTitle = shortTitleForTable(cslItem);
  const isArticle = ['article-journal', 'article-magazine', 'article-newspaper', 'chapter', 'paper-conference', 'webpage'].includes(cslItem?.type);
  if (author) runs.push({ text: `${author}, ` });
  if (shortTitle) {
    if (isArticle) {
      runs.push({ text: page ? `\u201C${shortTitle},\u201D` : `\u201C${shortTitle}\u201D` });
      if (page) runs.push({ text: ` ${page}` });
      return runs;
    }
    runs.push({ text: shortTitle, italic: true });
  }
  if (page) runs.push({ text: `, ${page}` });
  return runs;
}

async function resolveRowDescriptor(archiveDir, rawId, sourcesById, sourcesByWorkId) {
  const id = String(rawId || '').trim();
  if (!id) return null;
  if (sourcesById.has(id)) {
    const src = sourcesById.get(id);
    const workId = src['x-alexandria']?.workId || null;
    const workMeta = workId ? await readWorkMeta(archiveDir, workId) : null;
    return {
      rowKey: src.id,
      sourceId: src.id,
      workId,
      cslItem: src,
      title: src.title || workMeta?.title || src.id,
      author: formatAuthorShort(src) || workMeta?.author || '',
      year: yearOfSource(src) || (workMeta?.year != null ? String(workMeta.year) : ''),
      readable: Boolean(workId && workMeta),
    };
  }
  if (sourcesByWorkId.has(id)) {
    const src = sourcesByWorkId.get(id);
    const workId = src['x-alexandria']?.workId || id;
    const workMeta = await readWorkMeta(archiveDir, workId);
    return {
      rowKey: src.id,
      sourceId: src.id,
      workId,
      cslItem: src,
      title: src.title || workMeta?.title || src.id,
      author: formatAuthorShort(src) || workMeta?.author || '',
      year: yearOfSource(src) || (workMeta?.year != null ? String(workMeta.year) : ''),
      readable: Boolean(workId && workMeta),
    };
  }
  // Library work without a linked scholar source yet
  const workMeta = await readWorkMeta(archiveDir, id);
  if (workMeta) {
    const cslItem = syntheticCslFromWorkMeta(id, workMeta);
    return {
      rowKey: id,
      sourceId: null,
      workId: id,
      cslItem,
      title: workMeta.title || id,
      author: workMeta.author || formatAuthorShort(cslItem),
      year: workMeta.year != null ? String(workMeta.year) : (workMeta.yearLabel ? String(workMeta.yearLabel) : ''),
      readable: true,
    };
  }
  return null;
}

function buildQuestionColumns(notes) {
  const questions = notes.filter((n) => n.kind === 'question');
  const claims = notes.filter((n) => n.kind === 'claim');
  const claimToQuestion = new Map();
  const columns = questions.map((q) => {
    const qClaims = claims.filter((c) => c.parentId === q.id);
    for (const c of qClaims) claimToQuestion.set(c.id, q.id);
    return {
      questionId: q.id,
      title: q.title,
      status: q.status,
      claims: qClaims.map((c) => ({ id: c.id, title: c.title, status: c.status })),
    };
  });
  return { columns, claimToQuestion, questionIds: new Set(questions.map((q) => q.id)) };
}

/** Where a passage stands in a book without pages: its chapter, as the Studio cites it. Each book is looked at once. */
function chapterPlaces(archiveDir) {
  const books = new Map();
  return async ({ workId, textId }) => {
    if (!workId || !textId) return '';
    if (!books.has(workId)) {
      books.set(workId, Promise.all([getWorkTexts(archiveDir, workId), readWorkMeta(archiveDir, workId)]).catch(() => [[], null]));
    }
    const [texts, meta] = await books.get(workId);
    const text = texts.find((t) => t.id === textId);
    return text ? chapterOf(text, texts, [meta?.title, meta?.short]) : '';
  };
}

function pageLabelOfBlock(block, start = 0) {
  if (!block) return '';
  if (Array.isArray(block.pageBreaks) && block.pageBreaks.length) {
    const hit = block.pageBreaks.findLast((x) => Number(x.offset) <= start);
    if (hit?.pageLabel) return String(hit.pageLabel);
    if (hit?.page != null) return `p. ${hit.page}`;
  }
  if (block.pageLabel) return String(block.pageLabel);
  if (block.page != null) return `p. ${block.page}`;
  return '';
}

/**
 * Project the reading table directly from a project's plain-file research notes and sources.
 * One store, zero duplicate copies.
 */
export async function getReadingTable(archiveDir, projectId, { style: requestedStyle = null } = {}) {
  assertSafeId(projectId, 'projectId');
  const project = await getProject(archiveDir, projectId);
  if (!project) throw httpError(404, `Research project "${projectId}" not found.`);

  const [notes, allSources] = await Promise.all([
    listResearchNotes(archiveDir, projectId),
    listSources(archiveDir),
  ]);

  const sourcesById = new Map();
  const sourcesByWorkId = new Map();
  for (const s of allSources) {
    sourcesById.set(s.id, s);
    const wId = s['x-alexandria']?.workId;
    if (wId && !sourcesByWorkId.has(wId)) sourcesByWorkId.set(wId, s);
  }

  const { columns, claimToQuestion, questionIds } = buildQuestionColumns(notes);
  const pinnedRaw = Array.isArray(project.tableSources) ? project.tableSources : [];
  const pinnedSet = new Set();

  const rowMap = new Map(); // rowKey -> descriptor
  const rowOrder = [];

  const ensureRow = async (rawId, pinned = false) => {
    const desc = await resolveRowDescriptor(archiveDir, rawId, sourcesById, sourcesByWorkId);
    if (!desc) return null;
    if (pinned) pinnedSet.add(desc.rowKey);
    if (!rowMap.has(desc.rowKey)) {
      rowMap.set(desc.rowKey, desc);
      rowOrder.push(desc.rowKey);
    }
    return rowMap.get(desc.rowKey);
  };

  for (const rawId of pinnedRaw) {
    await ensureRow(rawId, true);
  }

  // Gather evidence notes and map each to (rowKey, questionId)
  const cells = {};
  const evidenceNotes = notes.filter((n) => n.kind === 'evidence');
  const chapterPlace = chapterPlaces(archiveDir);
  for (const note of evidenceNotes) {
    const qId = questionIds.has(note.parentId)
      ? note.parentId
      : (claimToQuestion.get(note.parentId) || null);
    if (!qId) continue;
    const claimId = claimToQuestion.has(note.parentId) ? note.parentId : null;

    const links = Array.isArray(note.links) ? note.links : [];
    const primaryLink = links.find((l) => l.sourceId || l.workId || l.textId) || null;
    if (!primaryLink) continue;

    let rawRowId = primaryLink.sourceId || primaryLink.workId || null;
    if (!rawRowId && primaryLink.textId) {
      // Derive workId from textId if needed (e.g. t-phaedrus-1 -> w-phaedrus)
      const m = /^t-(.+)-\d+$/.exec(primaryLink.textId);
      if (m) rawRowId = `w-${m[1]}`;
    }
    if (!rawRowId) continue;

    const row = await ensureRow(rawRowId, false);
    if (!row) continue;

    const key = cellKey(row.rowKey, qId);
    if (!cells[key]) {
      cells[key] = { rowKey: row.rowKey, questionId: qId, entries: [], notFound: null };
    }
    const page = primaryLink.page ? String(primaryLink.page) : '';
    const place = page || await chapterPlace({ workId: primaryLink.workId || row.workId, textId: primaryLink.textId });
    const entry = {
      noteId: note.id,
      title: note.title,
      body: note.body || '',
      status: note.status || 'verified',
      proposedBy: note.proposedBy || null,
      ...(isReworded(note) ? { reworded: true } : {}),
      claimId,
      relation: primaryLink.relation || 'context',
      quote: primaryLink.quote || '',
      workId: primaryLink.workId || row.workId || null,
      sourceId: primaryLink.sourceId || row.sourceId || null,
      textId: primaryLink.textId || null,
      blockId: primaryLink.blockId || null,
      start: typeof primaryLink.start === 'number' ? primaryLink.start : null,
      end: typeof primaryLink.end === 'number' ? primaryLink.end : null,
      ...(primaryLink.endBlockId ? { endBlockId: primaryLink.endBlockId } : {}),
      page,
      shortCitation: buildShortCitationText(row.cslItem, place),
      shortCitationRuns: buildShortCitationRuns(row.cslItem, place),
      updated: note.updated || note.created || null,
    };
    // What the files say of it: its own words, whose side it is on, and who found it.
    entry.label = entryNoteLabel(entry);
    entry.tags = [relationTag(entry.relation), provenanceTag(entry)].filter(Boolean);
    cells[key].entries.push(entry);
  }

  // Attach signed "nothing found" checks for genuinely empty cells
  const checks = Array.isArray(project.tableChecks) ? project.tableChecks : [];
  for (const chk of checks) {
    if (!chk || !chk.rowKey || !chk.questionId) continue;
    if (!questionIds.has(chk.questionId) || !rowMap.has(chk.rowKey)) continue;
    const key = cellKey(chk.rowKey, chk.questionId);
    if (!cells[key]) {
      cells[key] = { rowKey: chk.rowKey, questionId: chk.questionId, entries: [], notFound: null };
    }
    if (cells[key].entries.length === 0) {
      cells[key].notFound = {
        agent: chk.agent || null,
        agentName: AGENT_DISPLAY_NAME[chk.agent] || chk.agent || null,
        reason: chk.reason || 'Nothing relevant found in this book.',
        checkedAt: chk.checkedAt || null,
      };
    }
  }

  // Format bibliography for all table rows using the project's CSL style
  const styleId = await resolveProjectStyle(archiveDir, project, requestedStyle);
  let bibliography = [];
  const rowCslItems = rowOrder.map((k) => rowMap.get(k).cslItem).filter(Boolean);
  if (rowCslItems.length > 0) {
    try {
      const styleInfo = await getStyleXml(archiveDir, styleId);
      const proc = createCslProcessor({
        styleXml: styleInfo.xml,
        styleId: styleInfo.id,
        sources: rowCslItems,
        citedIds: rowCslItems.map((s) => s.id),
      });
      bibliography = proc.formatBibliography(rowCslItems.map((s) => s.id));
    } catch {
      bibliography = rowCslItems.map((s) => ({
        id: s.id,
        text: buildShortCitationText(s),
        html: escapeXml(buildShortCitationText(s)),
        runs: buildShortCitationRuns(s),
      }));
    }
  }

  const rows = rowOrder.map((k) => {
    const d = rowMap.get(k);
    return {
      rowKey: d.rowKey,
      sourceId: d.sourceId,
      workId: d.workId,
      title: d.title,
      author: d.author,
      year: d.year,
      shortCitation: buildShortCitationText(d.cslItem),
      readable: d.readable,
      pinned: pinnedSet.has(d.rowKey),
    };
  });

  return {
    project: {
      id: project.id,
      title: project.title,
      description: project.description || '',
      manuscriptId: project.manuscriptId || null,
    },
    style: styleId,
    rows,
    columns,
    cells,
    bibliography,
  };
}

/**
 * Add (pin) a source or Library work as a row in the project's reading table.
 */
export async function addTableSource(archiveDir, projectId, { sourceId = null, workId = null } = {}) {
  assertSafeId(projectId, 'projectId');
  const project = await getProject(archiveDir, projectId);
  if (!project) throw httpError(404, `Research project "${projectId}" not found.`);

  let resolvedKey = null;
  if (sourceId) {
    assertSafeId(String(sourceId).trim(), 'sourceId');
    const src = await getSource(archiveDir, String(sourceId).trim());
    if (!src) throw httpError(404, `Source "${sourceId}" not found.`);
    resolvedKey = src.id;
  } else if (workId) {
    assertSafeId(String(workId).trim(), 'workId');
    const meta = await readWorkMeta(archiveDir, String(workId).trim());
    if (!meta) throw httpError(404, `Work "${workId}" not found in the library.`);
    // If a scholar source already links this work, pin its source id; otherwise pin workId.
    const existing = await listSources(archiveDir, { workId: String(workId).trim() });
    resolvedKey = existing[0]?.id || String(workId).trim();
  } else {
    throw httpError(400, 'Provide sourceId or workId to add a row to the reading table.');
  }

  const updated = await mutateProject(archiveDir, projectId, (existing) => {
    const current = Array.isArray(existing.tableSources) ? [...existing.tableSources] : [];
    if (!current.includes(resolvedKey)) current.push(resolvedKey);
    return { tableSources: current };
  });

  const table = await getReadingTable(archiveDir, projectId);
  const row = table.rows.find((r) => r.rowKey === resolvedKey) || null;
  return { row, tableSources: updated.tableSources || [] };
}

/**
 * Unpin a row from tableSources (never deletes any evidence notes).
 */
export async function removeTableSource(archiveDir, projectId, rowKey) {
  assertSafeId(projectId, 'projectId');
  assertSafeId(rowKey, 'rowKey');
  const src = await getSource(archiveDir, rowKey).catch(() => null);
  const dropSet = new Set([rowKey]);
  if (src?.['x-alexandria']?.workId) dropSet.add(src['x-alexandria'].workId);

  const updated = await mutateProject(archiveDir, projectId, (existing) => {
    const current = Array.isArray(existing.tableSources) ? existing.tableSources : [];
    return { tableSources: current.filter((k) => !dropSet.has(k)) };
  });
  return { ok: true, rowKey, tableSources: updated.tableSources || [] };
}

export async function clearTableCheck(archiveDir, projectId, { rowKey, questionId }) {
  assertSafeId(projectId, 'projectId');
  assertSafeId(rowKey, 'rowKey');
  assertSafeId(questionId, 'questionId');
  await clearNotFoundCheck(archiveDir, projectId, rowKey, questionId);
  return { ok: true, rowKey, questionId };
}

async function clearNotFoundCheck(archiveDir, projectId, rowKey, questionId) {
  await mutateProject(archiveDir, projectId, (existing) => {
    if (!Array.isArray(existing.tableChecks) || existing.tableChecks.length === 0) return null;
    const next = existing.tableChecks.filter((c) => !(c.rowKey === rowKey && c.questionId === questionId));
    return next.length !== existing.tableChecks.length ? { tableChecks: next } : null;
  });
}

async function recordNotFoundCheck(archiveDir, projectId, { rowKey, questionId, agent, reason }) {
  const entry = {
    rowKey,
    questionId,
    agent,
    reason: String(reason || 'Nothing relevant found in this book.').trim(),
    checkedAt: new Date().toISOString(),
  };
  await mutateProject(archiveDir, projectId, (existing) => {
    const list = Array.isArray(existing.tableChecks) ? existing.tableChecks : [];
    const filtered = list.filter((c) => !(c.rowKey === rowKey && c.questionId === questionId));
    filtered.push(entry);
    return { tableChecks: filtered };
  });
  return {
    ...entry,
    agentName: AGENT_DISPLAY_NAME[agent] || agent,
  };
}

/**
 * Verify a quotation verbatim against a book's block text on disk.
 * Returns { quote, start, end, page } using exact UTF-16 offsets into block.text, or null if not present.
 */
function locateVerbatimQuote(blockText, candidateQuote, explicitStart = null, explicitEnd = null) {
  const text = String(blockText || '');
  if (!text) return null;

  if (
    Number.isInteger(explicitStart) &&
    Number.isInteger(explicitEnd) &&
    explicitStart >= 0 &&
    explicitEnd > explicitStart &&
    explicitEnd <= text.length
  ) {
    const slice = text.slice(explicitStart, explicitEnd);
    if (!candidateQuote || slice === candidateQuote || slice.trim() === String(candidateQuote).trim()) {
      return { quote: slice, start: explicitStart, end: explicitEnd };
    }
  }

  const raw = String(candidateQuote || '').trim();
  if (!raw) return null;

  // 1. Exact literal match
  const exactIdx = text.indexOf(raw);
  if (exactIdx !== -1) {
    return { quote: text.slice(exactIdx, exactIdx + raw.length), start: exactIdx, end: exactIdx + raw.length };
  }

  // 2. Match with whitespace/typographic quote folding, returning the exact verbatim slice from blockText
  const foldChar = (ch) => {
    if (ch === '\u2018' || ch === '\u2019') return "'";
    if (ch === '\u201C' || ch === '\u201D') return '"';
    if (ch === '\u2013' || ch === '\u2014') return '-';
    return ch;
  };
  const normChars = [];
  const idxMap = [];
  let lastSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = foldChar(text[i]);
    if (/\s/.test(ch)) {
      if (!lastSpace && normChars.length > 0) {
        normChars.push(' ');
        idxMap.push(i);
        lastSpace = true;
      }
    } else {
      normChars.push(ch);
      idxMap.push(i);
      lastSpace = false;
    }
  }
  const normText = normChars.join('');
  const normNeedle = [...raw].map(foldChar).join('').replace(/\s+/g, ' ').trim();
  if (!normNeedle) return null;

  const hit = normText.indexOf(normNeedle);
  if (hit === -1) return null;
  const start = idxMap[hit];
  const endPos = hit + normNeedle.length - 1;
  const end = (idxMap[endPos] ?? start) + 1;
  return { quote: text.slice(start, end), start, end };
}

/**
 * Fill a reading-table cell by hand. Verifies any book passage against the real block on disk
 * and saves ONE plain Markdown evidence note in scholar/projects/<projectId>/notes/.
 */
export async function fillTableCell(archiveDir, projectId, input) {
  assertSafeId(projectId, 'projectId');
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError(400, 'Cell input must be a JSON object.');
  }
  const project = await getProject(archiveDir, projectId);
  if (!project) throw httpError(404, `Research project "${projectId}" not found.`);

  const questionId = assertSafeId(String(input.questionId || '').trim(), 'questionId');
  const qNote = await getResearchNote(archiveDir, projectId, questionId);
  if (!qNote || qNote.kind !== 'question') {
    throw httpError(404, `Question "${questionId}" not found in project "${projectId}".`);
  }

  let parentId = questionId;
  if (input.claimId) {
    const claimId = assertSafeId(String(input.claimId).trim(), 'claimId');
    const cNote = await getResearchNote(archiveDir, projectId, claimId);
    if (!cNote || cNote.kind !== 'claim') {
      throw httpError(404, `Claim "${claimId}" not found in project "${projectId}".`);
    }
    parentId = claimId;
  }

  const allSources = await listSources(archiveDir);
  const sourcesById = new Map();
  const sourcesByWorkId = new Map();
  for (const s of allSources) {
    sourcesById.set(s.id, s);
    const wId = s['x-alexandria']?.workId;
    if (wId && !sourcesByWorkId.has(wId)) sourcesByWorkId.set(wId, s);
  }

  const rawRow = input.rowKey || input.sourceId || input.workId;
  if (!rawRow) throw httpError(400, 'Provide rowKey, sourceId, or workId.');
  const row = await resolveRowDescriptor(archiveDir, rawRow, sourcesById, sourcesByWorkId);
  if (!row) throw httpError(404, `Source or book "${rawRow}" not found.`);

  const explicitWorkId = input.workId ? assertSafeId(String(input.workId).trim(), 'workId') : null;
  if (explicitWorkId && row.workId && explicitWorkId !== row.workId) {
    throw httpError(400, `workId "${explicitWorkId}" does not match row "${row.rowKey}" (${row.workId}).`);
  }
  const workId = explicitWorkId || row.workId;
  let textId = input.textId ? assertSafeId(String(input.textId).trim(), 'textId') : null;
  let blockId = input.blockId ? String(input.blockId).trim() : null;
  let quote = typeof input.quote === 'string' ? input.quote.trim() : '';
  let start = Number.isInteger(input.start) ? input.start : null;
  let end = Number.isInteger(input.end) ? input.end : null;
  let page = input.page != null && String(input.page).trim() ? String(input.page).trim() : '';

  if (blockId) {
    const loaded = await loadBookBlock(archiveDir, { workId, textId, blockId });
    if (!loaded || !loaded.exists) {
      throw httpError(404, `Passage block "${blockId}" not found in "${textId || row.rowKey}".`);
    }
    textId = loaded.textId;
    blockId = loaded.blockId;
    const located = locateVerbatimQuote(loaded.text, quote, start, end);
    if (!located) {
      throw httpError(400, 'The quoted passage does not appear verbatim in that block.');
    }
    quote = located.quote;
    start = located.start;
    end = located.end;
    if (!page) page = pageLabelOfBlock(loaded.block, start);
  } else if (!quote) {
    throw httpError(400, 'Provide a verbatim quote (or textId, blockId, start, and end).');
  } else if (workId && row.readable) {
    const found = await locateQuoteInBook(archiveDir, workId, quote, textId);
    if (!found) {
      throw httpError(400, `The quoted passage does not appear verbatim in ${textId ? 'that chapter' : 'this book'}.`);
    }
    textId = found.textId;
    blockId = found.blockId;
    quote = found.quote;
    start = found.start;
    end = found.end;
    if (!page) page = found.page;
  }

  const relation = input.relation ? String(input.relation).trim().toLowerCase() : 'answers';
  const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : quote;
  const body = typeof input.body === 'string' ? input.body : '';

  const link = {
    ref: parentId,
    relation,
    ...(row.sourceId ? { sourceId: row.sourceId } : {}),
    ...(workId ? { workId } : {}),
    ...(textId ? { textId } : {}),
    ...(blockId ? { blockId } : {}),
    ...(start != null ? { start } : {}),
    ...(end != null ? { end } : {}),
    ...(page ? { page } : {}),
    quote,
  };

  const note = await createResearchNote(archiveDir, projectId, {
    kind: 'evidence',
    title,
    body,
    status: 'verified',
    parentId,
    links: [link],
  });

  await clearNotFoundCheck(archiveDir, projectId, row.rowKey, questionId);

  const place = page || await chapterPlaces(archiveDir)({ workId, textId });
  return {
    note,
    entry: {
      noteId: note.id,
      title: note.title,
      body: note.body,
      status: note.status,
      proposedBy: null,
      claimId: parentId !== questionId ? parentId : null,
      relation,
      quote,
      workId: workId || null,
      sourceId: row.sourceId || null,
      textId,
      blockId,
      start,
      end,
      page,
      shortCitation: buildShortCitationText(row.cslItem, place),
      shortCitationRuns: buildShortCitationRuns(row.cslItem, place),
      updated: note.updated,
    },
  };
}

/**
 * Accept (keep) an agent-proposed evidence cell, turning status: 'proposed' -> 'verified'
 * while preserving proposedBy as provenance.
 */
export async function keepTableCell(archiveDir, projectId, noteId) {
  assertSafeId(projectId, 'projectId');
  assertSafeId(noteId, 'noteId');
  const existing = await getResearchNote(archiveDir, projectId, noteId);
  if (!existing) throw httpError(404, `Research note "${noteId}" not found in project "${projectId}".`);
  if (existing.kind !== 'evidence') {
    throw httpError(400, 'Only evidence notes can be kept from the reading table.');
  }
  const note = await updateResearchNote(archiveDir, projectId, noteId, { status: 'verified' });
  return { note };
}

// ---------------------------------------------------------------------------
// Local chapter excerpt selection & agent proposal preview / execution
// ---------------------------------------------------------------------------

function extractKeywords(text) {
  const tokens = String(text || '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]{3,}/gu) || [];
  return [...new Set(tokens.filter((t) => !STOP_WORDS.has(t)))];
}

async function loadBookBlock(archiveDir, { workId, textId, blockId }) {
  if (!workId) return { exists: false };
  const base = await loadSourceBlock(archiveDir, { workId, textId, blockId });
  if (!base?.exists) return base || { exists: false };
  // Also attach raw block metadata (pageLabel/page/pageBreaks) when available
  let block = null;
  try {
    const textDir = safeResolve(archiveDir, 'books', workId, 'text');
    const files = (await fs.readdir(textDir, { withFileTypes: true }))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const slugPart = workId.replace(/^w-/, '');
    for (let i = 0; i < files.length; i++) {
      const ch = await readJsonIfExists(safeResolve(textDir, files[i]), null);
      if (!ch || typeof ch !== 'object') continue;
      const chNum = ch.n != null ? ch.n : i + 1;
      const resolvedTextId = ch.id || `t-${slugPart}-${chNum}`;
      if (resolvedTextId !== base.textId) continue;
      const blocks = Array.isArray(ch.blocks) ? ch.blocks : [];
      for (let bi = 0; bi < blocks.length; bi++) {
        const b = blocks[bi];
        const bNum = b.n != null ? b.n : bi + 1;
        const bId = b.id || `${resolvedTextId}:${bNum}`;
        if (bId === base.blockId) {
          block = b;
          break;
        }
      }
      break;
    }
  } catch {}
  return { ...base, block };
}

/** Where a quotation stands in a book, or in one chapter of it: in the text first, and only then in a footnote. */
async function locateQuoteInBook(archiveDir, workId, candidateQuote, onlyTextId = null) {
  const textDir = safeResolve(archiveDir, 'books', workId, 'text');
  let entries = [];
  try {
    entries = (await fs.readdir(textDir, { withFileTypes: true }))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  } catch {
    return null;
  }
  const slugPart = workId.replace(/^w-/, '');
  let inFootnote = null;
  for (let fi = 0; fi < entries.length; fi++) {
    const ch = await readJsonIfExists(safeResolve(textDir, entries[fi]), null);
    if (!ch || !Array.isArray(ch.blocks)) continue;
    const chNum = ch.n != null ? ch.n : fi + 1;
    const textId = ch.id || `t-${slugPart}-${chNum}`;
    if (onlyTextId && textId !== onlyTextId) continue;
    for (let bi = 0; bi < ch.blocks.length; bi++) {
      const b = ch.blocks[bi];
      if (!b) continue;
      const bText = Array.isArray(b.lines)
        ? b.lines.map((l) => (typeof l === 'string' ? l : String(l.text || ''))).join('\n')
        : (typeof b.text === 'string' ? b.text : '');
      const located = locateVerbatimQuote(bText, candidateQuote);
      if (located) {
        const bNum = b.n != null ? b.n : bi + 1;
        return {
          textId,
          blockId: b.id || `${textId}:${bNum}`,
          quote: located.quote,
          start: located.start,
          end: located.end,
          page: pageLabelOfBlock(b, located.start),
        };
      }
    }
    const footnotes = !inFootnote && Array.isArray(ch.footnotes) ? ch.footnotes : [];
    for (let ni = 0; ni < footnotes.length && !inFootnote; ni++) {
      const note = footnotes[ni];
      if (!note) continue;
      const text = Array.isArray(note.paragraphs) ? note.paragraphs.map(String).join('\n\n') : String(note.text || '');
      const located = locateVerbatimQuote(text, candidateQuote);
      if (located) {
        inFootnote = {
          textId,
          blockId: note.id || `${textId}:fn${ni + 1}`,
          quote: located.quote,
          start: located.start,
          end: located.end,
          page: pageLabelOfBlock(note, located.start),
        };
      }
    }
  }
  return inFootnote;
}

async function selectRelevantExcerptsForBook(archiveDir, workId, queryText, { bookTitle = '', exclusions = null, archiveMap = null } = {}) {
  const workDir = safeResolve(archiveDir, 'books', workId);
  const textDir = safeResolve(workDir, 'text');
  let entries = [];
  try {
    entries = (await fs.readdir(textDir, { withFileTypes: true }))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  } catch {
    return { excerpts: [], skippedExclusions: [] };
  }

  const keywords = extractKeywords(queryText);
  const candidates = [];
  const skippedExclusions = [];
  const slugPart = workId.replace(/^w-/, '');

  for (let fi = 0; fi < entries.length; fi++) {
    const file = entries[fi];
    const ch = await readJsonIfExists(safeResolve(textDir, file), null);
    if (!ch || !Array.isArray(ch.blocks)) continue;
    const chNum = ch.n != null ? ch.n : fi + 1;
    const textId = ch.id || `t-${slugPart}-${chNum}`;
    const chTitle = ch.title || textId;

    const chapHit = exclusions ? matchExclusion(exclusions, textId, { workId, textId }, archiveMap) : null;
    if (chapHit) {
      const label = bookTitle ? `${bookTitle} — ${chTitle}` : chTitle;
      skippedExclusions.push({
        ref: textId,
        matchedExclusion: chapHit.ref || textId,
        kind: 'chapter',
        id: textId,
        title: label,
        reason: `"${label}" is marked never to be sent to agents.`,
      });
      continue;
    }

    for (let i = 0; i < ch.blocks.length; i++) {
      const b = ch.blocks[i];
      if (!b) continue;
      const bNum = b.n != null ? b.n : i + 1;
      const blockId = b.id || `${textId}:${bNum}`;

      const blockHit = exclusions ? matchExclusion(exclusions, blockId, { workId, textId, blockId }, archiveMap) : null;
      if (blockHit) {
        const page = pageLabelOfBlock(b, 0);
        const place = page || `paragraph ${bNum}`;
        const label = bookTitle ? `${bookTitle} — ${chTitle} (${place})` : `${chTitle} (${place})`;
        skippedExclusions.push({
          ref: blockId,
          matchedExclusion: blockHit.ref || blockId,
          kind: 'passage',
          id: blockId,
          title: label,
          reason: `"${label}" is marked never to be sent to agents.`,
        });
        continue;
      }

      const rawText = Array.isArray(b.lines)
        ? b.lines.map((l) => (typeof l === 'string' ? l : String(l.text || ''))).join('\n')
        : (typeof b.text === 'string' ? b.text : '');
      const text = rawText.trim();
      if (text.length < 25) continue;
      const lower = text.toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        if (lower.includes(kw)) score += 1;
      }
      candidates.push({
        textId,
        chapterTitle: chTitle,
        blockId,
        page: pageLabelOfBlock(b, 0),
        text: text.length > MAX_BLOCK_SNIPPET_CHARS ? text.slice(0, MAX_BLOCK_SNIPPET_CHARS) : text,
        score,
        order: candidates.length,
      });
    }
  }

  if (!candidates.length) return { excerpts: [], skippedExclusions };
  const scored = candidates.filter((c) => c.score > 0);
  const pool = scored.length > 0
    ? scored.sort((a, b) => b.score - a.score || a.order - b.order)
    : candidates.slice(0, MAX_EXCERPTS_PER_BOOK);

  const chosen = [];
  let usedChars = 0;
  for (const c of pool) {
    if (chosen.length >= MAX_EXCERPTS_PER_BOOK) break;
    if (usedChars + c.text.length > MAX_BOOK_EXCERPT_CHARS && chosen.length > 0) break;
    chosen.push(c);
    usedChars += c.text.length;
  }
  return { excerpts: chosen.sort((a, b) => a.order - b.order), skippedExclusions };
}

function buildCellProposalPrompt({ sourceTitle, sourceAuthor, questionTitle, claimTitles, excerpts }) {
  const lines = [
    'You are helping a scholar fill one cell of a reading table.',
    'Answer strictly from the numbered book passages provided below. Never invent, paraphrase, or alter a quotation.',
    'If none of the passages genuinely addresses the question, return {"found": false, "reason": "..."} so the cell stays empty. Never force a weak match.',
    '',
    `Book: ${sourceTitle}${sourceAuthor ? ` by ${sourceAuthor}` : ''}`,
    `Question: ${questionTitle}`,
  ];
  if (claimTitles.length) {
    lines.push(`Related claims: ${claimTitles.join('; ')}`);
  }
  lines.push('', 'Passages from the book:');
  for (const ex of excerpts) {
    lines.push(`[textId=${ex.textId} blockId=${ex.blockId}${ex.page ? ` page=${ex.page}` : ''}]`);
    lines.push(ex.text);
    lines.push('');
  }
  lines.push(
    'Reply with ONLY a single JSON object (no surrounding prose):',
    'If a passage genuinely answers, supports, or contradicts the question:',
    '{"found": true, "textId": "<exact textId>", "blockId": "<exact blockId>", "quote": "<exact verbatim substring copied from that block>", "relation": "supports"|"contradicts"|"answers", "note": "<optional short note, <= 16 words>"}',
    'If nothing in the passages genuinely addresses the question:',
    '{"found": false, "reason": "<one plain sentence>"}'
  );
  return lines.join('\n');
}

function parseAgentProposalJson(rawReply) {
  const text = String(rawReply || '').trim();
  if (!text) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function prepareProposalPlan(archiveDir, projectId, { agent: rawAgent, cells: rawCells }) {
  assertSafeId(projectId, 'projectId');
  const agent = normalizeAgentId(rawAgent);
  if (!agent) throw httpError(400, 'Choose an agent: claude, codex, or antigravity.');
  await assertAgentAllowedOnArchive(archiveDir, agent);

  if (!Array.isArray(rawCells) || rawCells.length === 0) {
    throw httpError(400, 'Choose at least one cell ({ rowKey, questionId }) to ask about.');
  }
  if (rawCells.length > MAX_PROPOSE_CELLS) {
    throw httpError(400, `Choose at most ${MAX_PROPOSE_CELLS} cells at once.`);
  }

  const table = await getReadingTable(archiveDir, projectId);
  const rowsByKey = new Map(table.rows.map((r) => [r.rowKey, r]));
  // Your questions and claims as they are given: a note to yourself in one of them stays with you.
  const colsById = new Map(table.columns.map((c) => [c.questionId, { ...c, title: given(c.title), claims: c.claims.map((x) => ({ ...x, title: given(x.title) })) }]));
  const allSources = await listSources(archiveDir);
  const sourcesById = new Map(allSources.map((s) => [s.id, s]));
  const sourcesByWorkId = new Map();
  for (const s of allSources) {
    const wId = s['x-alexandria']?.workId;
    if (wId && !sourcesByWorkId.has(wId)) sourcesByWorkId.set(wId, s);
  }

  const exclusions = await exclusionsForAgents(archiveDir);
  const archiveMap = exclusions.items.length > 0 ? await loadArchiveExclusionMap(archiveDir) : null;

  const seenPairs = new Set();
  const planCells = [];
  const excluded = [];
  let totalChars = 0;

  for (const item of rawCells) {
    if (!item || typeof item !== 'object') {
      throw httpError(400, 'Each cell must be { rowKey, questionId }.');
    }
    const rowKey = String(item.rowKey || item.sourceId || item.workId || '').trim();
    const questionId = assertSafeId(String(item.questionId || '').trim(), 'questionId');
    const col = colsById.get(questionId);
    if (!col) throw httpError(404, `Question "${questionId}" not found in project "${projectId}".`);

    const pairKey = cellKey(rowKey, questionId);
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    let row = rowsByKey.get(rowKey) || null;
    if (!row) {
      const desc = await resolveRowDescriptor(archiveDir, rowKey, sourcesById, sourcesByWorkId);
      if (!desc) throw httpError(404, `Source or book "${rowKey}" not found.`);
      row = {
        rowKey: desc.rowKey,
        sourceId: desc.sourceId,
        workId: desc.workId,
        title: desc.title,
        author: desc.author,
        readable: desc.readable,
      };
    }

    if (!row.workId || !row.readable) {
      planCells.push({
        rowKey: row.rowKey,
        questionId,
        sourceId: row.sourceId,
        workId: row.workId,
        sourceTitle: row.title,
        sourceAuthor: row.author,
        questionTitle: col.title,
        allowed: false,
        blockedReason: 'This source has no book text in the library to search.',
        excerptCount: 0,
        promptChars: 0,
        willSend: [],
        prompt: null,
        excerpts: [],
      });
      continue;
    }

    const exclHit = matchExclusion(exclusions, row.workId, { workId: row.workId }, archiveMap);
    if (exclHit) {
      const reason = `"${row.title}" is marked never to be sent to agents.`;
      const exRec = { ref: row.workId, kind: 'book', id: row.workId, title: row.title, reason };
      excluded.push(exRec);
      planCells.push({
        rowKey: row.rowKey,
        questionId,
        sourceId: row.sourceId,
        workId: row.workId,
        sourceTitle: row.title,
        sourceAuthor: row.author,
        questionTitle: col.title,
        allowed: false,
        blockedReason: reason,
        excerptCount: 0,
        promptChars: 0,
        willSend: [],
        excluded: [exRec],
        prompt: null,
        excerpts: [],
      });
      continue;
    }

    const claimTitles = col.claims.map((c) => c.title);
    const queryText = [col.title, ...claimTitles].join(' ');
    const { excerpts, skippedExclusions } = await selectRelevantExcerptsForBook(archiveDir, row.workId, queryText, {
      bookTitle: row.title,
      exclusions,
      archiveMap,
    });
    for (const sk of skippedExclusions) {
      if (!excluded.some((e) => e.ref === sk.ref)) excluded.push(sk);
    }

    if (excerpts.length === 0 && skippedExclusions.length > 0) {
      const reason = `All candidate passages in "${row.title}" are marked never to be sent to agents.`;
      planCells.push({
        rowKey: row.rowKey,
        questionId,
        sourceId: row.sourceId,
        workId: row.workId,
        sourceTitle: row.title,
        sourceAuthor: row.author,
        questionTitle: col.title,
        allowed: false,
        blockedReason: reason,
        excerptCount: 0,
        promptChars: 0,
        willSend: [],
        excluded: skippedExclusions,
        prompt: null,
        excerpts: [],
      });
      continue;
    }

    const prompt = buildCellProposalPrompt({
      sourceTitle: row.title,
      sourceAuthor: row.author,
      questionTitle: col.title,
      claimTitles,
      excerpts,
    });
    totalChars += prompt.length;

    const bookHeader = row.author ? `${row.title} by ${row.author}` : row.title;
    const willSend = [
      {
        ref: row.workId,
        workId: row.workId,
        kind: 'book',
        id: row.workId,
        title: bookHeader,
        text: bookHeader,
        chars: bookHeader.length,
      },
      ...excerpts.map((ex) => ({
        ref: ex.blockId,
        workId: row.workId,
        kind: 'passage',
        id: ex.blockId,
        title: `${row.title}${ex.page ? ` (${ex.page})` : ` (${ex.blockId})`}`,
        text: ex.text,
        chars: ex.text.length,
      })),
      {
        ref: questionId,
        kind: 'question',
        id: questionId,
        title: col.title,
        text: col.title,
        chars: col.title.length,
      },
      ...col.claims.map((c) => ({
        ref: c.id,
        kind: 'claim',
        id: c.id,
        title: c.title,
        text: c.title,
        chars: c.title.length,
      })),
    ];

    planCells.push({
      rowKey: row.rowKey,
      questionId,
      sourceId: row.sourceId,
      workId: row.workId,
      sourceTitle: row.title,
      sourceAuthor: row.author,
      questionTitle: col.title,
      allowed: true,
      blockedReason: null,
      excerptCount: excerpts.length,
      promptChars: prompt.length,
      willSend,
      excluded: skippedExclusions,
      prompt,
      excerpts,
    });
  }

  const allowedCount = planCells.filter((c) => c.allowed).length;
  return {
    agent,
    agentName: AGENT_DISPLAY_NAME[agent] || agent,
    allowed: allowedCount > 0,
    blockedReason: allowedCount === 0 ? (planCells[0]?.blockedReason || 'No chosen cells can be sent to agents.') : null,
    cellCount: planCells.length,
    allowedCount,
    planCells,
    excluded,
    totalChars,
    estimatedTokens: Math.ceil(totalChars / 4),
  };
}

/**
 * Disclosure preview BEFORE an agent is asked (agents 5).
 * Returns exactly what will be sent and how much, with zero CLI/network calls.
 */
export async function previewTableProposals(archiveDir, projectId, { agent, cells }) {
  const plan = await prepareProposalPlan(archiveDir, projectId, { agent, cells });
  return {
    allowed: plan.allowed,
    blockedReason: plan.blockedReason,
    agent: plan.agent,
    agentName: plan.agentName,
    cellCount: plan.cellCount,
    allowedCount: plan.allowedCount,
    cells: plan.planCells.map((c) => ({
      rowKey: c.rowKey,
      questionId: c.questionId,
      sourceTitle: c.sourceTitle,
      questionTitle: c.questionTitle,
      allowed: c.allowed,
      blockedReason: c.blockedReason,
      excerptCount: c.excerptCount,
      promptChars: c.promptChars,
      willSend: c.willSend,
    })),
    excluded: plan.excluded,
    totalChars: plan.totalChars,
    estimatedTokens: plan.estimatedTokens,
  };
}

export function stopTableProposalRun(projectId, runId) {
  const run = activeTableRuns.get(runId);
  if (!run || (projectId && run.projectId !== projectId)) {
    return { ok: false, stopped: false };
  }
  run.controller.abort();
  return { ok: true, runId, stopped: true };
}

/**
 * Run verified agent proposals for ONLY the chosen cells, saving each cell atomically as it arrives.
 * Can be stopped at any time via `signal` or `stopTableProposalRun(projectId, runId)`; everything
 * saved before the stop stays on disk.
 */
export async function runTableProposals(
  archiveDir,
  projectId,
  { agent, cells, confirm = false },
  { signal = null, onEvent = null } = {}
) {
  if (confirm !== true) {
    throw httpError(400, 'Preview what will be sent first, then pass confirm: true to ask the agent.');
  }
  const plan = await prepareProposalPlan(archiveDir, projectId, { agent, cells });
  const runId = `tbl-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const controller = new AbortController();

  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  activeTableRuns.set(runId, { projectId, agent: plan.agent, controller });
  const emit = (event, data) => {
    if (typeof onEvent === 'function') onEvent(event, data);
  };

  const summary = {
    runId,
    agent: plan.agent,
    agentName: plan.agentName,
    stopped: false,
    completed: 0,
    proposed: 0,
    none: 0,
    excluded: 0,
    rejected: 0,
    results: [],
  };

  emit('started', { runId, agent: plan.agent, agentName: plan.agentName, total: plan.planCells.length });

  try {
    for (const cell of plan.planCells) {
      if (controller.signal.aborted) {
        summary.stopped = true;
        break;
      }

      if (!cell.allowed) {
        const resObj = {
          runId,
          rowKey: cell.rowKey,
          questionId: cell.questionId,
          status: 'excluded',
          agent: plan.agent,
          reason: cell.blockedReason,
        };
        summary.excluded += 1;
        summary.completed += 1;
        summary.results.push(resObj);
        emit('cell', resObj);
        continue;
      }

      // If book has zero text blocks, record honest signed nothing-found without calling CLI
      if (cell.excerpts.length === 0) {
        const notFound = await recordNotFoundCheck(archiveDir, projectId, {
          rowKey: cell.rowKey,
          questionId: cell.questionId,
          agent: plan.agent,
          reason: 'No readable passages were found in this book.',
        });
        const resObj = {
          runId,
          rowKey: cell.rowKey,
          questionId: cell.questionId,
          status: 'none',
          agent: plan.agent,
          notFound,
        };
        summary.none += 1;
        summary.completed += 1;
        summary.results.push(resObj);
        emit('cell', resObj);
        continue;
      }

      // Re-check exclusions right before calling the agent so a book or passage closed mid-run never leaves.
      const liveExcl = await exclusionsForAgents(archiveDir);
      if (liveExcl.items.length > 0) {
        const liveMap = await loadArchiveExclusionMap(archiveDir);
        const liveHit = matchExclusion(liveExcl, cell.workId, { workId: cell.workId }, liveMap)
          || cell.excerpts.map((ex) => matchExclusion(liveExcl, ex.blockId, { workId: cell.workId, textId: ex.textId, blockId: ex.blockId }, liveMap)).find(Boolean);
        if (liveHit) {
          const resObj = {
            runId,
            rowKey: cell.rowKey,
            questionId: cell.questionId,
            status: 'excluded',
            agent: plan.agent,
            reason: `"${cell.sourceTitle}" is marked never to be sent to agents.`,
          };
          summary.excluded += 1;
          summary.completed += 1;
          summary.results.push(resObj);
          emit('cell', resObj);
          continue;
        }
      }

      // Log outbound disclosure before calling the agent
      const sent = await recordOutbound(archiveDir, {
        agent: plan.agent,
        purpose: 'reading-table',
        place: 'questions',
        items: cell.willSend,
        excluded: cell.excluded || plan.excluded,
        promptChars: cell.promptChars,
      });

      let replyText = '';
      try {
        if (tableProposalRunnerOverride) {
          replyText = await tableProposalRunnerOverride({
            agent: plan.agent,
            archiveDir,
            projectId,
            cell,
            prompt: cell.prompt,
            signal: controller.signal,
          });
        } else {
          const out = await streamAgentReply({
            agent: plan.agent,
            prompt: cell.prompt,
            typed: cell.questionTitle,
            archiveDir,
            outboundId: sent.id,
            signal: controller.signal,
            useMcp: false,
            timeoutMs: PROPOSE_TIMEOUT_MS,
          });
          replyText = typeof out === 'string' ? out : (out?.text || '');
        }
      } catch (err) {
        if (controller.signal.aborted || err?.name === 'AbortError' || err?.code === 'ABORTED' || err?.errorCode === 'stopped') {
          summary.stopped = true;
          break;
        }
        const resObj = {
          runId,
          rowKey: cell.rowKey,
          questionId: cell.questionId,
          status: 'error',
          agent: plan.agent,
          reason: err?.message || 'Agent request failed.',
        };
        summary.rejected += 1;
        summary.completed += 1;
        summary.results.push(resObj);
        emit('cell', resObj);
        // It would say the same of every other cell: they are left as they are, to be asked for later.
        if (NO_USE_GOING_ON.has(err?.errorCode)) break;
        continue;
      }

      if (controller.signal.aborted) {
        summary.stopped = true;
        break;
      }

      const parsed = parseAgentProposalJson(replyText);
      if (!parsed) {
        const resObj = {
          runId,
          rowKey: cell.rowKey,
          questionId: cell.questionId,
          status: 'rejected',
          agent: plan.agent,
          reason: `${plan.agentName} gave no answer that can be read.`,
        };
        summary.rejected += 1;
        summary.completed += 1;
        summary.results.push(resObj);
        emit('cell', resObj);
        continue;
      }

      // Honest silence: agent says nothing in this book addresses the question
      if (parsed.found === false) {
        const notFound = await recordNotFoundCheck(archiveDir, projectId, {
          rowKey: cell.rowKey,
          questionId: cell.questionId,
          agent: plan.agent,
          reason: typeof parsed.reason === 'string' && parsed.reason.trim()
            ? parsed.reason.trim()
            : 'Nothing relevant found in this book.',
        });
        const resObj = {
          runId,
          rowKey: cell.rowKey,
          questionId: cell.questionId,
          status: 'none',
          agent: plan.agent,
          notFound,
        };
        summary.none += 1;
        summary.completed += 1;
        summary.results.push(resObj);
        emit('cell', resObj);
        continue;
      }

      // Agent proposed a passage: strictly verify verbatim against real block text on disk!
      const proposedTextId = typeof parsed.textId === 'string' ? parsed.textId.trim() : '';
      const proposedBlockId = typeof parsed.blockId === 'string' ? parsed.blockId.trim() : '';
      const proposedQuote = typeof parsed.quote === 'string' ? parsed.quote.trim() : '';
      const allowedRelations = new Set(['supports', 'contradicts', 'answers', 'context']);
      const rawRel = typeof parsed.relation === 'string' ? parsed.relation.trim().toLowerCase() : 'answers';
      const relation = allowedRelations.has(rawRel) ? rawRel : 'answers';

      const allowedBlockIds = new Set(cell.excerpts.map((ex) => `${ex.textId}::${ex.blockId}`));
      let loadedBlock = null;
      if (proposedTextId && proposedBlockId && proposedQuote.length >= 6 && allowedBlockIds.has(`${proposedTextId}::${proposedBlockId}`)) {
        try {
          loadedBlock = await loadBookBlock(archiveDir, {
            workId: cell.workId,
            textId: proposedTextId,
            blockId: proposedBlockId,
          });
        } catch {
          loadedBlock = null;
        }
      }

      const located = loadedBlock?.exists
        ? locateVerbatimQuote(loadedBlock.text, proposedQuote)
        : null;

      if (!located || located.quote.trim().length < 6 || loadedBlock.workId !== cell.workId) {
        const resObj = {
          runId,
          rowKey: cell.rowKey,
          questionId: cell.questionId,
          status: 'rejected',
          agent: plan.agent,
          reason: 'The words it gave do not stand in the book.',
        };
        summary.rejected += 1;
        summary.completed += 1;
        summary.results.push(resObj);
        emit('cell', resObj);
        continue;
      }

      const page = pageLabelOfBlock(loadedBlock.block, located.start);
      const noteTitle = typeof parsed.note === 'string' && parsed.note.trim()
        ? parsed.note.trim()
        : located.quote;

      const savedNote = await createResearchNote(archiveDir, projectId, {
        kind: 'evidence',
        title: noteTitle,
        status: 'proposed',
        proposedBy: plan.agent,
        parentId: cell.questionId,
        links: [
          {
            ref: cell.questionId,
            relation,
            ...(cell.sourceId ? { sourceId: cell.sourceId } : {}),
            workId: cell.workId,
            textId: proposedTextId,
            blockId: proposedBlockId,
            start: located.start,
            end: located.end,
            ...(page ? { page } : {}),
            quote: located.quote,
          },
        ],
      });

      await clearNotFoundCheck(archiveDir, projectId, cell.rowKey, cell.questionId);

      const resObj = {
        runId,
        rowKey: cell.rowKey,
        questionId: cell.questionId,
        status: 'proposed',
        agent: plan.agent,
        note: savedNote,
      };
      summary.proposed += 1;
      summary.completed += 1;
      summary.results.push(resObj);
      emit('cell', resObj);
    }
  } finally {
    activeTableRuns.delete(runId);
  }

  emit('done', summary);
  return summary;
}

// ---------------------------------------------------------------------------
// Export: CSV (with spreadsheet formula-injection guard) & Landscape Word (.docx)
// ---------------------------------------------------------------------------

/**
 * Guard any cell that starts with =, +, -, @ (including after leading whitespace/tabs/CR)
 * by prefixing a single quote so spreadsheet applications never evaluate formulas.
 */
export function guardCsvCell(value) {
  let s = String(value ?? '');
  if (/^[\t\r\n ]*[=+\-@]/.test(s) || /^[\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function relationTag(rel) {
  if (rel === 'supports') return 'For';
  if (rel === 'contradicts') return 'Against';
  return '';
}

function provenanceTag(entry) {
  if (!entry?.proposedBy) return '';
  const who = AGENT_DISPLAY_NAME[entry.proposedBy] || entry.proposedBy;
  return entry.status === 'proposed' ? `Proposed by ${who}` : `Proposed by ${who}, kept`;
}

function entryNoteLabel(entry) {
  if (!entry?.title || entry.title.trim() === String(entry.quote || '').trim()) return '';
  const noteText = entry.title.trim();
  if (!entry.proposedBy || entry.reworded) return noteText;
  const who = AGENT_DISPLAY_NAME[entry.proposedBy] || entry.proposedBy;
  return `${who}: ${noteText}`;
}

export async function exportReadingTableCsv(
  archiveDir,
  projectId,
  { style = null, includeProposed = false } = {}
) {
  const table = await getReadingTable(archiveDir, projectId, { style });
  const lines = [];

  const header = ['Source', ...table.columns.map((c) => c.title)];
  lines.push(header.map(guardCsvCell).join(','));

  for (const row of table.rows) {
    const sourceCell = [row.title, row.author, row.year].filter(Boolean).join(' — ');
    const cols = [sourceCell];
    for (const col of table.columns) {
      const cell = table.cells[cellKey(row.rowKey, col.questionId)];
      const entries = (cell?.entries || []).filter((e) => includeProposed || e.status !== 'proposed');
      if (!entries.length) {
        cols.push('');
        continue;
      }
      const formatted = entries.map((e) => {
        const parts = [];
        if (e.quote) parts.push(`\u201C${e.quote}\u201D`);
        const noteText = entryNoteLabel(e);
        if (noteText) parts.push(noteText);
        const citeBits = [e.shortCitation || row.shortCitation].filter(Boolean);
        const rel = relationTag(e.relation);
        if (rel) citeBits.push(rel);
        const prov = provenanceTag(e);
        if (prov) citeBits.push(prov);
        if (citeBits.length) parts.push(`(${citeBits.join('; ')})`);
        return parts.join(' ');
      });
      cols.push(formatted.join('\n\n'));
    }
    lines.push(cols.map(guardCsvCell).join(','));
  }

  const csv = '\uFEFF' + lines.join('\r\n') + '\r\n';
  const filename = `${slugify(table.project.title, 'reading-table')}-table.csv`;
  return {
    buffer: Buffer.from(csv, 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    filename,
    table,
  };
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function wRun(text, { bold = false, italic = false, smallCaps = false, sz = null, color = null, font = null } = {}) {
  const rPr = [];
  if (font) {
    const f = escapeXml(font);
    rPr.push(`<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/>`);
  }
  if (bold) rPr.push('<w:b/><w:bCs/>');
  if (italic) rPr.push('<w:i/><w:iCs/>');
  if (smallCaps) rPr.push('<w:smallCaps/>');
  if (color) rPr.push(`<w:color w:val="${escapeXml(color)}"/>`);
  if (sz) rPr.push(`<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`);
  const pr = rPr.length ? `<w:rPr>${rPr.join('')}</w:rPr>` : '';
  return `<w:r>${pr}<w:t xml:space="preserve">${escapeXml(String(text ?? ''))}</w:t></w:r>`;
}

function wPara(runsXml, { pStyle = null, spacing = null, ind = null, keepNext = false, jc = null } = {}) {
  const pPr = [];
  if (pStyle) pPr.push(`<w:pStyle w:val="${escapeXml(pStyle)}"/>`);
  if (keepNext) pPr.push('<w:keepNext/>');
  pPr.push('<w:widowControl/>');
  if (spacing) {
    const attrs = [];
    if (spacing.before != null) attrs.push(`w:before="${spacing.before}"`);
    if (spacing.after != null) attrs.push(`w:after="${spacing.after}"`);
    if (spacing.line != null) attrs.push(`w:line="${spacing.line}" w:lineRule="auto"`);
    if (attrs.length) pPr.push(`<w:spacing ${attrs.join(' ')}/>`);
  }
  if (ind) {
    const attrs = [];
    if (ind.left != null) attrs.push(`w:left="${ind.left}"`);
    if (ind.hanging != null) attrs.push(`w:hanging="${ind.hanging}"`);
    if (attrs.length) pPr.push(`<w:ind ${attrs.join(' ')}/>`);
  }
  if (jc) pPr.push(`<w:jc w:val="${escapeXml(jc)}"/>`);
  return `<w:p><w:pPr>${pPr.join('')}</w:pPr>${runsXml}</w:p>`;
}

function cslRunsToWordXml(runs, baseOpts = {}) {
  if (!Array.isArray(runs) || !runs.length) return '';
  return runs
    .map((r) => wRun(r.text, {
      ...baseOpts,
      bold: Boolean(baseOpts.bold || r.bold),
      italic: Boolean(baseOpts.italic || r.italic),
      smallCaps: Boolean(baseOpts.smallCaps || r.smallCaps),
    }))
    .join('');
}

function buildTableStylesXml() {
  return `${XML_HEADER}<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Georgia"/>
        <w:sz w:val="19"/>
        <w:szCs w:val="19"/>
        <w:color w:val="1F1B18"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:before="0" w:after="60" w:line="264" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="0" w:after="140" w:line="280" w:lineRule="auto"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="280" w:after="100" w:line="264" w:lineRule="auto"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="BibEntry">
    <w:name w:val="Bibliography Entry"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:spacing w:before="0" w:after="80" w:line="276" w:lineRule="auto"/>
      <w:ind w:left="720" w:hanging="720"/>
    </w:pPr>
    <w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>
  </w:style>
</w:styles>`;
}

function buildFooterXml() {
  return `${XML_HEADER}<w:ftr xmlns:w="${W_NS}">
  <w:p>
    <w:pPr><w:jc w:val="right"/></w:pPr>
    <w:r><w:rPr><w:sz w:val="17"/><w:szCs w:val="17"/><w:color w:val="6B635B"/></w:rPr><w:t xml:space="preserve">Page </w:t></w:r>
    <w:r><w:rPr><w:sz w:val="17"/><w:szCs w:val="17"/><w:color w:val="6B635B"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:rPr><w:sz w:val="17"/><w:szCs w:val="17"/><w:color w:val="6B635B"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>
    <w:r><w:rPr><w:sz w:val="17"/><w:szCs w:val="17"/><w:color w:val="6B635B"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>
    <w:r><w:rPr><w:sz w:val="17"/><w:szCs w:val="17"/><w:color w:val="6B635B"/></w:rPr><w:t xml:space="preserve"> of </w:t></w:r>
    <w:r><w:rPr><w:sz w:val="17"/><w:szCs w:val="17"/><w:color w:val="6B635B"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:rPr><w:sz w:val="17"/><w:szCs w:val="17"/><w:color w:val="6B635B"/></w:rPr><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>
    <w:r><w:rPr><w:sz w:val="17"/><w:szCs w:val="17"/><w:color w:val="6B635B"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>
  </w:p>
</w:ftr>`;
}

/**
 * Export the reading table as a landscape Word (.docx) document readable at 5+ questions wide,
 * with a repeating heading row on every page, exact page/short citations in every cell,
 * and the formatted bibliography beneath the table.
 */
export async function exportReadingTableDocx(
  archiveDir,
  projectId,
  { style = null, includeProposed = false } = {}
) {
  const table = await getReadingTable(archiveDir, projectId, { style });

  // US Letter landscape: 11" x 8.5" (15840 x 12240 twips); 0.6" left/right margins -> 14112 twips usable width
  const pageWidth = 15840;
  const pageHeight = 12240;
  const marginLR = 864;
  const marginTB = 900;
  const contentWidth = pageWidth - marginLR * 2; // 14112 twips

  const qCount = table.columns.length;
  const sourceColW = qCount === 0
    ? contentWidth
    : Math.max(2000, Math.min(2800, Math.round(contentWidth * (qCount >= 5 ? 0.175 : 0.22))));
  const qColW = qCount > 0 ? Math.floor((contentWidth - sourceColW) / qCount) : 0;
  const colWidths = [sourceColW, ...Array.from({ length: qCount }, () => qColW)];
  // Adjust last column for integer rounding so grid matches total width
  const totalW = colWidths.reduce((a, b) => a + b, 0);
  if (colWidths.length > 0 && totalW !== contentWidth) {
    colWidths[colWidths.length - 1] += contentWidth - totalW;
  }

  // Scale body font slightly only when wider than 6 columns so 5-question tables stay a crisp 9.5pt (19 half-points)
  const cellSz = qCount >= 7 ? 17 : 18;
  const citeSz = qCount >= 7 ? 15 : 16;

  const gridColsXml = colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');

  const cellXml = (width, paragraphsXml, { shading = null } = {}) => {
    const shd = shading ? `<w:shd w:val="clear" w:color="auto" w:fill="${escapeXml(shading)}"/>` : '';
    const inner = paragraphsXml && paragraphsXml.length ? paragraphsXml : wPara('');
    return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${shd}<w:vAlign w:val="top"/></w:tcPr>${inner}</w:tc>`;
  };

  // Header row (repeated on every page via w:tblHeader)
  const headerCells = [
    cellXml(colWidths[0], wPara(wRun('Source', { bold: true, sz: cellSz }), { spacing: { before: 20, after: 20, line: 240 } }), { shading: 'F2EFE9' }),
    ...table.columns.map((col, idx) =>
      cellXml(
        colWidths[idx + 1],
        wPara(wRun(smartenText(col.title), { bold: true, sz: cellSz }), { spacing: { before: 20, after: 20, line: 240 } }),
        { shading: 'F2EFE9' }
      )
    ),
  ];
  const headerRowXml = `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${headerCells.join('')}</w:tr>`;

  // Body rows
  const bodyRowsXml = table.rows.map((row) => {
    const srcParas = [
      wPara(wRun(smartenText(row.title), { bold: true, italic: true, sz: cellSz }), { spacing: { before: 20, after: 30, line: 240 } }),
    ];
    const metaLine = [row.author, row.year].filter(Boolean).join(', ');
    if (metaLine) {
      srcParas.push(wPara(wRun(smartenText(metaLine), { sz: citeSz, color: '5C544D' }), { spacing: { before: 0, after: 20, line: 230 } }));
    }

    let rowChars = 0;
    const rowCells = [cellXml(colWidths[0], srcParas.join(''))];

    for (let i = 0; i < table.columns.length; i++) {
      const col = table.columns[i];
      const cell = table.cells[cellKey(row.rowKey, col.questionId)];
      const entries = (cell?.entries || []).filter((e) => includeProposed || e.status !== 'proposed');
      if (!entries.length) {
        rowCells.push(cellXml(colWidths[i + 1], ''));
        continue;
      }

      const paras = [];
      entries.forEach((e, idx) => {
        rowChars += (e.quote?.length || 0) + (e.title?.length || 0);
        const gapBefore = idx > 0 ? 100 : 20;
        if (e.quote) {
          paras.push(
            wPara(
              wRun(`\u201C${smartenText(e.quote)}\u201D`, { sz: cellSz }),
              { spacing: { before: gapBefore, after: 40, line: 244 } }
            )
          );
        }
        const noteText = entryNoteLabel(e);
        if (noteText) {
          paras.push(
            wPara(
              wRun(smartenText(noteText), { sz: citeSz, color: '3D3732' }),
              { spacing: { before: e.quote ? 0 : gapBefore, after: 40, line: 236 } }
            )
          );
        }
        const citeRuns = e.shortCitationRuns?.length
          ? cslRunsToWordXml(e.shortCitationRuns, { sz: citeSz, color: '5C544D' })
          : wRun(smartenText(e.shortCitation || row.shortCitation), { sz: citeSz, color: '5C544D' });
        const tags = [];
        const rel = relationTag(e.relation);
        if (rel) tags.push(rel);
        const prov = provenanceTag(e);
        if (prov) tags.push(prov);
        const tagXml = tags.length ? wRun(`  [${tags.join(' \u00B7 ')}]`, { sz: citeSz, color: '7A5C3E' }) : '';
        paras.push(
          wPara(citeRuns + tagXml, { spacing: { before: 0, after: 40, line: 230 } })
        );
      });
      rowCells.push(cellXml(colWidths[i + 1], paras.join('')));
    }

    const rowPr = rowChars < 1200 ? '<w:trPr><w:cantSplit/></w:trPr>' : '';
    return `<w:tr>${rowPr}${rowCells.join('')}</w:tr>`;
  });

  const tableXml = `<w:tbl>
  <w:tblPr>
    <w:tblW w:w="${contentWidth}" w:type="dxa"/>
    <w:tblBorders>
      <w:top w:val="single" w:sz="8" w:space="0" w:color="4A433D"/>
      <w:left w:val="none"/>
      <w:bottom w:val="single" w:sz="8" w:space="0" w:color="4A433D"/>
      <w:right w:val="none"/>
      <w:insideH w:val="single" w:sz="4" w:space="0" w:color="D6CFC4"/>
      <w:insideV w:val="single" w:sz="4" w:space="0" w:color="D6CFC4"/>
    </w:tblBorders>
    <w:tblLayout w:type="fixed"/>
    <w:tblCellMar>
      <w:top w:w="90" w:type="dxa"/>
      <w:bottom w:w="90" w:type="dxa"/>
      <w:left w:w="110" w:type="dxa"/>
      <w:right w:w="110" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
  <w:tblGrid>${gridColsXml}</w:tblGrid>
  ${headerRowXml}
  ${bodyRowsXml.join('\n  ')}
</w:tbl>`;

  const bodyParts = [
    wPara(wRun(smartenText(table.project.title), { bold: true, sz: 32 }), { pStyle: 'Title' }),
    tableXml,
  ];

  if (table.bibliography.length > 0) {
    bodyParts.push(wPara(wRun('Bibliography', { bold: true, sz: 24 }), { pStyle: 'Heading2', keepNext: true }));
    for (const bib of table.bibliography) {
      const bibRuns = bib.runs?.length
        ? cslRunsToWordXml(bib.runs, { sz: 20 })
        : wRun(smartenText(bib.text || ''), { sz: 20 });
      bodyParts.push(wPara(bibRuns, { pStyle: 'BibEntry' }));
    }
  }

  const sectPr = `<w:sectPr>
    <w:footerReference w:type="default" r:id="rId2"/>
    <w:pgSz w:w="${pageWidth}" w:h="${pageHeight}" w:orient="landscape"/>
    <w:pgMar w:top="${marginTB}" w:right="${marginLR}" w:bottom="${marginTB}" w:left="${marginLR}" w:header="450" w:footer="450" w:gutter="0"/>
  </w:sectPr>`;

  const documentXml = `${XML_HEADER}<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}">
  <w:body>
    ${bodyParts.join('\n    ')}
    ${sectPr}
  </w:body>
</w:document>`;

  const contentTypesXml = `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`;

  const relsXml = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`;

  const docRelsXml = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
</Relationships>`;

  const settingsXml = `${XML_HEADER}<w:settings xmlns:w="${W_NS}"><w:defaultTabStop w:val="720"/></w:settings>`;

  const nowIso = new Date().toISOString();
  const coreXml = `${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(table.project.title)}</dc:title>
  <dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>
</cp:coreProperties>`;

  const buffer = buildZip([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: relsXml },
    { name: 'word/_rels/document.xml.rels', data: docRelsXml },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/styles.xml', data: buildTableStylesXml() },
    { name: 'word/settings.xml', data: settingsXml },
    { name: 'word/footer1.xml', data: buildFooterXml() },
    { name: 'docProps/core.xml', data: coreXml },
  ]);

  const filename = `${slugify(table.project.title, 'reading-table')}-table.docx`;
  return {
    buffer,
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    filename,
    table,
  };
}
