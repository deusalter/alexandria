// Two agents on one question, or all three, kept as one conversation in summons/.
//
// First each answers alone, from the same passages and under the same limits, as a list of claims with the
// words they rest on. Only when all are there does each read the others' claims and say of every one
// whether it agrees, disagrees or cannot say. Two calls to each, said before they are made. Nobody judges
// between them: what the page shows are their own words. The agents have no tools and are given no path.

import crypto from 'node:crypto';
import os from 'node:os';

import { projectRules, namedSkills } from './project-rules.mjs';
import { getTextById, getWorkById, getWorkTexts } from '../archive.mjs';
import { chapterNameAt } from '../book-headings.mjs';
import { registerArchiveHook } from '../runtime-hooks.mjs';
import { enterArchiveRequest } from '../archive-gate.mjs';
import { extractJsonObjectWithPredicate } from '../connections/judge.mjs';
import { broadcastArchiveChange } from '../events.mjs';
import { todayIso } from '../fs-atomic.mjs';
import { pointedAt, pointedAtNow } from '../memory/as-given.mjs';
import { bookAllowance } from '../memory/book-left-out.mjs';
import { markUnsent, previewOutbound, recordOutbound } from '../memory/index.mjs';
import { novelOfNote } from '../team/novel.mjs';
import { disputeProposedNote } from '../memory/proposals.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { findPassages } from '../search.mjs';
import { putWord, wordsOn } from '../../ui/js/mind/words-on.js';
import { AGENT_DISPLAY_NAME, assertAgentAllowedOnArchive, normalizeAgentId, streamAgentReply } from './cli.mjs';
import { draftNear } from './draft-near.mjs';
import { DATA_RULE, blockText, evidenceIn, fence, keepClaim, letGoOfClaim, oneLine, privacyOf, roomOf } from './errands.mjs';
import {
  activeRuns, filterPriorTurnsForPrivacy, getConversation, loadAnchorContextBlocks, makeGloss, nextThreadId,
  normalizeAnchorInput, normalizeSurface, runKey, saveThreadRecord,
} from './threads.mjs';
import { collectAnchorSources, collectFlatSources, mergeSources } from './turn-sources.mjs';

const MOST = 3; // agents on one question
const MAX_QUESTION_CHARS = 2_000;
const MAX_CLAIMS = 8;
// Antigravity takes its prompt on the command line, which Windows ends at 32,767 characters: all of these
// together with the rules stay below it, and both agents are given the same.
const PASSAGE_ROOM = 13_000;
const DRAFT_ROOM = 6_000; // of these, for the draft that is asked about: the rest is for what your books say
const EARLIER_ROOM = 9_000;
const EARLIER_QUESTION = 1_000; // of an earlier question of yours, when it is longer, its beginning
const MAX_PASSAGES = 24;
const LONG_PASSAGE = 1_300; // of a longer paragraph only what stands around the answer goes along
// With less than this free for each, the next agent starts when the one before is through. It is as blind as before.
const FREE_FOR_EACH = 1.25 * 1024 ** 3;
let freeMemory = os.freemem;
export function setTwoFreeMemory(fn) {
  freeMemory = fn || os.freemem;
}

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}
const tell = (archiveDir, id) => broadcastArchiveChange(archiveDir, [{ kind: 'two', action: 'change', id }]);

// ---------- what both are given ----------

const flat = (words) => words.replace(/\s+/g, ' ').trim();
/** Words taken from a page bring along the places where a line may break. Nobody sees them, and no word is found with them. */
const unbroken = (words) => words.replace(/\u00ad/g, '');
const anchorOf = (raw) => { const anchor = normalizeAnchorInput(raw); return anchor && { ...anchor, quote: unbroken(anchor.quote) }; };
const PRIVATE = 'marked never to be sent to agents.';

async function allowanceForAnchor(archiveDir, anchor, about) {
  const ref = String(anchor?.ref || anchor?.textId || anchor?.block || '').trim();
  if (ref.startsWith('note:')) {
    const rel = ref.slice(5).trim();
    const owner = rel ? await novelOfNote(archiveDir, rel).then((r) => r?.novel || null).catch(() => null) : null;
    if (owner?.id) return bookAllowance(archiveDir, owner.id);
    return null;
  }
  const msMatch = /^(ms-[a-z0-9._-]+)/i.exec(ref);
  if (msMatch) return bookAllowance(archiveDir, msMatch[1]);
  const workId = anchor?.workId || about?.workId || null;
  if (workId) return bookAllowance(archiveDir, workId);
  return null;
}

