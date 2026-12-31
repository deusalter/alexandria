// Plain-rules model router: runs strictly on this computer, never calls a model first.
// Decides tier ('quick' | 'normal' | 'strong'), effort, and small vs full context from:
//   - what was pressed (quick key vs normal Ask vs Ask a stronger one)
//   - kind and length of the question
//   - length of the chosen passage
//   - place (reading, writing, Work on files, whole-book reading, chapter checks)
//   - whether you pressed "Ask a stronger one" for this kind of question before
// Never hardcodes model version numbers.
import { COMMON_WORDS } from '../common-words.mjs';
import { formatModelLabel } from './models.mjs';

const DEFINE_RE = /^(?:what(?:'s| is| does| do| did| are)?|define|meaning of|etymology of|translate|in english|who(?:'s| is| was| were)?)\b/i;
const GLOSS_RE = /\b(?:say (?:this|it)(?: sentence| line)? (?:more )?simply|is this ironic|remind me who|in plain (?:english|words)|simpler|paraphrase|sum up|summari[sz]e this (?:sentence|line|passage)|who is speaking|who speaks|what is happening here|briefly|one sentence|short answer|in a word)\b/i;
const REF_RE = /^(?:when\b|where\b|which\b|what year\b|what century\b|how old\b|how many\b|where does\b|what battle\b|what city\b)/i;
const RECALL_RE = /\b(?:what did (?:we|you|i) (?:say|talk|discuss|conclude|find|ask|decide|establish|write|note)|what was (?:our|your|the) (?:earlier|previous) (?:answer|discussion|conclusion|explanation)|earlier (?:question|answer|exchange|discussion|conversation)|previously (?:said|discussed|asked)|remind me what (?:we|you)|did we (?:say|talk|discuss|ask)|who(?:'s| is| was| were)? (?:this|that|he|she|they) again\b|did (?:this|that|it|he|she|they) come up (?:before|earlier)|came up (?:before|earlier)|(?:happened|mentioned|appeared) (?:earlier|before)|fit(?:s)? with what i (?:said|wrote|decided) before|check earlier|is (?:he|she|they) lying\b|(?:check )?my (?:notes?|marks?)\b|who else is (?:tied|linked|connected) to\b|(?:tied|linked|connected) to (?:her|him|them|this)\b|match(?:es)? the draft\b)\b/i;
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
  const q = String(prompt || '').trim();
  if (isUndoRequest(q) || (!/[?？؟]$/.test(q) && /\bundo\b/i.test(q))) return true;
  return /\b(?:remember|forget|memorize|memorise|unlearn|correct|update|change|save|keep|store|delete|remove|add|create|make|write|edit|rewrite|revise|rename|move|copy|replace|insert|append|erase|clear\s+(?:the|my|all|this|that|memory|list|notes?|marks?|filter|search|history|draft|everything)|restore|open|close|show|hide|draw|arrange|rearrange|organize|organise|sort|filter|group|pin|highlight|mark|bookmark|connect|link|zoom|export|import|send|run|work on|take (?:a )?note|go to|switch|turn|set|put|fix|amend|record|note down|bring up|lay out)\b/i.test(q);
}

const THEME_NAMES_RE = '(?:mordant|proof|legenda|selvedge|habitus|glossa|tacet|fairsheet|fair sheet|lucubration|zwischenraum|engine)';

// Lightweight deterministic typo/shorthand normalization on UI vocabulary words,
// used only when checking whether a short message is a page-rearrangement request.
// Never mutates real English words or the text sent to the agent.
const UI_SLIP_CANONICAL = [
  'bigger', 'larger', 'smaller', 'wider', 'narrower', 'thinner', 'tighter', 'looser',
  'darker', 'lighter', 'brighter', 'dimmer', 'warmer', 'cooler', 'softer', 'calmer', 'quieter',
  'small', 'bright', 'dark', 'light', 'night', 'mode', 'theme', 'font', 'text', 'type',
  'letters', 'column', 'margin', 'margins', 'lines', 'spacing', 'leading', 'between',
  'screen', 'fullscreen', 'sidebar', 'clutter', 'contrast', 'readable', 'background',
  'color', 'colors', 'center', 'please', 'focus', 'cramped', 'glare', 'distraction',
  'mordant', 'legenda', 'selvedge', 'habitus', 'glossa', 'fairsheet', 'lucubration', 'zwischenraum',
];
const UI_SLIP_EXACT = new Map([
  ['pls', 'please'],
  ['plz', 'please'],
  ['cant', "can't"],
  ['dont', "don't"],
  ['wont', "won't"],
  ['centre', 'center'],
  ['centr', 'center'],
  ['colour', 'color'],
  ['colours', 'colors'],
  ['colur', 'color'],
  ['colurs', 'colors'],
  ['clour', 'color'],
  ['clours', 'colors'],
  ['colr', 'color'],
  ['colrs', 'colors'],
  ['darkmode', 'dark mode'],
  ['nightmode', 'night mode'],
  ['daymode', 'day mode'],
  ['lightmode', 'light mode'],
  ['focusmode', 'focus mode'],
  ['zenmode', 'zen mode'],
  ['textsize', 'text size'],
  ['fontsize', 'font size'],
  ['linespacing', 'line spacing'],
  ['fulscreen', 'full screen'],
  ['fullscreen', 'full screen'],
]);
const UI_SLIP_EXCLUDE = new Set([
  ...UI_SLIP_CANONICAL,
  ...COMMON_WORDS,
  'bight', 'lager', 'scree', 'pease', 'thee', 'nigh', 'clam', 'hied', 'erst',
  'juts', 'lien', 'entre', 'poof', 'prof', 'facet', 'tact', 'gloss', 'legend',
  'habits', 'enter', 'centre', 'center', 'colour', 'colours',
]);

const UI_CANONICAL_SET = new Set(UI_SLIP_CANONICAL);
const UI_SLIP_MAP = (() => {
  const map = new Map();
  const ambiguous = new Set();
  const add = (variant, target) => {
    if (!variant || variant === target || UI_SLIP_EXCLUDE.has(variant) || UI_SLIP_EXACT.has(variant)) return;
    if (ambiguous.has(variant)) return;
    const prev = map.get(variant);
    if (prev && prev !== target) {
      map.delete(variant);
      ambiguous.add(variant);
    } else {
      map.set(variant, target);
    }
  };
  for (const word of UI_SLIP_CANONICAL) {
    if (word.length >= 4) {
      for (let i = 0; i < word.length - 1; i++) {
        if (word[i] === word[i + 1]) continue;
        add(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2), word);
      }
    }
    if (word.length >= 5) {
      for (let i = 0; i < word.length; i++) {
        add(word.slice(0, i) + word.slice(i + 1), word);
      }
    }
  }
  return map;
})();

