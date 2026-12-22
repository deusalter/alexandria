// Local semantic embedding engine for Alexandria connections.
// Zero-dependency offline default combining:
//   1) 26 sharp conceptual & argumentative frame axes (detects non-lexical thematic parallels
//      such as Browne's urns <-> Thoreau's furniture even with zero shared content words)
//   2) Corpus-trained distributional Random Indexing (co-occurrence learned locally on the archive)
//   3) Optional opt-in local static embedding table stored in <archive>/.alexandria/models/
//      (strictly off by default; never makes any network call unless the person explicitly requests it)
// All cached vectors live under <archive>/.alexandria/connections-cache.json and can be deleted and rebuilt.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, atomicWriteJson, ensureDir, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { createYieldBudget, fnv1a, normalizeText, stemWord } from './text-utils.mjs';
import { fingerprintUnitsAsync } from './units.mjs';

export const CONCEPT_AXES = [
  {
    id: 'relics-possessions',
    label: 'relics and possessions',
    terms: [
      'urn', 'urns', 'sepulchre', 'sepulcher', 'monument', 'monuments', 'tomb', 'tombs', 'ossuary', 'ossuaries',
      'relic', 'relics', 'conservatory', 'conservatories', 'furniture', 'heirloom', 'inheritance', 'inherit',
      'inherited', 'belonging', 'belongings', 'estate', 'farms', 'farm',
      'barn', 'barns', 'lumber', 'chattel', 'hoard', 'treasure', 'vault', 'vessel', 'vessels',
      'cabinet', 'museum', 'custody', 'storehouse', 'encumber', 'encumbered', 'encumbrance', 'baggage',
      'burden', 'mortgage', 'debt', 'ownership', 'owning', 'accumulate', 'accumulated',
      'embalm', 'embalmed', 'mummy', 'coffin', 'casket', 'pyramids', 'pyramid', 'mausoleum', 'dwelling',
      'shelter', 'carpet', 'curtain', 'chair', 'desk', 'implements', 'cattle', 'hearth',
    ],
  },
  {
    id: 'outlasting-oblivion',
    label: 'outlasting and oblivion',
    terms: [
      'outlast', 'outlasted', 'outlive', 'outlived', 'outworn', 'outrun', 'outruns', 'outwear', 'lifelong',
      'endure', 'endured', 'endurance', 'duration', 'lasting',
      'diuturnity', 'permanence', 'permanent', 'perish', 'perished', 'perishable', 'oblivion', 'antiquity',
      'antiquities', 'antiquate', 'ancient', 'posterity', 'survivor', 'survive', 'survived', 'dust', 'ashes',
      'ruin', 'ruins', 'decay', 'decayed', 'moulder', 'rot', 'rust', 'vanish', 'vanished', 'ephemeral',
      'fleeting', 'transient', 'immortal', 'immortality', 'eternity', 'eternal', 'centuries', 'generations',
      'perpetuity', 'extinct', 'extinguish', 'erased', 'erase', 'efface', 'methuselah', 'opium', 'slough',
      'discard', 'unburden', 'dispose', 'continuation',
    ],
  },
  {
    id: 'writing-memory',
    label: 'writing and memory',
    terms: [
      'memory', 'memories', 'reminiscence', 'remember', 'remembering', 'recollection', 'recall', 'amnesia',
      'writing', 'written', 'script', 'letters', 'alphabet', 'inscription', 'inscribed', 'epitaph', 'record',
      'records', 'register', 'ledger', 'catalog', 'catalogue', 'label', 'labels', 'sign', 'signs', 'symbol',
      'symbols', 'token', 'book', 'books', 'library', 'page', 'pages', 'scroll', 'manuscript', 'tablet',
      'chronicle', 'annals', 'testimony', 'witness', 'footnote', 'margin', 'gloss', 'transcript', 'archive',
      'memoir', 'diary', 'journal', 'notebook', 'pen', 'ink', 'reading', 'reader', 'pharmakon', 'theuth',
      'thamus', 'palimpsest', 'remedy',
    ],
  },
  {
    id: 'forgetting-erasure',
    label: 'forgetting and erasure',
    terms: [
      'forget', 'forgetting', 'forgotten', 'forgetful', 'forgetfulness', 'oblivion', 'amnesia', 'blank', 'blankness', 'unmarked', 'uncharted',
      'erased', 'erase', 'efface', 'nameless', 'unrecorded', 'unwritten', 'obscure', 'obscurity', 'unknown',
      'omission', 'omitted', 'gap', 'missing', 'lost', 'vanish', 'fade', 'faded', 'silence', 'buried',
    ],
  },
  {
    id: 'naming-silence',
    label: 'naming and silence',
    terms: [
      'name', 'names', 'named', 'nameless', 'naming', 'title', 'epithet', 'vocabulary', 'speech', 'spoken',
      'unspeakable', 'unutterable', 'utterance', 'utter', 'voice', 'voices', 'eloquence', 'eloquent', 'rhetoric',
      'rhetorician', 'persuasion', 'persuade', 'tongue', 'language', 'dialect', 'idiom', 'proverb', 'aphorism',
      'silence', 'silent', 'mute', 'dumb', 'hush', 'whisper', 'murmur', 'echo', 'echoes', 'dialogue',
      'discourse', 'taboo', 'forbid', 'forbidden', 'withhold', 'withheld', 'conceal', 'secret', 'secrets',
      'confession', 'translate', 'signify', 'define', 'definition', 'phrase',
    ],
  },
  {
    id: 'measurement-instruments',
    label: 'measurement and instruments',
    terms: [
      'measure', 'measured', 'measurement', 'survey', 'surveyor', 'chart', 'charts', 'map', 'maps', 'compass',
      'quadrant', 'sextant', 'sounding', 'soundings', 'fathom', 'fathoms', 'depth', 'datum', 'level', 'scale',
      'horizon', 'boundary', 'boundaries', 'limit', 'limits', 'circle', 'circles', 'circumference', 'radius',
      'centre', 'center', 'estimate', 'calculate', 'calculation', 'reckon', 'exact', 'precision', 'geometry',
      'line', 'lines', 'instrument', 'contrivance', 'contrivances', 'apparatus', 'clock', 'gauge', 'bottomless',
      'topography', 'chorography', 'latitude', 'longitude', 'meridian',
    ],
  },
  {
    id: 'doubt-mystery',
    label: 'doubt and the unknowable',
    terms: [
      'doubt', 'doubtful', 'uncertain', 'uncertainty', 'certain', 'certainty', 'conjecture', 'conjectural',
      'guess', 'speculation', 'hypothesis', 'theory', 'proof', 'prove', 'evidence', 'verify', 'verified',
      'ignorance', 'ignorant', 'unknown', 'unknowable', 'mystery', 'mysterious', 'enigma', 'riddle', 'puzzle',
      'puzzling', 'inquiry', 'inquire', 'error', 'mistake', 'fallacy', 'infinite', 'infinity', 'fathomless',
      'abyss', 'chasm', 'void', 'paradox', 'antiquarism', 'solution',
    ],
  },
  {
    id: 'maker-creature',
    label: 'maker and creature',
    terms: [
      'create', 'created', 'creation', 'creator', 'maker', 'creature', 'monster', 'daemon', 'fiend', 'wretch',
      'craft', 'craftsman', 'artisan', 'artifice', 'artificial', 'machine', 'machinery', 'engine', 'invention',
      'invent', 'invented', 'inventor', 'design', 'designed', 'architect', 'architecture', 'edifice', 'workshop',
      'laboratory', 'experiment', 'anatomy', 'dissect', 'animate', 'animated', 'spark', 'galvanism', 'alchemy',
      'alchemist', 'prometheus', 'ambition', 'ambitious', 'ardour', 'ardor', 'presumption', 'hubris', 'overreach',
      'abandon', 'abandoned', 'forsake', 'forsaken', 'offspring', 'progeny',
    ],
  },
  {
    id: 'whiteness-light',
    label: 'whiteness, light, and blindness',
    terms: [
      'whiteness', 'white', 'blank', 'blankness', 'pale', 'pallor', 'albino', 'snow', 'fog', 'mist', 'veil',
      'blind', 'blindness', 'dazzle', 'dazzled', 'glare', 'vision', 'sight', 'gaze', 'prism', 'color', 'colour',
      'colorless', 'colourless', 'hue', 'tint', 'light', 'darkness', 'dark', 'shadow', 'shadows', 'gloom',
      'gloomy', 'murk', 'shroud', 'invisible', 'unseen', 'visible', 'beacon', 'lamp', 'lighthouse', 'eclipse',
      'radiance', 'luminous', 'phosphorescence',
    ],
  },
  {
    id: 'mask-illusion',
    label: 'appearance, mask, and illusion',
    terms: [
      'appearance', 'semblance', 'phantom', 'spectre', 'specter', 'ghost', 'illusion', 'mirage', 'delusion',
      'dream', 'dreams', 'mask', 'disguise', 'hollow', 'surface', 'veneer', 'facade', 'mirror', 'reflection',
      'reflect', 'pretend', 'pretence', 'pretense', 'deceive', 'deceived', 'deception', 'paint', 'painted',
      'shadow', 'shadows', 'counterfeit', 'false', 'imposture', 'spectacle', 'theatre', 'theatrical', 'puppet',
    ],
  },
  {
    id: 'solitude-wilderness',
    label: 'solitude and wilderness',
    terms: [
      'solitude', 'solitary', 'lonely', 'loneliness', 'isolated', 'isolation', 'recluse', 'hermit', 'exile',
      'banished', 'outcast', 'wander', 'wanderer', 'wandering', 'sojourner', 'stranger', 'pilgrim', 'pilgrimage',
      'wilderness', 'forest', 'woods', 'jungle', 'pond', 'lake', 'mountain', 'glacier', 'arctic', 'desert',
      'cabin', 'hut', 'retreat', 'sanctuary', 'refuge', 'frontier', 'prairie', 'meadow', 'threshold', 'uninhabited',
    ],
  },
  {
    id: 'voyage-sea',
    label: 'voyage and sea',
    terms: [
      'voyage', 'expedition', 'sail', 'sailing', 'ship', 'ships', 'vessel', 'deck', 'mast', 'masts', 'harbor',
      'harbour', 'port', 'coast', 'shore', 'island', 'ocean', 'sea', 'seas', 'deep', 'current', 'tide', 'tides',
      'drift', 'wreck', 'shipwreck', 'helm', 'rudder', 'anchor', 'keel', 'prow', 'crew', 'sailor', 'mariner',
      'captain', 'harpoon', 'whale', 'whaling', 'leviathan', 'upstream', 'steamboat', 'river',
    ],
  },
  {
    id: 'freedom-conscience',
    label: 'freedom, conscience, and dissent',
    terms: [
      'freedom', 'free', 'liberty', 'independent', 'independence', 'autonomy', 'sovereign', 'sovereignty',
      'slavery', 'slave', 'slaves', 'bondage', 'captive', 'prison', 'prisoner', 'jail', 'chains', 'yoke',
      'obedience', 'obey', 'disobedience', 'disobey', 'rebel', 'rebellion', 'resist', 'resistance', 'refuse',
      'refusal', 'dissent', 'conscience', 'duty', 'obligation', 'justice', 'injustice', 'law', 'laws', 'legal',
      'state', 'government', 'govern', 'citizen', 'tax', 'taxes', 'majority', 'minority', 'democracy',
      'democratic', 'vote', 'statute', 'civil',
    ],
  },
  {
    id: 'empire-greed',
    label: 'empire, greed, and corruption',
    terms: [
      'empire', 'imperial', 'colony', 'colonial', 'conquest', 'conquer', 'conqueror', 'ivory', 'plunder',
      'exploit', 'exploitation', 'tyranny', 'tyrant', 'despot', 'corrupt', 'corruption', 'greed', 'avarice',
      'commerce', 'mercantile', 'profit', 'merchandise', 'company', 'station', 'civilization', 'savage',
      'savages', 'barbarism', 'dominion', 'subjugate', 'rapacity', 'spoil', 'spoils', 'tribute',
    ],
  },
  {
    id: 'economy-simplicity',
    label: 'labor, economy, and simplicity',
    terms: [
      'economy', 'economical', 'labor', 'labour', 'toil', 'toiling', 'drudgery', 'industry', 'wage', 'wages',
      'cost', 'price', 'expense', 'expensive', 'cheap', 'thrift', 'frugal', 'frugality', 'simplicity', 'bare',
      'naked', 'nakedness', 'essential', 'essentials', 'necessary', 'necessity', 'necessaries', 'superfluous',
      'superfluity', 'luxury', 'luxuries', 'ornament', 'finery', 'wealth', 'wealthy', 'rich', 'riches', 'poverty',
      'poor', 'destitute', 'hunger', 'bread', 'clothing', 'garment', 'fuel', 'leisure', 'spend', 'spending',
      'waste', 'wasted', 'account', 'reckoning', 'bargain', 'market', 'buy', 'sell',
    ],
  },
  {
    id: 'conformity-self',
    label: 'self-reliance and conformity',
    terms: [
      'self', 'selfhood', 'individual', 'individuality', 'reliance', 'conformity', 'conform', 'nonconformity',
      'imitate', 'imitation', 'custom', 'customs', 'convention', 'fashion', 'neighbor', 'neighbors', 'neighbour',
      'society', 'public', 'opinion', 'reputation', 'consistency', 'foolish', 'original', 'originality',
      'genius', 'trust', 'integrity', 'character', 'saloons', 'parlor', 'polite', 'respectable',
    ],
  },
  {
    id: 'evolution-descent',
    label: 'evolution, descent, and selection',
    terms: [
      'species', 'variety', 'varieties', 'breed', 'breeding', 'selection', 'descent', 'ancestor', 'ancestors',
      'ancestry', 'lineage', 'hereditary', 'variation', 'variations', 'modify', 'modification', 'adapt',
      'adaptation', 'adapted', 'evolve', 'evolution', 'struggle', 'competition', 'compete', 'survival',
      'extinction', 'instinct', 'instincts', 'geology', 'geological', 'fossil', 'fossils', 'strata',
      'rudimentary', 'embryo', 'embryology', 'morphology', 'affinity', 'affinities', 'organic', 'organism',
      'organisms', 'naturalist', 'naturalists', 'hybrid', 'hybrids', 'sterility', 'dispersal',
    ],
  },
  {
    id: 'nature-wild',
    label: 'organic growth and wild nature',
    terms: [
      'nature', 'natural', 'seed', 'seeds', 'root', 'roots', 'leaf', 'leaves', 'grass', 'tree', 'trees',
      'branch', 'branches', 'blossom', 'flower', 'fruit', 'soil', 'earth', 'bird', 'birds', 'insect', 'insects',
      'animal', 'beast', 'beasts', 'wild', 'wildness', 'plant', 'plants', 'botany', 'forest', 'pond', 'stream',
      'river', 'rain', 'sunlight', 'seasons', 'spring', 'autumn', 'thaw', 'frost', 'ice',
    ],
  },
  {
    id: 'sympathy-alienation',
    label: 'sympathy, kinship, and alienation',
    terms: [
      'sympathy', 'compassion', 'pity', 'mercy', 'charity', 'kindness', 'affection', 'friendship', 'fellowship',
      'comrade', 'comrades', 'brotherhood', 'kinship', 'community', 'alienation', 'estranged', 'estrangement',
      'shunned', 'rejected', 'rejection', 'loathing', 'hatred', 'revenge', 'vengeance', 'abhorrence',
      'deformity', 'ugliness', 'outcast', 'friendless', 'companion', 'companionship', 'benevolence',
    ],
  },
  {
    id: 'love-desire',
    label: 'love, beauty, and worship',
    terms: [
      'love', 'lover', 'beloved', 'beauty', 'beautiful', 'desire', 'longing', 'yearning', 'passion', 'adore',
      'worship', 'idol', 'image', 'divine', 'ecstasy', 'madness', 'wings', 'feathers', 'chariot', 'steed',
      'soul', 'souls', 'virtue', 'temperance', 'delight', 'rapture', 'devotion', 'eros',
    ],
  },
  {
    id: 'obsession-fate',
    label: 'obsession, pursuit, and fate',
    terms: [
      'obsession', 'obsessed', 'monomania', 'madness', 'frenzy', 'delirium', 'mania', 'haunt', 'haunted',
      'dread', 'terror', 'terrible', 'horror', 'horrible', 'awe', 'sublime', 'tempest', 'storm', 'fury',
      'rage', 'wrath', 'hunt', 'chase', 'pursuit', 'pursue', 'quarry', 'prey', 'doom', 'doomed', 'fate',
      'fatal', 'destiny', 'providence', 'omen', 'prophecy', 'curse', 'cursed', 'vengeance', 'monomaniac',
    ],
  },
  {
    id: 'guilt-judgement',
    label: 'guilt, remorse, and judgement',
    terms: [
      'guilt', 'guilty', 'remorse', 'shame', 'sin', 'sins', 'sinner', 'repent', 'repentance', 'confession',
      'torment', 'agony', 'despair', 'anguish', 'punish', 'punishment', 'hell', 'inferno', 'purgatory',
      'paradise', 'judgement', 'judgment', 'condemn', 'condemned', 'mercy', 'pardon', 'forgiveness', 'virtue',
      'vice', 'evil', 'wicked', 'moral', 'immoral', 'devil', 'satan', 'demon',
    ],
  },
  {
    id: 'body-mortality',
    label: 'body, mortality, and burial',
    terms: [
      'body', 'bodies', 'flesh', 'blood', 'bone', 'bones', 'skull', 'skeleton', 'corpse', 'carcass', 'cadaver',
      'grave', 'graves', 'graveyard', 'burial', 'bury', 'buried', 'interment', 'funeral', 'cremation', 'pyre',
      'clay', 'worm', 'worms', 'death', 'dead', 'dying', 'decease', 'disease', 'malady', 'fever', 'plague',
      'sickness', 'infirmity', 'physician', 'medicine', 'cure', 'breath', 'pulse', 'veins', 'sleep', 'slumber',
      'waking', 'awake', 'mortal', 'mortality', 'resurrection', 'decompose', 'dissolution',
    ],
  },
  {
    id: 'art-poetry',
    label: 'art, poetry, and imagination',
    terms: [
      'art', 'artist', 'poetry', 'poet', 'poets', 'poem', 'verse', 'song', 'sing', 'music', 'melody', 'rhythm',
      'muse', 'imagination', 'imaginative', 'metaphor', 'parable', 'fable', 'allegory', 'myth', 'tragedy',
      'epic', 'ode', 'eloquence', 'style', 'genius', 'inspiration', 'inspired', 'compose', 'composition',
      'sculpture', 'statue', 'painting', 'portrait', 'canvas', 'drama', 'actor',
    ],
  },
  {
    id: 'cycles-renewal',
    label: 'cycles, circles, and renewal',
    terms: [
      'circle', 'circles', 'orbit', 'sphere', 'revolution', 'revolve', 'recur', 'recurrence', 'repeat',
      'repetition', 'rhythm', 'interval', 'periodic', 'annual', 'annually', 'renew', 'renewal', 'rebirth',
      'reborn', 'metamorphosis', 'transform', 'transformation', 'transmute', 'slough', 'cast', 'dawn', 'dusk',
      'twilight', 'season', 'seasons', 'spring', 'winter', 'epoch', 'era', 'youth', 'aged', 'hoary', 'origin',
    ],
  },
  {
    id: 'paradox-inversion',
    label: 'paradox and inversion',
    terms: [
      'vain', 'folly', 'irony', 'ironic', 'paradox', 'absurd', 'contrary', 'opposite', 'instead', 'rather',
      'misfortune', 'mistaken', 'deceive', 'deception', 'pretence', 'pretense', 'vainly', 'useless', 'needless',
      'needlessly', 'pointless', 'reverse', 'inverted', 'exchange', 'master', 'servant', 'keeper', 'captive',
      'barter', 'forfeit', 'surrender', 'sacrifice', 'beware', 'lest', 'whereas', 'nevertheless', 'nonetheless',
    ],
  },
];

