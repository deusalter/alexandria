// An archive in which something stands everywhere, for looking at the app: the ten public-domain books, with marks, a
// daybook, linked notes, two manuscripts, sources, questions, answers, discoveries and what the agents keep.
// The long texts are Thoreau's, the discoveries those of tests/fixtures; the rest was made up for this.
//   files(dir, app)               what is written as plain files, before the app opens the archive
//   sent(dir, { base, headers })  what goes in through the app's own ways
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience', DAY = 864e5;
const day = (ago) => { const d = new Date(Date.now() - ago * DAY); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const read = (dir, book, n) => { const at = path.join(dir, 'books', 'w-' + book, 'text'), id = `t-${book}-${n}`; for (const f of fs.readdirSync(at)) { const t = JSON.parse(fs.readFileSync(path.join(at, f), 'utf8')); if (t.id === id) return t; } return { id, blocks: [] }; };
// Where a book has these words: it may be cut into chapters another way from one import to the next.
const plain = (s) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
const whereIs = (dir, book, words) => { const at = path.join(dir, 'books', 'w-' + book, 'text'); for (const f of fs.readdirSync(at)) { const t = JSON.parse(fs.readFileSync(path.join(at, f), 'utf8')), block = t.blocks?.find((b) => b.text && plain(b.text).includes(plain(words))); if (block) return { textId: t.id, block }; } };
const prose = (dir, n, from, count) => read(dir, WALDEN, n).blocks.filter((b) => b.text?.length > 200).slice(from, from + count).map((b) => b.text).join('\n\n');

const MARKS = [
  [WALDEN, 'I went to the woods because I wished to live deliberately', 'Deliberately: he means slowly enough to choose.'],
  [WALDEN, 'Time is but the stream I go a-fishing in.', ''],
  [WALDEN, 'Our life is frittered away by detail.', 'And he counts every nail of the house two chapters earlier.'],
  [WALDEN, 'The mass of men lead lives of quiet desperation.', 'Quiet is the word that hurts.'],
  [WALDEN, 'A lake is the landscape’s most beautiful and expressive feature.', ''],
  ['moby-dick', 'whenever it is a damp, drizzly November in my soul', 'The weather is inside him before it is outside.'],
  ['moby-dick', 'meditation and water are wedded for ever', 'Set beside the pond.'],
  ['essays-by-ralph-waldo-emerson', 'A foolish consistency is the hobgoblin of little minds', 'Everybody leaves out “foolish”.'],
  ['phaedrus', 'this discovery of yours will create forgetfulness', 'Said in writing, which is the joke.'],
];
const THOUGHTS = ['Walked to the reservoir before breakfast. The ice has a grain, like wood, and it rings when a stone goes over it.', 'I keep mistaking tiredness for having nothing to say.', 'Read the pond chapter again, aloud this time. The sentences are longer than I remembered, and calmer.', 'What if the second part begins with the thaw, and the first part never says it was winter?', 'Rain all day. Two pages, one of them good.', 'A lake is a poor listener but it does not interrupt.', 'Asked why I write by hand first. Because the hand cannot delete.', 'The chapter wants to be shorter than I want it to be.'];
const CLAIMS = [
  ['claude', 'You slow down where a book describes water.', 0.9, 'understanding'], ['claude', 'You distrust a sentence that ends too well.', 0.72, 'understanding'], ['claude', 'You may be writing about your own winter.', 0.38, 'understanding'],
  ['codex', 'You read letters before treatises, and footnotes before either.', 0.8, 'understanding'], ['codex', 'You mark a passage twice when you mean to argue with it.', 0.55, 'understanding'],
  ['antigravity', 'You come back to Walden in December.', 0.85, 'understanding'], ['antigravity', 'Ponds and seas stand for different things in your notes.', 0.45, 'understanding'],
];

export async function files(dir, app) {
  const put = (file, text) => { const at = path.join(dir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof text === 'string' ? text : JSON.stringify(text, null, 2) + '\n'); };
  [0, 1, 2, 4, 5, 9, 12, 13, 20, 31, 33, 47, 60, 75, 90, 101, 130, 160, 200, 240, 300, 380, 420].forEach((ago, i) => put(`memory/yours/${day(ago)}-entry.md`, `---\nid: h-${day(ago)}\ndate: ${day(ago)}\ntitle: ${day(ago)}\nkind: journal\n---\n\n${Array.from({ length: 1 + i % 3 }, (_, k) => THOUGHTS[(i * 3 + k) % THOUGHTS.length]).join('\n\n')}\n`));
  await (await import(pathToFileURL(path.join(app, 'tests/helpers/notes-graph-fixture.mjs')))).seedNotesGraphFixture(dir);
  for (const d of JSON.parse(fs.readFileSync(path.join(app, 'tests/fixtures/discoveries-starter.json'), 'utf8'))) put(`discoveries/${d.id}.json`, d);

  // A long draft in parts, and an essay that cites.
  const draft = (id, title, kind, parts, chapters) => {
    const all = chapters.map(([name, part, text], i) => ({ id: `${id}/${String(i + 1).padStart(2, '0')}`, n: i + 1, title: name, ...(part && { part }), file: `${String(i + 1).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`, text }));
    all.forEach((c) => put(`manuscripts/${id}/${c.file}`, c.text + '\n')); put(`manuscripts/${id}/manuscript.json`, { id, title, kind, parts, chapters: all.map(({ text, ...c }) => c) }); return all;
  };
  const pond = draft('ms-the-pond-in-winter', 'The Pond in Winter', 'novel', [{ n: 1, title: 'Ice' }, { n: 2, title: 'Thaw' }], [['The Sounding', 1, prose(dir, 17, 0, 6)], ['Former Inhabitants', 1, prose(dir, 15, 0, 7)], ['Winter Animals', 1, prose(dir, 16, 0, 6)], ['The Village', 2, prose(dir, 9, 0, 4)], ['Spring', 2, prose(dir, 18, 0, 8)], ['What Was Left', 2, prose(dir, 19, 0, 5)]]);
  draft('ms-the-cost-of-a-thing', 'The Cost of a Thing', 'essay', [], [['The Cost of a Thing', 0, 'Thoreau keeps accounts the way other people keep a diary [@thoreau-1854, 31]. The nails are there, and the lime, and the two casements with glass.\n\n## What is counted\n\n> The cost of a thing is the amount of what I will call life which is required to be exchanged for it.\n\nPlato’s king makes the same complaint of writing: that it *gives* less than it takes [@plato-phaedrus, 275a].\n\n- a house, twenty-eight dollars\n- a summer, not entered\n'], ['Accounts', 0, prose(dir, 2, 30, 4)]]);
  const first = pond[0].text, from = first.indexOf(' ', 220) + 1, words = first.slice(from, first.indexOf(' ', from + 40));
  if (words) put('manuscripts/ms-the-pond-in-winter/suggestions.json', [{ id: 's-0001', agent: 'claude', date: new Date().toISOString(), asked: 'where is it too long?', chapter: 1, kind: 'wordy', why: 'The sentence says it twice.', state: 'open', words, before: first.slice(Math.max(0, from - 40), from), after: first.slice(from + words.length, from + words.length + 40), instead: words.split(' ').slice(0, 4).join(' ') }]);
  let before = 9000; const lines = [];
  for (let ago = 60; ago >= 0; ago--) { const written = [612, 0, 340, 905, 120, 0, 0, 480, 733][ago % 9]; if (!written) continue; const at = `${day(ago)}T0${7 + ago % 3}:12:00.000Z`; lines.push(JSON.stringify({ id: `${day(ago)}-3f9c01ab`, day: day(ago), written, out: written >> 2, came: {}, elsewhere: 0, ...(lines.length ? {} : { before }), from: at, at: at.replace(':12:', ':58:') })); before += written; }
  for (const year of new Set(lines.map((l) => JSON.parse(l).day.slice(0, 4)))) put(`manuscripts/ms-the-pond-in-winter/days/${year}.jsonl`, lines.filter((l) => JSON.parse(l).day.startsWith(year)).join('\n') + '\n');

  const source = (id, type, title, family, given, year, more) => put(`scholar/sources/${id}.json`, { id, type, title, author: [{ family, given }], issued: { 'date-parts': [[year]] }, ...more });
  source('thoreau-1854', 'book', 'Walden; or, Life in the Woods', 'Thoreau', 'Henry David', 1854, { publisher: 'Ticknor and Fields', 'publisher-place': 'Boston', workId: 'w-' + WALDEN });
  source('plato-phaedrus', 'book', 'Phaedrus', 'Plato', '', -370, { translator: [{ family: 'Jowett', given: 'Benjamin' }], workId: 'w-phaedrus' });
  source('emerson-1841', 'book', 'Essays: First Series', 'Emerson', 'Ralph Waldo', 1841, { publisher: 'James Munroe and Company', 'publisher-place': 'Boston' });
  source('browne-1658', 'book', 'Hydriotaphia, Urn Burial', 'Browne', 'Thomas', 1658, { 'publisher-place': 'London' });

  const [, quote] = MARKS[0], here = whereIs(dir, WALDEN, quote), date = new Date(Date.now() - 2 * DAY).toISOString();
  if (here) put('summons/s-1.json', { id: 's-1', agent: 'claude', date, prompt: 'Does he mean slowly, or on purpose?', anchor: { textId: here.textId, block: here.block.id, quote }, response: ['Both, and the word carries the second inside the first. To deliberate is to weigh; he goes where there is little enough to weigh each thing.'],
    turns: [{ id: 't1', by: 'you', text: 'Does he mean slowly, or on purpose?', date, status: 'done' }, { id: 't2', by: 'claude', text: 'Both, and the word carries the second inside the first. To deliberate is to weigh; he goes where there is little enough to weigh each thing.', date, status: 'done' }] });
}

export async function sent(dir, { base, headers }) {
  const missing = [], send = async (url, body, method = 'POST') => { const r = await fetch(base + url, { method, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) { missing.push(`${url}: ${r.status} ${(await r.text()).slice(0, 120)}`); return {}; } return r.json(); };
  const passages = [];
  for (const [book, words, note] of MARKS) {
    const here = whereIs(dir, book, words); if (!here) { missing.push(`not in ${book}: ${words}`); continue; }
    const { textId, block } = here, start = plain(block.text).indexOf(plain(words)), quote = block.text.slice(start, start + words.length);
    await send('/api/annotations', { textId, block: block.id, start, end: start + quote.length, quote, kind: note ? 'note' : 'mark', ...(note && { note }) });
    passages.push({ ref: block.id, quote, workId: 'w-' + book, textId, blockId: block.id, start, end: start + quote.length });
  }
  for (const [i, [agent, claim, sure, kind]] of CLAIMS.entries()) await send('/api/agent-memory', { agent, claim, sure, kind, evidence: [0, 1, 2].slice(0, 1 + i % 3).map((k) => passages[(i + k * 2) % passages.length]).filter(Boolean).map(({ ref, quote }, k) => ({ ref, quote, for: k !== 2 })) });
  const { project } = await send('/api/scholar/projects', { title: 'The Cost of a Thing', manuscriptId: 'ms-the-cost-of-a-thing' });
  if (project) {
    const note = async (body) => (await send(`/api/scholar/projects/${project.id}/notes`, body)).note;
    const question = await note({ kind: 'question', title: 'What does he leave out of the accounts?' }), claim = await note({ kind: 'claim', title: 'The summer is the largest cost, and the only one he does not enter.', ...(question && { parentId: question.id }) });
    await note({ kind: 'question', title: 'Is writing one of the costs?' });
    for (const [i, relation] of [[3, 'supports'], [2, 'contradicts']]) if (claim && passages[i]) await note({ kind: 'evidence', title: passages[i].quote.slice(0, 60), parentId: claim.id, links: [{ ...passages[i], relation }] });
  }
  return missing;
}
