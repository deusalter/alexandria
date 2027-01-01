// Groups notes lying loose inside a project root folder into what they are
// (People, Places, Plot, History) without moving a file on disk.

export const LOOSE_GROUPS = ['people', 'places', 'plot', 'history'];
export const LOOSE_GROUP_LABELS = {
  people: 'People',
  places: 'Places',
  plot: 'Plot',
  history: 'History',
};
export const LOOSE_PREFIX = '__loose__:';

export function makeLooseKey(rootFolder, kind) {
  return `${LOOSE_PREFIX}${String(rootFolder || '').replace(/\/+$/, '')}:${kind}`;
}

export function parseLooseKey(key) {
  const s = String(key || '');
  if (!s.startsWith(LOOSE_PREFIX)) return null;
  const rest = s.slice(LOOSE_PREFIX.length);
  const idx = rest.lastIndexOf(':');
  if (idx < 0) return null;
  const root = rest.slice(0, idx);
  const kind = rest.slice(idx + 1);
  if (!LOOSE_GROUP_LABELS[kind]) return null;
  return { root, kind, label: LOOSE_GROUP_LABELS[kind] };
}

const json = (v, fallback) => {
  if (v && typeof v === 'object') return v;
  if (typeof v !== 'string' || !v) return fallback;
  try { return JSON.parse(v) ?? fallback; } catch { return fallback; }
};

const norm = (s) => String(s || '').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
const stripThe = (s) => norm(s).replace(/^the\s+/, '');

const FM_KIND_KEYS = ['type', 'kind', 'category', 'class', 'group', 'section'];
const TAG_PEOPLE = /^(?:.*\/)?(?:characters?|persons?|people|cast|npcs?|protagonists?|antagonists?|figures?|biography|bio|portraits?)$/i;
const TAG_PLACES = /^(?:.*\/)?(?:places?|locations?|settings?|world|worldbuilding|geography|cities|city|towns?|villages?|regions?|realms?|buildings?|ships?|islands?|maps?|landmarks?)$/i;
const TAG_PLOT = /^(?:.*\/)?(?:plot|outlines?|arcs?|endings?|openings?|acts?|beats?|scenes?|chapters?|synopsis|structure|story|twists?|climax|resolution|conflict|plans?|threads?)$/i;
const TAG_HISTORY = /^(?:.*\/)?(?:history|historical|timelines?|chronology|backstory|lore|eras?|epochs?|chronicles?|annals|events?|wars?|treaties|treaty|past)$/i;

const FM_PEOPLE_KEYS = new Set(['age', 'born', 'died', 'occupation', 'profession', 'role', 'archetype', 'eyes', 'hair', 'pronouns', 'motivation', 'flaw', 'portrait', 'species', 'nationality', 'family', 'relationships']);
const FM_PLACES_KEYS = new Set(['climate', 'population', 'region', 'country', 'coordinates', 'terrain', 'architecture', 'geography', 'map']);
const FM_PLOT_KEYS = new Set(['act', 'pov', 'scenes', 'beats', 'chapter', 'turning_point', 'climax', 'ending', 'outline', 'arc', 'stakes']);
const FM_HISTORY_KEYS = new Set(['year', 'years', 'era', 'century', 'date_range', 'period', 'before_story', 'timeline', 'chronology']);

