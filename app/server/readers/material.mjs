// What a reader is given, and where each word of it stands in your files.
//
// The pages go out as agents may read them now: without your notes to yourself, and never a chapter that is private or left out
// of this book. Beside them the editor is told what you said the work is after, what was said about these pages before, how they
// read then, and what stands around them. The stranger is told none of that, which is the whole use of a stranger.
import fs from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { formatChapterId, formatChapterKey, manuscriptVersionsTextDir } from '../manuscripts/paths.mjs';
import { bookAllowance } from '../memory/book-left-out.mjs';
import { filterOutboundItems } from '../memory/privacy.mjs';
import { closedNow } from '../team/last-look.mjs';
import { anchor, locate } from '../../ui/desk/passage.js';
import { closed, given, NOTES, placesOf, struck } from '../../ui/desk/withheld.js';
import { lookAgain, ofChapter, PLANNED, restsOf, sameNumbers, together } from './rests.mjs';
import { getPoetics, listLetters, MEANT } from './store.mjs';

const plain = (t) => String(t || '').replace(/\r\n?/g, '\n'), line = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// At a space where there is one near; a script without spaces is cut between two signs.
const cut = (s, most) => { if (s.length <= most) return s; const at = s.lastIndexOf(' ', most); return s.slice(0, at > most / 2 ? at : most).replace(/[\uD800-\uDBFF]$/, '') + ' …'; };
const AROUND = 6000, EARLIER = 7000, BEFORE = 5000, TAIL = 1400, TURNED_DOWN = 8;

/** A text with what stays with you struck out and everything else in its place, also where two halves of a mark come together when a note between them is gone. */
function openIn(raw) {
  const out = struck(raw).split('');
  for (;;) {
    const left = []; out.forEach((c, i) => { if (c !== '\0') left.push(i); });
    const more = placesOf(left.map((i) => out[i]).join(''), NOTES);
    if (!more.length) return out.join('');
    for (const [from, to] of more) for (let i = from; i < to; i++) out[left[i]] = '\0';
  }
}
/** The paragraphs of a chapter as they may go out: [{ from, to, text }], from and to in the text as it stands in the file. */
export function paragraphsOf(raw) {
  const open = openIn(raw), out = [];
  for (const m of open.matchAll(/[^\s\0][\s\S]*?(?=\n[ \t\0]*\n|$(?![\s\S]))/g)) {
    const text = closed(m[0]).trim();
    if (/[\p{L}\p{N}]/u.test(text)) out.push({ from: m.index, to: m.index + m[0].length, text });
  }
  return out;
}

/**
 * Words a reader quoted, as a place in the chapter's own text, or the beginning of their paragraph when they do not stand there in
 * one piece. Looked for among what may be read: a place never holds a word of a note to yourself.
 */
export function placeIn(raw, paragraph, quote) {
  const part = openIn(raw).slice(paragraph.from, paragraph.to);
  let i = part.indexOf(quote), n = quote.length;
  if (i < 0) { // a note to yourself stands inside it: as much as reads in one piece
    for (n = Math.min(quote.length - 1, 120); n > 12 && i < 0; n = Math.floor(n * 0.7)) { i = part.indexOf(quote.slice(0, n)); if (i >= 0) break; }
    if (i < 0) { const m = /[^\0\n]*[\p{L}\p{N}][^\0\n]*/u.exec(part); i = m.index; n = Math.min(60, m[0].length); }
  }
  return anchor(raw, paragraph.from + i, paragraph.from + i + n);
}

/** What was read then, from the texts that are kept once each beside the versions; null when it is not there any more. */
async function textThen(archiveDir, ms, kept) {
  if (!/^\d+-[a-f0-9]+\.md$/.test(kept?.textFile || '')) return null;
  return fs.readFile(safeResolve(manuscriptVersionsTextDir(archiveDir, ms), kept.textFile), 'utf8').then(plain, () => null);
}

const wordSet = (t) => new Set((t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []));
/** Paragraphs that read differently then: [{ p, then }], and how many are new. */
export function changedSince(now, then) {
  const old = new Map(then.map((p) => [line(p.text), p])), fresh = now.filter((p) => !old.has(line(p.text))), still = new Set(now.map((p) => line(p.text)));
  const left = then.filter((p) => !still.has(line(p.text))).map((p) => ({ p, words: wordSet(p.text) })), changed = [];
  let added = 0;
  for (const p of fresh) {
    const mine = wordSet(p.text);
    let best = null, most = 0.34;
    for (const o of left) { let n = 0; for (const w of mine) if (o.words.has(w)) n++; const share = n / Math.max(1, Math.min(mine.size, o.words.size)); if (share > most) { most = share; best = o; } }
    if (best) { left.splice(left.indexOf(best), 1); changed.push({ p: p.n, then: best.p.text }); } else added++;
  }
  return { changed, added, gone: left.map((o) => o.p.text) };
}

