// A letter, and what a book is after, when two computers have written them apart. Both come to the same file, whichever begins.
const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const STEPS = { running: 0, stopped: 1, done: 2 }, text = (x) => JSON.stringify(x);
const pick = (a, b, when) => { const [x, y] = [String(when(a) || ''), String(when(b) || '')]; return x === y ? (text(a) >= text(b) ? a : b) : x > y ? a : b; };

/** Everything said on either, and for each remark what you decided last. null: these are two different letters. */
export function oneLetter(a, b) {
  if (a.id !== b.id || a.date !== b.date || a.agent !== b.agent) return null;
  const far = (x) => STEPS[x.state] ?? 0, first = far(a) === far(b) ? (a.made || 0) === (b.made || 0) ? pick(a, b, (x) => x.ended || x.at) : (a.made || 0) > (b.made || 0) ? a : b : far(a) > far(b) ? a : b, out = structuredClone(first), other = first === a ? b : a;
  if (a.seen || b.seen) out.seen = true;
  const talk = new Map();
  for (const t of [...(a.talk || []), ...(b.talk || [])]) { const was = talk.get(t.id); talk.set(t.id, !was ? t : was.state === 'running' && t.state !== 'running' ? t : t.state === 'running' && was.state !== 'running' ? was : pick(was, t, (x) => x.at)); }
  // A question and its answer were put down in the same moment: the order within one computer stays.
  const order = new Map([...(first.talk || []), ...(other.talk || [])].map((t, i) => [t.id, i]).reverse());
  out.talk = [...talk.values()].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : order.get(x.id) - order.get(y.id)));
  const theirs = new Map((other.reading?.remarks || []).map((r) => [r.id, r]));
  for (const r of out.reading?.remarks || []) { const o = theirs.get(r.id); if (o && String(o.set || '') > String(r.set || '')) { r.state = o.state; r.set = o.set; } }
  // What either was told counts for both, since what was said on either is in it now.
  const rests = new Map([...(a.rests || []), ...(b.rests || [])].filter(isObject).map((r) => [text(r), r]));
  if (rests.size) out.rests = [...rests.keys()].sort().map((k) => rests.get(k));
  // And what either was given: also the pages it was made of, when it was read on both.
  const heard = new Map([a, b].flatMap((x) => [...Object.entries(x.read || {}).map(([n, r]) => ({ n: Number(n), textFile: r?.textFile })), ...(x.heard || []).filter(isObject)]).filter((v) => v.textFile && out.read?.[v.n]?.textFile !== v.textFile).map((v) => [`${v.n} ${v.textFile}`, { n: v.n, textFile: v.textFile }]));
  delete out.heard; if (heard.size) out.heard = [...heard.keys()].sort().map((k) => heard.get(k));
  const own = [...new Set([...(a.own || []), ...(b.own || [])])].sort(); if (own.length) out.own = own;
  out.at = a.at > b.at ? a.at : b.at;
  return out;
}

/** Every statement of either; of one that was changed on both, what was said last. What was taken out stays out. */
export function bothPoetics(a, b) {
  const all = new Map(), odd = new Map();
  for (const e of [...(Array.isArray(a.entries) ? a.entries : []), ...(Array.isArray(b.entries) ? b.entries : [])]) {
    if (!isObject(e) || typeof e.id !== 'string') { odd.set(text(e), e); continue; }
    all.set(e.id, all.has(e.id) ? pick(all.get(e.id), e, (x) => x.changed || x.date) : e);
  }
  const entries = [...all.values()].sort((x, y) => String(x.date || '').localeCompare(String(y.date || '')) || (x.id < y.id ? -1 : 1));
  return { ...a, ...b, entries: [...entries, ...[...odd.keys()].sort().map((k) => odd.get(k))] };
}
