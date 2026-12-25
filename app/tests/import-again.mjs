// A book read in again over one you have marked, from its own file or from a newer one: what says the same keeps its number,
// and every mark stays at its words.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importBuffer } from '../server/import/index.mjs';
import { restoreWork, trashWork } from '../server/import/works.mjs';
import { namesKept } from '../server/import/keep-numbers.mjs';
import { marksBack, placeMarks, placeMarksIn } from '../server/import/place-marks.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} — ${e.stack || e}`); }
}

/** chapters: [title, [paragraph, …]]; a paragraph with [[words]] in it has them as a printed note, and one that begins with # is a heading. */
function epub(chapters, title = 'The Harbour Year') {
  const zip = new AdmZip(), add = (name, s) => zip.addFile(name, Buffer.from(s, 'utf8'));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  chapters.forEach(([name, paragraphs], i) => {
    const notes = [], body = paragraphs.map((p) => p.startsWith('# ') ? `<h2>${p.slice(2)}</h2>` : `<p>${p.replace(/\[\[(.+?)\]\]/g, (_, said) => { notes.push(said); return `<a epub:type="noteref" href="#n${notes.length}">${notes.length}</a>`; })}</p>`).join('\n');
    add(`OEBPS/c${i + 1}.xhtml`, `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${name}</title></head><body><h1>${name}</h1>\n${body}\n${notes.map((n, k) => `<aside epub:type="footnote" id="n${k + 1}"><p>${n}</p></aside>`).join('\n')}</body></html>`);
  });
  add('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${chapters.map(([name], i) => `<li><a href="c${i + 1}.xhtml">${name}</a></li>`).join('')}</ol></nav></body></html>`);
  add('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:test:harbour</dc:identifier><dc:title>${title}</dc:title><dc:creator>Ines Marlow</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${chapters.map((_, i) => `<item id="c${i + 1}" href="c${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine></package>`);
  return zip.toBuffer();
}

const ARRIVAL = ['Arrival', ['The ferry came in at dusk and nobody was there to take the rope.', 'She counted eleven lamps along the quay before the first of them went out.[[The lamps were lit with whale oil until the spring of that year.]]', 'In the morning the whole town smelled of tar and of bread.']];
const TIDES = ['Tides', ['A tide table is the only calendar the harbour believes in.', 'The old pilot kept his in a tobacco tin, folded in four.', 'When the paper wore through at the creases he drew it out again by hand, and got it rihgt.', 'Nobody else could read it, and nobody else had ever run aground less.[[He ran aground twice.]]']];
const WINTER = ['Winter', ['Ice came on the sixth of January, thin as a window.', 'By the end of the week a man could walk to the lighthouse and be scolded there.']];
const FIRST = [ARRIVAL, TIDES, WINTER];
const NOTE = ['How this edition came to be', ['The first printing left out nine letters, which were found in a drawer in 1911.', 'They are given here at the end, in the order in which they were sent.']];

const base = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-again-'));
let n = 0; const archive = () => fs.mkdir(path.join(base, String(++n)), { recursive: true }).then(() => path.join(base, String(n)));
const bring = async (dir, bytes, options = {}) => (await importBuffer(dir, bytes, 'harbour.epub', options)).work;
const chapters = async (dir, id) => { const T = path.join(dir, 'books', id, 'text'); return Promise.all((await fs.readdir(T)).sort().map(async (f) => JSON.parse(await fs.readFile(path.join(T, f), 'utf8')))); };
const details = async (dir, id) => JSON.parse(await fs.readFile(path.join(dir, 'books', id, 'meta.json'), 'utf8'));
const by = (list, title) => list.find((t) => t.title === title), said = (list) => new Map(list.flatMap((t) => t.blocks.map((b) => [b.id, b.text])));
const marksFile = (dir, id) => path.join(dir, 'notes', id + '.jsonl');
/** Marks these words, each where they stand, as the Reader writes it. */
async function mark(dir, id, quotes) {
  const all = await chapters(dir, id), lines = quotes.map((quote, i) => { for (const t of all) for (const b of t.blocks) if (b.text.includes(quote)) return JSON.stringify({ id: `a-00${i + 1}`, workId: id, textId: t.id, target: b.id, targetType: 'block', start: b.text.indexOf(quote), end: b.text.indexOf(quote) + quote.length, quote, kind: 'note', note: 'mine: “as it is”', date: '2026-12-20' }); throw new Error('not in the book: ' + quote); });
  await fs.mkdir(path.join(dir, 'notes'), { recursive: true }); await fs.writeFile(marksFile(dir, id), lines.join('\n') + '\n'); return lines;
}
const marks = async (dir, id) => (await fs.readFile(marksFile(dir, id), 'utf8')).trim().split('\n').map((l) => JSON.parse(l)), marksOf = async (dir, id) => (await fs.readFile(marksFile(dir, id), 'utf8')).trim().split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });

