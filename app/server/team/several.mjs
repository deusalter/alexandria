// Several agents on one request. One of them divides it, each does a share, another questions what was done with exact words
// from the novel, and whoever did it answers once. What holds is put in. What they still disagree on waits beside your words,
// with both sides. Nothing is written into a file before the end, and what one agent says is material for the next, never an
// order. Every step is kept as it comes, so that work which was stopped goes on where it stood.
import crypto from 'node:crypto';
import { AGENT_DISPLAY_NAME, normalizeAgentId } from '../agents/cli.mjs';
import { flat } from '../manuscripts/suggestions.mjs';
import { formFor, pieces, readAnswer, tidy } from './hand.mjs';

const MOST_SHARES = 4, MOST_DOUBTS = 8;
/** One share for each of them; and one alone still has somebody else read what was done, in a call that knows nothing of the first. */
export const sharesFor = (agents) => Math.min(MOST_SHARES, Math.max(2, agents.length));
/** One divides; every share is done, questioned, and answered for at most once. */
export const mostCalls = (agents) => 1 + 3 * sharesFor(agents);
export const markOf = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
const name = (a) => AGENT_DISPLAY_NAME[a];

// ---- what is said to them ----
const shareForm = (nonce, agents) => `Answer in this form and with nothing else. Each line that begins with @@ stands alone.

@@${nonce} share <${agents.map(name).join(' or ')}>
<what this one does: which chapters and notes it reads, and which it may change, in at most eighty words>
@@${nonce} end`;
const doubtForm = (nonce, first) => `Answer in this form and with nothing else, the gravest first, at most ${MOST_DOUBTS}. Each line that begins with @@ stands alone. If all of it holds, answer with the last line alone.

@@${nonce} doubt <the sign of the change or page, such as ${first}>
@@${nonce} from <the reference of the chapter or note where the words stand that speak against it; or request; or that same sign, when the words are its own>
@@${nonce} words
<those words, character for character, one or two sentences>
@@${nonce} why
<what is wrong, in at most thirty words>
@@${nonce} end`;
const answerForm = (nonce, first) => `Answer in this form and with nothing else, once for each sign that was questioned. Each line that begins with @@ stands alone.

@@${nonce} keep <the sign, such as ${first}>
<why it stands all the same, in at most thirty words>
@@${nonce} drop <the sign of what you let go>
@@${nonce} offer <the sign of a change that is right and yet more than was asked: it is not put in, the writer sees it and decides>
@@${nonce} anew <the sign of what you do differently now>
@@${nonce} words
<for a change: the words as they stand in the novel now, character for character>
@@${nonce} instead
<what stands there after your change, or the whole page>
@@${nonce} why
<the reason, in at most twenty words>
@@${nonce} end`;

/** The work of a share as another agent reads it, each piece with the place it is about; cut where a program takes only so much. */
function piecesOf({ got }, room) {
  const all = [...got.changes.map((c) => [c.ref, `(${c.id}) ${c.proposed ? 'only proposed to the writer, not to be put in: ' : ''}in [${c.ref}], these words:\n${c.words || '(it has no words yet)'}\n\nbecome:\n${c.instead || '(nothing: they go)'}\n\nReason given: ${c.why || 'none'}${c.story ? `\nIn the story, then: ${c.story}` : ''}`]), ...got.pages.map((p) => ['', `(${p.id}) a new page, “${p.title}”:\n${p.text}`]), ...got.gone.map((g) => [g.ref, `(${g.id}) this note goes to the trash: [${g.ref}]`])];
  const each = Math.max(200, Math.floor(room / Math.max(1, all.length))); return all.map(([ref, s]) => ({ ref, text: s.length > each ? s.slice(0, each) + '\n(the rest is left out here)' : s }));
}
const laidOut = (part, room) => piecesOf(part, room).map((p) => p.text).join('\n\n---\n\n');
const others = (parts, part) => parts.filter((p) => p !== part).map((p) => `${name(p.by)}: ${p.what}`).join('\n\n');

const toDivide = (r, nonce) => ({ kind: 'divides', how: [
  `- You share this work: ${r.agents.map(name).join(', ')}. You divide it; nobody does any of it yet.${r.agents.length === 1 ? ' Each share goes to a fresh call of yours.' : ''}`,
  `- At most ${sharesFor(r.agents)} shares. A small request is one share, and more than one only when each has enough to do by itself.`,
  '- No share waits for another, and no two may change the same chapter or note. Together they do what was asked, and no more.',
  '- Look into the novel only as far as dividing it needs.'], form: shareForm(nonce, r.agents) });
