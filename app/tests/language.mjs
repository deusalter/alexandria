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

const PEER_GRAMMAR_WORD = /^(?:he|him|his|himself|he's|they|them|their|theirs|themselves|my|mine|myself|your|yours|yourself|our|ours|ourselves|we|us|you|me|i|it|its|itself|the|a|an|this|that|these|those)$/;
const WORD_LIST_TOKEN = /^[a-z'’\-]+$/;
const REGEX_PREFIX_KEYWORD = /\b(?:return|case|throw|in|of|typeof|void|delete|new|else|do|yield|await)$/;

const preserveNewlines = (s) => s.replace(/[^\n]/g, ' ');

/** Masks only pronoun tokens standing as single-word branches in a `|`-separated regex alternation. */
function maskRegexWordList(body) {
  // Either preceded by `|` (ending at `|` or `)`) or starting a group `(` / `(?:` and ending at `|`.
  // Never matches prose phrases like `/she reads/` or `/(?:she reads|he reads)/` or lone `/(she)/`.
  return body.replace(
    /(\|(?:\\b|\^)?)(?:she|her|hers|herself)(?=(?:'s)?(?:\\s[+*?]?|\\b)?[|)])|(\((?:\?:)?(?:\\b|\^)?)(?:she|her|hers|herself)(?=(?:'s)?(?:\\s[+*?]?|\\b)?\|)/gi,
    (m, p1, p2) => {
      const lead = p1 ?? p2;
      return lead + ' '.repeat(m.length - lead.length);
    },
  );
}

/** True when a string literal inside `new Set(...)` is a flat lowercase word list rather than shown prose. */
function isLowercaseWordList(raw) {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  if (words.length < 3) return false;
  if (!words.every((w) => WORD_LIST_TOKEN.test(w))) return false;
  return words.some((w) => PEER_GRAMMAR_WORD.test(w));
}

/**
 * For files in `server/dictionary/` only, masks grammar word lists inside regex literals (`/…/`)
 * and `new Set(…)` word lists while keeping every shown string, template, comment, and prose sentence intact.
 * Exact line numbers are preserved.
 */
function maskDictionaryGrammarLists(src) {
  const n = src.length;
  let out = '';
  let i = 0;
  let lastSig = '';
  let prevWord = '';

  const canStartRegex = () => (
    !lastSig || '([{:;,=!?&|^~+-*%<>'.includes(lastSig) || REGEX_PREFIX_KEYWORD.test(prevWord)
  );

  const readQuoted = (start) => {
    const q = src[start];
    let j = start + 1;
    while (j < n) {
      if (src[j] === '\\') { j += 2; continue; }
      if (q === '`' && src[j] === '$' && src[j + 1] === '{') return -1; // interpolated template: never a static word list
      if (src[j] === q) return j + 1;
      j++;
    }
    return n;
  };

  while (i < n) {
    const ch = src[i];
    // Comments are never masked.
    if (ch === '/' && src[i + 1] === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      out += src.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      out += src.slice(i, stop);
      i = stop;
      continue;
    }

    // `new Set(...)` word list: either `new Set(`a b c ...`.split(...))` or `new Set(['a', 'b', 'c'])`.
    if (ch === 'n' && /^new\s+Set\s*\(/.test(src.slice(i, i + 16))) {
      const openIdx = src.indexOf('(', i);
      let p = openIdx + 1;
      while (p < n && /\s/.test(src[p])) p++;
      if (p < n && (src[p] === '`' || src[p] === "'" || src[p] === '"')) {
        const endQ = readQuoted(p);
        if (endQ > p) {
          const inner = src.slice(p + 1, endQ - 1);
          const tail = src.slice(endQ, endQ + 32);
          if (/^\s*\.split\s*\(/.test(tail) && isLowercaseWordList(inner)) {
            out += src.slice(i, p + 1) + preserveNewlines(inner) + src[endQ - 1];
            i = endQ;
            lastSig = src[endQ - 1];
            prevWord = '';
            continue;
          }
        }
      } else if (p < n && src[p] === '[') {
        let q = p + 1;
        const items = [];
        let ok = true;
        while (q < n) {
          while (q < n && /[\s,]/.test(src[q])) q++;
          if (src[q] === ']') { q++; break; }
          if (src[q] === "'" || src[q] === '"' || src[q] === '`') {
            const endQ = readQuoted(q);
            if (endQ < 0) { ok = false; break; }
            const val = src.slice(q + 1, endQ - 1);
            if (!WORD_LIST_TOKEN.test(val)) { ok = false; break; }
            items.push(val);
            q = endQ;
          } else {
            ok = false;
            break;
          }
        }
        if (ok && items.length >= 3 && items.some((w) => PEER_GRAMMAR_WORD.test(w))) {
          out += src.slice(i, p) + preserveNewlines(src.slice(p, q));
          i = q;
          lastSig = ']';
          prevWord = '';
          continue;
        }
      }
    }

    // String or template literal outside a recognized `new Set(...)` word list: never masked.
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === ch) { j++; break; }
        j++;
      }
      out += src.slice(i, j);
      i = j;
      lastSig = ch;
      prevWord = '';
      continue;
    }

    // Regex literal `/body/flags`.
    if (ch === '/' && canStartRegex()) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (inClass) { if (src[j] === ']') inClass = false; j++; continue; }
        if (src[j] === '[') { inClass = true; j++; continue; }
        if (src[j] === '/') { closed = true; j++; break; }
        j++;
      }
      if (closed) {
        const body = src.slice(i + 1, j - 1);
        let flagsEnd = j;
        while (flagsEnd < n && /[a-z]/i.test(src[flagsEnd])) flagsEnd++;
        out += '/' + maskRegexWordList(body) + '/' + src.slice(j, flagsEnd);
        i = flagsEnd;
        lastSig = '/';
        prevWord = '';
        continue;
      }
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++;
      const word = src.slice(i, j);
      out += word;
      prevWord = word;
      lastSig = word[word.length - 1];
      i = j;
      continue;
    }

    out += ch;
    if (!/\s/.test(ch)) { lastSig = ch; prevWord = ''; }
    i++;
  }
  return out;
}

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

