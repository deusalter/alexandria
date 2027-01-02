// Having your pages read: who is told what, that every remark stands on words of the page, that a reading goes on where it was
// stopped, that what you close stays closed, and that no word of yours is ever touched. The agent is a stand-in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deepStrictEqual as equal, ok } from 'node:assert';
import { resetConversationRunner, setConversationRunner } from '../server/agents.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { bothPoetics, oneLetter } from '../server/readers/both.mjs';
import { inWords, measure } from '../server/readers/measure.mjs';
import { answerFrom, corrected, notInPages, placeOf, readingFrom, settled } from '../server/readers/reading.mjs';
import { nearAndFar, OLD_ONES } from '../server/readers/touchstones.mjs';

const MS = 'ms-the-salt-road', root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-letters-')), servers = [];
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + ': ' + String(e.message).replace(/\s+/g, ' ').slice(0, 600)); } finally { resetConversationRunner(); } };
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { const got = await fn(); if (got) return got; await new Promise((r) => setTimeout(r, 15)); } throw new Error('never: ' + what); };

const ONE = `# The pour

My father used to say waiting. We all took it for patience, and it was not patience, it was the name of the thing between the core and the cope.

I counted seven. There are eight. <!-- the vent is Lorn's fault --> I counted them again with my lips moving.

The moon hung over the yard like a forgotten coin in the purse of eternity.

Put your face down here, Lorn said. It is only slow.`;
const TWO = 'The cart came on Tuesday and nobody had swept the yard.\n\nLorn sat on the wheel and ate an onion, and would not say whose it was.';

async function open({ texts = [ONE, TWO], book = false } = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS);
  await ensureArchiveLayout(dir);
  fs.mkdirSync(at, { recursive: true });
  const chapters = texts.map((text, i) => { const file = `0${i + 1}-c${i + 1}.md`; fs.writeFileSync(path.join(at, file), text); return { id: `${MS}/0${i + 1}`, n: i + 1, title: ['The pour', 'The cart', 'The third'][i], file, ...(i === 0 && { summary: 'Lorn must be seen kneeling before anyone is afraid.' }) }; });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Road', kind: 'novel', chapters }));
  if (book) {
    const its = path.join(dir, 'books', 'w-tide');
    fs.mkdirSync(path.join(its, 'text'), { recursive: true });
    fs.writeFileSync(path.join(its, 'meta.json'), JSON.stringify({ id: 'w-tide', title: 'The Tide', author: 'A. Writer', texts: ['t-tide-1'] }));
    fs.writeFileSync(path.join(its, 'text', '001.json'), JSON.stringify({ id: 't-tide-1', workId: 'w-tide', n: 1, title: 'One', blocks: [{ type: 'p', text: LOVED }, { type: 'p', text: 'Another paragraph.' }] }));
  }
  const srv = await startServer({ archiveDir: dir, port: 0 }), base = `http://127.0.0.1:${srv.port}`;
  servers.push(srv);
  const api = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) }); return { status: r.status, ...(await r.json()) }; };
  const ms = (method, url, body) => api(method, `/api/manuscripts/${MS}${url}`, body);
  const done = (id) => until(async () => { const { letter } = await ms('GET', `/letters/${id}`); return letter.state !== 'running' && letter; }, 'the letter is finished');
  return { dir, at, api, ms, done, file: (n) => path.join(at, `0${n}-c${n}.md`), ask: (more = {}) => ms('POST', '/letters', { agent: 'claude', about: { chapters: [1] }, ...more }), read: async (more) => { const r = await ms('POST', '/letters', { agent: 'claude', about: { chapters: [1] }, ...more }); equal(r.status, 202, JSON.stringify(r)); return done(r.letter.id); } };
}
const PLAIN = 'There is one thing only that I would look at again before anything else, and it is how these pages begin, because whoever comes to them has to cross a good deal of ground there before anybody speaks, and I am not sure that you want it to be crossed so slowly or so much alone.';
const LOVED = 'The tide that night came in under the houses and lifted them, one after another, the way you lift a sleeping child to put a sheet under it, and not one of the people in the houses knew until morning that they had been carried, and by then they were somewhere else, and it looked the same.';

// ---------- the stand-in ----------

