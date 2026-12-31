// What you said about an entry whose file has no `id` in it. Such an entry's id can pass to another file, so a rule
// about it also keeps the names of its `files`, and holds for these under any id. A rule about an entry that has one
// written in it names no file and keeps that `id`: another file can be known by it for a while.
import { slugify } from '../fs-atomic.mjs';

const names = (rule, file) => Boolean(file && rule.files?.includes(file));
const stem = (file) => file.replace(/\.md$/i, '');
/** The file of the entry that has `id` written in it. */
const fileWith = (id, ids) => [...ids.given.values()].find((x) => x.says === id)?.file;
/** The name of a rule that waits for its file, which is `h-file-…` and says what it is about. */
export const nameOfWaiting = (rule) => `h-file-${slugify(rule.files ? stem(rule.files[0]) : rule.id.replace(/^h-/, ''), 'entry')}`;

/** What a rule read from the disk says about its files: `{ files, was, id }`, or {}; and of a chapter `shared` and `numbered` (`manuscripts/shared-numbers.mjs`, `manuscripts/chapter-numbers.mjs`). */
export function filesOfRule(rule) {
  const files = (Array.isArray(rule.files) ? rule.files : []).filter((f) => typeof f === 'string' && f);
  const said = ['was', 'id'].filter((key) => typeof rule[key] === 'string' && rule[key]);
  const numbered = rule.numbered && typeof rule.numbered === 'object' && { numbered: rule.numbered };
  const fromRename = typeof rule.fromRename === 'string' && rule.fromRename.trim()
    ? { fromRename: rule.fromRename.trim() }
    : rule.fromRename === true
      ? { fromRename: true }
      : {};
  const closedAt = typeof rule.closedAt === 'string' && rule.closedAt.trim()
    ? { closedAt: rule.closedAt.trim() }
    : {};
  const openedAt = typeof rule.openedAt === 'string' && rule.openedAt.trim()
    ? { openedAt: rule.openedAt.trim() }
    : {};
  const stamps = { ...closedAt, ...openedAt };
  const hasFromRename = Boolean(fromRename.fromRename);
  if (Array.isArray(rule.shared) || numbered) return { ...(Array.isArray(rule.shared) && { shared: rule.shared }), ...numbered, ...fromRename, ...stamps };
  return files.length || said.includes('id') || hasFromRename || closedAt.closedAt || openedAt.openedAt
    ? { ...(files.length ? { files } : {}), ...Object.fromEntries(said.map((key) => [key, rule[key]])), ...fromRename, ...stamps }
    : {};
}

/** The mark with the `id` that is written in its file: then it also holds when that file has another name and other words. */
export function withIdOfFile(rule, ids) {
  const id = rule.files?.map((f) => ids.wrote.get(f)).find(Boolean);
  return id && id !== rule.id ? { ...rule, id } : rule;
}

/**
 * What is left of the rules when you say something new about the entry with the id `ref`. Its file is taken out of
 * every rule that names it (`strip`, else only a rule of that id gives way to the new one). A rule of that id that
 * names another file is about another entry, and goes along to the id that one has.
 *
 * When a file of such a rule is not there, it may be away, or be any other entry of that day by now, under a new
 * name. Then the rule waits (`wait`, else it is given up) under a name of its own, and `was` keeps the id it was
 * about: it holds for all of that day that you did not open. `ids` is what `idsOfEntries` gives.
 *
 * So it is with a rule that names no file but the `id` written in it, when the entry known by that id is another.
 */
export function rulesOfOthers(rules, ref, ids, { strip = true, wait = false } = {}) {
  const now = ids.given.get(ref)?.file;
  const idOf = new Map([...ids.given].map(([id, { file }]) => [file, id]));
  const out = [];
  const moving = [];
  const its = ids.wrote.get(now);
  for (const x of rules) {
    if (now && !x.files && x.id) {
      if (x.id !== its) {
        (x.ref === ref ? moving : out).push(x);
        continue;
      }
      // What you open may go by another id than the one written in it. The entry that has that one was private with it.
      const { file } = ids.given.get(x.ref) || {};
      if (strip && x.ref !== ref) {
        const { id, was, ...rest } = x;
        if (file && file !== now && !rules.some((y) => names(y, file))) out.push({ ...rest, files: [file] });
        continue;
      }
    }
    const files = x.files?.filter((f) => f !== now);
    if (x.ref === ref && (!now || !x.files || (!strip && names(x, now)))) continue;
    if (strip && files && !files.length) continue;
    (x.ref === ref ? moving : out).push(strip && files ? { ...x, files } : x);
  }
  while (moving.length) {
    const { was = null, ...rule } = withIdOfFile(moving.pop(), ids);
    const file = rule.files ? rule.files.find((f) => idOf.has(f)) : fileWith(rule.id, ids);
    if (!file && !wait) continue;
    const away = wait && (rule.files ? rule.files.some((f) => !ids.names.has(f)) : !file) ? was || rule.ref : null;
    let id = idOf.get(file);
    if (!file) {
      const own = nameOfWaiting(rule);
      const free = (at) => out.every((x) => x.ref !== at || (x.was === away && x.files?.[0] === rule.files?.[0] && (rule.files || x.id === rule.id)));
      id = own;
      for (let n = 2; !free(id); n += 1) id = `${own}-${n}`;
    }
    const there = out.findIndex((x) => x.ref === id);
    let files = rule.files || (file ? [file] : []);
    let waits = away;
    if (there >= 0) {
      const [other] = out.splice(there, 1);
      if (file && (other.files ? !names(other, file) : other.id && other.id !== ids.wrote.get(file))) moving.push(other);
      else {
        files = [...new Set([...files, ...(other.files || [])])];
        waits ||= other.was;
      }
    }
    out.push({ ...rule, ref: id, label: rule.label || (files.length ? stem(files[0]) : ''), ...(files.length ? { files } : {}), ...(waits ? { was: waits } : {}) });
  }
  return out;
}

