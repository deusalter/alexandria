// What an agent said before goes out again when the work goes on. By then you may have withheld what it was drawn from: a sentence
// is a note to yourself now, or is not in the novel any more. So nothing is told again from what was kept of it alone: words of
// the novel only as they stand there today, and its own account of them only while all that it was given is still open to agents.
import { getDraft } from '../manuscripts/draft.mjs';
import { formatChapterKey } from '../manuscripts/paths.mjs';
import { listOutbound } from '../memory/privacy.mjs';
import { withoutPlace } from '../notes/same-name.mjs';
import { getNote } from '../notes/store.mjs';
import { closed, HELD, struck } from '../../ui/desk/withheld.js';
import { stands } from '../../ui/desk/passage.js';
import { plain } from './hand.mjs';

export const forAgents = (text) => closed(struck(text));       // notes to yourself stay with you
const openly = (text, i, words) => (i >= 0 && !struck(text).slice(i, i + words.length).includes('\0') ? i : -1);
/** Where words that were kept stand in a text for everybody to read, or -1. place: how they are looked for. */
export const standsOpen = (text, kept, place = stands) => (typeof text === 'string' ? openly(text, place(text, kept, kept.words), kept.words) : -1);

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu, LONGEST = 8, AT_LEAST = 3, wordsOf = (s) => s.toLowerCase().match(WORD) || [];
/** Every run of two to eight of its words; of a single word, that. */
function runsOf(s) { const w = wordsOf(s), out = new Set(w.length === 1 ? w : []); for (let i = 0; i < w.length; i++) for (let k = i + 1, r = w[i]; k < w.length && k < i + LONGEST; k++) out.add(r += ' ' + w[k]); return out; }
/** Those of the runs that stand in one of these texts, which are given as their words. */
function standIn(runs, texts) {
  const got = new Set(); if (runs.size) for (const w of texts) for (let i = 0; i < w.length; i++) { let r = w[i]; if (runs.has(r)) got.add(r); for (let k = i + 1; k < w.length && k < i + LONGEST; k++) { r += ' ' + w[k]; if (!runs.has(r)) break; got.add(r); } }
  return got;
}
const strings = (x) => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(strings) : []), chapterOf = (ref) => ref.split('/').slice(0, 2).join('/');
const TOLD = /^- (?:you saw in \[|your page \[note:|[^\n]*: (?:your change|your proposal|the writer took) )/;       // a line about earlier work: its words are not the novel's
/** What it was given of your own texts for this work, word for word as it was written down when it went out; null when that is not known any more. went: what went out to an agent, the last first. */
async function given(archiveDir, ms, b, went, yours) {
  const here = (x) => x.threadId === `${ms}/${b.id}`, agents = new Set([b.agent, ...(b.agents || [])]), lists = [...agents].map((a) => went.get(a)), own = lists.flat().filter(here), until = b.ended || (b.state === 'running' ? '~' : b.at || ''); if (!own.length) own.push(...await listOutbound(archiveDir, { threadId: `${ms}/${b.id}` }));
  if (!own.length || lists.some((l) => l.length >= 1000 && l.at(-1).at > b.asked)) return null;
  return [...own, ...lists.flat().filter((x) => x.place === 'mcp' && x.at >= b.asked && x.at <= until)].flatMap((x) => x.items || []).filter((i) => i.kind !== 'request' && i.kind !== 'work' && yours(i.ref || '')).map((i) => i.text || '').filter((t) => !TOLD.test(t));
}
/**
 * Of every piece of earlier work: { kept, bare(text) }. kept: something it was given, or wrote into the novel, is a note to yourself now. bare: a text without the
 * words, three or more in a row, that stood in the novel then and do not now. texts: what agents may read today, by its reference;
 * also: what else of the novel is no secret, such as the names of its chapters.
 */
export async function pastOf(archiveDir, ms, chain, texts, also = []) {
  if (!chain.length) return new Map(); const went = new Map(); for (const a of new Set(chain.flatMap((b) => [b.agent, ...(b.agents || [])]))) went.set(a, await listOutbound(archiveDir, { agent: a, limit: 1000 }));       // read once, for it is long
  const now = [...texts.values()], open = [...now.map(forAgents), ...also].map(wordsOf), held = new Set(now.flatMap((t) => t.match(HELD) || []).flatMap((m) => [...runsOf(m)])), there = standIn(held, open), out = new Map(), yours = (ref) => ref.startsWith('note:') || ref.startsWith(ms + '/') || texts.has(chapterOf(ref));
  for (const b of chain) {
    const got = await given(archiveDir, ms, b, went, yours), read = (got || []).map(wordsOf), looked = new Set(), gone = new Set();
    const learn = (runs) => { const fresh = new Set([...runs].filter((r) => !looked.has(r))); if (!fresh.size) return; const stand = standIn(fresh, open), then = standIn(fresh, read); for (const r of fresh) { looked.add(r); if ((then.has(r) || held.has(r)) && !stand.has(r)) gone.add(r); } }; learn(new Set(strings([b.ask, b.say, b.changes, b.found, b.parts]).flatMap((s) => [...runsOf(s)])));       // all at once, for the novel is long
    out.set(b.id, { kept: !got || [...standIn(held, [...read, ...b.changes.map((c) => wordsOf(c.instead || ''))])].some((r) => !there.has(r)), bare(text) {
      learn(runsOf(text)); const all = [...text.matchAll(WORD)], w = all.map((m) => m[0].toLowerCase()), off = new Array(w.length).fill(false); for (let i = 0; i < w.length; i++) for (let k = i + 1, r = w[i]; k < w.length && k < i + LONGEST; k++) { r += ' ' + w[k]; if (k - i + 1 >= AT_LEAST && gone.has(r)) off.fill(true, i, k + 1); }
      let s = '', at = 0; for (let i = 0; i < w.length; i++) if (off[i]) { let k = i; while (off[k + 1]) k++; s += text.slice(at, all[i].index) + '…'; at = all[k].index + all[k][0].length; i = k; } return s + text.slice(at);
    } });
  }
  return out;
}
/** With them what it read outside this novel for that work, as it stands today: notes, and chapters of another novel. Without what is gone or private. */
export async function elsewhere(archiveDir, ms, chain, texts, mayGo) {
  const out = new Map(texts), drafts = new Map(), refs = new Set(chain.flatMap((b) => [...(b.within?.read || []), ...b.changes.map((c) => c.ref || ''), ...(b.found || []).flatMap((f) => [f.first.ref, f.second?.ref || ''])]).map((x) => (x.startsWith('note:') ? withoutPlace(x) : chapterOf(x))));
  for (const ref of refs) if (ref && !out.has(ref) && !ref.startsWith(ms + '/') && await mayGo(ref)) {
    if (ref.startsWith('note:')) { const n = await getNote(archiveDir, ref.slice(5)).catch(() => null); if (typeof n?.content === 'string') out.set(ref, plain(n.content)); continue; }
    const [id, n] = ref.split('/'); if (!/^\d+$/.test(n || '')) continue; if (!drafts.has(id)) drafts.set(id, await getDraft(archiveDir, id).catch(() => null)); const t = drafts.get(id)?.texts[formatChapterKey(Number(n))]?.text; if (t) out.set(ref, plain(t));
  }
  return out;
}
