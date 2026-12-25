// What stands near what you wrote or marked, found on this computer. No agent is asked and nothing is sent, so it is
// there from the first minute, and it may show you what you keep from agents: such a pair is closed, no agent is asked
// about it or told of it. It claims nothing: whether the two of an open one belong together an agent can be asked.
//
// Every passage of yours that holds a thought is set beside those of the books and of what else is yours, and the pairs
// most likely to be worth reading come first (thoughts.mjs). What the thoughts say is read in the background
// (thoughts-kept.mjs). Until that is done, or without the two models, what two passages have in common is the rare words
// that stand in both.

import { loadArchive, withArchiveIndex } from '../archive.mjs';
import { sentenceModelPath } from '../sentences.mjs';
import { loadStaticVectorModel } from '../vectors.mjs';
import { checkRefsPrivacy } from './judge.mjs';
import { todayIso } from '../fs-atomic.mjs';
import { findShortlist } from './bearing.mjs';
import { buildLearningProfile } from './learning.mjs';
import { areTwoNotesDirectlyLinkedSync } from './linked-notes.mjs';
import { sameWords, yourDrafts, yourMarks, yourWords } from './look.mjs';
import { getIndexCache, isBookDoc, loadPassages, privacyEntryFor } from './passages.mjs';
import { canonicalPairKey, createYieldBudget, extractContentTokens, extractRawWords, stemWord } from './text-utils.mjs';
import { hash, keepMornings, morningsOf, readOn, roomOf, sawPair, shownOf, thoughtsOf } from './thoughts-kept.mjs';
import { isList, nearOf, towards, wordsOf } from './thoughts.mjs';

const NEAREST = 25, NEAREST_OF_YOURS = 15; // looked at closely for each
const KEPT = 300; // pairs
const TWICE = 2; // so often a note, a chapter or a paragraph may stand among them
const WORTH = { book: 0.5, own: 0.55 }; // of 1: below it a pair is not shown. Few are found in a book, and the weak ones are weak indeed (docs/connections-near.md)
const BOOK_IN = 3; // of so many pairs one is with a book, as long as there are any
const STRONG = 0.6; // of these; what only shares words stays below it
const PAUSE = 8; // ms at a time, and then the rest of the app has its turn

const worksOf = (p) => [p.workId, p.sourceWorkId].filter(Boolean);
const apart = (a, b) => a.ref !== b.ref && a.targetRef !== b.ref && b.targetRef !== a.ref && !worksOf(a).some((w) => worksOf(b).includes(w));

/** For a thought the best of the others, by the vectors alone: [index] */
function nearest(t, own, all, matrix, most, fits) {
  const D = t.v.length, w = towards(t, own), best = [];
  for (let i = 0, o = 0; i < all.length; i += 1, o += D) {
    let s = 0;
    for (let d = 0; d < D; d += 1) s += w[d] * matrix[o + d];
    if ((best.length === most && s <= best[most - 1][1]) || !fits(all[i])) continue;
    let k = Math.min(best.length, most - 1);
    while (k > 0 && best[k - 1][1] < s) { best[k] = best[k - 1]; k -= 1; }
    best[k] = [i, s];
  }
  return best.map(([i]) => i);
}
const matrixOf = (list) => { const D = list[0]?.v.length || 0, m = new Float32Array(list.length * D); list.forEach((t, i) => m.set(t.v, i * D)); return m; };

async function rule(archiveDir, archive) {
  const profile = await buildLearningProfile(archiveDir, { archive, includeTasteDigest: false });
  return (a, b) => !profile.excludedRefPairs.has(canonicalPairKey(a.ref, b.ref)) && !areTwoNotesDirectlyLinkedSync(archiveDir, archive, a.ref, b.ref);
}

const side = (t) => { const { p } = t; return { ref: p.ref, workTitle: p.title, ...(p.folder !== undefined ? { folder: p.folder } : {}), author: p.author, quote: t.text, start: t.start, end: t.end }; };
const wordsIn = (quote, stems) => [...new Map(extractRawWords(quote).filter((x) => stems.has(stemWord(x))).map((x) => [stemWord(x), x])).values()];
function pairOf({ a, b, both, worth }) {
  const left = side(a), right = side(b), stems = new Set(both);
  return { key: `${a.at}|${b.at}`, left, right, words: stems.size > 1 ? wordsIn(left.quote, stems) : [], worth: Number(worth.toFixed(3)), of: [a.p, b.p].map(privacyEntryFor) };
}

