// What agents propose for a draft: kept beside the chapters and never in them, only where the words stand exactly, and
// never against a quotation, a source or a note.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents.mjs';
import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { objectsIn, piecesOf, proposal } from '../server/manuscripts/suggestions.mjs';
import { anchor, locate, reworded, runs } from '../ui/desk/passage.js';

const MS = 'ms-the-salt-road', root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-suggest-')), servers = []; let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + ': ' + String(e.message).replace(/\s+/g, ' ')); } };
async function open(...texts) {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS); await ensureArchiveLayout(dir); fs.mkdirSync(at, { recursive: true }); const chapters = texts.map((text, i) => { const file = `0${i + 1}-c${i + 1}.md`; fs.writeFileSync(path.join(at, file), text); return { id: `${MS}/0${i + 1}`, n: i + 1, title: 'C' + (i + 1), file }; });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Road', kind: 'novel', chapters })); const srv = await startServer({ archiveDir: dir, port: 0 }), { port } = srv.server?.address?.() || srv.address?.() || srv; servers.push(srv);
  const headers = { 'content-type': 'application/json', ...(srv.token ? { authorization: 'Bearer ' + srv.token } : {}) }, url = `http://127.0.0.1:${port}/api/manuscripts/${MS}/suggestions`;
  const kept = () => JSON.parse(fs.readFileSync(path.join(at, 'suggestions.json'), 'utf8')), words = () => texts.map((_, i) => fs.readFileSync(path.join(at, `0${i + 1}-c${i + 1}.md`), 'utf8'));
  const ask = async (body) => { const r = await fetch(url + '/ask', { method: 'POST', headers, body: JSON.stringify({ agent: 'claude', ask: 'tighten this', ...body }) }), t = await r.text(); if (!r.headers.get('content-type').includes('event-stream')) return { status: r.status, ...JSON.parse(t) }; return { status: r.status, events: t.split('\n\n').filter(Boolean).map((b) => { const [, e, d] = /^event: (.*)\ndata: (.*)$/.exec(b); return { e, ...JSON.parse(d) }; }) }; };
  return { dir, at, kept, words, ask, list: async () => (await (await fetch(url, { headers })).json()).suggestions, settle: async (states) => { const r = await fetch(url, { method: 'PATCH', headers, body: JSON.stringify({ states }) }); return { status: r.status, ...(await r.json()) }; }, patch: async (body) => { const r = await fetch(url, { method: 'PATCH', headers, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; } };
}
const says = (...list) => setConversationRunner(async ({ prompt }) => (typeof list[0] === 'function' ? list[0](prompt) : list.map((x) => JSON.stringify(x)).join('\n')));

await check('a passage is found again beside what stood beside it, and the same word elsewhere is not it', () => {
  const t = 'It was late. It was cold. He said it was late, and it was done.', p = anchor(t, 26, 28); equal(p.words, 'He', 'words');
  equal([locate(t, p), locate('Oh. ' + t, p), locate(t.replace('He said', 'She said'), p), locate(t.replace('It was cold. He', 'It was cold, and he'), p)], [26, 30, -1, -1], 'where');
});
await check('only the words that change are struck, and small changes near each other are one', () => {
  const of = (a, b) => { const r = runs(a, b); equal(reworded(a, r), b, 'leads to the other'); return r.map((x) => [a.slice(x.from, x.to), x.insert]); };
  equal(of('He was walking very slowly to the shop.', 'He walked slowly to the shop.'), [['was walking very', 'walked']], 'one'); equal(of('He goes to the shop and then he buys bread.', 'He went to the shop and then he bought bread.'), [['goes', 'went'], ['buys', 'bought']], 'two'); equal(of('the the hill', 'the hill'), [['the ', '']], 'taken out'); equal(of('one word here', 'one word, here'), [['', ',']], 'put in');
});
await check('objects are read as they arrive, whatever is written around them', () => {
  const got = [], take = objectsIn((o) => got.push(o.a)); for (const c of 'Here: ```\n{"a":"x } \\" {"}\n[{"a":2},{"a":3}] {broken} {"a":4}') take(c); equal(got, ['x } " {', 2, 3, 4], 'all four');
});
await check('a proposal keeps to words that stand there once, in your own signs', () => {
  const t = 'He didn’t go. She was very, very tired.\n\nHe went. He went.', p = (words, instead) => proposal({ words, instead }, t, 0, t.length);
  equal([p("didn't go", "didn't leave")?.instead, p('He went.', 'He left.'), p('not in it', 'x'), p('tired.\n\nHe', 'tired. He'), p("didn't", 'didn’t')], ['leave', null, null, null, null], 'which'); const v = p('very, very tired', 'exhausted'); equal([v.words, v.before.endsWith('She was '), t.slice(v.at, v.at + v.words.length)], ['very, very tired', true, 'very, very tired'], 'where');
  equal(p('was very', 'was "quite" very')?.instead.includes('“quite”'), true, 'curled like yours');
});
await check('a picture stays where it is; only its caption can be changed', () => {
  const t = 'One.\n\n![A very old lamp](pictures/old-lamp.png)\n\nTwo.', p = (words, instead) => proposal({ words, instead }, t, 0, t.length);
  ok(p('A very old lamp', 'An old lamp'), 'the caption'); equal([p('pictures/old-lamp.png', 'pictures/new-lamp.png'), p('![A very old lamp](pictures/old-lamp.png)', ''), p('lamp](pictures', 'lamp] (pictures')], [null, null, null], 'the rest');
});
await check('quotations, sources, footnotes and notes to self are not touched', () => {
  const t = 'He wrote “the sea is cold” [@melville, 12] and left[^1]. <!-- check this --> It is so.\n\n> A cold sea.\n\n[^1]: Or so they say.', p = (words, instead) => proposal({ words, instead }, t, 0, t.length);
  equal([p('sea is cold', 'sea is wet'), p('[@melville, 12]', '[@melville, 13]'), p('left[^1]', 'left'), p('A cold sea', 'A wet sea'), p('check this', 'check'), p('Or so they say', 'So they say'), p('It is so', 'It is so [@plato]')], Array(7).fill(null), 'none'); equal(p('and left[^1]. ', 'and went[^1]. ')?.instead, 'went', 'the words beside them can be');
  const said = (t, words, instead) => proposal({ words, instead }, t, 0, t.length); for (const q of ['"the sea is cold"', '“the sea is cold”.', '"the sea is cold",', '„the sea is cold“', '«\u00a0the sea is cold\u00a0»', '*"the sea is cold"*']) equal(said(`He wrote ${q} [@melville, 12] and left.`, 'sea is cold', 'sea is wet'), null, q);
  equal(said('"Go," she said. He wrote "cold" [@melville].', 'she said', 'she cried')?.instead, 'cried', 'what stands between two quotations is yours'); equal(said('She said "go home" and went.', 'go home', 'go away')?.instead, 'away', 'and so is what somebody says in your story');
  equal([said('He left[^1].\n\nNext.', 'He left[^1].', 'He left[^1]. And more.'), said('He left[^1] and went on.', 'left[^1] and', 'left[^1] at once and'), said('He left [@k, 12]. On.', 'left [@k, 12].', 'left [@k, 12]. More.'), said('He left. On.', 'He left.', 'He left. Twice.')].map((x) => [x?.words, x?.instead]), [['[^1].', '[^1]. And more.'], ['[^1] ', '[^1] at once '], ['[@k, 12].', '[@k, 12]. More.'], ['left.', 'left. Twice.']], 'what is new after a footnote or a source holds on to all of it');
});
await check('a long chapter goes in pieces of whole paragraphs', () => { const par = 'word '.repeat(400).trim(), t = Array(9).fill(par).join('\n\n'), p = piecesOf(t); ok(p.length > 1 && p.every(([a, b]) => b - a <= 9000), 'pieces ' + JSON.stringify(p)); equal(p.map(([a, b]) => t.slice(a, b)).join(''), t, 'all of it'); });

await check('what is proposed is kept in its own file, signed, and the chapters stay as they are', async () => {
  const a = await open('The lorries came down very slowly.\r\n\r\nNobody spoke.\r\n', 'He goes home.'); says((q) => (q.includes('lorries') ? '{"words":"came down very slowly","instead":"crept down","kind":"Wordy","why":"One verb does it."}\n{"words":"nowhere","instead":"x"}' : '{"words":"goes","instead":"went","kind":"tense"}'));
  const { events } = await a.ask({}); equal(events.map((x) => x.e).sort(), ['done', 'read', 'read', 'started', 'suggestion', 'suggestion'], 'told'); equal([events.at(-1).added, events.at(-1).dropped], [2, 1], 'counted'); equal(a.words(), ['The lorries came down very slowly.\r\n\r\nNobody spoke.\r\n', 'He goes home.'], 'yours');
  const s = a.kept().find((x) => x.chapter === 1); equal([s.agent, s.asked, s.kind, s.words, s.instead, s.why, s.state], ['claude', 'tighten this', 'wordy', 'came down very slowly', 'crept down', 'One verb does it.', 'open'], 'readable'); equal((await a.list()).length, 2, 'open ones');
  equal((await a.settle({ [s.id]: 'taken' })).settled, 1, 'settled'); equal((await a.list()).map((x) => x.words), ['goes'], 'left'); equal(a.kept().find((x) => x.id === s.id).state, 'taken', 'remembered'); await a.settle({ [s.id]: 'open' }); equal((await a.list()).length, 2, 'and back'); equal((await a.settle({ x: 'gone' })).status, 400, 'refused');
});
await check('asked again about the same words, the new answer stands in the old one’s place', async () => {
  const a = await open('He was very tired. She slept.'); says({ words: 'very tired', instead: 'weary' }, { words: 'slept', instead: 'dozed' }); await a.ask({}); says({ words: 'very tired', instead: 'spent' }); const { events } = await a.ask({ agent: 'codex' }); equal(events.find((x) => x.e === 'suggestion').gone.length, 1, 'told'); equal((await a.list()).map((x) => x.instead).sort(), ['dozed', 'spent'], 'one for each'); equal(a.kept().map((x) => x.state), ['replaced', 'open', 'open'], 'nothing is lost');
});
await check('only the words chosen are asked about, with what is around them, and notes to self stay here', async () => {
  const t = 'Before it all. The middle is long and slow. After it all. <!-- my secret -->\n\nElsewhere.'; const a = await open(t); let asked = ''; says((q) => { asked = q; return '{"words":"Before it all","instead":"Before"}\n{"words":"long and slow","instead":"slow"}'; });
  const i = t.indexOf('The middle'), { events } = await a.ask({ where: [{ n: 1, part: anchor(t, i, i + 27) }] }); equal(events.filter((x) => x.e === 'suggestion').map((x) => x.suggestion.words), ['long and '], 'only there'); ok(/<draft>\nThe middle is long and slow\n<\/draft>/.test(asked) && asked.includes('Before it all.') && !asked.includes('secret') && !asked.includes('Elsewhere'), 'what was sent: ' + asked);
  const out = fs.readFileSync(path.join(a.dir, 'privacy', 'outbound.jsonl'), 'utf8'); ok(out.includes('"purpose":"suggestions"') && out.includes('Before it all') && !out.includes('secret'), 'and it is on record'); equal((await a.ask({ where: [{ n: 1, part: { words: 'not there yet', before: '', after: '' } }] })).status, 409, 'not saved yet');
});
await check('a note to yourself stays here however long it is, wherever a piece ends and wherever the chosen words begin', async () => {
  const par = 'Plain words of the road. '.repeat(300).trim(), t = `${par}\n\nShe waits.<!-- secret one\n\nsecret two ${'. More of it'.repeat(700)}\n\nsecret three --> He comes.\n\n${par}\n\n[^1]: secret four\n\n    secret five\n\nThe end of it. <!-- secret six, never closed\n\nsecret seven`;
  const a = await open(t), sent = []; says((q) => { sent.push(q); return '{"none":true}'; }); await a.ask({}); const all = sent.join('\n'); ok(sent.length > 1 && all.includes('She waits. He comes.') && all.includes('The end of it.'), 'your words go'); equal(all.match(/secret \w+|More of it/g), null, 'the notes do not');
  sent.length = 0; const i = t.indexOf('He comes.'), from = t.indexOf('secret three'); await a.ask({ where: [{ n: 1, part: anchor(t, i, i + 9) }] }); await a.ask({ where: [{ n: 1, part: anchor(t, from, i + 9) }] }); ok(sent.length === 2 && sent.every((q) => q.includes('He comes.')) && !sent.join().includes('secret'), 'nor beside the words chosen, nor chosen by half');
  ok(!fs.readFileSync(path.join(a.dir, 'privacy', 'outbound.jsonl'), 'utf8').includes('secret'), 'and none is on record');
});
await check('a chapter marked never to be sent is not sent, and an agent that fails says so', async () => {
  const a = await open('One secret thing.', 'Two plain things.'); await setExclusion(a.dir, MS + '/01', true); const sent = []; says((q) => { sent.push(q); return '{"none":true}'; }); const { events } = await a.ask({}); equal([sent.length, sent.join().includes('secret'), events[0].held], [1, false, 1], 'held'); equal((await a.ask({ where: [{ n: 1 }] })).status, 403, 'refused');
  setConversationRunner(async () => { throw new Error('boom'); }); const last = (await a.ask({})).events.at(-1); equal([last.e, !!last.message], ['error', true], 'failed'); equal((await a.ask({ ask: ' ' })).status, 400, 'nothing asked'); equal((await a.ask({ agent: 'nobody' })).status, 400, 'nobody');
});
await check('one empty answer does not end the reading of a whole draft, and an agent that says nothing at all is not asked on and on', async () => {
  const a = await open('He was very tired.', 'She slept.', 'It was very late.', 'Nobody came.', 'Morning.'); let calls = 0; says((q) => (calls++, q.includes('slept') ? '' : q.includes('very') ? `{"words":"very ${q.includes('tired') ? 'tired","instead":"weary' : 'late","instead":"late'}"}` : '{"none":true}'));
  const { events } = await a.ask({}); equal([calls, events.filter((x) => x.e === 'read').length, events.at(-1).message], [5, 5, 'Claude Code gave no answer that can be read for some of it. Try again.'], 'all of it is read'); equal((await a.list()).length, 2, 'and what came is kept');
  calls = 0; says(() => (calls++, '')); equal([(await a.ask({})).events.at(-1).message, calls <= 4], ['Claude Code returned an empty reply. Try again.', true], 'nothing at all'); calls = 0; await a.ask({ where: [{ n: 1 }] }); equal(calls, 1, 'one chapter is one question');
  const long = await open(...Array.from({ length: 30 }, (_, i) => `Night ${i + 1} was still.`)); calls = 0; says(() => (++calls > 2 ? '' : '{"none":true}')); equal([(await long.ask({})).events.at(-1).e, calls < 10], ['error', true], 'after the first ones it says nothing more: ' + calls);
});
await check('an answer that is none is not taken for “nothing should change”, and what came whole elsewhere stays', async () => {
  const a = await open('He was very tired.', 'She slept.'), last = async () => (await a.ask({})).events.at(-1); says(() => 'I would rather talk about the weather. {"mood":"calm"}'); equal((({ e, message }) => [e, message])(await last()), ['error', 'Claude Code gave no answer that can be read. Try again.'], 'said'); says(() => '{"suggestions":[]}'); equal((await last()).e, 'done', 'none is an answer');
  says((q) => (q.includes('tired') ? '{"words":"very tired","instead":"weary"}' : 'Lovely.')); equal((await last()).message, 'Claude Code gave no answer that can be read for some of it. Try again.', 'in part'); equal((await a.list()).map((x) => x.instead), ['weary'], 'kept');
});
await check('a file somebody broke by hand is moved to the trash, not written over', async () => {
  const a = await open('He was very tired.'); fs.writeFileSync(path.join(a.at, 'suggestions.json'), '[{ "words": "mine",'); equal(await a.list(), [], 'none'); says({ words: 'very tired', instead: 'weary' }); await a.ask({}); equal(a.kept().length, 1, 'new'); const all = fs.readdirSync(path.join(a.dir, '.trash'), { recursive: true }).map(String); ok(all.some((f) => /suggestions/.test(f)), 'kept: ' + all);
});
await check('PATCH places updates a suggestion’s saved chapter and anchor, and rejects invalid places', async () => {
  const a = await open('One chapter.', 'Second chapter was very dark.');
  says((q) => (q.includes('Second') ? '{"words":"very dark","instead":"pitch dark"}' : '{"none":true}'));
  await a.ask({});
  const [s] = a.kept();
  equal(s.chapter, 2, 'starts on chapter 2');
  const res = await a.patch({ places: { [s.id]: { chapter: 1, before: 'One chapter.\n\nSecond chapter was ', after: '.', at: 33 } } });
  equal([res.status, res.moved], [200, 1], 'PATCH places succeeds');
  const [after] = a.kept();
  equal([after.chapter, after.at, after.state], [1, 33, 'open'], 'chapter and anchor updated, state still open');
  const bad = await a.patch({ places: { [s.id]: { chapter: 0 } } });
  equal(bad.status, 400, 'rejects non-positive chapter');
});

await check('a suggestion never jumps onto a look-alike block when its own block is gone or duplicated', () => {
  const bramLine = 'Bram stood by the north wall gate with grey eyes and age nineteen in the dark wool coat of Northgate.';
  const coraLine = 'Cora stood by the north wall gate with grey eyes and age nineteen in the dark wool coat of Northgate.';
  const bothLines = bramLine + '\n\n' + coraLine + '\n';
  const p = proposal({ words: bramLine, instead: bramLine.replace('nineteen', 'twenty') }, bothLines, 0, bothLines.length);
  ok(p && locate(bothLines, p) === bothLines.indexOf('nineteen'), 'finds Bram when both paragraphs exist');
  equal(locate(coraLine + '\n', p), -1, 'never jumps to Cora when Bram is cut');
  equal(locate(bramLine + '\n\n' + bramLine + '\n\n' + coraLine + '\n', p), -1, 'refuses when Bram is duplicated beside itself');
  const bram = '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: nineteen\n- Home: Northgate\n';
  const cora = '## Cora\n- Role: guard of the north wall\n- Eyes: grey\n- Age: nineteen\n- Home: Northgate\n';
  const both = bram + '\n' + cora, at = both.indexOf('nineteen');
  const a = anchor(both, at, at + 8);
  equal([locate(both, a), locate(cora, a)], [at, -1], 'anchored suggestion from multi-line sheet never jumps to Cora');
  // Mira/Tobit/Sal Case A and Case B for suggestions.
  const miraTobit = '## Mira\n\n- Eyes: grey\n- Hair: black\n\n## Tobit\n\n- Eyes: brown\n- Hair: red';
  const salGrey = '\n\n## Sal\n\n- Eyes: grey\n- Hair: black';
  const sug = proposal({ words: '- Eyes: grey', instead: '- Eyes: green' }, miraTobit, 0, miraTobit.length);
  ok(sug && sug.tr && typeof sug.tr.s === 'string' && sug.tr.s.length === 12 && Array.isArray(sug.tr.lh), 'suggestion records salted trace');
  const caseA = miraTobit.replace('- Hair: black', '- Hair: black, cut short') + salGrey;
  equal(locate(caseA, sug), caseA.indexOf('grey'), 'Case A suggestion stays on Mira when Hair is edited and Sal is added');
  const caseB = '## Tobit\n\n- Eyes: brown\n- Hair: red' + salGrey;
  equal(locate(caseB, sug), -1, 'Case B suggestion never jumps to Sal when Mira is cut');
  const dupMira = '## Mira\n\n- Eyes: grey\n- Hair: black\n\n- Eyes: grey\n- Hair: black\n\n## Tobit\n\n- Eyes: brown\n- Hair: red';
  equal(locate(dupMira, sug), -1, 'suggestion refuses when two matching copies stand under the same heading');
  // Rewritten line with a different label before ":" or dropped words refuses.
  const fieldReplaced = miraTobit.replace('- Eyes: grey', '- Coat: grey');
  equal(locate(fieldReplaced, sug), -1, 'suggestion refuses when line label before colon changed');

  // Plain prose whose paragraphs begin with "She": suggestion survives adding a paragraph below, adding a sentence at end, editing or cutting the next paragraph.
  const prose = 'The ferry came in late that evening.\n\nShe had meant to be at the quay before dark.\n\nShe counted the ropes twice and found one short.\n\nHe said nothing about the ledger.\n\nShe went home by the long way.';
  const pSug = proposal({ words: 'before dark.', instead: 'before nightfall.' }, prose, 0, prose.length);
  for (const [name, cur] of [
    ['add paragraph below', prose.replace('before dark.', 'before dark.\n\nA cold wind rose from the estuary.')],
    ['add sentence at end', prose.replace('before dark.', 'before dark. The mist was already thick.')],
    ['edit next start', prose.replace('She counted', 'Mira checked')],
    ['cut next paragraph', prose.replace('\n\nShe counted the ropes twice and found one short.', '')],
  ]) {
    equal(locate(cur, pSug), cur.indexOf('dark.'), 'prose suggestion found after ' + name);
  }

  // A passage with unique text on one side and >2000 chars of repeated text on the other still locates cleanly.
  const repeatedTail = 'Nobody came that day either, and the pans lay white.\n\n'.repeat(60);
  const withTail = 'The carts stood ready.\n\nHis brown eyes went to the door.\n\n' + repeatedTail;
  const tailAt = withTail.indexOf('His brown eyes went to the door.');
  const tailAnchor = anchor(withTail, tailAt, tailAt + 32);
  equal(locate(withTail, tailAnchor), tailAt, 'unique left locates cleanly beside a >2000-char repeated tail');

  // Repetitive texts where no neighbouring line is unique still locate cleanly when unedited.
  for (const [label, txt, w, ins] of [
    ['identical dialogue bookends', '“No.”\n\nShe waited by the stair until it was dark.\n\n“No.”\n', 'dark', 'nightfall'],
    ['verse between identical refrains', 'And still the bells rang over the harbour.\nThe lantern dimmed at dusk.\nAnd still the bells rang over the harbour.\n', 'dimmed', 'shone'],
    ['repeated checklist', '- [ ] check lantern\n- [ ] check lantern\n- [ ] check lantern\n', '- [ ] check lantern', '- [x] check lantern'],
  ]) {
    const idx = txt.indexOf(w);
    const aRep = anchor(txt, idx, idx + w.length, ins);
    equal(locate(txt, aRep), idx, 'unedited ' + label + ' locates cleanly');
  }
});

resetConversationRunner(); for (const s of servers) await (s.close?.() ?? s.stop?.()); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); console.log(`failed: ${failed}`); process.exit(failed ? 1 : 0);