function normalizeUiSlips(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\b[a-z']{3,18}\b/g, (tok) => {
      if (UI_SLIP_EXACT.has(tok)) return UI_SLIP_EXACT.get(tok);
      if (UI_CANONICAL_SET.has(tok) || UI_SLIP_EXCLUDE.has(tok)) return tok;
      if (UI_SLIP_MAP.has(tok)) return UI_SLIP_MAP.get(tok);
      // Collapse a single extra doubled letter (e.g. "biggger" -> "bigger", "colummn" -> "column")
      if (tok.length >= 5 && /(.)\1/.test(tok)) {
        for (let i = 0; i < tok.length - 1; i++) {
          if (tok[i] === tok[i + 1]) {
            const candidate = tok.slice(0, i) + tok.slice(i + 1);
            if (UI_CANONICAL_SET.has(candidate)) return candidate;
            if (UI_SLIP_EXACT.has(candidate)) return UI_SLIP_EXACT.get(candidate);
          }
        }
      }
      return tok;
    });
}

// Request-shaped prefixes: an instruction at the start of the message, or after "and"/punctuation
// only when introduced by an explicit polite request ("please", "can you", "could you", etc.).
const START_LEAD = String.raw`^\s*(?:(?:(?:can|could|would|will)\s+(?:you|we)|i(?:'d|\s+would)\s+like(?:\s+you)?\s+to|i\s+want(?:\s+you)?\s+to|let(?:'s|\s+us)|please|go\s+ahead\s+and)\s+(?:please\s+)?)?`;
const POLITE_CLAUSE = String.raw`(?:[,;]\s*(?:and\s+)?|\band\s+)(?:(?:can|could|would|will)\s+(?:you|we)|i(?:'d|\s+would)\s+like(?:\s+you)?\s+to|i\s+want(?:\s+you)?\s+to|let(?:'s|\s+us)|please)\s+(?:please\s+)?`;
const REQ_LEAD = String.raw`(?:${START_LEAD}|${POLITE_CLAUSE})`;
const POLITE_LEAD = String.raw`(?:^|(?:[,;]\s*(?:and\s+)?|\band\s+))(?:(?:can|could|would|will)\s+(?:you|we|i)|(?:i(?:'d|\s+would)\s+like|i\s+want|let(?:'s|\s+us)|please))\b`;