const CONCEPT_DIM = CONCEPT_AXES.length; // 26 sharp axes
const SUB_AXIS_DIM = 52; // 2 sub-buckets per concept axis
const DIST_DIM = 96; // corpus-trained distributional Random Indexing dims
export const EMBEDDING_DIM = CONCEPT_DIM + SUB_AXIS_DIM + DIST_DIM; // 174 total

const STEM_TO_AXES = new Map();
for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
  const axis = CONCEPT_AXES[ai];
  for (const term of axis.terms) {
    const raw = normalizeText(term).replace(/[^a-z]/g, '');
    const st = stemWord(raw);
    for (const key of new Set([raw, st])) {
      if (!key || key.length < 3) continue;
      let list = STEM_TO_AXES.get(key);
      if (!list) {
        list = [];
        STEM_TO_AXES.set(key, list);
      }
      if (!list.some((x) => x.axisIdx === ai)) {
        const subBucket = ai * 2 + (fnv1a(key) & 1);
        list.push({ axisIdx: ai, subBucket });
      }
    }
  }
}

/**
 * Compute cosine similarity (dot product of L2-normalized Float32Arrays).
 */
export function dotProduct(a, b) {
  const n = a.length < b.length ? a.length : b.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += a[i] * b[i];
  return sum;
}