/** What is asked, and the words it is asked about, may leave: neither is private, nor taken from something private. */
async function mayBeSent(archiveDir, { prompt, anchor, place = 'reader' }) {
  const about = await loadAnchorContextBlocks(archiveDir, anchor);
  const { allowed, blockedReason, blockedRef } = await previewOutbound(archiveDir, { prompt, place, anchor: anchor && { ...anchor, workId: anchor.workId || about.workId || undefined, title: about.title || anchor.ref } });
  if (!allowed) throw Object.assign(httpError(403, blockedReason || `This is ${PRIVATE}`), { private: blockedRef });
  const allow = await allowanceForAnchor(archiveDir, anchor, about);
  if (allow) {
    const ref = String(anchor?.ref || anchor?.textId || anchor?.block || '').trim();
    const kind = ref.startsWith('note:') ? 'note' : 'chapter';
    if (ref && !allow.mayGo(ref, kind)) {
      const info = about.anchorLeftOutItem?.ref === allow.workId
        ? about.anchorLeftOutItem
        : allow.leftOutInfo(ref, kind, allow.refs.has(allow.workId) ? (about.workTitle || about.title || '') : (about.title || ''));
      throw Object.assign(httpError(409, `${info.label} is left out for this book.`), { code: 'left_out', leftOut: info });
    }
  }
  // Words that stand in the place they are asked about, in a book that may be read, are that book's: that you marked them
  // too, in a note of yours that stays private, takes nothing back.
  const place_ = anchor?.quote && about.blocks.find((b) => b.isAnchored);
  const its = place_ ? await readPlaces(archiveDir, [{ ref: place_.ref }], await privacyOf(archiveDir)) : [];
  const quote = its.some((p) => flat(p.whole).includes(flat(anchor.quote))) ? '' : anchor?.quote;
  const words = [prompt, quote].filter(Boolean).map((text, i) => ({ id: `words-${i}`, by: 'you', text: unbroken(text) }));
  if ((await filterPriorTurnsForPrivacy(archiveDir, null, words)).excludedIds.size) throw httpError(403, `Your question holds words ${PRIVATE}`);
}

/** The agents, as they were chosen: two different ones or three, and each allowed here. */
async function allOf(archiveDir, raw) {
  const agents = Array.isArray(raw) ? raw.map(normalizeAgentId) : [];
  if (agents.length < 2 || agents.length > MOST || agents.includes(null) || new Set(agents).size < agents.length) throw httpError(400, 'Choose two different agents.');
  for (const agent of agents) await assertAgentAllowedOnArchive(archiveDir, agent);
  return agents;
}

/** Where in a long paragraph the words stand that were asked about or found: { from, to }, its beginning when there are none, or nothing for the whole of it. */
function around(whole, excerpt) {
  if (whole.length <= LONG_PASSAGE) return {};
  const words = excerpt.replace(/^\s*…\s*|\s*…\s*$/g, '').replace(/[\r\n\t]/g, ' ');
  const at = Math.max(0, whole.replace(/[\r\n\t]/g, ' ').indexOf(words.slice(0, 60)));
  let from = Math.max(0, at - 60);
  let to = Math.min(whole.length, from + LONG_PASSAGE);
  if (from > 0) from = whole.lastIndexOf(' ', from) + 1;
  if (to < whole.length) to = Math.max(from + 1, whole.lastIndexOf(' ', to));
  return { from, to };
}

function makeAllowForWork(archiveDir) {
  const cache = new Map();
  return async (workId) => {
    if (!workId) return null;
    if (!cache.has(workId)) cache.set(workId, await bookAllowance(archiveDir, workId));
    return cache.get(workId);
  };
}

