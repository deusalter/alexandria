/* Settings, Agents, Sent: what an agent asked for from its own window, one visit in one row. */

const APART = 30 * 60 * 1000; // asked again after half an hour, it is another visit

// What an agent notes for itself is its own affair. That its notes went to it again is said in three words, and no more of
// them than what they quote of yours. When it wrote one of them, nothing went to it at all.
const WROTE = /^(add|revise)_own_memory$/;
export const ITS_OWN = 'Its own notes';
export const isIts = x => /^agent-memory/.test(x.kind || '') || /^((cl|cx|ag)-[uihr]-\d+|all:agent-memory)$/i.test(x.ref || '');
/** What is yours in one of its notes: the passages it quotes, and what you once answered. */
export const yoursIn = x => (x.text || '').split('\n').map(line => /^(?:Quote \((.*?)\)|(?:Prior r|R)eader reply): (.*)$/.exec(line)).filter(Boolean)
  .map(([, ref, text]) => ({ ref: ref || '', title: ref === undefined ? 'What you answered' : '', text }));

/** The records, newest first. Calls an agent made from outside, in one folder and in one go, stand together as
    { calls: [first … last] } in the place of the last one; every other record stays as it is. */
export function visits(records) {
  const out = [], at = new Map(), when = r => Date.parse(r.at) || 0;
  for (const r of [...records].sort((x, y) => when(y) - when(x))) { // two computers do not write in the order of the clock
    if (WROTE.test(r.tool || '')) continue;
    if (r.source !== 'external-mcp') { out.push(r); continue; }
    const key = r.agent + '\n' + (r.project || ''), then = Date.parse(r.at), v = at.get(key);
    if (v && v.from - then < APART) { v.calls.unshift(r); v.from = then; } else { const now = { calls: [r], from: then }; at.set(key, now); out.push(now); }
  }
  return out;
}

const DID = { read_passage: 'Read', list_notes: 'Looked through your notes', propose_note: 'Proposed a note', list_own_memory: ITS_OWN };

/** What was done in a visit, first to last: { did, items, kept, why }. Pages read one after another are one step. */
export function steps(calls) {
  const out = [];
  for (const r of calls) {
    const no = (r.excluded || []).filter(x => r.tool && x.ref === r.tool), kept = (r.excluded || []).filter(x => !no.includes(x)), items = r.items || [];
    const did = r.query ? `Looked for “${r.query}”` : DID[r.tool] || 'Read', last = out.at(-1);
    if (!r.query && last && last.did === did && !no.length && !last.why.length) { last.items.push(...items); last.kept.push(...kept); continue; }
    out.push({ did, items: [...items], kept: [...kept], why: [...new Set(no.map(x => x.reason))] });
  }
  return out;
}

/** What a visit was about, for its row: the questions; without any, what it read. called: { title, book } of something that was sent. */
export function about(calls, called) {
  const said = [...new Set(calls.map(r => r.query).filter(Boolean))].map(q => `“${q}”`), no = calls.filter(r => (r.excluded || []).some(x => r.tool && x.ref === r.tool)).length;
  const read = said.length ? [] : names(calls.flatMap(r => r.items || []).filter(x => !isIts(x)), called), what = [...said, ...read], did = calls.find(r => (r.items || []).length || r.tool === 'propose_note');
  return [no && no === calls.length ? 'Refused' : '', ...(what.length || no ? what : [DID[did?.tool] || 'Nothing sent']), no && no < calls.length ? `${no} refused` : ''].filter(Boolean).join(DOT);
}
export const DOT = '\u00a0· '; // no line begins with it

const PLACE = / · ¶([\w-]+)$/, MOST = 4;
/** Names for a row: each book and each note once, and no more than a few. What stands alone there says its chapter or its folder too. */
export function names(items, called) {
  const all = new Map();
  for (const x of items) {
    const { title, book } = called(x), name = title.replace(PLACE, ''), key = book && name.startsWith(book + ' · ') ? book : /^note:/.test(x.ref || '') ? name.split(' · ').pop() : name;
    if (name) all.set(key, (all.get(key) || new Set()).add(name));
  }
  const out = all.size === 1 && [...all.values()][0].size === 1 ? [...[...all.values()][0]] : [...all.keys()];
  return out.length > MOST ? [...out.slice(0, MOST - 1), `and ${out.length - MOST + 1} more`] : out;
}
/** Paragraphs that follow one another in a chapter stand under one name: [{ name, items }]. */
export function together(items, called) {
  const out = [];
  for (const x of items) {
    const { title } = called(x), n = +PLACE.exec(title)?.[1] || 0, of = title.replace(PLACE, ''), last = out.at(-1);
    if (n && last?.of === of && last.to === n - 1) { last.items.push(x); last.to = n; last.name = `${of} · ¶${last.from}–${n}`; } else out.push({ name: title, of, from: n, to: n || NaN, items: [x] });
  }
  return out;
}
