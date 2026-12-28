// Archive passage unit extractor for Alexandria connections.
// Normalizes book blocks, footnotes, annotations, manuscript paragraphs, and human memories
// into addressable passage units whose refs resolve directly via ALEXANDRIA.get(ref)
// and whose character offsets align strictly with ALEXANDRIA.textOf(ref).

import crypto from 'node:crypto';
import { passageBlocks } from '../passage-blocks.mjs';
import {
  isLinkedNoteRef,
  resolveLinkedNoteRefSync,
} from './linked-notes.mjs';
import {
  countWords,
  createYieldBudget,
  extractContentTokens,
  isBoilerplateBlock,
  isBoilerplateChapter,
  normalizeText,
} from './text-utils.mjs';
import { openFile } from '../memory/as-given.mjs';
import { blank, given } from '../../ui/desk/withheld.js';

/** The chapters of the books in an archive. The guide is about the app: nothing is looked for between it and your books. */
function chaptersOf(archive) {
  const guide = new Set((archive?.works || []).filter((w) => w.guide).map((w) => w.id));
  return (archive?.texts || []).filter((t) => !guide.has(t.workId));
}

export function isEditorialFootnote(text, author) {
  const s = String(text || '').trim();
  if (!s) return true;
  if (/^(?:see\s+note|cf\.|compare\s+p\.|ed\.|trans\.|editor[’']s\s+note)/i.test(s)) return true;
  // Biographical encyclopedia glossary notes added by editors ("Baron George Cuvier (1769-1832). An illustrious...")
  if (/^[A-Z][^\n]{1,70}\((?:c\.\s*)?\d{3,4}\s*[-–—]\s*\d{3,4}\)\.?/.test(s)) return true;
  const rawParts = author
    ? String(author).trim().replace(/[^A-Za-zÀ-ÖØ-öø-ÿ'\-\s]/g, ' ').split(/\s+/).filter((p) => p.length >= 4)
    : [];
  const last = rawParts.pop() || '';
  if (last) {
    // Match surname case-sensitively (TitleCase or ALLCAPS) so ordinary lowercase words like "king" are never dropped
    const titled = last[0].toUpperCase() + last.slice(1).toLowerCase();
    const upper = last.toUpperCase();
    const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const namePat = titled === upper ? esc(titled) : `(?:${esc(titled)}|${esc(upper)})`;
    const refRe = new RegExp(`\\b${namePat}(?:['’]s|\\s+(?:says|wrote|writes|refers|quotes|alludes|means|uses|had|was|is))\\b`);
    if (refRe.test(s)) return true;
  }
  return false;
}

const AGENT_NAMES = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
};

const HUMAN_TURN_OWNERS = new Set(['owner', 'you', 'human', 'me', 'self', 'user']);

function blockTextOf(block) {
  if (!block || typeof block !== 'object') return '';
  if (Array.isArray(block.lines) && block.lines.length > 0) {
    return block.lines.map((l) => (typeof l === 'string' ? l : String(l?.text || ''))).join('\n');
  }
  return String(block.text || '');
}

function shortContentHash(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex').slice(0, 12);
}

/**
 * Build a deterministic SHA-256 fingerprint over the FULL text and contextText
 * of every extracted archive unit so any edit anywhere invalidates the cache.
 */
export function fingerprintUnits(units) {
  const hash = crypto.createHash('sha256');
  hash.update(`n=${units.length}\n`);
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    hash.update(u.unitId);
    hash.update('\0');
    hash.update(u.ref);
    hash.update('\0');
    hash.update(u.text);
    hash.update('\0');
    hash.update(u.contextText || '');
    hash.update('\n');
  }
  return `${units.length}:${hash.digest('hex').slice(0, 32)}`;
}

/**
 * Cooperative async counterpart to `fingerprintUnits` producing the exact same SHA-256
 * fingerprint while yielding periodically to keep the Node.js event loop responsive.
 */
export async function fingerprintUnitsAsync(units, maybeYield = createYieldBudget(12)) {
  const hash = crypto.createHash('sha256');
  hash.update(`n=${units.length}\n`);
  for (let i = 0; i < units.length; i++) {
    if ((i & 511) === 511) await maybeYield();
    const u = units[i];
    hash.update(u.unitId);
    hash.update('\0');
    hash.update(u.ref);
    hash.update('\0');
    hash.update(u.text);
    hash.update('\0');
    hash.update(u.contextText || '');
    hash.update('\n');
  }
  return `${units.length}:${hash.digest('hex').slice(0, 32)}`;
}

function finalizeBookRawUnit(item) {
  const own = extractContentTokens(item.text);
  const ctxTok = item.contextText !== item.text ? extractContentTokens(item.contextText) : own;
  if (!item.explicitlyRequested && own.stems.length < 3 && ctxTok.stems.length < 3) return null;
  const copy = { ...item };
  delete copy.explicitlyRequested;
  return {
    ...copy,
    contentHash: shortContentHash(item.text),
    tokens: own.tokens,
    stems: own.stems,
    contextStems: ctxTok.stems,
  };
}

function selectBookRawIndices(rawCandidateBlocks, maxBookBlocksPerWork) {
  const cap = Number.isFinite(maxBookBlocksPerWork) && maxBookBlocksPerWork > 0
    ? Math.floor(maxBookBlocksPerWork)
    : rawCandidateBlocks.length;

  const chosenIndices = new Set();
  let skipped = 0;
  if (rawCandidateBlocks.length <= cap) {
    for (let idx = 0; idx < rawCandidateBlocks.length; idx++) chosenIndices.add(idx);
  } else {
    const step = rawCandidateBlocks.length / cap;
    for (let pos = 0; pos < rawCandidateBlocks.length && chosenIndices.size < cap; pos += step) {
      chosenIndices.add(Math.floor(pos));
    }
    for (let idx = 0; idx < rawCandidateBlocks.length; idx++) {
      if (rawCandidateBlocks[idx].explicitlyRequested) chosenIndices.add(idx);
    }
    skipped = Math.max(0, rawCandidateBlocks.length - chosenIndices.size);
  }
  return { sortedIdx: [...chosenIndices].sort((a, b) => a - b), skipped };
}

/** A margin note with what you wrote for yourself in it as spaces, so that places in it stay; with nothing else in it, it is a bare mark. */
const openNote = (a) => { const note = typeof a.note === 'string' ? blank(a.note) : a.note; return { ...a, note: typeof note === 'string' && note !== a.note && !note.trim() ? '' : note }; };
function buildAnnotationUnit(all, workById) {
  if (!all || !all.id || all.unplacedBlocks) return null;
  const a = openNote(all);
  const hasNoteProp = typeof a.note === 'string' && a.note.length > 0;
  const hasUserNote = Boolean(String(a.note || '').trim());
  const rawText = String(hasNoteProp ? a.note : (a.quote || ''));
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  if (isBoilerplateBlock(trimmed, { isHuman: hasUserNote })) return null;
  const leadWs = rawText.length - rawText.trimStart().length;
  const contextText = [trimmed, a.quote].filter(Boolean).join('\n');
  const own = extractContentTokens(trimmed);
  const ctxTok = contextText !== trimmed ? extractContentTokens(contextText) : own;
  if (own.stems.length < 2) return null;

  const w = workById.get(a.workId);
  return {
    unitId: a.id,
    ref: a.id,
    type: 'annotation',
    provenance: hasUserNote ? 'human' : 'book',
    hasUserNote,
    workId: hasUserNote ? `notes:${a.workId || 'archive'}` : (a.workId || 'notes:archive'),
    sourceWorkId: a.workId || null,
    targetRef: a.target || null,
    ...(a.further && { targetRefs: passageBlocks(a) }),
    textId: a.textId || null,
    workTitle: hasUserNote
      ? (w ? `Your note on ${w.short || w.title}` : 'Your note')
      : (w ? `${w.short || w.title} (highlighted passage)` : 'Highlighted passage'),
    author: hasUserNote ? 'You' : (w?.author || 'Unknown'),
    year: hasUserNote
      ? (typeof a.date === 'string' ? parseInt(a.date.slice(0, 4), 10) || null : null)
      : (typeof w?.year === 'number' ? w.year : null),
    date: a.date || null,
    annotationKind: a.kind || (hasUserNote ? 'note' : 'highlight'),
    chapterTitle: w ? `${w.short || w.title} (${a.kind || (hasUserNote ? 'note' : 'highlight')})` : (a.kind || 'note'),
    chapterIdx: 0,
    chapterCount: 1,
    blockIdx: 0,
    charOffset: leadWs,
    form: 'prose',
    text: trimmed,
    contextText,
    quote: a.quote || '',
    words: countWords(trimmed),
    contentHash: shortContentHash(trimmed),
    tokens: own.tokens,
    stems: own.stems,
    contextStems: ctxTok.stems,
  };
}

function buildManuscriptChapterUnits(ms, ch, ci, chapterCount, msCharacters, mustInclude) {
  const out = [];
  if (!ch || !ch.id) return out;
  const paras = Array.isArray(ch.text) && ch.text.length > 0
    ? ch.text
    : (Array.isArray(ch.opening) && ch.opening.length > 0 ? ch.opening : []);
  if (paras.length === 0) return out;
  // What you noted for yourself in a draft is nobody's passage, also where the note runs over several paragraphs.
  const open = blank(paras.map((p) => String(p || '')).join('\n\n'));

  let cursor = 0;
  for (let pi = 0; pi < paras.length; pi++) {
    const paraOffset = cursor;
    const rawPara = open.slice(cursor, cursor + String(paras[pi] || '').length);
    cursor += rawPara.length + 2;

    const trimmed = rawPara.trim();
    if (!trimmed || isBoilerplateBlock(trimmed, { isHuman: true })) continue;
    const leadWs = rawPara.length - rawPara.trimStart().length;
    const { tokens, stems } = extractContentTokens(trimmed);
    const minStems = mustInclude && mustInclude.has(ch.id) ? 1 : 3;
    if (stems.length < minStems) continue;

    out.push({
      unitId: `${ch.id}#p${pi + 1}`,
      ref: ch.id,
      type: 'chapter',
      provenance: 'human',
      workId: ms.id,
      manuscriptId: ms.id,
      textId: ch.id,
      workTitle: given(ms.title) || ms.id,
      author: 'You',
      year: typeof ch.lastEdited === 'string' ? parseInt(ch.lastEdited.slice(0, 4), 10) || null : null,
      date: ch.lastEdited || ms.started || null,
      chapterTitle: given(ch.title) || `Chapter ${ch.n ?? ci + 1}`,
      chapterIdx: ci,
      chapterCount,
      blockIdx: pi,
      charOffset: paraOffset + leadWs,
      declaredCharacters: msCharacters.map((c) => c?.name).filter(Boolean),
      form: 'prose',
      text: trimmed,
      contextText: trimmed,
      words: countWords(trimmed),
      contentHash: shortContentHash(trimmed),
      tokens,
      stems,
      contextStems: stems,
    });
  }
  return out;
}

function buildMemoryUnits(h, mustInclude) {
  const out = [];
  if (!h || !h.id) return out;
  const baseParas = Array.isArray(h.text) ? h.text.map((p) => String(p || '')) : [];
  const turns = Array.isArray(h.turns) ? h.turns : [];

  const segments = [];
  for (const p of baseParas) {
    const isCorr = h.voice === 'correspondent';
    segments.push({
      raw: p,
      provenance: isCorr ? 'correspondent' : 'human',
      author: isCorr ? (h.with || 'Correspondent') : 'You',
    });
  }
  for (const t of turns) {
    const raw = String(t?.text || '');
    const whoRaw = String(t?.who || '').trim();
    const whoLow = whoRaw.toLowerCase();
    let provenance = h.voice === 'correspondent' ? 'correspondent' : 'human';
    let author = provenance === 'correspondent' ? (h.with || 'Correspondent') : 'You';
    if (whoLow && AGENT_NAMES[whoLow]) {
      provenance = whoLow;
      author = AGENT_NAMES[whoLow];
    } else if (whoRaw && !HUMAN_TURN_OWNERS.has(whoLow)) {
      provenance = 'correspondent';
      author = whoRaw;
    } else if (whoLow && HUMAN_TURN_OWNERS.has(whoLow)) {
      provenance = 'human';
      author = 'You';
    }
    segments.push({ raw, provenance, author });
  }

  if (segments.length === 0) return out;

  let cursor = 0;
  const open = blank(segments.map((s) => s.raw).join('\n\n')), title = given(h.title);   // a note to yourself may run over several paragraphs
  for (let pi = 0; pi < segments.length; pi++) {
    const seg = { ...segments[pi], raw: open.slice(cursor, cursor + segments[pi].raw.length) };
    const paraOffset = cursor;
    cursor += seg.raw.length + 2;

    const trimmed = seg.raw.trim();
    if (!trimmed || isBoilerplateBlock(trimmed, { isHuman: true })) continue;
    const leadWs = seg.raw.length - seg.raw.trimStart().length;
    const contextText = title ? `${title}. ${trimmed}` : trimmed;
    const own = extractContentTokens(trimmed);
    const ctxTok = contextText !== trimmed ? extractContentTokens(contextText) : own;
    const minStems = mustInclude && mustInclude.has(h.id) ? 1 : 2;
    if (own.stems.length < minStems) continue;

    const isCorr = seg.provenance === 'correspondent';
    const isAgent = Boolean(AGENT_NAMES[seg.provenance]);
    const workTitle = isAgent
      ? `${seg.author} (${given(h.title) || h.id})`
      : isCorr
        ? (given(h.title) ? `${seg.author}: ${given(h.title)}` : `Letter from ${seg.author}`)
        : (given(h.title) ? `Memory: ${given(h.title)}` : 'Your memory');

    out.push({
      unitId: `${h.id}#p${pi + 1}`,
      ref: h.id,
      type: 'memory',
      provenance: seg.provenance,
      workId: `memory:${h.id}`,
      textId: h.id,
      workTitle,
      author: seg.author,
      year: typeof h.date === 'string' ? parseInt(h.date.slice(0, 4), 10) || null : null,
      date: h.date || null,
      memoryKind: h.kind || 'journal',
      chapterTitle: given(h.title) || h.id,
      chapterIdx: 0,
      chapterCount: 1,
      blockIdx: pi,
      charOffset: paraOffset + leadWs,
      form: 'prose',
      text: trimmed,
      contextText,
      words: countWords(trimmed),
      contentHash: shortContentHash(trimmed),
      tokens: own.tokens,
      stems: own.stems,
      contextStems: ctxTok.stems,
    });
  }
  return out;
}

/**
 * Extract addressable passage units from a loaded archive (`loadArchive` output).
 *
 * Returns an Array of units (with non-enumerable `skippedBlocks` metadata property,
 * or callers may inspect `extractArchiveUnitsWithStats`).
 */
export function extractArchiveUnitsWithStats(archive, opts = {}) {
  const {
    maxBookBlocksPerWork = Infinity,
    includeFootnotes = true,
    mustIncludeRefs = null,
    extraUnits = null,
  } = opts;

  const mustInclude = mustIncludeRefs
    ? new Set(Array.isArray(mustIncludeRefs) || mustIncludeRefs instanceof Set ? mustIncludeRefs : [mustIncludeRefs])
    : null;

  const works = Array.isArray(archive?.works) ? archive.works : [];
  const texts = chaptersOf(archive);
  const annotations = Array.isArray(archive?.annotations) ? archive.annotations : [];
  const manuscripts = Array.isArray(archive?.manuscripts) ? archive.manuscripts : [];
  const memories = Array.isArray(archive?.memories) ? archive.memories : [];

  const workById = new Map();
  for (const w of works) workById.set(w.id, w);

  const textsByWork = new Map();
  for (const t of texts) {
    if (!textsByWork.has(t.workId)) textsByWork.set(t.workId, []);
    textsByWork.get(t.workId).push(t);
  }

  const units = [];
  let skippedBlocks = 0;

  // 1. Book blocks and footnotes
  for (const [workId, workTexts] of textsByWork) {
    const work = workById.get(workId);
    const workTitle = work?.short || work?.title || workId;
    const author = work?.author || 'Unknown';
    const year = typeof work?.year === 'number' ? work.year : null;
    const chapterCount = workTexts.length;

    const rawCandidateBlocks = [];
    for (let ci = 0; ci < workTexts.length; ci++) {
      const t = workTexts[ci];
      if (isBoilerplateChapter(t, author)) continue;
      const blocks = Array.isArray(t.blocks) ? t.blocks : [];

      for (let bi = 0; bi < blocks.length; bi++) {
        const b = blocks[bi];
        const text = blockTextOf(b);
        const explicitlyRequested = Boolean(mustInclude && (mustInclude.has(b.id) || mustInclude.has(t.id)));
        if (!explicitlyRequested && isBoilerplateBlock(text, { kind: b.kind || 'p', isHuman: false })) continue;
        const wc = countWords(text);
        if (wc === 0) continue;

        let contextText = text;
        if ((b.type === 'stanza' || b.kind === 'verse' || t.form === 'verse') && wc < 45) {
          const parts = [];
          if (bi > 0) parts.push(blockTextOf(blocks[bi - 1]));
          parts.push(text);
          if (bi + 1 < blocks.length) parts.push(blockTextOf(blocks[bi + 1]));
          contextText = parts.filter(Boolean).join('\n');
        }

        rawCandidateBlocks.push({
          unitId: b.id,
          ref: b.id,
          type: 'block',
          provenance: 'book',
          workId,
          textId: t.id,
          workTitle,
          author,
          year,
          chapterTitle: t.title || t.short || `Chapter ${ci + 1}`,
          chapterIdx: ci,
          chapterCount,
          blockIdx: bi,
          charOffset: 0,
          form: b.type === 'stanza' || b.kind === 'verse' ? 'verse' : (b.type === 'speech' ? 'dialogue' : (t.form || 'prose')),
          text,
          contextText,
          words: wc,
          explicitlyRequested,
        });
      }

      if (includeFootnotes && Array.isArray(t.footnotes)) {
        for (let fi = 0; fi < t.footnotes.length; fi++) {
          const fn = t.footnotes[fi];
          const text = Array.isArray(fn.paragraphs) ? fn.paragraphs.join('\n\n') : '';
          const explicitlyRequested = Boolean(mustInclude && mustInclude.has(fn.id));
          if (!explicitlyRequested && (isBoilerplateBlock(text, { kind: 'p', isHuman: false }) || isEditorialFootnote(text, author))) continue;
          const wc = countWords(text);
          if (wc === 0) continue;
          rawCandidateBlocks.push({
            unitId: fn.id,
            ref: fn.id,
            type: 'footnote',
            provenance: 'book',
            workId,
            textId: t.id,
            workTitle,
            author,
            year,
            chapterTitle: `${t.title || t.short || `Chapter ${ci + 1}`} (footnote ${fn.mark || fi + 1})`,
            chapterIdx: ci,
            chapterCount,
            blockIdx: blocks.length + fi,
            charOffset: 0,
            form: 'prose',
            text,
            contextText: text,
            words: wc,
            explicitlyRequested,
          });
        }
      }
    }

    const { sortedIdx, skipped } = selectBookRawIndices(rawCandidateBlocks, maxBookBlocksPerWork);
    skippedBlocks += skipped;

    for (const idx of sortedIdx) {
      const finalized = finalizeBookRawUnit(rawCandidateBlocks[idx]);
      if (finalized) units.push(finalized);
    }
  }

  // 2. Annotations (your notes & questions on books; unannotated highlights keep book provenance!)
  for (const a of annotations) {
    const u = buildAnnotationUnit(a, workById);
    if (u) units.push(u);
  }

  // 3. Manuscript chapters (split into paragraphs with exact offsets into chapter textOf)
  for (const ms of manuscripts) {
    if (!ms || !ms.id) continue;
    const chapters = Array.isArray(ms.chapters) ? ms.chapters : [];
    const msCharacters = Array.isArray(ms.characters) ? ms.characters : [];
    for (let ci = 0; ci < chapters.length; ci++) {
      const chUnits = buildManuscriptChapterUnits(ms, chapters[ci], ci, chapters.length, msCharacters, mustInclude);
      for (const u of chUnits) units.push(u);
    }
  }

  // 4. Human memory entries (honoring entry voice AND individual turn speakers!)
  for (const h of memories) {
    const mUnits = buildMemoryUnits(h, mustInclude);
    for (const u of mUnits) units.push(u);
  }

  if (Array.isArray(extraUnits) && extraUnits.length > 0) {
    for (const u of extraUnits) {
      if (u && typeof u === 'object' && u.ref && u.text) units.push(u);
    }
  }

  return { units, skippedBlocks };
}

export function extractArchiveUnits(archive, opts = {}) {
  return extractArchiveUnitsWithStats(archive, opts).units;
}

/**
 * Cooperative async counterpart to `extractArchiveUnitsWithStats`.
 * Yields periodically so extracting thousands of book blocks never stalls HTTP requests.
 */
export async function extractArchiveUnitsAsync(archive, opts = {}) {
  const {
    maxBookBlocksPerWork = Infinity,
    includeFootnotes = true,
    mustIncludeRefs = null,
    extraUnits = null,
    maybeYield = createYieldBudget(12),
  } = opts;

  const mustInclude = mustIncludeRefs
    ? new Set(Array.isArray(mustIncludeRefs) || mustIncludeRefs instanceof Set ? mustIncludeRefs : [mustIncludeRefs])
    : null;

  const works = Array.isArray(archive?.works) ? archive.works : [];
  const texts = chaptersOf(archive);
  const annotations = Array.isArray(archive?.annotations) ? archive.annotations : [];
  const manuscripts = Array.isArray(archive?.manuscripts) ? archive.manuscripts : [];
  const memories = Array.isArray(archive?.memories) ? archive.memories : [];

  const workById = new Map();
  for (const w of works) workById.set(w.id, w);

  const textsByWork = new Map();
  for (const t of texts) {
    if (!textsByWork.has(t.workId)) textsByWork.set(t.workId, []);
    textsByWork.get(t.workId).push(t);
  }

  const units = [];
  let skippedBlocks = 0;
  let ops = 0;

  // 1. Book blocks and footnotes
  for (const [workId, workTexts] of textsByWork) {
    const work = workById.get(workId);
    const workTitle = work?.short || work?.title || workId;
    const author = work?.author || 'Unknown';
    const year = typeof work?.year === 'number' ? work.year : null;
    const chapterCount = workTexts.length;

    const rawCandidateBlocks = [];
    for (let ci = 0; ci < workTexts.length; ci++) {
      const t = workTexts[ci];
      if (isBoilerplateChapter(t, author)) continue;
      const blocks = Array.isArray(t.blocks) ? t.blocks : [];

      for (let bi = 0; bi < blocks.length; bi++) {
        if ((++ops & 127) === 127) await maybeYield();
        const b = blocks[bi];
        const text = blockTextOf(b);
        const explicitlyRequested = Boolean(mustInclude && (mustInclude.has(b.id) || mustInclude.has(t.id)));
        if (!explicitlyRequested && isBoilerplateBlock(text, { kind: b.kind || 'p', isHuman: false })) continue;
        const wc = countWords(text);
        if (wc === 0) continue;

        let contextText = text;
        if ((b.type === 'stanza' || b.kind === 'verse' || t.form === 'verse') && wc < 45) {
          const parts = [];
          if (bi > 0) parts.push(blockTextOf(blocks[bi - 1]));
          parts.push(text);
          if (bi + 1 < blocks.length) parts.push(blockTextOf(blocks[bi + 1]));
          contextText = parts.filter(Boolean).join('\n');
        }

        rawCandidateBlocks.push({
          unitId: b.id,
          ref: b.id,
          type: 'block',
          provenance: 'book',
          workId,
          textId: t.id,
          workTitle,
          author,
          year,
          chapterTitle: t.title || t.short || `Chapter ${ci + 1}`,
          chapterIdx: ci,
          chapterCount,
          blockIdx: bi,
          charOffset: 0,
          form: b.type === 'stanza' || b.kind === 'verse' ? 'verse' : (b.type === 'speech' ? 'dialogue' : (t.form || 'prose')),
          text,
          contextText,
          words: wc,
          explicitlyRequested,
        });
      }

      if (includeFootnotes && Array.isArray(t.footnotes)) {
        for (let fi = 0; fi < t.footnotes.length; fi++) {
          if ((++ops & 127) === 127) await maybeYield();
          const fn = t.footnotes[fi];
          const text = Array.isArray(fn.paragraphs) ? fn.paragraphs.join('\n\n') : '';
          const explicitlyRequested = Boolean(mustInclude && mustInclude.has(fn.id));
          if (!explicitlyRequested && (isBoilerplateBlock(text, { kind: 'p', isHuman: false }) || isEditorialFootnote(text, author))) continue;
          const wc = countWords(text);
          if (wc === 0) continue;
          rawCandidateBlocks.push({
            unitId: fn.id,
            ref: fn.id,
            type: 'footnote',
            provenance: 'book',
            workId,
            textId: t.id,
            workTitle,
            author,
            year,
            chapterTitle: `${t.title || t.short || `Chapter ${ci + 1}`} (footnote ${fn.mark || fi + 1})`,
            chapterIdx: ci,
            chapterCount,
            blockIdx: blocks.length + fi,
            charOffset: 0,
            form: 'prose',
            text,
            contextText: text,
            words: wc,
            explicitlyRequested,
          });
        }
      }
    }

    const { sortedIdx, skipped } = selectBookRawIndices(rawCandidateBlocks, maxBookBlocksPerWork);
    skippedBlocks += skipped;

    for (let k = 0; k < sortedIdx.length; k++) {
      if ((k & 63) === 63) await maybeYield();
      const finalized = finalizeBookRawUnit(rawCandidateBlocks[sortedIdx[k]]);
      if (finalized) units.push(finalized);
    }
  }

  // 2. Annotations
  for (let i = 0; i < annotations.length; i++) {
    if ((i & 63) === 63) await maybeYield();
    const u = buildAnnotationUnit(annotations[i], workById);
    if (u) units.push(u);
  }

  // 3. Manuscript chapters
  for (const ms of manuscripts) {
    if (!ms || !ms.id) continue;
    const chapters = Array.isArray(ms.chapters) ? ms.chapters : [];
    const msCharacters = Array.isArray(ms.characters) ? ms.characters : [];
    for (let ci = 0; ci < chapters.length; ci++) {
      if ((ci & 7) === 7) await maybeYield();
      const chUnits = buildManuscriptChapterUnits(ms, chapters[ci], ci, chapters.length, msCharacters, mustInclude);
      for (const u of chUnits) units.push(u);
    }
  }

  // 4. Memories
  for (let i = 0; i < memories.length; i++) {
    if ((i & 31) === 31) await maybeYield();
    const mUnits = buildMemoryUnits(memories[i], mustInclude);
    for (const u of mUnits) units.push(u);
  }

  if (Array.isArray(extraUnits) && extraUnits.length > 0) {
    for (let i = 0; i < extraUnits.length; i++) {
      if ((i & 511) === 511) await maybeYield();
      const u = extraUnits[i];
      if (u && typeof u === 'object' && u.ref && u.text) units.push(u);
    }
  }

  return { units, skippedBlocks };
}

/**
 * Resolve the exact canonical textOf(ref) AND accurate attribution metadata
 * for any archive entity, matching app/server/client-runtime.js `textOf(id)` verbatim,
 * plus linked notes (`note:<relPath>`) stored under `<archive>/memory/notes/**`.
 */
export function resolveArchiveRefText(archive, ref, archiveDir = null) {
  if (!ref) return null;
  if (isLinkedNoteRef(ref)) {
    const note = resolveLinkedNoteRefSync(archiveDir, archive, ref);
    return note && { ...note, text: openFile(note.notePath, note.text) };
  }
  if (!archive) return null;

  const workById = new Map();
  for (const w of archive.works || []) workById.set(w.id, w);

  for (const t of archive.texts || []) {
    const w = workById.get(t.workId);
    const workTitle = w?.short || w?.title || t.workId;
    const author = w?.author || 'Unknown';
    const year = typeof w?.year === 'number' ? w.year : null;
    const chapterTitle = t.title || t.short || t.id;

    if (t.id === ref) {
      return {
        ref,
        type: 'text',
        provenance: 'book',
        workId: t.workId,
        textId: t.id,
        workTitle,
        author,
        year,
        chapterTitle,
        text: (t.blocks || []).map((b) => blockTextOf(b)).join('\n\n'),
      };
    }
    for (const b of t.blocks || []) {
      if (b.id === ref) {
        return {
          ref,
          type: 'block',
          provenance: 'book',
          workId: t.workId,
          textId: t.id,
          workTitle,
          author,
          year,
          chapterTitle,
          text: blockTextOf(b),
        };
      }
    }
    for (const fn of t.footnotes || []) {
      if (fn.id === ref) {
        return {
          ref,
          type: 'footnote',
          provenance: 'book',
          workId: t.workId,
          textId: t.id,
          workTitle,
          author,
          year,
          chapterTitle: `${chapterTitle} (footnote ${fn.mark || ''})`.trim(),
          text: (fn.paragraphs || []).join('\n\n'),
        };
      }
    }
  }

  for (const one of archive.annotations || []) {
    if (one.id === ref) {
      if (one.unplacedBlocks) return null;
      const a = openNote(one);
      const w = workById.get(a.workId);
      const hasNoteProp = typeof a.note === 'string' && a.note.length > 0;
      const hasUserNote = Boolean(String(a.note || '').trim());
      return {
        ref,
        type: 'annotation',
        provenance: hasUserNote ? 'human' : 'book',
        workId: hasUserNote ? `notes:${a.workId || 'archive'}` : (a.workId || 'notes:archive'),
        sourceWorkId: a.workId || null,
        targetRef: a.target || null,
        ...(a.further && { targetRefs: passageBlocks(a) }),
        textId: a.textId || null,
        workTitle: hasUserNote
          ? (w ? `Your note on ${w.short || w.title}` : 'Your note')
          : (w ? `${w.short || w.title} (highlighted passage)` : 'Highlighted passage'),
        author: hasUserNote ? 'You' : (w?.author || 'Unknown'),
        year: hasUserNote
          ? (typeof a.date === 'string' ? parseInt(a.date.slice(0, 4), 10) || null : null)
          : (typeof w?.year === 'number' ? w.year : null),
        chapterTitle: w ? `${w.short || w.title} (${a.kind || 'note'})` : (a.kind || 'note'),
        text: String(hasNoteProp ? a.note : (a.quote || '')),
      };
    }
  }

  for (const ms of archive.manuscripts || []) {
    for (const ch of ms.chapters || []) {
      if (ch.id === ref) {
        const arr = Array.isArray(ch.text) && ch.text.length > 0
          ? ch.text
          : (Array.isArray(ch.opening) && ch.opening.length > 0
            ? ch.opening
            : (ch.summary ? [ch.summary] : []));
        return {
          ref,
          type: 'chapter',
          provenance: 'human',
          workId: ms.id,
          textId: ch.id,
          workTitle: given(ms.title) || ms.id,
          author: 'You',
          year: typeof ch.lastEdited === 'string' ? parseInt(ch.lastEdited.slice(0, 4), 10) || null : null,
          chapterTitle: given(ch.title) || `Chapter ${ch.n ?? ''}`.trim(),
          text: blank(arr.join('\n\n')),
        };
      }
    }
  }

  for (const h of archive.memories || []) {
    if (h.id === ref) {
      const base = Array.isArray(h.text) ? h.text.filter((x) => String(x || '').trim().length > 0) : [];
      const turns = Array.isArray(h.turns) ? h.turns.filter((t) => String(t?.text || '').trim().length > 0) : [];
      const arr = (h.text || []).concat((Array.isArray(h.turns) ? h.turns : []).map((t) => t?.text || ''));
      const baseProv = h.voice === 'correspondent' ? 'correspondent' : 'human';
      const baseAuthor = baseProv === 'correspondent' ? (h.with || 'Correspondent') : 'You';

      // Collect actual distinct speakers across base paragraphs and turns so agent/correspondent
      // words are never falsely credited solely to "You".
      const speakerEntries = [];
      const seenLabels = new Set();
      const addSpeaker = (prov, label) => {
        if (!label || seenLabels.has(label)) return;
        seenLabels.add(label);
        speakerEntries.push({ provenance: prov, author: label });
      };
      if (base.length > 0) addSpeaker(baseProv, baseAuthor);
      for (const t of turns) {
        const whoRaw = String(t?.who || '').trim();
        const whoLow = whoRaw.toLowerCase();
        if (whoLow && AGENT_NAMES[whoLow]) {
          addSpeaker(whoLow, AGENT_NAMES[whoLow]);
        } else if (whoRaw && !HUMAN_TURN_OWNERS.has(whoLow)) {
          addSpeaker('correspondent', whoRaw);
        } else if (whoLow && HUMAN_TURN_OWNERS.has(whoLow)) {
          addSpeaker('human', 'You');
        } else {
          addSpeaker(baseProv, baseAuthor);
        }
      }

      let provenance = baseProv;
      let author = baseAuthor;
      if (speakerEntries.length === 1) {
        provenance = speakerEntries[0].provenance;
        author = speakerEntries[0].author;
      } else if (speakerEntries.length > 1) {
        const nonHuman = speakerEntries.find((s) => s.provenance !== 'human');
        provenance = nonHuman ? nonHuman.provenance : 'human';
        author = speakerEntries.map((s) => s.author).join(' and ');
      }

      const workTitle = speakerEntries.length > 1
        ? (given(h.title) ? `Conversation: ${given(h.title)}` : `Conversation (${author})`)
        : AGENT_NAMES[provenance]
          ? `${author} (${given(h.title) || h.id})`
          : provenance === 'correspondent'
            ? (given(h.title) ? `${author}: ${given(h.title)}` : `Letter from ${author}`)
            : (given(h.title) ? `Memory: ${given(h.title)}` : 'Your memory');

      return {
        ref,
        type: 'memory',
        provenance,
        workId: `memory:${h.id}`,
        textId: h.id,
        workTitle,
        author,
        year: typeof h.date === 'string' ? parseInt(h.date.slice(0, 4), 10) || null : null,
        chapterTitle: given(h.title) || h.id,
        text: blank(arr.map((p) => String(p || '')).join('\n\n')),
      };
    }
  }

  return null;
}
