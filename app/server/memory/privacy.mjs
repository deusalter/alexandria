import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  readJsonIfExists,
  todayIso,
  nowIsoMs,
} from '../fs-atomic.mjs';
import { withArchiveLock } from './lock.mjs';
import { rulesChanged } from './rules-changed.mjs';
import { anchorPlaces, bookWords, notePlace, passageBlocks } from '../passage-blocks.mjs';
import { idBeside } from '../note-ids.mjs';
import { markUids } from '../sync/merge.mjs';
import { isSyncTempFile, parseConflictFilename } from '../sync/names.mjs';
import { excerptsOf, foldQuote, isLongEnoughToQuote, locateQuote } from '../agents/quotes.mjs';
import { entryTitle, parseFrontMatter } from '../front-matter.mjs';
import { STOP_WORDS } from '../connections/text-utils.mjs';
import { given } from '../../ui/desk/withheld.js';
import { openFile } from './as-given.mjs';
import { copyOfNote, idsOfEntries, naturalSort, originalsOfNote } from '../sync/pages.mjs';
import { commitRulesDiff, readRules, withRules, writeRulesFile } from '../sync/rules.mjs';
import { SETTINGS_ARRIVING_MESSAGE, settingsPending, writeArchiveSettingsMark } from '../sync/archive-meta.mjs';
import { heldExternalPaths, releaseArrivedFiles, releaseArrivedFolders } from '../sync/folder-arrival.mjs';
import { settleRetiredForClosedRefs } from '../sync/identical-hold.mjs';
import { filesFor, filesOfRule, heldByOthers, idsTaken, learnFiles, ruleOfTwin, rulesOfOthers, withIdOfFile } from './entry-rules.mjs';
import { formerRefs, learnNoteRules, notesNow, takeRecentNotesWalk, waitForNoteRules } from '../notes/moved-outside.mjs';
import { agentAccess, ensureSharedNotesClosedOnce, isFiledRefPresent, withoutHidden } from '../notes/privacy.mjs';
import { numberedNow } from '../manuscripts/chapter-numbers.mjs';
import { byName, isOfTwo, looseRef, onDisk, openedName, renameFirst, sameName, wholeRef, withoutPlace } from '../notes/same-name.mjs';
import { chaptersOfTwo, isChapterRef, isOpenedAs } from '../manuscripts/shared-numbers.mjs';
import { findRenamed, readPrints, rememberPrints, withDoubted, withRenamed } from './entry-prints.mjs';

const EXCLUSIONS_REL = ['privacy', 'exclusions.json'];
const OUTBOUND_REL = ['privacy', 'outbound.jsonl'];
const OUTBOUND_COUNTER_REL = ['privacy', '.counters.json'];
const VALID_SCOPES = new Set(['all:memory', 'all:manuscripts', 'all:notes', 'all:linked-notes', 'all:agent-memory']);
const MAX_EXCERPT_CHARS = 320;

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function normalizeRef(raw) {
  if (typeof raw !== 'string') return '';
  let s = wholeRef(raw);
  if (s.startsWith('note:') || s.startsWith('note-folder:')) {
    const colon = s.indexOf(':');
    const prefix = s.slice(0, colon + 1);
    let rel = s.slice(colon + 1).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (prefix === 'note-folder:' && (!rel || rel === '.')) rel = '.';
    s = prefix + rel;
  }
  return s;
}

/** No step up in a path. Dots within a name are part of it: "And then....md". */
const plainRef = (ref) => !/[\0\\]/.test(ref) && !ref.split(/[/:]/).includes('..');

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

export function inferKindFromRef(ref) {
  if (VALID_SCOPES.has(ref)) return 'scope';
  if (ref.startsWith('note:')) return 'linked-note';
  if (ref.startsWith('note-folder:')) return 'note-folder';
  if (ref.startsWith('w-')) return 'work';
  if (ref.startsWith('t-')) return ref.includes(':') ? 'block' : 'text';
  if (ref.startsWith('ms-')) return ref.includes('/') ? 'chapter' : 'manuscript';
  if (ref.startsWith('h-')) return 'memory';
  if (ref.startsWith('a-')) return 'note';
  if (/^(cl|cx|ag)-[uihr]-\d+$/i.test(ref)) return 'agent-memory';
  return 'item';
}

/**
 * Resolve canonical anchor ref from an anchor object, never letting a bare block number
 * override or lose `anchor.textId`.
 */
export function resolveAnchorRef(anchor) {
  if (!anchor || typeof anchor !== 'object') return '';
  if (typeof anchor.ref === 'string' && anchor.ref.trim()) {
    return normalizeRef(anchor.ref);
  }
  const textId = typeof anchor.textId === 'string' ? anchor.textId.trim() : '';
  const block = anchor.block !== undefined && anchor.block !== null ? String(anchor.block).trim() : '';
  if (textId) {
    if (block) {
      if (block.startsWith(`${textId}:`) || block.startsWith(`${textId}#`)) return block;
      return `${textId}:${block}`;
    }
    return textId;
  }
  if (block) return block;
  if (typeof anchor.workId === 'string' && anchor.workId.trim()) return anchor.workId.trim();
  if (typeof anchor.manuscriptId === 'string' && anchor.manuscriptId.trim()) return anchor.manuscriptId.trim();
  return '';
}

/**
 * Scan the archive on disk to build exact textId -> workId and annotationId -> { workId, textId } maps,
 * covering preface texts (`t-<slug>-pre-1`), suffixed duplicate IDs (`t-<slug>-3-2`), and custom IDs.
 */
// Pass a block for a single earlier question or a work id for all the questions in a book.
export async function loadArchiveExclusionMap(archiveDir, first = null) {
  const anchorText = first?.split(':')[0];
  const anchorBlocks = first ? [] : undefined, anchorFootnotes = first ? new Map() : undefined;
  const textToWork = new Map();
  const annotationToWork = new Map();
  const footnoteToBlock = new Map();
  const knownWorks = new Set();

  const booksDir = safeResolve(archiveDir, 'books');
  const bookDirs = await fs.readdir(booksDir, { withFileTypes: true }).catch(() => []);
  for (const dirent of bookDirs) {
    if (!dirent.isDirectory()) continue;
    const dirName = dirent.name;
    const bookDir = safeResolve(booksDir, dirName);
    const meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null).catch(() => null);
    const workId = (meta && typeof meta.id === 'string' && meta.id.trim()) ? meta.id.trim() : dirName;
    knownWorks.add(workId);

    if (meta) {
      for (const list of [meta.textIds, meta.anchorTexts]) {
        if (Array.isArray(list)) {
          for (const tid of list) {
            if (typeof tid === 'string' && tid.trim()) textToWork.set(tid.trim(), workId);
          }
        }
      }
      if (Array.isArray(meta.passages)) {
        for (const p of meta.passages) {
          if (p && typeof p.id === 'string' && p.id.trim()) textToWork.set(p.id.trim(), workId);
        }
      }
    }

    const textDir = safeResolve(bookDir, 'text');
    const textFiles = await fs.readdir(textDir).catch(() => []);
    let following = first === workId;
    for (const f of anchorText ? textFiles.sort(naturalSort) : textFiles) {
      if (!f.endsWith('.json')) continue;
      if (isSyncTempFile(f) || parseConflictFilename(f, textFiles, { allowAmbiguous: true }) !== null) continue;
      const doc = await readJsonIfExists(safeResolve(textDir, f), null).catch(() => null);
      if (doc && typeof doc.id === 'string' && doc.id.trim()) {
        textToWork.set(doc.id.trim(), workId);
        if (doc.id === anchorText) following = true;
        if (following && Array.isArray(doc.blocks)) for (const b of doc.blocks) anchorBlocks.push(b);
        if (Array.isArray(doc.footnotes)) {
          for (const fn of doc.footnotes) {
            if (fn && typeof fn.id === 'string' && fn.id.trim() && typeof fn.block === 'string' && fn.block.trim()) {
              footnoteToBlock.set(fn.id.trim(), fn.block.trim());
              if (following) anchorFootnotes.set(fn.id, { id: fn.id, text: Array.isArray(fn.paragraphs) ? fn.paragraphs.join('\n\n') : fn.text });
            }
          }
        }
      }
    }
  }

  const notesDir = safeResolve(archiveDir, 'notes');
  const noteFiles = await fs.readdir(notesDir).catch(() => []);
  for (const f of noteFiles) {
    if (!f.endsWith('.jsonl')) continue;
    if (isSyncTempFile(f) || parseConflictFilename(f, noteFiles, { allowAmbiguous: true }) !== null) continue;
    const fileWorkId = path.basename(f, '.jsonl');
    const raw = await fs.readFile(safeResolve(notesDir, f), 'utf8').catch(() => '');
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj.id === 'string') {
          annotationToWork.set(obj.id, {
            workId: obj.workId || fileWorkId,
            textId: obj.textId || null,
            target: obj.target || obj.block || null,
            ...notePlace(obj),
          });
        }
      } catch {}
    }
  }

  const trashedAnnotationToWork = await loadTrashedAnnotations(archiveDir, annotationToWork);

  const rules = await getExclusions(archiveDir).catch(() => ({ items: [], allow: [] }));
  const entries = await entriesForRules(archiveDir, rules);
  const chapters = await chaptersForRules(archiveDir, rules);
  const former = await formerRefs(archiveDir);
  return { textToWork, annotationToWork, trashedAnnotationToWork, footnoteToBlock, knownWorks, entries, chapters, former, anchorBlocks, anchorFootnotes };
}

/** Load removed margin notes from `.trash/*.jsonl` for annotations not present in `liveAnnotations`. */
export async function loadTrashedAnnotations(archiveDir, liveAnnotations = null) {
  const out = new Map();
  const trashDir = safeResolve(archiveDir, '.trash');
  const trashFiles = (await fs.readdir(trashDir).catch(() => []))
    .filter((f) => f.endsWith('.jsonl'))
    .sort()
    .reverse();
  for (const f of trashFiles) {
    if (isSyncTempFile(f)) continue;
    const workMatch = /-notes__([^_][^.]*?)(?:__a-|\.jsonl$)/i.exec(f);
    const fallbackWorkId = workMatch ? workMatch[1] : null;
    const raw = await fs.readFile(safeResolve(trashDir, f), 'utf8').catch(() => '');
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (
          obj &&
          typeof obj.id === 'string' &&
          obj.id.startsWith('a-') &&
          (obj.target || obj.block || obj.textId || obj.workId) &&
          !liveAnnotations?.has(obj.id) &&
          !out.has(obj.id)
        ) {
          out.set(obj.id, {
            workId: obj.workId || fallbackWorkId || null,
            textId: obj.textId || null,
            target: obj.target || obj.block || null,
            ...notePlace(obj),
          });
        }
      } catch {}
    }
  }
  return out;
}

/** Which chapters shared a number, for the `chapters` of a map given to `matchExclusion`; null when no rule is about a chapter. */
export const chaptersForRules = async (archiveDir, rules) => ([...rules.items, ...rules.allow].some((x) => isChapterRef(x.ref)) ? chaptersOfTwo(archiveDir) : null);

/**
 * For a map made from the index, which does not say where a footnote stands: [footnote, its paragraph] for each one in the
 * chapters of which you closed a part. `chapters` gives chapters with their footnotes, by their ids.
 */
