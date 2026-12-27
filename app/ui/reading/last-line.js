import { readingDays, sum } from './days.js';

function duration(seconds) {
  const minutes = Math.round(seconds / 60), hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (!minutes) return 'Under a minute';
  return [hours && hours + (hours === 1 ? ' hour' : ' hours'), rest && rest + ' min'].filter(Boolean).join(' ');
}

function span(first, last) {
  const say = (key, month, year) => new Date(key + 'T12:00').toLocaleDateString('en-GB', {
    day: 'numeric', month: month ? 'long' : undefined, year: year ? 'numeric' : undefined,
  });
  if (first === last) return say(first, true, true);
  const years = first.slice(0, 4) !== last.slice(0, 4);
  return say(first, first.slice(0, 7) !== last.slice(0, 7), years) + (years ? ' – ' : '–') + say(last, true, true);
}

// This is time spent with one book, including rereading. Reaching the end
// tells us nothing about any days before the clock began.
export function lastLine(rows, settings) {
  if (!rows.some(r => r.kind !== 'aside' && r.words > 0)) return '';
  const { days, rules } = readingDays(rows, settings);
  const dates = [...days.keys()];
  const evenings = [...days.values()].every(d => d.rows.every(r => {
    const h = new Date(r.start).getHours();
    return h >= 17 || h < rules.boundary;
  }));
  const over = dates.length > 1 ? ' over ' + dates.length + (evenings ? ' evenings' : ' days') : '';
  return duration(sum(rows, 'seconds')) + over + ' · ' + span(dates[0], dates.at(-1));
}
