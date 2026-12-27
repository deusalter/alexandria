// Lay out a manuscript from an existing outline note in the archive.
// One truth: linked chapters read their plan live from the outline note and never copy prose into plans/*.md;
// editing a linked plan writes back under that exact heading in the note. Drafted chapters are never touched,
// moved, or renamed; closed notes are never offered; Step back persists across restarts and spares written chapters.
import fs from 'node:fs/promises';
import {
  atomicWriteFile,
  atomicWriteJson,
  moveToTrash,
  readJsonIfExists,
  safeResolve,
} from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { wordsIn } from '../../ui/studio/count.js';
import { exclusionsForAgents } from '../memory/privacy.mjs';
import { notesRootDir } from '../notes/index-db.mjs';
import { agentAccess } from '../notes/privacy.mjs';
import { assertNoSymlinkEscape, getNote, saveNote, validateRelPath } from '../notes/store.mjs';
import { everyNote, inFolders, isOldPaper, novelOf } from '../team/novel.mjs';
import {
  assertManuscriptId,
  chapterFileName,
  discoverUnlistedChapters,
  formatChapterId,
  formatChapterKey,
  hashBytes,
  lastNumberIn,
  listDirSafe,
  listDiskChapterNs,
  manuscriptDir,
  manuscriptMetaPath,
  readChapterBytes,
  withManuscriptLock,
} from './paths.mjs';
import { listTrashedChapterNs } from './trash.mjs';

const OUTLINE_FILE = 'outline.json';
const STRUCTURAL_RE = /^(?:(?:chapter|ch\.?|part|act|book|section|scene|prologue|epilogue)\b|[ivxlcdm]+\s*[.:—–-]\s+|\d+\s*[.:)—–-]\s+)/i;
const PREFIX_STRIP_RE = /^(?:(?:chapter|ch\.?|scene|section)\s+(?:\d+|[ivxlcdm]+)\b\s*[:.—–-]?\s*|\d+\s*[.:)—–-]\s+|[ivxlcdm]+\s*[.:—–-]\s+)/i;
const PART_HINT_RE = /^(?:part|act|book)\b/i;
const CHAPTER_HINT_RE = /^(?:chapter|ch\.?|scene|\d+\s*[.:)—–-]\s+)/i;

const outlinePath = (archiveDir, msId) => safeResolve(manuscriptDir(archiveDir, msId), OUTLINE_FILE);