const TITLE_PLOT = /\b(?:plot|outline|ending|endings|denouement|d[eé]nouement|climax|resolution|act\s+(?:i{1,3}|iv|v|\d+|one|two|three|four|five)|story\s+arc|character\s+arc|arc|synopsis|beat\s+sheet|beats|turning\s+point|inciting\s+incident|midpoint|subplots?|pacing|structure|chapter\s+plan|scene\s+list|opening\s+scene|final\s+scene|prologue|epilogue|twist|reveal|conflict|stakes|premise|logline|storyboard|story\s+beats)\b/i;
const TITLE_HISTORY_DOC = /\b(?:history|historical|timelines?|chronology|backstory|lore|annals|chronicle|eras?|epochs?|before\s+the\s+story|past\s+events)\b/i;
const TITLE_HISTORY_EVENT = /\b(?:centur(?:y|ies)|dynasty|reign|founding|treaty|rebellion|uprising|revolution|siege|plague|famine|flood|war\s+of|battle\s+of|fall\s+of|rise\s+of|the\s+\d{3,4}s)\b/i;
const TITLE_HISTORY_YEAR = /\b(?:1[0-9]{3}|[5-9]\d{2})\b/;
const TITLE_PLACES_DOC = /\b(?:world|worldbuilding|settings?|geography|map|atlas|locations?|places?)\b/i;
const TITLE_PLACES = /\b(?:harbou?r|ports?|porto|bay|cove|cape|islands?|isles?|archipelago|coast|shore|beach|cliffs?|sea|ocean|strait|straits|river|creek|brook|lake|pond|marsh|fen|moor|valley|vale|glen|gorge|canyon|mountains?|mount|peak|ridge|hills?|forest|woods?|grove|meadow|plains?|desert|steppe|cit(?:y|ies)|towns?|villages?|hamlet|parish|borough|quarter|district|ward|county|shire|province|kingdom|empire|realm|duchy|republic|country|territory|border|frontier|streets?|roads?|lanes?|avenue|alley|square|plaza|market|bridge|wharf|quay|pier|dock|mole|lighthouse|beacon|tower|keep|castle|citadel|fort|fortress|palace|manor|estate|house|hall|abbey|monastery|priory|convent|church|cathedral|chapel|temple|shrine|inn|tavern|pub|hotel|lodge|cottage|villa|farm|mill|mine|quarry|station|school|college|university|library|museum|theat(?:re|er)|prison|gaol|hospital|asylum|gardens?|park|cemetery|graveyard|catacombs)\b/i;
const TITLE_PEOPLE_WORD = /\b(?:characters?|cast|people|persons?|protagonists?|antagonists?|narrator|villain|hero|heroine|family\s+tree|lineage|bloodline)\b/i;
const HONORIFICS = new Set(['captain', 'capt', 'dr', 'doctor', 'mr', 'mrs', 'ms', 'miss', 'madam', 'lady', 'lord', 'sir', 'king', 'queen', 'prince', 'princess', 'duke', 'duchess', 'count', 'countess', 'baron', 'father', 'brother', 'sister', 'uncle', 'aunt', 'inspector', 'detective', 'professor', 'prof', 'colonel', 'major', 'sergeant', 'lieutenant', 'reverend', 'rev', 'old', 'young']);
function hasHonorificTitle(title) {
  const parts = String(title || '').trim().split(/\s+/);
  return parts.length >= 2 && HONORIFICS.has(parts[0].toLowerCase().replace(/\.$/, '')) && /^\p{Lu}/u.test(parts[1]);
}

const HEADING_PEOPLE = /\b(?:appearance|personality|motivation|wants|fears|secrets?|flaws?|voice|relationships|family|occupation|background|biography|traits|habits|mannerisms|age|born)\b/i;
const HEADING_PLACES = /\b(?:geography|climate|districts?|landmarks?|streets?|architecture|economy|atmosphere|population|layout|surroundings|map|location)\b/i;
const HEADING_PLOT = /\b(?:act\s+(?:i{1,3}|iv|v|\d+|one|two|three)|beats?|turning\s+point|climax|resolution|ending|opening|midpoint|chapter\s+\d+|scenes?|pacing|conflict|stakes|twist|outline)\b/i;
const HEADING_HISTORY = /\b(?:timeline|chronology|history|era|before\s+the\s+story|early\s+years|origins|founding|the\s+war|aftermath|century|annals)\b/i;

const PERSON_POSSESSIVE_RE = /\b(?:his|her|their)\s+(?:eyes|hands|voice|face|hair|father|mother|sister|brother)\b/i;
const PERSON_SUBJECT_RE = /\b(?:he|she|they)\s+(?:is|was|has|had|keeps|wants|fears|hides|knows|refuses|believes|remembers|carries|wears|works|lives)\b/i;

