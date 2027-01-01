// The people, places and threads of a draft: found in the text without an agent, set right by the person, kept in one plain
// file beside the chapters, and counted away from everything else.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { castOf } from '../server/people/cast.mjs';
import { hashBytes } from '../server/manuscripts/paths.mjs';

const MS = 'ms-the-salt-road', root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-people-')), servers = []; let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + ': ' + String(e.message).replace(/\s+/g, ' ')); } };
const cast = (texts, said) => castOf(texts.map((text, i) => ({ n: '0' + (i + 1), text })), said), names = (c, kind) => c.lines.filter((l) => l.kind === kind).map((l) => l.name), line = (c, name) => c.lines.find((l) => l.name === name);

const STORY = [
  'Captain Reyes came down to the quay before it was light. In Porto Vale nobody was awake. “You are late,” said Ines. The captain looked at her. Reyes had brought the lantern.\n\nMrs. Hale kept the inn. She never liked Reyes, and Reyes never asked why. The *Marigold* lay at the wall, and the Marigold was his.',
  'Ines Duarte went to the inn. Mrs. Hale gave her bread. “Will he sail?” asked Ines. Will the wind hold? Nobody in Porto Vale could say. Will said nothing, for Will was a boy; and when Mrs. Hale called, it was Will who came.\n\nInes walked back from Porto Vale with the lantern. “Will!” said Reyes. Then Will said yes. The English ships were gone.',
  'They sailed on a Tuesday. Aboard the Marigold there was salt and nothing else. Reyes slept. *Captain* Reyes, said Ines, wake up.[^1] She set the lantern down. <!-- Reyes must not know yet: Reyes, Reyes --> Ines Duarte would not wait. Then Reyes’s hand moved.\n\n[^1]: Ines is quoted by nobody.',
  'In Porto Vale the bells rang. Mrs. Hale stood in the door with Will. The Marigold came in without a light, and old Reyes was not aboard. Ines put the lantern on the table. “Where is he?” said Mrs. Hale. Ines laughed. A Frenchman laughed too, and another Frenchman.',
];

