// The app speaks to one person as "you", and carries nothing of the invented writer of the prototypes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['fonts', 'vendor']);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (SKIP.has(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);

const PERSONA = /\b(ines|varley|leith|ms-(unlit|datum|doubtful)|unlit coast|h-2019-03-17|I\. ?V\.)/i;
const PRONOUN = /\b(she|her|hers|herself)\b/i;
// Lists of common English words, and the folder name old archives used, are the only places these may stand.
const ALLOWED = [
  /^\s*'happened hard having/,
  /'which', 'your', 'my', 'her', 'his'/,
  /'memory', 'her'\)|memory\/her/,
  /^\s*'(she|shall|should)\b|\bsay said same|\bsee seem/,
  /^const PERSONS = 'i\|you\|he\|she\|it\|/,
  /= list\([`'](i i'm|a an the) /,
  /^\s*'he her him his she ' \+$/,
  /^const SMALL = new Set\(`i me my mine he him his she her hers it /,
  /^const COMMON = new Set\(\('the a an and or but nor for so yet /, // words so common that their return says nothing, in readers/measure.mjs
  /^const LEADS = new Set\('a about above after /, // words that lead on to the next
  /^const SMALL = new Set\(\[\.\.\.COMMON, \.\.\..i me my we us our you your he him his she her /,
  /^\s*en: 'the and of to a in that is it was i he for /,
  /^const BOOK = \/\\b\(\?:he\|she\|/,
  /^\s*const LONG = 230, INSIDE = .*, SAYS_WHO = \[/, // how a sentence names somebody
  /^const BEGINS = new Set\('what which who /,
  /^const ASKS = new RegExp\(String\.raw`/, // what somebody says who wants something kept
  /^const NOBODY = set\('he she they /, // no name
  /^const PRONOUN_RE = \/\\b\(\?:he\|him\|his\|himself\|she\|her\|hers\|herself\|/, // pronoun detection in book passages
  /^\s*'having he her here herself him himself his how /, // common English words excluded from proper-name search
  /^const DET = new Set\(`the a an this that these those my your his her /, // English determiners for dictionary POS context
  /^const SUBJ_STRICT = new Set\(`i he she they thou\b/, // English subject pronouns for dictionary POS context
  /^const PRON = new Set\(`i me my mine you your yours he him his she her hers /, // English pronouns for dictionary POS context
  /^const TO_DET_OBJ = new Set\(`the a an my your his her /, // English infinitive objects for dictionary POS context
  /^const PERSON_OBJ = new Set\(`me him her /, // English person object pronouns for verb complement frames
  /^const REFLEXIVE = new Set\(`myself yourself himself herself /, // English reflexive pronouns for dictionary POS context
  /^const CONTRACTIONS_S = new Set\(`let's it's he's she's /, // English 's contractions for dictionary POS context
  /^\s*will would shall should can could may might must do does did have has had they them their our your her him his you she /, // English function words for dictionary sense scoring
  /^\s*\} else if \(pw === 'demean' && pPos === 'verb' && \/\^\(\?:myself\|yourself\|himself\|herself\|/, // reflexive frame for historical "demean oneself" sense
  /^\s*"hen henceforth her herd herds here hereafter hero heroes heroic herself /, // common English word list
  /^\s*"share shared sharing sharp she shed sheep sheet shell shells /, // common English word list
  /^const SMALL_WORDS = new Set\(`a an the and or but nor yet so for /, // common English stopwords
  /^const BARE_COPULA = new Set\('i he she it they we you am is are was were /, // English copula and pronoun words
  /^const (?:THIRD_PARTY_TAG_Q|LITERARY_QUESTION)_RE = \//, // pronouns in a person's question about a book
  /^const SPEECH_FOLLOW_RE = \/\^\(\?:he\|she\|they\|it\|someone\|somebody\)/, // English dialogue attribution filter for book headings
  /^const STAGE_DIRECTION_PLAIN_RE = \/\^\(\?:\(\?:Enter\|Re-enter\|Exeunt\)\\s\+\(\?!The\\b\|Any\\b\|All\\b\|/, // English determiner lookahead for stage-direction filter in book-headings.mjs
  /^\s*if \(anchorText && \(promptNames\.size === 0 && .*\(\?:this\|that\|it\|he\|him\|/, // words a question points at the open paragraph with
  /^\s*mat\.push\(`Paragraph the person is on \("this" \/ /, // the same words, named to the agent
  /^const RECALL_RE = \/\\b\(\?:what did \(\?:we\|you\|i\)/, // questions about an earlier answer, in route-model.mjs
  /^const PERSON_(?:POSSESSIVE|SUBJECT)_RE = \/\\b\(\?:(?:his\|her\|their|he\|she\|they)\)/, // character-note pronouns in loose-groups.js
  /^\s*prevBase === 'he' \|\| prevBase === 'she' \|\| prevBase === 'it'$/, // English third-person singular pronouns for dictionary POS context
  /^\s*if \(rawBefore && \/\\b\(\?:the\|a\|an\|this\|that\|these\|those\|my\|your\|his\|her\|/, // English determiner prefix check for compound nouns in dictionary POS context
  /^\s*if \(target\.endsWith\('y'\) && \(bare === `\$\{target\.slice\(0, -1\)\}iness` \|\| bare === `\$\{target\.slice\(0, -1\)\}ily`\)\) return true;$/, // English -iness/-ily suffix derivation in dictionary example matching
];

let failed = 0;
// The graph pages and their looks have their own suite.
const files = [...walk(path.join(APP, 'ui')), ...walk(path.join(APP, 'server'))]
  .filter((f) => /\.(js|mjs|css|html|json)$/.test(f) && !f.includes(`${path.sep}graphs${path.sep}`) && !f.endsWith('graph-looks.js'));
for (const f of files) {
  fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    if (!PERSONA.test(line) && !PRONOUN.test(line)) return;
    if (ALLOWED.some((re) => re.test(line))) return;
    failed++;
    console.log(`FAIL ${path.relative(APP, f)}:${i + 1} ${line.trim().slice(0, 140)}`);
  });
}
// Nor is the person "the owner" where a graph names something of theirs.
for (const f of walk(path.join(APP, 'ui', 'graphs')).filter((x) => /\.m?js$/.test(x))) fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
  if (/(['"`])Owner\1/.test(line)) { failed++; console.log(`FAIL ${path.relative(APP, f)}:${i + 1} ${line.trim().slice(0, 140)}`); }
});
console.log(`${files.length} files read, failed: ${failed}`);
process.exit(failed ? 1 : 0);
