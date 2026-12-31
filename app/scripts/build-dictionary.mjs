#!/usr/bin/env node
// Packs the English dictionary the app ships: server/dictionary/english.bin.
//   node scripts/build-dictionary.mjs <folder> [--download]
// <folder> holds the two files below as they are published; --download fetches what is missing. No definition is
// written here: every word of every entry comes from one of the two, and each entry is kept under its source's name.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { fold } from '../server/dictionary/fold.mjs';
import { pack } from '../server/dictionary/packed.mjs';
import { WEBSTER_EXTRA } from '../server/dictionary/webster-extra.mjs';

export const EXTRA = new Set(WEBSTER_EXTRA.keys());

const INPUTS = {
  wordnet: {
    file: 'english-wordnet-2025-plus-json.zip',
    url: 'https://en-word.net/static/english-wordnet-2025-plus-json.zip',
    sha256: '8832b8fa26a14c0ba8c99bb1ef8db6f9e122a6d9193b65ca9e0ef572580fee7e',
  },
  webster: {
    file: 'pg29765.txt',
    url: 'https://www.gutenberg.org/cache/epub/29765/pg29765.txt',
    sha256: '86fb9c28c32008ea288ca4bcf34f4f0d3d11ccf9e0898294d98b73671497f1d3',
  },
};
const OUT = fileURLToPath(new URL('../server/dictionary/english.bin', import.meta.url));
const LIMIT = 10_000_000;

async function buildDictionary() {
const [folder, ...flags] = process.argv.slice(2);
if (!folder) {
  console.log('usage: node scripts/build-dictionary.mjs <folder> [--download]');
  process.exit(2);
}
async function input({ file, url, sha256 }) {
  const at = path.join(folder, file);
  if (!fs.existsSync(at)) {
    if (!flags.includes('--download')) throw new Error(`${at} is not there. Download ${url} or add --download.`);
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`${url} answered ${answer.status}.`);
    fs.writeFileSync(at, Buffer.from(await answer.arrayBuffer()));
  }
  const bytes = fs.readFileSync(at);
  const got = crypto.createHash('sha256').update(bytes).digest('hex');
  if (got !== sha256) throw new Error(`${file} is not the file this was built from (sha256 ${got}). Read what changed before pinning it.`);
  return bytes;
}
fs.mkdirSync(folder, { recursive: true });

/* ---------------- Open English WordNet: all its words, with definitions, examples, synonyms and IPA ---------------- */

const zip = new AdmZip(await input(INPUTS.wordnet));
const json = (name) => JSON.parse(zip.readAsText(name));
const names = zip.getEntries().map((e) => e.entryName).sort();
const lexicon = {};
for (const name of names.filter((n) => n.startsWith('entries-'))) Object.assign(lexicon, json(name));
const meanings = {};
for (const name of names.filter((n) => /^(noun|verb|adj|adv)\./.test(n))) Object.assign(meanings, json(name));

const forms = new Map(); // a form → the keys of the words it is a form of
const addForm = (form, lemma) => {
  const from = fold(form);
  const to = fold(lemma);
  if (!from || !to || from === to) return;
  if (!forms.has(from)) forms.set(from, new Set());
  forms.get(from).add(to);
};

const words = new Map(); // key → [[lemma as spelled, [[pos, [meaning numbers], [[ipa, variety]]]]]]
const synsets = [];
const numbers = new Map();
const ORDER = ['n', 'v', 'a', 'r'];
for (const lemma of Object.keys(lexicon).sort((a, b) => (fold(a) < fold(b) ? -1 : fold(a) > fold(b) ? 1 : a < b ? -1 : 1))) {
  const groups = [];
  const rank = (pos) => ORDER.indexOf(pos[0] === 's' ? 'a' : pos[0]);
  for (const [pos, part] of Object.entries(lexicon[lemma]).sort((a, b) => rank(a[0]) - rank(b[0]) || (a[0] < b[0] ? -1 : 1))) {
    const senses = (part.sense || []).map(({ synset }) => {
      if (!numbers.has(synset)) {
        const s = meanings[synset];
        if (!s) throw new Error(`${lemma} points at ${synset}, which is not there.`);
        numbers.set(synset, synsets.length);
        // Definitions, examples and synonyms, each list as one line-separated text: brackets and quotes cost room.
        synsets.push([s.definition, s.example, s.members].map((list) => (list || []).map((x) => (typeof x === 'string' ? x : x.text).replace(/\s*\n\s*/g, ' ')).join('\n')));
      }
      return numbers.get(synset);
    });
    for (const form of part.form || []) addForm(form, lemma);
    groups.push([pos[0] === 's' ? 'a' : pos[0], senses, (part.pronunciation || []).map((p) => (p.variety ? [p.value, p.variety] : [p.value]))]);
  }
  const key = fold(lemma);
  if (!words.has(key)) words.set(key, []);
  words.get(key).push([lemma, groups]);
}

/* ---------------- Webster 1913: what WordNet lacks, the function words, and what is marked old or poetic ---------------- */

