import { loadArchive } from '../archive.mjs';

function blockPlainText(block) {
  if (!block || typeof block !== 'object') return '';
  if (typeof block.text === 'string') return block.text;
  if (Array.isArray(block.lines)) {
    return block.lines
      .map((l) => (typeof l === 'string' ? l : (l && typeof l.text === 'string' ? l.text : '')))
      .join('\n');
  }
  return '';
}

/**
 * Build an in-memory reference & text index from a loaded archive object
 * (as returned by loadArchive(archiveDir)) so directive validation can verify
 * that every ref exists and every quote / [start, end] span is exact.
 */
export function buildArchiveRefIndex(archive) {
  const byRef = new Map();
  const textBlocks = new Map(); // textId -> Set<blockId>
  const workAndManuscriptIds = new Set();
  const chapterIds = new Set();
  const textIds = new Set();

  if (!archive || typeof archive !== 'object') {
    return createIndexApi(byRef, textBlocks, workAndManuscriptIds, chapterIds, textIds);
  }

  for (const w of Array.isArray(archive.works) ? archive.works : []) {
    if (!w || typeof w.id !== 'string') continue;
    workAndManuscriptIds.add(w.id);
    byRef.set(w.id, {
      ref: w.id,
      type: 'work',
      title: w.title || w.short || w.id,
      text: String(w.note || ''),
    });
    for (const p of Array.isArray(w.passages) ? w.passages : []) {
      if (!p || typeof p.id !== 'string') continue;
      byRef.set(p.id, {
        ref: p.id,
        type: 'passage',
        workId: w.id,
        title: `${w.short || w.title || w.id} · ${p.loc || p.id}`,
        text: String(p.text || ''),
      });
    }
  }

  for (const t of Array.isArray(archive.texts) ? archive.texts : []) {
    if (!t || typeof t.id !== 'string') continue;
    textIds.add(t.id);
    const bSet = new Set();
    const blockTexts = [];
    for (const b of Array.isArray(t.blocks) ? t.blocks : []) {
      if (!b || typeof b.id !== 'string') continue;
      const bText = blockPlainText(b);
      bSet.add(b.id);
      blockTexts.push(bText);
      byRef.set(b.id, {
        ref: b.id,
        type: 'block',
        textId: t.id,
        workId: t.workId || null,
        title: `${t.title || t.id} · ¶${b.n ?? ''}`,
        text: bText,
      });
    }
    for (const fn of Array.isArray(t.footnotes) ? t.footnotes : []) {
      if (!fn || typeof fn.id !== 'string') continue;
      const fnText = Array.isArray(fn.paragraphs) ? fn.paragraphs.join('\n\n') : String(fn.text || '');
      byRef.set(fn.id, {
        ref: fn.id,
        type: 'footnote',
        textId: t.id,
        workId: t.workId || null,
        title: `${t.title || t.id} · note ${fn.mark || ''}`,
        text: fnText,
      });
    }
    textBlocks.set(t.id, bSet);
    byRef.set(t.id, {
      ref: t.id,
      type: 'text',
      workId: t.workId || null,
      title: t.title || t.id,
      text: blockTexts.join('\n\n'),
    });
  }

  for (const ms of Array.isArray(archive.manuscripts) ? archive.manuscripts : []) {
    if (!ms || typeof ms.id !== 'string') continue;
    workAndManuscriptIds.add(ms.id);
    byRef.set(ms.id, {
      ref: ms.id,
      type: 'manuscript',
      title: ms.title || ms.id,
      text: Array.isArray(ms.synopsis) ? ms.synopsis.join('\n\n') : String(ms.premise || ''),
    });
    for (const ch of Array.isArray(ms.chapters) ? ms.chapters : []) {
      if (!ch || typeof ch.id !== 'string') continue;
      chapterIds.add(ch.id);
      const chText = typeof ch.rawText === 'string' && ch.rawText.length > 0
        ? ch.rawText
        : (Array.isArray(ch.text) ? ch.text.join('\n\n') : String(ch.summary || ''));
      byRef.set(ch.id, {
        ref: ch.id,
        type: 'chapter',
        manuscriptId: ms.id,
        title: ch.title || ch.id,
        text: chText,
      });
    }
  }

  for (const a of Array.isArray(archive.annotations) ? archive.annotations : []) {
    if (!a || typeof a.id !== 'string') continue;
    byRef.set(a.id, {
      ref: a.id,
      type: 'annotation',
      workId: a.workId || null,
      textId: a.textId || null,
      title: a.note ? a.note.slice(0, 60) : (a.quote || a.id),
      text: [a.quote, a.note].filter(Boolean).join('\n\n'),
      quote: String(a.quote || ''),
    });
  }

  for (const m of Array.isArray(archive.memories) ? archive.memories : []) {
    if (!m || typeof m.id !== 'string') continue;
    const paras = Array.isArray(m.text) ? m.text : (typeof m.text === 'string' ? [m.text] : []);
    const turns = Array.isArray(m.turns) ? m.turns.map((x) => x.text || '') : [];
    byRef.set(m.id, {
      ref: m.id,
      type: 'memory',
      title: m.title || m.id,
      text: [...paras, ...turns].filter(Boolean).join('\n\n'),
    });
  }

  for (const d of Array.isArray(archive.discoveries) ? archive.discoveries : []) {
    if (!d || typeof d.id !== 'string') continue;
    byRef.set(d.id, {
      ref: d.id,
      type: 'discovery',
      title: d.title || d.id,
      text: [d.thesis, d.explanation].filter(Boolean).join('\n\n'),
    });
  }

  for (const s of Array.isArray(archive.summons) ? archive.summons : []) {
    if (!s || typeof s.id !== 'string') continue;
    const resp = Array.isArray(s.response) ? s.response.join('\n\n') : String(s.response || '');
    byRef.set(s.id, {
      ref: s.id,
      type: 'summons',
      title: s.prompt || s.id,
      text: resp,
    });
  }

  return createIndexApi(byRef, textBlocks, workAndManuscriptIds, chapterIds, textIds);
}