await check('a newer file with a chapter more in front, a paragraph more and a misprint less: every chapter and paragraph keeps its number', async () => {
  const dir = await archive(), work = await bring(dir, epub(FIRST)), was = await chapters(dir, work.id), written = await mark(dir, work.id, ['eleven lamps', 'folded in four', 'thin as a window']);
  const tides = ['Tides', [TIDES[1][0], 'It hangs in the chandler’s window from the first of December.', TIDES[1][1], TIDES[1][2].replace('rihgt', 'right'), TIDES[1][3]]];
  const again = await bring(dir, epub([NOTE, ARRIVAL, tides, WINTER]), { replaceWorkId: work.id }); assert.equal(again.id, work.id);
  const now = await chapters(dir, work.id), text = said(now); assert.equal(now.length, 4);
  for (const title of ['Arrival', 'Tides', 'Winter']) assert.equal(by(now, title).id, by(was, title).id, title);
  for (const [id, words] of said(was)) assert.equal(text.get(id), words.replace('rihgt', 'right'), id);
  const old = new Set(was.flatMap((t) => [t.id, ...t.blocks.map((b) => b.id)])), note = by(now, NOTE[0]), more = by(now, 'Tides').blocks.find((b) => b.text.startsWith('It hangs'));
  for (const id of [note.id, ...note.blocks.map((b) => b.id), more.id]) assert.ok(!old.has(id), id + ' was the name of something else');
  assert.ok(more.id.startsWith(by(now, 'Tides').id + ':')); assert.equal(new Set(now.flatMap((t) => t.blocks.map((b) => b.id))).size, now.flatMap((t) => t.blocks).length, 'each has its own');
  assert.equal(await fs.readFile(marksFile(dir, work.id), 'utf8'), written.join('\n') + '\n', 'your marks are not touched');
});

await check('the contents, the beginning and the printed notes go by the same names', async () => {
  const dir = await archive(), work = await bring(dir, epub(FIRST)), was = await chapters(dir, work.id); await bring(dir, epub([NOTE, ...FIRST]), { replaceWorkId: work.id });
  const now = await chapters(dir, work.id), meta = await details(dir, work.id), title = new Map(now.map((t) => [t.id, t.title]));
  assert.deepEqual(meta.toc.map((x) => title.get(x.textId)), [NOTE[0], 'Arrival', 'Tides', 'Winter']); assert.ok(title.has(meta.startTextId)); if (meta.textIds) assert.deepEqual(meta.textIds, now.map((t) => t.id));
  for (const name of ['Arrival', 'Tides']) { const a = by(was, name), z = by(now, name); assert.deepEqual(z.footnotes, a.footnotes, name); assert.ok(z.footnotes.length === 1 && z.blocks.some((b) => (b.refs || []).some((r) => r.id === z.footnotes[0].id)), 'its note is called'); }
});

