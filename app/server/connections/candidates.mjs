// Multi-signal local candidate generator for Alexandria connections.
// Surfaces non-trivial cross-archive passage pairs cheaply and deterministically:
//   1. argument-parallel   — cross-work aphoristic/conceptual parallels with low shared surface words
//   2. semantic            — dense semantic embedding neighbors (conceptual + archive distributional + opt-in local model)
//   3. rare-phrase         — high-IDF non-proper imagery bigrams/skip-bigrams backed by conceptual coherence
//   4. quotation-allusion  — full-passage verbatim/near-verbatim echoes and substantive shared classical/literary allusions
//   5. question-answer     — a real question sentence matched by its own terms/concepts to an explanatory prose passage
//   6. character-drift     — a character's sentence-local tone shifting between distant chapters of a book or manuscript
//   7. memory-echo         — your own memory, note, correspondent letter, or manuscript draft close to a book passage

import {
  canonicalPairKey,
  countWords,
  createYieldBudget,
  extractContentTokens,
  extractVerbatimSpan,
  normalizeText,
  splitSentencesWithOffsets,
  stemWord,
  STOP_WORDS,
} from './text-utils.mjs';
import { sameName } from '../notes/same-name.mjs';
import { extractArchiveUnitsAsync, resolveArchiveRefText } from './units.mjs';
import { buildUnitEmbeddings, computeConceptProfile, CONCEPT_AXES, dotProduct } from './embeddings.mjs';
import {
  areTwoNotesDirectlyLinkedSync,
  getLinkedNoteBodyOffset,
  isLinkedNoteFolderRef,
  isLinkedNoteRef,
  isNotesAlreadyLinked,
  loadLinkedNoteUnits,
  loadSpecificLinkedNoteUnits,
  normalizeLinkedNoteRef,
} from './linked-notes.mjs';

export const UNJUDGED_LOCAL_MIN_SCORE = 0.72;

/**
 * Decide whether a candidate whose side(s) are excluded from agents is strong enough
 * to show locally as an unjudged lead on this computer (otherwise dropped, never sent).
 */
export function isStrongLocalCandidate(cand) {
  if (!cand || typeof cand !== 'object') return false;
  if (!cand.left?.quote || !cand.right?.quote) return false;
  const score = Number(cand.score);
  if (!Number.isFinite(score)) return false;
  if (score >= UNJUDGED_LOCAL_MIN_SCORE) return true;
  if (cand.signal === 'quotation-allusion' && cand.features?.kind === 'echo' && score >= 0.70) return true;
  if (Array.isArray(cand.signals) && cand.signals.length >= 2 && score >= 0.68) return true;
  return false;
}

export const SIGNAL_KINDS = [
  'argument-parallel',
  'semantic',
  'rare-phrase',
  'quotation-allusion',
  'question-answer',
  'character-drift',
  'memory-echo',
];

const PARADOX_AXIS_IDX = CONCEPT_AXES.findIndex((x) => x.id === 'paradox-inversion');
const EVOLUTION_AXIS_IDX = CONCEPT_AXES.findIndex((x) => x.id === 'evolution-descent');
const FREEDOM_AXIS_IDX = CONCEPT_AXES.findIndex((x) => x.id === 'freedom-conscience');
const DIST_SLICE_START = CONCEPT_AXES.length + 52; // 78 (after 26 concept + 52 sub-axis dims)
const DIST_SLICE_END = DIST_SLICE_START + 96; // 174 (corpus-trained distributional Random Indexing dims)

const BROAD_TOPICAL_AXES = new Set([
  'nature-wild',
  'voyage-sea',
  'love-desire',
  'guilt-judgement',
  'body-mortality',
  'art-poetry',
  'paradox-inversion',
]);

const EMPIRICAL_SCIENCE_RE = /\b(?:species|varieties|variety|hybrids?|steril(?:e|ity)|pollen|pistil|stamen|ovules?|corolla|umbel|florets?|genera|genus|strat(?:a|um)|fossil(?:s)?|geolog(?:y|ical)|denudation|erosion|batrachians?|frogs?|toads?|newts?|molluscs?|crustaceans?|quadrupeds?|insects?|larvae|pupae|ant|ants|nest|pigeons?|seedlings?|cross-fertilis\w+|fertilis\w+|natural selection|organic beings|rudimentary|embryo(?:logy)?|hereditary|heritable|domesticated|domestication|intercross(?:ed|ing)?|nectar|hive|bees?|beetle|neuter|deviation|reversion|breeders?|monstrosit\w+|malformation)\b/gi;
const EMPIRICAL_CHAPTER_RE = /\b(?:variation under|natural selection|hybridism|geological record|geographical distribution|mutual affinities|embryology|morphology|struggle for existence|laws of variation|difficulties on theory)\b/i;
const PHYSICAL_BROKEN_OBJECT_RE = /\b(?:(?:boat|ship|vessel|craft|whaleboat)['’]?s\s+broken|broken\s+(?:half|boat|keel|craft|ship|vessel|deck|oar|plank|mast|wood|timber|ice|glass|branch|bough|stone|line|rope|chain|hull|spar|raft|rigging))\b/gi;

// Argumentative / general-claim connectives & gnomic assertions (NO free length bonus!).
const ARGUMENT_MARKERS_RE = /\b(?:in vain|rather than|instead of|therefore|hence|thus|whereas|although|though|yet|nevertheless|nonetheless|for this reason|not so much|more easily|nothing but|only to|cannot be|ought to|must be|we cannot|men are|most men|a man is|what we|they who|those who|every one|all things|the truth is|no antidote|misfortune|vanity|folly|mistake|paradox|illusion)\b/gi;
const GNOMIC_PRESENT_RE = /\b(?:is not|are not|never|always|seldom|rarely|becom(?:e|es)|endur(?:e|es|ed)|outliv(?:e|es|ed)|outlast(?:s|ed)?|outrun(?:s)?|outworn|preserv(?:e|es)|destroy(?:s)?|conceal(?:s)?|reveal(?:s)?|believ(?:e|es)|forget(?:s)?|remember(?:s)?|deceiv(?:e|es)|we hope|i see|we see|serv(?:e|es|ing))\b/gi;
const NARRATIVE_PAST_RE = /\b(?:when i was|i walked|i went|we sailed|we went|they went|he went|passed a week|a week passed|years old|next morning|one day|at length|afterwards|yesterday|exclaimed|replied|answered|cried out|looked at|took his|put his|arrived at|set out|sat down|stood up|in the morning|at noon|at sunset|(?:i|we|s?he)\s+(?:listened|smoothed|walked|told|asked|felt|heard|saw|found|returned|arrived|departed|stayed|remained|waited|travelled|traveled|journeyed))\b/gi;

// Assertive / explanatory markers indicating a prose passage argues or diagnoses an answer.
const ANSWER_MARKERS_RE = /\b(?:because|therefore|hence|thus|the reason|for this reason|means that|signifies|consists in|is nothing but|depends on|arises from|explains|shows that|proves|rather|in truth|the answer|not .* but|indeed|in fact|since)\b/gi;

// Technical maritime / geographic compound terms that represent shared domain jargon rather than literary connections.
const TECHNICAL_JARGON_STEMS = new Set([
  'topsail', 'sail', 'gallant', 'studd', 'studding', 'royal', 'mast', 'mainmast', 'foremast', 'mizzen', 'yardarm',
  'larboard', 'starboard', 'bowsprit', 'jib', 'rigg', 'rigging', 'tackle', 'harpooneer', 'whaleboat', 'trywork',
  'latitude', 'longitude', 'meridian', 'equator', 'hemisphere', 'archipelago', 'strait', 'cape', 'peninsula',
]);

// Curated literary, classical, philosophical, mythological, and biblical allusions.
const ALLUSION_FIGURES = new Set([
  'prometheus', 'promethean', 'socrates', 'plato', 'platonic', 'aristotle', 'homer', 'homeric',
  'ulysses', 'odysseus', 'achilles', 'orpheus', 'eurydice', 'daedalus', 'icarus', 'lethe', 'styx',
  'charon', 'cerberus', 'minotaur', 'labyrinth', 'sirens', 'syrens', 'sphinx', 'pyramids', 'pyramid',
  'babylon', 'carthage', 'troy', 'delphi', 'theuth', 'thamus', 'methuselah', 'leviathan', 'behemoth',
  'job', 'jonah', 'lazarus', 'babel', 'eden', 'cain', 'abel', 'noah', 'solomon', 'ecclesiastes',
  'dante', 'virgil', 'beatrice', 'milton', 'shakespeare', 'hamlet', 'faust', 'montaigne', 'bacon',
  'browne', 'melville', 'thoreau', 'emerson', 'darwin', 'coleridge', 'keats', 'shelley', 'whitman',
  'epicurus', 'stoic', 'stoics', 'pythagoras', 'heraclitus', 'diogenes', 'plutarch', 'seneca',
  'cicero', 'lucretius', 'ovid', 'hesiod', 'galileo', 'newton', 'linnaeus', 'galvani', 'paracelsus',
  'kant', 'hegel', 'fichte', 'schelling', 'spinoza', 'descartes', 'locke', 'hume', 'voltaire', 'rousseau', 'goethe',
]);

// Character trait/stance dimensions for detecting character drift across chapters.
const TRAIT_DIMENSIONS = [
  {
    id: 'ardor-ambition',
    label: 'ardor and ambition',
    terms: ['ardour', 'ardor', 'ambition', 'ambitious', 'enthusiasm', 'zeal', 'eager', 'passion', 'passionate', 'glory', 'triumph', 'aspiration', 'enterprise', 'bold', 'daring', 'genius', 'discover', 'discovery', 'fame', 'sublime', 'wonder'],
  },
  {
    id: 'remorse-horror',
    label: 'remorse and horror',
    terms: ['remorse', 'horror', 'horrible', 'dread', 'loathing', 'disgust', 'anguish', 'agony', 'despair', 'wretched', 'misery', 'miserable', 'guilt', 'guilty', 'regret', 'curse', 'cursed', 'torment', 'bitter', 'repent', 'shame'],
  },
  {
    id: 'eloquence-idealism',
    label: 'eloquence and idealism',
    terms: ['eloquence', 'eloquent', 'noble', 'virtue', 'virtuous', 'benevolent', 'benevolence', 'ideal', 'ideals', 'hope', 'hopeful', 'justice', 'truth', 'pure', 'purity', 'generous', 'sympathy', 'gentleness', 'kindness', 'grace'],
  },
  {
    id: 'hollowness-ruthlessness',
    label: 'hollowness and ruthlessness',
    terms: ['hollow', 'cruel', 'cruelty', 'savage', 'brutal', 'exterminate', 'revenge', 'vengeance', 'hatred', 'hate', 'malice', 'malignant', 'fiend', 'demon', 'daemon', 'corrupt', 'corruption', 'madness', 'mad', 'tyrant', 'ruthless', 'merciless'],
  },
  {
    id: 'command-certainty',
    label: 'command and certainty',
    terms: ['command', 'commanded', 'resolve', 'resolved', 'determined', 'firm', 'authority', 'master', 'mastery', 'proud', 'pride', 'confident', 'certain', 'defiant', 'iron', 'unyielding', 'imperious', 'dominion', 'control'],
  },
  {
    id: 'brokenness-doubt',
    label: 'brokenness and doubt',
    terms: ['broken', 'weak', 'feeble', 'exhausted', 'helpless', 'trembled', 'trembling', 'hesitated', 'doubt', 'uncertain', 'frightened', 'fear', 'terror', 'passive', 'resigned', 'weary', 'shattered', 'faint', 'collapse', 'wreck'],
  },
  {
    id: 'kinship-openness',
    label: 'kinship and openness',
    terms: ['friend', 'friendship', 'companion', 'affection', 'beloved', 'dear', 'trust', 'trusted', 'warm', 'warmth', 'embrace', 'tender', 'tenderness', 'family', 'home', 'peace', 'tranquil', 'cheerful', 'smile', 'laughter'],
  },
  {
    id: 'isolation-secrecy',
    label: 'isolation and secrecy',
    terms: ['solitude', 'solitary', 'alone', 'lonely', 'secret', 'secrecy', 'conceal', 'concealed', 'silent', 'silence', 'shunned', 'avoided', 'outcast', 'exile', 'estranged', 'gloom', 'gloomy', 'moody', 'withdrawn', 'hermit', 'banished'],
  },
];

const TRAIT_STEM_MAP = new Map();
for (let ti = 0; ti < TRAIT_DIMENSIONS.length; ti++) {
  for (const term of TRAIT_DIMENSIONS[ti].terms) {
    const st = stemWord(term);
    if (!TRAIT_STEM_MAP.has(st)) TRAIT_STEM_MAP.set(st, []);
    TRAIT_STEM_MAP.get(st).push(ti);
  }
}

const NON_CHARACTER_CAPS = new Set([
  'This', 'That', 'These', 'Those', 'There', 'Here', 'When', 'Where', 'While', 'What', 'Which',
  'Then', 'Thus', 'Some', 'Many', 'Most', 'Each', 'Every', 'Such', 'Only', 'Even', 'Still',
  'After', 'Before', 'During', 'Since', 'Until', 'Upon', 'Into', 'From', 'With', 'Without', 'Within',
  'Under', 'Over', 'Between', 'Through', 'Though', 'Although', 'Because', 'However', 'Therefore',
  'Indeed', 'Perhaps', 'Surely', 'Truly', 'Alas', 'Behold', 'Come', 'Look', 'Well', 'Your', 'Their', 'Three',
  'First', 'Second', 'Third', 'Chapter', 'Canto', 'Book', 'Part', 'Letter', 'Section', 'Note', 'Lord',
  'Heaven', 'Hell', 'Earth', 'Nature', 'Time', 'Death', 'Life', 'Truth', 'Love', 'King', 'Queen',
  'Miss', 'Doctor', 'Captain', 'Professor', 'Saint', 'Father', 'Mother', 'Brother', 'Sister',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'January', 'February', 'March', 'April', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'England', 'English', 'France', 'French', 'London', 'Paris', 'Rome', 'Roman', 'Greece', 'Greek', 'Europe',
  'America', 'American', 'Africa', 'African', 'India', 'Indian', 'Geneva', 'Scotland', 'Ireland', 'Italy',
  'Italian', 'Germany', 'German', 'Spain', 'Spanish', 'Egypt', 'Egyptian', 'Congo', 'Thames', 'Atlantic',
  'Pacific', 'Nantucket', 'Concord', 'Walden', 'Massachusetts', 'North', 'South', 'East', 'West',
  'California', 'Virginia', 'Boston', 'Baltimore', 'Charleston', 'Orleans', 'Mannahatta', 'Manhattan',
  'Brooklyn', 'Texas', 'Ohio', 'Missouri', 'Mississippi', 'Hudson', 'Canada', 'Mexico', 'Russia', 'China',
  'Japan', 'Peru', 'Brazil', 'Greenland', 'Iceland', 'Alps', 'Rhine', 'Danube', 'Nile', 'Jordan', 'Tiber',
  'Tierra', 'Fuego', 'Horn', 'Good', 'Hope', 'Christian', 'Bible', 'Scripture', 'Latin', 'Hebrew',
  'Pequod', 'Whale', 'White', 'Great', 'Leviathan', 'Behemoth', 'Cook', 'Voyages', 'History', 'Science',
  'Poetry', 'Philosophy', 'Soul', 'Body', 'Spirit', 'Pond', 'Dick', 'They', 'Them', 'Their',
]);

function clamp(v, lo, hi) {
  return v <= lo ? lo : v >= hi ? hi : v;
}

/**
 * Position-independent, content-aware pair key (`ref@contentHash`) so:
 *  - dismissing one paragraph of a chapter does not block other paragraphs or a rewrite, AND
 *  - inserting a new paragraph above a dismissed paragraph keeps the dismissed pair excluded!
 */
export function unitPairKey(uA, uB) {
  const kA = `${uA.ref}@${uA.contentHash || ''}`;
  const kB = `${uB.ref}@${uB.contentHash || ''}`;
  return canonicalPairKey(kA, kB);
}

function isExcludedPair(excludeSet, cand) {
  if (!excludeSet || excludeSet.size === 0) return false;
  if (excludeSet.has(cand.key)) return true;
  // Also allow ref-level exclusion keys (without @hash) ONLY for immutable single-block book refs.
  const bothImmutable =
    (cand.left.type === 'block' || cand.left.type === 'footnote') &&
    (cand.right.type === 'block' || cand.right.type === 'footnote');
  if (bothImmutable && excludeSet.has(canonicalPairKey(cand.left.ref, cand.right.ref))) {
    return true;
  }
  return false;
}

function fastJaccard(setA, setB) {
  const small = setA.size <= setB.size ? setA : setB;
  const big = setA.size <= setB.size ? setB : setA;
  if (small.size === 0) return 0;
  let inter = 0;
  for (const s of small) {
    if (big.has(s)) inter++;
  }
  return inter / (setA.size + setB.size - inter);
}

function sharedRareStems(setA, setB, idfMap) {
  const small = setA.size <= setB.size ? setA : setB;
  const big = setA.size <= setB.size ? setB : setA;
  const shared = [];
  for (const s of small) {
    if (big.has(s)) shared.push([s, idfMap.get(s) || 1]);
  }
  shared.sort((a, b) => b[1] - a[1]);
  return shared;
}

/**
 * Honest argumentative / gnomic prose density (0 for pure narrative travelogue or plot summary).
 */
function argumentDensity(text, wc) {
  if (wc < 18) return 0;
  const s = String(text || '');
  const argHits = (s.match(ARGUMENT_MARKERS_RE) || []).length;
  const gnomicHits = (s.match(GNOMIC_PRESENT_RE) || []).length;
  if (argHits === 0 && gnomicHits === 0) return 0;

  const narrHits = (s.match(NARRATIVE_PAST_RE) || []).length;
  const clausePunct = (s.match(/[;:—–]/g) || []).length;

  const markerScore = Math.min(1, argHits / 2.2) * 0.64 + Math.min(1, gnomicHits / 2.5) * 0.28 + Math.min(1, clausePunct / 2.5) * 0.08;
  // Crisp length factor (multiplier, never an additive free score)
  const lenFactor = wc >= 24 && wc <= 240 ? 1.0 : wc <= 360 ? 0.85 : 0.65;
  // Penalize past-tense narrative anecdotes heavily
  const narrPenalty = narrHits > argHits + gnomicHits ? 0.25 : narrHits > 0 ? Math.max(0.45, 1 - narrHits * 0.2) : 1.0;

  return clamp(markerScore * lenFactor * narrPenalty, 0, 1);
}

function answerDensity(text, wc, argD, form) {
  if (wc < 18 || form === 'verse') return 0;
  const s = String(text || '');
  const matches = s.match(ANSWER_MARKERS_RE);
  const mCount = matches ? matches.length : 0;
  if (mCount === 0 && argD < 0.35) return 0;
  const qCount = (s.match(/\?/g) || []).length;
  if (qCount >= 2 && mCount < 2) return 0.1;
  // Penalize dramatic narrative/exclamatory dialogue ("Come on, my enemy!", "I pursued...")
  const exclCount = (s.match(/!/g) || []).length;
  const narrHits = (s.match(NARRATIVE_PAST_RE) || []).length;
  const firstPersonPast = (s.match(/\b(?:i|s?he|we)\s+(?:was|were|had|went|came|saw|heard|felt|knew|told|asked|replied|pursued|followed|escaped|fled|cried|exclaimed|seized|caught|sailed|walked|ran)\b/gi) || []).length;
  if (exclCount >= 2 || (narrHits >= 2 && argD < 0.45) || firstPersonPast >= 3) return 0;
  const dramaPenalty = exclCount === 1 || firstPersonPast === 2 ? 0.65 : 1.0;
  const mScore = Math.min(1, mCount / 2.0);
  return clamp((mScore * 0.65 + argD * 0.35) * dramaPenalty, 0, 1);
}

/**
 * Cosine similarity strictly over the corpus-trained distributional Random Indexing slice
 * (`dims 78..173`) so broad single-axis concept hits do not double-count inside semantic similarity.
 */
function distributionalCosine(embA, embB) {
  const end = Math.min(DIST_SLICE_END, embA.length, embB.length);
  if (end <= DIST_SLICE_START) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let d = DIST_SLICE_START; d < end; d++) {
    const a = embA[d];
    const b = embB[d];
    dot += a * b;
    na += a * a;
    nb += b * b;
  }
  const denom = Math.sqrt(na * nb);
  return denom > 1e-8 ? dot / denom : 0;
}

/**
 * Damp misleading cross-domain overlap where one side is empirical natural history / taxonomy /
 * botany / geology (pollen, breeding deviations, rock erosion, slave-making ants, oceanic frogs)
 * and the other side is non-scientific literary or moral prose using figurative nature/sea terms.
 */
function hasEmpiricalScienceMetaphorMismatch(uA, cpA, uB, cpB) {
  // Never block a person's own questions, notes, memories, or drafts from matching scientific books!
  if (uA.provenance === 'human' || uB.provenance === 'human') return false;

  const sciProfile = (u, cp) => {
    const hits = (u.text.match(EMPIRICAL_SCIENCE_RE) || []).length;
    const chSci = EMPIRICAL_CHAPTER_RE.test(String(u.chapterTitle || ''));
    const chSciDetail = chSci && /\b(?:seeds?|eggs?|dispersal|migration|geographical|islands?|oceanic|plants?|birds?|quails?|fishes?|mammals?|flora|fauna)\b/i.test(u.text);
    const evo = EVOLUTION_AXIS_IDX >= 0 ? cp.conceptUnit[EVOLUTION_AXIS_IDX] : 0;
    return {
      hits,
      evo,
      chSci,
      isEmpirical: hits >= 3 || (hits >= 2 && (evo >= 0.28 || chSci)) || (chSci && hits >= 1) || chSciDetail || evo >= 0.5,
    };
  };
  const sA = sciProfile(uA, cpA);
  const sB = sciProfile(uB, cpB);
  if (sA.isEmpirical === sB.isEmpirical) return false;

  const nonSci = sA.isEmpirical ? sB : sA;
  // Allow only if the other passage ALSO genuinely engages empirical/scientific inquiry
  if (nonSci.hits >= 3 || nonSci.chSci) return false;

  // Always block zoological slave-making ants <-> political freedom/slavery
  const freeShared = FREEDOM_AXIS_IDX >= 0 && cpA.conceptUnit[FREEDOM_AXIS_IDX] * cpB.conceptUnit[FREEDOM_AXIS_IDX] >= 0.05;
  if (freeShared) return true;

  // Block empirical natural-history descriptions (pollen, frogs, breeding deviations, strata)
  // colliding with literary/philosophical passages unless BOTH strongly share extinction/oblivion
  const shared = topSharedAxes(cpA, cpB);
  const strongOblivionBridge = shared.some((ax) => ax.id === 'outlasting-oblivion' && ax.prod >= 0.36);
  return !strongOblivionBridge;
}

function topSharedAxes(cpA, cpB) {
  const shared = [];
  for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
    const prod = cpA.conceptUnit[ai] * cpB.conceptUnit[ai];
    if (prod >= 0.06) {
      shared.push({ axisIdx: ai, id: CONCEPT_AXES[ai].id, label: CONCEPT_AXES[ai].label, prod });
    }
  }
  shared.sort((a, b) => b.prod - a.prod);
  return shared;
}

