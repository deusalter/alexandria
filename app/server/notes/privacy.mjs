import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  atomicWriteJson,
  todayIso,
  nowIsoMs,
} from '../fs-atomic.mjs';
import { FIRST, isOfDraft, numberedNow, numberIn, numberingNow, numberOf, numbersOf, under } from '../manuscripts/chapter-numbers.mjs';
import { filesOfRule } from '../memory/entry-rules.mjs';
import { rulesChanged } from '../memory/rules-changed.mjs';
import { originalsOfNote } from '../sync/pages.mjs';
import { readRules, withRules } from '../sync/rules.mjs';
import { writeArchiveSettingsMark, settingsPending } from '../sync/archive-meta.mjs';
import { heldExternalPaths, isArchiveSeenShared, listNoteFolders, releaseArrivedFiles, releaseArrivedFolders } from '../sync/folder-arrival.mjs';
import { settleRetiredForClosedRefs } from '../sync/identical-hold.mjs';
import { isSharedArchive } from '../sync/shared.mjs';
import { byName, closedBy, isOfTwo, looseRef, onDisk, openedName, renameFirst, restOf, sameName, wholeRef } from './same-name.mjs';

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
 * The names in `note:` and `note-folder:` are compared by `sameName`.
 */
export function evaluateAgentAccess(privacyDoc, relPath, options) {
  return agentAccess(privacyDoc)(relPath, options);
}

