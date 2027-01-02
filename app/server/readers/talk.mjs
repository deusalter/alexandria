// What you say to a letter, and what you decide about a remark. You have the last word about what is meant; an editor is moved
// by reasons and by the words of the page, and by nothing else.
import { assertAgentAllowedOnArchive, normalizeAgentId } from '../agents/cli.mjs';
import { httpError } from '../http.mjs';
import { callFor, fitting, letterNow, newTurnId, ROOM, talkKey as keyOf, talks } from './letters.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { gather, standsNow, versionsOf, yoursIn } from './material.mjs';
import { answerPrompt } from './prompts.mjs';
import { answerFrom } from './reading.mjs';
import { restsOf, sameNumbers, together } from './rests.mjs';
import { addMeant, changeLetter, changeMeant, dropMeant, getLetter, getPoetics, MEANT } from './store.mjs';
import { registerArchiveHook } from '../runtime-hooks.mjs';
import path from 'node:path';

const MOST_SAID = 6000, MOST_TALK = 24;
const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

/** You say something to a letter, or to one remark in it. The answer comes in the background, into the letter. */
export async function sayTo(archiveDir, ms, id, body) {
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text) throw httpError(400, 'Say something.');
  if (text.length > MOST_SAID) throw httpError(413, `At most ${MOST_SAID} characters.`);
  const it = await getLetter(archiveDir, ms, id);
  if (it.state !== 'done' || !it.letter) throw httpError(409, 'The letter is not finished yet.');
  const remark = body.remark ? it.reading.remarks.find((r) => r.id === body.remark) : null;
  if (body.remark && !remark) throw httpError(404, 'That remark is not here.');
  const key = keyOf(archiveDir, ms, id);
  if (talks.has(key)) throw httpError(409, 'An answer is being written.');
  const agent = body.agent ? normalizeAgentId(body.agent) : it.agent;
  if (!agent) throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  await assertAgentAllowedOnArchive(archiveDir, agent);
  const mine = { id: newTurnId(), by: 'you', at: new Date().toISOString(), text, ...(remark && { remark: remark.id }) }, its = { id: newTurnId(), by: agent, at: mine.at, state: 'running', text: '', ...(remark && { remark: remark.id }) };
  const job = { controller: new AbortController(), done: null };
  if (talks.has(key)) throw httpError(409, 'An answer is being written.');
  talks.set(key, job);
  try { await changeLetter(archiveDir, ms, id, (x) => { x.talk = [...(x.talk || []), mine, its]; }); } catch (e) { talks.delete(key); throw e; }
  const put = (fields, more) => changeLetter(archiveDir, ms, id, (x) => { const t = x.talk.find((y) => y.id === its.id); if (t) Object.assign(t, { at: new Date().toISOString() }, fields); more?.(x); });
  job.done = (async () => {
    try { await answer(archiveDir, ms, id, { agent, model: agent === it.agent ? it.model : undefined, remark, said: text, turn: mine.id, before: (it.talk || []).map((t) => (t.state === 'running' ? { ...t, state: 'stopped' } : t)), signal: job.controller.signal, put }); }
    catch (e) { await put({ state: 'stopped', ...(!job.controller.signal.aborted && { problem: String(e?.message || 'It could not go on.').slice(0, 400) }) }).catch(() => {}); }
    finally { talks.delete(key); await changeLetter(archiveDir, ms, id, () => {}).catch(() => {}); }
  })();
  return letterNow(archiveDir, ms, id);
}

