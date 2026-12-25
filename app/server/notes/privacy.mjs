import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  atomicWriteJson,
  todayIso,
} from '../fs-atomic.mjs';
import { filesOfRule } from '../memory/entry-rules.mjs';
import { rulesChanged } from '../memory/rules-changed.mjs';
import { originalsOfNote } from '../sync/pages.mjs';
import { readRules, withRules } from '../sync/rules.mjs';
import { onDisk, openedName, restOf, sameName } from './same-name.mjs';

const EXCLUSIONS_REL = ['privacy', 'exclusions.json'];
/** The rules for every linked note there is, and every one to come. */
const SCOPES = ['all:linked-notes', 'all:notes', 'all:memory'];

/** One at a time with everything else that writes the rules (`memory/privacy.mjs`), so that none is lost. */

/**
 * Normalize a relative folder path inside `memory/notes/`.
 * Root is represented as `""` internally and `"."` in `note-folder:.`.
 */
export function normalizeFolderPath(raw) {
  const s = String(raw ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .trim();
  if (!s || s === '.') return '';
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
    .replace(/^\/+|\/+$/g, '')
    .trim();
  if (!s || s === '.' || s.includes('\0') || s.split('/').some((seg) => !seg || seg === '.' || seg === '..')) {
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
  return {
    ...(raw && typeof raw === 'object' ? raw : {}),
    version: 1,
    updated: typeof raw?.updated === 'string' ? raw.updated : null,
    items: items.map((x) => ({
      ref: x.ref.trim(),
      kind: typeof x.kind === 'string' && x.kind ? x.kind : 'item',
      label: typeof x.label === 'string' ? x.label : '',
      added: typeof x.added === 'string' ? x.added : todayIso(),
      ...filesOfRule(x),
    })),
    allow: allow.map((x) => ({
      ref: x.ref.trim(),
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
  const excludedExact = new Set();
  const excludedNames = new Map();
  for (const x of privacyDoc?.items || []) {
    excludedExact.add(x.ref);
    if (x.ref.startsWith('note:') || x.ref.startsWith('note-folder:')) {
      excludedNames.set(sameName(x.ref), x.ref);
    }
  }

  const allowExact = new Set();
  const allowNames = new Map();
  for (const x of privacyDoc?.allow || []) {
    allowExact.add(x.ref);
    if (x.ref.startsWith('note:') || x.ref.startsWith('note-folder:')) allowNames.set(openedName(x.ref), x.ref);
  }

  const findExcluded = (ref) => excludedExact.has(ref) ? ref : excludedNames.get(sameName(ref)) || null;
  const findAllowed = (ref) => allowExact.has(ref) ? ref : allowNames.get(openedName(ref)) || null;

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
  const to = sameName(toRel);
  if (sameName(parentOf(fromRel)) === parentOf(to)) return rules; // only another name
  if (agentAccess(rules)(parentOf(toRel), { isFolder: true }).allowed) return rules;
  const its = (x) => {
    const path = /^note(?:-folder)?:(.*)$/s.exec(sameName(x.ref))?.[1];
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
    const itemsMap = new Map(doc.items.map((x) => [sameName(x.ref), x]));
    const allowMap = new Map(doc.allow.map((x) => [openedName(x.ref), x]));
    const today = todayIso();

    for (const { folder, allowAgents } of normalized) {
      const ref = folderRef(folder);
      const name = sameName(ref);
      const label = folder || 'Notes root';
      itemsMap.delete(name);

      if (!allowAgents) {
        for (const [key, x] of allowMap) if (sameName(x.ref) === name) allowMap.delete(key);
        itemsMap.set(name, { ref, kind: 'note-folder', label, added: today });
      } else {
        allowMap.set(openedName(ref), { ref, kind: 'note-folder', label, added: today });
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
      ref: e.ref.trim(),
      kind: typeof e.kind === 'string' && e.kind.trim() ? e.kind.trim() : 'item',
      label: typeof e.label === 'string' ? e.label : '',
      allowAgents: Boolean(e.allowAgents),
    }));

  if (list.length === 0) return readPrivacyDoc(archiveDir);

  return withRules(archiveDir, async () => {
    const doc = withoutHidden(await readPrivacyDoc(archiveDir));
    const itemsMap = new Map(doc.items.map((x) => [sameName(x.ref), x]));
    const allowMap = new Map(doc.allow.map((x) => [openedName(x.ref), x]));
    const today = todayIso();
    let changed = false;

    for (const { ref, kind, label, allowAgents } of list) {
      const name = sameName(ref);
      const prevItem = itemsMap.get(name);
      if (allowAgents) {
        // A rule that names its files was made by you, for an entry that is there.
        if (prevItem && !prevItem.files) {
          itemsMap.delete(name);
          changed = true;
        }
        if (allowMap.delete(openedName(ref))) changed = true;
      } else {
        for (const [key, x] of allowMap) if (sameName(x.ref) === name && allowMap.delete(key)) changed = true;
        const nextLabel = label || ref;
        if (!prevItem || prevItem.ref !== ref || prevItem.kind !== kind || prevItem.label !== nextLabel) {
          itemsMap.set(name, {
            ref,
            kind,
            label: nextLabel,
            added: prevItem?.added || today,
            ...(prevItem?.files ? { files: prevItem.files } : {}),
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

/** The rules after a note or folder got another name: `{ items, allow }`, the same lists when none is about it. Two can lie
    side by side under one name: when the other one `stays`, it is private as it was. */
export function movedRules({ items, allow }, fromRel, toRel, isFolder, stays = false) {
  const now = (ref, name) => {
    if (name(ref) === name(`${isFolder ? 'note-folder' : 'note'}:${fromRel}`)) return `${isFolder ? 'note-folder' : 'note'}:${toRel}`;
    const kind = isFolder && ['note-folder:', 'note:'].find((x) => name(ref).startsWith(name(`${x}${fromRel}/`)));
    return kind ? `${kind}${toRel}/${restOf(ref, fromRel)}` : ref;
  };
  const list = (rules, name) => {
    const next = rules.map((x) => {
      const ref = now(x.ref, name);
      return ref === x.ref ? x : { ...x, ref, label: ref.slice(ref.indexOf(':') + 1) };
    });
    if (next.every((x, i) => x === rules[i])) return rules;
    return next.filter((x, i) => next.findIndex((y) => y.ref === x.ref) === i);
  };
  const shut = list(items, sameName), left = stays ? items.filter((x) => !shut.some((y) => y.ref === x.ref)) : [];
  return { items: left.length ? [...shut, ...left] : shut, allow: list(allow, openedName) }; // a permission goes along with the one it names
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

const ruleFor = (ref) => ({ ref, kind: ref.startsWith('note-folder:') ? 'note-folder' : 'linked-note', label: ref.slice(ref.indexOf(':') + 1), added: todayIso() });

/** What agents may see of a note or a folder. closed: not the thing itself, by whatever rule; items and allow: the refs of the rules for it and for what is in it. */
export function rulesIn(doc, rel, isFolder) {
  const refs = (list, name) => list.map((x) => x.ref).filter(isWithin(rel, isFolder, name));
  return { closed: !evaluateAgentAccess(doc, rel, { isFolder }).allowed, items: refs(doc.items, sameName), allow: refs(doc.allow, openedName) };
}

/** Before something new takes a name that nothing has now: what was allowed to another of that name, in the trash by now or
    gone, is not allowed to it. Returns the refs whose rule went. */
export async function allowNothingYet(archiveDir, rel, isFolder) {
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir), its = isWithin(rel, isFolder, openedName), allow = doc.allow.filter((x) => !its(x.ref));
    if (allow.length === doc.allow.length) return [];
    const next = { ...doc, version: 1, updated: new Date().toISOString(), allow };
    if (!allow.length) delete next.allow;
    await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
    rulesChanged.emit('change', archiveDir);
    return doc.allow.filter((x) => !allow.includes(x)).map((x) => x.ref);
  });
}

/** Before something comes out of the trash: what was private when it went there is private where it comes back, whatever
    has been allowed since to another of its name, or to the folder it was in. was: rulesIn() of then, or null when
    nobody knows. Under its own name it keeps what was allowed to it then, also when the rule went because something new
    took the name meanwhile (was.kept), but not when you took it back; under another one nothing is allowed yet. */
export async function closeAsBefore(archiveDir, fromRel, toRel, isFolder, was) {
  const known = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []), back = sameName(fromRel) === sameName(toRel);
  if (back && !was) return;
  return withRules(archiveDir, async () => {
    const read = await readPrivacyDoc(archiveDir), [about, opens] = [sameName, openedName].map((name) => isWithin(toRel, isFolder, name)), has = new Set(read.allow.map((x) => openedName(x.ref)));
    const again = back ? known(was.kept).filter((ref) => opens(ref) && !has.has(openedName(ref))) : [], doc = { ...read, allow: [...read.allow, ...again.map(ruleFor)] }, now = rulesIn(doc, fromRel, isFolder);
    const then = new Set(back ? known(was.allow).map(openedName) : []), allow = doc.allow.filter((x) => !opens(x.ref) || then.has(openedName(x.ref))), items = [...doc.items];
    const close = (ref) => {
      if (!items.some((x) => sameName(x.ref) === sameName(ref))) items.push(ruleFor(ref));
    };
    movedRules({ items: [...known(was?.items), ...now.items].map((ref) => ({ ref })), allow: [] }, fromRel, toRel, isFolder).items.map((x) => x.ref).filter(about).forEach(close);
    if ((was?.closed || now.closed) && evaluateAgentAccess({ items, allow }, toRel, { isFolder }).allowed) close(isFolder ? folderRef(toRel) : noteRef(toRel));
    if (items.length === doc.items.length && allow.length === doc.allow.length && !again.length) return;
    const next = { ...doc, version: 1, updated: new Date().toISOString(), items: items.sort((a, b) => a.ref.localeCompare(b.ref)), allow };
    if (!allow.length) delete next.allow;
    await atomicWriteJson(safeResolve(archiveDir, ...EXCLUSIONS_REL), next);
    rulesChanged.emit('change', archiveDir);
  });
}

/**
 * Update explicit privacy rules when a note or folder is renamed/moved so
 * exclusions stay attached to the moved content. A permission goes along with
 * another name, and ends when it is moved into a folder that is private.
 */
export async function updatePrivacyForMove(archiveDir, fromRel, toRel, isFolder) {
  return withRules(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir);
    const stays = sameName(fromRel) !== sameName(toRel) && (await onDisk(safeResolve(archiveDir, 'memory', 'notes'), fromRel)).length > 0;
    const moved = withoutHidden(closedWhereItIs(movedRules(withoutHidden(doc), fromRel, toRel, isFolder, stays), fromRel, toRel));
    let changed = moved.items !== doc.items || moved.allow !== doc.allow;
    const items = [...moved.items];
    const allow = [...moved.allow];

    // A copy that is private because of its note takes a rule of its own along: elsewhere its name says nothing.
    const { allowed, matchedRule } = isFolder ? { allowed: true } : evaluateAgentAccess(doc, fromRel);
    if (!allowed && matchedRule.startsWith('note:') && sameName(matchedRule) !== sameName(`note:${fromRel}`)) {
      items.push({ ref: `note:${toRel}`, kind: 'linked-note', label: toRel, added: todayIso() });
      changed = true;
    }

    if (!changed) return;

    // The rule goes with the note; copies a sync program made of it stay behind, and stay private.
    const from = sameName(`note:${fromRel}`);
    if (!isFolder && doc.items.some((x) => sameName(x.ref) === from)) {
      const root = safeResolve(archiveDir, 'memory', 'notes');
      for (const folder of await onDisk(root, path.posix.dirname(fromRel))) {
        const names = await fs.readdir(path.join(root, folder)).catch(() => []);
        items.push(...copiesLeft({ items, allow }, fromRel, names.map((name) => (folder ? `${folder}/${name}` : name))));
      }
    }

    items.sort((a, b) => a.ref.localeCompare(b.ref));
    allow.sort((a, b) => a.ref.localeCompare(b.ref));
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
  });
}
