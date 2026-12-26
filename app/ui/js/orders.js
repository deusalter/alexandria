/* Is it an order to show things otherwise, or something to be answered in words? Only what can be nothing else is an order:
   every word of it is one for the page ("make the type larger"), the lists ("newest first") or the morning ("lead with the
   lake"). One word more, "make the type of man he is clearer", and it is answered, whatever it names; with its answer an agent
   can still arrange. So a wrong guess that way costs little, and the other way round no answer comes. */
const any = (s) => `(?:${s.trim().replace(/\s+/g, '|')})`;   // in here _ is the space within a name
const whole = (...s) => new RegExp(`^(?:${s.join('|').replace(/_/g, ' ')})$`, 'i');

// ---- the words for the page ----
const BASE = any('dark light bright warm cool big large small wide narrow quiet calm soft dim');
const MOOD = any(`darker lighter brighter dimmer paler warmer cooler bigger larger smaller wider narrower quieter calmer softer (?:more|less)_(?:dark|bright|warm|cool|quiet|calm|soft|wide|narrow)`);
const MORE = any(`${MOOD} tighter looser bolder thinner`);
const HUE = any('black white gr[ae]y sepia cream beige brown blue green yellow amber');
const SIZE = '(?:text|type|font|letter)_size', PARTS = any(`margins? navigation nav chrome menus? provenance clutter glare glosses side_?(?:bar|panel) toolbars? ${SIZE} line_spacing`);
const ROOM = any('morning library notes? memory studio reader reading writing editor page'), LEAF = `(?:${ROOM}_)?(?:page|screen|background|fonts?|text|type|columns?)`;
const PLACE = `(?:(?:${ROOM}_)?(?:page|screen|view)|library|studio|reader|memory)`, KEPT = `(?:(?:dark|light|night|day)_)?(?:theme|mode)`;
const OWN = any(`${PARTS} (?:${ROOM}_)?(?:page|screen|background|fonts?|columns?) ${ROOM}_(?:area|view) ${KEPT} typeface colou?rs contrast spacing brightness`);   // the page's alone
const SEEN = any(`${OWN} ${LEAF} lights? letters lines words writing print colou?r`);   // and what can be the writing's as well
const NOTES = any('notes marks highlights');
const IT = any('it this that everything things all_of_it');
const THE = '(?:(?:the|my|your|this|these|those|that|all|own|agent|agents?\'s?|margin|whole) )*';
const BIT = '(?:(?:a_bit|a_little|a_touch|a_shade|a_lot|a_tad|all|even|much|far|slightly|somewhat|rather|look|feel|still|just) )*';
const DAY = any('night day evening afternoon');
// What may still follow. "More background" is the page's; "more background on the author" is not.
const TAIL = `(?: (?:here|now|again|today|tonight|a_bit|a_little|a_lot|a_touch|slightly|somewhat|please|for_me|for_now|in_here|(?:one|a)_(?:step|notch)|to_read|in_bed|late_at_night|at_night|(?:on|for|in|across)_(?:(?:this|the|my|all|every)_)?${PLACE}s?|for_(?:mornings|evenings|nights)|this_${DAY}|for_(?:my|the)_eyes|for_reading|(?:for|in_the|for_the)_${DAY}|than_(?:this|it_is|now|before)))*`;

