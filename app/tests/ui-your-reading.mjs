import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';
import { readings } from './looks/reading-year.mjs';

const t = await openReader(), { check } = t.runner;
t.timezoneId = 'UTC';

await check('the Library opens an empty history without guessing reading days', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.locator('#rail-here a[href="#your-reading"], .lib-lead a[href="#your-reading"]').first().click();
  await p.waitForSelector('.cd-page .nothing');
  equal(await p.locator('.cd-hit').count(), 0, 'no candles');
});

readings(t.dir, 1);
await check('a first sitting shows one lit candle, aligns with the top bar, and omits empty months', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { query: '?nav=top' });
  await p.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await p.click('.read-year');
  await p.waitForSelector('.cd-hit');
  await p.waitForFunction(() => document.querySelector('.cd-book-left')?.textContent?.includes('left'));
  equal(await p.locator('.cd-hit').count(), 1, 'one candle');
  equal(await p.locator('.cd-months').count(), 0, 'no month ribbon on first evening');
  equal(await p.locator('.cd-flame').count(), 1, 'today flame');
  const text = await p.innerText('.cd-callouts');
  ok(text.includes('42\u00a0min today'), 'today duration');
  const headEdge = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#head')).paddingLeft));
  const titleLeft = await p.locator('.cd-head h1').boundingBox();
  ok(Math.abs(headEdge - titleLeft.x) <= 2, 'shares one left edge with top bar');
});

await check('whole-book pages show cleanly, omit page-range chapter titles, and clear a tall neighbour candle', async () => {
  const folder = path.join(t.dir, 'reading', 'sessions');
  fs.mkdirSync(folder, { recursive: true });
  const two = [
    { id: 'tall-1', book: 'w-moby-dick', chapter: 't-moby-dick-41', start: '2026-12-25T19:00:00Z', end: '2026-12-25T20:30:00Z', kind: 'read', from: 0, to: 18000, seconds: 5400, words: 18000, paceWords: 18000, paceSeconds: 5400, pages: 72, printed: false },
    { id: 'short-2', book: 'w-moby-dick', chapter: 't-moby-dick-42', start: '2026-12-26T21:00:00Z', end: '2026-12-26T21:14:00Z', kind: 'read', from: 0, to: 3000, seconds: 840, words: 3000, paceWords: 3000, paceSeconds: 840, pages: 12, printed: false },
  ];
  fs.writeFileSync(path.join(folder, '2026-12.jsonl'), two.map(r => JSON.stringify(r)).join('\n') + '\n');
  const p = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080, query: '?theme=proof&light=night' });
  await p.clock.setFixedTime(new Date('2026-12-26T22:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');
  await p.waitForFunction(() => /p\.\s*\d+\s+to\s+\d+/i.test(document.querySelector('.cd-note-today')?.innerText || ''));
  const note = await p.innerText('.cd-note-today');
  const m = /p\.\s*([\d,]+)\s+to\s+([\d,]+)/i.exec(note);
  ok(m && Number(m[1].replace(/,/g, '')) > 100, 'whole-book start page > 100: ' + note);
  const readerStart = await p.evaluate(async () => {
    const { A } = await import('/ui/js/archive.js');
    const { createBookPageModel } = await import('/ui/js/places/book-pages-count.js');
    return createBookPageModel(A.get('w-moby-dick')).chapterStart('t-moby-dick-42');
  });
  equal(Number(m[1].replace(/,/g, '')), readerStart, 'evening begins on the same page as the Reader');
  ok(note.includes('The Whiteness of the Whale'), 'real chapter name kept: ' + note);
  await p.evaluate(async () => {
    const { A } = await import('/ui/js/archive.js');
    A.get('w-moby-dick').short = 'The Very Long Voyage of the Pequod Across the Pacific Ocean and Beyond';
    window.dispatchEvent(new Event('resize'));
  });
  await p.setViewportSize({ width: 1919, height: 1080 });
  await p.waitForFunction(() => document.querySelector('.cd-note-today')?.innerText.includes('Pequod'));
  // Today's callout must never touch the tall candle beside it on the left
  const gap = await p.evaluate(() => {
    const tall = document.querySelectorAll('.cd-hit')[0].getBoundingClientRect();
    const call = document.querySelector('.cd-note-today').getBoundingClientRect();
    return { horiz: call.left - tall.right, above: tall.top - call.bottom };
  });
  ok(gap.horiz >= 24 || gap.above >= 24, `today callout clears tall neighbour (${JSON.stringify(gap)})`);
  ok((await p.innerText('.cd-wax-left')).includes('left'), 'time left stands over the unlit candle');
  ok(/\d+\s+pages?\s+left/i.test(await p.innerText('.cd-book-pages')), 'pages under the book always say "pages left" even when time stands over the wax');
  const paceTxt = await p.innerText('.cd-book-pace');
  ok(!/\b0\s+(pages|words)\b/i.test(paceTxt), 'no zero speed shown under the book: ' + paceTxt);
  const chCheck = await p.evaluate(async () => {
    const { realChapterName } = await import('/ui/reading/candles-data.js');
    return [
      realChapterName('Pages 1–40', 'As I Lay Dying'),
      realChapterName('Pages 41-80', 'As I Lay Dying'),
      realChapterName('As I Lay Dying', 'As I Lay Dying'),
      realChapterName('The Whiteness of the Whale', 'Moby-Dick'),
    ];
  });
  equal(chCheck, ['', '', '', 'The Whiteness of the Whale'], 'synthetic page-range chapter names omitted');

  // Two days after the last evening (Monday 28 Dec): no candle burns and the callout says "Saturday", never "today"
  const p2 = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080, query: '?theme=proof&light=night' });
  await p2.clock.setFixedTime(new Date('2026-12-28T21:00:00Z'));
  await p2.evaluate(() => { location.hash = '#your-reading'; });
  await p2.waitForSelector('.cd-hit');
  equal(await p2.locator('.cd-flame').count(), 0, 'no candle burns two days after the last evening');
  const later = await p2.innerText('.cd-note-today');
  ok(!/\btoday\b/i.test(later), 'earlier evening is never called today: ' + later);
  ok(/Saturday,\s*14\s+min/i.test(later), 'earlier evening names its day ("Saturday, 14 min"): ' + later);
});

