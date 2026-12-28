// Made-up reading generator for The Fore-Edge: one evening, a week, a year (60 books), and a 3-month gap.
// Uses only public-domain starter books and synthetic books in a temporary archive.
import fs from 'node:fs';
import path from 'node:path';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loadBooks(dir) {
  const booksRoot = path.join(dir, 'books');
  const ids = fs.readdirSync(booksRoot).filter(k => k.startsWith('w-')).sort();
  return ids.map(id => {
    const meta = JSON.parse(fs.readFileSync(path.join(booksRoot, id, 'meta.json'), 'utf8'));
    const textDir = path.join(booksRoot, id, 'text');
    const files = fs.readdirSync(textDir).filter(f => f.endsWith('.json')).sort();
    const chapters = files.map(f => {
      const ch = JSON.parse(fs.readFileSync(path.join(textDir, f), 'utf8'));
      const words = Number.isFinite(ch.words) && ch.words > 0
        ? ch.words
        : (ch.blocks || []).reduce((n, b) => n + String(b.text || '').split(/\s+/).filter(Boolean).length, 0);
      return { id: ch.id, title: ch.title || '', words: Math.max(120, words), blocks: ch.blocks || [] };
    });
    const totalWords = chapters.reduce((s, c) => s + c.words, 0);
    return { id, meta, chapters, totalWords };
  });
}

function clearSessions(dir) {
  const folder = path.join(dir, 'reading', 'sessions');
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

function writeSessions(dir, rows) {
  const folder = clearSessions(dir);
  const byMonth = new Map();
  for (const r of rows) {
    const m = r.start.slice(0, 7);
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push(JSON.stringify(r));
  }
  for (const [month, lines] of byMonth) {
    fs.writeFileSync(path.join(folder, month + '.jsonl'), lines.join('\n') + '\n');
  }
}

function addSampleMarks(dir, book, items) {
  const notesDir = path.join(dir, 'notes');
  fs.mkdirSync(notesDir, { recursive: true });
  const file = path.join(notesDir, book.id + '.jsonl');
  if (fs.existsSync(file) && fs.statSync(file).size > 20) return;
  const lines = [];
  items.forEach((item, idx) => {
    const ch = book.chapters[Math.min(book.chapters.length - 1, Math.max(0, Math.floor(item.frac * book.chapters.length)))];
    if (!ch) return;
    const para = ch.blocks.find(b => b.text && b.text.length > 40) || ch.blocks[0];
    const text = String(para?.text || 'A passage kept in the margin.').slice(0, 120);
    lines.push(JSON.stringify({
      id: `a-fe-${book.id.slice(2, 10)}-${idx + 1}`,
      date: item.date || '2026-12-24',
      kind: item.note ? 'note' : 'highlight',
      workId: book.id,
      textId: ch.id,
      target: para?.id || `${ch.id}:1`,
      targetType: 'block',
      quote: text,
      start: 0,
      end: Math.min(48, text.length),
      note: item.note || '',
      motifs: [],
      links: [],
    }));
  });
  if (lines.length) fs.writeFileSync(file, lines.join('\n') + '\n');
}

function makeSitting({ id, book, chapter, dateStr, localHour, localMin, minutes, wpm, fromWord = 0, wordsOverride = null, kind = 'read' }) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const start = new Date(y, m - 1, d, localHour, localMin, 0);
  const seconds = Math.round(minutes * 60);
  const maxW = Math.max(80, chapter.words - fromWord);
  const words = wordsOverride != null
    ? Math.min(maxW, Math.max(40, Math.round(wordsOverride)))
    : Math.min(maxW, Math.max(80, Math.round(minutes * wpm)));
  const to = fromWord + words;
  return {
    id,
    book: book.id,
    chapter: chapter.id,
    start: start.toISOString(),
    end: new Date(start.getTime() + seconds * 1000).toISOString(),
    kind,
    from: fromWord,
    to,
    seconds,
    words,
    pages: +(words / 250).toFixed(2),
    printed: false,
    paceWords: kind === 'aside' ? 0 : words,
    paceSeconds: kind === 'aside' ? 0 : seconds,
  };
}