const PROSE_PEOPLE = [
  /\b(?:aged?\s+\d{1,3}|\d{1,3}\s+years?\s+old|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty)(?:-\w+)?\s*(?:,|\s+years?\s+old))\b/i,
  /\b(?:daughter|son|sister|brother|wife|husband|widow|widower|mother|father|uncle|aunt|cousin|nephew|niece|heir|orphan)\s+of\b/i,
  /\b(?:born\s+in|grew\s+up\s+in|raised\s+in|lives\s+alone|keeps\s+a\s+secret|never\s+speaks|speaks\s+with|carries\s+a|wears\s+a)\b/i,
  PERSON_POSSESSIVE_RE,
  /\b(?:protagonist|antagonist|narrator|innkeeper|harbou?r\s+pilot|sailor|captain|merchant|clerk|apprentice|blacksmith|physician|surgeon|scholar|detective|inspector|constable|smuggler|fisherman|watchman|priest|vicar|magistrate|alchemist|assassin|thief|spy|soldier|mercenary|schoolmaster|governess|housekeeper|butler|servant|tailor|carpenter)\b/i,
  PERSON_SUBJECT_RE,
];
const PROSE_PLACES = [
  /\b(?:located\s+(?:in|on|at|near)|situated\s+(?:in|on|at|near)|lies\s+(?:on|at|in|between|above|below|along)|sits\s+(?:on|at|above|beside)|stands\s+(?:on|at|above|beside)|built\s+(?:on|in|into|along|above))\b/i,
  /\b(?:on\s+the\s+(?:north|south|east|west|northern|southern|eastern|western)\s+(?:coast|shore|edge|bank|side|border)|by\s+the\s+(?:river|sea|harbou?r|bay|lake|coast)|overlooks?\s+the|surrounded\s+by|borders?\s+the)\b/i,
  /\b(?:harbou?r\s+town|port\s+city|coastal\s+(?:town|village)|fishing\s+village|walled\s+(?:city|town)|market\s+town|narrow\s+(?:streets|lanes|alleys)|stone\s+walls|cobblestone|population\s+of|climate\s+is|weather\s+in)\b/i,
];
const PROSE_PLOT = [
  /\b(?:in\s+chapter\s+\d+|by\s+chapter\s+\d+|act\s+(?:one|two|three|i{1,3}|\d+)|final\s+scene|opening\s+scene|last\s+chapter|first\s+chapter|turning\s+point|inciting\s+incident|plot\s+point|climax|denouement|d[eé]nouement|resolution|foreshadow(?:s|ing|ed)?)\b/i,
  /\b(?:the\s+ending|ends?\s+with|opens?\s+with|begins?\s+when|must\s+(?:discover|decide|choose|find|reveal|confront)|learns?\s+that|discovers?\s+that|betrays?|the\s+reader\s+(?:learns|sees|realizes|realises)|in\s+the\s+end|before\s+the\s+end|twist\s+is|scene\s+where)\b/i,
];
const PROSE_HISTORY = [
  /\b(?:\d+\s+(?:years?|decades?|centuries|generations)\s+(?:ago|before|earlier|prior)|(?:ten|twenty|thirty|forty|fifty|hundred)\s+years?\s+(?:ago|before|earlier)|before\s+the\s+(?:story|book|novel)\s+begins?)\b/i,
  /\b(?:in\s+(?:1[0-9]{3}|[5-9]\d{2})\b|during\s+the\s+(?:war|siege|rebellion|famine|plague|flood|reign|occupation|treaty)|after\s+the\s+(?:war|siege|rebellion|flood|fire|collapse|fall)|signed\s+the\s+treaty|the\s+old\s+treaty|founded\s+in\s+\d{3,4}|collapse\s+of\s+the|reign\s+of|historical\s+background)\b/i,
];

