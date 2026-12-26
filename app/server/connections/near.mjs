// What stands near what you wrote or marked, found on this computer by the words two passages share. No agent is
// asked and nothing is sent, so it is there from the first minute, and it may show you what you keep from agents.
// It claims nothing: only that these words stand in both. Whether the two belong together an agent can be asked.

import { loadArchive, withArchiveIndex } from '../archive.mjs';
import { checkRefsPrivacy } from './judge.mjs';
import { findShortlist } from './bearing.mjs';
import { buildLearningProfile } from './learning.mjs';
import { areTwoNotesDirectlyLinkedSync } from './linked-notes.mjs';
import { sameWords, yourDrafts, yourMarks, yourWords } from './look.mjs';
import { getIndexCache, privacyEntryFor } from './passages.mjs';
import { canonicalPairKey, createYieldBudget, extractContentTokens, extractRawWords, stemWord } from './text-utils.mjs';

const FROM = 8; // passages of each kind it begins with, the newest
const LEAST = 0.1; // of all that the rare words of a passage could weigh, so much has to stand in the other too
const WORDS = 2; // that stand in both
const LONGEST = 260; // signs of a passage that are lifted out
const TIME = 1_500;

const isList = (text) => text.split('\n').filter((l) => /^\s*(?:[-*+]|\d+[.)])\s/.test(l)).length * 2 >= text.split('\n').filter((l) => l.trim()).length;

/** The sentences of a passage that hold most of the words, exactly as they stand: [from, to]. */
function part(text, stems) {
  if (text.length <= LONGEST) return [0, text.length];
  const ends = [...text.matchAll(/[.!?…]["”’')\]]*\s+|\n+/g)].map((m) => m.index + m[0].length), cuts = [0, ...ends.filter((n) => n < text.length), text.length];
  let best = [0, 0, -1];
  for (let i = 0; i < cuts.length - 1; i += 1) {
    let j = i + 1;
    while (j < cuts.length - 1 && cuts[j + 1] - cuts[i] <= LONGEST) j += 1;
    const n = new Set(extractContentTokens(text.slice(cuts[i], cuts[j])).stems.filter((s) => stems.has(s))).size;
    if (n > best[2]) best = [cuts[i], cuts[j], n];
  }
  const said = text.slice(best[0], best[1]);
  return [best[0] + said.length - said.trimStart().length, best[0] + said.trimEnd().length];
}

function sideOf(p, stems) {
  const [from, to] = part(p.text, stems);
  return { ref: p.ref, workTitle: p.title, ...(p.folder !== undefined ? { folder: p.folder } : {}), author: p.author, quote: p.text.slice(from, to), start: p.charOffset + from, end: p.charOffset + to };
}

/** Up to `most` pairs, the nearest first: { left, right, words, closed }. left is yours; closed: agents may not read one of them. */
export async function nearYours(archiveDir, { most = 8 } = {}) {
  const archive = await loadArchive(archiveDir), profile = await buildLearningProfile(archiveDir, { archive, includeTasteDigest: false });
  const until = performance.now() + TIME, maybeYield = createYieldBudget(10), found = [];
  await withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const cache = getIndexCache(idx), starts = [];
    for (const list of [yourWords, yourDrafts, yourMarks]) {
      const some = [];
      for await (const p of list(archiveDir, idx, cache, maybeYield)) if (!isList(p.text) && some.push(p) >= FROM) break;
      starts.push(some);
    }
    for (const start of Array.from({ length: FROM }, (_, i) => starts.map((s) => s[i])).flat().filter(Boolean)) {
      if (performance.now() > until && found.length) break;
      const own = new Set([start.workId, start.sourceWorkId].filter(Boolean)), stems = new Set(extractContentTokens(start.text).stems);
      const keep = (p) => p.ref !== start.ref && p.ref !== start.targetRef && p.targetRef !== start.ref && !own.has(p.workId) && !own.has(p.sourceWorkId)
        && !isList(p.text) && !profile.excludedRefPairs.has(canonicalPairKey(start.ref, p.ref)) && !areTwoNotesDirectlyLinkedSync(archiveDir, archive, start.ref, p.ref);
      const list = await findShortlist(archiveDir, idx, { plain: [start.text], recalled: [] }, keep, maybeYield, { drafts: true, stays: true });
      for (const { p, w, shares = 0 } of list.sort((a, b) => (b.shares || 0) - (a.shares || 0)).slice(0, 3)) {
        const both = new Set(extractContentTokens(p.text.slice(w.start, w.end)).stems.filter((s) => stems.has(s)));
        if (shares < LEAST || both.size < WORDS || sameWords(start.text, p.text)) continue;
        found.push({ start, p: { ...p, text: p.text.slice(w.start, w.end), charOffset: p.charOffset + w.start }, shares, both });
      }
    }
  });
  const told = [], pairs = [];
  for (const { start, p, shares, both } of found.sort((a, b) => (b.both.size > 2) - (a.both.size > 2) || b.shares - a.shares)) {
    if (pairs.length >= most) break;
    const left = sideOf(start, both), right = sideOf(p, both);
    if (told.some((t) => [left, right].some((x) => x.ref === t.ref && x.start < t.end && x.end > t.start))) continue; // the same words once
    told.push(left, right);
    const words = [...new Map(extractRawWords(left.quote).filter((x) => both.has(stemWord(x))).map((x) => [stemWord(x), x])).values()];
    pairs.push({ key: [left, right].map((x) => `${x.ref}@${x.start}`).join('|'), left, right, words, shares, closed: !(await checkRefsPrivacy(archiveDir, [start, p].map(privacyEntryFor))).allowed });
  }
  return pairs;
}