/** The passages that may be read of these places now ({ ref, from?, to?, excerpt? }), in the order they were named. */
async function readPlaces(archiveDir, places, hidden, allowForWork = null) {
  const texts = new Map();
  const out = [];
  for (const { ref, excerpt, ...cut } of places) {
    const textId = ref.split(/[:#]/)[0];
    if (!texts.has(textId)) {
      const text = await getTextById(archiveDir, textId);
      const work = text && await getWorkById(archiveDir, text.workId);
      const chapters = work ? await getWorkTexts(archiveDir, work.id, { includeBlocks: false }) : [];
      texts.set(textId, work ? { text, work, n: chapters.findIndex((t) => t.id === textId) + 1 } : null);
    }
    const at = texts.get(textId);
    if (!at) continue;
    const block = (at.text.blocks || []).find((b) => b.id === ref);
    const note = block ? null : (at.text.footnotes || []).find((f) => f.id === ref);
    const words = block ? blockText(block) : (note?.paragraphs || []).join('\n');
    if (!words.trim() || hidden(at.work.id, { workId: at.work.id, kind: 'work' }) || hidden(ref, { workId: at.work.id, textId, kind: 'block' })) continue;
    const workAllow = allowForWork ? await allowForWork(at.work.id) : null;
    if (workAllow && (!workAllow.mayGo(textId, 'chapter') || !workAllow.mayGo(ref, 'chapter'))) continue;
    const { from = 0, to = words.length } = excerpt === undefined ? cut : around(words, excerpt);
    const chapTitle = chapterNameAt(at.work, { textId, block: ref }, at.text, {
      isExcluded: (r, meta) => hidden(r, { workId: at.work.id, ...meta }) || Boolean(workAllow && !workAllow.mayGo(r, 'chapter')),
    });
    out.push({ ref, workId: at.work.id, textId, n: at.n, title: [at.work.title, chapTitle].filter(Boolean).join(', '), from, to: Math.min(to, words.length), long: words.length, whole: words.slice(from, to) });
  }
  return out;
}

const headOf = (p) => p.ref.length + roomOf(p.title) + 8, costOf = (p) => roomOf(p.whole) + headOf(p);

/** What the question is about, and what else in the books answers it: as much as fits. places: what was chosen before. */
async function gather(archiveDir, { prompt, anchor, places = null }) {
  const hidden = await privacyOf(archiveDir);
  const about = await loadAnchorContextBlocks(archiveDir, anchor);
  const allowForWork = makeAllowForWork(archiveDir);
  const allow = await allowanceForAnchor(archiveDir, anchor, about);
  const mayDraft = (ref, meta) => hidden(ref, meta) || Boolean(allow && !allow.mayGo(ref, 'chapter'));
  const own = about.blocks
    .filter((b) => b.kind === 'linked-note' && (!allow || allow.mayGo(b.ref, 'note')))
    .map((b) => ({ ref: b.ref, workId: null, textId: null, n: 0, title: b.title, whole: b.text, asked: true }));
  let draftLeft = DRAFT_ROOM;
  own.push(...(await draftNear(archiveDir, anchor, mayDraft, (p) => (draftLeft -= costOf(p)) >= 0)).map((p) => ({ ...p, workId: null, textId: null, n: 0, draft: true })));
  if (!places) {
    // The place it is asked about comes first, then its neighbours, then what the rest of the books say.
    const near = about.blocks.filter((b) => b.kind !== 'linked-note').sort((a, b) => Number(Boolean(b.isAnchored)) - Number(Boolean(a.isAnchored))).slice(0, 7)
      .map((b) => ({ ref: b.ref, excerpt: b.isAnchored ? anchor.quote || '' : '' }));
    const isNear = new Set(near.map((p) => p.ref));
    const found = await findPassages(archiveDir, {
      q: [prompt, pointedAt(anchor)?.quote].filter(Boolean).join(' '), kinds: 'passage', limit: MAX_PASSAGES, snippetChars: LONG_PASSAGE - 200,
      mayRead: (r) => !hidden(r.text_id, { workId: r.work_id, textId: r.text_id, kind: 'text' })
        && !(allow && r.work_id === allow.workId && !allow.mayGo(r.text_id, 'chapter')),
    });
    places = [...near, ...found.filter((f) => !isNear.has(f.ref)).map((f) => ({ ref: f.ref, excerpt: f.snippet }))].slice(0, MAX_PASSAGES);
  }
  const passages = [];
  let left = PASSAGE_ROOM;
  for (const p of [...own, ...await readPlaces(archiveDir, places, hidden, allowForWork)]) {
    const room = left - headOf(p);
    if (room < 200) break;
    let words = p.whole;
    if (roomOf(words) > room) {
      if (passages.length) continue;
      words = words.slice(0, Math.floor(room * 0.9)); // a long note, asked about: its beginning
    }
    left -= roomOf(words) + headOf(p);
    passages.push({ ...p, whole: words });
  }
  return passages;
}

/** What is kept of a passage with the question, to find the same words again. A note is found by what was asked about. */
const placeOf = (p) => (p.from || p.to < p.long ? { ref: p.ref, from: p.from, to: p.to } : { ref: p.ref });

/** Passages of one chapter stand together, in the order of the book. */
function asRead(passages) {
  const chapters = new Map();
  for (const p of passages) { const title = (p.draft ? 'Their draft: ' : '') + p.title; chapters.set(title, [...(chapters.get(title) || []), p]); }
  return [...chapters].map(([title, all]) => [`== ${title} ==`, ...all.sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true })).map((p) => `[${p.ref}] ${p.from ? '… ' : ''}${p.whole}${p.to < p.long ? ' …' : ''}`)].join('\n')).join('\n\n');
}

// ---------- what they are asked ----------

/** Said only when a draft is among them. */
const ofDraft = (passages) => (passages.some((p) => p.draft) ? ['- "Their draft" is what this person is writing now, and the question is about it. Speak of it as the draft, say what is there, and do not write any of it for them.'] : []);

const shown = (turn) => turn.by === 'you' ? `The person: ${turn.text}` : [
  `${AGENT_DISPLAY_NAME[turn.by] || turn.by}: ${turn.text}`,
  ...(turn.claims || []).flatMap((c) => wordsOn(c).filter((w) => w.stance === 'disagree').map((w) => `  (${AGENT_DISPLAY_NAME[w.by]} disagreed with "${c.text}": ${w.why})`)),
].join('\n');

/** What was said before this question, as much as fits: your questions first, then the latest answers, all of a round
    to the same length. An answer that is too long ends after a whole claim. */
function earlierOf(turns, each) {
  const said = turns.filter((t) => t.text);
  const out = new Map();
  let left = EARLIER_ROOM;
  const add = (t, words, room) => {
    const lines = words.split('\n');
    let kept = words;
    while (roomOf(kept) > room && lines.length > 1) { lines.pop(); kept = [...lines, '…'].join('\n'); }
    if (roomOf(kept) > room) return;
    out.set(t, kept);
    left -= roomOf(kept) + 2;
  };
  for (const t of said.filter((x) => x.by === 'you').reverse()) add(t, shown(t.text.length > EARLIER_QUESTION ? { ...t, text: `${t.text.slice(0, EARLIER_QUESTION)} …` } : t), left / 2);
  const answers = said.filter((x) => x.by !== 'you').reverse();
  for (let i = 0; i < answers.length; i += each) {
    const share = left / each;
    for (const t of answers.slice(i, i + each)) add(t, shown(t), share);
  }
  return said.filter((t) => out.has(t)).map((t) => out.get(t)).join('\n\n');
}

/** Your question as it stands in a prompt. What you typed yourself goes as you typed it; told by its line, it is not taken
    for the same words in a passage or in what was said before. */
const asks = (question) => `The question: ${question}`;