function createIndexApi(byRef, textBlocks, workAndManuscriptIds, chapterIds, textIds) {
  return {
    isArchiveRefIndex: true,
    has(ref) {
      return typeof ref === 'string' && byRef.has(ref);
    },
    get(ref) {
      return typeof ref === 'string' ? (byRef.get(ref) || null) : null;
    },
    hasText(textId) {
      return typeof textId === 'string' && textIds.has(textId);
    },
    hasBlockInText(textId, blockId) {
      const set = textBlocks.get(textId);
      return Boolean(set && set.has(blockId));
    },
    blockIdsOf(textId) {
      const set = textBlocks.get(textId);
      return set ? [...set] : [];
    },
    hasLibraryItem(id) {
      return typeof id === 'string' && workAndManuscriptIds.has(id);
    },
    hasChapter(id) {
      return typeof id === 'string' && (chapterIds.has(id) || (byRef.get(id)?.type === 'manuscript'));
    },
    checkSpan(ref, { start, end, quote } = {}) {
      const entry = typeof ref === 'string' ? byRef.get(ref) : null;
      if (!entry) {
        return { ok: false, reason: `Reference "${ref}" does not exist in this archive.` };
      }
      const text = typeof entry.text === 'string' ? entry.text : '';
      const hasStart = start !== undefined && start !== null;
      const hasEnd = end !== undefined && end !== null;
      if (hasStart !== hasEnd) {
        return { ok: false, reason: `Span for "${ref}" must supply both start and end offsets.` };
      }
      if (hasStart && hasEnd) {
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length) {
          return {
            ok: false,
            reason: `Span [${start}, ${end}] is out of bounds for "${ref}" (length ${text.length}).`,
          };
        }
      }
      if (typeof quote === 'string' && quote.length > 0) {
        if (hasStart && hasEnd) {
          const sliced = text.slice(start, end);
          if (sliced !== quote) {
            return {
              ok: false,
              reason: `Quote for "${ref}" does not match text[${start}..${end}] verbatim.`,
            };
          }
        } else if (!text.includes(quote)) {
          return {
            ok: false,
            reason: `Quote is not an exact substring of "${ref}".`,
          };
        }
      }
      return { ok: true, entry };
    },
  };
}

export async function loadArchiveRefIndex(archiveDir) {
  const archive = await loadArchive(archiveDir);
  return buildArchiveRefIndex(archive);
}