readings(t.dir, 7, 120);
await check('the longest days in a row never stand on the words of the last evening', async () => {
  const file = path.join(t.dir, 'reading', 'sessions', '2026-12.jsonl'), before = fs.readFileSync(file), rows = [];
  const evening = (day, seconds) => rows.push({ id: 'run-' + day, book: 'w-moby-dick', chapter: 't-moby-dick-42', start: `2026-12-${day}T20:00:00Z`, end: `2026-12-${day}T21:00:00Z`, kind: 'read', from: 0, to: 4000, seconds, words: 4000, paceWords: 4000, paceSeconds: seconds, pages: 14, print: null });
  for (const day of ['19', '20', '21', '22']) evening(day, 1500);
  evening('24', 1500);
  fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  const wrong = [];
  let seen = 0;
  for (const [theme, light] of [['proof', 'night'], ['mordant', 'day']]) {
    const p = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080, query: `?theme=${theme}&light=${light}` });
    await p.clock.setFixedTime(new Date('2026-12-24T22:00:00Z'));
    await p.evaluate(() => { location.hash = '#your-reading'; });
    await p.waitForSelector('.cd-note-today');
    for (const [w, h] of [[1024, 768], [1280, 800], [1920, 1080], [2560, 1440]]) for (const size of ['', '150%']) {
      await p.setViewportSize({ width: w, height: h });
      await p.evaluate((size) => { document.documentElement.style.fontSize = size; dispatchEvent(new Event('resize')); return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); }, size);
      const found = await p.evaluate(() => {
        const notes = [...document.querySelectorAll('.cd-callouts > .cd-note')].map(el => ({ text: el.innerText, r: el.getBoundingClientRect() }));
        const over = notes.flatMap((a, i) => notes.slice(i + 1).filter(b => a.r.left < b.r.right && a.r.right > b.r.left && a.r.top < b.r.bottom && a.r.bottom > b.r.top).map(b => a.text + ' / ' + b.text));
        return { over, streak: notes.some(n => n.text.startsWith('Longest')) };
      });
      if (found.streak) seen++;
      wrong.push(...found.over.map(x => `${theme} ${w}×${h} ${size}: ${x}`));
    }
    await p.context().close();
  }
  fs.writeFileSync(file, before);
  equal(wrong, []);
  ok(seen > 0, 'where there is room, the longest days in a row are still named');
});

