// Book and author era resolution plus dictionary-mark classifiers for historical sense ordering.
// Everything here works solely from book metadata (year, author, translator, subjects) and explicit
// wording/marks already present in Open English WordNet and Webster's 1913 definitions.

// Classic pre-1950 English-language authors (approximate death or peak publication year).
// Used when a reprint carries a modern publication year (e.g. 2021) or omits the year altogether.
const CLASSIC_AUTHORS = new Map(Object.entries({
  'geoffrey chaucer': 1400,
  'thomas malory': 1471,
  'edmund spenser': 1599,
  'christopher marlowe': 1593,
  'william shakespeare': 1616,
  'ben jonson': 1637,
  'john donne': 1631,
  'francis bacon': 1626,
  'robert burton': 1640,
  'sir thomas browne': 1643,
  'thomas browne': 1643,
  'john milton': 1674,
  'john bunyan': 1688,
  'john dryden': 1700,
  'daniel defoe': 1731,
  'jonathan swift': 1745,
  'alexander pope': 1744,
  'henry fielding': 1754,
  'samuel richardson': 1761,
  'laurence sterne': 1768,
  'tobias smollett': 1771,
  'samuel johnson': 1784,
  'oliver goldsmith': 1774,
  'edward gibbon': 1794,
  'william blake': 1827,
  'robert burns': 1796,
  'jane austen': 1817,
  'walter scott': 1832,
  'sir walter scott': 1832,
  'william wordsworth': 1850,
  'samuel taylor coleridge': 1834,
  'lord byron': 1824,
  'george gordon byron': 1824,
  'percy bysshe shelley': 1822,
  'john keats': 1821,
  'mary shelley': 1851,
  'mary wollstonecraft shelley': 1851,
  'charles lamb': 1834,
  'thomas de quincey': 1859,
  'washington irving': 1859,
  'james fenimore cooper': 1851,
  'ralph waldo emerson': 1882,
  'nathaniel hawthorne': 1864,
  'edgar allan poe': 1849,
  'henry wadsworth longfellow': 1882,
  'charles dickens': 1870,
  'william makepeace thackeray': 1863,
  'charlotte bronte': 1855,
  'emily bronte': 1848,
  'anne bronte': 1849,
  'elizabeth gaskell': 1865,
  'anthony trollope': 1882,
  'george eliot': 1880,
  'henry david thoreau': 1862,
  'herman melville': 1891,
  'walt whitman': 1892,
  'charles darwin': 1882,
  'alfred tennyson': 1892,
  'robert browning': 1889,
  'matthew arnold': 1888,
  'john ruskin': 1900,
  'wilkie collins': 1889,
  'lewis carroll': 1898,
  'mark twain': 1910,
  'samuel langhorne clemens': 1910,
  'louisa may alcott': 1888,
  'emily dickinson': 1886,
  'thomas hardy': 1928,
  'henry james': 1916,
  'robert louis stevenson': 1894,
  'oscar wilde': 1900,
  'bram stoker': 1912,
  'arthur conan doyle': 1930,
  'joseph conrad': 1924,
  'rudyard kipling': 1936,
  'h g wells': 1946,
  'herbert george wells': 1946,
  'edith wharton': 1937,
  'jack london': 1916,
  'stephen crane': 1900,
  'kate chopin': 1904,
  'g k chesterton': 1936,
  'e m forster': 1940,
  'virginia woolf': 1941,
  'james joyce': 1941,
  'd h lawrence': 1930,
  'f scott fitzgerald': 1940,
  'willia cather': 1947,
  'willa cather': 1947,
  'h p lovecraft': 1937,
  'l frank baum': 1919,
  'lucy maud montgomery': 1942,
  'kenneth grahame': 1932,
  'beatrix potter': 1943,
  'frances hodgson burnett': 1924,
}));

// Classic pre-1950 English translators (so a reprint of Longfellow's Dante or Jowett's Plato keeps its translation era).
const CLASSIC_TRANSLATORS = new Map(Object.entries({
  'george chapman': 1616,
  'john florio': 1603,
  'thomas urquhart': 1653,
  'john dryden': 1697,
  'alexander pope': 1720,
  'henry francis cary': 1814,
  'henry wadsworth longfellow': 1867,
  'benjamin jowett': 1871,
  'richard francis burton': 1885,
  'constance garnett': 1912,
  'c k scott moncrieff': 1922,
  'charles kenneth scott moncrieff': 1922,
  'aylmer maude': 1922,
  'louise maude': 1922,
  'andrew lang': 1890,
  'samuel butler': 1898,
  'edward fitzgerald': 1859,
}));

