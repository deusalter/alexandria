// The paragraphs your agent has already been asked about while you wrote, and what it chose, so that
// it is never asked twice about the same one unless it changed in substance.
// Kept in <archive>/.alexandria/while-writing.json: a cache, holding no words of the draft, safe to delete.

import path from 'node:path';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { extractRawWords } from './text-utils.mjs';

const VERSION = 1;
const LIMIT = 500;
const SAME = 0.75; // shared words out of all words of both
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

/** A paragraph as a set of word hashes: enough to know it again, not enough to read it. */
export function printOf(draft, text) {
  const words = [...new Set(extractRawWords(text))]
    .map((w) => crypto.createHash('sha256').update(`${draft}\n${w}`).digest('hex').slice(0, 8));
  return { draft, words, negations: (text.match(NEGATION_RE) || []).length };
}

function sameSubstance(a, b) {
  if (a.draft !== b.draft || a.negations !== b.negations) return false;
  const inA = new Set(a.words);
  const shared = b.words.filter((w) => inA.has(w)).length;
  return shared >= SAME * (a.words.length + b.words.length - shared);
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
