import { pageRange } from '../js/page-range.js';
import { displayHeadingTitle, headingAt, headingIndexAt, headingsOf } from '../js/found-headings.js';
// A book as the Reader needs it: its chapters in order, their text, what you marked, and finding words in it.
import { figureWords, ranges, span } from './annotation-ranges.js';
import { HYPHEN, SIGN, SIGNS, dotted, fold, inHebrew, mayPart } from '../js/match.js';

const FOLD = { "'": "['’‘ʼ׳]", '’': "['’‘ʼ]", '‘': "['’‘ʼ]", '"': '["“”„״]', '“': '["“”„]', '”': '["“”„]', '״': '["“”״]', '-': '[-‐‑–—־]', '–': '[-‐‑–—]', '־': '[-‐‑–—־]', '…': '(?:…|\\.\\.\\.)', 'ं': '(?:[ंँ]|[ङञणनम]्)', '्': '्[\\u200c\\u200d]?' };
// Every letter, sign and digit that is another one with something over, under or through it: a -> àáâ…, α -> άὰᾶ…, ا -> أإآ, 1 -> ١१.
let alike = null;
function likes(c) {
  if (!alike) {
    alike = new Map();
    for (const [from, to] of [[0xc0, 0x24f], [0x370, 0x3ff], [0x400, 0x45f], [0x621, 0x6ff], [0x966, 0x96f], [0x1e00, 0x1fff], [0xff01, 0xff5e]]) for (let i = from; i <= to; i++) {
      const it = String.fromCharCode(i), plain = fold(it); if (plain.length === 1 && plain !== it && plain !== it.toLowerCase() && (i > 0xff00 || /[\p{L}\p{N}]/u.test(it))) alike.set(plain, (alike.get(plain) || '') + it);
    }
  }
  return alike.get(c) || '';
}

