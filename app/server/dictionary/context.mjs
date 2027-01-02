// Infers the part of speech a word carries in its sentence from the words right before and after it.
// Returns { pos: 'noun' | 'verb' | 'adjective' | 'adverb' | null, sure: boolean }.

const DET = new Set(`the a an this that these those my your his her its our their thy thine whose every each some any no another such neither either`.split(' '));
const MODALS = new Set(`will would shall should can could may might must do does did don't doesn't didn't won't wouldn't can't couldn't shan't shouldn't mustn't durst shalt wilt dost doth didst canst couldst wouldst shouldst mayst mightst`.split(' '));
const HAVE = new Set(`have has had having hast hath hadst`.split(' '));
const LINK = new Set(`am is are was were be been being seem seems seemed look looks looked feel feels felt grow grows grew become becomes became remain remains remained appear appears appeared`.split(' '));
const SUBJ_STRICT = new Set(`i he she they thou who`.split(' '));
const SUBJ_PLURAL = new Set(`we you ye`.split(' '));
const DEGREE = new Set(`very quite rather too exceedingly utterly wholly somewhat extremely remarkably unusually strangely terribly wonderfully dreadfully`.split(' '));
const STRICT_PREPS = new Set(`of in on at by with without from into upon under beneath beside between among amidst athwart through across against toward towards near behind beyond about during off`.split(' '));
const PREPS = new Set([...STRICT_PREPS, ...`for after before since until till`.split(' ')]);
const CONJ = new Set(`and or but nor yet so that which who whom whose while whereas although though because if unless than as`.split(' '));
const PRON = new Set(`i me my mine you your yours he him his she her hers it its we us our ours they them their theirs thou thee thy thine ye myself yourself himself herself itself ourselves themselves oneself`.split(' '));
const MID_ADV = new Set(`not never always often seldom rarely sometimes still also just only soon almost scarcely hardly even well already so very quite rather too wholly utterly somewhat`.split(' '));
const TO_VERB = new Set(`want wants wanted wish wishes wished need needs needed ought used have has had going about fain wont able unable ready eager willing forced bound meant tried try tries begin begins began seem seems seemed appear appears appeared happen happens happened dare dares dared durst choose chooses chose refuse refuses refused promise promises promised fail fails failed seek seeks sought strive strives strove learn learns learned cease ceases ceased continue continues continued start starts started tend tends tended`.split(' '));
const TO_PREP_BEFORE = new Set(`went go goes gone came come comes walk walked walking run ran running return returned back down up over out off near close next from head headed get got brought bring took take sent send driven drove drive led lead carried carry moved move turned turn pointed point looked look listened listen spoke speak talked talk`.split(' '));
const TO_DET_OBJ = new Set(`the a an my your his her its our their thy this that these those it him them us me you thee oneself himself herself themselves myself yourself`.split(' '));
const TO_OBJ = new Set([...TO_DET_OBJ, ...`in out on off up down through with from by for away back forth together apart`.split(' ')]);
const PERSON_OBJ = new Set(`me him her us them you thee whom someone somebody`.split(' '));
const REFLEXIVE = new Set(`myself yourself himself herself itself ourselves yourselves themselves oneself`.split(' '));
const BE_AUX = new Set(`am is are was were be been being`.split(' '));
const PASSIVE_AFTER = new Set(`by with for in from to at on of into upon out up off away round around about over under through down back together tight fast apart`.split(' '));
const DIRECTION_BEFORE = new Set(`whither where homeward eastward westward northward southward outward inward seaward landward upward downward`.split(' '));
const INTRANS_AFTER = new Set(`down still there here low back asleep awake dead hidden open quiet flat bare idle silent motionless ill sick short`.split(' '));
const ADV_AFTER = new Set(`early late soon down up out off away back fast hard far near still alone apart together behind aside ahead home here there again once twice well`.split(' '));
const CARDINALS = new Set(`one two three four five six seven eight nine ten`.split(' '));
const PAST_MODIFIERS = new Set(`broken lost found made taken given left held kept gained won drawn cut burnt torn worn bent spent sent built felt heard seen known shown grown thrown blown cleared`.split(' '));
const NOUN_ING = new Set(`nothing something anything everything thing king ring wing spring string morning evening ceiling building wedding feeling meaning blessing meeting warning offering suffering painting drawing writing reading living being`.split(' '));
const CLAUSE_END_SUBJ = new Set(`man woman person child boy girl king queen friend master captain guest stranger visitor traveller traveler sun moon rain snow night tide shadow curtain leaves stars all`.split(' '));
const LET_SUBJ_EXTRA = new Set(`no one none nobody everyone everybody someone somebody anyone anybody nothing`.split(' '));
const CONTRACTIONS_S = new Set(`let's it's he's she's that's there's what's who's where's here's now's how's more's 'tis`.split(' '));
const ARCHAIC_VERBS = new Set(`spake durst quoth wist hath doth dost hast wast wert shalt wilt canst couldst wouldst shouldst mayst mightst`.split(' '));
const OLD_BOOK_VERBS = new Set(`hove hove-to heave-to`.split(' '));
const NUMBERS = new Set(`two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand dozen score`.split(' '));
const MEASURE_AFTER = new Set(`deep long wide high tall broad thick away off apart`.split(' '));
const IMP_NEXT = new Set([...TO_DET_OBJ, ...REFLEXIVE, 'here', 'not', 'unto']);

