#!/usr/bin/env node
// One chapter of a novel by itself: from the keyboard in the Studio and out of the list on Export, with the number it has in
// the whole and without the pages at the front of a book. Export keeps the chapter you were writing in one press away.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { buildBook } from '../server/export/pdf.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, launchBrowser, patient } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [];
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-one-chapter-')), MS = 'ms-lamp', at = path.join(dir, 'manuscripts', MS);
await ensureArchiveLayout(dir); await fs.mkdir(at, { recursive: true });
const NAMES = ['Dusk', 'The Glass', '', 'Of Lamps in Paint; in Brass; in Wood; in Sheet-Iron; in Stone', 'Morning'], words = (n) => Array.from({ length: 30 }, (_, i) => `In chapter ${n} the keeper wrote down the hour, the wind and the oil, line ${i + 1}.`).join(' ');
// The numbers are not the places: the third chapter was written last and is number 9.
const NS = [1, 2, 9, 4, 5], chapters = NAMES.map((title, i) => ({ id: `${MS}/0${NS[i]}`, n: NS[i], title, part: i < 2 ? 1 : 2, file: `0${NS[i]}.md` }));
for (const c of chapters) await fs.writeFile(path.join(at, c.file), Array(4).fill(words(c.n)).join('\n\n') + '\n');
await atomicWriteJson(path.join(at, 'manuscript.json'), { id: MS, title: 'The Lamp Room', kind: 'novel', parts: [{ n: 1, title: 'Before' }, { n: 2, title: 'After' }], chapters });