const PILOT = ['The pilot', [TIDES[1][2], TIDES[1][3]]], CHANGED = [ARRIVAL, ['Tides', [TIDES[1][0], TIDES[1][1]]], PILOT, ['Winter', ['Ice came on the sixth of January, thin as paper.', 'Then it was gone.']],
  ['Twice', ['By the end of the week a man could walk to the lighthouse and be scolded there, or be scolded there on his return.', 'It was thin as a window, they said, and it was not.', 'Again: thin as a window.']]];
const QUOTES = ['the only calendar', 'Nobody else could read it', 'be scolded there', 'thin as a window', 'sixth of January'], bare = ({ textId, target, start, end, was, waits, ...rest }) => rest;
await check('a mark goes to its words when its paragraph has them no more; where they stand twice, or nowhere, it waits; one Step back returns it', async () => {
  const dir = await archive(), work = await bring(dir, epub(FIRST)); await mark(dir, work.id, [...QUOTES, 'a man could walk']);
  const file = marksFile(dir, work.id), torn = '{"id":"a-0', first = await marks(dir, work.id); await fs.appendFile(file, torn + '\n');
  const again = await importBuffer(dir, epub([...CHANGED.slice(0, 4), ['Twice', CHANGED[4][1].map((p) => p.replace('a man could walk', 'one could walk'))]]), 'harbour.epub', { replaceWorkId: work.id }); assert.deepEqual(again.marks, { moved: 1, waiting: 3 });
  const lines = (await fs.readFile(file, 'utf8')).trim().split('\n'); assert.equal(lines.pop(), torn, 'a line that cannot be read is kept as it is');
  const now = await chapters(dir, work.id), text = said(now), got = lines.map((l) => JSON.parse(l)), [moved, stays, twice, two, same, gone] = got;
  assert.equal(text.get(moved.target).slice(moved.start, moved.end), QUOTES[0]); assert.equal(moved.textId, by(now, 'Tides').id); assert.ok(moved.target.startsWith(moved.textId + ':'));
  assert.deepEqual(moved.was, { textId: first[0].textId, target: first[0].target, start: first[0].start, end: first[0].end });
  assert.deepEqual([stays, same], [first[1], first[4]], 'their paragraphs have their words'); assert.deepEqual([twice, two, gone].map((x) => x.waits), ['twice', 'twice', 'gone']);
  for (const [i, x] of got.entries()) assert.deepEqual(bare(x), bare(first[i]), 'what is yours is not touched'); for (const i of [2, 3, 5]) assert.deepEqual({ ...got[i], waits: undefined }, { ...first[i], waits: undefined }, 'it is where it was');
  assert.equal(await marksBack(dir, work.id), 1); const back = (await marksOf(dir, work.id))[0]; assert.deepEqual(back, { ...first[0], waits: 'back' });
  assert.deepEqual(await placeMarksIn(dir, work.id), { moved: 0, waiting: 0 }, 'it stays where you had it'); assert.equal((await placeMarksIn(dir, work.id, { again: true })).moved, 1); assert.deepEqual((await marksOf(dir, work.id))[0], moved);
});

