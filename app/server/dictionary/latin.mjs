// Which headwords a Latin form may be of: latin-forms.bin, made from Whitaker's Words by scripts/build-latin-forms.mjs.
// It only points into your own Latin dictionaries. Read at the first Latin word, let go after ten quiet minutes.
import fs from 'node:fs';
import { unpack } from './packed.mjs';

const FILE = new URL('./latin-forms.bin', import.meta.url);
const IDLE = 10 * 60 * 1000;
let held = null;
let timer = null;

function table() {
  held ||= unpack(fs.readFileSync(FILE));
  clearTimeout(timer);
  timer = setTimeout(() => { held = null; }, IDLE);
  timer.unref();
  return held;
}

/** Forgets what was read, as the idle timer does. */
export function release() {
  clearTimeout(timer);
  held = null;
}

/** The headwords `key` (a Latin word as yours.mjs spells it) may be a form of, the likeliest first. */
export function headwords(key) {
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
