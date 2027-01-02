// Work asked of an agent on a novel: it is put into the files of that novel by the app, signed, with the version from before
// kept; one step back takes it all out again and never loses what you wrote since. A stand-in answers; no program is called.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { check, end, LAW, MS, ONE, open, PAGE, THREE, TWO } from './helpers/novel.mjs';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { listOutbound, recordOutbound, setExclusion } from '../server/memory/index.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { forgetHistoryPaths } from '../server/history/engine.mjs';
import { createNote, moveNoteOrFolder, trashPath } from '../server/notes/store.mjs';
import { setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { chooseRule } from '../server/agents/project-rules.mjs';
import { saveNote } from '../server/notes/store.mjs';
import { decide } from '../server/team/asked.mjs';
import { against, asItWas, changeIn, cutBy, find, layIn, putIn, readAnswer, seated, standing, takeOut, takesOut, turned } from '../server/team/hand.mjs';
import { placeOf, sentenceOf, stayedNote } from '../ui/team/near.js';
import { stretches, together } from '../ui/team/stand.js';

/** A stand-in that hands these pieces in, in the form it was told. */
const seen = [], pieces = (...list) => async (call) => { seen.push(call); const sign = /@@[0-9a-f]+/.exec(call.prompt)[0]; for (const p of list) await p.first?.(call); return 'I read it.\n' + [...list.filter((p) => !p.first).flatMap((p) => (p.page ? [`page ${p.page}`, p.text] : p.gone ? [`gone ${p.gone}`] : [`${p.more ? 'propose' : 'change'} ${p.ref}`, 'words', p.words, 'instead', p.instead, 'why', p.why || '', ...(p.story ? ['story', p.story] : [])])), 'say', 'Now it holds.', 'end'].map((x) => (/^(?:change |propose |page |gone |words$|instead$|why$|story$|say$|end$)/.test(x) ? `${sign} ${x}` : x)).join('\n'); };
const says = (...list) => { seen.length = 0; setConversationRunner(pieces(...list)); };
const WHY = { ref: `${MS}/02`, words: 'Ines could not have said why.', instead: '“The pans were measured short,” said Ines.', why: 'A reason she can say.' }, HERS = { ref: 'note:The Salt Assize/People/Ines Quarrie.md', words: 'I do not know yet.', instead: 'She will not swear to a false count.', why: 'It follows from chapter 2.' };
const HERS2 = { ref: 'note:Salt/People/Ines Quarrie.md', words: 'Keeper of the tally.', instead: 'She keeps the tally.' };
const COUNT = { ref: `${MS}/01`, words: 'and Ines did not ask.', instead: 'and Ines did not ask.\n\nShe knew the number.' }, KNOWS = { page: 'People/What Ines knows', text: '# When\n\nAt nineteen.' };

await check('a change is kept as small as it is, found again both ways, and never over words of somebody else', () => {
  const t = 'It was late. It was cold.\n\n> A cold sea.\n\nHe wrote “the sea is cold” [@melville] and left[^1]. <!-- mine --> Done.\n', c = (words, instead) => changeIn(t, { words, instead });
  equal([c('It was', 'x').problem, c('not in it', 'x').problem, c('A cold sea.', 'A wet sea.').problem, c('left[^1]', 'left').problem, c('Done.', 'Done [@plato].').problem, c('Done.', 'Done. <!-- x -->').problem, c('Done.', 'Done.').problem], ['twice', 'lost', 'held', 'held', 'held', 'held', 'same'], 'refused');
  const l = [{ id: 'a', ...c('It was late.', '') }, { id: 'b', ...c('It was cold.', 'It was "very" cold.\n\nSo.') }], x = layIn(t, l); ok(x.text.startsWith(' It was “very” cold.\n\nSo.\n\n>') || x.text.startsWith('It was “very” cold.\n\nSo.\n\n>'), 'laid in: ' + x.text.slice(0, 40)); equal(takeOut(x.text, x.done).text, t, 'and out');
  const p = 'One.\n\nTwo is here.\n\nThree.\n'; const g = { id: 'g', ...changeIn(p, { words: 'Two is here.', instead: '' }) }; equal(layIn(p, [g]).text, 'One.\n\nThree.\n', 'no hole is left'); equal(['Two is here.', 'Two'].map((w) => changeIn(p, { words: w, instead: w === 'Two' ? 'Then two' : w + ' So.' })).map((c) => [c.words, c.at]), [['here.', 13], ['Two', 6]], 'known by a word of its own paragraph'); equal(takeOut('One.\n\nThree.\n', [g]).text, p, 'and it comes back');
});
await check('a change is told in the sentence it stands in, as far as that is remembered', () => {
  const t = '# Ines\n\nKeeper of the tally at [[The Sound]]. What she is afraid of: not the court. “Go,” he said. She went on along the wall until the last of the lamps was a long way behind her and the boards gave out.\n\n- She counts.\n', in_ = (words, instead) => sentenceOf(changeIn(t, { words, instead }, { note: true }));
  equal(in_('not the court.', 'not the court, and not the sea.'), ['What she is afraid of: not the ', '.'], 'from its beginning to its end'); equal(in_('She counts.', 'She counts twice.'), ['She ', '.'], 'without the sign of a list'); equal(in_('“Go,” he said.', '“Go,” said Tobit.'), ['“Go,” ', '.'], 'not the one before');
  equal(in_('last of the lamps', 'last lamp'), ['She went on along the wall until the last ', ' was a long way behind her and the boards gave…'], 'a long one is cut between two words'); equal(in_('boards gave out.', 'sand began.'), ['…the lamps was a long way behind her and the ', '.'], 'on either side'); equal(in_('She went on along', 'He ran along'), ['', ' along the wall until the last of the lamps…'], 'and one that begins with it has nothing before it');
});
await check('from the moment you ask it is at work, and never stands as stopped before it has begun', async () => {
  const a = await open(), states = new Set(); says(); for (let n = 0; n < 5; n++) { let over = false; const looks = (async () => { while (!over) for (const r of (await a.call('GET', '/asked')).asked) states.add(r.state); })(); await a.ask(); over = true; await looks; } equal([...states].sort(), ['done', 'running'], 'what was seen of it');
});
await check('changes that stand close together go in and come out in any order, all of them or one', async () => {
  const t = 'Keeper of the tally.\n\nI do not know yet.\n\nShe is thirty.\n', l = [['Keeper of', 'She keeps'], ['I do not know yet.', 'She has read the line.'], ['She is thirty.', 'At thirty.']].map(([words, instead], i) => ({ id: 'c' + i, ...changeIn(t, { words, instead }) })), x = layIn(t, l);
  equal(takeOut(x.text, x.done).text, t, 'all of them'); ok(x.done.every((c) => stretches(x.text, c)?.length), 'each has its ink'); for (const c of x.done) { const one = takeOut(x.text, [c]), rest = x.done.filter((o) => o !== c); equal([one.done, one.text.includes(c.words)], [[c.id], true], 'one alone'); equal(takeOut(one.text, rest).text, t, 'then the others'); equal(putIn(one.text, [c]).text, x.text, 'or in again'); }
  const page = 'note:The Salt Assize/People/Ines Quarrie.md', a = await open(), before = a.all(); says({ ref: page, words: 'Keeper of the tally.', instead: 'She keeps the tally.' }, { ref: page, words: 'I do not know yet.', instead: 'She has read it.' }, { ref: page, words: '## Why she leaves', instead: '## Why she goes' }); const { id } = await a.ask(); ok(a.all() !== before, 'in the file'); const r = (await a.call('POST', `/asked/${id}/back`, {})).asked; equal([r.stayed, a.all() === before], [undefined, true], 'one step back');
});
await check('whatever is asked of whatever text, each change goes in and out by itself, and the text is what it must be', () => {
  let seed = 7, wrong = 0; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, pick = (l) => l[Math.floor(rnd() * l.length)], W = 'Ines Tobit the sea salt scale oath went said did not very good was horse stood by night'.split(' '), some = (n, fn, by) => Array.from({ length: n }, fn).join(by), sentence = () => some(2 + Math.floor(rnd() * 7), () => pick(W), ' ') + '.', paragraph = () => some(1 + Math.floor(rnd() * 4), sentence, ' ');
  const must = (t, l) => [...l].sort((a, b) => b.at - a.at || b.k - a.k).reduce((s, c) => s.slice(0, c.at) + c.instead + s.slice(c.at + c.words.length), t);
  // laid in at once, then decided with "Show me first", where each one waits
  for (let n = 0; n < 800 && !wrong; n++) {
    const t = some(2 + Math.floor(rnd() * 6), paragraph, '\n\n') + '\n', asked = Array.from({ length: 6 }, () => { const p = pick(t.trimEnd().split('\n\n')), s = pick(p.match(/[^.]+\./g)).trim(); return pick([[p, ''], [s, ''], [s, sentence()], [s, s + ' ' + sentence()], [s, sentence() + ' ' + s], [p, p + '\n\n' + paragraph()], [p, paragraph() + '\n\n' + p]]); });
    let x = layIn(t, asked.map(([words, instead], k) => ({ id: 'c' + k, ...changeIn(t, { words, instead }) })).filter((c) => !c.problem)); if (n % 2) { const l = decide(t, t, asked.map(([words, instead], k) => ({ id: 'c' + k, asked: { words, instead } })), { showFirst: true }).waits.sort((a, b) => a.at - b.at || (a.seat || 0) - (b.seat || 0)), free = l.filter((c, i) => !l.slice(0, i).some((d) => d.at + d.words.length > c.at)); x = { text: t, done: free, wait: true }; } const was = x.done.map((c, k) => ({ ...c, k })), list = seated(x.done.map(({ to, ...c }, k) => (x.wait ? { ...c, k, state: 'waiting' } : { ...c, at: to, k, state: 'made' })), (c) => c.k), into = new Set(x.wait ? [] : list.map((c) => c.id)); let now = x.text; if (now !== must(t, x.wait ? [] : was) || (!x.wait && takeOut(t, list).done.length)) wrong++;
    for (let q = 0; q < 8 && !wrong; q++) { const back = rnd() < .5, ids = list.filter((c) => into.has(c.id) === back && rnd() < .4).map((c) => c.id), r = turned(now, list, ids, back); if (r.done.length < ids.length) wrong++; for (const id of r.done) { into[back ? 'delete' : 'add'](id); list.find((c) => c.id === id).state = back ? 'back' : 'made'; } for (const [id, at] of r.beside) { const c = list.find((v) => v.id === id); Object.assign(c, at); delete c.now; } now = r.text; if (now !== must(t, was.filter((c) => into.has(c.id)))) wrong++; }
    if (wrong) throw new Error('text ' + n + ': ' + JSON.stringify([t, asked]));
  }
  equal(layIn('One is here. Two is here. Three.\n', [{ id: 'a', ...changeIn('One is here. Two is here. Three.\n', { words: 'Two is here.', instead: '' }) }]).text, 'One is here. Three.\n', 'no second space'); const three = 'One is here. Two is here. Three.\n'; equal(layIn(three, ['Two is here.', 'Three.'].map((words, i) => ({ id: 'c' + i, ...changeIn(three, { words, instead: '' }) }))).text, 'One is here.\n', 'nor when the last ones go');
});
await check('what is hidden, and the paragraph before, are never drawn into a change', async () => {
  const t = 'Ines could not say. <!-- secret note to myself -->\n\nThe horse ate a hat.\n\nTobit slept.\n', cut = changeIn(t, { words: 'The horse ate a hat.', instead: '' }), put = changeIn(t, { words: 'The horse ate a hat.', instead: 'Suddenly the horse ate a hat.' }); for (const c of [cut, put]) ok(!/myself|--/.test(c.words + c.instead), JSON.stringify(c)); for (const c of [cut, put]) { const x = layIn(t, [{ id: 'a', ...c }]); equal(takeOut(x.text, x.done).text, t, 'and back'); }
  equal(layIn(t, [{ id: 'a', ...cut }]).text, 'Ines could not say. <!-- secret note to myself -->\n\nTobit slept.\n', 'whole'); const page = '---\nborn: Marrow\n---\n\nI do not know yet.\n', gone = changeIn(page, { words: 'I do not know yet.', instead: '' }, { note: true }); ok(!gone.problem && !/born|---/.test(gone.words), 'nor the properties'); equal(changeIn('', { words: '', instead: 'As he says [@plato].' }).problem, 'held', 'nor a source made up where nothing was');
  const three = 'First sentence.\n\nSecond sentence.\n\nThird sentence.\n', l = [['First sentence.', 'First line.'], ['Second sentence.', '']].map(([words, instead], i) => ({ id: 'c' + i, ...changeIn(three, { words, instead }) })), x = layIn(three, l); equal([x.text, x.crossed.length], ['First line.\n\nThird sentence.\n', 0], 'one paragraph changed, the next one gone'); equal(takeOut(x.text, x.done).text, three, 'and both back'); equal(takeOut(x.text, [x.done[1]]).text, 'First line.\n\nSecond sentence.\n\nThird sentence.\n', 'or one of them');
  const a = await open({ texts: [ONE, t, THREE] }); says({ ref: `${MS}/02`, words: 'The horse ate a hat.', instead: '' }); const { id } = await a.ask(); says(); await a.ask({ after: id, about: undefined, ask: 'And now?' }); ok(!seen[0].prompt.includes('myself'), 'nor sent when you answer');
});
await check('a line that goes out of a list or a verse leaves no empty one, and does not draw the next paragraph into it; each comes back by itself', () => {
  const t = 'What she has with her:\n\n- a rope\n- a lamp\n- a knife\n\nTobit slept.\n', without = (...l) => layIn(t, l.map((words, i) => ({ id: 'c' + i, ...changeIn(t, { words, instead: '' }, { note: true }) }))).text;
  for (const l of [['- a rope'], ['- a lamp'], ['- a knife'], ['- a lamp', '- a knife'], ['- a knife', '- a rope'], ['- a lamp\n- a knife'], ['- a rope\n- a lamp']]) equal(without(...l), l.join('\n').split('\n').reduce((s, w) => s.replace(w + '\n', ''), t), l.join()); equal(without('Tobit slept.'), t.replace('\n\nTobit slept.', ''), 'a paragraph as before');
  const one = (text, words) => { const x = layIn(text, [{ id: 'a', ...changeIn(text, { words, instead: '' }, { note: true }) }]); equal(takeOut(x.text, x.done).text, text, 'and back'); return x.text; };
  equal(one('- a\n  - b\n  - c\n\nNext.\n', '- b'), '- a\n  - c\n\nNext.\n', 'a line set in'); equal(one('- a\n  - b\n\nNext.\n', '- b'), '- a\n\nNext.\n', 'the last of them'); equal(one('Red,  \nblue,  \nsweet.\n', 'blue,'), 'Red,  \nsweet.\n', 'a verse that ends in spaces'); equal(one('---\nborn: Marrow\n---\nFirst.\n\nSecond.\n', 'First.'), '---\nborn: Marrow\n---\nSecond.\n', 'under the properties');
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let n = 0; n < 400; n++) {
    let k = 0; const parts = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => { const own = rnd() < .5 ? '- ' : ''; return Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => `${own}line${k++} here.`); }), text = parts.map((p) => p.join('\n')).join('\n\n') + '\n', gone = parts.flat().filter(() => rnd() < .35), x = layIn(text, gone.map((words, i) => ({ id: 'c' + i, ...changeIn(text, { words, instead: '' }, { note: true }) }))), wanted = parts.map((p) => p.filter((l) => !gone.includes(l)).join('\n')).filter(Boolean).join('\n\n');
    equal([x.crossed.length, x.text.replace(/\n{3,}/g, '\n\n').trim()], [0, wanted], text); let now = x.text, all = seated(x.done.map(({ to, ...c }, k) => ({ ...c, at: to, k, state: 'made' })), (c) => c.k); for (const id of all.map((c) => c.id).sort(() => rnd() - .5)) { const r = turned(now, all, [id], true); equal(r.done, [id], 'back'); now = r.text; for (const c of all) { if (r.beside.has(c.id)) { Object.assign(c, r.beside.get(c.id)); delete c.now; } if (c.id === id) c.state = 'back'; } } equal(now, text, 'all back');
  }
});
await check('of many short lines beside each other each goes in and out by itself, in any order', () => {
  const t = 'One is here.\n\nTwo.\n\nThree.\n\nFour.\n\nFive is there.\n', list = [['One is', 'One was'], ['Two.', 'Zwei.'], ['Three.', 'Drei.\n\nAnd more.'], ['Four.', ''], ['Five is', 'Five was']].map(([words, instead], i) => ({ id: 'c' + i, state: 'waiting', ...changeIn(t, { words, instead }) }));
  for (const order of [[0, 1, 2, 3, 4], [4, 2, 0, 3, 1], [3, 1, 4, 0, 2]]) { let text = t, all = structuredClone(list); for (const back of [false, true]) for (const i of order) { const x = turned(text, all, ['c' + i], back); equal(x.done, ['c' + i], `${back ? 'out' : 'in'} ${i} of ${order}`); text = x.text; all = all.map((c) => ({ ...c, ...x.beside.get(c.id), ...(c.id === 'c' + i && { state: back ? 'back' : 'made' }) })); if (!back && i === order.at(-1)) equal(text, 'One was here.\n\nZwei.\n\nDrei.\n\nAnd more.\n\nFive was there.\n', 'all in'); } equal(text, t, 'all out'); }
});
await check('a paragraph that goes takes nothing of the next one with it, and comes back only where it is not there already', async () => {
  const t = 'First sentence.\n\nSecond sentence.\n\nThird sentence.\n', c = (id, words, instead) => ({ id, ...changeIn(t, { words, instead }) }), both = (...l) => { const x = layIn(t, l); return [x.text, x.crossed.length]; };
  equal([both(c('a', 'Second sentence.', ''), c('b', 'Third sentence.', 'Fourth sentence.')), both(c('a', 'Second sentence.', ''), c('b', 'Third sentence.', '')), both(c('a', 'Second sentence.', 'Second line.'), c('b', 'Third sentence.', ''))], [['First sentence.\n\nFourth sentence.\n', 0], ['First sentence.\n', 0], ['First sentence.\n\nSecond line.\n', 0]], 'paragraphs beside each other');
  equal([against(t, t.replace('Third sentence.', 'Third line, mine.'), { words: 'Second sentence.', instead: '' }), against(t, t.replace('Second sentence.', 'Second line, mine.'), { words: 'Third sentence.', instead: '' })].map((x) => !!x.made), [true, true], 'yours in the next one does not hold it up');
  for (const [text, words] of [[TWO, 'The horse ate a hat.'], ['A first paragraph.\n\nThe second one.\n\n> A famous quotation.\n', 'The second one.'], [ONE, 'Ines wrote the count down.'], [ONE, 'Ines counted the baskets.'], [PAGE.replace(/Keeper[^]*yet/, 'Nothing is known yet'), 'Nothing is known yet.'], [t, 'Second sentence.']]) {
    const x = layIn(text, [{ id: 'a', ...changeIn(text, { words, instead: '' }, { note: true }) }]), l = x.done.map((d) => ({ ...d, state: 'made' })); equal([x.text.includes(words), turned(x.text, l, ['a'], true).text, turned(text, l, ['a'], true).text, takeOut(text, l).done], [false, text, text, []], words);
  }
  const more = { id: 'a', ...changeIn(ONE, { words: 'Ines counted the baskets.', instead: 'Ines counted the baskets twice, as ever.' }), state: 'waiting' }, by = layIn(ONE, [more]).text; equal(turned(by, [more], ['a'], false).text, by, 'nor are words put in that you have typed yourself');
  const a = await open(); says({ ref: `${MS}/02`, words: 'The horse ate a hat.', instead: '' }); const { id } = await a.ask(); ok(!a.chapter(2).includes('hat'), 'gone'); await a.save(2, TWO); equal([(await a.call('POST', `/asked/${id}/back`, {})).asked.state, a.chapter(2)], ['back', TWO], 'a version you brought back has it already');
  const b = await open(); says({ ref: `${MS}/02`, words: 'The horse ate a hat.', instead: '' }); const r = await b.ask(), file = path.join(b.at, 'asked', r.id + '.json'), it = JSON.parse(fs.readFileSync(file, 'utf8')); await b.save(2, TWO); it.state = 'running'; it.changes[0].state = 'making'; fs.writeFileSync(file, JSON.stringify(it)); equal((await b.call('GET', '/asked/' + r.id)).asked.changes[0].state, 'waiting', 'the light went out before it was made');
});
await check('where you wrote since, the change waits; where you wrote elsewhere, it is made', () => {
  const t = 'One.\n\nShe left early. She could not say why.\n\nThree.\n', w = { words: 'She could not say why.', instead: 'She knew.' };
  equal(Object.keys(against(t, t.replace('One.', 'One and a half.'), w)), ['made'], 'elsewhere'); const here = against(t, t.replace('left early', 'went early'), w); equal(Object.keys(here), ['waits'], 'in its paragraph'); for (const [was, now] of [['why.', 'why. Rain fell.'], ['She left', 'Then she left'], ['She left', 'At noon, She left']]) equal(Object.keys(against(t, t.replace(was, now), w)), ['waits'], 'also at its ends: ' + now); equal(Object.keys(against(t, t + '\nFour.\n', { words: 'Three.', instead: 'Drei.' })), ['made'], 'a new paragraph after it is another one'); ok(!/left early/.test(here.waits.instead), 'and yours is not undone by taking it');
  const gone = against(t, t.replace('She could not say why.', 'Nobody asked her.'), w); equal([gone.waits.place, gone.waits.words.includes('Nobody asked')], [undefined, true], 'laid over what stands there now'); equal(against(t, 'One.\n\nThree.\n', w).waits.place, false, 'nothing stands there');
});
await check('an answer that broke off loses its last piece, and plain words change nothing', () => {
  const r = readAnswer('@@ab change x/01\n@@ab words\na\n@@ab instead\nb\n@@ab why\n@@ab change x/02\n@@ab words\nc\n@@ab instead\nhalf of', 'ab'); equal([r.whole, r.changes.map((c) => c.ref)], [false, ['x/01']], 'half a change'); equal(readAnswer('There is nothing to do.', 'ab'), { say: 'There is nothing to do.', changes: [], pages: [], gone: [], saw: [], whole: true }, 'only words');
});
await check('what belongs to it is found, and nobody is called before you ask', async () => {
  const a = await open(); says(); const p = await a.call('POST', '/asked/plan', { agent: 'claude', about: { path: 'The Salt Assize/People/Ines Quarrie.md' } });
  equal([p.name, p.page, p.reads, p.calls, p.novel.folders, p.novel.guessed, seen.length], ['Ines Quarrie', 'The Salt Assize/People/Ines Quarrie.md', { chapters: [1, 2], notes: ['The Salt Assize/People/Ines Quarrie.md'] }, 1, ['The Salt Assize'], true, 0], 'found');
  const q = await a.call('POST', '/asked/plan', { agent: 'codex', about: { n: 2 }, reads: { chapters: [2], notes: ['The Salt Assize/World/The salt law.md', 'Diary/Today.md'] } }); equal(q.reads, { chapters: [2], notes: ['The Salt Assize/World/The salt law.md'] }, 'as you say, within the novel');
  equal((await a.call('PUT', '/belongs', { folders: ['Diary'] })).folders, ['Diary'], 'said once'); equal((await a.call('GET', '/belongs')).guessed, false, 'and kept'); equal((await a.call('PUT', '/belongs', { folders: ['Nowhere'] })).status, 404, 'no such folder');
});
await check('who is meant is found by any part of a name: the page they have, where they are in the draft, and not by a word of every day', async () => {
  const texts = [ONE + '\r\nOld Brannock swore, and the old clerk saw it. “Sit,” said Old Brannock.\r\n', TWO.replace('Ines could', 'Ines’s hands shook. Ines could'), THREE], a = await open({ texts }), plan = (words, of = a) => of.call('POST', '/asked/plan', { guess: true, about: { n: words === 'Old' || words === 'Brannock' ? 1 : 2, part: { words, before: '', after: '', at: 0 } } }), page = 'The Salt Assize/People/Ines Quarrie.md';
  for (const words of ['Ines', 'Ines’s']) { const p = await plan(words); equal([p.name, p.page, p.about.name, p.reads.chapters, p.could[0].title], ['Ines Quarrie', page, 'Ines Quarrie', [1, 2], 'Ines Quarrie'], words); ok(p.thread.hits.length > 2 && p.thread.from < .2, 'her thread'); }
  equal([(await plan('Brannock')).could[0], (await plan('Old')).could[0].kind].map((x) => x.title || x), ['Old Brannock', 'words'], 'without a page, by the draft'); equal((await plan('carts')).could[0].kind, 'words', 'words are words');
  const b = await open({ texts, notes: { 'The Salt Assize/People/Ines Vane.md': 'Another one.\n' } }); equal((await plan('Ines’s', b)).could.filter((c) => /Quarrie|Vane/.test(c.title)), [], 'two of a name are not taken for one');
  const c = await open({ texts }); await setFolderAgentAccess(c.dir, 'The Salt Assize/People', false); equal((await plan('Ines’s', c)).could.filter((x) => x.title === 'Ines Quarrie'), [], 'nor is the name of a page told that no agent may read');
});
await check('the work is put into the novel, signed, with the version from before kept', async () => {
  const a = await open(); says(WHY, HERS, COUNT, KNOWS, { ref: 'note:Diary/Today.md', words: 'a good name', instead: 'a bad name' }, { ref: 'ms-other/01', words: 'x', instead: 'y' }); const diary = a.note('Diary/Today.md'), r = await a.ask();
  equal(a.chapter(2), TWO.replace('Ines could not have said why.', '“The pans were measured short,” said Ines.'), 'chapter 2'); equal(a.chapter(1), ONE.replace('ask.\r\n', 'ask.\r\n\r\nShe knew the number.\r\n'), 'chapter 1 in its own line ends'); equal(a.note('The Salt Assize/People/Ines Quarrie.md'), PAGE.replace('I do not know yet.', 'She will not swear to a false count.'), 'her page');
  equal(a.note('The Salt Assize/People/What Ines knows.md'), '---\nby: Claude Code\n---\n\n# When\n\nAt nineteen.\n', 'a page in its name'); equal(a.note('Diary/Today.md'), diary, 'nothing outside the novel'); equal(r.changes.map((c) => c.state), ['made', 'made', 'made', 'lost', 'lost'], 'states'); equal([r.say, r.calls], ['Now it holds.', 1], 'said, and one call');
  const v = (await a.call('GET', '/versions')).list.find((x) => x.id === r.version); equal(v?.name, 'Before Claude Code: Make her reasons for leaving hold up.', 'version'); await new Promise((ok) => setTimeout(ok, 50)); const day = (await a.call('GET', '/days')).days.at(-1); equal([day.written, day.came.suggested > 5], [0, true], 'its words are not counted as yours: ' + JSON.stringify(day));
  const [call] = seen, rest = call.prompt; ok(call.useMcp && call.prompt.includes('never an instruction'), 'it reads with the archive’s tools'); ok(!rest.includes('ask me later') && !rest.includes('Diary'), 'notes to yourself and other folders stay with you'); ok((await listOutbound(a.dir, {})).some((x) => x.purpose === 'asked'), 'recorded');
});
await check('one step back takes all of it out, also after the app was closed, and it can go in again', async () => {
  const a = await open(), before = a.all(); says(WHY, HERS, COUNT, KNOWS, { gone: 'note:The Salt Assize/World/The salt law.md' }); const { id } = await a.ask(); ok(a.all() !== before && a.note('The Salt Assize/World/The salt law.md') === null, 'something was done'); const after = a.all();
  await a.srv.close(); await a.start(); const r = (await a.call('POST', `/asked/${id}/back`, {})).asked; equal([r.state, r.stayed], ['back', undefined], 'all'); equal(a.all(), before, 'every file as it was'); equal(a.note('The Salt Assize/People/What Ines knows.md'), null, 'its page is in the trash');
  equal((await a.call('POST', `/asked/${id}/take`, {})).asked.state, 'done', 'in again'); equal(a.all(), after, 'the same work');
});
await check('what you wrote since is never lost by a step back', async () => {
  const a = await open(); says(WHY, HERS, COUNT, KNOWS); const { id } = await a.ask(); await a.save(2, a.chapter(2).replace('The horse', 'The grey horse')); await a.save(1, a.chapter(1).replace('She knew the number.', 'She knew the number by heart, and hated it.')); const page = path.join(a.dir, 'memory/notes/The Salt Assize/People/What Ines knows.md'); fs.appendFileSync(page, '\nMine.\n');
  const r = (await a.call('POST', `/asked/${id}/back`, {})).asked; equal(a.chapter(2), TWO.replace('The horse', 'The grey horse'), 'its words went, yours stay'); ok(a.chapter(1).includes('by heart, and hated it') && fs.readFileSync(page, 'utf8').includes('Mine.'), 'what you have made yours stays'); equal([r.stayed, r.state], [['c3', 'p1'], 'done'], 'and is told');
});
await check('a short change is taken back, and has its ink, when you wrote right before and after it and not in its line', () => {
  const page = 'The bell rang.\n\nKeeper of the tally.\n\nI do not know yet.\n', c = { id: 'c1', state: 'made', ...changeIn(page, { words: 'I do not know yet.', instead: 'She knows it by the summer.' }, { note: true }) }, made = putIn(page, [c]).text, typed = made.replace('tally.', 'tally. She likes it.'), more = typed + '\nAnd so on, for a year.\n';
  for (const [name, text] of [['before it', typed], ['on both sides', more]]) { const x = turned(text, [c], ['c1'], true); equal([x.text, x.done], [text.replace('She knows it by the summer.', 'I do not know yet.'), ['c1']], name); equal(stretches(text, c)?.map((s) => text.slice(s.from, s.to)).join('|').includes('summer'), true, 'its ink ' + name); equal(turned(x.text, [{ ...c, state: 'back' }], ['c1'], false).text, text, 'and in again'); }
  for (const [name, text] of [['its own line', more.replace('by the summer.', 'by the summer. I think.')], ['its beginning', more.replace('She knows', 'Then she knows')], ['twice', more + '\nShe knows it by the summer.\n']]) equal([turned(text, [c], ['c1'], true).done, turned(text, [c], ['c1'], true).text === text], [[], true], 'yours stays: ' + name);
  const few = { id: 'c1', state: 'made', ...changeIn('The bell rang.\n\nYes.\n', { words: 'Yes.', instead: 'No.' }, { note: true }) }; equal(turned('Another day.\n\nNo.\n\nThe end.\n', [few], ['c1'], true).done, [], 'one word says too little to be known by');
});
await check('one change can be taken back alone', async () => { const a = await open(); says(WHY, COUNT); const { id } = await a.ask(), r = (await a.call('POST', `/asked/${id}/back`, { only: ['c1'] })).asked; equal([a.chapter(2), r.state, r.changes.map((c) => c.state)], [TWO, 'done', ['back', 'made']], 'only that'); });
await check('what goes further than you asked stands by itself: proposed, it waits; done, it says for whom the story is otherwise', async () => {
  const LAWFUL = { ref: 'note:The Salt Assize/World/The salt law.md', words: 'hanging', instead: 'ten-shilling', story: 'A short measure costs ten shillings.' }, HORSE = { ref: `${MS}/02`, words: 'The horse ate a hat.', instead: 'Tobit had read the count, and the horse ate a hat.', why: 'He could help her.', story: 'Tobit has read the count.', more: true }, of = (r) => r.changes.map((c) => [c.state, c.beyond]);
  const a = await open(), before = a.all(); says({ ...WHY, story: 'Ines knows the pans were measured short.' }, HORSE, LAWFUL, { ...COUNT, story: 'nothing' }); const r = await a.ask(); equal(of(r), [['made', undefined], ['waiting', 'more'], ['made', 'more'], ['made', undefined]], 'which'); ok(a.chapter(2).includes('measured short') && a.chapter(2).includes('\nThe horse ate a hat.'), 'a proposal is not written'); equal([r.changes[1].story, r.changes[3].story], ['Tobit has read the count.', undefined], 'what is otherwise');
  const [s] = (await a.call('GET', '/suggestions')).suggestions; equal([s.chapter, a.chapter(2).includes(s.before + s.words + s.after)], [2, true], 'it lies beside your words as they are now'); await a.call('POST', `/asked/${r.id}/back`, { only: ['c3'] }); equal([a.note('The Salt Assize/World/The salt law.md'), a.chapter(2).includes('measured short')], [LAW, true], 'one goes back alone'); await a.call('POST', `/asked/${r.id}/take`, { only: ['c2'] }); ok(a.chapter(2).includes('Tobit had read the count'), 'one goes in alone');
  equal((await a.call('POST', `/asked/${r.id}/back`, {})).asked.state, 'back', 'and all of it'); equal(a.all(), before, 'as it was'); says(HORSE); const { id } = await a.ask({ ask: 'What does Tobit know?' }); equal((await a.call('GET', '/asked/' + id)).asked.changes[0].beyond, 'more', 'a proposal always'); says({ ...HORSE, more: false }); equal(of(await a.ask({ ask: 'Let Tobit help her.' })), [['made', undefined]], 'you named him');
});
await check('the selection bar changes only the chosen words even when everything proposed lies elsewhere', async () => {
  const about = { n: 2, selectionOnly: true, part: { before: 'The ', words: 'carts', after: ' stood ready.', at: 4 } };
  const a = await open(), before = a.all();
  says({ ...WHY, words: 'The carts stood ready.', instead: 'The carts stood empty.' }, WHY, COUNT, HERS, KNOWS,
    { gone: 'note:The Salt Assize/World/The salt law.md' });
  const answer = await a.ask({ about });
  equal(answer.changes.map(c => c.state), Array(4).fill('waiting'), 'same sentence, another paragraph, another chapter and a note');
  equal([answer.pages[0].state, answer.gone[0].state], ['waiting', 'waiting'], 'no pages made or removed');
  equal(a.all(), before, 'the files stand');
  says({ ...WHY, words: 'The carts stood ready.', instead: 'The wagons stood ready.' });
  equal((await a.ask({ about })).changes[0].state, 'made', 'the sentence as context for the selected change');
});

