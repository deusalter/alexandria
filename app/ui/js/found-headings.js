// Shared lookup & page-number helpers for cached chapter headings discovered in
// books whose stored contents are only synthetic page ranges or a single entry.
let bookPageModelFn = null;
let bookPageModelLoading = null;
let measuredMapsFn = null;
let ensureMeasuredFn = null;

export function registerBookPageModel(fn, helpers = null) {
  if (typeof fn === 'function') bookPageModelFn = fn;
  if (helpers && typeof helpers.measuredMaps === 'function') measuredMapsFn = helpers.measuredMaps;
  if (helpers && typeof helpers.ensureMeasured === 'function') ensureMeasuredFn = helpers.ensureMeasured;
}

export function measuredChapterMaps(model, textId, blocks = null) {
  return measuredMapsFn ? measuredMapsFn(model, textId, blocks) : null;
}

export function ensureChapterMeasured(model, textId, opts = null) {
  return ensureMeasuredFn ? ensureMeasuredFn(model, textId, null, opts || {}) : Promise.resolve(false);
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

const headingsCache = new WeakMap();

function tocCharsMap(work) {
  const map = new Map();
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (!n) continue;
      if (n.textId && Number.isFinite(Number(n.chars)) && Number(n.chars) > 0 && !map.has(n.textId)) {
        map.set(n.textId, Number(n.chars));
      }
      if (Array.isArray(n.children) && n.children.length) walk(n.children);
    }
  };
  walk(work?.toc);
  if (Array.isArray(work?.pageChapters)) {
    const tocIds = [], seen = new Set();
    flattenTocIds(work.toc, tocIds, seen);
    for (const entry of work.pageChapters) {
      if (Array.isArray(entry) && entry[0] && Number.isFinite(Number(entry[1])) && Number(entry[1]) > 0 && !map.has(entry[0])) {
        map.set(entry[0], Number(entry[1]));
      }
    }
  }
  return map;
}