function makeEndpoint(unit, focusTerms = [], preferredSpan = null) {
  const span = preferredSpan && unit.text.slice(preferredSpan.start, preferredSpan.end) === preferredSpan.quote
    ? preferredSpan
    : extractVerbatimSpan(unit.text, focusTerms, { minWords: 4, maxWords: 40 });
  return {
    unitId: unit.unitId,
    contentHash: unit.contentHash,
    ref: unit.ref,
    type: unit.type,
    provenance: unit.provenance,
    workId: unit.workId,
    textId: unit.textId || null,
    workTitle: unit.workTitle,
    author: unit.author,
    year: unit.year ?? null,
    chapterTitle: unit.chapterTitle,
    ...(unit.folder !== undefined ? { folder: unit.folder } : {}),
    ...(unit.notePath ? { notePath: unit.notePath } : {}),
    text: unit.text,
    quote: span.quote,
    start: (unit.charOffset || 0) + span.start,
    end: (unit.charOffset || 0) + span.end,
  };
}

function canPairAcrossWorks(uA, uB, linkedNotePairs = null) {
  if (uA.unitId === uB.unitId || uA.ref === uB.ref) return false;
  if (uA.workId === uB.workId) return false;
  if (uA.type === 'annotation' && (uA.targetRef === uB.ref || uA.sourceWorkId === uB.workId)) return false;
  if (uB.type === 'annotation' && (uB.targetRef === uA.ref || uB.sourceWorkId === uA.workId)) return false;
  if (
    linkedNotePairs &&
    linkedNotePairs.size > 0 &&
    uA.type === 'linked-note' &&
    uB.type === 'linked-note' &&
    isNotesAlreadyLinked(linkedNotePairs, uA.ref, uB.ref)
  ) {
    return false;
  }
  return true;
}

/**
 * Cap detector hits with independent budgets for sendable pairs and privacy-excluded pairs
 * so excluded notes or books never crowd out allowed ones inside a detector's top-K slice.
 */
function splitAndCapHits(hits, sendableCap, localCap, unitExcluded) {
  hits.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : 1));
  if (!unitExcluded) return hits.slice(0, sendableCap);
  const out = [];
  let sendCount = 0;
  let localCount = 0;
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    const isExcl = Boolean(unitExcluded[h.a] || unitExcluded[h.b]);
    if (isExcl) {
      if (localCount < localCap) {
        out.push(h);
        localCount++;
      }
    } else if (sendCount < sendableCap) {
      out.push(h);
      sendCount++;
    }
    if (sendCount >= sendableCap && localCount >= localCap) break;
  }
  return out;
}

function capPoolWithPrivacy(items, allowedCap, excludedCap, unitExcluded, aboutIndices, getIdx) {
  if (!unitExcluded) {
    if (!aboutIndices) return items.slice(0, allowedCap);
    const out = [];
    const picked = new Set();
    for (let i = 0; i < items.length; i++) {
      const idx = getIdx(items[i]);
      if (aboutIndices.has(idx) && !picked.has(idx)) {
        out.push(items[i]);
        picked.add(idx);
      }
    }
    for (let i = 0; i < items.length && out.length < allowedCap + (aboutIndices ? Math.min(40, aboutIndices.size) : 0); i++) {
      const idx = getIdx(items[i]);
      if (picked.has(idx)) continue;
      out.push(items[i]);
      picked.add(idx);
    }
    return out;
  }

  const out = [];
  const picked = new Set();
  if (aboutIndices) {
    for (let i = 0; i < items.length; i++) {
      const idx = getIdx(items[i]);
      if (aboutIndices.has(idx) && !picked.has(idx)) {
        out.push(items[i]);
        picked.add(idx);
      }
    }
  }
  let allowedCount = 0;
  let excludedCount = 0;
  for (let i = 0; i < items.length; i++) {
    const idx = getIdx(items[i]);
    if (picked.has(idx)) continue;
    if (unitExcluded[idx]) {
      if (excludedCount < excludedCap) {
        out.push(items[i]);
        picked.add(idx);
        excludedCount++;
      }
    } else if (allowedCount < allowedCap) {
      out.push(items[i]);
      picked.add(idx);
      allowedCount++;
    }
    if (allowedCount >= allowedCap && excludedCount >= excludedCap) break;
  }
  return out;
}

// ============================================================================
// Detector 1: Argumentative / Conceptual Parallels (low surface word overlap!)
// ============================================================================
async function detectArgumentParallels(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData, linkedNotePairs, maybeYield, unitExcluded, localCap } = ctx;
  const { conceptProfiles, embeddings, idfMap } = embData;
  const N = units.length;

  const PER_WORK_CAP = 20;
  const axisPostings = [];

  for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
    if (ai === PARADOX_AXIS_IDX) continue;
    const byWork = new Map();
    for (let i = 0; i < N; i++) {
      if ((i & 511) === 511) await maybeYield();
      if (argScores[i] < 0.34 || units[i].words > 360 || units[i].form === 'verse') continue;
      const cp = conceptProfiles[i];
      const val = cp.conceptUnit[ai];
      if (val < 0.36 || cp.matchedCounts[ai] < 2) continue;
      const paradoxBoost = PARADOX_AXIS_IDX >= 0 ? cp.conceptUnit[PARADOX_AXIS_IDX] * 0.2 : 0;
      const rank = val * (0.45 + argScores[i] * 0.55 + paradoxBoost) * Math.min(1.25, cp.conceptNorm * 0.75 + 0.4);
      let list = byWork.get(units[i].workId);
      if (!list) {
        list = [];
        byWork.set(units[i].workId, list);
      }
      list.push({ i, rank });
    }
    const merged = [];
    for (const list of byWork.values()) {
      list.sort((a, b) => b.rank - a.rank);
      for (let k = 0; k < Math.min(PER_WORK_CAP, list.length); k++) merged.push(list[k]);
    }
    merged.sort((a, b) => b.rank - a.rank);
    const capped = capPoolWithPrivacy(merged, 140, localCap > 0 ? 30 : 0, unitExcluded, aboutIndices, (x) => x.i);
    if (capped.length >= 2) axisPostings.push(capped);
  }

  const hits = [];
  const seen = new Set();
  let pairOps = 0;

  for (let pi = 0; pi < axisPostings.length; pi++) {
    const list = axisPostings[pi];
    for (let p = 0; p < list.length; p++) {
      const a = list[p].i;
      const uA = units[a];
      const cpA = conceptProfiles[a];
      for (let q = p + 1; q < list.length; q++) {
        if ((++pairOps & 127) === 127) await maybeYield();
        const b = list[q].i;
        if (aboutIndices && !aboutIndices.has(a) && !aboutIndices.has(b)) continue;
        if (unitExcluded && localCap === 0 && (unitExcluded[a] || unitExcluded[b])) continue;
        const uB = units[b];
        if (!canPairAcrossWorks(uA, uB, linkedNotePairs)) continue;
        if (uA.type === 'linked-note' && uB.type === 'linked-note' && uA.contentHash === uB.contentHash) continue;
        if (hasEmpiricalScienceMetaphorMismatch(uA, cpA, uB, conceptProfiles[b])) continue;

        const key = unitPairKey(uA, uB);
        if (seen.has(key)) continue;

        const cSim = dotProduct(cpA.conceptUnit, conceptProfiles[b].conceptUnit);
        if (cSim < 0.52) continue;

        const sharedAxes = topSharedAxes(cpA, conceptProfiles[b]);
        const nonBroadShared = sharedAxes.filter((ax) => !BROAD_TOPICAL_AXES.has(ax.id));
        const distSim = distributionalCosine(embeddings[a], embeddings[b]);
        const hasCorpusDist = N >= 80;
        const sharedStems = sharedRareStems(stemSets[a], stemSets[b], idfMap);
        const distinctiveSharedCount = sharedStems.filter((x) => x[1] >= 2.2).length;

        // Require either 2+ shared axes with at least one sharp/structural axis (allowing true
        // zero-shared-word parallels like urns <-> furniture), OR 1 sharp non-broad axis backed
        // by BOTH strong distributional context and shared distinctive terms.
        if (sharedAxes.length < 2) {
          const sharpSingle = nonBroadShared.length === 1 && nonBroadShared[0].prod >= 0.44
            && (!hasCorpusDist || (cSim >= 0.64 && distSim >= 0.3 && distinctiveSharedCount >= 2));
          if (!sharpSingle) continue;
        } else {
          if (nonBroadShared.length === 0) {
            if (hasCorpusDist ? distSim < 0.34 : cSim < 0.65) continue;
          } else if (hasCorpusDist && sharedAxes.length === 2 && distSim < 0.24 && distinctiveSharedCount < 2) {
            continue;
          }
        }

        const lex = fastJaccard(stemSets[a], stemSets[b]);
        const semSim = dotProduct(embeddings[a], embeddings[b]);
        const minArg = Math.min(argScores[a], argScores[b]);
        const avgArg = (argScores[a] + argScores[b]) * 0.5;
        if (minArg < (hasCorpusDist ? 0.36 : 0.32) || uA.words < 20 || uB.words < 20) continue;

        // Calibrated score so argument-parallel does not crowd out higher-precision rare imagery / allusions
        const distPart = hasCorpusDist ? Math.max(0, distSim) * 0.32 : semSim * 0.32;
        const base = cSim * 0.42 + distPart + semSim * 0.26;
        const argFactor = 0.66 + avgArg * 0.34;
        const axisBonus = Math.min(0.08, Math.max(0, sharedAxes.length - 1) * 0.04);
        const lexAdj = lex < 0.08 ? 0.02 : lex > 0.24 ? -0.06 : 0;
        const score = clamp(base * argFactor * 0.88 + axisBonus + lexAdj, 0, 0.84);
        if (score < 0.44) continue;

        seen.add(key);
        hits.push({ key, a, b, score, cSim, semSim, distSim, lex, avgArg, sharedAxes });
      }
    }
  }

  return splitAndCapHits(hits, 120, localCap, unitExcluded).map((h) => {
    const axisLabels = h.sharedAxes.slice(0, 3).map((x) => x.label);
    const focusTerms = h.sharedAxes.slice(0, 2).flatMap((x) => CONCEPT_AXES[x.axisIdx].terms.slice(0, 28));
    return {
      key: h.key,
      signal: 'argument-parallel',
      rawScore: h.score,
      score: h.score,
      lexicalOverlap: Math.round(h.lex * 1000) / 1000,
      semanticScore: Math.round(h.semSim * 1000) / 1000,
      whyLocal: `Shared conceptual axes (${axisLabels.join(', ')}) with low surface word overlap`,
      features: {
        sharedAxes: h.sharedAxes.slice(0, 4).map((x) => x.id),
        conceptCosine: Math.round(h.cSim * 1000) / 1000,
        argumentDensity: Math.round(h.avgArg * 1000) / 1000,
        sharedTerms: sharedRareStems(stemSets[h.a], stemSets[h.b], idfMap).slice(0, 4).map((x) => x[0]),
      },
      left: makeEndpoint(units[h.a], focusTerms),
      right: makeEndpoint(units[h.b], focusTerms),
    };
  });
}

