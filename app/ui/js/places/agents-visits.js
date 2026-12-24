/* Settings, Agents, Sent: what an agent asked for from its own window, one visit in one row. */

const APART = 30 * 60 * 1000; // asked again after half an hour, it is another visit

/** The records, newest first. Calls an agent made from outside, in one folder and in one go, stand together as
    { calls: [first … last] } in the place of the last one; every other record stays as it is. */
export function visits(records) {
  const out = [], at = new Map();
  for (const r of records) {
    if (r.source !== 'external-mcp') { out.push(r); continue; }
    const key = r.agent + '\n' + (r.project || ''), then = Date.parse(r.at), v = at.get(key);
    if (v && v.from - then < APART) { v.calls.unshift(r); v.from = then; } else { const now = { calls: [r], from: then }; at.set(key, now); out.push(now); }
  }
  return out;
}

const DID = { read_passage: 'Read', list_notes: 'Looked through your notes', propose_note: 'Proposed a note', list_own_memory: 'Read its own memory', add_own_memory: 'Kept in its memory', revise_own_memory: 'Changed in its memory' };

/** What was done in a visit, first to last: { did, items, kept, why }. Pages read one after another are one step. */
export function steps(calls) {
  const out = [];
  for (const r of calls) {
    const no = (r.excluded || []).filter(x => r.tool && x.ref === r.tool), kept = (r.excluded || []).filter(x => !no.includes(x)), items = r.items || [];
    const did = r.query ? `Looked for “${r.query}”` : DID[r.tool] || 'Read', last = out.at(-1);
    if (!r.query && last && last.did === did && !no.length && !last.why.length) { last.items.push(...items); last.kept.push(...kept); continue; }
    out.push({ did, items: [...items], kept: [...kept], why: [...new Set(no.map(x => x.reason))], own: /_own_memory$/.test(r.tool || '') });
  }
  return out;
}

/** What a visit was about, for its row: the questions; without any, what it read. */
export function about(calls, titled) {
  const said = [...new Set(calls.map(r => r.query).filter(Boolean))].map(q => `“${q}”`), refused = calls.every(r => (r.excluded || []).some(x => r.tool && x.ref === r.tool));
  const read = said.length ? [] : [...new Set(calls.filter(r => !/_own_memory$/.test(r.tool || '')).flatMap(r => r.items || []).map(titled).filter(Boolean))];
  return [...(refused ? ['Refused'] : []), ...said, ...read].join(' · ') || (calls.some(r => (r.items || []).length) ? DID[calls.find(r => r.items.length).tool] : 'Nothing sent');
}
