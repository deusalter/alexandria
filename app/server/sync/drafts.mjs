// The lists that lie beside the chapters of a draft, when two computers have written them apart: what agents would change,
// what they found that cannot both be true, and what you say of the names and of what the book is after. Of each list everything
// stays, and so it is with the letters about it, a file each. What was settled
// on one computer is settled, for the other only did not know of it yet. Both computers come to the same file.
import { hashOf } from '../given-ids.mjs';
import { withManuscriptLock } from '../manuscripts/paths.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { bothSaid } from '../people/index.mjs';
import { bothPoetics, oneLetter } from '../readers/both.mjs';

const isRecord = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

/** Two lists of records as one. `same` are the fields that make two of them the same one. */
export function bothLists(a, b, same) {
  const groups = new Map(), odd = new Map();
  for (const one of [...a, ...b]) {
    if (!isRecord(one) || typeof one.id !== 'string') { odd.set(JSON.stringify(one), one); continue; } // a hand wrote it: it is left as it is
    const key = JSON.stringify(same.map((field) => one[field] ?? null));
    groups.set(key, [...(groups.get(key) || []), one]);
  }
  const rank = (one) => `${one.state && one.state !== 'open' ? 1 : 0} ${one.settled || ''} ${JSON.stringify(one)}`;
  const given = (id) => id.split('-').slice(0, 2).join('-');
  const all = [...groups].map(([key, ones]) => {
    const best = ones.reduce((x, y) => (rank(x) >= rank(y) ? x : y));
    return { key, id: ones.map((x) => given(x.id)).sort()[0], one: best };
  });
  all.sort((x, y) => String(x.one.date || '').localeCompare(String(y.one.date || '')) || (x.id < y.id ? -1 : x.id > y.id ? 1 : x.key < y.key ? -1 : 1));
  const taken = new Set();
  const list = all.map(({ key, id, one }) => {
    const its = taken.has(id) ? `${id}-${hashOf(key).slice(0, 8)}` : id;
    taken.add(its);
    return { ...one, id: its };
  });
  return [...list, ...[...odd.keys()].sort().map((key) => odd.get(key))];
}

const LISTS = {
  suggestions: { fits: Array.isArray, both: (a, b) => bothLists(a, b, ['agent', 'date', 'asked', 'chapter', 'kind', 'before', 'words', 'after', 'instead']) },
  disagreements: { fits: Array.isArray, both: (a, b) => bothLists(a, b, ['agent', 'date', 'name', 'about', 'first', 'second']) },
  people: { fits: isRecord, both: bothSaid },
  poetics: { fits: isRecord, both: bothPoetics },
};
const LETTER = /^manuscripts\/(ms-[a-z0-9-]+)\/letters\/l-\d{4}-\d{2}-\d{2}-[a-f0-9]{6}\.json$/i;
const PLACE = /^manuscripts\/(ms-[a-z0-9-]+)\/(suggestions|disagreements|people|poetics)\.json$/i;

/** `{ id, inTurn, fits, both }` of a list beside a draft's chapters, or null. */
export function listOfDraft(rel) {
  const [, draft, name] = PLACE.exec(rel) || [], [, its] = LETTER.exec(rel) || [], letters = (id) => (base, fn) => withArchiveLock(base, `letters-${id}`, fn);
  if (its) return { id: its, inTurn: letters(its), fits: isRecord, both: oneLetter };
  return name ? { id: draft, inTurn: name === 'poetics' ? letters(draft) : (base, fn) => withManuscriptLock(base, draft, fn), ...LISTS[name] } : null;
}
