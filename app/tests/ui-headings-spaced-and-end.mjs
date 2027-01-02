#!/usr/bin/env node
// Regression checks for:
// 1. Spaced-capitals headings ("M A R L O W", "A N N A  G R E Y", "A B") in Reader (scrolled & facing pages),
//    preserving exact text/offsets while matching neighbouring heading typography, aria-label, and Read Aloud.
// 2. A trailing named text without a heading of its own ("Epilogue") appearing in every chapter list
//    (Book page, Library flap, Reader Contents, Left bar) when found chapters stand in the list.
// 3. No doubled last page at the other-books opening in facing pages for a chunked single-chapter book.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  launchBrowser,
  nav,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
const { check } = runner;
const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-headings-spaced-'));
let srv = null;
let browser = null;

async function writeBook(workId, meta, chapters) {
  const bookDir = path.join(archiveDir, 'books', workId);
  const textDir = path.join(bookDir, 'text');
  await fs.mkdir(textDir, { recursive: true });
  await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  for (let i = 0; i < chapters.length; i++) {
    await fs.writeFile(
      path.join(textDir, `${String(i + 1).padStart(3, '0')}.json`),
      JSON.stringify(chapters[i], null, 2) + '\n'
    );
  }
}

const para = (tag, n) =>
  `Along the tidal jetty of ${tag} paragraph ${n}, the watchman tallied the lanterns against the sea fog and set the brass bell ready for the turning of the ebb. `.repeat(2).trim();