function answerPrompt({ agent, of, question, quote, passages, earlier }) {
  const nonce = crypto.randomBytes(8).toString('hex');
  return [
    `You are ${AGENT_DISPLAY_NAME[agent]}. Somebody asks ${of > 2 ? 'three' : 'two'} agents the same question about their books, with the same passages. You are one of them. ${of > 2 ? "You do not see the others' answers, and they do not see yours." : "You do not see the other's answer, and it does not see yours."}`,
    '',
    asks(question),
    ...(quote ? [`It is asked about these words: "${quote}"`] : []),
    '',
    'Answer it as a list of claims, in the order somebody would want to read them. Rules:',
    `- At most ${MAX_CLAIMS} claims, the fewest that answer the question. Each is one or two plain sentences that can stand alone.`,
    '- Each claim rests on at least one quotation, copied character for character from one passage, at least three words and at most forty, with the reference that stands in brackets before that passage.',
    '- When the question asks for a judgment, begin with yours and what in the books speaks for it most. Where they pull two ways, say which way weighs more.',
    '- Say only what the passages bear out. If they do not settle the question, say that in a claim, without a quotation if there is none.',
    '- Speak of the books and of what they say, never of passages, references or yourself.',
    ...ofDraft(passages),
    `- ${DATA_RULE(nonce)}`,
    '',
    fence(nonce, [asRead(passages), ...(earlier ? ['== What was said before ==', earlier] : [])].join('\n\n')),
    '',
    'Reply with JSON only: {"claims":[{"text":"...","evidence":[{"ref":"...","quote":"..."}]}]}',
  ].join('\n');
}

/** claims: [{ id, text }], of one other agent or of two. Whose is whose is not told: a claim is weighed, not its author. */
function readPrompt({ agent, of, question, quote, passages, claims }) {
  const nonce = crypto.randomBytes(8).toString('hex');
  return [
    `You are ${AGENT_DISPLAY_NAME[agent]}. Somebody asked a question about their books, and ${of > 1 ? 'two other agents' : 'another agent'} answered it with the claims below. You had the same passages.`,
    '',
    asks(question),
    ...(quote ? [`It is asked about these words: "${quote}"`] : []),
    '',
    `Go through ${of > 1 ? 'the' : 'its'} claims one by one and say of each what the passages bear out. Rules:`,
    '- First judge for yourself what they say to the question, then hold each claim against that.',
    '- "agree" when they bear out all of it. "disagree" when they speak against it, when it says more than they do, or when it leaves out something there that changes it. "cannot say" when they do not settle it. Do not agree out of politeness, and do not look for a quarrel.',
    '- Why, in one or two plain sentences that can stand alone: what in the books decides it, not the claim in other words.',
    '- With "agree" and "disagree" at least one quotation, copied character for character from one passage, at least three words and at most forty, with the reference that stands in brackets before that passage.',
    '- Speak of the books and of what they say, never of passages, references or yourself.',
    ...ofDraft(passages),
    `- ${DATA_RULE(nonce)}`,
    '',
    fence(nonce, [asRead(passages), '== The claims ==', claims.map((c) => `[${c.id}] ${c.text}`).join('\n')].join('\n\n')),
    '',
    'Reply with JSON only: {"claims":[{"id":"c1","say":"agree","why":"...","evidence":[{"ref":"...","quote":"..."}]}]}',
  ].join('\n');
}

// ---------- the conversation ----------

/** Read, change and write one conversation. Null when it is no longer there. */
async function change(archiveDir, id, fn) {
  const leave = await enterArchiveRequest(archiveDir);
  try {
    const thread = await withArchiveLock(archiveDir, 'summons', async () => {
      const found = await getConversation(archiveDir, id);
      if (!found) return null;
      await fn(found);
      found.updatedAt = new Date().toISOString();
      return saveThreadRecord(archiveDir, found);
    });
    if (thread) tell(archiveDir, id);
    return thread;
  } finally {
    leave();
  }
}

/** The last question and what each of them said to it. */
function lastRound(thread) {
  const at = thread.turns.findLastIndex((t) => t.by === 'you' && t.passages);
  const answers = thread.two.map((agent) => thread.turns.slice(at + 1).find((t) => t.by === agent));
  return { at, question: thread.turns[at], answers };
}
/** The others whose answers this one has read. Where two were asked, reading is reading the other. */
const hasRead = (turn, answers) => turn.read?.of || (turn.read?.status === 'done' ? answers.filter((t) => t !== turn).map((t) => t.by) : []);
/** The answers this one could read and has not. */
const unreadBy = (turn, answers) => answers.filter((t) => t && t !== turn && t.status === 'done' && !hasRead(turn, answers).includes(t.by));

const runs = new Map(); // archive::id -> { controllers, done }

const whyNot = (err) => ({
  ...(err?.aborted || err?.name === 'AbortError' ? { status: 'stopped' } : { status: 'failed', error: err?.message || 'That could not be answered.' }),
  ...(err?.outboundId ? { outboundId: err.outboundId } : {}),
  ...(Array.isArray(err?.sources) ? { sources: err.sources } : {}),
  ...(err?.unknownSince ? { unknownSince: err.unknownSince } : {}),
});

const unlessStopped = (signal) => {
  if (signal.aborted) throw Object.assign(new Error('Stopped.'), { aborted: true });
};

