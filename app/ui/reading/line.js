// Typographic calculations for The Line You Read.
// Every visual dimension (face, size, tracking, ink, hairline gap, blind rule)
// maps honestly to real reading data with nothing invented.
import { chosenFace, family } from '../js/typefaces.js';
import { dateOf, pace, shift } from './days.js';

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Twelve distinct literary book faces already bundled in fonts.css.
export const BOOK_FACES = [
  '"EB Garamond", serif',
  '"Libre Caslon Text", serif',
  '"Bodoni Moda", serif',
  '"IM Fell English", serif',
  '"Newsreader", serif',
  '"Cormorant Garamond", serif',
  '"Junicode", serif',
  '"Vollkorn", serif',
  '"STIX Two Text", serif',
  '"Alegreya", serif',
  '"Old Standard TT", serif',
  '"Spectral", serif',
];

function hash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/** Resolve a book's own face: explicit per-book choice first, else a deterministic literary book face. */
export function bookFace(workId, store) {
  const special = workId && store?.get?.('face.book.' + workId, null);
  if (special) {
    const resolved = family(special);
    if (resolved) return resolved;
  }
  const chosen = workId && store ? chosenFace(store, 'reading', workId) : '';
  if (special && chosen) return family(chosen) || BOOK_FACES[hash32(String(workId || '')) % BOOK_FACES.length];
  return BOOK_FACES[hash32(String(workId || '')) % BOOK_FACES.length];
}

/**
 * In the Year page, short sittings (under 15 minutes) shrink to an inked
 * hairline with no words so the long sittings command the page with rhythm.
 */
export const YEAR_WORD_FLOOR_SECONDS = 15 * 60;
export const isYearHairline = (row, scale) => scale === 'year' && (row?.seconds || 0) < YEAR_WORD_FLOOR_SECONDS;

/**
 * Font-size multiplier driven strictly by duration of the sitting (seconds).
 * In Year view, amplify contrast strongly so marathon evenings tower over modest sittings.
 */
export function sizeScale(seconds, scale = 'week') {
  const mins = Math.max(1, (seconds || 60) / 60);
  if (scale === 'year') {
    // 15 min -> 0.84, 25 min -> 1.12, 45 min -> 1.54, 75 min -> 1.98, 110+ min -> 2.35
    const t = Math.max(0, (mins - 12) / 95);
    const raw = 0.78 + Math.pow(t, 0.82) * 1.58;
    return Math.max(0.78, Math.min(2.35, Math.round(raw * 1000) / 1000));
  }
  // Week / Evening / Month: generous readable contrast (0.76 .. 1.38)
  const raw = 0.74 + 0.21 * Math.log2(mins / 5 + 1);
  return Math.max(0.76, Math.min(1.40, Math.round(raw * 1000) / 1000));
}

/** Width in em for a brief sitting's inked hairline tick in Year view. */
export function tickWidth(row) {
  const mins = Math.max(1, (row?.seconds || 60) / 60);
  const em = 1.0 + Math.min(2.6, mins * 0.18);
  return Math.round(em * 10) / 10;
}

/** Sitting reading speed in words per minute, or null when unmeasured / aside / away-inflated. */
export function sittingWpm(row) {
  if (!row || row.kind === 'aside') return null;
  if (row.paceSeconds >= 30 && row.paceWords >= 30) {
    const w = row.paceWords * 60 / row.paceSeconds;
    if (w >= 40 && w <= 1000) return Math.round(w);
  }
  return null;
}

/** Tracking and word-spacing: gently wider when slow, tighter when fast — always <= 0.036em for clean legibility. */
export function trackingFor(row) {
  const wpm = sittingWpm(row);
  if (!wpm) return { track: '0em', word: '0em' };
  const t = Math.max(0, Math.min(1, (wpm - 95) / 315));
  const track = 0.036 - t * 0.060; // +0.036em (slow) -> -0.024em (fast)
  const word = 0.060 - t * 0.100;  // +0.060em (slow)  -> -0.040em (fast)
  return {
    track: track.toFixed(3) + 'em',
    word: word.toFixed(3) + 'em',
  };
}

/** Hour-of-day ink band from local start time. */
export function hourBand(iso) {
  const h = new Date(iso).getHours();
  if (h >= 5 && h < 9) return 'dawn';
  if (h >= 9 && h < 14) return 'morning';
  if (h >= 14 && h < 18) return 'afternoon';
  if (h >= 18 && h < 22) return 'evening';
  return 'night';
}

/** Width in em for a private or closed book's blind rule (proportional to length read). */
export function blindWidth(row) {
  const units = row.words > 0 ? row.words / 350 : row.seconds / 180;
  const em = 2.4 + Math.min(9.5, Math.sqrt(Math.max(0.2, units)) * 2.1);
  return Math.round(em * 10) / 10;
}

/** Calendar days strictly between two YYYY-MM-DD dates (0 if consecutive). */
export function missedDaysBetween(aDate, bDate) {
  if (!aDate || !bDate || bDate <= aDate) return 0;
  const a = Date.parse(aDate + 'T12:00:00Z');
  const b = Date.parse(bDate + 'T12:00:00Z');
  const diff = Math.round((b - a) / 86400000) - 1;
  return Math.max(0, diff);
}

/** Plain-English duration ("42 minutes", "1 hour 15 minutes", "2 h 18 min"). */
export function plainDuration(seconds, short = false) {
  const m = Math.round((seconds || 0) / 60);
  if (m <= 0) return seconds > 0 ? 'under a minute' : '0 minutes';
  const h = Math.floor(m / 60), rem = m % 60;
  if (short) {
    if (!h) return m + '\u00a0min';
    return h + '\u00a0h' + (rem ? ' ' + rem + '\u00a0min' : '');
  }
  if (!h) return m === 1 ? '1 minute' : m + ' minutes';
  const hs = h === 1 ? '1 hour' : h + ' hours';
  if (!rem) return hs;
  return hs + ' ' + (rem === 1 ? '1 minute' : rem + ' minutes');
}

