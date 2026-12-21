// Multi-signal local candidate generator for Alexandria connections.
// Surfaces non-trivial cross-archive passage pairs cheaply and deterministically:
//   1. argument-parallel   — cross-work aphoristic/conceptual parallels with LOW shared surface words
//   2. semantic            — dense semantic embedding neighbors (conceptual + archive distributional + opt-in local model)
//   3. rare-phrase         — high-IDF content bigrams and skip-bigrams (distinctive imagery, not common words)
//   4. quotation-allusion  — verbatim/near-verbatim echoes and substantive shared classical/literary allusions
//   5. question-answer     — a real question in a note, memory, draft, or book answered/engaged in another book
//   6. character-drift     — a character's trait/stance shifting between distant chapters of a book or manuscript
//   7. memory-echo         — your own memory, note, or manuscript draft echoing a book passage (or each other)

import {
  canonicalPairKey,
  countWords,
  extractVerbatimSpan,
  normalizeText,
  splitSentencesWithOffsets,
  stemWord,
  STOP_WORDS,
} from './text-utils.mjs';
import { extractArchiveUnits, resolveArchiveRefText } from './units.mjs';
import { buildUnitEmbeddings, CONCEPT_AXES, dotProduct } from './embeddings.mjs';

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

// Rhetorical / argumentative markers indicating a passage makes a general claim, paradox, or inversion.
const ARGUMENT_MARKERS_RE = /\b(?:never|always|rather|instead|in vain|for this reason|therefore|hence|thus|yet|though|although|whereas|better if|more easily|less than|more than|not so much|nothing but|we cannot|men are|most men|what we|they who|those who|the truth is|the secret|all things|no antidote|misfortune|vanity|folly|mistake|illusion|paradox)\b/gi;

// Assertive / explanatory markers indicating a passage answers or diagnoses a question.
const ANSWER_MARKERS_RE = /\b(?:because|therefore|hence|thus|the reason|for this reason|means that|signifies|consists in|is nothing but|depends on|arises from|explains|shows that|proves|rather|in truth|the answer|not .* but|indeed|in fact)\b/gi;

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
  'The', 'This', 'That', 'These', 'Those', 'There', 'Here', 'When', 'Where', 'While', 'What', 'Which', 'Who',
  'Why', 'How', 'Then', 'Thus', 'Yet', 'But', 'And', 'For', 'Nor', 'Not', 'Now', 'All', 'Some', 'Many', 'Most',
  'Each', 'Every', 'Such', 'Only', 'Even', 'Still', 'After', 'Before', 'During', 'Since', 'Until', 'Upon',
  'Into', 'From', 'With', 'Without', 'Within', 'Under', 'Over', 'Between', 'Through', 'Though', 'Although',
  'Because', 'However', 'Therefore', 'Indeed', 'Perhaps', 'Surely', 'Truly', 'Alas', 'Behold', 'Come', 'Look',
  'Well', 'Yes', 'No', 'Oh', 'Ah', 'My', 'Our', 'Your', 'His', 'Her', 'Its', 'Their', 'One', 'Two', 'Three',
  'First', 'Second', 'Third', 'Chapter', 'Canto', 'Book', 'Part', 'Letter', 'Section', 'Note', 'God', 'Lord',
  'Heaven', 'Hell', 'Earth', 'Nature', 'Time', 'Death', 'Life', 'Truth', 'Love', 'Man', 'Men', 'King', 'Queen',
  'Sir', 'Mr', 'Mrs', 'Miss', 'Doctor', 'Captain', 'Professor', 'Saint', 'Father', 'Mother', 'Brother', 'Sister',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'England', 'English', 'France', 'French', 'London', 'Paris', 'Rome', 'Roman', 'Greece', 'Greek', 'Europe',
  'America', 'American', 'Africa', 'African', 'India', 'Indian', 'Geneva', 'Scotland', 'Ireland', 'Italy',
  'Italian', 'Germany', 'German', 'Spain', 'Spanish', 'Egypt', 'Egyptian', 'Congo', 'Thames', 'Atlantic',
  'Pacific', 'Nantucket', 'Concord', 'Walden', 'Massachusetts', 'New', 'Old', 'North', 'South', 'East', 'West',
  'California', 'Virginia', 'Boston', 'Baltimore', 'Charleston', 'Orleans', 'Mannahatta', 'Manhattan',
  'Brooklyn', 'Texas', 'Ohio', 'Missouri', 'Mississippi', 'Hudson', 'Canada', 'Mexico', 'Russia', 'China',
  'Japan', 'Peru', 'Brazil', 'Greenland', 'Iceland', 'Alps', 'Rhine', 'Danube', 'Nile', 'Jordan', 'Tiber',
  'Christian', 'Bible', 'Scripture', 'Latin', 'Hebrew', 'Pequod', 'Whale', 'White', 'Great', 'Good',
  'Cook', 'Voyages', 'Nature', 'History', 'Science', 'Poetry', 'Philosophy', 'Soul', 'Body', 'Spirit',
]);

function clamp01(v) {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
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

function argumentDensity(text, wc) {
  if (wc < 18) return 0;
  const s = String(text || '');
  const matches = s.match(ARGUMENT_MARKERS_RE);
  const markerRate = matches ? Math.min(1, matches.length / 3.5) : 0;
  const clausePunct = (s.match(/[;:—–]/g) || []).length;
  const clauseScore = Math.min(1, clausePunct / 3) * 0.3;
  // Crisp essayistic / aphoristic length sweet spot (25..220 words); penalize sprawling 450+ word blocks
  let lenScore = 0.1;
  if (wc >= 28 && wc <= 220) lenScore = 0.35;
  else if (wc >= 18 && wc <= 320) lenScore = 0.24;
  return Math.min(1, markerRate * 0.62 + clauseScore + lenScore);
}

function answerDensity(text, wc, argD) {
  if (wc < 16) return 0;
  const s = String(text || '');
  const matches = s.match(ANSWER_MARKERS_RE);
  const mScore = matches ? Math.min(1, matches.length / 1.8) : 0;
  const qCount = (s.match(/\?/g) || []).length;
  if (qCount >= 2 && mScore < 0.35) return 0.1;
  return Math.min(1, mScore * 0.68 + argD * 0.32);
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
    ref: unit.ref,
    type: unit.type,
    provenance: unit.provenance,
    workId: unit.workId,
    textId: unit.textId || null,
    workTitle: unit.workTitle,
    author: unit.author,
    year: unit.year ?? null,
    chapterTitle: unit.chapterTitle,
    text: unit.text,
    quote: span.quote,
    start: (unit.charOffset || 0) + span.start,
    end: (unit.charOffset || 0) + span.end,
  };
}