// ============================================================================
// Detector 2: Dense Semantic Embedding Neighbors (bucketed top-dim index)
// ============================================================================
async function detectSemanticNeighbors(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData, linkedNotePairs, maybeYield, unitExcluded, localCap } = ctx;
  const { embeddings, conceptProfiles, idfMap, dim } = embData;
  const N = units.length;
  if (N < 2) return [];

  const hits = [];
  const seen = new Set();

  if (aboutIndices && aboutIndices.size > 0 && aboutIndices.size <= 160) {
    const aboutList = [...aboutIndices].sort((x, y) => {
      const exX = unitExcluded ? unitExcluded[x] : 0;
      const exY = unitExcluded ? unitExcluded[y] : 0;
      if (exX !== exY) return exX - exY;
      return (units[y].salience || 0) - (units[x].salience || 0) || argScores[y] - argScores[x];
    }).slice(0, 100);
    const sendPerAbout = aboutList.length <= 12 ? 25 : Math.max(4, Math.ceil(90 / aboutList.length));
    const localPerAbout = localCap > 0 ? (aboutList.length <= 12 ? 10 : 2) : 0;

    for (let aiPos = 0; aiPos < aboutList.length; aiPos++) {
      await maybeYield();
      const a = aboutList[aiPos];
      const aExcl = Boolean(unitExcluded && unitExcluded[a]);
      if (aExcl && localPerAbout === 0) continue;
      const embA = embeddings[a];
      const topSendable = [];
      const topLocal = [];
      for (let b = 0; b < N; b++) {
        if ((b & 255) === 255) await maybeYield();
        const isExcl = Boolean(aExcl || (unitExcluded && unitExcluded[b]));
        if (isExcl && localPerAbout === 0) continue;
        if (!canPairAcrossWorks(units[a], units[b], linkedNotePairs)) continue;
        if (units[a].type === 'linked-note' && units[b].type === 'linked-note' && units[a].contentHash === units[b].contentHash) continue;
        if (hasEmpiricalScienceMetaphorMismatch(units[a], conceptProfiles[a], units[b], conceptProfiles[b])) continue;
        const sim = dotProduct(embA, embeddings[b]);
        if (sim < 0.4) continue;
        if (isExcl) topLocal.push({ b, sim });
        else topSendable.push({ b, sim });
      }
      topSendable.sort((x, y) => y.sim - x.sim);
      topLocal.sort((x, y) => y.sim - x.sim);
      const chosen = [
        ...topSendable.slice(0, sendPerAbout),
        ...topLocal.slice(0, localPerAbout),
      ];
      for (const { b, sim } of chosen) {
        const key = unitPairKey(units[a], units[b]);
        if (seen.has(key)) continue;
        seen.add(key);
        const lex = fastJaccard(stemSets[a], stemSets[b]);
        const sharedAxes = topSharedAxes(conceptProfiles[a], conceptProfiles[b]);
        const score = clamp(sim * 0.8 + Math.min(0.08, sharedAxes.length * 0.03) - (lex > 0.35 ? 0.08 : 0), 0, 0.9);
        hits.push({ key, a, b, sim, lex, sharedAxes, score });
      }
    }
  } else {
    const buckets = new Map();
    const PER_WORK_BUCKET_CAP = 10;

    for (let i = 0; i < N; i++) {
      if ((i & 127) === 127) await maybeYield();
      if (units[i].words < 22 || units[i].words > 380) continue;
      const v = embeddings[i];
      const topDims = [];
      for (let d = 0; d < dim; d++) {
        const mag = Math.abs(v[d]);
        if (mag < 0.17) continue;
        if (topDims.length < 4) {
          topDims.push({ d, val: v[d], mag });
          if (topDims.length === 4) topDims.sort((x, y) => y.mag - x.mag);
        } else if (mag > topDims[3].mag) {
          topDims[3] = { d, val: v[d], mag };
          topDims.sort((x, y) => y.mag - x.mag);
        }
      }
      for (const td of topDims) {
        const bk = `${td.d}:${td.val >= 0 ? '+' : '-'}`;
        let byWork = buckets.get(bk);
        if (!byWork) {
          byWork = new Map();
          buckets.set(bk, byWork);
        }
        let list = byWork.get(units[i].workId);
        if (!list) {
          list = [];
          byWork.set(units[i].workId, list);
        }
        list.push({ i, mag: td.mag });
      }
    }

    let pairOps = 0;
    for (const byWork of buckets.values()) {
      await maybeYield();
      if (byWork.size < 2) continue;
      const pool = [];
      for (const list of byWork.values()) {
        list.sort((a, b) => b.mag - a.mag);
        for (let k = 0; k < Math.min(PER_WORK_BUCKET_CAP, list.length); k++) pool.push(list[k]);
      }
      pool.sort((a, b) => b.mag - a.mag);
      const capped = capPoolWithPrivacy(pool, 100, localCap > 0 ? 20 : 0, unitExcluded, aboutIndices, (x) => x.i);

      for (let p = 0; p < capped.length; p++) {
        const a = capped[p].i;
        for (let q = p + 1; q < capped.length; q++) {
          if ((++pairOps & 127) === 127) await maybeYield();
          const b = capped[q].i;
          if (aboutIndices && !aboutIndices.has(a) && !aboutIndices.has(b)) continue;
          if (unitExcluded && localCap === 0 && (unitExcluded[a] || unitExcluded[b])) continue;
          if (!canPairAcrossWorks(units[a], units[b], linkedNotePairs)) continue;
          if (units[a].type === 'linked-note' && units[b].type === 'linked-note' && units[a].contentHash === units[b].contentHash) continue;
          if (hasEmpiricalScienceMetaphorMismatch(units[a], conceptProfiles[a], units[b], conceptProfiles[b])) continue;
          const key = unitPairKey(units[a], units[b]);
          if (seen.has(key)) continue;

          const sim = dotProduct(embeddings[a], embeddings[b]);
          if (sim < 0.56) continue;

          const distSim = distributionalCosine(embeddings[a], embeddings[b]);
          const sharedAxes = topSharedAxes(conceptProfiles[a], conceptProfiles[b]);
          const nonBroadShared = sharedAxes.filter((ax) => !BROAD_TOPICAL_AXES.has(ax.id));
          const isHumanPair = units[a].provenance === 'human' || units[b].provenance === 'human';
          const sharedRare = sharedRareStems(stemSets[a], stemSets[b], idfMap);
          const distinctiveShared = sharedRare.filter((x) => x[1] >= 2.2).length;
          if (N >= 80 && embData.modelTag === 'builtin-v2') {
            if (!isHumanPair && Math.min(argScores[a], argScores[b]) < 0.3) continue;
            if (distSim < 0.4) continue;
            if (!isHumanPair && nonBroadShared.length === 0) continue;
            if (!isHumanPair && distinctiveShared < 2 && sharedAxes.length < 2) continue;
            if (sharedAxes.length <= 1 && distSim < 0.48) continue;
          }

          const lex = fastJaccard(stemSets[a], stemSets[b]);
          const distPart = N >= 80 && embData.modelTag === 'builtin-v2' ? Math.max(0, distSim) * 0.34 : sim * 0.34;
          const cap = (!isHumanPair && N >= 80 && embData.modelTag === 'builtin-v2') ? 0.72 : 0.85;
          const score = clamp((sim * 0.42 + distPart + (argScores[a] + argScores[b]) * 0.08 + (lex < 0.12 ? 0.02 : 0)) * (cap === 0.72 ? 0.86 : 1), 0, cap);
          if (score < 0.48) continue;

          seen.add(key);
          hits.push({ key, a, b, sim, lex, sharedAxes, score });
        }
      }
    }
  }

  return splitAndCapHits(hits, 100, localCap, unitExcluded).map((h) => {
    const shared = sharedRareStems(stemSets[h.a], stemSets[h.b], idfMap);
    const focus = shared.slice(0, 5).map((x) => x[0]);
    return {
      key: h.key,
      signal: 'semantic',
      rawScore: h.sim,
      score: h.score,
      lexicalOverlap: Math.round(h.lex * 1000) / 1000,
      semanticScore: Math.round(h.sim * 1000) / 1000,
      whyLocal: h.sharedAxes.length
        ? `Close in local embedding space (${h.sharedAxes.slice(0, 2).map((x) => x.label).join(', ')})`
        : 'Close in local embedding space',
      features: {
        sharedAxes: h.sharedAxes.slice(0, 3).map((x) => x.id),
        sharedTerms: focus,
        modelTag: embData.modelTag,
      },
      left: makeEndpoint(units[h.a], focus),
      right: makeEndpoint(units[h.b], focus),
    };
  });
}

// ============================================================================
// Detector 3: Rare-Phrase & Skip-Bigram Imagery Overlap (no proper-name or jargon spam!)
// ============================================================================
function extractMidSentenceCaps(text) {
  const caps = new Set();
  const re = /(?<![.!?]\s)(?<!^)\b([A-Z][a-z]{2,20})\b/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    caps.add(stemWord(m[1].toLowerCase()));
  }
  return caps;
}

async function detectRarePhrases(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData, linkedNotePairs, maybeYield, unitExcluded, localCap } = ctx;
  const { embeddings, conceptProfiles, idfMap } = embData;
  const N = units.length;
  if (N < 2) return [];

  const maxPossibleIdf = Math.log(1 + (N + 1) / 3);
  const minRareIdf = Math.min(2.4, Math.max(1.15, maxPossibleIdf * 0.62));

  // Track allowed and excluded postings separately so excluded notes can neither fill
  // a phrase's posting list nor push its frequency over the rarity cut for allowed passages.
  const phrasePostings = new Map();
  const phraseSurface = new Map();

  for (let i = 0; i < N; i++) {
    if ((i & 63) === 63) await maybeYield();
    const isExcl = Boolean(unitExcluded && unitExcluded[i]);
    if (isExcl && localCap === 0) continue;
    const u = units[i];
    // Skip sprawling multi-hundred-word geographic/natural catalogues in large books (false-positive magnets)
    if (N >= 80 && u.provenance === 'book' && u.words > 340 && (u.form === 'verse' || argScores[i] < 0.22)) continue;
    const stems = u.stems;
    const tokens = u.tokens;
    const midCaps = extractMidSentenceCaps(u.text);
    const seenInUnit = new Set();

    // Scan FULL passage (never truncate late rare phrases!)
    for (let k = 0; k < stems.length; k++) {
      const s1 = stems[k];
      if (TECHNICAL_JARGON_STEMS.has(s1) || (idfMap.get(s1) || 0) < minRareIdf) continue;
      for (let d = 1; d <= 2 && k + d < stems.length; d++) {
        const s2 = stems[k + d];
        if (s1 === s2 || TECHNICAL_JARGON_STEMS.has(s2) || (idfMap.get(s2) || 0) < minRareIdf) continue;
        // Skip proper-noun geographic/entity pairs like "Tierra Fuego", "Indian Ocean", "Cape Horn"
        if (midCaps.has(s1) && midCaps.has(s2)) continue;

        const pk = d === 1 ? `${s1}_${s2}` : (s1 < s2 ? `${s1}~${s2}` : `${s2}~${s1}`);
        if (seenInUnit.has(pk)) continue;
        seenInUnit.add(pk);

        let entry = phrasePostings.get(pk);
        if (!entry) {
          entry = {
            allowed: [],
            allowedWorks: new Set(),
            excluded: [],
            excludedWorks: new Set(),
          };
          phrasePostings.set(pk, entry);
          phraseSurface.set(pk, `${tokens[k]} ${d === 1 ? '' : '… '}${tokens[k + d]}`);
        }
        if (isExcl) {
          if (entry.excluded.length < 32) entry.excluded.push(i);
          entry.excludedWorks.add(u.workId);
        } else {
          if (entry.allowed.length < 32) entry.allowed.push(i);
          entry.allowedWorks.add(u.workId);
        }
      }
    }
  }

  const pairAcc = new Map();
  const addPhrasePair = (a, b, pk, rarity, s1, s2) => {
    if (aboutIndices && !aboutIndices.has(a) && !aboutIndices.has(b)) return;
    if (!canPairAcrossWorks(units[a], units[b], linkedNotePairs)) return;
    if (units[a].type === 'linked-note' && units[b].type === 'linked-note' && units[a].contentHash === units[b].contentHash) return;
    const key = unitPairKey(units[a], units[b]);
    let acc = pairAcc.get(key);
    if (!acc) {
      acc = { key, a, b, raritySum: 0, phrases: [], stems: new Set() };
      pairAcc.set(key, acc);
    }
    acc.raritySum += rarity;
    if (acc.phrases.length < 4) acc.phrases.push(phraseSurface.get(pk));
    acc.stems.add(s1);
    acc.stems.add(s2);
  };

  let phraseOps = 0;
  for (const [pk, entry] of phrasePostings) {
    if ((++phraseOps & 255) === 255) await maybeYield();
    const isAdjacent = pk.includes('_');
    const [s1, s2] = pk.split(/[_~]/);
    const idfSum = (idfMap.get(s1) || 2) + (idfMap.get(s2) || 2);
    const adjMult = isAdjacent ? 1.3 : 0.88;

    // 1) Sendable pairs evaluated strictly on allowed postings (invariant to excluded vault size)
    const aList = entry.allowed;
    const aWorks = entry.allowedWorks.size;
    if (aWorks >= 2 && aList.length <= 26 && aWorks <= 5) {
      const rarity = idfSum * adjMult / Math.log2(2 + aList.length);
      for (let p = 0; p < aList.length; p++) {
        for (let q = p + 1; q < aList.length; q++) {
          if ((++phraseOps & 255) === 255) await maybeYield();
          addPhrasePair(aList[p], aList[q], pk, rarity, s1, s2);
        }
      }
    }

    // 2) Excluded-involving localOnly pairs (only when localCap > 0)
    const eList = entry.excluded;
    if (localCap > 0 && eList.length > 0) {
      const totalLen = aList.length + eList.length;
      const totalWorks = aWorks + entry.excludedWorks.size;
      if (totalWorks >= 2 && totalLen <= 26 && totalWorks <= 5) {
        const rarity = idfSum * adjMult / Math.log2(2 + totalLen);
        for (let p = 0; p < eList.length; p++) {
          for (let q = p + 1; q < eList.length; q++) {
            if ((++phraseOps & 255) === 255) await maybeYield();
            addPhrasePair(eList[p], eList[q], pk, rarity, s1, s2);
          }
          for (let q = 0; q < aList.length; q++) {
            if ((++phraseOps & 255) === 255) await maybeYield();
            addPhrasePair(eList[p], aList[q], pk, rarity, s1, s2);
          }
        }
      }
    }
  }

  const minSingleRarity = Math.min(6.8, minRareIdf * 2.2);
  const hits = [];
  let accOps = 0;
  for (const acc of pairAcc.values()) {
    if ((++accOps & 255) === 255) await maybeYield();
    const sem = dotProduct(embeddings[acc.a], embeddings[acc.b]);
    const cSim = dotProduct(conceptProfiles[acc.a].conceptUnit, conceptProfiles[acc.b].conceptUnit);
    const distSim = distributionalCosine(embeddings[acc.a], embeddings[acc.b]);
    if (acc.phrases.length < 2 && (acc.raritySum < minSingleRarity || sem < 0.36)) continue;
    if (sem < 0.28) continue;
    if (N >= 80 && acc.phrases.length < 3 && distSim < 0.16 && cSim < 0.45) continue;
    // Require >= 3 distinct stems across matched rare phrases OR meaningful conceptual backing
    if (acc.stems.size < 3 && cSim < 0.42) continue;
    const normRarity = Math.min(1, acc.raritySum / Math.max(6, minRareIdf * 6.5));
    const score = clamp(0.14 + normRarity * 0.44 + sem * 0.32 + cSim * 0.1, 0, 0.9);
    if (score < 0.5) continue;
    hits.push({ ...acc, sem, score });
  }

  return splitAndCapHits(hits, 90, localCap, unitExcluded).map((h) => {
    const lex = fastJaccard(stemSets[h.a], stemSets[h.b]);
    const focus = [...h.stems];
    return {
      key: h.key,
      signal: 'rare-phrase',
      rawScore: h.raritySum,
      score: h.score,
      lexicalOverlap: Math.round(lex * 1000) / 1000,
      semanticScore: Math.round(h.sem * 1000) / 1000,
      whyLocal: `Shared rare imagery (${h.phrases.slice(0, 3).join('; ')})`,
      features: {
        phrases: h.phrases,
        raritySum: Math.round(h.raritySum * 100) / 100,
      },
      left: makeEndpoint(units[h.a], focus),
      right: makeEndpoint(units[h.b], focus),
    };
  });
}