const READING = {
  seen: [{ quote: 'I counted seven. There are eight.', what: 'The second sentence is in the present.' }],
  bet: 'They give up suspense for the grammar of a trade.', laws: [{ law: 'Every claim is measured in fingers.', quote: 'between the core and the cope' }], standing: 'The bet is won but for one sentence.',
  remarks: [
    { p: 4, quote: 'like a forgotten coin in the purse of eternity', kind: 'fails', says: 'A second voice, grander than the teller.', against: 'It may be put on.', rests_on: 'page' },
    { p: 3, quote: '“I counted seven. There are eight.”', kind: 'works', says: 'The shortfall comes without a cry.', rests_on: 'page' },
    { p: 2, quote: 'it was not patience', kind: 'less', says: 'This is too long.', rests_on: 'guess' },
    { p: 2, quote: 'words that stand nowhere in it', kind: 'less', says: 'This is about nothing.', rests_on: 'page' },
  ],
  chief: 'The moon is not the teller’s.', possibility: { says: 'Stay longer with the last vent.', cost: 'The pour loses its haste.' }, kin: null, question: 'Did you mean the moon?',
};
const LETTER = 'You let the trade do the grieving, and it can. The one false thing is “a forgotten coin in the purse of eternity”, which nobody in that yard would say.\n\nThe eighth vent is the third thing here. Leave “It is only slow” alone. I would like to know what the hands are doing while the last vent cannot be settled, and how long you can bear to stay there.\n\nDid you mean the moon?';
const stepOf = (prompt) => (/^You are reading something for the first time/.test(prompt) ? 'cold' : /^You are .*reading unpublished pages/.test(prompt) ? 'reading' : /^Somebody has read these pages/.test(prompt) ? 'doubting' : /^You are .*You have read somebody/.test(prompt) ? 'writing' : /^Here are some pages, and a letter/.test(prompt) ? 'checking' : /^You are .*You wrote to somebody/.test(prompt) ? 'talking' : 'other');
function standIn(more = {}) {
  const calls = [];
  const says = {
    cold: () => ({ going_on: 'Somebody is pouring a bell.', who: 'A founder, I think.', moments: [{ p: 3, quote: 'There are eight', state: 'struck', says: 'I counted with the teller.' }], expect: 'The last vent.', stays: 'The face going down to the clay.', about: 'Waiting.' }),
    reading: () => READING,
    doubting: () => ({ remarks: [{ id: 1, rule: 'A teller keeps to one voice.', verdict: 'stands', why: 'The next sentence is plain.' }, { id: 2, verdict: 'sharper', why: 'More can be said.', says: 'The tense moves, and the missing one is missing now.' }, { id: 3, rule: 'Short is better.', verdict: 'dropped', why: 'It would spoil the other passages.' }], bet: null, possibility: { verdict: 'stands', why: 'It is theirs.' }, kin: null, standing: null, missed: null }),
    writing: () => LETTER,
    checking: () => ({ places: [{ words: 'The eighth vent is the third thing here.', why: 'Counted wrongly.', instead: 'The eighth vent comes last.' }, { words: 'Not in the letter at all.', why: 'x', instead: 'y' }] }),
    talking: () => ({ brought: 'insistence', new: null, words: '', stand: 'held', says: 'I still hear two voices there.', meant: null, remark: 'withdrawn' }),
    ...more,
  };
  setConversationRunner(async (o) => { const step = stepOf(o.prompt); calls.push({ step, ...o }); const got = await says[step](o, calls.filter((c) => c.step === step).length); return typeof got === 'string' ? got : JSON.stringify(got); });
  return calls;
}
const steps = (calls) => calls.map((c) => c.step).join(' ');

// ---------- what comes back is made safe ----------