await check('what names a paragraph by its old name comes to it in its new chapter, also after a second time; a new one never takes an old name', async () => {
  const dir = await archive(), work = await bring(dir, epub(FIRST)), was = await chapters(dir, work.id), idOf = (list, words) => list.flatMap((t) => t.blocks).filter((b) => b.text === words).map((b) => b.id); assert.equal((await details(dir, work.id)).moved, undefined);
  const table = idOf(was, TIDES[1][0])[0], tin = idOf(was, TIDES[1][1])[0], ice = idOf(was, WINTER[1][0])[0]; await bring(dir, epub(CHANGED), { replaceWorkId: work.id });
  const now = await chapters(dir, work.id), { moved } = await details(dir, work.id); assert.equal(moved[table], idOf(now, TIDES[1][0])[0]); assert.equal(moved[tin], idOf(now, TIDES[1][1])[0]); assert.notEqual(moved[table].split(':')[0], table.split(':')[0]);
  assert.equal(moved[ice], undefined, 'it is in its place, with other words'); const names = new Set(said(now).keys()); assert.ok(Object.keys(moved).every((id) => !names.has(id)) && Object.values(moved).every((id) => names.has(id) || now.some((t) => t.id === id)));
  // Cut in another way once more: the table of tides ends Arrival.
  await bring(dir, epub([[ARRIVAL[0], [...ARRIVAL[1], TIDES[1][0]]], ['Tides', [TIDES[1][1]]], PILOT, ['Winter', ['A new line altogether, of which nobody had heard.', ...CHANGED[3][1]]]]), { replaceWorkId: work.id });
  const then = await chapters(dir, work.id), next = (await details(dir, work.id)).moved; assert.equal(next[table], idOf(then, TIDES[1][0])[0]); assert.equal(next[table].split(':')[0], by(then, 'Arrival').id); assert.equal(next[moved[table]], next[table]); assert.ok(![...said(then).keys()].includes(table));
});

await check('the first file read in once more, or the first book brought back from the trash: every mark is where it was, and none waits', async () => {
  const dir = await archive(), work = await bring(dir, epub(FIRST)), written = (await mark(dir, work.id, QUOTES)).join('\n') + '\n', all = () => fs.readFile(marksFile(dir, work.id), 'utf8');
  await bring(dir, epub(CHANGED), { replaceWorkId: work.id }); assert.notEqual(await all(), written); await bring(dir, epub(FIRST), { replaceWorkId: work.id }); assert.equal(await all(), written);
  // As if a later version of the app read the same file otherwise: the book is in the trash, the file is brought in anew, and then the first is taken back.
  const { trashId, id } = await trashWork(dir, work.id), bytes = epub(CHANGED), there = path.join(dir, 'trash', 'books', trashId || id), meta = JSON.parse(await fs.readFile(path.join(there, 'meta.json'), 'utf8'));
  await fs.writeFile(path.join(there, 'source.epub'), bytes); await fs.writeFile(path.join(there, 'meta.json'), JSON.stringify({ ...meta, sourceHash: crypto.createHash('sha256').update(bytes).digest('hex') }));
  const about = path.join(there, 'trash-meta.json'); await fs.writeFile(about, (await fs.readFile(about, 'utf8')).replaceAll(meta.sourceHash, crypto.createHash('sha256').update(bytes).digest('hex')));
  const anew = await bring(dir, bytes); assert.equal(anew.id, work.id); const waits = (await marksOf(dir, work.id)).map((x) => x.waits || (x.was ? 'moved' : '')); assert.deepEqual(waits, ['moved', '', 'twice', 'twice', '']);
  await restoreWork(dir, trashId || id); assert.equal(await all(), written);
});

await check('a mark on a line of verse stays, and one that names no paragraph is not looked at', async () => {
  const dir = await archive(), verse = { id: 't-v-1:2', kind: 'verse', lines: ['The lamps go out', { text: 'along the quay' }] }, texts = [{ id: 't-v-1', title: 'One', blocks: [{ id: 't-v-1:1', kind: 'p', text: 'A line.' }, verse] }], file = marksFile(dir, 'w-v');
  const lines = [{ id: 'a-1', textId: 't-v-1', target: 't-v-1:2', start: 10, end: 22, quote: 'go out\nalong' }, { id: 'a-2', textId: 't-v-1', target: 't-v-1', quote: 'not in the book', start: 0, end: 5 }, { id: 'a-3', textId: 't-v-1', target: 't-v-1:1', quote: '' }].map((x) => JSON.stringify(x)).join('\n');
  await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, lines); assert.deepEqual(await placeMarks(dir, 'w-v', texts), { moved: 0, waiting: 0 }); assert.equal(await fs.readFile(file, 'utf8'), lines);
});

