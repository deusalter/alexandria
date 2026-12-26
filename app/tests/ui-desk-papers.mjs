#!/usr/bin/env node
// A paper that came with a list from Zotero: it opens in the Reader, and it is one source with the same file in the Library.
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';
import { lines, typed } from './helpers/typed-pdf.mjs';
import { equal, ok } from './helpers/bare.mjs';

const runner = createRunner(), srv = await startRealServer(), browser = await launchBrowser(), pageErrors = [];
const call = async (method, at, body, headers = {}) => { const r = await fetch(srv.baseUrl + at, { method, headers: { ...srv.headers, ...(Buffer.isBuffer(body) ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body) }), got = await r.json(); if (!r.ok) throw new Error(`${at}: ${got.error}`); return got; };
const paper = (title, author, says) => typed([lines([title, author, '', ...Array.from({ length: 14 }, (_, i) => `${says} in the year of the tide, line ${i + 1}.`)])], { title, author });
const tide = paper('On the Keeping of Tide Tables', 'Marta Vela Ruiz', 'The harbour master wrote it down'), salt = paper('Salt and Memory', 'Ada Wick', 'The salt was weighed again');
const entry = (key, title, author, file) => `@article{${key},\n title={{${title}}},\n author={${author}},\n journal={Harbour Studies},\n volume={4},\n year={2019},\n pages={41--58},\n file={Full Text:files/${file}:application/pdf}\n}\n`;
const zip = (() => { const z = new AdmZip(); z.addFile('lib/lib.bib', Buffer.from(entry('vela2019', 'On the Keeping of Tide Tables', 'Vela Ruiz, Marta', '1/tide.pdf') + entry('wick2019', 'Salt and Memory', 'Wick, Ada', '2/salt.pdf'))); z.addFile('lib/files/1/tide.pdf', tide); z.addFile('lib/files/2/salt.pdf', salt); return z.toBuffer(); })();
const bring = () => call('POST', '/api/scholar/import?onDuplicate=complete', zip, { 'Content-Type': 'application/zip' });
const sources = async () => (await call('GET', '/api/scholar/sources')).sources, titled = async (t) => (await sources()).filter((s) => s.title.startsWith(t));
const { work } = await call('POST', '/api/import', tide, { 'x-filename': 'download (3).pdf' });

try {
  await runner.check('a paper cited before the list came is that entry: it keeps its key and what you wrote, and has the journal, the year and the name as the list says them', async () => {
    const { source } = await call('POST', `/api/works/${work.id}/source`, {});
    await call('PATCH', `/api/scholar/sources/${source.id}`, { note: 'Read twice.' });
    await bring();
    const [one, ...more] = await titled('On the Keeping');
    equal(more.length, 0); equal(one.id, source.id); equal(one['citation-key'], 'vela2019'); equal(one.type, 'article-journal'); equal(one['container-title'], 'Harbour Studies');
    equal(one.author[0].family, 'Vela Ruiz'); equal(one.issued['date-parts'][0][0], 2019); equal(one.note, 'Read twice.'); equal(one['x-alexandria'].workId, work.id); equal(one['x-alexandria'].attachments.length, 1);
    const again = await bring(); equal(again.imported.length, 0); equal((await sources()).length, 2);
  });
  await runner.check('two chapters with the file of their volume leave the volume as you corrected and cited it, and so does an entry that says something else of the file', async () => {
    const volume = paper('Scan 4', 'Nobody', 'The river was measured'), { work: river } = await call('POST', '/api/import', volume, { 'x-filename': 'scan4.pdf' });
    await call('PATCH', `/api/works/${river.id}`, { title: 'River Essays', author: 'Edna Tor', year: 1950 }); const { source } = await call('POST', `/api/works/${river.id}/source`, {});
    const bringing = async (...said) => { const z = new AdmZip(); z.addFile('l/l.bib', Buffer.from(said.map(([k, t, a]) => entry(k, t, a, '1/v.pdf')).join(''))); z.addFile('l/files/1/v.pdf', volume); await call('POST', '/api/scholar/import?onDuplicate=complete', z.toBuffer(), { 'Content-Type': 'application/zip' }); };
    await bringing(['mud', 'Mud', 'Alba, Ana'], ['fish', 'Fish', 'Brown, Bob']); await bringing(['other', 'River Papers', 'Tor, Edna']); await bringing(['later', 'River Essays', 'Tor, Edna']); // the last says 2019
    const now = await sources(); equal(JSON.stringify(now.find((s) => s.id === source.id)), JSON.stringify(source)); equal(now.filter((s) => s['x-alexandria'].workId === river.id).length, 1);
    // Read at a chapter opens the volume, which goes on being cited as itself.
    equal((await call('POST', '/api/scholar/sources/mud/read', {})).workId, river.id); equal((await call('POST', `/api/works/${river.id}/source`, {})).source.id, source.id);
    // Where both say the same, the kind and the name that you set yourself stay too, and what is missing comes.
    await call('PATCH', `/api/scholar/sources/${source.id}`, { type: 'report', issued: null, author: [{ literal: 'Edna Tor' }] }); await bringing(['same', 'River Essays', 'Tor, Edna']);
    const kept = (await sources()).find((s) => s.id === source.id); equal(kept.type, 'report'); equal(kept.author[0].literal, 'Edna Tor'); equal(kept['container-title'], 'Harbour Studies');
    // A list that does not say what kind of work it is takes the kind from nothing.
    const z = new AdmZip(); z.addFile('l/l.bib', Buffer.from(entry('vague', 'River Essays', 'Tor, Edna', '1/v.pdf').replace('@article', '@misc'))); z.addFile('l/files/1/v.pdf', volume); const book = await call('POST', `/api/works/${river.id}/source`, {});
    await call('DELETE', `/api/scholar/sources/${book.source.id}`); const { source: anew } = await call('POST', `/api/works/${river.id}/source`, {}); await call('PATCH', `/api/scholar/sources/${anew.id}`, { issued: null });
    await call('POST', '/api/scholar/import?onDuplicate=complete', z.toBuffer(), { 'Content-Type': 'application/zip' }); const one = (await sources()).find((s) => s.id === anew.id); equal(one.type, anew.type); equal(one['citation-key'], 'vague'); equal(anew.id, source.id);
    for (const s of now) if (['mud', 'fish', 'other', 'later', source.id].includes(s.id)) await call('DELETE', `/api/scholar/sources/${s.id}`); await call('DELETE', `/api/works/${river.id}`);
  });
  await runner.check('a list that comes after the book is tied to it, and quoting from the book makes no second source', async () => {
    for (const s of await sources()) await call('DELETE', `/api/scholar/sources/${s.id}`);
    await bring(); const [one] = await titled('On the Keeping'); equal(one['x-alexandria'].workId, work.id);
    equal((await call('POST', `/api/works/${work.id}/source`, {})).source.id, one.id); equal((await sources()).length, 2);
  });
  await runner.check('the other way about too: the book comes when its entry is here', async () => {
    const [one] = await titled('On the Keeping'); await call('PATCH', `/api/scholar/sources/${one.id}`, { workId: null }); await call('DELETE', `/api/works/${work.id}`);
    await call('POST', '/api/import/queue?name=again.pdf', tide);
    const s = await waitForCondition(async () => { const [x] = await titled('On the Keeping'); return x['x-alexandria'].workId ? x : null; }, 'the book is tied to its entry', 15000);
    ok(fs.existsSync(path.join(srv.archiveDir, 'books', s['x-alexandria'].workId, 'meta.json')), 'tied to no book');
  });

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); page.on('pageerror', (e) => pageErrors.push(e.message)); await authenticateContext(page.context(), srv);
  await runner.check('Read at an entry puts its paper among your books, under the name the list gives it, and opens it; the second time it is the same book', async () => {
    const [salty] = await titled('Salt'); ok(!salty['x-alexandria'].workId);
    for (let i = 0; i < 2; i++) {
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint#sources/${salty.id}`); await page.click('.src-open button:text-is("Read")');
      await page.waitForURL(/#reader\//); await page.waitForSelector('.book .blk >> text=The salt was weighed again');
      const books = (await call('GET', '/api/corpus.json')).works.filter((w) => w.title === 'Salt and Memory'); equal(books.length, 1); equal(books[0].author, 'Ada Wick'); equal(books[0].year, 2019);
      await page.goto('about:blank');
    }
  });
  await runner.check('a paper that prints no numbers has the pages of its journal when it has as many, and else its own', async () => {
    const sheet = (n) => lines(['The buoys were counted once more', ...Array.from({ length: 12 }, (_, i) => `on day ${n}, and the sum was the same as before, line ${i}`)]);
    const buoys = (title) => typed([sheet('one'), sheet('two'), sheet('three')], { title }), z = new AdmZip(), said = { 'Three Buoys': 'pp. 304-6', 'Three Buoys More': '10--19', 'Three Buoys Numbered': '304--306' };
    const headed = typed(['one', 'two', 'three'].map((n, i) => [...sheet(n), [i % 2 ? `${12 + i} The Buoys` : `Counted Again ${12 + i}`, 60, 30]]), { title: 'Three Buoys Numbered' });
    z.addFile('l/l.bib', Buffer.from(Object.entries(said).map(([t, p], i) => entry('buoy' + i, t, 'Orne, Jo', `${i}/b.pdf`).replace('41--58', p)).join(''))); Object.keys(said).forEach((t, i) => z.addFile(`l/files/${i}/b.pdf`, i === 2 ? headed : buoys(t)));
    await call('POST', '/api/scholar/import?onDuplicate=complete', z.toBuffer(), { 'Content-Type': 'application/zip' });
    for (const [key, page] of [['buoy0', '305'], ['buoy1', '2'], ['buoy2', '2']]) {
      const { workId } = await call('POST', `/api/scholar/sources/${key}/read`, {}), dir = path.join(srv.archiveDir, 'books', workId, 'text'), blocks = fs.readdirSync(dir).flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).blocks);
      const block = blocks.find((b) => b.text.includes('on day two')), at = block.text.indexOf('on day two');
      equal((block.pageBreaks || []).filter((x) => x.offset <= at).at(-1)?.pageLabel ?? block.pageLabel, page); // what a quotation from there is cited by
    }
  });
  await runner.check('a paper whose book you took out of the Library is put there again by Read', async () => {
    const [salty] = await titled('Salt'); await call('DELETE', `/api/works/${salty['x-alexandria'].workId}`);
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#sources/${salty.id}`); await page.click('.src-open button:text-is("Read")'); await page.waitForSelector('.book .blk >> text=The salt was weighed again'); await page.goto('about:blank');
  });
  await runner.check('and from a citation in what you write', async () => {
    const [salty] = await titled('Salt'); await call('DELETE', `/api/works/${salty['x-alexandria'].workId}`); await call('PATCH', `/api/scholar/sources/${salty.id}`, { workId: null });
    const { manuscript } = await call('POST', '/api/manuscripts', { title: 'Brine', kind: 'essay' }); await call('PUT', `/api/manuscripts/${manuscript.id}/chapters/1`, { title: 'Brine', text: `It was weighed twice [@${salty.id}, 41].` });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#studio/${manuscript.id}/01`); await page.click('.ed-cite'); await page.click('.cite-acts button:text-is("Read"), .cite-foot button:text-is("Read")');
    await page.waitForSelector('text=The salt was weighed again'); ok((await page.locator('.cm-content').innerText()).includes('It was weighed twice'), 'the writing is gone'); ok((await titled('Salt'))[0]['x-alexandria'].workId);
  });
  await runner.check('a file that cannot be read is said, and changes nothing', async () => {
    const { source } = await call('POST', '/api/scholar/sources', { type: 'book', title: 'No File' });
    const r = await fetch(`${srv.baseUrl}/api/scholar/sources/${source.id}/read`, { method: 'POST', headers: srv.headers }); equal(r.status, 404);
  });
  await runner.check('no script failed', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
