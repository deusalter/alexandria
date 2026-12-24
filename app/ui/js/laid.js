// A list that several windows change. Each says what it put in and what it took out, and when: { s, put: x } or { s, out: x }.
// Of two such things about the same x the later counts. So they may come late, in any order and more than once, and the
// list is the same in the end. last: for every x how late the last one was, also for what is no longer in the list.
const sorted = (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v), as = (x) => JSON.stringify(x, sorted);
const MOST = 200, LONG = 60 * 86400e6;   // what is remembered of what was taken out: 60 days, in the units of s

export function laid(list, last, did) {
  const out = Array.isArray(list) ? [...list] : [], at = new Map(Object.entries(last || {}));
  for (const d of [...did].sort((a, b) => a.s - b.s)) {
    const x = 'put' in d ? d.put : d.out, k = as(x), i = out.findIndex((y) => as(y) === k); if (d.s <= (at.get(k) || 0)) continue;
    at.set(k, d.s); if (!('put' in d)) { if (i >= 0) out.splice(i, 1); } else if (i < 0) out.push(x);
  }
  const all = [...at].sort((a, b) => b[1] - a[1]); return { list: out, last: Object.fromEntries(all.filter(([, s], i) => i < MOST && s > all[0][1] - LONG)) };
}
/** What was done between two states of a list. time() gives a new time for each. */
export function between(old, now, time) {
  const a = new Set(old.map(as)), b = new Set(now.map(as)); return [...old.filter((x) => !b.has(as(x))).map((x) => ({ s: time(), out: x })), ...now.filter((x) => !a.has(as(x))).map((x) => ({ s: time(), put: x }))];
}
/** Of several things done to the same x only the latest: the others no longer count. */
export const latest = (did) => { const by = new Map(); for (const d of did) { const k = as('put' in d ? d.put : d.out); if (!(by.get(k)?.s >= d.s)) by.set(k, d); } return [...by.values()]; };
/** What was done to a list, as far as it is remembered. What stands in it without a time was put in long ago. */
export const done = (list, last) => { const at = new Map(Object.entries(last || {})), out = list.map((x) => { const k = as(x), s = at.get(k) || 1; at.delete(k); return { s, put: x }; }); for (const [k, s] of at) try { out.push({ s, out: JSON.parse(k) }); } catch {} return out; };
/** Whether this is a list of things done, as laid takes it. */
export const areDeeds = (did) => Array.isArray(did) && did.length > 0 && did.every((d) => d && typeof d === 'object' && Number.isSafeInteger(d.s) && d.s > 0 && ('put' in d) !== ('out' in d) && (d.put ?? d.out) != null);