// ============================================================================
// Detector 4: Quotation, Full-Passage Verbatim Echo & Substantive Allusion
// ============================================================================
async function detectQuotationAndAllusion(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData, linkedNotePairs, maybeYield, unitExcluded, localCap } = ctx;
  const { embeddings, conceptProfiles } = embData;
  const N = units.length;
  if (N < 2) return [];

  const hits = [];
  const seen = new Set();

  // 4A. 4-gram content-word shingles across the FULL passage (no 130-word cutoff!)
  const shinglePostings = new Map();
  for (let i = 0; i < N; i++) {
    if ((i & 63) === 63) await maybeYield();
    const isExcl = Boolean(unitExcluded && unitExcluded[i]);
    if (isExcl && localCap === 0) continue;
    const stems = units[i].stems;
    if (stems.length < 4) continue;
    const localSeen = new Set();
    for (let k = 0; k <= stems.length - 4; k++) {
      const s0 = stems[k], s1 = stems[k + 1], s2 = stems[k + 2], s3 = stems[k + 3];
      // Require 4 distinct stems (avoid repetitive phrases like "top sail top gallant") and avoid nautical jargon lists
      if (s0 === s1 || s0 === s2 || s0 === s3 || s1 === s2 || s1 === s3 || s2 === s3) continue;
      let jargon = 0;
      if (TECHNICAL_JARGON_STEMS.has(s0)) jargon++;
      if (TECHNICAL_JARGON_STEMS.has(s1)) jargon++;
      if (TECHNICAL_JARGON_STEMS.has(s2)) jargon++;
      if (TECHNICAL_JARGON_STEMS.has(s3)) jargon++;
      if (jargon >= 2) continue;
      const sh = `${s0} ${s1} ${s2} ${s3}`;
      if (localSeen.has(sh)) continue;
      localSeen.add(sh);
      let entry = shinglePostings.get(sh);
      if (!entry) {
        entry = { allowed: [], excluded: [] };
        shinglePostings.set(sh, entry);
      }
      if (isExcl) {
        if (entry.excluded.length < 12) entry.excluded.push(i);
      } else if (entry.allowed.length < 12) {
        entry.allowed.push(i);
      }
    }
  }

  const addEchoPair = (a, b, sh) => {
    if (aboutIndices && !aboutIndices.has(a) && !aboutIndices.has(b)) return;
    if (!canPairAcrossWorks(units[a], units[b], linkedNotePairs)) return;
    if (units[a].type === 'linked-note' && units[b].type === 'linked-note' && units[a].contentHash === units[b].contentHash) return;
    const key = unitPairKey(units[a], units[b]);
    if (seen.has(key)) return;
    seen.add(key);
    const sem = dotProduct(embeddings[a], embeddings[b]);
    const score = clamp(0.72 + sem * 0.18, 0, 0.92);
    hits.push({ key, a, b, sem, score, kind: 'echo', label: sh, focus: sh.split(' ') });
  };

  let shOps = 0;
  for (const [sh, entry] of shinglePostings) {
    if ((++shOps & 255) === 255) await maybeYield();
    const aList = entry.allowed;
    if (aList.length >= 2 && aList.length <= 8) {
      for (let p = 0; p < aList.length; p++) {
        for (let q = p + 1; q < aList.length; q++) {
          addEchoPair(aList[p], aList[q], sh);
        }
      }
    }
    const eList = entry.excluded;
    if (localCap > 0 && eList.length > 0 && (aList.length + eList.length) <= 8) {
      for (let p = 0; p < eList.length; p++) {
        for (let q = p + 1; q < eList.length; q++) {
          addEchoPair(eList[p], eList[q], sh);
        }
        for (let q = 0; q < aList.length; q++) {
          addEchoPair(eList[p], aList[q], sh);
        }
      }
    }
  }

  // 4B. Substantive classical / literary / philosophical / authorial allusions
  const allusionPostings = new Map();
  const dynamicAllusions = new Set(ALLUSION_FIGURES);
  for (const u of units) {
    if (u.provenance === 'book' && u.author) {
      const surname = normalizeText(u.author).split(/\s+/).pop();
      if (surname && surname.length >= 5 && !STOP_WORDS.has(surname)) {
        dynamicAllusions.add(surname);
      }
    }
  }

  for (let i = 0; i < N; i++) {
    if ((i & 63) === 63) await maybeYield();
    if (unitExcluded && localCap === 0 && unitExcluded[i]) continue;
    const u = units[i];
    if (u.words < 20) continue;
    const rawWords = normalizeText(u.text).match(/[a-z]{4,}/g) || [];
    const found = new Set();
    for (const w of rawWords) {
      if (dynamicAllusions.has(w)) {
        if (u.author && normalizeText(u.author).includes(w)) continue;
        if (w === 'socrates' && /phaedrus/i.test(u.workTitle)) continue;
        if ((w === 'virgil' || w === 'dante') && /divine comedy/i.test(u.workTitle)) continue;
        found.add(w);
      }
    }
    if (found.size === 0 || found.size >= 4) continue; // Skip encyclopedia/catalog lists naming 4+ figures in one block
    // Skip proper-name catalog/enumeration passages (e.g., Whitman lists of cities or philosophers)
    const capCount = (u.text.match(/(?<![.!?]\s)(?<!^)\b[A-Z][a-z]{3,16}\b/g) || []).length;
    if (capCount >= 7 && capCount / Math.max(20, u.words) >= 0.08) continue;
    const arg = argScores[i];
    if (arg < 0.28 && u.provenance === 'book') continue;
    for (const fig of found) {
      let list = allusionPostings.get(fig);
      if (!list) {
        list = [];
        allusionPostings.set(fig, list);
      }
      list.push({ i, arg });
    }
  }

  let allOps = 0;
  for (const [fig, list] of allusionPostings) {
    if (list.length < 2) continue;
    const byWork = new Map();
    for (const item of list) {
      const wid = units[item.i].workId;
      let wl = byWork.get(wid);
      if (!wl) {
        wl = [];
        byWork.set(wid, wl);
      }
      wl.push(item);
    }
    if (byWork.size < 2) continue;
    const pool = [];
    for (const wl of byWork.values()) {
      wl.sort((x, y) => y.arg - x.arg);
      pool.push(...wl.slice(0, 6));
    }
    pool.sort((x, y) => y.arg - x.arg);
    const cappedPool = capPoolWithPrivacy(pool, 80, localCap > 0 ? 20 : 0, unitExcluded, aboutIndices, (x) => x.i);

    for (let p = 0; p < cappedPool.length; p++) {
      const a = cappedPool[p].i;
      for (let q = p + 1; q < cappedPool.length; q++) {
        if ((++allOps & 127) === 127) await maybeYield();
        const b = cappedPool[q].i;
        if (aboutIndices && !aboutIndices.has(a) && !aboutIndices.has(b)) continue;
        if (unitExcluded && localCap === 0 && (unitExcluded[a] || unitExcluded[b])) continue;
        if (!canPairAcrossWorks(units[a], units[b], linkedNotePairs)) continue;
        if (units[a].type === 'linked-note' && units[b].type === 'linked-note' && units[a].contentHash === units[b].contentHash) continue;
        if (hasEmpiricalScienceMetaphorMismatch(units[a], conceptProfiles[a], units[b], conceptProfiles[b])) continue;
        const key = unitPairKey(units[a], units[b]);
        if (seen.has(key)) continue;

        const sem = dotProduct(embeddings[a], embeddings[b]);
        const cSim = dotProduct(conceptProfiles[a].conceptUnit, conceptProfiles[b].conceptUnit);
        const distSim = distributionalCosine(embeddings[a], embeddings[b]);
        const sharedAxes = topSharedAxes(conceptProfiles[a], conceptProfiles[b]);
        const nonBroadShared = sharedAxes.filter((ax) => !BROAD_TOPICAL_AXES.has(ax.id));
        // Casual single name-drops ("Plato", "Homer", "Solomon") must share real thematic AND contextual grounding
        if (N >= 80) {
          if (cSim < 0.56 || distSim < 0.28 || sem < 0.46) continue;
          if (Math.min(argScores[a], argScores[b]) < 0.32 && units[a].provenance === 'book' && units[b].provenance === 'book') continue;
          if (sharedAxes.length < 2 && nonBroadShared.length === 0) continue;
        } else if (sem < 0.36 && cSim < 0.42) {
          continue;
        }

        seen.add(key);
        const avgArg = (cappedPool[p].arg + cappedPool[q].arg) * 0.5;
        const score = clamp(0.3 + sem * 0.22 + cSim * 0.18 + Math.max(0, distSim) * 0.16 + avgArg * 0.14, 0, 0.86);
        if (score < 0.5) continue;
        hits.push({ key, a, b, sem, score, kind: 'allusion', label: fig, focus: [fig] });
      }
    }
  }

  return splitAndCapHits(hits, 90, localCap, unitExcluded).map((h) => ({
    key: h.key,
    signal: 'quotation-allusion',
    rawScore: h.score,
    score: h.score,
    lexicalOverlap: Math.round(fastJaccard(stemSets[h.a], stemSets[h.b]) * 1000) / 1000,
    semanticScore: Math.round(h.sem * 1000) / 1000,
    whyLocal: h.kind === 'echo'
      ? `Shared 4-word sequence ("${h.label}")`
      : `Shared reference to "${h.label}" with overlapping themes`,
    features: h.kind === 'echo' ? { kind: 'echo', shingle: h.label } : { kind: 'allusion', figure: h.label },
    left: makeEndpoint(units[h.a], h.focus),
    right: makeEndpoint(units[h.b], h.focus),
  }));
}

// ============================================================================
// Detector 5: Question Sentence Matched to Explanatory Prose Passage
// ============================================================================
function extractSubstantiveQuestions(unit) {
  if (!unit.text.includes('?')) return [];
  const sentences = splitSentencesWithOffsets(unit.text);
  const qs = [];
  for (const s of sentences) {
    if (!s.text.endsWith('?') && !s.text.endsWith('?”') && !s.text.endsWith('?"')) continue;
    const wc = countWords(s.text);
    if (wc < 7 || wc > 40) continue;
    // Skip rhetorical travel/exclamation fillers and personal letter/dialogue character questions in books
    if (/^(?:what may not|what do you care|what care|what matter|who knows|why not|is it not true|and pray\b)/i.test(s.text.trim())) {
      continue;
    }
    if (unit.provenance === 'book' && /\b(?:my\s+(?:dear|sister|brother|friend|beloved)|dear\s+[A-Z]|tell\s+me|do\s+you\s+not\s+see|would\s+you\s+not|pray\s+tell|will\s+you\s+not|shall\s+(?:i|we)\s+(?:meet|see|find|go|return)|will\s+you\s+(?:meet|see|come|go))\b/i.test(s.text)) {
      continue;
    }
    if (unit.provenance === 'book' && /^(?:but|and|or|so|then)\s+when\s+(?:s?he|they|i|we)\b/i.test(s.text.trim())) {
      continue;
    }
    const { stems } = extractContentTokens(s.text);
    // Require real conceptual substance in the question sentence itself
    if (stems.length < 4) continue;
    qs.push({ ...s, stems });
  }
  return qs;
}

