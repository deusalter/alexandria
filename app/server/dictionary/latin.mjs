// Which headwords a Latin form may be of: latin-forms.bin, made from Whitaker's Words by scripts/build-latin-forms.mjs.
// It only points into your own Latin dictionaries. Read at the first Latin word, let go after ten quiet minutes.
import fs from 'node:fs';
import { unpack } from './packed.mjs';

const FILE = new URL('./latin-forms.bin', import.meta.url);
const IDLE = 10 * 60 * 1000;
let held = null;
let names = null; // every headword
let timer = null;

function table() {
  held ||= unpack(fs.readFileSync(FILE));
  clearTimeout(timer);
  timer = setTimeout(release, IDLE);
  timer.unref();
  return held;
}

/** Forgets what was read, as the idle timer does. */
export function release() {
  clearTimeout(timer);
  held = names = null;
}

// Common irregular paradigms and compound pronouns missing from or shadowed in Whitaker's packed table.
// Every key and headword is already u/i-folded (as yours.mjs keyOf produces for 'la').
const EXTRA = new Map();
function addForms(headword, forms) {
  for (const form of forms) {
    if (form === headword) continue;
    const list = EXTRA.get(form);
    if (!list) EXTRA.set(form, [headword]);
    else if (!list.includes(headword)) list.push(headword);
  }
}

addForms('uolo', ['uis', 'uult', 'uultis', 'uolt', 'uoltis']);
addForms('nolo', ['nonuis', 'nonuult', 'nonuultis']);
addForms('malo', ['mauis', 'mauult', 'mauultis']);
addForms('bos', ['bobus', 'bubus', 'boum']);
addForms('malus', ['pessimus', 'pessima', 'pessimum', 'pessimi', 'pessimae', 'pessimo', 'pessimam', 'pessimorum', 'pessimarum', 'pessimis', 'pessimos', 'pessimas', 'pessime']);
addForms('specus', ['specui', 'specum', 'specu', 'specuum', 'specubus', 'specibus']);
addForms('deus', ['di', 'dii', 'dis', 'diis']);
addForms('quidam', ['quaedam', 'quoddam', 'quiddam', 'cuiusdam', 'cuidam', 'quendam', 'quemdam', 'quandam', 'quamdam', 'quodam', 'quadam', 'quorundam', 'quorumdam', 'quarundam', 'quarumdam', 'quibusdam', 'quosdam', 'quasdam']);
addForms('quisque', ['quaeque', 'quodque', 'quidque', 'quicque', 'cuiusque', 'cuique', 'quemque', 'quamque', 'quoque', 'quaque', 'quorumque', 'quarumque', 'quibusque', 'quosque', 'quasque']);
addForms('idem', ['eadem', 'eiusdem', 'eidem', 'eundem', 'eumdem', 'eandem', 'eamdem', 'eodem', 'iidem', 'isdem', 'iisdem', 'eisdem', 'eorundem', 'earundem', 'eorumdem', 'earumdem', 'eosdem', 'easdem']);

function packedHeadwords(key) {
  const packed = table();
  const { first } = packed.meta;
  let low = 0;
  let high = first.length - 1;
  let block = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (first[middle] <= key) { block = middle; low = middle + 1; } else high = middle - 1;
  }
  if (block < 0) return [];
  // Each line: how many letters it shares with the form before, the rest of it, ":" and the headwords' numbers.
  let form = '';
  for (const line of packed.at('forms', block).split('\n')) {
    const colon = line.indexOf(':');
    form = form.slice(0, parseInt(line[0], 36)) + line.slice(1, colon);
    if (form === key) return line.slice(colon + 1).split(',').map((n) => packed.at('lemmas', parseInt(n, 36)));
    if (form > key) break;
  }
  return [];
}

/** Words that have one form only, which the table leaves out. */
const FIXED = new Set(`ab ac ad adhuc aliter an ante apud at atque aut autem bene circa contra cum cur de deinde denique diu donec dum enim ergo et etiam ex
  fere fortasse haud hic hodie iam ibi igitur inde inter interea ita itaque licet magis mox nam ne nec neque nihil nisi non nondum numquam nunc nunquam ob olim paene
  per post postea postquam prae praeter primum pro prope propter quamquam quamuis quando quare quasi quia quidem quippe quoniam quoque quot saepe satis scilicet
  sed semper si sic sicut simul sine siue statim sub super tam tamen tamquam tandem tot tum tunc ubi uel uelut uero ultra umquam unde usque ut uterque utinam utrum
  ecce etsi forsitan id ideo immo iterum iuxta me nempe nimis omnino potius procul rursus se semel te undique uix`.split(/\s+/));
/** Whether this word (as yours.mjs spells it) is Latin: a headword, a form of one, or either with "and" at its end. */
export function isLatin(key) {
  if (FIXED.has(key) || headwords(key).length) return true;
  names ||= new Set(table().all('lemmas'));
  return names.has(key) || /..que$/.test(key) && isLatin(key.slice(0, -3));
}

/** The headwords `key` (a Latin word as yours.mjs spells it) may be a form of, the likeliest first. */
export function headwords(key) {
  const extra = EXTRA.get(key);
  const fromTable = packedHeadwords(key);
  if (!extra) return fromTable;
  return [...new Set([...extra, ...fromTable])];
}