await check('the first week shows hours on long evenings and respects reduced motion', async () => {
  const p = await t.page('#library', { ready: '.lib-lead', query: '?theme=mordant' });
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');
  ok(/2\s+h today/.test(await p.innerText('.cd-callouts')), 'hours today');
  const anim = await p.locator('.cd-flame').evaluate(el => getComputedStyle(el).animationName);
  equal(anim, 'none', 'flame stays still under reduced motion');
});

readings(t.dir, 7);
for (const theme of ['proof', 'legenda', 'mordant', 'tacet']) {
  await check('open and walk reading days with the keyboard in ' + theme, async () => {
    const p = await t.page('#library', { ready: '.lib-lead', query: '?theme=' + theme });
    await p.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
    await p.evaluate(() => { location.hash = '#your-reading'; });
    await p.waitForSelector('.cd-hit');
    await p.waitForFunction(() => document.querySelector('.cd-book-left')?.textContent?.includes('left'));
    equal(await p.locator('.cd-hit').count(), 6, 'one candle per reading day');
    const active = p.locator('.cd-hit[tabindex="0"]');
    ok((await active.getAttribute('aria-label')).includes('Saturday 26 December'), 'date read aloud');
    const hit = await active.boundingBox();
    ok(hit.width >= 28 && hit.height >= 28, 'comfortable target');
    await active.focus();
    await p.keyboard.press('ArrowLeft');
    await p.waitForFunction(() => document.querySelector('.cd-follow')?.innerText.includes('25 December'));
    equal(await p.locator('.cd-hit[tabindex="0"]').getAttribute('data-date'), '2026-12-25', 'previous evening');
    // Park pointer on the first candle (20 Dec), then navigate by keyboard to 21 Dec:
    // keyboard focus must override stationary hover for both caption and evening words.
    await p.locator('.cd-hit').first().hover();
    await p.waitForSelector('.cd-words');
    const words20 = await p.innerText('.cd-words');
    ok(words20.includes('\u2026') && /daylight/i.test(words20), 'opening and closing words on 20 December: ' + words20);
    await p.locator('.cd-hit[tabindex="0"]').focus();
    await p.keyboard.press('Home');
    await p.keyboard.press('ArrowRight');
    await p.waitForFunction(() => document.querySelector('.cd-follow')?.innerText.includes('21 December'));
    await p.waitForFunction(prev => {
      const text = document.querySelector('.cd-words')?.innerText || '';
      return text.includes('\u2026') && text !== prev;
    }, words20);
    equal(await p.locator('.cd-hit[tabindex="0"]').getAttribute('data-date'), '2026-12-21', 'keyboard focus on 21 December');
  });
}

readings(t.dir, 70);
await check('step between months, hover a candle, and return from a silent month', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');
  await p.focus('.cd-hit[tabindex="0"]');
  await p.keyboard.press('PageUp');
  await p.waitForFunction(() => document.querySelector('.cd-period')?.textContent?.includes('November'));
  // Second PageUp without re-focusing verifies focus stayed on the new month's candle
  await p.keyboard.press('PageUp');
  await p.waitForFunction(() => document.querySelector('.cd-period')?.textContent?.includes('October'));
  // Blur keyboard focus so pointerenter/pointerleave test pure hover behaviour
  await p.evaluate(() => document.activeElement?.blur());
  await p.waitForSelector('.cd-follow', { state: 'detached' });
  await p.locator('.cd-hit').last().dispatchEvent('pointerenter');
  await p.waitForSelector('.cd-follow');
  await p.locator('.cd-hit').last().dispatchEvent('pointerleave');
  await p.waitForSelector('.cd-follow', { state: 'detached' });
  await p.locator('.cd-months').getByRole('button', { name: /September 2026.*no reading/i }).click();
  await p.waitForFunction(() => document.querySelector('.cd-callouts')?.innerText.includes('no evenings read'));
  await p.locator('.cd-callouts').getByRole('button', { name: /Return to December/i }).click();
  await p.waitForSelector('.cd-hit');
});