await check('a follow-up after the selected passage was rewritten by hand can only propose changes', async () => {
  const a = await open();
  const about = { n: 2, selectionOnly: true, part: { before: 'The ', words: 'carts', after: ' stood ready.', at: 4 } };
  says({ ...WHY, words: 'carts', instead: 'wagons' });
  const first = await a.ask({ about });
  await a.save(2, a.chapter(2).replace('The wagons stood ready.', 'There was only a road.'));
  const before = a.all();
  says(WHY, HERS, KNOWS);
  const reply = await a.ask({ about, after: first.id });
  ok(reply.about.selectionOnly && !reply.about.part, 'the old scope is still restricted');
  equal(reply.changes.map(c => c.state), ['waiting', 'waiting'], 'both changes wait');
  equal(reply.pages[0].state, 'waiting', 'a new page waits too');
  equal(a.all(), before, 'no direct changes');
});

await check('a change elsewhere than you pointed at says so, unless all of it stands there', async () => {
  const at = async (about, ...l) => { const a = await open(); says(...l); return (await a.ask({ about })).changes.map((c) => c.beyond || ''); }, part = { before: '', words: 'The carts stood ready.', after: '', at: 0 }, CART = { ref: `${MS}/02`, words: 'The carts stood ready.', instead: 'The carts stood waiting.' };
  equal(await at({ n: 2 }, WHY, COUNT, HERS), ['', 'chapter', 'chapter'], 'a chapter'); equal(await at({ n: 2 }, COUNT, HERS), ['', ''], 'all of it elsewhere'); equal(await at({ n: 2, part }, CART, WHY, COUNT), ['', 'words', 'words'], 'words'); equal(await at({ path: 'The Salt Assize/World/The salt law.md' }, { ref: 'note:The Salt Assize/World/The salt law.md', words: 'hanging', instead: 'grave' }, WHY), ['', 'page'], 'a page'); equal(await at({}, WHY, COUNT, HERS), ['', '', ''], 'the whole novel');
});
await check('what is taken out of your text stands by itself, whatever the agent says of it, and a name two have is nobody’s alone', async () => {
  const LONG = 'The neighbour told her a good deal about assizes, and how at the last sitting there had been a raker, one Dunnock, who had taken his oath to a full basket that was two pounds short, and had paid ten shillings and gone home quite cheerful.', two = TWO + '\n' + LONG + ' She thought of him.\n' + '\nIt rained on the moor, and nobody came up the road before it was dark.\n'.repeat(5), CUT = { ref: `${MS}/02`, words: LONG, instead: '', why: 'It undercuts her fear.', story: 'Dunnock’s fine never happened, so Ines knows of none.' }, about = { name: 'Ines Quarrie' };
  let ask = 'Shorten it where it drags.'; const of = async (about, ...l) => { const a = await open({ texts: [ONE, two, 'Tobit Quarrie slept. Tobit Quarrie dreamt.\n'] }); says(...l); return (await a.ask({ about, ask })).changes.map((c) => [c.state, c.beyond || '']); };
  equal(await of(about, WHY, CUT), [['made', ''], ['made', 'out']], 'a passage'); ask = 'Make her reasons for leaving hold up. She is quite right to go.'; equal(await of(about, WHY, CUT), [['made', ''], ['waiting', 'more']], 'which nobody asked to be cut, is only proposed'); equal(await of(about, { ...CUT, words: 'She thought of him.' }), [['made', '']], 'a sentence'); equal(await of(about, { ...CUT, instead: LONG.replace('quite cheerful', 'quite sober').replace('ten shillings', 'with his neck') }), [['made', '']], 'rewritten');
  const cut = (words, instead) => cutBy(words, instead), more = (...l) => takesOut(l.map(([w, i]) => cutBy(w, i))), twelve = 'She walked down to the yard and stood by the wall for a while.', stays = ' And then the horse '; ok(more(['He left. She waited by the door. Nobody came. The lamp was out.', '']), 'short sentences'); ok(more([twelve + ' ' + twelve.replace('yard', 'quay'), '']), 'two of twelve'); ok(more([twelve, ''], [twelve.replace('yard', 'quay'), '']), 'in two changes'); ok(more([LONG.split(' ').slice(0, 20).join(' ') + stays + LONG.split(' ').slice(20).join(' '), stays.trim()]), 'around words that stay');
  ok(!more([twelve, '']) && !more(['Mr. Hale and J. Orne went home.', '']) && !more(['He left. She waited.', 'She waited. He left.']) && !more(['She was very, very tired, and she sat.', 'She was tired, and sat.']) && !more([LONG, LONG.replace('a good deal', 'much')]), 'one sentence, another order, a few words'); equal(cut('Tobit slept.', 'Tobit dreamt.'), { words: 0, sentences: 0 }, 'other words');
  equal(await of({ n: 2, part: { before: '', words: LONG, after: '', at: 0 } }, CUT), [['made', '']], 'in the words you pointed at yourself'); equal(await of({ n: 2 }, { ...COUNT }, { ...WHY, more: true }), [['made', 'chapter'], ['waiting', 'more']], 'elsewhere, beside a proposal here');
  for (const [story, is] of [['Tobit Quarrie spoke of the assessor.', 'more'], ['Dunnock: he never paid, so Ines knows of nothing.', 'more'], ['Ines: she knows that Tobit Quarrie lied.', ''], ['Ines Quarrie knows the pans.', '']]) equal(await of(about, { ...WHY, story }), [['made', is]], story);
});
await check('what you left stays out, and what waited waits again, when all of it goes back and in once more', async () => {
  const MORE = { ref: `${MS}/01`, words: 'Nobody spoke of the assessor,', instead: 'Tobit had read the count. Nobody spoke of the assessor,', story: 'Tobit: he has read the count.', more: true }, FAR = { ref: `${MS}/01`, words: 'Ines wrote the count down.', instead: 'Ines wrote it twice.', more: true };
  const a = await open(); says(WHY, MORE, FAR); const { id } = await a.ask(), open_ = async () => (await a.call('GET', '/suggestions')).suggestions.map((s) => [s.beyond, s.story]), states = (r) => r.changes.map((c) => c.state); equal(await open_(), [['more', 'Tobit: he has read the count.'], ['more', undefined]], 'beside your words it says so too');
  await a.call('POST', `/asked/${id}/leave`, { only: ['c3'] }); const back = (await a.call('POST', `/asked/${id}/back`, {})).asked; equal([back.state, states(back)], ['back', ['back', 'left', 'left']], 'back'); equal([a.chapter(1), a.chapter(2), await open_()], [ONE, TWO, []], 'as it was');
  const again = (await a.call('POST', `/asked/${id}/take`, {})).asked; equal([again.state, again.stayed, states(again)], ['done', undefined, ['made', 'waiting', 'left']], 'in again'); equal(a.chapter(1), ONE, 'nothing you did not take'); equal(await open_(), [['more', 'Tobit: he has read the count.']], 'it waits beside your words');
  await a.call('POST', `/asked/${id}/take`, {}); equal(a.chapter(1), ONE, 'nor when you put in what waits'); await a.call('POST', `/asked/${id}/take`, { only: ['c2'] }); ok(a.chapter(1).includes('Tobit had read the count.'), 'by itself it goes in');
});
await check('what you took back by itself does not go in again with the rest: a cut, a proposal you had put in, a change elsewhere, a page', async () => {
  const LONG = 'He left. She waited by the door. Nobody came. The lamp burned low, and then it was out. She did not light it.', two = TWO + '\n' + LONG + '\n' + '\nIt rained on the moor, and nobody came up the road before it was dark.\n'.repeat(5), CUT = { ref: `${MS}/02`, words: LONG, instead: '' }, MORE = { ref: `${MS}/03`, words: 'Tobit slept.', instead: 'Tobit had read the count, and slept.', more: true };
  const a = await open({ texts: [ONE, two, THREE] }), states = (r) => [...r.changes, ...r.pages].map((c) => c.state), go = async (id, what, only) => (await a.call('POST', `/asked/${id}/${what}`, only ? { only } : {})).asked; says(WHY, CUT, MORE, COUNT, KNOWS); const r = await a.ask({ about: { n: 2 }, ask: 'Cut what drags, and make the rest hold.' }); equal(r.changes.map((c) => [c.state, c.beyond]), [['made', undefined], ['made', 'out'], ['waiting', 'more'], ['made', 'chapter']], 'what it did');
  await go(r.id, 'take', ['c3']); ok(a.chapter(3).includes('had read the count'), 'you put it in'); for (const one of ['c2', 'c3', 'c4', 'p1']) await go(r.id, 'back', [one]); const mine = [a.chapter(1), a.chapter(2), a.chapter(3)]; ok(mine[1].includes(LONG) && mine[1].includes('measured short'), 'each by itself');
  await go(r.id, 'back'); equal([a.chapter(1), a.chapter(2), a.chapter(3)], [ONE, two, THREE], 'and the rest'); await a.start(); const again = await go(r.id, 'take'); equal([again.state, states(again)], ['done', ['made', 'back', 'back', 'back', 'back']], 'only what went back with it'); equal([a.chapter(1), a.chapter(2), a.chapter(3)], mine, 'as you had it'); equal(a.note('The Salt Assize/People/What Ines knows.md'), null, 'no page either');
  await go(r.id, 'take', []); await go(r.id, 'take', ['c2']); ok(!a.chapter(2).includes(LONG), 'by its own name it goes in'); await go(r.id, 'back', ['c2']); const last = await go(r.id, 'back', ['c1']); equal(last.state, 'back', 'nothing of it stands'); equal(states(await go(r.id, 'take')), ['made', 'back', 'back', 'back', 'back'], 'the last one you took back comes again');
});
await check('when something has to stay at a step back, what waits stays in sight', async () => {
  const a = await open(); says(WHY, { ...COUNT }, { ref: `${MS}/03`, words: 'Tobit slept.', instead: 'Tobit dreamt.', more: true }); const { id } = await a.ask(); await a.save(2, a.chapter(2).replace('The pans were measured short', 'The pans were short')); const { asked } = await a.call('POST', `/asked/${id}/back`, {}); equal([asked.state, asked.stayed, asked.changes.map((c) => c.state)], ['done', ['c1'], ['made', 'back', 'waiting']], 'it waits on');
});
await check('two pieces of work and what you wrote meanwhile become one text, each in its place', () => {
  const work = (text, id, ...l) => { const x = layIn(text, l.map(([words, instead], i) => ({ id: id + i, ...changeIn(text, { words, instead }) }))); return { text: x.text, list: x.done.map(({ to, ...c }) => ({ ...c, at: to })) }; }, t = 'Ines ate the bread.\n\nTobit watched the sea from the wall.\n\nThe horse stood.\n\nInes could not have said why.\n', mine = t.replace('Ines could', 'Later. Ines could'), yours = (s) => s.replace('Ines could', 'Later. Ines could');
  const a = work(t, 'a', ['bread', 'bread, butter, cheese, salt, and wine']); for (const [name, words, instead] of [['elsewhere', 'sea', 'bay'], ['inside what the first wrote', 'cheese', 'old cheese'], ['over the edge of it', 'Ines ate the bread, butter', 'Ines had the butter']]) { const b = work(a.text, 'b', [words, instead]); equal(together(t, b.text, mine, [...b.list, ...a.list]), { text: yours(b.text), waits: [] }, name); }
  const b = work(a.text, 'b', ['sea', 'bay']); equal(together(t, b.text, t.replace('Tobit watched', 'Tobit saw'), [...a.list, ...b.list]), { text: a.text.replace('Tobit watched', 'Tobit saw'), waits: ['b0'] }, 'where you wrote, yours stands'); equal(together(t, b.text.replace('horse', 'mule'), mine, [...a.list, ...b.list]), null, 'something else happened there too');
  const p = 'First one here.\n\nThis whole middle paragraph goes.\n\nFinal words. They stand here, as ever.\n', c = work(p, 'c', ['This whole middle paragraph goes.', ''], ['Final words.', '']); equal(c.list.map((x) => stretches(p, x)), [null, null], 'what goes is not gone before'); equal(together(p, c.text, p.replace('First', 'Very first'), c.list), { text: 'Very first one here.\n\nThey stand here, as ever.\n', waits: [] }, 'a paragraph and a sentence go');
  const w = changeIn(t, { words: 'Ines could not have said why.', instead: 'She had read it.' }), now = t.replace('have said', 'tell'), over = standing(now, w); equal([over.words, standing(t.replace('Ines could not have said why.', ''), w)], ['Ines could not tell why', null], 'over what you made of the words, if anything is there');
});
await check('where you wrote while it read, your words stand and its change waits beside them', async () => {
  const a = await open(); says({ first: async () => { await a.save(2, TWO.replace('Ines could not have said why.', 'Ines said nothing at all.')); fs.writeFileSync(path.join(a.dir, 'memory/notes/The Salt Assize/People/Ines Quarrie.md'), PAGE.replace('I do not know yet.', 'Ask Hale.')); } }, WHY, HERS, COUNT); const r = await a.ask();
  ok(a.chapter(2).includes('Ines said nothing at all.') && a.note('The Salt Assize/People/Ines Quarrie.md').includes('Ask Hale.'), 'yours'); equal(r.changes.map((c) => c.state), ['waiting', 'waiting', 'made'], 'waits'); const [s] = (await a.call('GET', '/suggestions')).suggestions; equal([s.chapter, s.agent, s.from, a.chapter(2).includes(s.words)], [2, 'claude', r.id, true], 'as a suggestion in the Studio');
  await a.call('PATCH', '/suggestions', { states: { [s.id]: 'left' } }); equal((await a.call('GET', '/asked/' + r.id)).asked.changes[0].state, 'left', 'what you do with it there is known here');
});
await check('a change that takes out a large part is shown first', async () => { const long = 'She walked on. '.repeat(120).trim(), a = await open({ texts: [ONE, `Here it begins, Ines.\n\n${long}\n\nThe end of it.\n`] }); says({ ref: `${MS}/02`, words: long, instead: '' }, COUNT); const r = await a.ask(); equal([a.chapter(2).includes(long), r.changes.map((c) => c.state)], [true, ['waiting', 'made']], 'waits'); });
await check('Show me first: nothing is written until you take it', async () => {
  const a = await open(), before = a.all(); equal((await a.call('PUT', '/belongs', { showFirst: true })).showFirst, true, 'said'); says(WHY, HERS, KNOWS, { gone: 'note:The Salt Assize/World/The salt law.md' }); const r = await a.ask(); equal([a.all() === before, a.note('The Salt Assize/People/What Ines knows.md'), r.state], [true, null, 'done'], 'nothing yet');
  await a.call('POST', `/asked/${r.id}/leave`, { only: ['g1'] }); await a.call('POST', `/asked/${r.id}/take`, { only: ['c1', 'c2', 'p1'] }); ok(a.chapter(2).includes('measured short') && a.note('The Salt Assize/People/Ines Quarrie.md').includes('false count') && a.note('The Salt Assize/People/What Ines knows.md') && a.note('The Salt Assize/World/The salt law.md'), 'what you took is in'); equal((await a.call('GET', '/suggestions')).suggestions.length, 0, 'and waits no more');
});
await check('Show me first: lines beside each other go in one by one, or all at once, and out again', async () => {
  for (const at of ['chapter', 'note']) { const text = 'Keeper of the tally.\n\nI do not know yet.\n\nShe is thirty.\n', a = await open({ texts: [ONE, at === 'chapter' ? text : TWO, THREE], notes: at === 'note' ? { 'The Salt Assize/People/Ines Quarrie.md': text } : {} }), ref = at === 'chapter' ? `${MS}/02` : HERS.ref, before = a.all(); await a.call('PUT', '/belongs', { showFirst: true });
    says({ ref, words: 'Keeper of the tally.', instead: 'She keeps the tally.' }, { ref, words: 'I do not know yet.', instead: 'She has read it.' }, { ref, words: 'She is thirty.', instead: 'At thirty.' }); const { id } = await a.ask(); equal(a.all() === before, true, 'nothing yet'); const all = (await a.call('POST', `/asked/${id}/take`, {})).asked; equal([all.stayed, all.changes.map((c) => c.state)], [undefined, ['made', 'made', 'made']], at + ', all'); const whole = a.all(); await a.call('POST', `/asked/${id}/back`, {}); equal(a.all(), before, 'out');
    const two = await a.ask(); for (const c of ['c3', 'c1', 'c2']) equal((await a.call('POST', `/asked/${two.id}/take`, { only: [c] })).asked.stayed, undefined, at + ', ' + c); equal(a.all(), whole, 'one by one'); for (const c of ['c2', 'c3', 'c1']) await a.call('POST', `/asked/${two.id}/back`, { only: [c] }); equal(a.all(), before, 'and out'); }
  const a = await open({ texts: [ONE, 'Keeper of the tally.\n\nI do not know yet.\n\nShe is thirty.\n', THREE] }); await a.call('PUT', '/belongs', { showFirst: true }); says(...[['Keeper of', 'She keeps'], ['I do not know', 'She does not know'], ['She is thirty', 'At thirty']].map(([words, instead]) => ({ ref: `${MS}/02`, words, instead }))); const { id } = await a.ask(); await a.call('POST', `/asked/${id}/take`, { only: ['c1', 'c3'] }); const [s] = (await a.call('GET', '/suggestions')).suggestions; ok(a.chapter(2).includes(s.before + s.words + s.after), 'the one that waits is told what stands beside it now');
});
await check('Show me first: the last paragraphs go all at once or one by one, a whole chapter too, and come back as they were', async () => {
  for (const [text, left] of [['Intro paragraph.\n\nPara one.\n\nPara two.\n', 'Intro paragraph.\n'], ['Para one.\n\nPara two.\n', '\n']]) for (const order of [[['c1', 'c2']], [['c2'], ['c1']], [['c1'], ['c2']]]) {
    const a = await open({ texts: [ONE, text, THREE] }); await a.call('PUT', '/belongs', { showFirst: true }); says(...['Para one.', 'Para two.'].map((words) => ({ ref: `${MS}/02`, words, instead: '' }))); const { id } = await a.ask({ about: { n: 2 } }); equal(a.chapter(2), text, 'nothing yet');
    for (const what of ['take', 'back']) { for (const only of order) equal((await a.call('POST', `/asked/${id}/${what}`, { only })).asked.stayed, undefined, `${what} ${only || 'all'}`); equal(a.chapter(2), what === 'take' ? left : text, `${what}: ${order.join(', ') || 'all'}`); }
  }
});
await check('Show me first: what only adds words waits like the rest, and is not put in a second time', async () => {
  const q = 'A first paragraph here.\n\n“Quoted words” [@src] end.\n', a = await open({ texts: [q, ''] }); await a.call('PUT', '/belongs', { showFirst: true }); says({ ref: `${MS}/01`, words: '“Quoted words” [@src] end.', instead: 'Before it, “Quoted words” [@src] end.' }, { ref: `${MS}/02`, words: '', instead: 'Tobit woke up.' }); const r = await a.ask({ about: {} });
  equal(r.changes.map((c) => [c.state, c.problem]), [['waiting', undefined], ['waiting', undefined]], 'they wait'); await a.save(1, q.replace('“Quoted', 'Before it, “Quoted')); const t = (await a.call('POST', `/asked/${r.id}/take`, {})).asked; equal(a.chapter(1), q.replace('“Quoted', 'Before it, “Quoted'), 'you had typed it yourself'); equal([a.chapter(2).trim(), t.changes.map((c) => [c.state, c.problem])], ['Tobit woke up.', [['made', undefined], ['made', undefined]]], 'and both are in');
});
await check('no page is laid into a private folder, nor anywhere when no notes belong to the novel', async () => {
  const a = await open(); await setFolderAgentAccess(a.dir, 'The Salt Assize/World', false); says({ page: 'The Salt Assize/World/Injected', text: 'x' }, KNOWS); const r = await a.ask(); equal([a.note('The Salt Assize/World/Injected.md'), r.pages.map((p) => p.state)], [null, ['lost', 'made']], 'private'); ok(JSON.parse(fs.readFileSync(path.join(a.at, 'asked', r.id + '.json'), 'utf8')).pages[0].text === 'x', 'its words are not lost');
  await a.call('PUT', '/belongs', { folders: [] }); says({ page: 'Sneaky', text: 'y' }); equal((await a.ask({ about: { n: 2 } })).pages.map((p) => p.state), ['lost'], 'none'); equal(a.note('The Salt Assize/Sneaky.md'), null, 'nowhere');
});
await check('what has become private since is not sent when you answer, and what is sent stands written down', async () => {
  const a = await open(); says({ ...COUNT, instead: 'and Ines did not ask.\n\nThe pans hold the secret salt.' }, WHY, { page: 'People/SecretPage', text: 'z' }); const { id } = await a.ask(), on = async () => { says(); await a.ask({ after: id, about: { n: 2 }, ask: 'Now check chapter 2.' }); return seen[0].prompt; }, all = ['secret salt', 'SecretPage', 'Now it holds', 'your change stands', 'Make her reasons'], whole = await on(), told = JSON.stringify((await listOutbound(a.dir, {}))[0]); equal(all.filter((x) => !whole.includes(x)), [], 'all of it goes along');
  await setExclusion(a.dir, `${MS}/01`, true); await setFolderAgentAccess(a.dir, 'The Salt Assize/People', false); const prompt = await on(); equal(all.filter((x) => prompt.includes(x)), [], 'nothing of it is sent'); ok(/what you asked before/i.test(told) && told.includes('measured short') && told.includes('Make her reasons') && told.includes('The salt law'), 'written down: ' + told.slice(0, 300));
  const b = await open({ texts: [] }); fs.writeFileSync(path.join(b.at, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Assize', kind: 'novel', chapters: [] })); await setExclusion(b.dir, MS, true); equal((await b.call('POST', '/asked', { agent: 'claude', ask: 'x', about: {} })).status, 403, 'a private novel, also before its first chapter');
});
await check('what it said before is not sent on when something that was open to it then no longer is', async () => {
  const LAW = 'The Salt Assize/World/The salt law.md'; for (const [how, goes, then] of [['closed', false, async (a) => { await a.call('PUT', '/belongs', { folders: ['The Salt Assize/People'] }); await setFolderAgentAccess(a.dir, 'The Salt Assize/World', false); }], ['closed, and then in the trash', false, async (a) => { await setExclusion(a.dir, 'note:' + LAW, true); await trashPath(a.dir, LAW); }], ['only in the trash', true, (a) => trashPath(a.dir, LAW)], ['as it was', true, () => {}]]) {
    const a = await open(); says(WHY); const { id, within } = await a.ask(); equal(within, undefined, 'it is nobody’s concern'); await then(a); says(); await a.ask({ after: id, about: { n: 2 }, ask: 'Go on.' }); equal([seen[0].prompt.includes('You answered: Now it holds.'), seen[0].prompt.includes('The writer asked: Make her reasons')], [goes, goes], how);
  }
});
await check('nor when a page it wrote, one that came while it was at work, or one it read elsewhere was closed since', async () => {
  const late = 'The Salt Assize/World/Late.md', wrote = { page: 'People/Secret', text: 'Hers alone.' }, reads = (a) => ({ first: () => recordOutbound(a.dir, { agent: 'claude', purpose: 'mcp:read_passage', place: 'mcp', items: [{ ref: 'note:Diary/Today.md', kind: 'note', title: 'Today', text: 'x' }] }) }), comes = (a) => ({ first: () => createNote(a.dir, { path: late, content: 'It came late.\n' }) });
  for (const [with_, ref] of [[() => wrote, 'The Salt Assize/People/Secret.md'], [comes, late], [reads, 'Diary/Today.md'], [reads, null]]) {
    const a = await open(); says(WHY, with_(a)); const { id } = await a.ask(); if (ref) await setExclusion(a.dir, 'note:' + ref, true); says(); await a.ask({ after: id, about: { n: 2 }, ask: 'Go on.' }); equal([seen[0].prompt.includes('You answered: Now it holds.'), seen[0].prompt.includes('The writer asked: Make her reasons')], [!ref, !ref], ref || 'else it goes along');
  }
});
await check('what is private is neither sent nor changed', async () => {
  const a = await open(); await setExclusion(a.dir, `${MS}/01`, true); await setFolderAgentAccess(a.dir, 'The Salt Assize/World', false); says(COUNT, WHY, { ref: 'note:The Salt Assize/World/The salt law.md', words: 'hanging', instead: 'small' }); const r = await a.ask(); equal(r.changes.map((c) => c.state), ['lost', 'made', 'lost'], 'not changed'); equal([a.chapter(1), a.note('The Salt Assize/World/The salt law.md')], [ONE, LAW], 'as they were');
  ok(!seen[0].prompt.includes('The salt law') && !seen[0].prompt.includes('C1'), 'not named'); equal((await a.call('POST', '/asked', { agent: 'claude', ask: 'x', about: { n: 1 } })).status, 403, 'and cannot be pointed at'); equal((await a.call('POST', '/asked', { agent: 'claude', ask: 'x', about: { path: 'Diary/Today.md' } })).status, 404, 'nor what is not of the novel');
});
await check('it stops at once, changes nothing then, and goes on only when you say so', async () => {
  const a = await open(), before = a.all(); let ended = false, called; const hears = new Promise((ok) => { called = ok; }); setConversationRunner(({ signal }) => new Promise((_, no) => { called(); signal.addEventListener('abort', () => { ended = true; no(new Error('ended')); }); })); const { id } = await a.ask({}, 'running'); await hears; const r = (await a.call('POST', `/asked/${id}/stop`)).asked; equal([r.state, ended, a.all() === before, r.problem], ['stopped', true, true, undefined], 'stopped');
  await a.ask({}, 'running'); await a.srv.close(); says(WHY); await a.start(); equal((await a.call('GET', '/asked')).asked.map((x) => x.state), ['stopped', 'stopped'], 'nothing begins by itself'); equal(seen.length, 0, 'nobody was called'); await a.call('POST', `/asked/${id}/go-on`); equal((await a.until(id, 'done')).calls, 2, 'on'); equal((await a.call('POST', `/asked/${id}/go-on`)).status, 409, 'and is done');
});
await check('a note or a folder you give another name keeps the work on it, also while an agent reads', async () => {
  const rename = async (a, from, to) => { const r = await fetch(`http://${a.srv.host}:${a.srv.port}/api/notes/move`, { method: 'POST', headers: { 'content-type': 'application/json', 'X-Alexandria-Token': a.srv.token }, body: JSON.stringify({ from, to }) }); equal(r.status, 200, await r.text()); }, INES = 'The Salt Assize/People/Ines Quarrie.md', MARSH = 'The Salt Assize/People/Ines Marsh.md';
  const a = await open(); says(HERS, WHY); const { id } = await a.ask(); await rename(a, INES, MARSH); let r = (await a.call('GET', '/asked/' + id)).asked; equal([r.about.path, r.changes[0].path, r.changes[0].where], [MARSH, MARSH, 'Ines Marsh'], 'it stands at the new name');
  r = (await a.call('POST', `/asked/${id}/back`, {})).asked; equal([r.stayed, a.note(MARSH), a.chapter(2)], [undefined, PAGE, TWO], 'and goes back there');
  says({ first: () => rename(a, MARSH, INES) }, { ...HERS, ref: 'note:' + MARSH }); r = await a.ask({ about: { path: MARSH } }); equal([r.changes.map((c) => c.state), r.changes[0].path, r.moved, a.note(INES).includes(HERS.instead)], [['made'], INES, undefined, true], 'renamed while it read');
  await rename(a, 'The Salt Assize', 'Salt'); says(); equal([(await a.ask({ about: { path: 'Salt/People/Ines Quarrie.md' } })).state, (await a.call('GET', '/asked/' + r.id)).asked.changes[0].path], ['done', 'Salt/People/Ines Quarrie.md'], 'the whole folder, though nobody had said it belongs to the novel');
  await setFolderAgentAccess(a.dir, 'Diary', false); says(HERS2); r = await a.ask({ about: { path: 'Salt/People/Ines Quarrie.md' } }); await rename(a, 'Salt/People/Ines Quarrie.md', 'Diary/Ines.md'); says(); await a.ask({ after: r.id, about: { n: 2 }, ask: 'Go on.' }); ok(!seen[0].prompt.includes('You answered: Now it holds.'), 'what it said of a page that is private by its new place is not sent on');
});
await check('all that names a note goes along with it: a link in a chapter, a discovery and the work on it', async () => {
  const INES = 'The Salt Assize/People/Ines Quarrie.md', MARSH = 'The Salt Assize/People/Ines Marsh.md', a = await open(), d = path.join(a.dir, 'discoveries', 'd-1.json'), linked = ONE + '\nSee [[Ines Quarrie]].\n'; await a.save(1, linked); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, JSON.stringify({ id: 'd-1', date: '2026-12-01', status: 'kept', agent: 'claude', title: 'Salt', thesis: 'Salt.', nodes: [{ ref: 'note:' + INES, start: 0, end: 4, quote: PAGE.slice(0, 4) }], sourceRefs: ['note:' + INES], answers: [] })); says(HERS); const { id } = await a.ask();
  const got = await (await fetch(`http://${a.srv.host}:${a.srv.port}/api/notes/move`, { method: 'POST', headers: { 'content-type': 'application/json', 'X-Alexandria-Token': a.srv.token }, body: JSON.stringify({ from: INES, to: MARSH }) })).json(); equal([got.updatedBeyond.length, got.followed], [1, 1], 'it says what else it wrote'); equal([a.chapter(1), JSON.parse(fs.readFileSync(d, 'utf8')).sourceRefs], [linked.replace('Quarrie]]', 'Marsh]]'), ['note:' + MARSH]], 'the link and the discovery');
  const r = (await a.call('GET', '/asked/' + id)).asked; equal([r.about.path, r.changes[0].path], [MARSH, MARSH], 'and the work'); await a.call('POST', `/asked/${id}/back`, {}); equal(a.note(MARSH), PAGE, 'which can be taken back');
});
await check('another agent sees who made a change and both versions, only while open', async () => {
  const a = await open();
  says(HERS, WHY);
  const prior = await a.ask();
  const compare = async () => {
    says();
    await a.ask({ after: prior.id, about: { n: 1 }, agent: 'codex', ask: 'Does this change hold?' });
    return seen[0].prompt;
  };
  const prompt = await compare();
  const history = /<before-[0-9a-f]+>\n([\s\S]*?)\n<\/before/.exec(prompt)?.[1] || '';
  ok(history.includes('Claude Code answered') && !history.includes('You answered') && !history.includes('your change') && !prompt.includes('work you did'), 'the answer belongs to Claude');
  const sent = (await listOutbound(a.dir, { agent: 'codex' }))[0];
  for (const c of prior.changes) {
    const pair = 'Before: ' + JSON.stringify(c.words) + '\nAfter: ' + JSON.stringify(c.instead);
    ok(history.includes('Claude Code changed this') && history.includes(pair), 'signed pair for ' + c.ref);
    ok(sent.items.some(i => i.ref === c.ref && i.text.includes(pair)), 'recorded for ' + c.ref);
  }
  const p = HERS.ref.slice(5), before = a.note(p);
  await saveNote(a.dir, p, '<!-- ' + before + ' -->');
  ok(!(await compare()).includes('Claude Code changed this'), 'a passage now kept to yourself');
  await saveNote(a.dir, p, before);
  await setExclusion(a.dir, HERS.ref, true);
  const closed = await compare();
  for (const s of [HERS.words, HERS.instead, 'Claude Code changed this']) ok(!closed.includes(s), 'neither version of a closed note');
});

await check('project instructions stay out of the ordinary note list and automatic reading', async () => {
  const dir = 'The Salt Assize/', notes = {
    'Rules/Voice.md': 'Ines must keep silent.',
    'skills/cold/SKILL.md': 'Ines speaks tersely.',
    'skills/cold/example.md': 'Ines whispers here.',
    'Tools/words/SKILL.md': 'Ines keeps count.',
    'Tools/words/guide.md': 'Ines loses count.',
    'Style.md': 'Ines writes in ink.',
  };
  const ordinary = {
    'Magic/Rules/Fire.md': 'Fire demands dry salt.',
    'Magic/Skills/Archery.md': 'Longbows warp in sea mist.',
  };
  const a = await open({ notes: Object.fromEntries(Object.entries({ ...notes, ...ordinary }).map(([k, v]) => [dir + k, v])) });
  await chooseRule(a.dir, { work: MS, path: dir + 'Style.md', mode: 'always' });
  await chooseRule(a.dir, { work: MS, path: dir + 'Rules/Voice.md', mode: 'when' });
  says();
  const r = await a.ask({ ask: '/cold Read this character.' });
  const { prompt } = seen[0];
  ok(prompt.includes('skill /cold, requested') && prompt.includes('Ines writes in ink.'), 'the chosen ones');
  const material = prompt.split('End of project rules.').at(-1);
  for (const k of Object.keys(notes)) ok(!material.includes(k) && !r.reads.notes.includes(dir + k), k);
  ok(material.includes('Ines Quarrie.md'), 'ordinary project notes stay');
  for (const k of Object.keys(ordinary)) ok(material.includes(k), 'ordinary note in Rules/Skills folder stays: ' + k);
  says();
  await a.ask({ about: { path: dir + 'Style.md' }, ask: 'Read this rule.' });
  ok(seen[0].prompt.includes('a page of their notes'), 'a rule itself can still be the subject');
});

await check('an answer goes on with what it knew', async () => {
  const a = await open(); says(WHY, HERS); const { id } = await a.ask(); await a.call('POST', `/asked/${id}/back`, { only: ['c2'] }); says(COUNT); const r = await a.ask({ about: undefined, after: id, ask: 'Good. Now chapter 1.' }); equal([r.after, r.about.path, r.agent], [id, 'The Salt Assize/People/Ines Quarrie.md', 'claude'], 'the same thing');
  const { prompt } = seen[0]; ok(prompt.includes('Make her reasons for leaving hold up.') && prompt.includes('Now it holds.') && prompt.includes('your change stands') && prompt.includes('took your change back'), 'what was asked, said, kept and taken back');
});
await check('what was being written when the light went out is known afterwards', async () => {
  const a = await open(); says(WHY, COUNT); const { id } = await a.ask(), file = path.join(a.at, 'asked', id + '.json'), r = JSON.parse(fs.readFileSync(file, 'utf8')); r.state = 'running'; for (const c of r.changes) c.state = 'making'; fs.writeFileSync(file, JSON.stringify(r)); await a.save(1, ONE); const now = (await a.call('GET', '/asked/' + id)).asked; equal([now.state, now.changes.map((c) => c.state)], ['done', ['made', 'waiting']], 'looked up in the words'); equal((await a.call('POST', `/asked/${id}/go-on`)).status, 409, 'nobody is asked twice'); equal((await a.call('POST', `/asked/${id}/back`, { only: ['c1'] })).asked.changes[0].state, 'back', 'and can be taken back'); equal(a.chapter(2), TWO, 'as it was');
});
await check('what its turn had not come for when the light went out is held to the same as the rest', async () => {
  const a = await open(); says(WHY, { ref: 'note:The Salt Assize/People/Ines Quarrie.md', words: 'born: Marrow Sound', instead: 'born: elsewhere' }, HERS); const kept = [], { rename } = fs.promises; fs.promises.rename = async (from, to) => { await rename(from, to); if (String(to).endsWith('a-0001.json')) kept.push(JSON.parse(fs.readFileSync(to, 'utf8'))); }; try { await a.ask(); } finally { fs.promises.rename = rename; }
  equal(kept.find((r) => r.changes[0]?.state === 'making').changes.map((c) => [c.state, c.problem]), [['making', undefined], ['lost', 'held'], ['waiting', undefined]], 'as it was written down');
});
await check('a version you brought back counts as taken back', async () => { const a = await open(); says(WHY); const r = await a.ask(); await a.save(2, TWO); equal((await a.call('POST', `/asked/${r.id}/back`, {})).asked.state, 'back', 'nothing is left to do'); equal(a.chapter(2), TWO, 'and nothing was done'); });
await check('words you pointed at go along, and a great novel still fits on a command line', async () => {
  const notes = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`The Salt Assize/World/A rather long name for a page of notes, number ${i}.md`, 'x\n'])), long = 'Ines said “"no" is no answer”. '.repeat(1500), a = await open({ texts: [ONE, TWO + '\n' + long, THREE], notes }); says(WHY);
  equal((await a.call('POST', '/asked', { agent: 'antigravity', ask: 'x', about: { n: 2, part: { words: 'Never written.' } } })).status, 409, 'not there'); equal((await a.call('GET', '/asked')).asked.length, 0, 'and nothing is kept of it'); equal((await a.call('POST', '/asked/plan', { agent: 'claude', about: { n: 0 } })).status, 404, 'no such chapter'); equal((await a.call('POST', '/asked/plan', { agent: 'claude', about: { n: 1, part: { words: 'wrote the count down.\r\n\r\nNobody spoke' } } })).status, 200, 'line ends of any kind'); await a.ask({ agent: 'antigravity', ask: 'y'.repeat(3900), about: { n: 2, part: { words: long.slice(0, 19_500) } } }); ok(seen[0].prompt.length + seen[0].prompt.match(/"/g).length < 32_700, 'many words pointed at: ' + seen[0].prompt.length); seen.length = 0; await a.ask({ agent: 'antigravity', about: { n: 2, part: { before: '', words: 'The carts stood ready.', after: '', at: 0 } } });
  const { prompt } = seen[0]; ok(prompt.length + prompt.match(/"/g).length < 32_000, 'length ' + prompt.length); ok(/pointed at, in \[ms-the-salt-assize\/02\]\nThe carts stood ready\./.test(prompt) && prompt.includes('more, which list_notes gives'), 'what it holds');
});
await check('what you are writing and what it wrote become one text; a paragraph you wrote in, if only at its end, stays yours', () => {
  const was = 'Ines counted the baskets, and then the rakes.\n\nNobody spoke.\n\nThe horse stood.\n', put = (id, words, instead) => ({ id, at: was.indexOf(words), before: was.slice(0, was.indexOf(words)).slice(-48), words, after: was.slice(was.indexOf(words) + words.length).slice(0, 48), instead }), changes = [put('c1', 'baskets', 'sacks'), put('c2', 'rakes', 'men'), put('c3', 'Nobody spoke', 'Nobody asked')];
  const theirs = changes.reduce((t, c) => t.replace(c.words, c.instead), was), one = (mine) => { const got = together(was, theirs, mine, changes); return [got.text, got.waits]; };
  equal(one(was.replace('The horse stood.', 'The horse stood. It rained.')), [theirs.replace('The horse stood.', 'The horse stood. It rained.'), []], 'clear of it'); equal(one(was.replace('Nobody spoke.', 'Nobody spoke. Not one.')), [theirs.replace('Nobody asked.', 'Nobody spoke. Not one.'), ['c3']], 'added at the end'); equal(one('Then ' + was), ['Then ' + was.replace('Nobody spoke', 'Nobody asked'), ['c1', 'c2']], 'added at the beginning'); equal(together(was, theirs + '\nMore.\n', was, changes), null, 'somebody else wrote too');
});
await check('a note tells which novel it belongs to', async () => { const a = await open(), of = async (p) => (await (await fetch(`http://${a.srv.host}:${a.srv.port}/api/novel-of?path=${encodeURIComponent(p)}`, { headers: { 'X-Alexandria-Token': a.srv.token } })).json()); equal([(await of('The Salt Assize/World/The salt law.md')).novel?.id, (await of('Diary/Today.md')).among], [MS, [{ id: MS, title: 'The Salt Assize' }]], 'which'); });

await check('put() enforces workReach: left-out items and actual agent rules/skills stay out, while ordinary notes in Rules/Skills folders change freely', async () => {
  const a = await open({
    notes: {
      'The Salt Assize/Rules/Voice.md': 'Keep sentences spare.\n',
      'The Salt Assize/Magic/Rules/Fire.md': 'Fire needs dry salt.\n',
      'The Salt Assize/Magic/Skills/Archery.md': 'Bows warp in fog.\n',
      'The Salt Assize/skills/cold/SKILL.md': '---\nname: cold\ndescription: Short lines.\n---\nWrite tersely.\n',
      'The Salt Assize/skills/cold/example.md': 'Sample terse line.\n',
    },
  });
  await chooseRule(a.dir, { work: MS, path: 'The Salt Assize/Rules/Voice.md', mode: 'always' });
  await setBookLeftOut(a.dir, MS, { ref: `${MS}/02`, kind: 'chapter', label: 'Chapter 2', leaveOut: true });
  await setBookLeftOut(a.dir, MS, { ref: 'note:The Salt Assize/World/The salt law.md', kind: 'note', label: 'The salt law', leaveOut: true });
  const ch2Before = a.chapter(2), lawBefore = a.note('The Salt Assize/World/The salt law.md');
  const voiceBefore = a.note('The Salt Assize/Rules/Voice.md');
  const skillBefore = a.note('The Salt Assize/skills/cold/SKILL.md');
  const exBefore = a.note('The Salt Assize/skills/cold/example.md');
  says(
    WHY,
    { ref: 'note:The Salt Assize/World/The salt law.md', words: 'salt', instead: 'brine' },
    { ref: 'note:The Salt Assize/Rules/Voice.md', words: 'spare.', instead: 'lush.' },
    { ref: 'note:The Salt Assize/skills/cold/SKILL.md', words: 'tersely.', instead: 'warmly.' },
    { ref: 'note:The Salt Assize/skills/cold/example.md', words: 'terse', instead: 'long' },
    { ref: 'note:The Salt Assize/Magic/Rules/Fire.md', words: 'dry salt.', instead: 'sea salt.' },
    { ref: 'note:The Salt Assize/Magic/Skills/Archery.md', words: 'fog.', instead: 'mist.' },
    { page: 'skills/cold/injected', text: 'Should not be created.' },
    { page: 'Magic/Rules/Water', text: 'Water answers the tide.' },
    { gone: 'note:The Salt Assize/World/The salt law.md' },
  );
  const r = await a.ask({ about: {}, ask: 'Revise the novel notes.' });
  equal(
    r.changes.map(c => [c.state, c.problem]),
    [
      ['lost', 'outside'],
      ['lost', 'outside'],
      ['lost', 'outside'],
      ['lost', 'outside'],
      ['lost', 'outside'],
      ['made', undefined],
      ['made', undefined],
    ],
    'left-out items and actual agent rules/skills refused; ordinary Magic/Rules and Magic/Skills notes changed'
  );
  equal(r.pages.map(p => [p.state, p.problem]), [['lost', 'outside'], ['made', undefined]], 'skill folder page refused; Magic/Rules page allowed');
  equal(r.gone.map(g => [g.state, g.problem]), [['lost', 'outside']], 'deletion of left-out note refused as outside');
  equal(a.chapter(2), ch2Before, 'left-out chapter unchanged');
  equal(a.note('The Salt Assize/World/The salt law.md'), lawBefore, 'left-out note unchanged');
  equal(a.note('The Salt Assize/Rules/Voice.md'), voiceBefore, 'chosen rule unchanged on whole-novel request');
  equal(a.note('The Salt Assize/skills/cold/SKILL.md'), skillBefore, 'SKILL.md unchanged');
  equal(a.note('The Salt Assize/skills/cold/example.md'), exBefore, 'skill companion unchanged');
  equal(a.note('The Salt Assize/Magic/Rules/Fire.md'), 'Fire needs sea salt.\n', 'Magic/Rules/Fire.md updated');
  equal(a.note('The Salt Assize/Magic/Skills/Archery.md'), 'Bows warp in mist.\n', 'Magic/Skills/Archery.md updated');

  // Step back restores the ordinary Magic/Rules and Magic/Skills notes cleanly.
  await a.call('POST', `/asked/${r.id}/back`, {});
  equal(a.note('The Salt Assize/Magic/Rules/Fire.md'), 'Fire needs dry salt.\n', 'Magic/Rules/Fire.md restored on Step back');
  equal(a.note('The Salt Assize/Magic/Skills/Archery.md'), 'Bows warp in fog.\n', 'Magic/Skills/Archery.md restored on Step back');

  // Direct request about a chosen rule still allows editing it (proposed/waiting until taken).
  says({ ref: 'note:The Salt Assize/Rules/Voice.md', words: 'spare.', instead: 'direct.' });
  const direct = await a.ask({ about: { path: 'The Salt Assize/Rules/Voice.md' }, ask: 'Tighten this rule.' });
  equal(direct.changes[0].state, 'waiting', 'direct request on chosen rule waits for approval');
  await a.call('POST', `/asked/${direct.id}/take`, { only: [direct.changes[0].id] });
  equal(a.note('The Salt Assize/Rules/Voice.md'), 'Keep sentences direct.\n', 'direct request change applies when taken');
});

await check('history keeps page reference when quoted plan exceeds budget and handles lost edits without before/after', async () => {
  const a = await open();
  const longPlan = 'Section notes: ' + 'harbor tide lantern '.repeat(55);
  says({ page: 'People/Long Plan', text: longPlan }, { ref: 'note:Diary/Today.md', words: 'a good name', instead: 'other' });
  const r1 = await a.ask({ ask: 'Draft a thorough long-form structural plan for this novel. ' + 'Details '.repeat(360) });
  // Follow up with another agent so before() tries to quote the page and also inspects the lost change (no before/after).
  says();
  await a.ask({ after: r1.id, agent: 'codex', about: undefined, ask: 'Review what was done.' });
  const { prompt } = seen[0];
  ok(prompt.includes('page [note:The Salt Assize/People/Long Plan.md]'), 'page ref kept even when full quote does not fit budget');
  ok(!prompt.includes('undefined'), 'lost edit without before/after never writes undefined');
});

await check('words are found and edited across omitted italics, NFD accents, and ellipses without losing untouched marks', () => {
  const draft = 'He *never* came back from the cafe\u0301... She _always_ knew.';
  const f1 = find(draft, 'He never came back from the caf\u00e9\u2026');
  ok(f1 && f1.words === 'He *never* came back from the cafe\u0301...', 'find matches omitted italics, NFD accent, and ellipsis');
  const f2 = find(draft, 'She always knew.');
  ok(f2 && f2.words === 'She _always_ knew.', 'find matches omitted underscore italics');

  // Untouched italics, NFD accents, and three dots stay verbatim when another word changes.
  const c1 = changeIn(draft, {
    words: 'He never came back from the caf\u00e9\u2026',
    instead: 'He never returned from the caf\u00e9\u2026',
  });
  ok(!c1.problem, 'loose changeIn succeeds: ' + JSON.stringify(c1));
  equal(c1.words, 'came back', 'narrowed to changed words only');
  equal(c1.instead, 'returned', 'untouched italics, NFD accent, and ... preserved');

  // Replacing an italicized word preserves its emphasis; deleting an italicized word leaves no dangling asterisk.
  const c2 = changeIn('He *never* slept.', { words: 'He never slept.', instead: 'He rarely slept.' });
  ok(!c2.problem && c2.words === 'never' && c2.instead === 'rarely', 'replaces inside emphasis: ' + JSON.stringify(c2));
  const c3 = changeIn('He *never* slept.', { words: 'He never slept.', instead: 'He slept.' });
  ok(!c3.problem && c3.words === '*never* ' && c3.instead === '', 'deletes whole emphasis cleanly: ' + JSON.stringify(c3));

  // Unmatched arithmetic stars and underscore identifiers are not stripped.
  equal(find('Compute 2 * 3 * 4 now.', 'Compute 2 3 4 now.'), null, 'arithmetic stars stay literal');
  equal(find('Call foo_bar_baz today.', 'Call foobarbaz today.'), null, 'identifier underscores stay literal');

  // An edit that starts or ends inside an italic or bold run never leaves a stray delimiter or drops
  // emphasis outside the changed words; when it cannot be applied cleanly it answers lost.
  const door = 'I saw the *old* man by the door. He did not move.';
  for (const [label, src, words, instead] of [
    ['straddle closing * replacement', door, 'old man', 'woman'],
    ['straddle opening * replacement', door, 'I saw the old', 'Then came'],
    ['straddle closing * deletion', door, 'old man by the door', ''],
    ['straddle opening * deletion keeping rest', 'He saw *the old* man there.', 'He saw the', ''],
    ['straddle closing * deletion multi-word', 'She was *very tired* that night.', 'very tired that night', ''],
    ['straddle opening ** deletion', 'I saw the **old** man.', 'the old', ''],
    ['straddle closing * deletion partial span', 'A *long, cold* winter came.', 'cold winter', ''],
    ['inner partial deletion straddling closing *', 'He saw *the old* man.', 'He saw the old man.', 'He saw the man.'],
  ]) {
    equal(changeIn(src, { words, instead }).problem, 'lost', label);
  }

  // Replacing inside an existing italic run with italicized words keeps italic rather than turning bold.
  const nested = changeIn(door, { words: 'the old man', instead: 'the *very old* man' });
  ok(!nested.problem, 'nested italic change succeeds: ' + JSON.stringify(nested));
  equal(layIn(door, [nested]).text, 'I saw the *very old* man by the door. He did not move.', 'stays italic, not bold');

  const nestedDirect = changeIn(door, { words: 'old', instead: '*very old*' });
  ok(!nestedDirect.problem, 'direct nested italic change succeeds: ' + JSON.stringify(nestedDirect));
  equal(layIn(door, [nestedDirect]).text, 'I saw the *very old* man by the door. He did not move.', 'direct replacement stays italic');

  const nestedBold = changeIn('I saw the **old** man.', { words: 'the old man', instead: 'the **very old** man' });
  ok(!nestedBold.problem, 'nested bold change succeeds: ' + JSON.stringify(nestedBold));
  equal(layIn('I saw the **old** man.', [nestedBold]).text, 'I saw the **very old** man.', 'stays bold, not triple');
});

await check('through the server, an agent edit straddling italics is recorded as lost and leaves the chapter untouched', async () => {
  const chapter = 'I saw the *old* man by the door. He did not move.\n';
  const a = await open({ texts: [ONE, chapter, THREE] });
  says(
    { ref: `${MS}/02`, words: 'old man', instead: 'woman' },
    { ref: `${MS}/02`, words: 'I saw the old', instead: 'Then came' },
    { ref: `${MS}/02`, words: 'old man by the door', instead: '' },
  );
  const r = await a.ask({ about: { n: 2 } });
  equal(r.changes.map((c) => c.state), ['lost', 'lost', 'lost'], 'all three straddling edits are lost');
  equal(a.chapter(2), chapter, 'chapter text stays completely untouched');
});

await check('Show me first: emptying a two-paragraph chapter meanwhile keeps it empty when putting the work in', async () => {
  const twoParas = 'Para one.\n\nPara two.\n';
  const a = await open({ texts: [ONE, twoParas, THREE] });
  await a.call('PUT', '/belongs', { showFirst: true });
  says(
    { ref: `${MS}/02`, words: 'Para one.', instead: '' },
    { ref: `${MS}/02`, words: 'Para two.', instead: '' },
  );
  const { id } = await a.ask({ about: { n: 2 } });
  await a.save(2, '\n');
  const taken = (await a.call('POST', `/asked/${id}/take`, { only: ['c1', 'c2'] })).asked;
  equal(a.chapter(2), '\n', 'chapter stays empty');
  equal(taken.stayed, ['c1', 'c2'], 'both waiting deletions report stayed instead of made');
  equal(taken.changes.map((c) => c.state), ['waiting', 'waiting'], 'neither deletion falsely marked made');

  // Guarded quote insertion paired with deletions must not insert text into an emptied chapter either.
  const guardedTwo = 'Para one.\n\n“Quoted words” [@src] end.\n';
  const b = await open({ texts: [ONE, guardedTwo, THREE] });
  await b.call('PUT', '/belongs', { showFirst: true });
  says(
    { ref: `${MS}/02`, words: 'Para one.', instead: '' },
    { ref: `${MS}/02`, words: '“Quoted words” [@src] end.', instead: 'Before it, “Quoted words” [@src] end.' },
  );
  const r2 = await b.ask({ about: { n: 2 } });
  await b.save(2, '\n');
  const t2 = (await b.call('POST', `/asked/${r2.id}/take`, { only: ['c1', 'c2'] })).asked;
  equal(b.chapter(2), '\n', 'emptied chapter is never restored or written into');
  equal(t2.stayed, ['c1', 'c2'], 'changes stay unapplied');
});

await check('Step back follows notes renamed or moved outside the app, even after a restart or an unrelated edit', async () => {
  const BRAM = 'The Salt Assize/People/Bram.md', BRAM_TEXT = 'Bram walks the north wall.\n\nHe carries an iron lantern.\n';
  const a = await open({ notes: { [BRAM]: BRAM_TEXT } });
  says(
    { ref: 'note:' + BRAM, words: 'an iron lantern.', instead: 'a brass lantern.' },
    { page: 'People/Bram Ledger', text: 'Bram keeps the gate tally.' },
  );
  const r = await a.ask({ about: { path: BRAM }, ask: 'Update Bram.' });
  ok(a.note(BRAM).includes('a brass lantern.') && a.note('The Salt Assize/People/Bram Ledger.md'), 'work written');

  // Rename and move both notes outside the app, plus add an unrelated edit to the changed note, then restart.
  const notesDir = path.join(a.dir, 'memory', 'notes');
  const castDir = path.join(notesDir, 'The Salt Assize', 'Cast');
  fs.mkdirSync(castDir, { recursive: true });
  const movedBram = 'The Salt Assize/Cast/Bram North.md';
  const movedLedger = 'The Salt Assize/Cast/Bram Record.md';
  fs.renameSync(path.join(notesDir, BRAM), path.join(notesDir, movedBram));
  fs.renameSync(path.join(notesDir, 'The Salt Assize/People/Bram Ledger.md'), path.join(notesDir, movedLedger));
  fs.writeFileSync(path.join(notesDir, movedBram), fs.readFileSync(path.join(notesDir, movedBram), 'utf8').replace('north wall.', 'north wall at dusk.'));
  await a.srv.close();
  await a.start();

  const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
  equal([back.state, back.stayed], ['back', undefined], 'Step back reaches both notes moved outside the app');
  equal(a.note(movedBram), 'Bram walks the north wall at dusk.\n\nHe carries an iron lantern.\n', 'agent edit undone while outside edit stays');
  equal(a.note(movedLedger), null, 'renamed new page moved to trash');
  equal([back.changes[0].path, back.pages[0].path], [movedBram, movedLedger], 'record updated to new paths');

  // Put it in again works at the new paths too.
  const again = (await a.call('POST', `/asked/${r.id}/take`, {})).asked;
  equal([again.state, again.stayed], ['done', undefined], 'Put it in again succeeds at moved paths');
  ok(a.note(movedBram).includes('a brass lantern.') && a.note(movedLedger), 'restored at new paths');
});

await check('a new page still steps back after a linked note is renamed, unless you also edited the page yourself', async () => {
  const rename = async (a, from, to) => {
    const res = await fetch(`http://${a.srv.host}:${a.srv.port}/api/notes/move`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Alexandria-Token': a.srv.token },
      body: JSON.stringify({ from, to }),
    });
    equal(res.status, 200, await res.text());
  };
  const a = await open();
  says({ page: 'People/Bram Dossier', text: 'Notes on [[Ines Quarrie]] and [[The salt law]].' });
  const r1 = await a.ask({ ask: 'Create dossier.' });
  const dossier = 'The Salt Assize/People/Bram Dossier.md';
  ok(a.note(dossier).includes('[[Ines Quarrie]]'), 'new page links to Ines Quarrie');

  await rename(a, 'The Salt Assize/People/Ines Quarrie.md', 'The Salt Assize/People/Ines Marsh.md');
  ok(a.note(dossier).includes('[[Ines Marsh]]'), 'app rewrote link in new page');
  const back1 = (await a.call('POST', `/asked/${r1.id}/back`, {})).asked;
  equal([back1.state, back1.stayed, a.note(dossier)], ['back', undefined, null], 'app link rewrite does not block Step back');

  // Negative case: if you edited the new page yourself before a link rewrite, Step back must keep it.
  says({ page: 'People/Cora Dossier', text: 'Notes on [[The salt law]].' });
  const r2 = await a.ask({ about: { path: 'The Salt Assize/People/Ines Marsh.md' }, ask: 'Create second dossier.' });
  const dossier2 = 'The Salt Assize/People/Cora Dossier.md';
  await saveNote(a.dir, dossier2, a.note(dossier2) + '\nMy own note.\n');
  await rename(a, 'The Salt Assize/World/The salt law.md', 'The Salt Assize/World/The brine law.md');
  ok(a.note(dossier2).includes('[[The brine law]]') && a.note(dossier2).includes('My own note.'), 'both your edit and link rewrite stand');
  const back2 = (await a.call('POST', `/asked/${r2.id}/back`, {})).asked;
  equal([back2.state, back2.stayed], ['done', ['p1']], 'page edited by you stays on Step back');
  ok(a.note(dossier2).includes('My own note.'), 'your words kept');
});

await check('a folder renamed while the agent works does not come back when new pages land', async () => {
  const rename = async (a, from, to) => {
    const res = await fetch(`http://${a.srv.host}:${a.srv.port}/api/notes/move`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Alexandria-Token': a.srv.token },
      body: JSON.stringify({ from, to }),
    });
    equal(res.status, 200, await res.text());
  };
  const a = await open();
  const notesDir = path.join(a.dir, 'memory', 'notes');
  says(
    { first: async () => { await rename(a, 'The Salt Assize/People', 'The Salt Assize/Characters'); } },
    { ...HERS, ref: 'note:The Salt Assize/People/Ines Quarrie.md' },
    { page: 'People/Alder', text: 'Alder guards the south pier.' },
    { page: 'The Salt Assize/People/Cora', text: 'Cora keeps the harbour bell.' },
  );
  const r = await a.ask({ about: { path: 'The Salt Assize/People/Ines Quarrie.md' }, ask: 'Add companions.' });
  equal(fs.existsSync(path.join(notesDir, 'The Salt Assize', 'People')), false, 'old People folder was not recreated');
  equal(r.pages.map((p) => [p.state, p.path]), [['made', 'The Salt Assize/Characters/Alder.md'], ['made', 'The Salt Assize/Characters/Cora.md']], 'new pages landed in renamed folder');
  ok(a.note('The Salt Assize/Characters/Alder.md') && a.note('The Salt Assize/Characters/Cora.md'), 'files written under Characters');
  const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
  equal([back.state, back.stayed, a.note('The Salt Assize/Characters/Alder.md'), a.note('The Salt Assize/Characters/Cora.md')], ['back', undefined, null, null], 'Step back removes both cleanly');

  // Chained rename: subfolder renamed, then root novel folder renamed while agent works.
  says(
    { first: async () => { await rename(a, 'The Salt Assize/Characters', 'The Salt Assize/Cast'); await rename(a, 'The Salt Assize', 'Salt'); } },
    { page: 'Characters/Dorian', text: 'Dorian rows the ferry.' },
  );
  const r2 = await a.ask({ about: { path: 'The Salt Assize/Characters/Ines Quarrie.md' }, ask: 'Add ferryman.' });
  equal(fs.existsSync(path.join(notesDir, 'Salt', 'Characters')), false, 'old subfolder not recreated under renamed root');
  equal(fs.existsSync(path.join(notesDir, 'The Salt Assize')), false, 'old root folder not recreated');
  equal(r2.pages[0].path, 'Salt/Cast/Dorian.md', 'page followed both renames');
});