function cleanPersonName(raw) {
  let s = String(raw || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b\d{3,4}\s*[-–—]\s*\d{0,4}\b/g, ' ')
    .replace(/\b(?:b\.|d\.|fl\.|ca\.?|c\.)\s*\d{3,4}\b/gi, ' ')
    .replace(/[.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  // Flip "Last, First" catalog format ("Conrad, Joseph" -> "joseph conrad").
  const comma = /^([^,]+),\s*(.+)$/.exec(s);
  if (comma) s = `${comma[2]} ${comma[1]}`.replace(/\s+/g, ' ').trim();
  return s;
}

/** Extracts a year from life-date or century strings in author/subjects metadata (e.g. "1857-1924", "19th century"). */
function yearFromText(raw) {
  const s = String(raw || '');
  if (!s) return null;
  const span = /\b(\d{3,4})\s*[-–—]\s*(\d{3,4})\b/.exec(s);
  if (span) {
    const a = Number(span[1]), b = Number(span[2]);
    if (a >= 500 && b >= a && b <= 2100) {
      // For an author's birth-death life span, estimate peak writing era rather than death year.
      return (b - a >= 25 && b - a <= 115) ? Math.round(a + (b - a) * 0.65) : b;
    }
  }
  const bc = /\b(\d{2,4})\s*b\.?c\.?\b/i.exec(s);
  if (bc) return -Number(bc[1]);
  const early = /\bearly works to (\d{4})\b/i.exec(s);
  if (early) return Number(early[1]) - 50;
  const cent = /\b(1[4-9])(?:th)\s+century\b/i.exec(s);
  if (cent) return (Number(cent[1]) - 1) * 100 + 50;
  return null;
}

function parseYear(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Resolves the effective historical year of the English prose a reader is looking at.
 * Uses the book's year, author's year (explicit, life dates, or classic table), translator, and subjects.
 */
export function effectiveYear(opts) {
  if (!opts || typeof opts !== 'object') return null;
  const bookYr = parseYear(opts.year);
  const explicitAuthorYr = parseYear(opts.authorYear);
  const authorName = cleanPersonName(opts.author);
  const translatorName = cleanPersonName(opts.translator);

  let translatorYr = null;
  if (opts.translator) {
    translatorYr = yearFromText(opts.translator) ?? CLASSIC_TRANSLATORS.get(translatorName) ?? null;
  }

  let authorYr = explicitAuthorYr;
  if (authorYr == null && opts.author) {
    authorYr = yearFromText(opts.author) ?? CLASSIC_AUTHORS.get(authorName) ?? null;
  }
  if (authorYr == null && Array.isArray(opts.subjects)) {
    for (const subj of opts.subjects) {
      const y = yearFromText(subj);
      if (y != null) { authorYr = y; break; }
    }
  }

  // Modern translation of an older non-English work: keep the book's own (modern) year.
  if (opts.translator && translatorYr == null && bookYr != null && bookYr > 1950) {
    return bookYr;
  }
  // Book year itself is pre-1950 (e.g. 1321 Divine Comedy, 1851 Moby-Dick, 1611 KJV): use it.
  if (bookYr != null && bookYr <= 1950) {
    return bookYr;
  }
  // Classic translator on a reprint (e.g. 2022 reprint of Longfellow's Dante): use translator's era.
  if (translatorYr != null && translatorYr <= 1950) {
    return translatorYr;
  }
  // Modern reprint or missing year for a pre-1950 English author (e.g. 2021 reprint of Melville): use author's era.
  if (authorYr != null && authorYr <= 1950) {
    return authorYr;
  }
  return bookYr ?? authorYr ?? null;
}

/** Extracts lightweight domain hints from a book's title and subjects (e.g. 'nautical' for Moby-Dick). */
export function bookDomains(opts) {
  const out = new Set();
  if (!opts || typeof opts !== 'object') return out;
  const hay = [opts.title || '', ...(Array.isArray(opts.subjects) ? opts.subjects : [])].join(' ');
  if (!hay.trim()) return out;
  if (/\b(?:whal(?:e|es|ing|er)|sea stories|maritime|nautical|ship captains?|whaling ships?|sail(?:ing|ors?)|pirates?|voyages?|moby[- ]dick|treasure island|twenty thousand leagues|billy budd)\b/i.test(hay)) {
    out.add('nautical');
  }
  if (/\b(?:medicine|medical|physician|anatomy)\b/i.test(hay)) {
    out.add('medical');
  }
  return out;
}

// ---- Dictionary-mark classifiers (strictly from existing WordNet / Webster text) ----

/** Senses explicitly marked vulgar, obscene, profane, offensive, or taboo in the dictionary text. */
export const VULGAR_SENSE_RE = /\b(?:obscene|vulgar|profane|offensive term|taboo|expletive|swear word)\b|\((?:vulgar|obscene|taboo|offensive)\)/i;

/** Senses explicitly marked slang or informal in WordNet (modern register). */
export const SLANG_INFORMAL_RE = /\((?:slang|informal)\)|\b(?:slang|informal)\s+(?:terms?|intensifiers?|word|expression)\b/i;

/** Senses explicitly marked archaic, dated, obsolete, literary, or historical in WordNet/Webster. */
export const ARCHAIC_MARK_RE = /\b(?:is archaic in this sense|archaic terms? for|archaic|obsolete|formerly)\b|\[(?:Archaic|Obs\.?)\]|\((?:archaic|obsolete|dated|literary|Middle Ages)\)/i;

export function isVulgarSense(def) {
  return Boolean(def && VULGAR_SENSE_RE.test(def));
}

export function isModernSlangSense(def) {
  return Boolean(def && SLANG_INFORMAL_RE.test(def));
}

export function isArchaicSense(def, tag = null) {
  if (tag === 'dated') return true;
  return Boolean(def && ARCHAIC_MARK_RE.test(def));
}

// Era-tiered anachronism rules: [maxYear, defRegex, allowIfContextRegex].
// A sense matching defRegex is demoted in books with `era <= maxYear` unless the sentence mentions allowIfContextRegex.
const ANACHRONISMS = [
  // Computing, internet, electronics (<= 1950)
  [1950, /\(computer science\)|\(electronics\)|\b(?:computer network|tcp\/ip|storage device|electronic circuit|electronic system|nonlinear electronic|database|software|microchip|internet|information on a computer)\b/i, /\b(?:computer|electronic|circuit|software|radio|signal|data)\b/i],
  // Modern drug slang/usage (<= 1950)
  [1950, /\b(?:marijuana|cannabis|cocaine|heroin|excessive use of drugs)\b/i, /\b(?:marijuana|cannabis|drug|drugs|opium|narcotic)\b/i],
  // Rockets, nuclear warheads, jet propulsion (<= 1945)
  [1945, /\b(?:nuclear explosives|warhead|ballistic|rocket carrying|propellers or jets)\b/i, /\b(?:rocket|nuclear|warhead|jet|missile)\b/i],
  // Radio, television, broadcast media, cinema microphones (<= 1925)
  [1925, /\b(?:radio or television|airwaves|motion picture|movie|photographic film|overhead microphone|film or television)\b/i, /\b(?:radio|television|film|movie|cinema|camera|photograph|microphone)\b/i],
  // Aviation, aircraft, parachutes (<= 1910)
  [1910, /\b(?:aircraft|airplane|airfoil|cockpit|parachute)\b/i, /\b(?:aircraft|airplane|aeroplane|aviation|parachute|cockpit|airship)\b/i],
  // American football, baseball (<= 1920)
  [1920, /\((?:baseball|american football)\)|\b(?:football team|baseball diamond|ballplayer|pitcher stands|touching all four bases|advancing the ball by running|pitched ball into fair territory)\b/i, /\b(?:baseball|football|pitcher|inning|touchdown|quarterback|batter)\b/i],
  // Golf, lawn tennis / table tennis (<= 1900)
  [1900, /\b(?:golfer|golf shot|golf ball|tennis or table tennis|tie in tennis|hitting a golf)\b/i, /\b(?:golf|golfer|tennis|racket|racquet|court)\b/i],
  // Motor vehicles / automobiles (<= 1900)
  [1900, /\b(?:motor vehicles?|automobiles?|car\b.*engine)\b/i, /\b(?:motor|automobile|garage|petrol|gasoline)\b/i],
  // Telephone (<= 1875)
  [1875, /\btelephone\b/i, /\btelephone\b/i],
  // Railcars / railway carriages (<= 1845)
  [1845, /\brailcar\b/i, /\b(?:rail|railway|railroad|train|locomotive|station|track)\b/i],
];

/** True when `def` describes an invention or modern domain that post-dates `era` and is not supported by the sentence. */
export function isAnachronisticSense(def, era, ctxText = '') {
  if (era == null || !def) return false;
  // Never demote a timeless nautical/ship sense even if a secondary clause mentions aircraft or similar.
  if (/\(nautical\)|\b(?:ship|vessel|boat|sail)\b/i.test(def) && !/\b(?:aircraft|airplane|airfoil|cockpit|parachute)\b/i.test(def)) {
    return false;
  }
  for (const [maxYear, defRe, ctxRe] of ANACHRONISMS) {
    if (era <= maxYear && defRe.test(def) && !ctxRe.test(ctxText)) return true;
  }
  return false;
}