// ---- orders for the page ----
const SET = any('make making turn set get have let change put render'), GIVE = '(?:(?:give|show|get|use|try|add|set|have|choose|pick|bring)(?:_me|_us)? |(?:switch|change|go|go_back)_to )?';
const SOME = '(?:(?:a|an|the|some|any|much|my|even|slightly|somewhat|a_bit|a_little) )*';
const HIDE = any('hide fold unfold collapse expand show close open remove drop lose cut clear clean_up tidy_up take_away put_away clear_away get_rid_of turn_on turn_off switch_on switch_off enable disable bring_back stop_showing without no less');
const UPDOWN = `${THE}${any(`lights? colou?rs contrast brightness glare type line_spacing ${SIZE}`)}`, MODE = `(?:the )?(?:dark|night|light|day|focus|reading)_(?:mode|theme|colou?rs)`;
const BESIDE = `(?:be |stand |right )?(?:(?:beside|next_to|alongside|under|underneath|below|above|over)(?: ${THE}(?:text|page|words|lines|passages?|paragraphs?|writing|chapter|draft|book)| it| this)?|inline|(?:in|into|to) ${THE}(?:left_|right_)?margins?|(?:on|to|at) the (?:left|right|side|bottom|foot|top|page)(?: (?:side|margin))?(?: of (?:it|the (?:page|text)))?)`;
const AWAY = any('away off off_(?:the|this)_(?:morning_)?page on out back aside again gone up down higher lower');
const PAGE = whole(
  `${SET} ${IT} ${BIT}${MOOD}${TAIL}`, `(?:make|turn|get|have) ${IT} ${BIT}${BASE}${TAIL}`,   // make it darker
  // the type larger
  `(?:${SET} )?${THE}${SEEN}(?: and ${THE}${SEEN}| (?:on|in) (?:the|this|my) ${PLACE})? ${BIT}${MORE}${TAIL}`, `${SET} (?:the|my) (?:library|studio) ${BIT}(?:${MOOD}|${BASE})${TAIL}`,
  `${SET} ${THE}${SEEN} ${BIT}${BASE}${TAIL}`,
  `${SET} ${THE}(?:lines|letters|paragraphs) ${BIT}(?:further|farther|closer|wider)_(?:apart|together)${TAIL}`,
  `${SET} ${THE}${any('background page screen text type letters font colou?rs')} (?:to |in )?(?:(?:a|dark|light|pale|warm|cool) )*${HUE}${TAIL}`,
  `(?:turn|tone|dial|bring) (?:(?:up|down) ${UPDOWN}|${UPDOWN} (?:up|down))${TAIL}`, `(?:turn|tone|dial) (?:it|this) (?:up|down)${TAIL}`,
  `(?:increase|decrease|reduce|raise|lower|lessen|soften|boost|adjust) ${THE}${any(`contrast brightness glare spacing margins? clutter lights? column_width line_spacing ${SIZE}`)}${TAIL}`,
  `(?:change|switch|adjust|swap) ${THE}${any(`theme fonts? typeface colou?rs background spacing margins? type ${SIZE}`)}${TAIL}`,
  // a warmer light; "a larger text" is a book
  `${GIVE}${SOME}${MORE} ${any(`${OWN} type lights? letters lines print`)}${TAIL}`, `${GIVE}(?:some |much |even |slightly )*${any('bigger larger smaller darker bolder')} text${TAIL}`,
  `${GIVE}${SOME}(?:(?:more|less|fewer|no|higher|lower|better)_)(?:contrast|(?:line_)?spacing|glare|clutter|brightness|margin|colou?rs?)${TAIL}`,
  `${GIVE}${SOME}more_(?:space|room|spacing) between the (?:lines|letters|paragraphs)${TAIL}`,
  `${GIVE}(?:(?:a|an|the) )?(?:${any('dark light night day')} (?:mode|theme|background|colou?rs|page|screen)|(?:focus|reading) mode|${HUE} (?:theme|background|screen))${TAIL}`,
  `${GIVE}(?:(?:a|another|a_different|a_new|some_other) )?(?:serif|sans|sans[- ]serif|other)?_?(?:font|typeface)${TAIL}`,
  `(?:(?:use|try|switch_to|change_to|set) )?(?:another|a_different)_theme${TAIL}`,
  `(?:go|switch|change)(?:_back)?(?: (?:to|in|into))? (?:the )?${BIT}(?:${MORE}|dark|light|night|day)${TAIL}`, `(?:turn|switch) (?:on|off) ${MODE}`, `(?:turn|switch) ${MODE} (?:on|off)`,
  `(?:enable|disable|use|go_into|go_to|start) ${MODE}`,
  `(?:put|set|have|turn|change|switch) ${THE}(?:it|this|${LEAF}|${PLACE}) (?:back )?(?:in|into|to|on) (?:(?:a|the|something) )?(?:${any('dark night light day')} (?:mode|theme|background|colou?rs)|(?:${MOOD}|${BASE}|${HUE}) (?:theme|background|colou?rs)|${MOOD})${TAIL}`,
  `(?:(?:put|set|have|show) )?${THE}(?:${LEAF}|${PLACE}|notes|draft|book) in ${any('dark night light day')} mode${TAIL}`, `(?:switch|change|turn) ${THE}(?:notes|draft|book) to ${MODE}`, `(?:use|try|show me|give me) (?:a|the) ${BASE} theme${TAIL}`,
  `make ${THE}${LEAF} full width`, `show ${THE}${LEAF} in full width`,
  // the navigation away
  `${HIDE} ${THE}${PARTS}(?: ${AWAY}| ${BESIDE})?${TAIL}`, `show_me ${THE}${any('margins? navigation nav chrome menus? glosses side_?(?:bar|panel) toolbars?')}${TAIL}`,
  `(?:(?:take|put|move|bring|turn|switch|get|clear|tidy) )?${THE}${PARTS} ${AWAY}${TAIL}`,
  `(?:hide|fold|unfold|collapse|expand|close|take_away|put_away|clear_away) ${THE}${NOTES}(?: ${BESIDE})?${TAIL}`, `(?:show|show_me) (?:${THE}(?:notes|marks)|my highlights)${TAIL}`,
  `(?:take|put|move|clear|tidy) ${THE}${NOTES} (?:away|off|off_(?:the|this)_page|aside|out)${TAIL}`, `(?:fold|unfold|collapse|hide) ${THE}chapters(?: (?:except|but) [^,.;:!?]{2,40})?${TAIL}`,
  `(?:(?:put|move|set|show|show_me|bring|place|lay|keep|open|have|let|get) )?(?:only |just )?${THE}${NOTES} ${BESIDE}${TAIL}`,   // my notes beside the page
  `(?:show|show_me|put|lay|set|bring) ${THE}(?:notes|marks|passages) (?:on|about|from) [^,.;:!?]{2,40} (?:beside|next_to|alongside) (?:it|${THE}(?:text|page|chapter|draft|essay))`,
  `(?:make |give |give_me |leave |add )?(?:more |some )?room for ${THE}${NOTES}`, `(?:hide|clear_away|take_away) everything(?: (?:but|except)(?: for)? ${THE}(?:text|page|words|writing|type))?`,
  `(?:only|just|nothing_but) ${THE}(?:text|page)(?:,? (?:and )?nothing else)?`,
  `(?:show|show_me|leave|keep)(?: only| just)? what matters`,
  `(?:${SET} (?:${IT}|${THE}(?:page|screen|text|type)) |something |${SOME}(?:page|screen) )?${BIT}(?:easier|kinder|gentler) on (?:my|the) eyes${TAIL}`,
  `${SET} ${THE}(?:page|screen|type|font|letters) ${BIT}easier to read`,
  `(?:make|set|get|turn|change|put|arrange) (?:it|this|${THE}(?:page|screen)) (?:up |ready )?for (?:reading|writing|drafting|editing|${DAY}|the ${DAY})${TAIL}`, `for drafting`,
  `(?:make|let|set) (?:it|this|${THE}(?:page|screen)) look ${BIT}(?:more )?like (?:(?:an?|the|old) )*${any(`${DAY} winter summer autumn spring dusk dawn morning candlelight lamplight paper parchment`)}(?: (?:night|day|evening|morning))?${TAIL}`,
  `(?:dim|darken|brighten)(?:(?: (?:up|down))? ${THE}${any('page screen lights? background theme colou?rs text')})?${TAIL}`, `enlarge ${THE}${any('type text fonts? letters print words')}${TAIL}`,
  `(?:widen|narrow) ${THE}(?:columns?|margins?|page|spacing)${TAIL}`,
  `(?:calm|quieten|declutter|warm|lighten|soften|rearrange) (?:up |down )?${THE}${any('page screen background theme colou?rs margins? layout')}${TAIL}`, 'zoom(?: in| out)?', 'brighten it',
);
const NAMES_IT = whole(`the ${BIT}(?:${MORE}|${BASE}|${HUE}|night|day) ${SEEN}${TAIL}`);   // "the dark page": which one, not that it be so
const UNDO = /^(?:undo|revert|take back|(?:put (?:it|this) |go )?back)\b(?!.*\b(?:layout|theme)\b)/i;   // of what you wrote, perhaps
const TIDY = whole(`(?:clear|clean up|tidy up|clean|tidy) ${THE}(?:page|screen)`);   // of its margins, not of what you write on it
const ALONE = whole(`${BIT}${MOOD}${TAIL}`), NIGHT = whole(`(?:for |at )?(?:dark|night)`, 'for day', 'late at night'); // "darker?", "night"
const BACK = whole(
  `(?:undo|revert|step back|go back|hide)(?: (?:it|this|that|again|once|twice|once more))*`, `(?:undo|revert|take back) (?:the|that|your) (?:last )?(?:layout |theme )?(?:one|change|step|move)`,
  `(?:put it |put this |go )?back (?:to )?(?:how|the way|as) it was(?: before)?`,
  `(?:keep|save) (?:(?:this|the) view|this page|the page (?:so|like this|as it is))(?: as .*)?`,
);
const ANY_BACK = whole(`(?:undo|revert) (?:the|that|my|your) (?:last |latest )?(?:change|move|step|order|reorder|sort|arrangement)\\b[^,;:]{0,40}`);

