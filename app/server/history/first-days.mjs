// The day on which each file came into the archive, as the daily copies in history/days/ tell it. Every copy says for each
// of its files since when it is there (`since`), worked out from all the copies before it, so that a day is still known
// when old copies are thinned out.
//
// `since` is 'YYYY-MM-DD', or 'before YYYY-MM-DD' when only that much is known: of what stands in the oldest copy, and of what
// is first seen in the copy after one that cannot be read. An older copy has no `since`: there its own day counts.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readChapterName } from '../manuscripts/paths.mjs';
import { readManifest } from '../notes/obsidian-scan.mjs';
import { todayIso } from '../fs-atomic.mjs';
import { nameThen } from './lives.mjs';

export const COPY = /^\d{4}-\d{2}-\d{2}.*\.json$/;
const SINCE = /^(?:before )?\d{4}-\d{2}-\d{2}$/;

const HOUR = 3_600_000;
/** The copy of a day, which the app makes by itself, has the day of your clock in its name; those that you make, UTC. */
const isOfItsDay = (name) => name[10] !== 'T';
const dayInName = (name) => Date.UTC(name.slice(0, 4), name.slice(5, 7) - 1, name.slice(8, 10));

/** When a copy was made. One that cannot be read says it in its name, or is the copy of its day, which is its last. */
function timeOf(name, rec) {
  const day = dayInName(name), at = Date.parse(rec?.at);
  // Clocks are up to fourteen hours before UTC and twelve behind it.
  if (at >= day - 14 * HOUR && at < day + 36 * HOUR) return at;
  const m = /^T(\d{2})-(\d{2})-(\d{2})/.exec(name.slice(10));
  return m ? day + m[1] * HOUR + m[2] * 60_000 + m[3] * 1000 : day + 24 * HOUR - 1;
}

/**
 * The copies among the files `names`, from the oldest to the newest, each as `[name, await read(name)]`: null for one that
 * cannot be read. Their time counts and not the names, which put a day's own copy before those that you made earlier that day.
 */
