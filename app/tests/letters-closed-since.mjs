// Having your pages read: what you closed since they were read, and what you only wrote over. The agent is a stand-in.
import fs from 'node:fs';
import path from 'node:path';
import { deepStrictEqual as equal, ok } from 'node:assert';
import { chooseRule } from '../server/agents/project-rules.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { MS, ONE, TWO, PLAIN, check, until, open, standIn, steps, end } from './helpers/letters.mjs';

const answered = (a, id) => until(async () => { const { letter } = await a.ms('GET', `/letters/${id}`); return letter.talk.at(-1).state !== 'running' && letter.talk.at(-1).state; }, 'an answer');
const note = (a, n, words) => { const f = a.file(n), was = fs.readFileSync(f, 'utf8'); ok(was.includes(words)); fs.writeFileSync(f, was.replace(words, `<!-- ${words} -->`)); };
const A_STRANGER = { going_on: 'x', who: 'y', moments: [], expect: '', stays: 'z' }, NOTHING = { doubting: () => ({ remarks: [] }), writing: () => PLAIN };
const write = (a, n, from, to) => { const f = a.file(n), was = fs.readFileSync(f, 'utf8'); ok(was.includes(from), from); fs.writeFileSync(f, was.replace(from, () => to)); };
const MOON = 'The moon hung over the yard like a forgotten coin in the purse of eternity.', say = async (a, l, more = {}) => { await a.ms('POST', `/letters/${l.id}/say`, { text: 'Go on.', ...more }); return answered(a, l.id); };