async function detectQuestionAnswer(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData, linkedNotePairs, maybeYield, unitExcluded, localCap } = ctx;
  const { embeddings, conceptProfiles, idfMap } = embData;
  const N = units.length;
  if (N < 2) return [];

  const questionUnits = [];
  const answerUnits = [];

  for (let i = 0; i < N; i++) {
    if ((i & 63) === 63) await maybeYield();
    if (unitExcluded && localCap === 0 && unitExcluded[i]) continue;
    const u = units[i];
    const isExplicitQuestionNote = u.type === 'annotation' && u.annotationKind === 'question';
    // Skip poetic/rhetorical verse questions (exclamations like "What stranger miracle?") unless explicitly asked by you
    const qs = (u.form === 'verse' && u.provenance === 'book') ? [] : extractSubstantiveQuestions(u);
    if (qs.length > 0 || isExplicitQuestionNote) {
      const qObj = qs[0] || { text: u.text, start: 0, end: u.text.length, stems: u.stems };
      const qProfile = computeConceptProfile(qObj.stems, idfMap, countWords(qObj.text));
      if (qProfile.conceptNorm < 0.05 && qObj.stems.length < 4) continue;
      const isHuman = u.provenance === 'human';
      questionUnits.push({
        i,
        question: qObj.text,
        questionSpan: qs[0] ? { quote: qs[0].text, start: qs[0].start, end: qs[0].end } : null,
        qStems: new Set(qObj.stems),
        qConceptUnit: qProfile.conceptUnit,
        priority: isHuman ? 1.12 : 0.95,
      });
    }
    if (u.provenance === 'book' && u.form !== 'verse' && u.words >= 20 && u.words <= 340) {
      const ad = answerDensity(u.text, u.words, argScores[i], u.form);
      if (ad >= 0.34) answerUnits.push({ i, ad });
    }
  }

  if (questionUnits.length === 0 || answerUnits.length === 0) return [];

  // Process allowed answers first so an excluded book can never fill ansByStem before allowed books
  answerUnits.sort((a, b) => {
    const exA = unitExcluded ? unitExcluded[a.i] : 0;
    const exB = unitExcluded ? unitExcluded[b.i] : 0;
    return exA - exB || b.ad - a.ad;
  });

  const ansByStem = new Map();
  const ansByAxis = Array.from({ length: CONCEPT_AXES.length }, () => []);
  for (let aiIdx = 0; aiIdx < answerUnits.length; aiIdx++) {
    if ((aiIdx & 127) === 127) await maybeYield();
    const ans = answerUnits[aiIdx];
    const cp = conceptProfiles[ans.i];
    for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
      if (cp.conceptUnit[ai] >= 0.36) ansByAxis[ai].push(ans);
    }
    const rankedStems = [...stemSets[ans.i]]
      .map((s) => [s, idfMap.get(s) || 0])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    for (const [st] of rankedStems) {
      let list = ansByStem.get(st);
      if (!list) {
        list = [];
        ansByStem.set(st, list);
      }
      if (list.length < 36) list.push(ans);
    }
  }
  for (let ai = 0; ai < ansByAxis.length; ai++) {
    ansByAxis[ai].sort((a, b) => b.ad - a.ad);
    ansByAxis[ai] = capPoolWithPrivacy(ansByAxis[ai], 100, localCap > 0 ? 20 : 0, unitExcluded, aboutIndices, (x) => x.i);
  }

  questionUnits.sort((a, b) => b.priority - a.priority || b.qStems.size - a.qStems.size);
  const activeQuestions = aboutIndices
    ? capPoolWithPrivacy(questionUnits, 35, localCap > 0 ? 10 : 0, unitExcluded, aboutIndices, (x) => x.i)
    : capPoolWithPrivacy(questionUnits, 110, localCap > 0 ? 20 : 0, unitExcluded, null, (x) => x.i);

  const hits = [];
  const seen = new Set();

  for (const qItem of activeQuestions) {
    await maybeYield();
    const qi = qItem.i;
    const qUnit = units[qi];
    const qExcl = Boolean(unitExcluded && unitExcluded[qi]);
    if (qExcl && localCap === 0) continue;

    const candidateAns = new Map();
    for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
      if (qItem.qConceptUnit[ai] < 0.32) continue;
      for (const ans of ansByAxis[ai]) candidateAns.set(ans.i, ans.ad);
    }
    for (const st of qItem.qStems) {
      const list = ansByStem.get(st);
      if (list) for (const ans of list) candidateAns.set(ans.i, ans.ad);
    }

    const bestSendable = [];
    const bestLocal = [];
    let ansOps = 0;
    for (const [aiIdx, ad] of candidateAns) {
      if ((++ansOps & 127) === 127) await maybeYield();
      if (aboutIndices && !aboutIndices.has(qi) && !aboutIndices.has(aiIdx)) continue;
      const isExcl = Boolean(qExcl || (unitExcluded && unitExcluded[aiIdx]));
      if (isExcl && localCap === 0) continue;
      if (!canPairAcrossWorks(qUnit, units[aiIdx], linkedNotePairs)) continue;
      if (hasEmpiricalScienceMetaphorMismatch(qUnit, conceptProfiles[qi], units[aiIdx], conceptProfiles[aiIdx])) continue;

      // Score strictly against the QUESTION SENTENCE'S own concepts and distinctive stems
      const isHumanQ = qUnit.provenance === 'human';
      if (!isHumanQ && N >= 80 && (ad < 0.42 || argScores[aiIdx] < 0.34)) continue;
      const qCSim = dotProduct(qItem.qConceptUnit, conceptProfiles[aiIdx].conceptUnit);
      const shared = sharedRareStems(qItem.qStems, stemSets[aiIdx], idfMap);
      const minQIdf = Math.min(2.1, Math.max(0.95, Math.log(1 + (N + 1) / 3) * 0.58));
      const distinctiveShared = shared.filter((x) => x[1] >= minQIdf);
      const sem = dotProduct(embeddings[qi], embeddings[aiIdx]);
      const distSim = distributionalCosine(embeddings[qi], embeddings[aiIdx]);
      if (isHumanQ) {
        if (qCSim < 0.48 && distinctiveShared.length < 2) continue;
        if (distinctiveShared.length === 0 && (qCSim < 0.6 || (N >= 80 && distSim < 0.18))) continue;
        if (qCSim < 0.34 && distinctiveShared.length < 3) continue;
      } else {
        if (distinctiveShared.length < 2) continue;
        if (qCSim < 0.56 && distinctiveShared.length < 3) continue;
        if (N >= 80 && distSim < 0.24) continue;
      }

      const rareBoost = Math.min(0.16, shared.slice(0, 3).reduce((s, x) => s + x[1], 0) / 34);
      const raw = (qCSim * 0.36 + Math.max(0, distSim) * 0.16 + sem * 0.12 + ad * 0.2 + rareBoost) * qItem.priority;
      // Smooth compression avoids clamping multiple pairs at the same ceiling value
      const score = isHumanQ
        ? Math.round((raw / (raw + 0.22)) * 10000) / 10000
        : Math.round(clamp((raw / (raw + 0.28)) * 0.96, 0, 0.78) * 10000) / 10000;
      if (raw < (isHumanQ ? 0.46 : 0.54)) continue;
      if (isExcl) bestLocal.push({ aiIdx, ad, sem, qCSim, score, shared });
      else bestSendable.push({ aiIdx, ad, sem, qCSim, score, shared });
    }

    bestSendable.sort((a, b) => b.score - a.score);
    bestLocal.sort((a, b) => b.score - a.score);
    const perQCap = qUnit.provenance === 'human' ? 2 : 1;
    const chosen = [
      ...bestSendable.slice(0, perQCap),
      ...(localCap > 0 ? bestLocal.slice(0, 1) : []),
    ];
    for (const hit of chosen) {
      const key = unitPairKey(qUnit, units[hit.aiIdx]);
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({
        key,
        a: qi,
        b: hit.aiIdx,
        sem: hit.sem,
        ad: hit.ad,
        score: hit.score,
        question: qItem.question,
        questionSpan: qItem.questionSpan,
        focus: hit.shared.slice(0, 4).map((x) => x[0]),
      });
    }
  }

  return splitAndCapHits(hits, 90, localCap, unitExcluded).map((h) => ({
    key: h.key,
    signal: 'question-answer',
    rawScore: h.score,
    score: h.score,
    lexicalOverlap: Math.round(fastJaccard(stemSets[h.a], stemSets[h.b]) * 1000) / 1000,
    semanticScore: Math.round(h.sem * 1000) / 1000,
    whyLocal: `Question in ${units[h.a].workTitle} paired with explanatory prose in ${units[h.b].workTitle} on overlapping terms`,
    features: {
      question: h.question.slice(0, 180),
      answerDensity: Math.round(h.ad * 1000) / 1000,
      humanQuestion: units[h.a].provenance === 'human',
    },
    left: makeEndpoint(units[h.a], h.focus, h.questionSpan),
    right: makeEndpoint(units[h.b], h.focus),
  }));
}

