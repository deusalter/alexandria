// The whole novel read against itself. It is read in parts, and what each place says of a person, a place or a thing is noted
// down with the exact words: a look, an age, a day, a number, what somebody knows or has promised. Then the notes are laid
// beside one another, and what cannot both be true, what was opened and never closed, and turns without a reason come out of
// that. Another agent goes to the places and tries to explain each away; whoever found it answers once.
//
// The notes are kept in manuscripts/<id>/says.json under the text they were taken from, so that the next reading reads only
// what you have changed. Which work read it is kept with them: whether they may go out again hangs on what that was given
// (since.mjs). No word of the novel is changed here, and nothing is shown that does not stand in it.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { atomicWriteJson, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { manuscriptDir, withManuscriptLock } from '../manuscripts/paths.mjs';
import { flat, objectsIn } from '../manuscripts/suggestions.mjs';
import { listOutbound } from '../memory/privacy.mjs';
import { anchor, stands } from '../../ui/desk/passage.js';
import { tidy } from './hand.mjs';

const PART = { claude: 60_000, codex: 60_000, antigravity: 16_000 }, TABLE = { claude: 110_000, codex: 110_000, antigravity: 20_000 };      // letters in one call: of the novel, and of what was noted
const CHANGED = 'It was changed meanwhile.', MOST_NOTES = 40, MOST_FOUND = 24, NEAR = 260, HOW = 1;                    // HOW: another way of noting makes the old ones useless
export const KINDS = ['look', 'age', 'kin', 'has', 'can', 'knows', 'wants', 'place', 'time', 'number', 'rule', 'promise', 'turn', 'end'];
const LEAST = ['place', 'has', 'can', 'look'];                                  // what is left out first when there is more than fits
const markOf = (s) => crypto.createHash('sha256').update(HOW + '\n' + s).digest('hex').slice(0, 20);
/** The sign of a piece of the novel as it was given to be read. */
export const keyOf = (ref, text) => markOf(ref + '\n' + text);
const even = (s) => flat(s).replace(/\s+/g, ' ').trim();

// ---- what is kept ----
const filePath = (archiveDir, ms) => safeResolve(manuscriptDir(archiveDir, ms), 'says.json');
export async function kept(archiveDir, ms) {
  try { const o = JSON.parse((await fs.readFile(filePath(archiveDir, ms), 'utf8')).replace(/^\uFEFF/, '')); return o?.read && typeof o.read === 'object' ? o.read : {}; } catch (e) { if (e.code === 'ENOENT') return {}; if (e instanceof SyntaxError) return null; throw e; }
}
/** Notes on parts of a text that is no longer there are let go of when new ones come. */
const keep = (archiveDir, ms, fresh, here) => withManuscriptLock(archiveDir, ms, async () => { let was = await kept(archiveDir, ms); if (!was) { await moveToTrash(archiveDir, filePath(archiveDir, ms)); was = {}; } await atomicWriteJson(filePath(archiveDir, ms), { read: { ...Object.fromEntries(Object.entries(was).filter(([k]) => here.has(k))), ...fresh } }); });

/** What is noted already about these pieces, where it is written down what went out for it: { key: entry }. */
async function knownOf(archiveDir, ms, pieces) {
  const was = await kept(archiveDir, ms) || {}, mine = pieces.filter((p) => was[p.key]?.work), out = {};
  for (const id of new Set(mine.map((p) => was[p.key].work))) { const given = new Set((await listOutbound(archiveDir, { threadId: `${ms}/${id}`, limit: 1000 })).flatMap((x) => x.items || []).map((i) => keyOf(i.ref, i.text))); for (const { key } of mine) if (was[key].work === id && given.has(key)) out[key] = was[key]; }
  return out;
}

