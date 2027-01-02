// Having your pages read. You ask for it, for a chapter or for several; nothing here starts by itself and nothing changes a word
// of yours. A reading goes through up to five hands, each a call to the agent you chose, and each is kept as soon as it is there,
// so that a reading that was stopped goes on where it was:
//
//   cold       somebody who is told nothing reads the pages in order and says what happened on the way
//   reading    an editor who knows what the work is after says what the pages do, whether they do it, and what they could dare
//   doubting   every remark is attacked; what would also condemn good prose of another kind goes
//   writing    what is left becomes a letter
//   checking   each sentence of the letter is held against the pages once more
//
// A cold reading alone ends after the first. What the prompts say, and why, stands in prompts.mjs.
import crypto from 'node:crypto';
import path from 'node:path';
import { assertAgentAllowedOnArchive, normalizeAgentId, streamAgentReply } from '../agents/cli.mjs';
import { sanitizeModelId } from '../agents/models.mjs';
import { projectRules } from '../agents/project-rules.mjs';
import { httpError } from '../http.mjs';
import { storeVersionText } from '../manuscripts/versions.mjs';
import { previewOutbound, recordOutbound } from '../memory/privacy.mjs';
import { registerArchiveHook } from '../runtime-hooks.mjs';
import { bookAllowance } from '../memory/book-left-out.mjs';
import { closedNow } from '../team/last-look.mjs';
import { settingsPending, SETTINGS_ARRIVING_MESSAGE } from '../sync/archive-meta.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { formatChapterKey } from '../manuscripts/paths.mjs';
import { gather, placeIn, standsNow, versionsOf, yoursIn } from './material.mjs';
import { inWords, measure } from './measure.mjs';
import { checkPrompt, doubterPrompt, editorPrompt, letterPrompt, strangerPrompt, trialPrompt } from './prompts.mjs';
import { accountFrom, corrected, notInPages, readingFrom, settled, sides, trials, tried } from './reading.mjs';
import { lookAgain, numbersOf, ofChapter, ofMark, ofNote, restsOf, sameNumbers, together as allOf } from './rests.mjs';
import { changeLetter, getLetter, listLetters, newLetter } from './store.mjs';
import { touchstonesFor } from './touchstones.mjs';

const MOST_ASKED = 2000, PATIENCE = 15 * 60_000, AT_ONCE = 2;
// The pages of one call, in signs. Antigravity may take its prompt on the command line, which ends at 32,767.
export const ROOM = { claude: 90_000, codex: 90_000, antigravity: 14_000 }, MOST_CALLS = 40;
const now = () => new Date().toISOString(), count = (t) => (t.match(/[\p{L}\p{N}]+/gu) || []).length, sum = (l) => l.reduce((a, b) => a + b, 0);
const SHUT = 'Something that was read for this is no longer open to agents.', shut = () => Object.assign(httpError(409, SHUT), { shut: true });

// ---------- who is at work ----------

const works = new Map();
const theirs = (archiveDir) => { const key = path.resolve(archiveDir); if (!works.has(key)) works.set(key, { closing: false, coming: 0, beginning: new Set(), at: new Map() }); return works.get(key); };
const at = (archiveDir, ms, id) => theirs(archiveDir).at.get(`${ms}/${id}`);
export const isReading = (archiveDir, ms, id) => Boolean(at(archiveDir, ms, id)) || theirs(archiveDir).beginning.has(`${ms}/${id}`);
/** The answers that are being written: archive and letter -> { controller, done }. They are talk.mjs's. */
export const talks = new Map(), talkKey = (archiveDir, ms, id) => `${path.resolve(archiveDir)}\n${ms}/${id}`;
export const isTalking = (archiveDir, ms, id) => talks.has(talkKey(archiveDir, ms, id));
/** A letter as it is shown: what was at work when the app closed stands as stopped. */
const shown = (archiveDir, ms, it) => ({
  ...it, ...(it.state === 'running' && !isReading(archiveDir, ms, it.id) && { state: 'stopped' }),
  ...(it.talk && { talk: it.talk.map((t) => (t.state === 'running' && !isTalking(archiveDir, ms, it.id) ? { ...t, state: 'stopped' } : t)) }),
});