function normalizeTitle(raw) {
  return String(raw || '')
    .replace(PREFIX_STRIP_RE, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function cleanHeadingTitle(raw) {
  const s = String(raw || '').trim();
  const stripped = s.replace(PREFIX_STRIP_RE, '').trim();
  return stripped || s;
}

function headingNumberOf(raw) {
  const m = /^(?:(?:chapter|ch\.?|scene|section)\s+)?(\d+)(?:\s*[.:)—–-]|$)/i.exec(String(raw || '').trim());
  return m ? Number(m[1]) : null;
}

function splitPartHeading(raw) {
  const s = String(raw || '').trim();
  return s || 'Part';
}

/**
 * Single-pass line scanner for Markdown ATX headings.
 * Skips YAML frontmatter and fenced code blocks; records exact character offsets so splicing
 * a single heading's body never reformats or touches any other part of the note.
 */
export function parseOutlineMarkdown(raw) {
  const text = String(raw || '');
  const len = text.length;
  let pos = 0;

  // Skip optional YAML frontmatter at start of file
  if (text.startsWith('---')) {
    const firstNl = text.indexOf('\n');
    if (firstNl !== -1 && /^---[ \t]*\r?$/.test(text.slice(0, firstNl))) {
      let cur = firstNl + 1;
      while (cur < len) {
        const nl = text.indexOf('\n', cur);
        const end = nl === -1 ? len : nl;
        const line = text.slice(cur, end).replace(/\r$/, '');
        cur = nl === -1 ? len : nl + 1;
        if (/^---[ \t]*$/.test(line)) { pos = cur; break; }
      }
    }
  }

  const headings = [];
  const occCount = new Map();
  let fence = null;

  while (pos < len) {
    const nl = text.indexOf('\n', pos);
    const lineEnd = nl === -1 ? len : nl;
    const nextPos = nl === -1 ? len : nl + 1;
    const line = text.slice(pos, lineEnd).replace(/\r$/, '');

    const fm = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
    if (fm) {
      const ch = fm[1][0], n = fm[1].length;
      if (!fence) fence = { ch, n };
      else if (fence.ch === ch && n >= fence.n && /^[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*$/.test(line)) fence = null;
      pos = nextPos;
      continue;
    }

    if (!fence) {
      const hm = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
      if (hm) {
        const level = hm[1].length;
        const rawText = hm[2].trim();
        const key = `${level}:${rawText.toLowerCase()}`;
        const occurrence = occCount.get(key) || 0;
        occCount.set(key, occurrence + 1);
        headings.push({
          level,
          rawText,
          occurrence,
          lineStart: pos,
          bodyStart: nextPos,
          bodyEnd: len,
          sectionEnd: len,
        });
      }
    }
    pos = nextPos;
  }

  // Compute bodyEnd (up to next heading of any level <= this one) and immediate bodyEnd
  for (let i = 0; i < headings.length; i++) {
    const cur = headings[i];
    for (let j = i + 1; j < headings.length; j++) {
      if (headings[j].level <= cur.level) {
        cur.sectionEnd = headings[j].lineStart;
        break;
      }
    }
    cur.bodyEnd = headings[i + 1] ? headings[i + 1].lineStart : len;
  }

  return headings;
}

/** Detect candidate chapter heading levels (up to 3, sorted ascending) and the guessed default level. */
export function detectOutlineLevels(headings) {
  const byLevel = new Map();
  for (const h of headings) {
    if (h.level > 5) continue;
    if (!byLevel.has(h.level)) byLevel.set(h.level, []);
    byLevel.get(h.level).push(h);
  }
  const candidates = [];
  for (const [level, list] of [...byLevel.entries()].sort((a, b) => a[0] - b[0])) {
    if (list.length < 2) continue;
    const structural = list.filter((h) => STRUCTURAL_RE.test(h.rawText)).length;
    const partLike = list.filter((h) => PART_HINT_RE.test(h.rawText)).length;
    const chapterLike = list.filter((h) => CHAPTER_HINT_RE.test(h.rawText)).length;
    candidates.push({ level, count: list.length, structural, partLike, chapterLike });
  }
  // Must have at least one level with >= 3 structural headings (or >= 3 headings under a part-like parent level)
  const partLevels = new Set(candidates.filter((c) => c.partLike >= Math.max(2, Math.ceil(c.count * 0.5))).map((c) => c.level));
  const qualifying = candidates.filter((c) => c.count >= 3 && (c.structural >= 2 || partLevels.has(c.level - 1)));
  if (!qualifying.length) return { isOutline: false, levels: [], defaultLevel: null };

  // Guess default chapter level: prefer chapter-like headings; if a higher level is part-like, prefer the level right below it
  let best = qualifying[0];
  let bestScore = -1;
  for (const c of qualifying) {
    let score = c.chapterLike * 4 + c.structural * 2 + Math.min(c.count, 80) * 0.1;
    if (partLevels.has(c.level - 1)) score += 30;
    if (partLevels.has(c.level)) score -= 25;
    if (score > bestScore) { bestScore = score; best = c; }
  }

  // Keep up to 3 useful levels (ascending by level, always including defaultLevel)
  const sortedByLevel = [...candidates].sort((a, b) => a.level - b.level);
  let shown = sortedByLevel.slice(0, 3);
  if (!shown.some((x) => x.level === best.level)) {
    shown = [...sortedByLevel.filter((x) => x.level === best.level), ...sortedByLevel.filter((x) => x.level !== best.level)].slice(0, 3).sort((a, b) => a.level - b.level);
  }
  return {
    isOutline: true,
    levels: shown.map(({ level, count }) => ({ level, count })),
    defaultLevel: best.level,
  };
}

/** Extract parts and chapters at a specific heading level from parsed headings. */
export function extractOutlineAtLevel(raw, headings, level) {
  const text = String(raw || '');
  const parts = [];
  const chapters = [];
  // Find the nearest parent heading level (< level) that appears before chapters (excluding a single doc-title H1 at top)
  const parentCounts = new Map();
  for (const h of headings) {
    if (h.level < level) parentCounts.set(h.level, (parentCounts.get(h.level) || 0) + 1);
  }
  let partLevel = null;
  for (let l = level - 1; l >= 1; l--) {
    const cnt = parentCounts.get(l) || 0;
    if (cnt >= 2) { partLevel = l; break; }
  }

  let currentPartIndex = null;
  for (const h of headings) {
    if (partLevel !== null && h.level === partLevel) {
      // Skip a lone document title heading that has no chapters before the next same-level heading
      const idx = headings.indexOf(h);
      const nextSame = headings.slice(idx + 1).find((x) => x.level <= partLevel);
      const nextSamePos = nextSame ? nextSame.lineStart : text.length;
      const hasChapterInside = headings.some((x) => x.level === level && x.lineStart > h.lineStart && x.lineStart < nextSamePos);
      if (!hasChapterInside) continue;
      currentPartIndex = parts.length;
      parts.push({ partIndex: currentPartIndex, title: splitPartHeading(h.rawText), heading: h.rawText });
    } else if (h.level === level) {
      const body = text.slice(h.bodyStart, h.sectionEnd).replace(/^\s*\n/, '').trimEnd();
      chapters.push({
        index: chapters.length + 1,
        heading: h.rawText,
        occurrence: h.occurrence,
        level: h.level,
        title: cleanHeadingTitle(h.rawText),
        number: headingNumberOf(h.rawText),
        partIndex: currentPartIndex,
        body,
        words: wordsIn(body),
      });
    }
  }
  return { parts, chapters };
}

/**
 * Shared link resolver used by preview/apply, live overlay reads, and linked plan writes.
 * 1. Exact (level, heading, occurrence) matches first — EXCEPT when a duplicate heading's
 *    total occurrence count in the note changed (which shifts occurrence indices and is ambiguous).
 * 2. Remaining unmatched links resolve by unique non-empty normalized title across remaining
 *    unmatched links and remaining unmatched outline headings (handles renumbered swaps like
 *    "3. Dawn" -> "4. Dawn" even when "1. Dawn" already matched).
 */
function resolveOutlineLinks(linkEntries, outlineChapters) {
  const noteOccCounts = new Map();
  const byExact = new Map();
  for (const oh of outlineChapters) {
    const hk = `${Number(oh.level)}:${String(oh.heading).toLowerCase()}`;
    noteOccCounts.set(hk, (noteOccCounts.get(hk) || 0) + 1);
    byExact.set(`${hk}#${Number(oh.occurrence || 0)}`, oh);
  }
  const linkGroupCounts = new Map();
  for (const [, link] of linkEntries) {
    if (!link?.heading) continue;
    const hk = `${Number(link.level)}:${String(link.heading).toLowerCase()}`;
    linkGroupCounts.set(hk, (linkGroupCounts.get(hk) || 0) + 1);
  }

  const hitByKey = new Map();
  const matchedOutlineKeys = new Set();
  const ambiguousHeadingKeys = new Set();
  const unmatched = [];
  for (const [k, link] of linkEntries) {
    if (!link?.heading) { unmatched.push([k, link, false]); continue; }
    const hk = `${Number(link.level)}:${String(link.heading).toLowerCase()}`;
    const expectedOcc = Math.max(Number(link.occCount || 1), linkGroupCounts.get(hk) || 1);
    const actualOcc = noteOccCounts.get(hk) || 0;
    if (actualOcc !== expectedOcc && (expectedOcc > 1 || actualOcc > 1)) {
      // Duplicate count shifted (added or removed) -> occurrence indices are ambiguous; reserve heading group
      ambiguousHeadingKeys.add(hk);
      unmatched.push([k, link, true]);
      continue;
    }
    const hit = byExact.get(`${hk}#${Number(link.occurrence || 0)}`);
    if (hit) {
      const ck = `${Number(hit.level)}:${hit.heading.toLowerCase()}#${hit.occurrence}`;
      if (!matchedOutlineKeys.has(ck)) {
        matchedOutlineKeys.add(ck);
        hitByKey.set(k, hit);
        continue;
      }
    }
    unmatched.push([k, link, false]);
  }

  const eligible = unmatched.filter(([, link, ambiguous]) => !ambiguous && link?.heading);
  if (eligible.length) {
    const linkNormCounts = new Map();
    for (const [, link] of eligible) {
      const nt = normalizeTitle(link.heading);
      if (nt) linkNormCounts.set(nt, (linkNormCounts.get(nt) || 0) + 1);
    }
    const remOhNormCounts = new Map();
    const remOhByNorm = new Map();
    for (const oh of outlineChapters) {
      const hk = `${Number(oh.level)}:${oh.heading.toLowerCase()}`;
      if (ambiguousHeadingKeys.has(hk)) continue; // never offer a surviving ambiguous duplicate to another link
      const ck = `${hk}#${oh.occurrence}`;
      if (matchedOutlineKeys.has(ck)) continue;
      const nt = normalizeTitle(oh.heading);
      if (!nt) continue;
      remOhNormCounts.set(nt, (remOhNormCounts.get(nt) || 0) + 1);
      remOhByNorm.set(nt, oh);
    }
    for (const [k, link] of eligible) {
      const nt = normalizeTitle(link.heading);
      if (nt && linkNormCounts.get(nt) === 1 && remOhNormCounts.get(nt) === 1) {
        const hit = remOhByNorm.get(nt);
        if (hit) {
          matchedOutlineKeys.add(`${Number(hit.level)}:${hit.heading.toLowerCase()}#${hit.occurrence}`);
          hitByKey.set(k, hit);
        }
      }
    }
  }
  return { hitByKey, matchedOutlineKeys, ambiguousHeadingKeys };
}

/** Splice ONLY one heading's body in the original Markdown, preserving all other text, headings, and line endings verbatim. */
export function replaceHeadingBody(raw, { level, heading, occurrence = 0 }, nextBody) {
  const text = String(raw || '');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const headings = parseOutlineMarkdown(text);
  const lvl = Number(level);
  const targetIdx = headings.findIndex(
    (h) => h.level === lvl && h.rawText.toLowerCase() === String(heading || '').toLowerCase() && h.occurrence === Number(occurrence || 0)
  );
  if (targetIdx < 0) throw httpError(404, `Heading "${heading}" is no longer in the outline note.`);
  const target = headings[targetIdx];
  const clean = String(nextBody || '').replace(/\r\n?/g, '\n').trim();
  const prefix = text.slice(0, target.bodyStart);
  const sep = prefix && !prefix.endsWith('\n') ? eol : '';
  const replacement = clean ? `${eol}${clean.replace(/\n/g, eol)}${eol}${eol}` : `${eol}`;
  const suffix = text.slice(target.sectionEnd);
  const nextText = prefix + sep + replacement + suffix;

  // Verify the replacement preserves every heading outside this section (catches unclosed code fences or same-level headings)
  const afterHeadings = parseOutlineMarkdown(nextText);
  const afterTargetIdx = afterHeadings.findIndex((h) => h.lineStart === target.lineStart && h.level === lvl);
  if (afterTargetIdx < 0 || nextText.slice(afterHeadings[afterTargetIdx].sectionEnd) !== suffix) {
    throw httpError(400, 'An unclosed code fence or same-level heading cannot be saved into an outline section.');
  }
  const outerBefore = headings
    .filter((_, i) => i <= targetIdx || headings[i].lineStart >= target.sectionEnd)
    .map((h) => `${h.level}:${h.rawText.toLowerCase()}`);
  const afterTarget = afterHeadings[afterTargetIdx];
  const outerAfter = afterHeadings
    .filter((_, i) => i <= afterTargetIdx || afterHeadings[i].lineStart >= afterTarget.sectionEnd)
    .map((h) => `${h.level}:${h.rawText.toLowerCase()}`);
  if (outerBefore.length !== outerAfter.length || outerBefore.some((v, i) => v !== outerAfter[i])) {
    throw httpError(400, 'An unclosed code fence or same-level heading cannot be saved into an outline section.');
  }
  return nextText;
}

/** Strict certainty matcher: preserve established links first; require a unique match for any new association. */
function matchOutlineChapters(existingChapters, outlineChapters, existingLinks = null) {
  const usedExisting = new Set();
  const pinnedByOutlineIdx = new Map();
  const existingByN = new Map(existingChapters.map((ch) => [Number(ch.n), ch]));

  // 1. Preserve established links via the exact same safe resolver (never shifts duplicates on deletion)
  if (existingLinks && typeof existingLinks === 'object') {
    const sortedLinks = Object.entries(existingLinks).sort((a, b) => Number(a[0]) - Number(b[0]));
    const { hitByKey } = resolveOutlineLinks(sortedLinks, outlineChapters);
    for (const [k] of sortedLinks) {
      const ch = existingByN.get(Number(k));
      const oh = hitByKey.get(k);
      if (ch && oh && !usedExisting.has(ch.n) && !pinnedByOutlineIdx.has(oh.index)) {
        pinnedByOutlineIdx.set(oh.index, ch);
        usedExisting.add(ch.n);
      }
    }
  }

  // 2. Count normalized titles across remaining existing and outline chapters; only unique non-empty matches qualify
  const exTitleCounts = new Map();
  const exByUniqueTitle = new Map();
  for (const ch of existingChapters) {
    if (usedExisting.has(ch.n)) continue;
    const nt = normalizeTitle(ch.title);
    if (!nt) continue;
    exTitleCounts.set(nt, (exTitleCounts.get(nt) || 0) + 1);
    exByUniqueTitle.set(nt, ch);
  }
  const ohTitleCounts = new Map();
  const ohNumberCounts = new Map();
  for (const oh of outlineChapters) {
    if (pinnedByOutlineIdx.has(oh.index)) continue;
    const nt = normalizeTitle(oh.title);
    if (nt) ohTitleCounts.set(nt, (ohTitleCounts.get(nt) || 0) + 1);
    if (oh.number != null) ohNumberCounts.set(oh.number, (ohNumberCounts.get(oh.number) || 0) + 1);
  }

  return outlineChapters.map((oh) => {
    let matched = pinnedByOutlineIdx.get(oh.index) || null;
    if (!matched) {
      const nt = normalizeTitle(oh.title);
      if (nt && exTitleCounts.get(nt) === 1 && ohTitleCounts.get(nt) === 1) {
        const cand = exByUniqueTitle.get(nt);
        if (cand && !usedExisting.has(cand.n)) matched = cand;
      }
    }
    if (!matched && oh.number != null && ohNumberCounts.get(oh.number) === 1) {
      const byIdx = existingChapters[oh.number - 1];
      if (byIdx && !usedExisting.has(byIdx.n) && !String(byIdx.title || '').trim() && Number(byIdx.words || 0) === 0) {
        matched = byIdx;
      }
    }
    if (matched) usedExisting.add(matched.n);
    return {
      ...oh,
      matchedN: matched ? Number(matched.n) : null,
      matchedDrafted: Boolean(matched && Number(matched.words || 0) > 0),
      isNew: !matched,
    };
  });
}

function quickFrontMatter(raw) {
  let title = '';
  let closed = false;
  if (!raw.startsWith('---')) return { title, closed };
  const firstNl = raw.indexOf('\n');
  if (firstNl === -1 || !/^---[ \t]*\r?$/.test(raw.slice(0, firstNl))) return { title, closed };
  let cur = firstNl + 1;
  while (cur < raw.length) {
    const nl = raw.indexOf('\n', cur);
    const end = nl === -1 ? raw.length : nl;
    const line = raw.slice(cur, end).replace(/\r$/, '');
    cur = nl === -1 ? raw.length : nl + 1;
    if (/^---[ \t]*$/.test(line)) break;
    const tm = /^title:\s*(.+?)\s*$/i.exec(line);
    if (tm) title = tm[1].replace(/^['"]|['"]$/g, '').trim();
    if (/^allowAgents:\s*false\b/i.test(line)) closed = true;
  }
  return { title, closed };
}

async function ensureNoteOpenToOutline(archiveDir, relPath) {
  const norm = validateRelPath(relPath);
  const exclusions = await exclusionsForAgents(archiveDir);
  const access = agentAccess(exclusions);
  if (!access(norm).allowed) throw httpError(403, 'Closed notes cannot be used to lay out chapters.');
  const raw = await readSafeNoteRaw(archiveDir, norm);
  if (raw === null) throw httpError(404, 'Note not found.');
  const fm = quickFrontMatter(raw);
  if (fm.closed) throw httpError(403, 'Closed notes cannot be used to lay out chapters.');
  const fallbackTitle = norm.split('/').pop().replace(/\.md$/i, '');
  return {
    norm,
    note: {
      path: norm,
      title: fm.title || fallbackTitle,
      content: raw,
      rev: hashBytes(Buffer.from(raw, 'utf8')),
      allowAgents: true,
    },
  };
}

async function readSafeNoteRaw(archiveDir, relPath) {
  const root = notesRootDir(archiveDir);
  const full = await assertNoSymlinkEscape(root, relPath).catch(() => null);
  if (!full) return null;
  const st = await fs.lstat(full).catch(() => null);
  if (!st || st.isSymbolicLink() || !st.isFile()) return null;
  return fs.readFile(full, 'utf8').catch(() => null);
}

/** List outline-like, non-closed notes belonging to this manuscript's folders. */
export async function listOutlineNotes(archiveDir, msId) {
  assertManuscriptId(msId);
  const [belongs, allNotes, exclusions] = await Promise.all([
    novelOf(archiveDir, msId),
    everyNote(archiveDir),
    exclusionsForAgents(archiveDir),
  ]);
  const folders = belongs.folders || [];
  if (!folders.length) return { notes: [] };
  const access = agentAccess(exclusions);
  const pool = allNotes.filter(
    (n) => inFolders(n.path, folders) && n.allowAgents !== false && access(n.path).allowed && !isOldPaper(n.path, folders)
  );
  const found = [];
  await Promise.all(
    pool.map(async (n) => {
      const raw = (await readSafeNoteRaw(archiveDir, n.path)) || '';
      if (!raw || raw.length < 15 || quickFrontMatter(raw).closed) return;
      const headings = parseOutlineMarkdown(raw);
      const det = detectOutlineLevels(headings);
      if (!det.isOutline) return;
      const ext = extractOutlineAtLevel(raw, headings, det.defaultLevel);
      found.push({
        path: n.path,
        title: n.title || n.path.split('/').pop().replace(/\.md$/i, ''),
        folder: n.folder || '',
        partsCount: ext.parts.length,
        chapterCount: ext.chapters.length,
        defaultLevel: det.defaultLevel,
        levels: det.levels,
      });
    })
  );
  found.sort((a, b) => b.chapterCount - a.chapterCount || a.title.localeCompare(b.title));
  return { notes: found };
}

/** Discover both declared chapters and unlisted .md draft files on disk so layout never overwrites a real draft. */
async function loadLiveChapters(archiveDir, msId, meta) {
  const msPath = manuscriptDir(archiveDir, msId);
  const dirEntries = await listDirSafe(msPath);
  const mdFiles = dirEntries
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
    .map((d) => d.name)
    .sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }));
  const declared = Array.isArray(meta.chapters) ? meta.chapters : [];
  const usedMdFiles = new Set();
  const live = [];
  for (const ch of declared) {
    if (!ch || typeof ch !== 'object') continue;
    const read = await readChapterBytes(msPath, ch, dirEntries, declared);
    if (read.exists && read.file) usedMdFiles.add(read.file);
    live.push({
      ...ch,
      n: Number(ch.n),
      file: read.file || ch.file || chapterFileName(Number(ch.n), ch.title),
      words: wordsIn(read.text),
    });
  }
  const unlisted = await discoverUnlistedChapters(
    archiveDir,
    msId,
    msPath,
    live,
    usedMdFiles,
    mdFiles,
    typeof meta.nextN === 'number' ? meta.nextN : 1
  );
  for (const u of unlisted) {
    live.push({
      id: u.id || formatChapterId(msId, u.n),
      n: Number(u.n),
      title: u.title,
      file: u.file,
      words: u.words,
    });
  }
  const diskNs = await listDiskChapterNs(msPath, dirEntries);
  const trashedNs = await listTrashedChapterNs(archiveDir, msId);
  const planNs = new Set();
  const plansPath = safeResolve(msPath, 'plans');
  const pStat = await fs.lstat(plansPath).catch(() => null);
  if (pStat && !pStat.isSymbolicLink() && pStat.isDirectory()) {
    for (const e of await listDirSafe(plansPath)) {
      if (e.isSymbolicLink() || !e.isFile()) continue;
      const m = /^(\d+)(?:[-.]|$)/.exec(e.name);
      if (m) planNs.add(Number(m[1]));
    }
  }
  let maxN = Math.max(0, lastNumberIn(meta), ...live.map((c) => Number(c.n) || 0), ...diskNs, ...trashedNs, ...planNs);
  return { chapters: live, maxN };
}

async function trashChapterPlanFiles(archiveDir, msPath, n) {
  const plansPath = safeResolve(msPath, 'plans');
  const pStat = await fs.lstat(plansPath).catch(() => null);
  if (!pStat || pStat.isSymbolicLink() || !pStat.isDirectory()) return;
  const prefix = formatChapterKey(n);
  for (const e of await listDirSafe(plansPath)) {
    if (e.isSymbolicLink() || !e.isFile()) continue;
    if (e.name.startsWith(prefix + '-') || e.name === `${prefix}.md`) {
      await moveToTrash(archiveDir, safeResolve(plansPath, e.name)).catch(() => {});
    }
  }
}

/** Preview what the strip would become at the chosen heading level without modifying anything. */
export async function previewOutline(archiveDir, msId, notePath, requestedLevel = null, { allowLinkedLevel = false } = {}) {
  assertManuscriptId(msId);
  const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId));
  if (!meta) throw httpError(404, `Manuscript "${msId}" not found.`);
  const existingOutline = await readJsonIfExists(outlinePath(archiveDir, msId), null);
  const { norm, note } = await ensureNoteOpenToOutline(archiveDir, notePath);
  const raw = note.content || '';
  const headings = parseOutlineMarkdown(raw);
  const det = detectOutlineLevels(headings);
  let level = null;
  if (allowLinkedLevel && requestedLevel >= 1 && requestedLevel <= 6) {
    // Applying drift MUST stay at the linked level rather than jumping to subheadings (e.g. H3 scenes)
    level = Number(requestedLevel);
  } else if (det.isOutline) {
    level = requestedLevel && det.levels.some((l) => l.level === Number(requestedLevel))
      ? Number(requestedLevel)
      : det.defaultLevel;
  } else {
    throw httpError(400, 'This note does not have enough headings to lay out chapters.');
  }
  const { parts, chapters } = extractOutlineAtLevel(raw, headings, level);
  const { chapters: liveChapters } = await loadLiveChapters(archiveDir, msId, meta);
  const existingLinks = existingOutline?.notePath === norm ? existingOutline.links : null;
  const matched = matchOutlineChapters(liveChapters, chapters, existingLinks);
  return {
    note: { path: norm, title: note.title || norm.split('/').pop().replace(/\.md$/i, ''), rev: note.rev || hashBytes(Buffer.from(raw, 'utf8')) },
    level,
    levels: det.isOutline ? det.levels : [{ level, count: chapters.length }],
    parts,
    chapters: matched,
    newCount: matched.filter((c) => c.isNew).length,
    matchedCount: matched.filter((c) => !c.isNew).length,
  };
}