async function call(archiveDir, { agent, prompt, question, items, excluded, sources = null, unknownSince = null, thread, purpose, signal }) {
  unlessStopped(signal);
  // It may have been switched off for this archive since the first of them.
  await assertAgentAllowedOnArchive(archiveDir, agent);
  const rules = await projectRules(archiveDir, agent, thread.anchor, prompt, question, lastRound(thread).question.skills || []);
  const allItems = [...items, ...rules.items];
  const finalSources = mergeSources(
    Array.isArray(sources) ? sources : [],
    collectFlatSources(archiveDir, { items: rules.items }).sources
  );
  const sent = await recordOutbound(archiveDir, {
    agent,
    purpose,
    threadId: thread.id,
    place: thread.place,
    items: allItems,
    excluded,
    sources: finalSources,
    ...(unknownSince ? { unknownSince } : {}),
    promptChars: prompt.length,
  });
  try {
    if (signal.aborted) await markUnsent(archiveDir, sent.id, 'Stopped.').catch(() => {});
    unlessStopped(signal);
    const raw = await streamAgentReply({ agent, prompt, rules, typed: asks(question), archiveDir, outboundId: sent.id, signal, useMcp: false });
    unlessStopped(signal);
    const parsed = extractJsonObjectWithPredicate(raw, (o) => Array.isArray(o.claims));
    if (!parsed.ok) throw new Error(`${AGENT_DISPLAY_NAME[agent]} did not answer in a form that can be shown. Try again.`);
    return { claims: parsed.value.claims, outboundId: sent.id, sources: finalSources, ...(unknownSince ? { unknownSince } : {}) };
  } catch (err) {
    if (err && typeof err === 'object') {
      err.outboundId = sent.id;
      err.sources = finalSources;
      if (unknownSince) err.unknownSince = unknownSince;
    }
    throw err;
  }
}

const itemsOf = (thread, question, passages) => [
  ...(thread.anchor?.quote ? [{ ref: thread.anchor.ref, workId: thread.anchor.workId || undefined, ...(thread.anchor.textId ? { textId: thread.anchor.textId } : {}), kind: 'anchor', title: 'The words it is asked about', text: pointedAt(thread.anchor).quote }] : []),
  { ref: `${thread.id}:${question.id}`, kind: 'conversation-question', title: 'Your question', text: question.text },
  ...passages.map((p) => ({ ref: p.ref, workId: p.workId || undefined, ...(p.textId ? { textId: p.textId } : {}), kind: p.textId ? 'block' : p.draft ? 'chapter' : 'linked-note', title: p.title, text: p.whole })),
];

/** A conversation, with the words it is about as they may go now. */
const asOfNow = async (archiveDir, id) => { const thread = await getConversation(archiveDir, id); return thread && { ...thread, anchor: await pointedAtNow(archiveDir, thread.anchor) }; };

/** One agent answers alone. */
async function answer(archiveDir, id, agent, signal) {
  const thread = await asOfNow(archiveDir, id);
  const { at, question } = lastRound(thread);
  await mayBeSent(archiveDir, { prompt: question.text, anchor: thread.anchor, place: thread.place });
  const passages = await gather(archiveDir, { prompt: question.text, anchor: thread.anchor, places: question.passages });
  if (!passages.length) throw new Error('Nothing in your books bears on this.');
  const prior = await filterPriorTurnsForPrivacy(archiveDir, thread, thread.turns.slice(0, at + 1));
  if (prior.excludedIds.has(question.id)) throw new Error('That question draws on material marked never to be sent to agents.');
  const before = prior.allowed.filter((t) => t.id !== question.id);
  const items = [...itemsOf(thread, question, passages), ...before.filter((t) => t.text).map((t) => ({ ref: `${id}:${t.id}`, kind: 'conversation-turn', title: `${t.by === 'you' ? 'You' : AGENT_DISPLAY_NAME[t.by]}, earlier`, text: shown(t) }))];
  const flat = collectFlatSources(archiveDir, {
    items,
    anchor: thread.anchor,
    priorTurns: [question, ...before],
    priorSourcesByTurnId: prior.sourcesByTurnId,
  });
  let unknownSince = flat.unknownSince || null;
  for (const pt of [question, ...before]) {
    const u = pt?.id ? prior.unknownSinceByTurnId?.get(pt.id) : null;
    if (u && (!unknownSince || u < unknownSince)) unknownSince = u;
  }
  const { claims, outboundId, sources } = await call(archiveDir, {
    agent, thread, signal, question: question.text, excluded: prior.excluded, purpose: 'conversation',
    prompt: answerPrompt({ agent, of: thread.two.length, question: question.text, quote: oneLine(pointedAt(thread.anchor)?.quote, 600), passages, earlier: earlierOf(before, thread.two.length) }),
    items,
    sources: flat.sources,
    unknownSince,
  });
  const kept = claims.map((c) => ({ text: oneLine(c?.text, 600), evidence: evidenceIn(c?.evidence, passages) })).filter((c) => c.text).slice(0, MAX_CLAIMS)
    .map((c, i) => ({ id: `c${i + 1}`, ...c, state: 'open' }));
  if (!kept.length) throw new Error(`${AGENT_DISPLAY_NAME[agent]} gave no answer. Try again.`);
  return { claims: kept, text: kept.map((c) => c.text).join('\n\n'), outboundId, sources, ...(unknownSince ? { unknownSince } : {}) };
}