const toWork = (parts, part, nonce, fence) => ({ kind: 'works', working: true, work: [{ text: part.what }, ...(parts.length > 1 ? [{ text: others(parts, part) }] : [])], how: parts.length > 1 ? ['- You do one share of this, and others do theirs at the same time. A share says which part of the request is yours: it adds nothing to the request. Leave the other shares to those who have them.'] : [], more: [fence('share', part.what), ...(parts.length > 1 ? [fence('others', others(parts, part))] : [])], form: formFor(nonce) });
const toQuestion = (part, nonce, fence, room) => ({ kind: 'questions', work: piecesOf(part, room), how: [
  `- ${part.by === part.asks ? 'This was done in another call' : `${name(part.by)} did this`}, and nothing of it is in the novel yet. You decide with what you find whether it can go in.`,
  '- Look for what is wrong with it: it contradicts a place in the novel or the notes; it does more, or something else, than was asked, and is not marked as only proposed; a person knows or does what they cannot; it breaks with the writer’s voice.',
  '- Go to the chapters before and after and read them. Do not go by what the reason given says.',
  '- A doubt counts only with exact words that show it. What you cannot show, leave out. A matter of taste is no doubt. Say nothing in its favour.'], more: [fence('work', laidOut(part, room))], form: doubtForm(nonce, (part.got.changes[0] || part.got.pages[0] || part.got.gone[0]).id), bare: doubtForm(nonce, 's1c1') });
const toAnswer = (part, nonce, fence, room) => { const all = part.doubts.map((d) => ({ ref: d.ref === d.of || d.ref === 'request' ? '' : d.ref, text: `(${d.of}) ${d.why}\nIt points to these words${d.ref === d.of ? ' of yours' : d.ref === 'request' ? ' of the request' : ` in [${d.ref}]`}: ${d.words}` })), said = all.map((d) => d.text).join('\n\n'); return { kind: 'answers', work: [...piecesOf(part, room), ...all], how: [
  `- You did this share, and ${part.by === part.asks ? 'another call of yours' : name(part.asks)} has questioned it. Look at each place it points to before you answer.`,
  '- Let go of what is wrong, or do it differently. Keep what is right and say why: the writer sees both sides. Do not give in to be agreeable, and do not hold on to be right.',
  '- Only the signs that were questioned are open. Nothing new is added now.'], more: [fence('yours', laidOut(part, room)), fence('doubts', said)], form: answerForm(nonce, part.doubts[0].of), bare: answerForm(nonce, 's1c1') }; };

// ---- what they answer ----
const agentIn = (said, agents) => agents.find((a) => a === normalizeAgentId(said)) || agents.find((a) => said.toLowerCase().includes(name(a).toLowerCase()) || said.toLowerCase().includes(a));
export function readShares(raw, nonce, agents) {
  const said = pieces(raw, nonce, ['share', 'end']).parts.filter((p) => p.kind === 'share' && p.text.trim()), most = sharesFor(agents), parts = []; let turn = 0;
  for (const s of said) { const what = tidy(s.text, 1200); if (parts.length === most) { parts.at(-1).what = tidy(parts.at(-1).what + ' ' + what, 2400); continue; } parts.push({ by: agentIn(s.name, agents) || agents[turn++ % agents.length], what }); }
  if (!parts.length) parts.push({ by: agents[0], what: 'All of it.' });
  return parts.map((p, i) => { const rest = agents.filter((a) => a !== p.by); return { id: `s${i + 1}`, ...p, asks: rest.length ? rest[i % rest.length] : p.by, state: 'todo' }; });      // whoever questions it is of another family where there is one
}
const all = (got) => [...got.changes, ...got.pages, ...got.gone];
/** Only doubts about something in this share, resting on words that do stand where it says. */
export function readDoubts(raw, nonce, part, textOf) {
  const out = []; let now = null; for (const { kind, name: said, text } of pieces(raw, nonce, ['doubt', 'from', 'words', 'why', 'end']).parts) { if (kind === 'doubt') { now = { of: said.replace(/^\(|\)$/g, '') }; out.push(now); } else if (now && kind === 'from') now.ref = said.replace(/^[[(<]|[\])>]$/g, ''); else if (now && kind === 'words') now.words = text.trim(); else if (now && kind === 'why') now.why = tidy(text, 300); }
  const even = (s) => flat(s).replace(/\s+/g, ' ').trim(), holds = (d) => { const it = all(part.got).find((e) => e.id === d.of); if (!it || !d.why || !d.words || d.words.length > 1500 || even(d.words).length < 6) return false; const there = d.ref === d.of ? it.instead ?? it.text ?? '' : textOf(d.ref || ''); return !!there && even(there).includes(even(d.words)); };
  const good = out.filter(holds).slice(0, MOST_DOUBTS); return { doubts: good, unshown: out.length - good.length };
}
/** What the one who did it says to the doubts, applied to its share. What it says nothing to stays disputed. */
export function settle(part, raw, nonce) {
  const said = new Map(); let now = null; for (const { kind, name: sign, text } of raw === null ? [] : pieces(raw, nonce, ['keep', 'drop', 'offer', 'anew', 'words', 'instead', 'why', 'end']).parts) {
    if (['keep', 'drop', 'offer', 'anew'].includes(kind)) { now = { how: kind, why: kind === 'keep' ? tidy(text, 300) : '' }; said.set(sign.replace(/^\(|\)$/g, ''), now); } else if (now?.how === 'anew') now[kind] = kind === 'why' ? tidy(text, 280) : text; }
  const dropped = []; for (const list of [part.got.changes, part.got.pages, part.got.gone]) for (const e of [...list]) {
    const doubts = part.doubts.filter((d) => d.of === e.id).map(({ ref, words, why }) => ({ by: part.asks, ...(ref !== e.id && { ref }), words, why })); if (!doubts.length) continue; e.doubts = doubts; const a = said.get(e.id);
    if (a?.how === 'drop') { list.splice(list.indexOf(e), 1); dropped.push({ ...e, by: part.by }); continue; }
    if (a?.how === 'offer' && list === part.got.changes) { e.proposed = true; continue; }
    if (a?.how === 'anew' && typeof a.instead === 'string' && (list === part.got.pages ? a.instead.trim() : list === part.got.changes)) { if (list === part.got.pages) e.text = a.instead.trim(); else { e.instead = a.instead; if (typeof a.words === 'string' && a.words.trim()) e.words = a.words; } if (a.why) e.why = a.why; e.anew = true; continue; }
    e.disputed = true; if (a?.why) e.answer = a.why;
  } return dropped;
}

