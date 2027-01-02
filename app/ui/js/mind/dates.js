/* A day as its file names it, and as you read it. Apart from the daybook: Find and your folders need these as soon as the app opens. */
import { daysNamed } from './day-names.js';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const iso = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const dayOf = s => new Date(s.slice(0, 10) + 'T12:00:00');
/** Parses a calendar day (YYYY-MM-DD) as local noon so it never shifts across timezones; full timestamps use their own instant. */
export const localDate = s => (typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s.trim()) ? new Date(s.trim() + 'T12:00:00') : new Date(s));
export const longDate = s => {
  const d = dayOf(s);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};
/** Whether these words are the date of a day and no more, whatever way it is written: 2026-12-23, Wednesday 23 December 2026, 23.12.26,
    Mittwoch, 23. Dezember 2026; or with its hour. Of `date` too only the day counts: by hand people write the hour beside it. */
export function onlyDate(words, date) {
  const day = date.slice(0, 10), [y, m, d] = day.split('-').map(Number), month = MONTHS[m - 1]?.toLowerCase();
  if (!month || !d) return false;
  words = words.trim().replace(/^(\d{4}-\d\d-\d\d)[T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?$/i, '$1').replace(/^(\d\d?([./-])\d\d?\2)(\d\d)$/, (_, its, sign, year) => its + (year - (y % 100) ? year : y));
  const left = (words.toLowerCase().match(/\p{L}+|\d+/gu) || []).filter(w => !/^((mon|tues?|wed(nes)?|thu(rs?)?|fri|sat(ur)?|sun)(day)?|st|nd|rd|th|of)$/.test(w));
  const take = is => { const i = left.findIndex(is); return i >= 0 && !!left.splice(i, 1); };
  // its name first: the 12 of 12 December is the day
  if (take(w => +w === y) && (take(w => w.length > 2 && month.startsWith(w)) || take(w => +w === m)) && take(w => +w === d) && !left.length) return true;
  return words.includes(y) && daysNamed(words.replaceAll('/', ' ')).includes(day);
}
/** What a day is called besides its date, or nothing: a note called 2026-12-23 Wednesday has only the name of its weekday left. */
export const calledOf = m => (m?.title && !(m.date && (onlyDate(m.title, m.date) || m.title === DAYS[dayOf(m.date).getDay()])) ? m.title : '');
