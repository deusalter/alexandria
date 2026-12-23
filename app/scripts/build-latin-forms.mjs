#!/usr/bin/env node
// Packs the table of Latin forms the app ships: server/dictionary/latin-forms.bin, which says that amavit may be amo.
//   node scripts/build-latin-forms.mjs <folder> [--download]
// <folder> holds the two files below as William Whitaker's Words publishes them; --download fetches what is missing.
// Every stem Words lists is given every ending Words allows it, and each form is kept with the headwords it may be
// of, the likeliest first. No meaning is taken: those come from your own dictionaries.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pack } from '../server/dictionary/packed.mjs';
import { keyOf } from '../server/dictionary/yours.mjs';

const COMMIT = 'e958a5bbc17327884dacfcfe8ec5df789a30eaa4';
const at = (file) => `https://raw.githubusercontent.com/mk270/whitakers-words/${COMMIT}/${file}`;
const INPUTS = {
  words: { file: 'DICTLINE.GEN', sha256: '8f6c0fc84d12859abc863eac84ddd49b7e039503855ca34c1d44a6e78abf7569' },
  endings: { file: 'INFLECTS.LAT', sha256: 'dd0f019669719d820f690a6199286f6f54addfb06e959a7592699f8c7e6d2a9b' },
};
const OUT = fileURLToPath(new URL('../server/dictionary/latin-forms.bin', import.meta.url));
const LIMIT = 3_000_000;
const BLOCK = 4096;

const [folder, ...flags] = process.argv.slice(2);
if (!folder) {
  console.log('usage: node scripts/build-latin-forms.mjs <folder> [--download]');
  process.exit(2);
}
async function input({ file, sha256 }) {
  const here = path.join(folder, file);
  if (!fs.existsSync(here)) {
    if (!flags.includes('--download')) throw new Error(`${here} is not there. Download ${at(file)} or add --download.`);
    const answer = await fetch(at(file));
    if (!answer.ok) throw new Error(`${at(file)} answered ${answer.status}.`);
    fs.writeFileSync(here, Buffer.from(await answer.arrayBuffer()));
  }
  const bytes = fs.readFileSync(here);
  const got = crypto.createHash('sha256').update(bytes).digest('hex');
  if (got !== sha256) throw new Error(`${file} is not the file this was built from (sha256 ${got}). Read what changed before pinning it.`);
  return bytes.toString('latin1').split(/\r?\n/);
}
fs.mkdirSync(folder, { recursive: true });

/* ---------------- the stems (fixed columns) and the endings ---------------- */

// How often Words says an entry or an ending is met: A very often … F very rarely, then inscriptions and the unknown.
const often = (letter) => { const n = 'ABCDEFXIMN'.indexOf(letter); return n < 0 ? 9 : n; };

const entries = (await input(INPUTS.words)).filter((line) => line.length > 109).map((line) => ({
  stems: [0, 1, 2, 3].map((i) => line.slice(i * 19, i * 19 + 19).trim()),
  pos: line.slice(76, 82).trim(),
  tail: line.slice(83, 100).trim().split(/\s+/),
  freq: often(line.slice(100, 109).split(' ')[3]),
  plural: line.slice(110).includes('(pl.)'),
}));
// The verb "to be" is not in the list: Words adds it in code (makedict_main.adb).
entries.push({ stems: ['s', '', 'fu', 'fut'], pos: 'V', tail: ['5', '1', 'TO_BE'], freq: 0 });

// "N 1 1 NOM S C 1 1 a X A": the part of speech, what the ending fits, which stem it takes, the ending, age, frequency.
const endings = {};
for (const line of await input(INPUTS.endings)) {
  const p = line.split('--')[0].trim().split(/\s+/);
  if (p.length < 6) continue;
  const freq = often(p.at(-1));
  const empty = /^\d+$/.test(p.at(-3)); // an ending of no letters is left out altogether
  const ending = empty ? '' : p.at(-3);
  const stem = Number(empty ? p.at(-4) : p.at(-5));
  (endings[p[0]] ||= []).push({ part: p[0], fits: p.slice(1, empty ? -4 : -5), stem, ending, freq });
}