// ---------- dividing the pages ----------

const signs = (l) => sum(l.map((p) => p.text.length + 8));
/** Runs of paragraphs that go along in one call, whole chapters together where they fit. */
export function stretches(paragraphs, room) {
  const out = [];
  let run = [];
  const end = () => { if (run.length) out.push(run); run = []; };
  for (const [, its] of Map.groupBy(paragraphs, (p) => p.chapter)) {
    if (run.length && signs(run) + signs(its) > room) end();
    for (const p of its) { if (run.length && signs(run) + p.text.length > room) end(); run.push(p); }
  }
  end();
  return out;
}
/** As many paragraphs as there is room for, in their order: those named first, then what stands around them. */
export function fitting(paragraphs, room, first) {
  if (signs(paragraphs) <= room) return paragraphs;
  const out = new Set(), named = first.filter(Boolean); let left = room;
  const take = (p) => { if (p && !out.has(p) && p.text.length + 8 <= left) { out.add(p); left -= p.text.length + 8; } };
  named.forEach(take);
  for (let d = 1; d <= 3; d++) for (const p of named) { const i = paragraphs.indexOf(p); take(paragraphs[i - d]); take(paragraphs[i + d]); }
  return out.size ? paragraphs.filter((p) => out.has(p)) : stretches(paragraphs, room)[0];
}
/** The same for somebody who reads for the first time and stops now and then to say what happened: two pieces at least. */
export function sittings(paragraphs, room) {
  const words = sum(paragraphs.map((p) => count(p.text)));
  if (paragraphs.length < 3 || words <= 400) return [paragraphs];
  const most = Math.min(room, Math.max(3000, Math.ceil(signs(paragraphs) / Math.min(4, Math.max(2, Math.ceil(words / 2200)))) + 200));
  return stretches(paragraphs, most);
}
const lettersWords = (paragraphs) => Math.round(Math.min(900, 280 + sum(paragraphs.map((p) => count(p.text))) / 5));

/** What a reading would take. Nobody is called. */
export async function planLetter(archiveDir, ms, body) {
  const { agent, about, cold } = ask(body), { paragraphs, chapters } = await gather(archiveDir, ms, about), room = ROOM[agent];
  const first = sittings(paragraphs, room).length, calls = cold ? first : first + 3 * stretches(paragraphs, room).length + 2; // at most: nothing is tried where nothing would be taken out
  return { calls, words: sum(paragraphs.map((p) => count(p.text))), chapters: chapters.map((c) => c.n), tooLong: calls > MOST_CALLS };
}

// ---------- asking ----------

function ask(body) {
  const agent = normalizeAgentId(body?.agent);
  if (!agent) throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  const list = body?.about?.chapters;
  if (!Array.isArray(list) || !list.length || !list.every((n) => Number.isInteger(n) && n > 0)) throw httpError(400, 'about.chapters must be a list of chapter numbers.');
  const said = typeof body.ask === 'string' ? body.ask.trim() : '';
  if (said.length > MOST_ASKED) throw httpError(413, `At most ${MOST_ASKED} characters.`);
  const named = typeof body.model === 'string' && body.model.trim() ? sanitizeModelId(body.model.trim()) : null;
  if (body.model && !named) throw httpError(400, 'That model name is not valid.');
  return { agent, about: { chapters: [...new Set(list)].sort((a, b) => a - b) }, ask: said, cold: body.cold === true, ...(named && { model: named }) };
}

