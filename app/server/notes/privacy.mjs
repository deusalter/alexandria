import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  atomicWriteJson,
  todayIso,
} from '../fs-atomic.mjs';
import { FIRST, isOfDraft, numberedNow, numberIn, numberingNow, numberOf, numbersOf, under } from '../manuscripts/chapter-numbers.mjs';
import { filesOfRule } from '../memory/entry-rules.mjs';
import { rulesChanged } from '../memory/rules-changed.mjs';
import { originalsOfNote } from '../sync/pages.mjs';
import { readRules, withRules } from '../sync/rules.mjs';
import { looseRef, wholeRef } from './same-name.mjs';

const EXCLUSIONS_REL = ['privacy', 'exclusions.json'];
/** The rules for every linked note there is, and every one to come. */
export const SCOPES = ['all:linked-notes', 'all:notes', 'all:memory'];

/** One at a time with everything else that writes the rules (`memory/privacy.mjs`), so that none is lost. */

/**
 * Normalize a relative folder path inside `memory/notes/`.
 * Root is represented as `""` internally and `"."` in `note-folder:.`.
 */
export function normalizeFolderPath(raw) {
  const s = String(raw ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!s.trim() || s === '.') return '';
  if (s.includes('\0') || s.split('/').some((seg) => !seg || seg === '.' || seg === '..')) {
    const err = new Error('Invalid folder path.');
    err.statusCode = 400;
    throw err;
  }
  return s;
}

export function normalizeNotePath(raw) {
  const s = String(raw ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!s.trim() || s === '.' || s.includes('\0') || s.split('/').some((seg) => !seg || seg === '.' || seg === '..')) {
    const err = new Error('Invalid note path.');
    err.statusCode = 400;
    throw err;
  }
  return s;
}

export function folderRef(folderPath) {
  const norm = normalizeFolderPath(folderPath);
  return norm ? `note-folder:${norm}` : 'note-folder:.';
}

export function noteRef(noteRelPath) {
  return `note:${normalizeNotePath(noteRelPath)}`;
}

/**
 * Return ancestor folder paths from most specific to root (`""`).
 */
export function ancestorFolders(relPath, isFolder = false) {
  const norm = isFolder ? normalizeFolderPath(relPath) : normalizeNotePath(relPath);
  const folders = [];
  if (isFolder) {
    if (norm) {
      const parts = norm.split('/');
      for (let i = parts.length; i >= 1; i--) {
        folders.push(parts.slice(0, i).join('/'));
      }
    }
    folders.push('');
    return folders;
  }
  const parts = norm.split('/');
  for (let i = parts.length - 1; i >= 1; i--) {
    folders.push(parts.slice(0, i).join('/'));
  }
  folders.push('');
  return folders;
}

/**
 * Read `<archive>/privacy/exclusions.json` in a format 100% compatible with
 * the agents area (`items` for exclusions, `allow` for explicit overrides).
 */
export async function readPrivacyDoc(archiveDir, options) {
  const raw = await readRules(archiveDir, options);
  const items = Array.isArray(raw?.items)
    ? raw.items.filter((x) => x && typeof x.ref === 'string' && x.ref.trim())
    : [];
  const allow = Array.isArray(raw?.allow)
    ? raw.allow.filter((x) => x && typeof x.ref === 'string' && x.ref.trim())
    : [];
  return {
    ...(raw && typeof raw === 'object' ? raw : {}),
    version: 1,
    updated: typeof raw?.updated === 'string' ? raw.updated : null,
    items: items.map((x) => ({
      ref: wholeRef(x.ref),
      kind: typeof x.kind === 'string' && x.kind ? x.kind : 'item',
      label: typeof x.label === 'string' ? x.label : '',
      added: typeof x.added === 'string' ? x.added : todayIso(),
      ...filesOfRule(x),
    })),
    allow: allow.map((x) => ({
      ref: wholeRef(x.ref),
      kind: typeof x.kind === 'string' && x.kind ? x.kind : 'item',
      label: typeof x.label === 'string' ? x.label : '',
      added: typeof x.added === 'string' ? x.added : todayIso(),
      ...filesOfRule(x),
    })),
  };
}

