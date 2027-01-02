// Pure data model for the Candles view of Your reading.
// Every height, width, notch, streak link, and unburnt-wax length comes directly from session data.
import { pace, readingDays, shift, sittingGapMs, sum } from './days.js';

export const MONTHS_SHORT = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export const MONTHS_LONG = 'January February March April May June July August September October November December'.split(' ');

const weekday = date => new Date(date + 'T12:00:00').getDay();
const monday = date => shift(date, -(weekday(date) + 6) % 7);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
const monthKey = (y, m) => `${y}-${String(m).padStart(2, '0')}`;

/** Computes all unbroken streak chains across the archive using the exact same rules as readingDays(). */
export function streakChains(days, today, rules) {
  const { minutes = 5, rest = [], forgive = false } = rules || {};
  const first = days.keys().next().value;
  if (!first) return { chains: [], byDate: new Map(), activeChain: null, longestChain: null };
  const lastDate = [...days.keys()].at(-1);
  const end = lastDate > today ? lastDate : today;
  const chains = [];
  const byDate = new Map();
  let cur = null, week = null;
  for (let d = first; d <= end; d = shift(d, 1)) {
    const day = days.get(d);
    if (day && day.seconds >= minutes * 60) {
      if (!cur) { cur = { dates: [], start: d, end: d, active: false }; chains.push(cur); }
      cur.dates.push(d);
      cur.end = d;
      byDate.set(d, cur);
    } else if (d !== today && cur && !rest.includes(weekday(d))) {
      if (forgive && week !== monday(d)) week = monday(d);
      else { cur = null; week = null; }
    }
  }
  const activeChain = cur && cur.dates.length > 0 ? cur : null;
  if (activeChain) activeChain.active = true;
  let longestChain = null;
  for (const c of chains) {
    if (!longestChain || c.dates.length >= longestChain.dates.length) longestChain = c;
  }
  return { chains, byDate, activeChain, longestChain };
}

/** Observed pages per hour for one evening, honest to its rows. */
export function dayPph(day, fallbackPph = 32) {
  const read = day.rows.filter(r => r.kind !== 'aside' && r.words > 0 && r.seconds > 0);
  if (!read.length) return { pph: fallbackPph, measured: false };
  const secs = sum(read, 'seconds');
  const pages = read.reduce((n, r) => n + (r.pages || 0), 0);
  if (secs <= 0 || pages <= 0) return { pph: fallbackPph, measured: false };
  return { pph: pages * 3600 / secs, measured: true };
}

/** Notches where the reader got up or tabbed out between sittings on the same day. */
export function dayNotches(day) {
  const rows = [...day.rows].sort((a, b) => a.start.localeCompare(b.start));
  const notches = [];
  const segments = [];
  const total = day.seconds || 1;
  let acc = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const startFrac = acc / total;
    acc += row.seconds;
    const endFrac = Math.min(1, acc / total);
    segments.push({ row, book: row.book, startFrac, endFrac, seconds: row.seconds });
    if (i + 1 < rows.length) {
      const gapMs = Date.parse(rows[i + 1].start) - Date.parse(row.end);
      if (gapMs > sittingGapMs) {
        notches.push({ at: endFrac, gapSeconds: Math.round(gapMs / 1000), index: i });
      }
    }
  }
  return { rows, segments, notches };
}

// The live clock includes any checkpoint already on disk for this stretch.
// Count it once, together with earlier short rows, before dividing into days.
function withLiveClock(data, active) {
  if (!active?.book || !(active.seconds > 0)) return data;
  const sessions = data.sessions.slice();
  const start = active.start || new Date(data.now - active.seconds * 1000).toISOString();
  const i = sessions.findLastIndex(r => r.book === active.book && r.start === start);
  const saved = sessions[i];
  const seconds = Math.max(active.seconds, saved?.seconds || 0);
  const row = {
    id: 'live', book: active.book, chapter: active.chapter, kind: active.kind || 'read',
    words: 0, pages: 0, printed: false, paceWords: 0, paceSeconds: 0, from: 0, to: 0,
    ...saved, live: true, seconds, start, end: new Date(Date.parse(start) + seconds * 1000).toISOString(),
  };
  if (saved) sessions[i] = row;
  else sessions.push(row);
  return readingDays(sessions, data.rules, data.now);
}