export async function askForLetter(archiveDir, ms, body) {
  const wanted = ask(body);
  if (await settingsPending(archiveDir).catch(() => true)) throw httpError(403, SETTINGS_ARRIVING_MESSAGE);
  await assertAgentAllowedOnArchive(archiveDir, wanted.agent);
  const plan = await planLetter(archiveDir, ms, body);
  if (plan.tooLong) throw httpError(413, 'That is too much for one letter. Choose fewer chapters.');
  const { model, ...rest } = wanted, { manuscript } = await getDraft(archiveDir, ms), own = await ownWords(archiveDir, ms, wanted.ask);
  const it = await coming(archiveDir, () => newLetter(archiveDir, ms, { ...rest, ...(model && { model }), ...(own.length && { own }), ...numbersOf(manuscript), calls: plan.calls, state: 'running', step: 'cold', made: 0, talk: [] }));
  begin(archiveDir, ms, it.id);
  return getLetter(archiveDir, ms, it.id);
}

/** Closed words that you say yourself, knowing that they are closed, are yours to say: they do not stop the work that answers you. */
export const ownWords = async (archiveDir, ms, said) => (said ? [...(await closedNow(archiveDir, ms, [], await bookAllowance(archiveDir, ms)))(said)] : []);

function free(archiveDir) {
  const room = theirs(archiveDir);
  if (room.closing) throw httpError(503, 'Alexandria is closing.');
  if (room.at.size + room.coming >= AT_ONCE) throw httpError(409, 'Your pages are being read already. Wait until that is done.');
  return room;
}
/** A place among those at work is taken before anything is written down, and given up again when that fails. */
async function coming(archiveDir, fn) { const room = free(archiveDir); room.coming++; try { return await fn(); } finally { room.coming--; } }
function begin(archiveDir, ms, id) {
  const room = free(archiveDir), it = { controller: new AbortController(), done: null };
  room.at.set(`${ms}/${id}`, it);
  it.done = (async () => {
    try { await run(archiveDir, ms, id, it.controller.signal); } catch (e) {
      await changeLetter(archiveDir, ms, id, (x) => { x.state = 'stopped'; delete x.problem; if (e?.shut) x.shut = true; if (!it.controller.signal.aborted) x.problem = String(e?.message || 'It could not go on.').replace(/\s+/g, ' ').slice(0, 400); }).catch(() => {});
    } finally { room.at.delete(`${ms}/${id}`); await changeLetter(archiveDir, ms, id, () => {}).catch(() => {}); }
  })();
}

export async function stopLetter(archiveDir, ms, id) {
  const it = at(archiveDir, ms, id);
  if (it) { it.controller.abort(); let timer; await Promise.race([it.done, new Promise((ok) => { timer = setTimeout(ok, 5000); })]); clearTimeout(timer); }
  return letterNow(archiveDir, ms, id);
}
export async function goOnWithLetter(archiveDir, ms, id) {
  const it = shown(archiveDir, ms, await getLetter(archiveDir, ms, id));
  if (it.state !== 'stopped') throw httpError(409, 'There is nothing to go on with.');
  await assertAgentAllowedOnArchive(archiveDir, it.agent);
  const { beginning } = theirs(archiveDir), key = `${ms}/${id}`;
  if (isReading(archiveDir, ms, id)) throw httpError(409, 'There is nothing to go on with.'); // asked for twice
  beginning.add(key);
  try {
    await coming(archiveDir, () => changeLetter(archiveDir, ms, id, (x) => { x.state = 'running'; delete x.problem; }));
    begin(archiveDir, ms, id);
  } finally { beginning.delete(key); }
  return getLetter(archiveDir, ms, id);
}

// ---------- one call ----------

/**
 * The one place where a prompt leaves. chapters: those whose words are in it; rests: everything else that went into it or into
 * what was made earlier, all looked at again by the rules of this moment; derived: what was made earlier, of these pages and of
 * versions and of what you said (yours), in which no words may stand that have been closed since. The pages are looked at in the same way, for you may have
 * gone on writing in them (shutIn in material.mjs). own: see ownWords.
 * gave: what the agent is told that no list names by its words, [{ n, raw }]. That and the rules are kept word for word before it hears
 * of them, for what it writes can give away what it was given, and the plan, the rule or the chapter may read differently by then.
 * A passage of a book is not among it: the passage stands in the book, and rests names it.
 */
