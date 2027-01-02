// The last look at words that are about to leave. What was said in earlier work goes out again when the work goes on, and
// since.mjs decides about that by what was given for it. This one needs no record: right before a prompt leaves, everything in
// it that is not the novel as agents may read it today is compared, word for word, with all that is closed to them now, wherever
// it stands and whatever it was called before: your notes to yourself in every chapter and in every note, and closed chapters
// and closed notes whole. Both are compared as they are written and as they read (as-read.mjs), so that no link, sign or remark
// between the words hides them. Six words in a row, or a closed text of two to five words that stands there whole, and it stays here.
// Words that also stand open in the novel give nothing away.
import path from 'node:path';
import { plain as even } from '../bare.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { formatChapterId, formatChapterKey } from '../manuscripts/paths.mjs';
import { filterOutboundItems, exclusionsForAgents, matchExclusion } from '../memory/privacy.mjs';
import { ensureNoteIndexReady } from '../notes/index-db.mjs';
import { agentAccess } from '../notes/privacy.mjs';
import { getPoetics } from '../readers/store.mjs';
import { HELD, NOTES, placesOf } from '../../ui/desk/withheld.js';
import { asRead } from './as-read.mjs';
import { plain } from './hand.mjs';
import { forAgents, unmarked, wordsOf } from './since.mjs';

const RUN = 6, kept = new Map();       // archive and novel -> Map(reference -> what was made of its text), for as long as the text is the same
// A word is a number here, so that a closed vault of thousands of notes is gone through in a moment.
const number = (w) => { let h = 2166136261; for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 16777619); return h >>> 0; };
const numbers = (text) => Uint32Array.from(wordsOf(even(text.replace(/´/g, "'"))).words, number), key = (l, from, n) => l.subarray(from, from + n).join();
const same = (a, b) => a.length === b.length && a.every((x, i) => b[i] === x), once = (all) => all.reduce((l, x) => (x.length && !l.some((y) => same(x, y)) ? [...l, x] : l), []);
/** The words of a text in every way they can be compared: as it is written and as it reads, and what stands in it beside its sentences. */
function ways(text) { const { text: read, aside } = asRead(text); return { own: once([text, ...read].map(numbers)), aside: once(aside.map(numbers)) }; }
const every = (text) => { const { own, aside } = ways(text); return [...own, ...aside]; };
const ENDS = /[.!?…。！？؟।\n]+/, LABELS = /[.!?…。！？؟।\n:;：；–—]+/;
/** What is closed in a text: { long: [words], short: [words] }, the whole of it or your notes to yourself in it, and of these also each sentence. closely: footnotes too, and what stands behind a label of yours. */
function cut(text, whole, closely) {
  const long = [], short = [], put = (s) => { const { own, aside } = ways(s); for (const l of own) if (l.length >= RUN) long.push(l); else if (l.length > 1) short.push(l); long.push(...aside.filter((l) => l.length >= RUN)); }; if (whole) put(text);
  for (const [from, to] of placesOf(text, closely ? HELD : NOTES)) { const s = unmarked(text.slice(from, to)); put(s); for (const t of new Set([s, ...asRead(s).text])) { const l = t.split(closely ? LABELS : ENDS); if (l.length > 1) for (const x of l) for (const w of ways(x).own) if (w.length > 1 && w.length < RUN) short.push(w); } } return { long, short };
}

/**
 * All that is closed to agents at this moment. notes: the paths of the novel's notes, of which the open ones may be read.
 * -> hits(text, also, said): the signs of closed words in a text. also: texts of today, in which they give nothing away; said:
 * signs that you wrote yourself when they were closed already. allow: what may go along for this work (book-left-out.mjs). With it a
 * chapter or a note you left out counts as closed, and so does every footnote in a chapter.
 */