/** The same for many notes: `(relPath, { isFolder })` asks the rules as they are now. */
export function agentAccess(privacyDoc) {
  const shut = byName(privacyDoc?.items || []), open = byName(privacyDoc?.allow || []);
  const findExcluded = (ref) => (shut.ref.get(ref) || shut.same.get(sameName(ref)) || (!findAllowed(ref) && shut.loose.get(looseRef(ref))) || null)?.ref || null;
  const findAllowed = (ref) => (open.ref.get(ref) || open.opened.get(openedName(ref)))?.ref || null;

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
      if (shut.ref.has(scope)) return { allowed: false, matchedRule: scope };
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
  const access = agentAccess({ items: rules.items, allow: rules.allow.filter((x) => !isNote(x)) }), shut = byName(rules.items);
  const counts = (x) => {
    try {
      if (isNote(x)) return !access(x.ref.slice('note:'.length)).allowed;
      if (!isFolder(x)) return true;
      const folder = normalizeFolderPath(x.ref.slice('note-folder:'.length));
      if (shut.loose.has(looseRef(x.ref)) && !shut.same.has(sameName(x.ref))) return true; // an older rule closes it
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
  const to = sameName(toRel);
  if (sameName(parentOf(fromRel)) === parentOf(to)) return rules; // only another name
  if (agentAccess(rules)(parentOf(toRel), { isFolder: true }).allowed) return rules;
  const its = (x) => {
    const path = /^note(?:-folder)?:(.*)$/s.exec(sameName(x.ref))?.[1];
    return path === to || path?.startsWith(`${to}/`);
  };
  return rules.allow.some(its) ? { ...rules, allow: rules.allow.filter((x) => !its(x)) } : rules;
}

// The rules reader itself uses the pure functions above.
async function forAgents(archiveDir) {
  const { exclusionsForAgents } = await import('../memory/privacy.mjs');
  return exclusionsForAgents(archiveDir);
}

export async function isNoteAllowedForAgents(archiveDir, relPath) {
  const doc = await forAgents(archiveDir);
  return evaluateAgentAccess(doc, relPath, { isFolder: false }).allowed;
}

export async function isFolderAllowedForAgents(archiveDir, folderPath) {
  const doc = await forAgents(archiveDir);
  return evaluateAgentAccess(doc, folderPath, { isFolder: true }).allowed;
}

/** Whether the folder or note named by a `note-folder:` or `note:` ref exists on disk right now. */
export async function isFiledRefPresent(archiveDir, ref) {
  if (ref === 'note-folder:.') return true;
  const isFolder = ref.startsWith('note-folder:');
  const isNote = ref.startsWith('note:');
  if (!isFolder && !isNote) return true;
  const rel = ref.slice(ref.indexOf(':') + 1);
  if (!rel) return isFolder;
  const root = safeResolve(archiveDir, 'memory', 'notes');
  return (await onDisk(root, rel)).length > 0;
}

/**
 * List note-specific privacy rules (folders & individual notes). What an older rule closes that lost the spaces around its
 * name stands there as well, under the name it has.
 */
export async function getNotesPrivacy(archiveDir) {
  const doc = await readPrivacyDoc(archiveDir), read = new Map();
  for (const x of [...doc.items]) {
    const [kind] = /^note(?:-folder)?:/.exec(x.ref) || [];
    for (const its of kind ? await closedBy(archiveDir, x.ref, doc, read) : []) if (looseRef(kind + its) === looseRef(x.ref) && sameName(kind + its) !== sameName(x.ref)) doc.items.push({ ...x, ref: kind + its, label: its });
  }
  const visible = async (x) => !x.fromRename || (await isFiledRefPresent(archiveDir, x.ref));
  const visibleItems = (await Promise.all(doc.items.map(async (x) => ((await visible(x)) ? x : null)))).filter(Boolean);
  const excludedFolders = visibleItems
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
  const excludedNotes = visibleItems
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

  const recursiveFolders = [];
  const selfOnlyFolders = [];
  const result = await withRules(archiveDir, async () => {
    const doc = withoutHidden(await readPrivacyDoc(archiveDir));
    for (const e of normalized) {
      if (!e.allowAgents) continue;
      const folder = e.folder || '.';
      if (folder === '.') {
        const rootClosed =
          doc.items.some((x) => x.ref === 'note-folder:.' || SCOPES.includes(x.ref)) &&
          !doc.allow.some((x) => x.ref === 'note-folder:.');
        if (rootClosed) recursiveFolders.push('.');
      } else if (!evaluateAgentAccess(doc, folder, { isFolder: true }).allowed) {
        recursiveFolders.push(folder);
      } else {
        selfOnlyFolders.push(folder);
      }
    }
    const itemsMap = new Map(doc.items.map((x) => [sameName(x.ref), x]));
    const allowMap = new Map(doc.allow.map((x) => [openedName(x.ref), x]));
    const today = todayIso();
    const closedAt = nowIsoMs();

    for (const { folder, allowAgents } of normalized) {
      const ref = folderRef(folder);
      const name = sameName(ref);
      const label = folder || 'Notes root';
      if (allowAgents && itemsMap.has(name) && (await isOfTwo(archiveDir, ref, doc))) throw renameFirst();
      itemsMap.delete(name);

      if (!allowAgents) {
        for (const [key, x] of allowMap) if (sameName(x.ref) === name) allowMap.delete(key);
        itemsMap.set(name, { ref, kind: 'note-folder', label, added: today, closedAt });
      } else {
        for (const [k, x] of [...itemsMap]) {
          if (typeof x.fromRename === 'string' && sameName(x.fromRename) === name && !(await isFiledRefPresent(archiveDir, x.ref))) {
            itemsMap.delete(k);
          }
        }
        allowMap.set(openedName(ref), { ref, kind: 'note-folder', label, added: today });
      }
    }

    const closedFolderRefs = normalized.filter((e) => !e.allowAgents).map((e) => folderRef(e.folder));
    if (closedFolderRefs.length) {
      const extraCopies = await settleRetiredForClosedRefs(archiveDir, closedFolderRefs).catch(() => []);
      for (const extra of extraCopies) {
        const extraName = sameName(extra.ref);
        for (const [key, x] of allowMap) if (sameName(x.ref) === extraName) allowMap.delete(key);
        if (!itemsMap.has(extraName)) {
          itemsMap.set(extraName, { ref: extra.ref, kind: 'linked-note', label: extra.label, added: today });
        }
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
    await writeArchiveSettingsMark(archiveDir, next.items.length).catch(() => {});
    rulesChanged.emit('change', archiveDir);
    return getNotesPrivacy(archiveDir);
  });
  if (recursiveFolders.length) {
    await releaseArrivedFolders(archiveDir, recursiveFolders, { recursive: true }).catch(() => {});
  }
  if (selfOnlyFolders.length) {
    await releaseArrivedFolders(archiveDir, selfOnlyFolders, { recursive: false }).catch(() => {});
  }
  if (normalized.some((e) => !e.allowAgents)) {
    await ensureSharedNotesClosedOnce(archiveDir).catch(() => false);
  }
  return result;
}

function hasClosedNoteOrFolder(doc) {
  return (doc?.items || []).some((x) => x.ref.startsWith('note:') || x.ref.startsWith('note-folder:'));
}

/**
 * The moment a library with at least one closed folder or note is seen to be shared
 * (another computer's mark lies in it), do once what `closeNotesToCome` does: what is
 * open today stays open by name, and any folder appearing later from outside is closed
 * until a rule opens it. Written once (`sharedNotesClosedOnce: true`), never again after
 * the person changes it.
 */
export async function ensureSharedNotesClosedOnce(archiveDir) {
  if (!archiveDir) return false;
  const quick = await readPrivacyDoc(archiveDir).catch(() => null);
  if (!quick || quick.sharedNotesClosedOnce || !hasClosedNoteOrFolder(quick)) return false;
  if (await settingsPending(archiveDir).catch(() => true)) return false;
  if (!(await isArchiveSeenShared(archiveDir))) return false;

  return withRules(archiveDir, async () => {
    const doc = withoutHidden(await readPrivacyDoc(archiveDir));
    if (doc.sharedNotesClosedOnce || !hasClosedNoteOrFolder(doc)) return false;

    const everything = folderRef('');
    const closed = doc.items.some((x) => x.ref === everything || SCOPES.includes(x.ref));
    const byRef = (a, b) => a.ref.localeCompare(b.ref);

    if (closed && !doc.allow.some((x) => x.ref === everything)) {
      const next = {
        ...doc,
        version: 1,
        updated: doc.updated || new Date().toISOString(),
        sharedNotesClosedOnce: true,
      };
      if (!next.allow?.length) delete next.allow;
      await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
      rulesChanged.emit('change', archiveDir);
      return true;
    }

    const access = agentAccess(doc);
    const held = await heldExternalPaths(archiveDir, doc, access).catch(() => ({ folders: [], files: [] }));
    const heldFolderKeys = new Set((held.folders || []).map(sameName));
    const heldFileKeys = new Set((held.files || []).map(sameName));
    const added = todayIso();
    const open = new Map();

    // Open every currently open top-level folder (including empty folders), skipping any held arrivals.
    const allFolders = await listNoteFolders(archiveDir);
    for (const folder of allFolders) {
      if (folder.includes('/')) continue;
      if (heldFolderKeys.has(sameName(folder))) continue;
      const { allowed, matchedRule } = access(folder, { isFolder: true });
      if (!allowed || (matchedRule && matchedRule !== everything)) continue;
      const ref = folderRef(folder);
      open.set(openedName(ref), { ref, kind: 'note-folder', label: folder, added });
    }

    // Open every currently open root-level note file, skipping any held arrivals.
    const rootDir = safeResolve(archiveDir, 'memory', 'notes');
    const rootEntries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);
    for (const e of rootEntries) {
      if (!e.isFile() || e.name.startsWith('.')) continue;
      if (heldFileKeys.has(sameName(e.name))) continue;
      const { allowed, matchedRule } = access(e.name, { isFolder: false });
      if (!allowed || (matchedRule && matchedRule !== everything)) continue;
      const ref = noteRef(e.name);
      open.set(openedName(ref), { ref, kind: 'linked-note', label: e.name, added });
    }

    const keptAllow = doc.allow.filter((x) => x.ref !== everything && !open.has(openedName(x.ref)));
    const allow = [...keptAllow, ...open.values()].sort(byRef);
    const items = closed
      ? doc.items
      : [...doc.items, { ref: SCOPES[0], kind: 'scope', label: '', added, closedAt: nowIsoMs() }].sort(byRef);
    const next = {
      ...doc,
      version: 1,
      updated: new Date().toISOString(),
      sharedNotesClosedOnce: true,
      items,
      ...(allow.length ? { allow } : {}),
    };
    if (!allow.length) delete next.allow;
    await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
    await writeArchiveSettingsMark(archiveDir, next.items.length).catch(() => {});
    rulesChanged.emit('change', archiveDir);
    return true;
  });
}

/**
 * Inside `withRules`: when a folder or note is created, renamed, or moved in the app on
 * a shared archive whose default scope is closed by `sharedNotesClosedOnce`, write the
 * opening by name in the same request whenever it would be open without that default.
 */
export async function openIfNeededForAppLocked(archiveDir, relPath, isFolder) {
  const doc = await readPrivacyDoc(archiveDir);
  if (!doc.sharedNotesClosedOnce || !doc.items.some((x) => x.ref === SCOPES[0])) return false;

  const norm = isFolder ? normalizeFolderPath(relPath) : normalizeNotePath(relPath);
  if (!norm) return false;

  const current = evaluateAgentAccess(doc, norm, { isFolder });
  if (current.allowed || current.matchedRule !== SCOPES[0]) return false;

  const withoutDefault = { ...doc, items: doc.items.filter((x) => x.ref !== SCOPES[0]) };
  if (!evaluateAgentAccess(withoutDefault, norm, { isFolder }).allowed) return false;

  const top = isFolder ? norm.split('/')[0] : (norm.includes('/') ? norm.split('/')[0] : null);
  const ref = top === null ? noteRef(norm) : folderRef(top);
  const key = openedName(ref);
  if (doc.allow.some((x) => openedName(x.ref) === key)) return false;

  const byRef = (a, b) => a.ref.localeCompare(b.ref);
  const allow = [
    ...doc.allow,
    { ref, kind: top === null ? 'linked-note' : 'note-folder', label: top ?? norm, added: todayIso() },
  ].sort(byRef);
  const next = {
    ...doc,
    version: 1,
    updated: new Date().toISOString(),
    allow,
  };
  await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
  await writeArchiveSettingsMark(archiveDir, next.items.length).catch(() => {});
  rulesChanged.emit('change', archiveDir);
  return true;
}

export async function openIfNeededForApp(archiveDir, relPath, isFolder) {
  const quick = await readPrivacyDoc(archiveDir).catch(() => null);
  if (!quick?.sharedNotesClosedOnce || !quick.items.some((x) => x.ref === SCOPES[0])) return false;
  return withRules(archiveDir, () => openIfNeededForAppLocked(archiveDir, relPath, isFolder));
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
      items: closed
        ? doc.items.map((x) => (x.ref === everything || SCOPES.includes(x.ref) ? { ...x, closedAt: nowIsoMs() } : x))
        : [...doc.items, { ref: SCOPES[0], kind: 'scope', label: '', added, closedAt: nowIsoMs() }].sort(byRef),
      ...(allow.length ? { allow } : {}),
    };
    if (!allow.length) delete next.allow;
    await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
    await writeArchiveSettingsMark(archiveDir, next.items.length).catch(() => {});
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

  const recursiveFolders = [];
  const selfOnlyFolders = [];
  const openedFiles = [];
  const done = await withRules(archiveDir, async () => {
    const doc = withoutHidden(await readPrivacyDoc(archiveDir));
    for (const e of list) {
      if (!e.allowAgents) continue;
      if (SCOPES.includes(e.ref)) {
        if (doc.items.some((x) => x.ref === e.ref)) recursiveFolders.push('.');
      } else if (e.ref === 'note-folder:.') {
        const rootClosed =
          doc.items.some((x) => x.ref === 'note-folder:.' || SCOPES.includes(x.ref)) &&
          !doc.allow.some((x) => x.ref === 'note-folder:.');
        if (rootClosed) recursiveFolders.push('.');
      } else if (e.ref.startsWith('note-folder:')) {
        const folder = e.ref.slice('note-folder:'.length);
        if (!evaluateAgentAccess(doc, folder, { isFolder: true }).allowed) recursiveFolders.push(folder);
        else selfOnlyFolders.push(folder);
      } else if (e.ref.startsWith('note:')) {
        openedFiles.push(e.ref.slice('note:'.length));
      }
    }
    const itemsMap = new Map(doc.items.map((x) => [sameName(x.ref), x]));
    const allowMap = new Map(doc.allow.map((x) => [openedName(x.ref), x]));
    const today = todayIso();
    let changed = false;

    for (const { ref, kind, label, allowAgents } of list) {
      const name = sameName(ref);
      const prevItem = itemsMap.get(name);
      if (allowAgents) {
        // A rule that names its files was made by you, for an entry that is there.
        if (prevItem && !prevItem.files && !(/^note(-folder)?:/.test(ref) && (await isOfTwo(archiveDir, ref, doc)))) {
          itemsMap.delete(name);
          for (const [k, x] of [...itemsMap]) {
            if (typeof x.fromRename === 'string' && sameName(x.fromRename) === name && !(await isFiledRefPresent(archiveDir, x.ref))) {
              itemsMap.delete(k);
            }
          }
          changed = true;
        }
        if (allowMap.delete(openedName(ref))) changed = true;
      } else {
        const opened = [...allowMap].filter(([, x]) => sameName(x.ref) === name);
        for (const [key] of opened) if (allowMap.delete(key)) changed = true;
        const nextLabel = label || ref, had = prevItem || opened[0]?.[1];
        itemsMap.set(name, {
          ref,
          kind,
          label: nextLabel,
          added: prevItem?.added || today,
          closedAt: nowIsoMs(),
          ...(prevItem?.files ? { files: prevItem.files } : {}),
          ...(had ? had.numbered && { numbered: had.numbered } : await numberedNow(archiveDir, ref, [...doc.items, ...doc.allow])),
        });
        changed = true;
      }
    }

    const closedEntityRefs = list.filter((e) => !e.allowAgents).map((e) => e.ref);
    if (closedEntityRefs.length) {
      const extraCopies = await settleRetiredForClosedRefs(archiveDir, closedEntityRefs).catch(() => []);
      for (const extra of extraCopies) {
        const extraName = sameName(extra.ref);
        for (const [key, x] of allowMap) if (sameName(x.ref) === extraName) { allowMap.delete(key); changed = true; }
        if (!itemsMap.has(extraName)) {
          itemsMap.set(extraName, { ref: extra.ref, kind: 'linked-note', label: extra.label, added: today });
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
    await writeArchiveSettingsMark(archiveDir, next.items.length).catch(() => {});
    rulesChanged.emit('change', archiveDir);
    return next;
  });
  if (recursiveFolders.length) await releaseArrivedFolders(archiveDir, recursiveFolders, { recursive: true }).catch(() => {});
  if (selfOnlyFolders.length) await releaseArrivedFolders(archiveDir, selfOnlyFolders, { recursive: false }).catch(() => {});
  if (openedFiles.length) await releaseArrivedFiles(archiveDir, openedFiles).catch(() => {});
  if (list.some((e) => !e.allowAgents && (e.ref.startsWith('note:') || e.ref.startsWith('note-folder:')))) {
    await ensureSharedNotesClosedOnce(archiveDir).catch(() => false);
  }
  return done;
}

async function writeRules(archiveDir, doc, items, allow) {
  const byRef = (a, b) => a.ref.localeCompare(b.ref);
  const next = { ...doc, version: 1, updated: new Date().toISOString(), items: [...items].sort(byRef), allow: [...allow].sort(byRef) };
  if (JSON.stringify([next.items, next.allow]) === JSON.stringify([doc.items, doc.allow])) return;
  if (!allow.length) delete next.allow;
  await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
  await writeArchiveSettingsMark(archiveDir, next.items.length).catch(() => {});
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
    if (from !== to && chapters.length > 0) {
      const { syncPlansForChapters } = await import('../manuscripts/chapter-ties.mjs'); // it leads back here, by way of the index
      await syncPlansForChapters(archiveDir, msId, { from, to, chapters });
    }
  });
}

/** A chapter went to another book: the rules that name it by its own number close it there too. The old ones stay, for the
    earlier versions of it that the book it left still keeps. */
export async function alsoClosedAs(archiveDir, was, now) {
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), from = was.split('/')[0], to = now.split('/')[0];
    const [then, there] = [await numberingNow(archiveDir, from), await numberingNow(archiveDir, to)];
    const its = doc.items.filter((x) => isOfDraft(from)(x) && (then?.numbering ? under(x, then.numbering).ref : x.ref) === was);
    const add = its.map((x) => ({ ref: now, kind: 'chapter', label: x.label || now, added: todayIso(), ...(there?.numbering && there.numbering !== FIRST ? { numbered: { [there.numbering]: numberOf(now) } } : {}) }))
      .slice(0, 1).filter((x) => !doc.items.some((y) => y.ref === x.ref));
    if (add.length) await writeRules(archiveDir, doc, [...doc.items, ...add], doc.allow.filter((x) => x.ref !== now));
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

/** The rules after a note or folder got another name: `{ items, allow }`, the same lists when none is about it. Two can lie
    side by side under one name: when the other one `stays`, it is private as it was. */
export function movedRules({ items, allow }, fromRel, toRel, isFolder, stays = false, { keepOld: keepFolderOld = false } = {}) {
  const now = (ref, name) => {
    if (name(ref) === name(`${isFolder ? 'note-folder' : 'note'}:${fromRel}`)) return `${isFolder ? 'note-folder' : 'note'}:${toRel}`;
    const kind = isFolder && ['note-folder:', 'note:'].find((x) => name(ref).startsWith(name(`${x}${fromRel}/`)));
    return kind ? `${kind}${toRel}/${restOf(ref, fromRel)}` : ref;
  };
  const atTo = isFolder && sameName(fromRel) !== sameName(toRel) ? isWithin(toRel, true, sameName) : () => false;
  const dedupe = (rules, name) => {
    const out = new Map();
    for (const x of rules) {
      const k = name(x.ref);
      const prev = out.get(k);
      if (!prev || (prev.fromRename && !x.fromRename)) out.set(k, x);
    }
    return [...out.values()];
  };
  // Drop any prior rename marker on the destination path so moving an open folder onto it stays open.
  const baseItems = items.filter((x) => !(x.fromRename && atTo(x.ref)));
  const movedFrom = new Map();
  let changed = baseItems.length !== items.length;
  const shutRaw = baseItems.map((x) => {
    const ref = now(x.ref, sameName);
    if (ref !== x.ref) {
      changed = true;
      movedFrom.set(sameName(x.ref), { old: x, toRef: ref });
      const { fromRename: _drop, ...rest } = x;
      return { ...rest, ref, label: ref.slice(ref.indexOf(':') + 1) };
    }
    if (typeof x.fromRename === 'string') {
      const nextTarget = now(x.fromRename, sameName);
      if (nextTarget !== x.fromRename) {
        changed = true;
        return { ...x, fromRename: nextTarget };
      }
    }
    return x;
  });
  const shut = changed ? dedupe(shutRaw, sameName) : items;
  const keepOld = stays || (keepFolderOld && isFolder && sameName(fromRel) !== sameName(toRel));
  const left = keepOld
    ? [...movedFrom.values()]
      .filter(({ old }) => !shut.some((y) => sameName(y.ref) === sameName(old.ref)))
      .map(({ old, toRef }) => (stays ? old : { ...old, fromRename: toRef }))
    : [];
  const listAllow = (rules) => {
    const next = rules.map((x) => {
      const ref = now(x.ref, openedName);
      return ref === x.ref ? x : { ...x, ref, label: ref.slice(ref.indexOf(':') + 1) };
    });
    if (next.every((x, i) => x === rules[i])) return rules;
    return next.filter((x, i) => next.findIndex((y) => y.ref === x.ref) === i);
  };
  return { items: left.length ? dedupe([...shut, ...left], sameName) : shut, allow: listAllow(allow) };
}

/** New rules for the copies that a sync program made of the note `from`, when its own rule goes elsewhere with it. */
export function copiesLeft({ items, allow }, from, rels) {
  const said = new Set([...items, ...allow].map((x) => sameName(x.ref)));
  return rels
    .filter((rel) => !said.has(sameName(`note:${rel}`)) && originalsOfNote(rel).some((r) => sameName(r) === sameName(from)))
    .map((rel) => ({ ref: `note:${rel}`, kind: 'linked-note', label: rel, added: todayIso() }));
}

const isWithin = (rel, isFolder, name) => {
  const own = name(isFolder ? folderRef(rel) : noteRef(rel)), inside = [`note:${rel}/`, `note-folder:${rel}/`].map(name);
  return (ref) => name(ref) === own || (isFolder && inside.some((x) => name(ref).startsWith(x)));
};

/** What agents may see of a note or a folder. closed: not the thing itself, by whatever rule; items and allow: the refs of the rules for it and for what is in it. */
export function rulesIn(doc, rel, isFolder) {
  const clean = withoutHidden(doc);
  const refs = (list, name) => list.map((x) => x.ref).filter(isWithin(rel, isFolder, name));
  return { closed: !evaluateAgentAccess(clean, rel, { isFolder }).allowed, items: refs(clean.items, sameName), allow: refs(clean.allow, openedName) };
}

/** When a note or folder goes into the trash, any explicit permission for it (or for what is inside it) goes with it. */
export async function takeAllowToTrash(archiveDir, rel, isFolder) {
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir);
    const opens = isWithin(rel, isFolder, openedName);
    const allow = doc.allow.filter((x) => !opens(x.ref));
    if (allow.length === doc.allow.length) return false;
    const next = { ...doc, version: 1, updated: new Date().toISOString(), allow };
    if (!allow.length) delete next.allow;
    await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
    await writeArchiveSettingsMark(archiveDir, next.items.length).catch(() => {});
    rulesChanged.emit('change', archiveDir);
    return true;
  });
}

