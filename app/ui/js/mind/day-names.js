/* The day that the name of a daily note means. People call them 20260301, 01.03.2026, March 1st, 2026, or 2026/03/01 with a
   folder for the year and the month. The server asks this when a vault moves in, the page when a link leads to a day. */
const LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'sv', 'da', 'nb'];
const low = s => s.normalize('NFC').toLowerCase().replace(/\.$/, '');
let known = null;
/** The months by name -> 1 to 12, and the names of the days of the week. */
function names() {
  if (known) return known;
  const months = new Map(), week = new Set();
  for (const language of LANGUAGES)
    for (const length of ['long', 'short']) {
      // With the day beside it too: some languages write the month another way then.
      const month = [{ month: length }, { month: length, day: 'numeric' }].map(as => new Intl.DateTimeFormat(language, { ...as, timeZone: 'UTC' }));
      const day = new Intl.DateTimeFormat(language, { weekday: length, timeZone: 'UTC' });
      for (let m = 0; m < 12; m++)
        for (const f of month) {
          const name = low(f.formatToParts(Date.UTC(2026, m, 1)).find(p => p.type === 'month').value);
          if (!months.has(name)) months.set(name, m + 1);
        }
      for (let d = 1; d < 8; d++) week.add(low(day.format(Date.UTC(2026, 0, d))));
    }
  return (known = { months, week });
}

const two = n => String(n).padStart(2, '0');
function real(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y > 999 && t.getUTCFullYear() === +y && t.getUTCMonth() === m - 1 && t.getUTCDate() === +d ? `${y}-${two(m)}-${two(d)}` : null;
}
/** Words and numbers, without the days of the week and what stands between a day and its month. */
const partsOf = s => (s.match(/\p{L}[\p{L}\p{M}]*|\d+/gu) || []).map(low).filter(w => /\d/.test(w) || names().months.has(w) || !(names().week.has(w) || /^(st|nd|rd|th|er|of|de|del|den|the|[年月日년월일])$/.test(w)));
const monthOf = s => { const [a, b, more] = partsOf(s); return more || (s.match(/[\p{L}\p{M}]+/gu) || []).some(w => !names().months.has(low(w)) && !/^[月월]$/.test(w)) ? 0 : (names().months.get(a) || (/^\d{1,2}$/.test(a || '') && (!b || names().months.get(b) === +a) ? +a : 0)); };

/**
 * The days that a path without its ending can mean by its name: one, none, or two for 03-04-2026, where nothing says which
 * number is the month. `monthFirst`: what is known of that.
 */
export function daysNamed(path, monthFirst = null) {
  const way = path.split('/'), stem = way.pop().trim();
  if (!/\d/.test(stem)) return [];
  const some = (...days) => [...new Set(days.filter(Boolean))];
  let m = /^((?:19|20)\d\d)(\d\d)(\d\d)$/.exec(stem);
  if (m) return some(real(m[1], m[2], m[3]));
  const said = partsOf(stem);
  if (said.length === 3 && said.every(w => /^\d+$/.test(w))) {
    const [a, b, c] = said;
    if (a.length === 4 && b.length < 3 && c.length < 3) return some(real(a, b, c));
    if (c.length !== 4 || a.length > 2 || b.length > 2) return [];
    const dayFirst = real(c, b, a), other = real(c, a, b);
    if (!dayFirst || !other) return some(dayFirst, other);
    return monthFirst === null ? (/\d\.\s?\d/.test(stem) ? [dayFirst] : some(dayFirst, other)) : [monthFirst ? other : dayFirst];
  }
  if (said.length === 3) {
    const month = said.findIndex(w => names().months.has(w)), year = said.findIndex(w => /^\d{4}$/.test(w)), day = 3 - month - year;
    return month >= 0 && year >= 0 && /^\d{1,2}$/.test(said[day]) ? some(real(said[year], names().months.get(said[month]), said[day])) : [];
  }
  // A folder for the year and one for the month: 2026/03/01, 2026/03-March/1 Sunday, 2026-03/01.
  if (said.length !== 1 || !/^\d{1,2}$/.test(said[0]) || !way.length) return [];
  m = /^(\d{4})[-_. ]+(\d\d?.*)$/.exec(way.at(-1));
  if (m && monthOf(m[2])) return some(real(m[1], monthOf(m[2]), said[0]));
  return /^\d{4}$/.test(way.at(-2) || '') && monthOf(way.at(-1)) ? some(real(way.at(-2), monthOf(way.at(-1)), said[0])) : [];
}

