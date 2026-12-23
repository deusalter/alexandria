// A book as the Reader needs it: its chapters in order, their text, what you marked, and finding words in it.
const FOLD = { "'": "['’‘ʼ]", '’': "['’‘ʼ]", '"': '["“”„]', '“': '["“”„]', '”': '["“”„]', '-': '[-‐‑–—]', '…': '(?:…|\\.\\.\\.)' };
const VOWELS = { a: 'aàáâãäåāăą', c: 'cçćč', e: 'eèéêëēęě', i: 'iìíîïīį', n: 'nñńň', o: 'oòóôõöøōő', s: 'sśšş', u: 'uùúûüūůű', y: 'yýÿ', z: 'zźżž' };

// Words typed plainly find the same words with curly quotes, accents, long dashes or a line break between them.
export function pattern(q) {
  const s = q.trim().replace(/\s+/g, ' '); if (!s) return null;
  let out = '';
  for (const c of s) {
    const low = c.toLowerCase();
    out += c === ' ' ? '\\s+' : FOLD[c] || (VOWELS[low] ? `[${VOWELS[low]}]` : c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'));
  }
  return new RegExp(out, 'giu');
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

// ctx: { A, api, chapter(id): the words of a chapter }. id: a chapter or a book. Null when there is no such thing, or
// when the list of its chapters is not here yet.
export function openBook(ctx, id) {
  const { A } = ctx; const hit = id ? A.get(String(id)) : null; if (!hit) return null;
  const work = hit.workId ? A.get(hit.workId) : hit; if (!work || !A.isWorkTextsLoaded(work.id)) return null;
  const texts = (work.anchorTexts?.length ? work.anchorTexts.map((t) => A.get(t)) : A.texts.filter((t) => t.workId === work.id)).filter(Boolean);
  if (!texts.length) return null;
  const chapters = texts.map((t) => ({ id: t.id, title: t.title || t.short || '', label: label(t), depth: Math.max(0, (t.depth ?? t.tocPath?.length ?? 1) - 1), matter: t.matter,
    chars: t.chars || (t.blocks || []).reduce((n, b) => n + linesOf(b).length, 0) || (t.words || 1) * 6 }));

  function shapeChapter(textId, t) {
    const blocks = t.blocks || [], notes = t.footnotes || [];
    // Older imports leave the printed mark in the words. It is then the link itself, and still counts as text.
    const own = new Map();
    for (const f of notes) {
      if (blocks.some((b) => b.refs?.some((r) => r.id === f.id))) continue;
      const b = blocks.find((x) => x.id === f.block), at = b && f.mark ? linesOf(b).indexOf(f.mark, own.get(b.id)?.at(-1)?.end || 0) : -1;
      if (at >= 0) (own.get(b.id) || own.set(b.id, []).get(b.id)).push({ start: at, end: at + f.mark.length, id: f.id });
    }
    const language = t.lang || work.lang || lang(work.language), dir = t.dir || direction(blocks.map(linesOf), work.dir, language);
    const machineReading = Boolean(t.machineReading || work.machineReading);
    return { id: textId, title: t.title, label: label(t), lang: language, dir, scan: !!work.scanned && !machineReading, machineReading, ocr: t.ocr || work.ocr || null, blocks: blocks.map((b) => own.has(b.id) ? { ...b, own: own.get(b.id) } : b), footnotes: notes, marks: marks(textId, blocks) };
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
  function marks(textId, blocks) {
    const byId = new Map(blocks.map((b) => [b.id, linesOf(b)])), out = [];
    for (const a of A.annotationsOn(textId)) {
      const block = a.target && byId.has(a.target) ? a.target : byId.has(a.block) ? a.block : null; if (!block || !a.quote) continue;
      const text = byId.get(block); let { start, end } = a;
      if (text.slice(start, end) !== a.quote) { start = text.indexOf(a.quote); end = start + a.quote.length; if (start < 0) continue; }
      out.push({ id: a.id, block, start, end, quote: a.quote, kind: a.kind, note: a.note || '', date: a.date, rev: a.rev || null });
    }
    return out;
  }

  // The words of the whole book, for finding: brought once, when you first look for something, and let go with the book.
  let whole = null, coming = null;
  const words = () => coming ||= ctx.api('GET', `/api/works/${encodeURIComponent(work.id)}/texts?include=blocks`).then((r) => { whole = new Map(r.texts.map((t) => [t.id, t.blocks || []])); }, (e) => { coming = null; throw e; });

  // Every place the words stand, in reading order. A hit carries the line around it. Null while the words are on their way.
  function find(q, most = 400) {
    const re = pattern(q); if (!re) return []; if (!whole) return null;
    const out = [];
    for (const t of texts) for (const b of whole.get(t.id) || []) {
      const text = linesOf(b); re.lastIndex = 0;
      for (let m; (m = re.exec(text));) {
        const s = m.index, e = s + m[0].length; let from = Math.max(0, s - 46), to = Math.min(text.length, e + 60);
        if (from) from = text.indexOf(' ', from) + 1 || from; if (from > s) from = s; if (to < text.length) to = Math.max(e, text.lastIndexOf(' ', to));
        out.push({ textId: t.id, block: b.id, start: s, end: e, before: (from ? '… ' : '') + text.slice(from, s), hit: m[0], after: text.slice(e, to) + (to < text.length ? ' …' : '') });
        if (out.length >= most) return out;
        if (m[0].length === 0) re.lastIndex++;
      }
    }
    return out;
  }
  return { work, chapters, first: hit.workId ? hit.id : null, load, marks, find, words, chapter: (tid) => chapters.find((c) => c.id === tid) };
}
const lang = (name) => ({ english: 'en', french: 'fr', german: 'de', italian: 'it', spanish: 'es', latin: 'la', greek: 'el', arabic: 'ar', hebrew: 'he', persian: 'fa', urdu: 'ur', yiddish: 'yi', japanese: 'ja', chinese: 'zh', korean: 'ko', russian: 'ru', ukrainian: 'uk', bulgarian: 'bg', serbian: 'sr', hindi: 'hi', sanskrit: 'sa', thai: 'th', portuguese: 'pt', dutch: 'nl', polish: 'pl', czech: 'cs', turkish: 'tr', swedish: 'sv', danish: 'da', norwegian: 'no', finnish: 'fi', hungarian: 'hu' })[String(name || '').toLowerCase()] || name || 'en';
export const nameOf = (c) => c ? [c.label, c.title].filter(Boolean).join('. ') : '';