export async function* copiesInOrder(names, read) {
  let waiting = []; // read, but one with a later day in its name may have been made before
  async function* before(time) {
    waiting.sort((a, b) => a.at - b.at);
    while (waiting.length && waiting[0].at < time) {
      yield waiting.shift().copy;
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  for (const same of groupBy(names.filter((name) => COPY.test(name)).sort(), (name) => name.slice(0, 10)).values()) {
    yield* before(dayInName(same[0]) - 14 * HOUR);
    for (const name of same) {
      const rec = await read(name);
      waiting.push({ copy: [name, rec], at: timeOf(name, rec) });
    }
  }
  yield* before(Infinity);
}

/** 'YYYY-MM-DD' when a value starts with a real calendar day that is not still to come, else null. */
export function realDay(value, today = latestToday()) {
  if (typeof value !== 'string') return null;
  const m = /^[\s"'[]*(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(value);
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const at = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) return null;
  return day > today ? null : day;
}

/** Today by the clock or by UTC, whichever is later: records use one, daily copies the other. */
export function latestToday() {
  const now = new Date();
  const utc = now.toISOString().slice(0, 10);
  const local = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((n, i) => String(n).padStart(i ? 2 : 4, '0'))
    .join('-');
  return local > utc ? local : utc;
}

const CHAPTER = /^(manuscripts\/[^/]+)\/([^/]+\.md)$/i;

const chapterSlug = (rel) => rel.replace(/^.*\//, '').replace(/^\d+-/, '').toLowerCase();
const chapterNumber = (rel) => readChapterName(rel.replace(/^.*\//, '')).n;

/**
 * Follow the chapters of a draft from Obsidian from one copy to the next. Every import numbers them again by
 * their place, so a file's name may stand for another chapter than before. `before` and `now` are
 * Map(path -> sha256, null for a chapter without words: those are all alike); `origin` is
 * Map(path -> day or null) for everything seen so far. Gives the same for `now`; `day` is for chapters that
 * are really new. Whatever cannot be told is null.
 */
export function followChapters(before, now, origin, day) {
  const next = new Map([...now.keys()].map((rel) => [rel, null]));
  const old = new Map(before);
  const left = new Map(now);
  const join = (a, b) => {
    next.set(b, origin.get(a) ?? null);
    old.delete(a);
    left.delete(b);
  };
  /** Join what has the same mark on both sides, as long as only one on each side has it. */
  const joinBy = (mark) => {
    const byMark = (files) => {
      const out = new Map();
      for (const [rel, sha] of files) {
        const m = mark(rel, sha);
        if (m) out.set(m, out.has(m) ? null : rel);
      }
      return out;
    };
    const mine = byMark(left);
    for (const [m, a] of byMark(old)) if (a && mine.get(m)) join(a, mine.get(m));
  };
  // The same words under the same name; then under another place or another title, if the name is gone.
  joinBy((rel, sha) => sha && `${rel} ${sha}`);
  const renamed = (rel) => !(before.has(rel) && now.has(rel));
  joinBy((rel, sha) => sha && renamed(rel) && `${chapterSlug(rel)} ${sha}`);
  joinBy((rel, sha) => sha && renamed(rel) && chapterNumber(rel) !== null && `${chapterNumber(rel)} ${sha}`);
  // The name stands for other words now, and its old words stand under the same title at another number:
  // moved, or begun from the same words. That cannot be told, so neither gets a day.
  const unsure = new Set();
  for (const [a, sha] of old) {
    if (!sha || !left.has(a)) continue;
    for (const [b, there] of left) if (b !== a && there === sha && chapterSlug(b) === chapterSlug(a)) unsure.add(a).add(b);
  }
  for (const rel of unsure) {
    old.delete(rel);
    left.delete(rel);
  }
  // The same name with other words is the same chapter, unless one with its title came, went or moved.
  const moved = new Set();
  for (const rel of old.keys()) if (!left.has(rel)) moved.add(chapterSlug(rel));
  for (const rel of left.keys()) if (!old.has(rel)) moved.add(chapterSlug(rel));
  joinBy((rel) => !moved.has(chapterSlug(rel)) && rel);
  // What remains is new only if no chapter is missing that it could be, and its name was never used.
  if (old.size === 0) for (const rel of left.keys()) if (!origin.has(rel)) next.set(rel, day);
  return next;
}

/**
 * The folders of the drafts that came from Obsidian, or null when the record of imports cannot be read and
 * any draft may be one.
 */
export async function draftsFromObsidian(archiveDir) {
  let manifest;
  try {
    manifest = await readManifest(archiveDir);
  } catch {
    return null;
  }
  const dirs = new Set();
  for (const vault of Object.values(manifest.vaults)) {
    for (const id of Object.values((vault && vault.manuscriptsByFolder) || {})) dirs.add(`manuscripts/${id}`);
    for (const f of Object.values((vault && vault.files) || {})) {
      const m = f && f.action === 'manuscript' && CHAPTER.exec(f.destRelPath || '');
      if (m) dirs.add(m[1]);
    }
  }
  return dirs;
}

/** The folder of the draft a chapter stands in, else null. */
const folderOf = (rel) => (rel.startsWith('manuscripts/') && CHAPTER.exec(rel)?.[1]) || null;
const dayOf = (since) => since.slice(-10);
/** What came before a day is older than what came on it. */
const isEarlier = (a, b) => dayOf(a) < dayOf(b) || (dayOf(a) === dayOf(b) && a.length > b.length);
const baseName = (rel) => rel.replace(/^.*\//, '').toLowerCase();
const inMemory = (rel) => /^memory\/.*\.(?:md|txt)$/i.test(rel);
export const printOf = (f) => (f.size === 0 || (f.words === 0 && /\.(?:md|txt)$/i.test(f.path)) ? null : f.sha256);
/** What a file is known by under another name. Those without words are all alike. A chapter stays in its draft. */
function wordsOf(rel, sha) {
  if (sha === null) return inMemory(rel) ? 'nothing' : null;
  return sha ? `${folderOf(rel) || ''} ${sha}` : null;
}

/** A chapter's file gets a new name with a new title, but its number is its own for good: the app gives it to no other. */
const numbered = (rel) => {
  const dir = folderOf(rel);
  return dir && chapterNumber(rel) !== null ? `${dir}/#${chapterNumber(rel)}` : rel;
};

function groupBy(items, mark) {
  const out = new Map();
  for (const x of items) {
    const m = mark(x);
    if (m == null) continue;
    if (out.has(m)) out.get(m).push(x);
    else out.set(m, [x]);
  }
  return out;
}

/**
 * Go through the copies from the oldest to the newest with `copy(name, record)` (null for one that cannot be read), then
 * ask with `now(files)`. Only the drafts in `renumbered` (null: all) are followed from copy to copy by their words.
 * `renamed`: Map(path -> the names that this note had, each with its time), for notes whose name says too little, as another
 * one had it, or they had another. Of these the first copy that has them under the name of its time counts.
 */
export function daysOfCopies(renumbered, renamed = new Map()) {
  const inFirst = new Map(); // a path in `renamed` -> since when, by the first copy that has it
  /** When it got its first name, after another note had left that; '' when nothing tells of another. */
  const begunAt = (names) => names.at(-1).since;
  const first = new Map(); // a path, or a draft's folder and a chapter's number -> { since, told }
  // The folder of a renumbered draft -> { last: Map(path -> sha256), origin: Map(path -> since), words: Map(path -> Map(sha256 -> since)) }
  const drafts = new Map();
  let last = new Map(); // the files of the copy before: path -> sha256
  let beginning = null;
  let afterGap = false;
  let latest = ''; // the day of the last copy that has your clock's

  const draftOf = (rel) => {
    const dir = folderOf(rel);
    return dir && (!renumbered || renumbered.has(dir)) ? dir : null;
  };
  /** The earliest day counts. What a copy says itself goes before what is only seen from where the copy stands. */
  function take(name, since, told) {
    const had = first.get(name);
    if (had && dayOf(had.since) < dayOf(since)) return;
    if (had && dayOf(had.since) === dayOf(since) && !(told && (!had.told || since !== dayOf(since)))) return;
    first.set(name, { since, told });
  }
  /** Two chapters with one number were made on two computers: only the name tells them apart. */
  function namesOf(files) {
    const many = groupBy([...files.keys()].filter(folderOf), numbered);
    return (rel, former) => [many.get(numbered(rel))?.length > 1 ? rel : numbered(rel), ...(former?.get(rel) || [])];
  }
  function known(names) {
    let best = null;
    for (const name of names) {
      const since = first.get(name)?.since;
      if (since && (!best || dayOf(since) < dayOf(best))) best = since;
    }
    return best;
  }

  /** Since when the chapters `now` of a renumbered draft are there; null for one that may be new or not. */
  function followDraft(dir, now, fresh) {
    const draft = drafts.get(dir) || { last: new Map(), origin: new Map(), words: new Map() };
    const out = followChapters(draft.last, now, draft.origin, fresh);
    // One that was not in the copy before may have been in an earlier one, of another computer: with the same words it is that.
    for (const [rel, sha] of now) {
      const since = !draft.last.has(rel) && sha && draft.words.get(rel)?.get(sha);
      if (since && (!out.get(rel) || isEarlier(since, out.get(rel)))) out.set(rel, since);
    }
    return out;
  }
  /** Whether a chapter may be an older one that was gone from the last copy: it has its name, or its words and its number or title. */
  function mayBeOlder(dir, rel, sha, since) {
    const draft = drafts.get(dir);
    if (!draft || draft.last.has(rel)) return false;
    for (const [name, words] of draft.words) {
      const alike = name === rel || (sha && words.has(sha) && (chapterSlug(name) === chapterSlug(rel) || (chapterNumber(rel) !== null && chapterNumber(name) === chapterNumber(rel))));
      if (alike && [...words.values()].some((was) => isEarlier(was, since))) return true;
    }
    return false;
  }

  /** Map(path -> since) for `files`, Map(path -> sha256 or null). `fresh` is for what is new, `unsure` for what may be. */
  function follow(files, { fresh, unsure, former, isGone }) {
    const out = new Map();
    const inDrafts = new Map();
    const strangers = [];
    const names = namesOf(files);
    for (const [rel, sha] of files) {
      const dir = draftOf(rel);
      if (dir) {
        if (!inDrafts.has(dir)) inDrafts.set(dir, new Map());
        inDrafts.get(dir).set(rel, sha);
        continue;
      }
      const since = known(names(rel, former));
      if (since) out.set(rel, since);
      else strangers.push(rel);
    }

    // Words nobody has seen under this name, and the same words are gone from another: moved, or it has a new name.
    const came = groupBy(strangers, (rel) => wordsOf(rel, files.get(rel)));
    const cameNames = new Set(strangers.filter(inMemory).map(baseName));
    const nobody = strangers.length === 0;
    const went = groupBy(nobody ? [] : [...last.keys()].filter((rel) => !draftOf(rel) && came.has(wordsOf(rel, last.get(rel))) && isGone(rel)), (rel) => wordsOf(rel, last.get(rel)));
    const wentNames = new Set(nobody ? [] : [...last.keys()].filter((rel) => inMemory(rel) && cameNames.has(baseName(rel)) && isGone(rel)).map(baseName));
    for (const rel of strangers) {
      const words = wordsOf(rel, files.get(rel));
      const from = went.get(words) || [];
      if (from.length === 1 && came.get(words).length === 1 && files.get(rel)) out.set(rel, known([numbered(from[0])]) || unsure);
      // One of several alike, or moved and written in between two copies: that cannot be told from a new one.
      else out.set(rel, from.length > 0 || (inMemory(rel) && wentNames.has(baseName(rel))) ? unsure : fresh);
    }

    for (const [dir, now] of inDrafts) {
      for (const [rel, since] of followDraft(dir, now, fresh)) out.set(rel, since || unsure);
    }
    return out;
  }

  // The days in the copies are of your clock or of UTC. What was not there yet in the copy of a day is not older than that
  // day, and what is there in it is not newer.
  const notBefore = (day) => (day < latest ? latest : day);
  const notAfter = (name, day, since) => (day && isOfItsDay(name) && dayOf(since) > day ? (since.length > 10 ? `before ${day}` : day) : since);

  return {
    copy(name, rec) {
      const day = realDay(rec?.day) || realDay(name);
      const label = day || name.slice(0, 10);
      if (!beginning || label < beginning) beginning = label;
      if (!rec || !Array.isArray(rec.files)) {
        afterGap = true;
        return;
      }
      const files = new Map();
      const told = new Map();
      for (const f of rec.files) {
        if (!f || typeof f.path !== 'string') continue;
        const rel = f.path.normalize('NFC');
        files.set(rel, printOf(f));
        if (SINCE.test(f.since)) told.set(rel, f.since);
      }
      const unsure = `before ${label}`;
      const fresh = day && !afterGap && label !== beginning ? notBefore(day) : unsure;
      const seen = told.size === files.size ? told : follow(files, { fresh, unsure, isGone: (rel) => !files.has(rel) });
      const byDraft = new Map();
      for (const [rel, sha] of files) {
        const dir = draftOf(rel);
        if (dir) {
          if (!byDraft.has(dir)) byDraft.set(dir, new Map());
          byDraft.get(dir).set(rel, sha);
          continue;
        }
        const since = notAfter(name, day, told.get(rel) || seen.get(rel));
        take(rel, since, told.has(rel));
        if (numbered(rel) !== rel) take(numbered(rel), since, told.has(rel));
      }
      for (const [dir, now] of byDraft) {
        // What a copy says it knew from the copies that were there when it was made. One that came late may know more.
        const here = [...now.keys()].some((rel) => told.has(rel)) ? followDraft(dir, now, null) : null;
        const sinces = new Map();
        for (const [rel, sha] of now) {
          let since = told.get(rel) || seen.get(rel);
          if (told.has(rel)) {
            if (here.get(rel)) since = isEarlier(here.get(rel), since) ? here.get(rel) : since;
            else if (mayBeOlder(dir, rel, sha, since)) since = `before ${dayOf(since)}`;
          }
          sinces.set(rel, notAfter(name, day, since));
        }
        if (!drafts.has(dir)) drafts.set(dir, { last: new Map(), origin: new Map(), words: new Map() });
        const draft = drafts.get(dir);
        for (const [rel, since] of sinces) {
          draft.origin.set(rel, since);
          if (!draft.words.has(rel)) draft.words.set(rel, new Map());
          draft.words.get(rel).set(now.get(rel), since);
        }
        draft.last = now; // a draft that is not in this copy is not begun yet, or put away for a while
      }
      for (const [rel, names] of renamed) {
        const then = !inFirst.has(rel) && nameThen(names, rec.at);
        if (!then || !files.has(then)) continue;
        // A copy from before renames were looked at gives the new note of a name the day of the one that had it before.
        const begun = begunAt(names), own = !begun || (told.has(then) && dayOf(told.get(then)) >= todayIso(new Date(begun)));
        inFirst.set(rel, notAfter(name, day, own ? told.get(then) || seen.get(then) : fresh));
      }
      last = files;
      afterGap = false;
      if (day && isOfItsDay(name) && day > latest) latest = day;
    },

    /** Which of `files` must be read, because their names say too little. */
    toRead(files, former) {
      const names = namesOf(files);
      const inDrafts = groupBy([...files.keys()].filter(draftOf), draftOf);
      const renamed = (dir) => {
        const before = drafts.get(dir)?.last;
        return !before || inDrafts.get(dir).length !== before.size || inDrafts.get(dir).some((rel) => !before.has(rel));
      };
      return [
        ...[...files.keys()].filter((rel) => !draftOf(rel) && !known(names(rel, former))),
        ...[...inDrafts.keys()].filter(renamed).flatMap((dir) => inDrafts.get(dir)),
      ];
    },

    /**
     * Since when `files` (Map(path -> sha256, null without words)) are there. `day` is for new ones when all that is there is
     * given, for the copy `name`, else they have null. `former`: Map(path -> names it had before). `isGone`: a path is there no more.
     */
    now(files, { day = null, name = '', former = null, isGone = (rel) => !files.has(rel) } = {}) {
      const unsure = day && `before ${day}`;
      const fresh = beginning && !afterGap ? day && notBefore(day) : unsure;
      const since = follow(files, { fresh, unsure, former, isGone });
      for (const [rel, names] of renamed) if (files.has(rel) && (inFirst.has(rel) || begunAt(names))) since.set(rel, inFirst.get(rel) || fresh);
      if (day) for (const [rel, was] of since) since.set(rel, notAfter(name, day, was));
      return since;
    },
  };
}

/**
 * Chapters whose file had no number in its name, or another one, until the app gave it its own: Map(path -> its names from
 * before), from the `formerFiles` in manuscript.json. A name that two chapters had says nothing.
 */
export async function namesWithoutNumber(archiveDir, rels) {
  const out = new Map();
  const dirs = new Set([...rels].map(folderOf).filter(Boolean));
  for (const dir of dirs) {
    let chapters = [];
    try {
      chapters = JSON.parse(await fsp.readFile(path.join(archiveDir, ...dir.split('/'), 'manuscript.json'), 'utf8')).chapters;
    } catch {
      // Not there, or cannot be read just now: then the names say what they can.
    }
    const had = (Array.isArray(chapters) ? chapters : []).flatMap((c) =>
      (typeof c?.file === 'string' && Array.isArray(c.formerFiles) ? c.formerFiles : [])
        .filter((name) => typeof name === 'string' && chapterNumber(name) !== Number(c.n))
        .map((name) => ({ rel: `${dir}/${c.file}`.normalize('NFC'), was: `${dir}/${name}`.normalize('NFC') })));
    for (const same of groupBy(had, (x) => x.was).values()) {
      if (same.length > 1 || rels.has(same[0].was)) continue;
      out.set(same[0].rel, [...(out.get(same[0].rel) || []), same[0].was]);
    }
  }
  return out;
}