const ALL_NOTE_SCOPES = new Set([...SCOPES, 'all:archive']);

function parseTimeMs(value) {
  if (typeof value !== 'string' || !value.trim()) return Number.NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/** Whether any rule in `items` covering `ref` was closed after `wentMs`. */
function coveredByLaterClose(items, ref, wentMs) {
  if (!Number.isFinite(wentMs)) return false;
  const isFolderRef = ref.startsWith('note-folder:');
  const isNoteRef = ref.startsWith('note:');
  if (!isFolderRef && !isNoteRef) return false;
  const rel = ref.slice(ref.indexOf(':') + 1);
  const covering = new Set(ALL_NOTE_SCOPES);
  const coveringLoose = new Set([looseRef(ref)]);
  covering.add(sameName(ref));
  try {
    const folders = isFolderRef && (rel === '.' || !rel) ? [''] : ancestorFolders(rel, isFolderRef);
    for (const f of folders) {
      const fRef = folderRef(f);
      covering.add(sameName(fRef));
      coveringLoose.add(looseRef(fRef));
    }
  } catch {
    // Non-standard path: still check exact ref and global scopes.
  }
  for (const x of items) {
    if (!ALL_NOTE_SCOPES.has(x.ref) && !covering.has(sameName(x.ref)) && !coveringLoose.has(looseRef(x.ref))) continue;
    const closedMs = parseTimeMs(x.closedAt);
    if (Number.isFinite(closedMs) && closedMs > wentMs) return true;
  }
  return false;
}

/** Before something comes out of the trash: what was private when it went there is private where it comes back, whatever
    has been allowed since to another of its name, or to the folder it was in. was: rulesIn() of then, or null when
    nobody knows. Under its own name it keeps what was allowed to it then only when nothing covering it was closed after
    it went to trash; under another one nothing is allowed yet. */
export async function closeAsBefore(archiveDir, fromRel, toRel, isFolder, was, { trashedAt = null } = {}) {
  const known = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []), back = sameName(fromRel) === sameName(toRel);
  if (back && !was) return { withheld: false };
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), now = rulesIn(doc, fromRel, isFolder), [about, opens] = [sameName, openedName].map((name) => isWithin(toRel, isFolder, name));
    const wentMs = parseTimeMs(trashedAt || was?.trashedAt);
    const rawWasAllow = back ? known(was.allow) : [];
    const items = [...doc.items];
    const close = (ref) => {
      if (!items.some((x) => sameName(x.ref) === sameName(ref))) items.push({ ref, kind: ref.startsWith('note-folder:') ? 'note-folder' : 'linked-note', label: ref.slice(ref.indexOf(':') + 1), added: todayIso(), closedAt: nowIsoMs() });
    };
    movedRules({ items: [...known(was?.items), ...now.items].map((ref) => ({ ref })), allow: [] }, fromRel, toRel, isFolder).items.map((x) => x.ref).filter(about).forEach(close);
    const wasAllow = rawWasAllow.filter((ref) => !coveredByLaterClose(items, ref, wentMs));
    const withheld = wasAllow.length < rawWasAllow.length;
    const then = new Set(wasAllow.map(openedName));
    let allow = doc.allow.filter((x) => !opens(x.ref) || then.has(openedName(x.ref)));
    if (wasAllow.length) {
      for (const ref of wasAllow) {
        if (!opens(ref)) continue;
        if (items.some((x) => sameName(x.ref) === sameName(ref))) continue;
        if (allow.some((x) => openedName(x.ref) === openedName(ref))) continue;
        allow.push({ ref, kind: ref.startsWith('note-folder:') ? 'note-folder' : 'linked-note', label: ref.slice(ref.indexOf(':') + 1), added: todayIso() });
      }
      allow = withoutHidden({ items, allow }).allow;
    }
    if ((was?.closed || (!back && now.closed)) && evaluateAgentAccess({ items, allow }, toRel, { isFolder }).allowed) close(isFolder ? folderRef(toRel) : noteRef(toRel));
    const sameSet = (a, b) => a.length === b.length && a.every((x) => b.some((y) => y.ref === x.ref));
    if (sameSet(items, doc.items) && sameSet(allow, doc.allow)) return { withheld };
    const next = { ...doc, version: 1, updated: new Date().toISOString(), items: items.sort((a, b) => a.ref.localeCompare(b.ref)), allow: allow.sort((a, b) => a.ref.localeCompare(b.ref)) };
    if (!allow.length) delete next.allow;
    await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
    await writeArchiveSettingsMark(archiveDir, next.items.length).catch(() => {});
    rulesChanged.emit('change', archiveDir);
    return { withheld };
  });
}

