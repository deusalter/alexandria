// What was said before goes out again when the work goes on: your question, the answer and its reasons, what it saw and what it
// did. By then you may have kept something from agents that it was drawn from: a chapter, a note, or a sentence that is a note to
// yourself now. One gate decides for all of that: an earlier exchange goes along as it was while everything that was given for it
// is still open to agents, and otherwise nothing of it does. What you deleted or wrote anew was never kept from anybody.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { getTextById } from '../archive.mjs';
import { safeResolve } from '../fs-atomic.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { formatChapterKey } from '../manuscripts/paths.mjs';
import { bookAllowance } from '../memory/book-left-out.mjs';
import { filterOutboundItems, listOutbound } from '../memory/privacy.mjs';
import { isNoteAllowedForAgents } from '../notes/privacy.mjs';
import { withoutPlace } from '../notes/same-name.mjs';
import { getNote, listTrash } from '../notes/store.mjs';
import { closed, HELD, placesOf, struck } from '../../ui/desk/withheld.js';
import { stands } from '../../ui/desk/passage.js';
import { plain } from './hand.mjs';
import { novelOfNote } from './novel.mjs';
import { afterStands } from '../readers/material.mjs';
import { keyOf } from './reading.mjs';

// A question and its answer brought to the project by “Work on this”
// remain subject to the original conversation's permissions.
export async function answerCheck(archiveDir, source) {
  if (!source) return { allowed: true, leftOut: null, blockedReason: null };
  const { getConversation, previewConversationOutbound } = await import('../agents/threads.mjs');
  const thread = await getConversation(archiveDir, source.threadId);
  const answer = thread?.turns?.find(t => t.id === source.replyToTurnId && t.by !== 'you' && t.status === 'done');
  if (!answer) return { allowed: false, leftOut: null, blockedReason: null };
  const preview = await previewConversationOutbound(archiveDir, { threadId: thread.id, replyToTurnId: answer.id, agent: answer.by, includeQuestion: true });
  return {
    allowed: Boolean(preview.allowed),
    leftOut: preview.leftOut || null,
    blockedReason: preview.blockedReason || null,
  };
}

export async function answerOpen(archiveDir, source) {
  return (await answerCheck(archiveDir, source)).allowed;
}

export const forAgents = (text) => closed(struck(text));       // notes to yourself stay with you
/** Where words that were kept stand in a text for everybody to read, or -1. */
export const standsOpen = (text, kept) => { const i = typeof text === 'string' ? stands(text, kept) : -1; return i >= 0 && !struck(text).slice(i, i + kept.words.length).includes('\0') ? i : -1; };