await check('people and places are found, and one person under two names is one line', () => {
  const c = cast(STORY); equal(names(c, 'people').sort(), ['Ines', 'Mrs. Hale', 'Reyes', 'Will'], 'people'); equal(names(c, 'places').sort(), ['Porto Vale', 'The Marigold'], 'places');
  equal([line(c, 'Reyes').also, line(c, 'Ines').also], [['Captain Reyes'], ['Ines Duarte']], 'their other names');
});
await check('every place a name stands is counted, whatever slant or ending it has, and notes to yourself are not', () => {
  const c = cast(STORY), of = (name) => { const l = line(c, name); return Object.entries(l.at).flatMap(([n, at]) => at.map((a) => STORY[n - 1].slice(a, a + 5))); };
  equal(line(c, 'Reyes').count, 9, 'Reyes'); ok(of('Reyes').every((w) => w === 'Reyes' || w === 'Capta'), 'they are where they are said to be: ' + of('Reyes')); equal(Object.keys(line(c, 'The Marigold').at), ['01', '03', '04'], 'the ship'); equal(line(c, 'The Marigold').count, 4, 'with its slant');
});
await check('a word of every day that is a name too is counted only where it is the name', () => {
  const at = line(cast(STORY), 'Will').at['02'].map((a) => STORY[1].slice(a, a + 9)); equal(at, ['Will said', 'Will was ', 'Will who ', 'Will!” sa', 'Will said'].filter((w) => w !== 'Will!” sa'), 'not “Will he”, not “Will the”');
});
await check('a word of every day that ends a name belongs to it, and one that only follows it now and then does not', () => {
  const GLASS = ['The lamp stood on the table by the door, and the bread lay on a plate under the window near the stove. She went into the Glass Room. The room was cold. In the Glass Room nobody spoke, and Ruan left the Glass Room at noon. Ruan’s room was small. A glass stood there.', 'Then Ruan came back to the Glass Room. “Ruan Sailed” was the name of a song, and Ruan sang it. Ruan laughed.'], c = cast(GLASS);
  equal(names(c, 'places'), ['The Glass Room'], 'places'); equal(names(c, 'people'), ['Ruan'], 'people'); equal(line(c, 'The Glass Room').count, 4, 'counted');
  const said = (what) => cast(GLASS, what); equal(names(said({ not: ['The Glass'] }), 'places'), [], 'what you said was no name stays none');
  const cold = said({ places: [{ name: 'The Cold Room', also: ['The Glass'] }] }); equal([names(cold, 'places'), line(cold, 'The Cold Room').count], [['The Cold Room'], 4], 'and what you called it stays so'); equal(names(said({ not: ['The Glass'], places: [{ name: 'The Glass Room', also: [] }] }), 'places'), ['The Glass Room'], 'the whole name you gave it yourself stands');
});
await check('days, nations and any Frenchman are nobody', () => { const all = cast(STORY).lines.flatMap((l) => [l.name, ...l.also]).join(' '); ok(!/Tuesday|English|Frenchman|Where|Then|Nobody/.test(all), all); });
await check('where the text does not settle whether two are one, it is offered', () => {
  const t = 'Henry said so. Then Henry left, and Clerval said no. “My dear Clerval,” said Henry. It was Henry Clerval who came, and Henry Clerval who went. After that Clerval said it was Clerval.', c = cast([t, t, t]); equal(c.perhaps, [['Henry', 'Clerval']], 'offered'); equal([line(c, 'Henry').also, line(c, 'Clerval').also], [['Henry Clerval'], []], 'not joined');
  equal(cast([t, t, t], { apart: [['Clerval', 'Henry']] }).perhaps, [], 'and not again once you have said'); const one = cast([t, t, t], { people: [{ name: 'Clerval', also: ['Henry', 'Henry Clerval'] }] }); equal([names(one, 'people'), one.perhaps, line(one, 'Clerval').count], [['Clerval'], [], c.lines.reduce((n, l) => n + l.count, 0)], 'one line when you say they are one');
});
await check('a man and his wife are two', () => { const t = 'Mr. Hale said no. Mrs. Hale said yes. Mr. Hale went out, and Mrs. Hale went in. “Where is Mr. Hale?” said Mrs. Hale.', c = cast([t, t]); equal(names(c, 'people').sort(), ['Mr. Hale', 'Mrs. Hale'], 'two lines'); });
await check('what you say stands: other names, another kind, not a name, two and not one', () => {
  const said = { people: [{ name: 'Ines', also: ['the girl', 'her'] }], threads: [{ name: 'the lantern' }, { name: 'The Marigold' }], not: ['Porto Vale'], apart: [['Reyes', 'Captain Reyes']] }, c = cast([...STORY, 'The girl had two Lanterns. A girl did not.'], said);
  equal([names(c, 'places'), names(c, 'threads').sort()], [[], ['The Marigold', 'the lantern']], 'moved, and gone'); equal([line(c, 'Ines').also, line(c, 'Ines').said, Object.keys(line(c, 'Ines').at).at(-1)], [['the girl', 'her', 'Ines Duarte'], true, '05'], 'yours and what was found'); equal(Object.keys(line(c, 'the lantern').at).length, 5, 'the thread in every chapter'); equal([line(c, 'Captain Reyes').count, line(c, 'Reyes').count], [2, 7], 'apart');
});
await check('in a book that is no story, a writer who is quoted is nobody\'s place, a town is, and what is only said of a people is no name', () => {
  const t = `We read in Homer that the sea was dark, and Homer's word for it is wine. What is noble in Homer, as in Virgil, is seldom loud; in Virgil the shore is near, and Virgil's shepherds know it. The poets of our time have gone to Boston and to Ohio, and they came home from Ohio with the American habit. An American critic found the American scholar asleep in Ohio. The road goes through Boston into the hills, and the critics near Boston never read Homer's catalogue of ships. The mind that is at rest in Homer is at work in Virgil. Some have seen the Angel, and spoke to the Angel, and were afraid of the Angel. We sailed in the Beagle, and lay in the Beagle at night, and were cold in the Beagle. A book is a house with a door in the wall, and the reader is the guest who finds the lamp, the table, the bread and the bed, and who leaves in the morning by the same door with a light heart and a little of the dust of the place on the coat.`;
  const c = cast([t, t]); equal([names(c, 'people').sort(), names(c, 'places').sort()], [['Homer', 'The Angel', 'Virgil'], ['Boston', 'Ohio', 'The Beagle']], 'sorted');
  const d = cast([`One reads of grace in Racine, and Augustine confesses more than Racine allows. Later Augustine burns his books. We owe to Augustine a long silence; Racine keeps his. A Byzantine court would have liked it, and the Byzantine clerks wrote it down.`, `Whoever opens Augustine finds a door, and whoever opens Racine finds a room. An old Byzantine coin lay there.`]); equal(names(d, 'people').sort(), ['Augustine', 'Racine'], 'an ending makes nobody a people');
});
await check('a name in letters without capitals or spaces is counted when you say it', () => { const c = cast(['小林は駅にいた。小林は笑った。', 'ليلى هنا. قالت ليلى نعم. Room 101 and room 7.'], { people: [{ name: '小林' }, { name: 'ليلى' }], places: [{ name: 'Room 101' }] }); equal(c.lines.map((l) => [l.name, l.count]).sort(), [['Room 101', 1], ['ليلى', 2], ['小林', 2]].sort(), 'each'); });
await check('in German a noun is no name', () => {
  const t = 'Effi ging nach Berlin. Die Mutter sah aus dem Fenster in den Garten. Effi sagte: „Der Abend ist schön.“ Das Haus lag in der Sonne, und die Tür stand offen. Frau Kruse kam mit dem Huhn. In Berlin war der Regen. Aus Berlin kam ein Brief für Effi, sagte Frau Kruse, und dann sagte Effi nichts. Der Wagen fuhr nach Berlin.', c = cast([t, t]); equal([names(c, 'people').sort(), names(c, 'places')], [['Effi', 'Frau Kruse'], ['Berlin']], 'only names');
});
await check('a thread is offered, never put down', () => { const sea = 'He walked by the water for an hour and thought of nothing. ', c = cast([sea + 'In the shop there was a doubloon. The doubloon was heavy.', sea, sea + 'He kept the doubloon in his shoe, and the doubloon hurt.', sea, sea + 'Then the doubloon was gone. A doubloon is easily lost.']); equal([c.offered.map((o) => o.name), names(c, 'threads')], [['doubloon'], []], 'offered'); equal(cast([sea + 'the doubloon', sea, 'the doubloon the doubloon', sea, 'the doubloon a doubloon'], { not: ['doubloon'] }).offered, [], 'not when you have said no'); });
await check('common words and plain verbs are never offered as threads', () => {
  const pad = 'A cold wind moved across the harbour while a lantern hung by the wooden post. ';
  const verbHeavy = [
    pad + 'The man came down the quay. The boat came in. The rain came at dusk. The wind rose and the bell rang. The dog barked and the rope snapped. On the shelf lay a compass. The compass was brass.',
    pad + 'Nothing moved on the quay.',
    pad + 'The boy came back before noon. The tide came fast. The fog came over the pier. The storm fell and the door creaked. His sister waited while he kept the compass in his coat, and the compass was cold.',
    pad + 'The town slept under grey clouds.',
    pad + 'The ship came home at last. The letter came too late. The winter came early. The snow fell and the lamp flickered. Then the compass was gone. A compass is easily lost.',
  ];
  const offered = cast(verbHeavy).offered.map((o) => o.name);
  for (const bad of ['came', 'rose', 'rang', 'fell', 'barked', 'snapped', 'creaked', 'waited', 'flickered', 'man', 'boat', 'rain', 'wind', 'ship', 'winter', 'time', 'way']) {
    ok(!offered.includes(bad), `plain verb or common word offered as thread: ${bad} (${offered.join(', ')})`);
  }
  ok(offered.includes('compass'), `concrete motif should still be offered: ${offered.join(', ')}`);
});
await check('nothing at all, and no text, are no trouble', () => { equal(castOf([]), { lines: [], perhaps: [], offered: [] }, 'none'); equal(cast(['', '   ', '123 -- ***']).lines, [], 'empty'); });

