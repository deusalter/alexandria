/* What you wrote today, for the page in the evening (js/morning.js; why, in docs/design/morning.md, "In the evening"). Fetched only then.
   Every sitting in a manuscript begins with a version, and the history has a copy of your pages from each day: what was not in the text
   the day began with was written today. When that cannot be told, the page stands as it did in the morning. */
import { api } from './archive.js';
import { dayOf, finished, lengthOf, near, starred, yoursAt } from './morning.js';
import { key, keysOf, print, said } from './said.js';
import { store } from './store.js';

const FEW = 40; // words: with fewer it is a correction, not something to read again
const EIGHT = 16, FIVE = 13, TWO = 22; // hours since four in the morning, when a day begins
const hour = at => { const d = new Date(at); return (d.getHours() + 20) % 24 + d.getMinutes() / 60; };
/** When the evening begins: when your days at a manuscript usually end, by the last fourteen, but not before five nor after two. At eight, as long as there are too few to tell. */
function usualEnd(days) {
  const ends = days.filter(d => d.ended).slice(-14).map(d => hour(d.ended)).sort((a, b) => a - b);
  return ends.length < 5 ? EIGHT : Math.min(TWO, Math.max(FIVE, ends[Math.floor(ends.length / 2)]));
}
const begins = now => { const d = new Date(now); d.setHours(d.getHours() - 4); d.setHours(4, 0, 0, 0); return +d; };

const NONE = { here: [], all: [] };
/** The sentences of the text as it stood when the day began: { here, all }, those of the chapter, note or day itself, and with them all the rest of its manuscript. Null when it cannot be told, or when it is not evening yet. */
async function stood(from, now) {
  const day = dayOf(now), since = begins(now), later = v => Date.parse(v.at) >= since;
  if (from.ms) {
    const at = '/api/manuscripts/' + encodeURIComponent(from.ms), [versions, told] = await Promise.all([api('GET', at + '/versions'), api('GET', at + '/days')]);
    if (hour(now) < usualEnd(told.days.filter(d => d.day < day))) return null;
    if (told.days.some(d => d.day >= day && (d.elsewhere || d.came?.pasted || d.came?.suggested || d.came?.restored))) return null; // words came in whole: nobody can say which are yours
    if (told.before === 0 && told.days.length && told.days.every(d => d.day >= day)) return NONE; // begun today
    const first = versions.filter(later).at(-1); // the newest comes first
    const texts = first && (await api('GET', `${at}/versions/${encodeURIComponent(first.id)}`)).texts;
    const keys = text => said(yoursAt(text)[0]).map(s => key(s.words));
    return texts ? { here: keys(texts[String(from.n).padStart(2, '0')]?.text || ''), all: keys(Object.values(texts).map(t => t.text).join('\n\n')) } : null;
  }
  if (hour(now) < EIGHT) return null;
  const today = (store.get('notes.today', null) || []).filter(x => x.at >= since && x.id === (from.path || from.day)); // mind/folders.js
  if (today.some(x => x.how === 'came')) return null;
  if (from.date === day || today.some(x => x.how === 'begun')) return NONE; // the page of today in your Daybook, or a note begun today
  const page = from.path ? 'path=' + encodeURIComponent('memory/notes/' + from.path) : 'ref=' + encodeURIComponent(from.day);
  const copies = (await api('GET', '/api/history/page?' + page)).versions.filter(v => v.source === 'snapshot'); // the newest comes first
  const first = copies.filter(later).at(-1), before = copies.find(v => !later(v));
  const read = async v => keysOf((await api('GET', `/api/history/page/version?${page}&versionId=${encodeURIComponent(v.id)}`)).text || '');
  // Neither copy need be what the day began with: that of today may be made when you have begun to write, and the one before lacks what you
  // wrote after it. So the prints of the sentences are kept when you first write in a note that day, and the copies only say what they were.
  const kept = today.find(x => x.how === 'stood')?.prints;
  if (kept == null) { const all = first || before ? await read(first || before) : null; return all && { here: all, all }; }
  const known = new Map((await Promise.all([first, before].filter(Boolean).map(read))).concat([keysOf(from.body)]).flat().map(k => [print(k), k]));
  const all = kept.split(' ').filter(Boolean).map(p => known.get(p) ?? '\n' + p); // no sentence has a line break in it
  return !copies.length && all.some(k => k[0] === '\n') ? null : { here: all, all }; // put right, perhaps, and nothing tells
}