/** Apply an outline layout (or update from outline drift). Never modifies the note or drafted chapters. */
export async function applyOutline(archiveDir, msId, { notePath, level = null, applyDrift = false } = {}) {
  assertManuscriptId(msId);
  return withManuscriptLock(archiveDir, msId, async () => {
    const msPath = manuscriptDir(archiveDir, msId);
    const metaFile = manuscriptMetaPath(archiveDir, msId);
    const meta = await readJsonIfExists(metaFile);
    if (!meta) throw httpError(404, `Manuscript "${msId}" not found.`);

    const existingOutline = await readJsonIfExists(outlinePath(archiveDir, msId), null);
    const targetPath = notePath || existingOutline?.notePath;
    if (!targetPath) throw httpError(400, 'Outline note path is required.');
    const targetLevel = level != null ? Number(level) : existingOutline?.level ?? null;
    const prev = await previewOutline(archiveDir, msId, targetPath, targetLevel, { allowLinkedLevel: Boolean(applyDrift && existingOutline) });

    // Refuse drift if duplicate headings changed count so ambiguous chapters and their local scenes are never trashed
    if (applyDrift && existingOutline?.links) {
      const linkEntries = Object.entries(existingOutline.links).sort((a, b) => Number(a[0]) - Number(b[0]));
      const { ambiguousHeadingKeys } = resolveOutlineLinks(linkEntries, prev.chapters);
      if (ambiguousHeadingKeys.size > 0) {
        throw httpError(409, 'Duplicate headings changed in the outline note; make them distinct before updating the layout.');
      }
    }

    const { chapters: liveChapters, maxN } = await loadLiveChapters(archiveDir, msId, meta);
    const prevLayout = existingOutline?.layout || null;
    const prevParts = Array.isArray(meta.parts) ? meta.parts.map((p) => ({ ...p })) : [];
    const assignedChapterParts = { ...(prevLayout?.assignedChapterParts || {}) };
    const chapters = liveChapters.map((c) => ({ ...c }));
    const parts = prevParts.map((p) => ({ ...p }));
    const existingByN = new Map(chapters.map((c) => [Number(c.n), c]));

    // Reuse or create parts
    const partNByIndex = new Map();
    const addedParts = [];
    let nextPartN = Math.max(0, ...parts.map((p) => Number(p.n) || 0)) + 1;
    for (const p of prev.parts) {
      const found = parts.find((x) => normalizeTitle(x.title) === normalizeTitle(p.title));
      if (found) {
        partNByIndex.set(p.partIndex, Number(found.n));
      } else {
        const pn = nextPartN++;
        parts.push({ n: pn, title: p.title });
        partNByIndex.set(p.partIndex, pn);
        addedParts.push(pn);
      }
    }

    const outlinePartNs = new Set([...partNByIndex.values()].map(Number));
    const occTotals = new Map();
    for (const oc of prev.chapters) {
      const hk = `${Number(oc.level)}:${String(oc.heading).toLowerCase()}`;
      occTotals.set(hk, (occTotals.get(hk) || 0) + 1);
    }

    let nextChN = Math.max(maxN, Number(existingOutline?.maxAllocatedN || 0)) + 1;
    const addedChapters = [];
    const links = {};
    const orderedMatchedNs = [];

    for (const oc of prev.chapters) {
      const partN = oc.partIndex != null ? (partNByIndex.get(oc.partIndex) ?? null) : null;
      const occCount = occTotals.get(`${Number(oc.level)}:${String(oc.heading).toLowerCase()}`) || 1;
      if (oc.matchedN != null && existingByN.has(oc.matchedN)) {
        const ex = existingByN.get(oc.matchedN);
        const exHasProse = Number(ex.words || 0) > 0;
        // Drafted chapters only get a part if unparted; unwritten linked chapters follow outline part swaps,
        // but a user's manual move to a non-outline part is never overwritten by drift.
        const inOutlinePart = ex.part != null && outlinePartNs.has(Number(ex.part));
        const shouldSetPart = partN != null && (ex.part == null || (!exHasProse && inOutlinePart && Number(ex.part) !== Number(partN)));
        if (shouldSetPart) {
          const prevRecorded = Object.prototype.hasOwnProperty.call(assignedChapterParts, String(ex.n))
            ? assignedChapterParts[String(ex.n)].prev
            : (ex.part ?? null);
          assignedChapterParts[String(ex.n)] = { prev: prevRecorded, set: partN };
          ex.part = partN;
        }
        links[formatChapterKey(ex.n)] = { heading: oc.heading, occurrence: oc.occurrence, level: oc.level, occCount };
        orderedMatchedNs.push(ex.n);
      } else {
        const newN = nextChN++;
        const fileName = chapterFileName(newN, oc.title);
        const targetFile = safeResolve(msPath, fileName);
        try {
          await fs.writeFile(targetFile, '', { encoding: 'utf8', flag: 'wx' });
        } catch (err) {
          if (err?.code === 'EEXIST') {
            throw httpError(409, `Chapter file "${fileName}" already exists on disk.`);
          }
          throw err;
        }
        const entry = { n: newN, title: oc.title, file: fileName, words: 0, ...(partN != null ? { part: partN } : {}) };
        chapters.push(entry);
        existingByN.set(newN, entry);
        addedChapters.push(newN);
        links[formatChapterKey(newN)] = { heading: oc.heading, occurrence: oc.occurrence, level: oc.level, occCount };
        orderedMatchedNs.push(newN);
      }
    }

    // If applying drift: trash ONLY layout-created chapters whose heading vanished AND are still empty (never pre-existing chapters!)
    const removedChapters = [];
    const layoutOwnedSet = new Set([...(prevLayout?.addedChapters || []), ...addedChapters].map(Number));
    if (applyDrift && existingOutline?.links) {
      const stillLinked = new Set(Object.keys(links));
      for (const key of Object.keys(existingOutline.links)) {
        if (stillLinked.has(key)) continue;
        const n = Number(key);
        if (!layoutOwnedSet.has(n)) continue; // never trash a chapter that pre-dated layout
        const ch = existingByN.get(n);
        if (!ch || Number(ch.words || 0) > 0) continue;
        const full = ch.file ? safeResolve(msPath, ch.file) : null;
        const diskText = full ? await fs.readFile(full, 'utf8').catch(() => '') : '';
        if (diskText.trim().length > 0) continue; // written chapter is NEVER touched
        if (full) await moveToTrash(archiveDir, full).catch(() => {});
        await trashChapterPlanFiles(archiveDir, msPath, n);
        const idx = chapters.findIndex((c) => Number(c.n) === n);
        if (idx >= 0) chapters.splice(idx, 1);
        removedChapters.push(n);
      }
    }

    // Align reading order of unwritten linked chapters to the outline while keeping every written chapter fixed in place
    const preExistingOrderBefore = liveChapters.map((c) => Number(c.n));
    const unwrittenLinkedSet = new Set();
    for (const ch of chapters) {
      const n = Number(ch.n);
      if (orderedMatchedNs.includes(n) && Number(ch.words || 0) === 0) {
        const full = ch.file ? safeResolve(msPath, ch.file) : null;
        const diskText = full ? await fs.readFile(full, 'utf8').catch(() => '') : '';
        if (diskText.trim().length === 0) unwrittenLinkedSet.add(n);
      }
    }
    if (unwrittenLinkedSet.size > 1) {
      const orderedUnwritten = orderedMatchedNs
        .filter((n) => unwrittenLinkedSet.has(n))
        .map((n) => chapters.find((c) => Number(c.n) === n))
        .filter(Boolean);
      let cursor = 0;
      for (let i = 0; i < chapters.length; i++) {
        if (unwrittenLinkedSet.has(Number(chapters[i].n))) {
          chapters[i] = orderedUnwritten[cursor++];
        }
      }
    }

    // Track relative order change ONLY when layout actually reordered pre-existing chapters (so Step back never undoes later manual moves)
    const preExistingSet = new Set(preExistingOrderBefore);
    const preExistingOrderAfter = chapters.map((c) => Number(c.n)).filter((n) => preExistingSet.has(n));
    let nextReorderedOrder = prevLayout?.reorderedOrder || null;
    if (preExistingOrderBefore.join(',') !== preExistingOrderAfter.join(',')) {
      const origPrev = nextReorderedOrder ? nextReorderedOrder.prev : preExistingOrderBefore;
      nextReorderedOrder = { prev: origPrev, set: preExistingOrderAfter };
    }

    meta.chapters = chapters;
    meta.nextN = Math.max(Number(meta.nextN || 1), nextChN);
    if (parts.length) meta.parts = parts;
    await atomicWriteJson(metaFile, meta);

    const nextLayout = prevLayout
      ? {
          ...prevLayout,
          addedChapters: [...new Set([...(prevLayout.addedChapters || []), ...addedChapters])].filter((n) => !removedChapters.includes(n)),
          addedParts: [...new Set([...(prevLayout.addedParts || []), ...addedParts])],
          assignedChapterParts,
          ...(nextReorderedOrder ? { reorderedOrder: nextReorderedOrder } : {}),
        }
      : {
          appliedAt: new Date().toISOString(),
          addedChapters,
          addedParts,
          prevParts,
          assignedChapterParts,
          ...(nextReorderedOrder ? { reorderedOrder: nextReorderedOrder } : {}),
        };

    const outlineDoc = {
      notePath: prev.note.path,
      level: prev.level,
      noteRev: prev.note.rev,
      maxAllocatedN: Math.max(Number(existingOutline?.maxAllocatedN || 0), nextChN - 1),
      links,
      layout: nextLayout,
    };
    await atomicWriteJson(outlinePath(archiveDir, msId), outlineDoc);
    return { manuscript: meta, outline: outlineDoc, addedCount: addedChapters.length, matchedCount: prev.matchedCount, removedCount: removedChapters.length };
  });
}

