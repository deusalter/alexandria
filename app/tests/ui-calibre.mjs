#!/usr/bin/env node
// A Calibre library in the Library: its books are seen before anything is copied, some are left out, and the rest come.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer, within } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-calibre-')), library = path.join(dir, 'Calibre Library'), errors = [];
const must = (ok, said) => { if (!ok) throw new Error(said); };

/** One colour, as a small picture. */
function png(r, g, b) {
  const part = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(8, 0); head.writeUInt32BE(8, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), ...Array(8).fill(Buffer.from([r, g, b]))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(Array(8).fill(row)))), part('IEND', Buffer.alloc(0))]);
}

const BOOKS = [ // title, author, year, series, its place, format
  ['Harbour Light', 'Clara Fenwick', 1894, 'Tide Tables', 1, 'EPUB'],
  ['Tide Bell', 'Clara Fenwick', 1896, 'Tide Tables', 2, 'EPUB'],
  ['Salt Notes', 'Owen Marsh', 1901, '', 1, 'EPUB'],
  ['The Northern Soundings', 'Clara Fenwick', 1894, '', 1, 'EPUB'],
  ['Old Reader Book', 'Martin Gale', 1910, '', 1, 'LIT'],
  ['Lost Pages', 'Nora Hale', 1911, '', 1, 'GONE'],
];
const MANY = Array.from({ length: 24 }, (_, i) => [`Logbook ${i + 1}`, 'Ruth Lind', 1920 + i, 'Logbooks', i + 1, 'EPUB']);
// From the third on, every second of the many is a long book, so that on a fast machine too some are left when the app closes.
const long = Array.from({ length: 24 }, (_, c) => ({ title: `Chapter ${c + 1}`, body: Array.from({ length: 160 }, (_, p) => `On day ${c * 160 + p} the wind was in the west, and the log says what it always says of such a day, that the light was seen by all who looked for it and that nobody came.`) }));
function makeLibrary(library, books) {
  fs.mkdirSync(library, { recursive: true });
  const db = new DatabaseSync(path.join(library, 'metadata.db'));
  db.exec(`CREATE TABLE annotations (id INTEGER PRIMARY KEY, book INTEGER, annot_type TEXT, annot_data TEXT); CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT, sort TEXT, pubdate TEXT, series_index REAL DEFAULT 1.0, author_sort TEXT, isbn TEXT DEFAULT '', path TEXT, has_cover BOOL DEFAULT 0);
    CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT, sort TEXT); CREATE TABLE books_authors_link (id INTEGER PRIMARY KEY, book INTEGER, author INTEGER);
    CREATE TABLE series (id INTEGER PRIMARY KEY, name TEXT, sort TEXT); CREATE TABLE books_series_link (id INTEGER PRIMARY KEY, book INTEGER, series INTEGER);
    CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE books_tags_link (id INTEGER PRIMARY KEY, book INTEGER, tag INTEGER);
    CREATE TABLE data (id INTEGER PRIMARY KEY, book INTEGER, format TEXT, uncompressed_size INTEGER, name TEXT); INSERT INTO series VALUES (1, '${books[0][3]}', '');`);
  books.forEach(([title, author, year, series, place, format], i) => {
    const id = i + 1, at = `${author}/${title} (${id})`, name = `${title} - ${author}`, sort = author.split(' ').reverse().join(', ');
    fs.mkdirSync(path.join(library, at), { recursive: true });
    if (format !== 'GONE') fs.writeFileSync(path.join(library, at, `${name}.${format.toLowerCase()}`), format === 'EPUB' ? createSampleEpub({ title, author, year: String(year), chapters: [{ title: 'Chapter I', body: [`This is the first page of ${title}, and there is no other like it.`] }, ...(books === MANY && i > 1 && i % 2 === 0 ? long : [])] }) : 'x');
    if (id < 3) fs.writeFileSync(path.join(library, at, 'cover.png'), id === 1 ? png(140, 40, 32) : png(30, 60, 110));
    db.prepare('INSERT INTO books VALUES (?,?,?,?,?,?,?,?,?)').run(id, title, title, `${year}-01-01 00:00:00+00:00`, place, sort, '', at, id < 3 ? 1 : 0);
    db.prepare('INSERT INTO authors VALUES (?,?,?)').run(id, author, sort); db.prepare('INSERT INTO books_authors_link VALUES (?,?,?)').run(id, id, id);
    if (series) db.prepare('INSERT INTO books_series_link VALUES (?,?,1)').run(id, id);
    db.prepare('INSERT INTO data VALUES (?,?,?,?,?)').run(id, id, format === 'GONE' ? 'EPUB' : format, 1000, name);
  });
  db.close();
}