/**
 * Pure check against a loaded privacy doc: most-specific ref wins; deny wins on tie.
 * Matching for `note:` and `note-folder:` exclusions is case-insensitive so
 * letter-case differences on Windows/macOS cannot bypass exclusions.
 */
export function evaluateAgentAccess(privacyDoc, relPath, options) {
  return agentAccess(privacyDoc)(relPath, options);
}

/** The same for many notes: `(relPath, { isFolder })` asks the rules as they are now. */
export function agentAccess(privacyDoc) {
  const excludedExact = new Set();
  const excludedLower = new Map(), loose = new Map();
  for (const x of privacyDoc?.items || []) {
    excludedExact.add(x.ref);
    if (x.ref.startsWith('note:') || x.ref.startsWith('note-folder:')) {
      excludedLower.set(x.ref.toLowerCase(), x.ref);
      loose.set(looseRef(x.ref), x.ref);
    }
  }

  const allowExact = new Set();
  const allowLower = new Map();
  const caseInsensitiveAllow = process.platform === 'win32' || process.platform === 'darwin';
  for (const x of privacyDoc?.allow || []) {
    allowExact.add(x.ref);
    if (caseInsensitiveAllow && (x.ref.startsWith('note:') || x.ref.startsWith('note-folder:'))) {
      allowLower.set(x.ref.toLowerCase(), x.ref);
    }
  }

  const findExcluded = (ref) => (excludedExact.has(ref) ? ref : excludedLower.get(ref.toLowerCase()) || (!findAllowed(ref) && loose.get(looseRef(ref))) || null);
  const findAllowed = (ref) =>
    allowExact.has(ref) ? ref : (caseInsensitiveAllow ? allowLower.get(ref.toLowerCase()) || null : null);

  return (relPath, { isFolder = false } = {}) => {
    if (!isFolder) {
      const nRef = noteRef(relPath);
      const ex = findExcluded(nRef);
      if (ex) return { allowed: false, matchedRule: ex };
      const al = findAllowed(nRef);
      if (al) return { allowed: true, matchedRule: al };
      // A sync program's copy is as private as the note it was made from, also when that one is gone.
      for (const rel of originalsOfNote(normalizeNotePath(relPath))) {
        const first = findExcluded(noteRef(rel));
        if (first) return { allowed: false, matchedRule: first };
      }
    }

    for (const folder of ancestorFolders(relPath, isFolder)) {
      const fRef = folderRef(folder);
      const ex = findExcluded(fRef);
      if (ex) return { allowed: false, matchedRule: ex };
      const al = findAllowed(fRef);
      if (al) return { allowed: true, matchedRule: al };
    }

    for (const scope of SCOPES) {
      if (excludedExact.has(scope)) return { allowed: false, matchedRule: scope };
    }

    return { allowed: true, matchedRule: null };
  };
}

/**
 * The rules without the permissions that change nothing, because what stands over the folder or note is open as well:
 * Settings does not show them, and one would stay behind when that is closed. Nobody may read more or less without them.
 */
export function withoutHidden(rules) {
  const isNote = (x) => x.ref.startsWith('note:');
  const isFolder = (x) => x.ref.startsWith('note-folder:');
  if (!rules.allow.some((x) => isNote(x) || isFolder(x))) return rules;
  const access = agentAccess({ items: rules.items, allow: rules.allow.filter((x) => !isNote(x)) });
  const counts = (x) => {
    try {
      if (isNote(x)) return !access(x.ref.slice('note:'.length)).allowed;
      if (!isFolder(x)) return true;
      const folder = normalizeFolderPath(x.ref.slice('note-folder:'.length));
      return folder ? !access(parentOf(folder), { isFolder: true }).allowed : rules.items.some((y) => SCOPES.includes(y.ref));
    } catch {
      return true; // not a path: it is about nothing here
    }
  };
  const allow = rules.allow.filter(counts);
  return allow.length === rules.allow.length ? rules : { ...rules, allow };
}

const parentOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

/** What came to `toRel` from another folder is private when that place is: no permission for it, or for what is in it, is left. */
export function closedWhereItIs(rules, fromRel, toRel) {
  const to = toRel.toLowerCase();
  if (parentOf(fromRel).toLowerCase() === parentOf(to)) return rules; // only another name
  if (agentAccess(rules)(parentOf(toRel), { isFolder: true }).allowed) return rules;
  const its = (x) => {
    const path = /^note(?:-folder)?:(.*)$/s.exec(x.ref.toLowerCase())?.[1];
    return path === to || path?.startsWith(`${to}/`);
  };
  return rules.allow.some(its) ? { ...rules, allow: rules.allow.filter((x) => !its(x)) } : rules;
}

