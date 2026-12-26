// Two passages of a draft that cannot both be true: found by an agent you ask about one name, kept beside the chapters and
// never in them, only where both stand exactly, and put away for good when you say that it is meant.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents.mjs';
import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { pairOf, placesOf } from '../server/people/disagree.mjs';
import { anchor as heldAt, stands } from '../ui/desk/passage.js';

const MS = 'ms-the-salt-road', root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-disagree-')), servers = []; let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + ': ' + String(e.message).replace(/\s+/g, ' ').slice(0, 600)); } };
const ONE = 'Mara came down to the quay. She shook the salt from her grey hair.\n\nNobody else was there. The boats were in.\n\n“Mara,” said Tom, “you are late.” <!-- Mara is guilty, but nobody must know -->', TWO = 'The inn was full. Tom looked for Mara.\n\nMara stood by the fire. Her hair was black as the grate behind it. She was twenty that winter.', THREE = 'It was told of Mara that she had never been young. Tom had seen her at eleven, with a wheel.';
async function open(...texts) {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS); await ensureArchiveLayout(dir); fs.mkdirSync(at, { recursive: true }); const chapters = texts.map((text, i) => { const file = `0${i + 1}-c${i + 1}.md`; fs.writeFileSync(path.join(at, file), text); return { id: `${MS}/0${i + 1}`, n: i + 1, title: 'C' + (i + 1), file }; });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Road', kind: 'novel', chapters })); const srv = await startServer({ archiveDir: dir, port: 0 }), { port } = srv.server?.address?.() || srv.address?.() || srv; servers.push(srv);
  const headers = { 'content-type': 'application/json', ...(srv.token ? { authorization: 'Bearer ' + srv.token } : {}) }, url = `http://127.0.0.1:${port}/api/manuscripts/${MS}/disagreements`, words = () => texts.map((_, i) => fs.readFileSync(path.join(at, `0${i + 1}-c${i + 1}.md`), 'utf8'));
  const ask = async (body) => { const r = await fetch(url + '/ask', { method: 'POST', headers, body: JSON.stringify({ agent: 'claude', name: 'Mara', ...body }) }), t = await r.text(); if (!r.headers.get('content-type').includes('event-stream')) return { status: r.status, ...JSON.parse(t) }; return { status: r.status, events: t.split('\n\n').filter(Boolean).map((b) => { const [, e, d] = /^event: (.*)\ndata: (.*)$/.exec(b); return { e, ...JSON.parse(d) }; }) }; };
  return { dir, at, words, ask, kept: () => JSON.parse(fs.readFileSync(path.join(at, 'disagreements.json'), 'utf8')), list: async () => (await (await fetch(url, { headers })).json()).disagreements, settle: async (states) => { const r = await fetch(url, { method: 'PATCH', headers, body: JSON.stringify({ states }) }); return { status: r.status, ...(await r.json()) }; } };
}
// An agent that looks its places up in what it was sent, as a real one does.
const at = (prompt, words) => Number((prompt.split('\n').find((l) => /^\[\d+\]/.test(l) && l.includes(words)) || '').match(/^\[(\d+)\]/)?.[1]), pair = (q, a, b, about = 'her hair') => JSON.stringify({ first: { at: at(q, a), words: a }, second: { at: at(q, b), words: b }, about }), says = (fn) => setConversationRunner(async ({ prompt }) => fn(prompt));

