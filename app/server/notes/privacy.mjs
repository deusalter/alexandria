import fs from 'node:fs/promises';
import path from 'node:path';
import {
  readJsonIfExists,
  safeResolve,
  atomicWriteJson,
  todayIso,
} from '../fs-atomic.mjs';
import { beside, isGuarded, isOfDraft, nameInRule, onlyHere, openWith, plain, sayingOf, shownIn, withShown } from '../manuscripts/chapter-names.mjs';
import { isChapterRef } from '../manuscripts/shared-numbers.mjs';
import { trashedTexts } from '../manuscripts/trash.mjs';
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
export async function readPrivacyDoc(archiveDir) {
  const raw = await readRules(archiveDir);
  const items = Array.isArray(raw?.items)
    ? raw.items.filter((x) => x && typeof x.ref === 'string' && x.ref.trim())
    : [];
  const allow = Array.isArray(raw?.allow)
    ? raw.allow.filter((x) => x && typeof x.ref === 'string' && x.ref.trim())
    : [];
  return withShown({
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
  }, raw || {});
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
  return allow.length === rules.allow.length ? rules : withShown({ ...rules, allow }, rules);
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
    let changed = false, { open } = doc;

    for (const { ref, kind, label, allowAgents } of list) {
      const { own, msId, names } = isChapterRef(ref) ? await sayingOf(archiveDir, withShown({ ...doc, items: [...itemsMap.values()], open }, doc), ref, !allowAgents) : {};
      const refLower = ref.toLowerCase();
      const prevItem = itemsMap.get(refLower);
      const prevAllow = allowMap.get(refLower);
      if (allowAgents) {
        if (isChapterRef(ref)) for (const x of beside(withShown({ ...doc, items: [...itemsMap.values()], open }, doc), ref)) itemsMap.set(x.ref.toLowerCase(), x);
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
        const nextLabel = label || ref;
        if (!prevItem || prevItem.ref !== ref || prevItem.kind !== kind || prevItem.label !== nextLabel) {
          itemsMap.set(refLower, {
            ref,
            kind,
            label: nextLabel,
            added: prevItem?.added || today,
            ...(prevItem?.files ? { files: prevItem.files } : {}),
            ...own,
          });
          changed = true;
        }
      }
      ({ open } = openWith([...itemsMap.values()], open, msId, names));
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
      open,
    };
    if (!allow.length) delete next.allow;

    const filePath = safeResolve(archiveDir, ...EXCLUSIONS_REL);
    await atomicWriteJson(filePath, next);
    rulesChanged.emit('change', archiveDir);
    return next;
  });
}

async function writeRules(archiveDir, { open: _, ...doc }, items, allow, open, always = false) {
  const byRef = (a, b) => a.ref.localeCompare(b.ref);
  const next = { ...doc, version: 1, updated: new Date().toISOString(), items: [...items].sort(byRef), allow: [...allow].sort(byRef), ...open };
  if (!always && JSON.stringify([next.items, next.allow, next.open]) === JSON.stringify([doc.items, doc.allow, _])) return;
  if (!allow.length) delete next.allow;
  await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
  rulesChanged.emit('change', archiveDir);
}

/**
 * After a move from Obsidian: `chapters` are those of the draft, `[{ ref, own, label, closed, again }]`, `own` being the name of
 * each. One that is `closed` gets a rule, and once there is any, the others are known to be open, and nothing else is. What was allowed
 * of one that had shared its number has to be said `again`. `renumbered`: chapters have other numbers than before.
 */
export async function chaptersCame(archiveDir, msId, chapters, { renumbered = false } = {}) {
  return withRules(archiveDir, async () => {
    const doc = withNumbersNow(await readPrivacyDoc(archiveDir), renumbered ? [msId] : []), its = isOfDraft(msId), about = (c) => (x) => its(x) && nameInRule(x) === c.own;
    const shut = chapters.filter((c) => c.closed), items = [...doc.items];
    for (const c of shut) if (!items.some(about(c))) items.push({ ref: c.ref, kind: 'chapter', label: c.label || c.ref, added: todayIso(), own: c.own });
    const before = doc.open?.[msId] || [], rows = doc.shown?.get(msId.toLowerCase())?.rows || [];
    const names = [...(items.length > doc.items.length ? onlyHere(before, rows) : before), ...chapters.map((c) => c.own)].filter((x) => !shut.some((c) => c.own === x));
    await writeRules(archiveDir, doc, items, doc.allow.filter((x) => !chapters.some((c) => (c.closed || c.again) && about(c)(x))), openWith(items, doc.open, msId, names), renumbered);
  });
}

