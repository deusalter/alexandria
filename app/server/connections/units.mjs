// Archive passage unit extractor for Alexandria connections.
// Normalizes book blocks, footnotes, annotations, manuscript paragraphs, and human memories
// into addressable passage units whose refs resolve directly via ALEXANDRIA.get(ref)
// and whose character offsets align strictly with ALEXANDRIA.textOf(ref).

import {
  countWords,
  extractContentTokens,
  fnv1a,
  isBoilerplateBlock,
  isBoilerplateChapter,
} from './text-utils.mjs';

function blockTextOf(block) {
  if (!block || typeof block !== 'object') return '';
  if (Array.isArray(block.lines) && block.lines.length > 0) {
    return block.lines.map((l) => (typeof l === 'string' ? l : String(l?.text || ''))).join('\n');
  }
  return String(block.text || '');
}

/**
 * Build a deterministic fingerprint of archive text units for cache invalidation.
 */
export function fingerprintUnits(units) {
  let h1 = 2166136261;
  let h2 = 2166136261;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const part = `${u.unitId}|${u.ref}|${u.text.length}|${fnv1a(u.text.slice(0, 128))}`;
    const v = fnv1a(part);
    h1 = Math.imul(h1 ^ v, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (v + i * 31), 2246822519) >>> 0;
  }
  return `${units.length}:${h1.toString(16)}:${h2.toString(16)}`;
}

/**
 * Extract addressable passage units from a loaded archive (`loadArchive` output).
 *
 * Every unit carries:
 *   unitId       unique id per extracted unit (usually === ref; for multi-para chapters/memories: ref#p<idx>)
 *   ref          canonical ALEXANDRIA id (block id, footnote id, annotation id, chapter id, memory id)
 *   type         'block' | 'footnote' | 'annotation' | 'chapter' | 'memory'
 *   provenance   'book' | 'human' | 'correspondent'
 *   workId       containing work/manuscript id, or 'memory' for human memory entries
 *   textId       containing chapter/text id when applicable
 *   workTitle    display title of book / manuscript / memory
 *   author       author name or 'You'
 *   year         publication/creation year or null
 *   chapterTitle chapter/entry title
 *   chapterIdx   0-based chapter ordinal within work (for character-drift distance)
 *   chapterCount total chapters in work
 *   blockIdx     0-based block/paragraph ordinal
 *   charOffset   start offset of `text` inside `ALEXANDRIA.textOf(ref)` (0 for single-block refs)
 *   text         verbatim text of this passage unit
 *   contextText  richer text used for embedding (includes adjacent tercets for short verse, or quote+note for annotations)
 *   words        word count
 *   tokens       content words (non-stopword)
 *   stems        stemmed content words
 */