/** Plain-English page count ("19 pages", "1 page"). */
export function plainPages(pages) {
  const n = Math.round(pages || 0);
  if (n < 1) return '';
  return n === 1 ? '1 page' : n.toLocaleString('en-US') + ' pages';
}

/** Plain-English time remaining in a book at this pace, or '' if unmeasurable. */
export function timeLeftInBook(remainingWords, bookRows, allRows) {
  if (!Number.isFinite(remainingWords)) return '';
  if (remainingWords <= 60) return 'Finished';
  const rate = pace(bookRows || []) || pace(allRows || []);
  const wpm = rate?.wpm || sittingWpm((bookRows || []).at(-1));
  if (!wpm) return '';
  const mins = Math.ceil(remainingWords / wpm);
  if (mins < 1) return 'Less than a minute left';
  if (mins < 60) return 'About ' + (mins === 1 ? '1 minute' : mins + ' minutes') + ' left at this pace';
  const hours = Math.floor(mins / 60), rem = mins % 60;
  if (hours >= 10) return 'About ' + Math.round(mins / 60) + ' hours left at this pace';
  const hs = hours === 1 ? '1 hour' : hours + ' hours';
  const rs = rem >= 10 ? ' ' + Math.round(rem / 5) * 5 + ' min' : '';
  return 'About ' + hs + rs + ' left at this pace';
}

/** Likely true minutes for a sitting that may have counted while away. */
export function likelyMinutes(row, allRows) {
  const curMins = Math.round((row?.seconds || 0) / 60);
  if (curMins <= 1) return null;
  const overall = pace(allRows || []);
  const wpm = overall?.wpm || 220;
  if (row.words >= 60) {
    const est = Math.max(1, Math.round(row.words / wpm));
    if (est < curMins) return est;
  }
  return Math.max(1, Math.min(curMins - 1, Math.round(curMins / 2)));
}

/** Build the ordered month bands (0..11) for a year, keeping silent months between first & last active month. */
export function buildYearMonths(year, days, today) {
  const active = new Map();
  for (const d of days) {
    const m = Number(d.date.slice(5, 7)) - 1;
    if (!active.has(m)) active.set(m, []);
    active.get(m).push(d);
  }
  const indices = [...active.keys()].sort((a, b) => a - b);
  if (!indices.length) return [];
  const currentYear = today.slice(0, 4);
  const currentMonth = Number(today.slice(5, 7)) - 1;
  const first = indices[0];
  const last = year === currentYear ? Math.max(indices.at(-1), currentMonth) : indices.at(-1);
  const startMonth = (last - first >= 5) ? 0 : first;
  const endMonth = (year !== currentYear && last - startMonth >= 5) ? 11 : last;

  const bands = [];
  for (let m = startMonth; m <= endMonth; m++) {
    const monthDays = active.get(m) || [];
    const daysInMonth = new Date(Date.UTC(Number(year), m + 1, 0)).getUTCDate();
    bands.push({
      month: m,
      name: MONTH_NAMES[m],
      short: MONTH_SHORT[m],
      days: monthDays,
      silent: monthDays.length === 0,
      daysInMonth,
    });
  }
  return bands;
}

/** Build the latest 7-day window (for the default Week page), preserving missed days as hairlines. */
export function recentWeekDays(allDays) {
  if (!allDays.length) return [];
  const last = allDays.at(-1).date;
  const start = shift(last, -6);
  return allDays.filter(d => d.date >= start && d.date <= last);
}

/** Build the ordered daily sequence for evening, week, or zoomed month, including silent hairline days. */
export function buildDayLines(days) {
  if (!days.length) return [];
  const byDate = new Map(days.map(d => [d.date, d]));
  const first = days[0].date;
  const last = days.at(-1).date;
  const out = [];
  for (let d = first; d <= last; d = shift(d, 1)) {
    const hit = byDate.get(d);
    out.push(hit ? { date: d, day: hit, silent: false } : { date: d, day: null, silent: true });
  }
  return out;
}

/** Format a YYYY-MM-DD key gently. */
export function formatDate(key, { weekday = false, shortMonth = false, withYear = false } = {}) {
  return new Date(key + 'T12:00:00').toLocaleDateString('en-GB', {
    weekday: weekday ? 'long' : undefined,
    day: 'numeric',
    month: shortMonth ? 'short' : 'long',
    year: withYear ? 'numeric' : undefined,
  });
}

export function formatHour(iso) {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
}

export function sittingHref(row, snippet) {
  if (!row?.chapter) return null;
  const base = '#reader/' + encodeURIComponent(row.chapter);
  if (snippet?.block) {
    const q = new URLSearchParams({ at: snippet.block });
    if (Number.isFinite(snippet.start) && Number.isFinite(snippet.end) && snippet.end > snippet.start) {
      q.set('start', String(snippet.start));
      q.set('end', String(snippet.end));
    }
    return base + '?' + q.toString();
  }
  return base;
}

export function totalPages(rows) {
  return rows.reduce((n, r) => n + (Number.isFinite(r.pages) ? r.pages : (r.words || 0) / 250), 0);
}

export function todayDate(boundary = 4, now = Date.now()) {
  const d = new Date(now);
  if (d.getHours() < boundary) d.setDate(d.getDate() - 1);
  return dateOf(d);
}
