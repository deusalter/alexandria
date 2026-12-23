import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  atomicWriteJson,
  readJsonIfExists,
  todayIso,
} from '../fs-atomic.mjs';
import { filesOfRule } from '../memory/entry-rules.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { rulesChanged } from '../memory/rules-changed.mjs';
import { originalsOfNote } from '../sync/pages.mjs';

const EXCLUSIONS_REL = ['privacy', 'exclusions.json'];
/** The rules for every linked note there is, and every one to come. */
const SCOPES = ['all:linked-notes', 'all:notes', 'all:memory'];

/** One at a time with everything else that writes the rules (`memory/privacy.mjs`), so that none is lost. */
const enqueuePrivacy = (archiveDir, fn) => withArchiveLock(archiveDir, 'privacy', fn);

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
  const filePath = safeResolve(archiveDir, ...EXCLUSIONS_REL);
  const raw = await readJsonIfExists(filePath, null);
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
 * Matching for `note:` and `note-folder:` exclusions is case-insensitive so
 * letter-case differences on Windows/macOS cannot bypass exclusions.
 */
export function evaluateAgentAccess(privacyDoc, relPath, options) {
  return agentAccess(privacyDoc)(relPath, options);
}

/** The same for many notes: `(relPath, { isFolder })` asks the rules as they are now. */
export function agentAccess(privacyDoc) {
  const excludedExact = new Set();
  const excludedLower = new Map();
  for (const x of privacyDoc?.items || []) {
    excludedExact.add(x.ref);
    if (x.ref.startsWith('note:') || x.ref.startsWith('note-folder:')) {
      excludedLower.set(x.ref.toLowerCase(), x.ref);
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

  const findExcluded = (ref) => excludedExact.has(ref) ? ref : excludedLower.get(ref.toLowerCase()) || null;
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
  })).sort((a, b) => ancestorFolders(a.folder, true).length - ancestorFolders(b.folder, true).length); // what is inside is asked last

  return enqueuePrivacy(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir);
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
        // Opened by name only when what stands over it is private. One that is open with its folder has no rule of its
        // own: it would stay open when the folder is closed, or when it is moved into a private one.
        const above = ancestorFolders(folder, true).slice(1).map((anc) => folderRef(anc).toLowerCase());
        const nearest = [...above, ...SCOPES].find((over) => itemsMap.has(over) || allowMap.has(over));
        if (nearest && itemsMap.has(nearest)) {
          allowMap.set(refLower, { ref, kind: 'note-folder', label, added: today });
        }
      }
    }

    const items = [...itemsMap.values()].sort((a, b) => a.ref.localeCompare(b.ref));
    const allow = [...allowMap.values()].sort((a, b) => a.ref.localeCompare(b.ref));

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
  return enqueuePrivacy(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir);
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

  return enqueuePrivacy(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir);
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
        const nextLabel = label || ref;
        if (!prevItem || prevItem.ref !== ref || prevItem.kind !== kind || prevItem.label !== nextLabel) {
          itemsMap.set(refLower, {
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

    const items = [...itemsMap.values()].sort((a, b) => a.ref.localeCompare(b.ref));
    const allow = [...allowMap.values()].sort((a, b) => a.ref.localeCompare(b.ref));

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

/**
 * Update explicit privacy rules when a note or folder is renamed/moved so
 * exclusions stay attached to the moved content.
 */
export async function updatePrivacyForMove(archiveDir, fromRel, toRel, isFolder) {
  return enqueuePrivacy(archiveDir, async () => {
    const doc = await readPrivacyDoc(archiveDir);
    const moved = movedRules(doc, fromRel, toRel, isFolder);
    let changed = moved.items !== doc.items || moved.allow !== doc.allow;
    const items = [...moved.items];
    const allow = [...moved.allow];

    // A copy that is private because of its note takes a rule of its own along: elsewhere its name says nothing.
    const { allowed, matchedRule } = isFolder ? { allowed: true } : evaluateAgentAccess(doc, fromRel);
    if (!allowed && matchedRule.startsWith('note:') && matchedRule.toLowerCase() !== `note:${fromRel}`.toLowerCase()) {
      items.push({ ref: `note:${toRel}`, kind: 'linked-note', label: toRel, added: todayIso() });
      changed = true;
    }

    if (!changed) return;

    // The rule goes with the note; copies a sync program made of it stay behind, and stay private.
    const from = `note:${fromRel}`.toLowerCase();
    if (!isFolder && doc.items.some((x) => x.ref.toLowerCase() === from)) {
      const folder = path.posix.dirname(fromRel);
      const names = await fs.readdir(safeResolve(archiveDir, 'memory', 'notes', folder)).catch(() => []);
      items.push(...copiesLeft({ items, allow }, fromRel, names.map((name) => (folder === '.' ? name : `${folder}/${name}`))));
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
