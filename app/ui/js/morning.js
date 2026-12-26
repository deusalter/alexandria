/* What can stand on the morning page, and the page the app makes of it by itself. The page is places/morning.js;
   why it is as it is: docs/design/morning.md. Every word here is yours, a book's or an agent's, as it stands in the archive. */
import { A, api, chapterOf, date, firstChapterOf } from './archive.js';
import { sentences } from '../desk/sentences.js';
import { closed, NOTES, struck } from '../desk/withheld.js';
import { FORMULA, read } from './formula.js';
import { through } from './read.js';
import { bookName, hrefFor, parse } from './router.js';
import { store } from './store.js';
import { calledOf } from './mind/dates.js';
import { stem, toNote } from './mind/folders.js';
import { allKept } from './mind/keeping.js';
import { workOf } from './mind/things.js';

export const KINDS = ['writing', 'reading', 'found', 'marked', 'question'];

/** The day a moment belongs to, 'YYYY-MM-DD'. A day begins at four in the morning. */
export function dayOf(now = new Date()) {
  const d = new Date(now);
  d.setHours(d.getHours() - 4);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

/** The page an agent made for a day while you were away, or null: { day, agent, do }. */
export const madeFor = async day => (await api('GET', '/api/morning?day=' + day).catch(() => ({}))).page || null;

/** Whether the app opens on this page: at the first start of a day, once you have read or written something or brought your notes, unless you would rather
    go where you stopped, or it could only be yesterday's page again and no agent made another. Asked once, at the start. */
export async function opensHere(now = new Date()) {
  const day = dayOf(now), before = store.get('opened', null), again = before === day;
  if (again) return opensLate(now);
  store.set('opened', day);
  const begun = (store.get('last.reader', null) && A.works.length) || (store.get('last.studio', null) && A.manuscripts.length) || store.get('last.note', null);
  if (store.get('opens', 'morning') !== 'morning' || (!begun && !before)) return false; // the very first start is the Library's
  const [back, older] = await given(day);
  if (!begun && !older.some(n => passageIn(n.content))) return false; // or once your notes are here, before you have read or written anything
  const made = plan(now, null, back, older);
  return !!made && (!made.page.same || !!(await madeFor(day)));
}

// ---------- sentences ----------
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;
/** How long some words are, in words of a language that puts spaces between them. */
const count = s => (s.match(/\S+/g) || []).length + Math.round((s.match(UNSPACED) || []).length * .4);
const ENDED = /[.!?…。！？؟।]["”’'»」)\]*_]*$/;
export const finished = s => ENDED.test(s);

/** What a part is called, unless it is called what the whole is: a book of one chapter often says its title again, in capitals. */
const partOf = (part, ...whole) => (part && !whole.some(w => w && part.localeCompare(w, undefined, { sensitivity: 'base' }) === 0) ? part : '');

// ---------- the sentence you stopped writing at ----------
/** Your words as they are read: notes and sources taken out, *italics* marked. at is a place in raw, or null. */
export function runs(raw, at = null) {
  const out = [];
  let em = false;
  const put = text => text && out.push({ text, em });
  for (let i = 0, from = 0; ; i++) {
    if (i === at) { put(raw.slice(from, i)); out.push({ caret: true }); from = i; }
    if (i >= raw.length) { put(raw.slice(from)); return out; }
    const skip = /^\[[\^@][^\]\n]*\]/.exec(raw.slice(i));
    const star = !skip && /^\*{1,3}/.exec(raw.slice(i, i + 3));
    if (!skip && !star) continue;
    const long = (skip || star)[0].length;
    put(raw.slice(from, i));
    if (star) em = !em;
    if (at > i && at < i + long) at = i + long;
    from = i + long;
    i += long - 1;
  }
}
const lastOf = text => { const all = sentences(text); return all.length ? text.slice(...all.at(-1)).trim() : ''; };
/** The sentence a place in a text is in, and the one before it: { before, words, at }, at being the place in words, or null when the sentence was finished.
    A few words that begin a paragraph would say little alone: before them stands the end of the one above. */
export function brokenAt(text, at) {
  text = text.replace(/\r\n?/g, '\n');
  at = Math.min(Math.max(0, at), text.length);
  // The paragraph the caret is in. From an empty one, or from a rule, it is the last one with words before it.
  const says = p => /[\p{L}\p{N}]/u.test(p);
  const lineAt = i => (i > 0 ? text.lastIndexOf('\n', i - 1) + 1 : 0); // lastIndexOf takes a place before the text for its first letter
  let to = text.indexOf('\n', at), from = lineAt(at);
  if (to < 0) to = text.length;
  while (!says(text.slice(from, to)) && from > 0) { to = at = from - 1; from = lineAt(to); }
  const mark = /^\s*(#{1,6}\s+|>\s?|[-*+]\s+)?/.exec(text.slice(from, to))[0].length, para = text.slice(from + mark, to).trimEnd();
  if (!says(para)) return null;
  const here = Math.min(Math.max(0, at - from - mark), para.length), all = sentences(para);
  let i = all.findIndex(([, end]) => here < end);
  if (i < 0) i = all.length - 1;
  else if (i > 0 && !para.slice(all[i][0], here).trim()) i--; // between two sentences: the one that was finished
  const [a, b] = all[i], words = para.slice(a, b).trimEnd(), above = !i && count(words) < 8 ? text.slice(0, from).trimEnd().split('\n').at(-1).replace(PICTURE, '').trim() : '';
  return { before: i > 0 ? para.slice(...all[i - 1]).trim() : !says(above) || above.startsWith('#') ? '' : lastOf(above.replace(/^(>\s?|[-*+]\s+)/, '')), words, at: ENDED.test(words) ? null : Math.min(here - a, words.length) };
}
const CLAUSE = /[;:,—–、，；：،؛]\s*(?=\S)/g;
const wordly = new Intl.Segmenter('en', { granularity: 'word' });
const ASIDE = /\[[\^@][^\]\n]*\]/g; // a note or a source among the words: runs() leaves it out
export const lengthOf = s => count(s.replace(ASIDE, ''));
/** Where a sentence may be cut, best first: after a clause, between words, and in a script without spaces wherever a word ends. Never inside a note or a source. */
const CUTS = [CLAUSE, /\s+/g].map(by => s => [...s.matchAll(by)].map(m => [m.index, m.index + m[0].length])).concat(s => [...wordly.segment(s)].map(w => [w.index, w.index]))
  .map(cuts => s => { const asides = [...s.matchAll(ASIDE)].map(m => [m.index, m.index + m[0].length]); return cuts(s).filter(([a, b]) => !asides.some(([from, to]) => a < to && b > from)); });
/** A very long sentence begins at a clause, or else at a word, and has so many words at most, a third of them after the caret if there are as many. Nothing is put in the place of the rest.
    One that is only a little longer stays whole: that its beginning is gone would be seen before the room it takes. */
export function near(words, at, most) {
  for (const m of words.matchAll(ASIDE)) if (at > m.index && at < m.index + m[0].length) at = m.index + m[0].length;
  if (count(words.replace(ASIDE, '')) <= most * 1.3) return { words, at, whole: true };
  const to = at ?? words.length, rest = words.slice(to), over = s => count(s) > most - Math.min(count(rest), Math.round(most / 3));
  let from = 0;
  if (over(words.slice(0, to))) for (const cuts of CUTS) from ||= cuts(words).map(([, i]) => i).find(i => i < to && !over(words.slice(i, to))) || 0;
  // Begun inside *italics*: they are opened again.
  const em = (words.slice(0, from).replace(ASIDE, '').match(/\*{1,3}/g) || []).length % 2 ? '*' : '';
  return { words: em + words.slice(from, to) + clause(rest, (most - count(words.slice(from, to))) / 1.3), at: at == null ? null : at - from + em.length, whole: !from };
}
const bodyOf = c => String(c.rawText ?? (c.text || []).join('\n\n')).replace(/\r\n?/g, '\n').trimEnd();
/** Takes out of a text, or puts in place of, what `by` finds, and says where a place in it is then. */
const without = (text, at, by, put = () => '') => {
  let out = '', from = 0, to = at;
  for (const m of text.matchAll(by)) {
    const words = put(m) || '', end = m.index + m[0].length;
    if (at >= end) to -= m[0].length - words.length; else if (at > m.index) to = out.length + m.index - from + words.length;
    out += text.slice(from, m.index) + words; from = end;
  }
  return [out + text.slice(from), to];
};
/** A picture, also one whose address has brackets in it. It says nothing. */
const PICTURE = /!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g;
/** What is not read in a note as words: its front matter, code, tables, comments, pictures, and the marks of lists, boxes and links. */
const CODE = /^ {0,3}(`{3,}|~{3,})[\s\S]*?(\n {0,3}\1[^\n]*$|$(?![\s\S]))/gm;
const MARKUP = [[/\r/g], [/^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(\n|$)/g], [CODE], [FORMULA, read], [/^[ \t]*\|.*$/gm], [/%%[\s\S]*?%%|<!--[\s\S]*?-->/g], [PICTURE],
  [/\[\[(?:[^\]|\n]*\|)?([^\]\n]*)\]\]|\[([^\]\n]*)\]\([^)\n]*\)/g, m => m[1] || m[2]], [/^(?:[ \t]*>[ \t]?)+(?:\[![\w-]+\][+-]?[ \t]*)?/gm], [/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]\n]\][ \t]+)?/gm], [/`+|==|~~|[ \t]+\^[\w-]+$/gm]];