export function extractArchiveUnits(archive, opts = {}) {
  const {
    maxBookBlocksPerWork = 2500,
    includeFootnotes = true,
  } = opts;

  const works = Array.isArray(archive?.works) ? archive.works : [];
  const texts = Array.isArray(archive?.texts) ? archive.texts : [];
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

  // 1. Book blocks and footnotes
  for (const [workId, workTexts] of textsByWork) {
    const work = workById.get(workId);
    const workTitle = work?.short || work?.title || workId;
    const author = work?.author || 'Unknown';
    const year = typeof work?.year === 'number' ? work.year : null;
    const chapterCount = workTexts.length;
    let addedForWork = 0;

    // If a work has huge numbers of short stanzas (e.g., 4,821 Dante tercets), sample evenly if over cap
    // while keeping every substantive block below cap.
    const rawCandidateBlocks = [];
    for (let ci = 0; ci < workTexts.length; ci++) {
      const t = workTexts[ci];
      if (isBoilerplateChapter(t)) continue;
      const blocks = Array.isArray(t.blocks) ? t.blocks : [];

      for (let bi = 0; bi < blocks.length; bi++) {
        const b = blocks[bi];
        const text = blockTextOf(b);
        if (isBoilerplateBlock(text, { kind: b.kind || 'p', isHuman: false })) continue;
        const wc = countWords(text);

        // Build richer context for short verse stanzas so embedding captures surrounding tercets
        // while keeping `text` strictly equal to the block's own verbatim text.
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
        });
      }

      if (includeFootnotes && Array.isArray(t.footnotes)) {
        for (let fi = 0; fi < t.footnotes.length; fi++) {
          const fn = t.footnotes[fi];
          const text = Array.isArray(fn.paragraphs) ? fn.paragraphs.join('\n\n') : '';
          if (isBoilerplateBlock(text, { kind: 'p', isHuman: false })) continue;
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
            words: countWords(text),
          });
        }
      }
    }

    const step = rawCandidateBlocks.length > maxBookBlocksPerWork
      ? rawCandidateBlocks.length / maxBookBlocksPerWork
      : 1;

    for (let pos = 0; pos < rawCandidateBlocks.length && addedForWork < maxBookBlocksPerWork; pos += step) {
      const item = rawCandidateBlocks[Math.floor(pos)];
      const { tokens, stems } = extractContentTokens(item.contextText);
      if (stems.length < 3) continue;
      units.push({
        ...item,
        tokens,
        stems,
      });
      addedForWork++;
    }
  }

  // 2. Annotations (your notes & questions on books)
  for (const a of annotations) {
    if (!a || !a.id) continue;
    // Match client-runtime.js: textOf(annotation) = a.note || a.quote
    const primaryText = String(a.note || a.quote || '').trim();
    if (isBoilerplateBlock(primaryText, { isHuman: true })) continue;
    const contextText = [a.note, a.quote].filter(Boolean).join('\n');
    const { tokens, stems } = extractContentTokens(contextText);
    if (stems.length < 2) continue;

    const w = workById.get(a.workId);
    units.push({
      unitId: a.id,
      ref: a.id,
      type: 'annotation',
      provenance: 'human',
      workId: `notes:${a.workId || 'archive'}`,
      sourceWorkId: a.workId || null,
      targetRef: a.target || null,
      textId: a.textId || null,
      workTitle: w ? `Your note on ${w.short || w.title}` : 'Your note',
      author: 'You',
      year: typeof a.date === 'string' ? parseInt(a.date.slice(0, 4), 10) || null : null,
      date: a.date || null,
      annotationKind: a.kind || 'note',
      chapterTitle: w ? `${w.short || w.title} (${a.kind || 'note'})` : (a.kind || 'note'),
      chapterIdx: 0,
      chapterCount: 1,
      blockIdx: 0,
      charOffset: 0,
      form: 'prose',
      text: primaryText,
      contextText,
      quote: a.quote || '',
      words: countWords(primaryText),
      tokens,
      stems,
    });
  }

  // 3. Manuscript chapters (split into paragraphs with exact offsets into chapter textOf)
  for (const ms of manuscripts) {
    if (!ms || !ms.id) continue;
    const chapters = Array.isArray(ms.chapters) ? ms.chapters : [];
    const msCharacters = Array.isArray(ms.characters) ? ms.characters : [];
    const chapterCount = chapters.length;

    for (let ci = 0; ci < chapters.length; ci++) {
      const ch = chapters[ci];
      if (!ch || !ch.id) continue;
      const paras = Array.isArray(ch.text) && ch.text.length > 0
        ? ch.text
        : (Array.isArray(ch.opening) && ch.opening.length > 0 ? ch.opening : []);
      if (paras.length === 0) continue;

      let cursor = 0;
      for (let pi = 0; pi < paras.length; pi++) {
        const pText = String(paras[pi] || '');
        const paraOffset = cursor;
        cursor += pText.length + 2; // client-runtime joins paragraphs with '\n\n'

        if (isBoilerplateBlock(pText, { isHuman: true })) continue;
        const { tokens, stems } = extractContentTokens(pText);
        if (stems.length < 3) continue;

        units.push({
          unitId: `${ch.id}#p${pi + 1}`,
          ref: ch.id,
          type: 'chapter',
          provenance: 'human',
          workId: ms.id,
          manuscriptId: ms.id,
          textId: ch.id,
          workTitle: ms.title || ms.id,
          author: 'You',
          year: typeof ch.lastEdited === 'string' ? parseInt(ch.lastEdited.slice(0, 4), 10) || null : null,
          date: ch.lastEdited || ms.started || null,
          chapterTitle: ch.title || `Chapter ${ch.n ?? ci + 1}`,
          chapterIdx: ci,
          chapterCount,
          blockIdx: pi,
          charOffset: paraOffset,
          declaredCharacters: msCharacters.map((c) => c?.name).filter(Boolean),
          form: 'prose',
          text: pText,
          contextText: pText,
          words: countWords(pText),
          tokens,
          stems,
        });
      }
    }
  }

  // 4. Human memory entries (paragraphs with exact offsets into memory textOf)
  for (const h of memories) {
    if (!h || !h.id) continue;
    const baseParas = Array.isArray(h.text) ? h.text.map((p) => String(p || '')) : [];
    const turnTexts = Array.isArray(h.turns) ? h.turns.map((t) => String(t?.text || '')) : [];
    const allParas = baseParas.concat(turnTexts);
    if (allParas.length === 0) continue;

    let cursor = 0;
    for (let pi = 0; pi < allParas.length; pi++) {
      const pText = allParas[pi];
      const paraOffset = cursor;
      cursor += pText.length + 2; // client-runtime joins text.concat(turns) with '\n\n'

      if (isBoilerplateBlock(pText, { isHuman: true })) continue;
      const contextText = h.title ? `${h.title}. ${pText}` : pText;
      const { tokens, stems } = extractContentTokens(contextText);
      if (stems.length < 2) continue;

      units.push({
        unitId: `${h.id}#p${pi + 1}`,
        ref: h.id,
        type: 'memory',
        provenance: h.voice === 'correspondent' ? 'correspondent' : 'human',
        workId: `memory:${h.id}`,
        textId: h.id,
        workTitle: h.title ? `Memory: ${h.title}` : 'Your memory',
        author: h.voice === 'correspondent' ? (h.with || 'Correspondent') : 'You',
        year: typeof h.date === 'string' ? parseInt(h.date.slice(0, 4), 10) || null : null,
        date: h.date || null,
        memoryKind: h.kind || 'journal',
        chapterTitle: h.title || h.id,
        chapterIdx: 0,
        chapterCount: 1,
        blockIdx: pi,
        charOffset: paraOffset,
        form: 'prose',
        text: pText,
        contextText,
        words: countWords(pText),
        tokens,
        stems,
      });
    }
  }

  return units;
}