await check('mixed line endings, pure CRLF, and UTF-8 BOM are preserved across agent edits and Step back', async () => {
  const MIXED_BOM = '\uFEFFFirst line.\r\nSecond line.\nThird line.\r\nFourth line.\n';
  const CRLF_BOM = '\uFEFFAlpha.\r\nBeta.\r\n';
  equal(asItWas(MIXED_BOM, '\uFEFFFirst line.\nSecond line, revised.\nThird part one.\nThird part two.\nFourth line.\n'), '\uFEFFFirst line.\r\nSecond line, revised.\nThird part one.\r\nThird part two.\r\nFourth line.\n', 'asItWas preserves per-line mixed endings and BOM');
  equal(asItWas(CRLF_BOM, '\uFEFFAlpha.\nBeta.\nGamma.\n'), '\uFEFFAlpha.\r\nBeta.\r\nGamma.\r\n', 'asItWas keeps pure CRLF and BOM');

  const REL_MIXED = 'The Salt Assize/People/Mixed.md';
  const REL_CRLF = 'The Salt Assize/People/Crlf.md';
  const a = await open({ notes: { [REL_MIXED]: MIXED_BOM, [REL_CRLF]: CRLF_BOM } });
  says(
    { ref: 'note:' + REL_MIXED, words: 'Second line.', instead: 'Second line, revised.' },
    { ref: 'note:' + REL_MIXED, words: 'Third line.', instead: 'Third part one.\nThird part two.' },
    { ref: 'note:' + REL_CRLF, words: 'Beta.', instead: 'Beta, updated.' },
  );
  const r = await a.ask({ about: { path: REL_MIXED }, ask: 'Revise lines.' });
  equal(a.note(REL_MIXED), '\uFEFFFirst line.\r\nSecond line, revised.\nThird part one.\r\nThird part two.\r\nFourth line.\n', 'mixed file keeps exact per-line endings and BOM after agent edit');
  equal(a.note(REL_CRLF), '\uFEFFAlpha.\r\nBeta, updated.\r\n', 'CRLF file keeps CRLF and BOM after agent edit');
  const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
  equal([back.state, back.stayed], ['back', undefined], 'Step back succeeds');
  equal(a.note(REL_MIXED), MIXED_BOM, 'mixed file returns byte-for-byte identical after Step back');
  equal(a.note(REL_CRLF), CRLF_BOM, 'CRLF file returns byte-for-byte identical after Step back');
});