function canPairAcrossWorks(uA, uB) {
  if (uA.unitId === uB.unitId || uA.ref === uB.ref) return false;
  if (uA.workId === uB.workId) return false;
  if (uA.type === 'annotation' && (uA.targetRef === uB.ref || uA.sourceWorkId === uB.workId)) return false;
  if (uB.type === 'annotation' && (uB.targetRef === uA.ref || uB.sourceWorkId === uA.workId)) return false;
  return true;
}

// ============================================================================
// Detector 1: Argumentative / Conceptual Parallels (low surface word overlap!)
// ============================================================================
function detectArgumentParallels(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData } = ctx;
  const { conceptProfiles, embeddings, idfMap } = embData;
  const N = units.length;

  const PER_WORK_CAP = 20;
  const axisPostings = [];

  for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
    if (ai === PARADOX_AXIS_IDX) continue;
    const byWork = new Map();
    for (let i = 0; i < N; i++) {
      if (argScores[i] < 0.34 || units[i].words > 420) continue;
      const cp = conceptProfiles[i];
      const val = cp.conceptUnit[ai];
      if (val < 0.34 || cp.matchedCounts[ai] < 2) continue;
      const paradoxBoost = PARADOX_AXIS_IDX >= 0 ? cp.conceptUnit[PARADOX_AXIS_IDX] * 0.22 : 0;
      const rank = val * (0.55 + argScores[i] * 0.5 + paradoxBoost) * Math.min(1.3, cp.conceptNorm * 0.8 + 0.4);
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
    if (merged.length >= 2) axisPostings.push(merged.slice(0, 150));
  }

  // Keep lightweight hits first; materialize quotes ONLY for top ~120!
  const hits = [];
  const seen = new Set();

  for (let pi = 0; pi < axisPostings.length; pi++) {
    const list = axisPostings[pi];
    for (let p = 0; p < list.length; p++) {
      const a = list[p].i;
      const uA = units[a];
      const cpA = conceptProfiles[a];
      for (let q = p + 1; q < list.length; q++) {
        const b = list[q].i;
        if (aboutIndices && !aboutIndices.has(a) && !aboutIndices.has(b)) continue;
        const uB = units[b];
        if (!canPairAcrossWorks(uA, uB)) continue;

        const key = canonicalPairKey(uA.ref, uB.ref);
        if (seen.has(key)) continue;

        const cSim = dotProduct(cpA.conceptUnit, conceptProfiles[b].conceptUnit);
        if (cSim < 0.52) continue;

        const sharedAxes = topSharedAxes(cpA, conceptProfiles[b]);
        const strongPrimaryAxis = sharedAxes.length >= 1 && sharedAxes[0].prod >= 0.34;
        if (sharedAxes.length < 2 && !strongPrimaryAxis && cSim < 0.72) continue;

        const lex = fastJaccard(stemSets[a], stemSets[b]);
        const semSim = dotProduct(embeddings[a], embeddings[b]);
        const avgArg = (argScores[a] + argScores[b]) * 0.5;
        const nonLexBonus = lex < 0.06 ? 0.08 : (lex < 0.14 ? 0.03 : -0.08);
        const multiAxisBonus = Math.min(0.12, (sharedAxes.length - 1) * 0.06);

        // Calibrated to [0, 0.96]
        const score = clamp01(cSim * 0.44 + semSim * 0.22 + avgArg * 0.2 + multiAxisBonus + nonLexBonus);
        if (score < 0.58) continue;

        seen.add(key);
        hits.push({ key, a, b, score, cSim, semSim, lex, avgArg, sharedAxes });
      }
    }
  }

  hits.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : 1));
  return hits.slice(0, 120).map((h) => {
    const axisLabels = h.sharedAxes.slice(0, 3).map((x) => x.label);
    const focusTerms = h.sharedAxes.slice(0, 2).flatMap((x) => CONCEPT_AXES[x.axisIdx].terms.slice(0, 28));
    return {
      key: h.key,
      signal: 'argument-parallel',
      rawScore: h.score,
      score: h.score,
      lexicalOverlap: Math.round(h.lex * 1000) / 1000,
      semanticScore: Math.round(h.semSim * 1000) / 1000,
      whyLocal: `Parallel argument across ${axisLabels.join(' and ')} with distinct vocabularies`,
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
function detectSemanticNeighbors(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData } = ctx;
  const { embeddings, conceptProfiles, idfMap, dim } = embData;
  const N = units.length;
  if (N < 2) return [];

  const hits = [];
  const seen = new Set();

  if (aboutIndices && aboutIndices.size > 0 && aboutIndices.size <= 40) {
    for (const a of aboutIndices) {
      const embA = embeddings[a];
      const top = [];
      for (let b = 0; b < N; b++) {
        if (!canPairAcrossWorks(units[a], units[b])) continue;
        const sim = dotProduct(embA, embeddings[b]);
        if (sim < 0.42) continue;
        top.push({ b, sim });
      }
      top.sort((x, y) => y.sim - x.sim);
      for (const { b, sim } of top.slice(0, 25)) {
        const key = canonicalPairKey(units[a].ref, units[b].ref);
        if (seen.has(key)) continue;
        seen.add(key);
        const lex = fastJaccard(stemSets[a], stemSets[b]);
        const sharedAxes = topSharedAxes(conceptProfiles[a], conceptProfiles[b]);
        const score = clamp01(sim * 0.8 + Math.min(0.12, sharedAxes.length * 0.04) - (lex > 0.35 ? 0.1 : 0));
        hits.push({ key, a, b, sim, lex, sharedAxes, score });
      }
    }
  } else {
    const buckets = new Map();
    const PER_WORK_BUCKET_CAP = 10;

    for (let i = 0; i < N; i++) {
      if (units[i].words < 22 || units[i].words > 420) continue;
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

    for (const byWork of buckets.values()) {
      if (byWork.size < 2) continue;
      const pool = [];
      for (const list of byWork.values()) {
        list.sort((a, b) => b.mag - a.mag);
        for (let k = 0; k < Math.min(PER_WORK_BUCKET_CAP, list.length); k++) pool.push(list[k]);
      }
      pool.sort((a, b) => b.mag - a.mag);
      const capped = pool.slice(0, 100);

      for (let p = 0; p < capped.length; p++) {
        const a = capped[p].i;
        for (let q = p + 1; q < capped.length; q++) {
          const b = capped[q].i;
          if (!canPairAcrossWorks(units[a], units[b])) continue;
          const key = canonicalPairKey(units[a].ref, units[b].ref);
          if (seen.has(key)) continue;

          const sim = dotProduct(embeddings[a], embeddings[b]);
          if (sim < 0.56) continue;

          const lex = fastJaccard(stemSets[a], stemSets[b]);
          const sharedAxes = topSharedAxes(conceptProfiles[a], conceptProfiles[b]);
          const score = clamp01(sim * 0.76 + (argScores[a] + argScores[b]) * 0.08 + (lex < 0.12 ? 0.04 : 0));
          if (score < 0.54) continue;

          seen.add(key);
          hits.push({ key, a, b, sim, lex, sharedAxes, score });
        }
      }
    }
  }

  hits.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : 1));
  return hits.slice(0, 100).map((h) => {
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
        ? `Semantic proximity around ${h.sharedAxes.slice(0, 2).map((x) => x.label).join(' and ')}`
        : 'Semantic proximity in local embedding space',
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
// Detector 3: Rare-Phrase & Skip-Bigram Imagery Overlap
// ============================================================================
function detectRarePhrases(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, embData } = ctx;
  const { embeddings, idfMap } = embData;
  const N = units.length;
  if (N < 2) return [];

  const phrasePostings = new Map();
  const phraseWorks = new Map();
  const phraseSurface = new Map();

  const maxPossibleIdf = Math.log(1 + (N + 1) / 3);
  const minRareIdf = Math.min(2.4, Math.max(1.15, maxPossibleIdf * 0.62));

  for (let i = 0; i < N; i++) {
    const u = units[i];
    const stems = u.stems;
    const tokens = u.tokens;
    const seenInUnit = new Set();
    const len = Math.min(stems.length, 130);

    for (let k = 0; k < len; k++) {
      const s1 = stems[k];
      if ((idfMap.get(s1) || 0) < minRareIdf) continue;
      for (let d = 1; d <= 2 && k + d < len; d++) {
        const s2 = stems[k + d];
        if (s1 === s2 || (idfMap.get(s2) || 0) < minRareIdf) continue;
        const pk = d === 1 ? `${s1}_${s2}` : (s1 < s2 ? `${s1}~${s2}` : `${s2}~${s1}`);
        if (seenInUnit.has(pk)) continue;
        seenInUnit.add(pk);

        let list = phrasePostings.get(pk);
        if (!list) {
          list = [];
          phrasePostings.set(pk, list);
          phraseWorks.set(pk, new Set());
          phraseSurface.set(pk, `${tokens[k]} ${d === 1 ? '' : '… '}${tokens[k + d]}`);
        }
        if (list.length < 32) list.push(i);
        phraseWorks.get(pk).add(u.workId);
      }
    }
  }

  const pairAcc = new Map();
  for (const [pk, list] of phrasePostings) {
    const workCount = phraseWorks.get(pk).size;
    if (workCount < 2 || list.length > 26 || workCount > 5) continue;
    const isAdjacent = pk.includes('_');
    const [s1, s2] = pk.split(/[_~]/);
    const rarity = ((idfMap.get(s1) || 2) + (idfMap.get(s2) || 2)) * (isAdjacent ? 1.35 : 0.9) / Math.log2(2 + list.length);

    for (let p = 0; p < list.length; p++) {
      const a = list[p];
      for (let q = p + 1; q < list.length; q++) {
        const b = list[q];
        if (aboutIndices && !aboutIndices.has(a) && !aboutIndices.has(b)) continue;
        if (!canPairAcrossWorks(units[a], units[b])) continue;

        const key = canonicalPairKey(units[a].ref, units[b].ref);
        let acc = pairAcc.get(key);
        if (!acc) {
          acc = { key, a, b, raritySum: 0, phrases: [], stems: new Set() };
          pairAcc.set(key, acc);
        }
        acc.raritySum += rarity;
        if (acc.phrases.length < 4) acc.phrases.push(phraseSurface.get(pk));
        acc.stems.add(s1);
        acc.stems.add(s2);
      }
    }
  }

  const minSingleRarity = Math.min(6.8, minRareIdf * 2.2);
  const hits = [];
  for (const acc of pairAcc.values()) {
    const sem = dotProduct(embeddings[acc.a], embeddings[acc.b]);
    if (acc.phrases.length < 2 && (acc.raritySum < minSingleRarity || sem < 0.34)) continue;
    if (sem < 0.22) continue;
    const normRarity = Math.min(1, acc.raritySum / Math.max(6, minRareIdf * 5.8));
    const score = clamp01(normRarity * 0.52 + sem * 0.42);
    if (score < 0.45) continue;
    hits.push({ ...acc, sem, score });
  }

  hits.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : 1));
  return hits.slice(0, 90).map((h) => {
    const lex = fastJaccard(stemSets[h.a], stemSets[h.b]);
    const focus = [...h.stems];
    return {
      key: h.key,
      signal: 'rare-phrase',
      rawScore: h.raritySum,
      score: h.score,
      lexicalOverlap: Math.round(lex * 1000) / 1000,
      semanticScore: Math.round(h.sem * 1000) / 1000,
      whyLocal: `Rare phrase imagery overlap: ${h.phrases.slice(0, 3).join('; ')}`,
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
// Detector 4: Quotation, Near-Verbatim Echo & Substantive Allusion
// ============================================================================
function detectQuotationAndAllusion(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData } = ctx;
  const { embeddings, conceptProfiles } = embData;
  const N = units.length;
  if (N < 2) return [];

  const hits = [];
  const seen = new Set();

  // 4A. 4-gram content-word shingles for direct/near-verbatim quotations & echoes
  const shinglePostings = new Map();
  for (let i = 0; i < N; i++) {
    const stems = units[i].stems;
    if (stems.length < 4) continue;
    const localSeen = new Set();
    const lim = Math.min(stems.length - 3, 130);
    for (let k = 0; k < lim; k++) {
      const sh = `${stems[k]} ${stems[k + 1]} ${stems[k + 2]} ${stems[k + 3]}`;
      if (localSeen.has(sh)) continue;
      localSeen.add(sh);
      let list = shinglePostings.get(sh);
      if (!list) {
        list = [];
        shinglePostings.set(sh, list);
      }
      if (list.length < 12) list.push(i);
    }
  }

  for (const [sh, list] of shinglePostings) {
    if (list.length < 2 || list.length > 8) continue;
    for (let p = 0; p < list.length; p++) {
      const a = list[p];
      for (let q = p + 1; q < list.length; q++) {
        const b = list[q];
        if (aboutIndices && !aboutIndices.has(a) && !aboutIndices.has(b)) continue;
        if (!canPairAcrossWorks(units[a], units[b])) continue;
        const key = canonicalPairKey(units[a].ref, units[b].ref);
        if (seen.has(key)) continue;
        seen.add(key);

        const sem = dotProduct(embeddings[a], embeddings[b]);
        const score = clamp01(0.76 + sem * 0.2);
        hits.push({ key, a, b, sem, score, kind: 'echo', label: sh, focus: sh.split(' ') });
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
    if (found.size === 0) continue;
    const arg = argScores[i];
    if (arg < 0.24 && u.provenance === 'book') continue;
    for (const fig of found) {
      let list = allusionPostings.get(fig);
      if (!list) {
        list = [];
        allusionPostings.set(fig, list);
      }
      list.push({ i, arg });
    }
  }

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

    for (let p = 0; p < pool.length; p++) {
      const a = pool[p].i;
      for (let q = p + 1; q < pool.length; q++) {
        const b = pool[q].i;
        if (aboutIndices && !aboutIndices.has(a) && !aboutIndices.has(b)) continue;
        if (!canPairAcrossWorks(units[a], units[b])) continue;
        const key = canonicalPairKey(units[a].ref, units[b].ref);
        if (seen.has(key)) continue;

        const sem = dotProduct(embeddings[a], embeddings[b]);
        const cSim = dotProduct(conceptProfiles[a].conceptUnit, conceptProfiles[b].conceptUnit);
        if (sem < 0.32 && cSim < 0.35) continue;

        seen.add(key);
        const avgArg = (pool[p].arg + pool[q].arg) * 0.5;
        const score = clamp01(0.36 + sem * 0.28 + cSim * 0.16 + avgArg * 0.18);
        if (score < 0.5) continue;
        hits.push({ key, a, b, sem, score, kind: 'allusion', label: fig, focus: [fig] });
      }
    }
  }

  hits.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : 1));
  return hits.slice(0, 90).map((h) => ({
    key: h.key,
    signal: 'quotation-allusion',
    rawScore: h.score,
    score: h.score,
    lexicalOverlap: Math.round(fastJaccard(stemSets[h.a], stemSets[h.b]) * 1000) / 1000,
    semanticScore: Math.round(h.sem * 1000) / 1000,
    whyLocal: h.kind === 'echo'
      ? `Direct quotation or verbal echo ("${h.label}")`
      : `Shared allusion to "${h.label}" turned toward related questions`,
    features: h.kind === 'echo' ? { kind: 'echo', shingle: h.label } : { kind: 'allusion', figure: h.label },
    left: makeEndpoint(units[h.a], h.focus),
    right: makeEndpoint(units[h.b], h.focus),
  }));
}

// ============================================================================
// Detector 5: Question Asked (Note / Memory / Draft / Book) -> Answered in Book
// ============================================================================
function extractSubstantiveQuestions(unit) {
  if (!unit.text.includes('?')) return [];
  const sentences = splitSentencesWithOffsets(unit.text);
  const qs = [];
  for (const s of sentences) {
    if (!s.text.endsWith('?') && !s.text.endsWith('?”') && !s.text.endsWith('?"')) continue;
    const wc = countWords(s.text);
    if (wc < 6 || wc > 40) continue;
    if (/^(?:what|who|why|how|really|indeed|is it|are you|do you|did you|can you)\b[^a-z]*\?$/i.test(s.text.trim())) {
      continue;
    }
    qs.push(s);
  }
  return qs;
}

function detectQuestionAnswer(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData } = ctx;
  const { embeddings, conceptProfiles, idfMap } = embData;
  const N = units.length;
  if (N < 2) return [];

  const questionUnits = [];
  const answerUnits = [];

  for (let i = 0; i < N; i++) {
    const u = units[i];
    const qs = extractSubstantiveQuestions(u);
    const isExplicitQuestionNote = u.type === 'annotation' && u.annotationKind === 'question';
    if (qs.length > 0 || isExplicitQuestionNote) {
      const isHuman = u.provenance === 'human';
      questionUnits.push({
        i,
        question: qs[0] ? qs[0].text : u.text,
        questionSpan: qs[0] ? { quote: qs[0].text, start: qs[0].start, end: qs[0].end } : null,
        priority: isHuman ? 1.18 : 0.96,
      });
    }
    if (u.provenance === 'book' && u.words >= 20 && u.words <= 360) {
      const ad = answerDensity(u.text, u.words, argScores[i]);
      if (ad >= 0.32) answerUnits.push({ i, ad });
    }
  }

  if (questionUnits.length === 0 || answerUnits.length === 0) return [];

  const ansByStem = new Map();
  const ansByAxis = Array.from({ length: CONCEPT_AXES.length }, () => []);
  for (const ans of answerUnits) {
    const cp = conceptProfiles[ans.i];
    for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
      if (cp.conceptUnit[ai] >= 0.34) ansByAxis[ai].push(ans);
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
      if (list.length < 32) list.push(ans);
    }
  }
  for (let ai = 0; ai < ansByAxis.length; ai++) {
    ansByAxis[ai].sort((a, b) => b.ad - a.ad);
    ansByAxis[ai] = ansByAxis[ai].slice(0, 100);
  }

  questionUnits.sort((a, b) => b.priority - a.priority || units[b.i].words - units[a.i].words);
  const activeQuestions = aboutIndices
    ? questionUnits.filter((q) => aboutIndices.has(q.i)).concat(questionUnits.slice(0, 35))
    : questionUnits.slice(0, 110);

  const hits = [];
  const seen = new Set();

  for (const qItem of activeQuestions) {
    const qi = qItem.i;
    const qUnit = units[qi];
    const qCp = conceptProfiles[qi];

    const candidateAns = new Map();
    for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
      if (qCp.conceptUnit[ai] < 0.28) continue;
      for (const ans of ansByAxis[ai]) candidateAns.set(ans.i, ans.ad);
    }
    for (const st of stemSets[qi]) {
      const list = ansByStem.get(st);
      if (list) for (const ans of list) candidateAns.set(ans.i, ans.ad);
    }

    const bestForQ = [];
    for (const [aiIdx, ad] of candidateAns) {
      if (aboutIndices && !aboutIndices.has(qi) && !aboutIndices.has(aiIdx)) continue;
      if (!canPairAcrossWorks(qUnit, units[aiIdx])) continue;

      const sem = dotProduct(embeddings[qi], embeddings[aiIdx]);
      const cSim = dotProduct(qCp.conceptUnit, conceptProfiles[aiIdx].conceptUnit);
      if (sem < 0.36 && cSim < 0.44) continue;

      const shared = sharedRareStems(stemSets[qi], stemSets[aiIdx], idfMap);
      const rareBoost = Math.min(0.14, shared.slice(0, 3).reduce((s, x) => s + x[1], 0) / 34);
      const score = clamp01((sem * 0.38 + cSim * 0.26 + ad * 0.2 + rareBoost) * qItem.priority);
      if (score < 0.5) continue;
      bestForQ.push({ aiIdx, ad, sem, score, shared });
    }

    bestForQ.sort((a, b) => b.score - a.score);
    for (const hit of bestForQ.slice(0, 2)) {
      const key = canonicalPairKey(qUnit.ref, units[hit.aiIdx].ref);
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

  hits.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : 1));
  return hits.slice(0, 90).map((h) => ({
    key: h.key,
    signal: 'question-answer',
    rawScore: h.score,
    score: h.score,
    lexicalOverlap: Math.round(fastJaccard(stemSets[h.a], stemSets[h.b]) * 1000) / 1000,
    semanticScore: Math.round(h.sem * 1000) / 1000,
    whyLocal: units[h.a].provenance === 'human'
      ? `Question in ${units[h.a].workTitle} directly engaged by ${units[h.b].workTitle}`
      : `Question in ${units[h.a].workTitle} answered or reframed in ${units[h.b].workTitle}`,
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
// Detector 6: Character Trait / Stance Drift Between Chapters
// ============================================================================
function extractMentionedNames(text, declaredNames = [], knownNames = null) {
  const names = new Map(); // name -> { placeLike: bool, agentLike: bool, declared: bool }
  const s = String(text || '');

  const placePrepRe = /\b(?:in|into|from|near|across|toward|towards|throughout|through)\s+$/i;
  const agentNextRe = /^\s*(?:,|'s|’s)?\s*(?:said|replied|cried|spoke|answered|looked|felt|thought|knew|had|was|were|would|could|did|seemed|stood|sat|turned|began|became|grew|walked|told|asked|whispered|muttered|exclaimed|loved|hated|feared|desired|resolved|laughed|wandered|cursed|shunned)\b/i;

  for (const rawName of declaredNames) {
    const first = String(rawName || '').trim().split(/\s+/)[0];
    if (first && first.length >= 3) {
      const re = new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
      if (re.test(s)) names.set(first, { placeLike: false, agentLike: true, declared: true });
    }
  }

  // Match capitalized words; allow sentence-initial words when they are already known mid-sentence names
  // or immediately act as grammatical subjects of character verbs.
  const re = /\b([A-Z][a-z]{3,16})\b/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const w = m[1];
    if (NON_CHARACTER_CAPS.has(w)) continue;
    const before = s.slice(Math.max(0, m.index - 18), m.index);
    const after = s.slice(m.index + w.length, Math.min(s.length, m.index + w.length + 28));
    const isSentenceStart = m.index === 0 || /[.!?]["'”’)\]]*\s+$/.test(before);
    const agentLike = agentNextRe.test(after);
    const placeLike = !isSentenceStart && placePrepRe.test(before);

    if (isSentenceStart && !agentLike && !(knownNames && knownNames.has(w))) continue;

    const prev = names.get(w);
    if (!prev) {
      names.set(w, { placeLike, agentLike, declared: false });
    } else {
      prev.agentLike = prev.agentLike || agentLike;
      prev.placeLike = prev.placeLike && placeLike;
    }
  }
  return names;
}

function computeTraitVector(stems) {
  const vec = new Float32Array(TRAIT_DIMENSIONS.length);
  let total = 0;
  for (const st of stems) {
    const dims = TRAIT_STEM_MAP.get(st);
    if (!dims) continue;
    for (const d of dims) {
      vec[d] += 1;
      total += 1;
    }
  }
  if (total === 0) return { vec, total: 0 };
  let n2 = 0;
  for (let i = 0; i < vec.length; i++) n2 += vec[i] * vec[i];
  const norm = Math.sqrt(n2) || 1;
  for (let i = 0; i < vec.length; i++) vec[i] /= norm;
  return { vec, total };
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

function detectCharacterDrift(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, embData } = ctx;
  const { embeddings } = embData;

  const byWork = new Map();
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.type !== 'block' && u.type !== 'chapter') continue;
    if (u.chapterCount < 2 || u.words < 14) continue;
    // Skip poetry anthologies unless the manuscript explicitly declares characters
    if (u.form === 'verse' && (!u.declaredCharacters || u.declaredCharacters.length === 0)) continue;
    // Skip frontmatter extract sections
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
    // Pass 1: discover mid-sentence & agentive names in this work so sentence-initial mentions are also captured
    const knownNames = new Set();
    for (const i of indices) {
      const u = units[i];
      const pass1 = extractMentionedNames(u.text, u.declaredCharacters || []);
      for (const [n, info] of pass1) {
        if (info.declared || info.agentLike || !info.placeLike) knownNames.add(n);
      }
    }

    const charMentions = new Map();
    const charStats = new Map(); // name -> { total, agentCount, placeCount, declared }
    for (const i of indices) {
      const u = units[i];
      const names = extractMentionedNames(u.text, u.declaredCharacters || [], knownNames);
      if (names.size === 0) continue;
      const { vec, total } = computeTraitVector(u.stems);
      for (const [name, info] of names) {
        let st = charStats.get(name);
        if (!st) {
          st = { total: 0, agentCount: 0, placeCount: 0, declared: info.declared };
          charStats.set(name, st);
        }
        st.total++;
        if (info.agentLike) st.agentCount++;
        if (info.placeLike) st.placeCount++;
        if (info.declared) st.declared = true;
        if (total < 2) continue;
        let list = charMentions.get(name);
        if (!list) {
          list = [];
          charMentions.set(name, list);
        }
        list.push({ i, chapterIdx: u.chapterIdx, vec, total });
      }
    }

    for (const [name, mentions] of charMentions) {
      const st = charStats.get(name);
      const isDeclared = st && st.declared;
      // Filter out places (mostly preceded by in/from/to and rarely acting as grammatical agent)
      if (!isDeclared) {
        if (st.placeCount > st.agentCount * 2 && st.placeCount >= 2) continue;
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
          if (polarShift < 0.25 || contrast < 0.36) continue;
          const domE = dominantTrait(e.vec);
          const domL = dominantTrait(l.vec);
          if (!domE || !domL || domE.idx === domL.idx) continue;

          const distNorm = Math.min(1, (l.chapterIdx - e.chapterIdx) / Math.max(2, chSpan));
          const isHumanMs = units[e.i].provenance === 'human';
          const score = clamp01(0.36 + contrast * 0.44 + distNorm * 0.08 + (isHumanMs ? 0.08 : 0));
          if (!bestPair || score > bestPair.score) {
            bestPair = { e, l, score, bestShift, domE, domL };
          }
        }
      }

      if (bestPair) {
        const { e, l, score, bestShift, domE, domL } = bestPair;
        const key = canonicalPairKey(units[e.i].ref, units[l.i].ref);
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({ key, a: e.i, b: l.i, score, name, workId, bestShift, domE, domL, chDist: l.chapterIdx - e.chapterIdx });
      }
    }
  }

  hits.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : 1));
  return hits.slice(0, 60).map((h) => {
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
      whyLocal: `${h.name} shifts from ${fromLabel} (${units[h.a].chapterTitle}) to ${toLabel} (${units[h.b].chapterTitle})`,
      features: {
        character: h.name,
        fromTrait: fromLabel,
        toTrait: toLabel,
        chapterDistance: h.chDist,
        workId: h.workId,
      },
      left: makeEndpoint(units[h.a], [h.name]),
      right: makeEndpoint(units[h.b], [h.name]),
    };
  });
}

