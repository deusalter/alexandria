#!/usr/bin/env node
// A question about your pages knows what you said they are after, and which remarks you set aside. The agent is a stand-in.
import fs from 'node:fs';
import path from 'node:path';
import { deepStrictEqual as equal, ok } from 'node:assert';
import { setConversationRunner } from '../server/agents.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { setExclusion } from '../server/memory/index.mjs';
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
});

await check('work you ask for on a chapter is done by it, and nothing of it goes on once it is left out', async () => {
  const a = await open(), work = async (more = {}) => { const r = await a.ms('POST', '/asked', { agent: 'claude', ask: 'Make the founding clearer.', about: { n: 1 }, ...more }); equal(r.status, 202, r.error); return until(async () => { const { asked } = await a.ms('GET', `/asked/${r.asked.id}`); return asked.state !== 'running' && asked; }, 'the work is done'); };
  standIn(); const l = await a.read(); await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'left' }); await mean(a, AIM); await mean(a, HERE, 1); await mean(a, 'The onion is the whole grief.', 2);
  const reply = 'The trade does the grieving, so I left it.'; let p = answering(reply); const first = await work(); equal([first.state, p.length], ['done', 1]); ok(/<after-\w+>\n- /.test(p[0]) && p[0].includes(AIM) && p[0].includes(HERE), 'it is told'); ok(/<kept-\w+>\n- “like a forgotten coin/.test(p[0]), 'and what you keep'); ok(!p[0].includes('The onion is the whole') && !p[0].includes('grander than the teller'));
  p = answering(reply); await work({ after: first.id, ask: 'And now?' }); ok(p[0].includes(reply), 'the next one knows the first');
  await setBookLeftOut(a.dir, MS, { ref: `${MS}:after`, kind: 'after', label: 'What it is after' });
  p = answering(reply); await work({ after: first.id, ask: 'And now?' }); equal(p.length, 1); ok(!/<after-|<kept-/.test(p[0]) && !p[0].includes('does the grieving'), 'neither it nor what was answered with it');
});

await end();
