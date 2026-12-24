/* Is it an order to show things otherwise, or something to be answered in words? An order has to be one: it begins as an
   order ("make", "put", "could you hide", "I want") and is about the page, or it is nothing but such words ("larger type").
   Everything else is answered, whatever it names; with its answer an agent can still arrange. So a wrong guess that way
   costs little, and the other way round no answer comes. */
const re = (s) => new RegExp(s, 'i'), any = (s) => `(?:${s.trim().replace(/\s+/g, '|')})`;

const MORE = any('darker lighter brighter dimmer paler warmer cooler bigger larger smaller wider narrower quieter calmer softer easier tighter looser bolder thinner');
const LOOK = any(`${MORE} dark light bright warm cool big large small wide narrow quiet calm night day winter evening dusk dawn candlelit`);
const PAGE = any('page screen type columns? margins? font typeface colou?rs theme contrast background spacing');   // the page's own
const SEEN = any(`${PAGE} text light letters lines colou?r`);                                                      // and what can be the writing's as well
const PARTS = '(?:margins?|navigation|nav|chrome|menus?|typeface|fonts?|(?:text|type|font|letter) size|line spacing|columns?|glosses|provenance|clutter|glare)\\b';
const TONE = /\b(?:quiet|calm|soft|warm|cool|light|easi|tight|loos|bold|thinn)(?:er)?\b/i;                          // said of a page and of a sentence
const STORY = /\b(?:chapter|scenes?|paragraphs?|sentences?|passages?|essay|ending|beginning|dialogue|story|voice|summary|outline|poem|stanza|he|she|his|her|they|their)\b/i;
// "More background", "the margins" are the page's only as long as nothing after them says of what: "on the author", "he wrote in".
const ENDS = '(?=$| (?:here|now|again|today|tonight|please|(?:on|for) (?:this|the) page|between the lines|(?:for|at|in the) (?:night|day|evening|reading))$)';
const FACED = `(?:(?:more|less) (?:contrast|spacing|space|glare|clutter)|light (?:theme|background|colou?rs)|(?:another|different) (?:font|typeface))\\b${ENDS}`, WORN = `(?:another|a different) theme\\b${ENDS}`;
const THE = '(?: (?:the|my|your|this|these|all|agent))* ', A_BIT = '(?:a (?:bit|little|touch|shade|lot) |(?:all|look|feel|even|much|far|slightly|somewhat|rather|too|in|for|to|at|into) )*';

// Said before a request, and nothing by themselves: "please", "hey". Then what makes a request of a question: "could you", "can we have".
const FIRST = /^(?:(?:please|pls|kindly|hey|hi|hello|ok|okay|so|and|now|then|just|do)\b[\s,]*)+(?=\S)/i;
const WISH = /^(?:would you mind |(?:can|could|would|will) you (?:(?:please|just) )*|(?:can|could|may) (?:i|we) (?:please )?(?:have|see) |(?:i|we)(?:'d| would)? (?:really )?(?:want|like|love|prefer|need) (?:to (?:have|see) )?|let(?:'s| us| me) (?:(?:have|see|try) )?|any chance of )/i;

// ---- orders that only the page can be meant by ----
const ALTERS = [
  re(`^(?:dim|darken|brighten|enlarge|(?:turn|tone) (?:up|down))(?:$|${THE}(?:${SEEN}\\b|${PARTS}))`),
  re(`^(?:widen|narrow|calm|quieten|rearrange|zoom|warm|lighten|declutter)(?: (?:in|out))?(?:$|${THE}(?:${PAGE}\\b|${PARTS}))`),
  re(`^(?:hide|fold|unfold|collapse|expand|(?:take|put|clear) away|turn off|switch off|get rid of|lose|cut|clear|clean up|tidy up)(?: (?:everything|all of it)\\b|${THE}(?:${PARTS}|(?:notes|marks)\\b|chapters$))`),
  re(`^(?:increase|decrease|reduce|raise|lower|adjust|change) (?:the |this )?(?:${SEEN}|${PARTS})(?: (?:a (?:bit|little)|size))?$`),
];
const PLAIN = [
  /^(?:undo|revert|step back|go back|dim|darken|hide)(?: (?:it|this|that|again|once|twice|once more|the last (?:one|change)))*$/i,
  re(`^(?:(?:turn|switch) (?:on|off)|enable|go(?: to| into)?|use) (?:the )?(?:dark|night|light|day) (?:mode|theme|colou?rs)$|^go (?:a (?:bit|little) )?${MORE}$`),
  /^brighten it$|^turn (?:it|this) (?:up|down)(?: a (?:bit|little))?$/i,
  /^(?:keep|save) (?:(?:this|the) view|this page|the page (?:so|like this|as it is))(?: as .*)?$/i,
  /^(?:(?:my|your|the|all) )*(?:notes|marks) (?:beside|inline|in the margin|under|below)\b[^,]*$|^(?:more )?room for (?:my |the )?(?:notes|marks)$|^only the (?:text|page)$/i,
];
const AT_LAST = re(`[,.;!] ?(?:so |and |please )*make (?:it|this|the page) ${A_BIT}${LOOK}$`);                    // "this is too bright, make it darker"

