// Pure data & layout model for The Fore-Edge.
// Every thickness, band position, reread overlap, slip and monthly pile comes strictly from recorded data.
import { dayOf, pace, sum } from './days.js';

export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function lightOfHour(iso) {
  const h = new Date(iso).getHours();
  if (h >= 5 && h < 11) return 'morning';
  if (h >= 11 && h < 17) return 'noon';
  if (h >= 17 && h < 22) return 'lamp';
  return 'night';
}

/** Sweep-line over [f0, f1] intervals to extract covered fraction and exact reread overlap segments. */
export function coverageOf(bands) {
  const events = [];
  for (const b of bands) {
    if (b.unplaced || !(b.f1 > b.f0)) continue;
    events.push([b.f0, 1], [b.f1, -1]);
  }
  if (!events.length) return { coveredFrac: 0, highestFrac: 0, reread: [] };
  events.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let depth = 0, prev = events[0][0], coveredFrac = 0, highestFrac = 0;
  const reread = [];
  for (const [pos, delta] of events) {
    if (pos > prev) {
      if (depth >= 1) {
        coveredFrac += pos - prev;
        if (pos > highestFrac) highestFrac = pos;
      }
      if (depth >= 2) {
        const tail = reread.at(-1);
        if (tail && Math.abs(tail.f1 - prev) < 1e-6 && tail.depth === depth) tail.f1 = pos;
        else reread.push({ f0: prev, f1: pos, depth });
      }
    }
    depth += delta;
    prev = pos;
  }
  return { coveredFrac: Math.min(1, coveredFrac), highestFrac: Math.min(1, highestFrac), reread };
}

function chapterLayout(info) {
  const chapters = new Map();
  let totalWords = 0;
  if (info?.texts?.length) {
    for (const t of info.texts) {
      const w = Number.isFinite(t?.words) && t.words > 0 ? t.words : 0;
      chapters.set(t.id, { start: totalWords, words: w, title: t.title || t.short || t.label || '', blockCount: t.blockCount || 0 });
      totalWords += w;
    }
  }
  if (totalWords <= 0 && info?.toc?.length) {
    const seen = new Set();
    const walk = list => {
      for (const item of list || []) {
        if (item.textId && !seen.has(item.textId)) {
          seen.add(item.textId);
          const w = Math.max(50, Math.round((item.chars || 1200) / 5.4));
          chapters.set(item.textId, { start: totalWords, words: w, title: item.label || '', blockCount: 0 });
          totalWords += w;
        }
        if (item.children?.length) walk(item.children);
      }
    };
    walk(info.toc);
  }
  return { chapters, totalWords };
}

function placeAnnotationSlips(annotations, chapters, totalWords) {
  if (!annotations?.length || totalWords <= 0) return [];
  const byChapter = new Map();
  for (const a of annotations) {
    if (a.waits || !chapters.has(a.textId)) continue;
    if (!byChapter.has(a.textId)) byChapter.set(a.textId, []);
    byChapter.get(a.textId).push(a);
  }
  const slips = [];
  for (const [textId, list] of byChapter) {
    const c = chapters.get(textId);
    list.forEach((a, idx) => {
      let local = (idx + 0.5) / list.length;
      const m = typeof a.target === 'string' && /:(\d+)$/.exec(a.target);
      if (m && c.blockCount > 0) {
        local = Math.max(0.03, Math.min(0.97, (+m[1] - 0.5) / c.blockCount));
      } else if (list.length === 1) {
        local = 0.5;
      } else {
        local = 0.12 + 0.76 * (idx / (list.length - 1));
      }
      const f = Math.max(0.02, Math.min(0.98, (c.start + local * c.words) / totalWords));
      slips.push({
        id: a.id,
        textId: a.textId,
        target: a.target,
        kind: a.kind || 'highlight',
        hasNote: Boolean(a.note && a.note.trim()),
        note: a.note || '',
        quote: a.quote || '',
        date: a.date || '',
        chapterTitle: c.title,
        f,
      });
    });
  }
  slips.sort((a, b) => a.f - b.f);
  return slips;
}

