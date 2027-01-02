#!/usr/bin/env node
// A question about your pages knows what you said they are after, and which remarks you set aside. The agent is a stand-in.
import fs from 'node:fs';
import path from 'node:path';
import { deepStrictEqual as equal, ok } from 'node:assert';
import { setConversationRunner } from '../server/agents.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { setAllowance, setExclusion } from '../server/memory/index.mjs';
import { answerCheck } from '../server/team/since.mjs';
import { MS, check, open, standIn, end, until } from './helpers/letters.mjs';

const AIM = 'The trade does the grieving, and nobody says what it felt like.', HERE = 'The eighth vent is the child nobody mentions.', COIN = 'like a forgotten coin in the purse of eternity', ITS = 'What the writer has said this work is after', ASIDE = 'the writer set the remark aside';
const answering = (says = 'It is not too long.') => { const prompts = []; setConversationRunner(async (o) => { prompts.push(o.prompt); return says; }); return prompts; };
const done = (r) => JSON.parse(/event: done\ndata: (.*)/.exec(r.text || '')?.[1] || 'null'), ask = (a, more = {}) => a.api('POST', '/api/conversations', { agent: 'claude', model: 'sonnet', place: 'studio', prompt: 'What do you make of this?', anchor: { ref: `${MS}/01`, textId: `${MS}/01` }, ...more });
const quick = { quick: true, ephemeral: true, prompt: 'Is this too long?', anchor: { ref: `${MS}/01`, textId: `${MS}/01`, quote: 'I counted seven.' } }, mean = async (a, says, n) => { const r = await a.ms('POST', '/poetics', { says, ...(n && { n }) }); equal(r.status, 201); return r.entry.id; };

await check('a question beside the page is answered by what you said it is after', async () => {
  const a = await open(); let p = answering(); equal((await ask(a)).status < 300, true); ok(!p[0].includes(ITS) && !p[0].includes(ASIDE), 'nothing was said yet');
  await mean(a, AIM); await mean(a, HERE, 1); await mean(a, 'The onion is the whole grief.', 2);
  p = answering(); const r = await ask(a); ok(p[0].includes(ITS) && p[0].includes(AIM) && p[0].includes(HERE)); ok(p[0].indexOf(HERE) < p[0].indexOf(AIM), 'what you said of this chapter stands first'); ok(!p[0].includes('The onion is the whole'), 'nothing of another chapter'); ok(r.text.includes('What it is after'), 'it is said that it went along');
  p = answering(); await ask(a, quick); ok(p[0].includes(AIM) && p[0].includes(HERE), 'a quick question too');
  p = answering(); await ask(a, { anchor: { ref: `${MS}/02`, textId: `${MS}/02` } }); ok(p[0].includes(AIM) && p[0].includes('The onion is the whole') && !p[0].includes(HERE));
});
await check('remarks that you set aside are named by your words, and not by what was said of them', async () => {
  const a = await open(); standIn(); const l = await a.read(); equal((await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'left' })).status, 200);
  let p = answering(); await ask(a); ok(p[0].includes(ASIDE) && p[0].split(COIN).length === 3, 'in the chapter and as what was set aside'); ok(!p[0].includes('grander than the teller'));
  p = answering(); await ask(a, { anchor: { ref: `${MS}/02`, textId: `${MS}/02` } }); ok(!p[0].includes(ASIDE), 'of this chapter only');
  const f = a.file(1); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(COIN, 'like nothing')); p = answering(); await ask(a); ok(!p[0].includes(ASIDE), 'written over, it is settled');
});
await check('left out of this work, or closed, it stays here, also what was answered with it', async () => {
  const a = await open(); await mean(a, AIM); let p = answering('The trade does the grieving, as you say.'); const first = await ask(a), { thread, conversation } = done(first), id = (thread || conversation).id; ok(p[0].includes(AIM));
  await setBookLeftOut(a.dir, MS, { ref: `${MS}:after`, kind: 'after', label: 'What it is after' });
  p = answering(); await ask(a); ok(!p[0].includes(ITS) && !p[0].includes('does the grieving')); p = answering(); await ask(a, quick); ok(!p[0].includes('does the grieving'));
  p = answering(); await a.api('POST', `/api/conversations/${id}/turns`, { agent: 'claude', model: 'sonnet', prompt: 'And now?' }); equal(p.length, 1); ok(!p[0].includes('does the grieving'), 'the earlier answer stays here too');
  const calls = standIn(), l = await a.read(); equal(l.state, 'done'); ok(!calls.some((c) => c.prompt.includes('does the grieving')), 'a letter follows it too');
  // A statement that says what you closed.
  const b = await open(); await mean(b, AIM); await mean(b, 'The lamp was out before the ferry came.'); const plan = path.join(b.dir, 'memory', 'notes', 'Plan.md'); fs.mkdirSync(path.dirname(plan), { recursive: true }); fs.writeFileSync(plan, 'The lamp was out before the ferry came.\n'); await setExclusion(b.dir, 'note:Plan.md', true);
  p = answering(); await ask(b); ok(p[0].includes(AIM) && !p[0].includes('before the ferry'));
});
await check('there is room for some of it, and what is told is told whole', async () => {
  const a = await open(), long = (i) => `Statement ${i} ${'goes on about the founding of bells '.repeat(12)}and ends here ${i}.`; for (let i = 1; i <= 9; i++) await mean(a, long(i));
  let p = answering(); await ask(a); const its = [...p[0].matchAll(/Statement (\d)/g)].map((m) => m[1]); ok(its.length >= 3 && its.length < 9 && its[0] === '9', its.join()); for (const i of its) ok(p[0].includes(`ends here ${i}.`)); ok(p[0].includes('I counted seven.'), 'the page itself is there');
  p = answering(); await ask(a, quick); equal([...p[0].matchAll(/Statement (\d)/g)].map((m) => m[1]), ['9']);
});