// ---- orders that can be about anything: what follows has to be about the page ----
const DOES = /^(?:make|making|move|put|set|show|turn|switch|change|use|give|bring|keep|take|increase|decrease|reduce|raise|lower|leave|add|open|close|remove|drop|clear|lay|place|try|adjust|get|go back)(?: (?:me|us))?(?: |$)/i;
const NOTES = "(?:(?:my|your|the|all|own|only|just|agents?'?s?|margin) )+(?:notes|marks)\\b", PLACED = '(?:$|only|beside|inline|under|below|above|over|next to|away|off|aside|out|here|again|to the |in the margin|on the (?:left|right|side|page)|at the )';
const ABOUT = [
  re(`^(?:it|this|that|things|everything) ${A_BIT}${LOOK}\\b`),                                                    // make it darker
  re(`^(?:it|this|that|the page) look .*\\b${LOOK}\\b`),                                                           // make this look like a winter night
  re(`^${NOTES} ?${PLACED}`),                                                                                      // put my notes beside the page
  re(`^(?:more |some )?room for\\b|^what matters$|\\beasier on (?:my|the) eyes$|^(?:this|the) page for\\b`),
  re(`^(?:it )?to (?:the |a )?${LOOK}(?: (?:mode|theme|colou?rs))?$`),                                             // switch to night
  re(`\\b${SEEN} ${A_BIT}(?:${LOOK}|up|down|higher|lower)\\b|\\b(?:${MORE}|dark) ${SEEN}\\b|\\b${FACED}|\\b${WORN}|\\b(?:words|writing|print) ${A_BIT}(?:bigger|larger|smaller)\\b`), // the type larger, a warmer light
];
const KEPT = ABOUT.slice(2, 5);                                                                                     // of these, what can be given or shown as well
const PART = re(`^(?:(?:the|my|your|a|an|this|these|all|more|less|no|some|two|${MORE}) )*${PARTS}(?:${ENDS}| (?:${A_BIT}(?:${LOOK}|up|down|higher|lower)|away|off|on|out|aside|beside|below|under|above|back|and)\\b)`);   // the navigation away
// "Give me", "show me" ask for things in a book as well: what they name has to be the end of it.
const GIVEN = re(`^(?:(?:the|my|your|a|an|this|these|all|some|much|${MORE}|dark|night|day) )*(?:${MORE} ${SEEN}\\b|${FACED}|(?:dark|night|day|light) theme\\b|${PARTS})${ENDS}`);

// ---- nothing but such words: "larger type", "a warmer light", "night" ----
const ONLY = new Set(`${LOOK} ${SEEN} ${PARTS} colour colours color colors column columns margin margins font fonts letter clutter glare eyes mode space room a an the my your some something anything more less fewer no much bit little touch even for at on in with of and but between now today tonight here only too than it this way again another different`.match(/[a-z]+/g));
const MORES = re(`\\b${MORE}\\b`), NAMED = re(`\\b${MORE}\\b|^(?:a |an )?${FACED}|^(?:no|less|without) (?:the )?${PARTS}|^(?:for |at )?(?:dark|night)$|^for day$|^(?:dark|night|day|light) (?:mode|theme|colou?rs)$|^late at night$|^for drafting$`);
const OWN = re(`\\b(?:${PAGE}\\b|${PARTS})`);

// ---- a length for a manuscript: "ninety thousand words by March", "500 words a day" ----
const MANY = '(?:\\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)';
const UNTIL = '(?:target|goal|(?:a|per|every|each) day|daily|by (?:(?:the|next|new) )*(?:end|week|month|year|\\d|first|last|jan|feb|mar|apr|may|june|july|aug|sep|oct|nov|dec|spring|summer|autumn|fall|winter|christmas|easter))';
const AIM = re(`^(?:(?:set|make|give|write|aim|have|reach) )?(?:(?:me|myself|for|at|it|to|a|an|the|my|new|daily|of|about|around) )*(?:(?:target|goal)\\b.*\\b${MANY}.*\\bwords\\b|${MANY}(?:(?:[ ,.-]|and )*${MANY})* (?:new |more )?words\\b.*\\b${UNTIL})`);

