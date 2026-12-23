// What you said about an entry whose file has no `id` in it. Such an entry's id can pass to another file, so a rule
// about it also keeps the names of its `files`, and holds for these under any id.
import { slugify } from '../fs-atomic.mjs';

const names = (rule, file) => Boolean(file && rule.files?.includes(file));
const stem = (file) => file.replace(/\.md$/i, '');

/** What a rule read from the disk says about its files: `{ files, was, id }`, or {}. */
export function filesOfRule(rule) {
  const files = (Array.isArray(rule.files) ? rule.files : []).filter((f) => typeof f === 'string' && f);
  const said = ['was', 'id'].filter((key) => typeof rule[key] === 'string' && rule[key]);
  return files.length ? { files, ...Object.fromEntries(said.map((key) => [key, rule[key]])) } : {};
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
 */
export function rulesOfOthers(rules, ref, ids, { strip = true, wait = false } = {}) {
  const now = ids.given.get(ref)?.file;
  const idOf = new Map([...ids.given].map(([id, { file }]) => [file, id]));
  const out = [];
  const moving = [];
  for (const x of rules) {
    const files = x.files?.filter((f) => f !== now);
    if (x.ref === ref && (!now || !x.files || (!strip && names(x, now)))) continue;
    if (strip && files && !files.length) continue;
    (x.ref === ref ? moving : out).push(strip && files ? { ...x, files } : x);
  }
  while (moving.length) {
    const { was = null, ...rule } = withIdOfFile(moving.pop(), ids);
    const file = rule.files.find((f) => idOf.has(f));
    if (!file && !wait) continue;
    const away = wait && rule.files.some((f) => !ids.names.has(f)) ? was || rule.ref : null;
    let id = idOf.get(file);
    if (!file) {
      const own = `h-file-${slugify(stem(rule.files[0]), 'entry')}`;
      const free = (at) => out.every((x) => x.ref !== at || (x.was === away && x.files?.[0] === rule.files[0]));
      id = own;
      for (let n = 2; !free(id); n += 1) id = `${own}-${n}`;
    }
    const there = out.findIndex((x) => x.ref === id);
    let { files } = rule;
    let waits = away;
    if (there >= 0) {
      const [other] = out.splice(there, 1);
      if (file && other.files && !names(other, file)) moving.push(other);
      else {
        files = [...new Set([...files, ...(other.files || [])])];
        waits ||= other.was;
      }
    }
    out.push({ ...rule, ref: id, label: rule.label || stem(rule.files[0]), files, ...(waits ? { was: waits } : {}) });
  }
  return out;
}

/**
 * The ids no new entry may get: those the entries have now, also the ones that are not written in their files, and
 * those of a rule that names its files, because it may be about an entry that has another id by now.
 */
export function idsTaken(rules, ids) {
  return new Set([...ids.carried, ...ids.given.keys(), ...[...rules.items, ...rules.allow].filter((x) => x.files).flatMap((x) => [x.ref, x.was || x.ref, x.id || x.ref])]);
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
 * - an entry that was given an `id` of its own since has a rule for that id too.
 * What you opened to agents is never opened for another file: it is listed under the id its entry has now, and given
 * up when the entry is gone and another has its id. When it has the id of a private one that is gone, the rule of
 * that one waits for its file.
 */
export function learnFiles({ items, allow }, ids) {
  let news = false;
  const idOf = new Map([...ids.given].map(([id, { file }]) => [file, id]));
  const learn = (rule) => {
    if (rule.was && idOf.has(rule.files[0])) {
      const { was, ...back } = withIdOfFile(rule, ids);
      const id = idOf.get(rule.files[0]);
      news = true;
      return items.some((x) => x.ref === id) ? back : { ...back, ref: id };
    }
    const { file, long } = ids.given.get(rule.ref) || {};
    if (!rule.ref.startsWith('h-') || !long || rule.files?.some((f) => ids.names.has(f))) return rule;
    news = true;
    return { ...rule, files: [...(rule.files || []), file] };
  };
  const open = (rule) => {
    if (!rule.files) return [learn(rule)];
    const id = idOf.get(rule.files.find((f) => idOf.has(f))) || (ids.given.has(rule.ref) ? null : rule.ref);
    if (id === rule.ref) return [rule];
    news = true;
    return id ? [{ ...rule, ref: id }] : [];
  };
  const next = { items: items.map(learn), allow: allow.flatMap(open) };
  for (const rule of [...next.allow]) {
    const { ref } = rule;
    const file = rule.files?.find((f) => f === ids.given.get(ref)?.file);
    if (!file || next.items.some((x) => names(x, file)) || !next.items.some((x) => x.ref === ref)) continue;
    news = true;
    // Two computers can say so: a mark that names no file is about the one that has the id.
    if (next.items.some((x) => x.ref === ref && !x.files)) {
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
