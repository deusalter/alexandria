/* What you wrote today, for the page in the evening (js/morning.js; why, in docs/design/morning.md, "In the evening"). Fetched only then.
   Every sitting in a manuscript begins with a version, and the history has a copy of your pages from each day: what does not stand in the
   text the day began with was written today. When that cannot be told, the page stands as it did in the morning. */
import { api } from './archive.js';
import { sentences } from '../desk/sentences.js';
import { dayOf, finished, lengthOf, yoursAt } from './morning.js';

const FEW = 40; // words: with fewer it is a correction, not something to read again
const EIGHT = 16, FIVE = 13, TWO = 22; // hours since four in the morning, when a day begins
const hour = at => { const d = new Date(at); return (d.getHours() + 20) % 24 + d.getMinutes() / 60; };
/** When the evening begins: when your days at a manuscript usually end, by the last fourteen, but not before five nor after two. At eight, as long as there are too few to tell. */
function usualEnd(days) {
  const ends = days.filter(d => d.ended).slice(-14).map(d => hour(d.ended)).sort((a, b) => a - b);
  return ends.length < 5 ? EIGHT : Math.min(TWO, Math.max(FIVE, ends[Math.floor(ends.length / 2)]));
}
const begins = now => { const d = new Date(now); d.setHours(d.getHours() - 4); d.setHours(4, 0, 0, 0); return +d; };

/** The text as it stood when the day began: '' when there was none, null when it cannot be told, or when it is not evening yet. */
async function stood(from, now) {
  const day = dayOf(now), since = begins(now), later = v => Date.parse(v.at) >= since;
  if (from.ms) {
    const at = '/api/manuscripts/' + encodeURIComponent(from.ms), [versions, told] = await Promise.all([api('GET', at + '/versions'), api('GET', at + '/days')]);
    if (hour(now) < usualEnd(told.days.filter(d => d.day < day))) return null;
    if (told.days.some(d => d.day >= day && (d.elsewhere || d.came?.pasted || d.came?.suggested || d.came?.restored))) return null; // words came in whole: nobody can say which are yours
    if (told.before === 0 && told.days.length && told.days.every(d => d.day >= day)) return ''; // begun today
    const first = versions.filter(later).at(-1); // the newest comes first
    return first ? Object.values((await api('GET', `${at}/versions/${encodeURIComponent(first.id)}`)).texts).map(t => t.text).join('\n\n') : null;
  }
  if (hour(now) < EIGHT) return null;
  if (from.date === day) return ''; // the page of today in your Daybook
  const page = from.path ? 'path=' + encodeURIComponent('memory/notes/' + from.path) : 'ref=' + encodeURIComponent(from.day);
  const copies = (await api('GET', '/api/history/page?' + page)).versions.filter(v => v.source === 'snapshot'), was = copies.filter(later).at(-1) || copies[0];
  return was ? (await api('GET', `/api/history/page/version?${page}&versionId=${encodeURIComponent(was.id)}`)).text : null;
}

/** The sentences of a text with their places in it, each with the number of its paragraph. */
const said = text => [...text.matchAll(/[^\n]+/g)].flatMap((line, par) => {
  const mark = /^\s*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?/.exec(line[0])[0].length, start = line.index + mark;
  return sentences(line[0].slice(mark)).map(([a, b]) => ({ par, start, from: start + a, to: start + b, words: line[0].slice(mark + a, mark + b) }));
}).filter(s => /[\p{L}\p{N}]/u.test(s.words));
const key = words => words.replace(/\[[\^@][^\]\n]*\]/g, '').replace(/[\s*_]+/g, ' ').trim().toLowerCase();

/** What you wrote today, or null: a function that gives so many words of it, up to where you stopped and a little of what comes after, as paragraphs
    { apart, runs: [{ words, old, at }] }. old: it was there before, and you went on from it. at: the caret. apart: between it and the one above stands something older. */
export async function writtenToday(from, now = new Date()) {
  const was = await stood(from, now); if (was == null) return null;
  const old = new Set(said(yoursAt(was)[0]).map(s => key(s.words))), [text, at] = yoursAt(from.body, from.at ?? from.body.length);
  const rows = said(text).map((s, i) => ({ ...s, i, old: old.has(key(s.words)), n: lengthOf(s.words) }));
  if (rows.reduce((n, s) => n + (s.old ? 0 : s.n), 0) < FEW) return null;
  const stand = rows.filter((s, i) => !s.old || (rows[i + 1]?.par === s.par && !rows[i + 1].old)), here = stand.findIndex(s => at >= s.from && at <= s.to), last = here < 0 ? stand.length - 1 : here;
  return most => {
    let a = last, b = last, n = stand[last].n;
    const goOn = (to, room) => { while (stand[to < 0 ? a - 1 : b + 1] && n + stand[to < 0 ? a - 1 : b + 1].n <= room) n += stand[to < 0 ? --a : ++b].n; };
    goOn(1, stand[last].n + most / 4); goOn(-1, most); goOn(1, most);
    while (a < last && stand[a].old && stand[a + 1].par !== stand[a].par) a++;
    const pars = [];
    for (const s of stand.slice(a, b + 1)) {
      const before = stand[stand.indexOf(s) - 1], follows = pars.length && before.i === s.i - 1, run = follows && before.par === s.par && pars.at(-1).runs.at(-1);
      if (run && run.old === s.old) run.words += s.words;
      else {
        const em = (text.slice(s.start, s.from).match(/\*{1,3}/g) || []).length % 2 ? '*' : '', one = { words: em + s.words, old: s.old, from: s.from - em.length, at: null }; // begun inside *italics*: they are opened again
        if (run) pars.at(-1).runs.push(one); else pars.push({ apart: pars.length > 0 && !follows, runs: [one] });
      }
      const now = pars.at(-1).runs.at(-1);
      if (s === stand[here] && !finished(s.words.trimEnd())) now.at = Math.min(at - now.from, now.words.trimEnd().length);
    }
    return pars;
  };
}
