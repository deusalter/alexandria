// How a change is known again. It remembers what stood on both sides of it, and when others were made close to it at the same
// time, also what stands there since: either side may be found as it was or as it is now, whichever of them is still in.
import { bodyLeftOf, bodyRightOf, hasHeadingLine, makePathLookup, NEAR, onceUnder, samePath, singleSideAllowed, stands } from '../desk/passage.js';

/** Whether it stands in the text: also while the rest of the work is still being put in, so that words you save in that moment meet it. */
export const isIn = (c) => c.state === 'made' || c.state === 'making';
const mixNeed = (a, b) => (Array.isArray(a) && Array.isArray(b) ? [a[0], b[1], a[2] || 0, b[3] || 0] : undefined);
export const known = (c) => (c.now ? [
  c,
  { ...c, ...c.now },
  { ...c, before: c.now.before, ...(c.now.under && { under: c.now.under }), ...(mixNeed(c.now.need, c.need) && { need: mixNeed(c.now.need, c.need) }) },
  { ...c, after: c.now.after, ...(mixNeed(c.need, c.now.need) && { need: mixNeed(c.need, c.now.need) }) },
] : [c]);
const letters = (s) => (s.match(/[\p{L}\p{N}]/gu) || []).length, once = (text, s) => { if (!s) return -1; const i = text.indexOf(s); return i >= 0 && text.indexOf(s, i + 1) < 0 ? i : -1; };
const onceAt = (text, pathAt, under, s, offset, beforeHeading = false) => {
  if (!s) return -1;
  if (!Array.isArray(under)) return once(text, s);
  let hit = -1;
  for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + 1)) {
    if (samePath(pathAt(i + offset, beforeHeading), under)) {
      if (hit >= 0) return -1;
      hit = i;
    }
  }
  return hit;
};
const onceIn = (text, pathAt, under, s, atEnd = false) => onceAt(text, pathAt, under, s, atEnd ? s.length : 0, false);
const hasDup = (s, dup, left) => dup >= 6 && (/\n/.test(left ? s.slice(-dup) : s.slice(0, dup)) || dup >= 16) && /[\p{L}\p{N}]/u.test(left ? s.slice(-dup) : s.slice(0, dup));