// ============================================================================
// Detector 6: Character Trait / Stance Drift (sentence-local around the character!)
// ============================================================================
function extractMentionedNames(text, declaredNames = [], knownNames = null) {
  const names = new Map(); // name -> { placeLike, agentLike, definiteCount, count, declared }
  const s = String(text || '');

  const placePrepRe = /\b(?:in|into|from|near|across|toward|towards|throughout|through)\s+$/i;
  const defArticleRe = /\bthe\s+(?:[a-z]+\s+){0,2}$/i;
  const agentNextRe = /^\s*(?:,|'s|’s)?\s*(?:said|replied|cried|spoke|answered|looked|felt|thought|knew|had|was|were|would|could|did|seemed|stood|sat|turned|began|became|grew|walked|told|asked|whispered|muttered|exclaimed|loved|hated|feared|desired|resolved|laughed|wandered|cursed|shunned)\b/i;

  for (const rawName of declaredNames) {
    const first = String(rawName || '').trim().split(/\s+/)[0];
    if (first && first.length >= 3) {
      const re = new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
      if (re.test(s)) names.set(first, { placeLike: false, agentLike: true, definiteCount: 0, count: 1, declared: true });
    }
  }

  const re = /\b([A-Z][a-z]{3,16})\b/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const w = m[1];
    if (NON_CHARACTER_CAPS.has(w) || STOP_WORDS.has(w.toLowerCase())) continue;
    const before = s.slice(Math.max(0, m.index - 22), m.index);
    const after = s.slice(m.index + w.length, Math.min(s.length, m.index + w.length + 28));
    const isSentenceStart = m.index === 0 || /[.!?]["'”’)\]]*\s+$/.test(before);
    const agentLike = agentNextRe.test(after);
    const placeLike = !isSentenceStart && placePrepRe.test(before);
    const isDefinite = !isSentenceStart && defArticleRe.test(before);

    if (isSentenceStart && !agentLike && !(knownNames && knownNames.has(w))) continue;

    const prev = names.get(w);
    if (!prev) {
      names.set(w, { placeLike, agentLike, definiteCount: isDefinite ? 1 : 0, count: 1, declared: false });
    } else {
      prev.agentLike = prev.agentLike || agentLike;
      prev.placeLike = prev.placeLike && placeLike;
      prev.definiteCount += isDefinite ? 1 : 0;
      prev.count += 1;
    }
  }
  return names;
}

/**
 * Pre-split a block's sentences and their content stems ONCE so multi-name blocks
 * never re-split or re-tokenize the same text.
 */
function prepareSentencesForDrift(text) {
  const sentences = splitSentencesWithOffsets(text);
  return sentences.map((s) => ({
    text: s.text,
    start: s.start,
    end: s.end,
    wc: countWords(s.text),
    stems: extractContentTokens(s.text).stems,
  }));
}

/**
 * Compute trait vector ONLY from tight clause-local windows around `name` (stopping at clause breaks
 * or another character's proper name, and masking physical broken objects like "boat's broken half")
 * so incidental bystanders do not absorb another actor's traits.
 */
function computeLocalTraitVectorForName(preparedSentences, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const nameRe = new RegExp(`\\b${escaped}\\b`);
  const vec = new Float32Array(TRAIT_DIMENSIONS.length);
  let total = 0;
  let bestSent = null;
  let bestLocalTotal = 0;

  for (let i = 0; i < preparedSentences.length; i++) {
    const s = preparedSentences[i];
    if (!nameRe.test(s.text)) continue;

    // Split sentence into clauses so another clause's actor ("the trembling Dough-Boy", "he spared them...") doesn't bleed onto `name`
    const masked = s.text.replace(PHYSICAL_BROKEN_OBJECT_RE, ' ');
    const clauses = masked.split(/(?:[;:—–]|,\s+(?:but|while|though|whereas|so|when|s?he|they|i|we|it|who|which)\b)/i);
    let sentTraits = 0;

    const passivePrepRe = new RegExp(`\\b(?:to|from|for|of|with|about|near|beside|toward|towards|before|behind|against|upon)\\s+(?:(?:poor|dear|my|his|our|the)\\s+)?${escaped}\\b(?!['’]s)`, 'i');
    for (const clause of clauses) {
      if (!nameRe.test(clause)) continue;
      const rawTokens = clause.match(/[A-Za-z'’-]+/g) || [];
      const namePositions = [];
      let hasNonPassiveMention = false;
      for (let ti = 0; ti < rawTokens.length; ti++) {
        const cleanTok = rawTokens[ti].replace(/^['’-]+|['’-]+$/g, '').replace(/['’]s$/i, '');
        if (cleanTok === name) {
          namePositions.push(ti);
          const isPossessive = /['’]s$/i.test(rawTokens[ti]);
          const prevTok = ti > 0 ? rawTokens[ti - 1].toLowerCase() : '';
          const prev2Tok = ti > 1 ? rawTokens[ti - 2].toLowerCase() : '';
          const isPrepObj = !isPossessive && (
            /^(?:to|from|for|of|with|about|near|beside|toward|towards|before|behind|against|upon)$/.test(prevTok) ||
            (/^(?:poor|dear|my|his|our|the)$/.test(prevTok) && /^(?:to|from|for|of|with|about|near|beside|toward|towards|before|behind|against|upon)$/.test(prev2Tok))
          );
          if (!isPrepObj) hasNonPassiveMention = true;
        }
      }
      if (namePositions.length === 0 || (!hasNonPassiveMention && passivePrepRe.test(clause))) continue;

      const countedIdx = new Set();
      for (const pos of namePositions) {
        // Walk left up to 9 tokens, stopping if another capitalized character name intervenes
        for (let k = pos - 1; k >= Math.max(0, pos - 9); k--) {
          const tok = rawTokens[k];
          const clean = tok.replace(/^['’-]+|['’-]+$/g, '');
          if (k > 0 && /^[A-Z][a-z]{3,16}$/.test(clean) && clean !== name && !NON_CHARACTER_CAPS.has(clean)) break;
          if (countedIdx.has(k)) continue;
          const st = stemWord(clean.toLowerCase());
          const dims = TRAIT_STEM_MAP.get(st);
          if (dims) {
            countedIdx.add(k);
            for (let d = 0; d < dims.length; d++) { vec[dims[d]] += 1; total += 1; sentTraits += 1; }
          }
        }
        // Walk right up to 9 tokens, stopping if another capitalized character name intervenes
        for (let k = pos + 1; k <= Math.min(rawTokens.length - 1, pos + 9); k++) {
          const tok = rawTokens[k];
          const clean = tok.replace(/^['’-]+|['’-]+$/g, '');
          if (/^[A-Z][a-z]{3,16}$/.test(clean) && clean !== name && !NON_CHARACTER_CAPS.has(clean)) break;
          if (countedIdx.has(k)) continue;
          const st = stemWord(clean.toLowerCase());
          const dims = TRAIT_STEM_MAP.get(st);
          if (dims) {
            countedIdx.add(k);
            for (let d = 0; d < dims.length; d++) { vec[dims[d]] += 1; total += 1; sentTraits += 1; }
          }
        }
      }
    }

    if (sentTraits > bestLocalTotal || (!bestSent && sentTraits > 0)) {
      bestLocalTotal = sentTraits;
      bestSent = s;
    }
  }

  if (total === 0) return { vec, total: 0, span: null };
  let n2 = 0;
  for (let i = 0; i < vec.length; i++) n2 += vec[i] * vec[i];
  const norm = Math.sqrt(n2) || 1;
  for (let i = 0; i < vec.length; i++) vec[i] /= norm;

  const span = bestSent && bestSent.wc >= 4 && bestSent.wc <= 40
    ? { quote: bestSent.text, start: bestSent.start, end: bestSent.end }
    : null;
  return { vec, total, span };
}

function dominantTrait(vec) {
  let best = -1;
  let val = 0;
  for (let i = 0; i < vec.length; i++) {
    if (vec[i] > val) {
      val = vec[i];
      best = i;
    }
  }
  return best >= 0 ? { idx: best, val, label: TRAIT_DIMENSIONS[best].label, id: TRAIT_DIMENSIONS[best].id } : null;
}

function traitContrastScore(vEarly, vLate) {
  let polarShift = 0;
  let bestShift = null;
  for (let pair = 0; pair < TRAIT_DIMENSIONS.length; pair += 2) {
    const a = pair;
    const b = pair + 1;
    const shiftAB = (vEarly[a] * vLate[b]) - (vEarly[b] * vLate[a]);
    const mag = Math.abs(shiftAB);
    if (mag > polarShift) {
      polarShift = mag;
      bestShift = shiftAB > 0
        ? { from: TRAIT_DIMENSIONS[a].label, to: TRAIT_DIMENSIONS[b].label }
        : { from: TRAIT_DIMENSIONS[b].label, to: TRAIT_DIMENSIONS[a].label };
    }
  }
  const cos = dotProduct(vEarly, vLate);
  const l1 = 1 - Math.max(0, cos);
  return {
    contrast: polarShift * 0.72 + l1 * 0.28,
    polarShift,
    bestShift,
  };
}

async function detectCharacterDrift(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, embData, maybeYield, unitExcluded, localCap } = ctx;
  const { embeddings } = embData;

  const byWork = new Map();
  for (let i = 0; i < units.length; i++) {
    if ((i & 511) === 511) await maybeYield();
    if (unitExcluded && localCap === 0 && unitExcluded[i]) continue;
    const u = units[i];
    if (u.type !== 'block' && u.type !== 'chapter') continue;
    if (u.chapterCount < 2 || u.words < 14) continue;
    if (u.form === 'verse' && (!u.declaredCharacters || u.declaredCharacters.length === 0)) continue;
    if (u.textId && /-pre-\d+$/i.test(u.textId)) continue;
    let list = byWork.get(u.workId);
    if (!list) {
      list = [];
      byWork.set(u.workId, list);
    }
    list.push(i);
  }

  const hits = [];
  const seen = new Set();

  for (const [workId, indices] of byWork) {
    await maybeYield();
    const knownNames = new Set();
    for (let ii = 0; ii < indices.length; ii++) {
      if ((ii & 63) === 63) await maybeYield();
      const i = indices[ii];
      const u = units[i];
      const pass1 = extractMentionedNames(u.text, u.declaredCharacters || []);
      for (const [n, info] of pass1) {
        if (info.declared || info.agentLike || !info.placeLike) knownNames.add(n);
      }
    }

    const charMentions = new Map();
    const charStats = new Map();
    for (let ii = 0; ii < indices.length; ii++) {
      if ((ii & 31) === 31) await maybeYield();
      const i = indices[ii];
      const u = units[i];
      const names = extractMentionedNames(u.text, u.declaredCharacters || [], knownNames);
      if (names.size === 0) continue;
      const prepared = prepareSentencesForDrift(u.text);
      for (const [name, info] of names) {
        let st = charStats.get(name);
        if (!st) {
          st = { total: 0, agentCount: 0, placeCount: 0, definiteCount: 0, declared: info.declared };
          charStats.set(name, st);
        }
        st.total += info.count;
        if (info.agentLike) st.agentCount++;
        if (info.placeLike) st.placeCount++;
        st.definiteCount += info.definiteCount;
        if (info.declared) st.declared = true;

        // Sentence-local trait vector strictly around mentions of `name`!
        const { vec, total, span } = computeLocalTraitVectorForName(prepared, name);
        if (total < 2) continue;
        let list = charMentions.get(name);
        if (!list) {
          list = [];
          charMentions.set(name, list);
        }
        list.push({ i, chapterIdx: u.chapterIdx, vec, total, span });
      }
    }

    let nameOps = 0;
    for (const [name, mentions] of charMentions) {
      if ((++nameOps & 7) === 7) await maybeYield();
      const st = charStats.get(name);
      const isDeclared = st && st.declared;
      if (!isDeclared) {
        if (st.placeCount > st.agentCount * 2 && st.placeCount >= 2) continue;
        // Reject common-noun epithets like "the Leviathan", "the Pequod", "the Alps"
        if (st.definiteCount / Math.max(1, st.total) >= 0.35) continue;
        if (st.agentCount < 2) continue;
      }
      const chapters = new Set(mentions.map((m) => m.chapterIdx));
      if (chapters.size < (isDeclared ? 2 : 3)) continue;
      if (!isDeclared && mentions.length < 4) continue;

      mentions.sort((a, b) => a.chapterIdx - b.chapterIdx);
      const minCh = mentions[0].chapterIdx;
      const maxCh = mentions[mentions.length - 1].chapterIdx;
      const chSpan = maxCh - minCh;
      if (chSpan < 1) continue;

      const earlyCut = minCh + Math.floor(chSpan * 0.42);
      const lateCut = minCh + Math.ceil(chSpan * 0.58);
      const early = mentions
        .filter((m) => m.chapterIdx <= earlyCut)
        .sort((a, b) => b.total - a.total)
        .slice(0, 10);
      const late = mentions
        .filter((m) => m.chapterIdx >= lateCut && m.chapterIdx > earlyCut)
        .sort((a, b) => b.total - a.total)
        .slice(0, 10);

      let bestPair = null;
      for (const e of early) {
        for (const l of late) {
          if (aboutIndices && !aboutIndices.has(e.i) && !aboutIndices.has(l.i)) continue;
          if (units[e.i].ref === units[l.i].ref) continue;
          const { contrast, polarShift, bestShift } = traitContrastScore(e.vec, l.vec);
          if (polarShift < 0.28 || contrast < 0.4) continue;
          const domE = dominantTrait(e.vec);
          const domL = dominantTrait(l.vec);
          if (!domE || !domL || domE.idx === domL.idx) continue;

          const distNorm = Math.min(1, (l.chapterIdx - e.chapterIdx) / Math.max(2, chSpan));
          const isHumanMs = units[e.i].provenance === 'human';
          const score = clamp(0.36 + contrast * 0.38 + distNorm * 0.08 + (isHumanMs ? 0.06 : 0), 0, 0.88);
          if (!bestPair || score > bestPair.score) {
            bestPair = { e, l, score, bestShift, domE, domL };
          }
        }
      }

      if (bestPair) {
        const { e, l, score, bestShift, domE, domL } = bestPair;
        const key = unitPairKey(units[e.i], units[l.i]);
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({
          key,
          a: e.i,
          b: l.i,
          eSpan: e.span,
          lSpan: l.span,
          score,
          name,
          workId,
          bestShift,
          domE,
          domL,
          chDist: l.chapterIdx - e.chapterIdx,
        });
      }
    }
  }

  return splitAndCapHits(hits, 60, localCap, unitExcluded).map((h) => {
    const sem = dotProduct(embeddings[h.a], embeddings[h.b]);
    const lex = fastJaccard(stemSets[h.a], stemSets[h.b]);
    const fromLabel = h.bestShift ? h.bestShift.from : h.domE.label;
    const toLabel = h.bestShift ? h.bestShift.to : h.domL.label;
    return {
      key: h.key,
      signal: 'character-drift',
      rawScore: h.score,
      score: h.score,
      lexicalOverlap: Math.round(lex * 1000) / 1000,
      semanticScore: Math.round(sem * 1000) / 1000,
      whyLocal: `Contrasting tone words around ${h.name} across ${units[h.a].chapterTitle} (${fromLabel}) and ${units[h.b].chapterTitle} (${toLabel})`,
      features: {
        character: h.name,
        fromTrait: fromLabel,
        toTrait: toLabel,
        chapterDistance: h.chDist,
        workId: h.workId,
      },
      left: makeEndpoint(units[h.a], [h.name], h.eSpan),
      right: makeEndpoint(units[h.b], [h.name], h.lSpan),
    };
  });
}

// ============================================================================
// Detector 7: Your Memory / Notes / Draft / Correspondent Letter Close to a Passage
// ============================================================================
async function detectMemoryAndDraftEchoes(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData, linkedNotePairs, maybeYield, unitExcluded, localCap } = ctx;
  const { embeddings, conceptProfiles, idfMap } = embData;
  const N = units.length;

  const allowedPersonal = [];
  const excludedPersonal = [];
  const allowedBooks = [];
  const excludedBooks = [];
  for (let i = 0; i < N; i++) {
    if ((i & 511) === 511) await maybeYield();
    const isExcl = Boolean(unitExcluded && unitExcluded[i]);
    // Only personal words (human or correspondent); agent conversation turns keep their agent provenance
    // and are NOT treated as personal memory echoes!
    if (units[i].provenance === 'human' || units[i].provenance === 'correspondent') {
      if (isExcl) excludedPersonal.push(i);
      else allowedPersonal.push(i);
    } else if (units[i].provenance === 'book') {
      if (isExcl) excludedBooks.push(i);
      else allowedBooks.push(i);
    }
  }
  const totalPersonalCount = allowedPersonal.length + excludedPersonal.length;
  if (totalPersonalCount === 0) return [];

  const minStemIdf = Math.min(2.4, Math.max(1.05, Math.log(1 + (N + 1) / 4) * 0.65));

  const buildInvertedIndex = async (indices, axisThreshold, axisCap, stemCap) => {
    const byAxis = Array.from({ length: CONCEPT_AXES.length }, () => []);
    const byStem = new Map();
    for (let k = 0; k < indices.length; k++) {
      if ((k & 127) === 127) await maybeYield();
      const idx = indices[k];
      const cp = conceptProfiles[idx];
      for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
        if (cp.conceptUnit[ai] >= axisThreshold) byAxis[ai].push({ i: idx, val: cp.conceptUnit[ai] });
      }
      for (const st of stemSets[idx]) {
        if ((idfMap.get(st) || 0) < minStemIdf) continue;
        let list = byStem.get(st);
        if (!list) {
          list = [];
          byStem.set(st, list);
        }
        if (list.length < stemCap) list.push(idx);
      }
    }
    for (let ai = 0; ai < byAxis.length; ai++) {
      byAxis[ai].sort((a, b) => b.val - a.val);
      byAxis[ai] = byAxis[ai].slice(0, axisCap);
    }
    return { byAxis, byStem };
  };

  // Build separate allowed and excluded inverted indices so excluded notes or books can never
  // fill per-axis or per-stem posting caps ahead of allowed passages.
  const allowedBookIdx = await buildInvertedIndex(allowedBooks, 0.34, 120, 36);
  const excludedBookIdx = (localCap > 0 && excludedBooks.length > 0)
    ? await buildInvertedIndex(excludedBooks, 0.34, 40, 16)
    : null;
  const allowedPersIdx = await buildInvertedIndex(allowedPersonal, 0.3, 140, 36);
  const excludedPersIdx = (localCap > 0 && excludedPersonal.length > 0)
    ? await buildInvertedIndex(excludedPersonal, 0.3, 60, 16)
    : null;

  const pickStratifiedPersonal = (indices, linkedCap) => {
    if (indices.length <= linkedCap + 50) return indices;
    const nonLinked = [];
    const byFolder = new Map();
    for (const pi of indices) {
      const u = units[pi];
      if (u.type !== 'linked-note') {
        nonLinked.push(pi);
      } else {
        const folder = u.folder || '';
        let list = byFolder.get(folder);
        if (!list) {
          list = [];
          byFolder.set(folder, list);
        }
        list.push(pi);
      }
    }
    const buckets = [];
    for (const list of byFolder.values()) {
      list.sort((a, b) => (units[b].salience || 0) - (units[a].salience || 0) || argScores[b] - argScores[a]);
      buckets.push({ list, cursor: 0 });
    }
    const chosenLinked = [];
    let progressed = true;
    while (chosenLinked.length < linkedCap && progressed) {
      progressed = false;
      for (const b of buckets) {
        if (chosenLinked.length >= linkedCap) break;
        if (b.cursor < b.list.length) {
          chosenLinked.push(b.list[b.cursor++]);
          progressed = true;
        }
      }
    }
    return [...nonLinked, ...chosenLinked];
  };

  let queryPersonal;
  if (aboutIndices && aboutIndices.size > 0) {
    const qSet = new Set();
    for (const pi of allowedPersonal) {
      if (aboutIndices.has(pi)) qSet.add(pi);
    }
    if (localCap > 0 || !unitExcluded) {
      for (const pi of excludedPersonal) {
        if (aboutIndices.has(pi)) qSet.add(pi);
      }
    }
    for (const aiIdx of aboutIndices) {
      if (qSet.has(aiIdx)) continue;
      if (allowedPersonal.length <= 250) {
        for (const pi of allowedPersonal) qSet.add(pi);
      } else {
        const cp = conceptProfiles[aiIdx];
        for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
          if (cp.conceptUnit[ai] < 0.22) continue;
          for (const item of allowedPersIdx.byAxis[ai]) qSet.add(item.i);
        }
        for (const st of stemSets[aiIdx]) {
          const list = allowedPersIdx.byStem.get(st);
          if (list) for (const pi of list) qSet.add(pi);
        }
      }
      if (excludedPersIdx) {
        let addedExcl = 0;
        const cp = conceptProfiles[aiIdx];
        for (let ai = 0; ai < CONCEPT_AXES.length && addedExcl < 60; ai++) {
          if (cp.conceptUnit[ai] < 0.22) continue;
          for (const item of excludedPersIdx.byAxis[ai]) {
            if (!qSet.has(item.i)) {
              qSet.add(item.i);
              if (++addedExcl >= 60) break;
            }
          }
        }
      }
    }
    queryPersonal = [...qSet];
  } else {
    const chosenAllowed = pickStratifiedPersonal(allowedPersonal, 350);
    const chosenExcluded = (localCap > 0 && excludedPersonal.length > 0)
      ? pickStratifiedPersonal(excludedPersonal, 80)
      : [];
    queryPersonal = [...chosenAllowed, ...chosenExcluded];
  }

  const hits = [];
  const seen = new Set();
  const sendPerUnitCap = aboutIndices
    ? Math.min(20, Math.max(6, Math.ceil(36 / Math.max(1, aboutIndices.size))))
    : 4;

  for (let qi = 0; qi < queryPersonal.length; qi++) {
    await maybeYield();
    const hi = queryPersonal[qi];
    const hiExcl = Boolean(unitExcluded && unitExcluded[hi]);
    if (hiExcl && localCap === 0) continue;
    const hUnit = units[hi];
    const hEmb = embeddings[hi];
    const hCp = conceptProfiles[hi];

    const targetPool = new Set();
    for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
      if (hCp.conceptUnit[ai] < 0.22) continue;
      for (const item of allowedBookIdx.byAxis[ai]) targetPool.add(item.i);
      for (const item of allowedPersIdx.byAxis[ai]) {
        if (item.i !== hi && units[item.i].workId !== hUnit.workId) targetPool.add(item.i);
      }
      if (excludedBookIdx) {
        for (const item of excludedBookIdx.byAxis[ai]) targetPool.add(item.i);
      }
    }
    for (const st of stemSets[hi]) {
      const bList = allowedBookIdx.byStem.get(st);
      if (bList) for (const bi of bList) targetPool.add(bi);
      const pList = allowedPersIdx.byStem.get(st);
      if (pList) {
        for (const pi of pList) {
          if (pi !== hi && units[pi].workId !== hUnit.workId) targetPool.add(pi);
        }
      }
      if (excludedBookIdx) {
        const ebList = excludedBookIdx.byStem.get(st);
        if (ebList) for (const bi of ebList) targetPool.add(bi);
      }
    }
    if (excludedPersIdx) {
      let exclAdded = 0;
      for (let ai = 0; ai < CONCEPT_AXES.length && exclAdded < 60; ai++) {
        if (hCp.conceptUnit[ai] < 0.22) continue;
        for (const item of excludedPersIdx.byAxis[ai]) {
          if (item.i !== hi && units[item.i].workId !== hUnit.workId && !targetPool.has(item.i)) {
            targetPool.add(item.i);
            if (++exclAdded >= 60) break;
          }
        }
      }
      for (const st of stemSets[hi]) {
        if (exclAdded >= 90) break;
        const epList = excludedPersIdx.byStem.get(st);
        if (epList) {
          for (const pi of epList) {
            if (pi !== hi && units[pi].workId !== hUnit.workId && !targetPool.has(pi)) {
              targetPool.add(pi);
              if (++exclAdded >= 90) break;
            }
          }
        }
      }
    }
    if (aboutIndices && aboutIndices.size <= 120) {
      for (const aiIdx of aboutIndices) {
        if (aiIdx !== hi && units[aiIdx].workId !== hUnit.workId) targetPool.add(aiIdx);
      }
    }
    if (!hiExcl && allowedPersonal.length <= 160) {
      for (const otherHi of allowedPersonal) {
        if (otherHi !== hi && units[otherHi].workId !== hUnit.workId) targetPool.add(otherHi);
      }
    }

    const scoredSendable = [];
    const scoredLocal = [];
    let targetOps = 0;
    for (const ti of targetPool) {
      if ((++targetOps & 127) === 127) await maybeYield();
      if (aboutIndices && !aboutIndices.has(hi) && !aboutIndices.has(ti)) continue;
      const isExcl = Boolean(hiExcl || (unitExcluded && unitExcluded[ti]));
      if (isExcl && localCap === 0) continue;
      const tUnit = units[ti];
      if (!canPairAcrossWorks(hUnit, tUnit, linkedNotePairs)) continue;
      if (hUnit.type === 'linked-note' && tUnit.type === 'linked-note' && hUnit.contentHash === tUnit.contentHash) continue;

      const sem = dotProduct(hEmb, embeddings[ti]);
      const cSim = dotProduct(hCp.conceptUnit, conceptProfiles[ti].conceptUnit);
      if (sem < 0.35 && cSim < 0.42) continue;

      const shared = sharedRareStems(stemSets[hi], stemSets[ti], idfMap);
      const rareBonus = Math.min(0.14, shared.slice(0, 3).reduce((s, x) => s + x[1], 0) / 30);
      const argBonus = argScores[ti] * 0.08;
      let distanceAdj = 0;
      if (hUnit.type === 'linked-note' || tUnit.type === 'linked-note') {
        if (hUnit.type === 'linked-note' && tUnit.type === 'linked-note') {
          distanceAdj = (hUnit.folder || '') !== (tUnit.folder || '') ? 0.025 : -0.025;
        } else if (tUnit.provenance === 'book' || hUnit.provenance === 'book' || tUnit.type === 'chapter' || hUnit.type === 'chapter') {
          distanceAdj = 0.03;
        }
      }
      const score = clamp(sem * 0.44 + cSim * 0.26 + rareBonus + argBonus + 0.06 + distanceAdj, 0, 0.9);
      if (score < 0.46) continue;
      if (isExcl) scoredLocal.push({ ti, sem, score, shared });
      else scoredSendable.push({ ti, sem, score, shared });
    }

    scoredSendable.sort((a, b) => b.score - a.score);
    scoredLocal.sort((a, b) => b.score - a.score);
    const chosen = [
      ...scoredSendable.slice(0, sendPerUnitCap),
      ...(localCap > 0 ? scoredLocal.slice(0, 2) : []),
    ];
    for (const hit of chosen) {
      const key = unitPairKey(units[hit.ti], hUnit);
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({
        key,
        a: hit.ti,
        b: hi,
        sem: hit.sem,
        score: hit.score,
        focus: hit.shared.slice(0, 4).map((x) => x[0]),
      });
    }
  }

  return splitAndCapHits(hits, 120, localCap, unitExcluded).map((h) => {
    const tUnit = units[h.a];
    const hUnit = units[h.b];
    const lex = fastJaccard(stemSets[h.a], stemSets[h.b]);
    const sharedAxes = topSharedAxes(conceptProfiles[h.b], conceptProfiles[h.a]);
    let sourceLabel;
    if (hUnit.provenance === 'correspondent') {
      sourceLabel = hUnit.author && hUnit.author !== 'Correspondent'
        ? `Letter from ${hUnit.author}`
        : 'Correspondent entry';
    } else if (hUnit.type === 'linked-note') {
      sourceLabel = hUnit.folder
        ? `Your note "${hUnit.workTitle}" (${hUnit.folder})`
        : `Your note "${hUnit.workTitle}"`;
    } else if (hUnit.type === 'memory') {
      sourceLabel = 'Your memory';
    } else if (hUnit.type === 'chapter') {
      sourceLabel = `Your draft (${hUnit.workTitle})`;
    } else {
      sourceLabel = 'Your note';
    }
    return {
      key: h.key,
      signal: 'memory-echo',
      rawScore: h.score,
      score: h.score,
      lexicalOverlap: Math.round(lex * 1000) / 1000,
      semanticScore: Math.round(h.sem * 1000) / 1000,
      whyLocal: sharedAxes.length
        ? `${sourceLabel} close in semantic space to ${tUnit.workTitle} (${sharedAxes.slice(0, 2).map((x) => x.label).join(', ')})`
        : `${sourceLabel} close in semantic space to ${tUnit.workTitle}`,
      features: {
        humanType: hUnit.type,
        sourceProvenance: hUnit.provenance,
        targetType: tUnit.type,
        sharedAxes: sharedAxes.slice(0, 3).map((x) => x.id),
        sharedTerms: h.focus,
      },
      left: makeEndpoint(tUnit, h.focus),
      right: makeEndpoint(hUnit, h.focus),
    };
  });
}

// ============================================================================
// Preference Re-ranking & Diversity Filter
// ============================================================================
function applyPreferenceAdjustments(candidate, preferences, unitEmbeddingsMap) {
  if (!preferences || typeof preferences !== 'object') return candidate.score;

  let adj = candidate.score;

  const sigWeights = preferences.signalWeights;
  if (sigWeights && typeof sigWeights[candidate.signal] === 'number') {
    adj *= sigWeights[candidate.signal];
  }

  const provPair = [candidate.left.provenance, candidate.right.provenance].sort().join(':');
  const provWeights = preferences.provenanceWeights;
  if (provWeights && typeof provWeights[provPair] === 'number') {
    adj *= provWeights[provPair];
  }

  const workPair = canonicalPairKey(candidate.left.workId, candidate.right.workId);
  const wpWeights = preferences.workPairWeights;
  if (wpWeights && typeof wpWeights[workPair] === 'number') {
    adj *= wpWeights[workPair];
  }

  const penalizedTerms = preferences.penalizedTerms;
  if (penalizedTerms && typeof penalizedTerms === 'object') {
    const candTerms = [
      ...(candidate.features?.sharedTerms || []),
      ...(candidate.features?.sharedAxes || []),
      ...(candidate.features?.phrases || []),
    ].join(' ').toLowerCase();
    for (const [term, penalty] of Object.entries(penalizedTerms)) {
      if (term.length >= 3 && candTerms.includes(term.toLowerCase())) {
        adj -= Math.min(0.25, Number(penalty) || 0.08);
      }
    }
  }

  if (unitEmbeddingsMap && (Array.isArray(preferences.positiveCentroid) || Array.isArray(preferences.negativeCentroid))) {
    const embL = unitEmbeddingsMap.get(candidate.left.unitId);
    const embR = unitEmbeddingsMap.get(candidate.right.unitId);
    if (embL && embR && embL.length === embR.length) {
      const mid = new Float32Array(embL.length);
      let n2 = 0;
      for (let d = 0; d < embL.length; d++) {
        mid[d] = embL[d] + embR[d];
        n2 += mid[d] * mid[d];
      }
      const norm = Math.sqrt(n2);
      if (norm > 1e-8) {
        for (let d = 0; d < mid.length; d++) mid[d] /= norm;
        if (Array.isArray(preferences.positiveCentroid) && preferences.positiveCentroid.length === mid.length) {
          adj += dotProduct(mid, preferences.positiveCentroid) * 0.16;
        }
        if (Array.isArray(preferences.negativeCentroid) && preferences.negativeCentroid.length === mid.length) {
          adj -= dotProduct(mid, preferences.negativeCentroid) * 0.18;
        }
      }
    }
  }

  return Math.max(0, adj);
}

/** Everything you wrote in your days, named as one side of a look. */
export const DAYS = 'days';
function resolveAboutIndices(units, aboutRef) {
  if (!aboutRef) return null;
  const raw = String(aboutRef).trim();
  const normNote = isLinkedNoteRef(raw) ? normalizeLinkedNoteRef(raw) : null;
  const isFolder = isLinkedNoteFolderRef(raw);
  const folderPrefix = isFolder
    ? raw.slice('note-folder:'.length).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    : null;
  const target = normNote || raw;
  const targetLower = sameName(target);
  const folderLower = folderPrefix === '.' ? '' : (folderPrefix ? sameName(folderPrefix) : null);

  const matched = new Set();
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (raw === DAYS) {
      if (u.type === 'memory' && u.provenance === 'human') matched.add(i);
      continue;
    }
    if (isFolder) {
      if (u.type === 'linked-note') {
        const uf = sameName(String(u.folder || ''));
        if (folderLower === '' || uf === folderLower || uf.startsWith(`${folderLower}/`)) {
          matched.add(i);
        }
      }
      continue;
    }
    if (
      u.ref === target ||
      u.unitId === target ||
      u.workId === target ||
      u.textId === target ||
      u.manuscriptId === target ||
      (normNote && u.type === 'linked-note' && sameName(u.ref) === targetLower)
    ) {
      matched.add(i);
    }
  }
  return matched;
}