/** One Step back (also works after restart): removes still-empty laid-out chapters, leaves written chapters and later work alone. */
export async function undoOutline(archiveDir, msId) {
  assertManuscriptId(msId);
  return withManuscriptLock(archiveDir, msId, async () => {
    const msPath = manuscriptDir(archiveDir, msId);
    const metaFile = manuscriptMetaPath(archiveDir, msId);
    const outFile = outlinePath(archiveDir, msId);
    const meta = await readJsonIfExists(metaFile);
    if (!meta) throw httpError(404, `Manuscript "${msId}" not found.`);
    const outlineDoc = await readJsonIfExists(outFile, null);
    if (!outlineDoc?.layout) throw httpError(404, 'No outline layout to step back.');

    const addedSet = new Set((outlineDoc.layout.addedChapters || []).map(Number));
    const addedPartsSet = new Set((outlineDoc.layout.addedParts || []).map(Number));
    const assignedParts = outlineDoc.layout.assignedChapterParts || {};
    const keptChapters = [];
    const keptWritten = [];
    let removedCount = 0;

    for (const ch of meta.chapters || []) {
      const n = Number(ch.n);
      if (!addedSet.has(n)) {
        // Restore prior part ONLY while the layout's own assignment is still in place (never undo a user's later part move)
        const rec = assignedParts[String(n)];
        if (rec && Number(ch.part) === Number(rec.set)) {
          const nextCh = { ...ch };
          if (rec.prev == null) delete nextCh.part;
          else nextCh.part = rec.prev;
          keptChapters.push(nextCh);
        } else {
          keptChapters.push({ ...ch });
        }
        continue;
      }
      // Check live text on disk: once anything is written in a laid-out chapter, Step back leaves it alone
      const full = ch.file ? safeResolve(msPath, ch.file) : null;
      const diskText = full ? await fs.readFile(full, 'utf8').catch(() => '') : '';
      if (Number(ch.words || 0) > 0 || wordsIn(diskText) > 0 || diskText.trim().length > 0) {
        keptWritten.push(n);
        keptChapters.push(ch);
      } else {
        if (full) await moveToTrash(archiveDir, full).catch(() => {});
        await trashChapterPlanFiles(archiveDir, msPath, n);
        removedCount++;
      }
    }

    // Reverse a layout-performed reorder ONLY if that exact reorder is still in effect (never undo a user's later manual move)
    const reord = outlineDoc.layout.reorderedOrder;
    if (reord && Array.isArray(reord.prev) && Array.isArray(reord.set) && reord.prev.length) {
      const origRank = new Map(reord.prev.map((num, idx) => [Number(num), idx]));
      const origSlots = [];
      const origItems = [];
      for (let i = 0; i < keptChapters.length; i++) {
        if (origRank.has(Number(keptChapters[i].n))) {
          origSlots.push(i);
          origItems.push(keptChapters[i]);
        }
      }
      const curRel = origItems.map((c) => Number(c.n));
      const expectedSet = reord.set.map(Number).filter((n) => curRel.includes(n));
      if (curRel.length === expectedSet.length && curRel.every((n, i) => n === expectedSet[i])) {
        origItems.sort((a, b) => origRank.get(Number(a.n)) - origRank.get(Number(b.n)));
        origSlots.forEach((slot, idx) => { keptChapters[slot] = origItems[idx]; });
      }
    }

    const usedPartNs = new Set(keptChapters.map((c) => c.part).filter((p) => p != null).map(Number));
    // Keep every pre-existing or later-created part; only remove layout-added parts that have no surviving chapters
    const survivingParts = (meta.parts || []).filter(
      (p) => !addedPartsSet.has(Number(p.n)) || usedPartNs.has(Number(p.n))
    );
    meta.chapters = keptChapters;
    if (survivingParts.length) meta.parts = survivingParts;
    else delete meta.parts;
    await atomicWriteJson(metaFile, meta);
    await fs.rm(outFile, { force: true });

    return { manuscript: meta, removedCount, keptWrittenCount: keptWritten.length };
  });
}

