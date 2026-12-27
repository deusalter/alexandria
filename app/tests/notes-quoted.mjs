// The quotations of a note, each with the place in your books it is from. The books and the notes are invented.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { quotationsOf } from '../server/notes/quoted.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${err?.stack || err}`);
  }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-quoted-'));
const put = (file, data) => {
  const at = path.join(dir, file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, typeof data === 'string' ? data : JSON.stringify(data));
};
const book = (id, title, author, chapters) => {
  put(`books/w-${id}/meta.json`, { id: `w-${id}`, title, short: title, author, year: 1901, language: 'en', acquired: '2026-01-01' });
  chapters.forEach(([name, ...paras], i) => put(`books/w-${id}/text/${String(i + 1).padStart(3, '0')}.json`, { id: `t-${id}-${i + 1}`, title: name, n: i + 1, blocks: paras.map((text, k) => ({ id: `t-${id}-${i + 1}:${k + 1}`, n: k + 1, kind: 'p', type: 'para', text })), footnotes: [] }));
};
book('harbour', 'The Harbour', 'Ada Tester', [
  ['Morning', 'Nobody saw it. “The tide does not wait,” he said; it goes out over the bar while the clerks are still asleep. Then the bell rang.', 'A boat that is never painted, sinks—slowly, and with great dignity.', 'The café on the quay was closed all winter long.'],
  ['Evening', 'The lamps were lit one after the other along the wall', 'and nobody counted them but the boy who carried the ladder.'],
  ['Night', '“We shall say that you slept, and nobody will ask for more.”', '"The oil was counted twice, and written down only once"', '„Das Licht blieb aus, und niemand hat danach gefragt“', 'Then he said: “Leave the small key where it was before”', '"Come down at once!" Nobody on the stairs had heard her say it'],
]);
book('sayings', 'Sayings', 'Bo Mender', [['All of them', 'A boat that is never painted, sinks slowly, and with great dignity.', 'What is mended twice is loved.', 'Далёкий свет зелёного фонаря дрожал на тёмной воде до самого рассвета.', 'Ο λόγος της θάλασσας είναι βαθύς και παλαιός όσο και ο κόσμος όλος.']]);
const notes = {
  'plain.md': '---\nquote: "a boat that is never painted sinks slowly"\n---\nFrom the harbour:\n\n> it goes out over the bar while the clerks are still asleep\n\nYes.\n',
  'marks.md': '> "It goes *out* over\n> the [[Bar|bar]], while the clerks are still asleep." ^one\n> — Ada Tester, The Harbour\n\n> [!quote] Of boats\n> A boat that is never painted sinks slowly and with great dignity\n',
  'line.md': 'He says that “the cafe on the quay was closed all winter long”, and I believe it.\n',
  'gap.md': '> The tide does not wait … it goes out over the bar while the clerks are still asleep.\n',
  'gap-said.md': '> The tide does not wait … it goes out over the bar while the clerks are still asleep\n> — Ada Tester, The Harbour\n',
  'after.md': 'They cried "Wait!" and went on, as people do, to write "it goes out over the bar while the clerks are still asleep" on the wall.\n',
  'far.md': '> Далекий свет зеленого фонаря дрожал на темной воде до самого рассвета.\n\n> Ο λόγος της θάλασσας είναι βαθύς και παλαιός όσο και ο κόσμος όλος.\n',
  'over.md': '> The lamps were lit one after the other along the wall and nobody counted them but the boy\n',
  'sayings.md': 'From Mender:\n\n> A boat that is never painted, sinks slowly, and with great dignity.\n',
  'speech.md': '> “We shall say that you slept, and nobody will ask for more.”\n\n> The oil was counted twice, and written down only once\n\n> Das Licht blieb aus, und niemand hat danach gefragt\n\n> Leave the small key where it was before\n\n> Nobody on the stairs had heard her say it\n',
  'none.md': '> What nobody has ever written in a book of this small library.\n\n> it goes out\n\n```\n> it goes out over the bar while the clerks are still asleep\n```\n\nit goes out over the bar while the clerks are still asleep\n',
};
for (const [name, text] of Object.entries(notes)) put('memory/notes/' + name, text);

const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
const of = async (name) => {
  const res = await fetch(`http://127.0.0.1:${srv.port}/api/notes/passages?path=${encodeURIComponent(name)}`, { headers: { 'X-Alexandria-Token': srv.token || '' } });
  assert.equal(res.status, 200);
  return (await res.json()).passages;
};
const textOf = (id) => JSON.parse(fs.readFileSync(path.join(dir, 'books', 'w-' + id.split('-')[1], 'text', id.split(':')[0].split('-')[2].padStart(3, '0') + '.json'), 'utf8')).blocks.find((b) => b.id === id).text;
const taken = (p) => textOf(p.block).slice(p.start, p.to ? undefined : p.stop);