/**
 * Build ranked candidates for user-requested `between: [refA, refB]`.
 * When either side has multiple extracted paragraphs (e.g., a linked note, manuscript chapter,
 * memory, or whole work), scores paragraph pairs across both sides, skips already-linked notes
 * and excluded keys, and returns up to `limit` distinct pairs.
 */
export async function buildCandidatesBetween(archive, refA, refB, opts = {}) {
  const aRef = isLinkedNoteRef(refA) ? (normalizeLinkedNoteRef(refA) || String(refA || '').trim()) : String(refA || '').trim();
  const bRef = isLinkedNoteRef(refB) ? (normalizeLinkedNoteRef(refB) || String(refB || '').trim()) : String(refB || '').trim();
  if (!aRef || !bRef || aRef === bRef) return [];

  if (isLinkedNoteRef(aRef) && isLinkedNoteRef(bRef) && areTwoNotesDirectlyLinkedSync(opts.archiveDir, archive, aRef, bRef)) {
    return [];
  }

  let extraUnits = [];
  let linkedNotePairs = new Set();
  const needsFolderScan = isLinkedNoteFolderRef(aRef) || isLinkedNoteFolderRef(bRef);
  const needsSpecificNotes = !needsFolderScan && (isLinkedNoteRef(aRef) || isLinkedNoteRef(bRef));
  if (needsFolderScan && (opts.archiveDir || Array.isArray(archive?.linkedNotes))) {
    const ln = await loadLinkedNoteUnits(opts.archiveDir, archive, {
      maxLinkedNoteUnits: opts.maxLinkedNoteUnits,
      mustIncludeRefs: [aRef, bRef],
      useCache: opts.useCache !== false,
    });
    extraUnits = ln.units;
    linkedNotePairs = ln.linkedNotePairs;
  } else if (needsSpecificNotes) {
    extraUnits = await loadSpecificLinkedNoteUnits(opts.archiveDir, archive, [aRef, bRef]);
  }

  const maybeYield = createYieldBudget(12);
  const { units } = await extractArchiveUnitsAsync(archive, {
    ...opts,
    mustIncludeRefs: [aRef, bRef],
    extraUnits,
    maybeYield,
  });
  const idxA = resolveAboutIndices(units, aRef);
  const idxB = resolveAboutIndices(units, bRef);
  const excludeSet = opts.excludeKeys ? new Set(opts.excludeKeys) : null;

  // Fast single-unit path ONLY when both sides map to exactly 1 passage unit
  if (idxA && idxA.size === 1 && idxB && idxB.size === 1) {
    const uA = units[[...idxA][0]];
    const uB = units[[...idxB][0]];
    if (!canPairAcrossWorks(uA, uB, linkedNotePairs)) return [];
    const leftEp = makeEndpoint(uA);
    const rightEp = makeEndpoint(uB);
    const cand = {
      key: unitPairKey(uA, uB),
      signal: 'direct',
      rawScore: 1,
      score: 1,
      lexicalOverlap: Math.round(fastJaccard(new Set(uA.stems), new Set(uB.stems)) * 1000) / 1000,
      semanticScore: 0,
      whyLocal: 'Requested pair',
      features: { requested: true },
      left: leftEp,
      right: rightEp,
    };
    return isExcludedPair(excludeSet, cand) ? [] : [cand];
  }

  // Fallback for direct single-block refs or short memories/notes that did not meet length thresholds for unit extraction
  if ((!idxA || idxA.size === 0) || (!idxB || idxB.size === 0)) {
    const directA = resolveArchiveRefText(archive, aRef, opts.archiveDir || null);
    const directB = resolveArchiveRefText(archive, bRef, opts.archiveDir || null);
    if (directA && directB && directA.type !== 'text' && directB.type !== 'text') {
      const spanForDirect = (d) => {
        const off = d.type === 'linked-note' ? getLinkedNoteBodyOffset(d.text, d.notePath || '') : 0;
        const body = off > 0 ? d.text.slice(off) : d.text;
        const sp = extractVerbatimSpan(body, [], { minWords: 1, maxWords: 40 });
        return { quote: sp.quote, start: off + sp.start, end: off + sp.end };
      };
      const spanA = spanForDirect(directA);
      const spanB = spanForDirect(directB);
      const cand = {
        key: canonicalPairKey(directA.ref, directB.ref),
        signal: 'direct',
        rawScore: 1,
        score: 1,
        lexicalOverlap: 0,
        semanticScore: 0,
        whyLocal: 'Requested pair',
        features: { requested: true },
        left: {
          unitId: directA.ref,
          ref: directA.ref,
          type: directA.type,
          provenance: directA.provenance,
          workId: directA.workId,
          textId: directA.textId || null,
          workTitle: directA.workTitle || directA.workId,
          author: directA.author || 'Unknown',
          year: directA.year ?? null,
          chapterTitle: directA.chapterTitle || directA.ref,
          ...(directA.folder !== undefined ? { folder: directA.folder } : {}),
          ...(directA.notePath ? { notePath: directA.notePath } : {}),
          text: directA.text,
          ...spanA,
        },
        right: {
          unitId: directB.ref,
          ref: directB.ref,
          type: directB.type,
          provenance: directB.provenance,
          workId: directB.workId,
          textId: directB.textId || null,
          workTitle: directB.workTitle || directB.workId,
          author: directB.author || 'Unknown',
          year: directB.year ?? null,
          chapterTitle: directB.chapterTitle || directB.ref,
          ...(directB.folder !== undefined ? { folder: directB.folder } : {}),
          ...(directB.notePath ? { notePath: directB.notePath } : {}),
          text: directB.text,
          ...spanB,
        },
      };
      return isExcludedPair(excludeSet, cand) ? [] : [cand];
    }
    return [];
  }

  // Multi-paragraph chapter, memory, linked note, or work-level between: return up to `limit` top distinct
  // unexcluded passage pairs between the two requested sources!
  const limit = Math.max(1, Number(opts.limit) || 1);
  const embData = await buildUnitEmbeddings(units, { ...opts, useCache: false, maybeYield });
  const listA = [...idxA]
    .sort((i, j) => argumentDensity(units[j].text, units[j].words) - argumentDensity(units[i].text, units[i].words))
    .slice(0, 80);
  const listB = [...idxB]
    .sort((i, j) => argumentDensity(units[j].text, units[j].words) - argumentDensity(units[i].text, units[i].words))
    .slice(0, 80);

  const scored = [];
  let betweenOps = 0;
  for (const a of listA) {
    for (const b of listB) {
      if ((++betweenOps & 127) === 127) await maybeYield();
      if (!canPairAcrossWorks(units[a], units[b], linkedNotePairs)) continue;
      if (units[a].type === 'linked-note' && units[b].type === 'linked-note' && units[a].contentHash === units[b].contentHash) continue;
      const sem = dotProduct(embData.embeddings[a], embData.embeddings[b]);
      const cSim = dotProduct(embData.conceptProfiles[a].conceptUnit, embData.conceptProfiles[b].conceptUnit);
      const sc = sem * 0.55 + cSim * 0.35 + (argumentDensity(units[a].text, units[a].words) + argumentDensity(units[b].text, units[b].words)) * 0.1;
      scored.push({ a, b, sem, cSim, sc });
    }
  }
  if (!scored.length) return [];
  scored.sort((x, y) => y.sc - x.sc);

  const results = [];
  const usedLeft = new Map();
  const usedRight = new Map();
  for (const item of scored) {
    const uA = units[item.a];
    const uB = units[item.b];
    const key = unitPairKey(uA, uB);
    const setA = new Set(uA.stems);
    const setB = new Set(uB.stems);
    const shared = sharedRareStems(setA, setB, embData.idfMap);
    const focus = shared.slice(0, 5).map((x) => x[0]);
    const cand = {
      key,
      signal: 'semantic',
      rawScore: item.sc,
      score: clamp(item.sc, 0, 0.92),
      lexicalOverlap: Math.round(fastJaccard(setA, setB) * 1000) / 1000,
      semanticScore: Math.round(item.sem * 1000) / 1000,
      whyLocal: 'Highest-similarity passage pair between the two requested sources',
      features: { requested: true, sharedTerms: focus },
      left: makeEndpoint(uA, focus),
      right: makeEndpoint(uB, focus),
    };
    if (isExcludedPair(excludeSet, cand)) continue;
    if (limit > 1) {
      const lc = usedLeft.get(uA.unitId) || 0;
      const rc = usedRight.get(uB.unitId) || 0;
      if (lc >= 2 || rc >= 2) continue;
      usedLeft.set(uA.unitId, lc + 1);
      usedRight.set(uB.unitId, rc + 1);
    }
    results.push(cand);
    if (results.length >= limit) break;
  }
  return results;
}