/** Read live plan bodies and drift info from the linked outline note (never copied). */
export async function readOutlineOverlay(archiveDir, msId) {
  const outlineDoc = await readJsonIfExists(outlinePath(archiveDir, msId), null);
  if (!outlineDoc?.notePath) return null;
  const noteTitle = outlineDoc.notePath.split('/').pop().replace(/\.md$/i, '');
  const exclusions = await exclusionsForAgents(archiveDir);
  if (!agentAccess(exclusions)(outlineDoc.notePath).allowed) {
    return {
      notePath: outlineDoc.notePath,
      noteTitle,
      level: outlineDoc.level,
      closed: true,
      canStepBack: Boolean(outlineDoc.layout),
      liveByN: new Map(),
      drift: { added: 0, removed: 0, moved: 0, changed: false },
    };
  }
  const raw = await readSafeNoteRaw(archiveDir, outlineDoc.notePath);
  if (raw !== null && quickFrontMatter(raw).closed) {
    return {
      notePath: outlineDoc.notePath,
      noteTitle,
      level: outlineDoc.level,
      closed: true,
      canStepBack: Boolean(outlineDoc.layout),
      liveByN: new Map(),
      drift: { added: 0, removed: 0, moved: 0, changed: false },
    };
  }
  if (raw === null) {
    return {
      notePath: outlineDoc.notePath,
      noteTitle,
      level: outlineDoc.level,
      missing: true,
      canStepBack: Boolean(outlineDoc.layout),
      liveByN: new Map(),
      drift: { added: 0, removed: 0, moved: 0, changed: false },
    };
  }
  const noteRev = hashBytes(Buffer.from(raw, 'utf8'));
  const headings = parseOutlineMarkdown(raw);
  const ext = extractOutlineAtLevel(raw, headings, outlineDoc.level);
  const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId), null);
  const metaChByN = new Map((meta?.chapters || []).map((c, idx) => [Number(c.n), { idx, words: Number(c.words || 0) }]));
  const liveByN = new Map();
  const unwrittenOrder = [];
  let removed = 0;

  // Iterate links in true manuscript reading order (never raw JS Object.entries key order where "10" precedes "01")
  const linkEntries = Object.entries(outlineDoc.links || {}).sort((a, b) => {
    const na = Number(a[0]);
    const nb = Number(b[0]);
    const oa = metaChByN.has(na) ? metaChByN.get(na).idx : Number.MAX_SAFE_INTEGER;
    const ob = metaChByN.has(nb) ? metaChByN.get(nb).idx : Number.MAX_SAFE_INTEGER;
    return oa - ob || na - nb;
  });

  const { hitByKey, matchedOutlineKeys } = resolveOutlineLinks(linkEntries, ext.chapters);

  for (const [k] of linkEntries) {
    const n = Number(k);
    const hit = hitByKey.get(k);
    if (hit) {
      if ((metaChByN.get(n)?.words || 0) === 0) unwrittenOrder.push(hit.index);
      liveByN.set(n, {
        plan: hit.body,
        heading: hit.heading,
        occurrence: hit.occurrence,
        level: hit.level,
        notePath: outlineDoc.notePath,
        noteRev,
      });
    } else {
      removed++;
    }
  }
  const added = ext.chapters.filter((c) => !matchedOutlineKeys.has(`${Number(c.level)}:${c.heading.toLowerCase()}#${c.occurrence}`)).length;
  let moved = 0;
  for (let i = 1; i < unwrittenOrder.length; i++) {
    if (unwrittenOrder[i] < unwrittenOrder[i - 1]) moved++;
  }

  return {
    notePath: outlineDoc.notePath,
    noteTitle,
    level: outlineDoc.level,
    noteRev,
    canStepBack: Boolean(outlineDoc.layout),
    liveByN,
    drift: { added, removed, moved, changed: added > 0 || removed > 0 || moved > 0 },
  };
}