// In the Studio these are said of what you write as well: with no word of the page's own beside them they are answered.
const TONE = /\b(?:quiet|calm|soft|warm|cool|light|tight|loos|bold|thinn|dark|bright|dimm|pal)e?(?:er|r)?\b|\blook\b.*\blike\b/i;
const OURS = new RegExp(`\\b(?!background)${OWN.replace(/_/g, ' ')}\\b`, 'i');
const DOUBT = whole(`(?:change|adjust|swap|make|have|give me|show me|try|add|use|set)? ?${THE}(?:(?:another|a_different|more|less|no|better) )?(?:theme|background|contrast|colou?rs?)`);
// Why you want it, said before the order or after it: "this is too bright", "so I can read it", "not under it".
const WHYS = any(`it it's this that's that is are the my page screen text type print letters light i can't cannot can barely hardly read see to too so very much way far a bit little bright dark small big tiny harsh hard not enough for me at night here hurts? eyes tired glaring`);
const WHY = whole(`${WHYS}(?: ${WHYS})*(?: (?:for|to|from|when|while|in) [^,.;:!?]{2,30})?`, `(?:not|and not) ${BESIDE}`, `(?:less|more) ${any(`${HUE} ${BASE} glaring`)}`);
const REASON = /^(?:(?:so|that|because|since|as|while|when|until|before) )*(?:i|i'm|i've|i'll|i'd|it|it's|they|they're|that's|there's|this|the|my|we|not|less|then|even|just|about|something|most|highest|lowest)\b/i;
const BOOK = /\b(?:he|she|him|his|her|hers|scenes?|passages?|sentences?|paragraphs?|characters?|villains?|hero(?:es|ine)?|narrator|author|poet|plot|dialogue|tone|mood|prose|style|argument|voice|ending|story|poem|says?|said|asks?|asked|tells?|told|means?|meant|why|what|who|whom|whose|how)\b/i;

