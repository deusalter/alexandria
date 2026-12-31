// Shared lookup & page-number helpers for cached chapter headings discovered in
// books whose stored contents are only synthetic page ranges or a single entry.
let bookPageModelFn = null;
let bookPageModelLoading = null;

export function registerBookPageModel(fn) {
  if (typeof fn === 'function') bookPageModelFn = fn;
}

export function loadBookPageModel(onReady) {
  if (bookPageModelFn) return bookPageModelFn;
  if (!bookPageModelLoading) {
    bookPageModelLoading = Promise.all([
      import('./places/book-pages-count.js'),
      import('./book-pages-browser.js').catch(() => null),
    ]).then(
      ([m]) => (bookPageModelFn = m.createBookPageModel),
      () => { bookPageModelLoading = null; return null; },
    );
  }
  if (onReady) bookPageModelLoading.then((fn) => { if (fn) onReady(fn); });
  return null;
}

export const headingsOf = (work) => (Array.isArray(work?.foundHeadings) && work.foundHeadings.length ? work.foundHeadings : []);

const SMALL_PREFIX_CAPS_RE = /(?:^|(?<=\s))(?:Mac|Mc|O['’]|(?:De|La|Le|Da|Di|Du|Van|Von)\s?)(?=\p{Lu}{2,})/gu;

function isAllCapsWithSmallPrefix(s) {
  if (!s || !/\p{Ll}/u.test(s)) return false;
  const stripped = s.replace(SMALL_PREFIX_CAPS_RE, '');
  return stripped !== s && !/\p{Ll}/u.test(stripped) && (stripped.match(/\p{Lu}/gu) || []).length >= 2;
}

/** Tone down shouting ALL-CAPS found headings ("MARA" -> "Mara", "MacHERON" -> "MacHeron", "APPENDIX" -> "Appendix") while preserving Roman numerals and mixed-case titles. */
export function displayHeadingTitle(raw) {
  let s = String(raw || '').trim();
  if (!s) return s;
  const ROMAN = /^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/;
  if (isAllCapsWithSmallPrefix(s)) {
    return s.replace(
      /(^|[\s])(Mac|Mc|O['’]|(?:De|La|Le|Da|Di|Du|Van|Von)\s?)(\p{Lu}{2,})|(\p{Lu}{2,})/gu,
      (m, lead, pref, stem, plain) => {
        if (pref && stem) return (lead || '') + pref + stem.charAt(0) + stem.slice(1).toLowerCase();
        if (plain) {
          if (ROMAN.test(plain) && plain.length <= 5) return plain;
          return plain.charAt(0) + plain.slice(1).toLowerCase();
        }
        return m;
      }
    );
  }
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 3 && s === s.toUpperCase() && s !== s.toLowerCase()) {
    const MINOR = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
    s = s.replace(/[A-Za-z]+/g, (word, offset) => {
      if (ROMAN.test(word) && word.length <= 5) return word;
      const low = word.toLowerCase();
      if (offset > 0 && MINOR.has(low)) return low;
      return low.charAt(0).toUpperCase() + low.slice(1);
    });
  }
  return s;
}

function blockIdxOf(blockId, blocks) {
  if (!blockId) return -1;
  if (Array.isArray(blocks) && blocks.length) {
    const idx = blocks.findIndex((b) => b?.id === blockId);
    if (idx >= 0) return idx;
  }
  const m = /:(\d+)$/.exec(String(blockId));
  return m ? Math.max(0, Number(m[1]) - 1) : -1;
}

/**
 * Returns the index in `work.foundHeadings` of the chapter heading covering `place`
 * (`{ textId, block }`), or -1 if `place` precedes the first found heading.
 */
export function headingIndexAt(work, place, { textOrder = null, blocksOf = null } = {}) {
  const list = headingsOf(work);
  if (!list.length || !place?.textId) return -1;
  const bid = place.block || place.blockId || null;
  if (bid) {
    const exact = list.findIndex((h) => h.textId === place.textId && h.blockId === bid);
    if (exact >= 0) return exact;
  }
  const order = textOrder || work.anchorTexts || [];
  const orderMap = new Map(order.map((id, i) => [id, i]));
  const ti = orderMap.get(place.textId);
  if (ti == null) return -1;
  const blocks = bid && typeof blocksOf === 'function' ? blocksOf(place.textId) : null;
  const bi = bid ? blockIdxOf(bid, blocks) : 0;

  let best = -1;
  for (let i = 0; i < list.length; i++) {
    const hd = list[i];
    const hti = orderMap.get(hd.textId);
    if (hti == null) continue;
    const hbi = Number.isInteger(hd.blockIndex) ? hd.blockIndex : blockIdxOf(hd.blockId, null);
    if (hti < ti || (hti === ti && (bi < 0 ? hbi === 0 : hbi <= bi))) {
      best = i;
    } else if (hti > ti) {
      break;
    }
  }
  return best;
}

export function headingAt(work, place, opts = {}) {
  const list = headingsOf(work);
  const idx = headingIndexAt(work, place, opts);
  return idx >= 0 ? list[idx] : null;
}

/**
 * Returns the found chapter heading covering `(textId, frac)` (where `frac` is 0..1 within `textId`),
 * or null if no found heading precedes it.
 */
export function headingAtFraction(work, textId, frac = 0) {
  const list = headingsOf(work);
  if (!list.length || !textId) return null;
  const order = work.anchorTexts || [];
  const orderMap = new Map(order.map((id, i) => [id, i]));
  const ti = orderMap.get(textId);
  if (ti == null) return null;
  const targetFrac = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 0;
  let best = null;
  for (const hd of list) {
    const hti = orderMap.get(hd.textId);
    if (hti == null) continue;
    const hFrac = Number.isFinite(hd.frac) ? hd.frac : 0;
    if (hti < ti || (hti === ti && hFrac <= targetFrac + 1e-4)) {
      best = hd;
    } else if (hti > ti) {
      break;
    }
  }
  return best;
}

/** Estimate whole-book page number for a heading or place using the shared book page model. */
export function estimatePageAt(work, place, model = null, onReady = null) {
  if (!work || !place?.textId) return '';
  const make = model ? null : loadBookPageModel(onReady);
  const m = model || (make ? make(work) : null);
  if (!m) return '';
  if (place.blockId && typeof m.headingPage === 'function') {
    return m.formatPage(m.headingPage(place));
  }
  const ch = m.chapters?.find((c) => c.id === place.textId);
  if (!ch) return '';
  const frac = Number.isFinite(place.frac) ? Math.max(0, Math.min(0.9999, place.frac)) : 0;
  const pg = ch.startPage + Math.min(ch.pages - 1, Math.floor(frac * ch.pages));
  return m.formatPage(pg);
}

/** Format a found heading with its page number so repeating names stay distinguishable. */
export function headingWithPage(title, page) {
  const t = String(title || '').trim();
  const p = String(page || '').trim();
  if (!t) return p ? `p.\u00a0${p}` : '';
  return p ? `${t}, p.\u00a0${p}` : t;
}