export async function closedNow(archiveDir, ms, notes, allow = null) {
  const [draft, { db }, rules] = await Promise.all([getDraft(archiveDir, ms), ensureNoteIndexReady(archiveDir, { upToDate: true }), exclusionsForAgents(archiveDir)]), at = `${path.resolve(archiveDir)}\n${ms}${allow ? '\nclosely' : ''}`, was = kept.get(at) || new Map(), now = new Map();
  const put = (ref, sign, text, whole, closely = false) => { const it = was.get(ref); now.set(ref, it?.sign === sign && it.whole === whole ? Object.assign(it, { text }) : { sign, whole, text, ...cut(text(), whole, closely) }); };
  const chapters = draft.manuscript.chapters.map((c) => ({ ref: formatChapterId(ms, c.n), manuscriptId: ms, kind: 'chapter', text: '', is: draft.texts[formatChapterKey(c.n)] })).filter((c) => c.is), open = new Set((await filterOutboundItems(archiveDir, chapters)).allowed.map((c) => c.ref).filter((ref) => !allow || allow.mayGo(ref, 'chapter')));
  for (const c of chapters) { const text = plain(c.is.text); put(c.ref, c.is.rev, () => text, !open.has(c.ref), Boolean(allow)); }
  const access = agentAccess(rules), shut = (rel) => rules.items.length > 0 && (!access(rel).allowed || Boolean(matchExclusion(rules, `note:${rel}`, { kind: 'linked-note' }))), body = db.prepare('SELECT coalesce(said, body) AS text FROM notes_fts WHERE rowid = ?'), its = new Set(notes);
  for (const r of db.prepare("SELECT f.path, f.mtime_ms, f.size, m.fts_rowid AS id, instr(coalesce(n.said, n.body), '<!--') + instr(coalesce(n.said, n.body), '%%') AS held FROM files f JOIN fts_map m ON m.path = f.path JOIN notes_fts n ON n.rowid = m.fts_rowid").all()) { const whole = shut(r.path) || Boolean(allow && !allow.mayGo(`note:${r.path}`, 'note')); if (whole || r.held || its.has(r.path)) put(`note:${r.path}`, `${r.id} ${r.mtime_ms} ${r.size}`, () => plain(body.get(r.id)?.text || ''), whole); }
  // A note to yourself in what you said the work is after stays with you like any other.
  for (const e of await getPoetics(archiveDir, ms).catch(() => [])) if (/<!--|%%/.test(e.says || '')) put(`${ms}:after:${e.id}`, e.says, () => plain(e.says), false, Boolean(allow));
  kept.set(at, now); const all = [...now.values()], openly = [...open, ...notes.map((p) => `note:${p}`)].map((ref) => now.get(ref)).filter((x) => x && !x.whole);
  return function hits(text, also = [], said = []) {
    const its = every(text), there = new Set(), runs = new Set(), out = new Map(), starts = new Map(); for (const l of its) { for (const w of l) there.add(w); for (let i = 0; i + RUN <= l.length; i++) runs.add(key(l, i, RUN)); }
    for (const { long, short } of all) { for (const l of long) for (let i = 0, n = 0; i < l.length; i++) { n = there.has(l[i]) ? n + 1 : 0; if (n >= RUN) { const k = key(l, i + 1 - RUN, RUN); if (runs.has(k)) out.set(k, RUN); } } for (const l of short) if (there.has(l[0])) starts.set(l[0], [...(starts.get(l[0]) || []), l]); }
    if (starts.size) for (const t of its) t.forEach((w, i) => { for (const l of starts.get(w) || []) if (l.every((x, k) => t[i + k] === x)) out.set(l.join(), l.length); });
    for (const k of said) out.delete(k); if (out.size) for (const l of [...also.map(every), ...openly.map((x) => (x.open ||= every(forAgents(x.text()))))].flat()) { for (const n of new Set(out.values())) for (let i = 0; i + n <= l.length; i++) out.delete(key(l, i, n)); if (!out.size) break; }
    return new Set(out.keys());
  };
}