await check('what is read is the paragraph a name stands in, or when there are too many its sentence and the next, and no note to self', () => {
  const off = (t) => [...t.matchAll(/Mara/g)].map((m) => m.index), read = (t, wide) => placesOf(t, off(t), wide).map(([a, b]) => t.slice(a, b).trim());
  equal(read(TWO), ['The inn was full. Tom looked for Mara.', 'Mara stood by the fire. Her hair was black as the grate behind it. She was twenty that winter.'], 'paragraphs'); equal(read(TWO, false), ['Tom looked for Mara.', 'Mara stood by the fire. Her hair was black as the grate behind it.'], 'sentences'); equal(placesOf('<!-- Mara did it -->\n\nNobody.', [5]), [], 'a note to self');
  const long = 'Mara ' + 'and the sea '.repeat(400) + 'went.', [[a, b]] = placesOf(long, [0]); ok(a === 0 && b <= 900, 'a sentence without an end is cut: ' + b);
});
await check('two places are kept with their exact words, the earlier first, and the chapters stay as they are', async () => {
  const a = await open(ONE, TWO, THREE); let asked = ''; says((q) => { asked = q; return pair(q, 'black as the grate', 'grey hair') + '\n' + pair(q, 'twenty that winter', 'never been young', 'her age'); }); const { events } = await a.ask({});
  equal(events.map((x) => x.e), ['started', 'found', 'found', 'done'], 'what is said'); equal([events[0].calls, events.at(-1).added, events.at(-1).dropped], [1, 2, 0], 'counts'); const [d] = await a.list(); equal([d.id, d.agent, d.name, d.about, d.state, d.first.chapter, d.first.words, d.second.chapter, d.second.words], ['d-0001', 'claude', 'Mara', 'her hair', 'open', 1, 'grey hair', 2, 'black as the grate'], 'kept'); equal(d.second.before.slice(-9), 'hair was ', 'and found again by what stands beside it'); equal(a.words(), [ONE, TWO, THREE], 'yours');
  ok(!asked.includes('guilty') && !asked.includes('Nobody else was there') && asked.includes('## 2. C2') && asked.includes('she had never been young'), 'what was sent: ' + asked); const out = fs.readFileSync(path.join(a.dir, 'privacy', 'outbound.jsonl'), 'utf8'); ok(out.includes('"purpose":"disagreements"') && out.includes('grey hair') && !out.includes('guilty'), 'and it is on record');
});
await check('words that are not there, twice there, or the same place twice are not kept', async () => {
  const a = await open(ONE, TWO); says((q) => [pair(q, 'grey hair', 'grey hair'), JSON.stringify({ first: { at: 1, words: 'green hair' }, second: { at: 2, words: 'late' } }), JSON.stringify({ first: { at: 99, words: 'grey' }, second: { at: 1, words: 'salt' } }), '{"first":null}', '{"none":true}'].join('\n')); const { events } = await a.ask({}); equal([events.at(-1).added, events.at(-1).dropped, await a.list()], [0, 4, []], 'none'); ok(!fs.existsSync(path.join(a.at, 'disagreements.json')), 'and no file');
  const text = 'He is old. He is old.', places = [{ i: 1, n: 1, text, open: text, from: 0, to: text.length }, { i: 2, n: 2, text: 'He is “young”.', open: 'He is “young”.', from: 0, to: 14 }]; equal([pairOf({ first: { at: 1, words: 'old' }, second: { at: 2, words: '"young"' } }, places), pairOf({ first: { at: 2, words: '"young".' }, second: { at: 1, words: 'He is old. He' } }, places)?.first.words], [null, 'He is old. He'], 'twice, and once');
});
await check('a note to self or a footnote stays here however long it is, and wherever a place is cut', async () => {
  const boats = 'The boats lay on their sides in the mud for the whole of that grey morning. ', a = await open(`Mara came down to the quay. ${boats.repeat(8)}<!-- Check the tide. SECRET one. Then more. --> ${boats.repeat(6)}Mara slept.\n\nMara went home.\n\n<!-- plan for later:\n\nSECRET two. --> Mara woke early.\n\n[^1]: Mara was SECRET three.\n\n    Mara was SECRET four.\n\nMara left. <!-- Mara SECRET five,\n\nnever closed. Mara SECRET six.`, TWO), sent = [];
  says((q) => { sent.push(q); return '{"none":true}'; }); await a.ask({}); ok(sent[0].includes('Mara woke early.') && sent[0].includes('Mara left.') && sent[0].includes('Mara slept.'), 'your words go: ' + sent[0]); equal(sent.join().match(/SECRET \w+|plan for|Check the/g), null, 'the notes do not'); ok(!fs.readFileSync(path.join(a.dir, 'privacy', 'outbound.jsonl'), 'utf8').includes('SECRET'), 'and none is on record');
});
await check('words are found again over a line’s end or two spaces, and not over a note of yours', async () => {
  const a = await open('Mara shook out her long  grey\nhair at the door.\n\nMara was not <!-- or was she? -->tall.', TWO); says((q) => pair(q, 'long grey hair', 'black as the grate') + '\n' + pair(q, 'was not tall', 'twenty that winter')); const { events } = await a.ask({}); equal([events.at(-1).added, events.at(-1).dropped, a.kept()[0].first.words], [1, 1, 'long  grey\nhair'], 'kept in your own signs');
});
await check('what you said is meant goes along only where both passages are sent anyway', async () => {
  const a = await open(ONE, TWO, THREE, 'Mara was nowhere. Mara was gone.'); let asked = ''; says((q) => { asked = q; return pair(q, 'grey hair', 'black as the grate'); }); await a.ask({}); await a.settle({ 'd-0001': 'meant' }); await a.ask({}); ok(asked.includes('“grey hair” and “black as the grate”'), 'both are there');
  says((q) => { asked = q; return '{"none":true}'; }); await setExclusion(a.dir, MS + '/02', true); await a.ask({}); ok(!/grate|grey hair”/.test(asked), 'one is never sent: ' + asked); await setExclusion(a.dir, MS + '/02', false);
  const at = path.join(a.at, '01-c1.md'); fs.writeFileSync(at, ONE.replace('from her grey hair', 'from her <!-- grey hair --> coat')); await a.ask({}); ok(!asked.includes('grey hair') && !asked.includes('<meant>\n'), 'one is now a note of yours: ' + asked);
});
await check('“this is meant” stays said: it is not brought again, one step back brings it back', async () => {
  const a = await open(ONE, TWO); let asked = ''; says((q) => { asked = q; return pair(q, 'grey hair', 'black as the grate'); }); await a.ask({}); equal(await a.settle({ 'd-0001': 'meant' }), { status: 200, settled: 1 }, 'put away'); equal(await a.list(), [], 'gone'); ok(a.kept()[0].settled, 'when');
  const { events } = await a.ask({}); equal([events.at(-1).added, (await a.list()).length, a.kept().length], [0, 0, 1], 'not again'); fs.writeFileSync(path.join(a.at, '01-c1.md'), ONE.replace('her grey', 'her long grey')); await a.ask({}); equal(a.kept().length, 1, 'nor when a word before it is another'); ok(/<meant>\n“grey hair” and “black as the grate”\n<\/meant>/.test(asked), 'and the agent knows'); await a.settle({ 'd-0001': 'open' }); equal([(await a.list())[0].id, 'settled' in a.kept()[0]], ['d-0001', false], 'back'); equal((await a.settle({ 'd-0001': 'wrong' })).status, 400, 'no other word');
});
await check('another pair is brought though its words hold those of one you know, and so is a slip mended into another', async () => {
  const same = 'There was a fire. There was a long cold night and nothing more to say of it at all, not then.', texts = [`Mara had one boat. Mara sat.\n\n${same} Mara said someone had gone. She was twenty that winter, said Mara.`, `Mara had two boats. Mara stood.\n\n${same} Mara paid two pence. Mara had turned thirty before the thaw.`], a = await open(...texts);
  says((q) => pair(q, 'one', 'two') + '\n' + pair(q, 'had one boat', 'had two boats') + '\n' + pair(q, 'twenty', 'thirty')); await a.ask({}); equal(a.kept().map((x) => x.first.words), ['one', 'twenty'], 'once each'); await a.settle({ 'd-0001': 'meant' });
  says((q) => pair(q, 'someone had gone', 'paid two pence') + '\n' + pair(q, 'one boat', 'two boats')); await a.ask({}); equal(a.kept().map((x) => x.first.words), ['one', 'twenty', 'someone had gone'], 'the other one too, and not the one that is meant');
  fs.writeFileSync(path.join(a.at, '01-c1.md'), texts[0].replace('twenty', 'twenty-one')); says((q) => pair(q, 'twenty-one', 'thirty')); await a.ask({}); equal(a.kept().map((x) => x.first.words), ['one', 'twenty', 'someone had gone', 'twenty-one'], 'as it is now');
  const t = 'She was six, or so.', six = heldAt(t, 8, 11); equal([stands(t, six), stands(t.replace('six', 'sixteen'), six), stands(t.replace('six', 'fifty-six'), six), stands('Oh. ' + t, six), stands(t + ' Or more.', six)], [8, -1, -1, 12, 8], 'where it stands');
});
await check('a chapter that is never sent is not sent, and what cannot be asked is said at once', async () => {
  const a = await open(ONE, TWO, THREE), sent = []; await setExclusion(a.dir, MS + '/01', true); says((q) => { sent.push(q); return '{"none":true}'; }); const { events } = await a.ask({}); equal([sent.length, sent.join().includes('grey hair'), events[0].held, events.at(-1).e], [1, false, 1, 'done'], 'held');
  equal([(await a.ask({ name: 'Nobody Known' })).status, (await a.ask({ name: ' ' })).status, (await a.ask({ agent: 'nobody' })).status], [404, 400, 400], 'refused'); setConversationRunner(async () => { throw new Error('boom'); }); const last = (await a.ask({})).events.at(-1); equal([last.e, !!last.message], ['error', true], 'failed');
});
await check('a name on every page is read in parts first, and only what says something lasting is compared', async () => {
  const many = Array.from({ length: 900 }, (_, i) => `Mara went on along the road, and it was the ${i}th mile of salt that she had counted since the harbour closed behind the last of the lorries. The road went on before anybody.`).join('\n\n'), a = await open(ONE + '\n\n' + many, TWO), sent = [];
  says((q) => { sent.push(q); return /"keep"/.test(q) ? JSON.stringify({ keep: [at(q, 'grey hair'), at(q, 'black as the grate'), at(q, 'the 7th mile')].filter(Boolean) }) : pair(q, 'grey hair', 'black as the grate'); }); const { events } = await a.ask({}); equal([events[0].calls, sent.length], [3, 3], 'two parts and one question'); ok(sent.every((q) => q.length < 126_000), 'none too long: ' + sent.map((q) => q.length)); equal(sent[2].match(/^\[\d+\]/gm).length, 3, 'three places compared'); equal((await a.list()).length, 1, 'found');
});
await check('an answer that is none is not taken for “there is no contradiction”', async () => {
  const a = await open(ONE, TWO), last = async (b = a) => (await b.ask({})).events.at(-1), told = 'Claude Code gave no answer that can be read. Try again.'; says(() => 'What a lovely draft.'); equal((({ e, message }) => [e, message])(await last()), ['error', told], 'said'); says(() => '{"none":true}'); equal((await last()).e, 'done', 'none is an answer'); says((q) => pair(q, 'grey hair', 'green as the sea')); equal((({ added, dropped }) => [added, dropped])(await last()), [0, 1], 'words that are not there are counted');
  const b = await open(ONE + '\n\n' + Array.from({ length: 900 }, (_, i) => `Mara went on along the road, and it was the ${i}th mile of salt that she had counted since the harbour closed behind the last of the lorries. The road went on before anybody.`).join('\n\n'), TWO); let calls = 0; says(() => { calls++; return 'So many places!'; }); equal([(await last(b)).message, calls], [told, 1], 'nor while it chooses');
});
await check('a file somebody broke by hand is moved to the trash, and what is no disagreement stays in it', async () => {
  const a = await open(ONE, TWO); fs.writeFileSync(path.join(a.at, 'disagreements.json'), '[{ "id": "mine",'); equal(await a.list(), [], 'none'); says((q) => pair(q, 'grey hair', 'black as the grate')); await a.ask({}); equal(a.kept().length, 1, 'new'); ok(fs.readdirSync(path.join(a.dir, '.trash'), { recursive: true }).some((f) => /disagreements/.test(String(f))), 'kept');
  fs.writeFileSync(path.join(a.at, 'disagreements.json'), JSON.stringify(['look at the lamps again', ...a.kept()])); await a.settle({ 'd-0001': 'meant' }); equal([a.kept()[0], a.kept()[1].state], ['look at the lamps again', 'meant'], 'a line of your own');
});

resetConversationRunner(); for (const s of servers) await (s.close?.() ?? s.stop?.()); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); console.log(failed ? `failed: ${failed}` : 'all passed'); process.exit(failed ? 1 : 0);