const STANCES = new Map([['agree', 'agree'], ['disagree', 'disagree'], ['cannot say', 'cannot-say'], ['cannot-say', 'cannot-say'], ['cannot_say', 'cannot-say']]);

/** One agent reads the others' claims. A claim it says nothing of has no word of it. → { said: Map of 'turn/claim' → word, of, outboundId, sources } */
async function read(archiveDir, id, agent, signal) {
  const thread = await asOfNow(archiveDir, id);
  const { question, answers } = lastRound(thread), me = answers.find((t) => t.by === agent);
  const others = unreadBy(me, answers), claims_ = others.flatMap((t) => t.claims.map((c) => ({ at: `${t.id}/${c.id}`, text: c.text }))).map((c, i) => ({ ...c, id: `c${i + 1}` }));
  await mayBeSent(archiveDir, { prompt: question.text, anchor: thread.anchor, place: thread.place });
  const prior = await filterPriorTurnsForPrivacy(archiveDir, thread, thread.turns);
  const { excludedIds, excluded } = prior;
  if ([question, ...others].some((t) => excludedIds.has(t.id))) throw new Error('The other answer draws on material marked never to be sent to agents.');
  const passages = await gather(archiveDir, { prompt: question.text, anchor: thread.anchor, places: question.passages });
  const items = [...itemsOf(thread, question, passages), ...others.map((t) => ({ ref: `${id}:${t.id}`, kind: 'conversation-turn', title: `The answer of ${AGENT_DISPLAY_NAME[t.by]}`, text: t.text }))];
  const flat = collectFlatSources(archiveDir, {
    items,
    anchor: thread.anchor,
    priorTurns: [question, ...others],
    priorSourcesByTurnId: prior.sourcesByTurnId,
  });
  let unknownSince = flat.unknownSince || null;
  for (const pt of [question, ...others]) {
    const u = pt?.id ? prior.unknownSinceByTurnId?.get(pt.id) : null;
    if (u && (!unknownSince || u < unknownSince)) unknownSince = u;
  }
  const { claims, outboundId, sources } = await call(archiveDir, {
    agent, thread, signal, question: question.text, excluded, purpose: 'conversation:read',
    prompt: readPrompt({ agent, of: others.length, question: question.text, quote: oneLine(pointedAt(thread.anchor)?.quote, 600), passages, claims: claims_ }),
    items,
    sources: flat.sources,
    unknownSince,
  });
  const said = new Map();
  for (const c of claims) {
    const claim = String(c?.id || '').replace(/^\[|\]$/g, '').trim(), at = claims_.find((x) => x.id === claim)?.at;
    const stance = STANCES.get(String(c?.say || '').toLowerCase().trim());
    if (!at || !stance || said.has(at)) continue;
    said.set(at, { by: agent, stance, why: oneLine(c.why, 600), evidence: evidenceIn(c.evidence, passages), state: 'open' });
  }
  if (!said.size) throw new Error(`${AGENT_DISPLAY_NAME[agent]} said nothing of the other answer${others.length > 1 ? 's' : ''}. Try again.`);
  return { said, of: others.map((t) => t.by), outboundId, sources, ...(unknownSince ? { unknownSince } : {}) };
}

/** All at the same moment, or one after the other where memory is short. */
const together = (jobs) => (freeMemory() < FREE_FOR_EACH * jobs.length
  ? jobs.reduce((before, job) => before.then(job), Promise.resolve())
  : Promise.all(jobs.map((job) => job())));

/** What is not there yet of the last round, and nothing twice. */
async function run(archiveDir, id, controllers) {
  const thread = await getConversation(archiveDir, id);
  const turnOf = (t, agent) => lastRound(t).answers[t.two.indexOf(agent)];
  await together(thread.two.filter((agent) => turnOf(thread, agent).status !== 'done').map((agent) => async () => {
    const got = await answer(archiveDir, id, agent, controllers[agent].signal).then((a) => ({ ...a, status: 'done' }), whyNot);
    await change(archiveDir, id, (t) => {
      const turn = turnOf(t, agent);
      Object.assign(turn, got, { at: new Date().toISOString() });
      const first = t.turns.find((x) => x.by !== 'you' && x.status === 'done');
      if (first) {
        t.agent = first.by; // the list and the search show this answer, in its author's name
        t.response = first.claims?.map((c) => c.text) || t.response;
        t.residue = { ...t.residue, gloss: makeGloss(t.response) };
      }
    });
  }));
  // Where one of three gave no answer, the other two still read each other.
  const now = await getConversation(archiveDir, id), there = now ? lastRound(now).answers : [];
  const toRead = there.filter((t) => t?.status === 'done' && unreadBy(t, there).length).map((t) => t.by);
  if (!toRead.length) return;
  await change(archiveDir, id, (t) => toRead.forEach((agent) => { const turn = turnOf(t, agent), of = hasRead(turn, lastRound(t).answers); turn.read = { status: 'streaming', ...(of.length ? { of } : {}) }; }));
  await together(toRead.map((agent) => async () => {
    const got = await read(archiveDir, id, agent, controllers[agent].signal).catch(whyNot);
    await change(archiveDir, id, async (t) => {
      const mine = turnOf(t, agent), of = [...(mine.read?.of || []), ...(got.of || [])];
      mine.read = {
        status: got.status || 'done',
        at: new Date().toISOString(),
        ...(t.two.length > 2 && of.length ? { of } : {}),
        ...(got.error ? { error: got.error } : {}),
        ...(got.outboundId ? { outboundId: got.outboundId } : {}),
        ...(Array.isArray(got.sources) ? { sources: got.sources } : {}),
      };
      if (got.said) for (const turn of lastRound(t).answers) {
        let updatedTurn = false;
        for (const c of turn.claims || []) {
          const word = got.said.get(`${turn.id}/${c.id}`), was = wordsOn(c).some((w) => w.stance === 'disagree');
          if (!word) continue;
          putWord(c, word, t.two);
          updatedTurn = true;
          // Taken before this was read: the objection still goes to it.
          if (c.proposalId && !was && word.stance === 'disagree') await disputeProposedNote(archiveDir, c.proposalId, { agent, note: word.why });
        }
        if (updatedTurn && Array.isArray(got.sources)) {
          turn.sources = mergeSources(Array.isArray(turn.sources) ? turn.sources : [], got.sources);
        }
      }
    });
  }));
}