/* ---------------- every form of every entry, with the headword a dictionary would list it under ---------------- */

const fits = (ending, entry) => (ending.fits[0] === '0' || ending.fits[0] === entry.tail[0])
  && (ending.fits[1] === '0' || ending.fits[1] === entry.tail[1]);

/** The k-th stem, or null where the entry has none ("zzz"). "To be" has an empty one: "es" is all ending. */
function stemOf(entry, k) {
  const stem = entry.stems[k - 1];
  if (stem === undefined || stem === 'zzz') return null;
  return stem === '' && k > 1 && entry.tail[2] !== 'TO_BE' ? null : stem;
}

/**
 * The shorter perfects that prose and verse use as often as the long ones: a "v" after i may fall out (petiit,
 * audierunt), and after a, e, i or o it may take the next vowel with it (amasse, delerunt, nosti, audisse).
 */
function shortened(stem, { ending, freq }) {
  if (!/[aeio]v$/.test(stem)) return [];
  const bare = stem.slice(0, -1);
  return [
    ...(bare.endsWith('i') ? [[bare + ending, freq]] : []),
    ...(/^(is|er)/.test(ending) ? [[bare + ending.slice(1), freq]] : []),
  ];
}

// Which nominative a dictionary lists a word under: the usual ending before a Greek or an old one, and of the usual
// ones the masculine before the feminine and the neuter.
const LISTED = { M: 0, C: 1, X: 2, F: 3, N: 4 };

/** Every form of a declined or conjugated entry, and the headwords it goes under. */
function inflect(entry) {
  const forms = [];
  const heads = [];
  const form = (ending) => {
    const stem = stemOf(entry, ending.stem);
    if (stem === null) return null;
    forms.push([stem + ending.ending, ending.freq]);
    if (entry.pos === 'V' && ending.part === 'V' && ending.stem === 3) forms.push(...shortened(stem, ending));
    return stem + ending.ending;
  };

  if (entry.pos === 'V') {
    const kind = entry.tail[2];
    const found = {}; // "PRES 1": the first of its kind
    for (const ending of [...endings.V, ...endings.VPAR, ...endings.SUPINE]) {
      if (!fits(ending, entry)) continue;
      const voice = ending.fits.find((f) => f === 'ACTIVE' || f === 'PASSIVE');
      if (kind === 'DEP' && ending.part === 'V' && voice === 'ACTIVE') continue;
      const made = form(ending);
      const [, , tense, , mood, person, number] = ending.fits;
      if (made && ending.part === 'V' && mood === 'IND' && number === 'S' && voice === (kind === 'DEP' ? 'PASSIVE' : 'ACTIVE')) {
        found[`${tense} ${person}`] ||= made;
      }
    }
    // amo; licet, which has no "I"; memini, which has no present.
    heads.push(found['PRES 1'] || found['PRES 3'] || found['PERF 1'] || forms[0]?.[0]);
  } else {
    const nominative = {};
    const best = {};
    for (const ending of endings[entry.pos === 'PACK' ? 'PRON' : entry.pos] || []) {
      if (!fits(ending, entry)) continue;
      if (entry.pos === 'N') {
        const gender = ending.fits[4];
        if (!(gender === 'X' || gender === entry.tail[2] || (gender === 'C' && /[MFC]/.test(entry.tail[2])))) continue;
      }
      const made = form(ending);
      const [, , wanted, number, gender, degree] = ending.fits;
      if (!made || wanted !== 'NOM') continue;
      // And an adjective under its plain degree: fortis, never fortior, unless "bolder" is all there is of it.
      const rank = (degree === 'COMP' || degree === 'SUPER' ? 1000 : 0) + ending.freq * 10 + LISTED[gender];
      if (!(best[number] <= rank)) {
        best[number] = rank;
        nominative[number] = made;
      }
    }
    // A word met only in the plural (arma, castra) is listed under it.
    if (nominative.S) heads.push(nominative.S);
    if (entry.pos === 'N' && entry.plural && nominative.P) heads.push(nominative.P);
    if (!heads.length) heads.push(forms.find(([f]) => f === `${entry.stems[0]}a`)?.[0] || nominative.P || forms[0]?.[0]);
  }
  return { forms, heads };
}

