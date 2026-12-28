// Deterministic made-up reading session generator for The Line You Read.
// Generates four realistic states against any Alexandria archive directory:
//   'evening' — a single first evening of reading (2 chapters of Moby-Dick)
//   'week'    — one week across several books with a missed day, varied hours & paces
//   'year'    — a full year across up to 60 books, varied hours/paces/lengths, 1 private book & 1 away-inflated sitting
//   'gap'     — a year with a three-month silence (May, June, July)
import fs from 'node:fs';
import path from 'node:path';

function loadCatalog(dir) {
  const booksDir = path.join(dir, 'books');
  const ids = fs.readdirSync(booksDir).filter(k => k.startsWith('w-')).sort();
  const catalog = [];
  for (const id of ids) {
    const textDir = path.join(booksDir, id, 'text');
    if (!fs.existsSync(textDir)) continue;
    const files = fs.readdirSync(textDir).filter(f => f.endsWith('.json')).sort();
    const chapters = [];
    for (const f of files) {
      try {
        const ch = JSON.parse(fs.readFileSync(path.join(textDir, f), 'utf8'));
        const w = Number(ch.words) || 0;
        if (w >= 140 && ch.matter !== 'front' && ch.matter !== 'back' && !/-pre-\d+$|-end-\d+$/.test(ch.id)) {
          chapters.push({ id: ch.id, words: w, title: ch.title || '' });
        }
      } catch {}
    }
    if (!chapters.length) {
      for (const f of files) {
        try {
          const ch = JSON.parse(fs.readFileSync(path.join(textDir, f), 'utf8'));
          if ((Number(ch.words) || 0) >= 80) chapters.push({ id: ch.id, words: Number(ch.words), title: ch.title || '' });
        } catch {}
      }
    }
    if (chapters.length) catalog.push({ id, chapters });
  }
  const priority = [
    'w-moby-dick',
    'w-walden-and-on-the-duty-of-civil-disobedience',
    'w-frankenstein',
    'w-essays-by-ralph-waldo-emerson',
    'w-heart-of-darkness',
    'w-on-the-origin-of-species-by-means-of-natural-selection',
    'w-phaedrus',
    'w-religio-medici-hydriotaphia-and-the-letter-to-a-friend',
    'w-divine-comedy-longfellow-s-translation-complete',
    'w-leaves-of-grass',
  ];
  catalog.sort((a, b) => {
    const ia = priority.indexOf(a.id), ib = priority.indexOf(b.id);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.id.localeCompare(b.id);
  });
  return catalog;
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
  for (const row of rows) {
    const month = row.start.slice(0, 7);
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push(JSON.stringify(row));
  }
  for (const [month, lines] of byMonth) {
    fs.writeFileSync(path.join(folder, month + '.jsonl'), lines.join('\n') + '\n');
  }
}

function writePrivateBook(dir, workId) {
  const privDir = path.join(dir, 'privacy');
  fs.mkdirSync(privDir, { recursive: true });
  const file = path.join(privDir, 'exclusions.json');
  const doc = workId
    ? { version: 1, updated: '2026-12-26T12:00:00Z', items: [{ ref: workId, kind: 'work', label: 'Private book', addedAt: '2026-06-01' }], allow: [] }
    : { version: 1, updated: '2026-12-26T12:00:00Z', items: [], allow: [] };
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
}

// Truthful sitting builder: duration always matches words / wpm unless explicitly inflated ("counted while away").
function makeSitting({ id, book, chapter, startMs, desiredMins, wpm, from = 0, kind = 'read', inflatedSeconds = null }) {
  const safeFrom = Math.max(0, Math.min(from, Math.max(0, chapter.words - 90)));
  const avail = Math.max(60, chapter.words - safeFrom);
  const targetWords = Math.min(avail, Math.max(80, Math.round(desiredMins * wpm)));
  const trueSeconds = Math.max(120, Math.round((targetWords / wpm) * 60));
  const actualSec = inflatedSeconds || trueSeconds;
  const to = safeFrom + targetWords;
  return {
    id,
    book: book.id,
    chapter: chapter.id,
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + actualSec * 1000).toISOString(),
    kind,
    from: safeFrom,
    to,
    seconds: actualSec,
    words: targetWords,
    pages: Math.round((targetWords / 250) * 100) / 100,
    printed: false,
    paceWords: inflatedSeconds ? 0 : targetWords,
    paceSeconds: inflatedSeconds ? 0 : actualSec,
  };
}

function localMs(y, m, d, hour, minute = 0) {
  return new Date(y, m - 1, d, hour, minute, 0, 0).getTime();
}