/**
 * Build the single best candidate between two requested archive refs (passages, chapters,
 * notes, memories, or works). Backwards-compatible wrapper over buildCandidatesBetween.
 */
export async function buildCandidateBetween(archive, refA, refB, opts = {}) {
  const list = await buildCandidatesBetween(archive, refA, refB, { ...opts, limit: 1 });
  return list[0] || null;
}

/**
 * Generate ranked, diverse local candidates across an archive.
 * Cooperatively yields to the Node.js event loop inside every heavy pass so HTTP requests
 * stay responsive on large archives. When `isRefExcluded` or `isCandidateExcluded` is provided,
 * excluded passages use independent caps inside every detector and route into `localOnlyCandidates`
 * so excluded notes or books never crowd out allowed ones.
 */
export async function generateCandidates(archive, opts = {}) {
  const t0 = performance.now();
  const maybeYield = createYieldBudget(12);
  const {
    limit = 40,
    about = null,
    excludeKeys = null,
    preferences = null,
    maxPerWorkPair = 4,
    maxPerUnit: maxPerUnitOpt = null,
    signals = null,
    isRefExcluded = null,
    isCandidateExcluded = null,
    localOnlyLimit = 0,
  } = opts;

  const excludeSet = excludeKeys ? new Set(excludeKeys) : null;
  const refExclFn = typeof isRefExcluded === 'function' ? isRefExcluded : null;

  let linkedNoteData = {
    units: [],
    linkedNotePairs: new Set(),
    stats: { notesScanned: 0, cacheHits: 0, selectedUnits: 0, skippedUnits: 0 },
  };
  if (opts.includeLinkedNotes !== false && (opts.archiveDir || Array.isArray(archive?.linkedNotes))) {
    linkedNoteData = await loadLinkedNoteUnits(opts.archiveDir || null, archive, {
      maxLinkedNoteUnits: opts.maxLinkedNoteUnits,
      mustIncludeRefs: about ? [about] : null,
      useCache: opts.useCache !== false,
      isPathExcluded: refExclFn
        ? (relPath) => Boolean(refExclFn({ ref: `note:${relPath}`, type: 'linked-note', notePath: relPath }))
        : null,
    });
  }

  const { units, skippedBlocks } = await extractArchiveUnitsAsync(archive, {
    ...opts,
    mustIncludeRefs: about ? [about] : null,
    extraUnits: linkedNoteData.units,
    maybeYield,
  });

  if (units.length < 2) {
    return {
      candidates: [],
      localOnlyCandidates: [],
      stats: {
        units: units.length,
        skippedBlocks,
        linkedNotes: linkedNoteData.stats,
        rawCandidates: 0,
        returned: 0,
        bySignal: {},
        modelTag: 'none',
        fromCache: false,
        ms: Math.round((performance.now() - t0) * 10) / 10,
      },
    };
  }

  const aboutIndices = about ? resolveAboutIndices(units, about) : null;
  if (about && (!aboutIndices || aboutIndices.size === 0)) {
    return {
      candidates: [],
      localOnlyCandidates: [],
      stats: {
        units: units.length,
        skippedBlocks,
        linkedNotes: linkedNoteData.stats,
        rawCandidates: 0,
        returned: 0,
        bySignal: {},
        modelTag: 'none',
        fromCache: false,
        ms: Math.round((performance.now() - t0) * 10) / 10,
      },
    };
  }

  const embData = await buildUnitEmbeddings(units, { ...opts, maybeYield });

  const stemSets = new Array(units.length);
  const argScores = new Float32Array(units.length);
  const unitEmbeddingsMap = new Map();
  const unitExcluded = refExclFn ? new Uint8Array(units.length) : null;
  for (let i = 0; i < units.length; i++) {
    if ((i & 127) === 127) await maybeYield();
    stemSets[i] = new Set(units[i].stems);
    argScores[i] = argumentDensity(units[i].text, units[i].words);
    unitEmbeddingsMap.set(units[i].unitId, embData.embeddings[i]);
    if (unitExcluded && refExclFn(units[i])) unitExcluded[i] = 1;
  }
  const maxLocalOnly = Math.max(0, Number(localOnlyLimit) || 0);
  const localCap = unitExcluded && maxLocalOnly > 0 ? Math.min(40, Math.max(15, maxLocalOnly * 2)) : 0;
  const ctx = {
    units,
    stemSets,
    argScores,
    embData,
    linkedNotePairs: linkedNoteData.linkedNotePairs,
    maybeYield,
    unitExcluded,
    localCap,
  };

  const enabled = signals ? new Set(signals) : new Set(SIGNAL_KINDS);
  const pools = [];
  const detectorCalls = [
    ['argument-parallel', detectArgumentParallels],
    ['semantic', detectSemanticNeighbors],
    ['rare-phrase', detectRarePhrases],
    ['quotation-allusion', detectQuotationAndAllusion],
    ['question-answer', detectQuestionAnswer],
    ['character-drift', detectCharacterDrift],
    ['memory-echo', detectMemoryAndDraftEchoes],
  ];
  for (const [sigName, fn] of detectorCalls) {
    if (!enabled.has(sigName)) continue;
    await maybeYield();
    const detHits = await fn(ctx, { aboutIndices });
    for (let i = 0; i < detHits.length; i++) pools.push(detHits[i]);
  }
  await maybeYield();

  const isAboutQuestion = Boolean(
    aboutIndices &&
    aboutIndices.size > 0 &&
    [...aboutIndices].every((idx) => units[idx].type === 'annotation' && units[idx].annotationKind === 'question')
  );

  const SIGNAL_SPECIFICITY = {
    'quotation-allusion': 6,
    'question-answer': 5,
    'character-drift': 5,
    'memory-echo': 4,
    'rare-phrase': 3,
    'argument-parallel': 2,
    semantic: 1,
  };
  const mergedByKey = new Map();
  for (let pi = 0; pi < pools.length; pi++) {
    if ((pi & 255) === 255) await maybeYield();
    const cand = pools[pi];
    if (isExcludedPair(excludeSet, cand)) continue;
    const prev = mergedByKey.get(cand.key);
    if (!prev) {
      mergedByKey.set(cand.key, { ...cand, signals: [cand.signal] });
    } else if (!prev.signals.includes(cand.signal)) {
      prev.signals.push(cand.signal);
      // Do not double-boost when built-in `semantic` merely echoes the same concept axes as `argument-parallel`,
      // or when `memory-echo` overlaps `question-answer` on an explicit reader question (keep question-answer's own ranking).
      const redundantSemantic = embData.modelTag === 'builtin-v2' && (
        (cand.signal === 'semantic' && prev.signals.includes('argument-parallel')) ||
        (cand.signal === 'argument-parallel' && prev.signals.includes('semantic'))
      );
      const redundantQuestionEcho = isAboutQuestion && (
        (cand.signal === 'question-answer' || prev.signal === 'question-answer')
      );
      if (redundantQuestionEcho) {
        prev.score = cand.signal === 'question-answer' ? cand.score : prev.score;
      } else if (!redundantSemantic) {
        prev.score = Math.min(0.95, Math.max(prev.score, cand.score) + 0.04);
      } else {
        prev.score = Math.max(prev.score, cand.score);
      }
      const candSpec = SIGNAL_SPECIFICITY[cand.signal] || 0;
      const prevSpec = SIGNAL_SPECIFICITY[prev.signal] || 0;
      if (candSpec > prevSpec || (candSpec === prevSpec && cand.score > prev.rawScore)) {
        prev.signal = cand.signal;
        prev.rawScore = Math.max(prev.rawScore, cand.rawScore);
        prev.whyLocal = `${cand.whyLocal} (+ ${prev.signals.filter((s) => s !== cand.signal).join(', ')})`;
        prev.features = { ...prev.features, ...cand.features };
        prev.left = cand.left;
        prev.right = cand.right;
      }
    }
  }

  const deduped = [];
  let dedupOps = 0;
  for (const cand of mergedByKey.values()) {
    if ((++dedupOps & 255) === 255) await maybeYield();
    let sc = applyPreferenceAdjustments(cand, preferences, unitEmbeddingsMap);
    // When the reader explicitly looks `about` one of their own questions, keep direct `question-answer`
    // passages ahead of looser lexical/memory echoes without saturating scores at a shared ceiling.
    if (isAboutQuestion && cand.signal !== 'question-answer') {
      sc *= 0.82;
    }
    cand.score = Math.round(sc * 10000) / 10000;
    deduped.push(cand);
  }

  const bySignalPool = new Map();
  for (const sig of SIGNAL_KINDS) bySignalPool.set(sig, []);
  for (const cand of deduped) {
    const arr = bySignalPool.get(cand.signal);
    if (arr) arr.push(cand);
  }
  for (const arr of bySignalPool.values()) {
    arr.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
  }

  const selected = [];
  const selectedKeys = new Set();
  const workPairCounts = new Map();
  const unitCounts = new Map();
  const localOnlySelected = [];
  const localOnlyKeys = new Set();
  const localWorkPairCounts = new Map();
  const localUnitCounts = new Map();
  const maxPerUnit = maxPerUnitOpt != null ? maxPerUnitOpt : (units.length >= 80 ? 1 : 2);
  const candExclFn = typeof isCandidateExcluded === 'function' ? isCandidateExcluded : null;
  const checkExcluded = (refExclFn || candExclFn)
    ? (cand) => Boolean(
      (refExclFn && (refExclFn(cand.left) || refExclFn(cand.right))) ||
      (candExclFn && candExclFn(cand))
    )
    : null;

  const tryAcceptLocalOnly = (cand) => {
    if (maxLocalOnly <= 0 || localOnlySelected.length >= maxLocalOnly) return false;
    if (localOnlyKeys.has(cand.key) || !isStrongLocalCandidate(cand)) return false;
    const wp = canonicalPairKey(cand.left.workId, cand.right.workId);
    const wpc = localWorkPairCounts.get(wp) || 0;
    if (!about && wpc >= maxPerWorkPair) return false;
    const lc = localUnitCounts.get(cand.left.unitId) || 0;
    const rc = localUnitCounts.get(cand.right.unitId) || 0;
    if (!about && (lc >= maxPerUnit || rc >= maxPerUnit)) return false;
    localOnlySelected.push(cand);
    localOnlyKeys.add(cand.key);
    localWorkPairCounts.set(wp, wpc + 1);
    localUnitCounts.set(cand.left.unitId, lc + 1);
    localUnitCounts.set(cand.right.unitId, rc + 1);
    return true;
  };

  const tryAccept = (cand) => {
    if (selectedKeys.has(cand.key)) return false;
    if (checkExcluded && checkExcluded(cand)) {
      tryAcceptLocalOnly(cand);
      return false;
    }
    const wp = canonicalPairKey(cand.left.workId, cand.right.workId);
    const wpc = workPairCounts.get(wp) || 0;
    if (!about && wpc >= maxPerWorkPair) return false;
    // Cap per paragraph unitId (not whole chapter ref!) so multi-paragraph chapters aren't bottlenecked.
    const lc = unitCounts.get(cand.left.unitId) || 0;
    const rc = unitCounts.get(cand.right.unitId) || 0;
    if (!about && (lc >= maxPerUnit || rc >= maxPerUnit)) return false;

    selected.push(cand);
    selectedKeys.add(cand.key);
    workPairCounts.set(wp, wpc + 1);
    unitCounts.set(cand.left.unitId, lc + 1);
    unitCounts.set(cand.right.unitId, rc + 1);
    return true;
  };

  const baseSignalOrder = isAboutQuestion
    ? ['question-answer', 'memory-echo', 'rare-phrase', 'quotation-allusion', 'character-drift', 'argument-parallel', 'semantic']
    : ['memory-echo', 'rare-phrase', 'quotation-allusion', 'character-drift', 'question-answer', 'argument-parallel', 'semantic'];
  const sigWeights = preferences && typeof preferences.signalWeights === 'object' ? preferences.signalWeights : null;
  const signalOrder = baseSignalOrder.slice().sort((a, b) => {
    const wa = sigWeights && typeof sigWeights[a] === 'number' ? sigWeights[a] : 1;
    const wb = sigWeights && typeof sigWeights[b] === 'number' ? sigWeights[b] : 1;
    return wb - wa || baseSignalOrder.indexOf(a) - baseSignalOrder.indexOf(b);
  });
  for (let round = 0; round < 8 && selected.length < limit; round++) {
    for (const sig of signalOrder) {
      if (selected.length >= limit) break;
      // Limit lowest-precision broad signals during round-robin so sharp imagery, allusion, and drift fill first
      if (sig === 'semantic' && round >= 2) continue;
      if (sig === 'argument-parallel' && round >= 4) continue;
      const arr = bySignalPool.get(sig) || [];
      while (arr.length > 0) {
        const next = arr.shift();
        if (tryAccept(next)) break;
      }
    }
  }

  deduped.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
  for (const cand of deduped) {
    if (selected.length >= limit && (!checkExcluded || localOnlySelected.length >= maxLocalOnly)) break;
    if (selected.length < limit) {
      tryAccept(cand);
    } else if (checkExcluded && checkExcluded(cand)) {
      tryAcceptLocalOnly(cand);
    }
  }

  selected.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
  localOnlySelected.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));

  const bySignal = {};
  for (const c of selected) bySignal[c.signal] = (bySignal[c.signal] || 0) + 1;

  return {
    candidates: selected,
    localOnlyCandidates: localOnlySelected,
    stats: {
      units: units.length,
      skippedBlocks,
      linkedNotes: linkedNoteData.stats,
      rawCandidates: deduped.length,
      returned: selected.length,
      bySignal,
      modelTag: embData.modelTag,
      fromCache: embData.fromCache,
      ms: Math.round((performance.now() - t0) * 10) / 10,
    },
  };
}