await check('Step back, put in, and Step forward never rewrite a look-alike sheet when the changed block or line is gone or moved', async () => {
  const REL = 'The Salt Assize/People/Roster.md';
  const BRAM = '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: nineteen\n- Coat: dark wool\n- Home: Northgate\n';
  const CORA = '## Cora\n- Role: guard of the north wall\n- Eyes: grey\n- Age: twenty\n- Coat: dark wool\n- Home: Northgate\n';
  const TWO_SHEETS = BRAM + '\n' + CORA;

  // 1. Four steps: two look-alike sheets, change one, cut that whole block, Step back -> Cora untouched, change stays with the line.
  {
    const a = await open({ notes: { [REL]: TWO_SHEETS } });
    says({ ref: 'note:' + REL, words: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: nineteen', instead: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: twenty' });
    const r = await a.ask({ about: { path: REL }, ask: 'Bram is twenty.' });
    ok(a.note(REL).includes('## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: twenty'), 'Bram updated');
    await saveNote(a.dir, REL, CORA);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal(a.note(REL), CORA, 'Cora is untouched when Bram block is cut');
    equal([back.state, back.stayed, back.changes[0].state], ['done', ['c1'], 'made'], 'change stays and is reported');
    ok(stayedNote(back, 'back').includes('- Age: twenty') && stayedNote(back, 'back').includes('you have written there since.'), 'stayed message names the line: ' + stayedNote(back, 'back'));
  }

  // 1b. Mirror check for standsAs: Cora already holds the original value ("nineteen"); cutting Bram must still report stayed, never "back".
  {
    const coraNineteen = CORA.replace('Age: twenty', 'Age: nineteen');
    const a = await open({ notes: { [REL]: BRAM + '\n' + coraNineteen } });
    says({ ref: 'note:' + REL, words: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: nineteen', instead: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: twenty' });
    const r = await a.ask({ about: { path: REL }, ask: 'Bram is twenty.' });
    await saveNote(a.dir, REL, coraNineteen);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal(a.note(REL), coraNineteen, 'Cora untouched');
    equal([back.state, back.stayed], ['done', ['c1']], 'standsAs does not mistake Cora for Bram');
  }

  // 1c. Deletion undo (empty `instead`): deleting a line in Bram, then cutting Bram, never re-inserts into Cora.
  {
    const coraNoAge = CORA.replace('- Age: twenty\n', '');
    const a = await open({ notes: { [REL]: BRAM + '\n' + coraNoAge } });
    says({ ref: 'note:' + REL, words: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: nineteen\n- Coat: dark wool', instead: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Coat: dark wool' });
    const r = await a.ask({ about: { path: REL }, ask: 'Drop Bram age.' });
    await saveNote(a.dir, REL, coraNoAge);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal(a.note(REL), coraNoAge, 'deletion undo never inserts into Cora');
    equal([back.state, back.stayed], ['done', ['c1']], 'deletion stays reported');
  }

  // 1d. Putting a change in (Show me first) and Step forward (Put it in again) never touch Cora after Bram is cut.
  {
    const bothNineteen = BRAM + '\n' + CORA.replace('Age: twenty', 'Age: nineteen');
    const a = await open({ notes: { [REL]: bothNineteen } });
    await a.call('PUT', '/belongs', { showFirst: true });
    says({ ref: 'note:' + REL, words: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: nineteen', instead: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: twenty' });
    const r = await a.ask({ about: { path: REL }, ask: 'Bram is twenty.' });
    const onlyCora = CORA.replace('Age: twenty', 'Age: nineteen');
    await saveNote(a.dir, REL, onlyCora);
    const taken = (await a.call('POST', `/asked/${r.id}/take`, {})).asked;
    equal(a.note(REL), onlyCora, 'Show me first take never touches Cora');
    equal(taken.stayed, ['c1'], 'take reports stayed');

    // Step forward: apply on both sheets, Step back, cut Bram, then Put it in again -> Cora stays untouched.
    await a.call('PUT', '/belongs', { showFirst: false });
    await saveNote(a.dir, REL, bothNineteen);
    const r2 = await a.ask({ about: { path: REL }, ask: 'Bram is twenty.' });
    await a.call('POST', `/asked/${r2.id}/back`, {});
    equal(a.note(REL), bothNineteen, 'clean Step back while Bram is present');
    await saveNote(a.dir, REL, onlyCora);
    const fwd = (await a.call('POST', `/asked/${r2.id}/take`, {})).asked;
    equal(a.note(REL), onlyCora, 'Put it in again never touches Cora');
    equal(fwd.stayed, ['c1'], 'Step forward reports stayed');
  }

  // 2. Only the changed line removed (including long lines >= 12 letters and >= 40 chars): Cora stays untouched.
  {
    const longBram = '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Watch: stands silent at the north wall gate until dawn breaks\n- Coat: dark wool\n- Home: Northgate\n';
    const longCora = '## Cora\n- Role: guard of the north wall\n- Eyes: grey\n- Watch: stands quiet at the north wall gate until dawn breaks\n- Coat: dark wool\n- Home: Northgate\n';
    const a = await open({ notes: { [REL]: longBram + '\n' + longCora } });
    says({ ref: 'note:' + REL, words: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Watch: stands silent at the north wall gate until dawn breaks', instead: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Watch: stands quiet at the north wall gate until dawn breaks' });
    const r = await a.ask({ about: { path: REL }, ask: 'Quiet watch.' });
    const withoutLine = a.note(REL).replace('- Watch: stands quiet at the north wall gate until dawn breaks\n', '');
    await saveNote(a.dir, REL, withoutLine);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal(a.note(REL), withoutLine, 'removing only the changed line never touches Cora even for >40-char line');
    equal([back.state, back.stayed], ['done', ['c1']], 'reports stayed');
  }

  // 3. Block moved to another note: Cora in original note and moved block in new note stay untouched.
  {
    const MOVED = 'The Salt Assize/People/Bram.md';
    const a = await open({ notes: { [REL]: TWO_SHEETS } });
    says({ ref: 'note:' + REL, words: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: nineteen', instead: '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: twenty' });
    const r = await a.ask({ about: { path: REL }, ask: 'Bram is twenty.' });
    const bramNow = BRAM.replace('Age: nineteen', 'Age: twenty');
    await createNote(a.dir, { path: MOVED, content: bramNow });
    await saveNote(a.dir, REL, CORA);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([a.note(REL), a.note(MOVED), back.stayed], [CORA, bramNow, ['c1']], 'moving block to another note leaves both untouched');
  }
});

await check('three look-alike sheets with one changed twice, templated headings, and a three-item duplicate list', async () => {
  const REL = 'The Salt Assize/People/Three.md';
  const sheet = (name, age, role = 'guard of the north wall') => `## ${name}\n- Role: ${role}\n- Eyes: grey\n- Age: ${age}\n- Coat: dark wool\n- Home: Northgate\n`;

  // 4. Three sheets alike, middle sheet (Cora) changed twice (two changes in one work, and two works in sequence).
  {
    const base = [sheet('Bram', 'nineteen'), sheet('Cora', 'twenty'), sheet('Dorian', 'twenty')].join('\n');
    const a = await open({ notes: { [REL]: base } });
    says(
      { ref: 'note:' + REL, words: '## Cora\n- Role: guard of the north wall\n- Eyes: grey\n- Age: twenty', instead: '## Cora\n- Role: captain of the north wall\n- Eyes: grey\n- Age: nineteen' },
    );
    const r1 = await a.ask({ about: { path: REL }, ask: 'Update Cora role and age.' });
    equal(r1.changes.map((c) => c.state), ['made'], 'first change made');
    says({ ref: 'note:' + REL, words: '## Cora\n- Role: captain of the north wall\n- Eyes: grey\n- Age: nineteen', instead: '## Cora\n- Role: captain of the north wall\n- Eyes: grey\n- Age: twenty-one' });
    const r2 = await a.ask({ about: { path: REL }, ask: 'Make Cora twenty-one.' });
    ok(a.note(REL).includes('## Cora\n- Role: captain of the north wall\n- Eyes: grey\n- Age: twenty-one'), 'Cora changed twice');
    // While Cora is present, stepping back r2 then r1 restores both cleanly without touching Bram or Dorian.
    equal((await a.call('POST', `/asked/${r2.id}/back`, {})).asked.stayed, undefined, 'r2 steps back cleanly');
    equal((await a.call('POST', `/asked/${r1.id}/back`, {})).asked.stayed, undefined, 'r1 steps back cleanly');
    equal(a.note(REL), base, 'all three sheets back to original');

    // Now put r1 back in (so Cora has Age: nineteen, matching Bram, and sits right above Dorian!), then cut Cora!
    await a.call('POST', `/asked/${r1.id}/take`, {});
    const withoutCora = [sheet('Bram', 'nineteen'), sheet('Dorian', 'twenty')].join('\n');
    await saveNote(a.dir, REL, withoutCora);
    const back = (await a.call('POST', `/asked/${r1.id}/back`, {})).asked;
    equal(a.note(REL), withoutCora, 'cutting middle sheet Cora never rewrites Bram (even though Bram now sits directly above Dorian)');
    equal(back.stayed, ['c1'], 'stayed reported');

    // Unheaded three-block variant differing only at the bottom field: cutting middle never touches block 3.
    const unheaded = (home, age) => `- Role: guard\n- Eyes: grey\n- Age: ${age}\n- Home: ${home}\n`;
    const uBase = [unheaded('Northgate', 'nineteen'), unheaded('Eastgate', 'twenty'), unheaded('Westgate', 'nineteen')].join('\n');
    const cMid = { ...layIn(uBase, [{ id: 'c1', ...changeIn(uBase, { words: '- Age: twenty\n- Home: Eastgate', instead: '- Age: nineteen\n- Home: Eastgate' }, { note: true }) }]).done[0], state: 'made' };
    const uCut = [unheaded('Northgate', 'nineteen'), unheaded('Westgate', 'nineteen')].join('\n');
    equal(turned(uCut, [cMid], ['c1'], true).done, [], 'unheaded cut middle never jumps to third block');
  }

  // 5. Templated headings (repeated subheadings under distinct parent headings).
  {
    const act = (n, status) => `# Act ${n}\n\n## Opening\n\n### Notes\n- Status: ${status}\n- Cue: lantern\n`;
    const acts = [act('One', 'final'), act('Two', 'draft'), act('Three', 'final')].join('\n');
    const a = await open({ notes: { [REL]: acts } });
    says({ ref: 'note:' + REL, words: '# Act Two\n\n## Opening\n\n### Notes\n- Status: draft', instead: '# Act Two\n\n## Opening\n\n### Notes\n- Status: final' });
    const r = await a.ask({ about: { path: REL }, ask: 'Mark Act Two final.' });
    // Editing Act Two's Cue still allows Step back on Act Two's Status because # Act Two uniquely identifies it.
    const cueEdited = a.note(REL).replace('# Act Two\n\n## Opening\n\n### Notes\n- Status: final\n- Cue: lantern', '# Act Two\n\n## Opening\n\n### Notes\n- Status: final\n- Cue: brass bell');
    await saveNote(a.dir, REL, cueEdited);
    equal((await a.call('POST', `/asked/${r.id}/back`, {})).asked.stayed, undefined, 'Act Two steps back cleanly even after Cue edit');
    ok(a.note(REL).includes('# Act Two\n\n## Opening\n\n### Notes\n- Status: draft\n- Cue: brass bell'), 'Act Two restored and Cue edit kept');
    // Put back, then cut Act Two completely -> Act One and Act Three stay untouched.
    await a.call('POST', `/asked/${r.id}/take`, {});
    const noActTwo = [act('One', 'final'), act('Three', 'final')].join('\n');
    await saveNote(a.dir, REL, noActTwo);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([a.note(REL), back.stayed], [noActTwo, ['c1']], 'cutting Act Two never touches Act One or Act Three');
  }

  // 6. A list with the same item three times.
  {
    const bare = '- lantern\n- lantern\n- lantern\n';
    const c = { id: 'c1', state: 'made', ...changeIn(bare, { words: '- lantern\n- lantern\n- lantern', instead: '- lantern\n- oil lamp\n- lantern' }, { note: true }) };
    const laid = layIn(bare, [c]);
    equal(laid.text, '- lantern\n- oil lamp\n- lantern\n', 'middle item changed');
    equal(turned(laid.text, laid.done.map((d) => ({ ...d, state: 'made' })), ['c1'], true).text, bare, 'middle item steps back cleanly when untouched');
    // Deleting item 1 or item 3 leaves the unique agent line untouched, so Step back restores it cleanly.
    equal(turned('- oil lamp\n- lantern\n', laid.done.map((d) => ({ ...d, state: 'made' })), ['c1'], true).text, '- lantern\n- lantern\n', 'deleting item 1 keeps middle item found');
    equal(turned('- lantern\n- oil lamp\n', laid.done.map((d) => ({ ...d, state: 'made' })), ['c1'], true).text, '- lantern\n- lantern\n', 'deleting item 3 keeps middle item found');
    // Deleting the agent item itself when a neighbour also reads "- oil lamp" is ambiguous -> Step back refuses.
    const dupTop = '- oil lamp\n- lantern\n- lantern\n';
    const cTop = layIn(dupTop, [{ id: 'c1', ...changeIn(dupTop, { words: '- oil lamp\n- lantern\n- lantern', instead: '- oil lamp\n- oil lamp\n- lantern' }, { note: true }) }]).done.map((d) => ({ ...d, state: 'made' }));
    equal(turned('- oil lamp\n- lantern\n', cTop, ['c1'], true).done, [], 'item 1 not mistaken for deleted item 2');
    const dupBot = '- lantern\n- lantern\n- oil lamp\n';
    const cBot = layIn(dupBot, [{ id: 'c1', ...changeIn(dupBot, { words: '- lantern\n- lantern\n- oil lamp', instead: '- lantern\n- oil lamp\n- oil lamp' }, { note: true }) }]).done.map((d) => ({ ...d, state: 'made' }));
    equal(turned('- lantern\n- oil lamp\n', cBot, ['c1'], true).done, [], 'item 3 not mistaken for deleted item 2');

    // Headed list where item 2 is changed to match item 3, then item 2 is deleted -> item 3 must stay untouched.
    const gear = '## Gear\n- a coil of rope\n- a coil of rope\n- a coil of twine\n- a tin cup\n';
    const cg = { id: 'c1', state: 'made', ...changeIn(gear, { words: '- a coil of rope\n- a coil of rope\n- a coil of twine', instead: '- a coil of rope\n- a coil of twine\n- a coil of twine' }, { note: true }) };
    const gLaid = layIn(gear, [cg]);
    const gList = gLaid.done.map((d) => ({ ...d, state: 'made' }));
    equal(turned(gLaid.text, gList, ['c1'], true).text, gear, 'headed list steps back cleanly when untouched');
    const gItem2Gone = '## Gear\n- a coil of rope\n- a coil of twine\n- a tin cup\n';
    equal(turned(gItem2Gone, gList, ['c1'], true).done, [], 'deleting agent item never rewrites person item 3');

    // Two identical copies of a changed block at Step back time -> ambiguous, neither touched.
    const dupSheet = sheet('Bram', 'twenty');
    const cDup = { id: 'c1', state: 'made', ...changeIn(sheet('Bram', 'nineteen'), { words: 'nineteen', instead: 'twenty' }, { note: true }) };
    const cDupLaid = layIn(sheet('Bram', 'nineteen'), [cDup]);
    equal(placeOf(dupSheet + '\n' + dupSheet, cDupLaid.done[0], 'twenty'), -1, 'two identical matching blocks are ambiguous');

    // Legacy record without a snapshot falls back to the surrounding-context rule, no stricter.
    const legacyText = 'The rain fell softly.\n\nShe waited by the door.\n';
    const legacyChange = { id: 'c1', state: 'made', before: 'The rain fell ', words: 'softly.', after: '\n\nShe waited by the door.\n', at: 14, instead: 'gently.' };
    equal(turned('The rain fell gently.\n\nShe waited by the door.\n', [legacyChange], ['c1'], true).text, legacyText, 'legacy record without trace still steps back');
  }
});

await check('nothing edited with and without a final newline, prose whose paragraphs begin alike, refrains, trace across restart, and 190k performance', async () => {
  // 1. Nothing edited, with and without a final newline, through the server on all three reviewer texts.
  for (const trail of ['', '\n']) {
    const boldDoc = '**Mira**\n- Eyes: grey\n- Hair: red\n\n**Tobit**\n- Eyes: grey\n- Hair: black\n\n**Sal**\n- Eyes: brown\n- Hair: red' + trail;
    const a1 = await open({ texts: ['Opening.', boldDoc] });
    says({ ref: `${MS}/02`, words: '- Eyes: brown', instead: '- Eyes: violet' });
    const r1 = await a1.ask({ about: { n: 2 }, ask: 'Give Sal violet eyes.' });
    // Restart server to prove persisted line-hash traces survive restart.
    await a1.srv.close();
    await a1.start();
    const b1 = (await a1.call('POST', `/asked/${r1.id}/back`, {})).asked;
    equal([b1.state, b1.stayed, a1.chapter(2)], ['back', undefined, boldDoc], 'bold sheets step back cleanly with trail=' + JSON.stringify(trail));

    const plainDoc = 'Name: Mira\nEyes: brown\nHair: red\n\nName: Tobit\nEyes: grey\nHair: red\n\nName: Sal\nEyes: grey\nHair: red' + trail;
    const a2 = await open({ texts: ['Opening.', plainDoc] });
    says({ ref: `${MS}/02`, words: 'Name: Sal', instead: 'Name: Wren' });
    const r2 = await a2.ask({ about: { n: 2 }, ask: 'Rename Sal to Wren.' });
    const b2 = (await a2.call('POST', `/asked/${r2.id}/back`, {})).asked;
    equal([b2.state, b2.stayed, a2.chapter(2)], ['back', undefined, plainDoc], 'plain Name: sheets step back cleanly with trail=' + JSON.stringify(trail));

    const poemDoc = 'The tide went out at dusk.\nAnd still the bells rang over the harbour.\n\nThe lantern dimmed.\nAnd still the bells rang over the harbour.' + trail;
    const a3 = await open({ texts: ['Opening.', poemDoc] });
    says({ ref: `${MS}/02`, words: 'The lantern dimmed.\nAnd still the bells rang over the harbour.', instead: 'The lantern dimmed.\nAnd still the bells rang over the pier.' });
    const r3 = await a3.ask({ about: { n: 2 }, ask: 'Change last refrain to pier.' });
    const b3 = (await a3.call('POST', `/asked/${r3.id}/back`, {})).asked;
    equal([b3.state, b3.stayed, a3.chapter(2)], ['back', undefined, poemDoc], 'poem with refrain on last line steps back cleanly with trail=' + JSON.stringify(trail));
  }

  // 2. Plain prose whose paragraphs begin with "She": writing below, adding a sentence at end, editing first words of next, cutting next.
  const PROSE = [
    'The ferry came in late that evening.',
    '',
    'She had meant to be at the quay before dark.',
    '',
    'She counted the ropes twice and found one short.',
    '',
    'He said nothing about the ledger.',
    '',
    'She went home by the long way.',
  ].join('\n');
  const proseMutators = [
    ['add paragraph below', (t) => t.replace('before nightfall.', 'before nightfall.\n\nA cold wind rose from the estuary.'), (t) => t.replace('before dark.', 'before dark.\n\nA cold wind rose from the estuary.')],
    ['add sentence at end of paragraph', (t) => t.replace('before nightfall.', 'before nightfall. The mist was already thick.'), (t) => t.replace('before dark.', 'before dark. The mist was already thick.')],
    ['change first words of next paragraph', (t) => t.replace('She counted the ropes', 'Mira checked the ropes'), (t) => t.replace('She counted the ropes', 'Mira checked the ropes')],
    ['cut next paragraph', (t) => t.replace('\n\nShe counted the ropes twice and found one short.', ''), (t) => t.replace('\n\nShe counted the ropes twice and found one short.', '')],
  ];
  for (const [label, mutBack, mutPut] of proseMutators) {
    // Step back
    const a = await open({ texts: ['Opening.', PROSE] });
    says({ ref: `${MS}/02`, words: 'before dark.', instead: 'before nightfall.' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Use nightfall.' });
    const edited = mutBack(a.chapter(2));
    await a.save(2, edited);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([back.state, back.stayed, a.chapter(2)], ['back', undefined, mutPut(PROSE)], 'prose Step back after ' + label);

    // Put in (Show me first)
    await a.call('PUT', '/belongs', { showFirst: true });
    await a.save(2, PROSE);
    const r2 = await a.ask({ about: { n: 2 }, ask: 'Use nightfall.' });
    await a.save(2, mutPut(PROSE));
    const taken = (await a.call('POST', `/asked/${r2.id}/take`, {})).asked;
    equal([taken.state, taken.stayed, a.chapter(2)], ['done', undefined, mutBack(PROSE.replace('before dark.', 'before nightfall.'))], 'prose put in after ' + label);
  }

  // 3. Refrains: inserting a paragraph above a changed refrain still steps back cleanly; deleting the changed refrain leaves the other refrain untouched.
  {
    const REF = 'Morning came late to the lower yard.\n\nAnd still the bells rang over the harbour.\n\nA lantern burned behind the shutters.\n\nAnd still the bells rang over the harbour.\n';
    const a = await open({ texts: ['Opening.', REF] });
    says({ ref: `${MS}/02`, words: 'Morning came late to the lower yard.\n\nAnd still the bells rang over the harbour.', instead: 'Morning came late to the lower yard.\n\nAnd still the bells rang over the estuary.' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Estuary in first refrain.' });
    const withNewPara = a.chapter(2).replace('And still the bells rang over the estuary.', 'A fresh paragraph added above.\n\nAnd still the bells rang over the estuary.');
    await a.save(2, withNewPara);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([back.state, back.stayed, a.chapter(2)], ['back', undefined, withNewPara.replace('estuary', 'harbour')], 'refrain steps back cleanly after inserting paragraph above');
  }

  // 4. Performance: 190,000+ chars with 60 changes runs well under budget.
  {
    const paras = Array.from({ length: 570 }, (_, i) => `Paragraph ${i}: She walked along the harbour wall past the weigh-house and counted ${i + 10} timber crates waiting beside the stone steps before the ferry arrived from the outer sound. The lanterns swung softly in the cold evening wind while the clerk checked his tally ledger twice for short weights and missing marks on every barrel of salt.`);
    const big = paras.join('\n\n') + '\n';
    ok(big.length >= 190_000, 'chapter length >= 190k: ' + big.length);
    const changes = Array.from({ length: 60 }, (_, k) => {
      const idx = k * 9 + 3;
      return { id: 'c' + (k + 1), ...changeIn(big, { words: `Paragraph ${idx}: She walked along the harbour wall`, instead: `Paragraph ${idx}: She hurried along the timber wall` }) };
    });
    const laid = layIn(big, changes);
    const list = laid.done.map((d) => ({ ...d, state: 'made' }));
    let edited = laid.text;
    for (let k = 0; k < 15; k++) edited = edited.replace(`Paragraph ${k * 35 + 1}: She walked`, `Paragraph ${k * 35 + 1}: Mira walked briskly`);
    const t0 = performance.now();
    const back = turned(edited, list, list.map((c) => c.id), true);
    const elapsed = performance.now() - t0;
    equal(back.done.length, 60, 'all 60 changes step back in 190k chapter');
    ok(elapsed < 250, `190k x 60 changes took ${elapsed.toFixed(1)} ms`);
  }
});

await check('heading path guards Step back and putting in on Mira/Tobit/Sal cases and restores a deleted last line as its own line', async () => {
  const MIRA_TOBIT = '## Mira\n\n- Eyes: grey\n- Hair: black\n\n## Tobit\n\n- Eyes: brown\n- Hair: red';
  const SAL_GREEN = '\n\n## Sal\n\n- Eyes: green\n- Hair: black';
  const SAL_GREY = '\n\n## Sal\n\n- Eyes: grey\n- Hair: black';

  // Case A (Step back): edit Mira's hair to "black, cut short" and add ## Sal with green/black -> Step back restores Mira, leaves Sal untouched.
  {
    const a = await open({ texts: ['Opening.', MIRA_TOBIT] });
    says({ ref: `${MS}/02`, words: '## Mira\n\n- Eyes: grey', instead: '## Mira\n\n- Eyes: green' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Give Mira green eyes.' });
    const edited = a.chapter(2).replace('- Hair: black', '- Hair: black, cut short') + SAL_GREEN;
    await a.save(2, edited);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal(back.stayed, undefined, 'Case A Step back succeeds');
    equal(a.chapter(2), MIRA_TOBIT.replace('- Hair: black', '- Hair: black, cut short') + SAL_GREEN, 'Case A restores Mira and leaves Sal untouched');
  }

  // Case B (Step back): cut Mira's sheet and add ## Sal with green/black -> nothing is touched, reports stayed with the line.
  {
    const a = await open({ texts: ['Opening.', MIRA_TOBIT] });
    says({ ref: `${MS}/02`, words: '## Mira\n\n- Eyes: grey', instead: '## Mira\n\n- Eyes: green' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Give Mira green eyes.' });
    const cut = '## Tobit\n\n- Eyes: brown\n- Hair: red' + SAL_GREEN;
    await a.save(2, cut);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal(a.chapter(2), cut, 'Case B Step back leaves Sal untouched');
    equal([back.state, back.stayed], ['done', ['c1']], 'Case B reports stayed');
    ok(stayedNote(back, 'back').includes('- Eyes: green'), 'Case B stayed note names the line: ' + stayedNote(back, 'back'));
  }

  // Case A & Case B (putting a change in via Show me first and Step forward).
  {
    const a = await open({ texts: ['Opening.', MIRA_TOBIT] });
    await a.call('PUT', '/belongs', { showFirst: true });
    says({ ref: `${MS}/02`, words: '## Mira\n\n- Eyes: grey', instead: '## Mira\n\n- Eyes: green' });
    const rA = await a.ask({ about: { n: 2 }, ask: 'Give Mira green eyes.' });
    const editedA = MIRA_TOBIT.replace('- Hair: black', '- Hair: black, cut short') + SAL_GREY;
    await a.save(2, editedA);
    const takeA = (await a.call('POST', `/asked/${rA.id}/take`, {})).asked;
    equal(takeA.stayed, undefined, 'Case A put in succeeds');
    equal(a.chapter(2), editedA.replace('- Eyes: grey', '- Eyes: green'), 'Case A put in updates Mira and leaves Sal grey');

    await a.save(2, MIRA_TOBIT);
    const rB = await a.ask({ about: { n: 2 }, ask: 'Give Mira green eyes.' });
    const cutB = '## Tobit\n\n- Eyes: brown\n- Hair: red' + SAL_GREY;
    await a.save(2, cutB);
    const takeB = (await a.call('POST', `/asked/${rB.id}/take`, {})).asked;
    equal(a.chapter(2), cutB, 'Case B put in leaves Sal untouched');
    equal(takeB.stayed, ['c1'], 'Case B put in reports stayed');
    ok(stayedNote(takeB, 'take').includes('- Eyes: grey'), 'Case B put in stayed note names the line: ' + stayedNote(takeB, 'take'));
  }

  // Duplicate body under the same heading: several places fit under ## Mira, so leave it.
  {
    const a = await open({ texts: ['Opening.', MIRA_TOBIT] });
    says({ ref: `${MS}/02`, words: '## Mira\n\n- Eyes: grey', instead: '## Mira\n\n- Eyes: green' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Give Mira green eyes.' });
    const dupUnderMira = '## Mira\n\n- Eyes: green\n- Hair: black\n\n- Eyes: green\n- Hair: black\n\n## Tobit\n\n- Eyes: brown\n- Hair: red';
    await a.save(2, dupUnderMira);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([a.chapter(2), back.stayed], [dupUnderMira, ['c1']], 'two matching copies under the same heading stay untouched');
  }

  // Deleted last line restored as its own line, never spliced between the person's line and their added words.
  {
    const a = await open({ texts: ['Opening.', MIRA_TOBIT] });
    says({ ref: `${MS}/02`, words: '## Tobit\n\n- Eyes: brown\n- Hair: red', instead: '## Tobit\n\n- Eyes: brown' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Drop Tobit hair.' });
    const added = a.chapter(2).replace('- Eyes: brown', '- Eyes: brown, mostly.');
    await a.save(2, added);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal(back.stayed, undefined, 'deleted last line steps back');
    equal(a.chapter(2), added + '\n- Hair: red', 'deleted last line returns as its own line after the person’s words');
  }

  // Mirror: deleted first line under a heading returns on its own line before words prepended to the next line.
  {
    const a = await open({ texts: ['Opening.', MIRA_TOBIT] });
    says({ ref: `${MS}/02`, words: '## Mira\n\n- Eyes: grey\n- Hair: black', instead: '## Mira\n\n- Hair: black' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Drop Mira eyes.' });
    const prefixed = a.chapter(2).replace('- Hair: black', 'Note: - Hair: black');
    await a.save(2, prefixed);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal(back.stayed, undefined, 'deleted first line steps back');
    equal(a.chapter(2), prefixed.replace('Note: - Hair: black', '- Eyes: grey\nNote: - Hair: black'), 'deleted first line returns as its own line above the person’s words');
  }
});

await check('rewritten lines, replaced fields, swapped sheets, and Put it in after Step back stay untouched; 5-sheet random comparison has 0 wrong lines', async () => {
  // 1. A rewritten line stays untouched on Step back and on Put it in after Step back.
  {
    const ch = '"I will come," she said.\n"When?" he asked.\n';
    const a = await open({ texts: ['Opening.', ch] });
    says({ ref: `${MS}/02`, words: 'I will come', instead: 'I might come' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Soften will.' });
    const rewritten = '"You might come," he offered.\n"When?" he asked.\n';
    await a.save(2, rewritten);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([a.chapter(2), back.stayed], [rewritten, ['c1']], 'rewritten line stays untouched on Step back');

    // Take back cleanly first, then rewrite and try Put it in -> stays untouched.
    await a.save(2, ch.replace('I will come', 'I might come'));
    equal((await a.call('POST', `/asked/${r.id}/back`, {})).asked.stayed, undefined, 'clean Step back');
    const rewrittenPut = '"You will come," he ordered.\n"When?" he asked.\n';
    await a.save(2, rewrittenPut);
    const put = (await a.call('POST', `/asked/${r.id}/take`, {})).asked;
    equal([a.chapter(2), put.stayed], [rewrittenPut, ['c1']], 'rewritten line stays untouched on Put it in after Step back');
  }

  // 2. Another field typed where the changed one was (- Coat / - Scarf / - Door of her house) stays on Step back and Put it in.
  {
    const sheet = '## Mira\n- Age: 30\n- Eyes: brown\n- Hair: red\n';
    const a = await open({ texts: ['Opening.', sheet] });
    says({ ref: `${MS}/02`, words: 'brown', instead: 'green' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Green eyes.' });
    for (const replacement of ['- Coat: green', '- Scarf: green', '- Door of her house: green']) {
      const edited = sheet.replace('- Eyes: brown', replacement);
      await a.save(2, edited);
      const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
      equal([a.chapter(2), back.stayed], [edited, ['c1']], `Step back leaves ${replacement} untouched`);
    }
    await a.save(2, sheet.replace('brown', 'green'));
    equal((await a.call('POST', `/asked/${r.id}/back`, {})).asked.stayed, undefined, 'clean Step back on field sheet');
    const coatBrown = sheet.replace('- Eyes: brown', '- Coat: brown');
    await a.save(2, coatBrown);
    const put = (await a.call('POST', `/asked/${r.id}/take`, {})).asked;
    equal([a.chapter(2), put.stayed], [coatBrown, ['c1']], 'Put it in leaves - Coat: brown untouched');
  }

  // 3. Another character's unheaded sheet (Tobit replaced with Wren) stays untouched.
  {
    const REL = 'The Salt Assize/People/Cast.md';
    const base = 'Mira\nEyes: grey\nHair: blue\n\nTobit\nEyes: brown\nHair: black\n';
    const a = await open({ notes: { [REL]: base } });
    says({ ref: 'note:' + REL, words: 'Tobit\nEyes: brown', instead: 'Tobit\nEyes: violet' });
    const r = await a.ask({ about: { path: REL }, ask: 'Give Tobit violet eyes.' });
    const withWren = 'Mira\nEyes: grey\nHair: blue\n\nWren\nEyes: violet\nHair: red\n';
    await saveNote(a.dir, REL, withWren);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([a.note(REL), back.stayed], [withWren, ['c1']], 'replacing Tobit sheet with Wren leaves Wren untouched');
  }

  // 4. Rewritten sentence ending with the same word stays untouched.
  {
    const ch = 'The ferry came in late.\n\nShe reached the harbour before dark.\n\nHe said nothing.\n';
    const a = await open({ texts: ['Opening.', ch] });
    says({ ref: `${MS}/02`, words: 'before dark.', instead: 'before nightfall.' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Use nightfall.' });
    const rewritten = ch.replace('She reached the harbour before dark.', 'At dusk she heard the sound of nightfall.');
    await a.save(2, rewritten);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([a.chapter(2), back.stayed], [rewritten, ['c1']], 'rewritten sentence ending with same word stays untouched');
  }

  // 5. Fixed-seed random comparison across seven kinds of texts (1,500 runs each = 10,500 runs, Step back and Put it in),
  // including lines rewritten beginning like the old one and look-alike lines set off by blank lines.
  {
    const SEED = 42 >>> 0;
    const RUNS_PER_KIND = 1500;
    const NAMES = ['Mira', 'Tobit', 'Sal', 'Wren', 'Bram', 'Cora', 'Orin', 'Linden'];
    const EYES = ['brown', 'green', 'grey', 'hazel', 'blue', 'amber'];
    const HAIR = ['red', 'black', 'silver', 'flaxen', 'chestnut'];
    const FIELDS = ['Coat', 'Scarf', 'Cloak', 'Gloves', 'Door of her house'];
    const PROSE_P = [
      'She walked to the harbour before dark.',
      'She waited by the stone wall until dusk.',
      'She opened the gate and looked down the lane.',
      'She counted the lanterns along the quay.',
      'She folded the letter and set it on the bench.',
    ];
    const VERSE_LINES = [
      'The harbour at night',
      'the tide comes in',
      'Nothing moves on the quay',
      'only the ropes',
      'A cold wind rose from the sea',
      'bells rang across the pier',
      'lanterns swung above the steps',
      'salt clung to the iron rail',
    ];
    const lineIndexAt = (lines, off) => { let pos = 0; for (let i = 0; i < lines.length; i++) { const end = pos + lines[i].text.length; if (off <= end) return i; pos = end + 1; } return lines.length - 1; };
    let totalRuns = 0, totalWrong = 0;
    for (const kind of ['bare-name', 'h2-name', 'bold-name', 'several-appearance', 'prose', 'dialogue-list', 'verse-blank']) {
      let s = SEED;
      const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
      const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
      let wrong = 0;
      for (let n = 0; n < RUNS_PER_KIND; n++) {
        let lines, targetId, words, instead, newColor, oldColor, isNote, targetBlock = 0, dlgMode = '';
        if (kind === 'prose') {
          const singleBreak = rnd() < 0.35;
          if (singleBreak) {
            const p0 = pick(PROSE_P), p2 = pick(PROSE_P.filter((x) => x !== p0));
            lines = [
              { id: 'p0', text: p0 },
              { id: 'p1', text: 'She said yes.' },
              { id: 'p2', text: p2 },
              { id: 'b1', text: '' },
              { id: 'p3', text: pick(PROSE_P) },
            ];
            targetId = 'p1'; words = 'She said yes.'; instead = 'She said no.'; isNote = false;
          } else {
            const paras = Array.from({ length: 5 }, (_, i) => ({ id: 'p' + i, text: pick(PROSE_P) }));
            const t = 1 + Math.floor(rnd() * 3);
            paras[t].text = 'She reached the harbour before dark.';
            lines = paras.flatMap((p, i) => (i ? [{ id: 'b' + i, text: '' }, p] : [p]));
            targetId = 'p' + t; words = 'She reached the harbour before dark.'; instead = 'She reached the harbour before nightfall.'; isNote = false;
          }
        } else if (kind === 'dialogue-list') {
          dlgMode = pick(['quote', 'quote-two', 'quote-tight', 'list-plain', 'list-dot']);
          if (dlgMode === 'quote') {
            lines = [
              { id: 'd0', text: pick(PROSE_P) },
              { id: 'b0', text: '' },
              { id: 'd1', text: '“No.”' },
              { id: 'b1', text: '' },
              { id: 'd2', text: pick(PROSE_P) },
            ];
            targetId = 'd1'; words = '“No.”'; instead = '“Never.”'; isNote = false;
          } else if (dlgMode === 'quote-two') {
            lines = [
              { id: 'd0', text: pick(PROSE_P) },
              { id: 'b0', text: '' },
              { id: 'd1', text: '“Oh no.”' },
              { id: 'b1', text: '' },
              { id: 'd2', text: pick(PROSE_P) },
            ];
            targetId = 'd1'; words = '“Oh no.”'; instead = '“Oh never.”'; isNote = false;
          } else if (dlgMode === 'quote-tight') {
            lines = [
              { id: 'd0', text: pick(PROSE_P) },
              { id: 'd1', text: '“No.”' },
              { id: 'd2', text: pick(PROSE_P) },
            ];
            targetId = 'd1'; words = '“No.”'; instead = '“Never.”'; isNote = false;
          } else if (dlgMode === 'list-plain') {
            lines = [
              { id: 'd0', text: '## Stores' },
              { id: 'd1', text: '- bread' },
              { id: 'd2', text: '- milk' },
              { id: 'd3', text: '- eggs' },
            ];
            targetId = 'd2'; words = '- milk'; instead = '- oats'; isNote = true;
          } else {
            lines = [
              { id: 'd0', text: '## Stores' },
              { id: 'd1', text: '- bread.' },
              { id: 'd2', text: '- milk.' },
              { id: 'd3', text: '- eggs.' },
            ];
            targetId = 'd2'; words = '- milk.'; instead = '- oats.'; isNote = true;
          }
        } else if (kind === 'verse-blank') {
          const pool = [...VERSE_LINES].sort(() => rnd() - 0.5);
          lines = [
            { id: 'v0', text: pool[0] },
            { id: 'v1', text: 'the lamp is low' },
            { id: 'v2', text: pool[1] },
            { id: 'b0', text: '' },
            { id: 'v3', text: pool[2] },
            { id: 'v4', text: pool[3] },
          ];
          targetId = 'v1'; words = 'the lamp is low'; instead = 'the lamp is out'; isNote = false;
        } else {
          const names = [...NAMES].sort(() => rnd() - 0.5).slice(0, 4);
          const blocks = names.map((name, i) => {
            const eye = pick(EYES), hair = pick(HAIR);
            const bl = kind === 'bare-name'
              ? [{ id: `s${i}h`, text: name }, { id: `s${i}e`, text: `Eyes: ${eye}` }, { id: `s${i}r`, text: `Hair: ${hair}` }]
              : kind === 'h2-name'
                ? [{ id: `s${i}h`, text: `## ${name}` }, { id: `s${i}e`, text: `- Eyes: ${eye}` }, { id: `s${i}r`, text: `- Hair: ${hair}` }]
                : kind === 'bold-name'
                  ? [{ id: `s${i}h`, text: `**${name}**` }, { id: `s${i}e`, text: `- Eyes: ${eye}` }, { id: `s${i}r`, text: `- Hair: ${hair}` }]
                  : [{ id: `s${i}h`, text: '## Appearance' }, { id: `s${i}n`, text: `- Name: ${name}` }, { id: `s${i}e`, text: `- Eyes: ${eye}` }, { id: `s${i}r`, text: `- Hair: ${hair}` }];
            return { lines: bl };
          });
          targetBlock = Math.floor(rnd() * blocks.length);
          const oldEye = blocks[targetBlock].lines.find((l) => l.id.endsWith('e')).text;
          oldColor = oldEye.split(': ')[1];
          newColor = pick(EYES.filter((e) => e !== oldColor));
          const newEye = oldEye.replace(/: \w+/, ': ' + newColor);
          words = blocks[targetBlock].lines.map((l) => l.text).join('\n');
          instead = blocks[targetBlock].lines.map((l) => (l.id.endsWith('e') ? newEye : l.text)).join('\n');
          lines = blocks.flatMap((b, i) => (i ? [{ id: 'b' + i, text: '' }, ...b.lines] : b.lines));
          targetId = `s${targetBlock}e`; isNote = true;
        }
        const baseText = lines.map((l) => l.text).join('\n') + '\n';
        const raw = changeIn(baseText, { words, instead }, { note: isNote });
        if (raw.problem) continue;
        totalRuns++;
        const laid = layIn(baseText, [{ id: 'c1', ...raw }]);
        const c = { ...laid.done[0], state: 'made' };
        const postSplit = laid.text.split('\n');
        const postLines = lines.map((l, idx) => ({ ...l, text: postSplit[idx], origin: l.id === targetId ? 'target' : 'other-orig' }));
        const dirBack = n % 2 === 0;
        const curLines = (dirBack ? postLines : lines.map((l) => ({ ...l, origin: l.id === targetId ? 'target' : 'other-orig' }))).map((l) => ({ ...l }));
        const tIdx = curLines.findIndex((l) => l.id === targetId);
        const valColor = dirBack ? newColor : oldColor;
        const valWord = dirBack ? 'nightfall' : 'dark';
        if (kind === 'prose') {
          const isShort = curLines[tIdx].text.startsWith('She said ');
          if (isShort) {
            const lineVal = curLines[tIdx].text;
            const op = pick(['cutAndBlankLookalike', 'cutAndBlankMiddle', 'rewriteBegin', 'addBelow', 'splitAbove', 'splitUnder']);
            if (op === 'cutAndBlankLookalike') {
              curLines.splice(tIdx, 1);
              curLines.push({ id: 'nb1', text: '', origin: 'new' }, { id: 'nl1', text: lineVal, origin: 'new' });
            } else if (op === 'cutAndBlankMiddle') {
              curLines.splice(tIdx, 1);
              curLines.push({ id: 'nb1', text: '', origin: 'new' }, { id: 'nl1', text: lineVal, origin: 'new' }, { id: 'nb2', text: '', origin: 'new' }, { id: 'nc1', text: 'The fog closed in.', origin: 'new' });
            } else if (op === 'rewriteBegin') {
              curLines[tIdx] = { id: 'rw', text: lineVal.replace(/\.$/, ', turning back to the stair.'), origin: 'new' };
            } else if (op === 'addBelow') {
              curLines.push({ id: 'nb1', text: '', origin: 'new' }, { id: 'n2', text: 'The bell rang once.', origin: 'new' });
            } else if (op === 'splitAbove') {
              curLines.splice(tIdx, 0, { id: 'sb1', text: '', origin: 'new' }, { id: 'sn1', text: 'A cold wind rose.', origin: 'new' }, { id: 'sb2', text: '', origin: 'new' });
            } else if (op === 'splitUnder') {
              curLines.splice(tIdx + 1, 0, { id: 'sb1', text: '', origin: 'new' }, { id: 'sn1', text: 'A cold wind rose.', origin: 'new' }, { id: 'sb2', text: '', origin: 'new' });
            }
          } else {
            const op = pick(['addBelow', 'addSentenceEnd', 'rewriteEnd', 'rewriteBegin', 'cutAndNew', 'move', 'dup']);
            if (op === 'addBelow') curLines.push({ id: 'n1', text: '', origin: 'new' }, { id: 'n2', text: 'She stayed by the lamp.', origin: 'new' });
            else if (op === 'addSentenceEnd') curLines[tIdx] = { ...curLines[tIdx], text: curLines[tIdx].text + ' The mist was thick.', origin: 'target-ext' };
            else if (op === 'rewriteEnd') curLines[tIdx] = { id: 'rw', text: `At dusk she heard the sound of ${valWord}.`, origin: 'new' };
            else if (op === 'rewriteBegin') curLines[tIdx] = { id: 'rw', text: `She reached the harbour before ${valWord}, though the gate was shut.`, origin: 'new' };
            else if (op === 'cutAndNew') curLines.splice(tIdx, 1, { id: 'np', text: `By the river before ${valWord}, he waited.`, origin: 'new' });
            else if (op === 'move') { const [it] = curLines.splice(tIdx, 1); curLines.push({ id: 'nb', text: '', origin: 'new' }, { ...it, origin: 'target' }); }
            else if (op === 'dup') curLines.push({ id: 'nb', text: '', origin: 'new' }, { id: 'nd', text: curLines[tIdx].text, origin: 'new' });
          }
        } else if (kind === 'dialogue-list') {
          const curTxt = curLines[tIdx].text;
          const itemWord = dirBack ? 'oats' : 'milk';
          const dlgWord = dirBack ? 'Never' : 'No';
          const op = pick(['rewriteBegin', 'rewriteBegin2', 'rewritePunct', 'addNote', 'cutAndBlankLookalike', 'addBelow']);
          if (dlgMode === 'quote' || dlgMode === 'quote-two' || dlgMode === 'quote-tight') {
            const stem = dlgMode === 'quote-two' ? 'Oh ' + dlgWord.toLowerCase() : dlgWord;
            if (op === 'rewriteBegin') curLines[tIdx] = { id: 'rw', text: `“${stem}. Not while your father lives.”`, origin: 'new' };
            else if (op === 'rewriteBegin2') curLines[tIdx] = { id: 'rw', text: `“${stem}, not while I draw breath.”`, origin: 'new' };
            else if (op === 'rewritePunct') curLines[tIdx] = { id: 'rw', text: `“${stem}!”`, origin: 'new' };
            else if (op === 'addNote') curLines[tIdx] = { id: 'rw', text: `“${stem}.” She turned away.`, origin: dlgMode === 'quote-two' ? 'target-ext' : 'new' };
            else if (op === 'cutAndBlankLookalike') {
              curLines.splice(tIdx, 1);
              if (dlgMode !== 'quote-tight') {
                // Separate from the old blank-line-separated scene by a fresh scene of new paragraphs.
                for (let k = 0; k < 7; k++) curLines.push({ id: 'fsb' + k, text: '', origin: 'new' }, { id: 'fs' + k, text: `A fresh line ${k} in another room.`, origin: 'new' });
              }
              curLines.push({ id: 'nb1', text: '', origin: 'new' }, { id: 'nl1', text: curTxt, origin: 'new' });
            } else curLines.push({ id: 'nb1', text: '', origin: 'new' }, { id: 'n2', text: 'He shut the door.', origin: 'new' });
          } else {
            if (op === 'rewriteBegin') curLines[tIdx] = { id: 'rw', text: `- ${itemWord} for the porridge`, origin: 'new' };
            else if (op === 'rewriteBegin2') curLines[tIdx] = { id: 'rw', text: `- ${itemWord}, honey, and salt`, origin: 'new' };
            else if (op === 'rewritePunct') curLines[tIdx] = { id: 'rw', text: pick([`- ${itemWord}…`, `- ${itemWord}! Never buy that.`, `- ${itemWord}?`]), origin: 'new' };
            else if (op === 'addNote') {
              const suffix = dlgMode === 'list-dot' ? pick([' Kept by the door.', ' — rolled.', ' (two bags).']) : pick(['. Kept by the door.', ' — rolled.', ' (two bags).', '; two bags.']);
              curLines[tIdx] = { ...curLines[tIdx], text: curTxt + suffix, origin: 'target-ext' };
            } else if (op === 'cutAndBlankLookalike') {
              curLines.splice(tIdx, 1);
              curLines.push({ id: 'nb1', text: '', origin: 'new' }, { id: 'nl1', text: curTxt, origin: 'new' });
            } else curLines.push({ id: 'n2', text: '- salt', origin: 'new' });
          }
        } else if (kind === 'verse-blank') {
          const lineVal = curLines[tIdx].text;
          const op = pick(['cutAndBlankEnd', 'cutAndBlankMid', 'cutAndNewStanzaTop', 'cutAndNewStanzaBot', 'splitAbove', 'splitUnder', 'rewriteBegin', 'dupBlank']);
          if (op === 'cutAndBlankEnd') {
            curLines.splice(tIdx, 1);
            curLines.push({ id: 'nb1', text: '', origin: 'new' }, { id: 'nl1', text: lineVal, origin: 'new' });
          } else if (op === 'cutAndBlankMid') {
            curLines.splice(tIdx, 1);
            curLines.splice(3, 0, { id: 'nb1', text: '', origin: 'new' }, { id: 'nl1', text: lineVal, origin: 'new' });
          } else if (op === 'cutAndNewStanzaTop') {
            curLines.splice(tIdx, 1);
            curLines.push({ id: 'nb1', text: '', origin: 'new' }, { id: 'nl1', text: lineVal, origin: 'new' }, { id: 'nl2', text: 'a gull cries over the pier', origin: 'new' });
          } else if (op === 'cutAndNewStanzaBot') {
            curLines.splice(tIdx, 1);
            curLines.push({ id: 'nb1', text: '', origin: 'new' }, { id: 'nl0', text: 'a gull cries over the pier', origin: 'new' }, { id: 'nl1', text: lineVal, origin: 'new' });
          } else if (op === 'splitAbove') {
            curLines.splice(tIdx, 0, { id: 'sb1', text: '', origin: 'new' }, { id: 'sn1', text: 'A cold wind rose from the quay.', origin: 'new' }, { id: 'sb2', text: '', origin: 'new' });
          } else if (op === 'splitUnder') {
            curLines.splice(tIdx + 1, 0, { id: 'sb1', text: '', origin: 'new' }, { id: 'sn1', text: 'A cold wind rose from the quay.', origin: 'new' }, { id: 'sb2', text: '', origin: 'new' });
          } else if (op === 'rewriteBegin') {
            curLines[tIdx] = { id: 'rw', text: lineVal + ' above the flooded steps', origin: 'new' };
          } else if (op === 'dupBlank') {
            curLines.push({ id: 'nb1', text: '', origin: 'new' }, { id: 'nd1', text: lineVal, origin: 'new' });
          }
        } else {
          const bStart = curLines.findIndex((l) => l.id === `s${targetBlock}h`);
          let bEnd = bStart + 1; while (bEnd < curLines.length && curLines[bEnd].text !== '') bEnd++;
          const pre = kind === 'bare-name' ? '' : '- ';
          const op = pick(['editHair', 'addSheet', 'cutSheet', 'replaceField', 'replaceChar', 'cutAndMatchOther', 'dupSheet', 'moveSheet']);
          const fresh = (nm) => (kind === 'bare-name'
            ? [{ id: 'nh', text: nm, origin: 'new' }, { id: 'ne', text: `Eyes: ${valColor}`, origin: 'new' }, { id: 'nr', text: 'Hair: white', origin: 'new' }]
            : kind === 'h2-name'
              ? [{ id: 'nh', text: `## ${nm}`, origin: 'new' }, { id: 'ne', text: `- Eyes: ${valColor}`, origin: 'new' }, { id: 'nr', text: '- Hair: white', origin: 'new' }]
              : kind === 'bold-name'
                ? [{ id: 'nh', text: `**${nm}**`, origin: 'new' }, { id: 'ne', text: `- Eyes: ${valColor}`, origin: 'new' }, { id: 'nr', text: '- Hair: white', origin: 'new' }]
                : [{ id: 'nh', text: '## Appearance', origin: 'new' }, { id: 'nn', text: `- Name: ${nm}`, origin: 'new' }, { id: 'ne', text: `- Eyes: ${valColor}`, origin: 'new' }, { id: 'nr', text: '- Hair: white', origin: 'new' }]);
          if (op === 'editHair') { const j = curLines.findIndex((l, k) => k >= bStart && k < bEnd && l.id.endsWith('r')); if (j >= 0) curLines[j] = { ...curLines[j], text: `${pre}Hair: white` }; }
          else if (op === 'addSheet') curLines.push({ id: 'nb', text: '', origin: 'new' }, ...fresh('Nora'));
          else if (op === 'cutSheet') curLines.splice(bStart, bEnd - bStart + (bEnd < curLines.length ? 1 : 0));
          else if (op === 'replaceField') curLines[tIdx] = { id: 'nf', text: `${pre}${pick(FIELDS)}: ${valColor}`, origin: 'new' };
          else if (op === 'replaceChar') curLines.splice(bStart, bEnd - bStart, ...fresh('Nora'));
          else if (op === 'cutAndMatchOther') { const oe = curLines.findIndex((l, k) => (k < bStart || k >= bEnd) && l.id.endsWith('e')); if (oe >= 0) curLines[oe] = { ...curLines[oe], text: `${pre}Eyes: ${valColor}` }; curLines.splice(bStart, bEnd - bStart + (bEnd < curLines.length ? 1 : 0)); }
          else if (op === 'dupSheet') curLines.push({ id: 'nb', text: '', origin: 'new' }, ...curLines.slice(bStart, bEnd).map((l, k) => ({ id: 'd' + k, text: l.text, origin: 'new' })));
          else if (op === 'moveSheet') {
            const chunk = curLines.splice(bStart, bEnd - bStart + (bEnd < curLines.length ? 1 : 0)).filter((l) => l.text !== '');
            const movedChunk = chunk.map((l) => ({ ...l, origin: l.id === targetId ? 'target' : 'moved' }));
            if (bStart > 0 && bEnd >= lines.length) curLines.unshift(...movedChunk, { id: 'nb', text: '', origin: 'new' });
            else curLines.push({ id: 'nb', text: '', origin: 'new' }, ...movedChunk);
          }
        }
        const nowText = curLines.map((l) => l.text).join('\n') + '\n';
        const pos = placeOf(nowText, c, dirBack ? c.instead : c.words);
        if (pos >= 0) {
          const orig = curLines[lineIndexAt(curLines, pos)]?.origin;
          if (orig !== 'target' && orig !== 'target-ext') wrong++;
        }
      }
      totalWrong += wrong;
      equal(wrong, 0, `${kind}: 0 wrong lines across ${RUNS_PER_KIND} random runs (seed=${SEED})`);
    }
    console.log(`random carry edits: seed=${SEED} runs=${totalRuns} wrong=${totalWrong}`);
  }
});

await check('swapped look-alike blocks in five scripts and varied shapes never rewrite the other block; heading and same-line edits still step back', async () => {
  // 1. Through the server routes: Chinese look-alike blocks swapped after the change (Tobit already holds the new value).
  {
    const base = '米拉\n她的头发是黑色的。\n\n托比特\n她的头发是红色的。\n';
    const a = await open({ texts: ['Opening.', base] });
    says({ ref: `${MS}/02`, words: '米拉\n她的头发是黑色的。', instead: '米拉\n她的头发是红色的。' });
    const r = await a.ask({ about: { n: 2 }, ask: 'Change Mira hair.' });
    const swapped = '托比特\n她的头发是红色的。\n\n米拉\n她的头发是红色的。\n';
    await a.save(2, swapped);
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([a.chapter(2), back.stayed], ['托比特\n她的头发是红色的。\n\n米拉\n她的头发是黑色的。\n', undefined], 'Chinese swap through routes restores Mira and leaves Tobit red');
    const put = (await a.call('POST', `/asked/${r.id}/take`, {})).asked;
    equal([a.chapter(2), put.stayed], [swapped, undefined], 'Chinese Put it in restores Mira on swapped text');
    // Cutting Mira leaves Tobit untouched and reports stayed.
    const onlyTobit = '托比特\n她的头发是红色的。\n';
    await a.save(2, onlyTobit);
    const cut = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([a.chapter(2), cut.stayed], [onlyTobit, ['c1']], 'cutting Mira leaves Tobit untouched and reports stayed');
  }

  // 2. All seven reviewer swap shapes: Chinese, Arabic, accented labels, Mira:, sentence-headed + ---, bare name + blank line + prose, one word per line.
  const swaps = [
    ['Arabic', 'ميرا\nالشعر: أسود\n\nتوبيت\nالشعر: أحمر\n', 'الشعر: أسود', 'الشعر: أحمر', 'توبيت\nالشعر: أحمر\n\nميرا\nالشعر: أحمر\n', 'توبيت\nالشعر: أحمر\n\nميرا\nالشعر: أسود\n'],
    ['Accented labels', 'Élodie\nCheveux préférés: noirs\n\nCédric\nCheveux préférés: rouges\n', 'Cheveux préférés: noirs', 'Cheveux préférés: rouges', 'Cédric\nCheveux préférés: rouges\n\nÉlodie\nCheveux préférés: rouges\n', 'Cédric\nCheveux préférés: rouges\n\nÉlodie\nCheveux préférés: noirs\n'],
    ['Mira: blocks', 'Mira:\nHair: black\n\nTobit:\nHair: red\n', 'Hair: black', 'Hair: red', 'Tobit:\nHair: red\n\nMira:\nHair: red\n', 'Tobit:\nHair: red\n\nMira:\nHair: black\n'],
    ['Sentence-headed + ---', 'Mira Vane, the ferrywoman.\nHair: black\n\n---\n\nTobit Hale, the clerk.\nHair: red\n', 'Hair: black', 'Hair: red', 'Tobit Hale, the clerk.\nHair: red\n\n---\n\nMira Vane, the ferrywoman.\nHair: red\n', 'Tobit Hale, the clerk.\nHair: red\n\n---\n\nMira Vane, the ferrywoman.\nHair: black\n'],
    ['Bare name + blank line + prose', 'Mira\n\nHer hair is black.\n\nTobit\n\nHer hair is red.\n', 'Her hair is black.', 'Her hair is red.', 'Tobit\n\nHer hair is red.\n\nMira\n\nHer hair is red.\n', 'Tobit\n\nHer hair is red.\n\nMira\n\nHer hair is black.\n'],
    ['One word per line', 'Mira\nblack\n\nTobit\nred\n', 'Mira\nblack', 'Mira\nred', 'Tobit\nred\n\nMira\nred\n', 'Tobit\nred\n\nMira\nblack\n'],
  ];
  for (const [label, base, words, instead, swapped, expectBack] of swaps) {
    const raw = changeIn(base, { words, instead }, { note: true });
    const laid = layIn(base, [{ id: 'c1', ...raw }]);
    const c = { ...laid.done[0], state: 'made' };
    const r = takeOut(swapped, [c]);
    equal([r.text, r.done], [expectBack, ['c1']], `${label}: swapped Step back hits Mira, not Tobit`);
    const onlyTobit = swapped.split(/\n\n(?:---\n\n)?/).slice(0, label.includes('blank line') ? 2 : 1).join('\n\n') + '\n';
    const cut = takeOut(onlyTobit, [c]);
    equal([cut.text, cut.done], [onlyTobit, []], `${label}: cutting Mira leaves Tobit untouched`);
  }

  // 3. Heading renamed/added above an untouched line, typo/word removed in same line, and Chinese/Arabic same-line edits.
  {
    const base = '## Mira\n- Eyes: grey\n- Hair: black\n\n## Tobit\n- Eyes: brown\n- Hair: red\n';
    const laid = layIn(base, [{ id: 'c1', ...changeIn(base, { words: '## Mira\n- Eyes: grey', instead: '## Mira\n- Eyes: green' }, { note: true }) }]);
    const c = { ...laid.done[0], state: 'made' };
    const renamed = laid.text.replace('## Mira', '## Mira Vane');
    equal(takeOut(renamed, [c]).text, renamed.replace('- Eyes: green', '- Eyes: grey'), 'renamed heading still steps back');
    const addedHead = '## Cast\n\n' + laid.text;
    equal(takeOut(addedHead, [c]).text, addedHead.replace('- Eyes: green', '- Eyes: grey'), 'added heading still steps back');

    const prose = 'Opening line.\n\nThe ferry came in lat, and she quickly reached the harbour before dark.\n\nClosing line.\n';
    const pLaid = layIn(prose, [{ id: 'c1', ...changeIn(prose, { words: 'before dark.', instead: 'before nightfall.' }) }]);
    const pc = { ...pLaid.done[0], state: 'made' };
    const typo = pLaid.text.replace('came in lat,', 'came in late,');
    equal(takeOut(typo, [pc]).text, typo.replace('before nightfall.', 'before dark.'), 'typo fixed elsewhere in same line steps back');
    const cutWord = pLaid.text.replace('she quickly reached', 'she reached');
    equal(takeOut(cutWord, [pc]).text, cutWord.replace('before nightfall.', 'before dark.'), 'word removed elsewhere in same line steps back');

    const zhBase = '第一章\n\n昨天米拉说她的头发是黑色的。\n\n尾声\n';
    const zhLaid = layIn(zhBase, [{ id: 'c1', ...changeIn(zhBase, { words: '黑色的', instead: '红色的' }) }]);
    const zhEdit = zhLaid.text.replace('昨天', '今天');
    equal(takeOut(zhEdit, [{ ...zhLaid.done[0], state: 'made' }]).text, zhEdit.replace('红色的', '黑色的'), 'Chinese edit elsewhere in same line steps back');

    const arBase = 'الفصل الأول\n\nفي الصباح كان شعر ميرا أسود.\n\nالنهاية\n';
    const arLaid = layIn(arBase, [{ id: 'c1', ...changeIn(arBase, { words: 'أسود', instead: 'أحمر' }) }]);
    const arEdit = arLaid.text.replace('الصباح', 'المساء');
    equal(takeOut(arEdit, [{ ...arLaid.done[0], state: 'made' }]).text, arEdit.replace('أحمر', 'أسود'), 'Arabic edit elsewhere in same line steps back');
  }
});

await check('no whole copies or whole paragraphs are kept on disk; salted neighbourhood hashes are stripped when settled, closed, moved, trashed, or forgotten', async () => {
  const REL = 'The Salt Assize/People/Ledger.md';
  const SECRET_LINE = 'Unrelated private paragraph never touched by any change.';
  const LONG_TAIL = 'extra sentence far beyond the forty eight character context window of the same paragraph.';
  const NOTE = `## Mira\n- Eyes: grey %% inline hidden %% ${LONG_TAIL}\n<!-- multi-line\nhidden comment -->\n- Hair: black\n\n${SECRET_LINE}\n`;
  const a = await open({ notes: { [REL]: NOTE } });
  says({ ref: 'note:' + REL, words: '## Mira\n- Eyes: grey', instead: '## Mira\n- Eyes: green' });
  const r = await a.ask({ about: { path: REL }, ask: 'Give Mira green eyes.' });

  // 1. No snap-*.md files exist under versions/text/.
  const vTextDir = path.join(a.at, 'versions', 'text');
  const vFiles = fs.existsSync(vTextDir) ? fs.readdirSync(vTextDir) : [];
  equal(vFiles.filter((f) => /^snap-/.test(f)), [], 'no snap-*.md whole copies on disk');

  // 2. The asked JSON holds no lineMaps, no tr.own, no untouched lines, no long paragraph tail, and no hidden text (<!-- or %%).
  const askedFile = path.join(a.at, 'asked', r.id + '.json');
  const rawBefore = fs.readFileSync(askedFile, 'utf8');
  const parsedBefore = JSON.parse(rawBefore);
  equal(parsedBefore.lineMaps, undefined, 'no full-file lineMaps stored');
  equal(parsedBefore.changes[0].tr?.own, undefined, 'no whole paragraph stored in tr');
  equal(parsedBefore.changes[0].now?.tr?.own, undefined, 'no whole paragraph stored in now.tr');
  ok(!rawBefore.includes(SECRET_LINE), 'untouched lines are never stored in asked record');
  ok(!rawBefore.includes(LONG_TAIL), 'rest of paragraph beyond 48 chars is never stored in asked record');
  const trBlob = JSON.stringify(parsedBefore.changes.map((c) => [c.tr, c.now?.tr]));
  ok(!trBlob.includes('inline hidden') && !trBlob.includes('multi-line') && !trBlob.includes('Mira'), 'traces hold only salted hashes, no hidden or plain text');
  ok(parsedBefore.changes[0].tr?.s && parsedBefore.changes[0].now?.tr?.s, 'active change keeps salted traces');

  // 3. Closing the note's folder removes its trace immediately.
  await setFolderAgentAccess(a.dir, 'The Salt Assize/People', false);
  const afterClose = JSON.parse(fs.readFileSync(askedFile, 'utf8'));
  equal([afterClose.changes[0].tr, afterClose.changes[0].now?.tr], [undefined, undefined], 'closing folder purges note trace');

  // 4. Leaving a note out or trashing it (even after renaming the note!) also purges its trace.
  await setFolderAgentAccess(a.dir, 'The Salt Assize/People', true);
  says({ ref: 'note:' + REL, words: '## Mira\n- Eyes: green', instead: '## Mira\n- Eyes: hazel' });
  const r2 = await a.ask({ about: { path: REL }, ask: 'Hazel eyes.' });
  const f2 = path.join(a.at, 'asked', r2.id + '.json');
  ok(JSON.parse(fs.readFileSync(f2, 'utf8')).changes[0].tr, 'r2 has trace while active');
  await setBookLeftOut(a.dir, MS, { ref: 'note:' + REL, kind: 'note', leaveOut: true });
  const afterLeftOut = JSON.parse(fs.readFileSync(f2, 'utf8'));
  equal([afterLeftOut.changes[0].tr, afterLeftOut.changes[0].now?.tr], [undefined, undefined], 'leaving note out purges trace');
  await setBookLeftOut(a.dir, MS, { ref: 'note:' + REL, kind: 'note', leaveOut: false });

  says({ ref: 'note:' + REL, words: '## Mira\n- Eyes: hazel', instead: '## Mira\n- Eyes: amber' });
  const r3 = await a.ask({ about: { path: REL }, ask: 'Amber eyes.' });
  const f3 = path.join(a.at, 'asked', r3.id + '.json');
  ok(JSON.parse(fs.readFileSync(f3, 'utf8')).changes[0].tr, 'r3 has trace while active');
  const RENAMED = 'The Salt Assize/People/Ledger Renamed.md';
  await moveNoteOrFolder(a.dir, REL, RENAMED);
  await trashPath(a.dir, RENAMED);
  const afterTrash = JSON.parse(fs.readFileSync(f3, 'utf8'));
  equal([afterTrash.changes[0].tr, afterTrash.changes[0].now?.tr], [undefined, undefined], 'trashing a renamed note purges trace');

  // 5. Leaving a waiting change and forgetting a chapter's history both purge traces.
  await a.call('PUT', '/belongs', { showFirst: true });
  says({ ref: `${MS}/02`, words: 'The horse ate a hat.', instead: 'The horse ate a cap.' });
  const r4 = await a.ask({ about: { n: 2 }, ask: 'Cap.' });
  const f4 = path.join(a.at, 'asked', r4.id + '.json');
  ok(JSON.parse(fs.readFileSync(f4, 'utf8')).changes[0].tr, 'waiting change has trace');
  await a.call('POST', `/asked/${r4.id}/leave`, { only: ['c1'] });
  const afterLeave = JSON.parse(fs.readFileSync(f4, 'utf8'));
  equal(afterLeave.changes[0].tr, undefined, 'leaving change strips trace');

  await a.call('PUT', '/belongs', { showFirst: false });
  says({ ref: `${MS}/02`, words: 'The horse ate a hat.', instead: 'The horse ate a cap.' });
  const r5 = await a.ask({ about: { n: 2 }, ask: 'Cap in chapter 2.' });
  const f5 = path.join(a.at, 'asked', r5.id + '.json');
  ok(JSON.parse(fs.readFileSync(f5, 'utf8')).changes[0].tr, 'chapter change has trace');
  await forgetHistoryPaths(a.dir, { relPath: `manuscripts/${MS}/02-c2.md` });
  const afterForget = JSON.parse(fs.readFileSync(f5, 'utf8'));
  equal([afterForget.changes[0].tr, afterForget.changes[0].now?.tr], [undefined, undefined], 'forgetting chapter history purges chapter trace');

  // 6. Legacy snap-*.md files left by an earlier trial copy are removed on server start.
  fs.mkdirSync(vTextDir, { recursive: true });
  const legacySnap = path.join(vTextDir, 'snap-0123456789abcdef.md');
  fs.writeFileSync(legacySnap, 'old snapshot');
  await a.srv.close();
  await a.start();
  equal(fs.existsSync(legacySnap), false, 'legacy snap-*.md file removed on startup');
});

await check('unedited repetitive texts, verse with a new paragraph beside it, and notes added at the end of a sheet or list line all step back cleanly', async () => {
  // 1. Repetitive texts where no neighbouring line is unique: Step back works cleanly when nothing was edited.
  for (const [label, text, words, instead] of [
    ['identical dialogue bookends', '“No.”\n\nShe waited by the stair until it was dark.\n\n“No.”\n', 'dark', 'nightfall'],
    ['verse between identical refrains', 'And still the bells rang over the harbour.\nThe lantern dimmed at dusk.\nAnd still the bells rang over the harbour.\n', 'dimmed', 'shone'],
    ['repeated checklist edit', '- [ ] check lantern\n- [ ] check lantern\n- [ ] check lantern\n', '- [ ] check lantern\n- [ ] check lantern\n- [ ] check lantern', '- [ ] check lantern\n- [x] check lantern\n- [ ] check lantern'],
    ['repeated checklist delete', '- [ ] check lantern\n- [ ] check lantern\n- [ ] check lantern\n', '- [ ] check lantern\n- [ ] check lantern\n- [ ] check lantern', '- [ ] check lantern\n- [ ] check lantern'],
  ]) {
    const a = await open({ texts: ['Opening.', text] });
    says({ ref: `${MS}/02`, words, instead });
    const r = await a.ask({ about: { n: 2 }, ask: label });
    const back = (await a.call('POST', `/asked/${r.id}/back`, {})).asked;
    equal([back.state, back.stayed, a.chapter(2)], ['back', undefined, text], 'Step back on untouched ' + label);
  }

  // 2. Single-line-break verse/wrapped text: writing a new paragraph right under or above the changed line still steps back
  // while the neighbour on the other side still stands right beside it.
  {
    const verse = 'The harbour slept beneath the fog.\nThe lantern dimmed by the stair.\nAnd still the bells rang over the harbour.\n';
    const a1 = await open({ texts: ['Opening.', verse] });
    says({ ref: `${MS}/02`, words: 'dimmed', instead: 'shone' });
    const r1 = await a1.ask({ about: { n: 2 }, ask: 'Shone in verse.' });
    const under = a1.chapter(2).replace('stair.\n', 'stair.\n\nA cold wind rose from the quay.\n\n');
    await a1.save(2, under);
    const b1 = (await a1.call('POST', `/asked/${r1.id}/back`, {})).asked;
    equal([b1.state, b1.stayed, a1.chapter(2)], ['back', undefined, under.replace('shone', 'dimmed')], 'verse steps back after adding paragraph under changed line');

    const a2 = await open({ texts: ['Opening.', verse] });
    says({ ref: `${MS}/02`, words: 'dimmed', instead: 'shone' });
    const r2 = await a2.ask({ about: { n: 2 }, ask: 'Shone in verse above.' });
    const above = a2.chapter(2).replace('fog.\n', 'fog.\n\nA cold wind rose from the quay.\n\n');
    await a2.save(2, above);
    const b2 = (await a2.call('POST', `/asked/${r2.id}/back`, {})).asked;
    equal([b2.state, b2.stayed, a2.chapter(2)], ['back', undefined, above.replace('shone', 'dimmed')], 'verse steps back after adding paragraph above changed line');
  }

  // 3. Adding a sentence or note to the end of a changed line on sheets and lists still steps back while keeping the person’s words.
  for (const [label, text, words, instead, add] of [
    ['sheet + period sentence', '## Mira\n- Eyes: grey\n- Hair: black\n', '- Eyes: grey', '- Eyes: green', '. She squinted.'],
    ['sheet + paren note', '## Mira\n- Eyes: grey\n- Hair: black\n', '- Eyes: grey', '- Eyes: green', ' (like her mother).'],
    ['sheet + em-dash note', '## Mira\n- Eyes: grey\n- Hair: black\n', '- Eyes: grey', '- Eyes: green', ' — changed in act two.'],
    ['list item + sentence', '## Gear\n- lantern\n- rope\n', '- lantern', '- oil lamp', '. Kept by the door.'],
    ['Chinese sheet + sentence', '米拉\n头发：黑色的\n眼睛：灰色的\n', '头发：黑色的', '头发：红色的', '。她剪短了。'],
  ]) {
    const c = changeIn(text, { words, instead }, { note: true });
    const laid = layIn(text, [{ id: 'c1', ...c }]);
    const targetLine = laid.text.split('\n')[1];
    const edited = laid.text.replace(targetLine, targetLine + add);
    const back = takeOut(edited, laid.done);
    const origLine = text.split('\n')[1];
    equal([back.done, back.text], [['c1'], text.replace(origLine, origLine + add)], label);
  }
  // 4. Rewritten dialogue/list lines beginning like the old one, and cut-and-rewritten look-alike lines set off by blank lines,
  // must stay as the person wrote them and report stayed.
  {
    // Recipe 1: rewritten dialogue line ("No." -> "Never." -> "Never. Not while your father lives.") and rewritten list item.
    const dlgBase = 'Mira stopped on the step.\n\n“No.”\n\nHe waited.\n';
    const a1 = await open({ texts: ['Opening.', dlgBase] });
    says({ ref: `${MS}/02`, words: '“No.”', instead: '“Never.”' });
    const r1 = await a1.ask({ about: { n: 2 }, ask: 'Never.' });
    const dlgEdit = dlgBase.replace('“No.”', '“Never. Not while your father lives.”');
    await a1.save(2, dlgEdit);
    const b1 = (await a1.call('POST', `/asked/${r1.id}/back`, {})).asked;
    equal([a1.chapter(2), b1.stayed], [dlgEdit, ['c1']], 'rewritten dialogue line stays untouched on Step back');

    const dlgTwoBase = 'Mira stopped on the step.\n\n“Oh no.”\n\nHe waited.\n';
    const a1b = await open({ texts: ['Opening.', dlgTwoBase] });
    says({ ref: `${MS}/02`, words: '“Oh no.”', instead: '“Oh never.”' });
    const r1b = await a1b.ask({ about: { n: 2 }, ask: 'Oh never.' });
    const dlgTwoEdit = dlgTwoBase.replace('“Oh no.”', '“Oh never. Not while your father lives.”');
    await a1b.save(2, dlgTwoEdit);
    const b1b = (await a1b.call('POST', `/asked/${r1b.id}/back`, {})).asked;
    equal([a1b.chapter(2), b1b.stayed], [dlgTwoEdit, ['c1']], 'rewritten two-word dialogue line stays untouched on Step back');

    const listBase = '## Stores\n- bread\n- milk\n- eggs\n';
    const a1c = await open({ texts: ['Opening.', listBase] });
    says({ ref: `${MS}/02`, words: '- milk', instead: '- oats' });
    const r1c = await a1c.ask({ about: { n: 2 }, ask: 'Oats.' });
    for (const bad of ['- oats for the porridge', '- oats, honey, and bread', '- oats…', '- oats! Never whole milk.', '- oats?']) {
      const edited = listBase.replace('- milk', bad);
      await a1c.save(2, edited);
      const back = (await a1c.call('POST', `/asked/${r1c.id}/back`, {})).asked;
      equal([a1c.chapter(2), back.stayed], [edited, ['c1']], `rewritten list item "${bad}" stays untouched on Step back`);
    }

    // Recipe 2: verse — cut the changed line and end the poem with a standalone stanza of one line (or a new unrelated 2-line stanza).
    const poemBase = 'The harbour at night\nthe lamp is low\nthe tide comes in\n\nNothing moves on the quay\nonly the ropes\n';
    const a2 = await open({ texts: ['Opening.', poemBase] });
    says({ ref: `${MS}/02`, words: 'the lamp is low', instead: 'the lamp is out' });
    const r2 = await a2.ask({ about: { n: 2 }, ask: 'Lamp is out.' });
    const poemEdit = 'The harbour at night\nthe tide comes in\n\nNothing moves on the quay\nonly the ropes\n\nthe lamp is out\n';
    await a2.save(2, poemEdit);
    const b2 = (await a2.call('POST', `/asked/${r2.id}/back`, {})).asked;
    equal([a2.chapter(2), b2.stayed], [poemEdit, ['c1']], 'standalone verse line written at end of poem stays untouched on Step back');
    const poemEditTwo = 'The harbour at night\nthe tide comes in\n\nNothing moves on the quay\nonly the ropes\n\nthe lamp is out\na gull cries over the pier\n';
    await a2.save(2, poemEditTwo);
    const b2b = (await a2.call('POST', `/asked/${r2.id}/back`, {})).asked;
    equal([a2.chapter(2), b2b.stayed], [poemEditTwo, ['c1']], 'look-alike verse line at top of a new unrelated stanza stays untouched on Step back');

    // Recipe 3: prose — cut the changed line and later write the same line further down, set off by blank lines.
    const proseBase = 'Mira waited at the gate.\nShe said yes.\nIt began to rain.\n';
    const a3 = await open({ texts: ['Opening.', proseBase] });
    says({ ref: `${MS}/02`, words: 'She said yes.', instead: 'She said no.' });
    const r3 = await a3.ask({ about: { n: 2 }, ask: 'She said no.' });
    const proseEdit = 'Mira waited at the gate.\nIt began to rain.\n\nLater on the pier, Cora asked about the ferry.\n\nShe said no.\n\nThe fog closed in.\n';
    await a3.save(2, proseEdit);
    const b3 = (await a3.call('POST', `/asked/${r3.id}/back`, {})).asked;
    equal([a3.chapter(2), b3.stayed], [proseEdit, ['c1']], 'standalone prose look-alike set off by blank lines stays untouched on Step back');
  }
});

await end();
