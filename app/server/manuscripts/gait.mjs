// Cached per-chapter sentence rhythm ("gait") endpoint helper for GET /api/manuscripts/:id/gait.
// Keeps sentence arrays in memory keyed by chapter rev so unchanged chapters cost nothing.
import { gaitOf } from '../../ui/studio/gait.js';
import { getDraft } from './draft.mjs';
import { formatChapterKey } from './paths.mjs';

const MAX_CACHE_ENTRIES = 2048;
const chapterCache = new Map();

function readCached(key, rev) {
  const hit = chapterCache.get(key);
  if (!hit || hit.rev !== rev) return null;
  chapterCache.delete(key);
  chapterCache.set(key, hit);
  return hit.sentences;
}

function writeCached(key, rev, sentences) {
  chapterCache.delete(key);
  chapterCache.set(key, { rev, sentences });
  if (chapterCache.size > MAX_CACHE_ENTRIES) {
    chapterCache.delete(chapterCache.keys().next().value);
  }
}

/**
 * Return sentence gait for every chapter of a manuscript:
 * { chapters: [{ n, rev, sentences: [[at, words], ...] }] }
 */
export async function getManuscriptGait(archiveDir, msId) {
  const draft = await getDraft(archiveDir, msId);
  const list = Array.isArray(draft?.manuscript?.chapters) ? draft.manuscript.chapters : [];
  const texts = draft?.texts || {};
  const chapters = list.map((ch) => {
    const n = Number(ch.n);
    const code = formatChapterKey(n);
    const entry = texts[code] || { text: '', rev: '' };
    const rev = String(entry.rev || '');
    const cacheKey = `${archiveDir}\0${msId}\0${code}`;
    let sentences = readCached(cacheKey, rev);
    if (!sentences) {
      sentences = gaitOf(entry.text || '').map(({ at, words }) => [at, words]);
      writeCached(cacheKey, rev, sentences);
    }
    return { n, rev, sentences };
  });
  return { chapters };
}