await check('Search finds Your reading by pace', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.keyboard.press('Control+k');
  await p.locator('#finder input').fill('pace');
  await p.locator('.fi-hit').filter({ hasText: 'Your reading' }).first().click();
  await p.waitForSelector('.cd-hit');
});

await check('a full year with 60 books builds and renders in under 100 ms', async () => {
  const p = await t.page('#your-reading', { ready: '.cd-hit', query: '?theme=mordant&light=day' });
  const ms = await p.evaluate(async () => {
    const { readingDays } = await import('/ui/reading/days.js');
    const { buildCandleTable } = await import('/ui/reading/candles-data.js');
    const { renderCandlesCanvas } = await import('/ui/reading/candles-art.js');
    const rows = [];
    const books = Array.from({ length: 60 }, (_, i) => `w-bench-${i}`);
    for (let d = 0; d < 365; d++) {
      if (d % 9 === 3) continue;
      const dt = new Date(Date.UTC(2026, 0, 1 + d, 20, 15));
      const b = books[d % 60];
      rows.push({
        id: 'b-' + d, book: b, chapter: 't-' + b + '-1', kind: 'read',
        start: dt.toISOString(), end: new Date(+dt + 2400 * 1000).toISOString(),
        from: 0, to: 8800, seconds: 2400, words: 8800, paceWords: 8800, paceSeconds: 2400, pages: 35.2, printed: false,
      });
    }
    const stage = document.querySelector('.cd-stage');
    const canvas = document.querySelector('.cd-canvas');
    const t0 = performance.now();
    const data = readingDays(rows, {});
    const table = buildCandleTable(data, { month: '2026-12' });
    renderCandlesCanvas(canvas, stage, {
      table, themeId: 'mordant', night: false, u: 1,
      bookColorFn: () => '#5b4a3a',
    });
    return performance.now() - t0;
  });
  ok(ms < 100, `60-book year rendered in ${ms.toFixed(1)} ms (limit 100 ms)`);
});

await check('resting book thickness scales with real book length and reads stripes honestly', async () => {
  const p = await t.page('#your-reading', { ready: '.cd-hit', query: '?theme=proof&light=night' });
  const res = await p.evaluate(async () => {
    const { buildBookForeEdge, restingBookHeight } = await import('/ui/reading/flat-book.js');
    const shortCh = [{ id: 'c1', words: 12000 }];
    const longCh = [{ id: 'c1', words: 120000 }, { id: 'c2', words: 120000 }];
    const row = (id, ch, from, to, h) => ({
      id, chapter: ch, from, to, kind: 'read',
      start: `2026-12-20T${String(h).padStart(2, '0')}:00:00Z`,
    });
    const thin = buildBookForeEdge(shortCh, [row('a', 'c1', 0, 6000, 9)], [], { id: 'w-thin', pages: 48 });
    const thick = buildBookForeEdge(longCh, [row('b1', 'c1', 0, 80000, 20), row('b2', 'c1', 40000, 90000, 23)], [], { id: 'w-thick', pages: 960 });
    return {
      thinH: restingBookHeight(thin.pages, 1),
      thickH: restingBookHeight(thick.pages, 1),
      bands: thick.sittings.length,
      rereads: thick.reread.length,
      highest: thick.highestFrac,
    };
  });
  ok(res.thickH > res.thinH + 12, `thick (${res.thickH}) > thin (${res.thinH})`);
  equal(res.bands, 2, 'two read stripes');
  equal(res.rereads, 1, 'reread overlap detected');
  ok(res.highest > 0.3 && res.highest < 0.45, 'highest read fraction honest');
});

await check('three sittings span the gap even when the last returns to an earlier page', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  const span = await p.evaluate(async () => {
    const { eveningSpan } = await import('/ui/js/places/your-reading.js');
    return eveningSpan([{ p0: 4, p1: 5 }, { p0: 11, p1: 12 }, { p0: 4, p1: 5 }]);
  });
  equal(span, 'p.\u00a04 to 12', 'the middle sitting extends the range');
});

