// A source or a research project that two computers have changed apart. What was written on one of them only stays; where
// both wrote in the same field, the later one stands, and the other file lies in the trash. Two books that came to the same
// citation key are left for you: your drafts cite one of them on each computer.
import { withLock as withProjects } from '../scholar/notes.mjs';
import { foldText, withArchiveLock as withSources } from '../scholar/util.mjs';

const isRecord = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const given = (x) => x !== undefined && x !== null && x !== '' && !(Array.isArray(x) && !x.length);
const filled = (older, newer) => ({ ...older, ...Object.fromEntries(Object.entries(newer).filter(([key, value]) => given(value) || !given(older[key]))) });
const inOrder = (a, b, at) => ((x, y) => (x === y ? JSON.stringify(a) <= JSON.stringify(b) : x < y))(String(at(a) || ''), String(at(b) || '')) ? [a, b] : [b, a];
const first = (...days) => days.filter(Boolean).sort()[0];
const once = (lists, key = JSON.stringify) => [...new Map(lists.flatMap((x) => (Array.isArray(x) ? x : [])).map((x) => [key(x), x])).values()];
const alike = (a, b) => given(a) && given(b) && foldText(String(a)) === foldText(String(b));

export function bothSources(a, b) {
  const own = (x) => (isRecord(x['x-alexandria']) ? x['x-alexandria'] : {});
  if (!alike(a.title, b.title) && !alike(a.DOI, b.DOI) && !(given(own(a).workId) && own(a).workId === own(b).workId)) return null;
  const [older, newer] = inOrder(a, b, (x) => own(x).updated), out = filled(older, newer), attachments = once([own(older).attachments, own(newer).attachments]);
  if (isRecord(older.custom) && isRecord(newer.custom)) out.custom = filled(older.custom, newer.custom);
  const created = first(own(a).created, own(b).created);
  if (isRecord(out['x-alexandria'])) out['x-alexandria'] = { ...filled(own(older), own(newer)), ...(created ? { created } : {}), ...(attachments.length ? { attachments } : {}) };
  return out;
}

export function bothProjects(a, b) {
  if (!alike(a.title, b.title) && !(given(a.created) && a.created === b.created)) return null;
  const [older, newer] = inOrder(a, b, (x) => x.updated), out = filled(older, newer), created = first(a.created, b.created);
  if (created) out.created = created;
  if (a.tableSources || b.tableSources) out.tableSources = once([older.tableSources, newer.tableSources]);
  if (a.tableChecks || b.tableChecks) out.tableChecks = once([older.tableChecks, newer.tableChecks], (c) => (isRecord(c) ? JSON.stringify([c.rowKey, c.questionId]) : JSON.stringify(c)));
  return out;
}

/** `{ id, inTurn, fits, both }` of a source or a project, or null. `both` gives null when they are two different things. */
export function researchOf(rel) {
  const source = /^scholar\/sources\/([^/]+)\.json$/.exec(rel)?.[1];
  if (source) return { id: source, inTurn: withSources, fits: isRecord, both: bothSources };
  const project = /^scholar\/projects\/([^/]+)\/project\.json$/.exec(rel)?.[1];
  return project ? { id: project, inTurn: withProjects, fits: isRecord, both: bothProjects } : null;
}