await check('what an agent proposes to change is told of it too, and not once it is left out', async () => {
  const a = await open(), suggest = () => a.ms('POST', '/suggestions/ask', { agent: 'claude', ask: 'Where does this fall short?', where: [{ n: 1 }] }); standIn(); const l = await a.read(); await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'left' }); await mean(a, AIM); await mean(a, 'The onion is the whole grief.', 2);
  let p = answering('{"none":true}'); await suggest(); equal(p.length, 1); ok(p[0].includes(`<aim>\n- ${AIM}`) && p[0].includes(`<kept>\n- “${COIN}`), p[0].slice(0, 2500)); ok(!p[0].includes('The onion is the whole') && !p[0].includes('grander than the teller'));
  const sent = fs.readFileSync(path.join(a.dir, 'privacy', 'outbound.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x)).findLast((x) => x.purpose === 'suggestions'); ok(sent.items.some((i) => i.ref === `${MS}:after`), 'it is on record');
  await setBookLeftOut(a.dir, MS, { ref: `${MS}:after`, kind: 'after', label: 'What it is after' }); p = answering('{"none":true}'); await suggest(); equal(p.length, 1); ok(!/<aim>|<kept>/.test(p[0]) && !p[0].includes('does the grieving'));
  // Of a work that is closed but for this chapter, the chapter goes and nothing of what the work is after.
  const b = await open(); await mean(b, AIM); await mean(b, HERE, 1); await setExclusion(b.dir, MS, true); await setAllowance(b.dir, `${MS}/01`, true); p = answering('{"none":true}'); const r = await b.ms('POST', '/suggestions/ask', { agent: 'claude', ask: 'Where does this fall short?', where: [{ n: 1 }] }); equal(p.length, 1, JSON.stringify(r).slice(0, 300)); ok(p[0].includes('I counted seven.') && !/<aim>|<kept>/.test(p[0]) && !p[0].includes('does the grieving'));
  p = answering(); await ask(b); equal(p.length, 1); ok(!p[0].includes('does the grieving')); const calls = standIn(), its = await b.read(); equal(its.state, 'done', its.problem); ok(!calls.some((c) => c.prompt.includes('does the grieving')));
});