await check('the saved place moves pages, time and ribbon both forward and back', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  const result = await p.evaluate(async () => {
    const { bookRemaining } = await import('/ui/reading/candles-data.js');
    const { buildBookForeEdge } = await import('/ui/reading/flat-book.js');
    const chapters = [{ id: 'c', words: 25600 }];
    const model = { total: 256, byId: new Map([['c', { f0: 0, f1: 1 }]]),
      pageForFraction: f => 1 + Math.floor(f * 255.9999) };
    const rows = [[300, 500], [1000, 1200], [300, 500]].map(([from, to], i) => ({
      id: String(i), book: 'invented', chapter: 'c', from, to, start: new Date(i * 3600000).toISOString(),
    }));
    return [0.14, 0.01, 0, undefined].map(placeFrac => {
      const left = bookRemaining(chapters, { rows, lastRow: rows.at(-1), pace: { wpm: 200 }, placeFrac }, model);
      const edge = buildBookForeEdge(chapters, rows, [], { pages: model.total, placeFrac });
      return [left.remainingPages, left.remainingSeconds, edge.highestFrac];
    });
  });
  equal(result, [[220, 6605, 0.14], [253, 7603, 0.01], [255, 7680, 0], [251, 7530, 500 / 25600]], 'saved place wins, even at the beginning');
});

await check('pages left, pages an hour and the time left are counted in the same pages', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  const said = await p.evaluate(async () => {
    const { bookRemaining } = await import('/ui/reading/candles-data.js');
    const model = { total: 300, byId: new Map([['c', { f0: 0, f1: 1 }]]), pageForFraction: f => 1 + Math.floor(f * 299.9999) };
    const row = { id: '1', book: 'invented', chapter: 'c', from: 0, to: 15000, words: 15000, start: new Date(0).toISOString() };
    // The sittings were measured in pages of 450 words, and this book has 200 to a page.
    const at = (chapters, pace) => bookRemaining(chapters, { rows: [row], lastRow: row, pace, placeFrac: 0.25 }, model);
    const left = at([{ id: 'c', words: 60000 }], { wpm: 250, pph: 33 }), some = at([{ id: 'c', words: 60000 }, { id: 'd' }], { wpm: 250, pph: 33 });
    return { pages: left.remainingPages, hours: left.remainingSeconds / 3600, pph: left.pace.pph, wpm: left.pace.wpm, unknown: some.pace.pph, none: at([{ id: 'c', words: 60000 }], null).pace };
  });
  equal([said.pph, said.wpm, said.unknown, said.none], [75, 250, 0, null], 'an hour is told in the pages of this book, and not at all while its words are unknown');
  ok(Math.abs(said.pages / said.pph - said.hours) < 0.02, 'pages left divided by pages an hour is the time left: ' + JSON.stringify(said));
  await p.context().close();
});

