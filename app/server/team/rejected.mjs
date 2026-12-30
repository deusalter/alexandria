// Safe filtering for previously rejected edits (suggestions.json `left` and asked/*.json `back`/`left`).
// Never sends `why`. Sends `"words" -> "instead"` only when:
//   1. the original words still stand open in the live chapter (`standsOpen`),
//   2. for `asked/*.json` records, the record passes `gateOf(...).open(record)`,
//   3. `words` and `instead` contain no closed or withheld words (`closedNow` + `closedNames`),
//   4. `instead` does not carry facts from any closed note or any note left out for this book.
// When in doubt, drops the entry.
import fs from 'node:fs/promises';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { formatChapterId, formatChapterKey } from '../manuscripts/paths.mjs';
import { closedNames, withoutNames } from '../memory/closed-names.mjs';
import { getNote } from '../notes/store.mjs';
import { plain } from './hand.mjs';
import { closedNow } from './last-look.mjs';
import { novelOf, reachOf } from './novel.mjs';
import { forAgents, gateOf, standsOpen, wordsOf } from './since.mjs';

const clip = (s, max) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
};

const STOP = new Set([
  'about', 'after', 'again', 'against', 'always', 'among', 'around', 'because', 'before', 'being',
  'below', 'between', 'could', 'during', 'every', 'first', 'found', 'great', 'house', 'never',
  'other', 'place', 'right', 'shall', 'should', 'since', 'small', 'still', 'their', 'there',
  'these', 'thing', 'think', 'those', 'three', 'through', 'under', 'until', 'where', 'which',
  'while', 'without', 'world', 'would', 'years', 'young',
]);

async function readLeftOutSet(archiveDir, msId, providedSet = null) {
  if (providedSet instanceof Set) return providedSet;
  const raw = await readJsonIfExists(safeResolve(archiveDir, 'manuscripts', msId, 'knows-left-out.json'), null).catch(() => null);
  const items = Array.isArray(raw?.leftOut) ? raw.leftOut : [];
  return new Set(items.map((x) => (typeof x?.ref === 'string' ? x.ref.trim() : '')).filter(Boolean));
}

function buildRunSet(words, len = 3) {
  const out = new Set();
  for (let i = 0; i + len <= words.length; i++) {
    out.add(words.slice(i, i + len).join(' '));
  }
  return out;
}

function buildDistinctiveSet(words, openChapWordSet) {
  const out = new Set();
  for (const w of words) {
    if (w.length >= 5 && !STOP.has(w) && !openChapWordSet.has(w)) out.add(w);
  }
  return out;
}

async function buildHeldNoteMatchers(archiveDir, novelNotes, leftOutSet, rawChap) {
  const openChapWords = wordsOf(forAgents(rawChap)).words;
  const openChapWordSet = new Set(openChapWords);
  const openChapRuns3 = buildRunSet(openChapWords, 3);

  const heldPaths = new Set();
  const allNotesLeftOut = leftOutSet.has('kind:notes');
  for (const n of novelNotes || []) {
    if (!n?.path) continue;
    if (!n.open || allNotesLeftOut || leftOutSet.has(`note:${n.path}`)) {
      heldPaths.add(n.path);
    }
  }
  for (const ref of leftOutSet) {
    if (ref.startsWith('note:')) {
      const rel = ref.slice(5).trim();
      if (rel) heldPaths.add(rel);
    }
  }

  const matchers = [];
  for (const rel of heldPaths) {
    const note = await getNote(archiveDir, rel).catch(() => null);
    const content = typeof note?.content === 'string' ? plain(note.content) : '';
    const stem = rel.split('/').at(-1).replace(/\.md$/i, '');
    const title = (note?.title || stem || '').trim();
    const noteWords = wordsOf(`${title}\n${content}`).words;
    const runs3 = new Set();
    for (const r of buildRunSet(noteWords, 3)) {
      if (!openChapRuns3.has(r)) runs3.add(r);
    }
    const distinctive = buildDistinctiveSet(noteWords, openChapWordSet);
    const titleWords = wordsOf(title).words;
    matchers.push({ runs3, distinctive, titleWords });
  }
  return matchers;
}

function touchesHeldNotes(text, matchers) {
  if (!matchers.length) return false;
  const words = wordsOf(text).words;
  if (!words.length) return false;
  const textRuns3 = buildRunSet(words, 3);
  const wordSet = new Set(words);
  for (const m of matchers) {
    for (const r of textRuns3) {
      if (m.runs3.has(r)) return true;
    }
    if (m.titleWords.length >= 2 && m.titleWords.every((w) => wordSet.has(w))) {
      return true;
    }
    if (m.distinctive.size > 0) {
      let overlap = 0;
      for (const w of wordSet) {
        if (m.distinctive.has(w) && ++overlap >= 2) return true;
      }
    }
  }
  return false;
}

/**
 * Return safe rejected edits for one chapter, never including `why`.
 * - `includeAsked`: whether to also inspect `asked/*.json` (`state: 'back' | 'left'`), gated by `gateOf(...).open(rec)`.
 * - `span`: optional `[from, to]` character range inside the live chapter (used by Suggestions).
 */
