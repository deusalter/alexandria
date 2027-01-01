// An agent's hand on a text: what it hands in, where exactly each change stands, and how it goes in and comes out again.
// Nothing here reads or writes a file. A text is always with plain line ends; `asItWas` gives a file its own back.
import { anchor, locate, makePathLookup, onceUnder, reworded, runs, samePath } from '../../ui/desk/passage.js';
import { known, placeOf } from '../../ui/team/near.js';
import { placesOf } from '../../ui/desk/withheld.js';
import { wordsIn } from '../../ui/studio/count.js';
import { curled, flat, guarded } from '../manuscripts/suggestions.mjs';
import { LARGE_DELETE_WORDS } from '../manuscripts/versions.mjs';

const MOST_CHANGES = 60, MOST_PAGES = 12, LONGEST_PAGE = 60_000, LONGEST_CHANGE = 30_000, MOST_SEEN = 12;

export const plain = (raw) => raw.replace(/\r\n?/g, '\n');
export const asItWas = (raw, text) => (/\r\n/.test(raw) ? text.replace(/\n/g, '\r\n') : text);
export const tidy = (s, most) => s.replace(/\s+/g, ' ').trim().slice(0, most);

// ---- what it hands in ----
// Long prose does not survive being written as JSON, so each piece stands between lines that begin with a sign nobody can know beforehand.
export const formFor = (nonce) => [
  'When you are done, answer in this form and with nothing else. Each line that begins with @@ stands alone. Use as many changes and pages as the request needs, or none.',
  `@@${nonce} change <the reference of the chapter or note>
@@${nonce} words
<the words as they stand there now, character for character, enough of them to occur only once; whole paragraphs are fine. Leave this empty only for a chapter or note that has no words yet.>
@@${nonce} instead
<what stands there after your change>
@@${nonce} why
<the reason, in at most twenty words>
@@${nonce} story
<only when something in the story is otherwise after this change, an event, a fact, what somebody did or knows: first the name of whom or what it concerns and a colon, then what it is now, in at most twenty words>
@@${nonce} propose <the reference of a chapter or note, for a change that goes further than the request; its words, instead, why and story follow in the same way. It is not put in: the writer sees it and decides>
@@${nonce} page <a title for a new page of notes>
<the page, in Markdown, without its title>
@@${nonce} rule <a title for a proposed new project rule, followed by its Markdown like a page. The writer decides whether to keep it and make it a rule>
@@${nonce} gone <the reference of a note that should go to the trash, only if the request asks for that>
@@${nonce} saw <the reference of a chapter or note where you came upon a mistake that the request does not ask about, one for each, at most ${MOST_SEEN}, the gravest first>
@@${nonce} words
<the words there that are wrong, character for character, a sentence at most>
@@${nonce} against <the reference of the place that says otherwise, when there is one>
@@${nonce} words
<its words, in the same way>
@@${nonce} why
<what is wrong, in at most twenty words>
@@${nonce} say
<to the writer: what you did, in at most three short sentences. When they asked a question, the answer instead: first what it comes to, then the places that decide it, each with its chapter, in short sentences, at most 120 words. That you changed nothing goes without saying>
@@${nonce} end`,
].join('\n\n');