/**
 * Extract the 26-dim length-normalized conceptual profile of a unit's stems.
 * Uses distinct-term density per sqrt(words) so long wandering paragraphs do not saturate every axis.
 */
export function computeConceptProfile(stems, idfMap = null, wordCountVal = 60) {
  const vec = new Float32Array(CONCEPT_DIM);
  const sub = new Float32Array(SUB_AXIS_DIM);
  const matchedByAxis = Array.from({ length: CONCEPT_DIM }, () => new Set());

  for (let i = 0; i < stems.length; i++) {
    const st = stems[i];
    const hits = STEM_TO_AXES.get(st);
    if (!hits) continue;
    const w = idfMap ? (idfMap.get(st) || 1.2) : 1.0;
    for (let h = 0; h < hits.length; h++) {
      const { axisIdx, subBucket } = hits[h];
      const repeatPenalty = matchedByAxis[axisIdx].has(st) ? 0.2 : 1.0;
      matchedByAxis[axisIdx].add(st);
      vec[axisIdx] += w * repeatPenalty;
      sub[subBucket] += w * repeatPenalty * 0.65;
    }
  }

  // Normalize by sqrt(passage length) so crisp focused passages outscore sprawling unfocused blocks,
  // and keep only axes with genuine density.
  const lenScale = 1 / Math.sqrt(Math.max(24, wordCountVal));
  const paradoxIdx = CONCEPT_AXES.length - 1;
  for (let ai = 0; ai < CONCEPT_DIM; ai++) {
    const distinct = matchedByAxis[ai].size;
    if (distinct === 0) continue;
    const isParadox = ai === paradoxIdx;
    const mult = distinct >= 3 ? 1.5 : distinct === 2 ? 1.2 : (isParadox ? 0.85 : 0.45);
    vec[ai] = vec[ai] * mult * lenScale;
  }

  let norm2 = 0;
  for (let i = 0; i < CONCEPT_DIM; i++) norm2 += vec[i] * vec[i];
  const conceptNorm = Math.sqrt(norm2);
  const conceptUnit = new Float32Array(CONCEPT_DIM);
  if (conceptNorm > 1e-8) {
    for (let i = 0; i < CONCEPT_DIM; i++) conceptUnit[i] = vec[i] / conceptNorm;
  }

  return {
    conceptUnit,
    conceptRaw: vec,
    subRaw: sub,
    conceptNorm,
    matchedCounts: matchedByAxis.map((s) => s.size),
  };
}