const nameOf = (c) => (c ? `chapter ${c.n}${c.title ? ` (“${c.title}”)` : ''}` : 'a chapter that is gone');
const sayOf = (r, talk) => {
  const answer = talk.filter((t) => t.remark === r.id).map((t) => `${t.by === 'you' ? 'The writer' : 'You'}: ${cut(line(t.text), 600)}`).join(' ');
  return `- Of “${cut(line(r.place.words), 160)}” (${r.kind}): ${cut(r.says, 420)}${r.state === MEANT ? ' The writer: this is meant.' : r.state === 'left' ? ' The writer set this aside.' : ''}${answer ? ' ' + answer : ''}`;
};

/** The manuscript and what agents may read of it, at this moment. */
async function look(archiveDir, ms) {
  const [draft, allow] = await Promise.all([getDraft(archiveDir, ms), bookAllowance(archiveDir, ms)]), list = draft.manuscript.chapters;
  const may = await filterOutboundItems(archiveDir, list.map((c) => ({ ref: formatChapterId(ms, c.n), manuscriptId: ms, kind: 'chapter', text: '' }))), open = new Set(may.allowed.map((x) => x.ref));
  return { draft, allow, list, may, open, readable: (c) => open.has(formatChapterId(ms, c.n)) && allow.mayGo(formatChapterId(ms, c.n), 'chapter'), text: (c) => plain(draft.texts[formatChapterKey(c.n)]?.text) };
}

/**
 * about: { chapters: [n] }. Throws what there is to say when nothing of it may be read.
 * -> { title, chapters: [{ n, ref, title, raw, rev }], paragraphs: [{ n, chapter, from, to, text }], told(letterId): what the editor knows besides,
 *      as it may be told at the moment you ask, and what that rests on }
 */