function looksLikePersonName(title) {
  const clean = String(title || '').replace(/^\d{4}-\d{2}-\d{2}[\s\-_—–·:]+/, '').trim();
  if (!clean || clean.length > 42 || /[\d/:?!]/.test(clean)) return false;
  const words = clean.split(/\s+/);
  if (words.length < 1 || words.length > 3) return false;
  if (/^(?:the|a|an|my|our|new|old|note|notes|draft|ideas?|list|index|readme|todo|misc|other|general|research|sources?|references?|reading|links?|quotes?|excerpt|summary|overview|questions?|rules?|templates?)$/i.test(words[0])) return false;
  return words.every((w) => /^\p{Lu}[\p{L}'’.-]*$/u.test(w) || /^(?:de|da|di|du|van|von|la|le|el|al|of|the)$/i.test(w));
}

function fmValues(fm) {
  const out = [];
  for (const [k, v] of Object.entries(fm || {})) {
    if (!FM_KIND_KEYS.includes(k.toLowerCase())) continue;
    for (const item of [v].flat(3)) {
      if (typeof item === 'string' && item.trim()) out.push(item.trim());
    }
  }
  return out;
}

function matchTagOrKind(s) {
  if (TAG_PEOPLE.test(s)) return 'people';
  if (TAG_PLACES.test(s)) return 'places';
  if (TAG_PLOT.test(s)) return 'plot';
  if (TAG_HISTORY.test(s)) return 'history';
  return null;
}

/**
 * Returns 'people' | 'places' | 'plot' | 'history' | null for a loose project note.
 * Never invents a category when the note gives no clear signal.
 */
export function classifyLooseNote(note, context = {}) {
  if (!note) return null;
  if (note.looseKind && LOOSE_GROUP_LABELS[note.looseKind]) return note.looseKind;

  const title = String(note.title || '').trim();
  const opening = String(note.opening || '').trim();
  const fm = json(note.frontmatter ?? note.frontmatter_json, {});
  const tags = json(note.tags ?? note.tags_json, []);
  const headingsRaw = json(note.headings ?? note.headings_json, []);
  const headings = Array.isArray(headingsRaw)
    ? headingsRaw.map((x) => (typeof x === 'string' ? x : x?.text || x?.title || '')).filter(Boolean).join(' ')
    : '';
  const aliases = json(note.aliases ?? note.aliases_json, []);

  // 1. Explicit frontmatter type/kind/category/class
  for (const val of fmValues(fm)) {
    const hit = matchTagOrKind(val);
    if (hit) return hit;
  }

  // 2. Explicit tags
  if (Array.isArray(tags)) {
    for (const rawTag of tags) {
      const hit = matchTagOrKind(String(rawTag || '').replace(/^#/, ''));
      if (hit) return hit;
    }
  }

  // 3. Manuscript cast match (characters & places found in or confirmed for the manuscript)
  const cast = context?.cast;
  if (cast) {
    const candidates = [title, ...(Array.isArray(aliases) ? aliases : [])].map(stripThe).filter(Boolean);
    if (cast.people?.size && candidates.some((c) => cast.people.has(c))) return 'people';
    if (cast.places?.size && candidates.some((c) => cast.places.has(c))) return 'places';
  }

  // 4. Weighted scoring across frontmatter keys, title, headings, and opening prose
  const score = { people: 0, places: 0, plot: 0, history: 0 };

  for (const k of Object.keys(fm || {})) {
    const lk = k.toLowerCase();
    if (FM_PEOPLE_KEYS.has(lk)) score.people += 2.5;
    if (FM_PLACES_KEYS.has(lk)) score.places += 2.5;
    if (FM_PLOT_KEYS.has(lk)) score.plot += 2.5;
    if (FM_HISTORY_KEYS.has(lk)) score.history += 2.5;
  }

  if (TITLE_PLOT.test(title)) score.plot += 5;
  if (TITLE_HISTORY_DOC.test(title)) score.history += 5;
  else if (TITLE_HISTORY_EVENT.test(title)) score.history += 4;
  else if (TITLE_HISTORY_YEAR.test(title)) score.history += 2.5;
  if (TITLE_PLACES_DOC.test(title)) score.places += 4.5;
  else if (TITLE_PLACES.test(title)) score.places += 3.5;
  if (TITLE_PEOPLE_WORD.test(title)) score.people += 5;
  if (hasHonorificTitle(title)) score.people += 4;

  if (headings) {
    if (HEADING_PEOPLE.test(headings)) score.people += 2;
    if (HEADING_PLACES.test(headings)) score.places += 2;
    if (HEADING_PLOT.test(headings)) score.plot += 2;
    if (HEADING_HISTORY.test(headings)) score.history += 2;
  }

  if (opening) {
    for (const re of PROSE_PEOPLE) if (re.test(opening)) score.people += 1.6;
    for (const re of PROSE_PLACES) if (re.test(opening)) score.places += 1.8;
    for (const re of PROSE_PLOT) if (re.test(opening)) score.plot += 1.8;
    for (const re of PROSE_HISTORY) if (re.test(opening)) score.history += 1.8;
  }

  // A bare personal-name title (e.g. "Clara Vane") gets a modest nudge toward People when
  // no other category claims the title and there is at least one character cue in the note.
  if (looksLikePersonName(title) && score.places < 3 && score.plot < 3 && score.history < 3 && score.people >= 1.5) {
    score.people += 1.5;
  }

  const ranked = LOOSE_GROUPS
    .map((kind) => ({ kind, val: score[kind] }))
    .sort((a, b) => b.val - a.val);

  if (ranked[0].val < 2.2) return null;
  if (ranked[0].val - ranked[1].val < 0.4) return null;
  return ranked[0].kind;
}
