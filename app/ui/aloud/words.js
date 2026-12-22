// What a voice is given to say, and where each character of it stands in the text it was taken from.

// Never said: soft hyphens, and the marks of notes that were printed among the words. skip: [{ start, end }]
// verse: a line ends as a line, also where the poet put no comma.
export function plain(text, from = 0, to = text.length, skip = [], verse = false) {
  let say = ''; const at = [];
  for (let i = from; i < to; i++) {
    if (text[i] === '\u00ad' || skip.some((s) => i >= s.start && i < s.end)) continue;
    if (verse && text[i] === '\n' && /[\p{L}\p{N}’'”]$/u.test(say)) { say += ','; at.push(i); }
    say += /\s/.test(text[i]) ? ' ' : text[i]; at.push(i);
  }
  at.push(to); return { say, at };
}

// A sentence does not end at a title or at an initial.
const GOES_ON = /(?:^|[\s(“"‘'])(?:Mr|Mrs|Ms|Dr|St|Prof|Rev|Hon|Capt|Col|Gen|Lt|Sgt|Messrs|Mme|Mlle|vol|no|p|pp|ch|cf|ed|eds|trans|viz|vs|e\.g|i\.e|[A-Z])\.\s*$/i;

/** The sentences of a paragraph: [{ start, end }], without the space around them. What has no letter and no number is left out. */
export function sentences(text, lang = 'en') {
  let seg; try { seg = new Intl.Segmenter(lang, { granularity: 'sentence' }); } catch { seg = new Intl.Segmenter('en', { granularity: 'sentence' }); }
  const out = []; let open = null;
  for (const s of seg.segment(text.replace(/\s/g, ' '))) {
    open = open ? { start: open.start, end: s.index + s.segment.length } : { start: s.index, end: s.index + s.segment.length };
    if (GOES_ON.test(text.slice(open.start, open.end)) && open.end < text.length) continue;
    out.push(open); open = null;
  }
  if (open) out.push(open);
  return out.map(({ start, end }) => { while (start < end && /\s/.test(text[start])) start++; while (end > start && /\s/.test(text[end - 1])) end--; return { start, end }; }).filter((s) => /[\p{L}\p{N}]/u.test(text.slice(s.start, s.end)));
}

/** The one an offset stands in, or the next one after it. -1 when there is none. */
export const sentenceFrom = (list, at) => list.findIndex((s) => s.end > at);

/** “Microsoft Zira - English (United States)” is called Zira. */
export const calledBy = (name) => name.replace(/^(?:Microsoft|Google|Apple)\s+/i, '').replace(/\s+-\s+.*$/, '').replace(/\s+(?:Desktop|Online)\b.*$/i, '').replace(/\s*\((?!Enhanced|Premium).*\)$/, '').trim() || name;

// Languages as they are written in the archive: by their code (“ja”, “jpn”, “pt-BR”) or by their English name (“Japanese”).
// First the names the importers write (LANG_MAP in server/import/common.mjs): a browser may call the same language otherwise.
const WRITTEN = 'en English,fr French,de German,it Italian,es Spanish,pt Portuguese,la Latin,el Greek,grc Ancient Greek,ru Russian,nl Dutch,ar Arabic,he Hebrew,fa Persian,ur Urdu,yi Yiddish,ps Pashto,sd Sindhi,ug Uyghur,syr Syriac,ja Japanese,zh Chinese,ko Korean,hi Hindi,sa Sanskrit,bn Bengali,ta Tamil,tr Turkish,pl Polish,cs Czech,sv Swedish,da Danish,no Norwegian,fi Finnish,hu Hungarian,ro Romanian,uk Ukrainian,bg Bulgarian,sr Serbian,hr Croatian,vi Vietnamese,th Thai,id Indonesian,ms Malay,sw Swahili,ga Irish,cy Welsh,gd Scottish Gaelic'.split(',').map((x) => [x.slice(0, x.indexOf(' ')), x.slice(x.indexOf(' ') + 1)]), NAMES = new Map(WRITTEN);
const ALIKE = { iw: 'he', nb: 'no', nn: 'no' }; let byName = null;
const nameIn = (code) => { try { return new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(code) || null; } catch { return null; } };
function codes() {
  if (byName) return byName; byName = new Map(WRITTEN.map(([code, name]) => [name.toLowerCase(), code])); const AZ = 'abcdefghijklmnopqrstuvwxyz';
  for (const code of ['ang', 'enm', 'fro', 'non', ...[...AZ].flatMap((a) => [...AZ].map((b) => a + b))]) { const name = nameIn(code)?.toLowerCase(); if (name && !byName.has(name)) byName.set(name, new Intl.Locale(code).language); }
  return byName;
}
/** The language alone, as a short code: “en”. */
export function base(lang) {
  const x = String(lang || '').trim().toLowerCase(); if (!x) return ''; let b = codes().get(x) || x.split(/[-_]/)[0]; try { b = new Intl.Locale(b).language || b; } catch { /* a name nobody has a code for */ } return ALIKE[b] || b;
}
/** What a language is called in English: “French”. Or null. */
export function languageOf(lang) { const b = base(lang); if (['und', 'mul', 'mis', 'zxx'].includes(b)) return null; return NAMES.get(b) || nameIn(b) || (b.length > 3 ? String(lang).trim() : null); }

/** Only voices that are on this computer: one that is not would send the words to somebody. Those that speak the language of the text, when there are any. */
export function voicesFor(all, lang) {
  const own = all.filter((v) => v.localService === true), same = own.filter((v) => base(v.lang) === base(lang)); return same.length ? same : own;
}