await check('a quotation is found whatever its marks, and one that is not there is no remark', () => {
  const P = [{ n: 1, text: 'He didn’t *quite* go. — The sea was there.' }, { n: 2, text: 'The sea was there again, and he had not gone.' }];
  equal([placeOf(P, '"didn\'t quite go."', 1), placeOf(P, 'The sea … he had not', 2), placeOf(P, 'the sea was there again', 1)?.p, placeOf(P, 'nowhere at all', 1)], [{ p: 1, from: 3, to: 21 }, { p: 2, from: 0, to: 39 }, 2, null]);
  const r = readingFrom('Here it is:\n```json\n' + JSON.stringify({ ...READING, remarks: [{ p: 1, quote: 'sea was', kind: 'works', says: 'x y', rests_on: 'heaven' }, { p: 1, quote: 'sea was', kind: 'bad', says: 'z' }] }) + '\n```', P);
  equal([r.remarks.length, r.remarks[0].rests, readingFrom('No.', P), readingFrom({ bet: 'x' }, P)], [1, 'guess', null, null]);
});
await check('what the doubter drops is gone, and what it missed is added', () => {
  const P = [{ n: 1, text: 'One two three four five six.' }], r = { remarks: [{ p: 1, from: 0, to: 3, quote: 'One', kind: 'works', says: 'a' }, { p: 1, from: 4, to: 7, quote: 'two', kind: 'less', says: 'b' }], possibility: { says: 'p', cost: 'c' }, kin: { work: 'w', says: 's' }, bet: 'old', standing: 'old' };
  const s = settled(r, { remarks: [{ id: 1, verdict: 'dropped', why: 'no' }, { id: 2, verdict: 'sharper', says: 'B' }], possibility: { verdict: 'dropped' }, kin: 'dropped', bet: 'new', missed: { p: 1, quote: 'five six', kind: 'more', says: 'd' } }, P);
  equal([s.remarks.map((x) => x.says), s.dropped.map((x) => x.why), s.possibility, s.kin, s.bet, s.standing], [['B', 'd'], ['no'], null, null, 'new', 'old']);
});
await check('the letter is put right only where its words stand once, and what it quotes is looked up', () => {
  const c = corrected('The sea is red. The sea is wide.\n\nIt is over now.', { places: [{ words: 'The sea is red.', instead: 'The sea is grey.', why: 'w' }, { words: 'The sea is', instead: 'x', why: 'twice' }, { words: 'It is over now.', instead: '', why: 'gone' }] });
  equal([c.letter, c.changed.length], ['The sea is grey. The sea is wide.', 2]);
  equal(notInPages('He says “the sea is always red tonight” and “the sea was there”.', [{ n: 1, text: 'And the sea was there.' }]), ['the sea is always red tonight']);
});
await check('an editor is not moved by insistence', () => equal([answerFrom({ brought: 'insistence', stand: 'held', says: 'No.', meant: 'x', remark: 'withdrawn' }), answerFrom('nothing')], [{ brought: 'insistence', stand: 'held', says: 'No.', meant: null, remark: 'stays' }, null]));
await check('prose is measured, and remarks are tried against passages that go differently', () => {
  const m = measure([{ n: 1, text: 'He went and he sat and he looked and he slept. He woke.' }]);
  equal([m.sentences.map((s) => s.words), /^13 words in 2 sentences/.test(inWords(m))], [[11, 2], true], JSON.stringify([m.sentences, inWords(m)]));
  const two = nearAndFar('He went. He sat. He slept. He woke. It rained. He left.', OLD_ONES.map((s) => ({ ...s, by: s.from })));
  ok(two.length === 2 && two[0].from !== two[1].from);
});
await check('two computers: everything said on either stays, the last decision counts, what was taken out stays out', () => {
  const base = { id: 'l-2027-01-01-abcdef', date: '1', agent: 'claude', state: 'done', at: '2', talk: [{ id: 't1', at: '3', by: 'you', text: 'a' }], reading: { remarks: [{ id: 'r1', state: 'open' }] } };
  const a = { ...structuredClone(base), seen: true, talk: [...base.talk, { id: 't2', at: '5', by: 'you', text: 'b' }] }, b = structuredClone(base); b.reading.remarks[0] = { id: 'r1', state: 'left', set: '4' }; b.talk.push({ id: 't3', at: '4', by: 'you', text: 'c' });
  const ab = oneLetter(a, b); equal([ab.talk.map((t) => t.id), ab.reading.remarks[0].state, ab.seen, JSON.stringify(ab) === JSON.stringify(oneLetter(b, a)), oneLetter(a, { ...b, date: '9' })], [['t1', 't3', 't2'], 'left', true, true, null]);
  const p = bothPoetics({ entries: [{ id: 'm-1', date: '1', says: 'x' }, { id: 'm-2', date: '2', says: 'y' }] }, { entries: [{ id: 'm-1', date: '1', changed: '3', gone: true }, { id: 'm-3', date: '3', says: 'z' }] });
  equal(p.entries.map((e) => [e.id, Boolean(e.gone)]), [['m-1', true], ['m-2', false], ['m-3', false]]);
});

// ---------- a whole reading ----------