export async function isNoteAllowedForAgents(archiveDir, relPath) {
  const doc = await readPrivacyDoc(archiveDir);
  return evaluateAgentAccess(doc, relPath, { isFolder: false }).allowed;
}

export async function isFolderAllowedForAgents(archiveDir, folderPath) {
  const doc = await readPrivacyDoc(archiveDir);
  return evaluateAgentAccess(doc, folderPath, { isFolder: true }).allowed;
}

/**
 * List note-specific privacy rules (folders & individual notes).
 */
export async function getNotesPrivacy(archiveDir) {
  const doc = await readPrivacyDoc(archiveDir);
  const excludedFolders = doc.items
    .filter((x) => x.ref.startsWith('note-folder:'))
    .map((x) => ({
      folder: x.ref === 'note-folder:.' ? '' : x.ref.slice('note-folder:'.length),
      ref: x.ref,
      allowAgents: false,
      added: x.added,
    }));
  const allowedFolders = doc.allow
    .filter((x) => x.ref.startsWith('note-folder:'))
    .map((x) => ({
      folder: x.ref === 'note-folder:.' ? '' : x.ref.slice('note-folder:'.length),
      ref: x.ref,
      allowAgents: true,
      added: x.added,
    }));
  const excludedNotes = doc.items
    .filter((x) => x.ref.startsWith('note:'))
    .map((x) => ({
      path: x.ref.slice('note:'.length),
      ref: x.ref,
      allowAgents: false,
      added: x.added,
    }));
  const allowedNotes = doc.allow
    .filter((x) => x.ref.startsWith('note:'))
    .map((x) => ({
      path: x.ref.slice('note:'.length),
      ref: x.ref,
      allowAgents: true,
      added: x.added,
    }));

  return {
    updated: doc.updated,
    folders: [...excludedFolders, ...allowedFolders].sort((a, b) => a.folder.localeCompare(b.folder)),
    notes: [...excludedNotes, ...allowedNotes].sort((a, b) => a.path.localeCompare(b.path)),
  };
}

/**
 * Set agent access for one or more folders in a single atomic update to
 * `<archive>/privacy/exclusions.json`.
 *
 * `entries`: `[{ folder: string, allowAgents: boolean }]`
 */
export async function setFoldersAgentAccess(archiveDir, entries) {
  const normalized = (Array.isArray(entries) ? entries : []).map((e) => ({
    folder: normalizeFolderPath(e.folder),
    allowAgents: Boolean(e.allowAgents),
  }));

  return withRules(archiveDir, async () => {
    const doc = withoutHidden(await readPrivacyDoc(archiveDir));
    const itemsMap = new Map(doc.items.map((x) => [x.ref.toLowerCase(), x]));
    const allowMap = new Map(doc.allow.map((x) => [x.ref.toLowerCase(), x]));
    const today = todayIso();

    for (const { folder, allowAgents } of normalized) {
      const ref = folderRef(folder);
      const refLower = ref.toLowerCase();
      const label = folder || 'Notes root';
      itemsMap.delete(refLower);
      allowMap.delete(refLower);

      if (!allowAgents) {
        itemsMap.set(refLower, { ref, kind: 'note-folder', label, added: today });
      } else {
        allowMap.set(refLower, { ref, kind: 'note-folder', label, added: today });
      }
    }

    const { items, allow } = withoutHidden({ items: [...itemsMap.values()], allow: [...allowMap.values()] });
    for (const list of [items, allow]) list.sort((a, b) => a.ref.localeCompare(b.ref));

    const next = {
      ...doc,
      version: 1,
      updated: new Date().toISOString(),
      items,
      ...(allow.length ? { allow } : {}),
    };
    if (!allow.length) delete next.allow;

    const filePath = safeResolve(archiveDir, ...EXCLUSIONS_REL);
    await atomicWriteJson(filePath, next);
    rulesChanged.emit('change', archiveDir);
    return getNotesPrivacy(archiveDir);
  });
}