const unfenced = (s) => { const t = s.replace(/^\s*\n|\n\s*$/g, ''), m = /^```[^\n]*\n([\s\S]*)\n```$/.exec(t.trim()); return m && !/^```/m.test(m[1]) ? m[1] : t; };

/** An answer in its pieces, each under a line with the sign. One that broke off loses its last piece. */
export function pieces(raw, nonce, kinds) {
  const sign = new RegExp(`^[ \\t>*\`]*@@${nonce}[ \\t]+(${kinds.join('|')})\\b[ \\t]*(.*)$`), parts = []; let before = '';
  for (const line of plain(raw).split('\n')) {
    const m = sign.exec(line); if (m) parts.push({ kind: m[1], name: m[2].replace(/[`*]+$/, '').trim(), body: [] });
    else if (parts.length) parts.at(-1).body.push(line); else before += line + '\n';
  }
  const whole = !parts.length || parts.at(-1).kind === 'end'; if (!whole) parts.pop(); return { before, whole, parts: parts.map(({ kind, name, body }) => ({ kind, name, text: unfenced(body.join('\n')) })) };
}
/** What it hands in. Half a change is never made. */
export function readAnswer(raw, nonce) {
  const { before, whole, parts } = pieces(raw, nonce, ['change', 'propose', 'saw', 'against', 'words', 'instead', 'why', 'story', 'page', 'rule', 'gone', 'say', 'end']), out = { say: '', changes: [], pages: [], gone: [], saw: [], whole };
  if (!parts.length && whole) return { ...out, say: before.trim().slice(0, 1200) };       // plain words, and nothing to put anywhere
  let now = null, to = null;       // to: which of two places the words are of
  for (const { kind, name, text } of parts) {
    if (!['words', 'against'].includes(kind)) to = null;
    if (kind === 'change' || kind === 'propose') { now = { ref: name.replace(/^[[<]|[\]>]$/g, ''), why: '', ...(kind === 'propose' && { proposed: true }) }; out.changes.push(now); }
    else if (kind === 'saw') { now = { ref: name.replace(/^[[<]|[\]>]$/g, ''), why: '' }; out.saw.push(now); }
    else if (kind === 'against') { if (now) to = now.against = { ref: name.replace(/^[[<]|[\]>]$/g, '') }; }
    else if (kind === 'words' || kind === 'instead') { if (now) (to || now)[kind] = text; }
    else if (kind === 'why') { if (now) now.why = tidy(text, 280); }
    else if (kind === 'story') { const s = tidy(text, 280); if (now && /\p{L}/u.test(s) && !/^\W*(?:nothing|none|no|n\/a)\W*$/i.test(s)) now.story = s; }
    if (['page', 'rule', 'gone', 'say'].includes(kind)) now = null;
    if (kind === 'page' || kind === 'rule') out.pages.push({ ...(kind === 'rule' && { proposed: true }), title: tidy(name, 120), text: text.trim() });
    else if (kind === 'gone') out.gone.push({ ref: name.replace(/^[[<]|[\]>]$/g, '') });
    else if (kind === 'say') out.say = text.trim().slice(0, 1200);
  }
  out.changes = out.changes.filter((c) => c.ref && typeof c.words === 'string' && typeof c.instead === 'string' && c.words.length <= LONGEST_CHANGE && c.instead.length <= LONGEST_CHANGE).slice(0, MOST_CHANGES);
  out.saw = out.saw.filter((s) => s.ref && s.words?.trim() && s.why).slice(0, MOST_SEEN); out.gone = out.gone.slice(0, MOST_PAGES); out.pages = out.pages.filter((p) => p.title && p.text && p.text.length <= LONGEST_PAGE).slice(0, MOST_PAGES); return out;
}

// ---- where it stands ----
/** Where words stand in a text, sign for sign or with other white space: { ...anchor }, or null when they are not there. */
export function find(text, words, near = 0) {
  words = String(words || '').trim().replace(/^["“”]+|["“”]+$/g, '').trim(); if (words.length < 3 || words.length > 600) return null;
  const re = new RegExp(flat(words).split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g'), all = flat(text); let best = null; for (const m of all.matchAll(re)) if (!best || Math.abs(m.index - near) < Math.abs(best.index - near)) best = m;
  return best && anchor(text, best.index, best.index + best[0].length);
}
const has = (s) => /[\p{L}\p{N}]/u.test(s), hidden = (s) => (s.match(/<!--|-->|%{2,}|[\uE000-\uF8FF]/g) || []).join();
/** What a change may not touch in a note: its properties, and what is hidden in it. */
export const guardedNote = (text) => { const out = []; const top = /^---\n[\s\S]*?\n(?:---|\.\.\.)(?:\n|$)/.exec(text); if (top) out.push([0, top[0].length]); out.push(...placesOf(text)); return out; };

const MADE_UP = /\[\^|\[[^\]\n]*@/;
/**
 * One change as it is kept: only what is different, with what stands around it, so that it is found again in either
 * direction. Or { problem }: 'lost' (its words are not there), 'twice', 'held' (words that are not the writer's own, or hidden).
 */
export function changeIn(text, { words, instead }, { note = false } = {}) {
  instead = plain(instead); if (hidden(instead) !== hidden(words)) return { problem: 'held' };       // nothing is hidden in the text by an agent
  if (!note && !words.trim() && MADE_UP.test(instead)) return { problem: 'held' };
  if (!words.trim()) return has(text) ? { problem: 'lost' } : has(instead) ? { before: '', words: text, after: '', at: 0, instead: instead.trim() + '\n' } : { problem: 'same' };
  const mine = plain(words).trim(), all = flat(text), i = all.indexOf(flat(mine)); if (i < 0) return { problem: 'lost' }; if (all.indexOf(flat(mine), i + 1) >= 0) return { problem: 'twice' };
  let a = i, b = i + mine.length, put = instead.trim(); const there = text.slice(a, b), first = text.lastIndexOf('\n', a - 1) + 1, end = text.indexOf('\n', b), last = end < 0 ? text.length : end;       // the paragraphs it is about: from first to last
  if (/[‘’“”]/.test(text) && !/['"]/.test(there)) put = curled(put);
  const kept = note ? guardedNote(text) : guarded(text), free = (from, to) => !kept.some(([x, y]) => from < y && to > x);
  if (!put) {      // whole paragraphs leave no hole, a line of a list or a verse no empty one, and a sentence no second space
    if (b > a && !(text.slice(first, a) + text.slice(b, last)).trim() && free(first, last)) { a = first; b = last; }      // with what sets it in, and the spaces that end a verse
    const line = a === first && b === last, top = !a || text.slice(a - 2, a) === '\n\n';
    if (top && text.slice(b, b + 2) === '\n\n') b += 2; else if (a && top && !text.slice(b).trim() && free(a - 2, a)) a -= 2; else if (line && /^\n[^\n]/.test(text.slice(b, b + 2)) && free(b, b + 1)) b += 1; else if (line && !top && free(a - 1, a)) a -= 1; else if (line && text.slice(b, b + 2) === '\n\n' && free(b, b + 2)) b += 2; else if (text[b] === ' ' && (!a || /\s/.test(text[a - 1])) && free(b, b + 1)) b += 1; else if (text[a - 1] === ' ' && (b === text.length || text[b] === '\n') && free(a - 1, a)) a -= 1;
  }
  const list = runs(text.slice(a, b), put); if (!list.length || flat(there) === flat(put)) return { problem: 'same' };
  if (list.some((r) => kept.some(([x, y]) => (r.from === r.to ? a + r.from > x && a + r.from < y : a + r.from < y && a + r.to > x)))) return { problem: 'held' };
  if (!note && list.some((r) => MADE_UP.test(r.insert))) return { problem: 'held' };      // no source and no footnote is made up
  const x = list[0].from, y = list.at(-1).to; put = reworded(text.slice(a + x, a + y), list.map((r) => ({ ...r, from: r.from - x, to: r.to - x }))); b = a + y; a += x;
  if (!put && text.slice(a, b).includes('\n')) {
    // Keep a deleted whole line on its own line boundary when neighbouring lines share a prefix (e.g. "- ") or suffix.
    const ls = text.lastIndexOf('\n', a - 1) + 1, pre = text.slice(ls, a);
    if (pre && text.slice(a, b).endsWith('\n' + pre) && free(ls, b - pre.length)) { a = ls; b -= pre.length; }
    else {
      const nl = text.indexOf('\n', b), le = nl < 0 ? text.length : nl, suf = text.slice(b, le);
      if (suf && text.slice(a, b).startsWith(suf + '\n') && free(a + suf.length, le)) { a += suf.length; b = le; }
    }
  }
  if (!has(text.slice(a, b)) || (put && !has(put))) {      // with a word beside it there is more to know it by; but never one of another paragraph, nor of what is hidden or somebody else's
    let p = a, q = b; while (p > 0 && !has(text[p - 1])) p--; while (p > 0 && has(text[p - 1])) p--; while (q < text.length && !has(text[q])) q++; while (q < text.length && has(text[q])) q++;
    const near = (from, to) => from >= first && to <= last && has(text.slice(from, to)) && free(from, to); if (near(p, a)) { put = text.slice(p, a) + put; a = p; } else if (near(b, q)) { put += text.slice(b, q); b = q; }
  }
  const keptAnchor = anchor(text, a, b, put);
  if (keptAnchor.need[0] < 0 && keptAnchor.need[1] < 0) return { problem: 'twice' };
  return { ...keptAnchor, instead: put };
}

const paragraphs = (text) => { const out = []; let at = 0; for (const t of text.split(/(\n\s*\n)/)) { if (t.trim()) out.push({ from: at, to: at + t.trimEnd().length, text: t.trimEnd() }); at += t.length; } return out; };
/** The paragraphs a change touches. */
const around = (text, c) => { const start = c.at + /^\s*/.exec(c.words)[0].length, end = Math.max(start, c.at + c.words.trimEnd().length), all = paragraphs(text), l = all.filter((p) => p.from <= end && p.to >= start), last = all.findLast((p) => p.from <= start) || all[0]; return l.length ? { from: l[0].from, to: l.at(-1).to } : last || { from: 0, to: text.length }; };
/** Whether a change stands in the paragraphs of these words (where they were pointed at). */
export function besideWords(text, part, asked) { const at = locate(text, part), c = changeIn(text, asked); if (at < 0 || c.problem) return true; const p = around(text, { at, words: part.words }); return c.at <= p.to && c.at + c.words.length >= p.from; }
const once = (text, part) => { const i = text.indexOf(part); return i >= 0 && text.indexOf(part, i + 1) < 0 ? i : -1; };
/** Where these paragraphs stand whole, with nothing written on to either end of them. */
const whole = (text, part) => { const i = once(text, part), l = paragraphs(text); return i >= 0 && l.some((p) => p.from === i) && l.some((p) => p.to === i + part.length) ? i : -1; };

/**
 * A change asked of the text as the agent read it (was), in the text as it stands (now). { made } when nobody has
 * written in those paragraphs since; else { waits }: their words stay, and the change is laid beside them, over what
 * stands in that place now, or without a place when nothing does.
 */
export function against(was, now, asked, kind) {
  if (was === null || was === now) { const c = changeIn(now, asked, kind); return c.problem ? c : { made: c }; }
  const then = changeIn(was, asked, kind);
  if (then.problem) { const c = then.problem === 'lost' ? changeIn(now, asked, kind) : then; return c.problem ? c : { made: c }; }    // it may have read what you wrote a moment ago
  const p = around(was, then), stood = was.slice(p.from, p.to), i = whole(now, stood), at = i + then.at - p.from, still = changeIn(now, asked, kind);
  if (i >= 0 && now.startsWith(then.words, at)) { const got = anchor(now, at, at + then.words.length, then.instead); if (got.need[0] >= 0 || got.need[1] >= 0) return { made: { ...got, instead: then.instead } }; } if (i >= 0 && !still.problem) return { made: still };
  if (!still.problem) return { waits: still };       // you wrote beside it: only its own words are proposed
  const P = paragraphs(was), N = paragraphs(now), nth = (l, from, step) => { for (let k = from; k >= 0 && k < l.length; k += step) { const j = N.findIndex((q) => q.text === l[k].text); if (j >= 0) return j; } return step < 0 ? -1 : N.length; };
  const lo = nth(P, P.findIndex((q) => q.from >= p.from) - 1, -1), hi = nth(P, P.findLastIndex((q) => q.to <= p.to) + 1, 1);
  const wished = was.slice(p.from, then.at) + then.instead + was.slice(then.at + then.words.length, p.to);
  if (hi - lo === 2) { const c = changeIn(now, { words: N[lo + 1].text, instead: wished }, kind); if (!c.problem) return { waits: c }; }
  return { waits: { ...then, place: false } };
}

/** The same change over what you made of its words, when they are not there any more and what stood on both sides of them still is; else null. */
export function standing(text, c, kind) {
  const hasNeed = Array.isArray(c.need), [needB = 0, needA = 0] = hasNeed ? c.need : [];
  if (hasNeed && needB < 0 && needA < 0) return null;
  const hasUnder = Array.isArray(c.under), pathAt = hasUnder ? makePathLookup(text) : null;
  const lb = hasNeed ? (needB > 0 ? Math.max(24, needB) : c.before.length) : 24, la = hasNeed ? (needA > 0 ? Math.max(24, needA) : c.after.length) : 24;
  const l = c.before.slice(-lb), r = c.after.slice(0, la);
  const findOne = (s, atEnd) => {
    if (!hasUnder) return once(text, s);
    let hit = -1;
    for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + 1)) {
      if (samePath(pathAt(atEnd ? i + s.length : i), c.under)) { if (hit >= 0) return -1; hit = i; }
    }
    return hit;
  };
  const i = l.trim() ? findOne(l, true) : (hasNeed && needB > 0 ? -1 : 0), from = i + l.length, j = r.trim() ? text.indexOf(r, from) : text.trimEnd().length;
  if (i < 0 || j <= from || j - from > c.words.length * 2 + 200 || !has(text.slice(from, j))) return null;
  if (hasUnder && !samePath(pathAt(from), c.under)) return null;
  if (hasNeed && needB === 0 && (needA === 0 ? !(l.length === c.before.length && r.length === c.after.length && i === 0 && j + r.length === text.length) : findOne(r, false) !== j)) return null;
  const now = changeIn(text, { words: text.slice(from, j), instead: c.instead }, kind); return now.problem ? null : now;
}

// ---- in and out ----
const swap = (text, c, from, to) => { const i = placeOf(text, c, from); return i < 0 ? null : text.slice(0, i) + to + text.slice(i + from.length); };
/** All that can be done, in whatever order it can: one change may stand in what is known of its neighbour. -> { text, done: [ids] } */
function each(text, list, one) { const done = []; let left = list; for (let more = true; more && left.length;) { more = false; left = left.filter((c) => { const next = one(text, c); if (next === null) return true; text = next; done.push(c.id); more = true; return false; }); } return { text, done }; }
const filled = (c) => !c.before && !c.after && !has(c.words);       // it was the first there was
export const putIn = (text, list) => each(text, list, (t, c) => (!filled(c) ? swap(t, c, c.words, c.instead) : has(t) ? null : c.instead));
export const takeOut = (text, list) => each(text, [...list].reverse(), (t, c) => (!filled(c) ? swap(t, c, c.instead, c.words) : t.trim() === c.instead.trim() ? c.words : swap(t, c, c.instead.trim(), '')));
/** Where several stand at one and the same place, because nothing is left of them there, each keeps its turn: `seat`, counted from the second. */
export function seated(list, turn) { for (const x of list) { const n = list.filter((y) => y.at === x.at && turn(y) < turn(x)).length; if (n) x.seat = n; else delete x.seat; } return list; }
/**
 * Puts in, or takes out, `ids` of all the changes in one text, each with its state; and since any of them may stand beside
 * another, says of every one what stands beside it afterwards. -> { text, done: [ids], beside: Map(id -> { before, after, at }) }
 */
export function turned(text, all, ids, back) {
  const it = [...all].sort((a, b) => a.at - b.at || (a.seat || 0) - (b.seat || 0)).map((c, k) => ({ c, k, now: c.state === 'made' ? c.instead : c.words, at: -1, left: ids.includes(c.id) })), done = []; if (back) it.reverse();
  const find = (x) => { if (!filled(x.c)) x.at = placeOf(text, x.c, x.now); else if (x.c.state !== 'made' ? !has(text) : text.trim() === x.c.instead.trim()) Object.assign(x, { at: 0, now: text }); else if (x.c.state === 'made') { x.now = x.c.instead.trim(); x.at = placeOf(text, x.c, x.now); } };
  for (let more = true; more;) {
    more = false; for (const x of it) if (x.at < 0) find(x);
    for (const x of it) if (x.left && x.at >= 0) {
      const to = !back ? x.c.instead : filled(x.c) && x.now !== text ? '' : x.c.words, end = x.at + x.now.length, by = to.length - x.now.length; text = text.slice(0, x.at) + to + text.slice(end);
      for (const y of it) if (y !== x && y.at >= 0) { if (y.at >= end && !(y.at === x.at && !y.now && y.k < x.k)) y.at += by; else if (y.at + y.now.length > x.at) y.at = -1; }
      Object.assign(x, { now: to, left: false, c: { ...x.c, state: back ? 'back' : 'made' } }); done.push(x.c.id); more = true;
    }
  }
  const found = seated(it.filter((x) => x.at >= 0), (x) => x.k); return { text, done, beside: new Map(found.filter((x) => !filled(x.c)).map((x) => { const { before, after, at, need, under } = anchor(text, x.at, x.at + x.now.length, x.c.state === 'made' ? x.c.words : x.c.instead); return [x.c.id, { before, after, at, need, under, seat: x.seat }]; })) };
}
/** Whether these words (its own, or those it took the place of) stand there with exactly what stood on both sides of them. */
export const standsAs = (text, c, words) => {
  const list = known(c), pathAt = list.some((k) => Array.isArray(k.under)) ? makePathLookup(text) : null;
  return list.some((k) => {
    const hasNeed = Array.isArray(k.need), [needB = 0, needA = 0] = hasNeed ? k.need : [];
    if (hasNeed && needB < 0 && needA < 0) return false;
    const hasUnder = Array.isArray(k.under), paired = hasNeed && !needB && !needA;
    const lb = paired ? Math.max(24, k.before.length) : Math.max(24, needB);
    const la = paired ? Math.max(24, k.after.length) : Math.max(24, needA);
    const l = k.before.slice(-lb), r = k.after.slice(0, la), target = l + words + r;
    let i = -1;
    if (!hasUnder) i = once(text, target);
    else {
      for (let at = text.indexOf(target); at >= 0; at = text.indexOf(target, at + 1)) {
        if (samePath(pathAt(at + l.length), k.under)) { if (i >= 0) { i = -1; break; } i = at; }
      }
    }
    if (i < 0) return false;
    if (!(l.length >= lb || (i === 0 && l.length === k.before.length)) || !(r.length >= la || (i + target.length === text.length && r.length === k.after.length))) return false;
    return !hasNeed || (paired ? l.length === k.before.length && r.length === k.after.length : (needB > 0 && onceUnder(text, pathAt, k.under, l, true)) || (needA > 0 && onceUnder(text, pathAt, k.under, r, false)));
  });
};

/** Laid into the text by their places, which were all found in it; `to` is where each stands afterwards. Of two that cross, the second is not made. */
export function layIn(text, list) {
  const sorted = [...list].sort((a, b) => a.at - b.at || a.words.length - b.words.length), done = [], crossed = [], ends = (c) => c.at + c.words.length;
  // The last paragraph goes with the empty line before it, any other with the one after it, and so do the lines of a list with their break and sentences with their space. When both go, that gap is only one: those before the last take the one before them too, or the last leaves it.
  const share = (c) => {
    const gap = c.instead ? '' : /^(?:\n\n|\n| )/.exec(c.words)?.[0] || '', g = gap.length, goes = (d) => !d.instead && d.words.endsWith(gap); if (!gap || ends(done.at(-1)) !== c.at + g || !goes(done.at(-1))) return null;
    let k = done.length - 1; while (k > 0 && ends(done[k - 1]) === done[k].at && goes(done[k - 1])) k--; const at = done[k].at - g; if (at < 0 || text.slice(at, at + g) !== gap || (k > 0 && ends(done[k - 1]) > at)) return { ...c, ...anchor(text, c.at + g, ends(c), c.instead) };
    for (; k < done.length; k++) done[k] = { ...done[k], ...anchor(text, done[k].at - g, ends(done[k]) - g, done[k].instead) }; return c;
  };
  for (const c of sorted) { const it = done.length && c.at < ends(done.at(-1)) ? share(c) : c; if (it) done.push(it); else crossed.push(c); }
  let out = text, more = 0; for (const c of [...done].reverse()) out = out.slice(0, c.at) + c.instead + out.slice(c.at + c.words.length);
  const beside = done.map(({ now, ...c }) => { const at = c.at + more; more += c.instead.length - c.words.length; const { before, after, need, under } = anchor(out, at, at + c.instead.length, c.words); return { ...c, to: at, ...((before !== c.before || after !== c.after || String(need) !== String(c.need || '') || JSON.stringify(under) !== JSON.stringify(c.under)) && { now: { before, after, need, under } }) }; }); return { text: out, done: beside, crossed };
}
/** Whether so much would go that you should see it first: the chapter, half of it, or more than two hundred words. */
const A_PASSAGE = 25;
/** More than a sentence goes, and little or nothing comes in its place. */
const ENDS = /(?<!(?:^|[^\p{L}])(?:[A-HJ-Z]|Mrs?|Ms|Dr|St|Prof|Sr|Jr))[.!?…]+["'”’»)\]*_]*(?=\s+[^\p{Ll}\s]|\s*$)/gu, one = (s) => flat(s).replace(/\s+/g, ' ').trim();
/** What goes out of a text with a change, and is neither said in other words nor only moved: { words, sentences }. */
export function cutBy(words, instead) {
  const cut = { words: 0, sentences: 0 }, now = one(instead);
  for (const r of runs(words, instead)) { const out = words.slice(r.from, r.to), gone = wordsIn(out), put = wordsIn(r.insert), ends = (out.match(ENDS) || []).length; if (put * 3 >= gone || (gone < 6 && !ends) || now.includes(one(out))) continue; cut.words += gone - put; cut.sentences += ends; }
  return cut;
}
/** More than a sentence, all of these together. */
export const takesOut = (cuts) => cuts.reduce((n, c) => n + c.words, 0) >= A_PASSAGE || cuts.reduce((n, c) => n + c.sentences, 0) > 1;
export function tooMuch(before, after) { const a = wordsIn(before), b = wordsIn(after); return (a > 0 && !b) || a - b > LARGE_DELETE_WORDS || (a > 40 && b < a / 2); }