/**
 * Builds the complete table model for a selected year/month (or adaptive single/week view).
 * `active` is optional live clock state `{ book, chapter, start, seconds }` from `/api/reading/sessions`.
 */
export function buildCandleTable(data, { month = null, active = null } = {}) {
  const { days: allDays, books, rows, rules, today } = withLiveClock(data, active);

  const dates = [...allDays.keys()].sort();
  if (!dates.length) return { empty: true, mode: 'empty', slots: [], candles: [], runs: [], months: [], years: [] };

  const firstDate = dates[0], lastDate = dates.at(-1);
  const totalSpan = daysBetween(firstDate, lastDate > today ? lastDate : today);
  const allMonths = [...new Set(dates.map(d => d.slice(0, 7)))].sort();
  const years = [...new Set([...dates.map(d => d.slice(0, 4)), today.slice(0, 4)])].sort();

  // Adaptive framing:
  // - 1 reading evening: intimate close-up on that single candle (never a barren 31-day grid)
  // - First 2–21 days spanning <= 20 calendar days: smooth gathered table that gradually steps back
  // - Otherwise: full calendar month on the table, with quiet month ribbon across the year
  let mode = 'month';
  const explicitOtherMonth = Boolean(month && /^\d{4}-\d{2}$/.test(month) && month !== lastDate.slice(0, 7));
  if (!explicitOtherMonth) {
    if (dates.length === 1) mode = 'single';
    else if (dates.length <= 21 && totalSpan <= 20) mode = 'week';
  }

  const activeMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : lastDate.slice(0, 7);
  const activeYear = activeMonth.slice(0, 4);
  const overallPace = pace(rows);
  const fallbackPph = overallPace?.pph || 32;
  const { byDate, activeChain, longestChain } = streakChains(allDays, today, rules);

  // Build ordered slots for the table
  let slotDates = [];
  let heading = '';
  if (mode === 'single') {
    slotDates = [firstDate];
    heading = new Date(firstDate + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  } else if (mode === 'week') {
    const spanEnd = lastDate > today ? lastDate : (daysBetween(lastDate, today) <= 3 ? today : lastDate);
    // Never pad backwards with empty days before the reader began: frame from firstDate to spanEnd.
    const count = Math.max(2, Math.min(22, daysBetween(firstDate, spanEnd) + 1));
    for (let i = 0; i < count; i++) slotDates.push(shift(firstDate, i));
    const a = new Date(slotDates[0] + 'T12:00:00'), b = new Date(slotDates.at(-1) + 'T12:00:00');
    heading = a.getMonth() === b.getMonth()
      ? `${a.getDate()}–${b.getDate()} ${MONTHS_LONG[b.getMonth()]} ${b.getFullYear()}`
      : `${a.getDate()} ${MONTHS_SHORT[a.getMonth()]} – ${b.getDate()} ${MONTHS_SHORT[b.getMonth()]} ${b.getFullYear()}`;
  } else {
    const y = +activeMonth.slice(0, 4), m = +activeMonth.slice(5, 7);
    const n = daysInMonth(y, m);
    for (let d = 1; d <= n; d++) slotDates.push(`${activeMonth}-${String(d).padStart(2, '0')}`);
    heading = `${MONTHS_LONG[m - 1]} ${y}`;
  }

  const litOnTable = slotDates.map(d => allDays.get(d)).filter(Boolean);
  const peakSeconds = Math.max(0, ...litOnTable.map(d => d.seconds));
  // Smooth continuous intimacy from 1 day (1.0) through 3 (~0.68), 7 (~0.43), 8 (~0.39), 10 (~0.32), 14 (~0.22) down to 30 days (0.0).
  const nearness = Math.max(0, Math.min(1, 1 - Math.log(Math.max(1, slotDates.length)) / Math.log(30)));
  // Honest, continuous candle scale: no height jump when moving from a few days to the full month.
  const nearFloor = 1800 + 1800 * (1 - nearness);
  const maxSeconds = Math.max(peakSeconds, nearFloor, peakSeconds * (1 + 0.35 * nearness));
  const yesterday = shift(today, -1);

  const slots = slotDates.map((date, idx) => {
    const day = allDays.get(date) || null;
    const isFuture = date > today;
    if (!day) return { idx, date, day: null, isFuture, isToday: date === today };
    const { rows: dayRows, segments, notches } = dayNotches(day);
    const { pph, measured } = dayPph(day, fallbackPph);
    const heightRatio = Math.max(0.09, Math.min(1, day.seconds / maxSeconds));
    const widthRatio = Math.max(0, Math.min(1, (pph - 12) / 56));
    const pages = dayRows.reduce((n, r) => n + (r.pages || 0), 0);
    const words = sum(dayRows, 'words');
    const chain = byDate.get(date) || null;
    const isToday = date === today;
    const burning = isToday;
    const ember = !burning && Boolean(chain?.active) && date === chain.end && (date === yesterday || daysBetween(date, today) <= 2);
    return {
      idx, date, day, isFuture, isToday,
      seconds: day.seconds,
      pages, words, pph: Math.round(pph), pphMeasured: measured,
      heightRatio, widthRatio,
      rows: dayRows, segments, notches,
      mainBook: day.main,
      chain,
      burning,
      ember,
      live: isToday && dayRows.some(row => row.live),
    };
  });

  // Build visible streak runs across slots on this table
  const runs = [];
  const seenChains = new Set();
  for (const s of slots) {
    if (!s.chain || seenChains.has(s.chain)) continue;
    seenChains.add(s.chain);
    const members = slots.filter(x => x.chain === s.chain);
    const firstOnTable = members[0].date, lastOnTable = members.at(-1).date;
    const entersLeft = s.chain.start < firstOnTable;
    const exitsRight = s.chain.end > lastOnTable;
    if (members.length >= 2 || entersLeft || exitsRight) {
      runs.push({
        chain: s.chain,
        length: s.chain.dates.length,
        active: s.chain.active,
        longest: s.chain === longestChain,
        members,
        entersLeft,
        exitsRight,
      });
    }
  }

  // Build the year's 12-month ribbon (for multi-month archives)
  const yearNum = +activeYear;
  const maxMonthInYear = activeYear === today.slice(0, 4) ? +today.slice(5, 7) : 12;
  const monthStats = [];
  let maxMonthSeconds = 3600;
  const booksInYear = new Set();
  for (let m = 1; m <= 12; m++) {
    const mk = monthKey(yearNum, m);
    let secs = 0, eveningCount = 0;
    for (const [d, day] of allDays) {
      if (d.startsWith(mk)) {
        secs += day.seconds;
        eveningCount++;
        for (const b of day.books.keys()) booksInYear.add(b);
      }
    }
    if (secs > maxMonthSeconds) maxMonthSeconds = secs;
    monthStats.push({
      key: mk, month: m, short: MONTHS_SHORT[m - 1], long: MONTHS_LONG[m - 1],
      seconds: secs, evenings: eveningCount,
      active: mk === activeMonth,
      future: m > maxMonthInYear && secs === 0,
    });
  }
  for (const ms of monthStats) ms.ratio = ms.seconds > 0 ? Math.max(0.14, ms.seconds / maxMonthSeconds) : 0;

  // Detect any multi-month gap before the active month or within the year (for aria/summary honesty)
  const litMonthsInYear = monthStats.filter(m => m.seconds > 0);
  const multiMonth = allMonths.length > 1 || mode === 'month';

  // Pick the current book lying at the table's end (most recently read book overall, or live book)
  const latestRow = rows.at(-1);
  const currentBookId = latestRow?.book || null;
  const currentBookRows = currentBookId ? (books.get(currentBookId)?.rows || []) : [];
  const currentBookPace = pace(currentBookRows) || overallPace;

  const candles = slots.filter(s => s.day);
  const todaySlot = slots.find(s => s.isToday && s.day) || null;
  const lastCandleOverall = lastDate;

  return {
    empty: false,
    mode,
    nearness,
    heading,
    activeMonth,
    activeYear,
    years,
    slots,
    candles,
    runs,
    months: monthStats,
    multiMonth,
    litMonthsCount: litMonthsInYear.length,
    booksInYear: booksInYear.size,
    totalBooks: books.size,
    today,
    todaySlot,
    lastCandleOverall,
    activeChain,
    longestChain,
    overallPace,
    currentBook: currentBookId ? {
      id: currentBookId,
      lastRow: currentBookRows.at(-1) || latestRow,
      rows: currentBookRows,
      pace: currentBookPace,
      totalSeconds: sum(currentBookRows, 'seconds'),
    } : null,
  };
}

/** Computes how much of the current book remains as unburnt wax, from its actual chapters. */
export function bookRemaining(chapters, bookInfo, model) {
  if (!chapters?.length || !bookInfo?.lastRow) return null;
  let totalWords = 0, readWords = 0, chapterFraction = null;
  const targetChapter = bookInfo.lastRow.chapter;
  const targetTo = bookInfo.lastRow.to || 0;
  for (const ch of chapters) {
    const w = Number.isFinite(ch?.words) ? ch.words : 0;
    if (ch?.id === targetChapter) {
      readWords = totalWords + Math.min(w, Math.max(0, targetTo));
      chapterFraction = Math.min(1, Math.max(0, targetTo) / Math.max(1, w));
    }
    totalWords += w;
  }
  if (!totalWords) return null;
  if (chapterFraction === null) readWords = Math.min(totalWords, sum(bookInfo.rows, 'words'));
  const saved = bookInfo.placeFrac;
  if (Number.isFinite(saved)) readWords = Math.round(totalWords * saved);
  const remainingWords = Math.max(0, totalWords - readWords);
  const remainingFrac = Math.max(0, Math.min(1, remainingWords / totalWords));
  const readFrac = 1 - remainingFrac;
  const entry = model.byId.get(targetChapter);
  const position = Number.isFinite(saved) ? saved
    : entry && chapterFraction !== null ? entry.f0 + (entry.f1 - entry.f0) * chapterFraction : readFrac;
  const currentPage = bookInfo.place?.textId && typeof model.pageForPlace === 'function'
    ? model.pageForPlace(bookInfo.place, position).page
    : model.pageForFraction(position);
  const remainingPages = remainingWords > 0 ? Math.max(0, model.total - currentPage) : 0;
  const rate = bookInfo.pace;
  const remainingSeconds = rate?.wpm > 0 ? Math.round((remainingWords / rate.wpm) * 60) : null;
  // A sitting counts the pages it saw, and those had another length. Beside "pages left" an hour is told in the pages of this book.
  const counted = chapters.every(ch => Number.isFinite(ch?.words)) && model.total > 0;
  return {
    totalWords, readWords, remainingWords,
    readFrac, remainingFrac,
    remainingPages, remainingSeconds,
    finished: remainingWords < 120,
    pace: rate && { ...rate, pph: counted && rate.wpm > 0 ? Math.round(rate.wpm * 60 * model.total / totalWords) : 0 },
  };
}

/** Deterministic integer hash for organic per-candle engraving seed. */
/** Omits synthetic page-range labels from converted books ("Pages 1–40") or duplicates of the book title. */
export function realChapterName(title, bookTitle = '') {
  const t = String(title || '').trim();
  if (!t) return '';
  if (/^(?:pages?|pp?\.?)\s*\d+(?:\s*(?:[-–—]|to)\s*\d+)?$/i.test(t)) return '';
  if (bookTitle && t.toLowerCase() === String(bookTitle).trim().toLowerCase()) return '';
  return t;
}

export function seedOf(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Formats duration in calm plain words (e.g. "42 min", "1 h 15 min", "6 h 20 min"). */
export function formatDuration(seconds, { long = false } = {}) {
  const m = Math.round(seconds / 60);
  if (m === 0 && seconds > 0) return 'under a minute';
  if (m < 60) return long ? `${m} ${m === 1 ? 'minute' : 'minutes'}` : `${m}\u00a0min`;
  const h = Math.floor(m / 60), rest = m % 60;
  if (long) {
    const hh = `${h} ${h === 1 ? 'hour' : 'hours'}`;
    return rest ? `${hh} ${rest} min` : hh;
  }
  return `${h}\u00a0h${rest ? ` ${rest}\u00a0min` : ''}`;
}