export function headingsOf(work) {
  const base = Array.isArray(work?.foundHeadings) && work.foundHeadings.length ? work.foundHeadings : null;
  if (!base) return [];
  const order = textOrderOf(work);
  const cached = headingsCache.get(work);
  if (cached && cached.base === base && cached.toc === work.toc && cached.orderLen === order.length) return cached.list;
  const orderMap = new Map(order.map((id, i) => [id, i]));
  let lastHti = -1;
  for (const h of base) {
    const hti = orderMap.get(h.textId);
    if (hti != null && hti > lastHti) lastHti = hti;
  }
  let list = base;
  if (lastHti >= 0 && lastHti + 1 < order.length) {
    const pending = [];
    for (let ti = lastHti + 1; ti < order.length; ti++) {
      const tid = order[ti];
      const stored = tocTitleOf(work, tid);
      if (!stored || SYNTHETIC_PAGE_RANGE_RE.test(stored)) continue;
      pending.push({ ti, tid, title: stored });
    }
    if (pending.length) {
      const charMap = tocCharsMap(work);
      let totalTocChars = 0;
      const charsBefore = new Array(order.length).fill(0);
      for (let i = 0; i < order.length; i++) {
        charsBefore[i] = totalTocChars;
        totalTocChars += charMap.get(order[i]) || 0;
      }
      const hasAllChars = totalTocChars > 0 && pending.every((p) => (charMap.get(p.tid) || 0) > 0);
      const last = base[base.length - 1];
      const lastBookFrac = Number.isFinite(last?.bookFrac) ? Math.max(0, Math.min(0.99, last.bookFrac)) : 0;
      const hasWords = Number.isFinite(last?.wordOffset) && Number.isFinite(last?.words);
      const baseEndWords = hasWords ? Math.max(0, last.wordOffset + last.words) : 0;
      const lastWordOffset = Number.isFinite(last?.wordOffset) ? Math.max(0, last.wordOffset) : 0;
      const lastWords = Number.isFinite(last?.words) ? Math.max(0, last.words) : 0;

      // Estimate per-trailing-text word counts while keeping wordOffset monotonic and within [lastWordOffset, baseEndWords].
      let trailingWords = pending.map((p) => {
        const c = charMap.get(p.tid) || 0;
        if (hasAllChars && baseEndWords > 0) return Math.max(1, Math.round(baseEndWords * (c / totalTocChars)));
        if (c > 0) return Math.max(1, Math.round(c / 5.5));
        return 0;
      });
      if (hasWords && baseEndWords > 0) {
        let sumW = trailingWords.reduce((s, n) => s + n, 0);
        if (sumW <= 0) {
          const share = Math.max(1, Math.round(lastWords / (pending.length + 1)));
          trailingWords = pending.map(() => share);
          sumW = share * pending.length;
        }
        const maxRoom = Math.max(0, lastWords - 1);
        if (sumW > maxRoom && maxRoom >= pending.length) {
          trailingWords = trailingWords.map((w) => Math.max(1, Math.round((w / sumW) * maxRoom)));
          sumW = trailingWords.reduce((s, n) => s + n, 0);
        }
        if (sumW > lastWords) {
          const each = Math.floor(lastWords / pending.length);
          trailingWords = pending.map(() => each);
        }
      }
      const sumTrailingW = trailingWords.reduce((s, n) => s + n, 0);
      let curWordOffset = hasWords ? Math.max(lastWordOffset, baseEndWords - sumTrailingW) : 0;
      let prevFrac = lastBookFrac;

      const extra = pending.map((p, k) => {
        const c = charMap.get(p.tid) || 0;
        let bf;
        if (hasAllChars) {
          bf = Math.min(0.999999, Math.max(charsBefore[p.ti] / totalTocChars, prevFrac + 1e-4));
        } else {
          bf = lastBookFrac + (1 - lastBookFrac) * ((k + 1) / (pending.length + 1));
        }
        bf = Number(Math.max(0, Math.min(0.999999, bf)).toFixed(6));
        prevFrac = bf;
        const w = trailingWords[k];
        const wo = curWordOffset;
        curWordOffset += w;
        return {
          title: p.title,
          textId: p.tid,
          blockId: null,
          blockIndex: 0,
          frac: 0,
          bookFrac: bf,
          chars: c,
          words: w,
          wordOffset: wo,
          trailingText: true,
        };
      });
      list = [...base, ...extra];
    }
  }
  headingsCache.set(work, { base, toc: work.toc, orderLen: order.length, list });
  return list;
}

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
  const m = /:b?(\d+)$/i.exec(String(blockId));
  return m ? Math.max(0, Number(m[1]) - 1) : -1;
}

const SYNTHETIC_PAGE_RANGE_RE = /^(?:pages\s+(?:\d+|[ivxlcdm]+)\s*[-\u2010-\u2014]\s*(?:\d+|[ivxlcdm]+)|page\s+(?:\d+|[ivxlcdm]+))$/i;

function fallbackTitleOf(fallbackText, targetTextId = null) {
  if (fallbackText && typeof fallbackText === 'object' && targetTextId && fallbackText.id && fallbackText.id !== targetTextId) return '';
  const raw = typeof fallbackText === 'string'
    ? fallbackText
    : (fallbackText?.title || fallbackText?.short || fallbackText?.label || '');
  return String(raw || '').trim();
}

function tocTitleOf(work, textId) {
  if (!textId || !Array.isArray(work?.toc)) return '';
  const walk = (nodes) => {
    for (const n of nodes) {
      if (!n) continue;
      if (n.textId === textId) return String(n.title || n.short || n.label || '').trim();
      if (Array.isArray(n.children) && n.children.length) {
        const hit = walk(n.children);
        if (hit) return hit;
      }
    }
    return '';
  };
  return walk(work.toc);
}

function flattenTocIds(nodes, out, seen) {
  for (const n of nodes || []) {
    if (!n) continue;
    if (n.textId && !seen.has(n.textId)) { seen.add(n.textId); out.push(n.textId); }
    if (Array.isArray(n.children) && n.children.length) flattenTocIds(n.children, out, seen);
  }
}

