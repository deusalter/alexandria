// Shared lightweight helpers for resolving "where you stopped" in a manuscript
// without pulling Studio modules into Library/shell startup.

const chapterHasWords = (c, proseOf = null) => {
  if (proseOf) return Boolean(String(proseOf(c.n) || '').trim());
  if (typeof c.rawText === 'string') return Boolean(c.rawText.trim());
  if (Array.isArray(c.text) && c.text.length) return c.text.some((p) => String(p || '').trim());
  return (c.words || 0) > 0 || Boolean(c.hasFullText);
};

/** Saved chapter for a manuscript from `place.<id>` or `last.studio` (whichever is newer), or null.
    When `preferWords` is true and any chapter has words, an empty saved chapter is skipped so
    the front page, bar, and Continue stay on a drafted chapter. */
export function savedChapterOf(ms, store, { chapters = ms?.chapters || [], proseOf = null, preferWords = true } = {}) {
  if (!ms || !chapters.length) return null;
  const withWords = preferWords ? chapters.filter((c) => chapterHasWords(c, proseOf)) : [];
  const pool = withWords.length ? withWords : chapters;
  const find = (n) => (Number.isInteger(n) && n > 0 ? pool.find((c) => Number(c.n) === n) || null : null);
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
    shared by the front page, the left bar's word beside Studio, Write, and All projects.
    Never mutates store. */
export function stoppedChapterOf(ms, store, { chapters = ms?.chapters || [], proseOf = null } = {}) {
  if (!ms || !chapters.length) return null;
  const saved = savedChapterOf(ms, store, { chapters, proseOf, preferWords: true });
  if (saved) return saved;
  let best = null;
  for (const c of chapters) {
    if (!chapterHasWords(c, proseOf)) continue;
    if (!best || String(c.lastEdited || '') >= String(best.lastEdited || '')) best = c;
  }
  return best || chapters[0];
}