// ---- lists: what order they have, and which of them you see ----
const SORTS = /^(?:(?:sort|order|group|filter|arrange) (?:by|the|this|that|my|your|these|them|it|all|everything|books?|notes?|entries|list|library)\b|rearrange\b|pull\b|clear (?:the |this )?(?:pull|filter|set)\b)/i;
const LISTED = '(?:by (?:author|title|kind|count|agent|status|year|date|confidence|subject|language|length)|alphabetical(?:ly)?|(?:newest|oldest|strongest|latest|longest|shortest|most marked) (?:first|on top)|kept only|chronological(?:ly)?|when acquired|most marked|contested|dismissed|unreviewed|believes|hypothes[ei]s|research|readings?|(?:only |just )?(?:my|your) notes)';
const LIST_END = re(`(?:^|[:,] ?(?:then |and )?|^(?:only|just|all|the|everything) )${LISTED}$`), LIST_HAS = re(`^(?:(?:only|just|all|the|everything) )*(?:all$|${LISTED}\\b)|\\b(?:newest|oldest|strongest) first$|\\bbears? on\\b`);

const HIDES = re(`^(?:hide|without) (?:(?:all|the|my) )*${LISTED}$`);

// ---- the morning page: what leads it, and what stands on it ----
const LEADS = /^(?:lead|begin|start|open) (?:with|from) (?:the|my|a|an|this|that|another|something|today's|yesterday's)\b[^,.;:!?]{1,40}(?:,? and .*)?$|^compose\b|^(?:(?:suggest|write|ask|make|show|try|pick|choose|give) )?(?:me )?(?:another|a different|a new) (?:one|question|page)\b|^(?:leave out|without|swap) (?:the|my|this|that)\b[^,.;:!?]{1,40}$/i;
const LAYS = /^(?:put|move|set|bring|take|drop) (?!(?:me|us|him|her|them|yourself) ).*\b(?:first|last|top|bottom|foot|head|left|right|under|below|above|over|next to|up|down|off|away|aside|lead|before|after|beside|back|out)\b/i;
const FIRSTS = /^(?:the|my) (?!.*\b(?:is|was|are|were|comes?|came|stands?|stood)\b)[^,.;:!?]{2,30} (?:first|last|on top|at the (?:top|bottom|foot)|on the (?:left|right))$/i;

/** said: the words without the agent's name. place: where you are. names: what the themes are called. */
export function isOrder(said, place, names = []) {
  const whole = said.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim(); if (!whole) return false;
  if (place === 'graph') return true;                                                                              // there a request is about the drawing
  const own = place === 'reader' || place === 'studio', line = whole.replace(FIRST, ''), wish = WISH.exec(line), asked = /[?？؟]$/.test(line) && !wish;
  const core = (wish ? line.slice(wish[0].length) : line).replace(FIRST, '').replace(/[\s,]*\b(?:please|pls|thanks|thank you)\W*$/i, '').replace(/[\s.!?…？؟]+$/, '');
  if (!own && /^what bears on\b/i.test(core)) return true;
  const tone = place === 'studio' && TONE.test(core) && !OWN.test(core), story = tone || (own && STORY.test(core));   // "softer": the page, or what you wrote?
  if (!tone && NAMED.test(core) && core.toLowerCase().split(/[ ,]+/).every((w) => ONLY.has(w))) return !asked || MORES.test(core);
  if (asked) return false;
  if (place === 'studio' && AIM.test(core)) return true;
  if (PLAIN.some((r) => r.test(core)) || AT_LAST.test(core) || (!story && ALTERS.some((r) => r.test(core)))) return true;
  const does = DOES.exec(core + ' '), rest = does ? core.slice(does[0].trimEnd().length).trim() : '', gives = /^(?:give|show|get|add)/i.test(core);
  if (rest && (gives ? !story && (GIVEN.test(rest) || KEPT.some((r) => r.test(rest))) : (!story && ABOUT.some((r) => r.test(rest))) || PART.test(rest))) return true;
  if (names.length) {
    const name = `(?:${names.join('|')})`; if (re(`^(?:the )?${name} theme$`).test(core)) return true;
    if (rest && re(`^(?:(?:it|this|the page) )?(?:(?:to|in|into) )?(?:the )?${name}(?: theme)?$`).test(rest) && (!gives || / theme$/i.test(rest))) return true;
  }
  if (place === 'morning' && [LEADS, LAYS, FIRSTS].some((r) => r.test(core))) return true;
  return !own && (SORTS.test(core) || LIST_END.test(core) || LIST_HAS.test(rest) || HIDES.test(core));
}