function termBasis(stem) {
  const h1 = fnv1a(stem + '#1');
  const h2 = fnv1a(stem + '#2');
  return {
    idx: [
      h1 % DIST_DIM,
      (h1 >>> 8) % DIST_DIM,
      h2 % DIST_DIM,
      (h2 >>> 8) % DIST_DIM,
    ],
    sgn: [
      (h1 >>> 16) & 1 ? 1 : -1,
      (h1 >>> 17) & 1 ? 1 : -1,
      (h2 >>> 16) & 1 ? 1 : -1,
      (h2 >>> 17) & 1 ? 1 : -1,
    ],
  };
}

/**
 * Train local distributional word vectors on the archive's own passages using
 * sliding-window Random Indexing (zero dependencies, deterministic, linear time,
 * cooperatively yields to the event loop on large archives).
 */
async function trainArchiveDistributionalVectors(units, stemDf, totalUnits, maybeYield = null) {
  const maxDf = Math.max(4, Math.floor(totalUnits * 0.4));
  const vocab = [];
  for (const [st, df] of stemDf) {
    if (df >= 2 && df <= maxDf) vocab.push([st, df]);
  }
  vocab.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const capped = vocab.slice(0, 4500);

  const basisCache = new Map();
  const wordVecs = new Map();
  for (let vi = 0; vi < capped.length; vi++) {
    if (maybeYield && (vi & 511) === 511) await maybeYield();
    const st = capped[vi][0];
    basisCache.set(st, termBasis(st));
    wordVecs.set(st, new Float32Array(DIST_DIM));
  }

  const WINDOW = 3;
  for (let ui = 0; ui < units.length; ui++) {
    if (maybeYield && (ui & 63) === 63) await maybeYield();
    const stems = units[ui].contextStems || units[ui].stems;
    const len = Math.min(stems.length, 100);
    for (let i = 0; i < len; i++) {
      const vec = wordVecs.get(stems[i]);
      if (!vec) continue;
      const lo = i > WINDOW ? i - WINDOW : 0;
      const hi = i + WINDOW < len ? i + WINDOW : len - 1;
      for (let j = lo; j <= hi; j++) {
        if (i === j) continue;
        const basis = basisCache.get(stems[j]);
        if (!basis) continue;
        const distWeight = 1 / (1 + Math.abs(i - j));
        vec[basis.idx[0]] += basis.sgn[0] * distWeight;
        vec[basis.idx[1]] += basis.sgn[1] * distWeight;
        vec[basis.idx[2]] += basis.sgn[2] * distWeight;
        vec[basis.idx[3]] += basis.sgn[3] * distWeight;
      }
    }
  }

  let normOps = 0;
  for (const vec of wordVecs.values()) {
    if (maybeYield && (++normOps & 511) === 511) await maybeYield();
    let n2 = 0;
    for (let d = 0; d < DIST_DIM; d++) n2 += vec[d] * vec[d];
    const norm = Math.sqrt(n2);
    if (norm > 1e-8) {
      for (let d = 0; d < DIST_DIM; d++) vec[d] /= norm;
    }
  }

  return wordVecs;
}

