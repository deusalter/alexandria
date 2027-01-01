// Things that go and come back in a text: a coffin, a doubloon, a key. Only ever offered, a few at a time, and only in English,
// where the small words before a noun give it away. Which of them is a thread is for the person to say.
import { STOP_WORDS } from '../connections/text-utils.mjs';
import { ARTICLES, GOES_ON } from './names.mjs';

// Nouns, common words, and plain verbs every book is full of. That they come back means nothing.
const COMMON = new Set(`
accident account act advantage affair afternoon again age air alarm almost already always anger animal answer anxiety arm arms arrival aspect attempt aunt away baby back bad bathroom beauty bed bedroom belief best better big bit black blind blood blow blue body book bottom
  boy breast breath bright broad broken brother calm car carriage case cause certain chair change character charge cheek chief child children circle circumstance claim client close clothe coffee cold colour comfort command common
  companion company complete concern conduct contrary contrast corner country couple courage cousin crowd cry dad danger dark daughter day days dead deal dear deep deeper degree delicate delight desire desk different difficulty
  dim dinner distant distinct doctor dollar door double dozen drawing-room dread dream dress duty eager ear ears early earth edge effect effort else empty end energy enough even ever evil example excellent expense extraordinary extreme eye eyes face fact fair
  faith far fashion fast fate father favour fear feature feeling feet fellow few fierce fine finger fire firm first fit food fool foot form fortune fresh friend full game gentle gentleman girl gloom good great greater grew grief grin guy habit hair half hard health
  heart heavy hidden high higher hill hint home honour hope horror hour hours house hurry husband idea immense inch income inside instant intense iron journey joy kid kind kitchen knee knowledge lad ladie lady last late later latter laugh law least leave left less letter life light line lips little live
  long longer loss lot loud lover low lower man men many mark marriage master match matter memory mere middle midnight mile mind minute mistake mom moment month more morning most mother motive mouth much name narrow natural near neck neighbor neighbour nephew never new news next niece night noble nod noise nose nothing now object
  offer office often old once ones only opinion opposite ordinary other others outside own pain pair pale paper part party passage path patient pause peculiar people perfect person personal phone piece place plan pleasant pocket point poor pound power practical present pretty pride private promise proof
  property prospect purpose quick quiet quite rather real reason red relief remain remark respect result return right room round rush sad sake same scheme screen sea seat second secret servant service several shadow sharp shock shore short shoulder shrug side sign since sister skin sky slight slow small society
  some something sometimes son soon sorrow sort soul sound speech spirit spot state step still stomach story straight stranger strength strong success such sudden sum sun sure surprise suspicion sweet sympathy table tall task taste tear teeth temper terror thick thin thing things third though thought three throat through thumb time times today together tomorrow tone tonight too top toward towards trouble true truth twice two
  uncle under uneasy unfortunate unhappy unknown until upon usual utmost vague very view violent virtue visitor voice walk wall way ways weather week weight well whole wide wife wild window wishe woman women word words world worse worst worth wretched wrist wrong year years yellow yesterday yet young youth
`.trim().split(/\s+/));

// Plain verbs (base, inflected, and irregular past/participle forms) are never recurring noun threads.
const PLAIN_VERBS = new Set(`
add added agree agreed allow allowed answer answered appear appeared approach approached arrive arrived ask asked
  ate bear beat beaten became become began begin begun believe believed bend bent bet bit bite bitten bled bleed blew
  blow blown bore borne bought bound break bred breed bring broke broken brought build built burn burnt buried bury
  burst buy call called came carry carried cast catch caught choose chose chosen climb climbed cling clung close closed
  clung come continue continued copied copy cost crawl crawled creep crept cried cross crossed cry cut deal dealt
  decide decided depart departed die died dig do drank draw drawn dream dreamt drink drive driven drop dropped drove
  drunk dug eat eaten emptied empty enter entered escape escaped exclaim exclaimed expect expected fall fallen fed feed
  feel fell felt fight find finish finished fled flee flew fling flung fly fold folded follow followed forbade forbid
  forbidden force forced forget forgot forgotten forgive forgave forgiven fought found freeze frown frowned froze frozen
  gave gaze gazed get give given glance glanced go gone got gotten grew grin grinned grow hang happen happened hate
  hated hear heard help helped hesitate hesitated hid hidden hide hit hold held hung hurried hurry hurt jump jumped
  keep kept kneel knelt knew know known laid lain laugh laughed lay lead lean leaned leap leapt learn learnt leave led
  left lend lent let lie lied lift lifted like liked listen listened lit live lived look looked lose lost love loved
  made make manage managed march marched married marry mean meant meet met move moved murmur murmured mutter muttered
  need needed nod nodded notice noticed observe observed offer offered open opened pace paced paid pass passed pause
  paused pay pick picked place placed play played promise promised prove proved proven pull pulled push pushed put quit
  ran rang reach reached read realise realised realize realized refuse refused rejoin rejoined remain remained remember
  remembered replied reply return returned rid ride ridden ring rise risen rode roll rolled rose run rush rushed said
  sang sank sat saw say scream screamed see seek seem seemed seen sell send sent set shake shaken shed shine shone
  shook shoot shot shout shouted show showed shown shrank shrink shrunk shut sigh sighed sing sink sit sleep slept slid
  slide sling slip slipped slung smile smiled sought speak sped speed spend spent spin spit spat split spoke spoken
  sprang spring sprung spun stand stare stared start started stay stayed steal step stepped stick sting stink stole
  stolen stood stop stopped stride strode strike struck string strung stumble stumbled stung stunk stuck swear swore
  sworn sweep swept swim swam swum swing swung take taken talk talked taught teach tear tell think thought threw throw
  thrown told tore torn touch touched tried try turn turned unfold unfolded use used wait waited wake woke woken walk
  walked wander wandered want wanted watch watched wear weep went wept were whisper whispered win won wonder wondered
  wore work worked worn worried worry wound wring write written wrote wrung
`.trim().split(/\s+/));