/** Complete reading order of a book's texts without loading them: uses toc / pageChapters when anchorTexts only holds the first text. */
export function textOrderOf(work) {
  if (!work) return [];
  const tocIds = [], tocSeen = new Set();
  flattenTocIds(work.toc, tocIds, tocSeen);
  const pageIds = [];
  if (Array.isArray(work.pageChapters) && work.pageChapters.length) {
    const seen = new Set();
    for (const entry of work.pageChapters) {
      const id = typeof entry === 'number' ? tocIds[entry] : Array.isArray(entry) ? entry[0] : null;
      if (id && !seen.has(id)) { seen.add(id); pageIds.push(id); }
    }
  }
  const anchorIds = Array.isArray(work.anchorTexts) ? work.anchorTexts.filter(Boolean) : [];
  const textIds = Array.isArray(work.textIds) ? work.textIds.filter(Boolean) : [];
  let best = [];
  for (const cand of [textIds, anchorIds, pageIds, tocIds]) {
    if (cand.length > best.length) best = cand;
  }
  return best;
}

/** A named back-matter text standing after the last discovered heading (e.g. "Notes", "Appendix") keeps its own title. */
function trailingNamedTextTitle(work, textId, fallbackText, orderMap, list) {
  if (!textId || !list.length) return '';
  const ti = orderMap.get(textId);
  if (ti == null) return '';
  let lastHti = -1;
  for (const h of list) {
    const hti = orderMap.get(h.textId);
    if (hti != null && hti > lastHti) lastHti = hti;
  }
  if (lastHti < 0 || ti <= lastHti) return '';
  const stored = fallbackTitleOf(fallbackText, textId) || tocTitleOf(work, textId);
  if (!stored || SYNTHETIC_PAGE_RANGE_RE.test(stored)) return '';
  return stored;
}

/**
 * Returns the index in `work.foundHeadings` of the chapter heading covering `place`
 * (`{ textId, block }`), or -1 if `place` precedes the first found heading or sits in
 * a named back-matter text after the last found heading.
 */