// ---- words as they are compared: whatever the case, the marks and the spaces between them; where a script has no spaces, sign by sign ----
const SIGN = String.raw`[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]`, LETTERS = String.raw`[[\p{L}\p{N}\p{M}]--${SIGN}]+`, WORD = new RegExp(String.raw`(${LETTERS}(?:'${LETTERS})*|${SIGN})|[.!?…。！？؟।\n]`, 'gv');
const folded = (s) => s.normalize('NFC').replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '').replace(/[’‘ʼ´`＇]/g, "'").toLowerCase();
/** { words, short: its sentences of one word or two }. */
export function wordsOf(text) {
  const words = [], short = new Set(); let n = 0; const end = () => { if (n === 1 || n === 2) short.add(words.slice(-n).join(' ')); n = 0; };
  for (const m of folded(text).matchAll(WORD)) if (m[1]) { words.push(m[1]); n++; } else end(); end(); return { words, short };
}
/** A note to yourself, or a footnote, without its marks. */
export const unmarked = (s) => s.replace(/^(?:<!--|%%+)|(?:-->|%%+)$|^\[\^[^\]\s]+\]:/g, '');
/** A text with notes to yourself or footnotes in its pieces, each { words, short }, and one of those with its mark. */
function piecesOf(text) {
  const out = [], marked = placesOf(text, HELD); let at = 0; if (!marked.length) return out; const add = (s, held) => { const w = wordsOf(s); if (w.words.length) out.push({ ...w, ...(held && { mark: crypto.createHash('sha256').update(w.words.join(' ')).digest('hex').slice(0, 12) }) }); };
  for (const [from, to] of marked) { add(text.slice(at, from)); add(unmarked(text.slice(from, to)), true); at = to; } add(text.slice(at)); return out;
}
/** Whether one of the sentences of a reason stands in what you ask. */
export const saysToo = (ask, why) => { const said = ` ${wordsOf(ask).words.join(' ')} `; return why.split(/(?<=[.!?…。！？])\s*/).map((s) => wordsOf(s).words.join(' ')).some((s) => s && said.includes(` ${s} `)); };
const counted = (l) => { const out = new Map(); for (const x of l) out.set(x, (out.get(x) || 0) + 1); return out; };
/** The marks of all notes to yourself in these texts, for the record of work that begins; with those of before, only what was one all the time. */
export function heldIn(texts, before = null) { const now = [...texts].flatMap(piecesOf).map((p) => p.mark).filter(Boolean); if (!before) return now; const there = counted(now); return before.filter((m) => there.get(m) > 0 && there.set(m, there.get(m) - 1)); }

/** What gives these pieces away: three words in a row that touch one of them, where it stands; its sentences of one word or two; and any one or two of its words, which may have been a sentence. is(piece): whether it is one of them. */
function signsOf(texts, is) {
  const into = { three: new Set(), short: new Set(), parts: new Set() }; for (const pieces of texts) if (pieces.some(is)) {
    const row = pieces.filter((p) => !p.mark || is(p)).flatMap((p) => p.words.map((w) => [w, !!p.mark])); for (let i = 2; i < row.length; i++) if (row[i - 2][1] || row[i - 1][1] || row[i][1]) into.three.add(`${row[i - 2][0]} ${row[i - 1][0]} ${row[i][0]}`);
    for (const p of pieces) if (is(p)) { for (const s of p.short) into.short.add(s); p.words.forEach((w, i) => { into.parts.add(w); if (i) into.parts.add(`${p.words[i - 1]} ${w}`); }); }
  } return into;
}
/** Which of them stand in a text. */
function found(text, { three, short, parts }) {
  if (!three.size && !short.size) return []; const { words, short: own } = wordsOf(text), out = new Set([...own].filter((s) => parts.has(s)));
  for (let i = 0; i < words.length; i++) { const one = words[i], two = i ? `${words[i - 1]} ${one}` : ''; if (short.has(one)) out.add(one); if (short.has(two)) out.add(two); if (i > 1 && three.has(`${words[i - 2]} ${two}`)) out.add(`${words[i - 2]} ${two}`); } return [...out];
}

/** Whether agents may read all of these still. */
const stillOpen = async (archiveDir, refs) => !(await filterOutboundItems(archiveDir, refs.map((ref) => ({ ref })))).excluded.length && (await Promise.all(refs.filter((x) => x.startsWith('note:')).map((x) => isNoteAllowedForAgents(archiveDir, withoutPlace(x.slice(5))).catch(() => false)))).every(Boolean);
const TOLD = /^- (?:(?:you|[^:\n]+) saw in \[|(?:your|[^:\n]+’s) page \[note:|[^\n]*: (?:(?:your|[^:\n]+’s) (?:change|proposal) (?:stands|waits)|[^:\n]+ (?:changed|proposed) this|the writer (?:took|has written over)) )/;       // a line about earlier work, for which that work answers
/**
 * reach: the novel as it is today; texts: Map(reference -> text) of what agents may read of it; list: what they are told of it as a whole; read(id): a piece of work.
 * -> { chapter(e), note(path): whether that is open; textOf(ref); open(b): whether that piece of work may go out again }.
 */
export function gateOf(archiveDir, ms, { reach, texts, list, read }) {
  const once = (fn) => { const got = new Map(); return (key, ...more) => { if (!got.has(key)) got.set(key, fn(key, ...more)); return got.get(key); }; }, trash = once(async () => (await listTrash(archiveDir).catch(() => ({ items: [] }))).items.reverse());
  const allowFor = once((id) => (id === ms && reach.allow ? Promise.resolve(reach.allow) : bookAllowance(archiveDir, id)));
  const ownerOfNote = once((rel) => novelOfNote(archiveDir, rel).then((r) => r?.novel?.id || null).catch(() => null));
  const workOfText = once((textId) => getTextById(archiveDir, textId).then((t) => t?.workId || null).catch(() => null));
  const refAllowedByBook = async (rawRef, meta = {}) => {
    const ref = typeof rawRef === 'string' ? rawRef.trim() : '';
    const msAllow = await allowFor(ms);
    if (ref.startsWith('note:')) {
      const clean = withoutPlace(ref);
      const rel = clean.slice(5).trim();
      if (msAllow && !msAllow.mayGo(clean, 'note')) return false;
      const ownerId = rel ? await ownerOfNote(rel) : null;
      if (ownerId && ownerId !== ms) {
        const oa = await allowFor(ownerId);
        if (oa && !oa.mayGo(clean, 'note')) return false;
      }
      return true;
    }
    const msMatch = /^(ms-[a-z0-9._-]+)/i.exec(ref);
    if (msMatch) {
      const a = await allowFor(msMatch[1]);
      return !a || a.mayGo(ref, 'chapter');
    }
    let workId = typeof meta.workId === 'string' && /^w-[a-z0-9._-]+$/i.test(meta.workId.trim()) ? meta.workId.trim() : null;
    if (!workId && /^w-[a-z0-9._-]+$/i.test(ref)) workId = ref;
    if (!workId && ref.startsWith('t-')) workId = await workOfText(ref.split(/[:#]/)[0]);
    if (workId) {
      const a = await allowFor(workId);
      if (a && (!a.mayGo(ref, 'chapter') || !a.mayGo(workId, 'book'))) return false;
    }
    return true;
  };
  const thrown = async (p) => { const e = (await trash()).find((x) => x.originalPath === p || (x.isDir && p.startsWith(x.originalPath + '/'))); return e?.rules?.closed === false ? e : null; };       // you let go of it, and it was open then
  const chapter = (e) => reach.chapters.some((x) => x.n === e.n && x.open), note = once(async (p) => { const n = reach.notes.find((x) => x.path.toLowerCase() === String(p).toLowerCase()); if (n) return n.open; const msAllow = await allowFor(ms); if (msAllow && !msAllow.mayGo(p, 'note')) return false; return !!(await getNote(archiveDir, p).catch(() => null) || await thrown(p)) && isNoteAllowedForAgents(archiveDir, p).catch(() => false); });
  const draft = once((id) => getDraft(archiveDir, id).catch(() => null)), textOf = once(async (ref) => {
    if (texts.has(ref)) return texts.get(ref); if (ref === ms) return list; if (!ref.startsWith('note:')) { const [id, n] = ref.split('/'), t = /^\d+$/.test(n || '') ? (await draft(id))?.texts[formatChapterKey(Number(n))]?.text : null; return typeof t === 'string' ? plain(t) : null; }
    const p = ref.slice(5), n = await getNote(archiveDir, p).catch(() => null), e = !n && await thrown(p); return typeof n?.content === 'string' ? plain(n.content) : e ? fs.readFile(safeResolve(archiveDir, 'trash', 'notes', ...(e.trashRelPath + p.slice(e.originalPath.length)).split('/')), 'utf8').then(plain, () => null) : null;
  });
  const went = once((agent) => listOutbound(archiveDir, { agent, limit: 1000 })), pieces = once((_, text) => piecesOf(text)), spoken = once((_, text) => ` ${wordsOf(forAgents(text)).words.join(' ')} `), all = once(() => [...texts].map(([ref, t]) => spoken(ref, t)).join('\n'));

  /** What was given for it, word for word as it was written down when it went out: [{ ref, text, own: it was fetched by the agent itself }]; null when that is not known any more. */
  async function given(b) {
    const here = (x) => x.threadId === `${ms}/${b.id}`, lists = await Promise.all([...new Set([b.agent, ...(b.agents || [])])].map((a) => went(a))), until = b.ended || (b.state === 'running' ? '~' : b.at || ''); let own = lists.flat().filter(here); if (!own.length) own = await listOutbound(archiveDir, { threadId: `${ms}/${b.id}` });
    if ((!own.length && (b.calls || !b.within.known)) || lists.some((l) => l.length >= 1000 && l.at(-1).at > b.asked)) return null; const items = (l, more) => l.flatMap((x) => x.items || []).map((i) => ({ ref: i.ref || '', ...(i.workId ? { workId: i.workId } : {}), kind: i.kind, text: i.text || '', ...more })), known = [];
    for (const [id, keys] of Object.entries(b.within.known || {})) { const l = items(await listOutbound(archiveDir, { threadId: `${ms}/${id}`, limit: 1000 })).filter((i) => keys.includes(keyOf(i.ref, i.text))); if (keys.some((k) => !l.some((i) => keyOf(i.ref, i.text) === k))) return null; known.push(...l); }       // what an earlier reading was given, whose notes went into this one
    return [...items(own), ...known, ...items(lists.flat().filter((x) => x.place === 'mcp' && x.at >= b.asked && x.at <= until), { own: true })];
  }
  async function decide(b) {
    if (b.source && !await answerOpen(archiveDir, b.source)) return false;
    const { within } = b; if (!within || !within.chapters.every((n) => chapter({ n })) || ![...reach.chapters, ...reach.notes].every((x) => x.open || within.closed?.includes(x.ref || `note:${x.path}`)) || !(await Promise.all([...within.notes, ...b.pages.filter((p) => p.state === 'made').map((p) => p.path)].map((p) => note(p)))).every(Boolean) || !await stillOpen(archiveDir, within.read || []) || !(await Promise.all((within.read || []).map((r) => refAllowedByBook(r)))).every(Boolean)) return false;
    const got = await given(b); if (!got) return false;
    const gotCheck = got.filter((i) => (i.ref || i.workId) && i.kind !== 'request' && i.kind !== 'work' && !/^a-\d+:/.test(i.ref || ''));
    if (gotCheck.length && (await filterOutboundItems(archiveDir, gotCheck.map((i) => ({ ref: i.ref.startsWith('note:') ? withoutPlace(i.ref) : i.ref, ...(i.workId ? { workId: i.workId } : {}), ...(i.kind ? { kind: i.kind } : {}) })))).excluded.length) return false;
    // What it was told that the work is after: only while it would be told all of that today.
    for (const i of got) if (i.kind === 'after' && !await afterStands(archiveDir, i.ref.replace(/:after$/, ''), i.text).catch(() => false)) return false;
    for (const i of gotCheck) {
      if (!(await refAllowedByBook(i.ref || i.workId, { workId: i.workId }))) return false;
    }
    for (const id of new Set([b.mends, ...got.map((i) => /^(a-\d+):request$/.exec(i.ref)?.[1])])) if (id && id < b.id) { const e = await read(id).catch(() => null); if (!e || !await open(e.id, e)) return false; }       // what was said before that went into it
    const mine = []; for (const i of got) { const ref = i.ref.startsWith('note:') ? withoutPlace(i.ref) : i.ref.split('/').slice(0, 2).join('/'), text = i.kind === 'request' || i.kind === 'work' || TOLD.test(i.text) ? null : await textOf(ref); if (text !== null || (ref.startsWith('note:') && i.kind !== 'work')) mine.push({ ...i, ref, now: text }); }       // of your own texts, and not of a book
    // Both sides can appear in a signed comparison, including the words since taken back.
    for (const c of b.changes) {
      const now = await textOf(c.ref);
      for (const part of [c.words, c.instead]) if (part) mine.push({ ref: c.ref, text: (c.before || '') + part + (c.after || ''), now });
    }
    for (const p of b.pages) if (p.wrote && p.state === 'made') mine.push({ ref: `note:${p.path}`, text: p.wrote, now: await textOf(`note:${p.path}`) });
    const today = new Map(texts); for (const i of mine) if (i.now !== null) today.set(i.ref, i.now); const cut = [...today].map(([ref, t]) => pieces(ref, t)), now = counted(cut.flat().map((p) => p.mark).filter(Boolean)), then = counted(within.held || []);
    const fresh = signsOf(cut, (p) => p.mark && now.get(p.mark) > (then.get(p.mark) || 0)), any = { ...fresh, three: new Set([...fresh.three, ...signsOf(cut, (p) => !!p.mark).three]) };       // what it fetched it may have read while an old one stood open
    for (const i of mine) { const l = found(i.text, i.own ? any : fresh); if (!l.length) continue; const there = i.now === null ? all() : spoken(i.ref, i.now); if (l.some((s) => !there.includes(` ${s} `))) return false; } return true;
  }
  const open = once((_, b) => decide(b)); return { chapter, note, textOf, open: (b) => open(b.id, b) };
}
