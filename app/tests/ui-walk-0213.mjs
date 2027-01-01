// Walk-through 0.2.13 checks:
// 1. Book page groups stretches < 30 min apart (including across midnight) into one sitting.
// 2. Your reading names both end chapters (or pages only) for a multi-chapter evening.
// 3. Tall unlit wax candle at the far right of Your reading always carries a clear word and hover detail.
// 4. Candles and streak ("N days in a row" / "Longest run · N days in a row") agree and read plainly.
// 5. Unmeasured Library/Book details show "~p." until measured; Reader's "~" clears quickly at a new window size.
// 6. Removing a mark with M then noting/marking the same words dismisses "Mark removed. Undo" and prevents duplicate marks.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  launchBrowser,
  seedStarterArchive,
  startRealServer,
  waitForCondition,
} from './ui-harness.mjs';
import { ensurePages } from './helpers/reader.mjs';

const runner = createRunner();
const { check } = runner;
const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-walk-0213-'));
let srv = null;
let browser = null;

const PARA = 'The wind shifted east along the breakwater while the lamps along the quay burned low through the mist and the harbour bells rang the half hour. ';

async function seedBook(workId, title, chapterSpecs) {
  const bookDir = path.join(archiveDir, 'books', workId);
  const textDir = path.join(bookDir, 'text');
  await fs.mkdir(textDir, { recursive: true });
  const textIds = [];
  const toc = [];
  for (let i = 0; i < chapterSpecs.length; i++) {
    const spec = chapterSpecs[i];
    const textId = `t-${workId.slice(2)}-${i + 1}`;
    const blocks = Array.from({ length: spec.paras || 8 }, (_, k) => ({
      id: `${textId}:${k + 1}`,
      n: k + 1,
      kind: 'p',
      text: `${spec.lead || `Passage ${i + 1}.${k + 1}`} ${PARA.repeat(spec.repeat || 3).trim()}`,
    }));
    const words = blocks.reduce((s, b) => s + b.text.split(/\s+/).filter(Boolean).length, 0);
    const chars = blocks.reduce((s, b) => s + b.text.length, 0);
    textIds.push(textId);
    toc.push({ label: spec.title, textId, depth: 0, chars });
    await fs.writeFile(
      path.join(textDir, `${String(i + 1).padStart(3, '0')}.json`),
      JSON.stringify({ id: textId, workId, n: i + 1, title: spec.title, label: spec.label || `Chapter ${i + 1}`, lang: 'en', words, chars, blocks, footnotes: [] }, null, 2) + '\n',
    );
  }
  await fs.writeFile(
    path.join(bookDir, 'meta.json'),
    JSON.stringify({ id: workId, title, short: title, author: 'Herman Melville', kind: 'novel', language: 'English', textIds, toc }, null, 2) + '\n',
  );
  return textIds;
}

const mobyIds = await seedBook('w-whaler', 'Moby-Dick', [
  { title: 'Etymology', label: 'Etymology', paras: 4, repeat: 2, lead: 'Supplied by a late consumptive usher.' },
  { title: 'Loomings', label: 'Chapter 1', paras: 14, repeat: 3, lead: 'Call me Ishmael. Some years ago—never mind how long precisely.' },
  { title: 'The Carpet-Bag', label: 'Chapter 2', paras: 12, repeat: 3, lead: 'I stuffed a shirt or two into my old carpet-bag.' },
  { title: 'The Spouter-Inn', label: 'Chapter 3', paras: 14, repeat: 3, lead: 'Entering that gable-ended Spouter-Inn you found yourself in a wide entry.' },
  ...Array.from({ length: 24 }, (_, k) => ({ title: `Chapter ${k + 4}`, label: `Chapter ${k + 4}`, paras: 10, repeat: 2 })),
]);

const mixedIds = await seedBook('w-unnamed-front', 'Harbour Tales', [
  { title: 'Pages 1-10', label: 'Pages 1-10', paras: 6, repeat: 2 },
  { title: 'The Spouter-Inn', label: 'Chapter 2', paras: 10, repeat: 3 },
]);

const PAUSE_CARRY = 'Earlier page opening sentence before the turn that goes on past the margin. Second sentence that begins cleanly on the page where you stopped reading. Third sentence right after it.';
const PAUSE_LONG = 'Across the wide northern flats the tide drew back through every channel and wooden sluice while the lanterns along the pier swung slowly in the salt wind and the bell buoy off the outer bar tolled once for every swell that rolled in past the headland and broke over the sunken stones of the old breakwater before turning seaward again.';
const pauseBookIds = await seedBook('w-pause-quote', 'Tide Ledger', [
  { title: 'Chapter 1', label: 'Chapter 1', paras: 2, repeat: 1 },
]);
await fs.writeFile(
  path.join(archiveDir, 'books', 'w-pause-quote', 'text', '001.json'),
  JSON.stringify({
    id: pauseBookIds[0], workId: 'w-pause-quote', n: 1, title: 'Chapter 1', label: 'Chapter 1', lang: 'en',
    words: 120, chars: PAUSE_CARRY.length + PAUSE_LONG.length,
    blocks: [
      { id: `${pauseBookIds[0]}:1`, n: 1, kind: 'p', text: PAUSE_CARRY },
      { id: `${pauseBookIds[0]}:2`, n: 2, kind: 'p', text: PAUSE_LONG },
    ],
    footnotes: [],
  }, null, 2) + '\n',
);

