// Shared lightweight constants and helpers used by the Studio Dashboard and writing views
// without loading CodeMirror or the full editor modules.

/** What a manuscript is called until you name it: grey where you name it. */
export const UNTITLED = 'Untitled';
export const nn = (n) => String(n).padStart(2, '0');

// Characters from the private area, so that no search and no reader ever meets them.
export const OPEN = '\uE000';
export const CLOSE = '\uE001';
export const KIND = { part: '\uE002', chapter: '\uE003' };
export const DIGIT = 0xE010;
export const markOf = (kind, n) => OPEN + KIND[kind] + [...String(n)].map((d) => String.fromCharCode(DIGIT + +d)).join('') + CLOSE;

export const WORDS = 'first.words';
let handing = false;
export const setHanding = (v) => { handing = Boolean(v); };
export const begins = (kept, ms) => !!kept && !handing && (kept.id ? kept.id === ms.id : ms.title === (kept.sent || kept.title.trim() || UNTITLED)) && !(ms.chapters || []).some((c) => (c.rawText || '').trim());

/** The piece your first words still wait to go into, or undefined. */
export const awaited = (all, store) => {
  const kept = store.get(WORDS, null);
  return kept ? (all || []).find((ms) => begins(kept, ms)) : undefined;
};

/** Saved chapter for a manuscript from `place.<id>` or `last.studio` (whichever is newer), or null. */
export function savedChapterOf(ms, store, { chapters = ms?.chapters || [] } = {}) {
  if (!ms || !chapters.length) return null;
  const find = (n) => (Number.isInteger(n) && n > 0 ? chapters.find((c) => Number(c.n) === n) || null : null);
  const saved = store?.get?.('place.' + ms.id, null);
  const placeCh = saved && (!saved.kind || saved.kind === 'chapter') ? find(Number(saved.n)) : null;
  const lastRaw = String(store?.get?.('last.studio', '') || '');
  const [lastId, lastChStr] = lastRaw.split('/');
  const lastCh = lastId === ms.id ? find(Number(lastChStr)) : null;
  if (placeCh && lastCh && placeCh !== lastCh && (store?.when?.('last.studio') || 0) > (store?.when?.('place.' + ms.id) || 0)) {
    return lastCh;
  }
  return placeCh || lastCh || null;
}

/** Single source for which chapter of a manuscript is "where you stopped":
    shared by the dashboard card, the left bar's word beside Studio, Continue/Write, and All projects.
    Never mutates store. */
export function stoppedChapterOf(ms, store, { chapters = ms?.chapters || [], proseOf = null } = {}) {
  if (!ms || !chapters.length) return null;
  const saved = savedChapterOf(ms, store, { chapters });
  if (saved) return saved;
  const hasWords = (c) => {
    if (proseOf) return Boolean(String(proseOf(c.n) || '').trim());
    if (typeof c.rawText === 'string') return Boolean(c.rawText.trim());
    if (Array.isArray(c.text) && c.text.length) return c.text.some((p) => String(p || '').trim());
    return (c.words || 0) > 0 || Boolean(c.hasFullText);
  };
  let best = null;
  for (const c of chapters) {
    if (!hasWords(c)) continue;
    if (!best || String(c.lastEdited || '') >= String(best.lastEdited || '')) best = c;
  }
  return best || chapters[0];
}