// ---- a length for a manuscript: "ninety thousand words by March", "500 words a day" ----
const NUMBER = `(?:\\d[\\d.,]*|${any('one two three four five six seven eight nine ten eleven twelve fifteen twenty thirty forty fifty sixty seventy eighty ninety a_hundred hundred a_thousand thousand and')})`;
const NUMBERS = `${NUMBER}(?:[ -]${NUMBER})*`;
const EACH = '(?:(?:a|per|every|each)_(?:day|week|month)|daily|weekly)';
const UNTIL = `(?:by|until) (?:(?:the|next|new|end|of|\\d{1,2}(?:st|nd|rd|th)?) )*${any('end year month week spring summer autumn fall winter christmas easter jan(?:uary)? feb(?:ruary)? mar(?:ch)? apr(?:il)? may june? july? aug(?:ust)? sep(?:t|tember)? oct(?:ober)? nov(?:ember)? dec(?:ember)? \\d[\\d./-]*')}(?: \\d{1,4}(?:st|nd|rd|th)?)?`;
const FOR = '(?:(?:set|make|give|write|aim|have|reach|add|change|move|raise|lower|turn_on|start)(?: (?:me|myself|it))?(?: (?:for|at|to))? )?';
const GOAL = '(?:(?:a|an|the|my|new|daily|weekly|word) )*(?:target|goal|aim)';
const HIS = '(?: (?:for|on|in) (?:this|the|my) (?:draft|manuscript|novel|book|essay|chapter|story|piece))?';
const FROM = '(?:,? (?:starting|from) (?:on )?(?:today|tomorrow|now|(?:next )?(?:week|month|[a-z]+day)))?';
const AIM = whole(`${FOR}(?:about |around )?${NUMBERS} (?:new |more )?words (?:${EACH}(?: ${UNTIL})?|${UNTIL})${HIS}${FROM}`, `${FOR}${GOAL} (?:(?:of|to|at|is) )?${NUMBERS}(?: words)?(?: ${EACH})?(?: ${UNTIL})?${HIS}${FROM}`);