// ---- how it is cut ----
/** The texts in pieces that fit one call of any of these agents, cut between paragraphs. */
function piecesOf(sources, agents) {
  const most = Math.min(...agents.map((a) => PART[a])), out = [];
  for (const { ref, title, text } of sources) { let from = 0; while (from < text.length) { let to = Math.min(text.length, from + most); if (to < text.length) { const cut = text.lastIndexOf('\n\n', to); if (cut > from + most / 3) to = cut + 2; } const s = text.slice(from, to); if (/[\p{L}\p{N}]/u.test(s)) out.push({ ref, title, text: s, key: keyOf(ref, s) }); from = to; } }
  return out;
}
/** Whether this text has been read as it stands, whoever read it. */
export const isRead = (was, source) => [['claude'], ['antigravity']].some((by) => piecesOf([source], by).every((p) => was[p.key]));
/** Who reads what: each takes as much as fits, in turn. */
function batches(pieces, agents) { const out = []; for (const p of pieces) { const last = out.at(-1); if (last && last.size + p.text.length <= PART[last.by]) { last.list.push(p); last.size += p.text.length; } else out.push({ by: agents[out.length % agents.length], list: [p], size: p.text.length }); } return out; }
/** Who lays them side by side, and who questions that: the first that takes a long question, and one of another family. */
const heads = (agents) => { const one = agents.find((a) => a !== 'antigravity') || agents[0]; return { one, other: agents.find((a) => a !== one) || one }; };
const tables = (sources, one) => Math.max(1, Math.ceil(sources.reduce((n, s) => n + s.text.length, 0) * .22 / TABLE[one]));
/** sources: [{ ref, title, text }], as an agent may read them. -> { calls, parts, known }: the most calls, and how many pieces are read already. */
export async function planReading(archiveDir, ms, sources, agents) { const all = piecesOf(sources, agents), was = await knownOf(archiveDir, ms, all), left = all.filter((p) => !was[p.key]); return { calls: batches(left, agents).length + 3 * tables(sources, heads(agents).one), parts: all.length, known: all.length - left.length }; }

// ---- what is said to them ----
const toRead = (list, ms, nonce, fence) => ({ kind: 'reads', given: true, items: list.map((p) => ({ ref: p.ref, ...(p.ref.startsWith('note:') ? { kind: 'note' } : { kind: 'chapter', manuscriptId: ms }), title: p.title, text: p.text })), how: [
  '- You note down what this part of the novel says, so that it can be compared with the other parts, which you do not see. You judge nothing.',
  `- One line for each thing that another place could contradict or would have to take up: ${KINDS.join(', ')}. look: eyes, hair, a scar and on which side. knows: what somebody learns or knows, and when. time and place: when something happens, how long a way takes, who is where. rule: how things are in this world. promise: what is promised, asked, hidden or begun and has to come back. turn: somebody does what they had been set against, and why. end: a death, a loss, a thing that is gone.`,
  `- ${list.length > 1 ? `There are ${list.length} texts. Go through every one of them, the last as closely as the first, with up to ${MOST_NOTES} lines for each single text` : `Up to ${MOST_NOTES} lines`}, those that matter first. Take the plain facts too: a small thing said once is what goes wrong later.`,
  '- Who says it and whether it is meant counts: a lie, a joke, a guess and a wrong memory are noted as that.'],
  more: [fence('novel', list.map((p, i) => `[${i + 1}] ${p.title}${p.ref.startsWith('note:') ? ' (a page of the writer’s notes)' : ''}\n${p.text}`).join('\n\n'))],
  form: 'Answer with one JSON object on a line for each, and nothing else:\n{"in":<number of the text>,"who":"<the person, place or thing, as the novel names it>","kind":"<one of the words above>","says":"<what is said of it, as an index puts it: at most ten words, without the name, no capital and no full stop, in the language of the novel>","words":"<the exact words there that say it, as few as carry it, character for character>"}\nAt the end: {"end":true}' });
const KIND_NAMES = 'contradiction, open or reason';
const joined = (work, between) => work.map((w) => w.text).join(between);
const toCompare = (rows, nonce, fence) => ({ kind: 'compares', title: 'What was noted about the novel', work: [...Map.groupBy(rows, (f) => f.ref)].map(([ref, l]) => ({ ref, text: l.map(line).join('\n') })), how: [
  '- The novel was read in parts, and what each part says was noted down: a number, where it stands, who or what, and the exact words. Lay the notes beside one another.',
  '- Find a contradiction: two places that cannot both be true in the work as it is told. Find what is open: promised, asked, hidden or begun, and nowhere kept, broken, answered or taken up again. Find a turn that lacks its reason: somebody does what they had been set against, and nothing between shows why.',
  '- Before you bring one, go to both places with read_passage and read around them, and look with search_archive whether the novel deals with it elsewhere. What the novel itself explains is no fault: people grow and change, they lie, joke, guess and remember wrongly, and two may see a thing differently. A page of notes may be a plan that was given up: bring it only when it matters to the chapters.',
  `- A few that are certain are better than many. At most ${MOST_FOUND}, the gravest first. None is a good answer.`],
  more: [fence('noted', rows.map(line).join('\n'))],
  form: `Answer with one JSON object on a line for each, and nothing else. A place is the number of a note, or {"ref":"<reference of the chapter or note>","words":"<the exact words there>"}.\n{"kind":"<${KIND_NAMES}>","who":"<whom or what it is about>","first":<place>,"second":<place; for open leave it out; for reason: what they had been set on before>,"why":"<what is wrong, in at most twenty words, in the language of the request>"}\nAt the end: {"end":true}` });