await check('the same file, after the book went to the trash and an import that cuts it otherwise: the marks are at their words, there and when the first is brought back', async () => {
  const dir = await archive(), bytes = epub([NOTE, ...FIRST]), work = await bring(dir, epub(FIRST)); await mark(dir, work.id, ['eleven lamps', 'be scolded there']);
  const file = path.join(dir, 'books', work.id, 'meta.json'), meta = await details(dir, work.id); await fs.writeFile(file, JSON.stringify({ ...meta, sourceHash: crypto.createHash('sha256').update(bytes).digest('hex') })); await fs.writeFile(path.join(dir, 'books', work.id, 'source.epub'), bytes); // as if an older version had read this file, and had left out its first chapter
  const { trashId } = await trashWork(dir, work.id), again = await bring(dir, bytes); assert.equal(again.id, work.id);
  const hold = async (when) => { const text = said(await chapters(dir, work.id)); for (const a of await marks(dir, work.id)) assert.equal(text.get(a.target)?.slice(a.start, a.end), a.quote, when); };
  assert.equal((await chapters(dir, work.id)).length, 4); await hold('read in again'); await restoreWork(dir, trashId || (await fs.readdir(path.join(dir, 'trash', 'books')))[0]); await hold('brought back');
});

await check('the parts of a story that were chapters become one: every mark and every place is at its words, also where these are only “Yes.”', async () => {
  const ROPE = 'The rope lay where the ferry had left it, and for a week nobody on the quay would say whose turn it was to coil it and carry it in.', part = (k) => [`${ROPE} It was the ${k} morning.`, '“Is it yours?”', '“Yes.”', `He had asked this ${k} time as if nobody had ever been asked before.`, '“Yes.”', `She went in before the ${k} bell.[[The ${k} bell was cast in Riga.]]`];
  const others = ['Salt', 'Tar', 'Bread', 'Lamps', 'Ice'].map((name) => [name, [`${ROPE} That was the year of the ${name.toLowerCase()}.`, '“Yes.”']]), dir = await archive();
  const work = await bring(dir, epub([['The Rope', part('first')], ['The second morning', part('second')], ['The third morning', part('third')], ...others])), was = await chapters(dir, work.id), written = await mark(dir, work.id, ['the second morning', 'this third time', 'year of the bread']); assert.equal(was.length, 8);
  await bring(dir, epub([['The Rope', ['# I.', ...part('first'), '# II.', ...part('second'), '# III.', ...part('third')]], ...others]), { replaceWorkId: work.id }); const now = await chapters(dir, work.id), story = by(now, 'The Rope'); assert.equal(now.length, 6);
  for (const [i, a] of (await marks(dir, work.id)).entries()) { assert.equal(said(now).get(a.target).slice(a.start, a.end), a.quote); assert.deepEqual(bare(a), bare(JSON.parse(written[i]))); assert.equal(a.waits, undefined); }
  // Where each paragraph is by now, in the order they are read: the same words in the same places, and no two are one.
  const { moved } = await details(dir, work.id), to = (x) => moved[x.id] || x.id, all = [...story.blocks.filter((b) => b.kind !== 'h'), ...story.footnotes].map((b) => b.id), old = was.slice(0, 3);
  assert.deepEqual([...old.flatMap((t) => t.blocks), ...old.flatMap((t) => t.footnotes)].map(to), all); for (const t of old) assert.equal(moved[t.id] || t.id, story.id);
});