// ---- lists: what order they have, and which of them you see ----
const KEY = any('author title kind count agent status year date confidence subject language length name place source age');
const NOUN = any('books? notes? marks entries (?:(?:memory|book|reading|notes?)_)?list library shelf shelves ones things readings beliefs texts works items memories additions results order');
const LIST = `(?:${THE}${NOUN}|memory|these|them|it|all|everything)`;
const FIRST = `(?:the )?(?:${any('newest oldest strongest weakest highest lowest latest earliest longest shortest most_marked most_recent recent')}|(?:highest|lowest|least|most) (?:confidence|marks|certain|marked))(?: ${NOUN})?`;
const TOP = `(?:first|last|on top|(?:up |down )?(?:at|to) the (?:top|bottom|front|end)(?: of ${THE}${NOUN})?)`;
const BY = `(?:by ${KEY}(?: (?:added|read|acquired))?(?: and (?:then )?(?:by )?${KEY})?|alphabetical(?:ly)?|in alphabetical order|in order of ${KEY}|chronological(?:ly)?|in chronological order|${FIRST} ${TOP})`;
const KIND = `(?:${any('contested dismissed unreviewed kept')}(?: (?:ones|notes|beliefs|entries|things))?|${THE}notes)`;
const SAID = any('discussions? arguments? conclusions? introductions? summar(?:y|ies) examples? scenes? sentences? paragraphs? lines? points? ending opening');   // parts of what is written, and of an answer: no list has them
const LISTS = whole(
  BY, `(?:sort|order|group|arrange|list|show|show me|put|set|make|review)(?: ${LIST})?(?: again)?:? ${BY}`, `(?:sort|group|arrange) (?:${LIST} )?by (?!.*\\b(?:into|for|as|with)\\b)[^,.;:!?]{2,40}`, `(?:put|bring|move|show|show me|keep) ${FIRST} ${TOP}`, `(?:sort|rearrange|reorder)(?: ${LIST})?`, `make ${LIST}(?: order)? alphabetical`,
  `(?:show|show me|see|keep|hide|filter by|filter to|without)? ?(?:(?:only|just|all|the|everything) )+${KIND}(?: only)?`, `(?:show|hide|see|without) ${KIND}(?: only)?`, 'kept only',
  '(?:show|show me|see) (?:all|everything)', 'all',
  `(?:show |show me |keep )?only (?:${LIST}|what (?:(?:i|you)(?! (?:really )?(?:know|think|remember|believe|mean|need|want)\\b)|is|are|was|has|have))\\b[^,;:!?]{0,60}`, `(?:hide|don't show|stop showing)(?: me)? ${LIST}(?! from\\b| (?:of )?your (?!${NOUN}))[^,;:!?]{0,60}`,
  `(?:(?:show|show me|pull|pull forward|bring forward|only|gather) )?(?:only )?(?:what|whatever|everything(?: that)?|(?:the )?(?:books|notes|those|ones) that) bears? on [^,;:!?]{2,60}`,
  `(?:hide|(?:show|keep) (?:only|just)) (?:the|my) (?:[^ ,;:!?]+ ){1,2}${NOUN}`, `(?:show|show me|keep) ${LIST}\\b[^,;:!?]{0,50} only`, `filter ${LIST} (?:to|by|for) [^,;:!?]{2,40}`,
  `(?:show|put|list|bring|move|keep) (?:the|my|your|this|that) (?:[^ ,;:!?]+ ){1,2}${NOUN} ${TOP}`,
  `(?:put|bring|move) (?:the|my|your|this|that) (?!(?:\\w+ ){0,2}${SAID}\\b)[^,;:!?]{2,40} (?:up |down )?to the (?:top|bottom|front|end)(?: of ${THE}${NOUN})?`, `show ${LIST} in the order [^,;:!?]{2,40}`,
  'pull forward [^,;:!?]{2,60}', `pull ${LIST}\\b[^,;:!?]{0,60} forward`, `(?:clear|drop|remove|take off) (?:the |this |my )?(?:[a-z]+ )?(?:pull|filter|set)s?(?: (?:on|from|in) ${LIST})?`,
);