export async function safeRejectedForChapter(
  archiveDir,
  msId,
  chapNum,
  {
    max = 4,
    includeAsked = false,
    leftOutSet: providedLeftOut = null,
    span = null,
    rawChap: providedRawChap = null,
    novel: providedNovel = null,
    reach: providedReach = null,
    hits: providedHits = null,
  } = {}
) {
  if (!msId || !Number.isInteger(Number(chapNum)) || max <= 0) return [];
  const n = Number(chapNum);
  const chapterId = formatChapterId(msId, n);
  const leftOutSet = await readLeftOutSet(archiveDir, msId, providedLeftOut);
  if (leftOutSet.has(chapterId)) return [];

  let rawChap = providedRawChap;
  if (typeof rawChap !== 'string') {
    const draft = await getDraft(archiveDir, msId).catch(() => null);
    const t = draft?.texts?.[formatChapterKey(n)]?.text;
    rawChap = typeof t === 'string' ? plain(t) : '';
  }
  if (!rawChap) return [];

  const novel = providedNovel || (await novelOf(archiveDir, msId).catch(() => null));
  const reach = providedReach || (novel ? await reachOf(archiveDir, novel, { n }).catch(() => null) : null);
  const openNotePaths = (reach?.notes || []).filter((x) => x.open).map((x) => x.path);

  const hits = providedHits || (await closedNow(archiveDir, msId, openNotePaths).catch(() => null));
  // Fail closed: if we cannot check closed words, send no rejected edits at all.
  if (typeof hits !== 'function') return [];

  const [names, heldMatchers] = await Promise.all([
    closedNames(archiveDir).catch(() => null),
    buildHeldNoteMatchers(archiveDir, reach?.notes || [], leftOutSet, rawChap),
  ]);

  const also = novel && reach
    ? [[novel.title, ...reach.chapters.flatMap((c) => (c.open ? [c.title, c.summary || ''] : [])), ...reach.notes.flatMap((x) => (x.open ? [x.path, x.title] : []))].join('\n')]
    : [];

  const out = [];
  const seen = new Set();

  const tryPush = (entry, label) => {
    if (out.length >= max) return;
    if (!entry || typeof entry.words !== 'string' || typeof entry.instead !== 'string') return;
    const at = standsOpen(rawChap, entry);
    if (at < 0) return;
    if (span && (at < span[0] || at + entry.words.length > span[1])) return;

    const w = clip(forAgents(entry.words), 100);
    const ins = clip(forAgents(entry.instead), 100);
    if (!w || !ins) return;
    if (names && withoutNames(names, ins) !== ins) return;
    if (hits(w, also).size > 0 || hits(ins, also).size > 0) return;
    if (touchesHeldNotes(ins, heldMatchers)) return;

    const key = `${w}\0${ins}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      ref: chapterId,
      manuscriptId: msId,
      kind: 'chapter',
      title: `Rejected change (${chapterId})`,
      text: label ? `"${w}" -> "${ins}" (${label})` : `"${w}" -> "${ins}"`,
    });
  };

  // 1. Rejected suggestions from suggestions.json (`state === 'left'`)
  const sugList = await readJsonIfExists(safeResolve(archiveDir, 'manuscripts', msId, 'suggestions.json'), []).catch(() => []);
  if (Array.isArray(sugList)) {
    for (const s of [...sugList].reverse()) {
      if (out.length >= max) break;
      if (s && s.state === 'left' && Number(s.chapter) === n) {
        tryPush(s, '');
      }
    }
  }

  // 2. Stepped-back / left edits from asked/*.json (`state === 'back' | 'left'`), strictly through gateOf().open()!
  if (includeAsked && out.length < max && novel && reach) {
    const askedDir = safeResolve(archiveDir, 'manuscripts', msId, 'asked');
    const files = (await fs.readdir(askedDir).catch(() => []))
      .filter((f) => /^a-\d+\.json$/.test(f))
      .sort()
      .reverse()
      .slice(0, 12);
    if (files.length > 0) {
      const texts = new Map([[chapterId, rawChap]]);
      const list = also[0] || '';
      const known = {};
      const readRec = async (id) => {
        if (!known[id]) {
          known[id] = await readJsonIfExists(safeResolve(askedDir, `${id}.json`), null).catch(() => null);
        }
        return known[id];
      };
      const gate = gateOf(archiveDir, msId, { reach, texts, list, read: readRec });
      for (const f of files) {
        if (out.length >= max) break;
        const rec = await readJsonIfExists(safeResolve(askedDir, f), null).catch(() => null);
        if (!rec || !Array.isArray(rec.changes)) continue;
        const relevant = rec.changes.filter((c) => c && Number(c.n) === n && (c.state === 'back' || c.state === 'left'));
        if (relevant.length === 0) continue;
        const stillOpen = await gate.open(rec).catch(() => false);
        if (!stillOpen) continue;
        for (const c of [...relevant].reverse()) {
          if (out.length >= max) break;
          tryPush(c, c.state === 'back' ? 'taken back by writer' : 'left by writer');
        }
      }
    }
  }

  return out;
}