await check('work you ask for on a chapter is done by it, and nothing of it goes on once it is left out', async () => {
  const a = await open(), work = async (more = {}) => { const r = await a.ms('POST', '/asked', { agent: 'claude', ask: 'Make the founding clearer.', about: { n: 1 }, ...more }); equal(r.status, 202, r.error); return until(async () => { const { asked } = await a.ms('GET', `/asked/${r.asked.id}`); return asked.state !== 'running' && asked; }, 'the work is done'); };
  standIn(); const l = await a.read(); await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'left' }); await mean(a, AIM); await mean(a, HERE, 1); await mean(a, 'The onion is the whole grief.', 2);
  const reply = 'The trade does the grieving, so I left it.'; let p = answering(reply); const first = await work(); equal([first.state, p.length], ['done', 1]); ok(/<after-\w+>\n- /.test(p[0]) && p[0].includes(AIM) && p[0].includes(HERE), 'it is told'); ok(/<kept-\w+>\n- “like a forgotten coin/.test(p[0]), 'and what you keep'); ok(!p[0].includes('The onion is the whole') && !p[0].includes('grander than the teller'));
  p = answering(reply); await work({ after: first.id, ask: 'And now?' }); ok(p[0].includes(reply), 'the next one knows the first');
  const { entries } = await a.ms('GET', '/poetics'), its = entries.find((e) => e.says === HERE); await a.ms('PATCH', `/poetics/${its.id}`, { says: `<!-- ${HERE} --> The child is named.` });
  p = answering(reply); await work({ after: first.id, ask: 'And now?' }); ok(!p[0].includes(reply) && !p[0].includes(HERE), 'nor once it was told what you do not say any more'); await a.ms('PATCH', `/poetics/${its.id}`, { says: HERE }); p = answering(reply); await work({ after: first.id, ask: 'And now?' }); ok(p[0].includes(reply), 'said again, it goes on');
  await setBookLeftOut(a.dir, MS, { ref: `${MS}:after`, kind: 'after', label: 'What it is after' });
  p = answering(reply); await work({ after: first.id, ask: 'And now?' }); equal(p.length, 1); ok(!/<after-|<kept-/.test(p[0]) && !p[0].includes('does the grieving'), 'neither it nor what was answered with it');
  // Another name for the chapter holds nothing back. A statement in quotation marks is a statement, and gone when you take it out.
  const b = await open(), on = async (more = {}) => { const r = await b.ms('POST', '/asked', { agent: 'claude', ask: 'Make the founding clearer.', about: { n: 1 }, ...more }); equal(r.status, 202, r.error); return until(async () => { const { asked } = await b.ms('GET', `/asked/${r.asked.id}`); return asked.state !== 'running' && asked; }, 'the work is done'); };
  standIn(); const letter = await b.read(); await b.ms('PATCH', `/letters/${letter.id}/remarks/r1`, { state: 'left' }); await mean(b, HERE, 1); const said = await mean(b, '“The millstone hides the ledger.”');
  p = answering(reply); const one = await on(); equal(one.state, 'done', one.problem); ok(p[0].includes('“The millstone hides the ledger.”'));
  const g = path.join(b.at, 'manuscript.json'), book = JSON.parse(fs.readFileSync(g, 'utf8')); book.chapters[0].title = 'The foundry'; fs.writeFileSync(g, JSON.stringify(book)); p = answering(reply); await on({ after: one.id, ask: 'And now?' }); ok(p[0].includes(reply), 'with another name too');
  const page = b.file(1); fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('Put your face', '<!-- The writer was told of these words, and keeps them --> Put your face')); p = answering(reply); const two = await on(); equal([two.state, p.length], ['done', 1], 'a note to yourself in our own words stops nothing');
  p = answering('{}'); await on({ agents: ['claude', 'codex'] }); ok(p.length > 0); for (const x of p) ok(!/<after-\w+>\n/.test(x) || x.includes('is what the writer says the work is after'), 'each step is told what it is');
  await b.ms('DELETE', `/poetics/${said}`); p = answering(reply); await on({ after: one.id, ask: 'And now?' }); ok(!p[0].includes(reply) && !p[0].includes('millstone'), 'taken out, it is gone');
});