/**
 * Every linked note that comes from now on is private, whoever puts it there. What agents may read of `rels`, the notes
 * that are there, stays as it is: its topmost folder, or a note in none, is opened by name. When you had opened
 * everything (`note-folder:.`), that is what is opened by name in its place.
 */
export async function closeNotesToCome(archiveDir, rels) {
  return withRules(archiveDir, async () => {
    const doc = withoutHidden(await readPrivacyDoc(archiveDir));
    const everything = folderRef('');
    const closed = doc.items.some((x) => x.ref === everything || SCOPES.includes(x.ref));
    if (closed && !doc.allow.some((x) => x.ref === everything)) return;
    const access = agentAccess(doc);
    const added = todayIso();
    const open = new Map();
    for (const rel of rels) {
      const { allowed, matchedRule } = access(rel);
      if (!allowed || (matchedRule && matchedRule !== everything)) continue; // private, or opened by a rule that counts before the one for all
      const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : null;
      const ref = top === null ? noteRef(rel) : folderRef(top);
      open.set(ref, { ref, kind: top === null ? 'linked-note' : 'note-folder', label: top ?? rel, added });
    }
    const byRef = (a, b) => a.ref.localeCompare(b.ref);
    const allow = [...doc.allow.filter((x) => x.ref !== everything), ...open.values()].sort(byRef);
    const next = {
      ...doc,
      version: 1,
      updated: new Date().toISOString(),
      items: closed ? doc.items : [...doc.items, { ref: SCOPES[0], kind: 'scope', label: '', added }].sort(byRef),
      ...(allow.length ? { allow } : {}),
    };
    if (!allow.length) delete next.allow;
    await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
    rulesChanged.emit('change', archiveDir);
  });
}

export async function setFolderAgentAccess(archiveDir, folderPath, allowAgents) {
  return setFoldersAgentAccess(archiveDir, [{ folder: folderPath, allowAgents }]);
}

/**
 * Atomically add or clear non-note archive exclusions (manuscripts `ms-*`,
 * works `w-*`, memories `h-*`) in `<archive>/privacy/exclusions.json`.
 *
 * `entries`: `[{ ref: string, kind: string, label?: string, allowAgents: boolean }]`
 */
export async function setEntityAgentAccess(archiveDir, entries) {
  const list = (Array.isArray(entries) ? entries : [])
    .filter((e) => e && typeof e.ref === 'string' && e.ref.trim())
    .map((e) => ({
      ref: wholeRef(e.ref),
      kind: typeof e.kind === 'string' && e.kind.trim() ? e.kind.trim() : 'item',
      label: typeof e.label === 'string' ? e.label : '',
      allowAgents: Boolean(e.allowAgents),
    }));

  if (list.length === 0) return readPrivacyDoc(archiveDir);

  return withRules(archiveDir, async () => {
    const doc = withoutHidden(await readPrivacyDoc(archiveDir));
    const itemsMap = new Map(doc.items.map((x) => [x.ref.toLowerCase(), x]));
    const allowMap = new Map(doc.allow.map((x) => [x.ref.toLowerCase(), x]));
    const today = todayIso();
    let changed = false;

    for (const { ref, kind, label, allowAgents } of list) {
      const refLower = ref.toLowerCase();
      const prevItem = itemsMap.get(refLower);
      const prevAllow = allowMap.get(refLower);
      if (allowAgents) {
        // A rule that names its files was made by you, for an entry that is there.
        if (prevItem && !prevItem.files) {
          itemsMap.delete(refLower);
          changed = true;
        }
        if (prevAllow) {
          allowMap.delete(refLower);
          changed = true;
        }
      } else {
        if (prevAllow) {
          allowMap.delete(refLower);
          changed = true;
        }
        const nextLabel = label || ref, had = prevItem || prevAllow;
        if (!prevItem || prevItem.ref !== ref || prevItem.kind !== kind || prevItem.label !== nextLabel) {
          itemsMap.set(refLower, {
            ref,
            kind,
            label: nextLabel,
            added: prevItem?.added || today,
            ...(prevItem?.files ? { files: prevItem.files } : {}),
            ...(had ? had.numbered && { numbered: had.numbered } : await numberedNow(archiveDir, ref, [...doc.items, ...doc.allow])),
          });
          changed = true;
        }
      }
    }

    if (!changed) return doc;

    const { items, allow } = withoutHidden({ items: [...itemsMap.values()], allow: [...allowMap.values()] });
    for (const list of [items, allow]) list.sort((a, b) => a.ref.localeCompare(b.ref));

    const next = {
      ...doc,
      version: 1,
      updated: new Date().toISOString(),
      items,
      ...(allow.length ? { allow } : {}),
    };
    if (!allow.length) delete next.allow;

    const filePath = safeResolve(archiveDir, ...EXCLUSIONS_REL);
    await atomicWriteJson(filePath, next);
    rulesChanged.emit('change', archiveDir);
    return next;
  });
}