/** Whether one sentence is another one put right: most of its words are the same. */
function putRight(a, b) {
  const [x, y] = [a, b].map(s => s.match(/[\p{L}\p{N}]+/gu) || []), left = [...y];
  const both = x.filter(w => { const i = left.indexOf(w); if (i >= 0) left.splice(i, 1); return i >= 0; }).length;
  return x.length > 3 && both * 2 >= (x.length + y.length) * .6;
}
/** Which sentences of a text stood in it before, as true or false for each: in the same order, or put right where they stood. A long one may have stood in another place, or another chapter;
    a short one is said again and again, so that it is new where the text has one more of it. */
function stayed(now, was, all) {
  const old = now.map(() => false), most = Math.min(now.length, was.length); let a = 0, b = 0;
  while (a < most && now[a] === was[a]) old[a++] = true;
  while (b < most - a && now.at(-1 - b) === was.at(-1 - b)) old[now.length - ++b] = true;
  const n = now.length - b - a, m = was.length - b - a, wide = m + 1, small = n * m <= 4e6, long = small ? new Uint16Array((n + 1) * wide) : null;
  if (small) for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) long[i * wide + j] = now[a + i] === was[a + j] ? long[(i + 1) * wide + j + 1] + 1 : Math.max(long[(i + 1) * wide + j], long[i * wide + j + 1]);
  let put = [], gone = [];
  const settle = () => { let from = 0; for (const i of put) { const k = gone.slice(from, from + 20).findIndex(s => putRight(now[i], s)); if (k >= 0) { old[i] = true; from += k + 1; } } put = []; gone = []; };
  for (let i = 0, j = 0; i < n || j < m;) {
    if (i < n && j < m && now[a + i] === was[a + j]) { settle(); old[a + i++] = true; j++; }
    else if (i < n && (j >= m || !small || long[(i + 1) * wide + j] >= long[i * wide + j + 1])) put.push(a + i++);
    else gone.push(was[a + j++]);
  }
  settle();
  const had = new Set(all);
  return old.map((is, i) => is || (lengthOf(now[i]) >= 6 && had.has(now[i])));
}

/** What you wrote today, or null: a function that gives so many words of it, up to where you stopped and a little of what comes after, as paragraphs
    { apart, runs: [{ words, old, at }] }. old: it was there before, and you went on from it. at: the caret. apart: between it and the one above stands something older. */
export async function writtenToday(from, now = new Date()) {
  const was = await stood(from, now); if (was == null) return null;
  const yours = (text, at) => { const [words, to] = yoursAt(text, at); return [from.ms ? words : starred(words), to]; };
  const [text, at] = yours(from.body, from.at ?? from.body.length), all = said(text), old = stayed(all.map(s => key(s.words)), was.here, was.all), rows = all.map((s, i) => ({ ...s, i, old: old[i], n: lengthOf(s.words) }));
  if (rows.reduce((n, s) => n + (s.old ? 0 : s.n), 0) < FEW) return null;
  const stand = rows.filter((s, i) => !s.old || (rows[i + 1]?.par === s.par && !rows[i + 1].old)), here = stand.findIndex(s => at >= s.from && at <= s.to), last = here < 0 ? stand.length - 1 : here;
  return most => {
    // Of one sentence that is longer than there is room for, the end stands there, or what is round the caret.
    const much = stand[last].n > most ? near(stand[last].words, stand[here] ? Math.min(at - stand[last].from, stand[last].words.length) : null, most) : null;
    let a = last, b = last, n = much ? most : stand[last].n;
    const goOn = (to, room) => { while (stand[to < 0 ? a - 1 : b + 1] && n + stand[to < 0 ? a - 1 : b + 1].n <= room) n += stand[to < 0 ? --a : ++b].n; };
    goOn(1, n + most / 4); goOn(-1, most); goOn(1, most);
    while (a < last && stand[a].old && stand[a + 1].par !== stand[a].par) a++;
    const pars = [];
    for (const s of stand.slice(a, b + 1)) {
      const words = much && s === stand[last] ? much.words : s.words, before = stand[stand.indexOf(s) - 1], follows = pars.length && before.i === s.i - 1, run = follows && before.par === s.par && pars.at(-1).runs.at(-1);
      if (run && run.old === s.old) run.words += words;
      else {
        const em = (text.slice(s.start, s.from).match(/\*{1,3}/g) || []).length % 2 ? '*' : '', one = { words: (much ? '' : em) + words, old: s.old, from: s.from - (much ? 0 : em.length), at: null }; // begun inside *italics*: they are opened again
        if (run) pars.at(-1).runs.push(one); else pars.push({ apart: pars.length > 0 && !follows, runs: [one] });
      }
      const now = pars.at(-1).runs.at(-1);
      if (s === stand[here] && !finished(s.words.trimEnd())) now.at = Math.min(much ? now.words.length - words.length + much.at : at - now.from, now.words.trimEnd().length);
    }
    return pars;
  };
}