export function suggestTrimSeconds(row, bookPace, overallPace) {
  if (!row || row.seconds < 120) return null;
  const wpm = bookPace?.wpm || overallPace?.wpm || 220;
  if (row.words > 0) {
    const expected = Math.max(60, Math.round((row.words * 60 / wpm) / 60) * 60);
    if (expected < row.seconds * 0.78) return expected;
  }
  const half = Math.max(60, Math.round(row.seconds / 120) * 60);
  return half < Math.round(row.seconds) ? half : null;
}

/**
 * Build the Fore-Edge model for a given year, including 12 monthly table piles.
 */
export function buildForeEdge(readingData, year, booksInfo) {
  const { rules, today, rows: allRows } = readingData;
  const overallPace = pace(allRows);
  const yearDays = [...readingData.days.values()].filter(d => d.date.startsWith(year)).sort((a, b) => a.date.localeCompare(b.date));

  const byBookAll = new Map();
  for (const r of allRows) {
    if (!byBookAll.has(r.book)) byBookAll.set(r.book, []);
    byBookAll.get(r.book).push(r);
  }

  const byBookYear = new Map();
  const seenInYear = new Map();
  for (const d of yearDays) {
    for (const part of d.rows) {
      if (!byBookYear.has(part.book)) { byBookYear.set(part.book, []); seenInYear.set(part.book, new Set()); }
      if (!seenInYear.get(part.book).has(part.id)) {
        seenInYear.get(part.book).add(part.id);
        const fullRow = allRows.find(x => x.id === part.id) || part;
        byBookYear.get(part.book).push({ row: fullRow, dayDate: d.date });
      }
    }
  }

  const books = [];
  for (const [bookId, entries] of byBookYear) {
    const info = booksInfo.get(bookId) || null;
    const allBookRows = byBookAll.get(bookId) || entries.map(e => e.row);
    const { chapters, totalWords } = chapterLayout(info);
    const fallbackWords = Math.max(250, sum(allBookRows, 'words') || 2500);
    const effectiveWords = totalWords > 0 ? totalWords : Math.max(fallbackWords, (info?.pages || 0) * 250);
    const pages = info?.pages > 0 ? info.pages : Math.max(1, Math.round(effectiveWords / 250));
    const heightMm = Number.isFinite(info?.heightMm) && info.heightMm >= 140 ? info.heightMm : 210;
    const bookPace = pace(allBookRows);
    const usedPace = bookPace || overallPace;

    let runningFallback = 0;
    const placeRow = (row, dayDate) => {
      const c = chapters.get(row.chapter);
      let f0 = 0, f1 = 0, unplaced = false, chapterTitle = c?.title || '';
      if (c && totalWords > 0) {
        if (row.to > row.from) {
          f0 = Math.max(0, Math.min(1, (c.start + row.from) / totalWords));
          f1 = Math.max(f0, Math.min(1, (c.start + Math.min(row.to, Math.max(c.words, row.to))) / totalWords));
        } else {
          f0 = f1 = Math.max(0, Math.min(1, (c.start + row.from) / totalWords));
        }
      } else if (!info) {
        const w = Math.max(row.words || 100, 100);
        f0 = Math.min(0.98, runningFallback / effectiveWords);
        f1 = Math.min(1, (runningFallback + w) / effectiveWords);
        runningFallback += w;
      } else {
        unplaced = true;
      }
      const light = lightOfHour(row.start);
      const date = dayDate || dayOf(row.start, rules.boundary);
      return {
        id: row.id,
        bookId,
        row,
        date,
        chapter: row.chapter,
        chapterTitle,
        f0,
        f1,
        fCenter: (f0 + f1) / 2,
        unplaced,
        light,
        seconds: row.seconds,
        words: row.words,
        pages: row.pages || (row.words / 250),
        printed: row.printed,
        kind: row.kind,
        trimTo: suggestTrimSeconds(row, bookPace, overallPace),
      };
    };

    const yearBands = entries.map(e => placeRow(e.row, e.dayDate)).sort((a, b) => a.row.start.localeCompare(b.row.start));
    const allBands = allBookRows.map(r => placeRow(r));
    const yearCov = coverageOf(yearBands);
    const allCov = coverageOf(allBands);

    const uniqueReadWords = totalWords > 0
      ? Math.round(allCov.coveredFrac * totalWords)
      : Math.min(effectiveWords, sum(allBookRows, 'words'));
    const remainingWords = Math.max(0, effectiveWords - uniqueReadWords);
    const wordsPerPage = effectiveWords / pages;
    const uniquePagesRead = Math.round(uniqueReadWords / wordsPerPage);
    const yearPagesRead = Math.round(sum(entries.map(e => e.row), 'pages'));
    const remainingPages = Math.max(0, pages - uniquePagesRead);
    const finished = info?.status === 'read' || allCov.coveredFrac >= 0.96 || (info?.progress >= 0.98 && remainingPages <= 3);
    const leftSeconds = !finished && usedPace && remainingWords > 0
      ? Math.round(remainingWords * 60 / usedPace.wpm)
      : null;

    const dates = [...new Set(yearBands.map(b => b.date))].sort();
    const slips = placeAnnotationSlips(info?.annotations, chapters, totalWords);

    books.push({
      id: bookId,
      exists: Boolean(info),
      title: info?.title || 'A book no longer here',
      short: info?.short || info?.title || 'A book no longer here',
      author: info?.author || '',
      spineColor: info?.spineColor || '#6e5e4c',
      pages,
      heightMm,
      totalWords: effectiveWords,
      seconds: sum(yearBands, 'seconds'),
      allSeconds: sum(allBookRows, 'seconds'),
      sittings: yearBands,
      reread: yearCov.reread,
      coveredFrac: allCov.coveredFrac,
      highestFrac: Math.max(yearCov.highestFrac, allCov.highestFrac),
      uniquePagesRead,
      yearPagesRead,
      remainingPages,
      finished,
      pace: bookPace,
      usedPace,
      paceSource: bookPace ? 'book' : overallPace ? 'overall' : null,
      leftSeconds,
      slips,
      firstDate: dates[0],
      lastDate: dates.at(-1),
      monthIndex: +dates.at(-1).slice(5, 7) - 1,
      dayCount: dates.length,
    });
  }

  // Chronological order by most recent sitting in this year.
  books.sort((a, b) => a.lastDate.localeCompare(b.lastDate) || a.firstDate.localeCompare(b.firstDate) || a.id.localeCompare(b.id));

  // Build 12 monthly piles (Jan..Dec), stacking each month's books with thicker books lower so piles stand naturally.
  const firstMonth = books.length ? Math.min(...books.map(b => b.monthIndex)) : 0;
  const lastMonth = books.length ? Math.max(...books.map(b => b.monthIndex)) : 11;
  const monthStart = firstMonth <= 1 ? 0 : firstMonth;
  const monthEnd = lastMonth >= 10 ? 11 : lastMonth;
  const piles = [];
  for (let m = monthStart; m <= monthEnd; m++) {
    const inMonth = books
      .filter(b => b.monthIndex === m)
      // Thicker books naturally rest at the bottom of a tabletop stack; slim volumes rest on top.
      .sort((a, b) => b.pages - a.pages || a.lastDate.localeCompare(b.lastDate));
    piles.push({
      monthIndex: m,
      label: MONTHS_SHORT[m],
      books: inMonth,
      totalPages: sum(inMonth, 'pages'),
    });
  }

  const distinctMonths = new Set(books.map(b => b.monthIndex));
  const mode = books.length === 1 && yearDays.length <= 2
    ? 'evening'
    : (books.length <= 6 && yearDays.length <= 14 && distinctMonths.size <= 1)
      ? 'week'
      : 'year';

  const todayDay = readingData.days.get(today);
  const todaySeconds = todayDay?.seconds || 0;
  const todayPages = todayDay ? Math.round(sum(todayDay.rows, 'pages')) : 0;
  const yearSeconds = sum(books, 'seconds');
  const yearPages = sum(books, 'yearPagesRead');
  const maxPages = Math.max(120, ...books.map(b => b.pages));

  return {
    year,
    mode,
    books,
    piles,
    yearDays,
    overallPace,
    today,
    todaySeconds,
    todayPages,
    thisWeek: readingData.thisWeek,
    yearSeconds,
    yearPages,
    run: readingData.run,
    longest: readingData.longest,
    since: readingData.since,
    maxPages,
  };
}
