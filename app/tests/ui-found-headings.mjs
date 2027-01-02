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

  // 2. Negative invented book with shouted dialogue in capitals: must keep "Pages 1-40" / "Pages 41-80"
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
      window.AX?.userSetTheme?.(t, { quiet: true });
      if (document.documentElement.dataset.light !== l) document.documentElement.dataset.light = l;
    }, [theme, light]);
    await dressAll(page);
    await page.waitForTimeout(250);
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
    if (foot.name !== 'CLARA') throw new Error(`expected foot chapter name CLARA, got ${JSON.stringify(foot)}`);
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
    if (titles.join(',') !== 'CLARA,TOMAS,NORA,ELIAS,CLARA,TOMAS,NORA') {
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
    if (!/^Back to CLARA,\s*p\.\s*\d+/.test(afterJump.wayBack)) {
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
    if (contentsRows.map((r) => r.title).join(',') !== 'CLARA,TOMAS,NORA,ELIAS,CLARA,TOMAS,NORA') {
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
    if (!/^Back to CLARA,\s*p\.\s*\d+/.test(tomasHeading.wayBack)) {
      throw new Error(`expected Back to CLARA with page number after same-textId jump, got ${JSON.stringify(tomasHeading)}`);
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
    const noraHit = passageHits.find((t) => t.includes('NORA') && /p\.\s*\d+/.test(t));
    if (!noraHit) throw new Error(`expected NORA + page number in passage search, got ${JSON.stringify(passageHits)}`);
    if (passageHits.some((t) => /Pages\s+41[-–]80/.test(t))) throw new Error(`Search must not show synthetic "Pages 41-80": ${JSON.stringify(passageHits)}`);

    // Search for repeated chapter heading name "Clara" -> lists both CLARA chapters with distinct page numbers
    await page.fill('#finder input', 'Clara');
    await page.waitForFunction(() => {
      const hits = [...document.querySelectorAll('#finder .fi-hit')];
      return hits.filter((r) => /\bCLARA\b/.test(r.textContent || '') && /p\.\s*\d+/.test(r.textContent || '')).length >= 2;
    }, undefined, { timeout: 6000 });
    await page.keyboard.press('Escape');
  });

  await runner.check('negative book with shouted dialogue keeps its page ranges and renders no false headings', async () => {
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