// Genuine nouns ending in -ed that should not be filtered as regular past-tense verbs.
const ED_NOUNS = new Set(`
bedstead biped bloodshed cowshed homestead hundred kindred moped quadruped watershed woodshed
`.trim().split(/\s+/));

const AN_IDEA = /(?:tion|sion|ment|ness|ity|ence|ance|ship|hood|ism|dom|ure|ful|ous|ing|less|ible|able|ly|est)$/, MOST = 8;
const PAST_VERB = /(?<!e)ed$/;
export const single = (key) => (key.length < 4 || !/[^s]s$/.test(key) ? key : /(?:x|ch|sh|ss)es$/.test(key) ? key.slice(0, -2) : /[^aeiou]ies$/.test(key) ? key.slice(0, -3) + 'y' : /lves$/.test(key) ? key.slice(0, -3) + 'f' : key.slice(0, -1));

export function findThreads(chapters) {
  const seen = new Map(); let total = 0, articles = 0;
  chapters.forEach(({ words: t }, k) => { total += t.length; for (let i = 0; i < t.length; i++) {
    const w = t[i]; if (w.key === 'the' || w.key === 'a') articles++; if (w.cap || w.key.length < 3 || STOP_WORDS.has(w.key)) continue; const key = single(w.key);
    if (COMMON.has(key) || COMMON.has(w.key) || PLAIN_VERBS.has(key) || PLAIN_VERBS.has(w.key) || STOP_WORDS.has(key) || AN_IDEA.test(key) || (key.length >= 5 && PAST_VERB.test(key) && !ED_NOUNS.has(key))) continue;
    const p = w.next ? t[i - 1] : null, pp = p?.next && !p.cap && !GOES_ON.has(p.key) ? t[i - 2] : null, q = t[i + 1]?.next && !w.own ? t[i + 1] : null; let e = seen.get(key); if (!e) seen.set(key, e = { count: 0, named: 0, direct: 0, before: 0, many: 0, at: new Map() });
    e.count++; if (w.key !== key) { e.many++; e.word = w.key; } if (p && ARTICLES.has(p.key)) { e.named++; e.direct++; } else if (p && pp && ARTICLES.has(pp.key)) e.named++; if (q && !q.cap && !GOES_ON.has(q.key) && !ARTICLES.has(q.key)) e.before++; e.at.set(k, (e.at.get(k) || 0) + 1);
  } });
  if (articles < total * .03) return [];
  const out = []; for (const [key, e] of seen) {
    const at = [...e.at.keys()], span = at.at(-1) - at[0] + 1;
    if (e.count < Math.max(5, total / 12000) || e.direct < 1 || (e.direct + e.many * .3) / e.count < .2 || (e.named + e.many * .3) / e.count < .45 || e.before / e.count > .34 || at.length < 3 || at.length > Math.max(4, chapters.length * .4) || span < chapters.length * .4) continue;
    out.push({ name: e.many > e.count * .7 ? e.word : key, count: e.count, much: (e.count / at.length) * Math.log(e.count) });
  }
  return out.sort((a, b) => b.much - a.much).slice(0, MOST).map(({ name, count }) => ({ name, count }));
}