await check('today and pointed candle leaves never cross a flame, header, or (without soft ground) any candle across all 11 themes and sizes', async () => {
  const folder = path.join(t.dir, 'reading', 'sessions');
  fs.mkdirSync(folder, { recursive: true });
  const mk = (id, day, mins, ch = 't-moby-dick-42') => {
    const start = `2026-12-${String(day).padStart(2, '0')}T20:00:00Z`;
    const seconds = mins * 60;
    const words = Math.max(40, Math.round(mins * 235));
    return {
      id, book: 'w-moby-dick', chapter: ch, start,
      end: new Date(Date.parse(start) + seconds * 1000).toISOString(),
      kind: 'read', from: 0, to: words, seconds, words,
      paceWords: words, paceSeconds: seconds, pages: Math.max(1, Math.round(words / 250)), printed: false,
    };
  };
  // Covers: first day of month (1-minute sitting beside tall neighbours), three days beside each other (14,15,16),
  // a 2-hour day (15), and last day of month (31, 2-hour burning today with streak!).
  const monthRows = [
    mk('c-01', 1, 1, 't-moby-dick-41'),
    mk('c-03', 3, 95, 't-moby-dick-41'),
    mk('c-04', 4, 110, 't-moby-dick-41'),
    mk('c-14', 14, 18, 't-moby-dick-42'),
    mk('c-15', 15, 120, 't-moby-dick-42'),
    mk('c-16', 16, 45, 't-moby-dick-42'),
    mk('c-29', 29, 40, 't-moby-dick-42'),
    mk('c-30', 30, 55, 't-moby-dick-42'),
    mk('c-31', 31, 120, 't-moby-dick-42'),
  ];
  fs.writeFileSync(path.join(folder, '2026-12.jsonl'), monthRows.map(r => JSON.stringify(r)).join('\n') + '\n');

  const checkGeometry = async (p, label) => {
    const bad = await p.evaluate(() => {
      const problems = [];
      const head = document.querySelector('.cd-head')?.getBoundingClientRect();
      const stage = document.querySelector('.cd-stage')?.getBoundingClientRect();
      const flames = [...document.querySelectorAll('.cd-flame')].map(el => el.getBoundingClientRect());
      const hits = [...document.querySelectorAll('.cd-hit')].map(el => ({
        date: el.dataset.date,
        rect: el.getBoundingClientRect(),
      }));
      const overlaps = (a, b, tol = 2) =>
        a.left < b.right - tol && a.right > b.left + tol && a.top < b.bottom - tol && a.bottom > b.top + tol;

      const checkBox = (name, el, { allowGround = true, ownDate = null } = {}) => {
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return;
        const grounded = el.classList.contains('has-ground');
        if (head && r.top < head.bottom - 1) problems.push(`${name} crosses header (top=${Math.round(r.top)} < head.bottom=${Math.round(head.bottom)})`);
        if (stage && (r.left < stage.left - 2 || r.right > stage.right + 2)) {
          problems.push(`${name} clips stage horizontally (${Math.round(r.left)}..${Math.round(r.right)} vs ${Math.round(stage.left)}..${Math.round(stage.right)})`);
        }
        for (const f of flames) {
          if (overlaps(r, f, 0)) problems.push(`${name} crosses flame (${JSON.stringify({ r: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], f: [Math.round(f.left), Math.round(f.top), Math.round(f.right), Math.round(f.bottom)] })})`);
        }
        for (const h of hits) {
          // Candle shaft sits inside the hit box (hit box is 10px wider and starts above wick)
          const shaft = { left: h.rect.left + 5, right: h.rect.right - 5, top: h.rect.top + 12, bottom: h.rect.bottom - 14 };
          if (ownDate && h.date === ownDate && overlaps(r, shaft, 1)) {
            problems.push(`${name} covers its own candle ${ownDate}`);
          } else if ((!allowGround || !grounded) && overlaps(r, shaft, 1)) {
            problems.push(`${name} crosses candle ${h.date} without ground`);
          }
        }
      };

      const todayEl = document.querySelector('.cd-note-today');
      if (todayEl) checkBox('today', todayEl, { allowGround: true, ownDate: '2026-12-31' });
      const followEl = document.querySelector('.cd-follow');
      if (followEl) {
        const own = document.querySelector('.cd-tick.is-on') ? null : null;
        const wordsEl = followEl.querySelector('.cd-words');
        if (wordsEl) {
          const wr = wordsEl.getBoundingClientRect(), fr = followEl.getBoundingClientRect();
          if (wr.top < fr.top - 1 || wr.bottom > fr.bottom + 1) problems.push('cd-words outside cd-follow leaf');
        }
        checkBox('follow', followEl, { allowGround: true });
      }
      return problems;
    });
    equal(bad, [], `${label}: ${bad.join('; ')}`);
  };

  // Primary themes at all three viewports (1100x700, 1920x1080, 2560x1440) + all key candles
  const primary = [
    ['proof', 'night'],
    ['mordant', 'day'],
    ['legenda', 'night'],
  ];
  for (const [theme, light] of primary) {
    const p = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080, query: `?theme=${theme}&light=${light}` });
    await p.clock.setFixedTime(new Date('2026-12-31T22:30:00Z'));
    await p.evaluate(() => { location.hash = '#your-reading'; });
    await p.waitForSelector('.cd-note-today');
    for (const [w, h] of [[1100, 700], [1920, 1080], [2560, 1440]]) {
      await p.setViewportSize({ width: w, height: h });
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await checkGeometry(p, `${theme}-${light} ${w}x${h} today`);
      // Hover first day (1-min), 2-hour mid day (15), and last day (31)
      for (const date of ['2026-12-01', '2026-12-15', '2026-12-31']) {
        await p.locator(`.cd-hit[data-date="${date}"]`).dispatchEvent('pointerenter');
        await p.waitForSelector('.cd-follow');
        await checkGeometry(p, `${theme}-${light} ${w}x${h} hover ${date}`);
        await p.locator(`.cd-hit[data-date="${date}"]`).dispatchEvent('pointerleave');
      }
    }
    if (theme === 'mordant') {
      // Hovering immediately after a resize (before ResizeObserver ticks) must still sync candle hitboxes and follow callout.
      await p.setViewportSize({ width: 1920, height: 1080 });
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await p.setViewportSize({ width: 2560, height: 1440 });
      await p.locator('.cd-hit[data-date="2026-12-01"]').dispatchEvent('pointerenter');
      await p.waitForSelector('.cd-follow');
      await checkGeometry(p, 'mordant-day immediate-resize 2560x1440 hover 2026-12-01');
      await p.locator('.cd-hit[data-date="2026-12-01"]').dispatchEvent('pointerleave');
    }
    await p.context().close();
  }

  // Remaining 8 themes at 1920x1080
  const others = [
    ['lucubration', 'night'], ['zwischenraum', 'night'], ['engine', 'day'],
    ['fairsheet', 'day'], ['glossa', 'day'], ['habitus', 'day'],
    ['selvedge', 'day'], ['tacet', 'day'],
  ];
  const pOther = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080, query: '?theme=lucubration&light=night' });
  await pOther.clock.setFixedTime(new Date('2026-12-31T22:30:00Z'));
  await pOther.evaluate(() => { location.hash = '#your-reading'; });
  await pOther.waitForSelector('.cd-note-today');
  for (const [theme, light] of others) {
    await pOther.evaluate(([th, lt]) => {
      document.documentElement.dataset.theme = th;
      document.documentElement.dataset.light = lt;
      window.dispatchEvent(new Event('resize'));
      return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, [theme, light]);
    await checkGeometry(pOther, `${theme}-${light} 1920x1080 today`);
    await pOther.locator('.cd-hit[data-date="2026-12-01"]').dispatchEvent('pointerenter');
    await pOther.waitForSelector('.cd-follow');
    await checkGeometry(pOther, `${theme}-${light} 1920x1080 hover 2026-12-01`);
    await pOther.locator('.cd-hit[data-date="2026-12-01"]').dispatchEvent('pointerleave');
  }
  await pOther.context().close();

  // Unknown page pace (e.g. while index is rebuilding so chapter words are missing) must never show "0 pages an hour".
  const pZero = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080, query: '?theme=proof&light=night' });
  await pZero.clock.setFixedTime(new Date('2026-12-31T22:30:00Z'));
  await pZero.evaluate(async () => {
    const { A } = await import('/ui/js/archive.js');
    for (const id of ['t-moby-dick-41', 't-moby-dick-42']) {
      const ch = A.get(id);
      if (ch) ch.words = 0;
    }
    location.hash = '#your-reading';
  });
  await pZero.waitForSelector('.cd-book-pace');
  const zeroPace = await pZero.innerText('.cd-book-pace');
  ok(!/\b0\s+pages\s+an\s+hour\b/i.test(zeroPace), 'zero pages an hour omitted while index has no chapter words: ' + zeroPace);
  ok(/words\s+a\s+minute/i.test(zeroPace), 'known words a minute still shown: ' + zeroPace);
  await pZero.context().close();
});