// ---- the morning page: what leads it, and what stands on it ----
const PIECE = `(?:${THE}(?:morning )?${any('question(?:_of_the_day)? book draft notes? writing reading passage discovery quote page rest text lead weather picture')})`.replace(/_/g, ' ');
const NAMED = `(?:the (?!kids\\b|children\\b|family\\b|others\\b|people\\b)[^ ,.;:!?]+|${PIECE})`;
const STANDS = '(?:first|last|on top|at the (?:very )?(?:top|bottom|foot)|to the (?:top|bottom|left|right|side)|on the (?:left|right))';
const MORNING = whole(
  `(?:lead|begin|start|open) (?:with|from) (?:the|my|a|an|this|that|another|something|today's|yesterday's) [^,.;:!?]{2,40}`,
  'compose(?: (?:it|this|the|another|a new|a different)(?: page| one)?)?(?: again)?',
  `(?:(?:suggest|write|ask|make|show|try|pick|choose|give)(?: me)? )?(?:another|a different|a new|a better) (?:question|page)${TAIL}`,
  `(?:suggest|write|ask|make|show|try|pick|choose)(?: me)? another one`,
  `(?:leave out|swap) (?:the|my|this|that) [^ ,.;:!?]+(?: (?:and|for|with) (?:the|my) [^ ,.;:!?]+)?${TAIL}`, `(?:without|skip|hide|remove|drop|stop showing(?: me)?) ${PIECE}${TAIL}`,
  `(?:(?:put|move|set|bring|place|show|have) )?${NAMED} (?:up )?${STANDS}(?: of ${THE}(?:morning )?page)?${TAIL}`,
  `(?:put|move|set|bring|place|show|have) (?:${NAMED}|${PIECE} (?:about|from|on) [^,.;:!?]{2,30}) (?:under|below|above|over|beside|next to|before|after) ${PIECE}`,
  `(?:take|leave|keep) (?:the|my|this|that) (?:[^ ,.;:!?]+ ){1,2}(?:off|out of) (?:the|this) (?:morning )?page${TAIL}`,
  `(?:take|leave|put|move|clear) ${PIECE} (?:off|out|away|aside)(?: (?:of )?(?:the|this) (?:morning )?page)?${TAIL}`, `make ${PIECE} ${BIT}${MORE}${TAIL}`, `turn off ${PIECE}${TAIL}`,
  `something ${BIT}${MORE}${TAIL}`,
);

// ---- a picture of your graph, however you wish it: "paint my graph like the sea" ----
const PAINT = whole('(?:re)?paint(?: me)? my graph\\b.*', '(?:(?:make|paint|draw|give|show)(?: me)? )?(?:a|another|a new) picture of my graph\\b.*');

// Said before a request, and nothing by themselves: "please", "hey". Then what makes a request of a question: "could you", "can we have".
const HEY = /^(?:(?:please|pls|kindly|hey|hi|hello|ok|okay|so|and|now|then|just(?! the\b)|do)\b[\s,]*)+(?=\S)/i;
const WISH = /^(?:would you mind |is it possible to |(?:can|could|would|will) you (?:(?:please|just) )*|(?:can|could|may) (?:i|we) (?:please )?(?:have|see|get) |(?:i|we)(?:'d| would)? (?:really )?(?:want|like|love|prefer|need)(?: you)? (?:to (?:have|see) |to )?|let(?:'s| us| me) (?:(?:have|see|try) )?|any chance of )/i;
const BE = /^(?:can|could|would) ((?:it|this|(?:the|my) [a-z]+(?: size)?)) be /i;

