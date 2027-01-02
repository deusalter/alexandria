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
const ALIKE = { iw: 'he', nb: 'no', nn: 'no' }; let byName = null, displayNames = null;
const nameIn = (code) => { try { displayNames ||= new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }); return displayNames.of(code) || null; } catch { return null; } };
function codes() {
  if (byName) return byName; byName = new Map(WRITTEN.map(([code, name]) => [name.toLowerCase(), code])); const AZ = 'abcdefghijklmnopqrstuvwxyz';
  for (const code of ['ang', 'enm', 'fro', 'non', ...[...AZ].flatMap((a) => [...AZ].map((b) => a + b))]) { const name = nameIn(code)?.toLowerCase(); if (name && !byName.has(name)) byName.set(name, new Intl.Locale(code).language); }
  return byName;
}
/** The language alone, as a short code: “en”. */
export function base(lang) {
  const x = String(lang || '').trim().toLowerCase(); if (!x) return '';
  const head = x.split(/[-_]/)[0];
  if (NAMES.has(head)) return ALIKE[head] || head;
  let b = codes().get(x) || head; try { b = new Intl.Locale(b).language || b; } catch { /* a name nobody has a code for */ } return ALIKE[b] || b;
}
/** What a language is called in English: “French”. Or null. */
export function languageOf(lang) { const b = base(lang); if (['und', 'mul', 'mis', 'zxx'].includes(b)) return null; return NAMES.get(b) || nameIn(b) || (b.length > 3 ? String(lang).trim() : null); }

// The letters tell a language where nobody wrote it down: the one to take first, then the others written with them.
const LETTERS = Object.entries({ Greek: 'el grc', Cyrillic: 'ru uk bg sr be mk kk ky mn tg tt', Arabic: 'ar fa ur ps sd ug ku ks', Hebrew: 'he yi arc', Syriac: 'syr', Devanagari: 'hi sa mr ne', Bengali: 'bn as', Gurmukhi: 'pa', Gujarati: 'gu', Oriya: 'or', Tamil: 'ta', Telugu: 'te', Kannada: 'kn', Malayalam: 'ml', Sinhala: 'si', Khmer: 'km', Lao: 'lo', Myanmar: 'my', Tibetan: 'bo dz', Thai: 'th', Armenian: 'hy', Georgian: 'ka', Ethiopic: 'am ti', Hangul: 'ko', Hiragana: 'ja', Katakana: 'ja', Han: 'zh ja ko' })
  .map(([script, langs]) => [new RegExp('\\p{Script=' + script + '}', 'gu'), langs.split(' ')]);
// Letters that only one of those that share them has: without one of these it is the first.
const ITS_OWN = [['uk', /[іїєґ]/i, 'ru'], ['be', /ў/i, 'ru'], ['sr', /[ђћџљњј]/i, 'ru'], ['ur', /[ٹڈڑےں]/, 'ar'], ['ps', /[ټډړښڼ]/, 'ar'], ['fa', /[پچژگ]/, 'ar']];
const NOT_ROMAN = new Set(LETTERS.flatMap(([, langs]) => langs).filter((l) => !['sr', 'kk', 'tt', 'ku'].includes(l)));
// Those whose letters are known, so that other ones are not theirs.
const KNOWN = { has: (l) => !l || NOT_ROMAN.has(l) || ROMAN.has(l) }, ROMAN = new Set('en fr de it es pt la nl tr pl cs sv da no fi hu ro hr vi id ms sw ga cy gd ca eu gl is et lv lt sk sl sq af eo'.split(' '));

/** The language a paragraph is in: what the book says, unless its letters are of another one. '' when nobody can tell, 'roman' when only its letters can, 'und' for letters no language here is known by. */
export function tongueOf(text, lang) {
  const is = base(lang), told = ['und', 'mul', 'mis', 'zxx'].includes(is) ? '' : is, x = text.slice(0, 600), many = (re) => x.match(re)?.length || 0, roman = many(/\p{Script=Latin}/gu);
  let most = null, n = roman; for (const [re, langs] of LETTERS) { const k = many(re); if (k > n) { n = k; most = langs; } } if (most?.[0] === 'zh' && many(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)) most = ['ja'];
  if (most) return most.includes(told) ? told : ITS_OWN.find(([, re, first]) => first === most[0] && re.test(x))?.[0] || most[0];
  if (many(/(?!\p{Script=Latin}|\p{Script=Common}|\p{Script=Inherited})\p{L}/gu) > roman) return KNOWN.has(told) ? 'und' : told || 'und'; return roman && NOT_ROMAN.has(told) ? 'roman' : told;
}

// macOS bundles sound-effect/novelty voices alphabetically ahead of natural voices (e.g. Albert before Samantha).
const MAC_NOVELTY = new Set([
  'albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos', 'good news',
  'jester', 'organ', 'superstar', 'trinoids', 'whisper', 'wobble', 'zarvox',
]);
const MAC_ELOQUENCE = /^(?:eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

/** Whether a voice name is one of macOS's novelty sound-effect voices. */
export const isNoveltyVoice = (v) => MAC_NOVELTY.has(calledBy(String(v?.name || '')).toLowerCase());

/** Preference rank for automatic default voice picking: natural / Premium / Enhanced first, Eloquence last. */
export function voiceRank(v) {
  const name = String(v?.name || '');
  if (isNoveltyVoice(v)) return 0;
  if (/\((?:Premium|Enhanced)\)/i.test(name) || /\bSiri\b/i.test(name)) return 4;
  if (MAC_ELOQUENCE.test(calledBy(name))) return 1;
  if (v?.default) return 3;
  return 2;
}

/** Only voices that are on this computer: one that is not would send the words to somebody. And only those that speak the language: nobody is read in a wrong one. */
export function voicesFor(all, lang) {
  const own = all.filter((v) => v.localService === true), is = base(lang);
  const matching = !is ? own : own.filter((v) => (is === 'roman' ? !NOT_ROMAN.has(base(v.lang)) : base(v.lang) === is));
  const plainVoices = matching.filter((v) => !isNoveltyVoice(v));
  return plainVoices.length ? plainVoices : matching;
}