/** Chapters that nobody keeps from agents, made or known here: open also in a draft with a closed one. */
export async function openChapters(archiveDir, msId, names) {
  if (!names.length) return;
  if (!isGuarded(await readPrivacyDoc(archiveDir), msId)) return; // nothing to say, and nobody waits for it
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), draft = doc.shown?.get(msId.toLowerCase());
    if (!draft || names.every((x) => draft.known([x]))) return;
    const open = doc.open?.[msId] || draft.rows.filter((r) => draft.open.has(r.ref)).flatMap((r) => r.names);
    await writeRules(archiveDir, doc, doc.items, doc.allow, openWith(doc.items, doc.open, msId, [...open, ...names]));
  });
}

/**
 * Whether a text has a line that stands in a chapter agents may not read, as when one is divided in two, and that `now` does not
 * have: null when the draft has no such chapter.
 */
export async function wordsKept(archiveDir, msId) {
  const draft = (await readPrivacyDoc(archiveDir)).shown?.get(msId.toLowerCase());
  if (!draft) return null;
  const kept = [];
  for (const r of draft.rows) {
    if (r.file && !draft.open.has(r.ref)) kept.push(await fs.readFile(safeResolve(archiveDir, 'manuscripts', msId, r.file), 'utf8').catch(() => ''));
  }
  // One that you threw away is closed too, and its words lie in the trash.
  const meta = await readJsonIfExists(safeResolve(archiveDir, 'manuscripts', msId, 'manuscript.json'), null).catch(() => null);
  const gone = Object.values(meta?.had || {}).flat().filter((x) => x?.own && x.rev && !draft.known([x.own])).map((x) => x.rev);
  return sharesWith([...kept, ...(await trashedTexts(archiveDir, msId, new Set(gone)))]);
}
/** Whether a text has a line, or a part of one, that stands in one of `kept`, and that `now` does not have. */
export function sharesWith(kept) {
  const linesOf = (text) => text.split(/\r?\n/).map(plain).filter((l) => l.length >= 12 && !/^#{1,6}\s/.test(l));
  const lines = new Set(kept.flatMap(linesOf)), whole = kept.map(plain);
  return (text, now = '') => {
    const there = plain(now), all = plain(text || '');
    return linesOf(text || '').some((l) => !there.includes(l) && whole.some((x) => x.includes(l))) || [...lines].some((l) => all.includes(l) && !there.includes(l));
  };
}

/**
 * Of chapters that are saved at once, `[{ n, before, after }]`: the numbers of those that get words, few or many, which a closed one
 * loses in the same save, as when it is divided or joined to another.
 */
export async function wordsGoTo(archiveDir, msId, changes) {
  const draft = (await readPrivacyDoc(archiveDir)).shown?.get(msId.toLowerCase());
  const isOpen = ({ n }) => draft.open.has(`${msId}/${String(n).padStart(2, '0')}`), isThere = ({ n }) => draft.rows.some((r) => r.ref === `${msId}/${String(n).padStart(2, '0')}`);
  const lost = draft ? changes.filter((c) => isThere(c) && !isOpen(c)).map((c) => [plain(c.before), plain(c.after)]) : [];
  if (!lost.length) return [];
  const goes = (l, was) => /[\p{L}\p{N}]/u.test(l) && !was.includes(l) && lost.some(([before, after]) => before.includes(l) && !after.includes(l));
  return changes.filter((c) => (isOpen(c) || !isThere(c)) && c.after.split(/\r?\n/).map(plain).some((l) => goes(l, plain(c.before)))).map((c) => c.n);
}


/**
 * Closes chapters by their names, also those that are not here: `shut` is `[{ names, n, label }]`. The others that agents may read now
 * stay open, and in a draft where nothing was closed those named in `others` too. Resolves to the names that were not closed before.
 */
export async function closeByName(archiveDir, msId, shut, others = []) {
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), its = isOfDraft(msId), guarded = isGuarded(doc, msId), rows = (await shownIn(archiveDir, msId))?.rows || [];
    const now = shut.filter((c) => !doc.items.some((x) => its(x) && !/[:#]/.test(x.ref) && c.names.includes(nameInRule(x))));
    if (!now.length) return [];
    const own = (c) => { const row = rows.find((r) => r.names.some((x) => c.names.includes(x))); return { ref: row?.ref || `${msId}/${c.n}@gone`, name: c.names[0] }; };
    const items = now.map((c) => ({ ref: own(c).ref, kind: 'chapter', label: c.label || own(c).ref, added: todayIso(), ...(own(c).ref === `${msId}/${c.names[0]}` ? {} : { own: c.names[0] }) }));
    const draft = doc.shown?.get(msId.toLowerCase()), gone = shut.flatMap((c) => c.names);
    const open = doc.open?.[msId] || (guarded ? (draft?.rows || []).filter((r) => draft.open.has(r.ref)) : rows).flatMap((r) => r.names);
    const all = [...doc.items, ...items];
    await writeRules(archiveDir, doc, all, doc.allow, openWith(all, doc.open, msId, [...open, ...(guarded ? [] : others)].filter((x) => !gone.includes(x))));
    return items.map((x) => nameInRule(x));
  });
}
/** Takes back what `closeByName` did: nothing came back after all. */
export async function openByName(archiveDir, msId, names) {
  if (!names?.length) return;
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), items = doc.items.filter((x) => !(isOfDraft(msId)(x) && !/[:#]/.test(x.ref) && names.includes(nameInRule(x))));
    await writeRules(archiveDir, doc, items, doc.allow, openWith(items, doc.open, msId, [...(doc.open?.[msId] || []), ...names]));
  });
}

/**
 * Before words from an earlier day, a version or the trash come into chapters: `words` is `[{ names, now, label, text }]`, the names of the chapter
 * they were of, null when nobody can say, and the number of the one that gets them, if there is one. It is closed when they were of another one that is
 * not known to be open, or when they stand in a closed chapter now.
 */
export async function closeAsThen(archiveDir, msId, words) {
  if (!isGuarded(await readPrivacyDoc(archiveDir), msId)) return; // nothing to say, and nobody waits for it
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), draft = doc.shown?.get(msId.toLowerCase());
    if (!draft) return;
    const items = [...doc.items], isKept = await wordsKept(archiveDir, msId);
    for (const { names, now, label, text } of words) {
      const same = (r) => names?.some((x) => r.names.includes(x)), rows = draft.rows.filter((r) => (now ? r.ref === `${msId}/${now}` : same(r)));
      const own = rows[0]?.names[0] || names?.[0], ref = rows[0]?.ref || `${msId}/${now || '00'}@gone`;
      const today = rows[0]?.file ? await fs.readFile(safeResolve(archiveDir, 'manuscripts', msId, rows[0].file), 'utf8').catch(() => '') : '';
      const another = rows.length > 0 && !rows.some(same) && !draft.known(names);
      if (!own || !(another || (text && isKept(String(text), today))) || items.some((x) => isOfDraft(msId)(x) && nameInRule(x) === own)) continue;
      items.push({ ref, kind: 'chapter', label: label || ref, added: todayIso(), own });
    }
    const shut = items.slice(doc.items.length).map((x) => x.own);
    await writeRules(archiveDir, doc, items, doc.allow.filter((x) => !(isOfDraft(msId)(x) && shut.includes(nameInRule(x)))), openWith(items, doc.open, msId, doc.open?.[msId]?.filter((x) => !shut.includes(x))));
  });
}

