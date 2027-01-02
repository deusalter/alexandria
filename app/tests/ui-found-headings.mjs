// UI test: discovered chapter headings in scanned/page-range books.
// Verifies Contents, the left bar, "n of m", "left in this chapter", Search, Back,
// heading typography in the text, preservation of existing marks, and negative cases.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  dressAll,
  launchBrowser,
  nav,
  startRealServer,
  waitInPage,
} from './ui-harness.mjs';

const runner = createRunner();

const prose = (tag, count = 6) => {
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(
      `Along the grey breakwater of ${tag} passage ${i + 1}, the tide rose against the dressed granite while the harbour surveyors recorded each sounding in their waterproof notebooks. A thin fog drifted across the outer buoys and the lantern on the north jetty swung steadily in the evening wind, casting long bars of amber light over the wet stones.`
    );
  }
  return out;
};

const makeBlocks = (textId, lines, startPage = 1) =>
  lines.map((text, i) => ({
    id: `${textId}:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text,
    page: startPage + Math.floor(i / 4),
    pageLabel: String(startPage + Math.floor(i / 4)),
  }));

let srv;
let browser;
const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-ui-headings-'));
const shotDir = process.env.FOUND_HEADINGS_SHOTS || '';

try {
  // 1. Invented scanned-style novel with "Pages 1-40" and "Pages 41-80", letterspaced & plain repeating speaker names
  const workId = 'w-harbour-voices';
  const bookDir = path.join(archiveDir, 'books', workId);
  await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });
  await fs.mkdir(path.join(archiveDir, 'notes'), { recursive: true });

  const ch1Lines = [
    'C L A R A', ...prose('clara-first', 7),
    'T O M A S', ...prose('tomas-first', 7),
    'N O R A', ...prose('nora-first', 7),
    'E L I A S', ...prose('elias-first-a', 4),
  ];
  const ch2Lines = [
    ...prose('elias-first-b', 4),
    'CLARA', 'The amber compass rested beside the tide chart in Clara second chapter.', ...prose('clara-second', 6),
    'TOMAS', ...prose('tomas-second', 7),
    'NORA', 'The copper sextant gleamed on the stone sill in Nora second chapter.', ...prose('nora-second', 6),
  ];

  await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
    id: workId,
    title: 'Harbour Voices',
    author: 'Martin Solberg',
    year: 1924,
    language: 'en',
    textIds: ['t-hv-1', 't-hv-2'],
  }, null, 2));
  await fs.writeFile(path.join(bookDir, 'text', '001.json'), JSON.stringify({
    id: 't-hv-1',
    workId,
    n: 1,
    title: 'Pages 1-40',
    short: 'Pages 1-40',
    blocks: makeBlocks('t-hv-1', ch1Lines, 1),
    footnotes: [],
  }, null, 2));
  await fs.writeFile(path.join(bookDir, 'text', '002.json'), JSON.stringify({
    id: 't-hv-2',
    workId,
    n: 2,
    title: 'Pages 41-80',
    short: 'Pages 41-80',
    blocks: makeBlocks('t-hv-2', ch2Lines, 41),
    footnotes: [],
  }, null, 2));

  // Existing saved mark & note anchored on block t-hv-1:2
  await fs.writeFile(path.join(archiveDir, 'notes', `${workId}.jsonl`), JSON.stringify({
    id: 'a-hv-1',
    workId,
    textId: 't-hv-1',
    target: 't-hv-1:2',
    start: 10,
    end: 25,
    quote: 'grey breakwater',
    note: 'Kept margin note',
    kind: 'mark',
    date: '2026-12-28',
  }) + '\n');

  // 2. Shape A: PDF novel with book title front entry + imprint lines + "Pages 1–40" / "Pages 41–80", mixed heading/letterspaced speaker names
  const shapeAId = 'w-ferry-years';
  const shapeADir = path.join(archiveDir, 'books', shapeAId);
  await fs.mkdir(path.join(shapeADir, 'text'), { recursive: true });
  const fyFront = [
    { kind: 'h', text: 'THE FERRY YEARS', page: 1 },
    { kind: 'p', text: 'AVAILABLE FROM HARBOUR PRESS', page: 2 },
    { kind: 'p', text: 'ISBN 978-0-123456-78-9', page: 2 },
    { kind: 'p', text: "PUBLISHER'S NOTE", page: 2 },
    { kind: 'p', text: 'First published in 1929. All rights reserved.', page: 2 },
  ];
  const fyCh1 = [
    { kind: 'h', text: 'MARA', page: 5 }, ...prose('fy-mara-1', 6).map((t, i) => ({ kind: 'p', text: t, page: 5 + i })),
    { kind: 'p', text: 'J O N A S', page: 14 }, ...prose('fy-jonas-1', 6).map((t, i) => ({ kind: 'p', text: t, page: 14 + i })),
    { kind: 'h', text: 'ELENA', page: 24 }, ...prose('fy-elena-1', 6).map((t, i) => ({ kind: 'p', text: t, page: 24 + i })),
  ];
  const fyCh2 = [
    { kind: 'p', text: 'M A R A', page: 41 },
    { kind: 'p', text: 'The brass ferry bell sounded twice over the slipway in Mara later chapter.', page: 41 },
    ...prose('fy-mara-2', 5).map((t, i) => ({ kind: 'p', text: t, page: 42 + i })),
    { kind: 'h', text: 'JONAS', page: 54 }, ...prose('fy-jonas-2', 6).map((t, i) => ({ kind: 'p', text: t, page: 54 + i })),
    { kind: 'p', text: 'E L E N A', page: 68 }, ...prose('fy-elena-2', 6).map((t, i) => ({ kind: 'p', text: t, page: 68 + i })),
  ];
  const toBlocks = (textId, items) => items.map((it, i) => ({
    id: `${textId}:${i + 1}`,
    n: i + 1,
    kind: it.kind || 'p',
    text: it.text,
    page: it.page,
    pageLabel: String(it.page),
  }));
  await fs.writeFile(path.join(shapeADir, 'meta.json'), JSON.stringify({
    id: shapeAId, title: 'The Ferry Years', author: 'Martin Solberg', year: 1929, language: 'en',
    textIds: ['t-fy-0', 't-fy-1', 't-fy-2'],
  }, null, 2));
  await fs.writeFile(path.join(shapeADir, 'text', '001.json'), JSON.stringify({
    id: 't-fy-0', workId: shapeAId, n: 1, title: 'The Ferry Years', short: 'The Ferry Years',
    blocks: toBlocks('t-fy-0', fyFront), footnotes: [],
  }, null, 2));
  await fs.writeFile(path.join(shapeADir, 'text', '002.json'), JSON.stringify({
    id: 't-fy-1', workId: shapeAId, n: 2, title: 'Pages 1\u201340', short: 'Pages 1\u201340',
    blocks: toBlocks('t-fy-1', fyCh1), footnotes: [],
  }, null, 2));
  await fs.writeFile(path.join(shapeADir, 'text', '003.json'), JSON.stringify({
    id: 't-fy-2', workId: shapeAId, n: 3, title: 'Pages 41\u201380', short: 'Pages 41\u201380',
    blocks: toBlocks('t-fy-2', fyCh2), footnotes: [],
  }, null, 2));

  // 3. Shape B: single-entry EPUB ("Section 1") with standalone date parts + APPENDIX
  const shapeBId = 'w-april-chronicle';
  const shapeBDir = path.join(archiveDir, 'books', shapeBId);
  await fs.mkdir(path.join(shapeBDir, 'text'), { recursive: true });
  const acLines = [
    'April 7, 1928', ...prose('ac-apr7', 8),
    'June 2, 1910', 'The silver pocket watch ticked softly on the cedar sill in the June section.', ...prose('ac-jun2', 8),
    'April 6, 1928', ...prose('ac-apr6', 8),
    'APPENDIX', ...prose('ac-appx', 8),
  ];
  await fs.writeFile(path.join(shapeBDir, 'meta.json'), JSON.stringify({
    id: shapeBId, title: 'April Chronicle', author: 'S. Lindholm', year: 1929, language: 'en',
    textIds: ['t-ac-1'],
  }, null, 2));
  await fs.writeFile(path.join(shapeBDir, 'text', '001.json'), JSON.stringify({
    id: 't-ac-1', workId: shapeBId, n: 1, title: 'Section 1', short: 'Section 1',
    blocks: makeBlocks('t-ac-1', acLines, 1), footnotes: [],
  }, null, 2));
  await fs.writeFile(path.join(archiveDir, 'notes', `${shapeBId}.jsonl`), JSON.stringify({
    id: 'a-ac-1',
    workId: shapeBId,
    textId: 't-ac-1',
    target: 't-ac-1:11',
    start: 4,
    end: 23,
    quote: 'silver pocket watch',
    note: 'June cedar note',
    kind: 'mark',
    date: '2026-12-28',
  }) + '\n');

  // 4. Negative invented book with shouted dialogue in capitals: must keep "Pages 1-40" / "Pages 41-80"
  const shoutId = 'w-night-watch';
  const shoutDir = path.join(archiveDir, 'books', shoutId);
  await fs.mkdir(path.join(shoutDir, 'text'), { recursive: true });
  const shoutCh1 = [
    ...prose('watch-1', 3),
    'He leaned over the railing and shouted:',
    'HELP',
    '“Did anyone hear him?” she asked.',
    ...prose('watch-2', 3),
    '“Put the oar down!”',
    'STOP',
    '“Not another step,” the watchman warned.',
    ...prose('watch-3', 3),
  ];
  const shoutCh2 = [
    ...prose('watch-4', 3),
    'WAIT!',
    ...prose('watch-5', 3),
    'NO',
    ...prose('watch-6', 3),
  ];
  await fs.writeFile(path.join(shoutDir, 'meta.json'), JSON.stringify({
    id: shoutId,
    title: 'Night Watch',
    author: 'D. Hale',
    year: 1931,
    language: 'en',
    textIds: ['t-nw-1', 't-nw-2'],
  }, null, 2));
  await fs.writeFile(path.join(shoutDir, 'text', '001.json'), JSON.stringify({
    id: 't-nw-1',
    workId: shoutId,
    n: 1,
    title: 'Pages 1-40',
    short: 'Pages 1-40',
    blocks: makeBlocks('t-nw-1', shoutCh1, 1),
    footnotes: [],
  }, null, 2));
  await fs.writeFile(path.join(shoutDir, 'text', '002.json'), JSON.stringify({
    id: 't-nw-2',
    workId: shoutId,
    n: 2,
    title: 'Pages 41-80',
    short: 'Pages 41-80',
    blocks: makeBlocks('t-nw-2', shoutCh2, 41),
    footnotes: [],
  }, null, 2));

  // Initial state: Proof night, left bar, Scroll, type size 20
  await fs.writeFile(path.join(archiveDir, 'state.json'), JSON.stringify({
    theme: 'proof',
    light: 'night',
    nav: 'left',
    type: { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: false, numbers: false, ownSize: true },
  }, null, 2));

  srv = await startRealServer({ archiveDir, keepArchive: true });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  const setState = async (theme, light) => {
    await page.evaluate(([t, l]) => {
      window.AX.userSetTheme(t, { quiet: true });
      window.AX.setLight(l);
    }, [theme, light]);
    await dressAll(page);
    await page.waitForFunction(
      ([t, l]) => document.documentElement.dataset.theme === t && document.documentElement.dataset.light === l,
      [theme, light],
      { timeout: 6000 },
    );
  };

  await page.goto(`${srv.baseUrl}/#reader/${workId}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.book .blk-h.found-ch', { timeout: 12000 });
  await page.waitForTimeout(400);

  await runner.check('in the text: found headings look like headings with room above, display type, zero indent, and untouched stored words', async () => {
    const info = await page.evaluate(() => {
      const hs = [...document.querySelectorAll('.book .blk-h.found-ch')];
      const first = hs[0];
      const second = hs[1];
      const firstPara = first?.nextElementSibling;
      const cs1 = first ? getComputedStyle(first) : null;
      const cs2 = second ? getComputedStyle(second) : null;
      const csP = firstPara ? getComputedStyle(firstPara) : null;
      return {
        theme: document.documentElement.dataset.theme,
        light: document.documentElement.dataset.light,
        count: hs.length,
        tags: hs.map((e) => e.tagName),
        rawText: first?._text,
        firstBlockId: first?.dataset.block,
        h1MarginTop: cs1 ? parseFloat(cs1.marginTop) : 0,
        h2MarginTop: cs2 ? parseFloat(cs2.marginTop) : 0,
        h1Indent: cs1 ? parseFloat(cs1.textIndent) : -1,
        afterHeadingIndent: csP ? parseFloat(csP.textIndent) : -1,
      };
    });
    if (info.theme !== 'proof' || info.light !== 'night') throw new Error(`expected proof night, got ${info.theme} ${info.light}`);
    if (info.count < 4) throw new Error(`expected >= 4 found headings in chapter 1, got ${info.count}`);
    if (info.tags[0] !== 'H2') throw new Error(`expected H2 tag, got ${info.tags[0]}`);
    if (info.rawText !== 'C L A R A') throw new Error(`stored words must remain "C L A R A", got ${JSON.stringify(info.rawText)}`);
    if (info.h1MarginTop < 20 || info.h2MarginTop < 40) throw new Error(`expected generous room above headings, got h1=${info.h1MarginTop}, h2=${info.h2MarginTop}`);
    if (info.h1Indent !== 0) throw new Error(`expected heading textIndent=0, got ${info.h1Indent}`);
    if (info.afterHeadingIndent !== 0) throw new Error(`expected paragraph after heading textIndent=0, got ${info.afterHeadingIndent}`);
  });

  await runner.check('existing saved mark and note stay anchored at their exact words', async () => {
    const mark = await page.evaluate(() => {
      const m = document.querySelector('mark.hl[data-a*="a-hv-1"]');
      const note = document.querySelector('.margin.right .note');
      return {
        hlText: (m?.textContent || '').replace(/\u00ad/g, ''),
        blockId: m?.closest('[data-block]')?.dataset.block || '',
        noteText: note?.textContent?.trim() || '',
      };
    });
    if (mark.hlText !== 'grey breakwater') throw new Error(`expected mark on "grey breakwater", got ${JSON.stringify(mark)}`);
    if (mark.blockId !== 't-hv-1:2') throw new Error(`expected mark on t-hv-1:2, got ${mark.blockId}`);
  });

  await runner.check('foot shows current found heading name beside "n of m" and "left in this chapter"', async () => {
    const foot = await page.evaluate(() => ({
      name: document.querySelector('.read-foot .read-name')?.textContent?.trim() || '',
      count: document.querySelector('.read-foot .read-n')?.textContent?.trim() || '',
      left: document.querySelector('.read-foot .read-left')?.textContent?.trim() || '',
    }));
    if (foot.name !== 'Clara') throw new Error(`expected foot chapter name Clara, got ${JSON.stringify(foot)}`);
    if (!/\d+\s+of\s+\d+/.test(foot.count)) throw new Error(`expected "n of m" in foot, got ${JSON.stringify(foot)}`);
    if (!/\d+\s+left in this chapter/.test(foot.left)) throw new Error(`expected "N left in this chapter", got ${JSON.stringify(foot)}`);
  });

  await runner.check('the bar at the left lists found headings with page numbers and jumps cleanly', async () => {
    await nav.show(page);
    await waitInPage(page, () => document.querySelectorAll('#rail-here .rh-ch[data-heading-idx]').length === 7, null, 'left rail found headings');
    const railRows = await page.evaluate(() =>
      [...document.querySelectorAll('#rail-here .rh-ch[data-heading-idx]')].map((el) => ({
        title: el.querySelector('.rh-ch-t')?.textContent?.trim() || '',
        page: el.querySelector('.rh-ch-p')?.textContent?.trim() || '',
        on: el.classList.contains('on'),
        block: el.dataset.block,
      }))
    );
    const titles = railRows.map((r) => r.title);
    if (titles.join(',') !== 'Clara,Tomas,Nora,Elias,Clara,Tomas,Nora') {
      throw new Error(`unexpected rail titles: ${JSON.stringify(titles)}`);
    }
    if (railRows.some((r) => !/^\d+$/.test(r.page))) {
      throw new Error(`every rail heading needs a page number: ${JSON.stringify(railRows)}`);
    }
    if (railRows[0].page === railRows[4].page) {
      throw new Error(`repeated CLARA headings must have distinct page numbers: ${JSON.stringify([railRows[0], railRows[4]])}`);
    }
    if (!railRows[0].on) throw new Error(`expected first CLARA active in rail: ${JSON.stringify(railRows[0])}`);

    if (shotDir) {
      await fs.mkdir(shotDir, { recursive: true });
      await page.screenshot({ path: path.join(shotDir, 'proof-night-rail-and-heading.png') });
    }

    // Click the second CLARA (index 4, in Pages 41-80) from the left bar
    await page.click('#rail-here .rh-ch[data-heading-idx="4"]');
    await waitInPage(page, () => document.querySelector('.book .blk[data-block="t-hv-2:4"]') !== null, null, 'second CLARA block loaded');
    await page.waitForTimeout(300);

    const afterJump = await page.evaluate(() => ({
      wayBack: document.querySelector('.read-foot .way-back')?.textContent?.trim() || '',
      count: document.querySelector('.read-foot .read-n')?.textContent?.trim() || '',
      left: document.querySelector('.read-foot .read-left')?.textContent?.trim() || '',
    }));
    if (!/^Back to Clara,\s*p\.\s*\d+/.test(afterJump.wayBack)) {
      throw new Error(`expected Back button with heading and page number, got ${JSON.stringify(afterJump)}`);
    }

    // Click Back and confirm we return to the first CLARA heading in t-hv-1
    await page.click('.read-foot .way-back');
    await waitInPage(page, () => document.querySelector('.book .blk[data-block="t-hv-1:1"]') !== null, null, 'returned to first CLARA');
    await page.waitForTimeout(200);
  });

  await runner.check('Contents panel shows found headings with page numbers (no "Pages 1-40") in Proof night and Mordant day', async () => {
    await nav.hide(page);
    await page.waitForTimeout(200);
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter', { timeout: 6000 });
    await page.waitForTimeout(200);

    const contentsRows = await page.evaluate(() =>
      [...document.querySelectorAll('.page-panel .pp-row.chapter')].map((r) => ({
        title: r.querySelector('.pp-t')?.textContent?.trim() || '',
        page: r.querySelector('.pp-p')?.textContent?.trim() || '',
        here: r.classList.contains('here'),
      }))
    );
    if (contentsRows.map((r) => r.title).join(',') !== 'Clara,Tomas,Nora,Elias,Clara,Tomas,Nora') {
      throw new Error(`unexpected Contents rows: ${JSON.stringify(contentsRows)}`);
    }
    if (contentsRows.some((r) => !/^\d+$/.test(r.page))) {
      throw new Error(`every Contents row needs a page number: ${JSON.stringify(contentsRows)}`);
    }
    if (!contentsRows[0].here) throw new Error(`expected first row .here in Contents: ${JSON.stringify(contentsRows)}`);

    if (shotDir) {
      await page.screenshot({ path: path.join(shotDir, 'proof-night-contents.png') });
    }

    // Jump to TOMAS (index 1) from Contents panel
    await page.click('.page-panel .pp-row.chapter:nth-of-type(2)');
    await page.waitForTimeout(300);
    const tomasHeading = await page.evaluate(() => ({
      found: Boolean(document.querySelector('.book .blk-h.found-ch[data-block="t-hv-1:9"]')),
      wayBack: document.querySelector('.read-foot .way-back')?.textContent?.trim() || '',
    }));
    if (!tomasHeading.found) throw new Error('expected TOMAS heading block t-hv-1:9');
    if (!/^Back to Clara,\s*p\.\s*\d+/.test(tomasHeading.wayBack)) {
      throw new Error(`expected Back to Clara with page number after same-textId jump, got ${JSON.stringify(tomasHeading)}`);
    }

    if (shotDir) {
      await page.screenshot({ path: path.join(shotDir, 'proof-night-heading.png') });
    }

    // Switch to Mordant day and capture heading & Contents screenshots
    await setState('mordant', 'day');
    const mordantState = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
    }));
    if (mordantState.theme !== 'mordant' || mordantState.light !== 'day') {
      throw new Error(`expected mordant day, got ${JSON.stringify(mordantState)}`);
    }
    if (shotDir) {
      await page.screenshot({ path: path.join(shotDir, 'mordant-day-heading.png') });
      await page.keyboard.press('c');
      await page.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter', { timeout: 6000 });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(shotDir, 'mordant-day-contents.png') });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
    }
  });

  await runner.check('Search finds chapters and passages under their found headings with page numbers', async () => {
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) input', { timeout: 6000 });
    await page.fill('#finder input', 'copper sextant');
    await page.waitForFunction(() => document.querySelectorAll('#finder .fi-hit').length > 0, undefined, { timeout: 6000 });
    await page.waitForTimeout(250);
    const passageHits = await page.evaluate(() =>
      [...document.querySelectorAll('#finder .fi-hit')].map((el) => el.textContent.replace(/\s+/g, ' ').trim())
    );
    const noraHit = passageHits.find((t) => t.includes('Nora') && /p\.\s*\d+/.test(t));
    if (!noraHit) throw new Error(`expected Nora + page number in passage search, got ${JSON.stringify(passageHits)}`);
    if (passageHits.some((t) => /Pages\s+41[-–]80/.test(t))) throw new Error(`Search must not show synthetic "Pages 41-80": ${JSON.stringify(passageHits)}`);

    // Search for repeated chapter heading name "Clara" -> lists both Clara chapters with distinct page numbers
    await page.fill('#finder input', 'Clara');
    await page.waitForFunction(() => {
      const hits = [...document.querySelectorAll('#finder .fi-hit')];
      return hits.filter((r) => /\bClara\b/.test(r.textContent || '') && /p\.\s*\d+/.test(r.textContent || '')).length >= 2;
    }, undefined, { timeout: 6000 });
    await page.keyboard.press('Escape');
  });

  await runner.check('Shape A (front title entry + imprint lines + page ranges): Details, Reader Scroll & Pages, and [/] chapter stepping', async () => {
    await page.goto(`${srv.baseUrl}/#library/${shapeAId}/details`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book-sheet .bs-tabs', { timeout: 10000 });
    await page.waitForTimeout(250);
    const detInfo = await page.evaluate(() => ({
      tabs: [...document.querySelectorAll('.book-sheet .bs-tab')].map((el) => el.textContent.trim()),
    }));
    if (!detInfo.tabs.some((t) => /6 chapters/i.test(t))) {
      throw new Error(`expected "6 chapters" tab on Shape A details, got ${JSON.stringify(detInfo.tabs)}`);
    }
    await page.click('.book-sheet .bs-tab:has-text("chapter")');
    await page.waitForSelector('.book-sheet .bs-chap', { timeout: 6000 });
    const chapNames = await page.evaluate(() =>
      [...document.querySelectorAll('.book-sheet .bs-chap-name')].map((e) => e.textContent.trim())
    );
    if (chapNames.join(',') !== 'The Ferry Years,Mara,Jonas,Elena,Mara,Jonas,Elena') {
      throw new Error(`unexpected Shape A details chapters: ${JSON.stringify(chapNames)}`);
    }
    if (chapNames.some((n) => /Pages\s+1|ISBN|AVAILABLE|PUBLISHER/i.test(n))) {
      throw new Error(`imprint/page-range leaked into Shape A details: ${JSON.stringify(chapNames)}`);
    }

    // Open Reader at second MARA (in Pages 41–80) and verify Scroll + Facing Pages + [ / ] stepping
    await page.click('.book-sheet .bs-chap:nth-of-type(5)');
    await page.waitForSelector('.book .blk[data-block="t-fy-2:1"]', { timeout: 10000 });
    await page.waitForTimeout(350);
    const scrollFoot = await page.evaluate(() => ({
      name: document.querySelector('.read-foot .read-name')?.textContent?.trim() || '',
      left: document.querySelector('.read-foot .read-left')?.textContent?.trim() || '',
    }));
    if (scrollFoot.name !== 'Mara') throw new Error(`expected Mara in Shape A foot, got ${JSON.stringify(scrollFoot)}`);
    if (/Pages\s+41/i.test(scrollFoot.name)) throw new Error(`page range leaked into foot: ${JSON.stringify(scrollFoot)}`);

    // Bookmark in Mara and verify the left bar's Bookmarks tab uses page-case ("Mara", never "MARA")
    await page.keyboard.press('b');
    await page.waitForTimeout(200);
    await nav.show(page);
    await page.waitForSelector('#rail-here .rh-tabs button[role="tab"]', { timeout: 6000 });
    await page.click('#rail-here .rh-tabs button[role="tab"]:has-text("Bookmarks")');
    await waitInPage(page, () => document.querySelectorAll('#rail-here .rh-item').length > 0, null, 'Shape A rail bookmark listed');
    const shapeABm = await page.evaluate(() => [...document.querySelectorAll('#rail-here .rh-item')].map((e) => e.textContent.trim()));
    if (!shapeABm.includes('Mara') || shapeABm.includes('MARA')) {
      throw new Error(`left bar Bookmarks must use page spelling "Mara" (not "MARA"), got ${JSON.stringify(shapeABm)}`);
    }
    await nav.hide(page);
    await page.waitForTimeout(150);

    // Go back to Details and pick a DIFFERENT chapter inside the SAME stored page range (Elena, row 7 in t-fy-2):
    // must move to Elena instead of staying at Mara!
    await page.goto(`${srv.baseUrl}/#library/${shapeAId}/details`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book-sheet .bs-tab', { timeout: 10000 });
    await page.click('.book-sheet .bs-tab:has-text("chapter")');
    await page.waitForSelector('.book-sheet .bs-chap:nth-of-type(7)', { timeout: 6000 });
    await page.click('.book-sheet .bs-chap:nth-of-type(7)');
    await waitInPage(page, () => (document.querySelector('.read-foot .read-name')?.textContent?.trim() || '') === 'Elena', null, 'same-range Details row moved to Elena');
    // Return to Mara (row 5 in t-fy-2) by pressing Enter on the focused row
    await page.goto(`${srv.baseUrl}/#library/${shapeAId}/details`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book-sheet .bs-tab', { timeout: 10000 });
    await page.click('.book-sheet .bs-tab:has-text("chapter")');
    await page.locator('.book-sheet .bs-chap:nth-of-type(5)').focus();
    await page.keyboard.press('Enter');
    await waitInPage(page, () => (document.querySelector('.read-foot .read-name')?.textContent?.trim() || '') === 'Mara', null, 'Enter on same-range Details row moved to Mara');

    // Step forward with ] -> Jonas, then back with [ -> Mara
    await page.keyboard.press(']');
    await waitInPage(page, () => (document.querySelector('.read-foot .read-name')?.textContent?.trim() || '') === 'Jonas', null, 'Shape A ] steps to Jonas');
    await page.keyboard.press('[');
    await waitInPage(page, () => (document.querySelector('.read-foot .read-name')?.textContent?.trim() || '') === 'Mara', null, 'Shape A [ steps back to Mara');

    // Switch to Facing Pages (p) and check foot still shows Mara
    if (!(await page.locator('.book.turned').count())) await page.keyboard.press('p');
    await page.waitForSelector('.book.turned .blk');
    await page.waitForTimeout(300);
    const pagesFoot = await page.evaluate(() => document.querySelector('.read-foot .read-name')?.textContent?.trim() || '');
    if (pagesFoot !== 'Mara') throw new Error(`expected Mara in facing pages foot, got ${JSON.stringify(pagesFoot)}`);
    // Toggle back to Scroll
    if (await page.locator('.book.turned').count()) await page.keyboard.press('p');
    await page.waitForSelector('.book.scrolled .blk');
    await page.waitForTimeout(200);

    // Return to Book Details -> open button says "Continue on page N" and Where you paused names Mara (never Pages 41–80)
    await page.goto(`${srv.baseUrl}/#library/${shapeAId}/details`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book-sheet .bs-actions button.primary', { timeout: 10000 });
    await page.waitForTimeout(300);
    const pausedDet = await page.evaluate(() => ({
      btn: document.querySelector('.book-sheet .bs-actions button.primary')?.textContent?.trim() || '',
      where: document.querySelector('.book-sheet .bs-focus-where')?.textContent?.trim() || '',
    }));
    if (!/^Continue on page ~?\d+/.test(pausedDet.btn)) throw new Error(`expected "Continue on page N", got ${JSON.stringify(pausedDet)}`);
    if (/Pages\s+41/i.test(pausedDet.where) || !/Mara/i.test(pausedDet.where)) {
      throw new Error(`expected Where you paused to name Mara (not Pages 41–80), got ${JSON.stringify(pausedDet)}`);
    }

    // First press in Library (details flap) shows real found chapter count & names + "Continue on page N" (never Pages 1–40 / 41–80)
    await page.goto(`${srv.baseUrl}/#library/${shapeAId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-chapters', { timeout: 10000 });
    await page.waitForTimeout(250);
    const flapA = await page.evaluate(() => ({
      kicker: document.querySelector('.lib-flap .lib-flap-chapters .lib-flap-kicker')?.textContent?.trim() || '',
      names: [...document.querySelectorAll('.lib-flap .lib-flap-ch-name')].map((e) => e.textContent.trim()),
      openBtn: document.querySelector('.lib-flap .lib-flap-open')?.textContent?.trim() || '',
    }));
    if (flapA.kicker !== '6 chapters') throw new Error(`expected "6 chapters" in Library flap for Shape A, got ${JSON.stringify(flapA)}`);
    if (!flapA.names.includes('Mara') || flapA.names.some((n) => /Pages\s+1|Pages\s+41/i.test(n))) {
      throw new Error(`Library flap must show found chapters, not page ranges: ${JSON.stringify(flapA)}`);
    }
    if (!/^Continue on page ~?\d+/.test(flapA.openBtn)) throw new Error(`expected "Continue on page N" in Library flap, got ${JSON.stringify(flapA)}`);
  });

  await runner.check('Shape B (single-entry EPUB with dates + APPENDIX): Details says 4 chapters (never Section 1), [/] steps parts, Search names date', async () => {
    // First press in Library (details flap) says "4 chapters" with the date names, NEVER "1 chapter, Section 1"!
    await page.goto(`${srv.baseUrl}/#library/${shapeBId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-chapters', { timeout: 10000 });
    await page.waitForTimeout(250);
    const flapB = await page.evaluate(() => ({
      kicker: document.querySelector('.lib-flap .lib-flap-chapters .lib-flap-kicker')?.textContent?.trim() || '',
      names: [...document.querySelectorAll('.lib-flap .lib-flap-ch-name')].map((e) => e.textContent.trim()),
    }));
    if (flapB.kicker !== '4 chapters') throw new Error(`expected "4 chapters" in Library flap for Shape B (not "1 chapter"), got ${JSON.stringify(flapB)}`);
    if (flapB.names.join('|') !== 'April 7, 1928|June 2, 1910|April 6, 1928|Appendix') {
      throw new Error(`unexpected Library flap chapters for Shape B: ${JSON.stringify(flapB)}`);
    }

    await page.goto(`${srv.baseUrl}/#library/${shapeBId}/details`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book-sheet .bs-tabs', { timeout: 10000 });
    await page.waitForTimeout(250);
    const tabs = await page.evaluate(() => [...document.querySelectorAll('.book-sheet .bs-tab')].map((e) => e.textContent.trim()));
    if (!tabs.some((t) => /4 chapters/i.test(t))) {
      throw new Error(`expected "4 chapters" on Shape B details (not "1 chapter"), got ${JSON.stringify(tabs)}`);
    }
    await page.click('.book-sheet .bs-tab:has-text("chapter")');
    await page.waitForSelector('.book-sheet .bs-chap', { timeout: 6000 });
    const names = await page.evaluate(() => [...document.querySelectorAll('.book-sheet .bs-chap-name')].map((e) => e.textContent.trim()));
    if (names.join('|') !== 'April 7, 1928|June 2, 1910|April 6, 1928|Appendix') {
      throw new Error(`unexpected Shape B details chapters: ${JSON.stringify(names)}`);
    }

    // Open Reader at first date part, step with ] to June 2, 1910, verify foot & facing pages
    await page.click('.book-sheet .bs-chap:nth-of-type(1)');
    await page.waitForSelector('.book .blk-h.found-ch', { timeout: 10000 });
    await page.waitForTimeout(300);
    const firstFoot = await page.evaluate(() => document.querySelector('.read-foot .read-name')?.textContent?.trim() || '');
    if (firstFoot !== 'April 7, 1928') throw new Error(`expected "April 7, 1928" in foot, got ${JSON.stringify(firstFoot)}`);

    // Back to Details on this single-text book and click a DIFFERENT chapter (April 6, 1928): must move, not stay at April 7!
    await page.goto(`${srv.baseUrl}/#library/${shapeBId}/details`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book-sheet .bs-tab', { timeout: 10000 });
    await page.click('.book-sheet .bs-tab:has-text("chapter")');
    await page.click('.book-sheet .bs-chap:nth-of-type(3)');
    await waitInPage(page, () => (document.querySelector('.read-foot .read-name')?.textContent?.trim() || '') === 'April 6, 1928', null, 'single-text Details row moved to April 6, 1928');

    // From Library flap on this single-text book, click June 2, 1910: must move from April 6 to June 2!
    await page.goto(`${srv.baseUrl}/#library/${shapeBId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-ch', { timeout: 10000 });
    await page.click('.lib-flap .lib-flap-ch:has-text("June 2, 1910")');
    await waitInPage(page, () => (document.querySelector('.read-foot .read-name')?.textContent?.trim() || '') === 'June 2, 1910', null, 'Library flap row moved to June 2, 1910');

    // Step back with [ to April 7, 1928 and forward with ] back to June 2, 1910
    await page.keyboard.press('[');
    await waitInPage(page, () => (document.querySelector('.read-foot .read-name')?.textContent?.trim() || '') === 'April 7, 1928', null, 'Shape B [ steps back to April 7, 1928');
    await page.keyboard.press(']');
    await waitInPage(page, () => (document.querySelector('.read-foot .read-name')?.textContent?.trim() || '') === 'June 2, 1910', null, 'Shape B ] steps to June 2, 1910');

    // Search for passage in June 2, 1910 -> shows "June 2, 1910", never "Section 1"
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) input', { timeout: 6000 });
    await page.fill('#finder input', 'silver pocket watch');
    await page.waitForFunction(() => document.querySelectorAll('#finder .fi-hit').length > 0, undefined, { timeout: 6000 });
    await page.waitForTimeout(200);
    const hits = await page.evaluate(() => [...document.querySelectorAll('#finder .fi-hit')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    if (!hits.some((h) => h.includes('June 2, 1910'))) throw new Error(`expected "June 2, 1910" in Search, got ${JSON.stringify(hits)}`);
    if (hits.some((h) => /Section 1/i.test(h))) throw new Error(`Search must not show "Section 1": ${JSON.stringify(hits)}`);
    await page.keyboard.press('Escape');

    // Add a bookmark at June 2, 1910 and check the left-rail Bookmarks tab
    await page.keyboard.press('b');
    await page.waitForTimeout(200);
    await nav.show(page);
    await page.waitForSelector('#rail-here .rh-tabs button[role="tab"]', { timeout: 6000 });
    await page.click('#rail-here .rh-tabs button[role="tab"]:has-text("Bookmarks")');
    await waitInPage(page, () => document.querySelectorAll('#rail-here .rh-item').length > 0, null, 'rail bookmark listed');
    const railBm = await page.evaluate(() => [...document.querySelectorAll('#rail-here .rh-item')].map((e) => e.textContent.trim()));
    if (!railBm.some((t) => t.includes('June 2, 1910')) || railBm.some((t) => /Section 1/i.test(t))) {
      throw new Error(`rail Bookmarks must show "June 2, 1910", never "Section 1": ${JSON.stringify(railBm)}`);
    }
    await nav.hide(page);
    await page.waitForTimeout(150);

    // Morning page: stopped reading in Shape B -> shows "June 2, 1910", NEVER "Section 1"
    await page.goto(`${srv.baseUrl}/#morning`, { waitUntil: 'domcontentloaded' });
    await waitInPage(page, () => (document.querySelector('#main')?.textContent || '').includes('April Chronicle'), null, 'Morning shows April Chronicle');
    const morningText = await page.evaluate(() => document.querySelector('#main')?.textContent || '');
    if (!morningText.includes('June 2, 1910')) {
      throw new Error(`Morning page must show found chapter "June 2, 1910", got: ${morningText.slice(0, 600)}`);
    }
    if (/Section 1\b/i.test(morningText)) {
      throw new Error(`Morning page must never show "Section 1": ${morningText.slice(0, 600)}`);
    }

    // Search "Lately" (empty query) while on Morning: April Chronicle must say "June 2, 1910", never "Section 1"
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) .fi-hit', { timeout: 6000 });
    await page.waitForTimeout(200);
    const latelyHits = await page.evaluate(() => [...document.querySelectorAll('#finder .fi-hit')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    const acLately = latelyHits.filter((h) => h.includes('April Chronicle'));
    if (acLately.some((h) => /Section 1/i.test(h))) {
      throw new Error(`Search Lately must not show "Section 1": ${JSON.stringify(acLately)}`);
    }
    if (acLately.length && !acLately.some((h) => h.includes('June 2, 1910'))) {
      throw new Error(`Search Lately for April Chronicle must show "June 2, 1910": ${JSON.stringify(acLately)}`);
    }
    await page.keyboard.press('Escape');

    // Marks list in Notes (daybook): the saved mark in Shape B shows "June 2, 1910", never "Section 1"
    await page.goto(`${srv.baseUrl}/#human-memory/marks/${shapeBId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.db-note', { timeout: 10000 });
    const markRows = await page.evaluate(() => [...document.querySelectorAll('.db-note')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    if (!markRows.some((r) => r.includes('June 2, 1910')) || markRows.some((r) => /Section 1/i.test(r))) {
      throw new Error(`Notes marks list must show "June 2, 1910", never "Section 1": ${JSON.stringify(markRows)}`);
    }
  });

  await runner.check('negative book with shouted dialogue keeps its page ranges and renders no false headings', async () => {
    await nav.hide(page);
    await page.goto(`${srv.baseUrl}/#reader/${shoutId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk', { timeout: 10000 });
    await page.waitForTimeout(250);
    const falseHeadings = await page.locator('.book .blk-h.found-ch').count();
    if (falseHeadings !== 0) throw new Error(`expected 0 found headings in shouted-dialogue book, got ${falseHeadings}`);
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter', { timeout: 6000 });
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.page-panel .pp-row.chapter .pp-t')].map((e) => e.textContent.trim().replace(/\u2013/g, '-'))
    );
    if (rows.join(',') !== 'Pages 1-40,Pages 41-80') {
      throw new Error(`expected page ranges preserved, got ${JSON.stringify(rows)}`);
    }
  });
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop?.().catch(() => {});
  await fs.rm(archiveDir, { recursive: true, force: true }).catch(() => {});
}

runner.finish();