export async function footnotesBesideRules(rules, chapters) {
  const ids = [...new Set(rules.items
    .filter((x) => !/^(?:note|note-folder|all):|^ms-/.test(x.ref))
    .map((x) => /^([^:#]+)[:#]/.exec(x.ref)?.[1])
    .filter(Boolean))];
  const texts = ids.length ? await chapters(ids) : [];
  return texts.flatMap((t) => (t.footnotes || []).filter((f) => f?.id && f.block).map((f) => [f.id, f.block]));
}

/**
 * What the entries say about their ids, for the `entries` of a map given to `matchExclusion`; null when no rule is
 * about an entry. Which file has which id can change at any moment, so it is never kept for the next question.
 */
export async function entriesForRules(archiveDir, rules) {
  return [...rules.items, ...rules.allow].some((x) => x.ref.startsWith('h-'))
    ? idsOfEntries(safeResolve(archiveDir, 'memory', 'yours'))
    : null;
}

/**
 * For an entry the index knows by its file `rel` and an `id`: the id it has now, and the rule that keeps it from
 * agents, if one does. The index follows the files a moment later, so a rule about either id counts. A file that is
 * gone, or is a copy of another by now, is known to no rule, so nobody is told of it: its id is null.
 */
export function entriesAsked(exclusions, archiveMap) {
  const given = archiveMap?.entries?.given;
  const idOf = new Map([...(given || [])].map(([id, { file }]) => [`memory/yours/${file}`, id]));
  const rule = (id) => matchExclusion(exclusions, id, { kind: 'memory' }, archiveMap);
  return (rel, id) => {
    const now = idOf.get(rel) || (given && rel.startsWith('memory/yours/') ? null : id);
    return { id: now, hit: now && (rule(now) || (now !== id && rule(id)) || null) };
  };
}

/**
 * Derive candidate work IDs from a text ID string, handling:
 *   t-<slug>-<n>         -> w-<slug>
 *   t-<slug>-pre-<n>     -> w-<slug>
 *   t-<slug>-<n>-<dup>   -> w-<slug>
 * plus exact archive lookup and excluded-work prefix matching.
 */
function deriveWorkIdsFromTextId(textId, archiveMap, excludedWorkIds) {
  // Exact archive ownership always wins — never also guess or prefix-match another book.
  if (archiveMap && archiveMap.textToWork && archiveMap.textToWork.has(textId)) {
    return [archiveMap.textToWork.get(textId)];
  }

  const found = [];
  const push = (w) => {
    if (w && !found.includes(w)) found.push(w);
  };

  if (textId.startsWith('t-')) {
    const body = textId.slice(2);
    // Strip trailing -pre-<n> or -pre-<n>-<n>
    const preMatch = /^(.+)-pre-\d+(?:-\d+)*$/.exec(body);
    if (preMatch) push(`w-${preMatch[1]}`);
    // Strip trailing -<n>-<n> (suffixed duplicate ids from epub.mjs)
    const dupMatch = /^(.+?)-\d+(?:-\d+)+$/.exec(body);
    if (dupMatch) push(`w-${dupMatch[1]}`);
    // Strip single trailing -<n>
    const numMatch = /^(.+)-\d+$/.exec(body);
    if (numMatch) push(`w-${numMatch[1]}`);

    // Fallback prefix match against excluded `w-<slug>` ONLY when the remainder is a chapter/preface suffix
    // (never match `w-emma` against `t-emma-lazarus-1`).
    if (excludedWorkIds && excludedWorkIds.length > 0) {
      for (const wid of excludedWorkIds) {
        if (!wid.startsWith('w-')) continue;
        const slug = wid.slice(2);
        if (body.startsWith(`${slug}-`)) {
          const tail = body.slice(slug.length + 1);
          if (/^(?:pre-)?\d+(?:-\d+)*$/.test(tail)) {
            push(wid);
          }
        }
      }
    }
  }

  return found;
}

/**
 * Return ordered ancestor refs from MOST specific to LEAST specific for hierarchical
 * exclusion & allow-override resolution.
 */
export function ancestorChainOf(ref, meta = {}, archiveMap = null, excludedWorkIds = []) {
  const chain = [];
  const push = (r) => {
    const clean = normalizeRef(r);
    if (clean && !chain.includes(clean)) chain.push(clean);
  };

  const cleanRef = normalizeRef(ref);
  if (cleanRef) push(cleanRef);

  // Linked notes & folders: note:A/B/C.md -> note-folder:A/B -> note-folder:A -> note-folder:.
  if (cleanRef.startsWith('note:')) {
    const rel = cleanRef.slice('note:'.length);
    const parts = rel.split('/').filter(Boolean);
    for (let i = parts.length - 1; i >= 1; i--) {
      push(`note-folder:${parts.slice(0, i).join('/')}`);
    }
    push('note-folder:.');
  } else if (cleanRef.startsWith('note-folder:')) {
    const rel = cleanRef.slice('note-folder:'.length);
    if (rel && rel !== '.') {
      const parts = rel.split('/').filter(Boolean);
      for (let i = parts.length - 1; i >= 1; i--) {
        push(`note-folder:${parts.slice(0, i).join('/')}`);
      }
      push('note-folder:.');
    }
  }

  // Footnote -> owning block (so excluding a paragraph also excludes footnotes anchored on it)
  if (cleanRef && archiveMap?.footnoteToBlock?.has(cleanRef)) {
    push(archiveMap.footnoteToBlock.get(cleanRef));
  }

  // Passage id (`p-...`) or custom text id -> owning work
  if (cleanRef && archiveMap?.textToWork?.has(cleanRef)) {
    push(archiveMap.textToWork.get(cleanRef));
  }

  // Block / footnote -> text -> work
  const sepIdx = cleanRef.search(/[:#]/);
  const refHead = sepIdx > 0 ? cleanRef.slice(0, sepIdx) : cleanRef;
  const baseTextFromRef = refHead && !/^(?:note|note-folder|all):|^ms-/.test(cleanRef) && (cleanRef.startsWith('t-') || archiveMap?.textToWork?.has(refHead))
    ? refHead
    : '';
  if (baseTextFromRef && baseTextFromRef !== cleanRef) {
    push(baseTextFromRef);
  }

  const metaTextId = typeof meta?.textId === 'string' ? meta.textId.trim() : '';
  if (metaTextId) {
    push(metaTextId);
  }

  // Annotation lookup in archive map (live notes, then removed notes in .trash/)
  if (cleanRef.startsWith('a-')) {
    const annInfo = archiveMap?.annotationToWork?.get(cleanRef) || archiveMap?.trashedAnnotationToWork?.get(cleanRef);
    if (annInfo) {
      if (annInfo.textId) push(annInfo.textId);
      if (annInfo.workId) push(annInfo.workId);
    }
  }

  // Paragraph of a manuscript (`ms-…/01:5`) -> chapter -> manuscript
  if (cleanRef.startsWith('ms-') && cleanRef.includes('/')) {
    push(cleanRef.split(':')[0]);
    push(cleanRef.slice(0, cleanRef.indexOf('/')));
  }
  if (typeof meta?.manuscriptId === 'string' && meta.manuscriptId.trim()) {
    push(meta.manuscriptId.trim());
  }

  // Explicit workId
  if (typeof meta?.workId === 'string' && meta.workId.trim()) {
    push(meta.workId.trim());
  }

  // Map every textId in chain (from ref or meta) to its owning workId(s)
  for (const tid of [baseTextFromRef, metaTextId]) {
    if (!tid) continue;
    for (const wid of deriveWorkIdsFromTextId(tid, archiveMap, excludedWorkIds)) {
      push(wid);
    }
  }

  // Broad scopes (least specific)
  const kind = (meta && typeof meta.kind === 'string' && meta.kind) || inferKindFromRef(cleanRef);
  if (kind === 'linked-note' || kind === 'note-folder' || cleanRef.startsWith('note:') || cleanRef.startsWith('note-folder:')) {
    push('all:linked-notes');
    push('all:notes');
    push('all:memory');
  }
  if (kind === 'memory' || cleanRef.startsWith('h-')) {
    push('all:memory');
  }
  if (kind === 'manuscript' || kind === 'chapter' || cleanRef.startsWith('ms-')) {
    push('all:manuscripts');
  }
  if (kind === 'note' || kind === 'annotation' || cleanRef.startsWith('a-')) {
    push('all:notes');
  }
  if (kind === 'agent-memory' || /^(cl|cx|ag)-[uihr]-\d+$/i.test(cleanRef)) {
    push('all:agent-memory');
  }
  push('all:archive');

  return chain;
}

function clipExcerpt(text, maxChars = MAX_EXCERPT_CHARS) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxChars) return s;
  return s.slice(0, maxChars - 1).trimEnd() + '…';
}

function normalizeExclusionList(list) {
  return (Array.isArray(list) ? list : [])
    .filter((x) => x && typeof x.ref === 'string' && x.ref.trim())
    .map((x) => {
      const ref = normalizeRef(x.ref);
      return {
        ref,
        kind: typeof x.kind === 'string' && x.kind ? x.kind : inferKindFromRef(ref),
        label: typeof x.label === 'string' ? x.label : '',
        added: typeof x.added === 'string' ? x.added : todayIso(),
        ...filesOfRule(x),
      };
    });
}

/**
 * The removed notes that are private with the note `ref`: those named after it and, when another note has the id by
 * now, those that had it, under the id they would come back with. What the note itself was before is not another one.
 */
async function removedBeside(archiveDir, ref, taken) {
  const out = [];
  const present = [];
  const rowsOf = (raw) => raw.split(/\r?\n/).flatMap((line) => {
    if (!line.includes(ref)) return [];
    try {
      const row = JSON.parse(line);
      return typeof row?.id === 'string' ? [{ line, row }] : [];
    } catch {
      return [];
    }
  });
  const read = async (folder, each) => {
    const names = await fs.readdir(safeResolve(archiveDir, folder)).catch(() => []);
    for (const name of names) {
      if (name.endsWith('.jsonl')) for (const x of rowsOf(await fs.readFile(safeResolve(archiveDir, folder, name), 'utf8').catch(() => ''))) each(x);
    }
  };
  if (taken) await read('notes', ({ row }) => { if (row.id === ref) present.push(row); });
  // One that says other words may be another note. It is then private once too often, not once too seldom.
  const same = (a, b) => a.date === b.date && markUids(a).some((u) => markUids(b).includes(u))
    && (Boolean(a.uids && b.uids) || (a.note || '') === (b.note || ''));
  await read('.trash', ({ line, row }) => {
    const label = String(row.note || row.quote || '').trim().slice(0, 80);
    if (noteIdsBefore(row.id).includes(ref)) out.push({ id: row.id, label });
    else if (row.id === ref && taken && !present.some((x) => same(x, row))) out.push({ id: idBeside(ref, line), label });
  });
  return out;
}

/** Opened now, it could be the other computer's chapter that is open in a moment, or the other one of its name. */
function mustBeSure({ unsure, ofTwo }) {
  if (ofTwo) throw renameFirst();
  if (unsure) throw httpError(409, 'The chapters of two computers are just being put together. Until they are, this one stays closed to agents.');
}

/** The same for a chapter: another one may have had its number, and is private with it until you say something of that one. */
async function rulesBesideChapter(archiveDir, current, ref, marking) {
  const chapters = await chaptersOfTwo(archiveDir), had = [...current.items, ...current.allow].find((x) => x.ref === ref);
  const numbered = had ? had.numbered && { numbered: had.numbered } : await numberedNow(archiveDir, ref, [...current.items, ...current.allow]);
  const others = (rules) => rules.filter((x) => x.ref !== ref);
  const items = others(current.items);
  const its = chapters.get(ref);
  if (!marking && items.length < current.items.length) {
    for (const [id, chapter] of chapters) {
      const said = items.some((x) => x.ref === id) || current.allow.some((x) => x.ref === id && isOpenedAs(x, chapter));
      if (id !== ref && chapter.from.includes(ref) && !said) items.push({ ref: id, kind: 'chapter', label: '', added: todayIso(), ...(await numberedNow(archiveDir, id, [...current.items, ...current.allow])) });
    }
  }
  return {
    items,
    allow: others(current.allow),
    unsure: Boolean(its?.unsure),
    its: (rules, mark = false) => ({ ...(its && !mark ? { shared: its.marks } : {}), ...numbered }),
    held: Boolean(its?.from.some((id) => items.some((x) => x.ref === id))) && { shared: its.marks, ...numbered },
  };
}

/**
 * The rules without those for `ref`, and what a new one for it says about its files. The id of an entry can have
 * passed to another file since: what you said about that other one stays with it.
 */
async function rulesBeside(archiveDir, current, ref, marking, known = null) {
  if (isChapterRef(ref)) return rulesBesideChapter(archiveDir, current, ref, marking);
  if (!ref.startsWith('h-')) {
    const same = (x) => x, isFiled = /^note(-folder)?:/.test(ref);
    const others = (rules, name) => rules.filter((x) => name(x.ref) !== name(ref));
    const items = others(current.items, isFiled ? sameName : same);
    if (!marking && ref.startsWith('a-') && items.length < current.items.length) {
      // A note named after this one was private with it, and may be the one you meant: from now on by itself.
      const { annotationToWork } = await loadArchiveExclusionMap(archiveDir);
      const own = new Set([...current.items, ...current.allow].map((x) => x.ref));
      for (const id of annotationToWork.keys()) {
        if (!own.has(id) && noteIdsBefore(id).includes(ref)) items.push({ ref: id, kind: 'note', label: '', added: todayIso() });
      }
      // So was one that lies in the trash, and it may come back.
      for (const { id, label } of await removedBeside(archiveDir, ref, annotationToWork.has(ref))) {
        if (!own.has(id) && !annotationToWork.has(id) && !items.some((x) => x.ref === id)) items.push({ ref: id, kind: 'note', label, added: todayIso() });
      }
    }
    return {
      items,
      allow: others(current.allow, !isFiled ? same : marking ? sameName : openedName),
      its: () => ({}),
      held: noteIdsBefore(ref).some((old) => items.some((x) => x.ref === old)) && {},
      ofTwo: isFiled && !marking && items.length < current.items.length && (await isOfTwo(archiveDir, ref, current)),
    };
  }
  const ids = known || await idsOfEntries(safeResolve(archiveDir, 'memory', 'yours'));
  let items = rulesOfOthers(current.items, ref, ids, { strip: !marking, wait: true });
  const written = ids.given.get(ref)?.says;
  if (!marking && written) {
    // The others that have the same id written in them were private with it, and may be the one you meant: from now
    // on each has a rule that names its file.
    const shut = (rules, id) => matchExclusion({ items: rules.filter((x) => x.ref.startsWith('h-')), allow: current.allow }, id, { kind: 'memory' }, { entries: ids });
    for (const [id, { file, says }] of ids.given) {
      if (says !== written || id === ref || !shut(current.items, id)) continue;
      const its = items.find((x) => x.ref === id);
      if (its ? its.files?.includes(file) : items.some((x) => x.files?.includes(file))) continue;
      items = items.filter((x) => x !== its);
      items.push({ ref: id, kind: 'memory', label: file.replace(/\.md$/i, ''), added: todayIso(), ...its, files: [...(its?.files || []), file] });
    }
  }
  return {
    items: items.map((x) => withIdOfFile(x, ids)),
    allow: rulesOfOthers(current.allow, ref, ids),
    its: (rules, mark = false) => (mark ? withIdOfFile(filesFor(rules, ref, ids), ids) : filesFor(rules, ref, ids)),
    // The mark of another entry may still hold for this one. All your days private is no such mark.
    held: !items.some((x) => x.ref === 'all:memory') && (heldByOthers(items, current.items, ref, ids) || ruleOfTwin(items, ref, ids)) && { files: [ids.given.get(ref).file] },
  };
}

/** The ids of entries that no new one may get (`idsTaken`). */
export async function takenEntryIds(archiveDir) {
  // Rules that cannot be read keep nobody from writing.
  const rules = await getExclusions(archiveDir).catch(() => ({ items: [], allow: [] }));
  return idsTaken(rules, await idsOfEntries(safeResolve(archiveDir, 'memory', 'yours')));
}

/**
 * Lets the rules about entries learn the files they are about (`learnFiles`). `updated` stays as it is: two
 * computers that learn the same write the same.
 */
export async function learnEntryRules(archiveDir) {
  const about = (rules) => [...rules.items, ...rules.allow].some((x) => x.ref.startsWith('h-'));
  if (!about(await getExclusions(archiveDir))) return;
  await withRules(archiveDir, async () => {
    const current = await getExclusions(archiveDir);
    const dirAbs = safeResolve(archiveDir, 'memory', 'yours');
    const ids = await idsOfEntries(dirAbs, { strict: true });
    const prints = await readPrints(archiveDir);
    const renamed = await findRenamed(dirAbs, current, ids.names, prints);
    const doubted = await withDoubted(dirAbs, withRenamed(current, renamed), ids.names, prints);
    const named = doubted || withRenamed(current, renamed);
    const learnt = learnFiles(named, ids) || (doubted || renamed.size ? named : null);
    if (learnt) {
      for (const rules of [learnt.items, learnt.allow]) rules.sort((a, b) => a.ref.localeCompare(b.ref));
      await commitRulesDiff(archiveDir, { ...current, ...learnt });
    }
    await rememberPrints(archiveDir, dirAbs, learnt || current, ids.names, prints, renamed);
  });
}

/** What the rules about entries are learnt from, as it is now: it is another word when a file changed. Null without such rules. */
export async function entriesNow(archiveDir) {
  const rules = await getExclusions(archiveDir);
  if (![...rules.items, ...rules.allow].some((x) => x.ref.startsWith('h-'))) return null;
  const dirAbs = safeResolve(archiveDir, 'memory', 'yours');
  const names = (await fs.readdir(dirAbs).catch(err => {
    if (err.code === 'ENOENT') return [];
    throw err;
  })).filter((n) => /\.md$/i.test(n)).sort();
  const hash = crypto.createHash('sha256').update(JSON.stringify([rules.items, rules.allow]));
  for (let i = 0; i < names.length; i += 64) {
    const stats = await Promise.all(names.slice(i, i + 64).map((n) => fs.stat(path.join(dirAbs, n))));
    stats.forEach((st, k) => hash.update(`\n${names[i + k]} ${st?.size} ${st?.mtimeMs}`));
  }
  return hash.digest('hex');
}

/** The same now, and again whenever an entry changes. `await stop()` ends it. */
export async function followEntryRules(archiveDir, index) {
  let running = null;
  let again = false;
  const learn = () => {
    again = true;
    running ||= (async () => {
      while (again) {
        again = false;
        await learnEntryRules(archiveDir).catch(() => {});
      }
      running = null;
    })();
    return running;
  };
  const onChange = (event) => {
    if ((event?.changes || []).some((c) => c.kind === 'memory')) learn();
  };
  index.on('change', onChange);
  await learn();
  return {
    async stop() {
      index.off('change', onChange);
      await running;
    },
  };
}

const VALID_AGENT_IDS = ['claude', 'codex', 'antigravity'];

function normalizeAllowedAgents(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const low = item.trim().toLowerCase();
    const id = low === 'claude-code' ? 'claude' : low;
    if (VALID_AGENT_IDS.includes(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  out.sort();
  return out;
}

/**
 * Load all items marked as never to be sent to agents, plus any explicit allow overrides
 * and any unisolated agents explicitly allowed by the person on this archive.
 */
export async function getExclusions(archiveDir) {
  const raw = await readRules(archiveDir);
  return {
    version: 1,
    updated: typeof raw?.updated === 'string' ? raw.updated : null,
    items: normalizeExclusionList(raw?.items),
    allow: normalizeExclusionList(raw?.allow),
    allowedUnisolatedAgents: normalizeAllowedAgents(raw?.allowedUnisolatedAgents),
    ...(raw?.sharedNotesClosedOnce ? { sharedNotesClosedOnce: true } : {}),
  };
}

// Each question checks the files and rules. Share only the work of learning the same
// set, including a read still in progress. A partial read is due again next question.
function finished(snapshot, learn) {
  let last;
  return async (dir) => {
    const from = await snapshot(dir);
    if (from === null) { last = null; return true; }
    if (last?.dir === dir && last.from === from && Date.now() < last.until) return last.done;
    const now = { dir, from, until: Infinity };
    now.done = learn(dir).then(async (whole) => {
      if (whole === false) { now.until = 0; return false; }
      // A move can itself change the rules. Check the new set before using it.
      const after = await snapshot(dir);
      if (after === from) return true;
      now.until = 0;
      return after === null || ((await learn(dir)) !== false && (await snapshot(dir)) === after);
    }).catch(() => {
      now.until = Date.now() + 5_000; // do not wait on the same lock at every question
      return false;
    });
    last = now;
    return now.done;
  };
}
const entriesReady = finished(entriesNow, learnEntryRules);
const notesRead = finished(notesNow, learnNoteRules);

/** Only for outgoing material. The temporary scopes never go into Settings or the rules on disk. */
export async function exclusionsForAgents(archiveDir) {
  const dir = path.resolve(archiveDir);
  if (await settingsPending(dir).catch(() => true)) {
    const rules = await getExclusions(dir).catch(() => ({ version: 1, updated: null, items: [], allow: [], allowedUnisolatedAgents: [] }));
    for (const ref of ['all:memory', 'all:notes', 'all:linked-notes', 'all:manuscripts', 'all:agent-memory', 'all:archive']) {
      rules.items.push({ ref, kind: 'scope', label: '', added: '' });
    }
    rules.allow = [];
    return rules;
  }
  await ensureSharedNotesClosedOnce(dir).catch(() => false);
  const entries = await entriesReady(dir).catch(() => false);
  const waited = await waitForNoteRules(dir).catch(() => false);
  const notes = waited ? await notesRead(dir).catch(() => false) : false;
  let rules;
  try {
    rules = await getExclusions(dir);
  } catch (err) {
    // Rules file cannot be read right now (e.g. online-only or locked): fail closed so nothing goes to any agent.
    const reason = err?.unreadable && typeof err.message === 'string'
      ? err.message
      : 'Your privacy rules could not be read right now, so nothing is sent to agents.';
    return {
      version: 1,
      updated: null,
      unreadable: true,
      reason,
      items: ['all:memory', 'all:notes', 'all:linked-notes', 'all:manuscripts', 'all:agent-memory', 'all:archive'].map((ref) => ({
        ref,
        kind: 'scope',
        label: '',
        added: '',
        reason,
      })),
      allow: [],
      allowedUnisolatedAgents: [],
    };
  }
  const hold = (ref, prefix) => {
    rules.items.push({ ref, kind: 'scope', label: '', added: '' });
    rules.allow = rules.allow.filter(x => !x.ref.startsWith(prefix));
  };
  if (!entries) hold('all:memory', 'h-');
  if (!notes) hold('all:linked-notes', 'note');
  if (notes) {
    const prewalked = takeRecentNotesWalk(dir);
    const { folders: heldFolders, files: heldFiles } = await heldExternalPaths(dir, rules, agentAccess(rules), prewalked).catch(() => ({ folders: [], files: [] }));
    if (heldFolders.length || heldFiles.length) {
      const heldFolderKeys = new Set();
      const heldFileKeys = new Set();
      for (const folder of heldFolders) {
        rules.items.push({ ref: `note-folder:${folder}`, kind: 'note-folder', label: folder, added: '' });
        heldFolderKeys.add(sameName(folder));
      }
      for (const file of heldFiles) {
        rules.items.push({ ref: `note:${file}`, kind: 'linked-note', label: file, added: '' });
        heldFileKeys.add(sameName(file));
      }
      if (rules.allow.length) {
        rules.allow = rules.allow.filter((x) => {
          const m = /^(note(?:-folder)?):(.*)$/s.exec(sameName(x.ref));
          if (!m) return true;
          const rel = m[2];
          if (m[1] === 'note' && heldFileKeys.has(rel)) return false;
          if (heldFolderKeys.size) {
            if (heldFolderKeys.has(rel)) return false;
            let slash = rel.indexOf('/');
            while (slash !== -1) {
              if (heldFolderKeys.has(rel.slice(0, slash))) return false;
              slash = rel.indexOf('/', slash + 1);
            }
          }
          return true;
        });
      }
    }
  }
  return rules;
}

/** The rules as they are once this one thing is closed, or no longer closed: { items, allow }. */
async function withOne(archiveDir, current, ref, excluded, { label = '', kind = null } = {}, ids = null) {
  const beside = await rulesBeside(archiveDir, current, ref, excluded, ids);
  if (!excluded && (beside.held || beside.ofTwo || current.items.some((x) => x.ref === ref))) mustBeSure(beside);
  const { items } = beside;
  const allow = excluded || beside.held?.shared ? beside.allow : current.allow;
  if (!excluded && beside.held) {
    allow.push({ ref, kind: inferKindFromRef(ref), label: '', added: todayIso(), ...beside.held });
    allow.sort((a, b) => a.ref.localeCompare(b.ref));
  }
  if (!excluded) {
    const key = sameName(ref);
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const x = items[i];
      if (typeof x.fromRename === 'string' && sameName(x.fromRename) === key && !(await isFiledRefPresent(archiveDir, x.ref))) {
        items.splice(i, 1);
      }
    }
  }
  if (excluded) {
    items.push({
      ref,
      kind: typeof kind === 'string' && kind.trim() ? kind.trim() : inferKindFromRef(ref),
      label: typeof label === 'string' ? label.trim() : '',
      added: todayIso(),
      closedAt: nowIsoMs(),
      ...beside.its(current.items, true),
    });
  }
  items.sort((a, b) => a.ref.localeCompare(b.ref));
  return { items, allow };
}

function refOf(rawRef) {
  const ref = normalizeRef(rawRef);
  if (!ref) {
    throw httpError(400, 'A non-empty ref is required.');
  }
  if (!plainRef(ref)) {
    throw httpError(400, 'Invalid ref.');
  }
  return ref;
}

/**
 * Mark or unmark a book, text, manuscript, memory, note, linked note/folder, agent memory entry,
 * or scope as never to be sent.
 */
export async function setExclusion(archiveDir, rawRef, excluded = true, { label = '', kind = null, ensureShared = true } = {}) {
  return changeExclusions(archiveDir, [{ ref: refOf(rawRef), label, kind }], excluded, { ensureShared });
}

/** The same for many entries of your days at once, `[{ ref, label? }]`: all of them, or none. */
export async function setEntriesExcluded(archiveDir, entries, excluded = true) {
  const all = entries.map((x) => ({ ref: refOf(x?.ref), label: x?.label }));
  if (!all.length || !all.every((x) => x.ref.startsWith('h-'))) throw httpError(400, 'Only entries can be changed together.');
  return changeExclusions(archiveDir, [...new Map(all.map((x) => [x.ref, x])).values()], excluded);
}

async function changeExclusions(archiveDir, all, excluded, { ensureShared = true } = {}) {
  const noteScopes = new Set(['all:linked-notes', 'all:notes', 'all:memory']);
  const recursiveFolders = [];
  const selfOnlyFolders = [];
  const openedFiles = [];
  const done = await withRules(archiveDir, async () => {
    const current = withoutHidden(await getExclusions(archiveDir));
    if (!excluded) {
      const beforeAccess = agentAccess(current);
      for (const { ref } of all) {
        if (noteScopes.has(ref)) {
          if (current.items.some((x) => x.ref === ref)) recursiveFolders.push('.');
        } else if (ref === 'note-folder:.') {
          const rootClosed =
            current.items.some((x) => x.ref === 'note-folder:.' || noteScopes.has(x.ref)) &&
            !current.allow.some((x) => x.ref === 'note-folder:.');
          if (rootClosed) recursiveFolders.push('.');
        } else if (ref.startsWith('note-folder:')) {
          const folder = ref.slice('note-folder:'.length);
          if (!beforeAccess(folder, { isFolder: true }).allowed) recursiveFolders.push(folder);
          else selfOnlyFolders.push(folder);
        } else if (ref.startsWith('note:')) {
          openedFiles.push(ref.slice('note:'.length));
        }
      }
    }
    // They would stay closed, and lose what says so of each of them.
    if (!excluded && all.length > 1 && current.items.some((x) => x.ref === 'all:memory')) throw httpError(409, 'All your days and notes are private. Open those first.');
    let rules = { items: current.items, allow: current.allow };
    const ids = all.length > 1 ? await idsOfEntries(safeResolve(archiveDir, 'memory', 'yours')) : null; // read once for all of them
    for (const { ref, ...said } of all) rules = await withOne(archiveDir, rules, ref, excluded, said, ids);
    const explicitPresses = [];
    if (excluded) {
      const extraCopies = await settleRetiredForClosedRefs(archiveDir, all.map((x) => x.ref)).catch(() => []);
      for (const extra of extraCopies) {
        const extraName = sameName(extra.ref);
        rules.allow = rules.allow.filter((x) => sameName(x.ref) !== extraName);
        if (!rules.items.some((x) => sameName(x.ref) === extraName)) {
          rules.items.push({ ref: extra.ref, kind: 'linked-note', label: extra.label, added: todayIso() });
        }
        explicitPresses.push({ op: 'close', ref: extra.ref, kind: 'linked-note', label: extra.label, added: todayIso() });
      }
      if (extraCopies.length) rules.items.sort((a, b) => a.ref.localeCompare(b.ref));
    }
    for (const { ref } of all) {
      if (excluded) {
        const item = rules.items.find((x) => (x.ref.startsWith('note:') || x.ref.startsWith('note-folder:') ? sameName(x.ref) === sameName(ref) : x.ref === ref));
        if (item) {
          explicitPresses.push({
            op: 'close',
            ref: item.ref,
            kind: item.kind,
            label: item.label,
            added: item.added,
            ...(item.files ? { files: item.files } : {}),
            ...(item.was ? { was: item.was } : {}),
            ...(item.id ? { id: item.id } : {}),
            ...(item.numbered ? { numbered: item.numbered } : {}),
            ...(item.shared ? { shared: item.shared } : {}),
          });
        }
      } else {
        const key = sameName(ref);
        const keepFromRename = [];
        for (const x of current.items) {
          if (typeof x.fromRename === 'string' && sameName(x.fromRename) === key && (await isFiledRefPresent(archiveDir, x.ref))) {
            keepFromRename.push(sameName(x.ref));
          }
        }
        const prevItem = current.items.find((x) => (x.ref.startsWith('note:') || x.ref.startsWith('note-folder:') ? sameName(x.ref) === key : x.ref === ref));
        let numbered = prevItem?.numbered || null;
        if (!numbered && isChapterRef(ref)) {
          const meta = await numberedNow(archiveDir, ref, current.items).catch(() => ({}));
          if (meta?.numbered) numbered = meta.numbered;
        }
        explicitPresses.push({
          op: 'open',
          ref,
          ...(prevItem?.files ? { files: prevItem.files } : {}),
          ...(prevItem?.was ? { was: prevItem.was } : {}),
          ...(prevItem?.id ? { id: prevItem.id } : {}),
          ...(numbered ? { numbered } : {}),
          ...(prevItem?.shared ? { shared: prevItem.shared } : {}),
          ...(keepFromRename.length ? { keepFromRename } : {}),
        });
      }
    }
    const next = await commitRulesDiff(
      archiveDir,
      {
        version: 1,
        ...withoutHidden(rules),
        allowedUnisolatedAgents: current.allowedUnisolatedAgents || [],
        ...(current.sharedNotesClosedOnce ? { sharedNotesClosedOnce: true } : {}),
      },
      { extraPresses: explicitPresses }
    );
    rulesChanged.emit('change', archiveDir);
    return next;
  });
  // So that the file is known again when it is renamed.
  if (all.some((x) => x.ref.startsWith('h-'))) await learnEntryRules(archiveDir).catch(() => {});
  if (!excluded) {
    if (recursiveFolders.length) await releaseArrivedFolders(archiveDir, recursiveFolders, { recursive: true }).catch(() => {});
    if (selfOnlyFolders.length) await releaseArrivedFolders(archiveDir, selfOnlyFolders, { recursive: false }).catch(() => {});
    if (openedFiles.length) await releaseArrivedFiles(archiveDir, openedFiles).catch(() => {});
  }
  if (ensureShared && excluded && all.some((x) => x.ref.startsWith('note:') || x.ref.startsWith('note-folder:') || ['all:linked-notes', 'all:notes', 'all:memory'].includes(x.ref))) {
    await ensureSharedNotesClosedOnce(archiveDir).catch(() => false);
  }
  if (excluded) {
    const { purgeNoteTracesInAsked } = await import('../team/asked.mjs');
    for (const x of all) {
      if (['all:linked-notes', 'all:notes', 'all:memory'].includes(x.ref)) await purgeNoteTracesInAsked(archiveDir, 'all').catch(() => {});
      else if (x.ref.startsWith('note-folder:')) await purgeNoteTracesInAsked(archiveDir, { path: x.ref.slice('note-folder:'.length), isFolder: true }).catch(() => {});
      else if (x.ref.startsWith('note:')) await purgeNoteTracesInAsked(archiveDir, { path: x.ref.slice('note:'.length), isFolder: false }).catch(() => {});
      else if (/^ms-[^/]+$/.test(x.ref)) await purgeNoteTracesInAsked(archiveDir, { msId: x.ref, allChapters: true }).catch(() => {});
      else {
        const cm = /^(ms-[^/]+)\/(\d+)$/.exec(x.ref);
        if (cm) await purgeNoteTracesInAsked(archiveDir, { msId: cm[1], chapterN: Number(cm[2]) }).catch(() => {});
      }
    }
  }
  return done;
}

/**
 * Explicitly opt a specific ref (such as a subfolder `note-folder:vault/public` or note
 * `note:vault/public/a.md`) back in, overriding a broader excluded ancestor.
 */
export async function setAllowance(archiveDir, rawRef, allowed = true, { label = '', kind = null } = {}) {
  const ref = normalizeRef(rawRef);
  if (!ref) {
    throw httpError(400, 'A non-empty ref is required.');
  }
  if (!plainRef(ref)) {
    throw httpError(400, 'Invalid ref.');
  }

  const noteScopes = new Set(['all:linked-notes', 'all:notes', 'all:memory']);
  let releaseFolder = null;
  let releaseRecursive = false;
  let releaseFile = null;
  const done = await withRules(archiveDir, async () => {
    const current = withoutHidden(await getExclusions(archiveDir));
    if (allowed) {
      if (noteScopes.has(ref)) {
        if (current.items.some((x) => x.ref === ref)) {
          releaseFolder = '.';
          releaseRecursive = true;
        }
      } else if (ref === 'note-folder:.') {
        const rootClosed =
          current.items.some((x) => x.ref === 'note-folder:.' || noteScopes.has(x.ref)) &&
          !current.allow.some((x) => x.ref === 'note-folder:.');
        if (rootClosed) {
          releaseFolder = '.';
          releaseRecursive = true;
        }
      } else if (ref.startsWith('note-folder:')) {
        const folder = ref.slice('note-folder:'.length);
        releaseFolder = folder;
        releaseRecursive = !agentAccess(current)(folder, { isFolder: true }).allowed;
      } else if (ref.startsWith('note:')) {
        releaseFile = ref.slice('note:'.length);
      }
    }
    const beside = await rulesBeside(archiveDir, current, ref, false);
    if (allowed) mustBeSure(beside);
    const { allow } = beside;
    const items = allowed ? beside.items : current.items;
    if (allowed) {
      allow.push({
        ref,
        kind: typeof kind === 'string' && kind.trim() ? kind.trim() : inferKindFromRef(ref),
        label: typeof label === 'string' ? label.trim() : '',
        added: todayIso(),
        ...beside.its(current.allow),
        ...(allowed && beside.held),
      });
    }
    allow.sort((a, b) => a.ref.localeCompare(b.ref));
    const allowEntry = allowed
      ? allow.find((x) => (x.ref.startsWith('note:') || x.ref.startsWith('note-folder:') ? openedName(x.ref) === openedName(ref) : x.ref === ref))
      : current.allow.find((x) => (x.ref.startsWith('note:') || x.ref.startsWith('note-folder:') ? openedName(x.ref) === openedName(ref) : x.ref === ref));
    const explicitPress = allowed
      ? {
          op: 'allow',
          ref,
          kind: allowEntry?.kind || (typeof kind === 'string' && kind.trim() ? kind.trim() : inferKindFromRef(ref)),
          label: allowEntry?.label ?? (typeof label === 'string' ? label.trim() : ''),
          added: allowEntry?.added || todayIso(),
          ...(allowEntry?.files ? { files: allowEntry.files } : {}),
          ...(allowEntry?.numbered ? { numbered: allowEntry.numbered } : {}),
          ...(allowEntry?.shared ? { shared: allowEntry.shared } : {}),
        }
      : {
          op: 'revoke',
          ref,
          ...(allowEntry?.files ? { files: allowEntry.files } : {}),
          ...(allowEntry?.numbered ? { numbered: allowEntry.numbered } : {}),
          ...(allowEntry?.shared ? { shared: allowEntry.shared } : {}),
        };
    const next = await commitRulesDiff(
      archiveDir,
      {
        version: 1,
        ...withoutHidden({ items, allow }),
        allowedUnisolatedAgents: current.allowedUnisolatedAgents || [],
        ...(current.sharedNotesClosedOnce ? { sharedNotesClosedOnce: true } : {}),
      },
      { extraPresses: [explicitPress] }
    );
    rulesChanged.emit('change', archiveDir);
    return next;
  });
  // So that the file is known again when it is renamed.
  if (ref.startsWith('h-')) await learnEntryRules(archiveDir).catch(() => {});
  if (allowed) {
    if (releaseFolder !== null) await releaseArrivedFolders(archiveDir, [releaseFolder], { recursive: releaseRecursive }).catch(() => {});
    else if (releaseFile !== null) await releaseArrivedFiles(archiveDir, [releaseFile]).catch(() => {});
  }
  return done;
}

/**
 * Allow or revoke an unisolated agent (one that can read other files on this computer)
 * on an archive that has excluded items or Obsidian imports. Off by default until opted in.
 */
export async function setUnisolatedAgentAllowance(archiveDir, rawAgent, allowed = true) {
  const low = typeof rawAgent === 'string' ? rawAgent.trim().toLowerCase() : '';
  const agent = low === 'claude-code' ? 'claude' : low;
  if (!VALID_AGENT_IDS.includes(agent)) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }
  return withRules(archiveDir, async () => {
    const current = await readRules(archiveDir, { asWritten: true }).catch(() => null);
    const base = await getExclusions(archiveDir);
    const set = new Set(base.allowedUnisolatedAgents || []);
    if (allowed) set.add(agent);
    else set.delete(agent);
    const next = {
      ...(current && typeof current === 'object' ? current : {}),
      version: 1,
      updated: new Date().toISOString(),
      items: base.items,
      allow: base.allow,
      allowedUnisolatedAgents: [...set].sort(),
      ...(base.sharedNotesClosedOnce ? { sharedNotesClosedOnce: true } : {}),
    };
    await writeRulesFile(archiveDir, next);
    rulesChanged.emit('change', archiveDir);
    return next;
  });
}

/**
 * Check whether an archive has anything excluded or anything imported from Obsidian.
 * Fails closed (sensitive: true) if privacy/exclusions.json or imports/obsidian.json is damaged.
 */
export async function getArchiveSensitivity(archiveDir) {
  if (!archiveDir || typeof archiveDir !== 'string' || !archiveDir.trim()) {
    return {
      sensitive: false,
      hasExclusions: false,
      hasObsidianImport: false,
      allowedUnisolatedAgents: [],
    };
  }

  let hasExclusions = false;
  let allowedUnisolatedAgents = [];
  try {
    const ex = await getExclusions(archiveDir);
    hasExclusions = ex.items.length > 0;
    allowedUnisolatedAgents = ex.allowedUnisolatedAgents || [];
  } catch {
    // Fail closed if privacy/exclusions.json exists but cannot be parsed.
    hasExclusions = true;
    allowedUnisolatedAgents = [];
  }

  let hasObsidianImport = false;
  try {
    const obsidianPath = safeResolve(archiveDir, 'imports', 'obsidian.json');
    const raw = await readJsonIfExists(obsidianPath, null);
    if (raw && typeof raw === 'object') {
      const vaultCount = raw.vaults && typeof raw.vaults === 'object' ? Object.keys(raw.vaults).length : 0;
      const reportCount = Array.isArray(raw.reports) ? raw.reports.length : 0;
      const importCount = Array.isArray(raw.imports) ? raw.imports.length : 0;
      if (vaultCount > 0 || reportCount > 0 || importCount > 0) {
        hasObsidianImport = true;
      }
    }
  } catch {
    // Fail closed if imports/obsidian.json is damaged.
    hasObsidianImport = true;
  }

  if (!hasObsidianImport) {
    try {
      const journalPath = safeResolve(archiveDir, 'imports', 'obsidian-journal.jsonl');
      const rawJournal = await fs.readFile(journalPath, 'utf8');
      if (rawJournal.trim().length > 0) {
        hasObsidianImport = true;
      }
    } catch (err) {
      if (err && err.code !== 'ENOENT') hasObsidianImport = true;
    }
  }

  return {
    sensitive: hasExclusions || hasObsidianImport,
    hasExclusions,
    hasObsidianImport,
    allowedUnisolatedAgents,
  };
}

/** The ids that a mark or note had before it got one of its own beside another, the last one first. */
export function noteIdsBefore(ref) {
  const before = /^(a-.+)-[0-9a-f]{6}(?:-\d+)?$/i.exec(ref)?.[1];
  return before ? [before, ...noteIdsBefore(before)] : [];
}

/**
 * Before the marks of an earlier day come back (`then`) in place of those of now, both the text of their file: one that
 * has got another id since, and is private under that one, is private under its old id too.
 */
export async function keepPrivateBack(archiveDir, now, then) {
  const { items } = await getExclusions(archiveDir);
  const renamed = items.filter((x) => noteIdsBefore(x.ref).length);
  if (!renamed.length) return;
  const marks = (text) => String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).flatMap((line) => {
    try {
      const m = JSON.parse(line);
      return typeof m?.id === 'string' ? [m] : [];
    } catch {
      return [];
    }
  });
  const here = marks(now);
  const kin = (a, b) => Boolean(a.uids?.some((u) => b.uids?.includes(u)));
  const same = (a, b) => a.id === b.id && a.quote === b.quote && a.note === b.note;
  for (const m of marks(then)) {
    if (items.some((x) => x.ref === m.id) || here.some((x) => same(x, m))) continue; // it says itself what it is
    const hidden = renamed.filter((x) => noteIdsBefore(x.ref).includes(m.id)).map((x) => x.ref);
    if (!hidden.length) continue;
    // Two versions of one mark were both kept, and one is private: who can say which of the two these words became. It is
    // open only when each private one is here and is another mark. Of one that was thrown away nobody can say that.
    const another = (id) => here.some((x) => x.id === id) && here.every((x) => x.id !== id || (x.uids?.length && !kin(x, m)));
    if (here.some((x) => x.id === m.id && kin(x, m)) && hidden.every(another)) continue;
    await setExclusion(archiveDir, m.id, true, { kind: 'note', label: String(m.note || m.quote || '').trim().slice(0, 80) });
  }
}

/**
 * The rule that keeps a page private because of another one it may be a copy of, or null:
 * - a note whose name a sync program gives to copies, when the note of that name is private, also when that
 *   note is gone;
 * - a mark or note that got a new id because another one has its own: two versions kept after a sync, two notes of
 *   two computers with one id, or a removed one that came back. It is called `<its old id>-<6 hex>`;
 * - an entry whose file has no `id`. It is given `h-<day>`, or `h-<day>-<title>` when another file has that, and
 *   which of them has it changes as files come and go. So a rule for the shorter id holds for all of them, one for
 *   a longer id also for the entry that would have it, and one that names a file for that file under any id.
 *   While that file cannot be found, the rule holds for all of that day that you did not open;
 * - an entry that has the `id` of a private one written in it, because one is a copy of the other (`ruleOfTwin`);
 * - an entry that says no date, when there is a rule for a day that names no file and that no entry has;
 * - an entry beside a private one of nearly the same name ("Rome 2" beside "Rome").
 * - a chapter that shared its number with another one, when either was closed under it (`manuscripts/shared-numbers.mjs`).
 * One page too many stays private, rather than one too few. A rule of its own always comes first.
 */
function matchAlike(findExcluded, items, ref, archiveMap) {
  for (const old of noteIdsBefore(ref)) {
    const hit = findExcluded(old);
    if (hit) return hit;
  }
  for (const old of archiveMap?.chapters?.get(ref)?.from || []) {
    const hit = findExcluded(old);
    if (hit) return hit;
  }
  if (ref.startsWith('note:')) {
    for (const rel of originalsOfNote(ref.slice('note:'.length))) {
      const hit = findExcluded(`note:${rel}`);
      if (hit) return hit;
    }
    return null;
  }
  if (!ref.startsWith('h-')) return null;
  const { carried, besides, given: files } = archiveMap?.entries || {};
  const mine = files?.get(ref);
  if (mine) {
    const twin = ruleOfTwin(items, ref, archiveMap.entries);
    if (twin) return twin;
    const its = !mine.long || files.has(mine.long) || carried.has(mine.long) ? null : findExcluded(mine.long);
    if (its) return its;
    // It had the day on which it was read once. A mark on an id that no entry has may be its own.
    const lost = mine.undated && items.find((x) => /^h-\d{4}-\d{2}-\d{2}(-|$)/.test(x.ref) && !x.files && !files.has(x.ref) && !carried.has(x.ref));
    if (lost) return lost;
  }
  const given = (id) => (carried?.has(id) ? null : items.find((x) => x.ref.startsWith('h-') && (id === x.was || id.startsWith(`${x.was || x.ref}-`))) || null);
  const first = besides?.get(ref);
  if (!first) return given(ref);
  return findExcluded(first)
    || (carried.has(first) ? null : items.find((x) => x.ref.startsWith(`${first}-`) && !carried.has(x.ref)) || null);
}

/**
 * Pages you see that are private because of another one, with the rule that makes them so: `{ [ref]: ref }`.
 * `entryIds` are the ids of the entries as they are shown.
 */
export async function listAlike(archiveDir, exclusionsData, entryIds = []) {
  const out = {};
  const said = new Set(exclusionsData.items.map((x) => (x.ref.startsWith('note:') ? sameName(x.ref) : x.ref)));
  const without = { ...exclusionsData, items: exclusionsData.items.filter((x) => /^(?:note:|h-|a-)/.test(x.ref) || isChapterRef(x.ref)) };
  const notes = without.items.some((x) => x.ref.startsWith('a-'));
  const chapters = without.items.some((x) => isChapterRef(x.ref));
  const archiveMap = entryIds.length || notes || chapters ? await loadArchiveExclusionMap(archiveDir) : null;
  const look = (ref) => {
    if (said.has(ref.startsWith('note:') ? sameName(ref) : ref)) return;
    const hit = matchExclusion(without, ref, {}, archiveMap);
    if (hit) out[ref] = hit.ref;
  };
  for (const id of entryIds) look(id);
  if (chapters) for (const id of archiveMap.chapters?.keys() || []) look(id);
  // Report the effective rule for chapter exceptions, including the draft they belong to.
  const exceptions = exclusionsData.allow?.filter(x => isChapterRef(x.ref));
  if (exceptions?.length && exclusionsData.items.length) {
    const map = archiveMap || { chapters: await chaptersForRules(archiveDir, exclusionsData) };
    for (const { ref } of exceptions) {
      const hit = matchExclusion(exclusionsData, ref, {}, map);
      if (hit) out[ref] = hit.ref;
    }
  }
  if (notes) for (const id of archiveMap.annotationToWork.keys()) if (noteIdsBefore(id).length) look(id);
  const root = safeResolve(archiveDir, 'memory', 'notes'), read = new Map(), folders = new Set();
  for (const x of without.items) if (x.ref.startsWith('note:')) for (const its of await onDisk(root, path.posix.dirname(x.ref.slice('note:'.length)), read)) folders.add(its);
  for (const folder of folders) {
    const names = await fs.readdir(safeResolve(root, folder)).catch(() => []);
    for (const name of names) {
      const rel = folder ? `${folder}/${name}` : name;
      if (originalsOfNote(rel).length && !copyOfNote(name, names)) look(`note:${rel}`);
    }
  }
  return out;
}

// A margin note belongs to every paragraph it covers. A saved reference and a freshly
// read row use the same rule, even when the latter arrived after the reference map.
export function passageRule(a, match) {
  if (!a?.target && !a?.block && !a?.further && !a?.unplacedBlocks) return null;
  const ids = passageBlocks(a);
  if (!ids) return { ref: a.id || a.target || a.block, reason: 'The whole passage could not be found.' };
  for (const id of ids) {
    const hit = match(id);
    if (hit) return hit;
  }
  return null;
}

/**
 * Check whether a ref (and optional parent metadata) is excluded by a loaded exclusion set.
 * Walks from most-specific ref to least-specific ancestor/scope: the first hit in `allow`
 * permits it; the first hit in `items` excludes it.
 */
export function matchExclusion(exclusionsData, ref, meta = {}, archiveMap = null) {
  const items = Array.isArray(exclusionsData?.items) ? exclusionsData.items : [];
  if (items.length === 0) return null;

  const shut = byName(items), open = byName(Array.isArray(exclusionsData?.allow) ? exclusionsData.allow : []);

  // A rule that names its files is about that entry, whatever id it has now.
  const fileOf = (candidate) => archiveMap?.entries?.given.get(candidate)?.file;
  const naming = (rules, candidate) => {
    const file = candidate.startsWith('h-') && fileOf(candidate);
    return (file && rules?.find((x) => x.files?.includes(file))) || null;
  };

  const findExcluded = (candidate) => {
    if (candidate.startsWith('h-')) {
      const its = naming(items, candidate);
      if (its || naming(exclusionsData.allow, candidate)) return its;
    }
    if (shut.ref.has(candidate)) return shut.ref.get(candidate);
    if (candidate.startsWith('note:') || candidate.startsWith('note-folder:')) {
      return shut.same.get(sameName(candidate)) || (!findAllowed(candidate) && shut.loose.get(looseRef(candidate))) || null;
    }
    return null;
  };
  const findAllowed = (candidate) => {
    if (open.ref.has(candidate)) {
      const rule = open.ref.get(candidate);
      // An entry without an `id` may have come by the id of the one that was opened.
      const now = (rule.files || rule.id) && fileOf(candidate);
      if ((!now || (rule.files ? rule.files.includes(now) : archiveMap.entries.wrote.get(now) === rule.id)) && isOpenedAs(rule, archiveMap?.chapters?.get(candidate))) return rule;
    }
    if (candidate.startsWith('h-')) return naming(exclusionsData.allow, candidate);
    if (candidate.startsWith('note:') || candidate.startsWith('note-folder:')) {
      return open.opened.get(openedName(candidate)) || null;
    }
    return null;
  };

  const excludedWorkIds = shut.works;
  const chain = ancestorChainOf(ref, meta, archiveMap, excludedWorkIds);
  // Closing a passage closes the margin note beside it, also one on a footnote of that passage. Opening one passage
  // does not open the note: that passage is asked only whether it is closed.
  const beside = meta.annotation || archiveMap?.annotationToWork?.get(chain[0]) || archiveMap?.trashedAnnotationToWork?.get(chain[0]);
  const atBlock = id => {
    const under = archiveMap?.footnoteToBlock?.get(id);
    const direct = findExcluded(id) || (under && findExcluded(under));
    if (direct) return direct;
    if (id && id !== chain[0] && !id.startsWith('a-') && (id.startsWith('note:') || id.startsWith('note-folder:') || id.startsWith('ms-') || id.startsWith('h-') || !findAllowed(chain[0]))) {
      return matchExclusion(exclusionsData, id, {}, archiveMap);
    }
    return null;
  };
  for (const [at, candidate] of chain.entries()) {
    // Most-specific rule wins; deny wins on tie at the same specificity level.
    const exHit = findExcluded(candidate);
    if (exHit) {
      return exHit;
    }
    const besideHit = at === 0 && beside && (beside.further?.length || beside.unplacedBlocks || !findAllowed(candidate)) ? passageRule(beside, atBlock) : null;
    if (besideHit) {
      return besideHit;
    }
    if (findAllowed(candidate)) {
      return matchFormer(chain[0], archiveMap);
    }
    if (candidate === chain[0]) {
      const alike = matchAlike(findExcluded, items, candidate, archiveMap);
      if (alike) return alike;
    }
  }

  const formerly = matchFormer(chain[0], archiveMap);
  if (formerly) return formerly;

  // Fail closed: if any work is excluded, and a text/block ref (`t-...`) exists that did not map
  // to any known non-excluded work in the archive, do not silently leak it.
  const cleanRef = normalizeRef(ref);
  const metaTextId = typeof meta?.textId === 'string' ? meta.textId.trim() : '';
  const textCandidate = cleanRef.startsWith('t-')
    ? (cleanRef.includes(':') ? cleanRef.slice(0, cleanRef.indexOf(':')) : cleanRef)
    : (metaTextId.startsWith('t-') ? metaTextId : '');
  if (excludedWorkIds.length > 0 && textCandidate && archiveMap && archiveMap.knownWorks.size > 0) {
    const resolvedWorks = deriveWorkIdsFromTextId(textCandidate, archiveMap, excludedWorkIds);
    const hasKnownWork = resolvedWorks.some((w) => archiveMap.knownWorks.has(w))
      || (typeof meta?.workId === 'string' && archiveMap.knownWorks.has(meta.workId));
    if (!hasKnownWork) {
      return {
        ref: textCandidate,
        kind: 'text',
        label: textCandidate,
        reason: `Could not verify owning book for "${textCandidate}" while private books are excluded.`,
      };
    }
  }

  return null;
}

/** Whether something was written down after `since`, in ms. when: a time, or only a day, and then a later day counts. */
function isAfter(when, since) {
  if (typeof when !== 'string') return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(when) ? when > todayIso(new Date(since)) : Date.parse(when) > since;
}

/**
 * A private note or folder by a name it had before, or what lies in such a folder. When something else has that name
 * now, a reference means that; but one that was kept from before (`{ kept: true, at }`) means the private one.
 */
function matchFormer(ref, archiveMap, { kept = false, at = null } = {}) {
  const [, kind, rel] = /^(note|note-folder):(.+)/is.exec(ref || '') || [];
  if (!rel || !archiveMap?.former?.size) return null;
  const ways = [];
  for (const its of new Set([rel, withoutPlace(rel), rel.split('#')[0]])) { // a `#` is part of a name, or begins a place in the note
    const parts = sameName(its).split('/');
    ways.push(`${kind.toLowerCase()}:${parts.join('/')}`, ...(kind === 'note' ? [`note:${parts.join('/')}.md`] : []));
    for (let i = parts.length - 1; i > 0; i--) ways.push(`note-folder:${parts.slice(0, i).join('/')}`);
  }
  const means = (its) => its && (!its.here || (kept && !isAfter(at, its.at)));
  return ways.some((way) => means(archiveMap.former.get(way))) ? { ref, kind: kind === 'note' ? 'linked-note' : 'note-folder', label: '', former: true } : null;
}

/** The title and the words of an entry, read once for each map. */
const entriesRead = new WeakMap();
function readEntry(dir, entry) {
  if (!entriesRead.has(entry)) {
    let read = null;
    try {
      const { fm, body } = parseFrontMatter(readFileSync(path.join(dir, entry.file), 'utf8').replace(/^\uFEFF/, ''));
      read = { title: entryTitle(fm, path.basename(entry.file, '.md')), body, has: excerptsOf(body) };
    } catch {}
    entriesRead.set(entry, read);
  }
  return entriesRead.get(entry);
}

/**
 * The same for a `ref` that was written down before: what an agent remembers, or an earlier turn. An entry whose file
 * has no `id` is known by its day, so the entry that has this id now may not be the one that was meant. Its words show
 * whether it is: those quoted from it (`meta.quote`), or the excerpt that was sent (`meta.sent`, `{ text, title }`). When
 * another of that day is private, nothing else does. `meta.at` is when it was written down: a note may have the name now
 * that a private one had then.
 */
export function matchKept(exclusionsData, ref, meta = {}, archiveMap = null) {
  const hit = matchExclusion(exclusionsData, ref, meta, archiveMap) || matchFormer(normalizeRef(ref), archiveMap, { kept: true, at: meta.at });
  const id = normalizeRef(ref).split(/[:#]/)[0];
  const day = /^h-\d{4}-\d{2}-\d{2}(?=-|$)/.exec(id)?.[0];
  const { carried, given, dir } = archiveMap?.entries || {};
  if (hit || !day || !given) return hit;
  // One with an `id` in its file has always had that, unless this one got its own when it had it already.
  const own = carried.has(id);
  const ofDay = (x) => x === day || x.startsWith(`${day}-`);
  let other = exclusionsData.items.find((x) => ofDay(x.was || x.ref) && (own ? x.files || x.was : !carried.has(x.ref))) || null;
  const { sent } = meta;
  const words = String((sent ? sent.text : meta.quote) ?? '').trim();
  const has = (entry) => entry && (sent ? entry.has(words) : locateQuote(entry.body, words));
  // Words that a private one of that day has too do not show which was meant.
  let both = false;
  for (const [at, one] of given) {
    if (other && (both || !words)) break;
    if (at === id || (own && !one.long) || !(ofDay(at) || one.date === day.slice(2) || one.file.startsWith(day.slice(2)))) continue;
    const shut = matchExclusion(exclusionsData, at, { kind: 'memory' }, archiveMap);
    if (!shut) continue;
    other ||= shut;
    both ||= Boolean(words && has(readEntry(dir, one)));
  }
  if (!words) return other;
  const entry = given.has(id) ? readEntry(dir, given.get(id)) : null;
  // A search may have found it by its title, and then that is all that was sent: under its day and its title.
  const plain = (t) => foldQuote(t).folded.trim().toLowerCase();
  const byTitle = sent && plain(` · ${sent.title || ''}`).endsWith(plain(` · ${words}`));
  if (byTitle && entry && plain(words) === plain(entry.title)) return null;
  const its = !byTitle && has(entry);
  // One that is gone may have been private only because all your days are. Then words that are not in this one tell.
  if (!other && !its) return matchExclusion({ ...exclusionsData, allow: [] }, id, { kind: 'memory' }, archiveMap);
  return its && !both && isLongEnoughToQuote(words) ? null : other;
}

/**
 * Check whether an agent memory entry is excluded — either directly by its id / all:agent-memory,
 * or indirectly because its target, evidence, or sources cite an excluded book, memory, or note.
 */
export function isMemoryEntryExcluded(exclusionsData, mem, archiveMap = null) {
  if (!mem || typeof mem !== 'object') return null;
  const items = Array.isArray(exclusionsData?.items) ? exclusionsData.items : [];
  if (items.length === 0) return null;

  if (mem.id) {
    const direct = matchExclusion(exclusionsData, mem.id, { kind: 'agent-memory' }, archiveMap);
    if (direct) return direct;
  }
  if (typeof mem.target === 'string' && mem.target.trim()) {
    const said = [mem.evidence, mem.sources].flatMap((list) => (Array.isArray(list) ? list : []))
      .filter((x) => typeof x?.quote === 'string' && resolveAnchorRef(x) === mem.target.trim())
      .map((x) => x.quote).sort((a, b) => b.length - a.length);
    const targetHit = matchKept(exclusionsData, mem.target, { quote: said[0], at: mem.created }, archiveMap);
    if (targetHit) return targetHit;
  }
  if (Array.isArray(mem.evidence)) {
    for (const ev of mem.evidence) {
      if (!ev || typeof ev !== 'object') continue;
      const evRef = resolveAnchorRef(ev);
      if (evRef || ev.workId || ev.textId || ev.manuscriptId) {
        const hit = matchKept(
          exclusionsData,
          evRef,
          { workId: ev.workId, textId: ev.textId, manuscriptId: ev.manuscriptId, quote: ev.quote, at: mem.created },
          archiveMap
        );
        if (hit) return hit;
      }
    }
  }
  if (Array.isArray(mem.sources)) {
    for (const src of mem.sources) {
      if (!src || typeof src !== 'object') continue;
      const srcRef = resolveAnchorRef(src);
      if (srcRef || src.workId || src.textId || src.manuscriptId) {
        const hit = matchKept(
          exclusionsData,
          srcRef,
          { workId: src.workId, textId: src.textId, manuscriptId: src.manuscriptId, quote: src.quote, at: mem.created },
          archiveMap
        );
        if (hit) return hit;
      }
    }
  }
  return null;
}

export async function isExcluded(archiveDir, ref, meta = {}) {
  const exclusions = await exclusionsForAgents(archiveDir);
  if (exclusions.unreadable) return true;
  if (exclusions.items.length === 0) return false;
  const archiveMap = await loadArchiveExclusionMap(archiveDir);
  return Boolean(matchExclusion(exclusions, ref, meta, archiveMap));
}

/**
 * Partition candidate outbound items into { allowed, excluded } using privacy/exclusions.json.
 */
export async function filterOutboundItems(archiveDir, items = []) {
  const exclusions = await exclusionsForAgents(archiveDir);
  if (exclusions.unreadable) {
    const reason = exclusions.reason || 'Your privacy rules could not be read right now, so nothing is sent to agents.';
    return { allowed: [], excluded: items.map((item) => ({ ...item, reason })) };
  }
  const archiveMap = exclusions.items.length > 0 ? await loadArchiveExclusionMap(archiveDir) : null;
  const allowed = [];
  const excluded = [];

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue;
    const hit = matchExclusion(
      exclusions,
      item.ref || item.textId || '',
      {
        workId: item.workId,
        textId: item.textId,
        manuscriptId: item.manuscriptId,
        kind: item.kind,
      },
      archiveMap
    );
    if (hit) {
      excluded.push({
        ref: item.ref || item.textId || hit.ref,
        matchedExclusion: hit.ref,
        title: item.title || hit.label || item.ref || '',
        reason: hit.reason || `Marked never to be sent (${hit.label || hit.ref}).`,
      });
    } else {
      allowed.push(item);
    }
  }

  return { allowed, excluded, exclusions };
}

/**
 * Build a dry-run disclosure preview of exactly what passages and memory items
 * would leave the machine before any agent call is made.
 */
/**
 * What has to be opened for a question about `ref` that the rule on `hit` holds back: the whole draft and not one chapter
 * of it, the book, and of notes and days only the one that was asked about, not another it may be a copy of.
 */
function toOpen(ref, hit) {
  if (/^(note|h-)/.test(ref)) return ref;
  if (!/^all:/.test(hit)) return hit;
  return ref.startsWith('ms-') ? ref.split(/[/:]/)[0] : ref;
}

const CJK_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const WORD_CHAR = /[\p{L}\p{N}]/u;

function stripMarkdownToScreen(text) {
  let s = String(text || '');
  s = s.replace(/<!--|-->|%{2,}/g, ' ');
  s = s.replace(/!?\[\[(?:[^[\]|]*\|)?([^[\]|]*)\]\]/g, '$1');
  s = s.replace(/\[\^[^[\]]*\]/g, '');
  s = s.replace(/!?\[([^[\]]*)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^[\]]*\])/g, '$1');
  s = s.replace(/<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?>/gi, '');
  s = s.replace(/\\([^\p{L}\p{N}\s])/gu, '$1');
  s = s.replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]*|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/gm, '');
  s = s.replace(/==/g, '').replace(/[*_~`]/g, '');
  return s
    .replaceAll('\u00ad', '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function normalizeQuotePiece(raw) {
  return stripMarkdownToScreen(raw).replace(/ ?…$/, '').replace(/^[.,;:!?…。！？]+|[.,;:!?…。！？]+$/g, '').trim();
}

function isCheckablePiece(p) {
  if (!p || p.length < 3) return false;
  if (/\d/.test(p)) return true;
  if (CJK_SCRIPT.test(p)) return p.length >= 3;
  const tokens = p.match(/[\p{L}\p{N}]+/gu) || [];
  if (tokens.length >= 2) return p.length >= 4;
  if (tokens.length === 1) return tokens[0].length >= 4 && !STOP_WORDS.has(tokens[0]);
  return false;
}

function containsPiece(haystack, piece) {
  if (!haystack || !piece) return false;
  if (piece.length >= 12 || CJK_SCRIPT.test(piece)) return haystack.includes(piece);
  const startWord = WORD_CHAR.test(piece[0]);
  const endWord = WORD_CHAR.test(piece[piece.length - 1]);
  let at = 0;
  while ((at = haystack.indexOf(piece, at)) !== -1) {
    const beforeOk = !startWord || at === 0 || !WORD_CHAR.test(haystack[at - 1]);
    const end = at + piece.length;
    const afterOk = !endWord || end >= haystack.length || !WORD_CHAR.test(haystack[end]);
    if (beforeOk && afterOk) return true;
    at += 1;
  }
  return false;
}

function unmatchedQuotePieces(rawQuote, openTexts) {
  const full = stripMarkdownToScreen(rawQuote).replace(/ ?…$/, '').trim();
  if (!full) return [];
  const inOpen = (p) => openTexts.some((t) => t.includes(p));
  if (inOpen(full)) return [];
  const fullClean = normalizeQuotePiece(rawQuote);
  if (fullClean && inOpen(fullClean)) return [];

  const seen = new Set();
  const out = [];
  const add = (rawPart) => {
    const p = normalizeQuotePiece(rawPart);
    if (!p || seen.has(p) || !isCheckablePiece(p) || inOpen(p)) return;
    seen.add(p);
    out.push(p);
  };

  if (fullClean) add(fullClean);
  for (const para of String(rawQuote || '').split(/\r?\n[ \t]*\r?\n+/)) {
    add(para);
    for (const line of para.split(/\r?\n+/)) {
      add(line);
      for (const sent of line.split(/(?<=[.!?…;])\s+|(?<=[。！？])/)) {
        add(sent);
      }
    }
  }
  return out;
}

function canvasCardText(raw) {
  try {
    const { nodes, edges } = JSON.parse(String(raw || '').replace(/^\uFEFF/, ''));
    return [...(nodes || []), ...(edges || [])].flatMap((x) => [x?.text, x?.label]).filter((s) => typeof s === 'string').join('\n\n');
  } catch {
    return String(raw || '');
  }
}

async function readBookTextsForRef(archiveDir, workId, textFilter, blockFilter, exclusions, archiveMap) {
  const parts = [];
  const textDir = safeResolve(archiveDir, 'books', workId, 'text');
  const files = (await fs.readdir(textDir).catch(() => [])).filter((f) => f.endsWith('.json')).sort(naturalSort);
  for (const f of files) {
    const doc = await readJsonIfExists(safeResolve(textDir, f), null).catch(() => null);
    if (!doc) continue;
    if (textFilter && doc.id !== textFilter) continue;
    for (const b of doc.blocks || []) {
      if (!b?.id) continue;
      if (blockFilter && b.id !== blockFilter) continue;
      if (exclusions && matchExclusion(exclusions, b.id, { workId, textId: doc.id, kind: 'block' }, archiveMap)) continue;
      parts.push(bookWords(b));
    }
    for (const fn of doc.footnotes || []) {
      if (!fn?.id) continue;
      if (blockFilter && fn.id !== blockFilter && fn.block !== blockFilter) continue;
      if (exclusions && matchExclusion(exclusions, fn.id, { workId, textId: doc.id, kind: 'block' }, archiveMap)) continue;
      parts.push(Array.isArray(fn.paragraphs) ? fn.paragraphs.join(' ') : String(fn.text || ''));
    }
  }
  return parts;
}

async function loadOpenPlaceTexts(archiveDir, places, exclusions, archiveMap) {
  if (!places?.length) return [];
  const texts = [];
  const bookParts = [];
  let loadedEntries = archiveMap?.entries || null;
  const getEntries = async () => {
    if (!loadedEntries) {
      loadedEntries = await idsOfEntries(safeResolve(archiveDir, 'memory', 'yours')).catch(() => null);
    }
    return loadedEntries;
  };

  for (const { ref } of places) {
    if (!ref) continue;
    const foot = archiveMap?.anchorFootnotes?.get(ref);
    if (foot) bookParts.push(foot.text || '');
    const blk = archiveMap?.anchorBlocks?.find((b) => b?.id === ref);
    if (blk) bookParts.push(bookWords(blk));

    if (ref.startsWith('note:')) {
      const rel = withoutPlace(ref.slice(5));
      if (rel && plainRef(rel)) {
        const raw = await fs.readFile(safeResolve(archiveDir, 'memory', 'notes', rel), 'utf8').catch(() => '');
        if (raw) {
          const { fm, body } = /\.canvas$/i.test(rel) ? { fm: null, body: raw } : parseFrontMatter(raw);
          const title = fm && typeof fm.title === 'string' ? fm.title : '';
          const openBody = openFile(rel, body);
          const combined = [title ? given(title) : '', openBody].filter(Boolean).join('\n\n');
          if (combined) texts.push(stripMarkdownToScreen(combined));
        }
      }
    } else if (ref.startsWith('h-')) {
      const entries = await getEntries();
      const file = entries?.given?.get(ref)?.file;
      if (file) {
        const raw = await fs.readFile(safeResolve(archiveDir, 'memory', 'yours', file), 'utf8').catch(() => '');
        if (raw) {
          const { fm, body } = parseFrontMatter(raw);
          const combined = given([entryTitle(fm, file.replace(/\.md$/i, '')), body].filter(Boolean).join('\n\n'));
          if (combined) texts.push(stripMarkdownToScreen(combined));
        }
      }
    } else if (ref.startsWith('ms-')) {
      const [msId, rest] = ref.split('/');
      const chNum = rest ? Number.parseInt(String(rest).split(':')[0], 10) : null;
      if (msId && plainRef(msId)) {
        const msDir = safeResolve(archiveDir, 'manuscripts', msId);
        const meta = await readJsonIfExists(safeResolve(msDir, 'manuscript.json'), null).catch(() => null);
        if (meta) {
          if (!Number.isInteger(chNum)) {
            const head = given([meta.title, meta.premise, meta.synopsis].filter(Boolean).join('\n\n'));
            if (head) texts.push(stripMarkdownToScreen(head));
          }
          for (const ch of Array.isArray(meta.chapters) ? meta.chapters : []) {
            if (Number.isInteger(chNum) && ch.n !== chNum) continue;
            const chRef = `${msId}/${String(ch.n).padStart(2, '0')}`;
            if (!Number.isInteger(chNum) && matchExclusion(exclusions, chRef, { manuscriptId: msId, kind: 'chapter' }, archiveMap)) continue;
            const raw = ch?.file ? await fs.readFile(safeResolve(msDir, ch.file), 'utf8').catch(() => '') : '';
            const combined = given([ch.title, ch.summary, raw].filter(Boolean).join('\n\n'));
            if (combined) texts.push(stripMarkdownToScreen(combined));
          }
        }
      }
    } else if (ref.startsWith('a-')) {
      const ann = archiveMap?.annotationToWork?.get(ref);
      if (ann?.workId) {
        const raw = await fs.readFile(safeResolve(archiveDir, 'notes', `${ann.workId}.jsonl`), 'utf8').catch(() => '');
        for (const line of raw.split(/\r?\n/)) {
          if (!line.includes(ref)) continue;
          try {
            const obj = JSON.parse(line);
            if (obj?.id === ref) {
              const combined = [given(obj.note || ''), obj.quote || ''].filter(Boolean).join('\n\n');
              if (combined) texts.push(stripMarkdownToScreen(combined));
              break;
            }
          } catch {}
        }
      }
    } else if (ref.startsWith('w-')) {
      bookParts.push(...await readBookTextsForRef(archiveDir, ref, null, null, exclusions, archiveMap));
    } else if (!foot && !blk && !ref.startsWith('all:')) {
      const textId = ref.split(/[:#]/)[0];
      const workId = archiveMap?.textToWork?.get(textId) || deriveWorkIdsFromTextId(textId, archiveMap, [])[0] || null;
      if (workId) {
        const blockFilter = /[:#]/.test(ref) ? ref : null;
        bookParts.push(...await readBookTextsForRef(archiveDir, workId, textId, blockFilter, exclusions, archiveMap));
      }
    }
  }
  if (bookParts.length > 0) texts.push(stripMarkdownToScreen(bookParts.join(' ')));
  return texts;
}

async function findQuoteInExcluded(archiveDir, exclusions, archiveMap, pieces) {
  if (!pieces?.length) return null;
  const matches = (raw) => {
    if (!raw) return false;
    const screen = stripMarkdownToScreen(raw);
    return pieces.some((p) => containsPiece(screen, p));
  };
  const checkedBooks = new Set();
  const checkedMs = new Set();
  let checkedAllNotes = false;
  let checkedAllDays = false;
  let checkedAllAnnotations = false;
  let loadedEntries = archiveMap?.entries || null;
  const getEntries = async () => {
    if (!loadedEntries) {
      loadedEntries = await idsOfEntries(safeResolve(archiveDir, 'memory', 'yours')).catch(() => null);
    }
    return loadedEntries;
  };

  const checkTextFile = async (workId, filePath, blockFilter = null, ruleHit = null) => {
    const doc = await readJsonIfExists(filePath, null).catch(() => null);
    if (!doc) return null;
    for (const b of doc.blocks || []) {
      if (!b?.id) continue;
      if (blockFilter && b.id !== blockFilter) continue;
      const hit = ruleHit || matchExclusion(exclusions, b.id, { workId, textId: doc.id, kind: 'block' }, archiveMap);
      if (hit && matches(bookWords(b))) return hit;
    }
    for (const fn of doc.footnotes || []) {
      if (!fn?.id) continue;
      const fnText = Array.isArray(fn.paragraphs) ? fn.paragraphs.join(' ') : String(fn.text || '');
      const hit = ruleHit || matchExclusion(exclusions, fn.id, { workId, textId: doc.id, kind: 'block' }, archiveMap);
      if (hit && matches(fnText)) return hit;
    }
    return null;
  };
  const checkWork = async (workId, textFilter = null, blockFilter = null) => {
    const key = `${workId}|${textFilter || ''}|${blockFilter || ''}`;
    if (checkedBooks.has(key)) return null;
    checkedBooks.add(key);
    const textDir = safeResolve(archiveDir, 'books', workId, 'text');
    const files = (await fs.readdir(textDir).catch(() => [])).filter((f) => f.endsWith('.json'));
    for (const f of files) {
      const fp = safeResolve(textDir, f);
      const doc = await readJsonIfExists(fp, null).catch(() => null);
      if (!doc) continue;
      if (textFilter && doc.id !== textFilter) continue;
      const hit = await checkTextFile(workId, fp, blockFilter);
      if (hit) return hit;
    }
    return null;
  };
  const checkNoteText = (rel, raw) => matches(/\.canvas$/i.test(rel) ? canvasCardText(raw) : raw);
  const checkNotesDir = async (relFolder) => {
    if ((!relFolder || relFolder === '.') && checkedAllNotes) return null;
    if (!relFolder || relFolder === '.') checkedAllNotes = true;
    const root = safeResolve(archiveDir, 'memory', 'notes');
    const start = relFolder && relFolder !== '.' ? safeResolve(root, relFolder) : root;
    const queue = [start];
    while (queue.length) {
      const cur = queue.shift();
      const ents = await fs.readdir(cur, { withFileTypes: true }).catch(() => []);
      for (const ent of ents) {
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) {
          if (!ent.name.startsWith('.')) queue.push(full);
        } else if (ent.isFile() && /\.(?:md|markdown|txt|canvas)$/i.test(ent.name)) {
          const rel = path.relative(root, full).split(path.sep).join('/');
          const hit = matchExclusion(exclusions, `note:${rel}`, { kind: 'linked-note' }, archiveMap);
          if (!hit) continue;
          const raw = await fs.readFile(full, 'utf8').catch(() => '');
          if (raw && checkNoteText(rel, raw)) return hit;
        }
      }
    }
    return null;
  };
  const checkDays = async (fallbackRule) => {
    if (checkedAllDays) return null;
    checkedAllDays = true;
    const memDir = safeResolve(archiveDir, 'memory', 'yours');
    const hasDayAllow = exclusions.allow.some((x) => x.ref.startsWith('h-'));
    const entries = hasDayAllow ? await getEntries() : null;
    const fileToId = entries ? new Map([...entries.given].map(([id, { file }]) => [file, id])) : null;
    const mapWithEntries = entries ? { ...archiveMap, entries } : archiveMap;
    for (const f of (await fs.readdir(memDir).catch(() => [])).filter((x) => x.endsWith('.md'))) {
      const id = fileToId?.get(f);
      const hit = id ? matchExclusion(exclusions, id, { kind: 'memory' }, mapWithEntries) : fallbackRule;
      if (!hit) continue;
      const raw = await fs.readFile(safeResolve(memDir, f), 'utf8').catch(() => '');
      if (raw && matches(raw)) return hit;
    }
    return null;
  };
  const checkManuscript = async (msId, chWanted, fallbackRule) => {
    const key = `${msId}|${Number.isInteger(chWanted) ? chWanted : ''}`;
    if (checkedMs.has(key)) return null;
    checkedMs.add(key);
    if (!plainRef(msId)) return null;
    const msDir = safeResolve(archiveDir, 'manuscripts', msId);
    const meta = await readJsonIfExists(safeResolve(msDir, 'manuscript.json'), null).catch(() => null);
    if (meta) {
      if (!Number.isInteger(chWanted)) {
        const msHit = matchExclusion(exclusions, msId, { manuscriptId: msId, kind: 'manuscript' }, archiveMap) || fallbackRule;
        if (msHit && matches([meta.title, meta.premise, meta.synopsis].filter(Boolean).join('\n\n'))) return msHit;
      }
      for (const ch of Array.isArray(meta.chapters) ? meta.chapters : []) {
        if (Number.isInteger(chWanted) && ch.n !== chWanted) continue;
        if (!ch?.file) continue;
        const chRef = `${msId}/${String(ch.n).padStart(2, '0')}`;
        const hit = matchExclusion(exclusions, chRef, { manuscriptId: msId, kind: 'chapter' }, archiveMap) || (Number.isInteger(chWanted) ? fallbackRule : null);
        if (!hit) continue;
        const raw = await fs.readFile(safeResolve(msDir, ch.file), 'utf8').catch(() => '');
        if (matches([ch.title, ch.summary, raw].filter(Boolean).join('\n\n'))) return hit;
      }
      return null;
    }
    // Damaged or missing manuscript.json: scan chapter markdown files without throwing.
    const msHit = matchExclusion(exclusions, msId, { manuscriptId: msId, kind: 'manuscript' }, archiveMap) || fallbackRule;
    if (!msHit) return null;
    for (const dir of [msDir, safeResolve(msDir, 'chapters')]) {
      for (const f of (await fs.readdir(dir).catch(() => [])).filter((x) => /\.(?:md|markdown|txt)$/i.test(x))) {
        const raw = await fs.readFile(safeResolve(dir, f), 'utf8').catch(() => '');
        if (raw && matches(raw)) return msHit;
      }
    }
    return null;
  };
  const checkAllManuscripts = async (fallbackRule) => {
    const msRoot = safeResolve(archiveDir, 'manuscripts');
    const dirs = (await fs.readdir(msRoot, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory());
    for (const d of dirs) {
      const hit = await checkManuscript(d.name, null, fallbackRule);
      if (hit) return hit;
    }
    return null;
  };
  const checkAllAnnotations = async (fallbackRule) => {
    if (checkedAllAnnotations) return null;
    checkedAllAnnotations = true;
    const notesDir = safeResolve(archiveDir, 'notes');
    for (const f of (await fs.readdir(notesDir).catch(() => [])).filter((x) => x.endsWith('.jsonl'))) {
      const workId = path.basename(f, '.jsonl');
      const raw = await fs.readFile(safeResolve(notesDir, f), 'utf8').catch(() => '');
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const obj = JSON.parse(line);
          if (!obj?.id) continue;
          const hit = matchExclusion(exclusions, obj.id, { workId: obj.workId || workId, textId: obj.textId, kind: 'note' }, archiveMap) || fallbackRule;
          if (hit && matches(`${obj.note || ''} ${obj.quote || ''}`)) return hit;
        } catch {}
      }
    }
    return null;
  };

  for (const ex of exclusions.items) {
    const ref = ex.ref;
    if (ref === 'all:archive') {
      const booksDir = safeResolve(archiveDir, 'books');
      for (const d of await fs.readdir(booksDir, { withFileTypes: true }).catch(() => [])) {
        if (d.isDirectory()) { const hit = await checkWork(d.name); if (hit) return hit; }
      }
      const hitNote = await checkNotesDir('.');
      if (hitNote) return hitNote;
      const hitMs = await checkAllManuscripts(ex);
      if (hitMs) return hitMs;
      const hitDay = await checkDays(ex);
      if (hitDay) return hitDay;
      const hitAnn = await checkAllAnnotations(ex);
      if (hitAnn) return hitAnn;
    } else if (ref.startsWith('w-')) {
      const hit = await checkWork(ref);
      if (hit) return hit;
    } else if (ref.startsWith('note:')) {
      const rel = ref.slice(5);
      if (plainRef(rel)) {
        const hit = matchExclusion(exclusions, ref, { kind: 'linked-note' }, archiveMap);
        if (hit) {
          const raw = await fs.readFile(safeResolve(archiveDir, 'memory', 'notes', rel), 'utf8').catch(() => '');
          if (raw && checkNoteText(rel, raw)) return hit;
        }
      }
    } else if (ref.startsWith('note-folder:')) {
      const rel = ref.slice('note-folder:'.length);
      if (plainRef(rel)) {
        const hit = await checkNotesDir(rel);
        if (hit) return hit;
      }
    } else if (ref === 'all:linked-notes' || ref === 'all:notes' || ref === 'all:memory') {
      const hit = await checkNotesDir('.');
      if (hit) return hit;
      if (ref === 'all:notes') {
        const hitAnn = await checkAllAnnotations(ex);
        if (hitAnn) return hitAnn;
      }
      if (ref === 'all:memory') {
        const hitDay = await checkDays(ex);
        if (hitDay) return hitDay;
      }
    } else if (ref.startsWith('h-')) {
      const memDir = safeResolve(archiveDir, 'memory', 'yours');
      const entries = await getEntries();
      const file = entries?.given?.get(ref)?.file;
      if (file) {
        const raw = await fs.readFile(safeResolve(memDir, file), 'utf8').catch(() => '');
        if (raw && matches(raw)) return ex;
      }
    } else if (ref === 'all:manuscripts') {
      const hit = await checkAllManuscripts(ex);
      if (hit) return hit;
    } else if (ref.startsWith('ms-')) {
      const msId = ref.split('/')[0];
      const chWanted = ref.includes('/') ? Number.parseInt(ref.split('/')[1].split(':')[0], 10) : null;
      const hit = await checkManuscript(msId, chWanted, ex);
      if (hit) return hit;
    } else if (ref.startsWith('a-')) {
      const ann = archiveMap?.annotationToWork?.get(ref);
      const wid = ann?.workId;
      if (wid) {
        const raw = await fs.readFile(safeResolve(archiveDir, 'notes', `${wid}.jsonl`), 'utf8').catch(() => '');
        for (const line of raw.split(/\r?\n/)) {
          try {
            const obj = JSON.parse(line);
            if (obj?.id === ref && matches(`${obj.note || ''} ${obj.quote || ''}`)) return ex;
          } catch {}
        }
      }
    } else if (!ref.startsWith('all:')) {
      const textId = ref.split(/[:#]/)[0];
      const workId = archiveMap?.textToWork?.get(textId) || deriveWorkIdsFromTextId(textId, archiveMap, [ref])[0] || null;
      if (workId) {
        const hit = await checkWork(workId, textId, ref.includes(':') ? ref : null);
        if (hit) return hit;
      }
    }
  }
  return null;
}

export async function previewOutbound(
  archiveDir,
  {
    agent = null,
    prompt = '',
    place = '',
    anchor = null,
    keptAnchor = null, // of a conversation from before: when it began
    contextItems = [],
    memoryEntries = [],
  } = {}
) {
  if (await settingsPending(path.resolve(archiveDir)).catch(() => true)) {
    return {
      allowed: false,
      blockedReason: SETTINGS_ARRIVING_MESSAGE,
      blockedRef: null,
      agent: agent || null,
      place: place || '',
      prompt: String(prompt || ''),
      willSend: [],
      excluded: [],
      totalChars: 0,
      estimatedTokens: 0,
    };
  }
  const exclusions = await exclusionsForAgents(archiveDir);
  if (exclusions.unreadable) {
    return {
      allowed: false,
      blockedReason: exclusions.reason || 'Your privacy rules could not be read right now, so nothing is sent to agents.',
      blockedRef: null,
      agent: agent || null,
      place: place || '',
      prompt: String(prompt || ''),
      willSend: [],
      excluded: [],
      totalChars: 0,
      estimatedTokens: 0,
    };
  }
  const first = resolveAnchorRef(anchor);
  const wantBlocks = Boolean(anchor?.quote && first && !/^(?:note|note-folder|all):|^ms-/.test(first) && first.includes(':'));
  const archiveMap = exclusions.items.length > 0 ? await loadArchiveExclusionMap(archiveDir, wantBlocks ? first : null) : null;
  const willSend = [];
  const excluded = [];
  let allowed = true;
  let blockedReason = null;
  let blockedRef = null; // what the question is about, when that is private: it can be opened where you asked

  if (anchor && typeof anchor === 'object') {
    const places = Array.isArray(anchor.refs)
      ? anchor.refs.map(normalizeRef).filter(Boolean).map(ref => ({ ref, textId: /^[^:#]+:/.test(ref) && !/^(?:note|note-folder|all):|^ms-/.test(ref) ? ref.split(':')[0] : anchor.textId }))
      : anchorPlaces(anchor, first, archiveMap);

    if (!places) {
      allowed = false;
      blockedReason = 'The whole passage could not be found.';
    } else if (places.length > 0) {
      for (const { ref: anchorRef, textId } of places) {
        const anchorHit = (keptAnchor ? matchKept : matchExclusion)(
          exclusions,
          anchorRef,
          {
            workId: anchor.workId,
            textId,
            manuscriptId: anchor.manuscriptId,
            kind: anchor.kind,
            quote: anchor.quote,
            at: keptAnchor,
          },
          archiveMap
        );
        if (anchorHit) {
          allowed = false;
          const targetName = anchor.title || anchorHit.label || anchorHit.ref;
          const reason = anchorHit.reason || `Marked never to be sent: ${targetName}. Remove it from private items to ask an agent about it.`;
          if (!blockedReason) blockedReason = reason;
          blockedRef ||= toOpen(anchorRef, anchorHit.ref);
          excluded.push({
            ref: anchorRef || anchorHit.ref,
            matchedExclusion: anchorHit.ref,
            title: targetName,
            reason,
          });
        } else {
          // Count the words once. Keep all their addresses with the question.
          const text = !anchor.refs && anchorRef !== first ? '' : String(anchor.quote || '');
          const inContext = Boolean(
            anchor.refs && !text && Array.isArray(contextItems) &&
            contextItems.some((it) => it && normalizeRef(it.ref || it.textId || '') === anchorRef)
          );
          if (!inContext) {
            willSend.push({
              ref: anchorRef || null,
              workId: anchor.workId || null,
              ...(textId ? { textId } : {}),
              ...(anchor.manuscriptId ? { manuscriptId: anchor.manuscriptId } : {}),
              kind: anchor.kind || inferKindFromRef(anchorRef),
              title: anchor.title || anchorRef || 'Anchored passage',
              text,
              excerpt: clipExcerpt(text),
              chars: text.length,
              sha256: sha256Hex(text),
              ...(Number.isInteger(anchor.start) ? { start: anchor.start } : {}),
              ...(Number.isInteger(anchor.end) ? { end: anchor.end } : {}),
            });
          }
        }
      }
    } else if (anchor.quote) {
      const text = String(anchor.quote);
      willSend.push({
        ref: null,
        workId: anchor.workId || null,
        kind: anchor.kind || 'item',
        title: anchor.title || 'Anchored passage',
        text,
        excerpt: clipExcerpt(text),
        chars: text.length,
        sha256: sha256Hex(text),
      });
    }

    if (allowed && exclusions.items.length > 0 && typeof anchor.quote === 'string' && anchor.quote.trim()) {
      const openTexts = await loadOpenPlaceTexts(archiveDir, places || [], exclusions, archiveMap);
      const pieces = unmatchedQuotePieces(anchor.quote, openTexts);
      if (pieces.length > 0) {
        const quoteHit = await findQuoteInExcluded(archiveDir, exclusions, archiveMap, pieces);
        if (quoteHit) {
          allowed = false;
          const targetName = quoteHit.label || quoteHit.ref;
          blockedReason = quoteHit.reason || `Marked never to be sent: ${targetName}. Remove it from private items to ask an agent about it.`;
          blockedRef ||= quoteHit.ref;
          excluded.push({
            ref: first || quoteHit.ref,
            matchedExclusion: quoteHit.ref,
            title: targetName,
            reason: blockedReason,
          });
        }
      }
    }
  }

  if (!allowed) willSend.length = 0;
  for (const item of Array.isArray(contextItems) ? contextItems : []) {
    if (!item || typeof item !== 'object') continue;
    const ref = normalizeRef(item.ref || item.textId || '');
    let hit = matchExclusion(
      exclusions,
      ref,
      {
        workId: item.workId,
        textId: item.textId,
        manuscriptId: item.manuscriptId,
        kind: item.kind,
      },
      archiveMap
    );
    if (!hit && Array.isArray(item.extraTargets)) {
      for (const extra of item.extraTargets) {
        const blk = normalizeRef(typeof extra === 'string' ? extra : extra?.block || '');
        if (!blk) continue;
        const ch = blk.startsWith('t-') ? blk.split(/[:#]/)[0] : item.textId;
        hit = matchExclusion(
          exclusions,
          blk,
          { workId: item.workId, textId: ch, kind: 'block' },
          archiveMap
        );
        if (hit) break;
      }
    }
    if (hit) {
      excluded.push({
        ref: ref || hit.ref,
        matchedExclusion: hit.ref,
        title: item.title || hit.label || ref,
        reason: hit.reason || `Marked never to be sent (${hit.label || hit.ref}).`,
      });
      continue;
    }
    const body = String(item.text || item.excerpt || '');
    willSend.push({
      ref: ref || null,
      workId: item.workId || null,
      ...(item.textId ? { textId: item.textId } : {}),
      ...(item.target ? { target: item.target } : {}),
      ...(Array.isArray(item.extraTargets) && item.extraTargets.length ? { extraTargets: item.extraTargets } : {}),
      ...(item.manuscriptId ? { manuscriptId: item.manuscriptId } : {}),
      ...(Array.isArray(item.turnIds) && item.turnIds.length ? { turnIds: item.turnIds } : {}),
      ...(Array.isArray(item.sources) && item.sources.length ? { sources: item.sources } : {}),
      ...(item.unknownSince ? { unknownSince: item.unknownSince } : {}),
      kind: item.kind || inferKindFromRef(ref),
      title: item.title || ref || 'Passage',
      text: body,
      excerpt: clipExcerpt(body),
      chars: body.length,
      sha256: sha256Hex(body),
      ...(Number.isInteger(item.start) ? { start: item.start } : {}),
      ...(Number.isInteger(item.end) ? { end: item.end } : {}),
    });
  }

  for (const mem of Array.isArray(memoryEntries) ? memoryEntries : []) {
    if (!mem || typeof mem !== 'object') continue;
    const hit = isMemoryEntryExcluded(exclusions, mem, archiveMap);
    if (hit) {
      excluded.push({
        ref: mem.id || hit.ref,
        matchedExclusion: hit.ref,
        title: mem.claim || mem.title || mem.id || 'Agent memory',
        reason: hit.reason || `Agent memory held back because it is marked private or cites ${hit.label || hit.ref}.`,
      });
      continue;
    }
    // What you once answered goes with it (agents/prompt.mjs).
    const body = [mem.claim || mem.text || mem.summary, mem.reply?.text && `Reader reply: ${String(mem.reply.text).replace(/\s*\n\s*/g, ' ')}`].filter(Boolean).join('\n');
    const evidenceRefs = [
      ...(typeof mem.target === 'string' && mem.target.trim() ? [mem.target.trim()] : []),
      ...(Array.isArray(mem.evidence) ? mem.evidence.map((ev) => (typeof ev?.ref === 'string' ? ev.ref.trim() : '')).filter(Boolean) : []),
    ];
    willSend.push({
      ref: mem.id || null,
      workId: null,
      ...(evidenceRefs.length ? { evidenceRefs } : {}),
      kind: `agent-memory:${mem.kind || 'entry'}`,
      title: mem.claim || mem.title || mem.question || mem.id || 'Agent memory',
      text: body,
      excerpt: clipExcerpt(body),
      chars: body.length,
      sha256: sha256Hex(body),
    });
  }

  const promptStr = String(prompt || '');
  const itemChars = willSend.reduce((acc, x) => acc + (x.chars || 0), 0);

  return {
    allowed,
    blockedReason,
    blockedRef,
    agent,
    place: String(place || ''),
    willSend,
    excluded,
    promptChars: promptStr.length,
    totalChars: promptStr.length + itemChars,
  };
}

async function readOutboundLines(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return raw
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((l) => l.trim().length > 0);
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

/**
 * Record an outbound transmission in <archive>/privacy/outbound.jsonl.
 * Uses cross-process locking and stores the full exact text + SHA-256 digest of every
 * passage sent so the person can inspect verbatim what left the machine.
 */
export async function recordOutbound(
  archiveDir,
  {
    agent,
    purpose = 'conversation',
    threadId = null,
    place = '',
    source = null,
    tool = null,
    query = null,
    project = null,
    folder = null,
    items = [],
    excluded = [],
    sources = null,
    humanSources = null,
    unknownSince = null,
    promptHash = null,
    anchorRef = null,
    promptChars = 0,
  } = {}
) {
  return withArchiveLock(archiveDir, 'privacy', async () => {
    const filePath = safeResolve(archiveDir, ...OUTBOUND_REL);
    const counterPath = safeResolve(archiveDir, ...OUTBOUND_COUNTER_REL);
    const lines = await readOutboundLines(filePath);
    const counters = (await readJsonIfExists(counterPath, {})) || {};

    let maxNum = Number.isInteger(counters.outbound) ? counters.outbound : 0;
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        const m = typeof obj?.id === 'string' ? /^out-(\d+)$/.exec(obj.id) : null;
        if (m) {
          const n = Number(m[1]);
          if (n > maxNum) maxNum = n;
        }
      } catch {}
    }

    const nextNum = maxNum + 1;
    const id = `out-${String(nextNum).padStart(4, '0')}`;
    const cleanItems = (Array.isArray(items) ? items : []).map((it) => {
      const fullText = typeof it.text === 'string' ? it.text : (typeof it.excerpt === 'string' ? it.excerpt : '');
      const chars = typeof it.chars === 'number' && Number.isFinite(it.chars) ? it.chars : fullText.length;
      return {
        ref: it.ref || null,
        ...(it.workId ? { workId: it.workId } : {}),
        ...(it.textId ? { textId: it.textId } : {}),
        ...(it.target ? { target: it.target } : {}),
        ...(Array.isArray(it.extraTargets) && it.extraTargets.length ? { extraTargets: it.extraTargets } : {}),
        ...(it.manuscriptId ? { manuscriptId: it.manuscriptId } : {}),
        ...(Array.isArray(it.turnIds) && it.turnIds.length ? { turnIds: it.turnIds } : {}),
        kind: it.kind || inferKindFromRef(it.ref || ''),
        title: typeof it.title === 'string' ? it.title : (it.ref || ''),
        text: fullText,
        excerpt: clipExcerpt(fullText),
        chars,
        sha256: typeof it.sha256 === 'string' ? it.sha256 : sha256Hex(fullText),
        ...(Number.isInteger(it.start) ? { start: it.start } : {}),
        ...(Number.isInteger(it.end) ? { end: it.end } : {}),
      };
    });

    const cleanExcluded = (Array.isArray(excluded) ? excluded : []).map((ex) => ({
      ref: ex.ref || null,
      matchedExclusion: ex.matchedExclusion || null,
      ...(typeof ex.title === 'string' && ex.title.trim() ? { title: ex.title.trim() } : {}),
      reason: typeof ex.reason === 'string' ? ex.reason : 'Marked never to be sent.',
    }));

    const itemChars = cleanItems.reduce((acc, x) => acc + x.chars, 0);
    const pChars = typeof promptChars === 'number' && Number.isFinite(promptChars) ? promptChars : 0;

    const record = {
      id,
      at: new Date().toISOString(),
      date: todayIso(),
      agent: String(agent || 'unknown'),
      purpose: String(purpose || 'conversation'),
      ...(threadId ? { threadId } : {}),
      place: String(place || ''),
      ...(source ? { source: String(source) } : {}),
      ...(tool ? { tool: String(tool) } : {}),
      ...(typeof query === 'string' && query.trim() ? { query: query.trim().slice(0, 240) } : {}),
      ...(typeof project === 'string' && project.trim() ? { project: project.trim().slice(0, 120) } : {}),
      ...(typeof folder === 'string' && folder ? { folder } : {}),
      items: cleanItems,
      excluded: cleanExcluded,
      ...(Array.isArray(sources) ? { sources } : {}),
      ...(Array.isArray(humanSources) ? { humanSources } : {}),
      ...(unknownSince ? { unknownSince } : {}),
      ...(typeof promptHash === 'string' && promptHash ? { promptHash } : {}),
      ...(typeof anchorRef === 'string' && anchorRef ? { anchorRef } : {}),
      promptChars: pChars,
      totalChars: pChars + itemChars,
    };

    await ensureDir(path.dirname(filePath));
    lines.push(JSON.stringify(record));
    await atomicWriteFile(filePath, lines.join('\n') + '\n', 'utf8');
    counters.outbound = nextNum;
    await atomicWriteJson(counterPath, counters);
    return record;
  });
}

/** What was written down as sent never left, because the agent did not start: the record says so, and why. */
export async function markUnsent(archiveDir, id, why) {
  return withArchiveLock(archiveDir, 'privacy', async () => {
    const filePath = safeResolve(archiveDir, ...OUTBOUND_REL);
    const lines = await readOutboundLines(filePath);
    const at = lines.findLastIndex((line) => { try { return JSON.parse(line)?.id === id; } catch { return false; } });
    if (at < 0) return;
    lines[at] = JSON.stringify({ ...JSON.parse(lines[at]), unsent: String(why || 'The agent did not start.').slice(0, 500) });
    await atomicWriteFile(filePath, lines.join('\n') + '\n', 'utf8');
  });
}

/**
 * List outbound transmission records, newest first.
 */
export async function listOutbound(archiveDir, { agent = null, threadId = null, source = null, folder = null, limit = 100, all = false } = {}) {
  const filePath = safeResolve(archiveDir, ...OUTBOUND_REL);
  const lines = await readOutboundLines(filePath);
  const records = [];
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (!obj || typeof obj !== 'object') continue;
      if (agent && obj.agent !== agent) continue;
      if (threadId && obj.threadId !== threadId) continue;
      if (source && obj.source !== source) continue;
      if (folder !== null && (obj.folder || '') !== folder) continue;
      records.push(obj);
    } catch {
      // Skip malformed line without breaking ledger inspection.
    }
  }
  records.reverse();
  if (all === true || limit === 0 || limit === Infinity) {
    return records;
  }
  const cap = Math.max(1, Math.min(1000, Number(limit) || 100));
  return records.slice(0, cap);
}
