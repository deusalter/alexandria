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
import { closed, given } from '../../ui/desk/withheld.js';
import { closedSince, momentOf, openIn, standing } from './closed-since.mjs';
import { afterIt, lookAgain, ofChapter, PLANNED, restsOf, sameNumbers, together } from './rests.mjs';
import { getPoetics, listLetters, MEANT } from './store.mjs';

const plain = (t) => String(t || '').replace(/\r\n?/g, '\n'), line = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// At a space where there is one near; a script without spaces is cut between two signs.
const cut = (s, most) => { if (s.length <= most) return s; const at = s.lastIndexOf(' ', most); return s.slice(0, at > most / 2 ? at : most).replace(/[\uD800-\uDBFF]$/, '') + ' …'; };
const AROUND = 6000, EARLIER = 7000, BEFORE = 5000, TAIL = 1400, TURNED_DOWN = 8;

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

/** Several of them: [{ n, raw }], or null when one is gone, for then nobody knows what was read. */
async function textsThen(archiveDir, ms, versions) {
  const out = await Promise.all(versions.map(async (v) => ({ n: v.n, raw: await textThen(archiveDir, ms, v) })));
  return out.some((v) => v.raw === null) ? null : out;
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

/** The versions of chapters that a letter is made of, and all that it was told besides, under n: 0 where it is no chapter: [{ n, textFile }]. */
export const versionsOf = (l) => [...new Map([...Object.entries(l.read || {}).map(([n, r]) => ({ n: Number(n), textFile: r.textFile })), ...(l.heard || [])].map((v) => [`${v.n} ${v.textFile}`, v])).values()];
/** What you said for a letter yourself. */
export const yoursIn = (l, talk = l.talk) => [l.ask, ...(talk || []).filter((t) => t.by === 'you').map((t) => t.text)].filter(Boolean);
/** What an agent wrote is kept as it came, and there a new line is written as two signs. */
export const unquoted = (t) => t.replace(/\\[nrt"]/g, ' ');

/** The manuscript and what agents may read of it, at this moment. */
async function look(archiveDir, ms) {
  const [draft, allow] = await Promise.all([getDraft(archiveDir, ms), bookAllowance(archiveDir, ms)]), list = draft.manuscript.chapters;
  const its = { ...afterIt(ms), manuscriptId: ms, text: '' }, may = await filterOutboundItems(archiveDir, [its, ...list.map((c) => ({ ref: formatChapterId(ms, c.n), manuscriptId: ms, kind: 'chapter', text: '' }))]), open = new Set(may.allowed.map((x) => x.ref));
  const readable = (c) => open.has(formatChapterId(ms, c.n)) && allow.mayGo(formatChapterId(ms, c.n), 'chapter'), text = (c) => plain(draft.texts[formatChapterKey(c.n)]?.text);
  // tells: whether what the work is after may go out. Of a work that is closed but for a chapter it may not.
  // names: what the work and its chapters are called, which is nobody's secret while they are called so.
  return { tells: open.has(its.ref) && allow.mayGo(its.ref, 'after'), draft, allow, list, may, open, readable, text, names: [draft.manuscript.title, ...list.filter(readable).map((c) => c.title)].map((t) => line(given(t))).filter(Boolean), all: list.map((c) => ({ n: c.n, raw: text(c), open: readable(c) })) };
}

/** Whether words stand in a text only within a note to yourself, or with one among them. */
const hiddenIn = (raw, words) => { const w = line(words); return !!w && line(raw.replace(/<!--|-->|%%/g, ' ')).includes(w) && !line(openIn(raw).replaceAll('\0', ' ')).includes(w); };

/**
 * What you said the work is after, as it may be told at this moment: [{ n?, says }]. at: see look; entries: those to go through.
 * Nothing of a chapter that is closed or has another number since, and nothing that says what you have closed.
 */
function meantNow(ms, at, hits, entries) {
  if (!at.tells) return [];
  const { draft, list, readable, all } = at, today = momentOf(all.filter((c) => c.open)).open, out = [];
  for (const e of entries) {
    const c = e.n && list.find((x) => x.n === e.n);
    if (e.kind !== MEANT || (e.n && !(c && sameNumbers(draft.manuscript, e) && readable(c)))) continue;
    const plain = line(given(e.says)); if (!plain) continue;   // a note to yourself in it stays with you
    const words = e.n && line(given(e.place?.words || '')); if (words && hiddenIn(at.text(c), words)) continue;
    const rest = c ? `: ${plain}` : plain, says = c ? `- Of ${nameOf({ n: c.n, title: line(given(c.title)) })}${words && line(openIn(at.text(c))).includes(words) ? `, at “${cut(words, 200)}”` : ''}${rest}` : `- ${rest}`;
    if (hits(says).size || (words && standing(closedSince(momentOf([{ raw: words, open: true }]), momentOf(all.filter((x) => x.open && x.n === e.n)), today), says, today).length)) continue;
    out.push({ ...(c && { n: c.n }), says, rest });
  }
  return out;
}

/**
 * For a question that is asked in passing, about the whole work or about a chapter (n): what you said it is after, and the words
 * an editor remarked on and you set the remark aside. Not what the editor said of them: that is for its own pages.
 */
async function saidAfter(archiveDir, ms, n) {
  const [entries, letters] = await Promise.all([getPoetics(archiveDir, ms), n ? listLetters(archiveDir, ms) : []]);
  // What you said of this chapter first, and the newest before the older, for there may not be room for all.
  const meant = entries.filter((e) => e.kind === MEANT && (!e.n || e.n === n)).reverse().sort((a, b) => Boolean(b.n) - Boolean(a.n)), left = letters.flatMap((l) => (l.state === 'done' && l.reading?.remarks || []).filter((r) => r.state === 'left' && r.n === n).map((r) => ({ l, r })));
  if (!meant.length && !left.length) return null;
  const at = await look(archiveDir, ms), c = at.list.find((x) => x.n === n);
  if (!at.tells || (n && !(c && at.readable(c)))) return null;
  const raw = c ? at.text(c) : '', open = c ? openIn(raw) : '';
  // Words that stand in the chapter today, where agents may read them.
  const words = [...new Set(left.filter(({ l }) => sameNumbers(at.draft.manuscript, l)).map(({ r }) => { const i = locate(raw, r.place), its = i < 0 ? '' : open.slice(i, i + r.place.words.length); return its && !its.includes('\0') ? cut(line(its), 160) : ''; }).filter(Boolean))];
  const says = meant.length ? meantNow(ms, at, await closedNow(archiveDir, ms, [], at.allow), meant).map((m) => m.says) : [];
  return says.length || words.length ? { says, left: words } : null;
}
const ASIDE = '---'; // non-word mark (never matches a note to yourself); from here on a line is words of the chapter, and not what the writer said
const LEGACY_ASIDE = 'Set aside:';
/** The same as one thing that goes along, as far as there is room for it: whole statements only. -> { ref, kind, title, says, setAside, text, … } or null */
export async function afterNow(archiveDir, ms, n, room) {
  const got = await saidAfter(archiveDir, ms, n).catch(() => null); if (!got) return null;
  const fits = (s) => { if (s.length + 1 > room) return false; room -= s.length + 1; return true; };
  const says = got.says.filter(fits), setAside = got.left.map((s) => `- “${s}”`).slice(0, 8).filter(fits);
  return says.length || setAside.length ? { ref: afterIt(ms).ref, manuscriptId: ms, kind: 'after', title: 'What it is after', says, setAside, text: [...says, ...(setAside.length ? [ASIDE, ...setAside] : [])].join('\n') } : null;
}

/**
 * Whether an answer that was told this (the text of what went along, as it was written down then) may still go out: only while each
 * statement would be told today word for word, and the words it is about, those you kept, and what a chapter was called are in no
 * note to yourself and closed nowhere. That you have written over them since, or named the chapter anew, is no reason to hold it back.
 */
export async function afterStands(archiveDir, ms, told) {
  const lines = String(told || '').split('\n').filter(Boolean); if (!lines.length) return true;
  const [entries, at] = await Promise.all([getPoetics(archiveDir, ms), look(archiveDir, ms)]); if (!at.tells) return false;
  const hits = await closedNow(archiveDir, ms, [], at.allow), today = meantNow(ms, at, hits, entries), texts = [...at.all.map((c) => c.raw), ...entries.map((e) => e.says || '')];
  const open = (quoted) => { const words = quoted?.replace(/ …$/, ''); return !!words && !hits(words).size && !texts.some((t) => hiddenIn(t, words)); };
  const same = (l, m) => {
    const head = `- Of chapter ${m.n}`; if (!m.n || !l.startsWith(head) || !l.endsWith(m.rest)) return false;
    return /^(?: \(“(.*?)”\))?(?:, at “(.*)”)?$/.exec(l.slice(head.length, -m.rest.length))?.slice(1).every((w) => w === undefined || open(w)) ?? false;
  };
  const atAside = lines.findIndex((l) => l === ASIDE || l === LEGACY_ASIDE);
  const from = atAside < 0 ? lines.length : atAside;
  return lines.every((l, i) => (i < from ? today.some((m) => m.says === l || same(l, m)) : i === from || open(/^- “(.*)”$/.exec(l)?.[1])));
}

/**
 * about: { chapters: [n] }. Throws what there is to say when nothing of it may be read.
 * -> { title, chapters: [{ n, ref, title, raw, rev }], paragraphs: [{ n, chapter, from, to, text }], told(letterId): what the editor knows besides,
 *      as it may be told at the moment you ask, and what that rests on; shutIn(words): what of them is closed by now }
 */
export async function gather(archiveDir, ms, about) {
  const { draft, allow, list, may, open, readable, text, all: then } = await look(archiveDir, ms);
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
    const [at, entries, letters] = await Promise.all([look(archiveDir, ms), getPoetics(archiveDir, ms), listLetters(archiveDir, ms)]), { draft, allow, list, readable, text, names, all: now } = at, ownLast = lookAgain(archiveDir, ms);
    const hits = await closedNow(archiveDir, ms, [], allow), clean = (s) => !hits(s).size, plans = allow.mayGo('kind:plan', 'plan'), today = momentOf(now.filter((c) => c.open)).open;
    /** What was closed since these texts of chapters were read: [{ n, raw }]. */
    const since = (texts) => closedSince(momentOf(texts.map((c) => ({ ...c, open: true }))), momentOf(now.filter((c) => c.open && texts.some((t) => t.n === c.n))), today);
    /** The same for what an agent made of the pages earlier. It can only give away what it was given, and says “too long” of its own accord where a note of yours says it too. */
    const made = new Map(), cleanOf = async (l) => {
      if (made.has(l)) return made.get(l);
      const texts = await textsThen(archiveDir, ms, versionsOf(l)), had = texts && hits([...texts.map((c) => closed(openIn(c.raw))), ...yoursIn(l)].join('\n\n')), shut = texts ? since(texts) : [];
      const its = (s, any = false) => ![...hits(s, names)].some((k) => !had || had.has(k)) && !standing(shut, s, today, any).length;
      made.set(l, its); return its;
    };
    const used = new Set(); let planned = false;
    const mine = new Set(about.chapters), byN = new Map(list.map((c) => [c.n, { n: c.n, title: line(given(c.title)) }]));
    // One thing that a letter rests on closed since, and nothing of the letter goes out again (rests.mjs).
    const before = [];
    for (const l of letters) if (l.id !== letterId && l.state === 'done' && sameNumbers(draft.manuscript, l) && await ownLast(restsOf(ms, l))) before.push(l);

    const said = meantNow(ms, at, hits, entries), meant = said.map((m) => m.says), meantOf = [...(said.length ? [afterIt(ms)] : []), ...said.filter((m) => m.n).map((m) => ofChapter(ms, m.n))];
    if (plans) for (const c of list.filter((x) => mine.has(x.n) && readable(x))) if (c.summary && clean(given(c.summary))) planned = meant.push(`- Planned for ${nameOf(byN.get(c.n))} before or while it was written: ${cut(line(given(c.summary)), 1500)}`);

    // Around: what a reader of the other chapters took each of them to be doing, the nearest first when there is not room for all.
    const near = (c) => Math.min(...about.chapters.map((x) => Math.abs(list.findIndex((y) => y.n === x) - list.indexOf(c))));
    let room = AROUND;
    const around = [];
    for (const c of list.filter((c) => !mine.has(c.n) && readable(c)).sort((a, b) => near(a) - near(b))) {
      const l = before.find((x) => x.about.chapters.length === 1 && x.about.chapters[0] === c.n && x.reading), bet = l && (await cleanOf(l))(l.reading.bet) ? cut(l.reading.bet, 420) : '', says = `- ${nameOf(byN.get(c.n))}${bet && `: ${bet}`}`;
      if ((room -= says.length) <= 0 || !clean(nameOf(byN.get(c.n)))) continue;
      if (bet) used.add(l);
      around.push({ at: list.indexOf(c), says });
    }
    around.sort((a, b) => a.at - b.at);
    const first = list.findIndex((c) => c.n === about.chapters[0]), ahead = first > 0 && readable(list[first - 1]) ? list[first - 1] : null, ending = ahead ? paragraphsOf(text(ahead)).map((p) => p.text).join('\n\n') : '';
    const prior = ending.length > TAIL ? ending.slice(-TAIL).replace(/^\S{0,60}\s+/, '') : ending;
    const placed = [around.length ? `The book’s chapters, in order, and what each was taken to be doing where it has been read:\n${around.map((x) => x.says).join('\n')}` : '', prior ? `The end of the chapter before these pages:\n${prior}` : ''].filter(Boolean).join('\n\n');

    // Before: what was said about these pages and how it was answered, and what the writer has turned down elsewhere.
    const same = before.filter((l) => l.reading && l.about.chapters.some((x) => mine.has(x))).slice(0, 2), lines = [];
    const say = async (l, ...all) => { const may = await cleanOf(l), its = all.filter((s) => may(s)); if (its.length) used.add(l); return its; };
    for (const l of same) lines.push(...await say(l, `On ${l.date.slice(0, 10)} ${l.agent === 'you' ? '' : 'the judgement was: '}${l.reading.standing} ${l.reading.chief}`, ...l.reading.remarks.map((r) => sayOf(r, l.talk || []))));
    const down = [];
    for (const l of before.filter((l) => l.reading && !same.includes(l))) if (down.length < TURNED_DOWN) {
      const may = await cleanOf(l), kept = l.reading.remarks.filter((r) => (r.state === 'left' || r.state === MEANT) && may(`- “${cut(line(r.place.words), 100)}”: ${cut(r.says, 220)}`)).map((r) => `- “${cut(line(r.place.words), 100)}”: ${cut(r.says, 220)} ${r.state === MEANT ? 'It is meant.' : 'Set aside.'}`);
      if (kept.length) { used.add(l); down.push(...kept); }
    }
    if (down.length) lines.push('Of other chapters they have turned these down. Learn from it what they are about; do not grow tame from it:', ...down.slice(0, TURNED_DOWN));
    let left = EARLIER;
    const earlier = lines.filter((s) => (left -= s.length) > 0);

    // Since: how paragraphs read when they were last judged, so that a change can be weighed and not only the page as it is.
    const changes = [], last = same[0], may = last && await cleanOf(last);
    if (last) for (const c of chapters) {
      const was = await textThen(archiveDir, ms, last.read?.[c.n]);
      if (was === null || was === c.raw) continue;
      used.add(last);
      const diff = changedSince(paragraphs.filter((p) => p.chapter === c.n), paragraphsOf(was));
      let space = BEFORE;
      for (const x of diff.changed) if (may(x.then, true) && (space -= x.then.length) > 0) changes.push(`[${x.p}] read then: ${x.then}`);
      const gone = diff.gone.filter((t) => may(t, true) && (space -= t.length) > 0);
      if (gone.length) changes.push(...gone.map((t) => `Stood there then and is gone: ${t}`));
      if (diff.added) changes.push(`${diff.added} paragraph${diff.added === 1 ? ' is' : 's are'} new.`);
    }
    // gave: what stands in none of the letters, so that it has to be kept to be known later (callFor in letters.mjs).
    const gave = [{ n: 0, raw: [...names, ...meant].join('\n') }, ...(prior ? [{ n: ahead.n, raw: text(ahead) }] : [])];
    return { gave, poetics: meant.join('\n'), meantOf: together(meantOf, planned ? [PLANNED] : []), around: placed, earlier: earlier.join('\n'), since: changes.join('\n\n'), heard: [...used].flatMap(versionsOf),
      rests: together(list.filter(readable).map((c) => ofChapter(ms, c.n)), said.length ? [afterIt(ms)] : [], planned ? [PLANNED] : [], [...used].flatMap((l) => l.rests || [])) };
  }
  /**
   * What of these words is closed to agents at this moment, as signs. You may have gone on writing since this was gathered, and put
   * some of it into a note to yourself; of the pages themselves, which go along with everything, a single word is enough.
   * said: yours. made: what was made of the pages earlier. It can only give away what it was given: the chapters as they were when
   * this was gathered, the versions and everything else it was made of, and what you said (yours).
   * also: what else stands open at this moment. only: these words alone, without the pages.
   */
  async function shutIn({ said = '', made = '', versions = [], yours = [], also = [], only = false }) {
    const { allow, names, all: now } = await look(archiveDir, ms), here = [...names, ...also], among = await closedNow(archiveDir, ms, [], allow), hits = (t) => among(t, here), pages = only ? '' : chapters.map((c) => closed(openIn(c.raw))).join('\n\n'), its = unquoted(made);
    const out = new Set(hits([said, pages].filter(Boolean).join('\n\n'))), more = [...hits(its)].filter((k) => !out.has(k)), texts = its && await textsThen(archiveDir, ms, versions);
    if (more.length) { const given = texts && hits([...[...then.filter((c) => c.open), ...texts].map((c) => closed(openIn(c.raw))), ...yours].join('\n\n')); for (const k of more) if (!given || given.has(k)) out.add(k); }
    const was = new Map(then.map((c) => [c.n, c])), moved = now.length !== then.length || now.some((c) => was.get(c.n)?.raw !== c.raw || was.get(c.n).open !== c.open);
    if (!moved && !texts?.length) return out;
    const today = momentOf([...now.filter((c) => c.open), ...here.map((raw) => ({ raw, open: true }))]).open;
    if (moved) { // a chapter that was closed whole since is known by its name (rests.mjs)
      const since = closedSince(momentOf(then), momentOf(now.filter((c) => c.open || !was.get(c.n)?.open)), today);
      for (const k of [...standing(since, pages, today, true), ...standing(since, `${said}\n\n${its}`, today)]) out.add(k);
    }
    if (texts?.length) for (const k of standing(closedSince(momentOf(texts.map((c) => ({ ...c, open: true }))), momentOf(now.filter((c) => c.open && texts.some((t) => t.n === c.n))), today), its, today)) out.add(k);
    return out;
  }
  return { title: line(given(draft.manuscript.title)), manuscript: draft.manuscript, chapters, paragraphs, told, shutIn };
}

/** Where a remark stands in its chapter today: its place, or null when its words are written over. */
export const standsNow = (raw, place) => { const i = locate(plain(raw), place); return i < 0 ? null : { ...place, at: i }; };