/**
 * Resolve the exact canonical textOf(ref) for any unit or archive entity,
 * matching app/server/client-runtime.js `textOf(id)` verbatim.
 */
export function resolveArchiveRefText(archive, ref) {
  if (!archive || !ref) return null;

  for (const t of archive.texts || []) {
    if (t.id === ref) {
      return {
        ref,
        type: 'text',
        provenance: 'book',
        workId: t.workId,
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
          text: (fn.paragraphs || []).join('\n\n'),
        };
      }
    }
  }

  for (const a of archive.annotations || []) {
    if (a.id === ref) {
      return {
        ref,
        type: 'annotation',
        provenance: 'human',
        workId: a.workId,
        text: String(a.note || a.quote || ''),
      };
    }
  }

  for (const ms of archive.manuscripts || []) {
    for (const ch of ms.chapters || []) {
      if (ch.id === ref) {
        const arr = ch.text || ch.opening || (ch.summary ? [ch.summary] : []);
        return {
          ref,
          type: 'chapter',
          provenance: 'human',
          workId: ms.id,
          text: arr.join('\n\n'),
        };
      }
    }
  }

  for (const h of archive.memories || []) {
    if (h.id === ref) {
      const arr = (h.text || []).concat((h.turns || []).map((t) => t.text || ''));
      return {
        ref,
        type: 'memory',
        provenance: h.voice === 'correspondent' ? 'correspondent' : 'human',
        workId: `memory:${h.id}`,
        text: arr.join('\n\n'),
      };
    }
  }

  return null;
}