try {
  // Book 1: Explicit heading blocks comparing MARLOW vs M A R L O W, ANNA GREY vs A N N A  G R E Y, and A B.
  const b1Blocks = [
    { id: 't-sp-1:1', n: 1, kind: 'h', level: 2, text: 'MARLOW' },
    { id: 't-sp-1:2', n: 2, kind: 'p', text: para('marlow-plain', 1) },
    { id: 't-sp-1:3', n: 3, kind: 'h', level: 2, text: 'M A R L O W' },
    { id: 't-sp-1:4', n: 4, kind: 'p', text: para('marlow-spaced', 2) },
    { id: 't-sp-1:5', n: 5, kind: 'h', level: 2, text: 'ANNA GREY' },
    { id: 't-sp-1:6', n: 6, kind: 'p', text: para('anna-plain', 3) },
    { id: 't-sp-1:7', n: 7, kind: 'h', level: 2, text: 'A N N A  G R E Y' },
    { id: 't-sp-1:8', n: 8, kind: 'p', text: para('anna-spaced', 4) },
    { id: 't-sp-1:9', n: 9, kind: 'h', level: 2, text: 'A B' },
    { id: 't-sp-1:10', n: 10, kind: 'p', text: para('ab-plain', 5) },
    { id: 't-sp-1:11', n: 11, kind: 'h', level: 2, text: 'T H E  R E T U R N  O F  C A P T A I N  J O N A T H A N  M A R L O W' },
    { id: 't-sp-1:12', n: 12, kind: 'p', text: para('long-spaced', 6) },
  ];
  await writeBook('w-spaced', {
    id: 'w-spaced',
    title: 'Harbour Signals',
    short: 'Harbour Signals',
    author: 'Nora Vane',
    year: 1931,
    language: 'English',
    textIds: ['t-sp-1'],
    toc: [{ label: 'Harbour Signals', title: 'Harbour Signals', textId: 't-sp-1', depth: 0, chars: 3200 }],
  }, [{
    id: 't-sp-1',
    workId: 'w-spaced',
    n: 1,
    title: 'Harbour Signals',
    form: 'prose',
    words: 450,
    chars: 3200,
    blocks: b1Blocks,
    footnotes: [],
  }]);

  // Book 2: Scanned PDF with found headings (mixing h3 MARLOW and p M A R L O W) + trailing named text "Epilogue".
  const mkSection = (tid, startIdx, headKind, headLevel, headText, page) => {
    const blocks = [];
    blocks.push({ id: `${tid}:${startIdx}`, n: startIdx, kind: headKind, ...(headLevel ? { level: headLevel } : {}), text: headText, page });
    for (let k = 1; k <= 5; k++) {
      blocks.push({ id: `${tid}:${startIdx + k}`, n: startIdx + k, kind: 'p', text: para(headText, startIdx + k), page: page + Math.floor(k / 2) });
    }
    return blocks;
  };
  const r1Blocks = [
    ...mkSection('t-tr-1', 1, 'h', 3, 'MARLOW', 1),
    ...mkSection('t-tr-1', 7, 'p', null, 'M A R L O W', 10),
    ...mkSection('t-tr-1', 13, 'h', 3, 'ORIN', 20),
  ];
  const r2Blocks = [
    ...mkSection('t-tr-2', 1, 'p', null, 'M A R L O W', 41),
    ...mkSection('t-tr-2', 7, 'h', 3, 'ORIN', 55),
  ];
  const epBlocks = Array.from({ length: 6 }, (_, i) => ({
    id: `t-tr-3:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text: `Epilogue quiet water paragraph ${i + 1}. ` + para('epilogue', i + 1),
    page: 81 + i,
  }));
  await writeBook('w-trailing', {
    id: 'w-trailing',
    title: 'Tide Voices',
    short: 'Tide Voices',
    author: 'Nora Vane',
    year: 1933,
    language: 'English',
    sourceFormat: 'pdf',
    hasTextLayer: true,
    pageCount: 90,
    textIds: ['t-tr-1', 't-tr-2', 't-tr-3'],
    toc: [
      { label: 'Pages 1–40', textId: 't-tr-1', depth: 0, chars: 9000 },
      { label: 'Pages 41–80', textId: 't-tr-2', depth: 0, chars: 6000 },
      { label: 'Epilogue', textId: 't-tr-3', depth: 0, chars: 2400 },
    ],
  }, [
    { id: 't-tr-1', workId: 'w-trailing', n: 1, title: 'Pages 1–40', form: 'prose', words: 1200, chars: 9000, blocks: r1Blocks, footnotes: [] },
    { id: 't-tr-2', workId: 'w-trailing', n: 2, title: 'Pages 41–80', form: 'prose', words: 800, chars: 6000, blocks: r2Blocks, footnotes: [] },
    { id: 't-tr-3', workId: 'w-trailing', n: 3, title: 'Epilogue', form: 'prose', words: 350, chars: 2400, blocks: epBlocks, footnotes: [] },
  ]);

  // Book 3: Single long chapter (>= 600 blocks so P._chunked is active) for checking the other-books opening in facing pages.
  const longBlocks = Array.from({ length: 640 }, (_, i) => ({
    id: `t-long-1:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text: `Chapter line ${i + 1}: ` + 'The harbour ferry crossed the narrow sound between the stone piers while the evening wind lifted the gulls above the breakwater. '.repeat(2).trim(),
  }));
  await writeBook('w-long', {
    id: 'w-long',
    title: 'Long Crossing',
    short: 'Long Crossing',
    author: 'Nora Vane',
    year: 1935,
    language: 'English',
    textIds: ['t-long-1'],
    toc: [{ label: 'Long Crossing', title: 'Long Crossing', textId: 't-long-1', depth: 0, chars: 120000 }],
  }, [{
    id: 't-long-1',
    workId: 'w-long',
    n: 1,
    title: 'Long Crossing',
    form: 'prose',
    words: 18000,
    chars: 120000,
    blocks: longBlocks,
    footnotes: [],
  }]);

  srv = await startRealServer({ archiveDir });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);

  await check('Spaced-capitals headings match plain headings visually while preserving exact text, offsets, aria-label, and Read Aloud', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/t-sp-1`);
    await page.locator('.book [data-block="t-sp-1:1"]').waitFor();
    await page.evaluate(() => document.fonts.ready);

    const inspectHeadings = async () => page.evaluate(async () => {
      const { offsetAt, rangeOf } = await import('/ui/reader/offsets.js');
      const { plain } = await import('/ui/aloud/words.js');
      const { spacedCapitals } = await import('/ui/reader/set.js');
      const measure = (id) => {
        const el = document.querySelector(`.book [data-block="${id}"]`);
        const r = document.createRange();
        r.selectNodeContents(el);
        const cs = getComputedStyle(el);
        const text = el._text;
        let badOffsets = 0;
        for (let i = 0; i < text.length; i++) {
          const g = rangeOf(el, i, i + 1);
          if (!g || offsetAt(el, g.startContainer, g.startOffset) !== i || g.toString() !== text[i]) badOffsets++;
        }
        const sp = spacedCapitals(text);
        const skip = sp ? [...sp.spaces, ...sp.extraSpaces].map((at) => ({ start: at, end: at + 1 })) : [];
        const spoken = plain(text, 0, text.length, skip).say;
        return {
          text: el._text,
          domText: el.textContent,
          ariaLabel: el.getAttribute('aria-label'),
          capitalsClass: el.classList.contains('capitals'),
          spZeroCount: el.querySelectorAll('.sp-zero').length,
          spZeroSizes: [...el.querySelectorAll('.sp-zero')].map((s) => getComputedStyle(s).fontSize),
          fontSize: cs.fontSize,
          letterSpacing: cs.letterSpacing,
          fontFamily: cs.fontFamily,
          width: r.getBoundingClientRect().width,
          badOffsets,
          spoken,
        };
      };
      return {
        marlowPlain: measure('t-sp-1:1'),
        marlowSpaced: measure('t-sp-1:3'),
        annaPlain: measure('t-sp-1:5'),
        annaSpaced: measure('t-sp-1:7'),
        ab: measure('t-sp-1:9'),
        longSpaced: (() => {
          const base = measure('t-sp-1:11');
          const el = document.querySelector('.book [data-block="t-sp-1:11"]');
          const words = [...el.querySelectorAll('.sp-word')];
          const brokenWords = words.filter((w) => {
            const rects = [...w.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
            if (rects.length < 2) return false;
            const ys = new Set(rects.map((r) => Math.round(r.top / 4)));
            return ys.size > 1;
          }).map((w) => w.textContent);
          const lineCount = new Set(words.map((w) => Math.round(w.getBoundingClientRect().top / 8))).size;
          return { ...base, wordCount: words.length, brokenWords, lineCount };
        })(),
      };
    });

    for (const mode of ['scrolled', 'turned']) {
      if (mode === 'scrolled' && (await page.locator('.reading-host.turning').count())) {
        await page.keyboard.press('p');
        await page.locator('.reading-host:not(.turning)').waitFor();
      } else if (mode === 'turned' && !(await page.locator('.reading-host.turning').count())) {
        await page.keyboard.press('p');
        await page.locator('.reading-host.turning').waitFor();
      }
      const m = await inspectHeadings();
      // M A R L O W matches MARLOW
      assert.equal(m.marlowSpaced.text, 'M A R L O W', `${mode}: _text unchanged`);
      assert.equal(m.marlowSpaced.domText, 'M A R L O W', `${mode}: textContent unchanged`);
      assert.equal(m.marlowSpaced.badOffsets, 0, `${mode}: every offset round-trips`);
      assert.equal(m.marlowSpaced.ariaLabel, 'MARLOW', `${mode}: aria-label joined`);
      assert.equal(m.marlowSpaced.spoken, 'MARLOW', `${mode}: Read Aloud says MARLOW`);
      assert.equal(m.marlowSpaced.spZeroCount, 5, `${mode}: 5 inner single spaces collapsed`);
      assert.ok(m.marlowSpaced.spZeroSizes.every((s) => s === '0px'), `${mode}: sp-zero font-size is 0px`);
      assert.equal(m.marlowSpaced.capitalsClass, true);
      assert.equal(m.marlowSpaced.fontSize, m.marlowPlain.fontSize, `${mode}: same fontSize as MARLOW`);
      assert.equal(m.marlowSpaced.letterSpacing, m.marlowPlain.letterSpacing, `${mode}: same letterSpacing as MARLOW`);
      assert.ok(Math.abs(m.marlowSpaced.width - m.marlowPlain.width) < 2, `${mode}: M A R L O W width (${m.marlowSpaced.width}) must match MARLOW (${m.marlowPlain.width})`);

      // A N N A  G R E Y matches ANNA GREY (two-space gap remains a word space)
      assert.equal(m.annaSpaced.text, 'A N N A  G R E Y', `${mode}: _text unchanged`);
      assert.equal(m.annaSpaced.domText, 'A N N A  G R E Y', `${mode}: textContent unchanged`);
      assert.equal(m.annaSpaced.badOffsets, 0, `${mode}: every offset round-trips for ANNA GREY`);
      assert.equal(m.annaSpaced.ariaLabel, 'ANNA GREY', `${mode}: aria-label joined with word space`);
      assert.equal(m.annaSpaced.spoken, 'ANNA GREY', `${mode}: Read Aloud says ANNA GREY`);
      assert.equal(m.annaSpaced.spZeroCount, 6, `${mode}: 6 inner single spaces collapsed, double space preserved`);
      assert.ok(Math.abs(m.annaSpaced.width - m.annaPlain.width) < 2, `${mode}: A N N A  G R E Y width (${m.annaSpaced.width}) must match ANNA GREY (${m.annaPlain.width})`);

      // A B stays as it is
      assert.equal(m.ab.text, 'A B');
      assert.equal(m.ab.spZeroCount, 0, `${mode}: A B must not collapse`);
      assert.equal(m.ab.ariaLabel, null, `${mode}: A B keeps default accessible name`);
      assert.equal(m.ab.spoken, 'A B');

      // Long spaced heading wraps only between words, never splitting inside a word
      assert.equal(m.longSpaced.badOffsets, 0, `${mode}: every offset round-trips for long spaced heading`);
      assert.equal(m.longSpaced.ariaLabel, 'THE RETURN OF CAPTAIN JONATHAN MARLOW', `${mode}: long spaced aria-label`);
      assert.ok(m.longSpaced.wordCount === 6, `${mode}: 6 wrapped words, got ${m.longSpaced.wordCount}`);
      assert.ok(m.longSpaced.lineCount >= 2, `${mode}: long spaced heading should wrap across >= 2 lines, got ${m.longSpaced.lineCount}`);
      assert.deepEqual(m.longSpaced.brokenWords, [], `${mode}: no spaced word may break mid-word: ${JSON.stringify(m.longSpaced.brokenWords)}`);
    }
    // Leave turned mode for next check
    await page.keyboard.press('p');
    await page.locator('.reading-host:not(.turning)').waitFor();
  });

  await check('Found headings of mixed stored kind match each other, and trailing Epilogue appears in every chapter list', async () => {
    // 1. Reader Contents and heading typography in w-trailing
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#reader/t-tr-1`);
    await page.locator('.book [data-block="t-tr-1:1"]').waitFor();
    await page.evaluate(() => document.fonts.ready);

    // Both stored h3 MARLOW (t-tr-1:1) and promoted p M A R L O W (t-tr-1:7) must have identical size and width.
    const pair = await page.evaluate(() => {
      const a = document.querySelector('.book [data-block="t-tr-1:1"]');
      const b = document.querySelector('.book [data-block="t-tr-1:7"]');
      const w = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width; };
      return {
        aTag: a?.tagName, bTag: b?.tagName,
        aSize: a && getComputedStyle(a).fontSize, bSize: b && getComputedStyle(b).fontSize,
        aW: a && w(a), bW: b && w(b),
      };
    });
    assert.equal(pair.aSize, pair.bSize, `stored h3 and promoted p found headings must match fontSize: ${JSON.stringify(pair)}`);
    assert.ok(Math.abs(pair.aW - pair.bW) < 2, `stored h3 MARLOW and promoted p M A R L O W must match width: ${JSON.stringify(pair)}`);

    // Reader Contents panel includes Epilogue at the end and navigates to it.
    await page.keyboard.press('c');
    const panelRows = page.locator('.page-panel:not([hidden]) .pp-row.chapter');
    await panelRows.first().waitFor();
    const panelTitles = await panelRows.evaluateAll((els) => els.map((e) => e.querySelector('.pp-t')?.textContent?.trim()));
    assert.equal(panelTitles.at(-1), 'Epilogue', `Reader Contents must include trailing Epilogue, got ${JSON.stringify(panelTitles)}`);
    await panelRows.last().click();
    await page.locator('.book [data-block="t-tr-3:1"]').waitFor();

    // Reopen Reader Contents while on Epilogue: Epilogue must be marked .here / aria-current="location".
    await page.keyboard.press('c');
    await page.locator('.page-panel:not([hidden]) .pp-row.chapter.here').waitFor();
    const hereTitle = await page.locator('.page-panel:not([hidden]) .pp-row.chapter.here .pp-t').textContent();
    assert.equal(hereTitle.trim(), 'Epilogue', 'Epilogue must be highlighted in Reader Contents when open');
    await page.keyboard.press('Escape');

    // Left bar includes Epilogue and highlights it when open.
    await nav.show(page);
    await page.locator('#rail-here .rh-ch').first().waitFor();
    const railInfo = await page.evaluate(() => ({
      titles: [...document.querySelectorAll('#rail-here .rh-ch .rh-ch-t')].map((e) => e.textContent.trim()),
      active: document.querySelector('#rail-here .rh-ch.on .rh-ch-t')?.textContent?.trim() || null,
    }));
    assert.equal(railInfo.titles.at(-1), 'Epilogue', `Left bar must list trailing Epilogue, got ${JSON.stringify(railInfo.titles)}`);
    assert.equal(railInfo.active, 'Epilogue', `Left bar must highlight Epilogue when active, got ${JSON.stringify(railInfo)}`);

    // Click an earlier chapter in the left bar, then click Epilogue again to confirm navigation works.
    await page.locator('#rail-here .rh-ch').first().click();
    await page.locator('.book [data-block="t-tr-1:1"]').waitFor();
    await nav.show(page);
    await page.locator('#rail-here .rh-ch').last().click();
    await page.locator('.book [data-block="t-tr-3:1"]').waitFor();

    // Book details page lists Epilogue as the last chapter.
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#library/w-trailing/details`);
    await page.locator('.bs-chaps .bs-chap').first().waitFor();
    const detailTitles = await page.locator('.bs-chaps .bs-chap-name').allTextContents();
    assert.equal(detailTitles.at(-1).trim(), 'Epilogue', `Book details must list trailing Epilogue, got ${JSON.stringify(detailTitles)}`);
  });

  await check('Trailing named text has real wordOffset, words, and bookFrac: foot never prints NaN and chapterNameAt(bookFrac) is accurate', async () => {
    const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx3, srv);
    const p3 = await ctx3.newPage();
    p3.setDefaultTimeout(process.env.CI ? 20000 : 10000);
    await p3.route('**/api/reading/clock', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ pace: 200, any: true }),
    }));

    // Open Epilogue directly in facing pages (the exact reviewer repro) and verify reading time in Epilogue, in Orin before it, and on the last page.
    await p3.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/t-tr-3`);
    await p3.locator('.book [data-block="t-tr-3:1"]').waitFor();
    if (!(await p3.locator('.reading-host.turning').count())) await p3.keyboard.press('p');
    await p3.locator('.reading-host.turning').waitFor();
    await p3.locator('.read-time').waitFor();

    const waitTime = () => p3.locator('.read-time').textContent();
    const epFoot = (await waitTime()).trim();
    assert.ok(/\d+\s*(?:min|h)\b/.test(epFoot) && !/NaN/i.test(epFoot), `Epilogue foot must show valid time, got: ${JSON.stringify(epFoot)}`);

    // Turn back into Orin (the last found chapter before Epilogue) and verify its time left never says NaN.
    await p3.keyboard.press('ArrowLeft');
    await p3.locator('.book[data-text="t-tr-2"]').waitFor();
    await p3.waitForFunction(() => {
      const t = document.querySelector('.read-time')?.textContent?.trim() || '';
      return /\d+\s*(?:min|h)\b/.test(t);
    });
    const prevFoot = (await waitTime()).trim();
    assert.ok(/\d+\s*(?:min|h)\b/.test(prevFoot) && !/NaN/i.test(prevFoot), `Chapter before Epilogue foot must show valid time, got: ${JSON.stringify(prevFoot)}`);

    // Go to the last page of Epilogue and cycle the time button across chapter / book / page modes: never NaN.
    await p3.evaluate(async () => {
      const flow = window.AX.state.page.flow;
      await flow.go('t-tr-3', { block: 't-tr-3:6', at: 0 });
    });
    await p3.locator('.book[data-text="t-tr-3"]').waitFor();
    await p3.waitForFunction(() => (document.querySelector('.read-time')?.textContent || '').trim().length > 0);
    // Reveal the overlaid foot bar in full-book facing pages and cycle the time button across chapter / book / page modes: never NaN.
    if (await p3.evaluate(() => document.body.classList.contains('book-away'))) {
      await p3.keyboard.press('Escape');
      await p3.waitForFunction(() => !document.body.classList.contains('book-away'));
    }
    const seenModes = [];
    for (let i = 0; i < 3; i++) {
      const txt = (await p3.locator('.read-time').textContent()).trim();
      seenModes.push(txt);
      assert.ok(!/NaN/i.test(txt), `Last page foot mode ${i} must never print NaN, got: ${JSON.stringify(txt)}`);
      await p3.locator('.read-time').click();
    }

    // Verify headingsOf() metadata and chapterNameAt({ bookFrac }) at 0, 0.2, 0.5, 0.95 (both real indexed book and minimal synthetic book).
    const fracCheck = await p3.evaluate(async () => {
      const { A } = await import('/ui/js/archive.js');
      const { chapterNameAt, headingsOf } = await import('/ui/js/found-headings.js');
      const w = A.get('w-trailing');
      const list = headingsOf(w);
      const allFinite = list.every((h) => Number.isFinite(h.wordOffset) && Number.isFinite(h.words) && Number.isFinite(h.bookFrac));
      const realNames = [0, 0.2, 0.5, 0.95].map((bookFrac) => chapterNameAt(w, { bookFrac }));
      const synthWithChars = {
        id: 'w-synth-1',
        toc: [
          { label: 'Pages 1-40', textId: 't-1', chars: 8000 },
          { label: 'Notes', textId: 't-2', chars: 1500 },
        ],
        foundHeadings: [
          { title: 'One', textId: 't-1', blockId: 't-1:1', blockIndex: 0, frac: 0, bookFrac: 0, chars: 4000, words: 700, wordOffset: 0 },
          { title: 'Two', textId: 't-1', blockId: 't-1:20', blockIndex: 19, frac: 0.5, bookFrac: 0.42, chars: 5500, words: 950, wordOffset: 700 },
        ],
      };
      const synthNoChars = {
        id: 'w-synth-2',
        toc: [
          { label: 'Pages 1-40', textId: 't-1' },
          { label: 'Notes', textId: 't-2' },
        ],
        foundHeadings: [
          { title: 'One', textId: 't-1', blockId: 't-1:1', blockIndex: 0, frac: 0, bookFrac: 0, chars: 4000, words: 700, wordOffset: 0 },
          { title: 'Two', textId: 't-1', blockId: 't-1:20', blockIndex: 19, frac: 0.5, bookFrac: 0.45, chars: 5500, words: 950, wordOffset: 700 },
        ],
      };
      return {
        allFinite,
        tail: list.at(-1),
        realNames,
        synthWithCharsNames: [0, 0.2, 0.5, 0.95].map((bookFrac) => chapterNameAt(synthWithChars, { bookFrac })),
        synthNoCharsNames: [0, 0.2, 0.5, 0.95].map((bookFrac) => chapterNameAt(synthNoChars, { bookFrac })),
      };
    });
    await ctx3.close();
    assert.equal(fracCheck.allFinite, true, `every heading entry must have finite wordOffset/words/bookFrac: ${JSON.stringify(fracCheck.tail)}`);
    assert.notEqual(fracCheck.realNames[0], 'Epilogue', `bookFrac 0 must not name Epilogue: ${JSON.stringify(fracCheck.realNames)}`);
    assert.notEqual(fracCheck.realNames[1], 'Epilogue', `bookFrac 0.2 must not name Epilogue: ${JSON.stringify(fracCheck.realNames)}`);
    assert.notEqual(fracCheck.realNames[2], 'Epilogue', `bookFrac 0.5 must not name Epilogue: ${JSON.stringify(fracCheck.realNames)}`);
    assert.equal(fracCheck.realNames[3], 'Epilogue', `bookFrac 0.95 must name Epilogue: ${JSON.stringify(fracCheck.realNames)}`);
    assert.deepEqual(fracCheck.synthWithCharsNames, ['One', 'One', 'Two', 'Notes'], `chapterNameAt(bookFrac) with toc chars: ${JSON.stringify(fracCheck.synthWithCharsNames)}`);
    assert.deepEqual(fracCheck.synthNoCharsNames, ['One', 'One', 'Two', 'Notes'], `chapterNameAt(bookFrac) without toc chars: ${JSON.stringify(fracCheck.synthNoCharsNames)}`);
  });

  await check('Chunked single-chapter book does not double the last page at the other-books opening in facing pages', async () => {
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx2, srv);
    const p2 = await ctx2.newPage();
    p2.setDefaultTimeout(process.env.CI ? 20000 : 10000);
    await p2.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/t-long-1`);
    await p2.locator('.book [data-block="t-long-1:1"]').waitFor();
    if (!(await p2.locator('.reading-host.turning').count())) await p2.keyboard.press('p');
    await p2.locator('.reading-host.turning').waitFor();

    // Jump to the last block, ensure book-end stands on a new spread (tail > 0), and turn onto the other-books opening.
    const result = await p2.evaluate(async () => {
      const flow = window.AX.state.page.flow;
      const P = flow.active;
      if (!P._chunked) return { notChunked: true };
      if (!flow.geo.spread) return { notSpread: true };
      // Adjust type size if needed so the last words end on an EVEN column and book-end stands on an ODD column (tail === 1).
      let foundTail = false;
      for (const size of [20, 21, 19, 22, 18, 23, 17, 24]) {
        flow.setType({ size });
        await flow.go('t-long-1', { block: 't-long-1:640', at: 0 });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        if (flow.active.tail > 0) {
          foundTail = true;
          break;
        }
      }
      const act = flow.active;
      if (!foundTail) return { foundTail: false, sheets: act.sheets, tail: act.tail, wordPages: act.wordPages };
      // Turn one spread forward onto the other-books opening.
      await flow.turn(1);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const cRect = act.col.getBoundingClientRect();
      const midX = cRect.left + cRect.width / 2;
      // Check whether any prose block .blk is visible on the left half (or anywhere!) of the other-books spread.
      const visibleProse = [...act.col.querySelectorAll('.blk')].filter((el) => {
        const rs = [...el.getClientRects()];
        return rs.some((r) => r.width > 1 && r.right > cRect.left + 2 && r.left < cRect.right - 2);
      }).map((el) => el.dataset.block);
      const endRect = act.end?.getBoundingClientRect();
      const endOnLeft = Boolean(endRect && endRect.left >= cRect.left - 2 && endRect.right <= midX + 8);
      const hasBlank = Boolean(act.col.querySelector(':scope > .blank'));
      return {
        foundTail,
        spread: flow.geo.spread,
        sheets: act.sheets,
        sheet: flow.sheetIndex,
        tail: act.tail,
        hasBlank,
        endOnLeft,
        visibleProse,
      };
    });

    await ctx2.close();
    assert.ok(!result.notChunked, 'expected w-long to use chunked layout');
    assert.ok(!result.notSpread, 'expected facing-pages spread at 1280x800');
    assert.ok(result.foundTail, `expected a type size where book-end lands on its own opening: ${JSON.stringify(result)}`);
    assert.equal(result.hasBlank, true, `expected .blank column after odd book-end so scrollLeft is not clamped: ${JSON.stringify(result)}`);
    assert.equal(result.endOnLeft, true, `expected book-end on the left page of the other-books opening: ${JSON.stringify(result)}`);
    assert.deepEqual(result.visibleProse, [], `last page of prose must not be doubled beside Read next: ${JSON.stringify(result)}`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  await fs.rm(archiveDir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