/** A numeral is four words to a dictionary: duo, secundus, bini and bis each have their own place. */
function numerals(entry) {
  return ['CARD', 'ORD', 'DIST'].map((kind) => {
    const forms = [];
    const nominative = {};
    for (const ending of endings.NUM) {
      if (ending.fits[5] !== kind || !fits(ending, entry)) continue;
      const stem = stemOf(entry, ending.stem);
      if (stem === null) continue;
      forms.push([stem + ending.ending, ending.freq]);
      const [, , wanted, number, gender] = ending.fits;
      if (wanted === 'NOM' && (!nominative[number] || gender === 'M')) nominative[number] = stem + ending.ending;
    }
    return { forms, heads: [nominative.S || nominative.P || forms[0]?.[0]] };
  });
}

/** The forms of an entry, with the headwords they go under. */
function groups(entry) {
  if (entry.pos === 'NUM') return numerals(entry);
  if (['N', 'V', 'ADJ', 'PRON', 'PACK'].includes(entry.pos)) return [inflect(entry)];
  // Adverbs and the rest are listed by their stems as they stand: positive, comparative, superlative.
  return [{ forms: entry.stems.filter((s) => s && s !== 'zzz').map((s) => [s, 0]), heads: [entry.stems[0]] }];
}

const table = new Map(); // a form → headword → how likely (lower is likelier)
for (const [entry, { forms, heads }] of entries.flatMap((e) => groups(e).map((g) => [e, g]))) {
  const under = heads.filter(Boolean).map((head) => keyOf(head, 'la'));
  for (const [form, ending] of forms) {
    const key = keyOf(form, 'la');
    if (!key) continue;
    for (const head of under) {
      if (head === key) continue;
      let of = table.get(key);
      if (!of) table.set(key, of = new Map());
      const rank = ending * 10 + entry.freq;
      if (!(of.get(head) <= rank)) of.set(head, rank);
    }
  }
}

/* ---------------- packed: the headwords, and the forms in blocks, each form told by how it differs from the last ---------------- */

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const lemmas = [...new Set([...table.values()].flatMap((of) => [...of.keys()]))].sort(order);
const number = new Map(lemmas.map((lemma, n) => [lemma, n]));
const forms = [...table.keys()].sort(order);
const first = [];
const blocks = [];
for (let i = 0; i < forms.length; i += BLOCK) {
  let before = '';
  const lines = forms.slice(i, i + BLOCK).map((form) => {
    let shared = 0;
    while (shared < 35 && shared < before.length && form[shared] === before[shared]) shared++;
    before = form;
    const of = [...table.get(form)].sort((a, b) => a[1] - b[1] || order(a[0], b[0])).slice(0, 6);
    return `${shared.toString(36)}${form.slice(shared)}:${of.map(([lemma]) => number.get(lemma).toString(36)).join(',')}`;
  });
  first.push(forms[i]);
  blocks.push(lines.join('\n'));
}

const meta = { source: { name: 'Whitaker’s Words', commit: COMMIT }, forms: forms.length, first };
const bytes = pack(meta, {
  lemmas: { rows: lemmas, size: 1024, keyed: false },
  forms: { rows: blocks, size: 1, keyed: false },
});
console.log(`Entries: ${entries.length}. Forms: ${forms.length}, of ${lemmas.length} headwords. Packed: ${bytes.length} bytes.`);
if (bytes.length >= LIMIT) throw new Error(`Over the ${LIMIT} byte budget; nothing written.`);
fs.writeFileSync(OUT, bytes);