async function byThought(archiveDir, archive, room, { yours, books }) {
  const maybeYield = createYieldBudget(PAUSE), may = await rule(archiveDir, archive), ofB = matrixOf(books), ofY = matrixOf(yours), found = [];
  // What stands beside your words in the books is looked for again only when others of their thoughts have been read.
  const shelf = `${books.length}/${[...room.books.values()].map((b) => b.at).join()}`, had = room.besideBooks?.shelf === shelf ? room.besideBooks.of : new Map(), has = new Map();
  const words = (t) => { t.words ??= wordsOf(t.text); return t; };
  for (const a of yours) {
    const id = `${a.at}/${a.id}`, inBooks = had.get(id) || nearest(a, false, books, ofB, NEAREST, (b) => apart(a.p, b.p)).map((i) => ({ b: books[i], ...nearOf(words(a), words(books[i]), false) })).filter((r) => r.worth >= WORTH.book);
    has.set(id, inBooks);
    for (const r of inBooks) found.push({ a, own: false, ...r });
    for (const i of nearest(a, true, yours, ofY, NEAREST_OF_YOURS, (b) => apart(a.p, b.p))) {
      const b = yours[i], own = b.p.kind !== 'book'; // or a paragraph you marked. Found from both sides it still comes once
      const r = nearOf(words(a), words(b), own);
      if (r.worth >= (own ? WORTH.own : WORTH.book)) found.push({ a, b, own, ...r });
    }
    await maybeYield();
  }
  room.besideBooks = { shelf, of: has };
  const told = new Map(), pairs = [];
  // The best first, and now and then one with a book: two passages of your own are likelier to answer each other.
  found.sort((p, q) => p.worth - q.worth);
  const own = found.filter((x) => x.own), book = found.filter((x) => !x.own);
  while (pairs.length < KEPT && own.length + book.length) {
    const x = (pairs.length % BOOK_IN === 1 && book.length) || !own.length ? book.pop() : own.pop();
    const at = [x.a, x.b].map((t) => t.at), refs = [x.a, x.b].map((t) => t.p.ref);
    if (at.some((k) => told.has(k)) || refs.some((k) => (told.get(k) || 0) >= TWICE) || sameWords(x.a.text, x.b.text) || !may(x.a.p, x.b.p)) continue;
    for (const k of [...at, ...refs]) told.set(k, (told.get(k) || 0) + 1);
    pairs.push(pairOf(x));
    await maybeYield();
  }
  return pairs;
}

