// Things that go and come back in a text: a coffin, a doubloon, a key. Only ever offered, a few at a time, and only in English,
// where the small words before a noun give it away. Which of them is a thread is for the person to say.
import { STOP_WORDS } from '../connections/text-utils.mjs';
import { ARTICLES, GOES_ON } from './names.mjs';

// Nouns every book is full of. That they come back means nothing.
const COMMON = new Set(`
accident account act advantage affair afternoon age air alarm anger animal answer anxiety arm arms arrival aspect attempt aunt baby back bad bathroom beauty bed bedroom belief big bit black blind blood blow blue body book bottom
  boy breast breath bright broad broken brother calm car carriage case cause certain chair change character charge cheek chief child children circle circumstance claim client clothe coffee cold colour comfort command common
  companion company complete concern conduct contrary contrast corner country couple courage cousin crowd cry dad danger dark daughter day days dead deal dear deep deeper degree delicate delight desire desk different difficulty
  dim dinner distant distinct doctor dollar door double dozen drawing-room dread dream dress duty eager ear ears earth edge effect effort empty end energy evil example excellent expense extraordinary extreme eye face fact fair
  faith fashion fate father favour fear feature feeling feet fellow fierce fine finger fire firm fit food fool foot form fortune fresh friend game gentle gentleman girl gloom greater grew grief grin guy habit hair half health
  heart heavy hidden higher hill hint honour hope horror house hurry husband idea immense inch income instant intense iron journey joy kid kitchen knee knowledge lad ladie lady latter laugh law leave letter light line lips live
  loss lot loud lover low lower mark marriage master match memory mere middle midnight mile minute mistake mom moment mother motive mouth name narrow natural neck neighbor neighbour nephew news niece noble nod noise nose object
  offer office old ones opinion opposite ordinary pain pair pale paper party passage path patient pause peculiar perfect personal phone piece place plan pleasant pocket poor pound power practical pretty pride private promise proof
  property prospect purpose quick quiet red relief remain remark respect result return rush sad sake scheme screen sea seat secret servant service shadow sharp shock shore shoulder shrug sign sister skin sky slight slow society
  son sorrow soul sound speech spirit spot step stomach stranger strength success sudden sum sun surprise suspicion sweet sympathy tall task taste tear teeth temper terror thick thin thought throat thumb tone top trouble truth
  uncle uneasy unfortunate unhappy unknown utmost vague violent virtue visitor walk wall weather weight wild window wishe wretched wrist yellow youth
`.trim().split(/\s+/));
const AN_IDEA = /(?:tion|sion|ment|ness|ity|ence|ance|ship|hood|ism|dom|ure|ful|ous|ing|less|ible|able|ly|est)$/, MOST = 8;
export const single = (key) => (key.length < 4 || !/[^s]s$/.test(key) ? key : /(?:x|ch|sh|ss)es$/.test(key) ? key.slice(0, -2) : /[^aeiou]ies$/.test(key) ? key.slice(0, -3) + 'y' : /lves$/.test(key) ? key.slice(0, -3) + 'f' : key.slice(0, -1));

export function findThreads(chapters) {
  const seen = new Map(); let total = 0, articles = 0;
  chapters.forEach(({ words: t }, k) => { total += t.length; for (let i = 0; i < t.length; i++) {
    const w = t[i]; if (w.key === 'the' || w.key === 'a') articles++; if (w.cap || w.key.length < 3 || STOP_WORDS.has(w.key)) continue; const key = single(w.key); if (COMMON.has(key) || COMMON.has(w.key) || STOP_WORDS.has(key) || AN_IDEA.test(key)) continue;
    const p = w.next ? t[i - 1] : null, pp = p?.next && !p.cap && !GOES_ON.has(p.key) ? t[i - 2] : null, q = t[i + 1]?.next && !w.own ? t[i + 1] : null; let e = seen.get(key); if (!e) seen.set(key, e = { count: 0, named: 0, before: 0, many: 0, at: new Map() });
    e.count++; if (w.key !== key) { e.many++; e.word = w.key; } if (p && (ARTICLES.has(p.key) || (pp && ARTICLES.has(pp.key)))) e.named++; if (q && !q.cap && !GOES_ON.has(q.key) && !ARTICLES.has(q.key)) e.before++; e.at.set(k, (e.at.get(k) || 0) + 1);
  } });
  if (articles < total * .03) return [];
  const out = []; for (const [key, e] of seen) {
    const at = [...e.at.keys()], span = at.at(-1) - at[0] + 1; if (e.count < Math.max(5, total / 12000) || (e.named + e.many * .3) / e.count < .45 || e.before / e.count > .34 || at.length < 3 || at.length > Math.max(4, chapters.length * .4) || span < chapters.length * .4) continue;
    out.push({ name: e.many > e.count * .7 ? e.word : key, count: e.count, much: (e.count / at.length) * Math.log(e.count) });
  }
  return out.sort((a, b) => b.much - a.much).slice(0, MOST).map(({ name, count }) => ({ name, count }));
}
