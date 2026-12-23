// The paragraphs your agent has already been asked about while you wrote, and what it chose, so that
// it is never asked twice about the same one unless it changed in substance.
// Kept in <archive>/.alexandria/while-writing.json: a cache, holding no words of the draft, safe to delete.

import path from 'node:path';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';

const VERSION = 1;
const LIMIT = 500;
const SAME = 0.75; // shared words out of all words of both
const FEW = 5; // fewer words than this tell two paragraphs apart only when they are the very same
const NEGATION_RE = /\b(?:no|not|never|nor|none|nothing|nobody|neither|without|cannot)\b|n['’]t\b/gi;

const kept = new Map(); // resolved archive dir -> Promise of entries, newest last

const fileOf = (archiveDir) => safeResolve(archiveDir, '.alexandria', 'while-writing.json');

function entriesOf(archiveDir) {
  const root = path.resolve(archiveDir);
  if (!kept.has(root)) {
    kept.set(root, readJsonIfExists(fileOf(archiveDir), null)
      .then((d) => (d?.version === VERSION && Array.isArray(d.asked)
        ? d.asked.filter((e) => e && typeof e.draft === 'string' && Array.isArray(e.words))
        : []))
      .catch(() => []));
  }
  return kept.get(root);
}

// Words of any script, also of those that put no space between them.
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const wordsOf = (text) => [...segmenter.segment(text.normalize('NFC').toLowerCase())].filter((s) => s.isWordLike).map((s) => s.segment);

/**
 * A paragraph as a set of word hashes: enough to know it again, not enough to read it. Only how a word
 * begins counts, so that an ending or a slip mended is no change; little words of Latin script are left out.
 */
export function printOf(draft, text) {
  const words = [...new Set(wordsOf(text).filter((w) => !/^[a-z]{1,3}$/.test(w)).map((w) => [...w].slice(0, 4).join('')))]
    .map((w) => crypto.createHash('sha256').update(`${draft}\n${w}`).digest('hex').slice(0, 8));
  return { draft, words, negations: (text.match(NEGATION_RE) || []).length };
}

/** All its words, each as it stands: one more or one less ("hardly", "less", "helpless") is another print. */
export const wordForWord = (draft, text) => crypto.createHash('sha256').update(`${draft}\n${wordsOf(text).join(' ')}`).digest('hex').slice(0, 16);

/** A little more or a little less is the same paragraph. A word put in another's place can turn it round. */
function sameSubstance(a, b) {
  if (a.draft !== b.draft || a.negations !== b.negations) return false;
  const inA = new Set(a.words);
  const shared = b.words.filter((w) => inA.has(w)).length;
  const gone = a.words.length - shared;
  const come = b.words.length - shared;
  if (shared === 0 || (gone && come)) return false;
  if (Math.min(a.words.length, b.words.length) < FEW) return !gone && !come;
  return shared >= SAME * (shared + gone + come);
}

/** Which of these sentences is the one whose print was kept, or -1. */
export function sameSentence(draft, kept, sentences) {
  if (!Array.isArray(kept) || kept.length === 0) return -1;
  const all = new Set(kept);
  const alike = sentences.map((s) => {
    const { words } = printOf(draft, s);
    const shared = words.filter((w) => all.has(w)).length;
    return shared / (all.size + words.length - shared);
  });
  const best = Math.max(0, ...alike);
  return best >= 0.6 ? alike.indexOf(best) : -1;
}

/** What was kept about this paragraph: { found: null | {...} }, or null if the agent was never asked. */
export async function recallAsked(archiveDir, print) {
  return (await entriesOf(archiveDir)).findLast((e) => sameSubstance(e, print)) || null;
}

export async function rememberAsked(archiveDir, print, found) {
  const entries = await entriesOf(archiveDir);
  entries.push({ ...print, found });
  if (entries.length > LIMIT) entries.splice(0, entries.length - LIMIT);
  // Losing this file costs a question asked again, so a failed write is no reason to lose the answer.
  await atomicWriteJson(fileOf(archiveDir), { version: VERSION, asked: entries }).catch(() => {});
}

export async function forgetAsked(archiveDir) {
  kept.delete(path.resolve(archiveDir));
  await fsp.rm(fileOf(archiveDir), { force: true });
}
