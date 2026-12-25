#!/usr/bin/env node
// Every shape a book's block can take is drawn, and a mark across indented verse keeps the poet's lines.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, createRunner, authenticateContext, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const res = await fetch(`${srv.baseUrl}/api/import`, { method: 'POST', headers: { 'content-type': 'application/epub+zip', 'x-filename': 'shapes.epub', ...srv.headers }, body: createSampleEpub() });
  if (!res.ok) throw new Error('import failed: ' + res.status);
  const books = path.join(srv.archiveDir, 'books'), book = fs.readdirSync(books)[0], dir = path.join(books, book, 'text');
  const file = path.join(dir, fs.readdirSync(dir).sort()[0]), text = JSON.parse(fs.readFileSync(file, 'utf8')), id = n => `${text.id}:${n}`;
  text.blocks = [
    { id: id(1), kind: 'h', level: 3, text: 'A smaller heading' },
    { id: id(2), kind: 'p', text: 'Once a LIGHT was lit.', dropcap: { chars: 1 }, sc: [[7, 12]], strong: [[13, 16]], em: [[17, 20]], refs: [{ at: 21, id: 'fn1', mark: '1' }] },
    { id: id(3), kind: 'verse', lines: [{ text: 'Out of the dark' }, { text: 'the lamp', indent: 2 }, { text: 'the lamp again', indent: 1 }] },
    { id: id(4), kind: 'quote', text: 'All is well.', attribution: 'The keeper' },
    { id: id(5), kind: 'letter', text: 'Dear Clara,' },
    { id: id(6), kind: 'table', caption: 'Soundings', headers: [['Day', 'Depth']], rows: [['Monday', '4']] },
    { id: id(7), kind: 'break', text: '' },
    { id: id(8), kind: 'p', strong: null, em: null, refs: null, text: 'שלום', dir: 'rtl', lang: 'he' },
    { id: id(9), kind: 'image', src: 'assets/chart.png', alt: 'A chart', caption: 'The chart' },
  ];
  fs.writeFileSync(file, JSON.stringify(text)); fs.mkdirSync(path.join(books, book, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(books, book, 'assets', 'chart.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(page.context(), srv);
  page.on('pageerror', e => errors.push(e.message));
  const open = async () => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html#reader/${text.id}`); await page.waitForSelector('.book .blk.table'); };
  await open();

  await runner.check('each block is drawn as what it is', async () => {
    const missing = await page.evaluate(() => ['h3.blk-h', '.sc', '.blk strong', '.blk em', '.fnref[data-note="fn1"]', '.stanza .line + .line[style*="--in"]',
      'blockquote .attribution', '.blk.letter', '.blk.table th', '.blk.table td', '.blk.break[role=separator]', '.blk[dir=rtl][lang=he]', '.blk.plate figcaption'].filter(s => !document.querySelector('.column ' + s)));
    if (missing.length) throw new Error('Not drawn: ' + missing.join(', '));
    const out = await page.evaluate(() => [...document.querySelectorAll('.column .fnref')].filter(x => ['fnref', 'fnref snug', 'fnref also'].some(c => { const was = x.className; x.className = c; const how = getComputedStyle(x).display; x.className = was; return how !== 'inline'; })).map(x => x.textContent));
    if (out.length) throw new Error('A note’s number does not stand in its line: ' + out.join(', '));
    const room = await page.evaluate(() => { const v = document.querySelector('.column .stanza'), r = (e) => e.getBoundingClientRect(), last = r(v.lastElementChild).bottom, z = v.currentCSSZoom || 1; return [r(v).top - r(v.previousElementSibling).bottom, parseFloat(getComputedStyle(v).marginBottom) * z, last - r(v).bottom].map(Math.round); });
    if (room[0] < 20 || Math.abs(room[0] - room[1]) > 1) throw new Error('As much room over verse in prose as under it: ' + room);
  });

  await runner.check('a picture of the book is brought', () => page.waitForFunction(() => document.querySelector('.blk.plate img').naturalWidth > 0, null, { timeout: 5000 }));

  await runner.check('a mark over two indented lines is kept with its line break, and shown on both', async () => {
    await page.evaluate(async () => {
      const lines = document.querySelectorAll('.stanza .line'), r = document.createRange();
      lines[1].scrollIntoView({ block: 'center' }); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));   // the name of the chapter takes much of the window
      r.setStart(lines[1].firstChild, 4); r.setEnd(lines[2].firstChild, 8);
      getSelection().removeAllRanges(); getSelection().addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await page.keyboard.press('m');
    const notes = path.join(srv.archiveDir, 'notes', book + '.jsonl');
    await waitForCondition(() => fs.existsSync(notes), 'The mark was not saved', 10000);
    const a = JSON.parse(fs.readFileSync(notes, 'utf8').trim().split('\n').pop());
    if (a.quote !== 'lamp\nthe lamp' || a.start !== 20 || a.end !== 33) throw new Error('Saved as ' + JSON.stringify([a.quote, a.start, a.end]));
    await open();
    const shown = await page.evaluate(() => [...document.querySelectorAll('.stanza .line')].map(l => l.querySelector('mark')?.textContent || ''));
    if (shown.join('|') !== '|lamp|the lamp') throw new Error('Shown as ' + shown.join('|'));
  });
  await runner.check('in Settings a verse that turns over is still one verse', async () => {
    text.blocks = [{ id: id(1), kind: 'verse', lines: [{ text: 'Out of the dark' }, { text: 'the lamp, and after the lamp the long low line of the coast that nobody had looked for' }, { text: 'the lamp again' }] }];
    fs.writeFileSync(file, JSON.stringify(text)); await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html#settings/look`); await page.waitForSelector('.look[aria-checked=true] .look-words > span');
    const lefts = await page.evaluate(() => [...document.querySelectorAll('.look[aria-checked=true] .look-words > span')].map(l => { const r = document.createRange(); r.selectNodeContents(l); return [...new Set([...r.getClientRects()].map(x => Math.round(x.left)))]; }));
    if (lefts.length !== 3 || lefts[0].length !== 1 || lefts[2][0] !== lefts[0][0] || lefts[1].length !== 2 || lefts[1][0] !== lefts[0][0] || lefts[1][1] <= lefts[0][0]) throw new Error('its lines begin at ' + JSON.stringify(lefts));
  });
  await runner.check('the words in Settings stand as they stand in the book: a gap between two stanzas, verse from the right, prose in one edge', async () => {
    const shown = async (block) => {
      text.blocks = [{ id: id(1), ...block }]; fs.writeFileSync(file, JSON.stringify(text)); await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html#settings/look`); await page.waitForSelector('.look[aria-checked=true] .look-words > span');
      return page.evaluate(() => { const all = [...document.querySelectorAll('.look[aria-checked=true] .look-words > span')], edge = all[0].parentNode.getBoundingClientRect(); return all.map(l => { const r = document.createRange(); r.selectNodeContents(l); const row = [...r.getClientRects()].filter(x => x.width > 1); return { tall: Math.round(l.getBoundingClientRect().height), left: row.map(x => Math.round(x.left - edge.left)), right: row.map(x => Math.round(edge.right - x.right)) }; }); });
    };
    const said = (what, got) => { throw new Error(what + ' ' + JSON.stringify(got)); };
    const two = await shown({ kind: 'verse', lines: [{ text: 'Out of the dark' }, { text: '' }, { text: 'the lamp again' }] });
    if (two.length !== 3 || !(two[1].tall >= 6 && two[1].tall < two[0].tall)) said('two stanzas', two);
    const right = await shown({ kind: 'verse', lines: [{ text: 'في الليل' }, { text: 'المصباح ثم المصباح وبعد المصباح خط الساحل الطويل المنخفض الذي لم يبحث عنه أحد من قبل ولا من بعد حتى جاء الصباح ومعه السفن' }] });
    if (right[0].right[0] !== 0 || right[1].right.length < 2 || right[1].right[0] !== 0 || right[1].right[1] <= 0) said('from the right', right);
    const prose = await shown({ kind: 'p', text: 'The lamp was lit before the boats were in, and nobody asked who had lit it.\nIt burned all night, and in the morning it was still burning, though the sun stood on the water and every boat but one was home, and the children had been sent to school.' });
    if (prose.length !== 2 || prose.some(l => l.left.some(x => x !== 0))) said('prose', prose);
  });
  await runner.check('after the book you read last is gone, the themes in Settings still have words', async () => {
    await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html#settings/look`); await page.waitForSelector('.look[aria-checked=true] .look-words > span');
    await page.route('**/api/texts/**', r => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"Chapter not found."}' }));
    await page.reload(); await page.waitForFunction(() => /^Midway upon/.test(document.querySelector('.look[aria-checked=true] .look-words')?.textContent)); await page.unrouteAll();
  });

  await runner.check('no page errors', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
