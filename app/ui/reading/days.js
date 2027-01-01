// Day arithmetic on calendar dates. Only the length of a sitting uses elapsed time.
const pad = n => String(n).padStart(2, '0');
export const dateOf = d => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
export function shift(date, n) {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return dateOf(d);
}
const weekday = date => new Date(date + 'T12:00:00').getDay();
const monday = date => shift(date, -(weekday(date) + 6) % 7);
const defaults = { boundary: 4, minutes: 5, rest: [], forgive: false };
export function dayOf(time, boundary = 4) {
  const d = new Date(time);
  return d.getHours() < boundary ? shift(dateOf(d), -1) : dateOf(d);
}

function streak(days, today, { minutes, rest, forgive }) {
  let run = 0, longest = 0, since, week;
  for (let date = days.keys().next().value; date && date <= today; date = shift(date, 1)) {
    if (days.get(date)?.seconds >= minutes * 60) {
      run++;
      if (run > longest) { longest = run; since = date; }
    } else if (date !== today && run && !rest.includes(weekday(date))) {
      if (forgive && week !== monday(date)) week = monday(date);
      else run = 0;
    }
  }
  return { run, longest, since };
}

export function sum(rows, field) { return rows.reduce((n, row) => n + row[field], 0); }
export function pace(rows, kind = 'read') {
  // Apply the same minimum to each displayed estimate, including a single
  // book or hour. An unfinished view adds time but cannot establish pace.
  const read = rows.filter(r => r.kind === kind && r.to > r.from && r.words > 0 &&
    r.paceSeconds > 0 && r.paceWords > 0 && r.paceWords * 60 <= 1000 * r.paceSeconds);
  const seconds = sum(read, 'paceSeconds'), words = sum(read, 'paceWords');
  if (seconds < 300 || words < 1000) return null;
  const pages = read.reduce((n, r) => n + r.pages * r.paceWords / r.words, 0);
  return { wpm: Math.round(words * 60 / seconds), pph: Math.round(pages * 3600 / seconds), printed: read.every(r => r.printed) };
}

// Divide at local hours so a sitting across the morning boundary contributes to both days.
function split(row) {
  const out = [], start = Date.parse(row.start), end = Date.parse(row.end);
  for (let t = start; t < end;) {
    const d = new Date(t), next = Math.min(end, t + 3600000 - (d.getMinutes() * 60000 + d.getSeconds() * 1000 + d.getMilliseconds()));
    const part = { ...row, start: new Date(t).toISOString(), end: new Date(next).toISOString() };
    part.from = row.from + Math.round(row.words * (t - start) / (end - start));
    part.to = row.from + Math.round(row.words * (next - start) / (end - start));
    for (const key of ['seconds', 'words', 'pages', 'paceWords', 'paceSeconds']) part[key] *= (next - t) / (end - start);
    out.push(part);
    t = next;
  }
  return out;
}

export const sittingGapMs = 5 * 60 * 1000;
export const SITTING_BREAK_MS = 30 * 60 * 1000;

/**
 * Group reading stretches into whole sittings: consecutive stretches of the same book
 * less than 30 minutes apart belong to one sitting, across midnight too.
 */
export function groupSittings(sessions, gapMs = SITTING_BREAK_MS) {
  if (!Array.isArray(sessions) || !sessions.length) return [];
  const ordered = sessions
    .map(row => {
      const start = Date.parse(row?.start);
      const parsedEnd = Date.parse(row?.end);
      const durMs = Math.max(0, (Number(row?.seconds) || 0) * 1000);
      const end = Number.isFinite(parsedEnd) ? Math.max(start, parsedEnd) : start + durMs;
      return { row, start, end };
    })
    .filter(x => Number.isFinite(x.start))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const latest = new Map();
  const out = [];
  for (const { row, start, end } of ordered) {
    const key = row.book || '';
    let sitting = latest.get(key);
    if (!sitting || start - sitting.endMs >= gapMs) {
      sitting = { book: key, startMs: start, endMs: end, seconds: 0, rows: [] };
      latest.set(key, sitting);
      out.push(sitting);
    } else {
      sitting.endMs = Math.max(sitting.endMs, end);
    }
    sitting.seconds += Number(row.seconds) || 0;
    sitting.rows.push(row);
  }
  return out;
}

export function countSittings(sessions, gapMs = SITTING_BREAK_MS) {
  return groupSittings(sessions, gapMs).length;
}

// The clock changes rows at a note, a turn back or a new chapter. Follow
// each book in start order, just as when only that book's history is loaded.
// A pause can join two stretches, but adds no time to either one.
function sittings(sessions) {
  const latest = new Map();
  return sessions.map(row => {
    let visit = latest.get(row.book);
    if (!visit || Date.parse(row.start) - visit.end > sittingGapMs) {
      visit = { seconds: 0 };
      latest.set(row.book, visit);
    }
    visit.seconds += row.seconds;
    visit.end = Date.parse(row.end);
    return visit;
  });
}

export function readingDays(sessions, settings = {}, now = Date.now()) {
  const rules = { ...defaults, ...settings }, today = dayOf(now, rules.boundary), week = monday(today);
  const days = new Map(), books = new Map(), hours = new Map();
  let thisWeek = 0, thisYear = 0, evening;
  const rows = [], brief = [], visits = sittings(sessions);
  for (const [i, row] of sessions.entries()) {
    // Judge the whole sitting before splitting it at an hour or day boundary.
    // Short visits are still available to Edit, even on an otherwise empty page.
    if (visits[i].seconds < 60) { brief.push(row); continue; }
    rows.push(row);
    const book = books.get(row.book) || { id: row.book, rows: [], days: new Set() };
    books.set(row.book, book); book.rows.push(row);
    for (const part of split(row)) {
      const date = dayOf(part.start, rules.boundary), hour = new Date(part.start).getHours();
      const day = days.get(date) || { date, rows: [], seconds: 0, books: new Map() };
      days.set(date, day); day.seconds += part.seconds;
      book.days.add(date);
      day.books.set(row.book, (day.books.get(row.book) || 0) + part.seconds);
      if (!day.main || day.books.get(row.book) > day.books.get(day.main)) day.main = row.book;
      const prev = day.rows.at(-1);
      if (prev?.id === part.id) {
        for (const key of ['seconds', 'words', 'pages', 'paceWords', 'paceSeconds']) prev[key] += part[key];
        prev.end = part.end; prev.to = part.to;
      }
      else day.rows.push({ ...part });
      if (!hours.has(hour)) hours.set(hour, []);
      hours.get(hour).push(part);
      if (date > today) continue;
      if (date >= week) thisWeek += part.seconds;
      if (date.slice(0, 4) === today.slice(0, 4)) thisYear += part.seconds;
      if (!evening || day.seconds > evening.seconds) evening = day;
    }
  }
  for (const book of books.values()) book.sittings = countSittings(book.rows);
  return { sessions, now, rows, brief, days, books, hours, rules, today, thisWeek, thisYear, evening, sittingCount: countSittings(rows), ...streak(days, today, rules) };
}