export const plainAt = (text, at = 0) => MARKUP.reduce(([t, i], [by, put]) => without(t, i, by, put), [text, at]);
let noted = null; // the note or the day you last wrote in, as it is now: { path or day, at, content }
/** Reads it, once what you wrote there a moment ago is in its file. */
async function lastNote() {
  const late = new Promise(done => { setTimeout(done, 2500); });
  await Promise.race([allKept(), late]);
  const last = store.get('last.note', null), got = last && await Promise.race([api('GET', last.day ? '/api/memory/' + encodeURIComponent(last.day) : '/api/notes/file?path=' + encodeURIComponent(last.path)).catch(() => null), late]);
  const content = last?.day ? got?.body : got?.note?.content;
  noted = typeof content === 'string' ? { ...last, content } : null;
}
function inNote() {
  const [plain, at] = noted ? plainAt(noted.content, noted.at) : [], found = noted && brokenAt(starred(plain), at), day = noted?.day && (A.get(noted.day) || { id: noted.day, date: noted.date }); if (!found) return null; // the first words of a day are here before the archive has heard of it
  if (day) return { kind: 'writing', href: '#human-memory/' + day.id, name: date(day.date), part: calledOf(day) && partOf(day.title, ''), keys: ['last.note'], from: { day: day.id, date: day.date, body: noted.content, at: noted.at }, mark: `${day.id} ${hash(found.words)}`, ...found };
  const above = noted.content.slice(0, noted.at).replace(CODE, ''), head = (above.match(/^#{1,6}[ \t]+\S.*$/gm) || []).at(-1)?.replace(/^#+[ \t]+|[ \t]+#*[ \t]*$/g, '') || '', name = stem(noted.path);
  return { kind: 'writing', href: toNote(noted.path) + (head ? '?at=' + encodeURIComponent(head) : ''), name, part: partOf(plainAt(head)[0], name, found.words), keys: ['last.note'], from: { path: noted.path, body: noted.content, at: noted.at }, mark: `${noted.path} ${hash(found.words)}`, ...found };
}
/** What you wrote last: in a note or a day, if you have not written in a manuscript since, or in a manuscript. */
const writing = () => inNote() || inDraft();
function inDraft() {
  const [id, nn] = String(store.get('last.studio', '') || '').split('/'), drafts = A.manuscripts.filter(m => (m.chapters || []).some(c => bodyOf(c)));
  const ms = drafts.find(m => m.id === id) || drafts.sort((a, b) => (edited(a) < edited(b) ? 1 : -1))[0];
  if (!ms) return null;
  const kept = store.get('place.' + ms.id, null), named = kept && kept.kind !== 'part' ? ms.chapters.findIndex(c => c.n === kept.n && c.title?.trim() && !bodyOf(c)) : -1, isIt = n => c => c.n === n && bodyOf(c);
  if (named >= 0) { // a chapter you gave its name and nothing else yet
    const c = ms.chapters[named], above = bodyOf(ms.chapters.slice(0, named).findLast(bodyOf) || {});
    return stopped(ms, c, { before: brokenAt(above, above.length)?.words || '', words: c.title, at: c.title.length });
  }
  const c = (kept && kept.kind !== 'part' && ms.chapters.find(isIt(kept.n))) || ms.chapters.find(isIt(Number(nn))) || ms.chapters.findLast(x => bodyOf(x)) || firstChapterOf(ms);
  const body = bodyOf(c);
  // The Studio counts from the head of the chapter: its mark, its name and the line they stand on (ui/studio/text.js).
  let at = kept && kept.kind !== 'part' && kept.n === c.n ? kept.at - String(c.n).length - 4 - (c.title || '').length : body.length;
  if (at <= 0) at = body.length; // opened, and nothing written: where the words end
  const found = brokenAt(body, at) || brokenAt(body, body.length); // above the first words: where they end
  return found && stopped(ms, c, { from: { ms: ms.id, n: c.n, body, at }, ...found });
}
const stopped = (ms, c, found) => ({ kind: 'writing', href: `#studio/${c.id}`, name: ms.title, part: c.title === found.words ? '' : partOf(c.title, ms.title), keys: ['last.studio', 'place.' + ms.id], mark: `${c.id} ${hash(found.words)}`, ...found });
const edited = m => (m.chapters || []).reduce((d, c) => (c.lastEdited > d ? c.lastEdited : d), '');

// ---------- what you wrote some time ago ----------
/** Some older notes and days of yours, for a day on which no mark comes back (server/older-note.mjs). Of a page that stands already, the one on it. */
async function comingNotes(day, back) {
  const page = store.get('morning', null)?.page, id = page?.day === day ? page.note : null;
  if (page?.day === day ? !id : back?.length) return [];
  const late = new Promise(done => { setTimeout(done, 2500); });
  const ask = async one => (await Promise.race([api('GET', '/api/morning/note?day=' + day + one).catch(() => null), late]))?.notes || [], got = await ask(id ? '&id=' + encodeURIComponent(id) : '');
  return id && !got.some(n => passageIn(n.content)) ? ask('') : got; // it is gone since, or there is nothing left in it to read: then another
}
/** Lines that are not words of yours to read: what you quoted, a task or a footnote with the lines that belong to it, a heading, a table, nothing but links, tags, a rule. */
const OFF = /^[ \t]*(?:(?:(?:[-*+]|\d{1,9}[.)])[ \t]+\[[^\]\n]\]|\[\^[^\]\n]+\]:).*(?:\n[ \t]+\S.*)*|(?:>|#{1,6}[ \t]|\|).*|(?:[-*+][ \t]+|\d{1,9}[.)][ \t]+)?(?:(?:!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)|<?https?:\S+(?=\s|$))[ \t·•|,;:–—-]*)+|(?:#[^\s#]+[ \t]*)+|(?:[-*_=][ \t]*){3,})$/gm;
const OVER = /(?:^(?![ \t]*(?:[-*+>|]|\d{1,9}[.)])[ \t])[ \t]*\S.*\n)+[ \t]*(?:=+|-{3,})[ \t]*$/gm; // a heading with a line drawn under it
const SEE = /(?<=[.!?…。！？"”)][ \t]*)(?:see(?: also)?|cf\.?):?[ \t]+(?:\[\[[^\]\n]*\]\](?:,|[ \t]|and)*)+\.?[ \t]*$/gim; // "See [[another note]]." after the last sentence only points somewhere
const BUSY = /https?:|www\.|::|\{\{|<%|\$\$|<\/?[a-z]/i; // an address, a field, a formula
/** _Italics_ of a note as *italics*, every letter in its place. */
export const starred = s => s.replace(/(?<![\p{L}\p{N}_*\\])(_{1,3})(?=\S)([^_\n]+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu, (_, m, words) => '*'.repeat(m.length) + words + '*'.repeat(m.length));
/** Your own words in a text of yours, without marks, quotations, tasks and headings, and where a place in it is then. */
export const yoursAt = (text, at = 0) => plainAt(...without(text, at, OFF));
/** A passage of a note, as it stands there without its marks: the first that has some length and ends as a sentence does, or else a shorter one, or a line that has no full stop. '' if there is none. */
export function passageIn(text) {
  const front = MARKUP[1][0], ended = [], other = [];
  const plain = starred(plainAt(text.replace(/\r\n?/g, '\n').replace(front, '').replace(OVER, '').replace(OFF, '').replace(SEE, '').replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/gm, '\n'))[0]);
  for (const part of plain.split(/\n[ \t]*\n/)) {
    let words = '', wide = false; // lines broken by hand at a width are one paragraph; short ones are verse
    for (const line of part.split('\n').map(l => l.trim().replace(/(?:\s+#[^\s#]+)+$/, '')).filter(Boolean)) {
      words += (words && (wide ? ' ' : '\n')) + line; wide = line.length > 56;
      if (ENDED.test(line)) { ended.push(words); words = ''; }
    }
    if (words) other.push(words);
  }
  const long = (all, n) => all.find(s => !BUSY.test(s) && count(s.replace(ASIDE, '')) >= n);
  return long(ended, 14) || long(ended, 8) || long(other.filter(s => !/[:,;–—-]$/.test(s)), 12) || '';
}
/** The first of some notes that has such a passage. not: what stands on the page already, as a question or as what you wrote last. */
function earlier(notes, not) {
  for (const { id, date: d, title, content } of notes) {
    const words = !not.includes(id) && passageIn(content), path = id.startsWith('note:') && id.slice(5); if (!words) continue;
    if (!path) return { kind: 'note', id, words, href: '#human-memory/' + id, name: date(d), part: calledOf({ title, date: d }) };
    return { kind: 'note', id, words, href: toNote(path), name: title === d ? date(d) : title, part: d && !title.includes(d) ? date(d) : '' };
  }
  return null;
}

// ---------- the page you stopped reading at ----------
/** The sentences of a book: a line of verse is not the end of one. */
const said = text => sentences(text).reduce((all, s) => { const last = all.at(-1); if (last && !ENDED.test(text.slice(...last).trimEnd())) last[1] = s[1]; else all.push(s); return all; }, []);
/** Where words that are too long may end all the same, if that leaves enough of them: with a line of verse, or at a semicolon. 0: nowhere. */
const pause = (s, most) => [...s.matchAll(/\n|[;；؛]\s*(?=\S)/g)].map(m => m.index + (m[0] !== '\n')).findLast(i => count(s.slice(0, i)) <= most * 1.3 && count(s.slice(0, i)) > most / 3) || 0;
/** What stands in a chapter and is not its words: a picture's caption is not read on from. */
const APART = /^(h|image|table|break|pdf-page|chapter-marker)$/;
/** From a place in a chapter: { before, next }. next is what comes from there on, as paragraphs, some fifty words long, to the end of a sentence;
    before is what you have read of the same sentence, or else the sentence before it. Both begin where a sentence does, or, when that is too far
    back, with a line of verse or after a semicolon. A sentence there is no room for is passed over, and the next one stands there. */
export function readOn(blocks, blockId, at, { least = 24, most = 58 } = {}) {
  const say = b => (b && !APART.test(b.kind) && b.text) || '', LONG = most * 1.5;
  let i = Math.max(0, blocks.findIndex(b => b.id === blockId));
  if (!say(blocks[i])) at = 0;
  while (i < blocks.length && !say(blocks[i])) i++;
  if (i >= blocks.length) { const over = blocks.findLast(say); return over ? readOn(blocks, over.id, over.text.length, { least, most }) : null; } // nothing but a picture to come: the last words above it
  if (blocks[i].id !== blockId) at = 0;
  const here = say(blocks[i]), all = said(here), word = wordly.segment(here).containing(at);
  at = word ? word.index : here.length; // the Reader's place may be inside a word
  let k = all.findIndex(([, end]) => at < end), from = k < 0 ? here.length : at;
  // A sentence that is as good as read: from the next one on. With nothing after it, it stands whole.
  if (k >= 0 && from > all[k][0] && count(here.slice(from, all[k][1])) < 4) from = all[k++][1];
  if (from >= here.length) { const under = blocks.slice(i + 1).find(say); if (under) return readOn(blocks, under.id, 0, { least, most }); k = all.length - 1; from = all[k][0]; }
  const [start, stop] = all[k], next = [], i0 = i;
  let before = k > 0 ? here.slice(...all[k - 1]) : '', had = 0, n = 0, whole = false;
  if (from > start) { // inside a sentence
    const rest = here.slice(from, stop), room = LONG - count(count(rest) > LONG ? rest.slice(0, pause(rest, most) || rest.length) : rest);
    before = since(here.slice(start, from), room);
    if (before) had = count(before); else if (!/(?:\n|[;；؛]\s*)$/.test(here.slice(start, from))) from = stop; // a line of verse, or what comes after a semicolon, may begin it
  }
  for (; i < blocks.length && !whole; i++, from = 0) {
    const text = say(blocks[i]);
    if (!text) continue;
    if (!n && i > i0) before = '';
    let end = from;
    for (const [, to] of said(text).filter(([, to]) => to > from)) {
      const s = text.slice(end, to), more = count(s);
      if (!n && more > LONG) {
        const cut = pause(s, most);
        if (cut) { end += cut; n = count(s.slice(0, cut)); whole = true; break; }
        before = ''; from = end = to;
        continue;
      }
      if (n && had + n + more > (had ? most * 1.3 : most)) { whole = true; break; }
      n += more; end = to;
      if (n >= least) { whole = true; break; }
    }
    if (n && end > from) next.push(text.slice(from, end).trimEnd());
  }
  if (!next.length) return { before: '', next: [clause(here.slice(start).trimEnd(), most)] }; // nothing in the rest of the chapter is short enough
  return { before: had ? before : since(before, most * 1.3 - n), next };
}
/** The end of what comes before a place, for so many words at most: all of it, or from a line of verse or a semicolon on, or nothing. */
const since = (s, room) => { const at = [0, ...[...s.matchAll(/\n|[;；؛]\s*(?=\S)/g)].map(m => m.index + m[0].length)].find(i => count(s.slice(i)) <= room); return at === undefined ? '' : s.slice(at); };
/** The first of what an agent thought, in whole sentences: so many words, and one sentence at least. */
export const firstOf = (s, most) => { const ends = said(s).map(([, b]) => s.slice(0, b).trimEnd()); return ends.findLast(x => count(x) <= most) || ends[0] || s; };
const LEADS = new Set('a about above after against among an and as at because before behind beneath beside between beyond but by for from her his if in into its my nor of off on or our over since than that the their through to toward towards under unless until upon when where which while who whom whose with within without your'.split(' '));
/** Words that end nowhere do not break off just after one that leads on, nor one or two words later: "no reference", and not "no reference to former". At least so many are left. */
function brokenOff(s, least) {
  const words = [...s.matchAll(/\S+/g)], leads = i => LEADS.has(words[i][0].toLowerCase().replace(/[^\p{L}]/gu, ''));
  let n = words.length;
  for (let i = Math.max(least, n - 3); i < n; i++) if (leads(i)) n = i;
  while (n > least && leads(n - 1)) n--;
  return n < words.length ? s.slice(0, words[n].index).trimEnd() : s;
}
/** Too long a passage ends with a sentence, if that leaves more than half of what there is room for; or else with a line or at a semicolon, at a clause, or at a word. Nothing is put in the place of the rest. */
export function clause(s, most) {
  if (s.length > most * 60) s = s.slice(0, most * 60); // so much is never shown, and looking through it takes long
  if (count(s) <= most * 1.3) return s;
  const whole = said(s).map(([, b]) => s.slice(0, b).trimEnd()).findLast(x => count(x) <= most * 1.3);
  if (whole && count(whole) > most / 2) return whole;
  const [clauses, words, letters] = CUTS, last = (cuts, room, more) => cuts(s).map(([i]) => i + more).findLast(i => i && count(s.slice(0, i)) <= room);
  return s.slice(0, pause(s, most) || last(clauses, most * 1.3, 1) || brokenOff(s.slice(0, last(words, most, 0) || 0), Math.ceil(most / 2)).length || last(letters, most, 0) || s.length);
}
/** A book, open at a chapter: its words come when they are asked for (load). */
function open(kind, w, id, at = {}) {
  const t = { kind, work: w, name: bookName(w.id), part: '', said: () => ({ before: '', next: [] }) };
  t.load = async () => {
    const text = id && (await A.loadText(id).catch(() => null)), blocks = (text && text.blocks) || [], title = (text && text.title) || '';
    t.part = partOf(title, w.title, w.short);
    if (pictures(w)) { const b = blocks.find(b => b.kind === 'pdf-page' && b.page === at.leaf); t.pictures = true; t.part = at.leaf ? 'Page ' + ((b && b.pageLabel) || at.leaf) : ''; }
    else if (at.quote) t.said = how => ({ before: '', next: [clause(at.quote, how.most || 58)] });
    else if (blocks.length) t.said = how => readOn(blocks, at.block || blocks[0].id, at.at || 0, how) || { before: '', next: [] };
  };
  return t;
}
/** Whether a book is only the pictures of its pages. What stands in it as text is the app's own (server/import/pdf.mjs). */
const pictures = w => !!w.scanned && !w.machineReading;
/** Where a book begins to be read: after its title page and its list of contents. */
const opening = w => ((w.toc || []).find(t => t.chars > 2000) || {}).textId || (w.anchorTexts || [])[0];
/** Your books. The guide is one of them once you have marked something in it. */
const books = () => { const marked = new Set(A.annotations.map(a => a.workId)); return A.works.filter(w => !w.guide || marked.has(w.id)); };
/** The book you were last in, or the last that came. One you have read to its end gives way to the next one you are in, or have not begun. */
function inHand() {
  const last = store.get('last.reader', null), was = last && workOf(last), been = w => store.when('place.' + w.id);
  // One that is gone: then the book you were in before it.
  const pick = all => { const begun = (was && String(was.id).startsWith('w-') && all.includes(A.get(was.id)) && A.get(was.id)) || all.filter(been).sort((a, b) => been(b) - been(a))[0]; return { last, begun: !!begun, w: begun || all.sort((a, b) => (String(a.acquired) < String(b.acquired) ? 1 : -1))[0] }; };
  const all = [...new Set([...books(), ...A.works.filter(w => was && w.id === was.id)])], on = pick(all.filter(w => !through(w)));
  return on.w ? on : pick(all);
}
/** The paragraph of a book you stopped in. */
const placeIn = () => { const { w } = inHand(); return w ? store.get('place.' + w.id, null)?.block || null : null; };
function reading() {
  const { last, begun, w } = inHand();
  if (!w) return null;
  const kept = store.get('place.' + w.id, null) || {}, id = kept.textId || (begun && String(last).startsWith('t-') && workOf(last) === w ? last : opening(w)), leaf = pictures(w) && begun && store.get('leaf.' + w.id, 1);
  // By its chapter the Reader opens where you stopped only in the book you read last (ui/reader/index.js): one you come back to is opened by its own name.
  return Object.assign(open('reading', w, id, { ...kept, leaf }), { href: '#reader/' + (begun && id && (id === last || !kept.textId) ? id : w.id), keys: ['last.reader', 'place.' + w.id], mark: [id, kept.block, kept.at, leaf || ''].join(' ').trim() });
}
/** Where Enter goes from the page: the address you were at last, or, when that is in a book you have read to its end, the book you go on with.
    shown: where the page itself goes on. A book you have not begun is opened only when it stands there. */
export function goOn(left, shown = null) {
  const at = left ? parse(left) : null, was = at?.surface === 'reader' && workOf(at.arg || store.get('last.reader', null) || '');
  if (!was || !A.get(was.id) || !through(was)) return left;
  const { begun, w } = inHand();
  return shown || (begun && w !== was && reading().href) || left;
}
/** For a day with nothing new, and no mark that comes back: the opening of another book of yours. Each comes once in sixty days. */
function shelf(id, day, shown) {
  const now = inHand().w, free = id ? A.works.filter(w => w.id === id) : books().filter(w => w !== now && !through(w) && !pictures(w) && opening(w) && !shown.has(w.id)), w = free[hash(day) % free.length];
  return w ? Object.assign(open('shelf', w, opening(w)), { id: w.id, href: hrefFor(w.id) }) : null;
}

// ---------- what you marked ----------
/** The passages you marked that come back today, with why (server/scholar/returns.mjs). They are asked for once a day and hold for it. */
async function comingBack(day) {
  if (store.get('morning', null)?.page?.day === day) return null;
  const late = new Promise(done => { setTimeout(done, 2500, { items: [] }); }), got = await Promise.race([api('GET', '/api/scholar/returns?for=today&limit=3').catch(() => ({ items: [] })), late]);
  return got.items.map(m => ({ id: m.annotationId, work: m.work.id, why: m.reason.kind, said: m.reason.label }));
}
/** The end of some words, from a sentence, a clause or a word on. */
const tail = (s, most, few = 1) => { if (count(s) <= most) return s; for (const cuts of [x => sentences(x), ...CUTS.map(by => x => by(x).map(([, i]) => [i]))]) { const at = cuts(s).map(([i]) => i).find(i => i && i < s.length && count(s.slice(i)) <= most && count(s.slice(i)) >= few); if (at) return s.slice(at); } return s; };
/** The beginning of some words, to the end of a sentence if one ends soon enough. */
export const head = (s, most) => { if (count(s) <= most) return s; const ends = sentences(s).map(([, i]) => i), at = ends.findLast(i => count(s.slice(0, i)) <= most) || ends.slice(0, 1).find(i => count(s.slice(0, i)) <= most * 1.6); return at ? s.slice(0, at).trimEnd() : clause(s, most); };
/** A passage you marked, where it stands in its book: { before, words, after }, with your note. m: { id, work, said, … }, as it is kept for the day. */
function marked(m) {
  const a = !m.gone && A.annotations.find(x => x.id === m.id && x.workId === m.work), w = a && a.quote && A.get(m.work);
  if (!w) return null;
  const t = { kind: 'marked', id: m.id, work: w, a, kept: m, name: bookName(w.id), part: '', note: a.note || '', href: `#reader/${a.textId}?at=${a.id}`, said: ({ most = 60 } = {}) => ({ before: '', words: clause(a.quote, most), after: '' }) };
  t.load = async () => {
    const text = await A.loadText(a.textId).catch(() => null), b = text && (text.blocks || []).find(x => x.id === a.target), all = (b && b.text) || '';
    if (text && text.title !== w.title && text.title !== w.short) t.part = text.title || '';
    if (all.slice(a.start, a.end) !== a.quote) return; // it runs over several paragraphs, or the book has changed: only your mark itself
    t.said = ({ most = 60, round = 22 } = {}) => {
      const words = clause(a.quote, most);
      return { before: tail(all.slice(0, a.start), round), words, after: words === a.quote ? head(all.slice(a.end), round) : '' };
    };
  };
  return t;
}

// ---------- what was found, and a question ----------
/** Whether two passages are the same one, seen twice: they have six words in a row in common, or all the words of a shorter one, unless it is only a phrase.
    In a script without spaces twelve letters, or all of eight. */
function same(a, b) {
  const [x, y] = [a, b].map(s => s.replace(ASIDE, '').toLowerCase().replace(UNSPACED, ' $& ').match(/[\p{L}\p{N}]+/gu) || []), [most, few] = [a, b].every(s => s.search(UNSPACED) >= 0) ? [12, 8] : [6, 4];
  const n = Math.min(most, x.length, y.length), rows = w => w.slice(0, w.length - n + 1).map((_, i) => w.slice(i, i + n).join(' ')), all = new Set(rows(x));
  return n < few ? n > 0 && x.join(' ') === y.join(' ') : rows(y).some(s => all.has(s));
}
/** The passages of a book, or of yours, that a thing shows, and the soft words round them. */
function shows(t, big) {
  if (/^(reading|shelf)$/.test(t.kind)) { const on = t.said(big ? { most: 58 } : { least: 14, most: 32 }); return [[on.next.join(' ')], [on.before]]; }
  if (t.kind === 'marked') { const on = big ? t.said() : {}; return [[t.a.quote], [on.before, on.after]]; }
  if (t.kind === 'writing') return big && t.leaf ? [t.leaf(270).map(p => p.runs.map(r => r.words).join('')), []] : [[t.words], [t.before]];
  return [t.kind === 'found' ? t.ends.map(e => e.words) : t.kind === 'note' ? [t.words] : [], []];
}
const KEPT = ['reading', 'marked', 'note', 'shelf', 'found'], place = t => /^(writing|reading)$/.test(t.kind);
/** No passage stands on the page twice. What you wrote last stays, then what leads, then the book you are in, then a mark, and what was found gives way: it is still
    where it was, and comes another day. A sentence that is only among the soft words round a passage is left out there. */
function once(things, by) {
  const had = [], out = new Set(), STAY = by ? ['found', ...KEPT] : KEPT; // on a page an agent made, what leads and what it chose stays
  const rank = t => (t.kind === 'writing' && !by ? -2 : t === things[0] ? -1 : t.kind === 'writing' ? 1.5 : STAY.indexOf(t.kind) + 1), twice = (a, b) => a.some(s => s && b.some(x => x && same(s, x)));
  for (const t of [...things].sort((a, b) => rank(a) - rank(b))) {
    const [mine, soft] = shows(t, t === things[0]);
    if (had.some(x => !(place(t) && place(x.t)) && twice(mine, x.mine))) out.add(t); else had.push({ t, mine, soft }); // both places you stopped at stay, though you had written down what you read
  }
  for (const [i, { t, soft }] of had.entries()) { const others = had.flatMap((x, k) => (k === i ? [] : k < i ? [...x.mine, ...x.soft] : x.mine)); if (twice(soft, others)) bare(t, s => twice([s], others)); }
  return things.filter(t => !out.has(t));
}
/** Of the soft words round a passage only those stay that join it without a sentence that stands elsewhere. */
function bare(t, elsewhere) {
  const parts = (s = '') => sentences(s).map(at => s.slice(...at)), before = s => parts(s).reduce((had, x) => (elsewhere(x) ? '' : had + x), ''), after = s => { const all = parts(s), k = all.findIndex(elsewhere); return (k < 0 ? all : all.slice(0, k)).join('').trimEnd(); };
  if (t.kind === 'writing') t.before = before(t.before);
  else { const { said } = t; t.said = how => { const on = said(how); return { ...on, before: before(on.before), after: after(on.after) }; }; }
}
/** What gave way was not seen: it does not count as shown. */
function unseen(gone) {
  const kept = store.get('morning', null), pages = [kept?.page, kept?.page?.theirs].filter(Boolean); let some = false;
  for (const t of gone) for (const p of pages) if (t.id && p[t.kind] === t.id) { delete p[t.kind]; some = true; }
  if (some) store.set('morning', kept);
}
export const foundAs = d => {
  const nodes = (d.nodes || []).filter(n => n.quote).slice(0, 2);
  return nodes.length < 2 ? null : { kind: 'found', id: d.id, href: '#discovery/' + d.id, agent: d.agent, thought: d.thesis || d.title,
    ends: nodes.map(n => { const ref = String(n.ref), t = /^w-/.test(ref) ? null : A.get(ref.split(':')[0]), own = workOf(ref), name = own.short || own.title || (t && t.title) || (ref.startsWith('note:') ? n.title || ref.replace(/^note:(.*\/)?|\.\w+$/g, '') : ''); return { words: n.quote, name, part: partOf(t && t.title, name), yours: !/^[taw]-/.test(ref) }; }) };
};
function found(id, shown, here = null, wrote = '') {
  // One that has the same words at both sides, or is about the paragraph you stopped in or the sentence you stopped writing at, stands there on another day.
  const twice = d => { const [a, b] = (d.nodes || []).filter(n => n.quote); return !b || same(a.quote, b.quote) || [a, b].some(n => n.ref === here || same(n.quote, wrote)); };
  const all = (A.discoveries || []).filter(d => d.id === id || (d.status === 'new' && !shown.has(d.id) && !twice(d)));
  const d = all.find(x => x.id === id) || all.sort((a, b) => (`${a.date} ${a.id}` < `${b.date} ${b.id}` ? 1 : -1))[0];
  return d && d.status !== 'dismissed' ? foundAs(d) : null;
}
/** The last question in something you wrote, or ''. */
export function askedIn(text) {
  const all = sentences(String(text || '')).map(s => text.slice(...s).trim().replace(/^#{1,6}[ \t]+/, '')).filter(s => /[?？؟]["”’')*_]*$/.test(s) && count(s) > 3 && count(s) < 41);
  return all.at(-1) || '';
}
/** What you have asked, in your days and beside your marks. The day you last wrote in is taken as it is now: the archive may not have heard of it yet. */
function asking() {
  const last = noted?.day ? [{ id: noted.day, date: noted.date, text: noted.content }] : [];
  const mine = [...last, ...A.memories.filter(m => m.voice !== 'correspondent' && m.kind !== 'letter' && m.id !== noted?.day).map(m => ({ id: m.id, date: m.date, text: [].concat(m.text || []).join('\n') })), ...A.annotations.map(a => ({ id: a.id, date: a.date || a.created, text: a.note || '', name: bookName(a.workId) }))];
  return mine.map(m => ({ ...m, words: askedIn(plainAt(m.text)[0]) })).filter(m => m.words);
}
/** said: what already stands on the page as what you wrote last is not asked a second time. */
function question(id, shown, said = '') {
  const asked = asking().filter(m => !said.includes(m.words) && (m.id === id || !shown.has(m.id)));
  const q = asked.find(m => m.id === id) || asked.sort((a, b) => (String(a.date) < String(b.date) ? 1 : -1))[0];
  return q ? { kind: 'question', id: q.id, href: hrefFor(q.id) || '#human-memory/' + q.id, words: q.words, name: q.name || date(q.date), part: q.name ? date(q.date) : '' } : null;
}

/** Where the words stand that an agent's question is about: { words, name, part, yours }, or null when they are no longer there as they were. */
async function standsAt({ about: ref, words }) {
  const x = A.get(ref) || {}, w = workOf(ref), type = A.typeOf(ref), id = chapterOf(ref), body = s => String(s || '').replace(/\r\n?/g, '\n');
  if (type === 'chapter') return closed(struck(bodyOf(x), NOTES)).includes(words) ? { words, name: w.title, part: partOf(x.title, w.title), yours: true } : null;
  if (type === 'memory') return body([].concat(x.text || []).join('\n')).includes(words) ? { words, name: date(x.date), part: '', yours: true } : null;
  if (type === 'annotation') return body(x.note).includes(words) ? { words, name: bookName(x.workId), part: date(x.date || x.created), yours: true } : null;
  if (!id) return null;
  const text = await A.loadText(id).catch(() => null), b = text && (text.blocks || []).find(b => b.id === ref);
  return b && String(b.text || '').includes(words) ? { words, name: bookName(w.id), part: partOf(text.title, w.title, w.short), yours: false } : null;
}
/** The page an agent composed, its question with the words it is about beside it. Where they are not in your archive as they were, it stands without the question. */
async function withWords(by) {
  const q = by && by.question;
  if (!q) return by;
  const beside = q.words && (await standsAt(q));
  if (beside) return { ...by, question: { ...q, beside: { ...beside, words: beside.words.replace(/\n\s*\n/g, '\n') } } }; // two paragraphs stand on two lines
  const [lead, ...order] = [by.lead, ...(by.order || KINDS)].filter(k => k !== 'question');
  return lead ? { ...by, question: null, lead, order } : null;
}

// ---------- the page ----------
const hash = s => { let n = 7; for (const c of s) n = (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0; return n >>> 3; };
const led = p => p.theirs || p; // what stood there: an agent's page, or the app's
const other = side => (side === 'l' ? 'r' : 'l');
/** What leads on a day, the side it takes and the order of the rest. have: the kinds there are; past: earlier pages,
    the last one at the end; last: where you were last, 'writing' or 'reading'. Yesterday's lead waits if anything else is there. */
export function compose({ day, have, past = [], last = null }) {
  const turn = hash(day), ago = k => { const i = past.findLastIndex(p => led(p).lead === k); return i < 0 ? 5 : Math.min(4, past.length - i); };
  const free = have.length > 1 && past.length ? have.filter(k => k !== led(past.at(-1)).lead) : have;
  const nth = k => KINDS.indexOf(k) + 1 || 9; // an older note after the others
  const lead = [...free].sort((a, b) => ago(b) + (b === last ? 1.5 : 0) - ago(a) - (a === last ? 1.5 : 0) || nth(a) - nth(b))[0];
  const was = past.map(led).findLast(p => p.lead === lead), rest = KINDS.filter(k => k !== lead), by = turn % rest.length;
  return { day, lead, side: was ? other(was.side) : turn % 2 ? 'r' : 'l', order: [...rest.slice(by), ...rest.slice(0, by)] };
}
const MORNINGS = 3;
/** Whether a place you stopped at has stood on so many pages just as it is now. Then it rests: it is not brought up again until you have been
    there. Pages that did not open, because they were yesterday's again, do not count. */
function left(t, past) {
  let n = 0;
  for (let i = past.length - 1; i >= 0 && (past[i].stood || {})[t.kind] === t.mark; i--) if (!past[i].same || past[i].theirs) n++;
  return n >= MORNINGS;
}
/** Where you were in what rests, for the server: a page made ahead leaves it out too, unless you have been there since (server/morning.mjs). */
const placeOf = t => JSON.stringify(t.keys.map(k => store.get(k, null)));
/** How today's page stands: { page, things }, or null when there is nothing for one. What was chosen in the morning holds for the day.
    page.same: there is nothing on it that was not on the last one. page.rests: where you stopped, and what the next page lets be. */
function plan(now, by = null, back = null, older = []) {
  const day = dayOf(now), kept = store.get('morning', null) || {}, past = (kept.past || []).slice(-60);
  let page = kept.page || null;
  if (page && page.day !== day) { past.push(page); page = null; }
  const shown = new Set(past.flatMap(p => [p.found, p.question, p.asked, p.shelf, p.note, p.theirs?.found]).filter(Boolean)), stood = (past.at(-1) || {}).stood || {};
  const places = [writing(), reading()].filter(Boolean), resting = places.filter(t => left(t, past));
  const wrote = places.filter(t => t.kind === 'writing' && !resting.includes(t)).map(t => `${t.before} ${t.words}`).join();
  let things = [...places.filter(t => !resting.includes(t)), found(page && page.found, shown, placeIn(), wrote), question(page && page.question, shown, wrote)].filter(Boolean);
  const come = earlier(older, [things.find(t => t.kind === 'question')?.id, things.some(t => t.kind === 'writing') && noted && (noted.day || 'note:' + noted.path)]);
  if (!places.length && !things.length && !come) return null;
  const fresh = things.filter(t => !t.mark || t.mark !== stood[t.kind]);
  // One passage you marked comes back beside what is new; on a day with nothing new as many as there is room for, and they lead.
  const marks = ((page ? page.marked : back) || []).filter(m => !m.laid).map(marked).filter(Boolean).slice(0, page ? 3 : fresh.length ? 1 : Math.max(1, FULL - things.length));
  things.push(...marks); if (!page) fresh.push(...marks.slice(0, 1));
  // With no mark, something you wrote some time ago comes back where there is room for it. On a day with nothing new it takes turns with another book of yours.
  const quiet = page ? page.shelf && shelf(page.shelf, day, shown) : !fresh.length && !(come && Math.round(Date.parse(day) / 864e5) % 2) && shelf(null, day, shown);
  if (quiet) things.push(quiet);
  if (come && (page || (!quiet && !marks.length && things.length < 3))) { things.push(come); fresh.push(come); }
  if (!things.length) things = places; // nothing else in the whole archive: it is there when you ask for the page
  if (!page) {
    const at = String(store.get('lastPlace', '')), last = /^#(studio|human-memory)/.test(at) ? 'writing' : at.startsWith('#reader') ? 'reading' : null;
    page = compose({ day, have: (quiet ? [quiet] : fresh.length ? fresh : things).map(t => t.kind), past, last });
    page.stood = Object.fromEntries(places.map(t => [t.kind, t.mark])); page.same = !fresh.length && !quiet;
    if (marks.length) page.marked = marks.map(t => t.kept);
  }
  // Three things have room. What was found, a mark and an old question of yours take turns when there are more.
  const out = by ? [] : outOf(page, things), own = things.filter(t => !out.includes(t.kind));
  for (const t of own) if (t.id && t.kind !== 'marked') page[t.kind] = t.id;
  const told = wrote && asking().find(m => wrote.includes(m.words)); // a question that stood there as what you wrote last has been asked
  if (told) page.asked = told.id;
  const agents = by && laidBy(by, page, [...new Set([...places, ...things])], shown);
  if (agents) page.theirs = agents.page; else delete page.theirs;
  // Today counts: the next page may be made ahead this evening, before this one is over.
  const next = places.filter(t => left(t, [...past, page]));
  if (next.length) page.rests = Object.fromEntries(next.map(t => [t.kind, placeOf(t)])); else delete page.rests;
  store.set('morning', { page, past: past.slice(-60) });
  return agents ? { page: { ...page, ...agents.page }, things: agents.things } : { page, things: [...new Set([page.lead, ...page.order, 'note'])].flatMap(k => own.filter(t => t.kind === k)) };
}
const FULL = 3;
/** What the server gives the page: the marks that come back, and your older notes. What you wrote last is read again too. */
async function given(day) { const [back] = await Promise.all([comingBack(day), lastNote()]); return [back, await comingNotes(day, back)]; }
/** The kinds that are left off a page that would be too full. They hold for the day. */
function outOf(page, things) {
  const turns = ['found', 'marked', 'question'].filter(k => k !== page.lead && things.some(t => t.kind === k)), from = hash(page.day) % (turns.length || 1), over = things.length - FULL;
  if (over <= 0) return [];
  page.out ||= [...turns.slice(from), ...turns.slice(0, from)].slice(0, over);
  return [].concat(page.out);
}
/** The page as an agent composed it (morning.compose, mind/laid.js), out of the same things. Its question is its own, in its own voice. */
function laidBy({ by, lead, side, order, found: id, passage: s, question: q }, page, own, shown) {
  const things = own.filter(t => !/^(shelf|marked|note)$/.test(t.kind) && !(t.kind === 'found' && id) && !(t.kind === 'question' && q));
  if (id) things.push(found(id, shown));
  const a = s && A.annotations.find(x => x.target === s.ref && x.quote && (x.quote.includes(s.quote) || s.quote.includes(x.quote)));
  if (a) { // one that did not come back by itself is kept for the day too, with what you do with it, and stands only on this page
    let m = (page.marked ||= []).find(m => m.id === a.id && m.work === a.workId); if (!m) page.marked.push((m = { id: a.id, work: a.workId, laid: true }));
    things.push(marked(m));
  }
  else if (s) things.push(Object.assign(open('shelf', workOf(s.ref), chapterOf(s.ref), { block: s.ref, quote: s.quote }), { href: hrefFor(s.ref) }));
  if (q) things.push({ kind: 'question', agent: by, about: q.about, words: q.text, href: hrefFor(q.about), beside: q.beside });
  const stand = [lead, ...(order || KINDS.filter(k => k !== lead))].map(k => things.find(t => t && (t.kind === k || (k === 'passage' && /^(shelf|marked)$/.test(t.kind))))).filter(Boolean);
  while (stand.length > FULL) stand.splice(stand.findLastIndex((t, i) => i && t.kind !== 'question'), 1); // the question is what it made the page for
  return stand.length ? { page: { lead: stand[0].kind, side: side ? side[0] : page.side, ...(id ? { found: id } : {}) }, things: stand } : null;
}
/** What you did with a mark that came back today: change is kept with it, for the day. */
export function keepMark(t, change) {
  const kept = store.get('morning', null), m = kept?.page?.marked?.find(x => x.id === t.id && x.work === t.work.id);
  if (m) { Object.assign(m, change); store.set('morning', kept); }
}
// ---------- in the evening ----------
const isLate = now => now.getHours() >= 17 || now.getHours() < 4; // when it begins for you: evening.js
let asked = null; // the start asks, and the page straight after it
/** What you wrote last, with what of it you wrote today, or null: before the evening, or when it is little. Only the text you were in last is read for it. */
function wroteToday(now) {
  const t = writing(); if (!t?.from) return null;
  if (!asked || now - asked.now > 5000 || asked.mark !== t.mark || asked.body !== t.from.body) asked = { now, mark: t.mark, body: t.from.body, got: import('./evening.js').then(m => m.writtenToday(t.from, now)).catch(() => null) };
  return asked.got.then(leaf => leaf && { ...t, leaf });
}
/** Whether the app opens on this page once more: at the first start of an evening, when you have written that day. */
async function opensLate(now) {
  if (!isLate(now) || store.get('opens', 'morning') !== 'morning' || store.get('evening', null)?.day === dayOf(now)) return false;
  const late = new Promise(done => { setTimeout(done, 1500); }); // you came to write, perhaps: it is not waited for longer
  return !!(await Promise.race([lastNote().then(() => wroteToday(now)), late]));
}
/** The page of the day, late: what you wrote today leads, and all the rest stands as it did. If you have asked an agent for another page since, that one stays. */
async function inEvening(made, now, by) {
  const wrote = made && isLate(now) && await wroteToday(now); if (!wrote) return made;
  const day = dayOf(now), laid = by ? hash(JSON.stringify(by)) : 0, kept = store.get('evening', null), morning = store.get('morning', null);
  if (kept?.day !== day) store.set('evening', { day, laid }); else if (laid && laid !== kept.laid) return made;
  // The sentence you stopped at has not had its morning yet, also when the page of this day is only made now.
  if (morning?.page?.stood?.writing === wrote.mark) { const { writing: _, ...stood } = morning.page.stood; store.set('morning', { ...morning, page: { ...morning.page, stood } }); }
  return { page: { ...made.page, lead: 'writing', side: 'l' }, things: [wrote, ...made.things.filter(t => !/^(writing|note)$/.test(t.kind) && !(t.kind === 'question' && t.id === wrote.from.day))].slice(0, FULL) }; // a question you asked that day stands among your words
}

/** What stands on the page now, for an agent that is asked to change it: which things, and only of an agent's own what and which. Not a
    word of yours or of a book is in it: what an agent may read of them, the server gives it (server/morning.mjs). */
export let standing = null;
/** Today's page with every word on it. by: how an agent composed it, if one did. */
export async function today(now = new Date(), by = null) {
  const made = await inEvening(plan(now, await withWords(by), ...(await given(dayOf(now)))), now, by);
  if (made) { await Promise.all(made.things.map(t => t.load && t.load())); const all = made.things; made.things = once(all, by); unseen(all.filter(t => !made.things.includes(t))); }
  standing = made && { side: made.page.side, things: made.things.map(t => ({ kind: /^(shelf|marked|note)$/.test(t.kind) ? 'passage' : t.kind, ...(t.agent ? { ref: t.about, words: t.words } : t.kind === 'found' ? { ref: t.id } : {}) })) };
  return made && { ...made.page, things: made.things };
}