function findViolations(relPath, content) {
  const norm = relPath.replace(/\\/g, '/');
  const isDict = norm.startsWith('server/dictionary/');
  const rawLines = content.split('\n');
  const pronounLines = isDict ? maskDictionaryGrammarLists(content).split('\n') : rawLines;
  const hits = [];
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const hasPersona = PERSONA.test(raw);
    const hasPronoun = PRONOUN.test(pronounLines[i] ?? raw);
    if (!hasPersona && !hasPronoun) continue;
    if (ALLOWED.some((re) => re.test(raw))) continue;
    hits.push({ line: i + 1, text: raw.trim().slice(0, 140) });
  }
  return hits;
}

let failed = 0;

// Self-check: the dictionary grammar-list rule allows word lists in regexes and Sets in server/dictionary/,
// while still catching any shown sentence with "she"/"her" (and never exempting files outside server/dictionary/).
const selfChecks = [
  ['server/dictionary/_check.mjs', "export const MSG = 'She could not find this word.';", 1],
  ['server/dictionary/_check.mjs', 'export const TIP = `Look up her note here.`;', 1],
  ['server/dictionary/_check.mjs', "const BAD_SET = new Set(['She wrote this note.']);", 1],
  ['server/dictionary/_check.mjs', "const BAD_SPLIT = new Set('She looked up a word.'.split(' '));", 1],
  ['server/dictionary/_check.mjs', 'const BAD_RE = /(?:she reads a book|he reads a book)/;', 1],
  ['server/dictionary/_check.mjs', 'const BAD_RE_SOLO = /(she)/;', 1],
  ['server/dictionary/_check.mjs', "const MIXED = /(?:his|her)/; const MSG = 'She wrote this.';", 1],
  ['server/dictionary/_check.mjs', 'const MIXED_CMT = /(?:his|her)/; // She reads the book.', 1],
  ['server/dictionary/_check.mjs', "const BAD_PERSONA = new Set(['ines', 'he', 'she']);", 1],
  ['server/dictionary/_check.mjs', 'const GOOD_RE = /^(?:(?:the|a|my|his|her|their)\\s+)+coffee/i;', 0],
  ['server/dictionary/_check.mjs', 'const GOOD_RE2 = /\\b(?:his\\s+|her\\s+|my\\s+)breath\\b/i;', 0],
  ['server/dictionary/_check.mjs', 'const GOOD_SET = new Set(`i me my he him his she her hers`.split(/\\s+/));', 0],
  ['server/dictionary/_check.mjs', "const GOOD_ARR = new Set(['he', 'she', 'they']);", 0],
  ['server/routes/_check.mjs', 'const OUTSIDE_RE = /(?:his|her|their)/;', 1],
  ['server/routes/_check.mjs', "const OUTSIDE_SET = new Set(['he', 'she', 'they']);", 1],
];
for (const [samplePath, sampleSrc, want] of selfChecks) {
  const got = findViolations(samplePath, sampleSrc).length;
  if (got !== want) {
    failed++;
    console.log(`FAIL self-check ${samplePath}: expected ${want} violation(s), got ${got} for: ${sampleSrc}`);
  }
}

// The graph pages and their looks have their own suite.
const files = [...walk(path.join(APP, 'ui')), ...walk(path.join(APP, 'server'))]
  .filter((f) => /\.(js|mjs|css|html|json)$/.test(f) && !f.includes(`${path.sep}graphs${path.sep}`) && !f.endsWith('graph-looks.js'));
for (const f of files) {
  const rel = path.relative(APP, f);
  for (const hit of findViolations(rel, fs.readFileSync(f, 'utf8'))) {
    failed++;
    console.log(`FAIL ${rel}:${hit.line} ${hit.text}`);
  }
}
// Nor is the person "the owner" where a graph names something of theirs.
for (const f of walk(path.join(APP, 'ui', 'graphs')).filter((x) => /\.m?js$/.test(x))) fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
  if (/(['"`])Owner\1/.test(line)) { failed++; console.log(`FAIL ${path.relative(APP, f)}:${i + 1} ${line.trim().slice(0, 140)}`); }
});
console.log(`${files.length} files read, failed: ${failed}`);
process.exit(failed ? 1 : 0);
