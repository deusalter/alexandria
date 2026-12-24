// The index of a novel: under each name what the draft says of it, from what agents noted when they read it against itself.
// The novel and what is said of it are made up for this. Stand-ins answer; no program is called.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { check, end, MS, open as opened } from './helpers/novel.mjs';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { setExclusion } from '../server/memory/index.mjs';

const AT = new URL('./fixtures/salt-assize/', import.meta.url), json = (f) => JSON.parse(fs.readFileSync(new URL(f, AT), 'utf8')), SAYS = json('says.json'), { faults } = json('faults.json');
const texts = fs.readdirSync(new URL('draft/', AT)).sort().map((f) => fs.readFileSync(new URL('draft/' + f, AT), 'utf8').replace(/\r\n/g, '\n')), refOf = (n) => `${MS}/${String(n).padStart(2, '0')}`; let calls = 0;
const lines = (l) => [...l, { end: true }].map((x) => JSON.stringify(x)).join('\n'), side = ([n, words]) => ({ ref: refOf(n), words }), of = (id) => faults.find((f) => f.id === id);
setConversationRunner(async ({ prompt }) => { calls++; if (prompt.includes('{"in":<')) { const parts = prompt.slice(prompt.indexOf('<novel-')).split(/\n(?=\[\d+\] )/).slice(prompt.includes('\n[1] ') ? 1 : 0); return lines(SAYS.flatMap(({ n: _, ...x }) => { const i = parts.findIndex((p) => p.includes(x.words)); return i < 0 ? [] : [{ in: i + 1, ...x }]; })); } return lines(prompt.includes('"first":<place>') ? ['eyes', 'promise', 'pans'].map(of).map((f) => ({ kind: f.kind === 'thread' ? 'open' : 'contradiction', who: f.of, first: side(f.at.at(f.kind === 'thread' ? 1 : 0)), ...(f.kind !== 'thread' && { second: side(f.at[1]) }), why: f.why })) : []); });
const read = async (more) => { const a = await opened({ texts, ...more }); const r = await a.call('POST', '/asked', { agents: ['claude'], against: true, ask: 'What does not hold together?', about: {} }); equal(r.status, 202, r.error); return { ...a, was: await a.until(r.asked.id, 'done'), index: () => a.call('GET', '/index') }; };

await check('under each name what the draft says of it, in the order of the novel, with the words it stands on', async () => {
  const none = await opened({ texts }); equal([(await none.call('GET', '/index')).entries, (await none.call('POST', '/asked/plan', { agent: 'claude', about: {} })).index], [[], false], 'nothing is there before somebody read it'); const a = await read(), was = calls, x = await a.index(); equal(calls, was, 'nobody is asked for it'); equal((await a.call('POST', '/asked/plan', { agent: 'claude', about: {} })).index, true, 'and then it is there');
  const names = x.entries.map((e) => e.name), tobit = x.entries.find((e) => e.name === 'Tobit Quarrie'); ok(tobit && !names.includes('Tobit') && !names.includes('Tobit’s'), names.join(', ')); equal(tobit.said.map((s) => s.n), [1, 1, 4, 4, 4, 6, 8, 10, 10], 'in order'); equal([tobit.said[1].words, tobit.said[1].by], ['he had their mother’s eyes, grey as the inside of a shell', 'claude'], 'its words and who noted it');
  ok(names.indexOf('The barge') < names.indexOf('Callow') && names.indexOf('Tobit Quarrie') < names.length, 'the article does not count: ' + names.join(', ')); equal([x.unread, x.by], [[], ['claude']], 'all of it was read'); for (const e of x.entries) for (const s of e.said) ok(texts[s.n - 1].includes(s.words), s.words);
});
await check('what does not agree is joined, what is open is marked, and what you call meant is neither', async () => {
  const a = await read(), said = async (name) => (await a.index()).entries.find((e) => e.name === name).said, odd = (await said('Tobit Quarrie')).filter((s) => s.odd); equal(odd.map((s) => [s.n, s.odd]), [[1, ['a-0001/f1']], [8, ['a-0001/f1']]], 'grey and brown'); equal((await said('Ines Quarrie')).filter((s) => s.open).map((s) => [s.kind, s.open]), [['promise', 'a-0001/f2']], 'the promise'); equal((await a.index()).found['a-0001/f1'], { by: 'claude', why: of('eyes').why }, 'and why'); await a.call('POST', '/asked/a-0001/leave', { only: ['f1'] }); equal((await said('Tobit Quarrie')).some((s) => s.odd), false, 'meant');
});
await check('what you have changed is no longer said, the rest stays, and the chapter counts as not read', async () => {
  const a = await read(); await a.save(8, texts[7].replace('his brown eyes going back', 'his grey eyes going back')); const x = await a.index(), tobit = x.entries.find((e) => e.name === 'Tobit Quarrie'); ok(!tobit.said.some((s) => s.says === 'brown eyes'), 'gone'); ok(x.entries.some((e) => e.said.some((s) => s.n === 8)), 'others of that chapter stand'); equal([x.unread, tobit.said.some((s) => s.odd)], [[8], false], 'one chapter, and nothing disagrees');
});
await check('two you have set apart are two; a chapter you keep private is not said to be unread', async () => {
  const a = await read(); const p = await a.call('GET', '/people?now=1'); equal((await a.call('PUT', '/people', { rev: p.rev, said: { ...p.said, people: [{ name: 'Ines', also: [] }], apart: [['Ines', 'Ines Quarrie']] } })).status, 200, 'said'); await a.call('GET', '/people?now=1'); const x = await a.index(); ok(x.entries.some((e) => e.name === 'Ines Quarrie'), 'she stands by herself');
  await setExclusion(a.dir, refOf(8), true); await a.save(8, texts[7] + '\nMore.\n'); equal((await a.index()).unread, [], 'nobody is to read it'); fs.writeFileSync(path.join(a.at, 'says.json'), '{'); equal((await a.index()).entries, [], 'a file that broke is no index');
});
await end();