function start(archiveDir, id, agents) {
  if (closing.has(archiveDir)) { activeRuns.delete(runKey(archiveDir, id)); return; } // it stands there as stopped
  const controllers = Object.fromEntries(agents.map((agent) => [agent, new AbortController()]));
  const controller = { abort: () => Object.values(controllers).forEach((c) => c.abort()) };
  activeRuns.set(runKey(archiveDir, id), { runId: `${id}:two:${Date.now()}`, controller, controllers, turnId: null, agent: agents.join('+') });
  const done = run(archiveDir, id, controllers).catch(() => {}).finally(() => {
    activeRuns.delete(runKey(archiveDir, id));
    runs.delete(id);
    tell(archiveDir, id);
  });
  runs.set(id, { archiveDir, controller, done });
}

const closing = new Set();
/** When the app closes: the agents' processes end, and what is there stays. */
export async function closeTwo(archiveDir) {
  closing.add(archiveDir);
  const mine = [...runs.values()].filter((r) => r.archiveDir === archiveDir);
  mine.forEach((r) => r.controller.abort());
  await Promise.all(mine.map((r) => r.done));
}
export const forgetTwo = (archiveDir) => closing.delete(archiveDir);
registerArchiveHook('two', { close: closeTwo, forget: forgetTwo });

// ---------- what the interface asks for ----------

const questionOf = (raw) => {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) throw httpError(400, 'Ask a question first.');
  if (text.length > MAX_QUESTION_CHARS) throw httpError(400, `A question may have at most ${MAX_QUESTION_CHARS.toLocaleString('en-US')} characters.`);
  return text;
};

/** What asking them would mean. No agent is called. */
export async function planTwo(archiveDir, body = {}) {
  let agents = [];
  let blockedReason = null;
  let passages = [];
  try {
    agents = await allOf(archiveDir, body.agents);
    const asked = { prompt: questionOf(body.prompt), anchor: anchorOf(body.anchor) };
    await mayBeSent(archiveDir, asked);
    passages = await gather(archiveDir, asked);
    if (!passages.length) blockedReason = 'Nothing in your books bears on this.';
  } catch (err) {
    if (!err?.statusCode) throw err;
    blockedReason = err.message;
  }
  return { agents, calls: 2 * (agents.length || 2), passages: passages.map((p) => ({ ref: p.ref, title: p.title })), blockedReason };
}

const waitingTurn = (n, agent) => ({ id: `turn-${n}`, by: agent, text: '', at: new Date().toISOString(), status: 'streaming', blind: true });

export async function askTwo(archiveDir, body = {}) {
  const agents = await allOf(archiveDir, body.agents);
  const prompt = questionOf(body.prompt);
  const anchor = anchorOf(body.anchor);
  await mayBeSent(archiveDir, { prompt, anchor });
  const passages = await gather(archiveDir, { prompt, anchor });
  if (!passages.length) throw httpError(409, 'Nothing in your books bears on this.');
  if (closing.has(archiveDir)) throw httpError(503, 'Alexandria is closing.');
  const place = typeof body.place === 'string' && body.place.trim() ? body.place.trim() : 'reader';
  const named = await namedSkills(archiveDir, anchor, prompt);
  const humanSources = collectAnchorSources(archiveDir, anchor);
  const thread = await withArchiveLock(archiveDir, 'summons', async () => {
    const at = new Date().toISOString();
    return saveThreadRecord(archiveDir, {
      id: await nextThreadId(archiveDir), date: todayIso(), createdAt: at, updatedAt: at,
      surface: normalizeSurface(place), place, agent: agents[0], participants: agents, two: agents,
      anchor: anchor || { ref: place, quote: '' }, prompt, response: [],
      turns: [{ id: 'turn-1', by: 'you', text: prompt, sources: humanSources, ...named, at, status: 'done', passages: passages.map(placeOf) }, ...agents.map((agent, i) => waitingTurn(i + 2, agent))],
      crux: null, followups: [], residue: { gloss: '', crossrefs: [], memory: [] },
    });
  });
  start(archiveDir, thread.id, agents);
  return getTwo(archiveDir, thread.id);
}

const idOf = (raw) => String(raw || '').trim().toLowerCase();

async function mustBe(archiveDir, id) {
  const thread = await getConversation(archiveDir, id);
  if (!Array.isArray(thread?.two)) throw httpError(404, 'That conversation is not here.');
  return thread;
}