/**
 * Rules that were written down before without the spaces around a name, for `rel` and what is in it, also as they are written
 * now, so that they go along with it. The older ones stay: they may be about another folder too.
 */
function withOlder(doc, rel, isFolder) {
  const tight = rel.trimStart(), more = [], has = new Set(doc.items.map((x) => sameName(x.ref)));
  if (rel === rel.trim()) return doc;
  for (const x of doc.items) {
    const [, kind, its] = /^(note(?:-folder)?:)(.*)$/s.exec(x.ref) || [];
    if (!kind) continue;
    const own = kind === (isFolder ? 'note-folder:' : 'note:') && sameName(its) === sameName(rel.trim());
    const inside = isFolder && sameName(its).startsWith(`${sameName(tight)}/`);
    const ref = own ? kind + rel : inside ? `${kind}${rel}/${restOf(its, tight)}` : null;
    if (ref && !has.has(sameName(ref))) more.push({ ...x, ref, label: ref.slice(kind.length) });
  }
  return more.length ? { ...doc, items: [...doc.items, ...more] } : doc;
}

/**
 * The rules when `fromRel` is called `toRel`, the same ones when none is about it. A permission goes along with another
 * name, and ends when it is moved into a folder that is private. `left`: the files that stay in the folder of a note.
 */
