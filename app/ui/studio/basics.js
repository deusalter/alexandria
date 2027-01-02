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

export { savedChapterOf, stoppedChapterOf } from '../js/stopped.js';