// ---- how it goes ----
/**
 * t: { r, nonce, fence, textOf(ref): as it stands, began(ref, whole): as it stood when this began, with what is not for agents when whole, call(agent, (room) => stage), save(parts, dropped), signal }. -> the parts, each done or
 * failed. The calls of one program follow one another; different programs work at the same time.
 */
export async function together({ r, nonce, fence, textOf, began, call, save, signal }) {
  let parts = r.parts, dropped = r.dropped || []; if (!parts?.length) { parts = readShares(await call(r.agents[0], () => toDivide(r, nonce)), nonce, r.agents); await save(parts, dropped); }
  const turns = new Map(), inTurn = (agent, stage) => { const p = (turns.get(agent) || Promise.resolve()).then(() => call(agent, stage)); turns.set(agent, p.catch(() => {})); return p; }, stopped = () => { if (signal.aborted) throw new Error('Stopped.'); };
  await Promise.all(parts.map(async (part) => {
    if (part.state === 'failed') { part.state = 'todo'; delete part.problem; }
    if (part.state === 'todo') {
      try {
        const got = readAnswer(await inTurn(part.by, () => toWork(parts, part, nonce, fence)) || '', nonce); const sign = (l, s) => l.forEach((e, i) => { e.id = `${part.id}${s}${i + 1}`; }); sign(got.changes, 'c'); sign(got.pages, 'p'); sign(got.gone, 'g');
        part.got = got; part.say = got.say; if (!got.whole) part.problem = 'The answer broke off. What came whole is here.'; part.read = Object.fromEntries([...new Set(got.changes.map((c) => c.ref))].map((ref) => [ref, began(ref)]).filter(([, t]) => typeof t === 'string').map(([ref, t]) => [ref, markOf(t)])); for (const g of got.gone) { const t = began(g.ref, true); if (t) g.mark = markOf(t); } part.state = all(got).length ? 'worked' : 'done';
      } catch (e) { stopped(); part.state = 'failed'; part.problem = tidy(e?.message || '', 300) || 'No answer came.'; } await save(parts, dropped);
    }
    if (part.state === 'worked') {
      try { Object.assign(part, readDoubts(await inTurn(part.asks, (room) => toQuestion(part, nonce, fence, room)) || '', nonce, part, textOf)); part.state = part.doubts.length ? 'questioned' : 'done'; if (part.doubts.length) part.doubted = part.doubts.length; } catch (e) { stopped(); part.unasked = tidy(e?.message || '', 300) || 'No answer came.'; part.state = 'done'; } await save(parts, dropped);
    }
    if (part.state === 'questioned') { let raw = null; try { raw = await inTurn(part.by, (room) => toAnswer(part, nonce, fence, room)) || ''; } catch { stopped(); } dropped.push(...settle(part, raw, nonce)); part.state = 'done'; await save(parts, dropped); }
  }));
  if (parts.every((p) => p.state === 'failed')) throw new Error(parts[0].problem); return parts;
}
/** What is left of all shares, as one answer: each piece with who did it. `since`: its text is no longer the one that was read. */
export function gathered(parts, began) {
  const list = (key) => parts.flatMap((p) => (p.got?.[key] || []).map(({ id, mark, ...e }) => ({ ...e, by: p.by, ...(((key === 'changes' && p.read?.[e.ref] && p.read[e.ref] !== markOf(began(e.ref) ?? '')) || (mark && mark !== markOf(began(e.ref, true) ?? ''))) && { since: true }) })));
  return { changes: list('changes').filter((c, i, l) => l.findIndex((x) => x.ref === c.ref && x.words === c.words && x.instead === c.instead) === i), pages: list('pages'), gone: list('gone'), saw: list('saw'), say: '', whole: true };
}