function rulesAfter(was, fromRel, toRel, isFolder, left, stays, keepFolderOld = false) {
  const doc = withOlder(was, fromRel, isFolder);
  const moved = withoutHidden(closedWhereItIs(movedRules(withoutHidden(doc), fromRel, toRel, isFolder, stays, { keepOld: keepFolderOld }), fromRel, toRel));
  const items = [...moved.items], own = sameName(`note:${fromRel}`);

  // A copy that is private because of its note takes a rule of its own along: elsewhere its name says nothing. In other letters it says the same.
  const { allowed, matchedRule } = isFolder || sameName(fromRel) === sameName(toRel) ? { allowed: true } : evaluateAgentAccess(doc, fromRel);
  if (!allowed && matchedRule.startsWith('note:') && sameName(matchedRule) !== own && !items.some((x) => sameName(x.ref) === sameName(`note:${toRel}`))) {
    items.push({ ref: `note:${toRel}`, kind: 'linked-note', label: toRel, added: todayIso() });
  }
  // The rule goes with the note; copies a sync program made of it that stay behind stay private.
  if (!isFolder && doc.items.some((x) => sameName(x.ref) === own)) items.push(...copiesLeft({ items, allow: moved.allow }, fromRel, left));

  const same = moved.allow === was.allow && items.length === was.items.length && (moved.items === was.items || items.every((x) => was.items.some((y) => y.ref === x.ref && (y.fromRename || false) === (x.fromRename || false))));
  return same ? was : { ...doc, items, allow: moved.allow };
}