// ============================================================================
// Detector 7: Your Memory / Notes / Draft Echoing a Book Passage
// ============================================================================
function detectMemoryAndDraftEchoes(ctx, { aboutIndices = null } = {}) {
  const { units, stemSets, argScores, embData } = ctx;
  const { embeddings, conceptProfiles, idfMap } = embData;
  const N = units.length;

  const humanIndices = [];
  const bookIndices = [];
  for (let i = 0; i < N; i++) {
    if (units[i].provenance === 'human' || units[i].provenance === 'correspondent') {
      humanIndices.push(i);
    } else {
      bookIndices.push(i);
    }
  }
  if (humanIndices.length === 0) return [];

  const bookByAxis = Array.from({ length: CONCEPT_AXES.length }, () => []);
  const bookByStem = new Map();
  for (const bi of bookIndices) {
    const cp = conceptProfiles[bi];
    for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
      if (cp.conceptUnit[ai] >= 0.34) bookByAxis[ai].push({ i: bi, val: cp.conceptUnit[ai] });
    }
    for (const st of stemSets[bi]) {
      if ((idfMap.get(st) || 0) < 2.6) continue;
      let list = bookByStem.get(st);
      if (!list) {
        list = [];
        bookByStem.set(st, list);
      }
      if (list.length < 36) list.push(bi);
    }
  }
  for (let ai = 0; ai < bookByAxis.length; ai++) {
    bookByAxis[ai].sort((a, b) => b.val - a.val);
    bookByAxis[ai] = bookByAxis[ai].slice(0, 120);
  }

  const hits = [];
  const seen = new Set();

  for (const hi of humanIndices) {
    const hUnit = units[hi];
    const hEmb = embeddings[hi];
    const hCp = conceptProfiles[hi];

    const targetPool = new Set();
    for (let ai = 0; ai < CONCEPT_AXES.length; ai++) {
      if (hCp.conceptUnit[ai] < 0.22) continue;
      for (const item of bookByAxis[ai]) targetPool.add(item.i);
    }
    for (const st of stemSets[hi]) {
      const list = bookByStem.get(st);
      if (list) for (const bi of list) targetPool.add(bi);
    }
    for (const otherHi of humanIndices) {
      if (otherHi !== hi && units[otherHi].workId !== hUnit.workId) targetPool.add(otherHi);
    }

    const scored = [];
    for (const ti of targetPool) {
      if (aboutIndices && !aboutIndices.has(hi) && !aboutIndices.has(ti)) continue;
      if (!canPairAcrossWorks(hUnit, units[ti])) continue;
      const sem = dotProduct(hEmb, embeddings[ti]);
      const cSim = dotProduct(hCp.conceptUnit, conceptProfiles[ti].conceptUnit);
      if (sem < 0.35 && cSim < 0.42) continue;

      const shared = sharedRareStems(stemSets[hi], stemSets[ti], idfMap);
      const rareBonus = Math.min(0.16, shared.slice(0, 3).reduce((s, x) => s + x[1], 0) / 30);
      const argBonus = argScores[ti] * 0.1;
      const score = clamp01(sem * 0.46 + cSim * 0.28 + rareBonus + argBonus + 0.08);
      if (score < 0.48) continue;
      scored.push({ ti, sem, score, shared });
    }

    scored.sort((a, b) => b.score - a.score);
    for (const hit of scored.slice(0, 4)) {
      const key = canonicalPairKey(hUnit.ref, units[hit.ti].ref);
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

  hits.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : 1));
  return hits.slice(0, 100).map((h) => {
    const tUnit = units[h.a];
    const hUnit = units[h.b];
    const lex = fastJaccard(stemSets[h.a], stemSets[h.b]);
    const sharedAxes = topSharedAxes(conceptProfiles[h.b], conceptProfiles[h.a]);
    const hKindLabel = hUnit.type === 'memory'
      ? 'Your memory'
      : (hUnit.type === 'chapter' ? `Your draft (${hUnit.workTitle})` : 'Your note');
    return {
      key: h.key,
      signal: 'memory-echo',
      rawScore: h.score,
      score: h.score,
      lexicalOverlap: Math.round(lex * 1000) / 1000,
      semanticScore: Math.round(h.sem * 1000) / 1000,
      whyLocal: sharedAxes.length
        ? `${hKindLabel} echoes ${tUnit.workTitle} around ${sharedAxes.slice(0, 2).map((x) => x.label).join(' and ')}`
        : `${hKindLabel} echoes ${tUnit.workTitle}`,
      features: {
        humanType: hUnit.type,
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

function resolveAboutIndices(units, aboutRef) {
  if (!aboutRef) return null;
  const target = String(aboutRef).trim();
  const matched = new Set();
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (
      u.ref === target ||
      u.unitId === target ||
      u.workId === target ||
      u.textId === target ||
      u.manuscriptId === target
    ) {
      matched.add(i);
    }
  }
  return matched;
}

/**
 * Build a direct candidate for user-requested `between: [refA, refB]`.
 */
export async function buildCandidateBetween(archive, refA, refB, opts = {}) {
  const aRef = String(refA || '').trim();
  const bRef = String(refB || '').trim();
  if (!aRef || !bRef || aRef === bRef) return null;

  const directA = resolveArchiveRefText(archive, aRef);
  const directB = resolveArchiveRefText(archive, bRef);

  const units = extractArchiveUnits(archive, opts);
  const idxA = resolveAboutIndices(units, aRef);
  const idxB = resolveAboutIndices(units, bRef);

  if (directA && directB && directA.type !== 'text' && directB.type !== 'text') {
    const uA = units.find((u) => u.ref === aRef);
    const uB = units.find((u) => u.ref === bRef);
    const leftEp = uA
      ? makeEndpoint(uA)
      : {
          unitId: directA.ref,
          ref: directA.ref,
          type: directA.type,
          provenance: directA.provenance,
          workId: directA.workId,
          textId: directA.textId || null,
          workTitle: directA.workId,
          author: directA.provenance === 'human' ? 'You' : 'Unknown',
          year: null,
          chapterTitle: directA.ref,
          text: directA.text,
          ...extractVerbatimSpan(directA.text, [], { minWords: 4, maxWords: 40 }),
        };
    const rightEp = uB
      ? makeEndpoint(uB)
      : {
          unitId: directB.ref,
          ref: directB.ref,
          type: directB.type,
          provenance: directB.provenance,
          workId: directB.workId,
          textId: directB.textId || null,
          workTitle: directB.workId,
          author: directB.provenance === 'human' ? 'You' : 'Unknown',
          year: null,
          chapterTitle: directB.ref,
          text: directB.text,
          ...extractVerbatimSpan(directB.text, [], { minWords: 4, maxWords: 40 }),
        };

    return {
      key: canonicalPairKey(leftEp.ref, rightEp.ref),
      signal: 'direct',
      rawScore: 1,
      score: 1,
      lexicalOverlap: 0,
      semanticScore: 0,
      whyLocal: 'Requested pair',
      features: { requested: true },
      left: leftEp,
      right: rightEp,
    };
  }

  if (!idxA || idxA.size === 0 || !idxB || idxB.size === 0) return null;
  const embData = await buildUnitEmbeddings(units, opts);

  const listA = [...idxA].sort((i, j) => argumentDensity(units[j].text, units[j].words) - argumentDensity(units[i].text, units[i].words)).slice(0, 80);
  const listB = [...idxB].sort((i, j) => argumentDensity(units[j].text, units[j].words) - argumentDensity(units[i].text, units[i].words)).slice(0, 80);

  let best = null;
  for (const a of listA) {
    for (const b of listB) {
      if (units[a].ref === units[b].ref) continue;
      const sem = dotProduct(embData.embeddings[a], embData.embeddings[b]);
      const cSim = dotProduct(embData.conceptProfiles[a].conceptUnit, embData.conceptProfiles[b].conceptUnit);
      const sc = sem * 0.55 + cSim * 0.35 + (argumentDensity(units[a].text, units[a].words) + argumentDensity(units[b].text, units[b].words)) * 0.1;
      if (!best || sc > best.sc) best = { a, b, sem, cSim, sc };
    }
  }
  if (!best) return null;
  const setA = new Set(units[best.a].stems);
  const setB = new Set(units[best.b].stems);
  const shared = sharedRareStems(setA, setB, embData.idfMap);
  const focus = shared.slice(0, 5).map((x) => x[0]);
  return {
    key: canonicalPairKey(units[best.a].ref, units[best.b].ref),
    signal: 'semantic',
    rawScore: best.sc,
    score: clamp01(best.sc),
    lexicalOverlap: Math.round(fastJaccard(setA, setB) * 1000) / 1000,
    semanticScore: Math.round(best.sem * 1000) / 1000,
    whyLocal: 'Strongest passage pair between the two requested sources',
    features: { requested: true, sharedTerms: focus },
    left: makeEndpoint(units[best.a], focus),
    right: makeEndpoint(units[best.b], focus),
  };
}

/**
 * Generate ranked, diverse local candidates across an archive.
 */
export async function generateCandidates(archive, opts = {}) {
  const t0 = performance.now();
  const {
    limit = 40,
    about = null,
    excludeKeys = null,
    preferences = null,
    maxPerWorkPair = 4,
    maxPerUnit = 2,
    signals = null,
  } = opts;

  const units = extractArchiveUnits(archive, opts);
  if (units.length < 2) {
    return {
      candidates: [],
      stats: {
        units: units.length,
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
      stats: {
        units: units.length,
        rawCandidates: 0,
        returned: 0,
        bySignal: {},
        modelTag: 'none',
        fromCache: false,
        ms: Math.round((performance.now() - t0) * 10) / 10,
      },
    };
  }

  const embData = await buildUnitEmbeddings(units, opts);

  // Precompute per-unit stem Sets and argumentDensity ONCE so all detectors stay O(N).
  const stemSets = new Array(units.length);
  const argScores = new Float32Array(units.length);
  const unitEmbeddingsMap = new Map();
  for (let i = 0; i < units.length; i++) {
    stemSets[i] = new Set(units[i].stems);
    argScores[i] = argumentDensity(units[i].text, units[i].words);
    unitEmbeddingsMap.set(units[i].unitId, embData.embeddings[i]);
  }
  const ctx = { units, stemSets, argScores, embData };

  const enabled = signals ? new Set(signals) : new Set(SIGNAL_KINDS);
  const pools = [];
  if (enabled.has('argument-parallel')) pools.push(...detectArgumentParallels(ctx, { aboutIndices }));
  if (enabled.has('semantic')) pools.push(...detectSemanticNeighbors(ctx, { aboutIndices }));
  if (enabled.has('rare-phrase')) pools.push(...detectRarePhrases(ctx, { aboutIndices }));
  if (enabled.has('quotation-allusion')) pools.push(...detectQuotationAndAllusion(ctx, { aboutIndices }));
  if (enabled.has('question-answer')) pools.push(...detectQuestionAnswer(ctx, { aboutIndices }));
  if (enabled.has('character-drift')) pools.push(...detectCharacterDrift(ctx, { aboutIndices }));
  if (enabled.has('memory-echo')) pools.push(...detectMemoryAndDraftEchoes(ctx, { aboutIndices }));

  // Deduplicate by canonical pair key, rewarding multi-signal corroboration
  // while keeping more specific structural signals (quotation, question-answer, character-drift, memory-echo) primary.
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
  for (const cand of pools) {
    if (excludeKeys && excludeKeys.has(cand.key)) continue;
    const prev = mergedByKey.get(cand.key);
    if (!prev) {
      mergedByKey.set(cand.key, { ...cand, signals: [cand.signal] });
    } else if (!prev.signals.includes(cand.signal)) {
      prev.signals.push(cand.signal);
      prev.score = Math.min(1.0, Math.max(prev.score, cand.score) + 0.06);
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
  for (const cand of mergedByKey.values()) {
    cand.score = Math.round(applyPreferenceAdjustments(cand, preferences, unitEmbeddingsMap) * 10000) / 10000;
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

  const tryAccept = (cand) => {
    if (selectedKeys.has(cand.key)) return false;
    const wp = canonicalPairKey(cand.left.workId, cand.right.workId);
    const wpc = workPairCounts.get(wp) || 0;
    if (!about && wpc >= maxPerWorkPair) return false;
    const lc = unitCounts.get(cand.left.ref) || 0;
    const rc = unitCounts.get(cand.right.ref) || 0;
    if (!about && (lc >= maxPerUnit || rc >= maxPerUnit)) return false;

    selected.push(cand);
    selectedKeys.add(cand.key);
    workPairCounts.set(wp, wpc + 1);
    unitCounts.set(cand.left.ref, lc + 1);
    unitCounts.set(cand.right.ref, rc + 1);
    return true;
  };

  // Phase 1: Interleave top candidates across signal families (up to 4 rounds) so every signal is represented,
  // honoring learned signal preferences in turn order.
  const baseSignalOrder = ['memory-echo', 'question-answer', 'argument-parallel', 'quotation-allusion', 'character-drift', 'rare-phrase', 'semantic'];
  const sigWeights = preferences && typeof preferences.signalWeights === 'object' ? preferences.signalWeights : null;
  const signalOrder = baseSignalOrder.slice().sort((a, b) => {
    const wa = sigWeights && typeof sigWeights[a] === 'number' ? sigWeights[a] : 1;
    const wb = sigWeights && typeof sigWeights[b] === 'number' ? sigWeights[b] : 1;
    return wb - wa || baseSignalOrder.indexOf(a) - baseSignalOrder.indexOf(b);
  });
  for (let round = 0; round < 4 && selected.length < limit; round++) {
    for (const sig of signalOrder) {
      if (selected.length >= limit) break;
      const arr = bySignalPool.get(sig) || [];
      while (arr.length > 0) {
        const next = arr.shift();
        if (tryAccept(next)) break;
      }
    }
  }

  // Phase 2: Fill remaining slots by adjusted score
  deduped.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
  for (const cand of deduped) {
    if (selected.length >= limit) break;
    tryAccept(cand);
  }

  selected.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));

  const bySignal = {};
  for (const c of selected) bySignal[c.signal] = (bySignal[c.signal] || 0) + 1;

  return {
    candidates: selected,
    stats: {
      units: units.length,
      rawCandidates: deduped.length,
      returned: selected.length,
      bySignal,
      modelTag: embData.modelTag,
      fromCache: embData.fromCache,
      ms: Math.round((performance.now() - t0) * 10) / 10,
    },
  };
}
