// What you say to agents about a chapter names it by its number, and a second move from Obsidian can give the chapters of
// a draft other numbers. A day or a version of before then comes back with the numbers of before. So a draft that was
// numbered anew says which numbering it has (`numbering` in `manuscript.json`, and in each version kept of it), and a rule
// says which number its chapter has under each: `numbered`, `{ "<numbering>": "<nn>" }`, null where there was no such
// chapter. Rules are read under the numbers that the draft has now. Where nobody knows whose number it was, all is closed.
import { safeResolve, todayIso } from '../fs-atomic.mjs';
import { isChapterRef, listsOf } from './shared-numbers.mjs';

export const FIRST = 'first'; // the numbers a draft began with, which nothing says
export const numberingOf = (meta) => (typeof meta?.numbering === 'string' && meta.numbering) || FIRST;

const partsOf = (ref) => /^([^/]+)\/([^@#:]+)(.*)$/s.exec(ref) || [];
const isDraft = (msId) => /^ms-[a-z0-9-]+$/i.test(msId);
const isMap = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
export const isOfDraft = (msId) => (rule) => isChapterRef(rule.ref) && rule.ref.toLowerCase().startsWith(`${msId}/`.toLowerCase());
export const numberOf = (ref) => partsOf(ref)[2];

/** The number of a rule's chapter under each numbering it is known of. */
export const numbersOf = (rule) => (isMap(rule.numbered) ? rule.numbered : { [FIRST]: numberOf(rule.ref) });

/** Its number under one: null when it was not there, undefined when nobody knows. */
export const numberIn = (rule, numbering) => (Object.hasOwn(numbersOf(rule), numbering) ? numbersOf(rule)[numbering] : undefined);

/** The rule with the number of its chapter under this numbering. One without is called after a number it had, `ms-x/03@first`: that is no chapter. */
export function under(rule, numbering) {
  const [, id, nn, more] = partsOf(rule.ref), numbers = numbersOf(rule), now = numberIn(rule, numbering);
  const [at, had] = Object.entries(numbers).find(([, x]) => typeof x === 'string') || ['', nn];
  const within = more.replace(/^@[^#:]*/, '');
  const ref = `${id}/${typeof now === 'string' ? now : `${had}@${at}`}${within}`;
  return ref === rule.ref ? rule : { ...rule, ref, numbered: numbers };
}

/** What two computers know of one chapter: only what both say. */
export const numbersOfTwo = (a, b) => Object.fromEntries(Object.entries(numbersOf(a)).filter(([at, nn]) => numberIn(b, at) === nn));

/** Which numbering a draft has now, `{ numbering, title }`: null when its lists disagree or cannot be read, and nothing when there is no draft. `anew`: one of them says that it was numbered anew. */
export async function numberingNow(archiveDir, msId) {
  if (!isDraft(msId)) return null;
  const { lists, unread } = await listsOf(safeResolve(archiveDir, 'manuscripts', msId));
  if (!lists.length && !unread.length) return null;
  const all = [...new Set(lists.map(numberingOf))];
  const anew = all.some((x) => x !== FIRST) || unread.some((text) => text.includes('"numbering"'));
  return { numbering: all.length === 1 && !unread.length ? all[0] : null, title: lists[0]?.title, unread: unread.length > 0, anew };
}

/** What a new rule for the chapter `ref` says of its numbers: nothing while its draft has those it began with, or cannot be read and nothing says that it was numbered anew, also none of the `rules` there are. */
export async function numberedNow(archiveDir, ref, rules = []) {
  if (!isChapterRef(ref) || ref.includes('@')) return {};
  const now = await numberingNow(archiveDir, partsOf(ref)[1]);
  const first = !now || now.numbering === FIRST || (now.unread && !now.anew && !rules.some((x) => x.numbered && isOfDraft(partsOf(ref)[1])(x)));
  return first ? {} : { numbered: now.numbering ? { [now.numbering]: numberOf(ref) } : {} };
}

/** The rules as they are written, under the numbers that the chapters have now. The same object when nothing is to be said. */
export async function underNumbersNow(archiveDir, rules) {
  const of = (x) => (typeof x?.ref === 'string' && isChapterRef(x.ref.trim()) ? partsOf(x.ref.trim())[1] : null);
  const lists = ['items', 'allow'].map((key) => (Array.isArray(rules?.[key]) ? rules[key] : []));
  let [items, allow] = lists;
  for (const msId of new Set(lists.flat().map(of).filter(Boolean))) {
    const now = await numberingNow(archiveDir, msId);
    const own = (x) => of(x) === msId, its = items.filter(own);
    if (!now || (now.unread && ![...its, ...allow.filter(own)].some((x) => x.numbered))) continue;
    const read = (list) => list.map((x) => (own(x) ? under(x, now.numbering) : x));
    const doubt = its.find((x) => numberIn(x, now.numbering) === undefined);
    [items, allow] = [read(items), read(allow)];
    if (doubt && !items.some((x) => x?.ref === msId)) items = [...items, { ref: msId, kind: 'manuscript', label: now.title || msId, added: doubt.added || todayIso() }];
  }
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  return same(items, lists[0]) && same(allow, lists[1]) ? rules : { ...rules, items, ...(allow.length ? { allow } : {}) };
}