async function writeRules(archiveDir, doc, items, allow) {
  const byRef = (a, b) => a.ref.localeCompare(b.ref);
  const next = { ...doc, version: 1, updated: new Date().toISOString(), items: [...items].sort(byRef), allow: [...allow].sort(byRef) };
  if (JSON.stringify([next.items, next.allow]) === JSON.stringify([doc.items, doc.allow])) return;
  if (!allow.length) delete next.allow;
  await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
  rulesChanged.emit('change', archiveDir);
}

/**
 * After a move the chapters of a manuscript may have other numbers, and a rule about one goes along with it. `from` and
 * `to` are the numberings before and after (`manuscripts/chapter-numbers.mjs`), `chapters` those there are now:
 * `[{ ref, was, isNew, label, closed, shared }]`. `was` is the ref it had, `isNew` one that never had any, `notBefore` one that was not there under `from`, `closed` one that
 * agents may not read, `known` the numbers it is known to have under other numberings, and what was allowed of one that had `shared` its number has to be said again. `lift` is a rule
 * that closed all of it only while this was done, and `allowed` the one it stood in the place of. The rule of a chapter that is gone is no other one's.
 */
export async function chaptersNumbered(archiveDir, msId, { from = FIRST, to = from, chapters = [], lift = null, allowed = null }) {
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir, { asWritten: true });
    const isOwn = isOfDraft(msId), own = [...doc.items, ...doc.allow].filter(isOwn);
    const had = new Map(chapters.filter((c) => c.was).map((c) => [numberOf(c.was), c])), taken = new Set(chapters.map((c) => numberOf(c.ref)));
    const along = (x) => {
      const nn = isOwn(x) && from !== to ? numberIn(x, from) : undefined;
      if (nn === undefined) return x;
      const now = had.has(nn) ? numberOf(had.get(nn).ref) : nn && !taken.has(nn) ? nn : null; // gone: it keeps its number while nobody else has it
      return under({ ...x, numbered: { ...numbersOf(x), [to]: now } }, to);
    };
    const is = (c) => (x) => isOwn(x) && under(x, to).ref === c.ref;
    const items = doc.items.filter((x) => x.ref !== lift).map(along);
    const notThen = Object.fromEntries([from, ...own.flatMap((x) => Object.keys(numbersOf(x)))].map((at) => [at, null]));
    for (const c of chapters) {
      if (!c.closed || items.some(is(c))) continue;
      const numbered = { ...c.known, ...(c.isNew ? notThen : c.notBefore ? { [from]: null } : {}), ...(c.was ? { [from]: numberOf(c.was) } : {}), [to]: numberOf(c.ref) };
      items.push({ ref: c.ref, kind: 'chapter', label: c.label || c.ref, added: todayIso(), ...(Object.keys(numbered).some((at) => at !== FIRST) ? { numbered } : {}) });
    }
    const shut = chapters.filter((c) => c.closed || (c.shared && from !== to));
    const again = allowed && doc.items.some((x) => x.ref === lift) ? [allowed] : []; // not when you said something of it meanwhile
    await writeRules(archiveDir, doc, items, [...doc.allow.map(along).filter((x) => !shut.some((c) => is(c)(x))), ...again]);
  });
}

/** Chapters that keep their number when the draft goes back to the numbering `then`, which did not have them, stay closed there. `numbers` are those they have now. */
export async function closedThenToo(archiveDir, msId, now, then, numbers) {
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), isOwn = isOfDraft(msId);
    const items = doc.items.map((x) => (isOwn(x) && numbers.includes(numberIn(x, now)) ? { ...x, numbered: { ...numbersOf(x), [then]: numberIn(x, now) } } : x));
    await writeRules(archiveDir, doc, items, doc.allow);
  });
}