// Messages beginning with undo/revert/take ... back/put ... back (optionally after conversational leads
// or a name), or any polite modal ("can/could/would/will you/we/i" followed within a few words by undo/revert/
// take ... back/put ... back), always carry rearrange actions, question mark or not, unless they end in a
// third-party tag question ("Undo the treaty, could they?").
// Each way of consuming a leading word is mutually exclusive (punctuation-terminated vs space-terminated)
// so long comma-separated lists never backtrack.
const UNDO_LEAD = String.raw`^\s*(?:[a-z]{2,18}\s*[,:;—–]\s*|(?:please|ok(?:ay)?|and|hey|just|now|so|sorry|actually)\s+)*(?:(?:can|could|would|will)[\s,()]+(?:you|we|i)(?:[\s,()]+[^\s,().?!;:]+){0,5}[\s,()]+)?`;
const UNDO_ACTION = String.raw`(?:undo|revert|(?:take|put)\s+(?:back\b|(?:it|that|this|those|these|the\s+(?:[a-z]+\s+){0,2}[a-z]+)\s+back\b))`;
const UNDO_REQUEST_RE = new RegExp(`${UNDO_LEAD}${UNDO_ACTION}`, 'i');
const POLITE_UNDO_RE = new RegExp(String.raw`\b(?:can|could|would|will)[\s,()]+(?:you|we|i)\b(?:[\s,()]+[^\s,().?!;:]+){0,5}[\s,()]+${UNDO_ACTION}`, 'i');
const THIRD_PARTY_TAG_Q_RE = /,\s*(?:could|would|can|will|did|do|does|should)\s+(?:he|she|they|it)\s*[?？؟]+$/i;

function isUndoRequest(q) {
  const norm = normalizeUiSlips(q);
  return (UNDO_REQUEST_RE.test(norm) || POLITE_UNDO_RE.test(norm)) && !THIRD_PARTY_TAG_Q_RE.test(norm);
}