/**
 * The ids no new entry may get: those the entries have now, also the ones that are not written in their files, and
 * those of a rule that names its files, because it may be about an entry that has another id by now.
 */
export function idsTaken(rules, ids) {
  return new Set([...ids.carried, ...ids.given.keys(), ...[...rules.items, ...rules.allow].filter((x) => x.files || x.was).flatMap((x) => [x.ref, x.was || x.ref, x.id || x.ref])]);
}

/**
 * The files a new rule for `ref` names: that of its entry when it has no `id` in it or another file has the same
 * one, and those its rule had.
 */
export function filesFor(rules, ref, ids) {
  const { file, long: other, says } = ids.given.get(ref) || {};
  const long = other || (says && [...ids.given.values()].some((x) => x.says === says && x.file !== file));
  const before = rules.filter((x) => x.ref === ref && names(x, file)).flatMap((x) => x.files);
  const files = [...new Set([...before, ...(long ? [file] : [])])];
  return files.length ? { files } : {};
}

/**
 * The mark of an entry that has the same `id` written in it as the entry `ref`: one of them is a copy of the other.
 * Only one is known by that id, and which one changes as files come and go.
 */
export function ruleOfTwin(items, ref, ids) {
  const { file, says } = ids.given.get(ref) || {};
  if (!says) return null;
  return items.find((x) => (says !== ref && x.ref === says) || x.was === says || x.id === says || x.files?.some((f) => f !== file && ids.wrote.get(f) === says)) || null;
}

/** Whether a rule still holds for the entry `ref` after its own was taken away: then only an opening opens it. */
export function heldByOthers(rules, before, ref, ids) {
  const { file } = ids.given.get(ref) || {};
  return Boolean(file) && (rules.some((x) => x.was) || before.some((x) => names(x, file) && x.files.length > 1));
}

/**
 * The rules with what can be learnt from the entries as they are now, or null when there is nothing new:
 * - a rule from an earlier version, or for a file that was renamed since, learns the file that has its id;
 * - a rule that waited for its file has the id of that one when it is back;
 * - a rule about an entry that has an `id` written in it keeps that. When the id is now that of a file without one, it
 *   may have been about either: both are private, each by itself;
 * - an entry that was given an `id` of its own since has a rule for that id too.
 * What you opened to agents is never opened for another file: it is listed under the id its entry has now, and given
 * up when the entry is gone and another has its id. When it has the id of a private one that is gone, the rule of
 * that one waits for its file.
 */
export function learnFiles({ items, allow }, ids) {
  let news = false;
  const idOf = new Map([...ids.given].map(([id, { file }]) => [file, id]));
  const taken = new Set(items.map((x) => x.ref));
  const learn = (rule) => {
    const back = rule.files ? rule.files[0] : rule.id && fileWith(rule.id, ids);
    if (rule.was && idOf.has(back)) {
      const { was, ...its } = withIdOfFile({ ...rule, files: rule.files || [back] }, ids);
      const id = idOf.get(back);
      news = true;
      if (taken.has(id)) return [its];
      taken.add(id);
      return [{ ...its, ref: id }];
    }
    if (!rule.ref.startsWith('h-') || rule.was || (!rule.files && rule.id)) return [rule];
    const { file, long, says } = ids.given.get(rule.ref) || {};
    if (!rule.files && (says === rule.ref || fileWith(rule.ref, ids))) {
      news = true;
      const known = { ...rule, id: rule.ref };
      if (says === rule.ref || items.some((x) => names(x, file))) return [known];
      const other = { ...rule, files: [file] };
      const own = nameOfWaiting(other);
      let ref = own;
      for (let n = 2; taken.has(ref); n += 1) ref = `${own}-${n}`;
      taken.add(ref);
      return [known, { ...other, ref }];
    }
    if (!long || rule.files?.some((f) => ids.names.has(f))) return [rule];
    news = true;
    return [{ ...rule, files: [...(rule.files || []), file] }];
  };
  const open = (rule) => {
    // Of two that it may be about, neither is opened.
    if (!rule.files && !rule.id) return learn(rule).length > 1 ? [] : learn(rule);
    const its = rule.files ? rule.files.find((f) => idOf.has(f)) : fileWith(rule.id, ids);
    const id = idOf.get(its) || (ids.given.has(rule.ref) ? null : rule.ref);
    if (id === rule.ref) return [rule];
    news = true;
    return id ? [{ ...rule, ref: id }] : [];
  };
  const next = { items: items.flatMap(learn), allow: allow.flatMap(open) };
  for (const rule of [...next.allow]) {
    const { ref } = rule;
    const file = rule.files?.find((f) => f === ids.given.get(ref)?.file);
    if (!file || next.items.some((x) => names(x, file)) || !next.items.some((x) => x.ref === ref)) continue;
    news = true;
    // Two computers can say so: a mark that names no file is about the one that has the id.
    if (next.items.some((x) => x.ref === ref && !x.files && !x.id)) {
      next.allow = next.allow.filter((x) => x !== rule);
      continue;
    }
    next.items = rulesOfOthers(next.items, ref, ids, { strip: false, wait: true });
  }
  const said = new Set(next.items.map((x) => x.ref));
  for (const [id, { file, long }] of ids.given) {
    if (long || said.has(id)) continue;
    const rule = next.items.find((x) => names(x, file));
    if (!rule) continue;
    news = true;
    next.items.push({ ...rule, ref: id, files: [file] });
  }
  return news ? next : null;
}