// these say it only by themselves: "step back, I want to see the whole argument"
const WHOLE = /^(?:step back|go back|keep\b.*|save\b.*|(?:another|a different|a new|a better) (?:question|page))$/i;
// an order and a question in one: its answer can do both
const ALSO = /\b(?:and|then|but|also) (?:(?:then|also|please) )*(?:tell|explain|say|list|write|compare|summari[sz]e|find|describe|translate|quote|suggest|check|count|read|discuss|analy[sz]e|answer|why|how|what|who|where|when)\b/i;
const AND = whole(`${THE}(?:${SEEN}|${NOTES})`), MORES = new RegExp(`\\b${MORE.replace(/_/g, ' ')}\\b`, 'i');   // "hide the margins and the notes"
const ours = (x) => OURS.test(x.replace(/ (?:on|for|in) (?:this|the|my) (?:\w+ )?(?:page|screen)$/i, ''));   // the page's own is named, and not only as the place

/** The words apart where a comma, "and" or "because" stands: [{ x, tied }], tied to what is before it by an "and". */
function clauses(core) {
  const cut = core.split(/(\s*[,.;:!–—]+\s+|\s+(?=(?:so|because|while|when|since|until|before)\s+(?:i|i'm|it|it's|the|my|we|they|that|only|more)\b)|\s+(?:and|then|but)\s+)/i), out = [];
  for (let i = 0; i < cut.length; i += 2) {
    const x = cut[i].replace(/^(?:and|then|but)\s+/i, ''), tied = i > 0 && (x !== cut[i] || /[a-z]/i.test(cut[i - 1]));
    if (x) out.push({ x, tied });
  }
  return out;
}

/** said: the words without the agent's name. place: where you are. names: what the themes are called. */
export function isOrder(said, place, names = []) {
  const line = said.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().replace(HEY, '').replace(BE, 'could you make $1 ');
  if (place === 'graph') return !!line;   // there a request is about the drawing
  if (!line || line.length > 200) return false;
  const wish = WISH.exec(line), core = (wish ? line.slice(wish[0].length) : line).replace(HEY, '').replace(/[\s,]*\b(?:please|pls|thanks|thank you)\W*$/i, '').replace(/[\s.!?…？؟]+$/, '');
  const studio = place === 'studio', lists = !studio && place !== 'reader' && place !== 'morning', name = names.length && `(?:${names.join('|')})`;
  if (ALSO.test(core)) return false;
  if (lists && /^what bears on\b/i.test(core)) return true;
  if (/[?？؟]$/.test(line) && !wish && !MORES.test(core)) return false;
  const themed = name && whole(`(?:(?:put|set|show|make|change|switch|turn|use|try|give me|show me|go back to|go to|switch to|change to|back to) )?(?:(?:it|this|the page) )?(?:(?:to|in|into) )?(?:the )?${name} theme`, `(?:go(?: back)? to|switch(?: back)? to|change(?: back)? to|use|try|(?:put|set|show|change|switch) (?:it|this|the page) (?:in|to)|make (?:it|this|the page) look like) ${name}`);
  const doubt = (x, own) => studio && ((TONE.test(x) && !own) || DOUBT.test(x) || UNDO.test(x));
  const page = (x) => ((PAGE.test(x) || ALONE.test(x)) && (!!wish || !NAMES_IT.test(x))) || BACK.test(x) || (!studio && TIDY.test(x)) || (!!name && themed.test(x));
  const order = (x, own = ours(x)) => (page(x) && !doubt(x, own)) || PAINT.test(x) || (studio && AIM.test(x)) || (place === 'morning' && MORNING.test(x)) || (lists && LISTS.test(x)) || ((lists || place === 'morning') && ANY_BACK.test(x));
  if (order(core) || NIGHT.test(core)) return true;
  // More than one thing said: each is an order, or says why.
  const parts = clauses(core).map((p) => (WHOLE.test(p.x) ? { ...p, x: '' } : p)), why = parts.map(({ x, tied }, i) => WHY.test(x) || (i > 0 && !tied && REASON.test(x) && !BOOK.test(x)));
  const own = parts.some(({ x }) => WHY.test(x) && ours(x)), does = parts.map(({ x }) => order(x.replace(HEY, ''), own || ours(x)));
  return parts.length > 1 && does.some(Boolean) && parts.every(({ x, tied }, i) => does[i] || why[i] || (tied && AND.test(x)));
}