export async function gather(archiveDir, ms, about) {
  const { draft, allow, list, may, open, readable, text } = await look(archiveDir, ms);
  const wanted = about.chapters.map((n) => list.find((c) => c.n === n));
  if (!wanted.length || wanted.some((c) => !c)) throw httpError(404, 'That chapter is not in the manuscript.');
  for (const c of wanted) {
    const ref = formatChapterId(ms, c.n);
    if (!open.has(ref)) throw httpError(403, may.excluded.find((x) => x.ref === ref)?.reason || 'This is marked never to be sent to agents.');
    const info = allow.mayGo(ref, 'chapter') ? null : allow.leftOutInfo(ref, 'chapter', given(c.title) || `Chapter ${c.n}`);
    if (info) throw Object.assign(httpError(409, `${info.label} is left out for this book.`), { code: 'left_out', leftOut: info });
  }
  const chapters = wanted.map((c) => ({ n: c.n, ref: formatChapterId(ms, c.n), title: line(given(c.title)), raw: text(c), rev: draft.texts[formatChapterKey(c.n)]?.rev || null }));
  let n = 0;
  const paragraphs = chapters.flatMap((c) => paragraphsOf(c.raw).map((p) => ({ n: ++n, chapter: c.n, ...p })));
  if (!paragraphs.length) throw httpError(400, 'There are no words here yet.');

  /** Only the editor and the doubter hear this. What rests on words that are closed by now is not in it. */
  async function told(letterId = null) {
    const [{ draft, allow, list, readable, text }, entries, letters, hits] = await Promise.all([look(archiveDir, ms), getPoetics(archiveDir, ms), listLetters(archiveDir, ms), closedNow(archiveDir, ms, [])]), ownLast = lookAgain(archiveDir, ms);
    const today = list.filter(readable).map((c) => closed(openIn(text(c)))), clean = (s) => !hits(s, today).size, plans = allow.mayGo('kind:plan', 'plan');
    const used = new Set(); let planned = false;
    const mine = new Set(about.chapters), byN = new Map(list.map((c) => [c.n, { n: c.n, title: line(given(c.title)) }]));
    // One thing that a letter rests on closed since, and nothing of the letter goes out again (rests.mjs).
    const before = [];
    for (const l of letters) if (l.id !== letterId && l.state === 'done' && sameNumbers(draft.manuscript, l) && await ownLast(restsOf(ms, l))) before.push(l);

    const meant = entries.filter((e) => e.kind === MEANT && (!e.n || (sameNumbers(draft.manuscript, e) && byN.has(e.n) && readable(list.find((c) => c.n === e.n)))))
      .map((e) => `- ${e.n ? `Of ${nameOf(byN.get(e.n))}${e.place?.words ? `, at “${cut(line(e.place.words), 200)}”` : ''}: ` : ''}${line(e.says)}`).filter(clean);
    if (plans) for (const c of list.filter((x) => mine.has(x.n) && readable(x))) if (c.summary && clean(given(c.summary))) planned = meant.push(`- Planned for ${nameOf(byN.get(c.n))} before or while it was written: ${cut(line(given(c.summary)), 1500)}`);

    // Around: what a reader of the other chapters took each of them to be doing, the nearest first when there is not room for all.
    const near = (c) => Math.min(...about.chapters.map((x) => Math.abs(list.findIndex((y) => y.n === x) - list.indexOf(c))));
    let room = AROUND;
    const around = list.filter((c) => !mine.has(c.n) && readable(c)).sort((a, b) => near(a) - near(b)).map((c) => {
      const l = before.find((x) => x.about.chapters.length === 1 && x.about.chapters[0] === c.n && x.reading), says = `${nameOf(byN.get(c.n))}${l ? `: ${cut(l.reading.bet, 420)}` : ''}`;
      if ((room -= says.length) <= 0 || !clean(says)) return null;
      if (l) used.add(l);
      return { at: list.indexOf(c), says };
    }).filter(Boolean).sort((a, b) => a.at - b.at).map((x) => `- ${x.says}`);
    const first = list.findIndex((c) => c.n === about.chapters[0]), ending = first > 0 && readable(list[first - 1]) ? paragraphsOf(text(list[first - 1])).map((p) => p.text).join('\n\n') : '';
    const prior = ending.length > TAIL ? ending.slice(-TAIL).replace(/^\S{0,60}\s+/, '') : ending;
    const placed = [around.length ? `The book’s chapters, in order, and what each was taken to be doing where it has been read:\n${around.join('\n')}` : '', prior ? `The end of the chapter before these pages:\n${prior}` : ''].filter(Boolean).join('\n\n');

    // Before: what was said about these pages and how it was answered, and what the writer has turned down elsewhere.
    const same = before.filter((l) => l.reading && l.about.chapters.some((x) => mine.has(x))).slice(0, 2), lines = [];
    for (const l of same) used.add(l), lines.push(`On ${l.date.slice(0, 10)} ${l.agent === 'you' ? '' : 'the judgement was: '}${l.reading.standing} ${l.reading.chief}`, ...l.reading.remarks.map((r) => sayOf(r, l.talk || [])));
    const down = before.filter((l) => l.reading && !same.includes(l)).flatMap((l) => l.reading.remarks.filter((r) => r.state === 'left' || r.state === MEANT).map((r) => used.add(l) && `- “${cut(line(r.place.words), 100)}”: ${cut(r.says, 220)} ${r.state === MEANT ? 'It is meant.' : 'Set aside.'}`)).slice(0, TURNED_DOWN);
    if (down.length) lines.push('Of other chapters they have turned these down. Learn from it what they are about; do not grow tame from it:', ...down);
    let left = EARLIER;
    const earlier = lines.filter((s) => clean(s) && (left -= s.length) > 0);

    // Since: how paragraphs read when they were last judged, so that a change can be weighed and not only the page as it is.
    const since = [], last = same[0];
    if (last) for (const c of chapters) {
      const was = await textThen(archiveDir, ms, last.read?.[c.n]);
      if (was === null || was === c.raw) continue;
      const diff = changedSince(paragraphs.filter((p) => p.chapter === c.n), paragraphsOf(was));
      let space = BEFORE;
      for (const x of diff.changed) if (clean(x.then) && (space -= x.then.length) > 0) since.push(`[${x.p}] read then: ${x.then}`);
      const gone = diff.gone.filter((t) => clean(t) && (space -= t.length) > 0);
      if (gone.length) since.push(...gone.map((t) => `Stood there then and is gone: ${t}`));
      if (diff.added) since.push(`${diff.added} paragraph${diff.added === 1 ? ' is' : 's are'} new.`);
    }
    return { poetics: meant.join('\n'), meantOf: together(entries.filter((e) => e.kind === MEANT && e.n && byN.has(e.n)).map((e) => ofChapter(ms, e.n)), planned ? [PLANNED] : []), around: placed, earlier: earlier.join('\n'), since: since.join('\n\n'),
      rests: together(list.filter(readable).map((c) => ofChapter(ms, c.n)), planned ? [PLANNED] : [], [...used].flatMap((l) => l.rests || [])) };
  }
  /**
   * Whether nothing in these words is closed to agents at this moment. pages: words of the chapters as they were when this was
   * gathered, of which you may have put some into a note to yourself since. own: what you said yourself when it was closed already.
   */
  async function clean(said, { pages = '', own = [] } = {}) {
    if ((await closedNow(archiveDir, ms, []))([said, pages].filter(Boolean).join('\n\n'), [], own).size) return false;
    if (!pages) return true;
    // A note of a single word is too little to be looked for everywhere. Here it counts when the word stands nowhere else any more.
    const { list, readable, text } = await look(archiveDir, ms), words = (t) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [], alone = list.flatMap((c) => placesOf(text(c)).map(([from, to]) => words(text(c).slice(from, to)))).filter((l) => l.length === 1).flat();
    if (!alone.length) return true;
    const sent = new Set(words(pages)), still = new Set(list.filter(readable).flatMap((c) => words(closed(openIn(text(c))))));
    return !alone.some((w) => sent.has(w) && !still.has(w));
  }
  return { title: line(given(draft.manuscript.title)), manuscript: draft.manuscript, chapters, paragraphs, told, clean };
}

/** Where a remark stands in its chapter today: its place, or null when its words are written over. */
export const standsNow = (raw, place) => { const i = locate(plain(raw), place); return i < 0 ? null : { ...place, at: i }; };