/** Remap or prune outline.json links and layout metadata when chapters are renumbered or removed. */
export async function remapOutlineLinks(archiveDir, msId, oldToNew, removedNs = []) {
  const hasMap = oldToNew && oldToNew.size > 0;
  const removedSet = new Set((removedNs || []).map(Number).filter((n) => Number.isInteger(n) && n >= 1));
  if (!hasMap && !removedSet.size) return;
  const outFile = outlinePath(archiveDir, msId);
  const doc = await readJsonIfExists(outFile, null);
  if (!doc?.links) return;
  const nextLinks = {};
  let changed = false;
  for (const [k, v] of Object.entries(doc.links)) {
    const oldN = Number(k);
    if (removedSet.has(oldN)) {
      changed = true;
      continue;
    }
    if (hasMap) {
      const mapped = oldToNew.get(oldN);
      if (!mapped) {
        changed = true;
        continue;
      }
      nextLinks[formatChapterKey(mapped.newN)] = v;
      if (mapped.newN !== oldN) changed = true;
    } else {
      nextLinks[k] = v;
    }
  }
  const remapNumList = (list) => {
    const out = [];
    for (const rawN of list) {
      const n = Number(rawN);
      if (removedSet.has(n)) { changed = true; continue; }
      if (hasMap) {
        const mapped = oldToNew.get(n);
        if (!mapped) { changed = true; continue; }
        if (mapped.newN !== n) changed = true;
        out.push(mapped.newN);
      } else {
        out.push(n);
      }
    }
    return out;
  };
  if (doc.layout?.addedChapters) doc.layout.addedChapters = remapNumList(doc.layout.addedChapters);
  if (doc.layout?.reorderedOrder) {
    doc.layout.reorderedOrder = {
      prev: remapNumList(doc.layout.reorderedOrder.prev || []),
      set: remapNumList(doc.layout.reorderedOrder.set || []),
    };
  }
  if (doc.layout?.assignedChapterParts) {
    const nextParts = {};
    for (const [k, v] of Object.entries(doc.layout.assignedChapterParts)) {
      const n = Number(k);
      if (removedSet.has(n)) { changed = true; continue; }
      if (hasMap) {
        const mapped = oldToNew.get(n);
        if (!mapped) { changed = true; continue; }
        if (mapped.newN !== n) changed = true;
        nextParts[String(mapped.newN)] = v;
      } else {
        nextParts[k] = v;
      }
    }
    doc.layout.assignedChapterParts = nextParts;
  }
  if (changed) {
    doc.links = nextLinks;
    await atomicWriteJson(outFile, doc);
  }
}