/** Whether the chapter that had the number `was` under this `numbering` is closed by a rule of its own, or nobody can say so. */
export async function wasChapterClosed(archiveDir, msId, numbering, was) {
  const its = (await readPrivacyDoc(archiveDir)).items.filter(isOfDraft(msId));
  return numbering || its.some((x) => x.numbered) ? its.some((x) => [was, undefined].includes(numberIn(x, numbering))) : false;
}

/**
 * Before words of an earlier day or version come back: `words` is `[{ was, now, label }]`, the number they had under that
 * `numbering` and the one they get. Where they were a closed chapter's, or nobody can say whose, the chapter that gets
 * them is closed too. `numbering` is null when it is not known. Resolves to the refs it closed.
 */
export async function closeAsThen(archiveDir, msId, numbering, words) {
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), its = doc.items.filter(isOfDraft(msId)), now = await numberingNow(archiveDir, msId);
    if (!now || !its.length || (numbering ? numbering === now.numbering : !its.some((x) => x.numbered))) return [];
    const notThen = Object.fromEntries(its.flatMap((x) => Object.keys(numbersOf(x))).map((at) => [at, null]));
    const shut = words
      .filter(({ was }) => its.some((x) => [was, undefined].includes(numberIn(x, numbering))))
      .map((w) => ({ ref: `${msId}/${w.now}`, kind: 'chapter', label: w.label || `${msId}/${w.now}`, added: todayIso(), numbered: now.numbering ? { ...notThen, [now.numbering]: w.now } : {} }))
      .filter((x) => !doc.items.some((y) => y.ref === x.ref));
    const refs = shut.map((x) => x.ref);
    await writeRules(archiveDir, doc, [...doc.items, ...shut], doc.allow.filter((x) => !refs.includes(x.ref)));
    return refs;
  });
}

/** The rules after a note or folder got another name: `{ items, allow }`, the same lists when none is about it. */
export function movedRules({ items, allow }, fromRel, toRel, isFolder) {
  const swap = (ref, from, to) => (ref.toLowerCase().startsWith(from.toLowerCase()) ? to + ref.slice(from.length) : null);
  const now = (ref) => {
    if (!isFolder) return ref.toLowerCase() === `note:${fromRel}`.toLowerCase() ? `note:${toRel}` : ref;
    if (ref.toLowerCase() === `note-folder:${fromRel}`.toLowerCase()) return `note-folder:${toRel}`;
    return swap(ref, `note-folder:${fromRel}/`, `note-folder:${toRel}/`) || swap(ref, `note:${fromRel}/`, `note:${toRel}/`) || ref;
  };
  const list = (rules) => {
    const next = rules.map((x) => {
      const ref = now(x.ref);
      return ref === x.ref ? x : { ...x, ref, label: ref.slice(ref.indexOf(':') + 1) };
    });
    if (next.every((x, i) => x === rules[i])) return rules;
    return next.filter((x, i) => next.findIndex((y) => y.ref === x.ref) === i);
  };
  return { items: list(items), allow: list(allow) };
}

/** New rules for the copies that a sync program made of the note `from`, when its own rule goes elsewhere with it. */
export function copiesLeft({ items, allow }, from, rels) {
  const said = new Set([...items, ...allow].map((x) => x.ref.toLowerCase()));
  return rels
    .filter((rel) => !said.has(`note:${rel}`.toLowerCase()) && originalsOfNote(rel).some((r) => r.toLowerCase() === from.toLowerCase()))
    .map((rel) => ({ ref: `note:${rel}`, kind: 'linked-note', label: rel, added: todayIso() }));
}

const isWithin = (rel, isFolder) => {
  const own = (isFolder ? folderRef(rel) : noteRef(rel)).toLowerCase(), inside = [`note:${rel}/`, `note-folder:${rel}/`].map((x) => x.toLowerCase());
  return (ref) => ref.toLowerCase() === own || (isFolder && inside.some((x) => ref.toLowerCase().startsWith(x)));
};