// Put away moves open files only, never a folder. Rules on their ancestors stay
// where they are. Only a rule naming a file at either address can travel or end.
export function filingRules(doc, moves) {
  const refs = new Set([...doc.items, ...doc.allow].filter(x => x.ref.startsWith('note:')).map(x => looseRef(x.ref)));
  return refs.size ? moves.filter(([from, to]) => refs.has(looseRef(noteRef(from))) || refs.has(looseRef(noteRef(to)))) : [];
}

/** The rules of `doc` after all of `moves`. `areDone`: what still has an old name then is another one, spelled another way. */
async function rulesAfterAll(archiveDir, doc, moves, areDone = false) {
  if (!moves.length || (!doc.items.length && !doc.allow.length)) return doc;
  const root = safeResolve(archiveDir, 'memory', 'notes'), going = new Set(moves.flatMap(([from, to]) => [from, to])), left = [];
  for (const folder of moves[0][2] ? [] : await onDisk(root, path.posix.dirname(moves[0][0]))) {
    left.push(...(await fs.readdir(path.join(root, folder)).catch(() => [])).map((name) => (folder ? `${folder}/${name}` : name)).filter((rel) => !going.has(rel)));
  }
  const read = new Map();
  const keepFolderOld = moves.some(([, , isFolder]) => isFolder) && (await isSharedArchive(archiveDir));
  let rules = doc, count = 0;
  for (const [from, to, isFolder] of moves) {
    const stays = areDone && sameName(from) !== sameName(to) && (await closedBy(archiveDir, (isFolder ? 'note-folder:' : 'note:') + from, doc, read)).length;
    rules = rulesAfter(rules, from, to, isFolder, left, stays, keepFolderOld);
    if (++count % 64 === 0) await new Promise(resolve => setImmediate(resolve));
  }
  return rules;
}