// Matches when the utterance has the shape of a request, command, or page complaint addressed to the interface —
// never on bare ordinary words inside a question about a book.
const PAGE_REQUEST_RE = new RegExp(
  [
    // 1. Imperative / polite appearance & typography requests ("Make the letters bigger", "can you make the lines further apart?")
    `${REQ_LEAD}make\\s+(?:it|this|the\\s+(?:page|screen|text|type|font|letters?|print|column|margins?|lines?|graph|background|view|colors?)|everything)\\s+(?:a\\s+(?:bit|little|lot|touch)\\s+|slightly\\s+|much\\s+)?(?:look\\s+like\\b|night|day|dark|light|darker|lighter|brighter|dimmer|warmer|cooler|softer|calmer|quieter|larger|bigger|smaller|easier\\s+on\\s+(?:my\\s+|the\\s+)?eyes|wider|narrower|thinner|closer|further|farther|tighter|looser|more\\s+readable)\\b`,
    `${REQ_LEAD}(?:switch|change|set|turn|go|try|use|enter|exit|leave|toggle)\\s+(?:to\\s+|into\\s+|back\\s+to\\s+|the\\s+)?(?:(?:a\\s+)?(?:quieter|warmer|cooler|darker|lighter|dimmer|brighter|softer|calmer)\\s+)?(?:(?:night|day|dark|light)(?:\\s+(?:mode|theme|look))?|focus\\s+mode|zen\\s+mode|reading\\s+mode|full\\s+screen|distraction[- ]?free(?:\\s+mode)?|serif\\s+font|sans[- ]?serif\\s+font|monospace\\s+font|${THEME_NAMES_RE}(?:\\s+(?:day|night|light|dark))?|constellation(?:\\s+view)?|celestial(?:\\s+view)?|cloisonn[eé](?:\\s+view)?|murmuration(?:\\s+view)?|pixelfield(?:\\s+view)?|planet(?:\\s+view)?|atlas(?:\\s+view)?)\\b`,
    `${POLITE_LEAD}[^.?!]{0,20}\\b(?:read|see|view|write)\\s+(?:this\\s+)?in\\s+${THEME_NAMES_RE}(?:\\s+(?:day|night|light|dark))?\\b`,
    `${REQ_LEAD}(?:dim|lower|turn\\s+down|turn\\s+off|switch\\s+off|kill)\\s+the\\s+lights?\\b`,
    `${REQ_LEAD}(?:turn|switch)\\s+the\\s+lights?\\s+(?:off|out|down|on)\\b`,
    `${REQ_LEAD}(?:increase|decrease|adjust|change|set|bump|raise|lower)\\s+(?:the\\s+)?(?:font|type|text|letter|margin|column|line|spacing|leading|contrast)(?:\\s+size)?\\b`,
    `${REQ_LEAD}(?:give\\s+me|use|try)\\s+(?:a\\s+)?(?:bigger|larger|smaller|wider|narrower|thinner|warmer|cooler|softer|calmer|quieter|darker|lighter)\\s+(?:font|type|text|letters?|print|column|margins?|serif|sans[- ]?serif|monospace|spacing|background|colors?|light)\\b`,
    `${REQ_LEAD}(?:give\\s+me|add|use)\\s+more\\s+(?:space|room|spacing|breathing\\s+room)\\s+between\\s+(?:the\\s+)?(?:lines?|letters?|paragraphs?)\\b`,
    `${REQ_LEAD}(?:space|set|put)\\s+(?:the\\s+)?(?:lines?|letters?|paragraphs?)\\s+(?:a\\s+(?:bit|little)\\s+)?(?:further|farther|closer|wider|tighter|looser)(?:\\s+(?:apart|together))?\\b`,

    // 2. Imperative / polite layout, panel, desk, sorting, filtering, folding, goal & restore requests
    `${REQ_LEAD}(?:get\\s+rid\\s+of|lose|drop|ditch|hide|remove|clear|close)\\s+(?:everything(?:\\s+else)?|all|the\\s+(?:sidebar|bar|bars|rail|margins?|panels?|menus?|chrome|other\\s+notes?|filter|clutter|rest)|my\\s+(?:other\\s+)?notes?|unrelated|sidebar|bar|bars|rail|clutter)\\b`,
    `${REQ_LEAD}(?:put|place|open|set|lay|bring)\\s+(?:this|that|my|the|these|those|chapter\\s+\\d+|what\\s+i)\\b[^.?!]{0,65}\\b(?:beside|next\\s+to|alongside|side\\s+by\\s+side|together|on\\s+the\\s+desk|to\\s+the\\s+front)\\b`,
    `${REQ_LEAD}(?:open|show)\\s+chapter\\s+\\d+\\s+(?:next\\s+to|beside|alongside)\\b`,
    `${REQ_LEAD}(?:fold|unfold|collapse)\\s+(?:this|the)\\s+(?:chapter|page|text|notes?|sidebar|panel)\\b`,
    `${REQ_LEAD}(?:rearrange|arrange)\\s+(?:the\\s+)?(?:page|screen|desk|view|layout|notes?|library|shelf|shelves|graph)\\b`,
    `${REQ_LEAD}(?:sort|group|order|filter)\\s+(?:my|the)\\s+(?:notes?|books?|library|shelf|shelves|chapters?|graph|list)\\b`,
    `${REQ_LEAD}(?:show|display|keep)\\s+(?:me\\s+)?(?:only|just)\\s+(?:the\\s+|my\\s+|what\\s+)?(?:text|words|page|book|chapters?|notes?|marks?|highlights?|bookmarks?|character|what\\s+connects|links?|(?:red|blue|yellow|green|amber|grey|gray|purple|pink|orange)\\s+ones?)\\b`,
    `${REQ_LEAD}(?:gather|lay\\s+out|collect)\\s+(?:everything\\s+i\\s+(?:wrote|have)|all\\s+my\\s+notes?|my\\s+notes?)\\b`,
    String.raw`^\s*which\s+of\s+my\s+notes\b`,
    `${REQ_LEAD}(?:set|change|update)\\s+(?:my|the|a\\s+(?:daily|weekly))\\s+(?:word\\s+)?(?:goal|target)\\b`,
    `${REQ_LEAD}(?:reset|bring\\s+back|restore|go\\s+back\\s+to)\\s+(?:the\\s+)?(?:way\\s+(?:the\\s+page|it)\\s+looked|how\\s+it\\s+was|previous\\s+(?:view|layout|theme)|view|layout|page|default|defaults|original(?:\\s+look)?)\\b`,
    `${REQ_LEAD}(?:fade|dim|quiet|mute)\\s+(?:out\\s+)?(?:it|this|the\\s+(?:screen|page|light|lights|rest)|everything(?:\\s+else)?|all\\s+the\\s+rest|the\\s+others?|unrelated)\\b`,
    `${REQ_LEAD}(?:zoom|pan)\\s+(?:in|out|to|on)\\b`,
    `${REQ_LEAD}highlight\\s+(?:everything\\s+linked|all\\s+(?:links?|connections?|notes?)|the\\s+(?:links?|connections?|cluster|motif)|my\\s+notes?)\\b`,
    `${REQ_LEAD}center\\s+on\\s+(?!(?:what|why|how|whether)\\b|(?:the\\s+)?(?:meaning|symbolism|theme|irony|passage|sentence|line|paragraph|word|dialogue|scene)\\b)\\S+`,

    // 3. Non-English explicit UI appearance commands ("Pon el tema oscuro", "Mach die Schrift etwas größer", "Mets le thème sombre")
    String.raw`^\s*(?:pon|cambia|activa|usa|ponme)\b[^?]{0,40}\b(?:tema|modo|oscuro|claro|noche|letra|fuente|margen|columna)\b`,
    String.raw`^\s*(?:mach|stelle?|schalte?|wechsle|zeige?|verstecke?)\b[^?]{0,40}\b(?:schrift|text|thema|modus|dunkel|nacht|hell|rand|spalte|seitenleiste)\b`,
    String.raw`^\s*(?:mets|passe|change|affiche|cache)\b[^?]{0,40}\b(?:th[eè]me|mode|sombre|nuit|clair|police|texte|marge|colonne)\b`,
    String.raw`^\s*(?:metti|cambia|passa|mostra|nascondi)\b[^?]{0,40}\b(?:tema|modalit[aà]|scuro|notte|chiaro|testo|carattere|margine|colonna)\b`,
  ].join('|'),
  'i'
);

