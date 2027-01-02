// Having your pages read: what you close stays closed, whenever you close it. The agent is a stand-in.
import fs from 'node:fs';
import path from 'node:path';
import { deepStrictEqual as equal, ok } from 'node:assert';
import { chooseRule } from '../server/agents/project-rules.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { paragraphsOf, placeIn } from '../server/readers/material.mjs';
import { MS, ONE, TWO, PLAIN, LOVED, READING, LETTER, check, until, open, standIn, steps, end } from './helpers/letters.mjs';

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
  const c = await open(); calls = standIn({ cold: async () => { await setBookLeftOut(c.dir, MS, { ref: `${MS}/01`, kind: 'chapter', label: 'x' }); return { going_on: 'x', who: 'y', moments: [], expect: '', stays: 'z' }; }, writing: () => PLAIN }); equal((await c.read({ about: { chapters: [2] } })).state, 'done'); ok(!calls.some((x) => x.prompt.includes('Put your face down')), 'the end of the chapter before');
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

// ---------- closed in the middle of it ----------

const answered = (a, id) => until(async () => { const { letter } = await a.ms('GET', `/letters/${id}`); return letter.talk.at(-1).state !== 'running' && letter.talk.at(-1).state; }, 'an answer');
const note = (a, n, words) => { const f = a.file(n), was = fs.readFileSync(f, 'utf8'); ok(was.includes(words)); fs.writeFileSync(f, was.replace(words, `<!-- ${words} -->`)); };
const A_STRANGER = { going_on: 'x', who: 'y', moments: [], expect: '', stays: 'z' }, NOTHING = { doubting: () => ({ remarks: [] }), writing: () => PLAIN };