/** What was found, each place with what stands around it, so that it can go out with the chapter it is from. */
const shownAs = (found, textOf) => found.flatMap((f) => [f.first, f.second].filter(Boolean).map((s, k) => { const t = textOf(s.ref), i = stands(t, s); return { ref: s.ref, text: `(${f.id}) ${k ? 'and ' : `${f.kind}, ${f.who}: ${f.why}\n`}[${s.ref}] …${t.slice(Math.max(0, i - NEAR), i + s.words.length + NEAR).trim()}…` }; }));
const toQuestion = (found, by, me, textOf, nonce, fence) => ({ kind: 'questions', title: 'What was found', work: shownAs(found, textOf), how: [
  `- ${by === me ? 'In another call these faults were' : 'Another agent has'} found ${by === me ? '' : 'these faults '}in the novel. Try to explain each of them away before the writer sees it.`.replace('  ', ' '),
  '- Go to the places and read around them, and read what lies between. Has the novel changed it, does it say so itself, is it a lie, a joke, a wrong memory, a manner of speaking? Is what is called open taken up somewhere?',
  '- You explain it away only with exact words from the novel that settle it. Otherwise it stands, and you say so. Do not be kind to the novel, nor to whoever found it.'], more: [fence('found', joined(shownAs(found, textOf), '\n\n'))],
  form: 'Answer with one JSON object on a line for each sign, and nothing else:\n{"of":"<sign>","stands":true}\nor {"of":"<sign>","stands":false,"ref":"<reference of the chapter or note>","words":"<the exact words there that settle it>","why":"<how, in at most twenty words>"}\nAt the end: {"end":true}' });
const toAnswer = (found, textOf, nonce, fence) => { const said = found.map((f) => ({ ref: f.doubts[0].ref, text: `(${f.id}) ${f.doubts[0].why}\nIt points to [${f.doubts[0].ref}]: ${f.doubts[0].words}` })), work = shownAs(found, textOf); return { kind: 'settles', title: 'What was found', work: [...work, ...said], how: ['- You brought these faults, and each has been questioned with words from the novel. Look at each place before you answer.', '- Let go of what is explained. Keep what still stands and say why: the writer then sees both sides. Do not give in to be agreeable, and do not hold on to be right.'], more: [fence('found', joined(work, '\n\n')), fence('doubts', joined(said, '\n\n'))], form: 'Answer with one JSON object on a line for each sign, and nothing else:\n{"of":"<sign>","let_go":true}\nor {"of":"<sign>","keep":true,"why":"<in at most twenty words>"}\nAt the end: {"end":true}' }; };

