// Pure press-set model for archive rules.
//
// Every choice a person makes (close, open, allow, revoke, rename) is one immutable press record
// with a monotonic stamp and computer id. Bringing two or more computers together is pure set
// union (`unionPresses`). Effective rules (`items`, `allow`) are a pure function (`replayPresses`)
// of the press set, replayed in canonical stamp order (ties: closed wins, then computer id),
// matching single-computer semantics. Compaction (`compactPresses`) drops only records proven
// redundant by the record itself, identically on every computer.
import { nameOfWaiting } from '../memory/entry-rules.mjs';
import { byName, looseRef, openedName, restOf, sameName, wholeRef } from '../notes/same-name.mjs';
import { originalsOfNote } from './pages.mjs';

export const NOTE_SCOPES = ['all:linked-notes', 'all:notes', 'all:memory'];

const VALID_OPS = new Set(['close', 'open', 'allow', 'revoke', 'rename']);
const OP_RANK = { open: 0, allow: 1, revoke: 2, close: 3, rename: 4 };
const CHAPTER_PARTS_RE = /^(ms-[^/]+)\/([^@#:]+)(.*)$/is;
const SCOPE_REFS = new Set(['all:memory', 'all:manuscripts', 'all:notes', 'all:linked-notes', 'all:agent-memory', 'all:archive']);

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const isFiled = (ref) => typeof ref === 'string' && (ref.startsWith('note:') || ref.startsWith('note-folder:'));
const textOf = (x) => JSON.stringify(x);
const parentOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function parseStampMs(val) {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) return Math.trunc(val);
  if (typeof val === 'string' && val) {
    const ms = Date.parse(val);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return 0;
}

export function formatStampIso(ms) {
  const safe = Number.isFinite(ms) && ms > 0 ? Math.trunc(ms) : Date.now();
  return new Date(safe).toISOString();
}

export function ruleKeyOf(ref) {
  if (typeof ref !== 'string') return '';
  const clean = wholeRef(ref);
  return isFiled(clean) ? sameName(clean) : clean;
}

export function isChapterRuleRef(ref) {
  return typeof ref === 'string' && CHAPTER_PARTS_RE.test(wholeRef(ref));
}

/**
 * Whether two chapter rules are surely about the same chapter (and same within-chapter target):
 * same manuscript id, same within-chapter suffix (ignoring `@numbering`), matching `shared` marks,
 * zero disagreements on any numbering known to both, and at least one non-empty string number in common.
 */
export function sameChapterRule(a, b) {
  if (!a || !b || typeof a.ref !== 'string' || typeof b.ref !== 'string') return false;
  const ma = CHAPTER_PARTS_RE.exec(wholeRef(a.ref));
  const mb = CHAPTER_PARTS_RE.exec(wholeRef(b.ref));
  if (!ma || !mb) return false;
  if (ma[1].toLowerCase() !== mb[1].toLowerCase()) return false;
  const withinA = ma[3].replace(/^@[^#:]*/, '');
  const withinB = mb[3].replace(/^@[^#:]*/, '');
  if (withinA !== withinB) return false;
  const sharedA = Array.isArray(a.shared) ? [...new Set(a.shared)].sort() : [];
  const sharedB = Array.isArray(b.shared) ? [...new Set(b.shared)].sort() : [];
  if (sharedA.length !== sharedB.length || sharedA.some((v, i) => v !== sharedB[i])) return false;
  const na = isObject(a.numbered) ? a.numbered : { first: ma[2] };
  const nb = isObject(b.numbered) ? b.numbered : { first: mb[2] };
  if (!Object.keys(na).length && !Object.keys(nb).length) return ma[2] === mb[2];
  let agreed = false;
  for (const [at, valA] of Object.entries(na)) {
    if (!Object.prototype.hasOwnProperty.call(nb, at)) continue;
    if (nb[at] !== valA) return false;
    if (typeof valA === 'string' && valA.length > 0) agreed = true;
  }
  return agreed;
}

function normalizeRel(raw, isFolder) {
  const s = String(raw ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (isFolder && (!s.trim() || s === '.')) return '';
  if (!s.trim() || s === '.' || s.includes('\0')) return null;
  if (s.split('/').some((seg) => !seg || seg === '.' || seg === '..')) return null;
  return s;
}

function normalizeRef(raw) {
  if (typeof raw !== 'string') return '';
  let s = wholeRef(raw);
  if (!s) return '';
  if (s.startsWith('note:') || s.startsWith('note-folder:')) {
    const colon = s.indexOf(':');
    const prefix = s.slice(0, colon + 1);
    let rel = s.slice(colon + 1).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (prefix === 'note-folder:' && (!rel || rel === '.')) rel = '.';
    s = prefix + rel;
  }
  return s;
}

function inferKind(ref) {
  if (SCOPE_REFS.has(ref)) return 'scope';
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

function cleanNumbered(raw) {
  if (!isObject(raw)) return null;
  const entries = Object.entries(raw)
    .filter(([k, v]) => typeof k === 'string' && k && (typeof v === 'string' || v === null))
    .sort(([a], [b]) => cmpStr(a, b));
  return Object.fromEntries(entries);
}

function cleanStringList(raw) {
  if (!Array.isArray(raw)) return null;
  const list = [...new Set(raw.filter((x) => typeof x === 'string' && x.length > 0))].sort(cmpStr);
  return list.length ? list : null;
}

/** Validate and normalize a press record, returning `null` if malformed. */
export function normalizePress(raw) {
  if (!isObject(raw) || !VALID_OPS.has(raw.op)) return null;
  const stamp = parseStampMs(raw.stamp);
  if (stamp <= 0) return null;
  const computer = typeof raw.computer === 'string' && raw.computer.trim() ? raw.computer.trim() : 'unknown';

  if (raw.op === 'rename') {
    const isFolder = Boolean(raw.isFolder);
    const from = normalizeRel(raw.from, isFolder);
    const to = normalizeRel(raw.to, isFolder);
    if (from === null || to === null || (from === '' && to === '')) return null;
    return {
      op: 'rename',
      from,
      to,
      isFolder,
      computer,
      stamp,
      ...(raw.stays ? { stays: true } : {}),
      ...(raw.keepOld ? { keepOld: true } : {}),
    };
  }

  const ref = normalizeRef(raw.ref);
  if (!ref) return null;
  const files = cleanStringList(raw.files);
  const shared = cleanStringList(raw.shared);
  const numbered = cleanNumbered(raw.numbered);
  const keepFromRename = cleanStringList(
    Array.isArray(raw.keepFromRename) ? raw.keepFromRename.map((r) => ruleKeyOf(r)) : null
  );
  const fromRename = typeof raw.fromRename === 'string' && raw.fromRename.trim()
    ? normalizeRef(raw.fromRename)
    : raw.fromRename === true
      ? true
      : null;

  return {
    op: raw.op,
    ref,
    computer,
    stamp,
    ...(typeof raw.kind === 'string' && raw.kind ? { kind: raw.kind } : {}),
    ...(typeof raw.label === 'string' && raw.label ? { label: raw.label } : {}),
    ...(typeof raw.added === 'string' && raw.added ? { added: raw.added } : {}),
    ...(files ? { files } : {}),
    ...(typeof raw.was === 'string' && raw.was ? { was: raw.was } : {}),
    ...(typeof raw.id === 'string' && raw.id ? { id: raw.id } : {}),
    ...(numbered ? { numbered } : {}),
    ...(shared ? { shared } : {}),
    ...(fromRename ? { fromRename } : {}),
    ...(keepFromRename ? { keepFromRename } : {}),
    ...(raw.auto && (raw.op === 'allow' || (raw.op === 'close' && NOTE_SCOPES.includes(ref))) ? { auto: true } : {}),
  };
}

function depthOf(press) {
  if (press.op === 'rename') {
    const parts = press.from ? press.from.split('/').length : 0;
    return 1 + parts;
  }
  const ref = press.ref;
  if (SCOPE_REFS.has(ref)) return 0;
  if (ref === 'note-folder:.') return 1;
  if (ref.startsWith('note-folder:')) {
    const rel = ref.slice('note-folder:'.length);
    return 1 + rel.split('/').filter(Boolean).length;
  }
  if (ref.startsWith('note:')) {
    const rel = ref.slice('note:'.length);
    return 1 + rel.split('/').filter(Boolean).length;
  }
  if (ref.startsWith('w-') || (ref.startsWith('ms-') && !ref.includes('/'))) return 1;
  return 2;
}

function targetKeyOf(press) {
  if (press.op === 'rename') {
    return `${press.isFolder ? 'D' : 'F'}:${sameName(press.from)}>${sameName(press.to)}:${press.stays ? 1 : 0}:${press.keepOld ? 1 : 0}`;
  }
  const base =
    (press.op === 'allow' || press.op === 'revoke') && isFiled(press.ref)
      ? openedName(press.ref)
      : ruleKeyOf(press.ref);
  if (isChapterRuleRef(press.ref)) {
    return `${base}|n:${press.numbered ? textOf(press.numbered) : ''}|s:${press.shared ? press.shared.join(',') : ''}`;
  }
  if (press.ref.startsWith('h-') && (press.files || press.was || press.id)) {
    return `${base}|f:${press.files ? press.files.join(',') : ''}|w:${press.was || ''}|i:${press.id || ''}`;
  }
  return base;
}

/** Canonical unique string key for exact deduplication of a press. */
export function pressKey(press) {
  return `${press.stamp}|${press.op}|${press.computer}|${targetKeyOf(press)}|${press.fromRename || ''}|${press.keepFromRename ? press.keepFromRename.join(',') : ''}${press.auto ? '|auto' : ''}`;
}

/**
 * Deterministic strict total order on normalized presses:
 * 1. `stamp` ascending (earliest first; latest wins in replay)
 * 2. non-rename (`0`) before `rename` (`1`) at equal stamp so closings travel with concurrent renames
 * 3. `depth` ascending (ancestor before descendant at equal stamp so parent+child snapshots preserve exceptions)
 * 4. `opRank`: open (0) < allow (1) < revoke (2) < close (3) < rename (4) — closed wins ties!
 * 5. automatic `allow` (`0`) before deliberate `allow` (`1`) at equal stamp
 * 6. `computer` ascending
 * 7. `targetKey` ascending
 * 8. `pressKey` ascending
 */
export function comparePress(a, b) {
  if (a.stamp !== b.stamp) return a.stamp - b.stamp;
  const phaseA = a.op === 'rename' ? 1 : 0;
  const phaseB = b.op === 'rename' ? 1 : 0;
  if (phaseA !== phaseB) return phaseA - phaseB;
  const dA = depthOf(a);
  const dB = depthOf(b);
  if (dA !== dB) return dA - dB;
  const rA = OP_RANK[a.op] ?? 9;
  const rB = OP_RANK[b.op] ?? 9;
  if (rA !== rB) return rA - rB;
  const autoA = a.auto ? 0 : 1;
  const autoB = b.auto ? 0 : 1;
  if (autoA !== autoB) return autoA - autoB;
  return cmpStr(a.computer, b.computer) || cmpStr(targetKeyOf(a), targetKeyOf(b)) || cmpStr(pressKey(a), pressKey(b));
}

/**
 * True non-renameable leaf refs (no descendants, never affected by folder/note renames).
 * On these refs, an older press of the exact same `op` and identity is 100% dominated by a
 * later press of the same `op` and identity regardless of any unseen concurrent presses.
 */
function isNonRenameableLeaf(press) {
  if (press.op === 'rename') return false;
  const ref = press.ref;
  if (isFiled(ref) || SCOPE_REFS.has(ref)) return false;
  if (ref.startsWith('w-')) return false; // encloses t-* / a-*
  if (ref.startsWith('ms-')) return false; // manuscripts enclose chapters; chapters carry numbered/shared
  if (ref.startsWith('t-') && !ref.includes(':') && !ref.includes('#')) return false; // encloses t-*:block
  if (ref.startsWith('h-')) return false; // files/was splitting can interact across entries
  return true;
}

/**
 * Pure, deterministic, semilattice-homomorphic compaction of a press set.
 * Drops ONLY records proven redundant by the record itself, identically on every computer:
 * 1. Exact duplicate presses (`pressKey`).
 * 2. Same `(stamp, op, targetKey)` duplicates across computers (keeps highest in `comparePress`,
 *    since no press can ever fall strictly between equal timestamps).
 * 3. Strictly older press of the exact same `(op, targetKey)` on a true non-renameable leaf ref.
 */
export function compactPresses(rawPresses) {
  const byExact = new Map();
  for (const raw of Array.isArray(rawPresses) ? rawPresses : []) {
    const p = normalizePress(raw);
    if (!p) continue;
    const k = pressKey(p);
    if (!byExact.has(k)) byExact.set(k, p);
  }
  const sorted = [...byExact.values()].sort(comparePress);

  // Deduplicate exact same (stamp, op, targetKey) keeping the last in `comparePress` order.
  const sameStampKeep = new Map();
  for (let i = 0; i < sorted.length; i += 1) {
    const p = sorted[i];
    sameStampKeep.set(`${p.stamp}|${p.op}|${targetKeyOf(p)}`, i);
  }

  // For true non-renameable leaf refs, keep only the latest press of each (op, targetKey).
  const leafLatest = new Map();
  for (let i = 0; i < sorted.length; i += 1) {
    const p = sorted[i];
    if (isNonRenameableLeaf(p)) {
      leafLatest.set(`${p.op}|${targetKeyOf(p)}`, i);
    }
  }

  const out = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const p = sorted[i];
    if (sameStampKeep.get(`${p.stamp}|${p.op}|${targetKeyOf(p)}`) !== i) continue;
    if (isNonRenameableLeaf(p) && leafLatest.get(`${p.op}|${targetKeyOf(p)}`) !== i) continue;
    out.push(p);
  }
  return out;
}

/**
 * Fast append of strictly-newer normalized presses onto an already-compacted press array.
 * Produces the exact same array as `compactPresses([...baseCompacted, ...addedNormalized])`
 * when every press in `addedNormalized` has `stamp > maxPressStamp(baseCompacted)`.
 */
export function appendPressesFast(baseCompacted, addedNormalized) {
  const base = Array.isArray(baseCompacted) ? baseCompacted : [];
  const added = compactPresses(addedNormalized);
  if (!added.length) return base;
  if (!base.length) return added;
  const maxBase = maxPressStamp(base);
  if (added[0].stamp <= maxBase) {
    return compactPresses([...base, ...added]);
  }
  const dropLeafKeys = new Set();
  for (const p of added) {
    if (isNonRenameableLeaf(p)) dropLeafKeys.add(`${p.op}|${targetKeyOf(p)}`);
  }
  if (!dropLeafKeys.size) {
    return [...base, ...added];
  }
  const kept = [];
  for (const p of base) {
    if (isNonRenameableLeaf(p) && dropLeafKeys.has(`${p.op}|${targetKeyOf(p)}`)) continue;
    kept.push(p);
  }
  for (const p of added) kept.push(p);
  return kept;
}

/** Pure set union of any number of press arrays (commutative, associative, idempotent). */
export function unionPresses(...sets) {
  const all = [];
  for (const set of sets) {
    if (!Array.isArray(set)) continue;
    for (const p of set) all.push(p);
  }
  return compactPresses(all);
}

/** Highest stamp present across a press array (0 when empty). */
export function maxPressStamp(presses) {
  let max = 0;
  for (const p of Array.isArray(presses) ? presses : []) {
    const s = parseStampMs(p?.stamp);
    if (s > max) max = s;
  }
  return max;
}

/** Monotonic stamp for a new press on this computer: max(nowMs, maxKnownStamp + 1). */
export function nextPressStamp(knownPresses, nowMs = Date.now(), floorStamp = 0) {
  const now = Number.isFinite(nowMs) ? Math.trunc(nowMs) : Date.now();
  const highest = Math.max(maxPressStamp(knownPresses), parseStampMs(floorStamp));
  return Math.max(now, highest + 1);
}

// ---- Pure single-computer rules operations used by replay ----

function ancestorFoldersOf(relPath, isFolder) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const clean = isFolder && norm === '.' ? '' : norm;
  const folders = [];
  if (isFolder) {
    if (clean) {
      const parts = clean.split('/');
      for (let i = parts.length; i >= 1; i -= 1) folders.push(parts.slice(0, i).join('/'));
    }
    folders.push('');
    return folders;
  }
  const parts = clean.split('/');
  for (let i = parts.length - 1; i >= 1; i -= 1) folders.push(parts.slice(0, i).join('/'));
  folders.push('');
  return folders;
}

/** Pure access check matching `agentAccess` in `server/notes/privacy.mjs`. */
export function evaluateAccess(rules, relPath, { isFolder = false, index = null } = {}) {
  const shut = index?.shut || byName(rules?.items || []);
  const open = index?.open || byName(rules?.allow || []);
  const hasNoteExclusions = index ? index.hasNoteExclusions : (shut.same.size > 0 && (rules?.items || []).some((x) => x.ref.startsWith('note:')));
  const findAllowed = (ref) => (open.ref.get(ref) || open.opened.get(openedName(ref)))?.ref || null;
  const findExcluded = (ref) =>
    (shut.ref.get(ref) || shut.same.get(sameName(ref)) || (!findAllowed(ref) && shut.loose.get(looseRef(ref))) || null)?.ref || null;

  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!isFolder) {
    const nRef = `note:${norm}`;
    const ex = findExcluded(nRef);
    if (ex) return { allowed: false, matchedRule: ex };
    const al = findAllowed(nRef);
    if (al) return { allowed: true, matchedRule: al };
    // Only probe conflict-copy base names when at least one `note:` exclusion exists.
    if (hasNoteExclusions) {
      for (const rel of originalsOfNote(norm)) {
        const first = findExcluded(`note:${rel}`);
        if (first) return { allowed: false, matchedRule: first };
      }
    }
  }

  for (const folder of ancestorFoldersOf(norm, isFolder)) {
    const fRef = folder ? `note-folder:${folder}` : 'note-folder:.';
    const ex = findExcluded(fRef);
    if (ex) return { allowed: false, matchedRule: ex };
    const al = findAllowed(fRef);
    if (al) return { allowed: true, matchedRule: al };
  }

  for (const scope of NOTE_SCOPES) {
    if (shut.ref.has(scope)) return { allowed: false, matchedRule: scope };
  }

  return { allowed: true, matchedRule: null };
}

/** Pure `withoutHidden` matching `server/notes/privacy.mjs`. */
export function withoutHiddenRules(rules) {
  const isNote = (x) => x.ref.startsWith('note:');
  const isFolder = (x) => x.ref.startsWith('note-folder:');
  if (!rules.allow.some((x) => isNote(x) || isFolder(x))) return rules;
  const folderAllow = rules.allow.filter((x) => !isNote(x));
  const folderRules = { items: rules.items, allow: folderAllow };
  const shut = byName(rules.items);
  const open = byName(folderAllow);
  const hasNoteExclusions = shut.same.size > 0 && rules.items.some((x) => isNote(x));
  const hasScopeClosed = NOTE_SCOPES.some((s) => shut.ref.has(s));
  const index = { shut, open, hasNoteExclusions };
  const counts = (x) => {
    try {
      if (isNote(x)) return !evaluateAccess(folderRules, x.ref.slice('note:'.length), { isFolder: false, index }).allowed;
      if (!isFolder(x)) return true;
      const raw = x.ref.slice('note-folder:'.length);
      const folder = raw === '.' ? '' : raw;
      if (shut.loose.has(looseRef(x.ref)) && !shut.same.has(sameName(x.ref))) return true;
      return folder
        ? !evaluateAccess(folderRules, parentOf(folder), { isFolder: true, index }).allowed
        : hasScopeClosed;
    } catch {
      return true;
    }
  };
  const allow = rules.allow.filter(counts);
  return allow.length === rules.allow.length ? rules : { ...rules, allow };
}

function filesOf(x) {
  return Array.isArray(x?.files) && x.files.length ? x.files : null;
}

function isOneEntry(a, b) {
  const [mine, theirs] = [filesOf(a), filesOf(b)];
  return (
    (mine && theirs ? mine.some((f) => theirs.includes(f)) : !mine && !theirs) &&
    ['was', 'id'].every((k) => !a[k] || !b[k] || a[k] === b[k])
  );
}

function matchesRule(existing, press) {
  if (isChapterRuleRef(press.ref)) {
    return isChapterRuleRef(existing.ref) && sameChapterRule(existing, press);
  }
  if (press.ref.startsWith('h-')) {
    if (existing.ref !== press.ref) return false;
    return isOneEntry(existing, press);
  }
  if (isFiled(press.ref)) {
    return sameName(existing.ref) === sameName(press.ref);
  }
  return existing.ref === press.ref;
}

function matchesAllowRule(existing, press, { forClose = false } = {}) {
  if (isChapterRuleRef(press.ref)) {
    return isChapterRuleRef(existing.ref) && sameChapterRule(existing, press);
  }
  if (press.ref.startsWith('h-')) {
    if (!existing.ref.startsWith('h-')) return false;
    if (forClose) {
      if (!press.files?.length && !press.id) {
        return (
          existing.ref === press.ref ||
          existing.ref.startsWith(`${press.ref}-`) ||
          existing.was === press.ref ||
          existing.id === press.ref
        );
      }
      if (press.files?.length && existing.files?.some((f) => press.files.includes(f))) return true;
      if (press.id && (existing.id === press.id || (!existing.files?.length && existing.ref === press.id))) return true;
    }
    if (existing.ref !== press.ref) return false;
    return isOneEntry(existing, press);
  }
  if (isFiled(press.ref)) {
    return forClose
      ? sameName(existing.ref) === sameName(press.ref)
      : openedName(existing.ref) === openedName(press.ref);
  }
  return existing.ref === press.ref;
}

function ruleEntryFromPress(press, prev = null) {
  const added = press.added || new Date(press.stamp).toISOString().slice(0, 10);
  const kind = press.kind || inferKind(press.ref);
  const label = press.label !== undefined ? press.label : (isFiled(press.ref) ? press.ref.slice(press.ref.indexOf(':') + 1) : '');
  const files = press.files || prev?.files || null;
  const mergedFiles = press.files && prev?.files ? [...new Set([...prev.files, ...press.files])].sort(cmpStr) : files;
  const numbered = press.numbered !== undefined ? press.numbered : (prev?.numbered ?? null);
  const shared = press.shared || prev?.shared || null;
  return {
    ref: press.ref,
    kind,
    label,
    added,
    ...(press.op === 'close' ? { closedAt: formatStampIso(press.stamp) } : {}),
    ...(mergedFiles?.length ? { files: mergedFiles } : {}),
    ...(press.was || prev?.was ? { was: press.was || prev.was } : {}),
    ...(press.id || prev?.id ? { id: press.id || prev.id } : {}),
    ...(numbered !== null ? { numbered } : {}),
    ...(shared?.length ? { shared } : {}),
    ...(press.fromRename ? { fromRename: press.fromRename } : {}),
  };
}

function waitingEntry(rule, items) {
  const own = nameOfWaiting(rule);
  const moved = { ...rule, was: rule.was || rule.ref };
  const refs = new Set(items.map((x) => x.ref));
  let ref = own;
  for (let n = 2; refs.has(ref) && !isOneEntry(items.find((x) => x.ref === ref), moved); n += 1) {
    ref = `${own}-${n}`;
  }
  return { ...moved, ref };
}

function isWithinPath(rel, isFolder, nameFn) {
  const own = nameFn(isFolder ? (rel ? `note-folder:${rel}` : 'note-folder:.') : `note:${rel}`);
  const inside = [`note:${rel}/`, `note-folder:${rel}/`].map(nameFn);
  return (ref) => nameFn(ref) === own || (isFolder && Boolean(rel) && inside.some((p) => nameFn(ref).startsWith(p)));
}

function applyRename(state, press) {
  const { from, to, isFolder, stays = false, keepOld = false } = press;
  const kindPrefix = isFolder ? 'note-folder:' : 'note:';
  const ownFromRef = `${kindPrefix}${from}`;
  const ownToRef = `${kindPrefix}${to}`;
  const ownFromSame = sameName(ownFromRef);
  const ownFromOpen = openedName(ownFromRef);
  const ownToSame = sameName(ownToRef);
  const hasFromSub = isFolder && Boolean(from);
  const fromFolderPrefixSame = hasFromSub ? sameName(`note-folder:${from}/`) : '';
  const fromNotePrefixSame = hasFromSub ? sameName(`note:${from}/`) : '';
  const fromFolderPrefixOpen = hasFromSub ? openedName(`note-folder:${from}/`) : '';
  const fromNotePrefixOpen = hasFromSub ? openedName(`note:${from}/`) : '';
  const hasToSub = isFolder && Boolean(to);
  const toFolderPrefixSame = hasToSub ? sameName(`note-folder:${to}/`) : '';
  const toNotePrefixSame = hasToSub ? sameName(`note:${to}/`) : '';

  const fromMatchSame = (ref) => {
    const k = sameName(ref);
    return k === ownFromSame || (hasFromSub && (k.startsWith(fromFolderPrefixSame) || k.startsWith(fromNotePrefixSame)));
  };
  const fromMatchOpen = (ref) => {
    const k = openedName(ref);
    return k === ownFromOpen || (hasFromSub && (k.startsWith(fromFolderPrefixOpen) || k.startsWith(fromNotePrefixOpen)));
  };
  const toMatchSame = (ref) => {
    const k = sameName(ref);
    return k === ownToSame || (hasToSub && (k.startsWith(toFolderPrefixSame) || k.startsWith(toNotePrefixSame)));
  };

  const renameRefSame = (ref) => {
    const k = sameName(ref);
    if (k === ownFromSame) return ownToRef;
    if (hasFromSub) {
      if (k.startsWith(fromFolderPrefixSame)) return `note-folder:${to}/${restOf(ref, from)}`;
      if (k.startsWith(fromNotePrefixSame)) return `note:${to}/${restOf(ref, from)}`;
    }
    return ref;
  };
  const renameRefOpen = (ref) => {
    const k = openedName(ref);
    if (k === ownFromOpen) return ownToRef;
    if (hasFromSub) {
      if (k.startsWith(fromFolderPrefixOpen)) return `note-folder:${to}/${restOf(ref, from)}`;
      if (k.startsWith(fromNotePrefixOpen)) return `note:${to}/${restOf(ref, from)}`;
    }
    return ref;
  };

  // Duplicate rename guard: if nothing real (non-`fromRename` item, or `fromRename` not already
  // targeting `to`, or any `allow`) sits at `from`, this rename has already been applied -> no-op.
  const hasRealItemAtFrom = state.items.some((x) => {
    if (!fromMatchSame(x.ref)) return false;
    if (!x.fromRename) return true;
    return typeof x.fromRename === 'string' ? !toMatchSame(x.fromRename) : true;
  });
  const hasAllowAtFrom = state.allow.some((x) => fromMatchOpen(x.ref));
  if (!hasRealItemAtFrom && !hasAllowAtFrom) return state;

  const diffFromTo = sameName(from) !== sameName(to);
  const atTo = isFolder && diffFromTo ? toMatchSame : () => false;
  const dedupeItems = (list) => {
    const out = new Map();
    for (const x of list) {
      const k = isFiled(x.ref) ? sameName(x.ref) : x.ref;
      const prev = out.get(k);
      if (!prev || (prev.fromRename && !x.fromRename)) out.set(k, x);
    }
    return [...out.values()];
  };

  // Drop any prior rename marker on the destination path so moving an open folder onto it stays open.
  const baseItems = state.items.filter((x) => !(x.fromRename && atTo(x.ref)));
  const movedFrom = new Map();
  const shutRaw = baseItems.map((x) => {
    const nextRef = renameRefSame(x.ref);
    if (nextRef !== x.ref) {
      movedFrom.set(sameName(x.ref), { old: x, toRef: nextRef });
      const { fromRename: _drop, ...rest } = x;
      return { ...rest, ref: nextRef, label: nextRef.slice(nextRef.indexOf(':') + 1) };
    }
    if (typeof x.fromRename === 'string') {
      const nextTarget = renameRefSame(x.fromRename);
      if (nextTarget !== x.fromRename) return { ...x, fromRename: nextTarget };
    }
    return x;
  });

  let items = dedupeItems(shutRaw);
  const shouldKeepOld = stays || (keepOld && isFolder && diffFromTo);
  if (shouldKeepOld && movedFrom.size) {
    const present = new Set(items.map((y) => (isFiled(y.ref) ? sameName(y.ref) : y.ref)));
    const left = [];
    for (const { old, toRef } of movedFrom.values()) {
      if (!present.has(sameName(old.ref))) {
        left.push(stays ? old : { ...old, fromRename: toRef });
      }
    }
    if (left.length) items = dedupeItems([...items, ...left]);
  }

  // Move allows and remember which ones actually travelled from `from` -> `to`.
  const movedAllowKeys = new Set();
  const rawAllow = state.allow.map((x) => {
    const nextRef = renameRefOpen(x.ref);
    if (nextRef === x.ref) return x;
    movedAllowKeys.add(sameName(nextRef));
    return { ...x, ref: nextRef, label: nextRef.slice(nextRef.indexOf(':') + 1) };
  });
  const seenAllow = new Set();
  let allow = [];
  const itemKeys = new Set(items.map((x) => (isFiled(x.ref) ? sameName(x.ref) : x.ref)));
  for (const x of rawAllow) {
    const k = isFiled(x.ref) ? sameName(x.ref) : x.ref;
    // Closed item at the destination always wins over an allow at the same address.
    if (itemKeys.has(k)) continue;
    const ak = isFiled(x.ref) ? openedName(x.ref) : x.ref;
    if (seenAllow.has(ak)) continue;
    seenAllow.add(ak);
    allow.push(x);
  }

  // `closedWhereItIs`: moving into a different parent folder that is closed strips allows that travelled there.
  if (sameName(parentOf(from)) !== sameName(parentOf(to))) {
    const destParent = parentOf(to);
    if (!evaluateAccess({ items, allow }, destParent, { isFolder: true }).allowed) {
      allow = allow.filter((x) => !movedAllowKeys.has(sameName(x.ref)));
    }
  }

  return withoutHiddenRules({ items, allow });
}

function pruneAutoAllows(autoAllows, allowList) {
  if (!autoAllows || autoAllows.size === 0) return;
  const present = new Set(allowList.map((x) => (isFiled(x.ref) ? openedName(x.ref) : x.ref)));
  for (const k of [...autoAllows]) {
    if (!present.has(k)) autoAllows.delete(k);
  }
}

/** Apply one normalized press to `{ items, allow }`, returning the next `{ items, allow }`. */
export function applyOnePress(state, press, { includeOpen = true, revoked = null, autoAllows = null, autoScopes = null } = {}) {
  if (!includeOpen && (press.op === 'open' || press.op === 'allow')) return state;

  if (press.op === 'rename') {
    const { from, to, isFolder } = press;
    if (revoked && revoked.size > 0) {
      const ownFrom = sameName(`${isFolder ? 'note-folder' : 'note'}:${from}`);
      const ownTo = sameName(`${isFolder ? 'note-folder' : 'note'}:${to}`);
      const prefF = isFolder && from ? sameName(`note-folder:${from}/`) : '';
      const prefN = isFolder && from ? sameName(`note:${from}/`) : '';
      for (const k of [...revoked]) {
        if (k === ownFrom) revoked.add(ownTo);
        else if (prefF && k.startsWith(prefF)) revoked.add(sameName(`note-folder:${to}/${k.slice(prefF.length)}`));
        else if (prefN && k.startsWith(prefN)) revoked.add(sameName(`note:${to}/${k.slice(prefN.length)}`));
      }
    }
    if (autoAllows && autoAllows.size > 0) {
      const ownFromOpen = openedName(`${isFolder ? 'note-folder' : 'note'}:${from}`);
      const ownToOpen = openedName(`${isFolder ? 'note-folder' : 'note'}:${to}`);
      const prefFOpen = isFolder && from ? openedName(`note-folder:${from}/`) : '';
      const prefNOpen = isFolder && from ? openedName(`note:${from}/`) : '';
      for (const k of [...autoAllows]) {
        if (k === ownFromOpen) {
          autoAllows.delete(k);
          autoAllows.add(ownToOpen);
        } else if (prefFOpen && k.startsWith(prefFOpen)) {
          autoAllows.delete(k);
          autoAllows.add(openedName(`note-folder:${to}/${k.slice(prefFOpen.length)}`));
        } else if (prefNOpen && k.startsWith(prefNOpen)) {
          autoAllows.delete(k);
          autoAllows.add(openedName(`note:${to}/${k.slice(prefNOpen.length)}`));
        }
      }
    }
    const next = applyRename(state, press);
    pruneAutoAllows(autoAllows, next.allow);
    return next;
  }

  if (press.op === 'close') {
    const isScope = NOTE_SCOPES.includes(press.ref);
    const isAutoScopeClose = Boolean(press.auto) && isScope;
    const isRootClose = !press.auto && (isScope || press.ref === 'note-folder:.');
    const folderRel =
      !press.auto && press.ref.startsWith('note-folder:') && press.ref !== 'note-folder:.'
        ? press.ref.slice('note-folder:'.length)
        : null;
    const folderPrefF = folderRel ? sameName(`note-folder:${folderRel}/`) : '';
    const folderPrefN = folderRel ? sameName(`note:${folderRel}/`) : '';

    if (isAutoScopeClose) {
      if (!state.items.some((x) => x.ref === press.ref)) {
        autoScopes?.add(press.ref);
      }
    } else if (isScope) {
      autoScopes?.delete(press.ref);
    }

    const allow = state.allow.filter((x) => {
      if (matchesAllowRule(x, press, { forClose: true })) return false;
      if (!press.auto && autoAllows && autoAllows.size > 0 && isFiled(x.ref) && autoAllows.has(openedName(x.ref))) {
        if (isRootClose) return false;
        if (folderRel) {
          const sx = sameName(x.ref);
          if (sx.startsWith(folderPrefF) || sx.startsWith(folderPrefN)) return false;
        }
      }
      return true;
    });
    pruneAutoAllows(autoAllows, allow);

    // Memory entry with same `h-*` ref but disjoint `files` -> keep both (park the one with `files` as waiting).
    if (press.ref.startsWith('h-')) {
      const sameRef = state.items.find((x) => x.ref === press.ref);
      if (sameRef && !isOneEntry(sameRef, press)) {
        if (press.files?.length) {
          const items = state.items.map((x) => (x === sameRef && !filesOf(x) && !x.id ? { ...x, id: x.ref } : x));
          items.push(waitingEntry(ruleEntryFromPress(press), items));
          return { items, allow };
        }
        if (filesOf(sameRef)) {
          const rest = state.items.filter((x) => x !== sameRef);
          const bare = { ...ruleEntryFromPress(press), ...(!press.id ? { id: press.ref } : {}) };
          const items = [...rest, bare];
          items.push(waitingEntry(sameRef, items));
          return { items, allow };
        }
      }
    }
    const prevIdx = state.items.findIndex((x) => matchesRule(x, press));
    const prev = prevIdx >= 0 ? state.items[prevIdx] : null;
    const entry = ruleEntryFromPress(press, prev);
    const items = prevIdx >= 0
      ? state.items.map((x, i) => (i === prevIdx ? entry : x))
      : [...state.items, entry];
    return { items, allow };
  }

  if (press.op === 'open') {
    const key = ruleKeyOf(press.ref);
    if (revoked) revoked.delete(key);
    if (NOTE_SCOPES.includes(press.ref)) autoScopes?.delete(press.ref);
    const keepSet = new Set(press.keepFromRename || []);
    const items = state.items.filter((x) => {
      if (matchesRule(x, press)) return false;
      if (isFiled(press.ref) && typeof x.fromRename === 'string' && sameName(x.fromRename) === key && !keepSet.has(sameName(x.ref))) {
        return false;
      }
      return true;
    });
    // `open` removes direct exclusion (and `withoutHiddenRules` drops any now-redundant inner allows).
    const next = withoutHiddenRules({ items, allow: state.allow });
    pruneAutoAllows(autoAllows, next.allow);
    return next;
  }

  if (press.op === 'allow') {
    const key = ruleKeyOf(press.ref);
    const allowKey = isFiled(press.ref) ? openedName(press.ref) : press.ref;
    if (press.auto) {
      if (revoked?.has(key)) return state;
      if (isFiled(press.ref)) {
        const isFolder = press.ref.startsWith('note-folder:');
        const rawRel = press.ref.slice(press.ref.indexOf(':') + 1);
        const rel = rawRel === '.' ? '' : rawRel;
        const withoutAutoScope = {
          items: autoScopes?.size ? state.items.filter((x) => !autoScopes.has(x.ref)) : state.items,
          allow: state.allow,
        };
        if (!evaluateAccess(withoutAutoScope, rel, { isFolder }).allowed) return state;
      } else if (state.items.some((x) => matchesRule(x, press))) {
        return state;
      }
    } else {
      if (revoked) revoked.delete(key);
      if (autoAllows) autoAllows.delete(allowKey);
      if (press.ref === 'note-folder:.' && autoScopes) {
        for (const x of state.items) {
          if (NOTE_SCOPES.includes(x.ref)) autoScopes.add(x.ref);
        }
      }
    }
    const keepSet = new Set(press.keepFromRename || []);
    const items = state.items.filter((x) => {
      if (matchesRule(x, press)) return false;
      if (isFiled(press.ref) && typeof x.fromRename === 'string' && sameName(x.fromRename) === key && !keepSet.has(sameName(x.ref))) {
        return false;
      }
      return true;
    });
    const prevIdx = state.allow.findIndex((x) => matchesAllowRule(x, press));
    const prev = prevIdx >= 0 ? state.allow[prevIdx] : null;
    if (press.auto && prevIdx < 0) {
      autoAllows?.add(allowKey);
    }
    const entry = ruleEntryFromPress(press, prev);
    const allow = prevIdx >= 0
      ? state.allow.map((x, i) => (i === prevIdx ? entry : x))
      : [...state.allow, entry];
    const next = withoutHiddenRules({ items, allow });
    pruneAutoAllows(autoAllows, next.allow);
    return next;
  }

  if (press.op === 'revoke') {
    // `revoke` ONLY removes from `allow` and NEVER touches `items`.
    if (revoked) revoked.add(ruleKeyOf(press.ref));
    if (autoAllows) autoAllows.delete(isFiled(press.ref) ? openedName(press.ref) : press.ref);
    const allow = state.allow.filter((x) => !matchesAllowRule(x, press));
    return { items: state.items, allow };
  }

  return state;
}

/**
 * Incrementally replay strictly-newer presses on top of an already-replayed `{ items, allow }` state.
 * Exact equivalent of full `replayPresses` whenever all `addedPresses` have stamps strictly above
 * every press that produced `baseState`.
 */
export function replayIncremental(baseState, addedPresses, { includeOpen = true, alreadyNormalized = false, returnMeta = false } = {}) {
  const sorted = alreadyNormalized ? addedPresses : compactPresses(addedPresses);
  const revoked = new Set(baseState?.revoked || []);
  const autoAllows = new Set(baseState?.autoAllows || []);
  const autoScopes = new Set(baseState?.autoScopes || []);
  let state = {
    items: Array.isArray(baseState?.items) ? [...baseState.items] : [],
    allow: Array.isArray(baseState?.allow) ? [...baseState.allow] : [],
  };
  for (const press of sorted) {
    state = applyOnePress(state, press, { includeOpen, revoked, autoAllows, autoScopes });
  }
  const byRef = (a, b) => cmpStr(a.ref, b.ref);
  const items = state.items.sort(byRef);
  const allow = state.allow.sort(byRef);
  return returnMeta ? { items, allow, revoked, autoAllows, autoScopes } : { items, allow };
}

/**
 * Pure replay of a press set into `{ items, allow, revoked, autoAllows, autoScopes }`
 * (internal metadata for incremental replay).
 */
export function replayPressesWithMeta(rawPresses, { includeOpen = true, alreadyCompacted = false } = {}) {
  const sorted = alreadyCompacted ? rawPresses : compactPresses(rawPresses);
  const revoked = new Set();
  const autoAllows = new Set();
  const autoScopes = new Set();
  let state = { items: [], allow: [] };
  for (const press of sorted) {
    state = applyOnePress(state, press, { includeOpen, revoked, autoAllows, autoScopes });
  }
  const byRef = (a, b) => cmpStr(a.ref, b.ref);
  return {
    items: state.items.sort(byRef),
    allow: state.allow.sort(byRef),
    revoked,
    autoAllows,
    autoScopes,
  };
}

/**
 * Pure replay of a press set into `{ items, allow }`.
 * Replays presses in canonical `comparePress` order with exact single-computer semantics.
 * When `includeOpen` is `false` (used only when the main file is missing/unreadable), only
 * `close` and `rename` presses are applied.
 */
export function replayPresses(rawPresses, { includeOpen = true, alreadyCompacted = false } = {}) {
  const { items, allow } = replayPressesWithMeta(rawPresses, { includeOpen, alreadyCompacted });
  return { items, allow };
}

function listOf(list) {
  return (Array.isArray(list) ? list : [])
    .filter((x) => isObject(x) && typeof x.ref === 'string' && x.ref.trim())
    .map((x) => ({ ...x, ref: normalizeRef(x.ref) }));
}

function parseLegacyOpenedEntries(key, val) {
  const nk = ruleKeyOf(key);
  if (!nk || val == null) return [];
  const list = Array.isArray(val) ? val : [val];
  const out = [];
  for (const item of list) {
    if (typeof item === 'string' || typeof item === 'number') {
      const s = parseStampMs(item);
      if (s > 0) out.push({ ref: nk, stamp: s, numbered: null, shared: null });
    } else if (isObject(item)) {
      const s = parseStampMs(item.at ?? item.openedAt ?? item.stamp);
      if (s > 0) {
        out.push({
          ref: nk,
          stamp: s,
          numbered: cleanNumbered(item.numbered),
          shared: cleanStringList(item.shared),
        });
      }
    }
  }
  return out;
}

function entryMatchesAny(entry, list, { isAllow = false } = {}) {
  return list.some((other) => {
    if (isChapterRuleRef(entry.ref)) return isChapterRuleRef(other.ref) && sameChapterRule(entry, other);
    if (entry.ref.startsWith('h-')) return other.ref === entry.ref && isOneEntry(entry, other);
    if (isFiled(entry.ref)) return isAllow ? openedName(other.ref) === openedName(entry.ref) : sameName(other.ref) === sameName(entry.ref);
    return other.ref === entry.ref;
  });
}

/**
 * Extract the press set from a `privacy/exclusions.json` document:
 * - If `doc.presses` is present, starts from those presses and checks whether `doc.items` /
 *   `doc.allow` were modified outside `doc.presses` (e.g. edited by hand or by an older version
 *   that preserved `doc.presses` untouched). Any diff is synthesized as presses at the file's time
 *   (`max(doc.updated, mtimeMs, maxPressStamp + 1)`), ignoring temporary `doc.staged` crash-safety entries.
 * - If `doc.presses` is absent (older version or hand-written file), synthesizes presses from
 *   `doc.items`, `doc.allow`, and any legacy `doc.opened` / `doc.closed` maps at the file's time.
 */
function isTopLevelFiledRef(ref) {
  if (typeof ref !== 'string') return false;
  if (ref.startsWith('note-folder:')) {
    const rel = ref.slice('note-folder:'.length);
    return Boolean(rel) && rel !== '.' && !rel.includes('/');
  }
  if (ref.startsWith('note:')) {
    const rel = ref.slice('note:'.length);
    return Boolean(rel) && !rel.includes('/');
  }
  return false;
}

/**
 * For files from an earlier press-bearing build that wrote automatic `ensureSharedNotesClosedOnce`
 * or `closeNotesToCome` presses without `auto: true`, recognize both the automatic `close
 * all:linked-notes` scope press and the consecutive top-level allowances emitted immediately
 * after it for folders/notes that computer never closed.
 */
export function markLegacyAutoAllows(presses) {
  if (!Array.isArray(presses) || presses.length === 0) return { presses, changed: false };
  if (!presses.some((p) => p.op === 'close' && p.ref === NOTE_SCOPES[0] && !p.auto)) {
    return { presses, changed: false };
  }

  const byComputer = new Map();
  for (let i = 0; i < presses.length; i += 1) {
    const p = presses[i];
    if (!byComputer.has(p.computer)) byComputer.set(p.computer, []);
    byComputer.get(p.computer).push(i);
  }

  const autoIdx = new Set();
  for (const indices of byComputer.values()) {
    const closedBefore = new Set();
    let scopePos = -1;
    for (let k = 0; k < indices.length; k += 1) {
      const p = presses[indices[k]];
      if (p.op === 'close' && p.ref === NOTE_SCOPES[0]) {
        scopePos = k;
        break;
      }
      if (p.op === 'close') closedBefore.add(ruleKeyOf(p.ref));
    }
    if (scopePos < 0) continue;
    const scopeIdx = indices[scopePos];
    if (presses[scopeIdx].auto) continue;
    let expectStamp = presses[scopeIdx].stamp + 1;
    let foundAutoAllows = 0;
    for (let k = scopePos + 1; k < indices.length; k += 1) {
      const idx = indices[k];
      const p = presses[idx];
      if (p.stamp !== expectStamp) break;
      if (p.op === 'revoke' && p.ref === 'note-folder:.') {
        expectStamp += 1;
        continue;
      }
      if (p.op === 'allow' && isTopLevelFiledRef(p.ref) && !closedBefore.has(ruleKeyOf(p.ref))) {
        if (!p.auto) autoIdx.add(idx);
        foundAutoAllows += 1;
        expectStamp += 1;
        continue;
      }
      break;
    }
    if (foundAutoAllows > 0) {
      autoIdx.add(scopeIdx);
    }
  }

  if (!autoIdx.size) return { presses, changed: false };
  const marked = presses.map((p, i) => (autoIdx.has(i) ? { ...p, auto: true } : p));
  return { presses: compactPresses(marked), changed: true };
}

export function pressesFromDoc(doc, { mtimeMs = 0, computer = 'external', returnProjected = false } = {}) {
  if (!isObject(doc)) return returnProjected ? { presses: [], projected: null } : [];
  const docItems = listOf(doc.items);
  const docAllow = listOf(doc.allow);
  const updatedMs = parseStampMs(doc.updated);
  const mtime = Number.isFinite(mtimeMs) && mtimeMs > 0 ? Math.trunc(mtimeMs) : 0;

  if (Array.isArray(doc.presses)) {
    const base = markLegacyAutoAllows(compactPresses(doc.presses)).presses;
    const projected = replayPressesWithMeta(base, { alreadyCompacted: true });

    // Exclude temporary crash-safety staging (`rulesAtBothNames`) from hand-edit diff detection.
    const stagedItems = Array.isArray(doc.staged?.items) ? new Set(doc.staged.items.map(ruleKeyOf)) : null;
    const stagedDropAllow = Array.isArray(doc.staged?.dropAllow) ? new Set(doc.staged.dropAllow.map(ruleKeyOf)) : null;

    const addedItems = docItems.filter(
      (x) => !entryMatchesAny(x, projected.items) && !(stagedItems && stagedItems.has(ruleKeyOf(x.ref)))
    );
    const removedItems = projected.items.filter((x) => !entryMatchesAny(x, docItems));
    const addedAllow = docAllow.filter((x) => !entryMatchesAny(x, projected.allow, { isAllow: true }));
    const removedAllow = projected.allow.filter(
      (x) =>
        !entryMatchesAny(x, docAllow, { isAllow: true }) &&
        !entryMatchesAny(x, docItems) &&
        !(stagedDropAllow && stagedDropAllow.has(ruleKeyOf(x.ref)))
    );

    if (!addedItems.length && !removedItems.length && !addedAllow.length && !removedAllow.length) {
      const { presses: upgraded, changed } = markLegacyAutoAllows(base);
      if (changed) return returnProjected ? { presses: upgraded, projected: null } : upgraded;
      return returnProjected ? { presses: base, projected } : base;
    }

    const diffStamp = Math.max(updatedMs, mtime, maxPressStamp(base) + 1);
    const synthetic = [];
    for (const x of addedItems) {
      synthetic.push(
        normalizePress({
          op: 'close',
          ref: x.ref,
          computer,
          stamp: Math.max(parseStampMs(x.closedAt), diffStamp),
          kind: x.kind,
          label: x.label,
          added: x.added,
          files: x.files,
          was: x.was,
          id: x.id,
          numbered: x.numbered,
          shared: x.shared,
          fromRename: x.fromRename,
        })
      );
    }
    for (const x of removedItems) {
      synthetic.push(
        normalizePress({
          op: 'open',
          ref: x.ref,
          computer,
          stamp: diffStamp,
          numbered: x.numbered,
          shared: x.shared,
          files: x.files,
          was: x.was,
          id: x.id,
        })
      );
    }
    for (const x of addedAllow) {
      synthetic.push(
        normalizePress({
          op: 'allow',
          ref: x.ref,
          computer,
          stamp: Math.max(parseStampMs(x.openedAt), diffStamp),
          kind: x.kind,
          label: x.label,
          added: x.added,
          files: x.files,
          was: x.was,
          id: x.id,
          numbered: x.numbered,
          shared: x.shared,
        })
      );
    }
    for (const x of removedAllow) {
      synthetic.push(
        normalizePress({
          op: 'revoke',
          ref: x.ref,
          computer,
          stamp: diffStamp,
          numbered: x.numbered,
          shared: x.shared,
          files: x.files,
          was: x.was,
          id: x.id,
        })
      );
    }
    let merged = compactPresses([...base, ...synthetic.filter(Boolean)]);
    merged = markLegacyAutoAllows(merged).presses;
    return returnProjected ? { presses: merged, projected: null } : merged;
  }

  // Legacy file (no `presses` array) or brand-new hand-written file.
  const baseStamp = updatedMs || mtime || 1;
  const hasAutoScope =
    Boolean(doc.sharedNotesClosedOnce) &&
    docItems.some((x) => x.ref === NOTE_SCOPES[0]) &&
    docAllow.some((x) => parseStampMs(x.openedAt) === 0 && isTopLevelFiledRef(x.ref));
  const out = [];
  for (const x of docItems) {
    out.push(
      normalizePress({
        op: 'close',
        ref: x.ref,
        computer,
        stamp: parseStampMs(x.closedAt) || baseStamp,
        kind: x.kind,
        label: x.label,
        added: x.added,
        files: x.files,
        was: x.was,
        id: x.id,
        numbered: x.numbered,
        shared: x.shared,
        fromRename: x.fromRename,
        ...(hasAutoScope && x.ref === NOTE_SCOPES[0] ? { auto: true } : {}),
      })
    );
  }
  for (const x of docAllow) {
    const openedStamp = parseStampMs(x.openedAt);
    const isLegacyAuto = hasAutoScope && openedStamp === 0 && isTopLevelFiledRef(x.ref);
    out.push(
      normalizePress({
        op: 'allow',
        ref: x.ref,
        computer,
        stamp: openedStamp || baseStamp,
        kind: x.kind,
        label: x.label,
        added: x.added,
        files: x.files,
        was: x.was,
        id: x.id,
        numbered: x.numbered,
        shared: x.shared,
        ...(isLegacyAuto ? { auto: true } : {}),
      })
    );
  }
  if (isObject(doc.opened)) {
    for (const [k, v] of Object.entries(doc.opened)) {
      for (const e of parseLegacyOpenedEntries(k, v)) {
        out.push(
          normalizePress({
            op: 'open',
            ref: e.ref,
            computer,
            stamp: e.stamp,
            numbered: e.numbered,
            shared: e.shared,
          })
        );
      }
    }
  }
  if (isObject(doc.closed)) {
    for (const [k, v] of Object.entries(doc.closed)) {
      const s = parseStampMs(v);
      const nk = ruleKeyOf(k);
      if (nk && s > 0) {
        out.push(normalizePress({ op: 'revoke', ref: nk, computer, stamp: s }));
      }
    }
  }
  const compacted = compactPresses(out.filter(Boolean));
  return returnProjected ? { presses: compacted, projected: null } : compacted;
}

function isNonFiledDenied(entry, state) {
  const items = state?.items || [];
  const allow = state?.allow || [];
  if (items.some((x) => matchesRule(x, entry))) return true;
  if (allow.some((x) => matchesAllowRule(x, entry))) return false;
  const ref = entry.ref;
  if (ref.startsWith('ms-') && ref.includes('/')) {
    const ms = ref.slice(0, ref.indexOf('/'));
    if (items.some((x) => x.ref === ms || x.ref === 'all:manuscripts')) return true;
  } else if (ref.startsWith('ms-')) {
    if (items.some((x) => x.ref === 'all:manuscripts')) return true;
  } else if (ref.startsWith('h-')) {
    if (items.some((x) => x.ref === 'all:memory')) return true;
  } else if (ref.startsWith('t-') && ref.includes(':')) {
    const text = ref.slice(0, ref.indexOf(':'));
    if (items.some((x) => x.ref === text)) return true;
  }
  return false;
}

/**
 * Whether an undated `allow` entry from a legacy file (no `presses` array) must be ignored
 * because known presses or another legacy document deny or explicitly revoked that path.
 */
function isLegacyAllowDenied(entry, knownPresses, knownState, otherLegacyDocs) {
  if (isFiled(entry.ref)) {
    const isFolder = entry.ref.startsWith('note-folder:');
    const rawRel = entry.ref.slice(entry.ref.indexOf(':') + 1);
    const rel = rawRel === '.' ? '' : rawRel;
    if (!evaluateAccess(knownState, rel, { isFolder }).allowed) return true;
    for (const other of otherLegacyDocs) {
      if (!evaluateAccess(other, rel, { isFolder }).allowed) return true;
    }
  } else {
    if (isNonFiledDenied(entry, knownState)) return true;
    for (const other of otherLegacyDocs) {
      if (isNonFiledDenied(entry, other)) return true;
    }
  }
  // Check the latest press targeting this exact allowance in `knownPresses` (handles the case
  // where this computer's local journal recorded a `revoke` for an inner path whose parent was
  // only closed in the legacy file).
  let lastOp = null;
  for (const p of knownPresses) {
    if (p.op === 'rename') continue;
    if (p.op === 'close' && matchesAllowRule(entry, p, { forClose: true })) lastOp = 'close';
    else if ((p.op === 'revoke' || p.op === 'allow' || p.op === 'open') && matchesAllowRule(entry, p)) lastOp = p.op;
  }
  return lastOp === 'revoke' || lastOp === 'close';
}

/**
 * Extract the combined press set from any mix of modern (`doc.presses`) documents, legacy
 * (no `doc.presses`) documents, and local journal presses. Undated allowances from legacy
 * documents never outrank a known closing or revocation.
 *
 * Returns `{ presses, projected }` where `projected` is non-null when already replayed from
 * the exact same press set (avoiding a redundant replay).
 */
export function extractPressesFromSources(docs, localPresses = [], { mtimes = null } = {}) {
  const list = Array.isArray(docs) ? docs : [];
  const pressDocs = [];
  const legacyDocs = [];
  for (let i = 0; i < list.length; i += 1) {
    const doc = list[i];
    if (!isObject(doc)) continue;
    const mtimeMs = Array.isArray(mtimes) ? mtimes[i] || 0 : 0;
    if (Array.isArray(doc.presses)) pressDocs.push({ doc, mtimeMs });
    else legacyDocs.push({ doc, mtimeMs });
  }

  const local = Array.isArray(localPresses) ? localPresses : [];
  if (legacyDocs.length === 0 && pressDocs.length === 1) {
    const { presses: docPresses, projected } = pressesFromDoc(pressDocs[0].doc, {
      mtimeMs: pressDocs[0].mtimeMs,
      returnProjected: true,
    });
    if (local.length === 0) {
      return { presses: docPresses, projected };
    }
    // Fast subset check: if every local press is already present in `docPresses`, reuse `projected`.
    if (projected) {
      const docKeys = new Set(docPresses.map(pressKey));
      let allPresent = true;
      for (const lp of local) {
        const norm = normalizePress(lp);
        if (norm && !docKeys.has(pressKey(norm))) {
          allPresent = false;
          break;
        }
      }
      if (allPresent) return { presses: docPresses, projected };
    }
    return { presses: unionPresses(local, docPresses), projected: null };
  }

  const knownPressSets = [local];
  for (const { doc, mtimeMs } of pressDocs) {
    knownPressSets.push(pressesFromDoc(doc, { mtimeMs }));
  }
  const knownPresses = unionPresses(...knownPressSets);
  if (legacyDocs.length === 0) {
    return { presses: knownPresses, projected: null };
  }

  const knownState = replayPresses(knownPresses, { alreadyCompacted: true });
  const normalizedLegacy = legacyDocs.map(({ doc, mtimeMs }) => ({
    doc: { ...doc, items: listOf(doc.items), allow: listOf(doc.allow) },
    mtimeMs,
    isUndated:
      parseStampMs(doc.updated) === 0 &&
      !listOf(doc.items).some((x) => parseStampMs(x?.closedAt) > 0),
  }));

  const datedSets = [];
  const undatedEntries = [];
  for (let i = 0; i < normalizedLegacy.length; i += 1) {
    const entry = normalizedLegacy[i];
    const others = normalizedLegacy.filter((_, j) => j !== i).map((e) => e.doc);
    const filteredAllow = entry.doc.allow.filter((a) =>
      parseStampMs(a.openedAt) > 0
        ? true
        : !isLegacyAllowDenied(a, knownPresses, knownState, others)
    );
    const filteredDoc = { ...entry.doc, allow: filteredAllow };
    if (entry.isUndated) {
      undatedEntries.push(filteredDoc);
    } else {
      datedSets.push(pressesFromDoc(filteredDoc, { mtimeMs: entry.mtimeMs }));
    }
  }

  let allPresses = unionPresses(knownPresses, ...datedSets);
  if (undatedEntries.length) {
    const fallbackStamp = Math.max(maxPressStamp(allPresses) + 1, 1);
    const extra = undatedEntries.map((d) => pressesFromDoc(d, { mtimeMs: fallbackStamp }));
    allPresses = unionPresses(allPresses, ...extra);
  }
  return { presses: allPresses, projected: null };
}

/**
 * Build a full `privacy/exclusions.json` document from a press set + auxiliary non-press fields.
 */
export function buildRulesDocFromPresses(
  presses,
  {
    allowedUnisolatedAgents = [],
    sharedNotesClosedOnce = false,
    updatedMs = 0,
    staged = null,
    includeOpen = true,
    alreadyCompacted = false,
    precomputedState = null,
  } = {}
) {
  const compacted = alreadyCompacted ? presses : compactPresses(presses);
  const { items, allow } =
    precomputedState && includeOpen
      ? precomputedState
      : replayPresses(compacted, { includeOpen, alreadyCompacted: true });
  const maxMs = Math.max(maxPressStamp(compacted), parseStampMs(updatedMs));
  const out = {
    version: 1,
    updated: maxMs > 0 ? formatStampIso(maxMs) : null,
    items,
    allow,
    allowedUnisolatedAgents: [...new Set(allowedUnisolatedAgents)].sort(cmpStr),
    presses: compacted,
  };
  if (sharedNotesClosedOnce) out.sharedNotesClosedOnce = true;
  if (staged && ((Array.isArray(staged.items) && staged.items.length) || (Array.isArray(staged.dropAllow) && staged.dropAllow.length))) {
    out.staged = staged;
  }
  return out;
}
