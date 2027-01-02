// Keeps the sentence marked in The Pharos as a real highlight in Moby-Dick (Chapter 1, Loomings)
// and sets Moby-Dick's opening place to that chapter and sentence — both when Moby-Dick is already
// in the archive and when the ten classics arrive later (from Setup or the Classics shelf).
import { A, api, openBook, openChapter, putNote } from '../archive.js';
import { emit } from '../bus.js';
import { store } from '../store.js';

export const PENDING_MARK_KEY = 'pharos.pendingMark';

const normSpace = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function findMobyWorkId(preferred = null) {
  if (preferred && A.works.some((w) => w.id === preferred)) return preferred;
  const hit = (A.works || []).find((w) => !w.guide && (/moby[- ]dick/i.test(w.title || '') || /moby[- ]dick/i.test(w.id || '')));
  return hit?.id || null;
}

function locateQuote(blocks, quote) {
  const q = String(quote || '').trim();
  if (!q) return null;
  for (const b of blocks || []) {
    const text = String(b.text || '');
    const idx = text.indexOf(q);
    if (idx >= 0) return { block: b, start: idx, end: idx + q.length, quote: text.slice(idx, idx + q.length) };
  }
  const nq = normSpace(q);
  for (const b of blocks || []) {
    const text = String(b.text || '');
    if (normSpace(text).includes(nq)) {
      const words = nq.split(' ').slice(0, 5).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
      const m = new RegExp(words).exec(text);
      if (m) {
        const end = Math.min(text.length, m.index + q.length);
        return { block: b, start: m.index, end, quote: text.slice(m.index, end) };
      }
    }
  }
  return null;
}

async function resolveLoomings(workId, suffix = null, isCurrent = () => true) {
  let textId = suffix ? `t-${workId.slice(2)}-${suffix}` : null;
  let full = textId ? await openChapter(textId).catch(() => null) : null;
  if (!isCurrent()) return null;
  if (!full) {
    await openBook(workId).catch(() => null);
    if (!isCurrent()) return null;
    const work = A.works.find((w) => w.id === workId);
    const chapters = work?.toc || [];
    const ch = chapters.find((c) => /loomings/i.test(c.title || '') || /chapter\s*1\b/i.test(c.label || ''))
      || (work?.anchorTexts || []).map((id) => A.get(id)).find((t) => t && /loomings/i.test(t.title || ''));
    if (!ch) return null;
    textId = ch.textId || ch.id;
    full = await openChapter(textId).catch(() => null);
    if (!isCurrent()) return null;
  }
  return { textId, blocks: full?.blocks || A.get(textId)?.blocks || [] };
}

/**
 * Apply a Pharos mark to Moby-Dick Chapter 1 (Loomings). If Moby-Dick is not in the archive yet,
 * remembers the mark in `pharos.pendingMark` so it is applied automatically as soon as Moby-Dick arrives.
 */
export async function applyPharosMark(mark, { workId = null, isCurrent = () => true, defer = true } = {}) {
  const quote = String(mark?.quote || '').trim();
  if (!quote || !isCurrent()) return false;
  try {
    sessionStorage.setItem('pharos.mark', JSON.stringify({ quote, book: 'Moby-Dick', chapter: mark?.chapter || 'Loomings' }));
  } catch {}
  const resolvedWorkId = findMobyWorkId(workId || mark?.workId || null);
  if (!resolvedWorkId) {
    if (defer) {
      store.set(PENDING_MARK_KEY, { quote, book: 'moby-dick', chapter: mark?.chapter || 'Loomings', suffix: mark?.suffix || null });
    }
    return false;
  }
  const ch = await resolveLoomings(resolvedWorkId, mark?.suffix || null, isCurrent);
  if (!ch || !isCurrent()) return false;
  const hit = locateQuote(ch.blocks, quote);
  if (!hit || !isCurrent()) return false;
  const exists = (A.annotations || []).some((a) => a.workId === resolvedWorkId && a.textId === ch.textId && a.quote === hit.quote);
  if (!exists) {
    const res = await api('POST', '/api/annotations', {
      workId: resolvedWorkId, textId: ch.textId, block: hit.block.id, start: hit.start, end: hit.end, quote: hit.quote, kind: 'highlight', note: '',
    }).catch(() => null);
    if (!isCurrent()) return false;
    if (res?.annotation) putNote(res.annotation.id, res.annotation);
    else return false;
  }
  // Open Moby-Dick directly at Chapter 1 (Loomings) and the marked sentence if the person has not read it yet.
  if (!store.get('place.' + resolvedWorkId, null) && !store.get('last.' + resolvedWorkId, null)) {
    store.set('last.' + resolvedWorkId, ch.textId);
    store.set('place.' + resolvedWorkId, { textId: ch.textId, block: hit.block.id, at: hit.start, fromPharos: true });
  }
  let updatedReader = false;
  if (!store.get('last.reader', null)) { store.set('last.reader', ch.textId); updatedReader = true; }
  if (!store.get('libSel', null)) store.set('libSel', resolvedWorkId);
  if (store.get(PENDING_MARK_KEY, null)) store.set(PENDING_MARK_KEY, null);
  if (updatedReader) emit('state:changed');
  return true;
}

/** Replay any pending Pharos mark once Moby-Dick has entered the archive. */
export async function applyPendingPharosMark(workId = null) {
  const pending = store.get(PENDING_MARK_KEY, null);
  if (!pending || !pending.quote) return false;
  return applyPharosMark(pending, { workId, defer: false });
}