await check('a reading goes through five hands, and each remark stands at its words', async () => {
  const a = await open(), calls = standIn(), was = [1, 2].map((n) => fs.readFileSync(a.file(n)));
  const plan = await a.ms('POST', '/letters/plan', { agent: 'claude', about: { chapters: [1] } });
  const l = await a.read();
  equal([steps(calls), plan.calls, l.state, l.made, l.problem ?? null], ['cold reading doubting writing checking', 5, 'done', 5, null]);
  equal(l.reading.remarks.map((r) => [r.kind, r.place.words, r.n, r.there]), [['fails', 'like a forgotten coin in the purse of eternity', 1, true], ['works', 'I counted seven. There are eight.', 1, true]]);
  equal([l.reading.remarks[1].says, l.reading.dropped.map((d) => d.says), l.loose], ['The tense moves, and the missing one is missing now.', ['This is too long.'], []]);
  ok(l.letter.includes('The eighth vent comes last.') && !l.letter.includes('third thing'), l.letter);
  const list = (await a.ms('GET', '/letters')).letters;
  equal([list.length, list[0].seen, list[0].remarks.map((r) => ONE.slice(r.at, r.at + 9))], [1, false, ['like a fo', 'I counted']]);
  equal([(await a.ms('POST', `/letters/${l.id}/seen`)).letter.seen, (await a.ms('GET', '/letters')).letters[0].seen], [true, true]);
  equal([1, 2].map((n) => fs.readFileSync(a.file(n))), was, 'not a byte of yours is changed');
});
await check('the stranger is told nothing, the editor what the book is after, and nobody your notes to yourself', async () => {
  const a = await open(), calls = standIn();
  await a.ms('POST', '/poetics', { says: 'Grief is only ever shown as work.' });
  await a.read({ ask: 'Is the father too wise?' });
  const of = (step) => calls.find((c) => c.step === step).prompt;
  for (const c of calls) ok(!c.prompt.includes('Lorn\'s fault') && !c.prompt.includes('<!--'), `a note to yourself went out with ${c.step}`);
  for (const secret of ['Grief is only ever', 'The Salt Road', 'Lorn must be seen kneeling', 'too wise', 'The cart']) { ok(!of('cold').includes(secret), 'the stranger was told: ' + secret); ok(of('reading').includes(secret), 'the editor was not told: ' + secret); }
  ok(of('doubting').includes('Grief is only ever') && of('doubting').includes('pebbles') || of('doubting').includes('emptied for sleep') || of('doubting').includes('Tom Sawyer') || of('doubting').includes('oblivion shares'), 'remarks are tried against other prose');
  ok(!of('reading').includes('Tom Sawyer') && !of('reading').includes('oblivion shares'), 'the editor is not shown them as something loved');
  const sent = fs.readFileSync(path.join(a.dir, 'privacy', 'outbound.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  equal([sent.length, sent.every((s) => s.purpose === 'letter' && s.items.some((i) => i.text.includes('between the core')))], [5, true], 'all that went out is written down');
});
await check('a cold reading ends after the stranger', async () => {
  const a = await open(), calls = standIn(), l = await a.read({ cold: true });
  equal([steps(calls), l.state, l.moments.map((m) => [m.place.words, m.state]), l.account.stays, l.letter ?? null], ['cold', 'done', [['There are eight', 'struck']], 'The face going down to the clay.', null]);
});
await check('passages you marked go to the editor as what you love, and never to the stranger', async () => {
  const a = await open({ book: true });
  const mark = await a.api('POST', '/api/annotations', { textId: 't-tide-1', block: 't-tide-1:1', start: 0, end: 48, quote: LOVED.slice(0, 48), kind: 'note', note: 'this' });
  ok(mark.annotation, JSON.stringify(mark));
  let calls = standIn(); await a.read();
  const has = (step) => calls.filter((c) => c.step === step).map((c) => c.prompt.includes('the way you lift a sleeping child'));
  equal([has('cold'), has('reading'), has('doubting'), has('writing')], [[false], [true], [true], [false]]);
  await setExclusion(a.dir, 'w-tide', true); calls = standIn(); await a.read(); equal(calls.some((c) => c.prompt.includes('sleeping child')), false, 'not from a private book');
});

// ---------- going on ----------

await check('stopped, it goes on where it was; written on since, it begins again', async () => {
  const a = await open(); let hold = true;
  let calls = standIn({ doubting: (o) => (hold ? new Promise((_, no) => o.signal.addEventListener('abort', () => no(new Error('ended')))) : { remarks: [] }) });
  const id = (await a.ask()).letter.id;
  await until(() => calls.some((c) => c.step === 'doubting'), 'the doubter is asked');
  const other = await a.ask({ about: { chapters: [2] } }); equal([other.status, (await a.ms('DELETE', `/letters/${id}`)).status], [202, 409]);
  await until(() => calls.filter((c) => c.step === 'doubting').length === 2, 'the other one is as far'); equal((await a.ms('POST', `/letters/${other.letter.id}/stop`)).status, 200);
  equal((await a.ms('POST', `/letters/${id}/stop`)).letter.state, 'stopped'); hold = false;
  calls = standIn({ doubting: () => ({ remarks: [] }) }); equal((await a.ms('POST', `/letters/${id}/go-on`)).status, 202); const l = await a.done(id);
  equal([steps(calls.filter((c) => c.prompt.includes('between the core'))), l.state, l.reading.remarks.length], ['doubting writing checking', 'done', 3]);
  // The other one: stopped after the stranger, and a word is added.
  const stops = standIn({ reading: () => { throw new Error('The line is down.'); } }); const two = await a.read(); equal([two.state, two.problem, steps(stops)], ['stopped', 'The line is down.', 'cold reading']);
  fs.writeFileSync(a.file(1), ONE + '\n\nAnd then it rose.'); calls = standIn(); await a.ms('POST', `/letters/${two.id}/go-on`); equal([(await a.done(two.id)).state, steps(calls)], ['done', 'cold reading doubting writing checking']);
});
await check('an answer that cannot be read is asked for once more, and then it says so', async () => {
  const a = await open(); let calls = standIn({ reading: (_, n) => (n === 1 ? 'I would rather not.' : READING) }); equal([(await a.read()).state, steps(calls)], ['done', 'cold reading reading doubting writing checking']);
  calls = standIn({ cold: () => 'Hm.' }); const l = await a.read(); equal([l.state, /no answer that can be read/.test(l.problem), calls.length], ['stopped', true, 2]);
});

// ---------- what you decide, and the next reading ----------

await check('what you call meant goes along from then on, and what you set aside is not said again', async () => {
  const a = await open(); standIn(); const l = await a.read(), [moon, seven] = l.reading.remarks;
  const settledOne = (await a.ms('PATCH', `/letters/${l.id}/remarks/${moon.id}`, { state: 'meant', says: 'The moon is the sermon speaking.' })).letter; equal(settledOne.reading.remarks[0].state, 'meant');
  await a.ms('PATCH', `/letters/${l.id}/remarks/${seven.id}`, { state: 'left' });
  equal((await a.ms('GET', '/poetics')).entries.map((e) => [e.kind, e.says, e.n, e.place.words]), [['meant', 'The moon is the sermon speaking.', 1, 'like a forgotten coin in the purse of eternity']]);
  fs.writeFileSync(a.file(1), ONE.replace('I counted them again with my lips moving.', 'I counted them again, and my lips moved as his had.'));
  const calls = standIn(); await a.read(); const p = calls.find((c) => c.step === 'reading').prompt;
  for (const s of ['The moon is the sermon speaking.', 'The writer: this is meant.', 'The writer set this aside.', 'The bet is won but for one sentence.', 'read then: I counted seven. There are eight. ', 'with my lips moving']) ok(p.includes(s), 'the editor was not told: ' + s);
  ok(!calls.find((c) => c.step === 'cold').prompt.includes('sermon'), 'the stranger was told'); ok(calls.find((c) => c.step === 'writing').prompt.includes('with my lips moving'), 'the letter can weigh the change');
  await a.ms('PATCH', `/letters/${l.id}/remarks/${moon.id}`, { state: 'open' }); equal((await a.ms('GET', '/poetics')).entries, [], 'taken back, it is meant no longer');
});
await check('you can say what the book is after, change it, and take it out', async () => {
  const a = await open(), e = (await a.ms('POST', '/poetics', { says: '  The river may speak only in the last book.  ', n: 2 })).entry; equal([e.says, e.n, e.kind, e.by], ['The river may speak only in the last book.', 2, 'meant', 'you']);
  equal((await a.ms('PATCH', `/poetics/${e.id}`, { says: 'The river never speaks.' })).entry.says, 'The river never speaks.'); equal((await a.ms('DELETE', `/poetics/${e.id}`)).ok, true);
  equal([(await a.ms('GET', '/poetics')).entries, (await a.ms('DELETE', `/poetics/${e.id}`)).status, (await a.ms('POST', '/poetics', { says: ' ' })).status], [[], 404, 400]); ok(!fs.readFileSync(path.join(a.at, 'poetics.json'), 'utf8').includes('river'), 'its words are gone');
});
await check('you answer a letter: insistence moves nothing, a reason may', async () => {
  const a = await open(); let calls = standIn(); const l = await a.read(), moon = l.reading.remarks[0].id, say = async (text, remark) => { const r = await a.ms('POST', `/letters/${l.id}/say`, { text, remark }); equal(r.status, 202, JSON.stringify(r)); return until(async () => { const x = (await a.ms('GET', `/letters/${l.id}`)).letter; return x.talk.at(-1).state !== 'running' && x; }, 'an answer'); };
  let x = await say('It is fine. Everybody liked it.', moon); equal([x.talk.map((t) => t.by), x.talk[1].stand, x.reading.remarks[0].state], [['you', 'claude'], 'held', 'open']);
  const p = calls.at(-1).prompt; for (const s of ['Everybody liked it.', 'You let the trade do the grieving', 'A second voice, grander', 'between the core']) ok(p.includes(s), 'missing: ' + s); ok(!p.includes('Lorn\'s fault'));
  calls = standIn({ talking: () => ({ brought: 'intention', new: 'It is a sermon.', stand: 'changed', says: 'Then let it be caught.', meant: 'The moon is the sermon speaking.', remark: 'withdrawn' }) });
  x = await say('The moon is the sermon Marta heard that morning.', moon); equal([x.talk.length, x.talk[3].meant, x.reading.remarks[0].state], [4, 'The moon is the sermon speaking.', 'withdrawn']); ok(calls.at(-1).prompt.includes('I still hear two voices there.'), 'what was said before goes along');
  equal((await a.ms('GET', '/poetics')).entries, [], 'only you write down what is meant');
});

// ---------- what is closed ----------

await check('a private chapter is not read, and one left out of this book is not either', async () => {
  const a = await open(), calls = standIn(); await setExclusion(a.dir, `${MS}/01`, true); equal([(await a.ask()).status, calls.length], [403, 0]);
  await a.read({ about: { chapters: [2] } }); ok(calls.filter((c) => /cold|reading/.test(c.step)).every((c) => !/The pour|between the core|seen kneeling/.test(c.prompt)), 'nothing of it goes along with the other');
  await setExclusion(a.dir, `${MS}/01`, false); await setBookLeftOut(a.dir, MS, { ref: `${MS}/01`, kind: 'chapter', label: 'The pour' }); const r = await a.ask(); equal([r.status, r.code], [409, 'left_out']);
});
await check('what you close after a letter does not go out again with it', async () => {
  const a = await open(); standIn(); const l = await a.read(); await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'meant', says: 'The forgotten coin in the purse of eternity is the sermon.' });
  fs.writeFileSync(a.file(1), ONE.replace('The moon hung over the yard like a forgotten coin in the purse of eternity.', '<!-- The moon hung over the yard like a forgotten coin in the purse of eternity. -->\n\nIt was dark.'));
  const calls = standIn({ reading: () => ({ ...READING, remarks: [READING.remarks[1]] }), doubting: () => ({ remarks: [] }), writing: () => LETTER.replace('“a forgotten coin in the purse of eternity”', 'one sentence') }); const two = await a.read();
  equal([two.state, calls.filter((c) => c.prompt.includes('purse of eternity')).map((c) => c.step)], ['done', []]);
  // And while it is being read: closed between two calls, the rest does not leave.
  const b = await open(), more = standIn({ cold: async (o) => { await setExclusion(b.dir, `${MS}/01`, true); return { going_on: 'x', who: 'y', moments: [], expect: '', stays: 'z' }; } }), cut = await b.read(); equal([cut.state, steps(more)], ['stopped', 'cold']);
});
await check('a place holds only words that may be read', async () => {
  const note = '<!-- Secretly: extraordinarily_long_name hidden in the cellar behind the wall -->', a = await open({ texts: [`${note} It was<!-- tiny --> fine. Nobody had asked.\n\n${note}\nThe yard was swept by nine.`, TWO] });
  let calls = standIn({ cold: () => ({ going_on: 'x', who: 'y', moments: [], expect: '', stays: 'z' }), reading: () => ({ ...READING, seen: [], laws: [], remarks: [{ p: 1, quote: 'It was fine.', kind: 'fails', says: 'Too little.', rests_on: 'page' }, { p: 2, quote: 'The yard was swept', kind: 'works', says: 'At last.', rests_on: 'page' }] }), doubting: () => ({ remarks: [] }), writing: () => PLAIN });
  const l = await a.read(); equal(l.reading.remarks.map((r) => r.place.words), ['It was', 'The yard was swept']);
  await a.ms('POST', `/letters/${l.id}/say`, { text: 'Why?', remark: 'r1' }); await until(() => calls.some((c) => c.step === 'talking'), 'an answer'); await until(async () => (await a.ms('GET', `/letters/${l.id}`)).letter.talk.at(-1).state !== 'running', 'it is there');
  calls = [...calls, ...standIn()]; await a.read(); ok(calls.every((c) => !/extraordinarily|Secretly|tiny/.test(c.prompt)), 'a note to yourself went along');
});
await check('what a letter rests on is looked at again before anything of it leaves', async () => {
  const say = async (a, id, remark) => { await a.ms('POST', `/letters/${id}/say`, { text: 'Does the opening work?', ...(remark && { remark }) }); return until(async () => { const { letter: x } = await a.ms('GET', `/letters/${id}`); return x.talk.at(-1).state !== 'running' && x.talk.at(-1).state; }, 'an answer'); };
  const tells = { reading: () => ({ ...READING, bet: 'After the theft at the abbey the pages slow down.', remarks: [] }), doubting: () => ({ remarks: [] }), writing: () => `After the theft at the abbey you slow down. ${PLAIN}` }, about = { chapters: [2] };
  for (const close of [(a) => setExclusion(a.dir, `${MS}/01`, true), (a) => setBookLeftOut(a.dir, MS, { ref: `${MS}/01`, kind: 'chapter', label: 'x' }), (a) => setBookLeftOut(a.dir, MS, { ref: 'kind:plan', kind: 'plan', label: 'x' })]) {
    const a = await open(); if (/plan/.test(String(close))) { const f = path.join(a.at, 'manuscript.json'), m = JSON.parse(fs.readFileSync(f, 'utf8')); m.chapters[1].summary = 'The cart must be late.'; fs.writeFileSync(f, JSON.stringify(m)); }
    let calls = standIn(tells); const l = await a.read({ about }); equal(l.state, 'done'); await close(a); calls = standIn(tells); equal([await say(a, l.id), steps(calls)], ['stopped', '']);
    await a.read({ about }); ok(calls.length === 5 && calls.every((c) => !(c.step === 'reading' && c.prompt.includes('abbey'))), 'the next reading is told nothing of it');
    // Stopped halfway, closed, and gone on with: it begins again, and nothing made before is used.
    const b = await open(); standIn({ ...tells, doubting: () => { throw new Error('The line is down.'); } }); const two = await b.read({ about }); equal(two.state, 'stopped'); await setExclusion(b.dir, `${MS}/01`, true);
    calls = standIn({ ...tells, reading: () => READING, writing: () => PLAIN }); await b.ms('POST', `/letters/${two.id}/go-on`); equal([(await b.done(two.id)).state, steps(calls), calls.some((c) => c.prompt.includes('abbey'))], ['done', 'cold reading doubting writing checking', false]);
  }
  // A remark that was settled, and whose words are a note to yourself by now.
  const a = await open(); standIn({ writing: () => PLAIN }); const l = await a.read(); await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'left' }); fs.writeFileSync(a.file(1), ONE.replace(/The moon hung.*\n/, (m) => `<!-- ${m.trim()} -->\n\nIt was dark.\n`));
  const calls = standIn(); equal([await say(a, l.id, 'r1'), steps(calls)], ['stopped', '']);
});
await check('what is closed while the pages are read is not told to whoever comes next', async () => {
  const LONG = Array.from({ length: 24 }, (_, i) => `Helena counted the steps to the landing for the ${i + 1}th time, ${'and the lamp went on burning beside the door '.repeat(10)}.`).join('\n\n');
  const a = await open({ texts: [LONG, LONG.replaceAll('Helena', 'Ivo')] }); let calls = standIn({ cold: async (_, n) => { if (n === 1) await setExclusion(a.dir, `${MS}/01`, true); return { going_on: 'Helena hid the key.', who: 'x', moments: [], expect: '' }; } });
  equal([(await a.read({ agent: 'antigravity', about: { chapters: [1, 2] } })).state, calls.length], ['stopped', 1]);
  const b = await open({ texts: [LONG] }); calls = standIn({ reading: () => ({ ...READING, seen: [], laws: [], remarks: [] }), doubting: () => ({ remarks: [] }), writing: async () => { await setExclusion(b.dir, `${MS}/01`, true); return PLAIN; } });
  equal((await b.read({ agent: 'antigravity' })).state, 'stopped'); ok(!calls.some((c) => c.step === 'checking')); ok(calls.find((c) => c.step === 'writing').prompt.includes('Helena counted'), 'with no remark the letter still has pages before it');
  // Left out while the stranger reads: the editor is told what may be told then.
  const c = await open(); calls = standIn({ cold: async () => { await setBookLeftOut(c.dir, MS, { ref: `${MS}/01`, kind: 'chapter', label: 'x' }); return { going_on: 'x', who: 'y', moments: [], expect: '', stays: 'z' }; } }); equal((await c.read({ about: { chapters: [2] } })).state, 'done'); ok(!calls.some((x) => x.prompt.includes('Put your face down')), 'the end of the chapter before');
});
await check('a passage you marked follows what you left out of its book and of this one', async () => {
  for (const [work, ref] of [['w-tide', 'kind:notes'], ['w-tide', 't-tide-1:1'], [MS, 'w-tide']]) {
    const a = await open({ book: true }); await a.api('POST', '/api/annotations', { textId: 't-tide-1', block: 't-tide-1:1', start: 0, end: 48, quote: LOVED.slice(0, 48), kind: 'note', note: 'this' });
    let calls = standIn(); const l = await a.read(); ok(calls.some((c) => c.prompt.includes('sleeping child')), 'it went along'); await setBookLeftOut(a.dir, work, { ref, kind: 'item', label: 'x' });
    calls = standIn(); await a.ms('POST', `/letters/${l.id}/say`, { text: 'Go on.' }); await until(async () => (await a.ms('GET', `/letters/${l.id}`)).letter.talk.at(-1).state === 'stopped', 'no answer'); await a.read(); ok(calls.length === 5 && !calls.some((c) => c.prompt.includes('sleeping child') || (c.step === 'reading' && c.prompt.includes('The bet is won'))), `${ref} is left out`);
  }
});
await check('a rule stays when its chapter is gone', async () => {
  const a = await open(); standIn(); await a.read({ about: { chapters: [1, 2] } }); await setExclusion(a.dir, `${MS}/01`, true); const f = path.join(a.at, 'manuscript.json'), m = JSON.parse(fs.readFileSync(f, 'utf8')); m.chapters.shift(); fs.writeFileSync(f, JSON.stringify(m)); fs.rmSync(a.file(1));
  const calls = standIn(); equal((await a.read({ about: { chapters: [2] } })).state, 'done'); ok(!calls.some((c) => c.step === 'reading' && c.prompt.includes('The bet is won but')), 'the earlier letter is not told');
});
await check('small things: odd quotations, a reason put differently, a damaged list, two at the same time', async () => {
  equal([placeOf([{ n: 1, text: 'Hello world here.' }], '***', 1), placeOf([{ n: 1, text: 'İstanbul is bright today.' }], 'bright', 1)], [null, { p: 1, from: 12, to: 18 }]); equal(corrected('İstanbul is bright today.', { places: [{ words: 'bright today.', instead: 'dark tonight.', why: 'x' }] }).letter, 'İstanbul is dark tonight.');
  const t = (at) => ({ id: 'l-2027-01-01-abcdef', date: '1', agent: 'claude', state: 'done', at, rests: [{ kind: 'chapter', ref: at }], talk: [{ id: 't', at, by: 'claude', state: 'running', text: '' }] }); equal(oneLetter(t('1'), t('2')), oneLetter(t('2'), t('1'))); equal(oneLetter(t('1'), t('2')).rests.length, 2);
  const a = await open(); standIn(); const l = await a.read(), meant = async (says) => { await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'meant', says }); return (await a.ms('GET', '/poetics')).entries.map((e) => e.says); }; equal([await meant('One.'), await meant('Two.')], [['One.'], ['Two.']]);
  fs.writeFileSync(path.join(a.at, 'poetics.json'), '["mine"]'); await a.ms('POST', '/poetics', { says: 'Three.' }); equal((await a.ms('GET', '/poetics')).entries.map((e) => e.says), ['Three.']); ok(fs.readdirSync(path.join(a.dir, '.trash'), { recursive: true }).some((f) => /poetics/.test(f)), 'the other one is in the trash');
  const go = []; standIn({ cold: () => new Promise((r) => go.push(() => r({ going_on: 'x', who: 'y', moments: [], expect: '' }))) }); const all = await Promise.all([1, 2, 3, 4].map(() => a.ask({ cold: true }))); equal(all.map((r) => r.status).sort(), [202, 202, 409, 409]); await until(() => go.length === 2, 'two are at work'); go.forEach((f) => f()); equal((await a.ms('GET', '/letters')).letters.length, 3, 'nothing is left behind by the others');
});


for (const s of servers) await s.close?.();
fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
