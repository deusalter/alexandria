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
  startRealServer,
  waitForCondition,
} from './ui-harness.mjs';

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
    await p.context().close();
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  await fs.rm(archiveDir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