/** What agents may see of a note or a folder. closed: not the thing itself, by whatever rule; items and allow: the refs of the rules for it and for what is in it. */
export function rulesIn(doc, rel, isFolder) {
  const refs = (list) => list.map((x) => x.ref).filter(isWithin(rel, isFolder));
  return { closed: !evaluateAgentAccess(doc, rel, { isFolder }).allowed, items: refs(doc.items), allow: refs(doc.allow) };
}

/** Before something comes out of the trash: what was private when it went there is private where it comes back, whatever
    has been allowed since to another of its name, or to the folder it was in. was: rulesIn() of then, or null when
    nobody knows. Under its own name it keeps what was allowed to it then; under another one nothing is allowed yet. */
export async function closeAsBefore(archiveDir, fromRel, toRel, isFolder, was) {
  const known = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []), back = fromRel.toLowerCase() === toRel.toLowerCase();
  if (back && !was) return;
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), about = isWithin(toRel, isFolder), now = rulesIn(doc, fromRel, isFolder);
    const then = new Set(back ? known(was.allow).map((x) => x.toLowerCase()) : []), allow = doc.allow.filter((x) => !about(x.ref) || then.has(x.ref.toLowerCase())), items = [...doc.items];
    const close = (ref) => {
      if (!items.some((x) => x.ref.toLowerCase() === ref.toLowerCase())) items.push({ ref, kind: ref.startsWith('note-folder:') ? 'note-folder' : 'linked-note', label: ref.slice(ref.indexOf(':') + 1), added: todayIso() });
    };
    movedRules({ items: [...known(was?.items), ...now.items].map((ref) => ({ ref })), allow: [] }, fromRel, toRel, isFolder).items.map((x) => x.ref).filter(about).forEach(close);
    if ((was?.closed || now.closed) && evaluateAgentAccess({ items, allow }, toRel, { isFolder }).allowed) close(isFolder ? folderRef(toRel) : noteRef(toRel));
    if (items.length === doc.items.length && allow.length === doc.allow.length) return;
    const next = { ...doc, version: 1, updated: new Date().toISOString(), items: items.sort((a, b) => a.ref.localeCompare(b.ref)), allow };
    if (!allow.length) delete next.allow;
    await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
    rulesChanged.emit('change', archiveDir);
  });
}

/**
 * Rules that were written down before without the spaces around a name, for `rel` and what is in it, also as they are written
 * now, so that they go along with it. The older ones stay: they may be about another folder too.
 */
function withOlder(doc, rel, isFolder) {
  const tight = rel.trimStart(), more = [], has = new Set(doc.items.map((x) => x.ref.toLowerCase()));
  if (rel === rel.trim()) return doc;
  for (const x of doc.items) {
    const [, kind, path] = /^(note(?:-folder)?:)(.*)$/s.exec(x.ref) || [], its = path?.toLowerCase();
    if (!kind) continue;
    const own = kind === (isFolder ? 'note-folder:' : 'note:') && its === rel.trim().toLowerCase();
    const inside = isFolder && its.startsWith(`${tight.toLowerCase()}/`);
    const ref = own ? kind + rel : inside ? `${kind}${rel}${path.slice(tight.length)}` : null;
    if (ref && !has.has(ref.toLowerCase())) more.push({ ...x, ref, label: ref.slice(kind.length) });
  }
  return more.length ? { ...doc, items: [...doc.items, ...more] } : doc;
}

/**
 * The rules when `fromRel` is called `toRel`, the same ones when none is about it. A permission goes along with another
 * name, and ends when it is moved into a folder that is private. `left`: the files that stay in the folder of a note.
 */
function rulesAfter(was, fromRel, toRel, isFolder, left) {
  const doc = withOlder(was, fromRel, isFolder);
  const moved = withoutHidden(closedWhereItIs(movedRules(withoutHidden(doc), fromRel, toRel, isFolder), fromRel, toRel));
  const items = [...moved.items], own = `note:${fromRel}`.toLowerCase();

  // A copy that is private because of its note takes a rule of its own along: elsewhere its name says nothing. In other letters it says the same.
  const { allowed, matchedRule } = isFolder || fromRel.toLowerCase() === toRel.toLowerCase() ? { allowed: true } : evaluateAgentAccess(doc, fromRel);
  if (!allowed && matchedRule.startsWith('note:') && matchedRule.toLowerCase() !== own && !items.some((x) => x.ref === `note:${toRel}`)) {
    items.push({ ref: `note:${toRel}`, kind: 'linked-note', label: toRel, added: todayIso() });
  }
  // The rule goes with the note; copies a sync program made of it that stay behind stay private.
  if (!isFolder && doc.items.some((x) => x.ref.toLowerCase() === own)) items.push(...copiesLeft({ items, allow: moved.allow }, fromRel, left));

  const same = moved.allow === was.allow && items.length === was.items.length && (moved.items === was.items || items.every((x) => was.items.some((y) => y.ref === x.ref)));
  return same ? was : { ...doc, items, allow: moved.allow };
}