async function writeMoved(archiveDir, { items, allow, ...rest }) {
  const byRef = (a, b) => a.ref.localeCompare(b.ref);
  const next = { ...rest, version: 1, updated: new Date().toISOString(), items: [...items].sort(byRef), ...(allow.length ? { allow: [...allow].sort(byRef) } : {}) };
  await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
  await writeArchiveSettingsMark(archiveDir, next.items.length).catch(() => {});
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
  const others = moves.map(([from, to, isFolder]) => [isWithin(to, isFolder, sameName), isWithin(from, isFolder, openedName)]);
  const ends = doc.allow.filter((x) => others.some(([its, was]) => its(x.ref) && !was(x.ref)));
  const before = ends.length ? { ...doc, allow: doc.allow.filter((x) => !ends.includes(x)) } : doc;
  const said = new Set(doc.items.map((x) => sameName(x.ref)));
  const more = (await rulesAfterAll(archiveDir, before, moves)).items.filter((x) => !said.has(sameName(x.ref)));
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
  const doc = await readPrivacyDoc(archiveDir), after = await rulesAfterAll(archiveDir, doc, moves, true);
  if (after !== doc) await writeMoved(archiveDir, after);
}

/** Update explicit privacy rules when a note or folder is renamed/moved so exclusions stay attached to the moved content. */
export const updatePrivacyForMove = (archiveDir, fromRel, toRel, isFolder) => withRules(archiveDir, () => rulesAlong(archiveDir, [[fromRel, toRel, isFolder]]));