/** Without the vectors: a rare word or two that stand in both, looked for from the newest of what you wrote. */
const FROM = 8, SHARE = 0.1, TIME = 1_500, LONGEST = 260;
function part(text, stems) {
  if (text.length <= LONGEST) return [0, text.length];
  const ends = [...text.matchAll(/[.!?…]["”’')\]]*\s+|\n+/g)].map((m) => m.index + m[0].length), at = [0, ...ends.filter((n) => n < text.length), text.length];
  let best = [0, 0, -1];
  for (let i = 0; i < at.length - 1; i += 1) {
    let j = i + 1;
    while (j < at.length - 1 && at[j + 1] - at[i] <= LONGEST) j += 1;
    const n = new Set(extractContentTokens(text.slice(at[i], at[j])).stems.filter((s) => stems.has(s))).size;
    if (n > best[2]) best = [at[i], at[j], n];
  }
  const cut = text.slice(best[0], best[1]);
  return [best[0] + cut.length - cut.trimStart().length, best[1] - (cut.length - cut.trimEnd().length)];
}
async function byWords(archiveDir, archive, idx, cache) {
  const until = performance.now() + TIME, maybeYield = createYieldBudget(PAUSE), may = await rule(archiveDir, archive), starts = [], found = [];
  for (const list of [yourWords, yourDrafts, yourMarks]) {
    const some = [];
    for await (const p of list(archiveDir, idx, cache, maybeYield)) if (!isList(p.text) && some.push(p) >= FROM) break;
    starts.push(some);
  }
  for (const a of Array.from({ length: FROM }, (_, i) => starts.map((s) => s[i])).flat().filter(Boolean)) {
    if (performance.now() > until && found.length) break;
    const stems = new Set(extractContentTokens(a.text).stems);
    const list = await findShortlist(archiveDir, idx, { plain: [a.text], recalled: [] }, (p) => apart(a, p) && !isList(p.text) && may(a, p), maybeYield, { drafts: true, stays: true });
    for (const { p, w, shares = 0 } of list.sort((x, y) => (y.shares || 0) - (x.shares || 0)).slice(0, 3)) {
      const text = p.text.slice(w.start, w.end), both = new Set(extractContentTokens(text).stems.filter((s) => stems.has(s)));
      if (shares >= SHARE && both.size > 1 && !sameWords(a.text, p.text)) found.push({ a, b: { ...p, text, charOffset: p.charOffset + w.start }, shares, both });
    }
  }
  const told = [], pairs = [], cut = (p, both) => { const [from, to] = part(p.text, both); return { p, text: p.text.slice(from, to), start: p.charOffset + from, end: p.charOffset + to, at: `${p.ref}@${p.charOffset + from}` }; };
  for (const { a, b, shares, both } of found.sort((x, y) => (y.both.size > 2) - (x.both.size > 2) || y.shares - x.shares)) {
    const two = [cut(a, both), cut(b, both)];
    if (told.some((t) => two.some((x) => x.p.ref === t.p.ref && x.start < t.end && x.end > t.start))) continue; // the same words once
    told.push(...two);
    pairs.push(pairOf({ a: two[0], b: two[1], both: [...both], worth: Math.min(shares, STRONG - 0.01) }));
  }
  return pairs;
}


/** Looks through everything, unless nothing has changed since it last did. One at a time. */
async function look(archiveDir, room, patient) {
  const archive = await loadArchive(archiveDir);
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const cache = getIndexCache(idx), key = () => `${cache.revision}/${room.weighed}/${room.reading ? Math.floor(room.read / 500) : room.read}/${room.without}`;
    if (room.pairs && room.key === key()) return;
    const model = !room.without && sentenceModelPath(archiveDir) ? await loadStaticVectorModel({ archiveDir }) : null;
    let all = null;
    if (model) {
      all = await thoughtsOf(archiveDir, idx, cache, model, createYieldBudget(PAUSE));
      const reading = readOn(archiveDir, all, { patient });
      if (!patient) await reading;
    }
    const said = all && !room.without ? { yours: all.yours.filter((t) => t.v), books: all.books.filter((t) => t.v) } : null, now = key();
    let pairs = said?.yours.length ? await byThought(archiveDir, archive, room, said) : [];
    const read = pairs.length > 0;
    if (!read) pairs = await byWords(archiveDir, archive, idx, cache);
    Object.assign(room, { pairs, byThought: read, key: now });
  });
}

/** Up to `most` pairs, the best first: { pairs: [{ key, left, right, words, worth, closed }], more, late, byThought, open }. left is
    yours. closed: agents may not read one of the two, as it is this moment. What lay open on another day comes last. more: something has still to be read, and there may be better ones later. late: this
    is what there was the last time. byThought: they were found by what they say, not by their words.
    open: { key, closed } of the pair with this key, when it was given out before.
    patient: read only while you do nothing. wait: so many ms at most, and then what there was the last time. */
export async function nearYours(archiveDir, { most = 8, wait = Infinity, patient = true, open = '', date = todayIso() } = {}) {
  const room = roomOf(archiveDir);
  if (!room.going) { room.going = look(archiveDir, room, patient).then(() => keepNext(archiveDir, room)).finally(() => { room.going = null; }); room.going.catch(() => {}); }
  let late = false;
  await (wait === Infinity ? room.going : Promise.race([room.going, new Promise((r) => { setTimeout(() => { late = true; r(); }, wait).unref(); })]));
  const isClosed = async (of) => !(await checkRefsPrivacy(archiveDir, of)).allowed, shown = await shownOf(archiveDir), old = (p) => { const day = shown(p.key); return Boolean(day) && day !== date; };
  const all = room.pairs || [], some = [...all.filter((p) => !old(p)), ...all.filter(old)].slice(0, most);
  const pairs = await Promise.all(some.map(async ({ of, ...p }) => { room.known.set(p.key, of); return { ...p, closed: await isClosed(of) }; }));
  const before = room.known.get(open);
  return { pairs, more: late || Boolean(room.reading), late, byThought: Boolean(room.byThought), open: before ? { key: open, closed: await isClosed(before) } : null };
}

const GOOD = 0.6, DAYS_BETWEEN = 2;
/** The best pair that never lay open, if it is good enough for the morning page: as prints and places, no words and no names. */
async function best(archiveDir, room) {
  const shown = await shownOf(archiveDir), p = room.byThought ? room.pairs.find((x) => x.worth >= GOOD && !shown(x.key)) : null;
  return p ? { key: hash(p.key), worth: p.worth, two: [p.left, p.right].map((s, i) => ({ in: hash(/^(?:block|footnote)$/.test(p.of[i].type) ? p.of[i].textId : s.ref), start: s.start, end: s.end, words: hash(s.quote) })) } : null;
}
async function keepNext(archiveDir, room) {
  const kept = await morningsOf(archiveDir), next = await best(archiveDir, room);
  if (JSON.stringify(next) === JSON.stringify(kept.next)) return;
  kept.next = next;
  await keepMornings(archiveDir);
}
/** The two passages themselves, as they stand now; null when one is gone or was written differently since. */
async function again(archiveDir, { two, worth }) {
  await loadArchive(archiveDir);
  return withArchiveIndex(archiveDir, async (idx) => {
    const cache = getIndexCache(idx), rows = new Map([...cache.docs.values(), ...cache.drafts.values()].map((r) => [hash(isBookDoc(r) ? r.text_id : r.entity_id), r])), sides = [];
    for (const x of two) {
      const row = rows.get(x.in), all = row ? await loadPassages(archiveDir, idx, cache, [row], createYieldBudget(PAUSE)) : [];
      const p = all.find((q) => hash(q.text.slice(Math.max(0, x.start - q.charOffset), Math.max(0, x.end - q.charOffset))) === x.words);
      if (!p) return null;
      sides.push({ p, text: p.text.slice(x.start - p.charOffset, x.end - p.charOffset), start: x.start, end: x.end, at: `${p.ref}@${x.start}` });
    }
    return pairOf({ a: sides[0], b: sides[1], both: [], worth });
  });
}
/** For the morning page: the best pair that never lay open, if it is good enough, and at most every other day; or null.
    It holds for the day. pick: there is no page for this day yet, so one may be chosen. Nothing is looked for here: it is
    what was found the last time, so that no start waits for it. */
export async function nearOfMorning(archiveDir, day, { pick = false } = {}) {
  const room = roomOf(archiveDir), kept = await morningsOf(archiveDir), shown = await shownOf(archiveDir);
  if (!kept.days[day] && pick) {
    const last = Object.keys(kept.days).filter((d) => d < day).sort().at(-1), next = room.pairs ? await best(archiveDir, room) : kept.next;
    if (!next || shown.print(next.key) || (last && Date.parse(day) - Date.parse(last) < DAYS_BETWEEN * 86_400_000)) return null;
    for (const d of Object.keys(kept.days)) kept.days[d] = 1; // of the mornings that are over only that there was one
    kept.days[day] = next;
    await keepMornings(archiveDir);
  }
  const pair = kept.days[day]?.two && await again(archiveDir, kept.days[day]);
  if (!pair) return null;
  const { of, ...p } = pair;
  room.known.set(p.key, of);
  await sawPair(archiveDir, p.key, day); // it comes once
  return { ...p, closed: !(await checkRefsPrivacy(archiveDir, of)).allowed };
}

const NOW_AND_THEN = 5 * 60_000;
/** While the app is open it looks by itself, so that what is new has been read before you ask. stopReading ends it. */
export function keepNear(archiveDir) {
  const room = roomOf(archiveDir);
  room.active = Date.now();
  if (room.timer) return;
  room.timer = setInterval(() => { if (sentenceModelPath(archiveDir) && Date.now() - room.active > 30_000) nearYours(archiveDir, { most: 0 }).catch(() => {}); }, NOW_AND_THEN);
  room.timer.unref();
}
