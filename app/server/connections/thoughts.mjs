// Which passages hold a thought, and which two thoughts have something to say to each other. Worked out on this computer:
// no agent is asked and nothing is sent.
//
// Likeness of words alone brings up things: bread beside bread, a price beside a price. So a passage is first weighed by
// itself, with the word vectors (vectors.mjs), which is quick, and most are left there. What the others say is read by a
// small model of the language (sentences.mjs), and then two of them are judged together (nearOf). Both judgements were
// learned from passages of public-domain books and invented notes that readers had judged: docs/connections-near.md
// says how, and how good they are. The weights are in thoughts.json.

import fs from 'node:fs';
import { countWords, extractContentTokens, splitSentencesWithOffsets, stemWord } from './text-utils.mjs';

const LEAST_WORDS = 10, ENOUGH_WORDS = 22, MOST_WORDS = 75;

let learned = null;
export const weights = () => (learned ??= JSON.parse(fs.readFileSync(new URL('./thoughts.json', import.meta.url), 'utf8')));

/** More lines of a list than of prose. */
export const isList = (text) => { const l = text.split('\n').filter((x) => x.trim()); return l.filter((x) => /^\s*(?:[-*+]|\d+[.)])\s/.test(x)).length * 2 >= l.length; };

/** The one to three sentences a thought may stand in, all of a passage in a row: [start, end]. */
export function cuts(text) {
  if (isList(text)) return [];
  const s = splitSentencesWithOffsets(text), out = [];
  for (let i = 0; i < s.length;) {
    let j = i, n = countWords(text.slice(s[i].start, s[i].end));
    while (j + 1 < s.length && n < ENOUGH_WORDS) { j += 1; n = countWords(text.slice(s[i].start, s[j].end)); }
    if (n >= LEAST_WORDS && n <= MOST_WORDS) out.push([s[i].start, s[j].end]);
    i = Math.max(i + 1, j);
  }
  return out;
}

const times = (t, re) => (t.match(re) || []).length;
/** What can be seen of a passage without knowing what it says: figures, names, speech, what is said of everybody. */
export function signs(t) {
  const w = Math.max(8, t.split(/\s+/).length);
  return [
    (times(t, /\d/g) / w) * 6,
    /["“”]/.test(t) ? 1 : 0,
    (times(t, /\b(?:is|are|isn't|aren't|has|have|do|does|can|cannot|can't|must|should|may|need|makes?|means?|becomes?|seems?|takes?|gives?|gets?|know|think|want|believe)\b/gi) / w) * 8,
    (times(t, /\b(?:was|were|had|did|went|said|came|took|made|gave|told|asked|saw|got|put|stood|sat|looked|turned|\w{3,}ed)\b/gi) / w) * 6,
    (times(t, /\b(?:never|always|only|all|every|everything|nothing|nobody|people|man|men|one|we|us|our|most|no|none|anyone|life|world)\b/gi) / w) * 8,
    (times(t, /\b(?:because|than|but|if|unless|though|yet|not|rather|instead|perhaps|whether|why|how|what)\b/gi) / w) * 8,
    (times(t, /\b(?:I|my|me|myself)\b/g) / w) * 8,
    (times(t, /(?<![.!?]\s|^)\b[A-Z][a-z]+/g) / w) * 8,
    /\?/.test(t) ? 1 : 0,
    (times(t, /[,;:]/g) / w) * 8,
    Math.log(w) / 2,
    (times(t, /\n/g) / w) * 8,
  ];
}

/** How much of a thought a passage holds: 0 for a middling one. model: the word vectors. */
export function weigh(model, text) {
  const { thought } = weights(), raw = model.encode(text), D = raw.length;
  let z = thought.at(-1);
  for (let d = 0; d < D; d += 1) z += thought[d] * raw[d] * 4;
  signs(text).forEach((s, i) => { z += thought[D + i] * s; });
  return z;
}

/** What a passage says (sentences.mjs), measured from the middle of all thoughts, so that being one is no likeness. */
export function placeOf(said) {
  const { middle } = weights(), v = Float32Array.from(said, (x, d) => x - middle[d]);
  let long = 0;
  for (const x of v) long += x * x;
  long = Math.sqrt(long) || 1;
  return v.map((x) => x / long);
}

/** The words of a passage, but for its names: that the same person or place is named in both joins no thoughts. */
export function wordsOf(text) {
  const names = new Set([...text.matchAll(/(?<![.!?…:]["”’')]*\s+|^["“‘']*|\n)\b\p{Lu}[\p{L}’']+/gu)].map((m) => stemWord(m[0].toLowerCase().replace(/[’']s$/, ''))));
  return new Set(extractContentTokens(text).stems.filter((s) => !names.has(s)));
}

/** How rare a word is in books and notes at large, not in this archive: in a small one every word is. */
const RAREST = 8;
const rare = (stem) => { const n = weights().common[stem]; return typeof n === 'number' ? n : RAREST; };

/** What two thoughts are judged by, besides the directions: likeness, how much of a thought each is, the words both have.
    A thought: { text, z (weigh), v (placeOf), words (wordsOf) }. */
export function between(a, b) {
  const both = [...a.words].filter((s) => b.words.has(s)), n = a.text.length, k = b.text.length;
  let like = 0;
  for (let d = 0; d < a.v.length; d += 1) like += a.v[d] * b.v[d];
  const least = Math.min(a.z, b.z), weight = both.reduce((m, x) => m + rare(x), 0) / 12;
  return { both, like, signs: [like * 4, (like * 2) ** 2, least, (a.z + b.z) / 2, Math.min(0, least), Math.min(both.length, 5) / 2, weight, Math.log(Math.min(n, k)) / 2, Math.abs(Math.log(n / k)), 1] };
}

/* A passage of a book beside yours is judged apart from two of your own: with weights for what they have in common, and
   for what each says by itself, because about some things there is more to say than about others. */
const judge = (own) => weights()[own ? 'own' : 'book'];

/** For a thought of yours the direction in which the best of the others lie: the likeness squared is taken as steep as it is where it counts. */
export function towards(a, own) {
  const { signs, both, right } = judge(own);
  return Float32Array.from(a.v, (x, d) => x * (both[d] * 16 + signs[0] * 4 + signs[1] * 1.6) + right[d] * 3);
}

/** How likely it is that two thoughts are worth reading side by side, from 0 to 1. a is yours; own: b is too. */
export function nearOf(a, b, own) {
  const { signs, both: common, left, right } = judge(own), { both, like, signs: f } = between(a, b);
  let s = 0;
  for (let d = 0; d < a.v.length; d += 1) s += common[d] * a.v[d] * b.v[d] * 16 + left[d] * a.v[d] * 3 + right[d] * b.v[d] * 3;
  f.forEach((x, i) => { s += x * signs[i]; });
  return { both, like, worth: 1 / (1 + Math.exp(-s)) };
}
