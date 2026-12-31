/* Cached SVG specimen drawings for Habitus covers and stems. Loaded only when Habitus draws them. */
import * as kit from '../../js/theme-kit.js';
import { manuscript, specimen } from './specimens.js';

const drawn = new Map();
export function drawing(w, mine, high) {
  const days = (Date.now() - Math.max(Date.parse(w.lastOpened) || 0, kit.store.when('place.' + w.id), kit.store.when('last.' + w.id))) / 864e5, chapters = kit.chapterCount(w);
  const key = mine ? [w.id, high, ...mine.chapters.map(c => c.status + (c.words || 0))].join() : [w.id, high, w.offered, w.kind, w.year, w.pages, chapters, w.annotationCount, w.progress, days <= 21].join();
  if (!drawn.has(key)) { if (drawn.size > 600) drawn.clear(); drawn.set(key, mine ? manuscript(mine, high) : specimen(w, { high, chapters, days })); }
  return drawn.get(key);
}
