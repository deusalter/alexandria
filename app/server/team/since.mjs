// What an agent said before goes out again when the work goes on. By then you may have withheld what it was drawn from: a sentence
// is a note to yourself now, or is not in the novel any more. So nothing is told again from what was kept of it alone: words of
// the novel only as they stand there today, and its own account of them only while all that it was given is still open to agents.
import { getDraft } from '../manuscripts/draft.mjs';
import { formatChapterKey } from '../manuscripts/paths.mjs';
import { listOutbound } from '../memory/privacy.mjs';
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
/** What it was given for this work, word for word as it was written down when it went out, and what it wrote into the novel itself; null when that is not known any more. */
async function given(archiveDir, ms, b, all) {
  const here = (x) => x.threadId === `${ms}/${b.id}`, own = all.some(here) ? all.filter(here) : await listOutbound(archiveDir, { threadId: `${ms}/${b.id}` }), until = b.ended || b.at || ''; if (!own.length || (all.length >= 1000 && all.at(-1).at > b.asked)) return null;
  return [...own, ...all.filter((x) => x.place === 'mcp' && x.at >= b.asked && x.at <= until)].flatMap((x) => x.items || []).filter((i) => i.kind !== 'request').map((i) => i.text || '').concat(b.changes.map((c) => c.instead || ''));
}
/**
 * Of every piece of earlier work: { kept, bare(text) }. kept: something it was given is a note to yourself now. bare: a text without the
 * words, three or more in a row, that stood in the novel then and do not now. texts: what agents may read today, by its reference.
 */
export async function pastOf(archiveDir, ms, chain, texts) {
  if (!chain.length) return new Map(); const went = new Map(); for (const { agent } of chain) if (!went.has(agent)) went.set(agent, await listOutbound(archiveDir, { agent, limit: 1000 }));       // read once, for it is long
  const now = [...texts.values()], open = now.map((t) => wordsOf(forAgents(t))), held = new Set(now.flatMap((t) => t.match(HELD) || []).flatMap((m) => [...runsOf(m)])), there = standIn(held, open), out = new Map();
  for (const b of chain) {
    const got = await given(archiveDir, ms, b, went.get(b.agent)), read = (got || []).map(wordsOf), said = new Set([b.ask, b.say || '', ...b.changes.map((c) => c.instead || ''), ...(b.found || []).map((f) => f.why)].flatMap((s) => [...runsOf(s)])), stand = standIn(said, open);
    const gone = new Set([...standIn(said, read), ...[...said].filter((r) => held.has(r))].filter((r) => !stand.has(r)));
    out.set(b.id, { kept: !got || [...standIn(held, read)].some((r) => !there.has(r)), bare(text) {
      const all = [...text.matchAll(WORD)], w = all.map((m) => m[0].toLowerCase()), out = new Array(w.length).fill(false); for (let i = 0; i < w.length; i++) for (let k = i + 1, r = w[i]; k < w.length && k < i + LONGEST; k++) { r += ' ' + w[k]; if (k - i + 1 >= AT_LEAST && gone.has(r)) out.fill(true, i, k + 1); }
      let s = '', at = 0; for (let i = 0; i < w.length; i++) if (out[i]) { let k = i; while (out[k + 1]) k++; s += text.slice(at, all[i].index) + '…'; at = all[k].index + all[k][0].length; i = k; } return s + text.slice(at);
    } });
  }
  return out;
}
/** With them what it read outside this novel for that work, as it stands today: notes, and chapters of another novel. Without what is gone or private. */
export async function elsewhere(archiveDir, ms, chain, texts, mayGo) {
  const out = new Map(texts), drafts = new Map(), refs = new Set(chain.flatMap((b) => [...(b.within?.read || []), ...b.changes.map((c) => c.ref || ''), ...(b.found || []).flatMap((f) => [f.first.ref, f.second?.ref || ''])]).map((x) => (x.startsWith('note:') ? x.replace(/#.*$/, '') : x.split('/').slice(0, 2).join('/'))));
  for (const ref of refs) if (ref && !out.has(ref) && !ref.startsWith(ms + '/') && await mayGo(ref)) {
    if (ref.startsWith('note:')) { const n = await getNote(archiveDir, ref.slice(5)).catch(() => null); if (typeof n?.content === 'string') out.set(ref, plain(n.content)); continue; }
    const [id, n] = ref.split('/'); if (!/^\d+$/.test(n || '')) continue; if (!drafts.has(id)) drafts.set(id, await getDraft(archiveDir, id).catch(() => null)); const t = drafts.get(id)?.texts[formatChapterKey(Number(n))]?.text; if (t) out.set(ref, plain(t));
  }
  return out;
}