/** The message when one or more changes could not be taken back or put in, naming the line(s) that stayed. */
export function stayedNote(asked, what) {
  const ids = asked?.stayed;
  if (!ids?.length) return '';
  const cut = (s) => (s.length > 64 ? s.slice(0, 44).replace(/\s+\S*$/, '') + '…' : s);
  const quote = (s) => { const t = cut(s); return /^[“„«"‘]/.test(t) ? t : `“${t}”`; };
  const lines = ids.map((id) => {
    const c = asked.changes?.find((x) => x.id === id);
    if (!c) return asked.pages?.find((x) => x.id === id)?.title || '';
    const own = (what === 'back' ? c.instead : c.words) || c.words || c.instead || '';
    const before = c.before || '', after = c.after || '';
    return (before.slice(before.lastIndexOf('\n') + 1) + own + after.split('\n')[0]).trim();
  }).filter(Boolean);
  const shown = lines.length ? ` (${lines.slice(0, 2).map(quote).join(', ')}${lines.length > 2 ? '…' : ''})` : '';
  return `${ids.length} change${ids.length === 1 ? '' : 's'} stayed${shown}: you have written there since.`;
}

/** Whether the distinguishing context from one side still stands close to `from..to` under the same heading path. */
function nearAnchor(text, c, from, to, pathAt) {
  const before = c.before || '', after = (c.after || '').replace(/\s+$/, '');
  const [needB = 0, needA = 0, dupB = 0, dupA = 0] = Array.isArray(c.need) ? c.need : [];
  if (Array.isArray(c.need) && needB < 0 && needA < 0) return false;
  if (hasDup(before, dupB, true) || hasDup(after, dupA, false)) return false;
  const lLine = before.slice(before.lastIndexOf('\n') + 1);
  if (Array.isArray(c.need) && lLine.trim() && dupB >= lLine.length) return false;
  const leftCue = () => {
    const start = needB > 0 ? Math.max(0, before.length - needB) : 0;
    const lineStart = before.lastIndexOf('\n', start - 1) + 1;
    const lineEnd = before.indexOf('\n', start);
    const cue = (lineEnd < 0 ? before.slice(lineStart) : before.slice(lineStart, lineEnd)).trim();
    if (letters(cue) < 4) return false;
    const hit = onceIn(text, pathAt, c.under, cue, true);
    if (hit < 0 || hit + cue.length > from || from - hit > before.length + 400) return false;
    return !/\n#/.test(text.slice(hit + cue.length, from));
  };
  const rightCue = () => {
    const end = needA > 0 ? Math.min(after.length, needA) : after.length;
    const lineStart = after.lastIndexOf('\n', Math.max(0, end - 1)) + 1;
    const lineEnd = after.indexOf('\n', Math.max(0, end - 1));
    const cue = (lineEnd < 0 ? after.slice(lineStart) : after.slice(lineStart, lineEnd)).trim();
    if (letters(cue) < 4) return false;
    const hit = onceIn(text, pathAt, c.under, cue, false);
    if (hit < to || hit - to > after.length + 400) return false;
    return !/\n#/.test(text.slice(to, hit));
  };
  return leftCue() || rightCue();
}

/** Where they stand when what you wrote is around them and not among them: their own lines are there as they were, whole, once under their heading, with enough in them and their distinguishing neighbour still close. */
function inItsLines(text, c, words, pathAt) {
  const before = c.before || '', after = c.after || '', hasUnder = Array.isArray(c.under);
  const l = before.slice(before.lastIndexOf('\n') + 1), r = after.split('\n')[0], own = l + words + r;
  if (letters(own) < 12 || (l === before && l.length >= NEAR) || (r === after && r.length >= NEAR)) return -1;
  const all = [];
  for (let i = text.indexOf(own); i >= 0; i = text.indexOf(own, i + 1)) {
    if ((!i || text[i - 1] === '\n') && /^(?:\n|\s*$)/.test(text.slice(i + own.length)) && (!hasUnder || samePath(pathAt(i + l.length), c.under))) all.push(i);
  }
  if (all.length !== 1) return -1;
  const at = all[0];
  return nearAnchor(text, c, at, at + own.length, pathAt) ? at + l.length : -1;
}
const OVER = /(?<=[.!?…]["”’»)*_]*\s)|\n/, DONE = /[.!?…]["”’»)*_]*\s*$/;
/** The rest of the sentence a change stands in, on both sides and as far as it is remembered: [before, after]. Nobody reads half a sentence. */
export function sentenceOf(c) {
  const before = (c.before || '').slice(-NEAR), after = (c.after || '').slice(0, NEAR), own = c.instead || c.words || ''; let l = before.split(OVER).at(-1).trimStart(), r = after.split('\n')[0].split(OVER)[0].trimEnd();
  if (l === before.trimStart() && before.length >= NEAR) l = '…' + l.replace(/^\S*\s+/, '').replace(/^[^[\]]*\]\]/, ''); if (r === after.trimEnd() && after.length >= NEAR && !DONE.test(r)) r = r.replace(/\s+\S*$/, '').replace(/\s*\[\[[^\]]*$/, '') + '…';
  return [DONE.test(before) && (/\s$/.test(before) || /^\s/.test(own)) ? '' : l.replace(/^\s*(?:[-*+>]|\d+[.)])\s+/, ''), DONE.test(own) || (!own.trim() && !l) ? '' : r];
}
/** Where these words (its own, or those it took the place of) stand; -1 when they do not. Where no word is left, the place is known by what stands on both sides of it, or on one side by enough of it: but not when the other words, those of before or those it put there, are there already. */
export function placeOf(text, c, words) {
  const other = (words === c.instead ? c.words : c.instead) || '';
  const within = (i) => { for (let k = other.indexOf(words); k >= 0; k = other.indexOf(words, k + 1)) if (other.length > words.length && i >= k && text.startsWith(other, i - k)) return true; return false; };       // a word both have in common says nothing
  const list = known(c), needPath = list.some((k) => Array.isArray(k.under)), pathAt = needPath ? makePathLookup(text) : null;
  if (letters(words)) {
    const found = new Set();
    for (const k of list) { const i = stands(text, { ...k, words }); if (i >= 0 && !within(i)) found.add(i); }
    if (found.size === 1) return [...found][0];
    if (found.size > 1) return -1;
    for (const k of list) { const i = inItsLines(text, k, words, pathAt); if (i >= 0 && !within(i)) found.add(i); }
    return found.size === 1 ? [...found][0] : -1;
  }
  const core = other.trim(), next = (i) => letters(core) > 0 && (text.slice(i + words.length).trimStart().startsWith(core) || text.slice(0, i).trimEnd().endsWith(core));
  const there = (i) => next(i) || (core.length > 24 && [core.slice(0, 24), core.slice(-24)].some((s) => text.slice(Math.max(0, i - other.length - 48), i + words.length + other.length + 48).includes(s)));
  const sides = list.filter((k) => !(Array.isArray(k.need) && k.need[0] < 0 && k.need[1] < 0)).map((k) => {
    const hasNeed = Array.isArray(k.need), [needB = 0, needA = 0] = hasNeed ? k.need : [];
    const paired = hasNeed && !needB && !needA;
    const lb = paired ? Math.max(24, k.before.length) : Math.max(24, needB);
    const la = paired ? Math.max(24, k.after.length) : Math.max(24, needA);
    return { k, l: k.before.slice(-lb), r: k.after.slice(0, la), lb, la, hasNeed, needB, needA };
  });
  const needLineL = (before, needB) => (needB > 0 ? before.slice(before.lastIndexOf('\n', Math.max(0, before.length - needB) - 1) + 1) : '');
  const needLineR = (after, needA) => {
    if (needA <= 0) return '';
    const end = after.indexOf('\n', Math.max(0, needA - 1));
    return after.slice(0, end < 0 ? after.length : end);
  };
  const keyL = (k, l, needB) => {
    if (!Array.isArray(k.under) || (needB > 0 && hasHeadingLine(needLineL(k.before, needB)))) return l;
    const b = bodyLeftOf(l);
    return letters(b) ? b : '';
  };
  const keyR = (k, r, needA) => {
    if (!Array.isArray(k.under) || (needA > 0 && hasHeadingLine(needLineR(k.after, needA)))) return r;
    const b = bodyRightOf(r);
    return letters(b) ? b : '';
  };
  const both = sides.map(({ k, l, r, lb, la, hasNeed, needB, needA }) => {
    const i = letters(l + r) || text === l + words + r ? onceAt(text, pathAt, k.under, l + words + r, l.length, true) : -1;
    const at = i + l.length;
    const boundOk = i >= 0 && (k.before || i === 0) && (k.after || i + (l + words + r).length === text.length);
    const pathOk = boundOk && (!Array.isArray(k.under) || samePath(pathAt(at, true), k.under));
    const whole = pathOk && (l.length >= lb || i === 0) && (r.length >= la || i + (l + words + r).length === text.length);
    const kl = keyL(k, l, needB), kr = keyR(k, r, needA);
    const uniqueL = needB > 0 && kl && onceUnder(text, pathAt, k.under, kl, true, true);
    const rCrossesHead = Array.isArray(k.under) && needA > 0 && hasHeadingLine(needLineR(k.after, needA));
    const uniqueR = needA > 0 && kr && !(rCrossesHead && needB > 0) && onceUnder(text, pathAt, k.under, kr, false, true);
    const unique = !hasNeed || (needB === 0 && needA === 0 ? l.length === k.before.length && r.length === k.after.length : uniqueL || uniqueR);
    return { at, i: pathOk ? i : -1, whole: whole && unique, enough: pathOk && letters(l + r) > 11 && unique };
  }).filter((x) => x.i >= 0);
  const sure = [...new Set(both.filter((x) => x.whole).map((x) => x.at))];
  if (sure.length === 1) return sure[0];
  if (sure.length > 1) return -1;
  if (letters(core) && list.some((k) => stands(text, { ...k, words: other }) >= 0)) return -1;
  const near = [...new Set(both.filter((x) => x.enough && !next(x.at)).map((x) => x.at))];
  if (near.length === 1) return near[0];
  if (near.length > 1) return -1;
  // A deleted whole line or paragraph must return as its own line, never split in the middle of words you added to its neighbour.
  const snapEnd = (at) => {
    if (!other.startsWith('\n') || at === text.length || text[at] === '\n') return at;
    const eol = text.indexOf('\n', at);
    return eol < 0 ? text.length : eol;
  };
  const snapStart = (at) => {
    if (!other.endsWith('\n') || !at || text[at - 1] === '\n') return at;
    return text.lastIndexOf('\n', at - 1) + 1;
  };
  const single = new Set();
  for (const { k, l, r, hasNeed, needB, needA } of sides) {
    const kl = keyL(k, l, needB), kr = keyR(k, r, needA);
    const allowL = !hasNeed || (needB > 0 && l.length >= needB && kl && singleSideAllowed(k.before, k.after, k.need, 'left') && onceUnder(text, pathAt, k.under, kl, true, true));
    const allowR = !hasNeed || (needA > 0 && r.length >= needA && kr && singleSideAllowed(k.before, k.after, k.need, 'right') && onceUnder(text, pathAt, k.under, kr, false, true));
    const i = allowL && letters(l) > 11 ? onceAt(text, pathAt, k.under, l + words, l.length, true) : -1;
    const j = allowR && letters(r) > 11 ? onceAt(text, pathAt, k.under, words + r, 0, true) : -1;
    if (i >= 0) {
      const at = snapEnd(i + l.length);
      if ((!Array.isArray(k.under) || samePath(pathAt(at, true), k.under)) && !there(at)) single.add(at);
    }
    if (j >= 0) {
      const at = snapStart(j);
      if ((!Array.isArray(k.under) || samePath(pathAt(at, true), k.under)) && !there(at)) single.add(at);
    }
  }
  return single.size === 1 ? [...single][0] : -1;
}