/** Write an edited linked chapter's plan directly back under its heading in the outline note. */
export async function writeLinkedOutlinePlan(archiveDir, msId, n, nextPlanText, { expectedNoteRev = null } = {}) {
  const outFile = outlinePath(archiveDir, msId);
  const outlineDoc = await readJsonIfExists(outFile, null);
  const key = formatChapterKey(n);
  const link = outlineDoc?.links?.[key];
  if (!link || !outlineDoc?.notePath) return null;
  await ensureNoteOpenToOutline(archiveDir, outlineDoc.notePath);
  const note = await getNote(archiveDir, outlineDoc.notePath, { partial: true });
  const raw = note.content || '';
  if (expectedNoteRev && hashBytes(Buffer.from(raw, 'utf8')) !== expectedNoteRev) {
    const err = httpError(409, 'This chapter plan changed elsewhere.');
    err.conflict = true;
    throw err;
  }
  // Resolve via the exact same safe resolver as GET /plans (handles renumbered unique titles & rejects shifted duplicates)
  const headings = parseOutlineMarkdown(raw);
  const ext = extractOutlineAtLevel(raw, headings, outlineDoc.level);
  const linkEntries = Object.entries(outlineDoc.links || {}).sort((a, b) => Number(a[0]) - Number(b[0]));
  const { hitByKey } = resolveOutlineLinks(linkEntries, ext.chapters);
  const resolved = hitByKey.get(key);
  if (!resolved) throw httpError(404, `Heading "${link.heading}" is no longer uniquely resolved in the outline note.`);
  const updated = replaceHeadingBody(raw, { level: resolved.level, heading: resolved.heading, occurrence: resolved.occurrence }, nextPlanText);
  const saved = await saveNote(archiveDir, outlineDoc.notePath, updated, { expectedRev: note.rev });
  outlineDoc.noteRev = saved.rev || outlineDoc.noteRev;
  await atomicWriteJson(outFile, outlineDoc);
  return { notePath: outlineDoc.notePath, noteRev: saved.rev, heading: resolved.heading };
}
