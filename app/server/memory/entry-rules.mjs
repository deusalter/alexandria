// What you said about an entry whose file has no `id` in it. Such an entry's id can pass to another file, so a rule
// about it also keeps the names of its `files`, and holds for these under any id.
import { slugify } from '../fs-atomic.mjs';

const names = (rule, file) => Boolean(file && rule.files?.includes(file));
const stem = (file) => file.replace(/\.md$/i, '');

/** The file names in a rule as it was read from the disk, as `{ files }`, or {}. */
export function filesOfRule(rule) {
  const files = (Array.isArray(rule.files) ? rule.files : []).filter((f) => typeof f === 'string' && f);
  return files.length ? { files } : {};
}

/** The rules without those about the entry that has the id `ref` now. */
const withoutIts = (rules, ref, now) => rules.filter((x) => !names(x, now) && (x.ref !== ref || (now && x.files)));

/**
 * What is left of the rules when you say something new about the entry with the id `ref`. A rule of that id that
 * names another file is about another entry, and goes along to the id that one has. When its file is not there,
 * it waits for it under a name of its own (`wait`), or is given up. `ids` is what `idsOfEntries` gives.
 */
export function rulesOfOthers(rules, ref, ids, { wait = false } = {}) {
  const rest = withoutIts(rules, ref, ids.given.get(ref)?.file);
  const idOf = new Map([...ids.given].map(([id, { file }]) => [file, id]));
  const moving = rest.filter((x) => x.ref === ref);
  const out = rest.filter((x) => x.ref !== ref);
  while (moving.length) {
    const rule = moving.pop();
    const file = rule.files.find((f) => idOf.has(f));
    if (!file && !wait) continue;
    const id = file ? idOf.get(file) : `h-file-${slugify(stem(rule.files[0]), 'entry')}`;
    const there = out.findIndex((x) => x.ref === id);
    let files = rule.files;
    if (there >= 0) {
      const [other] = out.splice(there, 1);
      if (file && other.files && !names(other, file)) moving.push(other);
      else files = [...new Set([...files, ...(other.files || [])])];
    }
    out.push({ ...rule, ref: id, label: rule.label || stem(rule.files[0]), files });
  }
  return out;
}

/**
 * The ids no new entry may get: those the entries have now, also the ones that are not written in their files, and
 * those of a rule that names its files, because it may be about an entry that has another id by now.
 */
export function idsTaken(rules, ids) {
  return new Set([...ids.carried, ...ids.given.keys(), ...[...rules.items, ...rules.allow].filter((x) => x.files).map((x) => x.ref)]);
}

/** The files a new rule for `ref` names: that of its entry when it has no `id` in it, and those named before. */
export function filesFor(rules, ref, ids) {
  const { file, long } = ids.given.get(ref) || {};
  const before = rules.filter((x) => names(x, file)).flatMap((x) => x.files);
  const files = [...new Set([...before, ...(long ? [file] : [])])];
  return files.length ? { files } : {};
}

/**
 * The rules with what can be learnt from the entries as they are now, or null when there is nothing new:
 * - a rule from an earlier version, or for a file that was renamed since, learns the file that has its id;
 * - an entry that was given an `id` of its own since has a rule for that id too.
 * What you opened to agents is never opened for another file: it is listed under the id its entry has now, and given
 * up when the entry is gone and another has its id.
 */
export function learnFiles({ items, allow }, ids) {
  let news = false;
  const learn = (rule) => {
    const { file, long } = ids.given.get(rule.ref) || {};
    if (!rule.ref.startsWith('h-') || !long || rule.files?.some((f) => ids.names.has(f))) return rule;
    news = true;
    return { ...rule, files: [...(rule.files || []), file] };
  };
  const idOf = new Map([...ids.given].map(([id, { file }]) => [file, id]));
  const open = (rule) => {
    if (!rule.files) return [learn(rule)];
    const id = idOf.get(rule.files.find((f) => idOf.has(f))) || (ids.given.has(rule.ref) ? null : rule.ref);
    if (id === rule.ref) return [rule];
    news = true;
    return id ? [{ ...rule, ref: id }] : [];
  };
  const next = { items: items.map(learn), allow: allow.flatMap(open) };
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