export async function callFor(archiveDir, ms, id, { agent, model, ask: said = '', signal, chapters, rests = [], items = [], derived = '', gave = [], versions = [], yours = [], own = [], shutIn, prompt, purpose = 'letter', rules = false }) {
  if (signal?.aborted) throw new Error('Stopped.');
  if (!await lookAgain(archiveDir, ms)([...chapters.map((c) => ofChapter(ms, c.n)), ...rests])) throw shut();
  const sent = [...chapters.map((c) => ({ ref: c.ref, manuscriptId: ms, kind: 'chapter', title: c.title || `Chapter ${c.n}`, text: c.sent })), ...items];
  const seen = await previewOutbound(archiveDir, { agent, prompt: said, place: 'studio', contextItems: sent });
  if (seen.excluded?.length || !seen.allowed) { const why = seen.excluded?.[0]?.reason || seen.blockedReason; throw why ? httpError(403, why) : shut(); }
  await assertAgentAllowedOnArchive(archiveDir, agent);
  // What you chose as rules for work on this book also holds for whoever edits it. A stranger has none.
  const its = rules ? await projectRules(archiveDir, agent, { ref: ms }, prompt, said).catch(() => null) : null;
  const told = [...gave, ...(its?.text ? [{ n: 0, raw: its.text }] : [])].filter((t) => t.raw), heard = await Promise.all(told.map(async (t) => ({ n: t.n, textFile: (await storeVersionText(archiveDir, ms, t.n, t.raw)).textFile }))), held = (its?.items || []).map((i) => ofNote(i.ref));
  if (heard.length) await changeLetter(archiveDir, ms, id, (x) => { x.heard = versionsOf({ heard: [...(x.heard || []), ...heard] }); if (held.length) x.rests = allOf(restsOf(ms, x), held); });
  // The last look: everything that goes along is gathered by now.
  if ([...await shutIn({ said, made: derived, versions: [...versions, ...heard], yours, also: its?.text ? [its.text] : [] })].some((k) => !own.includes(k)) || !await lookAgain(archiveDir, ms)(held)) throw shut();
  const out = await recordOutbound(archiveDir, { agent, purpose, place: 'studio', threadId: `${ms}/${id}`, items: [...(its?.items || []), ...sent, ...(derived ? [{ ref: `${id}:work`, kind: 'work', manuscriptId: ms, title: 'What was said about these pages', text: derived }] : [])], promptChars: prompt.length });
  const got = await streamAgentReply({ agent, ...(model && { model }), prompt, ...(its?.text && { rules: its }), typed: said, archiveDir, outboundId: out.id, signal, useMcp: false, leftOutWorkId: ms, timeoutMs: PATIENCE, onDelta: () => {} });
  if (signal?.aborted) throw new Error('Stopped.');
  return typeof got === 'string' ? got : got?.text || '';
}

/** Asked again once when what came back cannot be read. */
async function readable(call, read, name) {
  for (let i = 0; i < 2; i++) { const got = read(await call()); if (got) return got; }
  throw new Error(`${name} gave no answer that can be read. Try again.`);
}

// ---------- the way through ----------