let srv = null, browser = null;
try {
  makeLibrary(library, BOOKS); makeLibrary(path.join(dir, 'Many'), MANY);
  fs.writeFileSync(path.join(dir, 'global.py.json'), JSON.stringify({ library_path: library })); process.env.CALIBRE_CONFIG_DIRECTORY = dir; // what Calibre says of itself, and never the one on this computer
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub', srv.token);
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ms = patient(9000), books = path.join(srv.archiveDir, 'books'), here = () => fs.readdirSync(books).filter(n => n.startsWith('w-')).sort();
  page.on('pageerror', e => errors.push(e.message));
  const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: ms });
  const comes = async fn => { for (const end = Date.now() + ms; !await fn(); await page.waitForTimeout(40)) if (Date.now() > end) throw new Error('It never came: ' + fn); }; // waitForFunction takes a promise for yes
  const main = said => until(t => document.querySelector('.lib-go .primary')?.textContent === t, said).catch(async e => { throw new Error(`${said}: it says ${await page.evaluate(() => [document.querySelector('.lib-go .primary')?.textContent, 'the keyboard is at', document.activeElement?.className || document.activeElement?.tagName, 'the one in hand is', document.querySelector('.shelf [aria-selected=true]')?.getAttribute('aria-label'), location.search].join(' '))} (${e.message.split('\n')[0]})`); }), word = name => page.locator('.lib-hand .word', { hasText: name });
  const choose = async (which, item) => { await page.getByRole('button', { name: new RegExp('^' + which) }).first().click(); await page.locator('.menu-list button', { hasText: item }).click(); };
  const shelf = () => page.locator('.shelf [role=option]').evaluateAll(all => all.map(b => [b.getAttribute('aria-label').split(',')[0], b.classList.contains('offered')]));
  const open = async (theme = 'mordant') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&nohint#library`); };
  const lookInside = async folder => {
    await page.getByRole('button', { name: 'Add from' }).click({ timeout: ms }); await page.locator('.menu-list button', { hasText: 'A Calibre library' }).click();
    await page.getByLabel('Where your Calibre library is').fill(folder); await page.keyboard.press('Enter');
  };
  const before = here();

  await runner.check('the folder Calibre says it keeps its books in stands there already', async () => {
    await open(); await page.getByRole('button', { name: 'Add from' }).click({ timeout: ms }); await page.locator('.menu-list button', { hasText: 'A Calibre library' }).click();
    await until(at => document.querySelector('.cal-where')?.value === at, fs.realpathSync(library));
  });

  await runner.check('a folder that is no Calibre library says so, and keeps what you wrote', async () => {
    await open(); await lookInside(dir);
    await page.locator('.cal-ask [role=alert]').waitFor({ timeout: ms });
    must(await page.getByLabel('Where your Calibre library is').inputValue() === dir, 'The folder has to be written again');
  });

  await runner.check('the books stand there before anything is copied', async () => {
    await open(); await lookInside(library); await main('Bring in 3 books');
    const there = await shelf();
    must(String(there.map(b => b[0]).sort()) === 'Harbour Light,Salt Notes,Tide Bell', 'To bring in: ' + there);
    must(there.every(b => !b[1]), 'One is left out already');
    must(String(here()) === String(before), 'Something was copied');
    const at = () => page.evaluate(() => Boolean(document.activeElement?.closest('.shelf'))); must(await at(), 'The shelf has not the keyboard');
    // Drawn again, for a theme that came or colours that did, it hears you at once: a moment later is too late for a key you press now.
    const [kept, hears] = await page.evaluate(async () => {
      const { redraw } = await import('/ui/js/router.js'), press = key => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })), hand = () => document.querySelector('.lib-title')?.textContent;
      redraw(); const kept = Boolean(document.activeElement?.closest('.shelf')); press('End'); const last = hand(); press('Home'); return [kept, `${last}, ${hand()}`];
    });
    must(kept, 'Drawn again, the shelf has lost the keyboard'); must(hears === 'Salt Notes, Harbour Light', 'Drawn again, End and Home lead to: ' + hears); must(await at(), 'The shelf has lost the keyboard a moment later');
  });

  await runner.check('what is here, and what cannot be read and why, are seen too', async () => {
    await choose('Which books', 'Here already'); await until(() => document.querySelector('.lib-title')?.textContent === 'The Northern Soundings');
    must(await word('Read').count() === 1, 'The one that is here cannot be opened');
    await choose('Which books', 'Cannot be read'); await until(() => document.querySelectorAll('.shelf [role=option]').length === 2);
    const why = {}; for (let i = 0; i < 2; i++) { why[await page.locator('.lib-title').textContent()] = await page.locator('.lib-of').textContent(); await page.keyboard.press('ArrowRight'); }
    must(why['Old Reader Book'] === 'Only in LIT, which cannot be read here' && why['Lost Pages'] === 'Its file is not in the Calibre library', JSON.stringify(why));
    must((await shelf()).every(b => b[1]), 'They look like books that will come');
  });

  await runner.check('one is left out and taken again, and a series at once, in every kind of shelf', async () => {
    for (const theme of ['mordant', 'tacet', 'lucubration']) {
      await open(theme); await lookInside(library); await main('Bring in 3 books');
      await page.keyboard.press('End'); await page.keyboard.press('Space'); await main('Bring in 2 books');
      const said = await page.locator('.shelf [aria-selected=true]').first().getAttribute('aria-description'); must(/^left out/.test(said), `${theme} says of it: ${said}`);
      await page.keyboard.press('Space'); await main('Bring in 3 books'); await page.keyboard.press('Space'); await main('Bring in 2 books'); // at once: it is no typing
      await word('Bring it in').click(); await main('Bring in 3 books');
      await choose('Order', 'by series'); await page.locator('.shelf').focus(); await page.keyboard.press('Home');
      await word('Leave out the series').click(); await main('Bring in 1 book');
      const out = (await shelf()).filter(b => b[1]).map(b => b[0]);
      must(String(out) === 'Harbour Light,Tide Bell', `${theme} draws these as left out: ${out}`);
    }
  });

  await runner.check('books that are on their way already are not offered again', async () => {
    const at = '**/api/import/calibre/dry-run';
    await page.route(at, async route => { const answer = await route.fetch(), told = await answer.json(); for (const b of told.books) if (/^(Tide Bell|Salt Notes)$/.test(b.title)) b.state = 'coming'; await route.fulfill({ response: answer, json: told }); });
    await open(); await lookInside(library); await main('Bring in 1 book');
    await choose('Which books', 'On their way'); await until(() => document.querySelectorAll('.shelf [role=option]').length === 2);
    must((await shelf()).every(b => !b[1]), 'They are drawn as left out');
    must(/^on its way/.test(await page.locator('.shelf [aria-selected=true]').first().getAttribute('aria-description')), 'It does not say that it is on its way');
    must(!/cannot be read|no file/.test(await page.locator('.lib-of').textContent()), 'It says that it cannot be read');
    await page.unroute(at);
    await open('lucubration'); await lookInside(library); await main('Bring in 3 books');
    await choose('Order', 'by series'); await page.locator('.shelf').focus(); await page.keyboard.press('Home'); await word('Leave out the series').click(); await main('Bring in 1 book'); // as the next one finds it
  });

  await runner.check('it stays as you left it when you look at something else', async () => {
    await page.evaluate(() => { location.hash = '#library'; }); await until(() => document.querySelector('.lib-title')?.textContent === 'The Northern Soundings');
    await page.goBack(); await main('Bring in 1 book');
  });

  await runner.check('a book that comes from elsewhere meanwhile does not take you away from it', async () => {
    await page.locator('.lib-picker').first().setInputFiles({ name: 'other.epub', mimeType: 'application/epub+zip', buffer: createSampleEpub({ title: 'Another Shore', author: 'Ida Voss', year: '1900', chapters: [{ title: 'Chapter I', body: ['Nothing of this was in Calibre.'] }] }) });
    await comes(() => page.evaluate(async () => /another-shore/.test((await import('/ui/js/store.js')).store.get('libSel')))); // it has come, and is the one in hand in the Library
    const left = await within(page, 1000, () => location.hash !== '#library/calibre');
    must(!left && await page.locator('.lib-go .primary').textContent() === 'Bring in 1 book', 'The choice is gone');
  });

  await runner.check('the ones you took come, and the ones you left out do not', async () => {
    await word('Bring it in').click(); await main('Bring in 2 books');
    await page.locator('.lib-go .primary').click();
    await until(() => location.hash === '#library' && document.querySelectorAll('.shelf [role=option]').length === 4);
    must(String((await shelf()).map(b => b[0]).sort()) === 'Another Shore,Harbour Light,Salt Notes,The Northern Soundings', 'On the shelf: ' + await shelf());
    must(here().length === before.length + 3, 'In the archive: ' + here());
    must(fs.existsSync(path.join(library, 'Clara Fenwick', 'Harbour Light (1)', 'Harbour Light - Clara Fenwick.epub')), 'Calibre has lost a file');
  });

  await runner.check('a book stands there in the colour it has once it is here', async () => {
    const ask = async (at, body) => (await fetch(srv.baseUrl + at, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + srv.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
    const { colours } = await ask('/api/import/calibre/colours', { folder: library, ids: [1, 3] }), told = (await ask('/api/import/calibre/dry-run', { folder: library })).books;
    const real = name => JSON.parse(fs.readFileSync(path.join(books, here().find(id => id.includes(name)), 'meta.json'), 'utf8'));
    const [light, salt] = [real('harbour'), real('salt')];
    must(colours[1] && colours[1] === light.spineColor, `From its cover: ${colours[1]}, and here it is ${light.spineColor}`);
    must(!colours[3] && told.find(b => b.id === 3).spineColor === salt.spineColor, `Without a cover: ${told.find(b => b.id === 3).spineColor}, and here it is ${salt.spineColor}`);
  });

  await runner.check('what you marked in Calibre since comes for a book that is here already', async () => {
    const db = new DatabaseSync(path.join(library, 'metadata.db')), mark = (id, text) => db.prepare("INSERT INTO annotations (book, annot_type, annot_data) VALUES (?, 'highlight', ?)").run(id, JSON.stringify({ type: 'highlight', uuid: 'u' + id, highlighted_text: text, timestamp: '2024-03-05T21:14:09.000Z' }));
    mark(1, 'there is no other like it'); db.close();
    await open(); await lookInside(library); await main('Bring in 1 book and 1 highlight');
    await page.getByRole('button', { name: 'None' }).click(); await main('Bring in 1 highlight');
    await choose('Which books', 'Here already'); await page.locator('.shelf').focus(); await page.keyboard.press('Home');
    for (let i = 0; i < 3 && !/^Harbour Light/.test(await page.locator('.lib-title').textContent()); i++) await page.keyboard.press('ArrowRight');
    must(/ · 1 new highlight$/.test(await page.locator('.lib-of').textContent()), 'Of the book it says: ' + await page.locator('.lib-of').textContent());
    await page.locator('.lib-go .primary').click(); await until(() => location.hash === '#library');
    const notes = path.join(srv.archiveDir, 'notes'), all = () => (fs.existsSync(notes) ? fs.readdirSync(notes) : []).map(n => fs.readFileSync(path.join(notes, n), 'utf8')).join('');
    await comes(() => all().includes('there is no other like it'));
    must(!here().some(id => id.includes('tide')), 'The book that was left out came');
    await open(); await lookInside(library); await main('Bring in 1 book');
  });

  await runner.check('many say how many are left, and go on when the app was closed half way', async () => {
    await open(); await lookInside(path.join(dir, 'Many')); await main('Bring in 24 books');
    await page.getByRole('button', { name: 'None' }).focus(); await page.keyboard.press('Space'); await main('Bring in'); // Space presses the button you are on, not the book in hand
    await page.getByRole('button', { name: 'All', exact: true }).click(); await main('Bring in 24 books');
    const was = here().length; await page.locator('.lib-go .primary').click();
    await until(() => /^Adding, \d+ left/.test(document.querySelector('.adding')?.textContent));
    await comes(() => here().length >= was + 2);
    await srv.stop(false); const then = here().length; must(then < was + 24, 'They were all there before it closed'); // counted while it is closed: once it is open again it goes on at once
    srv = await startRealServer({ archiveDir: srv.archiveDir, port: srv.port }); await authenticateContext(ctx, srv);
    await open(); await Promise.race([until(() => /^Adding, \d+ left/.test(document.querySelector('.adding')?.textContent)), comes(() => here().length === was + 24)]);
    for (const end = Date.now() + 4 * ms; here().length < was + 24 && Date.now() < end;) await page.waitForTimeout(200);
    must(here().length === was + 24, `${here().length - was} of 24 came`);
  });

  await runner.check('no errors on the page', async () => { must(!errors.length, errors.join(' | ')); });
  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true); // the archive made above, also after it was opened again
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