export function headingIndexAt(work, place, { textOrder = null, blocksOf = null } = {}) {
  const list = headingsOf(work);
  if (!list.length || !place?.textId) return -1;
  const bid = place.block || place.blockId || null;
  if (bid) {
    const exact = list.findIndex((h) => h.textId === place.textId && h.blockId === bid);
    if (exact >= 0) return exact;
  }
  const order = textOrder || textOrderOf(work);
  const orderMap = new Map(order.map((id, i) => [id, i]));
  const ti = orderMap.get(place.textId);
  const blocks = bid && typeof blocksOf === 'function' ? blocksOf(place.textId) : null;
  const bi = bid ? blockIdxOf(bid, blocks) : 0;

  let best = -1;
  for (let i = 0; i < list.length; i++) {
    const hd = list[i];
    const hti = orderMap.get(hd.textId);
    const hbi = Number.isInteger(hd.blockIndex) ? hd.blockIndex : blockIdxOf(hd.blockId, null);
    if (ti != null && hti != null) {
      if (hti < ti || (hti === ti && (bi < 0 ? hbi === 0 : hbi <= bi))) {
        best = i;
      } else if (hti > ti) {
        break;
      }
    } else if (hd.textId === place.textId && (bi < 0 ? hbi === 0 : hbi <= bi)) {
      best = i;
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
  const order = textOrderOf(work);
  const orderMap = new Map(order.map((id, i) => [id, i]));
  const ti = orderMap.get(textId);
  const targetFrac = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 0;
  let best = null;
  for (const hd of list) {
    const hti = orderMap.get(hd.textId);
    const hFrac = Number.isFinite(hd.frac) ? hd.frac : 0;
    if (ti != null && hti != null) {
      if (hti < ti || (hti === ti && hFrac <= targetFrac + 1e-4)) {
        best = hd;
      } else if (hti > ti) {
        break;
      }
    } else if (hd.textId === textId && hFrac <= targetFrac + 1e-4) {
      best = hd;
    }
  }
  return best;
}

/**
 * Turns a reading place (`{ textId, block, blockId, frac, bookFrac, book }`) into its chapter's name:
 * the discovered heading covering that place when the book has cached `foundHeadings`, otherwise
 * the stored chapter's own title/label. Never leaks synthetic "Section 1" / "Pages 1-40" when found
 * headings exist for the book.
 */
export function chapterNameAt(work, place, fallbackText = null, {
  display = true,
  skipOpening = false,
  hideRange = false,
  textOrder = null,
  blocksOf = null,
} = {}) {
  const list = headingsOf(work);
  if (list.length) {
    const order = textOrder || textOrderOf(work);
    const orderMap = new Map(order.map((id, i) => [id, i]));
    const trailing = trailingNamedTextTitle(work, place?.textId, fallbackText, orderMap, list);
    if (trailing) return trailing;
    let hd = null;
    if (place?.textId && (place.block || place.blockId)) {
      hd = headingAt(work, place, { textOrder: order, blocksOf });
    } else if (place?.textId && Number.isFinite(place.frac)) {
      hd = headingAtFraction(work, place.textId, place.frac);
    } else if (Number.isFinite(place?.bookFrac ?? place?.book)) {
      const f = Math.max(0, Math.min(1, place.bookFrac ?? place.book));
      hd = list.findLast((x) => (x.bookFrac ?? 0) <= f + 1e-4) || list[0];
    } else if (place?.textId) {
      hd = headingAt(work, place, { textOrder: order, blocksOf });
    }
    if (hd) {
      if (skipOpening && hd.opening) return '';
      return display ? displayHeadingTitle(hd.title) : String(hd.title || '').trim();
    }
    const fb = fallbackTitleOf(fallbackText, place?.textId) || tocTitleOf(work, place?.textId);
    if (!fb || (hideRange && SYNTHETIC_PAGE_RANGE_RE.test(fb))) return '';
    return fb;
  }
  const s = fallbackTitleOf(fallbackText, place?.textId) || tocTitleOf(work, place?.textId);
  if (!s) return '';
  if (hideRange && SYNTHETIC_PAGE_RANGE_RE.test(s)) return '';
  return s;
}

/** Estimate whole-book page number for a heading or place using the shared book page model. */
export function estimatePageAt(work, place, model = null, onReady = null, opts = null) {
  if (!work || !place?.textId) return '';
  const make = model ? null : loadBookPageModel(onReady);
  const m = model || (make ? make(work) : null);
  if (!m || !m.hasPages) return '';
  if (place.blockId && !place.block && typeof m.headingPage === 'function') {
    return m.formatPage(m.headingPage(place));
  }
  const ch = m.chapters?.find((c) => c.id === place.textId);
  if (!ch) return '';
  const bid = place.block || place.blockId || null;
  if (bid) {
    const off = Math.max(0, Number(place.start ?? place.at) || 0);
    const fromBreak = typeof m.breakPageFor === 'function' ? m.breakPageFor(ch.id, bid, off) : 0;
    if (fromBreak >= 1) return m.formatPage(fromBreak);
    const maps = opts || measuredChapterMaps(m, ch.id);
    if (maps && (maps.breaksByChapter?.has(ch.id) || maps.blockPositions?.has(ch.id)) && typeof m.locateAnnotation === 'function') {
      const loc = m.locateAnnotation({ textId: ch.id, target: bid, start: off }, 0, 1, maps);
      if (loc?.page) return m.formatPage(loc.page);
    }
    if (Number.isFinite(place.frac)) {
      const frac = Math.max(0, Math.min(0.9999, place.frac));
      return m.formatPage(ch.startPage + Math.min(ch.pages - 1, Math.floor(frac * ch.pages)));
    }
    if (typeof m.locateAnnotation === 'function') {
      const loc = m.locateAnnotation({ textId: ch.id, target: bid, start: off }, 0, 1);
      if (loc?.page) return m.formatPage(loc.page);
    }
  }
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