async function answer(archiveDir, ms, id, { agent, model, remark, said, turn, before, signal, put }) {
  const it = await getLetter(archiveDir, ms, id), material = await gather(archiveDir, ms, it.about), told = await material.told(id), { chapters } = material, rests = together(restsOf(ms, it), told.meantOf);
  if (!sameNumbers(material.manuscript, it)) throw httpError(409, 'The chapters have other numbers now. Have them read again.');
  const open = it.reading.remarks.filter((r) => r.state === 'open').map((r) => ({ quote: r.place.words, kind: r.kind, says: r.says }));
  const stranger = JSON.stringify({ ...it.account, moments: (it.moments || []).map((m) => ({ quote: m.place.words, state: m.state, says: m.says })) });
  // Closed words that you say yourself are yours to say, here and when the talk goes on. A question that was not answered does not go along again.
  const versions = versionsOf(it), own = [...await material.shutIn({ said, made: said, versions, only: true })];
  if (own.length) await put({}, (x) => { const t = x.talk.find((y) => y.id === turn); if (t) t.own = own; });
  const heard = before.filter((t, i) => t.text && t.state !== 'stopped' && !(t.by === 'you' && before[i + 1]?.state === 'stopped'));
  // The newest of what was said, and of long pages the places that are talked about.
  const talk = []; let left = ROOM[agent] / 3;
  for (const t of heard.slice(-MOST_TALK).reverse()) { if ((left -= t.text.length) < 0) break; talk.unshift(t); }
  const placeOf = (r) => { const c = chapters.find((x) => x.n === r.n), p = c && standsNow(c.raw, r.place); return p && material.paragraphs.find((x) => x.chapter === c.n && p.at >= x.from && p.at < x.to); };
  const paragraphs = fitting(material.paragraphs, ROOM[agent], [...(remark ? [remark] : []), ...it.reading.remarks.filter((r) => r.state === 'open')].map(placeOf));
  const prompt = answerPrompt({ name: NAMES[agent], paragraphs, letter: it.letter, remarks: open, about: remark && { quote: remark.place.words, kind: remark.kind, says: remark.says }, talk, said, title: material.title, poetics: told.poetics, stranger });
  const derived = [told.poetics, stranger, it.letter, ...[...open, ...(remark ? [{ quote: remark.place.words, says: remark.says }] : [])].map((r) => `${r.quote}\n${r.says}`), ...talk.map((t) => t.text)].filter(Boolean).join('\n\n');
  for (let i = 0; i < 2; i++) {
    const got = answerFrom(await callFor(archiveDir, ms, id, { agent, model, ask: said, signal, chapters: chapters.map((c) => ({ ...c, sent: paragraphs.filter((p) => p.chapter === c.n).map((p) => p.text).join('\n\n') })).filter((c) => c.sent), rests, derived, gave: told.gave.filter((t) => !t.n), versions, yours: yoursIn(it, talk), own: [...(it.own || []), ...own, ...talk.flatMap((t) => t.own || [])], shutIn: material.shutIn, prompt, purpose: 'letter', rules: true }), paragraphs);
    if (!got) continue;
    await put({ state: 'done', text: got.says, brought: got.brought, stand: got.stand, ...(got.meant && { meant: got.meant }) }, (x) => {
      x.rests = together(restsOf(ms, x), rests);
      // Only the editor takes back a remark of its own. It stays in the letter, struck, so that you see that it did.
      const r = remark && got.remark === 'withdrawn' && x.reading.remarks.find((y) => y.id === remark.id);
      if (r?.state === 'open') Object.assign(r, { state: 'withdrawn', set: new Date().toISOString() });
    });
    return;
  }
  throw new Error(`${NAMES[agent]} gave no answer that can be read. Try again.`);
}

export async function stopTalk(archiveDir, ms, id) { const job = talks.get(keyOf(archiveDir, ms, id)); if (job) { job.controller.abort(); await job.done; } return letterNow(archiveDir, ms, id); }

const STATES = ['open', MEANT, 'left', 'done'];
/**
 * What you decide about a remark: it is meant as it is, it is set aside, it is done, or open again. "Meant" is written down with
 * what the book is after, in your words if you give any, and goes along with every later reading.
 */
export async function settleRemark(archiveDir, ms, id, remarkId, body) {
  const state = body?.state;
  if (!STATES.includes(state)) throw httpError(400, 'state must be open, meant, left or done.');
  const it = await getLetter(archiveDir, ms, id), r = it.reading?.remarks.find((x) => x.id === remarkId);
  if (!r) throw httpError(404, 'That remark is not here.');
  // What is meant is kept with the number of its chapter. When the chapters have other numbers by now, nobody can say which it was.
  if (state === MEANT && !sameNumbers((await getDraft(archiveDir, ms)).manuscript, it)) throw httpError(409, 'The chapters have other numbers now. Have them read again.');
  const from = { letter: id, remark: remarkId }, old = (await getPoetics(archiveDir, ms)).find((e) => e.from?.letter === id && e.from?.remark === remarkId);
  const says = typeof body.says === 'string' && body.says.trim() ? body.says : '';
  if (old && state !== MEANT) await dropMeant(archiveDir, ms, old.id);
  if (old && state === MEANT && says) await changeMeant(archiveDir, ms, old.id, { says });
  if (!old && state === MEANT) await addMeant(archiveDir, ms, { says: says || 'This is meant as it stands.', n: r.n, place: r.place, from });
  await changeLetter(archiveDir, ms, id, (x) => { const y = x.reading.remarks.find((z) => z.id === remarkId); y.state = state; y.set = new Date().toISOString(); });
  return letterNow(archiveDir, ms, id);
}

registerArchiveHook('letter-talk', { close: async (archiveDir) => { const own = [...talks].filter(([k]) => k.startsWith(`${path.resolve(archiveDir)}\n`)); for (const [, j] of own) j.controller.abort(); await Promise.all(own.map(([, j]) => j.done)); } });
