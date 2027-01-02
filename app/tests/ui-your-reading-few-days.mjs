// Verifies Your reading with few days (1, 3, 7, 8, 10, 14, 30): smooth camera pullback,
// natural candle proportions & holders, Proof single-line callout & clean break before "p.",
// Proof full-month streak thread (only today burns), empty-day slots, Sunday-evening start,
// and after-midnight reading obeying the app's day boundary.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(), { check } = t.runner;
t.timezoneId = 'UTC';

function clearSessions(dir) {
  const folder = path.join(dir, 'reading', 'sessions');
  if (fs.existsSync(folder)) {
    for (const f of fs.readdirSync(folder)) {
      if (f.endsWith('.jsonl')) fs.rmSync(path.join(folder, f), { force: true });
    }
  }
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

function writeRows(dir, rows) {
  const folder = clearSessions(dir);
  const byMonth = new Map();
  for (const row of rows) {
    const mk = row.start.slice(0, 7);
    const list = byMonth.get(mk) || [];
    list.push(JSON.stringify(row));
    byMonth.set(mk, list);
  }
  for (const [mk, lines] of byMonth) {
    fs.writeFileSync(path.join(folder, mk + '.jsonl'), lines.join('\n') + '\n');
  }
}

function makeDayRows(daysCount, { startHour = 20, gaps = [] } = {}) {
  const rows = [];
  const durations = [44, 32, 58, 26, 48, 36, 62, 22, 52, 40, 34, 68, 28, 46, 30];
  for (let i = daysCount - 1; i >= 0; i--) {
    if (gaps.includes(i)) continue;
    const d = new Date(Date.UTC(2026, 11, 26 - i, startHour, 15));
    const mins = durations[i % durations.length];
    const seconds = mins * 60;
    const words = Math.round(mins * 230);
    rows.push({
      id: `few-${daysCount}-${i}`,
      book: 'w-moby-dick',
      chapter: 't-moby-dick-66',
      start: d.toISOString(),
      end: new Date(+d + seconds * 1000).toISOString(),
      kind: 'read',
      from: 0,
      to: words,
      seconds,
      words,
      paceWords: words,
      paceSeconds: seconds,
      pages: words / 250,
      printed: false,
    });
  }
  return rows;
}

await check('1, 3, 7, 8, 10, 14 and 30 days pull back continuously without jumps or thin towers', async () => {
  const p = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080, query: '?theme=proof&light=night' });
  const results = await p.evaluate(async () => {
    const { readingDays } = await import('/ui/reading/days.js');
    const { buildCandleTable } = await import('/ui/reading/candles-data.js');
    const { computeLayout } = await import('/ui/reading/candles-art.js');
    const now = Date.parse('2026-12-26T22:15:00Z');
    const out = [];
    for (const daysCount of [1, 3, 7, 8, 10, 14, 21, 22, 30]) {
      const rows = [];
      for (let i = daysCount - 1; i >= 0; i--) {
        const d = new Date(Date.UTC(2026, 11, 26 - i, 20, 0));
        const seconds = 44 * 60;
        const words = 10000;
        rows.push({
          id: `c-${daysCount}-${i}`, book: 'w-moby-dick', chapter: 't-moby-dick-66',
          start: d.toISOString(), end: new Date(+d + seconds * 1000).toISOString(),
          kind: 'read', from: 0, to: words, seconds, words, paceWords: words, paceSeconds: seconds, pages: 40, printed: false,
        });
      }
      const data = readingDays(rows, {}, now);
      const table = buildCandleTable(data);
      const layout = computeLayout(table, 1560, 840, 1.15, { remainingFrac: 0.52, finished: false }, { pages: 820, highestFrac: 0.48 });
      const todayC = layout.candles.at(-1);
      out.push({
        daysCount,
        mode: table.mode,
        slots: table.slots.length,
        near: layout.near,
        candleW: todayC.w,
        candleH: todayC.h,
        holderH: todayC.holder.h,
        holderW: todayC.holder.w,
        bookW: layout.book.w,
        flameW: layout.flameW,
        sitsOnTable: todayC.y + todayC.holder.h === layout.tableY,
        sceneW: (layout.book.waxX + layout.book.waxW / 2) - (layout.candles[0].x - layout.candles[0].w / 2),
      });
    }
    return out;
  });

  // Natural candle proportions on 1 day (never a thin tower) and substantial presence
  const d1 = results[0];
  ok(d1.candleW >= 80, `1-day candle is substantial (w=${d1.candleW})`);
  ok(d1.candleH / d1.candleW <= 3.5, `1-day candle is not a thin tower (h/w=${(d1.candleH / d1.candleW).toFixed(2)})`);
  ok(d1.sceneW >= 720, `1-day still-life fills the table (sceneW=${Math.round(d1.sceneW)})`);
  ok(results.every(r => r.sitsOnTable && r.holderH >= 5 && r.holderW > r.candleW), 'every candle rests in a wider holder on tableY');

  // Monotonic pullback with no jump between 7 and 8 or between 21 and 22 (full month transition)
  for (let i = 1; i < results.length; i++) {
    const prev = results[i - 1], cur = results[i];
    ok(cur.near <= prev.near + 0.001, `nearness steps smoothly ${prev.daysCount} -> ${cur.daysCount}`);
    ok(cur.candleW <= prev.candleW + 2, `candle width steps smoothly ${prev.daysCount} -> ${cur.daysCount}`);
    ok(cur.bookW <= prev.bookW + 2, `book width steps smoothly ${prev.daysCount} -> ${cur.daysCount}`);
  }
  const d7 = results.find(r => r.daysCount === 7);
  const d8 = results.find(r => r.daysCount === 8);
  ok(Math.abs(d7.candleW - d8.candleW) <= 12, `no width jump 7->8 (${d7.candleW} -> ${d8.candleW})`);
  ok(Math.abs(d7.bookW - d8.bookW) <= 24, `no book jump 7->8 (${d7.bookW} -> ${d8.bookW})`);
  const d21 = results.find(r => r.daysCount === 21);
  const d22 = results.find(r => r.daysCount === 22);
  ok(Math.abs(d21.candleW - d22.candleW) <= 10, `no width jump into full month 21->22 (${d21.candleW} -> ${d22.candleW})`);
  await p.context().close();
});

