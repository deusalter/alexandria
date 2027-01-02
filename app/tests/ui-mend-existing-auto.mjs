#!/usr/bin/env node
// End-to-end check for automatic background scan-hyphen mending:
// - an open book in a Reader waits until closed, then mends by itself;
// - Reader, Marks/Daybook, Book page, Search, Word lookup, Copy, and Listening all see whole words;
// - Logic notation ("p ∧ ¬ q", "¬ p", "A ¬B") and user notes stay untouched;
// - Only the book's own page shows one quiet signed line with Step back;
// - A book the person stepped back is never mended again by itself on restart.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { isBookOpenInReader } from '../server/routes/reading.mjs';
import { putState } from '../server/writes.mjs';
import { authenticateContext, createRunner, launchBrowser, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-mend-auto-'));
const archiveDir = path.join(root, 'archive');
const workId = 'w-lantern';
const textId = 't-lantern-1';

const b1Orig = 'Wait\u00AC ing, fanning themselves by the harbour wall while waiting for the evening bell.';
const b2Orig = 'A warm\u00AD ing lantern burned near the wait- ing boatman on the stone quay.';
const b3Orig = 'In logic class we wrote p \u2227 \u00AC q, \u00AC p, and A \u00ACB without changing a mark.';

let srv = null;
let browser = null;

async function seedInventedBook() {
  const bookDir = path.join(archiveDir, 'books', workId);
  await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });
  await fs.mkdir(path.join(archiveDir, 'notes'), { recursive: true });
  await fs.mkdir(path.join(archiveDir, '.trash'), { recursive: true });
  await fs.writeFile(path.join(bookDir, 'source.txt'), `${b1Orig}\n\n${b2Orig}\n\n${b3Orig}\n`, 'utf8');
  const ch = {
    id: textId,
    title: 'Chapter I',
    form: 'prose',
    words: 42,
    chars: b1Orig.length + b2Orig.length + b3Orig.length,
    blocks: [
      { id: `${textId}:1`, n: 1, kind: 'p', text: b1Orig },
      { id: `${textId}:2`, n: 2, kind: 'p', text: b2Orig },
      { id: `${textId}:3`, n: 3, kind: 'p', text: b3Orig },
    ],
    footnotes: [],
  };
  const meta = {
    id: workId,
    title: 'The Lantern Quay',
    short: 'The Lantern Quay',
    author: 'Maren Hale',
    kind: 'novel',
    language: 'English',
    sourceFormat: 'txt',
    sourceHash: 'hash-lantern',
    textIds: [textId],
    toc: [{ label: 'Chapter I', textId, depth: 0, chars: ch.chars }],
  };
  await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
  await fs.writeFile(path.join(bookDir, 'text', '001.json'), JSON.stringify(ch, null, 2) + '\n', 'utf8');
  const mark = {
    id: 'a-lantern-1',
    workId,
    textId,
    target: `${textId}:1`,
    start: 0,
    end: 9,
    quote: 'Wait\u00AC ing',
    note: 'Keep my own words untouched.',
    kind: 'note',
    date: new Date().toISOString().slice(0, 10),
  };
  await fs.writeFile(path.join(archiveDir, 'notes', `${workId}.jsonl`), JSON.stringify(mark) + '\n', 'utf8');
  await fs.mkdir(path.join(archiveDir, 'memory', 'yours'), { recursive: true });
  const fanIdx = b1Orig.indexOf('fanning');
  await fs.writeFile(path.join(archiveDir, 'memory', 'yours', 'words.jsonl'), [
    '{"id":"word-other","word":"sea","met":"sea","quote":"By the sea.","workId":"w-other","textId":"t-other-1","target":"t-other-1:1","start":7,"end":10,"date":"2026-04-01T00:00:00.000Z"}',
    JSON.stringify({ id: 'word-lantern', word: 'fan', met: 'fanning', quote: b1Orig, workId, textId, target: `${textId}:1`, start: fanIdx, end: fanIdx + 7, title: 'The Lantern Quay', date: '2026-04-01T00:00:00.000Z' }),
  ].join('\n') + '\n', 'utf8');
  await fs.mkdir(path.join(archiveDir, 'proposals'), { recursive: true });
  await fs.writeFile(path.join(archiveDir, 'proposals', 'notes.jsonl'), JSON.stringify({
    id: 'pn-001', date: '2026-04-01', at: '2026-04-01T00:00:00.000Z', agent: 'claude', status: 'pending',
    target: `${textId}:1`, textId, workId, quote: 'Wait\u00AC ing, fanning', kind: 'note', note: 'A harbour opening.',
  }) + '\n', 'utf8');
  await fs.mkdir(path.join(archiveDir, 'scholar', 'quotations'), { recursive: true });
  await fs.writeFile(path.join(archiveDir, 'scholar', 'quotations', 'q-001.json'), JSON.stringify({
    id: 'q-001', workId, workTitle: 'The Lantern Quay', textId, chapterTitle: 'Chapter I',
    blockId: `${textId}:1`, start: 0, end: 18, quote: b1Orig.slice(0, 18),
    route: `#reader/${textId}?at=${textId}:1`, created: '2026-04-01T00:00:00.000Z',
  }, null, 2) + '\n', 'utf8');
  await fs.mkdir(path.join(archiveDir, 'summons'), { recursive: true });
  const summonsRaw = JSON.stringify({
    id: 's-lantern-1',
    date: new Date().toISOString().slice(0, 10),
    agent: 'claude',
    surface: 'reader',
    anchor: { ref: `${textId}:1`, block: `${textId}:1`, textId, quote: 'Wait\u00AC ing, fanning' },
    prompt: 'Why are they waiting by the harbour wall?',
    response: 'They watch for the evening bell at the stone quay.',
    turns: [{ prompt: 'Why are they waiting by the harbour wall?', response: 'They watch for the evening bell at the stone quay.' }],
  }, null, 2) + '\n';
  await fs.writeFile(path.join(archiveDir, 'summons', 's-lantern-1.json'), summonsRaw, 'utf8');
  await putState(archiveDir, { key: `place.${workId}`, value: { textId, block: `${textId}:1`, at: 11 } });
  await putState(archiveDir, { key: `bookmarks.${workId}`, value: [{ textId, block: `${textId}:1`, at: 11, label: 'Fanning' }] });
  return { summonsRaw };
}

