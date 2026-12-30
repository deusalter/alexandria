// Safe filtering for previously rejected edits (suggestions.json `left` and asked/*.json `back`/`left`).
// Never sends the agent's replacement (`instead`) or its reason (`why`).
// Sends only the writer's own words that the suggestion was about, and only while those words still
// stand open in the live chapter (not commented out, not closed, and not left out for this book).
import fs from 'node:fs/promises';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { formatChapterId, formatChapterKey } from '../manuscripts/paths.mjs';
import { plain } from './hand.mjs';
import { closedNow } from './last-look.mjs';
import { novelOf, reachOf } from './novel.mjs';
import { forAgents, gateOf, standsOpen } from './since.mjs';

const clip = (s, max) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
};

async function readLeftOutSet(archiveDir, msId, providedSet = null) {
  if (providedSet instanceof Set) return providedSet;
  const raw = await readJsonIfExists(safeResolve(archiveDir, 'manuscripts', msId, 'knows-left-out.json'), null).catch(() => null);
  const items = Array.isArray(raw?.leftOut) ? raw.leftOut : [];
  return new Set(items.map((x) => (typeof x?.ref === 'string' ? x.ref.trim() : '')).filter(Boolean));
}

/**
 * Return safe rejected-edit notices for one chapter, naming only the writer's own open words
 * (never `instead` or `why`).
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
  // Fail closed: if we cannot verify closed words, send nothing.
  if (typeof hits !== 'function') return [];

  const also = novel && reach
    ? [[novel.title, ...reach.chapters.flatMap((c) => (c.open ? [c.title, c.summary || ''] : [])), ...reach.notes.flatMap((x) => (x.open ? [x.path, x.title] : []))].join('\n')]
    : [];

  const out = [];
  const seen = new Set();

  const tryPush = (entry, label) => {
    if (out.length >= max) return;
    if (!entry || typeof entry.words !== 'string') return;
    const at = standsOpen(rawChap, entry);
    if (at < 0) return;
    if (span && (at < span[0] || at + entry.words.length > span[1])) return;

    const w = clip(forAgents(entry.words), 120);
    if (!w) return;
    if (hits(w, also).size > 0) return;

    if (seen.has(w)) return;
    seen.add(w);
    out.push({
      ref: chapterId,
      manuscriptId: msId,
      kind: 'chapter',
      title: `Rejected change (${chapterId})`,
      text: label
        ? `A rewrite of "${w}" was turned down (${label}).`
        : `A rewrite of "${w}" was turned down.`,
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

  // 2. Stepped-back / left edits from asked/*.json (`state === 'back' | 'left'`), gated by `gateOf().open()`.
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
