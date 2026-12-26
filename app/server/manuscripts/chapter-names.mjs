// What you say to agents about a chapter is about that chapter, whatever number it has. Numbers change: a second move from
// Obsidian gives new ones, and an earlier day or version comes back with those of then. So a chapter has a name of its own,
// `own` in `manuscript.json`, that nothing changes. In a draft that never got other numbers it is the number, and is not
// written; a list with `ownNames` says the name of every chapter. A file that no list names goes by its name and its words.
//
// One rule holds everything: when a chapter of a draft is closed, agents may read only those chapters of it that are known
// to be open, `open` in `privacy/exclusions.json`: `{ "<draft>": ["<own>"] }`. Whatever else lies there, or comes back from
// anywhere, is closed until you open it.
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { safeResolve, todayIso } from '../fs-atomic.mjs';
import { hashOf } from '../given-ids.mjs';
import { discoverUnlistedChapters, fileNameKey, formatChapterKey, hashBytes, numberInName } from './paths.mjs';
import { isChapterRef, listsOf } from './shared-numbers.mjs';

export const plain = (text) => text.replace(/\s+/g, ' ').trim();
const isNumber = (name) => /^\d{2,}$/.test(name);
const partsOf = (ref) => /^([^/]+)\/([^@#:]+)(@[^#:]*)?(.*)$/s.exec(ref) || [];
export const isOfDraft = (msId) => (rule) => isChapterRef(rule.ref) && rule.ref.toLowerCase().startsWith(`${msId}/`.toLowerCase());
const isWhole = (rule) => isChapterRef(rule.ref) && !partsOf(rule.ref)[4]; // of a chapter, not only of a paragraph in it
export const chaptersOf = (meta) => (Array.isArray(meta?.chapters) ? meta.chapters : []).filter((c) => c && Number.isInteger(Number(c.n)));

export const newName = () => `c-${crypto.randomBytes(5).toString('hex')}`;
/** The name of a file that no list names: another one with other words. */
export const nameOfFile = (file, rev) => `f-${hashOf(`${String(file).normalize('NFC')}\n${rev}`).slice(0, 16)}`;
/** The name of a chapter in this list, or null when the list should say it and does not. */
export const nameOf = (meta, c) => (typeof c.own === 'string' && c.own ? c.own : meta?.ownNames ? null : formatChapterKey(Number(c.n)));
/** All its names: two computers can have given it two (`also`). */
export const namesOf = (meta, c) => [nameOf(meta, c) || nameOfFile(c.file, c.n), ...(Array.isArray(c.also) ? c.also.filter((x) => typeof x === 'string') : [])];
/** How a list writes that the chapter `n` has this name. */
export const goesBy = (meta, name, n) => (meta?.ownNames || name !== formatChapterKey(Number(n)) ? { own: name } : {});
/**
 * Undo, and a version that the page brings back, bring a chapter that is not listed by its number, which another one may have had
 * too. So the list keeps in `had`, for each number, the names and the words of those that left it or are about to come: `gone` is `[{ n, own, rev }]`.
 */
export const leaving = (meta, gone) => {
  const had = { ...meta.had };
  for (const { n, own, rev } of gone) {
    const nn = formatChapterKey(Number(n));
    if (own && rev && (meta.ownNames || had[nn] || own !== nn)) had[nn] = [...(had[nn] || []).filter((x) => x.own !== own || x.rev !== rev), { own, rev }].slice(-8);
  }
  return Object.keys(had).length ? { had } : {};
};
/** Whether another chapter had the number `n` that this one gets. */
export const wasAnothers = (meta, n, own) => (meta.had?.[formatChapterKey(Number(n))] || []).some((x) => x.own !== own);
/** The name of the chapter that comes back as `n` with these words: null when nobody can say. */
export const nameOfGone = (meta, n, rev) => {
  const nn = formatChapterKey(Number(n)), its = meta.had?.[nn], names = [...new Set((Array.isArray(its) ? its : []).filter((x) => x.rev === rev).map((x) => x.own))];
  return names.length === 1 ? names[0] : its || meta.ownNames ? null : nn;
};
/** The same list with the name of every chapter written down. */
export const withNames = (meta) => ({ ...meta, ownNames: true, chapters: (meta.chapters || []).map((c) => (c && nameOf(meta, c) ? { ...c, own: nameOf(meta, c) } : c)) });
/** The name of a rule's chapter. */
export const nameInRule = (rule) => (typeof rule.own === 'string' && rule.own) || partsOf(rule.ref)[2];

/**
 * The chapters of a draft as they are shown: `{ rows, title, unread, named }`, rows of `{ ref, names, title, file, rev, sure }`. Every file
 * counts, listed or not, and with the lists of two computers every chapter of both. `sure` is false when the chapter's own
 * file is not there and another one is read in its place. Null when there is no such draft.
 */
export async function shownIn(archiveDir, msId) {
  const dir = safeResolve(archiveDir, 'manuscripts', msId);
  const { lists, unread, names } = await listsOf(dir);
  if (!lists.length && !unread.length) return null;
  const files = names.filter((f) => /\.md$/i.test(f)), here = new Map(files.map((f) => [fileNameKey(f), f])), listed = new Set(), rows = [];
  for (const meta of lists) for (const c of chaptersOf(meta)) if (typeof c.file === 'string') listed.add(fileNameKey(c.file));
  const others = files.filter((f) => !listed.has(fileNameKey(f)));
  for (const meta of lists) {
    for (const c of chaptersOf(meta)) {
      const file = typeof c.file === 'string' ? here.get(fileNameKey(c.file)) : null, n = Number(c.n);
      rows.push({ ref: `${msId}/${formatChapterKey(n)}`, names: namesOf(meta, c), title: c.title || '', file, sure: Boolean(file) || !others.some((f) => numberInName(f) === n) });
    }
  }
  if (lists.length && others.length) {
    const used = new Set(files.filter((f) => !others.includes(f))), sorted = files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    for (const u of await discoverUnlistedChapters(archiveDir, msId, dir, chaptersOf(lists[0]), used, sorted, typeof lists[0].nextN === 'number' ? lists[0].nextN : 1)) {
      rows.push({ ref: `${msId}/${u.nn}`, names: [nameOfFile(u.file, u.rev)], title: u.title, file: u.file, rev: u.rev, sure: true });
    }
  }
  return { rows, title: lists[0]?.title || msId, unread: unread.length > 0, named: lists.some((x) => x.ownNames) || unread.some((text) => text.includes('"ownNames"')) };
}

/** What the rules say of the names of a draft's chapters. Rules from before there were names say nothing of `open`: then its numbers are. */
export function knownIn(rules, msId) {
  const shut = new Set(rules.items.filter((x) => isOfDraft(msId)(x) && isWhole(x)).map(nameInRule)), open = rules.open?.[msId];
  return (names) => Boolean(names?.length) && names.every((x) => !shut.has(x) && (open ? open.includes(x) : isNumber(x)));
}
export const isGuarded = (rules, msId) => rules.items.some((x) => isOfDraft(msId)(x) && isWhole(x));

/**
 * The rules as they are written, about the numbers that the chapters have now. A rule whose chapter is not there is called
 * `ms-x/03@gone`. With it, for no writer of the rules to see, `shown`: of every draft with a closed chapter
 * `{ rows, isOpen }`, and `mayRead(ref)`.
 */
export async function underNumbersNow(archiveDir, raw) {
  const list = (key) => (Array.isArray(raw?.[key]) ? raw[key] : []).filter((x) => typeof x?.ref === 'string');
  const of = (x) => (isChapterRef(x.ref.trim()) ? partsOf(x.ref.trim())[1] : null);
  const rules = { items: list('items'), allow: list('allow'), open: raw?.open }, ids = [...new Set([...rules.items, ...rules.allow].map(of).filter(Boolean))];
  if (!ids.length) return raw;
  const shown = new Map(), whole = [];
  for (const msId of ids) {
    if (!/^ms-[a-z0-9-]+$/i.test(msId)) continue;
    const draft = await shownIn(archiveDir, msId);
    if (!draft) continue;
    if (draft.unread) {
      const its = [...rules.items, ...rules.allow].filter(isOfDraft(msId));
      if (draft.named || rules.open?.[msId] || its.some((x) => x.own)) whole.push({ ref: msId, kind: 'manuscript', label: draft.title, added: its[0].added });
      continue;
    }
    const known = knownIn(rules, msId);
    const under = (x) => {
      if (!isOfDraft(msId)(x)) return [x];
      const name = nameInRule(x), [, id, nn, , within] = partsOf(x.ref.trim()), refs = [...new Set(draft.rows.filter((r) => r.names.includes(name)).map((r) => r.ref))];
      return (refs.length ? refs : [`${id}/${isNumber(nn) ? nn : '00'}@gone`]).map((ref) => {
        const { own: _, ...rest } = x, says = partsOf(ref)[2] === name && !ref.includes('@') ? {} : { own: name };
        return ref + within === x.ref && says.own === x.own ? x : { ...rest, ref: ref + within, ...says };
      });
    };
    if (isGuarded(rules, msId)) {
      const isOpen = (r) => r.sure && known(r.names), shut = new Set(draft.rows.filter((r) => !isOpen(r)).map((r) => r.ref));
      const open = new Set(draft.rows.map((r) => r.ref).filter((ref) => !shut.has(ref)));
      // Of what was written down before the numbers changed, `raw.numbered`, only the words say which chapter it means.
      const has = (ref, words) => draft.rows.filter((r) => r.ref === ref && r.file).some((r) => { try { return plain(readFileSync(safeResolve(archiveDir, 'manuscripts', msId, r.file), 'utf8')).includes(words); } catch { return false; } });
      shown.set(msId.toLowerCase(), { rows: draft.rows, known, open, has, since: Date.parse(raw.numbered?.[msId] || '') || 0 });
    }
    // One rule for each: two chapters with one name would each get those of both, and more with every time they are written.
    const once = (all) => { const said = new Set(); return all.filter((x) => { const key = `${x.ref} ${nameInRule(x)}`; return !isOfDraft(msId)(x) || (!said.has(key) && said.add(key)); }); };
    [rules.items, rules.allow] = [once(rules.items.flatMap(under)), once(rules.allow.flatMap(under))];
  }
  const items = [...rules.items, ...whole.filter((x) => !rules.items.some((y) => y.ref === x.ref))];
  return withShown({ ...raw, items, ...(rules.allow.length ? { allow: rules.allow } : {}) }, { shown });
}

/** Not to be written down, so nothing that copies the rules takes it along. */
export const withShown = (rules, { shown }) => (shown ? Object.defineProperty(rules, 'shown', { value: shown, configurable: true }) : rules);
const draftIn = (rules, ref) => rules.shown?.get(String(partsOf(ref)[1]).toLowerCase());

/** The chapter `ref` when it is closed only because nothing says that it is open; null when it is open, or its draft has no closed chapter. */
export function closedToo(rules, ref) {
  const draft = rules.shown && isChapterRef(ref) && draftIn(rules, ref), at = draft && ref.split(/[:#]/)[0];
  return !draft || draft.open.has(at) ? null : { ref: at, kind: 'chapter', label: draft.rows.find((r) => r.ref === at)?.title || at };
}
/**
 * The same for a `ref` that was written down `when` with `words` from the chapter: before the numbers of its draft changed it may have
 * meant another one. `isAfter` compares the times.
 */
export function closedThen(rules, ref, when, words, isAfter) {
  const draft = rules.shown && isChapterRef(ref) && draftIn(rules, ref), at = draft && ref.split(/[:#]/)[0];
  // The number of a file that no list names goes by the files beside it.
  if (!draft || (!draft.rows.some((r) => r.ref === at && r.rev) && (!draft.since || isAfter(when, draft.since)))) return null;
  const said = plain(String(words || '')).replace(/…$/, '').trim();
  return said && draft.has(at, said) ? null : { ref: at, kind: 'chapter', label: at, reason: 'The chapters of this manuscript have other numbers since, and nobody can say which one was meant.' };
}
/** All of these that are shown, for you to see and to open. */
export const allClosedToo = (rules) => {
  const said = new Set(rules.items.map((x) => x.ref)), refs = [...(rules.shown?.values() || [])].flatMap((d) => d.rows.map((r) => r.ref));
  return [...new Set(refs)].filter((ref) => !said.has(ref)).map((ref) => closedToo(rules, ref)).filter(Boolean);
};

/** Before you open the chapter `ref`: a rule for each other one of its draft that is closed only beside a closed one. They stay so when that was the last. */
export const beside = (rules, ref) => {
  const draft = draftIn(rules, ref), at = ref.split(/[:#]/)[0], shut = rules.items.filter(isOfDraft(partsOf(ref)[1])).map(nameInRule);
  return (draft?.rows || []).filter((r) => r.ref !== at && !draft.known(r.names) && !r.names.some((x) => shut.includes(x)))
    .map((r) => ({ ref: r.ref, kind: 'chapter', label: r.title || r.ref, added: todayIso(), ...(r.names[0] === partsOf(r.ref)[2] ? {} : { own: r.names[0] }) }));
};

/** When something is closed, nobody can say of a chapter that is not here whether it has the same words: only those that are here stay known to be open. */
export const onlyHere = (open, rows) => open.filter((x) => rows.some((r) => r.names.includes(x)));
const without = (list, names) => list.filter((x) => !names.includes(x));
/** `open` with these chapters of a draft, and only of drafts that have a closed one. */
export function openWith(items, open, msId, names) {
  const next = Object.fromEntries(Object.entries({ ...open, ...(names && { [msId]: [...new Set(names)].sort() }) }).filter(([id]) => isGuarded({ items }, id)));
  return Object.keys(next).length ? { open: next } : {};
}

/**
 * What a new rule about the chapter `ref` says besides, and which chapters of its draft are open then: `{ own, names }`. Those that are
 * shown when the first one is closed are open. While the list cannot be read nobody knows which one is meant, and none is.
 */
export async function sayingOf(archiveDir, rules, ref, closed) {
  const msId = partsOf(ref)[1], draft = isChapterRef(ref) && /^ms-[a-z0-9-]+$/i.test(msId) ? await shownIn(archiveDir, msId) : null;
  if (!draft) return { own: {}, msId, names: null };
  const gone = [...rules.items, ...rules.allow].find((x) => x.ref === ref && ref.includes('@'));
  const its = gone ? [nameInRule(gone)] : draft.rows.filter((r) => r.ref === ref.split(/[:#]/)[0]).flatMap((r) => r.names), shown = draftIn(rules, ref);
  const own = its.length && its[0] !== partsOf(ref)[2] ? { own: its[0] } : {};
  if (/[:#]/.test(ref)) return { own, msId, names: null };
  if (draft.unread) return { own, msId, names: closed ? [] : rules.open?.[msId] || null };
  const open = rules.open?.[msId] || draft.rows.filter((r) => !shown || shown.open.has(r.ref)).flatMap((r) => r.names);
  return { own, msId, names: closed ? without(onlyHere(open, draft.rows), its) : [...open, ...its] };
}

/** The names of the chapters that agents may read now and whose files stay, should no list name them in a moment. */
export async function namesOfOpenFiles(archiveDir, msId, rules, stay) {
  const draft = rules.shown?.get(msId.toLowerCase()), out = [];
  for (const r of draft?.rows || []) {
    if (!r.file || !draft.open.has(r.ref) || !stay(r.file)) continue;
    const buf = await fs.readFile(safeResolve(archiveDir, 'manuscripts', msId, r.file)).catch(() => null);
    if (buf) out.push(nameOfFile(r.file, hashBytes(buf)));
  }
  return out;
}
