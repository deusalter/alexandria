#!/usr/bin/env node
// What stands beside the contents of an e-book. A small book has its title page, its contents and its preface in one file,
// or all of it in one: the contents are left out, for the app has its own, and nothing else is.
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
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-front-'));

/** Makes a book of these files ({ name: body }), whose guide says that the contents are in the first, and returns its texts. */
async function book(title, files, toc = [], contents = '#contents') {
  const zip = new AdmZip(), names = Object.keys(files), add = (name, text) => zip.addFile(name, Buffer.from(text, 'utf8'));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('book.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>A. Maker</dc:creator><dc:language>en</dc:language></metadata>
    <manifest>${names.map((n, i) => `<item id="f${i}" href="${n}" media-type="application/xhtml+xml"/>`).join('')}<item id="pic" href="leaf.png" media-type="image/png"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest>
    <spine toc="ncx">${names.map((_, i) => `<itemref idref="f${i}"/>`).join('')}</spine>${contents ? `<guide><reference type="toc" title="Contents" href="${names[0]}${contents}"/></guide>` : ''}</package>`);
  add('toc.ncx', `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${toc.map(([label, src], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${label}</text></navLabel><content src="${src}"/></navPoint>`).join('')}</navMap></ncx>`);
  zip.addFile('leaf.png', LEAF);
  for (const n of names) add(n, `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${files[n]}</body></html>`);
  const { work } = await importEpubBuffer(archive, zip.toBuffer(), `${title}.epub`), dir = path.join(archive, 'books', work.id, 'text'), texts = [];
  for (const f of (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort()) texts.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
  return texts.map((t) => [t.title, t.blocks.map((b) => b.text).join(' / ')]);
}
const LEAF = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); LEAF.writeUInt32BE(300, 16); LEAF.writeUInt32BE(120, 20);   // one of a single dot is left out
const ROAD = 'The road over the hill was old, and the people of the valley kept it, each family its own part, from one spring to the next.';
const WHY = 'This book was written because nobody else would write it, and because the road will not be there much longer for anybody to walk.';
const link = (to, said) => `<a href="${to}">${said}</a>`;
const CHAPTERS = { 'b.xhtml': `<h2 id="c1">On Stones</h2><p>${ROAD}</p>`, 'c.xhtml': `<h2 id="c2">On Water</h2><p>${ROAD}</p>` };
const TOC = [['On Stones', 'b.xhtml#c1'], ['On Water', 'c.xhtml#c2']], REST = [['On Stones', ROAD], ['On Water', ROAD]];

try {
  await check('A preface in the file of the contents is the first thing in the book', async () => {
    const front = `<h1>The Hill</h1><h2>By A. Maker</h2><h2 id="contents">Contents</h2><p>${link('b.xhtml#c1', 'On Stones')}</p><p>${link('c.xhtml#c2', 'On Water')}</p><hr/><h2>Preface</h2><p>${WHY}</p>`;
    assert.deepEqual(await book('The Hill', { 'a.xhtml': front, ...CHAPTERS }, [['Contents', 'a.xhtml#contents'], ...TOC]), [['Preface', WHY], ...REST]);
  });
  await check('Also where the contents are headings themselves, a table, or a list with a word on each chapter', async () => {
    const lists = {
      headings: `<h4>${link('#p', 'Preface')}</h4><h4>${link('b.xhtml#c1', 'On Stones')}</h4><h5>${link('b.xhtml#c1', '1. Of their weight')}</h5><h4>${link('c.xhtml#c2', 'On Water')}</h4>`,
      plain: '<h4>Preface</h4><h4>On Stones</h4><h5>1. Of their weight</h5><h4>On Water</h4>',
      table: `<table><tr><td>I.</td><td>${link('b.xhtml#c1', 'On Stones, and who first laid them on the hill')}</td><td>1</td></tr><tr><td>II.</td><td>${link('c.xhtml#c2', 'On Water, and where it goes when the road is dry')}</td><td>9</td></tr><tr><td>III.</td><td>${link('c.xhtml#c2', 'On the way down')}</td><td>14</td></tr></table>`,
      words: `<h4>${link('b.xhtml#c1', 'On Stones')}</h4><p>Who laid them, what they weigh, how they were brought up the hill in the winter of the long frost, and what was found under the last of them.</p><h4>${link('c.xhtml#c2', 'On Water')}</h4><p>Where it goes when the road is dry, who dug the first ditch, how it was filled again, and why nobody in the valley will speak about it.</p><h4>${link('c.xhtml#c2', 'On the Way Down')}</h4><p>What is seen from there, who sat on the wall, how long the evening was, and all the names that were cut into the gate by those who had time.</p>`,
    };
    for (const [name, list] of Object.entries(lists)) {
      const front = `<h1>The Hill</h1><h3 id="contents">CONTENTS</h3>${list}`, title = `The Hill in ${name}`;
      assert.deepEqual(await book(title, { 'a.xhtml': `${front}<h3 id="p">Preface</h3><p>${WHY}</p>`, ...CHAPTERS }, [['Contents', 'a.xhtml#contents'], ...TOC]), [['Preface', WHY], ...REST], name);
      assert.deepEqual(await book(`${title} alone`, { 'a.xhtml': front, ...CHAPTERS }, [['Contents', 'a.xhtml#contents'], ...TOC]), REST, `${name}, and nothing after it`);
    }
  });
  await check('A small book that is all in one file with its contents comes in whole, and what its transcriber says is at the end', async () => {
    const said = '[Transcriber\'s Note: This book was first printed in the valley, and the year is not known to anybody who was asked about it.]', whole = `<p>${said}</p><h1 id="t">Three Rhymes</h1><h4>A. Maker and Sons</h4><h3 id="contents">CONTENTS</h3><p>${link('#r1', 'The Hen')}</p><p>${link('#r2', 'The Boots')}</p><h3 id="r1">The Hen</h3><p>${ROAD}</p><h3 id="r2">The Boots</h3><p>Two boots stood in the rain.</p><p>${WHY}</p>`;
    assert.deepEqual(await book('Three Rhymes', { 'a.xhtml': whole }, [['Three Rhymes', 'a.xhtml#t'], ['Contents', 'a.xhtml#contents'], ['The Hen', 'a.xhtml#r1'], ['The Boots', 'a.xhtml#r2']]), [['The Hen', ROAD], ['The Boots', `Two boots stood in the rain. / ${WHY}`], ['Transcriber\'s Note', said]]);
  });
  await check('A chapter keeps its number when it follows the contents without an entry of its own', async () => {
    const front = `<h2 id="contents">Contents</h2><p>${link('#c0', 'Chapter I')}</p><p>${link('b.xhtml#c1', 'Chapter II')}</p><h2 id="c0">CHAPTER I</h2><h2>The Gate</h2><p>${WHY}</p>`;
    const got = await book('The Gate', { 'a.xhtml': front, ...CHAPTERS }, [['Contents', 'a.xhtml#contents'], ...TOC]); assert.deepEqual(got, [['The Gate', WHY], ...REST]);
  });
  {
    const list = `<h3 id="contents">Contents</h3><p>${link('b.xhtml#c1', 'On Stones')}</p><p>${link('c.xhtml#c2', 'On Water')}</p>`, preface = `<h3>Preface</h3><p>${WHY}</p>`, kept = [['Preface', WHY], ...REST];
    const said = "[Transcriber's Note: The spelling of the first printing was kept, also where two pages do not agree with each other about a name.]", long = Array(70).fill(ROAD), many = long.map((t) => `<p>${t}</p>`).join('');
    const names = ['On Stones', 'On Water', 'On the way down'], links = names.map((t) => `<p>${link('b.xhtml#c1', t)}</p>`).join(''), heads = `<h3 id="contents">Contents</h3>${names.map((t) => `<h4>${link('b.xhtml#c1', t)}</h4>`).join('')}`;
    const table = `<h3 id="contents">Contents</h3><table>${names.map((t, i) => `<tr><td>${i + 1}.</td><td>${link('b.xhtml#c1', t)}</td><td>${i * 9}</td></tr>`).join('')}</table>`;
    const cases = {
      'also when the list was marked as one': [`<div class="toc"><h2 id="contents">Contents</h2><p>${link('b.xhtml#c1', 'On Stones')}</p><p>${link('c.xhtml#c2', 'On Water')}</p><p>${link('c.xhtml#c2', 'On the way down')}</p></div>${preface}`, kept, [['Contents', 'a.xhtml']]],
      'with an ornament under its name': [`<h1>The Hill</h1>${list}<h3>Preface</h3><div class="figcenter"><img src="leaf.png" alt="A leaf"/></div><p>${WHY}</p>`, [['Preface', `A leaf / ${WHY}`], ...REST]],
      'before a list of the pictures': [`<h1>The Hill</h1>${list}${preface}<h3>List of Illustrations</h3>${['The gate', 'The wall', 'The ditch', 'The last house'].map((t) => `<p>${link('b.xhtml#c1', t)}</p>`).join('')}`, kept],
      'when its name leads back to the list': [`<h1>The Hill</h1><h3 id="contents">Contents</h3>${['Preface', 'On Stones', 'On Water'].map((t) => `<h4>${link('b.xhtml#c1', t)}</h4>`).join('')}<h3>${link('#contents', 'Preface')}</h3><p>${WHY}</p>`, kept],
      'when it is as long as a chapter': [`<h1>The Hill</h1>${list}<h3>Preface</h3>${long.map((t) => `<p>${t}</p>`).join('')}`, [['Preface', long.join(' / ')], ...REST]],
      // The contents may be headings, in parts that have a name each, or a small table; the preface may be long, or before the pictures.
      'after contents that are headings, when it is long': [`<h1>The Hill</h1>${heads}<h3>Preface</h3>${many}`, [['Preface', long.join(' / ')], ...REST], [], ''],
      'after contents in parts, when it is long': [`<h1>The Hill</h1><h3 id="contents">Contents</h3><h4>PART I</h4>${links}<h4>PART II</h4>${links}<h3>Preface</h3>${many}`, [['Preface', long.join(' / ')], ...REST], [], ''],
      'after contents in a small table, when it is long': [`<h1>The Hill</h1>${table}<h3>Preface</h3>${many}`, [['Preface', long.join(' / ')], ...REST], [], ''],
      'between contents and pictures that are headings': [`<h1>The Hill</h1>${heads}${preface}<h3>List of Illustrations</h3>${['The gate', 'The wall', 'The ditch', 'The last house'].map((t) => `<h4>${link('b.xhtml#c1', t)}</h4>`).join('')}`, kept],
      'before a table of the pictures': [`<h1>The Hill</h1>${list}${preface}<h3>List of Illustrations</h3><table>${['The gate', 'The wall', 'The ditch', 'The spring', 'The last house'].map((t, i) => `<tr><td>${link('b.xhtml#c1', t)}</td><td>${i}</td></tr>`).join('')}</table>`, kept],
      'when its name leads back to a list that calls it something else': [`<h1>The Hill</h1><h3 id="contents">Contents</h3>${["Author's Preface", 'On Stones', 'On Water'].map((t) => `<h4>${link('b.xhtml#c1', t)}</h4>`).join('')}<h3>${link('#contents', 'Preface')}</h3><p>${WHY}</p>`, kept],
      'after a note of its transcriber': [`<p>${said}</p><h1>The Hill</h1>${list}${preface}`, [...kept, ["Transcriber's Note", `${said} / The Hill`]], []],
    };
    for (const [name, [front, want, first = [['Contents', 'a.xhtml#contents']], guide]] of Object.entries(cases)) await check(`A preface is kept ${name}, and the contents are not`, async () => assert.deepEqual(await book(`The Hill ${name}`, { 'a.xhtml': front, ...CHAPTERS }, [...first, ...TOC], guide), want));
    const marked = (tag) => `<${tag}><h2 id="contents">Contents</h2>${links}</${tag.split(' ')[0]}>`, bare = `<p><b>PREFACE</b></p><p>${WHY}</p>`, TO = 'To all the walkers who crossed the ridge in winter and remembered where the old milestones lay buried beneath the snow and heather.';
    await check('A preface is kept when its name is no heading, after every kind of list', async () => {
      for (const [i, front] of [list, heads, table, marked('div class="toc"'), marked('nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"')].entries()) { const got = await book(`The Hill without a heading ${i}`, { 'a.xhtml': front + bare, ...CHAPTERS }, [['Contents', 'a.xhtml'], ...TOC]); assert.deepEqual([got.length, got[0][1]], [3, `PREFACE / ${WHY}`], front); }
      const both = await book('The Hill with both', { 'a.xhtml': `${list}${bare}<h3>Of the Wall</h3><p>${ROAD}</p>`, ...CHAPTERS }, [['Contents', 'a.xhtml#contents'], ...TOC]); assert.deepEqual(both.map(([, words]) => words).slice(0, 2), [`PREFACE / ${WHY}`, ROAD], 'and what has a name after it is apart');
    });
    await check('What the contents say of each chapter is part of the contents, below its name or beside it', async () => {
      const says = 'How the first of them were found, who carried them up, what the village paid, and why nobody has moved them again since that long winter.', gone = ['a coat', 'two letters', 'a key'], first = [['Contents', 'a.xhtml#contents'], ...TOC], h = '<h2 id="contents">Contents</h2>';
      const below = h + names.map((t) => `<p>${link('b.xhtml#c1', t)}</p><p>${says}</p>`).join('') + `<p>${link('c.xhtml#c2', 'The End')}</p>`, beside = h + names.map((t) => `<p>${link('b.xhtml#c1', t)}<br/>${gone.concat(says).join('<br/>')}</p>`).join('');
      const twice = `${table}<h3>The Contents Again</h3><p>${link('b.xhtml#c1', 'Introduction')}</p>${beside.slice(h.length)}`;
      for (const [i, front] of [below, beside, twice].entries()) {
        assert.deepEqual(await book(`The Hill told ${i}`, { 'a.xhtml': `<h1>The Hill</h1>${front}`, ...CHAPTERS }, first), REST, front);
        assert.deepEqual(await book(`The Hill told with a preface ${i}`, { 'a.xhtml': `<h1>The Hill</h1>${front}${preface}`, ...CHAPTERS }, first), kept, front);
      }
      const some = below.replace(`<p>${says}</p>`, ''), all = below.replace(/<p><a[^>]*>The End<\/a><\/p>$/, ''); assert.ok(some !== below && all !== below);
      assert.equal((await book('The Hill told of all but one', { 'a.xhtml': `<h1>The Hill</h1>${some}<p>${WHY}</p>`, ...CHAPTERS }, first))[0][1], WHY, 'what comes after the last is no summary where another chapter has none');
      assert.equal((await book('The Hill told of all, and a word', { 'a.xhtml': `<h1>The Hill</h1>${all}<p>${WHY}</p>`, ...CHAPTERS }, first))[0][1], `${says} / ${WHY}`, 'and where that cannot be told, nothing is left out');
      assert.equal((await book('The Hill told of all but the last', { 'a.xhtml': `<h1>The Hill</h1>${below}${bare}`, ...CHAPTERS }, first))[0][1], `PREFACE / ${WHY}`, 'nor is a preface');
      const opens = `${link('b.xhtml#c1', 'The first road')} ${WHY}`; for (const [i, front] of [list, table].entries()) assert.deepEqual((await book(`The Hill opens ${i}`, { 'a.xhtml': `<h1>The Hill</h1>${front}<p>${opens}</p><p>${ROAD}</p>`, ...CHAPTERS }, first))[0][1], `The first road ${WHY} / ${ROAD}`, 'but words that only begin with a link are words');
    });
    await check('What the transcriber says before the contents takes no long preface with it, and not its name', async () => {
      const plain = await book('The Hill, long and without a heading', { 'a.xhtml': `<p>${said}</p><h1>The Hill</h1>${list}<p><b>PREFACE</b></p>${many}`, ...CHAPTERS }, TOC, ''); assert.equal(plain[0][1], ['PREFACE', ...long].join(' / ')); assert.ok(plain.length === 4 && plain[3][1].startsWith(said), JSON.stringify(plain.map(([name]) => name)));
      const named = await book('The Hill, long and named by its file', { 'a.xhtml': `<p>${said}</p><h1>The Hill</h1>${list}<h3>Preface</h3>${many}`, ...CHAPTERS }, [['Preface', 'a.xhtml'], ...TOC], ''); assert.deepEqual(named.map(([name]) => name), ['Preface', 'On Stones', 'On Water', "Transcriber's Note"]);
    });
    await check('What stands before a list that was marked as one is kept', async () => assert.deepEqual((await book('The Hill for walkers', { 'a.xhtml': `<p>${TO}</p>${marked('div class="toc"')}${preface}`, ...CHAPTERS }, [['Contents', 'a.xhtml'], ...TOC])).map(([, words]) => words), [WHY, ROAD, ROAD, TO]));   // a few words without a name go behind the book, as they always did
    await check('A publisher\'s sign over a dedication does not send it to the end', async () => assert.deepEqual((await book('The Hill with a sign', { 'a.xhtml': `<h1>The Hill</h1><p><img src="leaf.png" alt="colophon"/></p><p>${TO}</p><p>${WHY}</p>`, ...CHAPTERS }, TOC, ''))[0][1], `colophon / ${TO} / ${WHY}`));
  }
  await check('A chapter that only speaks of its contents stays as it is', async () => {
    const text = `<h2 id="c0">The Chest</h2><p>${ROAD}</p><h3>Contents</h3><p>A coat, two letters and a key.</p><p>${WHY}</p>`;
    assert.deepEqual(await book('The Chest', { 'a.xhtml': text, ...CHAPTERS }, [['The Chest', 'a.xhtml#c0'], ...TOC], ''), [['The Chest', `${ROAD} / Contents / A coat, two letters and a key. / ${WHY}`], ...REST]);
    assert.deepEqual(await book('The Chest with drawers', { 'a.xhtml': text.replace('<h3>Contents</h3>', '<h3>Contents</h3><h4>Upper Drawer</h4>'), ...CHAPTERS }, [['The Chest', 'a.xhtml#c0'], ...TOC], ''), [['The Chest', `${ROAD} / Contents / Upper Drawer / A coat, two letters and a key. / ${WHY}`], ...REST], 'also with a name under it');
    assert.deepEqual(await book('The Chest with a list', { 'a.xhtml': text.replace('<h3>Contents</h3>', `<div class="toc">${link('#x', 'One')} ${link('#y', 'Two')} ${link('#z', 'Three')}</div><h3>Of the Lid</h3>`), ...CHAPTERS }, [['The Chest', 'a.xhtml#c0'], ...TOC], ''), [['The Chest', `${ROAD} / Of the Lid / A coat, two letters and a key. / ${WHY}`], ...REST], 'and a small list of its own does not cut it');
  });
  await check('The notice about other editions of an e-book is not its first chapter', async () => {
    const notice = 'There are several editions of this ebook in the Project Gutenberg collection. Click on a number to see one.', got = await book('The Hill in editions', { 'a.xhtml': `<h4 id="e">${notice}</h4><table><tr><td>46</td><td>With pictures</td></tr></table><h1 id="t">The Hill</h1><h3>Preface</h3><p>${WHY}</p><p>${ROAD}</p><h2 id="contents">Contents</h2><p>${link('b.xhtml#c1', 'On Stones')}</p>`, ...CHAPTERS }, [[notice, 'a.xhtml#e'], ['The Hill', 'a.xhtml#t'], ['Contents', 'a.xhtml#contents'], ...TOC]);
    assert.deepEqual(got.map(([, words]) => words).slice(0, 3), [`Preface / ${WHY} / ${ROAD}`, ROAD, ROAD]); assert.ok(got.length === 4 && got[3][0] === 'Other editions' && got[3][1].startsWith(notice), JSON.stringify(got[3]));
  });
} finally { await fs.rm(archive, { recursive: true, force: true }); }
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