await check('with a word of yours before them, as a footnote, or one word alone: closed is closed', async () => {
  const THREE = 'He said it twice. It is only slow.', cases = [['It is only slow.', '<!-- cut: It is only slow. -->', 'only slow'], ['It is only slow.', '<!-- perhaps cut It is only slow -->', 'only slow'], [MOON, `[^1]: ${MOON}`, 'purse of'], ['eternity', '<!-- cut: eternity -->', 'eternity']];
  for (const [words, held, gone] of cases) {
    const a = await open(), calls = standIn({ cold: () => { write(a, 1, words, held); return A_STRANGER; } }), l = await a.read(); equal([l.state, steps(calls)], ['stopped', 'cold'], held);
    const more = standIn(NOTHING); await a.ms('POST', `/letters/${l.id}/go-on`); equal([(await a.done(l.id)).state, more.length, more.some((c) => c.prompt.includes(gone))], ['done', 5, false], held);
  }
  const b = await open({ texts: [ONE.replace('It is only slow.', "It is slow and it won't hurt."), TWO] }); let calls = standIn({ cold: () => { write(b, 1, "won't", "<!-- won't -->"); return A_STRANGER; } }); equal([(await b.read()).state, steps(calls)], ['stopped', 'cold'], 'one word with a sign in it');
  // It stands in another chapter too, and that one is left out of this book.
  const c = await open({ texts: [ONE, THREE] }); await setBookLeftOut(c.dir, MS, { ref: `${MS}/02`, kind: 'chapter', label: 'x' }); calls = standIn({ cold: () => { note(c, 1, 'It is only slow.'); return A_STRANGER; } }); equal([(await c.read()).state, steps(calls)], ['stopped', 'cold'], 'left out is not open');
  const d = await open({ texts: [ONE, THREE] }); calls = standIn({ ...NOTHING, cold: () => { note(d, 1, 'It is only slow.'); return A_STRANGER; } }); equal((await d.read()).state, 'done', 'it stands open there');
});
await check('closed since, it goes out with no older letter', async () => {
  for (const [words, held] of [['It is only slow.', '<!-- cut: It is only slow. -->'], [MOON, `[^1]: ${MOON}`]]) {
    const a = await open(); standIn(); const l = await a.read(); await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'meant', says: 'The sermon.' }); write(a, 1, words, held);
    let calls = standIn(); equal([await say(a, l), steps(calls)], ['stopped', ''], held);
    calls = standIn(NOTHING); equal((await a.read()).state, 'done'); ok(!calls.some((c) => /only slow|forgotten coin/.test(c.prompt.replace(words === MOON ? /It is only slow/g : /forgotten coin/g, ''))), held);
  }
});
await check('a page that holds as a rule, left out of this book, is not read for it', async () => {
  for (const ref of ['note:The Salt Road/Rules.md', 'kind:notes']) {
    const a = await open(), at = path.join(a.dir, 'memory', 'notes', 'The Salt Road'); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, 'Rules.md'), 'Vane is the magistrate, and nobody says it.\n'); fs.writeFileSync(path.join(a.at, 'belongs.json'), JSON.stringify({ folders: ['The Salt Road'] }));
    await chooseRule(a.dir, { work: MS, path: 'The Salt Road/Rules.md', mode: 'always' }); await setBookLeftOut(a.dir, MS, { ref, kind: ref.startsWith('kind') ? 'notes' : 'note', label: 'x' });
    const calls = standIn(), l = await a.read(); equal([l.state, l.rests.some((r) => r.kind === 'note'), await say(a, l), steps(calls)], ['done', false, 'done', 'cold reading doubting writing checking talking'], ref); ok(!calls.some((c) => /Vane/.test(c.prompt + (c.rules?.text || ''))), ref);
  }
});
await check('what you asked for follows what you left out of this book', async () => {
  const words = 'Lorn sat on the wheel and ate an onion, and would not say whose it was.', a = await open(); standIn({ reading: () => { throw new Error('The line is down.'); } }); const l = await a.read({ ask: `Compare it with: ${words}` }); await setBookLeftOut(a.dir, MS, { ref: `${MS}/02`, kind: 'chapter', label: 'x' });
  for (let i = 0; i < 2; i++) { const calls = standIn(); await a.ms('POST', `/letters/${l.id}/go-on`); equal([(await a.done(l.id)).state, steps(calls)], ['stopped', '']); }
  await setBookLeftOut(a.dir, MS, { ref: `${MS}/02`, leaveOut: false }); standIn(NOTHING); await a.ms('POST', `/letters/${l.id}/go-on`); equal((await a.done(l.id)).state, 'done', 'open again, it goes on');
});
await check('what is meant in a chapter that was closed does not stop the talk about another', async () => {
  for (const close of [(a) => setBookLeftOut(a.dir, MS, { ref: `${MS}/02`, kind: 'chapter', label: 'x' }), (a) => setExclusion(a.dir, `${MS}/02`, true)]) {
    const a = await open(); equal((await a.ms('POST', '/poetics', { says: 'The onion is the whole grief.', n: 2 })).status, 201); await close(a);
    const calls = standIn(), l = await a.read(); equal([l.state, await say(a, l), calls.some((c) => c.prompt.includes('onion'))], ['done', 'done', false]);
  }
});
await check('an editor says things of its own accord that your notes to yourself say too', async () => {
  const a = await open({ texts: [`${ONE}\n\n<!-- too long -->`, TWO] }), SAID = `You ask whether it is too long. It is not. ${PLAIN}`; standIn({ ...NOTHING, writing: () => SAID }); const l = await a.read(); equal(l.state, 'done', 'a note that was there before');
  // You copy a sentence of the letter into your chapter, and take out what it found wrong.
  write(a, 1, `${MOON}\n`, '<!-- took the moon out. It is how these pages begin, because whoever comes to them has to cross a good deal of ground there. -->\n'); const calls = standIn(); equal([await say(a, l, { text: 'Is it too long now?' }), steps(calls)], ['done', 'talking']);
  // But what you told it yourself, and what it took from a rule, it was given.
  const c = await open(); standIn(NOTHING); const m = await c.read(); standIn({ talking: () => ({ brought: 'evidence', stand: 'held', says: 'Then the lamp was out before the ferry came, as you say.', meant: null }) }); equal(await say(c, m, { text: 'In my plan the lamp was out before the ferry came.' }), 'done');
  const plan = path.join(c.dir, 'memory', 'notes', 'Plan.md'); fs.mkdirSync(path.dirname(plan), { recursive: true }); fs.writeFileSync(plan, 'The lamp was out before the ferry came.\n'); await setExclusion(c.dir, 'note:Plan.md', true); const none = standIn(); equal([await say(c, m), steps(none)], ['stopped', '']);
  const d = await open(), at = path.join(d.dir, 'memory', 'notes', 'The Salt Road'), rules = path.join(at, 'Rules.md'); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(rules, 'Nobody says it, but Vane was the magistrate that year.\n\nWrite plainly.\n'); fs.writeFileSync(path.join(d.at, 'belongs.json'), JSON.stringify({ folders: ['The Salt Road'] })); await chooseRule(d.dir, { work: MS, path: 'The Salt Road/Rules.md', mode: 'always' });
  standIn({ ...NOTHING, writing: () => `Since Vane was the magistrate that year, they all wait. ${PLAIN}` }); const r = await d.read(); equal(r.state, 'done'); fs.writeFileSync(rules, 'Write plainly.\n'); write(d, 1, 'I counted seven.', 'I counted seven. <!-- Vane was the magistrate that year. -->'); const no = standIn(); equal([await say(d, r), steps(no)], ['stopped', '']);
  const b = await open(), more = standIn({ ...NOTHING, writing: () => { write(b, 1, 'I counted seven.', '<!-- too slow: see to it --> I counted seven.'); return `It is too slow. ${PLAIN}`; } }); equal([(await b.read()).state, more.length], ['done', 5], 'while it is being written');
});
await check('closed words that you say yourself stay yours to say, and what was not answered is not said again', async () => {
  const a = await open(); standIn({ writing: () => PLAIN }); const l = await a.read({ about: { chapters: [1] } }); write(a, 1, 'It is only slow.', '<!-- cut: It is only slow. -->');
  let calls = standIn({ talking: () => ({ brought: 'reason', stand: 'held', says: '“It is only slow” was the best of it.', meant: null }) }); equal([await say(a, l, { text: 'I cut “It is only slow”. Was that right?' }), await say(a, l, { text: 'Why?' }), calls.at(-1).prompt.includes('the best of it')], ['done', 'done', true]);
  ok(!JSON.stringify((await a.ms('GET', `/letters/${l.id}`)).letter).includes('"own"'));
  standIn({ talking: () => { throw new Error('The line is down.'); } }); equal(await say(a, l, { text: 'A question about the weathercock.' }), 'stopped'); calls = standIn(); equal([await say(a, l), calls[0].prompt.includes('weathercock')], ['done', false]);
});

await end();