async function run(archiveDir, ms, id, signal) {
  let it = await getLetter(archiveDir, ms, id);
  const { agent, model } = it, name = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }[agent], room = ROOM[agent];
  const material = await gather(archiveDir, ms, it.about), { paragraphs, chapters } = material;
  // Written on since it was stopped, or something closed that it rests on: then the pages are read from the beginning, and nothing
  // that was made of them is used again.
  const revs = Object.fromEntries(chapters.map((c) => [c.n, c.rev]));
  if (it.ask && [...await material.shutIn({ said: it.ask, made: it.ask, versions: versionsOf(it), only: true })].some((k) => !it.own?.includes(k))) throw httpError(409, SHUT);
  if (!it.read || it.shut || chapters.some((c) => it.read[c.n]?.rev !== c.rev) || !sameNumbers(material.manuscript, it) || !await lookAgain(archiveDir, ms)(restsOf(ms, it))) {
    const read = {};
    for (const c of chapters) read[c.n] = { ...(await storeVersionText(archiveDir, ms, c.n, c.raw)), rev: revs[c.n], words: sum(paragraphs.filter((p) => p.chapter === c.n).map((p) => count(p.text))) };
    it = await changeLetter(archiveDir, ms, id, (x) => { delete x.numbering; delete x.shut; delete x.heard; Object.assign(x, { read, step: 'cold', made: 0, ...numbersOf(material.manuscript), rests: chapters.map((c) => ofChapter(ms, c.n)) }); delete x.took; });
  }
  let took = it.took || {}, told = null;
  const keep = async (step, fn) => { it = await changeLetter(archiveDir, ms, id, (x) => { x.step = step; x.took ||= {}; fn?.(x); }); took = it.took; };
  const call = async (part, prompt, more = {}) => {
    const inIt = new Set(part.map((p) => p.chapter)), its = chapters.filter((c) => inIt.has(c.n)).map((c) => ({ ...c, sent: part.filter((p) => p.chapter === c.n).map((p) => p.text).join('\n\n') }));
    const text = await callFor(archiveDir, ms, id, { agent, model, signal, chapters: its, gave: told?.gave, versions: it.heard, yours: yoursIn(it), shutIn: material.shutIn, own: it.own, prompt, rests: restsOf(ms, it), ...more });
    it = await changeLetter(archiveDir, ms, id, (x) => { x.made = (x.made || 0) + 1; });
    return text;
  };

  // The stranger, a sitting at a time. Of a long work it has the last sitting before it again, and of the rest what it noted.
  const cold = sittings(paragraphs, room), account = [...(took.account || [])];
  for (let i = account.length; i < cold.length; i++) {
    const before = i && signs(cold.slice(0, i + 1).flat()) <= room ? cold.slice(0, i).flat() : i && signs([...cold[i - 1], ...cold[i]]) <= room ? cold[i - 1] : [];
    const got = await readable(() => call([...before, ...cold[i]], strangerPrompt({ before, now: cold[i], said: account, last: i === cold.length - 1 }), { derived: account.length ? JSON.stringify(account) : '' }), (t) => accountFrom(t, paragraphs), name);
    account.push(got);
    await keep('cold', (x) => { x.took.account = account; x.took.moments = momentsOf(account); });
  }
  const stranger = account.map((a) => JSON.stringify(a)).join('\n');
  const moments = momentsOf(account);
  if (it.cold) return finish({ moments, account: summary(account) });

  // What the editor is told besides is looked up when the stranger is done, and written down before anybody hears of it.
  told = await material.told(id);
  const stones = await touchstonesFor(archiveDir, ms, paragraphs.map((p) => p.text).join('\n\n')), marks = stones.loved.map((s) => ({ ref: s.ref, workId: s.workId, textId: s.textId, kind: 'mark', title: s.from, text: s.text }));
  await keep('reading', (x) => { const heard = versionsOf({ heard: [...(x.heard || []), ...told.heard] }); if (heard.length) x.heard = heard; x.rests = allOf(restsOf(ms, x), told.rests, [...stones.loved, ...stones.others].filter((s) => s.ref).map(ofMark)); });
  const parts = stretches(paragraphs, room), readings = [...(took.readings || [])];
  const settledOnes = [...(took.settled || [])], spoken = [told.poetics, told.around, told.earlier, told.since].filter(Boolean).join('\n\n');
  for (let i = settledOnes.length; i < parts.length; i++) {
    const part = parts[i], facts = inWords(measure(part)), its = account.map((a) => JSON.stringify(a)).join('\n');
    if (!readings[i]) {
      if (i) await keep('reading');
      readings[i] = await readable(() => call(part, editorPrompt({ name, paragraphs: part, title: material.title, poetics: told.poetics, around: told.around, earlier: told.earlier, since: told.since, touchstones: stones.loved, stranger: its, facts, ask: it.ask }), { ask: it.ask, items: marks, derived: [spoken, its].filter(Boolean).join('\n\n'), rules: true }), (t) => readingFrom(t, part), name);
      await keep('doubting', (x) => { x.took.readings = readings; });
    }
    let one = took.doubted?.at === i ? took.doubted.one : null;
    if (!one) {
      const against = await call(part, doubterPrompt({ paragraphs: part, reading: readings[i], touchstones: stones.others, poetics: told.poetics, stranger: its, facts }), { items: marks, derived: [told.poetics, its, JSON.stringify(readings[i])].filter(Boolean).join('\n\n') });
      one = settled(readings[i], against, part);
      await keep('doubting', (x) => { x.took.doubted = { at: i, one }; });
    }
    // Every cut is tried before it is asked for: somebody who is not told which came first reads the place with the words and without them.
    const { pages: signed, places } = trials(one, part);
    if (places.length) one = tried(one, await call(part, trialPrompt({ pages: signed, places: sides(places) })), places);
    settledOnes.push(one);
    await keep('doubting', (x) => { x.took.settled = settledOnes; delete x.took.doubted; });
  }
  const reading = together(settledOnes);

  // The letter has all pages before it when they fit, and otherwise the paragraphs that something was said of.
  const named = new Set([...reading.remarks, ...reading.seen].map((r) => r.p)), some = paragraphs.filter((p) => named.has(p.n)), pages = fitting(paragraphs, room, some), notes = { ...reading, dropped: undefined, remarks: reading.remarks.map((r) => (r.take ? { ...r, take: { from: r.take.first, to: r.take.last } } : r)) };
  const derived = [told.poetics, stranger, JSON.stringify(notes)].filter(Boolean).join('\n\n');
  let letter = took.letter;
  if (!letter) {
    await keep('writing');
    letter = await readable(() => call(pages, letterPrompt({ name, paragraphs: pages, reading: notes, title: material.title, words: lettersWords(paragraphs), poetics: told.poetics, earlier: told.earlier, since: told.since, stranger, ask: it.ask }), { ask: it.ask, derived: [told.earlier, told.since, derived].filter(Boolean).join('\n\n'), rules: true }), (t) => (count(t) > 40 ? t.trim() : null), name);
    await keep('checking', (x) => { x.took.letter = letter; });
  }
  const last = corrected(letter, await call(pages, checkPrompt({ paragraphs: pages, letter, poetics: told.poetics }), { derived: [told.poetics, letter].filter(Boolean).join('\n\n') }), pages, (await listLetters(archiveDir, ms)).map((l) => l.letter || '').join('\n'));
  const remarks = reading.remarks.map((r, i) => ({ id: `r${i + 1}`, kind: r.kind, says: r.says, ...(r.against && { against: r.against }), rests: r.rests, state: 'open', ...placed(r) }));
  return finish({
    letter: last.letter, moments, account: summary(account), loose: notInPages(last.letter, paragraphs, [told.poetics, told.earlier, told.since, ...stones.loved.map((s) => s.text)].filter(Boolean).join('\n')),
    reading: { bet: reading.bet, laws: reading.laws.map((l) => ({ law: l.law, ...(l.place && placed(l.place)) })), standing: reading.standing, chief: reading.chief, possibility: reading.possibility, kin: reading.kin, question: reading.question, remarks, dropped: reading.dropped.map((d) => ({ kind: d.kind, says: d.says, why: d.why, quote: d.quote })) },
  });

  function momentsOf(list) { return list.flatMap((a) => a.moments).map((m, i) => ({ id: `c${i + 1}`, state: m.state, says: m.says, ...placed(m) })); }
  function placed(r) { const p = paragraphs.find((x) => x.n === r.p), c = chapters.find((x) => x.n === p.chapter); return { n: c.n, place: placeIn(c.raw, p, p.text.slice(r.from, r.to)) }; }
  async function finish(what) { await changeLetter(archiveDir, ms, id, (x) => { Object.assign(x, what, { state: 'done', ended: now(), seen: false }); delete x.took; delete x.step; delete x.problem; }); }
}