await check('words you put into a note to yourself while the pages are read do not leave any more, and writing on stops nothing', async () => {
  for (const words of ['The moon hung over the yard like a forgotten coin in the purse of eternity.', 'It is only slow.', 'eternity']) {
    const a = await open(), calls = standIn({ cold: () => { note(a, 1, words); return A_STRANGER; } }); equal([(await a.read()).state, steps(calls)], ['stopped', 'cold'], words);
    const more = standIn(NOTHING), [l] = (await a.ms('GET', '/letters')).letters; await a.ms('POST', `/letters/${l.id}/go-on`); equal([(await a.done(l.id)).state, more.some((c) => c.prompt.includes(words))], ['done', false], words);
  }
  const b = await open(), calls = standIn({ ...NOTHING, cold: () => { fs.writeFileSync(b.file(1), ONE.replace('I counted seven.', 'I counted nine, and then again.') + '\n\nNobody answered. <!-- or did they -->'); return A_STRANGER; } }); equal([(await b.read()).state, steps(calls)], ['done', 'cold reading doubting writing checking']);
});
await check('a chapter that is still to come is looked at again when its turn comes', async () => {
  const LONG = (who) => Array.from({ length: 24 }, (_, i) => `${who} counted the steps to the landing for the ${i + 1}th time, ${'and the lamp went on burning beside the door '.repeat(10)}.`).join('\n\n');
  const a = await open({ texts: [LONG('Helena'), `${LONG('Ivo')}\n\nThe ferryman had drowned in March and no one told him.`] }), calls = standIn({ cold: (_, n) => { if (n === 1) note(a, 2, 'The ferryman had drowned in March and no one told him.'); return A_STRANGER; } });
  equal((await a.read({ agent: 'antigravity', about: { chapters: [1, 2] } })).state, 'stopped'); ok(!calls.some((c) => c.prompt.includes('ferryman')));
});
await check('an answer that is asked for a second time is asked about what may be read then', async () => {
  const a = await open(); standIn(); const l = await a.read(), calls = standIn({ talking: (_, n) => { if (n === 1) note(a, 1, 'Put your face down here, Lorn said.'); return 'Nothing that can be read.'; } });
  await a.ms('POST', `/letters/${l.id}/say`, { text: 'Does it open well?' }); equal([await answered(a, l.id), steps(calls)], ['stopped', 'talking']);
});
await check('a page that held as a rule, closed since: nothing of the letters it went into goes out again', async () => {
  const a = await open(), at = path.join(a.dir, 'memory', 'notes', 'The Salt Road'); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, 'Rules.md'), 'Vane is the magistrate, and nobody says it.\n'); fs.writeFileSync(path.join(a.at, 'belongs.json'), JSON.stringify({ folders: ['The Salt Road'] }));
  await chooseRule(a.dir, { work: MS, path: 'The Salt Road/Rules.md', mode: 'always' }); standIn({ reading: () => ({ ...READING, standing: 'The matter of Vane stays quiet.' }), writing: () => `Knowing about Vane changes how the bell reads. ${PLAIN}` });
  const l = await a.read(); ok(l.rests.some((r) => r.kind === 'note' && r.ref === 'note:The Salt Road/Rules.md'), JSON.stringify(l.rests)); let calls = standIn(); await a.ms('POST', `/letters/${l.id}/say`, { text: 'Go on.' }); equal([await answered(a, l.id), steps(calls)], ['done', 'talking'], 'while it is open');
  // Moved about, it is the same page. Closed, it is closed for whatever was made of it.
  await setExclusion(a.dir, 'note:The Salt Road/Rules.md', true); calls = standIn(NOTHING); await a.ms('POST', `/letters/${l.id}/say`, { text: 'Go on.' }); equal([await answered(a, l.id), steps(calls)], ['stopped', '']);
  await a.read(); ok(calls.length === 5 && !calls.some((c) => /Vane/.test(c.prompt)), 'the next letter');
});
await check('what you asked for when you gave the pages is looked at again before they go on', async () => {
  const words = 'Lorn sat on the wheel and ate an onion, and would not say whose it was.', a = await open(); standIn({ reading: () => { throw new Error('The line is down.'); } }); const l = await a.read({ ask: `Compare it with: ${words}` }); equal(l.state, 'stopped'); note(a, 2, words);
  let calls = standIn(); await a.ms('POST', `/letters/${l.id}/go-on`); equal([(await a.done(l.id)).state, steps(calls)], ['stopped', '']);
  // Said when it was closed already, it is yours to say.
  calls = standIn(); equal([(await a.read({ ask: `Compare it with: ${words}` })).state, calls.some((c) => c.prompt.includes('ate an onion'))], ['done', true]);
});
await check('after the chapters were numbered anew a remark is not called meant', async () => {
  const a = await open(); standIn(); const l = await a.read(), f = path.join(a.at, 'manuscript.json'), m = JSON.parse(fs.readFileSync(f, 'utf8')); m.numbering = 'v2'; [m.chapters[0].n, m.chapters[1].n] = [2, 1]; [m.chapters[0].id, m.chapters[1].id] = [`${MS}/02`, `${MS}/01`]; m.chapters.reverse(); fs.writeFileSync(f, JSON.stringify(m));
  equal([(await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'meant', says: 'It is the sermon.' })).status, (await a.ms('GET', '/poetics')).entries.length, (await a.ms('PATCH', `/letters/${l.id}/remarks/r1`, { state: 'left' })).status], [409, 0, 200]);
  for (const n of [0, -1, 1.5, 'two']) equal((await a.ms('POST', '/poetics', { says: 'For one chapter.', n })).status, 400);
});
await check('two halves of a mark that come together when a note between them is gone', () => {
  for (const [raw, left] of [['<!<!-- x -->-- SECRET -->\n\nNormal.', ['Normal.']], ['Normal.\n\n%<!-- x -->% SECRET %%\n\nAnd to the end.', ['Normal.']], ['One <!<!-- x -->-- SECRET --> two.', ['One  two.']]]) equal(paragraphsOf(raw).map((p) => p.text.replace(/\s+/g, ' ')), left.map((t) => t.replace(/\s+/g, ' ')), raw);
  const raw = 'Before it <!<!-- x -->-- a secret word --> and after it.', [p] = paragraphsOf(raw), place = placeIn(raw, p, 'Before it  and after it.'); ok(!/secret/.test(place.words), place.words); equal(raw.slice(p.from, p.to), raw);
});
await check('a marked passage of which nobody can say where all of it stands does not go along', async () => {
  for (const [target, more, ref, goes] of [['t-tide-1:1', { further: [{ block: null }] }, 't-tide-1:2', false], ['t-tide-1#1', {}, 't-tide-1#1', false], ['t-tide-1#1', {}, 't-tide-1:1', false], ['t-tide-1:1', {}, 't-tide-1#1', false], ['t-tide-1:1', {}, 't-tide-1:2', true]]) {
    const a = await open({ book: true }); await a.api('POST', '/api/annotations', { textId: 't-tide-1', block: 't-tide-1:1', start: 0, end: 48, quote: LOVED.slice(0, 48), kind: 'note', note: 'this' });
    const at = path.join(a.dir, 'notes'), file = fs.readdirSync(at, { recursive: true }).map((f) => path.join(at, String(f))).find((f) => f.endsWith('.jsonl') && fs.readFileSync(f, 'utf8').includes('t-tide-1:1')), row = JSON.parse(fs.readFileSync(file, 'utf8').trim());
    fs.writeFileSync(file, JSON.stringify({ ...row, target, ...more }) + '\n'); await setBookLeftOut(a.dir, 'w-tide', { ref, kind: 'item', label: 'x' });
    const calls = standIn(NOTHING); equal((await a.read()).state, 'done'); equal(calls.some((c) => c.prompt.includes('sleeping child')), goes, `${target} ${JSON.stringify(more)} without ${ref}`);
  }
});
await check('a long talk about long pages stays within what an agent can be given', async () => {
  const LONG = Array.from({ length: 60 }, (_, i) => `The ${i + 1}th step was wet, ${'and the lamp went on burning beside the door '.repeat(10)}.`).join('\n\n');
  const a = await open({ texts: [`${LONG}\n\nI counted seven. There are eight.`, TWO] }); standIn({ ...NOTHING, reading: (o) => ({ ...READING, seen: [], laws: [], remarks: [{ p: Number(/\[(\d+)\][^\n]*I counted seven/.exec(o.prompt)?.[1] || 1), quote: 'I counted seven', kind: 'works', says: 'The count.', rests_on: 'page' }] }) });
  const l = await a.read({ agent: 'antigravity' }); equal(l.state, 'done'); const calls = standIn({ talking: () => ({ brought: 'wish', stand: 'held', says: 'So it is, and here is why. '.repeat(70), meant: null }) });
  for (let i = 0; i < 6; i++) { await a.ms('POST', `/letters/${l.id}/say`, { text: `Once more, number ${i}. ${'I do not see it. '.repeat(60)}` }); equal(await answered(a, l.id), 'done'); }
  const last = calls.at(-1).prompt; ok(calls.every((c) => c.prompt.length < 32_000), String(calls.map((c) => c.prompt.length))); ok(last.includes('I counted seven') && last.includes('number 5') && last.includes('some pages are not here'), 'the place that is talked about is there');
});

await end();