await check('Proof candle canvas reuses buffers cleanly across resize with zero stale pixels', async () => {
  const p = await t.page('#your-reading', { ready: '.cd-hit', w: 1280, h: 800, query: '?theme=proof&light=night' });
  await p.waitForSelector('.cd-book-left, .cd-book-pages', { timeout: 5000 }).catch(() => {});
  await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const copyHash = () => p.evaluate(() => {
    const c = document.querySelector('.cd-stage canvas');
    const tmp = document.createElement('canvas');
    tmp.width = c.width; tmp.height = c.height;
    tmp.getContext('2d').drawImage(c, 0, 0);
    const d = tmp.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, tmp.width, tmp.height).data;
    let h = 2166136261, nz = 0;
    for (let i = 0; i < d.length; i++) { if (d[i]) nz++; h = Math.imul(h ^ d[i], 16777619) >>> 0; }
    return { w: c.width, h: c.height, nz, hash: h };
  });
  const first = await copyHash();
  ok(first.nz > 5000, 'Proof stage drew visible halftone candles');
  await p.setViewportSize({ width: 1024, height: 700 });
  await p.waitForFunction((w) => document.querySelector('.cd-stage canvas')?.width !== w, first.w);
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForFunction((w) => document.querySelector('.cd-stage canvas')?.width === w, first.w);
  await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const again = await copyHash();
  equal(again, first, 'restored viewport matches initial Proof canvas pixel for pixel');
});