// ---- kept, and asked for ----
async function open(texts) {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS); await ensureArchiveLayout(dir); fs.mkdirSync(at, { recursive: true }); const chapters = texts.map((text, i) => { const file = `0${i + 1}-c${i + 1}.md`; fs.writeFileSync(path.join(at, file), text); return { id: `${MS}/0${i + 1}`, n: i + 1, title: 'C' + (i + 1), file }; });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Road', kind: 'novel', chapters })); const srv = await startServer({ archiveDir: dir, port: 0 }), { port } = srv.server?.address?.() || srv.address?.() || srv; servers.push(srv);
  const headers = { 'content-type': 'application/json', ...(srv.token ? { authorization: 'Bearer ' + srv.token } : {}) }, url = `http://127.0.0.1:${port}/api/manuscripts/${MS}/people`, answer = async (r) => ({ status: r.status, ...(await r.json()) });
  return { dir, at, url, headers, file: path.join(at, 'people.json'), cache: path.join(dir, '.alexandria', 'people', MS + '.json'), words: () => texts.map((_, i) => fs.readFileSync(path.join(at, `0${i + 1}-c${i + 1}.md`), 'utf8')), get: async (q = '') => answer(await fetch(url + q, { headers })), put: async (body) => answer(await fetch(url, { method: 'PUT', headers, body: JSON.stringify(body) })) };
}
const a = await open(STORY);
await check('it answers at once with what is kept, counts when asked, and writes nothing beside the chapters by itself', async () => {
  const first = await a.get(); equal([first.status, first.fresh, first.lines, first.rev], [200, false, [], ''], 'nothing kept yet'); equal(first.chapters.map((c) => [c.n, c.title, c.size]), STORY.map((t, i) => ['0' + (i + 1), 'C' + (i + 1), t.length]), 'the chapters are there already');
  const now = await a.get('?now=1'); equal([now.fresh, now.lines.length], [true, 6], 'counted'); const again = await a.get(); equal([again.fresh, again.lines], [true, now.lines], 'kept'); equal([fs.existsSync(a.file), a.words()], [false, STORY], 'no file of yours, no word changed');
});
await check('when the words change the old count is shown until there is a new one', async () => {
  fs.writeFileSync(path.join(a.at, '04-c4.md'), STORY[3] + ' “Reyes!” cried Ines.'); try { const old = await a.get(); equal([old.fresh, old.lines.find((l) => l.name === 'Reyes').count], [false, 9], 'before'); const now = await a.get('?now=1'); equal([now.fresh, now.lines.find((l) => l.name === 'Reyes').count], [true, 10], 'after'); } finally { fs.writeFileSync(path.join(a.at, '04-c4.md'), STORY[3]); }
  const kept = JSON.parse(fs.readFileSync(a.cache, 'utf8')), { said, chapters } = await a.get(), key = (how) => hashBytes(Buffer.from(JSON.stringify([how, said, chapters.map((c, i) => [c.n, hashBytes(fs.readFileSync(path.join(a.at, `0${i + 1}-c${i + 1}.md`)))])]))), code = hashBytes(Buffer.concat(['cast', 'names', 'threads'].map((f) => fs.readFileSync(new URL(`../server/people/${f}.mjs`, import.meta.url))))); await a.get('?now=1'); equal(JSON.parse(fs.readFileSync(a.cache, 'utf8')).key, key(code), 'kept under what found it');
  fs.writeFileSync(a.cache, JSON.stringify({ ...kept, key: key(1) })); equal((await a.get()).fresh, false, 'what an earlier version found is counted anew'); fs.writeFileSync(a.cache, '{ broken'); equal([(await a.get()).fresh, (await a.get('?now=1')).lines.length], [false, 6], 'a broken cache is nothing lost'); fs.rmSync(path.dirname(a.cache), { recursive: true }); equal((await a.get('?now=1')).fresh, true, 'nor one deleted');
});
await check('what you say is one plain file beside the chapters, and one step back is as it was', async () => {
  const said = { people: [{ name: 'Reyes', also: ['the captain'] }], places: [], threads: [{ name: 'the lantern', also: [] }], not: [], apart: [] }, put = await a.put({ rev: '', said }); equal([put.status, put.said], [200, said], 'kept'); equal(JSON.parse(fs.readFileSync(a.file, 'utf8')), said, 'readable'); equal((await a.get()).fresh, false, 'to be counted again');
  const c = await a.get('?now=1'); equal([c.lines.find((l) => l.name === 'Reyes').count, c.lines.find((l) => l.kind === 'threads').name, c.rev], [10, 'the lantern', put.rev], 'counted with it'); equal((await a.put({ rev: '', said })).status, 409, 'not over what somebody else said');
  const back = await a.put({ rev: put.rev, said: {} }); equal([back.status, (await a.get('?now=1')).lines.find((l) => l.name === 'Reyes').count], [200, 9], 'back'); equal(a.words(), STORY, 'the chapters are yours');
});
await check('a file you wrote by hand is read, what else is in it stays, and a broken one goes to the trash and is not written over', async () => {
  fs.writeFileSync(a.file, JSON.stringify({ people: ['Ines', { name: 'Reyes', also: 'x' }, { name: 7 }], note: 'mine' })); const c = await a.get(); equal(c.said.people, [{ name: 'Ines', also: [] }, { name: 'Reyes', also: ['x'] }], 'read'); const put = await a.put({ rev: c.rev, said: { ...c.said, not: ['Will'] } }); equal([put.status, JSON.parse(fs.readFileSync(a.file, 'utf8')).note], [200, 'mine'], 'yours stays');
  fs.writeFileSync(a.file, '{ "people": [ {'); const b = await a.get('?now=1'); equal([c.unread, b.status, b.said.people, b.lines.length, b.unread], ['part', 200, [], 6, true], 'still opens, and says that it could not be read'); equal((await a.put({ rev: b.rev, said: { not: ['Will'] } })).status, 200, 'and can be said again'); const trash = fs.readdirSync(path.join(a.dir, '.trash'), { recursive: true }).map(String); ok(trash.some((f) => /people/.test(f)), 'in the trash: ' + trash.join(', '));
});
await check('what a hand has put into the file is never lost by saying something else: it stays, or the file as it was is in the trash', async () => {
  const read = () => { const { people, places, threads, not, apart, ...more } = JSON.parse(fs.readFileSync(a.file, 'utf8')); return { people, places, threads, not, apart, ...more }; }, LONG = 'x'.repeat(121), trash = () => { try { return fs.readdirSync(path.join(a.dir, '.trash')).length; } catch { return 0; } }, put = async (file, change = (s) => ({ ...s, not: [...s.not, 'Porto Vale'] })) => { fs.writeFileSync(a.file, JSON.stringify(file)); const c = await a.get(), was = trash(); equal((await a.put({ rev: c.rev, said: change(c.said) })).status, 200, 'kept'); return [read(), trash() - was]; };
  for (const [file, want] of [
    [{ people: [{ name: 'Ines', also: ['the girl'], note: 'dies in ch. 9' }] }, { people: [{ name: 'Ines', also: ['the girl'], note: 'dies in ch. 9' }], places: [], threads: [], not: ['Porto Vale'], apart: [] }],
    [{ people: [{ name: 'Ines', also: 'the girl' }], not: 'Will' }, { people: [{ name: 'Ines', also: ['the girl'] }], places: [], threads: [], not: ['Will', 'Porto Vale'], apart: [] }],
    [{ people: { Ines: { also: ['the girl'] }, Reyes: ['the captain'] }, places: 'The Quay' }, { people: [{ name: 'Ines', also: ['the girl'] }, { name: 'Reyes', also: ['the captain'] }], places: [{ name: 'The Quay', also: [] }], threads: [], not: ['Porto Vale'], apart: [] }],
    [{ people: [{ nmae: 'Ines', also: ['girl'] }, { name: 'Reyes' }, { name: LONG, also: ['Old Tom'] }], apart: ['Ines', 'Will'] }, { people: [{ name: 'Reyes', also: [] }, { nmae: 'Ines', also: ['girl'] }, { name: LONG, also: ['Old Tom'] }], places: [], threads: [], not: ['Porto Vale'], apart: [['Ines', 'Will']] }],
    [{ people: { name: 'Ines', note: 'sister of the innkeeper' }, places: { nmae: 'The Quay', of: 'the port' } }, { people: [{ name: 'Ines', note: 'sister of the innkeeper', also: [] }], places: [{ nmae: 'The Quay', of: 'the port' }], threads: [], not: ['Porto Vale'], apart: [] }],
  ]) { const [now, more] = await put(file); equal(now, want, JSON.stringify(file).slice(0, 60)); equal(more, 0, 'nothing for the trash'); const c = await a.get(); equal((await a.put({ rev: c.rev, said: c.said })).status, 200, 'again'); equal(read(), want, 'and it stays'); }
  const noted = { people: [{ name: 'Ines', also: [], note: 'dies in ch. 9' }] }; let [now, more] = await put(noted, (s) => ({ ...s, people: [], places: s.people })); equal([now.places[0].note, more], ['dies in ch. 9', 0], 'it goes with the name'); [now, more] = await put(noted, (s) => ({ ...s, people: [] })); equal([now.people, more], [[], 1], 'the name is taken out: the file as it was is in the trash');
  const both = { people: [{ name: 'Ines', dies: 'ch. 9' }, { name: 'Will', dies: 'ch. 9' }], places: [{ name: 'Will', of: 'a hill' }] }; [now, more] = await put(both, (s) => ({ ...s, people: s.people.slice(0, 1), not: ['Will'] })); equal([now.people, now.places, more], [[{ name: 'Ines', dies: 'ch. 9', also: [] }], [{ name: 'Will', of: 'a hill', also: [] }], 1], 'the same note on another name is not this one'); [now, more] = await put(both, (s) => ({ ...s, people: s.people.toReversed() })); equal([now.people.map((l) => l.dies), now.places[0].of, more], [['ch. 9', 'ch. 9'], 'a hill', 0], 'each name keeps its own');
  [now, more] = await put({ people: 7, apart: { a: 'b' } }); equal([now.people, more], [[], 1], 'what cannot stay is in the trash'); [now, more] = await put({ people: [{ name: 'Ines' }] }, (s) => ({ ...s, people: [] })); equal(more, 0, 'only a name: that was yours to say');
  [now, more] = await put({ places: [{ name: 'The Quay', people: 'also' }] }, (s) => ({ ...s, places: [] })); equal([now.places, more], [[], 1], 'a note in the words of the form is a note too');
  const part = async (file) => { fs.writeFileSync(a.file, JSON.stringify(file)); const c = await a.get(); return [c.said.people.length, c.unread]; };
  equal(await part({ people: { Reyes: 'the captain' } }), [0, 'part'], 'one other name without brackets: nothing is guessed, and it says so'); equal(await part({ people: { Ines: ['the girl'], Reyes: 'the captain' } }), [0, 'part'], 'beside one that has them'); equal(await part({ people: [{ name: 'Ines', also: ['the girl', 7] }] }), [1, 'part'], 'another name that is none');
  for (const [k, v] of [['people', 7], ['people', { Ines: { name: 'the girl' } }], ['not', [{}]], ['not', { Will: 'a verb' }], ['not', 7], ['apart', [['Ines']]], ['apart', { Reyes: 'Captain Reyes' }], ['apart', true]]) equal((await part({ [k]: v }))[1], 'part', k); equal(await part({ people: { Ines: { note: 'dies' }, Reyes: ['the captain'] }, places: 'The Quay', not: 'Will', apart: ['Ines', 'Will'], note: 'mine' }), [2, undefined], 'notes of yours are no fault'); equal(await part({}), [0, undefined], 'nor is nothing'); fs.rmSync(a.file);
});
await check('what makes no sense is refused in words', async () => { const { rev } = await a.get(); for (const said of [null, [], { people: 'Ines' }, { people: [{ name: '' }] }, { people: [{ name: 'x'.repeat(200) }] }, { apart: [['a', 'a']] }, { not: [3] }]) { const r = await a.put({ rev, said }); equal([r.status, typeof r.error], [400, 'string'], JSON.stringify(said)); } equal((await fetch(a.url.replace(MS, 'ms-none'), { headers: a.headers })).status, 404, 'no such draft'); });
await check('a long book is counted while everything else is answered', async () => {
  const par = STORY.join('\n\n').replace(/<!--.*?-->|\[\^1\]:?/g, ''), b = await open(Array.from({ length: 9 }, () => Array(110).fill(par).join('\n\n'))); let counted = false; const long = b.get('?now=1').then((r) => { counted = true; return r; }), twice = b.get('?now=1'); await b.get(); const early = !counted; const [r, s] = await Promise.all([long, twice]);
  ok(early, 'answered while it was being counted'); equal([r.fresh, r.lines.find((l) => l.name === 'Mrs. Hale').count], [true, 5 * 990], 'all of it'); equal(s.lines, r.lines, 'the same for whoever else asked');
});

for (const s of servers) await (s.close?.() || s.stop?.()); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