// ---- what they answer ----
/** Every whole object in it. One that broke off is not among them. */
function objects(raw) { const out = []; objectsIn((o) => out.push(o))(raw || ''); return out.flatMap((o) => (Array.isArray(o) ? o : [o])); }
/** The same, of an answer that came to its end. One that broke off, a refusal and a limit are none: what was asked for is not done then, whatever came of it. */
function whole(raw) { const l = objects(raw); if (l.some((o) => o.end)) return l; const said = tidy(raw || '', 160); throw new Error(!said ? 'No answer came.' : said.includes('{') ? 'The answer broke off.' : `“${said}”`); }
/** Where words stand in a text, sign for sign or with other white space: { ...anchor }, or null when they are not there. */
export function find(text, words, near = 0) {
  words = String(words || '').trim().replace(/^["“”]+|["“”]+$/g, '').trim(); if (words.length < 3 || words.length > 600) return null;
  const re = new RegExp(flat(words).split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g'), all = flat(text); let best = null; for (const m of all.matchAll(re)) if (!best || Math.abs(m.index - near) < Math.abs(best.index - near)) best = m;
  return best && anchor(text, best.index, best.index + best[0].length);
}
export function readNotes(raw, list, textOf) {
  const out = list.map(() => []); for (const o of whole(raw)) { const i = Number(o.in) - 1, p = list[i]; if (!p || out[i].length >= MOST_NOTES || typeof o.says !== 'string' || typeof o.who !== 'string') continue; const all = textOf(p.ref), at = find(all, o.words, all.indexOf(p.text)); if (at) out[i].push({ who: tidy(o.who, 80), kind: KINDS.includes(o.kind) ? o.kind : 'has', says: tidy(o.says, 160), ...at }); } return out;
}
const line = (f) => `${f.i}. [${f.ref}] ${f.who} · ${f.kind}: ${f.says} “${f.words.length > 160 ? f.words.slice(0, 150) + '…' : f.words}”`;
/** The notes for each call that compares: who belongs together stays together, and rules go to all of them. */
function laidOut(notes, count, most) {
  const long = (l) => l.reduce((n, f) => n + line(f).length + 1, 0); let left = notes;
  for (const kind of LEAST) while (long(left) > most * count * .9) { const i = left.findLastIndex((f) => f.kind === kind); if (i < 0) break; left = left.filter((_, k) => k !== i); } while (long(left) > most * count * .9) left = left.slice(0, -1);
  const rules = count > 1 ? left.filter((f) => f.kind === 'rule') : [], groups = [...Map.groupBy(left.filter((f) => !rules.includes(f)), (f) => even(f.who).toLowerCase()).values()].sort((a, b) => long(b) - long(a)), out = Array.from({ length: count }, () => [...rules]);
  for (const g of groups) out.reduce((a, b) => (long(b) < long(a) ? b : a)).push(...g); return out.filter((l) => l.length).map((l) => { let room = most * 1.2; return l.sort((a, b) => a.i - b.i).filter((f) => (room -= line(f).length + 1) > 0); });
}
/** The rows without those in which words stand that are closed now. They are looked at together first. */
const clear = (rows, shut) => (!rows.length || !shut(rows.map(line).join('\n')) ? rows : rows.length === 1 ? [] : [rows.slice(0, rows.length >> 1), rows.slice(rows.length >> 1)].flatMap((l) => clear(l, shut)));
export const over = (a, b) => a.ref === b.ref && a.at < b.at + b.words.length && b.at < a.at + a.words.length;
export const alike = (x, y) => (!x.second || !y.second ? !x.second && !y.second && over(x.first, y.first) : (over(x.first, y.first) && over(x.second, y.second)) || (over(x.first, y.second) && over(x.second, y.first)));
export function readFound(raw, notes, textOf, order) {
  const side = (s) => { if (Number.isInteger(s)) { const f = notes.find((x) => x.i === s); return f && { ref: f.ref, before: f.before, words: f.words, after: f.after, at: f.at }; } const t = s && typeof s.ref === 'string' && textOf(s.ref.replace(/^\[|\]$/g, '')), at = t && find(t, s.words); return at ? { ref: s.ref.replace(/^\[|\]$/g, ''), ...at } : null; }, out = [];
  for (const o of whole(raw)) { if (!['contradiction', 'open', 'reason'].includes(o.kind) || typeof o.why !== 'string' || !o.why.trim() || out.length >= MOST_FOUND) continue; let first = side(o.first), second = o.second === undefined || o.second === null ? null : side(o.second); if (!first || (o.kind === 'contradiction' && (!second || over(first, second)))) continue; if (o.kind === 'open') second = null; if (second && order(second) < order(first)) [first, second] = [second, first];
    const f = { kind: o.kind, who: tidy(String(o.who || ''), 80), why: tidy(o.why, 220), first, ...(second && { second }) }; if (!out.some((x) => alike(x, f))) out.push(f); }
  return out;
}

// ---- how it goes ----
/**
 * t: { archiveDir, ms, r, agents, sources, meant(): what you said is meant, textOf(ref): as it stands when the last call began,
 * nonce, fence, call(agent, (room, shut) => step, alone), where shut(text) says whether closed words stand in it, save(fn), signal }. What is found is in the record as it comes: `reading:
 * { done, of }` while it reads, then `found`, each with the words it rests on.
 */
export async function readAgainst({ archiveDir, ms, r, agents, sources, meant, textOf, nonce, fence, call, save, signal }) {
  const { one, other } = heads(agents), pieces = piecesOf(sources, agents), here = new Set(pieces.map((p) => p.key)), was = await knownOf(archiveDir, ms, pieces), todo = batches(pieces.filter((p) => !was[p.key]), agents), stopped = () => { if (signal.aborted) throw new Error('Stopped.'); }, sidesOf = (f) => [f.first, f.second].filter(Boolean), there = (l) => { const now = l.filter((f) => sidesOf(f).every((s) => stands(textOf(s.ref), s) >= 0)); if (!now.length) throw new Error(CHANGED); return now; };
  const turns = new Map(), inTurn = (agent, step, alone) => { const p = (turns.get(agent) || Promise.resolve()).then(() => call(agent, step, alone)); turns.set(agent, p.catch(() => {})); return p; }; let found = r.found, done = pieces.length - todo.reduce((n, b) => n + b.list.length, 0), missed = 0, wrong = null;
  if (!found) {
    const known = {}; for (const [key, { work }] of Object.entries(was)) if (work !== r.id) (known[work] ||= []).push(key); await save((x) => { x.reading = { done, of: pieces.length }; delete x.within.known; if (Object.keys(known).length) x.within.known = known; });
    await Promise.all(todo.map(async (b) => {
      let list = []; const step = () => { list = b.list.filter((p) => textOf(p.ref).includes(p.text)); if (!list.length) throw new Error(CHANGED); return toRead(list, ms, nonce, fence); };       // you write on while they read
      try { const got = readNotes(await inTurn(b.by, step, true), list, textOf), fresh = Object.fromEntries(list.map((p, i) => [p.key, { ref: p.ref, agent: b.by, work: r.id, date: new Date().toISOString(), notes: got[i] }])); await keep(archiveDir, ms, fresh, here); Object.assign(was, fresh); done += list.length; if (list.length < b.list.length) { missed += b.list.length - list.length; wrong ||= new Error(CHANGED); } } catch (e) { stopped(); missed += b.list.length; wrong ||= e; }
      await save((x) => { x.reading = { done, of: pieces.length, ...(missed && { missed }) }; });
    }));
    const all = pieces.flatMap((p) => { const t = textOf(p.ref); return (was[p.key]?.notes || []).flatMap((f) => { const at = stands(t, f); return at < 0 ? [] : [{ ...f, at, ref: p.ref }]; }); }).map((f, i) => ({ ...f, i: i + 1 })); if (!all.length) { if (wrong) throw wrong; await save((x) => { x.found = []; }); return []; }
    const seat = new Map(sources.map((s, i) => [s.ref, i])), order = (s) => (seat.get(s.ref) ?? 1e6) * 1e8 + s.at, lists = []; for (const rows of laidOut(all, tables(sources, one), TABLE[one])) lists.push(readFound(await inTurn(one, (_, shut) => toCompare(clear(rows.filter((f) => stands(textOf(f.ref), f) >= 0), shut), nonce, fence)), all, textOf, order));       // one after the other: when one is not answered, nobody is asked the next
    found = []; for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (l[i] && !found.some((f) => alike(f, l[i])) && !meant().some((m) => alike(m, l[i]))) found.push({ id: 'f' + (found.length + 1), by: one, ...l[i], state: 'asked' }); await save((x) => { x.found = found; });
  }
  const asked = found.filter((f) => f.state === 'asked'), count = Math.max(1, Math.min(tables(sources, one), Math.ceil(asked.length / 8))), size = Math.ceil(asked.length / count); let unasked = '';
  await Promise.all(Array.from({ length: asked.length ? count : 0 }, async (_, k) => {
    const mine = asked.slice(k * size, (k + 1) * size); if (!mine.length) return;
    try { const raw = await inTurn(other, () => toQuestion(there(mine), one, other, textOf, nonce, fence)); for (const o of objects(raw)) { const f = mine.find((x) => x.id === String(o.of).replace(/^\(|\)$/g, '')); if (!f || o.stands !== false || typeof o.why !== 'string') continue; const ref = String(o.ref || '').replace(/^\[|\]$/g, ''), t = textOf(ref), at = t && find(t, o.words); if (at) f.doubts = [{ by: other, ref, words: at.words, why: tidy(o.why, 220) }]; } whole(raw); } catch (e) { stopped(); unasked = tidy(e?.message || '', 300) || 'No answer came.'; }
    const doubted = mine.filter((f) => f.doubts); if (doubted.length) { let raw = ''; try { raw = await inTurn(one, () => toAnswer(there(doubted), textOf, nonce, fence)); } catch { stopped(); } const said = new Map(objects(raw).map((o) => [String(o.of).replace(/^\(|\)$/g, ''), o])); for (const f of doubted) { const o = said.get(f.id); if (o?.let_go === true) f.state = 'dropped'; else { f.disputed = true; if (typeof o?.why === 'string' && o.keep) f.answer = tidy(o.why, 220); } } }
    for (const f of mine) if (f.state === 'asked') f.state = 'open'; await save((x) => { x.found = found; });
  }));
  await save((x) => { x.found = [...found.filter((f) => f.state !== 'dropped' && !f.disputed), ...found.filter((f) => f.state !== 'dropped' && f.disputed)]; const gone = found.filter((f) => f.state === 'dropped'); if (gone.length) x.dropped = gone; if (unasked) x.unasked = `Not questioned to the end: ${unasked}`; if (missed) x.problem = `${missed} of ${pieces.length} parts could not be read: ${tidy(wrong?.message || '', 200)}`; }); return found;
}