/** The day a name begins with when more follows it, 20260301 Lamp or 1 March 2026 Lamp, or null: also where nothing says which number is the month. */
export function dayAtHead(name) {
  if (daysNamed(name).length) return null; // 12.03.2024 Tuesday is a date and nothing else
  const head = /^(?:(?:19|20)\d{6}|\d{4}([-_. ])\d\d?\1\d\d?|\d\d?([-_. ])\d\d?\2\d{4}|\d\d?(?:st|nd|rd|th|er|\.)? \p{L}[\p{L}\p{M}]*\.? \d{4}|\p{L}[\p{L}\p{M}]*\.? \d\d?(?:st|nd|rd|th)?,? \d{4})(?=[\s_,:–—-]+\S)/iu.exec(name.trim().normalize('NFC')), days = head ? daysNamed(head[0]) : [];
  return days.length === 1 ? days[0] : null;
}

const slug = s => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
/** Which of these days ({ date, source }, its file) a link to a daily note means that is not called 2026-03-01: the one that came from a note of that name, or one of that day when only one day can be meant. */
export function dayCalled(target, days) {
  const more = dayAtHead(target.split('/').at(-1)), dates = more ? [more] : daysNamed(target), either = [...dates, ...daysNamed(target, true), ...daysNamed(target, false)]; // 03.04.2026 may have been the fourth of March
  if (!dates.length) return null;
  const name = slug(target.split('/').at(-1)), of = days.filter(d => either.includes(d.date));
  if (more) return /[a-z]/.test(name) ? of.find(d => new RegExp(`^${d.date}-${name}(?:-\\d+)?(?:\\.md)?$`).test(String(d.source || '').toLowerCase())) || null : null; // only by its whole name
  return of.find(d => String(d.source || '').toLowerCase().startsWith(`${d.date}-${name}`)) || (dates.length === 1 && of.find(d => d.date === dates[0])) || null;
}

/** What a format of Obsidian's daily notes (YYYY/MM-MMMM/YYYY-MM-DD) says of the paths made with it: path -> day, or null. */
export function byFormat(format) {
  const order = [], word = '\\p{L}[\\p{L}\\p{M}.]*';
  const token = { YYYY: ['y', '(\\d{4})'], YY: ['yy', '(\\d\\d)'], MMMM: ['name', `(${word})`], MMM: ['name', `(${word})`], MM: ['m', '(\\d\\d)'], M: ['m', '(\\d\\d?)'], DD: ['d', '(\\d\\d)'], Do: ['d', '(\\d\\d?)(?:st|nd|rd|th|er|\\p{L}|[.ºª])?'], D: ['d', '(\\d\\d?)'], dddd: ['', word], ddd: ['', word], dd: ['', word] };
  let bad = false;
  const source = String(format || '').replace(/^\/+|\/+$|\.md$/g, '').replace(/\[([^\]]*)\]|Y+|M+|Do|D+|d+|([A-Za-z])|[^A-Za-z]/g, (x, plain, letter) => {
    if (token[x]) { if (token[x][0]) order.push(token[x][0]); return token[x][1]; }
    if (letter || /^[YMDd]+$/.test(x)) bad = true; // a week, an hour: not the name of a day
    return (plain ?? x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  const has = (...any) => any.some(x => order.includes(x));
  if (bad || !has('y', 'yy') || !has('m', 'name') || !has('d')) return () => null;
  const re = new RegExp(`^${source}$`, 'iu');
  return path => {
    const got = re.exec(path.normalize('NFC')), v = {};
    if (!got) return null;
    for (const [i, what] of order.entries()) {
      const said = what === 'name' ? names().months.get(low(got[i + 1])) : what === 'yy' ? 2000 + +got[i + 1] : +got[i + 1], at = what === 'name' ? 'm' : what === 'yy' ? 'y' : what;
      if (!said || (v[at] && v[at] !== said)) return null;
      v[at] = said;
    }
    return real(v.y, v.m, v.d);
  };
}