const openPage = async (hash = '#library', { w = 1920, h = 1080, query = '?fresh&nohint&theme=proof&light=night' } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, timezoneId: 'UTC', reducedMotion: 'reduce' });
  await authenticateContext(ctx, { baseUrl: srv.baseUrl, token: srv.token });
  const p = await ctx.newPage();
  p.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  await p.goto(`${srv.baseUrl}/ui/index.html${query}${hash}`);
  return p;
};

async function writeSessions(month, rows) {
  const folder = path.join(archiveDir, 'reading', 'sessions');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, `${month}.jsonl`), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
}

async function clearSessions() {
  await fs.rm(path.join(archiveDir, 'reading', 'sessions'), { recursive: true, force: true });
}

try {
  srv = await startRealServer({ archiveDir });
  browser = await launchBrowser();

  await check('1. Book page counts stretches < 30 min apart (including across midnight) as one sitting', async () => {
    const burst = Array.from({ length: 31 }, (_, i) => {
      const s = Date.UTC(2026, 11, 20, 19, 0, i * 12);
      return {
        id: `burst-${i}`, book: 'w-whaler', chapter: mobyIds[i % 4],
        start: new Date(s).toISOString(), end: new Date(s + 11000).toISOString(),
        seconds: 11, words: 40, paceWords: 0, paceSeconds: 0, from: 0, to: 40, pages: 0.2, printed: false, kind: 'read',
      };
    });
    // One sitting across midnight (23:45-23:55 and 00:10-00:20 = 15 min gap)
    const midnight = [
      { id: 'mid-1', book: 'w-whaler', chapter: mobyIds[1], start: '2026-12-21T23:45:00Z', end: '2026-12-21T23:55:00Z', seconds: 600, words: 1500, paceWords: 1500, paceSeconds: 600, from: 0, to: 1500, pages: 6, printed: false, kind: 'read' },
      { id: 'mid-2', book: 'w-whaler', chapter: mobyIds[2], start: '2026-12-22T00:10:00Z', end: '2026-12-22T00:20:00Z', seconds: 600, words: 1500, paceWords: 1500, paceSeconds: 600, from: 0, to: 1500, pages: 6, printed: false, kind: 'read' },
    ];
    // Separate sitting (> 30 min later)
    const later = [
      { id: 'later-1', book: 'w-whaler', chapter: mobyIds[3], start: '2026-12-22T02:00:00Z', end: '2026-12-22T02:05:00Z', seconds: 300, words: 800, paceWords: 800, paceSeconds: 300, from: 0, to: 800, pages: 3, printed: false, kind: 'read' },
    ];
    await writeSessions('2026-12', [...burst, ...midnight, ...later]);

    const p = await openPage('#library/w-whaler/details');
    await p.waitForSelector('.bs-meta-foot');
    await p.waitForFunction(() => /sittings?/i.test(document.querySelector('.bs-meta-foot')?.textContent || ''));
    const foot = await p.locator('.bs-meta-foot').innerText();
    assert.ok(/\b3 sittings\b/.test(foot), `34 stretches in 3 sittings must read "3 sittings", got: ${foot}`);
    assert.ok(!/\b3[14] sittings\b/.test(foot), `must not count every stretch as a sitting: ${foot}`);
    await p.context().close();
    await clearSessions();
  });

  await check('2. Your reading names both end chapters (or pages only) for a multi-chapter evening', async () => {
    await writeSessions('2026-12', [
      { id: 'mc-1', book: 'w-whaler', chapter: mobyIds[1], start: '2026-12-26T19:00:00Z', end: '2026-12-26T19:12:00Z', seconds: 720, words: 1200, paceWords: 1200, paceSeconds: 720, from: 0, to: 1200, pages: 5, printed: false, kind: 'read' },
      { id: 'mc-2', book: 'w-whaler', chapter: mobyIds[3], start: '2026-12-26T19:13:00Z', end: '2026-12-26T19:25:00Z', seconds: 720, words: 1200, paceWords: 1200, paceSeconds: 720, from: 0, to: 1200, pages: 5, printed: false, kind: 'read' },
    ]);
    const p = await openPage('#library');
    await p.clock.setFixedTime(new Date('2026-12-26T22:00:00Z'));
    await p.waitForSelector('.lib-lead');
    await p.evaluate(() => { location.hash = '#your-reading'; });
    await p.waitForSelector('.cd-note-today');
    await p.waitForFunction(() => /Loomings to The Spouter-Inn/i.test(document.querySelector('.cd-note-today')?.innerText || ''));
    const txt = await p.locator('.cd-note-today').innerText();
    assert.ok(txt.includes('Loomings to The Spouter-Inn'), `expected both end chapters, got: ${txt}`);
    assert.ok(/p\.\s*\d+\s+to\s+\d+/i.test(txt), `expected page span alongside chapters, got: ${txt}`);
    await p.context().close();

    // When one end has no real chapter name (Pages 1-10 -> The Spouter-Inn), show pages only (never attribute whole span to The Spouter-Inn).
    await writeSessions('2026-12', [
      { id: 'un-1', book: 'w-unnamed-front', chapter: mixedIds[0], start: '2026-12-26T19:00:00Z', end: '2026-12-26T19:10:00Z', seconds: 600, words: 500, paceWords: 500, paceSeconds: 600, from: 0, to: 500, pages: 2, printed: false, kind: 'read' },
      { id: 'un-2', book: 'w-unnamed-front', chapter: mixedIds[1], start: '2026-12-26T19:11:00Z', end: '2026-12-26T19:21:00Z', seconds: 600, words: 800, paceWords: 800, paceSeconds: 600, from: 0, to: 800, pages: 4, printed: false, kind: 'read' },
    ]);
    const p2 = await openPage('#library');
    await p2.clock.setFixedTime(new Date('2026-12-26T22:00:00Z'));
    await p2.waitForSelector('.lib-lead');
    await p2.evaluate(() => { location.hash = '#your-reading'; });
    await p2.waitForSelector('.cd-note-today');
    await p2.waitForFunction(() => /p\.\s*\d+\s+to\s+\d+/i.test(document.querySelector('.cd-note-today')?.innerText || ''));
    const txt2 = await p2.locator('.cd-note-today').innerText();
    assert.ok(!txt2.includes('The Spouter-Inn'), `multi-chapter evening with unnamed opening must omit single chapter name: ${txt2}`);
    assert.ok(/Harbour Tales,\s*p\.\s*\d+\s+to\s+\d+/i.test(txt2), `expected book + pages only, got: ${txt2}`);
    await p2.context().close();
    await clearSessions();
  });

  await check('3. Tall unlit candle at far right always says what it is (even without pace) and answers on hover', async () => {
    // 3-minute session (< 5 min so pace is unknown -> remainingSeconds is null)
    await writeSessions('2026-12', [
      { id: 'short-1', book: 'w-whaler', chapter: mobyIds[1], start: '2026-12-26T20:00:00Z', end: '2026-12-26T20:03:00Z', seconds: 180, words: 400, paceWords: 0, paceSeconds: 0, from: 0, to: 400, pages: 2, printed: false, kind: 'read' },
    ]);
    const p = await openPage('#library');
    await p.clock.setFixedTime(new Date('2026-12-26T22:00:00Z'));
    await p.waitForSelector('.lib-lead');
    await p.evaluate(() => { location.hash = '#your-reading'; });
    await p.waitForSelector('.cd-wax-left');
    const waxText = (await p.locator('.cd-wax-left').innerText()).trim();
    assert.ok(/left/i.test(waxText), `unlit wax candle must be labelled even before pace is known, got: ${waxText}`);

    await p.locator('.cd-book-hit').hover();
    await p.waitForSelector('.cd-book-follow');
    const hoverText = (await p.locator('.cd-book-follow').innerText()).trim();
    assert.ok(hoverText.includes('Moby-Dick') && /left/i.test(hoverText), `hovering unlit wax/book must explain what is left: ${hoverText}`);
    await p.context().close();
    await clearSessions();
  });

  await check('4. Candles and streak agree: 10 consecutive candles (even with short 2-min days) say 10 days in a row; gaps say 10 days + Longest run', async () => {
    // Case A: 10 consecutive days (Dec 17..26), day 5 (Dec 21) is only 2 minutes (120 s) -> still a candle, so streak MUST be 10 days in a row!
    const tenConsec = Array.from({ length: 10 }, (_, i) => {
      const day = 17 + i;
      const secs = i === 4 ? 120 : 900;
      return {
        id: `c-${day}`, book: 'w-whaler', chapter: mobyIds[1],
        start: `2026-12-${day}T20:00:00Z`, end: `2026-12-${day}T20:${String(secs / 60).padStart(2, '0')}:00Z`,
        seconds: secs, words: secs * 3, paceWords: secs >= 300 ? secs * 3 : 0, paceSeconds: secs >= 300 ? secs : 0,
        from: 0, to: secs * 3, pages: 4, printed: false, kind: 'read',
      };
    });
    await writeSessions('2026-12', tenConsec);
    const p = await openPage('#library');
    await p.clock.setFixedTime(new Date('2026-12-26T22:00:00Z'));
    await p.waitForSelector('.lib-lead');
    await p.evaluate(() => { location.hash = '#your-reading'; });
    await p.waitForSelector('.cd-note-streak');
    assert.equal(await p.locator('.cd-hit').count(), 10, '10 consecutive candles');
    const streakA = (await p.locator('.cd-note-streak').innerText()).trim();
    assert.equal(streakA, '10 days in a row', `10 consecutive candles must agree with streak, got: ${streakA}`);
    await p.context().close();

    // Case B: 10 non-consecutive days in December (4 in a row, gap, 3 in a row, gap, 3 in a row; today Dec 26 has no gap-free run of 10)
    const daysB = [10, 11, 12, 13, 15, 16, 17, 20, 21, 24];
    const tenGapped = daysB.map(day => ({
      id: `g-${day}`, book: 'w-whaler', chapter: mobyIds[1],
      start: `2026-12-${day}T20:00:00Z`, end: `2026-12-${day}T20:15:00Z`,
      seconds: 900, words: 2400, paceWords: 2400, paceSeconds: 900,
      from: 0, to: 2400, pages: 8, printed: false, kind: 'read',
    }));
    await writeSessions('2026-12', tenGapped);
    const p2 = await openPage('#library');
    await p2.clock.setFixedTime(new Date('2026-12-26T22:00:00Z'));
    await p2.waitForSelector('.lib-lead');
    await p2.evaluate(() => { location.hash = '#your-reading'; });
    await p2.waitForSelector('.cd-note-streak-only');
    assert.equal(await p2.locator('.cd-hit').count(), 10, '10 candles across the month');
    const period = (await p2.locator('.cd-period').innerText()).trim();
    const streakB = (await p2.locator('.cd-note-streak-only').innerText()).trim();
    assert.ok(period.includes('10 days'), `header names the 10 days on the table: ${period}`);
    assert.equal(streakB, 'Longest run · 4 days in a row', `non-active longest streak reads plainly: ${streakB}`);
    await p2.context().close();

    // Case C: a sitting across the 04:00 day boundary puts only 30s on Dec 24 (< 1 min) and 5 min on Dec 25,
    // plus 5 min on Dec 26. Both heading "N days" and "days in a row" require >= 1 min, so both count 2 days.
    await writeSessions('2026-12', [
      { id: 'split-1', book: 'w-whaler', chapter: mobyIds[1], start: '2026-12-25T03:59:30Z', end: '2026-12-25T04:05:00Z', seconds: 330, words: 800, paceWords: 800, paceSeconds: 330, from: 0, to: 800, pages: 3, printed: false, kind: 'read' },
      { id: 'split-2', book: 'w-whaler', chapter: mobyIds[1], start: '2026-12-26T20:00:00Z', end: '2026-12-26T20:10:00Z', seconds: 600, words: 1500, paceWords: 1500, paceSeconds: 600, from: 0, to: 1500, pages: 6, printed: false, kind: 'read' },
    ]);
    const p3 = await openPage('#library');
    await p3.clock.setFixedTime(new Date('2026-12-26T22:00:00Z'));
    await p3.waitForSelector('.lib-lead');
    await p3.evaluate(() => { location.hash = '#your-reading'; });
    await p3.waitForSelector('.cd-note-streak');
    const periodC = (await p3.locator('.cd-period').innerText()).trim();
    const streakC = (await p3.locator('.cd-note-streak').innerText()).trim();
    assert.ok(periodC.includes('2 days') && !periodC.includes('3 days'), `heading must count only >= 1 min days: ${periodC}`);
    assert.equal(streakC, '2 days in a row', `streak must agree with heading day count: ${streakC}`);
    await p3.context().close();
    await clearSessions();
  });

  await check('5. Unmeasured Library & Book details show ~p. until measured; Reader ~ settles quickly after resizing to a new window size', async () => {
    // 5a: Before opening w-whaler in Reader, Library details and Book details must mark chapter 2+ estimates with ~p.
    const p = await openPage('#library/w-whaler');
    await p.waitForSelector('.lib-flap:not([hidden]) .lib-flap-chapters .lib-flap-ch-pg');
    const beforeFlap = await p.locator('.lib-flap .lib-flap-ch-pg').allInnerTexts();
    assert.ok(!beforeFlap[0].includes('~') && /p\.\s*1\b/.test(beforeFlap[0]), `chapter 1 is always p. 1: ${JSON.stringify(beforeFlap)}`);
    assert.ok(beforeFlap.slice(1).every(s => s.startsWith('~p.')), `unmeasured chapters 2+ must show ~p., got: ${JSON.stringify(beforeFlap)}`);

    await p.evaluate(() => { location.hash = '#library/w-whaler/details'; });
    await p.waitForSelector('.bs-tab');
    await p.locator('.bs-tab', { hasText: /chapter/i }).click();
    await p.waitForSelector('.bs-chap .bs-pg');
    const beforeDetails = await p.locator('.bs-chap .bs-pg').allInnerTexts();
    assert.ok(beforeDetails[1].startsWith('~p.'), `book details unmeasured chapter 2 must show ~p., got: ${beforeDetails[1]}`);

    // 5b: Open Reader on Chapter 3 (mid-book!) at 1920x1080, wait for measurement, then resize to 1280x800 (new uncached window size).
    await p.evaluate((tid) => { location.hash = `#reader/${tid}`; }, mobyIds[3]);
    await p.waitForFunction(() => window.AX?.state?.page?.id && window.AX.state.page.bookPages?.complete, null, { timeout: 15000 });
    await p.evaluate(() => { location.hash = '#library/w-whaler'; });
    await p.waitForSelector('.lib-flap:not([hidden]) .lib-flap-ch-pg');
    const afterFlap = await p.locator('.lib-flap .lib-flap-ch-pg').allInnerTexts();
    assert.ok(afterFlap.every(s => /^p\.\s*\d/.test(s) && !s.includes('~')), `measured chapters drop ~ in Library details: ${JSON.stringify(afterFlap)}`);

    // Reopen Reader at Chapter 3 at 1920x1080 (now cached & certain), then resize to a brand-new window size 1280x800.
    await p.evaluate((tid) => { location.hash = `#reader/${tid}`; }, mobyIds[3]);
    await p.waitForFunction(() => window.AX?.state?.page?.bookPages?.certain === true, null, { timeout: 10000 });
    const t0 = Date.now();
    await p.setViewportSize({ width: 1280, height: 800 });
    // Without turning a page or clicking, the new window size must measure and drop "~" quickly (< 10s, never > 30s).
    await p.waitForFunction(
      () => window.AX?.state?.page?.bookPages?.complete === true
        && window.AX.state.page.bookPages.certain === true
        && !document.querySelector('.read-n .read-approx'),
      null,
      { timeout: 10000 },
    );
    const elapsedMs = Date.now() - t0;
    assert.ok(elapsedMs < 10000, `Reader "~" must clear quickly after resize (took ${elapsedMs}ms)`);
    await p.context().close();
  });

  await check('6. Removing a mark with M then writing a note or re-marking the same words dismisses "Mark removed. Undo" and prevents duplicate marks', async () => {
    const p = await openPage(`#reader/${mobyIds[1]}`);
    await p.waitForSelector('.book .blk');

    const selectOpening = () => p.evaluate(async (tid) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blk = document.querySelector(`[data-block="${tid}:1"]`);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(rangeOf(blk, 0, 16));
    }, mobyIds[1]);

    // Mark with M
    await selectOpening();
    await p.keyboard.press('m');
    await p.waitForSelector(`[data-block="${mobyIds[1]}:1"] mark.hl`);
    await waitForCondition(async () => (await p.evaluate(() => window.ALEXANDRIA.annotations.length)) >= 1, 'mark saved');

    // Remove mark with M -> "Mark removed." + Undo appears
    await selectOpening();
    await p.keyboard.press('m');
    await p.waitForFunction(() => document.querySelector('.read-foot')?.classList.contains('saying')
      && (document.querySelector('.read-foot')?.textContent || '').includes('Mark removed.'));

    // Select the same words and press N to write a note -> "Mark removed. Undo" must disappear right away
    await selectOpening();
    await p.keyboard.press('n');
    await p.waitForFunction(() => !document.querySelector('.read-foot')?.classList.contains('saying'));
    await p.keyboard.type('My note on Ishmael');
    await p.keyboard.press('Escape');
    await waitForCondition(async () => (await p.evaluate(() => window.ALEXANDRIA.annotations.some(a => a.note === 'My note on Ishmael'))), 'note saved');

    // Ctrl+Z (Undo) must NOT restore the superseded mark or create a duplicate on the same words
    await p.keyboard.press('Control+z');
    await p.waitForTimeout(250);
    const counts = await p.evaluate((tid) => ({
      chapterMarks: window.AX.state.page.chapter.marks.filter(m => !m.gone && m.block === `${tid}:1`).length,
      archiveAnns: window.ALEXANDRIA.annotations.filter(a => a.target === `${tid}:1`).length,
    }), mobyIds[1]);
    assert.equal(counts.chapterMarks, 1, `expected exactly 1 mark on those words, got ${JSON.stringify(counts)}`);
    assert.equal(counts.archiveAnns, 1, `expected exactly 1 saved annotation on those words, got ${JSON.stringify(counts)}`);

    // Also verify M remove -> M re-mark on a second passage dismisses "Mark removed. Undo" immediately
    const selectSecond = () => p.evaluate(async (tid) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blk = document.querySelector(`[data-block="${tid}:2"]`);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(rangeOf(blk, 0, 18));
    }, mobyIds[1]);
    await selectSecond();
    await p.keyboard.press('m');
    await p.waitForSelector(`[data-block="${mobyIds[1]}:2"] mark.hl`);
    await waitForCondition(async () => (await p.evaluate((tid) => window.ALEXANDRIA.annotations.some(a => a.target === `${tid}:2`), mobyIds[1])), 'second mark saved');
    await selectSecond();
    await p.keyboard.press('m');
    await p.waitForFunction(() => document.querySelector('.read-foot')?.classList.contains('saying')
      && (document.querySelector('.read-foot')?.textContent || '').includes('Mark removed.'));
    await selectSecond();
    await p.keyboard.press('m');
    await p.waitForFunction(() => !document.querySelector('.read-foot')?.classList.contains('saying'));
    await p.keyboard.press('Control+z');
    await p.waitForTimeout(200);
    const secondCount = await p.evaluate((tid) => window.AX.state.page.chapter.marks.filter(m => !m.gone && m.block === `${tid}:2`).length, mobyIds[1]);
    assert.equal(secondCount, 1, 're-marking the same words clears Undo and never creates a duplicate mark');

    // Removing a NOTE with words must NEVER lose its Undo when marking partly overlapping, exact same, or inside words;
    // restoring brings the note back with its words intact beside the new mark.
    const selectSpan = (blkNum, a, b) => p.evaluate(async ([tid, bn, s0, s1]) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blk = document.querySelector(`[data-block="${tid}:${bn}"]`);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(rangeOf(blk, s0, s1));
    }, [mobyIds[1], blkNum, a, b]);

    const noteCases = [
      { name: 'partly overlapping', blk: 3, noteSpan: [0, 24], markSpan: [16, 40], text: 'Keep across partial overlap' },
      { name: 'exact same passage', blk: 4, noteSpan: [0, 24], markSpan: [0, 24], text: 'Keep across exact same passage' },
      { name: 'inside passage', blk: 5, noteSpan: [0, 32], markSpan: [6, 20], text: 'Keep across inside mark' },
    ];
    for (const tc of noteCases) {
      await selectSpan(tc.blk, tc.noteSpan[0], tc.noteSpan[1]);
      await p.keyboard.press('n');
      await p.waitForTimeout(80);
      await p.keyboard.type(tc.text);
      await p.keyboard.press('Escape');
      await waitForCondition(async () => (await p.evaluate((txt) => window.ALEXANDRIA.annotations.some(a => a.note === txt), tc.text)), `${tc.name}: note saved`);

      // Remove the note via Unmark in the selection bar -> "Note removed." + Undo appears
      await selectSpan(tc.blk, tc.noteSpan[0], tc.noteSpan[1]);
      await p.waitForSelector('.selbar:not([hidden])');
      await p.locator('.selbar button', { hasText: 'Unmark' }).click();
      await p.waitForFunction(() => document.querySelector('.read-foot')?.classList.contains('saying')
        && (document.querySelector('.read-foot')?.textContent || '').includes('Note removed.'));

      // Mark the new span (partly overlapping / same / inside) -> "Note removed." + Undo MUST stay!
      await selectSpan(tc.blk, tc.markSpan[0], tc.markSpan[1]);
      await p.waitForSelector('.selbar:not([hidden])');
      await p.locator('.selbar button', { hasText: /^Mark\b/ }).click();
      await p.waitForTimeout(250);
      const stillSaying = await p.evaluate(() => ({
        saying: Boolean(document.querySelector('.read-foot')?.classList.contains('saying')),
        text: document.querySelector('.read-foot')?.textContent || '',
      }));
      assert.ok(stillSaying.saying && stillSaying.text.includes('Note removed.'), `${tc.name}: Undo must stay after marking: ${JSON.stringify(stillSaying)}`);

      // Restore via Ctrl+Z -> note comes back with its words intact, standing beside the new mark!
      await p.keyboard.press('Control+z');
      await waitForCondition(async () => (await p.evaluate((txt) => window.ALEXANDRIA.annotations.some(a => a.note === txt), tc.text)), `${tc.name}: note restored by Undo`);
      const afterRestore = await p.evaluate(([tid, bn, txt]) => {
        const blkId = `${tid}:${bn}`;
        const live = window.AX.state.page.chapter.marks.filter(m => !m.gone && m.block === blkId);
        return { count: live.length, hasNote: live.some(m => m.note === txt), hasPlain: live.some(m => !m.note) };
      }, [mobyIds[1], tc.blk, tc.text]);
      assert.equal(afterRestore.count, 2, `${tc.name}: restored note must stand beside the new mark (${JSON.stringify(afterRestore)})`);
      assert.equal(afterRestore.hasNote, true, `${tc.name}: restored note words missing`);
      assert.equal(afterRestore.hasPlain, true, `${tc.name}: new mark must remain alongside restored note`);
    }

    // Removing a plain mark and marking only a partly overlapping span also keeps Undo.
    await p.evaluate((tid) => { document.querySelector(`[data-block="${tid}:6"]`)?.scrollIntoView({ block: 'center' }); }, mobyIds[1]);
    await selectSpan(6, 0, 22);
    await p.waitForSelector('.selbar:not([hidden])');
    await p.locator('.selbar button', { hasText: /^Mark\b/ }).click();
    await waitForCondition(async () => (await p.evaluate((tid) => window.ALEXANDRIA.annotations.some(a => a.target === `${tid}:6`), mobyIds[1])), 'plain mark saved');
    await selectSpan(6, 0, 22);
    await p.waitForSelector('.selbar:not([hidden])');
    await p.locator('.selbar button', { hasText: 'Unmark' }).click();
    await p.waitForFunction(() => (document.querySelector('.read-foot')?.textContent || '').includes('Mark removed.'));
    await selectSpan(6, 14, 34);
    await p.waitForSelector('.selbar:not([hidden])');
    await p.locator('.selbar button', { hasText: /^Mark\b/ }).click();
    await p.waitForTimeout(200);
    const plainStill = await p.evaluate(() => document.querySelector('.read-foot')?.classList.contains('saying') && (document.querySelector('.read-foot')?.textContent || '').includes('Mark removed.'));
    assert.equal(plainStill, true, 'plain mark Undo must stay when only partly overlapping words are marked');
    await p.context().close();
  });

  await check('7. Background page counting pauses while turning pages (6x CPU Moby-Dick ch. 67) and slices cleanly when standing still', async () => {
    const mobyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-moby-paging-'));
    let mobySrv = null;
    try {
      seedStarterArchive(mobyDir);
      mobySrv = await startRealServer({ archiveDir: mobyDir });
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', reducedMotion: 'reduce' });
      await authenticateContext(ctx, { baseUrl: mobySrv.baseUrl, token: mobySrv.token });
      const p = await ctx.newPage();
      p.setDefaultTimeout(30000);
      const cdp = await ctx.newCDPSession(p);

      await p.goto(`${mobySrv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`);
      await p.waitForSelector('.lib-lead');
      const ch67 = await p.evaluate(() => {
        const moby = window.ALEXANDRIA.works.find(w => /moby/i.test(w.id) || /moby/i.test(w.title || ''));
        const list = moby?.textIds || moby?.toc?.map(t => t.textId) || [];
        return list[Math.min(67, list.length - 1)];
      });
      assert.ok(ch67, 'Moby-Dick chapter 67 found');

      await p.evaluate((tid) => { location.hash = `#reader/${tid}`; }, ch67);
      await p.waitForSelector('.book .blk');
      await ensurePages(p, true);
      await p.waitForTimeout(500);

      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
      await p.evaluate(() => {
        window.__lt = [];
        window.__po = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) window.__lt.push({ start: e.startTime, dur: e.duration });
        });
        window.__po.observe({ entryTypes: ['longtask'] });
        window.__kp = [];
        window.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowRight') {
            const t0 = performance.now();
            requestAnimationFrame(() => requestAnimationFrame(() => {
              window.__kp.push(performance.now() - t0);
            }));
          }
        }, { capture: true });
      });

      // Resize window, then press ArrowRight every 650ms for 30s (exact reviewer benchmark)
      await p.setViewportSize({ width: 1280, height: 800 });
      await p.waitForTimeout(200);
      await p.evaluate(() => { window.__lt.length = 0; window.__kp.length = 0; });
      const exactBefore = await p.evaluate(() => window.AX?.state?.page?.bookPages?.exactCount || 0);
      const tStart = Date.now();
      while (Date.now() - tStart < 30000) {
        await p.keyboard.press('ArrowRight');
        await p.waitForTimeout(650);
      }
      await p.waitForTimeout(200);
      const turnStats = await p.evaluate(() => {
        const kp = [...window.__kp].sort((a, b) => a - b);
        const pct = (arr, q) => arr.length ? +arr[Math.min(arr.length - 1, Math.floor(arr.length * q))].toFixed(1) : 0;
        const lt = window.__lt.filter(x => x.dur >= 50);
        return {
          keys: kp.length,
          medianMs: pct(kp, 0.5),
          p90Ms: pct(kp, 0.9),
          longTasks: lt.length,
          longTaskSumMs: Math.round(lt.reduce((s, x) => s + x.dur, 0)),
          longTaskMaxMs: lt.length ? Math.round(Math.max(...lt.map(x => x.dur))) : 0,
          exactAfter: window.AX?.state?.page?.bookPages?.exactCount || 0,
        };
      });
      console.log('MOBY_6X_TURNING:', JSON.stringify({ exactBefore, ...turnStats }));

      // Wait 2.2s quiet, then resize to a fresh window size and stand still until counting finishes.
      await p.waitForTimeout(2200);
      await p.evaluate(() => { window.__lt.length = 0; });
      const standStart = Date.now();
      await p.setViewportSize({ width: 1360, height: 840 });
      await p.waitForFunction(() => Boolean(window.AX?.state?.page?.bookPages?.complete && window.AX?.state?.page?.bookPages?.certain), null, { timeout: 25000 });
      const settledMs = Date.now() - standStart;
      const standStats = await p.evaluate(() => {
        const lt = window.__lt.filter(x => x.dur >= 50);
        return {
          longTasks: lt.length,
          longTaskSumMs: Math.round(lt.reduce((s, x) => s + x.dur, 0)),
          longTaskMaxMs: lt.length ? Math.round(Math.max(...lt.map(x => x.dur))) : 0,
        };
      });
      console.log('MOBY_6X_STANDING:', JSON.stringify({ settledMs, ...standStats }));

      // Background idle counting must NOT run during active 650ms turning (exactCount only advances for newly visited chapters).
      assert.ok(turnStats.exactAfter - exactBefore <= 15, `background counting ran while turning pages: exactCount jumped ${exactBefore} -> ${turnStats.exactAfter}`);
      assert.ok(settledMs < 20000, `standing still after resize took too long: ${settledMs}ms`);

      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await ctx.close();
    } finally {
      if (mobySrv) await mobySrv.stop();
      await fs.rm(mobyDir, { recursive: true, force: true });
    }
  });

  await check('8. "Where you paused" quotes the same first whole sentence of the stopped page in Library details and Book details, ending cleanly or with ellipsis', async () => {
    const p = await openPage('#library');
    await p.waitForSelector('.lib-lead');
    await p.evaluate(async ([tid, carry]) => {
      const { store } = await import('/ui/js/store.js');
      // Stop deep inside sentence 1 (carryover from previous page): must quote sentence 2 (first whole sentence on this page).
      const atMidCarry = carry.indexOf('before the turn') + 5;
      store.set('place.w-pause-quote', { book: 0.45, textId: tid, block: `${tid}:1`, at: atMidCarry });
      const w = window.ALEXANDRIA.get('w-pause-quote');
      if (w) w.progress = 0.45;
      location.hash = '#library/w-pause-quote';
    }, [pauseBookIds[0], PAUSE_CARRY]);
    await p.waitForSelector('.lib-flap:not([hidden]) .lib-flap-excerpt-text');
    const flapQuote1 = (await p.locator('.lib-flap-excerpt-text').innerText()).trim();

    await p.evaluate(() => { location.hash = '#library/w-pause-quote/details'; });
    await p.waitForSelector('.bs-focus-quote');
    const detailsQuote1 = (await p.locator('.bs-focus-quote').innerText()).trim();

    assert.equal(flapQuote1, detailsQuote1, `Library card and Book page must quote the exact same paused passage: flap=${JSON.stringify(flapQuote1)} details=${JSON.stringify(detailsQuote1)}`);
    assert.ok(flapQuote1.startsWith('Second sentence that begins cleanly'), `must skip carryover fragment and start at first whole sentence on the stopped page, got: ${flapQuote1}`);
    assert.ok(/[.!?…]$/.test(flapQuote1), `must end cleanly at a sentence or ellipsis, got: ${flapQuote1}`);

    // Now stop at the start of the 350+ char sentence in block 2 -> both quote identically and end with an ellipsis (never mid-word).
    await p.evaluate(async (tid) => {
      const { store } = await import('/ui/js/store.js');
      store.set('place.w-pause-quote', { book: 0.72, textId: tid, block: `${tid}:2`, at: 0 });
      location.hash = '#library/w-pause-quote';
    }, pauseBookIds[0]);
    await p.waitForSelector('.lib-flap:not([hidden]) .lib-flap-excerpt-text');
    await p.waitForFunction(() => (document.querySelector('.lib-flap-excerpt-text')?.textContent || '').includes('northern flats'));
    const flapQuote2 = (await p.locator('.lib-flap-excerpt-text').innerText()).trim();

    await p.evaluate(() => { location.hash = '#library/w-pause-quote/details'; });
    await p.waitForSelector('.bs-focus-quote');
    await p.waitForFunction(() => (document.querySelector('.bs-focus-quote')?.textContent || '').includes('northern flats'));
    const detailsQuote2 = (await p.locator('.bs-focus-quote').innerText()).trim();

    assert.equal(flapQuote2, detailsQuote2, `long paused sentence must match identically: flap=${JSON.stringify(flapQuote2)} details=${JSON.stringify(detailsQuote2)}`);
    assert.ok(flapQuote2.endsWith('…'), `overlong paused sentence must end with ellipsis, got: ${flapQuote2}`);
    await p.context().close();
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  await fs.rm(archiveDir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