try {
  await check('a quotation has its book, its chapter and its place to the letter, and what follows it there', async () => {
    const [p, ...more] = await of('plain.md');
    assert.equal(more.length, 0, 'the properties of a note are no quotation');
    assert.deepEqual([p.title, p.author, p.chapter, p.block], ['The Harbour', 'Ada Tester', 'Morning', 't-harbour-1:1']);
    assert.equal(taken(p), 'it goes out over the bar while the clerks are still asleep');
    assert.equal(p.after, 'Then the bell rang.');
    assert.equal(notes['plain.md'].slice(p.at, p.end), 'it goes out over the bar while the clerks are still asleep');
  });
  await check('of a whole speech nothing is left over to stand beside it: a quotation mark alone is no words', async () => {
    assert.deepEqual((await of('speech.md')).map((p) => [p.block, p.before, p.after]), [['t-harbour-3:1', '', ''], ['t-harbour-3:2', '', ''], ['t-harbour-3:3', '', ''], ['t-harbour-3:4', 'Then he said:', ''], ['t-harbour-3:5', '"Come down at once!"', '']]);
  });
  await check('signs, links, accents, other marks and who said it do not stand in the way', async () => {
    const [a, b] = await of('marks.md');
    assert.equal(taken(a), 'it goes out over the bar while the clerks are still asleep');
    assert.equal(taken(b), 'A boat that is never painted, sinks—slowly, and with great dignity', 'the note names Tester');
    assert.equal(taken((await of('line.md'))[0]), 'The café on the quay was closed all winter long');
  });
  await check('one with a gap is found by its longest piece, and one over two paragraphs from the first to the last', async () => {
    assert.equal(taken((await of('gap.md'))[0]), 'it goes out over the bar while the clerks are still asleep');
    assert.equal(taken((await of('gap-said.md'))[0]), 'it goes out over the bar while the clerks are still asleep');
    const [p] = await of('over.md');
    assert.deepEqual([p.block, p.start, p.to], ['t-harbour-2:1', 0, 't-harbour-2:2']);
    assert.equal(textOf(p.to).slice(0, p.stop), 'and nobody counted them but the boy');
    assert.equal(p.after, 'who carried the ladder.');
  });
  await check('a short word in quotation marks before it does not hide one, and other letters are found as well', async () => {
    assert.equal(taken((await of('after.md'))[0]), 'it goes out over the bar while the clerks are still asleep');
    assert.deepEqual((await of('far.md')).map((p) => [p.title, p.apart]), [['Sayings', true], ['Sayings', true]]);
  });
  await check('of two books that have it, the one the note speaks of', async () => assert.equal((await of('sayings.md'))[0].title, 'Sayings'));
  await check('what is in no book, a few words, code, and words that are not quoted have none; nor has a note that is not there', async () => {
    assert.deepEqual([await of('none.md'), await of('gone.md'), await of('../../books/w-harbour/meta.json').catch(() => [])], [[], [], []]);
  });
  await check('the other way round: which notes quote a chapter, and where; a note written since is known at once', async () => {
    const quoting = async (textId) => { const res = await fetch(`http://127.0.0.1:${srv.port}/api/notes/quoting?textId=${encodeURIComponent(textId)}`, { headers: { 'X-Alexandria-Token': srv.token || '' } }); assert.equal(res.status, 200); return (await res.json()).quotations; };
    const morning = await quoting('t-harbour-1');
    assert.deepEqual(morning.map((q) => [q.block, q.notes.map((n) => n.path)]), [['t-harbour-1:1', ['after.md', 'gap-said.md', 'gap.md', 'marks.md', 'plain.md']], ['t-harbour-1:2', ['marks.md', 'sayings.md']], ['t-harbour-1:3', ['line.md']]]);
    const [{ start, stop }] = morning;
    assert.equal('Nobody saw it. “The tide does not wait,” he said; it goes out over the bar while the clerks are still asleep. Then the bell rang.'.slice(start, stop), 'it goes out over the bar while the clerks are still asleep');
    assert.deepEqual((await quoting('t-harbour-2')).map((q) => [q.block, q.to, q.notes.map((n) => n.title)]), [['t-harbour-2:1', 't-harbour-2:2', ['over']]]);
    assert.deepEqual(await quoting('t-nowhere-1'), []);
    // Two that begin at the same word: as far as the longer one goes, whichever note comes first.
    await fetch(`http://127.0.0.1:${srv.port}/api/notes/file`, { method: 'POST', headers: { 'X-Alexandria-Token': srv.token || '', 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'a-short.md', content: '> it goes out over the bar while the clerks\n' }) });
    const [both] = await quoting('t-harbour-1');
    assert.deepEqual([both.stop, both.notes[0].path], [stop, 'a-short.md']);
    const headers = { 'X-Alexandria-Token': srv.token || '', 'Content-Type': 'application/json' }, res = await fetch(`http://127.0.0.1:${srv.port}/api/notes/file`, { method: 'POST', headers, body: JSON.stringify({ path: 'new.md', content: '> What is mended twice is loved\n' }) });
    assert.equal(res.ok, true);
    assert.deepEqual((await quoting('t-sayings-1')).map((q) => q.notes.map((n) => n.path)), [['marks.md', 'sayings.md'], ['new.md'], ['far.md'], ['far.md']]);
  });
  await check('no note is changed by it', () => { for (const [name, text] of Object.entries(notes)) assert.equal(fs.readFileSync(path.join(dir, 'memory/notes', name), 'utf8'), text); });
  await check('a long note is read quickly', () => {
    const t = performance.now();
    quotationsOf(('> ' + 'word (— “'.repeat(40) + '\n\n' + '"'.repeat(200) + '\n\n').repeat(400));
    quotationsOf('> ' + 'a - '.repeat(20000));
    assert.ok(performance.now() - t < 1500, Math.round(performance.now() - t) + ' ms');
  });
} finally {
  await srv.close?.();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