/**
 * Optional local static embedding model loader (JSON quantized word vectors stored under
 * <archive>/.alexandria/models/<modelName>.json). Strictly opt-in; never touches the network
 * unless `fetchLocalEmbeddingModel` is explicitly invoked by the person.
 */
export async function loadLocalModelTable(archiveDir, modelName) {
  if (!archiveDir || !modelName) return null;
  const safeName = String(modelName).replace(/[^a-z0-9._-]/gi, '');
  if (!safeName) return null;
  const modelPath = safeResolve(archiveDir, '.alexandria', 'models', `${safeName}.json`);
  let raw;
  try {
    raw = await fs.readFile(modelPath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.vectors || typeof parsed.dim !== 'number') {
    return null;
  }
  const hash = crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 16);
  const dim = Math.max(8, Math.min(512, Math.floor(parsed.dim)));
  const scale = typeof parsed.scale === 'number' && parsed.scale > 0 ? parsed.scale : 1;
  const table = new Map();
  for (const [word, arr] of Object.entries(parsed.vectors)) {
    if (!Array.isArray(arr) || arr.length !== dim) continue;
    const f = new Float32Array(dim);
    for (let i = 0; i < dim; i++) f[i] = Number(arr[i]) * scale;
    table.set(word.toLowerCase(), f);
  }
  return table.size > 0 ? { dim, table, name: safeName, hash, license: parsed.license || 'unknown' } : null;
}

