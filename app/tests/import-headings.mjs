#!/usr/bin/env node
// The headings at the beginning of a chapter of an e-book. It is called what it calls itself, not by the title of the book
// that stands over the first one once more; and a second line, "Against Melancholy itself" under "MEMB. VIII", stays on its page.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/epub.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed++; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); }
}
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-heads-'));
const ROAD = 'The road over the hill was old, and the people of the valley kept it, each family its own part, from one spring to the next.';

/** Makes a book of these files, and returns of each chapter its number, its name and what stands in it, a heading with a # before it. */
async function book(title, files, toc = [], maker = 'A. Maker') {
  const zip = new AdmZip(), names = files.map((_, i) => `${i + 1}.xhtml`), add = (name, text) => zip.addFile(name, Buffer.from(text, 'utf8'));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('book.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>${maker}</dc:creator><dc:language>en</dc:language></metadata>
    <manifest>${names.map((n, i) => `<item id="f${i}" href="${n}" media-type="application/xhtml+xml"/>`).join('')}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest>
    <spine toc="ncx">${names.map((_, i) => `<itemref idref="f${i}"/>`).join('')}</spine></package>`);
  add('toc.ncx', `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${toc.map(([label, src], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${label}</text></navLabel><content src="${src}"/></navPoint>`).join('')}</navMap></ncx>`);
  names.forEach((n, i) => add(n, `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${files[i]}</body></html>`));
  const { work } = await importEpubBuffer(archive, zip.toBuffer(), `${title}.epub`), dir = path.join(archive, 'books', work.id, 'text'), texts = [];
  for (const f of (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort()) texts.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
  return texts.map((t) => [t.label || '', t.title, ...t.blocks.map((b) => (b.kind === 'h' ? '#' : '') + b.text)]);
}
const p = `<p>${ROAD}</p>`, LONG = Array(5).fill(ROAD);

try {
  await check('The first chapter is called what it calls itself, not by the title of the book over it', async () => {
    const two = `<h2 id="c2">CHAPTER II THE DOOR</h2>${p}`, rest = ['Chapter 2', 'THE DOOR', ROAD];
    assert.deepEqual(await book('The Long Hill', [`<h1 id="t">THE LONG HILL</h1><hr/><h2 id="c1">CHAPTER I THE GATE</h2>${p}`, two], [['THE LONG HILL', '1.xhtml#t'], ['CHAPTER I THE GATE', '1.xhtml#c1'], ['CHAPTER II THE DOOR', '2.xhtml#c2']]), [['Chapter 1', 'THE GATE', ROAD], rest]);
    assert.deepEqual(await book('Long Hill', [`<h1>L O N G &#160; H I L L</h1><h3>In Prose</h3><h2>CHAPTER I</h2><h3>THE GATE</h3>${p}`, two]), [['Chapter 1', 'THE GATE', ROAD], rest], 'without a rule, and with more on the leaf');
  });
  await check('Also where it counts in words, with its name under it', async () => {
    assert.deepEqual(await book('A Hill in Winter', [`<h1>A HILL IN WINTER</h1><h2>Being a Story of the Road</h2><hr/><h2>STAVE ONE</h2><h3>THE GATE</h3>${p}`, `<h2>STAVE TWO</h2><h3>THE DOOR</h3>${p}`]), [['', 'STAVE ONE', '#THE GATE', ROAD], ['', 'STAVE TWO', '#THE DOOR', ROAD]]);
  });
  await check('Also where the title of the book is given shorter or longer, a number stands alone, or the chapters have only names', async () => {
    const more = ['THE DOOR', 'THE WALL', 'THE ROAD'].map((t) => `<h2>${t}</h2>${p}`), rest = ['THE DOOR', 'THE WALL', 'THE ROAD'].map((t) => ['', t, ROAD]);
    assert.deepEqual(await book('The Hill in the Valley — Volume 1', [`<h1>THE HILL IN THE VALLEY</h1><h2>I.</h2><h3>THE GATE.</h3>${p}`, `<h2>II.</h2><h3>THE DOOR.</h3>${p}`]), [['Section 1', 'THE GATE', ROAD], ['Section 2', 'THE DOOR', ROAD]]);
    assert.deepEqual(await book("Makers' Winter Tales", [`<h1>MAKERS’ WINTER TALES</h1><h2>by the brothers</h2><p>In the valley</p>`, `<h1>THE BROTHERS MAKER WINTER TALES</h1><h2>THE GATE</h2>${p.repeat(5)}`, ...more]), [['', 'THE GATE', ...LONG], ...rest, ['', 'MAKERS’ WINTER TALES', '#by the brothers', 'In the valley']], 'and a title page stays one');
    assert.deepEqual(await book('Of Gates and the Winter Road', [`<h2>THE WINTER ROAD</h2><h3>and its power</h3>${p.repeat(5)}`, ...more]), [['', 'THE WINTER ROAD', '#and its power', ...LONG], ...rest], 'a chapter that is called like a part of the title keeps its name');
  });
  await check('And where it is an introduction', async () => {
    const [first] = await book('On the Weather of the Hill', [`<h1>ON THE WEATHER OF THE HILL</h1><h3>INTRODUCTION.</h3>${p}`, `<h2>CHAPTER I. THE GATE</h2>${p}`]);
    assert.deepEqual(first, ['', 'INTRODUCTION', ROAD]);
    const twice = await book('On the Weather of the Hill by Means of Long Walks', [`<h1>On the Weather of the Hill</h1><p>by A. Maker</p>`, `<h2>ON THE WEATHER OF THE HILL.</h2><h2>INTRODUCTION.</h2>${p}`, `<h2>CHAPTER I. THE GATE</h2>${p}`, `<h2>CHAPTER II. THE DOOR</h2>${p}`]);
    assert.ok(twice.some((c) => c[1] === 'INTRODUCTION') && twice.filter((c) => /WEATHER/i.test(c[1])).length <= 1, 'where the book calls itself so on a leaf of its own: ' + JSON.stringify(twice.map((c) => c.slice(0, 2))));
  });
  await check('And where the name of a part stands over a chapter that says it once more', async () => {
    const cantos = (name) => [`<h2>${name.toUpperCase()}</h2><h3>${name}: Canto I</h3>${p}`, `<h3>${name}: Canto II</h3>${p}`], said = (name) => [['', `${name}: Canto I`, ROAD], ['', `${name}: Canto II`, ROAD]];
    assert.deepEqual(await book('The Two Hills', [...cantos('Winter'), ...cantos('Summer')]), [...said('Winter'), ...said('Summer')]);
    assert.deepEqual(await book('Of Gates', [`<h2>Hope</h2><h3>Hope of the valley</h3>${p}`]), [['', 'Hope', '#Hope of the valley', ROAD]], 'a line that only begins with the same word is a second line');
  });
  const long = p.repeat(5), more = (names, sub = '') => names.map((n) => `<h2>${n}</h2>${sub}${long}`);
  await check('Who made it and what it is, under the title of the book, is never the name of the first chapter', async () => {
    const staves = await book('A Hill in Winter', [`<h1>A HILL IN WINTER</h1><h2>Being a Story of the Road</h2><hr/><h2>STAVE ONE</h2><h3>THE GATE</h3>${long}`, ...more(['STAVE TWO', 'STAVE THREE', 'STAVE FOUR'], '<h3>THE DOOR</h3>')]); assert.deepEqual(staves[0], ['', 'STAVE ONE', '#THE GATE', ...LONG]);
    const chapters = await book('The Long Hill', [`<h1>THE LONG HILL</h1><h2>By A. Maker</h2><h2>CHAPTER I</h2><h3>THE GATE</h3>${long}`, ...more(['CHAPTER II', 'CHAPTER III', 'CHAPTER IV'], '<h3>THE DOOR</h3>')]); assert.deepEqual(chapters.map((c) => c.slice(0, 2)), [['Chapter 1', 'THE GATE'], ['Chapter 2', 'THE DOOR'], ['Chapter 3', 'THE DOOR'], ['Chapter 4', 'THE DOOR']]);
    const tales = await book("Makers' Winter Tales", [`<h1>MAKERS’ WINTER TALES</h1><h2>By the Brothers Maker</h2><h2>THE GOLDEN GATE</h2>${long}`, ...more(['THE DOOR', 'THE WALL', 'THE ROAD'])]); assert.deepEqual(tales[0], ['', 'THE GOLDEN GATE', ...LONG]);
  });
  await check('A chapter that has its name from the title of the book does not lose it to its first part', async () => {
    const poems = await book('The Raven and Other Poems', [...more(['ANNABEL LEE']), `<h2>THE RAVEN</h2><h3>I.</h3>${long}`, ...more(['ELDORADO', 'ULALUME'])]); assert.ok(poems[1].join(' ').includes('THE RAVEN'), JSON.stringify(poems[1].slice(0, 3)));
    const essays = await book('Essays in Philosophy and Literature', [...more(['HISTORY']), `<h2>PHILOSOPHY</h2><h3>Introduction</h3>${long}`, `<h2>LITERATURE</h2><h3>Part I</h3>${long}`, ...more(['SCIENCE'])]); assert.ok(essays[1].join(' ').includes('PHILOSOPHY') && essays[2].join(' ').includes('LITERATURE'), JSON.stringify(essays.map((c) => c.slice(0, 3))));
    const work = (name) => [`<h1>${name}</h1><h2>CHAPTER I</h2><h3>THE GATE</h3>${long}`, ...more(['CHAPTER II', 'CHAPTER III'], '<h3>THE DOOR</h3>')], two = await book('The Time Machine and The Invisible Man', [...work('THE TIME MACHINE'), ...work('THE INVISIBLE MAN')]), all = JSON.stringify(two.map((c) => c.slice(0, 4))); assert.ok(all.includes('THE TIME MACHINE') && all.includes('THE INVISIBLE MAN'), 'two works in one volume: ' + all);
  });
  await check('The name of a story, an essay or a novel in the book does not give way to the number or the introduction under it', async () => {
    const names = (texts) => texts.map((c) => c.slice(0, 3)), HOLMES = ['THE RED-HEADED LEAGUE', 'THE BOSCOMBE VALLEY MYSTERY', 'THE FIVE ORANGE PIPS'], title = '<h1>THE ADVENTURES OF SHERLOCK HOLMES</h1>', first = `<h2>A SCANDAL IN BOHEMIA</h2><h3>I.</h3>${long}`, scandal = ['', 'A SCANDAL IN BOHEMIA', '#I.'];
    for (const [files, toc] of [[[title + first]], [[title + first], [['A Scandal in Bohemia', '1.xhtml']]], [[`${title}<h2>By A. Maker</h2>${first}`]], [[`${title}<h2>A. MAKER</h2>${first}`]]]) assert.deepEqual(names(await book('The Adventures of Sherlock Holmes', [...files, ...more(HOLMES, '<h3>I.</h3>')], toc))[0].map((x) => x.replace('A Scandal in Bohemia', 'A SCANDAL IN BOHEMIA')), scandal, files[0].slice(0, 90));
    const essays = await book('Collected Essays on the Road', [`<h1>COLLECTED ESSAYS ON THE ROAD</h1><h2>ON FRIENDSHIP</h2><h3>Introduction</h3>${long}`, ...more(['ON SOLITUDE', 'ON BOOKS', 'ON TRAVEL'])]); assert.deepEqual(names(essays)[0], ['', 'ON FRIENDSHIP', '#Introduction']);
    const novels = await book('Three Short Novels', [`<h1>THREE SHORT NOVELS</h1><h2>THE FIRST NOVEL</h2><h3>CHAPTER I</h3>${long}`, ...more(['THE SECOND NOVEL', 'THE THIRD NOVEL'], '<h3>CHAPTER I</h3>')]); assert.ok(names(novels)[0].join(' ').includes('THE FIRST NOVEL'), JSON.stringify(names(novels)));
    const raven = await book('The Raven: and Other Poems', [`<h2>THE RAVEN</h2><h2>I.</h2>${long}`, ...more(['ANNABEL LEE', 'ELDORADO'])]); assert.ok(names(raven)[0].join(' ').includes('THE RAVEN'), JSON.stringify(names(raven)));
    const plays = await book('Hamlet: and Other Plays', [`<h2>HAMLET</h2><h2>ACT I</h2>${long}`, ...more(['ACT II', 'ACT III']), `<h2>OTHELLO</h2><h2>ACT I</h2>${long}`, ...more(['ACT II'])]); assert.ok(names(plays)[0].join(' ').includes('HAMLET'), JSON.stringify(names(plays)));
  });
  await check('What the contents call the first chapter is kept, unless it is the title of the book', async () => {
    const toc = [['Chapter I. The Gate', '1.xhtml'], ['Chapter II. The Door', '2.xhtml'], ['Chapter III. The Road', '3.xhtml']], names = async (one, two, three, list = toc) => (await book('The Long Hill', [`<h1>THE LONG HILL</h1><h2>${one}</h2>${long}`, `<h2>${two}</h2>${long}`, `<h2>${three}</h2>${long}`], list)).map((c) => c[1]);
    assert.deepEqual(await names('CHAPTER I', 'CHAPTER II', 'CHAPTER III'), ['The Gate', 'The Door', 'The Road']);
    assert.deepEqual(await names('I.', 'II.', 'III.', toc.map(([l, f]) => [l.replace('Chapter ', ''), f])), ['The Gate', 'The Door', 'The Road']);
    assert.equal((await names('THE GATE', 'THE DOOR', 'THE ROAD', [['The Long Hill', '1.xhtml'], ['The Door', '2.xhtml'], ['The Road', '3.xhtml']]))[0], 'THE GATE');
  });
  await check('The name of the author alone is no name of a chapter, and nothing as large as a chapter\u2019s name goes without being said', async () => {
    const tales = await book("Makers' Winter Tales", [`<h1>MAKERS’ WINTER TALES</h1><h2>A. Maker</h2><h2>THE GOLDEN GATE</h2>${long}`, ...more(['THE DOOR', 'THE WALL', 'THE ROAD'])]); assert.deepEqual(tales[0], ['', 'THE GOLDEN GATE', ...LONG]);
    const bacon = await book('The Counsels of the Road', [`<h1>THE COUNSELS OF THE ROAD</h1><h3>OF A. LORD OF THE VALLEY</h3><h2>A. Maker</h2><h4>TO THE KEEPER OF THE HILL</h4>${long}`, ...more(['Of Truth', 'Of Death', 'Of Gates'])]); assert.ok(bacon[0][1] !== 'A. Maker' && bacon[0].includes('#TO THE KEEPER OF THE HILL'), JSON.stringify(bacon[0].slice(0, 5)));
    const line = await book('The Long Hill', [`<h1>THE LONG HILL</h1><h2>A Winter Book</h2><h2>CHAPTER I</h2><h3>THE GATE</h3>${long}`, ...more(['CHAPTER II', 'CHAPTER III'], '<h3>THE DOOR</h3>')]); assert.deepEqual(line[0], ['Chapter 1', 'THE GATE', '#A Winter Book', ...LONG]);
    const dracula = await book('Dracula: A Novel', [`<h1>DRACULA</h1><h2>CHAPTER I</h2><h3>THE GATE</h3>${long}`, ...more(['CHAPTER II', 'CHAPTER III'], '<h3>THE DOOR</h3>')]); assert.deepEqual(dracula[0].slice(0, 2), ['Chapter 1', 'THE GATE']);
    const sub = await book('The Hill; Or, The Modern Keeper', [`<h1>THE HILL</h1><h2>OR, THE MODERN KEEPER</h2><h2>LETTER 1</h2>${long}`, ...more(['LETTER 2', 'LETTER 3'])]); assert.deepEqual(sub[0], ['Letter 1', 'Letter 1', ...LONG]);
    const twice = await book('On the Weather of the Hill by Means of Long Walks', [`<h1>On the Weather of the Hill by Means of Long Walks</h1><p>by A. Maker</p>`, `<h2>ON THE WEATHER OF THE HILL.</h2><h2>INTRODUCTION.</h2>${long}`, ...more(['CHAPTER I. THE GATE', 'CHAPTER II. THE DOOR'])]); assert.ok(twice.some((c) => c[1] === 'INTRODUCTION'), JSON.stringify(twice.map((c) => c.slice(0, 3))));
  });
  await check('The first work of a collection keeps its name, also behind a leaf with the title of the whole', async () => {
    const leaf = (t) => `<h1>${t}</h1><p>by A. Maker</p>`, has = async (title, files, name) => { for (const all of [[leaf(title), ...files], files]) { const texts = await book(title, all), one = texts.find((c) => c.join(' ').includes(ROAD)); assert.equal(one[1], name, title + ': ' + JSON.stringify(one.slice(0, 3))); } };
    const dogs = more(['A DOCTOR’S VISIT', 'AN UPHEAVAL', 'IONITCH']), DOG = 'THE LADY WITH THE DOG', novel = (name, n) => [`<h2>${name}</h2><h3>CHAPTER I</h3>${long}`, ...Array.from({ length: n }, (_, i) => `<h3>CHAPTER ${['II', 'III'][i]}</h3>${long}`)];
    for (const title of ['The Lady with the Dog and Other Stories', 'The Lady with the Dog, and Other Stories', 'The Lady with the Dog: and Other Stories', 'The Lady with the Dog &amp; Other Stories', 'The Lady with the Dog, Ionitch and Other Stories']) await has(title, [`<h2>${DOG}</h2><h2>I.</h2>${long}`, ...dogs], DOG);
    await has('The Lady with the Dog and Other Stories', [`<h2>${DOG}</h2><h3>I.</h3>${long}`, `<h3>II.</h3>${long}`, `<h3>III.</h3>${long}`, `<h3>IV.</h3>${long}`, ...dogs], DOG);
    await has('Hamlet: and Other Plays', [`<h2>HAMLET</h2><h2>ACT I</h2>${long}`, ...more(['ACT II', 'ACT III']), `<h2>OTHELLO</h2><h2>ACT I</h2>${long}`, ...more(['ACT II'])], 'HAMLET');
    await has('The Time Machine and The Invisible Man', [...novel('THE TIME MACHINE', 2), ...novel('THE INVISIBLE MAN', 1)], 'THE TIME MACHINE');
    await has('The Raven', [`<h2>THE RAVEN</h2><h2>I.</h2>${long}`, ...more(['ANNABEL LEE', 'ELDORADO'])], 'THE RAVEN');
  });
  await check('A preface, an epilogue, a note or the name of the author as large as the title of the book does not make it the name of the first chapter', async () => {
    const two = more(['CHAPTER II', 'CHAPTER III'], '<h3>THE DOOR</h3>'), one = (name) => `<h1>${name}</h1><h2>CHAPTER I</h2><h3>THE GATE</h3>${long}`, large = (name) => `<h1>${name}</h1>${long}`;
    for (const [title, name] of [['The Hill in the Valley — Volume 1', 'THE HILL IN THE VALLEY'], ['Dracula: A Novel', 'DRACULA'], ['The Hill; or, The Modern Keeper', 'THE HILL']])
      for (const files of [[one(name), ...two, large('TRANSCRIBER’S NOTE')], [one(name), ...two, large('EPILOGUE')], [one(name), ...two, large('A NOTE ON THE TEXT'), large('ABOUT THE AUTHOR')], [large('PREFACE'), one(name), ...two], ['<h1>A. MAKER</h1><p>in one volume</p>', one(name), ...two]]) {
        const texts = await book(title, files), first = texts.find((c) => c.includes('THE GATE')); assert.deepEqual(first?.slice(0, 2), ['Chapter 1', 'THE GATE'], title + ': ' + JSON.stringify(texts.map((c) => c.slice(0, 3))));
      }
  });
  await check('A story with its number before its name, a second title in two lines, and what the contents call a chapter', async () => {
    const holmes = await book('The Adventures of Sherlock Holmes', [`<h1>THE ADVENTURES OF SHERLOCK HOLMES</h1><h2>I. A SCANDAL IN BOHEMIA</h2><h3>I.</h3>${long}`, ...more(['II. THE RED-HEADED LEAGUE', 'III. A CASE OF IDENTITY'])]); assert.ok(holmes[0][0] === 'Chapter 1' && holmes[0][1].startsWith('A SCANDAL IN BOHEMIA'), JSON.stringify(holmes[0].slice(0, 4)));
    const split = await book('Frankenstein; or, The Modern Prometheus', [`<h2>FRANKENSTEIN;</h2><h3>OR,</h3><h2>THE MODERN PROMETHEUS.</h2><hr/><h2>LETTER I.</h2>${long}`, ...more(['LETTER II.', 'LETTER III.'])]); assert.deepEqual(split[0], ['Letter 1', 'Letter 1', ...LONG]);
    for (const [title, name, want] of [['The Long Hill', 'By the Sea', 'By the Sea'], ['The Long Hill', 'A Strange Story', 'A Strange Story'], ['Dracula: A Novel', 'Dracula', 'Chapter 1']]) { const [first] = await book(title, [`<h1>${title.toUpperCase()}</h1><h2>CHAPTER I</h2>${long}`, ...more(['CHAPTER II', 'CHAPTER III'])], [[name, '1.xhtml'], ['The Door', '2.xhtml'], ['The Road', '3.xhtml']]); assert.deepEqual(first.slice(0, 2), ['Chapter 1', want]); }
    const [ibn] = await book('The Long Hill', [`<h1>THE LONG HILL</h1><h2>IBN</h2><h2>I.</h2><h3>THE GATE</h3>${long}`, ...more(['II.', 'III.'], '<h3>THE DOOR</h3>')], [], 'Ibn'); assert.deepEqual(ibn.slice(0, 2), ['Section 1', 'THE GATE'], 'a number is not the first letter of who made it');
    const doyle = await book("Makers' Winter Tales", [`<h1>MAKERS’ WINTER TALES</h1><h2>A. C. Maker</h2><h2>THE GOLDEN GATE</h2>${long}`, ...more(['THE DOOR', 'THE WALL'])], [], 'Arthur Conan Maker'); assert.deepEqual(doyle[0], ['', 'THE GOLDEN GATE', ...LONG]);
  });
  await check('A second line under the name of a chapter stays on its page', async () => {
    assert.deepEqual(await book('Of the Hill', [`<h2>MEMB. I</h2><h3>Against the Hill itself.</h3>${p}`, `<h2>HIS SECOND BOOK</h2><h3>concerning the ROAD:</h3><h4>To whom it belongs</h4>${p}`]), [['', 'MEMB. I', '#Against the Hill itself.', ROAD], ['', 'HIS SECOND BOOK', '#concerning the ROAD:', '#To whom it belongs', ROAD]]);
  });
  await check('What the name and the number say already is not said again', async () => {
    assert.deepEqual(await book('Of the Road', [`<h2>CHAPTER I.</h2><h3>THE GATE</h3><h3>And who keeps it.</h3>${p}`, `<h2>The Door</h2><h2>THE DOOR.</h2>${p}`, `<h2>Chapter III. The Wall</h2>${p}`]), [['Chapter 1', 'THE GATE — And who keeps it', ROAD], ['', 'The Door', ROAD], ['Chapter 3', 'The Wall', ROAD]]);
  });
  await check('A number in words has its name in the heading below it, as one in figures has', async () => {
    const two = (a, b) => `<h2>${a}</h2><h3>${b}</h3>${p}`;
    assert.deepEqual(await book('Of the Weir', [two('CHAPTER ONE', 'The Gate'), two('Chapter Two', 'The Door')]), [['Chapter One', 'The Gate', ROAD], ['Chapter Two', 'The Door', ROAD]]);
    assert.deepEqual(await book('Of the Mill', [two('One', 'The Gate'), two('Twenty-One', 'The Door'), two('The Seven', 'The Wall')]), [['Chapter One', 'The Gate', ROAD], ['Chapter Twenty-one', 'The Door', ROAD], ['', 'The Seven', '#The Wall', ROAD]]);
  });
  await check('Nor under a note of the chapter before, which stands at the beginning of the next file', async () => {
    const call = `<p>${ROAD}<a id="FNanchor_1" href="2.xhtml#Footnote_1" class="fnanchor">[1]</a></p>`, note = '<div class="footnote"><p><a id="Footnote_1" href="1.xhtml#FNanchor_1"><span class="label">[1]</span></a> The spring is meant.</p></div>';
    const [, second] = await book('Of Gates', [`<h2 id="c1">CHAPTER I. THE GATE</h2>${call}`, `${note}<hr/><h2 id="c2">CHAPTER II. THE DOOR</h2>${p}`], [['CHAPTER I. THE GATE', '1.xhtml#c1'], ['CHAPTER II. THE DOOR', '2.xhtml#c2']]);
    assert.deepEqual(second, ['Chapter 2', 'THE DOOR', ROAD]);
    const [, first] = await book('The Long Hill', [`<h2>PREFACE</h2>${call}`, `${note}<h1>THE LONG HILL</h1><hr/><h2>CHAPTER I</h2><h3>THE GATE</h3>${p}`, `<h2>CHAPTER II</h2><h3>THE DOOR</h3>${p}`]); assert.deepEqual(first, ['Chapter 1', 'THE GATE', ROAD], 'and over it the title of the book');
  });
  await check('A book that begins with its title and no chapter keeps it, and a chapter that has the name of its book', async () => {
    assert.deepEqual(await book('The Tale', [`<h1>THE TALE</h1><h3>by A. Maker</h3>${p}`]), [['', 'THE TALE', '#by A. Maker', ROAD]]);
    assert.deepEqual(await book('The Gate', [`<h2>One</h2>${p}`, `<h2>THE GATE</h2><p>${ROAD}</p><h3>CHAPTER I of another book</h3>${p}`]), [['', 'One', ROAD], ['', 'THE GATE', ROAD, '#CHAPTER I of another book', ROAD]]);
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