await check('marks in the printed notes of such parts go along, and so does one on words that stand more than once', async () => {
  const ROPE = 'The rope lay where the ferry had left it, and for a week nobody on the quay would say whose turn it was to coil it and carry it in.', dir = await archive(), part = (k) => [`${ROPE} It was the ${k} morning.`, '“Yes.”', `She went in before the ${k} bell.[[The ${k} bell was cast in Riga.]]`], others = ['Salt', 'Tar', 'Bread', 'Lamps', 'Ice'].map((name) => [name, [`${ROPE} That was the year of the ${name.toLowerCase()}.`, '“Yes.”']]);
  const work = await bring(dir, epub([['The Rope', part('first')], ['The second morning', part('second')], ['The third morning', part('third')], ...others])), was = await chapters(dir, work.id);
  const on = (t, b, words, quote) => ({ workId: work.id, textId: t.id, target: b.id, start: words.indexOf(quote), end: words.indexOf(quote) + quote.length, quote, note: 'mine' });
  const made = was.slice(0, 3).flatMap((t) => { const f = t.footnotes[0], yes = t.blocks.find((b) => b.text === '“Yes.”'); return [on(t, f, f.paragraphs[0], f.paragraphs[0]), on(t, f, f.paragraphs[0], 'cast in Riga'), on(t, yes, yes.text, 'Yes')]; }).map((a, i) => ({ id: `a-${i}`, ...a }));
  await fs.mkdir(path.join(dir, 'notes'), { recursive: true }); await fs.writeFile(marksFile(dir, work.id), made.map((a) => JSON.stringify(a)).join('\n') + '\n');
  const [first, second, third] = ['first', 'second', 'third'].map(part), { marks: told } = await importBuffer(dir, epub([['The Rope', ['# I.', ...first, '# II.', ...second, '# III.', ...third]], ...others]), 'harbour.epub', { replaceWorkId: work.id }); assert.deepEqual(told, { moved: 6, waiting: 0 });
  const story = by(await chapters(dir, work.id), 'The Rope'), yes = story.blocks.filter((b) => b.text === '“Yes.”').map((b) => b.id), at = (await marks(dir, work.id)).map((a) => { assert.equal(a.waits, undefined); assert.equal(a.textId, story.id); return a.target; });
  assert.deepEqual(at, [0, 1, 2].flatMap((i) => [story.footnotes[i].id, story.footnotes[i].id, yes[i]])); assert.equal(await marksBack(dir, work.id), 6); await placeMarksIn(dir, work.id, { again: true }); assert.deepEqual((await marks(dir, work.id)).map((a) => a.target), at, 'back, and on once more');
  // What stood in the text before and is a printed note now, and the other way round.
  const file = marksFile(dir, 'w-n'), texts = [{ id: 't-n-1', title: 'One', blocks: [{ id: 't-n-1:2', kind: 'p', text: 'He lit the lamps.' }], footnotes: [{ id: 't-n-1:fn1', paragraphs: ['Oil of whales.'] }] }], a = { textId: 't-n-1', start: 0, end: 1 };
  await fs.writeFile(file, [{ ...a, id: 'a-1', target: 't-n-1:9', quote: 'Oil of whales' }, { ...a, id: 'a-2', target: 't-n-1:fn7', quote: 'lit the lamps' }].map((x) => JSON.stringify(x)).join('\n') + '\n'); assert.deepEqual(await placeMarks(dir, 'w-n', texts), { moved: 2, waiting: 0 }); assert.deepEqual((await marksOf(dir, 'w-n')).map((x) => x.target), ['t-n-1:fn1', 't-n-1:2']);
});