const summary = (account) => { const last = account.at(-1); return { going_on: last.going_on, who: last.who, ...(last.stays && { stays: last.stays }), ...(last.about && { about: last.about }) }; };
/** The readings of several stretches as one. What they say of the whole stands one after the other; the remarks keep their places. */
function together(list) {
  if (list.length === 1) return list[0];
  const all = (key) => list.map((r) => r[key]).filter(Boolean).join(' ');
  return { seen: list.flatMap((r) => r.seen), bet: all('bet'), standing: all('standing'), chief: all('chief'), question: list.map((r) => r.question).filter(Boolean).at(-1) || '', laws: list.flatMap((r) => r.laws).slice(0, 8), remarks: list.flatMap((r) => r.remarks), dropped: list.flatMap((r) => r.dropped), possibility: list.map((r) => r.possibility).filter(Boolean).at(-1) || null, kin: list.map((r) => r.kin).filter(Boolean)[0] || null };
}

// ---------- as it is shown ----------

/** One letter, its places looked up in the chapters as they are today. */
export async function letterNow(archiveDir, ms, id) {
  const it = shown(archiveDir, ms, await getLetter(archiveDir, ms, id)), draft = await getDraft(archiveDir, ms), { took, own: _, heard: __, shut: ___, ...out } = it;
  if (out.talk) out.talk = out.talk.map(({ own: _, ...t }) => t);
  if (took?.moments && !out.moments) out.moments = took.moments; // while the others are still at it, what the stranger said can be read
  const text = (n) => draft.texts[formatChapterKey(n)]?.text, on = (x) => { const place = text(x.n) === undefined ? null : standsNow(text(x.n), x.place); return { ...x, place: place || x.place, there: Boolean(place) }; };
  return { ...out, ...(out.moments && { moments: out.moments.map(on) }), ...(out.reading && { reading: { ...out.reading, remarks: out.reading.remarks.map(on) } }), changed: Object.entries(out.read || {}).some(([n, r]) => draft.texts[formatChapterKey(Number(n))]?.rev !== r.rev) };
}
/** All letters in short: enough for a list, for the page the Studio opens on and for the marks beside the sentences. */
export async function lettersNow(archiveDir, ms) {
  const draft = await getDraft(archiveDir, ms), texts = new Map(draft.manuscript.chapters.map((c) => [c.n, draft.texts[formatChapterKey(c.n)]?.text]));
  return (await listLetters(archiveDir, ms)).map((l) => shown(archiveDir, ms, l)).map((l) => ({
    id: l.id, date: l.date, at: l.at, ended: l.ended || null, agent: l.agent, ...(l.model && { model: l.model }), about: l.about, cold: l.cold === true, state: l.state, step: l.step || null, made: l.made || 0, calls: l.calls || 0, problem: l.problem || null, seen: l.seen !== false, ask: l.ask || '',
    begins: l.letter ? l.letter.split(/\n\n+/).slice(0, 2).join('\n\n') : l.account?.stays || '',
    remarks: (l.reading?.remarks || []).filter((r) => r.state === 'open' && texts.get(r.n) !== undefined).map((r) => { const p = standsNow(texts.get(r.n), r.place); return p && { id: r.id, n: r.n, at: p.at, kind: r.kind }; }).filter(Boolean),
  }));
}
export const seenLetter = async (archiveDir, ms, id) => { const l = await getLetter(archiveDir, ms, id); if (l.seen === false) await changeLetter(archiveDir, ms, id, (x) => { x.seen = true; }); return letterNow(archiveDir, ms, id); };

/** When the app closes, the agents' processes end. What was done is kept, and the rest can go on later. */
async function closeLetters(archiveDir) { const room = theirs(archiveDir); room.closing = true; for (const it of room.at.values()) it.controller.abort(); await Promise.all([...room.at.values()].map((it) => it.done)); }
registerArchiveHook('letters', { close: closeLetters, forget: (archiveDir) => { works.delete(path.resolve(archiveDir)); } });
export const newTurnId = () => `t-${crypto.randomBytes(4).toString('hex')}`;