await check('Proof callout stays on one line when room allows and breaks before "p." when narrow', async () => {
  writeRows(t.dir, makeDayRows(1));
  const p = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080, query: '?theme=proof&light=night' });
  await p.clock.setFixedTime(new Date('2026-12-26T22:15:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-note-today .cd-cap-pages');

  const wide = await p.evaluate(() => {
    const el = document.querySelector('.cd-note-today .cd-note-book');
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
    const h = el.getBoundingClientRect().height;
    return { text: el.innerText, h, lh, lines: Math.round(h / lh) };
  });
  equal(wide.lines, 1, `Proof today callout fits on one line at 1920x1080: "${wide.text}" (h=${wide.h}, lh=${wide.lh})`);

  // When forced narrow so it must wrap, the chapter name stays intact and the break falls before "p."
  const wrapped = await p.evaluate(() => {
    const note = document.querySelector('.cd-note-today');
    const head = note.querySelector('.cd-cap-head');
    const pages = note.querySelector('.cd-cap-pages');
    const fullW = head.getBoundingClientRect().width + pages.getBoundingClientRect().width;
    note.style.maxWidth = Math.ceil(head.getBoundingClientRect().width + 26) + 'px';
    const hr = head.getBoundingClientRect();
    const pr = pages.getBoundingClientRect();
    const lh = parseFloat(getComputedStyle(head).lineHeight) || 20;
    return { headH: hr.height, lh, headBottom: hr.bottom, pagesTop: pr.top, fullW };
  });
  ok(wrapped.headH <= wrapped.lh * 1.5, `book + chapter stays unbroken on line 1 (headH=${wrapped.headH}, lh=${wrapped.lh})`);
  ok(wrapped.pagesTop >= wrapped.headBottom - 2, `break lands before "p." (headBottom=${wrapped.headBottom}, pagesTop=${wrapped.pagesTop})`);
  await p.context().close();
});

await check('Proof full month draws the vermilion streak thread and lights only today', async () => {
  writeRows(t.dir, makeDayRows(30, { gaps: [5, 12, 19, 25] }));
  const p = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080, query: '?theme=proof&light=night' });
  await p.clock.setFixedTime(new Date('2026-12-26T22:15:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-months');
  await p.waitForSelector('.cd-flame');

  equal(await p.locator('.cd-flame').count(), 1, 'only today burns in Proof full month');
  const threadRed = await p.evaluate(() => {
    const cv = document.querySelector('.cd-canvas');
    const ctx = cv.getContext('2d');
    const dpr = cv.width / cv.clientWidth;
    const hits = [...document.querySelectorAll('.cd-hit')];
    const sr = cv.getBoundingClientRect();
    // Pick two adjacent past streak candles (hits[0] and hits[1]) and check for vermilion thread pixels in the arc between their wicks
    const a = hits[0].getBoundingClientRect();
    const b = hits[1].getBoundingClientRect();
    const x0 = Math.round((a.left + a.width / 2 - sr.left) * dpr);
    const x1 = Math.round((b.left + b.width / 2 - sr.left) * dpr);
    const yTop = Math.max(0, Math.round((Math.min(a.top, b.top) - sr.top - 24) * dpr));
    const yBot = Math.min(cv.height, Math.round((Math.max(a.top, b.top) - sr.top + 24) * dpr));
    const img = ctx.getImageData(x0, yTop, Math.max(4, x1 - x0), Math.max(4, yBot - yTop)).data;
    let redPixels = 0;
    for (let i = 0; i < img.length; i += 4) {
      if (img[i] > 180 && img[i] - img[i + 2] > 80) redPixels++;
    }
    return redPixels;
  });
  ok(threadRed > 0, `vermilion thread pixels join consecutive streak candles in Proof full month (found ${threadRed})`);
  await p.context().close();
});