await check('a printed note keeps its number when another comes before it and when a word in it is mended, and a mark in it stays there', async () => {
  const LAMPS = 'The lamps were lit with whale oil until the spring of that year.', PILOTS = 'The pilots were paid by the tide, and not by the day, untill 1870.', tide = (first, second) => ['Tides', [`${TIDES[1][0]}${first}`, `${TIDES[1][1]}[[${LAMPS}]]`, `${TIDES[1][2]}[[${second}]]`]];
  const dir = await archive(), work = await bring(dir, epub([tide('', PILOTS)])), notesOf = async () => (await chapters(dir, work.id))[0].footnotes, was = await notesOf(); assert.equal(was.length, 2);
  const line = JSON.stringify({ id: 'a-001', workId: work.id, textId: was[0].id.split(':')[0], target: was[0].id, start: 4, end: 9, quote: LAMPS.slice(4, 9) }) + '\n'; await fs.mkdir(path.join(dir, 'notes'), { recursive: true }); await fs.writeFile(marksFile(dir, work.id), line);
  await bring(dir, epub([tide('[[Printed each December by the harbour office.]]', PILOTS.replace('untill', 'until'))]), { replaceWorkId: work.id }); const now = await notesOf(), says = (list, words) => list.find((f) => f.paragraphs.join(' ').includes(words))?.id;
  assert.equal(now.length, 3); for (const words of ['whale oil', 'paid by the tide']) assert.equal(says(now, words), says(was, words), words); assert.ok(!was.some((f) => f.id === says(now, 'each December')), 'the new one has the number of another');
  const called = (await chapters(dir, work.id))[0].blocks.flatMap((b) => (b.refs || []).map((r) => r.id)); assert.deepEqual([...called].sort(), now.map((f) => f.id).sort(), 'each is called where it stands'); assert.equal(await fs.readFile(marksFile(dir, work.id), 'utf8'), line);
  // Words of the text that a note says too are still to be found in one place.
  const texts = [{ id: 't-n-1', title: 'One', blocks: [{ id: 't-n-1:2', kind: 'p', text: 'He lit the lamps.' }], footnotes: [{ id: 't-n-1:fn1', paragraphs: ['“lit the lamps”: with oil.'] }] }], file = marksFile(dir, 'w-n');
  await fs.writeFile(file, JSON.stringify({ id: 'a-1', textId: 't-n-1', target: 't-n-1:1', start: 3, end: 16, quote: 'lit the lamps' }) + '\n'); assert.deepEqual(await placeMarks(dir, 'w-n', texts), { moved: 1, waiting: 0 }); assert.equal((await marksOf(dir, 'w-n'))[0].target, 't-n-1:2');
});

await check('brought back beside the one that is here now, a book has no more to do with where paragraphs of the other went', async () => {
  const dir = await archive(), work = await bring(dir, epub(FIRST)); await bring(dir, epub(CHANGED), { replaceWorkId: work.id }); assert.ok((await details(dir, work.id)).moved);
  const { id: trashId } = await trashWork(dir, work.id); await fs.mkdir(path.join(dir, 'books', work.id)); await fs.writeFile(path.join(dir, 'books', work.id, 'meta.json'), JSON.stringify({ id: work.id, title: 'Another', textIds: [] }));
  const { work: copy } = await restoreWork(dir, trashId); assert.notEqual(copy.id, work.id); assert.equal((await details(dir, copy.id)).moved, undefined);
});

await check('a book that is new here has the numbers it always had, and one kept beside another has its own', async () => {
  const dir = await archive(), work = await bring(dir, epub(FIRST)), was = await chapters(dir, work.id), other = await bring(dir, epub([NOTE, ...FIRST]), { forceNewId: true });
  assert.notEqual(other.id, work.id); const ids = (await chapters(dir, other.id)).map((t) => t.id); assert.ok(ids.every((id) => id.startsWith(other.id.replace(/^w-/, 't-') + '-'))); assert.deepEqual(await chapters(dir, work.id), was);
});

await check('five thousand paragraphs that all say something else take no time', async () => {
  const words = (seed) => Array.from({ length: 5000 }, (_, i) => ({ id: `t-x-1:${i + 1}`, kind: 'p', text: Array.from({ length: 30 }, (_, k) => ((i * 7919 + k * 104729 + seed * 31) % 99991).toString(36)).join(' ') }));
  const t0 = Date.now(), names = namesKept([{ id: 't-x-1', title: 'One', blocks: words(1) }], [{ id: 't-x-1', title: 'One', blocks: words(5) }]); assert.equal(new Set(names.values()).size, 5001); assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
});

await fs.rm(base, { recursive: true, force: true });
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