await check('Legenda and Lucubration paint theme-matched unburnt wax at night and day', async () => {
  const sampleWax = async (theme, light) => {
    const p = await t.page('#library', { ready: '.lib-lead', w: 1440, h: 900, query: `?theme=${theme}&light=${light}` });
    await p.clock.setFixedTime(new Date('2026-12-31T22:30:00Z'));
    await p.evaluate(() => { location.hash = '#your-reading'; });
    await p.waitForSelector('.cd-hit');
    await p.waitForSelector('.cd-wax-left');
    await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const stats = await p.evaluate(() => {
      const c = document.querySelector('.cd-stage canvas');
      const cr = c.getBoundingClientRect();
      const lr = document.querySelector('.cd-wax-left').getBoundingClientRect();
      const sx = c.width / cr.width, sy = c.height / cr.height;
      const cx = Math.round((lr.left + lr.width / 2 - cr.left) * sx);
      const y0 = Math.round((lr.bottom + 28 - cr.top) * sy);
      const y1 = Math.min(c.height - 20, y0 + Math.round(140 * sy));
      const halfW = Math.max(4, Math.round(12 * sx));
      const ctx = c.getContext('2d', { willReadFrequently: true });
      const data = ctx.getImageData(Math.max(0, cx - halfW), y0, halfW * 2, Math.max(10, y1 - y0)).data;
      let warm = 0, chromaSum = 0, n = 0, lumaMin = 255, lumaMax = 0;
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a < 80) continue;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        if (luma < lumaMin) lumaMin = luma;
        if (luma > lumaMax) lumaMax = luma;
        const ch = Math.max(r, g, b) - Math.min(r, g, b);
        chromaSum += ch;
        if (r - b >= 18) warm++;
        n++;
      }
      return { n, avgChroma: n ? chromaSum / n : 0, warmFrac: n ? warm / n : 0, lumaSpan: lumaMax - lumaMin };
    });
    await p.context().close();
    return stats;
  };

  const lgNight = await sampleWax('legenda', 'night');
  ok(lgNight.n > 200, `Legenda night unburnt wax rendered (${lgNight.n} px)`);
  ok(lgNight.avgChroma >= 18 && lgNight.lumaSpan >= 45, `Legenda night unburnt wax shows hatched colour & contrast (${JSON.stringify(lgNight)})`);

  const lucNight = await sampleWax('lucubration', 'night');
  ok(lucNight.n > 200, `Lucubration night unburnt wax rendered (${lucNight.n} px)`);
  ok(lucNight.warmFrac >= 0.45 && lucNight.lumaSpan >= 55, `Lucubration night unburnt wax shows warm beeswax chiaroscuro (${JSON.stringify(lucNight)})`);

  const lgDay = await sampleWax('legenda', 'day');
  ok(lgDay.n > 200 && lgDay.avgChroma >= 12, `Legenda day unburnt wax rendered (${JSON.stringify(lgDay)})`);

  const lucDay = await sampleWax('lucubration', 'day');
  ok(lucDay.n > 200 && lucDay.warmFrac >= 0.35, `Lucubration day unburnt wax rendered (${JSON.stringify(lucDay)})`);

  const mdNight = await sampleWax('mordant', 'night');
  ok(mdNight.n > 200 && mdNight.warmFrac >= 0.45 && mdNight.avgChroma >= 25 && mdNight.lumaSpan >= 35, `Mordant night unburnt wax shows carved chiaroscuro & madder band (${JSON.stringify(mdNight)})`);

  const mdDay = await sampleWax('mordant', 'day');
  ok(mdDay.n > 200 && mdDay.lumaSpan >= 55, `Mordant day unburnt wax shows burin hatching contrast (${JSON.stringify(mdDay)})`);
});

// Clean up any leftover month files created by readings(70)
fs.rmSync(path.join(t.dir, 'reading', 'sessions'), { recursive: true, force: true });
await t.finish();