await check('empty day, Sunday-evening start, and after-midnight reading keep their true place and date', async () => {
  // 1. Sunday evening start (2026-12-20 is Sunday) + reading after midnight (2026-12-21T01:20Z)
  writeRows(t.dir, [
    {
      id: 'sun-eve', book: 'w-moby-dick', chapter: 't-moby-dick-66',
      start: '2026-12-20T23:20:00Z', end: '2026-12-20T23:55:00Z',
      kind: 'read', from: 0, to: 8000, seconds: 2100, words: 8000, paceWords: 8000, paceSeconds: 2100, pages: 32, printed: false,
    },
    {
      id: 'after-mid', book: 'w-moby-dick', chapter: 't-moby-dick-66',
      start: '2026-12-21T01:10:00Z', end: '2026-12-21T01:30:00Z',
      kind: 'read', from: 8000, to: 12000, seconds: 1200, words: 4000, paceWords: 4000, paceSeconds: 1200, pages: 16, printed: false,
    },
  ]);
  const p = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080, query: '?theme=proof&light=night' });
  await p.clock.setFixedTime(new Date('2026-12-21T02:00:00Z')); // before 04:00 boundary -> still Sunday 20 Dec!
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');

  equal(await p.locator('.cd-hit').count(), 1, 'Sunday evening + 01:10 after-midnight stay on one candle');
  equal(await p.locator('.cd-hit').first().getAttribute('data-date'), '2026-12-20', 'assigned to Sunday 20 Dec before 04:00 boundary');
  equal(await p.locator('.cd-flame').count(), 1, 'candle still burns at 02:00 before day boundary');
  const note = await p.innerText('.cd-note-today');
  ok(/55\s*min today/i.test(note), `combined 35 + 20 min counted as today: ${note}`);

  // 2. Starting on Sunday 20 Dec with Monday 21 Dec and Wednesday 23 Dec (empty Tuesday 22 Dec between them)
  writeRows(t.dir, [
    {
      id: 'sun-20', book: 'w-moby-dick', chapter: 't-moby-dick-66',
      start: '2026-12-20T20:00:00Z', end: '2026-12-20T20:40:00Z',
      kind: 'read', from: 0, to: 9000, seconds: 2400, words: 9000, paceWords: 9000, paceSeconds: 2400, pages: 36, printed: false,
    },
    {
      id: 'mon-21', book: 'w-moby-dick', chapter: 't-moby-dick-66',
      start: '2026-12-21T20:00:00Z', end: '2026-12-21T20:30:00Z',
      kind: 'read', from: 0, to: 7000, seconds: 1800, words: 7000, paceWords: 7000, paceSeconds: 1800, pages: 28, printed: false,
    },
    {
      id: 'wed-23', book: 'w-moby-dick', chapter: 't-moby-dick-66',
      start: '2026-12-23T20:00:00Z', end: '2026-12-23T20:45:00Z',
      kind: 'read', from: 0, to: 10000, seconds: 2700, words: 10000, paceWords: 10000, paceSeconds: 2700, pages: 40, printed: false,
    },
  ]);
  await p.clock.setFixedTime(new Date('2026-12-23T22:00:00Z'));
  await p.evaluate(() => { location.hash = '#library'; });
  await p.waitForSelector('.lib-lead');
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-tick');

  const ticks = await p.locator('.cd-tick').allInnerTexts();
  equal(ticks, ['Sun 20', 'Mon 21', 'Tue 22', 'Wed 23'], 'Sunday start and empty Tuesday between days keep their places and dates');
  const xs = await p.locator('.cd-tick').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().left)));
  ok(xs[0] < xs[1] && xs[1] < xs[2] && xs[2] < xs[3], `ticks are strictly ordered left to right: ${xs.join(', ')}`);
  await p.context().close();
});

await check('no overlapping date ticks across 8, 10, 14 and 30 days at 1280x800', async () => {
  const p = await t.page('#library', { ready: '.lib-lead', w: 1280, h: 800, query: '?theme=proof&light=night' });
  await p.clock.setFixedTime(new Date('2026-12-26T22:15:00Z'));
  for (const daysCount of [8, 10, 14, 30]) {
    writeRows(t.dir, makeDayRows(daysCount, { gaps: daysCount >= 14 ? [4, 9] : [4] }));
    await p.evaluate(() => { location.hash = '#library'; });
    await p.waitForSelector('.lib-lead');
    await p.evaluate(() => { location.hash = '#your-reading'; });
    await p.waitForSelector('.cd-tick');
    const overlap = await p.evaluate(() => {
      const boxes = [...document.querySelectorAll('.cd-tick')].map(el => ({ t: el.textContent, r: el.getBoundingClientRect() }));
      const bad = [];
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i].r, b = boxes[j].r;
          if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom && a.bottom > b.top) {
            bad.push(`${boxes[i].t}/${boxes[j].t}`);
          }
        }
      }
      return bad;
    });
    equal(overlap, [], `no overlapping ticks on ${daysCount} days at 1280x800`);
  }
  await p.context().close();
});

await t.finish();