let text = (await input(INPUTS.webster)).toString('utf8').replace(/\r/g, '');
text = text.slice(text.indexOf('\n', text.indexOf('*** START OF')) + 1, text.indexOf('*** END OF'));
// The transcription left a few letters as DOS code points.
const CODES = { 82: 'é', 83: 'â', '8b': 'ï', 91: 'æ', 92: 'Æ', 94: 'ö' };
text = text.replace(/'d8/g, '').replace(/\\'([0-9a-f]{2})/g, (_, code) => CODES[code] || '□').replace(/\\'d8/g, '');

const plain = (s) => fold(s).replace(/[^a-z0-9]/g, '');
const HEADWORD = /^[A-Z0-9ÆŒÀ-ÖØ-Þ'][A-Z0-9ÆŒÀ-ÖØ-Þ '\-;,.&]*$/;
const lines = text.split('\n');
const entries = [];
for (let i = 0; i < lines.length; i++) {
  if ((i === 0 || lines[i - 1] === '') && HEADWORD.test(lines[i]) && lines[i + 1]) {
    // A headword stands alone over the same word respelled: that is what tells it from a numbered sense.
    const head = plain(lines[i].split(/[;,]/)[0]);
    const next = plain(lines[i + 1].replace(/[*"`]/g, ''));
    const bare = (s) => plain(s).replace(/n/g, '');
    if (head && (next.startsWith(head.slice(0, 3)) || bare(lines[i + 1].replace(/[*"`ñÑ]/g, '')).startsWith(bare(head).slice(0, 3)))) {
      entries.push({ headwords: lines[i].split(/[;,]\s*/).filter(Boolean), lines: [] });
      continue;
    }
  }
  entries.at(-1)?.lines.push(lines[i]);
}

/** Joins the lines the transcription wrapped at seventy columns, and keeps the breaks it meant. */
function unwrap(paragraph) {
  const parts = paragraph.split('\n').map((l) => l.trim()).filter(Boolean);
  let out = parts[0] || '';
  for (let i = 1; i < parts.length; i++) {
    const before = parts[i - 1];
    const meant = /[.?!\]"]$/.test(before) && before.length + 1 + parts[i].split(' ')[0].length <= 68;
    out += (meant ? '\n' : ' ') + parts[i];
  }
  return out;
}

/** The word as Webster spells it, and the entry without the respelling that opens it. */
function read(entry) {
  const paragraphs = entry.lines.join('\n').split(/\n{2,}/).map(unwrap).filter(Boolean);
  const head = paragraphs[0] || '';
  const want = plain(entry.headwords[0]);
  let at = 0;
  let got = '';
  while (at < head.length && got.length < want.length) got += plain(head[at++]);
  let word = entry.headwords[0].toLowerCase();
  if (got === want) {
    word = head.slice(0, at).replace(/[*"`]/g, '').trim();
    let rest = head.slice(at).replace(/^[*"`]+/, '').trimStart();
    if (rest.startsWith('(')) {
      let depth = 0;
      let i = 0;
      do { depth += rest[i] === '(' ? 1 : rest[i] === ')' ? -1 : 0; i++; } while (depth && i < rest.length);
      if (!depth) rest = rest.slice(i);
    }
    paragraphs[0] = rest.replace(/^[\s,.]+/, '');
  }
  const body = paragraphs.map((p) => p.replace(/^Defn: /, '')).filter(Boolean).join('\n\n');
  return { word, head: head.split('Etym:')[0], body };
}

// The words that hold a sentence together: WordNet, a net of nouns, verbs, adjectives and adverbs, has few of them.
const FUNCTION = new Set(`a an the this that these those each every either neither some any no none all both few many much
  more most other another such same own not only very so too than then there here where when why how what which who whom
  whose whether if unless though although because since until while whilst also just even yet still ever never
  be am is are was were been being have has had do does did can could may might shall should will would must ought dare
  need`.split(/\s+/));
const FUNCTION_POS = /\b(pron|prep|conj|interj)\.|\b(definite|indefinite) article\b|\bauxiliary\b/;
const OLD = /\[[^\][]*\b(Obs|Obsolete|Obsolescent|Archaic|Poetic|Poet)\b[^\][]*\]/i;
const OLD_HEAD = /\b(archaic|obs\.|obsolete|poetic)\b/i;
const posOf = (head) => ['n', 'v', 'a', 'r'].filter((p) => ({ n: /\bn\./, v: /\bv\./, a: /(^|[\s,])a\./, r: /\badv\./ })[p].test(head)).join('');

const known = (name) => words.has(fold(name)) || forms.has(fold(name));
const webster = new Map(); // key → [[word, entry, pos]]
const counts = { missing: 0, function: 0, old: 0 };
const parsed = entries.map((entry) => ({ entry, ...read(entry) }));
for (const p of parsed) {
  const { headwords } = p.entry;
  const why = headwords.some((h) => FUNCTION.has(fold(h))) || FUNCTION_POS.test(p.head) ? 'function'
    : headwords.some((h) => !known(h)) ? 'missing'
      : OLD.test(p.body) || OLD_HEAD.test(p.head) || headwords.some((h) => EXTRA.has(fold(h))) ? 'old' : null;
  if (!why) continue;
  counts[why]++;
  for (const name of headwords) {
    const key = fold(name);
    if (!webster.has(key)) webster.set(key, []);
    const spelled = headwords.length === 1 ? p.word : name.toLowerCase();
    webster.get(key).push([spelled, p.body, posOf(p.head) + (FUNCTION.has(key) ? 'f' : '')]);
  }
}

/* ---------------- forms Webster names: "imp. Spoke", "p. p. of Speak", "See Show" ---------------- */

const has = (name) => words.has(fold(name)) || webster.has(fold(name));
const LABELS = new Set(['obs', 'archaic', 'poetic', 'poet', 'colloq', 'prov', 'eng', 'scot', 'dial', 'rare', 'written', 'formerly',
  'usually', 'rarely', 'also', 'see', 'the', 'or', 'and', 'vulgar', 'low', 'local', 'used', 'etym', 'sing', 'plural', 'pl', 'imp',
  'pr', 'vb', 'poss', 'obsolescent', 'object', 'compar', 'superl', 'nom', 'dat', 'gen', 'acc', 'sometimes', 'now', 'old', 'form', 'contr', 'as', 'in', 'of']);
for (const p of parsed) {
  const lemma = p.entry.headwords[0];
  // In the head, "[imp. Spoke (Spake, Archaic); p. p. Spoken; …]": the capitalised words after those labels are forms.
  // A form begins as its word does, but for the pronouns ("I, me, us"): what else is there is the transcription's
  // broken words ("Di;") or prose ("It is sometimes written…", "See String").
  const pronoun = /\bpron\./.test(p.head);
  for (const [, inside] of p.head.matchAll(/\[((?:imp\.|p\. ?p\.|pl\.|poss\.|obj|compar\.|superl\.)[^\]]*)\]/g)) {
    for (const [word] of inside.split(/\b(?:See|Cf|It|This)\b/)[0].matchAll(/\b[A-Z][a-zæœ]+(?:-[a-z]+)?\b/g)) {
      const alike = word.length > 2 && plain(word)[0] === plain(lemma)[0];
      if ((pronoun || alike) && !LABELS.has(word.toLowerCase()) && has(lemma)) addForm(word, lemma);
    }
  }
  // Not the etymology, where "pl., probably of German origin" says nothing about forms.
  const opening = p.body.split('\n\n').slice(0, 2).join(' ').replace(/Etym:\s*\[(?:[^\][]|\[[^\][]*\])*\]?/g, '');
  const of = /\b(?:imp\.|p\. ?p\.|p\. ?pr\.|pl\.|pres\.|imperative|compar\.|superl\.|obj\.|objective|possessive|poss\.)[^.;]{0,40}?\bof (?:the verb )?([A-Z][a-z]+)(?=[.,;:)\]]|\s*\[|\s*$)/.exec(opening);
  if (of && has(of[1])) addForm(lemma, of[1]);
  for (const [, , other] of p.body.matchAll(/\b(Spelt|Written) also ([a-z][a-z-]+)\b/g)) if (has(lemma) && !LABELS.has(other)) addForm(other, lemma);
  // A word that only sends you to another spelling ("Shew … See Show") is answered with that one too.
  const see = /^[^\n]{0,30}?(?:\n\n)?See ([A-Z][a-z-]+)\.(?: \[[^\]]*\])?$/.exec(p.body);
  if (see && !words.has(fold(lemma)) && webster.get(fold(lemma))?.length === 1 && has(see[1])) addForm(lemma, see[1]);
}

/* ---------------- pack ---------------- */

const sorted = (map) => [...map].sort((a, b) => (a[0] < b[0] ? -1 : 1));
const meta = {
  entries: { wordnet: words.size, webster: webster.size, synsets: synsets.length },
  sources: {
    wordnet: {
      name: 'Open English WordNet 2025+',
      licence: 'CC BY 4.0, with the WordNet licence',
      url: 'https://en-word.net/',
    },
    webster: {
      name: 'Webster’s Unabridged Dictionary, 1913',
      licence: 'Public domain',
    },
  },
};
const bytes = pack(meta, {
  words: { rows: sorted(words), size: 2048, keyed: true },
  synsets: { rows: synsets, size: 256, keyed: false },
  webster: { rows: sorted(webster), size: 1024, keyed: true },
  forms: { rows: sorted(new Map([...forms].map(([k, v]) => [k, [...v]]))), size: 512, keyed: true },
});
console.log(`WordNet: ${words.size} words, ${synsets.length} meanings.`);
console.log(`Webster: ${entries.length} entries read, ${webster.size} words kept (${counts.missing} entries WordNet lacks, ${counts.function} function words, ${counts.old} marked old or poetic).`);
console.log(`Forms: ${forms.size}. Packed: ${bytes.length} bytes.`);
if (bytes.length >= LIMIT) throw new Error(`Over the ${LIMIT} byte budget; nothing written.`);
fs.writeFileSync(OUT, bytes);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildDictionary();
}