/** The rules of `doc` after all of `moves`. */
async function rulesAfterAll(archiveDir, doc, moves) {
  const folder = path.posix.dirname(moves[0][0]), going = new Set(moves.flatMap(([from, to]) => [from, to]));
  const names = moves[0][2] ? [] : await fs.readdir(safeResolve(archiveDir, 'memory', 'notes', folder)).catch(() => []);
  const left = names.map((name) => (folder === '.' ? name : `${folder}/${name}`)).filter((rel) => !going.has(rel));
  return moves.reduce((rules, [from, to, isFolder]) => rulesAfter(rules, from, to, isFolder, left), doc);
}

async function writeMoved(archiveDir, { items, allow, ...rest }) {
  const byRef = (a, b) => a.ref.localeCompare(b.ref);
  const next = { ...rest, version: 1, updated: new Date().toISOString(), items: [...items].sort(byRef), ...(allow.length ? { allow: [...allow].sort(byRef) } : {}) };
  await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
  rulesChanged.emit('change', archiveDir);
}

/**
 * Before notes or a folder get other names: what is private stands at both names, so that nothing depends on how far the
 * move comes. `moves` are `[from, to, isFolder]`, of a note and its versions, or of one folder. `writeDown` is given what
 * this adds and takes away before it is done, for `rulesBack`. This one and the next two are called in one `withRules`
 * with the move itself: who learns the rules in between would take a rule whose note is not there yet for one that is lost.
 */
export async function rulesAtBothNames(archiveDir, moves, writeDown) {
  const doc = await readPrivacyDoc(archiveDir);
  // What was allowed to another one that had the new name is not allowed to this one.
  const others = moves.map(([from, to, isFolder]) => [isWithin(to, isFolder), isWithin(from, isFolder)]);
  const ends = doc.allow.filter((x) => others.some(([its, was]) => its(x.ref) && !was(x.ref)));
  const before = ends.length ? { ...doc, allow: doc.allow.filter((x) => !ends.includes(x)) } : doc;
  const said = new Set(doc.items.map((x) => x.ref.toLowerCase()));
  const more = (await rulesAfterAll(archiveDir, before, moves)).items.filter((x) => !said.has(x.ref.toLowerCase()));
  if (!more.length && !ends.length) return;
  await writeDown({ items: more.map((x) => x.ref), allow: ends });
  await writeMoved(archiveDir, { ...before, items: [...doc.items, ...more] });
}

/** Nothing has its new name: what `rulesAtBothNames` added is taken away again, and what it took away is back. */
export async function rulesBack(archiveDir, { items, allow }) {
  const doc = await readPrivacyDoc(archiveDir), said = new Set(doc.allow.map((x) => x.ref));
  const next = { ...doc, items: doc.items.filter((x) => !items.includes(x.ref)), allow: [...doc.allow, ...allow.filter((x) => !said.has(x.ref))] };
  if (next.items.length !== doc.items.length || next.allow.length !== doc.allow.length) await writeMoved(archiveDir, next);
}

/** All of `moves` have their new names, and the rules stand at those only. Done twice, it changes nothing more. */
export async function rulesAlong(archiveDir, moves) {
  const doc = await readPrivacyDoc(archiveDir), after = await rulesAfterAll(archiveDir, doc, moves);
  if (after !== doc) await writeMoved(archiveDir, after);
}

/** Update explicit privacy rules when a note or folder is renamed/moved so exclusions stay attached to the moved content. */
export const updatePrivacyForMove = (archiveDir, fromRel, toRel, isFolder) => withRules(archiveDir, () => rulesAlong(archiveDir, [[fromRel, toRel, isFolder]]));