const EXCEPT_BEFORE_BUT = new Set(`nothing none nobody naught aught all everything only else little scarce scarcely`.split(' '));
const FINITE_BE_HAVE = new Set(`am is are was were has had hast hath hadst wast wert`.split(' '));
const FINITE_PAST = new Set(`rang rattled arrived fell came went stood sat lay rose shone began spoke grew blew ran held kept left made took gave heard saw knew felt found met sent built brought thought caught taught fought sought wrote drove rode broke chose froze stole wore tore swore bore drew flew threw proved seemed appeared remained became looked turned moved passed opened closed stopped started waited lasted hung laid`.split(' '));

/** True when the words following `word` inside the same clause already contain a finite verb
 *  (e.g. "The church [bells] in the valley rang.", "The city [walls] to the north had fallen."). */
function afterHasFiniteVerb(after, hasPos) {
  const clause = clean(after).trimStart().split(/[,.;:!?\u2014\u2013\n]/)[0] || '';
  const words = (clause.toLowerCase().match(/[a-z]+(?:'[a-z]+)*/g) || []);
  for (let i = 1; i < words.length && i < 10; i++) {
    const t = words[i];
    if (CONJ.has(t)) break;
    if (words[i - 1] === 'to') continue; // infinitive ("to be", "to have", "to go") is not a finite verb
    if (FINITE_BE_HAVE.has(t) || MODALS.has(t) || FINITE_PAST.has(t)) return true;
    if (t === 'have' && words[i - 1] !== 'to') return true;
    if (t.length > 4 && t.endsWith('ed') && !DET.has(words[i - 1]) && !PREPS.has(words[i - 1]) && !BE_AUX.has(words[i - 1]) && !hasPos(t, 'n') && !hasPos(t, 'a')) {
      return true;
    }
    if (t.length > 4 && t.endsWith('s') && !/(?:ss|us|is|ous)$/.test(t) && !DET.has(words[i - 1]) && !PREPS.has(words[i - 1]) && !BE_AUX.has(words[i - 1]) && hasPos(t.slice(0, -1), 'v') && !hasPos(t.slice(0, -1), 'n') && !hasPos(t, 'n')) {
      return true;
    }
  }
  return false;
}

const CLOSED = new Set([...DET, ...MODALS, ...HAVE, ...LINK, ...PREPS, ...CONJ, ...PRON, 'to', 'not', 'there', 'here', 'then', 'now']);

function clean(s) {
  return String(s || '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D"()[\]]/g, ' ');
}

function beforeTokens(before) {
  const s = clean(before);
  // Stop at sentence/clause boundaries.
  const clause = s.split(/[.!?;:\u2014\u2013\n]/).pop() || '';
  const hasComma = /,\s*$/.test(clause);
  const tokens = (clause.toLowerCase().match(/[a-z]+(?:'[a-z]+)*/g) || []);
  return { tokens, hasComma };
}

function afterInfo(after) {
  const s = clean(after).trimStart();
  if (!s) return { next: '', nextPunct: true };
  if (/^[,.;:!?\u2014\u2013\n]/.test(s)) return { next: '', nextPunct: true };
  const m = /^([a-z]+(?:'[a-z]+)*)/i.exec(s);
  return { next: m ? m[1].toLowerCase() : '', nextPunct: !m };
}

function hasDeterminerInPhrase(tokens, hasPos, rawBefore = '') {
  // Walk back over up to 3 adjectives / degree adverbs / participles to see if a determiner opened this noun phrase.
  // Also recognize a determiner directly before a hyphenated pre-modifier ("the in-shore ground", "a milk-white ground").
  if (rawBefore && /\b(?:the|a|an|this|that|these|those|my|your|his|her|its|our|their|thy|every|each|some|any|no|another|such)\s+[a-z]+-[a-z]+$/i.test(rawBefore)) {
    return true;
  }
  for (let i = tokens.length - 1, steps = 0; i >= 0 && steps < 4; i--, steps++) {
    const t = tokens[i];
    if (DET.has(t)) return true;
    const isIngMod = t.length > 5 && t.endsWith('ing') && !NOUN_ING.has(t) && !BE_AUX.has(t);
    if (DEGREE.has(t) || t === 'and' || t === 'or' || isIngMod || PAST_MODIFIERS.has(t) || (!CLOSED.has(t) && hasPos(t, 'a'))) continue;
    break;
  }
  return false;
}

/** True when the words immediately before an inflected-verb homograph form a noun-phrase modifier
 *  (hyphenated modifier, verb/prep + article + modifier like "called the Seychelle ground" or "from the vantage ground of",
 *  or a bare singular noun modifier at clause/comma start like "gunshot wound") rather than a clause subject. */
function hasNounModifierBefore(word, tokens, before, next, nextClosesNp, hasPos) {
  const prev = tokens.at(-1) || '';
  const prev2 = tokens.at(-2) || '';
  const prev3 = tokens.at(-3) || '';
  if (!prev) return false;
  if (next === 'by' || next === 'i' || PERSON_OBJ.has(next) || REFLEXIVE.has(next) || DET.has(next)) return false;
  const rawBefore = clean(before).trimEnd();
  if (rawBefore.endsWith('-') && !/\b(?:re|un|mis|fore)-$/i.test(rawBefore)) return true; // "feeding-ground", "whale-ground"
  if (/[a-z]+-[a-z]+$/i.test(rawBefore) && nextClosesNp) return true; // "the in-shore ground off Peru"
  const prevCap = /\b[A-Z][a-z]{2,}$/.test(rawBefore);
  if (prevCap && /^[A-Z][a-z]{2,}$/.test(String(word || '').trim()) && nextClosesNp) return true; // "Concord Battle Ground;"
  const commaBeforePrev = /,\s*[a-z]+$/i.test(rawBefore);
  if (!commaBeforePrev && DET.has(prev2) && prev2 !== 'that') {
    const prev3IsVerb = Boolean(prev3) && !CLOSED.has(prev3) && (/(?:ed|en|ing)$/.test(prev3) || hasPos(prev3, 'v'));
    if (prevCap && (prev3IsVerb || STRICT_PREPS.has(prev3)) && nextClosesNp) return true; // "called the Seychelle ground in"
    if (STRICT_PREPS.has(prev3) && next === 'of') return true; // "from the vantage ground of"
  }
  if ((tokens.length === 1 || commaBeforePrev) && !prevCap && !prev.endsWith('s') && !CLOSED.has(prev)
      && !CLAUSE_END_SUBJ.has(prev) && !LET_SUBJ_EXTRA.has(prev) && hasPos(prev, 'n') && nextClosesNp) {
    return true; // bare singular common noun modifier: "Sentences broken, gunshot wound in the breast"
  }
  return false;
}

function isPluralNounSubject(tokens, hasPos) {
  const prev = tokens.at(-1) || '';
  const prev2 = tokens.at(-2) || '';
  if (!prev || prev.length <= 3 || !prev.endsWith('s') || prev.endsWith('ss') || CLOSED.has(prev)) return false;
  if (SUBJ_STRICT.has(prev2) || prev2 === 'it' || PREPS.has(prev2)) return false;
  const stemIsNoun = (prev.endsWith('ves') && (hasPos(`${prev.slice(0, -3)}f`, 'n') || hasPos(`${prev.slice(0, -3)}fe`, 'n')))
    || (prev.endsWith('ies') && hasPos(`${prev.slice(0, -3)}y`, 'n'))
    || (prev.endsWith('es') && hasPos(prev.slice(0, -2), 'n'))
    || hasPos(prev.slice(0, -1), 'n');
  if (!stemIsNoun) return false;
  return tokens.length === 1 || DET.has(prev2) || CARDINALS.has(prev2) || hasPos(prev2, 'a') || hasDeterminerInPhrase(tokens.slice(0, -1), hasPos);
}

function isMidAdv(t, hasPos) {
  return MID_ADV.has(t) || (t.endsWith('ly') && t.length > 4 && hasPos(t, 'r'));
}

function skipAdverbsBefore(tokens, hasComma, hasPos) {
  if (hasComma || !tokens.length) return tokens.at(-1) || '';
  let i = tokens.length - 1;
  if (!isMidAdv(tokens[i], hasPos)) return tokens[i];
  i -= 1;
  if (i > 0 && (isMidAdv(tokens[i], hasPos) || DEGREE.has(tokens[i]) || tokens[i] === 'more' || tokens[i] === 'less')) {
    i -= 1;
  }
  return tokens[i] || '';
}

function hasCausativeLet(tokens, hasPos) {
  if (tokens.length < 2) return false;
  const prev = tokens.at(-1) || '';
  if (DET.has(prev) || PREPS.has(prev) || CONJ.has(prev)) return false;
  const start = Math.max(0, tokens.length - 4);
  for (let i = tokens.length - 2; i >= start; i--) {
    if (tokens[i] === 'let') {
      const subj = tokens.slice(i + 1);
      return subj.every((t) => DET.has(t) || PRON.has(t) || LET_SUBJ_EXTRA.has(t) || hasPos(t, 'n') || hasPos(t, 'a'));
    }
  }
  return false;
}

/**
 * Infers the likely part of speech of `word` given surrounding `before` and `after` text.
 * `hasPos(w, kind)` checks whether word `w` can take kind `'n' | 'v' | 'a' | 'r'`.
 * `can` is a Set of the target word's own available kinds (`'noun' | 'verb' | 'adjective' | 'adverb'`).
 * Optional `opts`: `{ inflectedVerb, participle }` when `word` is an inflected verb form of a base lemma.
 */
export function inferPos(word, before, after, can, hasPos, opts = null) {
  const w = clean(word).trim().toLowerCase();
  if (!w || can.size <= 1) return { pos: null, sure: false };

  const inflectedVerb = Boolean(opts?.inflectedVerb);
  const participleForm = Boolean(opts?.participle);
  const oldBook = Boolean(opts?.oldBook);
  const { tokens, hasComma } = beforeTokens(before);
  const { next, nextPunct } = afterInfo(after);
  const prev = tokens.at(-1) || '';
  const prev2 = tokens.at(-2) || '';

  // 1. Morphological signals on the word itself.
  if (w === "let's" && can.has('verb')) return { pos: 'verb', sure: true };
  if (CONTRACTIONS_S.has(w)) return { pos: null, sure: false };
  if ((w.endsWith("'s") || w.endsWith("s'")) && prev !== 'to' && can.has('noun')) {
    return { pos: 'noun', sure: true };
  }
  if ((/(?:eth|'st|'dst|edst)$/.test(w) || ARCHAIC_VERBS.has(w) || (oldBook && OLD_BOOK_VERBS.has(w))) && can.has('verb')) {
    return { pos: 'verb', sure: true };
  }
  const prevBase = skipAdverbsBefore(tokens, hasComma, hasPos);
  const nextClosesNp = nextPunct || PREPS.has(next) || CONJ.has(next) || MODALS.has(next) || HAVE.has(next) || LINK.has(next) || PRON.has(next) || next === 'to';
  const nextIsNoun = Boolean(next) && !CLOSED.has(next) && !MID_ADV.has(next) && hasPos(next, 'n') && !(next.endsWith('ly') && hasPos(next, 'r'));

  const rawBeforeTrim = clean(before).trimEnd();

  // 2. Modals and auxiliaries ("I will ply", "they durst not consort"), including modal + adverb + verb
  // ("I would fain return", "will oftenest leave") and inverted questions ("What does this word mean in Greek?").
  if (!hasComma && MODALS.has(prev) && can.has('adverb') && !can.has('verb') && next && ((!CLOSED.has(next) && hasPos(next, 'v')) || (oldBook && (BE_AUX.has(next) || HAVE.has(next) || MID_ADV.has(next) || DEGREE.has(next))))) {
    return { pos: 'adverb', sure: true };
  }
  if (oldBook && !hasComma && (SUBJ_STRICT.has(prev) || SUBJ_PLURAL.has(prev)) && can.has('adverb') && !can.has('verb') && MODALS.has(next)) {
    return { pos: 'adverb', sure: true };
  }
  if (!hasComma && MODALS.has(prevBase) && can.has('verb')) {
    return { pos: 'verb', sure: true };
  }
  if (!hasComma && can.has('verb') && tokens.length >= 2 && !DET.has(prev) && !PREPS.has(prev) && !CONJ.has(prev)) {
    const start = Math.max(0, tokens.length - 4);
    for (let i = tokens.length - 2; i >= start; i--) {
      if (MODALS.has(tokens[i])) {
        const subj = tokens.slice(i + 1);
        const looksSubject = subj.every((t) => DET.has(t) || PRON.has(t) || DEGREE.has(t) || MID_ADV.has(t) || hasPos(t, 'n') || hasPos(t, 'a'));
        if (looksSubject && (hasPos(prev, 'n') || PRON.has(prev))) {
          return { pos: 'verb', sure: true };
        }
        break;
      }
    }
  }

  // 2b. Causative "let" + subject + bare verb ("let no one object that...", "let him go").
  if (!hasComma && can.has('verb') && hasCausativeLet(tokens, hasPos) && (next === 'that' || next === 'to' || TO_OBJ.has(next) || PREPS.has(next) || nextPunct)) {
    return { pos: 'verb', sure: true };
  }

  // 2c. Directional "bound" ("whither you are bound", "bound for Boston", "bound on other conquests", "homeward bound").
  if (w === 'bound' && can.has('adjective') && (next === 'for' || (next === 'on' && !PREPS.has(prev) && !CARDINALS.has(prev)) || tokens.slice(-5).some((t) => DIRECTION_BEFORE.has(t)))) {
    return { pos: 'adjective', sure: true };
  }

  // 2d. Hyphenated compounds ("ground-feeders", "Rose-bud", "rock-bound shore", "feeding-ground").
  if (inflectedVerb && /^-[a-z]/i.test(String(after || ''))) {
    if (can.has('noun')) return { pos: 'noun', sure: true };
    if (can.has('adjective')) return { pos: 'adjective', sure: true };
  }
  if (rawBeforeTrim.endsWith('-') && !/\b(?:re|un|mis|fore)-$/i.test(rawBeforeTrim)) {
    if (nextIsNoun && can.has('adjective')) return { pos: 'adjective', sure: true };
    if (can.has('noun')) return { pos: 'noun', sure: true };
  }

  // 3. Perfect auxiliary ("had victualled", "has cleaved", "had my head with horror bound").
  if (!hasComma && HAVE.has(prevBase) && (participleForm || /(?:ed|en|'d)$/.test(w)) && can.has('verb')) {
    return { pos: 'verb', sure: true };
  }
  if (oldBook && !hasComma && prev.endsWith('ly') && HAVE.has(prev2) && /(?:ed|en|'d)$/.test(w) && can.has('verb')) {
    return { pos: 'verb', sure: true };
  }
  // A past participle or -ing verb right before a noun ("has broken ground", "had daily lost ground", "upon first breaking ground")
  // takes `word` as its noun object rather than turning `word` into a second participle.
  if (!hasComma && inflectedVerb && can.has('noun') && !can.has('adjective') && nextClosesNp && (
    (prev.length > 5 && prev.endsWith('ing') && !NOUN_ING.has(prev) && !BE_AUX.has(prev))
    || (PAST_MODIFIERS.has(prev) && tokens.slice(-5, -1).some((t) => HAVE.has(t)))
  )) {
    return { pos: 'noun', sure: true };
  }
  if (!hasComma && participleForm && can.has('verb') && !DET.has(prev) && !PREPS.has(prev) && !BE_AUX.has(prevBase)
      && !PAST_MODIFIERS.has(prev) && !/(?:ed|en|ing)$/.test(prev) && (!hasPos(prev, 'a') || MID_ADV.has(prev)) && !hasDeterminerInPhrase(tokens, hasPos, rawBeforeTrim)) {
    const win = tokens.slice(-6, -1);
    const haveAt = win.lastIndexOf('had') >= 0 ? win.lastIndexOf('had') : win.findLastIndex((t) => HAVE.has(t));
    if (haveAt >= 0) {
      const between = win.slice(haveAt + 1);
      const coordinated = prev === 'and' || prev === 'or' || prevBase === 'and' || prevBase === 'or';
      const alreadyConsumed = !coordinated && between.some((t) => BE_AUX.has(t) || t === 'to' || PAST_MODIFIERS.has(t) || /(?:ed|en)$/.test(t));
      if (!alreadyConsumed && (nextClosesNp || PASSIVE_AFTER.has(next) || (coordinated && (next === 'that' || DET.has(next) || PRON.has(next) || next === 'as')))) {
        return { pos: 'verb', sure: false };
      }
    }
  }

  // 4. Infinitive "to" + verb ("to victual the ship", "fain to button"), while keeping prepositional phrases
  // ("went to bed.", "went to school.") as nouns rather than verbs.
  if (!hasComma && prev === 'to') {
    if (TO_PREP_BEFORE.has(prev2) && (nextPunct || !TO_DET_OBJ.has(next))) {
      if (can.has('noun')) return { pos: 'noun', sure: false };
    } else if (can.has('verb')) {
      if (TO_VERB.has(prev2) || TO_DET_OBJ.has(next)) return { pos: 'verb', sure: true };
      if (!can.has('noun')) return { pos: 'verb', sure: true };
      return { pos: 'verb', sure: false };
    }
  }

  // 5. Subject pronoun directly before verb ("I ply my own shuttle", "they scud", "it spoke of penury").
  if (!hasComma && SUBJ_STRICT.has(prevBase) && can.has('verb')
      && (prevBase !== 'who' || inflectedVerb || !can.has('adjective') || (w !== 'close' && TO_OBJ.has(next)) || next === 'to' || DET.has(next) || PERSON_OBJ.has(next) || REFLEXIVE.has(next) || nextPunct)) {
    return { pos: 'verb', sure: true };
  }
  if (!hasComma && prevBase === 'it' && can.has('verb') && !(prev2 && !CLOSED.has(prev2) && hasPos(prev2, 'v') && can.has('adjective') && nextIsNoun)) {
    return { pos: 'verb', sure: true };
  }
  if (!hasComma && SUBJ_PLURAL.has(prevBase) && can.has('verb') && (TO_OBJ.has(next) || nextPunct || next === 'to' || PREPS.has(next) || inflectedVerb)) {
    return { pos: 'verb', sure: true };
  }

  // 5b. Sentence-initial imperative ("Lay the book on the table", "Close the door").
  if (tokens.length === 0 && !hasComma && can.has('verb') && (DET.has(next) || PERSON_OBJ.has(next) || REFLEXIVE.has(next))) {
    return { pos: 'verb', sure: true };
  }

  // 6. Degree adverbs ("very sallow", "too prodigal", "exceedingly insular").
  if (!hasComma && DEGREE.has(prev)) {
    if (can.has('adjective') && (nextIsNoun || nextClosesNp)) return { pos: 'adjective', sure: true };
    if (can.has('adverb') && !nextIsNoun) return { pos: 'adverb', sure: true };
  }

  // 7. Linking / progressive / passive verbs ("The ship was victualled for...", "was felt to be", "were wound round").
  if (!hasComma && LINK.has(prevBase)) {
    if (/(?:ing|in')$/.test(w) && BE_AUX.has(prevBase)) {
      if (can.has('verb')) return { pos: 'verb', sure: false };
      return { pos: null, sure: false };
    }
    if ((participleForm || /(?:ed|en|'d)$/.test(w)) && BE_AUX.has(prevBase) && can.has('verb') && (PASSIVE_AFTER.has(next) || nextPunct)) {
      return { pos: 'verb', sure: true };
    }
    if (can.has('adjective') && (nextClosesNp || next === 'to')) {
      return { pos: 'adjective', sure: true };
    }
  }

  // 8. Inside a determiner phrase ("the victual in...", "that hopeless, sallow tribe", "a stopped nose").
  if (oldBook && prev === 'the' && can.has('adjective') && /^\s*and\s+(?:the\s+)?dead\b/i.test(clean(after))) {
    return { pos: 'adjective', sure: true };
  }
  const isParticiple = /(?:ed|'d|ing)$/.test(w);
  if (DET.has(prev) || hasDeterminerInPhrase(tokens, hasPos, rawBeforeTrim)) {
    if (nextClosesNp && can.has('noun') && !isParticiple) return { pos: 'noun', sure: true };
    if (nextIsNoun && can.has('adjective') && (!isParticiple || opts?.ownAdj)) return { pos: 'adjective', sure: true };
    if (can.has('noun') && !isParticiple) return { pos: 'noun', sure: false };
  }
  // Cardinal number + measure noun ("twenty fathom deep", "three score") in pre-1950 books.
  if (oldBook && !hasComma && NUMBERS.has(prev) && can.has('noun') && (nextClosesNp || MEASURE_AFTER.has(next))) {
    return { pos: 'noun', sure: true };
  }

  // 9. After a preposition ("of spleen", "in sallow light", "with countenance", "on level ground", "at one bound").
  if (!hasComma && PREPS.has(prev)) {
    if (nextClosesNp && can.has('noun')) return { pos: 'noun', sure: true };
    if (nextIsNoun && can.has('adjective')) return { pos: 'adjective', sure: true };
  }
  if (!hasComma && STRICT_PREPS.has(prev2) && (CARDINALS.has(prev) || hasPos(prev, 'a') || (inflectedVerb && (prev.endsWith('ing') || PAST_MODIFIERS.has(prev)))) && nextClosesNp && can.has('noun')) {
    return { pos: 'noun', sure: true };
  }

  // 10. Coordinated or comma-separated adjective ("hopeless, sallow tribe", "as vigorous and brave as it was sweet").
  if (can.has('adjective') && ((nextIsNoun && hasComma && hasPos(prev, 'a')) || (!hasComma && (prev === 'and' || prev === 'or') && hasPos(prev2, 'a') && !PERSON_OBJ.has(next) && !REFLEXIVE.has(next) && (nextIsNoun || nextClosesNp)))) {
    return { pos: 'adjective', sure: true };
  }
  if (!hasComma && can.has('adjective') && (prev === 'as' || prev === 'so') && (next === 'as' || next === 'that')) {
    return { pos: 'adjective', sure: true };
  }

  // 11. Adverbial rate phrase after a measure/verb without a determiner ("33 miles per diem", "paid per diem").
  if (!hasComma && can.has('adverb') && can.has('noun') && w.includes(' ') && prev && !DET.has(prev) && !PREPS.has(prev)) {
    return { pos: 'adverb', sure: true };
  }

  // 12. Coordinated verb, passive/postnominal participle, and subject NP + finite verb.
  if (oldBook && can.has('verb') && !tokens.length && !hasComma && IMP_NEXT.has(next)) {
    return { pos: 'verb', sure: true };
  }
  if (oldBook && can.has('verb') && !DET.has(prev) && !PREPS.has(prev) && (next === 'you' || next === 'thou' || next === 'ye') && (hasComma || !prev)) {
    return { pos: 'verb', sure: false };
  }
  if (inflectedVerb && can.has('noun') && !hasComma && hasNounModifierBefore(word, tokens, before, next, nextClosesNp, hasPos)) {
    return { pos: 'noun', sure: false };
  }
  if (can.has('verb') && !DET.has(prev) && !PREPS.has(prev) && !DEGREE.has(prev)) {
    if (!hasComma && (prev === 'and' || prev === 'or' || prev === 'but')) {
      if (PERSON_OBJ.has(next) || REFLEXIVE.has(next)) return { pos: 'verb', sure: false };
      if (inflectedVerb && (tokens.length === 1 || !hasPos(prev2, 'n') || hasPos(prev2, 'v')) && (nextPunct || PREPS.has(next) || TO_OBJ.has(next) || next === 'to')) {
        return { pos: 'verb', sure: false };
      }
    }
    if (next === 'by' && (participleForm || /(?:ed|en|'d)$/.test(w))) return { pos: 'verb', sure: false };
    const rawBefore = clean(before).trimEnd();
    const prevCap = /\b[A-Z][a-z]{2,}$/.test(rawBefore);
    const hasAdvBefore = !hasComma && prev !== prevBase;
    if (!hasComma && inflectedVerb && prevBase === 'all' && (nextPunct || PREPS.has(next) || TO_OBJ.has(next) || ADV_AFTER.has(next))) {
      return { pos: 'verb', sure: false };
    }
    const pluralSubj = !hasComma && isPluralNounSubject(tokens, hasPos);
    if (!hasComma && participleForm && prev && (hasPos(prev, 'n') || prevCap || pluralSubj) && !hasDeterminerInPhrase(tokens, hasPos, rawBeforeTrim) && nextPunct) {
      if (tokens.some((t) => BE_AUX.has(t) || HAVE.has(t) || t === 'which' || t === 'who' || t === 'whom' || t === 'whose' || t === 'where' || t === 'that') || CLAUSE_END_SUBJ.has(prev) || pluralSubj) {
        return { pos: 'verb', sure: false };
      }
    }
    if (!hasComma && inflectedVerb && hasAdvBefore && prevBase && !CONJ.has(prevBase) && !DET.has(prevBase) && !PREPS.has(prevBase)
        && (hasPos(prevBase, 'n') || isPluralNounSubject(tokens.slice(0, -1), hasPos)) && (nextPunct || PREPS.has(next) || TO_OBJ.has(next) || ADV_AFTER.has(next) || DET.has(next) || PRON.has(next))) {
      return { pos: 'verb', sure: false };
    }
    if (!hasComma && prev && !CONJ.has(prev) && (prevCap || hasPos(prev, 'n') || pluralSubj) && next && !nextPunct && !PREPS.has(next) && !CONJ.has(next) && (hasPos(next, 'n') || DET.has(next) || PRON.has(next) || (oldBook && /(?:ed|'d)$/.test(w) && hasPos(next, 'a')))) {
      return { pos: 'verb', sure: false };
    }
    if (!hasComma && inflectedVerb && prev && !CONJ.has(prev) && !hasDeterminerInPhrase(tokens, hasPos)
        && (prevCap || pluralSubj || (hasPos(prev, 'n') && !(hasPos(prev, 'a') && !DET.has(prev2) && !PRON.has(prev2))))
        && (next === 'to' || PREPS.has(next) || TO_OBJ.has(next) || DET.has(next) || PRON.has(next) || ADV_AFTER.has(next) || INTRANS_AFTER.has(next) || /(?:ing)$/.test(next) || (next.endsWith('ly') && hasPos(next, 'r')))) {
      return { pos: 'verb', sure: false };
    }
    // 3rd-person singular finite verb in pre-1950 books ("The stream retreats to its source.", "The road passes from one valley to another",
    // "and quivers in the life spot", "but mirrors back his own mysterious self", "and refuses to be disparted").
    // The looser condition (any verb, not just `verbFavored`) applies only when the clause ends in a full stop without another finite verb,
    // or after "but" / ", and" / ", or". On a truncated clause without a full stop ("The church bells in…", "The city walls to…"),
    // only predominantly-verbal words (`verbFavored`) take the verb; where both readings are open, the noun wins.
    const thirdSingVerb = oldBook && w.length > 3 && w.endsWith('s') && !/(?:ss|us|is|ous)$/.test(w);
    if (thirdSingVerb && !hasComma && next && next !== 'of'
        && (PREPS.has(next) || next === 'to' || ADV_AFTER.has(next) || INTRANS_AFTER.has(next) || PERSON_OBJ.has(next) || REFLEXIVE.has(next))
        && !afterHasFiniteVerb(after, hasPos)) {
      const clauseEnd = /^\s*[^.!?;,\u2014\u2013\n]+[.!?;]/.test(clean(after));
      const singularSubject = !CLOSED.has(prev) && !prev.endsWith('s') && !prev.endsWith("'s") && hasPos(prev, 'n') && !hasPos(prev, 'a');
      const detOrAdjSubject = singularSubject && (
        (tokens.length === 2 && (DET.has(prev2) || hasPos(prev2, 'a')))
        || (tokens.length === 3 && DET.has(tokens[0]) && hasPos(prev2, 'a'))
      );
      if (detOrAdjSubject && (opts?.verbFavored || clauseEnd)) {
        return { pos: 'verb', sure: false };
      }
      const isExceptBut = prev === 'but' && (
        tokens.slice(0, -1).some((t) => EXCEPT_BEFORE_BUT.has(t))
        || (!/,\s*but\s*$/i.test(rawBefore) && tokens.at(-3) === 'to' && hasPos(prev2, 'v'))
      );
      const startsWithPrep = PREPS.has(tokens[0] || '');
      if (!isExceptBut && !startsWithPrep
          && (prev === 'but' || ((prev === 'and' || prev === 'or') && /,\s*(?:and|or)\s*$/i.test(rawBefore)))
          && (!prev2 || !prev2.endsWith('s'))) {
        return { pos: 'verb', sure: false };
      }
    }
  }

  return { pos: null, sure: false };
}

/** Describes the verb slot around a word so lookup can distinguish base verbs from inflected past/participle lemmas. */
export function verbSlot(before, after, hasPos) {
  const { tokens, hasComma } = beforeTokens(before);
  const { next, nextPunct } = afterInfo(after);
  const prev = tokens.at(-1) || '';
  const prev2 = tokens.at(-2) || '';
  const prevBase = skipAdverbsBefore(tokens, hasComma, hasPos);
  const rawBefore = clean(before).trimEnd();
  const prevCap = /\b[A-Z][a-z]{2,}$/.test(rawBefore);
  const baseOnly = !hasComma && (prev === 'to' || MODALS.has(prevBase) || hasCausativeLet(tokens, hasPos));
  const participleSlot = !hasComma && (
    HAVE.has(prevBase)
    || BE_AUX.has(prevBase)
    || (next === 'by')
    || (!DET.has(prev) && !PREPS.has(prev) && !hasDeterminerInPhrase(tokens, hasPos) && tokens.slice(0, -1).some((t) => HAVE.has(t)))
  );
  const singularThirdSubj = !hasComma && (
    prevBase === 'he' || prevBase === 'she' || prevBase === 'it'
    || (Boolean(prev) && !CLOSED.has(prev) && !prev.endsWith('s') && (prevCap || (hasPos(prev, 'n') && !hasPos(prev, 'a'))))
  );
  const intransitiveAfter = nextPunct || PREPS.has(next) || next === 'to' || INTRANS_AFTER.has(next);
  return { baseOnly, participleSlot, singularThirdSubj, intransitiveAfter };
}

/** True when `before` ends with a progressive be-auxiliary ("He was |running|.", "He is not |talking|."). */
export function isProgressiveBe(before) {
  const { tokens, hasComma } = beforeTokens(before);
  if (hasComma || !tokens.length) return false;
  const prev = tokens.at(-1) || '';
  const prev2 = tokens.at(-2) || '';
  const base = MID_ADV.has(prev) ? prev2 : prev;
  return BE_AUX.has(base);
}

/**
 * Classifies the grammatical complement immediately after a verb:
 *   'to-verb'        "propose to write an ode", "mean to offend you", "resolve not to go"
 *   'to-person'      "propose to him in June", "propose to Elizabeth"
 *   'person-to-verb' "allow you to see", "persuade him to stay"
 *   'person-that'    "strike me that he was right"
 *   'that-clause'    "observe that the wind has turned", "mean that we must..."
 *   'person'         "I meant you when..."
 *   'thing'          "propose a toast", "observe the Sabbath"
 */
export function afterFrame(after, hasPos) {
  const raw = clean(after).trimStart();
  if (!raw || /^[,.;:!?\u2014\u2013\n]/.test(raw)) return null;
  const clause = raw.split(/[,.;:!?\u2014\u2013\n]/)[0].trim();
  if (!clause) return null;
  const words = clause.match(/[A-Za-z]+(?:'[A-Za-z]+)*/g) || [];
  if (!words.length) return null;
  const w0 = words[0].toLowerCase();
  const w1 = (words[1] || '').toLowerCase();
  const w2 = (words[2] || '').toLowerCase();

  // "not to <verb>" / "never to <verb>"
  if ((w0 === 'not' || w0 === 'never') && w1 === 'to' && w2 && !DET.has(w2) && !PERSON_OBJ.has(w2) && hasPos(w2, 'v')) {
    return 'to-verb';
  }
  // "to + person" vs "to + verb"
  if (w0 === 'to' && words[1]) {
    if (PERSON_OBJ.has(w1) || (/^[A-Z][a-z]+$/.test(words[1]) && !CLOSED.has(w1))) return 'to-person';
    if ((w1 === 'not' || w1 === 'never') && w2 && !DET.has(w2) && !PERSON_OBJ.has(w2) && hasPos(w2, 'v')) return 'to-verb';
    if (!DET.has(w1) && hasPos(w1, 'v')) return 'to-verb';
    return null;
  }
  // "that + clause" (followed by a word, not bare demonstrative "that.")
  if (w0 === 'that' && words[1]) {
    return 'that-clause';
  }
  // Reflexive object ("demean themselves", "betook himself").
  if (REFLEXIVE.has(w0)) return 'reflexive';
  // Person object ("me/him/us/them/you" or capitalized name) + "that" / "to <verb>" / bare verb ("bade me err") / bare person
  const isPerson = PERSON_OBJ.has(w0) || (/^[A-Z][a-z]+$/.test(words[0]) && !CLOSED.has(w0));
  if (isPerson) {
    if (w1 === 'that' && words[2]) return 'person-that';
    if (w1 === 'to' && w2 && !DET.has(w2) && !PERSON_OBJ.has(w2) && hasPos(w2, 'v')) return 'person-to-verb';
    if ((w1 === 'not' || w1 === 'never') && w2 === 'to' && words[3] && hasPos(words[3].toLowerCase(), 'v')) return 'person-to-verb';
    if (w1 && !CLOSED.has(w1) && !DET.has(w1) && hasPos(w1, 'v')) return 'person-bare-verb';
    if (PERSON_OBJ.has(w0)) return 'person';
  }
  // Determiner + noun object ("a toast", "the Sabbath", "no harm")
  if (DET.has(w0) && words[1] && !CLOSED.has(w1)) {
    return 'thing';
  }
  return null;
}