const srv = await startServer({ archiveDir: dir, port: 0 }), base = `http://${srv.host}:${srv.port}`, headers = { 'X-Alexandria-Token': srv.token, 'content-type': 'application/json' };
const save = (body) => fetch(`${base}/api/export/manuscript/${MS}`, { method: 'POST', headers, body: JSON.stringify(body) });
const browser = await launchBrowser();
try {
  await check('a chapter by itself has its own number, and no pages of a book before it', async () => {
    const { html, ms } = await buildBook(dir, MS, { chapterNumbers: [9] }), kinds = [...html.matchAll(/<section data-kind="([^"]+)"/g)].map((m) => m[1]);
    equal([ms.chapters.map((c) => c.n), kinds, /Chapter III</.test(html)], [[9], ['chapter'], true], 'The third chapter');
    const two = await buildBook(dir, MS, { chapterNumbers: [9, 4] }); equal([...two.html.matchAll(/<section data-kind="([^"]+)"/g)].map((m) => m[1]), ['half-title', 'title-page', 'colophon', 'contents', 'part', 'chapter', 'chapter'], 'Two of them are a book');
  });

  await check('its file is called by it, in every form, and a chapter that is not there is said to be missing', async () => {
    for (const [format, name] of [['docx', 'the-lamp-room-the-glass.docx'], ['epub', 'the-lamp-room-the-glass.epub'], ['markdown', 'the-lamp-room-the-glass.md']]) {
      const r = await save({ format, chapterNumbers: [2] }); equal([r.status, /filename="([^"]+)"/.exec(r.headers.get('content-disposition'))?.[1]], [200, name], format);
    }
    const names = async (format, inside) => { const zip = new AdmZip(Buffer.from(await (await save({ format, chapterNumbers: [2] })).arrayBuffer())); return zip.getEntries().filter((e) => inside.test(e.entryName)).map((e) => [e.entryName, zip.readAsText(e)]); };
    equal((await names('epub', /\.xhtml$/)).map(([n]) => n.split('/').pop()).filter((n) => /title|part/.test(n)), [], 'No page before it in an e-book'); const [[, word]] = await names('docx', /word\/document\.xml$/); equal([word.includes('Before<'), /In chapter 2 /.test(word)], [false, true], 'nor in Word');
    await fs.mkdir(path.join(dir, 'manuscripts/ms-long')); await fs.writeFile(path.join(dir, 'manuscripts/ms-long/1.md'), 'One.\n'); await fs.writeFile(path.join(dir, 'manuscripts/ms-long/2.md'), 'Two.\n'); await atomicWriteJson(path.join(dir, 'manuscripts/ms-long/manuscript.json'), { id: 'ms-long', title: 'A True Account of the Keeper of the Lamp and of All That He Saw from It', chapters: [{ n: 1, title: 'Dusk', file: '1.md' }, { n: 2, title: 'Morning', file: '2.md' }] });
    const r = await fetch(`${base}/api/export/manuscript/ms-long`, { method: 'POST', headers, body: JSON.stringify({ format: 'markdown', chapterNumbers: [2] }) }); equal(/-morning\.md"/.test(r.headers.get('content-disposition')), true, 'Under a long title the chapter is still named');
    equal([(await save({ format: 'markdown', chapterNumbers: [7] })).status, (await save({ format: 'markdown', chapterNumbers: 'all' })).status], [404, 400], 'No such chapter');
    const whole = await (await save({ format: 'markdown' })).text(); equal(NS.every((n) => whole.includes(`In chapter ${n} `)), true, 'Without it, the whole');
  });

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, { baseUrl: base, token: srv.token });
  const p = await context.newPage(); p.setDefaultTimeout(patient(15000)); p.on('pageerror', (e) => errors.push(e.message));
  const pages = async (which) => { await p.waitForFunction((which) => new RegExp(which).test(document.querySelector('.press-where')?.textContent || '') && !document.querySelector('.press-frame.coming'), which); return p.locator('.press-asks .menu-word > button').first().innerText().then((x) => x.replace(/\s+/g, ' ')); };
  const studio = async (n) => { await p.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint#studio/${MS}/${n}`); await p.waitForSelector('.cm-content:focus'); };

  await check('Ctrl P in the Studio opens the chapter you are in, and All brings the whole with a way back to that chapter', async () => {
    await studio('04'); await p.keyboard.press('Control+p'); await pages('Of Lamps');
    equal([await p.locator('.press-no').innerText(), await p.evaluate(() => { const b = document.querySelector('.press-ask.one button'); return b.getBoundingClientRect().height < 40; })], ['1 of 5', true], 'Its pages, and its long name on one line');
    await p.locator('.press-ask.one button').click(); await p.getByRole('menuitemradio', { name: 'All', exact: true }).click();
    await p.waitForFunction(() => /of (\d+)/.exec(document.querySelector('.press-no').textContent)?.[1] > 9); await p.click('.press-return'); equal(await pages('Of Lamps'), 'Chapters: All', 'What is chosen');
  });

  await check('what you wrote last is on the pages, also when you ask for them in the same breath', async () => {
    await studio('05'); await p.route('**/api/manuscripts/*/draft', async (r) => { if (r.request().method() === 'PUT') await new Promise((go) => setTimeout(go, 700)); await r.continue(); });
    await p.keyboard.type('Zebras. '); await p.keyboard.press('Control+p'); await pages('Morning'); const seen = await p.evaluate(() => document.querySelector('.press-frame').contentDocument.body.textContent.replaceAll('\u00ad', '').includes('Zebras')); equal(seen, true, 'The first words'); await p.unroute('**/api/manuscripts/*/draft');
  });

  await check('Ctrl E opens the whole at the beginning, and a chapter chosen there is what Save saves', async () => {
    await studio('02'); await p.keyboard.press('Control+e'); await p.waitForSelector('.press-return'); equal(await p.locator('.press-track').getAttribute('aria-valuenow'), '1', 'the beginning'); await p.click('.press-return'); equal(await pages('The Glass'), 'Chapters: All', 'What is chosen');
    await p.locator('.press-ask.one button').click(); await p.getByRole('menuitemradio', { name: 'Chapter 3', exact: true }).click(); await p.waitForFunction(() => /of [1-9]$/.test(document.querySelector(".press-no").textContent));
    const asked = p.waitForRequest((r) => r.method() === 'POST' && r.url().includes('/api/export/manuscript/')); await p.route('**/api/export/manuscript/**', (r) => r.fulfill({ status: 200, body: 'x' })); await p.getByRole('button', { name: 'Save', exact: true }).click();
    equal(JSON.parse((await asked).postData()).chapterNumbers, [9], 'What is saved');
  });
  if (errors.length) console.log('FAIL the page raised errors: ' + errors.join(' | '));
} finally { await browser.close(); await srv.close(); await fs.rm(dir, { recursive: true, force: true }); }
process.exit(finish() || errors.length ? 1 : 0);
