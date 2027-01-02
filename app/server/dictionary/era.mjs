// Book and author era resolution plus dictionary-mark classifiers for historical sense ordering.
// Everything here works solely from book metadata (year, author, translator) and explicit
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

/** Extracts a year from author/translator life-date strings (e.g. "1857-1924", "450 BC"). */
function yearFromLifeDates(raw) {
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
  return null;
}

function parseYear(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Resolves the effective historical year of the English prose a reader is looking at.
 * Uses only the book's own year of publication and the author/translator era where known.
 * Subject headings describe what a book is about, never when its prose was written.
 */
export function effectiveYear(opts) {
  if (!opts || typeof opts !== 'object') return null;
  const bookYr = parseYear(opts.year);
  const explicitAuthorYr = parseYear(opts.authorYear);
  const authorName = cleanPersonName(opts.author);
  const translatorName = cleanPersonName(opts.translator);

  let translatorYr = null;
  if (opts.translator) {
    translatorYr = yearFromLifeDates(opts.translator) ?? CLASSIC_TRANSLATORS.get(translatorName) ?? null;
  }

  let authorYr = explicitAuthorYr;
  if (authorYr == null && opts.author) {
    authorYr = yearFromLifeDates(opts.author) ?? CLASSIC_AUTHORS.get(authorName) ?? null;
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

/** Extracts lightweight domain hints from a book's title and subjects (used only to break ties). */
export function bookDomains(opts) {
  const out = new Set();
  if (!opts || typeof opts !== 'object') return out;
  const hay = [opts.title || '', ...(Array.isArray(opts.subjects) ? opts.subjects : [])].join(' ');
  if (!hay.trim()) return out;
  if (/\b(?:whal(?:e|es|ing|er)|sea stories|maritime|nautical|ship captains?|whaling ships?|sail(?:ing|ors?)|pirates?|voyages?|moby[- ]dick|treasure island|twenty thousand leagues|billy budd)\b/i.test(hay)) {
    out.add('nautical');
  }
  if (/\b(?:medicine|medical|physician|anatomy|surgery|surgical|pathology|diseases?)\b/i.test(hay)) {
    out.add('medical');
  }
  if (/\b(?:military|warfare|battles?|campaigns?|army|armies|regiments?|soldiers?|naval|sieges?)\b/i.test(hay)) {
    out.add('military');
  }
  if (/\b(?:law|legal|courts?|jurisprudence|statutes?|trials?|litigation)\b/i.test(hay)) {
    out.add('legal');
  }
  return out;
}

/** Definition patterns corresponding to each book domain, used solely as a tie-breaker in matchSense. */
export const DOMAIN_SENSE_RE = {
  nautical: /\(nautical\)|\b(?:ship|vessel|boat|sail|rigging|mast|spar|anchor|helm|rudder|nautical)\b/i,
  medical: /\((?:medicine|anatomy|pathology|physiology)\)|\b(?:disease|physician|medical|medicine|anatomy|bodily|organ|illness|symptom)\b/i,
  military: /\(military\)|\b(?:military|army|warfare|regiment|battle|troops|soldiers?|fortification|weapon)\b/i,
  legal: /\(law\)|\b(?:legal|law|court|statute|litigation|plaintiff|defendant|jurisdiction|magistrate)\b/i,
};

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

const SWEAR_WORDS = new Set(['oath', 'curse', 'expletive', 'swearing']);
// Adjectives that indicate swearing only when directly modifying the target word ("a dreadful oath", "a low curse").
const SWEAR_MOD_RE = /(?:^|[\s,(—–-])(?:dreadful|fearful|terrible|horrible|frightful|round|hearty|mighty|fierce|loud|rough|coarse|foul|vile|wicked|profane|blasphemous|impious|angry|sharp|sudden|low|deep|hoarse|savage|bitter|ugly|nasty|unprintable|choice|salty|ripe|muttered|stifled|suppressed|strangled|explosive|ringing|thundering|tremendous|shocking|appalling|startling|emphatic|impatient|violent|wild|godless|heathen|drunken)\s*$/i;
const SWEAR_VERBS = /\b(?:utter(?:ed|ing|s)?|mutter(?:ed|ing|s)?|rap(?:ped|ping)?\s+out|let\s+(?:out|fly|loose|slip)|cried(?:\s+out)?|shout(?:ed|ing)?|roar(?:ed|ing)?|growl(?:ed|ing)?|bellow(?:ed|ing)?|snarl(?:ed|ing)?|hiss(?:ed|ing)?|spat|spit(?:ting)?|blurt(?:ed|ing)?|exclaim(?:ed|ing)?|thunder(?:ed|ing)?|bark(?:ed|ing)?|grunt(?:ed|ing)?|groan(?:ed|ing)?|gasp(?:ed|ing)?|yell(?:ed|ing)?|scream(?:ed|ing)?|vent(?:ed|ing)?|ejaculat(?:ed|ing)?|explod(?:ed|ing)?|burst\s+out|broke\s+out|heap(?:ed|ing)?|pour(?:ed|ing)?|flung|hurl(?:ed|ing)?|spake|swore)\b/i;
const SWEAR_PHRASES = /\b(?:volley|string|torrent|stream|shower|storm|burst|round|mouthful|broadside)\s+of\b|\bunder\s+(?:his|her|my|their|its|one's)\s+breath\b|\b(?:between|through)\s+(?:his|her|my|their)\s+(?:teeth|clenched\s+teeth)\b|\bin\s+(?:anger|rage|fury|wrath|frustration|pain|surprise|impatience)\b|\b(?:angrily|furiously|impatiently|aloud)\b/i;
const OATH_SOLEMN = /\b(?:solemn|sacred|holy|binding|official|coronation|hippocratic|allegiance|fealty|office|loyalty|court|judge|magistrate|jury|perjury|witness|testif(?:y|ied)|bible|scripture|altar|pledge|vow|priest|bishop|minister|pastor|chaplain|clergyman|cleric|monk|friar|vicar|parson|rector|deacon|cardinal|pope|church|chapel|cathedral|temple|throne|crown|repeated|recited|administered|sworn|without\s+an?)\b|\b(?:take|took|taken|taking|keep|kept|break|broke|broken|under|by\s+my|on\s+my|upon\s+my)\s+(?:an?\s+|his\s+|her\s+|my\s+|their\s+|the\s+)?$/i;
const CURSE_SPELL = /\b(?:laid|lay|cast|put|lifted|lift|break|broke|broken|under)\s+(?:a\s+|an\s+|the\s+|this\s+|that\s+)?(?:[a-z]+\s+){0,2}$|\b(?:is|was|were|are|be|been|became|proved|seemed)\s+(?:a|an|the)\s+(?:[a-z'-]+\s+){0,2}$|\b(?:ancestral|family|house|heirs|lineage|witch|sorcerer|spell|hex|blight|plague|supernatural|affliction)\b|\bupon\s+(?:the|his|her|this|that|them|us|him|me|all)\b/i;
const EXPLETIVE_GRAMMAR = /\b(?:grammar|grammatical|metrical|meter|metre|verse|syllable|syntactic|syntax|fill(?:ing|er)?|redundant|pleonastic|dummy|pronoun|clause)\b/i;

/** True when a sentence with "oath", "curse", "expletive", or "swearing" is about swearing/profanity. */
export function isSwearingContext(before, after, word, surfaceWord = word) {
  const self = String(word || '').toLowerCase();
  const surf = String(surfaceWord || word || '').toLowerCase();
  if (!SWEAR_WORDS.has(self)) return false;
  const sentBefore = String(before || '').split(/[.!?\n]/).pop() || '';
  const sentAfter = String(after || '').split(/[.!?\n]/)[0] || '';
  const clauseBefore = String(before || '').split(/[.!?;:\u2014\u2013\n]/).pop() || '';
  const afterTrim = sentAfter.trimStart();
  const ctx = `${sentBefore} ${sentAfter}`;
  if (!ctx.trim()) return false;
  if (self === 'oath' && (OATH_SOLEMN.test(ctx) || /^(?:of\s+(?:allegiance|fealty|office|loyalty|secrecy)|before\s+the\s+court|upon\s+the\s+bible|to\s+tell\s+the\s+truth|after\s+the\s+(?:priest|judge|clerk|magistrate|minister|bishop))\b/i.test(afterTrim))) {
    return false;
  }
  if (self === 'curse' && (CURSE_SPELL.test(sentBefore) || /^(?:of\b|to\s+(?:them|him|her|us|me|you|the|all|a|man|mankind|humanity|society|the\s+world)\b|upon\b|on\s+(?:the|his|her|this|that|them|us|him|me|all)\b)/i.test(afterTrim))) {
    return false;
  }
  if (self === 'expletive' && EXPLETIVE_GRAMMAR.test(ctx)) {
    return false;
  }
  if (self === 'swearing' && OATH_SOLEMN.test(ctx)) {
    return false;
  }
  const hasDirectMod = SWEAR_MOD_RE.test(clauseBefore);
  const withBare = /\bwith\s*$/i.test(clauseBefore);
  const withMod = /\bwith\s+(?:(?:a|an|one)\s+)?(?:[a-z'-]+\s+){0,1}[a-z'-]+\s*$/i.test(clauseBefore);
  if ((withMod && (self !== 'oath' || /\bwith\s+(?:a|an|one)\s+[a-z'-]+\s*$/i.test(clauseBefore) || surf === 'oaths')) || (withBare && (surf === 'curses' || surf === 'oaths' || surf === 'expletives'))) return true;
  if (hasDirectMod) return true;
  if (SWEAR_PHRASES.test(ctx)) return true;
  if (SWEAR_VERBS.test(sentBefore)) {
    // "swore" alone can be solemn ("swore an oath to defend"); require a swearing cue when verb is "swore" on "oath".
    if (self === 'oath' && /\bswore\b/i.test(sentBefore) && !hasDirectMod && !SWEAR_PHRASES.test(ctx)) {
      return false;
    }
    return true;
  }
  return false;
}

// Era-tiered anachronism rules: [maxYear, defRegex, allowIfContextRegex].
// A sense matching defRegex is demoted in books with `era <= maxYear` unless the sentence mentions allowIfContextRegex.
const ANACHRONISMS = [
  // Computing, internet, electronics (<= 1950)
  [1950, /\(computer science\)|\(electronics\)|\b(?:computer network|tcp\/ip|storage device|electronic circuit|electronic system|nonlinear electronic|software|microchip|internet|information on a computer)\b/i, /\b(?:computer|electronic|circuit|software|radio|signal|data)\b/i],
  // Modern drug slang/usage (<= 1950)
  [1950, /\b(?:marijuana|cannabis|cocaine|heroin|excessive use of drugs|intravenous injection|narcotic drug)\b/i, /\b(?:marijuana|cannabis|drug|drugs|opium|narcotic)\b/i],
  // Rockets, nuclear warheads, jet propulsion (<= 1945)
  [1945, /\b(?:nuclear explosives|warhead|ballistic|rocket carrying|propellers or jets)\b/i, /\b(?:rocket|nuclear|warhead|jet|missile)\b/i],
  // Radio, television, broadcast media, cinema microphones (<= 1925)
  [1925, /\b(?:radio or television|airwaves|motion picture|movie|photographic film|overhead microphone|film or television|radiotelephon\w*)\b/i, /\b(?:radio|television|film|movie|cinema|camera|photograph|microphone)\b/i],
  // Aviation, aircraft, parachutes (<= 1910)
  [1910, /\b(?:aircraft|airplane|airfoil|cockpit|parachute)\b/i, /\b(?:aircraft|airplane|aeroplane|aviation|parachute|cockpit|airship)\b/i],
  // American football, baseball (<= 1920)
  [1920, /\((?:baseball|american football)\)|\b(?:football team|baseball diamond|ballplayer|pitcher stands|touching all four bases|advancing the ball by running|pitched ball into fair territory|end of an inning|on base at the end|home plate|base hit|strikeout|outfielder|shortstop|fastball)\b/i, /\b(?:baseball|football|pitcher|inning|touchdown|quarterback|batter)\b/i],
  // Golf, lawn tennis / table tennis (<= 1900)
  [1900, /\b(?:golfer|golf shot|golf ball|golf or tennis|tennis or table tennis|tie in tennis|hitting a golf)\b/i, /\b(?:golf|golfer|tennis|racket|racquet|court)\b/i],
  // Motor vehicles / automobiles / motorboats (<= 1900)
  [1900, /\b(?:motor vehicles?|automobiles?|motorboat|police car|car in which policemen|car\b.*engine)\b/i, /\b(?:motor|automobile|garage|petrol|gasoline)\b/i],
  // Telephone (<= 1875)
  [1875, /\btelephone\b/i, /\btelephone\b/i],
  // Railcars / railway carriages (<= 1845)
  [1845, /\brailcar\b/i, /\b(?:rail|railway|railroad|train|locomotive|station|track)\b/i],
];

/** True when `def` describes an invention or modern domain that post-dates `era` and is not supported by the sentence. */
export function isAnachronisticSense(def, era, ctxText = '') {
  if (era == null || !def) return false;
  // Never demote a timeless nautical/ship sense when it mentions ships/vessels alongside aircraft as examples
  // (e.g. "the men and women who man a vehicle (ship, aircraft, etc.)" or "get on board of (trains, buses, ships, aircraft, etc.)").
  if (/\(nautical\)/i.test(def) || (/\b(?:ships?|vessels?|boats?|sails?)\b/i.test(def) && !/\b(?:airfoil|cockpit|parachute|airplane pilots|motorboat)\b/i.test(def))) {
    return false;
  }
  // Never demote a timeless written/dramatic sense merely because it also lists cinema/radio/television as modern media.
  if (/\b(?:in writing or drama|written or spoken)\b/i.test(def)) return false;
  // Strip parenthetical modern examples like "(as in a theater or on a train or airplane)" or "(usually an automobile)"
  // when the core definition before the parentheses is timeless.
  const core = def.replace(/\((?:as in|usually|e\.g\.,?|such as|including|trains, buses)[^)]*\)/gi, '').trim();
  const checkDef = core.length >= 16 ? core : def;
  for (const [maxYear, defRe, ctxRe] of ANACHRONISMS) {
    if (era <= maxYear && defRe.test(checkDef) && !ctxRe.test(ctxText)) return true;
  }
  return false;
}