// Non-question focus-on commands (excludes close-reading prompts like "Focus on the second sentence: what is it saying?").
const FOCUS_VIEW_RE = new RegExp(
  `${REQ_LEAD}focus\\s+on\\s+(?!(?:the\\s+)?(?:(?:first|second|third|fourth|fifth|next|last|final|opening|closing|following|previous|this|that)\\s+)?(?:sentence|paragraph|line|word|phrase|clause|passage|dialogue|stanza|verse|quote|metaphor|imagery|tone|voice|symbol|theme|character|scene)\\b)\\S+`,
  'i'
);

// Direct physical/visual complaints about the page itself (never a question about a book).
const PAGE_COMPLAINT_RE = /^(?:(?:it(?:'s| is)|this is|(?:the\s+)?(?:text|type|font|letters?|print|page|screen|column|lines?|margins?)(?:\s+(?:is|are))?)\s+)?(?:(?:way|a\s+bit|a\s+little|slightly|much)\s+)?(?:too\s+(?:small|tiny|big|large|narrow|wide|cramped|tight|close|bright|dim|dark|glaring|harsh)(?:\s+(?:for\s+me|to\s+(?:read|write)|on\s+(?:my\s+)?eyes))?|hard\s+to\s+read|hard\s+on\s+(?:my\s+)?eyes|easier\s+on\s+(?:my\s+|the\s+)?eyes|barely\s+readable|unreadable|blinding|(?:i\s+)?can(?:'t|not)\s+read\s+this|(?:my\s+)?eyes\s+(?:hurt|are\s+hurting)|(?:hurts?|hurting|straining)\s+my\s+eyes)[.!]*$/i;

const GRAPH_REQUEST_RE = new RegExp(
  `${REQ_LEAD}(?:show|hide|zoom|pan|fade|dim|focus|center|foreground|highlight|quiet|group|arrange|rearrange|clear|reset|filter|switch|bring|undo|revert|step\\s+back)\\b[^.?!]{0,60}\\b(?:motifs?|clusters?|nodes?|edges?|constellation|celestial|cloisonn[eé]|murmuration|pixelfield|planet|atlas|landscape|archipelago|web|view|unrelated|connects?|linked|front|back|graph|rest|only)\\b`,
  'i'
);

const LITERARY_QUESTION_RE = /^(?:(?:and|but|so|also|wait)(?:[,:;—–-]\s*|\s+))?(?:who(?:'s| is| was| were)?\b|what(?:'s| is| are| was| were| does| do| did)?\b|why\b|when\b|where\b|how\b|which\b|does\b|do\b|did\b|is\b|are\b|was\b|were\b|can\b|could\b|should\b|would\b|will\b|has\b|have\b|had\b|explain\b|summari[sz]e\b|define\b|meaning\b|etymology\b|paraphrase\b|translate\b|describe\b|tighten\b|rewrite\b|rework\b|revise\b|edit\b|fix\b|check\b|compare\b|contrast\b|analy[sz]e\b|critique\b|find\b|tell\s+me\b|give\s+me\b|remind\s+me\b|say\s+(?:this|it)\b|in\s+(?:plain|english)\b|read\b|make\s+(?:her|him|them|this\s+(?:line|sentence|scene|dialogue|character|paragraph|opening|ending))\b|too\s+(?:long|short|slow|fast|repetitive|wordy|much)\b|any\s+contradiction|wait\s+what|huh\b|tldr\b|i\s+don'?t\s+get\b)/i;

function isPageRearrangeRequest(q, place = '') {
  if (!q) return false;
  const norm = normalizeUiSlips(q);
  const isQuestion = /[?？؟]$/.test(norm);
  // 1. Messages starting with undo / revert / take ... back / put ... back, or any polite modal undo, always carry actions.
  if ((UNDO_REQUEST_RE.test(norm) || POLITE_UNDO_RE.test(norm)) && !THIRD_PARTY_TAG_Q_RE.test(norm)) return true;
  if (PAGE_REQUEST_RE.test(norm)) {
    // Never let a question about centering/zooming in the text slip through.
    if (isQuestion && /\b(?:center\s+on|zoom\s+(?:in|out|to|on))\b/i.test(norm) && !/^(?:can|could|would|will)\s+(?:you|we)\b/i.test(norm)) {
      return false;
    }
    return true;
  }
  if (!isQuestion && FOCUS_VIEW_RE.test(norm)) return true;
  if (!isQuestion && PAGE_COMPLAINT_RE.test(norm)) return true;
  if (place === 'graph' && GRAPH_REQUEST_RE.test(norm)) return true;
  // 2. Short non-question message (up to 6 words) not starting with a question word or plain literary verb
  //    carries rearrange actions too so terse/misspelt UI requests ("dim it", "txt biger", "nite mode") never fail.
  if (!isQuestion) {
    const words = q.split(/\s+/).filter(Boolean);
    if (words.length >= 1 && words.length <= 6 && !LITERARY_QUESTION_RE.test(q) && !LITERARY_QUESTION_RE.test(norm)) {
      return true;
    }
  }
  return false;
}

const SHORT_CONFIRM_RE = /^(?:yes|yeah|yep|sure|ok|okay|please do|do it|do that|go ahead|sounds good|yes,?\s*(?:please|do that|do it|go ahead)|sí|si|ja|oui|はい|好|可以)\b/i;

/**
 * Whether a question should receive the full rearrangement vocabulary JSON rather than
 * the compact one-line verb list.
 */
export function asksForRearrange(prompt, { place = '', priorTurns = [] } = {}) {
  const q = String(prompt || '').trim();
  if (!q) return false;
  if (isPageRearrangeRequest(q, place)) return true;
  const hasPriorAgent = Array.isArray(priorTurns) && priorTurns.some((t) => t && t.by !== 'you' && t.status !== 'failed');
  if (hasPriorAgent && q.length <= 45 && SHORT_CONFIRM_RE.test(q)) return true;
  // Short non-question non-text messages (including non-English UI requests) get full details on
  // Studio/Notes/Graph; in the Reader, only explicit page-shaped requests pull full vocabulary.
  if (place !== 'reader' && q.length <= 64 && !LITERARY_QUESTION_RE.test(q) && !/[?？؟]$/.test(q)) return true;
  return false;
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

  // 1. Work on files, whole-book reading, chapter checks, and explicit page-rearrangement requests never go to the small quick-only path.
  const isRearrange = trigger !== 'stronger' && isPageRearrangeRequest(q, surface);
  if ((trigger !== 'stronger' && (asksForAction(q) || isRearrange)) || isWork || wholeBook || isCheck || surface === 'work' || surface === 'errand' || surface === 'check') {
    tier = (wholeBook || isCheck || kind === 'deep' || q.length > 220) ? 'strong' : 'normal';
    reason = wholeBook ? 'whole-book' : isCheck ? 'chapter-check' : (isRearrange && !asksForAction(q) ? 'rearrange' : 'work');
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