// An answer that says what it was told, and what becomes of it when that changes: asked further, asked anew, worked on.
const SAID = 'The crimson ledger proves the mayor bribed the harbour master.', NAMED = 'crimson ledger proves';
async function answered(a, { aim = SAID, n, quick: fast, unknown, entry: its } = {}) {
  const entry = its || await mean(a, aim, n), p = answering(`So it holds: ${aim}`), r = await ask(a, fast ? quick : {}); ok(p[0].includes(NAMED), 'it was told');
  if (fast) { const sent = done(r).outbound.id; const kept = await a.api('POST', '/api/conversations/keep', { agent: 'claude', prompt: quick.prompt, response: `So it holds: ${aim}`, anchor: quick.anchor, place: 'studio', ...(!unknown && { outboundId: sent }) }); equal(kept.status < 300, true, kept.text); return { entry, id: (kept.conversation || kept.summon).id, turn: 'turn-2' }; }
  const { thread, conversation, turn } = done(r); return { entry, id: (thread || conversation).id, turn: turn.id };
}
async function goesOn(a, { id, turn }) {
  const out = []; let p = answering(); await a.api('POST', `/api/conversations/${id}/turns`, { agent: 'claude', model: 'sonnet', prompt: 'And now?' }); equal(p.length, 1); if (p[0].includes('So it holds')) out.push('asked further');
  p = answering(); await ask(a, { prompt: 'What does the crimson ledger do here?' }); equal(p.length, 1); if (p[0].includes('So it holds')) out.push('asked anew');
  if ((await answerCheck(a.dir, { threadId: id, replyToTurnId: turn })).allowed) out.push('worked on'); return out;
}
const write = (a, n, fn) => { const f = a.file(n); fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8'))); }, leaveOut = (a, ref, kind) => setBookLeftOut(a.dir, MS, { ref, kind, label: ref });
const note = (a, text) => { const f = path.join(a.dir, 'memory', 'notes', 'Backstory.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
await check('an answer that was told it goes on while it may be told today, and no longer', async () => {
  const all = ['asked further', 'asked anew', 'worked on']; let a = await open(); equal(await goesOn(a, await answered(a)), all, 'nothing has changed'); a = await open(); equal(await goesOn(a, await answered(a, { quick: true })), all, 'nor for a quick one that was kept');
  for (const [name, change, how = {}, before, stands] of [
    ['left out of this book', (x) => leaveOut(x, `${MS}:after`, 'after')], ['a quick one that was kept, left out', (x) => leaveOut(x, `${MS}:after`, 'after'), { quick: true }],
    ['a quick one of which nobody knows what it was told', () => {}, { quick: true, unknown: true }, null, true], ['a quick one that is older than what went out', (x) => fs.rmSync(path.join(x.dir, 'privacy', 'outbound.jsonl')), { quick: true }, null, true], ['one that is older than what went out', (x) => fs.rmSync(path.join(x.dir, 'privacy', 'outbound.jsonl')), {}, null, true],
    ['a note to yourself in the statement', (x, { entry }) => x.ms('PATCH', `/poetics/${entry}`, { says: `Mayors lie. <!-- ${SAID} -->` })],
    ['a note to yourself in this chapter', (x) => write(x, 1, (t) => t.replace(SAID, `<!-- ${SAID} -->`)), {}, (x) => write(x, 1, (t) => `${t}\n\n${SAID}`)],
    ['a note to yourself in another chapter', (x) => write(x, 2, (t) => t.replace(SAID, `%% ${SAID} %%`)), {}, (x) => write(x, 2, (t) => `${t}\n\n${SAID}`)],
    ['another chapter left out', (x) => leaveOut(x, `${MS}/02`, 'chapter'), {}, (x) => write(x, 2, (t) => `${t}\n\n${SAID}`)], ['another chapter private', (x) => setExclusion(x.dir, `${MS}/02`, true), {}, (x) => write(x, 2, (t) => `${t}\n\n${SAID}`)],
    ['a note left out', (x) => leaveOut(x, 'note:Backstory.md', 'note'), {}, (x) => note(x, SAID)], ['all notes left out', (x) => leaveOut(x, 'kind:notes', 'notes'), {}, (x) => note(x, SAID)],
  ]) { const b = await open(); before?.(b); const it = await answered(b, how); equal(it && await change(b, it) !== 'x' && await goesOn(b, it), [], name); const p = answering(); await ask(b); equal(p[0].includes(NAMED), !!stands, name + ', told again'); }
});
await check('the words a statement is about are named only while they stand open', async () => {
  const a = await open(), { entry } = await a.ms('POST', '/poetics', { says: 'It is meant.', n: 1, place: { words: 'I counted seven.', before: '', after: '', at: 0 } }); ok(entry);
  const f = path.join(a.at, 'poetics.json'), all = JSON.parse(fs.readFileSync(f, 'utf8')); const its = (all.entries || all).find((e) => e.id === entry.id); its.place = { words: 'Lorn said', before: '', after: '', at: 0 }; fs.writeFileSync(f, JSON.stringify(all));
  const at = async () => { const p = answering(); await ask(a); return /Of chapter 1[^\n]*It is meant\./.exec(p[0])?.[0] || ''; }; ok((await at()).includes('at “Lorn said”'));
  write(a, 1, (t) => t.replace('Lorn said', 'somebody <!-- Lorn said --> said')); equal(await at(), '', 'in a note to yourself'); write(a, 1, (t) => t.replace('<!-- Lorn said --> ', '')); ok((await at()) && !(await at()).includes('Lorn said'), 'written over');
  // An answer that was told them goes on when they were written over, and stays here when one of them was closed.
  const every = ['asked further', 'asked anew', 'worked on'], placed = async (b) => { const id = await mean(b, SAID, 1), g = path.join(b.at, 'poetics.json'), list = JSON.parse(fs.readFileSync(g, 'utf8')); (list.entries || list).find((e) => e.id === id).place = { words: 'I counted seven.', before: '', after: '', at: 0 }; fs.writeFileSync(g, JSON.stringify(list)); return id; };
  for (const [name, to, goes] of [['written over', 'I counted nine.', every], ['in a note to yourself', 'He did. <!-- I counted seven. -->', []], ['with one of them in a note to yourself', 'I <!-- counted --> seven.', []]]) {
    const b = await open(), it = await answered(b, { entry: await placed(b) }); write(b, 1, (t) => { ok(t.includes('I counted seven.')); return t.replace('I counted seven.', to); }); equal(await goesOn(b, it), goes, name); }
  const b = await open(), it = await answered(b, { entry: await placed(b) }); const g = path.join(b.at, 'manuscript.json'), book = JSON.parse(fs.readFileSync(g, 'utf8')); book.chapters[0].title = 'The foundry'; fs.writeFileSync(g, JSON.stringify(book)); equal(await goesOn(b, it), every, 'the chapter has another name'); const p = answering(); await ask(b); ok(p[0].includes('Of chapter 1 (“The foundry”)'));
});

await check('a note to yourself beginning with Set aside is not taken for the mark of something set aside', async () => {
  const a = await open(), work = async (more = {}) => { const r = await a.ms('POST', '/asked', { agent: 'claude', ask: 'Make the founding clearer.', about: { n: 1 }, ...more }); equal(r.status, 202, r.error); return until(async () => { const { asked } = await a.ms('GET', `/asked/${r.asked.id}`); return asked.state !== 'running' && asked; }, 'the work is done'); };
  standIn(); const l = await a.read(); equal((await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'left' })).status, 200);
  await mean(a, AIM); await mean(a, HERE, 1);
  write(a, 1, (t) => `<!-- Set aside -->\n<!-- Set aside: check the dates later -->\n%% Set aside. Move to chapter 4. %%\n<!-- --- -->\n\n${t}`);
  const reply = 'The trade does the grieving, so I left it.';
  let p = answering(reply); const first = await work();
  equal([first.state, p.length], ['done', 1]);
  ok(/<after-\w+>\n- /.test(p[0]) && p[0].includes(AIM) && p[0].includes(HERE), 'the aim still goes along despite a Set aside note');
  ok(/<kept-\w+>\n- “like a forgotten coin/.test(p[0]), 'what was set aside still goes along despite a Set aside note');
  p = answering(); await ask(a);
  ok(p[0].includes(AIM) && p[0].includes(HERE) && p[0].includes(ASIDE), 'Ask still receives aim and set-aside remark');
  p = answering(reply); await work({ after: first.id, ask: 'And now?' });
  ok(p[0].includes(reply), 'an earlier answer still goes on with Set aside notes in the chapter');
  // A note to yourself that actually hides the kept words still holds it back.
  write(a, 1, (t) => t.replace(COIN, `<!-- ${COIN} -->`));
  p = answering(reply); await work({ after: first.id, ask: 'And now?' });
  ok(!p[0].includes(reply) && !/<kept-/.test(p[0]), 'a note hiding the kept words is still held back');
});

await end();
