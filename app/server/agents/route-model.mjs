// Plain-rules model router: runs strictly on this computer, never calls a model first.
// Decides tier ('quick' | 'normal' | 'strong'), effort, and small vs full context from:
//   - what was pressed (quick key vs normal Ask vs Ask a stronger one)
//   - kind and length of the question
//   - length of the chosen passage
//   - place (reading, writing, Work on files, whole-book reading, chapter checks)
//   - whether you pressed "Ask a stronger one" for this kind of question before
// Never hardcodes model version numbers.
import { formatModelLabel } from './models.mjs';

const DEFINE_RE = /^(?:what(?:'s| is| does| do| did| are)?|define|meaning of|etymology of|translate|in english|who(?:'s| is| was| were)?)\b/i;
const GLOSS_RE = /\b(?:say (?:this|it)(?: sentence| line)? (?:more )?simply|is this ironic|remind me who|in plain (?:english|words)|simpler|paraphrase|sum up|summari[sz]e this (?:sentence|line|passage)|who is speaking|who speaks|what is happening here|briefly|one sentence|short answer|in a word)\b/i;
const REF_RE = /^(?:when\b|where\b|which\b|what year\b|what century\b|how old\b|how many\b|where does\b|what battle\b|what city\b)/i;
const RECALL_RE = /\b(?:what did (?:we|you|i) (?:say|talk|discuss|conclude|find|ask|decide|establish|write|note)|what was (?:our|your|the) (?:earlier|previous) (?:answer|discussion|conclusion|explanation)|earlier (?:question|answer|exchange|discussion|conversation)|previously (?:said|discussed|asked)|remind me what (?:we|you)|did we (?:say|talk|discuss|ask)|who(?:'s| is| was| were)? (?:this|that|he|she|they) again\b|did (?:this|that|it|he|she|they) come up (?:before|earlier)|came up (?:before|earlier)|(?:happened|mentioned|appeared) (?:earlier|before)|fit(?:s)? with what i (?:said|wrote|decided) before|check earlier|is (?:he|she|they) lying\b|why (?:does|did|would) (?:he|she|they)\b|(?:check )?my (?:notes?|marks?)\b|who else is (?:tied|linked|connected) to\b|(?:tied|linked|connected) to (?:her|him|them|this)\b|match(?:es)? the draft\b)\b/i;
const DEEP_STRONG_RE = /\b(?:compar(?:e|ing|ison)|contrast|analy[sz](?:e|is)|critiqu(?:e|ing)|argu(?:e|ment|ing)|thesis|motif|symbolism|theme(?:s)?\b|across the (?:book|novel|chapter|chapters|draft|work)|whole book|whole draft|contradict(?:s|ion|ions)?|rewrite|rework|revise|restructure|essay|close reading|counterargument|interpret(?:ation)?|implication(?:s)?|philosoph(?:y|ical)|why does the author|how does this relate to|check against|continuity|plot hole|character arc)\b/i;
const DEEP_RE = new RegExp(`(?:${DEEP_STRONG_RE.source}|\\bstructur(?:e|al)\\b)`, 'i');

/**
 * Classify a question into one of five readable kinds.
 * @returns {'define' | 'gloss' | 'reference' | 'deep' | 'general'}
 */
export function classifyQuestionKind(prompt) {
  const q = String(prompt || '').trim();
  if (!q) return 'general';
  if (DEEP_RE.test(q)) return 'deep';
  if (GLOSS_RE.test(q)) return 'gloss';
  if (DEFINE_RE.test(q) && q.length <= 120) return 'define';
  if (REF_RE.test(q) && q.length <= 120) return 'reference';
  return 'general';
}

// A false positive costs context. A false negative can lose a requested edit.
export function asksForAction(prompt) {
  return /\b(?:remember|forget|memorize|memorise|unlearn|correct|update|change|save|keep|store|delete|remove|add|create|make|write|edit|rewrite|revise|rename|move|copy|replace|insert|append|erase|clear\s+(?:the|my|all|this|that|memory|list|notes?|marks?|filter|search|history|draft|everything)|undo|restore|open|close|show|hide|draw|arrange|rearrange|organize|organise|sort|filter|group|pin|highlight|mark|bookmark|connect|link|zoom|export|import|send|run|work on|take (?:a )?note|go to|switch|turn|set|put|fix|amend|record|note down|bring up|lay out)\b/i.test(prompt);
}

const REARRANGE_INTENT_RE = /\b(?:rearrange|arrange|layout|sidebar|theme|themes|font|fonts|typeface|spacing|leading|measure|margin|margins|contrast|brighter|darker|dimmer|warmer|cooler|quieter|easier on (?:my )?eyes|hard to read|smaller text|larger text|bigger text|day mode|night mode|dark mode|light mode|look like|side by side|beside this|next to this|unfold|collapse|gather|lay out|bring up|show only|shelf|shelves|library|morning page|graph|motif|motifs|revert|step back|which of my notes|everything i have on|turning chapters|three chapters where|winter sky|candlelight)\b|\b(?:fold (?:this|the) (?:chapter|page|text)|put (?:my|what i|all|the|these|those)\b[^.?]{0,60}\b(?:beside|next to|together|side by side)|sort (?:my|the)\b|group (?:my|the)\b|order (?:my|the)\b|filter (?:my|the)\b|hide (?:the|all|my|unrelated|other)\b|switch (?:to|theme|graph|mode)\b|show me (?:the|all|only|which)\b|undo (?:that|this|the)\b|keep (?:this|that) view|pin (?:this|that|it|the)\b|make (?:it|this|the page|the screen|the text|everything) (?:look|darker|lighter|brighter|dimmer|warmer|cooler|quieter|larger|bigger|smaller|easier|wider|narrower))\b/i;

/**
 * Whether a Reader question could reasonably ask Alexandria to rearrange the page,
 * library, or graph. Plain literary questions ("who is speaking?", "why does Victor run out?",
 * "how does this link to Ingolstadt?") return false so we do not attach ~17 KB of shell UI
 * vocabulary to ordinary reading questions.
 */
export function asksForRearrange(prompt) {
  const q = String(prompt || '').trim();
  if (!q) return false;
  return REARRANGE_INTENT_RE.test(q);
}

// A model list alone doesn't establish an ordering.
export function answeredRoute(route, agent, requested, reported) {
  if (!route?.strongerModel) return route;
  const knownLower = id => agent === 'claude'
    ? /\b(?:haiku|sonnet)\b/i.test(id)
    : LIGHT_MODEL_RE.test(id) && STRONG_MODEL_RE.test(route.strongerModel);
  if (knownLower(requested || '') && (!reported || knownLower(reported)) &&
      requested !== route.strongerModel && reported !== route.strongerModel) return route;
  return { ...route, strongerModel: null, strongerLabel: null };
}

const LIGHT_MODEL_RE = /\b(?:haiku|mini|nano|light|lite|flash|helium|sol|fast|small|spark)\b/i;
const STRONG_MODEL_RE = /\b(?:opus|strong|pro|max|ultra|astra|neon|fable|large|heavy)\b/i;

/**
 * Pick a model id for a tier from an agent's locally offered models without hardcoding version numbers.
 * Returns { model, strongerModel, strongerLabel }.
 */
export function pickModelForTier(agent, tier, availableModels = []) {
  if (agent === 'claude') {
    // Claude Code takes short family aliases and resolves them to the newest version itself.
    if (tier === 'quick') return { model: 'haiku', strongerModel: 'opus', strongerLabel: 'Opus' };
    if (tier === 'strong') return { model: 'opus', strongerModel: null, strongerLabel: null };
    return { model: 'sonnet', strongerModel: 'opus', strongerLabel: 'Opus' };
  }

  const list = Array.isArray(availableModels)
    ? availableModels.map((m) => (typeof m === 'string' ? { id: m, label: formatModelLabel(m) || m } : m)).filter((m) => m?.id)
    : [];
  if (!list.length) {
    return { model: null, strongerModel: null, strongerLabel: null };
  }

  const strong = list.find((m) => STRONG_MODEL_RE.test(m.id) || STRONG_MODEL_RE.test(m.label || '')) || list[0];
  const light = list.find((m) => LIGHT_MODEL_RE.test(m.id) || LIGHT_MODEL_RE.test(m.label || '')) || list.at(-1);
  const middle = list.find((m) => m.id !== strong.id && m.id !== light.id) || light;

  if (tier === 'quick') {
    const up = strong.id !== light.id ? strong : null;
    return {
      model: light.id,
      strongerModel: up ? up.id : null,
      strongerLabel: up ? (up.label || formatModelLabel(up.id) || up.id) : null,
    };
  }
  if (tier === 'strong') {
    return { model: strong.id, strongerModel: null, strongerLabel: null };
  }
  const up = strong.id !== middle.id ? strong : null;
  return {
    model: middle.id,
    strongerModel: up ? up.id : null,
    strongerLabel: up ? (up.label || formatModelLabel(up.id) || up.id) : null,
  };
}

/**
 * Route a question purely by deterministic local rules.
 * Work on files, whole-book reading, and chapter checks NEVER go to the small model by themselves.
 */
export function routeQuestion({
  trigger = 'normal', // 'quick' | 'normal' | 'stronger'
  prompt = '',
  quote = '',
  place = 'reader',
  wholeBook = false,
  isWork = false,
  isCheck = false,
  escalatedKinds = [],
  agent = 'claude',
  availableModels = [],
} = {}) {
  const q = String(prompt || '').trim();
  const sel = String(quote || '').trim();
  const surface = String(place || 'reader').toLowerCase();
  const kind = classifyQuestionKind(q);
  const escalated = new Set(Array.isArray(escalatedKinds) ? escalatedKinds : []);

  let tier;
  let reason;

  // 1. Work on files, whole-book reading, and chapter checks never go to the small model on their own.
  if ((trigger !== 'stronger' && asksForAction(q)) || isWork || wholeBook || isCheck || surface === 'work' || surface === 'errand' || surface === 'check') {
    tier = (wholeBook || isCheck || kind === 'deep' || q.length > 220) ? 'strong' : 'normal';
    reason = wholeBook ? 'whole-book' : isCheck ? 'chapter-check' : 'work';
  }
  // 2. Explicit escalation ("Ask Opus" / "Ask a stronger one").
  else if (trigger === 'stronger') {
    tier = 'strong';
    reason = 'escalated-by-user';
  }
  else if (RECALL_RE.test(q) && kind !== 'deep') {
    tier = 'normal';
    reason = 'earlier-recall';
  }
  else if (
    /\b(?:pace|pacing|structure|several chapters|multiple chapters|other chapters|earlier chapters|rest of the (?:scene|chapter|book))\b/i.test(q) &&
    !(trigger !== 'quick' && (DEEP_STRONG_RE.test(q) || q.length > 220 || sel.length > 1200))
  ) {
    tier = 'normal';
    reason = 'wider-context';
  }
  // 3. Explicit Quick Ask key (Shift+A): small & fast unless the question is clearly deep/long or user escalated this kind.
  else if (trigger === 'quick') {
    if (kind === 'deep' || q.length > 260 || sel.length > 1200) {
      tier = 'normal';
      reason = 'quick-upgraded-complex';
    } else if (escalated.has(kind)) {
      tier = 'normal';
      reason = 'quick-upgraded-prior-escalation';
    } else {
      tier = 'quick';
      reason = 'quick-key';
    }
  }
  // 4. Normal Ask under "Alexandria chooses".
  else {
    const readingLike = surface === 'reader' || surface === 'library' || surface === 'note' || surface === 'notes' || surface === 'memory' || surface === 'human-memory' || (surface === 'studio' && sel.length > 0);
    if (kind === 'deep' || q.length > 220 || sel.length > 1200) {
      tier = 'strong';
      reason = kind === 'deep' ? 'deep-question' : 'long-question-or-selection';
    } else if (readingLike && q.length <= 120 && sel.length <= 450 && (kind === 'define' || kind === 'gloss' || kind === 'reference')) {
      tier = escalated.has(kind) ? 'normal' : 'quick';
      reason = escalated.has(kind) ? 'prior-escalation' : `short-${kind}`;
    } else if (surface === 'reader' && q.length <= 80 && sel.length <= 280 && kind === 'general' && !escalated.has(kind)) {
      tier = 'quick';
      reason = 'short-reader-question';
    } else {
      tier = 'normal';
      reason = surface === 'studio' ? 'writing-default' : 'usual-question';
    }
  }

  const needsStrong = tier === 'normal' && (
    isWork || surface === 'work' || surface === 'errand' || surface === 'check' ||
    sel.length > 1200 || /\b(?:compare|contrast|comparison)\b/i.test(q)
  );
  const picked = pickModelForTier(agent, needsStrong && agent !== 'claude' && availableModels?.length === 2 ? 'strong' : tier, availableModels);
  return {
    tier,
    kind,
    reason,
    model: picked.model,
    strongerModel: picked.strongerModel,
    strongerLabel: picked.strongerLabel,
    effort: tier === 'quick' ? 'low' : null,
    quickContext: tier === 'quick',
  };
}