/**
 * Explicitly fetch and verify a small permissively licensed static embedding model ONCE
 * on direct user request, saving into <archive>/.alexandria/models/<modelName>.json.
 * Requires a valid 64-character SHA-256 checksum. Never called automatically.
 */
export async function fetchLocalEmbeddingModel(archiveDir, { url, name, sha256, license = 'MIT', fetchImpl = fetch } = {}) {
  if (!archiveDir) throw new Error('archiveDir is required.');
  if (!url || typeof url !== 'string' || !/^https:\/\//i.test(url)) {
    throw new Error('Embedding model URL must be an HTTPS URL.');
  }
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256.trim())) {
    throw new Error('A 64-character SHA-256 checksum is required to verify the embedding model.');
  }
  const safeName = String(name || 'local-static').replace(/[^a-z0-9._-]/gi, '');
  if (!safeName) throw new Error('Invalid model name.');

  const res = await fetchImpl(url);
  if (!res || !res.ok) {
    throw new Error(`Failed to fetch embedding model (${res?.status || 'network error'}).`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const actual = crypto.createHash('sha256').update(buf).digest('hex');
  if (actual.toLowerCase() !== sha256.trim().toLowerCase()) {
    throw new Error('Embedding model checksum verification failed.');
  }
  const parsed = JSON.parse(buf.toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || !parsed.vectors || typeof parsed.dim !== 'number') {
    throw new Error('Embedding model file has an invalid format.');
  }
  parsed.license = parsed.license || license;
  const modelsDir = safeResolve(archiveDir, '.alexandria', 'models');
  await ensureDir(modelsDir);
  const dest = safeResolve(modelsDir, `${safeName}.json`);
  await atomicWriteJson(dest, parsed);
  return { name: safeName, path: dest, dim: parsed.dim, vocabSize: Object.keys(parsed.vectors).length, sha256: actual, license: parsed.license };
}

/**
 * Compute full semantic embeddings, concept profiles, and IDF maps for all archive units.
 * Optionally uses/updates a rebuildable disk cache at `<archive>/.alexandria/connections-cache.json`
 * and optionally blends an opt-in local static model or injected `embedProvider`.
 */
export async function buildUnitEmbeddings(units, opts = {}) {
  const {
    archiveDir = null,
    useCache = true,
    localModelName = null,
    embedProvider = null,
  } = opts;

  const N = units.length;
  const maybeYield = opts.maybeYield || createYieldBudget(12);
  const stemDf = new Map();
  const workSetsByStem = new Map();

  for (let i = 0; i < N; i++) {
    if ((i & 127) === 127) await maybeYield();
    const u = units[i];
    const seen = new Set(u.contextStems || u.stems);
    for (const st of seen) {
      stemDf.set(st, (stemDf.get(st) || 0) + 1);
      let ws = workSetsByStem.get(st);
      if (!ws) {
        ws = new Set();
        workSetsByStem.set(st, ws);
      }
      ws.add(u.workId);
    }
  }

  const totalWorks = Math.max(1, new Set(units.map((u) => u.workId)).size);
  const idfMap = new Map();
  let idfOps = 0;
  for (const [st, df] of stemDf) {
    if ((++idfOps & 1023) === 1023) await maybeYield();
    const wdf = workSetsByStem.get(st)?.size || 1;
    const idf = Math.log(1 + (N + 1) / (df + 1)) * (0.65 + 0.35 * Math.log(1 + (totalWorks + 1) / (wdf + 1)));
    idfMap.set(st, idf);
  }

  // Load optional local model table BEFORE checking cache so missing, newly installed,
  // or replaced models always invalidate stale cache entries cleanly.
  const localTable = (!embedProvider && archiveDir && localModelName)
    ? await loadLocalModelTable(archiveDir, localModelName)
    : null;

  const fingerprint = await fingerprintUnitsAsync(units, maybeYield);
  const modelTag = embedProvider
    ? 'custom-provider'
    : (localTable ? `${localTable.name}:${localTable.hash}` : 'builtin-v2');
  const cachePath = archiveDir ? safeResolve(archiveDir, '.alexandria', 'connections-cache.json') : null;

  if (useCache && cachePath && !embedProvider) {
    try {
      const cached = await readJsonIfExists(cachePath, null);
      if (
        cached &&
        cached.version === 4 &&
        cached.fingerprint === fingerprint &&
        cached.modelTag === modelTag &&
        typeof cached.dim === 'number' &&
        typeof cached.embeddingsB64 === 'string' &&
        typeof cached.conceptsB64 === 'string' &&
        typeof cached.conceptNormsB64 === 'string' &&
        typeof cached.matchedCountsB64 === 'string'
      ) {
        const dim = cached.dim;
        const embBuf = Buffer.from(cached.embeddingsB64, 'base64');
        const allEmb = new Float32Array(embBuf.buffer, embBuf.byteOffset, embBuf.byteLength / 4);
        const cpBuf = Buffer.from(cached.conceptsB64, 'base64');
        const allCp = new Float32Array(cpBuf.buffer, cpBuf.byteOffset, cpBuf.byteLength / 4);
        const normBuf = Buffer.from(cached.conceptNormsB64, 'base64');
        const allNorms = new Float32Array(normBuf.buffer, normBuf.byteOffset, normBuf.byteLength / 4);
        const mcBuf = Buffer.from(cached.matchedCountsB64, 'base64');
        const allMc = new Uint8Array(mcBuf.buffer, mcBuf.byteOffset, mcBuf.byteLength);
        if (
          allEmb.length === N * dim &&
          allCp.length === N * CONCEPT_DIM &&
          allNorms.length === N &&
          allMc.length === N * CONCEPT_DIM
        ) {
          const embeddings = new Array(N);
          const conceptProfiles = new Array(N);
          for (let i = 0; i < N; i++) {
            if ((i & 511) === 511) await maybeYield();
            embeddings[i] = allEmb.subarray(i * dim, (i + 1) * dim);
            conceptProfiles[i] = {
              conceptUnit: allCp.subarray(i * CONCEPT_DIM, (i + 1) * CONCEPT_DIM),
              conceptNorm: allNorms[i],
              matchedCounts: allMc.subarray(i * CONCEPT_DIM, (i + 1) * CONCEPT_DIM),
            };
          }
          return {
            embeddings,
            conceptProfiles,
            stemDf,
            workSetsByStem,
            idfMap,
            dim,
            modelTag,
            fromCache: true,
          };
        }
      }
    } catch {
      // Cache is rebuildable; ignore corrupt cache and recompute.
    }
  }

  let externalVectors = null;
  if (typeof embedProvider === 'function' && N > 0) {
    externalVectors = await embedProvider(units.map((u) => u.contextText || u.text));
  }

  const distWordVecs = N > 0 ? await trainArchiveDistributionalVectors(units, stemDf, N, maybeYield) : new Map();

  const extraDim = externalVectors && externalVectors[0]
    ? externalVectors[0].length
    : (localTable ? localTable.dim : 0);
  const totalDim = EMBEDDING_DIM + extraDim;

  const flatEmb = new Float32Array(N * totalDim);
  const flatCp = new Float32Array(N * CONCEPT_DIM);
  const flatNorms = new Float32Array(N);
  const flatMatched = new Uint8Array(N * CONCEPT_DIM);
  const embeddings = new Array(N);
  const conceptProfiles = new Array(N);

  for (let i = 0; i < N; i++) {
    if ((i & 63) === 63) await maybeYield();
    const u = units[i];
    const embStems = u.contextStems || u.stems;
    const cp = computeConceptProfile(embStems, idfMap, u.words);
    flatCp.set(cp.conceptUnit, i * CONCEPT_DIM);
    flatNorms[i] = cp.conceptNorm;
    const mcBase = i * CONCEPT_DIM;
    for (let ai = 0; ai < CONCEPT_DIM; ai++) {
      const c = cp.matchedCounts[ai];
      flatMatched[mcBase + ai] = c > 255 ? 255 : c;
    }
    conceptProfiles[i] = {
      conceptUnit: flatCp.subarray(mcBase, mcBase + CONCEPT_DIM),
      conceptNorm: cp.conceptNorm,
      matchedCounts: flatMatched.subarray(mcBase, mcBase + CONCEPT_DIM),
    };

    const dist = new Float32Array(DIST_DIM);
    const seenCounts = new Map();
    for (let k = 0; k < embStems.length; k++) {
      const st = embStems[k];
      const wv = distWordVecs.get(st);
      if (!wv) continue;
      const c = (seenCounts.get(st) || 0) + 1;
      seenCounts.set(st, c);
      const tfw = (1 / Math.sqrt(c)) * (idfMap.get(st) || 1.0);
      for (let d = 0; d < DIST_DIM; d++) dist[d] += wv[d] * tfw;
    }
    let dn2 = 0;
    for (let d = 0; d < DIST_DIM; d++) dn2 += dist[d] * dist[d];
    const dNorm = Math.sqrt(dn2);
    if (dNorm > 1e-8) {
      for (let d = 0; d < DIST_DIM; d++) dist[d] /= dNorm;
    }

    let extraVec = null;
    if (externalVectors && externalVectors[i]) {
      extraVec = Float32Array.from(externalVectors[i]);
      let en2 = 0;
      for (let d = 0; d < extraVec.length; d++) en2 += extraVec[d] * extraVec[d];
      const en = Math.sqrt(en2);
      if (en > 1e-8) for (let d = 0; d < extraVec.length; d++) extraVec[d] /= en;
    } else if (localTable) {
      const acc = new Float32Array(localTable.dim);
      let hits = 0;
      for (let k = 0; k < u.tokens.length; k++) {
        const v = localTable.table.get(u.tokens[k]) || localTable.table.get(u.stems[k]);
        if (!v) continue;
        const w = idfMap.get(u.stems[k]) || 1.0;
        for (let d = 0; d < localTable.dim; d++) acc[d] += v[d] * w;
        hits++;
      }
      if (hits > 0) {
        let en2 = 0;
        for (let d = 0; d < localTable.dim; d++) en2 += acc[d] * acc[d];
        const en = Math.sqrt(en2);
        if (en > 1e-8) {
          for (let d = 0; d < localTable.dim; d++) acc[d] /= en;
          extraVec = acc;
        }
      }
    }

    const base = i * totalDim;
    for (let d = 0; d < CONCEPT_DIM; d++) flatEmb[base + d] = cp.conceptUnit[d] * 0.65;

    let sn2 = 0;
    for (let d = 0; d < SUB_AXIS_DIM; d++) sn2 += cp.subRaw[d] * cp.subRaw[d];
    const sNorm = Math.sqrt(sn2);
    if (sNorm > 1e-8) {
      for (let d = 0; d < SUB_AXIS_DIM; d++) flatEmb[base + CONCEPT_DIM + d] = (cp.subRaw[d] / sNorm) * 0.25;
    }

    for (let d = 0; d < DIST_DIM; d++) flatEmb[base + CONCEPT_DIM + SUB_AXIS_DIM + d] = dist[d] * 0.55;

    if (extraVec) {
      for (let d = 0; d < extraVec.length; d++) flatEmb[base + EMBEDDING_DIM + d] = extraVec[d] * 0.85;
    }

    let fn2 = 0;
    for (let d = 0; d < totalDim; d++) {
      const val = flatEmb[base + d];
      fn2 += val * val;
    }
    const fNorm = Math.sqrt(fn2);
    if (fNorm > 1e-8) {
      for (let d = 0; d < totalDim; d++) flatEmb[base + d] /= fNorm;
    }
    embeddings[i] = flatEmb.subarray(base, base + totalDim);
  }

  // Persist compact packed binary-in-base64 rebuildable cache (much faster & smaller than JSON arrays!)
  if (useCache && cachePath && !embedProvider && N > 0) {
    try {
      await ensureDir(path.dirname(cachePath));
      await maybeYield();
      const payload = {
        version: 4,
        fingerprint,
        modelTag,
        dim: totalDim,
        unitRefs: units.map((u) => [u.ref, u.workId || '', u.textId || '', u.type || '']),
        embeddingsB64: Buffer.from(flatEmb.buffer, flatEmb.byteOffset, flatEmb.byteLength).toString('base64'),
        conceptsB64: Buffer.from(flatCp.buffer, flatCp.byteOffset, flatCp.byteLength).toString('base64'),
        conceptNormsB64: Buffer.from(flatNorms.buffer, flatNorms.byteOffset, flatNorms.byteLength).toString('base64'),
        matchedCountsB64: Buffer.from(flatMatched.buffer, flatMatched.byteOffset, flatMatched.byteLength).toString('base64'),
      };
      await atomicWriteFile(cachePath, JSON.stringify(payload), 'utf8');
    } catch {
      // Cache write failure is non-fatal.
    }
  }

  return {
    embeddings,
    conceptProfiles,
    stemDf,
    workSetsByStem,
    idfMap,
    dim: totalDim,
    modelTag,
    fromCache: false,
  };
}