function chapterAtFraction(book, frac) {
  const target = Math.max(0, Math.min(0.99, frac)) * book.totalWords;
  let acc = 0;
  for (const ch of book.chapters) {
    if (acc + ch.words >= target) return { ch, offset: Math.max(0, Math.round(target - acc)) };
    acc += ch.words;
  }
  const last = book.chapters.at(-1);
  return { ch: last, offset: 0 };
}

function dateISO(y, m, d) {
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  return [dt.getFullYear(), String(dt.getMonth() + 1).padStart(2, '0'), String(dt.getDate()).padStart(2, '0')].join('-');
}

function addDays(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  return dateISO(y, m, d + delta);
}

/**
 * Populate reading sessions (and realistic marks) for one of the four states:
 *   'evening' | 'week' | 'year' | 'gap'
 */
export function generateReadingState(dir, stateName) {
  const all = loadBooks(dir);
  const find = substr => all.find(b => b.id.includes(substr)) || all[0];

  if (stateName === 'evening') {
    const moby = find('moby-dick');
    addSampleMarks(dir, moby, [
      { frac: 0.035, note: 'Call me Ishmael — the opening cadence sets the whole drift.', date: '2026-12-26' },
      { frac: 0.068, note: '', date: '2026-12-26' },
    ]);
    // Skip short extracts at very start (white sliver at bottom), read 44 min tonight at realistic ~226 wpm across early chapters.
    const startIdx = Math.max(2, moby.chapters.findIndex(c => /loomings/i.test(c.title)));
    const rows = [];
    let curMin = 20 * 60 + 28; // 8:28 pm
    const chSpecs = [
      { idx: startIdx, wpm: 224 },
      { idx: startIdx + 1, wpm: 236 },
      { idx: startIdx + 2, wpm: 218 },
      { idx: startIdx + 3, wpm: 228 },
    ];
    chSpecs.forEach((sp, k) => {
      const ch = moby.chapters[Math.min(moby.chapters.length - 1, sp.idx)];
      const mins = Math.max(4, Math.round(ch.words / sp.wpm));
      rows.push(makeSitting({
        id: `ev-${k + 1}`,
        book: moby,
        chapter: ch,
        dateStr: '2026-12-26',
        localHour: Math.floor(curMin / 60),
        localMin: curMin % 60,
        minutes: mins,
        wpm: sp.wpm,
        fromWord: 0,
        wordsOverride: ch.words,
      }));
      curMin += mins + 1;
    });
    writeSessions(dir, rows);
    return { today: '2026-12-26T22:10:00' };
  }

  if (stateName === 'week') {
    const phaedrus = find('phaedrus');
    const frank = find('frankenstein');
    const walden = find('walden');
    const moby = find('moby-dick');

    addSampleMarks(dir, phaedrus, [
      { frac: 0.32, note: 'Writing as pharmakon — remedy and poison together.', date: '2026-12-21' },
      { frac: 0.68, note: '', date: '2026-12-21' },
    ]);
    addSampleMarks(dir, frank, [
      { frac: 0.25, note: '', date: '2026-12-22' },
      { frac: 0.56, note: 'The creature’s voice changes the whole register of the novel.', date: '2026-12-23' },
    ]);
    addSampleMarks(dir, walden, [
      { frac: 0.16, note: 'Read this passage twice — economy as attention, not thrift.', date: '2026-12-24' },
      { frac: 0.44, note: '', date: '2026-12-25' },
    ]);
    addSampleMarks(dir, moby, [
      { frac: 0.06, note: 'Water and meditation wedded forever.', date: '2026-12-25' },
      { frac: 0.22, note: '', date: '2026-12-26' },
    ]);

    const rows = [];
    // Day 1 (Dec 21): Phaedrus — morning gold, slow philosophical study (134 wpm)
    const ph1 = chapterAtFraction(phaedrus, 0.05);
    const ph2 = chapterAtFraction(phaedrus, 0.48);
    rows.push(
      makeSitting({ id: 'wk-1', book: phaedrus, chapter: ph1.ch, dateStr: '2026-12-21', localHour: 8, localMin: 15, minutes: 34, wpm: 134, fromWord: 0, wordsOverride: Math.round(ph1.ch.words * 0.7) }),
      makeSitting({ id: 'wk-2', book: phaedrus, chapter: ph2.ch, dateStr: '2026-12-21', localHour: 13, localMin: 10, minutes: 28, wpm: 146, fromWord: 0, wordsOverride: Math.round(ph2.ch.words * 0.65) }),
    );
    // Day 2 (Dec 22): Frankenstein — noon sky, swift narrative pace (315 wpm)
    for (let k = 0; k < 4; k++) {
      const ch = frank.chapters[Math.min(frank.chapters.length - 1, 2 + k)];
      rows.push(makeSitting({ id: `wk-f-${k}`, book: frank, chapter: ch, dateStr: '2026-12-22', localHour: 13, localMin: 20 + k * 11, minutes: 10, wpm: 315, fromWord: 0, wordsOverride: ch.words }));
    }
    // Day 3 (Dec 23): Frankenstein lamp + Walden night
    for (let k = 0; k < 3; k++) {
      const ch = frank.chapters[Math.min(frank.chapters.length - 1, 7 + k)];
      rows.push(makeSitting({ id: `wk-f2-${k}`, book: frank, chapter: ch, dateStr: '2026-12-23', localHour: 19, localMin: 30 + k * 14, minutes: 13, wpm: 285, fromWord: 0, wordsOverride: ch.words }));
    }
    const wa1 = walden.chapters[Math.min(walden.chapters.length - 1, 1)];
    rows.push(makeSitting({ id: 'wk-w1', book: walden, chapter: wa1, dateStr: '2026-12-23', localHour: 22, localMin: 40, minutes: 32, wpm: 192, fromWord: 0, wordsOverride: Math.min(wa1.words, 6200) }));

    // Day 4 (Dec 24): Walden — reread overlapping section in Economy (darker!) + one sitting left open while away (58 min for 13 pages)
    rows.push(
      makeSitting({ id: 'wk-w2-reread', book: walden, chapter: wa1, dateStr: '2026-12-24', localHour: 18, localMin: 45, minutes: 24, wpm: 184, fromWord: Math.round(Math.min(wa1.words, 6200) * 0.35), wordsOverride: Math.min(wa1.words, 4400) }),
      makeSitting({ id: 'wk-w3-away', book: walden, chapter: walden.chapters[Math.min(walden.chapters.length - 1, 3)], dateStr: '2026-12-24', localHour: 21, localMin: 12, minutes: 58, wpm: 60, fromWord: 0, wordsOverride: 3400 }),
    );
    // Day 5 (Dec 25): Walden morning + Moby-Dick night (early chapters)
    const wa4 = walden.chapters[Math.min(walden.chapters.length - 1, 5)];
    const wa4Words = Math.min(wa4.words, 5400);
    rows.push(makeSitting({ id: 'wk-w4', book: walden, chapter: wa4, dateStr: '2026-12-25', localHour: 9, localMin: 10, minutes: Math.max(8, Math.round(wa4Words / 212)), wpm: 212, fromWord: 0, wordsOverride: wa4Words }));
    const mStart = Math.max(0, moby.chapters.findIndex(c => /loomings/i.test(c.title)));
    let mCur1 = 22 * 60 + 18;
    for (let k = 0; k < 4; k++) {
      const ch = moby.chapters[Math.min(moby.chapters.length - 1, mStart + k)];
      const mins = Math.max(4, Math.round(ch.words / 225));
      rows.push(makeSitting({ id: `wk-m1-${k}`, book: moby, chapter: ch, dateStr: '2026-12-25', localHour: Math.floor(mCur1 / 60) % 24, localMin: mCur1 % 60, minutes: mins, wpm: 225, fromWord: 0, wordsOverride: ch.words }));
      mCur1 += mins + 1;
    }
    // Day 6 (Dec 26): Moby-Dick lamp — skipping chapters 4..8 so white paper stays cleanly visible between bands!
    let mCur2 = 20 * 60 + 12;
    for (let k = 0; k < 5; k++) {
      const ch = moby.chapters[Math.min(moby.chapters.length - 1, mStart + 9 + k)];
      const mins = Math.max(5, Math.round(ch.words / 238));
      rows.push(makeSitting({ id: `wk-m2-${k}`, book: moby, chapter: ch, dateStr: '2026-12-26', localHour: Math.floor(mCur2 / 60) % 24, localMin: mCur2 % 60, minutes: mins, wpm: 238, fromWord: 0, wordsOverride: ch.words }));
      mCur2 += mins + 1;
    }

    writeSessions(dir, rows);
    return { today: '2026-12-26T22:10:00', awaySittingId: 'wk-w3-away', awayBookId: walden.id };
  }

  if (stateName === 'year' || stateName === 'gap') {
    const rng = mulberry32(stateName === 'year' ? 202601 : 202699);
    const isGap = stateName === 'gap';
    // Put starter classics near the right/recent end too so recognizable titles shine on the bench!
    const waldenBook = all.find(b => b.id.includes('walden'));
    const classics = all.filter(b => /moby|frankenstein|phaedrus|darkness|divine|emerson|origin|grass|religio/.test(b.id));
    const others = all.filter(b => !classics.includes(b) && b !== waldenBook);
    const pool = isGap
      ? [...others.slice(0, 18), ...classics.slice(0, 9), ...(waldenBook ? [waldenBook] : [])]
      : [...others.slice(0, 50), ...classics, ...(waldenBook ? [waldenBook] : [])];
    const bookList = isGap ? pool.slice(0, 28) : pool.slice(0, 60);

    // Ensure a crisp scatter of realistic marks & notes across books.
    bookList.forEach((b, idx) => {
      if (idx % 2 === 0 || b.id.includes('moby') || b.id.includes('walden')) {
        const count = 1 + (idx % 4);
        const items = Array.from({ length: count }, (_, k) => ({
          frac: 0.12 + 0.72 * ((k + 0.4) / count),
          note: (idx + k) % 2 === 0 ? 'A line that stayed with me through the next chapter.' : '',
          date: '2026-11-15',
        }));
        addSampleMarks(dir, b, items);
      }
    });

    // Build chronological active reading dates in 2026.
    const activeDates = [];
    const startDate = '2026-01-03';
    for (let offset = 0; offset <= 357; offset++) {
      const d = addDays(startDate, offset);
      if (d > '2026-12-26') break;
      if (isGap && d >= '2026-06-13' && d <= '2026-09-16') continue; // Honest 3-month silence!
      // Guaranteed strong current streak at end of December.
      if (!isGap && d >= '2026-12-13') { activeDates.push(d); continue; }
      if (isGap && d >= '2026-12-18') { activeDates.push(d); continue; }
      // Guaranteed longest streak in spring (April 10 - May 3).
      if (d >= '2026-04-10' && d <= '2026-05-03') { activeDates.push(d); continue; }
      // Natural rhythm: streaks of 4-11 days with occasional 2-4 day pauses.
      const wave = Math.sin(offset * 0.24) + Math.cos(offset * 0.09) * 0.5;
      if (wave > -0.25 && rng() < 0.82) activeDates.push(d);
    }

    const rows = [];
    let rowCounter = 0;

    // Partition books cleanly across segments (in 'gap', pre-gap books strictly stay before June 13 and post-gap books start Sep 17!).
    const segments = isGap
      ? [
          { books: bookList.slice(0, 17), dates: activeDates.filter(d => d <= '2026-06-12') },
          { books: bookList.slice(17), dates: activeDates.filter(d => d >= '2026-09-17') },
        ]
      : [{ books: bookList, dates: activeDates }];

    let globalIdx = 0;
    for (const seg of segments) {
      const segBooks = seg.books, segDates = seg.dates;
      const totalDays = segDates.length, nBooks = segBooks.length;
      segBooks.forEach((book, bi) => {
        const gi = globalIdx++;
        const dayStart = Math.floor((bi / nBooks) * totalDays);
        const dayEnd = Math.max(dayStart, Math.min(totalDays - 1, Math.floor(((bi + 1) / nBooks) * totalDays) - 1));
        const spanDays = [];
        for (let dIdx = dayStart; dIdx <= Math.max(dayStart, dayEnd); dIdx++) spanDays.push(segDates[dIdx]);
        if (!spanDays.length) spanDays.push(segDates[Math.min(totalDays - 1, dayStart)]);

        const isLast = book === bookList.at(-1);
        const targetCover = isLast ? 0.44 : (gi % 5 === 0 ? 0.58 : gi % 7 === 0 ? 0.34 : 0.98);
        const skipMiddle = gi % 6 === 2 && book.chapters.length >= 6;
        const doReread = gi % 4 === 1 && book.chapters.length >= 3;

        let cursorFrac = gi % 8 === 3 ? 0.06 : 0.0;
        const steps = Math.max(2, Math.min(book.chapters.length, spanDays.length + (isLast ? 3 : gi % 2)));
        const stepSpan = Math.max(0.06, (targetCover - cursorFrac) / steps);

        for (let s = 0; s < steps; s++) {
          if (skipMiddle && s === Math.floor(steps / 2)) {
            cursorFrac = Math.min(0.92, cursorFrac + stepSpan * 1.1);
            continue;
          }
          const dayStr = spanDays[Math.min(spanDays.length - 1, Math.floor((s / steps) * spanDays.length))];
          const hourPick = rng();
          const localHour = hourPick < 0.18 ? 7 + Math.floor(rng() * 3)
            : hourPick < 0.36 ? 12 + Math.floor(rng() * 4)
            : hourPick < 0.78 ? 18 + Math.floor(rng() * 4)
            : 22 + Math.floor(rng() * 2);
          const localMin = Math.floor(rng() * 50);
          const wpm = Math.round(145 + rng() * 190);
          const { ch, offset } = chapterAtFraction(book, cursorFrac);
          const targetWords = Math.max(600, Math.round(stepSpan * book.totalWords));
          const words = Math.min(Math.max(250, ch.words - offset), targetWords);
          const minutes = Math.max(6, Math.min(68, Math.round(words / wpm)));

          rows.push(makeSitting({
            id: `yr-${++rowCounter}`,
            book,
            chapter: ch,
            dateStr: dayStr,
            localHour,
            localMin,
            minutes,
            wpm,
            fromWord: offset,
            wordsOverride: words,
          }));

          if (doReread && s === 1) {
            const reWords = Math.max(300, Math.round(words * 0.65));
            const reWpm = Math.max(125, wpm - 30);
            rows.push(makeSitting({
              id: `yr-${++rowCounter}-re`,
              book,
              chapter: ch,
              dateStr: dayStr,
              localHour: Math.min(23, localHour + 1),
              localMin: 15,
              minutes: Math.max(6, Math.round(reWords / reWpm)),
              wpm: reWpm,
              fromWord: offset,
              wordsOverride: reWords,
            }));
          }

          cursorFrac = Math.min(0.99, cursorFrac + stepSpan);
        }
      });
    }

    // Guarantee a clean, vivid sitting TODAY (2026-12-26, 8:42 pm) at realistic pace on the final book!
    const lastBook = bookList.at(-1);
    const richChapter = lastBook.chapters.find(c => c.words >= 4000) || lastBook.chapters.reduce((a, b) => (b.words > a.words ? b : a), lastBook.chapters[0]);
    const todayWords = Math.min(richChapter.words, 8400);
    const todayWpm = 224;
    const todayMins = Math.max(12, Math.round(todayWords / todayWpm));
    rows.push(makeSitting({
      id: 'yr-today',
      book: lastBook,
      chapter: richChapter,
      dateStr: '2026-12-26',
      localHour: 20,
      localMin: 42,
      minutes: todayMins,
      wpm: todayWpm,
      fromWord: 0,
      wordsOverride: todayWords,
    }));

    writeSessions(dir, rows);
    return { today: '2026-12-26T22:10:00', lastBookId: lastBook.id };
  }

  throw new Error('Unknown reading state: ' + stateName);
}