/** The rules with this moment as the one from which the chapters of these drafts have the numbers they have now. */
const withNumbersNow = (doc, ids) => (ids.length ? withShown({ ...doc, numbered: { ...doc.numbered, ...Object.fromEntries(ids.map((id) => [id, new Date().toISOString()])) } }, doc) : doc);
export async function numbersChanged(archiveDir, ids) {
  if (!ids.length) return;
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir);
    await writeRules(archiveDir, withNumbersNow(doc, ids), doc.items, doc.allow, openWith(doc.items, doc.open), true);
  });
}

/** Before a draft is saved: a chapter whose own file is not there gets the words of another one that has its number, and is closed. */
export async function closeUnsure(archiveDir, msId) {
  const doc = await readPrivacyDoc(archiveDir), draft = doc.shown?.get(msId.toLowerCase());
  const its = (draft?.rows || []).filter((r) => !r.sure && draft.known(r.names));
  if (its.length) await chaptersCame(archiveDir, msId, its.map((r) => ({ ref: r.ref, own: r.names[0], label: r.title, closed: true })));
}

/** Closes whole drafts while their chapters change places. Resolves to those that were not closed, for `openDrafts` afterwards. */
export async function closeDrafts(archiveDir, ids, { label = null, always = false } = {}) {
  const { items } = await readPrivacyDoc(archiveDir);
  if (!always && !ids.some((id) => items.some(isOfDraft(id)))) return [];
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), now = ids.filter((id) => (always || doc.items.some(isOfDraft(id))) && !doc.items.some((x) => x.ref === id));
    if (now.length) await writeRules(archiveDir, doc, [...doc.items, ...now.map((ref) => ({ ref, kind: 'manuscript', label: label || ref, added: todayIso() }))], doc.allow, openWith(doc.items, doc.open));
    return now;
  });
}
export async function openDrafts(archiveDir, ids) {
  if (!ids?.length) return;
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir);
    await writeRules(archiveDir, doc, doc.items.filter((x) => !ids.includes(x.ref)), doc.allow, openWith(doc.items, doc.open));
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