// Words typed plainly find the same words with curly quotes, accents, vowel signs, long dashes or a line break between
// them. A Latin letter typed with its accent finds only itself.
// parted: a word of four letters or more is found with a hyphen in it too, from its beginning: to-day, for today. That is
// for finding only. The Studio replaces what this finds, and there it is never asked for: "re-admit" is not "read".
export function pattern(q, { parted = false } = {}) {
  const s = dotted(inHebrew(q.trim().replace(/\s+/g, ' ').normalize('NFC'))).replace(SIGNS, ''); if (!s) return null;
  const out = [];
  for (const c of s) {
    const plain = fold(c), itself = /\p{Script=Latin}/u.test(c) && plain !== c.toLowerCase(), more = itself ? '' : likes(plain);
    out.push(c === ' ' ? '\\s+' : FOLD[c] || ((more ? `[${(plain + more).replace(/[\]\\^-]/g, '\\$&')}]` : (itself ? c : plain).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')) + (/\p{L}/u.test(c) ? SIGN + '*' : '')));
  }
  const typed = out.join('');
  return new RegExp(parted && mayPart(s) ? `${typed}|(?<![\\p{L}\\p{M}\\p{N}-])${out.join(HYPHEN)}` : typed, 'giu');
}

// Where the sentence begins that the nth letter is in. A short name with a point, as in "Mr. Starbuck", ends none.
export const sentence = (text, n) => around(text, n)[0];
/** The sentence the nth letter is in: where it begins, and where the next one does. */
function around(text, n) {
  let at = 0; for (const m of text.matchAll(/(?:(?<!(?<!\p{L})\p{Lu}\p{L}{0,2})\.|[!?…؟])["'”’»)\]]*\s+|[。！？]["”」』）]*\s*|\n+/gu)) { const e = m.index + m[0].length; if (e >= text.length) break; if (e > n) return [at, e]; at = e; }
  return [at, text.length];
}

// Which way the words of a chapter run. The words themselves decide: a book in Arabic can have an English preface. The
// chapter's own say comes first; the book's, and its language, count when there are too few words to tell.
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u, FROM_RIGHT = /^(ar|arc|ckb|dv|fa|he|iw|ks|nqo|ps|sd|syr|ug|ur|yi|ji)\b|-(arab|hebr|syrc|thaa|nkoo)\b/i;
export function direction(texts, said, language) {
  let right = 0, all = 0; for (const t of texts) { for (const c of t.match(/\p{L}/gu) || []) { all++; if (RTL.test(c)) right++; } if (all > 3000) break; }
  return all > 40 && right > all * .6 ? 'rtl' : all > 40 && right < all * .3 ? 'ltr' : said || (FROM_RIGHT.test(language) ? 'rtl' : null);
}

const linesOf = (b) => Array.isArray(b.lines) ? b.lines.map((l) => typeof l === 'string' ? l : l.text || '').join('\n') : String(b.text || '');
// "Chapter 12" over "CHAPTER XII", or "Section 1" over "I", says one thing twice: the book's own way of saying it stays.
const NUMBERED = /^(?:(chapter|chap|book|part|section|canto|letter|lecture|act|scene|volume|vol|stave|fytte|discourse)\b\W*)?(\d+|[ivxlcdm]+)\W*$/i, NUMERAL = /^m*(?:cm|cd|d?c{0,4})(?:xc|xl|l?x{0,4})(?:ix|iv|v?i{0,4})$/i, ROMAN = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
// "Ill" and "Mix" are words, though all their letters are numerals.
const numbered = (s) => { const [, unit = '', n] = NUMBERED.exec(s.trim()) || []; if (!n || (n !== n.toUpperCase() && n !== n.toLowerCase()) || !(/\d/.test(n) || NUMERAL.test(n))) return null; return { unit: unit.toLowerCase().slice(0, 3), n: /\d/.test(n) ? +n : [...n.toLowerCase()].reduce((sum, c, i, all) => sum + (ROMAN[c] < (ROMAN[all[i + 1]] || 0) ? -ROMAN[c] : ROMAN[c]), 0) }; };
export function saysTheSame(label, title) {
  if (label.toLowerCase() === title.toLowerCase()) return true;
  const a = numbered(label), b = numbered(title); return !!a && !!b && a.n === b.n && (a.unit === b.unit || !b.unit);
}
const label = (t) => { const l = (t.label || '').trim(); return l && !saysTheSame(l, (t.title || '').trim()) ? l : ''; };

function marksForChapter(textId, blocks, annotations = []) {
  const byId = new Map(blocks.map((b) => [b.id, figureWords(b) ?? linesOf(b)])), out = [];
  for (const a of annotations || []) {
    const block = a.target && byId.has(a.target) ? a.target : byId.has(a.block) ? a.block : null; if (!block || !a.quote) continue;
    const parts = ranges({ ...a, target: block, textId });
    if (!parts || parts.some(p => {
      const text = byId.get(p.block);
      if (!text) return true;
      if (text.slice(p.start, p.end) === p.quote) return false;
      p.start = text.indexOf(p.quote); p.end = p.start + p.quote.length;
      return p.start < 0;
    })) continue;
    out.push({ id: a.id, ...span(parts[0]), ...(parts.length > 1 ? { further: parts.slice(1).map(span) } : {}),
      quote: a.quote, kind: a.kind, note: a.note || '', date: a.date, rev: a.rev || null });
  }
  return out;
}

/** Shape one raw chapter object identically to openBook() so offscreen measurement matches the live Reader. */
export function shapeRawChapter(work, textId, t, { headingIdsByText = null, annotations = null } = {}) {
  const blocks = t?.blocks || [], notes = t?.footnotes || [];
  let foundSet = headingIdsByText?.get(textId) || null;
  if (!headingIdsByText && work) {
    const hds = headingsOf(work);
    for (const hd of hds) {
      if (hd.opening || !hd.blockId || hd.textId !== textId) continue;
      if (!foundSet) foundSet = new Set();
      foundSet.add(hd.blockId);
    }
  }
  const own = new Map();
  for (const f of notes) {
    if (blocks.some((b) => b.refs?.some((r) => r.id === f.id))) continue;
    const b = blocks.find((x) => x.id === f.block), at = b && f.mark ? linesOf(b).indexOf(f.mark, own.get(b.id)?.at(-1)?.end || 0) : -1;
    if (at >= 0) (own.get(b.id) || own.set(b.id, []).get(b.id)).push({ start: at, end: at + f.mark.length, id: f.id });
  }
  const language = written(t?.lang || work?.lang || lang(work?.language));
  const dir = t?.dir || direction(blocks.map(linesOf), work?.dir, language);
  const machineReading = Boolean(t?.machineReading || work?.machineReading);
  return {
    id: textId,
    title: t?.title,
    range: pageRange(t?.title || t?.short),
    titlePage: t?.titlePage,
    label: label(t || {}),
    lang: language,
    dir,
    scan: !!work?.scanned && !machineReading,
    machineReading,
    ocr: t?.ocr || work?.ocr || null,
    blocks: blocks.map((b) => {
      const isFoundHead = Boolean(foundSet && foundSet.has(b.id));
      const needsOwn = own.has(b.id);
      const needsLang = Boolean(b.lang && written(b.lang) !== b.lang);
      if (!isFoundHead && !needsOwn && !needsLang) return b;
      return { ...b, ...(needsOwn && { own: own.get(b.id) }), ...(needsLang && { lang: written(b.lang) }), ...(isFoundHead && { kind: 'h', level: 2, foundHeading: true }) };
    }),
    footnotes: notes,
    marks: annotations ? marksForChapter(textId, blocks, annotations) : [],
  };
}

// ctx: { A, api, chapter(id): the words of a chapter }. id: a chapter or a book. Null when there is no such thing, or
// when the list of its chapters is not here yet.
export function openBook(ctx, id) {
  const { A } = ctx; const hit = id ? A.get(String(id)) : null; if (!hit) return null;
  const work = hit.workId ? A.get(hit.workId) : hit; if (!work || !A.isWorkTextsLoaded(work.id)) return null;
  const texts = (work.anchorTexts?.length ? work.anchorTexts.map((t) => A.get(t)) : A.texts.filter((t) => t.workId === work.id)).filter(Boolean);
  if (!texts.length) return null;
  const chapters = texts.map((t) => ({ id: t.id, title: t.title || t.short || '', range: pageRange(t.title || t.short), label: label(t), partHeading: t.partHeading, depth: Math.max(0, (t.depth ?? t.tocPath?.length ?? 1) - 1), matter: t.matter,
    ...(t.page ? { page: t.page } : {}), ...(t.pageLabel ? { pageLabel: t.pageLabel } : {}),
    chars: t.chars || (t.blocks || []).reduce((n, b) => n + linesOf(b).length, 0) || (t.words || 1) * 6 }));
  const headings = headingsOf(work);
  const textOrder = chapters.map((c) => c.id);
  const headingIdsByText = new Map();
  for (const hd of headings) {
    if (hd.opening || !hd.blockId) continue;
    let set = headingIdsByText.get(hd.textId);
    if (!set) { set = new Set(); headingIdsByText.set(hd.textId, set); }
    set.add(hd.blockId);
  }

  // The chapters whose name has these words. "Chapter 4" finds the one that is printed "CHAPTER IV", though only that is shown.
  const names = new Map(texts.map((t) => [t.id, [t.label, t.title || t.short].filter(Boolean).join(' ')]));
  const named = (q) => {
    const re = pattern(q, { parted: true });
    if (headings.length) {
      return headings
        .filter((hd) => !re || String(hd.title || '').search(re) >= 0)
        .map((hd) => ({ id: hd.textId, textId: hd.textId, block: hd.blockId, blockId: hd.blockId, frac: hd.frac, title: displayHeadingTitle(hd.title), foundHeading: true }));
    }
    return chapters.filter((c) => !re || names.get(c.id).search(re) >= 0);
  };

  function shapeChapter(textId, t) {
    return shapeRawChapter(work, textId, t, { headingIdsByText, annotations: A.annotationsOn(textId) });
  }

  async function load(textId, { fresh = false } = {}) {
    let t;
    if (fresh) {
      t = await ctx.api('GET', `/api/texts/${encodeURIComponent(textId)}`);
      const cached = A.get(textId);
      if (cached && t && typeof t === 'object') {
        Object.assign(cached, { blocks: t.blocks || [], words: t.words, chars: t.chars, machineReading: t.machineReading, ocr: t.ocr, _blocksLoaded: true });
      }
      const ch = chapters.find((c) => c.id === textId);
      if (ch) ch.chars = t.chars || (t.blocks || []).reduce((n, b) => n + linesOf(b).length, 0) || (t.words || 1) * 6;
      whole = null; coming = null;
    } else {
      t = await ctx.chapter(textId);
    }
    return shapeChapter(textId, t);
  }

  // Your marks on a chapter, at their words. A mark whose words have moved is found again by them.
  const marks = (textId, blocks) => marksForChapter(textId, blocks, A.annotationsOn(textId));

  // The words of the whole book, for finding: brought once, when you first look for something, and let go with the book.
  let whole = null, coming = null;
  const words = () => coming ||= ctx.api('GET', `/api/works/${encodeURIComponent(work.id)}/texts?include=blocks`).then((r) => { whole = new Map(r.texts.map((t) => [t.id, t.blocks || []])); }, (e) => { coming = null; throw e; });

  // Every place the words stand, in reading order. A hit carries the line around it. Null while the words are on their way.
  function find(q, most = 400) {
    const re = pattern(q, { parted: true }); if (!re) return []; if (!whole) return null;
    const out = [];
    for (const t of texts) for (const b of whole.get(t.id) || []) {
      const text = linesOf(b); re.lastIndex = 0;
      for (let m; (m = re.exec(text));) {
        const s = m.index, e = s + m[0].length; let from = Math.max(0, s - 46), to = Math.min(text.length, e + 60);
        if (from) { const gap = text.indexOf(' ', from); if (gap >= 0 && gap < s) from = gap + 1; } if (to < text.length) { const gap = text.lastIndexOf(' ', to); if (gap > e) to = gap; }   // where words have no spaces, anywhere
        out.push({ textId: t.id, block: b.id, start: s, end: e, before: (from ? '…\u00a0' : '') + text.slice(from, s), hit: m[0], after: text.slice(e, to) + (to < text.length ? '\u00a0…' : '') });
        if (out.length >= most) return out;
        if (m[0].length === 0) re.lastIndex++;
      }
    }
    return out;
  }

  // ---- a name, as far as you have met it ----
  const LONG = 230, INSIDE = /(?:[\p{L}\p{N},;]|\b(?:Mr|Mrs|Ms|Dr|St|Messrs|Mme|Mlle)\.)[^\S\n]+$/u, SAYS_WHO = [/\b(?:is|was|named|called)\s+$/, /^,?\s(?:is|was|had been)\s(?:an?|the|my|his|her|their|our|one)\b/, /^,\s(?:an?|the|my|his|her|their|our|one|who)\b/];
  // Its sentence, or of a long one what stands around it, as [words, whether they are the name]; and how much it says: who it is, or something, or little.
  function telling(text, s, e) {
    let [a, b] = around(text, s); const said = /^[^“”]*”/.test(text.slice(a, b)) ? text.lastIndexOf('“', a) : -1, open = text.slice(a, b).lastIndexOf('“') > text.slice(a, b).lastIndexOf('”') ? text.indexOf('”', b) + 1 : 0;
    if (said >= 0 && a - said < 120) a = said; if (open && open - b < 80) b = open;   // what somebody says has both its marks, if it is not long
    let from = a, to = b;
    if (b - a > LONG) { from = Math.max(a, Math.min(s - 90, b - LONG)); to = Math.min(b, Math.max(from + LONG, e)); if (from > a) from = Math.min(s, text.indexOf(' ', from) + 1 || from); if (to < b) to = Math.max(e, text.lastIndexOf(' ', to)); }
    const plain = (x) => x.replace(/\s+/g, ' '), before = plain(text.slice(from, s)), after = plain(text.slice(e, to)).trimEnd();
    return { snippet: [[(from > a ? '…\u00a0' : '') + before, false], [text.slice(s, e), true], [after + (to < b ? '\u00a0…' : ''), false]], says: b - a > 24 && SAYS_WHO.some((re, i) => re.test(i ? after : before)) ? 2 : b - a > 45 ? 1 : 0 };
  }
  /** The name these words are, and the paragraphs it stands in before a place, in the book's order: { name, before, few, here }.
      few: the first, the last before this chapter, and two between them that say who it is. here: it stands in the paragraph of that place, up to
      there. Null for what is no name: this book writes it small too, or does not have it, or is in German, where every noun has
      its capital. Nothing is told of what comes later. at: { textId, block, start }. */
  function met(said, at) {
    const bare = said.trim().replace(/(?<=\p{L})['’ʼ]s?$/iu, ''), typed = pattern(bare); if (!whole || !typed || bare.length < 2 || /^I['’]/i.test(bare)) return null;
    if (/^(?:de|lb|nds|gsw|german|deutsch)\b/i.test(written(texts.find((t) => t.id === at.textId)?.lang || work.lang || lang(work.language)))) return null;
    const re = new RegExp('(?<![\\p{L}\\p{M}\\p{N}])(?:' + typed.source + ')(?![\\p{L}\\p{M}\\p{N}])', 'giu'), before = []; let name = '', great = 0, small = 0, here = false, past = false;
    for (const t of texts) {
      if (t.id === at.textId && !at.block) past = true;   // its name alone is in view
      for (const b of whole.get(t.id) || []) {
        const text = linesOf(b), its = t.id === at.textId && b.id === at.block; let best = null;
        if (b.kind !== 'h') for (const m of text.matchAll(re)) {
          const s = m.index, e = s + m[0].length, tall = /\p{Lu}/u.test(m[0]);
          // Only inside a sentence does a capital tell a name from a word; a line of verse begins with one.
          if (INSIDE.test(text.slice(Math.max(0, s - 9), s))) { if (tall) { great++; name ||= m[0]; } else small++; }
          if (!tall || past || (its && s >= (at.start ?? Infinity))) continue;
          if (its) { here = true; continue; }
          const it = telling(text, s, e); if (!best || it.says > best.says) best = { kind: 'passage', before: true, textId: t.id, block: b.id, start: s, end: e, ...it };
        }
        if (best) before.push({ ...best, title: nameOf(chapters.find((c) => c.id === t.id)) });
        if (its) past = true;
      }
      if (t.id === at.textId) past = true;
    }
    if (great <= small * 2) return null;
    const last = before.findLast((x) => x.textId !== at.textId) || before.at(-1), between = before.filter((x, i) => i && x !== last).sort((x, y) => y.says - x.says).slice(0, 2);   // of those that say as much, the earliest
    return { name, before, few: before.filter((x, i) => !i || x === last || between.includes(x)), here };
  }

  /** Of two places in the book the one further on; the second may be none. */
  function further(a, b) {
    const rank = (p) => { const i = texts.findIndex((t) => t.id === p?.textId); return [i, i < 0 || !p.block ? -1 : (whole?.get(p.textId) || []).findIndex((x) => x.id === p.block)]; };
    const [i, j] = rank(a), [k, l] = rank(b); return k > i || (k === i && l > j) ? b : a;
  }

  // ---- a place by its share of the book, and by its printed page ----
  const some = (text, at) => { const t = text.slice(at, at + 120).replace(/\s+/g, ' ').trim(); return at + 120 < text.length ? t.replace(/\s+\S*$/, '') + '\u00a0…' : t; };   // the dots never stand on a line alone
  // The words from there on. A picture has none: then it is its caption, or the words after it.
  function wordsFrom(blocks, i, at = 0) { for (; i < blocks.length; i++, at = 0) { const t = some(linesOf(blocks[i]), at) || (blocks[i].caption && some(blocks[i].caption, 0)); if (t) return t; } return ''; }
  /** The beginning of a chapter, with its first words: its name is not one of them. */
  function opening(tid) { const blocks = whole.get(tid) || [], i = blocks.findIndex((b) => b.kind !== 'h' && !b.duplicateTitle); return { textId: tid, quote: wordsFrom(blocks, Math.max(0, i)) }; }

  // The words that stand a share of the way through the book, from the beginning of their sentence. A place nearer than
  // `near` to where a chapter begins is the chapter itself. Null while the words are on their way.
  function share(f, near = 0) {
    if (!whole) return null;
    const all = chapters.reduce((n, c) => n + c.chars, 0); let into = Math.max(0, Math.min(1, f)) * all, i = 0; while (i < chapters.length - 1 && into >= chapters[i].chars) into -= chapters[i++].chars;
    const c = chapters[i], said = (whole.get(c.id) || []).filter((b, i) => i || !(b.duplicateTitle || b.kind === 'h')).map((b) => ({ b, text: linesOf(b) })).filter((x) => x.text.trim()), sum = said.reduce((n, x) => n + x.text.length, 0);
    if (!sum || into < Math.min(near * all, c.chars / 4)) return opening(c.id);
    let n = Math.min(into / c.chars, 1) * sum, k = 0; while (k < said.length - 1 && n >= said[k].text.length) n -= said[k++].text.length;
    const at = sentence(said[k].text, n); return k || at ? { textId: c.id, block: said[k].b.id, at, quote: some(said[k].text, at) } : opening(c.id);
  }

  // Where a printed page of that name begins: more than one place when a book counts its pages twice. An e-book says
  // only the name, as it was printed ("[6]"). A page that begins with a chapter is the beginning of the chapter.
  function page(name) {
    if (!whole) return null; const bare = (x) => String(x).replace(/^[[(\s]+|[\])\s]+$/g, '').toLowerCase(), want = bare(name), out = []; let leaf = null;
    for (const t of texts) { const blocks = whole.get(t.id) || []; blocks.forEach((b, i) => { for (const x of [{ page: b.page, pageLabel: b.pageLabel, offset: 0 }, ...(b.pageBreaks || [])]) {
      const its = x.page || x.pageLabel, at = x.offset || 0; if (!its || its === leaf) continue; leaf = its;
      if (bare(x.pageLabel || x.page) === want) out.push(i || at ? { textId: t.id, block: b.id, at, quote: wordsFrom(blocks, i, at) } : opening(t.id));
    } }); }
    return out;
  }
  function blocksOf(tid) {
    if (whole?.has(tid)) return whole.get(tid);
    const cached = A.get(tid);
    return cached?.blocks?.length ? cached.blocks : null;
  }

  function shapedOf(tid) {
    const blocks = blocksOf(tid);
    if (!blocks) return null;
    const raw = A.get(tid) || chapters.find((c) => c.id === tid) || { id: tid };
    return shapeChapter(tid, { ...raw, blocks });
  }

  function blockFraction(tid, blockId, at = 0) {
    if (!blockId) return 0;
    const blocks = blocksOf(tid);
    if (blocks?.length) {
      let total = 0, before = 0, found = false;
      for (const b of blocks) {
        const len = Math.max(1, linesOf(b).length);
        if (!found && b.id === blockId) {
          before = total + Math.min(len, Math.max(0, at || 0));
          found = true;
        }
        total += len;
      }
      if (found && total > 0) return before / total;
    }
    return 0;
  }

  function blockPrintPage(tid, blockId, at = 0) {
    const blocks = blocksOf(tid);
    if (!blocks?.length) return '';
    const b = blockId ? blocks.find((x) => x.id === blockId) : blocks[0];
    if (!b) return '';
    const br = (b.pageBreaks || []).findLast((x) => (x.offset || 0) <= (at || 0));
    return String(br?.pageLabel || br?.page || b.pageLabel || b.page || '');
  }

  function hasPrintPages() {
    if (work.pageCount || chapters.some((c) => c.page || c.pageLabel)) return true;
    if (whole) {
      for (const bs of whole.values()) {
        for (const b of bs) if (b.page || b.pageLabel || b.pageBreaks?.length) return true;
      }
    }
    return false;
  }

  return {
    work,
    lang: written(work.lang || lang(work.language)),
    chapters,
    headings,
    headingIndexAt: (place) => headingIndexAt(work, place, { textOrder, blocksOf }),
    headingAt: (place) => headingAt(work, place, { textOrder, blocksOf }),
    first: hit.workId ? hit.id : null,
    load, marks, named, find, met, further, share, page, words, blocksOf, shapedOf, blockFraction, blockPrintPage, hasPrintPages,
    chapter: (tid) => chapters.find((c) => c.id === tid),
  };
}
// AR, ar and iw_IL, he-IL are the same languages.
const written = (code) => { try { return code && Intl.getCanonicalLocales(String(code).trim().replaceAll('_', '-'))[0]; } catch { return code; } };
const lang = (name) => ({ english: 'en', french: 'fr', german: 'de', italian: 'it', spanish: 'es', latin: 'la', greek: 'el', arabic: 'ar', hebrew: 'he', persian: 'fa', urdu: 'ur', yiddish: 'yi', japanese: 'ja', chinese: 'zh', korean: 'ko', russian: 'ru', ukrainian: 'uk', bulgarian: 'bg', serbian: 'sr', hindi: 'hi', sanskrit: 'sa', thai: 'th', portuguese: 'pt', dutch: 'nl', polish: 'pl', czech: 'cs', turkish: 'tr', swedish: 'sv', danish: 'da', norwegian: 'no', finnish: 'fi', hungarian: 'hu', romanian: 'ro', croatian: 'hr', vietnamese: 'vi', indonesian: 'id', malay: 'ms', swahili: 'sw', irish: 'ga', welsh: 'cy', 'scottish gaelic': 'gd', 'ancient greek': 'grc', bengali: 'bn', tamil: 'ta', syriac: 'syr', pashto: 'ps', sindhi: 'sd', uyghur: 'ug' })[String(name || '').toLowerCase()] || name || 'en';
export const nameOf = (c) => c && !c.range ? [c.label, c.title].filter(Boolean).join('. ') : '';