/** With words of yours, they go to all of them. Without, what is missing of the last round is asked for again. */
export async function goOnTwo(archiveDir, rawId, body = {}) {
  const id = idOf(rawId);
  const thread = await mustBe(archiveDir, id);
  if (activeRuns.has(runKey(archiveDir, id))) throw httpError(409, 'They are still answering. Stop them first.');
  await allOf(archiveDir, thread.two);
  const prompt = body.prompt === undefined ? null : questionOf(body.prompt);
  await mayBeSent(archiveDir, { prompt: prompt || lastRound(thread).question.text, anchor: thread.anchor, place: thread.place });
  const named = await namedSkills(archiveDir, thread.anchor, prompt);
  const passages = prompt ? await gather(archiveDir, { prompt: `${prompt} ${thread.prompt}`, anchor: thread.anchor }) : null;
  if (closing.has(archiveDir)) throw httpError(503, 'Alexandria is closing.');
  if (activeRuns.has(runKey(archiveDir, id))) throw httpError(409, 'They are still answering. Stop them first.');
  activeRuns.set(runKey(archiveDir, id), { controller: new AbortController(), turnId: null });
  try {
    await withArchiveLock(archiveDir, 'summons', async () => {
      const t = await mustBe(archiveDir, id);
      if (prompt) {
        // What was cut off when the app ended stays cut off: nobody is writing it now.
        for (const turn of t.turns) for (const x of [turn, turn.read]) if (x?.status === 'streaming') x.status = 'stopped';
        const n = t.turns.length;
        const humanSources = collectAnchorSources(archiveDir, t.anchor);
        t.turns.push({ id: `turn-${n + 1}`, by: 'you', text: prompt, sources: humanSources, ...named, at: new Date().toISOString(), status: 'done', passages: passages.map(placeOf) }, ...t.two.map((agent, i) => waitingTurn(n + 2 + i, agent)));
      } else {
        for (const turn of lastRound(t).answers) if (turn.status !== 'done') { Object.assign(turn, { status: 'streaming', text: '' }); delete turn.error; }
      }
      t.updatedAt = new Date().toISOString();
      await saveThreadRecord(archiveDir, t);
    });
  } catch (err) {
    activeRuns.delete(runKey(archiveDir, id));
    throw err;
  }
  start(archiveDir, id, thread.two);
  return getTwo(archiveDir, id);
}

/** The conversation as it is now. What was being answered when the app closed was stopped. */
export async function getTwo(archiveDir, rawId) {
  const id = idOf(rawId);
  const thread = await mustBe(archiveDir, id);
  const running = activeRuns.has(runKey(archiveDir, id));
  if (!running) {
    for (const t of thread.turns) {
      if (t.status === 'streaming') t.status = 'stopped';
      if (t.read?.status === 'streaming') t.read.status = 'stopped';
    }
  }
  const { answers } = lastRound(thread);
  // Each that is not there yet answers, and whoever has not read all the others reads what is missing.
  const callsLeft = answers.filter((t) => t.status !== 'done').length + answers.filter((t) => hasRead(t, answers).length < answers.length - 1).length;
  return { ...thread, running, callsLeft };
}

export async function stopTwo(archiveDir, rawId, agent = null) {
  const id = idOf(rawId);
  await mustBe(archiveDir, id);
  const active = activeRuns.get(runKey(archiveDir, id));
  const one = agent ? active?.controllers?.[normalizeAgentId(agent)] : active?.controller;
  one?.abort();
  return getTwo(archiveDir, id);
}

/** Taking a claim, or what another says of it, keeps it as a proposed note signed by who said it. said: whose word it is, or true where there is one other. */
export async function decideTwo(archiveDir, rawId, turnId, claimId, { state, said = false } = {}) {
  const id = idOf(rawId);
  if (!['open', 'taken', 'left'].includes(state)) throw httpError(400, 'A claim is open, taken or left.');
  await mustBe(archiveDir, id);
  await withArchiveLock(archiveDir, 'summons', async () => {
    const thread = await mustBe(archiveDir, id);
    const turn = thread.turns.find((t) => t.id === turnId);
    const claim = turn?.claims?.find((c) => c.id === claimId);
    const words = wordsOn(claim), it = !said ? claim : said === true ? words[0] : words.find((w) => w.by === normalizeAgentId(said));
    if (!it) throw httpError(404, 'That claim is not here.');
    if (it.state === state) return;
    if (state === 'taken') {
      const evidence = it.evidence.filter((e) => e.textId);
      if (!evidence.length) throw httpError(409, 'No passage stands behind this claim.');
      // What another holds against a claim goes with it, and an objection says what it is against.
      const no = said ? null : words.find((w) => w.stance === 'disagree');
      const with_ = said ? (it.stance === 'disagree' ? { against: { agent: turn.by, note: claim.text } } : {}) : no ? { disputed: { agent: no.by, note: no.why } } : {};
      it.proposalId = await keepClaim(archiveDir, said ? it.by : turn.by, { text: said ? it.why : it.text, evidence }, `${id}: ${thread.prompt}`, with_);
    } else await letGoOfClaim(archiveDir, it);
    it.state = state;
    await saveThreadRecord(archiveDir, thread);
  });
  tell(archiveDir, id);
  return getTwo(archiveDir, id);
}
