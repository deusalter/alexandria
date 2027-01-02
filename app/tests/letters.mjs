// Having your pages read: who is told what, that every remark stands on words of the page, that a reading goes on where it was
// stopped, and that no word of yours is ever touched. What you close: letters-closed.mjs. The agent is a stand-in.
import fs from 'node:fs';
import path from 'node:path';
import { deepStrictEqual as equal, ok } from 'node:assert';
import { setExclusion } from '../server/memory/index.mjs';
import { bothPoetics, oneLetter } from '../server/readers/both.mjs';
import { countOf, inWords, measure } from '../server/readers/measure.mjs';
import { letterPrompt } from '../server/readers/prompts.mjs';
import { answerFrom, byWords, corrected, notInPages, placeOf, readingFrom, settled, sides, trials, tried } from '../server/readers/reading.mjs';
import { nearAndFar, OLD_ONES } from '../server/readers/touchstones.mjs';
import { ONE, LOVED, READING, check, until, open, standIn, steps, end } from './helpers/letters.mjs';

// ---------- what comes back is made safe ----------

await check('a quotation is found whatever its marks, and one that is not there is no remark', () => {
  const P = [{ n: 1, text: 'He didn’t *quite* go. — The sea was there.' }, { n: 2, text: 'The sea was there again, and he had not gone.' }];
  equal([placeOf(P, '"didn\'t quite go."', 1), placeOf(P, 'The sea … he had not', 2), placeOf(P, 'the sea was there again', 1)?.p, placeOf(P, 'nowhere at all', 1)], [{ p: 1, from: 3, to: 21 }, { p: 2, from: 0, to: 39 }, 2, null]);
  const r = readingFrom('Here it is:\n```json\n' + JSON.stringify({ ...READING, remarks: [{ p: 1, quote: 'sea was', kind: 'works', says: 'x y', rests_on: 'heaven' }, { p: 1, quote: 'sea was', kind: 'bad', says: 'z' }] }) + '\n```', P);
  equal([r.remarks.length, r.remarks[0].rests, readingFrom('No.', P), readingFrom({ bet: 'x' }, P)], [1, 'guess', null, null]);
});
await check('what the doubter drops is gone, what it missed is added, and what a letter proposes it cannot strike', () => {
  const P = [{ n: 1, text: 'One two three four five six.' }], r = { remarks: [{ p: 1, from: 0, to: 3, quote: 'One', kind: 'works', says: 'a' }, { p: 1, from: 4, to: 7, quote: 'two', kind: 'less', says: 'b' }], possibility: { says: 'p', cost: 'c' }, kin: { work: 'w', says: 's' }, bet: 'old', standing: 'old' };
  const s = settled(r, { remarks: [{ id: 1, verdict: 'dropped', why: 'no' }, { id: 2, verdict: 'sharper', says: 'B' }], possibility: { verdict: 'dropped' }, kin: 'dropped', bet: 'new', missed: { p: 1, quote: 'five six', kind: 'more', says: 'd' } }, P);
  equal([s.remarks.map((x) => x.says), s.dropped.map((x) => x.why), s.possibility, s.kin, s.bet, s.standing], [['B', 'd'], ['no'], { says: 'p', cost: 'c' }, null, 'new', 'old']);
});
await check('what the doubter threw out does not come back as the chief thing, and a letter asks for nothing no note asks for', () => {
  const P = [{ n: 1, text: 'One two three.' }], r = { remarks: [{ p: 1, from: 0, to: 3, quote: 'One', kind: 'fails', says: 'a' }, { p: 1, from: 4, to: 7, quote: 'two', kind: 'works', says: 'b' }], chief: 'Mend one.', bet: 'b', standing: 's', possibility: null, kin: null };
  const won = settled(r, { remarks: [{ id: 1, verdict: 'dropped', why: 'no' }], chief: 'It lives by two.' }, P), not = settled(r, { remarks: [], chief: null }, P);
  equal([won.chief, not.chief], ['It lives by two.', 'Mend one.']);
  const asked = (reading) => /No remark in your notes asks for a change/.test(letterPrompt({ paragraphs: P, reading }));
  equal([asked(won), asked(not), ...['works', 'open', 'more', 'less', 'fails'].map((kind) => asked({ remarks: [{ kind }] }))], [true, false, true, true, false, false, false]);
});
await check('the letter is put right only where its words stand once, and what it quotes is looked up', () => {
  const c = corrected('The sea is red. The sea is wide.\n\nIt is over now.', { places: [{ words: 'The sea is red.', instead: 'The sea is grey.', why: 'w' }, { words: 'The sea is', instead: 'x', why: 'twice' }, { words: 'It is over now.', instead: '', why: 'gone' }] });
  equal([c.letter, c.changed.length], ['The sea is grey. The sea is wide.', 2]);
  equal(notInPages('He says “the sea is always red tonight” and “the sea was there”.', [{ n: 1, text: 'And the sea was there.' }]), ['the sea is always red tonight']);
});
await check('what an editor calls by a number is called by its first words, unless the pages count themselves', () => {
  const P = [{ n: 1, text: '*The* sea was there, and it was red.' }, { n: 2, text: 'Seven.' }, { n: 3, text: 'In paragraph 2 of the act it says [4].' }];
  equal([byWords('Paragraph 1 opens late; [2] is short. In paragraphs 1 and 2 nothing moves.', P), byWords('See paragraph 2, and [4], and paragraph 9.', P)],
    ['The paragraph “The sea was there, and …” opens late; “Seven” is short. In the paragraphs “The sea was there, and …” and “Seven” nothing moves.', 'See paragraph 2, and [4], and paragraph 9.']);
  equal(answerFrom({ says: 'Paragraph 2 holds.' }, P).says, 'The paragraph “Seven” holds.');
  equal(corrected('It all holds here.', { places: [{ words: 'It all holds here.', instead: 'Paragraph 2 holds alone.', why: 'w' }] }, P).letter, 'The paragraph “Seven” holds alone.');
});
await check('a plain slip follows the letter in a P.S., only when both places say it and no letter has named it', () => {
  const P = [{ n: 1, text: 'There are two long windows in the hall.' }, { n: 2, text: 'I pulled down the blinds of the three long windows. Nothing else was done.' }], ps = 'You have “two long windows” early on, and later “the three long windows”.';
  const slip = (more) => ({ places: [], slips: [{ one: 'two long windows', other: 'the three long windows', ps, ...more }] }), of = (raw, before) => corrected('It holds.', raw, P, before).letter;
  equal(corrected('You say “two long windows”, and “three long windows” in the evening.', slip(), P).letter, 'You say “two long windows”, and “three long windows” in the evening.', 'The letter has said it itself');
  equal([of(slip()), of(slip({ other: 'the four long windows' })), of(slip({ ps: 'The windows do not agree.' })), of(slip({ other: 'two long windows' })), of(slip(), `P.S. ${ps}`), corrected('It holds.', slip()).letter], [`It holds.\n\nP.S. ${ps}`, 'It holds.', 'It holds.', 'It holds.', 'It holds.', 'It holds.']);
});
await check('a possibility can be made better or changed for another, with what it puts at risk', () => {
  const P = [{ n: 1, text: 'One two.' }], r = { remarks: [], possibility: { says: 'p', cost: 'c' }, kin: null, bet: 'b', standing: 's' }, of = (possibility) => settled(r, { remarks: [], possibility }, P).possibility;
  equal([of({ verdict: 'sharper', says: 'q' }), of({ verdict: 'other', says: 'q', cost: 'd' }), of({ verdict: 'other', says: 'q' }), of({ verdict: 'stands' }), of(null)], [{ says: 'q', cost: 'c' }, { says: 'q', cost: 'd' }, { says: 'q', cost: '' }, r.possibility, r.possibility]);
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

await check('a cut is tried in its place: whole sentences with the words and without them, and a sign in the pages', () => {
  const pages = [{ n: 3, text: 'He came in. The sea, grey and endless as sorrow, lay down. He sat.' }, { n: 4, text: 'Nobody spoke. Nobody ever does. The lamp went out.' }, { n: 5, text: 'Then it was day. He left.' }];
  const cut = (from, to, kind = 'less') => ({ p: 3, quote: 'He came in.', kind, says: 'Too long.', rests_on: 'page', take: { from, to } });
  const of = (...remarks) => { const r = readingFrom({ bet: 'Something given up.', standing: 'It is won.', remarks }, pages); return { r, ...trials(r, pages) }; };
  const one = of(cut('grey and endless', 'as sorrow'), cut('Nobody ever does', 'ever does.'));
  equal(one.places.map((p) => [p.ids, p.longer, p.shorter]), [[[0], 'The sea, grey and endless as sorrow, lay down.', 'The sea lay down.'], [[1], 'Nobody ever does.', '']]);
  equal(one.pages.map((p) => p.text), ['He came in. [place 1] He sat.', 'Nobody spoke. [place 2] The lamp went out.', 'Then it was day. He left.']);
  const far = of(cut('He sat', 'Nobody spoke.'), cut('grey and', 'as sorrow,'), cut('The sea', 'The sea,')); equal(far.places.map((p) => [p.ids, p.shorter]), [[[2, 1], 'lay down.'], [[0], '']]);
  equal(far.pages.map((p) => p.text), ['He came in. [place 1] [place 2] Nobody ever does. The lamp went out.', 'Then it was day. He left.']);
  // Praise takes nothing out, and neither does a place that is not there.
  equal(of(cut('He sat', 'He sat', 'works'), cut('He stood', 'up.')).places, []);
  // Which version stands first goes back and forth; where the words are missed the remark goes, and without an answer only the cut does.
  equal(sides(one.places).map((s) => s.A.length > s.B.length), [true, false]);
  const end = (better) => tried(one.r, { places: [{ n: 1, longer_has: 'the grey', better: better[0] }, { n: 2, longer_has: 'nothing', better: better[1] }] }, one.places);
  equal([end('AA'), end('BB'), end('A '), tried(one.r, 'Hm.', one.places)].map((x) => [x.remarks.map((r) => Boolean(r.take)), x.dropped.length]), [[[true], 1], [[true], 1], [[false], 1], [[false, false], 0]]);
  equal(end('AA').dropped[0].why.endsWith('better with them: the grey'), true);
  // Words that stand twice: the ones at the remark are meant, and the end is looked for behind the beginning.
  const bell = [{ n: 1, text: 'The bell rang twice. He waited by the iron stove. The bell rang twice, like a forgotten coin in eternity.' }, { n: 2, text: 'She said nothing at all when he arrived, and then she added a grand hollow speech about time that said nothing at all' }];
  const twice = (p, quote, from, to) => trials(readingFrom({ bet: 'Something given up.', standing: 'It is won.', remarks: [{ p, quote, kind: 'less', says: 'Too long.', rests_on: 'page', take: { from, to } }] }, bell), bell).places.map((x) => [x.longer, x.shorter]);
  equal(twice(1, 'like a forgotten coin in eternity', 'The bell rang twice', 'coin in eternity.'), [['The bell rang twice, like a forgotten coin in eternity.', '']]);
  equal(twice(2, 'a grand hollow speech', 'and then she added', 'said nothing at all'), [[bell[1].text, 'She said nothing at all when he arrived,']]);
  // Where no spaces are written, a sentence ends at its sign.
  const moon = [{ n: 1, text: '彼は来た。海は灰色で、悲しみのように果てしなく、横たわっていた。「もう遅い。」彼は座った。' }], night = trials(readingFrom({ bet: 'Something given up.', standing: 'It is won.', remarks: [{ p: 1, quote: '悲しみのように', kind: 'less', says: 'Too long.', rests_on: 'page', take: { from: '悲しみのように', to: '果てしなく、' } }] }, moon), moon);
  equal([night.places.map((x) => [x.longer, x.shorter]), night.pages[0].text], [[['海は灰色で、悲しみのように果てしなく、横たわっていた。', '海は灰色で、横たわっていた。']], '彼は来た。[place 1]「もう遅い。」彼は座った。']);
});

await check('words are counted where none are parted by spaces', () => {
  equal([countOf('He came in, twice.'), countOf(''), countOf('彼は来た。海は灰色で、果てしなく横たわっていた。') > 8, countOf('海'.repeat(3) + ' and two') >= 3], [4, 0, true, true]);
});

// ---------- a whole reading ----------

await check('a reading goes through five hands, and each remark stands at its words', async () => {
  const a = await open(), calls = standIn(), was = [1, 2].map((n) => fs.readFileSync(a.file(n)));
  const plan = await a.ms('POST', '/letters/plan', { agent: 'claude', about: { chapters: [1] } });
  const l = await a.read();
  equal([steps(calls), plan.calls, l.state, l.made, l.problem ?? null], ['cold reading doubting writing checking', 6, 'done', 5, null]);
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
await check('no cut is asked for that was not tried; where the words are missed, the remark goes', async () => {
  const a = await open(), cuts = { ...READING, remarks: [{ ...READING.remarks[0], take: { from: 'like a forgotten coin', to: 'purse of eternity' } }, { ...READING.remarks[2], take: { from: 'We all took it', to: 'for patience,' } }] };
  const both = (moon, patience) => ({ reading: () => cuts, doubting: () => ({ remarks: [] }), trying: () => ({ places: [{ n: 1, longer_has: 'the father’s word', better: patience }, { n: 2, longer_has: 'nothing', better: moon }] }) });
  let calls = standIn(both('A', 'A')), l = await a.read(); const of = (step) => calls.find((c) => c.step === step)?.prompt || '';
  equal([l.state, steps(calls), l.made], ['done', 'cold reading doubting trying writing checking', 6]);
  equal([l.reading.remarks.map((r) => [r.quote, r.take]), l.reading.dropped.map((d) => /better with them: the father’s word/.test(d.why))], [[['like a forgotten coin in the purse of eternity', undefined]].map(([q]) => [l.reading.remarks[0].quote, undefined]), [true]]);
  const pages = of('trying').split('The places:')[0]; equal([/\[place 1\]/.test(pages), /\[place 2\]/.test(pages), pages.includes('forgotten coin'), pages.includes('We all took it')], [true, true, false, false]);
  equal([of('trying').includes('A: The moon hung over the yard.\nB: The moon hung over the yard like a forgotten coin'), /"take"/.test(of('writing')), of('writing').includes('This is too long.')], [true, true, false]);
  calls = standIn(both('even', 'B')); l = await a.read(); equal([l.reading.remarks.length, /"from": "We all took it"/.test(of('writing')), /"from": "like a forgotten coin"/.test(of('writing'))], [2, true, false]);
  // Broken off in the trial, it goes on with the trial.
  standIn({ ...both('A', 'A'), trying: () => { throw new Error('The line is down.'); } }); l = await a.read(); equal(l.state, 'stopped');
  calls = standIn(both('A', 'A')); await a.ms('POST', `/letters/${l.id}/go-on`); l = await a.done(l.id); equal([l.state, steps(calls), l.reading.remarks.length], ['done', 'trying writing checking', 1]);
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

await check('small things: odd quotations, a reason put differently, a damaged list, two at the same time', async () => {
  equal([placeOf([{ n: 1, text: 'Hello world here.' }], '***', 1), placeOf([{ n: 1, text: 'İstanbul is bright today.' }], 'bright', 1)], [null, { p: 1, from: 12, to: 18 }]); equal(corrected('İstanbul is bright today.', { places: [{ words: 'bright today.', instead: 'dark tonight.', why: 'x' }] }).letter, 'İstanbul is dark tonight.');
  const t = (at) => ({ id: 'l-2027-01-01-abcdef', date: '1', agent: 'claude', state: 'done', at, rests: [{ kind: 'chapter', ref: at }], talk: [{ id: 't', at, by: 'claude', state: 'running', text: '' }] }); equal(oneLetter(t('1'), t('2')), oneLetter(t('2'), t('1'))); equal(oneLetter(t('1'), t('2')).rests.length, 2);
  const a = await open(); standIn(); const l = await a.read(), meant = async (says) => { await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'meant', says }); return (await a.ms('GET', '/poetics')).entries.map((e) => e.says); }; equal([await meant('One.'), await meant('Two.')], [['One.'], ['Two.']]);
  fs.writeFileSync(path.join(a.at, 'poetics.json'), '["mine"]'); await a.ms('POST', '/poetics', { says: 'Three.' }); equal((await a.ms('GET', '/poetics')).entries.map((e) => e.says), ['Three.']); ok(fs.readdirSync(path.join(a.dir, '.trash'), { recursive: true }).some((f) => /poetics/.test(f)), 'the other one is in the trash');
  const go = []; standIn({ cold: () => new Promise((r) => go.push(() => r({ going_on: 'x', who: 'y', moments: [], expect: '' }))) }); const all = await Promise.all([1, 2, 3, 4].map(() => a.ask({ cold: true }))); equal(all.map((r) => r.status).sort(), [202, 202, 409, 409]); await until(() => go.length === 2, 'two are at work'); go.forEach((f) => f()); equal((await a.ms('GET', '/letters')).letters.length, 3, 'nothing is left behind by the others');
});

await end();