const prevDelay = process.env.ALEXANDRIA_MEND_DELAY_MS;
const prevStep = process.env.ALEXANDRIA_MEND_STEP_MS;
process.env.ALEXANDRIA_MEND_DELAY_MS = '120';
process.env.ALEXANDRIA_MEND_STEP_MS = '20';

try {
  const { summonsRaw } = await seedInventedBook();
  srv = await startServer({ archiveDir, port: 0 });
  const baseUrl = `http://127.0.0.1:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token, 'X-Alexandria-Client': 'test-reader', 'Content-Type': 'application/json' };
  const readMeta = async () => JSON.parse(await fs.readFile(path.join(archiveDir, 'books', workId, 'meta.json'), 'utf8'));
  const readCh = async () => JSON.parse(await fs.readFile(path.join(archiveDir, 'books', workId, 'text', '001.json'), 'utf8'));

  await runner.check('an open book waits until closed, then background mending runs by itself', async () => {
    const openRes = await fetch(`${baseUrl}/api/reading/open`, { method: 'POST', headers, body: JSON.stringify({ book: workId }) });
    assert.equal(openRes.status, 200);
    // Turning into the next chapter sends clock end then focus without a new /api/reading/open: the book stays open.
    const view = { book: workId, chapter: textId, from: 0, to: 10, length: 20, kind: 'read' };
    for (const event of ['focus', 'end', 'focus']) {
      const r = await fetch(`${baseUrl}/api/reading/clock`, { method: 'POST', headers, body: JSON.stringify({ event, view }) });
      assert.equal(r.status, 200);
    }
    assert.equal(isBookOpenInReader(srv.server, workId), true, 'book must stay open after chapter turn end+focus');
    await new Promise((r) => setTimeout(r, 400));
    assert.equal((await readMeta()).scanMended, undefined, 'must not mend while open in Reader');
    assert.equal((await readCh()).blocks[0].text, b1Orig);

    const closeRes = await fetch(`${baseUrl}/api/reading/open`, { method: 'POST', headers, body: JSON.stringify({ book: null }) });
    assert.equal(closeRes.status, 200);
    // Late in-flight reading clock events after leaving for the Library must never re-lock the book.
    for (const event of ['pulse', 'focus', 'blur']) {
      const r = await fetch(`${baseUrl}/api/reading/clock`, { method: 'POST', headers, body: JSON.stringify({ event, view }) });
      assert.equal(r.status, 200);
    }
    assert.equal(isBookOpenInReader(srv.server, workId), false, 'late clock events after leaving must not re-open book');
    await waitForCondition(async () => Boolean((await readMeta()).scanMended?.count >= 3), 'background mend did not run after closing book', 8000);

    const ch = await readCh();
    assert.equal(ch.blocks[0].text, 'Waiting, fanning themselves by the harbour wall while waiting for the evening bell.');
    assert.equal(ch.blocks[1].text, 'A warming lantern burned near the waiting boatman on the stone quay.');
    assert.equal(ch.blocks[2].text, b3Orig, 'logic expressions must remain untouched');

    // Mark whose quote held "Wait¬ ing" now reads "Waiting"
    const markAfter = JSON.parse((await fs.readFile(path.join(archiveDir, 'notes', `${workId}.jsonl`), 'utf8')).trim());
    assert.equal(markAfter.quote, 'Waiting');
    assert.equal(markAfter.start, 0);
    assert.equal(markAfter.end, 7);

    // Looked-up word, proposal, and quotation moved; other book line and summons answer stayed verbatim
    const wordLines = (await fs.readFile(path.join(archiveDir, 'memory', 'yours', 'words.jsonl'), 'utf8')).trimEnd().split('\n');
    assert.equal(wordLines[0], '{"id":"word-other","word":"sea","met":"sea","quote":"By the sea.","workId":"w-other","textId":"t-other-1","target":"t-other-1:1","start":7,"end":10,"date":"2026-04-01T00:00:00.000Z"}');
    assert.equal(JSON.parse(wordLines[1]).start, 9);
    assert.equal(JSON.parse((await fs.readFile(path.join(archiveDir, 'proposals', 'notes.jsonl'), 'utf8')).trim()).quote, 'Waiting, fanning');
    assert.equal(JSON.parse(await fs.readFile(path.join(archiveDir, 'scholar', 'quotations', 'q-001.json'), 'utf8')).quote, 'Waiting, fanning');
    assert.equal(await fs.readFile(path.join(archiveDir, 'summons', 's-lantern-1.json'), 'utf8'), summonsRaw, 'summons answer stays as written');
  });

  await runner.check('open-book guard survives chapter turn, 35 minutes of pulses, expires on silence, and ignores late events after leaving', async () => {
    const winHeaders = { ...headers, 'X-Alexandria-Client': 'win-long-read' };
    const realNow = Date.now;
    let fakeNow = realNow();
    Date.now = () => fakeNow;
    try {
      const stayBook = 'w-stay-open';
      const view = { book: stayBook, chapter: 't-stay-1', from: 0, to: 10, length: 20, kind: 'read' };
      assert.equal((await fetch(`${baseUrl}/api/reading/open`, { method: 'POST', headers: winHeaders, body: JSON.stringify({ book: stayBook }) })).status, 200);
      // Chapter turn: clock end then focus does not clear the window's open book.
      assert.equal((await fetch(`${baseUrl}/api/reading/clock`, { method: 'POST', headers: winHeaders, body: JSON.stringify({ event: 'end', view }) })).status, 200);
      assert.equal(isBookOpenInReader(srv.server, stayBook), true, 'end alone must not release explicitly open book');
      assert.equal((await fetch(`${baseUrl}/api/reading/clock`, { method: 'POST', headers: winHeaders, body: JSON.stringify({ event: 'focus', view: { ...view, chapter: 't-stay-2' } }) })).status, 200);
      assert.equal(isBookOpenInReader(srv.server, stayBook), true, 'end then focus keeps book open');

      // 35 minutes with regular pulses stays open past the 30-minute silence TTL.
      for (const mins of [10, 20, 30, 35]) {
        fakeNow = realNow() + mins * 60 * 1000;
        assert.equal((await fetch(`${baseUrl}/api/reading/clock`, { method: 'POST', headers: winHeaders, body: JSON.stringify({ event: 'pulse', view }) })).status, 200);
        assert.equal(isBookOpenInReader(srv.server, stayBook), true, `must stay open at ${mins} minutes with pulses`);
      }

      // Long silence (> 30 minutes without pulses) eventually releases it.
      fakeNow += 31 * 60 * 1000;
      assert.equal(isBookOpenInReader(srv.server, stayBook), false, 'long silence must release open book');

      // Leaving explicitly clears it and ignores late clock events for the old book.
      const leaveBook = 'w-leave-book';
      const leaveView = { book: leaveBook, chapter: 't-leave-1', from: 0, to: 10, length: 20, kind: 'read' };
      assert.equal((await fetch(`${baseUrl}/api/reading/open`, { method: 'POST', headers: winHeaders, body: JSON.stringify({ book: leaveBook }) })).status, 200);
      assert.equal(isBookOpenInReader(srv.server, leaveBook), true);
      assert.equal((await fetch(`${baseUrl}/api/reading/open`, { method: 'POST', headers: winHeaders, body: JSON.stringify({ book: null }) })).status, 200);
      for (const event of ['pulse', 'focus', 'move', 'blur']) {
        assert.equal((await fetch(`${baseUrl}/api/reading/clock`, { method: 'POST', headers: winHeaders, body: JSON.stringify({ event, view: leaveView }) })).status, 200);
      }
      assert.equal(isBookOpenInReader(srv.server, leaveBook), false, 'late clock events after leaving must be ignored');
    } finally {
      Date.now = realNow;
    }
  });

  await runner.check('Search and dictionary lookup find the mended whole word', async () => {
    await waitForCondition(async () => {
      const r = await fetch(`${baseUrl}/api/search?kind=passage&q=waiting`, { headers });
      const data = await r.json();
      return (data.hits || []).some((h) => h.textId === textId && h.snippet.map((s) => s[0]).join('').includes('Waiting, fanning'));
    }, 'Search did not find mended Waiting passage', 8000);

    const dictRes = await fetch(`${baseUrl}/api/dictionary/lookup?word=Waiting`, { headers });
    const dict = await dictRes.json();
    assert.ok(Array.isArray(dict.entries) && dict.entries.length > 0, 'dictionary lookup failed for Waiting');
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { baseUrl, token: srv.token });
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Reader, Lookup, Copy, Listening, Marks and Library show whole words with no extra notices', async () => {
    await page.goto(`${baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/${textId}`);
    await page.waitForSelector('.book .blk');

    const readerInfo = await page.evaluate(async (tid) => {
      const blocks = [...document.querySelectorAll('.book .blk')].map((b) => {
        const clone = b.cloneNode(true);
        clone.querySelectorAll('[data-x]').forEach((x) => x.remove());
        return clone.textContent;
      });
      const marginText = document.querySelector('.margin.right')?.textContent || '';
      const hasMendedNotice = !!document.querySelector('.bs-mended');
      // Select "Waiting" in block 1 across any inline mark/dropcap text nodes (skipping [data-x]) to check copy text and prepare lookup.
      const p1 = document.querySelector('.book .blk');
      const walk = document.createTreeWalker(p1, NodeFilter.SHOW_TEXT);
      const nodes = [];
      let full = '';
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (n.parentElement?.closest('[data-x]')) continue;
        nodes.push({ node: n, start: full.length, end: full.length + n.data.length });
        full += n.data;
      }
      const idx = full.indexOf('Waiting');
      const endIdx = idx + 7;
      const startSlot = nodes.find((s) => idx >= s.start && idx < s.end);
      const endSlot = nodes.find((s) => endIdx > s.start && endIdx <= s.end);
      const r = document.createRange();
      r.setStart(startSlot.node, idx - startSlot.start);
      r.setEnd(endSlot.node, endIdx - endSlot.start);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      const copied = sel.toString();
      // Listening reads from A.loadText blocks:
      const mod = await import('/ui/js/archive.js');
      const loaded = await mod.A.loadText(tid);
      return { blocks, marginText, hasMendedNotice, copied, spokenFirst: loaded.blocks[0].text };
    }, textId);

    assert.equal(readerInfo.blocks[0].replace(/\u00AD/g, ''), 'Waiting, fanning themselves by the harbour wall while waiting for the evening bell.');
    assert.equal(readerInfo.blocks[1].replace(/\u00AD/g, ''), 'A warming lantern burned near the waiting boatman on the stone quay.');
    assert.equal(readerInfo.blocks[2].replace(/\u00AD/g, ''), b3Orig);
    assert.ok(readerInfo.marginText.includes('Keep my own words untouched.'), readerInfo.marginText);
    assert.equal(readerInfo.hasMendedNotice, false, 'no mend notice on Reader');
    assert.equal(readerInfo.copied, 'Waiting');
    assert.equal(readerInfo.spokenFirst, 'Waiting, fanning themselves by the harbour wall while waiting for the evening bell.');

    // Word lookup (`w`) on the selected whole word "Waiting"
    await page.keyboard.press('w');
    await page.waitForSelector('.word-leaf:not([hidden]) .lw-entry');
    const leafText = await page.textContent('.word-leaf');
    assert.ok(/wait/i.test(leafText), 'lookup leaf did not resolve Waiting: ' + leafText);
    await page.keyboard.press('Escape');

    // Marks / Daybook shows clean "Waiting" quote and user note, no mend notice.
    await page.goto(`${baseUrl}/ui/index.html?nohint&theme=mordant&light=day#human-memory/marks`);
    await page.waitForSelector('.mk-book');
    const marksText = await page.textContent('#main');
    assert.ok(marksText.includes('Waiting') && !marksText.includes('Wait\u00AC'), 'Marks page missing mended Waiting quote');
    assert.ok(marksText.includes('Keep my own words untouched.'), 'Marks page missing user note');
    assert.equal(await page.locator('.bs-mended').count(), 0);

    await page.goto(`${baseUrl}/ui/index.html?nohint&theme=mordant&light=day#human-memory/daybook`);
    await page.waitForSelector('.page.days');
    const dayText = await page.textContent('#main');
    assert.ok(dayText.includes('Waiting') && !dayText.includes('Wait\u00AC') && dayText.includes('Keep my own words untouched.'), 'Daybook missing mended quote or user note');
    assert.equal(await page.locator('.bs-mended').count(), 0);

    // Opening the untouched summons answer leads straight to paragraph t-lantern-1:1 with the answer beside it.
    const summonsHref = await page.evaluate(async () => {
      const r = await import('/ui/js/router.js');
      return r.hrefFor('s-lantern-1');
    });
    assert.equal(summonsHref, `#reader/${textId}?at=${textId}:1`);
    await page.goto(`${baseUrl}/ui/index.html?nohint&theme=mordant&light=day${summonsHref}`);
    await page.waitForSelector('.book .blk');
    await page.waitForSelector('.margin.left .mk-agent');
    const leftMargin = await page.textContent('.margin.left');
    assert.ok(leftMargin.includes('evening bell'), 'summons answer did not open beside paragraph 1: ' + leftMargin);

    // Library shelf shows no mend notice.
    await page.goto(`${baseUrl}/ui/index.html?nohint&theme=mordant&light=day#library`);
    await page.waitForSelector('.page.library');
    assert.equal(await page.locator('.bs-mended').count(), 0);
  });

  await runner.check('Book page shows one quiet signed line with Step back, and stepped-back book is never mended again on restart', async () => {
    await page.goto(`${baseUrl}/ui/index.html?nohint&theme=mordant&light=day#library/${workId}/details`);
    await page.waitForSelector('.bs-mended:not([hidden])');
    const lineText = await page.textContent('.bs-mended');
    assert.ok(lineText.includes('Alexandria mended') && lineText.includes('Step back'), lineText);

    await page.locator('.bs-mended button', { hasText: 'Step back' }).click();
    await page.waitForSelector('.bs-mended[hidden]', { state: 'attached' });

    const metaAfter = await readMeta();
    assert.equal(metaAfter.scanMended, undefined);
    assert.equal(metaAfter.scanMendedDeclined, true);
    assert.equal((await readCh()).blocks[0].text, b1Orig, 'Step back restored prior text');

    // Restart server: stepped-back book must NEVER be mended again by itself.
    await browser.close();
    browser = null;
    await srv.close();
    srv = await startServer({ archiveDir, port: 0 });
    await new Promise((r) => setTimeout(r, 450));
    const metaRestart = await readMeta();
    assert.equal(metaRestart.scanMended, undefined, 'stepped-back book was re-mended on restart');
    assert.equal(metaRestart.scanMendedDeclined, true);
    assert.equal((await readCh()).blocks[0].text, b1Orig);
  });

  await runner.check('putting the Reader aside (suspended) lets the last-read book mend, counts only broken words, and Step back works after marking a repeated word', async () => {
    const w2 = 'w-lastread';
    const t2 = 't-lastread-1';
    const p1 = 'She stood Wait\u00AC ing  by  the pier ; the bell rang.';
    const p2 = 'In the evening the sailors watched the fog drift past the wall.';
    const b2Dir = path.join(archiveDir, 'books', w2);
    await fs.mkdir(path.join(b2Dir, 'text'), { recursive: true });
    await fs.writeFile(path.join(b2Dir, 'source.txt'), `${p1}\n\n${p2}\n`, 'utf8');
    const ch2 = {
      id: t2, title: 'Chapter I', form: 'prose', words: 22, chars: p1.length + p2.length,
      blocks: [
        { id: `${t2}:1`, n: 1, kind: 'p', text: p1 },
        { id: `${t2}:2`, n: 2, kind: 'p', text: p2 },
      ],
      footnotes: [],
    };
    await fs.writeFile(path.join(b2Dir, 'meta.json'), JSON.stringify({
      id: w2, title: 'The Last Book', short: 'The Last Book', author: 'Maren Hale',
      kind: 'novel', language: 'English', sourceFormat: 'txt', sourceHash: 'hash-lastread',
      textIds: [t2], toc: [{ label: 'Chapter I', textId: t2, depth: 0, chars: ch2.chars }],
    }, null, 2) + '\n', 'utf8');
    await fs.writeFile(path.join(b2Dir, 'text', '001.json'), JSON.stringify(ch2, null, 2) + '\n', 'utf8');

    // Restart server with this book already open in the Reader via the real UI.
    if (browser) { await browser.close(); browser = null; }
    await srv.close();
    srv = await startServer({ archiveDir, port: 0 });
    const url2 = `http://127.0.0.1:${srv.port}`;
    const readMeta2 = async () => JSON.parse(await fs.readFile(path.join(b2Dir, 'meta.json'), 'utf8'));
    const readCh2 = async () => JSON.parse(await fs.readFile(path.join(b2Dir, 'text', '001.json'), 'utf8'));

    // Hold the book open before the scheduler runs, then open it in the real Reader UI.
    const h2 = { 'X-Alexandria-Token': srv.token, 'X-Alexandria-Client': 'seed-hold', 'Content-Type': 'application/json' };
    await fetch(`${url2}/api/reading/open`, { method: 'POST', headers: h2, body: JSON.stringify({ book: w2 }) });

    browser = await launchBrowser();
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx2, { baseUrl: url2, token: srv.token });
    const p = await ctx2.newPage();
    p.setDefaultTimeout(process.env.CI ? 20000 : 10000);
    p.on('pageerror', (e) => errors.push(e.message));

    await p.goto(`${url2}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/${t2}`);
    await p.waitForSelector('.book .blk');
    // Release the seed hold so only the live Reader tab is holding the book open.
    await fetch(`${url2}/api/reading/open`, { method: 'POST', headers: h2, body: JSON.stringify({ book: null }) });
    await new Promise((r) => setTimeout(r, 350));
    assert.equal((await readMeta2()).scanMended, undefined, 'must stay unmended while open in the Reader');

    // Leave Reader for Library (suspending the Reader instead of closing the tab or opening another book).
    await p.evaluate(() => { location.hash = '#library'; });
    await p.waitForSelector('.page.library');
    await waitForCondition(async () => Boolean((await readMeta2()).scanMended), 'last-read book must mend once Reader is put aside', 8000);

    const m2 = (await readMeta2()).scanMended;
    assert.equal(m2.brokenWords, 1, 'only the single broken word is counted, not double spaces or semicolon space');
    assert.ok(m2.count >= 4, 'total mends still recorded');

    // Book details page says "Alexandria mended 1 broken word".
    await p.evaluate((id) => { location.hash = `#library/${id}/details`; }, w2);
    await p.waitForSelector('.bs-mended:not([hidden])');
    const detailLine = await p.textContent('.bs-mended .bs-action-val');
    assert.equal(detailLine.trim(), 'Alexandria mended 1 broken word');

    // Reopen the book in Reader: sees the freshly mended text, mark the second "the" in the untouched paragraph.
    await p.evaluate((tid) => { location.hash = `#reader/${tid}`; }, t2);
    await p.waitForSelector('.book .blk');
    await p.waitForFunction(() => (document.querySelector('.book .blk')?.textContent || '').includes('Waiting'));

    await p.evaluate(() => {
      const blk = document.querySelectorAll('.book .blk')[1];
      const walk = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
      const nodes = [];
      let full = '';
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (n.parentElement?.closest('[data-x]')) continue;
        nodes.push({ node: n, start: full.length, end: full.length + n.data.length });
        full += n.data;
      }
      const first = full.indexOf('the');
      const idx = full.indexOf('the', first + 1);
      const endIdx = idx + 3;
      const sSlot = nodes.find((s) => idx >= s.start && idx < s.end);
      const eSlot = nodes.find((s) => endIdx > s.start && endIdx <= s.end);
      const r = document.createRange();
      r.setStart(sSlot.node, idx - sSlot.start);
      r.setEnd(eSlot.node, endIdx - eSlot.start);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await p.keyboard.press('m');
    await waitForCondition(async () => {
      const raw = await fs.readFile(path.join(archiveDir, 'notes', `${w2}.jsonl`), 'utf8').catch(() => '');
      return raw.includes('"quote":"the"');
    }, 'highlight on repeated word "the" was not saved', 5000);

    // Go to Book details and press Step back: MUST succeed (never refuse with 409) and keep the mark!
    await p.evaluate((id) => { location.hash = `#library/${id}/details`; }, w2);
    await p.waitForSelector('.bs-mended:not([hidden])');
    await p.locator('.bs-mended button', { hasText: 'Step back' }).click();
    await p.waitForSelector('.bs-mended[hidden]', { state: 'attached' });

    assert.equal((await readCh2()).blocks[0].text, p1, 'Step back restored original text after repeated-word mark');
    const savedNotes = (await fs.readFile(path.join(archiveDir, 'notes', `${w2}.jsonl`), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(savedNotes.length, 1);
    assert.equal(savedNotes[0].quote, 'the');
    assert.equal(p2.slice(savedNotes[0].start, savedNotes[0].end), 'the');
  });

  await runner.check('no page errors', async () => assert.equal(errors.length, 0, errors.join(' | ')));
} finally {
  if (prevDelay === undefined) delete process.env.ALEXANDRIA_MEND_DELAY_MS;
  else process.env.ALEXANDRIA_MEND_DELAY_MS = prevDelay;
  if (prevStep === undefined) delete process.env.ALEXANDRIA_MEND_STEP_MS;
  else process.env.ALEXANDRIA_MEND_STEP_MS = prevStep;
  if (browser) await browser.close();
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