export function generateReadingState(dir, state = 'year') {
  const catalog = loadCatalog(dir);
  if (!catalog.length) throw new Error('No books found in ' + dir);

  const pickBook = i => catalog[i % catalog.length];
  const pickChap = (book, i) => book.chapters[i % book.chapters.length];
  const longestChap = book => [...book.chapters].sort((a, b) => b.words - a.words)[0];

  if (state === 'evening') {
    writePrivateBook(dir, null);
    const moby = pickBook(0);
    const ch1 = moby.chapters.find(c => c.id === 't-moby-dick-1') || moby.chapters[0];
    const ch3 = moby.chapters.find(c => c.id === 't-moby-dick-3') || longestChap(moby);
    const rows = [
      makeSitting({
        id: 'ev-1',
        book: moby,
        chapter: ch1,
        startMs: localMs(2026, 12, 26, 20, 42),
        desiredMins: 10,
        wpm: 224,
        from: 0,
      }),
      makeSitting({
        id: 'ev-2',
        book: moby,
        chapter: ch3,
        startMs: localMs(2026, 12, 26, 21, 5),
        desiredMins: 26,
        wpm: 238,
        from: 0,
      }),
    ];
    writeSessions(dir, rows);
    return { rows, fixedTime: localMs(2026, 12, 26, 22, 15) };
  }

  if (state === 'week') {
    writePrivateBook(dir, null);
    const moby = pickBook(0);
    const walden = pickBook(1);
    const frank = pickBook(2);
    const emerson = pickBook(3);
    const plan = [
      { day: 20, h: 8, m: 15, book: emerson, ch: longestChap(emerson), min: 18, wpm: 142, from: 0 },
      { day: 20, h: 20, m: 30, book: moby, ch: moby.chapters.find(c => c.id === 't-moby-dick-1') || moby.chapters[0], min: 10, wpm: 226, from: 0 },
      { day: 21, h: 15, m: 10, book: walden, ch: longestChap(walden), min: 42, wpm: 192, from: 0 },
      { day: 22, h: 23, m: 5, book: frank, ch: longestChap(frank), min: 28, wpm: 342, from: 0 },
      // day 23: silent hairline day
      { day: 24, h: 19, m: 40, book: moby, ch: moby.chapters.find(c => c.id === 't-moby-dick-3') || longestChap(moby), min: 24, wpm: 218, from: 0 },
      { day: 25, h: 6, m: 50, book: emerson, ch: pickChap(emerson, 2), min: 14, wpm: 138, from: 120 },
      { day: 25, h: 21, m: 20, book: walden, ch: longestChap(walden), min: 52, wpm: 204, from: 6000 },
      { day: 26, h: 14, m: 20, book: frank, ch: pickChap(frank, 4), min: 16, wpm: 326, from: 0 },
      { day: 26, h: 20, m: 15, book: moby, ch: moby.chapters.find(c => c.id === 't-moby-dick-4') || longestChap(moby), min: 34, wpm: 236, from: 0 },
    ];
    const rows = plan.map((p, idx) => makeSitting({
      id: 'wk-' + (idx + 1),
      book: p.book,
      chapter: p.ch,
      startMs: localMs(2026, 12, p.day, p.h, p.m),
      desiredMins: p.min,
      wpm: p.wpm,
      from: p.from,
    }));
    writeSessions(dir, rows);
    return { rows, fixedTime: localMs(2026, 12, 26, 22, 30) };
  }

  // 'year' or 'gap' — full 60-book year fitting gracefully as one readable broadside page
  const privateBook = catalog.length > 7 ? catalog[7] : null;
  writePrivateBook(dir, privateBook?.id || null);

  let seed = state === 'gap' ? 918273 : 424242;
  const rand = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 2246822507) + 3266489917) >>> 0;
    return seed / 4294967296;
  };

  const bookWpm = new Map();
  catalog.forEach((b, i) => {
    const base = 128 + ((i * 53) % 235); // 128 .. 362 wpm
    bookWpm.set(b.id, base);
  });

  const rows = [];
  let count = 0;
  const totalBooks = Math.min(60, catalog.length);
  const classics = catalog.slice(0, Math.min(10, catalog.length));

  for (let m = 1; m <= 12; m++) {
    if (state === 'gap' && m >= 5 && m <= 7) continue;

    const daysInMonth = new Date(2026, m, 0).getDate();
    const maxDay = m === 12 ? 26 : daysInMonth;

    // 5 books from the 60-book pool each month + 2 classics for long deep sittings
    const monthBooks = [];
    for (let k = 0; k < 5; k++) {
      monthBooks.push(catalog[((m - 1) * 5 + k) % totalBooks]);
    }
    const classicA = classics[(m * 2) % classics.length];
    const classicB = classics[(m * 2 + 1) % classics.length];
    const pool = [classicA, monthBooks[0], monthBooks[1], classicB, monthBooks[2], monthBooks[3], monthBooks[4]];

    // ~11–14 reading days per month so all 12 months compose one luminous folio page!
    let day = 1 + Math.floor(rand() * 2);
    let idxInMonth = 0;
    while (day <= maxDay) {
      const isDecRun = m === 12 && day >= 19;
      if (!isDecRun && idxInMonth > 0 && rand() < 0.44) {
        day += 1 + Math.floor(rand() * 3);
        continue;
      }

      count++;
      // Ensure every book in monthBooks appears at least once during the month
      const book = (m === 12 && day === 26)
        ? catalog[0]
        : (m === 12 && day === 24)
          ? catalog[0]
          : idxInMonth < 5
            ? monthBooks[idxInMonth]
            : pool[(idxInMonth + m) % pool.length];

      const ch = (m === 12 && day === 26)
        ? (catalog[0].chapters.find(c => c.id === 't-moby-dick-42') || longestChap(catalog[0]))
        : (m === 12 && day === 24)
          ? (catalog[0].chapters.find(c => c.id === 't-moby-dick-3') || longestChap(catalog[0]))
          : pickChap(book, Math.floor(idxInMonth + m * 2));

      const r = rand();
      let hour;
      if (m === 12 && day === 26) hour = 20;
      else if (r < 0.12) hour = 6 + Math.floor(rand() * 3);
      else if (r < 0.30) hour = 9 + Math.floor(rand() * 5);
      else if (r < 0.48) hour = 14 + Math.floor(rand() * 4);
      else if (r < 0.80) hour = 18 + Math.floor(rand() * 4);
      else hour = 22 + Math.floor(rand() * 2);
      const minute = (m === 12 && day === 26) ? 18 : Math.floor(rand() * 55);

      const durRoll = rand();
      let desiredMins;
      if (m === 12 && day === 26) desiredMins = 36;
      else if (ch.words < 900) desiredMins = 3 + Math.floor(rand() * 4);
      else if (durRoll < 0.30) desiredMins = 8 + Math.floor(rand() * 12);
      else if (durRoll < 0.72) desiredMins = 22 + Math.floor(rand() * 26);
      else desiredMins = 48 + Math.floor(rand() * 36);

      const baseWpm = bookWpm.get(book.id) || 225;
      const wpm = (m === 12 && day === 26) ? 236 : Math.max(105, Math.min(395, Math.round(baseWpm + (rand() - 0.5) * 44)));

      // Vary starting word offset & end position so snippets never repeat identical chapter endings
      const spread = Math.max(0, ch.words - Math.min(ch.words, Math.round(desiredMins * wpm)) - 40);
      const from = (m === 12 && day === 26) ? 0 : (spread > 30 ? Math.floor(rand() * Math.min(spread, 320)) : 0);

      // Ensure Dec 19-26 streak days each exceed 5 minutes so the year view shows a real current run
      const decStreakBook = isDecRun && ch.words < 1400 ? classics[(day + m) % classics.length] : book;
      const decStreakChap = isDecRun && ch.words < 1400 ? longestChap(decStreakBook) : ch;
      const finalMins = isDecRun && desiredMins < 12 ? 14 : desiredMins;

      // On Dec 24, plant the realistic "counted while you were away" sitting: 2 h 18 min for ~840 words!
      const awayInflated = (m === 12 && day === 24);
      rows.push(makeSitting({
        id: awayInflated ? `${state}-away` : `${state}-${count}`,
        book: awayInflated ? book : decStreakBook,
        chapter: awayInflated ? ch : decStreakChap,
        startMs: localMs(2026, m, day, awayInflated ? 20 : hour, awayInflated ? 10 : minute),
        desiredMins: awayInflated ? 4 : finalMins,
        wpm: awayInflated ? 210 : wpm,
        from: awayInflated ? 120 : from,
        kind: (!awayInflated && rand() < 0.06) ? 'listen' : 'read',
        inflatedSeconds: awayInflated ? 138 * 60 : null,
      }));

      idxInMonth++;
      day += isDecRun ? 1 : (1 + (rand() < 0.5 ? 1 : 0));
    }
  }

  writeSessions(dir, rows);
  return { rows, privateBookId: privateBook?.id || null, fixedTime: localMs(2026, 12, 26, 22, 30) };
}
